import { z } from 'zod'
import type { ManageAppointmentsResponse } from '../../../lib/api-types'
import { normalizePhone } from '../../../lib/format'
import { addDaysToDateKey, salonDayStartUtc, salonTodayKey } from '../../../lib/time'
import { requireManager, resolveAuth } from '../auth'
import { loadMasterCandidates, type MasterCandidate } from '../availability'
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  queryString,
  readBody,
  requireMethod,
  type RouteContext,
} from '../http'
import type { SalonSettings } from '../models'
import { notifyCancelled, notifyCreated, notifyInclude, notifyRescheduled, notifyUpdated } from '../notify'
import { prisma } from '../prisma'
import { appointmentInclude, toAppointmentDto } from '../serialize'
import { getSettings } from '../settings'

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

async function categoryTitleMap(): Promise<Map<string, string>> {
  const categories = await prisma.category.findMany({ select: { id: true, title: true } })
  return new Map(categories.map((category) => [category.id, category.title]))
}

/**
 * Сотрудники ставят время вручную, поэтому сетка «встык» здесь не применяется —
 * проверяется только пересечение с другими записями мастера.
 */
async function resolveStaffPlacement(
  serviceIds: string[],
  masterId: string,
  startAtIso: string,
): Promise<{ candidate: MasterCandidate; categoryId: string; startAt: Date; endAt: Date }> {
  const startAt = new Date(startAtIso)
  if (Number.isNaN(startAt.getTime())) throw badRequest('Некорректное время записи')

  const services = await prisma.service.findMany({
    where: { id: { in: serviceIds } },
    select: { id: true, categoryId: true },
  })
  if (services.length !== new Set(serviceIds).size) throw notFound('Часть услуг недоступна')
  const categoryIds = new Set(services.map((service) => service.categoryId))
  if (categoryIds.size !== 1) throw badRequest('Услуги записи должны быть из одной категории')

  const candidates = await loadMasterCandidates(serviceIds, masterId)
  const candidate = candidates[0]
  if (!candidate) throw badRequest('Мастер не выполняет выбранные услуги')

  const endAt = new Date(startAt.getTime() + candidate.totalDurationMin * 60000)
  return { candidate, categoryId: [...categoryIds][0], startAt, endAt }
}

async function assertNoOverlap(
  masterId: string,
  startAt: Date,
  endAt: Date,
  excludeId?: string,
): Promise<void> {
  const clash = await prisma.appointment.findFirst({
    where: {
      masterId,
      status: { in: ['BOOKED', 'COMPLETED'] },
      startAt: { lt: endAt },
      endAt: { gt: startAt },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, startAt: true },
  })
  if (clash) throw conflict('У мастера уже есть запись на это время')
}

/** Список записей для админа и мастера. */
async function listAppointments(
  ctx: RouteContext,
  access: { isAdmin: boolean; masterId: string | null },
  settings: SalonSettings,
): Promise<ManageAppointmentsResponse> {
  const fromKey = queryString(ctx, 'from') ?? queryString(ctx, 'date') ?? salonTodayKey(settings.timezone)
  const toKey = queryString(ctx, 'to') ?? queryString(ctx, 'date') ?? fromKey
  if (!DATE_KEY_RE.test(fromKey) || !DATE_KEY_RE.test(toKey)) {
    throw badRequest('Некорректный диапазон дат')
  }

  const requestedMasterId = queryString(ctx, 'masterId')
  // Мастер видит только свои записи, что бы ни пришло в параметрах.
  const masterFilter = access.isAdmin ? requestedMasterId ?? undefined : access.masterId ?? undefined

  const appointments = await prisma.appointment.findMany({
    where: {
      startAt: {
        gte: salonDayStartUtc(fromKey, settings.timezone),
        lt: salonDayStartUtc(addDaysToDateKey(toKey, 1), settings.timezone),
      },
      ...(masterFilter ? { masterId: masterFilter } : {}),
    },
    include: appointmentInclude,
    orderBy: { startAt: 'asc' },
  })

  const titles = await categoryTitleMap()
  return {
    appointments: appointments.map((appointment) =>
      toAppointmentDto(appointment, {
        settings,
        categoryTitles: titles,
        viewerCanManage: true,
        includeClient: true,
      }),
    ),
  }
}

const createSchema = z.object({
  clientId: z.string().optional(),
  client: z
    .object({
      name: z.string().trim().min(2),
      phone: z.string().trim().min(6),
    })
    .optional(),
  masterId: z.string(),
  serviceIds: z.array(z.string()).min(1),
  startAt: z.string(),
  comment: z.string().trim().max(500).optional(),
})

async function createByStaff(
  ctx: RouteContext,
  access: { isAdmin: boolean; masterId: string | null; userId: string },
  settings: SalonSettings,
): Promise<unknown> {
  const parsed = createSchema.safeParse(readBody(ctx))
  if (!parsed.success) {
    throw badRequest(parsed.error.issues[0]?.message ?? 'Проверьте параметры записи')
  }
  if (!access.isAdmin && parsed.data.masterId !== access.masterId) {
    throw forbidden('Мастер может создавать записи только себе')
  }

  let clientId = parsed.data.clientId
  if (!clientId) {
    if (!parsed.data.client) throw badRequest('Укажите клиента')
    const phone = normalizePhone(parsed.data.client.phone)
    const existing = await prisma.user.findFirst({ where: { phone } })
    if (existing) {
      clientId = existing.id
    } else {
      // Клиент без Telegram: синтетический отрицательный id, чтобы не конфликтовать
      // с реальными telegramId и не ломать уникальность.
      const created = await prisma.user.create({
        data: {
          telegramId: BigInt(-Date.now()),
          name: parsed.data.client.name,
          phone,
        },
      })
      clientId = created.id
    }
  }

  const placement = await resolveStaffPlacement(
    parsed.data.serviceIds,
    parsed.data.masterId,
    parsed.data.startAt,
  )
  await assertNoOverlap(parsed.data.masterId, placement.startAt, placement.endAt)

  const created = await prisma.appointment.create({
    data: {
      clientId,
      masterId: parsed.data.masterId,
      categoryId: placement.categoryId,
      startAt: placement.startAt,
      endAt: placement.endAt,
      totalPriceKopecks: placement.candidate.totalPriceKopecks,
      totalDurationMin: placement.candidate.totalDurationMin,
      comment: parsed.data.comment ?? null,
      createdById: access.userId,
      services: {
        create: placement.candidate.offers.map((offer) => ({
          serviceId: offer.serviceId,
          title: offer.title,
          priceKopecks: offer.priceKopecks,
          durationMin: offer.durationMin,
        })),
      },
    },
    include: notifyInclude,
  })

  await notifyCreated([created], settings)
  const titles = await categoryTitleMap()
  return {
    appointment: toAppointmentDto(created, {
      settings,
      categoryTitles: titles,
      viewerCanManage: true,
      includeClient: true,
    }),
  }
}

const patchSchema = z.object({
  masterId: z.string().optional(),
  serviceIds: z.array(z.string()).min(1).optional(),
  startAt: z.string().optional(),
  comment: z.string().trim().max(500).nullable().optional(),
})

async function updateByStaff(
  ctx: RouteContext,
  appointmentId: string,
  access: { isAdmin: boolean; masterId: string | null },
  settings: SalonSettings,
): Promise<unknown> {
  const parsed = patchSchema.safeParse(readBody(ctx))
  if (!parsed.success) throw badRequest('Проверьте параметры записи')

  const current = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: { services: true, master: { include: { user: true } } },
  })
  if (!current) throw notFound('Запись не найдена')
  if (!access.isAdmin && current.masterId !== access.masterId) {
    throw forbidden('Это запись другого мастера')
  }
  // Мастер не может передать запись другому мастеру — это делает админ.
  if (!access.isAdmin && parsed.data.masterId && parsed.data.masterId !== current.masterId) {
    throw forbidden('Передавать записи между мастерами может только администратор')
  }

  const masterId = parsed.data.masterId ?? current.masterId
  const serviceIds = parsed.data.serviceIds ?? current.services.map((service) => service.serviceId)
  const startAtIso = parsed.data.startAt ?? current.startAt.toISOString()

  const placement = await resolveStaffPlacement(serviceIds, masterId, startAtIso)
  await assertNoOverlap(masterId, placement.startAt, placement.endAt, current.id)

  const updated = await prisma.$transaction(async (tx) => {
    await tx.appointmentService.deleteMany({ where: { appointmentId: current.id } })
    return tx.appointment.update({
      where: { id: current.id },
      data: {
        masterId,
        categoryId: placement.categoryId,
        startAt: placement.startAt,
        endAt: placement.endAt,
        totalPriceKopecks: placement.candidate.totalPriceKopecks,
        totalDurationMin: placement.candidate.totalDurationMin,
        ...(parsed.data.comment !== undefined ? { comment: parsed.data.comment } : {}),
        services: {
          create: placement.candidate.offers.map((offer) => ({
            serviceId: offer.serviceId,
            title: offer.title,
            priceKopecks: offer.priceKopecks,
            durationMin: offer.durationMin,
          })),
        },
      },
      include: notifyInclude,
    })
  })

  const timeChanged = updated.startAt.getTime() !== current.startAt.getTime()
  const masterChanged = updated.masterId !== current.masterId
  if (timeChanged || masterChanged) {
    await notifyRescheduled(updated, settings, current.startAt, current.master.user?.telegramId)
  } else {
    await notifyUpdated(updated, settings)
  }
  const titles = await categoryTitleMap()
  return {
    appointment: toAppointmentDto(updated, {
      settings,
      categoryTitles: titles,
      viewerCanManage: true,
      includeClient: true,
    }),
  }
}

const statusSchema = z.object({
  status: z.enum(['COMPLETED', 'NO_SHOW', 'CANCELLED', 'BOOKED']),
  reason: z.string().trim().max(300).optional(),
})

async function changeStatus(
  ctx: RouteContext,
  appointmentId: string,
  access: { isAdmin: boolean; masterId: string | null },
  settings: SalonSettings,
): Promise<unknown> {
  const parsed = statusSchema.safeParse(readBody(ctx))
  if (!parsed.success) throw badRequest('Неизвестный статус')

  const current = await prisma.appointment.findUnique({ where: { id: appointmentId } })
  if (!current) throw notFound('Запись не найдена')
  if (!access.isAdmin && current.masterId !== access.masterId) {
    throw forbidden('Это запись другого мастера')
  }

  const updated = await prisma.appointment.update({
    where: { id: current.id },
    data: {
      status: parsed.data.status,
      cancelledAt: parsed.data.status === 'CANCELLED' ? new Date() : null,
      cancelReason: parsed.data.status === 'CANCELLED' ? parsed.data.reason ?? 'Отменено салоном' : null,
    },
    include: notifyInclude,
  })

  if (parsed.data.status === 'CANCELLED') {
    await notifyCancelled(updated, settings, true)
  }

  const titles = await categoryTitleMap()
  return {
    appointment: toAppointmentDto(updated, {
      settings,
      categoryTitles: titles,
      viewerCanManage: true,
      includeClient: true,
    }),
  }
}

async function searchClients(ctx: RouteContext): Promise<unknown> {
  const query = (queryString(ctx, 'query') ?? '').trim()
  const clients = await prisma.user.findMany({
    where: query
      ? {
          OR: [
            { name: { contains: query, mode: 'insensitive' } },
            { phone: { contains: normalizePhone(query) || query } },
          ],
        }
      : {},
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: { id: true, name: true, phone: true, telegramId: true },
  })
  return {
    clients: clients.map((client) => ({
      id: client.id,
      name: client.name,
      phone: client.phone,
      telegramId: client.telegramId.toString(),
    })),
  }
}

export async function handleManage(ctx: RouteContext, segments: string[]): Promise<unknown> {
  const auth = await resolveAuth(ctx)
  const access = await requireManager(auth)
  const settings = await getSettings()
  const [resource, id, action] = segments

  if (resource === 'clients') {
    requireMethod(ctx, 'GET')
    return searchClients(ctx)
  }

  if (resource === 'appointments') {
    if (!id) {
      if (ctx.method === 'GET') return listAppointments(ctx, access, settings)
      if (ctx.method === 'POST') {
        return createByStaff(ctx, { ...access, userId: access.user.id }, settings)
      }
      requireMethod(ctx, 'GET', 'POST')
    }
    if (action === 'status') {
      requireMethod(ctx, 'POST')
      return changeStatus(ctx, id, access, settings)
    }
    if (!action) {
      requireMethod(ctx, 'PATCH', 'PUT')
      return updateByStaff(ctx, id, access, settings)
    }
  }

  throw notFound('Неизвестный маршрут управления записями')
}

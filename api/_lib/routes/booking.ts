import { z } from 'zod'
import type {
  AppointmentsResponse,
  CreateAppointmentsRequest,
  DaySlotsResponse,
  MonthAvailabilityResponse,
} from '../../../lib/api-types'
import { overlaps } from '../../../lib/slots'
import {
  addDaysToDateKey,
  daysInMonth,
  diffDateKeys,
  salonMomentToUtc,
  toDateKey,
  toSalonMoment,
} from '../../../lib/time'
import { requireUser, resolveAuth, type AuthContext } from '../auth'
import {
  bookingRange,
  loadAvailabilityContext,
  loadMasterCandidates,
  slotsForDay,
  type MasterCandidate,
} from '../availability'
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  queryList,
  queryString,
  readBody,
  requireMethod,
  type RouteContext,
} from '../http'
import type { SalonSettings } from '../models'
import { notifyCancelled, notifyCreated, notifyInclude, notifyRescheduled } from '../notify'
import { prisma } from '../prisma'
import { appointmentInclude, toAppointmentDto } from '../serialize'
import { getSettings } from '../settings'

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-\d{2}$/

async function categoryTitleMap(): Promise<Map<string, string>> {
  const categories = await prisma.category.findMany({ select: { id: true, title: true } })
  return new Map(categories.map((category) => [category.id, category.title]))
}

/** Окна на конкретный день. */
export async function handleDaySlots(ctx: RouteContext): Promise<DaySlotsResponse> {
  requireMethod(ctx, 'GET')
  await resolveAuth(ctx)

  const dateKey = queryString(ctx, 'date')
  if (!dateKey || !DATE_KEY_RE.test(dateKey)) throw badRequest('Укажите дату в формате ГГГГ-ММ-ДД')
  const serviceIds = queryList(ctx, 'serviceIds')
  const masterId = queryString(ctx, 'masterId') ?? null
  const excludeAppointmentId = queryString(ctx, 'excludeAppointmentId')

  const settings = await getSettings()
  const { minDate, maxDate } = bookingRange(settings)
  if (diffDateKeys(dateKey, minDate) < 0 || diffDateKeys(dateKey, maxDate) > 0) {
    return { dateKey, slots: [] }
  }

  const candidates = await loadMasterCandidates(serviceIds, masterId)
  if (candidates.length === 0) return { dateKey, slots: [] }

  const context = await loadAvailabilityContext(
    candidates.map((candidate) => candidate.masterId),
    dateKey,
    dateKey,
    settings.timezone,
    excludeAppointmentId,
  )

  return { dateKey, slots: slotsForDay(candidates, context, dateKey, settings) }
}

/** Какие дни месяца вообще доступны для записи. */
export async function handleMonthAvailability(
  ctx: RouteContext,
): Promise<MonthAvailabilityResponse> {
  requireMethod(ctx, 'GET')
  await resolveAuth(ctx)

  const month = queryString(ctx, 'month')
  if (!month || !MONTH_RE.test(month)) throw badRequest('Укажите месяц в формате ГГГГ-ММ')
  const serviceIds = queryList(ctx, 'serviceIds')
  const masterId = queryString(ctx, 'masterId') ?? null
  const excludeAppointmentId = queryString(ctx, 'excludeAppointmentId')

  const settings = await getSettings()
  const { minDate, maxDate } = bookingRange(settings)

  const [year, monthNumber] = month.split('-').map(Number)
  const monthStart = toDateKey(year, monthNumber, 1)
  const monthEnd = toDateKey(year, monthNumber, daysInMonth(year, monthNumber))

  const from = diffDateKeys(monthStart, minDate) < 0 ? minDate : monthStart
  const to = diffDateKeys(monthEnd, maxDate) > 0 ? maxDate : monthEnd

  if (diffDateKeys(to, from) < 0) {
    return { month, availableDates: [], minDate, maxDate }
  }

  const candidates = await loadMasterCandidates(serviceIds, masterId)
  if (candidates.length === 0) {
    return { month, availableDates: [], minDate, maxDate }
  }

  const context = await loadAvailabilityContext(
    candidates.map((candidate) => candidate.masterId),
    from,
    to,
    settings.timezone,
    excludeAppointmentId,
  )

  const availableDates: string[] = []
  const total = diffDateKeys(to, from)
  for (let offset = 0; offset <= total; offset += 1) {
    const dateKey = addDaysToDateKey(from, offset)
    if (slotsForDay(candidates, context, dateKey, settings).length > 0) {
      availableDates.push(dateKey)
    }
  }

  return { month, availableDates, minDate, maxDate }
}

export type PreparedGroup = {
  categoryId: string
  candidate: MasterCandidate
  startAt: Date
  endAt: Date
}

/**
 * Проверяет, что выбранное время действительно является свободным окном
 * (а не произвольной минутой), и определяет мастера для «любого специалиста».
 */
export async function prepareGroup(
  input: { serviceIds: string[]; masterId: string | null; startAt: string },
  settings: SalonSettings,
  options: { excludeAppointmentId?: string; ignoreLeadTime?: boolean } = {},
): Promise<PreparedGroup> {
  const startAt = new Date(input.startAt)
  if (Number.isNaN(startAt.getTime())) throw badRequest('Некорректное время записи')

  const services = await prisma.service.findMany({
    where: { id: { in: input.serviceIds } },
    select: { id: true, categoryId: true },
  })
  if (services.length !== new Set(input.serviceIds).size) {
    throw notFound('Часть услуг больше не доступна')
  }
  const categoryIds = new Set(services.map((service) => service.categoryId))
  if (categoryIds.size !== 1) {
    throw badRequest('Услуги одной записи должны быть из одной категории')
  }
  const categoryId = [...categoryIds][0]

  const moment = toSalonMoment(startAt, settings.timezone)
  const { minDate, maxDate } = bookingRange(settings)
  if (diffDateKeys(moment.dateKey, minDate) < 0 || diffDateKeys(moment.dateKey, maxDate) > 0) {
    throw badRequest(`Записаться можно на период до ${settings.bookingHorizonDays} дней вперёд`)
  }

  const candidates = await loadMasterCandidates(input.serviceIds, input.masterId)
  if (candidates.length === 0) {
    throw conflict('Нет мастеров, которые выполняют выбранные услуги')
  }

  const context = await loadAvailabilityContext(
    candidates.map((candidate) => candidate.masterId),
    moment.dateKey,
    moment.dateKey,
    settings.timezone,
    options.excludeAppointmentId,
  )

  const effectiveSettings = options.ignoreLeadTime
    ? { ...settings, minLeadTimeMinutes: 0 }
    : settings
  const slots = slotsForDay(candidates, context, moment.dateKey, effectiveSettings)
  const slot = slots.find((item) => item.startMinute === moment.minute)
  if (!slot) throw conflict('Это время больше не свободно. Выберите другое окно.')

  const candidate = candidates.find((item) => item.masterId === slot.masterId)
  if (!candidate) throw conflict('Не удалось подобрать мастера на это время')

  const endAt = salonMomentToUtc(
    moment.dateKey,
    moment.minute + candidate.totalDurationMin,
    settings.timezone,
  )

  return { categoryId, candidate, startAt, endAt }
}

const createSchema = z.object({
  groups: z
    .array(
      z.object({
        categoryId: z.string().optional(),
        serviceIds: z.array(z.string()).min(1, 'Выберите услуги'),
        masterId: z.string().nullable().optional(),
        startAt: z.string(),
      }),
    )
    .min(1, 'Нечего записывать'),
  comment: z.string().trim().max(500).optional(),
})

/** Создание записей: одна на каждую категорию, всё в одной транзакции. */
export async function handleCreateAppointments(ctx: RouteContext): Promise<unknown> {
  requireMethod(ctx, 'POST')
  const auth = await resolveAuth(ctx)
  const user = requireUser(auth)

  const parsed = createSchema.safeParse(readBody<CreateAppointmentsRequest>(ctx))
  if (!parsed.success) {
    throw badRequest(parsed.error.issues[0]?.message ?? 'Проверьте параметры записи')
  }

  const settings = await getSettings()
  const prepared: PreparedGroup[] = []
  for (const group of parsed.data.groups) {
    prepared.push(
      await prepareGroup(
        {
          serviceIds: group.serviceIds,
          masterId: group.masterId ?? null,
          startAt: group.startAt,
        },
        settings,
      ),
    )
  }

  // Клиент не может находиться в двух местах одновременно.
  for (let i = 0; i < prepared.length; i += 1) {
    for (let j = i + 1; j < prepared.length; j += 1) {
      if (
        overlaps(
          prepared[i].startAt.getTime(),
          prepared[i].endAt.getTime(),
          prepared[j].startAt.getTime(),
          prepared[j].endAt.getTime(),
        )
      ) {
        throw conflict('Выбранные записи накладываются друг на друга по времени')
      }
    }
  }

  const groupId = crypto.randomUUID()
  const createdIds = await prisma.$transaction(async (tx) => {
    const ids: string[] = []
    for (const group of prepared) {
      // Повторная проверка внутри транзакции — защита от одновременных записей.
      const clash = await tx.appointment.findFirst({
        where: {
          masterId: group.candidate.masterId,
          status: { in: ['BOOKED', 'COMPLETED'] },
          startAt: { lt: group.endAt },
          endAt: { gt: group.startAt },
        },
        select: { id: true },
      })
      if (clash) throw conflict('Это время только что заняли. Выберите другое окно.')

      const created = await tx.appointment.create({
        data: {
          clientId: user.id,
          masterId: group.candidate.masterId,
          categoryId: group.categoryId,
          startAt: group.startAt,
          endAt: group.endAt,
          totalPriceKopecks: group.candidate.totalPriceKopecks,
          totalDurationMin: group.candidate.totalDurationMin,
          comment: parsed.data.comment ?? null,
          groupId: prepared.length > 1 ? groupId : null,
          createdById: user.id,
          services: {
            create: group.candidate.offers.map((offer) => ({
              serviceId: offer.serviceId,
              title: offer.title,
              priceKopecks: offer.priceKopecks,
              durationMin: offer.durationMin,
            })),
          },
        },
        select: { id: true },
      })
      ids.push(created.id)
    }
    return ids
  })

  const appointments = await prisma.appointment.findMany({
    where: { id: { in: createdIds } },
    include: notifyInclude,
    orderBy: { startAt: 'asc' },
  })
  await notifyCreated(appointments, settings)

  const titles = await categoryTitleMap()
  const full = await prisma.appointment.findMany({
    where: { id: { in: createdIds } },
    include: appointmentInclude,
    orderBy: { startAt: 'asc' },
  })

  return {
    appointments: full.map((appointment) =>
      toAppointmentDto(appointment, { settings, categoryTitles: titles }),
    ),
  }
}

/** Мои записи: предстоящие и история. */
export async function handleMyAppointments(ctx: RouteContext): Promise<AppointmentsResponse> {
  requireMethod(ctx, 'GET')
  const auth = await resolveAuth(ctx)
  const user = requireUser(auth)
  const settings = await getSettings()
  const titles = await categoryTitleMap()
  const now = new Date()

  const appointments = await prisma.appointment.findMany({
    where: { clientId: user.id },
    include: appointmentInclude,
    orderBy: { startAt: 'desc' },
  })

  const upcoming = appointments
    .filter(
      (appointment) => appointment.status === 'BOOKED' && appointment.endAt.getTime() >= now.getTime(),
    )
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
  const past = appointments.filter((appointment) => !upcoming.includes(appointment))

  return {
    upcoming: upcoming.map((appointment) =>
      toAppointmentDto(appointment, { settings, categoryTitles: titles, now }),
    ),
    past: past.map((appointment) =>
      toAppointmentDto(appointment, { settings, categoryTitles: titles, now }),
    ),
  }
}

async function loadOwnAppointment(auth: AuthContext, appointmentId: string) {
  const user = requireUser(auth)
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: notifyInclude,
  })
  if (!appointment) throw notFound('Запись не найдена')
  if (appointment.clientId !== user.id) throw forbidden('Это не ваша запись')
  return appointment
}

function assertClientWindow(startAt: Date, settings: SalonSettings): void {
  const hoursLeft = (startAt.getTime() - Date.now()) / 3600000
  if (hoursLeft < settings.clientCancelCutoffHours) {
    throw forbidden(
      `Изменить запись самостоятельно можно не позже чем за ${settings.clientCancelCutoffHours} ч до начала. Свяжитесь с салоном.`,
    )
  }
}

export async function handleCancelAppointment(
  ctx: RouteContext,
  appointmentId: string,
): Promise<unknown> {
  requireMethod(ctx, 'POST')
  const auth = await resolveAuth(ctx)
  const settings = await getSettings()
  const appointment = await loadOwnAppointment(auth, appointmentId)

  if (appointment.status !== 'BOOKED') throw badRequest('Эту запись уже нельзя отменить')
  assertClientWindow(appointment.startAt, settings)

  const updated = await prisma.appointment.update({
    where: { id: appointment.id },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelReason: 'Отменено клиентом',
    },
    include: notifyInclude,
  })
  await notifyCancelled(updated, settings, false)

  const titles = await categoryTitleMap()
  return { appointment: toAppointmentDto(updated, { settings, categoryTitles: titles }) }
}

const rescheduleSchema = z.object({
  startAt: z.string(),
  masterId: z.string().nullable().optional(),
})

export async function handleRescheduleAppointment(
  ctx: RouteContext,
  appointmentId: string,
): Promise<unknown> {
  requireMethod(ctx, 'POST')
  const auth = await resolveAuth(ctx)
  const settings = await getSettings()
  const appointment = await loadOwnAppointment(auth, appointmentId)

  if (appointment.status !== 'BOOKED') throw badRequest('Эту запись уже нельзя перенести')
  assertClientWindow(appointment.startAt, settings)

  const parsed = rescheduleSchema.safeParse(readBody(ctx))
  if (!parsed.success) throw badRequest('Укажите новое время')

  const serviceIds = appointment.services.map((service) => service.serviceId)
  const prepared = await prepareGroup(
    {
      serviceIds,
      masterId: parsed.data.masterId ?? appointment.masterId,
      startAt: parsed.data.startAt,
    },
    settings,
    { excludeAppointmentId: appointment.id },
  )

  const previousStart = appointment.startAt
  const updated = await prisma.$transaction(async (tx) => {
    const clash = await tx.appointment.findFirst({
      where: {
        masterId: prepared.candidate.masterId,
        status: { in: ['BOOKED', 'COMPLETED'] },
        startAt: { lt: prepared.endAt },
        endAt: { gt: prepared.startAt },
        id: { not: appointment.id },
      },
      select: { id: true },
    })
    if (clash) throw conflict('Это время только что заняли. Выберите другое окно.')

    await tx.appointmentService.deleteMany({ where: { appointmentId: appointment.id } })
    return tx.appointment.update({
      where: { id: appointment.id },
      data: {
        masterId: prepared.candidate.masterId,
        startAt: prepared.startAt,
        endAt: prepared.endAt,
        totalPriceKopecks: prepared.candidate.totalPriceKopecks,
        totalDurationMin: prepared.candidate.totalDurationMin,
        services: {
          create: prepared.candidate.offers.map((offer) => ({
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

  await notifyRescheduled(updated, settings, previousStart, appointment.master.user?.telegramId)

  const titles = await categoryTitleMap()
  return { appointment: toAppointmentDto(updated, { settings, categoryTitles: titles }) }
}

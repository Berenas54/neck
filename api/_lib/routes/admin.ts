import { randomInt, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type {
  AdminCatalogResponse,
  AdminMastersResponse,
  MasterStatsDto,
  ScheduleDayDto,
  ScheduleResponse,
  StatsResponse,
} from '../../../lib/api-types'
import {
  addDaysToDateKey,
  dateKeyToDbDate,
  daysInMonth,
  dbDateToKey,
  diffDateKeys,
  salonDayStartUtc,
  salonTodayKey,
  toDateKey,
  toSalonMoment,
  weekdayOfDateKey,
} from '../../../lib/time'
import { requireAdmin, resolveAuth } from '../auth'
import {
  badRequest,
  notFound,
  queryString,
  readBody,
  requireMethod,
  type RouteContext,
} from '../http'
import { prisma } from '../prisma'
import { appointmentInclude, toAppointmentDto } from '../serialize'
import { getSettings } from '../settings'

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-\d{2}$/
const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function generateLinkCode(length = 6): string {
  let code = ''
  for (let i = 0; i < length; i += 1) {
    code += LINK_CODE_ALPHABET[randomInt(LINK_CODE_ALPHABET.length)]
  }
  return code
}

const minuteField = z.number().int().min(0).max(24 * 60)

const masterServiceSchema = z.object({
  serviceId: z.string(),
  priceKopecks: z.number().int().min(0).nullable().optional(),
  durationMin: z.number().int().min(5).max(600).nullable().optional(),
})

const masterSchema = z.object({
  name: z.string().trim().min(2).max(80),
  specialization: z.string().trim().min(2).max(120),
  avatarUrl: z.string().trim().max(500).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  services: z.array(masterServiceSchema).optional(),
})

async function listMasters(): Promise<AdminMastersResponse> {
  const masters = await prisma.master.findMany({
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { services: true, user: { select: { telegramId: true } } },
  })

  return {
    masters: masters.map((master) => ({
      id: master.id,
      name: master.name,
      specialization: master.specialization,
      avatarUrl: master.avatarUrl,
      description: master.description,
      isActive: master.isActive,
      sortOrder: master.sortOrder,
      serviceIds: master.services.map((link) => link.serviceId),
      overrides: Object.fromEntries(
        master.services.map((link) => [
          link.serviceId,
          { priceKopecks: link.priceOverrideKopecks, durationMin: link.durationOverrideMin },
        ]),
      ),
      linkedTelegramId: master.user?.telegramId ? master.user.telegramId.toString() : null,
      linkCode: master.linkCode,
      linkCodeExpiresAt: master.linkCodeExpiresAt ? master.linkCodeExpiresAt.toISOString() : null,
    })),
  }
}

async function upsertMasterServices(
  masterId: string,
  services: z.infer<typeof masterServiceSchema>[],
): Promise<void> {
  const serviceIds = services.map((service) => service.serviceId)
  await prisma.$transaction([
    prisma.masterService.deleteMany({
      where: { masterId, serviceId: { notIn: serviceIds.length > 0 ? serviceIds : ['__none__'] } },
    }),
    ...services.map((service) =>
      prisma.masterService.upsert({
        where: { masterId_serviceId: { masterId, serviceId: service.serviceId } },
        update: {
          priceOverrideKopecks: service.priceKopecks ?? null,
          durationOverrideMin: service.durationMin ?? null,
        },
        create: {
          masterId,
          serviceId: service.serviceId,
          priceOverrideKopecks: service.priceKopecks ?? null,
          durationOverrideMin: service.durationMin ?? null,
        },
      }),
    ),
  ])
}

async function deleteMaster(id: string): Promise<void> {
  const master = await prisma.master.findUnique({ where: { id } })
  if (!master) throw notFound('Мастер не найден')

  await prisma.$transaction(async (tx) => {
    if (master.userId) {
      await tx.user.update({ where: { id: master.userId }, data: { role: 'USER' } })
    }
    const appointments = await tx.appointment.findMany({
      where: { masterId: id },
      select: { id: true },
    })
    const appointmentIds = appointments.map((item) => item.id)
    if (appointmentIds.length > 0) {
      await tx.notificationLog.deleteMany({ where: { appointmentId: { in: appointmentIds } } })
      await tx.appointmentService.deleteMany({ where: { appointmentId: { in: appointmentIds } } })
      await tx.appointment.deleteMany({ where: { masterId: id } })
    }
    await tx.master.delete({ where: { id } })
  })
}

async function handleMasters(ctx: RouteContext, segments: string[]): Promise<unknown> {
  const [id, action] = segments

  if (!id) {
    if (ctx.method === 'GET') return listMasters()
    if (ctx.method === 'POST') {
      const parsed = masterSchema.safeParse(readBody(ctx))
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'Проверьте данные мастера')
      }
      const settings = await getSettings()
      const master = await prisma.master.create({
        data: {
          name: parsed.data.name,
          specialization: parsed.data.specialization,
          avatarUrl: parsed.data.avatarUrl ?? null,
          description: parsed.data.description ?? null,
          isActive: parsed.data.isActive ?? true,
          sortOrder: parsed.data.sortOrder ?? 0,
          // Базовый график: рабочие будни с часами салона по умолчанию.
          workTemplates: {
            create: [1, 2, 3, 4, 5].map((weekday) => ({
              weekday,
              startMinute: settings.defaultWorkStartMinute,
              endMinute: settings.defaultWorkEndMinute,
            })),
          },
        },
      })
      if (parsed.data.services) await upsertMasterServices(master.id, parsed.data.services)
      return listMasters()
    }
    requireMethod(ctx, 'GET', 'POST')
  }

  if (action === 'link-code') {
    requireMethod(ctx, 'POST')
    const code = generateLinkCode()
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
    await prisma.master.update({
      where: { id },
      data: { linkCode: code, linkCodeExpiresAt: expiresAt, userId: null },
    })
    return { code, expiresAt: expiresAt.toISOString() }
  }

  if (action === 'unlink') {
    requireMethod(ctx, 'POST')
    const master = await prisma.master.findUnique({ where: { id } })
    if (!master) throw notFound('Мастер не найден')
    if (master.userId) {
      await prisma.user.update({ where: { id: master.userId }, data: { role: 'USER' } })
    }
    await prisma.master.update({ where: { id }, data: { userId: null } })
    return listMasters()
  }

  if (action === 'delete') {
    requireMethod(ctx, 'POST', 'DELETE')
    await deleteMaster(id)
    return listMasters()
  }

  if (!action) {
    if (ctx.method === 'PATCH' || ctx.method === 'PUT') {
      const parsed = masterSchema.partial().safeParse(readBody(ctx))
      if (!parsed.success) throw badRequest('Проверьте данные мастера')
      await prisma.master.update({
        where: { id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.specialization !== undefined
            ? { specialization: parsed.data.specialization }
            : {}),
          ...(parsed.data.avatarUrl !== undefined ? { avatarUrl: parsed.data.avatarUrl } : {}),
          ...(parsed.data.description !== undefined
            ? { description: parsed.data.description }
            : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
          ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
        },
      })
      if (parsed.data.services) await upsertMasterServices(id, parsed.data.services)
      return listMasters()
    }
    if (ctx.method === 'DELETE') {
      await deleteMaster(id)
      return listMasters()
    }
    requireMethod(ctx, 'PATCH', 'PUT', 'DELETE')
  }

  throw notFound('Неизвестный маршрут мастеров')
}

async function getSchedule(ctx: RouteContext): Promise<ScheduleResponse> {
  const masterId = queryString(ctx, 'masterId')
  if (!masterId) throw badRequest('Укажите мастера')
  const month = queryString(ctx, 'month')
  if (!month || !MONTH_RE.test(month)) throw badRequest('Укажите месяц в формате ГГГГ-ММ')

  const settings = await getSettings()
  const [year, monthNumber] = month.split('-').map(Number)
  const dayCount = daysInMonth(year, monthNumber)
  const firstKey = toDateKey(year, monthNumber, 1)
  const lastKey = toDateKey(year, monthNumber, dayCount)

  const [templates, workDays, breaks, appointments] = await Promise.all([
    prisma.workTemplate.findMany({ where: { masterId } }),
    prisma.workDay.findMany({
      where: {
        masterId,
        date: {
          gte: dateKeyToDbDate(firstKey),
          lte: dateKeyToDbDate(lastKey),
        },
      },
    }),
    prisma.break.findMany({
      where: {
        masterId,
        date: {
          gte: dateKeyToDbDate(firstKey),
          lte: dateKeyToDbDate(lastKey),
        },
      },
      orderBy: { startMinute: 'asc' },
    }),
    prisma.appointment.findMany({
      where: {
        masterId,
        status: { in: ['BOOKED', 'COMPLETED'] },
        startAt: {
          gte: salonDayStartUtc(firstKey, settings.timezone),
          lt: salonDayStartUtc(addDaysToDateKey(lastKey, 1), settings.timezone),
        },
      },
      select: { startAt: true },
    }),
  ])

  const templateByWeekday = new Map(templates.map((item) => [item.weekday, item]))
  const workDayByKey = new Map(workDays.map((item) => [dbDateToKey(item.date), item]))
  const breaksByKey = new Map<string, typeof breaks>()
  for (const item of breaks) {
    const key = dbDateToKey(item.date)
    const list = breaksByKey.get(key)
    if (list) list.push(item)
    else breaksByKey.set(key, [item])
  }
  const countByKey = new Map<string, number>()
  for (const appointment of appointments) {
    const key = toSalonMoment(appointment.startAt, settings.timezone).dateKey
    countByKey.set(key, (countByKey.get(key) ?? 0) + 1)
  }

  const days: ScheduleDayDto[] = []
  for (let day = 1; day <= dayCount; day += 1) {
    const dateKey = toDateKey(year, monthNumber, day)
    const override = workDayByKey.get(dateKey)
    const template = templateByWeekday.get(weekdayOfDateKey(dateKey))

    let effectiveStart: number | null = null
    let effectiveEnd: number | null = null
    if (override?.isDayOff) {
      effectiveStart = null
      effectiveEnd = null
    } else if (override && override.startMinute !== null && override.endMinute !== null) {
      effectiveStart = override.startMinute
      effectiveEnd = override.endMinute
    } else if (template) {
      effectiveStart = template.startMinute
      effectiveEnd = template.endMinute
    }

    days.push({
      dateKey,
      isDayOff: override?.isDayOff ?? false,
      startMinute: override?.startMinute ?? null,
      endMinute: override?.endMinute ?? null,
      effectiveStartMinute: effectiveStart,
      effectiveEndMinute: effectiveEnd,
      appointmentCount: countByKey.get(dateKey) ?? 0,
      breaks: (breaksByKey.get(dateKey) ?? []).map((item) => ({
        id: item.id,
        startMinute: item.startMinute,
        endMinute: item.endMinute,
        reason: item.reason,
      })),
    })
  }

  return {
    masterId,
    month,
    template: [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
      const item = templateByWeekday.get(weekday)
      return {
        weekday,
        isWorking: Boolean(item),
        startMinute: item?.startMinute ?? settings.defaultWorkStartMinute,
        endMinute: item?.endMinute ?? settings.defaultWorkEndMinute,
      }
    }),
    days,
  }
}

const templateSchema = z.object({
  masterId: z.string(),
  days: z
    .array(
      z.object({
        weekday: z.number().int().min(1).max(7),
        isWorking: z.boolean(),
        startMinute: minuteField,
        endMinute: minuteField,
      }),
    )
    .min(1),
})

const daySchema = z.object({
  masterId: z.string(),
  dateKey: z.string().regex(DATE_KEY_RE),
  isDayOff: z.boolean(),
  startMinute: minuteField.nullable().optional(),
  endMinute: minuteField.nullable().optional(),
  /** true — убрать переопределение и вернуться к шаблону недели. */
  reset: z.boolean().optional(),
})

const breakSchema = z.object({
  masterId: z.string(),
  dateKey: z.string().regex(DATE_KEY_RE),
  startMinute: minuteField,
  endMinute: minuteField,
  reason: z.string().trim().max(200).optional(),
})

async function handleSchedule(ctx: RouteContext, segments: string[]): Promise<unknown> {
  const [resource, id] = segments

  if (!resource) {
    requireMethod(ctx, 'GET')
    return getSchedule(ctx)
  }

  if (resource === 'template') {
    requireMethod(ctx, 'PUT', 'POST')
    const parsed = templateSchema.safeParse(readBody(ctx))
    if (!parsed.success) throw badRequest('Проверьте расписание недели')
    for (const day of parsed.data.days) {
      if (day.isWorking && day.endMinute <= day.startMinute) {
        throw badRequest('Время окончания должно быть позже начала')
      }
    }
    await prisma.$transaction([
      prisma.workTemplate.deleteMany({ where: { masterId: parsed.data.masterId } }),
      prisma.workTemplate.createMany({
        data: parsed.data.days
          .filter((day) => day.isWorking)
          .map((day) => ({
            masterId: parsed.data.masterId,
            weekday: day.weekday,
            startMinute: day.startMinute,
            endMinute: day.endMinute,
          })),
      }),
    ])
    return { ok: true }
  }

  if (resource === 'day') {
    requireMethod(ctx, 'PUT', 'POST')
    const parsed = daySchema.safeParse(readBody(ctx))
    if (!parsed.success) throw badRequest('Проверьте параметры дня')
    const date = dateKeyToDbDate(parsed.data.dateKey)

    if (parsed.data.reset) {
      await prisma.workDay.deleteMany({
        where: { masterId: parsed.data.masterId, date },
      })
      return { ok: true }
    }

    if (
      !parsed.data.isDayOff &&
      parsed.data.startMinute != null &&
      parsed.data.endMinute != null &&
      parsed.data.endMinute <= parsed.data.startMinute
    ) {
      throw badRequest('Время окончания должно быть позже начала')
    }

    await prisma.workDay.upsert({
      where: { masterId_date: { masterId: parsed.data.masterId, date } },
      update: {
        isDayOff: parsed.data.isDayOff,
        startMinute: parsed.data.startMinute ?? null,
        endMinute: parsed.data.endMinute ?? null,
      },
      create: {
        masterId: parsed.data.masterId,
        date,
        isDayOff: parsed.data.isDayOff,
        startMinute: parsed.data.startMinute ?? null,
        endMinute: parsed.data.endMinute ?? null,
      },
    })
    return { ok: true }
  }

  if (resource === 'break') {
    if (ctx.method === 'POST') {
      const parsed = breakSchema.safeParse(readBody(ctx))
      if (!parsed.success) throw badRequest('Проверьте параметры перерыва')
      if (parsed.data.endMinute <= parsed.data.startMinute) {
        throw badRequest('Время окончания перерыва должно быть позже начала')
      }
      await prisma.break.create({
        data: {
          masterId: parsed.data.masterId,
          date: dateKeyToDbDate(parsed.data.dateKey),
          startMinute: parsed.data.startMinute,
          endMinute: parsed.data.endMinute,
          reason: parsed.data.reason ?? null,
        },
      })
      return { ok: true }
    }
    if (ctx.method === 'DELETE') {
      if (!id) throw badRequest('Не указан перерыв')
      await prisma.break.delete({ where: { id } })
      return { ok: true }
    }
    requireMethod(ctx, 'POST', 'DELETE')
  }

  throw notFound('Неизвестный маршрут расписания')
}

async function getStats(ctx: RouteContext): Promise<StatsResponse> {
  const settings = await getSettings()
  const today = salonTodayKey(settings.timezone)
  const from = queryString(ctx, 'from') ?? addDaysToDateKey(today, -29)
  const to = queryString(ctx, 'to') ?? today
  if (!DATE_KEY_RE.test(from) || !DATE_KEY_RE.test(to) || diffDateKeys(to, from) < 0) {
    throw badRequest('Некорректный период')
  }

  const appointments = await prisma.appointment.findMany({
    where: {
      startAt: {
        gte: salonDayStartUtc(from, settings.timezone),
        lt: salonDayStartUtc(addDaysToDateKey(to, 1), settings.timezone),
      },
    },
    include: appointmentInclude,
    orderBy: { startAt: 'desc' },
  })

  const categories = await prisma.category.findMany({ select: { id: true, title: true } })
  const titles = new Map(categories.map((category) => [category.id, category.title]))

  const byMaster = new Map<string, MasterStatsDto & { serviceCounts: Map<string, { title: string; count: number }> }>()

  for (const appointment of appointments) {
    let entry = byMaster.get(appointment.masterId)
    if (!entry) {
      entry = {
        masterId: appointment.masterId,
        masterName: appointment.master.name,
        completedCount: 0,
        bookedCount: 0,
        cancelledCount: 0,
        noShowCount: 0,
        revenueKopecks: 0,
        averageKopecks: 0,
        topServices: [],
        serviceCounts: new Map(),
      }
      byMaster.set(appointment.masterId, entry)
    }

    if (appointment.status === 'COMPLETED') {
      entry.completedCount += 1
      entry.revenueKopecks += appointment.totalPriceKopecks
      for (const service of appointment.services) {
        const current = entry.serviceCounts.get(service.serviceId)
        entry.serviceCounts.set(service.serviceId, {
          title: service.title,
          count: (current?.count ?? 0) + 1,
        })
      }
    } else if (appointment.status === 'BOOKED') {
      entry.bookedCount += 1
    } else if (appointment.status === 'CANCELLED') {
      entry.cancelledCount += 1
    } else if (appointment.status === 'NO_SHOW') {
      entry.noShowCount += 1
    }
  }

  const masters: MasterStatsDto[] = [...byMaster.values()]
    .map((entry) => ({
      masterId: entry.masterId,
      masterName: entry.masterName,
      completedCount: entry.completedCount,
      bookedCount: entry.bookedCount,
      cancelledCount: entry.cancelledCount,
      noShowCount: entry.noShowCount,
      revenueKopecks: entry.revenueKopecks,
      averageKopecks:
        entry.completedCount > 0 ? Math.round(entry.revenueKopecks / entry.completedCount) : 0,
      topServices: [...entry.serviceCounts.entries()]
        .map(([serviceId, value]) => ({ serviceId, title: value.title, count: value.count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
    }))
    .sort((a, b) => b.revenueKopecks - a.revenueKopecks)

  const completedCount = masters.reduce((sum, master) => sum + master.completedCount, 0)
  const revenueKopecks = masters.reduce((sum, master) => sum + master.revenueKopecks, 0)

  return {
    from,
    to,
    totals: {
      completedCount,
      revenueKopecks,
      cancelledCount: masters.reduce((sum, master) => sum + master.cancelledCount, 0),
      averageKopecks: completedCount > 0 ? Math.round(revenueKopecks / completedCount) : 0,
    },
    masters,
    history: appointments.map((appointment) =>
      toAppointmentDto(appointment, {
        settings,
        categoryTitles: titles,
        viewerCanManage: true,
        includeClient: true,
      }),
    ),
  }
}

const settingsSchema = z.object({
  salonName: z.string().trim().min(2).max(120).optional(),
  bookingHorizonDays: z.number().int().min(1).max(365).optional(),
  minLeadTimeMinutes: z.number().int().min(0).max(24 * 60).optional(),
  clientCancelCutoffHours: z.number().int().min(0).max(168).optional(),
  defaultWorkStartMinute: minuteField.optional(),
  defaultWorkEndMinute: minuteField.optional(),
})

const categorySchema = z.object({
  title: z.string().trim().min(2).max(80),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
})

const serviceSchema = z.object({
  categoryId: z.string().min(1),
  title: z.string().trim().min(2).max(160),
  durationMin: z.number().int().min(5).max(600),
  priceKopecks: z.number().int().min(0).optional(),
  price: z.number().min(0).optional(),
  components: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
})

function toPriceKopecks(data: { priceKopecks?: number; price?: number }, required: boolean): number | undefined {
  if (data.priceKopecks !== undefined) return data.priceKopecks
  if (data.price !== undefined) return Math.round(data.price * 100)
  if (required) throw badRequest('Укажите цену')
  return undefined
}

async function listCatalogAdmin(): Promise<AdminCatalogResponse> {
  const [categories, services] = await Promise.all([
    prisma.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: { _count: { select: { services: true } } },
    }),
    prisma.service.findMany({
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    }),
  ])

  return {
    categories: categories.map((category) => ({
      id: category.id,
      title: category.title,
      sortOrder: category.sortOrder,
      isActive: category.isActive,
      serviceCount: category._count.services,
    })),
    services: services.map((service) => ({
      id: service.id,
      categoryId: service.categoryId,
      title: service.title,
      durationMin: service.durationMin,
      priceKopecks: service.priceKopecks,
      components: service.components,
      description: service.description,
      isActive: service.isActive,
      sortOrder: service.sortOrder,
    })),
  }
}

async function nextCategorySortOrder(): Promise<number> {
  const last = await prisma.category.aggregate({ _max: { sortOrder: true } })
  return (last._max.sortOrder ?? 0) + 10
}

async function nextServiceSortOrder(categoryId: string): Promise<number> {
  const last = await prisma.service.aggregate({
    where: { categoryId },
    _max: { sortOrder: true },
  })
  return (last._max.sortOrder ?? 0) + 10
}

async function handleCategories(ctx: RouteContext, segments: string[]): Promise<unknown> {
  const [id, action] = segments

  if (!id) {
    if (ctx.method === 'GET') return listCatalogAdmin()
    if (ctx.method === 'POST') {
      const parsed = categorySchema.safeParse(readBody(ctx))
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'Проверьте данные категории')
      }
      await prisma.category.create({
        data: {
          id: randomUUID(),
          title: parsed.data.title,
          isActive: parsed.data.isActive ?? true,
          sortOrder: parsed.data.sortOrder ?? (await nextCategorySortOrder()),
        },
      })
      return listCatalogAdmin()
    }
    requireMethod(ctx, 'GET', 'POST')
  }

  if (action === 'delete') {
    requireMethod(ctx, 'POST', 'DELETE')
    const category = await prisma.category.findUnique({ where: { id } })
    if (!category) throw notFound('Категория не найдена')
    await prisma.$transaction([
      prisma.category.update({ where: { id }, data: { isActive: false } }),
      prisma.service.updateMany({ where: { categoryId: id }, data: { isActive: false } }),
    ])
    return listCatalogAdmin()
  }

  if (!action) {
    if (ctx.method === 'PATCH' || ctx.method === 'PUT') {
      const parsed = categorySchema.partial().safeParse(readBody(ctx))
      if (!parsed.success) throw badRequest('Проверьте данные категории')
      await prisma.category.update({
        where: { id },
        data: {
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
          ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
        },
      })
      if (parsed.data.isActive === false) {
        await prisma.service.updateMany({ where: { categoryId: id }, data: { isActive: false } })
      }
      return listCatalogAdmin()
    }
    if (ctx.method === 'DELETE') {
      const category = await prisma.category.findUnique({ where: { id } })
      if (!category) throw notFound('Категория не найдена')
      await prisma.$transaction([
        prisma.category.update({ where: { id }, data: { isActive: false } }),
        prisma.service.updateMany({ where: { categoryId: id }, data: { isActive: false } }),
      ])
      return listCatalogAdmin()
    }
    requireMethod(ctx, 'PATCH', 'PUT', 'DELETE')
  }

  throw notFound('Неизвестный маршрут категорий')
}

async function handleServices(ctx: RouteContext, segments: string[]): Promise<unknown> {
  const [id, action] = segments

  if (!id) {
    if (ctx.method === 'GET') return listCatalogAdmin()
    if (ctx.method === 'POST') {
      const parsed = serviceSchema.safeParse(readBody(ctx))
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message ?? 'Проверьте данные услуги')
      }
      const category = await prisma.category.findUnique({ where: { id: parsed.data.categoryId } })
      if (!category) throw notFound('Категория не найдена')
      await prisma.service.create({
        data: {
          id: randomUUID(),
          categoryId: parsed.data.categoryId,
          title: parsed.data.title,
          durationMin: parsed.data.durationMin,
          priceKopecks: toPriceKopecks(parsed.data, true) ?? 0,
          components: parsed.data.components ?? [],
          description: parsed.data.description ?? null,
          isActive: parsed.data.isActive ?? true,
          sortOrder: parsed.data.sortOrder ?? (await nextServiceSortOrder(parsed.data.categoryId)),
        },
      })
      return listCatalogAdmin()
    }
    requireMethod(ctx, 'GET', 'POST')
  }

  if (action === 'delete') {
    requireMethod(ctx, 'POST', 'DELETE')
    const service = await prisma.service.findUnique({ where: { id } })
    if (!service) throw notFound('Услуга не найдена')
    await prisma.service.update({ where: { id }, data: { isActive: false } })
    return listCatalogAdmin()
  }

  if (!action) {
    if (ctx.method === 'PATCH' || ctx.method === 'PUT') {
      const parsed = serviceSchema.partial().safeParse(readBody(ctx))
      if (!parsed.success) throw badRequest('Проверьте данные услуги')
      if (parsed.data.categoryId) {
        const category = await prisma.category.findUnique({ where: { id: parsed.data.categoryId } })
        if (!category) throw notFound('Категория не найдена')
      }
      const priceKopecks = toPriceKopecks(
        { priceKopecks: parsed.data.priceKopecks, price: parsed.data.price },
        false,
      )
      await prisma.service.update({
        where: { id },
        data: {
          ...(parsed.data.categoryId !== undefined ? { categoryId: parsed.data.categoryId } : {}),
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.durationMin !== undefined ? { durationMin: parsed.data.durationMin } : {}),
          ...(priceKopecks !== undefined ? { priceKopecks } : {}),
          ...(parsed.data.components !== undefined ? { components: parsed.data.components } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
          ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
        },
      })
      return listCatalogAdmin()
    }
    if (ctx.method === 'DELETE') {
      const service = await prisma.service.findUnique({ where: { id } })
      if (!service) throw notFound('Услуга не найдена')
      await prisma.service.update({ where: { id }, data: { isActive: false } })
      return listCatalogAdmin()
    }
    requireMethod(ctx, 'PATCH', 'PUT', 'DELETE')
  }

  throw notFound('Неизвестный маршрут услуг')
}

export async function handleAdmin(ctx: RouteContext, segments: string[]): Promise<unknown> {
  const auth = await resolveAuth(ctx)
  requireAdmin(auth)
  const [resource, ...rest] = segments

  if (resource === 'catalog') {
    requireMethod(ctx, 'GET', 'POST')
    return listCatalogAdmin()
  }
  if (resource === 'categories') return handleCategories(ctx, rest)
  if (resource === 'services') return handleServices(ctx, rest)
  if (resource === 'masters') return handleMasters(ctx, rest)
  if (resource === 'schedule') return handleSchedule(ctx, rest)
  if (resource === 'stats') {
    requireMethod(ctx, 'GET')
    return getStats(ctx)
  }
  if (resource === 'settings') {
    if (ctx.method === 'GET') return { settings: await getSettings() }
    requireMethod(ctx, 'PUT', 'PATCH')
    const parsed = settingsSchema.safeParse(readBody(ctx))
    if (!parsed.success) throw badRequest('Проверьте настройки')
    await getSettings()
    const updated = await prisma.salonSettings.update({ where: { id: 1 }, data: parsed.data })
    return { settings: updated }
  }

  throw notFound('Неизвестный маршрут админки')
}

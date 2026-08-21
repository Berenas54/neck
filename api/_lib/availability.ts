import type { Interval } from '../../lib/slots'
import { computeDaySlots } from '../../lib/slots'
import {
  addDaysToDateKey,
  dbDateToKey,
  salonDayStartUtc,
  salonTodayKey,
  toSalonMoment,
  weekdayOfDateKey,
} from '../../lib/time'
import { badRequest, conflict, notFound } from './http'
import type { SalonSettings } from './models'
import { prisma } from './prisma'

export type ServiceOffer = {
  serviceId: string
  title: string
  durationMin: number
  priceKopecks: number
}

export type MasterCandidate = {
  masterId: string
  masterName: string
  specialization: string
  avatarUrl: string | null
  description: string | null
  sortOrder: number
  offers: ServiceOffer[]
  totalDurationMin: number
  totalPriceKopecks: number
}

/**
 * Мастера, которые выполняют ВСЕ переданные услуги, с итоговой ценой и
 * длительностью (с учётом персональных переопределений).
 */
export async function loadMasterCandidates(
  serviceIds: string[],
  onlyMasterId?: string | null,
): Promise<MasterCandidate[]> {
  if (serviceIds.length === 0) throw badRequest('Не выбрана ни одна услуга')

  const services = await prisma.service.findMany({
    where: { id: { in: serviceIds }, isActive: true },
  })
  if (services.length !== new Set(serviceIds).size) {
    throw notFound('Часть услуг больше не доступна, обновите список')
  }

  const masters = await prisma.master.findMany({
    where: {
      isActive: true,
      ...(onlyMasterId ? { id: onlyMasterId } : {}),
    },
    include: {
      services: { where: { serviceId: { in: serviceIds } } },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  })

  const serviceById = new Map(services.map((service) => [service.id, service]))
  const candidates: MasterCandidate[] = []

  for (const master of masters) {
    const linkByService = new Map(master.services.map((link) => [link.serviceId, link]))
    // Мастер подходит только если умеет все выбранные услуги.
    if (serviceIds.some((id) => !linkByService.has(id))) continue

    const offers: ServiceOffer[] = serviceIds.map((id) => {
      const service = serviceById.get(id)!
      const link = linkByService.get(id)!
      return {
        serviceId: id,
        title: service.title,
        durationMin: link.durationOverrideMin ?? service.durationMin,
        priceKopecks: link.priceOverrideKopecks ?? service.priceKopecks,
      }
    })

    candidates.push({
      masterId: master.id,
      masterName: master.name,
      specialization: master.specialization,
      avatarUrl: master.avatarUrl,
      description: master.description,
      sortOrder: master.sortOrder,
      offers,
      totalDurationMin: offers.reduce((sum, offer) => sum + offer.durationMin, 0),
      totalPriceKopecks: offers.reduce((sum, offer) => sum + offer.priceKopecks, 0),
    })
  }

  return candidates
}

type AvailabilityContext = {
  shiftOf: (masterId: string, dateKey: string) => Interval | null
  busyOf: (masterId: string, dateKey: string) => Interval[]
  loadOf: (masterId: string, dateKey: string) => number
}

/**
 * Одним пакетом загружает расписание, перерывы и занятость мастеров
 * на диапазон дат, чтобы не ходить в базу по каждому дню.
 */
export async function loadAvailabilityContext(
  masterIds: string[],
  fromDateKey: string,
  toDateKey: string,
  timezone: string,
  excludeAppointmentId?: string,
): Promise<AvailabilityContext> {
  const rangeStart = salonDayStartUtc(fromDateKey, timezone)
  const rangeEnd = salonDayStartUtc(addDaysToDateKey(toDateKey, 1), timezone)

  const [templates, workDays, breaks, appointments] = await Promise.all([
    prisma.workTemplate.findMany({ where: { masterId: { in: masterIds } } }),
    prisma.workDay.findMany({
      where: {
        masterId: { in: masterIds },
        date: { gte: rangeStart, lt: rangeEnd },
      },
    }),
    prisma.break.findMany({
      where: {
        masterId: { in: masterIds },
        date: { gte: rangeStart, lt: rangeEnd },
      },
    }),
    prisma.appointment.findMany({
      where: {
        masterId: { in: masterIds },
        status: { in: ['BOOKED', 'COMPLETED'] },
        startAt: { lt: rangeEnd },
        endAt: { gt: rangeStart },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
      select: { masterId: true, startAt: true, endAt: true },
    }),
  ])

  const templateMap = new Map<string, Interval>()
  for (const template of templates) {
    templateMap.set(`${template.masterId}|${template.weekday}`, {
      start: template.startMinute,
      end: template.endMinute,
    })
  }

  const workDayMap = new Map<string, { isDayOff: boolean; start: number | null; end: number | null }>()
  for (const day of workDays) {
    workDayMap.set(`${day.masterId}|${dbDateToKey(day.date)}`, {
      isDayOff: day.isDayOff,
      start: day.startMinute,
      end: day.endMinute,
    })
  }

  const busyMap = new Map<string, Interval[]>()
  const loadMap = new Map<string, number>()

  const pushBusy = (masterId: string, dateKey: string, interval: Interval) => {
    const key = `${masterId}|${dateKey}`
    const list = busyMap.get(key)
    if (list) list.push(interval)
    else busyMap.set(key, [interval])
  }

  for (const item of breaks) {
    pushBusy(item.masterId, dbDateToKey(item.date), {
      start: item.startMinute,
      end: item.endMinute,
    })
  }

  for (const appointment of appointments) {
    const start = toSalonMoment(appointment.startAt, timezone)
    const end = toSalonMoment(appointment.endAt, timezone)
    // Запись почти всегда внутри одного дня, но на всякий случай обрезаем.
    if (start.dateKey === end.dateKey) {
      pushBusy(appointment.masterId, start.dateKey, { start: start.minute, end: end.minute })
    } else {
      pushBusy(appointment.masterId, start.dateKey, { start: start.minute, end: 24 * 60 })
      pushBusy(appointment.masterId, end.dateKey, { start: 0, end: end.minute })
    }
    const loadKey = `${appointment.masterId}|${start.dateKey}`
    loadMap.set(loadKey, (loadMap.get(loadKey) ?? 0) + 1)
  }

  return {
    shiftOf(masterId, dateKey) {
      const override = workDayMap.get(`${masterId}|${dateKey}`)
      if (override) {
        if (override.isDayOff) return null
        if (override.start !== null && override.end !== null && override.end > override.start) {
          return { start: override.start, end: override.end }
        }
      }
      const template = templateMap.get(`${masterId}|${weekdayOfDateKey(dateKey)}`)
      if (!template || template.end <= template.start) return null
      return template
    },
    busyOf(masterId, dateKey) {
      return busyMap.get(`${masterId}|${dateKey}`) ?? []
    },
    loadOf(masterId, dateKey) {
      return loadMap.get(`${masterId}|${dateKey}`) ?? 0
    },
  }
}

export type ComputedSlot = {
  startMinute: number
  masterId: string
  masterName: string
  durationMin: number
  priceKopecks: number
}

/** Минимальная минута, с которой можно записаться в указанный день. */
export function earliestMinuteFor(
  dateKey: string,
  settings: SalonSettings,
  now: Date = new Date(),
): number {
  const today = salonTodayKey(settings.timezone, now)
  if (dateKey !== today) return 0
  const moment = toSalonMoment(now, settings.timezone)
  return moment.minute + settings.minLeadTimeMinutes
}

/** Окна на конкретный день. Для «любого специалиста» выбирается менее загруженный. */
export function slotsForDay(
  candidates: MasterCandidate[],
  context: AvailabilityContext,
  dateKey: string,
  settings: SalonSettings,
  now: Date = new Date(),
): ComputedSlot[] {
  const earliestMinute = earliestMinuteFor(dateKey, settings, now)
  const byStart = new Map<number, ComputedSlot>()

  for (const candidate of candidates) {
    const starts = computeDaySlots({
      shift: context.shiftOf(candidate.masterId, dateKey),
      busy: context.busyOf(candidate.masterId, dateKey),
      durationMin: candidate.totalDurationMin,
      earliestMinute,
    })
    for (const startMinute of starts) {
      const existing = byStart.get(startMinute)
      if (existing) {
        // При равном времени отдаём приоритет менее загруженному мастеру.
        const existingLoad = context.loadOf(existing.masterId, dateKey)
        const currentLoad = context.loadOf(candidate.masterId, dateKey)
        if (currentLoad >= existingLoad) continue
      }
      byStart.set(startMinute, {
        startMinute,
        masterId: candidate.masterId,
        masterName: candidate.masterName,
        durationMin: candidate.totalDurationMin,
        priceKopecks: candidate.totalPriceKopecks,
      })
    }
  }

  return [...byStart.values()].sort((a, b) => a.startMinute - b.startMinute)
}

/** Границы, в которых вообще разрешена запись. */
export function bookingRange(settings: SalonSettings, now: Date = new Date()) {
  const minDate = salonTodayKey(settings.timezone, now)
  const maxDate = addDaysToDateKey(minDate, settings.bookingHorizonDays)
  return { minDate, maxDate }
}

/**
 * Проверка, что выбранное окно всё ещё свободно.
 * Вызывается повторно при создании записи, чтобы двое не заняли одно время.
 */
export async function assertSlotAvailable(
  masterId: string,
  startAt: Date,
  endAt: Date,
  excludeAppointmentId?: string,
): Promise<void> {
  const clash = await prisma.appointment.findFirst({
    where: {
      masterId,
      status: { in: ['BOOKED', 'COMPLETED'] },
      startAt: { lt: endAt },
      endAt: { gt: startAt },
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
    },
    select: { id: true },
  })
  if (clash) {
    throw conflict('Это время уже заняли. Выберите другое окно.')
  }
}

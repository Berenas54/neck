import { createHmac, createPublicKey, randomInt, randomUUID, timingSafeEqual, verify } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>

type AuthUser = {
  id: string
  role: 'USER' | 'WORKER' | 'ADMIN'
  masterId: string | null
  name: string
  phone: string
  telegramId: string
}

type Settings = {
  salonName: string
  timezone: string
  currency: string
  bookingHorizonDays: number
  minLeadTimeMinutes: number
  clientCancelCutoffHours: number
  defaultWorkStartMinute: number
  defaultWorkEndMinute: number
}

function json(res: VercelResponse, status: number, payload: unknown): void {
  res.status(status).json(payload)
}

function abort(message: string, status = 401): never {
  const error = new Error(message) as Error & { status: number }
  error.status = status
  throw error
}

function botToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '')
}

function bodyOf(req: VercelRequest): Record<string, unknown> {
  const raw = req.body
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
}

function decodeB64(value: string): string | null {
  try {
    const text = Buffer.from(value, 'base64').toString('utf8')
    return text.includes('hash=') ? text : null
  } catch {
    return null
  }
}

function readInitData(req: VercelRequest): string | null {
  const body = bodyOf(req)
  if (typeof body.initDataB64 === 'string') {
    const decoded = decodeB64(body.initDataB64.trim())
    if (decoded) return decoded
  }
  if (typeof body.initData === 'string' && body.initData.trim()) return body.initData.trim()
  const header = req.headers['x-telegram-init-data']
  if (typeof header !== 'string' || !header.trim()) return null
  return decodeB64(header.trim()) ?? header.trim()
}

function hmacOk(initData: string, token: string): boolean {
  const params = new URLSearchParams(initData)
  const hash = params.get('hash')
  if (!hash) return false
  const pairs: string[] = []
  params.forEach((value, key) => {
    if (key === 'hash' || key === 'signature') return
    pairs.push(`${key}=${value}`)
  })
  pairs.sort()
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const expected = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex')
  try {
    const a = Buffer.from(hash, 'hex')
    const b = Buffer.from(expected, 'hex')
    return a.length === b.length && timingSafeEqual(a, b)
  } catch {
    return false
  }
}

function ed25519Ok(initData: string, botId: string): boolean {
  try {
    const params = new URLSearchParams(initData)
    const signature = params.get('signature')
    if (!signature || !botId) return false
    const pairs: string[] = []
    params.forEach((value, key) => {
      if (key === 'hash' || key === 'signature') return
      pairs.push(`${key}=${value}`)
    })
    pairs.sort()
    const payload = Buffer.from(`${botId}:WebAppData\n${pairs.join('\n')}`)
    const normalized = signature.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from('302a300506032b6570032100', 'hex'),
        Buffer.from('e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d', 'hex'),
      ]),
      format: 'der',
      type: 'spki',
    })
    return verify(null, payload, key, Buffer.from(padded, 'base64'))
  } catch {
    return false
  }
}

function telegramId(req: VercelRequest): string {
  const initData = readInitData(req)
  const token = botToken()
  if (!initData) abort('Требуется авторизация в Telegram')
  if (!token) abort('На сервере не задан TELEGRAM_BOT_TOKEN')
  const botId = token.includes(':') ? token.slice(0, token.indexOf(':')) : ''
  if (!hmacOk(initData, token) && !ed25519Ok(initData, botId)) {
    abort('Подпись Telegram не совпадает')
  }
  const parsed = JSON.parse(new URLSearchParams(initData).get('user') ?? '{}') as { id?: number | string }
  if (parsed.id === undefined) abort('Telegram не передал идентификатор')
  return String(parsed.id)
}

function queryValue(req: VercelRequest, key: string): string | undefined {
  const value = req.query[key]
  if (Array.isArray(value)) return value[0]
  return typeof value === 'string' ? value : undefined
}

function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + days)
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function tzOffsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant)
  const map: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number(part.value)
  }
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour % 24, map.minute, map.second)
  return (asUtc - (instant.getTime() - instant.getMilliseconds())) / 60000
}

function dayStartUtc(dateKey: string, timeZone: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number)
  const naive = Date.UTC(year, month - 1, day)
  let offset = tzOffsetMinutes(new Date(naive), timeZone)
  let result = naive - offset * 60000
  offset = tzOffsetMinutes(new Date(result), timeZone)
  result = naive - offset * 60000
  return new Date(result)
}

function todayKey(timeZone: string): string {
  const offset = tzOffsetMinutes(new Date(), timeZone)
  const shifted = new Date(Date.now() + offset * 60000)
  const y = shifted.getUTCFullYear()
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const d = String(shifted.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

async function loadAuth(sql: Sql, req: VercelRequest): Promise<{ user: AuthUser; settings: Settings }> {
  const tid = telegramId(req)
  const users = (await sql`
    SELECT u.id, u.role, u.name, u.phone, u."telegramId"::text AS "telegramId", m.id AS "masterId"
    FROM "User" u
    LEFT JOIN "Master" m ON m."userId" = u.id
    WHERE u."telegramId" = ${tid}
  `) as AuthUser[]
  const row = users[0]
  if (!row) abort('Сначала завершите регистрацию', 403)

  const adminIds = (process.env.ADMIN_TELEGRAM_IDS ?? '').split(/[,\s;]+/).map((item) => item.trim())
  if (adminIds.includes(tid) && row.role !== 'ADMIN') {
    await sql`UPDATE "User" SET role = 'ADMIN', "updatedAt" = NOW() WHERE id = ${row.id}`
    row.role = 'ADMIN'
  }

  const settingRows = (await sql`SELECT * FROM "SalonSettings" WHERE id = 1`) as Array<Record<string, unknown>>
  const raw = settingRows[0] ?? {}
  return {
    user: row,
    settings: {
      salonName: String(raw.salonName ?? 'Салон красоты'),
      timezone: String(raw.timezone ?? 'Europe/Minsk'),
      currency: String(raw.currency ?? 'BYN'),
      bookingHorizonDays: Number(raw.bookingHorizonDays ?? 30),
      minLeadTimeMinutes: Number(raw.minLeadTimeMinutes ?? 60),
      clientCancelCutoffHours: Number(raw.clientCancelCutoffHours ?? 2),
      defaultWorkStartMinute: Number(raw.defaultWorkStartMinute ?? 540),
      defaultWorkEndMinute: Number(raw.defaultWorkEndMinute ?? 1200),
    },
  }
}

type AppointmentRow = {
  id: string
  groupId: string | null
  status: 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'
  categoryId: string | null
  categoryTitle: string | null
  startAt: string | Date
  endAt: string | Date
  totalPriceKopecks: number
  totalDurationMin: number
  comment: string | null
  masterId: string
  masterName: string
  specialization: string
  avatarUrl: string | null
  description: string | null
  clientId?: string
  clientName?: string
  clientPhone?: string
  clientTelegramId?: string | number | bigint
}

type ServiceRow = {
  id: string
  appointmentId: string
  serviceId: string
  title: string
  priceKopecks: number
  durationMin: number
}

function toIso(value: string | Date): string {
  return new Date(value).toISOString()
}

function mapAppointment(
  row: AppointmentRow,
  services: ServiceRow[],
  settings: Settings,
  options: { includeClient: boolean; viewerCanManage: boolean; now: Date },
) {
  const startAt = new Date(row.startAt)
  const hoursUntilStart = (startAt.getTime() - options.now.getTime()) / 3600000
  const allowed =
    row.status === 'BOOKED' &&
    (options.viewerCanManage || hoursUntilStart >= settings.clientCancelCutoffHours)

  return {
    id: row.id,
    groupId: row.groupId,
    status: row.status,
    categoryId: row.categoryId,
    categoryTitle: row.categoryTitle,
    startAt: toIso(row.startAt),
    endAt: toIso(row.endAt),
    totalPriceKopecks: Number(row.totalPriceKopecks),
    totalDurationMin: Number(row.totalDurationMin),
    comment: row.comment,
    master: {
      id: row.masterId,
      name: row.masterName,
      specialization: row.specialization,
      avatarUrl: row.avatarUrl,
      description: row.description,
    },
    services: services.map((service) => ({
      id: service.id,
      serviceId: service.serviceId,
      title: service.title,
      priceKopecks: Number(service.priceKopecks),
      durationMin: Number(service.durationMin),
    })),
    client:
      options.includeClient && row.clientId
        ? {
            id: row.clientId,
            name: String(row.clientName ?? ''),
            phone: String(row.clientPhone ?? ''),
            telegramId: String(row.clientTelegramId ?? ''),
          }
        : undefined,
    canCancel: allowed,
    canReschedule: allowed,
  }
}

async function attachServices(sql: Sql, rows: Array<{ id: string }>): Promise<Map<string, ServiceRow[]>> {
  const map = new Map<string, ServiceRow[]>()
  if (rows.length === 0) return map
  const ids = rows.map((row) => row.id)
  const services = (await sql`
    SELECT id, "appointmentId", "serviceId", title, "priceKopecks", "durationMin"
    FROM "AppointmentService"
    WHERE "appointmentId" = ANY(${ids})
    ORDER BY title
  `) as ServiceRow[]
  for (const service of services) {
    const list = map.get(service.appointmentId) ?? []
    list.push(service)
    map.set(service.appointmentId, list)
  }
  return map
}

async function myAppointments(sql: Sql, user: AuthUser, settings: Settings) {
  const rows = (await sql`
    SELECT
      a.id, a."groupId", a.status, a."categoryId", c.title AS "categoryTitle",
      a."startAt", a."endAt", a."totalPriceKopecks", a."totalDurationMin", a.comment,
      m.id AS "masterId", m.name AS "masterName", m.specialization, m."avatarUrl", m.description
    FROM "Appointment" a
    JOIN "Master" m ON m.id = a."masterId"
    LEFT JOIN "Category" c ON c.id = a."categoryId"
    WHERE a."clientId" = ${user.id}
    ORDER BY a."startAt" DESC
  `) as AppointmentRow[]
  const services = await attachServices(sql, rows)
  const now = new Date()
  const dtos = rows.map((row) =>
    mapAppointment(row, services.get(row.id) ?? [], settings, {
      includeClient: false,
      viewerCanManage: false,
      now,
    }),
  )
  const upcoming = dtos
    .filter((item, index) => rows[index].status === 'BOOKED' && new Date(item.endAt).getTime() >= now.getTime())
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
  const upcomingIds = new Set(upcoming.map((item) => item.id))
  return { upcoming, past: dtos.filter((item) => !upcomingIds.has(item.id)) }
}

async function rangeAppointments(
  sql: Sql,
  settings: Settings,
  from: string,
  to: string,
  masterId: string | null,
  includeClient: boolean,
) {
  const fromUtc = dayStartUtc(from, settings.timezone).toISOString()
  const toUtc = dayStartUtc(addDays(to, 1), settings.timezone).toISOString()
  const rows = (
    masterId
      ? await sql`
          SELECT
            a.id, a."groupId", a.status, a."categoryId", c.title AS "categoryTitle",
            a."startAt", a."endAt", a."totalPriceKopecks", a."totalDurationMin", a.comment,
            m.id AS "masterId", m.name AS "masterName", m.specialization, m."avatarUrl", m.description,
            u.id AS "clientId", u.name AS "clientName", u.phone AS "clientPhone", u."telegramId" AS "clientTelegramId"
          FROM "Appointment" a
          JOIN "Master" m ON m.id = a."masterId"
          JOIN "User" u ON u.id = a."clientId"
          LEFT JOIN "Category" c ON c.id = a."categoryId"
          WHERE a."startAt" >= ${fromUtc} AND a."startAt" < ${toUtc} AND a."masterId" = ${masterId}
          ORDER BY a."startAt" DESC
        `
      : await sql`
          SELECT
            a.id, a."groupId", a.status, a."categoryId", c.title AS "categoryTitle",
            a."startAt", a."endAt", a."totalPriceKopecks", a."totalDurationMin", a.comment,
            m.id AS "masterId", m.name AS "masterName", m.specialization, m."avatarUrl", m.description,
            u.id AS "clientId", u.name AS "clientName", u.phone AS "clientPhone", u."telegramId" AS "clientTelegramId"
          FROM "Appointment" a
          JOIN "Master" m ON m.id = a."masterId"
          JOIN "User" u ON u.id = a."clientId"
          LEFT JOIN "Category" c ON c.id = a."categoryId"
          WHERE a."startAt" >= ${fromUtc} AND a."startAt" < ${toUtc}
          ORDER BY a."startAt" DESC
        `
  ) as AppointmentRow[]
  const services = await attachServices(sql, rows)
  const now = new Date()
  return rows.map((row) =>
    mapAppointment(row, services.get(row.id) ?? [], settings, {
      includeClient,
      viewerCanManage: true,
      now,
    }),
  )
}

function statsFrom(history: ReturnType<typeof mapAppointment>[], from: string, to: string) {
  type Entry = {
    masterId: string
    masterName: string
    completedCount: number
    bookedCount: number
    cancelledCount: number
    noShowCount: number
    revenueKopecks: number
    serviceCounts: Map<string, { title: string; count: number }>
  }
  const byMaster = new Map<string, Entry>()
  for (const appointment of history) {
    let entry = byMaster.get(appointment.master.id)
    if (!entry) {
      entry = {
        masterId: appointment.master.id,
        masterName: appointment.master.name,
        completedCount: 0,
        bookedCount: 0,
        cancelledCount: 0,
        noShowCount: 0,
        revenueKopecks: 0,
        serviceCounts: new Map(),
      }
      byMaster.set(appointment.master.id, entry)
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
    } else if (appointment.status === 'BOOKED') entry.bookedCount += 1
    else if (appointment.status === 'CANCELLED') entry.cancelledCount += 1
    else if (appointment.status === 'NO_SHOW') entry.noShowCount += 1
  }

  const masters = [...byMaster.values()]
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
    history,
  }
}

function str(body: Record<string, unknown>, key: string, fallback = ''): string {
  const value = body[key]
  if (value === null || value === undefined) return fallback
  return String(value)
}

function strList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return value.split(',').map((item) => item.trim()).filter(Boolean)
  return []
}

function weekdayOf(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number)
  const wd = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return wd === 0 ? 7 : wd
}

function toDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function dbDateKey(value: string | Date): string {
  const date = new Date(value)
  return toDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

function salonMoment(instant: Date, timeZone: string): { dateKey: string; minute: number } {
  const offset = tzOffsetMinutes(instant, timeZone)
  const shifted = new Date(instant.getTime() + offset * 60000)
  return {
    dateKey: toDateKey(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate()),
    minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  }
}

function salonToUtc(dateKey: string, minute: number, timeZone: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number)
  const naive = Date.UTC(year, month - 1, day) + minute * 60000
  let offset = tzOffsetMinutes(new Date(naive), timeZone)
  let result = naive - offset * 60000
  offset = tzOffsetMinutes(new Date(result), timeZone)
  result = naive - offset * 60000
  return new Date(result)
}

type Interval = { start: number; end: number }

function computeStarts(shift: Interval | null, busy: Interval[], durationMin: number, earliestMinute: number): number[] {
  if (!shift || durationMin <= 0) return []
  const clamped = busy
    .map((interval) => ({ start: Math.max(interval.start, shift.start), end: Math.min(interval.end, shift.end) }))
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start)
  const merged: Interval[] = []
  for (const item of clamped) {
    const last = merged[merged.length - 1]
    if (last && item.start <= last.end) last.end = Math.max(last.end, item.end)
    else merged.push({ ...item })
  }
  const free: Interval[] = []
  let cursor = shift.start
  for (const block of merged) {
    if (block.end <= cursor) continue
    if (block.start >= shift.end) break
    if (block.start > cursor) free.push({ start: cursor, end: Math.min(block.start, shift.end) })
    cursor = Math.max(cursor, block.end)
    if (cursor >= shift.end) break
  }
  if (cursor < shift.end) free.push({ start: cursor, end: shift.end })
  const starts: number[] = []
  for (const interval of free) {
    let start = interval.start
    while (start + durationMin <= interval.end) {
      if (start >= earliestMinute) starts.push(start)
      start += durationMin
    }
  }
  return starts
}

type Candidate = {
  masterId: string
  masterName: string
  specialization: string
  avatarUrl: string | null
  description: string | null
  offers: Array<{ serviceId: string; title: string; durationMin: number; priceKopecks: number }>
  totalDurationMin: number
  totalPriceKopecks: number
}

async function loadCandidates(sql: Sql, serviceIds: string[], onlyMasterId?: string | null): Promise<Candidate[]> {
  if (serviceIds.length === 0) abort('Не выбрана ни одна услуга', 400)
  const services = (await sql`
    SELECT id, title, "durationMin", "priceKopecks" FROM "Service" WHERE id = ANY(${serviceIds}) AND "isActive" = true
  `) as Array<{ id: string; title: string; durationMin: number; priceKopecks: number }>
  if (services.length !== new Set(serviceIds).size) abort('Часть услуг больше не доступна, обновите список', 404)
  const serviceById = new Map(services.map((service) => [service.id, service]))
  const masters = (
    onlyMasterId
      ? await sql`SELECT id, name, specialization, "avatarUrl", description, "sortOrder" FROM "Master" WHERE "isActive" = true AND id = ${onlyMasterId}`
      : await sql`SELECT id, name, specialization, "avatarUrl", description, "sortOrder" FROM "Master" WHERE "isActive" = true ORDER BY "sortOrder", name`
  ) as Array<{
    id: string
    name: string
    specialization: string
    avatarUrl: string | null
    description: string | null
    sortOrder: number
  }>
  const links = (await sql`
    SELECT "masterId", "serviceId", "priceOverrideKopecks", "durationOverrideMin"
    FROM "MasterService" WHERE "serviceId" = ANY(${serviceIds})
  `) as Array<{ masterId: string; serviceId: string; priceOverrideKopecks: number | null; durationOverrideMin: number | null }>
  const byMaster = new Map<string, typeof links>()
  for (const link of links) {
    const list = byMaster.get(link.masterId) ?? []
    list.push(link)
    byMaster.set(link.masterId, list)
  }
  const candidates: Candidate[] = []
  for (const master of masters) {
    const masterLinks = byMaster.get(master.id) ?? []
    const linkByService = new Map(masterLinks.map((link) => [link.serviceId, link]))
    if (serviceIds.some((id) => !linkByService.has(id))) continue
    const offers = serviceIds.map((id) => {
      const service = serviceById.get(id)!
      const link = linkByService.get(id)!
      return {
        serviceId: id,
        title: service.title,
        durationMin: link.durationOverrideMin ?? Number(service.durationMin),
        priceKopecks: link.priceOverrideKopecks ?? Number(service.priceKopecks),
      }
    })
    candidates.push({
      masterId: master.id,
      masterName: master.name,
      specialization: master.specialization,
      avatarUrl: master.avatarUrl,
      description: master.description,
      offers,
      totalDurationMin: offers.reduce((sum, offer) => sum + offer.durationMin, 0),
      totalPriceKopecks: offers.reduce((sum, offer) => sum + offer.priceKopecks, 0),
    })
  }
  return candidates
}

type Avail = {
  shiftOf: (masterId: string, dateKey: string) => Interval | null
  busyOf: (masterId: string, dateKey: string) => Interval[]
  loadOf: (masterId: string, dateKey: string) => number
}

async function loadAvailability(
  sql: Sql,
  masterIds: string[],
  fromDateKey: string,
  toDateKey: string,
  timezone: string,
  excludeAppointmentId?: string,
): Promise<Avail> {
  if (masterIds.length === 0) {
    return { shiftOf: () => null, busyOf: () => [], loadOf: () => 0 }
  }
  const rangeStart = dayStartUtc(fromDateKey, timezone).toISOString()
  const rangeEnd = dayStartUtc(addDays(toDateKey, 1), timezone).toISOString()
  const [templates, workDays, breaks, appointments] = await Promise.all([
    sql`SELECT "masterId", weekday, "startMinute", "endMinute" FROM "WorkTemplate" WHERE "masterId" = ANY(${masterIds})` as Promise<
      Array<{ masterId: string; weekday: number; startMinute: number; endMinute: number }>
    >,
    sql`SELECT "masterId", date, "isDayOff", "startMinute", "endMinute" FROM "WorkDay" WHERE "masterId" = ANY(${masterIds}) AND date >= ${fromDateKey}::date AND date < ${addDays(toDateKey, 1)}::date` as Promise<
      Array<{ masterId: string; date: string | Date; isDayOff: boolean; startMinute: number | null; endMinute: number | null }>
    >,
    sql`SELECT "masterId", date, "startMinute", "endMinute" FROM "Break" WHERE "masterId" = ANY(${masterIds}) AND date >= ${fromDateKey}::date AND date < ${addDays(toDateKey, 1)}::date` as Promise<
      Array<{ masterId: string; date: string | Date; startMinute: number; endMinute: number }>
    >,
    (excludeAppointmentId
      ? sql`SELECT "masterId", "startAt", "endAt" FROM "Appointment" WHERE "masterId" = ANY(${masterIds}) AND status IN ('BOOKED', 'COMPLETED') AND "startAt" < ${rangeEnd} AND "endAt" > ${rangeStart} AND id <> ${excludeAppointmentId}`
      : sql`SELECT "masterId", "startAt", "endAt" FROM "Appointment" WHERE "masterId" = ANY(${masterIds}) AND status IN ('BOOKED', 'COMPLETED') AND "startAt" < ${rangeEnd} AND "endAt" > ${rangeStart}`) as Promise<
      Array<{ masterId: string; startAt: string | Date; endAt: string | Date }>
    >,
  ])

  const templateMap = new Map<string, Interval>()
  for (const template of templates) {
    templateMap.set(`${template.masterId}|${template.weekday}`, {
      start: Number(template.startMinute),
      end: Number(template.endMinute),
    })
  }
  const workDayMap = new Map<string, { isDayOff: boolean; start: number | null; end: number | null }>()
  for (const day of workDays) {
    workDayMap.set(`${day.masterId}|${dbDateKey(day.date)}`, {
      isDayOff: Boolean(day.isDayOff),
      start: day.startMinute === null ? null : Number(day.startMinute),
      end: day.endMinute === null ? null : Number(day.endMinute),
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
    pushBusy(item.masterId, dbDateKey(item.date), { start: Number(item.startMinute), end: Number(item.endMinute) })
  }
  for (const appointment of appointments) {
    const start = salonMoment(new Date(appointment.startAt), timezone)
    const end = salonMoment(new Date(appointment.endAt), timezone)
    if (start.dateKey === end.dateKey) pushBusy(appointment.masterId, start.dateKey, { start: start.minute, end: end.minute })
    else {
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
      const template = templateMap.get(`${masterId}|${weekdayOf(dateKey)}`)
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

function slotsForDay(
  candidates: Candidate[],
  context: Avail,
  dateKey: string,
  settings: Settings,
): Array<{ startMinute: number; masterId: string; masterName: string; durationMin: number; priceKopecks: number }> {
  const today = todayKey(settings.timezone)
  let earliest = 0
  if (dateKey === today) {
    const now = salonMoment(new Date(), settings.timezone)
    earliest = now.minute + settings.minLeadTimeMinutes
  }
  const byStart = new Map<number, { startMinute: number; masterId: string; masterName: string; durationMin: number; priceKopecks: number }>()
  for (const candidate of candidates) {
    const starts = computeStarts(
      context.shiftOf(candidate.masterId, dateKey),
      context.busyOf(candidate.masterId, dateKey),
      candidate.totalDurationMin,
      earliest,
    )
    for (const startMinute of starts) {
      const existing = byStart.get(startMinute)
      if (existing && context.loadOf(candidate.masterId, dateKey) >= context.loadOf(existing.masterId, dateKey)) continue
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

function bookingRange(settings: Settings) {
  const minDate = todayKey(settings.timezone)
  return { minDate, maxDate: addDays(minDate, settings.bookingHorizonDays) }
}

async function requireAppointment(sql: Sql, id: string): Promise<AppointmentRow & { clientId: string }> {
  const rows = (await sql`
    SELECT
      a.id, a."groupId", a.status, a."categoryId", c.title AS "categoryTitle",
      a."startAt", a."endAt", a."totalPriceKopecks", a."totalDurationMin", a.comment,
      a."clientId",
      m.id AS "masterId", m.name AS "masterName", m.specialization, m."avatarUrl", m.description
    FROM "Appointment" a
    JOIN "Master" m ON m.id = a."masterId"
    LEFT JOIN "Category" c ON c.id = a."categoryId"
    WHERE a.id = ${id}
  `) as Array<AppointmentRow & { clientId: string }>
  const row = rows[0]
  if (!row) abort('Запись не найдена', 404)
  return row
}

function adminIds(): string[] {
  return (process.env.ADMIN_TELEGRAM_IDS ?? '')
    .split(/[,\s;]+/)
    .map((item) => item.trim())
    .filter((item) => /^\d+$/.test(item))
}

async function sendHtml(chatId: string, text: string): Promise<void> {
  const token = botToken()
  if (!token || !chatId || !/^\d+$/.test(chatId)) return
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      }),
    })
  } catch {
    // бот заблокирован
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function formatWhen(startAt: string | Date, timezone: string): string {
  return new Date(startAt).toLocaleString('ru-BY', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatMoneyText(kopecks: number, currency: string): string {
  const value = Number(kopecks) / 100
  const text = Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, '')
  return `${text} ${currency}`
}

function formatDurationText(minutes: number): string {
  const hours = Math.floor(Number(minutes) / 60)
  const rest = Number(minutes) % 60
  if (hours === 0) return `${rest} мин`
  if (rest === 0) return `${hours} ч`
  return `${hours} ч ${rest} мин`
}

type NotifyAppointment = {
  id: string
  startAt: string | Date
  masterName: string
  masterTelegramId: string
  services: { title: string }[]
  totalPriceKopecks: number
  totalDurationMin: number
  clientName: string
  clientPhone: string
  clientTelegramId: string
}

async function masterTelegramId(sql: Sql, masterId: string): Promise<string> {
  const rows = (await sql`
    SELECT COALESCE(u."telegramId"::text, '') AS "telegramId"
    FROM "Master" m
    LEFT JOIN "User" u ON u.id = m."userId"
    WHERE m.id = ${masterId}
  `) as Array<{ telegramId: string }>
  return rows[0]?.telegramId ?? ''
}

async function loadNotifyAppointments(sql: Sql, ids: string[]): Promise<NotifyAppointment[]> {
  if (ids.length === 0) return []
  const rows = (await sql`
    SELECT
      a.id, a."startAt", a."totalPriceKopecks", a."totalDurationMin",
      m.name AS "masterName",
      COALESCE(mu."telegramId"::text, '') AS "masterTelegramId",
      u.name AS "clientName", u.phone AS "clientPhone", u."telegramId"::text AS "clientTelegramId"
    FROM "Appointment" a
    JOIN "Master" m ON m.id = a."masterId"
    JOIN "User" u ON u.id = a."clientId"
    LEFT JOIN "User" mu ON mu.id = m."userId"
    WHERE a.id = ANY(${ids})
    ORDER BY a."startAt"
  `) as Array<{
    id: string
    startAt: string | Date
    totalPriceKopecks: number
    totalDurationMin: number
    masterName: string
    masterTelegramId: string
    clientName: string
    clientPhone: string
    clientTelegramId: string
  }>
  const services = await attachServices(sql, rows)
  return rows.map((row) => ({
    id: row.id,
    startAt: row.startAt,
    masterName: row.masterName,
    masterTelegramId: row.masterTelegramId,
    services: services.get(row.id) ?? [],
    totalPriceKopecks: Number(row.totalPriceKopecks),
    totalDurationMin: Number(row.totalDurationMin),
    clientName: row.clientName,
    clientPhone: row.clientPhone,
    clientTelegramId: String(row.clientTelegramId ?? ''),
  }))
}

function appointmentSummary(appointment: NotifyAppointment, settings: Settings): string {
  const services = appointment.services.map((service) => escapeHtml(service.title)).join(', ')
  const total = `${formatMoneyText(appointment.totalPriceKopecks, settings.currency)} · ${formatDurationText(appointment.totalDurationMin)}`
  return [
    `🗓 <b>${escapeHtml(formatWhen(appointment.startAt, settings.timezone))}</b>`,
    `💅 Мастер: ${escapeHtml(appointment.masterName)}`,
    services ? `📋 ${services}` : '',
    `💰 ${total}`,
  ]
    .filter(Boolean)
    .join('\n')
}

function clientLine(appointment: NotifyAppointment): string {
  return `👤 ${escapeHtml(appointment.clientName)} · ${escapeHtml(appointment.clientPhone)}`
}

async function notifyStaff(appointment: NotifyAppointment, text: string): Promise<void> {
  const recipients = new Set<string>(adminIds())
  if (appointment.masterTelegramId) recipients.add(appointment.masterTelegramId)
  recipients.delete(appointment.clientTelegramId)
  await Promise.all([...recipients].map((id) => sendHtml(id, text)))
}

async function notifyNew(sql: Sql, ids: string[], settings: Settings): Promise<void> {
  const appointments = await loadNotifyAppointments(sql, ids)
  if (appointments.length === 0) return
  const client = appointments[0]

  await sendHtml(
    client.clientTelegramId,
    [
      appointments.length > 1
        ? `✅ <b>Вы записаны — ${appointments.length} услуги</b>`
        : '✅ <b>Вы записаны</b>',
      '',
      ...appointments.map((appointment) => appointmentSummary(appointment, settings)),
      '',
      'Если планы изменятся, запись можно перенести или отменить в приложении.',
    ].join('\n'),
  )

  await Promise.all(
    appointments.map((appointment) =>
      notifyStaff(
        appointment,
        ['🆕 <b>Новая запись</b>', '', appointmentSummary(appointment, settings), clientLine(appointment)].join('\n'),
      ),
    ),
  )

  for (const id of ids) {
    await sql`INSERT INTO "NotificationLog" (id, "appointmentId", kind, "sentAt") VALUES (${randomUUID()}, ${id}, 'CREATED', NOW()) ON CONFLICT ("appointmentId", kind) DO NOTHING`
  }
}

async function notifyCancelled(
  sql: Sql,
  id: string,
  settings: Settings,
  cancelledByStaff: boolean,
): Promise<void> {
  const appointment = (await loadNotifyAppointments(sql, [id]))[0]
  if (!appointment) return
  const details = appointmentSummary(appointment, settings)
  await sendHtml(
    appointment.clientTelegramId,
    [
      '❌ <b>Запись отменена</b>',
      '',
      details,
      '',
      cancelledByStaff
        ? 'Свяжитесь с салоном, если нужно подобрать другое время.'
        : 'Вы можете записаться заново в приложении.',
    ].join('\n'),
  )
  await notifyStaff(
    appointment,
    [
      cancelledByStaff ? '❌ <b>Запись отменена салоном</b>' : '❌ <b>Клиент отменил запись</b>',
      '',
      details,
      clientLine(appointment),
    ].join('\n'),
  )
}

async function notifyRescheduled(
  sql: Sql,
  id: string,
  settings: Settings,
  previousStart: string | Date,
  previousMasterTelegramId?: string,
): Promise<void> {
  const appointment = (await loadNotifyAppointments(sql, [id]))[0]
  if (!appointment) return
  const wasWhen = formatWhen(previousStart, settings.timezone)
  const details = appointmentSummary(appointment, settings)
  const clientText = ['🔄 <b>Запись перенесена</b>', '', `Было: ${escapeHtml(wasWhen)}`, '', details].join('\n')
  await sendHtml(appointment.clientTelegramId, clientText)
  await notifyStaff(appointment, [clientText, clientLine(appointment)].join('\n'))

  const previous = previousMasterTelegramId ?? ''
  if (
    previous &&
    previous !== appointment.masterTelegramId &&
    previous !== appointment.clientTelegramId
  ) {
    await sendHtml(
      previous,
      [
        '🔄 <b>Запись больше не в вашем расписании</b>',
        '',
        `Было: ${escapeHtml(wasWhen)}`,
        clientLine(appointment),
      ].join('\n'),
    )
  }
}

async function notifyUpdated(sql: Sql, id: string, settings: Settings): Promise<void> {
  const appointment = (await loadNotifyAppointments(sql, [id]))[0]
  if (!appointment) return
  const text = ['✏️ <b>Запись изменена</b>', '', appointmentSummary(appointment, settings)].join('\n')
  await sendHtml(appointment.clientTelegramId, text)
  await notifyStaff(appointment, [text, clientLine(appointment)].join('\n'))
}

async function rangeByIds(sql: Sql, settings: Settings, ids: string[]) {
  if (ids.length === 0) return []
  const rows = (await sql`
    SELECT
      a.id, a."groupId", a.status, a."categoryId", c.title AS "categoryTitle",
      a."startAt", a."endAt", a."totalPriceKopecks", a."totalDurationMin", a.comment,
      m.id AS "masterId", m.name AS "masterName", m.specialization, m."avatarUrl", m.description,
      u.id AS "clientId", u.name AS "clientName", u.phone AS "clientPhone", u."telegramId" AS "clientTelegramId"
    FROM "Appointment" a
    JOIN "Master" m ON m.id = a."masterId"
    JOIN "User" u ON u.id = a."clientId"
    LEFT JOIN "Category" c ON c.id = a."categoryId"
    WHERE a.id = ANY(${ids})
    ORDER BY a."startAt"
  `) as AppointmentRow[]
  const services = await attachServices(sql, rows)
  return rows.map((row) =>
    mapAppointment(row, services.get(row.id) ?? [], settings, {
      includeClient: true,
      viewerCanManage: true,
      now: new Date(),
    }),
  )
}

async function insertAppointmentServices(sql: Sql, appointmentId: string, offers: Candidate['offers']): Promise<void> {
  for (const offer of offers) {
    await sql`
      INSERT INTO "AppointmentService" (id, "appointmentId", "serviceId", title, "priceKopecks", "durationMin")
      VALUES (${randomUUID()}, ${appointmentId}, ${offer.serviceId}, ${offer.title}, ${offer.priceKopecks}, ${offer.durationMin})
    `
  }
}

async function prepareGroup(
  sql: Sql,
  settings: Settings,
  input: { serviceIds: string[]; masterId: string | null; startAt: string },
  options: { excludeAppointmentId?: string; ignoreLeadTime?: boolean } = {},
) {
  const startAt = new Date(input.startAt)
  if (Number.isNaN(startAt.getTime())) abort('Некорректное время записи', 400)
  const services = (await sql`
    SELECT id, "categoryId" FROM "Service" WHERE id = ANY(${input.serviceIds})
  `) as Array<{ id: string; categoryId: string }>
  if (services.length !== new Set(input.serviceIds).size) abort('Часть услуг больше не доступна', 404)
  const categoryIds = new Set(services.map((service) => service.categoryId))
  if (categoryIds.size !== 1) abort('Услуги одной записи должны быть из одной категории', 400)
  const categoryId = [...categoryIds][0]
  const moment = salonMoment(startAt, settings.timezone)
  const range = bookingRange(settings)
  if (moment.dateKey < range.minDate || moment.dateKey > range.maxDate) {
    abort(`Записаться можно на период до ${settings.bookingHorizonDays} дней вперёд`, 400)
  }
  const candidates = await loadCandidates(sql, input.serviceIds, input.masterId)
  if (candidates.length === 0) abort('Нет мастеров, которые выполняют выбранные услуги', 409)
  const context = await loadAvailability(
    sql,
    candidates.map((candidate) => candidate.masterId),
    moment.dateKey,
    moment.dateKey,
    settings.timezone,
    options.excludeAppointmentId,
  )
  const effective = options.ignoreLeadTime ? { ...settings, minLeadTimeMinutes: 0 } : settings
  const slots = slotsForDay(candidates, context, moment.dateKey, effective)
  const slot = slots.find((item) => item.startMinute === moment.minute)
  if (!slot) abort('Это время больше не свободно. Выберите другое окно.', 409)
  const candidate = candidates.find((item) => item.masterId === slot.masterId)
  if (!candidate) abort('Не удалось подобрать мастера на это время', 409)
  const endAt = salonToUtc(moment.dateKey, moment.minute + candidate.totalDurationMin, settings.timezone)
  return { categoryId, candidate, startAt, endAt }
}

async function assertNoOverlap(sql: Sql, masterId: string, startAt: Date, endAt: Date, excludeId?: string) {
  const rows = (
    excludeId
      ? await sql`SELECT id FROM "Appointment" WHERE "masterId" = ${masterId} AND status IN ('BOOKED', 'COMPLETED') AND "startAt" < ${endAt.toISOString()} AND "endAt" > ${startAt.toISOString()} AND id <> ${excludeId} LIMIT 1`
      : await sql`SELECT id FROM "Appointment" WHERE "masterId" = ${masterId} AND status IN ('BOOKED', 'COMPLETED') AND "startAt" < ${endAt.toISOString()} AND "endAt" > ${startAt.toISOString()} LIMIT 1`
  ) as Array<{ id: string }>
  if (rows[0]) abort('Это время уже заняли. Выберите другое окно.', 409)
}

function requireAdmin(user: AuthUser): void {
  if (user.role !== 'ADMIN') abort('Недостаточно прав', 403)
}

function requireManager(user: AuthUser): void {
  if (user.role !== 'ADMIN' && user.role !== 'WORKER') abort('Недостаточно прав', 403)
  if (user.role === 'WORKER' && !user.masterId) abort('Профиль мастера не привязан', 403)
}

function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '')
  if (digits.startsWith('375')) return `+${digits}`
  if (digits.startsWith('80')) return `+375${digits.slice(2)}`
  if (digits.length === 9) return `+375${digits}`
  return digits ? `+${digits}` : ''
}

function linkCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 6; i += 1) code += alphabet[randomInt(alphabet.length)]
  return code
}

async function listMastersAdmin(sql: Sql) {
  const masters = (await sql`
    SELECT m.id, m.name, m.specialization, m."avatarUrl", m.description, m."isActive", m."sortOrder",
           m."linkCode", m."linkCodeExpiresAt", u."telegramId"::text AS "linkedTelegramId"
    FROM "Master" m
    LEFT JOIN "User" u ON u.id = m."userId"
    ORDER BY m."sortOrder", m.name
  `) as Array<Record<string, unknown>>
  const links = (await sql`SELECT "masterId", "serviceId", "priceOverrideKopecks", "durationOverrideMin" FROM "MasterService"`) as Array<{
    masterId: string
    serviceId: string
    priceOverrideKopecks: number | null
    durationOverrideMin: number | null
  }>
  const byMaster = new Map<string, typeof links>()
  for (const link of links) {
    const list = byMaster.get(link.masterId) ?? []
    list.push(link)
    byMaster.set(link.masterId, list)
  }
  return {
    masters: masters.map((master) => {
      const masterLinks = byMaster.get(String(master.id)) ?? []
      return {
        id: String(master.id),
        name: String(master.name),
        specialization: String(master.specialization),
        avatarUrl: (master.avatarUrl as string | null) ?? null,
        description: (master.description as string | null) ?? null,
        isActive: Boolean(master.isActive),
        sortOrder: Number(master.sortOrder),
        serviceIds: masterLinks.map((link) => link.serviceId),
        overrides: Object.fromEntries(
          masterLinks.map((link) => [
            link.serviceId,
            { priceKopecks: link.priceOverrideKopecks, durationMin: link.durationOverrideMin },
          ]),
        ),
        linkedTelegramId: master.linkedTelegramId ? String(master.linkedTelegramId) : null,
        linkCode: master.linkCode ? String(master.linkCode) : null,
        linkCodeExpiresAt: master.linkCodeExpiresAt ? new Date(master.linkCodeExpiresAt as string).toISOString() : null,
      }
    }),
  }
}

async function deleteMasterRow(sql: Sql, masterId: string): Promise<void> {
  const masters = (await sql`SELECT id, "userId" FROM "Master" WHERE id = ${masterId}`) as Array<{
    id: string
    userId: string | null
  }>
  if (!masters[0]) abort('Мастер не найден', 404)
  if (masters[0].userId) {
    await sql`UPDATE "User" SET role = 'USER', "updatedAt" = NOW() WHERE id = ${masters[0].userId}`
  }
  await sql`DELETE FROM "NotificationLog" WHERE "appointmentId" IN (SELECT id FROM "Appointment" WHERE "masterId" = ${masterId})`
  await sql`DELETE FROM "AppointmentService" WHERE "appointmentId" IN (SELECT id FROM "Appointment" WHERE "masterId" = ${masterId})`
  await sql`DELETE FROM "Appointment" WHERE "masterId" = ${masterId}`
  await sql`DELETE FROM "MasterService" WHERE "masterId" = ${masterId}`
  await sql`DELETE FROM "WorkTemplate" WHERE "masterId" = ${masterId}`
  await sql`DELETE FROM "WorkDay" WHERE "masterId" = ${masterId}`
  await sql`DELETE FROM "Break" WHERE "masterId" = ${masterId}`
  await sql`DELETE FROM "Master" WHERE id = ${masterId}`
}

function pgTextArray(values: string[]): string {
  if (values.length === 0) return '{}'
  return `{${values
    .map((value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',')}}`
}

function readComponentList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/\n|;/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function parsePriceKopecks(body: Record<string, unknown>, required: boolean): number | undefined {
  if (body.priceKopecks !== undefined && body.priceKopecks !== null && body.priceKopecks !== '') {
    const value = Number(body.priceKopecks)
    if (!Number.isFinite(value) || value < 0) abort('Проверьте цену', 400)
    return Math.round(value)
  }
  if (body.price !== undefined && body.price !== null && body.price !== '') {
    const value = Number(String(body.price).replace(',', '.'))
    if (!Number.isFinite(value) || value < 0) abort('Проверьте цену', 400)
    return Math.round(value * 100)
  }
  if (required) abort('Укажите цену', 400)
  return undefined
}

function parseDurationMin(body: Record<string, unknown>, required: boolean): number | undefined {
  if (body.durationMin === undefined || body.durationMin === null || body.durationMin === '') {
    if (required) abort('Укажите длительность в минутах', 400)
    return undefined
  }
  const minutes = Math.round(Number(body.durationMin))
  if (!Number.isFinite(minutes) || minutes < 5 || minutes > 600) {
    abort('Длительность должна быть от 5 до 600 минут', 400)
  }
  return minutes
}

async function listCatalogAdmin(sql: Sql) {
  const [categories, services] = await Promise.all([
    sql`SELECT id, title, "sortOrder", "isActive" FROM "Category" ORDER BY "sortOrder", title` as Promise<
      Array<{ id: string; title: string; sortOrder: number; isActive: boolean }>
    >,
    sql`
      SELECT id, "categoryId", title, "durationMin", "priceKopecks", components, description, "isActive", "sortOrder"
      FROM "Service"
      ORDER BY "sortOrder", title
    ` as Promise<
      Array<{
        id: string
        categoryId: string
        title: string
        durationMin: number
        priceKopecks: number
        components: string[] | null
        description: string | null
        isActive: boolean
        sortOrder: number
      }>
    >,
  ])
  const countByCategory = new Map<string, number>()
  for (const service of services) {
    countByCategory.set(service.categoryId, (countByCategory.get(service.categoryId) ?? 0) + 1)
  }
  return {
    categories: categories.map((category) => ({
      id: String(category.id),
      title: String(category.title),
      sortOrder: Number(category.sortOrder),
      isActive: Boolean(category.isActive),
      serviceCount: countByCategory.get(String(category.id)) ?? 0,
    })),
    services: services.map((service) => ({
      id: String(service.id),
      categoryId: String(service.categoryId),
      title: String(service.title),
      durationMin: Number(service.durationMin),
      priceKopecks: Number(service.priceKopecks),
      components: Array.isArray(service.components) ? service.components : [],
      description: service.description ?? null,
      isActive: Boolean(service.isActive),
      sortOrder: Number(service.sortOrder),
    })),
  }
}

async function nextCatalogSortOrder(sql: Sql, kind: 'category' | 'service', categoryId?: string): Promise<number> {
  if (kind === 'category') {
    const rows = (await sql`SELECT COALESCE(MAX("sortOrder"), 0) AS max FROM "Category"`) as Array<{ max: number }>
    return Number(rows[0]?.max ?? 0) + 10
  }
  const rows = (await sql`
    SELECT COALESCE(MAX("sortOrder"), 0) AS max FROM "Service" WHERE "categoryId" = ${categoryId ?? ''}
  `) as Array<{ max: number }>
  return Number(rows[0]?.max ?? 0) + 10
}

async function saveMasterServices(
  sql: Sql,
  masterId: string,
  services: Array<{ serviceId: string; priceKopecks?: number | null; durationMin?: number | null }>,
) {
  const ids = services.map((service) => service.serviceId)
  if (ids.length === 0) {
    await sql`DELETE FROM "MasterService" WHERE "masterId" = ${masterId}`
    return
  }
  await sql`DELETE FROM "MasterService" WHERE "masterId" = ${masterId} AND NOT ("serviceId" = ANY(${ids}))`
  for (const service of services) {
    await sql`
      INSERT INTO "MasterService" ("masterId", "serviceId", "priceOverrideKopecks", "durationOverrideMin")
      VALUES (${masterId}, ${service.serviceId}, ${service.priceKopecks ?? null}, ${service.durationMin ?? null})
      ON CONFLICT ("masterId", "serviceId") DO UPDATE SET
        "priceOverrideKopecks" = EXCLUDED."priceOverrideKopecks",
        "durationOverrideMin" = EXCLUDED."durationOverrideMin"
    `
  }
}

function routeName(req: VercelRequest): string {
  const fromQuery = queryValue(req, 'route')
  if (fromQuery) return fromQuery.replace(/^\/+|\/+$/g, '')
  const path = (req.url ?? '').split('?')[0].replace(/^\/api\/?/, '')
  return path
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      json(res, 500, { error: 'error', message: 'DATABASE_URL не задан на Vercel' })
      return
    }

    const sql = neon(dbUrl) as unknown as Sql
    const method = (req.method ?? 'GET').toUpperCase()
    const body = bodyOf(req)
    const route = routeName(req)
    const parts = route.split('/').filter(Boolean)
    const [a = '', b = '', c = '', d = ''] = parts

    if (a === 'health') {
      json(res, 200, { ok: true })
      return
    }

    const { user, settings } = await loadAuth(sql, req)

    if (a === 'masters') {
      const serviceIds = strList(body.serviceIds ?? queryValue(req, 'serviceIds'))
      const candidates = await loadCandidates(sql, serviceIds)
      json(res, 200, {
        masters: candidates.map((candidate) => ({
          id: candidate.masterId,
          name: candidate.masterName,
          specialization: candidate.specialization,
          avatarUrl: candidate.avatarUrl,
          description: candidate.description,
          priceKopecks: candidate.totalPriceKopecks,
          durationMin: candidate.totalDurationMin,
          offers: candidate.offers.map((offer) => ({
            serviceId: offer.serviceId,
            priceKopecks: offer.priceKopecks,
            durationMin: offer.durationMin,
          })),
        })),
        anyMaster:
          candidates.length > 0
            ? {
                priceKopecks: Math.min(...candidates.map((candidate) => candidate.totalPriceKopecks)),
                durationMin: Math.min(...candidates.map((candidate) => candidate.totalDurationMin)),
              }
            : null,
      })
      return
    }

    if (a === 'slots' && b === 'month') {
      const month = str(body, 'month', queryValue(req, 'month') ?? '')
      if (!/^\d{4}-\d{2}$/.test(month)) abort('Укажите месяц в формате ГГГГ-ММ', 400)
      const serviceIds = strList(body.serviceIds ?? queryValue(req, 'serviceIds'))
      const masterId = str(body, 'masterId', queryValue(req, 'masterId') ?? '') || null
      const excludeAppointmentId = str(body, 'excludeAppointmentId', queryValue(req, 'excludeAppointmentId') ?? '') || undefined
      const range = bookingRange(settings)
      const [year, monthNumber] = month.split('-').map(Number)
      const monthStart = toDateKey(year, monthNumber, 1)
      const monthEnd = toDateKey(year, monthNumber, daysInMonth(year, monthNumber))
      const from = monthStart < range.minDate ? range.minDate : monthStart
      const to = monthEnd > range.maxDate ? range.maxDate : monthEnd
      if (from > to) {
        json(res, 200, { month, availableDates: [], minDate: range.minDate, maxDate: range.maxDate })
        return
      }
      const candidates = await loadCandidates(sql, serviceIds, masterId)
      if (candidates.length === 0) {
        json(res, 200, { month, availableDates: [], minDate: range.minDate, maxDate: range.maxDate })
        return
      }
      const context = await loadAvailability(
        sql,
        candidates.map((candidate) => candidate.masterId),
        from,
        to,
        settings.timezone,
        excludeAppointmentId,
      )
      const availableDates: string[] = []
      let cursor = from
      while (cursor <= to) {
        if (slotsForDay(candidates, context, cursor, settings).length > 0) availableDates.push(cursor)
        cursor = addDays(cursor, 1)
      }
      json(res, 200, { month, availableDates, minDate: range.minDate, maxDate: range.maxDate })
      return
    }

    if (a === 'slots') {
      const dateKey = str(body, 'date', queryValue(req, 'date') ?? '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) abort('Укажите дату в формате ГГГГ-ММ-ДД', 400)
      const serviceIds = strList(body.serviceIds ?? queryValue(req, 'serviceIds'))
      const masterId = str(body, 'masterId', queryValue(req, 'masterId') ?? '') || null
      const excludeAppointmentId = str(body, 'excludeAppointmentId', queryValue(req, 'excludeAppointmentId') ?? '') || undefined
      const range = bookingRange(settings)
      if (dateKey < range.minDate || dateKey > range.maxDate) {
        json(res, 200, { dateKey, slots: [] })
        return
      }
      const candidates = await loadCandidates(sql, serviceIds, masterId)
      if (candidates.length === 0) {
        json(res, 200, { dateKey, slots: [] })
        return
      }
      const context = await loadAvailability(
        sql,
        candidates.map((candidate) => candidate.masterId),
        dateKey,
        dateKey,
        settings.timezone,
        excludeAppointmentId,
      )
      json(res, 200, { dateKey, slots: slotsForDay(candidates, context, dateKey, settings) })
      return
    }

    if (a === 'appointments' && c === 'cancel') {
      const current = await requireAppointment(sql, b)
      if (current.clientId !== user.id) abort('Это не ваша запись', 403)
      if (current.status !== 'BOOKED') abort('Эту запись уже нельзя отменить', 400)
      const hoursLeft = (new Date(current.startAt).getTime() - Date.now()) / 3600000
      if (hoursLeft < settings.clientCancelCutoffHours) {
        abort(`Изменить запись самостоятельно можно не позже чем за ${settings.clientCancelCutoffHours} ч до начала. Свяжитесь с салоном.`, 403)
      }
      await sql`UPDATE "Appointment" SET status = 'CANCELLED', "cancelledAt" = NOW(), "cancelReason" = 'Отменено клиентом', "updatedAt" = NOW() WHERE id = ${current.id}`
      await notifyCancelled(sql, current.id, settings, false)
      const dto = (await rangeByIds(sql, settings, [current.id]))[0]
      json(res, 200, { appointment: dto })
      return
    }

    if (a === 'appointments' && c === 'reschedule') {
      const current = await requireAppointment(sql, b)
      if (current.clientId !== user.id) abort('Это не ваша запись', 403)
      if (current.status !== 'BOOKED') abort('Эту запись уже нельзя перенести', 400)
      const hoursLeft = (new Date(current.startAt).getTime() - Date.now()) / 3600000
      if (hoursLeft < settings.clientCancelCutoffHours) {
        abort(`Изменить запись самостоятельно можно не позже чем за ${settings.clientCancelCutoffHours} ч до начала. Свяжитесь с салоном.`, 403)
      }
      const startAt = str(body, 'startAt')
      if (!startAt) abort('Укажите новое время', 400)
      const services = (await attachServices(sql, [current])).get(current.id) ?? []
      const prepared = await prepareGroup(
        sql,
        settings,
        {
          serviceIds: services.map((service) => service.serviceId),
          masterId: str(body, 'masterId') || current.masterId,
          startAt,
        },
        { excludeAppointmentId: current.id },
      )
      await assertNoOverlap(sql, prepared.candidate.masterId, prepared.startAt, prepared.endAt, current.id)
      await sql`DELETE FROM "AppointmentService" WHERE "appointmentId" = ${current.id}`
      await sql`
        UPDATE "Appointment" SET
          "masterId" = ${prepared.candidate.masterId},
          "startAt" = ${prepared.startAt.toISOString()},
          "endAt" = ${prepared.endAt.toISOString()},
          "totalPriceKopecks" = ${prepared.candidate.totalPriceKopecks},
          "totalDurationMin" = ${prepared.candidate.totalDurationMin},
          "updatedAt" = NOW()
        WHERE id = ${current.id}
      `
      await insertAppointmentServices(sql, current.id, prepared.candidate.offers)
      await notifyRescheduled(
        sql,
        current.id,
        settings,
        current.startAt,
        current.masterId !== prepared.candidate.masterId
          ? await masterTelegramId(sql, current.masterId)
          : undefined,
      )
      json(res, 200, { appointment: (await rangeByIds(sql, settings, [current.id]))[0] })
      return
    }

    if (a === 'appointments') {
      const groups = Array.isArray(body.groups) ? body.groups : []
      if (groups.length > 0) {
        const prepared = []
        for (const group of groups) {
          const item = group as { serviceIds?: unknown; masterId?: unknown; startAt?: unknown }
          prepared.push(
            await prepareGroup(sql, settings, {
              serviceIds: strList(item.serviceIds),
              masterId: item.masterId ? String(item.masterId) : null,
              startAt: String(item.startAt ?? ''),
            }),
          )
        }
        for (let i = 0; i < prepared.length; i += 1) {
          for (let j = i + 1; j < prepared.length; j += 1) {
            if (prepared[i].startAt < prepared[j].endAt && prepared[j].startAt < prepared[i].endAt) {
              abort('Выбранные записи накладываются друг на друга по времени', 409)
            }
          }
        }
        const groupId = prepared.length > 1 ? randomUUID() : null
        const comment = str(body, 'comment') || null
        const createdIds: string[] = []
        for (const group of prepared) {
          await assertNoOverlap(sql, group.candidate.masterId, group.startAt, group.endAt)
          const id = randomUUID()
          await sql`
            INSERT INTO "Appointment" (
              id, "clientId", "masterId", "categoryId", "startAt", "endAt", status,
              "totalPriceKopecks", "totalDurationMin", comment, "groupId", "createdById", "createdAt", "updatedAt"
            ) VALUES (
              ${id}, ${user.id}, ${group.candidate.masterId}, ${group.categoryId},
              ${group.startAt.toISOString()}, ${group.endAt.toISOString()}, 'BOOKED',
              ${group.candidate.totalPriceKopecks}, ${group.candidate.totalDurationMin},
              ${comment}, ${groupId}, ${user.id}, NOW(), NOW()
            )
          `
          await insertAppointmentServices(sql, id, group.candidate.offers)
          createdIds.push(id)
        }
        await notifyNew(sql, createdIds, settings)
        json(res, 200, { appointments: await rangeByIds(sql, settings, createdIds) })
        return
      }
      json(res, 200, await myAppointments(sql, user, settings))
      return
    }

    if (a === 'auth' && b === 'link-master') {
      const code = str(body, 'code').trim().toUpperCase()
      if (code.length < 4) abort('Введите код привязки', 400)
      const masters = (await sql`
        SELECT id, name, "userId", "linkCodeExpiresAt" FROM "Master" WHERE "linkCode" = ${code}
      `) as Array<{ id: string; name: string; userId: string | null; linkCodeExpiresAt: string | Date | null }>
      const master = masters[0]
      if (!master) abort('Код не найден', 404)
      if (master.linkCodeExpiresAt && new Date(master.linkCodeExpiresAt).getTime() < Date.now()) {
        abort('Срок действия кода истёк, попросите админа выдать новый', 400)
      }
      if (master.userId && master.userId !== user.id) abort('К этому мастеру уже привязан другой аккаунт', 400)
      const role = adminIds().includes(user.telegramId) ? 'ADMIN' : 'WORKER'
      await sql`UPDATE "Master" SET "userId" = ${user.id}, "linkCode" = NULL, "linkCodeExpiresAt" = NULL, "updatedAt" = NOW() WHERE id = ${master.id}`
      await sql`UPDATE "User" SET role = ${role}, "updatedAt" = NOW() WHERE id = ${user.id}`
      json(res, 200, {
        registered: true,
        telegram: { id: user.telegramId, firstName: user.name },
        user: { id: user.id, name: user.name, phone: user.phone, role, masterId: master.id },
        settings,
      })
      return
    }

    if (a === 'manage' && b === 'clients') {
      requireManager(user)
      const query = str(body, 'query', queryValue(req, 'query') ?? '').trim()
      const like = `%${query}%`
      const clients = (
        query
          ? await sql`SELECT id, name, phone, "telegramId"::text AS "telegramId" FROM "User" WHERE name ILIKE ${like} OR phone ILIKE ${like} ORDER BY "createdAt" DESC LIMIT 20`
          : await sql`SELECT id, name, phone, "telegramId"::text AS "telegramId" FROM "User" ORDER BY "createdAt" DESC LIMIT 20`
      ) as Array<{ id: string; name: string; phone: string; telegramId: string }>
      json(res, 200, { clients })
      return
    }

    if (a === 'manage' && b === 'appointments' && d === 'status') {
      requireManager(user)
      const current = await requireAppointment(sql, c)
      if (user.role !== 'ADMIN' && current.masterId !== user.masterId) abort('Это запись другого мастера', 403)
      const status = str(body, 'status')
      if (!['COMPLETED', 'NO_SHOW', 'CANCELLED', 'BOOKED'].includes(status)) abort('Неизвестный статус', 400)
      const reason = str(body, 'reason')
      await sql`
        UPDATE "Appointment" SET
          status = ${status},
          "cancelledAt" = ${status === 'CANCELLED' ? new Date().toISOString() : null},
          "cancelReason" = ${status === 'CANCELLED' ? reason || 'Отменено салоном' : null},
          "updatedAt" = NOW()
        WHERE id = ${current.id}
      `
      if (status === 'CANCELLED') {
        await notifyCancelled(sql, current.id, settings, true)
      }
      json(res, 200, { appointment: (await rangeByIds(sql, settings, [current.id]))[0] })
      return
    }

    if (a === 'manage' && b === 'appointments' && c && !d && (method === 'PATCH' || method === 'PUT')) {
      requireManager(user)
      const current = await requireAppointment(sql, c)
      if (user.role !== 'ADMIN' && current.masterId !== user.masterId) abort('Это запись другого мастера', 403)
      const nextMasterId = str(body, 'masterId') || current.masterId
      if (user.role !== 'ADMIN' && nextMasterId !== current.masterId) {
        abort('Передавать записи между мастерами может только администратор', 403)
      }
      const currentServices = (await attachServices(sql, [current])).get(current.id) ?? []
      const serviceIds = strList(body.serviceIds).length > 0 ? strList(body.serviceIds) : currentServices.map((item) => item.serviceId)
      const startAt = str(body, 'startAt') || toIso(current.startAt)
      const prepared = await prepareGroup(sql, settings, { serviceIds, masterId: nextMasterId, startAt }, {
        excludeAppointmentId: current.id,
        ignoreLeadTime: true,
      })
      await assertNoOverlap(sql, prepared.candidate.masterId, prepared.startAt, prepared.endAt, current.id)
      await sql`DELETE FROM "AppointmentService" WHERE "appointmentId" = ${current.id}`
      const comment = body.comment === undefined ? current.comment : str(body, 'comment') || null
      await sql`
        UPDATE "Appointment" SET
          "masterId" = ${prepared.candidate.masterId},
          "categoryId" = ${prepared.categoryId},
          "startAt" = ${prepared.startAt.toISOString()},
          "endAt" = ${prepared.endAt.toISOString()},
          "totalPriceKopecks" = ${prepared.candidate.totalPriceKopecks},
          "totalDurationMin" = ${prepared.candidate.totalDurationMin},
          comment = ${comment},
          "updatedAt" = NOW()
        WHERE id = ${current.id}
      `
      await insertAppointmentServices(sql, current.id, prepared.candidate.offers)
      const timeChanged = new Date(prepared.startAt).getTime() !== new Date(current.startAt).getTime()
      const masterChanged = prepared.candidate.masterId !== current.masterId
      if (timeChanged || masterChanged) {
        await notifyRescheduled(
          sql,
          current.id,
          settings,
          current.startAt,
          masterChanged ? await masterTelegramId(sql, current.masterId) : undefined,
        )
      } else {
        await notifyUpdated(sql, current.id, settings)
      }
      json(res, 200, { appointment: (await rangeByIds(sql, settings, [current.id]))[0] })
      return
    }

    if (a === 'manage' && b === 'appointments') {
      requireManager(user)
      if (method === 'POST' && (body.serviceIds || body.client || body.clientId)) {
        const masterId = str(body, 'masterId')
        if (!masterId) abort('Укажите мастера', 400)
        if (user.role !== 'ADMIN' && masterId !== user.masterId) abort('Мастер может создавать записи только себе', 403)
        let clientId = str(body, 'clientId')
        if (!clientId) {
          const client = (body.client && typeof body.client === 'object' ? body.client : null) as {
            name?: string
            phone?: string
          } | null
          if (!client?.name || !client.phone) abort('Укажите клиента', 400)
          const phone = normalizePhone(client.phone)
          const existing = (await sql`SELECT id FROM "User" WHERE phone = ${phone} LIMIT 1`) as Array<{ id: string }>
          if (existing[0]) clientId = existing[0].id
          else {
            clientId = randomUUID()
            await sql`
              INSERT INTO "User" (id, "telegramId", name, phone, role, "createdAt", "updatedAt")
              VALUES (${clientId}, ${-Date.now()}, ${client.name.trim()}, ${phone}, 'USER', NOW(), NOW())
            `
          }
        }
        const prepared = await prepareGroup(
          sql,
          settings,
          { serviceIds: strList(body.serviceIds), masterId, startAt: str(body, 'startAt') },
          { ignoreLeadTime: true },
        )
        await assertNoOverlap(sql, prepared.candidate.masterId, prepared.startAt, prepared.endAt)
        const id = randomUUID()
        await sql`
          INSERT INTO "Appointment" (
            id, "clientId", "masterId", "categoryId", "startAt", "endAt", status,
            "totalPriceKopecks", "totalDurationMin", comment, "createdById", "createdAt", "updatedAt"
          ) VALUES (
            ${id}, ${clientId}, ${prepared.candidate.masterId}, ${prepared.categoryId},
            ${prepared.startAt.toISOString()}, ${prepared.endAt.toISOString()}, 'BOOKED',
            ${prepared.candidate.totalPriceKopecks}, ${prepared.candidate.totalDurationMin},
            ${str(body, 'comment') || null}, ${user.id}, NOW(), NOW()
          )
        `
        await insertAppointmentServices(sql, id, prepared.candidate.offers)
        await notifyNew(sql, [id], settings)
        json(res, 200, { appointment: (await rangeByIds(sql, settings, [id]))[0] })
        return
      }
      const today = todayKey(settings.timezone)
      const from = str(body, 'from', queryValue(req, 'from') ?? today)
      const to = str(body, 'to', queryValue(req, 'to') ?? from)
      const requestedMaster = str(body, 'masterId', queryValue(req, 'masterId') ?? '')
      const masterId = user.role === 'ADMIN' ? requestedMaster || null : user.masterId
      const appointments = await rangeAppointments(sql, settings, from, to, masterId, true)
      json(res, 200, { appointments: appointments.slice().sort((a, b) => a.startAt.localeCompare(b.startAt)) })
      return
    }

    if (a === 'admin' && b === 'stats') {
      requireAdmin(user)
      const today = todayKey(settings.timezone)
      const from = str(body, 'from', queryValue(req, 'from') ?? addDays(today, -29))
      const to = str(body, 'to', queryValue(req, 'to') ?? today)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) abort('Некорректный период', 400)
      json(res, 200, statsFrom(await rangeAppointments(sql, settings, from, to, null, true), from, to))
      return
    }

    if (a === 'admin' && b === 'masters' && c && d === 'link-code') {
      requireAdmin(user)
      const code = linkCode()
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
      await sql`UPDATE "Master" SET "linkCode" = ${code}, "linkCodeExpiresAt" = ${expiresAt.toISOString()}, "userId" = NULL, "updatedAt" = NOW() WHERE id = ${c}`
      json(res, 200, { code, expiresAt: expiresAt.toISOString() })
      return
    }

    if (a === 'admin' && b === 'masters' && c && d === 'unlink') {
      requireAdmin(user)
      const masters = (await sql`SELECT "userId" FROM "Master" WHERE id = ${c}`) as Array<{ userId: string | null }>
      if (!masters[0]) abort('Мастер не найден', 404)
      if (masters[0].userId) {
        await sql`UPDATE "User" SET role = 'USER', "updatedAt" = NOW() WHERE id = ${masters[0].userId}`
      }
      await sql`UPDATE "Master" SET "userId" = NULL, "updatedAt" = NOW() WHERE id = ${c}`
      json(res, 200, await listMastersAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'masters' && c && (d === 'delete' || method === 'DELETE')) {
      requireAdmin(user)
      await deleteMasterRow(sql, c)
      json(res, 200, await listMastersAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'masters' && c && (method === 'PATCH' || method === 'PUT')) {
      requireAdmin(user)
      const currentRows = (await sql`SELECT * FROM "Master" WHERE id = ${c}`) as Array<Record<string, unknown>>
      const current = currentRows[0]
      if (!current) abort('Мастер не найден', 404)
      const name = str(body, 'name') || String(current.name)
      const specialization = str(body, 'specialization') || String(current.specialization)
      const avatarUrl = body.avatarUrl === undefined ? (current.avatarUrl as string | null) : str(body, 'avatarUrl') || null
      const description = body.description === undefined ? (current.description as string | null) : str(body, 'description') || null
      const isActive = body.isActive === undefined ? Boolean(current.isActive) : Boolean(body.isActive)
      const sortOrder = body.sortOrder === undefined ? Number(current.sortOrder) : Number(body.sortOrder)
      await sql`
        UPDATE "Master" SET
          name = ${name},
          specialization = ${specialization},
          "avatarUrl" = ${avatarUrl},
          description = ${description},
          "isActive" = ${isActive},
          "sortOrder" = ${sortOrder},
          "updatedAt" = NOW()
        WHERE id = ${c}
      `
      if (Array.isArray(body.services)) {
        await saveMasterServices(
          sql,
          c,
          body.services as Array<{ serviceId: string; priceKopecks?: number | null; durationMin?: number | null }>,
        )
      }
      json(res, 200, await listMastersAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'masters') {
      requireAdmin(user)
      if (method === 'POST' && str(body, 'name')) {
        const id = randomUUID()
        await sql`
          INSERT INTO "Master" (id, name, specialization, "avatarUrl", description, "isActive", "sortOrder", "createdAt", "updatedAt")
          VALUES (
            ${id}, ${str(body, 'name').trim()}, ${str(body, 'specialization').trim()},
            ${str(body, 'avatarUrl') || null}, ${str(body, 'description') || null},
            ${body.isActive === undefined ? true : Boolean(body.isActive)},
            ${Number(body.sortOrder ?? 0)}, NOW(), NOW()
          )
        `
        for (const weekday of [1, 2, 3, 4, 5]) {
          await sql`
            INSERT INTO "WorkTemplate" (id, "masterId", weekday, "startMinute", "endMinute")
            VALUES (${randomUUID()}, ${id}, ${weekday}, ${settings.defaultWorkStartMinute}, ${settings.defaultWorkEndMinute})
          `
        }
        if (Array.isArray(body.services)) {
          await saveMasterServices(
            sql,
            id,
            body.services as Array<{ serviceId: string; priceKopecks?: number | null; durationMin?: number | null }>,
          )
        }
      }
      json(res, 200, await listMastersAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'schedule' && c === 'template') {
      requireAdmin(user)
      const masterId = str(body, 'masterId')
      const days = Array.isArray(body.days) ? body.days : []
      if (!masterId || days.length === 0) abort('Проверьте расписание недели', 400)
      await sql`DELETE FROM "WorkTemplate" WHERE "masterId" = ${masterId}`
      for (const day of days as Array<{ weekday: number; isWorking: boolean; startMinute: number; endMinute: number }>) {
        if (!day.isWorking) continue
        await sql`
          INSERT INTO "WorkTemplate" (id, "masterId", weekday, "startMinute", "endMinute")
          VALUES (${randomUUID()}, ${masterId}, ${Number(day.weekday)}, ${Number(day.startMinute)}, ${Number(day.endMinute)})
        `
      }
      json(res, 200, { ok: true })
      return
    }

    if (a === 'admin' && b === 'schedule' && c === 'day') {
      requireAdmin(user)
      const masterId = str(body, 'masterId')
      const dateKey = str(body, 'dateKey')
      if (!masterId || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) abort('Проверьте параметры дня', 400)
      if (body.reset) {
        await sql`DELETE FROM "WorkDay" WHERE "masterId" = ${masterId} AND date = ${dateKey}::date`
        json(res, 200, { ok: true })
        return
      }
      await sql`
        INSERT INTO "WorkDay" (id, "masterId", date, "isDayOff", "startMinute", "endMinute")
        VALUES (
          ${randomUUID()}, ${masterId}, ${dateKey}::date, ${Boolean(body.isDayOff)},
          ${body.startMinute === undefined ? null : Number(body.startMinute)},
          ${body.endMinute === undefined ? null : Number(body.endMinute)}
        )
        ON CONFLICT ("masterId", date) DO UPDATE SET
          "isDayOff" = EXCLUDED."isDayOff",
          "startMinute" = EXCLUDED."startMinute",
          "endMinute" = EXCLUDED."endMinute"
      `
      json(res, 200, { ok: true })
      return
    }

    if (a === 'admin' && b === 'schedule' && c === 'break' && d && method === 'DELETE') {
      requireAdmin(user)
      await sql`DELETE FROM "Break" WHERE id = ${d}`
      json(res, 200, { ok: true })
      return
    }

    if (a === 'admin' && b === 'schedule' && c === 'break') {
      requireAdmin(user)
      const masterId = str(body, 'masterId')
      const dateKey = str(body, 'dateKey')
      const startMinute = Number(body.startMinute)
      const endMinute = Number(body.endMinute)
      if (!masterId || !dateKey || endMinute <= startMinute) abort('Проверьте параметры перерыва', 400)
      await sql`
        INSERT INTO "Break" (id, "masterId", date, "startMinute", "endMinute", reason)
        VALUES (${randomUUID()}, ${masterId}, ${dateKey}::date, ${startMinute}, ${endMinute}, ${str(body, 'reason') || null})
      `
      json(res, 200, { ok: true })
      return
    }

    if (a === 'admin' && b === 'schedule') {
      requireAdmin(user)
      const masterId = str(body, 'masterId', queryValue(req, 'masterId') ?? '')
      const month = str(body, 'month', queryValue(req, 'month') ?? '')
      if (!masterId) abort('Укажите мастера', 400)
      if (!/^\d{4}-\d{2}$/.test(month)) abort('Укажите месяц в формате ГГГГ-ММ', 400)
      const [year, monthNumber] = month.split('-').map(Number)
      const dayCount = daysInMonth(year, monthNumber)
      const firstKey = toDateKey(year, monthNumber, 1)
      const lastKey = toDateKey(year, monthNumber, dayCount)
      const [templates, workDays, breaks, appointments] = await Promise.all([
        sql`SELECT weekday, "startMinute", "endMinute" FROM "WorkTemplate" WHERE "masterId" = ${masterId}` as Promise<
          Array<{ weekday: number; startMinute: number; endMinute: number }>
        >,
        sql`SELECT date, "isDayOff", "startMinute", "endMinute" FROM "WorkDay" WHERE "masterId" = ${masterId} AND date >= ${firstKey}::date AND date <= ${lastKey}::date` as Promise<
          Array<{ date: string | Date; isDayOff: boolean; startMinute: number | null; endMinute: number | null }>
        >,
        sql`SELECT id, date, "startMinute", "endMinute", reason FROM "Break" WHERE "masterId" = ${masterId} AND date >= ${firstKey}::date AND date <= ${lastKey}::date ORDER BY "startMinute"` as Promise<
          Array<{ id: string; date: string | Date; startMinute: number; endMinute: number; reason: string | null }>
        >,
        sql`
          SELECT "startAt" FROM "Appointment"
          WHERE "masterId" = ${masterId} AND status IN ('BOOKED', 'COMPLETED')
            AND "startAt" >= ${dayStartUtc(firstKey, settings.timezone).toISOString()}
            AND "startAt" < ${dayStartUtc(addDays(lastKey, 1), settings.timezone).toISOString()}
        ` as Promise<Array<{ startAt: string | Date }>>,
      ])
      const templateByWeekday = new Map(templates.map((item) => [Number(item.weekday), item]))
      const workDayByKey = new Map(workDays.map((item) => [dbDateKey(item.date), item]))
      const breaksByKey = new Map<string, typeof breaks>()
      for (const item of breaks) {
        const key = dbDateKey(item.date)
        const list = breaksByKey.get(key)
        if (list) list.push(item)
        else breaksByKey.set(key, [item])
      }
      const countByKey = new Map<string, number>()
      for (const appointment of appointments) {
        const key = salonMoment(new Date(appointment.startAt), settings.timezone).dateKey
        countByKey.set(key, (countByKey.get(key) ?? 0) + 1)
      }
      const days = []
      for (let day = 1; day <= dayCount; day += 1) {
        const dateKey = toDateKey(year, monthNumber, day)
        const override = workDayByKey.get(dateKey)
        const template = templateByWeekday.get(weekdayOf(dateKey))
        let effectiveStart: number | null = null
        let effectiveEnd: number | null = null
        if (override?.isDayOff) {
          effectiveStart = null
          effectiveEnd = null
        } else if (override && override.startMinute !== null && override.endMinute !== null) {
          effectiveStart = Number(override.startMinute)
          effectiveEnd = Number(override.endMinute)
        } else if (template) {
          effectiveStart = Number(template.startMinute)
          effectiveEnd = Number(template.endMinute)
        }
        days.push({
          dateKey,
          isDayOff: Boolean(override?.isDayOff),
          startMinute: override?.startMinute ?? null,
          endMinute: override?.endMinute ?? null,
          effectiveStartMinute: effectiveStart,
          effectiveEndMinute: effectiveEnd,
          appointmentCount: countByKey.get(dateKey) ?? 0,
          breaks: (breaksByKey.get(dateKey) ?? []).map((item) => ({
            id: item.id,
            startMinute: Number(item.startMinute),
            endMinute: Number(item.endMinute),
            reason: item.reason,
          })),
        })
      }
      json(res, 200, {
        masterId,
        month,
        template: [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
          const item = templateByWeekday.get(weekday)
          return {
            weekday,
            isWorking: Boolean(item),
            startMinute: item ? Number(item.startMinute) : settings.defaultWorkStartMinute,
            endMinute: item ? Number(item.endMinute) : settings.defaultWorkEndMinute,
          }
        }),
        days,
      })
      return
    }

    if (a === 'admin' && b === 'catalog') {
      requireAdmin(user)
      json(res, 200, await listCatalogAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'categories' && c && (d === 'delete' || method === 'DELETE')) {
      requireAdmin(user)
      const existing = (await sql`SELECT id FROM "Category" WHERE id = ${c}`) as Array<{ id: string }>
      if (!existing[0]) abort('Категория не найдена', 404)
      await sql`UPDATE "Category" SET "isActive" = false WHERE id = ${c}`
      await sql`UPDATE "Service" SET "isActive" = false WHERE "categoryId" = ${c}`
      json(res, 200, await listCatalogAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'categories' && c && (method === 'PATCH' || method === 'PUT')) {
      requireAdmin(user)
      const currentRows = (await sql`SELECT * FROM "Category" WHERE id = ${c}`) as Array<Record<string, unknown>>
      const current = currentRows[0]
      if (!current) abort('Категория не найдена', 404)
      const title = str(body, 'title').trim() || String(current.title)
      if (title.length < 2) abort('Название категории слишком короткое', 400)
      const isActive = body.isActive === undefined ? Boolean(current.isActive) : Boolean(body.isActive)
      const sortOrder =
        body.sortOrder === undefined || body.sortOrder === null || body.sortOrder === ''
          ? Number(current.sortOrder)
          : Number(body.sortOrder)
      if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 999) abort('Проверьте порядок категории', 400)
      await sql`UPDATE "Category" SET title = ${title}, "isActive" = ${isActive}, "sortOrder" = ${sortOrder} WHERE id = ${c}`
      if (!isActive) {
        await sql`UPDATE "Service" SET "isActive" = false WHERE "categoryId" = ${c}`
      }
      json(res, 200, await listCatalogAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'categories') {
      requireAdmin(user)
      if (method === 'POST' && str(body, 'title').trim()) {
        const title = str(body, 'title').trim()
        if (title.length < 2) abort('Название категории слишком короткое', 400)
        const sortOrder =
          body.sortOrder === undefined || body.sortOrder === null || body.sortOrder === ''
            ? await nextCatalogSortOrder(sql, 'category')
            : Number(body.sortOrder)
        if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 999) abort('Проверьте порядок категории', 400)
        await sql`
          INSERT INTO "Category" (id, title, "sortOrder", "isActive")
          VALUES (${randomUUID()}, ${title}, ${sortOrder}, ${body.isActive === undefined ? true : Boolean(body.isActive)})
        `
      }
      json(res, 200, await listCatalogAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'services' && c && (d === 'delete' || method === 'DELETE')) {
      requireAdmin(user)
      const existing = (await sql`SELECT id FROM "Service" WHERE id = ${c}`) as Array<{ id: string }>
      if (!existing[0]) abort('Услуга не найдена', 404)
      await sql`UPDATE "Service" SET "isActive" = false WHERE id = ${c}`
      json(res, 200, await listCatalogAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'services' && c && (method === 'PATCH' || method === 'PUT')) {
      requireAdmin(user)
      const currentRows = (await sql`SELECT * FROM "Service" WHERE id = ${c}`) as Array<Record<string, unknown>>
      const current = currentRows[0]
      if (!current) abort('Услуга не найдена', 404)
      const title = str(body, 'title').trim() || String(current.title)
      if (title.length < 2) abort('Название услуги слишком короткое', 400)
      const categoryId = str(body, 'categoryId') || String(current.categoryId)
      const categoryRows = (await sql`SELECT id FROM "Category" WHERE id = ${categoryId}`) as Array<{ id: string }>
      if (!categoryRows[0]) abort('Категория не найдена', 404)
      const durationMin = parseDurationMin(body, false) ?? Number(current.durationMin)
      const priceKopecks = parsePriceKopecks(body, false) ?? Number(current.priceKopecks)
      const description =
        body.description === undefined ? (current.description as string | null) : str(body, 'description').trim() || null
      const isActive = body.isActive === undefined ? Boolean(current.isActive) : Boolean(body.isActive)
      const sortOrder =
        body.sortOrder === undefined || body.sortOrder === null || body.sortOrder === ''
          ? Number(current.sortOrder)
          : Number(body.sortOrder)
      if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 999) abort('Проверьте порядок услуги', 400)
      const components =
        body.components === undefined
          ? (Array.isArray(current.components) ? (current.components as string[]) : [])
          : readComponentList(body.components)
      const componentsLiteral = pgTextArray(components)
      await sql`
        UPDATE "Service" SET
          "categoryId" = ${categoryId},
          title = ${title},
          "durationMin" = ${durationMin},
          "priceKopecks" = ${priceKopecks},
          components = ${componentsLiteral}::text[],
          description = ${description},
          "isActive" = ${isActive},
          "sortOrder" = ${sortOrder}
        WHERE id = ${c}
      `
      json(res, 200, await listCatalogAdmin(sql))
      return
    }

    if (a === 'admin' && b === 'services') {
      requireAdmin(user)
      if (method === 'POST' && str(body, 'title').trim()) {
        const title = str(body, 'title').trim()
        if (title.length < 2) abort('Название услуги слишком короткое', 400)
        const categoryId = str(body, 'categoryId')
        if (!categoryId) abort('Выберите категорию', 400)
        const categoryRows = (await sql`SELECT id FROM "Category" WHERE id = ${categoryId}`) as Array<{ id: string }>
        if (!categoryRows[0]) abort('Категория не найдена', 404)
        const durationMin = parseDurationMin(body, true) as number
        const priceKopecks = parsePriceKopecks(body, true) as number
        const sortOrder =
          body.sortOrder === undefined || body.sortOrder === null || body.sortOrder === ''
            ? await nextCatalogSortOrder(sql, 'service', categoryId)
            : Number(body.sortOrder)
        if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 999) abort('Проверьте порядок услуги', 400)
        const componentsLiteral = pgTextArray(readComponentList(body.components))
        await sql`
          INSERT INTO "Service" (
            id, "categoryId", title, "durationMin", "priceKopecks", components, description, "isActive", "sortOrder"
          ) VALUES (
            ${randomUUID()}, ${categoryId}, ${title}, ${durationMin}, ${priceKopecks},
            ${componentsLiteral}::text[], ${str(body, 'description').trim() || null},
            ${body.isActive === undefined ? true : Boolean(body.isActive)}, ${sortOrder}
          )
        `
      }
      json(res, 200, await listCatalogAdmin(sql))
      return
    }

    abort(`Маршрут /api/${route} не найден`, 404)
  } catch (error) {
    const err = error as { message?: string; status?: number }
    json(res, err.status ?? 500, { error: 'error', message: err.message || String(error) })
  }
}

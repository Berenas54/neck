/**
 * Работа с часовым поясом салона.
 *
 * В базе всё время лежит в UTC. Расписание и слоты считаются в «минутах от
 * полуночи» в поясе салона (9:00 -> 540), потому что администратор мыслит
 * локальным временем, а не UTC.
 */

export const MINUTES_IN_DAY = 24 * 60

/** Смещение часового пояса относительно UTC в минутах на конкретный момент. */
export function tzOffsetMinutes(instant: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const parts = dtf.formatToParts(instant)
  const map: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number(part.value)
  }
  const asUtc = Date.UTC(
    map.year,
    map.month - 1,
    map.day,
    map.hour % 24,
    map.minute,
    map.second,
  )
  const withoutMs = instant.getTime() - instant.getMilliseconds()
  return (asUtc - withoutMs) / 60000
}

/** Ключ даты в формате YYYY-MM-DD. */
export function toDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function parseDateKey(dateKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dateKey.split('-').map(Number)
  return { year, month, day }
}

export type SalonMoment = {
  dateKey: string
  year: number
  month: number
  day: number
  minute: number
  weekday: number
}

/** Разложить UTC-момент на локальные части в поясе салона. */
export function toSalonMoment(instant: Date, timeZone: string): SalonMoment {
  const offset = tzOffsetMinutes(instant, timeZone)
  const shifted = new Date(instant.getTime() + offset * 60000)
  const year = shifted.getUTCFullYear()
  const month = shifted.getUTCMonth() + 1
  const day = shifted.getUTCDate()
  const minute = shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
  // getUTCDay(): 0 = воскресенье. Приводим к 1..7, где 1 = понедельник.
  const weekday = shifted.getUTCDay() === 0 ? 7 : shifted.getUTCDay()
  return { dateKey: toDateKey(year, month, day), year, month, day, minute, weekday }
}

/** Собрать UTC-момент из локальной даты салона и минут от полуночи. */
export function salonMomentToUtc(dateKey: string, minute: number, timeZone: string): Date {
  const { year, month, day } = parseDateKey(dateKey)
  const naive = Date.UTC(year, month - 1, day, 0, 0, 0) + minute * 60000
  // Смещение зависит от самого момента (переход на летнее время),
  // поэтому уточняем в два прохода.
  let offset = tzOffsetMinutes(new Date(naive), timeZone)
  let result = naive - offset * 60000
  offset = tzOffsetMinutes(new Date(result), timeZone)
  result = naive - offset * 60000
  return new Date(result)
}

/** Полночь по местному времени салона для указанной даты, в UTC. */
export function salonDayStartUtc(dateKey: string, timeZone: string): Date {
  return salonMomentToUtc(dateKey, 0, timeZone)
}

/** «Сегодня» в поясе салона. */
export function salonTodayKey(timeZone: string, now: Date = new Date()): string {
  return toSalonMoment(now, timeZone).dateKey
}

/** Сдвиг даты на N дней (работает с ключами, без часовых поясов). */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const { year, month, day } = parseDateKey(dateKey)
  const d = new Date(Date.UTC(year, month - 1, day))
  d.setUTCDate(d.getUTCDate() + days)
  return toDateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

/** Разница в днях между двумя ключами даты. */
export function diffDateKeys(a: string, b: string): number {
  const pa = parseDateKey(a)
  const pb = parseDateKey(b)
  const ta = Date.UTC(pa.year, pa.month - 1, pa.day)
  const tb = Date.UTC(pb.year, pb.month - 1, pb.day)
  return Math.round((ta - tb) / 86400000)
}

/** День недели 1..7 (1 = понедельник) для ключа даты. */
export function weekdayOfDateKey(dateKey: string): number {
  const { year, month, day } = parseDateKey(dateKey)
  const wd = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return wd === 0 ? 7 : wd
}

/** Число дней в месяце. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Минуты от полуночи -> «9:00». */
export function minuteToTime(minute: number): string {
  const h = Math.floor(minute / 60)
  const m = minute % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

/** «09:00» или «9:00» -> минуты от полуночи. */
export function timeToMinute(value: string): number {
  const [h, m] = value.split(':').map(Number)
  return h * 60 + (m || 0)
}

/** Дата из БД (@db.Date) -> ключ YYYY-MM-DD без сдвига поясом. */
export function dbDateToKey(date: Date): string {
  return toDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

/** Ключ YYYY-MM-DD -> значение для поля @db.Date. */
export function dateKeyToDbDate(dateKey: string): Date {
  const { year, month, day } = parseDateKey(dateKey)
  return new Date(Date.UTC(year, month - 1, day))
}

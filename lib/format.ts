/** Форматирование для интерфейса на русском. */

import { minuteToTime, parseDateKey, toSalonMoment } from './time'

const MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

const MONTHS_NOMINATIVE = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
]

const WEEKDAYS_FULL = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
]

export const WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

/** Выбор падежа: 1 услуга, 2 услуги, 5 услуг. */
export function plural(count: number, one: string, few: string, many: string): string {
  const mod100 = Math.abs(count) % 100
  const mod10 = mod100 % 10
  if (mod100 >= 11 && mod100 <= 14) return many
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

/** 100 -> «1 ч 40 мин», 60 -> «1 ч», 45 -> «45 мин». */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} мин`
  if (m === 0) return `${h} ч`
  return `${h} ч ${m} мин`
}

/** Вариант с точками для нижней панели: «1 ч. 40 мин.». */
export function formatDurationShort(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} мин.`
  if (m === 0) return `${h} ч.`
  return `${h} ч. ${m} мин.`
}

/** Копейки -> «70 BYN». */
export function formatMoney(kopecks: number, currency = 'BYN'): string {
  const value = kopecks / 100
  const text = Number.isInteger(value)
    ? String(value)
    : value.toFixed(2).replace(/0$/, '')
  return `${text} ${currency}`
}

/** «2026-08-26» -> «26 августа». */
export function formatDateKey(dateKey: string): string {
  const { month, day } = parseDateKey(dateKey)
  return `${day} ${MONTHS_GENITIVE[month - 1]}`
}

/** «2026-08-26» + 540 -> «Среда, 26 августа 9:00». */
export function formatDateTimeLong(dateKey: string, minute: number): string {
  const { year, month, day } = parseDateKey(dateKey)
  const weekdayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  const weekday = WEEKDAYS_FULL[weekdayIndex === 0 ? 6 : weekdayIndex - 1]
  return `${weekday}, ${day} ${MONTHS_GENITIVE[month - 1]} ${minuteToTime(minute)}`
}

/** «Август 2026» для заголовка календаря. */
export function formatMonthTitle(year: number, month: number): string {
  return `${MONTHS_NOMINATIVE[month - 1]} ${year}`
}

/** UTC-дата записи -> «Среда, 26 августа 9:00» в поясе салона. */
export function formatAppointmentMoment(startAt: Date | string, timeZone: string): string {
  const instant = typeof startAt === 'string' ? new Date(startAt) : startAt
  const moment = toSalonMoment(instant, timeZone)
  return formatDateTimeLong(moment.dateKey, moment.minute)
}

/** «9:00 – 10:40» в поясе салона. */
export function formatAppointmentRange(
  startAt: Date | string,
  endAt: Date | string,
  timeZone: string,
): string {
  const start = toSalonMoment(typeof startAt === 'string' ? new Date(startAt) : startAt, timeZone)
  const end = toSalonMoment(typeof endAt === 'string' ? new Date(endAt) : endAt, timeZone)
  return `${minuteToTime(start.minute)} – ${minuteToTime(end.minute)}`
}

/** Нормализация телефона к виду +375XXXXXXXXX. */
export function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '')
  if (digits.length === 0) return ''
  if (digits.startsWith('375')) return `+${digits}`
  if (digits.startsWith('80')) return `+375${digits.slice(2)}`
  if (digits.length === 9) return `+375${digits}`
  return `+${digits}`
}

export function isValidPhone(input: string): boolean {
  const normalized = normalizePhone(input)
  return /^\+\d{10,15}$/.test(normalized)
}

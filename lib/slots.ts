/**
 * Движок свободных окон.
 *
 * Ключевое правило салона: окна идут СТРОГО ВСТЫК. Никакой фиксированной
 * сетки в 15 или 30 минут нет. Кандидаты на старт — это начало свободного
 * отрезка (начало смены, конец предыдущей записи, конец перерыва), а дальше
 * внутри того же отрезка старты повторяются через длительность услуги.
 *
 * Пример: смена 9:00-20:40, занято 14:00-15:40, услуга 100 минут.
 *   Свободно: 9:00-14:00 и 15:40-20:40
 *   Окна:     9:00, 10:40, 12:20   |   15:40, 17:20, 19:00
 */

export type Interval = { start: number; end: number }

/** Склеить пересекающиеся и соприкасающиеся интервалы. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  if (intervals.length === 0) return []
  const sorted = [...intervals].sort((a, b) => a.start - b.start)
  const result: Interval[] = [{ ...sorted[0] }]
  for (let i = 1; i < sorted.length; i += 1) {
    const last = result[result.length - 1]
    const current = sorted[i]
    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end)
    } else {
      result.push({ ...current })
    }
  }
  return result
}

/** Вычесть занятые интервалы из рабочего отрезка. */
export function subtractIntervals(base: Interval, busy: Interval[]): Interval[] {
  const merged = mergeIntervals(busy)
  const free: Interval[] = []
  let cursor = base.start
  for (const block of merged) {
    if (block.end <= cursor) continue
    if (block.start >= base.end) break
    if (block.start > cursor) {
      free.push({ start: cursor, end: Math.min(block.start, base.end) })
    }
    cursor = Math.max(cursor, block.end)
    if (cursor >= base.end) break
  }
  if (cursor < base.end) free.push({ start: cursor, end: base.end })
  return free.filter((interval) => interval.end > interval.start)
}

/**
 * Сгенерировать старты окон внутри свободных отрезков.
 *
 * @param free            свободные отрезки рабочего дня
 * @param durationMin     суммарная длительность выбранных услуг
 * @param earliestMinute  раньше этой минуты записывать нельзя (сегодняшний день + запас)
 */
export function generateSlotStarts(
  free: Interval[],
  durationMin: number,
  earliestMinute = 0,
): number[] {
  if (durationMin <= 0) return []
  const starts: number[] = []
  for (const interval of free) {
    let cursor = interval.start
    while (cursor + durationMin <= interval.end) {
      if (cursor >= earliestMinute) starts.push(cursor)
      cursor += durationMin
    }
  }
  return starts
}

export type DayAvailabilityInput = {
  /** Рабочий отрезок дня. null — мастер не работает. */
  shift: Interval | null
  /** Занятые интервалы: записи и перерывы. */
  busy: Interval[]
  durationMin: number
  earliestMinute?: number
}

/** Свободные окна мастера на один день. */
export function computeDaySlots({
  shift,
  busy,
  durationMin,
  earliestMinute = 0,
}: DayAvailabilityInput): number[] {
  if (!shift) return []
  const clamped = busy
    .map((interval) => ({
      start: Math.max(interval.start, shift.start),
      end: Math.min(interval.end, shift.end),
    }))
    .filter((interval) => interval.end > interval.start)
  const free = subtractIntervals(shift, clamped)
  return generateSlotStarts(free, durationMin, earliestMinute)
}

export type SlotGroupKey = 'morning' | 'afternoon' | 'evening'

export const SLOT_GROUP_TITLES: Record<SlotGroupKey, string> = {
  morning: 'Утро',
  afternoon: 'День',
  evening: 'Вечер',
}

/** Группировка окон как на экране выбора времени. */
export function slotGroup(minute: number): SlotGroupKey {
  if (minute < 12 * 60) return 'morning'
  if (minute < 17 * 60) return 'afternoon'
  return 'evening'
}

export function groupSlots<T extends { startMinute: number }>(
  slots: T[],
): Array<{ key: SlotGroupKey; title: string; slots: T[] }> {
  const buckets: Record<SlotGroupKey, T[]> = { morning: [], afternoon: [], evening: [] }
  for (const slot of slots) buckets[slotGroup(slot.startMinute)].push(slot)
  return (['morning', 'afternoon', 'evening'] as SlotGroupKey[])
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, title: SLOT_GROUP_TITLES[key], slots: buckets[key] }))
}

/** Пересекаются ли два интервала времени (в миллисекундах или минутах). */
export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

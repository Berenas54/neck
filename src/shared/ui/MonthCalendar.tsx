import clsx from 'clsx'
import { WEEKDAYS_SHORT, formatMonthTitle } from '../../../lib/format'
import {
  daysInMonth,
  diffDateKeys,
  toDateKey,
  weekdayOfDateKey,
} from '../../../lib/time'
import { haptic } from '../lib/telegram'
import { ChevronLeftIcon, ChevronRightIcon } from './icons'

type MonthCalendarProps = {
  /** Месяц в формате YYYY-MM. */
  month: string
  onMonthChange: (month: string) => void
  selected: string | null
  onSelect: (dateKey: string) => void
  /** Если задан — кликабельны только эти даты. Иначе доступен любой день месяца. */
  availableDates?: Set<string>
  /** Сегодняшняя дата салона — подсвечивается кольцом, если не выбрана. */
  today?: string
  minDate?: string
  maxDate?: string
  loading?: boolean
}

function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

export function MonthCalendar({
  month,
  onMonthChange,
  selected,
  onSelect,
  availableDates,
  today,
  minDate,
  maxDate,
  loading,
}: MonthCalendarProps) {
  const [year, monthNumber] = month.split('-').map(Number)
  const total = daysInMonth(year, monthNumber)
  const firstWeekday = weekdayOfDateKey(toDateKey(year, monthNumber, 1))

  const canGoPrev = !minDate || diffDateKeys(`${shiftMonth(month, -1)}-28`, minDate) >= 0
  const canGoNext = !maxDate || diffDateKeys(`${shiftMonth(month, 1)}-01`, maxDate) <= 0

  const cells: Array<string | null> = []
  for (let i = 1; i < firstWeekday; i += 1) cells.push(null)
  for (let day = 1; day <= total; day += 1) cells.push(toDateKey(year, monthNumber, day))

  return (
    <div className={clsx(loading && 'opacity-60 transition-opacity')}>
      <div className="flex items-center justify-between px-1 py-2">
        <span className="text-[15px] font-semibold">{formatMonthTitle(year, monthNumber)}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Предыдущий месяц"
            disabled={!canGoPrev}
            onClick={() => {
              haptic('light')
              onMonthChange(shiftMonth(month, -1))
            }}
            className="flex h-8 w-8 items-center justify-center text-ink disabled:text-ink-soft/50"
          >
            <ChevronLeftIcon className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Следующий месяц"
            disabled={!canGoNext}
            onClick={() => {
              haptic('light')
              onMonthChange(shiftMonth(month, 1))
            }}
            className="flex h-8 w-8 items-center justify-center text-ink disabled:text-ink-soft/50"
          >
            <ChevronRightIcon className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-y-1 pb-1">
        {WEEKDAYS_SHORT.map((weekday) => (
          <span key={weekday} className="py-1 text-center text-[12px] text-ink-muted">
            {weekday}
          </span>
        ))}

        {cells.map((dateKey, index) => {
          if (!dateKey) return <span key={`empty-${index}`} />
          const day = Number(dateKey.slice(-2))
          const isAvailable = !availableDates || availableDates.has(dateKey)
          const isSelected = selected === dateKey
          const isToday = today === dateKey
          return (
            <button
              key={dateKey}
              type="button"
              disabled={!isAvailable}
              onClick={() => {
                haptic('light')
                onSelect(dateKey)
              }}
              className={clsx(
                'mx-auto flex h-9 w-9 items-center justify-center rounded-full text-[15px] transition-colors',
                isSelected && 'bg-accent font-semibold text-white',
                !isSelected && isAvailable && 'text-ink active:bg-chip',
                !isSelected && isToday && isAvailable && 'font-semibold ring-1 ring-accent/50',
                !isAvailable && 'text-ink-soft/60',
              )}
            >
              {day}
            </button>
          )
        })}
      </div>
    </div>
  )
}

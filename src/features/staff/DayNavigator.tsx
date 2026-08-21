import { WEEKDAYS_SHORT, formatDateKey } from '../../../lib/format'
import { addDaysToDateKey, weekdayOfDateKey } from '../../../lib/time'
import { haptic } from '../../shared/lib/telegram'
import { ChevronLeftIcon, ChevronRightIcon } from '../../shared/ui/icons'

type DayNavigatorProps = {
  dateKey: string
  onChange: (dateKey: string) => void
  today: string
}

/** Переключение дня в списке записей: стрелки, дата и кнопка «Сегодня». */
export function DayNavigator({ dateKey, onChange, today }: DayNavigatorProps) {
  const weekday = WEEKDAYS_SHORT[weekdayOfDateKey(dateKey) - 1]

  return (
    <div className="flex items-center gap-2 rounded-card bg-card px-2 py-2">
      <button
        type="button"
        aria-label="Предыдущий день"
        onClick={() => {
          haptic('light')
          onChange(addDaysToDateKey(dateKey, -1))
        }}
        className="flex h-9 w-9 items-center justify-center text-ink"
      >
        <ChevronLeftIcon className="h-5 w-5" />
      </button>

      <div className="flex-1 text-center">
        <p className="text-[15px] font-semibold">
          {weekday}, {formatDateKey(dateKey)}
        </p>
        {dateKey !== today ? (
          <button
            type="button"
            onClick={() => onChange(today)}
            className="text-[12px] text-accent"
          >
            Вернуться к сегодня
          </button>
        ) : (
          <p className="text-[12px] text-ink-muted">Сегодня</p>
        )}
      </div>

      <button
        type="button"
        aria-label="Следующий день"
        onClick={() => {
          haptic('light')
          onChange(addDaysToDateKey(dateKey, 1))
        }}
        className="flex h-9 w-9 items-center justify-center text-ink"
      >
        <ChevronRightIcon className="h-5 w-5" />
      </button>
    </div>
  )
}

import { useState } from 'react'
import { WEEKDAYS_SHORT, formatDateKey } from '../../../lib/format'
import { addDaysToDateKey, weekdayOfDateKey } from '../../../lib/time'
import { haptic } from '../../shared/lib/telegram'
import { BottomSheet } from '../../shared/ui/BottomSheet'
import { MonthCalendar } from '../../shared/ui/MonthCalendar'
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '../../shared/ui/icons'

type DayNavigatorProps = {
  dateKey: string
  onChange: (dateKey: string) => void
  today: string
}

/** Переключение дня в списке записей: стрелки, календарь по дате и кнопка «Сегодня». */
export function DayNavigator({ dateKey, onChange, today }: DayNavigatorProps) {
  const weekday = WEEKDAYS_SHORT[weekdayOfDateKey(dateKey) - 1]
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [month, setMonth] = useState(() => dateKey.slice(0, 7))

  const openCalendar = () => {
    haptic('light')
    setMonth(dateKey.slice(0, 7))
    setCalendarOpen(true)
  }

  return (
    <>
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
          <button
            type="button"
            aria-label="Открыть календарь"
            aria-haspopup="dialog"
            aria-expanded={calendarOpen}
            onClick={openCalendar}
            className="inline-flex items-center gap-1.5 text-[15px] font-semibold"
          >
            {weekday}, {formatDateKey(dateKey)}
            <CalendarIcon className="h-4 w-4 text-ink-muted" />
          </button>
          {dateKey !== today ? (
            <button
              type="button"
              onClick={() => onChange(today)}
              className="block w-full text-[12px] text-accent"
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

      <BottomSheet
        open={calendarOpen}
        title="Выбрать дату"
        onClose={() => setCalendarOpen(false)}
      >
        <MonthCalendar
          month={month}
          onMonthChange={setMonth}
          selected={dateKey}
          onSelect={(next) => {
            onChange(next)
            setCalendarOpen(false)
          }}
          today={today}
        />
      </BottomSheet>
    </>
  )
}

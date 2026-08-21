import { useEffect, useMemo, useState } from 'react'
import type { ScheduleTemplateDto } from '../../../lib/api-types'
import { WEEKDAYS_SHORT, formatDateKey } from '../../../lib/format'
import { daysInMonth, minuteToTime, salonTodayKey, toDateKey } from '../../../lib/time'
import {
  useAdminMasters,
  useCreateBreak,
  useDeleteBreak,
  useSaveScheduleDay,
  useSaveScheduleTemplate,
  useSchedule,
  useSession,
} from '../../shared/api/queries'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Chip, ChipRow } from '../../shared/ui/Chip'
import { MonthCalendar } from '../../shared/ui/MonthCalendar'
import { TimeField } from '../../shared/ui/SearchInput'
import { Card, ErrorBanner, Loader } from '../../shared/ui/layout'

const WEEKDAY_NAMES = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье']

/** Расписание мастера: шаблон недели, отдельные дни и перерывы. */
export function AdminSchedule() {
  const session = useSession()
  const timezone = session.data?.settings.timezone ?? 'Europe/Minsk'
  const today = salonTodayKey(timezone)

  const masters = useAdminMasters()
  const [masterId, setMasterId] = useState<string | null>(null)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [selectedDate, setSelectedDate] = useState<string | null>(today)

  const activeMasterId = masterId ?? masters.data?.masters[0]?.id ?? null
  const schedule = useSchedule(activeMasterId, month)

  const saveTemplate = useSaveScheduleTemplate()
  const saveDay = useSaveScheduleDay()
  const createBreak = useCreateBreak()
  const deleteBreak = useDeleteBreak()

  const [template, setTemplate] = useState<ScheduleTemplateDto[]>([])
  const [breakStart, setBreakStart] = useState(13 * 60)
  const [breakEnd, setBreakEnd] = useState(14 * 60)

  // Черновик шаблона синхронизируем с сервером при смене мастера или месяца.
  useEffect(() => {
    if (schedule.data) setTemplate(schedule.data.template)
  }, [schedule.data])

  const [year, monthNumber] = month.split('-').map(Number)
  const allDates = useMemo(() => {
    const total = daysInMonth(year, monthNumber)
    const set = new Set<string>()
    for (let day = 1; day <= total; day += 1) set.add(toDateKey(year, monthNumber, day))
    return set
  }, [year, monthNumber])

  const selectedDay = schedule.data?.days.find((day) => day.dateKey === selectedDate) ?? null

  if (masters.isPending) return <Loader />
  if (!activeMasterId) {
    return (
      <Card>
        <p className="text-[15px]">Сначала добавьте мастера в разделе «Мастера».</p>
      </Card>
    )
  }

  return (
    <div className="space-y-3">
      <ChipRow>
        {(masters.data?.masters ?? []).map((master) => (
          <Chip
            key={master.id}
            active={master.id === activeMasterId}
            onClick={() => setMasterId(master.id)}
          >
            {master.name}
          </Chip>
        ))}
      </ChipRow>

      <Card className="space-y-3">
        <p className="text-[15px] font-semibold">Рабочая неделя</p>
        <p className="text-[13px] text-ink-muted">
          Базовый график. Отдельные даты можно переопределить ниже.
        </p>

        <div className="space-y-2">
          {template.map((day, index) => (
            <div key={day.weekday} className="flex items-center gap-2">
              <Checkbox
                checked={day.isWorking}
                onChange={(checked) =>
                  setTemplate((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, isWorking: checked } : item,
                    ),
                  )
                }
                label={WEEKDAY_NAMES[day.weekday - 1]}
              />
              <span className="w-[92px] text-[14px]">{WEEKDAY_NAMES[day.weekday - 1]}</span>
              <TimeField
                value={day.startMinute}
                disabled={!day.isWorking}
                onChange={(minute) =>
                  setTemplate((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, startMinute: minute } : item,
                    ),
                  )
                }
              />
              <span className="text-ink-muted">—</span>
              <TimeField
                value={day.endMinute}
                disabled={!day.isWorking}
                onChange={(minute) =>
                  setTemplate((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, endMinute: minute } : item,
                    ),
                  )
                }
              />
            </div>
          ))}
        </div>

        {saveTemplate.isError ? (
          <ErrorBanner
            message={
              saveTemplate.error instanceof Error
                ? saveTemplate.error.message
                : 'Не удалось сохранить график'
            }
          />
        ) : null}

        <Button
          fullWidth
          loading={saveTemplate.isPending}
          onClick={() =>
            saveTemplate.mutate({
              masterId: activeMasterId,
              days: template.map((day) => ({
                weekday: day.weekday,
                isWorking: day.isWorking,
                startMinute: day.startMinute,
                endMinute: day.endMinute,
              })),
            })
          }
        >
          Сохранить неделю
        </Button>
      </Card>

      <Card>
        <p className="mb-1 text-[15px] font-semibold">Отдельные дни</p>
        <MonthCalendar
          month={month}
          onMonthChange={setMonth}
          selected={selectedDate}
          onSelect={setSelectedDate}
          availableDates={allDates}
          loading={schedule.isFetching}
        />

        {selectedDay ? (
          <div className="mt-3 space-y-3 border-t border-line pt-3">
            <div className="flex items-baseline justify-between">
              <p className="text-[15px] font-semibold">
                {WEEKDAYS_SHORT[(new Date(`${selectedDay.dateKey}T00:00:00Z`).getUTCDay() + 6) % 7]},{' '}
                {formatDateKey(selectedDay.dateKey)}
              </p>
              <span className="text-[13px] text-ink-muted">
                записей: {selectedDay.appointmentCount}
              </span>
            </div>

            <p className="text-[14px] text-ink-muted">
              {selectedDay.effectiveStartMinute !== null && selectedDay.effectiveEndMinute !== null
                ? `Работает ${minuteToTime(selectedDay.effectiveStartMinute)} – ${minuteToTime(
                    selectedDay.effectiveEndMinute,
                  )}`
                : 'Выходной'}
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <TimeField
                value={selectedDay.effectiveStartMinute ?? 9 * 60}
                onChange={(minute) =>
                  saveDay.mutate({
                    masterId: activeMasterId,
                    dateKey: selectedDay.dateKey,
                    isDayOff: false,
                    startMinute: minute,
                    endMinute: selectedDay.effectiveEndMinute ?? 20 * 60,
                  })
                }
              />
              <span className="text-ink-muted">—</span>
              <TimeField
                value={selectedDay.effectiveEndMinute ?? 20 * 60}
                onChange={(minute) =>
                  saveDay.mutate({
                    masterId: activeMasterId,
                    dateKey: selectedDay.dateKey,
                    isDayOff: false,
                    startMinute: selectedDay.effectiveStartMinute ?? 9 * 60,
                    endMinute: minute,
                  })
                }
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="danger"
                loading={saveDay.isPending}
                onClick={() =>
                  saveDay.mutate({
                    masterId: activeMasterId,
                    dateKey: selectedDay.dateKey,
                    isDayOff: true,
                  })
                }
              >
                Сделать выходным
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={saveDay.isPending}
                onClick={() =>
                  saveDay.mutate({
                    masterId: activeMasterId,
                    dateKey: selectedDay.dateKey,
                    isDayOff: false,
                    reset: true,
                  })
                }
              >
                Вернуть по шаблону
              </Button>
            </div>

            <div className="space-y-2 border-t border-line pt-3">
              <p className="text-[14px] font-medium">Перерывы</p>
              {selectedDay.breaks.map((item) => (
                <div key={item.id} className="flex items-center gap-2 text-[14px]">
                  <span className="flex-1">
                    {minuteToTime(item.startMinute)} – {minuteToTime(item.endMinute)}
                    {item.reason ? ` · ${item.reason}` : ''}
                  </span>
                  <Button
                    size="sm"
                    variant="danger"
                    loading={deleteBreak.isPending}
                    onClick={() => deleteBreak.mutate(item.id)}
                  >
                    Убрать
                  </Button>
                </div>
              ))}

              <div className="flex flex-wrap items-center gap-2">
                <TimeField value={breakStart} onChange={setBreakStart} />
                <span className="text-ink-muted">—</span>
                <TimeField value={breakEnd} onChange={setBreakEnd} />
                <Button
                  size="sm"
                  loading={createBreak.isPending}
                  onClick={() =>
                    createBreak.mutate({
                      masterId: activeMasterId,
                      dateKey: selectedDay.dateKey,
                      startMinute: breakStart,
                      endMinute: breakEnd,
                    })
                  }
                >
                  Добавить перерыв
                </Button>
              </div>

              {createBreak.isError ? (
                <ErrorBanner
                  message={
                    createBreak.error instanceof Error
                      ? createBreak.error.message
                      : 'Не удалось добавить перерыв'
                  }
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  )
}

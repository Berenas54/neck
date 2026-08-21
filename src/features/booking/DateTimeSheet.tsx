import { useEffect, useState } from 'react'
import { groupSlots } from '../../../lib/slots'
import { minuteToTime, salonMomentToUtc, salonTodayKey } from '../../../lib/time'
import { useDaySlots, useMonthAvailability } from '../../shared/api/queries'
import { haptic } from '../../shared/lib/telegram'
import { BottomSheet } from '../../shared/ui/BottomSheet'
import { Button } from '../../shared/ui/Button'
import { MonthCalendar } from '../../shared/ui/MonthCalendar'
import { EmptyState, Loader } from '../../shared/ui/layout'
import type { BookingSlot } from './store'

type DateTimeSheetProps = {
  open: boolean
  serviceIds: string[]
  masterId: string | null
  timezone: string
  /** При переносе записи её собственное время не должно считаться занятым. */
  excludeAppointmentId?: string
  initialDateKey?: string | null
  onConfirm: (slot: BookingSlot) => void
  onClose: () => void
}

function monthOf(dateKey: string): string {
  return dateKey.slice(0, 7)
}

export function DateTimeSheet({
  open,
  serviceIds,
  masterId,
  timezone,
  excludeAppointmentId,
  initialDateKey,
  onConfirm,
  onClose,
}: DateTimeSheetProps) {
  const today = salonTodayKey(timezone)
  const [month, setMonth] = useState(() => monthOf(initialDateKey ?? today))
  const [selectedDate, setSelectedDate] = useState<string | null>(initialDateKey ?? null)
  const [selectedMinute, setSelectedMinute] = useState<number | null>(null)

  const availability = useMonthAvailability(serviceIds, masterId, month, {
    enabled: open,
    excludeAppointmentId,
  })
  const daySlots = useDaySlots(serviceIds, masterId, selectedDate, {
    enabled: open,
    excludeAppointmentId,
  })

  const availableDates = new Set(availability.data?.availableDates ?? [])

  // Автоматически открываем первую доступную дату месяца.
  useEffect(() => {
    if (!open) return
    const dates = availability.data?.availableDates ?? []
    if (dates.length === 0) return
    if (selectedDate && dates.includes(selectedDate)) return
    setSelectedDate(dates[0])
    setSelectedMinute(null)
  }, [open, availability.data, selectedDate])

  // Сброс при закрытии, чтобы в следующий раз шторка открылась чистой.
  useEffect(() => {
    if (open) return
    setSelectedMinute(null)
  }, [open])

  const slots = daySlots.data?.slots ?? []
  const chosen = slots.find((slot) => slot.startMinute === selectedMinute) ?? null

  const confirm = () => {
    if (!selectedDate || !chosen) return
    onConfirm({
      dateKey: selectedDate,
      startMinute: chosen.startMinute,
      masterId: chosen.masterId,
      startAtIso: salonMomentToUtc(selectedDate, chosen.startMinute, timezone).toISOString(),
      durationMin: chosen.durationMin,
      priceKopecks: chosen.priceKopecks,
    })
  }

  return (
    <BottomSheet
      open={open}
      title="Выбрать дату и время"
      onClose={onClose}
      footer={
        <Button fullWidth disabled={!chosen} onClick={confirm}>
          Продолжить
        </Button>
      }
    >
      <MonthCalendar
        month={month}
        onMonthChange={(next) => {
          setMonth(next)
          setSelectedMinute(null)
        }}
        selected={selectedDate}
        onSelect={(dateKey) => {
          setSelectedDate(dateKey)
          setSelectedMinute(null)
        }}
        availableDates={availableDates}
        minDate={availability.data?.minDate}
        maxDate={availability.data?.maxDate}
        loading={availability.isFetching}
      />

      <div className="pb-2 pt-1">
        {availability.isPending ? <Loader label="Смотрим свободные дни…" /> : null}

        {availability.data && availability.data.availableDates.length === 0 ? (
          <EmptyState
            title="В этом месяце нет свободных окон"
            description="Попробуйте другой месяц или выберите другого специалиста."
          />
        ) : null}

        {daySlots.isPending && selectedDate ? <Loader label="Подбираем время…" /> : null}

        {slots.length === 0 && daySlots.isSuccess && selectedDate ? (
          <EmptyState title="На эту дату всё занято" description="Выберите другой день." />
        ) : null}

        {groupSlots(slots).map((group) => (
          <div key={group.key} className="pt-3">
            <p className="pb-2 text-[14px] text-ink-muted">{group.title}</p>
            <div className="flex flex-wrap gap-2">
              {group.slots.map((slot) => {
                const active = slot.startMinute === selectedMinute
                return (
                  <button
                    key={slot.startMinute}
                    type="button"
                    onClick={() => {
                      haptic('light')
                      setSelectedMinute(slot.startMinute)
                    }}
                    className={
                      active
                        ? 'rounded-pill bg-accent px-4 py-2.5 text-[15px] font-medium text-white'
                        : 'rounded-pill bg-chip px-4 py-2.5 text-[15px] text-ink'
                    }
                  >
                    {minuteToTime(slot.startMinute)}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </BottomSheet>
  )
}

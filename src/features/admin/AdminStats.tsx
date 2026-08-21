import { useState } from 'react'
import { formatDateKey, formatMoney, plural } from '../../../lib/format'
import { addDaysToDateKey, salonTodayKey } from '../../../lib/time'
import { useSession, useStats } from '../../shared/api/queries'
import { Chip } from '../../shared/ui/Chip'
import { Card, EmptyState, ErrorBanner, Loader } from '../../shared/ui/layout'
import { AppointmentCard } from '../appointments/AppointmentCard'

type Preset = '7' | '30' | '90'

const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: '7', label: '7 дней' },
  { value: '30', label: '30 дней' },
  { value: '90', label: '90 дней' },
]

/** Статистика по мастерам: количество записей, выручка, средний чек, история. */
export function AdminStats() {
  const session = useSession()
  const timezone = session.data?.settings.timezone ?? 'Europe/Minsk'
  const currency = session.data?.settings.currency ?? 'BYN'
  const today = salonTodayKey(timezone)

  const [preset, setPreset] = useState<Preset>('30')
  const [showHistory, setShowHistory] = useState(false)

  const from = addDaysToDateKey(today, -(Number(preset) - 1))
  const stats = useStats(from, today)

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {PRESETS.map((item) => (
          <Chip key={item.value} active={item.value === preset} onClick={() => setPreset(item.value)}>
            {item.label}
          </Chip>
        ))}
      </div>

      <p className="text-[13px] text-ink-muted">
        Период: {formatDateKey(from)} — {formatDateKey(today)}
      </p>

      {stats.isPending ? <Loader /> : null}

      {stats.isError ? (
        <ErrorBanner
          message={
            stats.error instanceof Error ? stats.error.message : 'Не удалось загрузить статистику'
          }
        />
      ) : null}

      {stats.data ? (
        <>
          <Card className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-[14px] text-ink-muted">Выручка за период</span>
              <span className="text-[20px] font-bold">
                {formatMoney(stats.data.totals.revenueKopecks, currency)}
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-[14px] text-ink-muted">Выполнено записей</span>
              <span className="text-[15px] font-medium">{stats.data.totals.completedCount}</span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-[14px] text-ink-muted">Средний чек</span>
              <span className="text-[15px] font-medium">
                {formatMoney(stats.data.totals.averageKopecks, currency)}
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-[14px] text-ink-muted">Отмен</span>
              <span className="text-[15px] font-medium">{stats.data.totals.cancelledCount}</span>
            </div>
          </Card>

          {stats.data.masters.length === 0 ? (
            <EmptyState title="За период нет данных" description="Выберите другой период." />
          ) : null}

          {stats.data.masters.map((master) => (
            <Card key={master.masterId} className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[16px] font-semibold">{master.masterName}</p>
                <span className="text-[16px] font-bold">
                  {formatMoney(master.revenueKopecks, currency)}
                </span>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-muted">
                <span>
                  выполнено: {master.completedCount}{' '}
                  {plural(master.completedCount, 'запись', 'записи', 'записей')}
                </span>
                <span>в работе: {master.bookedCount}</span>
                <span>отмен: {master.cancelledCount}</span>
                <span>не пришли: {master.noShowCount}</span>
                <span>средний чек: {formatMoney(master.averageKopecks, currency)}</span>
              </div>

              {master.topServices.length > 0 ? (
                <div className="border-t border-line pt-2">
                  <p className="text-[13px] text-ink-muted">Чаще всего:</p>
                  <ul className="mt-1 space-y-0.5">
                    {master.topServices.map((service) => (
                      <li key={service.serviceId} className="flex gap-2 text-[14px]">
                        <span className="min-w-0 flex-1">{service.title}</span>
                        <span className="text-ink-muted">{service.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Card>
          ))}

          <button
            type="button"
            onClick={() => setShowHistory((current) => !current)}
            className="w-full rounded-card bg-card px-4 py-3 text-left text-[15px] font-medium"
          >
            {showHistory ? 'Скрыть историю заказов' : `История заказов (${stats.data.history.length})`}
          </button>

          {showHistory
            ? stats.data.history.map((appointment) => (
                <AppointmentCard
                  key={appointment.id}
                  appointment={appointment}
                  timezone={timezone}
                  currency={currency}
                  showClient
                />
              ))
            : null}
        </>
      ) : null}
    </div>
  )
}

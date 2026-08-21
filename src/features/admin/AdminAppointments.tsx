import { useState } from 'react'
import type { AppointmentDto } from '../../../lib/api-types'
import { formatMoney } from '../../../lib/format'
import { salonTodayKey } from '../../../lib/time'
import { useCatalog, useManageAppointments, useSession } from '../../shared/api/queries'
import { Button } from '../../shared/ui/Button'
import { Chip, ChipRow } from '../../shared/ui/Chip'
import { Card, EmptyState, ErrorBanner, Loader } from '../../shared/ui/layout'
import { AppointmentCard } from '../appointments/AppointmentCard'
import { AppointmentActions } from '../staff/AppointmentActions'
import { DayNavigator } from '../staff/DayNavigator'
import { StaffAppointmentSheet } from '../staff/StaffAppointmentSheet'

/** Записи салона на выбранный день с фильтром по мастеру. */
export function AdminAppointments() {
  const session = useSession()
  const catalog = useCatalog()
  const timezone = session.data?.settings.timezone ?? 'Europe/Minsk'
  const currency = session.data?.settings.currency ?? 'BYN'
  const today = salonTodayKey(timezone)

  const [dateKey, setDateKey] = useState(today)
  const [masterId, setMasterId] = useState<string | null>(null)
  const [editing, setEditing] = useState<AppointmentDto | null>(null)
  const [creating, setCreating] = useState(false)

  const appointments = useManageAppointments({
    from: dateKey,
    masterId: masterId ?? undefined,
  })
  const list = appointments.data?.appointments ?? []

  const activeCount = list.filter((appointment) => appointment.status !== 'CANCELLED').length
  const dayRevenue = list
    .filter((appointment) => appointment.status === 'COMPLETED')
    .reduce((sum, appointment) => sum + appointment.totalPriceKopecks, 0)

  return (
    <div className="space-y-3">
      <DayNavigator dateKey={dateKey} onChange={setDateKey} today={today} />

      <ChipRow>
        <Chip active={masterId === null} onClick={() => setMasterId(null)}>
          Все мастера
        </Chip>
        {(catalog.data?.masters ?? []).map((master) => (
          <Chip
            key={master.id}
            active={master.id === masterId}
            onClick={() => setMasterId(master.id)}
          >
            {master.name}
          </Chip>
        ))}
      </ChipRow>

      <Card className="flex items-center justify-between">
        <span className="text-[14px] text-ink-muted">Активных записей: {activeCount}</span>
        <span className="text-[15px] font-semibold">{formatMoney(dayRevenue, currency)}</span>
      </Card>

      <Button variant="secondary" fullWidth onClick={() => setCreating(true)}>
        Добавить запись
      </Button>

      {appointments.isPending ? <Loader /> : null}

      {appointments.isError ? (
        <ErrorBanner
          message={
            appointments.error instanceof Error
              ? appointments.error.message
              : 'Не удалось загрузить записи'
          }
        />
      ) : null}

      {appointments.isSuccess && list.length === 0 ? (
        <EmptyState title="На этот день записей нет" />
      ) : null}

      {list.map((appointment) => (
        <AppointmentCard
          key={appointment.id}
          appointment={appointment}
          timezone={timezone}
          currency={currency}
          showClient
          compact
          actions={
            <AppointmentActions appointment={appointment} onEdit={() => setEditing(appointment)} />
          }
        />
      ))}

      {editing ? (
        <StaffAppointmentSheet
          key={editing.id}
          open
          mode="edit"
          appointment={editing}
          isAdmin
          timezone={timezone}
          currency={currency}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {creating ? (
        <StaffAppointmentSheet
          open
          mode="create"
          isAdmin
          defaultMasterId={masterId}
          timezone={timezone}
          currency={currency}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </div>
  )
}

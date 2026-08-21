import { useState } from 'react'
import type { AppointmentDto } from '../../../lib/api-types'
import { formatMoney } from '../../../lib/format'
import { salonTodayKey } from '../../../lib/time'
import { useManageAppointments, useSession } from '../../shared/api/queries'
import { Button } from '../../shared/ui/Button'
import {
  Card,
  EmptyState,
  ErrorBanner,
  Loader,
  ScreenTitle,
} from '../../shared/ui/layout'
import { AppointmentCard } from '../appointments/AppointmentCard'
import { AppointmentActions } from '../staff/AppointmentActions'
import { DayNavigator } from '../staff/DayNavigator'
import { StaffAppointmentSheet } from '../staff/StaffAppointmentSheet'

/** Кабинет мастера: только свои записи на выбранный день. */
export function WorkerScreen() {
  const session = useSession()
  const timezone = session.data?.settings.timezone ?? 'Europe/Minsk'
  const currency = session.data?.settings.currency ?? 'BYN'
  const today = salonTodayKey(timezone)

  const [dateKey, setDateKey] = useState(today)
  const [editing, setEditing] = useState<AppointmentDto | null>(null)
  const [creating, setCreating] = useState(false)

  const appointments = useManageAppointments({ from: dateKey })
  const list = appointments.data?.appointments ?? []

  const activeList = list.filter((appointment) => appointment.status !== 'CANCELLED')
  const dayRevenue = list
    .filter((appointment) => appointment.status === 'COMPLETED')
    .reduce((sum, appointment) => sum + appointment.totalPriceKopecks, 0)

  return (
    <>
      <ScreenTitle>Мои записи</ScreenTitle>

      <div className="space-y-3 px-4 pb-4">
        <DayNavigator dateKey={dateKey} onChange={setDateKey} today={today} />

        <Card className="flex items-center justify-between">
          <span className="text-[14px] text-ink-muted">
            Записей на день: {activeList.length}
          </span>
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
          <EmptyState title="На этот день записей нет" description="Выберите другую дату." />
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
      </div>

      {editing ? (
        // key нужен, чтобы поля шторки заполнялись данными выбранной записи.
        <StaffAppointmentSheet
          key={editing.id}
          open
          mode="edit"
          appointment={editing}
          isAdmin={false}
          defaultMasterId={session.data?.user?.masterId ?? null}
          timezone={timezone}
          currency={currency}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {creating ? (
        <StaffAppointmentSheet
          open
          mode="create"
          isAdmin={false}
          defaultMasterId={session.data?.user?.masterId ?? null}
          timezone={timezone}
          currency={currency}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  )
}

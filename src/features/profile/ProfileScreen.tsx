import { useState } from 'react'
import type { AppointmentDto } from '../../../lib/api-types'
import {
  useCancelAppointment,
  useLinkMaster,
  useMyAppointments,
  useRescheduleAppointment,
  useSession,
} from '../../shared/api/queries'
import { hapticNotify } from '../../shared/lib/telegram'
import { Button } from '../../shared/ui/Button'
import { TextField } from '../../shared/ui/SearchInput'
import {
  Card,
  EmptyState,
  ErrorBanner,
  Loader,
  ScreenTitle,
  Segmented,
} from '../../shared/ui/layout'
import { AppointmentCard } from '../appointments/AppointmentCard'
import { DateTimeSheet } from '../booking/DateTimeSheet'
import { SalonContacts } from '../salon/SalonContacts'

type Tab = 'upcoming' | 'history'

export function ProfileScreen() {
  const session = useSession()
  const appointments = useMyAppointments()
  const cancel = useCancelAppointment()
  const reschedule = useRescheduleAppointment()
  const linkMaster = useLinkMaster()

  const [tab, setTab] = useState<Tab>('upcoming')
  const [rescheduling, setRescheduling] = useState<AppointmentDto | null>(null)
  const [confirmingCancel, setConfirmingCancel] = useState<string | null>(null)
  const [code, setCode] = useState('')

  const currency = session.data?.settings.currency ?? 'BYN'
  const timezone = session.data?.settings.timezone ?? 'Europe/Minsk'
  const user = session.data?.user
  const cutoffHours = session.data?.settings.clientCancelCutoffHours ?? 2

  const list = tab === 'upcoming' ? appointments.data?.upcoming ?? [] : appointments.data?.past ?? []

  return (
    <>
      <ScreenTitle>Личный кабинет</ScreenTitle>

      <div className="space-y-3 px-4 pb-4">
        <Card className="space-y-1">
          <p className="text-[17px] font-semibold">{user?.name}</p>
          <p className="text-[14px] text-ink-muted">{user?.phone}</p>
          {user?.role === 'ADMIN' ? (
            <p className="text-[13px] text-accent">Роль: администратор</p>
          ) : null}
          {user?.role === 'WORKER' ? <p className="text-[13px] text-accent">Роль: мастер</p> : null}
        </Card>

        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'upcoming', label: 'Мои записи' },
            { value: 'history', label: 'История' },
          ]}
        />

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

        {cancel.isError ? (
          <ErrorBanner
            message={cancel.error instanceof Error ? cancel.error.message : 'Не удалось отменить'}
          />
        ) : null}

        {reschedule.isError ? (
          <ErrorBanner
            message={
              reschedule.error instanceof Error ? reschedule.error.message : 'Не удалось перенести'
            }
          />
        ) : null}

        {appointments.isSuccess && list.length === 0 ? (
          <EmptyState
            title={tab === 'upcoming' ? 'Пока нет записей' : 'История пуста'}
            description={
              tab === 'upcoming'
                ? 'Выберите услугу на вкладке «Запись» — это займёт минуту.'
                : 'Здесь появятся прошедшие визиты.'
            }
          />
        ) : null}

        {list.map((appointment) => (
          <AppointmentCard
            key={appointment.id}
            appointment={appointment}
            timezone={timezone}
            currency={currency}
            actions={
              appointment.canCancel || appointment.canReschedule ? (
                confirmingCancel === appointment.id ? (
                  <>
                    <span className="w-full text-[14px] text-ink-muted">Отменить запись?</span>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={cancel.isPending}
                      onClick={() =>
                        cancel.mutate(appointment.id, {
                          onSuccess: () => setConfirmingCancel(null),
                          onError: () => hapticNotify('error'),
                        })
                      }
                    >
                      Да, отменить
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmingCancel(null)}>
                      Нет
                    </Button>
                  </>
                ) : (
                  <>
                    {appointment.canReschedule ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setRescheduling(appointment)}
                      >
                        Перенести
                      </Button>
                    ) : null}
                    {appointment.canCancel ? (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setConfirmingCancel(appointment.id)}
                      >
                        Отменить
                      </Button>
                    ) : null}
                  </>
                )
              ) : appointment.status === 'BOOKED' ? (
                <span className="text-[13px] text-ink-muted">
                  Изменить запись самостоятельно можно не позже чем за {cutoffHours} ч до начала.
                  Свяжитесь с салоном.
                </span>
              ) : null
            }
          />
        ))}

        {user?.role === 'USER' ? (
          <Card className="space-y-3">
            <div>
              <p className="text-[15px] font-semibold">Вы мастер салона?</p>
              <p className="text-[13px] text-ink-muted">
                Введите код привязки, который выдал администратор — откроется раздел с вашими
                записями.
              </p>
            </div>
            <TextField
              value={code}
              onChange={(value) => setCode(value.toUpperCase().slice(0, 8))}
              placeholder="Например, K7M2QP"
            />
            {linkMaster.isError ? (
              <ErrorBanner
                message={
                  linkMaster.error instanceof Error ? linkMaster.error.message : 'Код не подошёл'
                }
              />
            ) : null}
            <Button
              variant="secondary"
              fullWidth
              disabled={code.trim().length < 4}
              loading={linkMaster.isPending}
              onClick={() => linkMaster.mutate(code.trim())}
            >
              Привязать аккаунт
            </Button>
          </Card>
        ) : null}

        <div className="pt-3">
          <SalonContacts />
        </div>
      </div>

      {rescheduling ? (
        <DateTimeSheet
          open
          serviceIds={rescheduling.services.map((service) => service.serviceId)}
          masterId={rescheduling.master.id}
          timezone={timezone}
          excludeAppointmentId={rescheduling.id}
          onConfirm={(slot) => {
            reschedule.mutate(
              {
                id: rescheduling.id,
                startAt: slot.startAtIso,
                masterId: slot.masterId,
              },
              {
                onSuccess: () => setRescheduling(null),
                onError: () => hapticNotify('error'),
              },
            )
          }}
          onClose={() => setRescheduling(null)}
        />
      ) : null}
    </>
  )
}

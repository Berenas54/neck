import { useState } from 'react'
import type { AppointmentDto } from '../../../lib/api-types'
import { useChangeAppointmentStatus } from '../../shared/api/queries'
import { hapticNotify } from '../../shared/lib/telegram'
import { Button } from '../../shared/ui/Button'

type AppointmentActionsProps = {
  appointment: AppointmentDto
  onEdit: () => void
}

/** Кнопки закрытия и отмены записи для мастера и администратора. */
export function AppointmentActions({ appointment, onEdit }: AppointmentActionsProps) {
  const changeStatus = useChangeAppointmentStatus()
  const [confirmingCancel, setConfirmingCancel] = useState(false)

  const setStatus = (status: 'COMPLETED' | 'NO_SHOW' | 'CANCELLED' | 'BOOKED') =>
    changeStatus.mutate(
      { id: appointment.id, status },
      {
        onSuccess: () => setConfirmingCancel(false),
        onError: () => hapticNotify('error'),
      },
    )

  if (confirmingCancel) {
    return (
      <>
        <span className="w-full text-[14px] text-ink-muted">Отменить запись клиента?</span>
        <Button
          size="sm"
          variant="danger"
          loading={changeStatus.isPending}
          onClick={() => setStatus('CANCELLED')}
        >
          Да, отменить
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setConfirmingCancel(false)}>
          Нет
        </Button>
      </>
    )
  }

  if (appointment.status !== 'BOOKED') {
    return (
      <Button
        size="sm"
        variant="secondary"
        loading={changeStatus.isPending}
        onClick={() => setStatus('BOOKED')}
      >
        Вернуть в активные
      </Button>
    )
  }

  return (
    <>
      <Button size="sm" loading={changeStatus.isPending} onClick={() => setStatus('COMPLETED')}>
        Закрыть запись
      </Button>
      <Button size="sm" variant="secondary" onClick={onEdit}>
        Изменить
      </Button>
      <Button
        size="sm"
        variant="secondary"
        loading={changeStatus.isPending}
        onClick={() => setStatus('NO_SHOW')}
      >
        Не пришёл
      </Button>
      <Button size="sm" variant="danger" onClick={() => setConfirmingCancel(true)}>
        Отменить
      </Button>
    </>
  )
}

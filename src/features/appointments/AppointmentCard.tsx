import clsx from 'clsx'
import type { ReactNode } from 'react'
import type { AppointmentDto } from '../../../lib/api-types'
import {
  formatAppointmentMoment,
  formatAppointmentRange,
  formatDurationShort,
  formatMoney,
} from '../../../lib/format'
import { Avatar } from '../../shared/ui/Avatar'
import { Card } from '../../shared/ui/layout'

const STATUS_LABELS: Record<AppointmentDto['status'], string> = {
  BOOKED: 'Записано',
  COMPLETED: 'Выполнено',
  CANCELLED: 'Отменено',
  NO_SHOW: 'Не пришёл',
}

const STATUS_CLASSES: Record<AppointmentDto['status'], string> = {
  BOOKED: 'bg-accent-soft text-accent',
  COMPLETED: 'bg-success/10 text-success',
  CANCELLED: 'bg-danger/10 text-danger',
  NO_SHOW: 'bg-chip text-ink-muted',
}

type AppointmentCardProps = {
  appointment: AppointmentDto
  timezone: string
  currency: string
  /** Показывать имя и телефон клиента (для мастера и админа). */
  showClient?: boolean
  /** Компактный режим для списка на день: время вместо полной даты. */
  compact?: boolean
  actions?: ReactNode
}

export function AppointmentCard({
  appointment,
  timezone,
  currency,
  showClient,
  compact,
  actions,
}: AppointmentCardProps) {
  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold leading-snug">
            {compact
              ? formatAppointmentRange(appointment.startAt, appointment.endAt, timezone)
              : formatAppointmentMoment(appointment.startAt, timezone)}
          </p>
          {appointment.categoryTitle ? (
            <p className="text-[13px] text-ink-muted">{appointment.categoryTitle}</p>
          ) : null}
        </div>
        <span
          className={clsx(
            'shrink-0 rounded-pill px-2.5 py-1 text-[12px] font-medium',
            STATUS_CLASSES[appointment.status],
          )}
        >
          {STATUS_LABELS[appointment.status]}
        </span>
      </div>

      <div className="flex items-center gap-2.5">
        <Avatar name={appointment.master.name} url={appointment.master.avatarUrl} />
        <div className="min-w-0">
          <p className="text-[15px] leading-snug">{appointment.master.name}</p>
          <p className="text-[13px] text-ink-muted">{appointment.master.specialization}</p>
        </div>
      </div>

      <ul className="space-y-1">
        {appointment.services.map((service) => (
          <li key={service.id} className="flex gap-2 text-[14px]">
            <span className="min-w-0 flex-1">{service.title}</span>
            <span className="whitespace-nowrap text-ink-muted">
              {formatMoney(service.priceKopecks, currency)}
            </span>
          </li>
        ))}
      </ul>

      {showClient && appointment.client ? (
        <div className="rounded-pill bg-bg px-3 py-2 text-[14px]">
          <span className="font-medium">{appointment.client.name}</span>
          <a href={`tel:${appointment.client.phone}`} className="ml-2 text-accent">
            {appointment.client.phone}
          </a>
        </div>
      ) : null}

      {appointment.comment ? (
        <p className="text-[13px] text-ink-muted">Комментарий: {appointment.comment}</p>
      ) : null}

      <div className="flex items-center justify-between border-t border-line pt-3">
        <span className="text-[16px] font-semibold">
          {formatMoney(appointment.totalPriceKopecks, currency)}
        </span>
        <span className="text-[14px] text-ink-muted">
          {formatDurationShort(appointment.totalDurationMin)}
        </span>
      </div>

      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </Card>
  )
}

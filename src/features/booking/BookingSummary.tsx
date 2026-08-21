import type { MasterDto, ServiceDto } from '../../../lib/api-types'
import { formatDuration, formatMoney } from '../../../lib/format'
import { Avatar } from '../../shared/ui/Avatar'
import { ChevronRightIcon, InfoIcon } from '../../shared/ui/icons'

type MasterCardProps = {
  master: MasterDto | null
  onClick?: () => void
}

/** Карточка выбора специалиста: «Любой специалист» либо конкретный мастер. */
export function MasterCard({ master, onClick }: MasterCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
    >
      {master ? (
        <Avatar name={master.name} url={master.avatarUrl} />
      ) : (
        <Avatar group />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] leading-snug">{master ? master.name : 'Любой специалист'}</span>
        {master ? (
          <span className="block text-[13px] text-ink-muted">{master.specialization}</span>
        ) : null}
      </span>
      {onClick ? <ChevronRightIcon className="h-5 w-5 shrink-0 text-ink-soft" /> : null}
    </button>
  )
}

type ServiceLineProps = {
  service: ServiceDto
  priceKopecks: number
  durationMin: number | null
  currency: string
  onInfo: () => void
}

/** Строка услуги в сводке: название, длительность, цена и иконка «i». */
export function ServiceLine({
  service,
  priceKopecks,
  durationMin,
  currency,
  onInfo,
}: ServiceLineProps) {
  return (
    <div className="flex items-start gap-3 border-t border-line px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="text-[16px] leading-snug">{service.title}</p>
        {durationMin !== null ? (
          <p className="mt-0.5 text-[13px] text-ink-muted">{formatDuration(durationMin)}</p>
        ) : null}
      </div>
      <span className="whitespace-nowrap text-[16px] font-medium">
        {formatMoney(priceKopecks, currency)}
      </span>
      <button
        type="button"
        aria-label={`Об услуге ${service.title}`}
        onClick={onInfo}
        className="shrink-0 text-ink-soft"
      >
        <InfoIcon className="h-5 w-5" />
      </button>
    </div>
  )
}

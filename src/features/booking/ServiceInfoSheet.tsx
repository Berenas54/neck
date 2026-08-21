import type { ServiceDto } from '../../../lib/api-types'
import { formatDuration, formatMoney } from '../../../lib/format'
import { BottomSheet } from '../../shared/ui/BottomSheet'

type ServiceInfoSheetProps = {
  service: ServiceDto | null
  currency: string
  onClose: () => void
}

/** Шторка по иконке «i»: состав услуги, длительность и цена. */
export function ServiceInfoSheet({ service, currency, onClose }: ServiceInfoSheetProps) {
  return (
    <BottomSheet open={Boolean(service)} title="Об услуге" onClose={onClose}>
      {service ? (
        <div className="pb-4">
          <p className="text-[18px] font-semibold leading-snug">{service.title}</p>
          <p className="mt-1 text-[14px] text-ink-muted">
            {formatDuration(service.durationMin)} · {formatMoney(service.priceKopecks, currency)}
          </p>

          {service.description ? (
            <p className="mt-4 text-[15px] leading-relaxed">{service.description}</p>
          ) : null}

          {service.components.length > 0 ? (
            <div className="mt-4">
              <p className="text-[13px] font-medium uppercase tracking-wide text-ink-muted">
                Что входит
              </p>
              <ul className="mt-2 space-y-1.5">
                {service.components.map((component) => (
                  <li key={component} className="flex gap-2 text-[15px]">
                    <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink-soft" />
                    {component}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </BottomSheet>
  )
}

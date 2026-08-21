import { formatMoney } from '../../../lib/format'
import { useMastersForServices } from '../../shared/api/queries'
import { Avatar } from '../../shared/ui/Avatar'
import { BottomSheet } from '../../shared/ui/BottomSheet'
import { EmptyState, Loader } from '../../shared/ui/layout'

type MasterSheetProps = {
  open: boolean
  serviceIds: string[]
  currency: string
  onSelect: (masterId: string | null) => void
  onClose: () => void
}

/** Шторка «Выбрать специалиста»: первый пункт — «Любой специалист». */
export function MasterSheet({
  open,
  serviceIds,
  currency,
  onSelect,
  onClose,
}: MasterSheetProps) {
  const masters = useMastersForServices(serviceIds, open)

  return (
    <BottomSheet open={open} title="Выбрать специалиста" onClose={onClose}>
      {masters.isPending ? <Loader label="Ищем мастеров…" /> : null}

      {masters.data ? (
        masters.data.masters.length === 0 ? (
          <EmptyState
            title="Нет доступных мастеров"
            description="Похоже, выбранные услуги пока никто не выполняет. Выберите другие услуги."
          />
        ) : (
          <div className="pb-2">
            <button
              type="button"
              onClick={() => onSelect(null)}
              className="flex w-full items-center gap-3 border-b border-line py-3.5 text-left"
            >
              <Avatar group />
              <span className="flex-1 text-[16px]">Любой специалист</span>
            </button>

            {masters.data.masters.map((master) => (
              <button
                key={master.id}
                type="button"
                onClick={() => onSelect(master.id)}
                className="flex w-full items-center gap-3 border-b border-line py-3.5 text-left last:border-b-0"
              >
                <Avatar name={master.name} url={master.avatarUrl} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] leading-snug">{master.name}</span>
                  <span className="block text-[13px] text-ink-muted">{master.specialization}</span>
                  <span className="mt-1 block text-[15px] font-semibold">
                    {formatMoney(master.priceKopecks, currency)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )
      ) : null}
    </BottomSheet>
  )
}

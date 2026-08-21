import { useMemo, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import type { ServiceDto } from '../../../lib/api-types'
import { formatDateTimeLong, formatDurationShort, formatMoney } from '../../../lib/format'
import { useCatalog, useCreateAppointments, useMastersForServices, useSession } from '../../shared/api/queries'
import { hapticNotify } from '../../shared/lib/telegram'
import { Button } from '../../shared/ui/Button'
import { ChevronRightIcon } from '../../shared/ui/icons'
import { BackLink, Card, ErrorBanner, Loader, StickyBar } from '../../shared/ui/layout'
import { MasterCard, ServiceLine } from './BookingSummary'
import { ServiceInfoSheet } from './ServiceInfoSheet'
import { buildGroups, useBookingStore, type BookingGroup } from './store'

type GroupBlockProps = {
  group: BookingGroup
  index: number
  showCategory: boolean
  currency: string
  onEditTime: () => void
  onInfo: (service: ServiceDto) => void
}

function GroupBlock({
  group,
  showCategory,
  currency,
  onEditTime,
  onInfo,
}: GroupBlockProps) {
  const serviceIds = group.services.map((service) => service.id)
  const masters = useMastersForServices(serviceIds)
  const slot = group.placement.slot

  const assignedMaster =
    masters.data?.masters.find((master) => master.id === slot?.masterId) ?? null
  const offerByService = new Map(
    (assignedMaster?.offers ?? []).map((offer) => [offer.serviceId, offer]),
  )

  return (
    <div className="px-4 pb-3">
      {showCategory ? (
        <p className="pb-2 text-[13px] font-medium uppercase tracking-wide text-ink-muted">
          {group.categoryTitle}
        </p>
      ) : null}

      <Card padded={false}>
        <MasterCard master={assignedMaster} />
        {group.services.map((service) => {
          const offer = offerByService.get(service.id)
          return (
            <ServiceLine
              key={service.id}
              service={service}
              currency={currency}
              priceKopecks={offer?.priceKopecks ?? service.priceKopecks}
              durationMin={offer?.durationMin ?? service.durationMin}
              onInfo={() => onInfo(service)}
            />
          )
        })}

        {slot ? (
          <button
            type="button"
            onClick={onEditTime}
            className="flex w-full items-center gap-3 border-t border-line px-4 py-3.5 text-left"
          >
            <span className="flex-1 text-[16px]">
              {formatDateTimeLong(slot.dateKey, slot.startMinute)}
            </span>
            <ChevronRightIcon className="h-5 w-5 shrink-0 text-ink-soft" />
          </button>
        ) : null}
      </Card>
    </div>
  )
}

export function ConfirmStep() {
  const navigate = useNavigate()
  const catalog = useCatalog()
  const session = useSession()
  const currency = session.data?.settings.currency ?? 'BYN'

  const selected = useBookingStore((state) => state.selected)
  const placements = useBookingStore((state) => state.placements)
  const reset = useBookingStore((state) => state.reset)

  const create = useCreateAppointments()
  const [infoService, setInfoService] = useState<ServiceDto | null>(null)

  const groups = useMemo(
    () => buildGroups(catalog.data, selected, placements),
    [catalog.data, selected, placements],
  )

  if (catalog.isPending) return <Loader label="Загружаем данные…" />
  if (groups.length === 0) return <Navigate to="/booking" replace />

  // Если по какой-то категории время ещё не выбрано — возвращаемся к её шагу.
  const incompleteIndex = groups.findIndex((group) => !group.placement.slot)
  if (incompleteIndex >= 0) return <Navigate to={`/booking/group/${incompleteIndex}`} replace />

  const totalPrice = groups.reduce(
    (sum, group) => sum + (group.placement.slot?.priceKopecks ?? 0),
    0,
  )
  const totalDuration = groups.reduce(
    (sum, group) => sum + (group.placement.slot?.durationMin ?? 0),
    0,
  )

  const submit = () => {
    create.mutate(
      {
        groups: groups.map((group) => ({
          categoryId: group.categoryId,
          serviceIds: group.services.map((service) => service.id),
          masterId: group.placement.slot?.masterId ?? null,
          startAt: group.placement.slot?.startAtIso ?? '',
        })),
      },
      {
        onSuccess: () => {
          reset()
          navigate('/booking/success', { replace: true })
        },
        onError: () => hapticNotify('error'),
      },
    )
  }

  return (
    <>
      <div className="pb-3">
        <BackLink onClick={() => navigate(`/booking/group/${groups.length - 1}`)} />

        {groups.length > 1 ? (
          <h1 className="px-4 pb-3 text-[22px] font-bold leading-tight">Проверьте запись</h1>
        ) : null}

        {groups.map((group, index) => (
          <GroupBlock
            key={group.categoryId}
            group={group}
            index={index}
            showCategory={groups.length > 1}
            currency={currency}
            onEditTime={() => navigate(`/booking/group/${index}`)}
            onInfo={setInfoService}
          />
        ))}

        {create.isError ? (
          <div className="px-4">
            <ErrorBanner
              message={
                create.error instanceof Error
                  ? create.error.message
                  : 'Не удалось создать запись. Попробуйте ещё раз.'
              }
            />
          </div>
        ) : null}
      </div>

      <StickyBar>
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[16px] font-semibold">{formatMoney(totalPrice, currency)}</span>
          <span className="text-[14px] text-ink-muted">{formatDurationShort(totalDuration)}</span>
        </div>
        <Button fullWidth loading={create.isPending} onClick={submit}>
          Все верно
        </Button>
      </StickyBar>

      <ServiceInfoSheet
        service={infoService}
        currency={currency}
        onClose={() => setInfoService(null)}
      />
    </>
  )
}

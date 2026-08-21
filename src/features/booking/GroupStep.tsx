import { useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import type { ServiceDto } from '../../../lib/api-types'
import { formatDurationShort, formatMoney } from '../../../lib/format'
import { useCatalog, useMastersForServices, useSession } from '../../shared/api/queries'
import { Button } from '../../shared/ui/Button'
import { BackLink, Card, Loader, StickyBar } from '../../shared/ui/layout'
import { DateTimeSheet } from './DateTimeSheet'
import { MasterCard, ServiceLine } from './BookingSummary'
import { MasterSheet } from './MasterSheet'
import { ServiceInfoSheet } from './ServiceInfoSheet'
import { buildGroups, useBookingStore } from './store'

/**
 * Шаг записи для одной категории: выбор мастера и времени.
 * Категорий может быть несколько — тогда шаги идут последовательно.
 */
export function GroupStep() {
  const params = useParams<{ index: string }>()
  const index = Number(params.index ?? 0)
  const navigate = useNavigate()

  const catalog = useCatalog()
  const session = useSession()
  const currency = session.data?.settings.currency ?? 'BYN'
  const timezone = session.data?.settings.timezone ?? 'Europe/Minsk'

  const selected = useBookingStore((state) => state.selected)
  const placements = useBookingStore((state) => state.placements)
  const setMaster = useBookingStore((state) => state.setMaster)
  const setSlot = useBookingStore((state) => state.setSlot)

  const [masterSheetOpen, setMasterSheetOpen] = useState(false)
  const [timeSheetOpen, setTimeSheetOpen] = useState(false)
  const [infoService, setInfoService] = useState<ServiceDto | null>(null)

  const groups = useMemo(
    () => buildGroups(catalog.data, selected, placements),
    [catalog.data, selected, placements],
  )
  const group = groups[index]
  const serviceIds = group?.services.map((service) => service.id) ?? []

  const masters = useMastersForServices(serviceIds, serviceIds.length > 0)

  if (catalog.isPending) return <Loader label="Загружаем данные…" />
  if (groups.length === 0) return <Navigate to="/booking" replace />
  if (!group) return <Navigate to="/booking" replace />

  const chosenMasterId = group.placement.masterId
  const chosenMaster = masters.data?.masters.find((master) => master.id === chosenMasterId) ?? null

  const offerByService = new Map(
    (chosenMaster?.offers ?? []).map((offer) => [offer.serviceId, offer]),
  )

  const totalPrice = chosenMaster
    ? chosenMaster.priceKopecks
    : masters.data?.anyMaster?.priceKopecks ?? group.basePriceKopecks
  const totalDuration = chosenMaster ? chosenMaster.durationMin : null

  const isLastGroup = index === groups.length - 1

  const handleSlot = (slot: Parameters<typeof setSlot>[1]) => {
    setSlot(group.categoryId, slot)
    setTimeSheetOpen(false)
    if (isLastGroup) navigate('/booking/confirm')
    else navigate(`/booking/group/${index + 1}`)
  }

  return (
    <>
      <div className="pb-3">
        <BackLink
          onClick={() => (index === 0 ? navigate('/booking') : navigate(`/booking/group/${index - 1}`))}
        />

        {groups.length > 1 ? (
          <p className="px-4 pb-2 text-[13px] text-ink-muted">
            {group.categoryTitle} — шаг {index + 1} из {groups.length}
          </p>
        ) : null}

        <div className="px-4">
          <Card padded={false}>
            <MasterCard master={chosenMaster} onClick={() => setMasterSheetOpen(true)} />
            {group.services.map((service) => {
              const offer = offerByService.get(service.id)
              return (
                <ServiceLine
                  key={service.id}
                  service={service}
                  currency={currency}
                  priceKopecks={offer?.priceKopecks ?? service.priceKopecks}
                  durationMin={chosenMaster ? offer?.durationMin ?? service.durationMin : null}
                  onInfo={() => setInfoService(service)}
                />
              )
            })}
          </Card>
        </div>
      </div>

      <StickyBar>
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[16px] font-semibold">{formatMoney(totalPrice, currency)}</span>
          {totalDuration !== null ? (
            <span className="text-[14px] text-ink-muted">{formatDurationShort(totalDuration)}</span>
          ) : null}
        </div>
        <Button fullWidth onClick={() => setTimeSheetOpen(true)}>
          Выбрать дату и время
        </Button>
      </StickyBar>

      <MasterSheet
        open={masterSheetOpen}
        serviceIds={serviceIds}
        currency={currency}
        onSelect={(masterId) => {
          setMaster(group.categoryId, masterId)
          setMasterSheetOpen(false)
        }}
        onClose={() => setMasterSheetOpen(false)}
      />

      <DateTimeSheet
        open={timeSheetOpen}
        serviceIds={serviceIds}
        masterId={chosenMasterId}
        timezone={timezone}
        initialDateKey={group.placement.slot?.dateKey ?? null}
        onConfirm={handleSlot}
        onClose={() => setTimeSheetOpen(false)}
      />

      <ServiceInfoSheet
        service={infoService}
        currency={currency}
        onClose={() => setInfoService(null)}
      />
    </>
  )
}

import { useMemo, useState } from 'react'
import type { AppointmentDto } from '../../../lib/api-types'
import { formatDuration, formatMoney, isValidPhone } from '../../../lib/format'
import { salonMomentToUtc, salonTodayKey, toSalonMoment } from '../../../lib/time'
import {
  useCatalog,
  useCreateStaffAppointment,
  useSearchClients,
  useUpdateAppointment,
} from '../../shared/api/queries'
import { hapticNotify } from '../../shared/lib/telegram'
import { BottomSheet } from '../../shared/ui/BottomSheet'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Chip, ChipRow } from '../../shared/ui/Chip'
import { TextField, TimeField } from '../../shared/ui/SearchInput'
import { ErrorBanner, Loader } from '../../shared/ui/layout'

type StaffAppointmentSheetProps = {
  open: boolean
  /** Создание новой записи или правка существующей. */
  mode: 'create' | 'edit'
  appointment?: AppointmentDto | null
  isAdmin: boolean
  /** Мастер по умолчанию: для мастера — он сам. */
  defaultMasterId?: string | null
  timezone: string
  currency: string
  onClose: () => void
}

/**
 * Сотрудники ставят время вручную, поэтому здесь обычные поля даты и времени,
 * а не сетка свободных окон. Сервер проверит только пересечения.
 */
export function StaffAppointmentSheet({
  open,
  mode,
  appointment,
  isAdmin,
  defaultMasterId,
  timezone,
  currency,
  onClose,
}: StaffAppointmentSheetProps) {
  const catalog = useCatalog()
  const createAppointment = useCreateStaffAppointment()
  const updateAppointment = useUpdateAppointment()

  const initialMoment = appointment
    ? toSalonMoment(new Date(appointment.startAt), timezone)
    : null

  const [categoryId, setCategoryId] = useState<string | null>(appointment?.categoryId ?? null)
  const [serviceIds, setServiceIds] = useState<string[]>(
    appointment?.services.map((service) => service.serviceId) ?? [],
  )
  const [masterId, setMasterId] = useState<string | null>(
    appointment?.master.id ?? defaultMasterId ?? null,
  )
  const [dateKey, setDateKey] = useState(initialMoment?.dateKey ?? salonTodayKey(timezone))
  const [minute, setMinute] = useState(initialMoment?.minute ?? 10 * 60)
  const [comment, setComment] = useState(appointment?.comment ?? '')

  const [clientMode, setClientMode] = useState<'existing' | 'new'>('existing')
  const [clientQuery, setClientQuery] = useState('')
  const [clientId, setClientId] = useState<string | null>(null)
  const [newClientName, setNewClientName] = useState('')
  const [newClientPhone, setNewClientPhone] = useState('+375')

  const clients = useSearchClients(clientQuery, open && mode === 'create' && clientMode === 'existing')

  const categories = catalog.data?.categories ?? []
  const activeCategory = categoryId ?? categories[0]?.id ?? null

  const masters = catalog.data?.masters ?? []
  const masterServices = catalog.data?.masterServices ?? {}

  const availableServices = useMemo(() => {
    const all = catalog.data?.services ?? []
    return all.filter((service) => service.categoryId === activeCategory)
  }, [catalog.data, activeCategory])

  // Мастера, которые выполняют все выбранные услуги.
  const eligibleMasters = useMemo(() => {
    if (serviceIds.length === 0) return masters
    return masters.filter((master) =>
      serviceIds.every((serviceId) => (masterServices[master.id] ?? []).includes(serviceId)),
    )
  }, [masters, masterServices, serviceIds])

  const selectedServices = (catalog.data?.services ?? []).filter((service) =>
    serviceIds.includes(service.id),
  )
  const totalDuration = selectedServices.reduce((sum, service) => sum + service.durationMin, 0)
  const totalPrice = selectedServices.reduce((sum, service) => sum + service.priceKopecks, 0)

  const clientReady =
    mode === 'edit' ||
    (clientMode === 'existing'
      ? Boolean(clientId)
      : newClientName.trim().length >= 2 && isValidPhone(newClientPhone))

  const canSubmit = serviceIds.length > 0 && Boolean(masterId) && clientReady

  const pending = createAppointment.isPending || updateAppointment.isPending
  const error = createAppointment.error ?? updateAppointment.error

  const submit = () => {
    if (!canSubmit || !masterId) {
      hapticNotify('warning')
      return
    }
    const startAt = salonMomentToUtc(dateKey, minute, timezone).toISOString()

    if (mode === 'edit' && appointment) {
      updateAppointment.mutate(
        {
          id: appointment.id,
          masterId,
          serviceIds,
          startAt,
          comment: comment.trim() ? comment.trim() : null,
        },
        { onSuccess: onClose, onError: () => hapticNotify('error') },
      )
      return
    }

    createAppointment.mutate(
      {
        masterId,
        serviceIds,
        startAt,
        comment: comment.trim() || undefined,
        ...(clientMode === 'existing'
          ? { clientId: clientId ?? undefined }
          : { client: { name: newClientName.trim(), phone: newClientPhone } }),
      },
      { onSuccess: onClose, onError: () => hapticNotify('error') },
    )
  }

  return (
    <BottomSheet
      open={open}
      title={mode === 'create' ? 'Новая запись' : 'Изменить запись'}
      onClose={onClose}
      footer={
        <Button fullWidth disabled={!canSubmit} loading={pending} onClick={submit}>
          {mode === 'create' ? 'Создать запись' : 'Сохранить'}
        </Button>
      }
    >
      {catalog.isPending ? <Loader /> : null}

      <div className="space-y-5 pb-3">
        {mode === 'create' ? (
          <section className="space-y-3">
            <p className="text-[13px] font-medium uppercase tracking-wide text-ink-muted">Клиент</p>
            <div className="flex gap-2">
              <Chip active={clientMode === 'existing'} onClick={() => setClientMode('existing')}>
                Из базы
              </Chip>
              <Chip active={clientMode === 'new'} onClick={() => setClientMode('new')}>
                Новый
              </Chip>
            </div>

            {clientMode === 'existing' ? (
              <>
                <TextField
                  value={clientQuery}
                  onChange={setClientQuery}
                  placeholder="Имя или телефон"
                />
                <div className="max-h-48 overflow-y-auto rounded-card bg-bg">
                  {(clients.data?.clients ?? []).map((client) => (
                    <button
                      key={client.id}
                      type="button"
                      onClick={() => setClientId(client.id)}
                      className={
                        client.id === clientId
                          ? 'flex w-full items-center justify-between px-3 py-2.5 text-left text-[15px] font-medium text-accent'
                          : 'flex w-full items-center justify-between px-3 py-2.5 text-left text-[15px]'
                      }
                    >
                      <span>{client.name}</span>
                      <span className="text-[13px] text-ink-muted">{client.phone}</span>
                    </button>
                  ))}
                  {clients.isSuccess && (clients.data?.clients.length ?? 0) === 0 ? (
                    <p className="px-3 py-3 text-[14px] text-ink-muted">
                      Никого не нашли. Создайте нового клиента.
                    </p>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <TextField label="Имя" value={newClientName} onChange={setNewClientName} />
                <TextField
                  label="Телефон"
                  value={newClientPhone}
                  onChange={(value) => setNewClientPhone(value.replace(/[^\d+]/g, ''))}
                  type="tel"
                  inputMode="tel"
                />
              </div>
            )}
          </section>
        ) : null}

        <section className="space-y-3">
          <p className="text-[13px] font-medium uppercase tracking-wide text-ink-muted">Услуги</p>
          <ChipRow>
            {categories.map((category) => (
              <Chip
                key={category.id}
                active={category.id === activeCategory}
                onClick={() => {
                  setCategoryId(category.id)
                  setServiceIds([])
                }}
              >
                {category.title}
              </Chip>
            ))}
          </ChipRow>

          <div className="rounded-card bg-bg">
            {availableServices.map((service) => (
              <label
                key={service.id}
                className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0"
              >
                <Checkbox
                  checked={serviceIds.includes(service.id)}
                  onChange={(checked) =>
                    setServiceIds((current) =>
                      checked
                        ? [...current, service.id]
                        : current.filter((id) => id !== service.id),
                    )
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug">{service.title}</span>
                  <span className="block text-[13px] text-ink-muted">
                    {formatDuration(service.durationMin)} ·{' '}
                    {formatMoney(service.priceKopecks, currency)}
                  </span>
                </span>
              </label>
            ))}
            {availableServices.length === 0 ? (
              <p className="px-3 py-3 text-[14px] text-ink-muted">
                В этой категории пока нет услуг.
              </p>
            ) : null}
          </div>

          {serviceIds.length > 0 ? (
            <p className="text-[14px] text-ink-muted">
              Итого: {formatDuration(totalDuration)} · {formatMoney(totalPrice, currency)}
            </p>
          ) : null}
        </section>

        <section className="space-y-3">
          <p className="text-[13px] font-medium uppercase tracking-wide text-ink-muted">Мастер</p>
          {isAdmin ? (
            <div className="flex flex-wrap gap-2">
              {eligibleMasters.map((master) => (
                <Chip
                  key={master.id}
                  active={master.id === masterId}
                  onClick={() => setMasterId(master.id)}
                >
                  {master.name}
                </Chip>
              ))}
              {eligibleMasters.length === 0 ? (
                <p className="text-[14px] text-ink-muted">
                  Нет мастеров, выполняющих все выбранные услуги.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-[15px]">
              {masters.find((master) => master.id === masterId)?.name ?? 'Вы'}
            </p>
          )}
        </section>

        <section className="space-y-3">
          <p className="text-[13px] font-medium uppercase tracking-wide text-ink-muted">
            Дата и время
          </p>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateKey}
              onChange={(event) => setDateKey(event.target.value)}
              className="h-10 flex-1 rounded-pill bg-chip px-3 text-[15px] outline-none"
            />
            <TimeField value={minute} onChange={setMinute} />
          </div>
        </section>

        <section className="space-y-2">
          <TextField
            label="Комментарий"
            value={comment}
            onChange={setComment}
            placeholder="Необязательно"
            maxLength={300}
          />
        </section>

        {error ? (
          <ErrorBanner
            message={error instanceof Error ? error.message : 'Не удалось сохранить запись'}
          />
        ) : null}
      </div>
    </BottomSheet>
  )
}

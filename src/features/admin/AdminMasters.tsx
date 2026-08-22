import { useState } from 'react'
import type { MasterAdminDto } from '../../../lib/api-types'
import { formatDuration, formatMoney } from '../../../lib/format'
import {
  useAdminMasters,
  useCatalog,
  useDeleteMaster,
  useMasterLinkCode,
  useSaveMaster,
  useSession,
  useUnlinkMaster,
} from '../../shared/api/queries'
import { hapticNotify } from '../../shared/lib/telegram'
import { Avatar } from '../../shared/ui/Avatar'
import { BottomSheet } from '../../shared/ui/BottomSheet'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Chip, ChipRow } from '../../shared/ui/Chip'
import { TextField } from '../../shared/ui/SearchInput'
import { Card, EmptyState, ErrorBanner, Loader } from '../../shared/ui/layout'

type Draft = {
  id?: string
  name: string
  specialization: string
  avatarUrl: string
  description: string
  isActive: boolean
  serviceIds: string[]
  overrides: Record<string, { price: string; duration: string }>
}

function emptyDraft(): Draft {
  return {
    name: '',
    specialization: '',
    avatarUrl: '',
    description: '',
    isActive: true,
    serviceIds: [],
    overrides: {},
  }
}

function toDraft(master: MasterAdminDto): Draft {
  return {
    id: master.id,
    name: master.name,
    specialization: master.specialization,
    avatarUrl: master.avatarUrl ?? '',
    description: master.description ?? '',
    isActive: master.isActive,
    serviceIds: master.serviceIds,
    overrides: Object.fromEntries(
      Object.entries(master.overrides).map(([serviceId, value]) => [
        serviceId,
        {
          price: value.priceKopecks !== null ? String(value.priceKopecks / 100) : '',
          duration: value.durationMin !== null ? String(value.durationMin) : '',
        },
      ]),
    ),
  }
}

export function AdminMasters() {
  const session = useSession()
  const currency = session.data?.settings.currency ?? 'BYN'
  const masters = useAdminMasters()
  const catalog = useCatalog()
  const saveMaster = useSaveMaster()
  const deleteMaster = useDeleteMaster()
  const linkCode = useMasterLinkCode()
  const unlink = useUnlinkMaster()

  const [draft, setDraft] = useState<Draft | null>(null)
  const [activeCategory, setActiveCategory] = useState<string | null>(null)
  const [issuedCode, setIssuedCode] = useState<{ masterId: string; code: string } | null>(null)

  const categories = catalog.data?.categories ?? []
  const currentCategory = activeCategory ?? categories[0]?.id ?? null
  const categoryServices = (catalog.data?.services ?? []).filter(
    (service) => service.categoryId === currentCategory,
  )

  const submit = () => {
    if (!draft) return
    saveMaster.mutate(
      {
        id: draft.id,
        name: draft.name.trim(),
        specialization: draft.specialization.trim(),
        avatarUrl: draft.avatarUrl.trim() || null,
        description: draft.description.trim() || null,
        isActive: draft.isActive,
        services: draft.serviceIds.map((serviceId) => {
          const override = draft.overrides[serviceId]
          const price = override?.price ? Number(override.price) : NaN
          const duration = override?.duration ? Number(override.duration) : NaN
          return {
            serviceId,
            priceKopecks: Number.isFinite(price) ? Math.round(price * 100) : null,
            durationMin: Number.isFinite(duration) ? Math.round(duration) : null,
          }
        }),
      },
      {
        onSuccess: () => {
          hapticNotify('success')
          setDraft(null)
        },
        onError: () => hapticNotify('error'),
      },
    )
  }

  const confirmDelete = (masterId: string, name: string) => {
    if (
      !window.confirm(
        `Удалить мастера «${name}»? Его расписание и записи тоже будут удалены.`,
      )
    ) {
      return
    }
    deleteMaster.mutate(masterId, {
      onSuccess: () => {
        hapticNotify('success')
        if (draft?.id === masterId) setDraft(null)
      },
      onError: () => hapticNotify('error'),
    })
  }

  const openDraft = (next: Draft) => {
    saveMaster.reset()
    deleteMaster.reset()
    setDraft(next)
  }

  if (masters.isPending) return <Loader />

  return (
    <div className="space-y-3">
      <Button fullWidth variant="secondary" onClick={() => openDraft(emptyDraft())}>
        Добавить мастера
      </Button>

      {(masters.data?.masters ?? []).length === 0 ? (
        <EmptyState
          title="Мастеров пока нет"
          description="Добавьте первого мастера, чтобы открыть запись."
        />
      ) : null}

      {(masters.data?.masters ?? []).map((master) => (
        <Card key={master.id} className="space-y-3">
          <div className="flex items-center gap-3">
            <Avatar name={master.name} url={master.avatarUrl} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-semibold leading-snug">{master.name}</p>
              <p className="text-[13px] text-ink-muted">{master.specialization}</p>
              <p className="text-[12px] text-ink-soft">
                Услуг: {master.serviceIds.length}
                {master.isActive ? '' : ' · скрыт из записи'}
              </p>
            </div>
          </div>

          <div className="rounded-pill bg-bg px-3 py-2 text-[13px]">
            {master.linkedTelegramId ? (
              <span className="text-success">Telegram привязан</span>
            ) : issuedCode?.masterId === master.id ? (
              <span>
                Код для мастера: <span className="font-semibold">{issuedCode.code}</span> — действует
                24 часа. Мастер отправляет его боту или вводит в личном кабинете.
              </span>
            ) : master.linkCode ? (
              <span>
                Код выдан: <span className="font-semibold">{master.linkCode}</span>
              </span>
            ) : (
              <span className="text-ink-muted">Telegram не привязан</span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => openDraft(toDraft(master))}>
              Изменить
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={linkCode.isPending}
              onClick={() =>
                linkCode.mutate(master.id, {
                  onSuccess: (data) => setIssuedCode({ masterId: master.id, code: data.code }),
                })
              }
            >
              {master.linkedTelegramId ? 'Новый код' : 'Выдать код'}
            </Button>
            {master.linkedTelegramId ? (
              <Button
                size="sm"
                variant="danger"
                loading={unlink.isPending}
                onClick={() => unlink.mutate(master.id)}
              >
                Отвязать
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="danger"
              loading={deleteMaster.isPending && deleteMaster.variables === master.id}
              onClick={() => confirmDelete(master.id, master.name)}
            >
              Удалить
            </Button>
          </div>
        </Card>
      ))}

      {draft ? (
        <BottomSheet
          open
          title={draft.id ? 'Мастер' : 'Новый мастер'}
          onClose={() => setDraft(null)}
          footer={
            <div className="space-y-2">
              <Button
                fullWidth
                loading={saveMaster.isPending}
                disabled={draft.name.trim().length < 2 || draft.specialization.trim().length < 2}
                onClick={submit}
              >
                Сохранить
              </Button>
              {draft.id ? (
                <Button
                  fullWidth
                  variant="danger"
                  loading={deleteMaster.isPending}
                  onClick={() => confirmDelete(draft.id!, draft.name || 'мастера')}
                >
                  Удалить мастера
                </Button>
              ) : null}
            </div>
          }
        >
          <div className="space-y-4 pb-3">
            <TextField
              label="Имя"
              value={draft.name}
              onChange={(value) => setDraft({ ...draft, name: value })}
            />
            <TextField
              label="Специализация"
              value={draft.specialization}
              onChange={(value) => setDraft({ ...draft, specialization: value })}
              placeholder="Мастер маникюра/педикюра"
            />
            <TextField
              label="Ссылка на фото"
              value={draft.avatarUrl}
              onChange={(value) => setDraft({ ...draft, avatarUrl: value })}
              type="url"
              placeholder="https://…"
            />
            <TextField
              label="Описание"
              value={draft.description}
              onChange={(value) => setDraft({ ...draft, description: value })}
              placeholder="Опыт, специализация, особенности"
            />

            <label className="flex items-center gap-3">
              <Checkbox
                checked={draft.isActive}
                onChange={(checked) => setDraft({ ...draft, isActive: checked })}
              />
              <span className="text-[15px]">Показывать в записи</span>
            </label>

            <div className="space-y-2">
              <p className="text-[13px] font-medium uppercase tracking-wide text-ink-muted">
                Услуги мастера
              </p>
              <ChipRow>
                {categories.map((category) => (
                  <Chip
                    key={category.id}
                    active={category.id === currentCategory}
                    onClick={() => setActiveCategory(category.id)}
                  >
                    {category.title}
                  </Chip>
                ))}
              </ChipRow>

              <div className="rounded-card bg-bg">
                {categoryServices.map((service) => {
                  const checked = draft.serviceIds.includes(service.id)
                  const override = draft.overrides[service.id] ?? { price: '', duration: '' }
                  return (
                    <div key={service.id} className="border-b border-line px-3 py-2.5 last:border-b-0">
                      <label className="flex items-center gap-3">
                        <Checkbox
                          checked={checked}
                          onChange={(next) =>
                            setDraft({
                              ...draft,
                              serviceIds: next
                                ? [...draft.serviceIds, service.id]
                                : draft.serviceIds.filter((id) => id !== service.id),
                            })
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

                      {checked ? (
                        <div className="mt-2 flex gap-2 pl-9">
                          <input
                            inputMode="decimal"
                            value={override.price}
                            placeholder={`цена, ${currency}`}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                overrides: {
                                  ...draft.overrides,
                                  [service.id]: { ...override, price: event.target.value },
                                },
                              })
                            }
                            className="h-9 w-1/2 rounded-pill bg-card px-3 text-[14px] outline-none ring-1 ring-inset ring-line"
                          />
                          <input
                            inputMode="numeric"
                            value={override.duration}
                            placeholder="минут"
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                overrides: {
                                  ...draft.overrides,
                                  [service.id]: { ...override, duration: event.target.value },
                                },
                              })
                            }
                            className="h-9 w-1/2 rounded-pill bg-card px-3 text-[14px] outline-none ring-1 ring-inset ring-line"
                          />
                        </div>
                      ) : null}
                    </div>
                  )
                })}
                {categoryServices.length === 0 ? (
                  <p className="px-3 py-3 text-[14px] text-ink-muted">
                    В этой категории пока нет услуг.
                  </p>
                ) : null}
              </div>
              <p className="text-[12px] text-ink-soft">
                Поля цены и длительности можно оставить пустыми — тогда берутся
                значения из прайса в разделе «Услуги».
              </p>
            </div>

            {saveMaster.isError ? (
              <ErrorBanner
                message={
                  saveMaster.error instanceof Error
                    ? saveMaster.error.message
                    : 'Не удалось сохранить мастера'
                }
              />
            ) : null}
            {deleteMaster.isError ? (
              <ErrorBanner
                message={
                  deleteMaster.error instanceof Error
                    ? deleteMaster.error.message
                    : 'Не удалось удалить мастера'
                }
              />
            ) : null}
          </div>
        </BottomSheet>
      ) : null}
    </div>
  )
}

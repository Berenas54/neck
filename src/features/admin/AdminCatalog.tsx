import { useMemo, useState } from 'react'
import type { CategoryAdminDto, ServiceAdminDto } from '../../../lib/api-types'
import { formatDuration, formatMoney } from '../../../lib/format'
import {
  useAdminCatalog,
  useDeleteCategory,
  useDeleteService,
  useSaveCategory,
  useSaveService,
  useSession,
} from '../../shared/api/queries'
import { hapticNotify } from '../../shared/lib/telegram'
import { BottomSheet } from '../../shared/ui/BottomSheet'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Chip, ChipRow } from '../../shared/ui/Chip'
import { TextArea, TextField } from '../../shared/ui/SearchInput'
import { Card, EmptyState, ErrorBanner, Loader } from '../../shared/ui/layout'

type CategoryDraft = {
  id?: string
  title: string
  isActive: boolean
  sortOrder: string
}

type ServiceDraft = {
  id?: string
  categoryId: string
  title: string
  price: string
  duration: string
  description: string
  componentsText: string
  isActive: boolean
  sortOrder: string
}

function emptyCategory(): CategoryDraft {
  return { title: '', isActive: true, sortOrder: '' }
}

function toCategoryDraft(category: CategoryAdminDto): CategoryDraft {
  return {
    id: category.id,
    title: category.title,
    isActive: category.isActive,
    sortOrder: String(category.sortOrder),
  }
}

function emptyService(categoryId: string): ServiceDraft {
  return {
    categoryId,
    title: '',
    price: '',
    duration: '',
    description: '',
    componentsText: '',
    isActive: true,
    sortOrder: '',
  }
}

function toServiceDraft(service: ServiceAdminDto): ServiceDraft {
  return {
    id: service.id,
    categoryId: service.categoryId,
    title: service.title,
    price: String(service.priceKopecks / 100),
    duration: String(service.durationMin),
    description: service.description ?? '',
    componentsText: service.components.join('\n'),
    isActive: service.isActive,
    sortOrder: String(service.sortOrder),
  }
}

function parseLines(value: string): string[] {
  return value
    .split(/\n|;/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function parsePriceKopecks(value: string): number | null {
  const amount = Number(value.trim().replace(',', '.'))
  if (!Number.isFinite(amount) || amount < 0) return null
  return Math.round(amount * 100)
}

function parseDuration(value: string): number | null {
  const minutes = Math.round(Number(value.trim()))
  if (!Number.isFinite(minutes) || minutes < 5 || minutes > 600) return null
  return minutes
}

function parseSortOrder(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const order = Number(trimmed)
  if (!Number.isInteger(order) || order < 0 || order > 999) return undefined
  return order
}

function mutationError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export function AdminCatalog() {
  const session = useSession()
  const currency = session.data?.settings.currency ?? 'BYN'
  const catalog = useAdminCatalog()
  const saveCategory = useSaveCategory()
  const deleteCategory = useDeleteCategory()
  const saveService = useSaveService()
  const deleteService = useDeleteService()

  const [categoryDraft, setCategoryDraft] = useState<CategoryDraft | null>(null)
  const [serviceDraft, setServiceDraft] = useState<ServiceDraft | null>(null)
  const [activeCategory, setActiveCategory] = useState<string | null>(null)

  const categories = catalog.data?.categories ?? []
  const services = catalog.data?.services ?? []
  const currentCategory = activeCategory ?? categories[0]?.id ?? null
  const categoryServices = useMemo(
    () => services.filter((service) => service.categoryId === currentCategory),
    [services, currentCategory],
  )

  const openCategory = (draft: CategoryDraft) => {
    saveCategory.reset()
    deleteCategory.reset()
    setCategoryDraft(draft)
  }

  const openService = (draft: ServiceDraft) => {
    saveService.reset()
    deleteService.reset()
    setServiceDraft(draft)
  }

  const categoryValid = Boolean(categoryDraft && categoryDraft.title.trim().length >= 2)
  const servicePrice = serviceDraft ? parsePriceKopecks(serviceDraft.price) : null
  const serviceDuration = serviceDraft ? parseDuration(serviceDraft.duration) : null
  const serviceValid = Boolean(
    serviceDraft &&
      serviceDraft.categoryId &&
      serviceDraft.title.trim().length >= 2 &&
      servicePrice !== null &&
      serviceDuration !== null,
  )

  const submitCategory = () => {
    if (!categoryDraft || !categoryValid) return
    saveCategory.mutate(
      {
        id: categoryDraft.id,
        title: categoryDraft.title.trim(),
        isActive: categoryDraft.isActive,
        sortOrder: parseSortOrder(categoryDraft.sortOrder),
      },
      {
        onSuccess: () => {
          hapticNotify('success')
          setCategoryDraft(null)
        },
        onError: () => hapticNotify('error'),
      },
    )
  }

  const submitService = () => {
    if (!serviceDraft || servicePrice === null || serviceDuration === null) return
    saveService.mutate(
      {
        id: serviceDraft.id,
        categoryId: serviceDraft.categoryId,
        title: serviceDraft.title.trim(),
        durationMin: serviceDuration,
        priceKopecks: servicePrice,
        description: serviceDraft.description.trim() || null,
        components: parseLines(serviceDraft.componentsText),
        isActive: serviceDraft.isActive,
        sortOrder: parseSortOrder(serviceDraft.sortOrder),
      },
      {
        onSuccess: () => {
          hapticNotify('success')
          setServiceDraft(null)
        },
        onError: () => hapticNotify('error'),
      },
    )
  }

  const confirmHideCategory = (category: { id: string; title: string }) => {
    if (
      !window.confirm(
        `Скрыть категорию «${category.title}» и все её услуги из записи? История прошлых записей сохранится.`,
      )
    ) {
      return
    }
    deleteCategory.mutate(category.id, {
      onSuccess: () => {
        hapticNotify('success')
        if (categoryDraft?.id === category.id) setCategoryDraft(null)
      },
      onError: () => hapticNotify('error'),
    })
  }

  const confirmHideService = (service: { id: string; title: string }) => {
    if (!window.confirm(`Скрыть услугу «${service.title}» из записи?`)) return
    deleteService.mutate(service.id, {
      onSuccess: () => {
        hapticNotify('success')
        if (serviceDraft?.id === service.id) setServiceDraft(null)
      },
      onError: () => hapticNotify('error'),
    })
  }

  if (catalog.isPending) return <Loader />
  if (catalog.isError) {
    return (
      <ErrorBanner
        message={mutationError(catalog.error, 'Не удалось загрузить прайс-лист')}
      />
    )
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Button fullWidth variant="secondary" onClick={() => openCategory(emptyCategory())}>
          Добавить категорию
        </Button>
        <Button
          fullWidth
          variant="secondary"
          disabled={categories.length === 0}
          onClick={() => openService(emptyService(currentCategory ?? ''))}
        >
          Добавить услугу
        </Button>
      </div>

      {categories.length === 0 ? (
        <EmptyState
          title="Категорий пока нет"
          description="Создайте категорию, затем добавьте в неё услуги с ценой и описанием."
        />
      ) : (
        <>
          <ChipRow>
            {categories.map((category) => (
              <Chip
                key={category.id}
                active={category.id === currentCategory}
                onClick={() => setActiveCategory(category.id)}
              >
                {category.title}
                {!category.isActive ? ' · скрыта' : ''}
              </Chip>
            ))}
          </ChipRow>

          {categories
            .filter((category) => category.id === currentCategory)
            .map((category) => (
              <Card key={category.id} className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[16px] font-semibold leading-snug">{category.title}</p>
                    <p className="text-[13px] text-ink-muted">
                      Услуг: {category.serviceCount}
                      {category.isActive ? '' : ' · скрыта из записи'}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => openCategory(toCategoryDraft(category))}>
                    Изменить
                  </Button>
                </div>
              </Card>
            ))}

          {categoryServices.length === 0 ? (
            <EmptyState
              title="В этой категории нет услуг"
              description="Добавьте услугу с ценой, длительностью и описанием."
            />
          ) : (
            categoryServices.map((service) => (
              <Card key={service.id} className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[16px] font-semibold leading-snug">{service.title}</p>
                    <p className="mt-0.5 text-[13px] text-ink-muted">
                      {formatDuration(service.durationMin)} · {formatMoney(service.priceKopecks, currency)}
                      {service.isActive ? '' : ' · скрыта'}
                    </p>
                    {service.description ? (
                      <p className="mt-1 line-clamp-2 text-[13px] text-ink-soft">{service.description}</p>
                    ) : null}
                    {service.components.length > 0 ? (
                      <p className="mt-1 text-[12px] text-ink-soft">
                        {service.components.slice(0, 3).join(' · ')}
                        {service.components.length > 3 ? '…' : ''}
                      </p>
                    ) : null}
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => openService(toServiceDraft(service))}>
                    Изменить
                  </Button>
                </div>
              </Card>
            ))
          )}
        </>
      )}

      {categoryDraft ? (
        <BottomSheet
          open
          title={categoryDraft.id ? 'Категория' : 'Новая категория'}
          onClose={() => setCategoryDraft(null)}
          footer={
            <div className="space-y-2">
              <Button fullWidth loading={saveCategory.isPending} disabled={!categoryValid} onClick={submitCategory}>
                Сохранить
              </Button>
              {categoryDraft.id ? (
                <Button
                  fullWidth
                  variant="danger"
                  loading={deleteCategory.isPending}
                  onClick={() => confirmHideCategory({ id: categoryDraft.id!, title: categoryDraft.title || 'категорию' })}
                >
                  Скрыть категорию
                </Button>
              ) : null}
            </div>
          }
        >
          <div className="space-y-4 pb-3">
            <TextField
              label="Название"
              value={categoryDraft.title}
              onChange={(title) => setCategoryDraft({ ...categoryDraft, title })}
              placeholder="Маникюр"
            />
            <TextField
              label="Порядок"
              value={categoryDraft.sortOrder}
              onChange={(sortOrder) => setCategoryDraft({ ...categoryDraft, sortOrder })}
              inputMode="numeric"
              placeholder="меньше — выше в списке"
            />
            <label className="flex items-center gap-3">
              <Checkbox
                checked={categoryDraft.isActive}
                onChange={(isActive) => setCategoryDraft({ ...categoryDraft, isActive })}
              />
              <span className="text-[15px]">Показывать в записи</span>
            </label>
            {saveCategory.isError ? (
              <ErrorBanner message={mutationError(saveCategory.error, 'Не удалось сохранить категорию')} />
            ) : null}
            {deleteCategory.isError ? (
              <ErrorBanner message={mutationError(deleteCategory.error, 'Не удалось скрыть категорию')} />
            ) : null}
          </div>
        </BottomSheet>
      ) : null}

      {serviceDraft ? (
        <BottomSheet
          open
          title={serviceDraft.id ? 'Услуга' : 'Новая услуга'}
          onClose={() => setServiceDraft(null)}
          footer={
            <div className="space-y-2">
              <Button fullWidth loading={saveService.isPending} disabled={!serviceValid} onClick={submitService}>
                Сохранить
              </Button>
              {serviceDraft.id ? (
                <Button
                  fullWidth
                  variant="danger"
                  loading={deleteService.isPending}
                  onClick={() => confirmHideService({ id: serviceDraft.id!, title: serviceDraft.title || 'услугу' })}
                >
                  Скрыть услугу
                </Button>
              ) : null}
            </div>
          }
        >
          <div className="space-y-4 pb-3">
            <TextField
              label="Название"
              value={serviceDraft.title}
              onChange={(title) => setServiceDraft({ ...serviceDraft, title })}
              placeholder="Долговременное покрытие"
            />

            <div className="space-y-2">
              <p className="text-[13px] text-ink-muted">Категория</p>
              <ChipRow>
                {categories.map((category) => (
                  <Chip
                    key={category.id}
                    active={category.id === serviceDraft.categoryId}
                    onClick={() => setServiceDraft({ ...serviceDraft, categoryId: category.id })}
                  >
                    {category.title}
                  </Chip>
                ))}
              </ChipRow>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <TextField
                label={`Цена, ${currency}`}
                value={serviceDraft.price}
                onChange={(price) => setServiceDraft({ ...serviceDraft, price })}
                inputMode="decimal"
                placeholder="70"
              />
              <TextField
                label="Минут"
                value={serviceDraft.duration}
                onChange={(duration) => setServiceDraft({ ...serviceDraft, duration })}
                inputMode="numeric"
                placeholder="100"
              />
            </div>

            <TextArea
              label="Описание"
              value={serviceDraft.description}
              onChange={(description) => setServiceDraft({ ...serviceDraft, description })}
              placeholder="Кратко, что это за услуга"
              rows={3}
            />
            <TextArea
              label="Что входит"
              value={serviceDraft.componentsText}
              onChange={(componentsText) => setServiceDraft({ ...serviceDraft, componentsText })}
              placeholder={'Снятие материала\nКомбинированный маникюр\nПокрытие цветом'}
              rows={5}
            />
            <TextField
              label="Порядок"
              value={serviceDraft.sortOrder}
              onChange={(sortOrder) => setServiceDraft({ ...serviceDraft, sortOrder })}
              inputMode="numeric"
              placeholder="меньше — выше в списке"
            />
            <label className="flex items-center gap-3">
              <Checkbox
                checked={serviceDraft.isActive}
                onChange={(isActive) => setServiceDraft({ ...serviceDraft, isActive })}
              />
              <span className="text-[15px]">Показывать в записи</span>
            </label>
            {saveService.isError ? (
              <ErrorBanner message={mutationError(saveService.error, 'Не удалось сохранить услугу')} />
            ) : null}
            {deleteService.isError ? (
              <ErrorBanner message={mutationError(deleteService.error, 'Не удалось скрыть услугу')} />
            ) : null}
          </div>
        </BottomSheet>
      ) : null}
    </div>
  )
}

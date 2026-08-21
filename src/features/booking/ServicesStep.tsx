import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ServiceDto } from '../../../lib/api-types'
import {
  formatDuration,
  formatDurationShort,
  formatMoney,
  plural,
} from '../../../lib/format'
import { useCatalog, useSession } from '../../shared/api/queries'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Chip, ChipRow } from '../../shared/ui/Chip'
import { SearchInput } from '../../shared/ui/SearchInput'
import { BottomSheet } from '../../shared/ui/BottomSheet'
import { EmptyState, ErrorBanner, Loader, ScreenTitle, StickyBar } from '../../shared/ui/layout'
import { PencilIcon } from '../../shared/ui/icons'
import { buildGroups, useBookingStore } from './store'

type ServiceRowProps = {
  service: ServiceDto
  checked: boolean
  currency: string
  onToggle: () => void
}

/**
 * Строка услуги. Пока услуга не выбрана, состав свёрнут в одну строку
 * со ссылкой «ещё» — как в списке на экране выбора услуг.
 */
function ServiceRow({ service, checked, currency, onToggle }: ServiceRowProps) {
  const [expanded, setExpanded] = useState(false)
  const components = service.components
  const isOpen = expanded || checked
  const hasMany = components.length > 1

  const metaTail = !isOpen && hasMany
    ? `${components.length} ${plural(components.length, 'услуга', 'услуги', 'услуг')}`
    : components[0]

  return (
    <div className="flex gap-3 border-b border-line px-4 py-4 last:border-b-0">
      <button type="button" onClick={onToggle} className="min-w-0 flex-1 text-left">
        <p className="text-[16px] leading-snug">{service.title}</p>

        <p className="mt-1 text-[13px] text-ink-muted">
          {formatDuration(service.durationMin)}
          {metaTail ? ` · ${metaTail}` : ''}
        </p>

        {components.length > 0 ? (
          isOpen ? (
            <div className="mt-1 space-y-0.5">
              {components.slice(1).map((component) => (
                <p key={component} className="text-[13px] text-ink-soft">
                  {component}
                </p>
              ))}
            </div>
          ) : hasMany ? (
            <p className="mt-1 flex gap-1 text-[13px] text-ink-soft">
              <span className="truncate">{components.join(' ')}</span>
              <span
                role="button"
                tabIndex={0}
                className="shrink-0 text-ink-muted underline-offset-2"
                onClick={(event) => {
                  event.stopPropagation()
                  setExpanded(true)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.stopPropagation()
                    setExpanded(true)
                  }
                }}
              >
                ещё
              </span>
            </p>
          ) : null
        ) : null}

        <p className="mt-2 text-[16px] font-semibold">
          {formatMoney(service.priceKopecks, currency)}
        </p>
      </button>

      <div className="pt-0.5">
        <Checkbox checked={checked} onChange={onToggle} label={service.title} />
      </div>
    </div>
  )
}

export function ServicesStep() {
  const navigate = useNavigate()
  const catalog = useCatalog()
  const session = useSession()
  const currency = session.data?.settings.currency ?? 'BYN'

  const selected = useBookingStore((state) => state.selected)
  const placements = useBookingStore((state) => state.placements)
  const toggleService = useBookingStore((state) => state.toggleService)
  const removeService = useBookingStore((state) => state.removeService)

  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string | null>(null)
  const [selectionOpen, setSelectionOpen] = useState(false)

  const categories = catalog.data?.categories ?? []
  const services = catalog.data?.services ?? []

  const currentCategory =
    activeCategory ?? categories.find((category) => category.serviceCount > 0)?.id ?? categories[0]?.id ?? null

  const query = search.trim().toLowerCase()

  // При поиске показываем совпадения по всем категориям, иначе — активную категорию.
  const visibleSections = useMemo(() => {
    if (query.length > 0) {
      return categories
        .map((category) => ({
          category,
          items: services.filter(
            (service) =>
              service.categoryId === category.id &&
              (service.title.toLowerCase().includes(query) ||
                service.components.some((component) => component.toLowerCase().includes(query))),
          ),
        }))
        .filter((section) => section.items.length > 0)
    }
    const category = categories.find((item) => item.id === currentCategory)
    if (!category) return []
    return [
      {
        category,
        items: services.filter((service) => service.categoryId === category.id),
      },
    ]
  }, [categories, services, query, currentCategory])

  const groups = buildGroups(catalog.data, selected, placements)
  const selectedServices = groups.flatMap((group) => group.services)
  const totalDuration = selectedServices.reduce((sum, service) => sum + service.durationMin, 0)
  const totalPrice = selectedServices.reduce((sum, service) => sum + service.priceKopecks, 0)

  const serviceCategory = (serviceId: string) =>
    services.find((service) => service.id === serviceId)?.categoryId ?? ''

  if (catalog.isPending) return <Loader label="Загружаем услуги…" />
  if (catalog.isError) {
    return (
      <div className="p-4">
        <ErrorBanner
          message={catalog.error instanceof Error ? catalog.error.message : 'Не удалось загрузить услуги'}
        />
      </div>
    )
  }

  return (
    <>
      <div className="pb-2">
        <ScreenTitle>Выбрать услуги</ScreenTitle>

        <div className="px-4 pb-3">
          <SearchInput value={search} onChange={setSearch} />
        </div>

        {query.length === 0 ? (
          <div className="px-4 pb-2">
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
          </div>
        ) : null}

        {visibleSections.length === 0 ? (
          <EmptyState
            title={query ? 'Ничего не нашлось' : 'В этой категории пока нет услуг'}
            description={
              query
                ? 'Попробуйте изменить запрос или выберите категорию.'
                : 'Список услуг скоро появится. Выберите другую категорию.'
            }
          />
        ) : (
          visibleSections.map((section) => (
            <section key={section.category.id} className="mt-2">
              <h2 className="px-4 pb-2 text-[15px] font-bold uppercase tracking-wide">
                {section.category.title}
              </h2>
              <div className="bg-card">
                {section.items.map((service) => (
                  <ServiceRow
                    key={service.id}
                    service={service}
                    currency={currency}
                    checked={selected.includes(service.id)}
                    onToggle={() => toggleService(service.id, service.categoryId)}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      {selected.length > 0 ? (
        <StickyBar>
          <div className="mb-3 flex items-center gap-2">
            <span className="text-[15px] font-medium">
              {selectedServices.length}{' '}
              {plural(selectedServices.length, 'услуга', 'услуги', 'услуг')}
            </span>
            <span className="text-[13px] text-ink-muted">{formatDurationShort(totalDuration)}</span>
            <span className="ml-auto text-[15px] font-semibold">
              {formatMoney(totalPrice, currency)}
            </span>
            <button
              type="button"
              aria-label="Изменить выбор"
              onClick={() => setSelectionOpen(true)}
              className="text-ink-muted"
            >
              <PencilIcon className="h-5 w-5" />
            </button>
          </div>
          <Button fullWidth onClick={() => navigate('/booking/group/0')}>
            Продолжить
          </Button>
        </StickyBar>
      ) : null}

      <BottomSheet
        open={selectionOpen}
        title="Выбранные услуги"
        onClose={() => setSelectionOpen(false)}
      >
        <div className="pb-2">
          {groups.map((group) => (
            <div key={group.categoryId} className="mb-3">
              <p className="py-2 text-[13px] font-medium uppercase tracking-wide text-ink-muted">
                {group.categoryTitle}
              </p>
              {group.services.map((service) => (
                <div
                  key={service.id}
                  className="flex items-center gap-3 border-b border-line py-3 last:border-b-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] leading-snug">{service.title}</p>
                    <p className="text-[13px] text-ink-muted">
                      {formatDuration(service.durationMin)} ·{' '}
                      {formatMoney(service.priceKopecks, currency)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => removeService(service.id, serviceCategory(service.id))}
                  >
                    Убрать
                  </Button>
                </div>
              ))}
            </div>
          ))}
          {groups.length === 0 ? (
            <EmptyState title="Ничего не выбрано" description="Отметьте услуги в списке." />
          ) : null}
        </div>
      </BottomSheet>
    </>
  )
}

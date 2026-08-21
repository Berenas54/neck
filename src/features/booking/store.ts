import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { CatalogResponse, ServiceDto } from '../../../lib/api-types'

export type BookingSlot = {
  dateKey: string
  startMinute: number
  /** Конкретный мастер, подобранный сервером под это окно. */
  masterId: string
  startAtIso: string
  durationMin: number
  priceKopecks: number
}

export type Placement = {
  /** null — «Любой специалист». */
  masterId: string | null
  slot: BookingSlot | null
}

type BookingState = {
  selected: string[]
  placements: Record<string, Placement>
  toggleService: (serviceId: string, categoryId: string) => void
  removeService: (serviceId: string, categoryId: string) => void
  setMaster: (categoryId: string, masterId: string | null) => void
  setSlot: (categoryId: string, slot: BookingSlot | null) => void
  reset: () => void
}

const emptyPlacement: Placement = { masterId: null, slot: null }

export const useBookingStore = create<BookingState>()(
  persist(
    (set) => ({
      selected: [],
      placements: {},

      toggleService: (serviceId, categoryId) =>
        set((state) => {
          const selected = state.selected.includes(serviceId)
            ? state.selected.filter((id) => id !== serviceId)
            : [...state.selected, serviceId]
          // Состав категории изменился — выбранное время больше не актуально.
          return { selected, placements: { ...state.placements, [categoryId]: emptyPlacement } }
        }),

      removeService: (serviceId, categoryId) =>
        set((state) => ({
          selected: state.selected.filter((id) => id !== serviceId),
          placements: { ...state.placements, [categoryId]: emptyPlacement },
        })),

      setMaster: (categoryId, masterId) =>
        set((state) => ({
          placements: { ...state.placements, [categoryId]: { masterId, slot: null } },
        })),

      setSlot: (categoryId, slot) =>
        set((state) => ({
          placements: {
            ...state.placements,
            [categoryId]: {
              masterId: state.placements[categoryId]?.masterId ?? null,
              slot,
            },
          },
        })),

      reset: () => set({ selected: [], placements: {} }),
    }),
    {
      name: 'salon-booking-draft',
      storage: {
        getItem: (name) => {
          const value = sessionStorage.getItem(name)
          return value ? JSON.parse(value) : null
        },
        setItem: (name, value) => sessionStorage.setItem(name, JSON.stringify(value)),
        removeItem: (name) => sessionStorage.removeItem(name),
      },
    },
  ),
)

export type BookingGroup = {
  categoryId: string
  categoryTitle: string
  services: ServiceDto[]
  placement: Placement
  /** Базовая длительность и цена из каталога (без учёта мастера). */
  baseDurationMin: number
  basePriceKopecks: number
}

/**
 * Услуги разных категорий записываются отдельно: своя запись, свой мастер
 * и своё время. Здесь выбранные услуги раскладываются по категориям
 * в порядке, заданном каталогом.
 */
export function buildGroups(
  catalog: CatalogResponse | undefined,
  selected: string[],
  placements: Record<string, Placement>,
): BookingGroup[] {
  if (!catalog) return []
  const serviceById = new Map(catalog.services.map((service) => [service.id, service]))
  const byCategory = new Map<string, ServiceDto[]>()

  for (const serviceId of selected) {
    const service = serviceById.get(serviceId)
    if (!service) continue
    const list = byCategory.get(service.categoryId)
    if (list) list.push(service)
    else byCategory.set(service.categoryId, [service])
  }

  return catalog.categories
    .filter((category) => byCategory.has(category.id))
    .map((category) => {
      const services = byCategory.get(category.id) ?? []
      return {
        categoryId: category.id,
        categoryTitle: category.title,
        services,
        placement: placements[category.id] ?? emptyPlacement,
        baseDurationMin: services.reduce((sum, service) => sum + service.durationMin, 0),
        basePriceKopecks: services.reduce((sum, service) => sum + service.priceKopecks, 0),
      }
    })
}

/** Контракты между фронтендом и serverless-функциями. */

export type Role = 'USER' | 'WORKER' | 'ADMIN'

export type AppointmentStatus = 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'

export type SessionResponse = {
  registered: boolean
  telegram: { id: string; firstName: string; lastName?: string; username?: string }
  user: {
    id: string
    name: string
    phone: string
    role: Role
    masterId: string | null
  } | null
  settings: {
    salonName: string
    timezone: string
    currency: string
    bookingHorizonDays: number
    minLeadTimeMinutes: number
    clientCancelCutoffHours: number
  }
}

export type CategoryDto = {
  id: string
  title: string
  serviceCount: number
}

export type ServiceDto = {
  id: string
  categoryId: string
  title: string
  durationMin: number
  priceKopecks: number
  components: string[]
  description: string | null
}

export type MasterDto = {
  id: string
  name: string
  specialization: string
  avatarUrl: string | null
  description: string | null
}

export type CatalogResponse = {
  categories: CategoryDto[]
  services: ServiceDto[]
  masters: MasterDto[]
  /** masterId -> список serviceId, которые он выполняет. */
  masterServices: Record<string, string[]>
}

export type MasterOfferDto = MasterDto & {
  priceKopecks: number
  durationMin: number
  /** Цена и длительность каждой услуги именно у этого мастера. */
  offers: Array<{ serviceId: string; priceKopecks: number; durationMin: number }>
}

export type MastersForServicesResponse = {
  masters: MasterOfferDto[]
  /** Цена и длительность при выборе «Любой специалист» (минимальные). */
  anyMaster: { priceKopecks: number; durationMin: number } | null
}

export type SlotDto = {
  startMinute: number
  masterId: string
  masterName: string
  durationMin: number
  priceKopecks: number
}

export type DaySlotsResponse = {
  dateKey: string
  slots: SlotDto[]
}

export type MonthAvailabilityResponse = {
  month: string
  /** Даты YYYY-MM-DD, в которых есть хотя бы одно окно. */
  availableDates: string[]
  minDate: string
  maxDate: string
}

export type BookingGroupInput = {
  categoryId: string
  serviceIds: string[]
  /** null — «любой специалист», сервер подберёт сам. */
  masterId: string | null
  /** ISO-строка начала в UTC. */
  startAt: string
}

export type CreateAppointmentsRequest = {
  groups: BookingGroupInput[]
  comment?: string
}

export type AppointmentServiceDto = {
  id: string
  serviceId: string
  title: string
  priceKopecks: number
  durationMin: number
}

export type AppointmentDto = {
  id: string
  groupId: string | null
  status: AppointmentStatus
  categoryId: string | null
  categoryTitle: string | null
  startAt: string
  endAt: string
  totalPriceKopecks: number
  totalDurationMin: number
  comment: string | null
  master: MasterDto
  services: AppointmentServiceDto[]
  client?: { id: string; name: string; phone: string; telegramId: string }
  canCancel: boolean
  canReschedule: boolean
}

export type AppointmentsResponse = {
  upcoming: AppointmentDto[]
  past: AppointmentDto[]
}

export type ManageAppointmentsResponse = {
  appointments: AppointmentDto[]
}

export type MasterAdminDto = MasterDto & {
  isActive: boolean
  sortOrder: number
  serviceIds: string[]
  overrides: Record<string, { priceKopecks: number | null; durationMin: number | null }>
  linkedTelegramId: string | null
  linkCode: string | null
  linkCodeExpiresAt: string | null
}

export type AdminMastersResponse = {
  masters: MasterAdminDto[]
}

export type CategoryAdminDto = {
  id: string
  title: string
  sortOrder: number
  isActive: boolean
  serviceCount: number
}

export type ServiceAdminDto = {
  id: string
  categoryId: string
  title: string
  durationMin: number
  priceKopecks: number
  components: string[]
  description: string | null
  isActive: boolean
  sortOrder: number
}

export type AdminCatalogResponse = {
  categories: CategoryAdminDto[]
  services: ServiceAdminDto[]
}

export type ScheduleTemplateDto = {
  weekday: number
  startMinute: number
  endMinute: number
  isWorking: boolean
}

export type ScheduleDayDto = {
  dateKey: string
  isDayOff: boolean
  startMinute: number | null
  endMinute: number | null
  /** Итоговые часы с учётом шаблона. */
  effectiveStartMinute: number | null
  effectiveEndMinute: number | null
  appointmentCount: number
  breaks: Array<{ id: string; startMinute: number; endMinute: number; reason: string | null }>
}

export type ScheduleResponse = {
  masterId: string
  month: string
  template: ScheduleTemplateDto[]
  days: ScheduleDayDto[]
}

export type MasterStatsDto = {
  masterId: string
  masterName: string
  completedCount: number
  bookedCount: number
  cancelledCount: number
  noShowCount: number
  revenueKopecks: number
  averageKopecks: number
  topServices: Array<{ serviceId: string; title: string; count: number }>
}

export type StatsResponse = {
  from: string
  to: string
  totals: {
    completedCount: number
    revenueKopecks: number
    cancelledCount: number
    averageKopecks: number
  }
  masters: MasterStatsDto[]
  history: AppointmentDto[]
}

export type ApiError = {
  error: string
  message: string
  details?: unknown
}

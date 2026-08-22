import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AdminCatalogResponse,
  AdminMastersResponse,
  AppointmentsResponse,
  CatalogResponse,
  CreateAppointmentsRequest,
  DaySlotsResponse,
  ManageAppointmentsResponse,
  MastersForServicesResponse,
  MonthAvailabilityResponse,
  ScheduleResponse,
  SessionResponse,
  StatsResponse,
} from '../../../lib/api-types'
import { api } from './client'

export const queryKeys = {
  session: ['session'] as const,
  catalog: ['catalog'] as const,
  masters: (serviceIds: string[]) => ['masters', serviceIds.join(',')] as const,
  slots: (serviceIds: string[], masterId: string | null, dateKey: string, exclude?: string) =>
    ['slots', serviceIds.join(','), masterId ?? 'any', dateKey, exclude ?? ''] as const,
  month: (serviceIds: string[], masterId: string | null, month: string, exclude?: string) =>
    ['month', serviceIds.join(','), masterId ?? 'any', month, exclude ?? ''] as const,
  myAppointments: ['appointments', 'my'] as const,
  manage: (params: Record<string, string | undefined>) => ['manage', params] as const,
  adminMasters: ['admin', 'masters'] as const,
  adminCatalog: ['admin', 'catalog'] as const,
  schedule: (masterId: string, month: string) => ['admin', 'schedule', masterId, month] as const,
  stats: (from: string, to: string) => ['admin', 'stats', from, to] as const,
  clients: (query: string) => ['manage', 'clients', query] as const,
}

/* ----------------------------- Сессия и вход ----------------------------- */

export function useSession() {
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: () => api.post<SessionResponse>('auth/session'),
    retry: 1,
    staleTime: 5 * 60 * 1000,
  })
}

export function useRegister() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: { name: string; phone: string }) =>
      api.post<SessionResponse>('auth/register', payload),
    onSuccess: (data) => {
      client.setQueryData(queryKeys.session, data)
    },
  })
}

export function useLinkMaster() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (code: string) => api.post<SessionResponse>('auth/link-master', { code }),
    onSuccess: (data) => {
      client.setQueryData(queryKeys.session, data)
    },
  })
}

/* -------------------------------- Каталог -------------------------------- */

export function useCatalog() {
  return useQuery({
    queryKey: queryKeys.catalog,
    queryFn: () => api.post<CatalogResponse>('catalog'),
    staleTime: 5 * 60 * 1000,
  })
}

export function useMastersForServices(serviceIds: string[], enabled = true) {
  return useQuery({
    queryKey: queryKeys.masters(serviceIds),
    queryFn: () => api.post<MastersForServicesResponse>('masters', { serviceIds }),
    enabled: enabled && serviceIds.length > 0,
  })
}

/* --------------------------- Свободные окна ------------------------------ */

export function useDaySlots(
  serviceIds: string[],
  masterId: string | null,
  dateKey: string | null,
  options: { enabled?: boolean; excludeAppointmentId?: string } = {},
) {
  const enabled = (options.enabled ?? true) && serviceIds.length > 0 && Boolean(dateKey)
  return useQuery({
    queryKey: queryKeys.slots(serviceIds, masterId, dateKey ?? '', options.excludeAppointmentId),
    queryFn: () =>
      api.post<DaySlotsResponse>('slots', {
        serviceIds,
        masterId,
        date: dateKey,
        excludeAppointmentId: options.excludeAppointmentId,
      }),
    enabled,
  })
}

export function useMonthAvailability(
  serviceIds: string[],
  masterId: string | null,
  month: string,
  options: { enabled?: boolean; excludeAppointmentId?: string } = {},
) {
  return useQuery({
    queryKey: queryKeys.month(serviceIds, masterId, month, options.excludeAppointmentId),
    queryFn: () =>
      api.post<MonthAvailabilityResponse>('slots/month', {
        serviceIds,
        masterId,
        month,
        excludeAppointmentId: options.excludeAppointmentId,
      }),
    enabled: (options.enabled ?? true) && serviceIds.length > 0,
  })
}

/* -------------------------------- Записи --------------------------------- */

export function useCreateAppointments() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateAppointmentsRequest) => api.post('appointments', payload),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: queryKeys.myAppointments })
      client.invalidateQueries({ queryKey: ['slots'] })
      client.invalidateQueries({ queryKey: ['month'] })
    },
  })
}

export function useMyAppointments() {
  return useQuery({
    queryKey: queryKeys.myAppointments,
    queryFn: () => api.post<AppointmentsResponse>('appointments'),
  })
}

export function useCancelAppointment() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`appointments/${id}/cancel`),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: queryKeys.myAppointments })
      client.invalidateQueries({ queryKey: ['slots'] })
      client.invalidateQueries({ queryKey: ['month'] })
    },
  })
}

export function useRescheduleAppointment() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: { id: string; startAt: string; masterId?: string | null }) =>
      api.post(`appointments/${payload.id}/reschedule`, {
        startAt: payload.startAt,
        masterId: payload.masterId ?? null,
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: queryKeys.myAppointments })
      client.invalidateQueries({ queryKey: ['slots'] })
      client.invalidateQueries({ queryKey: ['month'] })
    },
  })
}

/* --------------------- Управление (мастер и админ) ----------------------- */

export function useManageAppointments(params: { from: string; to?: string; masterId?: string }) {
  const normalized = {
    from: params.from,
    to: params.to ?? params.from,
    masterId: params.masterId,
  }
  return useQuery({
    queryKey: queryKeys.manage(normalized),
    queryFn: () => api.post<ManageAppointmentsResponse>('manage/appointments', normalized),
  })
}

function useManageInvalidation() {
  const client = useQueryClient()
  return () => {
    client.invalidateQueries({ queryKey: ['manage'] })
    client.invalidateQueries({ queryKey: ['admin'] })
    client.invalidateQueries({ queryKey: ['slots'] })
    client.invalidateQueries({ queryKey: ['month'] })
    client.invalidateQueries({ queryKey: queryKeys.myAppointments })
  }
}

export function useChangeAppointmentStatus() {
  const invalidate = useManageInvalidation()
  return useMutation({
    mutationFn: (payload: {
      id: string
      status: 'COMPLETED' | 'NO_SHOW' | 'CANCELLED' | 'BOOKED'
      reason?: string
    }) =>
      api.post(`manage/appointments/${payload.id}/status`, {
        status: payload.status,
        reason: payload.reason,
      }),
    onSuccess: invalidate,
  })
}

export function useUpdateAppointment() {
  const invalidate = useManageInvalidation()
  return useMutation({
    mutationFn: (payload: {
      id: string
      masterId?: string
      serviceIds?: string[]
      startAt?: string
      comment?: string | null
    }) => {
      const { id, ...rest } = payload
      return api.patch(`manage/appointments/${id}`, rest)
    },
    onSuccess: invalidate,
  })
}

export function useCreateStaffAppointment() {
  const invalidate = useManageInvalidation()
  return useMutation({
    mutationFn: (payload: {
      clientId?: string
      client?: { name: string; phone: string }
      masterId: string
      serviceIds: string[]
      startAt: string
      comment?: string
    }) => api.post('manage/appointments', payload),
    onSuccess: invalidate,
  })
}

export function useSearchClients(query: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.clients(query),
    queryFn: () =>
      api.post<{ clients: Array<{ id: string; name: string; phone: string; telegramId: string }> }>(
        'manage/clients',
        { query },
      ),
    enabled,
  })
}

/* -------------------------------- Админка -------------------------------- */

export function useAdminMasters() {
  return useQuery({
    queryKey: queryKeys.adminMasters,
    queryFn: () => api.post<AdminMastersResponse>('admin/masters'),
  })
}

type MasterPayload = {
  name: string
  specialization: string
  avatarUrl?: string | null
  description?: string | null
  isActive?: boolean
  sortOrder?: number
  services?: Array<{
    serviceId: string
    priceKopecks?: number | null
    durationMin?: number | null
  }>
}

export function useSaveMaster() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: MasterPayload & { id?: string }) => {
      const { id, ...rest } = payload
      return id
        ? api.patch<AdminMastersResponse>(`admin/masters/${id}`, rest)
        : api.post<AdminMastersResponse>('admin/masters', rest)
    },
    onSuccess: () => {
      client.invalidateQueries({ queryKey: queryKeys.adminMasters })
      client.invalidateQueries({ queryKey: queryKeys.catalog })
    },
  })
}

export function useMasterLinkCode() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (masterId: string) =>
      api.post<{ code: string; expiresAt: string }>(`admin/masters/${masterId}/link-code`),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: queryKeys.adminMasters })
    },
  })
}

export function useUnlinkMaster() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (masterId: string) => api.post(`admin/masters/${masterId}/unlink`),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: queryKeys.adminMasters })
    },
  })
}

export function useDeleteMaster() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (masterId: string) => api.post<AdminMastersResponse>(`admin/masters/${masterId}/delete`),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: queryKeys.adminMasters })
      client.invalidateQueries({ queryKey: queryKeys.catalog })
      client.invalidateQueries({ queryKey: ['admin', 'schedule'] })
    },
  })
}

export function useSchedule(masterId: string | null, month: string) {
  return useQuery({
    queryKey: queryKeys.schedule(masterId ?? '', month),
    queryFn: () => api.post<ScheduleResponse>('admin/schedule', { masterId, month }),
    enabled: Boolean(masterId),
  })
}

function useScheduleInvalidation() {
  const client = useQueryClient()
  return () => {
    client.invalidateQueries({ queryKey: ['admin', 'schedule'] })
    client.invalidateQueries({ queryKey: ['slots'] })
    client.invalidateQueries({ queryKey: ['month'] })
  }
}

export function useSaveScheduleTemplate() {
  const invalidate = useScheduleInvalidation()
  return useMutation({
    mutationFn: (payload: {
      masterId: string
      days: Array<{ weekday: number; isWorking: boolean; startMinute: number; endMinute: number }>
    }) => api.put('admin/schedule/template', payload),
    onSuccess: invalidate,
  })
}

export function useSaveScheduleDay() {
  const invalidate = useScheduleInvalidation()
  return useMutation({
    mutationFn: (payload: {
      masterId: string
      dateKey: string
      isDayOff: boolean
      startMinute?: number | null
      endMinute?: number | null
      reset?: boolean
    }) => api.put('admin/schedule/day', payload),
    onSuccess: invalidate,
  })
}

export function useCreateBreak() {
  const invalidate = useScheduleInvalidation()
  return useMutation({
    mutationFn: (payload: {
      masterId: string
      dateKey: string
      startMinute: number
      endMinute: number
      reason?: string
    }) => api.post('admin/schedule/break', payload),
    onSuccess: invalidate,
  })
}

export function useDeleteBreak() {
  const invalidate = useScheduleInvalidation()
  return useMutation({
    mutationFn: (breakId: string) => api.delete(`admin/schedule/break/${breakId}`),
    onSuccess: invalidate,
  })
}

export function useStats(from: string, to: string) {
  return useQuery({
    queryKey: queryKeys.stats(from, to),
    queryFn: () => api.post<StatsResponse>('admin/stats', { from, to }),
  })
}

export function useAdminCatalog() {
  return useQuery({
    queryKey: queryKeys.adminCatalog,
    queryFn: () => api.post<AdminCatalogResponse>('admin/catalog'),
  })
}

function useCatalogInvalidation() {
  const client = useQueryClient()
  return () => {
    client.invalidateQueries({ queryKey: queryKeys.adminCatalog })
    client.invalidateQueries({ queryKey: queryKeys.catalog })
  }
}

type CategoryPayload = {
  title: string
  isActive?: boolean
  sortOrder?: number
}

export function useSaveCategory() {
  const invalidate = useCatalogInvalidation()
  return useMutation({
    mutationFn: (payload: CategoryPayload & { id?: string }) => {
      const { id, ...rest } = payload
      return id
        ? api.patch<AdminCatalogResponse>(`admin/categories/${id}`, rest)
        : api.post<AdminCatalogResponse>('admin/categories', rest)
    },
    onSuccess: invalidate,
  })
}

export function useDeleteCategory() {
  const invalidate = useCatalogInvalidation()
  return useMutation({
    mutationFn: (categoryId: string) =>
      api.post<AdminCatalogResponse>(`admin/categories/${categoryId}/delete`),
    onSuccess: invalidate,
  })
}

type ServicePayload = {
  categoryId: string
  title: string
  durationMin: number
  priceKopecks: number
  components?: string[]
  description?: string | null
  isActive?: boolean
  sortOrder?: number
}

export function useSaveService() {
  const invalidate = useCatalogInvalidation()
  return useMutation({
    mutationFn: (payload: ServicePayload & { id?: string }) => {
      const { id, ...rest } = payload
      return id
        ? api.patch<AdminCatalogResponse>(`admin/services/${id}`, rest)
        : api.post<AdminCatalogResponse>('admin/services', rest)
    },
    onSuccess: invalidate,
  })
}

export function useDeleteService() {
  const invalidate = useCatalogInvalidation()
  return useMutation({
    mutationFn: (serviceId: string) =>
      api.post<AdminCatalogResponse>(`admin/services/${serviceId}/delete`),
    onSuccess: invalidate,
  })
}

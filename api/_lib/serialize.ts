import type { AppointmentDto } from '../../lib/api-types'
import type { Appointment, AppointmentService, Master, SalonSettings, User } from './models'

export type AppointmentWithRelations = Appointment & {
  master: Master
  services: AppointmentService[]
  client?: User | null
}

export type SerializeOptions = {
  settings: SalonSettings
  categoryTitles?: Map<string, string>
  /** Админ и мастер могут менять запись без ограничения по времени. */
  viewerCanManage?: boolean
  includeClient?: boolean
  now?: Date
}

export function toAppointmentDto(
  appointment: AppointmentWithRelations,
  options: SerializeOptions,
): AppointmentDto {
  const { settings, categoryTitles, viewerCanManage = false, includeClient = false } = options
  const now = options.now ?? new Date()
  const hoursUntilStart = (appointment.startAt.getTime() - now.getTime()) / 3600000
  const isEditableStatus = appointment.status === 'BOOKED'
  const withinClientWindow = hoursUntilStart >= settings.clientCancelCutoffHours
  const allowed = isEditableStatus && (viewerCanManage || withinClientWindow)

  return {
    id: appointment.id,
    groupId: appointment.groupId,
    status: appointment.status,
    categoryId: appointment.categoryId,
    categoryTitle: appointment.categoryId
      ? categoryTitles?.get(appointment.categoryId) ?? null
      : null,
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    totalPriceKopecks: appointment.totalPriceKopecks,
    totalDurationMin: appointment.totalDurationMin,
    comment: appointment.comment,
    master: {
      id: appointment.master.id,
      name: appointment.master.name,
      specialization: appointment.master.specialization,
      avatarUrl: appointment.master.avatarUrl,
      description: appointment.master.description,
    },
    services: appointment.services.map((service) => ({
      id: service.id,
      serviceId: service.serviceId,
      title: service.title,
      priceKopecks: service.priceKopecks,
      durationMin: service.durationMin,
    })),
    client:
      includeClient && appointment.client
        ? {
            id: appointment.client.id,
            name: appointment.client.name,
            phone: appointment.client.phone,
            telegramId: appointment.client.telegramId.toString(),
          }
        : undefined,
    canCancel: allowed,
    canReschedule: allowed,
  }
}

export const appointmentInclude = {
  master: true,
  services: { orderBy: { title: 'asc' } },
  client: true,
} as const

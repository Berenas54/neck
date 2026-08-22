import { formatAppointmentMoment, formatDuration, formatMoney } from '../../lib/format'
import { sendMessageSafe } from './bot'
import { env } from './env'
import type { Appointment, AppointmentService, Master, SalonSettings, User } from './models'
import { prisma } from './prisma'

export type NotifiableAppointment = Appointment & {
  master: Master & { user?: User | null }
  services: AppointmentService[]
  client: User
}

export const notifyInclude = {
  master: { include: { user: true } },
  services: true,
  client: true,
} as const

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function summary(appointment: NotifiableAppointment, settings: SalonSettings): string {
  const when = formatAppointmentMoment(appointment.startAt, settings.timezone)
  const services = appointment.services.map((service) => escapeHtml(service.title)).join(', ')
  const total = `${formatMoney(appointment.totalPriceKopecks, settings.currency)} · ${formatDuration(
    appointment.totalDurationMin,
  )}`
  return [
    `🗓 <b>${escapeHtml(when)}</b>`,
    `💅 Мастер: ${escapeHtml(appointment.master.name)}`,
    `📋 ${services}`,
    `💰 ${total}`,
  ].join('\n')
}

async function notifyStaff(appointment: NotifiableAppointment, text: string): Promise<void> {
  const recipients = new Set<string>(env.adminTelegramIds)
  const masterTelegramId = appointment.master.user?.telegramId
  if (masterTelegramId) recipients.add(masterTelegramId.toString())
  // Клиенту это сообщение не дублируем.
  recipients.delete(appointment.client.telegramId.toString())
  await Promise.all([...recipients].map((id) => sendMessageSafe(id, text)))
}

/** Уведомление о создании записи: клиенту, мастеру и админам. */
export async function notifyCreated(
  appointments: NotifiableAppointment[],
  settings: SalonSettings,
): Promise<void> {
  if (appointments.length === 0) return
  const client = appointments[0].client

  const clientText = [
    appointments.length > 1
      ? `✅ <b>Вы записаны — ${appointments.length} услуги</b>`
      : '✅ <b>Вы записаны</b>',
    '',
    ...appointments.map((appointment) => summary(appointment, settings)),
    '',
    'Если планы изменятся, запись можно перенести или отменить в приложении.',
  ].join('\n')
  await sendMessageSafe(client.telegramId, clientText)

  await Promise.all(
    appointments.map((appointment) =>
      notifyStaff(
        appointment,
        [
          '🆕 <b>Новая запись</b>',
          '',
          summary(appointment, settings),
          `👤 ${escapeHtml(client.name)} · ${escapeHtml(client.phone)}`,
        ].join('\n'),
      ),
    ),
  )

  await prisma.notificationLog.createMany({
    data: appointments.map((appointment) => ({
      appointmentId: appointment.id,
      kind: 'CREATED' as const,
    })),
    skipDuplicates: true,
  })
}

export async function notifyCancelled(
  appointment: NotifiableAppointment,
  settings: SalonSettings,
  cancelledByStaff: boolean,
): Promise<void> {
  const clientText = [
    '❌ <b>Запись отменена</b>',
    '',
    summary(appointment, settings),
    '',
    cancelledByStaff
      ? 'Свяжитесь с салоном, если нужно подобрать другое время.'
      : 'Вы можете записаться заново в приложении.',
  ].join('\n')
  await sendMessageSafe(appointment.client.telegramId, clientText)
  await notifyStaff(
    appointment,
    [
      cancelledByStaff ? '❌ <b>Запись отменена салоном</b>' : '❌ <b>Клиент отменил запись</b>',
      '',
      summary(appointment, settings),
      `👤 ${escapeHtml(appointment.client.name)} · ${escapeHtml(appointment.client.phone)}`,
    ].join('\n'),
  )
}

export async function notifyRescheduled(
  appointment: NotifiableAppointment,
  settings: SalonSettings,
  previousStart: Date,
  previousMasterTelegramId?: bigint | string | null,
): Promise<void> {
  const wasWhen = formatAppointmentMoment(previousStart, settings.timezone)
  const text = [
    '🔄 <b>Запись перенесена</b>',
    '',
    `Было: ${escapeHtml(wasWhen)}`,
    '',
    summary(appointment, settings),
  ].join('\n')
  await sendMessageSafe(appointment.client.telegramId, text)
  await notifyStaff(
    appointment,
    [text, `👤 ${escapeHtml(appointment.client.name)} · ${escapeHtml(appointment.client.phone)}`].join(
      '\n',
    ),
  )

  const previous = previousMasterTelegramId?.toString() ?? ''
  const current = appointment.master.user?.telegramId?.toString() ?? ''
  if (previous && previous !== current && previous !== appointment.client.telegramId.toString()) {
    await sendMessageSafe(
      previous,
      [
        '🔄 <b>Запись больше не в вашем расписании</b>',
        '',
        `Было: ${escapeHtml(wasWhen)}`,
        `👤 ${escapeHtml(appointment.client.name)} · ${escapeHtml(appointment.client.phone)}`,
      ].join('\n'),
    )
  }
}

export async function notifyUpdated(
  appointment: NotifiableAppointment,
  settings: SalonSettings,
): Promise<void> {
  const text = ['✏️ <b>Запись изменена</b>', '', summary(appointment, settings)].join('\n')
  await sendMessageSafe(appointment.client.telegramId, text)
  await notifyStaff(
    appointment,
    [text, `👤 ${escapeHtml(appointment.client.name)} · ${escapeHtml(appointment.client.phone)}`].join(
      '\n',
    ),
  )
}

/** Напоминание за 24 часа или за 2 часа. */
export async function notifyReminder(
  appointment: NotifiableAppointment,
  settings: SalonSettings,
  hours: 24 | 2,
): Promise<void> {
  const header =
    hours === 24 ? '⏰ <b>Напоминание: запись завтра</b>' : '⏰ <b>Напоминание: запись через 2 часа</b>'
  await sendMessageSafe(
    appointment.client.telegramId,
    [header, '', summary(appointment, settings)].join('\n'),
  )
}

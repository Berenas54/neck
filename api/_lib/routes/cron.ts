import { env } from '../env'
import { forbidden, notFound, requireMethod, type RouteContext } from '../http'
import { notifyInclude, notifyReminder } from '../notify'
import { prisma } from '../prisma'
import { getSettings } from '../settings'

const HOUR = 3600000

/**
 * Напоминания за 24 и за 2 часа. Вызывается GitHub Actions раз в час.
 *
 * Окна намеренно шире одного часа: если запуск был пропущен, напоминание
 * всё равно уйдёт. От дублей защищает NotificationLog с уникальным
 * ограничением (appointmentId, kind).
 */
async function sendReminders(): Promise<unknown> {
  const settings = await getSettings()
  const now = new Date()

  const candidates = await prisma.appointment.findMany({
    where: {
      status: 'BOOKED',
      startAt: { gt: now, lt: new Date(now.getTime() + 24.5 * HOUR) },
    },
    include: { ...notifyInclude, notifications: { select: { kind: true } } },
    orderBy: { startAt: 'asc' },
  })

  let sent24 = 0
  let sent2 = 0

  for (const appointment of candidates) {
    const hoursLeft = (appointment.startAt.getTime() - now.getTime()) / HOUR
    const alreadySent = new Set(appointment.notifications.map((item) => item.kind))

    if (hoursLeft > 2 && !alreadySent.has('REMINDER_24H')) {
      await notifyReminder(appointment, settings, 24)
      await prisma.notificationLog.createMany({
        data: [{ appointmentId: appointment.id, kind: 'REMINDER_24H' }],
        skipDuplicates: true,
      })
      sent24 += 1
      continue
    }

    if (hoursLeft <= 2.5 && !alreadySent.has('REMINDER_2H')) {
      await notifyReminder(appointment, settings, 2)
      await prisma.notificationLog.createMany({
        data: [
          { appointmentId: appointment.id, kind: 'REMINDER_2H' },
          // Если до записи меньше двух часов, напоминание за сутки уже неактуально.
          { appointmentId: appointment.id, kind: 'REMINDER_24H' },
        ],
        skipDuplicates: true,
      })
      sent2 += 1
    }
  }

  return { checked: candidates.length, sent24, sent2, at: now.toISOString() }
}

export async function handleCron(ctx: RouteContext, segments: string[]): Promise<unknown> {
  requireMethod(ctx, 'POST', 'GET')

  const provided =
    (typeof ctx.req.headers['x-cron-secret'] === 'string'
      ? ctx.req.headers['x-cron-secret']
      : undefined) ?? ctx.query.get('secret') ?? undefined

  if (!env.cronSecret || provided !== env.cronSecret) {
    throw forbidden('Неверный секрет планировщика')
  }

  if (segments[0] === 'reminders') return sendReminders()
  throw notFound('Неизвестная задача планировщика')
}

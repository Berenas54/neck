import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>

function botToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^["']|["']$/g, '')
}

async function sendTg(chatId: string, text: string): Promise<void> {
  const token = botToken()
  if (!token) return
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      }),
    })
  } catch {
    // клиент мог заблокировать бота
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const provided =
      (typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'] : '') ||
      (typeof req.query.secret === 'string' ? req.query.secret : '')
    const expected = process.env.CRON_SECRET ?? ''
    if (!expected || provided !== expected) {
      res.status(403).json({ error: 'error', message: 'Неверный секрет планировщика' })
      return
    }
    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      res.status(500).json({ error: 'error', message: 'DATABASE_URL не задан' })
      return
    }

    const sql = neon(dbUrl) as unknown as Sql
    const now = new Date()
    const horizon = new Date(now.getTime() + 24.5 * 3600000).toISOString()
    const rows = (await sql`
      SELECT a.id, a."startAt", u."telegramId" AS "clientTelegramId",
             m.name AS "masterName", a."totalPriceKopecks", a."totalDurationMin"
      FROM "Appointment" a
      JOIN "User" u ON u.id = a."clientId"
      JOIN "Master" m ON m.id = a."masterId"
      WHERE a.status = 'BOOKED' AND a."startAt" > NOW() AND a."startAt" < ${horizon}
      ORDER BY a."startAt"
    `) as Array<{
      id: string
      startAt: string | Date
      clientTelegramId: string | number | bigint
      masterName: string
      totalPriceKopecks: number
      totalDurationMin: number
    }>

    if (rows.length === 0) {
      res.status(200).json({ checked: 0, sent24: 0, sent2: 0, at: now.toISOString() })
      return
    }

    const logs = (await sql`
      SELECT "appointmentId", kind FROM "NotificationLog"
      WHERE "appointmentId" = ANY(${rows.map((row) => row.id)})
    `) as Array<{ appointmentId: string; kind: string }>
    const sent = new Map<string, Set<string>>()
    for (const log of logs) {
      const set = sent.get(log.appointmentId) ?? new Set<string>()
      set.add(log.kind)
      sent.set(log.appointmentId, set)
    }

    let sent24 = 0
    let sent2 = 0
    for (const row of rows) {
      const hoursLeft = (new Date(row.startAt).getTime() - now.getTime()) / 3600000
      const already = sent.get(row.id) ?? new Set<string>()
      const when = new Date(row.startAt).toLocaleString('ru-BY', { timeZone: 'Europe/Minsk' })
      const text = [`🗓 <b>${when}</b>`, `💅 Мастер: ${row.masterName}`].join('\n')

      if (hoursLeft > 2 && !already.has('REMINDER_24H')) {
        await sendTg(String(row.clientTelegramId), `⏰ <b>Напоминание: запись завтра</b>\n\n${text}`)
        await sql`INSERT INTO "NotificationLog" (id, "appointmentId", kind, "sentAt") VALUES (${crypto.randomUUID()}, ${row.id}, 'REMINDER_24H', NOW()) ON CONFLICT ("appointmentId", kind) DO NOTHING`
        sent24 += 1
        continue
      }
      if (hoursLeft <= 2.5 && !already.has('REMINDER_2H')) {
        await sendTg(String(row.clientTelegramId), `⏰ <b>Напоминание: запись через 2 часа</b>\n\n${text}`)
        await sql`INSERT INTO "NotificationLog" (id, "appointmentId", kind, "sentAt") VALUES (${crypto.randomUUID()}, ${row.id}, 'REMINDER_2H', NOW()) ON CONFLICT ("appointmentId", kind) DO NOTHING`
        await sql`INSERT INTO "NotificationLog" (id, "appointmentId", kind, "sentAt") VALUES (${crypto.randomUUID()}, ${row.id}, 'REMINDER_24H', NOW()) ON CONFLICT ("appointmentId", kind) DO NOTHING`
        sent2 += 1
      }
    }

    res.status(200).json({ checked: rows.length, sent24, sent2, at: now.toISOString() })
  } catch (error) {
    const err = error as { message?: string }
    res.status(500).json({ error: 'error', message: err.message || String(error) })
  }
}

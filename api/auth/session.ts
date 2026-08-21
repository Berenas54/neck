import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { resolveTelegram } from './_telegram'

function json(res: VercelResponse, status: number, payload: unknown): void {
  res.status(status).json(payload)
}

function fail(res: VercelResponse, error: unknown): void {
  const err = error as { message?: string; status?: number; cause?: unknown }
  const cause = err.cause instanceof Error ? err.cause.message : undefined
  json(res, err.status ?? 500, {
    error: 'error',
    message: cause ? `${err.message}: ${cause}` : err.message || String(error),
  })
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      json(res, 500, { error: 'error', message: 'DATABASE_URL не задан на Vercel' })
      return
    }

    const telegram = await resolveTelegram(req)
    const sql = neon(dbUrl)
    const telegramId = telegram.id

    const users = await sql`
      SELECT u.id, u.name, u.phone, u.role, m.id AS "masterId"
      FROM "User" u
      LEFT JOIN "Master" m ON m."userId" = u.id
      WHERE u."telegramId" = ${telegramId}
    `
    let user = users[0] as
      | {
          id: string
          name: string
          phone: string
          role: 'USER' | 'WORKER' | 'ADMIN'
          masterId: string | null
        }
      | undefined

    const adminIds = (process.env.ADMIN_TELEGRAM_IDS ?? '')
      .split(/[,\s;]+/)
      .map((item) => item.trim())
    if (user && adminIds.includes(telegram.id) && user.role !== 'ADMIN') {
      await sql`UPDATE "User" SET role = 'ADMIN', "updatedAt" = NOW() WHERE id = ${user.id}`
      user = { ...user, role: 'ADMIN' }
    }

    const settingRows = await sql`SELECT * FROM "SalonSettings" WHERE id = 1`
    let settings = settingRows[0] as Record<string, unknown> | undefined
    if (!settings) {
      await sql`INSERT INTO "SalonSettings" (id) VALUES (1) ON CONFLICT (id) DO NOTHING`
      settings = (await sql`SELECT * FROM "SalonSettings" WHERE id = 1`)[0] as Record<string, unknown>
    }

    json(res, 200, {
      registered: Boolean(user),
      telegram: {
        id: telegram.id,
        firstName: telegram.firstName,
        lastName: telegram.lastName,
        username: telegram.username,
      },
      user: user
        ? {
            id: user.id,
            name: user.name,
            phone: user.phone,
            role: user.role,
            masterId: user.masterId,
          }
        : null,
      settings: {
        salonName: String(settings?.salonName ?? 'Салон красоты'),
        timezone: String(settings?.timezone ?? 'Europe/Minsk'),
        currency: String(settings?.currency ?? 'BYN'),
        bookingHorizonDays: Number(settings?.bookingHorizonDays ?? 30),
        minLeadTimeMinutes: Number(settings?.minLeadTimeMinutes ?? 60),
        clientCancelCutoffHours: Number(settings?.clientCancelCutoffHours ?? 2),
      },
    })
  } catch (error) {
    fail(res, error)
  }
}

import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { resolveTelegram } from '../_lib/telegram-verify'

type UserRow = {
  id: string
  name: string
  phone: string
  role: 'USER' | 'WORKER' | 'ADMIN'
  masterId: string | null
}

function json(res: VercelResponse, status: number, payload: unknown): void {
  res.status(status).json(payload)
}

function fail(res: VercelResponse, error: unknown): void {
  const err = error as { message?: string; status?: number }
  json(res, err.status ?? 500, {
    error: 'error',
    message: err.message || String(error),
  })
}

function isAdmin(telegramId: string): boolean {
  return (process.env.ADMIN_TELEGRAM_IDS ?? '')
    .split(/[,\s;]+/)
    .map((item) => item.trim())
    .includes(telegramId)
}

/**
 * Вход Mini App. Файл самодостаточный — тот же стиль, что рабочий /api/debug.
 * Не импортирует Prisma и файлы снаружи api/.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      json(res, 500, { error: 'error', message: 'DATABASE_URL не задан на Vercel' })
      return
    }

    const telegram = resolveTelegram(req)
    const sql = neon(dbUrl)

    let user = (
      await sql`
        SELECT u.id, u.name, u.phone, u.role, m.id AS "masterId"
        FROM "User" u
        LEFT JOIN "Master" m ON m."userId" = u.id
        WHERE u."telegramId" = ${telegram.id}::bigint
      `
    )[0] as UserRow | undefined

    if (user) {
      const admin = isAdmin(telegram.id)
      if (admin && user.role !== 'ADMIN') {
        await sql`UPDATE "User" SET role = 'ADMIN', "updatedAt" = NOW() WHERE id = ${user.id}`
        user = { ...user, role: 'ADMIN' }
      } else if (!admin && user.role === 'ADMIN') {
        const role = user.masterId ? 'WORKER' : 'USER'
        await sql`UPDATE "User" SET role = ${role}, "updatedAt" = NOW() WHERE id = ${user.id}`
        user = { ...user, role }
      }
    }

    let settings = (await sql`SELECT * FROM "SalonSettings" WHERE id = 1`)[0] as
      | {
          salonName: string
          timezone: string
          currency: string
          bookingHorizonDays: number
          minLeadTimeMinutes: number
          clientCancelCutoffHours: number
        }
      | undefined

    if (!settings) {
      await sql`INSERT INTO "SalonSettings" (id) VALUES (1) ON CONFLICT (id) DO NOTHING`
      settings = (await sql`SELECT * FROM "SalonSettings" WHERE id = 1`)[0] as unknown as typeof settings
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
        salonName: settings?.salonName ?? 'Салон красоты',
        timezone: settings?.timezone ?? 'Europe/Minsk',
        currency: settings?.currency ?? 'BYN',
        bookingHorizonDays: Number(settings?.bookingHorizonDays ?? 30),
        minLeadTimeMinutes: Number(settings?.minLeadTimeMinutes ?? 60),
        clientCancelCutoffHours: Number(settings?.clientCancelCutoffHours ?? 2),
      },
    })
  } catch (error) {
    fail(res, error)
  }
}

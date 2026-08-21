import { createHmac, timingSafeEqual } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

type TelegramUser = {
  id: string
  firstName: string
  lastName?: string
  username?: string
}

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

function readInitData(req: VercelRequest): string | null {
  const header = req.headers.authorization
  if (typeof header === 'string' && header.startsWith('tma ')) return header.slice(4).trim()
  const alt = req.headers['x-telegram-init-data']
  if (typeof alt === 'string' && alt.length > 0) return alt
  return null
}

function resolveTelegram(req: VercelRequest): TelegramUser {
  const initData = readInitData(req)
  const token = process.env.TELEGRAM_BOT_TOKEN ?? ''
  if (!initData) {
    const err = new Error('Требуется авторизация в Telegram') as Error & { status: number }
    err.status = 401
    throw err
  }
  if (!token) {
    const err = new Error('На сервере не задан TELEGRAM_BOT_TOKEN') as Error & { status: number }
    err.status = 401
    throw err
  }

  const params = new URLSearchParams(initData)
  const hash = params.get('hash')
  if (!hash) {
    const err = new Error('В данных Telegram нет подписи') as Error & { status: number }
    err.status = 401
    throw err
  }

  const pairs: string[] = []
  for (const [key, value] of params.entries()) {
    if (key === 'hash' || key === 'signature') continue
    pairs.push(`${key}=${value}`)
  }
  pairs.sort()
  const secretKey = createHmac('sha256', 'WebAppData').update(token).digest()
  const expected = createHmac('sha256', secretKey).update(pairs.join('\n')).digest('hex')
  const actualBuffer = Buffer.from(hash, 'hex')
  const expectedBuffer = Buffer.from(expected, 'hex')
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    const err = new Error('Подпись Telegram не совпадает') as Error & { status: number }
    err.status = 401
    throw err
  }

  const authDate = Number(params.get('auth_date') ?? 0)
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > 24 * 60 * 60) {
    const err = new Error('Сессия Telegram устарела, перезапустите приложение') as Error & {
      status: number
    }
    err.status = 401
    throw err
  }

  const raw = params.get('user')
  if (!raw) {
    const err = new Error('Telegram не передал данные пользователя') as Error & { status: number }
    err.status = 401
    throw err
  }
  const parsed = JSON.parse(raw) as {
    id?: number | string
    first_name?: string
    last_name?: string
    username?: string
  }
  return {
    id: String(parsed.id),
    firstName: parsed.first_name ?? 'Клиент',
    lastName: parsed.last_name,
    username: parsed.username,
  }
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

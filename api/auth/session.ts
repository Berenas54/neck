import { createHmac, timingSafeEqual } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

type TelegramUser = {
  id: string
  firstName: string
  lastName?: string
  username?: string
}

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

function botToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .replace(/^["']|["']$/g, '')
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value.replace(/\+/g, ' ')
  }
}

function hmacValid(dataCheckString: string, token: string, hash: string): boolean {
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const expected = createHmac('sha256', secret).update(dataCheckString).digest('hex')
  try {
    const a = Buffer.from(hash, 'hex')
    const b = Buffer.from(expected, 'hex')
    return a.length === b.length && timingSafeEqual(a, b)
  } catch {
    return false
  }
}

function readInitData(req: VercelRequest): string | null {
  const body = req.body
  if (body && typeof body === 'object' && typeof (body as { initData?: unknown }).initData === 'string') {
    const fromBody = (body as { initData: string }).initData.trim()
    if (fromBody) return fromBody
  }
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body) as { initData?: string }
      if (parsed.initData) return parsed.initData.trim()
    } catch {
      // ignore
    }
  }
  const header = req.headers['x-telegram-init-data']
  if (typeof header === 'string' && header.length > 0) return safeDecode(header)
  return null
}

function resolveTelegram(req: VercelRequest): TelegramUser {
  const initData = readInitData(req)
  const token = botToken()
  if (!initData) {
    const error = new Error('Требуется авторизация в Telegram') as Error & { status: number }
    error.status = 401
    throw error
  }
  if (!token) {
    const error = new Error('На сервере не задан TELEGRAM_BOT_TOKEN') as Error & { status: number }
    error.status = 401
    throw error
  }

  const map = new Map<string, string>()
  for (const part of initData.split('&')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    map.set(safeDecode(part.slice(0, index)), safeDecode(part.slice(index + 1)))
  }
  const hash = map.get('hash')
  if (!hash) {
    const error = new Error('В данных Telegram нет подписи') as Error & { status: number }
    error.status = 401
    throw error
  }

  const keys = [...map.keys()].filter((key) => key !== 'hash')
  const variants = [keys.filter((key) => key !== 'signature'), keys]
  const ok = variants.some((list) => {
    const dataCheckString = list
      .slice()
      .sort()
      .map((key) => `${key}=${map.get(key)}`)
      .join('\n')
    return hmacValid(dataCheckString, token, hash)
  })
  if (!ok) {
    const error = new Error(
      'Подпись Telegram не совпадает. TELEGRAM_BOT_TOKEN на Vercel должен быть от этого же бота. После смены токена нажмите Redeploy.',
    ) as Error & { status: number }
    error.status = 401
    throw error
  }

  const raw = map.get('user')
  if (!raw) {
    const error = new Error('Telegram не передал данные пользователя') as Error & { status: number }
    error.status = 401
    throw error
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

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      json(res, 500, { error: 'error', message: 'DATABASE_URL не задан на Vercel' })
      return
    }

    const telegram = resolveTelegram(req)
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

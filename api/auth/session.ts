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
  const err = error as { message?: string; status?: number }
  json(res, err.status ?? 500, {
    error: 'error',
    message: err.message || String(error),
  })
}

function botToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '')
}

function decodeB64(value: string): string | null {
  try {
    const text = Buffer.from(value, 'base64').toString('utf8')
    return text.includes('hash=') ? text : null
  } catch {
    return null
  }
}

function readInitData(req: VercelRequest): string | null {
  const raw = req.body
  const body =
    typeof raw === 'string'
      ? (() => {
          try {
            return JSON.parse(raw) as Record<string, unknown>
          } catch {
            return null
          }
        })()
      : raw && typeof raw === 'object'
        ? (raw as Record<string, unknown>)
        : null

  if (typeof body?.initDataB64 === 'string') {
    const decoded = decodeB64(body.initDataB64.trim())
    if (decoded) return decoded
  }
  if (typeof body?.initData === 'string' && body.initData.trim()) return body.initData.trim()

  const header = req.headers['x-telegram-init-data']
  if (typeof header !== 'string' || !header.trim()) return null
  const trimmed = header.trim()
  return decodeB64(trimmed) ?? trimmed
}

function hmacOk(initData: string, token: string): boolean {
  const params = new URLSearchParams(initData)
  const hash = params.get('hash')
  if (!hash) return false

  const withSignature: string[] = []
  const withoutSignature: string[] = []
  params.forEach((value, key) => {
    if (key === 'hash') return
    const pair = `${key}=${value}`
    withSignature.push(pair)
    if (key !== 'signature') withoutSignature.push(pair)
  })
  withSignature.sort()
  withoutSignature.sort()

  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const match = (pairs: string[]) => {
    const expected = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex')
    try {
      const a = Buffer.from(hash, 'hex')
      const b = Buffer.from(expected, 'hex')
      return a.length === b.length && timingSafeEqual(a, b)
    } catch {
      return false
    }
  }
  return match(withoutSignature) || match(withSignature)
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
  if (!hmacOk(initData, token)) {
    const error = new Error(
      'Подпись Telegram не совпадает. TELEGRAM_BOT_TOKEN на Vercel должен быть от того же бота, из которого открыто приложение. После смены токена нажмите Redeploy.',
    ) as Error & { status: number }
    error.status = 401
    throw error
  }

  const raw = new URLSearchParams(initData).get('user')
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

    const users = await sql`
      SELECT u.id, u.name, u.phone, u.role, m.id AS "masterId"
      FROM "User" u
      LEFT JOIN "Master" m ON m."userId" = u.id
      WHERE u."telegramId" = ${telegram.id}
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

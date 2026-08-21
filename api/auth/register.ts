import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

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

function unauthorized(message: string): never {
  const err = new Error(message) as Error & { status: number }
  err.status = 401
  throw err
}

function readInitData(req: VercelRequest): string | null {
  const header = req.headers.authorization
  if (typeof header === 'string' && header.startsWith('tma ')) return header.slice(4).trim()
  const alt = req.headers['x-telegram-init-data']
  if (typeof alt === 'string' && alt.length > 0) return alt
  return null
}

function resolveTelegram(req: VercelRequest): {
  id: string
  firstName: string
  lastName?: string
  username?: string
} {
  const initData = readInitData(req)
  const token = process.env.TELEGRAM_BOT_TOKEN ?? ''
  if (!initData) unauthorized('Требуется авторизация в Telegram')
  if (!token) unauthorized('На сервере не задан TELEGRAM_BOT_TOKEN')

  const params = new URLSearchParams(initData)
  const hash = params.get('hash')
  if (!hash) unauthorized('В данных Telegram нет подписи')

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
    unauthorized('Подпись Telegram не совпадает')
  }

  const raw = params.get('user')
  if (!raw) unauthorized('Telegram не передал данные пользователя')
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

function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '')
  if (digits.startsWith('375')) return `+${digits}`
  if (digits.startsWith('80')) return `+375${digits.slice(2)}`
  if (digits.length === 9) return `+375${digits}`
  return digits ? `+${digits}` : ''
}

/**
 * Регистрация Mini App. Самодостаточный файл, без Prisma.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if ((req.method ?? '').toUpperCase() !== 'POST') {
      json(res, 405, { error: 'error', message: 'Метод не поддерживается' })
      return
    }

    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      json(res, 500, { error: 'error', message: 'DATABASE_URL не задан на Vercel' })
      return
    }

    const telegram = resolveTelegram(req)
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as {
      name?: string
      phone?: string
    } | null
    const name = (body?.name ?? '').trim()
    const phone = normalizePhone(body?.phone ?? '')
    if (name.length < 2) {
      json(res, 400, { error: 'bad_request', message: 'Введите имя' })
      return
    }
    if (!/^\+\d{10,15}$/.test(phone)) {
      json(res, 400, { error: 'bad_request', message: 'Проверьте номер телефона' })
      return
    }

    const adminIds = (process.env.ADMIN_TELEGRAM_IDS ?? '').split(/[,\s;]+/).map((item) => item.trim())
    const role = adminIds.includes(telegram.id) ? 'ADMIN' : 'USER'
    const sql = neon(dbUrl)

    const saved = (
      await sql`
        INSERT INTO "User" (id, "telegramId", username, name, phone, role, "createdAt", "updatedAt")
        VALUES (
          ${randomUUID()},
          ${telegram.id}::bigint,
          ${telegram.username ?? null},
          ${name},
          ${phone},
          ${role},
          NOW(),
          NOW()
        )
        ON CONFLICT ("telegramId") DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          username = EXCLUDED.username,
          "updatedAt" = NOW()
        RETURNING id, name, phone, role
      `
    )[0] as { id: string; name: string; phone: string; role: 'USER' | 'WORKER' | 'ADMIN' }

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
      registered: true,
      telegram: {
        id: telegram.id,
        firstName: telegram.firstName,
        lastName: telegram.lastName,
        username: telegram.username,
      },
      user: {
        id: saved.id,
        name: saved.name,
        phone: saved.phone,
        role: saved.role,
        masterId: null,
      },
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

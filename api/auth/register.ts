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

function readInitData(req: VercelRequest): string | null {
  const body = req.body
  if (body && typeof body === 'object' && typeof (body as { initData?: unknown }).initData === 'string') {
    return (body as { initData: string }).initData.trim()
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

function resolveTelegram(req: VercelRequest): {
  id: string
  firstName: string
  lastName?: string
  username?: string
} {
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
  const hash = map.get('hash') ?? ''
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const keys = [...map.keys()].filter((key) => key !== 'hash' && key !== 'signature')
  const dataCheckString = keys
    .sort()
    .map((key) => `${key}=${map.get(key)}`)
    .join('\n')
  const expected = createHmac('sha256', secret).update(dataCheckString).digest('hex')
  const a = Buffer.from(hash, 'hex')
  const b = Buffer.from(expected, 'hex')
  if (!hash || a.length !== b.length || !timingSafeEqual(a, b)) {
    const error = new Error(
      'Подпись Telegram не совпадает. TELEGRAM_BOT_TOKEN на Vercel должен быть от этого же бота.',
    ) as Error & { status: number }
    error.status = 401
    throw error
  }

  const parsed = JSON.parse(map.get('user') ?? '{}') as {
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

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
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

    const role = (process.env.ADMIN_TELEGRAM_IDS ?? '')
      .split(/[,\s;]+/)
      .map((item) => item.trim())
      .includes(telegram.id)
      ? 'ADMIN'
      : 'USER'
    const sql = neon(dbUrl)

    const saved = (
      await sql`
        INSERT INTO "User" (id, "telegramId", username, name, phone, role, "createdAt", "updatedAt")
        VALUES (
          ${randomUUID()},
          ${telegram.id},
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
    )[0] as { id: string; name: string; phone: string; role: string }

    json(res, 200, {
      registered: true,
      telegram,
      user: {
        id: saved.id,
        name: saved.name,
        phone: saved.phone,
        role: saved.role,
        masterId: null,
      },
      settings: {
        salonName: 'Салон красоты',
        timezone: 'Europe/Minsk',
        currency: 'BYN',
        bookingHorizonDays: 30,
        minLeadTimeMinutes: 60,
        clientCancelCutoffHours: 2,
      },
    })
  } catch (error) {
    fail(res, error)
  }
}

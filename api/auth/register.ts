import { createHmac, createPublicKey, randomUUID, timingSafeEqual, verify } from 'node:crypto'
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
  return decodeB64(header.trim()) ?? header.trim()
}

function hmacOk(initData: string, token: string): boolean {
  const params = new URLSearchParams(initData)
  const hash = params.get('hash')
  if (!hash) return false
  const pairs: string[] = []
  params.forEach((value, key) => {
    if (key === 'hash' || key === 'signature') return
    pairs.push(`${key}=${value}`)
  })
  pairs.sort()
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const expected = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex')
  try {
    const a = Buffer.from(hash, 'hex')
    const b = Buffer.from(expected, 'hex')
    return a.length === b.length && timingSafeEqual(a, b)
  } catch {
    return false
  }
}

function ed25519Ok(initData: string, botId: string): boolean {
  try {
    const params = new URLSearchParams(initData)
    const signature = params.get('signature')
    if (!signature || !botId) return false
    const pairs: string[] = []
    params.forEach((value, key) => {
      if (key === 'hash' || key === 'signature') return
      pairs.push(`${key}=${value}`)
    })
    pairs.sort()
    const payload = Buffer.from(`${botId}:WebAppData\n${pairs.join('\n')}`)
    const normalized = signature.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const sig = Buffer.from(padded, 'base64')
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from('302a300506032b6570032100', 'hex'),
        Buffer.from('e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d', 'hex'),
      ]),
      format: 'der',
      type: 'spki',
    })
    return verify(null, payload, key, sig)
  } catch {
    return false
  }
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
  const botId = token.includes(':') ? token.slice(0, token.indexOf(':')) : ''
  if (!hmacOk(initData, token) && !ed25519Ok(initData, botId)) {
    const error = new Error('Подпись Telegram не совпадает') as Error & { status: number }
    error.status = 401
    throw error
  }
  const parsed = JSON.parse(new URLSearchParams(initData).get('user') ?? '{}') as {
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

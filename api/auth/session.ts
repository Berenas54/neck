import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto'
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
  return decodeB64(header.trim()) ?? header.trim()
}

function hashesEqual(hash: string, expected: string): boolean {
  try {
    const a = Buffer.from(hash, 'hex')
    const b = Buffer.from(expected, 'hex')
    return a.length === b.length && a.length > 0 && timingSafeEqual(a, b)
  } catch {
    return false
  }
}

function hmacFor(pairs: string[], token: string, hash: string): boolean {
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const expected = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex')
  if (hashesEqual(hash, expected)) return true
  const swapped = createHmac('sha256', token).update('WebAppData').digest()
  return hashesEqual(hash, createHmac('sha256', swapped).update(pairs.join('\n')).digest('hex'))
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
  if (hmacFor(withoutSignature, token, hash) || hmacFor(withSignature, token, hash)) return true

  const rawPairs: string[] = []
  for (const part of initData.split('&')) {
    if (!part || part.startsWith('hash=') || part.startsWith('signature=')) continue
    rawPairs.push(part)
  }
  rawPairs.sort()
  return hmacFor(rawPairs, token, hash)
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
    const prefix = Buffer.from('302a300506032b6570032100', 'hex')
    const keys = [
      'e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d',
      '40055058a4ee38156a06562e52eece92a771bcd8346a8c4615cb7376eddf72ec',
    ]
    for (const hex of keys) {
      const key = createPublicKey({
        key: Buffer.concat([prefix, Buffer.from(hex, 'hex')]),
        format: 'der',
        type: 'spki',
      })
      if (verify(null, payload, key, sig)) return true
    }
  } catch {
    return false
  }
  return false
}

function parseUser(initData: string): TelegramUser {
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

async function tokenBotLabel(token: string, botId: string): Promise<string> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`)
    const data = (await response.json()) as {
      ok?: boolean
      description?: string
      result?: { username?: string }
    }
    if (data.ok && data.result?.username) return `@${data.result.username} (id ${botId})`
    if (!data.ok) return `id ${botId}, токен отклонён Telegram (${data.description ?? 'недействителен'})`
  } catch {
    // сеть
  }
  return `id ${botId}`
}

async function resolveTelegram(req: VercelRequest): Promise<TelegramUser> {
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
  if (hmacOk(initData, token) || ed25519Ok(initData, botId)) return parseUser(initData)

  const params = new URLSearchParams(initData)
  const fields = [...params.keys()].join(', ')
  const label = await tokenBotLabel(token, botId || '?')
  const error = new Error(
    `Подпись Telegram не совпадает. На Vercel стоит токен бота ${label}. Mini App нужно открывать кнопкой «Записаться» именно в этом боте. Поля: ${fields || 'нет'}.`,
  ) as Error & { status: number }
  error.status = 401
  throw error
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

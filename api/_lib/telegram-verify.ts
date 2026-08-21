import { createHmac, timingSafeEqual } from 'node:crypto'
import type { VercelRequest } from '@vercel/node'

export type TelegramUser = {
  id: string
  firstName: string
  lastName?: string
  username?: string
}

function botToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .replace(/^["']|["']$/g, '')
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

function parseRaw(initData: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of initData.split('&')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = safeDecode(part.slice(0, index))
    const value = safeDecode(part.slice(index + 1))
    if (key) map.set(key, value)
  }
  return map
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value.replace(/\+/g, ' ')
  }
}

function checkHash(initData: string, token: string): Map<string, string> | null {
  const map = parseRaw(initData)
  const hash = map.get('hash')
  if (!hash) return null

  const keys = [...map.keys()].filter((key) => key !== 'hash')
  const withoutSignature = keys.filter((key) => key !== 'signature')
  const variants = [withoutSignature, keys]

  for (const list of variants) {
    const dataCheckString = list
      .slice()
      .sort()
      .map((key) => `${key}=${map.get(key)}`)
      .join('\n')
    if (hmacValid(dataCheckString, token, hash)) return map
  }
  return null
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
      // не JSON
    }
  }

  const header = req.headers['x-telegram-init-data']
  if (typeof header === 'string' && header.length > 0) {
    return safeDecode(header)
  }

  const authorization = req.headers.authorization
  if (typeof authorization === 'string' && authorization.startsWith('tma ')) {
    return authorization.slice(4).trim()
  }
  return null
}

export function resolveTelegram(req: VercelRequest): TelegramUser {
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

  const map = checkHash(initData, token)
  if (!map) {
    const error = new Error(
      'Подпись Telegram не совпадает. Проверьте TELEGRAM_BOT_TOKEN на Vercel: он должен быть от того же бота, из которого открыто приложение. После смены токена сделайте Redeploy.',
    ) as Error & { status: number }
    error.status = 401
    throw error
  }

  const authDate = Number(map.get('auth_date') ?? 0)
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > 24 * 60 * 60) {
    const error = new Error('Сессия Telegram устарела, перезапустите приложение') as Error & {
      status: number
    }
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

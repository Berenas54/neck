import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto'
import type { VercelRequest } from '@vercel/node'

export type TelegramUser = {
  id: string
  firstName: string
  lastName?: string
  username?: string
}

const ED25519_PROD = 'e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d'
const ED25519_TEST = '40055058a4ee38156a06562e52eece92a771bcd8346a8c4615cb7376eddf72ec'
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export function botToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '')
}

function fail(message: string, status = 401): never {
  const error = new Error(message) as Error & { status: number }
  error.status = status
  throw error
}

function decodeB64(value: string): string | null {
  try {
    const buf = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    if (buf.length === 0) return null
    return buf.toString('utf8')
  } catch {
    return null
  }
}

function decodeQueryPart(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value.replace(/\+/g, ' ')
  }
}

export function readInitData(req: VercelRequest): string | null {
  const rawBody = req.body
  let body: Record<string, unknown> | null = null
  if (typeof rawBody === 'string') {
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>
    } catch {
      body = null
    }
  } else if (rawBody && typeof rawBody === 'object') {
    body = rawBody as Record<string, unknown>
  }

  if (typeof body?.initDataB64 === 'string' && body.initDataB64.trim()) {
    const decoded = decodeB64(body.initDataB64.trim())
    if (decoded?.includes('hash=')) return decoded
  }
  if (typeof body?.initData === 'string' && body.initData.trim()) {
    return body.initData.trim()
  }

  const header = req.headers['x-telegram-init-data']
  if (typeof header !== 'string' || header.length === 0) return null
  const trimmed = header.trim()
  if (!trimmed.includes('&')) {
    const asB64 = decodeB64(trimmed)
    if (asB64?.includes('hash=')) return asB64
  }
  if (trimmed.includes('%26') && !trimmed.includes('&')) {
    return decodeQueryPart(trimmed)
  }
  return trimmed
}

function pairsFromSearchParams(initData: string, skipSignature: boolean): { hash: string; pairs: string[] } {
  const params = new URLSearchParams(initData)
  const hash = params.get('hash') ?? ''
  const pairs: string[] = []
  params.forEach((value, key) => {
    if (key === 'hash') return
    if (skipSignature && key === 'signature') return
    pairs.push(`${key}=${value}`)
  })
  pairs.sort()
  return { hash, pairs }
}

function pairsFromRaw(initData: string, decodeValues: boolean, skipSignature: boolean): {
  hash: string
  pairs: string[]
} {
  const pairs: string[] = []
  let hash = ''
  for (const part of initData.split('&')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = decodeQueryPart(part.slice(0, index))
    const rawValue = part.slice(index + 1)
    const value = decodeValues ? decodeQueryPart(rawValue) : rawValue
    if (key === 'hash') {
      hash = decodeValues ? value : decodeQueryPart(rawValue)
      continue
    }
    if (skipSignature && key === 'signature') continue
    pairs.push(`${key}=${value}`)
  }
  pairs.sort()
  return { hash, pairs }
}

function hmacHex(dataCheckString: string, token: string, swapped: boolean): string {
  const secret = swapped
    ? createHmac('sha256', token).update('WebAppData').digest()
    : createHmac('sha256', 'WebAppData').update(token).digest()
  return createHmac('sha256', secret).update(dataCheckString).digest('hex')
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

function hmacValid(initData: string, token: string): boolean {
  const variants = [
    pairsFromSearchParams(initData, false),
    pairsFromSearchParams(initData, true),
    pairsFromRaw(initData, true, false),
    pairsFromRaw(initData, true, true),
    pairsFromRaw(initData, false, false),
    pairsFromRaw(initData, false, true),
  ]
  for (const variant of variants) {
    if (!variant.hash) continue
    const dataCheckString = variant.pairs.join('\n')
    if (hashesEqual(variant.hash, hmacHex(dataCheckString, token, false))) return true
    if (hashesEqual(variant.hash, hmacHex(dataCheckString, token, true))) return true
  }
  return false
}

function ed25519Key(hex: string) {
  return createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(hex, 'hex')]),
    format: 'der',
    type: 'spki',
  })
}

function signatureBuffer(signature: string): Buffer {
  const normalized = signature.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  return Buffer.from(padded, 'base64')
}

function ed25519Valid(initData: string, botId: string): boolean {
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
  const sig = signatureBuffer(signature)
  for (const hex of [ED25519_PROD, ED25519_TEST]) {
    try {
      if (verify(null, payload, ed25519Key(hex), sig)) return true
    } catch {
      // ключ/подпись не принялись — пробуем следующий вариант
    }
  }
  return false
}

function parseUser(initData: string): TelegramUser {
  const params = new URLSearchParams(initData)
  const raw = params.get('user')
  if (!raw) fail('Telegram не передал данные пользователя')
  let parsed: {
    id?: number | string
    first_name?: string
    last_name?: string
    username?: string
  }
  try {
    parsed = JSON.parse(raw)
  } catch {
    fail('Не удалось разобрать данные пользователя Telegram')
  }
  if (parsed.id === undefined) fail('Telegram не передал идентификатор')
  return {
    id: String(parsed.id),
    firstName: parsed.first_name ?? 'Клиент',
    lastName: parsed.last_name,
    username: parsed.username,
  }
}

async function botUsername(token: string): Promise<string | null> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4000)
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: controller.signal,
    }).finally(() => clearTimeout(timer))
    const data = (await response.json()) as { ok?: boolean; result?: { username?: string } }
    if (data.ok && data.result?.username) return data.result.username
  } catch {
    // нет сети или токен мёртвый
  }
  return null
}

export async function resolveTelegram(req: VercelRequest): Promise<TelegramUser> {
  const initData = readInitData(req)
  const token = botToken()
  if (!initData) fail('Требуется авторизация в Telegram')
  if (!token) fail('На сервере не задан TELEGRAM_BOT_TOKEN')
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    fail(
      'TELEGRAM_BOT_TOKEN на Vercel выглядит неправильно. Вставьте токен из @BotFather без кавычек и пробелов, затем Redeploy.',
    )
  }

  const botId = token.slice(0, token.indexOf(':'))
  const hmacOk = hmacValid(initData, token)
  const signatureOk = ed25519Valid(initData, botId)
  if (hmacOk || signatureOk) return parseUser(initData)

  const username = await botUsername(token)
  const botLabel = username ? `@${username}` : `id ${botId}`
  const fields = [...new URLSearchParams(initData).keys()].join(', ')
  const hasSignature = new URLSearchParams(initData).has('signature')

  if (!hasSignature) {
    fail(
      `Подпись Telegram не совпадает. На Vercel стоит токен бота ${botLabel}. Откройте Mini App из этого бота или замените TELEGRAM_BOT_TOKEN на токен того бота, из которого заходите. После смены токена нажмите Redeploy.`,
    )
  }

  fail(
    `Подпись Telegram не совпадает. Приложение открыто не из бота ${botLabel}. Mini App нужно открывать кнопкой «Записаться» в том боте, чей токен указан на Vercel. Поля: ${fields || 'нет'}.`,
  )
}

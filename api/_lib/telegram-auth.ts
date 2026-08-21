import { createHmac, timingSafeEqual } from 'node:crypto'
import type { VercelRequest } from '@vercel/node'
import { env } from './env'
import { unauthorized } from './http'

const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60

export type TelegramUser = {
  id: bigint
  firstName: string
  lastName?: string
  username?: string
}

export function verifyInitData(initData: string, botToken: string): URLSearchParams {
  const params = new URLSearchParams(initData)
  const hash = params.get('hash')
  if (!hash) throw unauthorized('В данных Telegram нет подписи')

  const pairs: string[] = []
  for (const [key, value] of params.entries()) {
    if (key === 'hash' || key === 'signature') continue
    pairs.push(`${key}=${value}`)
  }
  pairs.sort()
  const dataCheckString = pairs.join('\n')

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest()
  const expected = createHmac('sha256', secretKey).update(dataCheckString).digest('hex')

  const actualBuffer = Buffer.from(hash, 'hex')
  const expectedBuffer = Buffer.from(expected, 'hex')
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    throw unauthorized('Подпись Telegram не совпадает')
  }

  const authDate = Number(params.get('auth_date') ?? 0)
  const ageSeconds = Math.floor(Date.now() / 1000) - authDate
  if (!authDate || ageSeconds > INIT_DATA_MAX_AGE_SECONDS) {
    throw unauthorized('Сессия Telegram устарела, перезапустите приложение')
  }

  return params
}

function parseTelegramUser(params: URLSearchParams): TelegramUser {
  const raw = params.get('user')
  if (!raw) throw unauthorized('Telegram не передал данные пользователя')
  let parsed: {
    id?: number | string
    first_name?: string
    last_name?: string
    username?: string
  }
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw unauthorized('Не удалось разобрать данные пользователя Telegram')
  }
  if (parsed.id === undefined) throw unauthorized('Telegram не передал идентификатор')
  return {
    id: BigInt(parsed.id),
    firstName: parsed.first_name ?? 'Клиент',
    lastName: parsed.last_name,
    username: parsed.username,
  }
}

export function readInitData(req: VercelRequest): string | null {
  const header = req.headers.authorization
  if (typeof header === 'string' && header.startsWith('tma ')) return header.slice(4).trim()
  const alt = req.headers['x-telegram-init-data']
  if (typeof alt === 'string' && alt.length > 0) return alt
  return null
}

/** Только Telegram, без базы и Prisma. */
export function resolveTelegram(req: VercelRequest): TelegramUser {
  const initData = readInitData(req)
  if (initData) {
    if (!env.botToken) throw unauthorized('На сервере не задан TELEGRAM_BOT_TOKEN')
    return parseTelegramUser(verifyInitData(initData, env.botToken))
  }
  if (env.allowDevAuth) {
    const devHeader = req.headers['x-dev-telegram-id']
    const devId = (typeof devHeader === 'string' ? devHeader : '') || env.devTelegramId
    if (/^\d+$/.test(devId)) {
      return { id: BigInt(devId), firstName: 'Разработчик', username: 'dev' }
    }
  }
  throw unauthorized()
}

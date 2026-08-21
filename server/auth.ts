import { createHmac, timingSafeEqual } from 'node:crypto'
import { env, isAdminTelegramId } from './env'
import type { User } from './models'
import { forbidden, unauthorized, type RouteContext } from './http'
import { prisma } from './prisma'

/** Данные Telegram initData валидны сутки — дальше клиент перезагружает Mini App. */
const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60

export type TelegramUser = {
  id: bigint
  firstName: string
  lastName?: string
  username?: string
}

export type AuthContext = {
  telegram: TelegramUser
  user: User | null
}

/**
 * Проверка подписи initData по алгоритму Telegram:
 *   secret = HMAC_SHA256("WebAppData" -> key, botToken)
 *   hash   = HMAC_SHA256(secret -> key, dataCheckString)
 */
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

function readInitData(ctx: RouteContext): string | null {
  const header = ctx.req.headers.authorization
  if (header && header.startsWith('tma ')) return header.slice(4).trim()
  const alt = ctx.req.headers['x-telegram-init-data']
  if (typeof alt === 'string' && alt.length > 0) return alt
  return null
}

/** Достать пользователя Telegram из запроса. Ничего не создаёт в базе. */
export async function resolveAuth(ctx: RouteContext): Promise<AuthContext> {
  let telegram: TelegramUser | null = null

  const initData = readInitData(ctx)
  if (initData) {
    if (!env.botToken) {
      throw unauthorized('На сервере не задан TELEGRAM_BOT_TOKEN')
    }
    telegram = parseTelegramUser(verifyInitData(initData, env.botToken))
  } else if (env.allowDevAuth) {
    // Локальная разработка вне Telegram.
    const devHeader = ctx.req.headers['x-dev-telegram-id']
    const devId = (typeof devHeader === 'string' ? devHeader : '') || env.devTelegramId
    if (/^\d+$/.test(devId)) {
      telegram = { id: BigInt(devId), firstName: 'Разработчик', username: 'dev' }
    }
  }

  if (!telegram) throw unauthorized()

  const user = await prisma.user.findUnique({ where: { telegramId: telegram.id } })

  // Список админов задаётся переменной окружения: роль подтягивается при входе.
  if (user) {
    const shouldBeAdmin = isAdminTelegramId(user.telegramId)
    if (shouldBeAdmin && user.role !== 'ADMIN') {
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { role: 'ADMIN' },
      })
      return { telegram, user: updated }
    }
    if (!shouldBeAdmin && user.role === 'ADMIN') {
      // Админа убрали из списка — понижаем до мастера или клиента.
      const master = await prisma.master.findUnique({ where: { userId: user.id } })
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { role: master ? 'WORKER' : 'USER' },
      })
      return { telegram, user: updated }
    }
  }

  return { telegram, user }
}

export function requireUser(auth: AuthContext): User {
  if (!auth.user) throw forbidden('Сначала завершите регистрацию')
  return auth.user
}

export function requireAdmin(auth: AuthContext): User {
  const user = requireUser(auth)
  if (user.role !== 'ADMIN') throw forbidden('Раздел доступен только администратору')
  return user
}

/** Мастер, привязанный к текущему пользователю. Для админа возвращает null. */
export async function resolveMasterProfile(auth: AuthContext): Promise<string | null> {
  if (!auth.user) return null
  const master = await prisma.master.findUnique({
    where: { userId: auth.user.id },
    select: { id: true },
  })
  return master?.id ?? null
}

/** Доступ к управлению записями: админ — ко всем, мастер — только к своим. */
export async function requireManager(
  auth: AuthContext,
): Promise<{ user: User; isAdmin: boolean; masterId: string | null }> {
  const user = requireUser(auth)
  if (user.role === 'ADMIN') {
    return { user, isAdmin: true, masterId: await resolveMasterProfile(auth) }
  }
  const masterId = await resolveMasterProfile(auth)
  if (user.role === 'WORKER' && masterId) {
    return { user, isAdmin: false, masterId }
  }
  throw forbidden('Раздел доступен администратору и мастерам')
}

import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { isValidPhone, normalizePhone } from '../../lib/format'
import { env, isAdminTelegramId } from '../_lib/env'
import { badRequest, HttpError, sendError, sendJson } from '../_lib/http'
import { resolveTelegram } from '../_lib/telegram-auth'

type Sql = ReturnType<typeof neon>

type UserRow = {
  id: string
  name: string
  phone: string
  role: 'USER' | 'WORKER' | 'ADMIN'
}

type SettingsRow = {
  salonName: string
  timezone: string
  currency: string
  bookingHorizonDays: number
  minLeadTimeMinutes: number
  clientCancelCutoffHours: number
}

function getSql(): Sql {
  if (!env.databaseUrl) throw new Error('DATABASE_URL не задан на Vercel')
  return neon(env.databaseUrl)
}

async function getSettings(sql: Sql): Promise<SettingsRow> {
  const existing = (await sql`SELECT * FROM "SalonSettings" WHERE id = 1`) as SettingsRow[]
  if (existing[0]) return existing[0]
  await sql`INSERT INTO "SalonSettings" (id) VALUES (1) ON CONFLICT (id) DO NOTHING`
  const created = (await sql`SELECT * FROM "SalonSettings" WHERE id = 1`) as SettingsRow[]
  if (!created[0]) throw new Error('Не удалось создать настройки салона')
  return created[0]
}

async function findUser(sql: Sql, telegramId: bigint): Promise<(UserRow & { masterId: string | null }) | null> {
  const rows = (await sql`
    SELECT u.id, u.name, u.phone, u.role, m.id AS "masterId"
    FROM "User" u
    LEFT JOIN "Master" m ON m."userId" = u.id
    WHERE u."telegramId" = ${telegramId.toString()}::bigint
  `) as Array<UserRow & { masterId: string | null }>
  return rows[0] ?? null
}

async function buildSession(
  sql: Sql,
  telegram: ReturnType<typeof resolveTelegram>,
  user: (UserRow & { masterId: string | null }) | null,
) {
  const settings = await getSettings(sql)
  return {
    registered: Boolean(user),
    telegram: {
      id: telegram.id.toString(),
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
      salonName: settings.salonName,
      timezone: settings.timezone,
      currency: settings.currency,
      bookingHorizonDays: Number(settings.bookingHorizonDays),
      minLeadTimeMinutes: Number(settings.minLeadTimeMinutes),
      clientCancelCutoffHours: Number(settings.clientCancelCutoffHours),
    },
  }
}

function authAction(req: VercelRequest): string {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const parts = url.pathname.split('/').filter(Boolean)
  // /api/auth/session → session
  const idx = parts.indexOf('auth')
  return parts[idx + 1] ?? ''
}

/**
 * Вход и регистрация без Prisma: на Vercel Prisma-клиент роняет serverless-функцию.
 * Этот файл — отдельная функция, тот же стек, что и рабочий /api/debug.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const method = (req.method ?? 'GET').toUpperCase()
    const action = authAction(req)
    const sql = getSql()
    const telegram = resolveTelegram(req)

    if (action === 'session') {
      if (method !== 'POST' && method !== 'GET') {
        throw new HttpError(405, 'method_not_allowed', `Метод ${method} не поддерживается`)
      }
      let user = await findUser(sql, telegram.id)
      if (user) {
        const shouldBeAdmin = isAdminTelegramId(telegram.id)
        if (shouldBeAdmin && user.role !== 'ADMIN') {
          await sql`UPDATE "User" SET role = 'ADMIN', "updatedAt" = NOW() WHERE id = ${user.id}`
          user = { ...user, role: 'ADMIN' }
        } else if (!shouldBeAdmin && user.role === 'ADMIN') {
          const role = user.masterId ? 'WORKER' : 'USER'
          await sql`UPDATE "User" SET role = ${role}::"Role", "updatedAt" = NOW() WHERE id = ${user.id}`
          user = { ...user, role }
        }
      }
      sendJson(res, 200, await buildSession(sql, telegram, user))
      return
    }

    if (action === 'register') {
      if (method !== 'POST') {
        throw new HttpError(405, 'method_not_allowed', `Метод ${method} не поддерживается`)
      }
      const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as {
        name?: string
        phone?: string
      } | null
      const name = (body?.name ?? '').trim()
      const phoneRaw = (body?.phone ?? '').trim()
      if (name.length < 2) throw badRequest('Введите имя')
      if (!isValidPhone(phoneRaw)) throw badRequest('Проверьте номер телефона')
      const phone = normalizePhone(phoneRaw)
      const role = isAdminTelegramId(telegram.id) ? 'ADMIN' : 'USER'
      const id = randomUUID()

      const rows = (await sql`
        INSERT INTO "User" (id, "telegramId", username, name, phone, role, "createdAt", "updatedAt")
        VALUES (
          ${id},
          ${telegram.id.toString()}::bigint,
          ${telegram.username ?? null},
          ${name},
          ${phone},
          ${role}::"Role",
          NOW(),
          NOW()
        )
        ON CONFLICT ("telegramId") DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          username = EXCLUDED.username,
          "updatedAt" = NOW()
        RETURNING id, name, phone, role
      `) as UserRow[]

      const saved = rows[0]
      const user = saved ? { ...saved, masterId: null as string | null } : null
      if (user) {
        const linked = await findUser(sql, telegram.id)
        sendJson(res, 200, await buildSession(sql, telegram, linked ?? user))
        return
      }
      throw new Error('Не удалось сохранить профиль')
    }

    sendJson(res, 404, { error: 'not_found', message: `Неизвестный маршрут auth/${action}` })
  } catch (error) {
    sendError(res, error)
  }
}

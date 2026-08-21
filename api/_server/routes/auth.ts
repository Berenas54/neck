import { z } from 'zod'
import type { SessionResponse } from '../../../lib/api-types'
import { isValidPhone, normalizePhone } from '../../../lib/format'
import { resolveAuth, resolveMasterProfile, type AuthContext } from '../auth'
import { env, isAdminTelegramId } from '../env'
import type { SalonSettings } from '../models'
import { badRequest, notFound, readBody, requireMethod, type RouteContext } from '../http'
import { prisma } from '../prisma'
import { getSettings } from '../settings'

async function buildSession(
  auth: AuthContext,
  settings: SalonSettings,
): Promise<SessionResponse> {
  const masterId = await resolveMasterProfile(auth)
  return {
    registered: Boolean(auth.user),
    telegram: {
      id: auth.telegram.id.toString(),
      firstName: auth.telegram.firstName,
      lastName: auth.telegram.lastName,
      username: auth.telegram.username,
    },
    user: auth.user
      ? {
          id: auth.user.id,
          name: auth.user.name,
          phone: auth.user.phone,
          role: auth.user.role,
          masterId,
        }
      : null,
    settings: {
      salonName: settings.salonName,
      timezone: settings.timezone,
      currency: settings.currency,
      bookingHorizonDays: settings.bookingHorizonDays,
      minLeadTimeMinutes: settings.minLeadTimeMinutes,
      clientCancelCutoffHours: settings.clientCancelCutoffHours,
    },
  }
}

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Введите имя').max(80),
  phone: z.string().trim().min(6, 'Введите номер телефона'),
})

const linkSchema = z.object({
  code: z.string().trim().min(4).max(32),
})

export async function handleAuth(ctx: RouteContext, segments: string[]): Promise<unknown> {
  const [action] = segments

  if (action === 'session') {
    requireMethod(ctx, 'POST', 'GET')
    const auth = await resolveAuth(ctx)
    const settings = await getSettings()
    return buildSession(auth, settings)
  }

  if (action === 'register') {
    requireMethod(ctx, 'POST')
    const auth = await resolveAuth(ctx)
    const parsed = registerSchema.safeParse(readBody(ctx))
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? 'Проверьте введённые данные')
    }
    if (!isValidPhone(parsed.data.phone)) {
      throw badRequest('Проверьте номер телефона')
    }
    const phone = normalizePhone(parsed.data.phone)
    const role = isAdminTelegramId(auth.telegram.id) ? 'ADMIN' : 'USER'

    const user = await prisma.user.upsert({
      where: { telegramId: auth.telegram.id },
      update: {
        name: parsed.data.name,
        phone,
        username: auth.telegram.username ?? null,
      },
      create: {
        telegramId: auth.telegram.id,
        username: auth.telegram.username ?? null,
        name: parsed.data.name,
        phone,
        role,
      },
    })

    const settings = await getSettings()
    return buildSession({ ...auth, user }, settings)
  }

  if (action === 'link-master') {
    requireMethod(ctx, 'POST')
    const auth = await resolveAuth(ctx)
    if (!auth.user) throw badRequest('Сначала завершите регистрацию')
    const parsed = linkSchema.safeParse(readBody(ctx))
    if (!parsed.success) throw badRequest('Введите код привязки')

    const code = parsed.data.code.trim().toUpperCase()
    const master = await prisma.master.findUnique({ where: { linkCode: code } })
    if (!master) throw notFound('Код не найден')
    if (master.linkCodeExpiresAt && master.linkCodeExpiresAt.getTime() < Date.now()) {
      throw badRequest('Срок действия кода истёк, попросите админа выдать новый')
    }
    if (master.userId && master.userId !== auth.user.id) {
      throw badRequest('К этому мастеру уже привязан другой аккаунт')
    }

    await prisma.$transaction([
      prisma.master.update({
        where: { id: master.id },
        data: { userId: auth.user.id, linkCode: null, linkCodeExpiresAt: null },
      }),
      prisma.user.update({
        where: { id: auth.user.id },
        data: { role: isAdminTelegramId(auth.telegram.id) ? 'ADMIN' : 'WORKER' },
      }),
    ])

    const refreshed = await prisma.user.findUnique({ where: { id: auth.user.id } })
    const settings = await getSettings()
    return buildSession({ ...auth, user: refreshed }, settings)
  }

  if (action === 'dev-info') {
    // Помогает понять, включён ли режим разработки на сервере.
    requireMethod(ctx, 'GET')
    return { allowDevAuth: env.allowDevAuth }
  }

  throw notFound(`Неизвестный маршрут auth/${action ?? ''}`)
}

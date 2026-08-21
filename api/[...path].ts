import type { VercelRequest, VercelResponse } from '@vercel/node'
import { notFound, sendError, sendJson, type RouteContext } from './_server/http'
import { handleAdmin } from './_server/routes/admin'
import { handleAuth } from './_server/routes/auth'
import {
  handleCancelAppointment,
  handleCreateAppointments,
  handleDaySlots,
  handleMonthAvailability,
  handleMyAppointments,
  handleRescheduleAppointment,
} from './_server/routes/booking'
import { handleCatalog, handleMastersForServices } from './_server/routes/catalog'
import { handleCron } from './_server/routes/cron'
import { handleManage } from './_server/routes/manage'
import { handleTelegramWebhook } from './_server/routes/telegram'

/**
 * Единая точка входа для всего API.
 *
 * Vercel на бесплатном тарифе ограничивает число serverless-функций, поэтому
 * все маршруты обслуживает одна функция с простым роутером внутри.
 *
 * Путь приходит по-разному: `/api/auth/session`, `/auth/session`
 * или массив `req.query.path`. Нельзя слепо отрезать первый сегмент.
 */
function pathSegments(req: VercelRequest): { segments: string[]; query: URLSearchParams } {
  const rawUrl = req.url ?? '/'
  const url = new URL(rawUrl, 'http://localhost')
  const fromPath = url.pathname.split('/').filter(Boolean)
  const withoutApi = fromPath[0] === 'api' ? fromPath.slice(1) : fromPath

  const queryPath = req.query.path
  const fromCatchAll = Array.isArray(queryPath)
    ? queryPath
    : typeof queryPath === 'string'
      ? queryPath.split('/')
      : []

  const segments = (withoutApi.length > 0 ? withoutApi : fromCatchAll)
    .map((item) => String(item).trim())
    .filter(Boolean)

  return { segments, query: url.searchParams }
}

function buildContext(req: VercelRequest, res: VercelResponse): RouteContext {
  const { segments, query } = pathSegments(req)
  return {
    req,
    res,
    segments,
    method: (req.method ?? 'GET').toUpperCase(),
    query,
  }
}

async function route(ctx: RouteContext): Promise<unknown> {
  const [first, second, third] = ctx.segments

  switch (first) {
    case 'auth':
      return handleAuth(ctx, ctx.segments.slice(1))
    case 'catalog':
      return handleCatalog(ctx)
    case 'masters':
      return handleMastersForServices(ctx)
    case 'slots':
      return second === 'month' ? handleMonthAvailability(ctx) : handleDaySlots(ctx)
    case 'appointments': {
      if (!second) {
        return ctx.method === 'POST' ? handleCreateAppointments(ctx) : handleMyAppointments(ctx)
      }
      if (third === 'cancel') return handleCancelAppointment(ctx, second)
      if (third === 'reschedule') return handleRescheduleAppointment(ctx, second)
      throw notFound('Неизвестное действие с записью')
    }
    case 'manage':
      return handleManage(ctx, ctx.segments.slice(1))
    case 'admin':
      return handleAdmin(ctx, ctx.segments.slice(1))
    case 'telegram':
      if (second === 'webhook') return handleTelegramWebhook(ctx)
      throw notFound('Неизвестный маршрут Telegram')
    case 'cron':
      return handleCron(ctx, ctx.segments.slice(1))
    case 'health':
      return { ok: true, time: new Date().toISOString() }
    default:
      throw notFound(`Маршрут /api/${ctx.segments.join('/')} не найден`)
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const ctx = buildContext(req, res)
  try {
    const payload = await route(ctx)
    sendJson(res, 200, payload)
  } catch (error) {
    sendError(res, error)
  }
}

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { notFound, sendError, sendJson, type RouteContext } from '../server/http'
import { handleAdmin } from '../server/routes/admin'
import { handleAuth } from '../server/routes/auth'
import {
  handleCancelAppointment,
  handleCreateAppointments,
  handleDaySlots,
  handleMonthAvailability,
  handleMyAppointments,
  handleRescheduleAppointment,
} from '../server/routes/booking'
import { handleCatalog, handleMastersForServices } from '../server/routes/catalog'
import { handleCron } from '../server/routes/cron'
import { handleManage } from '../server/routes/manage'
import { handleTelegramWebhook } from '../server/routes/telegram'

/**
 * Единственная serverless-функция. Все /api/* сюда реврайтятся (см. vercel.json),
 * потому что Vite-проект на Vercel часто не подхватывает api/[...path].ts.
 */
function pathSegments(req: VercelRequest): { segments: string[]; query: URLSearchParams } {
  const rawUrl = req.url ?? '/'
  const url = new URL(rawUrl, 'http://localhost')

  const routeParam = req.query.route
  const fromRewrite = Array.isArray(routeParam)
    ? routeParam.join('/')
    : typeof routeParam === 'string'
      ? routeParam
      : ''

  const fromPath = url.pathname.split('/').filter(Boolean)
  const withoutApi = fromPath[0] === 'api' ? fromPath.slice(1) : fromPath

  const source = fromRewrite || withoutApi.join('/')
  const segments = source
    .split('/')
    .map((item) => item.trim())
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

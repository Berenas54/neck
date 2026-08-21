import type { VercelRequest, VercelResponse } from '@vercel/node'

export class HttpError extends Error {
  status: number
  code: string
  details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, 'bad_request', message, details)
export const unauthorized = (message = 'Требуется авторизация в Telegram') =>
  new HttpError(401, 'unauthorized', message)
export const forbidden = (message = 'Недостаточно прав') =>
  new HttpError(403, 'forbidden', message)
export const notFound = (message = 'Не найдено') => new HttpError(404, 'not_found', message)
export const conflict = (message: string, details?: unknown) =>
  new HttpError(409, 'conflict', message, details)

export type RouteContext = {
  req: VercelRequest
  res: VercelResponse
  segments: string[]
  method: string
  query: URLSearchParams
}

export function sendJson(res: VercelResponse, status: number, payload: unknown): void {
  res.status(status)
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.send(JSON.stringify(payload, jsonReplacer))
}

/** BigInt из Prisma не сериализуется штатно. */
function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value
}

export function sendError(res: VercelResponse, error: unknown): void {
  if (error instanceof HttpError) {
    sendJson(res, error.status, {
      error: error.code,
      message: error.message,
      details: error.details,
    })
    return
  }
  console.error('Необработанная ошибка API:', error)
  const err = error as { message?: string; cause?: unknown }
  const cause =
    err.cause instanceof Error ? err.cause.message : typeof err.cause === 'string' ? err.cause : undefined
  const message = error instanceof Error ? error.message : 'Внутренняя ошибка сервера'
  sendJson(res, 500, {
    error: 'internal_error',
    message: cause ? `${message}: ${cause}` : message,
  })
}

export function requireMethod(ctx: RouteContext, ...allowed: string[]): void {
  if (!allowed.includes(ctx.method)) {
    throw new HttpError(405, 'method_not_allowed', `Метод ${ctx.method} не поддерживается`)
  }
}

export function readBody<T>(ctx: RouteContext): T {
  const body = ctx.req.body
  if (body === undefined || body === null || body === '') return {} as T
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as T
    } catch {
      throw badRequest('Некорректный JSON в теле запроса')
    }
  }
  return body as T
}

export function queryString(ctx: RouteContext, key: string): string | undefined {
  const value = ctx.query.get(key)
  return value === null || value === '' ? undefined : value
}

export function queryList(ctx: RouteContext, key: string): string[] {
  const single = ctx.query.get(key)
  const many = ctx.query.getAll(key)
  const source = many.length > 1 ? many : single ? [single] : []
  return source
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter(Boolean)
}

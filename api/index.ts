import type { VercelRequest, VercelResponse } from '@vercel/node'

function errorPayload(error: unknown) {
  const err = error as { message?: string; stack?: string; code?: string; cause?: unknown }
  const cause =
    err?.cause instanceof Error
      ? err.cause.message
      : typeof err?.cause === 'string'
        ? err.cause
        : undefined
  return {
    error: 'boot_error',
    message: err?.message || String(error),
    code: err?.code,
    cause,
    stack: err?.stack,
  }
}

/**
 * Тонкая обёртка: Prisma и маршруты грузятся внутри запроса.
 * Если клиент базы падает при импорте, клиент получит JSON с текстом ошибки,
 * а не пустой 500 от платформы.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const { handleApi } = await import('../server/router')
    await handleApi(req, res)
  } catch (error) {
    if (res.headersSent) return
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(errorPayload(error)))
  }
}

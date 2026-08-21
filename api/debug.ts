import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

/**
 * Диагностика без Prisma: только HTTP-запрос в Neon.
 * Откройте /api/debug в браузере.
 */
export default async function handler(_req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const url = process.env.DATABASE_URL
    if (!url) {
      res.status(500).json({ ok: false, db: false, message: 'DATABASE_URL не задан на Vercel' })
      return
    }
    const sql = neon(url)
    await sql`SELECT 1`
    res.status(200).json({ ok: true, db: true, via: 'neon-http' })
  } catch (error) {
    const err = error as { message?: string; stack?: string; code?: string }
    res.status(500).json({
      ok: false,
      db: false,
      message: err?.message || String(error),
      code: err?.code,
      stack: err?.stack,
    })
  }
}

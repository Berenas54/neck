import type { VercelRequest, VercelResponse } from '@vercel/node'

/** Диагностика базы: откройте /api/debug в браузере. */
export default async function handler(_req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const { prisma } = await import('../server/prisma')
    await prisma.$queryRaw`SELECT 1`
    res.status(200).json({ ok: true, db: true })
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

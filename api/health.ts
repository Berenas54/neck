import type { VercelRequest, VercelResponse } from '@vercel/node'

/** Проверка, что serverless-функции на Vercel вообще поднимаются (без Prisma). */
export default function handler(_req: VercelRequest, res: VercelResponse): void {
  res.status(200).json({ ok: true, time: new Date().toISOString() })
}

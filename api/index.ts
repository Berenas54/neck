import type { VercelRequest, VercelResponse } from '@vercel/node'
import { handleApi } from './_lib/router'

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  await handleApi(req, res)
}

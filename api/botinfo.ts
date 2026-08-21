import type { VercelRequest, VercelResponse } from '@vercel/node'

/**
 * Кто сейчас прописан в TELEGRAM_BOT_TOKEN на Vercel.
 * Откройте /api/botinfo в браузере — токен не показывается.
 */
export default async function handler(_req: VercelRequest, res: VercelResponse): Promise<void> {
  const token = (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '')

  if (!token) {
    res.status(200).json({ ok: false, message: 'TELEGRAM_BOT_TOKEN на Vercel не задан' })
    return
  }

  const botId = token.includes(':') ? token.slice(0, token.indexOf(':')) : null
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`)
    const data = (await response.json()) as {
      ok?: boolean
      description?: string
      result?: { username?: string; first_name?: string; id?: number }
    }
    if (!data.ok || !data.result) {
      res.status(200).json({
        ok: false,
        botId,
        message: 'Токен недействителен. Вставьте актуальный из @BotFather (Production) и нажмите Redeploy.',
        telegram: data.description ?? null,
      })
      return
    }
    res.status(200).json({
      ok: true,
      botId: String(data.result.id ?? botId),
      username: data.result.username ? `@${data.result.username}` : null,
      name: data.result.first_name ?? null,
    })
  } catch (error) {
    const err = error as { message?: string }
    res.status(500).json({ ok: false, botId, message: err.message || String(error) })
  }
}

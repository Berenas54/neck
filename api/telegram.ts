import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>

function botToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '')
}

async function sendTg(chatId: number | string, text: string, keyboard?: unknown): Promise<void> {
  const token = botToken()
  if (!token) return
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      reply_markup: keyboard,
    }),
  })
}

function appKeyboard(): unknown {
  const appUrl = (process.env.PUBLIC_APP_URL ?? '').replace(/\/+$/, '')
  if (!appUrl.startsWith('https://')) return undefined
  return { inline_keyboard: [[{ text: 'Записаться', web_app: { url: appUrl } }]] }
}

async function linkByCode(sql: Sql, telegramId: string, code: string): Promise<string> {
  const masters = (await sql`
    SELECT id, name, "userId", "linkCodeExpiresAt" FROM "Master" WHERE "linkCode" = ${code}
  `) as Array<{ id: string; name: string; userId: string | null; linkCodeExpiresAt: string | Date | null }>
  const master = masters[0]
  if (!master) return 'Такой код не найден. Проверьте его у администратора.'
  if (master.linkCodeExpiresAt && new Date(master.linkCodeExpiresAt).getTime() < Date.now()) {
    return 'Срок действия кода истёк. Попросите администратора выдать новый.'
  }
  const users = (await sql`SELECT id FROM "User" WHERE "telegramId" = ${telegramId}`) as Array<{ id: string }>
  const user = users[0]
  if (!user) return 'Сначала откройте приложение и завершите регистрацию, затем отправьте код снова.'
  if (master.userId && master.userId !== user.id) return 'К этому мастеру уже привязан другой аккаунт.'
  const adminIds = (process.env.ADMIN_TELEGRAM_IDS ?? '').split(/[,\s;]+/).map((item) => item.trim())
  const role = adminIds.includes(telegramId) ? 'ADMIN' : 'WORKER'
  await sql`UPDATE "Master" SET "userId" = ${user.id}, "linkCode" = NULL, "linkCodeExpiresAt" = NULL, "updatedAt" = NOW() WHERE id = ${master.id}`
  await sql`UPDATE "User" SET role = ${role}, "updatedAt" = NOW() WHERE id = ${user.id}`
  return `Готово! Аккаунт привязан к мастеру ${master.name}. Откройте приложение — появится раздел «Мои записи».`
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if ((req.method ?? '').toUpperCase() !== 'POST') {
      res.status(405).json({ ok: false, message: 'Метод не поддерживается' })
      return
    }
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? ''
    if (secret) {
      const provided = req.headers['x-telegram-bot-api-secret-token']
      if (provided !== secret) {
        res.status(403).json({ ok: false, message: 'Неверный секрет webhook' })
        return
      }
    }

    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as {
      message?: { text?: string; chat?: { id: number }; from?: { id: number } }
    } | null
    const message = body?.message
    if (!message?.chat?.id) {
      res.status(200).json({ ok: true })
      return
    }

    const keyboard = appKeyboard()
    const text = (message.text ?? '').trim()
    const chatId = message.chat.id

    if (text.startsWith('/start')) {
      await sendTg(
        chatId,
        'Здравствуйте! Это бот записи в салон.\n\nНажмите кнопку ниже, чтобы выбрать услугу, мастера и удобное время.',
        keyboard,
      )
      res.status(200).json({ ok: true })
      return
    }
    if (text.startsWith('/help')) {
      await sendTg(
        chatId,
        'Что умеет бот:\n• кнопка «Записаться» открывает приложение с записью\n• присылает подтверждение записи и напоминания\n\nМастерам: отправьте код привязки из шести символов, который выдал администратор.',
      )
      res.status(200).json({ ok: true })
      return
    }

    const rawCode = text.replace(/^\/code\s+/i, '').trim().toUpperCase()
    if (/^[A-Z0-9]{6}$/.test(rawCode) && message.from && process.env.DATABASE_URL) {
      const sql = neon(process.env.DATABASE_URL) as unknown as Sql
      await sendTg(chatId, await linkByCode(sql, String(message.from.id), rawCode))
      res.status(200).json({ ok: true })
      return
    }

    await sendTg(chatId, 'Чтобы записаться, откройте приложение кнопкой ниже.', keyboard)
    res.status(200).json({ ok: true })
  } catch (error) {
    const err = error as { message?: string }
    res.status(500).json({ ok: false, message: err.message || String(error) })
  }
}

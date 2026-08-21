import { Bot } from 'grammy'
import { env } from './env'

let cached: Bot | null = null

/** Экземпляр бота. Создаётся лениво — публичные эндпоинты работают и без токена. */
export function getBot(): Bot {
  if (!env.botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN не задан')
  }
  if (!cached) {
    cached = new Bot(env.botToken, {
      // В serverless нет смысла запрашивать getMe при каждом холодном старте.
      botInfo: undefined,
    })
  }
  return cached
}

export function isBotConfigured(): boolean {
  return Boolean(env.botToken)
}

/** Отправка сообщения, которая не валит запрос при блокировке бота клиентом. */
export async function sendMessageSafe(telegramId: bigint | string, text: string): Promise<void> {
  if (!isBotConfigured()) return
  try {
    await getBot().api.sendMessage(String(telegramId), text, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    })
  } catch (error) {
    console.warn(`Не удалось отправить сообщение ${telegramId}:`, error)
  }
}

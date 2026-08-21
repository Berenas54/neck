import 'dotenv/config'

/**
 * Одноразовая настройка бота: webhook, кнопка меню и список команд.
 *
 * Запуск: npm run bot:setup
 * Требует в .env: TELEGRAM_BOT_TOKEN, PUBLIC_APP_URL, TELEGRAM_WEBHOOK_SECRET
 */

const token = process.env.TELEGRAM_BOT_TOKEN
const appUrl = (process.env.PUBLIC_APP_URL ?? '').replace(/\/+$/, '')
const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? ''

if (!token) {
  console.error('Не задан TELEGRAM_BOT_TOKEN')
  process.exit(1)
}
if (!appUrl.startsWith('https://')) {
  console.error('PUBLIC_APP_URL должен быть https-адресом (Telegram не принимает http)')
  process.exit(1)
}

const api = `https://api.telegram.org/bot${token}`

async function call(method: string, payload: unknown): Promise<void> {
  const response = await fetch(`${api}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await response.json()) as { ok: boolean; description?: string }
  if (!data.ok) {
    throw new Error(`${method}: ${data.description ?? 'неизвестная ошибка'}`)
  }
  console.log(`${method}: готово`)
}

async function main(): Promise<void> {
  await call('setWebhook', {
    url: `${appUrl}/api/telegram/webhook`,
    secret_token: secret || undefined,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
  })

  await call('setChatMenuButton', {
    menu_button: {
      type: 'web_app',
      text: 'Записаться',
      web_app: { url: appUrl },
    },
  })

  await call('setMyCommands', {
    commands: [
      { command: 'start', description: 'Открыть запись' },
      { command: 'code', description: 'Привязать аккаунт мастера' },
      { command: 'help', description: 'Помощь' },
    ],
  })

  console.log('\nБот настроен. Webhook:', `${appUrl}/api/telegram/webhook`)
}

main().catch((error) => {
  console.error('Ошибка настройки бота:', error)
  process.exitCode = 1
})

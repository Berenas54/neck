function parseIdList(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(/[,\s;]+/)
    .map((item) => item.trim())
    .filter((item) => /^\d+$/.test(item))
}

export const env = {
  databaseUrl: process.env.DATABASE_URL ?? '',
  botToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
  publicAppUrl: (process.env.PUBLIC_APP_URL ?? '').replace(/\/+$/, ''),
  webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? '',
  cronSecret: process.env.CRON_SECRET ?? '',
  adminTelegramIds: parseIdList(process.env.ADMIN_TELEGRAM_IDS),
  allowDevAuth: process.env.ALLOW_DEV_AUTH === '1',
  devTelegramId: process.env.DEV_TELEGRAM_ID ?? '',
}

export function isAdminTelegramId(telegramId: bigint | string): boolean {
  return env.adminTelegramIds.includes(String(telegramId))
}

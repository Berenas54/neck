import { InlineKeyboard, type Bot } from 'grammy'
import { getBot, isBotConfigured } from '../bot'
import { env, isAdminTelegramId } from '../env'
import { forbidden, requireMethod, type RouteContext } from '../http'
import { prisma } from '../prisma'

let configured = false

const LINK_CODE_RE = /^[A-Z0-9]{6}$/

function openAppKeyboard(): InlineKeyboard | undefined {
  if (!env.publicAppUrl.startsWith('https://')) return undefined
  return new InlineKeyboard().webApp('Записаться', env.publicAppUrl)
}

async function tryLinkMaster(telegramId: bigint, code: string): Promise<string> {
  const master = await prisma.master.findUnique({ where: { linkCode: code } })
  if (!master) return 'Такой код не найден. Проверьте его у администратора.'
  if (master.linkCodeExpiresAt && master.linkCodeExpiresAt.getTime() < Date.now()) {
    return 'Срок действия кода истёк. Попросите администратора выдать новый.'
  }

  const user = await prisma.user.findUnique({ where: { telegramId } })
  if (!user) {
    return 'Сначала откройте приложение и завершите регистрацию, затем отправьте код снова.'
  }
  if (master.userId && master.userId !== user.id) {
    return 'К этому мастеру уже привязан другой аккаунт.'
  }

  await prisma.$transaction([
    prisma.master.update({
      where: { id: master.id },
      data: { userId: user.id, linkCode: null, linkCodeExpiresAt: null },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: { role: isAdminTelegramId(telegramId) ? 'ADMIN' : 'WORKER' },
    }),
  ])

  return `Готово! Аккаунт привязан к мастеру ${master.name}. Откройте приложение — появится раздел «Мои записи».`
}

function configureHandlers(bot: Bot): void {
  if (configured) return
  configured = true

  bot.command('start', async (context) => {
    const keyboard = openAppKeyboard()
    await context.reply(
      [
        'Здравствуйте! Это бот записи в салон.',
        '',
        'Нажмите кнопку ниже, чтобы выбрать услугу, мастера и удобное время.',
      ].join('\n'),
      keyboard ? { reply_markup: keyboard } : undefined,
    )
  })

  bot.command('help', async (context) => {
    await context.reply(
      [
        'Что умеет бот:',
        '• кнопка «Записаться» открывает приложение с записью',
        '• присылает подтверждение записи и напоминания',
        '',
        'Мастерам: отправьте код привязки из шести символов, который выдал администратор.',
      ].join('\n'),
    )
  })

  bot.command('code', async (context) => {
    const code = (context.match ?? '').trim().toUpperCase()
    if (!LINK_CODE_RE.test(code)) {
      await context.reply('Отправьте код в формате: /code ABC123')
      return
    }
    if (!context.from) return
    await context.reply(await tryLinkMaster(BigInt(context.from.id), code))
  })

  bot.on('message:text', async (context) => {
    const text = context.message.text.trim().toUpperCase()
    if (LINK_CODE_RE.test(text) && context.from) {
      await context.reply(await tryLinkMaster(BigInt(context.from.id), text))
      return
    }
    const keyboard = openAppKeyboard()
    await context.reply(
      'Чтобы записаться, откройте приложение кнопкой ниже.',
      keyboard ? { reply_markup: keyboard } : undefined,
    )
  })
}

let initialized = false

export async function handleTelegramWebhook(ctx: RouteContext): Promise<unknown> {
  requireMethod(ctx, 'POST')

  if (env.webhookSecret) {
    const provided = ctx.req.headers['x-telegram-bot-api-secret-token']
    if (provided !== env.webhookSecret) throw forbidden('Неверный секрет webhook')
  }
  if (!isBotConfigured()) {
    return { ok: false, message: 'TELEGRAM_BOT_TOKEN не задан' }
  }

  const bot = getBot()
  configureHandlers(bot)
  if (!initialized) {
    await bot.init()
    initialized = true
  }

  await bot.handleUpdate(ctx.req.body)
  return { ok: true }
}

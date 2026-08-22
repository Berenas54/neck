# Запись в салон

Telegram Mini App для одного маникюрного салона: клиент записывается, мастер видит свои записи, админ управляет расписанием и смотрит статистику.

Стек: Vite + React + TypeScript, serverless-функции Vercel, Prisma, Neon Postgres, бот на grammy.

## Что уже есть

- Регистрация по имени и телефону при первом входе
- Запись: выбор услуг с чекбоксами → специалист → дата и окна встык → подтверждение
- Услуги из разных категорий идут отдельными записями (свой мастер и своё время)
- Личный кабинет клиента: предстоящие и история, отмена/перенос не позже чем за 2 часа
- Кабинет мастера: свои записи, закрытие, правка, перенос
- Админка: записи, расписание, мастера, статистика
- Напоминания за 24 часа и за 2 часа через GitHub Actions

## Что нужно от вас

1. Репозиторий на GitHub (если ещё нет).
2. База [Neon](https://neon.tech) — Postgres, бесплатный тариф.
3. Бот у [@BotFather](https://t.me/BotFather).
4. Проект на [Vercel](https://vercel.com), привязанный к репозиторию.
5. Прайс-лист — дописать в [`config/services.ts`](config/services.ts). Сейчас там шесть категорий и три услуги маникюра со скриншотов.

## Локальный запуск

```powershell
copy .env.example .env
```

Заполните `.env` (минимум `DATABASE_URL`). Для работы в обычном браузере без Telegram включите:

```
ALLOW_DEV_AUTH="1"
DEV_TELEGRAM_ID="ваш_telegram_id"
VITE_ALLOW_DEV_AUTH="1"
VITE_DEV_TELEGRAM_ID="ваш_telegram_id"
```

Свой id можно узнать у [@userinfobot](https://t.me/userinfobot). Если этот id есть в `ADMIN_TELEGRAM_IDS`, вы сразу войдёте как админ.

```powershell
npm install
npx prisma generate
npx prisma db push
npm run seed
```

Дальше два терминала:

```powershell
npx vercel dev
```

```powershell
npm run dev
```

Фронт — `http://localhost:5173`, API Vite проксирует на `localhost:3000`.

## Деплой

В Vercel (Project Settings → Environment Variables) добавьте все переменные из `.env.example`, кроме `ALLOW_DEV_AUTH` / `VITE_ALLOW_DEV_AUTH` — их на продакшене держите `0` или не задавайте.

После первого деплоя:

```powershell
npm run bot:setup
```

Скрипт ставит webhook (`/api/telegram/webhook`), кнопку меню «Записаться» и команды бота. Нужны `TELEGRAM_BOT_TOKEN`, `PUBLIC_APP_URL` (https-адрес Vercel без слэша в конце) и `TELEGRAM_WEBHOOK_SECRET`.

В GitHub откройте **Settings → Secrets and variables → Actions → вкладка Secrets** (не Variables и не Dependabot). Добавьте **Repository secrets** (не Environment secrets):

- `PUBLIC_APP_URL` — тот же адрес приложения, без слэша в конце
- `CRON_SECRET` — тот же, что в Vercel

После сохранения нажмите **Actions → «Напоминания о записях» → Run workflow**. В логе у секретов должно быть `***`, а не пусто. Если снова пусто — секрет лежит не в Repository secrets или назван иначе.

Workflow [`.github/workflows/reminders.yml`](.github/workflows/reminders.yml) раз в час вызывает `/api/cron/reminders`.

## Как пользоваться

1. Админ открывает Mini App, добавляет мастеров и назначает им услуги.
2. В разделе «Расписание» задаёт рабочую неделю, выходные и перерывы.
3. «Выдать код» — мастер отправляет этот код боту (`/code ABC123`) или вводит в личном кабинете. Код действует 24 часа.
4. Клиенты открывают бота и записываются кнопкой «Записаться».

Каталог услуг правится только в `config/services.ts`. После правок либо `npm run sync:services`, либо просто новый деплой — при сборке на Vercel каталог заливается сам.

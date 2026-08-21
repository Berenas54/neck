import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { resolveTelegram } from './_telegram'

function json(res: VercelResponse, status: number, payload: unknown): void {
  res.status(status).json(payload)
}

function fail(res: VercelResponse, error: unknown): void {
  const err = error as { message?: string; status?: number }
  json(res, err.status ?? 500, {
    error: 'error',
    message: err.message || String(error),
  })
}

function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '')
  if (digits.startsWith('375')) return `+${digits}`
  if (digits.startsWith('80')) return `+375${digits.slice(2)}`
  if (digits.length === 9) return `+375${digits}`
  return digits ? `+${digits}` : ''
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      json(res, 500, { error: 'error', message: 'DATABASE_URL не задан на Vercel' })
      return
    }

    const telegram = await resolveTelegram(req)
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as {
      name?: string
      phone?: string
    } | null
    const name = (body?.name ?? '').trim()
    const phone = normalizePhone(body?.phone ?? '')
    if (name.length < 2) {
      json(res, 400, { error: 'bad_request', message: 'Введите имя' })
      return
    }
    if (!/^\+\d{10,15}$/.test(phone)) {
      json(res, 400, { error: 'bad_request', message: 'Проверьте номер телефона' })
      return
    }

    const role = (process.env.ADMIN_TELEGRAM_IDS ?? '')
      .split(/[,\s;]+/)
      .map((item) => item.trim())
      .includes(telegram.id)
      ? 'ADMIN'
      : 'USER'
    const sql = neon(dbUrl)

    const saved = (
      await sql`
        INSERT INTO "User" (id, "telegramId", username, name, phone, role, "createdAt", "updatedAt")
        VALUES (
          ${randomUUID()},
          ${telegram.id},
          ${telegram.username ?? null},
          ${name},
          ${phone},
          ${role},
          NOW(),
          NOW()
        )
        ON CONFLICT ("telegramId") DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          username = EXCLUDED.username,
          "updatedAt" = NOW()
        RETURNING id, name, phone, role
      `
    )[0] as { id: string; name: string; phone: string; role: string }

    json(res, 200, {
      registered: true,
      telegram,
      user: {
        id: saved.id,
        name: saved.name,
        phone: saved.phone,
        role: saved.role,
        masterId: null,
      },
      settings: {
        salonName: 'Салон красоты',
        timezone: 'Europe/Minsk',
        currency: 'BYN',
        bookingHorizonDays: 30,
        minLeadTimeMinutes: 60,
        clientCancelCutoffHours: 2,
      },
    })
  } catch (error) {
    fail(res, error)
  }
}

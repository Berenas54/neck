import { PrismaNeon } from '@prisma/adapter-neon'
import { neonConfig } from '@neondatabase/serverless'
import { WebSocket } from 'ws'
import { PrismaClient } from '../src/generated/prisma/client'
import { env } from './env'

// Vercel Node не всегда даёт глобальный WebSocket — Neon без него не подключается.
neonConfig.webSocketConstructor = WebSocket

/**
 * Neon HTTP/WebSocket-адаптер: обычный `pg` по TCP с Vercel serverless часто
 * падает (нет стабильного сокета). Этот адаптер рассчитан на Vercel.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

function createClient(): PrismaClient {
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL не задан. Заполните переменные окружения.')
  }
  const adapter = new PrismaNeon({ connectionString: env.databaseUrl })
  return new PrismaClient({ adapter })
}

function getClient(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createClient()
  }
  return globalForPrisma.prisma
}

/** Ленивый клиент: ошибка подключения уходит в JSON ответа, а не валит импорт функции. */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    const client = getClient()
    const value = Reflect.get(client, property, receiver)
    return typeof value === 'function' ? value.bind(client) : value
  },
})

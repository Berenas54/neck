import { PrismaNeon } from '@prisma/adapter-neon'
import { neonConfig } from '@neondatabase/serverless'
import { PrismaClient } from '@prisma/client'
import ws from 'ws'
import { env } from './env'

// Vercel/Node ESM: пакет `ws` подключаем целиком, не named-export.
neonConfig.webSocketConstructor = ws as unknown as typeof WebSocket

/**
 * Neon WebSocket-адаптер. Нужен из-за интерактивных транзакций Prisma.
 * Обычный `pg` по TCP с serverless Vercel часто падает.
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

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    const client = getClient()
    const value = Reflect.get(client, property, receiver)
    return typeof value === 'function' ? value.bind(client) : value
  },
})

import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../../src/generated/prisma/client'
import { env } from './env'

/**
 * Один экземпляр клиента на процесс. Serverless-функции переиспользуют
 * тёплые инстансы, поэтому клиент кладём в globalThis, чтобы не открывать
 * новый пул соединений на каждый запрос.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

function createClient(): PrismaClient {
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL не задан. Заполните переменные окружения.')
  }
  const adapter = new PrismaPg({ connectionString: env.databaseUrl })
  return new PrismaClient({ adapter })
}

function getClient(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createClient()
  }
  return globalForPrisma.prisma
}

/** Ленивый клиент: ошибка DATABASE_URL уходит в JSON ответа, а не валит импорт функции. */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    const client = getClient()
    const value = Reflect.get(client, property, receiver)
    return typeof value === 'function' ? value.bind(client) : value
  },
})

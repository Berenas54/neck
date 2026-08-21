import { PrismaNeonHttp } from '@prisma/adapter-neon'
import { PrismaClient } from '@prisma/client'
import { env } from './env'

/**
 * HTTP-адаптер Neon: без пакета `ws` и TCP. На Vercel так же работает /api/debug.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

function createClient(): PrismaClient {
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL не задан. Заполните переменные окружения.')
  }
  const adapter = new PrismaNeonHttp(env.databaseUrl, { fullResults: true })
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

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

export const prisma: PrismaClient = globalForPrisma.prisma ?? createClient()

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma
}

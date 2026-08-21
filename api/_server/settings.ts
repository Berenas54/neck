import type { SalonSettings } from './models'
import { prisma } from './prisma'

/** Настройки салона — всегда одна строка. Создаём при первом обращении. */
export async function getSettings(): Promise<SalonSettings> {
  const existing = await prisma.salonSettings.findUnique({ where: { id: 1 } })
  if (existing) return existing
  return prisma.salonSettings.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1 },
  })
}

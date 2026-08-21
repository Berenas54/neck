import 'dotenv/config'
import { PrismaPg } from '@prisma/adapter-pg'
import { categories, services } from '../config/services'
import { PrismaClient } from '../api/_lib/generated/prisma/client'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('DATABASE_URL не задан. Заполните .env перед запуском.')
  process.exit(1)
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) })

const onlyCatalog = process.argv.includes('--only-catalog')

function toKopecks(price: number): number {
  return Math.round(price * 100)
}

/** Заливает категории и услуги из config/services.ts в базу. */
async function syncCatalog(): Promise<void> {
  for (const [index, category] of categories.entries()) {
    await prisma.category.upsert({
      where: { id: category.slug },
      update: {
        title: category.title,
        sortOrder: category.sortOrder ?? (index + 1) * 10,
        isActive: true,
      },
      create: {
        id: category.slug,
        title: category.title,
        sortOrder: category.sortOrder ?? (index + 1) * 10,
      },
    })
  }

  const knownCategoryIds = new Set(categories.map((category) => category.slug))
  const staleCategories = await prisma.category.findMany({
    where: { id: { notIn: [...knownCategoryIds] } },
    select: { id: true },
  })
  if (staleCategories.length > 0) {
    // Не удаляем: к категориям привязана история записей.
    await prisma.category.updateMany({
      where: { id: { in: staleCategories.map((item) => item.id) } },
      data: { isActive: false },
    })
  }

  for (const [index, service] of services.entries()) {
    if (!knownCategoryIds.has(service.category)) {
      throw new Error(
        `Услуга «${service.title}» ссылается на неизвестную категорию «${service.category}».`,
      )
    }
    await prisma.service.upsert({
      where: { id: service.id },
      update: {
        categoryId: service.category,
        title: service.title,
        durationMin: service.durationMin,
        priceKopecks: toKopecks(service.price),
        components: service.components ?? [],
        description: service.description ?? null,
        isActive: service.isActive ?? true,
        sortOrder: service.sortOrder ?? (index + 1) * 10,
      },
      create: {
        id: service.id,
        categoryId: service.category,
        title: service.title,
        durationMin: service.durationMin,
        priceKopecks: toKopecks(service.price),
        components: service.components ?? [],
        description: service.description ?? null,
        isActive: service.isActive ?? true,
        sortOrder: service.sortOrder ?? (index + 1) * 10,
      },
    })
  }

  const knownServiceIds = services.map((service) => service.id)
  const hidden = await prisma.service.updateMany({
    where: { id: { notIn: knownServiceIds.length > 0 ? knownServiceIds : ['__none__'] } },
    data: { isActive: false },
  })

  console.log(
    `Каталог синхронизирован: ${categories.length} категорий, ${services.length} услуг` +
      (hidden.count > 0 ? `, скрыто отсутствующих в конфиге: ${hidden.count}` : ''),
  )
}

/** Настройки салона — одна строка. */
async function ensureSettings(): Promise<void> {
  await prisma.salonSettings.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1 },
  })
}

/**
 * Демонстрационные мастера, чтобы приложение сразу было работоспособным.
 * Админ может переименовать, отключить или удалить их в панели.
 */
async function seedDemoMasters(): Promise<void> {
  const existing = await prisma.master.count()
  if (existing > 0) {
    console.log('Мастера уже есть, демо-данные не добавляются.')
    return
  }

  const demo = [
    { name: 'Татьяна', specialization: 'Маникюр/педикюр', sortOrder: 10 },
    { name: 'Анна', specialization: 'Мастер маникюра/педикюра', sortOrder: 20 },
    { name: 'Бендь Кристина', specialization: 'Мастер-инструктор маникюр/педикюр', sortOrder: 30 },
  ]

  const allServices = await prisma.service.findMany({ select: { id: true } })

  for (const item of demo) {
    const master = await prisma.master.create({
      data: {
        name: item.name,
        specialization: item.specialization,
        sortOrder: item.sortOrder,
        // Рабочая неделя пн-сб 9:00-20:40, воскресенье выходной.
        workTemplates: {
          create: [1, 2, 3, 4, 5, 6].map((weekday) => ({
            weekday,
            startMinute: 9 * 60,
            endMinute: 20 * 60 + 40,
          })),
        },
        services: {
          create: allServices.map((service) => ({ serviceId: service.id })),
        },
      },
    })
    console.log(`Создан мастер: ${master.name}`)
  }
}

async function main(): Promise<void> {
  await syncCatalog()
  await ensureSettings()
  if (!onlyCatalog) {
    await seedDemoMasters()
  }
}

main()
  .catch((error) => {
    console.error('Ошибка синхронизации:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })

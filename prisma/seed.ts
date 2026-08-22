import 'dotenv/config'
import { PrismaPg } from '@prisma/adapter-pg'
import { categories, services } from '../config/services'
import { PrismaClient } from '@prisma/client'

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

/** Заливает категории и услуги из config/services.ts, только если их ещё нет.
 *  Существующие записи не перезаписываются — ими управляет админ в панели. */
async function syncCatalog(): Promise<void> {
  let createdCategories = 0
  let createdServices = 0

  for (const [index, category] of categories.entries()) {
    const existing = await prisma.category.findUnique({ where: { id: category.slug } })
    if (existing) continue
    await prisma.category.create({
      data: {
        id: category.slug,
        title: category.title,
        sortOrder: category.sortOrder ?? (index + 1) * 10,
      },
    })
    createdCategories += 1
  }

  const dbCategories = await prisma.category.findMany({ select: { id: true } })
  const dbCategoryIds = new Set(dbCategories.map((category) => category.id))

  for (const [index, service] of services.entries()) {
    if (!dbCategoryIds.has(service.category)) {
      throw new Error(
        `Услуга «${service.title}» ссылается на неизвестную категорию «${service.category}».`,
      )
    }
    const existing = await prisma.service.findUnique({ where: { id: service.id } })
    if (existing) continue
    await prisma.service.create({
      data: {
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
    createdServices += 1
  }

  if (createdCategories === 0 && createdServices === 0) {
    console.log('Каталог уже в базе — правки админа не перезаписываются.')
  } else {
    console.log(`Добавлено из конфига: ${createdCategories} категорий, ${createdServices} услуг.`)
  }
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

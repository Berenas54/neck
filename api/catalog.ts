import { neon } from '@neondatabase/serverless'
import type { VercelRequest, VercelResponse } from '@vercel/node'

/**
 * Каталог без Prisma — тот же стиль, что рабочий /api/debug.
 */
export default async function handler(_req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const dbUrl = process.env.DATABASE_URL
    if (!dbUrl) {
      res.status(500).json({ error: 'error', message: 'DATABASE_URL не задан на Vercel' })
      return
    }

    const sql = neon(dbUrl)
    const [categories, services, masters, links] = await Promise.all([
      sql`SELECT id, title FROM "Category" WHERE "isActive" = true ORDER BY "sortOrder", title`,
      sql`
        SELECT id, "categoryId", title, "durationMin", "priceKopecks", components, description
        FROM "Service"
        WHERE "isActive" = true
        ORDER BY "sortOrder", title
      `,
      sql`
        SELECT id, name, specialization, "avatarUrl", description
        FROM "Master"
        WHERE "isActive" = true
        ORDER BY "sortOrder", name
      `,
      sql`SELECT "masterId", "serviceId" FROM "MasterService"`,
    ])

    const serviceCount = new Map<string, number>()
    for (const service of services) {
      const categoryId = String((service as { categoryId: string }).categoryId)
      serviceCount.set(categoryId, (serviceCount.get(categoryId) ?? 0) + 1)
    }

    const masterServices: Record<string, string[]> = {}
    for (const link of links) {
      const row = link as { masterId: string; serviceId: string }
      if (!masterServices[row.masterId]) masterServices[row.masterId] = []
      masterServices[row.masterId].push(row.serviceId)
    }

    res.status(200).json({
      categories: categories.map((category) => {
        const row = category as { id: string; title: string }
        return { id: row.id, title: row.title, serviceCount: serviceCount.get(row.id) ?? 0 }
      }),
      services: services.map((service) => {
        const row = service as {
          id: string
          categoryId: string
          title: string
          durationMin: number
          priceKopecks: number
          components: string[] | null
          description: string | null
        }
        return {
          id: row.id,
          categoryId: row.categoryId,
          title: row.title,
          durationMin: Number(row.durationMin),
          priceKopecks: Number(row.priceKopecks),
          components: Array.isArray(row.components) ? row.components : [],
          description: row.description,
        }
      }),
      masters: masters.map((master) => {
        const row = master as {
          id: string
          name: string
          specialization: string
          avatarUrl: string | null
          description: string | null
        }
        return {
          id: row.id,
          name: row.name,
          specialization: row.specialization,
          avatarUrl: row.avatarUrl,
          description: row.description,
        }
      }),
      masterServices,
    })
  } catch (error) {
    const err = error as { message?: string }
    res.status(500).json({ error: 'error', message: err.message || String(error) })
  }
}

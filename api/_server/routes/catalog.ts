import type { CatalogResponse, MastersForServicesResponse } from '../../../lib/api-types'
import { resolveAuth } from '../auth'
import { loadMasterCandidates } from '../availability'
import { queryList, requireMethod, type RouteContext } from '../http'
import { prisma } from '../prisma'

/** Полный каталог: категории, услуги, мастера и их привязки. */
export async function handleCatalog(ctx: RouteContext): Promise<CatalogResponse> {
  requireMethod(ctx, 'GET')
  await resolveAuth(ctx)

  const [categories, services, masters] = await Promise.all([
    prisma.category.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: { _count: { select: { services: { where: { isActive: true } } } } },
    }),
    prisma.service.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    }),
    prisma.master.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { services: { select: { serviceId: true } } },
    }),
  ])

  const masterServices: Record<string, string[]> = {}
  for (const master of masters) {
    masterServices[master.id] = master.services.map((link) => link.serviceId)
  }

  return {
    categories: categories.map((category) => ({
      id: category.id,
      title: category.title,
      serviceCount: category._count.services,
    })),
    services: services.map((service) => ({
      id: service.id,
      categoryId: service.categoryId,
      title: service.title,
      durationMin: service.durationMin,
      priceKopecks: service.priceKopecks,
      components: service.components,
      description: service.description,
    })),
    masters: masters.map((master) => ({
      id: master.id,
      name: master.name,
      specialization: master.specialization,
      avatarUrl: master.avatarUrl,
      description: master.description,
    })),
    masterServices,
  }
}

/** Мастера, доступные под выбранный набор услуг. */
export async function handleMastersForServices(
  ctx: RouteContext,
): Promise<MastersForServicesResponse> {
  requireMethod(ctx, 'GET')
  await resolveAuth(ctx)

  const serviceIds = queryList(ctx, 'serviceIds')
  const candidates = await loadMasterCandidates(serviceIds)

  return {
    masters: candidates.map((candidate) => ({
      id: candidate.masterId,
      name: candidate.masterName,
      specialization: candidate.specialization,
      avatarUrl: candidate.avatarUrl,
      description: candidate.description,
      priceKopecks: candidate.totalPriceKopecks,
      durationMin: candidate.totalDurationMin,
      offers: candidate.offers.map((offer) => ({
        serviceId: offer.serviceId,
        priceKopecks: offer.priceKopecks,
        durationMin: offer.durationMin,
      })),
    })),
    anyMaster:
      candidates.length > 0
        ? {
            priceKopecks: Math.min(...candidates.map((item) => item.totalPriceKopecks)),
            durationMin: Math.min(...candidates.map((item) => item.totalDurationMin)),
          }
        : null,
  }
}

import type { MouseEvent, ReactNode } from 'react'
import { haptic, openExternal } from '../../shared/lib/telegram'
import {
  CalendarIcon,
  ExternalLinkIcon,
  GlobeIcon,
  PhoneIcon,
} from '../../shared/ui/icons'
import mapPreview from './salon-map.png'
import { SALON } from './salon'

function openHttpLink(event: MouseEvent<HTMLAnchorElement>, href: string) {
  event.preventDefault()
  haptic('light')
  openExternal(href)
}

function AddressCard({
  title,
  subtitle,
}: {
  title: string
  subtitle: string
}) {
  return (
    <a
      href={SALON.mapHref}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${subtitle}: ${SALON.city}, ${SALON.address}`}
      onClick={(event) => openHttpLink(event, SALON.mapHref)}
      className="flex items-center gap-3 rounded-card bg-card p-3 active:bg-chip"
    >
      <img
        src={mapPreview}
        alt=""
        width={72}
        height={72}
        className="h-[72px] w-[72px] shrink-0 rounded-[10px] object-cover"
      />
      <span className="min-w-0">
        <span className="block text-[16px] leading-snug">{title}</span>
        <span className="mt-1 flex items-center gap-1 text-[14px] text-ink-muted">
          {subtitle}
          <ExternalLinkIcon className="h-3.5 w-3.5 shrink-0" />
        </span>
      </span>
    </a>
  )
}

function ContactRow({
  icon,
  children,
}: {
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex items-start gap-3 py-3.5">
      <span className="mt-0.5 shrink-0 text-ink">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function ContactLink({
  href,
  icon,
  children,
}: {
  href: string
  icon: ReactNode
  children: ReactNode
}) {
  const isTel = href.startsWith('tel:')
  return (
    <a
      href={href}
      target={isTel ? undefined : '_blank'}
      rel={isTel ? undefined : 'noopener noreferrer'}
      onClick={(event) => {
        if (isTel) {
          haptic('light')
          return
        }
        openHttpLink(event, href)
      }}
      className="flex items-center gap-3 py-3.5 text-left active:opacity-70"
    >
      <span className="shrink-0 text-ink">{icon}</span>
      <span className="min-w-0 text-[16px] leading-snug">{children}</span>
    </a>
  )
}

/** Полный блок контактов: адрес, телефоны, Instagram, часы. */
export function SalonContacts() {
  const iconClass = 'h-[22px] w-[22px]'

  return (
    <section className="space-y-4">
      <h2 className="text-[20px] font-bold leading-tight">Контакты</h2>
      <AddressCard title={SALON.address} subtitle="Показать на карте" />
      <div>
        {SALON.phones.map((phone) => (
          <ContactLink key={phone.href} href={phone.href} icon={<PhoneIcon className={iconClass} />}>
            {phone.label}
          </ContactLink>
        ))}
        <ContactLink
          href={SALON.instagram.href}
          icon={<GlobeIcon className={iconClass} />}
        >
          {SALON.instagram.label}
        </ContactLink>
        <ContactRow icon={<CalendarIcon className={iconClass} />}>
          <p className="text-[13px] leading-snug text-ink-muted">{SALON.hoursLabel}</p>
          <p className="mt-0.5 text-[16px] leading-snug">{SALON.hours}</p>
        </ContactRow>
      </div>
    </section>
  )
}

/** Короткая карточка «Как добраться» — после записи. */
export function SalonDirectionsCard() {
  return <AddressCard title="Как добраться" subtitle={SALON.address} />
}

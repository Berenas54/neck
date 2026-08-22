/** Контакты студии. Одна точка — правим здесь. */
export const SALON = {
  city: 'Минск',
  address: 'улица Шишкина, 20/1',
  hoursLabel: 'Время работы',
  hours: 'Пн-вс 8:30-22:00',
  instagram: {
    label: 'instagram.com/neck.by',
    href: 'https://instagram.com/neck.by',
  },
  phones: [
    { label: '+375 29 644-40-52', href: 'tel:+375296444052' },
    { label: '+375 29 147-50-24', href: 'tel:+375291475024' },
  ],
  /** Карточка студии в Яндекс.Картах. Превью: 53.862868, 27.632461. */
  mapHref: 'https://yandex.by/maps/org/neck/229642147152/',
} as const

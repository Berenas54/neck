/**
 * Начальный прайс-лист салона.
 *
 * Категории и услуги можно создавать и править в админ-панели
 * (раздел «Услуги»). Этот файл задаёт стартовый набор при первом
 * заполнении базы: существующие записи при деплое не перезаписываются.
 *
 * Правила:
 *   - `id` услуги и `slug` категории — латиницей, менять их у существующих
 *     позиций не нужно: по ним связаны записи и статистика.
 *   - `durationMin` — длительность в минутах, от неё считаются свободные окна.
 *   - `price` — цена в BYN (70 или 70.5). В базе хранится в копейках.
 *   - `components` — состав услуги, показывается серым списком под названием.
 *   - `description` — текст для шторки «Об услуге».
 */

export type ServiceCategoryConfig = {
  /** Латинский идентификатор категории. Не менять у существующих. */
  slug: string
  /** Название категории — как в чипах и в заголовке списка. */
  title: string
  sortOrder?: number
}

export type ServiceConfig = {
  /** Латинский идентификатор услуги. Не менять у существующих. */
  id: string
  /** slug категории из `categories`. */
  category: string
  title: string
  /** Длительность в минутах. */
  durationMin: number
  /** Цена в BYN. */
  price: number
  /** Состав услуги — список строк, показывается под названием. */
  components?: string[]
  /** Необязательное описание для шторки с подробностями (иконка «i»). */
  description?: string
  /** false — услуга скрыта из приложения, но история сохраняется. */
  isActive?: boolean
  sortOrder?: number
}

export const categories: ServiceCategoryConfig[] = [
  { slug: 'manicure', title: 'Маникюр', sortOrder: 10 },
  { slug: 'brows-lashes', title: 'Брови|Ресницы', sortOrder: 20 },
  { slug: 'men', title: 'Для мужчин', sortOrder: 30 },
  { slug: 'pedicure', title: 'Педикюр', sortOrder: 40 },
  { slug: 'makeup', title: 'Макияж', sortOrder: 50 },
  { slug: 'lash-extension', title: 'Наращивание ресниц', sortOrder: 60 },
]

export const services: ServiceConfig[] = [
  {
    id: 'manicure-long-coating',
    category: 'manicure',
    title: 'Долговременное покрытие',
    durationMin: 100,
    price: 70,
    components: [
      'Снятие материала',
      'Комбинированный маникюр',
      'Выравнивание базой',
      'Покрытие цветом',
      'Финишное покрытие',
    ],
    sortOrder: 10,
  },
  {
    id: 'manicure-long-coating-powder',
    category: 'manicure',
    title: 'Долговременное покрытие с укреплением пудрой',
    durationMin: 110,
    price: 80,
    components: [
      'Снятие материала',
      'Комбинированный маникюр',
      'Укрепление пудрой',
      'Выравнивание базой',
      'Покрытие цветом',
      'Финишное покрытие',
    ],
    sortOrder: 20,
  },
  {
    id: 'manicure-long-coating-french',
    category: 'manicure',
    title: 'Долговременное покрытие+френч',
    durationMin: 120,
    // TODO: уточнить цену — на скриншоте она обрезана.
    price: 85,
    components: [
      'Снятие материала',
      'Комбинированный маникюр',
      'Выравнивание базой',
      'Покрытие цветом',
      'Френч',
      'Финишное покрытие',
    ],
    sortOrder: 30,
  },
]

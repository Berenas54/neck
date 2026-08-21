import clsx from 'clsx'
import type { ReactNode } from 'react'
import { ChevronLeftIcon } from './icons'

/** Белая карточка со скруглениями — базовый блок интерфейса. */
export function Card({
  children,
  className,
  padded = true,
}: {
  children: ReactNode
  className?: string
  padded?: boolean
}) {
  return (
    <div className={clsx('rounded-card bg-card', padded && 'p-4', className)}>{children}</div>
  )
}

/** Строка-ссылка внутри карточки с шевроном справа. */
export function CardRow({
  children,
  onClick,
  className,
  chevron = false,
}: {
  children: ReactNode
  onClick?: () => void
  className?: string
  chevron?: boolean
}) {
  const content = (
    <div className={clsx('flex w-full items-center gap-3 px-4 py-3.5 text-left', className)}>
      <div className="min-w-0 flex-1">{children}</div>
      {chevron ? <ChevronLeftIcon className="h-5 w-5 rotate-180 text-ink-soft" /> : null}
    </div>
  )
  if (!onClick) return content
  return (
    <button type="button" onClick={onClick} className="w-full active:bg-bg/60">
      {content}
    </button>
  )
}

/** Заголовок экрана — крупный, как «Выбрать услуги». */
export function ScreenTitle({ children }: { children: ReactNode }) {
  return <h1 className="px-4 pb-3 pt-1 text-[26px] font-bold leading-tight">{children}</h1>
}

/** Кнопка «Назад» в верхней части экрана. */
export function BackLink({ onClick, label = 'Назад' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-1 px-3 py-3 text-[15px] text-ink"
    >
      <ChevronLeftIcon className="h-5 w-5" />
      {label}
    </button>
  )
}

/** Липкая нижняя панель с итогами и главной кнопкой. */
export function StickyBar({ children }: { children: ReactNode }) {
  return (
    <div className="safe-bottom sticky bottom-0 z-20 border-t border-line bg-card px-4 pb-3 pt-3">
      {children}
    </div>
  )
}

export function Loader({ label = 'Загрузка…' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-ink-muted">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
      <span className="text-[14px]">{label}</span>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-[16px] font-semibold">{title}</p>
      {description ? <p className="text-[14px] text-ink-muted">{description}</p> : null}
      {action ? <div className="pt-3">{action}</div> : null}
    </div>
  )
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="rounded-card bg-danger/10 px-4 py-3 text-[14px] text-danger">{message}</div>
  )
}

/** Переключатель разделов внутри экрана. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
}) {
  return (
    <div className="no-scrollbar flex gap-1 overflow-x-auto rounded-card bg-chip p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={clsx(
            'flex-1 whitespace-nowrap rounded-[10px] px-3 py-2 text-[13px] font-medium transition-colors',
            option.value === value ? 'bg-card text-ink shadow-sm' : 'text-ink-muted',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

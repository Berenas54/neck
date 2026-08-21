import clsx from 'clsx'
import type { ReactNode } from 'react'
import { haptic } from '../lib/telegram'

type ChipProps = {
  active?: boolean
  onClick?: () => void
  children: ReactNode
}

/** Чип категории: активный залит акцентом, как на экране выбора услуг. */
export function Chip({ active, onClick, children }: ChipProps) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic('light')
        onClick?.()
      }}
      className={clsx(
        'shrink-0 whitespace-nowrap rounded-pill px-4 py-2.5 text-[13px] font-medium uppercase tracking-wide transition-colors',
        active ? 'bg-accent text-white' : 'bg-chip text-ink',
      )}
    >
      {children}
    </button>
  )
}

/** Горизонтальная лента чипов со скрытым скроллбаром. */
export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">{children}</div>
  )
}

import clsx from 'clsx'
import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeftIcon } from './icons'

type BottomSheetProps = {
  open: boolean
  title?: string
  onClose: () => void
  /** Показывать стрелку назад слева от заголовка, как на скриншотах. */
  showBack?: boolean
  children: ReactNode
  footer?: ReactNode
}

export function BottomSheet({
  open,
  title,
  onClose,
  showBack = true,
  children,
  footer,
}: BottomSheetProps) {
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center">
      <button
        type="button"
        aria-label="Закрыть"
        className="absolute inset-0 bg-black/35"
        onClick={onClose}
      />
      <div
        className={clsx(
          'relative flex max-h-[88dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-[18px] bg-card shadow-sheet',
          'animate-[sheet-in_180ms_ease-out]',
        )}
      >
        <div className="flex shrink-0 justify-center pt-2.5">
          <span className="h-1 w-9 rounded-full bg-ink-soft/50" />
        </div>

        {title ? (
          <div className="relative flex shrink-0 items-center justify-center px-4 py-3">
            {showBack ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Назад"
                className="absolute left-3 flex h-8 w-8 items-center justify-center text-ink"
              >
                <ChevronLeftIcon className="h-5 w-5" />
              </button>
            ) : null}
            <h2 className="text-[16px] font-semibold">{title}</h2>
          </div>
        ) : null}

        <div className="screen-scroll px-4 pb-2">{children}</div>

        {footer ? (
          <div className="safe-bottom shrink-0 border-t border-line bg-card px-4 pb-3 pt-3">{footer}</div>
        ) : (
          <div className="safe-bottom shrink-0" />
        )}
      </div>
    </div>,
    document.body,
  )
}

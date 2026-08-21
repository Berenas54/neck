import clsx from 'clsx'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { haptic } from '../lib/telegram'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'md' | 'sm'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: Size
  fullWidth?: boolean
  loading?: boolean
  children: ReactNode
}

const variantClasses: Record<Variant, string> = {
  primary: 'bg-accent text-white active:bg-accent-dark disabled:bg-chip disabled:text-ink-soft',
  secondary: 'bg-chip text-ink active:bg-line disabled:text-ink-soft',
  ghost: 'bg-transparent text-accent active:bg-accent-soft disabled:text-ink-soft',
  danger: 'bg-transparent text-danger active:bg-danger/10 disabled:text-ink-soft',
}

const sizeClasses: Record<Size, string> = {
  md: 'h-[52px] px-5 text-[16px] rounded-card',
  sm: 'h-9 px-3.5 text-[14px] rounded-pill',
}

export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth,
  loading,
  disabled,
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-2 font-medium transition-colors',
        'disabled:cursor-not-allowed',
        variantClasses[variant],
        sizeClasses[size],
        fullWidth && 'w-full',
        className,
      )}
      onClick={(event) => {
        haptic('light')
        onClick?.(event)
      }}
      {...rest}
    >
      {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : null}
      {children}
    </button>
  )
}

import clsx from 'clsx'

type CheckboxProps = {
  checked: boolean
  onChange?: (checked: boolean) => void
  label?: string
  disabled?: boolean
}

export function Checkbox({ checked, onChange, label, disabled }: CheckboxProps) {
  return (
    <span
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled}
      onClick={(event) => {
        if (disabled) return
        event.stopPropagation()
        onChange?.(!checked)
      }}
      className={clsx(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border-2 transition-colors',
        checked ? 'border-accent bg-accent' : 'border-line bg-white',
        disabled && 'opacity-40',
      )}
    >
      {checked ? (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
          <path
            d="M3 8.5L6.2 11.5L13 4.5"
            stroke="white"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  )
}

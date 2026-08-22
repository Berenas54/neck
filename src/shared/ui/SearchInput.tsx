import { SearchIcon } from './icons'

type SearchInputProps = {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}

export function SearchInput({ value, onChange, placeholder = 'Найти' }: SearchInputProps) {
  return (
    <label className="flex h-12 items-center gap-2 rounded-card bg-card px-3.5">
      <SearchIcon className="h-5 w-5 shrink-0 text-ink-soft" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full bg-transparent text-[16px] outline-none placeholder:text-ink-soft"
      />
    </label>
  )
}

type TextFieldProps = {
  label?: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: 'text' | 'tel' | 'url' | 'number'
  inputMode?: 'text' | 'tel' | 'numeric' | 'decimal'
  error?: string
  maxLength?: number
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  inputMode,
  error,
  maxLength,
}: TextFieldProps) {
  return (
    <label className="block">
      {label ? <span className="mb-1.5 block text-[13px] text-ink-muted">{label}</span> : null}
      <input
        type={type}
        inputMode={inputMode}
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-12 w-full rounded-card bg-card px-3.5 text-[16px] outline-none ring-1 ring-inset ring-line focus:ring-accent placeholder:text-ink-soft"
      />
      {error ? <span className="mt-1 block text-[13px] text-danger">{error}</span> : null}
    </label>
  )
}

type TextAreaProps = {
  label?: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  rows?: number
  error?: string
}

export function TextArea({ label, value, onChange, placeholder, rows = 4, error }: TextAreaProps) {
  return (
    <label className="block">
      {label ? <span className="mb-1.5 block text-[13px] text-ink-muted">{label}</span> : null}
      <textarea
        value={value}
        rows={rows}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full resize-none rounded-card bg-card px-3.5 py-3 text-[16px] outline-none ring-1 ring-inset ring-line focus:ring-accent placeholder:text-ink-soft"
      />
      {error ? <span className="mt-1 block text-[13px] text-danger">{error}</span> : null}
    </label>
  )
}

type TimeFieldProps = {
  value: number
  onChange: (minute: number) => void
  disabled?: boolean
}

/** Ввод времени в минутах от полуночи через нативный input[type=time]. */
export function TimeField({ value, onChange, disabled }: TimeFieldProps) {
  const hours = String(Math.floor(value / 60)).padStart(2, '0')
  const minutes = String(value % 60).padStart(2, '0')
  return (
    <input
      type="time"
      disabled={disabled}
      value={`${hours}:${minutes}`}
      onChange={(event) => {
        const [h, m] = event.target.value.split(':').map(Number)
        if (Number.isFinite(h) && Number.isFinite(m)) onChange(h * 60 + m)
      }}
      className="h-10 rounded-pill bg-chip px-3 text-[15px] outline-none disabled:opacity-40"
    />
  )
}

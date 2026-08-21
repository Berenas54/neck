import clsx from 'clsx'
import { GroupIcon } from './icons'

type AvatarProps = {
  name?: string
  url?: string | null
  size?: 'md' | 'lg'
  /** Иконка группы для варианта «Любой специалист». */
  group?: boolean
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2)
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('')
}

export function Avatar({ name, url, size = 'md', group }: AvatarProps) {
  const sizeClass = size === 'lg' ? 'h-12 w-12' : 'h-10 w-10'

  if (group) {
    return (
      <span
        className={clsx(
          sizeClass,
          'flex shrink-0 items-center justify-center rounded-full bg-chip text-ink-muted',
        )}
      >
        <GroupIcon className="h-5 w-5" />
      </span>
    )
  }

  if (url) {
    return (
      <img
        src={url}
        alt={name ?? ''}
        className={clsx(sizeClass, 'shrink-0 rounded-full object-cover')}
      />
    )
  }

  return (
    <span
      className={clsx(
        sizeClass,
        'flex shrink-0 items-center justify-center rounded-full bg-accent-soft text-[14px] font-semibold text-accent',
      )}
    >
      {name ? initials(name) : ''}
    </span>
  )
}

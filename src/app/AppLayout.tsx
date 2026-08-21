import clsx from 'clsx'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useSession } from '../shared/api/queries'
import { haptic } from '../shared/lib/telegram'
import { CalendarIcon, PersonIcon, SettingsIcon } from '../shared/ui/icons'

type TabItem = {
  to: string
  label: string
  icon: typeof CalendarIcon
}

/** Нижняя навигация видна только на корневых экранах — внутри флоу записи она мешает. */
const FLOW_PREFIXES = ['/booking/group', '/booking/confirm', '/booking/success']

export function AppLayout() {
  const location = useLocation()
  const session = useSession()
  const role = session.data?.user?.role ?? 'USER'

  const tabs: TabItem[] = [
    { to: '/booking', label: 'Запись', icon: CalendarIcon },
    { to: '/profile', label: 'Личный кабинет', icon: PersonIcon },
  ]
  if (role === 'WORKER' && session.data?.user?.masterId) {
    tabs.push({ to: '/worker', label: 'Мои записи', icon: SettingsIcon })
  }
  if (role === 'ADMIN') {
    tabs.push({ to: '/admin', label: 'Админ', icon: SettingsIcon })
  }

  const hideTabs = FLOW_PREFIXES.some((prefix) => location.pathname.startsWith(prefix))

  return (
    <div className="app-shell">
      <div className="screen-scroll">
        <Outlet />
      </div>

      {hideTabs ? null : (
        <nav className="safe-bottom sticky bottom-0 z-30 flex border-t border-line bg-card">
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              onClick={() => haptic('light')}
              className={({ isActive }) =>
                clsx(
                  'flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors',
                  isActive ? 'text-accent' : 'text-ink-muted',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <tab.icon className={clsx('h-6 w-6', isActive ? 'text-accent' : 'text-ink-muted')} />
                  <span>{tab.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  )
}

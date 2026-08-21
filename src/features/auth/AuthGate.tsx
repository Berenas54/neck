import type { ReactNode } from 'react'
import { useSession } from '../../shared/api/queries'
import { isInsideTelegram } from '../../shared/lib/telegram'
import { Button } from '../../shared/ui/Button'
import { EmptyState, Loader } from '../../shared/ui/layout'
import { RegisterScreen } from './RegisterScreen'

/** Пока нет профиля — показываем регистрацию, дальше приложение не пускаем. */
export function AuthGate({ children }: { children: ReactNode }) {
  const session = useSession()

  if (session.isPending) {
    return (
      <div className="app-shell">
        <Loader label="Проверяем профиль…" />
      </div>
    )
  }

  if (session.isError) {
    const insideTelegram = isInsideTelegram()
    return (
      <div className="app-shell">
        <EmptyState
          title={insideTelegram ? 'Не удалось войти' : 'Откройте приложение из Telegram'}
          description={
            insideTelegram
              ? session.error instanceof Error
                ? session.error.message
                : 'Попробуйте перезапустить приложение. Если не поможет — проверьте TELEGRAM_BOT_TOKEN и DATABASE_URL на Vercel.'
              : 'Запись работает внутри бота: нажмите кнопку «Записаться» в чате с ботом.'
          }
          action={
            <Button variant="secondary" onClick={() => session.refetch()}>
              Попробовать снова
            </Button>
          }
        />
      </div>
    )
  }

  if (!session.data?.registered) {
    return <RegisterScreen />
  }

  return <>{children}</>
}

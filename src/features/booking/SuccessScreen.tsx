import { useNavigate } from 'react-router-dom'
import { Button } from '../../shared/ui/Button'
import { CheckIcon } from '../../shared/ui/icons'
import { SalonDirectionsCard } from '../salon/SalonContacts'

export function SuccessScreen() {
  const navigate = useNavigate()

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent text-white">
          <CheckIcon className="h-8 w-8" />
        </span>
        <h1 className="mt-5 text-[24px] font-bold leading-tight">Вы записаны</h1>
        <p className="mt-2 text-[15px] text-ink-muted">
          Подтверждение отправили в чат с ботом. Напомним о визите за сутки и за два часа.
        </p>
      </div>

      <div className="safe-bottom space-y-3 px-4 pb-4">
        <SalonDirectionsCard />
        <div className="space-y-2">
          <Button fullWidth onClick={() => navigate('/profile', { replace: true })}>
            Мои записи
          </Button>
          <Button fullWidth variant="secondary" onClick={() => navigate('/booking', { replace: true })}>
            Записаться ещё
          </Button>
        </div>
      </div>
    </div>
  )
}

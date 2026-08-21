import { useState } from 'react'
import { isValidPhone, normalizePhone } from '../../../lib/format'
import { useRegister, useSession } from '../../shared/api/queries'
import { hapticNotify } from '../../shared/lib/telegram'
import { Button } from '../../shared/ui/Button'
import { TextField } from '../../shared/ui/SearchInput'
import { ErrorBanner } from '../../shared/ui/layout'

/** Первый вход: имя и телефон. Дальше эти данные видит салон в записях. */
export function RegisterScreen() {
  const session = useSession()
  const register = useRegister()

  const suggestedName = [session.data?.telegram.firstName, session.data?.telegram.lastName]
    .filter(Boolean)
    .join(' ')

  const [name, setName] = useState(suggestedName)
  const [phone, setPhone] = useState('+375')
  const [touched, setTouched] = useState(false)

  const nameError = touched && name.trim().length < 2 ? 'Введите имя' : undefined
  const phoneError = touched && !isValidPhone(phone) ? 'Проверьте номер телефона' : undefined
  const canSubmit = name.trim().length >= 2 && isValidPhone(phone)

  const submit = () => {
    setTouched(true)
    if (!canSubmit) {
      hapticNotify('warning')
      return
    }
    register.mutate({ name: name.trim(), phone: normalizePhone(phone) })
  }

  return (
    <div className="app-shell">
      <div className="screen-scroll px-4 pt-8">
        <h1 className="text-[26px] font-bold leading-tight">Знакомимся</h1>
        <p className="mt-2 text-[15px] text-ink-muted">
          {session.data?.settings.salonName ?? 'Салон'} — запись занимает меньше минуты. Оставьте имя
          и телефон, чтобы мы могли подтвердить визит.
        </p>

        <div className="mt-6 space-y-4">
          <TextField
            label="Как вас зовут"
            value={name}
            onChange={setName}
            placeholder="Имя"
            error={nameError}
            maxLength={80}
          />
          <TextField
            label="Телефон"
            value={phone}
            onChange={(value) => setPhone(value.replace(/[^\d+]/g, ''))}
            placeholder="+375 29 123 45 67"
            type="tel"
            inputMode="tel"
            error={phoneError}
            maxLength={20}
          />
        </div>

        {register.isError ? (
          <div className="mt-4">
            <ErrorBanner
              message={
                register.error instanceof Error
                  ? register.error.message
                  : 'Не удалось сохранить данные'
              }
            />
          </div>
        ) : null}
      </div>

      <div className="safe-bottom border-t border-line bg-card px-4 pb-3 pt-3">
        <Button fullWidth onClick={submit} loading={register.isPending} disabled={!canSubmit}>
          Продолжить
        </Button>
        <p className="mt-2 text-center text-[12px] text-ink-soft">
          Нажимая «Продолжить», вы соглашаетесь на обработку контактных данных для записи.
        </p>
      </div>
    </div>
  )
}

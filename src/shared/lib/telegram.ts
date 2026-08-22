/** Тонкая обёртка над Telegram WebApp SDK, подключённым скриптом в index.html. */

type HapticStyle = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'

type TelegramWebApp = {
  initData: string
  version: string
  platform: string
  ready(): void
  expand(): void
  close(): void
  setHeaderColor(color: string): void
  setBackgroundColor(color: string): void
  setBottomBarColor?(color: string): void
  enableClosingConfirmation?(): void
  disableVerticalSwipes?(): void
  requestContact?(callback: (ok: boolean) => void): void
  openLink?(url: string, options?: { try_instant_view?: boolean }): void
  BackButton: {
    show(): void
    hide(): void
    onClick(handler: () => void): void
    offClick(handler: () => void): void
  }
  HapticFeedback?: {
    impactOccurred(style: HapticStyle): void
    notificationOccurred(type: 'error' | 'success' | 'warning'): void
    selectionChanged(): void
  }
  initDataUnsafe?: {
    user?: { id: number; first_name?: string; last_name?: string; username?: string }
  }
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp }
  }
}

export function getWebApp(): TelegramWebApp | undefined {
  return window.Telegram?.WebApp
}

export function isInsideTelegram(): boolean {
  const app = getWebApp()
  return Boolean(app && app.initData.length > 0)
}

export function getInitData(): string | null {
  const app = getWebApp()
  return app && app.initData.length > 0 ? app.initData : null
}

/** Base64 без порчи `&` и `%` в заголовках и JSON. */
export function encodeInitData(initData: string): string {
  const bytes = new TextEncoder().encode(initData)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** Приложение белое всегда: тему Telegram намеренно игнорируем. */
export function initTelegram(): void {
  const app = getWebApp()
  if (!app) return
  app.ready()
  app.expand()
  try {
    app.setHeaderColor('#ffffff')
    app.setBackgroundColor('#f2f2f2')
    app.setBottomBarColor?.('#ffffff')
    app.disableVerticalSwipes?.()
  } catch {
    // Старые версии клиента могут не поддерживать часть методов.
  }
}

export function haptic(style: HapticStyle = 'light'): void {
  getWebApp()?.HapticFeedback?.impactOccurred(style)
}

export function hapticNotify(type: 'error' | 'success' | 'warning'): void {
  getWebApp()?.HapticFeedback?.notificationOccurred(type)
}

/** Кнопка «Назад» в шапке Telegram. */
export function useTelegramBackButton(): {
  show(handler: () => void): void
  hide(): void
} {
  return {
    show(handler: () => void) {
      const app = getWebApp()
      if (!app) return
      app.BackButton.onClick(handler)
      app.BackButton.show()
    },
    hide() {
      getWebApp()?.BackButton.hide()
    },
  }
}

/** Внешняя ссылка: в Mini App — через Telegram, иначе в новой вкладке. */
export function openExternal(url: string): void {
  const app = getWebApp()
  if (app?.openLink) {
    app.openLink(url)
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

/** Запросить телефон через Telegram. Возвращает false, если недоступно. */
export function requestContact(): Promise<boolean> {
  const app = getWebApp()
  if (!app?.requestContact) return Promise.resolve(false)
  return new Promise((resolve) => {
    try {
      app.requestContact!((ok) => resolve(ok))
    } catch {
      resolve(false)
    }
  })
}

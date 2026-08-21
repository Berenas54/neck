/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ALLOW_DEV_AUTH?: string
  readonly VITE_DEV_TELEGRAM_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

import { getInitData } from '../lib/telegram'

export class ApiError extends Error {
  code: string
  status: number

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const devAuthEnabled = import.meta.env.VITE_ALLOW_DEV_AUTH === '1'
const devTelegramId = import.meta.env.VITE_DEV_TELEGRAM_ID ?? ''

function authHeaders(): Record<string, string> {
  const initData = getInitData()
  if (initData) {
    // Authorization иногда режется прокси; дублируем в отдельный заголовок.
    return {
      Authorization: `tma ${initData}`,
      'X-Telegram-Init-Data': initData,
    }
  }
  // Локальная разработка в обычном браузере.
  if (devAuthEnabled && devTelegramId) return { 'X-Dev-Telegram-Id': devTelegramId }
  return {}
}

export type QueryParams = Record<string, string | number | string[] | undefined | null>

function buildUrl(path: string, params?: QueryParams): string {
  const url = new URL(`/api/${path.replace(/^\/+/, '')}`, window.location.origin)
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue
      url.searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value))
    }
  }
  return url.toString()
}

async function request<T>(
  method: string,
  path: string,
  options: { params?: QueryParams; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(buildUrl(path, options.params), {
    method,
    headers: {
      ...authHeaders(),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })

  const text = await response.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    const data = payload as { error?: string; message?: string } | null
    throw new ApiError(
      response.status,
      data?.error ?? 'unknown_error',
      data?.message ?? 'Не удалось выполнить запрос. Попробуйте ещё раз.',
    )
  }

  return payload as T
}

export const api = {
  get: <T>(path: string, params?: QueryParams) => request<T>('GET', path, { params }),
  post: <T>(path: string, body?: unknown, params?: QueryParams) =>
    request<T>('POST', path, { body: body ?? {}, params }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body: body ?? {} }),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, { body: body ?? {} }),
  delete: <T>(path: string) => request<T>('DELETE', path),
}

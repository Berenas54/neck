import { encodeInitData, getInitData } from '../lib/telegram'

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
    return { 'X-Telegram-Init-Data': encodeInitData(initData) }
  }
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

function readApiError(status: number, payload: unknown, text: string): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const data = payload as Record<string, unknown>
    if (typeof data.message === 'string' && data.message.trim()) {
      return {
        code: typeof data.error === 'string' ? data.error : 'error',
        message: data.message,
      }
    }
    if (data.error && typeof data.error === 'object') {
      const nested = data.error as Record<string, unknown>
      if (typeof nested.message === 'string' && nested.message.trim()) {
        return { code: String(nested.code ?? 'error'), message: nested.message }
      }
    }
    if (typeof data.error === 'string') {
      return { code: data.error, message: data.error }
    }
  }
  if (text.trim().startsWith('<')) {
    return {
      code: 'html_response',
      message: `Сервер вернул страницу вместо API (код ${status}). Функция /api не поднялась — нужен новый деплой.`,
    }
  }
  const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 180)
  return {
    code: 'unknown_error',
    message: snippet
      ? `Не удалось выполнить запрос (код ${status}): ${snippet}`
      : `Не удалось выполнить запрос (код ${status}).`,
  }
}

async function request<T>(
  method: string,
  path: string,
  options: { params?: QueryParams; body?: unknown } = {},
): Promise<T> {
  const initData = getInitData()
  let body = options.body
  if (initData && method !== 'GET' && method !== 'HEAD') {
    const base = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    body = { ...base, initData, initDataB64: encodeInitData(initData) }
  }

  let response: Response
  try {
    response = await fetch(buildUrl(path, options.params), {
      method,
      headers: {
        ...authHeaders(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'network_error', 'Нет связи с сервером. Проверьте интернет и адрес Vercel.')
  }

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
    const parsed = readApiError(response.status, payload, text)
    throw new ApiError(response.status, parsed.code, parsed.message)
  }

  return payload as T
}

export const api = {
  get: <T>(path: string, params?: QueryParams) => request<T>('GET', path, { params }),
  post: <T>(path: string, body?: unknown, params?: QueryParams) =>
    request<T>('POST', path, { body: body ?? {}, params }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body: body ?? {} }),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, { body: body ?? {} }),
  delete: <T>(path: string) => request<T>('DELETE', path, { body: {} }),
}

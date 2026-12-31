import { api } from './api'

type ErrorKind = 'js_error' | 'unhandled_rejection' | 'pwa_sync'

const recentKeys = new Map<string, number>()
let sentWindowStart = Date.now()
let sentInWindow = 0
let installed = false

export function reportClientError(kind: ErrorKind, err: unknown, context = ''): void {
  const now = Date.now()
  if (now - sentWindowStart > 60_000) {
    sentWindowStart = now
    sentInWindow = 0
  }
  if (sentInWindow >= 10) return

  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? 'Unknown error')
  const stack = err instanceof Error ? err.stack || '' : ''
  const dedupeKey = `${kind}:${context}:${message}`
  const lastSent = recentKeys.get(dedupeKey)
  if (lastSent && now - lastSent < 30_000) return

  if (recentKeys.size > 100) {
    for (const [k, ts] of recentKeys.entries()) {
      if (now - ts >= 60_000) {
        recentKeys.delete(k)
      }
    }
  }

  recentKeys.set(dedupeKey, now)
  sentInWindow++

  api
    .reportClientError({
      kind,
      message: message.slice(0, 500),
      stack: stack.slice(0, 1500),
      url: typeof location !== 'undefined' ? location.pathname : '',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      context,
    })
    .catch(() => {
      // Never cascade error reporting failures
    })
}

export function installGlobalErrorHandlers(): void {
  if (installed || typeof window === 'undefined') return
  installed = true

  window.addEventListener('error', (event) => {
    reportClientError(
      'js_error',
      event.error || event.message || 'Unhandled window error',
      `${event.filename || ''}:${event.lineno || 0}`,
    )
  })

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('unhandled_rejection', event.reason || 'Unhandled promise rejection', 'promise')
  })
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

/**
 * Transient messages that appear over the page.
 *
 * The forms already show an inline Alert, and that stays: it is the durable
 * record of what happened, it survives a scroll, and a screen reader can go
 * back to it. The toast is the part a pastor actually notices — on a phone the
 * submit button sits well below the fold, so an alert rendered at the top of
 * the page announces success somewhere the thumb cannot see.
 *
 * Errors linger roughly twice as long as confirmations. A confirmation only has
 * to be seen; an error has to be read, and often copied to somebody else.
 */

export type ToastTone = 'success' | 'error' | 'warning' | 'info'

export interface ToastMessage {
  id: number
  tone: ToastTone
  title: string
  body?: string
}

interface ToastApi {
  push: (toast: Omit<ToastMessage, 'id'>) => void
  success: (title: string, body?: string) => void
  error: (title: string, body?: string) => void
  info: (title: string, body?: string) => void
  warning: (title: string, body?: string) => void
  dismiss: (id: number) => void
}

const ToastContext = createContext<ToastApi | null>(null)

/** How long each tone stays up, in milliseconds. */
const LIFETIME: Record<ToastTone, number> = {
  success: 6000,
  info: 6000,
  warning: 9000,
  error: 11000,
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, number>())

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timers.current.delete(id)
    }
    setToasts((current) => current.filter((t) => t.id !== id))
  }, [])

  const push = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      const id = nextId.current++
      setToasts((current) => {
        // Three at once is already more than anyone reads. The oldest goes
        // rather than the newest, so the message about what just happened is
        // never the one dropped.
        const next = [...current, { ...toast, id }]
        return next.length > 3 ? next.slice(next.length - 3) : next
      })
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(id), LIFETIME[toast.tone]),
      )
    },
    [dismiss],
  )

  // Clear every pending timer on unmount, or a hot reload leaves callbacks
  // firing into a provider that no longer exists.
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer)
      pending.clear()
    }
  }, [])

  const api = useMemo<ToastApi>(
    () => ({
      push,
      dismiss,
      success: (title, body) => push({ tone: 'success', title, body }),
      error: (title, body) => push({ tone: 'error', title, body }),
      info: (title, body) => push({ tone: 'info', title, body }),
      warning: (title, body) => push({ tone: 'warning', title, body }),
    }),
    [push, dismiss],
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (!api) throw new Error('useToast must be used inside <ToastProvider>')
  return api
}

const TONE: Record<ToastTone, { shell: string; stripe: string; icon: ReactNode }> = {
  success: {
    shell: 'bg-white text-navy-800 ring-emerald-200',
    stripe: 'bg-emerald-500',
    icon: (
      <path d="M4 10.5l4 4 8-8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    ),
  },
  error: {
    shell: 'bg-white text-navy-800 ring-red-200',
    stripe: 'bg-[#C0392B]',
    icon: <path d="M10 5.5v6M10 14.4v.1" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />,
  },
  warning: {
    shell: 'bg-white text-navy-800 ring-gold-200',
    stripe: 'bg-gold-500',
    icon: <path d="M10 5.5v6M10 14.4v.1" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />,
  },
  info: {
    shell: 'bg-white text-navy-800 ring-navy-200',
    stripe: 'bg-navy-500',
    icon: <path d="M10 9v5.5M10 5.6v.1" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />,
  },
}

const ICON_COLOR: Record<ToastTone, string> = {
  success: 'text-emerald-600',
  error: 'text-[#C0392B]',
  warning: 'text-gold-600',
  info: 'text-navy-500',
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[]
  onDismiss: (id: number) => void
}) {
  if (toasts.length === 0) return null

  return (
    <div
      className="toast-viewport pointer-events-none fixed inset-x-0 top-0 z-[70] flex flex-col items-center gap-2 px-3 pt-3 sm:items-end sm:px-5 sm:pt-5"
      // Polite rather than assertive: a pastor mid-sentence in the note field
      // should not have their screen reader interrupted by a confirmation.
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const tone = TONE[toast.tone]
        return (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={`toast-item pointer-events-auto flex w-full max-w-md items-stretch gap-0 overflow-hidden rounded-xl shadow-lg ring-1 ${tone.shell}`}
          >
            <span className={`w-1.5 shrink-0 ${tone.stripe}`} aria-hidden />
            <div className="flex min-w-0 flex-1 items-start gap-2.5 p-3 sm:p-3.5">
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                className={`mt-0.5 shrink-0 ${ICON_COLOR[toast.tone]}`}
                aria-hidden
              >
                {tone.icon}
              </svg>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug text-navy-900">{toast.title}</p>
                {toast.body && (
                  <p className="mt-0.5 break-words text-sm leading-snug text-navy-600">
                    {toast.body}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss"
                className="-m-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-navy-300 hover:bg-navy-50 hover:text-navy-600"
              >
                <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden>
                  <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

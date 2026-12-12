import { useMemo, useState } from 'react'
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore'
import SundayPicker from './SundayPicker'
import { Alert, Field } from './ui'
import { useAuth } from '../context/AuthContext'
import { useOpenSundays } from '../hooks/useOpenSundays'
import { COLLECTIONS, db } from '../lib/firebase'
import { formatSundayLong, latestSelectableSunday, todayISO } from '../lib/sundays'

/**
 * Re-opening one past Sunday for every parish at once.
 *
 * The per-parish exception is right when one pastor rings in, but when a whole
 * Sunday was lost (a network outage across the province, a service moved) the
 * province would otherwise have to grant it parish by parish. This is the
 * switch for that: one document opens the Sunday for everybody, including a
 * parish confirmed after it was opened, and deleting it closes the Sunday again.
 */
export default function OpenSundayForAll() {
  const { user, isSuperAdmin } = useAuth()
  const { openSundays } = useOpenSundays()

  const [date, setDate] = useState(() => latestSelectableSunday() || todayISO())
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  const open = useMemo(
    () => [...openSundays].sort((a, b) => b.date.localeCompare(a.date)),
    [openSundays],
  )
  const alreadyOpen = open.some((s) => s.date === date)

  if (!isSuperAdmin) return null

  async function openForAll(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      await setDoc(doc(db, COLLECTIONS.openSundays, date), {
        date,
        reason: reason.trim(),
        openedBy: user?.email ?? '',
        createdAt: serverTimestamp(),
      })
      setMessage({
        tone: 'success',
        text: `${formatSundayLong(date)} is now open to every parish. Close it again once they have filed.`,
      })
      setReason('')
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  async function close(id: string) {
    try {
      await deleteDoc(doc(db, COLLECTIONS.openSundays, id))
      setMessage({ tone: 'success', text: `${formatSundayLong(id)} is closed again.` })
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-lg font-semibold text-navy-900">Open a Sunday for every parish</h2>
      <p className="mt-1 text-sm text-navy-600">
        Use this when the whole province needs a second chance at a Sunday. Every parish can file
        for it until you close it again. The daily cut-off still applies on the day a parish files.
      </p>

      {message && (
        <div className="mt-4">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}

      <form onSubmit={openForAll} className="mt-4 space-y-4">
        <Field label="Sunday" required>
          <SundayPicker value={date} onChange={setDate} />
        </Field>

        <Field label="Reason (optional)" hint="Kept on record so the province can see why.">
          <input
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            placeholder="e.g. no network across the province that Sunday"
          />
        </Field>

        <button
          type="submit"
          className="btn-gold w-full sm:w-auto"
          disabled={busy || !date || alreadyOpen}
        >
          {busy
            ? 'Opening…'
            : alreadyOpen
              ? 'This Sunday is already open'
              : 'Open this Sunday for every parish'}
        </button>
      </form>

      {open.length > 0 && (
        <div className="mt-6 border-t border-navy-100 pt-4">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-navy-500">
            Open to every parish ({open.length})
          </h3>
          <ul className="mt-3 space-y-2">
            {open.map((s) => (
              <li
                key={s.id}
                className="flex flex-col gap-2 rounded-lg border border-navy-100 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-medium text-navy-900">{formatSundayLong(s.date)}</p>
                  {s.reason && <p className="mt-0.5 text-navy-500">{s.reason}</p>}
                </div>
                <button
                  type="button"
                  className="btn-ghost btn-sm shrink-0"
                  onClick={() => void close(s.id)}
                >
                  Close it
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-navy-500">
            Closing a Sunday stops any more returns for it. Returns already filed are kept.
          </p>
        </div>
      )}
    </section>
  )
}

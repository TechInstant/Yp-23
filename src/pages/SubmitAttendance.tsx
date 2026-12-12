import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { useToast } from '../components/Toast'
import { Alert, Field, SkeletonForm } from '../components/ui'
import { useParishes } from '../hooks/useParishes'
import { useOpenSundays } from '../hooks/useOpenSundays'
import { useSubmissionExceptions } from '../hooks/useSubmissionExceptions'
import { useSubmissionSettings } from '../hooks/useSubmissionSettings'
import { celebrate } from '../lib/celebrate'
import { COLLECTIONS, db } from '../lib/firebase'
import {
  isWithinCutoff,
  minutesToLabel,
  NO_CUTOFF,
  utcToWatMinutes,
} from '../lib/submissionWindow'
import {
  formatSundayLong,
  hasStarted,
  isSubmissionDay,
  nextSubmissionSunday,
  SEASON_START,
  todayISO,
} from '../lib/sundays'

type Status =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; parish: string; date: string; attendance: number }
  | { kind: 'error'; message: string }

/** Nigerian numbers as written in the directory: 11 digits, or the +234 form. */
function normalisePhone(raw: string): string {
  return raw.replace(/[^\d+]/g, '')
}

export default function SubmitAttendance() {
  const { active, loading, error } = useParishes()
  const toast = useToast()

  const [parishId, setParishId] = useState('')
  const [phone, setPhone] = useState('')
  const [date, setDate] = useState(() => todayISO())
  const [attendance, setAttendance] = useState('')
  const [note, setNote] = useState('')

  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [existing, setExisting] = useState<{ attendance: number } | null>(null)
  const [checking, setChecking] = useState(false)

  const started = hasStarted()
  const openToday = isSubmissionDay()
  const nextSunday = nextSubmissionSunday()
  const { exceptions } = useSubmissionExceptions()
  const { openSundays } = useOpenSundays()
  const { closesAtUtcMinutes } = useSubmissionSettings()

  // Re-checked on a timer so a form left open through the deadline closes
  // itself, rather than looking available and then being refused on submit.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(tick)
  }, [])

  const cutoffWat = utcToWatMinutes(closesAtUtcMinutes)
  const hasCutoff = cutoffWat < NO_CUTOFF
  const beforeCutoff = isWithinCutoff(closesAtUtcMinutes, now)

  // Sundays this parish may file for: today if it is one, plus any the
  // province has re-opened for every parish or for them specifically.
  const allowedDates = useMemo(() => {
    const granted = [
      ...openSundays.map((s) => s.date),
      ...exceptions.filter((e) => e.parishId === parishId).map((e) => e.date),
    ]
    const all = openToday ? [todayISO(), ...granted] : granted
    return [...new Set(all)].sort().reverse()
  }, [openSundays, exceptions, parishId, openToday])
  const hasReopened = allowedDates.some((d) => d !== todayISO())

  const canSubmit = allowedDates.length > 0 && beforeCutoff
  const parish = active.find((p) => p.id === parishId) ?? null

  /*
   * The name this return will be filed under, taken from the parish record
   * rather than typed.
   *
   * It used to be a free-text box, which meant a return could be filed for any
   * confirmed parish under any name at all — and one already had been, by
   * somebody other than the pastor who confirmed the parish. The rules enforce
   * the match now; showing it read-only is what stops an honest pastor tripping
   * over that rule because they wrote "Pst. John" one week and "John" the next.
   */
  const filingPastor = (parish?.pastorName ?? '').trim()

  const options = useMemo(
    () => [...active].sort((a, b) => a.name.localeCompare(b.name)),
    [active],
  )

  // Show what is already on file for this parish/Sunday before the pastor fills
  // anything in — the write is create-only, so a duplicate is impossible, but
  // discovering that after typing is needlessly annoying.
  useEffect(() => {
    if (!parishId || !date) {
      setExisting(null)
      return
    }
    let cancelled = false
    setChecking(true)
    getDoc(doc(db, COLLECTIONS.attendance, `${parishId}_${date}`))
      .then((snap) => {
        if (cancelled) return
        setExisting(snap.exists() ? { attendance: snap.data().attendance as number } : null)
      })
      .catch(() => {
        if (!cancelled) setExisting(null)
      })
      .finally(() => {
        if (!cancelled) setChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [parishId, date])

  useEffect(() => {
    if (allowedDates.length > 0 && !allowedDates.includes(date)) setDate(allowedDates[0])
  }, [allowedDates, date])

  /**
   * Every refusal goes to both places: the inline alert, which stays put and can
   * be re-read, and a toast, which is the part a pastor sees when the button
   * they just pressed is below the fold on a phone.
   */
  function fail(title: string, message: string) {
    setStatus({ kind: 'error', message })
    toast.error(title, message)
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!parish) {
      fail('No parish selected', 'Choose your parish from the list first.')
      return
    }

    // The rules refuse a return for a parish nobody has claimed, so stop here
    // with an explanation rather than a permission error.
    if (!filingPastor) {
      fail(
        'Parish not confirmed',
        `${parish.name} has not been confirmed yet. Confirm the parish first, then file the return.`,
      )
      return
    }

    const cleanPhone = normalisePhone(phone)
    if (cleanPhone.length < 7 || cleanPhone.length > 25) {
      fail('Check the phone number', 'Enter a reachable phone number.')
      return
    }

    // Checked again at submit time: the form may have been open since before
    // the deadline passed, and the rules would refuse the write anyway.
    if (!isWithinCutoff(closesAtUtcMinutes)) {
      fail(
        `Returns closed at ${minutesToLabel(cutoffWat)}`,
        'Send your figure to the provincial admin and they will record it for you.',
      )
      return
    }

    if (!allowedDates.includes(date)) {
      fail(
        'That Sunday is closed',
        'Returns are filed on the Sunday itself. Reload the page, or send your figure to the provincial admin.',
      )
      return
    }

    const count = Number(attendance)
    if (!Number.isInteger(count) || count < 0) {
      fail('Check the figure', 'Attendance must be a whole number, 0 or more.')
      return
    }

    setStatus({ kind: 'saving' })
    try {
      await setDoc(doc(db, COLLECTIONS.attendance, `${parish.id}_${date}`), {
        parishId: parish.id,
        parishName: parish.name,
        // Taken from the parish record, never from an input. The rules require
        // it to match, so anything else here is a write that cannot succeed.
        pastorName: filingPastor,
        date,
        attendance: count,
        note: note.trim(),
        source: 'parish-form',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })

      // Refresh the province's contact card. Best-effort: the return is already
      // saved and is the thing that matters.
      try {
        await setDoc(
          doc(db, COLLECTIONS.parishContacts, parish.id),
          {
            phone: cleanPhone,
            pastorName: filingPastor,
            lastSeenOn: date,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        )
      } catch {
        /* contact refresh is not worth failing the submission over */
      }

      setStatus({ kind: 'saved', parish: parish.name, date, attendance: count })
      setAttendance('')
      setNote('')
      setExisting({ attendance: count })

      toast.success(
        `${parish.name} recorded`,
        `${count.toLocaleString()} in attendance on ${formatSundayLong(date)}. Thank you.`,
      )
      celebrate()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes('permission')) {
        // Two different refusals arrive as the same permission error: a return
        // already on file for this Sunday, and a name that does not match the
        // parish record. The pastor is told which one applies to them.
        fail(
          'Not saved',
          existing
            ? `A return for ${parish.name} on ${formatSundayLong(date)} is already on file. Ask the provincial admin to correct it.`
            : `${parish.name} is on record as ${filingPastor}. Returns can only be filed under that name — ask the provincial admin if it needs changing.`,
        )
      } else {
        fail('Not saved', message)
      }
    }
  }

  if (loading) return <SkeletonForm fields={5} />
  if (error) {
    return (
      <Alert tone="error" title="Could not load the parish list">
        {error}
      </Alert>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-navy-900">Submit Sunday attendance</h1>
        <p className="mt-2 text-navy-600">
          One return per parish per Sunday — the total number present at the service.
        </p>
      </header>

      {!started ? (
        <Alert tone="warning" title="Returns are not open yet">
          The exercise begins on <strong>{formatSundayLong(SEASON_START)}</strong>. You can fill
          this form in on that Sunday.
        </Alert>
      ) : (
        !canSubmit &&
        (allowedDates.length > 0 && !beforeCutoff ? (
          <Alert tone="warning" title={`Returns closed at ${minutesToLabel(cutoffWat)}`}>
            <p>
              Today&apos;s submissions have closed. Send your figure to the provincial admin and
              they will record it for you.
            </p>
          </Alert>
        ) : (
          <Alert tone="warning" title="Returns are only filed on Sundays">
            <p>
              This form opens on the day of the service. Come back on{' '}
              <strong>{nextSunday ? formatSundayLong(nextSunday) : 'the next Sunday'}</strong> and
              submit your figure then.
            </p>
            <p className="mt-2">
              If your parish missed a Sunday, send the figure to the provincial admin. They can
              record it, or re-open that Sunday so you can file it yourself.
            </p>
          </Alert>
        ))
      )}

      {canSubmit && hasCutoff && (
        <p className="text-sm text-navy-600">
          Returns close at <strong>{minutesToLabel(cutoffWat)}</strong> today.
        </p>
      )}

      {status.kind === 'saved' && (
        <Alert tone="success" title="Return recorded">
          <p>
            <strong>{status.parish}</strong> — {formatSundayLong(status.date)} —{' '}
            <strong>{status.attendance.toLocaleString()}</strong> in attendance.
          </p>
          <p className="mt-1">
            Submitting for another parish? Change the parish below and enter the next figure.
          </p>
        </Alert>
      )}

      {status.kind === 'error' && (
        <Alert tone="error" title="Not saved">
          {status.message}
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="card space-y-5 p-6">
        <Field label="Parish" required hint="Can't find yours? Register it — link below.">
          <select
            className="input"
            value={parishId}
            onChange={(e) => setParishId(e.target.value)}
            required
          >
            <option value="">Select your parish…</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.pastorName.trim() ? '' : ' (not confirmed yet)'}
              </option>
            ))}
          </select>
        </Field>

        {/*
          Unconfirmed parishes stay in the list rather than being filtered out.
          A parish that simply vanished would read as missing, and the pastor
          would register a duplicate instead of confirming the one already there.
        */}
        {parish && !parish.pastorName.trim() && (
          <Alert tone="warning" title="Confirm this parish first">
            <p>
              Nobody has put their name against <strong>{parish.name}</strong> yet, so returns
              cannot be filed for it.
            </p>
            <p className="mt-2">
              <Link to="/register" className="font-medium underline">
                Confirm your parish
              </Link>{' '}
              with your name and phone number. It takes a moment and is only needed once, then
              come back here.
            </p>
          </Alert>
        )}

        <div className="grid gap-5 sm:grid-cols-2">
          {/*
            Shown, not typed. The pastor of record is set once when the parish is
            confirmed, and the return must be filed under that name — so there is
            nothing here for anybody to get wrong, and nothing to fill in with
            somebody else's name.
          */}
          <Field
            label="Pastor of record"
            hint={
              filingPastor
                ? 'Set when this parish was confirmed. Ask the provincial admin if it needs changing.'
                : undefined
            }
          >
            <p
              className={`input flex items-center bg-navy-50 font-medium ${
                filingPastor ? 'text-navy-800' : 'text-navy-400'
              }`}
            >
              {parish ? filingPastor || 'Not confirmed yet' : 'Select your parish first'}
            </p>
          </Field>

          <Field label="Phone number" required hint="Seen only by provincial admins.">
            <input
              className="input"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 07024444000"
              maxLength={25}
              autoComplete="tel"
              required
            />
          </Field>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label="Sunday"
            hint={
              hasReopened
                ? 'The province has re-opened an earlier Sunday for you.'
                : 'Returns are filed on the day of the service.'
            }
          >
            {allowedDates.length > 1 ? (
              <select className="input" value={date} onChange={(e) => setDate(e.target.value)}>
                {allowedDates.map((d) => (
                  <option key={d} value={d}>
                    {formatSundayLong(d)}
                    {d === todayISO() ? ' (today)' : ' — re-opened for you'}
                  </option>
                ))}
              </select>
            ) : (
              <p className="input bg-navy-50 font-medium text-navy-800">
                {canSubmit ? formatSundayLong(date) : 'Not open today'}
              </p>
            )}
          </Field>

          <Field label="Number in attendance" required>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={0}
              max={100000}
              step={1}
              value={attendance}
              onChange={(e) => setAttendance(e.target.value)}
              placeholder="e.g. 84"
              required
            />
          </Field>
        </div>

        {checking && <p className="text-xs text-navy-500">Checking for an existing return…</p>}

        {existing && status.kind !== 'saved' && (
          <Alert tone="warning" title="Already submitted">
            A return of <strong>{existing.attendance.toLocaleString()}</strong> is on file for this
            parish on {formatSundayLong(date)}. Submitting again will be rejected — contact the
            provincial admin if the figure needs correcting.
          </Alert>
        )}

        <Field
          label="Note (optional)"
          hint="Convention, joint service, harvest — anything that explains an unusual figure."
        >
          <textarea
            className="input min-h-[80px] resize-y"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Leave blank for a normal Sunday"
          />
        </Field>

        <div className="flex flex-col gap-3 border-t border-navy-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="submit"
            className="btn-primary w-full sm:w-auto"
            disabled={
              status.kind === 'saving' ||
              !parish ||
              !parish.pastorName.trim() ||
              Boolean(existing) ||
              !started ||
              !canSubmit
            }
          >
            {status.kind === 'saving' ? 'Saving…' : 'Submit attendance'}
          </button>
          <span className="text-center text-sm text-navy-500 sm:text-left">
            Parish not listed?{' '}
            <Link to="/register" className="font-medium text-navy-800 underline">
              Register it first
            </Link>
          </span>
        </div>
      </form>
    </div>
  )
}

import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore'
import SundayPicker from '../../components/SundayPicker'
import { Alert, EmptyState, Field, Modal, SkeletonList } from '../../components/ui'
import { useAuth } from '../../context/AuthContext'
import { useAttendance } from '../../hooks/useAttendance'
import { useParishes } from '../../hooks/useParishes'
import { downloadCsv, parseCsv, toCsv } from '../../lib/csv'
import { COLLECTIONS, db } from '../../lib/firebase'
import { normaliseParishName } from '../../lib/parishName'
import {
  formatSundayLong,
  isSelectableSunday,
  isTrackedSunday,
  latestSelectableSunday,
  RANGE_PRESETS,
  resolveRange,
  type RangePresetKey,
} from '../../lib/sundays'
import type { AttendanceRecord, Parish } from '../../types'

export default function AttendanceAdmin() {
  const [preset, setPreset] = useState<RangePresetKey>('last8')
  const range = useMemo(() => resolveRange(preset), [preset])

  const { isSuperAdmin } = useAuth()
  const { active, loading: parishesLoading } = useParishes()
  const { records, loading, error } = useAttendance(range)

  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<AttendanceRecord | null>(null)
  const [adding, setAdding] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return [...records]
      .filter((r) => {
        if (!needle) return true
        return `${r.parishName} ${r.pastorName} ${r.note}`.toLowerCase().includes(needle)
      })
      .sort((a, b) => b.date.localeCompare(a.date) || a.parishName.localeCompare(b.parishName))
  }, [records, search])

  const total = filtered.reduce((s, r) => s + r.attendance, 0)


  async function saveEdit(raw: string, note: string) {
    if (!editing) return
    /*
     * The raw text is checked, not the parsed number.
     *
     * Number('') is 0, which is a whole number and is not negative, so a guard
     * on the parsed value passes an empty box straight through and stores a
     * real-looking zero — indistinguishable from a service nobody attended, and
     * it would drag that parish's average down for the rest of the season. The
     * CSV import already checked the text for exactly this reason; this path
     * did not.
     */
    const trimmed = raw.trim()
    const value = Number(trimmed)
    if (trimmed === '' || !Number.isInteger(value) || value < 0) {
      setMessage({ tone: 'error', text: 'Enter the attendance as a whole number, 0 or more.' })
      return
    }
    try {
      await updateDoc(doc(db, COLLECTIONS.attendance, editing.id), {
        attendance: value,
        note,
        updatedAt: serverTimestamp(),
      })
      setMessage({
        tone: 'success',
        text: `${editing.parishName} — ${formatSundayLong(editing.date)} updated to ${value}.`,
      })
      setEditing(null)
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  async function removeRecord(record: AttendanceRecord) {
    if (
      !window.confirm(
        `Delete the ${record.parishName} return for ${formatSundayLong(record.date)}?\n\nThe parish will then be able to submit that Sunday again.`,
      )
    )
      return
    await deleteDoc(doc(db, COLLECTIONS.attendance, record.id))
    setMessage({ tone: 'success', text: 'Return deleted.' })
  }

  /**
   * Bulk backfill from a `parishName,date,attendance,note` sheet. Parishes are
   * matched by name so the sheet can be typed from the paper returns; anything
   * that does not match a live parish or a tracked Sunday is reported back
   * rather than silently dropped.
   */
  async function handleImport(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    setMessage(null)

    try {
      const rows = parseCsv(await file.text())
      /*
       * Names are matched loosely, and ambiguity is refused rather than guessed.
       *
       * A plain Map keyed on the exact name silently kept the last of any two
       * parishes sharing one — so a backfill row could land on the wrong
       * parish's record with no warning at all. Matching the way a person reads
       * a name also lets "COMFORTER PARISH" in a sheet find "COMFORTER", while
       * a genuinely ambiguous name is reported instead of picked at random.
       */
      const byName = new Map<string, Parish[]>()
      for (const p of active) {
        const key = normaliseParishName(p.name)
        const bucket = byName.get(key)
        if (bucket) bucket.push(p)
        else byName.set(key, [p])
      }
      const valid: { parish: Parish; date: string; count: number; note: string }[] = []
      const rejected: string[] = []

      for (const row of rows) {
        const matches = byName.get(normaliseParishName(row.parishName ?? '')) ?? []
        const parish = matches.length === 1 ? matches[0] : undefined
        const date = (row.date ?? '').trim()
        const raw = (row.attendance ?? '').trim()
        // Number('') is 0, so a blank cell would import as a genuine zero
        // attendance rather than being rejected. Check the text, not the number.
        const count = raw === '' ? Number.NaN : Number(raw)

        if (matches.length > 1)
          rejected.push(
            `${row.parishName} — matches ${matches.length} parishes, so it is not clear which one. Resolve the duplicate under Parishes first.`,
          )
        else if (!parish) rejected.push(`${row.parishName || '(blank)'} — no such active parish`)
        else if (!isTrackedSunday(date))
          rejected.push(`${parish.name} — "${date}" is not a Sunday in the tracking window`)
        else if (raw === '')
          rejected.push(`${parish.name} ${date} — attendance is blank`)
        else if (!Number.isInteger(count) || count < 0)
          rejected.push(`${parish.name} ${date} — "${row.attendance}" is not a whole number`)
        else valid.push({ parish, date, count, note: (row.note ?? '').trim() })
      }

      /*
       * Rows for a Sunday a parish has already filed are dropped, not merged.
       *
       * A merge-set on an existing document counts as an *update* in the rules,
       * and updating a return is super-admin only. A single such row would
       * reject the whole writeBatch atomically — so re-importing a mostly-new
       * sheet imported nothing at all and reported a bare permissions error.
       */
      const existingIds = new Set(records.map((r) => r.id))
      const already = valid.filter((v) => existingIds.has(`${v.parish.id}_${v.date}`))
      const fresh = valid.filter((v) => !existingIds.has(`${v.parish.id}_${v.date}`))

      for (let i = 0; i < fresh.length; i += 400) {
        const batch = writeBatch(db)
        for (const v of fresh.slice(i, i + 400)) {
          batch.set(
            doc(db, COLLECTIONS.attendance, `${v.parish.id}_${v.date}`),
            {
              parishId: v.parish.id,
              parishName: v.parish.name,
              pastorName: v.parish.pastorName || 'Recorded by admin',
              date: v.date,
              attendance: v.count,
              note: v.note,
              source: 'admin',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          )
        }
        await batch.commit()
      }

      setMessage({
        tone: rejected.length > 0 ? 'error' : 'success',
        text:
          `Imported ${fresh.length} return${fresh.length === 1 ? '' : 's'}.` +
          (already.length
            ? ` Skipped ${already.length} already on file — a super admin can correct those one at a time.`
            : '') +
          (rejected.length
            ? ` Rejected ${rejected.length}: ${rejected.slice(0, 5).join('; ')}${
                rejected.length > 5 ? '…' : ''
              }`
            : ''),
      })
    } catch (err) {
      setMessage({
        tone: 'error',
        text: `Import failed: ${err instanceof Error ? err.message : String(err)}`,
      })
    } finally {
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  function exportCsv() {
    downloadCsv(
      `yp23-attendance-${range.from}-to-${range.to}.csv`,
      toCsv(filtered, [
        { key: 'date', header: 'Sunday' },
        { key: 'parishName', header: 'Parish' },
        { key: 'pastorName', header: 'Filed by' },
        { key: 'attendance', header: 'Attendance' },
        { key: 'note', header: 'Note' },
        { key: 'source', header: 'Source' },
      ]),
    )
  }

  if (parishesLoading) return <SkeletonList rows={5} />

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Attendance returns</h1>
          <p className="mt-1 text-sm text-navy-600">
            {filtered.length} records · {total.toLocaleString()} people counted
          </p>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="no-scrollbar flex w-full max-w-full overflow-x-auto rounded-lg border border-navy-200 bg-white p-1 sm:w-auto">
            {RANGE_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setPreset(p.key)}
                className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  preset === p.key ? 'bg-navy-900 text-white shadow-sm' : 'text-navy-600 hover:bg-navy-50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <button type="button" className="btn-ghost btn-sm" onClick={exportCsv}>
              Export CSV
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => fileInput.current?.click()}
            >
              Import CSV
            </button>
            <button
              type="button"
              className="btn-primary btn-sm col-span-2 sm:col-span-1"
              onClick={() => setAdding(true)}
            >
              + Record a return
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImport}
          />
        </div>
      </header>

      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}

      <input
        className="input sm:max-w-sm"
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search parish, pastor or note…"
      />

      {loading ? (
        <SkeletonList rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No returns in this range"
          action={
            <button type="button" className="btn-primary btn-sm" onClick={() => setAdding(true)}>
              + Record a return now
            </button>
          }
        >
          Widen the date range, or record one on behalf of a parish that reported by phone.
        </EmptyState>
      ) : (
        <>
        {/*
          A six-column table needs 760px. On a 360px phone that means over half
          of every row — including the Edit and Delete buttons, which sit
          furthest right — is off-screen until you scroll sideways through it.
          Phones get the same records as stacked cards instead; the table
          returns at sm, where there is room for it.
        */}
        <ul className="grid gap-3 sm:hidden">
          {filtered.map((r) => (
            <li key={r.id} className="card flex flex-col justify-between gap-3 p-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      to={`/admin/parishes/${r.parishId}`}
                      className="block font-semibold text-navy-900 hover:underline"
                    >
                      {r.parishName}
                    </Link>
                    <p className="mt-0.5 text-xs text-navy-500">{formatSundayLong(r.date)}</p>
                  </div>
                  <span className="shrink-0 text-xl font-bold tabular-nums text-navy-900">
                    {r.attendance.toLocaleString()}
                  </span>
                </div>

                <p className="mt-2 text-sm text-navy-600">
                  Filed by <span className="font-medium text-navy-800">{r.pastorName || 'unknown'}</span>
                </p>
                {r.note && (
                  <p className="mt-1.5 rounded-md bg-navy-50 px-2.5 py-1.5 text-xs text-navy-700">
                    {r.note}
                  </p>
                )}
              </div>

              <div
                className={`grid gap-2 border-t border-navy-100 pt-3 ${
                  isSuperAdmin ? 'grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {isSuperAdmin && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => setEditing(r)}
                  >
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  className="btn-danger btn-sm"
                  onClick={() => void removeRecord(r)}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="card hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[760px]">
            <thead className="border-b border-navy-100 bg-navy-50">
              <tr>
                <th className="th">Sunday</th>
                <th className="th">Parish</th>
                <th className="th">Filed by</th>
                <th className="th text-right">Attendance</th>
                <th className="th">Note</th>
                <th className="th text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-50">
              {filtered.map((r) => (
                <tr key={r.id} className="hover:bg-navy-50/60">
                  <td className="td whitespace-nowrap">{formatSundayLong(r.date)}</td>
                  <td className="td">
                    <Link
                      to={`/admin/parishes/${r.parishId}`}
                      className="font-medium text-navy-900 hover:underline"
                    >
                      {r.parishName}
                    </Link>
                  </td>
                  <td className="td text-navy-600">{r.pastorName || '—'}</td>
                  <td className="td text-right font-semibold tabular-nums">
                    {r.attendance.toLocaleString()}
                  </td>
                  <td className="td max-w-[220px] truncate text-navy-500" title={r.note}>
                    {r.note || '—'}
                  </td>
                  <td className="td">
                    <div className="flex justify-end gap-1.5">
                      {isSuperAdmin && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => setEditing(r)}
                        >
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-danger btn-sm"
                        onClick={() => void removeRecord(r)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      <EditModal record={editing} onClose={() => setEditing(null)} onSave={saveEdit} />

      <AddModal
        open={adding}
        parishes={active}
        existingIds={new Set(records.map((r) => r.id))}
        canOverwrite={isSuperAdmin}
        onClose={() => setAdding(false)}
        onSaved={(text) => {
          setMessage({ tone: 'success', text })
          setAdding(false)
        }}
        onError={(text) => setMessage({ tone: 'error', text })}
      />
    </div>
  )
}

function EditModal({
  record,
  onClose,
  onSave,
}: {
  record: AttendanceRecord | null
  onClose: () => void
  /** Raw field text: an empty box must be distinguishable from a typed 0. */
  onSave: (raw: string, note: string) => Promise<void>
}) {
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  // Reset the fields whenever a different record is opened.
  const key = record?.id ?? ''
  const [lastKey, setLastKey] = useState('')
  if (key !== lastKey) {
    setLastKey(key)
    setValue(record ? String(record.attendance) : '')
    setNote(record?.note ?? '')
  }

  if (!record) return null

  return (
    <Modal
      open
      title={`${record.parishName} — ${formatSundayLong(record.date)}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              await onSave(value, note.trim())
              setBusy(false)
            }}
          >
            {busy ? 'Saving…' : 'Save correction'}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Number in attendance" required>
          <input
            className="input"
            type="number"
            min={0}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        <Field label="Note">
          <textarea
            className="input min-h-[70px] resize-y"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}

function AddModal({
  open,
  parishes,
  existingIds,
  canOverwrite,
  onClose,
  onSaved,
  onError,
}: {
  open: boolean
  parishes: Parish[]
  /** Ids of returns already on file, so an overwrite can be caught early. */
  existingIds: Set<string>
  /** Only a super admin may overwrite an existing return. */
  canOverwrite: boolean
  onClose: () => void
  onSaved: (text: string) => void
  onError: (text: string) => void
}) {
  const [parishId, setParishId] = useState('')
  const [date, setDate] = useState(() => latestSelectableSunday())
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const options = useMemo(
    () => [...parishes].sort((a, b) => a.name.localeCompare(b.name)),
    [parishes],
  )

  async function save() {
    const parish = parishes.find((p) => p.id === parishId)
    if (!parish) return
    if (!isSelectableSunday(date)) {
      onError(
        date
          ? `${formatSundayLong(date)} has not happened yet.`
          : 'Choose the Sunday this attendance is for.',
      )
      return
    }
    const trimmed = value.trim()
    const count = Number(trimmed)
    if (trimmed === '' || !Number.isInteger(count) || count < 0) {
      onError('Attendance must be a whole number, 0 or more.')
      return
    }

    // Overwriting an existing return is an *update* in the rules, which only a
    // super admin may do. Say so plainly rather than letting Firebase return a
    // bare permissions error after the form is filled in.
    if (existingIds.has(`${parish.id}_${date}`) && !canOverwrite) {
      onError(
        `${parish.name} has already filed for ${formatSundayLong(date)}. Only a super admin can change a return that is already on file.`,
      )
      return
    }

    setBusy(true)
    try {
      // Admin writes overwrite deliberately: this is the correction path for a
      // parish that phoned its figure in, or got it wrong the first time.
      await setDoc(
        doc(db, COLLECTIONS.attendance, `${parish.id}_${date}`),
        {
          parishId: parish.id,
          parishName: parish.name,
          pastorName: parish.pastorName || 'Recorded by admin',
          date,
          attendance: count,
          note: note.trim(),
          source: 'admin',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      )
      onSaved(`${parish.name} — ${formatSundayLong(date)} recorded as ${count}.`)
      setValue('')
      setNote('')
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      title="Record a return on behalf of a parish"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !parishId || value === ''}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save return'}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Parish" required>
          <select className="input" value={parishId} onChange={(e) => setParishId(e.target.value)}>
            <option value="">Select parish…</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Sunday" required hint="Any Sunday that has passed.">
            <SundayPicker value={date} onChange={setDate} />
          </Field>
          <Field label="Number in attendance" required>
            <input
              className="input"
              type="number"
              min={0}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Note" hint="Why this was entered by an admin, if it matters.">
          <textarea
            className="input min-h-[70px] resize-y"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}

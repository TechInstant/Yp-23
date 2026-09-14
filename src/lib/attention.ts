import type { AttendanceRecord, Parish } from '../types'
import { STEADY_BAND_PCT } from './analytics'
import { allSundays, SEASON_START, todayISO, type DateRange } from './sundays'

/**
 * The parishes worth ringing this week.
 *
 * A leaderboard tells you who is winning. This tells you who needs help, which
 * is the only part of the dashboard anybody acts on. Every reason is stated in
 * plain words with the figures behind it, because "declining 18%" invites an
 * argument and "down every Sunday for six weeks, 104 to 66" does not.
 *
 * Ordered by how much it matters, not alphabetically: a parish that has stopped
 * reporting altogether outranks one that is merely slipping.
 */

export type AttentionKind =
  | 'never-confirmed'
  | 'never-reported'
  | 'stopped-reporting'
  | 'falling-streak'
  | 'steep-drop'
  | 'awaiting-approval'

export interface AttentionItem {
  parishId: string
  parishName: string
  kind: AttentionKind
  /** Short badge, e.g. "Falling 6 weeks". */
  label: string
  /** One sentence naming the figures behind it. */
  reason: string
  /** Lower sorts first. */
  rank: number
}

/** A parish this far below its own opening form is in real trouble, not noise. */
const STEEP_DROP_PCT = -20

/** Consecutive falling returns before it counts as a trend rather than a wobble. */
const STREAK_LENGTH = 3

/** Tracked Sundays that may pass before silence is worth chasing. */
const SILENT_SUNDAYS = 3

function trailingFallingRun(values: number[]): number {
  let run = 0
  for (let i = values.length - 1; i > 0; i--) {
    if (values[i] < values[i - 1]) run += 1
    else break
  }
  return run
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((s, v) => s + v, 0) / values.length
}

export function attentionList(
  records: AttendanceRecord[],
  parishes: Parish[],
  /** The window the records were read over. Every claim is scoped to it. */
  range: DateRange,
  today = todayISO(),
): AttentionItem[] {
  const byParish = new Map<string, AttendanceRecord[]>()
  for (const r of records) {
    const list = byParish.get(r.parishId)
    if (list) list.push(r)
    else byParish.set(r.parishId, [r])
  }

  /*
   * Only Sundays inside the window the records came from.
   *
   * Counting every Sunday of the season while reading only the selected range
   * made a parish that filed weeks 1-4 and then stopped appear as "Never
   * reported" the moment an admin clicked "Last 8 Sundays" — the wrong label,
   * the wrong rank, and a figure that contradicted the parish's own page.
   */
  const elapsed = allSundays().filter((d) => d <= today && d >= range.from && d <= range.to)

  // Whether the window reaches back to the start, which decides whether "no
  // returns here" honestly means "never".
  const fromSeasonStart = range.from <= SEASON_START
  const silenceCutoff = elapsed.length > SILENT_SUNDAYS ? elapsed[elapsed.length - SILENT_SUNDAYS] : null

  const out: AttentionItem[] = []

  for (const parish of parishes) {
    if (parish.status === 'archived') continue

    // A parish still awaiting approval is desk work for an admin, not a phone
    // call to a pastor, so it is named for what it needs and ranked below the
    // parishes somebody should actually be ringing.
    if (parish.status === 'pending') {
      out.push({
        parishId: parish.id,
        parishName: parish.name,
        kind: 'awaiting-approval',
        label: 'Awaiting approval',
        reason: 'Registered but not yet approved, so it cannot appear on the attendance form.',
        rank: 5,
      })
      continue
    }

    // Cannot file at all until somebody puts their name to it.
    if (!parish.pastorName.trim()) {
      out.push({
        parishId: parish.id,
        parishName: parish.name,
        kind: 'never-confirmed',
        label: 'Not confirmed',
        reason: 'No pastor on record, so this parish cannot file a return yet.',
        rank: 0,
      })
      continue
    }

    if (parish.status !== 'active') continue

    const series = (byParish.get(parish.id) ?? []).sort((a, b) => a.date.localeCompare(b.date))

    if (series.length === 0) {
      // Only worth flagging once there were Sundays to miss.
      if (elapsed.length > 0) {
        out.push({
          parishId: parish.id,
          parishName: parish.name,
          kind: 'never-reported',
          // "Never" is only true when the window reaches the start of the
          // exercise. On a narrower range this parish may simply have filed
          // before the range began, and saying "never" would send an admin
          // chasing a church that is reporting perfectly well.
          label: fromSeasonStart ? 'Never reported' : 'None in this range',
          reason: fromSeasonStart
            ? `Confirmed, but has never filed a return in ${elapsed.length} Sunday${elapsed.length === 1 ? '' : 's'}.`
            : `No return in the ${elapsed.length} Sunday${elapsed.length === 1 ? '' : 's'} shown. Widen the range to see when this parish last filed.`,
          rank: 1,
        })
      }
      continue
    }

    const last = series[series.length - 1]
    if (silenceCutoff && last.date < silenceCutoff) {
      const missed = elapsed.filter((d) => d > last.date).length
      out.push({
        parishId: parish.id,
        parishName: parish.name,
        kind: 'stopped-reporting',
        label: `Silent ${missed} weeks`,
        reason: `Last filed ${last.attendance} on ${last.date}, and has missed ${missed} Sunday${missed === 1 ? '' : 's'} since.`,
        rank: 2,
      })
      continue
    }

    const values = series.map((r) => r.attendance)

    // Same measure as the rest of the dashboard, so a parish can never be
    // "growing" in one panel and flagged as dropping in another.
    let stillAhead = false
    if (values.length >= 2) {
      const w = Math.max(1, Math.min(4, Math.floor(values.length / 2)))
      const opening = mean(values.slice(0, w))
      const recent = mean(values.slice(-w))
      const pct = opening > 0 ? ((recent - opening) / opening) * 100 : 0

      stillAhead = pct > STEADY_BAND_PCT
      if (pct <= STEEP_DROP_PCT) {
        out.push({
          parishId: parish.id,
          parishName: parish.name,
          kind: 'steep-drop',
          label: `Down ${Math.abs(Math.round(pct))}%`,
          reason: `Averaging ${Math.round(recent)} lately against ${Math.round(opening)} when it started reporting.`,
          rank: 3,
        })
        continue
      }
    }

    // A streak is only worth reporting if the parish is not, on the measure
    // every other panel uses, still ahead of where it started. Values like
    // [50,60,100,95,90,85] fall three weeks running yet sit +29% on opening
    // form: flagging that as trouble while the grid colours it green loses the
    // reader's trust in both.
    const run = trailingFallingRun(values)
    if (run >= STREAK_LENGTH && !stillAhead) {
      const from = values[values.length - 1 - run]
      out.push({
        parishId: parish.id,
        parishName: parish.name,
        kind: 'falling-streak',
        label: `Falling ${run} weeks`,
        reason: `Down every Sunday for ${run} weeks, ${from} to ${values[values.length - 1]}.`,
        rank: 4,
      })
    }
  }

  return out.sort((a, b) => a.rank - b.rank || a.parishName.localeCompare(b.parishName))
}

/** Attendance for each parish, oldest first — the shape a sparkline draws. */
export function seriesByParish(records: AttendanceRecord[]): Map<string, number[]> {
  const ordered = [...records].sort((a, b) => a.date.localeCompare(b.date))
  const map = new Map<string, number[]>()
  for (const r of ordered) {
    const list = map.get(r.parishId)
    if (list) list.push(r.attendance)
    else map.set(r.parishId, [r.attendance])
  }
  return map
}

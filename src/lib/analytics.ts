import type { AttendanceRecord, Parish } from '../types'
import { remittancePeriods, type RemittancePeriod } from './remittance'
import { allSundays, type DateRange } from './sundays'

export interface PointTotals {
  date: string
  /**
   * Everyone counted that Sunday, or null when nobody filed.
   *
   * Null rather than zero, because a Sunday with no returns is missing data
   * rather than an empty province. Drawn as zero it put the province-wide chart
   * on the floor for every Sunday still to come, so a season three weeks old
   * showed a collapse that had not happened.
   */
  total: number | null
  /** How many parishes actually returned a figure that Sunday. */
  reporting: number
}

export function inRange(records: AttendanceRecord[], range: DateRange): AttendanceRecord[] {
  return records.filter((r) => r.date >= range.from && r.date <= range.to)
}

/**
 * One row per Sunday in the range, including Sundays nobody reported — a gap in
 * the line is itself the signal the province wants to see.
 */
export function totalsBySunday(
  records: AttendanceRecord[],
  range: DateRange,
  /**
   * The parishes `reporting` is counted against — the active list.
   *
   * A parish archived mid-season still has its earlier returns on file, and
   * counting them pushed the "returns received" bar above the active-parishes
   * line it is drawn against: 42 of 41, a bar taller than its own axis.
   */
  countedParishIds?: Set<string>,
): PointTotals[] {
  const buckets = new Map<string, PointTotals>()
  for (const date of allSundays()) {
    if (date >= range.from && date <= range.to) {
      buckets.set(date, { date, total: null, reporting: 0 })
    }
  }
  for (const r of records) {
    const b = buckets.get(r.date)
    if (!b) continue
    b.total = (b.total ?? 0) + r.attendance
    if (!countedParishIds || countedParishIds.has(r.parishId)) b.reporting += 1
  }
  return [...buckets.values()]
}

export interface PointWithAverage extends PointTotals {
  /** Mean attendance per reporting parish that Sunday. */
  perParish: number
  /** Trailing mean of `total` over `window` Sundays that had returns. */
  rollingAverage: number | null
}

/**
 * Adds the trailing average that the growth reading is based on.
 *
 * Raw Sunday totals bounce around too much to answer "are we growing?" — a
 * rainy Sunday or a convention swings them by a third. The trailing mean is the
 * line to actually read, and it is the same measure the per-parish growth
 * percentages use, so the chart and the table cannot tell different stories.
 *
 * Sundays with no returns are skipped rather than counted as zero: a missing
 * return is missing data, not an empty church, and averaging it in would drag
 * the line down and invent a decline.
 */
export function withRollingAverage(points: PointTotals[], window = 4): PointWithAverage[] {
  const reported: number[] = []
  return points.map((p) => {
    if (p.total !== null) {
      reported.push(p.total)
      if (reported.length > window) reported.shift()
    }
    return {
      ...p,
      perParish: p.total !== null && p.reporting > 0 ? Math.round(p.total / p.reporting) : 0,
      rollingAverage:
        reported.length > 0
          ? Math.round(reported.reduce((s, v) => s + v, 0) / reported.length)
          : null,
    }
  })
}

export interface RemittanceTotals {
  key: string
  label: string
  shortLabel: string
  sundays: number
  partial: boolean
  total: number
  /** Mean attendance per Sunday across the period — comparable when a period
   *  has five Sundays instead of four. */
  perSunday: number
  returns: number
  /** Change in total against the preceding period that had returns. */
  changePct: number | null
}

/**
 * Attendance collated into remittance periods: the last Sunday of the previous
 * month plus this month's Sundays bar the last. Each period is plotted against
 * the one before it, which is what "against the previous records of the
 * remittance" means.
 *
 * `total` is the headline figure. `perSunday` exists because a five-Sunday
 * period will out-total a four-Sunday one without anybody growing — comparing
 * the raw totals alone would show phantom growth every couple of months.
 */
export function totalsByRemittance(
  records: AttendanceRecord[],
  periods: RemittancePeriod[] = remittancePeriods(),
): RemittanceTotals[] {
  const byDate = new Map<string, AttendanceRecord[]>()
  for (const r of records) {
    const list = byDate.get(r.date)
    if (list) list.push(r)
    else byDate.set(r.date, [r])
  }

  const rows: RemittanceTotals[] = periods.map((period) => {
    let total = 0
    let returns = 0
    for (const date of period.sundays) {
      for (const r of byDate.get(date) ?? []) {
        total += r.attendance
        returns += 1
      }
    }
    return {
      key: period.key,
      label: period.label,
      shortLabel: period.shortLabel,
      sundays: period.sundays.length,
      partial: period.partial,
      total,
      perSunday: period.sundays.length ? Math.round(total / period.sundays.length) : 0,
      returns,
      changePct: null,
    }
  })

  // Compare each period with the one before it, skipping periods nobody
  // reported so a gap in the data does not read as a 100% collapse.
  let previous: RemittanceTotals | null = null
  for (const row of rows) {
    // A period nobody reported gets no percentage at all. Without the
    // `row.returns > 0` guard it compares 0 against the last real total and
    // renders as a red -100%, which reads as the whole province collapsing when
    // in fact the forms simply were not filed.
    if (row.returns > 0 && previous && previous.total > 0) {
      row.changePct = ((row.total - previous.total) / previous.total) * 100
    }
    if (row.returns > 0) previous = row
  }
  return rows
}

export interface ParishPoint {
  date: string
  attendance: number
  note: string
  /** Difference from this parish's previous return, in people. */
  change: number | null
  /** The same difference as a percentage. */
  changePct: number | null
  /** Trailing mean over `window` returns — the line to read for direction. */
  rollingAverage: number
}

/**
 * One parish's returns, each carrying what it did against the Sunday before.
 *
 * Comparison is against the parish's **previous return**, not the previous
 * Sunday on the calendar. When a parish misses a week, comparing against a
 * blank would read as a total collapse and then a doubling — inventing a crisis
 * out of a missing form.
 */
export function parishSeries(records: AttendanceRecord[], window = 4): ParishPoint[] {
  const ordered = [...records].sort((a, b) => a.date.localeCompare(b.date))
  const trailing: number[] = []

  return ordered.map((r, i) => {
    const previous = i > 0 ? ordered[i - 1].attendance : null
    trailing.push(r.attendance)
    if (trailing.length > window) trailing.shift()

    return {
      date: r.date,
      attendance: r.attendance,
      note: r.note ?? '',
      change: previous === null ? null : r.attendance - previous,
      changePct:
        previous === null || previous === 0
          ? null
          : ((r.attendance - previous) / previous) * 100,
      rollingAverage: Math.round(trailing.reduce((s, v) => s + v, 0) / trailing.length),
    }
  })
}

export interface ParishGrowth {
  parishId: string
  parishName: string
  first: number
  latest: number
  /** Mean of the earliest window, used as the growth baseline. */
  baseline: number
  /** Mean of the most recent window. */
  recent: number
  changePct: number | null
  returns: number
  average: number
  best: number
  lastReported: string | null
}

/**
 * Growth is measured as "recent form vs opening form": the mean of a parish's
 * last few returns against the mean of its first few, inside the selected
 * range. A single freak Sunday (a convention, a rainstorm) then cannot flip a
 * parish from growing to shrinking, which a plain first-vs-last comparison
 * would happily do.
 */
export function parishGrowth(
  records: AttendanceRecord[],
  parishes: Parish[],
  window = 4,
): ParishGrowth[] {
  const byParish = new Map<string, AttendanceRecord[]>()
  for (const r of records) {
    const list = byParish.get(r.parishId)
    if (list) list.push(r)
    else byParish.set(r.parishId, [r])
  }

  const out: ParishGrowth[] = []
  for (const parish of parishes) {
    const list = (byParish.get(parish.id) ?? []).sort((a, b) => a.date.localeCompare(b.date))
    if (list.length === 0) continue

    const values = list.map((r) => r.attendance)
    // With few returns, halve the window so the two samples never overlap.
    const w = Math.max(1, Math.min(window, Math.floor(values.length / 2)))
    const canCompare = values.length >= 2
    const baseline = canCompare ? mean(values.slice(0, w)) : values[0]
    const recent = canCompare ? mean(values.slice(-w)) : values[0]

    out.push({
      parishId: parish.id,
      parishName: parish.name,
      first: values[0],
      latest: values[values.length - 1],
      baseline,
      recent,
      changePct: canCompare && baseline > 0 ? ((recent - baseline) / baseline) * 100 : null,
      returns: values.length,
      average: mean(values),
      best: Math.max(...values),
      lastReported: list[list.length - 1].date,
    })
  }
  return out
}

export interface Headline {
  latestSunday: string | null
  /** The Sunday `weekOnWeekPct` is measured against. */
  previousSunday: string | null
  latestTotal: number
  previousTotal: number
  weekOnWeekPct: number | null
  reportingParishes: number
  activeParishes: number
  averageAttendance: number
  totalReturns: number
  growing: number
  declining: number
}

export function headline(
  records: AttendanceRecord[],
  parishes: Parish[],
  growth: ParishGrowth[],
): Headline {
  const active = parishes.filter((p) => p.status === 'active')
  const activeIds = new Set(active.map((p) => p.id))
  const dates = [...new Set(records.map((r) => r.date))].sort()
  const latestSunday = dates.length ? dates[dates.length - 1] : null
  const previousSunday = dates.length > 1 ? dates[dates.length - 2] : null

  const sumOn = (date: string | null) =>
    date ? records.filter((r) => r.date === date).reduce((s, r) => s + r.attendance, 0) : 0

  const latestTotal = sumOn(latestSunday)
  const previousTotal = sumOn(previousSunday)
  const totalAttendance = records.reduce((s, r) => s + r.attendance, 0)

  return {
    latestSunday,
    previousSunday,
    latestTotal,
    previousTotal,
    weekOnWeekPct:
      previousSunday && previousTotal > 0
        ? ((latestTotal - previousTotal) / previousTotal) * 100
        : null,
    // Counted against the same population as activeParishes below. Without the
    // status filter an archived parish that reported earlier in the season
    // still counts, and the tile reads "42/41".
    reportingParishes: latestSunday
      ? new Set(
          records
            .filter((r) => r.date === latestSunday && activeIds.has(r.parishId))
            .map((r) => r.parishId),
        ).size
      : 0,
    activeParishes: active.length,
    averageAttendance: records.length ? Math.round(totalAttendance / records.length) : 0,
    totalReturns: records.length,
    // Counted through the same band the grid and every parish page use.
    // Counting any positive number as growth put a parish at +1.5% in the
    // "growing" tile while the grid a few hundred pixels below called it
    // steady — two numbers on one screen disagreeing on every load.
    growing: growth.filter((g) => verdictFor(g.changePct) === 'growing').length,
    declining: growth.filter((g) => verdictFor(g.changePct) === 'declining').length,
  }
}

/** Parishes that have not returned a figure for the given Sunday. */
export function missingReturns(
  records: AttendanceRecord[],
  parishes: Parish[],
  date: string,
): Parish[] {
  const reported = new Set(records.filter((r) => r.date === date).map((r) => r.parishId))
  return parishes.filter((p) => p.status === 'active' && !reported.has(p.id))
}

function mean(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((s, v) => s + v, 0) / values.length
}

/**
 * The band inside which a change is called steady rather than growth or decline.
 *
 * Two percent of a congregation of eighty is under two people. Announcing that
 * as growth teaches everyone to ignore the verdict, so anything inside ±3% is
 * reported as holding steady.
 *
 * Defined once because five screens render this judgement — the dashboard
 * verdict, the parish grid, a parish's own page, the admin parish record and
 * the public trend. A parish reading "growing" on its own page while the
 * province reads "steady" would undermine both.
 */
export const STEADY_BAND_PCT = 3

export type Verdict = 'growing' | 'declining' | 'steady' | 'unknown'

export function verdictFor(changePct: number | null | undefined): Verdict {
  if (changePct === null || changePct === undefined) return 'unknown'
  if (changePct > STEADY_BAND_PCT) return 'growing'
  if (changePct < -STEADY_BAND_PCT) return 'declining'
  return 'steady'
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  growing: 'Growing',
  declining: 'Declining',
  steady: 'Holding steady',
  unknown: 'Not enough returns',
}

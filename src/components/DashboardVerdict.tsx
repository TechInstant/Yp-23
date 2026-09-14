import { verdictFor, type Headline, type RemittanceTotals } from '../lib/analytics'
import { CHART } from '../lib/chartTheme'
import { formatSunday, formatSundayLong } from '../lib/sundays'

/**
 * The answer, in words, before any chart.
 *
 * Everything here is read off the same `headline` and remittance figures the
 * panels below use, so the sentence and the charts can never disagree. The
 * comparison is Sunday against the Sunday before, which is how the province
 * reads its own numbers; the remittance figure carries its own period-on-period
 * change beside it rather than being folded into the headline.
 *
 * ±3% is called steady. Two percent of a congregation of eighty is under two
 * people, and announcing that as growth would teach everyone to ignore the box.
 */
export default function DashboardVerdict({
  stats,
  remittance,
}: {
  stats: Headline
  remittance: RemittanceTotals[]
}) {
  const pct = stats.weekOnWeekPct
  const verdict = verdictFor(pct)

  const accent =
    verdict === 'growing'
      ? CHART.diverging.up
      : verdict === 'declining'
        ? CHART.diverging.down
        : CHART.single

  const verdictWord =
    verdict === 'growing' ? 'growing' : verdict === 'declining' ? 'declining' : 'holding steady'

  // The most recent period that anybody actually reported in; an empty month
  // ahead of it would otherwise read as a collapse to zero.
  const lastReported = [...remittance].reverse().find((r) => r.returns > 0) ?? null

  return (
    <section
      className="card border-l-4 p-5 sm:p-6"
      style={{ borderLeftColor: accent }}
      aria-label="Summary"
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.11em] text-navy-400">
        {stats.latestSunday ? formatSundayLong(stats.latestSunday) : 'No returns yet'}
      </p>

      <p className="mt-1.5 text-balance text-xl font-semibold leading-snug tracking-tight text-navy-900 sm:text-2xl">
        {stats.latestSunday === null ? (
          'No returns have been filed in this range yet.'
        ) : (
          <>
            Attendance is <span style={{ color: accent }}>{verdictWord}</span>.{' '}
            {stats.latestTotal.toLocaleString()} people last Sunday
            {pct === null ? (
              '.'
            ) : (
              <>
                , {pct >= 0 ? 'up' : 'down'} {Math.abs(pct).toFixed(1)}% on the Sunday before.
              </>
            )}
          </>
        )}
      </p>

      <dl className="mt-5 grid gap-4 border-t border-navy-100 pt-4 sm:grid-cols-2 xl:grid-cols-4">
        <Figure
          label="Last Sunday"
          value={stats.latestTotal.toLocaleString()}
          delta={pct}
          note={
            stats.previousSunday ? `vs ${formatSunday(stats.previousSunday)}` : 'first Sunday on record'
          }
        />
        <Figure
          label={lastReported ? `Remittance, ${lastReported.shortLabel}` : 'Remittance'}
          value={lastReported ? lastReported.total.toLocaleString() : '—'}
          delta={lastReported?.changePct ?? null}
          note={
            lastReported
              ? `${lastReported.sundays} Sundays${lastReported.partial ? ', part period' : ''}`
              : 'no period closed yet'
          }
        />
        <Figure
          label="Parishes reporting"
          value={`${stats.reportingParishes}/${stats.activeParishes}`}
          note={
            stats.activeParishes - stats.reportingParishes > 0
              ? `${stats.activeParishes - stats.reportingParishes} yet to file`
              : 'every parish filed'
          }
        />
        <Figure
          label="Growing / declining"
          value={`${stats.growing} / ${stats.declining}`}
          note="recent form vs opening form"
        />
      </dl>
    </section>
  )
}

function Figure({
  label,
  value,
  delta,
  note,
}: {
  label: string
  value: string
  delta?: number | null
  note?: string
}) {
  const tone =
    delta === null || delta === undefined
      ? 'text-navy-400'
      : delta > 0
        ? 'text-[#1B57A5]'
        : delta < 0
          ? 'text-[#C0392B]'
          : 'text-navy-400'

  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-navy-400">{label}</dt>
      <dd className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-navy-900">{value}</dd>
      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-xs">
        {delta !== null && delta !== undefined && (
          <span className={`font-semibold tabular-nums ${tone}`}>
            {delta > 0 ? '▲' : delta < 0 ? '▼' : '■'} {Math.abs(delta).toFixed(1)}%
          </span>
        )}
        {note && <span className="text-navy-500">{note}</span>}
      </div>
    </div>
  )
}

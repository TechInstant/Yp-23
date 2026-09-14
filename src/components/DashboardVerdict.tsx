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
  remittanceLoading = false,
  focusSunday = null,
}: {
  stats: Headline
  remittance: RemittanceTotals[]
  /** True while the remittance subscription is widening, so "—" is not read as nil. */
  remittanceLoading?: boolean
  /** The most recent Sunday that has actually happened, reported or not. */
  focusSunday?: string | null
}) {
  const pct = stats.weekOnWeekPct
  const verdict = verdictFor(pct)

  // On a Sunday morning the latest figures on record are last week's. Saying so
  // out loud is the difference between a dashboard that is a week stale and one
  // that is honest about waiting.
  const awaiting = focusSunday !== null && focusSunday !== stats.latestSunday ? focusSunday : null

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
            {stats.latestTotal.toLocaleString()} people on {formatSunday(stats.latestSunday)}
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

      {awaiting && (
        <p className="mt-2 text-sm font-medium text-gold-700">
          Nothing filed yet for {formatSundayLong(awaiting)}.
        </p>
      )}

      <dl className="mt-5 grid gap-4 border-t border-navy-100 pt-4 sm:grid-cols-2 xl:grid-cols-4">
        <Figure
          label="Latest Sunday filed"
          value={stats.latestTotal.toLocaleString()}
          delta={pct}
          note={
            stats.previousSunday ? `vs ${formatSunday(stats.previousSunday)}` : 'first Sunday on record'
          }
        />
        <Figure
          label={lastReported ? `Remittance, ${lastReported.shortLabel}` : 'Remittance'}
          value={remittanceLoading ? '…' : lastReported ? lastReported.total.toLocaleString() : '—'}
          delta={remittanceLoading ? null : (lastReported?.changePct ?? null)}
          note={
            // "No period closed yet" while the read is still in flight is a
            // claim, not a loading state, and it is the wrong one on any month
            // after the first.
            remittanceLoading
              ? 'loading'
              : lastReported
                ? `${lastReported.sundays} Sundays${lastReported.partial ? ', part period' : ''}`
                : 'no period closed yet'
          }
        />
        <Figure
          label="Parishes reporting"
          value={`${stats.reportingParishes}/${stats.activeParishes}`}
          note={
            stats.activeParishes - stats.reportingParishes > 0
              ? `${stats.activeParishes - stats.reportingParishes} yet to file${
                  stats.latestSunday ? ` for ${formatSunday(stats.latestSunday)}` : ''
                }`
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

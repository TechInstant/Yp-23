import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Sparkline from './Sparkline'
import { verdictFor, type ParishGrowth } from '../lib/analytics'
import { CHART } from '../lib/chartTheme'
import type { Parish } from '../types'

type Filter = 'all' | 'down' | 'flat' | 'up' | 'new' | 'none'

type Direction = 'up' | 'down' | 'flat' | 'new' | 'none'

interface Cell {
  parish: Parish
  values: number[]
  pct: number | null
  latest: number | null
  direction: Direction
}

const COLOR: Record<Direction, string> = {
  up: CHART.diverging.up,
  down: CHART.diverging.down,
  flat: CHART.single,
  new: '#8B96BD',
  none: '#8B96BD',
}

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'down', label: 'Declining' },
  { key: 'flat', label: 'Steady' },
  { key: 'up', label: 'Growing' },
  { key: 'new', label: 'Too new' },
  { key: 'none', label: 'Not reporting' },
]

/**
 * Every parish's shape at once, falling ones first.
 *
 * A table of thirty-seven rows is read by nobody; thirty-seven small pictures
 * are read at a glance, and a pastor finds their own in seconds. Sorting puts
 * the parishes in trouble at the top before anybody touches a filter, so the
 * default view already answers "who is slipping".
 *
 * ±3% is steady here, matching the verdict band and a parish's own page, so the
 * same church cannot read as growing in one place and flat in another.
 */
export default function ParishSparkGrid({
  parishes,
  growth,
  series,
}: {
  parishes: Parish[]
  growth: ParishGrowth[]
  series: Map<string, number[]>
}) {
  const [filter, setFilter] = useState<Filter>('all')

  const cells = useMemo<Cell[]>(() => {
    const byId = new Map(growth.map((g) => [g.parishId, g]))

    return parishes.map((parish) => {
      const values = series.get(parish.id) ?? []
      const g = byId.get(parish.id)
      const pct = g?.changePct ?? null

      // A parish with a single return has no trend at all. Folding it into
      // "steady" quietly padded the steady count with parishes that had simply
      // just joined — and with 72 coming on stream, that was most of the grid.
      const verdict = verdictFor(pct)
      const direction: Direction =
        values.length === 0
          ? 'none'
          : verdict === 'unknown'
            ? 'new'
            : verdict === 'growing'
              ? 'up'
              : verdict === 'declining'
                ? 'down'
                : 'flat'

      return {
        parish,
        values,
        pct,
        latest: values.length ? values[values.length - 1] : null,
        direction,
      }
    })
  }, [parishes, growth, series])

  const counts = useMemo(() => {
    const c: Record<Direction, number> = { up: 0, down: 0, flat: 0, new: 0, none: 0 }
    for (const cell of cells) c[cell.direction] += 1
    return c
  }, [cells])

  const shown = useMemo(() => {
    // Trouble first, then the steepest falls within it.
    const order: Record<Direction, number> = { down: 0, none: 1, new: 2, flat: 3, up: 4 }
    return cells
      .filter((c) => filter === 'all' || c.direction === filter)
      .sort(
        (a, b) =>
          order[a.direction] - order[b.direction] ||
          (a.pct ?? 0) - (b.pct ?? 0) ||
          a.parish.name.localeCompare(b.parish.name),
      )
  }, [cells, filter])

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-navy-900">Every parish</h2>
        <p className="text-sm text-navy-500">Declining first, over the selected range</p>
      </div>

      <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter parishes">
        {FILTERS.map((f) => {
          const count = f.key === 'all' ? cells.length : counts[f.key as Direction]
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={filter === f.key}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                filter === f.key
                  ? 'border-navy-900 bg-navy-900 text-white'
                  : 'border-navy-200 bg-white text-navy-600 hover:bg-navy-50'
              }`}
            >
              {f.label} ({count})
            </button>
          )
        })}
      </div>

      {shown.length === 0 ? (
        <p className="py-10 text-center text-sm text-navy-500">No parish in this group.</p>
      ) : (
        <ul className="mt-4 grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(158px,1fr))]">
          {shown.map((cell) => (
            <li key={cell.parish.id} className="min-w-0">
              <Link
                to={`/admin/parishes/${cell.parish.id}`}
                className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-navy-100 p-3 transition hover:border-navy-300 hover:bg-navy-50/50"
              >
                <div className="flex min-w-0 items-baseline justify-between gap-2">
                  <span
                    className="min-w-0 truncate text-xs font-semibold text-navy-900"
                    title={cell.parish.name}
                  >
                    {cell.parish.name}
                  </span>
                  <span
                    className="shrink-0 text-xs font-bold tabular-nums"
                    style={{ color: COLOR[cell.direction] }}
                  >
                    {cell.pct !== null
                      ? `${cell.pct > 0 ? '+' : ''}${cell.pct.toFixed(0)}%`
                      : cell.direction === 'new'
                        ? 'new'
                        : '—'}
                  </span>
                </div>

                <Sparkline values={cell.values} color={COLOR[cell.direction]} />

                <div className="flex items-baseline justify-between text-[11px] tabular-nums text-navy-400">
                  <span className="text-sm font-bold text-navy-900">
                    {cell.latest === null ? '—' : cell.latest.toLocaleString()}
                  </span>
                  <span>
                    {cell.values.length === 0
                      ? 'no returns'
                      : `${cell.values.length} Sunday${cell.values.length === 1 ? '' : 's'}`}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

import { Link } from 'react-router-dom'
import type { AttentionItem } from '../lib/attention'
import { whatsappNumber } from '../lib/phone'
import type { ParishContact } from '../types'

/**
 * The parishes worth a phone call, with the number attached.
 *
 * Deliberately not a chart and not a ranking. Its job is to end with somebody
 * pressing Call, so the number is on the row rather than two pages away behind
 * the parish record.
 */

const TONE: Record<AttentionItem['kind'], { stripe: string; chip: string }> = {
  'never-confirmed': { stripe: 'bg-gold-500', chip: 'bg-gold-100 text-gold-800' },
  'never-reported': { stripe: 'bg-gold-500', chip: 'bg-gold-100 text-gold-800' },
  'stopped-reporting': { stripe: 'bg-[#C0392B]', chip: 'bg-red-100 text-red-800' },
  'falling-streak': { stripe: 'bg-[#C0392B]', chip: 'bg-red-100 text-red-800' },
  'steep-drop': { stripe: 'bg-[#C0392B]', chip: 'bg-red-100 text-red-800' },
  'awaiting-approval': { stripe: 'bg-navy-300', chip: 'bg-navy-100 text-navy-700' },
}

export default function AttentionList({
  items,
  contacts,
}: {
  items: AttentionItem[]
  contacts: Record<string, ParishContact>
}) {
  if (items.length === 0) {
    return (
      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-navy-900">Needs attention</h2>
        <p className="mt-2 text-sm text-emerald-700">
          Nothing to chase. Every parish is confirmed, reporting and holding its numbers.
        </p>
      </section>
    )
  }

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-navy-900">
          Needs attention{' '}
          <span className="font-normal text-navy-500">({items.length})</span>
        </h2>
        <p className="text-sm text-navy-500">Most serious first</p>
      </div>

      <ul className="mt-4 space-y-2">
        {items.map((item) => {
          const phone = contacts[item.parishId]?.phone ?? ''
          const wa = phone ? whatsappNumber(phone) : null
          const tone = TONE[item.kind]

          return (
            <li
              key={`${item.parishId}-${item.kind}`}
              className="flex items-stretch gap-0 overflow-hidden rounded-lg border border-navy-100"
            >
              <span className={`w-1 shrink-0 ${tone.stripe}`} aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <Link
                    to={`/admin/parishes/${item.parishId}`}
                    className="block truncate font-semibold text-navy-900 hover:underline"
                    title={item.parishName}
                  >
                    {item.parishName}
                  </Link>
                  <p className="mt-0.5 text-sm text-navy-600">{item.reason}</p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <span className={`badge ${tone.chip}`}>{item.label}</span>
                  {phone ? (
                    <>
                      <a href={`tel:${phone}`} className="btn-ghost btn-sm">
                        Call
                      </a>
                      {wa && (
                        <a
                          href={`https://wa.me/${wa}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-ghost btn-sm"
                        >
                          WhatsApp
                        </a>
                      )}
                    </>
                  ) : (
                    <span className="text-xs italic text-navy-400">No number on file</span>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

import { useEffect, useState } from 'react'
import { todayISO } from '../lib/sundays'

/**
 * Today's date in UTC, re-read when the clock crosses midnight.
 *
 * The admin screens are left open on a desk from one Sunday to the next. Taking
 * `todayISO()` once at mount meant a tab opened on Saturday still treated
 * Sunday as the future: the range picker stopped one Sunday short, "outstanding
 * returns" named the wrong week, and the call list counted a Sunday that had
 * already passed as one nobody had to file for — all of it fixed only by a
 * reload nobody knew they needed.
 *
 * Checked every minute rather than timed to midnight exactly, because a laptop
 * suspended overnight wakes with its timers long overdue and would otherwise
 * fire once, late, and settle on the wrong day.
 */
export function useToday(): string {
  const [today, setToday] = useState(todayISO)

  useEffect(() => {
    const id = window.setInterval(() => {
      setToday((current) => {
        const now = todayISO()
        return now === current ? current : now
      })
    }, 60_000)
    return () => window.clearInterval(id)
  }, [])

  return today
}

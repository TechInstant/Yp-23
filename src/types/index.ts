export type ParishStatus = 'active' | 'pending' | 'archived'

/**
 * A parish. Deliberately flat: just the name and who is in charge.
 *
 * There is no location / zone / area classification. The province asked for a
 * plain list of parishes, and the returns are read per parish and province-wide
 * — no grouping in between. Nothing here is personal except pastorName, which
 * the pastor supplies themselves; the phone number lives in ParishContact,
 * which only admins can read.
 */
export interface Parish {
  id: string
  name: string
  pastorName: string
  status: ParishStatus
  source: 'directory-import' | 'self-registration' | 'admin'
  createdAt?: unknown
  updatedAt?: unknown
}

/**
 * Admin-only. One doc per parish, same id. Refreshed from the details a pastor
 * types when submitting, so the province's contact list stays current instead
 * of decaying into the numbers that were true in 2026.
 */
export interface ParishContact {
  id: string
  phone: string
  pastorName: string
  /** ISO date of the return that last refreshed this contact. */
  lastSeenOn?: string
  updatedAt?: unknown
}

export interface AttendanceRecord {
  /** `${parishId}_${date}` — one return per parish per Sunday. */
  id: string
  parishId: string
  /** Denormalised so the admin tables and CSV export need no join. */
  parishName: string
  /**
   * Who filed this return. Captured on every submission because the pastor in
   * charge changes over a three-year exercise, and the province needs to know
   * who actually sent each week's figure.
   *
   * The phone number deliberately does NOT live here — attendance is publicly
   * readable. It goes to parishContacts, which only admins can read.
   */
  pastorName: string
  /** YYYY-MM-DD, always a Sunday inside the tracking window. */
  date: string
  attendance: number
  note: string
  source: 'parish-form' | 'admin'
  createdAt?: unknown
  updatedAt?: unknown
}

/**
 * A super admin opening one past Sunday for one parish.
 *
 * The document id is `{parishId}_{date}` — the same id as the attendance
 * record it unlocks, so the rules can authorise a late return with one
 * exists() and an exception cannot be pointed at another parish or week.
 */
export interface SubmissionException {
  id: string
  parishId: string
  date: string
  reason: string
  grantedBy: string
}

/**
 * A super admin opening one past Sunday for every parish at once.
 *
 * The document id is the date, so the rules check a return against it with one
 * exists() on the return's own date, and closing it is a single delete.
 */
export interface OpenSunday {
  id: string
  date: string
  reason: string
  openedBy: string
}

/**
 * A message from the province to the parishes.
 *
 * Visible on every public page between `showFrom` and `showUntil`, then it
 * stops on its own — a reminder to file today's return is noise by Tuesday,
 * and nobody should have to remember to take it down.
 */
export interface Announcement {
  id: string
  message: string
  /** YYYY-MM-DD, inclusive. */
  showFrom: string
  /** YYYY-MM-DD, inclusive. */
  showUntil: string
  /** Scrolling ticker rather than a still banner. */
  marquee: boolean
  createdBy: string
  createdAt?: unknown
}

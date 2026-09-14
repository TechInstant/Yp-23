/**
 * Matching parish names the way a person would.
 *
 * "COMFORTER" and "COMFORTER PARISH" are one church. The registration form
 * compared names exactly, so the second slipped through as a new parish, and
 * because nobody ever confirmed or filed for it, it sat permanently in "yet to
 * submit" and quietly made every reporting figure look worse than it was.
 *
 * The words stripped here are the ones that carry no identity in this
 * directory: a church is "COMFORTER" whether or not somebody typed "PARISH"
 * after it or "RCCG" in front. Words that do distinguish churches -- ASSEMBLY,
 * ARENA, HOUSE, GARDEN -- are deliberately kept, so UPPER ROOM ASSEMBLY and
 * UPPER ROOM would still read as two different churches.
 *
 * This drives warnings, never an automatic merge. A false match costs somebody
 * a moment's thought; a wrong merge would move a parish's whole history.
 */

/** Carries no identity on its own in this directory. */
const NOISE = new Set(['RCCG', 'THE', 'PARISH', 'CHURCH', 'OF', 'GOD'])

export function normaliseParishName(name: string): string {
  return name
    .toUpperCase()
    // Apostrophes are deleted rather than spaced, or "POTTER'S HOUSE" splits
    // into POTTER + S + HOUSE and stops matching "POTTERS HOUSE".
    .replace(/['’`]/g, '')
    // Remaining punctuation is a separator: "TRINITY ASSEMBLY (BS)" is the
    // same church as "TRINITY ASSEMBLY BS".
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !NOISE.has(word))
    .join(' ')
    .trim()
}

/**
 * The parish an incoming name would collide with, if any.
 *
 * Returns the existing record rather than a boolean, so the message can name
 * it: "COMFORTER is already listed" is actionable, "that name is taken" is not.
 */
export function findNameClash<T extends { id: string; name: string }>(
  candidate: string,
  existing: T[],
  ignoreId?: string,
): T | null {
  const target = normaliseParishName(candidate)
  if (!target) return null
  return (
    existing.find((p) => p.id !== ignoreId && normaliseParishName(p.name) === target) ?? null
  )
}

/**
 * Parishes already in the directory that look like the same church.
 *
 * Only groups of two or more are returned, each sorted so the oldest-looking
 * entry comes first — that is usually the one from the province directory and
 * the one worth keeping.
 */
export function duplicateGroups<T extends { id: string; name: string }>(parishes: T[]): T[][] {
  const buckets = new Map<string, T[]>()
  for (const parish of parishes) {
    const key = normaliseParishName(parish.name)
    if (!key) continue
    const bucket = buckets.get(key)
    if (bucket) bucket.push(parish)
    else buckets.set(key, [parish])
  }
  return [...buckets.values()]
    .filter((group) => group.length > 1)
    .map((group) => [...group].sort((a, b) => a.name.length - b.name.length))
}

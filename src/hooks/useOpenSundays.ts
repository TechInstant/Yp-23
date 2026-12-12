import { useEffect, useState } from 'react'
import { collection, onSnapshot } from 'firebase/firestore'
import { COLLECTIONS, db } from '../lib/firebase'
import type { OpenSunday } from '../types'

/**
 * Past Sundays a super admin has re-opened for every parish.
 *
 * World-readable for the same reason as the per-parish exceptions: the public
 * form needs it, and "this Sunday is open" is not worth protecting. One
 * document per Sunday, so the collection stays tiny and is fetched whole.
 */
export function useOpenSundays() {
  const [openSundays, setOpenSundays] = useState<OpenSunday[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    return onSnapshot(
      collection(db, COLLECTIONS.openSundays),
      (snap) => {
        setOpenSundays(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as OpenSunday))
        setLoading(false)
      },
      () => setLoading(false),
    )
  }, [])

  return { openSundays, loading }
}

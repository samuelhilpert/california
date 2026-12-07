import type { Trip } from '../lib/domain/types'
import { deleteTrip, restoreTrip } from '../lib/store/repo'
import { formatDate, formatKm } from '../lib/format'
import { errorMessage, useFeedback } from './feedback-context'

/** Fahrt nach Rückfrage löschen, mit „Rückgängig“. Ergibt true, wenn gelöscht wurde. */
export function useDeleteTrip(): (t: Trip) => Promise<boolean> {
  const { confirm, toast } = useFeedback()
  return async (t) => {
    const ok = await confirm({
      title: 'Fahrt löschen?',
      message: <>Die Fahrt vom <strong>{formatDate(t.startDate)}</strong> über {formatKm(t.km)} wird endgültig gelöscht. Die Abrechnung wird neu berechnet.</>,
      confirmLabel: 'Löschen',
      danger: true,
    })
    if (!ok) return false
    try {
      const removed = await deleteTrip(t.id)
      toast('Fahrt wurde gelöscht.', 'success', removed ? { label: 'Rückgängig', onClick: async () => { await restoreTrip(removed); toast('Fahrt wurde wiederhergestellt.') } } : undefined)
      return true
    } catch (e) {
      toast(errorMessage(e), 'error')
      return false
    }
  }
}

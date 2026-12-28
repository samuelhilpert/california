import type { Trip } from '../lib/domain/types'
import { guestPayments } from '../lib/domain/guestPayments'
import { useAppData } from '../lib/store/context'
import { deleteTrip, restoreRecord } from '../lib/store/repo'
import { formatDate, formatKm } from '../lib/format'
import { errorMessage, useFeedback } from './feedback-context'
import { GuestPaymentList } from './GuestPaymentList'

/** Fahrt nach Rückfrage löschen (mit Hinweis auf schon eingetragene Zahlungen des Gastes), mit „Rückgängig“. Ergibt true, wenn gelöscht wurde. */
export function useDeleteTrip(): (t: Trip) => Promise<boolean> {
  const { confirm, toast } = useFeedback()
  const data = useAppData()
  return async (t) => {
    const { linked, other } = guestPayments(t.id, t.fixedPriceCents != null ? t.personIds : [], data.payments, data.trips)
    const paid = [...linked, ...other]
    const ok = await confirm({
      title: 'Fahrt löschen?',
      message: (
        <>
          Die Fahrt vom <strong>{formatDate(t.startDate)}</strong> über {formatKm(t.km)} wird endgültig gelöscht. Die Abrechnung wird neu berechnet.
          {paid.length > 0 && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
              <strong>{linked.length > 0 ? 'Zu dieser Fahrt wurde bereits eine Zahlung getätigt:' : 'Der Gast hat bereits eine Zahlung getätigt:'}</strong>
              <GuestPaymentList payments={paid} persons={data.persons} />
              Zahlungen werden nicht mit gelöscht. {linked.length > 0 ? 'Beim Gast entsteht dadurch ein Guthaben.' : 'War sie für diese Fahrt, entsteht beim Gast ein Guthaben.'} Ist kein Geld geflossen, lösche die Zahlung zusätzlich unter Abrechnung → Ausgleichszahlungen.
            </div>
          )}
        </>
      ),
      confirmLabel: 'Löschen',
      danger: true,
    })
    if (!ok) return false
    try {
      const removed = await deleteTrip(t.id)
      toast('Fahrt wurde gelöscht.', 'success', removed ? { label: 'Rückgängig', onClick: async () => { await restoreRecord('trips', removed); toast('Fahrt wurde wiederhergestellt.') } } : undefined)
      return true
    } catch (e) {
      toast(errorMessage(e), 'error')
      return false
    }
  }
}

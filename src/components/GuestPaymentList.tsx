import type { Payment, Person } from '../lib/domain/types'
import { formatDate, formatEuro } from '../lib/format'

/** Eingetragene Zahlungen von Gästen, eine je Zeile. */
export function GuestPaymentList({ payments, persons }: { payments: Payment[]; persons: Person[] }) {
  const name = (id: string) => persons.find((p) => p.id === id)?.name ?? 'Unbekannt'
  return (
    <ul className="my-1 list-disc pl-5">
      {payments.map((p) => (
        <li key={p.id}><strong>{formatEuro(p.amountCents)}</strong> von {name(p.fromPersonId)} an {name(p.toPersonId)}, {formatDate(p.date)}</li>
      ))}
    </ul>
  )
}

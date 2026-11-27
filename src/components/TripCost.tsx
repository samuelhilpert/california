import { Car } from 'lucide-react'
import { buildSettlement, tripPayers, type Distribution } from '../lib/domain/settlement'
import { isIsoDate, todayIso } from '../lib/domain/dates'
import type { TripDraft } from '../lib/domain/validation'
import { useAppData } from '../lib/store/context'
import { personColor, personSlot } from '../lib/personColors'
import { formatEuro, formatKm, formatMonth, formatPricePerKm } from '../lib/format'
import { Bar } from './ui'
import { PersonAvatar } from './Person'

type TripResult = Distribution['trips'][number]

/**
 * Wer zahlt die Fahrt am Ende – je Person ein Balken mit Betrag. Fahrende sind mit einem Auto markiert,
 * damit sichtbar bleibt, wer gefahren ist und wer nur mitzahlt.
 */
function TripPayerBars({ result, driverIds }: { result: TripResult; driverIds: string[] }) {
  const { persons } = useAppData()
  const payers = tripPayers(result)
  const ids = [...driverIds.filter((id) => !payers.some((p) => p.personId === id)), ...payers.map((p) => p.personId)]
  const cents = (id: string) => payers.find((p) => p.personId === id)?.cents ?? 0
  const sorted = [...new Set(ids)].sort((a, b) => cents(b) - cents(a))
  const max = Math.max(1, ...payers.map((p) => p.cents))
  return (
    <ul className="space-y-2">
      {sorted.map((id) => {
        const name = persons.find((p) => p.id === id)?.name ?? 'Unbekannt'
        const drove = driverIds.includes(id)
        return (
          <li key={id} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <PersonAvatar id={id} name={name} size="sm" />
              <span className="truncate text-slate-800">{name}</span>
              {drove && <Car className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-label="gefahren" />}
            </span>
            <Bar value={cents(id)} max={max} color={personColor(personSlot(persons, id))} />
            <span className="tabular text-right font-medium text-slate-900">{formatEuro(cents(id))}</span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Vorschau im Fahrtformular: rechnet den Monat der Fahrt mit dem Entwurf durch und zeigt, wer am Ende
 * wie viel zahlt – mit dem echten km-Preis dieses Monats.
 */
export function CostPreview({ draft, tripId }: { draft: TripDraft; tripId?: string }) {
  const data = useAppData()
  if (!isIsoDate(draft.startDate) || draft.km == null || !Number.isFinite(draft.km) || draft.km <= 0 || draft.personIds.length === 0) return null
  const id = tripId ?? 'vorschau'
  const [year, month] = draft.startDate.split('-').map(Number)
  const s = buildSettlement(
    { trips: [...data.trips.filter((t) => t.id !== id), { ...draft, id, createdAt: '', updatedAt: '' }], expenses: data.expenses, persons: data.persons },
    { period: { kind: 'month', year, month }, today: todayIso() },
  )
  const r = s.trips.find((t) => t.tripId === id)
  const monthName = formatMonth(year, month)
  return (
    <div className="rounded-lg bg-slate-50 p-3" aria-live="polite">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-slate-500">
        <span className="font-medium uppercase tracking-wide">Wer zahlt was?</span>
        {r && s.pricePerKm != null && <span className="tabular">{formatKm(r.km)} × {formatPricePerKm(s.pricePerKm)} = {formatEuro(r.costCents)}</span>}
      </div>
      {!r ? (
        <p className="text-sm text-slate-600">Die Vorschau erscheint, sobald die Angaben oben vollständig sind.</p>
      ) : s.perKmCostCents === 0 ? (
        <p className="text-sm text-slate-600">Für {monthName} sind noch keine Kosten erfasst – die Beträge erscheinen, sobald Kosten da sind.</p>
      ) : (
        <TripPayerBars result={r} driverIds={draft.personIds} />
      )}
      <p className="mt-3 text-xs text-slate-500">Mit dem km-Preis im {monthName}. Kommen Kosten oder Fahrten dazu, rechnet sich alles automatisch neu.</p>
    </div>
  )
}

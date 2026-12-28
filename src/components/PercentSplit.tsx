import type { Person } from '../lib/domain/types'
import { allocateCents } from '../lib/domain/allocate'
import { percentError, percentSum } from '../lib/domain/directShares'
import { parsePercents, type PercentInputs } from '../lib/percentInputs'
import { formatEuro, formatShare } from '../lib/format'
import { PersonMultiSelect } from './PersonMultiSelect'
import { Input } from './ui'

/** Personen wählen und je Person einen Prozentwert eingeben; zeigt die Summe und – mit Betrag – die Euro je Person. */
export function PercentSplit({ persons, personIds, inputs, onChange, amountCents, invalid, label }: {
  persons: Person[]
  personIds: string[]
  inputs: PercentInputs
  onChange: (personIds: string[], inputs: PercentInputs) => void
  amountCents?: number | null
  invalid?: boolean
  label?: string
}) {
  const percents = parsePercents(personIds, inputs)
  const sum = percentSum(Object.values(percents))
  const complete = !percentError(personIds, percents)
  const euros = complete && amountCents ? allocateCents(amountCents, personIds.map((id) => percents[id])) : undefined
  return (
    <div className="grid gap-3">
      <PersonMultiSelect persons={persons} value={personIds} onChange={(ids) => onChange(ids, inputs)} invalid={invalid && personIds.length === 0} label={label} />
      {personIds.length > 0 && (
        <div className="grid gap-2 rounded-lg bg-slate-50 p-3">
          {personIds.map((id, i) => {
            const name = persons.find((p) => p.id === id)?.name ?? 'Unbekannt'
            return (
              <div key={id} className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{name}</span>
                {euros && <span className="tabular text-slate-600">{formatEuro(euros[i])}</span>}
                <div className="w-24 shrink-0">
                  <Input aria-label={`Prozent ${name}`} inputMode="decimal" value={inputs[id] ?? ''} onChange={(e) => onChange(personIds, { ...inputs, [id]: e.target.value })} suffix="%" placeholder="0" invalid={invalid && !complete} />
                </div>
              </div>
            )
          })}
          <p className="flex justify-between border-t border-slate-200 pt-2 text-sm text-slate-600" aria-live="polite">
            <span>Summe</span>
            <strong className={complete ? 'tabular text-emerald-700' : 'tabular text-amber-800'}>{formatShare(sum)}{complete ? '' : ' von 100 %'}</strong>
          </p>
        </div>
      )}
    </div>
  )
}

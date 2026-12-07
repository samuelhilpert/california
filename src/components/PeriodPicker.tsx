import { clsx } from 'clsx'
import { formatDate } from '../lib/format'
import type { IsoDate } from '../lib/domain/types'
import { Select } from './ui'

/** Auswahl in der Abrechnung; „seit letzter Abrechnung“ ergibt sich aus den abgeschlossenen Abrechnungen. */
export type PeriodChoice = { kind: 'until' } | { kind: 'all' } | { kind: 'since' } | { kind: 'year'; year: number }

const KINDS: [PeriodChoice['kind'], string][] = [
  ['until', 'Bis heute'],
  ['all', 'Gesamt'],
  ['since', 'Seit letzter Abrechnung'],
  ['year', 'Jahr'],
]

/**
 * @param sinceFrom erster Tag nach der letzten abgeschlossenen Abrechnung; fehlt er, ist „Seit letzter
 *   Abrechnung“ nicht wählbar (noch keine Abrechnung oder sie reicht bis in die Zukunft).
 */
export function PeriodPicker({ value, onChange, years, sinceFrom, sinceHint }: { value: PeriodChoice; onChange: (p: PeriodChoice) => void; years: number[]; sinceFrom?: IsoDate; sinceHint: string }) {
  const curYear = new Date().getFullYear()
  const setKind = (k: PeriodChoice['kind']) => onChange(k === 'year' ? { kind: 'year', year: value.kind === 'year' ? value.year : years.includes(curYear) ? curYear : years.at(-1) ?? curYear } : { kind: k })
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      {/* Am Handy: drei kurze Knöpfe oben, „Seit letzter Abrechnung“ darunter in voller Breite */}
      <div className="grid grid-cols-3 gap-0.5 rounded-lg border border-slate-200 bg-surface p-0.5 shadow-sm sm:inline-flex" role="tablist" aria-label="Zeitraum">
        {KINDS.map(([k, label]) => {
          const disabled = k === 'since' && !sinceFrom
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={value.kind === k}
              disabled={disabled}
              title={k === 'since' ? (sinceFrom ? `Ab ${formatDate(sinceFrom)} bis heute` : sinceHint) : undefined}
              onClick={() => setKind(k)}
              className={clsx('h-8 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50', k === 'since' && 'max-sm:order-last max-sm:col-span-3', value.kind === k ? 'bg-brand-700 text-on-brand' : 'text-slate-600 enabled:hover:bg-slate-100')}
            >
              {label}
            </button>
          )
        })}
      </div>
      {value.kind === 'year' && (
        <Select aria-label="Jahr" className="h-9 w-auto" value={value.year} onChange={(e) => onChange({ kind: 'year', year: Number(e.target.value) })}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
      )}
    </div>
  )
}

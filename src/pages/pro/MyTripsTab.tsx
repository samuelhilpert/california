import { clsx } from 'clsx'
import { useMemo, useState } from 'react'
import { ArrowRight, Car, Gauge, HandCoins, MapPin, Moon, Route as RouteIcon, Ticket, Users, Wallet } from 'lucide-react'
import { useAppData, useMyPerson } from '../../lib/store/context'
import { personOverview, type PersonTripRow } from '../../lib/domain/personStats'
import type { Trip } from '../../lib/domain/types'
import { personName } from '../../lib/domain/stats'
import { goalSuffix, tripRoute } from '../../lib/tripRoute'
import { personColor, personSlot } from '../../lib/personColors'
import { formatDate, formatEuro, formatInt, formatKm, formatPricePerKm } from '../../lib/format'
import { Badge, Card, CardTitle, EmptyState, Select, Stat } from '../../components/ui'
import { BarList, ColumnChart } from '../../components/charts'

const compactEuro = (cents: number) => (cents >= 1_000_000 ? `${Math.round(cents / 100_000)}k €` : `${formatInt(Math.round(cents / 100))} €`)
const route = (t: Trip) => tripRoute(t)?.title ?? '–'
const signed = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${formatEuro(Math.abs(cents))}`

/** Persönliche Statistik: eigene Fahrten, Kilometer, Nächte und Kostenanteil – auch Fahrten, bei denen man nur mitzahlt. */
export function MyTripsTab({ year, years, today }: { year: number | null; years: number[]; today: string }) {
  const data = useAppData()
  const me = useMyPerson()
  const active = data.persons.filter((p) => p.active || p.id === me?.id)
  const [personId, setPersonId] = useState(me?.id ?? active[0]?.id ?? '')
  const o = useMemo(() => personOverview(data, personId, year, years, today), [data, personId, year, years, today])
  const name = (id: string) => personName(data.persons, id)
  const periodWord = year == null ? 'Jahr' : 'Monat'
  const span = year == null ? 'Alle Jahre bis heute' : `${year}${String(year) === today.slice(0, 4) ? ' bis heute' : ''}`

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={personId} onChange={(e) => setPersonId(e.target.value)} aria-label="Wessen Fahrten?" className="w-auto!">
          {active.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === me?.id ? ' (du)' : ''}</option>)}
        </Select>
        <span className="text-sm text-slate-500">{span}</span>
      </div>

      {o.rows.length === 0 && o.shareCents === 0 ? (
        <Card><EmptyState icon={<Car className="h-6 w-6" />} title="Keine Fahrten im Zeitraum">Sobald {name(personId)} gefahren ist oder bei einer Fahrt mitzahlt, erscheint hier die Auswertung.</EmptyState></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Fahrten" icon={<RouteIcon className="h-4 w-4" />} value={formatInt(o.tripCount)} sub={o.longest ? `längste ${formatKm(o.longest.km)}${goalSuffix(o.longest)}` : undefined} />
            <Stat label="Kilometer" icon={<Gauge className="h-4 w-4" />} value={formatKm(Math.round(o.km))} sub="volle Strecke jeder Fahrt" />
            <Stat label="Nächte im Bus" icon={<Moon className="h-4 w-4" />} value={formatInt(o.nights)} />
            <Stat label="Kostenanteil" icon={<Wallet className="h-4 w-4" />} value={formatEuro(o.shareCents)} sub={o.km > 0 ? `Ø ${formatPricePerKm(o.shareCents / 100 / o.km)} gefahren` : undefined} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardTitle sub={span}>Kilometer je {periodWord}</CardTitle>
              <ColumnChart data={o.series.map((p) => ({ key: p.key, label: p.label, value: p.km }))} format={(v) => formatKm(Math.round(v))} label={`Kilometer je ${periodWord}`} />
            </Card>
            <Card>
              <CardTitle sub="Fahrten im Monat der Fahrt, Direktkosten bei Fälligkeit">Kostenanteil je {periodWord}</CardTitle>
              <ColumnChart data={o.series.map((p) => ({ key: p.key, label: p.label, value: p.cents }))} format={formatEuro} formatAxis={compactEuro} label={`Kostenanteil je ${periodWord}`} />
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card>
              <CardTitle>So setzt sich der Anteil zusammen</CardTitle>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
                <dt className="text-slate-600">Kilometerkosten</dt><dd className="tabular text-right">{formatEuro(o.perKmCents)}</dd>
                {o.directCents !== 0 && <><dt className="text-slate-600">Direktkosten</dt><dd className="tabular text-right">{formatEuro(o.directCents)}</dd></>}
                {o.fixedCents !== 0 && <><dt className="text-slate-600">Festpreis-Fahrten</dt><dd className="tabular text-right">{formatEuro(o.fixedCents)}</dd></>}
                {o.takeoverCents !== 0 && <><dt className="text-slate-600">Aufteilung & Übernahmen</dt><dd className="tabular text-right">{signed(o.takeoverCents)}</dd></>}
                <dt className="border-t border-slate-100 pt-2 font-medium text-slate-900">Kostenanteil</dt><dd className="tabular border-t border-slate-100 pt-2 text-right font-semibold">{formatEuro(o.shareCents)}</dd>
                <dt className="text-slate-600">Selbst bezahlt</dt><dd className="tabular text-right">{formatEuro(o.paidCents)}</dd>
                <dt className="text-slate-600">Saldo inkl. Zahlungen</dt>
                <dd className={clsx('tabular text-right font-medium', o.balanceCents > 0 ? 'text-emerald-700' : o.balanceCents < 0 ? 'text-red-700' : 'text-slate-500')}>{signed(o.balanceCents)}</dd>
              </dl>
            </Card>
            <Card>
              <CardTitle sub="Aufgeteilte Fahrten und Übernahmen">Mitgetragen</CardTitle>
              <div className="grid gap-3">
                <div className="flex items-center gap-3 rounded-lg bg-slate-50 p-3">
                  <HandCoins className="h-5 w-5 shrink-0 text-accent-700" aria-hidden />
                  <div className="min-w-0 flex-1 text-sm text-slate-600">Für andere mitgetragen</div>
                  <div className="tabular font-semibold text-slate-900">{formatEuro(o.coveredForOthersCents)}</div>
                </div>
                <div className="flex items-center gap-3 rounded-lg bg-slate-50 p-3">
                  <Users className="h-5 w-5 shrink-0 text-accent-700" aria-hidden />
                  <div className="min-w-0 flex-1 text-sm text-slate-600">Von anderen mitgetragen</div>
                  <div className="tabular font-semibold text-slate-900">{formatEuro(o.coveredByOthersCents)}</div>
                </div>
              </div>
            </Card>
            <Card>
              <CardTitle>Unterwegs mit</CardTitle>
              {o.companions.length === 0 ? <p className="text-sm text-slate-500">{o.tripCount === 0 ? 'Im Zeitraum nicht selbst gefahren.' : 'Alle Fahrten allein.'}</p> : (
                <BarList rows={o.companions.map((c) => ({ key: c.personId, label: name(c.personId), value: c.count, color: personColor(personSlot(data.persons, c.personId)) }))} format={(v) => `${formatInt(v)} Fahrt${v === 1 ? '' : 'en'}`} />
              )}
              {o.destinations.length > 0 && (
                <>
                  <h3 className="mb-2 mt-5 flex items-center gap-1.5 text-sm font-medium text-slate-700"><MapPin className="h-4 w-4 text-slate-500" />Häufigste Ziele</h3>
                  <BarList rows={o.destinations.map((d) => ({ key: d.name, label: d.name, value: d.count }))} format={(v) => `${formatInt(v)}×`} />
                </>
              )}
            </Card>
          </div>

          <Card padded={false}>
            <div className="p-5 pb-3"><CardTitle sub="Auch Fahrten, bei denen nur mitbezahlt wird">Fahrten</CardTitle></div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-slate-200 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-2.5">Datum</th>
                    <th className="hidden px-4 py-2.5 sm:table-cell">Strecke</th>
                    <th className="px-4 py-2.5 text-right">km</th>
                    <th className="px-4 py-2.5 text-right">Anteil</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {o.rows.map((r) => (
                    <tr key={r.trip.id} className="align-top">
                      <td className="px-4 py-2.5">
                        <span className="whitespace-nowrap">{formatDate(r.trip.startDate)}</span>
                        <div className="text-xs text-slate-500 sm:hidden">{route(r.trip)}{!r.drove && ' · mitbezahlt'}</div>
                        <RowNotes row={r} personId={personId} isMe={personId === me?.id} name={name} className="sm:hidden" />
                      </td>
                      <td className="hidden px-4 py-2.5 sm:table-cell">
                        <span className="text-slate-700">{route(r.trip)}</span>
                        {!r.drove && <Badge tone="blue" className="ml-2">mitbezahlt</Badge>}
                        <RowNotes row={r} personId={personId} isMe={personId === me?.id} name={name} />
                      </td>
                      <td className="tabular whitespace-nowrap px-4 py-2.5 text-right align-top">{r.drove ? formatKm(r.km) : '–'}</td>
                      <td className="tabular whitespace-nowrap px-4 py-2.5 text-right align-top">
                        <span className="font-medium">{formatEuro(r.cents)}</span>
                        {r.drove && r.ownCents !== r.cents && <div className="text-xs text-slate-500">statt {formatEuro(r.ownCents)} nach km</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  )
}

/**
 * Was bei einer Fahrt mit dem Geld passiert ist – aus Sicht der gewählten Person:
 * mit wem gefahren, aufgeteilt, wer was übernommen hat, Festpreis.
 */
function RowNotes({ row, personId, isMe, name, className }: { row: PersonTripRow; personId: string; isMe: boolean; name: (id: string) => string; className?: string }) {
  const { trip, result: r } = row
  const who = (id: string, nominative = true) => (id === personId && isMe ? (nominative ? 'Du' : 'dir') : name(id))
  const amount = (x: { whole: boolean; km: number }) => (x.whole ? 'den ganzen Anteil' : formatKm(x.km))
  const notes: { icon: typeof Users; text: string }[] = []
  const others = trip.personIds.filter((id) => id !== personId)
  const split = r.split?.filter((x) => trip.costSplitIds?.includes(x.personId))
  if (row.drove && others.length > 0) notes.push({ icon: Car, text: `Mit ${others.map(name).join(', ')} gefahren${split ? '' : ` – Kosten ÷ ${trip.personIds.length}`}` })
  if (!row.drove) notes.push({ icon: Car, text: `Gefahren: ${trip.personIds.map(name).join(', ')}` })
  if (split) notes.push({ icon: Users, text: `Aufgeteilt auf ${split.map((x) => name(x.personId)).join(', ')} · ${formatEuro(r.costCents)} ÷ ${split.length}` })
  for (const x of r.takeovers ?? []) {
    if (x.personId === personId) notes.push({ icon: HandCoins, text: `${who(personId)} ${isMe ? 'übernimmst' : 'übernimmt'} ${amount(x)} von ${name(x.fromPersonId)} · ${formatEuro(x.cents)}` })
    if (x.fromPersonId === personId) notes.push({ icon: ArrowRight, text: `${name(x.personId)} übernimmt ${amount(x)} von ${who(personId, false)} · −${formatEuro(x.cents)}` })
  }
  if (r.fixedPriceCents != null && !row.drove) notes.push({ icon: Ticket, text: `Gastfahrt mit Festpreis ${formatEuro(r.fixedPriceCents)} – nach km ${formatEuro(r.costCents)}` })
  if (notes.length === 0) return null
  return (
    <ul className={clsx('mt-1 space-y-0.5 text-xs text-slate-500', className)}>
      {notes.map((n) => (
        <li key={n.text} className="flex items-start gap-1.5">
          <n.icon className="mt-px h-3.5 w-3.5 shrink-0 text-accent-700" aria-hidden />
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  )
}

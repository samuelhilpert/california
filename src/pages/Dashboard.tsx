import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Car, CheckCircle2, Coins, DatabaseBackup, Gauge, Plus, Receipt, Route, Users } from 'lucide-react'
import { useAppData, useMyPerson, useSetting } from '../lib/store/context'
import { buildSettlement, personRows } from '../lib/domain/settlement'
import { isSettled } from '../lib/domain/balance'
import { todayIso } from '../lib/domain/dates'
import { formatDate, formatEuro, formatKm, formatPricePerKm, formatStamp, formatInt, formatPercent } from '../lib/format'
import { Bar, Button, Card, CardTitle, Disclosure, EmptyState, Notice, PageHeader, Stat } from '../components/ui'
import { TripFormModal } from '../components/TripForm'
import { ExpenseFormModal } from '../components/ExpenseForm'
import { Loading } from '../components/Loading'
import { PersonAvatar, PersonChip } from '../components/Person'
import { BusMark } from '../components/BusMark'
import { validateTripForCalc } from '../lib/domain/settlement'
import { drivenKm, tripNights } from '../lib/domain/stats'
import { routeLine as route } from '../lib/tripRoute'
import { latestOdometer } from '../lib/domain/tripChecks'

const DETAILS_KEY = 'dashboard.detailsOpen'

/** Ob die Details aufgeklappt sind, merkt sich jedes Gerät für sich. */
function readDetailsOpen(): boolean {
  try {
    return localStorage.getItem(DETAILS_KEY) === '1'
  } catch {
    return false
  }
}

function writeDetailsOpen(open: boolean) {
  try {
    localStorage.setItem(DETAILS_KEY, open ? '1' : '0')
  } catch {
    // z. B. privater Modus – dann eben nicht merken
  }
}

export function DashboardPage() {
  const data = useAppData()
  const me = useMyPerson()
  const lastBackup = useSetting<string>('lastBackupAt')
  const [tripOpen, setTripOpen] = useState(false)
  const [expenseOpen, setExpenseOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(readDetailsOpen)
  const [nowMs] = useState(() => Date.now())
  const today = todayIso()

  // Stand heute: künftige Leasingraten und Abschläge zählen noch nicht (sonst entstünden scheinbare Schulden)
  const s = useMemo(() => (data ? buildSettlement(data, { period: { kind: 'until', to: today }, today }) : undefined), [data, today])
  if (!data || !s) return <Loading />

  const toggleDetails = (open: boolean) => {
    setDetailsOpen(open)
    writeDetailsOpen(open)
  }

  const allIssues = s.odometerIssues
  const gapKm = allIssues.filter((i) => i.type === 'gap').reduce((a, i) => a + i.km, 0)
  // Backup-Erinnerung: noch nie, oder älter als 30 Tage und seitdem geändert
  const lastChange = [...data.trips, ...data.expenses, ...data.payments].reduce((m, x) => (x.updatedAt > m ? x.updatedAt : m), '')
  const backupAgeDays = lastBackup ? (nowMs - new Date(lastBackup).getTime()) / 86400000 : Infinity
  const backupDue = !lastBackup || (backupAgeDays > 30 && lastChange > lastBackup)
  // Überweisungen, die mich betreffen, zuerst
  const openTransfers = [...s.balance.transfers].sort((a, b) => Number(b.fromPersonId === me?.id || b.toPersonId === me?.id) - Number(a.fromPersonId === me?.id || a.toPersonId === me?.id))

  const rows = personRows(s, data.persons)
  const driven = drivenKm(s.includedTrips)
  const catName = new Map(data.categories.map((c) => [c.id, c]))
  const recent = [...data.trips].sort((a, b) => (a.startDate === b.startDate ? b.createdAt.localeCompare(a.createdAt) : a.startDate < b.startDate ? 1 : -1)).slice(0, 5)
  const pName = new Map(data.persons.map((p) => [p.id, p.name]))
  const who = (id: string) => (id === me?.id ? 'Du' : pName.get(id) ?? '?')
  const activePersons = data.persons.filter((p) => p.active).length
  const isEmpty = data.trips.length === 0 && data.expenses.length === 0
  const maxShare = Math.max(1, ...rows.map((r) => r.totalCents))

  return (
    <>
      <PageHeader title="Übersicht" />

      {isEmpty ? (
        <Card>
          <EmptyState
            illustration
            title="Willkommen! Noch keine Daten vorhanden."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {activePersons === 0 ? (
                  <Link to="/personen"><Button variant="primary" icon={<Users className="h-4 w-4" />}>Personen anlegen</Button></Link>
                ) : (
                  <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setTripOpen(true)}>Erste Fahrt eintragen</Button>
                )}
                <Link to="/daten"><Button icon={<DatabaseBackup className="h-4 w-4" />}>Backup einspielen</Button></Link>
              </div>
            }
          >
            {activePersons === 0
              ? 'Lege zuerst an, wer das Auto nutzt. Danach kannst du Fahrten und Kosten eintragen.'
              : 'Trage die erste Fahrt oder Ausgabe ein.'}
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-6">
          <BusStatus />

          <div className="grid grid-cols-2 gap-3">
            <Button variant="primary" className="h-14 text-base" icon={<Plus className="h-5 w-5" />} onClick={() => setTripOpen(true)}>Fahrt eintragen</Button>
            <Button className="h-14 text-base" icon={<Receipt className="h-5 w-5" />} onClick={() => setExpenseOpen(true)}>Ausgabe eintragen</Button>
          </div>

          {backupDue && (
            <Notice level="info" title={lastBackup ? `Letztes Backup vor ${Math.floor(backupAgeDays)} Tagen` : 'Noch kein Backup erstellt'}>
              Die Daten sind in der Cloud gespeichert. Ein zusätzliches Backup schützt vor versehentlichem Löschen oder Überschreiben.{' '}
              <Link to="/daten" className="font-medium underline">Backup herunterladen</Link>
            </Notice>
          )}
          {gapKm > 0 && (
            <Notice level="warning" title={`${formatKm(gapKm)} nicht im Fahrtenbuch erfasst`}>
              Zwischen den Kilometerständen gibt es Lücken. Diese Kilometer zahlt niemand – sie erhöhen den Kilometerpreis für alle.{' '}
              <Link to="/fahrten" className="font-medium underline">Lücken ansehen und nachtragen</Link>
            </Notice>
          )}
          {s.notices.filter((n) => n.level !== 'info' && !n.code.startsWith('odometer')).map((n) => (
            <Notice key={n.code} level={n.level}>{n.message}</Notice>
          ))}

          <Card>
            <CardTitle action={<Link to="/abrechnung" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">Abrechnung <ArrowRight className="h-3.5 w-3.5" /></Link>}>
              <span>Wer schuldet wem?<span className="block text-xs font-normal text-slate-500">Stand heute, {formatDate(today)}</span></span>
            </CardTitle>
            {openTransfers.length === 0 && !isSettled(s.balance) ? (
              <p className="text-sm text-slate-600">
                Noch kein Ausgleich möglich.
                {s.undistributedCents > 0 && ` ${formatEuro(s.undistributedCents)} Kosten sind noch nicht verteilt.`}
                {s.balance.unpaidCostCents > 0 && ` Bei ${formatEuro(s.balance.unpaidCostCents)} Kosten ist nicht hinterlegt, wer sie bezahlt hat.`}
              </p>
            ) : openTransfers.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-slate-600"><CheckCircle2 className="h-4 w-4 text-green-600" />Alles ausgeglichen.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {openTransfers.map((t) => (
                  <li key={`${t.fromPersonId}-${t.toPersonId}`} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <span className="flex items-center gap-1.5"><PersonAvatar id={t.fromPersonId} name={pName.get(t.fromPersonId) ?? '?'} size="sm" /><strong>{who(t.fromPersonId)}</strong> → <PersonAvatar id={t.toPersonId} name={pName.get(t.toPersonId) ?? '?'} size="sm" /><strong>{who(t.toPersonId)}</strong></span>
                    <span className="tabular font-semibold">{formatEuro(t.amountCents)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500 tabular">
              Kilometerpreis {formatPricePerKm(s.pricePerKm)} · {formatKm(s.totalKm)} · {formatEuro(s.totalCostCents)} Kosten bis heute
            </p>
          </Card>

          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardTitle action={<Link to="/fahrten" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">Alle Fahrten <ArrowRight className="h-3.5 w-3.5" /></Link>}>
                Letzte Fahrten
              </CardTitle>
            </div>
            {recent.length === 0 ? (
              <EmptyState title="Noch keine Fahrten" action={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setTripOpen(true)}>Fahrt eintragen</Button>} />
            ) : (
              <ul className="divide-y divide-slate-100">
                {recent.map((t) => {
                  const tr = s.trips.find((x) => x.tripId === t.id)
                  return (
                    <li key={t.id} className="flex items-center justify-between gap-4 px-5 py-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900">
                          {formatDate(t.startDate)}
                          {route(t) && <span className="ml-2 font-normal text-slate-500">{route(t)}</span>}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {t.personIds.map((id) => <PersonChip key={id} id={id} />)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="tabular text-sm font-semibold text-slate-900">{formatKm(t.km)}</div>
                        {tr && <div className="tabular text-xs text-slate-500">{formatEuro(tr.costCents)}</div>}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>

          <Disclosure label={detailsOpen ? 'Details ausblenden' : 'Details anzeigen (Kennzahlen, Anteile, Kategorien)'} open={detailsOpen} onToggle={toggleDetails}>
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
                <Stat label="Kosten bis heute" icon={<Coins className="h-4 w-4" />} value={formatEuro(s.totalCostCents)} sub={`${s.costs.length} Buchungen`} />
                <Stat label="Kilometer bis heute" icon={<Gauge className="h-4 w-4" />} value={formatKm(s.totalKm)} />
                <Stat label="Kilometerpreis" icon={<Route className="h-4 w-4" />} value={formatPricePerKm(s.pricePerKm)} sub={s.directCostCents ? `Grundlage der Abrechnung, ohne ${formatEuro(s.directCostCents)} direkt zugeordnete Kosten` : 'Grundlage der Abrechnung'} />
                <Stat label="Fahrten" icon={<Car className="h-4 w-4" />} value={formatInt(data.trips.length)} sub={s.invalidTrips.length ? `${s.invalidTrips.length} unvollständig` : undefined} />
                <Stat label="Personen" icon={<Users className="h-4 w-4" />} value={formatInt(activePersons)} sub={data.persons.length !== activePersons ? `+ ${data.persons.length - activePersons} deaktiviert` : 'aktiv'} />
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardTitle sub="Stand heute">Kostenanteile je Person</CardTitle>
                  {rows.length === 0 ? (
                    <p className="text-sm text-slate-500">Noch keine Anteile – es fehlen Fahrten mit Kilometern.</p>
                  ) : (
                    <ul className="space-y-4">
                      {rows.map((r) => (
                        <li key={r.personId}>
                          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                            <span className="font-medium text-slate-800">{r.name}{!r.active && <span className="ml-1.5 text-xs font-normal text-slate-500">(inaktiv)</span>}</span>
                            <span className="tabular font-semibold text-slate-900">{formatEuro(r.totalCents)}</span>
                          </div>
                          <Bar value={r.totalCents} max={maxShare} />
                          <div className="mt-1 text-xs text-slate-500 tabular">{formatKm(driven.get(r.personId) ?? 0)} gefahren · {r.tripCount} Fahrt(en){s.distributedCents > 0 && ` · ${formatPercent(r.totalCents / s.distributedCents)}`}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {s.undistributedCents > 0 && <p className="mt-4 text-xs text-amber-700">{formatEuro(s.undistributedCents)} konnten noch nicht verteilt werden.</p>}
                </Card>

                <Card>
                  <CardTitle sub="Stand heute">Kosten nach Kategorie</CardTitle>
                  {s.categories.length === 0 ? (
                    <p className="text-sm text-slate-500">Bis heute sind noch keine Kosten angefallen.</p>
                  ) : (
                    <ul className="space-y-4">
                      {s.categories.map((c) => {
                        const cat = catName.get(c.categoryId)
                        return (
                          <li key={c.categoryId}>
                            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                              <span className="flex items-center gap-2 font-medium text-slate-800">
                                <span className="h-2.5 w-2.5 rounded-full" style={{ background: cat?.color ?? '#94a3b8' }} />
                                {cat?.name ?? 'Unbekannte Kategorie'}
                              </span>
                              <span className="tabular font-semibold text-slate-900">{formatEuro(c.totalCents)}</span>
                            </div>
                            <Bar value={c.totalCents} max={s.totalCostCents} color={cat?.color} />
                            <div className="mt-1 text-xs text-slate-500">{c.entryCount} Buchung(en) · {formatPercent(s.totalCostCents ? c.totalCents / s.totalCostCents : 0)}</div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Card>
              </div>
              {lastBackup && <p className="text-xs text-slate-500">Letztes Backup: {formatStamp(lastBackup)}</p>}
            </div>
          </Disclosure>
        </div>
      )}

      <TripFormModal open={tripOpen} onClose={() => setTripOpen(false)} persons={data.persons} trips={data.trips} settlements={data.settlements} />
      <ExpenseFormModal open={expenseOpen} onClose={() => setExpenseOpen(false)} categories={data.categories} persons={data.persons} />
    </>
  )
}

/** Kopf der Übersicht: zuletzt unterwegs, Kilometerstand, dieses Jahr. */
function BusStatus() {
  const data = useAppData()
  const me = useMyPerson()
  const today = todayIso()
  // Schon eingetragene künftige Fahrten zählen erst, wenn sie begonnen haben
  const valid = data.trips.filter((t) => validateTripForCalc(t) == null && t.startDate <= today)
  const last = [...valid].sort((a, b) => ((a.endDate ?? a.startDate) < (b.endDate ?? b.startDate) ? 1 : -1))[0]
  // Abgelesene Stände; bei Fahrten nur mit km zusätzlich der fortgeschriebene Stand (wie im Fahrtenbuch)
  const est = latestOdometer(data.trips)
  const readings = [
    ...data.trips.filter((t) => t.odoEnd != null).map((t) => ({ km: t.odoEnd as number, date: t.endDate ?? t.startDate, estimated: false })),
    ...data.fuel.filter((f) => f.odometer != null).map((f) => ({ km: f.odometer as number, date: f.date, estimated: false })),
    ...(est?.estimated ? [{ km: est.end, date: est.date, estimated: true }] : []),
  ].sort((a, b) => b.km - a.km)
  const odo = readings[0]
  const year = today.slice(0, 4)
  const thisYear = valid.filter((t) => t.startDate.startsWith(year))
  const kmYear = thisYear.reduce((a, t) => a + t.km, 0)
  const nightsYear = thisYear.reduce((a, t) => a + tripNights(t), 0)
  const names = (ids: string[]) => ids.map((id) => (id === me?.id ? 'dir' : data.persons.find((p) => p.id === id)?.name ?? '?')).join(', ')

  return (
    <Card className="overflow-hidden bg-gradient-to-br from-surface to-accent-50/70">
      <div className="flex items-center gap-4 sm:gap-6">
        <BusMark className="w-24 shrink-0 sm:w-32" />
        <dl className="grid min-w-0 flex-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-xs text-slate-500">Zuletzt unterwegs</dt>
            <dd className="truncate font-semibold text-slate-900">
              {last ? <>{formatDate(last.endDate ?? last.startDate)} · mit {names(last.personIds)}</> : '–'}
            </dd>
            {last && route(last) && <dd className="truncate text-xs text-slate-500">{route(last)}</dd>}
          </div>
          <div>
            <dt className="text-xs text-slate-500">Kilometerstand</dt>
            <dd className="tabular font-semibold text-slate-900">{odo ? `${odo.estimated ? '≈ ' : ''}${formatKm(odo.km)}` : '–'}</dd>
            {odo && <dd className="text-xs text-slate-500">{odo.estimated ? 'berechnet, ' : ''}Stand {formatDate(odo.date)}</dd>}
          </div>
          <div>
            <dt className="text-xs text-slate-500">{year}</dt>
            <dd className="tabular font-semibold text-slate-900">{formatKm(kmYear)}</dd>
            <dd className="text-xs text-slate-500">{thisYear.length} Fahrt(en) · {nightsYear} Nächte</dd>
          </div>
        </dl>
      </div>
    </Card>
  )
}

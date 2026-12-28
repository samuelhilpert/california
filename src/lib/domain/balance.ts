/**
 * Ausgleich zwischen den Personen: Wer hat mehr bezahlt, als sein Anteil beträgt?
 *
 * Saldo = bezahlte Kosten − Kostenanteil + geleistete Zahlungen − erhaltene Zahlungen
 * (Vorauszahlungen und Ausgleichszahlungen zählen gleich; sie werden nur getrennt ausgewiesen.)
 *   > 0  → die Person bekommt Geld
 *   < 0  → die Person muss zahlen
 */
import type { CostEntry, PaymentEntry } from './types'
import type { Distribution } from './settlement'
import { allocateCents } from './allocate'

interface PersonBalance {
  personId: string
  paidCents: number
  shareCents: number
  /** Vorauszahlungen (Abschläge), die die Person geleistet bzw. erhalten hat. */
  advanceSentCents: number
  advanceReceivedCents: number
  /** Ausgleichszahlungen, die die Person geleistet bzw. erhalten hat. */
  sentCents: number
  receivedCents: number
  balanceCents: number
}

interface Transfer {
  fromPersonId: string
  toPersonId: string
  amountCents: number
}

/** Gast zahlt höchstens `maxCents` (seinen Festpreis-Anteil) direkt an einen Empfänger. */
interface GuestPayment {
  fromPersonId: string
  toPersonId: string
  maxCents: number
}

export interface BalanceResult {
  balances: PersonBalance[]
  /** Vorschlag: möglichst wenige Überweisungen, die alle Salden ausgleichen. */
  transfers: Transfer[]
  /** Kosten ohne angegebenen Zahler (z. B. gemeinsames Konto). */
  unpaidCostCents: number
  /** Summe aller Salden; 0, wenn alle Kosten einen Zahler haben und vollständig verteilt sind. */
  residualCents: number
}

/** Niemand schuldet etwas oder bekommt noch etwas. Fehlende Überweisungen allein genügen nicht: Sind Kosten noch
 * nicht verteilt oder ohne Zahler, bleiben Salden offen, denen niemand gegenübersteht. */
export function isSettled(b: BalanceResult): boolean {
  return b.balances.every((x) => x.balanceCents === 0)
}

export function computeBalances(dist: Pick<Distribution, 'persons'> & Partial<Pick<Distribution, 'trips'>>, costs: CostEntry[], payments: PaymentEntry[]): BalanceResult {
  const map = new Map<string, PersonBalance>()
  const get = (id: string) => {
    let b = map.get(id)
    if (!b) {
      b = { personId: id, paidCents: 0, shareCents: 0, advanceSentCents: 0, advanceReceivedCents: 0, sentCents: 0, receivedCents: 0, balanceCents: 0 }
      map.set(id, b)
    }
    return b
  }
  for (const p of dist.persons) get(p.personId).shareCents += p.totalCents
  let unpaidCostCents = 0
  for (const c of costs) {
    if (c.paidBy) get(c.paidBy).paidCents += c.amountCents
    else unpaidCostCents += c.amountCents
  }
  for (const p of payments) {
    if (p.fromPersonId === p.toPersonId) continue
    if (p.kind === 'advance') {
      get(p.fromPersonId).advanceSentCents += p.amountCents
      get(p.toPersonId).advanceReceivedCents += p.amountCents
    } else {
      get(p.fromPersonId).sentCents += p.amountCents
      get(p.toPersonId).receivedCents += p.amountCents
    }
  }
  const balances = [...map.values()].map((b) => ({ ...b, balanceCents: b.paidCents - b.shareCents + b.advanceSentCents - b.advanceReceivedCents + b.sentCents - b.receivedCents }))
  const residualCents = balances.reduce((s, b) => s + b.balanceCents, 0)
  // Gäste einer Festpreis-Fahrt zahlen den Festpreis direkt an die Empfänger – wie bei „Gast hat schon bezahlt“
  const guestPayments = (dist.trips ?? []).flatMap((t) => {
    const guests = t.shares.filter((x) => x.fixed === 'guest')
    const recipients = t.shares.filter((x) => x.fixed === 'recipient').map((x) => x.personId)
    return guests.flatMap((g) => allocateCents(g.cents, recipients.map(() => 1)).map((cents, i): GuestPayment => ({ fromPersonId: g.personId, toPersonId: recipients[i], maxCents: cents })))
  })
  return { balances, transfers: suggestTransfers(balances, guestPayments), unpaidCostCents, residualCents }
}

/**
 * Greedy-Verfahren: größter Schuldner zahlt an größten Gläubiger. Ergibt höchstens n−1 Überweisungen.
 * Nur der ausgleichbare Teil wird vorgeschlagen (min. aus Summe der Guthaben und Summe der Schulden).
 *
 * @param guestPayments Zuerst zahlen Gäste ihren offenen Festpreis direkt an die Empfänger – an die Person,
 *   für die sie gefahren sind, und an niemanden sonst. Den Rest gleichen die übrigen unter sich aus. Das
 *   kostet höchstens eine Überweisung je Gast-Empfänger-Paar mehr als das Minimum.
 */
export function suggestTransfers(balances: Pick<PersonBalance, 'personId' | 'balanceCents'>[], guestPayments: GuestPayment[] = []): Transfer[] {
  const bal = new Map(balances.map((b) => [b.personId, b.balanceCents]))
  const out: Transfer[] = []
  const pay = (from: string, to: string, amt: number) => {
    if (amt <= 0) return
    const same = out.find((t) => t.fromPersonId === from && t.toPersonId === to)
    if (same) same.amountCents += amt
    else out.push({ fromPersonId: from, toPersonId: to, amountCents: amt })
    bal.set(from, (bal.get(from) ?? 0) + amt)
    bal.set(to, (bal.get(to) ?? 0) - amt)
  }
  for (const g of guestPayments) {
    if (g.fromPersonId !== g.toPersonId) pay(g.fromPersonId, g.toPersonId, Math.min(-(bal.get(g.fromPersonId) ?? 0), g.maxCents))
  }
  const byAmt = (a: { id: string; amt: number }, b: { id: string; amt: number }) => b.amt - a.amt || a.id.localeCompare(b.id)
  const ds = [...bal].filter(([, v]) => v < 0).map(([id, v]) => ({ id, amt: -v })).sort(byAmt)
  const cs = [...bal].filter(([, v]) => v > 0).map(([id, v]) => ({ id, amt: v })).sort(byAmt)
  let i = 0
  let j = 0
  while (i < ds.length && j < cs.length) {
    const amt = Math.min(ds[i].amt, cs[j].amt)
    pay(ds[i].id, cs[j].id, amt)
    ds[i].amt -= amt
    cs[j].amt -= amt
    if (ds[i].amt === 0) i++
    if (cs[j].amt === 0) j++
  }
  return out
}

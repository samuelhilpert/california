import { percentError } from './directShares'
import { isIsoDate } from './dates'
import { formatKm } from '../format'
import type { Expense, FuelFill, Payment, Plan, Recurrence, Trip } from './types'

export type FieldErrors = Record<string, string>

export type TripDraft = Omit<Trip, 'id' | 'createdAt' | 'updatedAt'>
export type ExpenseDraft = Omit<Expense, 'id' | 'createdAt' | 'updatedAt'>
export type FuelDraft = Omit<FuelFill, 'id' | 'createdAt' | 'updatedAt'>
export type PlanDraft = Omit<Plan, 'id' | 'createdAt' | 'updatedAt'>

export function validatePlan(d: Partial<PlanDraft>): FieldErrors {
  const e: FieldErrors = {}
  if (!d.startDate || !isIsoDate(d.startDate)) e.startDate = 'Bitte ein gültiges Startdatum angeben.'
  if (d.endDate) {
    if (!isIsoDate(d.endDate)) e.endDate = 'Bitte ein gültiges Enddatum angeben.'
    else if (d.startDate && d.endDate < d.startDate) e.endDate = 'Das Enddatum darf nicht vor dem Startdatum liegen.'
  }
  if (!d.personIds?.length) e.personIds = 'Bitte mindestens eine Person auswählen.'
  if (d.title && d.title.length > 80) e.title = 'Der Titel ist zu lang (max. 80 Zeichen).'
  return e
}

export function validateFuel(d: Partial<FuelDraft>): FieldErrors {
  const e: FieldErrors = {}
  if (!d.date || !isIsoDate(d.date)) e.date = 'Bitte ein gültiges Datum angeben.'
  if (d.amountCents == null || !Number.isInteger(d.amountCents) || d.amountCents <= 0) e.amountCents = 'Bitte den Betrag eingeben, z. B. 89,90.'
  if (d.liters != null && (!Number.isFinite(d.liters) || d.liters <= 0 || d.liters > 1000)) e.liters = 'Bitte eine Literzahl zwischen 0 und 1.000 angeben.'
  if (d.odometer != null && (!Number.isFinite(d.odometer) || d.odometer < 0 || d.odometer > 10_000_000)) e.odometer = 'Bitte einen gültigen Kilometerstand eingeben.'
  if (d.place && d.place.length > 120) e.place = 'Der Ort ist zu lang (max. 120 Zeichen).'
  return e
}

/**
 * Ermittelt die gefahrenen Kilometer: Sind beide Kilometerstände gesetzt, gilt deren Differenz,
 * sonst die direkt eingegebene Zahl.
 */
export function resolveTripKm(odoStart?: number, odoEnd?: number, manualKm?: number): number | undefined {
  if (odoStart != null && odoEnd != null && Number.isFinite(odoStart) && Number.isFinite(odoEnd)) {
    return Math.round((odoEnd - odoStart) * 10) / 10
  }
  return manualKm
}

/**
 * @param registeredIds Personen mit verknüpftem Konto – ein Festpreis ist nur ohne sie möglich.
 */
export function validateTrip(d: Partial<TripDraft>, registeredIds?: ReadonlySet<string>): FieldErrors {
  const e: FieldErrors = {}
  if (!d.startDate || !isIsoDate(d.startDate)) e.startDate = 'Bitte ein gültiges Startdatum angeben.'
  if (!d.endDate || !isIsoDate(d.endDate)) e.endDate = 'Bitte ein gültiges Enddatum angeben.'
  else if (d.startDate && d.endDate < d.startDate) e.endDate = 'Das Enddatum darf nicht vor dem Startdatum liegen.'
  const checkOdo = (v: number | undefined, key: string) => {
    if (v != null && (!Number.isFinite(v) || v < 0)) e[key] = 'Bitte einen gültigen, nicht-negativen Kilometerstand eingeben.'
  }
  checkOdo(d.odoStart, 'odoStart')
  checkOdo(d.odoEnd, 'odoEnd')
  if ((d.odoStart == null) !== (d.odoEnd == null) && !e.odoStart && !e.odoEnd) {
    // Nur ein Stand angegeben – erlaubt, dann zählen die direkt eingegebenen Kilometer.
  }
  if (d.odoStart != null && d.odoEnd != null && !e.odoStart && !e.odoEnd && d.odoEnd < d.odoStart) {
    e.odoEnd = 'Der Kilometerstand am Fahrtende muss mindestens so hoch sein wie zu Fahrtbeginn.'
  }
  if (d.km == null || !Number.isFinite(d.km)) e.km = 'Bitte die gefahrenen Kilometer angeben oder beide Kilometerstände ausfüllen.'
  else if (d.km < 0 && !e.odoEnd) e.km = 'Die gefahrenen Kilometer dürfen nicht negativ sein.'
  else if (d.km > 100000) e.km = 'Mehr als 100.000 km für eine Fahrt sind unplausibel.'
  else if (d.odoStart != null && d.odoEnd != null && !e.odoEnd && Math.abs(d.odoEnd - d.odoStart - d.km) > 0.05) {
    e.km = 'Die Kilometer stimmen nicht mit der Differenz der Kilometerstände überein.'
  }
  if (d.stops && (d.stops.length > 30 || d.stops.some((s) => !s.trim() || s.length > 120))) e.stops = 'Bitte höchstens 30 Stationen mit je bis zu 120 Zeichen angeben.'
  if (!d.personIds || d.personIds.length === 0) e.personIds = 'Bitte mindestens eine beteiligte Person auswählen.'
  else if (new Set(d.personIds).size !== d.personIds.length) e.personIds = 'Eine Person wurde doppelt ausgewählt.'
  if (d.fixedPriceCents != null) {
    const r = d.fixedPriceRecipientIds ?? []
    if (!Number.isInteger(d.fixedPriceCents) || d.fixedPriceCents <= 0) e.fixedPriceCents = 'Bitte einen Festpreis eingeben, z. B. 100,00.'
    else if (d.fixedPriceCents > 100_000_000) e.fixedPriceCents = 'Der Festpreis ist unplausibel hoch.'
    if (r.length === 0) e.fixedPriceRecipientIds = 'Bitte mindestens eine Person wählen, die Kilometer und Festpreis bekommt.'
    else if (new Set(r).size !== r.length) e.fixedPriceRecipientIds = 'Eine Person wurde doppelt ausgewählt.'
    else if (d.personIds?.some((id) => r.includes(id))) e.fixedPriceRecipientIds = 'Wer gefahren ist, kann den Festpreis nicht selbst bekommen.'
    if (registeredIds && d.personIds?.some((id) => registeredIds.has(id))) e.fixedPrice = 'Ein Festpreis ist nur möglich, wenn kein registriertes Mitglied gefahren ist.'
  } else if (d.fixedPriceRecipientIds?.length) {
    e.fixedPriceCents = 'Bitte einen Festpreis eingeben, z. B. 100,00.'
  }
  if (d.costSplitIds) {
    const ids = d.costSplitIds
    if (ids.length === 0) e.costSplitIds = 'Bitte mindestens eine Person wählen, auf die die Kosten aufgeteilt werden.'
    else if (new Set(ids).size !== ids.length) e.costSplitIds = 'Eine Person wurde doppelt ausgewählt.'
    else if (d.fixedPriceCents != null) e.costSplitIds = 'Bei einem Festpreis ist keine Aufteilung möglich.'
    else if (d.takeovers?.length) e.costSplitIds = 'Bitte entweder aufteilen oder Anteile übernehmen – nicht beides.'
  }
  if (d.takeovers?.length) {
    const list = d.takeovers
    const shareKm = d.km != null && d.personIds?.length ? d.km / d.personIds.length : 0
    if (d.fixedPriceCents != null) e.takeovers = 'Bei einem Festpreis ist keine Kostenübernahme möglich.'
    else if (list.some((x) => !x.personId || !x.fromPersonId)) e.takeovers = 'Bitte bei jeder Übernahme beide Personen wählen.'
    else if (list.some((x) => x.personId === x.fromPersonId)) e.takeovers = 'Niemand kann seinen eigenen Anteil übernehmen.'
    else if (list.some((x) => !d.personIds?.includes(x.fromPersonId))) e.takeovers = 'Übernommen werden kann nur der Anteil von jemandem, der mitgefahren ist.'
    else if (new Set(list.map((x) => `${x.fromPersonId}|${x.personId}`)).size !== list.length) e.takeovers = 'Eine Übernahme ist doppelt eingetragen.'
    else if (list.some((x) => x.km != null && (!Number.isFinite(x.km) || x.km <= 0))) e.takeovers = 'Bitte eine positive Kilometerzahl eingeben.'
    else {
      for (const from of new Set(list.map((x) => x.fromPersonId))) {
        const g = list.filter((x) => x.fromPersonId === from)
        if (g.length > 1 && g.some((x) => x.km == null)) e.takeovers = 'Wenn mehrere zu einem Anteil beitragen, bitte bei allen die Kilometer angeben.'
        else if (g.reduce((a, x) => a + (x.km ?? 0), 0) > shareKm + 1e-9) e.takeovers = `Zusammen mehr als der Anteil (${formatKm(shareKm)}) kann nicht übernommen werden.`
      }
    }
  }
  return e
}

export function validateExpense(d: Partial<ExpenseDraft>): FieldErrors {
  const e: FieldErrors = {}
  if (!d.title || !d.title.trim()) e.title = 'Bitte eine Bezeichnung angeben.'
  else if (d.title.length > 200) e.title = 'Die Bezeichnung ist zu lang (max. 200 Zeichen).'
  if (!d.categoryId) e.categoryId = 'Bitte eine Kategorie wählen.'
  if (d.amountCents == null || !Number.isInteger(d.amountCents)) e.amountCents = 'Bitte einen gültigen Betrag eingeben, z. B. 319,15.'
  else if (d.amountCents === 0) e.amountCents = 'Der Betrag darf nicht 0 € sein.'
  else if (Math.abs(d.amountCents) > 100_000_000) e.amountCents = 'Der Betrag ist unplausibel hoch.'
  if (!d.date || !isIsoDate(d.date)) e.date = 'Bitte ein gültiges Datum angeben.'
  if (d.spreadMonths != null && (!Number.isInteger(d.spreadMonths) || d.spreadMonths < 1 || d.spreadMonths > 120)) e.spreadMonths = 'Bitte eine Monatsanzahl zwischen 1 und 120 angeben.'
  if (d.allocation === 'direct' && (!d.directPersonIds || d.directPersonIds.length === 0)) {
    e.directPersonIds = 'Bitte mindestens eine Person wählen, auf die diese Kosten verteilt werden.'
  }
  else if (d.allocation === 'direct' && d.directPercents) {
    const error = percentError(d.directPersonIds!, d.directPercents)
    if (error) e.directPercents = error
  }
  checkRecurrence(d.recurrence, d.date, e)
  return e
}

function checkRecurrence(r: Recurrence | undefined, start: string | undefined, e: FieldErrors) {
  if (!r) return
  if (r.count != null && (!Number.isInteger(r.count) || r.count < 1 || r.count > 1200)) e.recurrenceCount = 'Anzahl muss zwischen 1 und 1200 liegen.'
  if (r.until != null) {
    if (!isIsoDate(r.until)) e.recurrenceUntil = 'Bitte ein gültiges Enddatum angeben.'
    else if (start && r.until < start) e.recurrenceUntil = 'Das Enddatum liegt vor der ersten Fälligkeit.'
  }
}

export function hasErrors(e: FieldErrors): boolean {
  return Object.keys(e).length > 0
}

export type PaymentDraft = Omit<Payment, 'id' | 'createdAt' | 'updatedAt' | 'updatedBy'>

export function validatePayment(d: Partial<PaymentDraft>): FieldErrors {
  const e: FieldErrors = {}
  if (!d.date || !isIsoDate(d.date)) e.date = 'Bitte ein gültiges Datum angeben.'
  if (!d.fromPersonId) e.fromPersonId = 'Bitte angeben, wer zahlt.'
  if (!d.toPersonId) e.toPersonId = 'Bitte angeben, wer das Geld erhält.'
  if (d.fromPersonId && d.fromPersonId === d.toPersonId) e.toPersonId = 'Zahler und Empfänger müssen verschiedene Personen sein.'
  if (d.amountCents == null || !Number.isInteger(d.amountCents) || d.amountCents <= 0) e.amountCents = 'Bitte einen positiven Betrag eingeben.'
  else if (d.amountCents > 100_000_000) e.amountCents = 'Der Betrag ist unplausibel hoch.'
  if (d.recurrence && d.kind !== 'advance') e.recurrence = 'Nur Vorauszahlungen können als Dauerauftrag wiederholt werden.'
  checkRecurrence(d.recurrence, d.date, e)
  return e
}

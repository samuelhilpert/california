import { isRoundTrip, shortPlace, tripDestinations, tripGoal, tripPlaces } from './domain/stats'
import type { Trip } from './domain/types'

/**
 * Strecke einer Fahrt für Listen: normale Fahrten „Würzburg → Bodensee“ (Stationen klein darunter),
 * Rundreisen mit den besuchten Orten als Titel und „Rundreise ab …“ darunter.
 */
export function tripRoute(t: Pick<Trip, 'from' | 'stops' | 'to'>): { title: string; sub?: string } | undefined {
  const places = tripDestinations(t)
  if (isRoundTrip(t)) {
    const start = `Rundreise ab ${t.from!.trim()}`
    return places.length ? { title: compact(places, ' · '), sub: start } : { title: start }
  }
  const stops = (t.stops ?? []).map((s) => s.trim()).filter(Boolean)
  const ends = [t.from, t.to].map((s) => s?.trim()).filter(Boolean)
  if (ends.length === 0) return stops.length ? { title: compact(stops, ' · ') } : undefined
  return { title: ends.join(' → '), ...(stops.length ? { sub: `über ${compact(stops, ', ')}` } : {}) }
}

/** Strecke in einer Zeile, z. B. „Würzburg → Bodensee · über Ulm“ oder „Garmisch · Innsbruck · Rundreise ab …“. */
export function routeLine(t: Pick<Trip, 'from' | 'stops' | 'to'>): string | undefined {
  const r = tripRoute(t)
  return r && [r.title, r.sub].filter(Boolean).join(' · ')
}

/** Ganze Strecke mit allen Orten in voller Länge – für Tooltips und Excel. */
export function fullRoute(t: Pick<Trip, 'from' | 'stops' | 'to'>): string {
  return tripPlaces(t).join(' → ')
}

/** Höchstens drei Orte in Kurzform, danach „+n“ – die ganze Strecke steht im Tooltip, in den Details und auf der Karte. */
function compact(places: string[], sep: string): string {
  const short = places.slice(0, 3).map(shortPlace).join(sep)
  return places.length > 3 ? `${short} +${places.length - 3}` : short
}

/** Zusatz für „Längste Fahrt: 900 km …“ – „ nach Gardasee“, „ nach Garmisch · Innsbruck“ oder „ (Rundreise ab …)“. */
export function goalSuffix(t: Pick<Trip, 'from' | 'stops' | 'to'>): string {
  const goal = tripGoal(t)
  if (!goal) return ''
  return isRoundTrip(t) && tripDestinations(t).length === 0 ? ` (${goal})` : ` nach ${goal}`
}

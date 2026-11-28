import { describe, expect, it } from 'vitest'
import { fullRoute, goalSuffix, routeLine, tripRoute } from './tripRoute'
import { isRoundTrip, shortPlace, tripDestinations, tripGoal } from './domain/stats'
import { calendarEvents } from './domain/calendar'
import type { Trip } from './domain/types'

const home = 'Tauberbischofsheim'
const round = { from: home, to: ' tauberbischofsheim ', stops: ['Garmisch', 'Zugspitze', 'Innsbruck'] }

describe('Rundreisen', () => {
  it('erkennt gleiche Start- und Zielorte (ohne Groß-/Kleinschreibung)', () => {
    expect(isRoundTrip(round)).toBe(true)
    expect(isRoundTrip({ from: home, to: 'Garmisch' })).toBe(false)
    expect(isRoundTrip({ from: '', to: '' })).toBe(false)
  })

  it('zeigt die besuchten Orte statt „Tauber → Tauber“', () => {
    expect(tripRoute(round)).toEqual({ title: 'Garmisch · Zugspitze · Innsbruck', sub: `Rundreise ab ${home}` })
    expect(tripRoute({ from: home, to: home })).toEqual({ title: `Rundreise ab ${home}` })
    expect(tripRoute({ ...round, stops: ['A', 'B', 'C', 'D', 'E'] })?.title).toBe('A · B · C +2')
    expect(tripRoute({ ...round, stops: ['Garmisch-Partenkirchen', 'Freiburg im Breisgau'] })?.title).toBe('Garmisch · Freiburg')
    expect(fullRoute({ ...round, stops: ['Garmisch-Partenkirchen'] })).toBe(`${home} → Garmisch-Partenkirchen → tauberbischofsheim`)
  })

  it('normale Fahrten bleiben „Start → Ziel“, Stationen darunter', () => {
    expect(tripRoute({ from: 'Würzburg', to: 'Bodensee', stops: ['Ulm', 'Lindau'] })).toEqual({ title: 'Würzburg → Bodensee', sub: 'über Ulm, Lindau' })
    expect(tripRoute({ to: 'Gardasee' })).toEqual({ title: 'Gardasee' })
    expect(tripRoute({ stops: ['Ulm'] })).toEqual({ title: 'Ulm' })
    expect(tripRoute({})).toBeUndefined()
    expect(routeLine({ from: 'Würzburg', to: 'Bodensee', stops: ['Ulm'] })).toBe('Würzburg → Bodensee · über Ulm')
    expect(routeLine(round)).toBe(`Garmisch · Zugspitze · Innsbruck · Rundreise ab ${home}`)
  })

  it('Ziele: ohne Startort, bei Rundreisen ohne Heimatort, jeder Ort einmal', () => {
    expect(tripDestinations(round)).toEqual(['Garmisch', 'Zugspitze', 'Innsbruck'])
    expect(tripDestinations({ from: 'A', to: 'Bodensee', stops: ['Ulm', 'bodensee'] })).toEqual(['Ulm', 'bodensee'])
    expect(tripGoal(round)).toBe('Garmisch · Zugspitze +1')
    expect(tripGoal({ from: home, to: home })).toBe(`Rundreise ab ${home}`)
    expect(goalSuffix({ from: 'A', to: 'Gardasee' })).toBe(' nach Gardasee')
    expect(goalSuffix({ from: home, to: home })).toBe(` (Rundreise ab ${home})`)
    expect(goalSuffix({})).toBe('')
  })

  it('kürzt lange Ortsnamen sinnvoll', () => {
    expect(shortPlace('Garmisch-Partenkirchen')).toBe('Garmisch')
    expect(shortPlace('Frankfurt am Main')).toBe('Frankfurt')
    expect(shortPlace('Sankt Anton am Arlberg')).toBe('Sankt Anton')
    expect(shortPlace('Bad Reichenhall')).toBe('Bad Reichenhall')
    expect(shortPlace('Tauberbischofsheim')).toBe('Tauberbischofsheim')
    expect(shortPlace('Innsbruck')).toBe('Innsbruck')
  })

  it('Kalender zeigt das Ziel der Rundreise', () => {
    const t: Trip = { id: 'r', startDate: '2027-03-01', endDate: '2027-03-04', km: 900, personIds: ['a'], createdAt: '', updatedAt: '', ...round }
    expect(calendarEvents([t], [])[0].label).toBe('Garmisch · Zugspitze +1')
  })
})

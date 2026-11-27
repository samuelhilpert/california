import { formatDate, formatEuro, formatKm } from './format'

/** Fahrt und Umfang einer Kostenübernahme, z. B. „Fahrt 12.05.2026 · Gardasee · 250 km“. */
export function takeoverDetail(o: { date: string; to?: string; km: number; whole: boolean }): string {
  return [`Fahrt ${formatDate(o.date)}`, o.to, o.whole ? `ganzer Anteil (${formatKm(o.km)})` : formatKm(o.km)].filter(Boolean).join(' · ')
}

/** Kurzfassung für Fahrtenlisten, z. B. „Konrad übernimmt 250 km von Samuel“. */
export function takeoverSummary(o: { payer: string; from: string; km?: number }): string {
  return `${o.payer} übernimmt ${o.km != null ? `${formatKm(o.km)} von ${o.from}` : `den Anteil von ${o.from}`}`
}

/** Aufgeteilte Fahrt, z. B. „Fahrt 12.11.2026 · Werkstatt · 150,00 € ÷ 3 = 50,00 € statt 75,00 € nach km“. */
export function splitDetail(o: { date: string; to?: string; tripCostCents: number; splitBy: number; shareCents: number; ownCents: number }): string {
  const calc = `${formatEuro(o.tripCostCents)} ÷ ${o.splitBy} = ${formatEuro(o.shareCents)}`
  const own = o.shareCents === 0 ? 'nicht in der Aufteilung' : o.ownCents === 0 ? 'nicht mitgefahren' : `statt ${formatEuro(o.ownCents)} nach km`
  return [`Fahrt ${formatDate(o.date)}`, o.to, `${calc} ${o.shareCents === 0 ? `· ${own}` : own}`].filter(Boolean).join(' · ')
}

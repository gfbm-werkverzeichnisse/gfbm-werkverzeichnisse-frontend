// Datumseingabe wie im MeLODy-Editor: ein einzelnes Datum oder ein Zeitraum (und, wo MeLODy
// es kennt, die Sicherheit als eigenes Feld). Den Text, etwa "12. März 1560", bildet der
// Baukasten selbst aus dem Datum; eingegeben wird er nicht. Zwei Speicherformen:
//
// melody: ein Datum wie in MeLODy (Entstehung, Geburt, Tod, Datierung einer Handschrift).
//   Text in description, dazu genau eine maschinenlesbare Form:
//   - einzelnes Datum: date (Tag) oder year (Jahr), melod:ExactDate. Ein Monat ist dort
//     nicht vorgesehen und wird zur Spanne vom Ersten bis zum Monatsende.
//   - Datumsspanne "Nicht vor/Nicht nach": notBefore, optional notAfter, melod:Date
//     ("irgendwann dazwischen").
//   - Datumsspanne "Startdatum/Enddatum": startDate, optional endDate, melod:Date
//     ("die ganze Zeit ueber", etwa eine Entstehung ueber mehrere Jahre).
//   Die Regeln des MeLODy-Editors verlangen fuer eine Spanne immer den Anfang; er ist
//   deshalb Pflicht, das Ende nicht.
// publication: die Erscheinungsangaben eines Drucks (schema:PublicationEvent). Text in
//   label, dazu startDate und endDate; eine Sicherheit kennt MeLODy dort nicht.
//
// Die Auswahl steht nirgends; sie wird beim Oeffnen aus den maschinenlesbaren Werten
// zurueckgelesen. Ein vorhandener Text bleibt dabei stehen, bis jemand das Datum aendert.
// Was sich nicht genau so wieder erzeugen laesst, gilt als "Eigene Angabe", und es aendert
// sich nichts.
//
// Ein Datum ist ein Jahr, ein Monat oder ein Tag: eingegeben als 1560, 3.1560 oder
// 12.3.1560.

// range: Nicht vor/Nicht nach, duration: Startdatum/Enddatum (nur MeLODy-Form; bei
// Erscheinungsangaben ist range schon Startdatum/Enddatum).
export type DatingMode = '' | 'single' | 'range' | 'duration' | 'free'
export type DateScheme = 'publication' | 'melody'

// Die Bezeichnungen des MeLODy-Editors. Dort steht die Datumsspanne als eine Auswahl, in
// der man eine der beiden Formen ausfuellt.
export const DATING_MODES: Record<DateScheme, { value: DatingMode; label: string }[]> = {
  melody: [
    { value: 'single', label: 'Exaktes Datum' },
    { value: 'range', label: 'Datumsspanne: Nicht vor/Nicht nach' },
    { value: 'duration', label: 'Datumsspanne: Startdatum/Enddatum' },
  ],
  publication: [
    { value: 'single', label: 'Exaktes Datum' },
    { value: 'range', label: 'Datumsspanne' },
  ],
}

// Die Beschriftung von Anfang und Ende je Form
export function boundLabels(mode: DatingMode, scheme: DateScheme): [string, string] {
  return scheme === 'melody' && mode === 'range' ? ['Nicht vor', 'Nicht nach'] : ['Startdatum', 'Enddatum']
}
export const FREE_MODE = { value: 'free' as DatingMode, label: 'Eigene Angabe' }

// Die Felder, die die Eingabe je Speicherform schreibt. Alles andere (Ort, Verlag,
// Sicherheit) bleibt davon unberuehrt.
export const DATE_KEYS: Record<DateScheme, string[]> = {
  publication: ['label', 'startDate', 'endDate'],
  melody: ['description', 'date', 'year', 'notBefore', 'notAfter', 'startDate', 'endDate'],
}
export const TEXT_KEY: Record<DateScheme, string> = { publication: 'label', melody: 'description' }

export interface Dating {
  mode: DatingMode
  // Wie eingegeben, etwa 12.3.1560
  from: string
  to: string
  // Der gespeicherte Text; nur bei "Eigene Angabe" von Belang, sonst wird er gebildet.
  text: string
}

export type DatingValues = Record<string, string | undefined>

export const EMPTY_DATING: Dating = { mode: '', from: '', to: '', text: '' }

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

// Ein Jahr, ein Monat oder ein Tag
interface Point {
  year: number
  month?: number
  day?: number
}

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

function point(year: number, month?: number, day?: number): Point | null {
  if (year < 100 || year > 9999) {
    return null
  }
  if (month !== undefined && (month < 1 || month > 12)) {
    return null
  }
  if (day !== undefined && (month === undefined || day < 1 || day > daysIn(year, month))) {
    return null
  }
  return { year, month, day }
}

// Eingabe: 1560, 3.1560, 12.3.1560 (fuehrende Nullen erlaubt)
export function parsePoint(text: string): Point | null {
  const match = text.trim().match(/^(?:(?:(\d{1,2})\.)?(\d{1,2})\.)?(\d{3,4})$/)
  return match ? point(Number(match[3]), match[2] ? Number(match[2]) : undefined, match[1] ? Number(match[1]) : undefined) : null
}

const inputOf = (p: Point) => [p.day, p.month, p.year].filter((part) => part !== undefined).join('.')
const labelOf = (p: Point) => [p.day !== undefined ? `${p.day}.` : '', p.month !== undefined ? MONTHS[p.month - 1] : '', String(p.year)].filter(Boolean).join(' ')

const iso = (date: Date) => date.toISOString().slice(0, 10)
const startOf = (p: Point) => new Date(Date.UTC(p.year, (p.month ?? 1) - 1, p.day ?? 1))
const endOf = (p: Point) => new Date(Date.UTC(p.year, (p.month ?? 12) - 1, p.day ?? daysIn(p.year, p.month ?? 12)))

function isoParts(text: string | undefined): [number, number, number] | null {
  const match = text?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

// Ein Anfangsdatum zurueck als Eingabe: der 1.1. steht fuer ein Jahr, ein Monatserster
// fuer einen Monat.
function pointOfStart(text: string | undefined): Point | null {
  const parts = isoParts(text)
  if (!parts) {
    return null
  }
  const [year, month, day] = parts
  return month === 1 && day === 1 ? point(year) : day === 1 ? point(year, month) : point(year, month, day)
}

// Ein Enddatum zurueck: der 31.12. steht fuer ein Jahr, ein Monatsletzter fuer einen Monat.
function pointOfEnd(text: string | undefined): Point | null {
  const parts = isoParts(text)
  if (!parts) {
    return null
  }
  const [year, month, day] = parts
  return month === 12 && day === 31 ? point(year) : day === daysIn(year, month) ? point(year, month) : point(year, month, day)
}

// Der Text zu einer Eingabe, etwa "12. März 1560" oder "1560–1565".
export function proposedText(dating: Dating): string {
  const from = parsePoint(dating.from)
  const to = parsePoint(dating.to)
  if (!from) {
    return ''
  }
  if (dating.mode === 'single') {
    return labelOf(from)
  }
  if (dating.mode === 'range' || dating.mode === 'duration') {
    if (!to) {
      return `${dating.mode === 'duration' ? 'ab' : 'nicht vor'} ${labelOf(from)}`
    }
    // Reine Jahre wie 1560–1565 ohne Leerzeichen, sonst mit.
    return `${labelOf(from)}${from.month === undefined && to.month === undefined ? '–' : ' – '}${labelOf(to)}`
  }
  return ''
}

// Ein einzelner Zeitpunkt in MeLODy-Form: Tag oder Jahr, ein Monat als Spanne.
function melodyPoint(p: Point): DatingValues {
  if (p.day !== undefined) {
    return { date: iso(startOf(p)) }
  }
  if (p.month !== undefined) {
    return { notBefore: iso(startOf(p)), notAfter: iso(endOf(p)) }
  }
  return { year: String(p.year).padStart(4, '0') }
}

// Die gespeicherten Werte zu einer Eingabe, mit jedem Feld aus DATE_KEYS (undefined:
// entfernen). undefined insgesamt: noch unvollstaendig oder ungueltig, nichts schreiben.
export function datingValues(dating: Dating, scheme: DateScheme): DatingValues | undefined {
  const cleared: DatingValues = Object.fromEntries(DATE_KEYS[scheme].map((key) => [key, undefined]))
  if (dating.mode === '') {
    return cleared
  }
  if (dating.mode === 'free') {
    return undefined
  }
  const spanning = dating.mode === 'range' || dating.mode === 'duration'
  if (dating.mode === 'duration' && scheme !== 'melody') {
    return undefined
  }
  const from = parsePoint(dating.from)
  const to = spanning && dating.to.trim() !== '' ? parsePoint(dating.to) : null
  if (!from || (spanning && dating.to.trim() !== '' && (!to || endOf(to) < startOf(from)))) {
    return undefined
  }
  const text = proposedText(dating) || undefined
  let machine: DatingValues
  if (scheme === 'melody') {
    machine =
      dating.mode === 'single'
        ? melodyPoint(from)
        : dating.mode === 'duration'
          ? { startDate: iso(startOf(from)), endDate: to ? iso(endOf(to)) : undefined }
          : { notBefore: iso(startOf(from)), notAfter: to ? iso(endOf(to)) : undefined }
  } else {
    machine = dating.mode === 'single' ? { startDate: iso(startOf(from)), endDate: iso(endOf(from)) } : { startDate: iso(startOf(from)), endDate: to ? iso(endOf(to)) : undefined }
  }
  return { ...cleared, [TEXT_KEY[scheme]]: text, ...machine }
}

// Vergleicht nur die maschinenlesbaren Werte: Ein frueher eingegebener Text wie "ca. 1558"
// macht ein Datum nicht zur eigenen Angabe.
const same = (a: DatingValues, b: DatingValues, scheme: DateScheme) => DATE_KEYS[scheme].every((key) => key === TEXT_KEY[scheme] || (a[key] ?? '') === (b[key] ?? ''))

// Die Eingabe zu gespeicherten Werten, nur aus den maschinenlesbaren gelesen.
function candidateOf(values: DatingValues, scheme: DateScheme): Dating | null {
  const text = values[TEXT_KEY[scheme]] ?? ''
  const single = (p: Point | null): Dating | null => (p ? { mode: 'single', from: inputOf(p), to: '', text } : null)
  const range = (low: string | undefined, high: string | undefined, mode: DatingMode = 'range'): Dating | null => {
    const from = pointOfStart(low)
    const to = high ? pointOfEnd(high) : null
    if (!from || (high && !to)) {
      return null
    }
    if (mode === 'duration') {
      return { mode, from: inputOf(from), to: to ? inputOf(to) : '', text }
    }
    // Genau ein Monat oder ein Tag ist ein einzelnes Datum.
    if (to && from.day === undefined && from.month !== undefined && iso(endOf(from)) === high) {
      return single(from)
    }
    if (low === high) {
      const parts = isoParts(low)
      return parts ? single(point(...parts)) : null
    }
    return { mode: 'range', from: inputOf(from), to: to ? inputOf(to) : '', text }
  }
  if (scheme === 'melody') {
    if (values.date) {
      const parts = isoParts(values.date)
      return parts ? single(point(...parts)) : null
    }
    if (values.year) {
      return /^\d{4}$/.test(values.year) ? single(point(Number(values.year))) : null
    }
    return values.notBefore ? range(values.notBefore, values.notAfter) : values.startDate ? range(values.startDate, values.endDate, 'duration') : null
  }
  if (!values.startDate) {
    return null
  }
  // Genau ein Jahr ist ein einzelnes Datum.
  const year = pointOfStart(values.startDate)
  if (year && year.month === undefined && values.endDate === iso(endOf(year))) {
    return single(year)
  }
  return range(values.startDate, values.endDate)
}

// Liest die Eingabe aus gespeicherten Werten. Nur was sich genau so wieder erzeugen laesst,
// wird erkannt, damit Oeffnen und Speichern nichts veraendert.
export function readDating(values: DatingValues, scheme: DateScheme): Dating {
  if (DATE_KEYS[scheme].every((key) => !values[key])) {
    return EMPTY_DATING
  }
  const candidate = candidateOf(values, scheme)
  const built = candidate && datingValues(candidate, scheme)
  return candidate && built && same(built, values, scheme) ? candidate : { ...EMPTY_DATING, mode: 'free', text: values[TEXT_KEY[scheme]] ?? '' }
}

// Prueft ein Datum in MeLODy-Form; leer heisst in Ordnung.
export function melodyDateProblem(values: DatingValues): string | undefined {
  const forms = ['date', 'year', 'notBefore', 'startDate'].filter((key) => values[key])
  if (forms.length === 0) {
    return values.notAfter ? '„Nicht nach“ braucht in MeLODy auch „Nicht vor“.' : values.endDate ? '„Enddatum“ braucht ein „Startdatum“.' : 'Kein maschinenlesbares Datum: MeLODy verlangt ein exaktes Datum oder eine Datumsspanne.'
  }
  if (forms.length > 1 || (values.notAfter && !values.notBefore) || (values.endDate && !values.startDate)) {
    return 'Mehrere Datumsformen zugleich: Datum, Jahr, „Nicht vor/nach“ und „Startdatum/Enddatum“ schließen einander aus.'
  }
  if (values.year && !/^\d{4}$/.test(values.year)) {
    return `Jahr „${values.year}“ braucht vier Ziffern.`
  }
  const [low, high] = values.notBefore ? [values.notBefore, values.notAfter] : [values.startDate, values.endDate]
  if (low && high && high < low) {
    return 'Die Datumsspanne endet vor ihrem Beginn.'
  }
  return undefined
}

// Was die Website zeigt, einstellbar in der Verwaltung unter "Darstellung" und gespeichert in
// baukasten.json unter display. Ausgeschaltet steht dort false; was fehlt, ist an. Gezeigt
// wird ausserdem nur, was die Einrichtung vorsieht (requires) und was in den Daten vorkommt.
// Die Website (siteFields.ts) und die Verwaltung lesen beide diese Liste.

export interface DisplayOption {
  key: string
  label: string
  // Einrichtung: "works.genres" ist ein Feld, "manifestations" ein Baustein. Eins genuegt.
  requires?: string[]
}

export interface DisplayGroup {
  id: 'columns' | 'filters' | 'work'
  title: string
  // Was immer da ist und sich nicht abschalten laesst
  fixed: string
  options: DisplayOption[]
}

const TEXT_AUTHORS = ['works.contributors', 'expressions.contributors']
const TEXT_SOURCES = ['works.textSources', 'expressions.textSources']
const CITATIONS = ['works.citations', 'expressions.citations']
const VOICES = ['expressions.instrumentation', 'manifestations.contents.voices']

export const DISPLAY_GROUPS: DisplayGroup[] = [
  {
    id: 'columns',
    title: 'Spalten der Werkliste',
    fixed: 'Nummer und Werktitel stehen immer da.',
    options: [
      { key: 'columns.genres', label: 'Gattung', requires: ['works.genres'] },
      { key: 'columns.instrumentation', label: 'Besetzung', requires: ['expressions.instrumentation'] },
      { key: 'columns.dateCreated', label: 'Entstehung', requires: ['expressions.dateCreated'] },
      { key: 'columns.voiceCounts', label: 'Stimmen', requires: VOICES },
      { key: 'columns.prints', label: 'Drucke', requires: ['manifestations'] },
      { key: 'columns.textAuthorOrSource', label: 'Textdichter / Textprovenienz', requires: [...TEXT_AUTHORS, ...TEXT_SOURCES] },
      { key: 'columns.editions', label: 'Ausgaben', requires: CITATIONS },
      { key: 'columns.languages', label: 'Sprache', requires: ['expressions.languages'] },
      { key: 'columns.siglaText', label: 'Handschriften', requires: ['manifestations'] },
    ],
  },
  {
    id: 'filters',
    title: 'Filter der Werkliste',
    fixed: 'Die Suche und die Filter nach Nummer und Titel stehen immer da.',
    options: [
      { key: 'filters.textAuthors', label: 'Textdichter', requires: TEXT_AUTHORS },
      { key: 'filters.textSources', label: 'Textprovenienz', requires: TEXT_SOURCES },
      { key: 'filters.voiceCounts', label: 'Stimmen', requires: VOICES },
      { key: 'filters.sources', label: 'Quellen und Jahr der Quelle', requires: ['manifestations'] },
      { key: 'filters.editions', label: 'Ausgabe', requires: CITATIONS },
      { key: 'filters.languages', label: 'Sprache', requires: ['expressions.languages'] },
    ],
  },
  {
    id: 'work',
    title: 'Werkseite',
    fixed: 'Nummer und Titel stehen immer da.',
    options: [
      { key: 'work.variantTitles', label: 'Weitere Titel' },
      { key: 'work.genres', label: 'Gattung', requires: ['works.genres'] },
      { key: 'work.instrumentation', label: 'Besetzung', requires: ['expressions.instrumentation'] },
      { key: 'work.languages', label: 'Sprache', requires: ['expressions.languages'] },
      { key: 'work.voiceCounts', label: 'Stimmen', requires: VOICES },
      { key: 'work.earliestPrint', label: 'Frühester Druck', requires: ['manifestations'] },
      { key: 'work.key', label: 'Tonart', requires: ['expressions.key'] },
      { key: 'work.meter', label: 'Metrum', requires: ['expressions.meter'] },
      { key: 'work.tempo', label: 'Tempo', requires: ['expressions.tempo'] },
      { key: 'work.duration', label: 'Dauer', requires: ['expressions.duration'] },
      { key: 'work.incipit', label: 'Incipit', requires: ['expressions.incipit'] },
      { key: 'work.dateCreated', label: 'Entstehung', requires: ['expressions.dateCreated'] },
      { key: 'work.placeCreated', label: 'Entstehungsort', requires: ['expressions.placeCreated'] },
      { key: 'work.textAuthorOrSource', label: 'Textdichter / Textprovenienz', requires: [...TEXT_AUTHORS, ...TEXT_SOURCES] },
      { key: 'work.editions', label: 'Ausgaben', requires: CITATIONS },
      { key: 'work.notes', label: 'Anmerkungen', requires: ['works.notes'] },
      { key: 'work.parts', label: 'Teile des Werks', requires: ['works.partOfWork'] },
      { key: 'work.prints', label: 'Drucke', requires: ['manifestations'] },
      { key: 'work.manuscripts', label: 'Handschriften', requires: ['manifestations'] },
      { key: 'work.versions', label: 'Fassungen' },
    ],
  },
]

export const DISPLAY_OPTIONS = new Map(DISPLAY_GROUPS.flatMap((group) => group.options.map((option) => [option.key, option])))

// Was die Einrichtung vorsieht, so weit es fuer die Anzeige zaehlt
export interface SetupView {
  entities?: Partial<Record<string, boolean>>
  fields?: Record<string, boolean>
  display?: Record<string, boolean>
}

// Sieht die Einrichtung eines davon vor? Ohne Einrichtung (Beispieldaten) gilt alles.
export function configuredIn(setup: SetupView | null, keys: string[]): boolean {
  if (!setup?.fields || keys.length === 0) {
    return true
  }
  return keys.some((key) => (key.includes('.') ? Boolean(setup.fields![key]) : setup.entities?.[key] !== false))
}

// In der Darstellung eingeschaltet und von der Einrichtung vorgesehen
export function displayedIn(setup: SetupView | null, key: string): boolean {
  return setup?.display?.[key] !== false && configuredIn(setup, DISPLAY_OPTIONS.get(key)?.requires ?? [])
}

// Batch-Import aus einer Tabelle: welche Spalten die Vorlage hat und wie aus ihren Zeilen
// Datensaetze werden. Reine Funktionen ohne Excel; die Datei selbst liest und schreibt excel.ts.
//
// Jedes Blatt steht fuer einen Datentyp, jede Zeile fuer einen neuen Datensatz. Felder mit
// mehreren Eintraegen (Beteiligte, enthaltene Stuecke ...) bekommen weitere Eintraege in den
// Zeilen darunter, in denen dann nur deren Spalten gefuellt sind. Einfache Listen werden mit
// Semikolon getrennt.

import {
  assignWorkIds,
  displayName,
  incompleteRows,
  isManuscript,
  ISO_DATE,
  itemsOfSource,
  LINK,
  normalizeLink,
  missingRequired,
  newRecordId,
  recordFromName,
  withSourceItem,
  type Draft,
  type PlainEntity,
  type Values,
  type WorkDraft,
} from './generate.ts'
import { COMMON_LANGUAGES, NO_LANGUAGE_LABEL, parseLanguage } from './languages.ts'
import { DATE_KEYS, DATING_MODES, datingValues, type DateScheme } from './imprint.ts'
import { ENTITIES, entityOf, isEntityActive, isFieldActive, isPartUsable, isSubfieldActive, type Config, type EntityKey, type FieldDef, type Input, type Part } from './model.ts'

export type Cell = string | number | Date | null

export interface SheetInput {
  name: string
  // Die erste Zeile traegt die Spaltennamen. number: Zeilennummer in der Datei
  rows: { number: number; cells: Cell[] }[]
}

// none: ein Wert je Datensatz. list: mehrere, mit Semikolon getrennt. row: ein Eintrag je
// Zeile, weitere in den Zeilen darunter.
export type Multi = 'none' | 'list' | 'row'

type Slot =
  // Ein einfaches Feld oder ein Teil eines zusammengesetzten Felds wie dem Entstehungsdatum
  | { kind: 'value'; field: FieldDef; part?: Part }
  // Ein Teil eines Felds mit Zeilen, etwa die Person unter den Beteiligten
  | { kind: 'row'; field: FieldDef; part: Part }
  | { kind: 'title'; field: FieldDef; role: 'main' | 'language' | 'more' }
  // Ein Datum wie im Formular: Datum, bei einem Zeitraum Bis, und der Text
  | { kind: 'dating'; field: FieldDef; role: 'date' | 'to' | 'form' }

export interface Column {
  header: string
  help: string
  required: boolean
  multi: Multi
  // Auswahl in der Vorlage. strict: nur diese Werte sind erlaubt.
  options?: string[]
  strict: boolean
  format: 'text' | 'date' | 'number'
  // Bei Werken: gehoert die Spalte zum Werk oder zu seiner ersten Fassung?
  scope: 'record' | 'expression'
  slot: Slot
}

export interface SheetDef {
  entity: EntityKey
  name: string
  blurb: string
  columns: Column[]
}

const EXPRESSION_PREFIX = 'Fassung: '

const LIST_KINDS = new Set<Input['kind']>(['strings', 'terms', 'links', 'refs'])

function hintOf(input: Input, multi: Multi): string {
  const hints: string[] = []
  switch (input.kind) {
    case 'date':
      hints.push('Datum als JJJJ-MM-TT, etwa 1585-03-01.')
      break
    case 'link':
    case 'links':
      hints.push('Link, etwa https://www.rism.info oder www.rism.info.')
      break
    case 'number':
      hints.push('Ganze Zahl ab 1.')
      break
    case 'select':
    case 'terms':
      hints.push(`Auswahl: ${input.options.map((option) => option.label).join(', ')}.`)
      break
    case 'ref':
    case 'refs': {
      const target = entityOf(input.to)
      hints.push(
        `Verweis auf ${target.plural}: Name, Nummer oder ID.${input.create ? ' Was es noch nicht gibt, wird angelegt.' : ' Muss es schon geben oder in dieser Datei stehen.'}`,
      )
      break
    }
    case 'piece':
      hints.push('Das Werk über Verzeichnisnummer, Titel oder ID.')
      break
    default:
      break
  }
  if (multi === 'list') {
    hints.push('Mehrere mit Semikolon trennen.')
  } else if (multi === 'row') {
    hints.push('Weitere Einträge in die Zeilen darunter, die übrigen Spalten dort leer lassen.')
  }
  return hints.join(' ')
}

function column(header: string, help: string, input: Input, multi: Multi, required: boolean, scope: Column['scope'], slot: Slot): Column {
  const options =
    input.kind === 'select' || input.kind === 'terms' ? input.options.map((option) => option.label) : input.kind === 'text' && input.suggest ? input.suggest : undefined
  return {
    header,
    help: [help, hintOf(input, multi)].filter(Boolean).join(' '),
    required,
    multi,
    options,
    // Bei Listen stehen mehrere Werte in einer Zelle, das wuerde die Auswahl ablehnen.
    strict: input.kind === 'select',
    format: input.kind === 'date' ? 'date' : input.kind === 'number' ? 'number' : 'text',
    scope,
    slot,
  }
}

function columnsOf(config: Config, key: EntityKey, scope: Column['scope'], prefix: string): Column[] {
  const columns: Column[] = []
  for (const field of entityOf(key).fields) {
    const input = field.input
    if (!isFieldActive(config, key, field) || input.kind === 'auto') {
      continue
    }
    const name = prefix + field.label
    const required = Boolean(field.required && !field.derived)
    if (input.kind === 'titles') {
      const text: Input = { kind: 'text' }
      columns.push(column(name, input.typed ? 'Der Haupttitel.' : field.help, text, 'none', required, scope, { kind: 'title', field, role: 'main' }))
      columns.push({
        ...column(
          `${name}: Sprache`,
          'Sprache der Titel als Kürzel oder Name, etwa la oder Latein. Möglich sind alle Sprachen, die MeLODy kennt, nicht nur die in der Auswahl. Leer oder „keine Angabe“, wenn keine; MeLODy verlangt aber bei Werk und Fassung eine Sprache.',
          text,
          'none',
          false,
          scope,
          { kind: 'title', field, role: 'language' },
        ),
        options: [NO_LANGUAGE_LABEL, ...COMMON_LANGUAGES],
        strict: false,
      })
      if (input.max === undefined || input.max > 1) {
        const more = input.typed ? `${prefix}Titelvarianten` : `${name}: weitere`
        columns.push(column(more, 'Weitere Titel in derselben Sprache.', text, 'row', false, scope, { kind: 'title', field, role: 'more' }))
      }
    } else if (input.kind === 'object' && input.editor) {
      // Ein Datum wie im Formular statt der gespeicherten Einzelfelder (Tag, Jahr, Nicht vor ...)
      const text: Input = { kind: 'text' }
      columns.push(column(`${name}: Datum`, `${field.help} Ein exaktes Datum oder der Beginn einer Datumsspanne: 1560, 3.1560 oder 12.3.1560.`, text, 'none', false, scope, { kind: 'dating', field, role: 'date' }))
      columns.push(column(`${name}: Bis`, 'Nur bei einer Datumsspanne ihr Ende, wie Datum. „offen“, wenn nur der Beginn bekannt ist.', text, 'none', false, scope, { kind: 'dating', field, role: 'to' }))
      if (input.editor !== 'imprint') {
        columns.push({
          ...column(
            `${name}: Form`,
            'Wie im MeLODy-Editor. Leer: mit „Bis“ eine Datumsspanne Nicht vor/Nicht nach (irgendwann dazwischen), sonst ein exaktes Datum. „Datumsspanne: Startdatum/Enddatum“ heißt: die ganze Zeit über, etwa eine Entstehung über mehrere Jahre.',
            text,
            'none',
            false,
            scope,
            { kind: 'dating', field, role: 'form' },
          ),
          options: DATING_MODES.melody.map((mode) => mode.label),
          strict: true,
        })
      }
      const keys = DATE_KEYS[input.editor === 'imprint' ? 'publication' : 'melody']
      for (const part of input.parts.filter((candidate) => !keys.includes(candidate.key) && isPartUsable(config, candidate) && isSubfieldActive(config, key, field, candidate))) {
        columns.push(column(`${name}: ${part.label}`, [field.help, part.help].filter(Boolean).join(' '), part.input, 'none', false, scope, { kind: 'value', field, part }))
      }
    } else if (input.kind === 'object' || input.kind === 'rows') {
      const parts = input.parts.filter((part) => isPartUsable(config, part) && isSubfieldActive(config, key, field, part))
      const multi: Multi = input.kind === 'rows' ? 'row' : 'none'
      for (const part of parts) {
        const header = parts.length === 1 ? name : `${name}: ${part.label}`
        const help = parts.length === 1 ? field.help : [field.help, part.help].filter(Boolean).join(' ')
        const slot: Slot = input.kind === 'rows' ? { kind: 'row', field, part } : { kind: 'value', field, part }
        columns.push(column(header, help, part.input, multi, false, scope, slot))
      }
    } else {
      columns.push(column(name, field.help, input, LIST_KINDS.has(input.kind) ? 'list' : 'none', required, scope, { kind: 'value', field }))
    }
  }
  return columns
}

// Die Blaetter der Vorlage, passend zur Einrichtung. Fassungen stehen beim Werk: Jedes Werk
// bekommt beim Import genau eine.
export function templateSheets(config: Config): SheetDef[] {
  return ENTITIES.filter((entity) => entity.key !== 'expressions' && isEntityActive(config, entity.key)).map((entity) => ({
    entity: entity.key,
    name: entity.plural,
    blurb: entity.blurb,
    columns:
      entity.key === 'works'
        ? [...columnsOf(config, 'works', 'record', ''), ...columnsOf(config, 'expressions', 'expression', EXPRESSION_PREFIX)]
        : columnsOf(config, entity.key, 'record', ''),
  }))
}

// ---------------------------------------------------------------------------------------
// Einlesen

export interface Issue {
  sheet: string
  row?: number
  column?: string
  text: string
}

export interface AddedGroup {
  entity: EntityKey
  label: string
  count: number
  names: string[]
  // Davon nebenbei angelegt: weil ein Verweis auf sie zeigte, oder als Exemplar einer Handschrift
  created: number
}

export interface ImportResult {
  draft: Draft
  errors: Issue[]
  notes: string[]
  added: AddedGroup[]
  total: number
}

interface TitleState {
  main?: string
  language?: string
  more: string[]
}

interface Pending {
  entity: EntityKey
  sheet: string
  row: number
  values: Values
  expression: Values
  titles: Map<string, TitleState>
  // Datumsspalten je Feld, erst nach der Zeile ausgewertet
  datings: Map<string, { field: FieldDef; scope: Column['scope']; date: string; to: string; form: string; where: Issue }>
  id: string
  // Eine Fassung bekommt ihre ID mit dem Werk.
  work?: WorkDraft
  skipped: boolean
  // Die ID des vorhandenen Datensatzes, wenn es ihn schon gibt
  existing?: string
}

interface PendingRef {
  owner: Pending
  text: string
  to: EntityKey
  create: boolean
  piece: boolean
  where: Issue
  set: (id: string) => void
}

const normalize = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

const isoDate = (date: Date): string =>
  `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`

function textOf(cell: Cell): string {
  if (cell === null) {
    return ''
  }
  if (cell instanceof Date) {
    return isoDate(cell)
  }
  return typeof cell === 'number' ? String(cell) : cell.trim()
}

const splitList = (text: string): string[] =>
  text
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean)

const GERMAN_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/

// Ein Datum aus einer Zelle in der Form der Eingabe (1560, 3.1560, 12.3.1560). Eine
// Datumszelle aus Excel kommt als JJJJ-MM-TT.
function pointInput(text: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim())
  return iso ? `${Number(iso[3])}.${Number(iso[2])}.${iso[1]}` : text.trim()
}

// Ein Wert, wie ihn das Formular haette. Verweise loest erst resolve() auf.
function parseValue(input: Input, cell: Cell): { value?: unknown; error?: string } {
  const text = textOf(cell)
  switch (input.kind) {
    case 'number': {
      const number = typeof cell === 'number' ? cell : Number(text)
      return Number.isInteger(number) && number >= 1 ? { value: number } : { error: `„${text}“ ist keine ganze Zahl ab 1.` }
    }
    case 'date': {
      if (ISO_DATE.test(text)) {
        return { value: text }
      }
      const german = GERMAN_DATE.exec(text)
      if (german) {
        return { value: `${german[3]}-${german[2].padStart(2, '0')}-${german[1].padStart(2, '0')}` }
      }
      return { error: `„${text}“ ist kein Datum der Form JJJJ-MM-TT.` }
    }
    // www.… oder eine blosse Domain bekommen https://, Leerzeichen und Aehnliches wird kodiert.
    case 'link': {
      const link = normalizeLink(text)
      return LINK.test(link) ? { value: link } : { error: `„${text}“ ist kein Link (etwa https://example.org/…).` }
    }
    case 'links': {
      // Mehrere Links mit Semikolon oder je in einer eigenen Zeile der Zelle
      const links = text.split(/[;\n]+/).map((entry) => entry.trim()).filter(Boolean).map(normalizeLink)
      const wrong = links.find((link) => !LINK.test(link))
      return wrong ? { error: `„${wrong}“ ist kein Link (etwa https://example.org/…).` } : { value: links }
    }
    case 'select': {
      const option = input.options.find((candidate) => normalize(candidate.label) === normalize(text) || candidate.value === text)
      return option ? { value: option.value } : { error: `„${text}“ steht nicht zur Auswahl (${input.options.map((candidate) => candidate.label).join(', ')}).` }
    }
    case 'terms': {
      const values: string[] = []
      for (const entry of splitList(text)) {
        const option = input.options.find((candidate) => normalize(candidate.label) === normalize(entry) || candidate.value === entry)
        if (!option) {
          return { error: `„${entry}“ steht nicht zur Auswahl (${input.options.map((candidate) => candidate.label).join(', ')}).` }
        }
        values.push(option.value)
      }
      return { value: values }
    }
    case 'strings':
      return { value: splitList(text) }
    case 'langText':
      return { value: { '@none': text } }
    default:
      return { value: text }
  }
}

// Woran sich ein Datensatz in einer Verweisspalte erkennen laesst.
function keysOf(entity: EntityKey, id: string, values: Values): string[] {
  const keys = [id, id.slice(id.indexOf(':') + 1), displayName(entity, values)]
  const identifiers = (values.identifiers as { list?: string; value?: string }[] | undefined) ?? []
  for (const identifier of identifiers) {
    if (identifier.value) {
      keys.push(identifier.value, [identifier.list, identifier.value].filter(Boolean).join(' '))
    }
  }
  switch (entity) {
    case 'persons':
      keys.push([values.familyName, values.givenName].filter(Boolean).join(', '), values.familyName as string, ...((values.alternateNames as string[] | undefined) ?? []))
      break
    case 'institutions':
      keys.push(values.siglum as string, values.abbreviation as string)
      break
    case 'items':
      keys.push(values.shelfmark as string)
      break
    case 'bibliography':
      keys.push(displayName('works', values))
      break
    default:
      break
  }
  return [...new Set(keys.filter((key): key is string => typeof key === 'string' && key.trim() !== '').map(normalize))]
}

// Woran ein Datensatz als schon vorhanden gilt: bei Werken und Quellen jede ihrer Nummern
// (Verzeichnisnummer, Sigle, RISM ...), bei Exemplaren keines, sonst der Name. Titel allein
// sind zu oft gleich. Ohne Schluessel entscheidet der Vergleich aller Angaben (contentKeys).
function duplicateKeys(entity: EntityKey, values: Values): string[] {
  const identifiers = ((values.identifiers as { list?: string; value?: string }[] | undefined) ?? []).filter((identifier) => identifier.value?.trim())
  switch (entity) {
    case 'works':
    case 'manifestations':
      return identifiers.map((identifier) => normalize(`${identifier.list ?? ''} ${identifier.value}`))
    case 'items':
      return []
    default: {
      const name = displayName(entity, values)
      return name ? [normalize(name)] : []
    }
  }
}

const DUPLICATE_WHAT: Partial<Record<EntityKey, string>> = { works: 'Nummer', manifestations: 'Nummer oder Sigle' }

// Ein Wert in vergleichbarer Form: ohne Leeres, Schluessel sortiert, Zahlen als Text. Die
// Titelart (type) setzt das Verzeichnis selbst und zaehlt nicht.
function comparable(value: unknown): unknown {
  if (typeof value === 'string') {
    return normalize(value) || undefined
  }
  if (typeof value === 'number') {
    return String(value)
  }
  if (Array.isArray(value)) {
    const list = value.map(comparable).filter((entry) => entry !== undefined)
    return list.length > 0 ? list : undefined
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Values)
      .filter(([key]) => key !== 'type' && key !== '@id')
      .map(([key, entry]) => [key, comparable(entry)] as const)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
    return entries.length > 0 ? Object.fromEntries(entries) : undefined
  }
  return undefined
}

// Je Feld der vergleichbare Wert als Text
function contentKeys(values: Values): Map<string, string> {
  const keys = new Map<string, string>()
  for (const [field, value] of Object.entries(values)) {
    const canonical = comparable(value)
    if (field !== '@id' && canonical !== undefined) {
      keys.set(field, JSON.stringify(canonical))
    }
  }
  return keys
}

export function importSheets(config: Config, draft: Draft, sheets: SheetInput[]): ImportResult {
  const errors: Issue[] = []
  const notes: string[] = []
  const definitions = templateSheets(config)
  const abbreviation = config.catalogue.abbreviation.trim()
  const pendings: Pending[] = []
  const refs: PendingRef[] = []

  for (const sheet of sheets) {
    const definition = definitions.find((candidate) => normalize(candidate.name) === normalize(sheet.name))
    const dataRows = sheet.rows.slice(1).filter((row) => row.cells.some((cell) => textOf(cell) !== ''))
    if (!definition) {
      if (dataRows.length > 0 && normalize(sheet.name) !== 'anleitung') {
        notes.push(`Das Blatt „${sheet.name}“ passt zu keinem eingeschalteten Datentyp und wird übergangen.`)
      }
      continue
    }
    if (sheet.rows.length === 0) {
      continue
    }
    const byHeader = new Map(definition.columns.map((candidate) => [normalize(candidate.header), candidate]))
    const columns: (Column | undefined)[] = []
    sheet.rows[0].cells.forEach((cell, index) => {
      const header = normalize(textOf(cell).replace(/\*\s*$/, ''))
      if (!header) {
        return
      }
      const match = byHeader.get(header)
      if (!match) {
        notes.push(`${sheet.name}: Die Spalte „${textOf(cell)}“ ist unbekannt oder in der Einrichtung abgeschaltet und wird übergangen.`)
      } else if (columns.includes(match)) {
        errors.push({ sheet: sheet.name, column: match.header, text: 'Die Spalte steht doppelt in der Tabelle.' })
      } else {
        columns[index] = match
      }
    })

    let current: Pending | null = null
    for (const row of dataRows) {
      const filled = row.cells
        .map((cell, index) => ({ cell, column: columns[index] }))
        .filter((entry): entry is { cell: Cell; column: Column } => entry.column !== undefined && textOf(entry.cell) !== '')
      if (filled.length === 0) {
        continue
      }
      // Ohne einfachen Wert setzt die Zeile nur Eintraege des Datensatzes darueber fort.
      if (!current || filled.some((entry) => entry.column.multi === 'none')) {
        current = { entity: definition.entity, sheet: sheet.name, row: row.number, values: {}, expression: {}, titles: new Map(), datings: new Map(), id: '', skipped: false }
        pendings.push(current)
      }
      const owner: Pending = current
      // Je Feld mit Zeilen ein Eintrag aus dieser Zeile
      const entries = new Map<string, { target: Values; field: FieldDef; entry: Values }>()
      for (const { cell, column } of filled) {
        const where: Issue = { sheet: sheet.name, row: row.number, column: column.header, text: '' }
        const fail = (text: string) => errors.push({ ...where, text })
        const target = column.scope === 'expression' ? owner.expression : owner.values
        const slot = column.slot
        const text = textOf(cell)

        if (slot.kind === 'dating') {
          const key = `${column.scope}.${slot.field.key}`
          const state = owner.datings.get(key) ?? { field: slot.field, scope: column.scope, date: '', to: '', form: '', where: { ...where, column: undefined } }
          owner.datings.set(key, state)
          state[slot.role === 'date' ? 'date' : slot.role] = text
          continue
        }

        if (slot.kind === 'title') {
          const key = `${column.scope}.${slot.field.key}`
          const state = owner.titles.get(key) ?? { more: [] }
          owner.titles.set(key, state)
          if (slot.role === 'main') {
            state.main = text
          } else if (slot.role === 'more') {
            state.more.push(text)
          } else {
            const language = parseLanguage(text)
            if (language) {
              state.language = language
            } else {
              fail(`„${text}“ ist keine Sprache, die MeLODy kennt (Kürzel wie la, it, fr, de, en oder der deutsche Name).`)
            }
          }
          continue
        }

        let container: Values
        let key: string
        let input: Input
        if (slot.kind === 'row') {
          const entryKey = `${column.scope}.${slot.field.key}`
          const existing = entries.get(entryKey) ?? { target, field: slot.field, entry: {} }
          entries.set(entryKey, existing)
          container = existing.entry
          key = slot.part.key
          input = slot.part.input
        } else if (slot.part) {
          container = (target[slot.field.key] as Values | undefined) ?? {}
          target[slot.field.key] = container
          key = slot.part.key
          input = slot.part.input
        } else {
          container = target
          key = slot.field.key
          input = slot.field.input
        }

        if (input.kind === 'ref' || input.kind === 'piece') {
          container[key] = text
          refs.push({
            owner,
            text,
            to: input.kind === 'ref' ? input.to : 'works',
            create: input.kind === 'ref' && Boolean(input.create),
            piece: input.kind === 'piece',
            where,
            set: (id) => {
              container[key] = id
            },
          })
          continue
        }
        if (input.kind === 'refs') {
          const list = (container[key] as string[] | undefined) ?? []
          container[key] = list
          for (const entry of splitList(text)) {
            const index = list.push(entry) - 1
            refs.push({ owner, text: entry, to: input.to, create: Boolean(input.create), piece: false, where, set: (id) => (list[index] = id) })
          }
          continue
        }
        const parsed = parseValue(input, cell)
        if (parsed.error) {
          fail(parsed.error)
        } else if (Array.isArray(parsed.value)) {
          container[key] = [...((container[key] as unknown[] | undefined) ?? []), ...parsed.value]
        } else {
          container[key] = parsed.value
        }
      }
      for (const { target, field, entry } of entries.values()) {
        const input = field.input as Extract<Input, { kind: 'rows' }>
        // Die eigene Verzeichnisnummer braucht in der Tabelle kein Kuerzel.
        if (owner.entity === 'works' && target === owner.values && field.key === 'identifiers' && !entry.list && abbreviation) {
          entry.list = abbreviation
        }
        const rows = (target[field.key] as Values[] | undefined) ?? []
        // Das Objekt selbst, nicht eine Kopie: offene Verweise schreiben spaeter hinein.
        target[field.key] = [...rows, Object.assign(entry, { ...input.defaults, ...entry })]
      }
    }
  }

  // Datumsspalten wie im Formular: Datum allein ist ein einzelnes Datum, mit Bis ein Zeitraum
  for (const pending of pendings) {
    for (const state of pending.datings.values()) {
      const input = state.field.input as Extract<Input, { kind: 'object' }>
      const scheme: DateScheme = input.editor === 'imprint' ? 'publication' : 'melody'
      const target = state.scope === 'expression' ? pending.expression : pending.values
      const where = { ...state.where, column: `${(state.scope === 'expression' ? EXPRESSION_PREFIX : '') + state.field.label}: Datum` }
      if (!state.date) {
        errors.push({ ...where, text: state.to ? '„Bis“ braucht ein Datum als Beginn.' : 'Eine Form ohne Datum.' })
        continue
      }
      // Auch kurz: „Startdatum/Enddatum“ statt „Datumsspanne: Startdatum/Enddatum“
      const chosen = state.form ? DATING_MODES[scheme].find((mode) => normalize(mode.label).endsWith(normalize(state.form))) : undefined
      if (state.form && !chosen) {
        errors.push({ ...where, column: where.column.replace(/Datum$/, 'Form'), text: `„${state.form}“ ist keine Form (${DATING_MODES[scheme].map((mode) => mode.label).join('; ')}).` })
        continue
      }
      const mode = chosen?.value ?? (state.to ? 'range' : 'single')
      if (mode === 'single' && state.to) {
        errors.push({ ...where, text: 'Ein exaktes Datum hat kein „Bis“.' })
        continue
      }
      const open = normalize(state.to) === 'offen'
      const values = datingValues({ mode, from: pointInput(state.date), to: open ? '' : pointInput(state.to), text: '' }, scheme)
      if (!values) {
        errors.push({ ...where, text: `„${[state.date, state.to].filter(Boolean).join(' bis ')}“ ist kein gültiges Datum (1560, 3.1560 oder 12.3.1560; Bis nicht vor dem Datum).` })
        continue
      }
      const container = (target[state.field.key] as Values | undefined) ?? {}
      target[state.field.key] = { ...container, ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) }
    }
  }

  // Titel aus Haupttitel, Sprache und Varianten
  for (const pending of pendings) {
    for (const [key, state] of pending.titles) {
      const [scope, field] = key.split('.')
      const texts = [state.main, ...state.more].filter((text): text is string => Boolean(text))
      if (texts.length > 0) {
        const target = scope === 'expression' ? pending.expression : pending.values
        target[field] = texts.map((text) => ({ text: { [state.language ?? '@none']: text } }))
      }
    }
  }

  // Schon Vorhandenes wird uebersprungen, Doppeltes in der Datei ist ein Fehler.
  const recordsOf = (entity: EntityKey): { id: string; values: Values; expression?: Values }[] =>
    entity === 'works'
      ? draft.works.map((work) => ({ id: work.id, values: work.values, expression: work.expressions[0]?.values }))
      : entity === 'expressions'
        ? []
        : draft.records[entity as PlainEntity].map((record) => ({ id: record['@id'] as string, values: record }))
  const existingKeys = new Map<EntityKey, Map<string, string>>()
  for (const entity of ENTITIES) {
    const map = new Map<string, string>()
    for (const record of recordsOf(entity.key)) {
      for (const key of duplicateKeys(entity.key, record.values)) {
        map.set(key, record.id)
      }
    }
    existingKeys.set(entity.key, map)
  }
  const seen = new Map<string, Pending>()
  const skipped = new Map<EntityKey, number>()
  const skip = (pending: Pending, id: string) => {
    pending.skipped = true
    pending.existing = id
    skipped.set(pending.entity, (skipped.get(pending.entity) ?? 0) + 1)
  }
  for (const pending of pendings) {
    const keys = duplicateKeys(pending.entity, pending.values)
    const existing = keys.map((key) => existingKeys.get(pending.entity)!.get(key)).find(Boolean)
    if (existing) {
      skip(pending, existing)
      continue
    }
    for (const key of keys) {
      const earlier = seen.get(`${pending.entity} ${key}`)
      if (earlier && earlier !== pending) {
        errors.push({ sheet: pending.sheet, row: pending.row, text: `Steht doppelt in der Datei, auch in Zeile ${earlier.row}${DUPLICATE_WHAT[pending.entity] ? ` (gleiche ${DUPLICATE_WHAT[pending.entity]})` : ''}.` })
        break
      }
      seen.set(`${pending.entity} ${key}`, pending)
    }
  }

  // Ohne Schluessel (Werk ohne Nummer, Quelle ohne Nummer, Exemplar): schon vorhanden, wenn
  // jede Angabe aus der Datei genau so im Verzeichnis steht, Verweise aufgeloest. So wird
  // dieselbe Datei nicht doppelt eingelesen. Ein Verweis auf etwas, das erst entsteht,
  // macht den Datensatz neu.
  {
    const existingIndex = new Map<EntityKey, Map<string, Set<string>>>()
    const indexOf = (entity: EntityKey) => existingIndex.get(entity) ?? existingIndex.set(entity, new Map()).get(entity)!
    for (const entity of ENTITIES) {
      for (const record of recordsOf(entity.key)) {
        for (const key of keysOf(entity.key, record.id, record.values)) {
          indexOf(entity.key).set(key, (indexOf(entity.key).get(key) ?? new Set()).add(record.id))
        }
      }
    }
    const expressionIds = new Set(draft.works.flatMap((work) => work.expressions.map((expression) => expression.id)))
    const onlyExpression = new Map(draft.works.map((work) => [work.id, work.expressions.length === 1 ? work.expressions[0].id : undefined]))
    // Was ein schon erkannter Datensatz aus der Datei im Verzeichnis ist
    const known = (entity: EntityKey, text: string): string | undefined =>
      pendings.find((candidate) => candidate.skipped && candidate.entity === entity && keysOf(entity, '', candidate.values).includes(normalize(text)))?.existing
    const resolveExisting = (ref: PendingRef): string | undefined => {
      if (ref.piece) {
        const direct = [ref.text, `expressions:${ref.text}`].find((candidate) => expressionIds.has(candidate))
        if (direct) {
          return direct
        }
      }
      const matches = [...(indexOf(ref.to).get(normalize(ref.text)) ?? [])]
      const target = matches.length === 1 ? matches[0] : matches.length === 0 ? known(ref.to, ref.text) : undefined
      return ref.piece ? (target ? onlyExpression.get(target) : undefined) : target
    }
    const refsOf = new Map<Pending, PendingRef[]>()
    for (const ref of refs) {
      refsOf.set(ref.owner, [...(refsOf.get(ref.owner) ?? []), ref])
    }
    // Vergleichbare Felder der vorhandenen Datensaetze, je Datentyp einmal
    const fieldIndex = new Map<EntityKey, Map<string, Map<string, Set<string>>>>()
    const fieldsOf = (entity: EntityKey) => {
      let map = fieldIndex.get(entity)
      if (!map) {
        map = new Map()
        for (const record of recordsOf(entity)) {
          const all = contentKeys(record.values)
          for (const [field, key] of contentKeys(record.expression ?? {})) {
            all.set(`Fassung.${field}`, key)
          }
          for (const [field, key] of all) {
            const byValue = map.get(field) ?? new Map<string, Set<string>>()
            map.set(field, byValue)
            byValue.set(key, (byValue.get(key) ?? new Set()).add(record.id))
          }
        }
        fieldIndex.set(entity, map)
      }
      return map
    }
    // Abhaengige zuletzt, damit etwa ein Exemplar seine schon erkannte Quelle findet
    const order: EntityKey[] = ['persons', 'institutions', 'places', 'instrumentations', 'bibliography', 'works', 'manifestations', 'items']
    for (const entity of order) {
      for (const pending of pendings.filter((candidate) => candidate.entity === entity && !candidate.skipped && duplicateKeys(entity, candidate.values).length === 0)) {
        const own = refsOf.get(pending) ?? []
        const resolved = own.map(resolveExisting)
        if (resolved.some((id) => id === undefined)) {
          continue
        }
        // Verweise kurz auf die vorhandenen IDs setzen, vergleichen, zuruecksetzen
        own.forEach((ref, position) => ref.set(resolved[position]!))
        const wanted = contentKeys(pending.values)
        for (const [field, key] of contentKeys(pending.expression)) {
          wanted.set(`Fassung.${field}`, key)
        }
        own.forEach((ref) => ref.set(ref.text))
        if (wanted.size === 0) {
          continue
        }
        // Die vorhandenen Datensaetze, die in jedem Feld uebereinstimmen
        const lists = [...wanted].map(([field, key]) => fieldsOf(entity).get(field)?.get(key) ?? new Set<string>())
        const candidates = [...lists[0]].filter((id) => lists.every((ids) => ids.has(id)))
        // Auch wenn es ihn, etwa aus einem frueheren doppelten Import, mehrfach gibt
        if (candidates.length > 0) {
          skip(pending, candidates[0])
        }
      }
    }
  }
  for (const [entity, count] of skipped) {
    notes.push(`${entityOf(entity).plural}: ${count} gibt es schon (gleiche ${DUPLICATE_WHAT[entity] ?? 'Angaben'}, oder ohne Nummer mit genau denselben Angaben). Sie werden übersprungen, nicht verändert.`)
  }
  const active = pendings.filter((pending) => !pending.skipped)

  // IDs vergeben
  const taken = new Map<EntityKey, string[]>()
  for (const entity of ENTITIES) {
    if (entity.key !== 'works' && entity.key !== 'expressions') {
      taken.set(entity.key, draft.records[entity.key as PlainEntity].map((record) => record['@id'] as string))
    }
  }
  const allWorks = [...draft.works]
  for (const pending of active) {
    if (pending.entity === 'works') {
      const work = assignWorkIds({ id: '', values: pending.values, expressions: [{ id: '', label: '', values: pending.expression }] }, allWorks)
      allWorks.push(work)
      pending.work = work
      pending.id = work.id
    } else {
      const list = taken.get(pending.entity)!
      pending.id = newRecordId(pending.entity as PlainEntity, pending.values, list)
      list.push(pending.id)
    }
  }

  // Verweise aufloesen; Hilfsdatensaetze, die es noch nicht gibt, entstehen dabei.
  const index = new Map<EntityKey, Map<string, Set<string>>>()
  const addKeys = (entity: EntityKey, id: string, values: Values) => {
    const map = index.get(entity) ?? new Map<string, Set<string>>()
    index.set(entity, map)
    for (const key of keysOf(entity, id, values)) {
      map.set(key, (map.get(key) ?? new Set()).add(id))
    }
  }
  for (const work of draft.works) {
    addKeys('works', work.id, work.values)
  }
  for (const entity of ENTITIES) {
    if (entity.key !== 'works' && entity.key !== 'expressions') {
      for (const record of draft.records[entity.key as PlainEntity]) {
        addKeys(entity.key, record['@id'] as string, record)
      }
    }
  }
  for (const pending of active) {
    addKeys(pending.entity, pending.id, pending.values)
  }
  const expressionsOf = new Map(allWorks.map((work) => [work.id, work.expressions.map((expression) => expression.id)]))
  const expressionIds = new Set(allWorks.flatMap((work) => work.expressions.map((expression) => expression.id)))
  const created: { entity: PlainEntity; record: Values }[] = []

  for (const ref of refs) {
    if (ref.owner.skipped) {
      continue
    }
    const fail = (text: string) => errors.push({ ...ref.where, text })
    if (ref.piece) {
      const direct = [ref.text, `expressions:${ref.text}`].find((candidate) => expressionIds.has(candidate))
      if (direct) {
        ref.set(direct)
        continue
      }
    }
    const matches = [...(index.get(ref.to)?.get(normalize(ref.text)) ?? [])]
    if (matches.length > 1) {
      fail(`„${ref.text}“ ist mehrdeutig: ${matches.slice(0, 5).join(', ')}${matches.length > 5 ? ' …' : ''}. Bitte die ID angeben.`)
      continue
    }
    if (matches.length === 1) {
      if (!ref.piece) {
        ref.set(matches[0])
        continue
      }
      const expressions = expressionsOf.get(matches[0]) ?? []
      if (expressions.length === 1) {
        ref.set(expressions[0])
      } else {
        fail(
          expressions.length === 0
            ? `Das Werk ${matches[0]} hat keine Fassung, auf die die Quelle verweisen könnte.`
            : `Das Werk ${matches[0]} hat mehrere Fassungen. Bitte die ID der Fassung angeben: ${expressions.join(', ')}.`,
        )
      }
      continue
    }
    if (!ref.create) {
      fail(`${entityOf(ref.to).label} „${ref.text}“ gibt es weder im Verzeichnis noch in der Datei.`)
      continue
    }
    const entity = ref.to as PlainEntity
    const list = taken.get(entity)!
    const record = recordFromName(entity, ref.text, list)
    const id = record['@id'] as string
    list.push(id)
    created.push({ entity, record })
    addKeys(entity, id, record)
    ref.set(id)
  }

  // Pflichtangaben und unvollstaendige Eintraege, wie im Formular
  for (const pending of active) {
    const entity = entityOf(pending.entity)
    const missing = missingRequired(config, entity, pending.values)
    if (missing.length > 0) {
      errors.push({ sheet: pending.sheet, row: pending.row, text: `Es fehlt: ${missing.join(', ')}.` })
    }
    const incomplete = [
      ...incompleteRows(config, entity, pending.values),
      ...(pending.entity === 'works' ? incompleteRows(config, entityOf('expressions'), pending.expression).map((label) => `${EXPRESSION_PREFIX}${label}`) : []),
    ]
    if (incomplete.length > 0) {
      errors.push({ sheet: pending.sheet, row: pending.row, text: `Unvollständige Einträge (etwa Nummer ohne Verzeichnis oder Person ohne Rolle): ${incomplete.join(', ')}.` })
    }
  }

  // Zusammensetzen
  let next: Draft = {
    ...draft,
    works: [...draft.works, ...active.filter((pending) => pending.work).map((pending) => pending.work!)],
    records: { ...draft.records },
  }
  for (const entity of ENTITIES) {
    if (entity.key === 'works' || entity.key === 'expressions') {
      continue
    }
    const key = entity.key as PlainEntity
    const added = [
      ...active.filter((pending) => pending.entity === key).map((pending) => ({ ...pending.values, '@id': pending.id })),
      ...created.filter((entry) => entry.entity === key).map((entry) => entry.record),
    ]
    if (added.length > 0) {
      next.records[key] = [...draft.records[key], ...added]
    }
  }
  // Wie im Formular: Eine Handschrift bekommt ihr Exemplar gleich mit.
  let autoItems = 0
  if (isEntityActive(config, 'items')) {
    for (const pending of active) {
      if (pending.entity === 'manifestations' && isManuscript(pending.values) && itemsOfSource(next, pending.id).length === 0) {
        next = withSourceItem(next, pending.id, {})
        autoItems += 1
      }
    }
  }
  if (autoItems > 0) {
    notes.push(`${autoItems} Handschrift(en) ohne Exemplar in der Datei: Ihr Exemplar wird automatisch angelegt.`)
  }

  const added: AddedGroup[] = []
  for (const entity of ENTITIES) {
    if (entity.key === 'expressions') {
      continue
    }
    const own = active.filter((pending) => pending.entity === entity.key)
    const extra = created.filter((entry) => entry.entity === entity.key)
    const names = [
      ...own.map((pending) => displayName(entity.key, pending.values) || pending.id),
      ...extra.map((entry) => displayName(entity.key, entry.record) || (entry.record['@id'] as string)),
    ]
    const items = entity.key === 'items' ? autoItems : 0
    if (names.length + items > 0) {
      added.push({ entity: entity.key, label: entity.plural, count: names.length + items, names, created: extra.length + items })
    }
  }
  const total = added.reduce((sum, group) => sum + group.count, 0)

  return { draft: next, errors, notes, added, total }
}

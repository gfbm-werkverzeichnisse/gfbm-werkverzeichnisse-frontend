// Prueft den Baukasten gegen die Vorlage. Aufruf: npm run check:baukasten
//
// 1. Jedes Schemafeld ist ein Baustein und umgekehrt.
// 2. Die Kennzeichnung MeLODy/Erweiterung stimmt mit dem JSON-LD-Kontext ueberein.
// 3. Jede Vorlage und ein voll ausgefuelltes Verzeichnis ergeben Daten, die
//    scripts/validate.py und scripts/export_melody.py aus der Vorlage annehmen.
// 4. Ein geoeffnetes Verzeichnis bleibt beim Speichern ohne Aenderung Byte fuer Byte
//    gleich, und eine Aenderung beruehrt nur, was geaendert wurde.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assignWorkIds,
  buildCollections,
  buildFiles,
  changedFiles,
  configForDraft,
  createMissingExpressions,
  DATA_FILES,
  draftFromFiles,
  emptyDraft,
  newWork,
  runChecks,
  sampleDraft,
  type Draft,
  type Values,
} from '../src/baukasten/generate.ts'
import { datingValues, melodyDateProblem, proposedText, readDating, type Dating } from '../src/baukasten/imprint.ts'
import { configFromPreset, ENTITIES, ENTITY_KEYS, PRESETS, type Config } from '../src/baukasten/model.ts'
import { configuredIn, DISPLAY_GROUPS, displayedIn } from '../src/display.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// Die Vorlage liegt als Geschwisterordner neben diesem Projekt, unter neuem oder altem Namen.
const templateDir = process.env.WV_TEMPLATE_DIR ?? ['gfbm-werkverzeichnisse', 'lassoDBData'].map((name) => path.resolve(root, '..', name)).find((folder) => existsSync(folder)) ?? path.resolve(root, '..', 'gfbm-werkverzeichnisse')
const dataRepo = templateDir
const readJson = (file: string) => JSON.parse(readFileSync(path.join(dataRepo, file), 'utf8'))

const failures: string[] = []
const check = (condition: boolean, message: string) => {
  if (!condition) {
    failures.push(message)
  }
}

// Felder, die nur Technik sind.
const SYSTEM_FIELDS = new Set(['@id', '@type'])
// Felder, die der Baukasten ohne eigenen Schalter selbst setzt.
const DERIVED_ONLY = new Set(['expressions.partOfExpression'])

const schema = readJson('schema/catalogue.schema.json')
// Der Kontext enthaelt nur JSON mit Leerzeilen, ist also normal lesbar.
const context = readJson('schema/context.jsonld')['@context']
for (const entity of ENTITIES) {
  const schemaFields = Object.keys(schema.$defs[entity.key].properties).filter((key) => !SYSTEM_FIELDS.has(key))
  const fieldKeys = entity.fields.map((field) => field.key)
  for (const key of schemaFields) {
    check(fieldKeys.includes(key) || DERIVED_ONLY.has(`${entity.key}.${key}`), `${entity.key}.${key} steht im Schema, fehlt aber im Baukasten`)
  }
  for (const field of entity.fields) {
    check(schemaFields.includes(field.key), `${entity.key}.${field.key} steht im Baukasten, fehlt aber im Schema`)
    const mapping = context[field.key]
    const term: string = typeof mapping === 'string' ? mapping : (mapping?.['@id'] ?? '')
    check(term !== '', `${entity.key}.${field.key} fehlt im Kontext`)
    check(term.startsWith('wv:') === (field.origin === 'wv'), `${entity.key}.${field.key}: Kennzeichnung ${field.origin}, Kontext ${term}`)
  }
}

// Schaltet alles ein, was es gibt.
function everything(base: Config): Config {
  const config = structuredClone(base)
  for (const key of ENTITY_KEYS) {
    config.entities[key] = true
  }
  for (const entity of ENTITIES) {
    for (const field of entity.fields) {
      config.fields[`${entity.key}.${field.key}`] = true
      if (field.input.kind === 'rows') {
        for (const part of field.input.parts) {
          if (part.toggle) {
            config.fields[`${entity.key}.${field.key}.${part.key}`] = true
          }
        }
      }
    }
  }
  return config
}

// Ein Verzeichnis, das jeden Datentyp und die heiklen Faelle benutzt. Die Inhalte sind erfunden.
function fullDraft(config: Config): Draft {
  const draft = emptyDraft()
  const place = 'places:musterstadt'
  const person = 'persons:dichterin'
  draft.records.places.push({ '@id': place, name: 'Musterstadt', country: 'https://www.geonames.org/2921044', sameAs: ['https://www.geonames.org/1/'] })
  draft.records.persons.push({
    '@id': person,
    familyName: 'Dichterin',
    givenName: 'Erika',
    alternateNames: ['E. D.'],
    birthDate: { description: 'um 1850', year: '1850', certainty: 'terms:LowCertainty' },
    deathDate: { description: 'zwischen 1900 und 1905', notBefore: '1900-01-01', notAfter: '1905-12-31', certainty: 'terms:UnknownCertainty' },
    deathPlace: place,
    occupations: ['Dichterin'],
  })
  draft.records.institutions.push({ '@id': 'institutions:bib', name: 'Bibliothek & Archiv', siglum: 'XX-Bib', place })
  draft.records.instrumentations.push({ '@id': 'instrumentations:duo', label: 'Duo', details: [{ description: 'Violoncello', quantity: 1 }, { description: 'Klavier' }] })
  draft.records.bibliography.push(
    { '@id': 'bibliography:ga', abbreviation: 'GA', genre: 'terms:Book', titles: [{ text: { de: 'Gesamtausgabe' } }], authors: [person], editors: [person] },
    { '@id': 'bibliography:ga-1', abbreviation: 'GA 1', series: 'bibliography:ga', volumeNumber: '1', pagination: '1-20', publication: { startDate: '1990-01-01', endDate: '1990-12-31', place, publisherName: 'Musterverlag', label: 'Musterstadt 1990' } },
  )
  const parent = assignWorkIds(
    {
      ...newWork(config),
      values: {
        titles: [{ text: { de: 'Sonate' } }, { text: { de: 'Sonate D-Dur' } }],
        identifiers: [{ list: 'op.', value: '17' }],
        contributors: [{ agent: person, role: 'terms:Lyricist', certainty: 'terms:MediumCertainty' }],
        genres: ['Sonate'],
        citations: [{ inBibliography: 'bibliography:ga-1', number: '3', page: '12', section: 'I' }],
        textSources: ['Psalm 150'],
        sameAs: ['https://example.org/werke/1'],
        notes: [{ label: 'Bemerkung', html: 'A & B < C' }],
      },
      expressions: [
        {
          id: '',
          label: '',
          values: {
            languages: ['terms:German'],
            instrumentation: 'instrumentations:duo',
            key: { description: 'D-Dur' },
            meter: { meterCount: 3, meterUnit: 4, meterSymbol: 'common', description: '3/4' },
            tempo: 'Allegro',
            duration: '20 Min.',
            incipit: { pae: '@clef:G-2', incipitText: { de: 'Anfang' } },
            dateCreated: { description: '12. März 1878', date: '1878-03-12', certainty: 'terms:HighCertainty' },
            placeCreated: place,
          },
        },
        { id: '', label: 'Fassung für Viola', values: { titles: [{ text: { de: 'Sonate für Viola' } }] } },
      ],
    },
    [],
  )
  draft.works.push(parent)
  const part = assignWorkIds({ ...newWork(config), values: { titles: [{ text: { '@none': 'Erster Satz' } }], partOfWork: parent.id } }, draft.works)
  draft.works.push(part)
  draft.records.manifestations.push(
    {
      '@id': 'manifestations:druck',
      titles: [{ text: { '@none': 'Sonate. Erstausgabe' } }],
      classifications: ['terms:Print'],
      identifiers: [{ list: 'Plattennummer', value: '123' }],
      contents: [
        { embodies: parent.expressions[0].id, position: '1', titleInSource: 'Sonate', voices: 2, note: 'x', part: '1' },
        { embodies: parent.expressions[1].id },
        { titleInSource: 'Unbekanntes Stück' },
        // Leere Zeile: darf nicht in die Datei.
        { note: '' },
      ],
      publication: { label: 'Musterstadt 1880', place },
      titlePages: [{ html: 'SONATE' }],
      contributors: [{ agent: person, role: 'terms:Composer' }],
      sourceType: 'Partitur',
      partbooks: 'Cantus',
      dating: 'um 1880',
      literature: ['Muster 2000'],
    },
    { '@id': 'manifestations:stimme', titles: [{ text: { '@none': 'Stimme' } }], partOfManifestation: 'manifestations:druck', dating: { description: 'nach 1880', notBefore: '1881-01-01' } },
  )
  draft.records.items.push({ '@id': 'items:1', exemplifies: 'manifestations:druck', keeper: 'institutions:bib', shelfmark: 'Mus. 1', formerShelfmark: 'Alt 1', sameAs: ['https://example.org/d/1'] })
  return draft
}

const scratch = mkdtempSync(path.join(tmpdir(), 'baukasten-'))

function runScripts(label: string, config: Config, draft: Draft) {
  const blocking = runChecks(config, draft).filter((entry) => entry.level === 'error')
  check(blocking.length === 0, `${label}: Prüfung des Baukastens meldet ${blocking.map((entry) => entry.text).join(' | ')}`)
  const folder = path.join(scratch, label)
  mkdirSync(folder, { recursive: true })
  for (const [file, content] of Object.entries(buildFiles(config, draft))) {
    writeFileSync(path.join(folder, file), content)
  }
  const python = process.env.PYTHON ?? 'python'
  try {
    const validated = execFileSync(python, [path.join(dataRepo, 'scripts', 'validate.py'), folder], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    console.log(`  ${validated.trim().split('\n').pop()}`)
    execFileSync(python, [path.join(dataRepo, 'scripts', 'export_melody.py'), '--data', folder, '--out', path.join(scratch, `${label}-ttl`)], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, stdio: 'pipe' })
    console.log('  MeLODy-Export ok')
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message: string }
    failures.push(`${label}: ${failed.stdout ?? ''}${failed.stderr ?? failed.message}`)
  }
}

for (const preset of PRESETS) {
  const config = configFromPreset(preset.id)
  for (const [variant, draft] of [
    ['leer', emptyDraft()],
    ['beispiel', sampleDraft(config)],
  ] as const) {
    console.log(`${preset.id}, ${variant}`)
    runScripts(`${preset.id}-${variant}`, config, draft)
  }
  console.log(`${preset.id}, alles eingeschaltet`)
  const full = everything(config)
  runScripts(`${preset.id}-voll`, full, fullDraft(full))
}

// Die Kopplung selbst.
{
  const coupled = configFromPreset('lasso')
  const { collections } = buildCollections(coupled, sampleDraft(coupled))
  const expression = collections.expressions[0] as Values
  check(collections.works[0].realisedIn?.toString() === 'expressions:90', 'Gekoppelt: Werk verweist nicht auf seine Expression')
  check(expression.label === 'Elle s’en va', 'Gekoppelt: Bezeichnung folgt nicht dem Titel')
  check((expression.languages as string[])?.[0] === 'terms:French', 'Gekoppelt: Sprache folgt nicht dem Titel')
  check((collections.works[0].contributors as Values[])[0].role === 'terms:Composer', 'Komponist*in fehlt an erster Stelle')

  // Ausgeschaltete Felder duerfen nicht in die Datei.
  const reduced = structuredClone(coupled)
  reduced.fields['manifestations.contents.voices'] = false
  reduced.entities.places = false
  const reducedFiles = buildCollections(reduced, sampleDraft(reduced)).collections
  const content = (reducedFiles.manifestations[0].contents as Values[])[0]
  check(!('voices' in content), 'Abgewähltes Teilfeld landet in der Datei')
  check(!('place' in (reducedFiles.manifestations[0].publication as Values)), 'Verweis auf abgewählten Typ landet in der Datei')

  const manual = { ...configFromPreset('blank'), expressionMode: 'manual' as const }
  const draft = emptyDraft()
  draft.works.push(assignWorkIds({ ...newWork(manual), values: { titles: [{ text: { de: 'Lied' } }] } }, []))
  check(runChecks(manual, draft).some((entry) => entry.fix === 'createExpressions'), 'Manuell: Werk ohne Expression wird nicht gemeldet')
  const healed = createMissingExpressions(draft)
  check(healed.works[0].expressions[0]?.id === 'expressions:Lied', 'Manuell: Reparatur legt keine Expression an')
  check(runChecks(manual, healed).every((entry) => entry.level !== 'error'), 'Manuell: nach der Reparatur bleibt ein Fehler')
}

// Oeffnen und unveraendert speichern: dieselben Bytes, egal welche Felder gerade an sind.
{
  const folders = [path.join(dataRepo, 'data'), path.join(dataRepo, 'examples')]
  for (const folder of folders) {
    const label = path.relative(dataRepo, folder)
    const files = Object.fromEntries(DATA_FILES.map((file) => [file, readFileSync(path.join(folder, file), 'utf8')]))
    const original = Object.fromEntries(Object.entries(files).map(([file, text]) => [file, text.replace(/\r\n/g, '\n')]))
    for (const preset of PRESETS) {
      const draft = draftFromFiles(files, label)
      // Beim Oeffnen uebernimmt der Baukasten Name und Kuerzel aus catalog.json. Die Feldauswahl
      // dagegen darf beliebig sein: nur die Vorlage, alles mit Daten an oder alles an.
      const catalogue = configForDraft(configFromPreset(preset.id), draft).catalogue
      const variants = [configFromPreset(preset.id), configForDraft(configFromPreset(preset.id), draft), everything(configFromPreset(preset.id))]
      for (const config of variants.map((variant) => ({ ...variant, catalogue }))) {
        const built = buildFiles(config, draft)
        for (const file of DATA_FILES) {
          check(built[file] === original[file], `${label}, ${preset.id}: ${file} ändert sich, obwohl nichts bearbeitet wurde`)
        }
      }
    }
    console.log(`${label}: unverändert gespeichert = unverändert`)

    const draft = draftFromFiles(files, label)
    const config = configForDraft(configFromPreset('blank'), draft)
    if (draft.works.length === 0) {
      continue
    }
    // Ein Titel wird geaendert: nur dieses Werk und seine Fassung aendern sich.
    const edited = structuredClone(draft)
    const work = edited.works[0]
    const titles = structuredClone(work.values.titles) as { text: Record<string, string> }[]
    const language = Object.keys(titles[0].text)[0]
    titles[0].text[language] = `${titles[0].text[language]} (geändert)`
    work.values.titles = titles
    const changed = changedFiles(config, edited)
    check(changed.every((file) => file === 'works.json' || file === 'expressions.json'), `${label}: Titeländerung ändert auch ${changed.join(', ')}`)
    const before = JSON.parse(original['works.json']).entries as Values[]
    const after = JSON.parse(buildFiles(config, edited)['works.json']).entries as Values[]
    check(after.length === before.length, `${label}: Anzahl der Werke ändert sich`)
    check(after.slice(1).every((record, index) => JSON.stringify(record) === JSON.stringify(before[index + 1])), `${label}: andere Werke ändern sich mit`)
    const { titles: _a, ...restAfter } = after[0]
    const { titles: _b, ...restBefore } = before[0]
    check(JSON.stringify(restAfter) === JSON.stringify(restBefore), `${label}: am geänderten Werk ändert sich mehr als der Titel`)

    // Ein neues Werk kommt ans Ende, alles Vorhandene bleibt.
    const added = structuredClone(draft)
    added.works.push(assignWorkIds({ ...newWork(config), values: { titles: [{ text: { de: 'Neues Stück' } }] } }, added.works))
    const addedFiles = buildFiles(config, added)
    const addedWorks = JSON.parse(addedFiles['works.json']).entries as Values[]
    check(JSON.stringify(addedWorks.slice(0, before.length)) === JSON.stringify(before), `${label}: ein neues Werk verändert vorhandene`)
    check(changedFiles(config, added).every((file) => file === 'works.json' || file === 'expressions.json'), `${label}: ein neues Werk ändert weitere Dateien`)
    console.log(`${label}: Änderungen bleiben auf das Geänderte beschränkt`)
  }
}

// Ein frisches Projekt (leeres data/ ohne Komponist*in) bekommt sie aus dem Baukasten,
// und das Ergebnis besteht validate.py.
{
  const folder = path.join(dataRepo, 'data')
  const files = Object.fromEntries(DATA_FILES.map((file) => [file, readFileSync(path.join(folder, file), 'utf8')]))
  const fresh = draftFromFiles(files, 'neu')
  const config = { ...configFromPreset('lebeau'), catalogue: { label: 'Werkverzeichnis Luise Adolpha Le Beau', abbreviation: 'LBWV', composer: 'Le Beau, Luise Adolpha' } }
  const { catalog, collections } = buildCollections(config, fresh)
  check(catalog.composer === 'persons:le-beau', `Frisches Verzeichnis: Komponist*in fehlt im Katalog (${String(catalog.composer)})`)
  check(collections.persons.some((person) => person['@id'] === 'persons:le-beau'), 'Frisches Verzeichnis: Personendatensatz der Komponist*in fehlt')
  check(catalog.label === 'Werkverzeichnis Luise Adolpha Le Beau' && catalog['@context'] === '../schema/context.jsonld', 'Frisches Verzeichnis: Name oder Kontext stimmt nicht')
  runScripts('frisch', config, fresh)
}

rmSync(scratch, { recursive: true, force: true })

// Datumseingabe (imprint.ts): einzelnes Datum oder Zeitraum, in beiden Speicherformen.
// Jede Eingabe wird beim Oeffnen wiedererkannt, der Text wird aus dem Datum gebildet, was
// keine Eingabe so erzeugt, bleibt "Eigene Angabe", und das Ergebnis besteht validate.py
// und den Export.
{
  const sorted = (object: Record<string, string | undefined> | undefined) => JSON.stringify(Object.entries(object ?? {}).filter(([, value]) => value !== undefined).sort())
  const cases: [string, Dating, Record<string, string>, Record<string, string>][] = [
    // Name, Eingabe mit dem erwarteten Text, erwartet in MeLODy-Form, erwartet in den
    // Erscheinungsangaben (ohne Text)
    ['jahr', { mode: 'single', from: '1560', to: '', text: '1560' }, { year: '1560' }, { startDate: '1560-01-01', endDate: '1560-12-31' }],
    ['monat', { mode: 'single', from: '3.1560', to: '', text: 'März 1560' }, { notBefore: '1560-03-01', notAfter: '1560-03-31' }, { startDate: '1560-03-01', endDate: '1560-03-31' }],
    ['tag', { mode: 'single', from: '12.3.1560', to: '', text: '12. März 1560' }, { date: '1560-03-12' }, { startDate: '1560-03-12', endDate: '1560-03-12' }],
    ['erster', { mode: 'single', from: '1.1.1560', to: '', text: '1. Januar 1560' }, { date: '1560-01-01' }, { startDate: '1560-01-01', endDate: '1560-01-01' }],
    ['eins', { mode: 'single', from: '1601', to: '', text: '1601' }, { year: '1601' }, { startDate: '1601-01-01', endDate: '1601-12-31' }],
    ['jahre', { mode: 'range', from: '1560', to: '1565', text: '1560–1565' }, { notBefore: '1560-01-01', notAfter: '1565-12-31' }, { startDate: '1560-01-01', endDate: '1565-12-31' }],
    ['gemischt', { mode: 'range', from: '3.1560', to: '12.6.1561', text: 'März 1560 – 12. Juni 1561' }, { notBefore: '1560-03-01', notAfter: '1561-06-12' }, { startDate: '1560-03-01', endDate: '1561-06-12' }],
    ['offen', { mode: 'range', from: '1571', to: '', text: 'nicht vor 1571' }, { notBefore: '1571-01-01' }, { startDate: '1571-01-01' }],
    ['bis', { mode: 'range', from: '1570', to: '1584', text: '1570–1584' }, { notBefore: '1570-01-01', notAfter: '1584-12-31' }, { startDate: '1570-01-01', endDate: '1584-12-31' }],
  ]
  const folder = path.join(dataRepo, 'examples')
  const draft = draftFromFiles(Object.fromEntries(DATA_FILES.map((file) => [file, readFileSync(path.join(folder, file), 'utf8')])), 'datierung')
  const config = configForDraft(configFromPreset('lasso'), draft)
  config.fields['persons.deathDate'] = true
  for (const [id, dating, melody, publication] of cases) {
    for (const [scheme, expected, textKey] of [['melody', melody, 'description'], ['publication', publication, 'label']] as const) {
      const values = datingValues(dating, scheme)
      check(sorted(values) === sorted({ ...expected, [textKey]: dating.text }), `Datum ${id} (${scheme}): ${JSON.stringify(values)}`)
      const back = readDating(values ?? {}, scheme)
      check(back.mode === dating.mode && sorted(datingValues(back, scheme)) === sorted(values), `Datum ${id} (${scheme}) wird beim Öffnen nicht wiedererkannt: ${JSON.stringify(back)}`)
    }
    const values = datingValues(dating, 'melody')!
    check(melodyDateProblem(values) === undefined, `Datum ${id} gilt als fehlerhaft: ${melodyDateProblem(values)}`)
    const clean = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
    const imprint = Object.fromEntries(Object.entries(datingValues(dating, 'publication')!).filter(([, value]) => value !== undefined))
    draft.records.persons.push({ '@id': `persons:datum-${id}`, familyName: `Datum ${id}`, birthDate: { ...clean, certainty: 'terms:MediumCertainty' }, deathDate: clean })
    draft.records.manifestations.push({ '@id': `manifestations:hs-${id}`, titles: [{ text: { '@none': `Handschrift ${id}` } }], classifications: ['terms:Manuscript'], dating: clean })
    draft.records.manifestations.push({ '@id': `manifestations:druck-${id}`, titles: [{ text: { '@none': `Druck ${id}` } }], classifications: ['terms:Print'], publication: { ...imprint, publisherName: 'Gardano' } })
  }
  check(proposedText({ mode: 'range', from: '3.1560', to: '12.6.1561', text: '' }) === 'März 1560 – 12. Juni 1561', 'Textvorschlag für einen Zeitraum stimmt nicht')
  check(datingValues({ mode: 'single', from: '1601', to: '', text: 'um 1601' }, 'melody')?.description === '1601', 'Ein mitgegebener Text ersetzt den aus dem Datum gebildeten')
  check(readDating({ description: 'ca. 1558', year: '1558' }, 'melody').mode === 'single', 'Ein früher eingegebener Text macht das Datum zur eigenen Angabe')
  check(readDating({ label: 'ca. 1558', startDate: '1558-01-01', endDate: '1558-12-31' }, 'publication').text === 'ca. 1558', 'Ein früher eingegebener Text geht beim Öffnen verloren')
  check(proposedText({ mode: 'range', from: '1571', to: '', text: '' }) === 'nicht vor 1571', 'Textvorschlag für einen offenen Zeitraum stimmt nicht')
  check(datingValues({ mode: 'range', from: '', to: '1584', text: 'vor 1585' }, 'melody') === undefined, 'Ein Zeitraum ohne Von wird gespeichert, MeLODy lehnt das ab')
  check(datingValues({ mode: 'single', from: '29.2.1601', to: '', text: '' }, 'melody') === undefined, 'Ein 29. Februar ohne Schaltjahr wird gespeichert')
  check(datingValues({ mode: 'range', from: '1565', to: '1560', text: '' }, 'publication') === undefined, 'Ein rückwärts laufender Zeitraum wird gespeichert')
  check(datingValues({ mode: 'range', from: '1560', to: '15', text: '' }, 'publication') === undefined, 'Ein ungültiges Bis wird übergangen')
  check(readDating({ description: 'um 1601', date: '1601-01-01' }, 'melody').mode === 'single', 'Ein 1. Januar wird nicht als Tag erkannt')
  check(readDating({ description: 'Ende 16. Jh.' }, 'melody').mode === 'free', 'Text ohne Datum gilt als Eingabe')
  // Datumsspanne Startdatum/Enddatum, nur in MeLODy-Form
  check(sorted(datingValues({ mode: 'duration', from: '1767', to: '1770', text: '' }, 'melody')) === sorted({ description: '1767–1770', startDate: '1767-01-01', endDate: '1770-12-31' }), 'Startdatum/Enddatum wird falsch gespeichert')
  check(sorted(datingValues({ mode: 'duration', from: '3.1767', to: '', text: '' }, 'melody')) === sorted({ description: 'ab März 1767', startDate: '1767-03-01' }), 'Offenes Startdatum wird falsch gespeichert')
  check(datingValues({ mode: 'duration', from: '1767', to: '', text: '' }, 'publication') === undefined, 'Startdatum/Enddatum als eigene Form bei Erscheinungsangaben')
  check(melodyDateProblem(datingValues({ mode: 'duration', from: '1767', to: '1770', text: '' }, 'melody')!) === undefined, 'Startdatum/Enddatum gilt als fehlerhaft')
  for (const values of [{ description: 'x', startDate: '1560-01-01', endDate: '1565-12-31' }, { startDate: '1560-03-01', endDate: '1560-03-31' }, { startDate: '1560-03-12' }]) {
    const back = readDating(values, 'melody')
    check(back.mode === 'duration' && sorted(datingValues(back, 'melody')) === sorted({ ...values, description: datingValues(back, 'melody')?.description }), `Startdatum/Enddatum ${JSON.stringify(values)} wird beim Öffnen nicht wiedererkannt: ${JSON.stringify(back)}`)
  }
  check(readDating({ startDate: '1560-03-12', endDate: '1560-02-01' }, 'melody').mode === 'free', 'Rückwärts laufendes Startdatum/Enddatum gilt als Eingabe')
  check(readDating({ label: 'vor 1585', endDate: '1584-12-31' }, 'publication').mode === 'free', 'Erscheinungsangabe nur mit Bis gilt als Eingabe')
  check(readDating({ label: 'Löwen 1560', startDate: '1560-01-01', endDate: '1560-12-31' }, 'publication').text === 'Löwen 1560', 'Der Text geht beim Öffnen verloren')
  check(readDating({}, 'publication').mode === '', 'Leere Erscheinungsangaben gelten als ausgefüllt')
  check(melodyDateProblem({ description: 'um 1601' }) !== undefined, 'Text ohne Datum gilt als gültig')
  check(melodyDateProblem({ notAfter: '1584-12-31' }) !== undefined, '„Nicht nach“ allein gilt als gültig')
  check(melodyDateProblem({ date: '1560-03-12', year: '1560' }) !== undefined, 'Tag und Jahr zugleich gelten als gültig')
  check(melodyDateProblem({ year: '999' }) !== undefined, 'Dreistelliges Jahr gilt als gültig')
  check(runChecks(config, draft).filter((entry) => entry.level === 'error').length === 0, 'Gültige Daten melden Fehler')
  runScripts('datierung', config, draft)
}

// Darstellung (display.ts): jede Bedingung nennt ein Feld oder einen Baustein, den es gibt.
{
  const known = new Set<string>([...ENTITY_KEYS, ...ENTITIES.flatMap((entity) => entity.fields.flatMap((field) => [`${entity.key}.${field.key}`, ...('parts' in field.input && field.input.parts ? field.input.parts.map((part) => `${entity.key}.${field.key}.${part.key}`) : [])]))])
  for (const option of DISPLAY_GROUPS.flatMap((group) => group.options)) {
    for (const key of option.requires ?? []) {
      check(known.has(key), `Darstellung ${option.key}: ${key} gibt es in der Einrichtung nicht`)
    }
  }
  const lasso = configFromPreset('lasso')
  check(displayedIn(lasso, 'columns.voiceCounts'), 'Darstellung: Stimmen fehlen bei Lasso')
  check(!displayedIn({ ...lasso, display: { 'columns.voiceCounts': false } }, 'columns.voiceCounts'), 'Darstellung: Ausgeschaltetes erscheint')
  check(!displayedIn({ ...lasso, entities: { ...lasso.entities, manifestations: false } }, 'work.prints'), 'Darstellung: Drucke ohne Baustein Quellen')
  check(configuredIn(null, ['works.genres']), 'Darstellung: ohne Einrichtung gilt nicht alles')
}

if (failures.length > 0) {
  console.error(`\n${failures.length} Fehler:\n${failures.map((failure) => `- ${failure}`).join('\n')}`)
  process.exit(1)
}
console.log('\nBaukasten stimmt mit Schema, Kontext, validate.py und Export überein.')

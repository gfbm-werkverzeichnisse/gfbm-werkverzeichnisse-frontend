// Prueft den Excel-Import einmal ganz durch. Aufruf: npm run check:import
//
// Die Vorlage zum Beispiel (examples/) wird erzeugt, wie in Excel ausgefuellt, wieder
// eingelesen und importiert. Danach muessen die neuen Datensaetze stimmen und die Pruefung
// darf keine neuen Fehler melden.

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCollections, buildFiles, configForDraft, DATA_FILES, draftFromFiles, runChecks, type Values } from '../src/baukasten/generate.ts'
import { configFromPreset } from '../src/baukasten/model.ts'
import { readWorkbook, templateFile } from '../src/baukasten/excel.ts'
import { importSheets, templateSheets } from '../src/baukasten/importSheets.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const templateDir = process.env.WV_TEMPLATE_DIR ?? ['gfbm-werkverzeichnisse', 'lassoDBData'].map((name) => path.resolve(root, '..', name)).find((folder) => existsSync(folder)) ?? path.resolve(root, '..', 'gfbm-werkverzeichnisse')
const folder = path.join(templateDir, 'examples')
const ExcelJS = createRequire(import.meta.url)('exceljs')

const failures: string[] = []
const check = (condition: boolean, message: string) => {
  if (!condition) {
    failures.push(message)
  }
}

const files = Object.fromEntries(DATA_FILES.map((file) => [file, readFileSync(path.join(folder, file), 'utf8')]))
const draft = draftFromFiles(files, 'examples')
const config = configForDraft(configFromPreset('lasso'), draft)
const sheets = templateSheets(config)

for (const sheet of sheets) {
  const headers = sheet.columns.map((column) => column.header.toLowerCase())
  check(new Set(headers).size === headers.length, `${sheet.name}: Spaltennamen doppelt`)
}

// Vorlage schreiben und wie in Excel ausfuellen
const template = Buffer.from(await (await templateFile(config.catalogue.label, sheets)).arrayBuffer())
const workbook = new ExcelJS.Workbook()
await workbook.xlsx.load(template)
check(workbook.getWorksheet('Anleitung') !== undefined, 'Vorlage ohne Anleitung')
const fill = (sheetName: string, rows: Record<string, unknown>[]) => {
  const worksheet = workbook.getWorksheet(sheetName)
  const headers: string[] = []
  worksheet.getRow(1).eachCell((cell: { value: unknown }, column: number) => {
    headers[column] = String(cell.value).replace(/ \*$/, '')
  })
  rows.forEach((values, index) => {
    for (const [key, value] of Object.entries(values)) {
      const column = headers.indexOf(key)
      if (column < 0) {
        throw new Error(`Keine Spalte „${key}“ im Blatt ${sheetName}. Vorhanden: ${headers.filter(Boolean).join(' | ')}`)
      }
      worksheet.getRow(index + 2).getCell(column).value = value
    }
  })
}
fill('Werke', [
  { Titel: 'Testmotette eins', 'Titel: Sprache': 'la', 'Verzeichnisnummer: Nummer': '9001', 'Beteiligte: Person': 'Mustermann, Erika', 'Beteiligte: Rolle': 'Text', Textprovenienz: 'Psalm 1; Psalm 2' },
  { Titelvarianten: 'Testmotette Variante', 'Beteiligte: Person': 'Max Dichter' },
  { Titel: 'Testmotette zwei', 'Verzeichnisnummer: Nummer': '9002', 'Teil von': '9001', 'Fassung: Besetzung': 'Neue Besetzung' },
  { Titel: 'Schon vorhanden', 'Verzeichnisnummer: Nummer': '1' },
])
fill('Quellen', [
  { Titel: 'Testhandschrift', Art: 'Handschrift', 'Sigle und Katalognummern: Verzeichnis': 'Sigle', 'Sigle und Katalognummern: Nummer': 'TEST-1', 'Enthaltene Stücke: Werk': 'MWV 9001', 'Enthaltene Stücke: Nr. in der Quelle': '1' },
  { 'Enthaltene Stücke: Werk': '9002', 'Enthaltene Stücke: Nr. in der Quelle': '2' },
  { 'Enthaltene Stücke: Titel in der Quelle': 'Unbekanntes Stück', 'Enthaltene Stücke: Nr. in der Quelle': '3' },
])
fill('Personen', [{ Familienname: 'Mustermann', Vorname: 'Erika', 'Externe Links': 'https://d-nb.info/gnd/1' }])
const filled = Buffer.from(await workbook.xlsx.writeBuffer())

const result = importSheets(config, draft, await readWorkbook(new File([filled], 'ausgefuellt.xlsx')))
check(result.errors.length === 0, `Unerwartete Fehler: ${JSON.stringify(result.errors)}`)
check(result.notes.some((note) => note.startsWith('Werke: 1 gibt es schon')), `Vorhandenes Werk nicht übersprungen: ${JSON.stringify(result.notes)}`)
const counts = Object.fromEntries(result.added.map((group) => [group.entity, group.count]))
check(counts.works === 2 && counts.manifestations === 1 && counts.items === 1 && counts.persons === 1 && counts.instrumentations === 1, `Falsche Anzahl: ${JSON.stringify(counts)}`)

const before = new Set(runChecks(config, draft).map((entry) => entry.text))
const newChecks = runChecks(config, result.draft).filter((entry) => entry.level === 'error' && !before.has(entry.text))
check(newChecks.length === 0, `Neue Prüfmeldungen: ${JSON.stringify(newChecks)}`)

const { collections } = buildCollections(config, result.draft)
const find = (entity: keyof typeof collections, id: string): Values | undefined => collections[entity].find((record) => record['@id'] === id)
const first = find('works', 'works:9001')
const second = find('works', 'works:9002')
const source = collections.manifestations.find((record) => JSON.stringify(record.identifiers ?? []).includes('TEST-1'))
const person = collections.persons.find((record) => record.familyName === 'Mustermann')
check(collections.persons.filter((record) => record.familyName === 'Mustermann').length === 1, 'Person doppelt angelegt statt verknüpft')
check(JSON.stringify(first?.titles) === JSON.stringify([{ text: { la: 'Testmotette eins' }, type: 'terms:MainTitle' }, { text: { la: 'Testmotette Variante' }, type: 'terms:OtherTitle' }]), `Titel: ${JSON.stringify(first?.titles)}`)
check(JSON.stringify(first?.identifiers) === JSON.stringify([{ list: 'MWV', value: '9001' }]), `Nummer: ${JSON.stringify(first?.identifiers)}`)
const agents = ((first?.contributors as Values[] | undefined) ?? []).map((row) => `${row.agent as string}/${row.role as string}`)
check(agents.length === 3 && agents.includes(`${person?.['@id'] as string}/terms:Lyricist`), `Beteiligte: ${agents.join(', ')}`)
check(JSON.stringify(first?.textSources) === '["Psalm 1","Psalm 2"]', `Textprovenienz: ${JSON.stringify(first?.textSources)}`)
check(second?.partOfWork === 'works:9001', `Teil von: ${second?.partOfWork as string}`)
check(find('expressions', 'expressions:9002')?.partOfExpression === 'expressions:9001', 'Fassung ohne Teil-von')
const contents = (source?.contents as Values[] | undefined) ?? []
check(contents.length === 3 && contents[0].embodies === 'expressions:9001' && contents[1].embodies === 'expressions:9002' && contents[2].titleInSource === 'Unbekanntes Stück', `Stücke: ${JSON.stringify(contents)}`)
check(collections.items.some((item) => item.exemplifies === source?.['@id']), 'Handschrift ohne Exemplar')

// Dieselbe Datei noch einmal: Nichts kommt doppelt, auch nach Speichern und neu Oeffnen
const saved = draftFromFiles(buildFiles(config, result.draft), 'gespeichert')
for (const [name, base] of [['gleich danach', result.draft], ['nach dem Speichern', saved]] as const) {
  const again = importSheets(config, base, await readWorkbook(new File([filled], 'ausgefuellt.xlsx')))
  check(again.errors.length === 0 && again.total === 0, `Zweiter Import ${name} legt an: ${JSON.stringify(again.added.map((group) => [group.entity, group.names]))} ${JSON.stringify(again.errors)}`)
}

// Ohne Nummer, Sigle oder Namen (Werk ohne Nummer, Quelle nur mit RISM-Nummer, Exemplar):
// beim zweiten Mal erkannt, wenn alle Angaben gleich sind; mit einer Aenderung neu.
{
  const plain: Parameters<typeof importSheets>[2] = [
    { name: 'Werke', rows: [{ number: 1, cells: ['Titel', 'Titel: Sprache', 'Gattung'] }, { number: 2, cells: ['Ohne Nummer', 'la', 'Motette'] }] },
    {
      name: 'Quellen',
      rows: [
        { number: 1, cells: ['Titel', 'Art', 'Sigle und Katalognummern: Verzeichnis', 'Sigle und Katalognummern: Nummer', 'Externe Links'] },
        { number: 2, cells: ['Quelle mit RISM', 'Druck', 'RISM', 'L 123', 'www.rism.info'] },
        { number: 3, cells: ['Quelle ganz ohne Nummer', 'Handschrift', null, null, 'https://example.org/a b'] },
      ],
    },
    { name: 'Exemplare', rows: [{ number: 1, cells: ['Exemplar von', 'Signatur'] }, { number: 2, cells: ['RISM L 123', 'Mus. 1'] }] },
  ]
  const once = importSheets(config, draft, plain)
  check(once.errors.length === 0, `Import ohne Nummern: ${JSON.stringify(once.errors)}`)
  const { collections: imported } = buildCollections(config, once.draft)
  check(
    imported.manifestations.some((record) => (record.sameAs as string[] | undefined)?.[0] === 'https://www.rism.info') && imported.manifestations.some((record) => (record.sameAs as string[] | undefined)?.[0] === 'https://example.org/a%20b'),
    `Links nicht ergänzt: ${JSON.stringify(imported.manifestations.map((record) => record.sameAs))}`,
  )
  const twice = importSheets(config, once.draft, plain)
  check(twice.errors.length === 0 && twice.total === 0, `Ohne Nummern doppelt: ${JSON.stringify(twice.added.map((group) => [group.entity, group.names]))}`)
  const twiceSaved = importSheets(config, draftFromFiles(buildFiles(config, once.draft), 'gespeichert'), plain)
  check(twiceSaved.total === 0, `Ohne Nummern nach dem Speichern doppelt: ${JSON.stringify(twiceSaved.added.map((group) => [group.entity, group.names]))}`)
  const changed = structuredClone(plain)
  changed[0].rows[1].cells[2] = 'Chanson'
  const third = importSheets(config, once.draft, changed)
  check(third.added.find((group) => group.entity === 'works')?.count === 1, 'Ein geändertes Werk ohne Nummer wird nicht neu angelegt')
  const wrongLink = importSheets(config, draft, [{ name: 'Personen', rows: [{ number: 1, cells: ['Familienname', 'Externe Links'] }, { number: 2, cells: ['X', 'kein link'] }] }])
  check(wrongLink.errors.some((issue) => issue.text.includes('kein Link')), 'Ein Text ohne Domain gilt als Link')
}

// Datumsspalten wie im Formular: Datum und Bis, der Text wird gebildet
{
  const dated = importSheets(config, draft, [
    {
      name: 'Werke',
      rows: [
        { number: 1, cells: ['Titel', 'Verzeichnisnummer: Nummer', 'Fassung: Entstehungsdatum: Datum', 'Fassung: Entstehungsdatum: Bis', 'Fassung: Entstehungsdatum: Sicherheit', 'Fassung: Entstehungsdatum: Form'] },
        { number: 2, cells: ['Jahr', '9201', 1601, null, 'mittel'] },
        { number: 3, cells: ['Zeitraum', '9202', '3.1560', '12.6.1561', null] },
        { number: 4, cells: ['Offen', '9203', '1571', 'offen', null] },
        { number: 5, cells: ['Excel-Datum', '9204', new Date(Date.UTC(1560, 2, 12)), null, null] },
        { number: 6, cells: ['Falsch', '9205', '31.2.1560', null, null] },
        { number: 7, cells: ['Nur Bis', '9206', null, '1570', null] },
        { number: 8, cells: ['Dauer', '9207', '1767', '1770', null, 'Datumsspanne: Startdatum/Enddatum'] },
        { number: 9, cells: ['Dauer kurz', '9208', '1767', null, null, 'startdatum/enddatum'] },
        { number: 10, cells: ['Exakt mit Bis', '9209', '1767', '1770', null, 'Exaktes Datum'] },
        { number: 11, cells: ['Unbekannte Form', '9210', '1767', null, null, 'ungefähr'] },
      ],
    },
    {
      name: 'Quellen',
      rows: [
        { number: 1, cells: ['Titel', 'Art', 'Erscheinungsangaben: Datum', 'Erscheinungsangaben: Bis', 'Erscheinungsangaben: Verlag', 'Datierung der Handschrift: Datum'] },
        { number: 2, cells: ['Druck datiert', 'Druck', '1560', null, 'Phalèse', null] },
        { number: 3, cells: ['Handschrift datiert', 'Handschrift', null, null, null, '1585'] },
      ],
    },
  ])
  const errorRows = dated.errors.map((issue) => issue.row)
  check([6, 7, 10, 11].every((row) => errorRows.includes(row)) && dated.errors.length === 4, `Datumsfehler: ${JSON.stringify(dated.errors)}`)
  check(dated.errors.some((issue) => issue.row === 11 && issue.column === 'Fassung: Entstehungsdatum: Form'), `Unbekannte Form an falscher Spalte: ${JSON.stringify(dated.errors)}`)
  const { collections: withDates } = buildCollections(config, { ...dated.draft })
  const created = (number: string) => withDates.expressions.find((record) => record['@id'] === `expressions:${number}`)?.dateCreated
  const same = (actual: unknown, expected: unknown) => JSON.stringify(actual) === JSON.stringify(expected)
  check(same(created('9201'), { description: '1601', year: '1601', certainty: 'terms:MediumCertainty' }), `Jahr: ${JSON.stringify(created('9201'))}`)
  check(same(created('9202'), { description: 'März 1560 – 12. Juni 1561', notBefore: '1560-03-01', notAfter: '1561-06-12' }), `Zeitraum: ${JSON.stringify(created('9202'))}`)
  check(same(created('9203'), { description: 'nicht vor 1571', notBefore: '1571-01-01' }), `Offen: ${JSON.stringify(created('9203'))}`)
  check(same(created('9207'), { description: '1767–1770', startDate: '1767-01-01', endDate: '1770-12-31' }), `Startdatum/Enddatum: ${JSON.stringify(created('9207'))}`)
  check(same(created('9208'), { description: 'ab 1767', startDate: '1767-01-01' }), `Startdatum kurz: ${JSON.stringify(created('9208'))}`)
  check(same(created('9204'), { description: '12. März 1560', date: '1560-03-12' }), `Excel-Datum: ${JSON.stringify(created('9204'))}`)
  const source = (title: string) => withDates.manifestations.find((record) => JSON.stringify(record.titles).includes(title))
  check(same(source('Druck datiert')?.publication, { label: '1560', startDate: '1560-01-01', endDate: '1560-12-31', publisherName: 'Phalèse' }), `Druck: ${JSON.stringify(source('Druck datiert')?.publication)}`)
  check(same(source('Handschrift datiert')?.dating, { description: '1585', year: '1585' }), `Handschrift: ${JSON.stringify(source('Handschrift datiert')?.dating)}`)
}

// Fehler werden mit Zeile und Spalte gemeldet
const bad = importSheets(config, draft, [
  {
    name: 'Werke',
    rows: [
      { number: 1, cells: ['Titel *', 'Verzeichnisnummer: Nummer', 'Teil von', 'Titel: Sprache', 'Quatsch'] },
      { number: 2, cells: [null, '9100', 'gibtsnicht', 'xx', 'egal'] },
      { number: 3, cells: ['A', '9101'] },
      { number: 4, cells: ['B', '9101'] },
    ],
  },
])
const texts = bad.errors.map((issue) => `${issue.row ?? ''} ${issue.column ?? ''} ${issue.text}`)
check(texts.some((text) => text.startsWith('2 Teil von') && text.includes('gibtsnicht')), `Verweis ins Leere nicht gemeldet: ${texts.join(' / ')}`)
check(texts.some((text) => text.startsWith('2 Titel: Sprache')), 'Falsches Sprachkürzel nicht gemeldet')

// Titelsprachen: alle Kuerzel aus MeLODy, deutsche Namen, keine Angabe
{
  const tongues = importSheets(config, draft, [
    {
      name: 'Werke',
      rows: [
        { number: 1, cells: ['Titel', 'Verzeichnisnummer: Nummer', 'Titel: Sprache'] },
        { number: 2, cells: ['Pater noster', '9301', 'Latein'] },
        { number: 3, cells: ['Ave', '9302', 'pl'] },
        { number: 4, cells: ['Ohne', '9303', 'keine Angabe'] },
        { number: 5, cells: ['Rumänisch', '9304', 'rumänisch'] },
      ],
    },
  ])
  const titleOf = (number: string) => tongues.draft.works.find((work) => JSON.stringify(work.values.identifiers ?? '').includes(`"${number}"`))?.values.titles
  check(tongues.errors.length === 0, `Sprachen: ${JSON.stringify(tongues.errors)}`)
  check(JSON.stringify(titleOf('9301')) === JSON.stringify([{ text: { la: 'Pater noster' } }]), `Sprache als Name: ${JSON.stringify(titleOf('9301'))}`)
  check(JSON.stringify(titleOf('9302')) === JSON.stringify([{ text: { pl: 'Ave' } }]), `Sprache außerhalb der Auswahl: ${JSON.stringify(titleOf('9302'))}`)
  check(JSON.stringify(titleOf('9303')) === JSON.stringify([{ text: { '@none': 'Ohne' } }]), `Keine Angabe: ${JSON.stringify(titleOf('9303'))}`)
  check(JSON.stringify(titleOf('9304')) === JSON.stringify([{ text: { ro: 'Rumänisch' } }]), `Rumänisch: ${JSON.stringify(titleOf('9304'))}`)
}
check(texts.some((text) => text.startsWith('2 ') && text.includes('Es fehlt: Titel')), 'Fehlender Titel nicht gemeldet')
check(texts.some((text) => text.startsWith('4 ') && text.includes('doppelt')), 'Doppelte Nummer nicht gemeldet')
check(bad.notes.some((note) => note.includes('Quatsch')), 'Unbekannte Spalte nicht gemeldet')

if (failures.length > 0) {
  console.error(`Import: ${failures.length} Problem(e)\n${failures.map((failure) => `- ${failure}`).join('\n')}`)
  process.exit(1)
}
console.log(`Import: alles in Ordnung (${result.total} Datensätze aus der Testdatei, ${sheets.length} Blätter in der Vorlage).`)

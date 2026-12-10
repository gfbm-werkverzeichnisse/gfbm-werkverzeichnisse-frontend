// Was die Website von einem Werkverzeichnis zeigt: nur, was die Einrichtung (baukasten.json)
// vorsieht und was in den Daten auch vorkommt. Lasso zeigt so Stimmen, Textdichter und
// Ausgaben, ein Verzeichnis mit Instrumentalwerken dafuer Gattung, Besetzung und Entstehung.
// Spalten der Werkliste, Filter und Werkseite richten sich danach und nach der Darstellung,
// die die Verwaltung einstellt (display.ts).

import setup from './data/baukasten.json'
import { getWorkSources, works } from './catalogueData.ts'
import { configuredIn, displayedIn, type SetupView } from './display.ts'
import type { Work } from './types.ts'

// Ohne baukasten.json (die Beispieldaten der Vorlage) steht dort null.
const config = setup as unknown as SetupView | null

// Sieht die Einrichtung eines davon vor? "works.genres" ist ein Feld, "manifestations" ein
// Baustein. Ohne Einrichtung gilt alles als vorgesehen.
export function configured(...keys: string[]): boolean {
  return configuredIn(config, keys)
}

// Schaltet die Darstellung es ein (und sieht die Einrichtung es vor)? Schluessel aus
// display.ts, etwa "columns.genres" oder "work.key".
export function displayed(key: string): boolean {
  return displayedIn(config, key)
}

const some = (test: (work: Work) => boolean) => works.some(test)

const sourcesOf = new Map(works.map((work) => [work['@id'], getWorkSources(work)]))

export const shown = {
  genres: configured('works.genres') && some((work) => work.genres.length > 0),
  instrumentation: configured('expressions.instrumentation') && some((work) => Boolean(work.expression?.instrumentation)),
  voices: configured('expressions.instrumentation', 'manifestations.contents.voices') && some((work) => work.voiceCounts.length > 0),
  dateCreated: configured('expressions.dateCreated') && some((work) => Boolean(work.expression?.dateCreated)),
  prints: configured('manifestations') && some((work) => sourcesOf.get(work['@id'])!.some(({ source }) => source.kind !== 'manuscript')),
  manuscripts: configured('manifestations') && some((work) => sourcesOf.get(work['@id'])!.some(({ source }) => source.kind === 'manuscript')),
  sources: configured('manifestations') && some((work) => sourcesOf.get(work['@id'])!.length > 0),
  textAuthors: configured('works.contributors', 'expressions.contributors') && some((work) => work.textAuthors.length > 0),
  textSources: configured('works.textSources', 'expressions.textSources') && some((work) => work.textSources.length > 0),
  editions: configured('works.citations', 'expressions.citations') && some((work) => work.citations.length > 0),
  languages: configured('expressions.languages') && some((work) => work.languages.length > 0),
}

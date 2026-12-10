// Sprachen von Titeln. MeLODy laesst fuer Titel von Werk und Fassung genau diese Kuerzel zu
// (sh:languageIn in configuration/work.shacl und expression.shacl, Stand 0.9) und verlangt
// dort eine Sprache; der Editor nimmt einen Titel ohne Sprache nicht an. Quellen kennen
// keine solche Regel.

export const NO_LANGUAGE = '@none'
export const NO_LANGUAGE_LABEL = 'keine Angabe'

// Die haeufigen zuerst, in der Auswahl und in der Excel-Vorlage
export const COMMON_LANGUAGES = ['la', 'it', 'fr', 'de', 'en']

export const MELODY_LANGUAGES = (
  'en de fr it nl da es ab aa af sq am ar an hy as ay az ba eu bn dz bh bi br bg my be km ca zh co hr cs eo et fo fa fj fi fy gl gd gv ka el kl gn gu ' +
  'ht ha he hi hu is io id ia ie iu ik ga ja jv kn ks kk rw ky rn tlh ko ku lo la lv li ln lt mk mg ms ml mt mi mr mo mn na ne no nb nn oc or om ps pl ' +
  'pt pa qu rm ro ru sm sg sa sr sh st tn sn ii sd si ss sk sl so su sw sv tl tg ta tt te th bo ti to ts tr tk tw ug uk ur uz vi vo wa cy wo xh yi yo zu'
).split(' ')

const names = new Intl.DisplayNames('de', { type: 'language' })

// Deutscher Name mit Kuerzel, etwa "Latein (la)"
export function languageLabel(code: string): string {
  if (code === NO_LANGUAGE) {
    return NO_LANGUAGE_LABEL
  }
  let name = code
  try {
    name = names.of(code) ?? code
  } catch {
    // Kein gueltiges Kuerzel: so zeigen, wie es steht
  }
  return name === code ? code : `${name} (${code})`
}

// Alle Kuerzel fuer die Auswahl: keine Angabe, die haeufigen, dann der Rest nach Namen
export const LANGUAGE_CHOICES: string[] = [
  NO_LANGUAGE,
  ...COMMON_LANGUAGES,
  ...MELODY_LANGUAGES.filter((code) => !COMMON_LANGUAGES.includes(code)).sort((a, b) => languageLabel(a).localeCompare(languageLabel(b), 'de')),
]

// Eine Eingabe im Import: Kuerzel, deutscher Name oder "keine Angabe". null: unbekannt.
export function parseLanguage(text: string): string | null {
  const wanted = text.trim().toLowerCase()
  if (wanted === '' || wanted === NO_LANGUAGE_LABEL.toLowerCase() || wanted === NO_LANGUAGE) {
    return NO_LANGUAGE
  }
  // mo (veraltet) heisst wie ro "Rumänisch"; ein Name meint ro.
  return (
    MELODY_LANGUAGES.find((code) => code === wanted) ??
    MELODY_LANGUAGES.find((code) => code !== 'mo' && (languageLabel(code).toLowerCase() === wanted || (names.of(code) ?? '').toLowerCase() === wanted)) ??
    null
  )
}

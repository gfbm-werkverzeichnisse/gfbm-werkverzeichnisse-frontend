# Werkverzeichnis-Oberfläche

Prototyp einer Weboberfläche für musikalische Werkverzeichnisse, entstanden aus der
Lasso-Werkdatenbank (Branch `lasso`). Sie zeigt die Daten der
[Werkverzeichnis-Vorlage](https://github.com/gfbm-werkverzeichnisse/gfbm-werkverzeichnisse):
Werke, Quellen (Drucke und Handschriften) und Ausgaben. Name, Kürzel und alle Inhalte
kommen aus den Daten; ein neues Verzeichnis braucht keine Änderung am Code.

Technisch: Vite, React, TypeScript, MUI mit der DataGrid-Komponente. Reine statische
Auslieferung ohne Server oder Datenbank. Eingegeben wird in der Verwaltung (siehe
Baukasten), gespeichert direkt im Daten-Repo.

Dieser Code dient allen Werkverzeichnissen: Jedes Projekt-Repo aus der Vorlage baut damit
über `.github/workflows/website.yml` seine eigene Seite. Spalten, Filter und Angaben auf
der Werkseite richten sich nach der Einrichtung (`baukasten.json`) und den Daten
(`src/siteFields.ts`): Was die Einrichtung nicht vorsieht oder nirgends eingetragen ist,
erscheint nicht. Was dann noch erscheint, lässt sich in der Verwaltung unter „Darstellung“
einzeln abschalten (`src/display.ts`, gespeichert in `baukasten.json` unter `display`). Lasso zeigt so Stimmen, Textdichter und Ausgaben, ein Verzeichnis mit
Instrumentalmusik Gattung, Besetzung und Entstehung. Bereiche ohne Einträge (etwa Quellen)
fallen ebenso weg.

## Wie die Daten hierherkommen

`scripts/sync-data.mjs` holt bei jedem Start die JSON-LD-Dateien eines
Verzeichnisses und, wenn vorhanden, seine `baukasten.json` nach `src/data/`, von wo sie ins Bundle eingebunden werden. Der Ordner
ist in `.gitignore` eingetragen. `src/catalogueData.ts` führt sie beim Laden in die
Anzeigemodelle über und ergänzt die Gegenrichtung der Beziehungen.

`npm run dev` lädt sie aus dem Repo in `.env.development` von GitHub, also aus demselben,
mit dem auch die Verwaltung arbeitet. Das braucht eine Internetverbindung und ein
öffentliches Repo. Angezeigt wird der Stand von `VITE_DATA_BRANCH` beim Start, Änderungen
aus der Verwaltung erscheinen nach dem Veröffentlichen und einem Neustart.

Ohne weitere Angabe, etwa bei `npm run build`, wird der Beispieldatensatz `examples/`
aus der Vorlage verwendet, die dafür als Geschwisterordner auf dem Branch `main` liegen muss (der
frühere Ordnername `lassoDBData` geht auch):

```
IdeaProjects/
├── gfbm-werkverzeichnisse-frontend/   (oder lassoDB)
└── gfbm-werkverzeichnisse/
```

Ein anderes Verzeichnis wählt `WV_DATA_DIR`, das immer Vorrang hat, in PowerShell etwa:

```powershell
$env:WV_DATA_DIR = "..\gfbm-werkverzeichnisse\examples\beispiel"; npm run dev
```

## Baukasten

Der Baukasten liegt in der Verwaltung unter `/admin`. Die Redaktion meldet sich über das
Symbol oben rechts an, mit GitHub oder mit einem eigenen Token (siehe
[Anmeldung](#anmeldung)); danach erscheint in der Kopfzeile der Reiter
**Verwaltung**. Geladen wird der Editor erst, wenn man ihn öffnet. Was dort erscheint,
entscheidet die `baukasten.json` auf `main` im Datenordner:

- **Ohne sie läuft die Einrichtung:** Vorlage wählen (Lasso, Le Beau oder leer), Datentypen
  und Felder an- und abwählen, festlegen, wie Werk und Expression verknüpft sind, und das
  Formular ausprobieren. Einträge vom Ausprobieren bleiben im Browser. **Abschließen**
  schreibt die Auswahl als `baukasten.json` samt Name, Kürzel und Komponist*in direkt nach
  `main`.
- **Mit ihr öffnet sich die Bearbeitung** der echten Daten aus dem Repo. Jeder Datensatz
  behält dabei sein Original; ein Feld ändert sich nur, wenn es im Formular geändert wurde.
  Unbekannte und abgewählte Felder, die Reihenfolge und die Schreibweise bleiben erhalten.
  Im Bereich **Einrichtung** lassen sich Name, Kürzel, Bausteine und Felder nachträglich
  ändern. Einschalten geht immer, abschalten nur, solange keine Daten betroffen sind.

Der Code liegt in `src/baukasten/`. Entwürfe und Anmeldung liegen im Browser je Projekt
getrennt, weil alle Projekte eines Kontos dieselbe Adresse `<owner>.github.io` teilen.

### Speichern ins Daten-Repo

In der Bearbeitung geht es so ins Daten-Repo (`src/baukasten/github.ts`):

1. **Speichern** ist ein Commit in den eigenen Zweig `redaktion/<login>`, nie
   auf `main`. Beim nächsten Öffnen geht es dort weiter.
2. **Veröffentlichen** öffnet einen Pull Request nach `main`. Der Workflow
   `.github/workflows/pruefen.yml` im Daten-Repo prüft ihn mit `validate.py` und dem
   MeLODy-Export. Erst ohne Fehler in der Prüfung der Seitenleiste lässt sich veröffentlichen.
3. Ist die Prüfung grün, **führt der Workflow selbst zusammen** (Job `veroeffentlichen`),
   löscht den Arbeitszweig und baut die Website neu. Dafür braucht es keine Einstellung im
   Repo, und die Verwaltung muss nicht offen bleiben. Bei roter Prüfung bleibt der Pull
   Request offen. Daten-Repos ohne diesen Job führen nach grüner Prüfung per Knopf zusammen.
4. **Verwerfen** schließt einen offenen Pull Request und löscht den Arbeitszweig. Danach
   gilt wieder `main`.

Die Seitenleiste zeigt diesen Weg als kleine Historie: was nur im Browser liegt, was
gespeichert, aber noch nicht öffentlich ist, den Stand der Prüfung und die letzten
Veröffentlichungen.

Welches Repo und welcher Ordner bearbeitet werden, legen beim Bauen
`VITE_DATA_REPO`, `VITE_DATA_PATH` und `VITE_DATA_BRANCH` fest (Vorgabe:
`gfbm-werkverzeichnisse/gfbm-werkverzeichnisse`, `examples`, `main`).

Einmalig einzurichten:
- In der Vorlage das Secret `FRONTEND_DEPLOY_TOKEN`: ein fein granularer Token für
  dieses Repo mit Actions (lesen und schreiben). Ohne ihn baut die Seite nach einer
  Datenänderung nicht von selbst neu.
- Empfohlen: `main` im Daten-Repo schützen (Pull Request nötig, Prüfung „pruefen“ muss
  grün sein). Dann kann niemand an der Prüfung vorbei veröffentlichen.

`npm run check:baukasten` prüft, ob die Bausteine noch zu Schema und Kontext in
der Vorlage passen, und lässt erzeugte Verzeichnisse durch `validate.py` und den
MeLODy-Export laufen. Außerdem öffnet es `data/` und alle Beispiele aus der Vorlage und
prüft, dass sie unverändert gespeichert Byte für Byte gleich bleiben. `scripts/check-github.ts`
spielt Öffnen, Speichern, Konflikt, Veröffentlichen, Zusammenführen und Verwerfen gegen ein
nachgebautes GitHub durch. Dafür braucht es Python mit den Paketen aus
`scripts/requirements.txt` der Vorlage.

### Anmeldung

Zwei Wege, beide enden bei einem GitHub-Token im Browser. Was man damit darf, entscheidet
GitHub über die Rechte am Daten-Repo. Ohne „angemeldet bleiben“ liegt er nur im Tab.

- **Mit GitHub anmelden** (`src/githubLogin.ts`, `src/auth.tsx`): über eine GitHub App und
  den Cloudflare Worker in `worker/`. Die Seite ist statisch und kann den Code von GitHub
  nicht selbst gegen einen Token tauschen: Dafür braucht es das Client Secret, und GitHub
  nimmt den Tausch nicht aus dem Browser an. Das macht der Worker, sonst nichts. Der Token
  gilt nur für Repos, auf denen die App installiert ist, läuft nach 8 Stunden ab und wird
  vor einer Anfrage still erneuert.
- **Eigener Token** als Ausweg, und der einzige Weg, wenn beim Bauen kein `VITE_AUTH_URL`
  gesetzt ist: ein fein granularer Token nur für das Daten-Repo mit Contents und Pull
  requests (lesen und schreiben) sowie Actions (lesen).

Einmalig einzurichten, ein Worker und eine App für alle Werkverzeichnisse:

1. **Worker veröffentlichen**, im Ordner `worker/` mit einem Cloudflare-Konto:
   `npx wrangler login`, dann `npx wrangler deploy`. Die Ausgabe nennt die Adresse,
   etwa `https://werkverzeichnis-anmeldung.<konto>.workers.dev`.
2. **GitHub App anlegen** unter Settings > Developer settings > GitHub Apps > New:
   - Callback URL: `<Adresse des Workers>/callback`, für lokales Entwickeln zusätzlich
     `http://localhost:8787/callback`
   - Webhook aus; „Request user authorization (OAuth) during installation“ aus
   - Repository permissions: Contents und Pull requests (Read and write), Actions (Read)
   - Unter „Optional features“ muss „User-to-server token expiration“ an bleiben (Vorgabe).
   - Danach ein Client Secret erzeugen.
3. **App installieren** auf dem Konto der Daten-Repos, nur für diese Repos. **Worker
   fertigstellen:** Client ID in `worker/wrangler.toml` eintragen, in `ALLOWED_ORIGINS`
   prüfen, dass die Adresse der Seiten (`https://<owner>.github.io`) drinsteht, dann
   `npx wrangler secret put GITHUB_CLIENT_SECRET` und noch einmal `npx wrangler deploy`.
4. **Adresse des Workers eintragen**: hier als Repository-Variable `WV_AUTH_URL`
   (Settings > Secrets and variables > Actions > Variables), für die Projekt-Repos als
   Vorgabe von `auth-url` in `.github/workflows/website.yml`.

Lokal: in `worker/` eine Datei `.dev.vars` mit `GITHUB_CLIENT_SECRET=...` anlegen,
`npx wrangler dev` starten und `VITE_AUTH_URL=http://localhost:8787` in
`.env.development.local` setzen.

## Entwicklung

Voraussetzung ist Node.js, empfohlen die aktuelle LTS-Version.

```bash
npm install
npm run dev
```

`npm run dev` und `npm run build` synchronisieren die Daten automatisch vorab.

## Deployment

Der Workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) baut bei
jedem Push nach `main` und veröffentlicht auf GitHub Pages unter
https://gfbm-werkverzeichnisse.github.io/gfbm-werkverzeichnisse-frontend/. Er zeigt den Beispieldatensatz
`examples/` aus der Vorlage. Den Pfad leitet er aus dem Repo-Namen ab
(`WV_BASE` in `vite.config.ts`).

Projekt-Repos bauen ihre eigene Seite mit
[.github/workflows/website.yml](.github/workflows/website.yml), siehe README der Vorlage.

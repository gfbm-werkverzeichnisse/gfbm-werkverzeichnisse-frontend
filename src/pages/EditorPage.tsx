import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Collapse from '@mui/material/Collapse'
import CircularProgress from '@mui/material/CircularProgress'
import Container from '@mui/material/Container'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined'
import FileUploadOutlinedIcon from '@mui/icons-material/FileUploadOutlined'
import { useAuth } from '../authContext.ts'
import { ExternalLink } from '../components/ExternalLink.tsx'
import { buildFiles, changedFiles, changedRecords, CONFIG_FILE, configForDraft, configFromText, configText, createMissingExpressions, DATA_FILES, draftFromFiles, runChecks, usageOf, type Check, type Draft } from '../baukasten/generate.ts'
import { closeBranch, createClient, DEFAULT_TARGET, discardRemote, history, mergePull, openRemote, projectKey, publish, pullStatus, saveRemote, type HistoryEntry, type PullStatus, type RemoteState } from '../baukasten/github.ts'
import { withEntity, type Config, type EntityKey } from '../baukasten/model.ts'
import { configuredIn, DISPLAY_GROUPS } from '../display.ts'
import { CheckList, DataWorkspace } from './DataWorkspace.tsx'
import { ImportPanel } from './ImportPanel.tsx'
import { BuildingBlocksStep, FieldsStep } from './SetupControls.tsx'

// Die Bearbeitung eines fertig eingerichteten Verzeichnisses: immer die echten Daten aus dem Repo.

interface Project {
  config: Config
  draft: Draft
}

const STORAGE_KEY = projectKey('wv-editor')

function readStored(): Project | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Project) : null
  } catch {
    return null
  }
}

function writeStored(project: Project) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(project))
  } catch {
    // Ohne Speicher gehen beim Neuladen nur die noch nicht gespeicherten Aenderungen verloren.
  }
}

// Das Geoeffnete als Bearbeitungsstand. setup gilt, wenn ein aelterer Arbeitszweig die
// Einrichtung noch nicht enthaelt.
function projectFrom(files: Record<string, string>, stored: string | undefined, state: RemoteState, setup: string): Project {
  const text = stored ?? setup
  const draft = draftFromFiles(files, `${state.target.repo}/${state.target.path}`, state, text)
  const config = configForDraft(configFromText(text), draft)
  // Felder, die das Oeffnen wegen vorhandener Daten einschaltet, sind keine Aenderung.
  draft.source!.config = configText(config)
  return { config, draft }
}

// Noch nicht Gespeichertes aus dem Browser gilt nur, solange der Stand im Repo derselbe ist.
function withStored(fresh: Project): { project: Project; dropped: boolean } {
  const stored = readStored()
  const remote = stored?.draft.source?.remote
  if (!stored || !remote) {
    return { project: fresh, dropped: false }
  }
  const current = fresh.draft.source!.remote!
  if (remote.head === current.head && remote.branch === current.branch) {
    return { project: stored, dropped: false }
  }
  return { project: fresh, dropped: changedFiles(stored.config, stored.draft).length > 0 }
}

// Beruhen beide auf denselben Dateien? Dann laesst sich Ungespeichertes umhaengen.
const sameBase = (a: Draft, b: Draft) => DATA_FILES.every((file) => a.source!.files[file] === b.source!.files[file]) && a.source!.config === b.source!.config

const CHECK_TEXT: Record<PullStatus['checks'], string> = {
  none: 'Prüfung startet gleich',
  pending: 'Prüfung läuft',
  success: 'Prüfung bestanden',
  failure: 'Prüfung fehlgeschlagen',
}

// GitHub legt den Lauf erst Sekunden nach dem Pull Request an, und er dauert eine Weile.
const POLL_MS = 5000
// Kommt so lange kein Lauf, gibt es vermutlich keinen, etwa ohne Workflow im Repo.
const START_TIMEOUT_MS = 60000

const formatDate = (date: string) => new Date(date).toLocaleString('de-DE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

type StepState = 'todo' | 'active' | 'done' | 'error'

const STEP_COLOR: Record<StepState, string> = { todo: 'grey.400', active: 'primary.main', done: 'success.main', error: 'error.main' }

// Ein Schritt im Weg vom Browser bis auf die Website, mit Punkt und Verbindungslinie.
function Step({ title, state, last = false, children }: { title: string; state: StepState; last?: boolean; children?: ReactNode }) {
  const color = STEP_COLOR[state]
  return (
    <Box component="li" sx={{ display: 'grid', gridTemplateColumns: '14px minmax(0, 1fr)', columnGap: 1.5 }}>
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Box sx={{ width: 12, height: 12, mt: '5px', flexShrink: 0, borderRadius: '50%', border: 2, borderColor: color, bgcolor: state === 'todo' ? 'transparent' : color }} />
        {!last && <Box sx={{ flex: 1, width: 2, my: 0.5, bgcolor: 'divider' }} />}
      </Box>
      <Box sx={{ minWidth: 0, pb: last ? 0 : 1.5 }}>
        <Typography variant="subtitle2" component="h3" sx={{ color: state === 'todo' ? 'text.secondary' : 'text.primary' }}>
          {title}
        </Typography>
        {children}
      </Box>
    </Box>
  )
}

// Die Neuesten sichtbar, der Rest auf Klick.
function Commits({ entries, visible = 3 }: { entries: HistoryEntry[]; visible?: number }) {
  const [all, setAll] = useState(false)
  const shown = all ? entries : entries.slice(0, visible)
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 0.5, p: 0, display: 'flex', flexDirection: 'column' }}>
      {entries.length > visible && (
        <Box component="li" sx={{ order: 1 }}>
          <Button size="small" sx={{ px: 0, minWidth: 0 }} onClick={() => setAll(!all)}>
            {all ? 'Weniger anzeigen' : `${entries.length - visible} weitere anzeigen`}
          </Button>
        </Box>
      )}
      {shown.map((entry) => (
        <Box component="li" key={entry.sha} sx={{ typography: 'body2', py: 0.25 }}>
          <ExternalLink href={entry.url}>{entry.message}</ExternalLink>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {entry.author} · {formatDate(entry.date)}
          </Typography>
        </Box>
      ))}
    </Box>
  )
}

const Hint = ({ children }: { children: ReactNode }) => (
  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
    {children}
  </Typography>
)

// Der Weg einer Aenderung als kleine Historie: im Browser, gespeichert im eigenen
// Arbeitszweig, geprueft, veroeffentlicht. Nach gruener Pruefung fuehrt das Daten-Repo
// selbst zusammen; hier wird nur darauf gewartet.
function PublishPanel({
  project,
  remote,
  errors,
  onSaved,
  onPublished,
  onDiscarded,
}: {
  project: Project
  remote: RemoteState
  errors: number
  onSaved: (draft: Draft) => void
  onPublished: () => Promise<void>
  onDiscarded: () => Promise<void>
}) {
  const { getToken, login } = useAuth()
  const { config, draft } = project
  const changed = useMemo(() => changedFiles(config, draft), [config, draft])
  const changes = useMemo(() => changedRecords(config, draft), [config, draft])
  const total = changes.reduce((sum, row) => sum + row.added + row.changed + row.removed, 0)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadedPull, setPull] = useState<PullStatus | null>(null)
  // Der Stand, fuer den vergeblich auf eine Pruefung gewartet wurde
  const [noRunFor, setNoRunFor] = useState('')
  const [justPublished, setJustPublished] = useState(false)
  const [showPublished, setShowPublished] = useState(false)
  const [log, setLog] = useState<{ head: string; saved: HistoryEntry[]; published: HistoryEntry[] } | null>(null)
  const client = useMemo(() => createClient(getToken), [getToken])
  // Ohne Arbeitszweig gibt es keinen Pull Request. Ein Ergebnis zu einem aelteren Stand
  // sagt nichts ueber den jetzigen, etwa direkt nach erneutem Speichern.
  const pull = !remote.onBranch || !loadedPull ? null : loadedPull.head === remote.head ? loadedPull : { ...loadedPull, checks: 'none' as const, mergeable: null, merged: false }
  // Bei einer Kollision startet GitHub keine Pruefung, darauf zu warten waere vergeblich.
  const waitingForStart = pull !== null && !pull.merged && pull.checks === 'none' && pull.mergeable !== false && noRunFor !== remote.head
  const unsettled = pull !== null && !pull.merged && (waitingForStart || pull.checks === 'pending' || pull.mergeable === null)
  const merged = pull?.merged === true

  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let active = true
    history(client, remote).then(
      (next) => active && setLog({ head: remote.head, ...next }),
      // Ohne Historie geht alles andere trotzdem.
      () => active && setLog(null),
    )
    return () => {
      active = false
    }
  }, [client, remote])

  useEffect(() => {
    if (!remote.onBranch) {
      return undefined
    }
    let active = true
    pullStatus(client, remote).then(
      (next) => active && setPull(next),
      () => active && setPull(null),
    )
    return () => {
      active = false
    }
  }, [client, remote])

  useEffect(() => {
    if (!unsettled || busy) {
      return undefined
    }
    let active = true
    const timer = window.setTimeout(() => {
      pullStatus(client, remote).then(
        (next) => active && setPull(next),
        // Bei einem Aussetzer von GitHub bleibt der letzte Stand stehen, und es geht weiter.
        () => active && setPull((current) => current && { ...current }),
      )
    }, POLL_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [unsettled, busy, client, remote, loadedPull])

  useEffect(() => {
    if (!waitingForStart) {
      return undefined
    }
    const timer = window.setTimeout(() => setNoRunFor(remote.head), START_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [waitingForStart, remote.head])

  // Veroeffentlicht: Ab jetzt gilt wieder main. Jeder Stand nur einmal, auch wenn das
  // Neuoeffnen die Komponente zwischendurch neu zeichnet.
  const finished = useRef('')
  useEffect(() => {
    if (!merged || finished.current === remote.head) {
      return
    }
    finished.current = remote.head
    closeBranch(client, remote)
      .then(() => {
        setJustPublished(true)
        return onPublished()
      })
      .catch((reason: Error) => setError(reason.message))
  }, [merged, client, remote, onPublished])

  const save = () =>
    run(async () => {
      setJustPublished(false)
      const files: Record<string, string> = { ...buildFiles(config, draft), [CONFIG_FILE]: configText(config) }
      const text = message.trim() || `Bearbeitung: ${changed.join(', ')}`
      const state = await saveRemote(client, remote, Object.fromEntries(changed.map((file) => [file, files[file]])), text)
      // Das Gespeicherte ist der neue Ausgangspunkt.
      onSaved(draftFromFiles(files, draft.source!.name, state, files[CONFIG_FILE]))
      setMessage('')
    })

  const publishNow = () =>
    run(async () => {
      setPull(await publish(client, remote, `Werkverzeichnis: Änderungen von ${login}`, 'Aus der Verwaltung veröffentlicht. Nach bestandener Prüfung wird automatisch zusammengeführt.'))
    })

  // Nur fuer Daten-Repos, deren Pruefung noch nicht selbst zusammenfuehrt.
  const merge = () =>
    run(async () => {
      if (pull) {
        await mergePull(client, remote, pull.number)
        await onPublished()
        setJustPublished(true)
        setPull(null)
      }
    })

  const discard = () =>
    run(async () => {
      const confirmed = window.confirm(
        `Alles in deinem Arbeitszweig ${remote.branch} Gespeicherte verwerfen${pull ? ` und Pull Request #${pull.number} schließen` : ''}? ` +
          `Auch noch nicht Gespeichertes geht verloren. Es gilt dann wieder der veröffentlichte Stand.`,
      )
      if (!confirmed) {
        return
      }
      setJustPublished(false)
      await discardRemote(client, remote)
      setPull(null)
      await onDiscarded()
    })

  const blocked = busy || merged
  const saved = log?.head === remote.head ? log.saved : []
  const published = log?.published ?? []
  const savedState: StepState = !remote.onBranch ? 'todo' : pull ? 'done' : 'active'
  const checkState: StepState = !pull ? 'todo' : pull.checks === 'failure' || pull.mergeable === false ? 'error' : pull.checks === 'success' ? 'done' : 'active'

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h6" component="h2">
          Speichern und veröffentlichen
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {remote.target.owner}/{remote.target.repo}
        </Typography>
      </Box>
      <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        <Step title={total > 0 ? `Nicht gespeichert (${total})` : 'Nicht gespeichert'} state={total > 0 ? 'error' : 'todo'}>
          {total === 0 ? (
            <Hint>Keine offenen Änderungen in diesem Browser.</Hint>
          ) : (
            <>
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5, typography: 'body2', color: 'text.secondary' }}>
                {changes.map((row) => (
                  <li key={row.label}>
                    {row.label}: {[row.added && `${row.added} neu`, row.changed && `${row.changed} geändert`, row.removed && `${row.removed} gelöscht`].filter(Boolean).join(', ')}
                  </li>
                ))}
              </Box>
              <Hint>Liegt nur in diesem Browser.</Hint>
            </>
          )}
          {changed.length > 0 && (
            <Stack spacing={1} sx={{ mt: 1 }}>
              <TextField size="small" fullWidth label="Was wurde geändert?" placeholder={`Bearbeitung: ${changed.join(', ')}`} value={message} onChange={(event) => setMessage(event.target.value)} />
              <Box>
                <Button variant="contained" size="small" disabled={blocked} onClick={save}>
                  Speichern
                </Button>
              </Box>
            </Stack>
          )}
        </Step>
        <Step title="Gespeichert, noch nicht öffentlich" state={savedState}>
          {!remote.onBranch ? (
            <Hint>Gespeichertes landet in deinem Arbeitszweig {remote.branch} und ist erst nach dem Veröffentlichen auf der Website.</Hint>
          ) : (
            <>
              <Commits entries={saved} />
              {!pull && (
                <Hint>
                  {changed.length > 0
                    ? 'Erst das noch nicht Gespeicherte speichern, dann veröffentlichen.'
                    : errors > 0
                      ? `Vor dem Veröffentlichen ${errors === 1 ? 'den Fehler' : `die ${errors} Fehler`} unten beheben.`
                      : 'Noch nicht auf der Website. Dafür jetzt veröffentlichen.'}
                </Hint>
              )}
              <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 1, flexWrap: 'wrap' }}>
                {!pull && (
                  <Button variant="contained" size="small" disabled={blocked || changed.length > 0 || errors > 0} onClick={publishNow}>
                    Veröffentlichen
                  </Button>
                )}
                <Button color="error" size="small" disabled={blocked} onClick={discard}>
                  Verwerfen
                </Button>
              </Stack>
            </>
          )}
        </Step>
        <Step title="Prüfung auf GitHub" state={checkState}>
          {!pull ? (
            <Hint>Startet beim Veröffentlichen. Ist sie bestanden, geht alles automatisch auf die Website.</Hint>
          ) : (
            <>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mt: 0.25 }}>
                {unsettled && <CircularProgress size={14} />}
                <Typography variant="body2">
                  <ExternalLink href={pull.url}>#{pull.number}</ExternalLink> {waitingForStart ? CHECK_TEXT.none : pull.checks === 'none' ? 'Keine Prüfung gestartet' : CHECK_TEXT[pull.checks]}
                </Typography>
              </Stack>
              {pull.mergeable === false ? (
                <Hint>Kollidiert mit inzwischen Veröffentlichtem. Bitte verwerfen und neu bearbeiten.</Hint>
              ) : pull.checks === 'failure' ? (
                <Hint>Im Pull Request steht, was nicht stimmt. Korrigieren und speichern, dann läuft die Prüfung neu.</Hint>
              ) : unsettled ? (
                <Hint>Danach wird automatisch veröffentlicht. Die Seite muss dafür nicht offen bleiben.</Hint>
              ) : null}
              {/* Fuehrt das Daten-Repo nicht selbst zusammen, geht es nach gruener Pruefung hier. */}
              {!unsettled && pull.checks === 'success' && pull.mergeable === true && (
                <Button variant="contained" size="small" disabled={blocked || changed.length > 0} onClick={merge} sx={{ mt: 1 }}>
                  Zusammenführen
                </Button>
              )}
            </>
          )}
        </Step>
        <Step title="Veröffentlicht" state={justPublished ? 'done' : 'todo'} last>
          {justPublished && (
            <Alert severity="success" onClose={() => setJustPublished(false)} sx={{ mt: 0.5 }}>
              Veröffentlicht. Die Website wird jetzt neu gebaut, das dauert einige Minuten.
            </Alert>
          )}
          {published.length > 0 ? (
            <>
              <Button
                size="small"
                onClick={() => setShowPublished(!showPublished)}
                aria-expanded={showPublished}
                endIcon={<ExpandMoreIcon sx={{ transform: showPublished ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />}
                sx={{ px: 0, minWidth: 0 }}
              >
                Zuletzt veröffentlicht ({published.length})
              </Button>
              <Collapse in={showPublished}>
                <Commits entries={published} visible={published.length} />
              </Collapse>
            </>
          ) : (
            <Hint>Noch nichts veröffentlicht.</Hint>
          )}
        </Step>
      </Box>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  )
}

// Nachtraeglich aendern, was erfasst wird. Einschalten geht immer, abschalten nur, solange
// keine Daten betroffen sind. Gespeichert wird wie alles andere ueber den Pull Request.
function SetupPanel({ config, draft, onConfig }: { config: Config; draft: Draft; onConfig: (next: Config) => void }) {
  const usage = useMemo(() => usageOf(draft), [draft])
  const setCatalogue = (patch: Partial<Config['catalogue']>) => onConfig({ ...config, catalogue: { ...config.catalogue, ...patch } })
  const setEntity = (key: Parameters<typeof withEntity>[1], on: boolean) => onConfig(withEntity(config, key, on))
  return (
    <Stack spacing={4}>
      <Box component="section">
        <Typography variant="h6" component="h3" sx={{ mb: 2 }}>
          Allgemein
        </Typography>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' } }}>
          <TextField size="small" label="Name des Verzeichnisses" value={config.catalogue.label} onChange={(event) => setCatalogue({ label: event.target.value })} />
          <TextField size="small" label="Kürzel" helperText="Gilt nur für neue Werke, vorhandene Nummern bleiben." value={config.catalogue.abbreviation} onChange={(event) => setCatalogue({ abbreviation: event.target.value })} />
          <TextField
            size="small"
            multiline
            minRows={3}
            label="Info-Text"
            helperText="Erscheint auf der Website unter „Über dieses Projekt“."
            value={config.catalogue.description ?? ''}
            onChange={(event) => setCatalogue({ description: event.target.value })}
            sx={{ gridColumn: '1 / -1' }}
          />
        </Box>
      </Box>
      <Box component="section">
        <Typography variant="h6" component="h3" sx={{ mb: 2 }}>
          Bausteine
        </Typography>
        <BuildingBlocksStep config={config} usage={usage} onToggle={setEntity} onMode={(expressionMode) => onConfig({ ...config, expressionMode })} />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          Die Verknüpfung von Werk und Fassung gilt nur für neue Werke.
        </Typography>
      </Box>
      <Box component="section">
        <Typography variant="h6" component="h3" sx={{ mb: 2 }}>
          Felder
        </Typography>
        <FieldsStep config={config} usage={usage} onField={(key, on) => onConfig({ ...config, fields: { ...config.fields, [key]: on } })} onEntity={setEntity} />
      </Box>
    </Stack>
  )
}

// Was die Website zeigt (display.ts). Gespeichert in baukasten.json wie die Einrichtung.
function DisplayPanel({ config, onConfig }: { config: Config; onConfig: (next: Config) => void }) {
  const toggle = (key: string, on: boolean) => {
    // Nur Ausgeschaltetes wird gespeichert, damit Neues von selbst erscheint.
    const display = Object.fromEntries(Object.entries({ ...config.display, [key]: on }).filter(([, value]) => value === false))
    onConfig({ ...config, display: Object.keys(display).length > 0 ? display : undefined })
  }
  return (
    <Stack spacing={4}>
      <Typography variant="body2" color="text.secondary">
        Was die Website zeigt. Eine Angabe erscheint nur, wenn sie hier eingeschaltet ist, die Einrichtung das Feld vorsieht und es Einträge gibt. Wirksam wird die Auswahl nach dem
        Veröffentlichen.
      </Typography>
      {DISPLAY_GROUPS.map((group) => (
        <Box component="section" key={group.id}>
          <Typography variant="h6" component="h3">
            {group.title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {group.fixed}
          </Typography>
          <Box sx={{ display: 'grid', columnGap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' } }}>
            {group.options.map((option) => {
              const available = configuredIn(config, option.requires ?? [])
              return (
                <FormControlLabel
                  key={option.key}
                  disabled={!available}
                  control={<Checkbox size="small" checked={available && config.display?.[option.key] !== false} onChange={(event) => toggle(option.key, event.target.checked)} />}
                  label={
                    available ? (
                      option.label
                    ) : (
                      <>
                        {option.label}{' '}
                        <Typography component="span" variant="caption" color="text.secondary">
                          (in der Einrichtung aus)
                        </Typography>
                      </>
                    )
                  }
                />
              )
            })}
          </Box>
        </Box>
      ))}
    </Stack>
  )
}

type EditorTab = 'daten' | 'import' | 'einrichtung' | 'darstellung' | 'export'

// Nur was beim Speichern zaehlt. Es gilt das Uebernommene, ein offenes Formular noch nicht.
function SaveChecks({ errors, onFix }: { errors: Check[]; onFix: () => void }) {
  return (
    <Stack spacing={1}>
      <Typography variant="subtitle1" component="h3">
        Prüfung
      </Typography>
      {errors.length === 0 && <Alert severity="success">Keine Fehler gefunden.</Alert>}
      <CheckList checks={errors} onFix={onFix} />
    </Stack>
  )
}

// Was beim Export nach MeLODy zu beachten ist. Das Speichern haengt nicht davon ab.
function ExportPanel({ config, draft }: { config: Config; draft: Draft }) {
  const hints = useMemo(() => runChecks(config, draft).filter((check) => check.level === 'info'), [config, draft])
  return (
    <Stack spacing={1.5}>
      <Typography variant="h6" component="h3">
        Export nach MeLODy
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Der Export läuft bei jeder Prüfung auf GitHub mit. Diese Hinweise verhindern das Speichern nicht.
      </Typography>
      {hints.length === 0 && <Alert severity="success">Keine Hinweise zum Export.</Alert>}
      <CheckList checks={hints} onFix={() => undefined} showDetails />
    </Stack>
  )
}

export function EditorPage({ setup, onName }: { setup: string; onName: (name: string) => void }) {
  const { getToken, login } = useAuth()
  const client = useMemo(() => createClient(getToken), [getToken])
  const [project, setProject] = useState<Project | null>(null)
  const [error, setError] = useState('')
  const [dropped, setDropped] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [tab, setTab] = useState<EditorTab>('daten')
  // Vom Bearbeiten-Symbol einer Detailseite: /admin?typ=works&id=...
  const [params] = useSearchParams()
  const targetType = params.get('typ')
  const targetId = params.get('id')
  const target = targetType && targetId ? { entity: targetType as EntityKey, id: targetId } : undefined

  const openProject = useCallback(async () => {
    const { files, config, state } = await openRemote(client, DEFAULT_TARGET, login)
    return projectFrom(files, config, state, setup)
  }, [client, login, setup])

  const current = useRef(project)
  useEffect(() => {
    current.current = project
  }, [project])

  // Nach dem Veroeffentlichen gilt wieder main. Was inzwischen bearbeitet, aber nicht
  // gespeichert wurde, bleibt, wenn main genau den veroeffentlichten Stand enthaelt.
  const reopenPublished = useCallback(async () => {
    const fresh = await openProject()
    const now = current.current
    if (!now || changedFiles(now.config, now.draft).length === 0) {
      setProject(fresh)
    } else if (sameBase(now.draft, fresh.draft)) {
      setProject({ config: now.config, draft: { ...now.draft, source: { ...now.draft.source!, remote: fresh.draft.source!.remote } } })
    } else {
      setProject(fresh)
      setDropped(true)
    }
  }, [openProject])

  const reopenDiscarded = useCallback(async () => {
    setProject(await openProject())
    setDropped(false)
  }, [openProject])

  // Fehler, die vor dem Veroeffentlichen behoben sein muessen. Es gilt das Uebernommene.
  const saveErrors = useMemo(() => (project ? runChecks(project.config, project.draft).filter((check) => check.level === 'error') : []), [project])

  useEffect(() => {
    let active = true
    openProject().then(
      (fresh) => {
        if (active) {
          const restored = withStored(fresh)
          setProject(restored.project)
          setDropped(restored.dropped)
          setError('')
        }
      },
      (reason: Error) => active && setError(reason.message),
    )
    return () => {
      active = false
    }
  }, [openProject, attempt])

  useEffect(() => {
    if (project) {
      writeStored(project)
    }
  }, [project])

  // Der Kopf zeigt den Namen, der im Repo steht, nicht den gerade getippten.
  const savedName = project?.draft.source?.catalog.label as string | undefined
  useEffect(() => {
    if (savedName !== undefined) {
      onName(savedName)
    }
  }, [savedName, onName])

  if (!project) {
    return (
      <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2, p: 2 }}>
        {error ? (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={() => setAttempt(attempt + 1)}>
                Erneut versuchen
              </Button>
            }
          >
            Das Verzeichnis ließ sich nicht öffnen. {error}
          </Alert>
        ) : (
          <>
            <CircularProgress size={24} />
            <Typography color="text.secondary">Daten werden geladen …</Typography>
          </>
        )}
      </Box>
    )
  }

  const { config, draft } = project
  const remote = draft.source!.remote!
  const setDraft = (next: Draft) => setProject({ config, draft: next })

  return (
    <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
      <Container maxWidth="xl" sx={{ py: 3 }}>
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: '360px minmax(0, 1fr)' }, alignItems: 'flex-start' }}>
          {/* Auf breiten Bildschirmen eine feste Spalte: oben der Weg zur Website, unten immer die
              Pruefung. Wird es eng, scrollt jeder Teil fuer sich, nie die ganze Spalte. */}
          <Paper
            variant="outlined"
            component="aside"
            sx={{ minWidth: 0, position: { lg: 'sticky' }, top: { lg: 16 }, maxHeight: { lg: 'calc(100vh - 112px)' }, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
          >
            <Box sx={{ p: 2, flex: '0 1 auto', minHeight: 0, overflow: 'auto' }}>
              {dropped && (
                <Alert severity="warning" onClose={() => setDropped(false)} sx={{ mb: 2 }}>
                  Das Verzeichnis hat sich inzwischen geändert. Nicht gespeicherte Änderungen aus diesem Browser wurden deshalb verworfen.
                </Alert>
              )}
              <PublishPanel project={project} remote={remote} errors={saveErrors.length} onSaved={setDraft} onPublished={reopenPublished} onDiscarded={reopenDiscarded} />
            </Box>
            <Divider />
            <Box sx={{ p: 2, flex: '0 1 auto', minHeight: 120, overflow: 'auto' }}>
              <SaveChecks errors={saveErrors} onFix={() => setDraft(createMissingExpressions(draft))} />
            </Box>
          </Paper>
          <Box sx={{ minWidth: 0 }}>
            <Tabs value={tab} onChange={(_, value: EditorTab) => setTab(value)} aria-label="Bereiche der Verwaltung" sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
              <Tab value="einrichtung" label="Einrichtung" />
              <Tab value="daten" label="Daten" />
              <Tab value="darstellung" label="Darstellung" />
              {/* Import und Export rechts, als Werkzeuge neben den Bereichen */}
              <Tab value="import" label="Import" icon={<FileUploadOutlinedIcon fontSize="small" />} iconPosition="start" sx={{ ml: 'auto', minHeight: 48 }} />
              <Tab value="export" label="Export" icon={<FileDownloadOutlinedIcon fontSize="small" />} iconPosition="start" sx={{ minHeight: 48 }} />
            </Tabs>
            {/* Bleiben geladen, damit ein offenes Formular oder eine Import-Vorschau den Wechsel uebersteht. */}
            <Box hidden={tab !== 'daten'}>
              <DataWorkspace config={config} draft={draft} onDraft={setDraft} showFiles={false} target={target} />
            </Box>
            <Box hidden={tab !== 'import'}>
              <ImportPanel config={config} draft={draft} onDraft={setDraft} />
            </Box>
            <Box hidden={tab !== 'einrichtung'}>
              <SetupPanel config={config} draft={draft} onConfig={(next) => setProject({ draft, config: next })} />
            </Box>
            {tab === 'darstellung' && <DisplayPanel config={config} onConfig={(next) => setProject({ draft, config: next })} />}
            {/* Nur berechnen, wenn jemand hinschaut: Bei grossen Verzeichnissen kostet das Zeit. */}
            {tab === 'export' && <ExportPanel config={config} draft={draft} />}
          </Box>
        </Box>
      </Container>
    </Box>
  )
}

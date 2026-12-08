// Speichern ins Daten-Repo ueber die GitHub-API, ohne eigenen Server.
//
// Ablauf (siehe README, Abschnitt Baukasten):
// - Jede Person arbeitet in einem eigenen Zweig redaktion/<login>. "Speichern" ist ein
//   Commit dorthin, nie auf main.
// - "Veroeffentlichen" oeffnet einen Pull Request nach main. Die Actions im Daten-Repo
//   pruefen ihn mit validate.py und dem MeLODy-Export und fuehren ihn nach gruener
//   Pruefung selbst zusammen (Job "veroeffentlichen" in pruefen.yml). Danach entfaellt
//   der Zweig, und die naechste Arbeit beginnt wieder bei main.
// - Fehlt dieser Job, etwa in einem aelteren Daten-Repo, fuehrt die Verwaltung nach
//   gruener Pruefung auf Knopfdruck zusammen.
//
// Ausnahme ist das einmalige "Abschliessen" der Einrichtung: Es schreibt direkt nach main,
// denn ob ein Verzeichnis eingerichtet ist, entscheidet die baukasten.json auf main.
//
// Die Rechte prueft GitHub. Der Token ist ein fein granularer Token nur fuer das Daten-Repo
// mit: Contents (lesen und schreiben), Pull requests (lesen und schreiben), Actions (lesen).

import { CONFIG_FILE, DATA_FILES, setupFiles } from './generate.ts'
import { GitHubError, type Client, type RemoteTarget } from './githubClient.ts'
import type { Config } from './model.ts'

export * from './githubClient.ts'

export interface RemoteState {
  target: RemoteTarget
  login: string
  branch: string
  // Der Commit, auf dem die geoeffneten Dateien beruhen
  head: string
  // Gibt es den Arbeitszweig schon? Sonst entsteht er beim ersten Speichern.
  onBranch: boolean
}

// Der Stand hat sich geaendert, seit die Dateien geoeffnet wurden.
export class ConflictError extends GitHubError {}

const workBranch = (login: string): string => `redaktion/${login.toLowerCase()}`

const repoUrl = (target: RemoteTarget) => `/repos/${target.owner}/${target.repo}`
const filePath = (target: RemoteTarget, file: string) => (target.path ? `${target.path.replace(/\/+$/, '')}/${file}` : file)

async function branchHead(client: Client, target: RemoteTarget, branch: string): Promise<string | null> {
  try {
    const ref = await client.request<{ object: { sha: string } }>('GET', `${repoUrl(target)}/git/ref/heads/${branch}`)
    return ref.object.sha
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return null
    }
    throw error
  }
}

async function publishedHead(client: Client, target: RemoteTarget): Promise<string> {
  const head = await branchHead(client, target, target.base)
  if (!head) {
    throw new GitHubError(`Der Zweig ${target.base} fehlt in ${target.owner}/${target.repo}.`, 404)
  }
  return head
}

async function readFiles(client: Client, target: RemoteTarget, head: string): Promise<Record<string, string>> {
  const texts = await Promise.all(DATA_FILES.map((file) => client.text(`${repoUrl(target)}/contents/${filePath(target, file)}?ref=${head}`)))
  return Object.fromEntries(DATA_FILES.map((file, index) => [file, texts[index]]))
}

// baukasten.json, die gemeinsame Einrichtung, falls es sie auf diesem Stand schon gibt.
async function readConfig(client: Client, target: RemoteTarget, head: string): Promise<string | undefined> {
  try {
    return (await client.text(`${repoUrl(target)}/contents/${filePath(target, CONFIG_FILE)}?ref=${head}`)).replace(/\r\n/g, '\n')
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return undefined
    }
    throw error
  }
}

// Oeffnet den eigenen Arbeitszweig, wenn es ihn gibt, sonst den veroeffentlichten Stand.
export async function openRemote(client: Client, target: RemoteTarget, login: string): Promise<{ files: Record<string, string>; config?: string; state: RemoteState }> {
  const branch = workBranch(login)
  const ownHead = await branchHead(client, target, branch)
  const head = ownHead ?? (await publishedHead(client, target))
  const [files, config] = await Promise.all([readFiles(client, target, head), readConfig(client, target, head)])
  return { files, config, state: { target, login, branch, head, onBranch: ownHead !== null } }
}

// Die abgeschlossene Einrichtung auf dem veroeffentlichten Stand; null, solange sie fehlt.
export async function readSetup(client: Client, target: RemoteTarget): Promise<string | null> {
  return (await readConfig(client, target, await publishedHead(client, target))) ?? null
}

// Schliesst die Einrichtung ab: ein Commit auf main mit baukasten.json und dem, was sich
// dadurch am Verzeichnis aendert. Vorhandene Daten bleiben unberuehrt. Gibt die
// gespeicherte Einrichtung zurueck.
export async function finishSetup(client: Client, target: RemoteTarget, login: string, config: Config): Promise<string> {
  const head = await publishedHead(client, target)
  if ((await readConfig(client, target, head)) !== undefined) {
    throw new ConflictError('Dieses Verzeichnis ist bereits eingerichtet. Bitte die Seite neu laden.', 409)
  }
  const state: RemoteState = { target, login, branch: target.base, head, onBranch: true }
  const files = setupFiles(config, await readFiles(client, target, head), state)
  try {
    await saveRemote(client, state, files, 'Einrichtung abgeschlossen')
  } catch (error) {
    if (error instanceof ConflictError) {
      throw new ConflictError(`${target.base} hat sich gerade geändert. Nichts wurde überschrieben, bitte noch einmal abschließen.`, error.status)
    }
    throw error
  }
  return files[CONFIG_FILE]
}

// Ein Commit mit allen geaenderten Dateien auf den Arbeitszweig. Hat sich der Zweig
// inzwischen bewegt, etwa durch einen zweiten Tab, wird nichts ueberschrieben.
export async function saveRemote(client: Client, state: RemoteState, files: Record<string, string>, message: string): Promise<RemoteState> {
  const url = repoUrl(state.target)
  const commit = await client.request<{ tree: { sha: string } }>('GET', `${url}/git/commits/${state.head}`)
  const tree = await client.request<{ sha: string }>('POST', `${url}/git/trees`, {
    base_tree: commit.tree.sha,
    tree: Object.entries(files).map(([file, content]) => ({ path: filePath(state.target, file), mode: '100644', type: 'blob', content })),
  })
  const created = await client.request<{ sha: string }>('POST', `${url}/git/commits`, { message, tree: tree.sha, parents: [state.head] })
  try {
    if (state.onBranch) {
      await client.request('PATCH', `${url}/git/refs/heads/${state.branch}`, { sha: created.sha, force: false })
    } else {
      await client.request('POST', `${url}/git/refs`, { ref: `refs/heads/${state.branch}`, sha: created.sha })
    }
  } catch (error) {
    if (error instanceof GitHubError && error.status === 422) {
      throw new ConflictError('Der Arbeitszweig hat sich seit dem Öffnen geändert, etwa in einem anderen Fenster. Nichts wurde überschrieben.', 422)
    }
    throw error
  }
  return { ...state, head: created.sha, onBranch: true }
}

export interface PullStatus {
  number: number
  url: string
  // Der Commit, zu dem checks gehoert
  head: string
  // null: GitHub rechnet noch
  mergeable: boolean | null
  checks: 'none' | 'pending' | 'success' | 'failure'
  // Genau dieser Stand ist zusammengefuehrt, also veroeffentlicht.
  merged: boolean
}

interface RawPull {
  number: number
  html_url: string
  mergeable: boolean | null
  merged_at?: string | null
  head: { sha: string }
}

async function openPull(client: Client, state: RemoteState): Promise<RawPull | null> {
  const pulls = await client.request<RawPull[]>('GET', `${repoUrl(state.target)}/pulls?state=open&head=${state.target.owner}:${state.branch}`)
  return pulls[0] ?? null
}

// Der Pull Request zum gespeicherten Stand: offen, oder schon zusammengefuehrt. null, wenn
// es keinen gibt.
export async function pullStatus(client: Client, state: RemoteState): Promise<PullStatus | null> {
  const listed = await openPull(client, state)
  if (!listed) {
    const closed = await client.request<RawPull[]>('GET', `${repoUrl(state.target)}/pulls?state=closed&head=${state.target.owner}:${state.branch}&sort=updated&direction=desc&per_page=5`)
    const done = closed.find((pull) => pull.merged_at && pull.head.sha === state.head)
    return done ? { number: done.number, url: done.html_url, head: done.head.sha, mergeable: true, checks: 'success', merged: true } : null
  }
  // Nur die Einzelabfrage nennt mergeable.
  const pull = await client.request<RawPull>('GET', `${repoUrl(state.target)}/pulls/${listed.number}`)
  const runs = await client.request<{ workflow_runs: { status: string; conclusion: string | null }[] }>(
    'GET',
    `${repoUrl(state.target)}/actions/runs?head_sha=${pull.head.sha}&event=pull_request`,
  )
  const list = runs.workflow_runs
  const checks: PullStatus['checks'] =
    list.length === 0
      ? 'none'
      : list.some((run) => run.status !== 'completed')
        ? 'pending'
        : list.every((run) => run.conclusion === 'success' || run.conclusion === 'skipped')
          ? 'success'
          : 'failure'
  return { number: pull.number, url: pull.html_url, head: pull.head.sha, mergeable: pull.mergeable, checks, merged: false }
}

export async function publish(client: Client, state: RemoteState, title: string, body: string): Promise<PullStatus> {
  if (!state.onBranch) {
    throw new GitHubError('Erst speichern, dann veröffentlichen.', 400)
  }
  if (!(await openPull(client, state))) {
    await client.request('POST', `${repoUrl(state.target)}/pulls`, { title, body, head: state.branch, base: state.target.base })
  }
  return (await pullStatus(client, state))!
}

// Verwirft alles Gespeicherte, das noch nicht zusammengefuehrt ist: schliesst einen offenen
// Pull Request und loescht den Arbeitszweig. Die naechste Arbeit beginnt wieder bei main.
// Hat sich der Zweig seit dem Oeffnen bewegt, etwa in einem anderen Fenster, bleibt alles.
export async function discardRemote(client: Client, state: RemoteState): Promise<void> {
  if (state.branch === state.target.base) {
    throw new GitHubError(`${state.target.base} lässt sich nicht verwerfen.`, 400)
  }
  const head = await branchHead(client, state.target, state.branch)
  if (head === null) {
    return
  }
  if (head !== state.head) {
    throw new ConflictError('Der Arbeitszweig hat sich seit dem Öffnen geändert, etwa in einem anderen Fenster. Nichts wurde verworfen, bitte neu laden.', 409)
  }
  const pull = await openPull(client, state)
  if (pull) {
    await client.request('PATCH', `${repoUrl(state.target)}/pulls/${pull.number}`, { state: 'closed' })
  }
  await client.request('DELETE', `${repoUrl(state.target)}/git/refs/heads/${state.branch}`)
}

// Nach dem Zusammenfuehren: Der Arbeitszweig entfaellt, falls die Pruefung ihn nicht schon
// geloescht hat. Ein neuerer Stand darauf bleibt.
export async function closeBranch(client: Client, state: RemoteState): Promise<void> {
  if (state.branch !== state.target.base && (await branchHead(client, state.target, state.branch)) === state.head) {
    await client.request('DELETE', `${repoUrl(state.target)}/git/refs/heads/${state.branch}`)
  }
}

export interface HistoryEntry {
  sha: string
  message: string
  author: string
  date: string
  url: string
}

interface RawCommit {
  sha: string
  html_url: string
  author: { login: string } | null
  commit: { message: string; author: { name: string; date: string } }
}

const entryOf = (raw: RawCommit): HistoryEntry => ({
  sha: raw.sha,
  message: raw.commit.message.split('\n')[0],
  author: raw.author?.login ?? raw.commit.author.name,
  date: raw.commit.author.date,
  url: raw.html_url,
})

// Was im Arbeitszweig gespeichert, aber noch nicht veroeffentlicht ist, und was zuletzt
// veroeffentlicht wurde. Jeweils das Neueste zuerst.
export async function history(client: Client, state: RemoteState, published = 5): Promise<{ saved: HistoryEntry[]; published: HistoryEntry[] }> {
  const url = repoUrl(state.target)
  const path = state.target.path ? `&path=${encodeURIComponent(state.target.path.replace(/\/+$/, ''))}` : ''
  const [compare, main] = await Promise.all([
    state.onBranch ? client.request<{ commits: RawCommit[] }>('GET', `${url}/compare/${state.target.base}...${state.head}`) : Promise.resolve({ commits: [] }),
    client.request<RawCommit[]>('GET', `${url}/commits?sha=${state.target.base}${path}&per_page=${published}`),
  ])
  return { saved: compare.commits.map(entryOf).reverse(), published: main.map(entryOf) }
}

// Fuehrt den Pull Request als ein Commit nach main und loescht den Arbeitszweig.
export async function mergePull(client: Client, state: RemoteState, number: number): Promise<void> {
  try {
    await client.request('PUT', `${repoUrl(state.target)}/pulls/${number}/merge`, { merge_method: 'squash', sha: state.head })
  } catch (error) {
    if (error instanceof GitHubError && (error.status === 405 || error.status === 409)) {
      throw new ConflictError(
        error.status === 409
          ? 'Der Pull Request enthält inzwischen einen neueren Stand. Bitte neu öffnen.'
          : 'GitHub kann nicht zusammenführen: Die Prüfung fehlt noch, oder jemand hat inzwischen dieselben Stellen veröffentlicht.',
        error.status,
      )
    }
    throw error
  }
  await client.request('DELETE', `${repoUrl(state.target)}/git/refs/heads/${state.branch}`)
}

// Der Zugang zur GitHub-API, soweit ihn schon die Anmeldung auf der oeffentlichen Seite
// braucht. Das Lesen und Speichern der Daten steht in github.ts und kommt mit dem Editor
// erst, wenn jemand die Verwaltung oeffnet.

export interface RemoteTarget {
  owner: string
  repo: string
  // Ordner mit den Datendateien, etwa "data" oder "examples"
  path: string
  // Der veroeffentlichte Stand, meist main
  base: string
}

export class GitHubError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

const env = import.meta.env ?? {}
const [defaultOwner, defaultRepo] = ((env.VITE_DATA_REPO as string | undefined) ?? 'gfbm-werkverzeichnisse/gfbm-werkverzeichnisse').split('/')

// Welches Verzeichnis der Editor bearbeitet. Beim Bauen per Umgebungsvariable anpassbar,
// denn jedes Werkverzeichnis hat sein eigenes Daten-Repo.
export const DEFAULT_TARGET: RemoteTarget = {
  owner: defaultOwner,
  repo: defaultRepo,
  path: (env.VITE_DATA_PATH as string | undefined) ?? 'examples',
  base: (env.VITE_DATA_BRANCH as string | undefined) ?? 'main',
}

// Alle Projekte eines Kontos liegen unter derselben Adresse (<owner>.github.io) und teilen
// sich damit den Browser-Speicher. Jeder Eintrag traegt deshalb das Projekt im Namen.
export const projectKey = (name: string, target: RemoteTarget = DEFAULT_TARGET): string => `${name}:${target.owner}/${target.repo}/${target.path}`

type Fetch = typeof fetch

export interface Client {
  request: <T>(method: string, url: string, body?: unknown) => Promise<T>
  text: (url: string) => Promise<string>
}

// token: der Token selbst oder eine Funktion, die ihn vor jeder Anfrage liefert und dabei
// bei Bedarf erneuert (siehe auth.tsx).
export function createClient(token: string | (() => Promise<string>), fetchImpl: Fetch = fetch, base = 'https://api.github.com'): Client {
  const send = async (method: string, url: string, body?: unknown, accept = 'application/vnd.github+json') => {
    const current = typeof token === 'string' ? token : await token()
    const response = await fetchImpl(`${base}${url}`, {
      method,
      // Der Browser wuerde GitHubs Antworten sonst eine Minute lang wiederverwenden.
      cache: 'no-store',
      headers: {
        Accept: accept,
        Authorization: `Bearer ${current}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) {
      let message = response.statusText
      try {
        message = ((await response.json()) as { message?: string }).message ?? message
      } catch {
        // Kein JSON in der Fehlermeldung.
      }
      throw new GitHubError(`GitHub: ${message} (${response.status})`, response.status)
    }
    return response
  }
  return {
    request: async <T>(method: string, url: string, body?: unknown) => {
      const response = await send(method, url, body)
      return (response.status === 204 ? undefined : await response.json()) as T
    },
    text: async (url: string) => (await send('GET', url, undefined, 'application/vnd.github.raw+json')).text(),
  }
}

export async function whoAmI(client: Client): Promise<string> {
  return (await client.request<{ login: string }>('GET', '/user')).login
}

// Die Verwaltung bekommt nur, wer auf dem Daten-Repo schreiben darf. Ohne diese Pruefung
// koennte sich jede Person mit GitHub-Konto anmelden und wuerde erst beim Speichern scheitern.
export class AccessError extends Error {}

// Liefert den Login, wenn das Konto auf dem Daten-Repo schreiben darf, sonst AccessError.
export async function checkAccess(client: Client, target: RemoteTarget = DEFAULT_TARGET): Promise<string> {
  const login = await whoAmI(client)
  const repo = `${target.owner}/${target.repo}`
  let permissions: { push?: boolean } | undefined
  try {
    permissions = (await client.request<{ permissions?: { push?: boolean } }>('GET', `/repos/${repo}`)).permissions
  } catch (reason) {
    // GitHub antwortet mit 404, wenn das Repo fuer diesen Token unsichtbar ist: privat ohne
    // Zugriff, oder die GitHub App ist dort nicht installiert.
    if (reason instanceof GitHubError && (reason.status === 404 || reason.status === 403)) {
      throw new AccessError(`Dein GitHub-Konto ${login} hat keinen Zugriff auf ${repo}. Die Redaktion kann dich dort als Collaborator eintragen.`)
    }
    throw reason
  }
  if (!permissions?.push) {
    throw new AccessError(`Dein GitHub-Konto ${login} darf ${repo} nur lesen. Für die Verwaltung braucht es Schreibrechte; die Redaktion kann dich dort als Collaborator eintragen.`)
  }
  return login
}

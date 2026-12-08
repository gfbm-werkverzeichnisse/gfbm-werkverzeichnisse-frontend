// Anmeldung mit GitHub ueber den Cloudflare Worker in worker/. Die Seite kann den Code von
// GitHub nicht selbst gegen einen Token tauschen, das macht der Worker (siehe dort).
//
// Ohne VITE_AUTH_URL beim Bauen gibt es nur die Anmeldung mit einem selbst angelegten Token.

import { projectKey } from './baukasten/githubClient.ts'

const env = import.meta.env ?? {}
export const AUTH_URL: string = ((env.VITE_AUTH_URL as string | undefined) ?? '').replace(/\/+$/, '')

// Was nach dem Anmelden im Browser liegt. Ein selbst angelegter Token hat kein Ablaufdatum
// hier, ein Token der GitHub App laeuft nach 8 Stunden ab und wird mit refreshToken erneuert.
export interface Session {
  token: string
  // Zeitpunkte in Millisekunden
  expiresAt?: number
  refreshToken?: string
  refreshExpiresAt?: number
}

const PENDING_KEY = projectKey('wv-github-login')

interface Pending {
  nonce: string
  remember: boolean
}

// Schickt den Browser zu GitHub. Zurueck geht es in die Verwaltung, wer schon dort war, etwa
// ueber das Bearbeiten-Symbol (/admin?typ=...&id=...), an genau dieselbe Stelle.
export function startGitHubLogin(remember: boolean): void {
  const nonce = crypto.randomUUID()
  window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ nonce, remember } satisfies Pending))
  const admin = `${import.meta.env.BASE_URL}admin`
  const here = window.location.pathname
  const back = here === admin || here.startsWith(`${admin}/`) ? `${window.location.origin}${here}${window.location.search}` : `${window.location.origin}${admin}`
  window.location.assign(`${AUTH_URL}/login?${new URLSearchParams({ return: back, state: nonce })}`)
}

export type Callback = { code: string; remember: boolean } | { error: string }

// Liest die Rueckkehr von GitHub aus dem Fragment und raeumt es sofort aus der Adresse.
// Gehoert der Zufallswert nicht zu einer Anmeldung, die in diesem Tab begonnen wurde, gilt
// der Code nicht: Sonst koennte eine fremde Seite jemanden unter ihrem Konto anmelden.
export function takeCallback(): Callback | null {
  const fragment = new URLSearchParams(window.location.hash.slice(1))
  const code = fragment.get('github-code')
  const failed = fragment.get('github-error')
  if (!code && !failed) {
    return null
  }
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
  let pending: Pending | null = null
  try {
    pending = JSON.parse(window.sessionStorage.getItem(PENDING_KEY) ?? 'null') as Pending | null
    window.sessionStorage.removeItem(PENDING_KEY)
  } catch {
    // Ohne Sitzungsspeicher laesst sich die Anmeldung nicht zuordnen.
  }
  if (!pending || pending.nonce !== fragment.get('github-state')) {
    return { error: 'Die Anmeldung ließ sich nicht zuordnen. Bitte noch einmal anmelden.' }
  }
  if (failed) {
    return { error: failed === 'access_denied' ? 'Die Anmeldung wurde bei GitHub abgebrochen.' : `GitHub hat die Anmeldung abgelehnt (${failed}).` }
  }
  return { code: code!, remember: pending.remember }
}

interface TokenResponse {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  refresh_token_expires_in?: number
  error?: string
  error_description?: string
}

export class LoginError extends Error {
  // GitHub nimmt den Code oder Refresh-Token nicht (mehr) an. Ein Netzfehler ist das nicht.
  rejected: boolean
  constructor(message: string, rejected: boolean) {
    super(message)
    this.rejected = rejected
  }
}

async function post(path: string, body: Record<string, string>): Promise<Session> {
  let response: Response
  try {
    response = await fetch(`${AUTH_URL}${path}`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new LoginError('Der Anmeldedienst ist nicht erreichbar.', false)
  }
  let json: TokenResponse = {}
  try {
    json = (await response.json()) as TokenResponse
  } catch {
    // Keine Antwort als JSON, etwa bei einer Stoerung.
  }
  if (!response.ok || !json.access_token) {
    const rejected = response.status === 400 && Boolean(json.error)
    throw new LoginError(json.error_description || json.error || `Anmeldedienst: Fehler ${response.status}`, rejected)
  }
  const now = Date.now()
  return {
    token: json.access_token,
    expiresAt: json.expires_in ? now + json.expires_in * 1000 : undefined,
    refreshToken: json.refresh_token,
    refreshExpiresAt: json.refresh_token_expires_in ? now + json.refresh_token_expires_in * 1000 : undefined,
  }
}

export const exchangeCode = (code: string): Promise<Session> => post('/token', { code })

export const refreshSession = (refreshToken: string): Promise<Session> => post('/refresh', { refresh_token: refreshToken })

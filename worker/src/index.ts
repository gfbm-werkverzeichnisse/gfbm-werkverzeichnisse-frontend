// Anmeldung mit GitHub fuer die Verwaltung, als Cloudflare Worker.
//
// Die Website ist statisch und kann den letzten Schritt der Anmeldung nicht selbst gehen:
// Den Code von GitHub gegen einen Token zu tauschen braucht das Client Secret der GitHub
// App, und GitHubs Endpunkt dafuer nimmt keine Aufrufe aus dem Browser an. Das erledigt
// dieser Worker, sonst nichts. Daten laufen hier nicht durch, und gespeichert wird nichts.
//
// Ablauf:
//   1. Die Seite schickt den Browser nach /login?return=<Seite>&state=<Zufall>.
//   2. Der Worker leitet weiter zu GitHub. Nach der Zustimmung kommt GitHub nach /callback.
//   3. /callback schickt den Browser mit dem einmaligen Code zurueck auf die Seite, im
//      Fragment (#github-code=...), das nie an einen Server geht.
//   4. Die Seite tauscht den Code per POST /token gegen den Token. Der Token steht so nie
//      in einer Adresse oder im Browserverlauf.
//   5. Laeuft der Token ab (GitHub App: nach 8 Stunden), holt die Seite per POST /refresh
//      einen neuen.
//
// Einstellungen (wrangler.toml und Secrets):
//   GITHUB_CLIENT_ID      Client ID der GitHub App
//   GITHUB_CLIENT_SECRET  Client Secret der GitHub App (als Secret, nie in eine Datei)
//   ALLOWED_ORIGINS       Websites, die sich anmelden duerfen, mit Komma getrennt,
//                         etwa "https://gfbm-werkverzeichnisse.github.io,http://localhost:5173"

interface Env {
  GITHUB_CLIENT_ID: string
  GITHUB_CLIENT_SECRET: string
  ALLOWED_ORIGINS: string
}

const allowedOrigins = (env: Env): string[] =>
  env.ALLOWED_ORIGINS.split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean)

// Nur zurueck auf eine der eigenen Websites, sonst koennte jede Seite sich Codes schicken lassen.
function allowedReturn(value: string | null, env: Env): URL | null {
  if (!value) {
    return null
  }
  try {
    const url = new URL(value)
    return allowedOrigins(env).includes(url.origin) ? url : null
  } catch {
    return null
  }
}

const text = (status: number, message: string) => new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

const base64url = (value: string) => btoa(String.fromCharCode(...new TextEncoder().encode(value))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromBase64url = (value: string) => new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0)))

// Was GitHub im state zurueckgibt: wohin es danach geht und der Zufallswert der Seite.
interface State {
  r: string
  s: string
}

function readState(value: string | null, env: Env): { back: URL; nonce: string } | null {
  if (!value) {
    return null
  }
  try {
    const state = JSON.parse(fromBase64url(value)) as State
    const back = allowedReturn(state.r, env)
    return back && typeof state.s === 'string' ? { back, nonce: state.s } : null
  } catch {
    return null
  }
}

// Zurueck auf die Seite, alles Wichtige im Fragment.
function backTo(back: URL, values: Record<string, string>): Response {
  const target = new URL(back)
  target.hash = new URLSearchParams(values).toString()
  return Response.redirect(target.toString(), 302)
}

function cors(request: Request, env: Env): Record<string, string> | null {
  const origin = request.headers.get('Origin')
  if (!origin || !allowedOrigins(env).includes(origin)) {
    return null
  }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

interface GitHubTokens {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  refresh_token_expires_in?: number
  error?: string
  error_description?: string
}

// Tauscht bei GitHub einen Code oder Refresh-Token. GitHub meldet Fehler mit Status 200 und
// einem Feld "error"; die Seite bekommt dann 400 mit der Begruendung.
async function exchange(params: Record<string, string>, env: Env, headers: Record<string, string>): Promise<Response> {
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'werkverzeichnis-anmeldung' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, ...params }),
  })
  const json = (response.ok ? await response.json() : { error: `github_${response.status}` }) as GitHubTokens
  const body = json.access_token
    ? {
        access_token: json.access_token,
        expires_in: json.expires_in,
        refresh_token: json.refresh_token,
        refresh_token_expires_in: json.refresh_token_expires_in,
      }
    : { error: json.error ?? 'unknown', error_description: json.error_description ?? '' }
  return new Response(JSON.stringify(body), {
    status: json.access_token ? 200 : 400,
    headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/login' && request.method === 'GET') {
      const back = allowedReturn(url.searchParams.get('return'), env)
      const nonce = url.searchParams.get('state')
      if (!back || !nonce) {
        return text(400, 'Diese Seite darf sich hier nicht anmelden.')
      }
      const github = new URL('https://github.com/login/oauth/authorize')
      github.searchParams.set('client_id', env.GITHUB_CLIENT_ID)
      github.searchParams.set('redirect_uri', `${url.origin}/callback`)
      github.searchParams.set('state', base64url(JSON.stringify({ r: back.toString(), s: nonce } satisfies State)))
      return Response.redirect(github.toString(), 302)
    }

    if (url.pathname === '/callback' && request.method === 'GET') {
      const state = readState(url.searchParams.get('state'), env)
      if (!state) {
        // So schickt GitHub auch nach dem Installieren der App hierher, ohne Anmeldung von
        // einer Seite aus. Dann gibt es nichts zu tun.
        if (!url.searchParams.get('state') && (url.searchParams.has('installation_id') || url.searchParams.has('code'))) {
          return text(200, 'Die GitHub App ist eingerichtet. Zum Anmelden die Website des Werkverzeichnisses öffnen und dort „Mit GitHub anmelden“ wählen.')
        }
        return text(400, 'Die Anmeldung kam ohne gültige Rücksprungadresse zurück.')
      }
      const code = url.searchParams.get('code')
      if (!code) {
        // Etwa wenn jemand bei GitHub "Cancel" gewaehlt hat.
        return backTo(state.back, { 'github-error': url.searchParams.get('error') ?? 'no_code', 'github-state': state.nonce })
      }
      return backTo(state.back, { 'github-code': code, 'github-state': state.nonce })
    }

    if (url.pathname === '/token' || url.pathname === '/refresh') {
      const headers = cors(request, env)
      if (!headers) {
        return text(403, 'Diese Seite darf sich hier nicht anmelden.')
      }
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers })
      }
      if (request.method !== 'POST') {
        return new Response(null, { status: 405, headers })
      }
      let body: { code?: unknown; refresh_token?: unknown }
      try {
        body = await request.json()
      } catch {
        return new Response(JSON.stringify({ error: 'bad_request' }), { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } })
      }
      if (url.pathname === '/token' && typeof body.code === 'string') {
        return exchange({ code: body.code, redirect_uri: `${url.origin}/callback` }, env, headers)
      }
      if (url.pathname === '/refresh' && typeof body.refresh_token === 'string') {
        return exchange({ grant_type: 'refresh_token', refresh_token: body.refresh_token }, env, headers)
      }
      return new Response(JSON.stringify({ error: 'bad_request' }), { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } })
    }

    return text(404, 'Hier gibt es nur die Anmeldung für die Verwaltung der Werkverzeichnisse.')
  },
}

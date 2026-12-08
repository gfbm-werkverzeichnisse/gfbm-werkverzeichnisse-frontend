// Anmeldung fuer die Verwaltung. Angemeldet ist, wer einen GitHub-Token hat, den GitHub
// annimmt, und damit auf dem Daten-Repo schreiben darf (checkAccess). Was man tatsaechlich
// darf, entscheidet weiter GitHub; die Seite selbst schuetzt nichts, sie blendet die
// Verwaltung nur ein.
//
// Zwei Wege zum Token:
// - "Mit GitHub anmelden" ueber die GitHub App und den Worker (githubLogin.ts). Der Token
//   laeuft nach 8 Stunden ab und wird vor einer Anfrage still erneuert.
// - Ein selbst angelegter, fein granularer Token, eingefuegt ins Formular.
//
// Der Token liegt im Sitzungsspeicher des Browsers und verschwindet mit dem Tab. Nur wer
// "angemeldet bleiben" waehlt, legt ihn dauerhaft auf dem Geraet ab.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AuthContext, type Auth } from './authContext.ts'
import { AccessError, checkAccess, createClient, GitHubError, projectKey } from './baukasten/githubClient.ts'
import { AUTH_URL, exchangeCode, LoginError, refreshSession, startGitHubLogin, takeCallback, type Session } from './githubLogin.ts'

const TOKEN_KEY = projectKey('wv-github-token')

// So lange vor dem Ablauf wird der Token schon erneuert.
const REFRESH_MARGIN_MS = 5 * 60 * 1000

// Nur bei "npm run dev", aus der nicht eingecheckten .env.development.local, die Vite beim
// Bauen nicht liest. VITE_GITHUB_TOKEN darf beim Bauen nie gesetzt sein: githubClient.ts liest
// import.meta.env als Ganzes, damit stuende jede VITE_-Variable im Ergebnis.
const DEV_TOKEN: string = import.meta.env.DEV ? (import.meta.env.VITE_GITHUB_TOKEN ?? '') : ''

// Frueher lag hier nur der Token als Text, heute die ganze Sitzung als JSON.
function parseSession(raw: string | null): Session | null {
  if (!raw) {
    return null
  }
  if (!raw.startsWith('{')) {
    return { token: raw }
  }
  try {
    const session = JSON.parse(raw) as Session
    return typeof session.token === 'string' && session.token ? session : null
  } catch {
    return null
  }
}

function readStored(): { session: Session | null; remember: boolean } {
  try {
    const inTab = parseSession(window.sessionStorage.getItem(TOKEN_KEY))
    if (inTab) {
      return { session: inTab, remember: false }
    }
    const kept = parseSession(window.localStorage.getItem(TOKEN_KEY))
    if (kept) {
      return { session: kept, remember: true }
    }
  } catch {
    // Ohne Browser-Speicher bleibt nur der Entwicklungs-Token.
  }
  return { session: DEV_TOKEN ? { token: DEV_TOKEN } : null, remember: false }
}

// Die Sitzung liegt immer nur an einer Stelle, auch nach einem Wechsel von dauerhaft zu Tab.
function writeStored(session: Session | null, remember: boolean) {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY)
    window.localStorage.removeItem(TOKEN_KEY)
    if (session) {
      const storage = remember ? window.localStorage : window.sessionStorage
      storage.setItem(TOKEN_KEY, JSON.stringify(session))
    }
  } catch {
    // Ohne Browser-Speicher muss man sich nach dem Neuladen neu anmelden.
  }
}

const fresh = (session: Session) => !session.expiresAt || Date.now() < session.expiresAt - REFRESH_MARGIN_MS

// Kommt der Browser gerade von GitHub zurueck, wird der Code sofort und nur einmal getauscht,
// beim Laden der Seite und nicht im Effekt: Ein Code gilt nur einmal, und React fuehrt
// Effekte beim Entwickeln doppelt aus.
const callback = typeof window === 'undefined' ? null : takeCallback()
const returning: Promise<{ session: Session; remember: boolean; login: string }> | null =
  callback && 'code' in callback
    ? exchangeCode(callback.code).then(async (session) => ({ session, remember: callback.remember, login: await checkAccess(createClient(session.token)) }))
    : null

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(readStored)
  const [session, setSession] = useState<Session | null>(initial.session)
  const [login, setLogin] = useState('')
  const [checked, setChecked] = useState(false)
  const [arriving, setArriving] = useState(returning !== null)
  const [error, setError] = useState(callback && 'error' in callback ? callback.error : '')
  // Fuer getToken, das stabil bleibt, damit die Verwaltung beim Erneuern nicht neu laedt.
  const current = useRef({ session: initial.session, remember: initial.remember })
  const refreshing = useRef<Promise<Session> | null>(null)

  const store = useCallback((next: Session | null, remember: boolean) => {
    current.current = { session: next, remember }
    writeStored(next, remember)
    setSession(next)
    if (!next) {
      setLogin('')
      setChecked(false)
    }
  }, [])

  const getToken = useCallback(async (): Promise<string> => {
    const { session: now, remember } = current.current
    if (!now) {
      throw new LoginError('Nicht angemeldet.', true)
    }
    if (fresh(now)) {
      return now.token
    }
    if (!now.refreshToken || (now.refreshExpiresAt && Date.now() > now.refreshExpiresAt)) {
      store(null, false)
      throw new LoginError('Die Anmeldung ist abgelaufen. Bitte neu anmelden.', true)
    }
    const refreshToken = now.refreshToken
    refreshing.current ??= (async () => {
      // Ein anderer Tab mit derselben dauerhaften Anmeldung kann schon erneuert haben. Jeder
      // Refresh-Token gilt nur einmal, deshalb zuerst nachsehen.
      const stored = readStored().session
      if (stored && stored.refreshToken !== refreshToken && fresh(stored)) {
        return stored
      }
      return refreshSession(refreshToken)
    })().finally(() => {
      refreshing.current = null
    })
    try {
      const next = await refreshing.current
      store(next, remember)
      return next.token
    } catch (reason) {
      if (reason instanceof LoginError && reason.rejected) {
        store(null, false)
        throw new LoginError('Die Anmeldung ist abgelaufen. Bitte neu anmelden.', true)
      }
      throw reason
    }
  }, [store])

  // Zurueck von GitHub: den getauschten Token uebernehmen.
  useEffect(() => {
    if (!returning) {
      return undefined
    }
    let active = true
    returning.then(
      (result) => {
        if (active) {
          store(result.session, result.remember)
          setLogin(result.login)
          setError('')
        }
      },
      (reason: Error) => active && setError(reason instanceof AccessError ? reason.message : `Die Anmeldung mit GitHub ist fehlgeschlagen: ${reason.message}`),
    ).finally(() => active && setArriving(false))
    return () => {
      active = false
    }
  }, [store])

  // Nach dem Neuladen: die gespeicherte Anmeldung noch einmal von GitHub bestaetigen lassen.
  // Weg kommt sie nur, wenn GitHub sie ablehnt. Bei einem Netzwerkfehler oder einer Stoerung
  // bei GitHub bleibt sie liegen und gilt beim naechsten Laden wieder.
  useEffect(() => {
    if (!session || login || arriving) {
      return undefined
    }
    let active = true
    checkAccess(createClient(getToken)).then(
      (name) => active && setLogin(name),
      (reason: unknown) => {
        if (!active) {
          return
        }
        // Rechte entzogen: abmelden und sagen, warum.
        if (reason instanceof AccessError) {
          store(null, false)
          setError(reason.message)
        } else if ((reason instanceof GitHubError && reason.status === 401) || (reason instanceof LoginError && reason.rejected)) {
          store(null, false)
        }
      },
    ).finally(() => active && setChecked(true))
    return () => {
      active = false
    }
  }, [session, login, arriving, getToken, store])

  const signIn = useCallback(
    async (token: string, remember: boolean) => {
      setError('')
      const name = await checkAccess(createClient(token))
      store({ token }, remember)
      setLogin(name)
    },
    [store],
  )

  const signInWithGitHub = useCallback((remember: boolean) => {
    setError('')
    startGitHubLogin(remember)
  }, [])

  const signOut = useCallback(() => {
    store(null, false)
    setError('')
  }, [store])

  const status: Auth['status'] = arriving ? 'checking' : session && login ? 'signedIn' : session && !checked ? 'checking' : 'signedOut'
  const value = useMemo(
    () => ({ status, login, error, getToken, signIn, signInWithGitHub: AUTH_URL ? signInWithGitHub : undefined, signOut }),
    [status, login, error, getToken, signIn, signInWithGitHub, signOut],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

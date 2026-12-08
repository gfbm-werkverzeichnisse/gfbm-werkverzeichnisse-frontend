import { createContext, useContext } from 'react'

// Anmeldung fuer die Verwaltung, bereitgestellt von AuthProvider (auth.tsx).
export interface Auth {
  // checking: eine gespeicherte Anmeldung wird geprueft oder man kommt gerade von GitHub zurueck
  status: 'checking' | 'signedOut' | 'signedIn'
  login: string
  // Warum die letzte Anmeldung nicht geklappt hat oder abgelaufen ist
  error: string
  // Der aktuelle Token, falls noetig vorher erneuert. Bleibt dieselbe Funktion, solange die
  // Seite offen ist, damit ein erneuerter Token nichts neu laden laesst.
  getToken: () => Promise<string>
  // remember: dauerhaft auf dem Geraet angemeldet bleiben statt nur im Tab
  signIn: (token: string, remember: boolean) => Promise<void>
  // Nur wenn beim Bauen ein Anmeldedienst (VITE_AUTH_URL) angegeben war
  signInWithGitHub?: (remember: boolean) => void
  signOut: () => void
}

export const AuthContext = createContext<Auth | null>(null)

export function useAuth(): Auth {
  const auth = useContext(AuthContext)
  if (!auth) {
    throw new Error('useAuth braucht einen AuthProvider.')
  }
  return auth
}

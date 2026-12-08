import { useState, type FormEvent } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Dialog from '@mui/material/Dialog'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import IconButton from '@mui/material/IconButton'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import CloseIcon from '@mui/icons-material/Close'
import GitHubIcon from '@mui/icons-material/GitHub'
import { useAuth } from '../authContext.ts'
import { DEFAULT_TARGET } from '../baukasten/githubClient.ts'
import { ExternalLink } from '../components/ExternalLink.tsx'

// Das Anmeldeformular der Redaktion, als Dialog von der Website aus und als Seite unter /admin.
// Mit Anmeldedienst steht "Mit GitHub anmelden" vorn und der Token nur noch als Ausweg darunter.
export function LoginForm({ onSignedIn }: { onSignedIn?: () => void }) {
  const { signIn, signInWithGitHub, error: authError } = useAuth()
  const [token, setToken] = useState('')
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [withToken, setWithToken] = useState(!signInWithGitHub)
  const shownError = error || authError

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    signIn(token.trim(), remember)
      .then(() => onSignedIn?.())
      .catch((reason: Error) => setError(reason.message.includes('401') ? 'GitHub kennt diesen Token nicht. Ist er abgelaufen oder falsch kopiert?' : reason.message))
      .finally(() => setBusy(false))
  }

  const github = () => {
    setBusy(true)
    setError('')
    signInWithGitHub?.(remember)
  }

  const rememberBox = (
    <FormControlLabel control={<Checkbox checked={remember} onChange={(event) => setRemember(event.target.checked)} />} label="Auf diesem Gerät angemeldet bleiben" />
  )

  const tokenForm = (
    <Box component="form" onSubmit={submit}>
      <Stack spacing={2}>
        <TextField label="GitHub-Token" type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" autoFocus={!signInWithGitHub} fullWidth />
        {!signInWithGitHub && rememberBox}
        {!signInWithGitHub && shownError && <Alert severity="error">{shownError}</Alert>}
        <Button type="submit" variant={signInWithGitHub ? 'outlined' : 'contained'} size="large" disabled={busy || !token.trim()}>
          {busy ? 'Wird geprüft …' : 'Mit Token anmelden'}
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>
        Noch keinen Token?{' '}
        <ExternalLink href="https://github.com/settings/personal-access-tokens/new">Fein granularen Token anlegen</ExternalLink>: nur für dieses Repo, mit
        Contents und Pull requests (lesen und schreiben) sowie Actions (lesen).
      </Typography>
    </Box>
  )

  return (
    <Box>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Die Verwaltung ist für die Redaktion. Anmelden kann sich, wer bei GitHub Schreibrechte auf das Daten-Repo{' '}
        <ExternalLink href={`https://github.com/${DEFAULT_TARGET.owner}/${DEFAULT_TARGET.repo}`}>
          {DEFAULT_TARGET.owner}/{DEFAULT_TARGET.repo}
        </ExternalLink>{' '}
        hat.
      </Typography>
      {signInWithGitHub ? (
        <Stack spacing={2}>
          {rememberBox}
          {shownError && <Alert severity="error">{shownError}</Alert>}
          <Button variant="contained" size="large" startIcon={<GitHubIcon />} disabled={busy} onClick={github}>
            {busy ? 'Weiter zu GitHub …' : 'Mit GitHub anmelden'}
          </Button>
          <Typography variant="body2" color="text.secondary">
            Ohne den Haken bleibt die Anmeldung nur in diesem Browser-Tab. Auf geteilten Rechnern den Haken bitte nicht setzen.
          </Typography>
          {withToken ? (
            <>
              <Divider>oder</Divider>
              {tokenForm}
            </>
          ) : (
            <Link component="button" type="button" variant="body2" onClick={() => setWithToken(true)} sx={{ alignSelf: 'flex-start' }}>
              Stattdessen mit einem eigenen Token anmelden
            </Link>
          )}
        </Stack>
      ) : (
        <>
          {tokenForm}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Ohne den Haken bleibt er nur in diesem Browser-Tab gespeichert. Auf geteilten Rechnern den Haken bitte nicht setzen.
          </Typography>
        </>
      )}
    </Box>
  )
}

export function LoginDialog({ open, onClose, onSignedIn }: { open: boolean; onClose: () => void; onSignedIn?: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
        Anmelden
        <IconButton aria-label="Schließen" onClick={onClose} size="small">
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <LoginForm
          onSignedIn={() => {
            onClose()
            onSignedIn?.()
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

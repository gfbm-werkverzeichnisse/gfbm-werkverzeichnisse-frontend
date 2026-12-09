import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useMemo, useState } from 'react'
import AddIcon from '@mui/icons-material/Add'
import CloseIcon from '@mui/icons-material/Close'
import { indexDocument, type SearchDocument } from '../search/textSearch.ts'
import { displayName, expressionLabel, normalizeLink, searchEntries, TITLE_LANGUAGES, type Draft, type PlainEntity, type Values } from './generate.ts'
import { DATE_KEYS, DATING_MODES, datingValues, FREE_MODE, parsePoint, proposedText, readDating, TEXT_KEY, type DateScheme, type Dating, type DatingMode } from './imprint.ts'
import { isPartUsable, isSubfieldActive, type Config, type EntityKey, type Input, type Part } from './model.ts'

export interface EditorContext {
  config: Config
  draft: Draft
  // Legt zu einem eingetippten Namen einen Datensatz an und liefert seine ID.
  createRecord: (entity: PlainEntity, name: string) => string
}

interface RefOption {
  id: string
  label: string
  // Gesetzt bei "Neu anlegen".
  create?: string
}

const filter = createFilterOptions<RefOption>()

// Die Treffer, dazu "neu anlegen", wenn es den getippten Namen noch nicht gibt.
const withCreate = (create: boolean | undefined) => (all: RefOption[], state: Parameters<typeof filter>[1]) => {
  const filtered = filter(all, state)
  const typed = state.inputValue.trim()
  if (create && typed && !all.some((option) => option.label === typed)) {
    filtered.push({ id: '', label: `„${typed}“ neu anlegen`, create: typed })
  }
  return filtered
}

function recordOptions(draft: Draft, entity: EntityKey): RefOption[] {
  if (entity === 'works') {
    return draft.works.map((work) => ({ id: work.id, label: displayName('works', work.values) || work.id }))
  }
  if (entity === 'expressions') {
    return []
  }
  return draft.records[entity].map((record) => ({
    id: record['@id'] as string,
    label: displayName(entity, record) || (record['@id'] as string),
  }))
}

function RefPicker({ input, label, value, onChange, context }: { input: Extract<Input, { kind: 'ref' }>; label: string; value: string | undefined; onChange: (next: string | undefined) => void; context: EditorContext }) {
  const options = recordOptions(context.draft, input.to)
  const selected = value ? (options.find((option) => option.id === value) ?? { id: value, label: value }) : null
  return (
    <Autocomplete<RefOption, false, false, false>
      size="small"
      fullWidth
      options={options}
      value={selected}
      isOptionEqualToValue={(option, other) => option.id === other.id}
      getOptionLabel={(option) => option.label}
      noOptionsText={input.create ? 'Namen tippen, um anzulegen' : 'Noch nichts angelegt'}
      filterOptions={withCreate(input.create)}
      onChange={(_, option) => {
        if (option?.create) {
          onChange(context.createRecord(input.to as PlainEntity, option.create))
        } else {
          onChange(option?.id || undefined)
        }
      }}
      renderInput={(params) => <TextField {...params} label={label} />}
    />
  )
}

function RefsPicker({ input, label, value, onChange, context }: { input: Extract<Input, { kind: 'refs' }>; label: string; value: string[]; onChange: (next: string[]) => void; context: EditorContext }) {
  const options = recordOptions(context.draft, input.to)
  const selected = value.map((id) => options.find((option) => option.id === id) ?? { id, label: id })
  return (
    <Autocomplete<RefOption, true, false, false>
      multiple
      size="small"
      fullWidth
      options={options}
      value={selected}
      isOptionEqualToValue={(option, other) => option.id === other.id}
      getOptionLabel={(option) => option.label}
      filterOptions={withCreate(input.create)}
      onChange={(_, next) => {
        onChange(next.map((option) => (option.create ? context.createRecord(input.to as PlainEntity, option.create) : option.id)))
      }}
      renderInput={(params) => <TextField {...params} label={label} />}
    />
  )
}

// Man waehlt ein Werk. Der Verweis geht auf dessen Expression, denn so verlangt es FRBR.
// Hat ein Werk mehrere, steht jede einzeln zur Wahl; ohne Expression ist es gesperrt.
interface PieceOption {
  id: string
  label: string
  // Nummern und weitere Titel, kleiner unter dem Titel
  detail: string
  document: SearchDocument
  disabled?: boolean
}

const titleTexts = (values: Values) => ((values.titles as { text?: Record<string, string> }[] | undefined) ?? []).flatMap((title) => Object.values(title.text ?? {})).filter(Boolean)
const identifierTexts = (values: Values) => ((values.identifiers as { list?: string; value?: string }[] | undefined) ?? []).map((identifier) => [identifier.list, identifier.value].filter(Boolean).join(' ')).filter(Boolean)

// Alle Fassungen aller Werke als Auswahl, durchsuchbar nach Titeln, Titelvarianten und
// Nummern wie in der Datenliste.
function pieceOptions(works: Draft['works']): PieceOption[] {
  return works.flatMap((work) => {
    const title = displayName('works', work.values) || work.id
    const numbers = identifierTexts(work.values)
    const workTitles = titleTexts(work.values)
    const index = (extra: string[]) => indexDocument([{ text: [title, ...extra].join(' '), weight: 3 }, { text: [...numbers, ...workTitles].join(' '), weight: 2 }, { text: work.id }])
    const detail = (extra: string[]) => [...numbers, ...[...workTitles, ...extra].filter((text) => text !== title)].join(' · ')
    if (work.expressions.length === 0) {
      return [{ id: `leer:${work.id}`, label: `${title} (noch keine Fassung)`, detail: detail([]), document: index([]), disabled: true }]
    }
    return work.expressions.map((expression, position) => {
      const own = titleTexts(expression.values)
      return {
        id: expression.id,
        label: position === 0 && work.expressions.length === 1 ? title : `${title}: ${expression.label || expressionLabel(`Fassung ${position + 1}`, 0, expression.values)}`,
        detail: detail(own),
        document: index(own),
      }
    })
  })
}

function PiecePicker({ label, value, onChange, context }: { label: string; value: string | undefined; onChange: (next: string | undefined) => void; context: EditorContext }) {
  const works = context.draft.works
  const options = useMemo(() => pieceOptions(works), [works])
  const selected = value ? (options.find((option) => option.id === value) ?? { id: value, label: value, detail: '', document: indexDocument([]) }) : null
  return (
    <Autocomplete
      size="small"
      fullWidth
      options={options}
      value={selected}
      getOptionDisabled={(option) => Boolean(option.disabled)}
      isOptionEqualToValue={(option, other) => option.id === other.id}
      getOptionLabel={(option) => option.label}
      filterOptions={(all, state) => searchEntries(all, state.inputValue).slice(0, 200)}
      noOptionsText={options.length === 0 ? 'Noch kein Werk gespeichert' : 'Kein Stück gefunden'}
      onChange={(_, option) => onChange(option?.id)}
      renderOption={({ key, ...props }, option) => (
        <li key={key} {...props}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2">{option.label}</Typography>
            {option.detail && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                {option.detail}
              </Typography>
            )}
          </Box>
        </li>
      )}
      slotProps={{
        // Hoeher und breiter als das Feld, damit lange Titel und viele Treffer Platz haben
        listbox: { sx: { maxHeight: 'min(60vh, 560px)' } },
        popper: { placement: 'bottom-start', sx: { minWidth: 'min(560px, 90vw)' } },
      }}
      renderInput={(params) => <TextField {...params} label={label} placeholder="Titel oder Nummer" />}
    />
  )
}

function TitleRow({ value, label, onChange, onRemove }: { value: Record<string, string>; label: string; onChange: (next: Record<string, string>) => void; onRemove?: () => void }) {
  const [language = '@none', text = ''] = Object.entries(value)[0] ?? []
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <TextField
        select
        size="small"
        label="Sprache"
        value={language}
        onChange={(event) => onChange({ [event.target.value]: text })}
        sx={{ width: 96, flexShrink: 0 }}
      >
        <MenuItem value="@none">ohne</MenuItem>
        {TITLE_LANGUAGES.map((code) => (
          <MenuItem key={code} value={code}>
            {code}
          </MenuItem>
        ))}
      </TextField>
      <TextField size="small" fullWidth label={label} value={text} onChange={(event) => onChange({ [language]: event.target.value })} />
      {onRemove && (
        <IconButton size="small" aria-label={`${label} entfernen`} onClick={onRemove}>
          <CloseIcon fontSize="small" />
        </IconButton>
      )}
    </Stack>
  )
}

function usableParts(parts: Part[], context: EditorContext, entity: EntityKey, field: Part): Part[] {
  return parts.filter((part) => isPartUsable(context.config, part) && isSubfieldActive(context.config, entity, field, part))
}

export function FieldEditor({ part, entity, field, value, onChange, context }: { part: Part; entity: EntityKey; field: Part; value: unknown; onChange: (next: unknown) => void; context: EditorContext }) {
  const { input, label } = part
  switch (input.kind) {
    case 'text':
      if (input.suggest) {
        return (
          <Autocomplete<string, false, true, true>
            freeSolo
            disableClearable
            size="small"
            fullWidth
            options={input.suggest}
            value={(value as string) ?? ''}
            onChange={(_, next) => onChange(next)}
            onInputChange={(_, next, reason) => {
              if (reason === 'input') {
                onChange(next)
              }
            }}
            renderInput={(params) => <TextField {...params} label={label} placeholder={input.placeholder} />}
          />
        )
      }
      return (
        <TextField
          size="small"
          fullWidth
          multiline={input.multiline}
          minRows={input.multiline ? 2 : undefined}
          label={label}
          placeholder={input.placeholder}
          value={(value as string) ?? ''}
          onChange={(event) => onChange(event.target.value)}
        />
      )
    case 'number':
      return (
        <TextField
          size="small"
          fullWidth
          type="number"
          label={label}
          value={(value as number | string) ?? ''}
          slotProps={{ htmlInput: { min: 1 } }}
          onChange={(event) => onChange(event.target.value)}
        />
      )
    case 'date':
      return (
        <TextField
          size="small"
          fullWidth
          type="date"
          label={label}
          value={(value as string) ?? ''}
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => onChange(event.target.value)}
        />
      )
    case 'link':
      // Beim Verlassen ergaenzt: https:// vor www., Leerzeichen kodiert
      return (
        <TextField
          size="small"
          fullWidth
          type="url"
          label={label}
          placeholder="https://…"
          value={(value as string) ?? ''}
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => event.target.value.trim() && onChange(normalizeLink(event.target.value))}
        />
      )
    case 'select':
      return (
        <TextField select size="small" fullWidth label={label} value={(value as string) ?? ''} onChange={(event) => onChange(event.target.value)}>
          <MenuItem value="">
            <em>keine Angabe</em>
          </MenuItem>
          {input.options.map((option) => (
            <MenuItem key={option.value} value={option.value}>
              {option.label}
            </MenuItem>
          ))}
        </TextField>
      )
    case 'strings':
    case 'links':
      return (
        <Autocomplete
          multiple
          freeSolo
          autoSelect
          size="small"
          options={[]}
          value={(value as string[]) ?? []}
          onChange={(_, next) => onChange(input.kind === 'links' ? next.map(normalizeLink) : next)}
          renderInput={(params) => (
            <TextField
              {...params}
              label={label}
              placeholder={input.kind === 'links' ? 'https://… und Eingabetaste' : (input.placeholder ?? 'Text und Eingabetaste')}
            />
          )}
        />
      )
    case 'terms': {
      const selected = input.options.filter((option) => ((value as string[]) ?? []).includes(option.value))
      return (
        <Autocomplete
          multiple
          size="small"
          options={input.options}
          value={selected}
          isOptionEqualToValue={(option, other) => option.value === other.value}
          getOptionLabel={(option) => option.label}
          onChange={(_, next) => onChange(next.map((option) => option.value))}
          renderInput={(params) => <TextField {...params} label={label} />}
        />
      )
    }
    case 'ref':
      return <RefPicker input={input} label={label} value={value as string | undefined} onChange={onChange} context={context} />
    case 'refs':
      return <RefsPicker input={input} label={label} value={(value as string[]) ?? []} onChange={onChange} context={context} />
    case 'piece':
      return <PiecePicker label={label} value={value as string | undefined} onChange={onChange} context={context} />
    case 'langText':
      return <TitleRow label={label} value={(value as Record<string, string>) ?? {}} onChange={onChange} />
    case 'titles': {
      const rows = (value as { text: Record<string, string> }[] | undefined) ?? [{ text: {} }]
      const canAdd = input.max === undefined || rows.length < input.max
      return (
        <Stack spacing={1}>
          {rows.map((row, index) => (
            <TitleRow
              key={index}
              label={input.typed ? (index === 0 ? 'Haupttitel' : 'Titelvariante') : label}
              value={row.text ?? {}}
              onChange={(text) => onChange(rows.map((other, position) => (position === index ? { text } : other)))}
              onRemove={index > 0 ? () => onChange(rows.filter((_, position) => position !== index)) : undefined}
            />
          ))}
          {canAdd && (
            <Button size="small" startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} onClick={() => onChange([...rows, { text: { [Object.keys(rows[0]?.text ?? {})[0] ?? '@none']: '' } }])}>
              {input.typed ? 'Titelvariante ergänzen' : 'Titel ergänzen'}
            </Button>
          )}
        </Stack>
      )
    }
    case 'object': {
      // Eine aeltere Datierung als blosser Text gilt als Beschreibung.
      const object = typeof value === 'string' ? { description: value } : ((value as Values) ?? {})
      if (input.editor) {
        return <DatingEditor scheme={input.editor === 'imprint' ? 'publication' : 'melody'} parts={usableParts(input.parts, context, entity, field)} entity={entity} field={field} value={object} onChange={onChange} context={context} />
      }
      return (
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fit, minmax(160px, 1fr))' } }}>
          {usableParts(input.parts, context, entity, field).map((child) => (
            <FieldEditor
              key={child.key}
              part={child}
              entity={entity}
              field={field}
              value={object[child.key]}
              onChange={(next) => onChange({ ...object, [child.key]: next })}
              context={context}
            />
          ))}
        </Box>
      )
    }
    case 'rows': {
      const rows = (value as Values[]) ?? []
      const parts = usableParts(input.parts, context, entity, field)
      return (
        <Stack spacing={1}>
          {rows.map((row, index) => (
            <Stack key={index} direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
              <Box sx={{ flex: 1, minWidth: 0, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fit, minmax(130px, 1fr))' } }}>
                {parts.map((child) => (
                  <FieldEditor
                    key={child.key}
                    part={child}
                    entity={entity}
                    field={field}
                    value={row[child.key]}
                    onChange={(next) => onChange(rows.map((other, position) => (position === index ? { ...other, [child.key]: next } : other)))}
                    context={context}
                  />
                ))}
              </Box>
              <IconButton size="small" aria-label="Zeile entfernen" onClick={() => onChange(rows.filter((_, position) => position !== index))}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>
          ))}
          <Button size="small" startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} onClick={() => onChange([...rows, { ...input.defaults }])}>
            {input.addLabel}
          </Button>
        </Stack>
      )
    }
    case 'auto':
      return (
        <Typography variant="body2" color="text.secondary">
          Wird automatisch gesetzt.
        </Typography>
      )
  }
}

// Datumseingabe wie im MeLODy-Editor, siehe imprint.ts: einzelnes Datum oder Zeitraum, der
// Text wie in der Literatur und die uebrigen Teile (Sicherheit; bei Erscheinungsangaben Ort
// und Verlag). Nur bei "Eigene Angabe", fuer Daten, die in keine Form passen, tippt man
// die gespeicherten Felder selbst.
function DatingEditor({ scheme, parts, entity, field, value, onChange, context }: { scheme: DateScheme; parts: Part[]; entity: EntityKey; field: Part; value: Values; onChange: (next: unknown) => void; context: EditorContext }) {
  const keys = DATE_KEYS[scheme]
  // Die Eingabe merkt sich auch Unfertiges, etwa ein halb getipptes Datum.
  const [dating, setDating] = useState<Dating>(() => readDating(Object.fromEntries(keys.map((key) => [key, value[key] as string | undefined])), scheme))
  const [offerFree] = useState(() => dating.mode === 'free')
  const update = (next: Dating) => {
    // Der Text folgt den Daten, solange niemand ihn selbst geaendert hat.
    const followed = dating.text.trim() === '' || dating.text === proposedText(dating) ? { ...next, text: proposedText(next) || next.text } : next
    setDating(followed)
    const built = datingValues(followed, scheme)
    if (built) {
      onChange({ ...value, ...built })
    }
  }
  const renderPart = (part: Part) => <FieldEditor key={part.key} part={part} entity={entity} field={field} value={value[part.key]} onChange={(next) => onChange({ ...value, [part.key]: next })} context={context} />
  // Jahr, Monat.Jahr oder Tag.Monat.Jahr
  const date = (key: 'from' | 'to', label: string, help?: string) => {
    const invalid = dating[key].trim() !== '' && !parsePoint(dating[key])
    return (
      <TextField
        size="small"
        fullWidth
        label={label}
        placeholder="1560 · 3.1560 · 12.3.1560"
        value={dating[key]}
        error={invalid}
        helperText={invalid ? 'Jahr, Monat.Jahr oder Tag.Monat.Jahr' : help}
        slotProps={{ htmlInput: { inputMode: 'decimal' } }}
        onChange={(event) => update({ ...dating, [key]: event.target.value })}
      />
    )
  }
  const mode = dating.mode
  const textPart = parts.find((part) => part.key === TEXT_KEY[scheme])
  // Bei "Eigene Angabe" die Datumsfelder; Beginn und Ende eines MeLODy-Datums nur, wenn
  // schon etwas darin steht, denn die Eingabe erzeugt sie nie.
  const freeParts = parts.filter((part) => keys.includes(part.key) && part.key !== TEXT_KEY[scheme] && (scheme === 'publication' || !['startDate', 'endDate'].includes(part.key) || value[part.key]))
  return (
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fit, minmax(160px, 1fr))' } }}>
      <TextField select size="small" fullWidth label="Datum" value={mode} onChange={(event) => update({ ...dating, mode: event.target.value as DatingMode })}>
        <MenuItem value="">
          <em>keine Angabe</em>
        </MenuItem>
        {[...DATING_MODES, ...(offerFree ? [FREE_MODE] : [])].map((option) => (
          <MenuItem key={option.value} value={option.value}>
            {option.label}
          </MenuItem>
        ))}
      </TextField>
      {mode === 'single' && date('from', 'Datum')}
      {mode === 'range' && (
        <>
          {date('from', 'Von')}
          {date('to', 'Bis', 'leer lassen, wenn offen')}
        </>
      )}
      {mode !== '' && textPart && (
        <TextField
          size="small"
          fullWidth
          label="Wie in der Literatur"
          placeholder="um 1601"
          value={dating.text}
          onChange={(event) => {
            const next = { ...dating, text: event.target.value }
            setDating(next)
            const built = mode === 'free' ? { [TEXT_KEY[scheme]]: event.target.value || undefined } : datingValues(next, scheme)
            if (built) {
              onChange({ ...value, ...built })
            }
          }}
        />
      )}
      {mode === 'free' && freeParts.map(renderPart)}
      {parts.filter((part) => !keys.includes(part.key)).map(renderPart)}
    </Box>
  )
}

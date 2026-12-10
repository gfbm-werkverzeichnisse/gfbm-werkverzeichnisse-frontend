import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Chip from '@mui/material/Chip'
import IconButton from '@mui/material/IconButton'
import Paper from '@mui/material/Paper'
import Popover from '@mui/material/Popover'
import Stack from '@mui/material/Stack'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import SubdirectoryArrowRightIcon from '@mui/icons-material/SubdirectoryArrowRight'
import {
  DataGrid,
  type GridColDef,
  type GridRenderCellParams,
  type GridRowParams,
  type GridSortModel,
} from '@mui/x-data-grid'
import { SiglumChip } from '../components/SiglumChip.tsx'
import { SourceChip } from '../components/SourceChip.tsx'
import { AuthorOrSourceText } from '../helpers.tsx'
import type { Work } from '../types.ts'
import {
  catalogue,
  compareNatural,
  formatCitation,
  getParts,
  getPerson,
  getWorkSources,
  isBaseWork,
  textAuthorLabels,
  workLink,
  works,
  type TextAuthorLabel,
} from '../catalogueData.ts'
import { collectDistinct, hasActiveFilters, searchWorks, type WorksFilters } from '../search/filterWorks.ts'
import { Highlight } from '../search/Highlight.tsx'
import { WorksGridToolbar } from '../search/WorksGridToolbar.tsx'
import { WorksSearchBar } from '../search/WorksSearchBar.tsx'
import { displayed, shown } from '../siteFields.ts'

interface Siglum {
  siglum: string
  link: string | null
}

interface Row {
  id: string
  number: string
  title: string
  genres: string
  instrumentation: string
  dateCreated: string
  voiceCounts: string
  prints: string
  printSigla: { siglum: string; earliest: boolean }[]
  textAuthorOrSource: string
  textAuthors: TextAuthorLabel[]
  textSources: string[]
  editions: string
  languages: string
  siglaText: string
  sigla: Siglum[]
  isPart: boolean
  // Treffer der aktiven Suche/Filter. Basiswerke, die nur als Rahmen fuer
  // einen passenden Teil erscheinen, sind keine Treffer.
  isMatch: boolean
  work: Work
  // Anzahl der in der Tabelle zugeordneten Teile (nur Basiswerke)
  partCount: number
  expanded: boolean
}

// Von Hand auf- oder zugeklappte Gruppen, je Gesamtwerk (@id), siehe WorksPage.
const expandedOverrides = new Map<string, boolean>()

// Hat ein Werk Textdichter und Textprovenienz, stehen beide nebeneinander.
function formatTextAuthorOrSource(work: Work): string {
  const authors = textAuthorLabels(work)
    .map((author) => author.name)
    .join(', ')
  const sources = work.textSources.join(', ')
  if (authors && sources) {
    return `${authors} / ${sources}`
  }
  return authors || sources
}

// Die Bibliothekssigel der Handschriften eines Werks, je mit dem ersten
// Katalog-Link. Fuer die Uebersicht genuegt ein Vorkommen je Sigel.
function manuscriptSigla(work: Work): Siglum[] {
  const links = new Map<string, string | null>()
  for (const { source } of getWorkSources(work)) {
    if (source.kind !== 'manuscript') {
      continue
    }
    for (const item of source.items) {
      if (!item.librarySiglum) {
        continue
      }
      const existing = links.get(item.librarySiglum)
      if (existing === undefined || (!existing && item.links[0])) {
        links.set(item.librarySiglum, item.links[0] ?? null)
      }
    }
  }
  return Array.from(links.entries())
    .map(([siglum, link]) => ({ siglum, link }))
    .sort((a, b) => a.siglum.localeCompare(b.siglum))
}

// Sigel in den Uebersichtsspalten, siehe SiglumChip und SourceChip.
const VISIBLE_SIGLA = 1
const SIGLUM_CHIP_MAX_WIDTH = 76

// Das erste Sigel als Chip, alle weiteren hinter "+N". stopPropagation, damit der
// Klick nicht zur Detailseite fuehrt.
function SiglaCell<T extends { siglum: string }>({
  sigla,
  renderChip,
}: {
  sigla: T[]
  renderChip: (entry: T) => ReactNode
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  if (sigla.length === 0) {
    return null
  }
  const hidden = sigla.length - VISIBLE_SIGLA
  return (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', height: '100%', minWidth: 0, overflow: 'hidden' }}>
      {sigla.slice(0, VISIBLE_SIGLA).map((entry) => (
        <span key={entry.siglum}>{renderChip(entry)}</span>
      ))}
      {hidden > 0 && (
        <>
          <Chip
            size="small"
            variant="outlined"
            clickable
            label={`+${hidden}`}
            icon={<ExpandMoreIcon />}
            sx={{ flexShrink: 0, '& .MuiChip-icon': { order: 2, mr: 0.5, ml: -0.5 } }}
            onClick={(event) => {
              event.stopPropagation()
              setAnchor(event.currentTarget)
            }}
          />
          <Popover
            open={Boolean(anchor)}
            anchorEl={anchor}
            onClose={(event: object) => {
              ;(event as Event).stopPropagation?.()
              setAnchor(null)
            }}
            onClick={(event) => event.stopPropagation()}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          >
            <Stack direction="row" spacing={0.5} useFlexGap sx={{ p: 1.5, maxWidth: 320, flexWrap: 'wrap' }}>
              {sigla.map((entry) => (
                <span key={entry.siglum}>{renderChip(entry)}</span>
              ))}
            </Stack>
          </Popover>
        </>
      )}
    </Stack>
  )
}

// Spalten nur fuer das, was die Einrichtung vorsieht und in den Daten vorkommt (siteFields.ts):
// bei Lasso Stimmen, Textdichter und Ausgaben, bei Instrumentalmusik Gattung, Besetzung und
// Entstehung.
// Dazu die Darstellung aus der Verwaltung (display.ts).
const SHOWN_COLUMNS: Partial<Record<keyof Row, boolean>> = {
  genres: shown.genres && displayed('columns.genres'),
  instrumentation: shown.instrumentation && displayed('columns.instrumentation'),
  dateCreated: shown.dateCreated && displayed('columns.dateCreated'),
  voiceCounts: shown.voices && displayed('columns.voiceCounts'),
  prints: shown.prints && displayed('columns.prints'),
  textAuthorOrSource: (shown.textAuthors || shown.textSources) && displayed('columns.textAuthorOrSource'),
  editions: shown.editions && displayed('columns.editions'),
  languages: shown.languages && displayed('columns.languages'),
  siglaText: shown.manuscripts && displayed('columns.siglaText'),
}

function createColumns(onToggle: (workId: string) => void, query: string): GridColDef<Row>[] {
  return allColumns(onToggle, query).filter((column) => SHOWN_COLUMNS[column.field as keyof Row] !== false)
}

function allColumns(onToggle: (workId: string) => void, query: string): GridColDef<Row>[] {
  return [
  {
    field: 'number',
    headerName: catalogue.catalogueAbbreviation,
    width: 130,
    sortComparator: compareNatural,
    renderCell: (params: GridRenderCellParams<Row>) => {
      const row = params.row
      return (
        <Stack direction="row" sx={{ alignItems: 'center', height: '100%', pl: row.isPart ? 3.5 : 0 }}>
          {row.isPart ? (
            <SubdirectoryArrowRightIcon sx={{ fontSize: 16, mr: 0.5, color: 'text.disabled' }} />
          ) : row.partCount > 0 ? (
            <IconButton
              size="small"
              aria-label={row.expanded ? 'Teile einklappen' : 'Teile ausklappen'}
              aria-expanded={row.expanded}
              onClick={(event) => {
                event.stopPropagation()
                onToggle(row.id)
              }}
              sx={{ mr: 0.5, border: 1, borderColor: 'text.secondary', color: 'text.primary', width: 26, height: 26 }}
            >
              <ExpandMoreIcon
                fontSize="small"
                sx={{ transform: row.expanded ? 'none' : 'rotate(-90deg)', transition: 'transform 0.15s' }}
              />
            </IconButton>
          ) : (
            <span style={{ width: 32, flexShrink: 0 }} />
          )}
          <span>
            <Highlight text={row.number} query={query} />
          </span>
        </Stack>
      )
    },
  },
  {
    field: 'title',
    headerName: 'Werktitel',
    // Titel und Textdichter teilen sich den freien Platz, die uebrigen Spalten
    // sind fest und knapp, damit die Tabelle in die Fensterbreite passt.
    // Abgeschnittene Titel stehen vollstaendig im Tooltip.
    flex: 1,
    minWidth: 160,
    maxWidth: 300,
    renderCell: (params: GridRenderCellParams<Row>) => (
      <Box
        component="span"
        title={params.row.title}
        sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      >
        <Highlight text={params.row.title} query={query} />
      </Box>
    ),
  },
  {
    field: 'genres',
    headerName: 'Gattung',
    width: 150,
    renderCell: (params: GridRenderCellParams<Row>) => <Highlight text={params.row.genres} query={query} />,
  },
  {
    field: 'instrumentation',
    headerName: 'Besetzung',
    flex: 1,
    minWidth: 140,
    maxWidth: 260,
    renderCell: (params: GridRenderCellParams<Row>) => (
      <Box component="span" title={params.row.instrumentation} sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {params.row.instrumentation}
      </Box>
    ),
  },
  { field: 'dateCreated', headerName: 'Entstehung', width: 120 },
  { field: 'voiceCounts', headerName: 'Stimmen', width: 80 },
  {
    field: 'prints',
    headerName: 'Drucke',
    minWidth: 170,
    // Wie bei den Handschriften: der Zellwert bleibt die Sigel-Liste als Text
    // (Sortierung, Export), angezeigt werden Chips.
    renderCell: (params: GridRenderCellParams<Row>) => (
      <SiglaCell
        sigla={params.row.printSigla}
        renderChip={(entry) => (
          <SourceChip siglum={entry.siglum} earliest={entry.earliest} maxWidth={SIGLUM_CHIP_MAX_WIDTH} />
        )}
      />
    ),
  },
  {
    field: 'textAuthorOrSource',
    headerName: shown.textAuthors && shown.textSources ? 'Textdichter / Textprovenienz' : shown.textAuthors ? 'Textdichter' : 'Textprovenienz',
    flex: 1,
    minWidth: 140,
    // Der Zellwert bleibt Text fuer Sortierung und Export, angezeigt werden dazu die Badges.
    renderCell: (params: GridRenderCellParams<Row>) => (
      <AuthorOrSourceText authors={params.row.textAuthors} sources={params.row.textSources} highlight={query} />
    ),
  },
  {
    field: 'editions',
    headerName: 'Ausgaben',
    width: 170,
    renderCell: (params: GridRenderCellParams<Row>) => (
      <Highlight text={params.row.editions} query={query} />
    ),
  },
  {
    field: 'languages',
    headerName: 'Sprache',
    width: 105,
    renderCell: (params: GridRenderCellParams<Row>) => <Highlight text={params.row.languages} query={query} />,
  },
  {
    field: 'siglaText',
    headerName: 'Handschriften',
    minWidth: 170,
    renderCell: (params: GridRenderCellParams<Row>) => (
      <SiglaCell
        sigla={params.row.sigla}
        renderChip={(entry) => (
          <SiglumChip siglum={entry.siglum} link={entry.link} maxWidth={SIGLUM_CHIP_MAX_WIDTH} />
        )}
      />
    ),
  },
  ]
}

interface WorksPageProps {
  filters: WorksFilters
  onFiltersChange: (filters: WorksFilters) => void
}

export function WorksPage({ filters, onFiltersChange }: WorksPageProps) {
  const navigate = useNavigate()

  const authorOptions = useMemo(
    () =>
      collectDistinct(works, (work) => work.textAuthors).sort((a, b) =>
        (getPerson(a)?.preferredName ?? a).localeCompare(getPerson(b)?.preferredName ?? b, 'de'),
      ),
    [],
  )
  const voiceCountOptions = useMemo(
    () => collectDistinct(works, (work) => work.voiceCounts).sort((a, b) => a - b),
    [],
  )

  const languageOptions = useMemo(
    () => collectDistinct(works, (work) => work.languages).sort((a, b) => a.localeCompare(b, 'de')),
    [],
  )

  const { works: filteredWorks, scores } = useMemo(() => searchWorks(works, filters), [filters])

  const filtering = hasActiveFilters(filters)

  // Von Hand auf- oder zugeklappte Gruppen (Gesamtwerk -> offen?). Ohne Eintrag
  // gilt: bei aktiver Suche offen, sonst zu. Der Zustand liegt zusaetzlich auf
  // Modulebene, weil die Seite beim Wechsel zur Detailansicht und zurueck neu
  // gemountet wird und die Gruppen sonst jedes Mal zuklappen wuerden.
  const [overrides, setOverrides] = useState(() => new Map(expandedOverrides))
  // Ohne gewaehlte Spalte: bei aktiver Volltextsuche nach Relevanz, sonst
  // nach Nummer. Ein dritter Klick auf eine Spaltenkopf kehrt dorthin zurueck.
  const [sortModel, setSortModel] = useState<GridSortModel>([])

  const rows = useMemo<Row[]>(() => {
    const matchedIds = new Set(filteredWorks.map((work) => work['@id']))
    const matchedParts = new Map<string, Work[]>()
    for (const work of filteredWorks) {
      if (work.isPartOf) {
        matchedParts.set(work.isPartOf, [...(matchedParts.get(work.isPartOf) ?? []), work])
      }
    }

    const toRow = (work: Work, extra: Partial<Row>): Row => {
      const sigla = manuscriptSigla(work)
      const printContents = getWorkSources(work).filter(({ source }) => source.kind !== 'manuscript')
      const printSigla = Array.from(new Set(printContents.map(({ source }) => source.siglum)))
      return {
        id: work['@id'],
        number: work.number,
        title: work.title,
        genres: work.genres.join(', '),
        instrumentation: work.expression?.instrumentation ?? '',
        dateCreated: work.expression?.dateCreated ?? '',
        voiceCounts: work.voiceCounts.join(', '),
        prints: printSigla.join(', '),
        printSigla: printSigla.map((siglum) => ({
          siglum,
          earliest: printContents.some((item) => item.source.siglum === siglum && item.isEarliestPrint),
        })),
        textAuthorOrSource: formatTextAuthorOrSource(work),
        textAuthors: textAuthorLabels(work),
        textSources: work.textSources,
        editions: work.citations.map(formatCitation).join('; '),
        languages: work.languages.join(', '),
        siglaText: sigla.map((entry) => entry.siglum).join(', '),
        sigla,
        isPart: !isBaseWork(work),
        isMatch: filtering && matchedIds.has(work['@id']),
        work,
        partCount: 0,
        expanded: false,
        ...extra,
      }
    }

    // Teile erscheinen nur unter ihrem Basiswerk. Passt bei einer Suche nur ein
    // Teil, wird sein Basiswerk als Kontext mit angezeigt.
    const baseRows = works
      .filter(
        (work) =>
          isBaseWork(work) && (matchedIds.has(work['@id']) || matchedParts.has(work['@id'])),
      )
      .map((work) => {
        const parts = filtering ? (matchedParts.get(work['@id']) ?? []) : getParts(work)
        const expanded = overrides.get(work['@id']) ?? (filtering && parts.length > 0)
        const row = toRow(work, {
          partCount: parts.length,
          expanded,
        })
        return { parts, expanded, row }
      })

    // Sortiert wird nur auf Ebene der Basiswerke (sortingMode="server"), damit
    // die Teile immer direkt unter ihrem Basiswerk stehen bleiben.
    // Ein Basiswerk zaehlt mit dem besten Treffer unter sich und seinen Teilen.
    const sort = sortModel[0]
    if (sort?.sort) {
      const direction = sort.sort === 'desc' ? -1 : 1
      const field = sort.field as keyof Row
      baseRows.sort((a, b) => direction * compareNatural(String(a.row[field] ?? ''), String(b.row[field] ?? '')))
    } else if (scores.size > 0) {
      const score = ({ row, parts }: (typeof baseRows)[number]) =>
        Math.max(scores.get(row.id) ?? 0, ...parts.map((part) => scores.get(part['@id']) ?? 0))
      baseRows.sort((a, b) => score(b) - score(a) || compareNatural(a.row.number, b.row.number))
    } else {
      baseRows.sort((a, b) => compareNatural(a.row.number, b.row.number))
    }

    return baseRows.flatMap(({ parts, expanded, row }) => [
      row,
      // Teile stehen bereits in Katalogreihenfolge (hasPart bzw. works).
      ...(expanded ? parts.map((part) => toRow(part, {})) : []),
    ])
  }, [filteredWorks, scores, filtering, overrides, sortModel])

  const toggleGroup = useCallback(
    (workId: string) => {
      const row = rows.find((candidate) => candidate.id === workId)
      setOverrides((current) => {
        const next = new Map(current)
        next.set(workId, !(row?.expanded ?? false))
        expandedOverrides.clear()
        next.forEach((value, key) => expandedOverrides.set(key, value))
        return next
      })
    },
    [rows],
  )

  const columns = useMemo(() => createColumns(toggleGroup, filters.query), [toggleGroup, filters.query])

  // Teile haben keine eigene Detailseite: ein Klick fuehrt zum Basiswerk, das
  // den Teil in seiner Teile-Tabelle hervorhebt und dorthin scrollt.
  const handleRowClick = (params: GridRowParams<Row>) => {
    const link = workLink(params.row.work)
    navigate(link.to, { state: link.state })
  }

  return (
    <Container
      maxWidth="xl"
      sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', py: { xs: 1.5, sm: 2 } }}
    >
      <WorksSearchBar
        filters={filters}
        onFiltersChange={onFiltersChange}
        authorOptions={authorOptions}
        voiceCountOptions={voiceCountOptions}
        languageOptions={languageOptions}
      />
      <Paper variant="outlined" sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <DataGrid
          rows={rows}
          columns={columns}
          showToolbar
          slots={{ toolbar: WorksGridToolbar }}
          slotProps={{ toolbar: { works: filteredWorks } }}
          sortingMode="server"
          sortModel={sortModel}
          onSortModelChange={setSortModel}
          initialState={{ pagination: { paginationModel: { pageSize: 100 } } }}
          pageSizeOptions={[25, 50, 100]}
          density="compact"
          disableRowSelectionOnClick
          getRowClassName={(params) =>
            [params.row.isPart ? 'wv-row-part' : '', params.row.isMatch ? 'wv-row-match' : ''].join(' ')
          }
          onRowClick={handleRowClick}
          sx={{
            flex: 1,
            border: 0,
            '& .MuiTablePagination-toolbar': { minHeight: 40 },
            '& .MuiTablePagination-selectLabel, & .MuiTablePagination-displayedRows': {
              margin: 0,
            },
            '& .MuiDataGrid-row': { cursor: 'pointer' },
            // Teile leicht hinterlegt. Treffer bekommen links einen gelben Balken, als
            // Schatten, damit die Zeile nicht verrutscht.
            '& .wv-row-part:not(:hover)': { bgcolor: 'action.hover' },
            '& .wv-row-match': { boxShadow: (theme) => `inset 4px 0 0 ${theme.palette.highlight.bar}` },
            // Bedient wird zeilenweise, ein Rahmen um eine einzelne Zelle wuerde irritieren.
            '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within': { outline: 'none' },
            '& .MuiDataGrid-columnHeader:focus, & .MuiDataGrid-columnHeader:focus-within': {
              outline: 'none',
            },
          }}
        />
      </Paper>
    </Container>
  )
}

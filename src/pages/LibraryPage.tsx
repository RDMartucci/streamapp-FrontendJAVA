import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import type { LibraryToolbarContext } from '../components/Layout'
import { ApiClientError } from '../lib/api'
import { parentDirectory } from '../lib/media-path'
import { getRootColorForPath } from '../lib/root-colors'
import { useAuth } from '../lib/auth'
import { libraryService } from '../services/library'
import { rootsService } from '../services/roots'
import { titleDetailsService } from '../services/title-details'
import type { SeasonDto } from '../services/title-details'
import { PosterPickerModal } from '../components/PosterPickerModal'
import { MediaCard } from '../components/MediaCard'
import { MediaCarousel } from '../components/MediaCarousel'
import type { MediaItemDto } from '../types'

interface SeriesGroup {
  title: string
  episodes: MediaItemDto[]
}

function groupSeries(items: MediaItemDto[]): SeriesGroup[] {
  const groups = new Map<string, SeriesGroup>()
  items
    .filter((item) => item.mediaTypeDetail === 'series')
    .forEach((item) => {
      const title = displayTitle(item)
      const key = title.trim().toLocaleLowerCase()
      const group = groups.get(key) ?? { title, episodes: [] }
      group.episodes.push(item)
      groups.set(key, group)
    })
  return [...groups.values()].sort((left, right) => left.title.localeCompare(right.title))
}

type LibraryGridEntry =
  | { kind: 'series'; group: SeriesGroup }
  | { kind: 'item'; item: MediaItemDto }

function displayTitle(item: MediaItemDto): string {
  return item.title || item.path.split(/[\\/]/).pop() || item.path
}

function episodeFilename(item: MediaItemDto): string {
  return item.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || displayTitle(item)
}

function matchesExactList(value: string | null | undefined, selected: string): boolean {
  return (value ?? '').split(',').some((entry) => entry.trim().toLocaleLowerCase() === selected.toLocaleLowerCase())
}

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function isWithinEditDistance(left: string, right: string, limit: number): boolean {
  if (Math.abs(left.length - right.length) > limit) return false

  let previousRow = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const currentRow = [leftIndex]
    let rowMinimum = leftIndex
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const cost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1
      const distance = Math.min(
        previousRow[rightIndex] + 1,
        currentRow[rightIndex - 1] + 1,
        previousRow[rightIndex - 1] + cost,
      )
      currentRow.push(distance)
      rowMinimum = Math.min(rowMinimum, distance)
    }
    if (rowMinimum > limit) return false
    previousRow = currentRow
  }
  return previousRow[right.length] <= limit
}

function matchesFuzzyTitle(query: string, titles: Array<string | null | undefined>): boolean {
  if (query.length < 3 || query.includes(' ')) return false

  const maxDistance = query.length >= 6 ? 2 : 1
  return titles.some((title) =>
    normalizeSearchText(title ?? '').split(/[^a-z0-9]+/).some((word) =>
      [query.length - 1, query.length, query.length + 1].some((length) => {
        if (length < 1 || length > word.length) return false
        return isWithinEditDistance(query, word.slice(0, length), maxDistance)
      }),
    ),
  )
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return remainingSeconds === 0 ? `${minutes} min` : `${minutes} min ${remainingSeconds} s`
}

export function LibraryPage() {
  const {
    query,
    year,
    genre,
    filter,
    setFilter,
    selectedSeries,
    setSelectedSeries,
    setFilterOptions,
    filterOptionsError,
    setFilterOptionsError,
  } = useOutletContext<LibraryToolbarContext>()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  const [items, setItems] = useState<MediaItemDto[]>([])
  const [seasonBreakdowns, setSeasonBreakdowns] = useState<Record<number, SeasonDto[] | null>>({})
  const [seasonBreakdownError, setSeasonBreakdownError] = useState('')
  const [roots, setRoots] = useState<string[]>([])
  const [rootsError, setRootsError] = useState('')
  const [randomSuggestion, setRandomSuggestion] = useState<{
    entry: LibraryGridEntry
    filterKey: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [scanCanceling, setScanCanceling] = useState(false)
  const scanCancellationRequested = useRef(false)
  const scanRequestActive = useRef(false)
  const [scanStartedAt, setScanStartedAt] = useState<number | null>(null)
  const [scanElapsedSeconds, setScanElapsedSeconds] = useState(0)
  const [scanEtaSeconds, setScanEtaSeconds] = useState<number | null>(null)
  const [scanEstimateTitles, setScanEstimateTitles] = useState(0)
  const [scanRateMsPerTitle, setScanRateMsPerTitle] = useState<number | null>(() => {
    try {
      const savedRate = Number(localStorage.getItem(`streamapp-library-scan-rate:${user?.username ?? 'default'}`))
      return Number.isFinite(savedRate) && savedRate > 0 ? savedRate : null
    } catch {
      return null
    }
  })
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [pickerItem, setPickerItem] = useState<MediaItemDto | null>(null)
  const scrollRestored = useRef(false)

  useEffect(() => {
    const params = new URLSearchParams()
    if (query) params.set('query', query)
    if (filter !== 'all') params.set('filter', filter)
    if (selectedSeries) params.set('series', selectedSeries)
    if (year) params.set('year', year)
    if (genre) params.set('genre', genre)
    if (params.toString() !== searchParams.toString()) {
      setSearchParams(params, { replace: true, state: location.state })
    }
  }, [query, filter, selectedSeries, year, genre, searchParams, setSearchParams, location.state])

  const restoreScrollY = (location.state as { restoreScrollY?: number } | null)?.restoreScrollY
  useEffect(() => {
    if (loading || restoreScrollY == null || scrollRestored.current) return
    scrollRestored.current = true
    window.requestAnimationFrame(() => window.scrollTo(0, restoreScrollY))
  }, [loading, restoreScrollY])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await libraryService.items()
      setItems(result)
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'No se pudo cargar la biblioteca')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void rootsService.list()
      .then((configuredRoots) => {
        setRoots(configuredRoots)
        setRootsError('')
      })
      .catch((err) => setRootsError(
        err instanceof ApiClientError ? err.message : 'No se pudieron cargar las raíces para identificar la fuente',
      ))
  }, [])

  useEffect(() => {
    if (scanStartedAt === null) return
    const updateElapsed = () => setScanElapsedSeconds(Math.floor((Date.now() - scanStartedAt) / 1000))
    updateElapsed()
    const timer = window.setInterval(updateElapsed, 1000)
    return () => window.clearInterval(timer)
  }, [scanStartedAt])

  const filteredItems = useMemo(() => {
    const normalizedQuery = normalizeSearchText(query.trim())
    return items.filter((item) => {
      const titles = [item.title, item.titleOriginal]
      const searchableText = [
        ...titles,
        item.cast,
        item.year?.toString(),
      ].filter(Boolean).map((value) => normalizeSearchText(value ?? '')).join(' ')
      if (normalizedQuery
        && !searchableText.includes(normalizedQuery)
        && !matchesFuzzyTitle(normalizedQuery, titles)) return false
      if (filter === 'audio' && item.mediaType !== 'AUDIO') return false
      if (filter === 'movie' && item.mediaTypeDetail !== 'movie') return false
      if (filter === 'series' && item.mediaTypeDetail !== 'series') return false
      if (year && item.year !== Number(year)) return false
      if (genre && !matchesExactList(item.genres, genre)) return false
      return true
    })
  }, [items, query, filter, year, genre])

  const globalSeriesGroups = useMemo(() => groupSeries(items), [items])
  const filteredSeriesGroups = useMemo(() => groupSeries(filteredItems), [filteredItems])

  useEffect(() => {
    let active = true
    const tmdbIds = [...new Set(globalSeriesGroups.flatMap((group) =>
      group.episodes.map((item) => item.tmdbId).filter((id): id is number => id != null),
    ))].filter((id) => !Object.prototype.hasOwnProperty.call(seasonBreakdowns, id))
    if (tmdbIds.length === 0) {
      setSeasonBreakdownError('')
      return
    }

    void (async () => {
      const next: Record<number, SeasonDto[] | null> = {}
      let failed = false
      for (let index = 0; index < tmdbIds.length; index += 4) {
        const batch = tmdbIds.slice(index, index + 4)
        const results = await Promise.all(batch.map(async (tmdbId) => {
          try {
            const detail = await titleDetailsService.series(tmdbId)
            return [tmdbId, detail.seasons?.filter((season) => season.seasonNumber > 0) ?? null] as const
          } catch {
            failed = true
            return [tmdbId, null] as const
          }
        }))
        results.forEach(([tmdbId, seasons]) => {
          next[tmdbId] = seasons
        })
      }
      if (!active) return
      setSeasonBreakdowns((previous) => ({ ...previous, ...next }))
      setSeasonBreakdownError(failed ? 'No se pudieron cargar algunos desgloses de temporadas desde TMDB.' : '')
    })()
    return () => {
      active = false
    }
  }, [globalSeriesGroups, seasonBreakdowns])

  const globalMovieCount = items.filter((item) => item.mediaTypeDetail === 'movie').length
  const filteredMovieCount = filteredItems.filter((item) => item.mediaTypeDetail === 'movie').length
  const globalUnclassifiedVideoCount = items.filter((item) =>
    item.mediaType === 'VIDEO' && item.mediaTypeDetail == null,
  ).length
  const filteredUnclassifiedVideoCount = filteredItems.filter((item) =>
    item.mediaType === 'VIDEO' && item.mediaTypeDetail == null,
  ).length
  const globalAudioItems = items.filter((item) => item.mediaType === 'AUDIO')
  const filteredAudioItems = filteredItems.filter((item) => item.mediaType === 'AUDIO')
  const globalCatalogCount = globalMovieCount + globalSeriesGroups.length + globalAudioItems.length + globalUnclassifiedVideoCount
  const filteredCatalogCount = filteredMovieCount + filteredSeriesGroups.length + filteredAudioItems.length + filteredUnclassifiedVideoCount
  const globalSeriesEpisodeFileCount = globalSeriesGroups.reduce((total, group) => total + group.episodes.length, 0)
  const filteredSeriesEpisodeFileCount = filteredSeriesGroups.reduce((total, group) => total + group.episodes.length, 0)
  const audioFormatCounts = (audioItems: MediaItemDto[]) => {
    const counts = new Map<string, number>()
    audioItems.forEach((item) => {
      const extension = item.path.split(/[\\/]/).pop()?.match(/\.([^.]+)$/)?.[1]?.toUpperCase() ?? 'SIN EXTENSIÓN'
      counts.set(extension, (counts.get(extension) ?? 0) + 1)
    })
    return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right))
  }
  const globalAudioFormats = audioFormatCounts(globalAudioItems)
  const filteredAudioFormats = audioFormatCounts(filteredAudioItems)
  const catalogAvailable = !loading && !error

  const hasSearchFilters = Boolean(
    query.trim() || year || genre.trim() || filter !== 'all',
  )

  const seriesGroups = filteredSeriesGroups

  const selectedSeriesGroup = seriesGroups.find(
    (group) => group.title.toLocaleLowerCase() === selectedSeries.toLocaleLowerCase(),
  )
  const movieItems = useMemo(
    () => filteredItems
      .filter((item) => item.mediaTypeDetail === 'movie')
      .sort((left, right) => displayTitle(left).localeCompare(displayTitle(right))),
    [filteredItems],
  )
  const audioItems = useMemo(
    () => filteredItems
      .filter((item) => item.mediaType === 'AUDIO')
      .sort((left, right) => displayTitle(left).localeCompare(displayTitle(right))),
    [filteredItems],
  )
  const selectedEpisodes = selectedSeriesGroup?.episodes ?? []
  const gridEntries = useMemo<LibraryGridEntry[]>(() => {
    if (selectedSeries) {
      return selectedEpisodes.map((item) => ({ kind: 'item', item }))
    }
    const entries: LibraryGridEntry[] = []
    if (filter === 'all' || filter === 'series') {
      entries.push(...seriesGroups.map((group) => ({ kind: 'series' as const, group })))
    }
    entries.push(
      ...filteredItems
        .filter((item) => item.mediaTypeDetail !== 'series')
        .map((item) => ({ kind: 'item' as const, item })),
    )
    return entries.sort((left, right) => {
      const leftTitle = left.kind === 'series' ? left.group.title : displayTitle(left.item)
      const rightTitle = right.kind === 'series' ? right.group.title : displayTitle(right.item)
      return leftTitle.localeCompare(rightTitle)
    })
  }, [selectedSeries, selectedEpisodes, filter, seriesGroups, filteredItems])
  const suggestionFilterKey = JSON.stringify([
    query.trim(), filter, year, genre, selectedSeries,
  ])
  const currentSuggestion = randomSuggestion?.filterKey === suggestionFilterKey
    ? randomSuggestion.entry
    : null
  const hasVisibleResults = selectedSeries
    ? selectedEpisodes.length > 0
    : hasSearchFilters
      ? filteredItems.length > 0
      : movieItems.length > 0 || seriesGroups.length > 0 || audioItems.length > 0

  const scan = async () => {
    setScanning(true)
    setScanCanceling(false)
    scanCancellationRequested.current = false
    scanRequestActive.current = false
    setScanStartedAt(Date.now())
    setScanElapsedSeconds(0)
    setScanEtaSeconds(null)
    setScanEstimateTitles(0)
    setError('')
    setFeedback('')
    try {
      let catalogTitles: number | null = null
      try {
        const catalog = await libraryService.items()
        catalogTitles = catalog.length
      } catch {
        setScanEstimateTitles(0)
      }
      if (catalogTitles !== null) setScanEstimateTitles(catalogTitles)
      if (scanCancellationRequested.current) {
        setFeedback('Actualización cancelada antes de iniciar el escaneo.')
        return
      }
      if (scanRateMsPerTitle != null && catalogTitles !== null && catalogTitles > 0) {
        setScanEtaSeconds(Math.ceil((scanRateMsPerTitle * catalogTitles) / 1000))
      }

      const startedAt = Date.now()
      scanRequestActive.current = true
      const result = await libraryService.scan()
      scanRequestActive.current = false
      const durationMs = Date.now() - startedAt
      const scannedTitles = result.indexed + result.updated
      let historySaveFailed = false
      if (!result.cancelled && scannedTitles > 0) {
        const measuredRate = durationMs / scannedTitles
        const updatedRate = scanRateMsPerTitle == null
          ? measuredRate
          : (scanRateMsPerTitle + measuredRate) / 2
        setScanRateMsPerTitle(updatedRate)
        try {
          localStorage.setItem(
            `streamapp-library-scan-rate:${user?.username ?? 'default'}`,
            String(updatedRate),
          )
        } catch {
          historySaveFailed = true
        }
      }
      setFeedback(
        (result.cancelled
          ? `Actualización cancelada: ${result.indexed} nuevos y ${result.updated} elementos alcanzaron a escanearse.`
          : `Biblioteca actualizada: ${result.indexed} nuevos, ${result.updated} actualizados.`) +
        (historySaveFailed ? ' No se pudo guardar el historial de duración para futuras estimaciones.' : ''),
      )
      try {
        setFilterOptions(await libraryService.filterOptions())
        setFilterOptionsError('')
      } catch (err) {
        setFilterOptionsError(
          err instanceof ApiClientError ? err.message : 'No se pudieron actualizar las opciones de búsqueda',
        )
      }
      await load()
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'No se pudo escanear la biblioteca')
    } finally {
      scanRequestActive.current = false
      setScanning(false)
      setScanCanceling(false)
      setScanStartedAt(null)
    }
  }

  const cancelScan = async () => {
    if (!scanning || scanCanceling) return
    scanCancellationRequested.current = true
    setScanCanceling(true)
    setError('')
    setFeedback('Solicitando la cancelación de la actualización...')
    try {
      if (scanRequestActive.current) {
        let requested = false
        while (scanRequestActive.current && !requested) {
          const result = await libraryService.cancelScan()
          requested = result.cancellationRequested
          if (!requested && scanRequestActive.current) {
            await new Promise((resolve) => window.setTimeout(resolve, 200))
          }
        }
        setFeedback(
          requested
            ? 'Cancelación solicitada. Se detendrá el escaneo en curso...'
            : 'La actualización terminó antes de que se pudiera cancelar.',
        )
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'No se pudo solicitar la cancelación')
      setFeedback('')
      setScanCanceling(false)
    }
  }

  const openItem = (item: MediaItemDto) => {
    navigate(
      `/detalle?path=${encodeURIComponent(item.path)}&name=${encodeURIComponent(displayTitle(item))}` +
      `&type=${encodeURIComponent(item.mediaType)}&streamUrl=${encodeURIComponent(item.streamUrl)}` +
      `&mediaTypeDetail=${encodeURIComponent(item.mediaTypeDetail ?? '')}` +
      `&posterUrl=${encodeURIComponent(item.posterUrl ?? '')}`,
      { state: { returnTo: `${location.pathname}${location.search}`, returnScrollY: window.scrollY } },
    )
  }

  const openSourceInExplorer = (path: string) => {
    const directory = parentDirectory(path)
    if (!directory) return
    navigate(`/explorador?path=${encodeURIComponent(directory)}`, {
      state: { returnTo: `${location.pathname}${location.search}`, returnScrollY: window.scrollY },
    })
  }

  const suggestRandomTitle = () => {
    if (gridEntries.length === 0) return
    const entry = gridEntries[Math.floor(Math.random() * gridEntries.length)]
    setRandomSuggestion({ entry, filterKey: suggestionFilterKey })
  }

  const openSuggestedTitle = (entry: LibraryGridEntry) => {
    if (entry.kind === 'series') {
      setSelectedSeries(entry.group.title)
      return
    }
    openItem(entry.item)
  }

  const suggestedTitle = currentSuggestion
    ? currentSuggestion.kind === 'series'
      ? currentSuggestion.group.title
      : currentSuggestion.item.mediaTypeDetail === 'series'
        ? episodeFilename(currentSuggestion.item)
        : displayTitle(currentSuggestion.item)
    : ''
  const suggestedDescription = currentSuggestion
    ? currentSuggestion.kind === 'series'
      ? `Serie · ${currentSuggestion.group.episodes.length} episodios`
      : currentSuggestion.item.mediaType === 'AUDIO'
        ? 'Audio'
        : currentSuggestion.item.mediaTypeDetail === 'series'
          ? 'Episodio'
          : 'Película'
    : ''
  const hasLibraryStatus = Boolean(scanning || feedback || error || rootsError || filterOptionsError)
  const dismissLibraryStatus = () => {
    setFeedback('')
    setError('')
    setRootsError('')
    setFilterOptionsError('')
  }
  const libraryStatus = (
    <section
      className={`library-scan-status${scanning ? ' is-scanning' : ''}${error || rootsError || filterOptionsError ? ' has-error' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="library-scan-status-copy">
        {scanning && (
          <>
            <strong>Actualizando biblioteca</strong>
            <span>Escaneando las fuentes y preparando los filtros. Esto puede tardar unos minutos.</span>
            <span className="library-scan-elapsed">Tiempo transcurrido: {scanElapsedSeconds} s</span>
            {scanCanceling && <span className="library-scan-cancel-message">Se está deteniendo el escaneo. Los cambios ya aplicados se conservarán.</span>}
            {scanEtaSeconds === null ? (
              <span>No hay datos suficientes para estimar esta actualización.</span>
            ) : scanElapsedSeconds >= scanEtaSeconds ? (
              <span className="library-scan-eta">Se superó la estimación inicial; el escaneo sigue activo.</span>
            ) : (
              <span className="library-scan-eta">
                Tiempo restante estimado: ~{formatDuration(scanEtaSeconds - scanElapsedSeconds)}
                {' · '}finalización aprox. {new Date(Date.now() + (scanEtaSeconds - scanElapsedSeconds) * 1000)
                  .toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}
                {' · '}calculado sobre {scanEstimateTitles} títulos
              </span>
            )}
          </>
        )}
        {feedback && <span className="library-scan-message">{feedback}</span>}
        {error && <span className="library-scan-message is-error" role="alert">{error}</span>}
        {rootsError && <span className="library-scan-message is-error" role="alert">{rootsError}</span>}
        {filterOptionsError && <span className="library-scan-message is-error" role="alert">{filterOptionsError}</span>}
      </div>
      {scanning && (
        <div
          className="library-scan-progress"
          role="progressbar"
          aria-label="Actualización de la biblioteca en curso"
          aria-valuetext={`Proceso en curso, ${scanElapsedSeconds} segundos transcurridos`}
        >
          <span />
        </div>
      )}
      {!scanning && (
        <button
          type="button"
          className="btn btn-ghost library-status-dismiss"
          onClick={dismissLibraryStatus}
          aria-label="Descartar mensajes"
          title="Descartar mensajes"
        >
          ✕
        </button>
      )}
    </section>
  )

  return (
    <div className="page">
      <header className="page-header library-page-actions">
        <div className="library-scan-actions">
          <button
            type="button"
            className="btn btn-ghost library-random-button"
            onClick={suggestRandomTitle}
            disabled={loading || scanning || gridEntries.length === 0}
            title="Sugerir un título al azar entre los resultados actuales"
          >
            🎲 Sorpréndeme
          </button>
          <span className="library-scan-divider" aria-hidden="true" />
          <button type="button" className="btn btn-primary" onClick={() => void scan()} disabled={scanning}>
            {scanning ? 'Escaneando...' : 'Actualizar biblioteca'}
          </button>
          {scanning && (
            <button
              type="button"
              className="btn btn-ghost library-cancel-scan"
              onClick={() => void cancelScan()}
              disabled={scanCanceling}
            >
              {scanCanceling ? 'Cancelando...' : 'Cancelar actualización'}
            </button>
          )}
        </div>
      </header>

      <nav className="breadcrumbs" aria-label="Ruta de navegación">
        <button
          type="button"
          className="crumb"
          onClick={() => {
            setSelectedSeries('')
          }}
        >
          Inicio
        </button>
        <span className="crumb-sep">/</span>
        {selectedSeries ? (
          <>
            <button
              type="button"
              className="crumb"
              onClick={() => {
                setSelectedSeries('')
              }}
            >
              Biblioteca
            </button>
            <span className="crumb-sep">/</span>
            <span aria-current="page">{selectedSeriesGroup?.title ?? selectedSeries}</span>
          </>
        ) : (
          <span aria-current="page">Biblioteca</span>
        )}
      </nav>

      <section className="library-hero">
        <div className="library-hero-main">
          <div>
            <h2>Resumen de biblioteca</h2>
            <p className="muted">
              Cifras globales y, debajo, el resultado de la búsqueda y los filtros actuales.
            </p>
          </div>
          <div className="library-stats">
            <div>
              <strong>{catalogAvailable ? globalCatalogCount : '—'}</strong>
              <span className="color-naranja">Títulos</span>
              <small>En filtros: {catalogAvailable ? filteredCatalogCount : '—'}</small>
              {(globalUnclassifiedVideoCount > 0 || filteredUnclassifiedVideoCount > 0) && (
                <small>Videos sin tipo: {catalogAvailable ? globalUnclassifiedVideoCount : '—'} · filtros: {catalogAvailable ? filteredUnclassifiedVideoCount : '—'}</small>
              )}
            </div>
            <div>
              <strong>{catalogAvailable ? globalMovieCount : '—'}</strong>
              <span>Películas</span>
              <small>En filtros: {catalogAvailable ? filteredMovieCount : '—'}</small>
            </div>
            <div>
              <strong>{catalogAvailable ? globalSeriesGroups.length : '—'}</strong>
              <span>Series</span>
              <small>En filtros: {catalogAvailable ? filteredSeriesGroups.length : '—'}</small>
              <small>Episodios locales: {catalogAvailable ? globalSeriesEpisodeFileCount : '—'} · filtros: {catalogAvailable ? filteredSeriesEpisodeFileCount : '—'}</small>
            </div>
            <div>
              <strong>{catalogAvailable ? globalAudioItems.length : '—'}</strong>
              <span>Audio</span>
              <small>En filtros: {catalogAvailable ? filteredAudioItems.length : '—'}</small>
            </div>
          </div>
        </div>
        <div className="library-hero-details">
          <section className="library-format-summary" aria-label="Formatos de audio">
            <strong>Audio por extensión</strong>
            <p>
              Global: {!catalogAvailable ? 'No disponible'
                : globalAudioFormats.length
                ? globalAudioFormats.map(([format, count]) => `${format} ${count}`).join(' · ')
                : 'Sin archivos de audio'}
            </p>
            <p>
              En filtros: {!catalogAvailable ? 'No disponible'
                : filteredAudioFormats.length
                ? filteredAudioFormats.map(([format, count]) => `${format} ${count}`).join(' · ')
                : 'Sin archivos de audio'}
            </p>
          </section>
          {globalSeriesGroups.length > 0 && (
            <details className="library-series-breakdown">
              <summary>Temporadas y episodios según TMDB ({globalSeriesGroups.length} series)</summary>
              <div className="library-series-breakdown-list">
                {globalSeriesGroups.map((group) => {
                  const tmdbId = group.episodes.find((item) => item.tmdbId != null)?.tmdbId
                  const seasons = tmdbId == null ? undefined : seasonBreakdowns[tmdbId]
                  return (
                    <div className="library-series-breakdown-row" key={group.title}>
                      <strong>{group.title}</strong>
                      <span>
                        {tmdbId == null
                          ? 'Sin coincidencia TMDB'
                          : seasons === undefined
                            ? 'Cargando…'
                            : seasons === null
                              ? 'No disponible'
                              : seasons.length
                                ? seasons.map((season) => `T${season.seasonNumber}: ${season.episodeCount}`).join(' · ')
                                : 'Sin temporadas reportadas'}
                      </span>
                    </div>
                  )
                })}
              </div>
              <p className="muted">El desglose refleja temporadas y episodios publicados por TMDB, no un conteo de archivos locales.</p>
            </details>
          )}
        </div>
        {seasonBreakdownError && <div className="alert alert-info">{seasonBreakdownError}</div>}
        {hasLibraryStatus && libraryStatus}
        {currentSuggestion && (
          <section className="library-random-suggestion" aria-live="polite">
            <div>
              <span className="library-random-eyebrow">Sugerencia al azar</span>
              <h2>{suggestedTitle}</h2>
              <span className="muted">{suggestedDescription}</span>
            </div>
            <div className="library-random-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => openSuggestedTitle(currentSuggestion)}
              >
                {currentSuggestion.kind === 'series' ? 'Ver serie' : 'Abrir título'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={suggestRandomTitle}
              >
                Otra sugerencia
              </button>
              <button
                type="button"
                className="btn btn-ghost library-suggestion-dismiss"
                onClick={() => setRandomSuggestion(null)}
                aria-label="Cerrar sugerencia"
                title="Cerrar sugerencia"
              >
                ✕
              </button>
            </div>
          </section>
        )}
      </section>

      {loading ? (
        <div className="muted">Cargando biblioteca...</div>
      ) : !hasVisibleResults ? (
        <div className="empty">
          {selectedSeries && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setSelectedSeries('')}
            >
              ← Todas las series
            </button>
          )}
          <p>{items.length === 0 && !hasSearchFilters ? 'Tu biblioteca todavía está vacía.' : 'No hay resultados para esa búsqueda.'}</p>
          {items.length === 0 && !hasSearchFilters && <p className="muted">Configura una raíz y pulsa «Actualizar biblioteca».</p>}
        </div>
      ) : (
        <>
          {selectedSeries && (
            <div className="library-selected-series">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setSelectedSeries('')}
              >
                ← Todas las series
              </button>
              <h2>{selectedSeriesGroup?.title ?? selectedSeries}</h2>
              <p className="muted">{selectedEpisodes.length} episodios</p>
              {hasSearchFilters ? (
                <>
                  <div className="grid">
                    {gridEntries.map((entry) => entry.kind === 'item' && (
                    <MediaCard
                      key={entry.item.id}
                      name={episodeFilename(entry.item)}
                      displayName={episodeFilename(entry.item)}
                      directory={false}
                      playable
                      mediaType={entry.item.mediaType}
                      mediaTypeDetail={entry.item.mediaTypeDetail}
                      posterUrl={entry.item.posterUrl}
                      year={entry.item.year}
                      genres={entry.item.genres}
                      voteAverage={entry.item.voteAverage}
                      sourcePath={entry.item.path}
                      sourceColor={getRootColorForPath(entry.item.path, roots)}
                      onOpenSource={() => openSourceInExplorer(entry.item.path)}
                      onOpen={() => openItem(entry.item)}
                      onChangePoster={() => setPickerItem(entry.item)}
                    />
                    ))}
                  </div>
                </>
              ) : (
                <MediaCarousel title="Episodios" count={selectedEpisodes.length}>
                  {selectedEpisodes.map((item) => (
                  <MediaCard
                    key={item.id}
                    name={episodeFilename(item)}
                    displayName={episodeFilename(item)}
                    directory={false}
                    playable
                    mediaType={item.mediaType}
                    mediaTypeDetail={item.mediaTypeDetail}
                    posterUrl={item.posterUrl}
                    year={item.year}
                    genres={item.genres}
                    voteAverage={item.voteAverage}
                    sourcePath={item.path}
                    sourceColor={getRootColorForPath(item.path, roots)}
                    onOpenSource={() => openSourceInExplorer(item.path)}
                    onOpen={() => openItem(item)}
                    onChangePoster={() => setPickerItem(item)}
                  />
                  ))}
                </MediaCarousel>
              )}
            </div>
          )}
          {!selectedSeries && (
            hasSearchFilters ? (
              <section className="library-filtered-results" aria-label="Resultados filtrados">
                <h2>
                  {filter === 'movie'
                    ? 'Películas'
                    : filter === 'series'
                      ? 'Series'
                      : filter === 'audio'
                        ? 'Audio'
                        : 'Resultados de búsqueda'}
                </h2>
                <div className="grid">
                  {gridEntries.map((entry) => {
                    if (entry.kind === 'series') {
                      const cover = entry.group.episodes.find((episode) => episode.posterUrl) ?? entry.group.episodes[0]
                      return (
                        <MediaCard
                          key={entry.group.title}
                          name={entry.group.title}
                          displayName={entry.group.title}
                          directory={false}
                          playable
                          mediaType={cover?.mediaType ?? 'VIDEO'}
                          mediaTypeDetail="series"
                          posterUrl={cover?.posterUrl}
                          year={cover?.year}
                          genres={cover?.genres}
                          voteAverage={cover?.voteAverage}
                          sourcePath={cover?.path}
                          sourceColor={cover ? getRootColorForPath(cover.path, roots) : undefined}
                          onOpenSource={cover ? () => openSourceInExplorer(cover.path) : undefined}
                          badgeText={`${entry.group.episodes.length} episodios`}
                          onOpen={() => setSelectedSeries(entry.group.title)}
                        />
                      )
                    }
                    const item = entry.item
                    return (
                    <MediaCard
                      key={item.id}
                      name={displayTitle(item)}
                      displayName={displayTitle(item)}
                      directory={false}
                      playable
                      mediaType={item.mediaType}
                      mediaTypeDetail={item.mediaTypeDetail}
                      posterUrl={item.posterUrl}
                      year={item.year}
                      genres={item.genres}
                      voteAverage={item.voteAverage}
                      sourcePath={item.path}
                      sourceColor={getRootColorForPath(item.path, roots)}
                      onOpenSource={() => openSourceInExplorer(item.path)}
                      onOpen={() => openItem(item)}
                      onChangePoster={() => setPickerItem(item)}
                    />
                    )
                  })}
                </div>
              </section>
            ) : (
              <div className="library-media-rows">
                {movieItems.length > 0 && (
                  <MediaCarousel
                    title="Películas"
                    count={movieItems.length}
                    onShowAll={() => setFilter('movie')}
                  >
                    {movieItems.map((item) => (
                      <MediaCard
                        key={item.id}
                        name={displayTitle(item)}
                        displayName={displayTitle(item)}
                        directory={false}
                        playable
                        mediaType={item.mediaType}
                        mediaTypeDetail={item.mediaTypeDetail}
                        posterUrl={item.posterUrl}
                        year={item.year}
                        genres={item.genres}
                        voteAverage={item.voteAverage}
                        sourcePath={item.path}
                        sourceColor={getRootColorForPath(item.path, roots)}
                        onOpenSource={() => openSourceInExplorer(item.path)}
                        onOpen={() => openItem(item)}
                        onChangePoster={() => setPickerItem(item)}
                      />
                    ))}
                  </MediaCarousel>
                )}
                {seriesGroups.length > 0 && (
                  <MediaCarousel
                    title="Series"
                    count={seriesGroups.length}
                    onShowAll={() => setFilter('series')}
                  >
                    {seriesGroups.map((group) => {
                      const cover = group.episodes.find((episode) => episode.posterUrl) ?? group.episodes[0]
                      return (
                        <MediaCard
                          key={group.title}
                          name={group.title}
                          displayName={group.title}
                          directory={false}
                          playable
                          mediaType={cover?.mediaType ?? 'VIDEO'}
                          mediaTypeDetail="series"
                          posterUrl={cover?.posterUrl}
                          year={cover?.year}
                          genres={cover?.genres}
                          voteAverage={cover?.voteAverage}
                          sourcePath={cover?.path}
                          sourceColor={cover ? getRootColorForPath(cover.path, roots) : undefined}
                          onOpenSource={cover ? () => openSourceInExplorer(cover.path) : undefined}
                          badgeText={`${group.episodes.length} episodios`}
                          onOpen={() => setSelectedSeries(group.title)}
                        />
                      )
                    })}
                  </MediaCarousel>
                )}
                {audioItems.length > 0 && (
                  <MediaCarousel
                    title="Audio"
                    count={audioItems.length}
                    onShowAll={() => setFilter('audio')}
                  >
                    {audioItems.map((item) => (
                      <MediaCard
                        key={item.id}
                        name={displayTitle(item)}
                        displayName={displayTitle(item)}
                        directory={false}
                        playable
                        mediaType={item.mediaType}
                        mediaTypeDetail={item.mediaTypeDetail}
                        posterUrl={item.posterUrl}
                        year={item.year}
                        genres={item.genres}
                        voteAverage={item.voteAverage}
                        sourcePath={item.path}
                        sourceColor={getRootColorForPath(item.path, roots)}
                        onOpenSource={() => openSourceInExplorer(item.path)}
                        onOpen={() => openItem(item)}
                        onChangePoster={() => setPickerItem(item)}
                      />
                    ))}
                  </MediaCarousel>
                )}
              </div>
            )
          )}
        </>
      )}
      {pickerItem && (
        <PosterPickerModal
          isOpen
          query={pickerItem.title}
          onClose={() => setPickerItem(null)}
          onSelect={async (selected) => {
            try {
              await titleDetailsService.savePoster(pickerItem.path, selected)
              setItems((current) => current.map((item) =>
                item.id === pickerItem.id || (selected.tmdbId != null && item.tmdbId === selected.tmdbId)
                  ? { ...item, posterUrl: selected.posterUrl, tmdbId: selected.tmdbId, titleOriginal: selected.titleOriginal, year: selected.year, genres: selected.genres, cast: selected.cast, directors: selected.directors, voteAverage: selected.voteAverage, mediaTypeDetail: selected.mediaType }
                  : item,
              ))
              setFeedback(`Poster actualizado para "${pickerItem.title}"`)
            } catch {
              setError('No se pudo guardar el póster')
            } finally {
              setPickerItem(null)
            }
          }}
        />
      )}
    </div>
  )
}

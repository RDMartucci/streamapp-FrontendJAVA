import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useOutletContext } from 'react-router-dom'
import type { HeaderActionsContext } from '../components/Layout'
import { favoritesService } from '../services/favorites'
import { playbackService } from '../services/playback'
import { launchVlc } from '../lib/external-playback'
import { ApiClientError } from '../lib/api'
import type { FavoriteDto, PlaybackStatsDto } from '../types'

export function FavoritesPage() {
  const { headerActionsSlot } = useOutletContext<HeaderActionsContext>()
  const [items, setItems] = useState<FavoriteDto[]>([])
  const [playbackStats, setPlaybackStats] = useState<PlaybackStatsDto[]>([])
  const [statsLoading, setStatsLoading] = useState(true)
  const [statsError, setStatsError] = useState('')
  const [vlcError, setVlcError] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const navigate = useNavigate()

  const load = useCallback(async () => {
    setLoading(true)
    setStatsLoading(true)
    setError('')
    try {
      setItems(await favoritesService.list())
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Error al cargar favoritos')
    } finally {
      setLoading(false)
    }
    try {
      setPlaybackStats(await playbackService.stats())
      setStatsError('')
    } catch (err) {
      setStatsError(err instanceof ApiClientError ? err.message : 'No se pudo cargar el historial de reproducción')
    } finally {
      setStatsLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const play = (f: FavoriteDto, resume = false) => {
    navigate(
      `/player?src=${encodeURIComponent(f.item.streamUrl)}&title=${encodeURIComponent(f.item.title)}&type=${f.item.mediaType}&path=${encodeURIComponent(f.item.path)}${resume ? '&resume=1' : ''}`,
    )
  }

  const playInVlc = async (favorite: FavoriteDto, resume = false) => {
    setVlcError('')
    try {
      const session = await playbackService.prepareVlc(favorite.item.path, resume)
      if (!session.reportToken) throw new Error('No se pudo preparar el seguimiento de VLC')
      launchVlc(favorite.item.streamUrl, favorite.item.title, session.reportToken, session.resumePositionSeconds)
    } catch (err) {
      setVlcError(err instanceof ApiClientError ? err.message : 'No se pudo preparar la reproducción en VLC')
    }
  }

  const statsFor = (path: string) => playbackStats.find((stats) => stats.path === path)
  const formatPosition = (seconds: number) => {
    const minutes = Math.floor(seconds / 60)
    const remainingSeconds = seconds % 60
    return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`
  }

  const remove = async (f: FavoriteDto) => {
    try {
      await favoritesService.remove(f.item.path)
      setItems((prev) => prev.filter((x) => x.id !== f.id))
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Error al quitar favorito')
    }
  }

  return (
    <div className="page">
      {headerActionsSlot && createPortal(
        <div className="context-summary">
          <span className="context-count">{loading ? 'Cargando favoritos…' : `${items.length} favoritos`}</span>
          <button type="button" className="btn btn-ghost" onClick={() => void load()} disabled={loading}>
            Refrescar
          </button>
        </div>,
        headerActionsSlot,
      )}

      {error && <div className="alert alert-error">{error}</div>}
      {statsError && <div className="alert alert-error">{statsError}</div>}
      {vlcError && <div className="alert alert-error">{vlcError}</div>}

      {loading ? (
        <div className="muted">Cargando...</div>
      ) : items.length === 0 ? (
        <div className="empty">
          <p>Aún no tenés favoritos.</p>
          <p className="muted">Marcá contenido desde el explorador o la reproducción.</p>
        </div>
      ) : (
        <div className="list">
          {items.map((f) => (
            <div key={f.id} className="list-row favorites-list-row">
              <button type="button" className="list-row-main" onClick={() => play(f)}>
                <span className="list-icon">{f.item.mediaType === 'AUDIO' ? '🎵' : '🎬'}</span>
                <span className="list-title">{f.item.title}</span>
                <span className="list-meta">
                  {f.item.contentType}
                  {' · '}
                  {statsLoading
                    ? 'Cargando historial…'
                    : statsError
                      ? 'Historial no disponible'
                      : `Navegador ${statsFor(f.item.path)?.browserPlayCount ?? 0} · VLC ${statsFor(f.item.path)?.vlcPlayCount ?? 0}`}
                </span>
              </button>
              {statsFor(f.item.path)?.browserPositionSeconds ? (
                <button type="button" className="btn btn-ghost" onClick={() => play(f, true)}>
                  Reanudar navegador · {formatPosition(statsFor(f.item.path)!.browserPositionSeconds)}
                </button>
              ) : null}
              {statsFor(f.item.path)?.vlcPositionSeconds ? (
                <button type="button" className="btn btn-ghost"                 onClick={() => void playInVlc(f, true)}>
                  Reanudar VLC · {formatPosition(statsFor(f.item.path)!.vlcPositionSeconds)}
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost" onClick={() => void playInVlc(f)}>
                VLC
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void remove(f)}>
                Quitar
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
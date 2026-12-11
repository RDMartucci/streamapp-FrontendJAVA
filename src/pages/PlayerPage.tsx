import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { favoritesService } from '../services/favorites'
import { playbackService } from '../services/playback'
import { ApiClientError, resolveServerUrl } from '../lib/api'
import { downloadM3uPlaylist, launchVlc } from '../lib/external-playback'

function mediaPlaybackError(media: HTMLMediaElement, label: string): string {
  const code = media.error?.code
  if (code === MediaError.MEDIA_ERR_NETWORK) return `Error de red al cargar ${label}. Comprueba que el backend siga conectado.`
  if (code === MediaError.MEDIA_ERR_DECODE) return `El navegador recibió ${label}, pero no pudo decodificarlo. Puede ser un códec no compatible.`
  if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) return `El formato o códec de ${label} no es compatible con este navegador.`
  if (code === MediaError.MEDIA_ERR_ABORTED) return `La carga de ${label} fue interrumpida.`
  return `No se pudo reproducir ${label} en el navegador (error ${code ?? 'desconocido'}).`
}

export function PlayerPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const src = params.get('src') || ''
  const title = params.get('title') || 'Reproducción'
  const type = params.get('type') || ''
  const path = params.get('path') || ''
  const resumeRequested = params.get('resume') === '1'

  const mediaRef = useRef<HTMLMediaElement>(null)
  const sessionIdRef = useRef<string | null>(null)
  const startPendingRef = useRef(false)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [favMsg, setFavMsg] = useState('')
  const [externalPlayer, setExternalPlayer] = useState('VLC')
  const [externalMsg, setExternalMsg] = useState('')

  const saveProgress = useCallback((positionSeconds = mediaRef.current?.currentTime ?? 0) => {
    const sessionId = sessionIdRef.current
    if (!sessionId) return
    void playbackService.saveBrowserProgress(sessionId, Math.floor(positionSeconds))
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'No se pudo guardar el avance'))
  }, [])

  const startPlaybackTracking = useCallback(async (media: HTMLMediaElement) => {
    if (!path || sessionIdRef.current || startPendingRef.current) return
    startPendingRef.current = true
    try {
      const session = await playbackService.startBrowser(path, resumeRequested)
      sessionIdRef.current = session.sessionId
      if (resumeRequested && session.resumePositionSeconds > 0) {
        media.currentTime = session.resumePositionSeconds
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'No se pudo registrar la reproducción')
    } finally {
      startPendingRef.current = false
    }
  }, [path, resumeRequested])

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => saveProgress(), 10000)
    return () => window.clearInterval(timer)
  }, [playing, saveProgress])

  useEffect(() => () => {
    const sessionId = sessionIdRef.current
    const positionSeconds = Math.floor(mediaRef.current?.currentTime ?? 0)
    if (sessionId) {
      void playbackService.saveBrowserProgress(sessionId, positionSeconds)
        .catch((err) => console.error('No se pudo guardar el avance antes de salir del reproductor', err))
    }
  }, [])

  useEffect(() => {
    if (!src) {
      navigate('/', { replace: true })
    }
  }, [src, navigate])

  const addFavorite = async () => {
    setFavMsg('')
    try {
      await favoritesService.add(path)
      setFavMsg('Agregado a favoritos')
    } catch (err) {
      setFavMsg(err instanceof ApiClientError ? err.message : 'Error al agregar a favoritos')
    }
  }

  const copyExternalUrl = async () => {
    try {
      await navigator.clipboard.writeText(resolveServerUrl(src))
      setExternalMsg(`URL copiada. Abrila con ${externalPlayer}.`)
    } catch {
      setExternalMsg('No se pudo copiar la URL del stream')
    }
  }

  const downloadPlaylist = () => {
    downloadM3uPlaylist(src, title)
    setExternalMsg(`Lista creada para abrir con ${externalPlayer}.`)
  }

  const playInVlc = async () => {
    if (!path) {
      setExternalMsg('No se puede registrar VLC porque falta la ruta del archivo.')
      return
    }
    try {
      const session = await playbackService.prepareVlc(path)
      if (!session.reportToken) throw new Error('No se pudo preparar el seguimiento de VLC')
      launchVlc(src, title, session.reportToken, session.resumePositionSeconds)
      setExternalMsg('Si el navegador lo solicita, confirma la apertura de SVHome Player.')
    } catch (err) {
      setExternalMsg(err instanceof ApiClientError ? err.message : 'No se pudo preparar la reproducción en VLC')
    }
  }

  const isVideo = type === 'VIDEO'

  if (!src) {
    return null
  }

  return (
    <div className="player-screen">
      <div className="player-topbar">
        <button type="button" className="btn btn-ghost" onClick={() => navigate(-1)}>
          ← Volver
        </button>
        <span className="player-title">{title}</span>
        <div className="player-actions">
          {path && (
            <button type="button" className="btn btn-sm" onClick={() => void addFavorite()}>
              ♥ Favorito
            </button>
          )}
          {favMsg && <span className="player-fav-msg">{favMsg}</span>}
        </div>
      </div>

      <div className="player-stage">
        {isVideo ? (
          <video
            ref={mediaRef as React.RefObject<HTMLVideoElement>}
            className="player-video"
            src={src}
            controls
            autoPlay
            onCanPlay={() => setReady(true)}
            onPlaying={(event) => {
              setPlaying(true)
              void startPlaybackTracking(event.currentTarget)
            }}
            onPause={(event) => {
              setPlaying(false)
              saveProgress(event.currentTarget.currentTime)
            }}
            onEnded={() => {
              setPlaying(false)
              saveProgress(0)
            }}
            onError={(event) => setError(mediaPlaybackError(event.currentTarget, 'este video'))}
          >
            Tu navegador no soporta video.
          </video>
        ) : (
          <div className="player-audio-wrap">
            <div className="player-audio-art">🎵</div>
            <audio
              ref={mediaRef as React.RefObject<HTMLAudioElement>}
              className="player-audio"
              src={src}
              controls
              autoPlay
              onCanPlay={() => setReady(true)}
              onPlaying={(event) => {
                setPlaying(true)
                void startPlaybackTracking(event.currentTarget)
              }}
              onPause={(event) => {
                setPlaying(false)
                saveProgress(event.currentTarget.currentTime)
              }}
              onEnded={() => {
                setPlaying(false)
                saveProgress(0)
              }}
              onError={(event) => setError(mediaPlaybackError(event.currentTarget, 'este audio'))}
            >
              Tu navegador no soporta audio.
            </audio>
          </div>
        )}

        {!ready && !error && <div className="muted">Cargando stream...</div>}
        {error && <div className="alert alert-error">{error}</div>}
      </div>

      <div className="panel player-external-panel">
        <h2>Reproductor externo</h2>
        <div className="form-row">
          <label htmlFor="external-player">Abrir con</label>
          <select
            id="external-player"
            className="input"
            value={externalPlayer}
            onChange={(event) => setExternalPlayer(event.target.value)}
          >
            <option>VLC</option>
            <option>MPV</option>
            <option>PotPlayer</option>
            <option>Otro reproductor</option>
          </select>
          <button type="button" className="btn" onClick={() => void copyExternalUrl()}>
            Copiar URL del stream
          </button>
          <button type="button" className="btn" onClick={() => void playInVlc()}>
            Reproducir en VLC
          </button>
          <button type="button" className="btn" onClick={downloadPlaylist}>
            Descargar lista M3U
          </button>
        </div>
        <p className="muted">Copiá la URL y pegala en el reproductor seleccionado, o abrí la lista M3U con su asociación de Windows.</p>
        {externalMsg && <div className="alert alert-info">{externalMsg}</div>}
      </div>
    </div>
  )
}

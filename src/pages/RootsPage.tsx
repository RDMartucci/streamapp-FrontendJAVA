import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useOutletContext } from 'react-router-dom'
import type { HeaderActionsContext } from '../components/Layout'
import { rootsService } from '../services/roots'
import { ApiClientError } from '../lib/api'
import { FileBrowserModal } from '../components/FileBrowserModal'
import { getRootColor } from '../lib/root-colors'

export function RootsPage() {
  const { headerActionsSlot } = useOutletContext<HeaderActionsContext>()
  const [roots, setRoots] = useState<string[]>([])
  const [newPath, setNewPath] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showBrowser, setShowBrowser] = useState(false)
  const pathInput = useRef<HTMLInputElement>(null)

  const focusAddRoot = () => {
    pathInput.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    pathInput.current?.focus({ preventScroll: true })
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRoots(await rootsService.list())
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Error al cargar las raíces')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const addRoot = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newPath.trim()) return
    setError('')
    setBusy(true)
    try {
      setRoots(await rootsService.add(newPath.trim()))
      setNewPath('')
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Error al agregar la raíz')
    } finally {
      setBusy(false)
    }
  }

  const removeRoot = async (path: string) => {
    setError('')
    setBusy(true)
    try {
      setRoots(await rootsService.remove(path))
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Error al quitar la raíz')
    } finally {
      setBusy(false)
    }
  }

  const handleSelectFromBrowser = (path: string) => {
    setNewPath(path)
    setShowBrowser(false)
  }

  return (
    <div className="page">
      {headerActionsSlot && createPortal(
        <div className="context-summary">
          <span className="context-count">{loading ? 'Cargando raíces…' : `${roots.length} / 5 raíces`}</span>
          <button type="button" className="btn btn-primary" onClick={focusAddRoot} disabled={busy || roots.length >= 5}>
            Agregar raíz
          </button>
        </div>,
        headerActionsSlot,
      )}

      <p className="muted">
        Las raíces son las carpetas de tu computadora que SVHome puede explorar y reproducir.
        Configurá una carpeta para que aparezca en el explorador.
      </p>

      {error && <div className="alert alert-error">{error}</div>}

      <section className="panel">
        <h2>Agregar carpeta</h2>
        <form className="form-row roots-add-form" onSubmit={(e) => void addRoot(e)}>
          <input
            ref={pathInput}
            className="input input-grow"
            placeholder="Ruta absoluta (ej: D:\media o D:/media)"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            required
          />
          <button type="button" className="btn btn-ghost" onClick={() => setShowBrowser(true)}>
            Examinar
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !newPath.trim()}>
            Agregar
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>Raíces configuradas</h2>
        {loading ? (
          <div className="muted">Cargando...</div>
        ) : roots.length === 0 ? (
          <div className="muted">Aún no configuraste ninguna raíz.</div>
        ) : (
          <div className="list">
            {roots.map((root, index) => (
              <div key={root} className="list-row" style={{ borderLeftColor: getRootColor(index), borderLeftWidth: 4 }}>
                <span className="list-icon">📁</span>
                <span className="list-title">{root}</span>
                <button type="button" className="btn btn-danger" onClick={() => void removeRoot(root)} disabled={busy}>
                  Quitar
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {showBrowser && (
        <FileBrowserModal
          onSelect={handleSelectFromBrowser}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </div>
  )
}
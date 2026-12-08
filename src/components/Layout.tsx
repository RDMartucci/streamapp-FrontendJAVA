import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { authService } from '../services/auth'
import { ApiClientError } from '../lib/api'
import { libraryService } from '../services/library'
import type { UserDto } from '../types'
import { BrandLogo } from './BrandLogo'

type LibraryFilter = 'all' | 'movie' | 'series' | 'audio'

interface LibraryFilterOptions {
  years: number[]
  genres: string[]
}

export interface HeaderActionsContext {
  headerActionsSlot: HTMLDivElement | null
}

export interface LibraryToolbarContext extends HeaderActionsContext {
  query: string
  setQuery: (value: string) => void
  year: string
  setYear: (value: string) => void
  genre: string
  setGenre: (value: string) => void
  filter: LibraryFilter
  setFilter: (value: LibraryFilter) => void
  selectedSeries: string
  setSelectedSeries: (value: string) => void
  filterOptions: LibraryFilterOptions
  setFilterOptions: (value: LibraryFilterOptions) => void
  filterOptionsError: string
  setFilterOptionsError: (value: string) => void
}

export function Layout() {
  const { user, logout } = useAuth()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const [showUserModal, setShowUserModal] = useState(false)
  const [userInfo, setUserInfo] = useState<UserDto | null>(null)
  const [loadingInfo, setLoadingInfo] = useState(false)
  const [infoError, setInfoError] = useState('')
  const [headerVisible, setHeaderVisible] = useState(true)
  const [headerActionsSlot, setHeaderActionsSlot] = useState<HTMLDivElement | null>(null)
  const [query, setQuery] = useState(() => searchParams.get('query') ?? '')
  const [year, setYear] = useState(() => searchParams.get('year') ?? '')
  const [genre, setGenre] = useState(() => searchParams.get('genre') ?? '')
  const [filter, setFilter] = useState<LibraryFilter>(() => {
    const value = searchParams.get('filter')
    return value === 'movie' || value === 'series' || value === 'audio' ? value : 'all'
  })
  const [selectedSeries, setSelectedSeries] = useState(() => searchParams.get('series') ?? '')
  const [filterOptions, setFilterOptions] = useState<LibraryFilterOptions>({
    years: [],
    genres: [],
  })
  const [filterOptionsError, setFilterOptionsError] = useState('')

  useEffect(() => {
    let previousScrollY = window.scrollY

    const handleScroll = () => {
      const currentScrollY = window.scrollY
      setHeaderVisible(currentScrollY <= 80 || currentScrollY < previousScrollY)
      previousScrollY = currentScrollY
    }

    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  useEffect(() => {
    void libraryService.filterOptions()
      .then((options) => {
        setFilterOptions(options)
        setFilterOptionsError('')
      })
      .catch((err) => setFilterOptionsError(
        err instanceof ApiClientError ? err.message : 'No se pudieron cargar las opciones de búsqueda',
      ))
  }, [])

  const openUserInfo = async () => {
    setShowUserModal(true)
    setLoadingInfo(true)
    setInfoError('')
    try {
      const info = await authService.me()
      setUserInfo(info)
    } catch (err) {
      setInfoError(err instanceof ApiClientError ? err.message : 'Error al cargar info del usuario')
    } finally {
      setLoadingInfo(false)
    }
  }

  const toolbarContext: LibraryToolbarContext = {
    headerActionsSlot,
    query,
    setQuery,
    year,
    setYear,
    genre,
    setGenre,
    filter,
    setFilter,
    selectedSeries,
    setSelectedSeries,
    filterOptions,
    setFilterOptions,
    filterOptionsError,
    setFilterOptionsError,
  }
  const isLibraryPage = location.pathname === '/' || location.pathname === '/biblioteca'
  const sectionTitle = location.pathname === '/raices'
    ? 'Mis raíces'
    : location.pathname === '/favoritos'
      ? 'Favoritos'
      : location.pathname === '/playlists'
        ? 'Playlists'
        : location.pathname === '/explorador'
          ? 'Explorador'
          : location.pathname === '/admin'
            ? 'Administración'
            : location.pathname === '/detalle'
              ? 'Detalle'
              : 'Biblioteca'

  return (
    <div className="app-shell">
      <header
        className={`site-header${headerVisible ? '' : ' site-header-hidden'}`}
        aria-hidden={!headerVisible}
      >
        <div className="header-main-row">
          <BrandLogo />
          <nav className="header-nav">
            <NavLink to="/" end className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              <span className="nav-icon">▤</span><span className="nav-label">Biblioteca</span>
            </NavLink>
            <NavLink to="/explorador" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              <span className="nav-icon">⌂</span><span className="nav-label">Explorador</span>
            </NavLink>
            <NavLink to="/raices" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              <span className="nav-icon">▣</span><span className="nav-label">Mis raíces</span>
            </NavLink>
            <NavLink to="/favoritos" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              <span className="nav-icon">★</span><span className="nav-label">Favoritos</span>
            </NavLink>
            <NavLink to="/playlists" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              <span className="nav-icon">≡</span><span className="nav-label">Playlists</span>
            </NavLink>
            {user?.role === 'ROLE_ADMIN' && (
              <NavLink to="/admin" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                <span className="nav-icon">⚙</span><span className="nav-label">Admin</span>
              </NavLink>
            )}
          </nav>
          <div className="header-account">
            <button type="button" className="user-chip" onClick={() => void openUserInfo()} title="Ver mi información">
              <span className="user-avatar">{user?.username?.[0]?.toUpperCase()}</span>
              <div className="user-info">
                <span className="user-name">{user?.username}</span>
                <span className="user-role">{user?.role.replace('ROLE_', '')}</span>
              </div>
            </button>
            <button type="button" className="btn btn-ghost btn-block logout-button" onClick={logout} title="Cerrar sesión">
              <span>↪</span><span className="nav-label">Cerrar sesión</span>
            </button>
          </div>
        </div>
        <div className="header-context-row">
          <h1 className="header-section-title">{sectionTitle}</h1>
          {isLibraryPage ? (
            <div className="library-toolbar-slot">
              <div className="library-toolbar">
                <input
                  className="input library-title-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Buscar por título local u original, actor o año..."
                  aria-label="Buscar por título, actor o año"
                />
                <select
                  className="input library-filter"
                  value={filter}
                  onChange={(event) => {
                    setFilter(event.target.value as LibraryFilter)
                    setSelectedSeries('')
                  }}
                >
                  <option value="all">Todos los tipos</option>
                  <option value="movie">Películas</option>
                  <option value="series">Series</option>
                  {filter === 'audio' && <option value="audio" hidden>Audio</option>}
                </select>
                <select
                  className="input"
                  value={year}
                  onChange={(event) => setYear(event.target.value)}
                  aria-label="Filtrar por año"
                >
                  <option value="">Todos los años</option>
                  {filterOptions.years.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
                <select
                  className="input"
                  value={genre}
                  onChange={(event) => setGenre(event.target.value)}
                  aria-label="Filtrar por género"
                >
                  <option value="">Todos los géneros</option>
                  {filterOptions.genres.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
            </div>
          ) : (
            <div className="header-actions-slot" ref={setHeaderActionsSlot} />
          )}
        </div>
      </header>
      <main className="content">
        <Outlet context={toolbarContext} />
      </main>

      {showUserModal && (
        <div className="modal-overlay" onClick={() => setShowUserModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Mi información</h2>
              <button type="button" className="btn btn-ghost" onClick={() => setShowUserModal(false)}>
                ✕
              </button>
            </div>
            <div className="modal-body">
              {loadingInfo ? (
                <div className="muted">Cargando...</div>
              ) : infoError ? (
                <div className="alert alert-error">{infoError}</div>
              ) : userInfo ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span className="user-avatar" style={{ width: 48, height: 48, fontSize: 18 }}>
                      {userInfo.username[0]?.toUpperCase()}
                    </span>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 16 }}>{userInfo.username}</div>
                      <div className="muted" style={{ fontSize: 13 }}>{userInfo.role.replace('ROLE_', '')}</div>
                    </div>
                  </div>
                  <div className="gnulahd-grid" style={{ marginTop: 4 }}>
                    <div>
                      <span className="muted">ID</span>
                      <br />
                      <strong>{userInfo.id}</strong>
                    </div>
                    <div>
                      <span className="muted">Usuario</span>
                      <br />
                      <strong>{userInfo.username}</strong>
                    </div>
                    <div>
                      <span className="muted">Rol</span>
                      <br />
                      <strong>{userInfo.role.replace('ROLE_', '')}</strong>
                    </div>
                    <div>
                      <span className="muted">Alta</span>
                      <br />
                      <strong>{userInfo.createdAt ? new Date(userInfo.createdAt).toLocaleString('es-AR') : '—'}</strong>
                    </div>
                  </div>
                  <p className="muted" style={{ fontSize: 12, margin: 0 }}>Info obtenida desde <code>GET /api/auth/me</code></p>
                </div>
              ) : null}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setShowUserModal(false)}>
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

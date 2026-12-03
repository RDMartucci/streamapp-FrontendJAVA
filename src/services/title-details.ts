import { api } from '../lib/api'

export interface SeasonDto {
  seasonNumber: number
  name: string
  episodeCount: number
  airDate: string | null
  posterUrl: string | null
  overview: string
}

export interface EpisodeDto {
  episodeNumber: number
  name: string
  overview: string
  airDate: string | null
  stillUrl: string | null
  voteAverage: number | null
}

export interface CastMember {
  name: string
  character: string
  profileUrl: string | null
}

export interface TitleDetail {
  title: string
  titleOriginal: string
  year: number | null
  genres: string
  overview: string
  cast: string
  castMembers?: CastMember[]
  directors: string
  trailerUrl: string
  posterUrl: string | null
  mediaType: 'movie' | 'series'
  tmdbId: number
  voteAverage: number | null
  seasons: SeasonDto[] | null
  runtime: number | null
  countries: string | null
  studios: string | null
  releaseDate: string | null
  backdropUrl: string | null
}

function saveMetadata(path: string, detail: TitleDetail, metadataProvider: 'tmdb' | 'manual'): Promise<void> {
  return api.put<void>('/poster/by-path', {
    path,
    title: detail.title ?? '',
    posterUrl: detail.posterUrl ?? '',
    year: detail.year != null ? String(detail.year) : '',
    genres: detail.genres ?? '',
    voteAverage: detail.voteAverage != null ? String(detail.voteAverage) : '',
    titleOriginal: detail.titleOriginal ?? '',
    overview: detail.overview ?? '',
    cast: detail.cast ?? '',
    castMembers: JSON.stringify(detail.castMembers ?? []),
    directors: detail.directors ?? '',
    mediaType: detail.mediaType ?? '',
    backdropUrl: detail.backdropUrl ?? '',
    tmdbId: detail.tmdbId != null ? String(detail.tmdbId) : '',
    metadataProvider,
  })
}

export const titleDetailsService = {
  async search(query: string, path?: string): Promise<TitleDetail | null> {
    const res = await api.get<TitleDetail | null>('/tmdb/search', {
      query: { q: query, ...(path ? { path } : {}) },
    })
    return (res as TitleDetail | null) ?? null
  },
  detail(tmdbId: number): Promise<TitleDetail> {
    return api.get<TitleDetail>('/tmdb/detail', { query: { tmdbId: String(tmdbId) } })
  },
  series(tmdbId: number): Promise<TitleDetail> {
    return api.get<TitleDetail>('/tmdb/series', { query: { tmdbId: String(tmdbId) } })
  },
  savePoster(path: string, detail: TitleDetail): Promise<void> {
    return saveMetadata(path, detail, 'manual')
  },
  saveDiscoveredMetadata(path: string, detail: TitleDetail): Promise<void> {
    return saveMetadata(path, detail, 'tmdb')
  },
  updateMetadata(path: string, detail: TitleDetail): Promise<void> {
    return saveMetadata(path, detail, 'manual')
  },
  searchList(query: string): Promise<TitleDetail[]> {
    return api.get<TitleDetail[]>('/tmdb/search-list', { query: { q: query } })
  },
  season(tmdbId: number, season: number): Promise<EpisodeDto[]> {
    return api.get<EpisodeDto[]>('/tmdb/season', { query: { tmdbId: String(tmdbId), season: String(season) } })
  },
}

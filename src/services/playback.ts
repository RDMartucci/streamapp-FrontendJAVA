import { api } from '../lib/api'
import type { PlaybackStatsDto } from '../types'

export interface PlaybackStartResponse {
  sessionId: string
  resumePositionSeconds: number
  reportToken?: string | null
}

export const playbackService = {
  stats(): Promise<PlaybackStatsDto[]> {
    return api.get<PlaybackStatsDto[]>('/playback/stats')
  },

  startBrowser(path: string, resume: boolean): Promise<PlaybackStartResponse> {
    return api.post<PlaybackStartResponse>('/playback/browser/start', { path, resume })
  },

  prepareVlc(path: string, resume = false): Promise<PlaybackStartResponse> {
    return api.post<PlaybackStartResponse>('/playback/vlc/prepare', { path, resume })
  },

  saveBrowserProgress(sessionId: string, positionSeconds: number): Promise<void> {
    return api.post<void>('/playback/browser/progress', { sessionId, positionSeconds })
  },
}

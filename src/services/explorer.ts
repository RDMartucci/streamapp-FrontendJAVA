import { api } from '../lib/api'
import type { ExplorerNode, ExplorerRootStatsDto } from '../types'

export const explorerService = {
  list(path?: string): Promise<ExplorerNode[]> {
    return api.get<ExplorerNode[]>('/explorer', {
      query: path ? { path } : {},
    })
  },

  stats(): Promise<ExplorerRootStatsDto[]> {
    return api.get<ExplorerRootStatsDto[]>('/explorer/stats')
  },
}
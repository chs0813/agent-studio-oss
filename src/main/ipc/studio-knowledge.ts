import { ipcMain } from 'electron'
import { z } from 'zod'
import { EvolveCommandClient } from '../studio-knowledge/evolve-command-client'
import { readStudioKnowledge } from '../studio-knowledge/studio-knowledge-reader'
import { StudioKnowledgeOperatorReview } from '../studio-knowledge/studio-knowledge-operator-review'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'

export function registerStudioKnowledgeHandlers(
  readRooms: () => RoomV2Runtime | null,
  evolve = new EvolveCommandClient()
): void {
  ipcMain.handle('studioKnowledge:read', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return readStudioKnowledge(evolve, input)
  })
  ipcMain.handle('studioKnowledge:detail', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return evolve.detail(input)
  })
  ipcMain.handle('studioKnowledge:review', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const rooms = readRooms()
    if (!rooms?.getStatus().ready) {
      return { ok: false, error: 'studio_owner_unavailable' }
    }
    return new StudioKnowledgeOperatorReview(rooms.repository, evolve).review(input)
  })
  const recordsSchema = z.object({ limit: z.number().int().min(1).max(500).optional() }).strict()
  ipcMain.handle('studioSubscriptions:rotationRecords', (event, input: unknown = {}) => {
    requireTrustedBrowserRenderer(event)
    const parsed = recordsSchema.parse(input)
    const rooms = readRooms()
    const events = rooms?.getStatus().ready ? rooms.repository.runtimeEvents : null
    return {
      available: Boolean(events),
      items: events?.list({ kind: 'quota', limit: parsed.limit ?? 100 }) ?? []
    }
  })
}

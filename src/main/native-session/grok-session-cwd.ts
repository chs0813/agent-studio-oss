import { lstatSync, opendirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

import {
  GROK_SESSION_GROUP_SCAN_MAX_ENTRIES,
  isSafeGrokSessionId,
  resolveGrokSessionsDir
} from '../../shared/grok-session-paths'

const GROK_SUMMARY_MAX_BYTES = 1024 * 1024

type GrokSessionIdentity = { cwd: string; model: string | null }

/** Resolve a local provider session only when its persisted cwd is unique and still usable. */
export function resolveGrokSessionCwd(
  sessionId: string,
  sessionsDir = resolveGrokSessionsDir()
): string | null {
  return resolveGrokSessionIdentity(sessionId, sessionsDir)?.cwd ?? null
}

export function resolveGrokSessionModel(
  sessionId: string,
  sessionsDir = resolveGrokSessionsDir()
): string | null {
  return resolveGrokSessionIdentity(sessionId, sessionsDir)?.model ?? null
}

export function normalizeGrokSessionModel(model: string | null | undefined): string | null {
  const value = model?.trim() || null
  return value === 'agent-gateway-auto' ? 'agent-gateway/auto' : value
}

function resolveGrokSessionIdentity(
  sessionId: string,
  sessionsDir: string
): GrokSessionIdentity | null {
  const id = sessionId.trim()
  if (!isSafeGrokSessionId(id)) {
    return null
  }
  const matches = new Map<string, GrokSessionIdentity>()
  let directory: ReturnType<typeof opendirSync> | undefined
  try {
    directory = opendirSync(sessionsDir)
    let scanned = 0
    for (;;) {
      const entry = directory.readSync()
      if (!entry) {
        break
      }
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        continue
      }
      scanned += 1
      if (scanned > GROK_SESSION_GROUP_SCAN_MAX_ENTRIES) {
        return null
      }
      const identity = readSessionIdentity(sessionsDir, entry.name, id)
      if (identity) {
        matches.set(JSON.stringify(identity), identity)
      }
    }
  } catch {
    return null
  } finally {
    directory?.closeSync()
  }
  return matches.size === 1 ? [...matches.values()][0]! : null
}

function readSessionIdentity(
  sessionsDir: string,
  group: string,
  sessionId: string
): GrokSessionIdentity | null {
  const groupPath = join(sessionsDir, group)
  const sessionPath = join(groupPath, sessionId)
  const summaryPath = join(sessionPath, 'summary.json')
  try {
    const groupStat = lstatSync(groupPath)
    const sessionStat = lstatSync(sessionPath)
    const summaryStat = lstatSync(summaryPath)
    if (
      !groupStat.isDirectory() ||
      groupStat.isSymbolicLink() ||
      !sessionStat.isDirectory() ||
      sessionStat.isSymbolicLink() ||
      !summaryStat.isFile() ||
      summaryStat.isSymbolicLink() ||
      summaryStat.size > GROK_SUMMARY_MAX_BYTES
    ) {
      return null
    }
    const summary: unknown = JSON.parse(readFileSync(summaryPath, 'utf8'))
    if (!summary || typeof summary !== 'object' || !('info' in summary)) {
      return null
    }
    const info = summary.info
    if (!info || typeof info !== 'object') {
      return null
    }
    const persistedId = 'id' in info && typeof info.id === 'string' ? info.id.trim() : ''
    const cwd = 'cwd' in info && typeof info.cwd === 'string' ? info.cwd.trim() : ''
    if (persistedId !== sessionId || !isAbsolute(cwd) || !statSync(cwd).isDirectory()) {
      return null
    }
    const model =
      'current_model_id' in summary && typeof summary.current_model_id === 'string'
        ? normalizeGrokSessionModel(summary.current_model_id)
        : null
    return { cwd: resolve(cwd), model }
  } catch {
    return null
  }
}

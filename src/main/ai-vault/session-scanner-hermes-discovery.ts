import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import Database from '../sqlite/sync-database'
import { columnExists } from '../opencode-usage/schema-helpers'
import { wslGatedStat } from '../native-chat/wsl-transcript-fs-access'
import type { AiVaultScanIssue, AiVaultSession } from '../../shared/ai-vault-types'
import { discoverFiles } from './session-scanner-discovery'
import {
  buildHermesSqliteCandidatePath,
  splitHermesSqliteCandidate
} from './session-scanner-hermes-sqlite-paths'
import { hermesSessionStateDependencyPath } from '../native-session/hermes-session-lifecycle'
import type { FileWithMtime, SessionFileDiscovery } from './session-scanner-types'
import { errorMessage, timestampMs } from './session-scanner-values'
import { hermesConversationListQuery } from './session-scanner-hermes-conversations'

const candidateSchema = z.object({ id: z.string(), updated_at: z.number() })

export async function discoverHermesSessions(args: {
  rootDir: string
  limit: number
  issues: AiVaultScanIssue[]
}): Promise<SessionFileDiscovery> {
  const legacy = await discoverFiles({
    ...args,
    agent: 'hermes',
    extensions: ['.json'],
    filePredicate: (path) =>
      basename(path) === 'sessions.json' || basename(path).startsWith('session_'),
    contentDependencyPath: hermesSessionStateDependencyPath
  })
  const dbPath = join(dirname(args.rootDir), 'state.db')
  let db: Database | undefined
  try {
    const stat = await wslGatedStat(dbPath, 'scan')
    db = new Database(dbPath, { readonly: true, fileMustExist: true })
    const where = hermesVisibleSessionWhere(db)
    const rows = db.prepare(hermesConversationListQuery(db, where)).all(args.limit)
    const dependencyPath = hermesSessionStateDependencyPath(
      buildHermesSqliteCandidatePath(dbPath, 'dependency')
    )
    const dependency = await wslGatedStat(dependencyPath, 'scan')
    const files: FileWithMtime[] = rows.map((value) => {
      const row = candidateSchema.parse(value)
      const mtimeMs = timestampMs(row.updated_at)
      return {
        path: buildHermesSqliteCandidatePath(dbPath, row.id),
        mtimeMs,
        modifiedAt: new Date(mtimeMs).toISOString(),
        sidecar: {
          path: `${dbPath}:${dependencyPath}:${stat.mtimeMs}:${stat.size}`,
          mtimeMs: dependency.mtimeMs,
          sizeBytes: dependency.size
        }
      }
    })
    const nativeIds = new Set(rows.map((row) => candidateSchema.parse(row).id))
    const legacyFiles = legacy.files.filter((file) => {
      const id = basename(file.path, '.json')
      return !nativeIds.has(id) && !nativeIds.has(id.replace(/^session_/, ''))
    })
    return { ...legacy, files: [...files, ...legacyFiles] }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      args.issues.push({ agent: 'hermes', path: dbPath, message: errorMessage(error) })
    }
    return legacy
  } finally {
    db?.close()
  }
}

function hermesVisibleSessionWhere(db: Database): string {
  const filters: string[] = []
  if (columnExists(db, 'sessions', 'parent_session_id')) {
    const admitted = ['s.parent_session_id IS NULL']
    if (columnExists(db, 'sessions', 'model_config')) {
      const config = 'CASE WHEN json_valid(s.model_config) THEN s.model_config ELSE NULL END'
      admitted.push(
        `json_extract(${config}, '$._branched_from') IS NOT NULL`,
        `json_extract(${config}, '$._reset_from') IS NOT NULL`
      )
      filters.push(`json_extract(${config}, '$._delegate_from') IS NULL`)
    }
    if (columnExists(db, 'sessions', 'end_reason')) {
      admitted.push(`EXISTS (SELECT 1 FROM sessions p WHERE p.id = s.parent_session_id
        AND p.end_reason = 'branched' AND s.started_at >= p.ended_at)`)
      if (columnExists(db, 'sessions', 'session_key')) {
        admitted.push(`EXISTS (SELECT 1 FROM sessions p WHERE p.id = s.parent_session_id
          AND p.end_reason IN ('session_reset', 'session_switch', 'idle', 'daily', 'suspended', 'resume_pending_expired')
          AND s.session_key IS NOT NULL AND s.session_key != '' AND s.session_key = p.session_key)`)
      }
    }
    // Match the original picker: branch/reset conversations stay visible, compression/delegation do not.
    filters.push(`(${admitted.join(' OR ')})`)
  }
  if (columnExists(db, 'sessions', 'hidden')) {
    const archived = columnExists(db, 'sessions', 'archived') ? ' OR s.archived = 1' : ''
    filters.push(`(s.hidden = 0${archived})`)
  }
  return filters.length ? `WHERE ${filters.join(' AND ')}` : ''
}

/** SQLite owns migrated identities; a profile's unmigrated JSON history stays readable. */
export function dedupeHermesSessions(sessions: AiVaultSession[]): AiVaultSession[] {
  const winners = new Map<string, AiVaultSession>()
  for (const session of sessions) {
    if (session.agent !== 'hermes') {
      continue
    }
    const sqlite = splitHermesSqliteCandidate(session.filePath)
    const home = sqlite ? dirname(sqlite.dbPath) : dirname(dirname(session.filePath))
    const key = `${session.executionHostId}:${home}:${session.sessionId}`
    const previous = winners.get(key)
    if (!previous || sqlite) {
      winners.set(key, session)
    }
  }
  const retained = new Set(winners.values())
  return sessions.filter((session) => session.agent !== 'hermes' || retained.has(session))
}

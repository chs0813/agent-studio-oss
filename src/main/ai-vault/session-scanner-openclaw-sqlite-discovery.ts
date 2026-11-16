import { observeOpenClawSqliteAgentStore } from '../native-session/openclaw-sqlite-transcript-history'
import type { SessionSidecarObservation } from './session-sidecar-stat'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import type { AiVaultScanIssue } from '../../shared/ai-vault-types'
import {
  listOpenClawSqliteSessions,
  listOpenClawSqliteStorePaths,
  type OpenClawSqliteSession
} from '../native-session/openclaw-sqlite-store'
import {
  buildOpenClawSqliteCandidatePath,
  splitOpenClawSqliteCandidate
} from './session-scanner-openclaw-sqlite-paths'
import type {
  AiVaultScanOptions,
  FileWithMtime,
  SessionFileDiscovery
} from './session-scanner-types'
import { errorMessage } from './session-scanner-values'
import { wslGatedStat } from '../native-chat/wsl-transcript-fs-access'

/** Discover OpenClaw 2026.9+ sessions from the agent-owned SQLite stores. */
export async function discoverOpenClawSqliteSessions(args: {
  options: AiVaultScanOptions
  wslHomeDirs: readonly string[]
  limit: number
  issues: AiVaultScanIssue[]
}): Promise<SessionFileDiscovery> {
  const stateDirs = [
    args.options.openclawStateDir ??
      (process.env.OPENCLAW_STATE_DIR?.trim() || join(homedir(), '.openclaw')),
    ...args.wslHomeDirs.map((homeDir) => join(homeDir, '.openclaw'))
  ]
  const dbPaths = args.options.openclawDbPaths ?? stateDirs.flatMap(listOpenClawSqliteStorePaths)
  const uniqueDbPaths = [...new Set(dbPaths)]
  const candidates = (
    await Promise.all(
      uniqueDbPaths.map(async (dbPath) => {
        try {
          const sizeBytes = await databaseSize(dbPath)
          const sidecars = new Map<string, SessionSidecarObservation>()
          return listOpenClawSqliteSessions(dbPath, args.limit).map((session) => {
            const agent = session.sessionKey.split(':')[1] ?? ''
            let sidecar = sidecars.get(agent)
            if (sidecar === undefined) {
              sidecar = observeOpenClawSqliteAgentStore(
                dirname(dirname(dbPath)),
                session.sessionKey
              )
              sidecars.set(agent, sidecar)
            }
            return { ...sessionToCandidate(session, dbPath, sizeBytes), sidecar }
          })
        } catch (error) {
          args.issues.push({ agent: 'openclaw', path: dbPath, message: errorMessage(error) })
          return []
        }
      })
    )
  ).flat()
  const bySessionKey = new Map<string, FileWithMtime>()
  for (const candidate of candidates) {
    const session = splitCandidate(candidate)
    const previous = session ? bySessionKey.get(session) : undefined
    if (!previous || candidate.mtimeMs > previous.mtimeMs) {
      if (session) {
        bySessionKey.set(session, candidate)
      }
    }
  }
  return {
    agent: 'openclaw',
    rootDir: stateDirs.join(delimiter),
    files: [...bySessionKey.values()]
      .sort((left, right) => right.mtimeMs - left.mtimeMs)
      .slice(0, args.limit)
  }
}

function sessionToCandidate(
  session: OpenClawSqliteSession,
  dbPath: string,
  sizeBytes: number | undefined
): FileWithMtime {
  return {
    path: buildOpenClawSqliteCandidatePath(dbPath, session.sessionKey),
    mtimeMs: session.updatedAt,
    modifiedAt: new Date(session.updatedAt).toISOString(),
    sizeBytes
  }
}

function splitCandidate(file: FileWithMtime): string | null {
  return splitOpenClawSqliteCandidate(file.path)?.sessionKey ?? null
}

async function databaseSize(dbPath: string): Promise<number | undefined> {
  try {
    return (await wslGatedStat(dbPath, 'scan')).size
  } catch {
    return undefined
  }
}

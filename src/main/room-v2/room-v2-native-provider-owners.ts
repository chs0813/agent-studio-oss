import { closeSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import type { AgentProviderSessionMetadata } from '../../shared/agent-session-resume'
import {
  GROK_CHAT_HISTORY_FILE,
  isGrokChatHistoryPath,
  isSafeGrokSessionId,
  resolveGrokSessionsDir
} from '../../shared/grok-session-paths'
import { isDurableOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'
import { canonicalDirectory, containedFile, isRegularFile } from './room-v2-native-owner-paths'
import {
  listOpenClawSqliteStorePaths,
  readOpenClawSqliteSession
} from '../native-session/openclaw-sqlite-store'

const MAX_CLAUDE_PROJECT_DIRS = 2_048
const MAX_CLAUDE_HEADER_BYTES = 65_536
const MAX_GROK_SESSION_GROUPS = 2_048

type ResolvedNativeStoreOwner = Readonly<{
  root: string
  profile: string | null
  store: string
}>

export function nativeOwnerReference(provider: string, owner: ResolvedNativeStoreOwner): string {
  return `native-owner:v1:${createHash('sha256')
    .update(JSON.stringify([provider, owner.root, owner.profile, owner.store]))
    .digest('hex')}`
}

/** Recover a legacy transcript anchor by bounded metadata names, never transcript contents. */
export function hasNativeOwnerReference(
  provider: 'claude' | 'grok',
  root: string,
  ownerRef: string
): boolean {
  const stores = join(root, provider === 'claude' ? 'projects' : 'sessions')
  let remaining = 4_096
  for (const group of safeDirectories(stores, MAX_CLAUDE_PROJECT_DIRS)) {
    const directory = join(stores, group)
    for (const entry of readdirSync(directory, { withFileTypes: true }).slice(0, remaining)) {
      remaining--
      if (
        provider === 'claude'
          ? !entry.isFile() || extname(entry.name) !== '.jsonl'
          : !entry.isDirectory()
      ) {
        continue
      }
      const store =
        provider === 'claude'
          ? join(directory, entry.name)
          : join(directory, entry.name, GROK_CHAT_HISTORY_FILE)
      if (
        nativeOwnerReference(provider, { root, profile: null, store }) === ownerRef &&
        containedFile(root, store) === store
      ) {
        return true
      }
    }
    if (remaining === 0) {
      return false
    }
  }
  return false
}

/** Read-only Claude owner proof. No transcript content is copied into Studio. */
export function resolveClaudeOwner(
  home: string,
  session: AgentProviderSessionMetadata
): ResolvedNativeStoreOwner {
  const root = canonicalDirectory(home)
  const transcript = session.transcriptPath
    ? verifyClaudeTranscript(root, session.transcriptPath, session.id)
    : findClaudeTranscript(root, session.id)
  if (!transcript) {
    throw new Error('room_native_session_missing')
  }
  return { root, profile: null, store: transcript }
}

/** Read-only Grok owner proof over the native sessions/<cwd>/<id> layout. */
export function resolveGrokOwner(
  home: string,
  session: AgentProviderSessionMetadata
): ResolvedNativeStoreOwner {
  const root = canonicalDirectory(home)
  const transcript = session.transcriptPath
    ? verifyGrokTranscript(root, session.transcriptPath, session.id)
    : findGrokTranscript(root, session.id)
  if (!transcript) {
    throw new Error('room_native_session_missing')
  }
  return { root, profile: null, store: transcript }
}

/** Read-only OpenClaw owner proof from the OpenClaw 2026.9+ SQLite store. */
export function resolveOpenClawOwner(
  home: string,
  session: AgentProviderSessionMetadata
): ResolvedNativeStoreOwner {
  const root = canonicalDirectory(home)
  if (!isDurableOpenClawGatewaySessionKey(session.id)) {
    throw new Error('room_native_session_missing')
  }
  const sqliteMatches = listOpenClawSqliteStorePaths(root).filter(
    (dbPath) => readOpenClawSqliteSession(dbPath, session.id) !== null
  )
  if (sqliteMatches.length !== 1) {
    throw new Error('room_native_session_missing')
  }
  return { root, profile: null, store: sqliteMatches[0]! }
}

function verifyClaudeTranscript(root: string, path: string, sessionId: string): string {
  const canonical = containedFile(root, path)
  if (extname(canonical) !== '.jsonl' || !claudeTranscriptContainsSession(canonical, sessionId)) {
    throw new Error('room_native_source_mismatch')
  }
  return canonical
}

function findClaudeTranscript(root: string, sessionId: string): string | null {
  const projects = join(root, 'projects')
  const matches: string[] = []
  for (const project of safeDirectories(projects, MAX_CLAUDE_PROJECT_DIRS)) {
    const candidate = join(projects, project, `${sessionId}.jsonl`)
    if (isRegularFile(candidate) && claudeTranscriptContainsSession(candidate, sessionId)) {
      matches.push(realpathSync(candidate))
      if (matches.length > 1) {
        return null
      }
    }
  }
  return matches[0] ?? null
}

function claudeTranscriptContainsSession(path: string, sessionId: string): boolean {
  if (basename(path, extname(path)) === sessionId) {
    return true
  }
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(MAX_CLAUDE_HEADER_BYTES)
    const length = readSync(fd, buffer, 0, buffer.length, 0)
    for (const line of buffer.subarray(0, length).toString('utf8').split(/\r?\n/u)) {
      if (!line.trim()) {
        continue
      }
      try {
        const row = JSON.parse(line) as Record<string, unknown>
        if (row.sessionId === sessionId || row.session_id === sessionId) {
          return true
        }
      } catch {
        // Ignore unrelated or partial transcript rows within the bounded head.
      }
    }
    return false
  } finally {
    closeSync(fd)
  }
}

function verifyGrokTranscript(root: string, path: string, sessionId: string): string {
  const canonical = containedFile(root, path)
  const sessionsRoot = canonicalDirectory(resolveGrokSessionsDir({ GROK_HOME: root }, root))
  const within = relative(sessionsRoot, canonical)
  if (
    !isGrokChatHistoryPath(canonical, sessionId) ||
    !within ||
    within === '..' ||
    within.startsWith(`..${sep}`) ||
    isAbsolute(within)
  ) {
    throw new Error('room_native_source_mismatch')
  }
  return canonical
}

function findGrokTranscript(root: string, sessionId: string): string | null {
  if (!isSafeGrokSessionId(sessionId)) {
    return null
  }
  const sessionsRoot = resolveGrokSessionsDir({ GROK_HOME: root }, root)
  const matches: string[] = []
  for (const group of safeDirectories(sessionsRoot, MAX_GROK_SESSION_GROUPS)) {
    const candidate = join(sessionsRoot, group, sessionId, GROK_CHAT_HISTORY_FILE)
    if (!isRegularFile(candidate)) {
      continue
    }
    try {
      const canonical = containedFile(root, candidate)
      if (!isGrokChatHistoryPath(canonical, sessionId)) {
        continue
      }
      matches.push(canonical)
      if (matches.length > 1) {
        return null
      }
    } catch {
      // Ignore a candidate that escapes the provider-owned root.
    }
  }
  return matches[0] ?? null
}

function safeDirectories(root: string, limit: number): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .slice(0, limit)
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

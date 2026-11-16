import { closeSync, openSync, readSync, readdirSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'
import { z } from 'zod'
import {
  hasUnsafeProviderSessionIdChars,
  type AgentProviderSessionMetadata
} from '../../shared/agent-session-resume'
import { getWorkBuddyDesktopSession } from '../native-session/workbuddy-desktop-sessions'
import { canonicalDirectory, containedFile, isRegularFile } from './room-v2-native-owner-paths'

/** Verify original desktop metadata or the SDK's durable session header, read-only. */
export function resolveWorkBuddyOwner(home: string, session: AgentProviderSessionMetadata) {
  if (!session.id || /[\\/]/.test(session.id) || hasUnsafeProviderSessionIdChars(session.id)) {
    throw new Error('room_native_session_invalid')
  }
  const root = canonicalDirectory(home)
  const database = join(root, 'workbuddy.db')
  if (isRegularFile(database)) {
    const store = containedFile(root, database)
    const original = getWorkBuddyDesktopSession(store, session.id)
    if (original) {
      if (original.deletedAtMs !== null) {
        throw new Error('room_native_session_missing')
      }
      if (session.transcriptPath) {
        verifyTranscript(root, session.transcriptPath, session.id)
      }
      return { root, profile: null, store }
    }
  }
  const store = session.transcriptPath
    ? verifyTranscript(root, session.transcriptPath, session.id)
    : findTranscript(root, session.id)
  if (!store) {
    throw new Error('room_native_session_missing')
  }
  return { root, profile: null, store }
}

function verifyTranscript(root: string, path: string, sessionId: string): string {
  const store = containedFile(root, path)
  if (
    relative(root, store).split(sep)[0] !== 'projects' ||
    basename(store) !== `${sessionId}.jsonl`
  ) {
    throw new Error('room_native_source_mismatch')
  }
  const fd = openSync(store, 'r')
  try {
    const buffer = Buffer.alloc(65_536)
    const length = readSync(fd, buffer, 0, buffer.length, 0)
    const newline = buffer.subarray(0, length).indexOf(10)
    if (newline === -1) {
      throw new Error('room_native_header_unavailable')
    }
    let row: unknown
    try {
      row = JSON.parse(buffer.subarray(0, newline).toString('utf8'))
    } catch {
      throw new Error('room_native_header_invalid')
    }
    if (
      !z.object({ type: z.literal('session-meta'), sessionId: z.literal(sessionId) }).safeParse(row)
        .success
    ) {
      throw new Error('room_native_session_mismatch')
    }
    return store
  } finally {
    closeSync(fd)
  }
}

function findTranscript(root: string, sessionId: string): string | null {
  const projects = join(root, 'projects')
  let directories
  try {
    directories = readdirSync(projects, { withFileTypes: true })
  } catch {
    return null
  }
  if (directories.length > 2_048) {
    throw new Error('room_native_owner_scan_limit')
  }
  const matches: string[] = []
  for (const directory of directories) {
    if (!directory.isDirectory()) {
      continue
    }
    const candidate = join(projects, directory.name, `${sessionId}.jsonl`)
    if (!isRegularFile(candidate)) {
      continue
    }
    matches.push(verifyTranscript(root, candidate, sessionId))
    if (matches.length > 1) {
      throw new Error('room_native_session_ambiguous')
    }
  }
  return matches[0] ?? null
}

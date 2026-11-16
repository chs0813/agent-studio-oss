import { basename } from 'node:path'

export function buildHermesSqliteCandidatePath(dbPath: string, sessionId: string): string {
  return `${dbPath}#${encodeURIComponent(sessionId)}`
}

export function splitHermesSqliteCandidate(
  path: string
): { dbPath: string; sessionId: string } | null {
  const separator = path.lastIndexOf('#')
  if (separator <= 0) {
    return null
  }
  const dbPath = path.slice(0, separator)
  let sessionId: string
  try {
    sessionId = decodeURIComponent(path.slice(separator + 1))
  } catch {
    return null
  }
  return basename(dbPath) === 'state.db' && sessionId.length > 0 && sessionId.length <= 512
    ? { dbPath, sessionId }
    : null
}

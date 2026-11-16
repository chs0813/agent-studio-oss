import { dirname, join, resolve } from 'node:path'
import type { AiVaultSession } from '../../shared/ai-vault-types'

export function withCodexArchiveState(session: AiVaultSession | null): AiVaultSession | null {
  return session
    ? { ...session, providerArchived: isCodexArchivedTranscript(session.filePath) }
    : null
}

/** Keep both native history locations under the same original CODEX_HOME. */
export function codexHistoryDirs(sessionsDirs: readonly string[]): string[] {
  return uniqueCodexSessionsDirs(
    sessionsDirs.flatMap((dir) => [dir, join(dirname(dir), 'archived_sessions')])
  )
}

export function isCodexArchivedTranscript(filePath: string): boolean {
  const directories = filePath.replace(/\\/g, '/').split('/').slice(0, -1)
  // A CODEX_HOME itself may be inside an archived_sessions-named directory.
  return directories.lastIndexOf('archived_sessions') > directories.lastIndexOf('sessions')
}

export function codexHomeForSessionsDir(
  sessionsDir: string,
  defaultCodexHomeDir: string
): string | null {
  const codexHome = dirname(sessionsDir)
  return codexHome === defaultCodexHomeDir ? null : codexHome
}

export function uniqueCodexSessionsDirs(paths: readonly string[]): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const path of paths) {
    const trimmed = path.trim()
    if (!trimmed) {
      continue
    }
    const key = resolve(trimmed)
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    unique.push(trimmed)
  }
  return unique
}

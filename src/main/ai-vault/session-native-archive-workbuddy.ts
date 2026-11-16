import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { AiVaultSetSessionArchivedArgs } from '../../shared/ai-vault-session-archive'
import { resolveInstalledWorkBuddyRuntime } from '../native-session/workbuddy-installed-runtime'
import { getWorkBuddyDesktopSession } from '../native-session/workbuddy-desktop-sessions'
import { setWorkBuddyDesktopSessionArchived } from '../native-session/workbuddy-original-registration'

export async function setNativeWorkBuddySessionArchived(
  args: Extract<AiVaultSetSessionArchivedArgs, { agent: 'workbuddy' }>
) {
  const runtime = await resolveInstalledWorkBuddyRuntime()
  const dbPath = join(runtime.providerHome, 'workbuddy.db')
  if (realpathSync(args.filePath) !== realpathSync(dbPath)) {
    throw new Error('native_archive_source_outside_owner')
  }
  const row = getWorkBuddyDesktopSession(dbPath, args.sessionId)
  if (!row || row.deletedAtMs !== null) {
    throw new Error('workbuddy_original_session_unavailable')
  }
  await setWorkBuddyDesktopSessionArchived(
    runtime,
    {
      agent: 'workbuddy',
      sessionId: args.sessionId,
      cwd: row.cwd
    },
    args.archived
  )
  return {
    agent: 'workbuddy' as const,
    sessionId: args.sessionId,
    filePath: dbPath,
    providerArchived: args.archived
  }
}

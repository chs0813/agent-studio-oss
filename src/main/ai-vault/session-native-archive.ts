import { setNativeHermesSessionArchived } from './session-native-archive-hermes'
import { AiVaultSetSessionArchivedParams } from '../../shared/rpc-contract/ai-vault-params'
import { existsSync, realpathSync } from 'node:fs'
import { setNativeOpenClawSessionArchived } from './session-native-archive-openclaw'
import { dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { AiVaultSetSessionArchivedResult } from '../../shared/ai-vault-session-archive'
import { isPathInsideOrEqual } from '../../shared/cross-platform-path'
import { resolveCodexCommand } from '../codex-cli/command'
import { runCodexAppServerSession } from '../codex/codex-app-server-session'
import { getSpawnArgsForWindows } from '../win32-utils'
import { configuredAdditionalCodexHomePaths } from './cached-session-list'
import { AI_VAULT_AGENT_SOURCES } from './session-scanner-agent-sources'
import { isCodexArchivedTranscript } from './session-scanner-codex-paths'
import { setNativeWorkBuddySessionArchived } from './session-native-archive-workbuddy'

const argsSchema = AiVaultSetSessionArchivedParams.and(
  z.object({ executionHostId: z.literal('local') })
)
const threadSchema = z.object({
  thread: z.object({
    id: z.string(),
    path: z.string(),
    status: z.object({ type: z.enum(['notLoaded', 'idle', 'active', 'systemError']) })
  })
})

/** Use the original RPC owner with its exact discovered home, never move provider files ourselves. */
export async function setNativeSessionArchived(
  raw: unknown
): Promise<AiVaultSetSessionArchivedResult> {
  const args = argsSchema.parse(raw)
  if (args.agent === 'workbuddy') {
    return setNativeWorkBuddySessionArchived(args)
  }
  if (args.agent === 'hermes') {
    return setNativeHermesSessionArchived(args)
  }
  if (args.agent === 'openclaw') {
    return setNativeOpenClawSessionArchived(args)
  }
  // WSL paths need a guest-side owner; the desktop must not run Codex against their UNC home.
  if (!isAbsolute(args.codexHome) || args.codexHome.startsWith('\\\\')) {
    throw new Error('native_archive_host_unsupported')
  }
  const home = realpathSync(args.codexHome)
  const file = realpathSync(args.filePath)
  const source = AI_VAULT_AGENT_SOURCES.codex
  if (!source) {
    throw new Error('native_archive_unsupported')
  }
  const roots = source.rootDirs(
    {
      additionalCodexSessionsDirs: configuredAdditionalCodexHomePaths().map((path) =>
        join(path, 'sessions')
      )
    },
    []
  )
  const root = roots.find(
    (path) => existsSync(path) && isPathInsideOrEqual(realpathSync(path), file)
  )
  if (
    !root ||
    realpathSync(dirname(root)) !== home ||
    !isPathInsideOrEqual(realpathSync(root), file)
  ) {
    throw new Error('native_archive_source_outside_owner')
  }
  const command = resolveCodexCommand()
  const { spawnCmd, spawnArgs } = getSpawnArgsForWindows(command, ['app-server'])
  return runCodexAppServerSession(
    {
      command: spawnCmd,
      args: spawnArgs,
      cliPath: command,
      env: { CODEX_HOME: home },
      timeoutMs: 30_000
    },
    async ({ request }) => {
      const before = threadSchema.parse(
        await request('thread/read', { threadId: args.sessionId, includeTurns: false })
      ).thread
      if (before.id !== args.sessionId || realpathSync(before.path) !== file) {
        throw new Error('native_archive_session_mismatch')
      }
      if (before.status.type === 'active' || before.status.type === 'systemError') {
        throw new Error('native_session_busy')
      }
      await request(args.archived ? 'thread/archive' : 'thread/unarchive', {
        threadId: args.sessionId
      })
      const after = threadSchema.parse(
        await request('thread/read', { threadId: args.sessionId, includeTurns: false })
      ).thread
      const path = realpathSync(after.path)
      if (
        after.id !== args.sessionId ||
        ![join(home, 'sessions'), join(home, 'archived_sessions')].some((root) =>
          isPathInsideOrEqual(root, path)
        ) ||
        isCodexArchivedTranscript(path) !== args.archived
      ) {
        throw new Error('native_archive_readback_mismatch')
      }
      return {
        sessionId: after.id,
        filePath: path,
        codexHome: home,
        providerArchived: args.archived
      }
    }
  )
}

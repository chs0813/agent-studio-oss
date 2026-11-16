import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { isDurableOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'
import { z } from 'zod'
import type {
  AiVaultSetSessionArchivedArgs,
  AiVaultSetSessionArchivedResult
} from '../../shared/ai-vault-session-archive'
import { resolveOpenClawLaunch } from '../native-session/openclaw-acp-support'
import { requestOpenClawGatewaySession } from '../native-session/openclaw-gateway-session-request'
import {
  listOpenClawSqliteStorePaths,
  OPENCLAW_SQLITE_STORE_NAME
} from '../native-session/openclaw-sqlite-store'
import { readOpenClawSqliteSessionLifecycle } from '../native-session/openclaw-sqlite-transcript-history'
import { splitOpenClawSqliteCandidate } from './session-scanner-openclaw-sqlite-paths'

const describeSchema = z.object({
  session: z.object({
    key: z.string(),
    sessionId: z.string().min(1),
    archived: z.boolean()
  })
})
const patchSchema = z.object({ ok: z.literal(true), key: z.string() })

export async function setNativeOpenClawSessionArchived(
  args: Extract<AiVaultSetSessionArchivedArgs, { agent: 'openclaw' }>
): Promise<AiVaultSetSessionArchivedResult> {
  const candidate =
    splitOpenClawSqliteCandidate(args.filePath) ??
    (basename(args.filePath) === OPENCLAW_SQLITE_STORE_NAME &&
    isDurableOpenClawGatewaySessionKey(args.sessionId)
      ? { dbPath: args.filePath, sessionKey: args.sessionId }
      : null)
  if (
    !candidate ||
    candidate.sessionKey !== args.sessionId ||
    candidate.dbPath.startsWith('\\\\')
  ) {
    throw new Error('native_archive_source_outside_owner')
  }
  const stateDir = realpathSync(
    process.env.OPENCLAW_STATE_DIR?.trim() || join(homedir(), '.openclaw')
  )
  const dbPath = realpathSync(candidate.dbPath)
  if (!listOpenClawSqliteStorePaths(stateDir).includes(dbPath)) {
    throw new Error('native_archive_source_outside_owner')
  }
  const native = readOpenClawSqliteSessionLifecycle(stateDir, args.sessionId)
  if (!native) {
    throw new Error('native_archive_owner_unavailable')
  }
  const options = {
    ...resolveOpenClawLaunch(undefined, join(stateDir, 'service-env')),
    cwd: stateDir,
    timeoutMs: 30_000
  }
  const read = async () =>
    describeSchema.parse(
      await requestOpenClawGatewaySession(options, 'sessions.describe', { key: args.sessionId })
    ).session
  const before = await read()
  if (before.key !== args.sessionId || before.sessionId !== native.sessionId) {
    throw new Error('native_archive_session_mismatch')
  }
  const patched = patchSchema.parse(
    await requestOpenClawGatewaySession(options, 'sessions.patch', {
      key: args.sessionId,
      expectedSessionId: before.sessionId,
      archived: args.archived
    })
  )
  if (patched.key !== args.sessionId) {
    throw new Error('native_archive_readback_mismatch')
  }
  const after = await read()
  if (
    after.key !== args.sessionId ||
    after.sessionId !== before.sessionId ||
    after.archived !== args.archived
  ) {
    throw new Error('native_archive_readback_mismatch')
  }
  return {
    agent: 'openclaw',
    sessionId: args.sessionId,
    filePath: args.filePath,
    providerArchived: after.archived
  }
}

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { AiVaultSetSessionArchivedArgs } from '../../shared/ai-vault-session-archive'
import { normalizeHermesProfileName } from '../../shared/hermes-profile-identity'
import { HermesArchiveOwner } from '../native-session/hermes-archive-owner'
import { readHermesSessionLifecycle } from '../native-session/hermes-session-lifecycle'
import { hermesReceiptDatabasePath } from '../native-session/hermes-durable-receipt'
import { splitHermesSqliteCandidate } from './session-scanner-hermes-sqlite-paths'

export async function setNativeHermesSessionArchived(
  args: Extract<AiVaultSetSessionArchivedArgs, { agent: 'hermes' }>
) {
  const home = join(homedir(), '.hermes')
  const source = splitHermesSqliteCandidate(args.filePath)
  const stateHome = source ? dirname(source.dbPath) : dirname(dirname(args.filePath))
  const parts = relative(home, stateHome).split(sep)
  const profile = stateHome === home ? null : normalizeHermesProfileName(parts[1])
  if (
    !isAbsolute(args.filePath) ||
    args.filePath.startsWith('\\\\') ||
    (source
      ? source.sessionId !== args.sessionId
      : basename(args.filePath) !== `${args.sessionId}.json`) ||
    (stateHome !== home && (parts.length !== 2 || parts[0] !== 'profiles' || !profile)) ||
    realpathSync(stateHome) !== realpathSync(dirname(hermesReceiptDatabasePath(home, profile)))
  ) {
    throw new Error('native_archive_source_mismatch')
  }
  const before = readHermesSessionLifecycle(stateHome, args.sessionId)
  if (!before || before.sessionId !== args.sessionId) {
    throw new Error('native_archive_source_mismatch')
  }
  const owner = new HermesArchiveOwner({ hermesHome: home, profile })
  try {
    await owner.setSessionArchived(args.sessionId, args.archived)
    const after = readHermesSessionLifecycle(stateHome, args.sessionId)
    if (!after || after.sessionId !== args.sessionId || after.archived !== args.archived) {
      throw new Error('native_archive_readback_mismatch')
    }
    return {
      agent: 'hermes' as const,
      sessionId: args.sessionId,
      filePath: args.filePath,
      providerArchived: after.archived
    }
  } finally {
    await owner.close()
  }
}

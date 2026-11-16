import {
  buildOpenClawSqliteCandidatePath,
  splitOpenClawSqliteCandidate
} from './session-scanner-openclaw-sqlite-paths'
import type { AiVaultSetSessionArchivedArgs } from '../../shared/ai-vault-session-archive'
import { invalidateAiVaultSessionListCache } from './cached-session-list'
import { invalidateSessionParseCacheEntry } from './session-scanner-parse-cache'
import { invalidateAiVaultBackgroundCache } from './session-scanner-background'
import { setNativeSessionArchived } from './session-native-archive'
import { dirname, join } from 'node:path'
import {
  buildHermesSqliteCandidatePath,
  splitHermesSqliteCandidate
} from './session-scanner-hermes-sqlite-paths'

export async function setCachedNativeSessionArchived(
  args: AiVaultSetSessionArchivedArgs | undefined,
  invalidateHostList?: () => void
) {
  const paths = typeof args?.filePath === 'string' ? [args.filePath] : []
  if (args?.agent === 'openclaw') {
    const dbPath = splitOpenClawSqliteCandidate(args.filePath)?.dbPath ?? args.filePath
    paths.push(buildOpenClawSqliteCandidatePath(dbPath, args.sessionId))
  }
  if (args?.agent === 'hermes') {
    const dbPath =
      splitHermesSqliteCandidate(args.filePath)?.dbPath ??
      join(dirname(dirname(args.filePath)), 'state.db')
    paths.push(buildHermesSqliteCandidatePath(dbPath, args.sessionId))
  }
  try {
    const result = await setNativeSessionArchived(args)
    paths.push(result.filePath)
    return result
  } finally {
    // Native mutation may succeed before readback fails; always reload its owner.
    invalidateHostList?.()
    invalidateAiVaultSessionListCache()
    for (const path of paths) {
      invalidateSessionParseCacheEntry(path)
    }
    await invalidateAiVaultBackgroundCache(paths).catch((error) => {
      console.warn('[ai-vault] archive cache invalidation failed:', error)
    })
  }
}

import { ipcMain } from 'electron'
import { parseExecutionHostId } from '../../shared/execution-host'
import type {
  AiVaultSetSessionArchivedArgs,
  AiVaultSetSessionArchivedResult
} from '../../shared/ai-vault-session-archive'
import { setCachedNativeSessionArchived } from '../ai-vault/session-native-archive-cache'

export type AiVaultArchiveHandlerOptions = {
  setSshSessionArchived?: (
    targetId: string,
    args: AiVaultSetSessionArchivedArgs
  ) => Promise<AiVaultSetSessionArchivedResult>
  setRuntimeSessionArchived?: (
    environmentId: string,
    args: AiVaultSetSessionArchivedArgs
  ) => Promise<AiVaultSetSessionArchivedResult>
}

type ArchiveDeps = AiVaultArchiveHandlerOptions & {
  invalidateMultiHostListCache: () => void
}

export function registerAiVaultArchiveHandler(deps: ArchiveDeps): void {
  ipcMain.handle(
    'aiVault:setSessionArchived',
    async (_event, args?: AiVaultSetSessionArchivedArgs) => {
      const host = parseExecutionHostId(args?.executionHostId)
      if (host?.kind === 'ssh' && args) {
        try {
          if (!deps.setSshSessionArchived) {
            throw new Error('native_archive_host_unavailable')
          }
          return await deps.setSshSessionArchived(host.targetId, args)
        } finally {
          deps.invalidateMultiHostListCache()
        }
      }
      if (host?.kind === 'runtime' && args) {
        try {
          if (!deps.setRuntimeSessionArchived) {
            throw new Error('native_archive_host_unavailable')
          }
          return await deps.setRuntimeSessionArchived(host.environmentId, args)
        } finally {
          deps.invalidateMultiHostListCache()
        }
      }
      return setCachedNativeSessionArchived(args, deps.invalidateMultiHostListCache)
    }
  )
}

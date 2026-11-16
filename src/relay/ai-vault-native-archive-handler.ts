import { AiVaultSetSessionArchivedParams } from '../shared/rpc-contract/ai-vault-params'
import { LOCAL_EXECUTION_HOST_ID } from '../shared/execution-host'
import { SSH_AI_VAULT_SET_SESSION_ARCHIVED_METHOD } from '../shared/ssh-ai-vault-relay'
import { setNativeSessionArchived } from '../main/ai-vault/session-native-archive'
import type { RelayDispatcher } from './dispatcher'
import { configureAiVaultSessionSources } from '../main/ai-vault/cached-session-list'

export function configureRelayAiVaultSessionSources(): void {
  configureAiVaultSessionSources({
    getAdditionalCodexHomePaths: () => {
      const home = process.env.CODEX_HOME?.trim()
      return home ? [home] : []
    }
  })
}

export function registerRelayNativeArchiveHandler(
  dispatcher: Pick<RelayDispatcher, 'onRequest'>,
  archive = setNativeSessionArchived
): void {
  configureRelayAiVaultSessionSources()
  dispatcher.onRequest(SSH_AI_VAULT_SET_SESSION_ARCHIVED_METHOD, async (raw, context) => {
    const params = AiVaultSetSessionArchivedParams.parse(raw)
    context.signal?.throwIfAborted()
    // The relay is the execution owner; an incoming host stamp never redirects it.
    return archive({ ...params, executionHostId: LOCAL_EXECUTION_HOST_ID })
  })
}

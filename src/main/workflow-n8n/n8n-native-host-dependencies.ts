import type { ManagedAgentWorkspaceSource } from '../native-session/managed-agent-workspace-host'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { SecretStore } from '../../shared/secret-store'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { GlobalSettings } from '../../shared/global-settings-types'

export type NativeHostDependencies = {
  queue: NativeChatMessageQueue
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  store: Partial<ManagedAgentWorkspaceSource> & {
    getManagedAgentInstances(): ManagedAgentInstance[]
    getSettings?(): Pick<GlobalSettings, 'n8nNativeHost'>
    updateSettings?(updates: Pick<GlobalSettings, 'n8nNativeHost'>): unknown
    flushOrThrow?(): void
  }
  getSecrets(): SecretStore
  userDataPath: string
  outputs?: { repository: CollaborationKernelRepository; dataPlane: WorkflowDataPlane }
}

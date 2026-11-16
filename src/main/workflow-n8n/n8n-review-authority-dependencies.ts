import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import type { N8nReviewQueueReader } from './n8n-review-execution-reader'
import type {
  ResolveN8nReviewWorkspace,
  WaitN8nReviewWorkspaceSetup
} from './n8n-review-execution-workspace'

export type N8nReviewAuthorityDependencies = {
  kernel: CollaborationKernelRepository
  agents: ManagedAgentSource
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  queue: N8nReviewQueueReader
  now?: () => Date
  onEvidence?: () => void
  hasPendingFeedback?: () => boolean
  resolveExecutionWorkspace?: ResolveN8nReviewWorkspace
  waitForExecutionWorkspaceSetup?: WaitN8nReviewWorkspaceSetup
}

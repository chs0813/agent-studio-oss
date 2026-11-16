import type { WaitN8nReviewWorkspaceSetup } from './n8n-review-execution-workspace'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { prepareIsolatedNativeSession } from '../native-session/native-isolated-session-preparation'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { N8nReviewLaunch } from './n8n-review-launch-types'

/** Creation belongs to the existing launch journal; turns still belong to the native queue. */
async function prepareN8nReviewNativeSessions(
  kernel: CollaborationKernelRepository,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  initial: N8nReviewLaunch,
  assertCurrent?: () => void,
  waitForSetup?: WaitN8nReviewWorkspaceSetup
): Promise<N8nReviewLaunch> {
  let launch = initial
  for (const target of initial.targets) {
    const creation = target.sessionCreation
    if (!creation || creation.state === 'ready') {
      continue
    }
    if (creation.state === 'creating') {
      throw new Error('n8n_review_native_creation_unconfirmed')
    }
    const adapter = adapters.get(target.binding.agent)
    if (!adapter) {
      throw new Error('n8n_review_native_creation_unavailable')
    }
    const binding =
      creation.state === 'bound' &&
      !target.binding.sourceSessionId &&
      !initial.engineCreationRequestedAt
        ? {
            ...target.binding,
            sourceSessionId:
              creation.sourceBinding.sessionId || creation.sourceBinding.sourceSessionId
          }
        : target.binding
    await prepareIsolatedNativeSession({
      adapter,
      binding,
      creation,
      assertCurrent,
      waitForSetup,
      errorPrefix: 'n8n_review_native',
      save: (next, nextBinding) => {
        launch = kernel.putN8nReviewLaunch({
          ...launch,
          targets: launch.targets.map((entry) =>
            entry.nodeId === target.nodeId
              ? { ...entry, binding: nextBinding, sessionCreation: next }
              : entry
          )
        })
      },
      isReservedSession: (next) => {
        const coordinator = kernel.getWorkflowReviewIntent(launch.intentId)?.coordinator
        return (
          initial.targets.some(
            (entry) =>
              entry.binding.agent === next.agent && entry.binding.sessionId === next.sessionId
          ) ||
          (coordinator?.systemId === next.agent && coordinator.sessionId === next.sessionId)
        )
      }
    })
  }
  return launch
}

/** Serializes preparation, without acquiring ownership of native execution state. */
export class N8nReviewNativeSessions {
  private readonly preparing = new Set<string>()
  constructor(
    private readonly kernel: CollaborationKernelRepository,
    private readonly adapters: ReadonlyMap<string, NativeSessionAdapter>,
    private readonly waitForSetup?: WaitN8nReviewWorkspaceSetup
  ) {}
  async prepare(launch: N8nReviewLaunch, assertCurrent?: () => void) {
    if (this.preparing.has(launch.workflowRunId)) {
      throw new Error('n8n_review_preparation_busy')
    }
    this.preparing.add(launch.workflowRunId)
    try {
      return await prepareN8nReviewNativeSessions(
        this.kernel,
        this.adapters,
        launch,
        assertCurrent,
        this.waitForSetup
      )
    } finally {
      this.preparing.delete(launch.workflowRunId)
    }
  }
}

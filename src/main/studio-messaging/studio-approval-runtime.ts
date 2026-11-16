import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioPermissionActions } from './studio-permission-actions'

const owners = new WeakMap<
  RoomV2Repository,
  { queue: StudioApprovalQueue; dependencies: StudioApprovalDependencies }
>()

/** One queue per original repository; consumers attach services without replacing pending continuations. */
export function studioApprovalsFor(
  repository: RoomV2Repository,
  bindings?: Omit<Partial<StudioApprovalDependencies>, 'repository'>
): StudioApprovalQueue {
  let owner = owners.get(repository)
  if (!owner) {
    const dependencies: StudioApprovalDependencies = {
      repository,
      describeAgent: () => null,
      deliver: async () => {
        throw new Error('studio_approval_delivery_unavailable')
      }
    }
    const queue = new StudioApprovalQueue(dependencies)
    queue.permissionActions = new StudioPermissionActions({ repository, approvals: queue })
    owner = { queue, dependencies }
    owners.set(repository, owner)
  }
  if (bindings) {
    Object.assign(owner.dependencies, bindings)
  }
  return owner.queue
}

export function closeStudioApprovals(repository: RoomV2Repository): void {
  owners.get(repository)?.dependencies.claudeAiConnectorClose?.()
  owners.get(repository)?.queue.permissionActions?.close()
  owners.delete(repository)
}

import { join } from 'node:path'

import { CollaborationKernelRepository } from './collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from './collaboration-wake-coordinator'

export class CollaborationKernelRuntime {
  readonly repository: CollaborationKernelRepository
  readonly wakeCoordinator: CollaborationWakeCoordinator
  private closed = false

  constructor(userDataPath: string) {
    this.repository = new CollaborationKernelRepository(
      join(userDataPath, 'collaboration-kernel.sqlite')
    )
    this.wakeCoordinator = new CollaborationWakeCoordinator(this.repository)
    this.wakeCoordinator.reconcile()
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.repository.close()
  }
}

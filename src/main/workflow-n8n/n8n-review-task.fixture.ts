import type { ManagedAgentWorkspaceSource } from '../native-session/managed-agent-workspace-host'
import { afterEach, vi } from 'vitest'
import { rmSync } from 'node:fs'
import { reviewAuthorityFixture } from './n8n-review-authority.fixture'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { RoomV2OperatorGrants } from '../room-v2/room-v2-operator-grants'
import { N8nReviewTaskService } from './n8n-review-task-service'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type {
  ResolveN8nReviewWorkspace,
  WaitN8nReviewWorkspaceSetup
} from './n8n-review-execution-workspace'
import type { PrepareN8nReviewTaskWorkspaces } from './n8n-review-task-workspaces'
import type { StudioTaskWorkspacePolicy } from '../../shared/studio-task-workspace-policy'

const closes: (() => void)[] = []
afterEach(() => {
  for (const close of closes.splice(0)) {
    close()
  }
})
export function reviewTaskFixture(
  options: {
    workspaceSource?: Partial<ManagedAgentWorkspaceSource>
    organization?: StudioOrganizationReader
    readResult?: (reference: unknown) => string | null
    now?: () => Date
    hasActiveDelivery?: (roomId: string, agentId: string) => boolean
    resolveExecutionWorkspace?: ResolveN8nReviewWorkspace
    waitForExecutionWorkspaceSetup?: WaitN8nReviewWorkspaceSetup
    prepareTaskWorkspaces?: PrepareN8nReviewTaskWorkspaces
    taskWorkspacePolicy?: StudioTaskWorkspacePolicy
    memberQueue?: N8nReviewTaskDependencies['memberQueue']
  } = {}
) {
  const f = reviewAuthorityFixture(
    true,
    {
      resolveExecutionWorkspace: options.resolveExecutionWorkspace,
      waitForExecutionWorkspaceSetup: options.waitForExecutionWorkspaceSetup
    },
    options.workspaceSource
  )
  const rooms = new RoomV2Repository(':memory:')
  const product = new RoomV2ProductService(rooms, { listAgents: () => f.agents })
  const room = product.createRoom({
    title: 'Project room',
    memberAgentIds: f.agents.map((a) => a.id),
    idempotencyKey: 'create-room',
    defaultPolicy: 'mention_only'
  }).room
  const grants = new RoomV2OperatorGrants(rooms, f.kernel)
  const deliver = vi.fn(async (_event: RoomV2Event, _agentId?: string) => ({
    schemaVersion: 1,
    wakeId: 'wake',
    targetAgentId: 'coordinator',
    state: 'completed',
    attempt: 1,
    updatedAt: f.now
  }))
  const taskDeps: N8nReviewTaskDependencies = {
    ...options,
    kernel: f.kernel,
    dispatcher: f.dispatcher,
    authority: f.authority,
    agents: f.agentSource,
    listProjects: () => [
      { id: 'project', name: 'Project', taskWorkspacePolicy: options.taskWorkspacePolicy }
    ],
    supportsCoordinatorTools: () => true,
    supportsIndependentTasks: (agent) =>
      Boolean(
        f.adapters.get(agent.system)?.createSession && f.adapters.get(agent.system)?.sendWithReceipt
      ),
    room: () => ({
      hasActiveDelivery: options.hasActiveDelivery,
      repository: rooms,
      reviewParticipant: () => ({ ...f.intent.coordinator, systemId: 'codex' }),
      deliver,
      listOperatorGrants: (id) => grants.list(id),
      issueOperatorGrant: (input) => grants.issue(input)
    })
  }
  const tasks = new N8nReviewTaskService(taskDeps)
  let currentTasks = tasks
  const reopenTasks = () => {
    currentTasks.close()
    currentTasks = new N8nReviewTaskService(taskDeps)
    return currentTasks
  }
  const taskRequest = {
    projectId: 'project',
    roomId: room.id,
    title: 'Review task',
    prompt: 'Write report',
    reviewCriteria: 'Check report',
    coordinatorAgentId: 'coordinator',
    executorAgentId: 'executor',
    reviewerAgentId: 'reviewer',
    maxRework: 2,
    authorizeCoordinator: true as const,
    idempotencyKey: 'task-key'
  }
  closes.push(() => {
    currentTasks.close()
    rooms.close()
    f.close()
    for (const agent of f.agents) {
      if (agent.workspacePath) {
        rmSync(agent.workspacePath, { recursive: true, force: true })
      }
    }
  })
  return { ...f, rooms, product, room, grants, deliver, tasks, taskRequest, reopenTasks }
}

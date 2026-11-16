import { afterEach, expect, it, vi } from 'vitest'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { executeRoomTicketTool } from '../room-v2/room-v2-ticket-tools'
import { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import { StudioTicketRequests } from '../studio-tickets/studio-ticket-requests'
import { executeStudioPermission } from '../studio-messaging/studio-permission-execution'
import { captureStudioPermissions } from '../studio-messaging/studio-tool-permissions'
import { studioToolProjectResolver } from '../studio-messaging/studio-tool-project'
import { setStudioWorkflowRunner } from './studio-workflow-runner'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((close) => close())
  setStudioWorkflowRunner(null)
})
function fixture() {
  const kernel = new CollaborationKernelRepository(':memory:')
  const rooms = new RoomV2Repository(':memory:')
  cleanups.push(() => {
    kernel.close()
    rooms.close()
  })
  const snapshot: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [],
    roles: [
      {
        id: 'workflow-operator',
        name: '执行',
        responsibilities: '',
        permissionSchemaVersion: 1,
        permissions: { studio_list_workflows: 'allow', studio_run_workflow: 'allow' }
      }
    ],
    agents: [
      {
        agentId: 'a',
        displayName: 'A',
        system: 'codex',
        workspaceId: 'workspace',
        assignments: [{ projectId: 'p', roleIds: ['workflow-operator'] }]
      }
    ]
  }
  const organization = () => snapshot
  const tickets = new StudioTicketService({
    store: kernel.tickets,
    rooms,
    organization,
    deliver: async () => {}
  })
  tickets.requests = new StudioTicketRequests({
    store: kernel.tickets,
    rooms,
    organization,
    tickets,
    hire: () => {
      throw new Error('unexpected hire')
    }
  })
  let project = 'p'
  let current = true
  const run = vi.fn(async (_id: string) => ({ runId: 'run', status: 'dispatched' }))
  setStudioWorkflowRunner({
    list: () =>
      ['one', 'other', 'legacy'].map((automationId) => ({
        automationId,
        name: automationId,
        enabled: true,
        schedule: 'daily',
        lastRun: null
      })),
    projectFor: (id) => (id === 'one' ? project : id === 'other' ? 'other-project' : null),
    run
  })
  const caller = { kind: 'agent' as const, agentId: 'a', roomId: 'private' }
  const execute = (tool: 'studio_run_workflow' | 'studio_list_workflows', before = () => {}) =>
    executeStudioPermission({
      agentId: 'a',
      organization,
      snapshot: captureStudioPermissions(snapshot, 'a'),
      request: {
        binding: { agent: 'codex', managedAgentId: 'a', sessionId: 'session', cwd: '/repo' },
        turnId: 'turn',
        callId: 'call',
        tool,
        arguments:
          tool === 'studio_run_workflow'
            ? { automationId: 'one', reason: 'Run the approved workflow' }
            : {},
        isCurrent: () => current
      },
      projectForArguments: studioToolProjectResolver(tool, 'p', organization, () => []),
      homeRoomId: () => caller.roomId,
      approvals: null,
      invoke: async (args, entitlement) => {
        before()
        const result = await executeRoomTicketTool(tool, args, caller, tickets, entitlement)
        if (!result) {
          throw new Error('workflow handler missing')
        }
        return result
      }
    })
  return {
    execute,
    run,
    tickets,
    caller,
    move: () => {
      project = 'moved'
    },
    expire: () => {
      current = false
    }
  }
}

it('runs a workflow through the original owner after a role grant without requiring the old manager post', async () => {
  const f = fixture()
  await expect(
    executeRoomTicketTool(
      'studio_run_workflow',
      {
        automationId: 'one',
        reason: 'run'
      },
      f.caller,
      f.tickets
    )
  ).rejects.toThrow('studio_workflow_not_a_lead')
  expect((await f.execute('studio_run_workflow')).success).toBe(true)
  expect(f.run).toHaveBeenCalledWith('one')
})

it('lists only workflows in the authorized project and hides unconfirmed legacy scopes', async () => {
  const f = fixture()
  const result = await f.execute('studio_list_workflows')
  expect(
    JSON.parse(result.text).map((entry: { automationId: string }) => entry.automationId)
  ).toEqual(['one'])
  expect(f.run).not.toHaveBeenCalled()
})

it.each(['moved', 'expired'] as const)(
  'refuses an admitted workflow call when its source or turn is %s',
  async (change) => {
    const f = fixture()
    await expect(
      f.execute('studio_run_workflow', change === 'moved' ? f.move : f.expire)
    ).rejects.toThrow()
    expect(f.run).not.toHaveBeenCalled()
  }
)

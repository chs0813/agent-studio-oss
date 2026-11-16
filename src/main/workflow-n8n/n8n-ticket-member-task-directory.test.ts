import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ticketMemberTaskFixture as fixture } from './n8n-ticket-member-task.fixture'

const created: string[] = []
afterEach(() => {
  for (const path of created.splice(0)) {
    rmSync(path, { recursive: true, force: true })
  }
})

it('runs a project-less ticket task in the ticket directory, so declared paths resolve there', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-ticket-directory-'))
  created.push(directory)
  const seen: string[] = []
  const f = fixture({
    resolveExecutionWorkspace: async (workspaceId) => {
      seen.push(workspaceId)
      return { workspaceId, cwd: directory, executionHostId: 'local' }
    }
  })
  f.kernel.tickets.update('member-ticket', (ticket) => ({
    ...ticket,
    workspaces: [
      { hostId: 'local', workspaceId: 'folder:ticket-directory', workspacePath: directory }
    ]
  }))
  const task = await f.tasks.createFromTicket(f.taskInput, f.host)
  const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
  const executor = intent.n8nTask?.definition.nodes[0]?.task
  expect(executor?.workspaceId).toBe('folder:ticket-directory')
  expect(executor?.prompt).toContain('relative to that workspace root')
  expect(seen).toContain('folder:ticket-directory')
  const launch = f.kernel.getN8nReviewLaunch(intent.workflowRunId!)!
  expect(launch.targets[0]?.authority).toMatchObject({ approvedRoot: directory })
})

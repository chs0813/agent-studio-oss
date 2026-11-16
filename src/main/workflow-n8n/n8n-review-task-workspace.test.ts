import { mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { reviewTaskFixture } from './n8n-review-task.fixture'
import { completeReviewFixture } from './n8n-review-output.fixture'

const directories: string[] = []
afterEach(() => {
  for (const path of directories.splice(0)) {
    rmSync(path, { recursive: true, force: true })
  }
})
function targetDirectory() {
  const path = mkdtempSync(join(tmpdir(), 'studio-task-workspace-'))
  directories.push(path)
  return realpathSync(path)
}

describe('task-selected workspace through the original n8n review owners', () => {
  it('creates the child in the selected folder and accepts its file without changing Agent defaults', async () => {
    const cwd = targetDirectory()
    const resolveExecutionWorkspace = vi.fn(async (workspaceId: string) => ({
      workspaceId,
      cwd,
      executionHostId: 'local'
    }))
    const f = reviewTaskFixture({ resolveExecutionWorkspace })
    const source = structuredClone(f.agents)
    const task = await f.tasks.create({
      ...f.taskRequest,
      executorWorkspaceId: 'folder:execution',
      reviewerWorkspaceId: 'folder:execution'
    })
    const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
    const grant = f.kernel.getGrant(intent.n8nTask!.coordinatorGrantId!)!
    const { workflowRunId } = await f.dispatcher.dispatch({
      ...f.call,
      authorization: {
        ...f.call.authorization,
        roomId: f.room.id,
        grantId: grant.grantId,
        grantVersion: grant.versionHash
      },
      request: {
        contractId: task.contractId,
        round: 0,
        grantId: grant.grantId,
        idempotencyKey: 'selected-workspace'
      }
    })
    const launch = f.kernel.getN8nReviewLaunch(workflowRunId)!
    expect(
      launch.targets.every(
        (target) => target.binding.cwd === cwd && target.authority.approvedRoot === cwd
      )
    ).toBe(true)
    expect(
      launch.definition.nodes.every((node) => node.task?.workspaceId === 'folder:execution')
    ).toBe(true)
    expect(f.agents).toEqual(source)
    const draft = { title: 'Report', body: 'Verified result', artifactPath: 'report.json' }
    writeFileSync(join(cwd, 'report.json'), JSON.stringify(draft))
    const items: NativeChatQueueItem[] = []
    const executorText = launch.definition.nodes[0]!.task!.prompt.replace(
      '{{roundInput}}',
      JSON.stringify(launch.roundInput)
    )
    await completeReviewFixture(f, workflowRunId, 'executor', executorText, draft, items)
    const reviewerText = launch.definition.nodes[1]!.task!.prompt.replace(
      '{{draft}}',
      JSON.stringify(draft)
    )
    await completeReviewFixture(
      f,
      workflowRunId,
      'reviewer',
      reviewerText,
      { decision: 'accept', receivedDraft: draft },
      items
    )
    f.state.status = 'success'
    await f.authority.refresh(workflowRunId)
    expect(
      f.dispatcher.promote(intent.intentId).contract.acceptedArtifactAuthority?.approvedRoot
    ).toBe(cwd)
    expect(resolveExecutionWorkspace).toHaveBeenCalledWith('folder:execution')
    expect(f.agents).toEqual(source)
  })

  it('rejects an unavailable selection before saving a task or granting coordination', async () => {
    const f = reviewTaskFixture({
      resolveExecutionWorkspace: async () => {
        throw new Error('selector_not_found')
      }
    })
    await expect(
      f.tasks.create({ ...f.taskRequest, executorWorkspaceId: 'folder:missing' })
    ).rejects.toThrow()
    expect(f.kernel.listWorkflowReviewIntents().filter((intent) => intent.n8nTask)).toHaveLength(0)
    expect(f.grants.list(f.room.id)).toHaveLength(0)
  })

  it('keeps the captured session and directory across metadata recovery, refusing a moved workspace', async () => {
    const cwd = targetDirectory()
    let currentCwd = cwd
    const f = reviewTaskFixture({
      resolveExecutionWorkspace: async (workspaceId) => ({
        workspaceId,
        cwd: currentCwd,
        executionHostId: 'local'
      })
    })
    const task = await f.tasks.create({
      ...f.taskRequest,
      executorWorkspaceId: 'folder:execution',
      reviewerWorkspaceId: 'folder:execution'
    })
    const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
    const grant = f.kernel.getGrant(intent.n8nTask!.coordinatorGrantId!)!
    const call = {
      ...f.call,
      authorization: {
        ...f.call.authorization,
        roomId: f.room.id,
        grantId: grant.grantId,
        grantVersion: grant.versionHash
      },
      request: {
        contractId: task.contractId,
        round: 0,
        grantId: grant.grantId,
        idempotencyKey: 'workspace-recovery'
      }
    }
    const create = vi.fn(f.adapter.createSession!)
    f.adapter.createSession = create
    const ensure = vi.fn(async () => {
      throw new Error('metadata unavailable')
    })
    f.adapter.ensureCreatedSession = ensure
    await expect(f.dispatcher.dispatch(call)).rejects.toThrow()
    const launch = f.kernel.listN8nReviewLaunches()[0]!
    expect(launch.targets[0]).toMatchObject({
      binding: { cwd },
      sessionCreation: { state: 'bound' }
    })
    currentCwd = targetDirectory()
    await expect(f.authority.resumePreparation(launch.workflowRunId)).rejects.toThrow(
      'workspace_changed'
    )
    expect(create).toHaveBeenCalledTimes(1)
    expect(() =>
      f.kernel.putN8nReviewLaunch({
        ...launch,
        targets: launch.targets.map((target) => ({
          ...target,
          authority: { ...target.authority, approvedRoot: currentCwd },
          sessionCreation: target.sessionCreation && {
            ...target.sessionCreation,
            executionWorkspace: {
              workspaceId: 'folder:execution',
              cwd: currentCwd,
              executionHostId: 'local'
            }
          }
        }))
      })
    ).toThrow()
    currentCwd = cwd
    f.adapter.ensureCreatedSession = async () => {}
    await f.dispatcher.dispatch(call)
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls.every(([binding]) => binding.cwd === cwd)).toBe(true)
  })

  it('treats a different workspace on an idempotent request as a conflict', async () => {
    const cwd = targetDirectory()
    const f = reviewTaskFixture({
      resolveExecutionWorkspace: async (workspaceId) => ({
        workspaceId,
        cwd,
        executionHostId: 'local'
      })
    })
    await f.tasks.create({ ...f.taskRequest, executorWorkspaceId: 'folder:one' })
    await expect(
      f.tasks.create({ ...f.taskRequest, executorWorkspaceId: 'folder:two' })
    ).rejects.toThrow('task_conflict')
  })
})

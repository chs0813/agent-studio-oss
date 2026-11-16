import { reviewTaskFixture as fixture } from './n8n-review-task.fixture'
import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { completeReviewFixture } from './n8n-review-output.fixture'
import { reviewTaskNotification } from './n8n-review-task-feedback'

describe('project / Room / n8n review task entry', () => {
  it('offers only creation-capable targets and refuses unsupported creation before saving an intent', async () => {
    const f = fixture()
    delete f.adapter.createSession
    expect(
      f.tasks
        .options()
        .rooms.flatMap((room) => room.members)
        .every((member) => !member.available)
    ).toBe(true)
    await expect(f.tasks.create(f.taskRequest)).rejects.toThrow(
      'n8n_review_native_creation_unavailable'
    )
    expect(f.kernel.listWorkflowReviewIntents().filter((intent) => intent.n8nTask)).toHaveLength(0)
  })

  it('offers local Git members and creates the review intent using the original workspace owner', async () => {
    let root = ''
    class WorkspaceOwner {
      getRepos() {
        return [{ id: 'repo', path: root, displayName: 'Project', badgeColor: '', addedAt: 0 }]
      }
    }
    const f = fixture({ workspaceSource: new WorkspaceOwner() })
    const executor = f.agents.find((agent) => agent.id === 'executor')
    if (!executor?.workspacePath) {
      throw new Error('executor fixture missing')
    }
    root = executor.workspacePath
    executor.workspaceId = `repo::${root}`
    const before = structuredClone(executor)
    expect(f.tasks.options().rooms[0]?.members).toContainEqual(
      expect.objectContaining({ id: executor.id, available: true })
    )
    await expect(f.tasks.create(f.taskRequest)).resolves.toMatchObject({ intentStatus: 'pending' })
    expect(executor).toEqual(before)
  })

  it('creates one durable task, explicitly grants coordination and wakes only its coordinator', async () => {
    const f = fixture()
    const task = await f.tasks.create(f.taskRequest)
    expect(task).toMatchObject({ projectId: 'project', roomId: f.room.id, intentStatus: 'pending' })
    expect(f.grants.list(f.room.id)[0]).toMatchObject({
      subjectAgentId: 'coordinator',
      actions: expect.arrayContaining(['task.dispatch', 'workflow.advance'])
    })
    const event = f.deliver.mock.calls[0]?.[0]
    expect(event?.body).toContain('workflow_review_dispatch_round')
    expect(event?.body).toContain(task.contractId)
    expect(event?.body).not.toContain(f.taskRequest.prompt)
    await f.tasks.create(f.taskRequest)
    const messages = f.rooms
      .listEvents(f.room.id, { limit: 100 })
      .events.filter((e) => e.type === 'message')
    expect(messages).toHaveLength(1)
    expect(f.kernel.listWorkflowReviewIntents().filter((i) => i.n8nTask)).toHaveLength(1)
  })

  it('rejects changed replay, missing project, departed roles and absent operator authorization', async () => {
    const f = fixture()
    await f.tasks.create(f.taskRequest)
    await expect(f.tasks.create({ ...f.taskRequest, prompt: 'Changed task' })).rejects.toThrow(
      'n8n_review_task_conflict'
    )
    await expect(f.tasks.create({ ...f.taskRequest, projectId: 'missing' })).rejects.toThrow(
      'n8n_review_project_not_found'
    )
    await expect(f.tasks.create({ ...f.taskRequest, executorAgentId: 'missing' })).rejects.toThrow(
      'n8n_review_member_unavailable'
    )
    await expect(
      f.tasks.create({ ...f.taskRequest, authorizeCoordinator: false })
    ).rejects.toThrow()
  })

  it('refuses to wake under a changed coordinator binding or revoked grant', async () => {
    const f = fixture()
    const task = await f.tasks.create(f.taskRequest)
    const grant = f.grants.list(f.room.id)[0]!
    f.grants.revoke({ roomId: f.room.id, grantId: grant.grantId })
    await expect(f.tasks.resume({ contractId: task.contractId })).rejects.toThrow(
      'n8n_review_coordination_grant_unavailable'
    )
    await f.tasks.reconcileFeedback()
    expect(f.tasks.list()[0]?.error).toBe('n8n_review_coordination_grant_unavailable')
    const calls = f.deliver.mock.calls.length
    f.tasks.close()
    await f.tasks.reconcileFeedback()
    expect(f.deliver).toHaveBeenCalledTimes(calls)
  })

  it('lists only active Room members and requires an existing native session', () => {
    const f = fixture()
    f.agents.find((agent) => agent.id === 'executor')!.providerSession = undefined
    const options = f.tasks.options()
    expect(options.projects).toEqual([{ id: 'project', name: 'Project' }])
    expect(options.rooms[0]?.members.find((agent) => agent.id === 'executor')?.available).toBe(
      false
    )
    f.product.setMember({
      roomId: f.room.id,
      agentId: 'reviewer',
      present: false,
      idempotencyKey: 'leave'
    })
    expect(f.tasks.options().rooms[0]?.members.map((agent) => agent.id)).not.toContain('reviewer')
  })

  it.each(['rejected', 'unknown'])(
    'preserves a saved pending task when coordinator wake is %s',
    async (state) => {
      const f = fixture()
      f.deliver.mockResolvedValueOnce({
        schemaVersion: 1,
        wakeId: 'wake',
        targetAgentId: 'coordinator',
        state,
        attempt: 1,
        updatedAt: f.now
      })
      const task = await f.tasks.create(f.taskRequest)
      expect(task).toMatchObject({
        intentStatus: 'pending',
        error: 'n8n_review_notification_unverifiable'
      })
      expect(f.kernel.listN8nReviewLaunches()).toEqual([])
    }
  )

  it.each([false, true])(
    'keeps one task across execution, rework, second review and native delivery (Agent intake %s)',
    async (agentIntake) => {
      const f = fixture()
      const taskRequest = { ...f.taskRequest, maxRework: 1 }
      const feedbackRoutes = [
        { id: 'returns', event: 'review_rework' as const, targetRoleIds: ['dev'] },
        { id: 'accepted', event: 'review_accepted' as const, targetRoleIds: ['review'] },
        { id: 'delivery', event: 'task_delivered' as const, targetRoleIds: ['lead'] }
      ]
      const humanGrant = agentIntake
        ? f.grants.issue({
            roomId: f.room.id,
            agentId: 'coordinator',
            purpose: 'review_coordination',
            maxRoundTrips: 20,
            idempotencyKey: 'organization-scope',
            organizationTasks: {
              projectId: 'project',
              coordinatorRoleId: 'lead',
              executorRoleIds: ['dev'],
              reviewerRoleIds: ['review'],
              maxTasks: 1,
              maxRework: 1,
              feedbackRoutes
            }
          })
        : null
      const task = humanGrant
        ? await f.tasks.createFromAgent(taskRequest, {
            evidence: {
              grantId: humanGrant.grantId,
              grantVersion: f.kernel.getGrant(humanGrant.grantId)!.versionHash,
              directoryRevision: 2,
              projectId: 'project',
              coordinatorRoleId: 'lead',
              executorRoleId: 'dev',
              reviewerRoleId: 'review',
              feedbackRoutes: feedbackRoutes.map((route) => ({
                id: route.id,
                event: route.event,
                targets: route.targetRoleIds.map((roleId) => ({
                  roleId,
                  agentId:
                    roleId === 'dev' ? 'executor' : roleId === 'review' ? 'reviewer' : 'coordinator'
                }))
              })),
              requestHash: `sha256:${'a'.repeat(64)}`
            },
            assertCurrent: () => {}
          })
        : await f.tasks.create(taskRequest)
      const initial = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
      const grant = f.kernel.getGrant(initial.n8nTask!.coordinatorGrantId!)!
      const authorization = {
        ...f.call.authorization,
        roomId: f.room.id,
        grantId: grant.grantId,
        grantVersion: grant.versionHash
      }
      const dispatch = (round: number) =>
        f.dispatcher.dispatch({
          authorization,
          assertCurrent: () => undefined,
          request: {
            contractId: task.contractId,
            round,
            grantId: grant.grantId,
            idempotencyKey: `${task.contractId}:round:${round}`
          }
        })
      const items: NativeChatQueueItem[] = []
      async function finish(runId: string, round: number, decision: 'accept' | 'rework') {
        const launch = f.kernel.getN8nReviewLaunch(runId)!
        const draft = { title: 'Report', body: `Round ${round}`, artifactPath: 'report.json' }
        writeFileSync(join(f.agents[0]!.workspacePath!, 'report.json'), JSON.stringify(draft))
        const executor = launch.definition.nodes[0]!.task!
        await completeReviewFixture(
          f,
          runId,
          'executor',
          executor.prompt.replace('{{roundInput}}', JSON.stringify(launch.roundInput)),
          draft,
          items,
          `-${round}`
        )
        const reviewer = launch.definition.nodes[1]!.task!
        await completeReviewFixture(
          f,
          runId,
          'reviewer',
          reviewer.prompt.replace('{{draft}}', JSON.stringify(draft)),
          {
            decision,
            receivedDraft: draft,
            ...(decision === 'rework' ? { reasons: 'Add verified sources' } : {})
          },
          items,
          `-${round}`
        )
        f.state.status = 'success'
        await f.authority.refresh(runId)
        const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, round)!
        return f.dispatcher.promote(intent.intentId)
      }
      const first = await dispatch(0)
      await finish(first.workflowRunId, 0, 'rework')
      await f.tasks.reconcileFeedback()
      expect(
        reviewTaskNotification({ kernel: f.kernel, authority: f.authority }, initial)?.body
      ).toContain('"round":1')
      f.state.executionId = 'second-execution'
      f.state.status = 'running'
      const second = await dispatch(1)
      const rework = f.kernel.getN8nReviewLaunch(second.workflowRunId)!
      expect(rework.roundInput.reasons).toBe('Add verified sources')
      expect(f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 1)?.n8nTask).toEqual(
        initial.n8nTask
      )
      expect(
        f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 1)?.organizationTask
      ).toEqual(initial.organizationTask)
      if (humanGrant) {
        expect(f.kernel.countOrganizationTasks(humanGrant.grantId)).toBe(1)
      }
      await finish(second.workflowRunId, 1, 'accept')
      await f.tasks.reconcileFeedback()
      expect(
        f.deliver.mock.calls.findLast((call) => call[0].body?.startsWith('Task:'))?.[0]?.body
      ).toContain('workflow_review_deliver')
      f.dispatcher.deliver({
        contractId: task.contractId,
        actorId: initial.coordinator.actorId,
        idempotencyKey: `${task.contractId}:deliver`,
        transitionedAt: f.now
      })
      expect(f.tasks.list()[0]).toMatchObject({
        contractId: task.contractId,
        contractStatus: 'delivered',
        round: 1
      })
      expect(f.kernel.listN8nReviewLaunches()).toHaveLength(2)
      const wakes = f.deliver.mock.calls.length
      await f.tasks.reconcileFeedback()
      // Configured feedback is a durable Room notice, not an implicit provider turn.
      expect(f.deliver).toHaveBeenCalledTimes(wakes)
      if (agentIntake) {
        const notifications = f.rooms
          .listEvents(f.room.id, { limit: 100 })
          .events.filter((event) => event.body?.startsWith('Configured feedback:'))
        for (const [event, recipient] of [
          ['review_rework', undefined],
          ['review_accepted', undefined],
          ['task_delivered', undefined]
        ]) {
          const matching = notifications.filter((notice) =>
            notice.body?.startsWith(`Configured feedback: ${event}`)
          )
          expect(matching).toHaveLength(1)
          expect(matching[0].subjectAgentId).toBe(recipient)
        }
      }
    }
  )
})

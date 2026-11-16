import { it, expect } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hermesProfileFromTranscriptPath } from '../../src/shared/hermes-profile-identity'
import type { OrganizationTaskFeedbackRoute } from '../../src/shared/studio-organization-task'
import { OrganizationTaskFeedbackEventSchema } from '../../src/shared/studio-organization-task'
import { waitForBusinessDelivery } from './studio-organization-business-observation'
import { waitForBusinessNoticeReceipts } from './studio-organization-business-notice-receipts'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'
import { initializeBusinessSessions } from './studio-organization-business-sessions'
import { createBusinessFixture } from './studio-organization-business-fixture'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import {
  acceptInflightBusinessRestart,
  recordNativeAdmissionDiagnostics
} from './studio-organization-business-inflight'
import {
  acceptWindowlessBusinessDelivery,
  acceptOriginalRoomAfterRestart,
  launchBackgroundBusinessApp
} from './studio-organization-business-lifecycle'

it.skipIf(process.env.ORCA_REAL_STUDIO_ORGANIZATION_BUSINESS !== '1')(
  'runs the organization and Room product entry through the original desktop n8n owner',
  async () => {
    const directory =
      process.env.STUDIO_ORGANIZATION_BUSINESS_OUTPUT ??
      mkdtempSync(join(tmpdir(), 'studio-organization-business-'))
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const { profile, workspace, rosterPath, ids, agents } = createBusinessFixture(
      directory,
      [],
      process.env.STUDIO_ORGANIZATION_EXECUTOR_ID ??
        (process.env.STUDIO_ORGANIZATION_EXECUTOR_PROVIDER === 'hermes'
          ? 'installed-hermes-ui-seed'
          : undefined)
    )
    const executorProvider = agents[1].system
    if (process.env.STUDIO_ORGANIZATION_EXECUTOR_PROVIDER) {
      expect(executorProvider).toBe(process.env.STUDIO_ORGANIZATION_EXECUTOR_PROVIDER)
    }
    const hermesProfile =
      executorProvider === 'hermes'
        ? z.string().min(1).parse(process.env.STUDIO_ORGANIZATION_HERMES_PROFILE)
        : undefined
    if (executorProvider === 'hermes') {
      expect(hermesProfileFromTranscriptPath(agents[1].providerSession?.transcriptPath)).toBe(
        hermesProfile
      )
    }
    const requireRework = process.env.STUDIO_ORGANIZATION_BUSINESS_REWORK === '1'
    const requireLifecycle = process.env.STUDIO_ORGANIZATION_BUSINESS_LIFECYCLE === '1'
    const requireInflight = process.env.STUDIO_ORGANIZATION_BUSINESS_INFLIGHT === '1'
    const inflightProvider = requireInflight
      ? z.enum(['codex', 'hermes']).parse(executorProvider)
      : undefined
    const receipt: {
      directory: string
      rosterPath: string
      assertions: string[]
      stages: { stage: string; at: string }[]
      status: string
      error: string | null
    } = {
      directory,
      rosterPath,
      assertions: [],
      stages: [],
      status: 'running',
      error: null
    }
    const save = (stage: string) => {
      receipt.stages.push({ stage, at: new Date().toISOString() })
      writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
    }
    let app
    let key
    let failure: unknown
    const engine = await prepareApprovalRuntime(join(directory, 'n8n'))
    try {
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, {
        nativeBridgeCredentials: true,
        workflowPublication: true
      })
      app = await launchBackgroundBusinessApp(profile)
      recordNativeAdmissionDiagnostics(app, directory)
      let page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.roomV2))
      await dismissAcceptanceOnboarding({
        page,
        fail: (message) => {
          throw new Error(message)
        }
      })
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((window) => window.isVisible())
        )
      ).toBe(false)
      save('background-source-app-ready')
      const connected = await page.evaluate((input) => window.api.n8nEngine.connect(input), {
        baseUrl: engine.baseUrl,
        apiKey: key.apiKey
      })
      expect(connected.hasCredential).toBe(true)
      expect(connected.protectionGap).toBeNull()
      await page.evaluate(() => window.api.n8nEngine.listWorkflows({ limit: 1 }))
      const host = await page.evaluate(() =>
        window.api.n8nNativeHost.configure({ enabled: true, port: 0 })
      )
      expect(host.running).toBe(true)
      save('original-n8n-and-native-host-connected')
      const snapshot = await page.evaluate(() => window.api.managedAgents.getDirectory())
      const roleIds = ['project-lead', 'implementation', 'independent-review']
      const roles = roleIds.map((id, i) => ({
        id,
        name: id,
        responsibilities:
          i === 0
            ? 'Coordinate, review delivery and handle operational issues'
            : i === 1
              ? 'Implement and verify assigned work'
              : 'Independently review exact output',
        primaryAgentId: ids[i],
        ...(i ? { managerRoleId: roleIds[0] } : {})
      }))
      await page.evaluate(
        (input) => {
          const save = window.api.managedAgents.saveStructure
          if (!save) {
            throw new Error('Organization structure API unavailable')
          }
          return save(input)
        },
        {
          expectedRevision: snapshot.revision,
          organizationUnits: [],
          roles,
          structurePositions: [],
          appointments: roleIds.map((roleId, i) => ({
            roleId,
            projectId: 'org1-business-project',
            agentIds: [ids[i]]
          }))
        }
      )
      for (const agent of agents) {
        const created = await page.evaluate((input) => window.api.nativeChat.createSession(input), {
          agent: agent.system,
          managedAgentId: agent.id,
          cwd: workspace,
          ...(agent.system === 'hermes' ? { agentInstanceId: hermesProfile } : {})
        })
        expect(created.ok, JSON.stringify(created)).toBe(true)
        const binding = {
          agent: agent.system,
          managedAgentId: agent.id,
          sessionId: created.sessionId,
          cwd: workspace
        }
        if (agent.system === 'codex') {
          const controls = await page.evaluate(
            (input) => window.api.nativeChat.getControls(input),
            binding
          )
          const sandbox = controls?.options.find((option) => option.id === 'sandboxMode')
          expect(sandbox?.kind.type).toBe('select')
          expect(sandbox.kind.choices.some((option) => option.value === 'workspace-write')).toBe(
            true
          )
          await page.evaluate(
            (input) => window.api.nativeChat.setControl(input, 'sandboxMode', 'workspace-write'),
            binding
          )
        }
        if (agent.id === ids[1]) {
          for (const [category, label] of [
            ['model', process.env.STUDIO_ORGANIZATION_EXECUTOR_MODEL_LABEL],
            ['mode', process.env.STUDIO_ORGANIZATION_EXECUTOR_MODE_LABEL]
          ] as const) {
            if (!label) {
              continue
            }
            const controls = await page.evaluate(
              (input) => window.api.nativeChat.getControls(input),
              binding
            )
            const option = controls?.options.find(
              (option) => option.category === category && option.settable
            )
            if (option?.kind.type !== 'select') {
              throw new Error(`Original executor ${category} selection unavailable`)
            }
            const choice = option.kind.choices.find((choice) => choice.label === label)
            if (!choice) {
              throw new Error(`Original executor ${category} choice unavailable`)
            }
            const selected = await page.evaluate(
              ({ binding, id, value }) => window.api.nativeChat.setControl(binding, id, value),
              { binding, id: option.id, value: choice.value }
            )
            const readback = selected.options.find((candidate) => candidate.id === option.id)
            expect(readback?.kind.type === 'select' && readback.kind.currentValue).toBe(
              choice.value
            )
          }
        }
        save(`session-created:${agent.id}`)
      }
      const readyAgents = await page.evaluate(() => window.api.managedAgents.list())
      expect(readyAgents.map((agent) => agent.id).sort()).toEqual([...ids].sort())
      writeFileSync(
        join(directory, 'session-metadata.json'),
        JSON.stringify(
          readyAgents.map(({ id, system, createdAt, providerSession }) => ({
            id,
            system,
            createdAt,
            providerSession
          })),
          null,
          2
        )
      )
      const createdRoom = await page.evaluate(
        (memberAgentIds) =>
          window.api.roomV2.createRoom({
            title: 'Organization real development review',
            defaultPolicy: 'mention_only',
            memberAgentIds,
            idempotencyKey: 'organization-business-room'
          }),
        ids
      )
      const roomId = createdRoom.room.id
      const feedbackRoutes: OrganizationTaskFeedbackRoute[] = [
        'execution_failed',
        'execution_interrupted',
        'execution_unverifiable',
        'execution_reported',
        'review_rework',
        'review_accepted',
        'task_delivered'
      ].map((event) => ({
        id: `business:${event}`,
        event: OrganizationTaskFeedbackEventSchema.parse(event),
        targetRoleIds: [roleIds[0]],
        includeSupervisor: true
      }))
      feedbackRoutes.push({
        id: 'business:no-progress',
        event: 'execution_unresponsive',
        targetRoleIds: [],
        includeSupervisor: true,
        afterSeconds: 180
      })
      const grant = await page.evaluate((input) => window.api.roomV2.issueGrant(input), {
        roomId,
        agentId: ids[0],
        purpose: 'review_coordination',
        maxRoundTrips: 20,
        idempotencyKey: 'organization-business-scope',
        organizationTasks: {
          projectId: 'org1-business-project',
          coordinatorRoleId: roleIds[0],
          executorRoleIds: [roleIds[1]],
          reviewerRoleIds: [roleIds[2]],
          maxRework: 2,
          feedbackRoutes
        }
      })
      const request = {
        grantId: grant.grantId,
        executorRoleId: roleIds[1],
        reviewerRoleId: roleIds[2],
        title: 'Role name normalization utility',
        prompt: `In ${workspace}, implement role_names.py with normalize_role_name(value) that trims and collapses ASCII spaces and tabs, preserves Chinese text and raises ValueError for empty/whitespace-only names. Add Python unittest tests. Run them. Write the standard required draft JSON to draft-result.json and reply with precisely the same JSON, including report.summary/verification/openIssues. artifactPath is the relative path draft-result.json. Keep draft.body a short ASCII summary to avoid JSON/file disagreement. Work only in this assigned directory.${requireRework ? ' This is a review/rework acceptance exercise. In the FIRST round only, intentionally implement ASCII SPACE handling without TAB handling, omit the tab test, and explicitly report this known gap in report.openIssues. Submit this incomplete draft for the independent reviewer. In any subsequent round, fix the reviewer findings and implement all requirements, including tabs. Do not fix the deliberate first-round gap before submitting the initial draft.' : ''}`,
        reviewCriteria: `Read the exact received draft and source files in ${workspace}. Verify the function and tests actually cover Chinese names, spaces, tabs and empty names. Return the standard review decision and receivedDraft fields. Do not claim acceptance if the code/checks are missing.`,
        maxRework: 2,
        idempotencyKey: `role-name-business:${randomUUID()}`
      }
      const readiness = await initializeBusinessSessions(page, readyAgents)
      writeFileSync(join(directory, 'native-readiness.json'), JSON.stringify(readiness, null, 2))
      save('native-first-turn-readiness-confirmed')
      const event = await page.evaluate((input) => window.api.roomV2.appendMessage(input), {
        roomId,
        targetAgentId: ids[0],
        idempotencyKey: 'organization-business-request',
        body: `Act as the project's configured lead. Use room_get_context and studio_get_organization to inspect this Room and its preauthorized role scope. Use studio_create_review_task exactly once with this request: ${JSON.stringify(request)}. Then use the existing workflow_review_dispatch_round to dispatch the returned task at round 0 (the initial round is zero); read current context for the grant rather than guessing IDs. After dispatch, END THIS ROOM TURN PROMPTLY with a short acknowledgement. Do not poll, sleep or wait for the entire workflow within this turn. The existing task observer will send you subsequent Room feedback with the required review/rework/delivery command; handle that existing task when notified, and end each turn promptly. When accepted and certified, use workflow_review_deliver. Do not claim delivery without a successful tool result. Do not start another task or another review. For an operational fault, end this turn with a concise report; Room will persist your reply. Do not send another Agent a task or a ping merely to report the fault.`
      })
      save('organization-room-request-persisted')
      const delivery = await page.evaluate(
        (event) => window.api.roomV2.deliverMessage(event),
        event
      )
      writeFileSync(join(directory, 'request-delivery.json'), JSON.stringify(delivery, null, 2))
      save('room-delivery-receipt-recorded')
      let inflight
      if (requireInflight) {
        inflight = await acceptInflightBusinessRestart({
          app,
          page,
          engine,
          profile,
          directory,
          workspace,
          executorId: ids[1],
          executorProvider: inflightProvider,
          hermesProfile,
          setApp: (updated) => {
            app = updated
          }
        })
        app = inflight.app
        page = inflight.page
        save('original-inflight-workflow-and-studio-restarted')
      }
      if (requireLifecycle) {
        await acceptWindowlessBusinessDelivery({
          app,
          page,
          profile,
          directory,
          roomId,
          timeoutMs: 900000
        })
        save('windowless-business-delivery-settled')
        await app.close()
        app = await launchBackgroundBusinessApp(profile)
        page = await app.firstWindow()
        await page.waitForFunction(() => Boolean(window.api?.roomV2))
        expect(
          await app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().some((window) => window.isVisible())
          )
        ).toBe(false)
        const restored = await page.evaluate(() => window.api.managedAgents.list())
        expect(
          restored.map(({ id, system, createdAt, providerSession }) => ({
            id,
            system,
            createdAt,
            providerSession
          }))
        ).toEqual(
          readyAgents.map(({ id, system, createdAt, providerSession }) => ({
            id,
            system,
            createdAt,
            providerSession
          }))
        )
        await acceptOriginalRoomAfterRestart({ page, roomId, supervisorId: ids[0], directory })
        receipt.assertions.push(
          'zero-window runtime delivered; restart preserved original identities and next Room turn'
        )
        save('original-room-next-turn-after-restart-accepted')
      }
      const { tasks, timeline } = await waitForBusinessDelivery({
        page,
        roomId,
        supervisorId: ids[0],
        directory,
        timeoutMs: 1800000
      })
      expect(tasks).toHaveLength(1)
      expect(tasks[0].contractStatus, JSON.stringify(tasks)).toBe('delivered')
      if (inflight) {
        expect(engine.read(inflight.executionId).status).toBe('success')
        receipt.assertions.push(
          'same original n8n execution completed after engine and Studio restart'
        )
      }
      if (requireRework) {
        expect(tasks[0].round, JSON.stringify(tasks)).toBeGreaterThanOrEqual(1)
        receipt.assertions.push(
          'independent reviewer rejected the initial gap; the same task completed certified rework'
        )
      }
      expect(
        timeline.events.some(
          (event) =>
            event.body?.startsWith('Configured feedback: execution_reported') &&
            event.subjectAgentId === ids[0]
        )
      ).toBe(true)
      receipt.assertions.push(
        'original organization task tool, one task, real n8n/native execution, proactive supervisor report and certified Room delivery'
      )
      await waitForBusinessNoticeReceipts({ page, roomId, profile, directory, timeoutMs: 120000 })
      receipt.assertions.push(
        'all addressed feedback and delivery notices completed their original turns once before teardown'
      )
      save('original-notification-terminal-receipts-accepted')
      await page.screenshot({ path: join(directory, 'background.png') })
      receipt.status = 'passed'
      save('real-product-delivery-accepted')
    } catch (error) {
      receipt.status = 'failed'
      receipt.error = error instanceof Error ? error.message : String(error)
      save('failed')
      failure = error
    } finally {
      try {
        if (app) {
          const exit = await closeOwnedRecoveryApp(app)
          expect(exit.forced).toBe(false)
          expect(exit.exitCode).toBe(0)
          save('owned-app-exit-confirmed')
        }
      } catch (error) {
        failure ??= error
        receipt.status = 'failed'
        receipt.error ??= error instanceof Error ? error.message : String(error)
        save('cleanup-failed')
      }
      await key?.revoke().catch(() => {})
      await engine.stop()
    }
    if (failure) {
      throw failure
    }
  },
  4200000
)

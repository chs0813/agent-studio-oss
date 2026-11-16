import { it, expect } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  ownedDescendants,
  originalHermesTurnMarkerPresent,
  readOriginalHermesCompletion,
  waitForOriginalCodexCompletion,
  waitForOriginalHermesCompletion
} from './studio-native-recovery-probe'
import { hermesProfileFromTranscriptPath } from '../../src/shared/hermes-profile-identity'
import { RoomV2DeliverySchema } from '../../src/shared/room-v2-types'
import { createBusinessFixture } from './studio-organization-business-fixture'
import { initializeBusinessSessions } from './studio-organization-business-sessions'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'

function originalDeliveries(profile: string, eventId: string) {
  const db = new DatabaseSync(join(profile, 'room-v2.sqlite'), { readOnly: true })
  try {
    return db
      .prepare('SELECT delivery_json FROM room_deliveries WHERE event_id = ?')
      .all(eventId)
      .map((value) => {
        const row = z.object({ delivery_json: z.string() }).parse(value)
        return RoomV2DeliverySchema.parse(JSON.parse(row.delivery_json))
      })
  } finally {
    db.close()
  }
}

it.skipIf(process.env.ORCA_REAL_STUDIO_ROOM_INFLIGHT_RECOVERY !== '1')(
  'recovers the exact original Room reply after main-process loss without a second provider turn',
  async () => {
    if (process.platform === 'win32') {
      throw new Error('This opt-in process-loss probe requires POSIX signals')
    }
    const directory =
      process.env.STUDIO_ROOM_RECOVERY_OUTPUT ??
      mkdtempSync(join(tmpdir(), 'studio-room-recovery-'))
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const provider = z
      .enum(['codex', 'hermes'])
      .parse(process.env.STUDIO_ROOM_RECOVERY_PROVIDER ?? 'codex')
    const hermesProfile =
      provider === 'hermes'
        ? z.string().min(1).parse(process.env.STUDIO_ROOM_RECOVERY_HERMES_PROFILE)
        : ''
    const hermesAgentId = 'installed-hermes-ui-seed'
    const { profile, workspace, ids } = createBusinessFixture(
      directory,
      provider === 'hermes' ? [hermesAgentId] : []
    )
    const targetAgentId = provider === 'hermes' ? hermesAgentId : ids[0]
    const receipt: {
      status: string
      stages: string[]
      error?: string
      evidence: Record<string, unknown>
    } = { status: 'running', stages: [], evidence: {} }
    const save = (stage: string) => {
      receipt.stages.push(stage)
      writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
    }
    let app
    let stoppedPid: number | undefined
    let failure: unknown
    try {
      app = await launchBackgroundBusinessApp(profile)
      let page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.roomV2))
      await dismissAcceptanceOnboarding({
        page,
        fail: (message) => {
          throw new Error(message)
        }
      })
      const created = await page.evaluate((input) => window.api.nativeChat.createSession(input), {
        agent: provider,
        managedAgentId: targetAgentId,
        cwd: workspace,
        ...(provider === 'hermes' ? { agentInstanceId: hermesProfile } : {})
      })
      expect(created.ok).toBe(true)
      const agents = await page.evaluate(() => window.api.managedAgents.list())
      const lead = agents.find((agent) => agent.id === targetAgentId)
      if (!lead?.providerSession?.id) {
        throw new Error('Original test identity has no native session')
      }
      if (provider === 'hermes') {
        expect(hermesProfileFromTranscriptPath(lead.providerSession.transcriptPath)).toBe(
          hermesProfile
        )
      }
      await initializeBusinessSessions(page, [lead])
      const room = await page.evaluate(
        (memberAgentIds) =>
          window.api.roomV2.createRoom({
            title: 'Original Room restart recovery',
            defaultPolicy: 'mention_only',
            memberAgentIds,
            idempotencyKey: 'original-room-recovery'
          }),
        [targetAgentId]
      )
      const roomId = room.room.id
      const marker = 'STUDIO_ORIGINAL_TURN_RECOVERED'
      const text = `Do not call tools or modify files. Reply with precisely ${marker}.`
      const event = await page.evaluate((input) => window.api.roomV2.appendMessage(input), {
        roomId,
        targetAgentId: targetAgentId,
        idempotencyKey: 'original-turn',
        body: text
      })
      const wake = await page.evaluate((event) => window.api.roomV2.deliverMessage(event), event)
      const turnId = wake.executionRef?.turnId
      const sessionId = wake.executionRef?.sessionId
      if (!turnId || !sessionId) {
        throw new Error('Original Room wake has no exact provider turn identity')
      }
      const before = await page.evaluate(
        (roomId) => window.api.roomV2.listEvents({ roomId, limit: 100 }),
        roomId
      )
      expect(before.events.some((entry) => entry.replyToMessageId === event.id)).toBe(false)
      const pid = app.process().pid
      if (!pid) {
        throw new Error('Owned test main process has no PID')
      }
      const descendants = ownedDescendants(pid)
      if (provider === 'hermes') {
        expect(readOriginalHermesCompletion(sessionId, turnId, text, hermesProfile)).toBeNull()
        receipt.evidence.originalMarkerBeforeMainStop = originalHermesTurnMarkerPresent(
          sessionId,
          hermesProfile
        )
      }
      // Hold only the owned test main process so the real provider can finish without Studio projecting its reply.
      process.kill(pid, 'SIGSTOP')
      stoppedPid = pid
      receipt.evidence = {
        ...receipt.evidence,
        roomId,
        provider,
        targetAgentId,
        ...(provider === 'hermes' ? { hermesProfile, terminalBeforeMainStop: false } : {}),
        requestId: event.id,
        wakeId: wake.wakeId,
        providerSessionId: sessionId,
        agentPrivateSessionId: lead.providerSession.id,
        providerTurnId: turnId
      }
      save('original-native-turn-inflight-main-stopped')
      if (provider === 'hermes') {
        const original = await waitForOriginalHermesCompletion(
          sessionId,
          turnId,
          text,
          hermesProfile
        )
        expect(original.text).toBe(marker)
        receipt.evidence.originalUserRowId = original.userRowId
        receipt.evidence.originalAssistantRowId = original.assistantRowId
        receipt.evidence.nativeTurnCleanupComplete = !originalHermesTurnMarkerPresent(
          sessionId,
          hermesProfile
        )
      } else {
        await waitForOriginalCodexCompletion(sessionId, turnId)
      }
      save('exact-provider-terminal-persisted-without-room-projection')
      const currentDescendants = ownedDescendants(pid)
      process.kill(pid, 'SIGKILL')
      stoppedPid = undefined
      // The real turn is durably complete. Release only this launch's orphaned stdio owners.
      for (const child of new Set([...currentDescendants, ...descendants])) {
        try {
          process.kill(child, 'SIGKILL')
        } catch {}
      }
      // A killed main cannot answer Playwright's graceful-close RPC. Its owned processes are
      // already stopped; launch the original profile directly instead of awaiting that RPC.
      save('owned-main-and-descendants-stopped')
      app = await launchBackgroundBusinessApp(profile)
      page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.roomV2))
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((window) => window.isVisible())
        )
      ).toBe(false)
      const restarted = await page.evaluate(
        (roomId) => window.api.roomV2.getRoom({ roomId }),
        roomId
      )
      const attention = restarted.attentionItems.find(
        (item) => item.category === 'human_required' && item.status === 'open'
      )
      if (!attention) {
        throw new Error('Original unconfirmed wake has no recovery attention')
      }
      expect(
        originalDeliveries(profile, event.id).some(
          (delivery) => delivery.wakeId === wake.wakeId && delivery.status === 'unknown'
        )
      ).toBe(true)
      const request = { roomId, attentionId: attention.id }
      // Hermes resumes its native Agent asynchronously. Reconcile only this original
      // attention until idle proof is available; never retry delivery or submission.
      let reviewed = await page.evaluate(
        (input) => window.api.roomV2.reviewRecovery(input),
        request
      )
      if (provider === 'hermes') {
        await expect
          .poll(
            async () => {
              reviewed = await page.evaluate(
                (input) => window.api.roomV2.reviewRecovery(input),
                request
              )
              return reviewed.outcome
            },
            { timeout: 30_000, interval: 500 }
          )
          .toBe('verified')
      }
      expect(reviewed.outcome, JSON.stringify(reviewed)).toBe('verified')
      expect(reviewed.replyPreview).toBe(marker)
      const reply = await page.evaluate((input) => window.api.roomV2.recoverReply(input), request)
      expect(reply.body).toBe(marker)
      expect(reply.replyToMessageId).toBe(event.id)
      const replay = await page.evaluate((event) => window.api.roomV2.deliverMessage(event), event)
      expect(replay.wakeId).toBe(wake.wakeId)
      expect(replay.state).toBe('completed')
      const final = await page.evaluate((roomId) => window.api.roomV2.getRoom({ roomId }), roomId)
      const deliveries = originalDeliveries(profile, event.id)
      expect(deliveries.filter((delivery) => delivery.wakeId === wake.wakeId)).toHaveLength(1)
      expect(deliveries.find((delivery) => delivery.wakeId === wake.wakeId)?.nativeTurnId).toBe(
        turnId
      )
      expect(final.attentionItems.find((item) => item.id === attention.id)?.status).toBe('resolved')
      const restored = await page.evaluate(() => window.api.managedAgents.list())
      expect(restored.find((agent) => agent.id === targetAgentId)?.providerSession).toEqual(
        lead.providerSession
      )
      receipt.evidence = {
        ...receipt.evidence,
        recoveryAttentionId: attention.id,
        recoveredReplyId: reply.id,
        completionState: replay.state,
        replayedWakeId: replay.wakeId
      }
      if (provider === 'hermes') {
        const finalReceipt = readOriginalHermesCompletion(sessionId, turnId, text, hermesProfile)
        expect(finalReceipt?.userRowId).toBe(receipt.evidence.originalUserRowId)
        expect(finalReceipt?.assistantRowId).toBe(receipt.evidence.originalAssistantRowId)
        expect(finalReceipt?.text).toBe(marker)
      }
      await page.screenshot({ path: join(directory, 'background.png') })
      receipt.status = 'passed'
      save('original-room-reply-recovered-and-replay-deduplicated')
    } catch (error) {
      receipt.status = 'failed'
      receipt.error = error instanceof Error ? error.message : String(error)
      save('failed')
      failure = error
    } finally {
      if (stoppedPid) {
        try {
          process.kill(stoppedPid, 'SIGCONT')
        } catch {}
      }
      if (app) {
        try {
          const exit = await closeOwnedRecoveryApp(app)
          receipt.evidence.ownedAppExit = exit
          if (receipt.status === 'passed') {
            expect(exit.forced).toBe(false)
            expect(exit.exitCode).toBe(0)
          }
          save('owned-app-exit-confirmed')
        } catch (error) {
          receipt.status = 'failed'
          receipt.evidence.cleanupError = error instanceof Error ? error.message : String(error)
          receipt.error ??= String(receipt.evidence.cleanupError)
          save('cleanup-failed')
          failure ??= error
        }
      }
    }
    if (failure) {
      throw failure
    }
  },
  420000
)

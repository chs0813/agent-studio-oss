import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { expect, it } from 'vitest'
import { z } from 'zod'
import Database from '../sqlite/sync-database'
import { HermesGatewayAdapter } from './hermes-gateway'
import { hermesReceiptDatabasePath } from './hermes-durable-receipt'

const enabled = process.env.ORCA_REAL_HERMES_DURABLE_RECOVERY === '1'
const canary = '仅回复 HERMES_STUDIO_OK，不调用工具。'

class ObservedHermesAdapter extends HermesGatewayAdapter {
  readonly rpcCounts = new Map<string, number>()
  readonly statuses = new Set<string>()

  protected override async request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<unknown> {
    this.rpcCounts.set(method, (this.rpcCounts.get(method) ?? 0) + 1)
    const result = await super.request(method, params, timeoutMs)
    if (method === 'session.active_list') {
      const parsed = z.object({ sessions: z.array(z.object({ status: z.string() })) }).parse(result)
      for (const row of parsed.sessions) {
        this.statuses.add(row.status)
      }
    }
    return result
  }
}

/** Only reuse an existing Studio canary; never select or send into a user conversation. */
function originalCanary(databasePath: string, sessionId: string) {
  const db = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    const session = z
      .object({ source: z.literal('desktop'), tool_call_count: z.literal(0), cwd: z.string() })
      .parse(
        db.prepare('SELECT source, tool_call_count, cwd FROM sessions WHERE id=?').get(sessionId)
      )
    const rows = z
      .array(
        z.object({
          id: z.number(),
          role: z.enum(['user', 'assistant']),
          content: z.string(),
          active: z.literal(1),
          finish_reason: z.string().nullable(),
          tool_calls: z.null()
        })
      )
      .length(2)
      .parse(
        db
          .prepare(
            'SELECT id, role, content, active, finish_reason, tool_calls FROM messages WHERE session_id=? ORDER BY id'
          )
          .all(sessionId)
      )
    const [user, reply] = rows
    const turnId = user.content.match(
      /^\[Studio message reference: (hermes-receipt:[a-zA-Z0-9_-]{1,200}); metadata only, do not echo\.\]\n\n/
    )?.[1]
    if (
      !turnId ||
      user.role !== 'user' ||
      user.content !==
        `[Studio message reference: ${turnId}; metadata only, do not echo.]\n\n${canary}` ||
      reply.role !== 'assistant' ||
      reply.finish_reason !== 'stop' ||
      reply.content.trim() !== 'HERMES_STUDIO_OK'
    ) {
      throw new Error('An existing exact Studio canary is required')
    }
    return {
      cwd: session.cwd,
      turnId,
      userRowId: user.id,
      assistantRowId: reply.id,
      rowsSha256: createHash('sha256').update(JSON.stringify(rows)).digest('hex')
    }
  } finally {
    db.close()
  }
}

it.skipIf(!enabled)(
  'rebuilds the original Hermes adapter twice and verifies the same durable turn without resending',
  async () => {
    const sessionId = process.env.ORCA_REAL_HERMES_DURABLE_RECOVERY_SESSION_ID
    const profile = process.env.ORCA_REAL_HERMES_DURABLE_RECOVERY_PROFILE
    if (!sessionId || !profile) {
      throw new Error('Explicit existing canary identity and original profile are required')
    }
    const home = process.env.HERMES_HOME ?? join(homedir(), '.hermes')
    const databasePath = hermesReceiptDatabasePath(home, profile)
    const original = originalCanary(databasePath, sessionId)
    const binding = { agent: 'hermes' as const, sessionId, cwd: original.cwd }
    const verifications: {
      adapter: number
      runtimeSessionId: string
      exactReceipt: boolean
      mismatchesRejected: boolean
      rpcCounts: Record<string, number>
      statuses: string[]
    }[] = []
    for (let index = 0; index < 2; index += 1) {
      const adapter = new ObservedHermesAdapter({
        profile,
        hermesHome: home,
        portTimeoutMs: 60_000
      })
      try {
        const resumed = await adapter.resume(binding)
        expect(resumed.runtimeSessionId).not.toBe('')
        // Native resume acknowledges before initialization reaches idle. Unconfirmed is
        // correct while starting; re-read the same receipt without submitting a prompt.
        await expect
          .poll(() => adapter.verifyDurableTurn(binding, original.turnId, canary), {
            timeout: 30_000,
            interval: 500
          })
          .toMatchObject({ reply: 'HERMES_STUDIO_OK', messageId: expect.any(String) })
        expect(
          await adapter.verifyDurableTurn(
            binding,
            'hermes-receipt:nonexistent-recovery-turn',
            canary
          )
        ).toBeNull()
        expect(
          await adapter.verifyDurableTurn(binding, original.turnId, 'different recovery request')
        ).toBeNull()
        expect(originalCanary(databasePath, sessionId)).toEqual(original)
        expect(adapter.rpcCounts.get('prompt.submit') ?? 0).toBe(0)
        expect(adapter.rpcCounts.get('session.create') ?? 0).toBe(0)
        expect(adapter.rpcCounts.get('session.resume')).toBe(1)
        verifications.push({
          adapter: index + 1,
          runtimeSessionId: resumed.runtimeSessionId,
          exactReceipt: true,
          mismatchesRejected: true,
          rpcCounts: Object.fromEntries(adapter.rpcCounts),
          statuses: [...adapter.statuses]
        })
      } finally {
        await adapter.close()
      }
    }
    expect(originalCanary(databasePath, sessionId)).toEqual(original)
    const output = process.env.STUDIO_HERMES_DURABLE_RECOVERY_RESULT
    if (output) {
      writeFileSync(
        output,
        JSON.stringify({
          provider: 'hermes',
          profile,
          sessionId,
          ...original,
          verifications,
          newPrompts: 0,
          messageRowsUnchanged: true,
          scope: 'original adapter reconstruction and exact persisted canary receipt only'
        }),
        { mode: 0o600 }
      )
    }
  },
  180_000
)

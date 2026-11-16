import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  hermesReceiptDatabasePath,
  readHermesDurableReceipt
} from '../../src/main/native-session/hermes-durable-receipt'

/** Retain only descendants of this test's Electron PID for crash cleanup. */
export function ownedDescendants(root: number) {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
  const owners = new Set([root])
  const descendants: number[] = []
  for (let previous = -1; previous !== owners.size;) {
    previous = owners.size
    for (const [pid, parent] of rows) {
      if (pid && parent && owners.has(parent) && !owners.has(pid)) {
        owners.add(pid)
        descendants.push(pid)
      }
    }
  }
  return descendants.toReversed()
}

/** Observe the exact provider rollout only; never manufacture terminal evidence or write it. */
export async function waitForOriginalCodexCompletion(
  sessionId: string,
  turnId: string,
  timeoutMs = 180000
) {
  const home = process.env.CODEX_HOME ?? join(homedir(), '.codex')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const db = new DatabaseSync(join(home, 'state_5.sqlite'), { readOnly: true })
    let path: string | undefined
    try {
      const row = z
        .object({ rollout_path: z.string() })
        .safeParse(db.prepare('SELECT rollout_path FROM threads WHERE id = ?').get(sessionId))
      path = row.success ? row.data.rollout_path : undefined
    } finally {
      db.close()
    }
    if (path) {
      const completed = readFileSync(path, 'utf8')
        .split('\n')
        .some((line) => {
          if (!line.trim()) {
            return false
          }
          let value: unknown
          try {
            value = JSON.parse(line)
          } catch {
            // A live provider may still be writing its last rollout line.
            return false
          }
          const row = z
            .object({
              type: z.string(),
              payload: z
                .object({ type: z.string().optional(), turn_id: z.string().optional() })
                .passthrough()
            })
            .safeParse(value)
          return (
            row.success &&
            row.data.type === 'event_msg' &&
            row.data.payload.type === 'task_complete' &&
            row.data.payload.turn_id === turnId
          )
        })
      if (completed) {
        return
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('Original Codex turn did not persist a matching terminal receipt')
}

/** The same native exact-marker reader used by recovery; no transcript rewriting or resend. */
export function readOriginalHermesCompletion(
  sessionId: string,
  turnId: string,
  text: string,
  profile: string
) {
  const home = process.env.HERMES_HOME ?? join(homedir(), '.hermes')
  return readHermesDurableReceipt(
    hermesReceiptDatabasePath(home, profile),
    sessionId,
    `[Studio message reference: ${turnId}; metadata only, do not echo.]\n\n${text}`
  )
}

export async function waitForOriginalHermesCompletion(
  sessionId: string,
  turnId: string,
  text: string,
  profile: string,
  timeoutMs = 180000
) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const receipt = readOriginalHermesCompletion(sessionId, turnId, text, profile)
    // Native Hermes clears this marker during turn completion, after the DB flush.
    // Killing its owner before that cleanup would test native auto-continue, not a completed turn.
    if (receipt && !originalHermesTurnMarkerPresent(sessionId, profile)) {
      return receipt
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(
    'Original Hermes turn did not persist a matching receipt and finish native cleanup'
  )
}

export function originalHermesTurnMarkerPresent(sessionId: string, profile: string): boolean {
  const home = process.env.HERMES_HOME ?? join(homedir(), '.hermes')
  const path = join(
    dirname(hermesReceiptDatabasePath(home, profile)),
    'desktop',
    'interrupted_turns.json'
  )
  try {
    const entries = z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(path, 'utf8')))
    return Object.hasOwn(entries, sessionId)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

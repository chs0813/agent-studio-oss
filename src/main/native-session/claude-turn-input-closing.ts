import { z } from 'zod'
import { isInjectedTurnResult } from './native-cli-session-support'
import { watchBackgroundWork } from './native-session-background-registry'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

const backgroundTasks = z.object({
  type: z.literal('system'),
  subtype: z.literal('background_tasks_changed'),
  tasks: z.array(z.unknown())
})
const result = z.object({ type: z.literal('result'), origin: z.unknown().optional() })

type TurnInput = { studioTurnDone: boolean; backgroundTasks: number; closed: boolean }

/**
 * When Studio closes a Claude turn process's stdin. Closing it lets the CLI exit after the turn,
 * but the CLI still answers to stdin for every turn it runs before it exits: a notice it queues on
 * resume, and the turn it starts when a background task (`run_in_background`) finishes. Closing at
 * Studio's own result while a background task was still running left that later turn unable to ask
 * for a tool approval ("Stream closed"), so stdin closes only at a result after Studio's turn has
 * finished and no background task is left.
 */
export class ClaudeTurnInputClosing {
  private readonly turns = new WeakMap<object, TurnInput>()

  /**
   * True when stdin should be closed after this frame. With `session`, the process is also
   * shown as still working while it outlives Studio's turn: stdin stays open only while a
   * background task runs or the turn it started on finishing has not returned its result.
   */
  closesAfter(
    child: object,
    raw: unknown,
    session?: { binding: NativeSessionBinding; ended: () => boolean }
  ): boolean {
    let turn = this.turns.get(child)
    if (!turn) {
      const created = { studioTurnDone: false, backgroundTasks: 0, closed: false }
      this.turns.set(child, created)
      if (session) {
        watchBackgroundWork(
          {
            hasBackgroundWork: () => created.studioTurnDone && !created.closed,
            isQuarantined: () => created.closed || session.ended()
          },
          () => session.binding
        )
      }
      turn = created
    }
    const tasks = backgroundTasks.safeParse(raw)
    if (tasks.success) {
      turn.backgroundTasks = tasks.data.tasks.length
      return false
    }
    const parsed = result.safeParse(raw)
    if (!parsed.success) {
      return false
    }
    if (!isInjectedTurnResult(parsed.data)) {
      turn.studioTurnDone = true
    }
    turn.closed = turn.studioTurnDone && turn.backgroundTasks === 0
    return turn.closed
  }
}

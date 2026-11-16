const discussionTurn = require('./studio-discussion-codex-turn.cjs')
const approvalTurn = require('./studio-approval-codex-turn.cjs')
// A local protocol fixture: no provider connection, credentials or model invocation.
const readline = require('node:readline')
const { randomUUID } = require('node:crypto')
const { appendFileSync, existsSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
process.on('uncaughtExceptionMonitor', (error) => {
  if (process.env.STUDIO_OPS_FIXTURE_LOG) {
    appendFileSync(process.env.STUDIO_OPS_FIXTURE_LOG, `fixture-error:${error.message}\n`)
  }
})
if (process.argv.includes('--version')) {
  console.log('codex-cli 0.0.0-studio-ops-fixture')
  process.exit(0)
}
if (!process.argv.includes('app-server')) {
  process.exit(2)
}
const threads = new Map()
const pendingApprovals = new Map()
const pendingTools = new Map()
const transcript = (thread, type, payload) => {
  if (thread.rollout) {
    appendFileSync(
      thread.rollout,
      `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`
    )
  }
}
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
readline
  .createInterface({ input: process.stdin })
  .on('line', (line) => {
    const request = JSON.parse(line)
    if (request.id === undefined) {
      return
    }
    if (pendingTools.has(request.id) && request.result) {
      const complete = pendingTools.get(request.id)
      pendingTools.delete(request.id)
      if (process.env.STUDIO_OPS_FIXTURE_LOG) {
        appendFileSync(process.env.STUDIO_OPS_FIXTURE_LOG, `dm-tool:${request.result.success}\n`)
        if (String(request.id).startsWith('approval-')) {
          appendFileSync(
            process.env.STUDIO_OPS_FIXTURE_LOG,
            `approval-result:${JSON.stringify(request.result)}\n`
          )
        }
      }
      complete()
      return
    }
    if (pendingApprovals.has(request.id) && request.result) {
      const complete = pendingApprovals.get(request.id)
      pendingApprovals.delete(request.id)
      if (process.env.STUDIO_OPS_FIXTURE_LOG) {
        appendFileSync(
          process.env.STUDIO_OPS_FIXTURE_LOG,
          `approval/decision:${request.result.decision}\n`
        )
      }
      complete()
      return
    }
    const params = request.params || {}
    if (process.env.STUDIO_OPS_FIXTURE_LOG) {
      appendFileSync(process.env.STUDIO_OPS_FIXTURE_LOG, `${request.method}\n`)
    }
    let result = {}
    if (request.method === 'thread/start') {
      const thread = { id: randomUUID(), cwd: params.cwd, status: { type: 'idle' }, turns: [] }
      const nativeHome = process.env.STUDIO_OPS_NATIVE_HOME
      if (nativeHome) {
        if (!nativeHome.includes('orca-e2e-')) {
          throw new Error('fixture_requires_isolated_native_home')
        }
        mkdirSync(join(nativeHome, 'sessions'), { recursive: true })
        thread.rollout = join(nativeHome, 'sessions', `rollout-${thread.id}.jsonl`)
        transcript(thread, 'session_meta', {
          id: thread.id,
          cwd: thread.cwd,
          timestamp: new Date().toISOString()
        })
        const db = new DatabaseSync(join(nativeHome, 'state_5.sqlite'))
        // Parallel fixture hosts share this index; wait for its current writer.
        db.exec('PRAGMA busy_timeout = 5000')
        db.prepare('INSERT INTO threads(id, rollout_path) VALUES (?, ?)').run(
          thread.id,
          thread.rollout
        )
        db.close()
      }
      threads.set(thread.id, thread)
      result = { thread }
    } else if (request.method === 'thread/read' || request.method === 'thread/resume') {
      const thread = threads.get(params.threadId)
      if (!thread) {
        send({ id: request.id, error: { code: -32000, message: 'fixture_thread_missing' } })
        return
      }
      result = { thread }
    } else if (request.method === 'turn/start') {
      const thread = threads.get(params.threadId)
      const turn = {
        id: randomUUID(),
        status: 'inProgress',
        items: [
          { type: 'userMessage', content: params.input },
          {
            id: `fixture-final-${randomUUID()}`,
            type: 'agentMessage',
            phase: 'final_answer',
            text: 'STUDIO_OPS_VERIFIED_REPLY'
          }
        ]
      }
      thread.turns.push(turn)
      transcript(thread, 'turn_context', { turn_id: turn.id, cwd: thread.cwd })
      transcript(thread, 'response_item', {
        id: `user-${turn.id}`,
        type: 'message',
        role: 'user',
        content: params.input.map((part) => ({
          ...part,
          type: part.type === 'text' ? 'input_text' : part.type
        }))
      })
      thread.status = { type: 'active' }
      result = { turn: { id: turn.id } }
      const complete = () => {
        turn.status = 'completed'
        thread.status = { type: 'idle' }
        transcript(thread, 'response_item', {
          id: turn.items[1].id,
          type: 'message',
          role: 'assistant',
          phase: 'final_answer',
          content: [{ type: 'output_text', text: turn.items[1].text }]
        })
        transcript(thread, 'event_msg', {
          type: 'task_complete',
          turn_id: turn.id,
          last_agent_message: turn.items[1].text
        })
        send({
          method: 'item/completed',
          params: { threadId: thread.id, turnId: turn.id, item: turn.items[1] }
        })
        send({ method: 'turn/completed', params: { threadId: thread.id, turn } })
      }
      const inputText = JSON.stringify(params.input)
      const directTarget = inputText.match(/STUDIO_DM_START_TARGET:([a-z0-9-]+)/)?.[1]
      if (
        approvalTurn({
          thread,
          turn,
          text: params.input.map((part) => part.text ?? '').join('\n'),
          send,
          pendingTools,
          complete
        }) ||
        discussionTurn({
          thread,
          turn,
          text: params.input.map((part) => part.text ?? '').join('\n'),
          send,
          pendingTools,
          complete
        })
      ) {
        // The discussion fixture scheduled its exact response or tool call.
      } else if (directTarget) {
        const callId = `dm-tool-${turn.id}`
        pendingTools.set(callId, complete)
        setTimeout(
          () =>
            send({
              id: callId,
              method: 'item/tool/call',
              params: {
                threadId: thread.id,
                turnId: turn.id,
                callId,
                namespace: null,
                tool: 'studio_direct_message',
                arguments: { to: directTarget, text: 'STUDIO_DM_QUESTION' }
              }
            }),
          25
        )
      } else if (inputText.includes('STUDIO_DM_QUESTION')) {
        const timer = setInterval(() => {
          if (existsSync(process.env.STUDIO_OPS_DM_RELEASE)) {
            clearInterval(timer)
            complete()
          }
        }, 50)
      } else if (inputText.includes('STUDIO_PENDING_PERMISSION')) {
        const approvalId = `approval:${turn.id}`
        pendingApprovals.set(approvalId, complete)
        setTimeout(
          () =>
            send({
              id: approvalId,
              method: 'item/commandExecution/requestApproval',
              params: {
                threadId: thread.id,
                turnId: turn.id,
                itemId: 'fixture-command',
                command: 'printf STUDIO_PENDING_PERMISSION',
                availableDecisions: ['accept', 'decline']
              }
            }),
          25
        )
      } else if (JSON.stringify(params.input).includes('STUDIO_OPS_HOLD_FOLDER')) {
        const timer = setInterval(() => {
          if (existsSync(process.env.STUDIO_OPS_FIXTURE_RELEASE)) {
            clearInterval(timer)
            complete()
          }
        }, 50)
      } else {
        setTimeout(complete, 50)
      }
    } else if (request.method === 'model/list') {
      result = {
        data: [
          {
            id: 'fixture-model',
            model: 'fixture-model',
            displayName: 'Local test host',
            isDefault: true
          }
        ],
        nextCursor: null
      }
    }
    send({ id: request.id, result })
  })
  .on('close', () => process.exit(0))

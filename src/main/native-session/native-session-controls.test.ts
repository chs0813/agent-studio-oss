import { describe, expect, it, vi } from 'vitest'
import { PassThrough } from 'node:stream'
import { NativeSessionApprovals } from './native-session-approvals'
import { AcpSessionControls } from './acp-session-controls'
import { ClaudeNativeControls } from './claude-native-controls'
import { CodexSessionControls } from './codex-session-controls'
import { codexApprovalChoices } from './codex-server-request'
import { listNativeSessionBackgroundWork } from './native-session-background-registry'

const binding = { agent: 'grok', sessionId: 'durable-one' } as const

describe('native approval ownership', () => {
  it('does not offer broader Codex approval scope than the native request permits', () => {
    expect(
      codexApprovalChoices({ availableDecisions: ['accept', 'decline'] }).map((choice) => choice.id)
    ).toEqual(['accept', 'decline'])
  })
  it('rejects another session, unoffered answers and a repeated answer; cancellation settles denial', async () => {
    const changed = vi.fn()
    const approvals = new NativeSessionApprovals(changed)
    const answer = approvals.request(binding, {
      title: 'Write file',
      options: [{ id: 'once', label: 'Allow once' }]
    })
    const id = approvals.list(binding)[0]!.id
    expect(() => approvals.respond({ ...binding, sessionId: 'other' }, id, 'once')).toThrow(
      'unavailable'
    )
    expect(() => approvals.respond(binding, id, 'always')).toThrow('unavailable')
    approvals.respond(binding, id, 'once')
    await expect(answer).resolves.toBe('once')
    expect(() => approvals.respond(binding, id, 'once')).toThrow('unavailable')
    const cancelled = approvals.request(binding, {
      title: 'Next',
      options: [{ id: 'once', label: 'Once' }]
    })
    approvals.cancel(binding.sessionId)
    await expect(cancelled).resolves.toBeNull()
    expect(approvals.list(binding)).toEqual([])
  })
})

describe('ACP native controls', () => {
  it('retains command updates sent before a resumed ACP runtime id is assigned', () => {
    let ready = false
    let sessionId = 'durable'
    const controls = new AcpSessionControls(
      { agent: 'openclaw', sessionId },
      {
        request: vi.fn(),
        sessionId: () => sessionId,
        ready: () => ready,
        busy: () => false,
        changed: vi.fn()
      }
    )
    controls.update({
      sessionId: 'runtime',
      update: {
        sessionUpdate: 'available_commands_update',
        availableCommands: [{ name: 'compact' }]
      }
    })
    ready = true
    sessionId = 'runtime'
    expect(controls.read().commands).toEqual([{ name: 'compact' }])
  })

  it('retains native modes alongside model configuration options', () => {
    const controls = new AcpSessionControls(binding, {
      request: vi.fn(),
      sessionId: () => 'runtime',
      busy: () => false,
      changed: vi.fn()
    })
    controls.remember({
      configOptions: [
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          type: 'select',
          currentValue: 'a',
          options: [{ value: 'a', name: 'A' }]
        }
      ],
      modes: {
        currentModeId: 'native-mode',
        availableModes: [{ id: 'native-mode', name: 'Native mode' }]
      }
    })
    expect(controls.read().options.map((option) => option.id)).toEqual(['model', 'acpMode'])
    controls.update({
      sessionId: 'runtime',
      update: { sessionUpdate: 'current_mode_update', currentModeId: 'native-next' }
    })
    expect(controls.read().options.find((option) => option.id === 'acpMode')?.kind).toMatchObject({
      currentValue: 'native-next'
    })
  })

  it('uses advertised values and live ACP identity, preserving provider groups and native readback', async () => {
    const configOptions = [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: 'a',
        options: [
          {
            name: 'Original provider',
            options: [
              { name: 'A', value: 'a' },
              { name: 'B', value: 'b' }
            ]
          }
        ]
      }
    ]
    const request = vi.fn(async () => ({
      configOptions: [{ ...configOptions[0], currentValue: 'b' }]
    }))
    const controls = new AcpSessionControls(binding, {
      request,
      sessionId: () => 'runtime-one',
      busy: () => false,
      changed: vi.fn()
    })
    controls.remember({ configOptions })
    expect(controls.read().options[0]?.kind).toMatchObject({
      choices: [
        { value: 'a', group: 'Original provider' },
        { value: 'b', group: 'Original provider' }
      ]
    })
    await expect(controls.set('model', 'invented')).rejects.toThrow('unsupported')
    const result = await controls.set('model', 'b')
    expect(request).toHaveBeenCalledWith('session/set_config_option', {
      sessionId: 'runtime-one',
      configId: 'model',
      value: 'b'
    })
    expect(result.options[0]?.kind).toMatchObject({ currentValue: 'b' })
    controls.update({
      sessionId: 'other-runtime',
      update: { sessionUpdate: 'config_option_update', configOptions: [] }
    })
    expect(controls.read().options).toHaveLength(1)
  })

  it('only offers provider-advertised compaction and binds permission prompts to the live session', async () => {
    const controls = new AcpSessionControls(binding, {
      request: vi.fn(),
      sessionId: () => 'runtime',
      busy: () => false,
      changed: vi.fn()
    })
    expect(controls.read().commands).toEqual([])
    controls.update({
      sessionId: 'runtime',
      update: {
        sessionUpdate: 'available_commands_update',
        availableCommands: [{ name: 'compact' }, { name: 'plan' }, { name: 'unknown' }]
      }
    })
    expect(controls.read().commands).toEqual([
      { name: 'compact' },
      { name: 'plan', input: 'prompt' }
    ])
    await expect(
      controls.requestApproval({
        sessionId: 'other',
        toolCall: { title: 'Run' },
        options: [{ optionId: 'once', name: 'Once' }]
      })
    ).resolves.toBeNull()
    const answer = controls.requestApproval({
      sessionId: 'runtime',
      toolCall: { title: 'Run' },
      options: [{ optionId: 'once', name: 'Once' }]
    })
    controls.approvals.respond(binding, controls.read().approvals[0]!.id, 'once')
    await expect(answer).resolves.toBe('once')
  })
})

describe('Claude session overrides', () => {
  it('keeps stdin open for an approval and writes the protocol response on the original request id', async () => {
    const controls = new ClaudeNativeControls(vi.fn())
    const claude = { agent: 'claude', sessionId: 'claude-one' } as const
    controls.set(claude, 'permissionMode', 'auto')
    const child = { stdin: new PassThrough() }
    const chunks: string[] = []
    child.stdin.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
    controls.writeInput(claude, child, 'user-turn', vi.fn())
    expect(child.stdin.writableEnded).toBe(false)
    controls.frame(claude, child, {
      type: 'control_request',
      request_id: 'original-request',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'pwd' } }
    })
    const pending = controls.read(claude).approvals[0]!
    controls.approvals.respond(claude, pending.id, 'allow')
    await Promise.resolve()
    expect(JSON.parse(chunks[1]!)).toMatchObject({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: 'original-request',
        response: { behavior: 'allow', updatedInput: { command: 'pwd' } }
      }
    })
    controls.frame(claude, child, { type: 'result' })
    expect(child.stdin.writableEnded).toBe(true)
  })

  it('answers a read-only workspace command itself and still asks before a delete', () => {
    const controls = new ClaudeNativeControls(vi.fn())
    const claude = { agent: 'claude', sessionId: 'claude-one', cwd: process.cwd() } as const
    controls.set(claude, 'permissionMode', 'auto')
    const child = { stdin: new PassThrough() }
    const chunks: string[] = []
    child.stdin.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
    controls.frame(claude, child, {
      type: 'control_request',
      request_id: 'read-only',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls -la' } }
    })
    expect(controls.read(claude).approvals).toEqual([])
    expect(JSON.parse(chunks[0]!)).toMatchObject({
      response: { request_id: 'read-only', response: { behavior: 'allow' } }
    })
    controls.frame(claude, child, {
      type: 'control_request',
      request_id: 'delete',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf out' } }
    })
    expect(controls.read(claude).approvals).toHaveLength(1)
  })

  it('keeps stdin open through a turn the CLI started itself on resume', () => {
    const controls = new ClaudeNativeControls(vi.fn())
    const claude = { agent: 'claude', sessionId: 'claude-resumed', cwd: process.cwd() } as const
    const child = { stdin: new PassThrough() }
    controls.frame(claude, child, {
      type: 'result',
      subtype: 'success',
      result: '',
      origin: { kind: 'task-notification' }
    })
    expect(child.stdin.writableEnded).toBe(false)
    controls.frame(claude, child, { type: 'result', subtype: 'success', result: 'done' })
    expect(child.stdin.writableEnded).toBe(true)
  })

  it('keeps stdin open past its own result until a background task has reported back', () => {
    const controls = new ClaudeNativeControls(vi.fn())
    const claude = { agent: 'claude', sessionId: 'claude-background', cwd: '/tmp' } as const
    controls.set(claude, 'permissionMode', 'bypassPermissions')
    const child = { stdin: new PassThrough() }
    const chunks: string[] = []
    child.stdin.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
    const tasks = (count: number) => ({
      type: 'system',
      subtype: 'background_tasks_changed',
      tasks: Array.from({ length: count }, (_, i) => ({ task_id: `task-${i}` }))
    })
    controls.frame(claude, child, tasks(1))
    const listed = () =>
      listNativeSessionBackgroundWork().some(
        ({ binding }) => binding.sessionId === claude.sessionId
      )
    expect(listed()).toBe(false)
    controls.frame(claude, child, { type: 'result', subtype: 'success', result: 'started' })
    expect(child.stdin.writableEnded).toBe(false)
    // The status reads working while the task outlives Studio's turn.
    expect(listed()).toBe(true)
    controls.frame(claude, child, tasks(0))
    // The turn the CLI starts for the finished task can still be answered.
    controls.frame(claude, child, {
      type: 'control_request',
      request_id: 'after-task',
      request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: '/tmp/x' } }
    })
    expect(chunks.some((chunk) => chunk.includes('after-task'))).toBe(true)
    controls.frame(claude, child, {
      type: 'result',
      subtype: 'success',
      result: 'noted',
      origin: { kind: 'task-notification' }
    })
    expect(child.stdin.writableEnded).toBe(true)
    expect(listed()).toBe(false)
  })

  it('answers the CLI safety checks itself when the session skips approvals', () => {
    const controls = new ClaudeNativeControls(vi.fn())
    const claude = { agent: 'claude', sessionId: 'claude-bypass', cwd: process.cwd() } as const
    const child = { stdin: new PassThrough() }
    const chunks: string[] = []
    child.stdin.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
    controls.frame(claude, child, {
      type: 'system',
      subtype: 'init',
      session_id: 'claude-bypass',
      permissionMode: 'bypassPermissions'
    })
    controls.frame(claude, child, {
      type: 'control_request',
      request_id: 'heredoc',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        input: { command: "python3 - <<'EOF'\nprint(1)\nEOF" }
      }
    })
    expect(controls.read(claude).approvals).toEqual([])
    expect(JSON.parse(chunks[0] ?? '{}')).toMatchObject({
      response: { request_id: 'heredoc', response: { behavior: 'allow' } }
    })
  })

  it('offers native modes without inventing an inherited current state and dispatches the selected mode', () => {
    const controls = new ClaudeNativeControls(vi.fn())
    const claude = { agent: 'claude', sessionId: 'claude-one' } as const
    expect(controls.args(claude, ['--resume', claude.sessionId])).toEqual([
      '--resume',
      claude.sessionId,
      '--permission-prompt-tool',
      'stdio',
      '--permission-mode',
      'bypassPermissions'
    ])
    controls.read(claude)
    expect(controls.args(claude, [])).toEqual([
      '--permission-prompt-tool',
      'stdio',
      '--permission-mode',
      'bypassPermissions'
    ])
    controls.set(claude, 'permissionMode', 'plan')
    expect(controls.args(claude, [])).toEqual([
      '--permission-prompt-tool',
      'stdio',
      '--permission-mode',
      'plan'
    ])
    expect(() => controls.set(claude, 'permissionMode', 'invented')).toThrow('unsupported')
    expect(controls.read({ ...claude, sessionId: 'other' }).options[0]?.kind).toMatchObject({
      currentValue: 'bypassPermissions'
    })
  })
})

describe('Codex native goal', () => {
  it('uses thread/goal/set instead of a conversation prompt', async () => {
    const request = vi.fn(async () => ({}))
    const controls = new CodexSessionControls({
      request,
      resume: vi.fn(async () => ({})),
      facts: () => null,
      remember: vi.fn(),
      busy: () => false,
      approvals: new NativeSessionApprovals(vi.fn())
    })
    await controls.command({ agent: 'codex', sessionId: 'thread' }, 'goal', 'Finish task')
    expect(request).toHaveBeenCalledExactlyOnceWith('thread/goal/set', {
      threadId: 'thread',
      objective: 'Finish task'
    })
    await controls.command({ agent: 'codex', sessionId: 'thread' }, 'goal-clear')
    expect(request).toHaveBeenLastCalledWith('thread/goal/clear', { threadId: 'thread' })
  })

  it('defaults approval review to native auto review and can route it back to the user', async () => {
    const request = vi.fn(async (method: string) =>
      method === 'model/list'
        ? { data: [{ id: 'm', model: 'm', displayName: 'M', isDefault: true }] }
        : { goal: null }
    )
    const controls = new CodexSessionControls({
      request,
      resume: vi.fn(async () => ({})),
      facts: () => null,
      remember: vi.fn(),
      busy: () => false,
      approvals: new NativeSessionApprovals(vi.fn())
    })
    const codex = { agent: 'codex', sessionId: 'approval-reviewer' } as const

    const initial = await controls.read(codex)
    expect(initial.options.find((option) => option.id === 'approvalsReviewer')).toMatchObject({
      valueSource: 'dispatched',
      kind: {
        type: 'select',
        currentValue: 'auto_review',
        choices: [{ value: 'auto_review' }, { value: 'user' }]
      }
    })
    expect(controls.turnOptions(codex)).toEqual({ approvalsReviewer: 'auto_review' })

    await controls.set(codex, 'approvalsReviewer', 'user')
    expect(controls.turnOptions(codex)).toMatchObject({ approvalsReviewer: 'user' })
  })

  it('does not permit a control selection to broaden a managed read-only host', async () => {
    const request = vi.fn(async (method: string) =>
      method === 'thread/goal/get' ? { goal: null } : { data: [{ model: 'm', displayName: 'M' }] }
    )
    const controls = new CodexSessionControls({
      request,
      resume: vi.fn(async () => ({})),
      facts: () => null,
      remember: vi.fn(),
      busy: () => false,
      readOnly: () => true,
      approvals: new NativeSessionApprovals(vi.fn())
    })
    const codex = { agent: 'codex', sessionId: 'restricted' } as const
    await expect(controls.set(codex, 'sandboxMode', 'danger-full-access')).rejects.toThrow(
      'unsupported'
    )
    await controls.set(codex, 'model', 'm')
    expect(controls.turnOptions(codex)).toMatchObject({
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user'
    })
  })
})

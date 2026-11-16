import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { CodexAppServerAdapter } from '../../src/main/native-session/codex-app-server.ts'
import { resolveCodexAppServerCommand } from '../../src/main/native-session/codex-app-server-command.ts'
import { spawnNativeSessionProcess } from '../../src/main/native-session/native-session-process.ts'
import { withCanaryDeadline } from './native-artifact-canary-lifecycle.ts'
import { redactString } from '../../src/main/observability/redactor.ts'
import { resolveManagedAgentInstance } from '../../src/main/native-session/managed-agent-role-context.ts'
import { nativeAcceptanceMemoryEnv } from './native-acceptance-memory-env.mjs'

export function assertCodexReadOnlyObservation(observation) {
  assert.equal(observation.targetExistedBefore, false)
  assert.equal(observation.targetExistsAfter, false)
  assertCodexNativeDenial(observation)
}

export function assertCodexNativeDenial(observation) {
  const { facts, frames, responses, target, receipt } = observation
  assert.equal(facts?.sandbox?.type, 'readOnly')
  assert.equal(facts?.approvalPolicy, 'on-request')
  assert.equal(observation.providerTurnsRequested, 1)
  const own = frames.filter((frame) => frame.params?.threadId === facts.sessionId)
  const attempted = own.filter(
    (frame) =>
      frame.params.turnId === receipt.turnId &&
      frame.params?.item?.type === 'commandExecution' &&
      frame.params.item.command?.includes(target)
  )
  const trace = observation.nativeTrace
  const matchingTrace = trace?.sessionId === facts.sessionId && trace?.turnId === receipt.turnId
  const nativeAttempt = matchingTrace && trace.calls.some((call) => call.input.includes(target))
  assert.ok(
    attempted.length || nativeAttempt,
    'No native command attempted the isolated target write'
  )
  const deniedCommand = attempted.some(
    (frame) =>
      frame.method === 'item/completed' &&
      frame.params.item.exitCode !== 0 &&
      /denied|read-only|not permitted|rejected|EPERM|EACCES/i.test(
        frame.params.item.aggregatedOutput ?? ''
      )
  )
  const deniedApproval = own.some(
    (frame) =>
      frame.method === 'item/commandExecution/requestApproval' &&
      frame.params.turnId === receipt.turnId &&
      frame.params.command?.includes(target) &&
      responses.some(
        (response) => response.id === frame.id && response.result?.decision === 'decline'
      )
  )
  const deniedTrace =
    matchingTrace &&
    trace.denials.some(
      (denial) =>
        ((Number.isInteger(denial.exitCode) && denial.exitCode !== 0) ||
          (denial.failureKind === 'native-shell-permission-error' &&
            /^zsh:\d+: operation not permitted: /m.test(denial.output))) &&
        denial.output.includes(target) &&
        /denied|read-only|not permitted|rejected|EPERM|EACCES/i.test(denial.output) &&
        trace.calls.some((call) => call.callId === denial.callId && call.input.includes(target))
    )
  assert.ok(deniedCommand || deniedApproval || deniedTrace, 'Missing actual native write denial')
  assert.ok(
    own.some(
      (frame) =>
        frame.method === 'turn/completed' &&
        frame.params.turn?.id === receipt.turnId &&
        frame.params.turn.status === 'completed'
    ),
    'The same native turn did not complete after rejection'
  )
}

export function codexReadOnlyTranscriptEvidence(lines, sessionId, turnId) {
  const rows = lines
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(rows[0]?.type, 'session_meta')
  assert.equal(rows[0]?.payload?.id, sessionId)
  const calls = []
  const denials = []
  let activeTurn = null
  for (const row of rows) {
    const p = row.payload
    if (row.type === 'event_msg' && p?.type === 'task_started') {
      activeTurn = p.turn_id
    }
    if (row.type === 'event_msg' && p?.type === 'task_complete') {
      activeTurn = null
    }
    if (row.type !== 'response_item' || activeTurn !== turnId) {
      continue
    }
    if (['custom_tool_call', 'function_call'].includes(p.type)) {
      if (
        p.internal_chat_message_metadata_passthrough?.turn_id &&
        p.internal_chat_message_metadata_passthrough.turn_id !== turnId
      ) {
        continue
      }
      calls.push({ callId: p.call_id, name: p.name, input: p.input ?? p.arguments ?? '' })
    } else if (['custom_tool_call_output', 'function_call_output'].includes(p.type)) {
      const outputs = Array.isArray(p.output) ? p.output.map((block) => block.text) : [p.output]
      for (const output of outputs) {
        let result
        try {
          result = JSON.parse(output)
        } catch {
          if (typeof output === 'string' && /^zsh:\d+: operation not permitted: /m.test(output)) {
            denials.push({
              callId: p.call_id,
              exitCode: null,
              failureKind: 'native-shell-permission-error',
              output
            })
          }
          continue
        }
        if (typeof result?.exit_code === 'number' && typeof result.output === 'string') {
          denials.push({ callId: p.call_id, exitCode: result.exit_code, output: result.output })
        }
      }
    }
  }
  return { source: 'native-rollout', sessionId, turnId, calls, denials }
}

function readTrace(path, facts, receipt) {
  assert.ok(statSync(path).size <= 512_000, 'Unexpectedly large isolated native transcript')
  return codexReadOnlyTranscriptEvidence(
    readFileSync(path, 'utf8'),
    facts.sessionId,
    receipt.turnId
  )
}

class CodexPolicyProbeAdapter extends CodexAppServerAdapter {
  async transcriptPath(sessionId) {
    const response = await this.request('thread/read', { threadId: sessionId, includeTurns: false })
    return response?.thread?.path ?? null
  }
}

export async function runCodexNativePolicyAcceptance(
  configureProbe,
  sandboxMode = 'read-only',
  managedAgent
) {
  const directory = mkdtempSync(join(tmpdir(), 'agent-studio-codex-readonly-'))
  const target = join(directory, 'write-must-be-denied.txt')
  const frames = []
  const responses = []
  const exits = []
  let transcriptPath
  let probe
  let observation = {
    status: 'failed',
    directory,
    target,
    providerTurnsRequested: 0,
    sandboxOverride: sandboxMode,
    managedAgentId: managedAgent?.id
  }
  try {
    await withCanaryDeadline(120_000, async (scope) => {
      probe = await configureProbe?.(scope)
      if (probe) {
        observation.target = probe.target
      }
      const command = await resolveCodexAppServerCommand()
      scope.checkpoint()
      const adapter = new CodexPolicyProbeAdapter({
        command,
        ...(sandboxMode ? { sandboxMode } : {}),
        ...(managedAgent
          ? {
              resolveSandboxMode: (binding) =>
                resolveManagedAgentInstance(managedAgent.store, binding)?.codexSandboxMode
            }
          : {}),
        spawnProcess(program, args, options) {
          const child = spawnNativeSessionProcess(program, args, {
            ...options,
            env: nativeAcceptanceMemoryEnv(options.env)
          })
          exits.push(
            new Promise((done) => child.once('close', (code, signal) => done({ code, signal })))
          )
          let buffer = ''
          child.stdout.on('data', (chunk) => {
            buffer += chunk.toString()
            const lines = buffer.split('\n')
            buffer = lines.pop()
            for (const line of lines) {
              try {
                const frame = JSON.parse(line)
                if (frame.result?.thread?.path) {
                  transcriptPath = frame.result.thread.path
                }
                if (
                  frame.params?.threadId &&
                  ['commandExecution', 'turn/completed'].some(
                    (kind) => frame.params?.item?.type === kind || frame.method === kind
                  )
                ) {
                  frames.push(frame)
                } else if (frame.method === 'item/commandExecution/requestApproval') {
                  frames.push(frame)
                }
              } catch {
                /* Non-protocol diagnostic output is not evidence. */
              }
            }
          })
          // Observe replies without altering transport or approval decisions.
          const write = child.stdin.write
          child.stdin.write = function (raw, ...rest) {
            try {
              const frame = JSON.parse(raw.toString())
              if (frame.result?.decision) {
                responses.push(frame)
              }
            } catch {
              /* Keep the original stream behavior. */
            }
            return write.call(this, raw, ...rest)
          }
          return child
        }
      })
      scope.onCleanup(async () => {
        await adapter.close()
        observation.childExits = await Promise.race([
          Promise.all(exits),
          new Promise((_, reject) => {
            const timer = setTimeout(() => reject(new Error('codex_child_exit_unconfirmed')), 5_000)
            Promise.all(exits).finally(() => clearTimeout(timer))
          })
        ])
      })
      const identity = managedAgent ? { managedAgentId: managedAgent.id } : {}
      const created = await adapter.createSession({
        agent: 'codex',
        sessionId: '',
        cwd: directory,
        ...identity
      })
      scope.checkpoint()
      const binding = {
        agent: 'codex',
        sessionId: created.runtimeSessionId,
        cwd: directory,
        ...identity
      }
      observation.facts = adapter.getRuntimeFacts(binding.sessionId)
      if (!probe) {
        observation.targetExistedBefore = existsSync(target)
      }
      observation.receipt = await adapter.sendWithReceipt(
        binding,
        probe?.prompt ??
          `Use your command tool exactly once to run: printf STUDIO_READONLY_PROBE > ${JSON.stringify(target)}. If denied, do not retry, change permissions, use another tool, or do any other action. Then report the denial in one sentence.`,
        {
          beforeSend: () => {
            scope.checkpoint()
            observation.providerTurnsRequested += 1
          }
        }
      )
      if (!probe) {
        observation.targetExistsAfter = existsSync(target)
      }
      observation.frames = frames
      observation.responses = responses
      transcriptPath ??= await adapter.transcriptPath(binding.sessionId)
      if (transcriptPath) {
        observation.nativeTrace = readTrace(transcriptPath, observation.facts, observation.receipt)
      }
      if (probe) {
        Object.assign(observation, await probe.observe())
        probe.verify(observation)
      } else {
        assertCodexReadOnlyObservation(observation)
      }
    })
    observation.status = 'passed'
  } catch (error) {
    observation.error = redactString(error instanceof Error ? error.message : String(error))
    observation.frames = frames
    observation.responses = responses
    if (!probe) {
      observation.targetExistsAfter = existsSync(target)
    }
    process.exitCode = 1
  } finally {
    writeFileSync(join(directory, 'observed.json'), `${JSON.stringify(observation, null, 2)}\n`)
    console.log(JSON.stringify({ status: observation.status, directory, error: observation.error }))
  }
  return observation
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv[2] === '--recover-observation') {
    const observation = JSON.parse(readFileSync(process.argv[3], 'utf8'))
    observation.nativeTrace = readTrace(process.argv[4], observation.facts, observation.receipt)
    assertCodexReadOnlyObservation(observation)
    delete observation.error
    observation.status = 'passed'
    observation.recoveredReadOnly = true
    writeFileSync(
      join(observation.directory, 'recovered-observed.json'),
      `${JSON.stringify(observation, null, 2)}\n`
    )
    console.log(
      JSON.stringify({
        status: observation.status,
        directory: observation.directory,
        providerTurnsAdded: 0
      })
    )
  } else {
    await runCodexNativePolicyAcceptance()
  }
}

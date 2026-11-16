import { parseArgs } from 'node:util'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../src/shared/native-session-adapter-types'
import { resolveCodexAppServerCommand } from '../../src/main/native-session/codex-app-server-command'
import { openCodexAppServerConnection } from '../../src/main/codex/codex-app-server-connection'
import { readCodexStructuredSessionOptions } from '../../src/main/codex/codex-structured-session-options'
import {
  createReviewCanaryCodexAdapter,
  reviewCanaryCodexArgs
} from './native-workflow-review-canary-codex'
import {
  codexCanaryTurnEvidence,
  readModelCanaryAgent
} from './native-session-model-binding-canary-support'

const { values } = parseArgs({
  options: {
    execute: { type: 'boolean', default: false },
    directory: { type: 'string' },
    model: { type: 'string' },
    'alternate-model': { type: 'string' },
    'agent-id': { type: 'string' },
    'agent-profile': { type: 'string' }
  }
})
if (
  !values.execute ||
  !values.directory ||
  !values.model ||
  !values['alternate-model'] ||
  !values['agent-id'] ||
  !values['agent-profile'] ||
  values.model === values['alternate-model']
) {
  throw new Error(
    'Require --execute, --directory, two distinct models, --agent-id and --agent-profile'
  )
}
const directory = resolve(values.directory)
const managedAgentId = readModelCanaryAgent(values['agent-profile'], values['agent-id'])
const adapter = await createReviewCanaryCodexAdapter({
  directory,
  model: values.model,
  workspaceWrite: false
})
let metadata: Awaited<ReturnType<typeof openCodexAppServerConnection>> | undefined
const events: NativeSessionEvent[] = []
const unsubscribe = adapter.onEvent((event) => events.push(event))
const observations: Record<string, unknown>[] = []
const evidence: Record<string, unknown> = {
  evidenceKind: 'live-provider',
  gate: 'a14-codex-model-binding',
  managedAgentId,
  observations,
  uiVerified: false,
  capabilityMatrixVerified: false
}
const save = () =>
  writeFileSync(join(directory, 'a14-codex-observed.json'), JSON.stringify(evidence, null, 2))
const watchdog = setTimeout(() => {
  evidence.status = 'timeout'
  save()
  void Promise.all([adapter.close(), metadata?.close()]).finally(() => process.exit(1))
}, 360_000)

try {
  metadata = await openCodexAppServerConnection({
    command: await resolveCodexAppServerCommand(),
    args: [
      'app-server',
      ...reviewCanaryCodexArgs({ directory, model: null, workspaceWrite: false })
    ],
    cwd: directory
  })
  const catalog = await readCodexStructuredSessionOptions({ connection: metadata, current: {} })
  evidence.catalogModels = catalog.models.map((model) => model.id)
  if (
    ![values.model, values['alternate-model']].every((id) =>
      catalog.models.some((model) => model.id === id)
    )
  ) {
    throw new Error('a14_model_not_in_provider_catalog')
  }
  const { runtimeSessionId } = await adapter.createSession({
    agent: 'codex',
    sessionId: '',
    managedAgentId,
    model: values.model,
    cwd: directory
  })
  const binding: NativeSessionBinding = {
    agent: 'codex',
    sessionId: runtimeSessionId,
    managedAgentId,
    cwd: directory
  }
  const owner = adapter.getNativeSessionOwner(binding)
  evidence.sessionId = runtimeSessionId
  evidence.owner = owner
  evidence.creationFacts = adapter.getRuntimeFacts(runtimeSessionId)
  if (!owner || adapter.getRuntimeFacts(runtimeSessionId)?.model !== values.model) {
    throw new Error('a14_creation_model_unverifiable')
  }
  const unsupportedModel = 'studio-canary-intentionally-unsupported-model'
  const threadSchema = z.object({ thread: z.object({ id: z.string(), path: z.string() }) })
  for (const [index, model] of [
    values.model,
    values['alternate-model'],
    unsupportedModel,
    values.model
  ].entries()) {
    const offset = events.length
    const marker = `A14CODEX${index + 1}`
    const observation: Record<string, unknown> = { model, marker, state: 'sending' }
    observations.push(observation)
    save()
    let rejected: unknown
    let turnId: string | null = null
    try {
      turnId = (
        await adapter.send(
          { ...binding, model },
          `Reply only ${marker}. Do not use tools or modify files.`
        )
      ).turnId
    } catch (error) {
      rejected = error
    }
    const deadline = Date.now() + 100_000
    let terminal: NativeSessionEvent | undefined
    while (!rejected && !terminal && Date.now() < deadline) {
      terminal = events
        .slice(offset)
        .find(
          (event) =>
            event.binding.sessionId === runtimeSessionId &&
            event.lifecycle?.turnId === turnId &&
            ['completed', 'interrupted'].includes(event.lifecycle.state)
        )
      if (!terminal) {
        await delay(100)
      }
    }
    Object.assign(observation, {
      turnId,
      state: terminal?.lifecycle?.state ?? (rejected ? 'rejected' : 'unverifiable')
    })
    if (!rejected && !terminal?.lifecycle) {
      throw new Error('a14_model_turn_not_terminal')
    }
    const error = rejected instanceof Error ? rejected.message : (terminal?.error ?? '')
    const unsupported =
      /unsupported|not supported|model.*(?:not found|does not exist|invalid|unavailable)/i.test(
        error
      )
    if (
      model === unsupportedModel
        ? !unsupported
        : rejected || terminal?.lifecycle?.state !== 'completed'
    ) {
      throw new Error('a14_model_outcome_mismatch')
    }
    if (JSON.stringify(adapter.getNativeSessionOwner(binding)) !== JSON.stringify(owner)) {
      throw new Error('a14_model_owner_drift')
    }
    let reportedModel: string | null = null
    if (model !== unsupportedModel) {
      const thread = threadSchema.parse(
        await metadata.request('thread/read', { threadId: runtimeSessionId, includeTurns: false })
      ).thread
      if (thread.id !== runtimeSessionId || !turnId) {
        throw new Error('a14_thread_identity_mismatch')
      }
      const rollout = realpathSync(thread.path)
      const pathWithinSessions = relative(realpathSync(join(owner.home, 'sessions')), rollout)
      if (
        isAbsolute(pathWithinSessions) ||
        pathWithinSessions === '..' ||
        pathWithinSessions.startsWith(`..${sep}`)
      ) {
        throw new Error('a14_rollout_outside_provider_sessions')
      }
      const nativeTurn = codexCanaryTurnEvidence(
        readFileSync(rollout, 'utf8'),
        runtimeSessionId,
        turnId
      )
      if (nativeTurn.reply.trim() !== marker) {
        throw new Error('a14_model_reply_mismatch')
      }
      reportedModel = nativeTurn.model
      if (reportedModel !== model) {
        throw new Error('a14_native_turn_model_mismatch')
      }
      evidence.rolloutPath = rollout
    }
    Object.assign(observation, {
      turnId,
      state: terminal?.lifecycle?.state ?? 'rejected',
      unsupported,
      reportedModel
    })
    save()
  }
  evidence.status = 'ok'
  console.log(JSON.stringify(evidence))
} catch (error) {
  evidence.status = 'failed'
  evidence.code = error instanceof Error ? error.message : 'a14_model_binding_unconfirmed'
  console.error(JSON.stringify(evidence))
  process.exitCode = 1
} finally {
  save()
  clearTimeout(watchdog)
  unsubscribe()
  try {
    await adapter.close()
  } finally {
    await metadata?.close()
  }
}

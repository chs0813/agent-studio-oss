import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { isNativeChatModelOption } from '../../shared/native-chat-session-options'
import { hasUnsafeProviderSessionIdChars } from '../../shared/agent-session-resume'
import {
  createIsolatedNativeSession,
  isolatedNativeSessionCreateBinding
} from './native-isolated-session-creation'

import type { NativeSessionPreparation } from '../../shared/native-session-preparation'
export type { NativeSessionPreparation } from '../../shared/native-session-preparation'

type PreparationInput = {
  adapter: NativeSessionAdapter
  binding: NativeSessionBinding
  creation: NativeSessionPreparation
  save: (creation: NativeSessionPreparation, binding: NativeSessionBinding) => void | Promise<void>
  errorPrefix: string
  assertCurrent?: () => void
  waitForSetup?: (
    workspace: NonNullable<NativeSessionPreparation['executionWorkspace']>
  ) => Promise<void>
  isReservedSession?: (binding: NativeSessionBinding) => boolean
}

/** Journals preparation through the caller's owner; the native queue still owns turns. */
export async function prepareIsolatedNativeSession(input: PreparationInput) {
  let { creation, binding } = input
  const { adapter, assertCurrent, errorPrefix } = input
  if (creation.state === 'ready') {
    return { creation, binding }
  }
  if (creation.state === 'creating') {
    throw new Error(`${errorPrefix}_creation_unconfirmed`)
  }
  const save = async (state: NativeSessionPreparation['state'], next: NativeSessionBinding) => {
    creation = { ...creation, state }
    binding = next
    await input.save(creation, binding)
  }
  assertCurrent?.()
  if (input.waitForSetup && creation.executionWorkspace) {
    const workspace = creation.executionWorkspace
    if (!creation.setupPending) {
      creation = { ...creation, setupPending: true }
      await save(creation.state, binding)
    }
    try {
      await input.waitForSetup(workspace)
    } catch (error) {
      const setupPending = error instanceof Error && error.message === 'worktree_setup_pending'
      if (creation.setupPending !== setupPending) {
        creation = { ...creation, setupPending }
        await save(creation.state, binding)
      }
      throw error
    }
    assertCurrent?.()
    if (creation.setupPending) {
      creation = { ...creation, setupPending: false }
      await save(creation.state, binding)
    }
  }
  if (creation.state === 'pending') {
    if (!adapter.createSession) {
      throw new Error(`${errorPrefix}_creation_unavailable`)
    }
    // WorkBuddy copies native settings during creation without resuming its source elsewhere.
    const controls =
      creation.sourceBinding.agent === 'workbuddy'
        ? undefined
        : await adapter.getSessionControls?.(creation.sourceBinding)
    assertCurrent?.()
    const picks =
      controls?.options.filter(
        (option) =>
          option.kind.currentValue !== undefined &&
          option.valueSource !== 'unknown' &&
          option.valueSource !== 'dispatched'
      ) ?? []
    const model =
      controls?.reportedModel?.id ?? picks.find(isNativeChatModelOption)?.kind.currentValue
    const effort = picks.find((option) => option.category === 'thought_level')?.kind.currentValue
    creation = {
      ...creation,
      controls: picks.flatMap((option) =>
        option.settable &&
        !isNativeChatModelOption(option) &&
        option.kind.currentValue !== undefined
          ? [{ id: option.id, value: option.kind.currentValue }]
          : []
      )
    }
    // A lost creation response remains unconfirmed; retry never creates a replacement.
    await save('creating', binding)
    const source = {
      ...creation.sourceBinding,
      ...(typeof model === 'string' ? { model } : {}),
      ...(typeof effort === 'string' ? { effort } : {})
    }
    const cwd = creation.executionWorkspace?.cwd ?? source.cwd
    const created = await createIsolatedNativeSession(adapter, source, cwd, creation.creationId)
    const sessionId =
      source.agent === 'hermes'
        ? created.providerSessionId
        : (created.providerSessionId ?? created.runtimeSessionId)
    if (
      [sessionId, created.runtimeSessionId].some(
        (id) => !id || id !== id.trim() || id.length > 200 || hasUnsafeProviderSessionIdChars(id)
      ) ||
      !sessionId
    ) {
      throw new Error(`${errorPrefix}_creation_identity_missing`)
    }
    const next = {
      ...isolatedNativeSessionCreateBinding(source, cwd, creation.creationId),
      sessionId,
      ...(created.transcriptPath ? { transcriptPath: created.transcriptPath } : {})
    }
    if (
      (next.agent === source.agent && next.sessionId === source.sessionId) ||
      input.isReservedSession?.(next)
    ) {
      throw new Error(`${errorPrefix}_creation_identity_missing`)
    }
    await save('bound', next)
  }
  assertCurrent?.()
  await adapter.ensureCreatedSession?.(binding)
  for (const control of creation.controls ?? []) {
    assertCurrent?.()
    if (!adapter.setSessionControl) {
      throw new Error(`${errorPrefix}_control_unavailable`)
    }
    await adapter.setSessionControl(binding, control.id, control.value)
  }
  assertCurrent?.()
  await save('ready', binding)
  return { creation, binding }
}

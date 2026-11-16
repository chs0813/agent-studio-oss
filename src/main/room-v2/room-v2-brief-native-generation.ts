import { isDeepStrictEqual } from 'node:util'
import {
  readNativeSessionOwner,
  type NativeSessionOwner
} from '../native-session/native-session-owner'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { NativeCliSessionAdapter } from '../native-session/native-cli-session'
import { createNativeChatSession } from '../ipc/native-chat-create-session'
import type { NativeChatContextUsage } from '../../shared/native-chat-context-usage'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

const initSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  model: z.string(),
  tools: z.array(z.unknown()),
  mcp_servers: z.array(z.unknown())
})

/** Isolated native owner: no work directory, hooks, skills, tools, MCP or persisted transcript. */
export async function generateRoomBriefNative(
  agentId: string,
  prompt: string,
  beforeSend: () => void,
  expectedOwner?: NativeSessionOwner,
  signal?: AbortSignal
) {
  beforeSend()
  const directory = await mkdtemp(join(tmpdir(), 'studio-room-brief-'))
  let binding: NativeSessionBinding = {
    agent: 'claude',
    sessionId: '',
    managedAgentId: agentId,
    cwd: directory,
    model: 'haiku'
  }
  let verified = false
  let violation = false
  let usage: NativeChatContextUsage | undefined
  const text = new Map<string, string>()
  const adapter = new NativeCliSessionAdapter('claude', {
    roomBrief: true,
    pendingCreatesDirectory: () => join(directory, 'pending'),
    onRoomBriefFrame: (frame) => {
      const init = initSchema.safeParse(frame)
      if (!init.success) {
        const header = z
          .object({ type: z.literal('system'), subtype: z.literal('init') })
          .safeParse(frame)
        if (header.success) {
          violation = true
          void adapter.abort(binding)
        }
        return
      }
      verified =
        /^claude-haiku(?:-|$)/.test(init.data.model) &&
        init.data.tools.length === 0 &&
        init.data.mcp_servers.length === 0
      if (!verified) {
        violation = true
        void adapter.abort(binding)
      }
    }
  })
  const cancel = (): void => {
    void adapter.abort(binding)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  const remove = adapter.onEvent((event) => {
    if (event.contextUsage) {
      usage = event.contextUsage
    }
    for (const message of [...(event.messages ?? []), ...(event.message ? [event.message] : [])]) {
      if (message.role === 'assistant') {
        text.set(
          message.id,
          message.blocks
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join('\n')
        )
      }
    }
  })
  try {
    signal?.throwIfAborted()
    if (
      expectedOwner &&
      !isDeepStrictEqual(readNativeSessionOwner(adapter, binding), expectedOwner)
    ) {
      throw new Error('room_brief_native_owner_changed')
    }
    const created = await createNativeChatSession(null, new Map([['claude', adapter]]), null, {
      binding,
      cwd: directory,
      creationId: crypto.randomUUID(),
      assertCurrent: beforeSend
    })
    binding = { ...binding, sessionId: created.providerSessionId ?? created.runtimeSessionId }
    beforeSend()
    await adapter.sendWithReceipt(binding, prompt, { beforeSend })
    const model = adapter.getRuntimeFacts(binding.sessionId)?.lastExecutionModel?.id
    if (
      !verified ||
      violation ||
      !model ||
      !/^claude-haiku(?:-|$)/.test(model) ||
      !usage?.inputTokens
    ) {
      throw new Error('room_brief_model_unverified')
    }
    return {
      summary: [...text.values()].join('\n'),
      model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens ?? 0,
      toolCount: 0,
      mcpCount: 0
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    remove()
    await adapter.close()
    await rm(directory, { recursive: true, force: true })
  }
}

import {
  isSubagentGroupBlock,
  isToolCallBlock,
  isToolResultBlock,
  type NativeChatBlock,
  type NativeChatMessage,
  type NativeChatToolCallBlock,
  type NativeChatToolResultBlock
} from './native-chat-types'
import { isKnownHarnessInjectedUserTurnText } from './harness-injected-user-turns'
import { isAgentWakeNotice, isNoiseMessage } from './native-chat-noise'

function isToolOnlyMessage(message: NativeChatMessage): boolean {
  return (
    message.blocks.length > 0 &&
    message.blocks.every((block) => isToolCallBlock(block) || isToolResultBlock(block))
  )
}

function isHarnessSidecarToolMessage(message: NativeChatMessage): boolean {
  if (
    message.role !== 'user' ||
    isInterruptionBoundary(message) ||
    !message.blocks.some(isToolResultBlock)
  ) {
    return false
  }
  const textBlocks = message.blocks.filter((block) => block.type === 'text')
  return (
    textBlocks.length > 0 &&
    message.blocks.every(
      (block) =>
        isToolResultBlock(block) ||
        (block.type === 'text' && isKnownHarnessInjectedUserTurnText(block.text))
    )
  )
}

/** The spawn-group roster row lands mid-turn, between the assistant's tool
 *  calls. It is activity chrome, not a new turn, so it must not end the run the
 *  following tool messages fold into. */
function isSubagentRosterMessage(message: NativeChatMessage): boolean {
  return message.blocks.some(isSubagentGroupBlock)
}

function isInterruptionBoundary(message: NativeChatMessage): boolean {
  return message.blocks.some(
    (block) =>
      block.type === 'text' && block.text.trim().toLowerCase().startsWith('[request interrupted')
  )
}

/** Drop tool results the renderer cannot pair within their folded message. */
function dropUnattributableToolResults(message: NativeChatMessage): NativeChatMessage | null {
  let blocks: NativeChatBlock[] | undefined
  let unansweredCalls = 0
  const identities = new Set<string>()
  let legacyCalls = 0
  for (let index = 0; index < message.blocks.length; index++) {
    const block = message.blocks[index]
    if (isToolCallBlock(block)) {
      unansweredCalls += 1
      if (block.callId) {
        identities.add(block.callId)
      } else {
        legacyCalls += 1
      }
    } else if (isToolResultBlock(block)) {
      if (
        unansweredCalls === 0 ||
        (block.callId && !identities.has(block.callId) && !legacyCalls)
      ) {
        blocks ??= message.blocks.slice(0, index)
        continue
      }
      unansweredCalls -= 1
      if (block.callId && identities.delete(block.callId)) {
        // This result owns only its matching native call.
      } else if (legacyCalls) {
        legacyCalls -= 1
      } else {
        const first = identities.values().next().value
        if (first) {
          identities.delete(first)
        }
      }
    }
    blocks?.push(block)
  }
  if (!blocks) {
    return message
  }
  return blocks.length > 0 ? { ...message, blocks } : null
}

/** Fold consecutive tool-only messages into their preceding assistant turn. */
export function foldToolMessages(messages: readonly NativeChatMessage[]): NativeChatMessage[] {
  const output: NativeChatMessage[] = []
  let mutableAssistantIndex = -1
  let clonedAssistantIndex = -1
  // Why: after a task notification woke the agent, its new tool calls are a new round; folding
  // them into the answer before it hid that answer as a step. Late results still pair. A row
  // marked `agentRoundStart` (ACP history carries no wake notice) is the same boundary.
  let woke = false
  for (const message of messages) {
    if (isAgentWakeNotice(message) || message.agentRoundStart) {
      woke = true
    }
    if (isHarnessSidecarToolMessage(message) && mutableAssistantIndex >= 0) {
      const index = mutableAssistantIndex
      const assistant = output[index]
      if (assistant?.role === 'assistant') {
        if (clonedAssistantIndex !== index) {
          output[index] = { ...assistant, blocks: [...assistant.blocks] }
          clonedAssistantIndex = index
        }
        output[index].blocks.push(...message.blocks.filter(isToolResultBlock))
        output.push({
          ...message,
          blocks: message.blocks.filter((block) => !isToolResultBlock(block))
        })
        continue
      }
    }
    if (
      isToolOnlyMessage(message) &&
      mutableAssistantIndex >= 0 &&
      !(woke && message.blocks.some(isToolCallBlock))
    ) {
      const index = mutableAssistantIndex
      const assistant = output[index]
      if (assistant?.role !== 'assistant') {
        output.push(message)
        mutableAssistantIndex = -1
        continue
      }
      if (clonedAssistantIndex !== index) {
        output[index] = { ...assistant, blocks: [...assistant.blocks] }
        clonedAssistantIndex = index
      }
      output[index]!.blocks.push(...message.blocks)
      continue
    }
    output.push(message)
    if (message.role === 'assistant') {
      woke = false
      mutableAssistantIndex = output.length - 1
      clonedAssistantIndex = -1
    } else if (
      !isSubagentRosterMessage(message) &&
      (!isNoiseMessage(message) || isInterruptionBoundary(message))
    ) {
      mutableAssistantIndex = -1
      clonedAssistantIndex = -1
    }
  }
  const attributedOutput: NativeChatMessage[] = []
  for (const message of output) {
    const attributed = dropUnattributableToolResults(message)
    if (attributed) {
      attributedOutput.push(attributed)
    }
  }
  return attributedOutput
}

export type NativeChatToolPair = {
  call?: NativeChatToolCallBlock
  result?: NativeChatToolResultBlock
}

/** Prefer native call identities; legacy blocks without identities retain FIFO pairing. */
export function pairToolBlocks(
  blocks: readonly NativeChatBlock[],
  limit = Infinity
): NativeChatToolPair[] {
  const pairs: NativeChatToolPair[] = []
  const callSlots: number[] = []
  const identitySlots = new Map<string, number>()
  let resultOrdinal = 0
  for (const block of blocks) {
    if (pairs.length >= limit && resultOrdinal >= callSlots.length) {
      break
    }
    if (block.type === 'tool-call') {
      if (pairs.length < limit) {
        callSlots.push(pairs.length)
        if (block.callId) {
          identitySlots.set(block.callId, pairs.length)
        }
        pairs.push({ call: block })
      }
      continue
    }
    if (block.type !== 'tool-result') {
      continue
    }
    while (callSlots[resultOrdinal] !== undefined && pairs[callSlots[resultOrdinal]!]!.result) {
      resultOrdinal += 1
    }
    let slot = block.callId ? identitySlots.get(block.callId) : callSlots[resultOrdinal]
    if (
      slot === undefined &&
      block.callId &&
      !pairs[callSlots[resultOrdinal] ?? -1]?.call?.callId
    ) {
      slot = callSlots[resultOrdinal]
    }
    if (slot === undefined) {
      if (pairs.length < limit) {
        pairs.push({ result: block })
      }
    } else {
      pairs[slot]!.result = block
      while (callSlots[resultOrdinal] !== undefined && pairs[callSlots[resultOrdinal]!]!.result) {
        resultOrdinal += 1
      }
    }
  }
  return pairs
}

export function splitNativeChatBlocks(blocks: readonly NativeChatBlock[]): {
  prose: NativeChatBlock[]
  tools: NativeChatBlock[]
} {
  const prose: NativeChatBlock[] = []
  const tools: NativeChatBlock[] = []
  for (const block of blocks) {
    if (isToolCallBlock(block) || isToolResultBlock(block)) {
      tools.push(block)
    } else {
      prose.push(block)
    }
  }
  return { prose, tools }
}

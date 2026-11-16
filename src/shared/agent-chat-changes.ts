import { EDIT_TOOL_NAMES } from './native-chat-diff'
import { toolFilePath } from './native-chat-tool-summary'
import type { NativeChatMessage } from './native-chat-types'

/** One file the Agent edited in this conversation, with line counts summed over its edits. */
export type AgentChatChange = {
  path: string
  added: number
  removed: number
  edits: number
  lastAt: number | null
}

const MAX_CHANGES = 40
const PATCH_FILE = /^\*\*\* (?:Update|Add|Delete) File: (.+)$/u
const MOVE_FILE = /^\*\*\* Move to: (.+)$/u

function record(input: unknown): Record<string, unknown> | null {
  if (typeof input === 'string') {
    try {
      return record(JSON.parse(input))
    } catch {
      return null
    }
  }
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input))
    : null
}

function lineCount(value: unknown): number {
  if (typeof value !== 'string' || value.length === 0) {
    return 0
  }
  const lines = value.split('\n')
  return lines.at(-1) === '' ? lines.length - 1 : lines.length
}

type Counted = { path: string; added: number; removed: number }

/** Per-file counts from unified diff or `*** Begin Patch` text. */
function countPatch(text: string, fallbackPath: string | null): Counted[] {
  const files: Counted[] = []
  let current: Counted | null = null
  const lines = text.split('\n')
  for (const [index, line] of lines.entries()) {
    const header = PATCH_FILE.exec(line)
    const unified =
      line.startsWith('--- ') && (lines[index + 1] ?? '').startsWith('+++ ')
        ? (lines[index + 1] ?? '').slice(4).replace(/^b\//u, '').trim()
        : null
    if (header || unified) {
      current = { path: (header?.[1] ?? unified ?? '').trim(), added: 0, removed: 0 }
      files.push(current)
      continue
    }
    const moved = MOVE_FILE.exec(line)
    if (moved && current) {
      current.path = moved[1].trim()
      continue
    }
    if (line.startsWith('+++ ') || line.startsWith('*** ') || line.startsWith('@@')) {
      continue
    }
    if (!current && fallbackPath && (line.startsWith('+') || line.startsWith('-'))) {
      current = { path: fallbackPath, added: 0, removed: 0 }
      files.push(current)
    }
    if (current && line.startsWith('+')) {
      current.added += 1
    } else if (current && line.startsWith('-')) {
      current.removed += 1
    }
  }
  return files.filter((file) => file.path && file.path !== '/dev/null')
}

function countEdit(name: string, raw: unknown): Counted[] {
  const input = record(raw)
  if (!input) {
    return []
  }
  const path = toolFilePath(input)
  if (Array.isArray(input.changes)) {
    return input.changes.flatMap((entry) => {
      const change = record(entry)
      const changePath = typeof change?.path === 'string' ? change.path : null
      return change && typeof change.diff === 'string'
        ? countPatch(change.diff, changePath)
        : changePath
          ? [{ path: changePath, added: lineCount(change?.content), removed: 0 }]
          : []
    })
  }
  const patch = typeof input.patch === 'string' ? input.patch : input.diff
  if (typeof patch === 'string') {
    return countPatch(patch, path)
  }
  if (Array.isArray(input.edits) && path) {
    const edits = input.edits.map(record)
    return [
      {
        path,
        added: edits.reduce((sum, edit) => sum + lineCount(edit?.new_string), 0),
        removed: edits.reduce((sum, edit) => sum + lineCount(edit?.old_string), 0)
      }
    ]
  }
  const next = input.new_string ?? input.newString ?? input.content ?? input.file_text
  const previous = input.old_string ?? input.oldString
  // A call that names a file and carries replacement text is an edit whatever the system
  // calls the tool (ACP edit calls are titled by the agent).
  if (!path || (!EDIT_TOOL_NAMES.has(name) && typeof next !== 'string')) {
    return []
  }
  return [{ path, added: lineCount(next), removed: lineCount(previous) }]
}

/** Files this conversation changed, newest first, read from the edit calls that did not fail. */
export function deriveAgentChatChanges(messages: readonly NativeChatMessage[]): AgentChatChange[] {
  const failed = new Set<string>()
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool-result' && block.callId && block.isError) {
        failed.add(block.callId)
      }
    }
  }
  const byPath = new Map<string, AgentChatChange>()
  for (const message of messages) {
    for (const block of message.blocks) {
      if (
        block.type !== 'tool-call' ||
        block.state === 'failed' ||
        (block.callId && failed.has(block.callId))
      ) {
        continue
      }
      for (const counted of countEdit(block.name, block.input)) {
        const prior = byPath.get(counted.path)
        byPath.delete(counted.path)
        byPath.set(counted.path, {
          path: counted.path,
          added: (prior?.added ?? 0) + counted.added,
          removed: (prior?.removed ?? 0) + counted.removed,
          edits: (prior?.edits ?? 0) + 1,
          lastAt: message.timestamp ?? prior?.lastAt ?? null
        })
      }
    }
  }
  return [...byPath.values()].toReversed().slice(0, MAX_CHANGES)
}

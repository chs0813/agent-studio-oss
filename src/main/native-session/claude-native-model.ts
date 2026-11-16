import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  CLAUDE_MODEL_LIST_ARGS,
  CLAUDE_MODEL_LIST_STDIN,
  parseClaudeModelList,
  type ClaudeListedModel
} from '../../shared/claude-model-list-probe'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'
import {
  parseClaudeContextUsage,
  type NativeChatContextUsage
} from '../../shared/native-chat-context-usage'
import { runProcess } from '../../shared/child-process/run-process'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import { nativeCliEnvironment, resolveNativeCliCommand } from './native-cli-session-launch'
import { readTranscriptTail } from './transcript-tail'

/** What Claude itself recorded for a session's latest reply. */
export type ClaudeSessionModel = { model: string | null; effort: string | null }

type TranscriptAssistant = {
  type?: unknown
  perTurnEffort?: unknown
  message?: { model?: unknown; usage?: unknown }
}

function isModelReply(line: string): boolean {
  return line.includes('"assistant"') && /"model":"(?!<)/u.test(line)
}

function isCompactBoundaryLine(line: string): boolean {
  if (!line.includes('"compact_boundary"')) {
    return false
  }
  try {
    const value: unknown = JSON.parse(line)
    if (typeof value !== 'object' || value === null) {
      return false
    }
    return (
      'type' in value &&
      'subtype' in value &&
      value.type === 'system' &&
      value.subtype === 'compact_boundary'
    )
  } catch {
    return false
  }
}

/**
 * The last model reply at or after the newest compact boundary. A boundary with
 * no later reply means the pre-compaction bill is not the current turn.
 */
export function lastClaudeModelReply(lines: readonly string[]): TranscriptAssistant | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    if (!line) {
      continue
    }
    if (isCompactBoundaryLine(line)) {
      return null
    }
    if (!line.includes('"assistant"')) {
      continue
    }
    let entry: TranscriptAssistant
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const model = entry.message?.model
    // Why: API errors are recorded as `<synthetic>` replies that ran no model.
    if (entry.type === 'assistant' && typeof model === 'string' && !model.startsWith('<')) {
      return entry
    }
  }
  return null
}

/** The last reply in the session transcript that actually ran a model. */
async function readLastClaudeReply(
  binding: NativeSessionBinding
): Promise<TranscriptAssistant | null> {
  const path = await resolveSessionFilePath(
    'claude',
    binding.sessionId,
    binding.transcriptPath ? { transcriptPath: binding.transcriptPath } : {}
  ).catch(() => null)
  if (!path) {
    return null
  }
  // Why: this runs on every controls read, and a whole long transcript stalls the main process.
  const empty: string[] = []
  const { lines } = await readTranscriptTail(path, (tail) => tail.some(isModelReply)).catch(() => ({
    lines: empty
  }))
  return lastClaudeModelReply(lines)
}

/** The model and effort of the last real reply in the session transcript. */
export async function readClaudeSessionModel(
  binding: NativeSessionBinding
): Promise<ClaudeSessionModel> {
  const entry = await readLastClaudeReply(binding)
  const model = entry?.message?.model
  return {
    model: typeof model === 'string' ? model : null,
    effort: typeof entry?.perTurnEffort === 'string' ? entry.perTurnEffort : null
  }
}

/** Input, output and cache-read tokens Claude billed for the last real reply. */
export async function readClaudeLastTurnUsage(
  binding: NativeSessionBinding
): Promise<NativeChatContextUsage | null> {
  const entry = await readLastClaudeReply(binding)
  return entry ? parseClaudeContextUsage(entry, new Date().toISOString()) : null
}

/** Claude's own /model catalog, read once and refreshed on demand. */
export class ClaudeModelCatalog {
  private pending: Promise<ClaudeListedModel[]> | null = null

  constructor(private readonly load: () => Promise<ClaudeListedModel[]> = loadClaudeModelCatalog) {}

  list(refresh = false): Promise<ClaudeListedModel[]> {
    if (refresh || !this.pending) {
      const next = this.load().catch(() => [])
      // Why: a failed probe must not pin an empty catalog for the whole app run.
      void next.then((models) => {
        if (models.length === 0 && this.pending === next) {
          this.pending = null
        }
      })
      this.pending = next
    }
    return this.pending
  }
}

async function loadClaudeModelCatalog(): Promise<ClaudeListedModel[]> {
  const result = await runProcess({
    program: resolveNativeCliCommand('claude'),
    args: [...CLAUDE_MODEL_LIST_ARGS],
    input: CLAUDE_MODEL_LIST_STDIN,
    env: nativeCliEnvironment('claude'),
    timeoutMs: 30_000,
    maxOutputBytes: 256 * 1024
  })
  return parseClaudeModelList(result.stdout)
}

/** The catalog row a recorded model id belongs to (aliases resolve to concrete ids). */
export function claudeCatalogEntry(
  models: readonly ClaudeListedModel[],
  model: string | null
): ClaudeListedModel | undefined {
  if (!model) {
    return models.find((entry) => entry.isDefault)
  }
  return (
    models.find((entry) => entry.id === model) ??
    models.find((entry) => entry.resolvedModel === model)
  )
}

/** Model and thinking-level pickers built only from what Claude reports. */
export function claudeModelOptions(
  models: readonly ClaudeListedModel[],
  current: { model: string | null; effort: string | null; picked: boolean }
): SessionOptionDescriptor[] {
  if (models.length === 0) {
    return []
  }
  const entry = claudeCatalogEntry(models, current.model)
  const valueSource = current.picked ? 'dispatched' : current.model ? 'reported' : 'default'
  const options: SessionOptionDescriptor[] = [
    {
      id: 'model',
      label: 'Model',
      description: 'Applies from the next turn of this session.',
      category: 'model',
      kind: {
        type: 'select',
        ...(entry ? { currentValue: entry.id } : {}),
        choices: models.map((model) => ({
          value: model.id,
          label: model.label,
          ...(model.description ? { description: model.description } : {})
        }))
      },
      valueSource,
      transport: 'agent-session',
      settable: true
    }
  ]
  const levels = entry?.effortLevels ?? []
  if (levels.length > 0) {
    options.push({
      id: 'effort',
      label: 'Thinking',
      description: 'Applies from the next turn of this session.',
      category: 'thought_level',
      kind: {
        type: 'select',
        ...(current.effort && levels.includes(current.effort)
          ? { currentValue: current.effort }
          : {}),
        choices: levels.map((level) => ({ value: level, label: level }))
      },
      valueSource,
      transport: 'agent-session',
      settable: true
    })
  }
  return options
}

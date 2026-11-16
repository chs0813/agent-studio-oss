import { HermesSessionRunIndex } from './hermes-session-run-index'
import {
  FULL_SESSION_LOG_HEADING,
  MAX_SESSION_OUTPUT_GAP_MS,
  asString,
  isRecord,
  sortableTimeFromRunKey
} from './hermes-output-markdown'

export type HermesOutputRunRef = {
  kind: 'output'
  id: string
  job_id: string
  run_at: string | null
  run_key: string | null
  output_path: string
}

export type HermesSessionRunRef = {
  kind: 'session'
  id: string
  job_id: string
  run_at: string | null
  run_key: string | null
}

export type HermesMergedRunRef = {
  id: string
  job_id: string
  run_at: string | null
  run_key: string | null
  output: HermesOutputRunRef | null
  session: HermesSessionRunRef | null
}

export function formatSessionMessages(messages: Record<string, unknown>[]): string | null {
  if (messages.length === 0) {
    return null
  }
  return messages
    .map((message) => {
      const role = typeof message.role === 'string' ? message.role : 'message'
      const content = typeof message.content === 'string' ? message.content.trim() : ''
      const toolName = typeof message.tool_name === 'string' ? message.tool_name.trim() : ''
      const reasoning =
        typeof message.reasoning_content === 'string'
          ? message.reasoning_content.trim()
          : typeof message.reasoning === 'string'
            ? message.reasoning.trim()
            : ''
      const parts = [
        `## ${role}${toolName ? ` / ${toolName}` : ''}`,
        reasoning ? `### Reasoning\n\n${reasoning}` : null,
        content || '(empty)'
      ].filter(Boolean)
      return parts.join('\n\n')
    })
    .join('\n\n---\n\n')
}

function getRunKey(run: unknown): string | null {
  return isRecord(run) ? asString(run.run_key) : null
}

function getRunOutputContent(run: unknown): string | null {
  return isRecord(run) ? asString(run.output_content) : null
}

function mergeOutputAndSessionContent(
  outputContent: string | null,
  sessionContent: string | null
): string | null {
  if (!sessionContent) {
    return outputContent
  }
  if (!outputContent) {
    return `${FULL_SESSION_LOG_HEADING}\n\n${sessionContent}`
  }
  if (outputContent.includes(FULL_SESSION_LOG_HEADING)) {
    return outputContent
  }
  return `${outputContent}\n\n---\n\n${FULL_SESSION_LOG_HEADING}\n\n${sessionContent}`
}

export function mergeHermesOutputAndSessionRuns(
  outputRuns: unknown[],
  sessionRuns: unknown[]
): unknown[] {
  const sessionIndex = new HermesSessionRunIndex(
    outputRuns.length > 0 ? sessionRuns.map(getRunKey) : [],
    sortableTimeFromRunKey,
    MAX_SESSION_OUTPUT_GAP_MS
  )
  const usedSessionRunIndexes = sessionIndex.used
  const mergedOutputRuns = outputRuns.map((outputRun) => {
    if (!isRecord(outputRun)) {
      return outputRun
    }
    const sessionRunIndex = sessionIndex.find(getRunKey(outputRun))
    if (sessionRunIndex === null) {
      return outputRun
    }
    const sessionRun = sessionRuns[sessionRunIndex]
    if (!isRecord(sessionRun)) {
      return outputRun
    }
    sessionIndex.use(sessionRunIndex)
    // Hermes writes the markdown output at completion, while state.db keeps
    // the actual turn-by-turn transcript under the cron session start time.
    return {
      ...outputRun,
      output_preview: asString(outputRun.output_preview) ?? asString(sessionRun.output_preview),
      output_content: mergeOutputAndSessionContent(
        getRunOutputContent(outputRun),
        getRunOutputContent(sessionRun)
      )
    }
  })
  return [
    ...mergedOutputRuns,
    ...sessionRuns.filter((_, index) => !usedSessionRunIndexes.has(index))
  ]
}

export function mergeHermesOutputAndSessionRunRefs(
  outputRefs: HermesOutputRunRef[],
  sessionRefs: HermesSessionRunRef[]
): HermesMergedRunRef[] {
  const sessionIndex = new HermesSessionRunIndex(
    outputRefs.length > 0 ? sessionRefs.map(getRunKey) : [],
    sortableTimeFromRunKey,
    MAX_SESSION_OUTPUT_GAP_MS
  )
  const usedSessionRunIndexes = sessionIndex.used
  const mergedOutputRefs = outputRefs.map((outputRef) => {
    const sessionRunIndex = sessionIndex.find(getRunKey(outputRef))
    const sessionRef = sessionRunIndex === null ? null : sessionRefs[sessionRunIndex]
    if (sessionRunIndex !== null) {
      sessionIndex.use(sessionRunIndex)
    }
    return {
      id: outputRef.id,
      job_id: outputRef.job_id,
      run_at: outputRef.run_at,
      run_key: outputRef.run_key,
      output: outputRef,
      session: sessionRef
    }
  })
  return [
    ...mergedOutputRefs,
    ...sessionRefs
      .filter((_, index) => !usedSessionRunIndexes.has(index))
      .map((sessionRef) => ({
        id: sessionRef.id,
        job_id: sessionRef.job_id,
        run_at: sessionRef.run_at,
        run_key: sessionRef.run_key,
        output: null,
        session: sessionRef
      }))
  ]
}

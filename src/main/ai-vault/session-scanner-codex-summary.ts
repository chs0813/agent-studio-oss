import { createInterface } from 'node:readline'
import type { ExecutionHostId } from '../../shared/execution-host'
import { buildAiVaultResumeCommand, type AiVaultSession } from '../../shared/ai-vault-types'
import { readCodexSessionIndexTitle } from './session-scanner-codex-title-index'
import { sessionIdFromFileName } from './session-scanner-accumulator'
import { asRecord, extractString, parseJsonObject } from './session-scanner-values'
import type { FileWithMtime, SessionFileCandidate } from './session-scanner-types'
import { openTranscriptReadStream } from '../native-chat/wsl-transcript-fs-access'

/**
 * The Agent directory needs identity/cwd/resume metadata, not transcript
 * bodies. Codex keeps very large JSONL rollouts, so parsing every byte just to
 * collapse many turns into one Agent makes the sidebar appear hung. The first
 * session_meta record is sufficient; Native Chat reads the full file only
 * after the user opens the Agent.
 */
export async function summarizeCodexSessionFile(
  candidate: SessionFileCandidate,
  platform: NodeJS.Platform,
  executionHostId: ExecutionHostId
): Promise<AiVaultSession | null> {
  const record = await readFirstRecord(candidate.file)
  const payload = record ? asRecord(record.payload) : null
  const sessionId =
    extractString(payload?.id) ??
    extractString(payload?.session_id) ??
    sessionIdFromFileName(candidate.file.path)
  if (!sessionId) {
    return null
  }
  const cwd = extractString(payload?.cwd)
  const title =
    (await readCodexSessionIndexTitle(candidate.file.path, candidate.codexHome, sessionId)) ??
    `Codex ${sessionId.slice(0, 8)}`
  const timestamp = extractString(record?.timestamp) ?? candidate.file.modifiedAt
  return {
    id: `${executionHostId}:codex:${sessionId}:${candidate.file.path}`,
    executionHostId,
    agent: 'codex',
    sessionId,
    title,
    cwd,
    branch: null,
    model: null,
    filePath: candidate.file.path,
    codexHome: candidate.codexHome,
    createdAt: timestamp,
    updatedAt: timestamp,
    modifiedAt: candidate.file.modifiedAt,
    // The directory only needs a resumable signal. Native Chat resolves the
    // exact message count from the transcript after opening it.
    messageCount: 1,
    totalTokens: 0,
    previewMessages: [],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: buildAiVaultResumeCommand({
      agent: 'codex',
      sessionId,
      resumeFilePath: candidate.file.path,
      cwd,
      platform,
      codexHome: candidate.codexHome ?? undefined
    }),
    subagent: null
  }
}

async function readFirstRecord(file: FileWithMtime): Promise<Record<string, unknown> | null> {
  const input = openTranscriptReadStream(file.path, { encoding: 'utf-8' }, 'scan')
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      return parseJsonObject(line)
    }
    return null
  } finally {
    lines.close()
    input.destroy()
  }
}

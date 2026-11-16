import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HERMES_HOME, HERMES_OUTPUT_DIR } from './external-automation-storage-paths'
import type { HermesOutputRunRef } from '../shared/hermes-run-content'
import {
  HERMES_OUTPUT_FILE_PATTERN,
  parseHermesOutput,
  runAtFromHermesOutputFile,
  runKeyFromHermesOutputFile
} from '../shared/hermes-output-markdown'
import {
  appendReferencedLogFile,
  readHermesReferencedLogFile as readReferencedLog
} from '../shared/hermes-referenced-log'

export function readHermesReferencedLogFile(content: string) {
  return readReferencedLog(content, HERMES_HOME)
}

export async function readHermesOutputFileRunRefs(jobId: string): Promise<HermesOutputRunRef[]> {
  const outputDir = join(HERMES_OUTPUT_DIR, jobId)
  if (!existsSync(outputDir)) {
    return []
  }
  const entries = await readdir(outputDir, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && HERMES_OUTPUT_FILE_PATTERN.test(entry.name))
    .map((entry) => ({
      kind: 'output',
      id: `${jobId}:${entry.name}`,
      job_id: jobId,
      run_at: runAtFromHermesOutputFile(entry.name),
      run_key: runKeyFromHermesOutputFile(entry.name),
      output_path: join(outputDir, entry.name)
    }))
}

export async function readHermesOutputFileRun(ref: HermesOutputRunRef): Promise<unknown> {
  try {
    const content = await readFile(ref.output_path, 'utf-8')
    const parsed = parseHermesOutput(content)
    const outputContent = await appendReferencedLogFile(parsed.outputContent, HERMES_HOME)
    return {
      id: ref.id,
      job_id: ref.job_id,
      run_at: ref.run_at,
      run_key: ref.run_key,
      status: parsed.status,
      output_preview: parsed.outputPreview,
      output_content: outputContent,
      error: parsed.error,
      output_path: ref.output_path
    }
  } catch (error) {
    return {
      id: ref.id,
      job_id: ref.job_id,
      run_at: ref.run_at,
      run_key: ref.run_key,
      status: 'unknown',
      output_preview: null,
      output_content: null,
      error: error instanceof Error ? error.message : String(error),
      output_path: ref.output_path
    }
  }
}

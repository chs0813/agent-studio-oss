import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('ExternalAutomationsHandler referenced log paths', () => {
  let hermesHome: string
  let previousHermesHome: string | undefined

  beforeEach(async () => {
    previousHermesHome = process.env.HERMES_HOME
    hermesHome = await mkdtemp(join(tmpdir(), 'relay-hermes-output-'))
    process.env.HERMES_HOME = hermesHome
    vi.resetModules()
  })

  afterEach(async () => {
    if (previousHermesHome === undefined) {
      delete process.env.HERMES_HOME
    } else {
      process.env.HERMES_HOME = previousHermesHome
    }
    await rm(hermesHome, { recursive: true, force: true })
    vi.resetModules()
  })

  it('hydrates referenced logs in valid dot-dot-prefixed Hermes subdirectories', async () => {
    const logPath = join(hermesHome, '..logs', 'x-monitor.log')
    await mkdir(dirname(logPath), { recursive: true })
    await writeFile(logPath, 'remote dot-dot-prefixed log line\n', 'utf-8')

    const { readHermesReferencedLogFile } = await import('./hermes-output-run-files')

    const result = await readHermesReferencedLogFile(`Latest log path: ${logPath}
Run summary: monitor automation completed successfully.`)

    expect(result?.content).toBe('remote dot-dot-prefixed log line\n')
  })

  it('keeps a completed response completed when its example contains an Error heading', async () => {
    const outputPath = join(hermesHome, '2026-10-12_09-00-00.md')
    await writeFile(
      outputPath,
      '# Cron Job: example\n\n## Response\nDone.\n\n```markdown\n## Error\nexample only\n```'
    )
    const { readHermesOutputFileRun } = await import('./hermes-output-run-files')
    const result = await readHermesOutputFileRun({
      kind: 'output',
      id: 'job:example',
      job_id: 'job',
      run_at: '2026-10-12T09:00:00',
      run_key: '20261012_090000',
      output_path: outputPath
    })
    expect(result).toMatchObject({ status: 'completed', output_preview: 'Done.', error: null })
  })
})

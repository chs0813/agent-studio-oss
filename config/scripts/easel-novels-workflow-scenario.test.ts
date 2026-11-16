import { afterEach, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { novelsScenario } from './easel-novels-workflow-scenario.mjs'
import { easelRecipeScenarioEvidenceSchema } from './easel-scenario-artifact-evidence'
import { getObservationTimeoutMs } from './n8n-easel-live-scenario-input'
import { poll } from './n8n-approval-test-runtime.mjs'

let workspace = ''
it('keeps bounded short scenarios and removes the novel task hard duration limit', () => {
  expect(getObservationTimeoutMs('charts')).toBe(600_000)
  expect(getObservationTimeoutMs(undefined)).toBe(600_000)
  expect(getObservationTimeoutMs('novels')).toBeNull()
})
it('continues observing a long task and propagates an explicit task failure', async () => {
  vi.useFakeTimers()
  try {
    let reads = 0
    const observed = expect(poll(() => ++reads === 2, null)).resolves.toBeUndefined()
    vi.setSystemTime(Date.now() + 3_600_000)
    await vi.advanceTimersByTimeAsync(250)
    await observed
    expect(reads).toBe(2)
    const bounded = expect(poll(() => false, 1)).rejects.toThrow(
      'n8n_approval_observation_deadline'
    )
    await vi.advanceTimersByTimeAsync(250)
    await bounded
    await expect(
      poll(() => {
        throw new Error('original_task_failed')
      }, null)
    ).rejects.toThrow('original_task_failed')
  } finally {
    vi.useRealTimers()
  }
})
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('runs original file commands and rejects changed completed chapters or mutated plans', () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-novel-protocol-'))
  novelsScenario.prepare(workspace)
  const rawHelper = readFileSync(
    resolve('config/scripts/easel-novels-workflow-scenario.mjs'),
    'utf8'
  )
    .split('const helper = String.raw`')[1]
    ?.split('`\nfunction originalSources')[0]
  expect(readFileSync(join(workspace, 'novel-case.py'), 'utf8')).toBe(rawHelper)
  const plan = JSON.parse(readFileSync(join(workspace, 'novel-plan.json'), 'utf8'))
  const book = join(workspace, plan.bookPath)
  // Explicit protocol fixture; this repeated text is not creative or literary acceptance.
  for (const file of ['outline/overview.md', 'outline/volumes.md', 'outline/chapters.md']) {
    writeFileSync(join(book, file), '明确标记的协议测试，林舟的灯塔故事。'.repeat(15))
  }
  for (const chapter of [1, 2, 3]) {
    const name = `${String(chapter).padStart(3, '0')}.md`
    writeFileSync(join(book, 'chapters', name), '灯塔的窗映着海面，林舟停下。'.repeat(150))
    for (const file of ['state/summary.md', 'state/character-state.md', 'state/plot-arcs.md']) {
      writeFileSync(join(book, file), `第${chapter}章，林舟，明确标记的协议状态。`.repeat(10))
    }
    const canon = join(book, 'bible/canon.md')
    writeFileSync(
      canon,
      readFileSync(canon, 'utf8') + `\n第${chapter}章，协议事件，林舟。`.repeat(10)
    )
    const recorded = spawnSync(
      process.env.ORCA_MEDIA_PYTHON || 'python3',
      ['-B', join(workspace, 'novel-case.py'), 'record', String(chapter)],
      { encoding: 'utf8' }
    )
    expect(recorded.status, recorded.stderr).toBe(0)
  }
  const finished = spawnSync(
    process.env.ORCA_MEDIA_PYTHON || 'python3',
    ['-B', join(workspace, 'novel-case.py'), 'finish'],
    { encoding: 'utf8' }
  )
  expect(finished.status, finished.stderr).toBe(0)
  const evidence = easelRecipeScenarioEvidenceSchema.parse(novelsScenario.verify(workspace))
  expect(evidence.artifacts.length).toBeGreaterThan(13)
  expect(novelsScenario.readPersisted(workspace)).toEqual({
    freshOriginalReads: 4,
    artifactsUnchanged: true,
    creativeGenerationReplayed: false
  })
  const first = join(book, 'chapters/001.md')
  const original = readFileSync(first, 'utf8')
  writeFileSync(first, `${original}changed after completion`)
  expect(() => novelsScenario.verify(workspace)).toThrow()
  writeFileSync(first, original)
  writeFileSync(join(workspace, 'novel-plan.json'), JSON.stringify({ ...plan, target: 1 }))
  expect(() => novelsScenario.verify(workspace)).toThrow()
})
it('retains the real failed word gate and refuses to register an unfinished chapter', () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-novel-under-'))
  novelsScenario.prepare(workspace)
  const plan = JSON.parse(readFileSync(join(workspace, 'novel-plan.json'), 'utf8'))
  writeFileSync(join(workspace, plan.bookPath, 'chapters/001.md'), '黎明。')
  const recorded = spawnSync(
    process.env.ORCA_MEDIA_PYTHON || 'python3',
    ['-B', join(workspace, 'novel-case.py'), 'record', '1'],
    { encoding: 'utf8' }
  )
  expect(recorded.status).not.toBe(0)
  const calls = readFileSync(join(workspace, 'novel-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(calls.some(({ arguments: args }) => args[0] === 'record')).toBe(false)
  expect(JSON.parse(calls.at(-1).stdout).pass).toBe(false)
  expect(existsSync(join(workspace, 'novel-checkpoints.json'))).toBe(false)
})

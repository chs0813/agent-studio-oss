import { afterEach, expect, it } from 'vitest'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { getObservationTimeoutMs } from './n8n-easel-live-scenario-input'
import { memesScenario } from './easel-memes-workflow-scenario.mjs'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('checks actual original outputs, native call records and cold reads without replaying generation', () => {
  workspace = mkdtempSync(join(tmpdir(), 'easel-memes-scenario-'))
  copyFileSync('tests/fixtures/easel/image-input.png', join(workspace, 'input.png'))
  memesScenario.prepare(workspace)
  const plan = JSON.parse(readFileSync(join(workspace, 'meme-plan.json'), 'utf8'))
  mkdirSync(join(workspace, 'outputs'), { recursive: true })
  const results = plan.requests.map((request: object) => {
    const result = spawnSync(
      process.env.ORCA_MEDIA_PYTHON ?? 'python3',
      [
        '-B',
        'resources/plugins/launch/agent-studio.easel/modules/image_bridge.py',
        '--workspace',
        workspace
      ],
      { input: JSON.stringify(request), encoding: 'utf8' }
    )
    expect(result.status, result.stderr).toBe(0)
    return JSON.parse(result.stdout)
  })
  writeFileSync(join(workspace, 'outputs/module-result.json'), JSON.stringify({ results }))
  const calls = results
    .map((result: { path: string }, index: number) =>
      JSON.stringify({
        operation: 'meme',
        kind: 'image',
        path: result.path,
        imageRequest: plan.requests[index],
        imageResult: result
      })
    )
    .join('\n')
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), calls)
  const measurements = results
    .map(
      (r: { path: string; width: number; height: number; byteLength: number }) =>
        `${r.path} ${r.width} ${r.height} ${r.byteLength}`
    )
    .join('\n')
  writeFileSync(
    join(workspace, 'outputs/meme-preparation.md'),
    `overlay / top-bar / bottom-bar；RGB；未对外发布\n${measurements}`
  )
  const evidence = memesScenario.verify(workspace)
  expect(evidence.artifacts).toHaveLength(5)
  expect(evidence.nativeMemeCalls).toBe(3)
  expect(memesScenario.readPersisted(workspace)).toEqual({
    freshHostReads: 3,
    artifactsUnchanged: true,
    generationReplayed: false
  })
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), '')
  expect(() => memesScenario.verify(workspace)).toThrow()
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), calls)
  const output = join(workspace, plan.requests[0].outputPath)
  const original = readFileSync(output)
  writeFileSync(output, 'not an image')
  expect(() => memesScenario.verify(workspace)).toThrow()
  writeFileSync(output, original)
  writeFileSync(join(workspace, 'input.png'), 'changed input')
  expect(() => memesScenario.verify(workspace)).toThrow()
})

it('does not kill natural meme work because a test observation period elapsed', () => {
  expect(getObservationTimeoutMs('memes')).toBeNull()
  expect(getObservationTimeoutMs('charts')).toBe(600_000)
})

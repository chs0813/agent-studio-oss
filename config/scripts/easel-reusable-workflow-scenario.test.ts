import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { reusableScenario } from './easel-reusable-workflow-scenario.mjs'

it('pins actual input bytes and refuses an edited source before output verification', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'easel-reusable-source-'))
  try {
    reusableScenario.prepare(workspace)
    const source = join(workspace, 'inputs/source.md')
    const before = z
      .object({ sha256: z.string() })
      .parse(JSON.parse(readFileSync(join(workspace, 'source-before.json'), 'utf8')))
    expect(before.sha256).toBe(createHash('sha256').update(readFileSync(source)).digest('hex'))
    writeFileSync(source, 'Changed source facts')
    expect(() => reusableScenario.verify(workspace)).toThrow('Expected values to be strictly equal')
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})

it('returns the original n8n producer evidence contract for actual shared template outputs', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'easel-reusable-contract-'))
  try {
    reusableScenario.prepare(workspace)
    const call = (request: Record<string, unknown>) => {
      const result = spawnSync(
        process.env.ORCA_MEDIA_PYTHON ?? 'python3',
        [
          resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
          '--workspace',
          workspace
        ],
        { input: JSON.stringify(request), encoding: 'utf8' }
      )
      expect(result.status).toBe(0)
      return z.object({ value: z.json() }).parse(JSON.parse(result.stdout)).value
    }
    const name = '社区摄影课口语模板'
    const stylePath = join(workspace, 'outputs/style.md')
    writeFileSync(
      stylePath,
      '口语风格测试材料：社区摄影课4次，每次90分钟，299元，可以借用三脚架，不承诺效果。\n'.repeat(3)
    )
    call({
      operation: 'templates.save',
      name,
      content: '{{brand}}：{{sessions}}次，{{minutes}}分钟，{{fee}}元，借用三脚架，不承诺效果。'
    })
    const useResults = ['outputs/reused.md', 'outputs/reused-second.md'].map((outputPath) =>
      call({
        operation: 'templates.use',
        name,
        outputPath,
        values: { brand: '社区摄影', sessions: 4, minutes: 90, fee: 299 }
      })
    )
    writeFileSync(
      join(workspace, 'outputs/module-result.json'),
      JSON.stringify({
        useResults,
        getResult: call({ operation: 'templates.get', name }),
        listResult: call({ operation: 'templates.list' })
      })
    )
    const verified = z
      .object({
        generatedSha256: z.string().regex(/^[a-f0-9]{64}$/),
        artifacts: z.array(z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) })),
        metadataPath: z.string()
      })
      .parse(reusableScenario.verify(workspace))
    expect(verified.generatedSha256).toBe(
      createHash('sha256').update(readFileSync(stylePath)).digest('hex')
    )
    expect(verified.artifacts).toHaveLength(3)
    expect(readFileSync(join(workspace, verified.metadataPath), 'utf8')).toContain('useResults')
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})

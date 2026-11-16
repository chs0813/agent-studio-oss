import { afterEach, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chartsScenario } from './easel-charts-workflow-scenario.mjs'
import { easelRecipeScenarioEvidenceSchema } from './easel-scenario-artifact-evidence'

let workspace = ''
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('checks original inputs, host calls and saved file hashes with explicit protocol fixtures', () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-chart-protocol-'))
  chartsScenario.prepare(workspace)
  const plan = JSON.parse(readFileSync(join(workspace, 'chart-plan.json'), 'utf8'))
  const image = readFileSync('tests/fixtures/easel/image-input.png')
  const metadata = Buffer.from('{"fixture":true}')
  mkdirSync(join(workspace, 'outputs'))
  // Protocol fixture only; the separate live scenario must obtain actual native service returns.
  const results = plan.requests.map(
    (request: { inputPath: string; outputPath: string }, index: number) => {
      const files = [
        { path: request.outputPath, mediaType: 'image/png', data: image },
        {
          path: request.outputPath.replace('.png', '.chart.json'),
          mediaType: 'application/json',
          data: metadata
        }
      ].map(({ data, ...file }) => {
        writeFileSync(join(workspace, file.path), data)
        return { ...file, byteLength: data.length, sha256: `sha256:${sha(data)}` }
      })
      return {
        module: 'easel.content',
        value: {
          kind: 'chart_export',
          chartType: JSON.parse(readFileSync(join(workspace, request.inputPath), 'utf8')).type,
          inputPath: request.inputPath,
          inputSha256: `sha256:${plan.inputs[index].sha256}`,
          sourceSkillSha256: `sha256:${plan.skillSha256}`,
          backend: 'antv-gpt-vis',
          requiresNetwork: true,
          width: 48,
          height: 24,
          files
        }
      }
    }
  )
  writeFileSync(join(workspace, 'outputs/module-result.json'), JSON.stringify({ results }))
  const calls = results
    .map(({ value }) => JSON.stringify({ operation: 'charts.render', chartResult: value }))
    .join('\n')
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), calls)
  const evidence = easelRecipeScenarioEvidenceSchema.parse(chartsScenario.verify(workspace))
  expect(evidence.artifacts).toHaveLength(9)
  expect(chartsScenario.readPersisted(workspace)).toEqual({
    freshHostReads: 4,
    artifactsUnchanged: true,
    chartGenerationReplayed: false
  })
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), '')
  expect(() => chartsScenario.verify(workspace)).toThrow()
  writeFileSync(join(workspace, 'easel-host-tools.jsonl'), calls)
  writeFileSync(join(workspace, plan.requests[0].inputPath), '{}')
  expect(() => chartsScenario.verify(workspace)).toThrow()
})

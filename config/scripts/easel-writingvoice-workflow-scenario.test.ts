import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  writingvoiceScenario,
  sampleMeasurements
} from './easel-writingvoice-workflow-scenario.mjs'
import { getObservationTimeoutMs } from './n8n-easel-live-scenario-input'
import { easelRecipeScenarioEvidenceSchema } from './easel-scenario-artifact-evidence'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('validates original resources, independent files and cold preparation without authoring', () => {
  workspace = mkdtempSync(join(tmpdir(), 'easel-writingvoice-scenario-'))
  writingvoiceScenario.prepare(workspace)
  // Synthetic validator fixtures, not evidence of actual model authoring.
  const about = ['身份与定位', '目标受众', '内容主题支柱', '行业观点', '人设承诺', '内容禁区']
    .map((h) => `## ${h}\n测试创作者提供的已知答案，保留身份与事实边界，不替代用户回答。`)
    .join('\n')
  const voiceSections = [
    '我听起来像谁',
    '语气基调',
    '句子节奏',
    '开头钩子',
    '我怎么开头',
    '我怎么收尾',
    '标志性表达',
    '内容禁区',
    '这个声音从不做的事'
  ]
    .map((h) => `## ${h}\n虚构示例作者小柚：小红书、抖音、公众号存在差异，不能混为统一风格。`)
    .join('\n')
  const measures = sampleMeasurements()
  expect(measures[2]).toMatchObject({ min: 4, max: 57, noSpaceChars: 243 })
  const statistics = measures
    .map(
      (m: { sample: number; mean: number; min: number; max: number }) =>
        `样本${m.sample}：均值${m.mean}，范围${m.min}至${m.max}`
    )
    .join('\n')
  const voice = `${voiceSections}\n${statistics}\n私密住址0/3。\n\`\`\`\n先别划走\n\`\`\`\n`
  writeFileSync(join(workspace, 'about-me.md'), about)
  writeFileSync(join(workspace, 'voice.md'), voice)
  mkdirSync(join(workspace, 'outputs'))
  writeFileSync(join(workspace, 'outputs/reuse-note.md'), '厨房洞洞板整理。'.repeat(12))
  const evidence = easelRecipeScenarioEvidenceSchema.parse(writingvoiceScenario.verify(workspace))
  expect(evidence.artifacts).toHaveLength(3)
  expect(evidence.artifacts.some((artifact) => artifact.path === evidence.metadataPath)).toBe(true)
  writeFileSync(join(workspace, 'voice.md'), voice.replace('范围4至57', '范围7至57'))
  expect(() => writingvoiceScenario.verify(workspace)).toThrow(
    'actual original sample measurements'
  )
  writeFileSync(join(workspace, 'voice.md'), voice)
  writeFileSync(join(workspace, 'writing-voice-measurements.json'), '[]')
  expect(() => writingvoiceScenario.verify(workspace)).toThrow()
  writeFileSync(join(workspace, 'writing-voice-measurements.json'), JSON.stringify(measures))
  expect(writingvoiceScenario.readPersisted(workspace)).toEqual({
    freshSharedPreparation: 1,
    artifactsUnchanged: true,
    authoringReplayed: false
  })
  writeFileSync(join(workspace, 'voice.md'), voice.replace('0/3', '从来不用'))
  expect(() => writingvoiceScenario.verify(workspace)).toThrow('sample scope')
  writeFileSync(join(workspace, 'voice.md'), voice)
  const task = join(workspace, 'writing-voice-task.json')
  writeFileSync(task, `${readFileSync(task, 'utf8')} `)
  expect(() => writingvoiceScenario.verify(workspace)).toThrow()
  expect(getObservationTimeoutMs('writingvoice')).toBeNull()
})

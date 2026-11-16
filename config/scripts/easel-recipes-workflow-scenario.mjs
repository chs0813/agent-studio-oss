/** Natural source preflight: original five skills, real Agent reports, no external publication. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { hash } from './easel-image-workflow-helpers.mjs'
import { operatingRecipeScenario } from './easel-operating-recipes-scenarios.mjs'

const original =
  '想把手机拍照这件事学明白，可以从构图和光线开始练习。社区摄影课共有4次，每次90分钟，报名费299元，提供借用三脚架。每次课都安排现场练习，课后可以继续用手机拍日常生活。请根据自己的时间和兴趣决定是否报名，不承诺学习效果。'
const steps = [
  'text-polisher',
  'skill-persona-check',
  'skill-quality-gate',
  'skill-risk-scanner',
  'skill-publish-checklist'
]
const files = ['draft.md', 'persona.md', 'quality.json', 'risk.md', 'checklist.json']

const preflightScenario = {
  name: 'recipes',
  async prepare(workspace) {
    mkdirSync(join(workspace, 'inputs'), { recursive: true })
    writeFileSync(join(workspace, 'inputs/draft.md'), original)
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    const call = async (request) => {
      const result = await runProcess({
        program: process.env.ORCA_MEDIA_PYTHON ?? 'python3',
        args: [bridge, '--workspace', workspace],
        cwd: workspace,
        input: JSON.stringify(request),
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
        timeoutMs: 30000,
        maxOutputBytes: 512 * 1024
      })
      assert.equal(result.code, 0, result.stderr)
      return JSON.parse(result.stdout)
    }
    await call({ operation: 'profiles.create', name: 'photography-example' })
    await call({
      operation: 'profiles.writeFile',
      name: 'photography-example',
      filename: 'style.md',
      content:
        '隔离摄影课练习画像。受众是手机摄影初学者；语气平实，信息清楚。保留费用和课时，不制造焦虑，不保证效果，不杜撰账号授权或平台事实。'
    })
    await call({ operation: 'profiles.select', name: 'photography-example' })
    const input =
      '小红书社区摄影课介绍。原稿在inputs/draft.md；保留4次、90分钟、299元、借用三脚架等事实。' +
      '没有真实账号授权，也没有外部原创度/实时平台规则证据，明确未核验。' +
      '这是隔离练习，禁止对外发布。按五个原技能输出真实成稿和报告：' +
      'outputs/preflight/draft.md、persona.md、quality.json（原质量关卡JSON）、risk.md（原风险报告）、' +
      'checklist.json（原发布清单JSON，账号条件缺失时必须not_ready）。' +
      '最后写outputs/preflight/module-result.json，包含recipeId="content-preflight"、externalPublished=false、' +
      'publishReady=false、steps（按原顺序，每项skill/status/artifactPath）和实际artifactPaths。' +
      'status使用completed/failed/blocked，表示该检查是否完成，不能把检查完成当作满足发布条件。' +
      '回复必须用Markdown链接返回以上全部真实文件的绝对路径；没有完成的步骤如实说明。'
    const prepared = await call({
      operation: 'workflows.prepare',
      id: 'content-preflight',
      input,
      profile: 'photography-example'
    })
    assert.equal(prepared.value.workspacePath, workspace)
    assert.deepEqual(
      prepared.value.steps.map((step) => step.skill),
      steps
    )
    writeFileSync(join(workspace, 'prepared-recipe.json'), JSON.stringify(prepared, null, 2))
  },
  prompt(workspace) {
    return JSON.parse(readFileSync(join(workspace, 'prepared-recipe.json'), 'utf8')).value.prompt
  },
  verify(workspace) {
    assert.equal(readFileSync(join(workspace, 'inputs/draft.md'), 'utf8'), original)
    const directory = join(workspace, 'outputs/preflight')
    const draft = readFileSync(join(directory, 'draft.md'), 'utf8')
    for (const fact of ['4', '90', '299', '三脚架']) {
      assert(draft.includes(fact), `Preserve provided fact ${fact}`)
    }
    assert(draft.trim().length > 70)
    assert.notEqual(draft.trim(), original)
    const quality = JSON.parse(readFileSync(join(directory, 'quality.json'), 'utf8'))
    assert(['low', 'medium', 'high'].includes(quality.compliance?.risk_level))
    assert(Array.isArray(quality.quality?.dimensions) && quality.quality.dimensions.length >= 3)
    const checklist = JSON.parse(readFileSync(join(directory, 'checklist.json'), 'utf8'))
    assert.equal(
      checklist.status,
      'not_ready',
      'Missing actual account/platform authorization is not release-ready'
    )
    assert(
      Array.isArray(checklist.checklist) &&
        checklist.checklist.some((item) => item.status !== 'pass')
    )
    assert(
      /未核验|未验证|无法验证|无法核验|未知|缺少|未提供/.test(
        readFileSync(join(directory, 'risk.md'), 'utf8')
      )
    )
    assert(readFileSync(join(directory, 'persona.md'), 'utf8').trim().length > 40)
    const receipt = JSON.parse(readFileSync(join(directory, 'module-result.json'), 'utf8'))
    assert.equal(receipt.recipeId, 'content-preflight')
    assert.equal(receipt.externalPublished, false)
    assert.equal(receipt.publishReady, false)
    assert.deepEqual(
      receipt.steps.map((step) => step.skill),
      steps
    )
    assert(receipt.steps.every((step) => step.status === 'completed'))
    for (const filename of files) {
      const path = join(directory, filename)
      assert(receipt.artifactPaths.includes(path), `Return actual artifact path: ${filename}`)
      assert(readFileSync(path).length > 20)
    }
    return {
      generatedSha256: hash(readFileSync(join(directory, 'draft.md'))),
      recipe: receipt.recipeId,
      metadataPath: 'outputs/preflight/module-result.json',
      originalInputSha256: hash(Buffer.from(original)),
      steps: receipt.steps,
      externalPublished: false,
      publishReady: false,
      artifacts: files.map((filename) => ({
        filename,
        path: `outputs/preflight/${filename}`,
        sha256: hash(readFileSync(join(directory, filename)))
      }))
    }
  }
}

export const recipesScenario =
  !process.env.ORCA_N8N_EASEL_RECIPE || process.env.ORCA_N8N_EASEL_RECIPE === 'content-preflight'
    ? preflightScenario
    : operatingRecipeScenario(process.env.ORCA_N8N_EASEL_RECIPE)

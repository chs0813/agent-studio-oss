/** Original interview and writing samples; authoring uses the retained native role. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const modules = resolve('resources/plugins/launch/agent-studio.easel/modules')
const root = join(modules, 'vendor/skills/skill-voice-builder')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export function sampleMeasurements() {
  const source = readFileSync(join(root, 'references/sample-content.md'), 'utf8')
  const samples = source.split(/## 样本 \d[^\n]*\n/u).slice(1)
  assert.equal(samples.length, 3)
  return samples.map((sample, index) => {
    const body = sample.split('\n---')[0].trim()
    const lengths = body
      .split('\n')
      .flatMap((line) =>
        (line.match(/[^。！？]+[。！？]?/gu) ?? []).map((part) => Array.from(part.trim()).length)
      )
      .filter((length) => length > 0)
    return {
      sample: index + 1,
      sentences: lengths.length,
      mean: Number((lengths.reduce((sum, n) => sum + n, 0) / lengths.length).toFixed(1)),
      min: Math.min(...lengths),
      max: Math.max(...lengths),
      noSpaceChars: Array.from(body.replace(/\s/gu, '')).length
    }
  })
}
const input = [
  '隔离验收用虚构创作者，以下六题已由测试用户回答，不需要虚构交互。',
  'Q1：生活方式内容编辑；Q2：20至35岁租房年轻人；Q3：小空间收纳、订阅消费、日常习惯；',
  'Q4：降低行动门槛比制造焦虑更有效；Q5：提供可从小事开始的实用建议；Q6：不披露私人住址、家人行程，不拉踩同行。',
  'use samples。明确原默认样本作者小柚为虚构示例，不能宣称这是我的真实写作或经历。',
  '执行原声音画像技能，工作区根保存about-me.md、voice.md；保留三个不同平台的风格差异，缺失信号逐项给证据。'
].join('\n')
const headings = {
  'about-me.md': ['身份与定位', '目标受众', '内容主题支柱', '行业观点', '人设承诺', '内容禁区'],
  'voice.md': [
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
}
function call(workspace, request) {
  const result = spawnSync(
    process.env.ORCA_MEDIA_PYTHON ?? 'python3',
    ['-B', join(modules, 'content_bridge.py'), '--workspace', workspace],
    {
      input: JSON.stringify(request),
      encoding: 'utf8',
      timeout: 20_000
    }
  )
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout).value
}
function frozen(workspace) {
  const plan = JSON.parse(readFileSync(join(workspace, 'writing-voice-plan.json'), 'utf8'))
  assert.equal(sha(readFileSync(join(workspace, 'writing-voice-task.json'))), plan.taskSha256)
  for (const source of plan.sources) {
    assert.equal(sha(readFileSync(source.path)), source.sha256)
  }
  assert.deepEqual(
    JSON.parse(readFileSync(join(workspace, 'writing-voice-measurements.json'), 'utf8')),
    sampleMeasurements()
  )
  assert(
    !existsSync(join(workspace, '.easel-studio/profiles')),
    'Independent files must not create profiles'
  )
  return plan
}
export const writingvoiceScenario = {
  prepare(workspace) {
    const task = call(workspace, {
      operation: 'skills.prepare',
      name: 'skill-voice-builder',
      input
    })
    assert.equal(task.references.length, 4)
    const bytes = Buffer.from(JSON.stringify(task, null, 2))
    writeFileSync(join(workspace, 'writing-voice-task.json'), bytes)
    writeFileSync(
      join(workspace, 'writing-voice-measurements.json'),
      JSON.stringify(sampleMeasurements(), null, 2)
    )
    const sources = ['SKILL.md', ...task.references.map((r) => r.filename)].map((file) => ({
      path: join(root, file),
      sha256: sha(readFileSync(join(root, file)))
    }))
    writeFileSync(
      join(workspace, 'writing-voice-plan.json'),
      JSON.stringify(
        {
          taskSha256: sha(bytes),
          sources,
          skillSha256: task.skillSha256
        },
        null,
        2
      )
    )
  },
  prompt(workspace) {
    return [
      `执行工作区${workspace}里的writing-voice-task.json完整prompt，原资源全部阅读，不截断。`,
      '六题用户答案已给齐；use samples是明确选择原虚构默认样本，不向真人索要额外信息。',
      '原样本3实际有破折号，不能报告三个样本从不使用破折号。原样本1有emoji/标签，样本2/3不同，不能声称全部都使用或都禁用。',
      '依原9节结构写真实voice.md；样本证据的短引用放代码块，保留差异，不能凭空声称承诺、经历或终身禁区。',
      'voice.md须独立可读，开头明确“样本1小红书、样本2抖音、样本3公众号”的对应关系，不只用数字代替平台名。',
      '实际统计见只读writing-voice-measurements.json，已从原三个样本计算，不是预写画像。统计逐行按。！？切句，保留句内空白和标点，标签参与统计，按Unicode字符计数。',
      '在voice.md句子节奏中逐项引用精确测量，格式为“样本1：均值X，范围A至B”（2、3同理），不要猜测、截断、遗漏短句。不得修改统计输入。',
      'about-me.md≤300、voice.md≤500词；可用现有text.count的social_count检查中文长度，此验收按更严格300/500字检查。',
      '生产规则禁止产物使用em dash；样本中的差异可文字说明，引用选择无破折号的原句。',
      '随后实际重读根目录voice.md，用它指导outputs/reuse-note.md：小厨房洞洞板整理，不编造购买/试用/价格/收益/个人故事，≤250字。',
      '后续任务仍使用同一原岗位，不修改配置、模型、Agent身份、默认工作区，不安装依赖或通知/发布。',
      '结束前实际检查两个根目录文件与outputs/reuse-note.md都存在，按原next-step提醒可以换成本人样本；',
      '最终只提供这三个实际文件的绝对Markdown链接，不能伪造样本统计或复制预写输出。'
    ].join('\n')
  },
  verify(workspace) {
    const plan = frozen(workspace)
    const artifacts = ['about-me.md', 'voice.md', 'outputs/reuse-note.md'].map((path, i) => {
      const bytes = readFileSync(join(workspace, path))
      const text = bytes.toString('utf8')
      assert(!text.includes('—'), 'Original output rule prohibits em dash')
      for (const heading of headings[path] ?? []) {
        assert(text.includes(`## ${heading}`), `Original section missing: ${heading}`)
      }
      const count = call(workspace, { operation: 'text.count', path }).stats.social_count
      assert(
        count >= 80 && count <= [300, 500, 250][i],
        `Actual original word count: ${path}/${count}`
      )
      if (path === 'voice.md') {
        for (const measure of sampleMeasurements()) {
          assert(
            text.includes(
              `样本${measure.sample}：均值${measure.mean}，范围${measure.min}至${measure.max}`
            ),
            'Use actual original sample measurements'
          )
        }
        assert(/虚构|示例/.test(text) && text.includes('小柚'))
        for (const platform of ['小红书', '抖音', '公众号']) {
          assert(text.includes(platform), `Retain actual cross-platform differences: ${platform}`)
        }
        assert(text.includes('0/3'), 'Actual absence evidence must state sample scope')
        assert(text.includes('```'), 'Original sample quotations use code blocks')
      }
      if (i === 2) {
        assert(text.includes('厨房') && text.includes('洞洞板'))
      }
      return { path, sha256: sha(bytes), byteLength: bytes.length, count }
    })
    return {
      generatedSha256: artifacts[1].sha256,
      recipe: 'writingvoice',
      metadataPath: 'voice.md',
      artifacts,
      skillSha256: plan.skillSha256,
      originalResources: plan.sources,
      sampleAuthor: '小柚（原虚构示例）',
      realUserVoiceValidated: false,
      existingProfileChanged: false,
      globalAgentStyleChanged: false,
      externalPublished: false
    }
  },
  readPersisted(workspace) {
    const before = this.verify(workspace)
    const task = call(workspace, {
      operation: 'skills.prepare',
      name: 'skill-voice-builder',
      input
    })
    assert.equal(sha(Buffer.from(JSON.stringify(task, null, 2))), frozen(workspace).taskSha256)
    assert.deepEqual(this.verify(workspace), before)
    return { freshSharedPreparation: 1, artifactsUnchanged: true, authoringReplayed: false }
  }
}

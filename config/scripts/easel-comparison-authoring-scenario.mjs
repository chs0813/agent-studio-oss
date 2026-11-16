import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash } from './easel-image-workflow-helpers.mjs'

export const authoringData = {
  disclosure: '用户提供的虚构训练参数，不是实际商品资料。',
  items: ['轻行 A', '轻行 B', '远行 C', '远行 D'],
  dimensions: [
    { name: '售价', values: ['299 元', '349 元', '399 元', '449 元'] },
    { name: '重量', values: ['180 克', '200 克', '220 克', '240 克'] },
    { name: '续航', values: ['12 小时', '14 小时', '16 小时', '18 小时'] },
    { name: '接口', values: ['USB-C', 'USB-C', 'USB-C', 'USB-C'] },
    { name: '容量', values: ['32 GB', '32 GB', '64 GB', '64 GB'] },
    { name: '颜色', values: ['暖白', '沙灰', '墨黑', '深蓝'] },
    { name: '保修', values: ['1 年', '1 年', '2 年', '2 年'] }
  ]
}
const input = `用以下完整提供数据制作一张四对象参数对比卡，采用table布局、winner=false。使用当前创作者画像的品牌、风格和主力平台，不使用既有出图fixture，不联网调研，不虚构数据来源。\n${JSON.stringify(authoringData)}`
const profile = {
  name: '四对象选物验收',
  files: {
    'identity.md': '# 账号身份\n账号名：轻行选物实验室\n这是隔离验收用虚构品牌。',
    'style.md':
      '# 视觉风格\n瑞士极简 Swiss Minimal。底#fafaf8，字#0a0a0a，次要#737373，发丝线#d8d8d4，唯一点缀#002FA7（少量出现）。Noto Sans CJK SC；大标题100–300，正文400。左对齐，12栏网格；零圆角、零阴影、无渐变。只用本机字体和离线HTML/CSS。',
    'platforms.md': '# 平台\n主力平台：微博 weibo（1080×1080）。本批只保存本地作品，不发布。'
  }
}
const inputs = new Map()
export const comparisonAuthoringScenario = {
  name: 'comparison-authoring',
  timeoutMs: 600_000,
  skillEntryOptions: {
    name: 'comparison-card',
    input,
    reference: 'easel_cards',
    profile,
    savePreparedTask: true
  },
  prepare(workspace) {
    writeFileSync(join(workspace, 'comparison-source.json'), JSON.stringify(authoringData, null, 2))
    inputs.set(workspace, hash(readFileSync(join(workspace, 'comparison-source.json'))))
  },
  prompt() {
    return [
      '读取工作区prepared-skill-task.md，执行其中由真实车间skills.prepare产生的完整原技能任务；它包含所选创作者画像和用户数据。',
      'comparison-source.json是完整提供的虚构数据。没有预制HTML；你必须依据原模板/设计资料自主编写一个新的完整HTML，存入outputs/四对象对比/comparison.html。保留四个对象和七个维度的所有值，使用真正的可见table，底部写出虚构数据来源和画像账号名，不留下模板中的旧商品数据或风格CSS。',
      '尺寸与配色从当前画像读取；使用原瑞士风格的12栏基础网格、轻标题、零圆角/阴影/渐变、小面积唯一强调色。只使用本机字体/离线CSS。不要添加预制fixture、写新的渲染器、安装依赖或改输入/画像/任务文件。',
      '通过现有easel_cards渲染，新输出目录可用outputs/四对象对比/rendered。若原审计拒绝，保留每次完整工具envelope到module-result.json的exports数组，修正HTML布局后重试；成功后不得改动源HTML。不得绕过审计或用Python/Shell直接出图。',
      '在module-result.json保留所有实际内容工具结果。回复引用最终HTML、PNG、audit.json、module-result.json和comparison-source.json的真实路径，注明是否调整过；不要声称其它风格、平台或联网调研已验收。'
    ].join('\n')
  },
  verify(workspace) {
    assert.equal(
      hash(readFileSync(join(workspace, 'comparison-source.json'))),
      inputs.get(workspace)
    )
    const prepared = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(prepared.includes(input))
    for (const [name, content] of Object.entries(profile.files)) {
      assert(prepared.includes(content))
      assert.equal(
        readFileSync(join(workspace, '.easel-studio/profiles', profile.name, name), 'utf8'),
        content
      )
    }
    const exports = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8')).exports
    assert(exports.length >= 1)
    const artifacts = []
    for (const result of exports) {
      assert.equal(result.module, 'easel.content')
      for (const name of [
        'shared/scripts/render_card.py',
        'skills/card-design/scripts/card_audit.py'
      ]) {
        assert.equal(
          result.sourceHashes[name],
          hash(
            readFileSync(
              resolve(`resources/plugins/launch/agent-studio.easel/modules/vendor/${name}`)
            )
          )
        )
      }
      assert.equal(result.value.kind, 'cards')
      assert.equal(result.value.variant, 'comparison')
      assert.equal(result.value.size, 'weibo')
    }
    const final = exports.at(-1).value
    assert.equal(final.status, 'passed')
    assert.equal(final.style, 'swiss')
    assert.equal(final.inputPath, 'outputs/四对象对比/comparison.html')
    assert.equal(
      final.inputSha256,
      `sha256:${hash(readFileSync(join(workspace, final.inputPath)))}`
    )
    assert.equal(final.audits.length, 1)
    assert.equal(final.audits[0].pass, true)
    for (const file of final.artifacts) {
      const body = readFileSync(join(workspace, file.path))
      assert.equal(file.sha256, `sha256:${hash(body)}`)
      assert.equal(file.bytes, body.length)
      artifacts.push({ path: file.path, sha256: hash(body), mediaType: file.mediaType })
    }
    assert.equal(artifacts.length, 2)
    for (const [path, mediaType] of [
      [final.inputPath, 'text/html'],
      ['module-result.json', 'application/json'],
      ['comparison-source.json', 'application/json']
    ]) {
      artifacts.push({ path, sha256: hash(readFileSync(join(workspace, path))), mediaType })
    }
    const audit = readFileSync(join(dirname(workspace), 'user-data/plugins-data/audit.log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (entry) =>
          entry.actor === 'plugin:agent-studio.easel' &&
          entry.method === 'content.write' &&
          entry.summary === 'operation=cards.run' &&
          entry.outcome === 'ok'
      )
    assert.equal(audit.length, exports.length)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: exports.length,
      hostCardCalls: audit,
      authoredHtml: final.inputPath,
      sourceDataSha256: inputs.get(workspace),
      preparedTaskSha256: hash(Buffer.from(prepared)),
      creatorProfile: profile.name
    }
  }
}

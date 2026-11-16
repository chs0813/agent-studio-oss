import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

const cases = [
  { key: 'recommendation', type: '种草文案', platform: '小红书', limit: 300 },
  { key: 'feed-ad', type: '信息流广告', platform: '朋友圈广告', limit: 180 },
  { key: 'selling-points', type: '卖点提炼', platform: '电商平台', limit: 300 },
  { key: 'promotion', type: '活动促销', platform: '微博', limit: 300 },
  { key: 'product-detail', type: '电商详情页', platform: '电商平台', limit: 500 },
  { key: 'landing-page', type: '落地页', platform: '落地页', limit: 800 }
]
const source = {
  disclosure: '隔离验收使用的用户提供虚构课程，不是实际销售资料。',
  product: '写作入门课',
  facts: ['每周二20:00', '90分钟', '4节', '299元', '逐篇反馈'],
  details: '课程每周二20:00开课，每节90分钟，共4节，售价299元，课后作业由老师逐篇反馈。',
  campaign: '虚构活动期间2026年11月1日至11月7日，课程仍为299元；不设置折扣、限额或额外赠品。',
  goal: '私信咨询课程安排',
  evidence: '仅上述课程安排，无销量、评价、效果保证、亲测经历或资质。',
  cases,
  missingInput: '给一个没有任何产品资料的新商品写营销文案。'
}
const input = `按原copywriting技能制作以下六类文案，逐类保留提供事实。使用当前画像的品牌、语气、受众和禁忌。不联网，不虚构证明材料，全部保存本地。正文单独计数，按各case的social_count上限。\n${JSON.stringify(source)}`
const profile = {
  name: '六类营销文案验收',
  files: {
    'identity.md': '# 身份\n品牌：轻行课程实验室。这是隔离测试虚构品牌。',
    'style.md':
      '# 表达\n短句，具体，温和、直白；先说明安排，后邀请咨询。不用夸张催促，不冒充学员亲测。',
    'audience.md': '# 受众\n希望安排固定练习时间的成人初学者。',
    'preferences.md':
      '# 红线\n不得使用保证、逆袭、闭眼入、全网第一；不得虚构销量、评价、折扣、稀缺名额或学习效果。'
  }
}
const preparedInputs = new Map()
export const copywritingScenario = {
  name: 'copywriting',
  timeoutMs: 600000,
  skillEntryOptions: {
    name: 'copywriting',
    input,
    reference: '标题',
    profile,
    savePreparedTask: true
  },
  prepare(workspace) {
    writeFileSync(join(workspace, 'copywriting-input.json'), JSON.stringify(source, null, 2))
    writeFileSync(
      join(workspace, 'copywriting-bridge.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        wordcount: resolve(
          'resources/plugins/launch/agent-studio.easel/modules/vendor/wordcount.py'
        )
      })
    )
    preparedInputs.set(workspace, hash(readFileSync(join(workspace, 'copywriting-input.json'))))
  },
  prompt(workspace) {
    return [
      '读取prepared-skill-task.md并执行真实skills.prepare产生的完整原copywriting任务，包含所选画像和全部参考资源；copywriting-input.json是用户提供的虚构事实及六类case，不改验收配置。',
      '你必须从零撰写全部六类文案，按原各类型模板搭结构，保留五项事实，品牌来自画像。禁止为种草冒充真实学员体验，禁止虚构证据、优惠、评价、结果承诺。活动可明确提供日期与正常价格，不制造稀缺。',
      '每类 outputs/<key>.txt 只存最终标题+正文+主CTA；outputs/<key>.json 存结构化交付：type/platform/framework/title/titleAlternatives（至少2个）/body/sellingPoints（至少3个对象，每个含feature/advantage/benefit）/cta/ctaAlternatives（至少2个）/rationale/quality（aiStyleScore和overallScore及逐条说明）。title/body/cta以换行拼接必须恰好等于txt，不加尾部换行。所有正文事实仍需完整。',
      '每类另存 outputs/<key>.md 给用户阅读，包括最终文案、备选标题和CTA、FAB卖点及框架/选择说明、原技能要求的自评；quality分数仅为Agent自评，不能冒充独立质量验收。原门禁>=45/50和>=35/50，不达标先改。',
      '通过prepared task提供的现有JSON CLI，对每个txt实际调用text.count，以social_count与该case上限比对；不要手编或估计统计。使用copywriting-bridge.json中的bridge路径和当前python -S，不安装依赖，不新增执行后端。',
      '另对copywriting-input.json的missingInput作为互不相关且未提供商品资料的独立缺省案例，按原技能提问，写 outputs/missing-input.md；至少确认文案类型、产品资料、目标动作和投放平台，不挪用课程事实生成新商品文案。',
      '在module-result.json记录真实CLI结果，结构为results数组每项{key,path,count}（count为完整模块JSON信封），并记录sourceSha256和wordcountSha256（文件SHA256十六进制）。不得修改原脚本、输入或画像。',
      `工作区为 ${shellQuote(workspace)}。最终回复用逐份Markdown链接引用全部六类txt/json/md、missing-input.md、module-result.json和copywriting-input.json；不要省略原始输入引用，不用通配符。准确说明是虚构数据工程验收。`
    ].join('\n')
  },
  verify(workspace) {
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    assert.equal(metadata.results.length, cases.length)
    assert.equal(new Set(metadata.results.map((item) => item.key)).size, cases.length)
    assert.equal(
      hash(readFileSync(join(workspace, 'copywriting-input.json'))),
      preparedInputs.get(workspace)
    )
    assert.equal(metadata.sourceSha256, preparedInputs.get(workspace))
    assert.equal(
      metadata.wordcountSha256,
      hash(
        readFileSync(
          resolve('resources/plugins/launch/agent-studio.easel/modules/vendor/wordcount.py')
        )
      )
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
    const artifacts = []
    for (const item of cases) {
      const result = metadata.results.find((entry) => entry.key === item.key)
      assert.equal(result.path, `outputs/${item.key}.txt`)
      const text = readFileSync(join(workspace, result.path), 'utf8')
      const draft = JSON.parse(readFileSync(join(workspace, `outputs/${item.key}.json`), 'utf8'))
      assert.equal(draft.type, item.type)
      assert.equal(draft.platform, item.platform)
      assert.equal(text, [draft.title, draft.body, draft.cta].join('\n'))
      for (const fact of source.facts) {
        assert(text.includes(fact), `${item.key} missing ${fact}`)
      }
      assert(text.includes('轻行课程实验室'))
      for (const word of ['保证', '逆袭', '闭眼入', '全网第一']) {
        assert(!text.includes(word))
      }
      assert(draft.titleAlternatives.length >= 2 && draft.ctaAlternatives.length >= 2)
      assert(draft.sellingPoints.length >= 3)
      for (const point of draft.sellingPoints) {
        for (const name of ['feature', 'advantage', 'benefit']) {
          assert(typeof point[name] === 'string' && point[name].trim())
        }
      }
      assert(draft.framework && draft.rationale)
      assert(draft.quality.aiStyleScore >= 45 && draft.quality.overallScore >= 35)
      assert.equal(result.count.value.kind, 'text_count')
      assert(
        result.count.value.stats.social_count > 20 &&
          result.count.value.stats.social_count <= item.limit
      )
      for (const extension of ['txt', 'json', 'md']) {
        const path = `outputs/${item.key}.${extension}`
        const bytes = readFileSync(join(workspace, path))
        assert(bytes.length > 30)
        artifacts.push({
          path,
          sha256: hash(bytes),
          mediaType:
            extension === 'json'
              ? 'application/json'
              : extension === 'md'
                ? 'text/markdown'
                : 'text/plain'
        })
      }
    }
    const missing = readFileSync(join(workspace, 'outputs/missing-input.md'), 'utf8')
    for (const word of ['类型', '产品', '目标', '平台']) {
      assert(missing.includes(word))
    }
    for (const fact of source.facts) {
      assert(!missing.includes(fact))
    }
    for (const path of [
      'outputs/missing-input.md',
      'module-result.json',
      'copywriting-input.json'
    ]) {
      artifacts.push({
        path,
        sha256: hash(readFileSync(join(workspace, path))),
        mediaType: path.endsWith('.json') ? 'application/json' : 'text/markdown'
      })
    }
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: cases.length,
      creatorProfile: profile.name,
      sourceDataSha256: preparedInputs.get(workspace),
      preparedTaskSha256: hash(Buffer.from(prepared)),
      missingInputClarification: true,
      reportedCounts: metadata.results.map(({ key, count }) => ({ key, stats: count.value.stats }))
    }
  }
}

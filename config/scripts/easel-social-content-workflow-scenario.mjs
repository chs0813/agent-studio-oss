import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash } from './easel-image-workflow-helpers.mjs'
import {
  socialCases,
  socialProfile,
  socialSource,
  socialTaskInput
} from './easel-social-content-workflow-data.mjs'

const sources = new Map()
export const socialContentScenario = {
  name: 'social-content',
  timeoutMs: 1_800_000,
  skillEntryOptions: {
    name: 'social-content',
    input: socialTaskInput,
    reference: '字数',
    profile: socialProfile,
    savePreparedTask: true
  },
  prepare(workspace) {
    writeFileSync(join(workspace, 'social-source.json'), JSON.stringify(socialSource, null, 2))
    writeFileSync(
      join(workspace, 'social-bridge.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        wordcount: resolve(
          'resources/plugins/launch/agent-studio.easel/modules/vendor/wordcount.py'
        )
      })
    )
    sources.set(workspace, hash(readFileSync(join(workspace, 'social-source.json'))))
  },
  prompt() {
    return [
      '读取prepared-skill-task.md并执行真实车间skills.prepare的完整social-content原任务。social-source.json是全部提供素材和八平台规范。本工作区没有预制帖子；你必须自主完成原技能全部交付，八平台各主稿+2个变体，共24份帖子，不只交提纲。原素材是虚构练习示例，不得冒充真实调查、学员亲测或效果证明。不要修改输入、画像、仓库原脚本或验收器。',
      '每个平台保存 outputs/<key>.json 和 outputs/<key>.md。JSON结构：platform为原名称，strategy含postingTime="20:30"、timezone="Asia/Shanghai"、basis、followUp；posts数组恰好3项，每项含title/hook/body/cta/tags/caption/visual/quality。quality含aiStyleScore>=45、overallScore>=35及notes，分数明确为Agent自评，不能当独立质量证据。每平台MD给用户读，包含全部3份成稿原文、标题、真实计数、互动策略和所有视觉方向；标题和完整caption须原样出现。MD头部标明“虚构资料，未发布”。',
      '钩子是body首行，body必须以hook开头。一般caption由body、cta、空格拼接tags三项用双换行连接；B站/知乎tags是平台关联标签/话题建议而非正文井号，caption只拼body和cta。公众号没有话题标签，tags=[]。微博每个标签#话题#；小红书/抖音/X/LinkedIn用#话题。每个平台3份稿子的标签组合须各不相同，不能只换标签顺序。未知实时热门状态，使用画像提供的相关普通话题，不假称热点。',
      '原字数/标题/话题/尺寸约束按social-source.json.platforms与完整原参考：小红书caption300–800，标题<=20，图文大纲5–9张1080×1440，第一card.role=cover、末张role=cta，各card含text；微博caption<=140；公众号caption1000–3000标题<=64，知乎caption800–3000；B站标题<=40；抖音caption<=55且tags3–5。不要复制整篇输入或机械重复段落来凑长文，3份长文要换角度和组织。',
      'visual始终含description，指定尺寸的平台size=[宽,高]。抖音visual.timeline含start/end/spokenText/screenText；从0连续到15–60秒，首钩子<=3秒，每镜头<=5秒，全部有字幕文字。B站visual含introSeconds<=15、intro、至少3个chapters（含spokenText）、forwardHook、ending、nextEpisode，结束有三连引导。这里只交脚本/视觉方案，不声称实际渲染视频。',
      'X兜底用英文thread：post.segments数组至少5条，每条真实字符<=280，caption就是segments用双换行拼接，末条含cta和tags，body可与caption相同。LinkedIn用英文caption真实字符<=3000，visual.pages至少5页，number从1连续，每页title和text合计英文词数<=40，size1080×1080；这里只交carousel文案方向，不生成PDF或声称已发布。',
      '各成稿caption和真实视觉脚本文字合在一起，保留提供的40分钟、150字及选题/起草/检查/重写含义。英文版明确40 minutes、150 Chinese characters，不错译成150 words，并用glossary的topic/draft/check/rewrite四步名字。品牌、常用话题和20:30试投时段来自所选画像，报告明确品牌；不得把试投时段当平台最佳时间。',
      '写 cross-platform-plan.json 和 cross-platform-plan.md：days为7–14，entries覆盖全部八平台，每项有platformKey、time="20:30"和followUp，说明分散发布与联动顺序，仍为本地方案。所有互动策略依据画像和提供素材，不能伪造已有发布回执。',
      '对24份caption和title逐一真实调用现有JSON CLI text.count，不手编统计。social-bridge.json给出bridge/wordcount路径，用当前Python -S执行bridge --workspace当前工作区，stdin={"operation":"text.count","text":实际文本}。每次保留完整JSON信封；X另逐条segments计数，LinkedIn另按页title+换行+text计数；抖音按timeline.spokenText用换行拼接计scriptCount，B站按intro+换行+章节spokenText+换行+ending计scriptCount。',
      'module-result.json含sourceSha256/wordcountSha256（实际文件SHA256十六进制）及results数组24项；每项{platformKey,index:0/1/2,count:caption完整CLI信封,titleCount:标题完整CLI信封,extraCounts:按序X各段或LinkedIn各页信封,scriptCount:抖音/B站实际脚本信封}。其他平台extraCounts=[]即可。检查全部上限/下限、话题轮换和原风格门；失败先真实改写再重算，不能跳过或伪造。',
      '最后用逐文件Markdown链接引用八平台的json/md共16份、cross-platform-plan.json/md、module-result.json和social-source.json，共20份真实文件。准确说明是受控素材创作，原平台参考未宣称当前官方规则认证，原自评分不是自然业务或收益证据。'
    ].join('\n')
  },
  verify(workspace) {
    assert.equal(hash(readFileSync(join(workspace, 'social-source.json'))), sources.get(workspace))
    const prepared = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(prepared.includes(socialTaskInput))
    for (const [name, content] of Object.entries(socialProfile.files)) {
      assert(prepared.includes(content))
      assert.equal(
        readFileSync(join(workspace, '.easel-studio/profiles', socialProfile.name, name), 'utf8'),
        content
      )
    }
    const proofPath = join(workspace, 'independent-verification.json')
    execFileSync(
      process.env.ORCA_MEDIA_PYTHON || 'python3',
      [
        resolve('tests/tools/verify-easel-social-content-outputs.py'),
        '--workspace',
        workspace,
        '--output',
        proofPath
      ],
      { encoding: 'utf8' }
    )
    const proof = JSON.parse(readFileSync(proofPath, 'utf8'))
    assert.equal(proof.status, 'passed')
    const paths = socialCases.flatMap((item) => [
      `outputs/${item.key}.json`,
      `outputs/${item.key}.md`
    ])
    paths.push(
      'cross-platform-plan.json',
      'cross-platform-plan.md',
      'module-result.json',
      'social-source.json'
    )
    const artifacts = paths.map((path) => ({
      path,
      sha256: hash(readFileSync(join(workspace, path))),
      mediaType: path.endsWith('.json') ? 'application/json' : 'text/markdown'
    }))
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: proof.posts,
      platformCount: proof.platforms,
      creatorProfile: socialProfile.name,
      sourceDataSha256: sources.get(workspace),
      preparedTaskSha256: hash(Buffer.from(prepared)),
      reportedCounts: proof.results,
      independentOriginalCountsMatch: true
    }
  }
}

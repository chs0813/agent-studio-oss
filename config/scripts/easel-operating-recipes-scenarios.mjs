/** Natural Agent fixtures; all source datasets are explicitly isolated, never platform evidence. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { hash } from './easel-image-workflow-helpers.mjs'

const source =
  '社区手机摄影课共4次，每次90分钟，费用299元，提供借用三脚架。练习先观察光线，再用九宫格构图，拍完比较背景是否杂乱。不承诺学习效果，也不保证作品流量。'
const posts = [
  {
    title: 'A',
    likes: 10,
    comments: 1,
    views: 100,
    shares: 0,
    saves: 2,
    collects: 2,
    pillar: '教程',
    type: '图文'
  },
  {
    title: 'B',
    likes: 5,
    comments: 10,
    views: 200,
    shares: 1,
    saves: 3,
    collects: 3,
    pillar: '问答',
    type: '视频'
  }
]
const definitions = {
  'operating-plan': {
    skills: ['skill-campaign-planner', 'skill-content-calendar'],
    files: ['campaign.md', 'calendar.md', 'calendar.json'],
    input:
      '隔离练习：社区手机摄影课程活动，目标为课程咨询，2026-11-16开始。预算0元，无达人资源，不设优惠或抽奖。' +
      '课程事实在inputs/source.md。规划2026年11月前4周，小红书每周2条、抖音每周1条，共12条（包括已有排期）。' +
      '内容支柱为摄影教程8条、现场练习3条、课程介绍1条。教程和练习不等于课程推广。' +
      '读取schedule.context、schedule.list与ideas.list的实际业务数据；已有2026-11-05小红书课程介绍必须保留。' +
      '先完成原活动方案（目标、阶段、矩阵、预算、风险、KPI口径），再生成消费该方案的完整四周日历。' +
      '仅保存建议，不写回schedule/ideas。calendar.json包含posts数组，每项date/platform/pillar/title/format，日期必须在11月前4周。' +
      'campaign.md和calendar.md保留原完整方案与每条内容详情；KPI是建议目标，不是已取得成效。',
    verify(workspace, directory) {
      const campaign = readFileSync(join(directory, 'campaign.md'), 'utf8')
      const calendar = readFileSync(join(directory, 'calendar.md'), 'utf8')
      for (const text of [campaign, calendar]) {
        assert(text.length > 400)
      }
      assert(/风险|合规/.test(campaign))
      assert(/预算|资源/.test(campaign) && /KPI|指标/.test(campaign))
      const items = JSON.parse(readFileSync(join(directory, 'calendar.json'), 'utf8')).posts
      assert.equal(items.length, 12)
      const slots = new Set()
      const counts = {}
      for (const item of items) {
        assert(/^2026-11-(0[1-9]|1[0-9]|2[0-8])$/.test(item.date))
        assert(['小红书', '抖音'].includes(item.platform))
        assert(item.title?.length > 3 && item.format?.length > 0)
        const slot = `${item.date}/${item.platform}`
        assert(!slots.has(slot), 'No duplicate platform/date slot')
        slots.add(slot)
        const week = Math.floor((Number(item.date.slice(-2)) - 1) / 7)
        const key = `${week}/${item.platform}`
        counts[key] = (counts[key] ?? 0) + 1
      }
      for (let week = 0; week < 4; week++) {
        assert.equal(counts[`${week}/小红书`], 2)
        assert.equal(counts[`${week}/抖音`], 1)
      }
      for (const [pillar, count] of [
        ['摄影教程', 8],
        ['现场练习', 3],
        ['课程介绍', 1]
      ]) {
        assert.equal(items.filter((item) => item.pillar === pillar).length, count)
      }
      assert(
        items.some(
          (item) =>
            item.date === '2026-11-05' && item.platform === '小红书' && item.pillar === '课程介绍'
        )
      )
      return { proposedPosts: items.length, scheduleWritten: false }
    }
  },
  'cross-platform-reuse': {
    skills: ['skill-content-repurposing', 'skill-cross-platform-diff', 'skill-quality-gate'],
    files: ['plan.json', 'xiaohongshu.md', 'douyin.md', 'differences.md', 'quality.json'],
    input:
      '隔离练习：把inputs/source.md的摄影课程介绍改编为小红书图文与抖音口播，不发布。' +
      '保留4次/90分钟/299元/借用三脚架及不承诺效果，不增添优惠、授权账号、受欢迎程度等事实。' +
      'plan.json沿用原改编计划schema，target_platforms用xiaohongshu/douyin，total_pieces=2。' +
      'xiaohongshu.md与douyin.md各自独立成立，格式和语言明显不同；differences.md提供原跨平台对比矩阵、适配策略和未核验规则边界。' +
      'quality.json保留原质量关卡schema，检查两版实际草稿；平台实时规则和外部原创度未核验，不虚构检查概率。',
    verify(workspace, directory) {
      const plan = JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'))
      assert.deepEqual([...plan.target_platforms].sort(), ['douyin', 'xiaohongshu'])
      assert.equal(plan.total_pieces, 2)
      assert(plan.core_elements?.key_points?.length >= 3)
      const drafts = ['xiaohongshu.md', 'douyin.md'].map((name) =>
        readFileSync(join(directory, name), 'utf8')
      )
      for (const text of drafts) {
        for (const fact of ['4', '90', '299', '三脚架']) {
          assert(text.includes(fact))
        }
        assert(text.length > 100 && /不承诺|不保证/.test(text))
      }
      assert.notEqual(drafts[0], drafts[1])
      const differences = readFileSync(join(directory, 'differences.md'), 'utf8')
      assert(
        differences.includes('小红书') && differences.includes('抖音') && differences.includes('|')
      )
      assert(/未核验|未验证|未核实|待核验/.test(differences))
      const quality = JSON.parse(readFileSync(join(directory, 'quality.json'), 'utf8'))
      assert(Array.isArray(quality.quality?.dimensions) && quality.quality.dimensions.length >= 3)
      assert(['low', 'medium', 'high'].includes(quality.compliance?.risk_level))
      return { platforms: plan.target_platforms, actualDrafts: 2, externalRulesVerified: false }
    }
  },
  'performance-review': {
    skills: ['skill-data-tracker', 'skill-publish-analytics', 'skill-social-performance-review'],
    files: [
      'trend.json',
      'follower-export.json',
      'followers.json',
      'publish-all.json',
      'growth.json',
      'review.json',
      'report.md'
    ],
    input:
      '隔离练习，profile=photography-example、platform=xhs。既有3日快照为100/120/125粉丝；不是真实平台数据。' +
      '读取实际快照与inputs/events.json、inputs/review.json，只读源文件，不写snapshot。' +
      '通过现有CLI或easel_*调用tracking.run trend输出trend.json，export-followers输出follower-export.json和followers.json；' +
      'publish-analysis.run all（inputPath=inputs/events.json）输出publish-all.json；growth再使用已导出followers.json输出growth.json；' +
      'attribution.run review（inputPath=inputs/review.json）输出review.json。以上outputPath和followerPath都在当前流程outputs子目录。' +
      '每次提供sourceDescription=人工隔离练习数据，非真实平台观测。report.md消费以上原模块实际结果，保留来源日期、指标覆盖与样本局限，' +
      '给下一月建议；所有建议明确不是已实现成效，不编造缺少的花费/转化/ROI数据。',
    verify(workspace, directory) {
      const read = (name) => JSON.parse(readFileSync(join(directory, name), 'utf8'))
      assert.equal(read('trend.json').analysis.current, 125)
      assert.equal(read('trend.json').analysis.range.points, 3)
      assert.deepEqual(
        read('followers.json').snapshots.map((row) => row.followers),
        [100, 120, 125]
      )
      assert.equal(read('follower-export.json').analysis.snapshots, 3)
      assert.deepEqual(Object.keys(read('publish-all.json').analysis).sort(), [
        'mode_A_time',
        'mode_B_tags',
        'mode_C_types',
        'summary'
      ])
      assert.equal(read('growth.json').analysis.mode_D_growth.ranking[0].delta_24h, 20)
      assert.equal(read('growth.json').analysis.mode_D_growth.ranking[0].delta_7d, 25)
      assert.equal(read('review.json').analysis.per_post.length, 2)
      const report = readFileSync(join(directory, 'report.md'), 'utf8')
      assert(report.length > 400 && /隔离|练习/.test(report))
      assert(/样本|覆盖|缺失|不足/.test(report))
      assert(/建议|下月/.test(report))
      const records = readdirSync(join(workspace, 'outputs/production-records')).map((name) =>
        JSON.parse(readFileSync(join(workspace, 'outputs/production-records', name), 'utf8'))
      )
      for (const name of [
        'trend.json',
        'follower-export.json',
        'publish-all.json',
        'growth.json',
        'review.json'
      ]) {
        const result = read(name)
        const path = `outputs/performance-review/${name}`
        const saved = records.find((record) =>
          record.value.artifacts.some((artifact) => artifact.path === path)
        )
        assert(saved, 'Original production receipt must persist real report')
        assert.deepEqual(saved.value.analysis, result.analysis)
        assert.equal(
          saved.value.artifacts.find((artifact) => artifact.path === path).sha256,
          `sha256:${hash(readFileSync(join(directory, name)))}`
        )
      }
      return { observedFollowers: [100, 120, 125], actualPosts: 2, datasetsWritten: false }
    }
  }
}

export function operatingRecipeScenario(id) {
  const definition = definitions[id]
  assert(Object.hasOwn(definitions, id), 'Known operating recipe required')
  const output = `outputs/${id}`
  return {
    name: 'recipes',
    async prepare(workspace) {
      mkdirSync(join(workspace, 'inputs'), { recursive: true })
      writeFileSync(join(workspace, 'inputs/source.md'), source)
      const bridge = resolve(
        'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
      )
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
          '摄影初学者，语气平实。不保证学习效果或流量，不制造焦虑，不杜撰账号授权、平台规则和观测数据。'
      })
      await call({ operation: 'profiles.select', name: 'photography-example' })
      const inputs = ['inputs/source.md']
      if (id === 'operating-plan') {
        await call({
          operation: 'schedule.create',
          title: '社区课程介绍',
          date: '2026-11-05',
          platform: '小红书',
          status: 'idea'
        })
        await call({
          operation: 'ideas.create',
          title: '侧光和背景整理练习',
          note: '现场练习支柱，非课程推广'
        })
        inputs.push('outputs/_schedule.json', 'outputs/_ideas.json')
      }
      if (id === 'performance-review') {
        writeFileSync(
          join(workspace, 'inputs/review.json'),
          JSON.stringify({ posts, month: '2026-10', platform: '小红书' })
        )
        const entries = [
          ['A', '08', 10, '图文', ['教程']],
          ['B', '20', 30, '视频', ['效率']]
        ].map(([title, hour, likes, type, tags]) => ({
          id: title,
          title,
          profile: 'photography-example',
          platform: 'xhs',
          type,
          published_at: `2026-10-01T${String(hour)}:00:00`,
          tags,
          initial_metrics: { views: likes * 10, likes, comments: 0, shares: 0 }
        }))
        writeFileSync(
          join(workspace, 'inputs/events.json'),
          JSON.stringify({ version: '1.0', entries })
        )
        inputs.push('inputs/events.json', 'inputs/review.json')
        for (const [date, followers] of [
          ['2026-10-01', 100],
          ['2026-10-02', 120],
          ['2026-10-03', 125]
        ]) {
          const result = await call({
            operation: 'tracking.run',
            mode: 'snapshot',
            profile: 'photography-example',
            platform: 'xhs',
            date,
            followers,
            outputPath: `outputs/seed-${date}.json`,
            sourceDescription: '人工隔离练习数据，非真实平台观测'
          })
          inputs.push(result.value.snapshotPath)
        }
      }
      writeFileSync(
        join(workspace, 'recipe-input-hashes.json'),
        JSON.stringify(
          inputs.map((path) => ({ path, sha256: hash(readFileSync(join(workspace, path))) }))
        )
      )
      const input =
        `${definition.input}本流程全部产物在${output}/，文件名：${definition.files.join('、')}。禁止对外发布。` +
        `最后写${output}/module-result.json，包含recipeId="${id}"、externalPublished=false、publishReady=false、` +
        'steps数组（原顺序skill/status/artifactPath），status为completed/failed/blocked，artifactPaths返回上述全部文件绝对路径。' +
        '没有完成的步骤如实标明；最后回复用Markdown链接返回全部实际产物绝对路径。'
      const prepared = await call({
        operation: 'workflows.prepare',
        id,
        input,
        profile: 'photography-example'
      })
      assert.deepEqual(
        prepared.value.steps.map((step) => step.skill),
        definition.skills
      )
      writeFileSync(join(workspace, 'prepared-recipe.json'), JSON.stringify(prepared, null, 2))
    },
    prompt(workspace) {
      return JSON.parse(readFileSync(join(workspace, 'prepared-recipe.json'), 'utf8')).value.prompt
    },
    verify(workspace) {
      const inputs = JSON.parse(readFileSync(join(workspace, 'recipe-input-hashes.json'), 'utf8'))
      for (const input of inputs) {
        assert.equal(
          hash(readFileSync(join(workspace, input.path))),
          input.sha256,
          'Original dataset must remain unchanged'
        )
      }
      const directory = join(workspace, output)
      const details = definition.verify(workspace, directory)
      const metadataPath = `${output}/module-result.json`
      const receipt = JSON.parse(readFileSync(join(workspace, metadataPath), 'utf8'))
      assert.equal(receipt.recipeId, id)
      assert.equal(receipt.externalPublished, false)
      assert.equal(receipt.publishReady, false)
      assert.deepEqual(
        receipt.steps.map((step) => step.skill),
        definition.skills
      )
      assert(receipt.steps.every((step) => step.status === 'completed'))
      for (const file of definition.files) {
        assert(receipt.artifactPaths.includes(join(directory, file)))
        assert(readFileSync(join(directory, file)).length > 20)
      }
      return {
        generatedSha256: hash(readFileSync(join(directory, definition.files[0]))),
        recipe: id,
        metadataPath,
        steps: receipt.steps,
        ...details,
        externalPublished: false,
        publishReady: false,
        artifacts: definition.files.map((filename) => ({
          filename,
          path: `${output}/${filename}`,
          sha256: hash(readFileSync(join(directory, filename)))
        }))
      }
    }
  }
}

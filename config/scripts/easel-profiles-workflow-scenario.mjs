import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const names = ['skill-profile-builder', 'skill-profile-manager', 'skill-brand-onboarding']
const fields = ['identity', 'style', 'audience', 'platforms', 'preferences', 'memory']
export const profilesScenario = {
  name: 'profiles',
  prepare(workspace) {
    const tasks = names.map((name) => {
      const result = spawnSync(
        process.env.ORCA_MEDIA_PYTHON ?? 'python3',
        [
          '-S',
          resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
          '--workspace',
          workspace,
          '--request',
          JSON.stringify({
            operation: 'skills.prepare',
            name,
            input:
              '隔离验收：虚构的摄影课程品牌，用户口述事实是手机摄影、三脚架、面向初学者、具体克制的讲解风格。没有提供社媒链接、Logo、指标或授权；生成待补清单，不伪造分析。'
          })
        ],
        { encoding: 'utf8' }
      )
      assert.equal(result.status, 0, result.stderr)
      const task = JSON.parse(result.stdout).value
      assert.equal(task.kind, 'skill_task')
      writeFileSync(join(workspace, `${name}.md`), task.prompt)
      return { name, skillSha256: task.skillSha256, references: task.references }
    })
    writeFileSync(join(workspace, 'original-tasks.json'), JSON.stringify(tasks))
  },
  prompt(workspace) {
    return [
      `工作区 ${workspace}；阅读三个 skill-profile-*.md/skill-brand-onboarding.md 原任务，使用同一业务画像owner。`,
      '这些是虚构的隔离业务画像，不是新ManagedAgent。保持原Agent/模型/配置；不请求外部授权、抓取、发布、通知、删除。',
      '必须使用原生 easel_profiles，不直接写画像文件或旧profiles/目录。create name="photo-course"，按原六维模板 edit 六个完整Markdown文件。',
      '每次工具返回先解析实际JSON：MCP content 中的 text 可能是JSON字符串，成功包装里的value需逐层取到有kind的领域值。不要直接store字符串.value或undefined。',
      '首次create后，立即把kind=profile且files.length=6的实际createResult写入outputs/module-result.json，再读模板/编辑。每次后续调用立即更新同一回执对应字段；不要等全部执行后凭对话历史重建。没有完整返回值就停止，不以null/猜测值/其他操作读回值替代。',
      '已批准用于测试的用户口述：摄影课程讲手机摄影/三脚架，受众是初学者，语气具体克制，目标为课程内容准备；平台计划小红书/微博。账号链接、Logo/素材、真实指标、预算、授权均未提供，标为待补。',
      '六文件 identity.md/style.md/audience.md/platforms.md/preferences.md/memory.md；每个填写本输入有依据的内容和待补字段，不把模板示例当成用户事实。',
      'switch name="photo-course"。memory-update 提供 discovery="三脚架步骤需要讲清楚", recommendation="后续课程保留操作步骤", dataSource="用户口述"。完全相同调用两次，第一 appended=true，第二 false；保留原记忆。',
      'create name="photo-contrast"，edit其style.md为一段明确标注隔离对照的短句风格（仍讲摄影/三脚架），其他维度允许保留原模板并待补。',
      'diff name="photo-course",otherName="photo-contrast"，保存完整diffResult；必须五维，对照未填写也如实解释，不能称两个账号真实已运营。',
      'export name="photo-course",outputPath="outputs/profile-export.md"，使用真正返回的exportResult，不手工重建导出文件。',
      'files/context/list读回，保存filesResult/contextResult/listResult。',
      'outputs/module-result.json保存createResult/memoryFirst/memorySecond/diffResult/exportResult/filesResult/contextResult/listResult；skillHashes从original-tasks.json复制成name→skillSha256对象。工具返回value取完整原Easel.value，不伪造文件元数据。',
      '使用Python -c或已有写文件能力保存回执；不使用heredoc或请求沙箱外执行。',
      '按品牌起步原流程写outputs/onboarding-plan.md：已知用户事实、信息缺口、五个原访谈问题与已能预填的回答、六维完成度、待用户确认；明确没有社媒采集/Logo/授权/真实指标，不给出虚假完成状态，至少300字。',
      '写outputs/profile-comparison.md至少200字，按原五维生成差异表，引用真实diff数据和SHA，说明记忆追加去重、所选画像与未发布边界。',
      '最终只链接outputs/profile-export.md、onboarding-plan.md、profile-comparison.md、module-result.json。内部可变画像文件不能注册成新交付。'
    ].join('\n')
  },
  verify(workspace) {
    const result = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
    assert.deepEqual(
      result.skillHashes,
      Object.fromEntries(tasks.map((task) => [task.name, task.skillSha256]))
    )
    assert(
      result.createResult?.kind === 'profile' && result.createResult.files?.length === 6,
      'Parse and retain the original create value before editing profiles'
    )
    assert.equal(result.memoryFirst.appended, true)
    assert.equal(result.memorySecond.appended, false)
    assert.equal(result.memoryFirst.sha256, result.memorySecond.sha256)
    const memory = readFileSync(
      join(workspace, '.easel-studio/profiles/photo-course/memory.md'),
      'utf8'
    )
    assert.equal(memory.split('- 发现：三脚架步骤需要讲清楚').length - 1, 1)
    assert.equal(
      result.memorySecond.sha256,
      `sha256:${sha(join(workspace, '.easel-studio/profiles/photo-course/memory.md'))}`
    )
    for (const field of fields) {
      const path = join(workspace, '.easel-studio/profiles/photo-course', `${field}.md`)
      assert(readFileSync(path, 'utf8').length > 20)
      assert(
        result.filesResult.files.some(
          (file) => file.filename === `${field}.md` && file.sha256 === `sha256:${sha(path)}`
        )
      )
    }
    assert.equal(result.listResult.selected, 'photo-course')
    assert.equal(result.listResult.total, 2)
    assert.equal(result.contextResult.name, 'photo-course')
    assert(result.contextResult.content.includes('三脚架'))
    assert.equal(result.diffResult.fields.length, 5)
    assert.equal(
      result.diffResult.fields.find((field) => field.filename === 'style.md').identical,
      false
    )
    for (const field of result.diffResult.fields) {
      assert.equal(
        field.beforeSha256,
        `sha256:${sha(join(workspace, '.easel-studio/profiles/photo-course', field.filename))}`
      )
      assert.equal(
        field.afterSha256,
        `sha256:${sha(join(workspace, '.easel-studio/profiles/photo-contrast', field.filename))}`
      )
    }
    const exported = join(workspace, result.exportResult.output.path)
    assert.equal(result.exportResult.output.sha256, `sha256:${sha(exported)}`)
    assert.equal(result.exportResult.output.byteLength, readFileSync(exported).length)
    assert(readFileSync(exported, 'utf8').includes('三脚架'))
    const plan = readFileSync(join(workspace, 'outputs/onboarding-plan.md'), 'utf8')
    assert(
      plan.length >= 300 &&
        plan.includes('待补') &&
        plan.includes('三脚架') &&
        plan.includes('授权')
    )
    const comparison = readFileSync(join(workspace, 'outputs/profile-comparison.md'), 'utf8')
    assert(comparison.length >= 200 && comparison.includes('三脚架'))
    assert.equal(existsSync(join(workspace, 'profiles')), false)
    const selection = JSON.parse(
      readFileSync(join(workspace, '.easel-studio/selection.json'), 'utf8')
    )
    assert.equal(selection.profile, 'photo-course')
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert(calls.some((call) => call.operation === 'profiles.export'))
    return {
      generatedSha256: sha(exported),
      recipe: 'profiles',
      artifacts: [
        'outputs/profile-export.md',
        'outputs/onboarding-plan.md',
        'outputs/profile-comparison.md'
      ].map((path) => ({ path, sha256: sha(join(workspace, path)) })),
      metadataPath: 'outputs/module-result.json',
      originalSkillHashes: result.skillHashes,
      profileOwner: 'existing .easel-studio/profiles + selection.json/content.lock',
      actualProfiles: 2,
      appendedOnce: true,
      externalEvidencePending: [
        'social links',
        'logo/assets',
        'real metrics',
        'account authorization'
      ],
      externalPublished: false
    }
  }
}

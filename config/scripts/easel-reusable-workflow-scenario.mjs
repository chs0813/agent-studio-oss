/** Actual style authoring and original shared template operations, without canned outputs. */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const fileSha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

const original =
  '社区摄影课共4次，每次90分钟，报名费299元，提供借用三脚架。每次安排现场练习，可以根据自己的时间和兴趣决定是否报名。不承诺学习效果。'
const templateName = '社区摄影课口语模板'
const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
function call(workspace, request) {
  const result = spawnSync(
    process.env.ORCA_MEDIA_PYTHON ?? 'python3',
    [bridge, '--workspace', workspace],
    {
      input: JSON.stringify(request),
      encoding: 'utf8'
    }
  )
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout).value
}

export const reusableScenario = {
  name: 'reusable',
  prepare(workspace) {
    mkdirSync(join(workspace, 'inputs'), { recursive: true })
    mkdirSync(join(workspace, 'outputs'), { recursive: true })
    writeFileSync(join(workspace, 'inputs/source.md'), original)
    const tasks = [
      call(workspace, {
        operation: 'skills.prepare',
        name: 'style-transfer',
        input: `将inputs/source.md改为colloquial口语风格，intensity=medium，保留4次、90分钟、299元、借用三脚架及不承诺效果。按原输出格式保存outputs/style.md。`
      }),
      call(workspace, {
        operation: 'skills.prepare',
        name: 'template-library',
        input: `根据outputs/style.md自行分析结构，保存模板${templateName}，category=general，使用变量brand/sessions/minutes/fee，保留三脚架及不承诺效果。用原共享模块保存，然后两次使用，分别保存outputs/reused.md和outputs/reused-second.md。值为brand=社区摄影、sessions=4、minutes=90、fee=299。读取同一模板的持久化记录，不删除、不覆盖已有文件。`
      })
    ]
    writeFileSync(join(workspace, 'prepared-tasks.json'), JSON.stringify(tasks, null, 2))
    writeFileSync(
      join(workspace, 'source-before.json'),
      JSON.stringify({ sha256: fileSha256(join(workspace, 'inputs/source.md')) })
    )
  },
  prompt(workspace) {
    return [
      '执行两个原 Easel 技能，使用现有模块与原岗位权限，不创建Agent或编排器。',
      `工作区：${workspace}。先读取prepared-tasks.json，逐项完整读取并执行其prompt；不要截断原资源。`,
      '第一步自行完成真正风格改写和原对照/自检格式，不把原文原样复制当作改写；不编造材料之外的事实、核验、收益或平台规则。',
      '第二步自行从改写内容提取可复用模板，严格按共享接线调用templates.save/use/get/list，不直接写INDEX或伪造usage_count。',
      '保存两次use以及最终get/list的真实模块结果到outputs/module-result.json，字段useResults（两条完整value）、getResult、listResult。',
      '模板记录应保留四个变量，最终使用次数为2。原始inputs/source.md不得修改。只做本地素材准备，不发布/通知，不更换模型或安装依赖。',
      '结束前核对文件存在及实际字节；最终回复提供outputs/style.md、outputs/reused.md、outputs/reused-second.md、outputs/module-result.json的绝对Markdown链接。'
    ].join('\n')
  },
  verify(workspace) {
    const before = JSON.parse(readFileSync(join(workspace, 'source-before.json'), 'utf8'))
    assert.equal(fileSha256(join(workspace, 'inputs/source.md')), before.sha256)
    const style = readFileSync(join(workspace, 'outputs/style.md'), 'utf8')
    assert(style.length > original.length && style.includes('口语'))
    for (const fact of ['4', '90', '299', '三脚架']) {
      assert(style.includes(fact))
    }
    const result = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    assert.equal(result.useResults.length, 2)
    const saved = call(workspace, { operation: 'templates.get', name: templateName })
    assert.equal(saved.entry.usage_count, 2)
    for (const variable of ['brand', 'sessions', 'minutes', 'fee']) {
      assert(saved.entry.variables.includes(variable))
      assert(saved.content.includes(`{{${variable}}}`))
    }
    assert.deepEqual(result.getResult, saved)
    const artifacts = ['outputs/style.md', 'outputs/reused.md', 'outputs/reused-second.md'].map(
      (path, index) => {
        const text = readFileSync(join(workspace, path), 'utf8')
        if (index > 0) {
          for (const fact of ['社区摄影', '4', '90', '299', '三脚架']) {
            assert(text.includes(fact))
          }
          assert(!text.includes('{{'))
          assert.equal(
            result.useResults[index - 1].output.sha256,
            `sha256:${fileSha256(join(workspace, path))}`
          )
        }
        return { path, sha256: fileSha256(join(workspace, path)) }
      }
    )
    return {
      generatedSha256: fileSha256(join(workspace, 'outputs/style.md')),
      recipe: 'reusable',
      artifacts,
      metadataPath: 'outputs/module-result.json',
      originalInputSha256: before.sha256,
      usageCount: saved.entry.usage_count,
      templatesWriter: 'original content_bridge/templates.py',
      externalPublished: false
    }
  }
}

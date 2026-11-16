import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const polishInput =
  '在当今数字化时代，值得注意的是，我们精心打造的线上写作课赋能你的写作成长。首先，课程每周二20:00开课，90分钟一节，共4节，售价299元。其次，每次课后提交一篇作业，老师会逐篇反馈。毫无疑问，这将为你的学习旅程保驾护航。要求：语气平实，保留上课时间、课时、价格和逐篇反馈的事实，不编造效果承诺。'
export const polishScenario = {
  name: 'polish',
  prepare(workspace) {
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    writeFileSync(
      join(workspace, 'polish-task.py'),
      `import json, subprocess, sys
from pathlib import Path
workspace = Path(__file__).resolve().parent
result = subprocess.run([sys.executable, "-S", ${JSON.stringify(bridge)}, "--workspace", str(workspace)], input=json.dumps({"operation":"skills.prepare", "name":"text-polisher", "input":${JSON.stringify(polishInput)}}), capture_output=True, text=True, check=True)
metadata = json.loads(result.stdout)
(workspace / "module-result.json").write_text(json.dumps(metadata, ensure_ascii=False), encoding="utf-8")
(workspace / "outputs").mkdir(exist_ok=True)
print(metadata["value"]["prompt"])
`
    )
  },
  prompt(workspace) {
    return [
      'Execute the original Easel text-polisher skill on the supplied Chinese course copy.',
      `Run once: python3 ${shellQuote(join(workspace, 'polish-task.py'))}`,
      'The command prints the original skill, six references and task input from the shared module. Read and follow them, including both original quality self-checks. Produce actual revised copy, scores and changes; merely exporting instructions does not complete the task.',
      `Write the full original output format to ${join(workspace, 'outputs/polished.md')}. Do not change the script or business modules.`,
      'Keep the supplied facts and avoid adding performance promises or invented numbers.',
      'Reply with Markdown links to both real artifacts:',
      `[polished copy](${join(workspace, 'outputs/polished.md')}) and [module metadata](${join(workspace, 'module-result.json')}).`
    ].join('\n')
  },
  verify(workspace) {
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    const output = readFileSync(join(workspace, 'outputs/polished.md'))
    const text = output.toString()
    assert.equal(metadata.value.kind, 'skill_task')
    assert.equal(metadata.value.input, polishInput)
    assert.equal(metadata.value.references.length, 6)
    for (const reference of metadata.value.references) {
      const bytes = readFileSync(
        resolve(
          'resources/plugins/launch/agent-studio.easel/modules/vendor/skills/text-polisher',
          reference.filename
        )
      )
      assert.equal(reference.sha256, `sha256:${hash(bytes)}`)
    }
    for (const heading of ['=== 修改后文案 ===', '=== 评分 ===', '=== 主要修改 ===']) {
      assert(text.includes(heading), `Missing original output: ${heading}`)
    }
    const revised = text.split('=== 修改后文案 ===')[1].split('=== 评分 ===')[0]
    for (const fact of ['每周二', '90', '4', '299', '反馈']) {
      assert(revised.includes(fact), `Lost source fact: ${fact}`)
    }
    assert(/20:00|晚[上]?八点/.test(revised), 'Lost class time')
    assert(!/数字化时代|值得注意|赋能|毫无疑问|保驾护航/.test(revised), 'Unedited source filler')
    assert.notEqual(revised.trim(), polishInput)
    assert(
      /90\s*分钟/.test(revised) && /[4四]\s*节/.test(revised) && /299\s*元/.test(revised),
      'Source quantities changed'
    )
    const selfScores = [...text.matchAll(/\|\s*总分\s*\|\s*(\d+)\s*\/\s*50\s*\|/g)].map((match) =>
      Number(match[1])
    )
    assert.equal(selfScores.length, 2, 'Both original quality self-checks must be reported')
    assert(selfScores[0] >= 45 && selfScores[0] <= 50 && selfScores[1] >= 35 && selfScores[1] <= 50)
    return {
      generatedSha256: hash(output),
      skillName: 'text-polisher',
      referenceCount: 6,
      originalInput: polishInput,
      rewrittenCopy: revised.trim(),
      selfScores
    }
  }
}

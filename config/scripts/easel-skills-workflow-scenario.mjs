import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const skillsScenario = {
  name: 'skills',
  prepare(workspace) {
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    writeFileSync(
      join(workspace, 'skills-task.py'),
      `import json, subprocess, sys
from pathlib import Path
workspace = Path(__file__).resolve().parent
bridge = ${JSON.stringify(bridge)}
def call(operation, **params):
    result = subprocess.run([sys.executable, "-S", bridge, "--workspace", str(workspace)], input=json.dumps(dict(operation=operation, **params)), capture_output=True, text=True, check=True)
    return json.loads(result.stdout)
catalogue = call("skills.list")
skill = call("skills.get", name="text-polisher")
output = workspace / "outputs/skill-instructions.md"
output.parent.mkdir(exist_ok=True)
output.write_text(skill["value"]["content"], encoding="utf-8")
(workspace / "module-result.json").write_text(json.dumps({"catalogue":catalogue, "skill":skill}, ensure_ascii=False), encoding="utf-8")
print("Read original skill instructions via the shared Easel module")
`
    )
  },
  prompt(workspace) {
    return [
      'Read original Easel skill instructions using the existing shared content module.',
      `Run exactly once: python3 ${shellQuote(join(workspace, 'skills-task.py'))}`,
      'Check the command succeeds. Do not recreate the modules, install dependencies, or modify the fixture.',
      'Reply with Markdown links to both real artifacts using their absolute local paths:',
      `[instructions](${join(workspace, 'outputs/skill-instructions.md')}) and [metadata](${join(workspace, 'module-result.json')}).`
    ].join('\n')
  },
  verify(workspace) {
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    const output = readFileSync(join(workspace, 'outputs/skill-instructions.md'))
    const original = readFileSync(
      resolve(
        'resources/plugins/launch/agent-studio.easel/modules/vendor/skills/text-polisher/SKILL.md'
      )
    )
    assert.equal(metadata.catalogue.value.total, 114)
    assert.equal(metadata.skill.value.entry.name, 'text-polisher')
    assert.equal(metadata.skill.value.markdown, original.toString())
    assert.equal(metadata.skill.value.entry.sha256, `sha256:${hash(original)}`)
    assert.equal(output.toString(), metadata.skill.value.content)
    assert(output.toString().includes('两刀流打磨'))
    return {
      generatedSha256: hash(output),
      skillName: 'text-polisher',
      skillDocumentSha256: hash(original),
      catalogueTotal: 114
    }
  }
}

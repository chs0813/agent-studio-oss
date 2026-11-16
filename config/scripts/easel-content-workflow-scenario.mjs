import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const contentScenario = {
  name: 'content',
  prepare(workspace) {
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    writeFileSync(join(workspace, 'content-fixture.md'), 'Source asset stays intact.\n')
    writeFileSync(
      join(workspace, 'content-task.py'),
      `import json, subprocess, sys
from pathlib import Path
workspace = Path(__file__).resolve().parent
bridge = ${JSON.stringify(bridge)}
def call(operation, **params):
    request = json.dumps(dict(operation=operation, **params), ensure_ascii=False)
    result = subprocess.run([sys.executable, bridge, "--workspace", str(workspace), "--request", request], capture_output=True, text=True, check=True)
    return json.loads(result.stdout)
call("profiles.create", name="workflow-brand")
files = call("profiles.files", name="workflow-brand")["value"]["files"]
call("profiles.writeFile", name="workflow-brand", filename=files[0]["filename"], content="Explain products clearly.")
call("profiles.select", name="workflow-brand")
profile = call("profiles.context")
assets = call("assets.import", paths=["content-fixture.md"])
call("assets.select", ids=[assets["value"]["items"][0]["id"]])
call("templates.save", name="workflow-template", category="general", content="Welcome to {{product}}.")
rendered = call("templates.use", name="workflow-template", values={"product":"Studio"}, outputPath="outputs/content-draft.md")
metadata = {"profile":profile, "assets":call("assets.list"), "rendered":rendered}
(workspace / "module-result.json").write_text(json.dumps(metadata, ensure_ascii=False), encoding="utf-8")
print("Generated outputs/content-draft.md and module-result.json")
`
    )
  },
  prompt(workspace) {
    return [
      'Execute the existing Easel content task in this workspace. The prepared script only orchestrates the original shared module CLI.',
      `Run exactly once: python3 ${shellQuote(join(workspace, 'content-task.py'))}`,
      'Check the command succeeds. Do not recreate the modules or modify the fixture. Do not install dependencies or make other provider requests.',
      'Reply with Markdown links to both real artifacts using their absolute local paths:',
      `[draft](${join(workspace, 'outputs/content-draft.md')}) and [metadata](${join(workspace, 'module-result.json')}).`
    ].join('\n')
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'outputs/content-draft.md'))
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    const selection = JSON.parse(
      readFileSync(join(workspace, '.easel-studio/selection.json'), 'utf8')
    )
    assert.equal(metadata.profile.value.content, 'Explain products clearly.')
    assert.equal(selection.profile, 'workflow-brand')
    assert.equal(metadata.assets.value.items.length, 1)
    assert.deepEqual(selection.assets, [metadata.assets.value.items[0].id])
    assert.equal(metadata.rendered.value.entry.usage_count, 1)
    assert.equal(metadata.rendered.value.output.sha256, `sha256:${hash(draft)}`)
    assert(draft.toString().includes('Welcome to Studio.'))
    assert.equal(
      readFileSync(join(workspace, 'content-fixture.md'), 'utf8'),
      'Source asset stays intact.\n'
    )
    for (const name of ['persona.py', 'templates.py']) {
      assert.equal(
        metadata.rendered.sourceHashes[name],
        hash(
          readFileSync(resolve('resources/plugins/launch/agent-studio.easel/modules/vendor', name))
        )
      )
    }
    return {
      generatedSha256: hash(draft),
      sourceHashes: metadata.rendered.sourceHashes,
      profileSelected: selection.profile,
      assetSelected: selection.assets,
      templateUsageCount: metadata.rendered.value.entry.usage_count
    }
  }
}

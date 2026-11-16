import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const imageScenario = {
  name: 'image',
  prepare: () => {},
  prompt(workspace) {
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/image_bridge.py')
    return [
      'Execute this image processing task in the current workspace using the existing Easel module.',
      'Run exactly this command once (do not recreate the image-processing implementation):',
      `python3 ${shellQuote(bridge)} --workspace ${shellQuote(workspace)} resize --input input.png --output workflow-output.png --width 24 --height 12 > module-result.json`,
      'Check that the command succeeds. Reply with Markdown links to both files using their absolute local paths:',
      `[image](${join(workspace, 'workflow-output.png')}) and [metadata](${join(workspace, 'module-result.json')}).`,
      'Do not modify input.png. Do not run other provider requests or install dependencies.'
    ].join('\n')
  },
  verify(workspace) {
    const image = readFileSync(join(workspace, 'workflow-output.png'))
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [24, 12])
    assert.equal(
      metadata.moduleHash,
      hash(
        readFileSync(resolve('resources/plugins/launch/agent-studio.easel/modules/image_ops.py'))
      )
    )
    assert.equal(metadata.sha256, `sha256:${hash(image)}`)
    return {
      generatedSha256: hash(image),
      dimensions: [24, 12],
      moduleSha256: metadata.moduleHash
    }
  }
}

import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { easelContentWriteSchema } from '../../src/shared/media/easel-content-requests.ts'
import { easelContentResultSchema } from '../../src/shared/media/easel-content-results.ts'

/** The real B4/C production module, consumed by the existing native/n8n acceptance owner. */
export const productionScenario = {
  name: 'production',
  prepare(workspace) {
    const request = easelContentWriteSchema.parse({
      operation: 'shortvideo.run',
      mode: 'assemble',
      size: '64x64',
      shots: [{ imagePath: 'input.png', duration: 0.4, motion: 'static' }],
      parameters: { imageMotion: 'static' },
      outputPath: 'outputs/workflow-final.mp4'
    })
    writeFileSync(join(workspace, 'production-request.json'), JSON.stringify(request))
  },
  prompt(workspace) {
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    return [
      'Produce the requested short video using the original Easel module in this workspace.',
      'The validated request is already saved. Run exactly this command once:',
      `python3 ${shellQuote(bridge)} --workspace ${shellQuote(workspace)} < ${shellQuote(join(workspace, 'production-request.json'))} > ${shellQuote(join(workspace, 'module-result.json'))}`,
      'Verify that the command succeeds. Do not replace its implementation or change the input image.',
      'Return Markdown links with these absolute paths to the actual completed video and its metadata:',
      `[video](${join(workspace, 'outputs/workflow-final.mp4')}) and [metadata](${join(workspace, 'module-result.json')}).`,
      'Do not install dependencies, generate more requests or access external services.'
    ].join('\n')
  },
  verify(workspace) {
    const result = easelContentResultSchema.parse(
      JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    )
    assert.equal(result.value.kind, 'short_video')
    assert.equal(result.value.status, 'passed')
    const video = readFileSync(join(workspace, 'outputs/workflow-final.mp4'))
    assert.equal(result.value.artifacts[0].sha256, `sha256:${hash(video)}`)
    assert.equal(result.value.artifacts[0].bytes, video.length)
    const probe = JSON.parse(
      execFileSync(
        process.env.ORCA_EASEL_VIDEO_FFPROBE ?? 'ffprobe',
        [
          '-v',
          'error',
          '-show_streams',
          '-of',
          'json',
          join(workspace, 'outputs/workflow-final.mp4')
        ],
        { encoding: 'utf8', timeout: 10_000 }
      )
    )
    assert.equal(probe.streams[0].width, 64)
    assert.equal(probe.streams[0].height, 64)
    assert.ok(result.value.recordPath)
    const record = JSON.parse(readFileSync(join(workspace, result.value.recordPath), 'utf8'))
    assert.equal(record.operation, 'shortvideo.run')
    assert.deepEqual(record.value, result.value)
    return {
      generatedSha256: hash(video),
      dimensions: [64, 64],
      shotCount: result.value.shotCount,
      recordPath: result.value.recordPath,
      artifactBytes: video.length
    }
  }
}

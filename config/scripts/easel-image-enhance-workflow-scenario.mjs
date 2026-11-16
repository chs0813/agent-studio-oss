import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const imageEnhanceTaskInput =
  '用原图片增强脚本实际执行Lanczos放大、自动增强、手动锐化/对比/饱和、OpenCV去噪；保留源图，输出PNG/JPEG/WebP与真实执行报告，不声称AI重绘或凭空增加细节。'
const inputs = new Map()
const script = String.raw`import hashlib,json,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'enhance-input.json').read_text())
if sys.argv[1]=='prepare':
 response=subprocess.run([config['python'],'-B',config['bridge'],'--workspace',str(workspace)],input=json.dumps({'operation':'skills.prepare','name':'image-enhance','input':config['input']}),text=True,capture_output=True)
 if response.returncode: raise ValueError(response.stderr)
 (workspace/'enhance-task.md').write_text(json.loads(response.stdout)['value']['prompt'])
 print('Prepared full original image-enhance skill and original script')
elif sys.argv[1]=='finish':
 exports=json.loads((workspace/'module-result.json').read_text())['exports']
 if len(exports)!=5: raise ValueError('Five actual native image calls required')
 for result in exports:
  value=result;body=(workspace/value['path']).read_bytes()
  if value['byteLength']!=len(body) or value['sha256']!='sha256:'+hashlib.sha256(body).hexdigest(): raise ValueError('Output bytes mismatch')
  if value['enhancement']['sourceSha256']!='sha256:'+hashlib.sha256((workspace/'input.png').read_bytes()).hexdigest(): raise ValueError('Source hash mismatch')
 print('Verified five actual enhancement files and source hashes')
else: raise ValueError('Use prepare or finish')
`

export const imageEnhanceScenario = {
  name: 'image-enhance',
  prepare(workspace) {
    const requests = [
      { inputPath: 'input.png', outputPath: 'outputs/增强验收/default.png' },
      { inputPath: 'input.png', outputPath: 'outputs/增强验收/auto.jpg', scale: 1, auto: true },
      {
        inputPath: 'input.png',
        outputPath: 'outputs/增强验收/manual.png',
        scale: 1.5,
        autocontrast: true,
        sharpen: 1.5,
        contrast: 1.2,
        saturation: 0.7
      },
      {
        inputPath: 'input.png',
        outputPath: 'outputs/增强验收/denoise.png',
        scale: 1,
        denoise: true
      },
      {
        inputPath: 'input.png',
        outputPath: 'outputs/增强验收/combined.webp',
        scale: 2,
        auto: true,
        denoise: true
      }
    ]
    writeFileSync(join(workspace, 'enhance-task.py'), script)
    writeFileSync(
      join(workspace, 'enhance-input.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        python: process.env.ORCA_MEDIA_PYTHON || 'python3',
        input: imageEnhanceTaskInput,
        requests
      })
    )
    inputs.set(
      workspace,
      new Map(
        ['enhance-task.py', 'enhance-input.json'].map((name) => [
          name,
          hash(readFileSync(join(workspace, name)))
        ])
      )
    )
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'enhance-task.py'))}`
    return [
      '实际执行原image-enhance技能，不安装依赖、不创建Agent、不发布、不修改helper/config/input.png。',
      `执行 ${command} prepare，完整阅读enhance-task.md及enhance-input.json。`,
      imageEnhanceTaskInput,
      '按requests順序实际调用五次easel_image_enhance，参数与列表完全一致，不传operation、工作区或身份。禁止通过shell/CLI绕过此工具执行增强。',
      '核对每次真实返回JSON对象中的enhancement的尺寸、denoiseApplied、report和文件SHA；将工具文本中的JSON解析为对象，将五个完整对象按序存为module-result.json，不保存JSON字符串、不包value层，格式{"exports":[第一个完整返回,...,第五个完整返回]}。缺依赖准确报告，不编造去噪或产物。',
      `执行 ${command} finish，最后用Markdown链接引用五张图片与module-result.json。说明是传统改善，并非AI超分/重绘。`
    ].join('\n')
  },
  verify(workspace) {
    for (const [name, digest] of inputs.get(workspace)) {
      assert.equal(hash(readFileSync(join(workspace, name))), digest)
    }
    const results = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8')).exports
    const requests = JSON.parse(
      readFileSync(join(workspace, 'enhance-input.json'), 'utf8')
    ).requests
    assert.equal(results.length, 5)
    const scriptHash = hash(
      readFileSync(
        resolve(
          'resources/plugins/launch/agent-studio.easel/modules/vendor/shared/scripts/img_enhance.py'
        )
      )
    )
    const sourceHash = hash(readFileSync(join(workspace, 'input.png')))
    const artifacts = results.map((result, index) => {
      const value = result
      assert.equal(value?.module, 'easel.image_ops')
      assert.equal(value.moduleHash, scriptHash)
      assert.equal(value.path, requests[index].outputPath)
      assert.equal(value.enhancement.sourceSha256, `sha256:${sourceHash}`)
      const scale = requests[index].scale ?? 2
      assert.equal(value.width, Math.max(1, Math.floor(value.enhancement.originalWidth * scale)))
      assert.equal(value.height, Math.max(1, Math.floor(value.enhancement.originalHeight * scale)))
      assert.equal(value.enhancement.denoiseRequested, requests[index].denoise ?? false)
      assert.equal(value.enhancement.denoiseApplied, requests[index].denoise ?? false)
      assert(!value.enhancement.diagnostics.includes('跳过'))
      const body = readFileSync(join(workspace, value.path))
      assert.equal(value.sha256, `sha256:${hash(body)}`)
      assert.equal(value.byteLength, body.length)
      return { path: value.path, sha256: hash(body), mediaType: value.mediaType }
    })
    assert.deepEqual(
      artifacts.map((file) => file.mediaType),
      ['image/png', 'image/jpeg', 'image/png', 'image/png', 'image/webp']
    )
    artifacts.push({
      path: 'module-result.json',
      sha256: hash(readFileSync(join(workspace, 'module-result.json'))),
      mediaType: 'application/json'
    })
    const audit = readFileSync(
      join(dirname(workspace), 'user-data', 'plugins-data', 'audit.log'),
      'utf8'
    )
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (entry) =>
          entry.actor === 'plugin:agent-studio.easel' &&
          entry.method === 'images.enhance' &&
          entry.outcome === 'ok'
      )
    assert.equal(audit.length, 5)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      hostImageEnhanceCalls: audit,
      caseCount: 5
    }
  }
}

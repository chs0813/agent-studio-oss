import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

const input =
  '按原audio-editing技能处理工作区已提供的inputs/tone.wav、inputs/second.wav、inputs/source.mp4。' +
  'audio-source.json提供18项确定的完整操作与输出路径，先info再执行；使用音频共享模块audio.run，保留所有原文件。' +
  '不下载模型或安装依赖；原Tier3缺RNNoise模型须明确说明实际降级Tier2；本输入仅为合成测试媒体，无自然业务录音。'

export const audioEditingScenario = {
  name: 'audio-editing',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'audio-editing',
    input,
    reference: '音频共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [resolve('tests/tools/easel-audio-fixtures.py'), '--workspace', workspace])
    writeFileSync(
      join(workspace, 'audio-bridge.json'),
      JSON.stringify(
        {
          python,
          bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
        },
        null,
        2
      )
    )
  },
  prompt(workspace) {
    const config = JSON.parse(readFileSync(join(workspace, 'audio-bridge.json'), 'utf8'))
    return `完成原audio-editing音频操作交付，用户资料是合成媒体，不是现实业务录音。工作区${shellQuote(workspace)}。
先完整读取prepared-skill-task.md、audio-source.json与audio-bridge.json；不新建Agent、不联网、不安装或下载模型。
用提供的Python ${shellQuote(config.python)}执行既有JSON CLI ${shellQuote(config.bridge)} --workspace 当前工作区，stdin传request；不要现场替代原滤镜链。
先对audio-source.json.sources中的3份源文件逐个真实调用{"operation":"audio.run","mode":"info","inputPath":源文件,"parameters":{"raw":true}}，audio-info.json保存3项JSON数组，每项是完整CLI信封。
然后逐个执行audio-source.json.cases中的18个原始request；每次真实subprocess.run([...],input=json.dumps(request),text=True,capture_output=True,check=True)，解析完整stdout，保留stdout全部JSON信封。
最后一次性写audio-results.json，结构{"results":[{"key":原case.key,"envelope":完整CLI返回},...]}，不要逐轮覆写不完整报告；不能预制、改写统计或只输出计划。出错应报告真实错误；不缩小操作范围。
原CLI打印的ffmpeg命令、输入/输出时长、码率、采样率、声道和artifacts/hash必须真实保留。Tier3无模型的实际降级日志必须如实保存。
8种处理模式：trim两种时间参数；convert五种wav/mp3/m4a/aac/flac；normalize；extract重编码及copy；不同采样率/声道concat；fade；speed4和0.25倍自动级联保音高；denoise Tier1/Tier2/Tier3缺模型降级及视频保持画面流。info另独立完成。
不得删除或覆盖3份原素材，不得把输入文件、空文件、计划或JSON冒充处理产物。
最后逐文件Markdown链接引用18份真实媒体导出、audio-info.json、audio-results.json、audio-source.json，共21个文件，不要引用临时目录。说明只验收合成音频、不是自然业务、人声降噪质量或Tier3模型执行认证。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/audio-editing') && draft.includes('音频共享模块接线'))
    assert(draft.includes('RNNoise') && draft.includes('audio_ops.py'))
    const info = JSON.parse(readFileSync(join(workspace, 'audio-info.json'), 'utf8'))
    assert.equal(info.length, 3)
    assert(info.every((row) => row.value.mode === 'info' && row.value.rawInfo))
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/verify-easel-audio-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const verified = JSON.parse(
      readFileSync(join(workspace, 'independent-verification.json'), 'utf8')
    )
    assert.equal(verified.status, 'passed')
    const results = JSON.parse(readFileSync(join(workspace, 'audio-results.json'), 'utf8')).results
    const artifacts = results
      .flatMap((row) => row.envelope.value.artifacts)
      .map((entry) => ({
        path: entry.path,
        sha256: hash(readFileSync(join(workspace, entry.path))),
        mediaType: entry.mediaType
      }))
    for (const name of ['audio-info.json', 'audio-results.json', 'audio-source.json']) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 21)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: 18,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      sourceDataSha256: hash(readFileSync(join(workspace, 'audio-source.json'))),
      independentOriginalMediaVerified: true,
      speechDenoisingQualityVerified: false,
      rnnoiseModelExecutionVerified: false,
      naturalBusinessUseVerified: false
    }
  }
}

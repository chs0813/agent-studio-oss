import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const denoiseScenario = {
  name: 'audio-denoise',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'audio-denoise',
    input:
      '按denoise-source.json执行八种格式三档降噪、真实RNNoise混合量、缺模型降级及降噪产物复用。保留原文件，不安装、不新建Agent。',
    reference: '降噪专项共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-audio-denoise-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'denoise-bridge.json'),
      JSON.stringify({
        python,
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        toolEnvironment: Object.fromEntries(
          ['ORCA_EASEL_AUDIO_FFMPEG', 'ORCA_EASEL_AUDIO_FFPROBE']
            .map((name) => [name, process.env[name]])
            .filter(([, value]) => value)
        )
      })
    )
  },
  prompt(workspace) {
    return `完成原audio-denoise交付，工作区${shellQuote(workspace)}。
完整读取prepared-skill-task.md、denoise-source.json、denoise-bridge.json。本轮是前批真实配音加合成噪声的工程测试，不证明自然质量。模型已由测试宿主按原技能指定来源准备，是限定测试数据，不安装、不联网、不改Agent权限或共享PATH、不新建Agent。
用bridge配置的python运行bridge --workspace当前工作区，stdin传原JSON request；每次subprocess.run env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。保存35次真实调用的完整stdout到outputs/denoise-cli-logs/<key>.stdout、stderr同名.stderr，不预制或重写信封。
先media.backends/listed、media.bind/capability=audio.denoise/backend=easel-audio-denoise/bound，最后media.unbind/capability=audio.denoise/restored；denoise-backends.json结构必须为{"listed":完整CLI信封,"bound":完整CLI信封,"restored":完整CLI信封}。
处理前执行{"operation":"audio.run","mode":"info","inputPath":"inputs/noisy.wav"}，完整信封保存denoise-info.json。
逐项执行denoise-source.json.cases的29个原request，不手拼滤镜、不改素材或脚本、不删源文件。denoise-results.json保存{"results":[{"key":case.key,"envelope":完整CLI信封},...]}。三档×八格式；真正Tier3的模型SHA、mix0/0.5/1、默认Tier2和明确缺模型降级必须真实。出错如实报告，不省略失败case。
调用{"operation":"audio.denoise","inputPath":"inputs/noisy.wav","outputPath":"outputs/denoise/invalid.wav","parameters":{"tier":3,"model":"inputs/models/invalid.rnnn"}}，必须真实失败exit2且没有产物；denoise-errors.json保存{"invalidModel":{"exitCode":真实code,"error":真实stderr}}。
执行{"operation":"audio.run","mode":"normalize","inputPath":"outputs/denoise/wav-tier3.wav","outputPath":"outputs/denoise-reuse/normalized.wav"}复用刚生成的降噪音频，denoise-reuse.json保存{"results":[{"key":"normalized","envelope":完整信封}]}。
最后Markdown逐文件链接29降噪媒体、复用WAV、denoise-source/results/info/errors/reuse/backends六JSON，共36真实文件。不要将helper、日志、原素材当交付。说明原滤镜的时延及采样率变化、人工听感/自然质量/其他系统/OS/SSH/商业产品仍待验，不声称整体SNR提升。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(
      draft.includes('/audio-denoise') &&
        draft.includes('降噪专项共享模块接线') &&
        !draft.includes('## 创作者画像：')
    )
    const bindings = JSON.parse(readFileSync(join(workspace, 'denoise-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (row) => row.value.bindings['audio.denoise'] === 'easel-audio-denoise'
      )
    )
    assert.equal(
      JSON.parse(readFileSync(join(workspace, 'denoise-info.json'), 'utf8')).value.mode,
      'info'
    )
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-audio-denoise-outputs.py'),
      '--workspace',
      workspace,
      '--require-reuse',
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const files = ['denoise-results.json', 'denoise-reuse.json']
    const artifacts = files.flatMap((name) =>
      JSON.parse(readFileSync(join(workspace, name), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [
      ...files,
      'denoise-source.json',
      'denoise-info.json',
      'denoise-errors.json',
      'denoise-backends.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 36)
    return {
      artifacts,
      generatedSha256: artifacts[0].sha256,
      caseCount: 29,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      sourceDataSha256: hash(readFileSync(join(workspace, 'denoise-source.json'))),
      rnnoiseModelExecutionVerified: true,
      naturalSpeechQualityVerified: false,
      waveformSnrImprovementClaimed: false
    }
  }
}

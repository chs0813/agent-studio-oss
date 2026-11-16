import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const chromaKeyScenario = {
  name: 'green-screen',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'green-screen',
    input:
      '按chromakey-source.json的明确前景、四选一背景和原参数生成31抠像成片，保留原素材并真实复用成片裁剪和音频归一化；从前景继承画幅。',
    reference: '绿幕抠像共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-chromakey-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'chromakey-bridge.json'),
      JSON.stringify({
        python,
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        toolEnvironment: Object.fromEntries(
          ['VIDEO', 'AUDIO']
            .flatMap((namespace) =>
              ['FFMPEG', 'FFPROBE'].map((name) => [
                `ORCA_EASEL_${namespace}_${name}`,
                process.env[`ORCA_EASEL_${namespace}_${name}`]
              ])
            )
            .filter(([, value]) => value)
        )
      })
    )
  },
  prompt(workspace) {
    return `工作区${shellQuote(workspace)}，完整读取prepared-skill-task.md、chromakey-source.json与chromakey-bridge.json；合成颜色/音乐不是自然业务质量证据，priorProducers是此前真实配音和相册视频产物。
用bridge.json指定python运行bridge --workspace当前工作区，stdin JSON。子进程env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。不安装、不联网、不新建Agent、不改变配置、不得改输入。
先CLI media.backends，再media.bind/capability=chromakey.run/backend=easel-chromakey，最后media.unbind/capability=chromakey.run；chromakey-backends.json保存listed/bound/restored三份完整实际stdout JSON信封。
真实用easel_chromakey宿主工具mode=selftest；chromakey-queries.json保存selftest完整实际宿主返回信封。内部自检临时片不算交付。
逐项使用easel_chromakey执行source.cases的31个request（仅移除operation），完整宿主返回原JSON信封写outputs/chromakey-call-logs/<key>.json；chromakey-results.json保存{"results":[{"key":case.key,"envelope":完整真实JSON信封},...]}。宿主返回若是JSON字符串，解码其原始对象，不更改值，不预制/重写字段。保留原实际foreground音轨/背景/阈值和时长，不能预制结果。
用CLI真实复用刚生成outputs/chromakey/color-blue.mp4：{"operation":"video.run","mode":"cut","inputPath":"outputs/chromakey/color-blue.mp4","outputPath":"outputs/chromakey-reuse/cut.mp4","parameters":{"start":0.4,"end":1.6,"reencode":true}}；随后{"operation":"audio.run","mode":"normalize","inputPath":"outputs/chromakey/prior-voiceover.mp4","outputPath":"outputs/chromakey-reuse/normalized.wav"}。chromakey-reuse.json保存{"results":[{"key":"cut","envelope":完整实际信封},{"key":"normalized","envelope":完整实际信封}]}，不能换成别的媒体。CLI每份stdout保存在outputs/chromakey-cli-logs对应名称.stdout。
保持31个视频、2个复用媒体，source/results/queries/backends/reuse五JSON的首次最终写入后不修改；最终Markdown逐文件链接38个正式文件。bridge、原始call日志、draft、自检临时片不计正式交付。说明原脚本/四背景/颜色与蓝幕主体保持/溢色通道/背景循环/实际producer复用与局限；SSH/其他Agent和平台/生产/自然质量尚待验收。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/green-screen') && draft.includes('绿幕抠像共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'chromakey-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (row) => row.value.bindings['chromakey.run'] === 'easel-chromakey'
      )
    )
    const queries = JSON.parse(readFileSync(join(workspace, 'chromakey-queries.json'), 'utf8'))
    assert.equal(queries.value.mode, 'selftest')
    assert(queries.value.originalReport.includes('selftest 全部通过'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-chromakey-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['chromakey-results.json', 'chromakey-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [
      'chromakey-source.json',
      'chromakey-results.json',
      'chromakey-queries.json',
      'chromakey-backends.json',
      'chromakey-reuse.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 38)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualChromaPixelsAndForegroundAudioVerified: true,
      realPriorProducerReuseVerified: true,
      naturalCameraQualityVerified: false
    }
  }
}

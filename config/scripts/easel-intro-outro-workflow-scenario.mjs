import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const introOutroScenario = {
  name: 'video-intro-outro',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'video-intro-outro',
    input:
      '按intro-outro-source.json明确生成35张片头片尾卡片或拼接成片，保留输入并真实复用成片裁剪和实际配音轨归一化。',
    reference: '片头片尾共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-intro-outro-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'intro-outro-bridge.json'),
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
    return `工作区${shellQuote(workspace)}，完整读取prepared-skill-task.md、intro-outro-source.json与intro-outro-bridge.json；合成颜色卡片不是自然创作质量证据，priorProducers是此前实际绿幕和配音视频产物。
用bridge.json指定python运行bridge --workspace当前工作区，stdin JSON。子进程env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。不安装、不联网、不新建Agent、不改变配置、不改输入。
先CLI media.backends，再media.bind/capability=introoutro.run/backend=easel-intro-outro，最后media.unbind/capability=introoutro.run；intro-outro-backends.json保存listed/bound/restored三份完整实际stdout JSON信封。
真实用easel_intro_outro宿主工具mode=selftest；intro-outro-queries.json直接保存完整实际宿主返回信封，不额外包装。内部自检临时片不计交付。
逐项按source.cases顺序使用easel_intro_outro执行35个request（仅移除operation），完整宿主返回原JSON信封写outputs/intro-outro-call-logs/<key>.json；intro-outro-results.json保存{"results":[{"key":case.key,"envelope":完整真实JSON信封},...]}。若返回JSON字符串，解码原对象，不更改字段值，不预制/重写信封。前20个card是后续attach实际输入，顺序保留。
用CLI真实复用刚生成outputs/intro-outro/transition-none.mp4：{"operation":"video.run","mode":"cut","inputPath":"outputs/intro-outro/transition-none.mp4","outputPath":"outputs/intro-outro-reuse/cut.mp4","parameters":{"start":1.4,"end":2.6,"reencode":true}}；随后{"operation":"audio.run","mode":"normalize","inputPath":"outputs/intro-outro/prior-voiceover.mp4","outputPath":"outputs/intro-outro-reuse/normalized.wav"}。intro-outro-reuse.json保存{"results":[{"key":"cut","envelope":完整实际信封},{"key":"normalized","envelope":完整实际信封}]}，不换媒体。CLI每份stdout写outputs/intro-outro-cli-logs对应名称.stdout。
保持35个视频、2个复用媒体和source/results/queries/backends/reuse五JSON第一次最终写入后不修改；最终Markdown逐文件链接42个正式文件。bridge、call日志、驱动、draft、自检临时片不计正式交付，不链接这些额外文件。说明原脚本/三背景/真实透明logo/文字/font/七转场/原归一化/实际producer和下游复用及局限；其他Agent/平台/SSH/自然质量/生产未验收。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/video-intro-outro') && draft.includes('片头片尾共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'intro-outro-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (row) => row.value.bindings['introoutro.run'] === 'easel-intro-outro'
      )
    )
    const query = JSON.parse(readFileSync(join(workspace, 'intro-outro-queries.json'), 'utf8'))
    assert.equal(query.value.mode, 'selftest')
    assert(query.value.originalReport.includes('selftest 全部通过'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-intro-outro-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['intro-outro-results.json', 'intro-outro-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [
      'intro-outro-source.json',
      'intro-outro-results.json',
      'intro-outro-queries.json',
      'intro-outro-backends.json',
      'intro-outro-reuse.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 42)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualCardsFramesAndMainAudioVerified: true,
      actualPriorProducerReuseVerified: true,
      naturalCreativeQualityVerified: false
    }
  }
}

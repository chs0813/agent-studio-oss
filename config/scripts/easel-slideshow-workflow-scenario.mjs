import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const slideshowScenario = {
  name: 'slideshow-video',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'slideshow-video',
    input:
      '按slideshow-source.json的明确画幅和原参数生成29相册成片，保留原素材并真实复用成片裁剪和音频归一化；无需猜画幅。',
    reference: '图片相册共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-slideshow-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'slideshow-bridge.json'),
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
    return `工作区${shellQuote(workspace)}，完整读取prepared-skill-task.md、slideshow-source.json与slideshow-bridge.json；合成颜色/音乐不是自然业务质量证据，priorProducer是此前真实配音产物。
用bridge.json指定python运行bridge --workspace当前工作区，stdin JSON。子进程env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。不安装、不联网、不新建Agent、不改变配置、不得改输入。
先CLI media.backends，再media.bind/capability=slideshow.run/backend=easel-slideshow，最后media.unbind/capability=slideshow.run；slideshow-backends.json保存listed/bound/restored三份完整实际stdout JSON信封。
真实用easel_slideshow宿主工具mode=selftest；slideshow-queries.json保存selftest完整实际宿主返回信封。内部自检临时片不算交付。
逐项使用easel_slideshow执行source.cases的29个request（仅移除operation），完整宿主返回原JSON信封写outputs/slideshow-call-logs/<key>.json；slideshow-results.json保存{"results":[{"key":case.key,"envelope":完整真实JSON信封},...]}。宿主返回若是JSON字符串，解码其原始对象，不更改值，不预制/重写字段。保留原实际字幕/BGM/转场和时长，不能预制结果。
用CLI真实复用刚生成outputs/slideshow/transition-none.mp4：{"operation":"video.run","mode":"cut","inputPath":"outputs/slideshow/transition-none.mp4","outputPath":"outputs/slideshow-reuse/cut.mp4","parameters":{"start":0.5,"end":1.5,"reencode":true}}；随后{"operation":"audio.run","mode":"normalize","inputPath":"outputs/slideshow/bgm-loop-fade.mp4","outputPath":"outputs/slideshow-reuse/normalized.wav"}。slideshow-reuse.json保存{"results":[{"key":"cut","envelope":完整实际信封},{"key":"normalized","envelope":完整实际信封}]}，不能换成别的媒体。CLI每份stdout保存在outputs/slideshow-cli-logs对应名称.stdout。
保持29个视频、2个复用媒体，source/results/queries/backends/reuse五JSON的首次最终写入后不修改；最终Markdown逐文件链接36个正式文件。bridge、原始call日志、draft、自检临时片不计正式交付。说明原脚本/10转场/KenBurns/目录/字体/字幕/BGM循环与淡出/实际producer复用与局限；SSH/其他Agent和平台/生产/自然质量尚待验收。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/slideshow-video') && draft.includes('图片相册共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'slideshow-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (row) => row.value.bindings['slideshow.run'] === 'easel-slideshow'
      )
    )
    const queries = JSON.parse(readFileSync(join(workspace, 'slideshow-queries.json'), 'utf8'))
    assert(queries.selftest.value.originalReport.includes('selftest 全部通过'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-slideshow-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['slideshow-results.json', 'slideshow-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [
      'slideshow-source.json',
      'slideshow-results.json',
      'slideshow-queries.json',
      'slideshow-backends.json',
      'slideshow-reuse.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 36)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualTransitionsFramesAndAudioVerified: true,
      realPriorProducerReuseVerified: true,
      naturalMusicQualityVerified: false
    }
  }
}

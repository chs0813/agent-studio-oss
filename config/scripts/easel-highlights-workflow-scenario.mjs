import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { verifyCurrentArtifactRefs } from './easel-workflow-artifact-refs.mjs'

export const highlightsScenario = {
  name: 'video-highlights',
  verifyArtifactRefs: verifyCurrentArtifactRefs,
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'video-highlights',
    input:
      '按highlights-source.json执行19项真实候选/切片请求：两处能量峰、默认参数、显式或文件清单、留白/边界/跳过、无音轨、七画幅和三策略、复用既有生产产物；再复用本批切片裁剪与音频归一化。',
    reference: '高光切片共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-highlights-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'highlights-bridge.json'),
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
    return `工作区${shellQuote(workspace)}，完整读取prepared-skill-task.md、highlights-source.json、highlights-bridge.json。合成测试源用于时间轴/能量验证，不能声称自然直播质量；priorProducers是此前真实宿主验收产物，保持全部输入不变。
用bridge.json指定python运行bridge --workspace当前工作区，stdin JSON。子进程env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。不安装、不联网、不新建Agent、不改变配置。
先CLI media.backends，再media.bind/capability=highlights.run/backend=easel-highlights，最后media.unbind/capability=highlights.run；highlights-backends.json保存listed/bound/restored三份完整实际stdout JSON信封，每份stdout保存outputs/highlights-cli-logs对应名称.stdout。
真实使用easel_highlights宿主工具mode=selftest；highlights-queries.json保存完整实际返回信封，自检内部临时媒体不计正式交付。
每次原生工具返回都用text()输出完整真实JSON信封以留下宿主结果证据，不只打印摘要。若返回字符串或文本包装，先在内存里json解析，确认workspace/module/value，再写正式信封文件。不得先写包装后覆盖解析结果；原始包装草稿只能新建.draft文件。正式JSON和call日志一律用独占新建方式写入（Python open(...,"x")），首次写入后禁止再编辑、格式化或改缩进，否则引用SHA会过期，验收直接失败。
依序使用easel_highlights执行source.cases的19个request（仅移除operation）。candidate-reuse必须读本批实际energy-two.json，不能预制候选或绕过工具。完整实际宿主返回原JSON写outputs/highlights-call-logs/<key>.json；highlights-results.json保存{"results":[{"key":case.key,"envelope":完整实际信封}]}；原源码、SHA、runtime、执行命令、候选/清单/源文件证据全部保留，不手填成功状态。
使用CLI真实复用outputs/highlights/candidate-reuse/highlight_01.mp4，operation=video.run、mode=cut、outputPath=outputs/highlights-reuse/cut.mp4、parameters={start:0.1,end:0.5,reencode:true}；再operation=audio.run、mode=normalize、inputPath=outputs/highlights/prior-voiceover/highlight_01.mp4、outputPath=outputs/highlights-reuse/normalized.wav。highlights-reuse.json保存{"results":[{"key":"cut","envelope":完整实际信封},{"key":"normalized","envelope":完整实际信封}]}；每份CLI实际stdout保存outputs/highlights-cli-logs，不换成别的媒体。
首次最终写入后不改39个候选/切片/清单产物、2个复用媒体和source/results/queries/backends/reuse五JSON。最终Markdown逐文件链接46个正式文件；bridge、call日志、draft、自检临时媒体不计正式交付。说明能量峰不是语义选段，原脚本无字幕参数，ASR/字幕/自然质量、SSH/其他Agent/平台/生产仍待验收。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/video-highlights') && draft.includes('高光切片共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'highlights-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (row) => row.value.bindings['highlights.run'] === 'easel-highlights'
      )
    )
    const queries = JSON.parse(readFileSync(join(workspace, 'highlights-queries.json'), 'utf8'))
    assert.equal(queries.value.mode, 'selftest')
    assert(queries.value.originalReport.includes('selftest 全部通过'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-highlights-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['highlights-results.json', 'highlights-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [
      'highlights-source.json',
      'highlights-results.json',
      'highlights-queries.json',
      'highlights-backends.json',
      'highlights-reuse.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 46)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualEnergyTimelineAndClipOutputsVerified: true,
      realPriorProducerReuseVerified: true,
      naturalLiveQualityVerified: false
    }
  }
}

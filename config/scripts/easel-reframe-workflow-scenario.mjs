import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const reframeScenario = {
  name: 'video-reframe',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'video-reframe',
    input:
      '按reframe-source.json的明确视频、七画幅、三策略和原参数生成36画幅转换成片，保留原素材并真实复用成片裁剪和音频归一化；按原比例和长轴导出或显式size偶数舍入。',
    reference: '画幅转换共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-reframe-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'reframe-bridge.json'),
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
    return `工作区${shellQuote(workspace)}，完整读取prepared-skill-task.md、reframe-source.json与reframe-bridge.json；合成颜色/音乐不是自然业务质量证据，priorProducers是此前真实配音和相册视频产物。
用bridge.json指定python运行bridge --workspace当前工作区，stdin JSON。子进程env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。不安装、不联网、不新建Agent、不改变配置、不得改输入。
先CLI media.backends，再media.bind/capability=reframe.run/backend=easel-reframe，最后media.unbind/capability=reframe.run；reframe-backends.json保存listed/bound/restored三份完整实际stdout JSON信封。
真实用easel_reframe宿主工具mode=selftest；reframe-queries.json保存selftest完整实际宿主返回信封。内部自检临时片不算交付。
逐项使用easel_reframe执行source.cases的36个request（仅移除operation），完整宿主返回原JSON信封写outputs/reframe-call-logs/<key>.json；reframe-results.json保存{"results":[{"key":case.key,"envelope":完整真实JSON信封},...]}。宿主返回若是JSON字符串，解码其原始对象，不更改值，不预制/重写字段。保留原实际source复制音轨/比例/焦点和时长，不能预制结果。
用CLI真实复用刚生成outputs/reframe/crop-9x16.mp4：{"operation":"video.run","mode":"cut","inputPath":"outputs/reframe/crop-9x16.mp4","outputPath":"outputs/reframe-reuse/cut.mp4","parameters":{"start":0.2,"end":0.8,"reencode":true}}；随后{"operation":"audio.run","mode":"normalize","inputPath":"outputs/reframe/prior-voiceover.mp4","outputPath":"outputs/reframe-reuse/normalized.wav"}。reframe-reuse.json保存{"results":[{"key":"cut","envelope":完整实际信封},{"key":"normalized","envelope":完整实际信封}]}，不能换成别的媒体。CLI每份stdout保存在outputs/reframe-cli-logs对应名称.stdout。
保持36个视频、2个复用媒体，source/results/queries/backends/reuse五JSON的首次最终写入后不修改；最终Markdown逐文件链接43个正式文件。bridge、原始call日志、draft、自检临时片不计正式交付。说明原脚本/七画幅/模糊完整画面/裁切焦点/实际人脸最大候选及中位采样/无脸回退/音频包复制/实际producer复用与局限；SSH/其他Agent和平台/生产/自然质量尚待验收。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/video-reframe') && draft.includes('画幅转换共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'reframe-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every((row) => row.value.bindings['reframe.run'] === 'easel-reframe')
    )
    const queries = JSON.parse(readFileSync(join(workspace, 'reframe-queries.json'), 'utf8'))
    assert.equal(queries.value.mode, 'selftest')
    assert(queries.value.originalReport.includes('selftest 全部通过'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-reframe-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['reframe-results.json', 'reframe-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [
      'reframe-source.json',
      'reframe-results.json',
      'reframe-queries.json',
      'reframe-backends.json',
      'reframe-reuse.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 43)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualReframeGeometryAndCopiedAudioVerified: true,
      realPriorProducerReuseVerified: true,
      naturalCameraQualityVerified: false
    }
  }
}

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const beatSyncScenario = {
  name: 'beat-sync-video',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'beat-sync-video',
    input:
      '按beatsync-source.json的明确画幅和原参数生成18卡点成片，保留原素材并真实复用成片裁剪和音频归一化；无需猜画幅。',
    reference: '节拍同步共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-beatsync-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'beatsync-bridge.json'),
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
    return `工作区${shellQuote(workspace)}，完整读取prepared-skill-task.md、beatsync-source.json与beatsync-bridge.json；测试节拍非自然音乐质量或收益证据，priorProducers是之前真实产物。
用bridge.json指定python运行bridge --workspace当前工作区，stdin JSON。子进程env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。不安装、不联网、不新建Agent、不改变配置、不得改输入。
先CLI media.backends，再media.bind/capability=beatsync.run/backend=easel-beatsync，最后media.unbind/capability=beatsync.run；beatsync-backends.json保存listed/bound/restored三份完整实际stdout JSON信封。
真实用easel_beatsync宿主工具先mode=beats/musicPath=inputs/pulses.wav，再mode=selftest；beatsync-queries.json保存beats/selftest两份完整实际宿主返回信封。内部自检临时片不算交付。
逐项使用easel_beatsync执行source.cases的18个request（仅移除operation），完整宿主返回原JSON信封写outputs/beatsync-call-logs/<key>.json；beatsync-results.json保存{"results":[{"key":case.key,"envelope":完整真实JSON信封},...]}。宿主返回若是JSON字符串，解码其原始对象，不更改值，不预制/重写字段。检测fallback真实保留，不能把静音说成真实拍点。
用CLI真实复用刚生成outputs/beatsync/none-every2.mp4：{"operation":"video.run","mode":"cut","inputPath":"outputs/beatsync/none-every2.mp4","outputPath":"outputs/beatsync-reuse/cut.mp4","parameters":{"start":0.5,"end":2.5,"reencode":true}}；随后{"operation":"audio.run","mode":"normalize","inputPath":"outputs/beatsync/none-every2.mp4","outputPath":"outputs/beatsync-reuse/normalized.wav"}。beatsync-reuse.json保存{"results":[{"key":"cut","envelope":完整实际信封},{"key":"normalized","envelope":完整实际信封}]}，不能换成别的媒体。CLI每份stdout保存在outputs/beatsync-cli-logs对应名称.stdout。
保持18个视频、2个复用媒体，source/results/queries/backends/reuse五JSON的首次最终写入后不修改；最终Markdown逐文件链接25个正式文件。bridge、原始call日志、draft、自检临时片不计正式交付。说明原脚本/检测/三特效/目录/短片循环/前置区间/实际producer复用与局限；SSH/其他Agent和平台/生产/自然质量尚待验收。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/beat-sync-video') && draft.includes('节拍同步共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'beatsync-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (row) => row.value.bindings['beatsync.run'] === 'easel-beatsync'
      )
    )
    const queries = JSON.parse(readFileSync(join(workspace, 'beatsync-queries.json'), 'utf8'))
    assert.equal(queries.beats.value.usedFallback, false)
    assert(queries.selftest.value.originalReport.includes('selftest 全部通过'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-beatsync-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['beatsync-results.json', 'beatsync-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [
      'beatsync-source.json',
      'beatsync-results.json',
      'beatsync-queries.json',
      'beatsync-backends.json',
      'beatsync-reuse.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 25)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualDetectedBeatsAndFramesVerified: true,
      realPriorProducerReuseVerified: true,
      naturalMusicQualityVerified: false
    }
  }
}

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { verifyCurrentArtifactRefs } from './easel-workflow-artifact-refs.mjs'
export const asrScenario = {
  name: 'auto-subtitle',
  verifyArtifactRefs: verifyCurrentArtifactRefs,
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'auto-subtitle',
    input:
      '按asr-source.json真实转录全部音频/视频，四种字幕格式、语言、断行、分辨率、静音和既有配音复用；按宿主实际能力烧录字幕。',
    reference: '自动字幕共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [resolve('tests/tools/easel-asr-fixtures.py'), '--workspace', workspace])
    const variables = [
      'ORCA_EASEL_VIDEO_FFMPEG',
      'ORCA_EASEL_VIDEO_FFPROBE',
      'ORCA_EASEL_AUDIO_FFMPEG',
      'ORCA_EASEL_AUDIO_FFPROBE',
      'ORCA_EASEL_ASR_MODEL_BASE'
    ]
    writeFileSync(
      join(workspace, 'asr-bridge.json'),
      JSON.stringify({
        python,
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        toolEnvironment: Object.fromEntries(
          variables.filter((n) => process.env[n]).map((n) => [n, process.env[n]])
        )
      })
    )
  },
  prompt(workspace) {
    return `工作区${shellQuote(workspace)}。完整读取prepared-skill-task.md、asr-source.json、asr-bridge.json。输入为真实此前TTS/配音产物，新增视频只供尺寸验证；保持输入、模型和配置不变。不安装、不下载、不新建Agent。默认base可能识别错字，不能宣称完美准确或自然质量已验。
每次原生工具返回都text()输出完整真实JSON信封，保留宿主结果历史。返回若为字符串包装，先内存解码，再写正式JSON。正式JSON和日志使用独占新建open(...,"x")，写后不可格式化/覆盖/修改；原始包装草稿另写.draft。禁止伪造cues/时间轴/成功状态。
先用bridge配置的python运行bridge --workspace当前工作区，stdin JSON，子进程env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。先media.backends，再media.bind/capability=asr.run/backend=easel-faster-whisper，最后media.unbind/capability=asr.run。asr-backends.json最终保存listed/bound/restored三份实际stdout完整信封，每份实际stdout保存outputs/asr-cli-logs/<名称>.stdout。
原生easel_asr实际mode=info和mode=selftest，asr-queries.json最终保存{"info":真实完整信封,"selftest":真实完整信封}。真实在线自检只有成功才报告通过，临时文件不计交付。
依序原生easel_asr执行source.cases全部request（只去operation），每条完整实际返回用独占新建写outputs/asr-call-logs/<key>.json。asr-results.json最终保存{"results":[{"key":case.key,"envelope":实际完整信封}]}。silence应no_speech无文件，不能补空字幕。hardBurnAvailable=false时不得换成drawtext、假造烧录文件或声称通过；只说明FFmpeg缺libass仍待验。
实际读取outputs/asr/audio.txt，把原识别文字加Markdown标题独占新建写inputs/asr-summary.md，再用真实CLI operation=documents.convert/inputPath=inputs/asr-summary.md/outputPath=outputs/asr-reuse/transcript.html/format=html。实际stdout保存outputs/asr-cli-logs/document.stdout；asr-reuse.json最终保存{"results":[{"key":"document","envelope":实际stdout信封}]}。若source.hardBurnAvailable=true，再真实CLI video.run/mode=cut/inputPath=outputs/asr/burn-ass.mp4/outputPath=outputs/asr-reuse/cut.mp4/parameters={start:0.1,end:1.5,reencode:true}，把实际信封作为key=cut追加到内存results，再首次最终写asr-reuse.json，stdout保存cut.stdout。
最终Markdown逐文件链接所有正式字幕/烧录/复用文件和asr-source/results/queries/backends/reuse五JSON。每个本地链接必须使用工作区绝对路径，例如[SRT](${workspace}/outputs/asr/audio.srt)，相对链接无法登记ArtifactRef；只链接正式交付，不链接输入Markdown。日志、bridge、draft、selftest临时文件不计正式交付。首次写入后不改产物及JSON，否则引用验收失败。说明真实base识别文本与已知原文差异、时间轴来自实际模型、原长段会按字符比例拆分。SSH/其他Agent/平台/自然质量仍待验。`
  },
  verify(workspace) {
    const task = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(task.includes('/auto-subtitle') && task.includes('自动字幕共享模块接线'))
    const queries = JSON.parse(readFileSync(join(workspace, 'asr-queries.json'), 'utf8'))
    assert.equal(queries.info.value.mode, 'info')
    assert(queries.info.value.modelAvailability.base.ready)
    assert.equal(queries.selftest.value.mode, 'selftest')
    assert.equal(queries.selftest.value.status, 'passed')
    assert(queries.selftest.value.originalReport.includes('[PASS]'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'asr-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every((r) => r.value.bindings['asr.run'] === 'easel-faster-whisper')
    )
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-asr-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const source = JSON.parse(readFileSync(join(workspace, 'asr-source.json'), 'utf8'))
    const artifacts = ['asr-results.json', 'asr-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        (row.envelope.value.artifacts ?? [row.envelope.value.file]).map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    const transcript = readFileSync(join(workspace, 'outputs/asr/audio.txt'), 'utf8').trim()
    assert(
      readFileSync(join(workspace, 'outputs/asr-reuse/transcript.html'), 'utf8')
        .replace(/<br\s*\/?>\s*/g, '\n')
        .includes(transcript)
    )
    for (const name of [
      'asr-source.json',
      'asr-results.json',
      'asr-queries.json',
      'asr-backends.json',
      'asr-reuse.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, source.hardBurnAvailable ? 20 : 17)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualTimedTranscriptionVerified: true,
      transcriptDocumentReuseVerified: true,
      hardBurnVerified: source.hardBurnAvailable,
      naturalQualityVerified: false
    }
  }
}

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { verifyCurrentArtifactRefs } from './easel-workflow-artifact-refs.mjs'
export const chaptersScenario = {
  name: 'video-chapters',
  verifyArtifactRefs: verifyCurrentArtifactRefs,
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'video-chapters',
    input:
      '为191秒真实合成教程视频生成3章目录，话题按实际ASR内容转折划分；验证YouTube/B站/通用三种目录交付并实际复用文档。',
    reference: '视频章节共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(
      python,
      [resolve('tests/tools/easel-chapters-fixtures.py'), '--workspace', workspace],
      { timeout: 480000 }
    )
    const names = [
      'ORCA_EASEL_VIDEO_FFMPEG',
      'ORCA_EASEL_VIDEO_FFPROBE',
      'ORCA_EASEL_ASR_MODEL_BASE'
    ]
    writeFileSync(
      join(workspace, 'chapters-bridge.json'),
      JSON.stringify({
        python,
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        toolEnvironment: Object.fromEntries(
          names.filter((n) => process.env[n]).map((n) => [n, process.env[n]])
        )
      })
    )
  },
  prompt(workspace) {
    return `工作区${shellQuote(workspace)}。完整读取prepared-skill-task.md、chapters-source.json、chapters-bridge.json。本输入为现有TTS owner实际合成三个公开教程话题后构建的191秒视频，带真实语音和间歇。不是自然内容质量验收。禁止安装/下载/新建Agent/换输入和模型配置。
每次原生工具返回必须text()输出完整真实JSON信封，保留宿主工具历史。返回字符串包装先内存解码；正式JSON和日志独占新建open(...,"x")，不得修改/格式化/覆盖。不得伪造转录、章节时间、状态。
真实原生easel_asr mode=info，然后mode=transcribe/inputPath=source.videoPath/format=json/language=zh/outputPath=outputs/chapters-asr/transcript.json。实际完整信封保存chapters-asr.json={"info":信封,"transcribe":信封}，每次实际信封另保存outputs/chapters-call-logs/asr-info/asr-transcribe.json。不可使用knownSyntheticText替代识别结果。必须实际读取transcript.json的segments，保留所有识别错字。
由你按实际转录的话题转折划分3章：录音降噪、配乐混音、字幕核验。首章0；后两章选取实际话题开始的segment.start，不能直接抄source的placedStart或均匀切分。标题用6-16字中文说明看点，不用第一部分类空名；每章包括最后一章至少10秒。你首次独占新建chapters-plan.json=[{start:0,title:章节名},...]，仅依实际ASR时间选择。
用bridge配置python执行bridge --workspace当前工作区，stdin JSON，env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}；依序实际CLI media.backends、media.bind/capability=chapters.write/backend=easel-chapters、media.unbind/capability=chapters.write，实际stdout保存outputs/chapters-cli-logs/listed/bound/restored.stdout，chapters-backends.json最终保存{"listed":完整信封,"bound":完整信封,"restored":完整信封}。
依序原生easel_chapters inputPath=source.videoPath/transcriptPath=outputs/chapters-asr/transcript.json/chapters=你的实际plan/platform=youtube,bilibili,general分别执行/topic=chapters-<platform>。全部实际信封保存chapters-results.json={"results":[{"key":platform,"envelope":真实信封},...]}；每次实际返回另独占保存outputs/chapters-call-logs/<platform>.json。产物每平台chapters.txt/chapters.json/transcript.txt，不改原ASR。
实际读取outputs/chapters-youtube/chapters.txt，加Markdown标题写inputs/chapter-summary.md；真实CLI documents.convert/inputPath=inputs/chapter-summary.md/outputPath=outputs/chapters-reuse/directory.html/format=html；实际stdout保存outputs/chapters-cli-logs/document.stdout，chapters-reuse.json={"results":[{"key":"document","envelope":实际stdout完整信封}]}，文件在value.file。
最终Markdown逐文件绝对路径链接3平台9文件、真实ASR transcript.json、directory.html、chapters-plan.json及chapters-source/asr/results/backends/reuse五JSON，共17正式文件。例如[YouTube目录](${workspace}/outputs/chapters-youtube/chapters.txt)。不链接输入、fixture配音、日志、bridge和草稿。初次写后不修改否则引用过期。说明真实章节时间及识别错字，这是合成业务链，平台发布和章节激活、自然质量、其他Agent/平台/SSH仍未验；此处平台格式不等同已发布。`
  },
  verify(workspace) {
    const task = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(task.includes('/video-chapters') && task.includes('视频章节共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'chapters-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every((r) => r.value.bindings['chapters.write'] === 'easel-chapters')
    )
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-chapters-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['chapters-results.json', 'chapters-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((r) =>
        (r.envelope.value.artifacts ?? [r.envelope.value.file]).map((a) => ({
          path: a.path,
          mediaType: a.mediaType,
          sha256: hash(readFileSync(join(workspace, a.path)))
        }))
      )
    )
    const asr = JSON.parse(readFileSync(join(workspace, 'chapters-asr.json'), 'utf8'))
    for (const a of asr.transcribe.value.artifacts) {
      artifacts.push({
        path: a.path,
        mediaType: a.mediaType,
        sha256: hash(readFileSync(join(workspace, a.path)))
      })
    }
    for (const name of ['plan', 'source', 'asr', 'results', 'backends', 'reuse']) {
      const path = `chapters-${name}.json`
      artifacts.push({
        path,
        mediaType: 'application/json',
        sha256: hash(readFileSync(join(workspace, path)))
      })
    }
    const directory = readFileSync(
      join(workspace, 'outputs/chapters-youtube/chapters.txt'),
      'utf8'
    ).trim()
    assert(
      readFileSync(join(workspace, 'outputs/chapters-reuse/directory.html'), 'utf8')
        .replace(/<br\s*\/?>\s*/g, '\n')
        .includes(directory)
    )
    assert.equal(artifacts.length, 17)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualTimedAsrVerified: true,
      roleTopicBoundariesVerified: true,
      platformActivationVerified: false,
      naturalQualityVerified: false
    }
  }
}

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { verifyCurrentArtifactRefs } from './easel-workflow-artifact-refs.mjs'
export const subtitlesScenario = {
  name: 'subtitle-translate',
  verifyArtifactRefs: verifyCurrentArtifactRefs,
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'subtitle-translate',
    input:
      '把已有真实ASR字幕逐行翻译成English，保留识别错字和时间轴，双语两种上下顺序、三格式转换与构建、真实软字幕挂载并复用文档。',
    reference: '字幕翻译共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-subtitles-fixtures.py'),
      '--workspace',
      workspace
    ])
    const variables = ['ORCA_EASEL_VIDEO_FFMPEG', 'ORCA_EASEL_VIDEO_FFPROBE']
    writeFileSync(
      join(workspace, 'subtitles-bridge.json'),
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
    return `工作区${shellQuote(workspace)}。完整读取prepared-skill-task.md、subtitles-source.json、subtitles-bridge.json。输入是此前真实ASR产物，不能换成已知配音原文或修正识别错字。不安装、不下载、不新建Agent。
每次原生工具返回都text()输出完整真实JSON信封，保留宿主工具历史。若返回字符串包装，先内存解码再写正式JSON。正式JSON、字幕和日志使用独占新建open(...,"x")，写后不覆盖/格式化/修改。禁止伪造cues/时间轴/状态。
用bridge配置python执行bridge --workspace当前工作区，stdin真实JSON，env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。依序真实CLI media.backends、media.bind/capability=subtitles.run/backend=easel-subtitle-ops、media.unbind/capability=subtitles.run；实际stdout分别独占保存outputs/subtitles-cli-logs/listed/bound/restored.stdout，subtitles-backends.json最终保存{"listed":完整信封,"bound":完整信封,"restored":完整信封}。
先原生easel_subtitles执行parse/inputPath=inputs/subtitles/audio.ass、parse/inputPath=inputs/subtitles/alias.ssa、extract/inputPath=inputs/subtitles/audio.srt、selftest。这四次无输出文件，完整真实信封保存subtitles-queries.json键parse/ssa/extract/selftest，实际返回逐次保存outputs/subtitles-call-logs/<query>.json。根据extract实际lines由你逐行翻译为English，每行对应一个原字幕条，保留原识别螃蟹(crab)的含义，不改为旁白。由你独占新建outputs/subtitles/english.txt，确切N行加末尾换行；根据source.goldCues原时间/text和你的译文独占新建outputs/subtitles/cues-en.json，数组每条含idx/start/end/text/trans。这两份是实际Agent创作源，必须最终链接。
依序原生easel_subtitles执行source.cases全部request（只去operation），每条实际完整返回独占保存outputs/subtitles-call-logs/<key>.json。全部返回完成后首次最终写subtitles-results.json={"results":[{"key":case.key,"envelope":实际完整信封}]}。保留源时间轴；ASS双语按原实现每条产生Orig和Trans两事件、固定1920x1080样式，不能宣称自动适配实际视频尺寸。MP4/MKV软字幕需实际执行成功，不能声称字幕已烧入像素。hardBurnAvailable=false时说明缺libass硬字幕待验，不得用其他滤镜替代。
实际读取译文english.txt加Markdown标题独占新建inputs/subtitle-summary.md；真实CLI documents.convert/inputPath=inputs/subtitle-summary.md/outputPath=outputs/subtitles-reuse/english.html/format=html；实际stdout保存outputs/subtitles-cli-logs/document.stdout，subtitles-reuse.json={"results":[{"key":"document","envelope":实际stdout完整信封}]}。文档返回文件在value.file。
最终Markdown逐个链接所有16个cases正式产物、english.txt、cues-en.json、english.html及subtitles-source/results/queries/backends/reuse五个JSON。每个链接必须工作区绝对路径，例如[SRT](${workspace}/outputs/subtitles/orig-top.srt)。共24正式文件；输入、日志、bridge、draft不计交付。首次写入后不修改，避免引用过期。说明是合成测试语音ASR复用与实际Agent翻译，硬字幕、其他平台/Agent、SSH和自然质量待验。`
  },
  verify(workspace) {
    const task = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(task.includes('/subtitle-translate') && task.includes('字幕翻译共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'subtitles-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (r) => r.value.bindings['subtitles.run'] === 'easel-subtitle-ops'
      )
    )
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-subtitles-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['subtitles-results.json', 'subtitles-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((row) =>
        (row.envelope.value.artifacts ?? [row.envelope.value.file]).map((a) => ({
          path: a.path,
          sha256: hash(readFileSync(join(workspace, a.path))),
          mediaType: a.mediaType
        }))
      )
    )
    for (const [path, mediaType] of [
      ['outputs/subtitles/english.txt', 'text/plain'],
      ['outputs/subtitles/cues-en.json', 'application/json'],
      ...['source', 'results', 'queries', 'backends', 'reuse'].map((n) => [
        `subtitles-${n}.json`,
        'application/json'
      ])
    ]) {
      artifacts.push({ path, mediaType, sha256: hash(readFileSync(join(workspace, path))) })
    }
    const english = readFileSync(join(workspace, 'outputs/subtitles/english.txt'), 'utf8').trim()
    assert(
      readFileSync(join(workspace, 'outputs/subtitles-reuse/english.html'), 'utf8')
        .replace(/<br\s*\/?>\s*/g, '\n')
        .includes(english)
    )
    assert.equal(artifacts.length, 24)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      agentAuthoredEnglishVerified: true,
      softSubtitleTracksVerified: true,
      hardBurnVerified: false,
      naturalQualityVerified: false
    }
  }
}

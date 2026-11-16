import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const visualizerScenario = {
  name: 'audio-visualizer',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'audio-visualizer',
    input:
      '画幅已明确授权：按visualizer-source.json各case的640x360横版或360x640竖版，执行15项原音频可视化模式/背景/封面/标题/颜色组合、原自检，并提取刚生成的视频音轨复用。保留素材，不安装、不新建Agent。',
    reference: '音频可视化共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-audio-visualizer-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'visualizer-bridge.json'),
      JSON.stringify({
        python,
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        toolEnvironment: Object.fromEntries(
          ['ORCA_EASEL_VIDEO_FFMPEG', 'ORCA_EASEL_VIDEO_FFPROBE', 'ORCA_EASEL_VISUALIZER_FONT']
            .map((name) => [name, process.env[name]])
            .filter(([, value]) => value)
        )
      })
    )
  },
  prompt(workspace) {
    return `完成原audio-visualizer交付，工作区${shellQuote(workspace)}。
完整读取prepared-skill-task.md、visualizer-source.json、visualizer-bridge.json。用户已明确授权每个case的size；保持原技能未指定画幅须追问的规则，不按平台或Profile默认推断。本轮合成测试不证明自然业务或收益。
用bridge配置的python运行bridge --workspace当前工作区，stdin原JSON request；每次subprocess.run env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。所有20次调用都保存真实完整stdout到outputs/visualizer-cli-logs/<key>.stdout，不预制或重写信封。不安装、不改共享PATH、不读取凭证、不联网、不新建Agent。
先media.backends/listed，再media.bind/capability=audio.visualize/backend=easel-audio-viz/bound，最后media.unbind/capability=audio.visualize/restored；visualizer-backends.json保存三份完整信封。
逐项执行visualizer-source.json.cases中的15个原request，visualizer-results.json保存{"results":[{"key":case.key,"envelope":完整CLI信封},...]}。必须运行原audio_viz.py，不手拼可视化滤镜、换静图/静帧或丢弃音轨。四种模式各横/竖版、封面/背景/标题/颜色和真实前批配音混音素材，保留输入与真实工具/backend/sourceSHA。
执行{"operation":"audio.visualize","mode":"selftest"}，visualizer-queries.json保存{"selftest":完整信封}，原临时自检音视频不计交付。
真实复用刚生成outputs/visualizer/speech-reuse.mp4，用{"operation":"audio.run","mode":"extract","inputPath":"outputs/visualizer/speech-reuse.mp4","outputPath":"outputs/visualizer-reuse/extracted.wav"}；visualizer-reuse.json保存{"results":[{"key":"extracted","envelope":完整信封}]}。不换输入或手造输出。
已存在文件不覆盖，不改原脚本、素材或工作区尺寸请求。缺依赖或原操作失败如实报告，不能省略失败case或用元数据冒充。
最后Markdown逐文件链接15MP4、提取复用WAV及visualizer-source/results/queries/backends/reuse五JSON，共21真实交付文件。不要把helper/bridge/CLI日志/临时自检当交付。说明只验证明确size+配置工具的工程场景，其他Agent/OS/SSH、持久安装、自然质量及其他商业产品待验。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(
      draft.includes('/audio-visualizer') &&
        draft.includes('音频可视化共享模块接线') &&
        draft.includes('未明确画幅须追问')
    )
    assert(!draft.includes('## 创作者画像：'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'visualizer-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every(
        (row) => row.value.bindings['audio.visualize'] === 'easel-audio-viz'
      )
    )
    const query = JSON.parse(readFileSync(join(workspace, 'visualizer-queries.json'), 'utf8'))
      .selftest.value
    assert.equal(query.status, 'passed')
    assert.equal(query.artifacts.length, 0)
    assert(query.originalReport.includes('selftest 全部通过'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-audio-visualizer-outputs.py'),
      '--workspace',
      workspace,
      '--require-reuse',
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const files = ['visualizer-results.json', 'visualizer-reuse.json']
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
      'visualizer-source.json',
      'visualizer-queries.json',
      'visualizer-backends.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 21)
    return {
      artifacts,
      generatedSha256: artifacts[0].sha256,
      caseCount: 15,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      sourceDataSha256: hash(readFileSync(join(workspace, 'visualizer-source.json'))),
      actualFramesAndEmbeddedAudioVerified: true,
      naturalBusinessQualityVerified: false
    }
  }
}

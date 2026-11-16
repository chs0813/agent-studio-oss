/** Actual original ASR and source-video frames, then natural role authoring. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const modules = resolve('resources/plugins/launch/agent-studio.easel/modules')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const topic = '厨房收纳'
const output = `outputs/${topic}`
function call(workspace, request, module = 'content_bridge.py') {
  const result = spawnSync(
    process.env.ORCA_MEDIA_PYTHON ?? 'python3',
    ['-B', join(modules, module), '--workspace', workspace],
    {
      input: JSON.stringify(request),
      encoding: 'utf8',
      timeout: 30_000
    }
  )
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}
const frameHelper = `import json,math,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
plan=json.loads((workspace/'video-article-plan.json').read_text())
number=int(sys.argv[1]);time=float(sys.argv[2])
if not 1<=number<=3 or not math.isfinite(time):raise ValueError('Use scene index and finite seconds')
scene=plan['sceneIntervals'][number-1]
if not scene['start']<time<scene['end']-.05:raise ValueError('Select a clear frame inside this actual source scene')
request={'operation':'video.run','mode':'frame','inputPath':'inputs/source.mp4','outputPath':plan['framePaths'][number-1],'parameters':{'time':time,'width':1080}}
result=subprocess.run([sys.executable,'-B',plan['bridge'],'--workspace',str(workspace)],input=json.dumps(request),text=True,capture_output=True,check=True)
value=json.loads(result.stdout)['value']
with (workspace/'video-frame-calls.jsonl').open('a') as stream:stream.write(json.dumps({'request':request,'result':value},ensure_ascii=False)+'\\n')
print(json.dumps(value,ensure_ascii=False))
`
function frozen(workspace) {
  const plan = JSON.parse(readFileSync(join(workspace, 'video-article-plan.json'), 'utf8'))
  for (const [path, digest] of Object.entries(plan.immutable)) {
    assert.equal(sha(readFileSync(join(workspace, path))), digest)
  }
  for (const resource of plan.resources) {
    assert.equal(sha(readFileSync(resource.path)), resource.sha256)
  }
  return plan
}
export const videoarticleScenario = {
  prepare(workspace) {
    const source = process.env.ORCA_EASEL_ARTICLE_SOURCE_FIXTURE
    assert(source, 'Provide the actual owned source-video fixture')
    const metadata = JSON.parse(readFileSync(join(source, 'source.json'), 'utf8'))
    assert.equal(metadata.syntheticInput, true)
    assert.equal(metadata.sceneIntervals.length, 3)
    mkdirSync(join(workspace, 'inputs'), { recursive: true })
    copyFileSync(join(source, 'source.mp4'), join(workspace, 'inputs/source.mp4'))
    assert.equal(sha(readFileSync(join(workspace, 'inputs/source.mp4'))), metadata.videoSha256)
    const task = call(workspace, {
      operation: 'skills.prepare',
      name: 'video-to-article',
      input: `将inputs/source.mp4的合成厨房收纳讲解复用为通用图文，主题${topic}，配图3张。原输入是隔离合成QA素材，非真人自然口播，不对外发布。`
    }).value
    assert.equal(task.references.length, 2)
    writeFileSync(join(workspace, 'video-article-task.md'), task.prompt)
    writeFileSync(join(workspace, 'video-article-source.json'), JSON.stringify(metadata, null, 2))
    writeFileSync(join(workspace, 'video-article-frames.py'), frameHelper)
    const resources = [
      join(modules, 'vendor/skills/video-to-article/SKILL.md'),
      ...task.references.map((r) =>
        join(modules, 'vendor/shared', r.filename.replace('skills/shared/', ''))
      )
    ].map((path) => ({ path, sha256: sha(readFileSync(path)) }))
    const immutable = Object.fromEntries(
      [
        'inputs/source.mp4',
        'video-article-task.md',
        'video-article-source.json',
        'video-article-frames.py'
      ].map((path) => [path, sha(readFileSync(join(workspace, path)))])
    )
    writeFileSync(
      join(workspace, 'video-article-plan.json'),
      JSON.stringify(
        {
          immutable,
          resources,
          skillSha256: task.skillSha256,
          bridge: join(modules, 'content_bridge.py'),
          sceneIntervals: metadata.sceneIntervals,
          framePaths: [1, 2, 3].map((i) => `${output}/assets/frame-0${i}.jpg`)
        },
        null,
        2
      )
    )
  },
  prompt(workspace) {
    return [
      `工作区${workspace}。完整分段阅读video-article-task.md（含原SKILL与两份共享脚本），执行原视频转文章任务。`,
      'video-article-source.json是实际共享TTS/FFmpeg生成输入的回执；不把隔离合成视频称为真人视频，不修改源、计划、helper或资源。',
      `必须调用原生easel_asr两次，对同一inputs/source.mp4真实transcribe，language=zh、model=base、format=json/txt，outputPath分别${output}/assets/transcript.json和transcript.txt。`,
      '宿主已配置本地模型，不下载/安装模型、不改身份/工作区/后端，不把knownText替代ASR输出。no_speech或失败如实报告；不要捏造成功。',
      '本输入的base转录可能含繁体字和错词。原JSON/TXT不可编辑；文章可根据实际画面或原合成台词勘误，在preparation说明依据和差异。无法核实时才标[听不清]。',
      '自行阅读真实时间轴、转录，并重构通用图文article.md，标题、正文、3个实际内容小标题、要点/金句/标签；去口水，保留讲述者观点，不扩充视频没有的购买/试用/价格/效果事实。',
      `article.md写${output}/article.md，按每个真实内容节点选择配图时间，标注【配图1：xx @ MM:SS】等。请先写文章再抽帧。`,
      '调用video-article-frames.py INDEX SECONDS，由同一宿主Python执行，分别INDEX1/2/3；SECONDS由实际内容/时间轴选择，位于对应实际sceneIntervals中，不能取转场端点。helper只调用真实共享video.run frame并记录原请求/结果。',
      '实际查看三张配图的清晰度与内容；不得生成/复制图片代替抽帧，也不得自己重写模块或helper。',
      `把两条完整真实easel_asr value保存${output}/module-result.json，字段asrResults数组（json先、txt后）；frameResults从实际video-frame-calls.jsonl读出完整result数组，不伪造/省略。`,
      `写${output}/preparation.md：说明是合成验收视频、三节点/抽帧秒数与实际输入/输出SHA，ASR质量和未知内容如实说明，未对外发布。不能声称真人自然质量或可选卡片完成。`,
      '不请求沙箱外、不启动另一编排/Agent或修改原配置；不使用heredoc，只用已有读写与Python参数数组。',
      `完成前核对文章、JSON/TXT转录、3JPEG、module-result.json、preparation.md八个文件真实存在。最终仅链接这八个交付的绝对路径。`
    ].join('\n')
  },
  verify(workspace) {
    const plan = frozen(workspace)
    const result = JSON.parse(readFileSync(join(workspace, `${output}/module-result.json`), 'utf8'))
    assert.equal(result.asrResults.length, 2)
    const native = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse)
      .filter((r) => r.operation === 'asr.run')
    assert.equal(native.length, 2, 'Require actual native ASR calls, not prewritten transcripts')
    for (const [index, value] of result.asrResults.entries()) {
      const calls = native.filter((n) => n.asrRequest.format === ['json', 'txt'][index])
      assert.equal(calls.length, 1)
      assert.deepEqual(value, calls[0].asrResult)
      assert.equal(value.kind, 'asr')
      assert.equal(value.status, 'passed')
      assert.equal(value.speechDetected, true)
      assert.equal(value.format, ['json', 'txt'][index])
      assert.equal(calls[0].asrRequest.inputPath, 'inputs/source.mp4')
      const artifact = value.artifacts[0]
      const bytes = readFileSync(join(workspace, artifact.path))
      assert.equal(artifact.sha256, `sha256:${sha(bytes)}`)
      assert.equal(artifact.bytes, bytes.length)
      assert.equal(value.sources[0].sha256, plan.immutable['inputs/source.mp4'])
      assert.equal(value.runtimeModel.localFilesOnly, true)
      assert.equal(value.runtimeModel.requestedModel, 'base')
    }
    const transcript = JSON.parse(
      readFileSync(join(workspace, `${output}/assets/transcript.json`), 'utf8')
    )
    const txt = readFileSync(join(workspace, `${output}/assets/transcript.txt`), 'utf8')
    assert(transcript.segments.length >= 3)
    assert.equal(transcript.source, join(workspace, 'inputs/source.mp4'))
    assert.equal(
      txt.trim(),
      transcript.segments
        .map((s) => s.text)
        .join('\n')
        .trim()
    )
    const frames = readFileSync(join(workspace, 'video-frame-calls.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse)
    assert.equal(frames.length, 3)
    assert.deepEqual(
      result.frameResults,
      frames.map((f) => f.result)
    )
    for (const [index, { request, result: value }] of frames.entries()) {
      assert.equal(request.operation, 'video.run')
      assert.equal(request.mode, 'frame')
      assert.equal(request.inputPath, 'inputs/source.mp4')
      assert.equal(request.outputPath, plan.framePaths[index])
      assert(
        request.parameters.time > plan.sceneIntervals[index].start &&
          request.parameters.time < plan.sceneIntervals[index].end
      )
      assert.equal(value.mode, 'frame')
      assert(value.artifacts.length === 1 && Object.keys(value.backend.sourceHashes).length > 0)
    }
    const article = readFileSync(join(workspace, `${output}/article.md`), 'utf8')
    assert(article.startsWith('#') && (article.match(/^## /gmu) ?? []).length >= 3)
    for (const i of [1, 2, 3]) {
      assert(article.includes(`配图${i}`))
    }
    for (const word of ['工具', '挂钩', '墙面', '承重']) {
      assert(article.includes(word))
    }
    assert.notEqual(
      article.trim(),
      txt.trim(),
      'Article is a natural rewrite, not copied transcript'
    )
    const brief = readFileSync(join(workspace, `${output}/preparation.md`), 'utf8')
    assert(brief.includes('合成') && brief.includes('未对外发布'))
    const paths = [
      `${output}/article.md`,
      `${output}/assets/transcript.json`,
      `${output}/assets/transcript.txt`,
      ...plan.framePaths,
      `${output}/module-result.json`,
      `${output}/preparation.md`
    ]
    const artifacts = paths.map((path) => {
      const bytes = readFileSync(join(workspace, path))
      assert(bytes.length > 0)
      if (path.endsWith('.jpg')) {
        assert.equal(bytes.readUInt16BE(0), 0xffd8)
        const value = frames.find((f) => f.request.outputPath === path).result.artifacts[0]
        assert.equal(value.sha256, `sha256:${sha(bytes)}`)
      }
      return { path, sha256: sha(bytes), byteLength: bytes.length }
    })
    assert.equal(
      new Set(artifacts.filter((a) => a.path.endsWith('.jpg')).map((a) => a.sha256)).size,
      3
    )
    return {
      generatedSha256: artifacts[0].sha256,
      metadataPath: `${output}/module-result.json`,
      recipe: 'videoarticle',
      artifacts,
      nativeAsrCalls: 2,
      originalFrameCalls: 3,
      sourceSha256: plan.immutable['inputs/source.mp4'],
      resources: plan.resources,
      realUserVideoTested: false,
      naturalAccuracyGuaranteed: false,
      externalPublished: false
    }
  },
  readPersisted(workspace) {
    const before = this.verify(workspace)
    call(workspace, { operation: 'video.run', mode: 'info', inputPath: 'inputs/source.mp4' })
    for (const path of frozen(workspace).framePaths) {
      const result = call(workspace, { operation: 'info', inputPath: path }, 'image_bridge.py')
      assert.equal(result.width, 1080)
      assert.equal(result.format, 'JPEG')
      assert.equal(result.sha256, `sha256:${sha(readFileSync(join(workspace, path)))}`)
    }
    assert.deepEqual(this.verify(workspace), before)
    return {
      freshMediaInfoReads: 4,
      artifactsUnchanged: true,
      transcriptionOrFramesReplayed: false
    }
  }
}

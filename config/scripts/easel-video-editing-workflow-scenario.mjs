import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const videoEditingScenario = {
  name: 'video-editing',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'video-editing',
    input:
      '按原video-editing技能和video-source.json处理工作区合成色块视频、门控音轨、BGM和水印。完成全部42项真实操作，核对画面、声音、时间与链式产物，保留素材。工具由执行宿主配置，不联网或安装。',
    reference: '视频共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [resolve('tests/tools/easel-video-fixtures.py'), '--workspace', workspace])
    writeFileSync(
      join(workspace, 'video-bridge.json'),
      JSON.stringify(
        {
          python,
          bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
          ffmpeg: process.env.ORCA_EASEL_VIDEO_FFMPEG,
          ffprobe: process.env.ORCA_EASEL_VIDEO_FFPROBE
        },
        null,
        2
      )
    )
  },
  prompt(workspace) {
    const config = JSON.parse(readFileSync(join(workspace, 'video-bridge.json'), 'utf8'))
    return `完成原video-editing交付，工作区${shellQuote(workspace)}。素材是合成色块/音轨，不是自然业务认证。
完整读取prepared-skill-task.md、video-source.json、video-bridge.json。用Python ${shellQuote(config.python)}运行JSON CLI ${shellQuote(config.bridge)} --workspace 当前工作区，stdin传request。
每次subprocess.run传env={**os.environ,"ORCA_EASEL_VIDEO_FFMPEG":video-bridge.json.ffmpeg,"ORCA_EASEL_VIDEO_FFPROBE":video-bridge.json.ffprobe}，使用已配置任务工具；不改PATH、不新建Agent、不联网、不安装、不得手拼替代视频滤镜。
先真实调用media.backends和{"operation":"media.bind","capability":"video.run","backend":"easel-video-ops"}，完成后真实media.unbind/capability=video.run。video-backends.json一次保存{"listed":完整CLI信封,"bound":完整CLI信封,"restored":完整CLI信封}。
对inputs/timeline.mp4、second.mp4、different.mp4、silent.mp4分别真实调用{"operation":"video.run","mode":"info","inputPath":对应路径}，video-info.json保存4项完整CLI信封数组。
逐个执行video-source.json.cases中的42个request；真实subprocess.run([...],input=json.dumps(request),text=True,capture_output=True,check=True,env=上述env)。每个完整stdout写outputs/video-cli-logs/<key>.stdout，原信封不可改写。
最后一次保存video-results.json为{"results":[{"key":case.key,"envelope":完整CLI信封},...]}。不得预制、篡改统计或减项，错误如实报告。
范围：copy/精确裁剪两种时间形式、两种拼接、含/无音轨变速、去静音/别名/无静音复制、七种定时中文文字位置、七种pad画幅与crop、JPG/PNG抽帧、GIF、两种压缩、含/无原声BGM、七种水印位置与半透明、cut→aspect→compress真实文件链式复用。
先info决策，保持原parser/脚本，核对inputInfo/outputInfo、runtimeTools、backend、实际命令和SHA/bytes/MIME。原素材不可改；cut的end是绝对结束点，经原duration参数实现。保留font/music/logo和中间输出，不能把输入、空文件、图片或计划冒充视频。
最后Markdown逐文件链接42份实际媒体和video-info.json、video-results.json、video-source.json、video-backends.json，共46文件；不引用stdout日志或临时目录。说明只验证本机配置工具与合成媒体，其他产品/平台/自然业务尚未验收。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/video-editing') && draft.includes('视频共享模块接线'))
    assert(!draft.includes('## 创作者画像：'))
    const info = JSON.parse(readFileSync(join(workspace, 'video-info.json'), 'utf8'))
    assert.equal(info.length, 4)
    assert(info.every((row) => row.value.mode === 'info' && row.value.inputInfo[0].video))
    const bindings = JSON.parse(readFileSync(join(workspace, 'video-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every((row) => row.value.bindings['video.run'] === 'easel-video-ops')
    )
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-video-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const rows = JSON.parse(readFileSync(join(workspace, 'video-results.json'), 'utf8')).results
    assert.equal(rows.length, 42)
    const artifacts = rows
      .flatMap((row) => row.envelope.value.artifacts)
      .map((entry) => ({
        path: entry.path,
        sha256: hash(readFileSync(join(workspace, entry.path))),
        mediaType: entry.mediaType
      }))
    for (const name of [
      'video-info.json',
      'video-results.json',
      'video-source.json',
      'video-backends.json'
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
      caseCount: 42,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      sourceDataSha256: hash(readFileSync(join(workspace, 'video-source.json'))),
      independentPixelsSignalsStreamsVerified: true,
      naturalBusinessUseVerified: false,
      externalReplacementProductVerified: false
    }
  }
}

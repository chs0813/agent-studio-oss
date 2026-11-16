import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { verifyCurrentArtifactRefs } from './easel-workflow-artifact-refs.mjs'
export const dubbingScenario = {
  name: 'multi-voice-dubbing',
  verifyArtifactRefs: verifyCurrentArtifactRefs,
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'multi-voice-dubbing',
    input:
      '按原多角色配音技能实际创建旁白/男主/女主三独立声线与四行公开测试对白，校验选角、计划、实测句间字幕与分镜铺音、无台词动作轨，真实混音并附入视频。Edge只作草稿，不声称真人/云情感/自然口型。',
    reference: '多角色配音共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-dubbing-fixtures.py'),
      '--workspace',
      workspace
    ])
    const names = [
      'ORCA_EASEL_TTS_EDGE',
      'ORCA_EASEL_TTS_FFMPEG',
      'ORCA_EASEL_TTS_FFPROBE',
      'ORCA_EASEL_AUDIO_FFMPEG',
      'ORCA_EASEL_AUDIO_FFPROBE',
      'ORCA_EASEL_VIDEO_FFMPEG',
      'ORCA_EASEL_VIDEO_FFPROBE'
    ]
    writeFileSync(
      join(workspace, 'dubbing-bridge.json'),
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
    return `工作区${shellQuote(workspace)}。完整读prepared-skill-task.md、dubbing-source.json、dubbing-bridge.json。原语音参考/voice-casting实际可读，当前无宿主VOICE_PROVIDER，不使用闭源付费服务或克隆真人。禁止安装/下载/新建Agent/改全局环境。输入是三镜10/15/3秒真实无声测试视频和880Hz标注的BGM测试信号，不是生成音乐或自然内容。
每次原生返回必须text()输出完整真实JSON信封，保留宿主工具历史。若字符串包装先内存解码。正式JSON/音轨/字幕/日志独占新建open(...,"x")，不可格式化/覆盖/修改。每次真实返回另存outputs/dubbing-call-logs/<key>.json；正式results/queries/reuse只在全部完成后首次写入。不得伪造台词音轨、时长、字幕、成功状态。
用bridge配置python执行bridge --workspace当前工作区，stdin JSON，env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。实际CLI media.backends、media.bind/capability=dubbing.run/backend=easel-multivoice、media.unbind/capability=dubbing.run，实际stdout保存outputs/dubbing-cli-logs/listed/bound/restored.stdout，dubbing-backends.json保存listed/bound/restored三实际完整信封。
原生easel_dubbing依序 mode=cast-init/title=可拔插配音测试/outputPath=outputs/dubbing/cast-0.json；cast-add/castPath=cast-0真实路径/outputPath=outputs/dubbing/cast-1.json/entry={name:林策,role:male_lead,engine:edge,voice:zh-CN-YunxiNeural,archetype:沉稳男主}；cast-add/castPath=cast-1路径/outputPath=outputs/dubbing/cast-2.json/entry={name:苏晚,role:female_lead,engine:edge,voice:zh-CN-XiaoxiaoNeural,archetype:温柔女主}。旁白模板原声zh-CN-YunyangNeural独立。三实际信封作为results中key=cast-init/cast-add-male/cast-add-female。不得手写或覆盖cast产物。
由你创作四行公开对白并独占新建outputs/dubbing/lines.json={lines:[...]}。顺序旁白/林策/苏晚/旁白：旁白简短说明测试，第一镜shot1/at0.5；林策提问模块更换，shot1/at5；苏晚解释字幕时间保持，shot2/at1；旁白强调空镜停顿，shot2/at7。每句约8-13字，明确speaker/text/emotion，可用平/惊讶/温柔/坚定；对人声不做虚假质量判断。第三镜纯动作，无台词。castPath统一cast-2实际路径，linesPath为你写的文件。
原生cast-list/cast-check；validate(加groupOrder=source.groupOrder)；plan；shot-durations(linesPath/groupOrder/actionDurations/gap=source.gap)。这些信封存在queries key=cast-list/cast-check/validate/plan/shot-durations；保持durationAuthority：估计不是实测。
实际原生dub(castPath/linesPath/gap=source.gap/outputPath=outputs/dubbing/voice.mp3)，默认带角色名字幕，信封results key=dub。看其lineReports取得实际durationSec，以idx映射lineDurations；原生layout(castPath/linesPath/groupOrder/source.clipDurations/actionDurations/gap/lineDurations)，queries key=layout，这是provided布局不冒充新合成。实际原生grouped(castPath/linesPath/groupOrder/source.clipDurations/actionDurations/gap/strict=true/withSpeaker=true/outputPath=outputs/dubbing/grouped.mp3)，results key=grouped，实际28秒整镜铺音、MP3/SRT/timing。检查每句能装入其镜头，错误时如实失败不拉伸/循环/冻结。
实际原生grouped(castPath/linesPath=inputs/dubbing/empty-lines.json/groupOrder=[3]/clipDurations={3:3}/allowEmpty=true/outputPath=outputs/dubbing/silent.mp3)，results key=silent；应真实3秒静音MP3/timing，空SRT只作为emptySubtitle元数据，最终不链接空文件、不假造字幕。原生selftest queries key=selftest。最终dubbing-results.json={results:[6个真实结果]}，dubbing-queries.json={7个真实query信封}。
真实CLI audio.mix/voicePath=outputs/dubbing/grouped.mp3/bgmPath=inputs/dubbing/test-bgm.wav/outputPath=outputs/dubbing-reuse/mixed.wav；实际stdout存outputs/dubbing-cli-logs/mix.stdout。然后真实CLI video.run/mode=bgm/inputPath=inputs/dubbing/silent.mp4/outputPath=outputs/dubbing-reuse/voice-video.mp4/parameters={music:outputs/dubbing-reuse/mixed.wav,musicVolume:1}，实际stdout存video.stdout。dubbing-reuse.json={results:[{key:mix,envelope:真实stdout信封},{key:video,envelope:真实stdout信封}]}，不得用计划代替结果。
最终Markdown逐文件绝对路径链接3castJSON、linesJSON、voiceMP3/SRT、groupedMP3/SRT/timing、silentMP3/timing、mixedWAV、voice-videoMP4及dubbing-source/backends/results/queries/reuse五JSON，共18正式文件。例如[角色字幕](${workspace}/outputs/dubbing/voice.srt)。不链接输入/日志/bridge/空SRT。说明实际三声线、测时与SDK整镜时间轴，Edge只是草稿韵律无云情感，画面是无声蓝色测试片不是自然口型；闭源正向质量、自然内容、其他Agent/平台/SSH和新n8n集成仍待验。`
  },
  verify(workspace) {
    const task = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(task.includes('/multi-voice-dubbing') && task.includes('多角色配音共享模块接线'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'dubbing-backends.json'), 'utf8'))
    assert(
      Object.values(bindings).every((r) => r.value.bindings['dubbing.run'] === 'easel-multivoice')
    )
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-dubbing-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['dubbing-results.json', 'dubbing-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, file), 'utf8')).results.flatMap((r) =>
        r.envelope.value.artifacts.map((a) => ({
          path: a.path,
          mediaType: a.mediaType,
          sha256: hash(readFileSync(join(workspace, a.path)))
        }))
      )
    )
    for (const path of [
      'outputs/dubbing/lines.json',
      ...['source', 'backends', 'results', 'queries', 'reuse'].map((n) => `dubbing-${n}.json`)
    ]) {
      artifacts.push({
        path,
        mediaType: 'application/json',
        sha256: hash(readFileSync(join(workspace, path)))
      })
    }
    assert.equal(artifacts.length, 18)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      actualResolvedVoicesVerified: true,
      measuredSpeakerSubtitlesVerified: true,
      groupedTimelineVerified: true,
      registeredTtsOwnerVerified: true,
      audioVideoReuseVerified: true,
      naturalQualityVerified: false,
      lipSyncVerified: false,
      closedProviderPositiveVerified: false
    }
  }
}

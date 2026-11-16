import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { verifyCurrentArtifactRefs } from './easel-workflow-artifact-refs.mjs'
export const voiceCloneScenario = {
  name: 'voice-clone',
  timeoutMs: 1_200_000,
  verifyArtifactRefs: verifyCurrentArtifactRefs,
  skillEntryOptions: {
    name: 'voice-clone',
    input:
      '按原声音模块实际检查五家配置、做不上传登记预览，以MiniMax系统公共音色合成MP3/WAV并由多角色/闭源TTS共享消费，再真实混音附入视频。不是本人音色克隆；绝不enroll或上传验收音调。',
    reference: '音色克隆共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-voice-clone-fixtures.py'),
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
      'ORCA_EASEL_VIDEO_FFPROBE',
      'VOICE_PROVIDER',
      'ORCA_EASEL_VOICE_PROVIDER_VAULT',
      'ORCA_EASEL_VOICE_ENV_FILE'
    ]
    writeFileSync(
      join(workspace, 'voice-bridge.json'),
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
    return `工作区${shellQuote(workspace)}，读prepared-skill-task.md、voice-source.json、voice-bridge.json及原voice-clone参考。只有系统公共声线合成许可，没有本人授权样本。严禁enroll/上传/音色入库；synthetic-tone.wav是12秒880Hz测试音调，不是人声、不当成真实克隆。禁安装/下载/新建Agent/全局配置修改。
每次原生真实返回text()输出完整JSON信封，原样独占新建保存outputs/voice-call-logs/key.json，正式文件JSON/日志用open(...,"x")不格式化改写。失败不伪造成功或音轨。本次显式provider=minimax/model=source.model/voiceId=source.publicVoiceId。
用bridge配置python执行bridge --workspace当前工作区，stdin JSON，env={**os.environ,**toolEnvironment,"PYTHONDONTWRITEBYTECODE":"1"}。真实CLI media.backends、media.bind/capability=voice.clone/backend=easel-voice-clone、media.unbind/capability=voice.clone，actual stdout分别outputs/voice-cli-logs/listed/bound/restored.stdout，outputs/voice-backends.json存listed/bound/restored信封。
原生easel_voice_clone mode=providers；check分别5provider=minimax/dashscope/fish-audio/openai-compatible/gemini；selftest。保存7query完整信封，outputs/voice-queries.json对象keys=providers,minimax,dashscope,fish-audio,openai-compatible,gemini,selftest。configured只是离线引用，不能改accessVerified。
原生mode=enroll-plan/provider=minimax/samplePath=source.sample/name=StudioVoicePreview001/outputPath=outputs/voice/enroll-plan.json，只本地预览不上传，results key=plan。原生mode=clone/provider=minimax/voiceId=source.publicVoiceId/model=source.model/text=由你编写12–24字公开测试台词（1个句号）/emotion=惊讶/speed=1.1/outputPath=outputs/voice/public.mp3，key=mp3；再实际clone第二条12–24字公开测试文案/emotion=温柔/speed=0.95/outputPath=outputs/voice/public.wav，key=wav。data.sampleCloningVerified=false原样保留。
独占新建outputs/voice/cast.json={cast:[{name:"旁白",role:"narrator",engine:"clone",provider:"minimax",voice_id:source.publicVoiceId,voice:"zh-CN-YunyangNeural"}]}和outputs/voice/lines.json={lines:[{speaker:"旁白",text:12–24字另一句公开台词,emotion:"惊讶"}]}。原生easel_dubbing mode=dub/castPath=outputs/voice/cast.json/linesPath=outputs/voice/lines.json/outputPath=outputs/voice/dub.mp3/allowEdge=false，key=dub。必须真实voiceBackend.id=easel-voice-clone，绝不把preset克隆配音调用当本人登记。原生easel_tts mode=speak/text=12–24字第四句公开测试文案/parameters={engine:"closed",voice:source.publicVoiceId}/outputPath=outputs/voice/tts.mp3/subtitlePath=outputs/voice/tts.srt，key=tts；必须实际导出MP3/SRT。outputs/voice-results.json={results:[{key:plan/mp3/wav/dub/tts,envelope:各真实完整信封}]}。
真实CLI audio.mix/voicePath=outputs/voice/tts.mp3/bgmPath=source.sample/outputPath=outputs/voice-reuse/mixed.wav；actual stdout存outputs/voice-cli-logs/mix.stdout。然后真实CLI video.run/mode=bgm/inputPath=source.video/outputPath=outputs/voice-reuse/voice-video.mp4/parameters={music:outputs/voice-reuse/mixed.wav,musicVolume:1}；stdout存video.stdout；outputs/voice-reuse.json={results:[{key:mix,envelope:真实信封},{key:video,envelope:真实信封}]}。
最终绝对Markdown链接planJSON/publicMP3/publicWAV/dubMP3/SRT/ttsMP3/SRT/castJSON/linesJSON/mixedWAV/videoMP4及voice-source/backends/queries/results/reuse五JSON，共16正式文件，不链接输入/日志/bridge。五汇总JSON均放outputs/voice-{source,backends,queries,results,reuse}.json，其中source从工作区根voice-source.json逐字节复制，禁止改写。若任一实际云端调用失败，保存真实失败并停止后续依赖步骤，不能制造缺输入的复用产物。说明真实系统音色的云端合成、实测字幕和当前voice.clone/TTS/Dubbing owner复用；无个人样本登记，情感请求有发出不代表自然/相似度/口型质量通过；其他Agent/平台/SSH和新n8n默认集成待验。`
  },
  verify(workspace) {
    assert(
      readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8').includes(
        '音色克隆共享模块接线'
      )
    )
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-voice-clone-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const artifacts = ['voice-results.json', 'voice-reuse.json'].flatMap((file) =>
      JSON.parse(readFileSync(join(workspace, 'outputs', file), 'utf8')).results.flatMap((r) =>
        r.envelope.value.artifacts.map((a) => ({
          path: a.path,
          mediaType: a.mediaType,
          sha256: hash(readFileSync(join(workspace, a.path)))
        }))
      )
    )
    for (const path of [
      'outputs/voice/cast.json',
      'outputs/voice/lines.json',
      ...['source', 'backends', 'queries', 'results', 'reuse'].map((n) => `outputs/voice-${n}.json`)
    ]) {
      artifacts.push({
        path,
        mediaType: 'application/json',
        sha256: hash(readFileSync(join(workspace, path)))
      })
    }
    assert.equal(artifacts.length, 16)
    return {
      artifacts,
      generatedSha256: artifacts[0].sha256,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      publicCloudSpeechVerified: true,
      selectedVoiceOwnerReuseVerified: true,
      enrollmentVerified: false,
      sampleCloningVerified: false,
      naturalQualityVerified: false,
      lipSyncVerified: false
    }
  }
}

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const speechScenario = {
  name: 'tts-voiceover',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'tts-voiceover',
    input:
      '按原tts-voiceover技能与tts-source.json合成10组公开测试旁白、SRT字幕，执行原音色查询/自检，再真实复用配音做归一化与BGM混音。保留素材，不安装、不新建Agent，不使用付费闭源服务。',
    reference: '语音共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [resolve('tests/tools/easel-tts-fixtures.py'), '--workspace', workspace])
    writeFileSync(
      join(workspace, 'tts-bridge.json'),
      JSON.stringify({
        python,
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        toolEnvironment: Object.fromEntries(
          ['EDGE', 'FFMPEG', 'FFPROBE']
            .map((name) => [`ORCA_EASEL_TTS_${name}`, process.env[`ORCA_EASEL_TTS_${name}`]])
            .filter(([, value]) => value)
        )
      })
    )
  },
  prompt(workspace) {
    return `完成原tts-voiceover交付，工作区${shellQuote(workspace)}。合成测试文本不是自然业务或收益证据。
完整读取prepared-skill-task.md、tts-source.json和tts-bridge.json。用其中python运行bridge --workspace当前工作区，stdin JSON request，捕获完整stdout。
每次subprocess.run env={**os.environ,**tts-bridge.json.toolEnvironment,"VOICE_PROVIDER":"","PYTHONDONTWRITEBYTECODE":"1"}，限定免费Edge验收，auto也使用未配置闭源的实际环境；不读取/打印API key、不付费、不联网安装、不改共享PATH、不新建Agent。网络仅使用已安装的原Edge TTS服务。
先media.backends再media.bind/capability=tts.run/backend=easel-tts，最后media.unbind/capability=tts.run；tts-backends.json保存listed/bound/restored三份完整CLI信封。
tts.run必须通过已提供的easel_speech宿主工具执行，传入去掉operation的原request。不要在Agent沙箱用CLI请求语音网络，不修改Agent网络/沙箱配置。宿主已设置VOICE_PROVIDER为空，仅免费Edge验收。
真实调用easel_speech/mode=voices，voices/parameters={all:true}，selftest；tts-queries.json保存keys voices/all-voices/selftest对应完整宿主返回信封。默认精选表不是在线全量目录，selftest真实临时合成不冒充交付文件。
逐项用easel_speech宿主工具执行tts-source.json.cases中的10个原request（仅移除operation），tts-results.json保存{"results":[{"key":case.key,"envelope":完整宿主返回信封},...]}，宿主工具的原JSON返回写outputs/tts-call-logs/<key>.json；13次宿主配音/查询调用和5次本地CLI绑定/复用调用都保留真实返回（CLI保存stdout），信封不得预制/重写。
范围为同一晓晓旁白的原速/+50%/-25%/低音量/高音调、云希、台湾wav、香港m4a、未配置闭源auto、长文本文件；保留每次真实SRT、格式、音色、工具/backend与源SHA，不用纯音/空文件/假字幕冒充。
随后真实调用{"operation":"audio.run","mode":"normalize","inputPath":"outputs/speech/baseline.mp3","outputPath":"outputs/speech-reuse/normalized.wav"}，再{"operation":"audio.mix","voicePath":"outputs/speech-reuse/normalized.wav","bgmPath":"inputs/bgm.wav","parameters":{"noDuck":true},"outputPath":"outputs/speech-reuse/mix.wav"}；tts-reuse.json保存{"results":[{"key":"normalized","envelope":完整信封},{"key":"mix","envelope":完整信封}]}，真实引用刚生成的实际文件。
tts.run所有parameters复用原parser，原谱与原字幕事件保留，不改源脚本或手拼替代生成。缺依赖/错误如实报告；已存在输出不覆盖，input文本/BGM不可改。
最后Markdown逐文件链接10音频+10SRT+2复用WAV，以及tts-source/results/queries/backends/reuse五JSON，共27真实交付文件；不把bridge、stdout日志、临时自检音频和独立校验当交付。说明只验证配置工具+免费Edge的合成文本，闭源/其他产品/自然质量/ASR准确性/其他平台待验。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/tts-voiceover') && draft.includes('语音共享模块接线'))
    assert(!draft.includes('## 创作者画像：'))
    const bindings = JSON.parse(readFileSync(join(workspace, 'tts-backends.json'), 'utf8'))
    assert(Object.values(bindings).every((row) => row.value.bindings['tts.run'] === 'easel-tts'))
    const queries = JSON.parse(readFileSync(join(workspace, 'tts-queries.json'), 'utf8'))
    for (const name of ['voices', 'all-voices', 'selftest']) {
      assert(queries[name]?.value, `Missing successful speech query: ${name}`)
      assert.equal(queries[name].value.status, 'passed')
    }
    assert(queries['all-voices'].value.originalReport.includes('zh-TW-HsiaoChenNeural'))
    assert(queries['all-voices'].value.originalReport.includes('zh-HK-HiuMaanNeural'))
    execFileSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', [
      resolve('tests/tools/verify-easel-tts-outputs.py'),
      '--workspace',
      workspace,
      '--require-reuse',
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const files = ['tts-results.json', 'tts-reuse.json']
    const artifacts = files.flatMap((name) =>
      JSON.parse(readFileSync(join(workspace, name), 'utf8')).results.flatMap((row) =>
        row.envelope.value.artifacts.map((entry) => ({
          path: entry.path,
          sha256: hash(readFileSync(join(workspace, entry.path))),
          mediaType: entry.mediaType
        }))
      )
    )
    for (const name of [...files, 'tts-source.json', 'tts-queries.json', 'tts-backends.json']) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 27)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: 10,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      sourceDataSha256: hash(readFileSync(join(workspace, 'tts-source.json'))),
      actualSpeechSubtitlesAndProsodyVerified: true,
      naturalSpeechQualityVerified: false,
      asrTextAccuracyVerified: false,
      paidClosedProvidersVerified: false
    }
  }
}

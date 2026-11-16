import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const audioMixScenario = {
  name: 'audio-mix',
  timeoutMs: 1_200_000,
  skillEntryOptions: {
    name: 'audio-mix',
    input:
      '按原audio-mix技能，将已提供的合成旁白、短BGM和音效按mix-source.json的15项操作导出。核对自动闪避、循环、定时音效和音量；保留原素材，不安装依赖。',
    reference: '混音共享模块接线',
    savePreparedTask: true
  },
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/easel-audio-mix-fixtures.py'),
      '--workspace',
      workspace
    ])
    writeFileSync(
      join(workspace, 'mix-bridge.json'),
      JSON.stringify(
        {
          python,
          bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
        },
        null,
        2
      )
    )
  },
  prompt(workspace) {
    const config = JSON.parse(readFileSync(join(workspace, 'mix-bridge.json'), 'utf8'))
    return `执行原audio-mix技能，工作区${shellQuote(workspace)}。素材是合成音轨，不是自然口播质量认证。
完整读取prepared-skill-task.md、mix-source.json、mix-bridge.json。用Python ${shellQuote(config.python)}运行既有JSON CLI ${shellQuote(config.bridge)} --workspace 当前工作区；stdin传JSON，不现场手拼替代滤镜，不新建Agent、不联网、不安装。
先真实调用media.backends；再调用{"operation":"media.bind","capability":"audio.mix","backend":"easel-audio-mix"}。完成处理后真实调用{"operation":"media.unbind","capability":"audio.mix"}恢复默认。一次保存mix-backends.json，结构{"listed":完整CLI信封,"bound":完整CLI信封,"restored":完整CLI信封}。
对mix-source.json.sources的3份源文件逐个真实audio.run/info，parameters.raw=true，保存mix-info.json为3项完整CLI信封数组。
依次真实执行mix-source.json.cases中15个原request；使用subprocess.run([...],input=json.dumps(request),text=True,capture_output=True,check=True)，每项完整stdout保存outputs/mix-cli-logs/<key>.stdout，解析完整CLI返回。
最后一次保存mix-results.json，结构{"results":[{"key":case.key,"envelope":完整CLI信封},...]}，不得预制、改写统计、只交计划或减少case。出错说明真实错误。
15项覆盖duck/no-duck对照、循环与loop-off、两处定时与默认零秒音效、单独voice/BGM/SFX、三轨MP3/M4A、显式4秒、独立音量、无旁白BGM+音效、5秒BGM循环、晚于旁白结尾音效裁掉。保留输入、时长、实际ffmpeg命令、轨数、backend、报告、产物SHA/bytes/MIME。
最终逐项Markdown链接引用15份媒体、mix-info.json、mix-results.json、mix-source.json、mix-backends.json，共19份真实文件。不要引用临时目录或stdout日志。说明只验证本机原实现与合成信号；其他产品未安装验收，配置选择入口是为后续替换保留。`
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'prepared-skill-task.md'), 'utf8')
    assert(draft.includes('/audio-mix') && draft.includes('混音共享模块接线'))
    assert(!draft.includes('## 创作者画像：'))
    const info = JSON.parse(readFileSync(join(workspace, 'mix-info.json'), 'utf8'))
    assert.equal(info.length, 3)
    assert(info.every((row) => row.value.mode === 'info' && row.value.rawInfo))
    const binding = JSON.parse(readFileSync(join(workspace, 'mix-backends.json'), 'utf8'))
    for (const value of Object.values(binding)) {
      assert.equal(value.value.bindings['audio.mix'], 'easel-audio-mix')
    }
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    execFileSync(python, [
      resolve('tests/tools/verify-easel-audio-mix-outputs.py'),
      '--workspace',
      workspace,
      '--output',
      join(workspace, 'independent-verification.json')
    ])
    const results = JSON.parse(readFileSync(join(workspace, 'mix-results.json'), 'utf8')).results
    assert.equal(results.length, 15)
    const artifacts = results
      .flatMap((row) => row.envelope.value.artifacts)
      .map((entry) => ({
        path: entry.path,
        sha256: hash(readFileSync(join(workspace, entry.path))),
        mediaType: entry.mediaType
      }))
    for (const name of [
      'mix-info.json',
      'mix-results.json',
      'mix-source.json',
      'mix-backends.json'
    ]) {
      artifacts.push({
        path: name,
        sha256: hash(readFileSync(join(workspace, name))),
        mediaType: 'application/json'
      })
    }
    assert.equal(artifacts.length, 19)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: 15,
      preparedTaskSha256: hash(readFileSync(join(workspace, 'prepared-skill-task.md'))),
      sourceDataSha256: hash(readFileSync(join(workspace, 'mix-source.json'))),
      independentMixSignalsVerified: true,
      naturalSpeechQualityVerified: false,
      externalReplacementProductVerified: false
    }
  }
}

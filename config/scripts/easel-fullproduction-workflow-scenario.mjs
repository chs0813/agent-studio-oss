import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

/** Actual role authoring + original card/speech/subtitle/assembly owners; no external publishing. */
export const fullproductionScenario = {
  name: 'fullproduction',
  prepare(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    writeFileSync(
      join(workspace, 'topic-source.json'),
      JSON.stringify({
        python,
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        topic: '早晨如何开始深度工作'
      })
    )
    copyFileSync(
      resolve('config/scripts/easel-topic-production-chain.py'),
      join(workspace, 'chain.py')
    )
    copyFileSync(
      resolve('tests/fixtures/easel-cards/quote.html'),
      join(workspace, 'card-template.html')
    )
    execFileSync(python, [join(workspace, 'chain.py'), workspace, 'prepare'], {
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
      timeout: 60_000
    })
  },
  prompt(workspace) {
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    return [
      `工作区：${workspace}。完整阅读 prepared-topic-task.md，按原 auto-short-video/video-script 写成稿。`,
      '主题：早晨如何开始深度工作；素材仅限关掉通知、只做一件事、设定计时器，不编造收益或研究。',
      '已确认1280x720横版、20秒；用户已选择原本地图卡、edge中文配音、硬烧字幕、无BGM。',
      '输出 outputs/topic/script.md，含至少3种原技能开头变体、20秒顺序分段时间码、具体行动号召。',
      '正片每段口播独立写为“口播：...”行；开头变体不要用“口播：”标签，防止被重复计入。',
      'outputs/topic/assets/storyboard.json 写成 {"shots":[{"heading":"...","detail":"..."},...]}，恰好3镜，文字对应真正成稿。',
      'heading适合大字图卡（不超过24字），detail为具体动作说明（不超过60字）。',
      `完成后运行 ${shellQuote(python)} ${shellQuote(join(workspace, 'chain.py'))} ${shellQuote(workspace)} stage。`,
      '若原脚本判定不通过，读原 script-check.json 修订自己的脚本并重试；媒体生成失败如实交付失败，不冒充成功。',
      '读 media-requests.json，逐个使用真正的 easel_cards 工具执行 cards 数组，分别将完整真实工具JSON结果保存为 card-1-result.json 至 card-3-result.json。',
      '必须检查每张卡片的原审计 status=passed。若rejected，按审计问题修订该镜头HTML并重试；不要降低审计门槛，三张通过后才配音。',
      '使用真正的 easel_speech 工具执行 speech 请求，完整结果保存为 speech-result.json。不要在Agent沙箱里启动浏览器或联网TTS，现有工具在执行宿主处理媒体。',
      `再运行 ${shellQuote(python)} ${shellQuote(join(workspace, 'chain.py'))} ${shellQuote(workspace)} assemble，`,
      '读 assemble-request.json 并用真正的 easel_short_video 工具执行，完整真实工具结果保存为 module-result.json。',
      `最后运行 ${shellQuote(python)} ${shellQuote(join(workspace, 'chain.py'))} ${shellQuote(workspace)} finish 做只读恢复和发布前检查。`,
      '只通过现有提供的原模块制作，不改 helper、来源配置或卡片模板；不安装、不访问Key、不新建Agent、不对外发布。',
      `完成后用Markdown绝对路径链接 [video](${join(workspace, 'outputs/workflow-final.mp4')})、`,
      `[script](${join(workspace, 'outputs/topic/script.md')})、[metadata](${join(workspace, 'module-result.json')})、`,
      `[preflight](${join(workspace, 'publish-preflight.json')})。说明使用图卡/edge配音且未使用BGM、未对外发布。`
    ].join('\n')
  },
  verify(workspace) {
    const result = JSON.parse(readFileSync(join(workspace, 'topic-chain.json'), 'utf8'))
    assert.equal(result.scriptAccepted, true)
    assert.equal(result.cardCount, 3)
    assert.equal(result.productionRecovered, true)
    assert.equal(result.externalPublished, false)
    const envelope = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    const video = (typeof envelope === 'string' ? JSON.parse(envelope) : envelope).value
    assert.equal(video.kind, 'short_video')
    assert.equal(video.status, 'passed')
    assert.equal(video.subtitleDelivery, 'burn')
    assert.equal(video.shotCount, 3)
    assert.equal(
      video.artifacts[0].sha256,
      `sha256:${hash(readFileSync(join(workspace, 'outputs/workflow-final.mp4')))}`
    )
    assert.equal(result.generatedSha256, video.artifacts[0].sha256.slice(7))
    const check = JSON.parse(readFileSync(join(workspace, 'script-check.json'), 'utf8'))
    assert.equal(check.status, 'passed')
    const preflight = JSON.parse(readFileSync(join(workspace, 'publish-preflight.json'), 'utf8'))
    assert.equal(preflight.kind, 'publish_check')
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.deepEqual(
      calls.filter((row) => row.artifacts.length > 0).map((row) => row.operation),
      ['cards.run', 'cards.run', 'cards.run', 'tts.run', 'shortvideo.run']
    )
    assert.equal(
      hash(readFileSync(join(workspace, 'chain.py'))),
      hash(readFileSync(resolve('config/scripts/easel-topic-production-chain.py')))
    )
    assert.equal(
      hash(readFileSync(join(workspace, 'card-template.html'))),
      hash(readFileSync(resolve('tests/fixtures/easel-cards/quote.html')))
    )
    return { ...result, recordPath: video.recordPath, artifactBytes: video.artifacts[0].bytes }
  }
}

import { easelContentReadSchema } from '../../../../../src/shared/media/easel-content-requests.ts'
import { easelShortVideoInputSchema } from '../../../../../src/shared/media/easel-production-short-video.ts'
import { easelScriptWriteSchema } from '../../../../../src/shared/media/easel-production-script.ts'
import { element } from './panel-bridge.js'

/** Prepare the original skill for Studio's existing selected-role n8n owner. */
export function shortVideoTask() {
  const topic = element('sv-topic').value.trim()
  if (!topic || topic.length > 160) {
    throw new Error('请填写主题（最多 160 字） · Enter a topic (up to 160 characters)')
  }
  const size = easelShortVideoInputSchema.options[0].shape.size.parse(
    element('sv-size').value.trim()
  )
  const seconds = easelScriptWriteSchema.options[0].shape.targetSeconds.parse(
    Number(element('sv-seconds').value)
  )
  return easelContentReadSchema.parse({
    operation: 'skills.prepare',
    name: 'auto-short-video',
    input: [
      `主题：${topic}`,
      `已确认画幅：${size}；目标时长：${seconds} 秒。`,
      `内容要点：${element('sv-key-points').value.trim() || topic}`,
      '先按原 video-script 写成稿并校验，再用已有制作模块完成画面、配音、字幕和合成。',
      '画面可使用工作区素材或原图卡模块；调用付费服务前按原技能确认。',
      'BGM 可选，仅使用已有音乐或已获授权的可用生成服务；不得把合成纯音当作 AI 音乐。',
      '将脚本、分镜、素材、字幕及最终 MP4 留在当前工作区 outputs 下，附真实制作说明。',
      '完成发布前检查与本地记录，不调用任何对外发布操作。'
    ].join('\n')
  })
}

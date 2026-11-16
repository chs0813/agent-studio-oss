import { easelVideoGatesWriteSchema } from '../../../../../src/shared/media/easel-video-gates.ts'
import { easelShortVideoWriteSchema } from '../../../../../src/shared/media/easel-production-short-video.ts'
import { easelAiImageWriteSchema } from '../../../../../src/shared/media/easel-production-ai-image.ts'
import { easelScriptWriteSchema } from '../../../../../src/shared/media/easel-production-script.ts'
import { element } from './panel-bridge.js'
import { shortVideoTask } from './short-video-task.js'
import { xhsNoteRequest } from './xhs-note-request.js'
import { batchRequest } from './batch-request.js'
import { aiVideoRequest } from './ai-video-request.js'
import { easelMotionWriteSchema } from '../../../../../src/shared/media/easel-motion.ts'
import { easelMotionFramesWriteSchema } from '../../../../../src/shared/media/easel-motion-frames.ts'

function frameIndices(id) {
  const value = text(id)
  if (!value) {
    return undefined
  }
  if (!/^\d+(\s*,\s*\d+)*$/.test(value)) {
    throw new Error('帧号需为非负整数，以逗号分隔 · Use comma-separated nonnegative frame indices')
  }
  return value.split(',').map((part) => Number(part.trim()))
}

const text = (id) => element(id).value.trim()
function optionalFields(mapping) {
  return Object.fromEntries(
    Object.entries(mapping).flatMap(([key, id]) => (text(id) ? [[key, text(id)]] : []))
  )
}
export function productionRequest(prefix) {
  if (prefix === 'vg') {
    let frames
    let transitionPairs
    let audioSync
    if (text('vg-sync')) {
      try {
        audioSync = JSON.parse(text('vg-sync'))
      } catch {
        throw new Error('同步配置需为 JSON · Sync configuration must be JSON')
      }
    }
    if (text('vg-frames')) {
      try {
        frames = JSON.parse(text('vg-frames'))
      } catch {
        throw new Error('画面断言需为 JSON · Frame assertions must be JSON')
      }
    }
    if (text('vg-transitions')) {
      try {
        transitionPairs = JSON.parse(text('vg-transitions'))
      } catch {
        throw new Error('转场画面对需为 JSON · Transition pairs must be JSON')
      }
    }
    return easelVideoGatesWriteSchema.parse({
      operation: 'videogates.run',
      outputPath: text('vg-output'),
      ...optionalFields({
        audioPath: 'vg-audio',
        manifestPath: 'vg-manifest',
        projectPath: 'vg-project',
        timelinePath: 'vg-timeline',
        layoutPath: 'vg-layout',
        duplicationPath: 'vg-duplication',
        referencePath: 'vg-reference',
        matchPath: 'vg-match',
        clipsPath: 'vg-clips',
        frameRecordId: 'vg-frame-record',
        frameChecksPath: 'vg-frame-checks'
      }),
      ...(element('vg-sheet').checked ? { matchSheet: true } : {}),
      ...(transitionPairs === undefined ? {} : { transitionPairs }),
      ...(audioSync === undefined ? {} : { audioSync }),
      ...(text('vg-transition-threshold')
        ? { transitionThreshold: Number(text('vg-transition-threshold')) }
        : {}),
      ...(frames === undefined ? {} : { frames })
    })
  }
  if (prefix === 'hf') {
    if (text('hf-mode') === 'frames') {
      return easelMotionFramesWriteSchema.parse({
        operation: 'motion.frames',
        renderer: 'remotion',
        projectPath: text('hf-project'),
        entryPoint: text('hf-entry'),
        compositionId: text('hf-composition'),
        outputPath: text('hf-frames-output'),
        frames: frameIndices('hf-frame-indices'),
        cuts: frameIndices('hf-cuts'),
        span: Number(text('hf-span'))
      })
    }
    return easelMotionWriteSchema.parse({
      operation: 'motion.render',
      renderer: text('hf-renderer'),
      projectPath: text('hf-project'),
      ...(text('hf-renderer') === 'remotion'
        ? { entryPoint: text('hf-entry'), compositionId: text('hf-composition') }
        : {}),
      outputPath: text('hf-output'),
      fps: Number(text('hf-fps')),
      quality: text('hf-quality')
    })
  }
  if (prefix === 'xh') {
    return xhsNoteRequest()
  }
  if (prefix === 'ba') {
    return batchRequest()
  }
  if (prefix === 'av') {
    return aiVideoRequest()
  }
  if (prefix === 'sv') {
    const mode = text('sv-mode')
    if (mode === 'prepare') {
      return shortVideoTask()
    }
    if (mode === 'selftest') {
      return easelShortVideoWriteSchema.parse({ operation: 'shortvideo.run', mode })
    }
    let shots
    try {
      shots = JSON.parse(text('sv-shots'))
    } catch {
      throw new Error('镜头列表需为 JSON · Shots must be JSON')
    }
    const subtitleDelivery = text('sv-subtitle-delivery')
    if (subtitleDelivery === 'track' && !text('sv-subtitle')) {
      throw new Error('字幕轨需要字幕文件 · Track requires a subtitle file')
    }
    if (
      subtitleDelivery === 'track' &&
      Array.isArray(shots) &&
      shots.some((shot) => shot?.caption)
    ) {
      throw new Error(
        '字幕轨模式请使用字幕文件，移除镜头内字幕 · Track mode requires a subtitle file instead of inline captions'
      )
    }
    return easelShortVideoWriteSchema.parse({
      operation: 'shortvideo.run',
      mode,
      size: text('sv-size'),
      shots,
      ...optionalFields({
        narrationPath: 'sv-narration',
        bgmPath: 'sv-bgm',
        subtitlePath: 'sv-subtitle',
        outputPath: 'sv-output',
        topic: 'sv-topic'
      }),
      parameters: {
        subtitleDelivery,
        resume: element('sv-resume').checked,
        ...(text('sv-bgm-volume') ? { bgmVolume: Number(text('sv-bgm-volume')) } : {})
      }
    })
  }
  if (prefix === 'im') {
    const mode = text('im-mode')
    if (mode === 'check') {
      return easelAiImageWriteSchema.parse({ operation: 'image.generate', mode })
    }
    return easelAiImageWriteSchema.parse({
      operation: 'image.generate',
      mode,
      ...(mode === 'variations' ? {} : { prompt: text('im-prompt') }),
      ...optionalFields({
        imagePath: 'im-image-path',
        outputPath: 'im-output',
        ...(mode === 'img2img' ? { maskPath: 'im-mask-path' } : {})
      }),
      ...(text('im-size') ? { parameters: { size: text('im-size') } } : {})
    })
  }
  const mode = text('sc-mode')
  return easelScriptWriteSchema.parse({
    operation: 'script.run',
    mode,
    targetSeconds: Number(text('sc-seconds')),
    ...(mode === 'validate'
      ? {
          scriptPath: text('sc-script-path'),
          ...optionalFields({ narrationPath: 'sc-narration-path' })
        }
      : {
          keyPoints: text('sc-key-points'),
          ...optionalFields({
            topic: 'sc-topic',
            platform: 'sc-platform',
            contentType: 'sc-content-type',
            tone: 'sc-tone'
          })
        })
  })
}

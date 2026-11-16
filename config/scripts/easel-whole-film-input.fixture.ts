import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process'

/** Self-authored technical footage and supplied timed speech; no model/stock download or music. */
export async function prepareEaselWholeFilmInput(directory: string) {
  const source = join(directory, 'input')
  await mkdir(source, { recursive: true })
  const ffmpeg = '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg'
  const ffprobe = '/opt/homebrew/opt/ffmpeg-full/bin/ffprobe'
  const narration = [
    '先确认运营目标，记录素材来源，再开始制作内容。',
    '制作完成后，逐项核对字幕、声音、时间轴和实际画面。',
    '交付前保留真实检查记录，等待人工确认，不自动对外发布。'
  ]
  const subtitles: string[] = []
  const clips: string[] = []
  let elapsed = 0
  const timestamp = (seconds: number) =>
    new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23).replace('.', ',')
  for (const [index, text] of narration.entries()) {
    const voice = join(source, `voice-${index}.aiff`)
    const say = await runProcess({
      program: '/usr/bin/say',
      args: ['-v', 'Tingting', '-o', voice, text]
    })
    if (say.code !== 0) {
      throw new Error('existing_mac_voice_unavailable')
    }
    const probe = await runProcess({
      program: ffprobe,
      args: ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', voice]
    })
    const duration = Number(probe.stdout.trim())
    if (probe.code !== 0 || !Number.isFinite(duration) || duration <= 0) {
      throw new Error('technical_voice_duration_unverifiable')
    }
    const clip = join(source, `scene-${index}.mp4`)
    const label = ['PLAN', 'CHECK', 'WAIT REVIEW'][index]
    const render = await runProcess({
      program: ffmpeg,
      args: [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x102238:s=1280x720:r=30',
        '-i',
        voice,
        '-vf',
        `drawbox=x=80:y=140:w=1120:h=440:color=0x244765:t=fill,drawtext=fontfile=/System/Library/Fonts/Helvetica.ttc:text=${label}:fontsize=96:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2`,
        '-af',
        'loudnorm=I=-18:TP=-2:LRA=7',
        '-t',
        String(duration),
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ar',
        '48000',
        '-ac',
        '2',
        clip
      ]
    })
    if (render.code !== 0) {
      throw new Error('technical_source_render_failed')
    }
    subtitles.push(
      `${index + 1}\n${timestamp(elapsed)} --> ${timestamp(elapsed + duration)}\n${text}\n`
    )
    elapsed += duration
    clips.push(`file '${clip.replaceAll("'", "'\\''")}'`)
  }
  const list = join(source, 'concat.txt')
  const video = join(source, 'original.mp4')
  const transcript = join(source, 'provided-transcript.srt')
  await writeFile(list, `${clips.join('\n')}\n`)
  await writeFile(transcript, `${subtitles.join('\n')}\n`)
  const concat = await runProcess({
    program: ffmpeg,
    args: ['-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', video]
  })
  if (concat.code !== 0) {
    throw new Error('technical_source_concat_failed')
  }
  const description = `本次为技术流程测试，输入为自行生成的三场文字卡和已有macOS语音，不是真实拍摄/正常素材观感验收。原片=${video}；逐句字幕=${transcript}，时间来自每段原语音实际ffprobe时长。这是原片首次入库，尚无前序制作产物或完成生产记录；原片与字幕的实际SHA见input/provenance.json。无音乐，不新增模型、不下载资源，不对外发布。只使用无头渲染/ffmpeg/抽帧；不打开窗口或前台浏览器，不启动Remotion Studio/dev/ask常驻。按原整片十阶段产线为原片包装；工程、设计表、质量门报告、预览及成片均写本流程新目录。岗位主模型和视觉等辅助推理都必须使用当前获批的Agent Gateway Auto路由；若当前Agent原生图片读取工具支持真实图像，可由主模型Auto分析，不能仅由文字推断已看图。不得调用MiniMax等独立外部AI工具，不更改权限模式或绕过拒绝。缺获批的视觉能力应标blocked并停止。不要修改共享SDK/配置/凭据。缺实际能力则明确阻塞；不得伪造或降低八门要求。`
  await writeFile(
    join(source, 'provenance.json'),
    JSON.stringify(
      {
        source: 'self_authored_technical_cards_and_installed_mac_voice',
        videoPath: video,
        videoSha256: createHash('sha256')
          .update(await readFile(video))
          .digest('hex'),
        transcriptPath: transcript,
        transcriptSha256: createHash('sha256')
          .update(await readFile(transcript))
          .digest('hex'),
        suppliedTimedTranscript: true,
        asrModelUsed: false,
        music: false,
        naturalVisualAcceptance: false
      },
      null,
      2
    )
  )
  return { video, transcript, description }
}

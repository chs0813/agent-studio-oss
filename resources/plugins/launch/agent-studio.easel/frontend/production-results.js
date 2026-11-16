import { call, content, element, option } from './panel-bridge.js'

let offset = 0
let loading = false
export async function refreshProductionResults(reset = true) {
  if (loading) {
    return
  }
  loading = true
  const status = element('production-history-message')
  try {
    if (reset) {
      offset = 0
      element('production-history').replaceChildren()
    }
    const result = await content('production.list', { offset })
    const framePicker = document.getElementById('vg-frame-record')
    const selectedFrame = framePicker?.value
    if (framePicker && reset) {
      framePicker.replaceChildren(option('', '请选择制作记录 · Select a production record'))
    }
    for (const item of result.items) {
      if (framePicker && item.operation === 'motion.frames') {
        framePicker.append(
          option(item.id, `${item.title} · ${new Date(item.createdAt).toLocaleString()}`)
        )
      }
      const button = document.createElement('button')
      button.textContent = `${item.title} · ${new Date(item.createdAt).toLocaleString()}`
      button.addEventListener('click', async () => {
        button.disabled = true
        try {
          const result = await content('production.get', { id: item.id })
          await showProductionResult(result.record.value)
        } catch (error) {
          status.textContent = error.message
        } finally {
          button.disabled = false
        }
      })
      element('production-history').append(button)
    }
    offset = result.nextOffset
    if (framePicker && selectedFrame) {
      framePicker.value = selectedFrame
    }
    element('production-history-more').hidden = offset === null
    status.textContent = `当前工作区：${result.total} 条制作记录 · ${result.total} workspace results`
  } catch (error) {
    status.textContent = error.message
  } finally {
    loading = false
  }
}
export async function showProductionResult(value) {
  const result = element('production-result')
  result.replaceChildren()
  const summary = document.createElement('p')
  summary.textContent =
    value.kind === 'video_quality_check'
      ? value.gatesPassed
        ? '所选技术检查通过；内容与版权审核未核验 · Selected checks passed; editorial and rights review pending'
        : '质量检查未通过，请修订后重验；失败报告已保存 · Failed checks saved; revise and recheck'
      : value.kind === 'material_inventory'
        ? value.status === 'partial'
          ? '素材清点部分完成，请先检查失败项；内容分析未完成 · Partial inventory; analysis pending'
          : value.framesPerVideo === 0
            ? '素材清单已准备，未抽帧；内容分析未完成 · Metadata prepared; no frames generated'
            : '素材与视频抽帧已准备，内容分析未完成 · Inventory prepared; analysis pending'
        : value.kind === 'motion_frames'
          ? '精确帧与切点图片已生成；视觉效果与内容仍待审核 · Exact frames exported; review pending'
          : value.kind === 'motion_video'
            ? '渲染完成；内容与素材授权待审核 · Rendered; content and rights review pending'
            : value.kind === 'script_task' || value.kind === 'skill_task'
              ? '任务已准备；可由选中的岗位 Agent 接续执行 · Task prepared'
              : value.kind === 'xhs_note'
                ? value.status === 'rejected'
                  ? '发布前检查未通过，未生成笔记包 · Rejected; no note bundle'
                  : value.mode === 'check'
                    ? '文本与结构校验通过，尚未出卡 · Text check passed; no cards generated'
                    : value.postFormat === 'video'
                      ? '视频分镜与封面包已准备，尚未生成成片 · Storyboard and cover prepared; no movie generated'
                      : '图文素材包已准备，尚未发布 · Note bundle prepared; unpublished'
                : value.kind === 'batch'
                  ? value.mode === 'preview'
                    ? `输入预览：${value.inputs.length} 个文件，尚未处理 · Preview only`
                    : value.status === 'partial'
                      ? `部分完成：${value.succeeded} 成功，${value.failed} 失败 · Partial`
                      : value.status === 'rejected'
                        ? `批量处理未通过：${value.failed} 失败 · Rejected`
                        : `批量处理完成：${value.succeeded} 成功 · Completed`
                  : ['image_generation', 'video_generation'].includes(value.kind) &&
                      value.mode === 'check'
                    ? value.provider.configured
                      ? '已配置，尚未验证服务访问 · Configured; access not yet verified'
                      : '缺少服务配置 · Service configuration missing'
                    : value.status === 'failed'
                      ? '校验未通过，请按结果修订 · Validation failed'
                      : '制作完成 · Completed'
  result.append(summary)
  if (value.kind === 'material_inventory') {
    for (const material of value.materials) {
      const item = document.createElement('p')
      item.textContent = `${material.id} · ${material.kind} · ${material.path}${material.error ? ` · ${material.error}` : ''}`
      result.append(item)
    }
  }
  if (value.kind === 'xhs_note' && value.storyboardCheck) {
    const storyboard = document.createElement('p')
    storyboard.textContent = `${value.storyboardCheck.shotCount} 个分镜，计划总时长 ${value.storyboardCheck.durationSeconds} 秒；内容审核未核验 · Storyboard plan; semantic review unverified`
    result.append(storyboard)
  }
  if (value.kind === 'xhs_note' && value.photoChecks?.length) {
    const review = document.createElement('p')
    review.textContent =
      '照片文件完整性已核对；内容审核未核验 · Photo integrity checked; semantic review unverified'
    result.append(review)
  }
  for (const failure of value.failures ?? []) {
    const message = document.createElement('p')
    message.textContent = `${failure.inputPath}: ${failure.error}`
    result.append(message)
  }
  element('production-prompt').hidden = !['script_task', 'skill_task'].includes(value.kind)
  element('production-prompt').value = value.prompt ?? ''
  const recordId = value.recordPath?.match(/\/([a-f0-9]{32})\.json$/)?.[1]
  const framePicker = document.getElementById('vg-frame-record')
  if (framePicker && value.kind === 'motion_frames' && recordId) {
    if (!Array.from(framePicker.options).some((entry) => entry.value === recordId)) {
      framePicker.append(option(recordId, `${value.audits.composition.id} · 精确帧 · Exact frames`))
    }
    framePicker.value = recordId
    framePicker.dispatchEvent(new Event('change', { bubbles: true }))
  }
  for (const [index, artifact] of (value.artifacts ?? []).entries()) {
    const row = document.createElement('div')
    const path = document.createElement('p')
    path.textContent = artifact.path
    row.append(path)
    if (recordId) {
      const open = document.createElement('button')
      open.textContent = '打开产物 · Open output'
      open.addEventListener('click', async () => {
        open.disabled = true
        try {
          const response = await call('content.openProductionArtifact', { id: recordId, index })
          if (!response.ok) {
            throw new Error(response.error || '无法打开产物 · Could not open output')
          }
        } catch (error) {
          summary.textContent = error.message
        } finally {
          open.disabled = false
        }
      })
      row.append(open)
    }
    // Intake can contain 300 frames; use the existing open buttons instead of 300 thumbnail calls.
    if (artifact.mediaType?.startsWith('image/') && value.kind !== 'material_inventory') {
      try {
        const preview = await call('images.info', { inputPath: artifact.path })
        if (preview.ok && preview.value.previewDataUrl) {
          const image = document.createElement('img')
          image.src = preview.value.previewDataUrl
          image.alt = artifact.path
          image.style.maxWidth = '100%'
          row.append(image)
        }
      } catch {
        /* The recorded artifact remains available even when thumbnail decoding fails. */
      }
    }
    result.append(row)
  }
  element('production-details').textContent = JSON.stringify(value, null, 2)
}
element('production-history-refresh').addEventListener(
  'click',
  () => void refreshProductionResults()
)
element('production-history-more').addEventListener(
  'click',
  () => void refreshProductionResults(false)
)

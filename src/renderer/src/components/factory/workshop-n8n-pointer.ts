import { z } from 'zod'
import { workshopN8nPointerSchema, type WorkshopN8nPointer } from './workshop-n8n-task'
import type { WorkshopRunStageInput } from './workshop-run-view'

function key(workshop: string, workspace: string) {
  return `studio:workshop-n8n:${JSON.stringify([workshop, workspace])}`
}

/** Only a scoped UI pointer; no task text, credentials or execution state is stored here. */
export function readWorkshopN8nPointer(
  workshop: string,
  workspace: string
): WorkshopN8nPointer | null {
  try {
    const text = localStorage.getItem(key(workshop, workspace))
    return text ? workshopN8nPointerSchema.parse(JSON.parse(text)) : null
  } catch {
    return null
  }
}

export function saveWorkshopN8nPointer(
  workshop: string,
  workspace: string,
  pointer: WorkshopN8nPointer
) {
  localStorage.setItem(
    key(workshop, workspace),
    JSON.stringify(workshopN8nPointerSchema.parse(pointer))
  )
}

export function clearWorkshopN8nPointer(workshop: string, workspace: string) {
  localStorage.removeItem(key(workshop, workspace))
  localStorage.removeItem(stagesKey(workshop, workspace))
}

const label = z.string().min(1).max(500)
const stageOutlineSchema = z
  .array(
    z
      .object({
        id: z.string().min(1).max(100),
        title: label,
        approvalAfter: z
          .object({ id: z.string().min(1).max(100), prompt: label })
          .strict()
          .optional()
      })
      .strict()
  )
  .max(30)

function stagesKey(workshop: string, workspace: string) {
  return `studio:workshop-n8n-stages:${JSON.stringify([workshop, workspace])}`
}

/** Pipeline outline only (stage ids, titles, review labels), so a restored run keeps its timeline. */
export function saveWorkshopRunStages(
  workshop: string,
  workspace: string,
  stages: readonly WorkshopRunStageInput[]
) {
  const outline = stages.map(({ id, title, approvalAfter }) => ({
    id,
    title,
    ...(approvalAfter
      ? { approvalAfter: { id: approvalAfter.id, prompt: approvalAfter.prompt } }
      : {})
  }))
  localStorage.setItem(
    stagesKey(workshop, workspace),
    JSON.stringify(stageOutlineSchema.parse(outline))
  )
}

export function readWorkshopRunStages(
  workshop: string,
  workspace: string
): WorkshopRunStageInput[] | null {
  try {
    const text = localStorage.getItem(stagesKey(workshop, workspace))
    return text ? stageOutlineSchema.parse(JSON.parse(text)) : null
  } catch {
    return null
  }
}

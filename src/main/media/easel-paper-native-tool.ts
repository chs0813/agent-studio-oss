import { z } from 'zod'
import { easelPaperSlidesInputSchema } from '../../shared/media/easel-paper-slides'

export const easelPaperNativeTool = {
  name: 'easel_paper_slides',
  description:
    'Validate, render and audit the full original Easel paper slide plan through the existing protected host media owner (paperslides.run). Headless original Chromium renderer and original layout audit; missing CJK fonts use the existing official cached provisioning. All plans, figure assets and output paths belong to this Agent workspace. Render preserves existing exports. Deliverables are PNGs, original reports and contact sheet. Full-font HTML remains an intermediate with its actual path/bytes/SHA; it can exceed the existing native file snapshot limit, so preserve/read it in the bound workspace rather than declaring it a frozen delivery reference. Audit copies original images and render report to temporary staging and leaves source files unchanged, optionally exporting a new report/contact sheet. No caller host, executable, credentials or identity overrides. A passed layout audit does not verify scientific facts or final video; inspect actual full-size slides.',
  inputSchema: z.toJSONSchema(easelPaperSlidesInputSchema, { io: 'input' })
}

export function parseEaselPaperNativeRequest(argumentsValue: unknown) {
  return {
    ...easelPaperSlidesInputSchema.parse(argumentsValue),
    operation: 'paperslides.run' as const
  }
}

import { z } from 'zod'
import { easelXhsNoteInputSchema } from '../../shared/media/easel-xhs-note'

export const easelXhsNoteTool = {
  name: 'easel_xhs_note',
  description:
    'Use mode=materials with 1-50 relative workspace materialPaths to run original deterministic intake: source IDs and 400-character text previews, framesPerVideo defaults to6;0 performs metadata-only intake;0-300frames per video within the existing300total-frame inventory capacity, actual image/media checks and materials.json. outputDirectory may select a new outputs directory; omission creates one. Captions, usages, strategies and semantic analysis remain unfilled; does not transcribe audio. Keep the original inventory snapshot; enrich a new working copy before authoring. Reuse the existing assets library for imports. Check original note metadata and the 2000-4000-character H2 draft, or bundle an existing approved draft. Image notes require 3-9 ordered 3:4 cards. Video notes require 6-12 ordered 2-8-second shots totaling 15-90 seconds and one actual cover. Preserve meta.shots narration, on_screen_text, visual and optional material_ref IDs; this delivers a storyboard and cover, not a rendered movie. cardImagePaths aligns with meta.cards: null for html_card, workspace image paths for prepared text_on_photo/collage. Omit it for all HTML. HTML slots require inputPath and style; HTML contains only those slots in order. Uses the original card owner for real HTML audits. Preserves static PNG/JPEG/WEBP bytes and hashes, copies selected image materials and video-shot image/video/audio/text references into the portable bundle. Selected video frames from intake are checked and copied into bundle-relative reference paths too, up to300total frame references per note. Semantic and rights review remains unverified. Immutable original slug/date outputs and completed records; failed validation publishes no bundle. Does not publish or certify factual/copy review or rights. No credentials, endpoints or external paths.',
  inputSchema: z.toJSONSchema(easelXhsNoteInputSchema, { io: 'input' })
}
export function parseEaselXhsNoteRequest(value: unknown) {
  return { ...easelXhsNoteInputSchema.parse(value), operation: 'xhs.run' as const }
}

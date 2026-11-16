import type { EaselPublicationDraft, EaselPublicationPlatform } from './easel-publication'

export const isVideo = (path: string): boolean =>
  /\.(mp4|mov|flv|mkv|avi|webm|m4v|wmv|ts|mpe?g)$/i.test(path)
export const isImage = (path: string): boolean =>
  /\.(png|jpe?g|gif|webp|bmp|svg|avif|heic)$/i.test(path)
export const effective = (
  draft: Pick<EaselPublicationDraft, 'body' | 'overrides'>,
  key: EaselPublicationPlatform['key']
): string => draft.overrides[key] ?? draft.body

export function selectMedia(media: readonly string[], path: string): string[] {
  if (media.includes(path)) {
    return media.filter((item) => item !== path)
  }
  if (isVideo(path)) {
    if (media.some((item) => !isVideo(item))) {
      throw new Error('图片和视频不能混选')
    }
    return [path]
  }
  if (media.some(isVideo)) {
    throw new Error('图片和视频不能混选')
  }
  return [...media, path]
}

export function gaps(
  draft: Pick<EaselPublicationDraft, 'title' | 'body' | 'overrides' | 'media'>,
  platform: EaselPublicationPlatform
): string[] {
  const issues: string[] = []
  if (platform.title && draft.title.length > platform.title) {
    issues.push(`标题超过${platform.title}字`)
  }
  const body = effective(draft, platform.key)
  if (body.length > platform.body) {
    issues.push(`正文超过${platform.body}字`)
  }
  if (!body.trim()) {
    issues.push('正文为空')
  }
  if (platform.title && !draft.title.trim()) {
    issues.push('标题为空')
  }
  if (
    platform.media === 'video' &&
    !draft.media.some((path) => /\.(mp4|mov|webm|mkv|avi|m4v|flv|ts)$/i.test(path))
  ) {
    issues.push('需视频（mp4/mov/webm/mkv/avi/m4v/flv/ts）')
  }
  if (platform.media === 'image-or-video' && !draft.media.length) {
    issues.push('需图片或视频')
  }
  return issues
}

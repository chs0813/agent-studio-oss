import { easelPublicationPlatforms } from '../../../../../src/shared/media/easel-publication.ts'

export const platforms = easelPublicationPlatforms
export const emptyDraft = () => ({
  title: '',
  body: '',
  tags: '',
  platforms: ['xiaohongshu', 'douyin'],
  overrides: {},
  media: []
})

import { expect, it } from 'vitest'
import {
  easelPublicationDraftSchema,
  easelPublicationPlatforms,
  easelPublicationReadSchemas
} from './easel-publication'
import { gaps, selectMedia } from './easel-publication-draft-validation'

const draft = {
  title: '标题',
  body: '正文',
  tags: '',
  platforms: ['douyin'],
  overrides: {},
  media: []
}
it('keeps all seven original platform text limits and media requirements', () => {
  expect(easelPublicationPlatforms.map((p) => [p.key, p.title, p.body, p.media])).toEqual([
    ['xiaohongshu', 20, 1000, 'image-or-video'],
    ['douyin', 55, 55, 'video'],
    ['kuaishou', 30, 1000, 'image-or-video'],
    ['weixin-channels', 0, 1000, 'video'],
    ['zhihu', 0, 5000, 'optional'],
    ['bilibili', 80, 2000, 'video'],
    ['wechat-oa', 64, 20000, 'image-or-video']
  ])
})
it('preserves content for adaptation beyond platform publication limits and rejects invalid legacy fields', () => {
  const legacy = {
    ...draft,
    body: '长正文'.repeat(10000),
    overrides: { douyin: '平台版本'.repeat(10000) }
  }
  expect(easelPublicationDraftSchema.parse(legacy)).toEqual(legacy)
  expect(
    easelPublicationDraftSchema.safeParse({ ...draft, platforms: ['douyin', 'douyin'] }).success
  ).toBe(false)
  expect(
    easelPublicationDraftSchema.safeParse({ ...draft, overrides: { bogus: 'text' } }).success
  ).toBe(false)
  expect(easelPublicationDraftSchema.safeParse({ ...draft, loggedIn: true }).success).toBe(false)
  expect(
    easelPublicationReadSchemas.some(
      (s) => s.safeParse({ operation: 'publication.save', draft }).success
    )
  ).toBe(false)
})
it('keeps original single-video selection and rejects mixed pictures and video', () => {
  expect(selectMedia(['outputs/a.mp4'], 'outputs/b.mov')).toEqual(['outputs/b.mov'])
  expect(selectMedia(['outputs/a.png'], 'outputs/b.jpg')).toEqual([
    'outputs/a.png',
    'outputs/b.jpg'
  ])
  expect(selectMedia(['outputs/a.png', 'outputs/b.jpg'], 'outputs/a.png')).toEqual([
    'outputs/b.jpg'
  ])
  expect(() => selectMedia(['outputs/a.png'], 'outputs/b.mp4')).toThrow('不能混选')
  expect(() => selectMedia(['outputs/a.mp4'], 'outputs/b.jpg')).toThrow('不能混选')
})
it('distinguishes selectable videos from the original publication-format rules and checks platform overrides', () => {
  const douyin = easelPublicationPlatforms.find((p) => p.key === 'douyin')
  if (!douyin) {
    throw new Error('Missing original platform')
  }
  expect(gaps({ ...draft, media: ['outputs/a.wmv'] }, douyin).join(' ')).toContain('需视频')
  expect(gaps({ ...draft, media: ['outputs/a.MP4'] }, douyin)).toEqual([])
  expect(
    gaps(
      { ...draft, body: '长'.repeat(1000), overrides: { douyin: '短' }, media: ['outputs/a.mp4'] },
      douyin
    )
  ).toEqual([])
})

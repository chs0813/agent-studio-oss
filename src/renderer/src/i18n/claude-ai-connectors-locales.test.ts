import i18next from 'i18next'
import { expect, it } from 'vitest'
import en from './locales/en.json'
import zh from './locales/zh.json'
import ja from './locales/ja.json'
import ko from './locales/ko.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import enRuntime from './en-runtime-required.json'

const keys = [
  'title',
  'default',
  'load',
  'skip',
  'help',
  'defaultTitle',
  'defaultHelp',
  'statusLoading',
  'statusUnavailable',
  'untilTicketClosed',
  'statusTemporary',
  'statusAlwaysOn',
  'statusDefaultOn',
  'statusClosed',
  'approvedByUser',
  'requestTitle',
  'grantRecorded',
  'released',
  'grantDetails',
  'relatedTicket',
  'temporaryHelp',
  'effectTiming'
] as const
it.each([
  ['en', en],
  ['zh', zh],
  ['ja', ja],
  ['ko', ko],
  ['es', es],
  ['fr', fr]
] as const)(
  'resolves all connector controls from the %s catalog without an English fallback',
  async (language, catalog) => {
    const instance = i18next.createInstance()
    await instance.init({
      lng: language,
      fallbackLng: false,
      resources: { [language]: { translation: catalog } }
    })
    for (const key of keys) {
      const path = `studio.claudeAiConnectors.${key}`
      expect(instance.t(path, { interpolation: { skipOnVariables: true } })).toBe(
        catalog.studio.claudeAiConnectors[key]
      )
      expect(instance.t(path, { interpolation: { skipOnVariables: true } })).not.toBe(path)
      if (language !== 'en') {
        expect(instance.t(path, { interpolation: { skipOnVariables: true } })).not.toBe(
          en.studio.claudeAiConnectors[key]
        )
      }
    }
  }
)
it('keeps pruned English working through existing literal defaults', async () => {
  const instance = i18next.createInstance()
  await instance.init({ lng: 'en', resources: { en: { translation: enRuntime } } })
  for (const key of keys) {
    const value = en.studio.claudeAiConnectors[key]
    expect(instance.t(`studio.claudeAiConnectors.${key}`, { defaultValue: value })).toBe(value)
  }
  expect(zh.studio.claudeAiConnectors.help).toBe(
    '下一轮 Claude 对话生效，Studio 自带的 MCP 不受影响。'
  )
})

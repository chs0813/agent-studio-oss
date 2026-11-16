import { describe, expect, it } from 'vitest'

import { repairTranslatedValue } from './locale-translation-policy.mjs'

describe('locale-translation-policy bilingual terminology', () => {
  it('translates Chinese UI nouns while preserving product names and commands', () => {
    expect(
      repairTranslatedValue({
        key: 'agentStudio.example',
        enValue: 'Send the agent Room output after git commit via Agent Gateway',
        localeValue: '通过 Agent Gateway 在 git commit 后发送 Agent 的 Room 输出',
        locale: 'zh'
      })
    ).toBe('通过 Agent Gateway 在 git commit 后发送智能体的房间输出')
    expect(
      repairTranslatedValue({
        key: 'auto.settings.azureRepos',
        enValue: 'Use Azure Repos for repository status',
        localeValue: '使用 Azure Repos 获取 Repo 状态',
        locale: 'zh'
      })
    ).toBe('使用 Azure Repos 获取仓库状态')
  })
})

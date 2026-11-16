import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { workBuddyExpertRoleContent, workBuddyExpertText } from '../../shared/workbuddy-expert'
import { listWorkBuddyExperts, parseExpertMarkdown } from './workbuddy-expert-catalog'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

function expert(home: string, marketplace: string, plugin: string, file: string, text: string) {
  const agents = join(home, 'plugins', 'marketplaces', marketplace, 'plugins', plugin, 'agents')
  mkdirSync(agents, { recursive: true })
  writeFileSync(join(agents, file), text)
}

describe('WorkBuddy experts for the role library', () => {
  it('reads name and description from front matter', () => {
    expect(
      parseExpertMarkdown('---\nname: risk-doctor\ndescription: "Finds risk"\n---\n# 风险\n正文')
    ).toEqual({
      name: 'risk-doctor',
      description: 'Finds risk',
      body: '# 风险\n正文',
      localized: {}
    })
  })

  it('reads folded descriptions and the Chinese and English texts an expert gives', () => {
    const parsed = parseExpertMarkdown(
      [
        '---',
        'name: gaokao',
        'description: >-',
        '  持仓健康诊断：',
        '  串行汇总。',
        'description_en: |',
        '  Line one',
        '  line two',
        'displayName:',
        '  zh: 高考顾问',
        '  en: "Gaokao Consultant"',
        'skills:',
        '  - search',
        '---',
        'Body'
      ].join('\n')
    )
    expect(parsed.description).toBe('持仓健康诊断： 串行汇总。')
    expect(parsed.localized).toEqual({
      zh: { name: '高考顾问' },
      en: { name: 'Gaokao Consultant', description: 'Line one\nline two' }
    })
  })

  it('shows each expert and its team in the UI language, with bundled Chinese for gaps', async () => {
    const home = mkdtempSync(join(tmpdir(), 'workbuddy-experts-'))
    folders.push(home)
    expert(
      home,
      'cb_teams_marketplace',
      'deep-research',
      'research.md',
      '---\nname: research_subagent\ndescription: Researches\n---\nGo.'
    )
    const manifest = join(
      home,
      'plugins/marketplaces/cb_teams_marketplace/plugins/deep-research/.codebuddy-plugin'
    )
    mkdirSync(manifest, { recursive: true })
    writeFileSync(join(manifest, 'plugin.json'), JSON.stringify({ description: 'Deep research' }))
    const [listed] = await listWorkBuddyExperts(home)
    if (!listed) {
      throw new Error('expert not listed')
    }
    expect(workBuddyExpertText(listed, 'en')).toEqual({
      name: 'research_subagent',
      description: 'Researches',
      teamDescription: 'Deep research'
    })
    const zh = workBuddyExpertText(listed, 'zh')
    expect(zh.description).toContain('主调研')
    expect(zh.teamDescription).toContain('深度调研')
    expect(workBuddyExpertRoleContent(listed)).toContain('主调研')
  })

  it('lists experts by team from the expert marketplaces only', async () => {
    const home = mkdtempSync(join(tmpdir(), 'workbuddy-experts-'))
    folders.push(home)
    expert(
      home,
      'experts',
      'a-share',
      'advisor.md',
      '---\nname: advisor\ndescription: Leads\n---\nLead the team.'
    )
    expert(home, 'experts', 'a-share', 'pricer.md', '---\nname: pricer\n---\nPrice it.')
    expert(home, 'codebuddy-plugins-official', 'tool', 'x.md', '---\nname: x\n---\nNot an expert.')
    const experts = await listWorkBuddyExperts(home)
    expect(experts.map((entry) => [entry.key, entry.teamSize])).toEqual([
      ['experts/a-share/advisor', 2],
      ['experts/a-share/pricer', 2]
    ])
    const content = workBuddyExpertRoleContent(experts[0]!)
    expect(content).toContain('Leads')
    expect(content).toContain(experts[0]!.path)
    expect(content.length).toBeLessThanOrEqual(8000)
  })

  it('takes Chinese and English from WorkBuddy’s own expert catalog', async () => {
    const home = mkdtempSync(join(tmpdir(), 'workbuddy-experts-'))
    folders.push(home)
    expert(
      home,
      'experts',
      'design-experts',
      'prompt.md',
      '---\nname: prompter\ndescription: Writes prompts\n---\nGo.'
    )
    expert(
      home,
      'experts',
      'a-share',
      'risk-doctor.md',
      '---\nname: risk-doctor\ndescription: Risk\n---\nGo.'
    )
    const cache = join(home, 'app', 'cache', 'experts')
    mkdirSync(cache, { recursive: true })
    writeFileSync(
      join(cache, 'manifest.json'),
      JSON.stringify({
        experts: [
          {
            expertType: 'agent',
            agentName: 'prompter',
            plugin: 'other-plugin',
            profession: { zh: '提示词工程师', en: 'Prompt Engineer' },
            description: { zh: '写提示词', en: 'Writes prompts well' }
          },
          {
            expertType: 'team',
            agentName: 'lead',
            plugin: 'a-share',
            description: { zh: 'A股研究团队', en: 'A-share team' },
            members: [{ id: 'risk-doctor', profession: { zh: '风险诊断师', en: 'Risk Doctor' } }]
          },
          'not an entry'
        ]
      })
    )
    const experts = await listWorkBuddyExperts(home)
    const prompter = experts.find((entry) => entry.name === 'prompter')
    const doctor = experts.find((entry) => entry.name === 'risk-doctor')
    if (!prompter || !doctor) {
      throw new Error('experts not listed')
    }
    expect(workBuddyExpertText(prompter, 'zh')).toMatchObject({
      name: '提示词工程师',
      description: '写提示词'
    })
    expect(workBuddyExpertText(prompter, 'en').description).toBe('Writes prompts well')
    expect(workBuddyExpertText(doctor, 'zh')).toMatchObject({
      name: '风险诊断师',
      teamDescription: 'A股研究团队'
    })
    expect(workBuddyExpertText(doctor, 'en')).toMatchObject({
      name: 'Risk Doctor',
      description: 'Risk',
      teamDescription: 'A-share team'
    })
  })
})

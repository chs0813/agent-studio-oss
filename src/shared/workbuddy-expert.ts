/** One expert installed in WorkBuddy, as the role library offers it for import. */
export type WorkBuddyExpert = {
  /** marketplace/plugin/agent, stable across reads. */
  key: string
  /** The plugin the expert belongs to; several experts in one plugin form a team. */
  team: string
  teamSize: number
  name: string
  description: string
  /** The opening of the expert's own instructions. */
  summary: string
  /** The expert's Markdown file; an imported role points the Agent to it. */
  path: string
  /** Chinese and English names and descriptions, where the expert or its plugin gives them. */
  localized?: Partial<Record<WorkBuddyLanguage, { name?: string; description?: string }>>
  /** What the expert's plugin, the team, does, in its own text and in each language given. */
  teamDescription?: { text: string } & Partial<Record<WorkBuddyLanguage, string>>
}

export type WorkBuddyLanguage = 'zh' | 'en'

/** The name and descriptions to show in a UI language, falling back to the expert's own text. */
export function workBuddyExpertText(
  expert: WorkBuddyExpert,
  language: WorkBuddyLanguage
): { name: string; description: string; teamDescription: string } {
  const text = expert.localized?.[language]
  return {
    name: text?.name || expert.name,
    description: text?.description || expert.description,
    teamDescription: expert.teamDescription?.[language] || expert.teamDescription?.text || ''
  }
}

/**
 * The role text an imported expert becomes. A role is attached to every turn, and an expert's
 * instructions can run to tens of thousands of characters, so the role carries the expert's
 * description and opening and sends the Agent to the full file, which also keeps it current.
 */
export function workBuddyExpertRoleContent(expert: WorkBuddyExpert): string {
  return [
    `你按 WorkBuddy 专家「${expert.name}」（${expert.team}）的设定工作。`,
    workBuddyExpertText(expert, 'zh').description,
    `完整设定在 ${expert.path}，开始一项新工作前先读它，以它为准。`,
    '',
    expert.summary
  ]
    .filter((line, index) => index === 3 || line.trim())
    .join('\n')
    .slice(0, 7900)
}

/**
 * The role text a whole expert team becomes: the Agent leads the team, taking each member's
 * setup for the part of the work it covers. Each member is named with its file, not inlined.
 */
export function workBuddyTeamRoleContent(
  team: string,
  experts: readonly WorkBuddyExpert[]
): string {
  return [
    `你按 WorkBuddy 专家团「${team}」的设定工作，按工作内容选用下面成员的设定。`,
    '开始一项新工作前，先读与它相关的成员设定文件，以文件为准。',
    '',
    ...experts.map(
      (expert) =>
        `- ${expert.name}：${workBuddyExpertText(expert, 'zh').description}（${expert.path}）`
    )
  ]
    .join('\n')
    .slice(0, 7900)
}

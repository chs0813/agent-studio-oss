import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import type { EaselCapabilitySection } from '../../../../shared/media/easel-workbench-view'

export type EaselCapabilityChoice = {
  id: string
  title: string
  section: EaselCapabilitySection
  skillId?: string
}

export function EaselCapabilityMenu({
  selected,
  disabled,
  onSelect
}: {
  selected: string | null
  disabled: boolean
  onSelect: (choice: EaselCapabilityChoice) => void
}): React.JSX.Element {
  const groups: { title: string; items: EaselCapabilityChoice[] }[] = [
    {
      title: translate('agentStudio.easel.catalog', '目录'),
      items: [
        {
          id: 'catalog',
          title: translate('agentStudio.easel.allCapabilities', '全部能力'),
          section: 'skills'
        }
      ]
    },
    {
      title: translate('agentStudio.easel.discover', '选题'),
      items: [
        {
          id: 'trends',
          title: translate('agentStudio.easel.trends', '热点话题'),
          section: 'trends'
        },
        { id: 'news', title: translate('agentStudio.easel.news', '行业资讯'), section: 'news' },
        { id: 'rss', title: translate('agentStudio.easel.rss', 'RSS 订阅'), section: 'rss' },
        {
          id: 'breakdown',
          title: translate('agentStudio.easel.breakdown', '竞品与爆款分析'),
          section: 'breakdown'
        }
      ]
    },
    {
      title: translate('agentStudio.easel.create', '创作'),
      items: [
        {
          id: 'images',
          title: translate('agentStudio.easel.images', '图文与图片'),
          section: 'skills',
          skillId: 'ai-image-gen'
        },
        {
          id: 'video',
          title: translate('agentStudio.easel.video', '短视频'),
          section: 'skills',
          skillId: 'auto-short-video'
        },
        {
          id: 'voice',
          title: translate('agentStudio.easel.voice', '配音与字幕'),
          section: 'skills',
          skillId: 'tts-voiceover'
        },
        {
          id: 'templates',
          title: translate('agentStudio.easel.templates', '内容模板'),
          section: 'templates'
        }
      ]
    },
    {
      title: translate('agentStudio.easel.publish', '发布'),
      items: [
        {
          id: 'publication',
          title: translate('agentStudio.easel.publication', '多平台发布准备'),
          section: 'publication'
        },
        {
          id: 'calendar',
          title: translate('agentStudio.easel.calendar', '排期与发布记录'),
          section: 'planning'
        }
      ]
    },
    {
      title: translate('agentStudio.easel.data', '数据'),
      items: [
        {
          id: 'data-report',
          title: translate('agentStudio.easel.report', '数据追踪与报表'),
          section: 'skills',
          skillId: 'data-report'
        },
        {
          id: 'postmortem',
          title: translate('agentStudio.easel.postmortem', '内容复盘'),
          section: 'skills',
          skillId: 'skill-content-postmortem'
        },
        {
          id: 'strategy',
          title: translate('agentStudio.easel.strategy', '策略建议'),
          section: 'skills',
          skillId: 'skill-strategy-advisor'
        }
      ]
    }
  ]
  return (
    <aside
      className="col-start-1 row-start-2 row-span-2 scrollbar-sleek min-h-0 overflow-y-auto border-r p-2"
      aria-label={translate('agentStudio.easel.capabilities', '内容能力')}
    >
      {groups.map((group) => (
        <section key={group.title} className="mb-4 space-y-1">
          <h2 className="px-2 py-1 text-xs font-medium text-muted-foreground">{group.title}</h2>
          {group.items.map((choice) => (
            <Button
              key={choice.id}
              variant={selected === choice.id ? 'secondary' : 'ghost'}
              disabled={disabled}
              className="h-auto w-full justify-start whitespace-normal px-2 py-2 text-left text-xs"
              aria-pressed={selected === choice.id}
              onClick={() => onSelect(choice)}
            >
              {choice.title}
            </Button>
          ))}
        </section>
      ))}
    </aside>
  )
}

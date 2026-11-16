import { HIRE_SYSTEM_RULE_GUIDANCE } from './studio-hire-request'
import { weeklySchedule, type StudioRoutine } from './studio-routine'

/**
 * Starting shapes for departments. A department starts lean: one manager who owns its tickets,
 * does the work alone or with temporary helpers in their own session, and asks the think tank to
 * hire permanent staff only when the same work keeps coming. The think tank is the exception: it
 * deliberates, so it starts with three seats meant for three different systems.
 */
export type DepartmentFunction = 'think_tank' | 'business_development' | 'efficiency' | 'operations'

export type DepartmentPresetPost = {
  name: string
  lead: boolean
  roleTemplateId: string | null
  responsibilities: string
}

export type DepartmentPresetRoutine = Pick<StudioRoutine, 'title' | 'goal' | 'schedule' | 'review'>

export type DepartmentPreset = {
  function: DepartmentFunction | null
  posts: readonly DepartmentPresetPost[]
}

/**
 * The routines an organization-wide function starts with. Both review themselves: their real
 * output (proposals, staffing changes) already goes to the think tank and, when it must, to you.
 */
export const FUNCTION_ROUTINES: Partial<Record<DepartmentFunction, DepartmentPresetRoutine[]>> = {
  business_development: [
    {
      title: '每周商机搜寻',
      goal: [
        '搜寻本周可以落地的商机：市场变化、平台政策、同类账号和产品的数据。',
        '值得做的用 studio_submit_proposal 交给智囊团（每周默认最多 3 个，宁缺毋滥，特殊情况可以向用户申请例外）；',
        '用 studio_deliver_ticket 汇报看了哪些方向、提交了哪些、放弃了哪些及原因。'
      ].join(''),
      schedule: weeklySchedule(1, 9),
      review: 'auto'
    }
  ],
  efficiency: [
    {
      title: '每周工具与模型调研',
      goal: [
        '了解各智能体系统、模型和常用工具本周的新版本、新功能与社区反馈，',
        '用 studio_staffing_overview 对照现有配置，能提升效率或质量的用 studio_propose_staffing 提出；',
        '用 studio_deliver_ticket 汇报发现、建议和依据。'
      ].join(''),
      schedule: weeklySchedule(5, 9),
      review: 'auto'
    }
  ]
}

const managerDuties = (name: string) =>
  [
    `你是${name}的部门经理，对本部门工单的结果负责。`,
    '你只负责接收工单、设计、规划、分派、验收、审核和反馈，不亲自执行；',
    '执行交给本部门的执行员工（默认非 Claude 系统），没有合适的员工时用 studio_request_hire 申请，系统默认选 Claude 以外的，由智囊团批准。',
    HIRE_SYSTEM_RULE_GUIDANCE
  ].join('')

function manager(name: string, roleTemplateId: string | null, extra = ''): DepartmentPreset {
  return {
    function: null,
    posts: [
      {
        name: `${name}经理`,
        lead: true,
        roleTemplateId,
        responsibilities: managerDuties(name) + extra
      }
    ]
  }
}

/** Content work has ready-made pipelines (Easel and other n8n workflows) behind 自动化. */
const MEDIA_TOOLS =
  '内容的选题、制作和发布先用 studio_list_workflows 看有没有现成的工作流（如 Easel），合适就用 studio_run_workflow 运行。'

const THINK_TANK: DepartmentPreset = {
  function: 'think_tank',
  posts: [
    {
      name: '主持人',
      lead: true,
      roleTemplateId: 'edict.zhongshu',
      responsibilities:
        '主持讨论并收敛：讨论结束后写决策纪要，判断哪些事可以由智囊团自行决定、哪些必须交给用户批准；审批部门的招聘申请。'
    },
    {
      name: '评审',
      lead: false,
      roleTemplateId: 'edict.menxia',
      responsibilities: '从风险、可行性和代价的角度质疑方案，指出遗漏。'
    },
    {
      name: '研究',
      lead: false,
      roleTemplateId: 'edict.qintianjian',
      responsibilities: '用数据和事实检验观点，补充讨论缺少的信息。'
    }
  ]
}

const BUSINESS_DEVELOPMENT: DepartmentPreset = {
  function: 'business_development',
  posts: [
    {
      name: '商业开发经理',
      lead: true,
      roleTemplateId: null,
      responsibilities: [
        '寻找可以落地的商机。每个机会用 studio_submit_proposal 交给智囊团评估：',
        '写清机会是什么、依据的数据和来源、需要的投入、怎样算验证成功。每周最多 3 个，宁缺毋滥。'
      ].join('')
    }
  ]
}

const EFFICIENCY: DepartmentPreset = {
  function: 'efficiency',
  posts: [
    {
      name: '效能经理',
      lead: true,
      roleTemplateId: 'edict.libu_hr',
      responsibilities: [
        '让每个岗位用合适的系统和模型。用 studio_staffing_overview 查看每个智能体的系统、模型档位、岗位和工单表现；',
        '发现不合适时用 studio_propose_staffing 提出调整（改某个智能体的档位，或改某个系统的档位对应哪个模型），由智囊团批准。',
        '定期了解各系统、模型和工具的新变化，与现有配置对比，提出能提升效率或质量的建议。'
      ].join('')
    }
  ]
}

const MATCHES: readonly [readonly string[], (name: string) => DepartmentPreset][] = [
  [['智囊', 'think tank'], () => THINK_TANK],
  [['商业开发', '商机', '商务拓展', 'business development', 'bd'], () => BUSINESS_DEVELOPMENT],
  [
    ['开发', '研发', '技术', 'dev', 'engineering'],
    (name) => manager(name, 'studio.project-coordinator')
  ],
  [['运维', '基础设施', 'ops', 'infra'], (name) => manager(name, 'edict.gongbu')],
  [['调研', '研究', '情报', 'research'], (name) => manager(name, 'edict.qintianjian')],
  [['效能', '人事', 'hr', 'people'], () => EFFICIENCY],
  [
    ['自媒体', '内容', '运营', 'media', 'content'],
    (name) => manager(name, 'studio.project-coordinator', MEDIA_TOOLS)
  ]
]

export function departmentPreset(name: string): DepartmentPreset {
  const key = name.trim().toLowerCase()
  const match = MATCHES.find(([words]) => words.some((word) => key.includes(word)))
  return match ? match[1](name.trim()) : manager(name.trim(), 'studio.project-coordinator')
}

export const socialCases = [
  {
    key: 'xiaohongshu',
    name: '小红书',
    language: 'zh',
    min: 300,
    max: 800,
    titleMax: 20,
    tagsMin: 5,
    tagsMax: 10,
    size: [1080, 1440]
  },
  {
    key: 'douyin',
    name: '抖音',
    language: 'zh',
    min: 0,
    max: 55,
    titleMax: 55,
    tagsMin: 3,
    tagsMax: 5,
    size: [1080, 1920]
  },
  {
    key: 'bilibili',
    name: 'B站',
    language: 'zh',
    min: 0,
    max: null,
    titleMax: 40,
    tagsMin: 4,
    tagsMax: 10,
    size: [1920, 1080]
  },
  {
    key: 'weibo',
    name: '微博',
    language: 'zh',
    min: 0,
    max: 140,
    titleMax: null,
    tagsMin: 1,
    tagsMax: 3,
    size: null
  },
  {
    key: 'wechat',
    name: '公众号',
    language: 'zh',
    min: 1000,
    max: 3000,
    titleMax: 64,
    tagsMin: 0,
    tagsMax: 0,
    size: [900, 383]
  },
  {
    key: 'zhihu',
    name: '知乎',
    language: 'zh',
    min: 800,
    max: 3000,
    titleMax: null,
    tagsMin: 1,
    tagsMax: null,
    size: null
  },
  {
    key: 'x',
    name: 'X / Twitter',
    language: 'en',
    min: 0,
    max: null,
    titleMax: null,
    tagsMin: 1,
    tagsMax: 2,
    size: null
  },
  {
    key: 'linkedin',
    name: 'LinkedIn',
    language: 'en',
    min: 0,
    max: null,
    titleMax: null,
    tagsMin: 3,
    tagsMax: 5,
    size: [1080, 1080]
  }
]

export const socialSource = {
  disclosure: '用户提供的虚构写作练习材料，全部例子只用于隔离工程验收，不代表真实调查或效果。',
  topic: '把每周一段的写作练习安排清楚',
  goal: '互动与收藏，不卖课，不引流咨询，不发布到真实平台。',
  method: {
    frequency: '每周一段',
    duration: '40分钟',
    draftLength: '150字',
    steps: [
      {
        name: '选题',
        minutes: 10,
        detail: '选一个读者今天会遇到的场景，写下读者需要知道的一个信息。'
      },
      {
        name: '起草',
        minutes: 15,
        detail: '写一个约150字的段落，先写事实，不边写边补漂亮形容词。'
      },
      { name: '检查', minutes: 5, detail: '检查主语、具体动作、事实依据；圈出没有内容的形容词。' },
      { name: '重写', minutes: 10, detail: '补回缺失的信息，删掉空句，结尾留一个开放问题。' }
    ],
    englishGlossary:
      '40 minutes; 150 Chinese characters; choose a topic, draft, check, rewrite. Do not translate 150字 as 150 words.'
  },
  material: [
    '以下是提供的练习说明和虚构示例，不是用户调查，也不是付费课程。读者是刚开始练习写作的成人。目标不是给每个人规定一套作息，而是提供一个能对照自己日程的方法：每周先写一段，暂时不追求长篇。安排不合适，可以调整时间；这份材料没有比较其他方法，也没有效果保证。',
    '第一步选题，用10分钟。先写出一个具体读者和场景，再问这一段要帮读者弄明白什么。题目“写得更好”太宽；题目“怎样在周二晚上留出一次练习时间”能让人知道要讨论什么。一次只选一个问题，没选上的问题放进待写清单。清单是备忘，不是必须完成的作业。',
    '第二步起草，用15分钟，写约150字。先把已经知道的事实放进去，再补一句说明。不要同时查很多材料或追着每个词改。遇到没提供的数据，在旁边标注“待确认”，暂时不把它写成事实。150字只是本次练习的约定，不是平台字数要求，也不是对所有文体的限制。',
    '第三步检查，用5分钟。读者能找到“谁做什么”吗？段落里的时间、数量和条件有没有说清楚？有没有把愿望写成结果？这次只看主语、动作和事实依据三件事。没有证据的结论可以删掉，或者改成待确认的问题。检查表不是考试分数，也不能据此证明写作水平提升。',
    '第四步重写，用10分钟。先补缺失信息，再删重复表达，最后看结尾是否留下了一个读者能回答的问题。把“这能带来巨大改变”改成“这次练习先安排一个40分钟时段”，是在交代安排，不是在承诺效果。重写后保留初稿，下一次可以对照自己修改了哪些句子。',
    '虚构示例A：初稿只有“要提升表达，利用好时间”。检查后发现没有具体动作，改稿补了“把一次练习写进日历，开始前先选一个场景”。这个例子展示修改位置，没有真实读者反馈、点击数据或训练成绩。不能把它改写成某位学员的亲测经历。',
    '虚构示例B：初稿把两个问题放在同一段，一半写安排时间，一半谈寻找素材。改稿把素材问题移进待写清单，只保留如何安排一次练习。取舍来自这份示例的写作目标，不能推出所有文章都应该只有一个话题；需要多章节的文章仍可以展开。',
    '虚构示例C：一段说明写了“按时完成就会进步”，但材料没有效果证明。改稿只交代练习频率、时长和步骤，再问读者哪一步最难开始。这个开放问题用来收集交流，不是为了替用户判断能力，也不要求用户公开个人资料。',
    '练习记录可以只存题目、初稿、检查时圈出的句子和改稿。可以按日期建本地文件夹，也可以记在现有笔记中。这份方法不要求购买工具、报名课程或上传文章。记录属于读者自己；没有公开授权，就不把别人的记录改成帖子里的案例。',
    '讨论时先问具体困难：选题时问题太宽，起草时反复修改，检查时不知道看哪里，还是重写时舍不得删句？四种困难可以分别讨论。评论里出现新的数据或个人经历，应先确认来源和分享范围，不把一条评论当成普遍规律。',
    '复用为不同平台时，保留40分钟、约150字和四步的含义。短视频可以只讲一个环节，但完整脚本仍应说明它在四步中的位置。长文可以用三个提供的例子解释取舍。不要为了凑字数重复同一段，也不要给例子补销量、成功率或真实学员评价。',
    '收尾可以邀请读者收藏步骤、评论最难的一步，或者提出下次想讨论的问题。真实发布以后，再用已获授权的反馈判断内容是否易懂。本批没有发布结果，不能写“数据证明受欢迎”。也没有实时热点证据，话题只选择与写作练习相关的词，不宣称它们正在热门。'
  ],
  platforms: socialCases,
  constraintsBasis:
    '按迁移的原platform-specs/content-formats/hashtag-strategy制作；不宣称已更新或验证当前平台政策。',
  variants:
    '每个平台主稿1份+独立变体2份，共24份帖子；保留同一素材事实，换切入点与钩子，不机械重复段落。'
}

export const socialProfile = {
  name: '八平台社媒验收',
  files: {
    'identity.md':
      '# 身份\n品牌：轻行写作实验室。英文品牌：LightSteps Writing Lab。只用于隔离工程验收。',
    'audience.md': '# 受众\n中文成人写作初学者；X/LinkedIn兜底版用英文解释同一材料。',
    'style.md':
      '# 表达\n温和、具体、短段落。只描述提供素材，不编学员亲测、统计或训练效果。图文可用少量emoji。',
    'platforms.md': '# 平台\n主线：小红书、抖音、B站、微博、公众号、知乎；次要兜底：X和LinkedIn。',
    'preferences.md':
      '# 发布和标签\nposting_schedule：工作日20:30（Asia/Shanghai），仅为本画像提供的试投时段，未证实平台最优时间。hashtag_sets：写作、写作练习、成人写作、练习记录、轻行写作实验室；英文WritingPractice、WritingTips、LightStepsWritingLab。平台内轮换相关组合，禁止虚构实时热点、外链、效果、销量；不使用保证、逆袭、闭眼入、全网第一。'
  }
}
export const socialTaskInput = `执行完整social-content技能，把以下提供素材原生改写为所列八个平台的主稿与两个变体，品牌/语气/受众/时段/常用标签来自当前画像。完整交付平台正文、互动策略、视觉方向和跨平台联动；本批只保存本地，不联网，不出图、不生成视频，不发布。\n${JSON.stringify(socialSource)}`

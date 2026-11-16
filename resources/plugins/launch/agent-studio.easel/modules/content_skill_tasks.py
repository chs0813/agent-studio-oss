"""Prepare original skill instructions for the existing Studio Agent session owner."""
from content_paths import digest
from content_skills import ROOT
from content_profiles import execute as profile_operation
from skill_resource_prompt import section, resource_path
import factory_cli


def prepare(paths, request: dict, document: dict, resources: list | None, *,
            publication_intent='prepare') -> dict:
    if resources is None:
        raise ValueError("This skill's task dependencies have not been migrated yet")
    user_input = request.get("input", "")
    if not isinstance(user_input, str) or not user_input.strip() or len(user_input) > 16000:
        raise ValueError("Provide skill input (up to 16000 characters)")
    name = document["entry"]["name"]
    sections = [f"请执行 /{name}。以下是原 Easel 技能说明及其参考资料。",
                "遵循原技能的输入、输出格式和质量自检，不编造数字或事实。",
                "资料已随 Studio 内置；原文的独立 Easel 安装路径仅作来源参考。只使用本次接线明确提供的路径和接口，缺失时报告阻塞，不到旧安装目录查找或另行安装 Easel。",
                "## SKILL.md\n" + document["markdown"]]
    references = []
    if name == 'skill-record-card':
        import json
        import sys
        script = resource_path(ROOT, name, 'scripts/card.py')
        sections.append('## Studio 内置执行路径\n原文中的独立安装路径只作来源参考。'
                        '实际脚本、解释器和写入根目录如下；启动子进程时明确设置 EASEL_ROOT，'
                        '不读取或安装独立 Easel。只在用户确认访谈字段后执行 new/revise，保留修订历史。\n'
                        + json.dumps({'program': sys.executable, 'script': str(script),
                                      'env': {'EASEL_ROOT': str(paths.workspace)}}, ensure_ascii=False))
    for resource in resources:
        filename = resource["filename"]
        path = resource_path(ROOT, name, filename)
        if digest(path) != resource["sha256"]:
            raise ValueError("Original skill resource hash mismatch")
        sections.append(section(name, filename, path))
        references.append({"filename": filename, "sha256": "sha256:" + resource["sha256"]})
    profile = request.get("profile") or paths.selected()
    if profile:
        context = profile_operation(paths, {"operation": "profiles.context", "name": profile})
        sections.append(f"## 创作者画像：{profile}\n" + context["content"])
    if name in ('skill-profile-builder', 'skill-profile-manager', 'skill-brand-onboarding'):
        from profile_task import instructions
        sections.append(instructions(paths))
    if name in ('skill-content-calendar-log', 'skill-event-calendar', 'skill-publish-log'):
        from calendar_log_task import instructions
        sections.append(instructions(paths))
    if name == 'asset-manager':
        sections.append('## 素材共享接线\n原 assets.py 的检测、筛选和归档规则已迁入现有素材 owner。'
            '使用原生 easel_assets 工具：action 为 scan/list/search/tag/report/archive。'
            '禁止运行原文独立脚本或直接写 INDEX.json/tags.json；标签使用返回的 id。'
            'list/search/report 可使用 platform/assetType/date/tags，以及含两端的 since/until（YYYY-MM-DD）；'
            '多个筛选条件取交集，起止反向会返回空集，缺一端表示单边日期范围。'
            'archive 的 path 相对于 outputs，默认 apply=false 预览；只有用户明确授权移动时，'
            '才携带当前预览的 expectedPlanHash 并设置 apply=true。'
            '保留产物引用及已有别名对应文件，报告 protected/conflict/failed，不伪造全部归档成功。'
            '未提供原生工具时只能预览，不能自己设定私有引用校验字段或直接移动文件。'
            '归档保持素材 id、标签和选择，随后用 list/search 读回新路径并核对真实字节。')
    if name == 'template-library':
        sections.append('## 模板共享接线\n原 templates.py 已迁入共享模块，不运行原文的独立脚本路径或另写 INDEX。'
            + factory_cli.FILE_CALL + '；不创建新模板存储或索引。\n'
            'request 的 operation 使用 templates.list/get/save/edit/use/delete。get/delete 提供 name；'
            'save 提供 name/content 及可选 category/description/profile；edit 使用相同字段但可省 content；'
            'use 提供 name/values（变量名到值的 JSON 对象），可选新的工作区相对 outputPath，list 可选 category/offset。'
            '先 get/list 预览，再按用户意图操作。删除须已有明确用户授权；只要求预览时不调用 delete。'
            '同名 save 会拒绝覆盖；只有已授权替换时才用 edit。不能手改 INDEX 或伪造 usage_count。'
            '缺失变量保留占位符并返回 warning；报告 value.warning。核对真实 content、entry、output.path/sha256/byteLength；'
            '导出到已有文件会拒绝，不能换名制造“覆盖成功”。重启后用 get/list 读取同一份持久化记录。')
    from planning_task import SKILLS, instructions as planning_instructions
    if name in SKILLS:
        sections.append(planning_instructions(paths, name))
    from attribution_task import MODES, instructions as attribution_instructions
    if name in MODES:
        sections.append(attribution_instructions(paths, name))
    if name == 'skill-publish-analytics':
        from publish_analysis_task import INSTRUCTIONS
        sections.append(INSTRUCTIONS)
    if name == 'skill-data-tracker':
        from tracking_task import INSTRUCTIONS
        sections.append(INSTRUCTIONS)
    from news_intelligence_task import SKILLS as news_skills, instructions as news_instructions
    if name in news_skills:
        sections.append(news_instructions(paths))
    if name == 'xhs-note-creator':
        from xhs_note_task import instructions
        sections.append(instructions(paths))
    if name == 'batch-process':
        from batch_task import instructions
        sections.append(instructions(paths))
    if name == 'auto-short-video':
        from short_video_recipe import instructions as short_video_instructions
        sections.append(short_video_instructions(paths))
    if name in {'video-strategy', 'auto-short-video', 'video-production'}:
        sections.append('## 程序化动效共享渲染\n任务可选择easel_motion renderer=hyperframes或remotion，复用同一motion.render与制作记录。'
                        'HTML/CSS工程选HyperFrames（index.html）；原Remotion FX/React工程选Remotion，'
                        'projectPath为outputs之外、本次任务独立的工作区相对源工程目录；'
                        'compositionId为实际合成ID，entryPoint默认src/index.tsx；fps须匹配该合成。'
                        'outputPath为新的outputs/*.mp4，fps默认30、quality=draft/standard/high。'
                        '插件/n8n复用content.write operation=motion.render；Remotion精确帧用motion.frames/easel_motion_frames，'
                        'outputPath为新的outputs/*.json，指定frames或cuts，span默认4，帧号从0开始并须在实际合成范围内。'
                        '精确帧沿用实际composition帧率，不传fps或quality；span为整数，0偏移的同图检查不会通过转场门。'
                        '返回真实PNG、帧清单、transitionPairs，可交videogates.run做区域断言或转场检查；不替代内容审核。'
                        'Remotion原checks.json以frameRecordId配frameChecksPath交给videogates.run，默认frame为所选记录首帧；'
                        '缺失帧会生成失败报告，记录产物SHA改变则拒绝；transitionThreshold可配置原转场门阈值，默认0.06。'
                        'motion.frames当前不接收HyperFrames工程，不能向该路由传renderer=hyperframes。'
                        'HyperFrames精确帧使用宿主已安装的hyperframes snapshot <源工程目录> '
                        '--at <frame/实际fps的秒数列表> --no-end --describe=false '
                        '--output <尚不存在的outputs子目录>，由命令新建；该命令会替换目标目录已有截图，不能复用已有目录。'
                        '实际fps取工程根data-fps（缺省30），帧号须落在实际合成时长内；'
                        'cuts按cut±span换算成精确秒数，不用均分采样代替。'
                        '--no-end避免追加未请求的尾帧，--describe=false禁用默认外部AI描述。'
                        '保存帧号/实际fps/时间点/PNG相对路径清单，真实前后PNG路径可传videogates.run的transitionPairs。'
                        '核对真实PNG尺寸、所采时刻和切点前后实际画面；该命令缺少或失败时报告阻塞，'
                        '不以占位帧或提前渲染完整片替代预览人审。'
                        '宿主供给所选渲染器和Node22+，不在岗位沙箱另装环境。'
                        'Remotion依赖由宿主按原SDK清单供给，不能在岗位重装；原19个FX资源保持原样，复制成工作文件再编辑。'
                        '缺原stock字体由共享字体owner按需供给：黑体用有授权的Noto并同步临时注册，马善政供给原开源字体；替换记录必须审阅。'
                        '先设计静态布局，再编写可seek的有限时间动画及真实图片/音视频。'
                        'HyperFrames执行原lint/check；Remotion先bundle/核对composition、真实PNG预览再渲染MP4，浏览器资源错误不交付。'
                        '渲染器不代替原整片九步产线/质量门/确认；检查实际画面、音轨、时序与内容后再用production.list/get回读。'
                        '本机按单worker渲染；缺运行环境报告阻塞。不得把HTML工程当作已完成视频，不生成或声称音乐、素材授权、内容审核完成。')
        sections.append('## 当前 Studio 制作模块接线\n'
                        '先按用户已确认画幅、时长与可选环节执行，不从平台静默推断。'
                        '本入口仅准备任务，不意味着视频已经生成；选定岗位 Agent 经现有 n8n 执行。\n'
                        '优先使用当前会话可用的原生 easel_cards、easel_speech、easel_short_video '
                        '及其他 easel_* 工具，由执行宿主处理浏览器、媒体依赖与服务访问；'
                        '不要因为 Agent 沙箱内缺少这些依赖就安装另一套执行环境。'
                        '无对应原生工具时' + factory_cli.FILE_CALL + '，返回的 value 为原模块结果；不可用须报告阻塞。'
                        '不要在工作区查找原仓库脚本。\n'
                        '现有能力：script.run prepare/validate（原脚本及字数判定）；image.generate '
                        'text2img/img2img/variations（服务配置与访问分别判定）；cards.run render（原图卡与审计）；'
                        'tts.run speak（textPath/outputPath/subtitlePath）；asr.run（本地模型需供给）；'
                        'shortvideo.run assemble（显式size、shots及可选narrationPath/subtitlePath/bgmPath）。\n'
                        'AI动态片段用aivideo.generate或easel_ai_video提交、轮询与下载；'
                        '先查宿主服务配置再验实际访问。动态片段可用video.run做后续剪辑，'
                        '不能把静态图卡说成AI动态视频，也不能把原生声音声明当作音乐或对白验收。'
                        'BGM可选，music.run需可用服务权限；生成失败要如实说明，不伪造音乐或成功。'
                        '成稿须script.run validate通过后再制作；每步检查真实结果，原产物和回执留在outputs。'
                        '当前批只做发布前准备与本地记录，不对外发布。')
    if name == 'ai-image-gen':
        sections.append('## 当前 Studio 生图接线\n优先调用当前岗位会话原生 easel_ai_image，先 mode=check 离线核对配置，再按原技能执行 text2img/img2img/variation；参数和本地输入使用工具契约。宿主读取已有服务配置，不索要、读取、回显或写入凭据。核对实际图片路径、哈希和字节；check 不证明模型可访问，服务拒绝不算完成。')
    if name in {'skill-publish-checklist', 'skill-quality-gate', 'skill-risk-scanner'}:
        sections.append('## 当前 Studio 发布前准备\n按原技能格式审核已有真实内容、元数据与产物；未知信息标为待确认，不虚构账号授权、发布或通过审核。只准备报告，不对外发布；发现问题返回具体修改建议。深度质量/版权判断与本地完整性检查分别记录。')
    if name in {'video-strategy', 'auto-short-video', 'video-production'}:
        sections.append('## 原视频质量门共享检查\n用easel_video_check或content.write operation=videogates.run，输出新的outputs/*.json。'
                        'audioPath检查实际音频max≥-3dB、mean≥-20dB，不可下调阈值；失败后修订成片再验。'
                        'manifestPath检查五项声明及源片/音效文件，projectPath默认清单目录；不证明动画转场已挂载。'
                        'frames=[{imagePath,checks:[{name,region:[x1,y1,x2,y2],type:variance/bright/color,min,...}]}]沿用原像素判定，'
                        '仅分析提供的图片，不证明其来自成片。必须检查gatesPassed及每个失败项；status=passed仅表示操作执行。'
                        'timelinePath=原scenes/segments场表防重叠、长间隙和过短场；layoutPath=原frame/elements矩形布局；'
                        'duplicationPath=原机制/转场场表，referencePath可提供参照机制并导出待人工填写的对照表。'
                        'transitionPairs=[[切点前图片,切点后图片]]按原6%变化阈值；matchPath=原台词/素材窗口列表，'
                        'clipsPath默认对位文档目录，matchSheet=true供给原核验图表及实际帧；复用宿主工具和共享字体，不自行安装。'
                        '所有文档为声明，仅技术或文件窗口检查，不能冒充已挂载到成片或台词语义相符。'
                        '所选门通过不替代原完整九步产线、内容和版权审核。\n')
    if name == 'video-strategy':
        sections.append('## 当前 Studio 视频策略接线\n按用户已确认的渠道、画幅、时长和素材规划。动态生成由 easel_ai_video 执行，后期使用现有 easel_speech、easel_subtitles 和 easel_short_video 工具，其他剪辑沿已移植 video.run 模块契约；MiniMax Hailuo 接口支持 6/10 秒，不把约 4–5 秒静默映射为请求时长。先出策略，不把策略准备当作产物完成。')
    if name == 'ai-video-gen':
        sections.append('## 当前 Studio 视频生成接线\n'
                        '优先使用当前会话的easel_ai_video宿主工具（aivideo.generate模块）。'
                        'check只验证配置；text2video/image2video真实提交原服务、轮询与下载，'
                        '明确prompt、parameters.ratio及duration；image2video需工作区imagePath。'
                        '凭据与地址由宿主已有配置提供，不在任务或工具参数中填写。'
                        '输出真实MP4、制作记录与实际画幅/时长/是否有声音；生成失败如实报告，'
                        '异步外部任务状态不明时不盲目重发。MiniMax Hailuo需要6或10秒，不声明原生音频；Agnes flash按原适配器支持4–12秒。'
                        '视频可交给原video.run、配音/字幕/混音模块；当前仅做发布前准备，不对外发布。')
    if name == 'video-script':
        sections.append('## 视频脚本字数接线\n原 wordcount.py 已复用到同一共享模块，不在工作区查找原仓库脚本。'
                        '先确认目标时长和要点；时长未明确时询问用户。按原技能每分钟250字计算目标口播字数，容差10%。'
                        '只计全部口播，排除时间码、字幕、画面提示和报告，把口播独立保存到工作区 outputs 下。\n'
                        + factory_cli.FILE_CALL + '。\n'
                        '计数输入 {"operation":"text.count","path":"outputs/narration.txt"}；'
                        '校验输入 {"operation":"text.check","path":"outputs/narration.txt","target":125,"tolerance":0.1,"metric":"social_count"}。'
                        '此 target=125 仅为30秒示例，实际按用户明确时长计算。检查 value.exitCode 和 value.check.pass；'
                        '调用完成不代表字数通过，未通过须修订再检查。原技能的完整结构与留存指南仍须逐项执行。')
    if name in {'text-condenser', 'post-formatter', 'copywriting', 'social-content'}:
        sections.append('## 字数脚本接线\n原 wordcount.py 已完整复用到同一共享模块。'
                        '从工作区读取正文文件；不需安装依赖或查找原仓库路径：'
                        + factory_cli.FILE_CALL + '。\n'
                        + 'request输入 {"operation":"text.count","path":"outputs/draft.txt"}；'
                        '校验输入 {"operation":"text.check","path":"outputs/draft.txt","target":140,"tolerance":0.05,"metric":"social_count"}。'
                        '返回 value.check.pass、status、range、actual、adjust、advice、stats；value.exitCode 为原脚本判定的0或1。'
                        'CLI自身成功只代表操作完成，必须检查 value.exitCode/pass，未达标继续修改。'
                        'value.lines 为包含未换行末行的实际行数。'
                        '原 post-formatter 的225±12%示例实际范围198–252；正式200–250要求请用target225、tolerance0.1111111111111111，'
                        '并核对原排版说明要求的中文字符口径。保持成品和报告分开计数，不能把Markdown代码围栏或报告算入正文。')
    if name in {'card-design', 'card-quote', 'card-xiaohongshu', 'poster-hero', 'comparison-card'}:
        sections.append('## 已授权宿主卡片工具\n使用easel_cards。渲染参数mode=render、variant=quote或xiaohongshu、inputPath为完整HTML、outputDirectory、style为swiss/editorial/chinese-ink/cream/dopamine/luxe/journal/terminal/botanical；可选scale=1或2，默认原scale=2。风格必须按原资料选择并锁定，整套保持一致；不要用style字段代替真实设计。quote保留1600×900单图，xiaohongshu保留1080×1440的.card批量元素，poster保留1080×1920整页营销海报，comparison保留完整原对比模板，size为xiaohongshu(1080×1440)、weibo(1080×1080)、wechat(1080×1920)或auto(1080宽，原整页内容高度，初始视口1440高)。size仅用于comparison；table/versus/pros_cons、winner和来源按原技能写入HTML，不由字段自动生成。实际PNG像素受scale影响。审计已有PNG用mode=audit、inputPaths数组。原card_audit.py的FAIL会返回status=rejected、完整audits和空artifacts，修改HTML后重渲，全部PASS才发布。核对输入SHA、产物真实路径/尺寸/字节/SHA、原审计报告；不得跳过密度门禁或假称所有风格已验证。不要传operation、Agent或工作区身份；不存在此工具时用既有配置Python和content_bridge运行operation=cards.run的同一请求，保持原执行边界。')
    if name == 'image-enhance':
        sections.append('## 已授权宿主图片增强工具\n完整原img_enhance.py已接入现有图片执行owner。使用easel_image_enhance，参数inputPath/outputPath、可选scale默认2、auto、denoise、autocontrast、sharpen、contrast、saturation。不要传operation、Agent身份或工作区。这是Lanczos及传统滤镜，不是AI超分或重绘。检查真实路径/字节/SHA、moduleHash及enhancement中的原尺寸、report、denoiseRequested/denoiseApplied、diagnostics；没有OpenCV时原算法会跳过去噪，不得声称已执行。没有此工具时以同样字段加operation=image.enhance，' + factory_cli.FILE_CALL + '；不得放宽sandbox或安装替代依赖。')
    if name == 'data-report':
        sections.append('## 已授权宿主数据报告工具\n先调用easel_data_report，mode=analyze、inputPath读取原脚本统计。然后写3–5条有数据依据的insights，mode=report、inputPath、outputPath生成离线HTML；可选png=true输出原render_card长图（默认CSS宽1080、DPR2），title和kpi数值列名称。不要传operation、Agent身份或工作区。CSV/JSON/XLSX均复用原report.py；只从overview提取数字，不自行编造。核对value.files的实际路径、SHA和字节，报告不需联网；缺依赖准确报告。')
    if name == 'infographic':
        sections.append('## 已授权宿主信息图工具\n完整原SKILL与两份references及gif_chart.py均复用。静态模式先保存AntV DSL文本，动画模式先保存JSON数据。'
            '如果会话提供easel_infographic_render，静态传mode=static、inputPath、outputPath、可选svg=true；动画传mode=gif、chart=bar-race/count-up/progress/line-grow、inputPath、outputPath。'
            '可选title/width/height；动画还支持fps/duration/style=ring或bar/topN。不要传operation、Agent身份或工作区。'
            '静态HTML需要原AntV CDN且带SVG导出按钮，svg=true同时生成SVG；GIF复用本机已配置Python和原matplotlib/Pillow实现，无需联网。'
            '检查value.files实际路径、SHA、字节与inputSha256，GIF还检查animation帧数和时长。缺依赖准确报告，不安装替代渲染器或放宽sandbox。'
            '没有该工具时以同一请求另加operation=infographic.render，' + factory_cli.FILE_CALL + '。')
    if name == 'mindmap':
        sections.append('## 已授权宿主思维导图工具\n原mindmap.py已完整迁入同一共享模块，保留markmap交互HTML与可选PNG。'
            '先将清晰层级的大纲保存为工作区Markdown；如果会话提供easel_mindmap_render，调用inputPath、outputPath、可选title/background/png，'
            '不传operation、Agent身份或工作区。HTML交互和PNG均需要原markmap CDN；缺依赖或联网失败准确报告，不安装替代渲染器或放宽sandbox。'
            '检查实际value.files路径、字节、SHA和inputSha256；两份导出不能覆盖已有文件。'
            '没有此工具时' + factory_cli.FILE_CALL + '，请求如'
            '{"operation":"mindmap.render","inputPath":"outline.md","outputPath":"outputs/topic/mindmap.html","png":true}。'
            '不得编造成品或只以进程返回0声称成功；核对value.files中的实际文件。')
    if name == 'doc-convert':
        sections.append('## 已授权宿主文稿工具\n如果当前会话提供easel_documents_convert，优先调用它来导出html/pdf/png；它复用同一个原转换模块和已绑定的执行工作区。'
            '参数只提供inputPath、outputPath及可选format/title/width/pageWidth，不传operation、Agent身份或工作区。'
            '工具返回完整模块结果；检查value.file.path、byteLength、sha256、inputSha256与embeddedImages，不能伪造结果。'
            '缺少该工具时才用以下脚本入口；若native sandbox拒绝Chromium或宿主socket，准确说明失败，不修改权限、不安装替代渲染器。')
        sections.append('## 文稿导出脚本接线\n原Markdown扩展／CSS／A4 PDF／长图渲染已经迁入共享模块；无需查找原仓库脚本路径。'
            '保持宿主现有markdown／playwright／Chromium配置，不安装或切换服务；' + factory_cli.FILE_CALL + '。'
            'request={"operation":"documents.convert","inputPath":"article.md","outputPath":"outputs/主题/article.pdf"}；'
            '按输出后缀选择html/pdf/png，也可显式format；可选title、width默认800、pageWidth默认760。'
            '原PNG为2倍像素，width是CSS视口宽度，实际输出宽度为其2倍。'
            '源文件与图片必须在工作区；相对／工作区内绝对图片嵌入导出，不写源文件。HTML保留原排版并禁止脚本、表单、外部文件读取。'
            '已存在文件拒绝覆盖，检查真实返回文件路径、byteLength和SHA，不能以说明导出或空文件当成功。')
    if name == 'subtitle-translate':
        from subtitles_task import instructions
        sections.append(instructions(paths))
    if name == 'auto-subtitle':
        from asr_task import instructions
        sections.append(instructions(paths))
    if name == 'video-highlights':
        from highlights_task import instructions
        sections.append(instructions(paths))
    if name == 'video-reframe':
        from reframe_task import instructions
        sections.append(instructions(paths))
    if name == 'video-intro-outro':
        from intro_outro_task import instructions
        sections.append(instructions(paths))
    if name == 'green-screen':
        from chromakey_task import instructions
        sections.append(instructions(paths))
    if name == 'slideshow-video':
        from slideshow_task import instructions
        sections.append(instructions(paths))
    if name == 'beat-sync-video':
        from beatsync_task import instructions
        sections.append(instructions(paths))
    if name == 'ai-music':
        from music_task import instructions
        sections.append(instructions(paths))
    if name == 'audio-denoise':
        from denoise_task import instructions
        sections.append(instructions(paths))
    if name == 'audio-visualizer':
        from visualizer_task import instructions
        sections.append(instructions(paths))
    if name == 'audio-editing':
        sections.append('## 音频共享模块接线\n原audio_ops.py原样复用，先info再处理，不删除原文件，不覆盖已有产物。'
            + factory_cli.FILE_CALL + '。'
            'request={"operation":"audio.run","mode":"trim","inputPath":"inputs/录音.wav",'
            '"outputPath":"outputs/主题/clip.wav","parameters":{"start":1,"duration":2}}。'
            'mode支持info/trim/convert/normalize/extract/concat/fade/speed/denoise；concat用inputPaths数组。'
            'parameters沿用原CLI：start/end/duration；bitrate/sampleRate/channels；i/tp/lra；copy；fadeIn/fadeOut；'
            'factor；tier/mix/model；info可raw。model限工作区路径；RNNoise缺失时原Tier3明确降级Tier2。'
            'outputPath可省略，默认outputs/主题名/文件名-mode.ext；主题名可用topic。'
            '检查真实inputInfo/outputInfo/executedCommands/diagnostics/源hash和artifacts路径、字节及SHA。'
            '这些是本执行宿主工作区的真实音频操作，不把计划当成导出。')
    if name == 'audio-mix':
        from audio_mix_task import instructions
        sections.append(instructions(paths))
    if name == 'video-editing':
        from video_task import instructions
        sections.append(instructions(paths))
    if name == 'voice-clone':
        from voice_task import instructions
        sections.append(instructions())
    if name == 'multi-voice-dubbing':
        from dubbing_task import instructions
        sections.append(instructions(paths))
    if name == 'video-chapters':
        from chapters_task import instructions
        sections.append(instructions(paths))
    if name == 'tts-voiceover':
        from speech_task import instructions
        sections.append(instructions(paths))
    if name == 'image-editing':
        from image_editing_task import instructions
        sections.append(instructions(paths))
    if name == 'meme-generator':
        from image_meme_task import instructions
        sections.append(instructions(paths))
    if name == 'chart-visualization':
        from chart_task import instructions
        sections.append(instructions(paths))
    if name == 'novel-writer':
        from novel_task import instructions
        sections.append(instructions(paths))
    if name == 'skill-voice-builder':
        from writing_voice_task import instructions
        sections.append(instructions(paths))
    if name == 'paper-explainer':
        from paper_task import instructions
        sections.append(instructions(paths))
    if name == 'video-to-article':
        from video_article_task import instructions
        sections.append(instructions(paths))
    if name == 'gzh-design':
        from gzh_task import instructions
        sections.append(instructions(paths))
    if name == 'ecom-details-image':
        from ecommerce_task import instructions
        sections.append(instructions(paths))
    if name == 'remove-bg':
        from remove_background_task import instructions
        sections.append(instructions(paths))
    if name == 'clipify':
        from clipify_task import instructions
        sections.append(instructions(paths))
    if name == 'short-drama':
        from short_drama_task import instructions
        sections.append(instructions())
    if name == 'video-production':
        from video_production_task import instructions
        sections.append(instructions(paths))
    from publishing_task import SKILLS as PUBLISHING, instructions as publishing_instructions
    if name in PUBLISHING:
        sections.append(publishing_instructions(paths, intent=publication_intent))
    sections.append("## 用户输入\n" + user_input)
    return {"kind": "skill_task", "name": name, "input": user_input,
            "profile": profile, "prompt": "\n\n".join(sections),
            "skillSha256": document["entry"]["sha256"], "references": references}

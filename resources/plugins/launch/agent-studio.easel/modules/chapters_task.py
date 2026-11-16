"""Real timed ASR followed by role-authored chapter topics and deterministic delivery."""
def instructions(paths):
 return ('## 视频章节共享模块接线\n'
 '复用原生 easel_asr(mode=transcribe,inputPath=当前视频,format=json)，取得真实segments时间轴；已有同源真实ASR JSON可复用。不得伪造时间轴、用已知稿子替代识别结果或均匀分时。\n'
 '你读取转录，按话题转折选边界并命名，默认5-12章，用户指定章数时按实际内容处理。标题6-16字，点明看点；首章0秒，相邻章和最后一章至少10秒。YouTube至少3章。少于3分钟的视频通常不需章节，用户明确要求时可输出并说明。\n'
 '原生 easel_chapters(inputPath=同一视频,transcriptPath=真实ASR JSON,platform=youtube/bilibili/general,topic=主题名,chapters=[{start:0,title:章节名},...])，由宿主验证真实视频时长与转录源，输出原规定的chapters.txt/chapters.json/transcript.txt。目标平台缺省通用；这只是目录格式，不能声称平台发布/自动激活已完成。\n'
 '检查实际章节、时长、源SHA、commands和artifacts。JSON保留小数秒，TXT按原mm:ss整秒格式；ASR错字如实保留，语义不明确应告知而非编造。可以复用现有文档转换或视频工具读取产物。\n'
 '后端使用现有media.backends/media.bind(capability=chapters.write)/media.unbind，不能从参数提供key、可执行程序、其他Agent或工作区。无原生工具时使用本内容桥CLI operation=chapters.write，执行宿主拥有当前工作区。')

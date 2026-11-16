"""Preserve the original Agent translation and subtitle processing workflow."""
import factory_cli
def instructions(paths):
 return ('## 字幕翻译共享模块接线\n使用easel_subtitles，mode=parse/extract/merge/build/convert/burn/selftest。inputPath为工作区实际srt/vtt/ass/ssa；parse/extract不传outputPath时只返回真实解析cues/lines，显式输出只能新建outputs下json/txt。'
 '逐行翻译由当前岗位Agent实际完成；先extract实际字幕，保留总行数、顺序、空行占位，不发给另一个未配置服务，不传apiKey/endpoint/执行身份。目标语言按任务明确，未给就询问；音视频先复用easel_asr真实结果，不编造时间轴。识别错字应如实标记，不能替换原文字再宣称原结果。'
 'merge要求translationPath为已实际翻译的txt，脚本校验条数；format=srt/vtt/ass，order=orig-top默认/trans-top，transOnly纯译文，font默认Noto Sans CJK SC。build取jsonPath已确认cues JSON，convert格式互转。ASS原双语Orig/Trans两个样式、白/黄颜色及1920x1080头保留，两条Dialogue不是新的语音时间轴。'
 'burn要求实际视频inputPath与subtitlePath，soft=true走原可切换字幕轨：mp4/mov_text、mkv/subrip，language默认chi或明确eng等三字母标签；检查ffprobe实际subtitle轨和提取文本/时间轴。hard默认需要FFmpeg的ass/subtitles滤镜及字体，实际没有libass时只返回能力错误，不换drawtext或假文件。可选forceStyle声明式ASS样式、fontDir仅工作区字体目录。'
 '源文件不改，已有产物不覆盖，生成失败清理临时文件，检查源/产物SHA、原报告、实际cues/lines和当前引用；原selftest真实执行、临时媒体不计交付。media.backends/bind(capability=subtitles.run)/unbind只选已注册实现，选中失败不偷偷换回。'
 '只在原生工具缺失时，请求operation=subtitles.run，'+factory_cli.FILE_CALL+'。调用不安装或下载、不接收owner/key/path/runtime覆盖；FFmpeg由宿主VIDEO环境选择。实际译文准确性、自然语言质量与硬烧录需要各自证据。')

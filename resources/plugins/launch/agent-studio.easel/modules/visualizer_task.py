"""Original skill dimension consent and shared visualization instructions."""
import factory_cli


def instructions(paths):
    return ('## 音频可视化共享模块接线\n未明确画幅须追问并等待用户确认；已有明确WxH或横/竖版授权不重复追问。'
        '接口必须传明确size，不按Profile或平台静默默认。'+factory_cli.FILE_CALL+'。请求：'
        '{"operation":"audio.visualize","mode":"render","inputPath":"inputs/音频.wav",'
        '"size":"640x360","visualization":"cqt","outputPath":"outputs/主题/visualizer.mp4"}。'
        'visualization支持原cqt/bars/waves/spectrum；coverPath/backgroundPath/fontPath取当前工作区文件；'
        'parameters支持原title、color、waveColor，不手拼可视化滤镜。mode=selftest运行原5个临时自检，artifacts为空。'
        'media.backends/bind/unbind选择audio.visualize已注册实现；未注册实现明确失败，不从工作区导入代码。'
        '复用ORCA_EASEL_VIDEO_FFMPEG/FFPROBE安装工具，可用ORCA_EASEL_VISUALIZER_FONT引用宿主已有字体；不安装、不改共享PATH。'
        '输入须有实际音轨；保留原声及素材，已存在输出拒绝覆盖。核对原报告、工具/sourceSHA、实际视频画幅/时长/音轨与artifacts，'
        '输出统一outputs/主题，继续可被video.run或其他工作流复用。')

"""Stable speech capability instructions for the selected existing role Agent."""
import factory_cli


def instructions(paths):
    return ('## 语音共享模块接线\n原tts.py/voice_clone.py/model_registry.py原样复用。'
        +factory_cli.FILE_CALL+'。'
        '原生岗位有easel_speech工具时优先调用已授权宿主工具（移除request.operation），保留真实返回信封；'
        '沙箱网络受限时不要修改沙箱权限，使用现有宿主工具；没有该工具时CLI仅按当前执行环境能力运行。'
        'request={"operation":"tts.run","mode":"speak","text":"测试旁白",'
        '"outputPath":"outputs/主题/voice.mp3","subtitlePath":"outputs/主题/voice.srt",'
        '"parameters":{"engine":"edge","voice":"zh-CN-XiaoxiaoNeural","rate":"+10%"}}。'
        'text与textPath工作区UTF8文件恰选其一；支持mp3/wav/m4a、同步SRT，format须与输出扩展名一致。'
        'parameters沿原parser：engine=edge/closed/auto、voice、rate/volume有符号百分比、pitch有符号Hz、format、proxy。'
        'mode=voices默认原精选中文音色，parameters.all=true真实在线列举；mode=selftest运行原在线自检。'
        '闭源/auto沿原VOICE_PROVIDER与宿主服务引用；不给任务塞入API key，未配置明确失败，auto原回退保留。'
        '宿主可配置ORCA_EASEL_TTS_EDGE/FFMPEG/FFPROBE指向已安装工具；不安装或修改共享PATH。'
        'media.backends列举、media.bind/capability=tts.run选择已注册独立实现、media.unbind恢复easel-tts。'
        '核对真实outputInfo、源/工具SHA、backend、实际执行命令（凭证参数脱敏）和artifacts字节/MIME/SHA。'
        '保留文本与输出，已存在文件拒绝覆盖；音频可继续作为audio.run/audio.mix输入，混音可交video.run。'
        '原源脚本打印非JSON，必须使用共享CLI信封，不把计划、纯音或假字幕冒充真实语音。')

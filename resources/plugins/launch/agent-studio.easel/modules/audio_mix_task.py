"""Explain the original mixing script's existing JSON CLI adapter to any selected Agent."""
import factory_cli


def instructions(paths):
    return ('## 混音共享模块接线\n原audio_mix.py原样复用，必须真实执行，保留素材，不覆盖已有产物。'
            + factory_cli.FILE_CALL+'。'
            'request={"operation":"audio.mix","voicePath":"inputs/voice.wav","bgmPath":"inputs/bgm.wav",'
            '"sfx":[{"path":"inputs/effect.wav","at":3.5}],"outputPath":"outputs/主题/final.mp3",'
            '"parameters":{"voiceVolume":1,"bgmVolume":0.25,"sfxVolume":0.9,"noDuck":false,"bgmLoopOff":false}}。'
            'voicePath/bgmPath/sfx至少一个；sfx每项at为非负秒，省略默认0。parameters还支持duration正秒数显式覆盖时长；'
            '有旁白且未覆盖duration时按原SKILL规则1固定旁白时长，晚于结尾的音效被裁掉；其余时长沿用原脚本。'
            '默认旁白+BGM自动闪避，BGM循环；noDuck关闭闪避，bgmLoopOff关闭循环。'
            '输出wav/mp3/m4a；省略outputPath默认outputs/主题名/首轨名-mix.wav，可用topic。'
            'audio.mix是稳定能力入口，具体实现按工作区media绑定选择；media.backends列出已安装实现，'
            'media.bind用capability=audio.mix和backend标识选择实现，media.unbind恢复默认。未安装实现明确报错，不静默换工具。'
            '先用audio.run/info核对每份源音轨，处理后检查backend/inputInfo/outputInfo/trackCount/ducking/'
            'executedCommands/originalReport与实际artifacts字节和SHA。不要手拼替代滤镜，不下载或安装依赖。')

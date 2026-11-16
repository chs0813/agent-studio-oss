"""Specialist original denoise contract and selected implementation instructions."""
import factory_cli


def instructions(paths):
    return ('## 降噪专项共享模块接线\n原audio_ops.py复用现有audio执行owner；专项选audio.denoise已注册实现，'
        'audio-editing的audio.run/denoise仍是其原通用兜底，不另造滤镜。'+factory_cli.FILE_CALL+'。请求：'
        '{"operation":"audio.denoise","inputPath":"inputs/录音.wav","parameters":{"tier":2},'
        '"outputPath":"outputs/主题/录音-clean.wav"}。先audio.run/info探测再降噪，'
        'tier=1/2/3，mix=0到1只用于原RNNoise，model是当前工作区.rnnn文件；缺模型原Tier3降级Tier2，'
        '必须报告requestedTier/effectiveTier和原警告，不能将降级冒充RNN。'
        '绝不删除原始文件，无Profile依赖；输入/模型SHA处理前后核对，已存在输出拒绝覆盖。'
        '支持原wav/mp3/flac/aac/m4a/mp4/mkv/mov，视频只处理音轨，原视频轨copy；报告原/新信息、tier、滤镜、大小比较。'
        'media.backends/bind/unbind选择audio.denoise独立已注册实现，其他音频编辑接口不变。'
        'ORCA_EASEL_AUDIO_FFMPEG/FFPROBE只指向宿主已安装工具，不安装、不改共享PATH。'
        '核对实际工具路径/SHA、实际命令、原报告、模型信息及真实文件artifacts，再交audio.mix或audio.visualize复用。')

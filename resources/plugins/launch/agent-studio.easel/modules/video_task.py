"""Expose stable video operations and the selected product implementation to role callers."""
import factory_cli


def instructions(paths):
    return ('## 视频共享模块接线\n原video_ops.py原样复用；'
            +factory_cli.FILE_CALL+'。'
            'request={"operation":"video.run","mode":"cut","inputPath":"inputs/source.mp4",'
            '"outputPath":"outputs/主题/clip.mp4","parameters":{"start":1,"end":3,"reencode":true}}。'
            '先info，再cut/concat/speed/silence-cut（别名mute-cut）/text/aspect/frame/gif/compress/bgm/watermark。'
            'concat用inputPaths数组，其余inputPath。parameters逐项复用原CLI名，连字符改camelCase：'
            'minSilence/voiceVolume/musicVolume/audioBitrate；fontsize/boxcolor/boxborderw保持原名。'
            '主mode是操作，parameters.mode是concat的demuxer/filter或aspect的pad/crop。'
            '显式font/music/logo限工作区文件；字体未提供时复用宿主字体发现与校验缓存，缺失按需供给固定Noto CJK。'
            '显式字体无效则报错，不擅自换字体；auxiliaryFiles记录实际字体路径和SHA。'
            '视频工具由执行宿主显式配置ORCA_EASEL_VIDEO_FFMPEG/ORCA_EASEL_VIDEO_FFPROBE，未配置才用当前PATH。'
            'text需要含drawtext的FFmpeg；不支持时如实报告，不删除文字或另画假结果。结果runtimeTools给出真实可执行路径和SHA。'
            'cut的end是原说明的绝对结束点，由原duration参数实现end-start；保留copy/精确reencode区别。'
            'GIF沿原两遍调色板流程，宿主适配用palettegen的full统计，修复实测diff漏掉整段画面颜色；返回compatibility明确记录。'
            'silence-cut/mute-cut保留原静音检测、noise/minSilence/pad决定，通过共享桥按相同切点拼接音视频；'
            '不要直接运行vendor脚本绕过同步适配。滤镜文件参数按所选FFmpeg能力确定，实际图SHA记在diagnostics。'
            '剪切后视频可为可变帧率；画面时间用实际frame PTS核对，不按帧数除以名义fps推断。'
            '输出视频mp4/mkv/mov；frame是jpg/png，gif为gif，省略路径自动outputs/主题名/源名-mode.ext。'
            '多步把上一步outputs文件作为下步inputPath，保留素材与中间产物，已存在输出拒绝覆盖。'
            'media.backends列举实现，media.bind用capability=video.run/backend选择，media.unbind恢复默认easel-video-ops。'
            '检查backend/inputInfo/outputInfo/源SHA/实际命令/diagnostics和artifacts真实路径、类型、字节及SHA；计划不是导出。')

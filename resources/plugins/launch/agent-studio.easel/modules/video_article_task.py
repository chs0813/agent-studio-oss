"""Original video-to-article semantics use the existing ASR, video and role owners."""
import factory_cli


def instructions(paths):
    return ('## 视频转文章共享接线\n当前岗位Agent负责阅读真实转录、提炼结构并写作，'
            '不另建Agent、编排器、ASR服务或素材库。先确认实际视频、目标形态和主题；'
            '默认小红书与3至6张配图，已有Profile按原平台、风格和偏好供参考，未知事实先问。'
            '用既有easel_asr：mode=transcribe、inputPath为工作区实际视频，language按实际语种；'
            '分别format=json/txt，outputPath=outputs/主题名/assets/transcript.json与transcript.txt。'
            '对应共享operation=asr.run；模型沿宿主已配置完整本地缓存，不直接运行原ASR脚本下载模型。'
            'no_speech或模型未就绪先如实报告，不能捏造文章原文或交付空转录；'
            '读取实际cues/时间轴与文本，听不清处标[听不清]，不要把base结果当完美准确率。'
            '结构化成文仍由Agent完成，article.md按原标题、正文、小标题/要点、金句、标签规范，'
            '保留讲述者观点/个人风格，去口水词；不照搬逐字稿，不添加视频没有的事实。'
            '将内容节点与真实时间轴对应，在文章标注【配图1：画面 @ MM:SS】，'
            '用原video.run先info，再mode=frame，inputPath为同一实际视频，'
            'parameters={"time":"00:02:15","width":1080}，时间实际替换为视频内内容节点，'
            'outputPath=outputs/主题名/assets/frame-01.jpg（后续编号同理）。'
            '检查实际图片内容与清晰度，避免转场糊帧；不能用生成图或占位图冒充抽帧。'
            'JSON/TXT与每张配图保留在同主题assets目录，article.md在主题根，'
            '输入素材不修改，既有输出不覆盖；冲突先报告，不删除重跑或重建owner。'
            '可选卡片用已迁移xhs-note-creator/card-xiaohongshu的skills.prepare，'
            '没有真实执行和产物不声明完成卡片组。'
            '无原生ASR工具或video调用入口时，' + factory_cli.FILE_CALL
            + '，请求如{"operation":"video.run","mode":"frame",'
            '"inputPath":"inputs/source.mp4","outputPath":"outputs/主题名/assets/frame-01.jpg",'
            '"parameters":{"time":1,"width":1080}}；ASR也复用同一入口的asr.run契约。'
            '执行宿主/后端选择沿原owner，caller不传身份、模型路径、凭据或自行安装依赖。'
            '记录真实转录、原输入SHA、模型/脚本来源、抽帧时间及产物字节/SHA，'
            '最后读回文章与所有实际文件引用；只做本地发布前准备，不发布或通知。')

"""Structured handoff for the original short-video skill; execution stays with its caller."""
import json
import factory_cli


def instructions(paths):
    example = {'operation': 'shortvideo.run', 'mode': 'assemble', 'size': '640x360',
               'shots': [{'imagePath': 'inputs/shot.png', 'duration': 4, 'motion': 'static'}],
               'narrationPath': 'inputs/narration.wav', 'subtitlePath': 'inputs/subtitles.srt',
               'parameters': {'subtitleDelivery': 'track', 'resume': True},
               'outputPath': 'outputs/制作主题/final.mp4', 'topic': '制作主题'}
    return ('## 结构化短视频交付\n'
            '复用原auto-short-video顺序，不另建导演、队列或审批状态；模型沿用当前所选Agent的配置和路由，尊重用户明确选择，不在任务中切换模型。'
            '只使用当前执行宿主工作区 ' + repr(str(paths.workspace)) + ' 中的真实文件。'
            '先确认用户要求的画幅、时长和可选环节；短剧不能用静态图冒充。\n'
            '脚本先经script.run validate判定，必须检查status和exitCode；CLI退出0不代表校验通过。'
            '缺少素材、服务或声音则报告准确缺口，不创建占位图、静音旁白或假成功。'
            '声音、字幕和画面使用已有共享能力，已有合法素材优先复用；音乐只用授权下载/导入。\n'
            '把已选镜头及旁白/字幕/可选音乐的真实路径、来源、授权情况和SHA写入新的素材台账；'
            '先核对声音成品的真实时长（共享声音结果或执行宿主ffprobe），'
            '镜头总时长与声音匹配，不把字数估算当实际时长，不截掉台词来凑片长。'
            '每镜头只选imagePath或videoPath；动态片段用真实视频，audioMode明确native或dub。\n'
            '把可直接调用当前shortvideo.run的完整JSON保存为新outputs子目录中的assembly-request.json。'
            '下面仅为字段和路径格式示意，不是默认画幅、素材供给或完成证据；'
            '必须改为本次已确认规格和真实工作区路径，字幕交付burn/track由实际需求与宿主能力决定：\n'
            + '```json\n' + json.dumps(example, ensure_ascii=False, indent=2) + '\n```'
            + '\n使用已有easel_short_video原生工具，或以同一JSON（operation=shortvideo.run）' + factory_cli.FILE_CALL + '，不调用候选工作台。'
            '核对返回status、inputInfo/outputInfo、artifacts路径/字节/SHA及recordPath；'
            '用production.get重新读取对应记录，保持失败状态，不把保存记录当合成成功。'
            '原请求、来源台账、真实合成记录、成片和发布前检查报告共同交付；'
            '已存在路径不能覆盖，缺产物或失败则停止。'
            '成片必须可解码，核对实际音画时长、字幕和画幅；未检查项明确写未核验。'
            '随后按原skill-publish-checklist做发布前检查；没有账号授权不标ready，不对外发布。'
            '这条短视频配方不是原片整片包装的两道人审和八门验收，不冒充source-video-production完成。')

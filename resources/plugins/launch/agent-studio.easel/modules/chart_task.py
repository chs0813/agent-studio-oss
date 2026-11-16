"""Bind the original chart instructions to the existing shared content owner."""
import factory_cli


def instructions(paths):
    return ('## 通用图表共享模块\n原图表类型选择、数据格式、参数和远程图片语义保留。'
            '优先用当前岗位原生easel_chart_render，参数inputPath、outputPath；'
            'inputPath为工作区内原AntV JSON规格，outputPath为新PNG。'
            '插件通过content.write调用operation=charts.render。其他系统Agent以operation=charts.render加相同字段，'
            + factory_cli.FILE_CALL + '。'
            '不传endpoint、凭据、执行宿主或workspace；不另建Agent或编排owner。'
            '原公共AntV服务接收JSON数据，不需要key；仅发送用户明确用于制图的数据，不能发送宿主密钥或配置。'
            '必须核对真实remoteUrl、图片/JSON回执路径、尺寸、字节和SHA；远程URL和本地PNG都保留。'
            '服务失败或缺依赖须如实报错，不能用占位图冒充成功；必要时明确切换已接入的infographic本地模式。'
            '可替换AntV提供方的模块与工作区发布分离，继续使用相同共享调用和文件契约。')

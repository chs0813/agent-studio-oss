"""Keep original segmentation options on the shared content/artifact owner."""
import factory_cli


def instructions(paths):
    return ('## 图片抠图共享接线\n保留原AI语义分割能力，不用裁剪或绿幕处理冒充抠图。'
            '优先调用easel_remove_background；也可用content.write的image.remove-bg，'
            '或'+factory_cli.FILE_CALL+'，返回的value是实际回执。不要直接运行旧脚本绕开工作区与产物owner。'
            '下载或首次加载模型前先核对本机芯片、内存、当前内存压力、交换区与磁盘余量；'
            '比较原支持模型和官方轻量替代，不能只按权重文件大小推断推理内存。'
            '本机优先评估并显式选择u2netp；原默认u2net及u2net_human_seg、isnet-general-use、'
            'silueta选项保留，但未评估承载能力时不下载或加载。承载不了则记录依赖待解决，'
            '不强行推理或冒充生成成功，也不自动改成云端/付费服务。'
            '先{"operation":"image.remove-bg","mode":"check","model":"u2netp"}；'
            'check只检查依赖和缓存，不下载模型，不创建制作记录。runtimeReady=false时标注缺依赖；'
            'modelCache.cached=false表示权重未供给，不是缺Python包。原check的旧缓存目录提示仅作来源；'
            '实际缓存路径以modelCache.path为准。通过本机承载评估后，remove首次运行由原rembg'
            '自动下载所选官方模型，后续复用缓存；运行结束释放进程，不建立常驻服务。'
            '实际请求mode=remove、inputPath为工作区原图片，outputPath为outputs/下新文件，'
            'model用原支持名称，alphaMatting可选布尔值。background分别为'
            '{"kind":"transparent"}、{"kind":"color","color":"#ffffff"}或'
            '{"kind":"image","imagePath":"inputs/background.png"}，三者互斥。'
            '原文0xffffff颜色写法也可用；背景图保持原等比覆盖居中裁切。'
            '透明结果选PNG或WebP；JPEG会按原逻辑自动白底并在outputInfo注明，不冒充透明。'
            '不覆盖原图、背景图或已有输出，不传模型URL、密钥或其他Agent身份。'
            '核对artifacts实际路径、字节、SHA、outputInfo和边缘/主体质量；毛发或复杂商品不合格'
            '就如实记录，不把单张测试当作所有模型质量已通过。完成后用production.get读取同一'
            'recordPath的文件名id核对持久化结果和artifacts；只做本地制作，不发布或通知。')

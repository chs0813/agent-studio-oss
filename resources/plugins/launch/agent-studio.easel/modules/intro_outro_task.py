"""Use the preserved intro/outro task under the existing native media owner."""
def instructions(paths):
 return ('片头片尾共享模块接线：使用当前workspace/session绑定的easel_intro_outro，稳定capability=introoutro.run，'
 '实现由现有media registry选择，可替换，不调用手写滤镜。mode=card/attach/selftest；card支持title/subtitle/cta、logoPath/fontPath、'
 'background严格三选一：{kind:color,color}、{kind:gradient,color,color2}、{kind:image,path}。'
 'parameters=size默认1080x1920、duration默认2.5且原脚本最短0.5、preset=intro/outro仅日志标注、logoWidth/titleSize以及三个文字颜色。'
 'attach必须mainPath和introPath/outroPath至少一个；原脚本自动归一化尺寸/30fps/音轨，默认主视频尺寸，可显式size；'
 'transition=none/fade/fadeblack/fadewhite/wipeleft/slideup/circleopen，transDuration默认0.5，原脚本会约束过长转场。'
 '输入来自当前工作区、输出outputs下新MP4，不覆盖。原文件/实际FFmpeg路径SHA、原报告、输入SHA/音画信息和真实ArtifactRef需要核查；'
 'selftest临时媒体不是交付；实际复用生成卡片attach到既有视频，再把成片交给video/audio模块。'
 '文案与品牌应使用已有Profile事实，缺失不能编造；合成测试不证明自然创作质量。')

"""Original slideshow resources, explicit-aspect instruction and existing execution owner."""
def instructions(paths):
 return ('## 图片相册共享模块接线\n原slideshow.py逐字保留，Ken Burns、转场、字幕和BGM全部由原脚本执行。'
  '用已有easel_slideshow宿主工具，mode=build必须先明确parameters.size（正偶数WxH），不得根据平台/Profile默认推断。'
  '有序inputPaths或imagesDir文件名排序优先，素材/BGM/captionsFile/fontPath在当前工作区；逐图字幕parameters.captions以|分隔，优先于captionsFile，少于图片可省略。'
  'parameters.per默认3且原脚本最少0.8秒；transition支持none/fade/fadeblack/fadewhite/wipeleft/wiperight/slideup/slidedown/circleopen/dissolve；transDuration默认0.7，原值最少0.2，超过每图时长时取半。'
  'noKenburns关闭缩放，fit支持pad/crop；bgmPath可选、bgmVolume默认0.8，原BGM循环裁长并尾部淡出，无BGM补静音轨。'
  'outputPath只写outputs内新MP4不覆盖；核对真实input/outputInfo、imageCount、per/transition/hasBgm/kenburns、原报告、执行工具SHA和artifacts，不预制信封。适配层补已验证本机字体位置/GIF输入循环，并用临时UTF-8文本文件关闭展开保留字幕标点；原滤镜和样式不改。'
  '复用slideshow.run与media.backends/bind/unbind替换已注册实现；执行/状态/发布owner沿用现有content。mode=selftest是原内部自检，不冒充业务媒体交付。'
  '实际产物可给已有video.run和audio.run裁剪/归一化复用；合成测试音乐不代表自然音乐质量。')

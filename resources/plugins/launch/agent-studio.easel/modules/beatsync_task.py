"""Original beat-sync references and the same registered host execution boundary."""
def instructions(paths):
 return ('## 节拍同步共享模块接线\n原beatsync.py逐字保留，节拍检测、区间切分、原zoom/flash/none滤镜和音画合成都由它执行。'
  '用已有easel_beatsync宿主工具，mode=beats/musicPath先检测；mode=build要求明确parameters.size（WxH，正偶数），不得从平台或Profile静默推断画幅。'
  '音乐和素材必须属于当前工作区，输入有序inputPaths或imagesDir（原目录排序优先）；parameters.every默认2、effect默认zoom、maxDuration可限时、fallbackInterval可配置。'
  '原始检测没有可用拍点或librosa缺失时如实usedFallback与diagnostics报告等间隔回退，不称真实检测成功。'
  '适配层修复已复现的第一拍前区间缺失与短视频循环，并处理GIF循环参数、AVI缺PTS；先验证素材可解码，坏文件不进入图片循环。不手数拍点或重写滤镜。'
  'outputPath写outputs下的新MP4，不覆盖、不删除原件；核对真实beats/segments/tempo/usedFallback、input/outputInfo、执行命令与实际工具SHA以及artifacts。'
  '运行beatsync.run共享模块注册入口，media.backends/bind/unbind可替换已安装实现，执行与导出owner复用现有content契约。'
  'mode=selftest是原内部自检，临时成片不冒充业务交付。只有实际成片才能进一步调用既有video.run cut/extract-audio等模块复用，不能预制信封或伪造音乐。')

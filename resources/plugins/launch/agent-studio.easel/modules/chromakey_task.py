"""Original four-background skill and one existing host execution boundary."""
def instructions(paths):
 return ('## 绿幕抠像共享模块接线\n原chromakey.py逐字保留，通过easel_chromakey宿主工具与chromakey.run注册入口执行。'
  'mode=key需工作区前景inputPath，background明确四选一：{kind:image,path}/{kind:video,path}/{kind:color,color}/{kind:blur}，不猜素材或覆盖请求owner。'
  '原文件不改；适配层按实际幕布RGB选择绿/蓝溢色抑制，蓝幕使用blue通道、非绿/蓝主色不套错误绿色抑制；如实despillType报告。原画幅来自前景，不新增平台默认画幅。parameters.color默认0x00ff00，similarity默认0.30、blend默认0.10、blurSigma默认20；参数范围按实际FFmpeg能力，颜色仅接受名称或十六进制。'
  '原背景缩放裁满，视频循环补足，AVI循环背景补已复现缺失PTS并对齐已核实前景帧率，防止稀疏背景时间轴漏掉前景运动，不绕开原滤镜。前景有音轨保留，无音轨不伪造。只写outputs下新MP4，不覆盖不删除原件。'
  '核对input/outputInfo、background、keyColor、原报告、执行工具SHA和实际artifacts；合成素材不代替自然绿幕质量评审。'
  'media.backends/bind/unbind可更换注册实现；mode=selftest为原内部自检，临时片不计交付。只有真实成片才能调用已有video.run/audio.run后续复用，不预制信封。')

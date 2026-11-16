"""Original highlights resources and current native media execution instructions."""
import factory_cli
def instructions(paths):
 return ('## 高光切片共享模块接线\n使用easel_highlights原生工具，mode=energy/cut/selftest。energy使用inputPath现有视频，top默认5、clipLength默认20秒、minGap默认10秒；输出可复用candidates JSON，不把RMS峰值当内容或语义判断。'
 'cut明确inputPath，并且segmentsPath（现有候选/显式清单JSON）或segments数组二选一；每段start/end秒，可带label/score。pad默认0.3秒，边界按视频时长夹紧；不足0.3秒的段按原实现跳过，编号保留原清单索引。outputDir为新建outputs目录，生成highlight_01.mp4等和highlights.json。'
 '可选reframeRatio为9:16等原有七比例，reframeMode默认blur，也可crop/smart；smart是最大人脸中位焦点静态裁切，缺OpenCV/无人脸回退居中，报告实际状态。切片按原实现重编码视频和AAC音频，不宣称包复制。'
 '内容找点先读真实带时间轴转录，按完整语义选段，不能从能量结果臆测台词或自然质量；ASR需另外真实验收。原脚本声明字幕但cut无字幕参数，不能声称本工具已经生成字幕。'
 '宿主拥有workspace与Agent执行状态，不传身份或workspacePath。media.backends/media.bind(capability=highlights.run)/media.unbind选择已注册实现，选中实现失败不得隐式回退。'
 '缺少原生工具时，请求operation=highlights.run及上述参数，'+factory_cli.FILE_CALL+'；核验返回SHA、实际视频、候选与清单，不能以模型声称成功代替产物。')

"""Original task resources with the existing native owner and replaceable backend."""
import factory_cli
def instructions(paths):
 return ('## 画幅转换共享模块接线\n使用easel_reframe原生工具，mode=reframe，inputPath为工作区现有视频；必须明确ratio（9:16、16:9、1:1、4:5、3:4、4:3、21:9）。'
 'strategy默认blur（保留完整画面、模糊背景），crop按parameters.focusX/focusY裁切，smart按24采样最大人脸的中位焦点静态裁切；不是动态跟踪。'
 'smart缺少OpenCV或无人脸时按原实现回退居中；明确报告faceDetection实际状态，不声称检测成功。parameters可选size=WxH（原实现就近偶数舍入）、blurSigma默认25、focusX/focusY默认0.5。'
 '音轨按原实现复制，有音频不得用新音频替换；outputPath只能新建outputs下MP4。工具由当前执行宿主持有工作区和状态，不传Agent身份或workspacePath。'
 '通过media.backends、media.bind(capability=reframe.run)、media.unbind选择已注册可替换实现，不隐藏选中实现的失败。'
 '缺少原生工具时，请求operation=reframe.run，'+factory_cli.FILE_CALL+'。完整检查实际返回SHA、尺寸、音轨、来源及原报告；不能以说明、静态代码或合成测试冒充自然创作验收。')

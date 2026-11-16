"""Original auto-subtitle instructions and existing media/native owner bindings."""
import factory_cli
def instructions(paths):
 return ('## 自动字幕共享模块接线\n使用easel_asr原生工具，mode=transcribe/info/selftest/burn。inputPath为工作区实际语音或视频；format默认srt，可选ass/txt/json；model默认base，language默认auto，device默认cpu，computeType默认int8，maxLineChars默认18，beamSize默认5。'
 '需要逐字字幕时显式format=json、wordTimestamps=true；JSON保留原segments行分段，并以wordSegments记录模型实际返回的每段与word/start/end/probability。不可按字数或时长均分伪造逐字时间；以实际文件及wordCount核对。省略此参数保持原分段行为。'
 '模型必须是宿主已配置的完整本地缓存；调用不下载、不修改代理、不接收密钥、模型路径或Agent/workspace覆盖。model按命名模型引用，由宿主ORCA_EASEL_ASR_MODEL_<模型名大写>选择；原默认缓存也可复用。info打印原模型声明并另给实际缓存ready，声明不代表已加载。'
 '模型首次加载或需供给前核对本机硬件、内存压力、swap和磁盘；优先复用已安装且满足需求的模型，再比较轻量方案。承载不足记录待解决，不强行加载或安装、不自动换云服务。'
 '视频由真实选中FFmpeg提取16kHz单声道，ASR真实返回时间轴，中文超长段按原标点和时长比例拆分；ASS自动用实际视频尺寸，音频默认1080x1920或resolution=WxH显式指定。JSON source保存实际输入而不是已删除的临时音轨。'
 'outputPath只新建outputs下对应扩展名，检查原报告、实际cues/modelSHA/sourceSHA/产物。silence无识别段时status=no_speech，无空字幕交付；不可臆测内容或伪造时间轴。selftest按原EdgeTTS在线自检，只有实际完成才能报告通过，selftest临时文件不是交付。'
 '硬字幕真实复用已生成ASS/SRT走easel_asr/mode=burn、inputPath=实际视频、subtitlePath=已生成字幕、outputPath=新MP4；按原技能FFmpeg配方，选中VIDEO工具、音轨copy、保留源媒体。media.backends/bind(capability=asr.run)/unbind选择已注册实现，选中失败不隐式切换。'
 '缺原生工具时，请求operation=asr.run，'+factory_cli.FILE_CALL+'；模型/VIDEO环境由宿主配置。默认base识别结果可能有错误，真实自然质量仍需验收；不能把实际文件或非空字幕当作完美准确率证据。')

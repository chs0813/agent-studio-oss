"""Original multi-role voice authoring with measured timing and selected speech/backend reuse."""
def instructions(paths):
 return ('## 多角色配音共享模块接线\n'
 '先读原voice-casting.md，按Profile人设/风格及台词红线选角。旁白单列独立声线，每个角色明确name/role/engine/voice或provider+voice_id/archetype；lines.json逐条写speaker/text/emotion，分镜时加shot与可选镜内at。\n'
 '原生easel_dubbing mode=cast-init创建模板，cast-add用castPath与entry并指定新的outputPath生成下一版，旧cast不覆盖；已有cast-init返回created=false不改文件。cast-list、cast-check、validate检查选角和台词归属。validate提供groupOrder可检查镜头编号；plan展示实际声线/叠加韵律与未知角色回退告警。\n'
 '逐行Edge合成复用当前注册的tts.run owner，所选TTS后端失效即失败，不能静默改回原后端。clone按原voice_clone.py提供实际emotion通道；继承宿主VOICE_PROVIDER时原规则禁Edge回退，allowEdge只能用户明确需要草稿时使用。未配闭源时Edge仅草稿，无真实云情感，不声称像真人。不要提供或索取明文key、服务URL、执行程序；使用现有宿主配置。\n'
 'mode=dub需要castPath/linesPath，outputPath为新mp3，gap控制句间间隔；withSpeaker默认true，按原技能交付带角色名SRT，false时保留原成片无角色前缀。mode=grouped增加groupOrder、actionDurations/clipDurations、gap/minShot/tail；实际逐句测时，镜内at+台词越界/重叠/负值在strict=true时失败无输出。withSpeaker默认false，可true；空动作轨allowEmpty=true会产生真实静音音轨与timing、空SRT，空字幕只报emptySubtitle，不冒充有效字幕产物。\n'
 'mode=shot-durations仅字符估时；mode=layout需要lineDurations，只是调用者提供的布局，不是实际合成。必须区分durationAuthority estimated/provided/measured。grouped的真实timing含每句和镜头时长，画面以原完整片段时长铺音，不能靠后期拉伸/循环/冻结掩盖越界。\n'
 '查看实际resolvedVoices/lineReports中的resolvedEngine、voice、speechBackend、实测时长和SHA；data.requestedVoices仅原请求统计，data.voices改为实用声线。无法从选定后端观测音色时只能标为backend，不宣称已验证多声线。originalReport/diagnostics保留原回退警告。selftest只是原算法自检，不代替真实合成。\n'
 'MP3/SRT/timing JSON放当前工作区outputs，以现有audio.mix或video.run复用；检查实际字节/hash和解码结果。media.backends/media.bind(capability=dubbing.run,backend=已安装实现)/media.unbind可拔插；声线改动或台词改动新文件重跑，不能改已交付引用。没有原生工具时使用本内容桥CLI operation=dubbing.run和相同字段。')

"""Original profile skills use the existing local profile owner, not Agent identity."""
import factory_cli


def instructions(paths):
    return ('## 画像共享接线\n本技能管理业务画像，不创建或修改 ManagedAgent、模型或岗位身份。'
            '六维模板及参考资料保持原文，画像只由现有 .easel-studio/profiles 与 selection.json 管理。'
            '不要再创建原文 profiles/ 路径或另一个画像索引。优先调用原生 easel_profiles。'
            'action=list/files/read/context/create/build-task/edit/switch/memory-update/export/diff。'
            'create 提供 name，原模板会在同一 owner 初始化六文件；同名拒绝覆盖。'
            'create 可带原引导 form（platforms/accountStage/links/direction/reason/goal/formats/likes/tone/avoid），'
            '确定性写入原六维基线，未分析字段保留待补充。build-task 提供 name 和可选 form，'
            '只准备原画像完善说明；执行进度仍在当前原生岗位，不新建后台进程。'
            'edit 提供 name/filename/content（完整Markdown），先 read；filename 使用 identity.md/style.md/'
            'audience.md/platforms.md/preferences.md/memory.md。已存在画像按用户授权完善，不能删除重建。'
            'switch 提供 name 或 null；context 可用明确 name 或现有选择。'
            'memory-update 提供 name/discovery/recommendation/dataSource，来源只用用户口述/数据报告/帖子反馈；'
            '原格式按日期追加并去重，报告返回的 appended/entry/文件SHA，不手改历史记忆。'
            'memory.md是用户可编辑的业务画像资料；会话经验由所绑定 Agent 系统自己的记忆管理。'
            'export 提供 name 和可选新 outputs/ 下 outputPath，返回真实文件元数据，拒绝覆盖；'
            'diff 提供 name/otherName，只读五维原内容差异，再按原技能生成差异表，不能伪造未变化。'
            '数据来自用户给定事实或实际可读取内容；未提供/无法获取的外链、指标、授权等明确待补，不编造分析。'
            '无法使用原生工具时' + factory_cli.FILE_CALL + '，不用独立Easel脚本。\n'
            'request.operation 使用 profiles.list/files/readFile/context/create/buildTask/writeFile/select/memoryUpdate/export/diff。'
            'build-task 映射 buildTask；'
            'edit 映射 writeFile，switch 映射 select，memory-update 映射 memoryUpdate；其余字段保持原名。'
            '禁止私有身份/workspace覆盖或第二数据owner。完成后用原 files/read/context/list 读回实际文件和选择。')

"""Translate the frozen SDK's stage declaration into source tasks, never execute its state owner."""
import ast
import base64
import hashlib
import json
from pathlib import Path

STAGE_WORK = {
    'ingest': ('原片入库', '核对原片SHA、ffprobe、实际音视频流/时长/FPS和素材来源；'
               '检查画面与人脸安全区，需要时准备可seek的代理。缺原片或能力就阻塞。'),
    'transcribe': ('转写与时间轴', '复用已提供且核验过的逐句字幕或可用ASR；'
                   '对齐原音频时间戳，保存实际字幕。缺模型先记录，不自行下载安装或付费替代。'),
    'scenes': ('场景与素材', '按原片实际语义/时间窗划分场景，逐项查看并匹配真实素材；'
               '保存场景、来源与时间轴，不能靠文件名或占位素材假定匹配。'),
    'design-table': ('设计表', '按原RUNBOOK形成设计表、风格/机制form×variant、布局和素材映射；'
                     '完成空间融合裁决（3D/弹出FX15、遮挡/穿越FX16），机制去重，准备参考对照。'
                     '只交付可查看设计材料，后续代码必须等流程的真实人工确认。'),
    'scaffold': ('搭建工程', '读取已确认设计表与前序实际记录，按原蓝图搭建工程；'
                 '复用现有可替换渲染后端、字体/SFX/素材接口，不创建另一执行状态或ask服务。'),
    'build': ('构建校验', '按已确认设计实现工程并用实际渲染/打包能力验证；'
              '记录真实构建结果与错误，不能用.build-ok、空文件或自称成功作证。'),
    'verify': ('质量检查', '使用实际工程帧/素材与配置逐项执行原八类检查：metadata/audio/frames/'
               'timeline/layout/mechanism/transitions/material-match；Remotion复用motion.frames，'
               'HyperFrames复用snapshot精确时刻PNG；复用videogates.run'
               '和原生产记录，保存原报告与SHA。任何缺项、失败或哈希漂移都停止。'),
    'preview': ('预览确认材料', '依据已通过原报告生成真实可播放预览，保存预览/抽帧及版本SHA；'
                '不替用户评判自然观感，最终渲染交付必须等流程的第二次真实人工确认。'),
    'render': ('最终渲染', '仅按已确认预览版本最终渲染；核对代码/配置/素材SHA没有漂移。'
               '保存实际成片生产记录，完整解码、音视频参数和最终质量门结果。'),
    'deliver': ('交付与发布前准备', '汇总实际成片/字幕/来源/设计/两次确认/质量门记录及产物SHA；'
                '只做发布前检查，账号授权等未核验项如实标注，不对外发布。'),
}


def prepare_source_pipeline(paths, recipe, user_input, profile, full_prompt):
    source = Path(__file__).parent / 'vendor/skills/video-production/vendor/video-pipeline-sdk/pipeline'
    run_bytes = (source / 'run.py').read_bytes()
    declarations = {}
    for node in ast.parse(run_bytes).body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id in ('STAGES', 'CHECKPOINTS'):
                    declarations[target.id] = ast.literal_eval(node.value)
    stage_ids = declarations.get('STAGES')
    checkpoints = declarations.get('CHECKPOINTS')
    if stage_ids != list(STAGE_WORK) or checkpoints != {
            'design-table': 'checkpoint-1', 'preview': 'checkpoint-2'}:
        raise ValueError('Original whole-film stage declaration changed; adaptation required')
    source_sha = 'sha256:' + hashlib.sha256(
        run_bytes + (source / 'RUNBOOK.md').read_bytes() + Path(__file__).read_bytes()).hexdigest()
    source_request = {'operation': 'workflows.prepare', 'id': recipe['id'], 'input': user_input}
    if profile is not None:
        source_request['profile'] = profile
    encoded = base64.b64encode(json.dumps(source_request, ensure_ascii=False,
                                        separators=(',', ':')).encode('utf-8')).decode('ascii')
    expected = 'sha256:' + hashlib.sha256(full_prompt.encode('utf-8')).hexdigest()
    stages = []
    for stage in stage_ids:
        title, work = STAGE_WORK[stage]
        predecessor = ('首阶段没有前序产物；直接核对业务输入的原片和字幕，不等待前序报告。'
                       if stage == 'ingest' else
                       '按原生输出回执实际路径读取前序stage-report与真实原生产记录，缺前序结果必须停止。')
        prompt = (
            f'仅执行整片流程当前阶段 {stage} · {title}。工作区必须是 {str(paths.workspace)!r}，'
            '使用本次流程附加的产物目录。' + predecessor +
            '未提供目录、资源变化或门失败则保存准确失败报告并停止，不伪造完成。'
            '原片、字幕等输入路径相对原执行工作区解析，不得擅自添加outputs前缀。'
            '\n本次业务输入：\n' + user_input + '\n'
            + '下列 source_request 是只读 workflows.prepare 请求。流程会把它冻结为 source_request_file，'
            '用 `orca factory call --input <source_request_file>` 原样提交（可执行文件取环境变量 ORCA_CLI_COMMAND，未设置时用 orca）；'
            '只有 source_request_base64 时，先用 python3 -c 把解码字节原样写入工作区新文件再提交，不要转抄或重建JSON：\n' +
            f'source_request_base64={encoded}\n'
            f'对返回value.prompt的完整UTF8字节验证SHA={expected}，并核对'
            f'value.sourcePipeline.sourceSha256={source_sha}；不符则阻塞。'
            '读取完整提示与原资源，但仅完成当前阶段；不调用旧run.py的状态机/ask，'
            '不跳过人工门、不自批、不读取key或新建环境、不付费测试、不对外发布。'
            '音乐仅用已授权下载/导入。\n当前职责：' + work +
            '\n返回已写入本次目录的stage-report.json，JSON包含'
            'stage/status/title/body/artifactPath/artifactPaths；status只在实际产物齐全且本阶段'
            '要求均满足时为completed，缺口必须为blocked/failed并写明原因。'
            'artifactPath及artifactPaths中的所有路径必须相对原执行工作区，'
            '不是相对阶段目录；artifactPaths包含报告本身及所有实际附属产物。'
            '工具返回绝对路径时先转换为工作区相对路径，不得声明绝对路径或含..的路径。'
        )
        item = {'id': stage, 'title': title, 'prompt': prompt}
        if stage in checkpoints:
            item['approvalAfter'] = {
                'id': checkpoints[stage],
                'prompt': ('人工确认设计表、参考对照与版本，批准后才能搭建工程。'
                           if stage == 'design-table' else
                           '人工查看真实预览与版本，批准后才能最终渲染交付。')
            }
        stages.append(item)
    return {'sourceSha256': source_sha, 'stages': stages}

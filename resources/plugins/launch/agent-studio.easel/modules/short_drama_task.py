"""Bind original drama preparation resources without claiming unadapted generation."""


def instructions():
    return ('## 短剧共享接线与当前验收边界\n'
            '本次接通原剧集圣经、角色一致性、因果节拍、分集剧本、分镜及对白审核参考资料。'
            '先按原schema准备series-bible、角色/场景/道具参考索引、lines和shots；'
            '区分内容方案与实际生成产物，不用占位片段、虚构对白审计或生成回执替代成片。'
            '整剧生成与原生对白审计尚未完成共享适配；需要实际短剧成片时明确报告这一缺口，'
            '不能把本次skills.prepare当成整剧执行成功。'
            '旧脚本及原Easel根目录/.env命令仅作来源参考，不执行其独立配置、模型下载或生视频/配音入口。'
            '不启动独立 Easel、不自行启用其他原生系统；岗位模型沿用当前所选Agent的配置和路由，尊重用户明确选择，不在任务中切换模型，'
            '模型供给先检查宿主承载，音乐使用下载/导入素材。'
            '后续共享适配必须保留prepare→generate→audit→align链式门禁、角色参考人工审核、'
            '逐镜首尾帧/原生音轨/ASR/语言/对白时序证据和跨镜跨集连续性；'
            '原closed-cloud配音要求不能用edge替代，不具备服务时报告待验。'
            '编排由现有Studio/n8n owner承接，不新建常驻或第二编排器，不对外发布。')

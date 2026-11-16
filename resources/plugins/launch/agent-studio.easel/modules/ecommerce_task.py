"""Preserve original visual planning; use the existing replaceable image owner for generation."""
from pathlib import Path
import factory_cli


def instructions(paths):
    modules = Path(__file__).resolve().parent
    root = modules / 'vendor/skills/ecom-details-image'
    return ('## 电商详情图共享接线\n保留Brief/Prompt与Generate两种原模式，默认按用户要求，'
            '不能把仅策划冒充实际生图。当前原资源在'+str(root)+'；按references/templates.md'
            '选模板，仅按需读取对应JSON，不一次读取25个模板。其他通用规则、PDP序列和'
            'Campaign Style Lock保留；未知商品事实写Assumptions或待确认，不伪造销量、'
            '认证、实验效果或用户评价。详情页Prompt必须以E-commerce infographic开头，'
            '多图统一Style Lock并保留各图用途、对应模板、比例、短文案和负面约束。'
            'Brief交付原Visual Brief、Final Image Prompt、Negative Constraints、Assumptions'
            '及适用的转化诊断/主图和详情页序列/测试优先级，不擅自生成或发布。'
            'Generate使用共享image.generate模块；禁止运行原generate_image.py'
            '或另建密钥/服务配置。'+factory_cli.FILE_CALL+'，返回的value为实际结果。'
            '先{"operation":"image.generate","mode":"check"}核对宿主配置与能力。'
            '未配置、不可用、需要未授权费用时，保留可执行策划并标注“真实生图未完成”，'
            '禁止换服务、填入密钥、模拟生成成功或付费测试。主岗位模型沿用当前所选Agent的配置和路由，尊重用户明确选择，不在任务中切换模型；'
            '图片服务由共享配置owner选择，不能把聊天Auto宣称成已接通图片生成。'
            '实际生图用mode=text2img，prompt使用最终策划，outputPath放本工作区outputs新目录；'
            '有参考图使用mode=img2img、imagePath为工作区实际文件，保留原图，不覆盖已有产物；'
            'parameters仅按模块允许的size/count/format/quality/resolution设置，不传URL或token。'
            'Generated Files必须来自实际files路径/字节/SHA回执；逐张放大200%核对中文，'
            '尺寸/主体/构图/文字不合格时如实记录返工。抠白底使用easel_remove_background/'
            'image.remove-bg共享入口，先check依赖并核对本机内存压力，再显式选已评估的轻量模型；'
            '缺依赖或承载不足时列待处理，不冒充背景已移除。最后提供真实策划/图像文件链接；'
            '仅本地发布前准备，不发布或通知。')

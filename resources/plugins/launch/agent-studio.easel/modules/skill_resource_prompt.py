"""Keep original text inline and verified binary references readable by the executing Agent."""
from publishing_task import SKILLS as PUBLISHING
from content_paths import inside


def resource_path(root, name, filename):
    if filename.startswith('skills/shared/'):
        base, relative = root.parent / 'shared', filename.removeprefix('skills/shared/')
    elif filename.startswith('modules/'):
        base, relative = root.parent.parent, filename.removeprefix('modules/')
    elif filename.startswith('vendor/'):
        base, relative = root.parent, filename.removeprefix('vendor/')
    elif filename.startswith('skills/'):
        base, relative = root, filename.removeprefix('skills/')
    else:
        base, relative = root / name, filename
    return inside(base, base / relative, existing=True)


def section(name, filename, path):
    if name == 'skill-record-card' and filename.startswith('scripts/'):
        return f"## {filename}\n内置原脚本路径：{path}。使用本次任务提供的解释器和 EASEL_ROOT；不复制或重写脚本。"
    if name == 'video-production' and path.suffix.lower() in ('.ttf', '.otf'):
        return (f"## {filename}\n原字体资源路径：{path}。保留原字节与随附OFL许可，"
                "字体不解码为文本，不自动安装到宿主；使用时按当前工作区字体契约导入。")
    if name == 'short-drama' and filename.startswith('scripts/'):
        return (f"## {filename}\n原脚本参考路径：{path}。保留原生成与对白审计合同；"
                "当前只读源代码，不运行旧脚本的模型下载、密钥配置或生成入口。")
    if path.suffix.lower() in ('.png', '.jpg', '.jpeg', '.gif', '.webp'):
        return (f"## {filename}\n原图像参考路径：{path}。使用当前执行系统的图像读取能力查看；"
                "保留原文件，不把图像解码为文本。无法读取须如实记录，不能臆测图像内容。")
    if name in PUBLISHING and filename != 'EASEL-META.md':
        return (f"## {filename}\n原资源路径：{path}。只按原流程读取当前选中的参考、主题或配置示例；"
                "旧脚本、安装与账号命令仅保留来源，不执行其登录/配置/远端写入或常驻入口。")
    if name == 'video-production' and filename != 'EASEL-META.md':
        return (f"## {filename}\n原SDK资源路径：{path}。按原流程读取本次选中的说明、效果或质量门；"
                "旧安装器、模型下载、独立运行状态和任意命令入口只作源参考，不执行。")
    if name == 'ecom-details-image' and (
            filename.startswith('references/templates/') or filename.startswith('scripts/')
            or filename == '.env.example'):
        return (f"## {filename}\n原资源路径：{path}。只按原流程读取选中模板；"
                "旧生成脚本只保留来源，不执行，也不配置独立密钥。")
    return f"## {filename}\n" + path.read_text(encoding='utf-8')

"""Original BreakdownPage instructions reuse the selected creator profile and native tasks."""
import content_profiles


def execute(paths, request):
    if request["operation"] != "breakdown.prepare":
        raise ValueError("Unknown breakdown operation")
    text = request.get("input")
    if not isinstance(text, str) or not text.strip() or len(text) > 1024 * 1024:
        raise ValueError("Provide breakdown content (up to 1,048,576 characters)")
    profile = request.get("profile") or paths.selected()
    persona = f'、结合我的画像「{profile}」' if profile else ''
    prompt = ("你是爆款内容拆解专家。拆解下面这条内容，用中文分点输出：\n"
              "1. **一句话概括**\n"
              "2. **钩子拆解**：开头为什么抓人\n"
              "3. **结构套路**：分段/节奏/信息编排\n"
              "4. **为什么会火**：情绪/共鸣/实用/争议点\n"
              "5. **可复制模板**：把套路抽象成我能直接套用的结构框架\n"
              f"6. **借这个套路{persona}可做的 3 个选题**\n\n"
              f"待拆解内容：\n{text.strip()}")
    if profile:
        prompt += "\n\n## 当前创作者画像\n" + content_profiles.execute(
            paths, {"operation": "profiles.context", "name": profile})["content"]
    prompt += ("\n\n将完整拆解保存为当前工作区 outputs 下独立的 Markdown 报告，"
               "保留输入中的事实与来源；不自动写入选题库，不对外发布。"
               "完成后通过现有任务产物合同返回报告路径，供原生界面读取及保存选题。")
    return {"kind": "planning_task", "id": "breakdown", "profile": profile, "prompt": prompt}

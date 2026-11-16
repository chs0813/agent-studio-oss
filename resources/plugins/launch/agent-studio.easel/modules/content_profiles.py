"""Keep Easel's ordered profile files independent from managed Agent identity."""
import json
import shutil
import tempfile
from pathlib import Path

from content_paths import atomic_json, atomic_text, component, digest, inside, page, read_json
from vendor import persona, profile_baseline
import content_profile_management


def profile_files(paths, name):
    root = paths.profile(name)
    if not root.is_dir():
        raise ValueError("Profile does not exist")
    names = list(persona._FILE_ORDER)
    names += sorted(path.name for path in root.glob("*.md") if path.name not in names)
    result = []
    for name in names:
        path = inside(root, root / name)
        result.append({"filename": name, "byteLength": path.stat().st_size if path.is_file() else 0,
                       "sha256": "sha256:" + digest(path) if path.is_file() else None})
    return result


def execute(paths, request):
    persona.PROFILES_DIR = paths.profiles
    operation = request["operation"]
    name = component(request["name"]) if request.get("name") is not None else None
    if operation == 'profiles.buildTask':
        from content_skills import execute as skill_operation
        files = profile_files(paths, name)
        instruction = profile_baseline._form_to_instruction(name, request.get('form') or {})
        return skill_operation(paths, {'operation': 'skills.prepare', 'name': 'skill-profile-builder',
                                      'profile': name,
                                      'input': '完善已存在的业务画像，不创建/替换岗位身份；仅操作此画像。'
                                      '先经原画像owner核对真实文件与SHA，保留已写内容和原历史，来源不可获取时标待补充。'
                                      '\n目标画像：' + str(paths.profile(name)) + '\n文件快照：'
                                      + json.dumps(files, ensure_ascii=False) + '\n用户表单：\n' + instruction})
    if operation in ('profiles.memoryUpdate', 'profiles.export', 'profiles.diff'):
        return content_profile_management.execute(paths, {**request, 'name': name}, profile_files)
    if operation == "profiles.list":
        items = []
        for profile in persona.list_personas():
            profile_files(paths, profile)
            text = persona.load_profile_text(profile)
            description = next((line for line in text.splitlines()
                                if line.strip() and not line.startswith(("#", "<!--"))), "")
            items.append({"name": profile, "description": description[:160]})
        return {"kind": "profiles", "selected": paths.selected(),
                **page(items, request.get("offset", 0))}
    if operation == "profiles.create":
        root = paths.profile(name)
        if root.exists():
            raise ValueError("Profile already exists")
        paths.profiles.mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix="_create-", dir=paths.profiles))
        try:
            if 'form' in request:
                profile_baseline.PROFILES_DIR = staging
                profile_baseline._write_baseline_profile(name, request['form'])
                (staging / name).rename(root)
            else:
                for filename in persona._FILE_ORDER:
                    source = Path(__file__).parent / 'vendor/shared/profile-templates' / filename
                    shutil.copyfile(source, inside(paths.profiles, staging / filename))
                staging.rename(root)
        finally:
            if staging.exists():
                shutil.rmtree(staging)
        return {"kind": "profile", "name": name, "files": profile_files(paths, name)}
    if operation == "profiles.files":
        return {"kind": "profile", "name": name, "files": profile_files(paths, name)}
    if operation == "profiles.select":
        if name is not None and not paths.profile(name).is_dir():
            raise ValueError("Profile does not exist")
        selection = read_json(paths.selection, {})
        atomic_json(paths.selection, {**selection, "profile": name})
        return {"kind": "selection", "selected": name}
    if operation == "profiles.delete":
        root = paths.profile(name)
        if not root.is_dir():
            raise ValueError("Profile does not exist")
        shutil.rmtree(root)
        if paths.selected() is None:
            selection = read_json(paths.selection, {})
            atomic_json(paths.selection, {**selection, "profile": None})
        return {"kind": "selection", "selected": paths.selected()}
    if operation == "profiles.context":
        name = name or paths.selected()
        if not name or not persona.profile_exists(name):
            raise ValueError("Select an existing profile")
        # Source reader checks ordering; validate every path before it reads the content.
        profile_files(paths, name)
        return {"kind": "profile_context", "name": name,
                "content": persona.load_profile_text(name)}
    path = paths.profile_file(name, request["filename"])
    if not path.parent.is_dir():
        raise ValueError("Profile does not exist")
    if operation == "profiles.writeFile":
        atomic_text(path, request["content"])
    elif operation != "profiles.readFile":
        raise ValueError("Unknown profile operation")
    return {"kind": "profile_file", "name": name, "filename": path.name,
            "content": path.read_text(encoding="utf-8") if path.exists() else ""}

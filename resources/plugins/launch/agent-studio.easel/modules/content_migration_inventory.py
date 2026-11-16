"""Read only the original content owners and describe the existing destination owners."""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

import content_assets
import browser_ui_snapshot
import content_templates
import content_planning
from content_paths import component, digest, inside, read_json


def signature(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def source_file(root, path):
    if path.is_symlink() or any(parent.is_symlink() for parent in path.parents if parent != root and parent.is_relative_to(root)):
        raise ValueError("Migration does not follow source symlinks")
    path = inside(root, path, existing=True)
    return {"path": path.relative_to(root).as_posix(), "sha256": digest(path)}


def legacy_reply_path(relative):
    return (len(relative.parts) == 2 and relative.parts[0] == "_sessions"
            and relative.suffix.lower() == ".json"
            and not relative.name.startswith((".", "_"))
            and not relative.name.lower().endswith(".identity.json"))


def profile_snapshot(root):
    if not root.exists():
        return None
    if not root.is_dir() or root.is_symlink():
        raise ValueError("Invalid profile destination")
    files, directories = {}, []
    for item in sorted(root.rglob("*")):
        if item.is_symlink():
            raise ValueError("Profile contains a symlink")
        if item.is_file():
            files[item.relative_to(root).as_posix()] = digest(inside(root, item))
        elif item.is_dir():
            directories.append(item.relative_to(root).as_posix())
    return {"files": files, "directories": directories}


def current(paths, item):
    category, name = item["category"], item["name"]
    if category in {"schedule", "ideas"}:
        return content_planning.get(paths, category, name)
    if category == "profiles":
        return profile_snapshot(paths.profile(name))
    if category == "templates":
        data = content_templates.checked_index(paths)
        entry = next((entry for entry in data["templates"] if entry["name"] == name), None)
        root = paths.templates
    else:
        _, data = content_assets.index(paths)
        entry = next((entry for entry in data["assets"] if entry["id"] == item["assetId"]), None)
        root = paths.workspace
    if entry is None:
        destination = inside(paths.workspace, paths.workspace / item["targetPath"])
        if destination.exists():
            return {"unindexed": True, "sha256": digest(destination)}
        return None
    path = inside(root, root / entry["path"])
    return {"entry": entry, "sha256": digest(path) if path.is_file() else None}


def expected(item):
    if item["category"] in {"schedule", "ideas"}:
        return item["entry"]
    if item["category"] == "profiles":
        return {"files": {file["targetFilename"]: file["sha256"] for file in item["files"]}, "directories": []}
    if item["category"] == "templates":
        return {"entry": item["entry"], "sha256": item["files"][0]["sha256"]}
    return None


def matches_import(item, snapshot):
    if item["category"] != "assets":
        return snapshot == expected(item)
    return bool(snapshot and snapshot.get("sha256") == item["files"][0]["sha256"]
                and snapshot.get("entry", {}).get("sha256") == "sha256:" + snapshot["sha256"])


def inventory(paths, root):
    root = root.resolve(strict=True)
    if not root.is_dir() or root == paths.workspace or root.is_relative_to(paths.root):
        raise ValueError("Choose a separate original Easel directory")
    if paths.root.is_relative_to(root):
        raise ValueError("Source cannot contain the destination content store")
    items = []
    profiles = root / "profiles"
    if profiles.is_symlink():
        raise ValueError("Source profiles cannot be a symlink")
    if profiles.is_dir():
        for profile in sorted(profiles.iterdir()):
            if profile.name.startswith("_") or not profile.is_dir():
                continue
            name = component(profile.name)
            if profile.is_symlink():
                raise ValueError("Source profile cannot be a symlink")
            files = []
            for file in sorted(profile.glob("*.md")):
                filename = component(file.name)
                files.append({**source_file(root, file), "targetFilename": filename})
            if len({file["targetFilename"] for file in files}) != len(files):
                raise ValueError("Source profile filenames collide after normalization")
            items.append({"category": "profiles", "name": name,
                          "sourcePath": profile.relative_to(root).as_posix(),
                          "targetPath": paths.profile(name).relative_to(paths.workspace).as_posix(),
                          "files": files})
    templates = root / "templates"
    if templates.is_symlink():
        raise ValueError("Source templates cannot be a symlink")
    if templates.is_dir():
        data = content_templates.checked_index(SimpleNamespace(templates=templates))
        seen = set()
        for entry in data["templates"]:
            name = component(entry["name"])
            if name in seen:
                raise ValueError("Duplicate source template name")
            seen.add(name)
            path = templates / entry["path"]
            if path.suffix != ".md":
                raise ValueError("Template must be Markdown")
            target_entry = {**entry, "name": name, "path": f"{entry['category']}/{name}.md"}
            items.append({"category": "templates", "name": name, "entry": target_entry, "sourceEntry": entry,
                          "sourcePath": path.relative_to(root).as_posix(),
                          "targetPath": (paths.templates / target_entry["path"]).relative_to(paths.workspace).as_posix(),
                          "files": [source_file(root, path)],
                          "metadataFiles": [source_file(root, templates / "INDEX.json")]})
    for category in ("schedule", "ideas"):
        source = root / "outputs" / f"_{category}.json"
        if source.is_file():
            file = source_file(root, source)
            entries = content_planning.validate_rows(read_json(source, []), category)
            for entry in entries:
                items.append({"category": category, "name": entry["id"], "entry": entry,
                              "sourcePath": f"{file['path']}#{entry['id']}", "files": [file],
                              "targetPath": content_planning.path(paths, category).relative_to(paths.workspace).as_posix()})
    outputs = root / "outputs"
    if outputs.is_symlink():
        raise ValueError("Source outputs cannot be a symlink")
    browser_export = root / browser_ui_snapshot.FILENAME
    candidates = sorted(outputs.rglob("*")) if outputs.is_dir() else []
    if browser_export.exists() or browser_export.is_symlink():
        candidates.insert(0, browser_export)
    by_id = {}
    _, asset_data = content_assets.index(paths)
    for path in candidates:
        relative = path.relative_to(outputs) if path != browser_export else Path(path.name)
        legacy_reply = legacy_reply_path(relative)
        if not legacy_reply and any(part.startswith(".") or (part.startswith("_") and part != "_inbox")
                                    for part in relative.parts):
            continue
        if path.is_symlink():
            raise ValueError("Source outputs cannot contain symlinks")
        if not path.is_file() or path.suffix.lower() not in content_assets.UPLOAD_EXTS:
            continue
        file = source_file(root, path)
        if legacy_reply:
            try:
                reply = read_json(path, {})
            except (ValueError, UnicodeDecodeError):
                continue
            if (not isinstance(reply, dict) or reply.get("status") not in {"done", "running"}
                    or not isinstance(reply.get("text"), str) or not isinstance(reply.get("at"), str)):
                continue
        is_browser_export = path.name == browser_ui_snapshot.FILENAME
        if is_browser_export:
            browser_ui_snapshot.validate_file(path)
        name = (f"旧浏览器 UI 快照 · {path.name}" if is_browser_export
                else f"旧会话结果 · {path.name}" if legacy_reply else path.name)
        identifier = content_assets.asset_identifier(asset_data, path, file["sha256"], name)
        if identifier in by_id:
            by_id[identifier]["files"].append(file)
            continue
        item = {"category": "assets", "name": name,
                      "assetId": identifier,
                      "sourcePath": file["path"], "files": [file],
                      "targetPath": f"outputs/_inbox/studio-assets/{identifier}{path.suffix.lower()}"}
        items.append(item)
        by_id[identifier] = item
    for item in items:
        item["sourcePaths"] = [file["path"] for file in item["files"]]
        prior = current(paths, item)
        item["before"] = prior
        item["action"] = "new" if prior is None else "reuse" if matches_import(item, prior) else "conflict"
        if item["category"] == "assets" and prior and "entry" in prior:
            item["targetPath"] = prior["entry"]["path"]
        item["reason"] = "Destination differs; no overwrite is permitted" if item["action"] == "conflict" else None
    return root, items

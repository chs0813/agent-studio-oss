"""Source receipts and resumable import commands under the shared content writer lock."""
import re
import browser_ui_snapshot
from datetime import datetime, timezone
from pathlib import Path

from content_paths import atomic_json, inside, page, read_json
from content_migration_inventory import inventory, signature, legacy_reply_path
from content_migration_writes import apply, rollback


def receipts(paths):
    root = inside(paths.workspace, paths.root / "migrations")
    plans = [read_json(path, None) for path in root.glob("*.json")] if root.exists() else []
    return root, sorted(plans, key=lambda plan: plan["createdAt"])


def summary(plan):
    return {"id": plan["id"], "state": plan["state"], "source": plan["source"],
            "createdAt": plan["createdAt"], "counts": {action: sum(item["action"] == action for item in plan["items"])
                                                       for action in ("new", "reuse", "conflict")}}


def result(plan, offset=0):
    items = [{key: item[key] for key in ("category", "name", "sourcePath", "sourcePaths", "targetPath", "action", "reason")}
             for item in plan["items"]]
    return {"kind": "migration", "entry": summary(plan), **page(items, offset)}


def execute(paths, request):
    operation = request["operation"]
    root, plans = receipts(paths)
    if operation == "migrations.list":
        return {"kind": "migrations", **page([summary(plan) for plan in reversed(plans)], request.get("offset", 0))}
    if operation in {"migrations.plan", "migrations.planSelected"}:
        raw = Path(request["sourcePath"])
        source = raw.resolve(strict=True) if operation.endswith("Selected") else paths.workspace_file(str(raw))
        check_source_grant(paths, request, source)
        source, items = inventory(paths, source)
        source_id = signature({"source": str(source), "items": [{key: value for key, value in item.items()
                                                                 if key not in {"before", "action", "reason", "targetPath"}}
                                                                for item in items]})
        prior = next((plan for plan in plans if plan["sourceFingerprint"] == source_id and plan["state"] != "rolled_back"), None)
        if prior:
            if prior["state"] == "prepared":
                prior["items"] = items
                validate_targets(paths, prior)
                atomic_json(inside(paths.workspace, root / f"{prior['id']}.json"), prior)
            return result(prior)
        previous = next((plan for plan in reversed(plans) if plan["sourceFingerprint"] == source_id), None)
        identifier = signature({"sourceFingerprint": source_id, "previous": previous["id"]}) if previous else source_id
        plan = {"id": identifier, "sourceFingerprint": source_id, "state": "prepared", "source": str(source), "items": items,
                "createdAt": datetime.now(timezone.utc).isoformat()}
        validate_targets(paths, plan)
        root.mkdir(parents=True, exist_ok=True)
        atomic_json(inside(paths.workspace, root / f"{identifier}.json"), plan)
        return result(plan)
    identifier = request.get("id", "")
    if not isinstance(identifier, str) or not re.fullmatch(r"[a-f0-9]{64}", identifier):
        raise ValueError("Invalid migration receipt ID")
    plan = next((plan for plan in plans if plan["id"] == identifier), None)
    if not plan:
        raise ValueError("Migration receipt does not exist")
    if operation in {"migrations.apply", "migrations.rollback"}:
        check_source_grant(paths, request, Path(plan["source"]))
        validate_targets(paths, plan)
    save = lambda: atomic_json(inside(paths.workspace, root / f"{identifier}.json"), plan)
    if operation == "migrations.apply":
        apply(paths, plan, save)
    elif operation == "migrations.rollback":
        rollback(paths, plan, save, plans)
    elif operation != "migrations.get":
        raise ValueError("Unknown migration operation")
    return result(plan, request.get("offset", 0))


def check_source_grant(paths, request, source):
    source = source.resolve()
    if "allowedSourceRoots" in request and not source.is_relative_to(paths.workspace):
        if str(source) not in request["allowedSourceRoots"]:
            raise ValueError("Source directory was not granted by the native picker for this workspace")


def validate_targets(paths, plan):
    # Workspace receipts are data, never authority to delete arbitrary workspace files.
    from content_paths import component
    from content_assets import UPLOAD_EXTS, asset_identifier
    from vendor.templates import CATEGORIES
    for item in plan["items"]:
        for file in item["files"] + item.get("metadataFiles", []):
            path = Path(file["path"])
            if path.is_absolute() or ".." in path.parts:
                raise ValueError("Invalid migration source path")
            if not re.fullmatch(r"[a-f0-9]{64}", file["sha256"]):
                raise ValueError("Invalid source fingerprint")
        if item.get("metadataFiles") and (item["category"] != "templates" or any(file["path"] != "templates/INDEX.json" for file in item["metadataFiles"])):
            raise ValueError("Invalid source metadata mapping")
        category = item["category"]
        if category in {"schedule", "ideas"}:
            from content_planning import path as planning_path, validate_rows
            validate_rows([item["entry"]], category)
            if item["entry"]["id"] != item["name"] or len(item["files"]) != 1 or item["files"][0]["path"] != f"outputs/_{category}.json":
                raise ValueError("Invalid planning source mapping")
            target = planning_path(paths, category)
        elif category == "profiles":
            target = paths.profile(item["name"])
            for file in item["files"]:
                name = component(Path(file["path"]).name)
                if not name.endswith(".md") or file["targetFilename"] != name or not Path(file["path"]).is_relative_to("profiles"):
                    raise ValueError("Invalid profile source mapping")
        elif category == "templates":
            entry = item["entry"]
            if entry["category"] not in CATEGORIES or entry["name"] != component(item["name"]):
                raise ValueError("Invalid template source mapping")
            target = inside(paths.templates, paths.templates / entry["path"])
            if target.suffix != ".md" or not Path(item["files"][0]["path"]).is_relative_to("templates"):
                raise ValueError("Invalid template source mapping")
        elif category == "assets":
            path = Path(item["targetPath"])
            if not re.fullmatch(r"[a-f0-9]{32}", item["assetId"]) or path.stem != item["assetId"] or path.suffix not in UPLOAD_EXTS:
                raise ValueError("Invalid asset target mapping")
            target = inside(paths.workspace, paths.workspace / "outputs/_inbox/studio-assets" / path.name)
            if any(not Path(file["path"]).is_relative_to("outputs") and file["path"] != browser_ui_snapshot.FILENAME for file in item["files"]):
                raise ValueError("Invalid asset source mapping")
            identifiers = {item["files"][0]["sha256"][:32], asset_identifier(
                {"assets": []}, Path(item["files"][0]["path"]), item["files"][0]["sha256"], item["name"])}
            if item["assetId"] not in identifiers:
                raise ValueError("Invalid asset identity mapping")
            if any(file["sha256"] != item["files"][0]["sha256"]
                   or (any(part.startswith(".") or (part.startswith("_") and part != "_inbox") for part in Path(file["path"]).parts[1:])
                       and not legacy_reply_path(Path(*Path(file["path"]).parts[1:])))
                   for file in item["files"]):
                raise ValueError("Asset source is outside original business outputs")
        else:
            raise ValueError("Invalid migration category")
        if target.relative_to(paths.workspace).as_posix() != item["targetPath"]:
            raise ValueError("Migration target is outside its existing content owner")

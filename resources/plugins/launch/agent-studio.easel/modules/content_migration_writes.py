"""Commit to the existing content stores; rollback only proven unchanged imported data."""
import os
import shutil
import tempfile
from pathlib import Path

import content_assets
import content_profiles
import content_templates
import content_planning
from content_paths import atomic_json, digest, inside, read_json
from content_migration_inventory import current, matches_import


def copy_checked(source, destination, sha256):
    destination.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=destination.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as target, source.open("rb") as stream:
            shutil.copyfileobj(stream, target, 1024 * 1024)
            target.flush()
            os.fsync(target.fileno())
        if digest(Path(temporary)) != sha256:
            raise ValueError("Source changed during migration")
        os.link(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def write_item(paths, source, item):
    if item["category"] in {"schedule", "ideas"}:
        items = content_planning.read(paths, item["category"])
        if any(entry["id"] == item["name"] for entry in items):
            raise ValueError("Planning ID already exists; original data was preserved")
        content_planning.write(paths, item["category"], items + [item["entry"]])
    elif item["category"] == "profiles":
        paths.profiles.mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix="_migration-", dir=paths.profiles))
        try:
            for file in item["files"]:
                copy_checked(inside(source, source / file["path"], existing=True),
                             staging / file["targetFilename"], file["sha256"])
            staging.rename(paths.profile(item["name"]))
        finally:
            if staging.exists():
                shutil.rmtree(staging)
    elif item["category"] == "templates":
        data = content_templates.checked_index(paths)
        destination = inside(paths.workspace, paths.workspace / item["targetPath"])
        file = item["files"][0]
        copy_checked(inside(source, source / file["path"], existing=True), destination, file["sha256"])
        try:
            data["templates"].append(item["entry"])
            atomic_json(inside(paths.templates, paths.templates / "INDEX.json"), data)
        except OSError:
            destination.unlink()
            raise
    else:
        index_path, data = content_assets.index(paths)
        file = item["files"][0]
        record = content_assets.import_file(paths, inside(source, source / file["path"], existing=True),
                                           data, name=item["name"], identifier=item["assetId"])
        destination = paths.workspace_file(record["path"])
        if digest(destination) != file["sha256"]:
            destination.unlink()
            raise ValueError("Source changed during migration")
        try:
            atomic_json(index_path, data)
        except OSError:
            destination.unlink()
            raise


def rollback_matches(item, snapshot, recovering):
    if snapshot is None:
        return recovering
    after = item.get("after")
    if snapshot == after:
        return True
    if not recovering or not after:
        return False
    if item["category"] == "profiles":
        return (all(after["files"].get(name) == sha for name, sha in snapshot.get("files", {}).items())
                and set(snapshot.get("directories", [])) <= set(after.get("directories", [])))
    return snapshot.get("entry") == after.get("entry") and snapshot.get("sha256") is None


def remove_item(paths, item):
    if item["category"] in {"schedule", "ideas"}:
        items = content_planning.read(paths, item["category"])
        content_planning.write(paths, item["category"], [entry for entry in items if entry["id"] != item["name"]])
    elif item["category"] == "profiles":
        root = paths.profile(item["name"])
        if root.exists():
            content_profiles.execute(paths, {"operation": "profiles.delete", "name": item["name"]})
    elif item["category"] == "templates":
        data = content_templates.checked_index(paths)
        if any(entry["name"] == item["name"] for entry in data["templates"]):
            content_templates.execute(paths, {"operation": "templates.delete", "name": item["name"]})
    else:
        index_path, data = content_assets.index(paths)
        destination = inside(paths.workspace, paths.workspace / item["targetPath"])
        destination.unlink(missing_ok=True)
        data["assets"] = [entry for entry in data["assets"] if entry["id"] != item["assetId"]]
        atomic_json(index_path, data)
        selection = read_json(paths.selection, {})
        atomic_json(paths.selection, {**selection, "assets": [value for value in selection.get("assets", [])
                                                            if value != item["assetId"]]})


def apply(paths, plan, save):
    if plan["state"] == "applied":
        return
    if plan["state"] not in {"prepared", "applying"}:
        raise ValueError("This migration cannot be applied")
    source = Path(plan["source"])
    # Read all source fingerprints before beginning a new write batch.
    for item in plan["items"]:
        if item["action"] == "conflict":
            raise ValueError("Resolve destination conflicts before importing")
        for file in item["files"] + item.get("metadataFiles", []):
            path = inside(source, source / file["path"], existing=True)
            if digest(path) != file["sha256"]:
                raise ValueError("Source changed after preview; prepare a new migration")
        snapshot = current(paths, item)
        if item.get("done"):
            if snapshot != item.get("after"):
                raise ValueError("Imported data changed; original data was preserved")
        elif item.get("pending") and matches_import(item, snapshot):
            item.update(done=True, after=snapshot)
            save()
        elif snapshot != item["before"]:
            raise ValueError("Destination changed after preview; no overwrite was performed")
    plan["state"] = "applying"
    save()
    for item in plan["items"]:
        if item.get("done"):
            continue
        if item["action"] == "new":
            item["pending"] = True
            save()  # Intent is durable before a store mutation, so restart can reconcile bytes.
            write_item(paths, source, item)
        item.update(done=True, after=current(paths, item))
        save()
    plan["state"] = "applied"
    save()


def rollback(paths, plan, save, other_plans):
    if plan["state"] == "rolled_back":
        return
    if plan["state"] not in {"applied", "applying", "rolling_back"}:
        raise ValueError("Only an applied or interrupted import can be rolled back")
    recovering = plan["state"] == "rolling_back"
    owned = [item for item in plan["items"] if item["action"] == "new" and item.get("pending")]
    for item in owned:
        if item.get("removed"):
            continue
        snapshot = current(paths, item)
        if not item.get("done") and snapshot is not None and matches_import(item, snapshot):
            item["after"] = snapshot
        if snapshot is not None and not rollback_matches(item, snapshot, recovering):
            raise ValueError("Imported data has later changes; rollback refused")
        for other in other_plans:
            if other["id"] != plan["id"] and other["state"] in {"applying", "applied", "rolling_back"}:
                if any(value["category"] == item["category"] and value["targetPath"] == item["targetPath"]
                       and (item["category"] not in {"schedule", "ideas"} or value["name"] == item["name"])
                       for value in other["items"]):
                    raise ValueError("Another active import references this data; roll it back first")
    plan["state"] = "rolling_back"
    save()
    for item in reversed(owned):
        if not item.get("removed"):
            remove_item(paths, item)
            item["removed"] = True
            save()
    plan["state"] = "rolled_back"
    save()

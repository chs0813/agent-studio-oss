"""Uploaded/archived business assets remain files, with one workspace metadata owner."""
import hashlib
import mimetypes
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from content_paths import atomic_json, digest, inside, page, read_json
import content_asset_catalogue
import content_asset_archive
from content_output_metadata import project_metadata

# Easel web/app.py's upload type set; imported data is never an execution receipt.
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"}
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".m4v"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"}
UPLOAD_EXTS = IMAGE_EXTS | VIDEO_EXTS | {
    ".pdf", ".txt", ".md", ".markdown", ".csv", ".json", ".srt", ".vtt",
    ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".mp3", ".wav", ".m4a"}


def kind(path):
    extension = path.suffix.lower()
    return ("image" if extension in IMAGE_EXTS else "video" if extension in VIDEO_EXTS
            else "audio" if extension in AUDIO_EXTS else "text"
            if extension in {".txt", ".md", ".markdown", ".csv", ".json", ".srt", ".vtt"}
            else "binary")


def index(paths):
    path = inside(paths.workspace, paths.root / "assets.json")
    data = read_json(path, {"version": 1, "assets": []})
    if not isinstance(data, dict) or not isinstance(data.get("assets"), list):
        raise ValueError("Asset index is invalid; original data was preserved")
    return path, data


def asset_identifier(data, source, sha256, name):
    existing = next((item for item in data["assets"]
                     if item.get("sha256") == "sha256:" + sha256 and item.get("name") == name
                     and Path(item["path"]).suffix.lower() == source.suffix.lower()), None)
    if existing:
        return existing["id"]
    return hashlib.sha256((sha256 + "\0" + name + "\0" + source.suffix.lower()).encode("utf-8")).hexdigest()[:32]


def import_file(paths, source: Path, data: dict, name=None, identifier=None) -> dict:
    if not source.is_file() or source.suffix.lower() not in UPLOAD_EXTS:
        raise ValueError("Unsupported asset type or source is not a file")
    name = source.name if name is None else name
    inbox = inside(paths.workspace, paths.workspace / "outputs" / "_inbox" / "studio-assets")
    inbox.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=inbox, suffix=".tmp")
    try:
        sha = hashlib.sha256()
        with os.fdopen(fd, "wb") as target, source.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                sha.update(chunk)
                target.write(chunk)
            target.flush()
            os.fsync(target.fileno())
        sha256 = sha.hexdigest()
        expected = asset_identifier(data, source, sha256, name)
        if identifier is None:
            identifier = expected
        elif identifier != expected:
            # Prepared legacy receipts used the content digest as their ID.
            if identifier != sha256[:32] or any(item["id"] in {identifier, expected} for item in data["assets"]):
                raise ValueError("Migration asset identity changed; original data was preserved")
        existing = next((item for item in data["assets"] if item["id"] == identifier), None)
        if existing:
            path = paths.workspace_file(existing["path"])
            if "sha256:" + digest(path) != existing["sha256"]:
                raise ValueError("Stored asset changed since import; original metadata was preserved")
            return existing
        # Physical names work on every supported OS; display names retain the original filename.
        destination = inside(paths.workspace, inbox / (identifier + source.suffix.lower()))
        if destination.exists():
            raise ValueError("Asset destination already exists without matching metadata")
        os.link(temporary, destination)
        record = {
            "id": identifier, "name": name,
            "path": destination.relative_to(paths.workspace).as_posix(), "kind": kind(source),
            "mediaType": mimetypes.guess_type(source.name)[0] or "application/octet-stream",
            "byteLength": destination.stat().st_size, "sha256": "sha256:" + sha256,
            "archived": False, "createdAt": datetime.now(timezone.utc).isoformat(),
            "origin": "upload"}
        data["assets"].append(record)
        return record
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def execute(paths, request):
    operation = request["operation"]
    index_path, data = index(paths)
    if operation == 'assets.organize':
        return content_asset_archive.execute(paths, request, index_path, data, kind)
    if operation in {'assets.scan', 'assets.search', 'assets.tag', 'assets.report'}:
        return content_asset_catalogue.execute(paths, request, index_path, data, kind)
    if operation == "assets.list":
        items = [item for item in data["assets"] if item["archived"] == request.get("archived", False)]
        selection = read_json(paths.selection, {}).get("assets", [])
        return {"kind": "assets", "selected": selection, **page(items, request.get("offset", 0))}
    if operation in ("assets.import", "assets.importSelected"):
        records, failures = [], []
        for raw in request["paths"]:
            # Only main's native picker supplies the private selected operation. The public
            # Host API validates assets.import and allows workspace paths only.
            try:
                source = Path(raw).resolve(strict=True) if operation.endswith("Selected") else paths.workspace_file(raw)
                prior = {item["id"] for item in data["assets"]}
                record = import_file(paths, source, data)
                try:
                    atomic_json(index_path, data)
                except OSError:
                    if record["id"] not in prior:
                        paths.workspace_file(record["path"]).unlink()
                        data["assets"] = [item for item in data["assets"] if item["id"] != record["id"]]
                    raise
                records.append(record)
            except (OSError, ValueError) as error:
                failures.append({"name": Path(raw).name, "reason": str(error)})
        return {"kind": "assets", "selected": [], "failures": failures, **page(records)}
    if operation == "assets.select":
        ids = request["ids"]
        if any(not any(item["id"] == value and not item["archived"] for item in data["assets"]) for value in ids):
            raise ValueError("Select existing active assets")
        selection = read_json(paths.selection, {})
        atomic_json(paths.selection, {**selection, "assets": list(dict.fromkeys(ids))})
        return {"kind": "asset_selection", "selected": ids}
    item = next((item for item in data["assets"] if item["id"] == request["id"]), None)
    if not item:
        raise ValueError("Asset does not exist")
    if operation == 'assets.project':
        return {'kind': 'asset_project', 'project': project_metadata(paths, item['path'])}
    if operation == "assets.archive":
        item["archived"] = request["archived"]
        atomic_json(index_path, data)
        selection = read_json(paths.selection, {})
        if item["archived"]:
            atomic_json(paths.selection, {**selection, "assets": [value for value in selection.get("assets", []) if value != item["id"]]})
    elif operation == "assets.readText":
        if item["kind"] != "text":
            raise ValueError("This asset is not a text file")
        path = paths.workspace_file(item["path"])
        if "sha256:" + digest(path) != item["sha256"]:
            raise ValueError("Stored asset changed since import")
        return {"kind": "asset_text", "entry": item, "content": path.read_text(encoding="utf-8")}
    elif operation != "assets.get":
        raise ValueError("Unknown asset operation")
    return {"kind": "asset", "entry": item}

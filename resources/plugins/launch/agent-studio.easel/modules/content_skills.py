"""Read-only original Easel skill catalogue shared by the workshop and native workers."""
import json
from pathlib import Path

from content_paths import component, digest, inside, page
from vendor.skill_parser import _parse_skill_md
from music_availability import UNAVAILABLE_REASON

ROOT = Path(__file__).with_name("vendor").joinpath("skills").resolve()
LAYERS = {"study", "plan", "produce", "publish", "attribute", "general"}


def catalogue() -> list:
    return json.loads((ROOT / "catalogue.json").read_text(encoding="utf-8"))


def task_resources() -> dict:
    return json.loads((ROOT / "task-resources.json").read_text(encoding="utf-8"))


def read(entry: dict) -> dict:
    path = inside(ROOT, ROOT / component(entry["name"]) / "SKILL.md", existing=True)
    if digest(path) != entry["sha256"]:
        raise ValueError("Original skill document hash mismatch")
    description, layer, body = _parse_skill_md(path)
    return {"entry": {"name": entry["name"],
                      "displayName": entry.get("displayName", entry["name"]),
                      "description": (UNAVAILABLE_REASON + "\n" if entry["name"] == "ai-music" else "") + description,
                      "layer": layer if layer in LAYERS else "other",
                      "sha256": "sha256:" + entry["sha256"],
                      "taskReady": entry["name"] in task_resources() and entry["name"] != "ai-music"},
            "content": body, "markdown": path.read_text(encoding="utf-8")}


def execute(paths, request: dict, *, publication_intent='prepare') -> dict:
    entries = catalogue()
    operation = request["operation"]
    if operation in {"skills.get", "skills.prepare"}:
        name = component(request["name"])
        candidates = [name] if name.startswith("skill-") else [name, "skill-" + name]
        entry = next((item for candidate in candidates for item in entries
                      if item["name"] == candidate), None)
        if not entry:
            raise ValueError("Skill not found")
        document = read(entry)
        if operation == "skills.prepare":
            if entry["name"] == "ai-music":raise ValueError(UNAVAILABLE_REASON)
            from content_skill_tasks import prepare
            return prepare(paths, request, document, task_resources().get(entry["name"]),
                           publication_intent=publication_intent)
        return {"kind": "skill", **document}
    if operation == "skills.list":
        query = request.get("query", "").strip().casefold()
        layer = request.get("layer")
        if layer and layer not in LAYERS | {"other"}:
            raise ValueError("Unknown skill layer")
        items = []
        for entry in entries:
            item = read(entry)["entry"]
            if (not layer or item["layer"] == layer) and (
                    not query or query in (item["name"] + " " + item["displayName"] +
                                           " " + item["description"]).casefold()):
                items.append(item)
        return {"kind": "skills", **page(items, request.get("offset", 0))}
    raise ValueError("Unknown skills operation")

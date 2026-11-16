"""Use the original template CRUD/variables implementation under one writer lock."""
import contextlib
import io
import json
from types import SimpleNamespace

from content_paths import atomic_json, component, digest, inside, page, publish_text, read_json
from vendor import templates


def checked_index(paths):
    index_path = inside(paths.templates, paths.templates / "INDEX.json")
    index = read_json(index_path, {"version": 1, "templates": []})
    if not isinstance(index, dict) or not isinstance(index.get("templates"), list):
        raise ValueError("Template index is invalid; original data was preserved")
    for entry in index["templates"]:
        component(entry["name"])
        if entry["category"] not in templates.CATEGORIES:
            raise ValueError("Invalid template category")
        inside(paths.templates, paths.templates / entry["path"])
    return index


def execute(paths, request):
    operation = request["operation"]
    index = checked_index(paths)
    if operation == "templates.list":
        items = index["templates"]
        category = request.get("category")
        if category:
            items = [entry for entry in items if entry["category"] == category]
        return {"kind": "templates", **page(items, request.get("offset", 0))}
    name = component(request["name"])
    entry = templates.find_entry(index, name)
    if operation == "templates.get":
        if not entry:
            raise ValueError("Template does not exist")
        path = inside(paths.templates, paths.templates / entry["path"], existing=True)
        return {"kind": "template", "entry": entry, "content": templates.read_body(path)}
    category = request.get("category", entry["category"] if entry else "general")
    if category not in templates.CATEGORIES:
        raise ValueError("Invalid template category")
    inside(paths.templates, paths.templates / category / f"{name}.md")
    args = SimpleNamespace(
        root=str(paths.templates), name=name, category=category,
        file=None, text=request.get("content"), force=False,
        description=request.get("description", ""), profile=request.get("profile", "shared"),
        vars=json.dumps(request.get("values", {}), ensure_ascii=False), var=[], apply=True)
    stdout, stderr = io.StringIO(), io.StringIO()
    handlers = {"templates.save": templates.cmd_save, "templates.edit": templates.cmd_edit,
                "templates.delete": templates.cmd_delete, "templates.use": templates.cmd_use}
    handler = handlers.get(operation)
    if not handler:
        raise ValueError("Unknown template operation")
    output = None
    if operation == "templates.use" and request.get("outputPath"):
        output = inside(paths.workspace, paths.workspace / request["outputPath"])
        if output.is_relative_to(paths.root) or output.exists():
            raise ValueError("Choose a new output filename outside content storage")
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        code = handler(args)
    if code:
        raise ValueError(stderr.getvalue().strip() or "Template operation failed")
    if operation == "templates.use":
        rendered = stdout.getvalue().split("\n", 2)[2]
        artifact = None
        if output:
            try:
                publish_text(output, rendered)
                artifact = {"path": output.relative_to(paths.workspace).as_posix(),
                            "byteLength": output.stat().st_size, "sha256": "sha256:" + digest(output)}
            except OSError:
                atomic_json(paths.templates / "INDEX.json", index)
                raise
        entry = templates.find_entry(checked_index(paths), name)
        return {"kind": "template_use", "entry": entry, "content": rendered,
                "warning": stderr.getvalue().strip(), "output": artifact}
    return {"kind": "templates", **page(checked_index(paths)["templates"])}

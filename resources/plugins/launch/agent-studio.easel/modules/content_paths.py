"""Workspace-owned content data and cross-process writer boundary."""
from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import tempfile
import unicodedata
from pathlib import Path


def component(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("Name must be text")
    value = unicodedata.normalize("NFC", value.strip())
    if (not value or len(value) > 160 or value.startswith((".", "_"))
            or re.search(r'[\\/<>:"|?*\x00-\x1f]', value)
            or value.endswith((".", " "))
            or value.split(".")[0].upper() in
            {"CON", "PRN", "AUX", "NUL", *[f"COM{i}" for i in range(1, 10)],
             *[f"LPT{i}" for i in range(1, 10)]}):
        raise ValueError("Invalid content name")
    return value


def inside(root: Path, path: Path, *, existing=False) -> Path:
    path = path.resolve(strict=existing)
    if path != root and not path.is_relative_to(root):
        raise ValueError("Path is outside the execution workspace")
    return path


def digest(path: Path) -> str:
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def atomic_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def atomic_json(path: Path, value) -> None:
    atomic_text(path, json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def publish_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def read_json(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def page(items: list, offset: int = 0) -> dict:
    if not isinstance(offset, int) or offset < 0:
        raise ValueError("Invalid list offset")
    end = offset + 50
    return {"items": items[offset:end], "total": len(items),
            "nextOffset": end if end < len(items) else None}


class ContentPaths:
    def __init__(self, workspace: Path, *, create=True):
        self.workspace = workspace.resolve(strict=True)
        if not self.workspace.is_dir():
            raise ValueError("Execution workspace must be a directory")
        self.root = inside(self.workspace, self.workspace / ".easel-studio")
        if create:
            self.root.mkdir(exist_ok=True)
        self.profiles = inside(self.workspace, self.root / "profiles")
        self.templates = inside(self.workspace, self.root / "templates")
        self.selection = inside(self.workspace, self.root / "selection.json")

    def profile(self, name: str) -> Path:
        return inside(self.profiles, self.profiles / component(name))

    def profile_file(self, name: str, filename: str) -> Path:
        filename = component(filename)
        if not filename.endswith(".md"):
            raise ValueError("Profile dimensions must be Markdown files")
        root = self.profile(name)
        return inside(root, root / filename)

    def workspace_file(self, path: str) -> Path:
        if not isinstance(path, str) or not path.strip():
            raise ValueError("File path is required")
        return inside(self.workspace, self.workspace / path, existing=True)

    def selected(self) -> str | None:
        value = read_json(self.selection, {"profile": None}).get("profile")
        return value if value and self.profile(value).is_dir() else None

    @contextlib.contextmanager
    def lock(self):
        # UI and native Workflow processes share one writer, including INDEX usage counts.
        path = inside(self.workspace, self.root / "content.lock")
        with path.open("a+b") as stream:
            if os.name == "nt":
                import msvcrt
                stream.seek(0, os.SEEK_END)
                if stream.tell() == 0:
                    stream.write(b"\0")
                    stream.flush()
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_LOCK, 1)
                try:
                    yield
                finally:
                    stream.seek(0)
                    msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX)
                try:
                    yield
                finally:
                    fcntl.flock(stream.fileno(), fcntl.LOCK_UN)

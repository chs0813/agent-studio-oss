#!/usr/bin/env python3
"""Workspace adapter for Easel's unchanged image_ops implementation.

Both Studio Host API and native workflow Agents run this entry. Paths are relative
to the explicit execution workspace. Resize creates a new file; existing outputs
and source replacement are refused. Python and Pillow belong to the execution host.
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace

sys.dont_write_bytecode = True


def within(root: Path, path: Path) -> bool:
    try:
        return path != root and path.is_relative_to(root)
    except ValueError:
        return False


def workspace_path(root: Path, value: str, *, existing: bool) -> Path:
    requested = Path(value)
    if not value or requested.is_absolute() or ".." in requested.parts:
        raise ValueError("Use a relative path inside the execution workspace")
    candidate = root / requested
    if not existing and candidate.is_symlink():
        raise ValueError("Output already exists; choose a new filename")
    path = candidate.resolve(strict=existing)
    if not within(root, path):
        raise ValueError("Image path leaves the execution workspace")
    if existing and not path.is_file():
        raise ValueError("Input image does not exist")
    return path


def image_result(root: Path, path: Path, generated: bool, module_file: Path | None = None) -> dict:
    from PIL import Image

    with Image.open(path) as image:
        width, height = image.size
        format_name = image.format or "UNKNOWN"
        media_type = Image.MIME.get(format_name, "application/octet-stream")
        preview = image.copy()
        preview.thumbnail((192, 192))
        buffer = io.BytesIO()
        preview.convert("RGB").save(buffer, format="JPEG", quality=70)
        preview_data = base64.b64encode(buffer.getvalue()).decode("ascii")
    result = {
        "module": "easel.image_ops",
        "moduleHash": hashlib.sha256((module_file or Path(__file__).with_name("image_ops.py")).read_bytes()).hexdigest(),
        "path": path.relative_to(root).as_posix(),
        "width": width,
        "height": height,
        "format": format_name,
        "mediaType": media_type,
        "byteLength": path.stat().st_size,
        "sha256": "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest(),
        "generated": generated,
    }
    if len(preview_data) < 32000:
        result["previewDataUrl"] = "data:image/jpeg;base64," + preview_data
    return result


def prepare_output_directory(root: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if not within(root, destination.parent.resolve()) and destination.parent.resolve() != root:
        raise ValueError("Output directory leaves the execution workspace")


def execute(root: Path, request: dict) -> dict:
    operation = request["operation"]
    # Import only after validation. Preserve upstream missing-Pillow diagnostics.
    import image_ops
    from image_editing import OPERATIONS, prepare

    editing = operation in OPERATIONS
    edit_args = prepare(root, request, workspace_path) if editing else None
    source = (Path(edit_args.inputs[0]) if operation in {"collage", "photo-collage"} else
              workspace_path(root, request["inputPath"], existing=True))

    if operation == "info":
        with contextlib.redirect_stdout(io.StringIO()):
            image_ops.cmd_info(SimpleNamespace(input=str(source)))
        return image_result(root, source, False)
    if operation not in {"resize", "enhance", "meme"} and not editing:
        raise ValueError("Unsupported image operation")
    destination = workspace_path(root, request["outputPath"], existing=False)
    if destination == source or destination.exists() or destination.is_symlink():
        raise ValueError("Output already exists; choose a new filename")
    if operation == "meme":
        from image_memes import SCRIPT, render
        prepare_output_directory(root, destination)
        render(root, source, destination, request, workspace_path)
        return image_result(root, destination, True, SCRIPT)
    if operation == "enhance":
        prepare_output_directory(root, destination)
        from image_enhancement import SCRIPT, render
        enhancement = render(source, destination, request)
        result = image_result(root, destination, True, SCRIPT)
        result['enhancement'] = enhancement
        return result

    width, height, percent = (request.get(key) for key in ("width", "height", "percent"))
    if not editing and not any(value is not None for value in (width, height, percent)):
        raise ValueError("Specify width, height or percent")
    for value in (width, height):
        if value is not None and (not isinstance(value, int) or value <= 0 or value > 16384):
            raise ValueError("Image dimensions must be positive integers no greater than 16384")
    if percent is not None and (not isinstance(percent, (int, float)) or percent <= 0 or percent > 10000):
        raise ValueError("Image percent must be positive and no greater than 10000")
    quality = request.get("quality", 90)
    if not isinstance(quality, int) or not 1 <= quality <= 100:
        raise ValueError("Image quality must be between 1 and 100")
    if operation == 'watermark' and edit_args.text and not edit_args.image:
        from media_fonts import resolve_font
        edit_args.font = resolve_font(image_ops._CN_FONT_CANDIDATES, edit_args.font)
    prepare_output_directory(root, destination)
    handle, temporary_name = tempfile.mkstemp(prefix=".easel-image-", suffix=destination.suffix,
                                             dir=destination.parent)
    os.close(handle)
    temporary = Path(temporary_name)
    try:
        args = edit_args or SimpleNamespace(input=str(source), width=width,
                                           height=height, percent=percent,
                                           keep_ratio=request.get("keepRatio", True), quality=quality)
        args.output = str(temporary)
        with contextlib.redirect_stdout(io.StringIO()):
            if operation == 'photo-collage':
                from image_photo_collage import render
                render(args)
            elif operation == 'photo-text':
                from image_photo_text import render
                render(args)
            else:
                getattr(image_ops, f"cmd_{operation}")(args)
        module_file = None
        if operation == 'photo-collage':
            from image_photo_collage import SCRIPT
            module_file = SCRIPT
        elif operation == 'photo-text':
            from image_photo_text import SCRIPT
            module_file = SCRIPT
        result = image_result(root, temporary, True, module_file)
        result['path'] = destination.relative_to(root).as_posix()
        # Validate the completed bytes before exclusive publication so failures leave no output.
        os.link(temporary, destination)
        return result
    finally:
        temporary.unlink(missing_ok=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", required=True)
    parser.add_argument("operation", nargs="?", choices=("info", "resize"))
    parser.add_argument("--input", dest="inputPath")
    parser.add_argument("--output", dest="outputPath")
    parser.add_argument("--width", type=int)
    parser.add_argument("--height", type=int)
    parser.add_argument("--percent", type=float)
    parser.add_argument("--quality", type=int, default=90)
    parser.add_argument("--stretch", action="store_true")
    args = parser.parse_args()
    try:
        root = Path(args.workspace).resolve(strict=True)
        if not root.is_dir():
            raise ValueError("Execution workspace is not a directory")
        if args.operation:
            request = {key: value for key, value in vars(args).items()
                       if key not in ("workspace", "stretch") and value is not None}
            request["keepRatio"] = not args.stretch
        else:
            request = json.load(sys.stdin)
        print(json.dumps(execute(root, request), ensure_ascii=False))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"Image processing failed: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())

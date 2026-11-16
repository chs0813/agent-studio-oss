"""Validate public fields before calling the unchanged original image_ops commands."""
from __future__ import annotations

import math
from pathlib import Path
import re
from types import SimpleNamespace

OPERATIONS = {
    "crop": {"box", "width", "height"},
    "pad": {"ratio", "background"},
    "convert": {"format"},
    "compress": {"maxKb"},
    "watermark": {"text", "imagePath", "fontPath", "position", "opacity", "size",
                  "margin", "color", "scale"},
    "round": {"radius", "radiusPercent"},
    "collage": {"inputPaths", "mode", "grid", "gap", "background", "cellWidth", "cellHeight"},
    "photo-collage": {"inputPaths", "layout", "width", "height", "gap", "background"},
    "photo-text": {"text", "position", "fontPath", "size", "padding", "color", "background", "fit"},
    "thumbnail": {"size"},
}


def number(request, key, default=None, *, low=1, high=16384, integer=True):
    value = request.get(key, default)
    if value is None:
        if key in request:
            raise ValueError(f"Invalid image field: {key}")
        return None
    allowed = (int,) if integer else (int, float)
    if type(value) not in allowed or not math.isfinite(value) or not low <= value <= high:
        raise ValueError(f"Invalid image field: {key}")
    return value


def text(request, key, default=None, maximum=4096):
    value = request.get(key, default)
    if value is None and key in request:
        raise ValueError(f"Invalid image field: {key}")
    if value is not None and (not isinstance(value, str) or not 1 <= len(value) <= maximum):
        raise ValueError(f"Invalid image field: {key}")
    return value


def dimensions(width, height):
    if not (1 <= width <= 16384 and 1 <= height <= 16384):
        raise ValueError("Resulting image dimensions must be between 1 and 16384")


def prepare(root, request, resolve_path):
    import image_ops
    from PIL import Image

    operation = request["operation"]
    common = {"operation", "outputPath", "quality"}
    if operation in {'photo-collage', 'photo-text'}:
        common.remove('quality')
    if operation not in {"collage", "photo-collage"}:
        common.add("inputPath")
    if set(request) - common - OPERATIONS[operation]:
        raise ValueError("Unknown image editing field")
    args = {"quality": number(request, "quality", 85 if operation == "compress" else 90,
                              high=100)}
    if operation in {"collage", "photo-collage"}:
        values = request.get("inputPaths")
        if not isinstance(values, list) or not 1 <= len(values) <= 64:
            raise ValueError("Collage requires between 1 and 64 input images")
        args["inputs"] = [str(resolve_path(root, value, existing=True)) for value in values]
        source = args["inputs"][0]
    else:
        source = str(resolve_path(root, request["inputPath"], existing=True))
        args["input"] = source
    with Image.open(source) as image:
        width, height = image.size

    if operation == "crop":
        box = request.get("box")
        args.update(width=number(request, "width"), height=number(request, "height"), box=None)
        if box is not None:
            if (not isinstance(box, list) or len(box) != 4 or
                    any(type(value) is not int for value in box) or
                    not (0 <= box[0] < box[2] <= width and 0 <= box[1] < box[3] <= height)):
                raise ValueError("Crop box leaves the input image")
            args["box"] = ",".join(str(value) for value in box)
            dimensions(box[2] - box[0], box[3] - box[1])
        elif args["width"] is None or args["height"] is None:
            raise ValueError("Specify a crop box or both width and height")
    elif operation == "pad":
        ratio = text(request, "ratio", maximum=64)
        if ratio is None:
            raise ValueError("Specify the target ratio")
        try:
            target = image_ops._parse_ratio(ratio)
        except (ValueError, ZeroDivisionError) as error:
            raise ValueError("Use a positive target ratio") from error
        if not math.isfinite(target) or target <= 0:
            raise ValueError("Use a positive target ratio")
        result_width = width if width / height > target else round(height * target)
        result_height = round(width / target) if width / height > target else height
        dimensions(result_width, result_height)
        args.update(ratio=ratio, background=text(request, "background", "#ffffff", 128))
        image_ops._parse_color(args["background"])
    elif operation == "convert":
        args["format"] = request.get("format")
        if args["format"] not in {"png", "jpg", "jpeg", "webp"}:
            raise ValueError("Convert supports png, jpg, jpeg or webp")
        extension = Path(request["outputPath"]).suffix.lower().lstrip(".")
        normalized = lambda value: "jpg" if value == "jpeg" else value
        if normalized(extension) != normalized(args["format"]):
            raise ValueError("Output extension must match the requested conversion format")
    elif operation == "compress":
        if Path(request["outputPath"]).suffix.lower() not in {".jpg", ".jpeg", ".webp"}:
            raise ValueError("Compression requires a jpg or webp output")
        args["max_kb"] = number(request, "maxKb", high=1048576)
        if args["max_kb"] is not None and args["quality"] < 10:
            raise ValueError("Target size compression requires starting quality of at least 10")
    elif operation == "watermark":
        args.update(text=text(request, "text"), image=None, font=None,
                    position=request.get("position", "bottom-right"),
                    opacity=number(request, "opacity", 0.5, low=0, high=1, integer=False),
                    size=number(request, "size", 36), margin=number(request, "margin", 24, low=0),
                    color=text(request, "color", "#ffffff", 128),
                    scale=number(request, "scale", 1, low=0, high=100, integer=False))
        if args["scale"] == 0:
            raise ValueError("Watermark scale must be positive")
        if args["position"] not in {"top-left", "top-right", "bottom-left", "bottom-right", "center"}:
            raise ValueError("Invalid watermark position")
        if "imagePath" in request:
            args["image"] = str(resolve_path(root, request["imagePath"], existing=True))
            with Image.open(args["image"]) as watermark:
                dimensions(max(1, round(watermark.width * args["scale"])),
                           max(1, round(watermark.height * args["scale"])))
        if "fontPath" in request:
            args["font"] = str(resolve_path(root, request["fontPath"], existing=True))
        if not args["image"] and not args["text"]:
            raise ValueError("Specify text or a watermark image")
        image_ops._parse_color(args["color"])
    elif operation == "round":
        if Path(request["outputPath"]).suffix.lower() != ".png":
            raise ValueError("Rounded corners require a png output")
        args.update(radius=number(request, "radius", 40, low=0),
                    radius_percent=number(request, "radiusPercent", low=0, high=100, integer=False))
    elif operation == "collage":
        args.update(mode=request.get("mode"), grid=request.get("grid"),
                    gap=number(request, "gap", 8, low=0),
                    background=text(request, "background", "#ffffff", 128),
                    cell_width=number(request, "cellWidth"), cell_height=number(request, "cellHeight"))
        if args["mode"] is not None and args["mode"] not in {"horizontal", "vertical"}:
            raise ValueError("Invalid collage mode")
        if args["grid"] is not None:
            if not isinstance(args["grid"], str) or not re.fullmatch(r"[1-9]\d?x[1-9]\d?", args["grid"]):
                raise ValueError("Use a positive NxM collage grid")
            columns, rows = (int(part) for part in args["grid"].split("x"))
        elif args["mode"] in {"horizontal", "vertical"}:
            columns, rows = (len(args["inputs"]), 1) if args["mode"] == "horizontal" else (1, len(args["inputs"]))
        else:
            raise ValueError("Specify a collage mode or grid")
        if columns * rows < len(args["inputs"]):
            raise ValueError("Collage grid cannot hold all input images")
        dimensions(columns * (args["cell_width"] or width) + (columns + 1) * args["gap"],
                   rows * (args["cell_height"] or height) + (rows + 1) * args["gap"])
        image_ops._parse_color(args["background"])
    elif operation == 'photo-collage':
        layout = request.get('layout')
        if layout not in {'2v', '2h', '3', '4'}:
            raise ValueError('Choose an original photo layout: 2v, 2h, 3 or 4')
        count = 3 if layout == '3' else 4 if layout == '4' else 2
        if len(args['inputs']) != count:
            raise ValueError('Photo layout requires its exact input image count')
        args.update(layout=layout, width=number(request, 'width', 900),
                    height=number(request, 'height', 1200), gap=number(request, 'gap', 12, low=0),
                    background=text(request, 'background', '#FFFFFF', 7))
        dimensions(args['width'], args['height'])
        if not re.fullmatch(r'#[a-fA-F0-9]{6}', args['background']):
            raise ValueError('Photo background requires a six-digit hex color')
        w, h, gap = args['width'], args['height'], args['gap']
        top = int(h * 2 / 3) - gap // 2
        valid = {'2v': (h - gap) // 2 > 0, '2h': (w - gap) // 2 > 0,
                 '3': top > 0 and h - top - gap > 0 and (w - gap) // 2 > 0,
                 '4': (h - gap) // 2 > 0 and (w - gap) // 2 > 0}
        if not valid[layout]:
            raise ValueError('Photo gap leaves no image area')
        pixels = w * h
        if Image.MAX_IMAGE_PIXELS is not None and pixels > Image.MAX_IMAGE_PIXELS:
            raise ValueError('Photo composition exceeds the Pillow pixel budget')
        for source in args['inputs']:
            with Image.open(source) as image:
                pixels += image.width * image.height
        if Image.MAX_IMAGE_PIXELS is not None and pixels > Image.MAX_IMAGE_PIXELS:
            raise ValueError('Photo inputs and output exceed the Pillow pixel budget')
    elif operation == 'photo-text':
        args.update(text=text(request, 'text', maximum=4000), position=request.get('position', 'bottom'),
                    font=None, size=number(request, 'size', 72), padding=number(request, 'padding', 48, low=0),
                    color=request.get('color', '#FFFFFF'), background=request.get('background', '#000000AA'),
                    fit=request.get('fit', '3:4'))
        if not args['text'].strip():
            raise ValueError('Provide visible photo text')
        if args['position'] not in {'top', 'center', 'bottom'}:
            raise ValueError('Choose photo text top, center or bottom')
        for name in ['color', 'background']:
            value = args[name]
            if name == 'background' and value == '':
                continue
            if not isinstance(value, str) or not re.fullmatch(r'#?[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?', value):
                raise ValueError('Photo text colors require six or eight hex digits')
        if not isinstance(args['fit'], str) or len(args['fit']) > 64 or not re.fullmatch(r'(?:[1-9]\d*[:xX][1-9]\d*)?', args['fit']):
            raise ValueError('Use a positive integer photo ratio or empty fit')
        if 'fontPath' in request:
            args['font'] = str(resolve_path(root, request['fontPath'], existing=True))
    elif operation == "thumbnail":
        args["size"] = number(request, "size", 256)
    return SimpleNamespace(**args)

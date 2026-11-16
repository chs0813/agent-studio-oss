"""Fit original center strips and two face tiles without stretching actual pixels."""
from clipify_video_request import rectangle, FORMATS, RECTS


def fit(width, height, target_width, target_height):
    if width / height > target_width / target_height:
        width = int(height * target_width / target_height)
    else:
        height = int(width * target_height / target_width)
    width, height = width // 2 * 2, height // 2 * 2
    if width < 2 or height < 2:
        raise ValueError('Clipify crop is too small for the original yuv420p output')
    return width, height


def geometry(request, width, height):
    result = {'displayWidth': width, 'displayHeight': height}
    for key in RECTS & set(request):
        rect = rectangle(request[key])
        if rect['x'] + rect['width'] > width or rect['y'] + rect['height'] > height:
            raise ValueError('Clipify ROI is outside the actual displayed source frame')
        result[key] = rect
    if 'format' not in request:
        return result
    target_width, target_height = FORMATS[request['format']]
    result.update(outputWidth=target_width, outputHeight=target_height)
    if request['layout'] == 'split':
        for key in ['leftTile', 'rightTile']:
            original = result[key]
            w, h = fit(original['width'], original['height'], target_width, target_height // 2)
            result[key] = {'x': (original['x'] + (original['width'] - w) // 2) // 2 * 2,
                'y': (original['y'] + (original['height'] - h) // 2) // 2 * 2, 'width': w, 'height': h}
        return result
    w, h = fit(width, height, target_width, target_height)
    result.update(cropWidth=w, cropHeight=h, cropY=(height - h) // 4 * 2)
    if request['layout'] == 'center':
        result['cropX'] = (width - w) // 4 * 2
    else:
        for side in ['left', 'right']:
            face = result[side + 'Mouth']
            center = face['x'] + face['width'] / 2
            result[side + 'X'] = int(max(0, min(width - w, center - w / 2))) // 2 * 2
    return result

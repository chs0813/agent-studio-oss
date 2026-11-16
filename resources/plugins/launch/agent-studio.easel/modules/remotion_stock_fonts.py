"""Supply the original FX font slots without redistributing proprietary Windows fonts."""
from pathlib import Path
import shutil

from content_paths import digest
import media_fonts

SDK = Path(__file__).with_name('vendor') / 'skills/video-production/vendor/video-pipeline-sdk'
BRUSH_NAME = 'MaShanZheng-Regular.ttf'
BRUSH_SHA = '6d2546bb189c732a8ca29af9e22457b152387d158aa459e4ac2ce1e51788b7fb'
BRUSH_URL = ('https://raw.githubusercontent.com/google/fonts/'
             '406197b91ff39a93061c2c2eeaee67ddf2ae1f0d/ofl/mashanzheng/' + BRUSH_NAME)


def prepare(project, source, files, workspace):
    original_sha = digest(SDK / 'assets/fx/common.tsx')
    originals = [file for file in files if file.suffix in {'.tsx', '.ts', '.jsx', '.js'} and digest(file) == original_sha]
    if not originals:
        return [], {}
    fonts = project / 'public/fonts'
    fonts.mkdir(parents=True, exist_ok=True)
    compatibility, assets = [], {}
    if not (fonts / 'simhei.ttf').is_file():
        supplied = Path(media_fonts.provision_font(timeout_seconds=180))
        shutil.copyfile(supplied, fonts / supplied.name)
        shutil.copyfile(media_fonts.cache_directory() / 'LICENSE', fonts / 'NotoSansCJK-LICENSE.txt')
        assets['font:HeiLocal'] = {'path': str(supplied), 'sha256': digest(supplied)}
        for file in originals:
            staged = project / file.relative_to(source)
            staged.write_text(staged.read_text().replace("'fonts/simhei.ttf'", "'fonts/" + supplied.name + "'"))
            compatibility.append({'sourcePath': file.relative_to(workspace).as_posix(), 'inputSha256': original_sha,
                                  'stagedSha256': digest(staged), 'reason': 'Original SDK permits licensed replacements; missing proprietary SimHei uses Noto Sans CJK with updated registration'})
    if not (fonts / BRUSH_NAME).is_file():
        supplied = Path(media_fonts.provision_asset(Path.home() / '.cache/easel-fonts/ma-shan-zheng-406197b91ff3',
                        BRUSH_NAME, 5857936, BRUSH_SHA, BRUSH_URL,
                        Path(__file__).with_name('MaShanZheng-OFL.txt').read_text()))
        shutil.copyfile(supplied, fonts / BRUSH_NAME)
        shutil.copyfile(Path(__file__).with_name('MaShanZheng-OFL.txt'), fonts / 'MaShanZheng-OFL.txt')
        assets['font:MaShanLocal'] = {'path': str(supplied), 'sha256': digest(supplied)}
    return compatibility, assets

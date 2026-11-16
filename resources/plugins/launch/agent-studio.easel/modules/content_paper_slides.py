"""Original paper renderer/auditor in the existing registered, workspace-bound media owner."""
import asyncio
import os
from pathlib import Path
import shutil
import tempfile

from content_paths import digest, inside
from paper_slide_font import font_css, original_renderer


def public_file(paths, value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('Provide an existing workspace file')
    try:
        path = paths.workspace_file(value)
    except OSError as error:
        raise ValueError('Use an existing workspace file') from error
    if path == paths.workspace or path.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Paper assets cannot read private module metadata')
    if not path.is_file():
        raise ValueError('Use an existing workspace file')
    return path


def destination(paths, value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('Provide a workspace output path')
    path = inside(paths.workspace, paths.workspace/ value)
    if path == paths.workspace or path.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Paper exports cannot write private module metadata')
    if path.exists():
        raise ValueError('Paper export already exists; do not overwrite a prior result')
    return path


def artifact(paths, path):
    return {'path':path.relative_to(paths.workspace).as_posix(),
            'bytes':path.stat().st_size,'sha256':'sha256:'+digest(path)}


def execute(paths, request):
    fields={'validate':set(), 'render':{'outputDirectory','contactSheetPath'},
            'audit':{'slidesDirectory','reportPath','contactSheetPath'}}
    mode=request.get('mode')
    if not isinstance(mode,str) or mode not in fields:
        raise ValueError('Use validate, render or audit')
    allowed=fields[mode]|{'operation','mode','inputPath'}
    if set(request)-allowed:
        raise ValueError('Use the structured paper slide request; no host or credential overrides')
    source=public_file(paths,request.get('inputPath'))
    if source.suffix.lower()!='.json':
        raise ValueError('Use the actual slide-plan JSON')
    original=original_renderer()
    try:
        plan_path,plan=original._read_plan(str(source))
    except SystemExit as error:
        raise ValueError('Original slide-plan could not be read') from error
    if not isinstance(plan,dict):
        raise ValueError('Use a slide-plan object')
    problems=original.validate_plan(plan_path,plan,check_assets=False)
    if problems:
        raise ValueError('Original slide-plan validation failed: '+ '; '.join(problems))
    sources=[{'path':source.relative_to(paths.workspace).as_posix(),'sha256':digest(source)}]
    for slide in plan.get('slides',[]):
        figure=original._figure(slide)
        if figure and figure['path']:
            file=public_file(paths,str(original._resolve_asset(plan_path,figure['path'])))
            if file.suffix.lower() not in {'.png','.jpg','.jpeg','.webp','.svg'}:
                raise ValueError('Paper figures must be workspace image assets')
            sources.append({'path':file.relative_to(paths.workspace).as_posix(),'sha256':digest(file)})
    problems=original.validate_plan(plan_path,plan,check_assets=True)
    if problems:
        raise ValueError('Original slide-plan validation failed: '+ '; '.join(problems))
    result={'kind':'paper_slides','status':'passed','mode':mode,'slideCount':len(plan['slides']),
            'size':plan['size'],'sources':sources,'artifacts':[],'intermediates':[],
            'adapterHashes':{name:digest(Path(__file__).with_name(name)) for name in
                ['content_paper_slides.py','paper_slide_font.py','media_fonts.py']}}
    if mode=='validate':
        return result
    with tempfile.TemporaryDirectory(prefix='.easel-paper-render-',dir=paths.workspace) as temporary:
        stage=Path(temporary)/'slides'
        stage.mkdir()
        if mode=='audit':
            directory=destination_directory(paths,request.get('slidesDirectory'))
            if not directory.is_dir():
                raise ValueError('Use the public workspace slide directory')
            for file in sorted(directory.glob('slide_*.png')):
                image=public_file(paths,str(file))
                shutil.copyfile(image,stage/image.name)
            report=public_file(paths,str(directory/'render-report.json'))
            shutil.copyfile(report,stage/report.name)
        else:
            output=destination(paths,request.get('outputDirectory'))
            contact=destination(paths,request.get('contactSheetPath') or
                                str(output.parent/'slides-contact-sheet.jpg'))
            if contact==output or contact.is_relative_to(output):
                raise ValueError('Contact sheet must be outside the new slide directory')
            css=original._css
            original._css=lambda *args,**kwargs:font_css(css(*args,**kwargs))
            try:
                result['renderReport']=asyncio.run(original.render(plan_path,plan,stage,stage/'slides.html'))
            except SystemExit as error:
                raise ValueError('Original renderer rejected the layout; review diagnostics') from error
            except Exception as error:
                if "Executable doesn't exist" in str(error):
                    raise ValueError('Host Chromium is unavailable; set PLAYWRIGHT_BROWSERS_PATH to its existing installed cache') from error
                raise ValueError('Original paper render failed: '+str(error).splitlines()[0]) from error
        contact_stage=Path(temporary)/'contact-sheet.jpg'
        audit=original.audit(plan_path,plan,stage,contact_stage if mode=='render' or request.get('contactSheetPath') else None)
        if not audit['pass']:
            raise ValueError('Original slide audit failed: '+'; '.join(audit['problems']))
        result['auditReport']=audit
        if any(digest(paths.workspace_file(s['path']))!=s['sha256'] for s in sources):
            raise ValueError('Paper source changed during execution; do not publish the output')
        if mode=='render':
            output.parent.mkdir(parents=True,exist_ok=True)
            contact.parent.mkdir(parents=True,exist_ok=True)
            if contact.exists():
                raise ValueError('Paper export exists; preserve the original files')
            # Reserve the directory exclusively; rename cannot replace a pre-existing empty export.
            output.mkdir()
            try:
                os.rename(stage,output)
            except OSError:
                output.rmdir()
                raise
            try:
                os.link(contact_stage,contact)
            except OSError:
                shutil.rmtree(output)
                raise
            # HTML is renderer source (including the full font), not a native file snapshot deliverable.
            result['intermediates']=[artifact(paths,output/'slides.html')]
            result['artifacts']=[artifact(paths,file) for file in sorted(output.iterdir()) if file.is_file() and file.name!='slides.html']
            result['artifacts'].append(artifact(paths,contact))
        else:
            exports=[(destination(paths,request[field]),file) for field,file in
                     [('reportPath',stage/'slide-audit.json'),('contactSheetPath',contact_stage)]
                     if request.get(field)]
            if len({output for output,_ in exports})!=len(exports):
                raise ValueError('Audit report and contact sheet need distinct new paths')
            published=[]
            try:
                for output,file in exports:
                    output.parent.mkdir(parents=True,exist_ok=True)
                    os.link(file,output)
                    published.append(output)
                    result['artifacts'].append(artifact(paths,output))
            except OSError:
                for output in published:
                    output.unlink()
                raise
    return result


def destination_directory(paths, value):
    if not isinstance(value,str) or not value.strip():
        raise ValueError('Provide the existing public slide directory')
    try:
        directory=inside(paths.workspace,paths.workspace/value,existing=True)
    except OSError as error:
        raise ValueError('Provide the existing public slide directory') from error
    if directory==paths.workspace or directory.relative_to(paths.workspace).parts[0]=='.easel-studio':
        raise ValueError('Use the public workspace slide directory')
    return directory

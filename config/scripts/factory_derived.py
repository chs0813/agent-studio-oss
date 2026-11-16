"""Generators for Studio files derived from upstream Easel sources (used by factory-sync-upstream).

Each generator reads upstream files through `read(path) -> str` and returns the derived file
text, so the same code runs against any upstream commit without importing upstream modules.
"""
from __future__ import annotations

import ast
import hashlib
import json
import re
import tomllib


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def _literal(text: str, name: str):
    for node in ast.parse(text).body:
        targets = node.targets if isinstance(node, ast.Assign) else \
            [node.target] if isinstance(node, ast.AnnAssign) else []
        if any(isinstance(target, ast.Name) and target.id == name for target in targets):
            return ast.literal_eval(node.value)
    raise ValueError(f'Public account metadata missing: {name}')


def account_platforms(read) -> str:
    """Public login/account detection rules; never browser profiles or credentials."""
    scripts = 'skills/shared/scripts/'
    sources = ['web/app.py'] + [scripts + name for name in (
        'web_publisher.py', 'douyin_publish.py', 'weixin_mp_stats.py', 'bili_login.py')]
    texts = {path: read(path) for path in sources}
    runners = _literal(texts['web/app.py'], 'LOGIN_RUNNERS')
    web = _literal(texts[scripts + 'web_publisher.py'], 'PLATFORMS')
    douyin_text = texts[scripts + 'douyin_publish.py']
    douyin = _literal(douyin_text, 'SELECTORS')
    entries = []
    for platform, runner in runners.items():
        entry = {'platform': platform, 'name': runner['name'],
                 'owner': 'shared_xhs_auth' if platform == 'xiaohongshu' else 'studio_browser',
                 'loginUrl': '', 'allowedOrigins': [], 'loginSelectors': [], 'logoutSelectors': [],
                 'nameSelectors': [], 'avatarSelectors': []}
        if platform in web:
            cfg = web[platform]
            entry.update(loginUrl=cfg['login_url'],
                         allowedOrigins=list(dict.fromkeys([cfg['login_url'].split('/', 3)[2],
                                                            cfg['publish_url'].split('/', 3)[2]])),
                         loginSelectors=[cfg.get('login_check', '')],
                         logoutSelectors=[cfg.get('logged_out_selector', '')],
                         nameSelectors=[cfg.get('me_name_selector', '')],
                         avatarSelectors=[cfg.get('me_avatar_selector', '')])
        elif platform == 'douyin':
            entry.update(loginUrl=_literal(douyin_text, 'HOME_URL'),
                         allowedOrigins=['creator.douyin.com'],
                         loginSelectors=[douyin['hd_publish']], logoutSelectors=[douyin['qrcode']],
                         avatarSelectors=['img[src*="aweme-avatar"], img[src*="douyinpic.com/aweme"]'])
        elif platform == 'wechat-oa':
            entry.update(loginUrl='https://mp.weixin.qq.com/', allowedOrigins=['mp.weixin.qq.com'],
                         loginSelectors=['.weui-desktop-account__nickname, .account_nickname, #nickname'],
                         nameSelectors=['.weui-desktop-account__nickname, .account_nickname, #nickname, '
                                        '.weui-desktop-account__info'])
        elif platform == 'bilibili':
            entry.update(loginUrl='https://www.bilibili.com/',
                         allowedOrigins=['www.bilibili.com', 'member.bilibili.com',
                                         'passport.bilibili.com'])
        entries.append(entry)
    hashes = {path: _sha(text) for path, text in texts.items()}
    return json.dumps({'platforms': entries, 'sourceHashes': hashes},
                      ensure_ascii=False, indent=2) + '\n'


def _selected(text: str, functions=(), assignments=()) -> ast.Module:
    selected = []
    for node in ast.parse(text).body:
        if isinstance(node, ast.FunctionDef) and node.name in functions:
            selected.append(node)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) \
                and node.target.id in assignments:
            selected.append(node)
        elif isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id in assignments
                                                  for t in node.targets):
            selected.append(node)
    return ast.Module(body=selected, type_ignores=[])


def _field(env, label, required=False, secret=False):
    return {'env': env, 'label': label, 'required': required, 'secret': secret,
            'aliases': [], 'choices': []}


WECHAT_CONFIG = 'skills/builtin/skill-wechat-publisher/scripts/config.py'


def service_catalogue(read) -> str:
    """Public media-provider and WeChat field metadata; never runtime environment values."""
    registry, app = read('skills/shared/scripts/model_registry.py'), read('web/app.py')
    namespace = {'__builtins__': {'set': set}, 're': re}
    exec(compile(_selected(registry, ('_key', 'model_group'), ('MODEL_GROUPS',)),
                 'model_registry.py', 'exec'), namespace)
    exec(compile(_selected(app, ('_k', '_model_spec', '_short_drama_spec'),
                           ('SKILL_API_REQUIREMENTS', '_PLACEHOLDER_RE', '_ENV_VALUE_OK')),
                 'web/app.py', 'exec'), namespace)
    result = {'groups': [{'skill': skill, **spec}
                         for skill, spec in namespace['SKILL_API_REQUIREMENTS'].items()],
              'placeholderPattern': namespace['_PLACEHOLDER_RE'].pattern,
              'placeholderIgnoreCase': bool(namespace['_PLACEHOLDER_RE'].flags & re.I),
              'valuePattern': namespace['_ENV_VALUE_OK'].pattern,
              'sourceHashes': {'web/app.py': _sha(app), 'model_registry.py': _sha(registry)}}
    # The original account form stores these four fields outside SKILL_API_REQUIREMENTS.
    result['groups'].append({
        'skill': 'skill-wechat-publisher', 'label': '公众号 · WeChat Official Account',
        'providers': [{'id': 'wechat-api', 'name': '公众号 API 凭证 · WeChat API credentials',
                       'keys': [_field('WECHAT_APP_ID', 'AppID', True),
                                _field('WECHAT_APP_SECRET', 'AppSecret', True, True)]}],
        'settings': [_field('WECHAT_ACCOUNT_NAME', '账号名称 · Account name'),
                     _field('WECHAT_AUTHOR', '作者 · Author')]})
    result['sourceHashes'][WECHAT_CONFIG] = _sha(read(WECHAT_CONFIG))
    return json.dumps(result, ensure_ascii=False, indent=2) + '\n'


def service_predicates(read) -> str:
    """Original pure configuration-status predicates over the catalogue above."""
    text = read('web/app.py')
    predicates = [ast.get_source_segment(text, node) for node in ast.parse(text).body
                  if isinstance(node, ast.FunctionDef)
                  and node.name in {'_is_set', '_key_configured', '_skill_api_configured'}]
    if len(predicates) != 3 or any(part is None for part in predicates):
        raise ValueError('Original configuration predicates missing')
    return ('"""Original pure status predicates; configuration is supplied by the owner."""\n'
            'import json\nimport re\nfrom pathlib import Path\n\n'
            '_catalogue = json.loads(Path(__file__).with_name("service-catalogue.json")'
            '.read_text(encoding="utf-8"))\n'
            'SKILL_API_REQUIREMENTS = {group["skill"]: group for group in _catalogue["groups"]}\n'
            '_PLACEHOLDER_RE = re.compile(_catalogue["placeholderPattern"], '
            're.I if _catalogue["placeholderIgnoreCase"] else 0)\n'
            'def _read_env():\n    raise ValueError("Supply configuration from the execution owner")\n\n'
            + '\n\n'.join(predicates) + '\n')


# Easel's own web server and gateway bridge; Studio replaces them with its own owners.
WEB_ONLY = {'fastapi', 'uvicorn', 'sse-starlette', 'httpx', 'pydantic', 'python-multipart',
            'websocket-client', 'cryptography'}
# Imported by bundled skills but left optional upstream; Studio installs them for every Agent.
STUDIO_EXTRAS = ['onnxruntime>=1.17,<2', 'PyMuPDF>=1.24,<2', 'pdfplumber>=0.11,<1', 'openpyxl>=3.1,<4',
                 'PyYAML>=6,<7', 'zhconv>=1.4,<2']


def factory_requirements(read) -> str:
    """Python packages for the managed factory environment, from upstream pyproject."""
    dependencies = tomllib.loads(read('pyproject.toml'))['project']['dependencies']
    kept = [spec for spec in dependencies
            if re.split(r'[<>=!~ \[;]', spec, maxsplit=1)[0].lower() not in WEB_ONLY]
    return ('# Generated by factory-sync-upstream from upstream pyproject.toml; do not edit.\n'
            + ''.join(f'{spec}\n' for spec in sorted(kept + STUDIO_EXTRAS, key=str.lower)))


GENERATORS = {'account-platforms.json': account_platforms,
              'service-catalogue.json': service_catalogue,
              'service_predicates.py': service_predicates,
              'requirements.txt': factory_requirements}

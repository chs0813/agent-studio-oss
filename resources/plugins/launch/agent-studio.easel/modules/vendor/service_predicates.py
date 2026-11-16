"""Original pure status predicates; configuration is supplied by the owner."""
import json
import re
from pathlib import Path

_catalogue = json.loads(Path(__file__).with_name("service-catalogue.json").read_text(encoding="utf-8"))
SKILL_API_REQUIREMENTS = {group["skill"]: group for group in _catalogue["groups"]}
_PLACEHOLDER_RE = re.compile(_catalogue["placeholderPattern"], re.I if _catalogue["placeholderIgnoreCase"] else 0)
def _read_env():
    raise ValueError("Supply configuration from the execution owner")

def _is_set(val: str | None) -> bool:
    """非空且非占位符才算真正配置了。"""
    if not val or not val.strip():
        return False
    return not _PLACEHOLDER_RE.search(val.strip())

def _key_configured(key: dict, env: dict[str, str]) -> bool:
    '某个 key（含别名）是否已配置。'
    if _is_set(env.get(key['env'])):
        return True
    return any(_is_set(env.get(a)) for a in key.get('aliases', []))

def _skill_api_configured(skill: str, env: dict[str, str] | None = None) -> bool:
    'SKILL 是否已具备可用配置：任一 provider 的全部 required key 齐全。'
    spec = SKILL_API_REQUIREMENTS.get(skill)
    if not spec:
        return True
    env = _read_env() if env is None else env
    for prov in spec['providers']:
        if all(_key_configured(k, env) for k in prov['keys'] if k['required']):
            return True
    return False

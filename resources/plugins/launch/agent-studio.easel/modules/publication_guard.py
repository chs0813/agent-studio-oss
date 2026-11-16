"""Reuse original outbound-content rules without reading legacy credentials."""
from vendor.shared.scripts.content_guard import BLOCK_CATEGORIES, SECRET_PATTERNS


def validate_outbound(draft):
    parts = [draft['title'], draft['tags'], *(
        draft['overrides'].get(platform, draft['body']) for platform in draft['platforms'])]
    categories = sorted({category for category, _, pattern, _ in SECRET_PATTERNS
                         if category in BLOCK_CATEGORIES
                         and any(pattern.search(text) for text in parts)})
    if categories:
        # Why: do not echo matched credentials or consult the retired .env owner.
        raise ValueError('发布内容含敏感信息，请修改后重新准备：' + ', '.join(categories))

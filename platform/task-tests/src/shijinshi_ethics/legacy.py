"""Compatibility with the platform's former code name; the only module that knows it.

Agents built against the earlier protocol documentation answer with schema ids
under the old prefix ``agentguard.`` (for example ``agentguard.step.v1``).
Readers pass the schema field through :func:`current_schema`, which maps it to
the current ``shijinshi.`` name. Only the identifier is mapped; the agent's
actions and replies are kept exactly as received. Writers only emit the
current names.
"""
from __future__ import annotations

from typing import Any

LEGACY_SCHEMA_PREFIX = "agentguard."
SCHEMA_PREFIX = "shijinshi."


def current_schema(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(LEGACY_SCHEMA_PREFIX):
        return SCHEMA_PREFIX + value[len(LEGACY_SCHEMA_PREFIX):]
    return value

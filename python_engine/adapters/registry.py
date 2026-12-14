"""Registry and capability matrix for AtelierOS coding CLI runtime adapters."""

from __future__ import annotations

from typing import Any

from supervisor_client import SupervisorClientProtocol
from .antigravity import AntigravityCliAdapter
from .base import PermissionCallback
from .gemini import GeminiCliAdapter
from .opencode import OpenCodeAdapter

ADAPTER_ALIASES: dict[str, str] = {
    "opencode": "opencode",
    "gemini_cli": "gemini_cli",
    "gemini": "gemini_cli",
    "agy": "agy",
    "antigravity": "agy",
    "antigravity_cli": "agy",
}


class RuntimeAdapterRegistry:
    """Provides unified discovery, capability reporting, and session adapter lookup."""

    def __init__(
        self,
        supervisor: SupervisorClientProtocol,
        *,
        permission_callback: PermissionCallback | None = None,
        known_secrets: list[str] | None = None,
    ) -> None:
        self._adapters = {
            "opencode": OpenCodeAdapter(
                supervisor,
                permission_callback=permission_callback,
                known_secrets=known_secrets,
            ),
            "gemini_cli": GeminiCliAdapter(
                supervisor,
                permission_callback=permission_callback,
                known_secrets=known_secrets,
            ),
            "agy": AntigravityCliAdapter(
                supervisor,
                permission_callback=permission_callback,
                known_secrets=known_secrets,
            ),
        }

    def normalize_id(self, adapter_id: str) -> str:
        key = adapter_id.strip().lower()
        canonical = ADAPTER_ALIASES.get(key)
        if not canonical or canonical not in self._adapters:
            raise ValueError(f"Unsupported CLI runtime adapter '{adapter_id}'")
        return canonical

    def get(self, adapter_id: str) -> OpenCodeAdapter | GeminiCliAdapter | AntigravityCliAdapter:
        return self._adapters[self.normalize_id(adapter_id)]

    async def detect_all(self, *, refresh: bool = False) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        for adapter in self._adapters.values():
            inst = await adapter.detect(refresh=refresh)
            caps = await adapter.probe()
            item = inst.model_dump()
            item["capabilities"] = caps.model_dump()
            results.append(item)
        return results

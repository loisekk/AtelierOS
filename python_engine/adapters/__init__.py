"""Coding CLI runtime adapters for AtelierOS."""

from .antigravity import AntigravityCliAdapter
from .base import (
    PermissionCallback,
    RuntimeAdapter,
    RuntimeCapabilities,
    RuntimeEvent,
    RuntimeInstallation,
    StartSessionConfig,
    make_runtime_event,
)
from .cli_stream import StreamingCliAdapter
from .gemini import GeminiCliAdapter
from .opencode import OpenCodeAdapter
from .registry import RuntimeAdapterRegistry

__all__ = [
    "AntigravityCliAdapter",
    "GeminiCliAdapter",
    "OpenCodeAdapter",
    "PermissionCallback",
    "RuntimeAdapter",
    "RuntimeAdapterRegistry",
    "RuntimeCapabilities",
    "RuntimeEvent",
    "RuntimeInstallation",
    "StartSessionConfig",
    "StreamingCliAdapter",
    "make_runtime_event",
]

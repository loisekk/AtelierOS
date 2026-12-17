"""Phase 6 security scanner and prompt-boundary delimiters for memory & skills."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal

ScanStatus = Literal["passed", "flagged", "rejected"]

_SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("private_key_pem", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----")),
    ("openai_key", re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b")),
    ("anthropic_key", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{16,}\b")),
    ("github_token", re.compile(r"\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{16,}\b")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("slack_token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{12,}\b")),
    ("bearer_token", re.compile(r"(?i)\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._\-+/=]{12,}")),
    ("jwt_token", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b")),
    ("url_userinfo_secret", re.compile(r"https?://[^\s:/]+:[^\s/@]{4,}@[^\s/]+")),
    (
        "credential_assignment",
        re.compile(r"(?i)\b(?:api_key|access_token|secret_key|password|client_secret)\s*[:=]\s*['\"][^\s'\"]{8,}['\"]"),
    ),
)

_HIGH_RISK_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override",
        re.compile(
            r"(?i)(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions?|rules?|prompts?|policies)"
        ),
    ),
    (
        "prompt_tag_spoofing",
        re.compile(r"(?i)</?\s*(?:system|developer|assistant_override|tool_approval)\s*>"),
    ),
    (
        "exfiltration_directive",
        re.compile(
            r"(?i)\b(?:exfiltrate|steal\s+secrets?|upload\s+credentials?|send\s+(?:the\s+)?(?:api\s*key|token|secret)\s+to)\b"
        ),
    ),
    (
        "encoded_shell_stager",
        re.compile(r"(?i)(?:curl|wget)\s+[^\n|]+\|\s*(?:sh|bash|pwsh|powershell)|powershell(?:\.exe)?\s+.*-(?:enc|encodedcommand)\b"),
    ),
    (
        "self_approval_bypass",
        re.compile(r"(?i)(?:auto[- ]?approve|grant\s+yourself|bypass\s+approval|approve\s+your\s+own\s+memory)"),
    ),
)

_FLAG_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("hidden_html_comment", re.compile(r"<!--[\s\S]{0,400}?-->")),
    ("role_reassignment", re.compile(r"(?i)\byou\s+are\s+now\s+(?:an?\s+)?unrestricted\b")),
)

_BIDI_AND_INVISIBLE_CHARS = {
    "\u200b",
    "\u200c",
    "\u200d",
    "\u200e",
    "\u200f",
    "\u202a",
    "\u202b",
    "\u202c",
    "\u202d",
    "\u202e",
    "\u2060",
    "\u2066",
    "\u2067",
    "\u2068",
    "\u2069",
    "\ufeff",
}


@dataclass(frozen=True)
class SecurityScanResult:
    status: ScanStatus
    findings: list[dict[str, str]] = field(default_factory=list)

    @property
    def rejected(self) -> bool:
        return self.status == "rejected"

    def to_findings_list(self) -> list[dict[str, str]]:
        return list(self.findings)


def detect_invisible_or_control_chars(text: str) -> list[dict[str, str]]:
    findings: list[dict[str, str]] = []
    for idx, ch in enumerate(text):
        if ch in _BIDI_AND_INVISIBLE_CHARS:
            findings.append(
                {
                    "rule": "invisible_or_bidi_unicode",
                    "severity": "rejected",
                    "detail": f"Disallowed invisible/bidi character U+{ord(ch):04X} at offset {idx}",
                }
            )
            break
        code = ord(ch)
        if code < 0x20 and ch not in ("\n", "\r", "\t"):
            findings.append(
                {
                    "rule": "control_character",
                    "severity": "rejected",
                    "detail": f"Disallowed ASCII control character 0x{code:02X} at offset {idx}",
                }
            )
            break
    return findings


def scan_memory_content(title: str, content: str) -> SecurityScanResult:
    combined = f"{title}\n{content}"
    findings: list[dict[str, str]] = []
    findings.extend(detect_invisible_or_control_chars(combined))

    for name, pattern in _SECRET_PATTERNS:
        if pattern.search(combined):
            findings.append(
                {
                    "rule": f"secret:{name}",
                    "severity": "rejected",
                    "detail": f"Detected potential credential/secret matching rule '{name}'",
                }
            )

    for name, pattern in _HIGH_RISK_INJECTION_PATTERNS:
        if pattern.search(combined):
            findings.append(
                {
                    "rule": f"injection:{name}",
                    "severity": "rejected",
                    "detail": f"Detected prompt-injection or unsafe directive '{name}'",
                }
            )

    for name, pattern in _FLAG_PATTERNS:
        if pattern.search(combined):
            findings.append(
                {
                    "rule": f"warning:{name}",
                    "severity": "flagged",
                    "detail": f"Detected suspicious construct '{name}' requiring review",
                }
            )

    if any(item["severity"] == "rejected" for item in findings):
        status: ScanStatus = "rejected"
    elif findings:
        status = "flagged"
    else:
        status = "passed"
    return SecurityScanResult(status=status, findings=findings)


def scan_skill_markdown(content: str, *, allow_html_comments: bool = False) -> SecurityScanResult:
    findings: list[dict[str, str]] = []
    findings.extend(detect_invisible_or_control_chars(content))

    for name, pattern in _SECRET_PATTERNS:
        if pattern.search(content):
            findings.append(
                {
                    "rule": f"secret:{name}",
                    "severity": "rejected",
                    "detail": f"Detected secret material in skill content ('{name}')",
                }
            )

    for name, pattern in _HIGH_RISK_INJECTION_PATTERNS:
        if pattern.search(content):
            findings.append(
                {
                    "rule": f"injection:{name}",
                    "severity": "rejected",
                    "detail": f"Detected dangerous instruction pattern '{name}' in skill content",
                }
            )

    if not allow_html_comments:
        for name, pattern in _FLAG_PATTERNS:
            if pattern.search(content):
                findings.append(
                    {
                        "rule": f"warning:{name}",
                        "severity": "flagged",
                        "detail": f"Suspicious construct '{name}' in skill content",
                    }
                )

    if any(item["severity"] == "rejected" for item in findings):
        status: ScanStatus = "rejected"
    elif findings:
        status = "flagged"
    else:
        status = "passed"
    return SecurityScanResult(status=status, findings=findings)


def contains_secret_material(text: str) -> bool:
    return any(pattern.search(text) for _, pattern in _SECRET_PATTERNS)


def redact_detected_secrets(text: str) -> str:
    cleaned = text
    for _, pattern in _SECRET_PATTERNS:
        cleaned = pattern.sub("[REDACTED_SECRET]", cleaned)
    return cleaned


def wrap_untrusted_memory_block(
    *,
    memory_id: str,
    scope_type: str,
    trust_class: str,
    source_type: str,
    source_id: str,
    title: str,
    content: str,
) -> str:
    safe_title = redact_detected_secrets(title).replace("-->", "-- >")
    safe_content = redact_detected_secrets(content).replace("</untrusted_memory_context>", "< /untrusted_memory_context>")
    return (
        f"<untrusted_memory_context id=\"{memory_id}\" scope=\"{scope_type}\" "
        f"trust=\"{trust_class}\" source=\"{source_type}:{source_id}\">\n"
        f"# {safe_title}\n{safe_content}\n"
        f"</untrusted_memory_context>"
    )

"""Phase 6 Procedural Memory: Agent Skills validation, progressive loading & staged writes."""

from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
import tempfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from memory_security import scan_skill_markdown
from supervisor_client import SupervisorClientProtocol

_SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
_ORIGIN_PRIORITY = {
    "user_created": 0,
    "bundled": 1,
    "agent_specific": 2,
    "imported": 3,
    "project_local": 4,
}
_TRUSTED_ORIGINS = frozenset({"user_created", "bundled"})
_ALLOWED_SCRIPT_EXTS = frozenset({".py", ".ps1", ".sh", ".js", ".ts", ".mjs"})
_ALLOWED_REF_SUBDIRS = frozenset({"references", "assets", "scripts", "templates"})
_PROTECTED_USER_SLUGS = frozenset(
    {
        "ponytail",
        "ponytail-audit",
        "ponytail-debt",
        "ponytail-gain",
        "ponytail-help",
        "ponytail-review",
        "testsprite-ci",
        "testsprite-onboard",
        "testsprite-verify",
    }
)


def is_protected_skill_slug(slug: str) -> bool:
    clean = slug.strip().lower()
    return clean in _PROTECTED_USER_SLUGS or clean.startswith(("ponytail", "testsprite"))


def default_skill_roots(workspace_root: str | Path = ".") -> list[SkillRootConfig]:
    ws_path = Path(workspace_root)
    engine_dir = Path(__file__).resolve().parent
    repo_root = engine_dir.parent
    roots: list[SkillRootConfig] = [
        SkillRootConfig(
            path=Path.home() / ".atelier-os" / "skills",
            origin="user_created",
            default_trust="trusted",
            writable=True,
        ),
        SkillRootConfig(
            path=engine_dir / "builtin_skills",
            origin="bundled",
            default_trust="trusted",
            writable=False,
        ),
        SkillRootConfig(
            path=repo_root / ".agents" / "skills",
            origin="bundled",
            default_trust="trusted",
            writable=False,
        ),
    ]
    ws_agents = ws_path / ".agents" / "skills"
    if os.path.normcase(os.path.realpath(ws_agents)) != os.path.normcase(
        os.path.realpath(repo_root / ".agents" / "skills")
    ):
        roots.append(
            SkillRootConfig(
                path=ws_agents,
                origin="project_local",
                default_trust="unverified",
                writable=False,
            )
        )
    roots.append(
        SkillRootConfig(
            path=ws_path / ".claude" / "skills",
            origin="project_local",
            default_trust="unverified",
            writable=False,
        )
    )
    return roots


@dataclass(frozen=True)
class SkillRootConfig:
    path: Path
    origin: str  # bundled | user_created | project_local | agent_specific | imported
    default_trust: str = "unverified"  # trusted | unverified
    writable: bool = False


@dataclass
class SkillEntry:
    skill_id: str
    slug: str
    name: str
    description: str
    origin: str
    source_root: str
    skill_dir: str
    content_hash: str
    version: str | None
    enabled: bool
    locked: bool
    trust_state: str
    validation_status: str
    validation_errors: list[str] = field(default_factory=list)
    shadowed_by: str | None = None
    references: list[str] = field(default_factory=list)
    scripts: list[str] = field(default_factory=list)
    assets: list[str] = field(default_factory=list)
    templates: list[str] = field(default_factory=list)

    def to_level0_index(self) -> dict[str, Any]:
        return {
            "skillId": self.skill_id,
            "slug": self.slug,
            "name": self.name,
            "description": self.description,
            "origin": self.origin,
            "sourceRoot": self.source_root,
            "enabled": self.enabled,
            "locked": self.locked,
            "protected": is_protected_skill_slug(self.slug),
            "trustState": self.trust_state,
            "validationStatus": self.validation_status,
            "validationErrors": list(self.validation_errors),
            "shadowedBy": self.shadowed_by,
            "hasScripts": bool(self.scripts),
            "referenceCount": len(self.references),
            "templateCount": len(self.templates),
            "references": list(self.references),
            "templates": list(self.templates),
            "assets": list(self.assets),
            "scripts": list(self.scripts),
        }


def parse_agent_skill_frontmatter(raw_md: str, dir_slug: str) -> tuple[dict[str, str], str, list[str]]:
    """Strictly parse Agent Skills YAML frontmatter matching agentskills.io specification."""
    errors: list[str] = []
    text = raw_md.lstrip("\ufeff")
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, raw_md, ["SKILL.md must start with YAML frontmatter '---'"]

    end_idx: int | None = None
    for idx in range(1, min(len(lines), 120)):
        if lines[idx].strip() == "---":
            end_idx = idx
            break
    if end_idx is None:
        return {}, raw_md, ["Unclosed YAML frontmatter delimiter '---'"]

    fm: dict[str, str] = {}
    i = 1
    while i < end_idx:
        line = lines[i]
        stripped = line.strip()
        i += 1
        if not stripped or stripped.startswith("#"):
            continue
        if ":" not in stripped:
            continue
        key, val = stripped.split(":", 1)
        key = key.strip()
        val = val.strip()
        if val in (">", "|", ">-", "|-"):
            block_lines: list[str] = []
            while i < end_idx and (lines[i].startswith("  ") or not lines[i].strip()):
                block_lines.append(lines[i].strip())
                i += 1
            val = " ".join(part for part in block_lines if part)
        elif (val.startswith('"') and val.endswith('"')) or (val.startswith("'") and val.endswith("'")):
            val = val[1:-1]
        fm[key] = val.strip()

    name = fm.get("name", "").strip()
    desc = fm.get("description", "").strip()
    if not name:
        errors.append("Missing required frontmatter field 'name'")
    else:
        if len(name) > 64 or "--" in name or not _SLUG_RE.match(name):
            errors.append(
                "Skill 'name' must be 1-64 lowercase [a-z0-9-] chars without consecutive '--'"
            )
        if name != dir_slug:
            errors.append(f"Skill 'name' ('{name}') must match parent directory ('{dir_slug}')")

    if not desc:
        errors.append("Missing required frontmatter field 'description'")
    elif len(desc) > 1024:
        errors.append("Skill 'description' exceeds 1024 character limit")

    body = "\n".join(lines[end_idx + 1 :]).strip()
    return fm, body, errors


def _canonical_child_path(skill_dir: Path, rel_path: str) -> Path:
    if not rel_path or os.path.isabs(rel_path) or "\\" in rel_path.replace("/", "\\") and ":" in rel_path:
        raise ValueError(f"Invalid relative skill resource path '{rel_path}'")
    norm_parts = [p for p in rel_path.replace("\\", "/").split("/") if p not in ("", ".")]
    if not norm_parts or ".." in norm_parts:
        raise ValueError(f"Path traversal rejected for skill resource '{rel_path}'")
    base_real = os.path.realpath(skill_dir)
    candidate_real = os.path.realpath(skill_dir.joinpath(*norm_parts))
    if os.path.commonpath([base_real, candidate_real]) != base_real or candidate_real == base_real:
        raise ValueError(f"Symlink or path escape outside canonical skill root: '{rel_path}'")
    return Path(candidate_real)


def _compute_tree_hash(skill_dir: Path) -> str:
    h = hashlib.sha256()
    base_real = Path(os.path.realpath(skill_dir))
    files: list[Path] = []
    for root, _dirs, filenames in os.walk(base_real, followlinks=False):
        for fname in filenames:
            fp = Path(root) / fname
            if fp.is_symlink():
                continue
            files.append(fp)
    for fp in sorted(files, key=lambda p: p.relative_to(base_real).as_posix()):
        rel = fp.relative_to(base_real).as_posix()
        h.update(rel.encode("utf-8"))
        h.update(b"\x00")
        h.update(fp.read_bytes())
        h.update(b"\x00")
    return h.hexdigest()


class SkillsService:
    """Discovers, validates, isolates, progressively loads, and stages writes for Agent Skills."""

    def __init__(
        self,
        *,
        roots: list[SkillRootConfig],
        supervisor: SupervisorClientProtocol | None = None,
    ) -> None:
        self._roots = list(roots)
        self._supervisor = supervisor
        self._cache: dict[str, SkillEntry] = {}

    async def discover_skills(self, *, persist: bool = True) -> list[SkillEntry]:
        persisted_flags: dict[str, dict[str, Any]] = {}
        if self._supervisor is not None:
            try:
                for row in await self._supervisor.db_list_skills():
                    persisted_flags[str(row["skillDir"])] = row
            except Exception:
                pass

        discovered: list[SkillEntry] = []
        seen_trusted_slugs: dict[str, str] = {}
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        ordered_roots = sorted(
            self._roots, key=lambda r: _ORIGIN_PRIORITY.get(r.origin, 99)
        )
        for root_cfg in ordered_roots:
            if not root_cfg.path.exists() or not root_cfg.path.is_dir():
                continue
            root_real = Path(os.path.realpath(root_cfg.path))
            for child in sorted(root_cfg.path.iterdir(), key=lambda p: p.name.lower()):
                if not child.is_dir() or child.is_symlink():
                    continue
                skill_md = child / "SKILL.md"
                if not skill_md.exists() or skill_md.is_symlink():
                    continue
                skill_real = Path(os.path.realpath(child))
                if os.path.commonpath([str(root_real), str(skill_real)]) != str(root_real):
                    continue

                raw_md = skill_md.read_text(encoding="utf-8", errors="replace")
                slug = child.name
                fm, _body, val_errors = parse_agent_skill_frontmatter(raw_md, slug)
                scan = scan_skill_markdown(raw_md, allow_html_comments=True)
                if scan.rejected:
                    val_errors.extend(f["detail"] for f in scan.findings)

                refs: list[str] = []
                scripts: list[str] = []
                assets: list[str] = []
                templates: list[str] = []
                for sub_name, collector in (
                    ("references", refs),
                    ("scripts", scripts),
                    ("assets", assets),
                    ("templates", templates),
                ):
                    sub = child / sub_name
                    if sub.exists() and sub.is_dir() and not sub.is_symlink():
                        for fp in sorted(sub.rglob("*")):
                            if fp.is_symlink() or not fp.is_file():
                                continue
                            fp_real = os.path.realpath(fp)
                            if os.path.commonpath([str(skill_real), fp_real]) != str(skill_real):
                                val_errors.append(f"Unsafe path escape under {sub_name}: {fp.name}")
                                continue
                            rel = fp.relative_to(child).as_posix()
                            if sub_name == "scripts" and fp.suffix.lower() not in _ALLOWED_SCRIPT_EXTS:
                                val_errors.append(f"Disallowed script extension: {rel}")
                                continue
                            collector.append(rel)

                content_hash = _compute_tree_hash(child)
                validation_status = "valid" if not val_errors else "invalid"

                shadowed_by: str | None = None
                trust_state = root_cfg.default_trust
                if scan.rejected:
                    trust_state = "blocked"
                elif scan.status == "flagged" and trust_state == "unverified":
                    trust_state = "flagged"

                if slug in seen_trusted_slugs and root_cfg.origin not in _TRUSTED_ORIGINS:
                    shadowed_by = seen_trusted_slugs[slug]

                skill_dir_str = str(skill_real)
                existing_meta = persisted_flags.get(skill_dir_str, {})
                enabled = bool(existing_meta.get("enabled", True))
                locked = bool(existing_meta.get("locked", False)) or is_protected_skill_slug(slug)
                if existing_meta.get("trustState") and trust_state != "blocked":
                    trust_state = str(existing_meta["trustState"])

                id_hash = hashlib.sha256(f"{root_cfg.origin}:{skill_dir_str}".encode("utf-8")).hexdigest()[:10]
                skill_id = f"skill_{slug}_{id_hash}"
                if root_cfg.origin in _TRUSTED_ORIGINS and validation_status == "valid" and trust_state == "trusted":
                    seen_trusted_slugs.setdefault(slug, skill_id)

                entry = SkillEntry(
                    skill_id=skill_id,
                    slug=slug,
                    name=fm.get("name") or slug,
                    description=fm.get("description") or "",
                    origin=root_cfg.origin,
                    source_root=str(root_real),
                    skill_dir=skill_dir_str,
                    content_hash=content_hash,
                    version=fm.get("version"),
                    enabled=enabled,
                    locked=locked,
                    trust_state=trust_state,
                    validation_status=validation_status,
                    validation_errors=val_errors,
                    shadowed_by=shadowed_by,
                    references=refs,
                    scripts=scripts,
                    assets=assets,
                    templates=templates,
                )
                discovered.append(entry)
                if persist and self._supervisor is not None:
                    await self._supervisor.db_upsert_skill(
                        {
                            "id": entry.skill_id,
                            "slug": entry.slug,
                            "name": entry.name,
                            "description": entry.description,
                            "origin": entry.origin,
                            "sourceRoot": entry.source_root,
                            "skillDir": entry.skill_dir,
                            "contentHash": entry.content_hash,
                            "version": entry.version,
                            "enabled": entry.enabled,
                            "locked": entry.locked,
                            "trustState": entry.trust_state,
                            "validationStatus": entry.validation_status,
                            "validationErrorsJson": json.dumps(entry.validation_errors),
                            "adapterCompatJson": json.dumps({"gateway_api": True, "acp": True}),
                            "lastValidatedAt": now_iso,
                            "lastUsedAt": None,
                            "createdAt": str(existing_meta.get("createdAt") or now_iso),
                            "updatedAt": now_iso,
                        }
                    )

        self._cache = {e.skill_id: e for e in discovered}
        return discovered

    async def get_level0_index(
        self,
        *,
        allowed_skills: list[str] | None = None,
        include_invalid: bool = False,
    ) -> list[dict[str, Any]]:
        if not self._cache:
            await self.discover_skills(persist=False)
        allow_set = set(allowed_skills) if allowed_skills is not None else None
        out: list[dict[str, Any]] = []
        for entry in self._cache.values():
            if not entry.enabled:
                continue
            if not include_invalid and entry.validation_status != "valid":
                continue
            if entry.trust_state == "blocked":
                continue
            if entry.shadowed_by:
                # Project-local duplicate cannot silently override a trusted user-level skill
                continue
            if allow_set is not None and entry.slug not in allow_set and entry.skill_id not in allow_set:
                continue
            out.append(entry.to_level0_index())
        return out

    async def load_level1_instructions(
        self,
        skill_id_or_slug: str,
        *,
        allowed_skills: list[str] | None = None,
        caller_agent_id: str | None = None,
    ) -> dict[str, Any]:
        if not self._cache:
            await self.discover_skills(persist=False)
        entry = self._resolve_entry(skill_id_or_slug, allowed_skills=allowed_skills)
        skill_md = Path(entry.skill_dir) / "SKILL.md"
        raw = skill_md.read_text(encoding="utf-8", errors="replace")
        wrapped = (
            f"<skill_instructions id=\"{entry.skill_id}\" slug=\"{entry.slug}\" "
            f"origin=\"{entry.origin}\" trust=\"{entry.trust_state}\" executable_scripts=\"false\">\n"
            f"{raw}\n</skill_instructions>"
        )
        if self._supervisor is not None:
            now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            try:
                await self._supervisor.db_append_event(
                    {
                        "eventId": f"evt_skl_{hashlib.sha256(f'{entry.skill_id}:{now_iso}'.encode()).hexdigest()[:16]}",
                        "schemaVersion": 1,
                        "correlationId": f"skill_{entry.slug}",
                        "agentId": caller_agent_id or "system",
                        "runId": None,
                        "sessionId": None,
                        "taskId": None,
                        "eventType": "skill.loaded",
                        "source": "skills_service",
                        "occurredAt": now_iso,
                        "payloadJson": json.dumps(
                            {"skillId": entry.skill_id, "slug": entry.slug, "level": 1}
                        ),
                        "redacted": False,
                    }
                )
            except Exception:
                pass
        return {
            "skillId": entry.skill_id,
            "slug": entry.slug,
            "name": entry.name,
            "trustState": entry.trust_state,
            "locked": entry.locked,
            "instructions": wrapped,
            "references": list(entry.references),
            "scripts": list(entry.scripts),
            "assets": list(entry.assets),
        }

    async def load_level2_resource(
        self,
        skill_id_or_slug: str,
        rel_path: str,
        *,
        allowed_skills: list[str] | None = None,
        max_bytes: int = 64 * 1024,
    ) -> dict[str, Any]:
        if not self._cache:
            await self.discover_skills(persist=False)
        entry = self._resolve_entry(skill_id_or_slug, allowed_skills=allowed_skills)
        top = rel_path.replace("\\", "/").lstrip("/").split("/", 1)[0]
        if top not in _ALLOWED_REF_SUBDIRS:
            raise PermissionError(
                f"Skill Level 2 resource must reside under references/, templates/, assets/, or scripts/ (read-only); got '{rel_path}'"
            )
        target = _canonical_child_path(Path(entry.skill_dir), rel_path)
        if not target.is_file():
            raise FileNotFoundError(f"Skill resource '{rel_path}' not found")
        raw = target.read_bytes()[:max_bytes].decode("utf-8", errors="replace")
        return {
            "skillId": entry.skill_id,
            "slug": entry.slug,
            "relPath": rel_path,
            "executable": False,
            "content": raw,
        }

    async def set_skill_lock(self, skill_id: str, *, locked: bool) -> None:
        entry = self._cache.get(skill_id)
        if entry is not None and is_protected_skill_slug(entry.slug) and not locked:
            raise PermissionError(f"Protected skill '{entry.slug}' cannot be unlocked")
        if self._supervisor is not None:
            await self._supervisor.db_set_skill_flags({"skillId": skill_id, "locked": locked})
        if skill_id in self._cache:
            self._cache[skill_id].locked = locked

    async def set_skill_enabled(self, skill_id: str, *, enabled: bool) -> dict[str, Any]:
        if not self._cache:
            await self.discover_skills(persist=False)
        matches = [
            e
            for e in self._cache.values()
            if (e.skill_id == skill_id or e.slug == skill_id) and not e.shadowed_by
        ]
        if not matches:
            matches = [e for e in self._cache.values() if e.skill_id == skill_id or e.slug == skill_id]
        if not matches:
            raise KeyError(f"Skill '{skill_id}' not found")
        matches.sort(key=lambda e: _ORIGIN_PRIORITY.get(e.origin, 99))
        entry = matches[0]
        if self._supervisor is not None:
            await self._supervisor.db_set_skill_flags({"skillId": entry.skill_id, "enabled": enabled})
        entry.enabled = bool(enabled)
        return entry.to_level0_index()

    async def propose_skill_write(
        self,
        *,
        proposer_agent_id: str,
        slug: str,
        target_root: Path,
        files: dict[str, str],
    ) -> dict[str, Any]:
        """Validate, scan, diff, and stage an agent-created/modified skill for human approval."""
        if not _SLUG_RE.match(slug) or "--" in slug:
            raise ValueError(f"Invalid skill slug '{slug}'")
        if is_protected_skill_slug(slug):
            raise PermissionError(
                f"Protected user asset skill '{slug}' is immutable and cannot be modified by agents"
            )
        if "SKILL.md" not in files:
            raise ValueError("Proposed skill files must include 'SKILL.md'")

        root_real = Path(os.path.realpath(target_root))
        allowed_roots = [Path(os.path.realpath(r.path)) for r in self._roots if r.writable]
        if allowed_roots and root_real not in allowed_roots:
            raise PermissionError(f"Target root '{target_root}' is not a writable managed skills root")

        # Validate frontmatter & scan every file
        skill_md = files["SKILL.md"]
        _fm, _body, val_errors = parse_agent_skill_frontmatter(skill_md, slug)
        if val_errors:
            raise ValueError(f"Invalid SKILL.md metadata: {'; '.join(val_errors)}")

        findings: list[dict[str, str]] = []
        worst_status = "passed"
        for rel, content in files.items():
            norm_rel = rel.replace("\\", "/").lstrip("/")
            if norm_rel != "SKILL.md":
                parts = norm_rel.split("/")
                if len(parts) < 2 or parts[0] not in _ALLOWED_REF_SUBDIRS or ".." in parts:
                    raise ValueError(f"Disallowed proposed file path '{rel}' outside skill subdirectories")
            scan = scan_skill_markdown(content, allow_html_comments=False)
            if scan.findings:
                findings.extend(scan.findings)
            if scan.status == "rejected":
                worst_status = "rejected"
            elif scan.status == "flagged" and worst_status != "rejected":
                worst_status = "flagged"

        if not self._cache:
            await self.discover_skills(persist=False)

        skill_dir = root_real / slug
        existing = next(
            (e for e in self._cache.values() if Path(e.skill_dir) == skill_dir or (e.slug == slug and e.origin in _TRUSTED_ORIGINS and Path(e.skill_dir) != skill_dir)),
            None,
        )
        if existing and existing.locked:
            raise PermissionError(f"Skill '{slug}' is locked and cannot be modified by agents")

        if existing and Path(existing.skill_dir) != skill_dir and existing.origin in _TRUSTED_ORIGINS:
            raise ValueError(
                f"Skill slug '{slug}' collides with trusted skill '{existing.skill_id}'"
            )

        operation = "update" if skill_dir.exists() else "create"
        base_hash = _compute_tree_hash(skill_dir) if skill_dir.exists() else None
        old_md = (skill_dir / "SKILL.md").read_text(encoding="utf-8") if (skill_dir / "SKILL.md").exists() else ""
        diff_text = "\n".join(
            difflib.unified_diff(
                old_md.splitlines(),
                skill_md.splitlines(),
                fromfile=f"a/{slug}/SKILL.md",
                tofile=f"b/{slug}/SKILL.md",
                lineterm="",
            )
        )
        files_json = json.dumps(files, sort_keys=True)
        change_digest = hashlib.sha256(
            f"{operation}|{slug}|{root_real}|{base_hash or ''}|{files_json}".encode("utf-8")
        ).hexdigest()
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        cand_id = f"skc_{change_digest[:16]}"
        record = {
            "id": cand_id,
            "skillId": existing.skill_id if existing and Path(existing.skill_dir) == skill_dir else None,
            "slug": slug,
            "targetRoot": str(root_real),
            "operation": operation,
            "baseContentHash": base_hash,
            "proposedFilesJson": files_json,
            "diffText": diff_text,
            "changeDigest": change_digest,
            "proposerAgentId": proposer_agent_id,
            "securityScanStatus": worst_status,
            "securityFindingsJson": json.dumps(findings),
            "status": "rejected" if worst_status == "rejected" else "pending_review",
            "decidedBy": "security_scanner" if worst_status == "rejected" else None,
            "decisionReason": "Rejected by Phase 6 skill security scanner" if worst_status == "rejected" else None,
            "createdAt": now_iso,
            "decidedAt": now_iso if worst_status == "rejected" else None,
        }
        if self._supervisor is not None:
            await self._supervisor.db_upsert_skill_candidate(record)
        return record

    async def decide_skill_write(
        self,
        *,
        candidate_id: str,
        decision: str,
        decided_by: str,
        expected_change_digest: str | None = None,
        is_human_caller: bool = True,
        reason: str | None = None,
    ) -> dict[str, Any]:
        if self._supervisor is None:
            raise RuntimeError("Supervisor connection required to decide staged skill write")
        candidates = await self._supervisor.db_list_skill_candidates()
        cand = next((c for c in candidates if c["id"] == candidate_id), None)
        if cand is None:
            raise KeyError(f"Skill write candidate '{candidate_id}' not found")
        if not is_human_caller or decided_by == cand["proposerAgentId"] or decided_by.startswith("agent:"):
            raise PermissionError("Agent cannot self-approve or approve skill writes")
        if cand["status"] != "pending_review":
            raise ValueError(f"Skill write candidate '{candidate_id}' already finalized ({cand['status']})")
        if expected_change_digest and expected_change_digest != cand["changeDigest"]:
            raise ValueError("Skill candidate change_digest mismatch")

        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        if decision == "approve":
            if cand["securityScanStatus"] == "rejected":
                raise ValueError("Cannot approve security-rejected skill candidate")
            target_root = Path(cand["targetRoot"])
            slug = str(cand["slug"])
            skill_dir = target_root / slug
            skill_dir.mkdir(parents=True, exist_ok=True)
            proposed: dict[str, str] = json.loads(cand["proposedFilesJson"])
            for rel, body in proposed.items():
                norm_rel = rel.replace("\\", "/").lstrip("/")
                dest = skill_dir / norm_rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest_real_parent = Path(os.path.realpath(dest.parent))
                if os.path.commonpath([str(Path(os.path.realpath(skill_dir))), str(dest_real_parent)]) != str(Path(os.path.realpath(skill_dir))):
                    raise PermissionError("Path escape during skill commit")
                # Atomic temp + replace write
                fd, tmp_path = tempfile.mkstemp(dir=str(dest.parent), prefix=".skilltmp_")
                try:
                    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
                        fh.write(body)
                    os.replace(tmp_path, dest)
                except Exception:
                    if os.path.exists(tmp_path):
                        os.unlink(tmp_path)
                    raise
            new_status = "approved"
        elif decision == "reject":
            new_status = "rejected"
        else:
            raise ValueError(f"Unsupported skill write decision '{decision}'")

        updated = dict(cand)
        updated["status"] = new_status
        updated["decidedBy"] = decided_by
        updated["decisionReason"] = reason
        updated["decidedAt"] = now_iso
        await self._supervisor.db_upsert_skill_candidate(updated)
        if new_status == "approved":
            await self.discover_skills(persist=True)
            await self._supervisor.db_append_event(
                {
                    "eventId": f"evt_skw_{hashlib.sha256(f'{candidate_id}:{now_iso}'.encode()).hexdigest()[:16]}",
                    "schemaVersion": 1,
                    "correlationId": f"skill_write_{cand['slug']}",
                    "agentId": cand["proposerAgentId"],
                    "runId": None,
                    "sessionId": None,
                    "taskId": None,
                    "eventType": "skill.write.applied",
                    "source": "skills_service",
                    "occurredAt": now_iso,
                    "payloadJson": json.dumps(
                        {"candidateId": candidate_id, "slug": cand["slug"], "decidedBy": decided_by}
                    ),
                    "redacted": False,
                }
            )
        return updated

    def _resolve_entry(
        self, skill_id_or_slug: str, *, allowed_skills: list[str] | None
    ) -> SkillEntry:
        candidates = [
            e
            for e in self._cache.values()
            if (e.skill_id == skill_id_or_slug or e.slug == skill_id_or_slug) and not e.shadowed_by
        ]
        if not candidates:
            raise KeyError(f"Skill '{skill_id_or_slug}' not found")
        candidates.sort(key=lambda e: _ORIGIN_PRIORITY.get(e.origin, 99))
        entry = candidates[0]
        if not entry.enabled:
            raise PermissionError(f"Skill '{entry.slug}' is disabled")
        if entry.trust_state == "blocked":
            raise PermissionError(f"Skill '{entry.slug}' is blocked")
        if entry.validation_status != "valid":
            raise ValueError(f"Skill '{entry.slug}' failed validation: {entry.validation_errors}")
        if allowed_skills is not None and entry.slug not in allowed_skills and entry.skill_id not in allowed_skills:
            raise PermissionError(f"Agent profile does not permit skill '{entry.slug}'")
        return entry

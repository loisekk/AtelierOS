"""P3-03 Evidence-based task completion verification."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import os
from pathlib import Path
from typing import Any

from gateway_types import redact_secrets
from policy import canonicalize_workspace_root, resolve_within_workspace

_SAFE_TEST_EXECUTABLES = {
    "pytest",
    "pytest.exe",
    "python",
    "python.exe",
    "cargo",
    "cargo.exe",
    "bun",
    "bun.exe",
    "npm",
    "npm.cmd",
    "npx",
    "npx.cmd",
    "node",
    "node.exe",
}

_DISALLOWED_ARGV_CHARS = ("&&", "||", "|", ";", ">", "<", "`", "$(", "\n", "\r")


def validate_safe_verify_argv(argv: list[str] | None) -> tuple[bool, str]:
    if not argv or not isinstance(argv, list):
        return False, "No verification argv supplied"
    if len(argv) > 32:
        return False, "Verification argv exceeds maximum argument count (32)"
    exe = str(argv[0]).strip()
    if not exe:
        return False, "Empty verification executable"
    base = Path(exe).name.lower()
    if base not in _SAFE_TEST_EXECUTABLES:
        return False, f"Verification executable '{base}' is not in safe test runner allowlist"
    if base in ("python", "python.exe") and len(argv) >= 2:
        if any(a == "-c" for a in argv[1:3]):
            return False, "Inline 'python -c' requires explicit operator approval rather than automatic verifier"
    for arg in argv:
        s = str(arg)
        if any(bad in s for bad in _DISALLOWED_ARGV_CHARS):
            return False, f"Disallowed shell operator in verification argument: {s!r}"
    return True, "ok"


@dataclass(slots=True)
class VerificationReport:
    passed: bool
    recommended_status: str
    exit_ok: bool
    tests_executed: bool
    tests_passed: bool | None
    test_status: str = "not_run"  # passed | failed | not_run | unknown | unsupported
    changed_files: list[str] = field(default_factory=list)
    verified_artifacts: list[str] = field(default_factory=list)
    test_exit_code: int | None = None
    test_output_tail: str = ""
    git_branch: str | None = None
    git_status_summary: list[str] = field(default_factory=list)
    git_diff_stat: str | None = None
    agent_output_excerpt: str | None = None
    execution_stage: str | None = None
    reasons: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "recommendedStatus": self.recommended_status,
            "exitOk": self.exit_ok,
            "testsExecuted": self.tests_executed,
            "testsPassed": self.tests_passed,
            "testStatus": self.test_status,
            "changedFiles": self.changed_files,
            "verifiedArtifacts": self.verified_artifacts,
            "testExitCode": self.test_exit_code,
            "testOutputTail": self.test_output_tail,
            "gitBranch": self.git_branch,
            "gitStatusSummary": self.git_status_summary,
            "gitDiffStat": self.git_diff_stat,
            "agentOutputExcerpt": self.agent_output_excerpt,
            "executionStage": self.execution_stage,
            "reasons": self.reasons,
        }


async def _run_argv_bounded(argv: list[str], cwd: str, timeout_s: float) -> tuple[int, str]:
    proc = await asyncio.create_subprocess_exec(
        *argv,
        cwd=cwd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    try:
        out_bytes, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except Exception:
            pass
        await proc.wait()
        return 124, f"Command timed out after {timeout_s:.1f}s"
    text = (out_bytes or b"").decode("utf-8", errors="replace")
    return int(proc.returncode or 0), text[-4000:]


async def _inspect_git_evidence(workspace_root: str) -> dict[str, Any]:
    branch: str | None = None
    status_lines: list[str] = []
    changed: list[str] = []
    diff_stat: str | None = None
    try:
        rc_b, out_b = await _run_argv_bounded(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"], workspace_root, timeout_s=6.0
        )
        if rc_b == 0 and out_b.strip():
            branch = out_b.strip().splitlines()[0][:120]
    except Exception:
        pass
    try:
        rc, out = await _run_argv_bounded(["git", "status", "--porcelain"], workspace_root, timeout_s=10.0)
    except Exception:
        return {"branch": branch, "statusLines": [], "changedFiles": [], "diffStat": None}
    if rc != 0:
        return {"branch": branch, "statusLines": [], "changedFiles": [], "diffStat": None}
    for line in out.splitlines():
        if line.strip():
            status_lines.append(line.rstrip()[:200])
        if len(line) > 3:
            path_part = line[3:].strip().strip('"')
            if " -> " in path_part:
                path_part = path_part.split(" -> ", 1)[1].strip('"')
            if path_part:
                changed.append(path_part)
    try:
        rc_d, out_d = await _run_argv_bounded(["git", "diff", "--stat"], workspace_root, timeout_s=8.0)
        if rc_d == 0 and out_d.strip():
            diff_stat = redact_secrets(out_d.strip()[-2000:])
    except Exception:
        pass
    return {
        "branch": branch,
        "statusLines": status_lines[:80],
        "changedFiles": changed[:100],
        "diffStat": diff_stat,
    }


async def _inspect_git_changes(workspace_root: str) -> list[str]:
    info = await _inspect_git_evidence(workspace_root)
    return list(info["changedFiles"])


class CompletionVerifier:
    """Verifies code-changing task completion using real exit state, workspace diffs, artifacts & tests."""

    async def verify_task_completion(
        self,
        *,
        task: dict[str, Any],
        workspace_root: str,
        process_exit_code: int | None = None,
        stop_reason: str | None = None,
        artifacts: list[str] | None = None,
        test_command: list[str] | None = None,
        authorize_test_run: bool = False,
        require_tests: bool = False,
        agent_output_excerpt: str | None = None,
        execution_stage: str | None = None,
        require_changes_or_output: bool = False,
        timeout_s: float = 120.0,
    ) -> VerificationReport:
        canonical_ws = canonicalize_workspace_root(workspace_root)
        reasons: list[str] = []

        # 1. Process / protocol exit check
        exit_ok = (process_exit_code in (None, 0)) and (
            stop_reason in (None, "end_turn", "completed", "max_tokens", "stop")
        )
        if not exit_ok:
            reasons.append(f"Process/protocol did not finish cleanly (exitCode={process_exit_code}, stopReason={stop_reason})")

        # 2. Workspace changes, git branch/diff & artifact checks
        git_info = await _inspect_git_evidence(canonical_ws)
        changed_files = list(git_info["changedFiles"])
        verified_artifacts: list[str] = []
        missing_artifacts: list[str] = []
        for art in (artifacts or []):
            resolved, inside = resolve_within_workspace(canonical_ws, art)
            if not inside or not os.path.exists(resolved):
                missing_artifacts.append(art)
            else:
                verified_artifacts.append(resolved)
        if missing_artifacts:
            reasons.append(f"Expected artifacts missing or outside workspace: {missing_artifacts}")

        # 3. Acceptance criteria expectation check
        criteria = str(task.get("acceptanceCriteria") or "").lower()
        criteria_implies_tests = any(
            tok in criteria for tok in ("test", "pytest", "cargo test", "bun test", "verify", "pass")
        )
        tests_required = require_tests or (test_command is not None) or criteria_implies_tests

        # 4. Run authorized configured test command
        tests_executed = False
        tests_passed: bool | None = None
        test_status = "not_run"
        test_exit_code: int | None = None
        test_output_tail = ""

        if test_command is not None:
            valid_argv, msg = validate_safe_verify_argv(test_command)
            if not valid_argv:
                test_status = "unsupported"
                reasons.append(f"Verification command rejected by policy: {msg}")
            elif not authorize_test_run:
                test_status = "not_run"
                reasons.append("Verification tests exist but were not authorized for execution; requires operator review")
            else:
                try:
                    test_exit_code, raw_tail = await _run_argv_bounded(
                        test_command, canonical_ws, timeout_s=min(max(timeout_s, 5.0), 600.0)
                    )
                    test_output_tail = redact_secrets(raw_tail)
                    tests_executed = True
                    if test_exit_code == 124:
                        test_status = "unknown"
                        tests_passed = False
                        reasons.append("Verification command timed out (inconclusive)")
                    elif test_exit_code == 0:
                        test_status = "passed"
                        tests_passed = True
                    else:
                        test_status = "failed"
                        tests_passed = False
                        reasons.append(f"Verification command exited with code {test_exit_code}")
                except (FileNotFoundError, OSError) as exc:
                    test_status = "unsupported"
                    tests_executed = False
                    tests_passed = None
                    reasons.append(f"Optional verification runner unavailable/unsupported: {exc}")

        clean_excerpt = redact_secrets((agent_output_excerpt or "").strip())[:4000] if agent_output_excerpt else None

        # 5. Determine strict truthful verdict — never mark 'done' when required test failed or wasn't executed
        if not exit_ok or tests_passed is False:
            return VerificationReport(
                passed=False,
                recommended_status="failed",
                exit_ok=exit_ok,
                tests_executed=tests_executed,
                tests_passed=tests_passed,
                test_status=test_status,
                changed_files=changed_files,
                verified_artifacts=verified_artifacts,
                test_exit_code=test_exit_code,
                test_output_tail=test_output_tail,
                git_branch=git_info["branch"],
                git_status_summary=list(git_info["statusLines"]),
                git_diff_stat=git_info["diffStat"],
                agent_output_excerpt=clean_excerpt,
                execution_stage=execution_stage or "failed",
                reasons=reasons,
            )

        if require_changes_or_output and not clean_excerpt and not changed_files and not verified_artifacts and not tests_executed:
            reasons.append("Session exited with code 0 but produced empty output and no changed files; manual verification required.")
            return VerificationReport(
                passed=False,
                recommended_status="review",
                exit_ok=exit_ok,
                tests_executed=tests_executed,
                tests_passed=tests_passed,
                test_status=test_status,
                changed_files=changed_files,
                verified_artifacts=verified_artifacts,
                test_exit_code=test_exit_code,
                test_output_tail=test_output_tail,
                git_branch=git_info["branch"],
                git_status_summary=list(git_info["statusLines"]),
                git_diff_stat=git_info["diffStat"],
                agent_output_excerpt=clean_excerpt,
                execution_stage=execution_stage or "review",
                reasons=reasons,
            )

        if missing_artifacts or test_status == "unsupported":
            return VerificationReport(
                passed=False,
                recommended_status="review",
                exit_ok=exit_ok,
                tests_executed=tests_executed,
                tests_passed=tests_passed,
                test_status=test_status,
                changed_files=changed_files,
                verified_artifacts=verified_artifacts,
                test_exit_code=test_exit_code,
                test_output_tail=test_output_tail,
                git_branch=git_info["branch"],
                git_status_summary=list(git_info["statusLines"]),
                git_diff_stat=git_info["diffStat"],
                agent_output_excerpt=clean_excerpt,
                execution_stage=execution_stage or "review",
                reasons=reasons,
            )

        if tests_required and not tests_executed:
            if not reasons:
                reasons.append("Acceptance criteria indicate verification tests, which were not executed")
            return VerificationReport(
                passed=False,
                recommended_status="review",
                exit_ok=exit_ok,
                tests_executed=False,
                tests_passed=None,
                test_status=test_status,
                changed_files=changed_files,
                verified_artifacts=verified_artifacts,
                test_exit_code=None,
                test_output_tail="",
                git_branch=git_info["branch"],
                git_status_summary=list(git_info["statusLines"]),
                git_diff_stat=git_info["diffStat"],
                agent_output_excerpt=clean_excerpt,
                execution_stage=execution_stage or "review",
                reasons=reasons,
            )

        if not reasons:
            reasons.append("Verified cleanly with process exit, artifacts, and configured checks.")
        return VerificationReport(
            passed=True,
            recommended_status="done",
            exit_ok=exit_ok,
            tests_executed=tests_executed,
            tests_passed=tests_passed,
            test_status=test_status,
            changed_files=changed_files,
            verified_artifacts=verified_artifacts,
            test_exit_code=test_exit_code,
            test_output_tail=test_output_tail,
            git_branch=git_info["branch"],
            git_status_summary=list(git_info["statusLines"]),
            git_diff_stat=git_info["diffStat"],
            agent_output_excerpt=clean_excerpt,
            execution_stage=execution_stage or "done",
            reasons=reasons,
        )


completion_verifier = CompletionVerifier()

"""P3-03 Evidence-based task completion verification."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import os
from pathlib import Path
from typing import Any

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
    changed_files: list[str] = field(default_factory=list)
    verified_artifacts: list[str] = field(default_factory=list)
    test_exit_code: int | None = None
    test_output_tail: str = ""
    reasons: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "recommendedStatus": self.recommended_status,
            "exitOk": self.exit_ok,
            "testsExecuted": self.tests_executed,
            "testsPassed": self.tests_passed,
            "changedFiles": self.changed_files,
            "verifiedArtifacts": self.verified_artifacts,
            "testExitCode": self.test_exit_code,
            "testOutputTail": self.test_output_tail,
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


async def _inspect_git_changes(workspace_root: str) -> list[str]:
    try:
        rc, out = await _run_argv_bounded(["git", "status", "--porcelain"], workspace_root, timeout_s=10.0)
    except Exception:
        return []
    if rc != 0:
        return []
    changed: list[str] = []
    for line in out.splitlines():
        if len(line) > 3:
            changed.append(line[3:].strip())
    return changed[:100]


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
        timeout_s: float = 120.0,
    ) -> VerificationReport:
        canonical_ws = canonicalize_workspace_root(workspace_root)
        reasons: list[str] = []

        # 1. Process / protocol exit check
        exit_ok = (process_exit_code in (None, 0)) and (
            stop_reason in (None, "end_turn", "completed", "max_tokens")
        )
        if not exit_ok:
            reasons.append(f"Process/protocol did not finish cleanly (exitCode={process_exit_code}, stopReason={stop_reason})")

        # 2. Workspace changes & artifact checks
        changed_files = await _inspect_git_changes(canonical_ws)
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
        test_exit_code: int | None = None
        test_output_tail = ""

        if test_command is not None:
            valid_argv, msg = validate_safe_verify_argv(test_command)
            if not valid_argv:
                reasons.append(f"Verification command rejected by policy: {msg}")
            elif not authorize_test_run:
                reasons.append("Verification tests exist but were not authorized for execution; requires operator review")
            else:
                tests_executed = True
                test_exit_code, test_output_tail = await _run_argv_bounded(
                    test_command, canonical_ws, timeout_s=min(max(timeout_s, 5.0), 600.0)
                )
                tests_passed = test_exit_code == 0
                if not tests_passed:
                    reasons.append(f"Verification command exited with code {test_exit_code}")

        # 5. Determine strict truthful verdict — never mark 'done' when required test failed or wasn't executed
        if not exit_ok or tests_passed is False:
            return VerificationReport(
                passed=False,
                recommended_status="failed",
                exit_ok=exit_ok,
                tests_executed=tests_executed,
                tests_passed=tests_passed,
                changed_files=changed_files,
                verified_artifacts=verified_artifacts,
                test_exit_code=test_exit_code,
                test_output_tail=test_output_tail,
                reasons=reasons,
            )

        if missing_artifacts:
            return VerificationReport(
                passed=False,
                recommended_status="review",
                exit_ok=exit_ok,
                tests_executed=tests_executed,
                tests_passed=tests_passed,
                changed_files=changed_files,
                verified_artifacts=verified_artifacts,
                test_exit_code=test_exit_code,
                test_output_tail=test_output_tail,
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
                changed_files=changed_files,
                verified_artifacts=verified_artifacts,
                test_exit_code=None,
                test_output_tail="",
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
            changed_files=changed_files,
            verified_artifacts=verified_artifacts,
            test_exit_code=test_exit_code,
            test_output_tail=test_output_tail,
            reasons=reasons,
        )


completion_verifier = CompletionVerifier()

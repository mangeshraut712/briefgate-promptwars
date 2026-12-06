#!/usr/bin/env python3
"""Independent read-only CLI verifier for BriefGate JSON manifests.

Reads ONLY the explicitly supplied --manifest path and explicitly supplied --file paths.
Never executes files, never extracts archives, and never opens or writes paths taken
from inside the manifest JSON.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

EXPECTED_SCHEMA = "briefgate.manifest.v1"
SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")
CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
CHUNK_SIZE = 65_536
PDF_MAGIC = b"%PDF-"


def is_safe_basename(name: Any) -> tuple[bool, str | None]:
    """Return (True, None) if name is a safe single-segment filename."""
    if not isinstance(name, str) or not name:
        return False, "Artifact name must be a non-empty string."
    if name.strip() != name:
        return False, "Artifact name must not have leading or trailing whitespace."
    if len(name) > 255:
        return False, "Artifact name exceeds 255 characters."
    if name in (".", ".."):
        return False, "Artifact name cannot be '.' or '..'."
    if "/" in name or "\\" in name or ":" in name:
        return False, "Artifact name must not contain path separators or colons."
    if CONTROL_CHARS_RE.search(name):
        return False, "Artifact name must not contain control characters."
    return True, None


def compute_file_digest(file_path: Path) -> tuple[int, str, bytes]:
    """Stream-read an explicitly supplied regular file and return (size, sha256_hex, head_bytes)."""
    digest = hashlib.sha256()
    size = 0
    head = b""
    with file_path.open("rb") as handle:
        while True:
            chunk = handle.read(CHUNK_SIZE)
            if not chunk:
                break
            if len(head) < len(PDF_MAGIC):
                needed = len(PDF_MAGIC) - len(head)
                head += chunk[:needed]
            size += len(chunk)
            digest.update(chunk)
    return size, digest.hexdigest(), head


def verify_manifest_files(
    manifest_path: Path, supplied_files: list[Path]
) -> dict[str, Any]:
    """Verify explicitly supplied files against a BriefGate manifest without trusting manifest paths."""
    errors: list[str] = []
    warnings: list[str] = []
    verified: list[dict[str, Any]] = []

    if not manifest_path.is_file():
        return {
            "ok": False,
            "manifest": str(manifest_path),
            "verified": [],
            "errors": [f"Manifest file not found or not a regular file: {manifest_path}"],
            "warnings": [],
        }

    try:
        raw_text = manifest_path.read_text(encoding="utf-8")
        manifest = json.loads(raw_text)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        return {
            "ok": False,
            "manifest": str(manifest_path),
            "verified": [],
            "errors": [f"Failed to parse manifest JSON: {exc}"],
            "warnings": [],
        }

    if not isinstance(manifest, dict):
        return {
            "ok": False,
            "manifest": str(manifest_path),
            "verified": [],
            "errors": ["Manifest root must be a JSON object."],
            "warnings": [],
        }

    if manifest.get("schemaVersion") != EXPECTED_SCHEMA:
        errors.append(
            f"Unsupported or missing schemaVersion (expected {EXPECTED_SCHEMA!r})."
        )

    artifacts = manifest.get("artifacts")
    if not isinstance(artifacts, list):
        errors.append("Manifest must include an 'artifacts' list.")
        return {
            "ok": False,
            "manifest": str(manifest_path),
            "verified": [],
            "errors": errors,
            "warnings": warnings,
        }

    # Index explicitly supplied files by their safe basename ONLY.
    supplied_by_name: dict[str, Path] = {}
    for raw_path in supplied_files:
        candidate = Path(raw_path)
        if not candidate.is_file():
            errors.append(f"Supplied --file does not exist or is not a regular file: {candidate}")
            continue
        basename = candidate.name
        safe_ok, safe_err = is_safe_basename(basename)
        if not safe_ok:
            errors.append(f"Unsafe supplied filename {basename!r}: {safe_err}")
            continue
        if basename in supplied_by_name:
            errors.append(f"Duplicate supplied --file basename: {basename!r}")
            continue
        supplied_by_name[basename] = candidate

    matched_supplied: set[str] = set()
    seen_manifest_names: set[str] = set()

    for idx, entry in enumerate(artifacts):
        if not isinstance(entry, dict):
            errors.append(f"Manifest artifact entry #{idx + 1} must be an object.")
            continue

        name = entry.get("name")
        safe_ok, safe_err = is_safe_basename(name)
        if not safe_ok:
            errors.append(f"Unsafe artifact name in manifest ({name!r}): {safe_err}")
            continue

        if name in seen_manifest_names:
            errors.append(f"Duplicate artifact name in manifest: {name!r}")
            continue
        seen_manifest_names.add(name)

        if entry.get("status") != "valid":
            errors.append(
                f"Manifest marks artifact {name!r} as status={entry.get('status')!r}; cannot verify as valid."
            )

        expected_size = entry.get("sizeBytes")
        if not isinstance(expected_size, int) or isinstance(expected_size, bool) or expected_size <= 0:
            errors.append(f"Artifact {name!r} has invalid sizeBytes in manifest: {expected_size!r}")
            continue

        expected_sha = entry.get("sha256")
        if not isinstance(expected_sha, str) or not SHA256_HEX_RE.match(expected_sha):
            errors.append(f"Artifact {name!r} has invalid sha256 in manifest.")
            continue

        if name not in supplied_by_name:
            errors.append(f"No --file supplied for manifest artifact {name!r}.")
            continue

        matched_supplied.add(name)
        file_path = supplied_by_name[name]
        actual_size, actual_sha, head = compute_file_digest(file_path)

        entry_ok = True
        if actual_size != expected_size:
            errors.append(
                f"Size mismatch for {name!r}: manifest={expected_size} bytes, actual={actual_size} bytes."
            )
            entry_ok = False

        if actual_sha != expected_sha:
            errors.append(
                f"SHA-256 mismatch for {name!r}: manifest={expected_sha}, actual={actual_sha}."
            )
            entry_ok = False

        if entry.get("requirePdf") is True:
            if head != PDF_MAGIC:
                errors.append(
                    f"PDF header sniff failed for {name!r}: file does not start with %PDF-."
                )
                entry_ok = False
            else:
                warnings.append(
                    f"{name}: %PDF- header sniff matched (file-type sniff only, not validity/safety proof)."
                )

        if entry_ok:
            verified.append(
                {
                    "name": name,
                    "sizeBytes": actual_size,
                    "sha256": actual_sha,
                    "suppliedPath": str(file_path),
                }
            )

    for supplied_name in sorted(supplied_by_name):
        if supplied_name not in matched_supplied:
            errors.append(
                f"Supplied --file {supplied_name!r} does not match any artifact in manifest."
            )

    if not artifacts:
        errors.append("Manifest contains zero artifacts to verify.")

    return {
        "ok": len(errors) == 0,
        "manifest": str(manifest_path),
        "verified": verified,
        "errors": errors,
        "warnings": warnings,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Independently verify BriefGate manifest SHA-256 digests and sizes "
            "against explicitly supplied local files."
        )
    )
    parser.add_argument(
        "--manifest",
        required=True,
        type=Path,
        help="Path to the exported briefgate-manifest.json file.",
    )
    parser.add_argument(
        "--file",
        dest="files",
        action="append",
        default=[],
        type=Path,
        help="Explicit path to a local artifact file (repeat for multiple files).",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit verification report as JSON.",
    )

    args = parser.parse_args(argv)
    report = verify_manifest_files(args.manifest, args.files)

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        status_line = "VERIFIED" if report["ok"] else "VERIFICATION FAILED"
        print(f"BriefGate Manifest Verifier: {status_line}")
        print(f"Manifest: {report['manifest']}")
        for item in report["verified"]:
            print(
                f"  [OK] {item['name']} ({item['sizeBytes']} bytes) sha256={item['sha256']}"
            )
        for warn in report["warnings"]:
            print(f"  [NOTE] {warn}")
        for err in report["errors"]:
            print(f"  [ERR] {err}", file=sys.stderr)

    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())

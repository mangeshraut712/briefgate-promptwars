# BriefGate

**Local-first pre-submission readiness workbench for small hackathon teams.**

> **PromptWars Status Notice:** This repository is an original functional prototype built as preparation for the PromptWars brief. It is **not** an accepted competition submission, and BriefGate itself never marks any project as submitted — only an official organizer confirmation receipt establishes submission.

---

[Open the submission checker](https://mangeshraut712.github.io/briefgate-promptwars/)

Enter a deadline and leave one required file missing. Review the blocker, attach the file and compare the export.

[Design decisions](DESIGN.md) · [Implementation](src) · [Test cases](tests)

## Why BriefGate Exists

Small hackathon teams face concrete operational risks right before cutoffs:
1. **Stage confusion**: Treating a confirmed *registration* or *RSVP* deadline as proof of *submission* readiness.
2. **Timestamp ambiguity**: Copying local timestamps without UTC offsets (`2026-12-08T18:30:00`) across timezones.
3. **Artifact drift & invalid files**: Missing required files, hitting size caps, or assuming a `.pdf` filename guarantees PDF content.
4. **False confidence**: Mistaking a local checklist or scheduled calendar item for an organizer submission receipt.

BriefGate makes each of these checks explicit in browser memory and exports a verifiable JSON review manifest before you open the organizer's submission form.

---

## Quick Start (Reproducible Commands)

BriefGate uses zero npm dependencies and requires no build step, AI API key, or network access at runtime.

### 1. Launch Local Static Server (`127.0.0.1:3046`)

```bash
python3 tools/serve.py
```

Then open `http://127.0.0.1:3046/` in your browser.

### 2. Run the Synthetic Demo Walkthrough

Try the four **`SYNTHETIC DEMO`** steps in order. With a keyboard, press Enter or Space to select an example. Focus should stay on the selected button. Press Tab to move to the next example, or to **View review** after the last one.

1. **Passed registration deadline** — shows an expired `registration` cutoff and proves registration checks never claim submission readiness.
2. **Missing required deck** — shows an open explicit `submission` deadline blocked by a missing `pitch-deck.pdf`.
3. **Wrong-type & over-limit deck** — rejects a plain-text `.pdf` missing the `%PDF-` magic header and rejects an oversized artifact before reading its bytes into memory.
4. **Corrected artifacts & submission deadline** — loads valid synthetic `%PDF-1.4` and Markdown artifacts, computes WebCrypto SHA-256 digests, and reaches **`Ready for human review`** (never `Submitted`).

If a text file was flagged because **Sniff %PDF-** was enabled, uncheck it for that filename. BriefGate rechecks the inspected file against the current size limit and digest requirement without asking you to reload it.

### 3. Run All Automated Tests

```bash
# Node built-in test runner (core logic, SHA-256 vectors, stage semantics, manifest)
node --test tests/node/*.test.mjs

# Python unittest suite (CLI manifest verifier + static server)
python3 -m unittest discover -s tests/python -v
```

For a browser check, choose a local `first.txt`, drop `second.txt` onto the file area, then choose the same `first.txt` again. Check the manifest preview after each step. Its file list should show only the latest selection. Canceling the picker should keep that selection intact.

### 4. Independently Verify an Exported Manifest

Editing any demo field other than the clock restores the live clock. An explicit clock edit keeps a manual override. Session exports record `evaluationClock.mode` as `live_clock`, `manual_override` or `synthetic_override`, with pinned-clock warnings in the findings and manifest. `pinnedIso` retains the clock field as entered; the normalized evaluation instant is `deadline.evaluatedAtUtcIso`. `isSyntheticDemo` records whether demo mode was active at evaluation time; edited demos can still contain synthetic files.

After clicking **Download Manifest JSON** (`briefgate-manifest.json`) in the workbench, verify its SHA-256 digests and byte sizes against your local files:

```bash
python3 tools/verify_manifest.py \
  --manifest path/to/briefgate-manifest.json \
  --file path/to/pitch-deck.pdf \
  --file path/to/architecture-notes.md
```

Pass `--json` for machine-readable output. The verifier exits `0` only when all manifest entries are valid and match the explicitly supplied files in size and SHA-256 digest.

---

## Architecture

- [`index.html`](index.html) & [`styles/main.css`](styles/main.css): Restrained editorial workbench UI with accessible form labels, clear empty/error states, and responsive layout down to `390px`.
- [`src/core/time.mjs`](src/core/time.mjs): Strict ISO8601 parser requiring explicit UTC offsets (`Z` or `±HH:MM`), calendar date validation, `now >= deadline` closed semantics, and stage capability rules.
- [`src/core/urls.mjs`](src/core/urls.mjs): Local syntax validation for public `https://` repository, demo, and source evidence URLs.
- [`src/core/artifacts.mjs`](src/core/artifacts.mjs): Safe single-segment filename validation, pre-read per-file and aggregate size bounds, `%PDF-` header sniff, and WebCrypto SHA-256 digesting.
- [`src/core/evaluate.mjs`](src/core/evaluate.mjs): Pure readiness state machine (`BLOCKED`, `STAGE_READY_NOT_SUBMISSION`, `READY_FOR_HUMAN_REVIEW`).
- [`src/core/manifest.mjs`](src/core/manifest.mjs): Builds `briefgate.manifest.v1` JSON containing metadata, digests, and findings with zero file bytes.
- [`src/core/demo.mjs`](src/core/demo.mjs): Labeled synthetic demo scenarios using fictional `example.org` data.
- [`src/core/session.mjs`](src/core/session.mjs): Version-guarded session state, live-clock refresh, explicit clock override preservation, and fresh manifest re-evaluation before export.
- [`src/ui/export-feedback.mjs`](src/ui/export-feedback.mjs): Keeps copy and download announcements tied to the current inputs. Editing the form clears the confirmation. Copy again to include those edits.
- [`src/ui/app.mjs`](src/ui/app.mjs): Thin DOM controller connecting inputs, File API, WebCrypto, live-clock timers/visibility updates, and JSON download/copy.
- [`tools/verify_manifest.py`](tools/verify_manifest.py): Read-only Python CLI that verifies supplied files against manifest digests without trusting paths inside the manifest.
- [`tools/serve.py`](tools/serve.py): Standard-library static HTTP server bound strictly to `127.0.0.1:3046` with `.mjs` MIME mapping.

See [`DESIGN.md`](DESIGN.md) for detailed design decisions.

---

## Privacy & Explicit Limitations

- **Browser memory only**: Selected files are inspected in memory within pre-checked size bounds. BriefGate never uploads files, writes to `localStorage`/`IndexedDB`, or embeds file bytes in exported manifests.
- **No external network calls**: Source quotes and repository/demo HTTPS URLs are **not** fetched. Reachability, HTTP status, repository visibility, and organizer acceptance are explicitly marked **NOT verified**.
- **PDF magic sniff limitation**: Checking the 5-byte `%PDF-` header is only a file-type sniff. It does **not** prove that a PDF is structurally valid, complete, readable, or safe.
- **Readiness ≠ Submission**: The highest outcome BriefGate can report is **`Ready for human review`**. Only an actual organizer confirmation receipt proves a submission occurred.
- **Safe CLI verification**: `tools/verify_manifest.py` never executes files, never extracts archives, and never opens or writes paths read from inside a manifest; you must explicitly pass every `--file` path on the command line.

---

## AI-Assisted Development Disclosure

BriefGate was designed and implemented using **Google Antigravity** AI assistance as the development tool (authoring code, architecture notes, and unit tests in an isolated repository workspace). At runtime, BriefGate is 100% deterministic client-side JavaScript and standard-library Python — it requires **no AI API keys, no LLM calls, no paid services, and no external network access**.

[Repository guide](REPOSITORY_GUIDE.md) · [Contributing](CONTRIBUTING.md) · [Agent instructions](AGENTS.md)

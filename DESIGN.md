# BriefGate — Design Document & Implementation Plan

## 1. Problem & Risks Addressed

Hackathon submission workflows carry concrete operational risks for small teams:
1. **Stage confusion**: Treating a confirmed *registration* or *RSVP* deadline as if it proved *submission* readiness.
2. **Timestamp ambiguity**: Copying local clock strings without UTC offsets (`2026-12-08T18:30:00`) across timezones and miscalculating the cutoff.
3. **Artifact drift & invalid files**: Missing required files, submitting empty or oversized files, or relying on a `.pdf` filename extension when the file contents are actually HTML, plain text, or another format.
4. **False confidence**: Mistaking a local checklist tick or configured schedule for an official organizer submission receipt.

BriefGate is a **local-first submission readiness workbench** designed to make these risks explicit before a team opens the official submission portal.

## 2. Scope & Non-Goals

- **Local-first & zero-network runtime**: All validation, WebCrypto SHA-256 hashing, and manifest export run locally in the browser (or Node for unit tests). No AI API keys, no paid services, no telemetry, and no external HTTP calls.
- **No persistence or uploads**: User-selected files are inspected strictly in memory (`ArrayBuffer` / `Uint8Array` within pre-checked byte bounds) and never uploaded, stored in `localStorage`/`IndexedDB`, or included in exported manifests.
- **Honest verification boundaries**:
  - HTTPS repository/demo URLs are syntax-checked only; reachability and organizer acceptance are explicitly marked **Not Verified**.
  - Source URLs and quoted deadline text are recorded as user-supplied evidence, distinct from derived validation state.
  - The highest possible readiness outcome is **Ready for human review** (for `submission` stage) — never **Submitted**. Only an official organizer confirmation receipt establishes submission.

## 3. Architecture

```text
briefgate-promptwars/
├── index.html                    # Restrained editorial workbench UI
├── styles/
│   └── main.css                  # Accessible typography, status tokens, 390px responsive layout
├── src/
│   ├── core/                     # Pure, DOM-free ES modules (shared by browser & Node tests)
│   │   ├── time.mjs              # Strict ISO8601 + explicit UTC offset parser & boundary comparison
│   │   ├── urls.mjs              # Strict HTTPS URL validation (no network calls)
│   │   ├── artifacts.mjs         # Safe filename checks, pre-read size bounds, PDF magic (%PDF-), SHA-256
│   │   ├── evaluate.mjs          # Stage semantics & overall readiness state machine
│   │   ├── manifest.mjs          # JSON review manifest builder (metadata + digests only, zero file bytes)
│   │   ├── demo.mjs              # Labeled synthetic demo scenarios (5 states)
│   │   └── session.mjs           # Version-guarded session state, live-clock refresh & fresh export
│   └── ui/
│       └── app.mjs               # Thin DOM controller binding inputs, File API, WebCrypto, and export
├── tools/
│   ├── serve.py                  # Optional stdlib static server bound strictly to 127.0.0.1:3046
│   └── verify_manifest.py        # Independent Python CLI verifier for manifest digests & sizes
├── tests/
│   ├── node/                     # Node built-in test runner (`node --test`)
│   │   ├── time.test.mjs
│   │   ├── urls.test.mjs
│   │   ├── artifacts.test.mjs
│   │   ├── evaluate.test.mjs
│   │   ├── manifest.test.mjs
│   │   └── demo.test.mjs
│   └── python/                   # Python `unittest` suite
│       └── test_verify_manifest.py
├── .github/workflows/ci.yml      # Runs Node tests and Python tests
├── DESIGN.md                     # This design document & implementation plan
└── README.md                     # Usage, architecture, privacy, AI disclosure, PromptWars note
```

## 4. Key Technical Decisions

### 4.1 Explicit-Offset ISO8601 Parsing (`src/core/time.mjs`)
- Accepted format: `YYYY-MM-DDTHH:MM:SS(.sss)?(Z|[+-]HH:MM)` (case-sensitive `T` separator and `Z` or explicit numeric offset).
- Timezone-free timestamps (e.g. `2026-12-08T18:00:00`) and date-only strings (`2026-12-08`) are rejected instead of guessing local timezone.
- Calendar dates are strictly validated (e.g., rejecting Feb 29 on non-leap years, April 31, month 13, hour 24, offset > `±23:59` or minutes > `59`).
- Instant comparison uses epoch milliseconds (`deadlineMs - nowMs`). Any instant with `nowMs >= deadlineMs` (`passed` or `at_boundary`) is treated as **closed** (`isClosed: true`) and never marked ready.

### 4.2 Stage Semantics (`src/core/evaluate.mjs`)
- Supported stages: `registration`, `submission`, `rsvp`, `demo`.
- `submissionReady` is **always `false`** for `registration`, `rsvp`, and `demo`, even when every check for that stage passes.
- For `submission`, when all deadline, evidence, artifact, and URL checks pass, the status is `READY_FOR_HUMAN_REVIEW` (`"Ready for human review"`).
- For non-submission stages when all checks pass, the status is `STAGE_READY_NOT_SUBMISSION` (`"Stage ready for review (not submission)"`), explicitly preventing registration readiness from masquerading as submission readiness.

### 4.3 Artifact Bounds, Safe Filenames & PDF Magic (`src/core/artifacts.mjs`)
- Pre-read bounds: File size (`file.size`) and aggregate byte budget (default 25 MiB aggregate across loaded files, configurable per-rule `maxBytes`) are checked **before** reading bytes into memory.
- Safe filename rules: Reject empty names, `.` or `..`, path separators (`/` or `\`), control characters (`0x00`–`0x1F`, `0x7F`), and leading/trailing whitespace.
- PDF inspection: When a rule requires PDF, verify exact 5-byte magic header `%PDF-` (`0x25 0x50 0x44 0x46 0x2D`) at offset 0, regardless of filename extension. **Limitation**: checking the `%PDF-` header is only a file-type sniff, not proof of a valid, readable, or safe PDF. This limitation is surfaced explicitly in the UI, manifest, and docs.
- Hashing: Uses `globalThis.crypto.subtle.digest('SHA-256', buffer)` (WebCrypto in browser and Node 24) to produce lowercase 64-char hex digests.

### 4.4 Independent Python Manifest Verifier (`tools/verify_manifest.py`)
- Accepts `--manifest <manifest.json>` and explicit `--file <path>` arguments (one or more).
- Never reads, writes, executes, or extracts paths specified inside the manifest; matches only safe basenames of explicitly supplied `--file` paths against manifest artifact entries.
- Verifies schema presence, safe filenames, exact byte size, and SHA-256 hex digest using `hashlib.sha256` in chunked streaming reads.

## 5. Implementation Plan Checklist

- [x] **Step 1**: Clone `briefgate-promptwars` (`main` branch only) and verify Node v24 and Python 3.13 toolchain.
- [x] **Step 2**: Implement pure ES core modules (`time.mjs`, `urls.mjs`, `artifacts.mjs`, `evaluate.mjs`, `manifest.mjs`, `demo.mjs`).
- [x] **Step 3**: Build restrained editorial HTML/CSS UI (`index.html`, `styles/main.css`, `src/ui/app.mjs`) with accessible labels, clear empty/error states, 390px mobile responsiveness, and interactive synthetic demo presets.
- [x] **Step 4**: Implement Python static server (`tools/serve.py` on `127.0.0.1:3046`) and independent manifest verifier CLI (`tools/verify_manifest.py`).
- [x] **Step 5**: Write comprehensive Node (`node --test`) and Python (`unittest`) test suites covering all edge cases and known SHA-256 test vectors.
- [x] **Step 6**: Add `.github/workflows/ci.yml` and complete `README.md`, update checklist in `DESIGN.md`, and run all tests and size/branch checks.

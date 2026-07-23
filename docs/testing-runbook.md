# AI Airlock testing runbook

## Bundled semantic document scan

Status: tested on 2026-07-16

Purpose: Verify that the bundled Gemma 3 1B model classifies every document passage locally, merges semantic candidates with deterministic secret detection, and preserves the existing review/export safety checks.

Latest verification evidence:

- `npm run verify:assets`: passed; bundled model and runtime hashes matched.
- `npm test`: 9 passed, 0 failed, 1 intentionally skipped real-model test.
- `npm run test:model`: 1 passed, 0 failed using the bundled Gemma model.
- The local July 16 meeting transcript produced 120 bounded passages and 118 review candidates with `TEXT_BODY` and `SEMANTIC_CONTENT` both marked complete.
- The final DMG UI advanced through local model progress, showed the completed scan, and rendered all 118 review rows with hide selected by default.
- The mounted DMG app passed deep strict code-signature verification, preserved Electron framework symlinks, matched the pinned model SHA-256, and launched normally.
- Final DMG: `dist/AI-Airlock-0.2.0-arm64.dmg` (877 MB Finder size), SHA-256 `0855fdfcf3d9d9a93882d2ab382132e9c91b332ef668c90b4725092f6493bb1b`.

Role/account: No account. Run locally on an Apple Silicon Mac.

Safe actions:

- Run unit tests and the synthetic real-model fixture.
- Scan local TXT, Markdown, and text-only DOCX files.
- Review findings without exporting.
- Export only to a new disposable filename when testing the final verification path.

Unsafe actions:

- Do not use documents containing live credentials as casual test fixtures.
- Do not overwrite or move the source document. The app blocks same-path export, but tests should still use a separate destination.
- Do not copy private transcript text into committed fixtures or saved test output.

Verification steps:

1. Run `npm run verify:assets`.
2. Run `npm test` for deterministic segmentation, schema, fail-closed, overlap, and job-service coverage.
3. Run `npm run test:model` to load the bundled model and evaluate `test/fixtures/semantic-cases.json`.
4. Run `node scripts/evaluate-file.cjs "/absolute/path/to/document.txt"` for a real local file. Add `--samples` only when terminal output may safely contain source excerpts.
5. Run `npm run package:dir`, then open `dist/mac-arm64/AI Airlock.app` and confirm the Input window appears.
6. Scan a real file in the packaged app. Confirm scan progress advances through model verification, loading, and passage checks; then confirm semantic findings appear under Review.
7. Run `npm run package:mac` and mount the DMG. Drag the app to a disposable local Applications folder and perform the one-time macOS Open Anyway flow required by the current ad-hoc signature.

Cleanup:

- Quit AI Airlock so its loopback-only `llama-server` child process is stopped and model memory is released.
- Delete only disposable exported clean copies and removal notes created for the test.
- Build artifacts remain in `dist/` and can be regenerated.

Checkpoint seed data:

- `test/fixtures/semantic-cases.json` is synthetic, local-safe, cheap, and should remain stable.
- The July 16 meeting transcript is a local-only qualitative evaluation source. Reference it by absolute path; do not copy it into this project or package.

Known selector/flow lessons:

- The 1B model is reliable when each request asks for exactly one category/confidence decision. Multi-segment ID lists caused duplicate and omitted IDs and must not be reintroduced without a regression test.
- A malformed model response is retried once. A second invalid response must block the scan rather than fall back to rule-only detection.
- Model assets are outside `app.asar` under `process.resourcesPath`; packaged-path tests are required because development paths can pass while packaging paths fail.
- The July 16 transcript result is intentionally conservative: 118 of 120 passages require review. This proves coverage and workflow behavior, not acceptable precision. Build a labeled evaluation set before claiming the detector reduces review work.
- A locally mounted ad-hoc build launched during this run. Gatekeeper behavior for a newly downloaded, quarantined DMG still requires the documented Open Anyway flow until Developer ID signing and notarization are added.

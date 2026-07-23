# AI Airlock

AI Airlock creates a sanitized working copy of TXT, Markdown, or text-only DOCX material before it is used with an external AI tool. Structured-secret rules and a bundled Gemma 3 1B model run locally. The model proposes semantic passages for review; deterministic code applies approved replacements and verifies the exported copy.

## Local development

```bash
npm install
./scripts/fetch-bundled-assets.sh
npm start
```

The renderer is network-blocked. Gemma runs through a pinned `llama.cpp` process bound to a random loopback port with a per-process API key. The process is started for a scan and stopped after every passage has a decision.

## Verification

```bash
npm run verify:assets
npm test
npm run test:model
```

See `docs/testing-runbook.md` for real-file and packaged-app smoke tests.

## macOS build

```bash
npm run package:dir
npm run package:mac
```

The current build is Apple Silicon-only and ad-hoc signed. A downloaded build requires macOS **Open Anyway** approval. Replace `mac.identity: "-"` with the Developer ID release identity and add notarization credentials when the Apple developer account is ready.

## Pinned local model

- Gemma 3 1B instruction-tuned, `Q4_K_M` GGUF
- Model revision: `f9c28bcd85737ffc5aef028638d3341d49869c27`
- Model SHA-256: `8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135`
- llama.cpp: `b10050`

Gemma redistribution notice and terms are bundled under `resources/licenses/`.

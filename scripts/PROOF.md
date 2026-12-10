# Proof scripts

Two scripts that demonstrate the local model actually did the redaction, and
that it ran on this machine.

```
scripts/prove-local-model.cjs   the model ran, it ran locally, and it changed the result
scripts/prove-gui-path.cjs      the app's own export path produces a clean, redacted document
```

Neither reimplements the detector. Both drive the app's own modules, so a
failure in either is a failure in the app.

## Running them

By default they test the **installed app**, `/Applications/AI Airlock.app`,
because that is the code the user actually runs. The script extracts the
app's `app.asar` itself, so it tests the shipped bundle rather than a
checkout that might differ from it.

```bash
node scripts/prove-local-model.cjs /path/to/document.md "Term A:LABEL;Term B:LABEL"
node scripts/prove-gui-path.cjs    /path/to/document.md "Term A:LABEL;Term B:LABEL"
```

With `--repo` they test this checkout instead:

```bash
node scripts/prove-local-model.cjs /path/to/document.md "Term A:LABEL" --repo
```

`--repo` needs the bundled model and runtime to be present in `resources/`.
They are gitignored, so a fresh clone will not have them:

```bash
bash scripts/fetch-bundled-assets.sh
```

## What each one shows

**`prove-local-model.cjs`** answers three separate questions, because any one
of them alone is weak evidence.

1. *The model was reached.* Its raw completions are printed verbatim, along
   with the endpoint it was served on and the `lsof` output for the
   `llama-server` process. The socket is on `127.0.0.1`, which is what shows
   the document never left the machine.

2. *The model changed the outcome.* The same document is scanned a second time
   with the semantic pass switched off. The difference in finding counts and in
   sanitized length is then attributable to the model, not to the deterministic
   rules. On a real proposal this difference was large: the rules alone missed
   a percentage, a place name and a colloquial scope phrase.

3. *Nothing survived.* Every sensitive term is checked in the output, and the
   export is verified with the same `verifySanitizedOutput` the app uses.

**`prove-gui-path.cjs`** builds the app's real `JobService` — the same object
`src/main.cjs` instantiates — and calls the same two methods the GUI's IPC
handlers call: `analyzePath()` to scan, `prepareExport()` to export. It then
reports the export result the GUI would show and checks the output for leaks.

This is the path that used to fail with `OUTPUT_VERIFY_FAILED`, so it is the
one worth having a test for.

## Cost

Each script runs the model over the whole document in batches. On a document
of roughly forty thousand characters that is several minutes, and the model is
loaded from disk on the first run. The control run in
`prove-local-model.cjs` does not invoke the model at all, so it is fast.

## Why these are scripts and not unit tests

They need the real model and the real runtime, so they cannot run in CI and
they take minutes rather than milliseconds. They are proof, not regression
tests. The regression tests live in `test/` and cover the fixes these scripts
demonstrate: labelled protected terms, semicolon-delimited terms,
punctuation-only and connector-fragment filtering, count-based leak
verification, and the `--no-semantic` deterministic-only mode.

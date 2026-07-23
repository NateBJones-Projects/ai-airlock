#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL_DIR="$ROOT/resources/models"
RUNTIME_DIR="$ROOT/resources/runtime/macos-arm64"
DOWNLOAD_DIR="$ROOT/resources/runtime/.downloads"
MODEL_PATH="$MODEL_DIR/gemma-3-1b-it-Q4_K_M.gguf"
RUNTIME_ARCHIVE="$DOWNLOAD_DIR/llama-b10050-bin-macos-arm64.tar.gz"

MODEL_URL="https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/f9c28bcd85737ffc5aef028638d3341d49869c27/gemma-3-1b-it-Q4_K_M.gguf?download=true"
MODEL_SHA256="8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135"
RUNTIME_URL="https://github.com/ggml-org/llama.cpp/releases/download/b10050/llama-b10050-bin-macos-arm64.tar.gz"
RUNTIME_SHA256="0d73e5166ed76b27288af17df3d0b31379b983e54d9c2f7ba94f8f19be4a0fe2"

mkdir -p "$MODEL_DIR" "$RUNTIME_DIR" "$DOWNLOAD_DIR"

if [[ ! -f "$MODEL_PATH" ]] || [[ "$(shasum -a 256 "$MODEL_PATH" | awk '{print $1}')" != "$MODEL_SHA256" ]]; then
  curl -fL --retry 3 --continue-at - -o "$MODEL_PATH" "$MODEL_URL"
fi

if [[ ! -f "$RUNTIME_ARCHIVE" ]] || [[ "$(shasum -a 256 "$RUNTIME_ARCHIVE" | awk '{print $1}')" != "$RUNTIME_SHA256" ]]; then
  curl -fL --retry 3 -o "$RUNTIME_ARCHIVE" "$RUNTIME_URL"
fi

rm -rf "$RUNTIME_DIR"
mkdir -p "$RUNTIME_DIR"
tar -xzf "$RUNTIME_ARCHIVE" -C "$RUNTIME_DIR" --strip-components=1

node "$ROOT/scripts/verify-assets.cjs"

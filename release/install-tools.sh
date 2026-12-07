#!/bin/sh
# SPDX-License-Identifier: MIT OR Apache-2.0
set -eu
pins=$1
pin() { jq -r ".$1" "$pins"; }
rustup toolchain install "$(pin rust)" --profile minimal --component rust-docs --component rust-src --target wasm32-unknown-unknown
rustup default "$(pin rust)"
cargo install --locked wasm-bindgen-cli --version "$(pin wasmBindgen)"
cargo install --locked cargo-about --features cli --version "$(pin cargoAbout)"
cargo install --locked cargo-deny --version "$(pin cargoDeny)"
cargo install --locked resvg --version "$(pin resvg)"

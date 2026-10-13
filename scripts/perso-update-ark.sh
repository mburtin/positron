#!/usr/bin/env bash
#---------------------------------------------------------------------------------------------
#  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
#  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
#---------------------------------------------------------------------------------------------
# Personal: check out the Ark commit that Positron pins (the one set by the
# "Bump Ark" commits), build it, and install it into
# extensions/positron-r/resources/ark.
set -euo pipefail

cd "$(dirname "$0")/.."
ARK=extensions/positron-r/ark

# Fails, rather than discarding work, if the submodule has conflicting changes.
git submodule update --init -- "$ARK"
git -C "$ARK" fetch --quiet --tags origin

# Same version string as install-kernel.ts: <version>+<distance>.<short_sha>
version=$(sed -n 's/^version *= *"\([0-9.]*\)".*/\1/p' "$ARK/crates/ark/Cargo.toml" | head -n 1)
distance=$(git -C "$ARK" rev-list --count "$(git -C "$ARK" describe --tags --abbrev=0)..HEAD")
sha=$(git -C "$ARK" rev-parse --short=7 HEAD)

(cd "$ARK" && ARK_BUILD_VERSION="$version+$distance.$sha" cargo build --release)

# install-kernel prefers a debug build over a release one, so drop any leftover.
rm -f "$ARK/target/debug/ark"
npm --prefix extensions/positron-r run install-kernel

extensions/positron-r/resources/ark/ark --version

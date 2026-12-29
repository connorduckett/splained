#!/bin/zsh
# Publishes a new version. GitHub builds it, then every copy of SPLained offers the update.
# usage: scripts/release.sh 1.1.0 "What changed"
set -euo pipefail
cd "${0:A:h}/.."
V=${1:?usage: scripts/release.sh 1.1.0 \"What changed\"}; NOTES=${2:?describe what changed}
[[ $V =~ '^[0-9]+\.[0-9]+\.[0-9]+$' ]] || { echo "Version must look like 1.2.3"; exit 1; }
[[ -z $(git status --porcelain) ]] || { echo "Commit your changes first."; exit 1; }
git rev-parse "v$V" >/dev/null 2>&1 && { echo "v$V already exists"; exit 1; }
npm version "$V" --no-git-tag-version --allow-same-version >/dev/null
npm test
git diff --quiet || git commit -q -am "SPLained $V" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
git tag -a "v$V" -m "SPLained $V" -m "$NOTES"
git push origin HEAD "v$V"
echo "Building now: https://github.com/connorduckett/splained/actions"

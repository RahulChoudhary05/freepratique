#!/usr/bin/env bash
# Compares the lockfile of this commit with the one it is based on. Used by action.yml.
set -uo pipefail
VERSION=0.2.0
stop() { echo "::error title=FreePratique::$1"; exit 2; }

[[ $FAIL == wait || $FAIL == never ]] || stop 'The input "fail" must be "wait" or "never".'
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' || stop 'Node.js 22.13 or newer is needed. Add actions/setup-node before this step.'
if [[ -z $LOCKFILE ]]; then
  for f in package-lock.json npm-shrinkwrap.json pnpm-lock.yaml yarn.lock bun.lock; do [[ -f $f ]] && { LOCKFILE=$f; break; }; done
fi
[[ -n $LOCKFILE && -f $LOCKFILE ]] || stop 'No lockfile was found. Name it with the input "lockfile".'
[[ -n $BASE && $BASE != -* && ! $BASE =~ ^0+$ ]] || stop 'There is nothing to compare with. Name a branch or commit with the input "base".'

# A base that cannot be read is an error. Passing quietly would look like an answer.
git fetch --quiet --no-tags --depth=1 origin "$BASE" || stop 'The base could not be fetched from origin.'
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
if ! git cat-file -e "FETCH_HEAD:./$LOCKFILE" 2>/dev/null; then
  echo "::notice title=FreePratique::$LOCKFILE is new, so there is no older one to compare with."; exit 0
fi
git show "FETCH_HEAD:./$LOCKFILE" > "$work/old" || stop 'The older lockfile could not be read.'

cp -- "$LOCKFILE" "$work/new"
# Started in an empty folder, so that a file in the pull request cannot change which program or registry is used.
(cd "$work" && npx --yes --registry=https://registry.npmjs.org "freepratique@$VERSION" lock old new --markdown > summary.md)
code=$?
cat "$work/summary.md"
[[ -n ${GITHUB_STEP_SUMMARY:-} ]] && head -c 900000 "$work/summary.md" >> "$GITHUB_STEP_SUMMARY"
answer=$(sed -nE '1s/^### FreePratique: ([A-Z]+)$/\1/p' "$work/summary.md")
[[ -n ${GITHUB_OUTPUT:-} ]] && echo "answer=$answer" >> "$GITHUB_OUTPUT"
[[ $FAIL == never && -n $answer ]] && exit 0
exit "$code"

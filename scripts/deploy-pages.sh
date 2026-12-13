#!/usr/bin/env bash
# Deploy the web app to GitHub Pages via the gh-pages branch (legacy build).
#
# Why not the Actions workflow? Private-repo Actions jobs die at runner
# startup on this account (public repos work — diagnosed 2026-12-13);
# .github/workflows/deploy.yml is kept in the repo, disabled, for when
# that's fixed. Until then this script does what the workflow would do:
# build with the project-pages base path, stage the gitignored default
# skull, and force-push the dist to the orphan gh-pages branch (the
# Pages source: gh-pages, legacy build type).
#
# Usage: scripts/deploy-pages.sh   (from anywhere; run from the repo)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"
BASE="/draw_curve_on_skull/"

# 1. Stage the default skull BEFORE building: web/public/data/*.stl is
#    gitignored (15 MB); the identical file is tracked at the repo root.
mkdir -p web/public/data
[ -f web/public/data/skull.stl ] ||
  cp Sagittal_ver1_2.5mm_thick_rev2.stl web/public/data/skull.stl

# 2. Build with the project-pages base path (all asset URLs rebase under
#    the repo; index.html links are rebased by Vite, runtime asset paths
#    go through import.meta.env.BASE_URL).
echo "==> vite build --base=$BASE"
(cd web && pnpm exec vite build --base="$BASE")
touch web/dist/.nojekyll

# 3. Publish dist as the orphan gh-pages branch. A temp clone against the
#    GitHub remote keeps the working tree untouched.
URL="$(git remote get-url origin)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "==> publishing to gh-pages"
git clone -q --depth 1 --no-checkout "$URL" "$TMP/repo"
cd "$TMP/repo"
git checkout -q --orphan gh-pages
git read-tree --empty
cp -r "$REPO_ROOT/web/dist/." .
git add -A
git commit -qm "Deploy: Pages build $(date -u +%Y-%m-%dT%H:%MZ)"
git push -qf origin gh-pages

echo "==> live: https://andrecox.github.io/draw_curve_on_skull/"
#!/usr/bin/env bash
# Only a successful, trusted main workflow can advance the baseline. A failed
# upload or page leaves the last good comparison intact for the next attempt.
set -euo pipefail
base="repos/${GITHUB_REPOSITORY}/actions"
runs="$(gh api "$base/workflows/error-retention.yml/runs?branch=main&status=success&per_page=30")"
jq -e '.workflow_runs | type=="array"' <<<"$runs" >/dev/null
while read -r id attempt; do
  [[ -n "$id" ]] || continue
  [[ "$id" =~ ^[0-9]+$ && "$attempt" =~ ^[0-9]+$ ]]
  # A successful workflow with its monitor skipped by the kill switch has no snapshot.
  status="$(gh api "$base/runs/$id/attempts/$attempt/jobs" --jq '.jobs[]|select(.name=="error-retention")|.conclusion')"
  [[ "$status" != skipped ]] || continue
  [[ "$status" == success ]]
  gh run download "$id" --repo "$GITHUB_REPOSITORY" --name "retention-counts-v1-$attempt" --dir "$RUNNER_TEMP/prior"
  test -s "$RUNNER_TEMP/prior/retention.json"
  echo "Restored aggregate health from run $id"
  echo 'RETENTION_BOOTSTRAP=false' >> "$GITHUB_ENV"
  exit 0
done < <(jq -r --arg repo "$GITHUB_REPOSITORY" --arg self "$GITHUB_RUN_ID" '
  .workflow_runs[] | select(.head_repository.full_name==$repo and .head_branch=="main"
    and (.event=="workflow_dispatch" or .event=="schedule") and (.id|tostring)!=$self)
  | [.id,.run_attempt] | @tsv' <<<"$runs")
# Never re-seed silently if the search window is exhausted.
jq -e '.total_count < 30' <<<"$runs" >/dev/null
echo 'RETENTION_BOOTSTRAP=true' >> "$GITHUB_ENV"

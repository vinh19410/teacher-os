#!/usr/bin/env bash
# Tải các bản chụp đã mã hóa của một lần gộp thử từ những lượt chạy trước, theo mã lượt
# chạy trong BEFORE_RUN, MERGED_RUN và UNDONE_RUN. Biến rỗng thì bỏ qua.
#
#   bash scripts/download-merge-trial.sh <staging|prod> <thư mục đích>
set -euo pipefail

stage="$1"
folder="$2"
mkdir -p "$folder"

download() {
  local label="$1" run="$2"
  if [ -z "$run" ]; then
    return 0
  fi
  if ! [[ "$run" =~ ^[0-9]+$ ]]; then
    echo "::error::The run ID for '$label' must be a number."
    exit 1
  fi
  gh run download "$run" --repo "$GITHUB_REPOSITORY" \
    --name "merge-trial-$stage-$label-$run" --dir "$folder"
}

download before "${BEFORE_RUN:-}"
download merged "${MERGED_RUN:-}"
download undone "${UNDONE_RUN:-}"

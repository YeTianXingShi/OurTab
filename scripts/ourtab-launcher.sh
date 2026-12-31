#!/bin/sh
set -u

IMAGE_BIN="/usr/local/bin/ourtab"
DATA_DIR="${DATA_DIR:-/data}"
BIN_DIR="${DATA_DIR}/bin"
HOT_BIN="${BIN_DIR}/ourtab"
PREV_BIN="${BIN_DIR}/ourtab.prev"
MARKER="${BIN_DIR}/.just_updated"
EXIT_HOT_UPDATE=42

export OURTAB_LAUNCHER=1
mkdir -p "${BIN_DIR}"

# Compare two semver strings (v1.2.3 or 1.2.3). Returns 0 if $1 > $2, else 1.
semver_gt() {
  a=$(printf '%s' "$1" | sed 's/^[vV]//; s/[-+].*$//')
  b=$(printf '%s' "$2" | sed 's/^[vV]//; s/[-+].*$//')
  case "$a" in *[!0-9.]*|'') return 1 ;; esac
  case "$b" in *[!0-9.]*|'') return 1 ;; esac

  a1=$(printf '%s' "$a" | cut -d. -f1); a2=$(printf '%s' "$a" | cut -d. -f2); a3=$(printf '%s' "$a" | cut -d. -f3)
  b1=$(printf '%s' "$b" | cut -d. -f1); b2=$(printf '%s' "$b" | cut -d. -f2); b3=$(printf '%s' "$b" | cut -d. -f3)
  a1=${a1:-0}; a2=${a2:-0}; a3=${a3:-0}
  b1=${b1:-0}; b2=${b2:-0}; b3=${b3:-0}

  [ "$a1" -gt "$b1" ] && return 0
  [ "$a1" -lt "$b1" ] && return 1
  [ "$a2" -gt "$b2" ] && return 0
  [ "$a2" -lt "$b2" ] && return 1
  [ "$a3" -gt "$b3" ] && return 0
  return 1
}

# If the Docker image itself was upgraded to a newer release than the persisted hot binary,
# clear the older hot binary so the newer container image runs.
if [ -x "${HOT_BIN}" ] && [ -x "${IMAGE_BIN}" ]; then
  img_ver=$("${IMAGE_BIN}" --version 2>/dev/null || printf 'dev')
  hot_ver=$("${HOT_BIN}" --version 2>/dev/null || printf 'dev')
  if semver_gt "${img_ver}" "${hot_ver}"; then
    echo "[ourtab-launcher] Docker image (${img_ver}) is newer than hot binary (${hot_ver}); switching to image binary"
    rm -f "${HOT_BIN}" "${PREV_BIN}" "${MARKER}"
  fi
fi

child_pid=""
stopping=0

forward_signal() {
  stopping=1
  if [ -n "${child_pid}" ]; then
    kill -TERM "${child_pid}" 2>/dev/null || true
  fi
}

trap forward_signal TERM INT

while true; do
  if [ -x "${HOT_BIN}" ]; then
    ACTIVE_BIN="${HOT_BIN}"
  else
    ACTIVE_BIN="${IMAGE_BIN}"
  fi

  start_ts=$(date +%s)
  "${ACTIVE_BIN}" &
  child_pid=$!

  while true; do
    wait "${child_pid}"
    exit_code=$?
    if [ "${stopping}" -eq 1 ] && kill -0 "${child_pid}" 2>/dev/null; then
      continue
    fi
    break
  done
  child_pid=""

  if [ "${stopping}" -eq 1 ]; then
    exit 0
  fi

  if [ "${exit_code}" -eq "${EXIT_HOT_UPDATE}" ]; then
    echo "[ourtab-launcher] Hot update staged (exit ${EXIT_HOT_UPDATE}); restarting with updated binary..."
    continue
  fi

  if [ "${exit_code}" -eq 0 ]; then
    exit 0
  fi

  end_ts=$(date +%s)
  elapsed=$((end_ts - start_ts))

  # Automatic rollback if a freshly hot-updated binary crashes within 10 seconds
  if [ -f "${MARKER}" ] && [ "${elapsed}" -lt 10 ]; then
    echo "[ourtab-launcher] Newly updated binary crashed after ${elapsed}s (exit ${exit_code}); rolling back!"
    rm -f "${MARKER}"
    if [ -x "${PREV_BIN}" ]; then
      mv -f "${PREV_BIN}" "${HOT_BIN}"
    else
      rm -f "${HOT_BIN}"
    fi
    continue
  fi

  echo "[ourtab-launcher] OurTab exited unexpectedly with code ${exit_code}"
  exit "${exit_code}"
done

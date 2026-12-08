#!/usr/bin/env bash
# Thin WSL wrapper around open-tally.ps1. Copies the PowerShell module, the
# period TDL and the entry script into the Windows temp folder (Windows
# PowerShell refuses -File on \\wsl$ paths), optionally translates a /mnt
# data path, then runs it with the fixed Windows PowerShell 5.1 path.
#
#   ./open-tally.sh -DataPath 'F:\...\FY 25-26' -From 20250401 -To 20260331
#   ./open-tally.sh --self-test
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

ps="/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
if [ ! -x "$ps" ]; then
  if command -v powershell.exe >/dev/null 2>&1; then
    ps=$(command -v powershell.exe)
  else
    echo "ERROR=windows-powershell-not-found" >&2
    exit 1
  fi
fi

# Windows processes launched from WSL do not inherit the Linux environment; the
# credential variables must be listed in WSLENV to cross the interop boundary.
# They are shared by value, never on the command line or on disk.
export WSLENV="${WSLENV:+$WSLENV:}TALLY_USERNAME:TALLY_PASSWORD"

win_tmp=$("$ps" -NoProfile -Command '[Console]::Out.Write($env:TEMP)' | tr -d '\r')
if [ -z "$win_tmp" ]; then
  echo "ERROR=cannot-locate-windows-temp" >&2
  exit 1
fi
lin_tmp=$(wslpath -u "$win_tmp")

dest="$lin_tmp/tally-open"
mkdir -p "$dest"
cp "$here/TallyOpen.psm1" "$here/period-set.tdl" "$here/open-tally.ps1" "$here/self-test.ps1" "$dest/"

win_dest="${win_tmp%\\}\\tally-open"

if [ "${1:-}" = "--self-test" ]; then
  set +e
  "$ps" -NoProfile -ExecutionPolicy Bypass -File "$win_dest\\self-test.ps1" | tr -d '\r'
  rc=${PIPESTATUS[0]}
  set -e
  exit "$rc"
fi

# Translate a WSL data path into its Windows form; pass everything else through.
args=()
while [ $# -gt 0 ]; do
  if [ "$1" = "-DataPath" ] && [ $# -ge 2 ]; then
    args+=("-DataPath")
    val="$2"
    case "$val" in
      /mnt/*|/media/*|/home/*|/tmp/*) val=$(wslpath -w "$val") ;;
    esac
    args+=("$val")
    shift 2
    continue
  fi
  args+=("$1")
  shift
done

set +e
"$ps" -NoProfile -ExecutionPolicy Bypass -File "$win_dest\\open-tally.ps1" ${args[@]+"${args[@]}"} | tr -d '\r'
rc=${PIPESTATUS[0]}
set -e
exit "$rc"

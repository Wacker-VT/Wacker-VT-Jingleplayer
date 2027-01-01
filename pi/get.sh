#!/bin/bash
# Laedt die neueste veroeffentlichte Raspberry-Pi-Fassung von GitHub und installiert sie.
#   curl -fsSL https://raw.githubusercontent.com/Wacker-VT/Wacker-VT-Jingleplayer/main/pi/get.sh | sudo bash
# Bestimmte Version: ... | sudo bash -s v0.16.0
set -euo pipefail
REPO=Wacker-VT/Wacker-VT-Jingleplayer

fehler() { printf '\n\033[1;31mFehler: %s\033[0m\n' "$*" >&2; exit 1; }
main() {
  [ "$(id -u)" = 0 ] || fehler "Bitte mit sudo starten."
  [ "$(uname -m)" = aarch64 ] || fehler "Es wird Raspberry Pi OS mit 64 Bit gebraucht (gefunden: $(uname -m))."
  local url="https://api.github.com/repos/$REPO/releases/latest" tag="${1:-}" json zip sums tmp name
  if [ -n "$tag" ]; then
    [[ "$tag" =~ ^v[0-9][0-9A-Za-z.-]*$ ]] || fehler "Die Version muss so aussehen: v0.16.0"
    url="https://api.github.com/repos/$REPO/releases/tags/$tag"
  fi
  json="$(curl -fsSL "$url")" || fehler "GitHub ist nicht erreichbar oder die Version gibt es nicht. Hat der Pi Internet?"
  zip="$(grep -oE "https://github.com/$REPO/releases/download/[^\"]+/wvt-jingle-player-pi_v[^\"]+\.zip" <<<"$json" | head -1 || true)"
  sums="$(grep -oE "https://github.com/$REPO/releases/download/[^\"]+/SHA256SUMS\.txt" <<<"$json" | head -1 || true)"
  [ -n "$zip" ] && [ -n "$sums" ] || fehler "In dieser Version ist kein Paket für den Raspberry Pi enthalten."
  command -v unzip >/dev/null || { apt-get update; apt-get install -y unzip; }
  tmp="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT
  name="${zip##*/}"
  echo "Lade $name ..."
  curl -fL --progress-bar -o "$tmp/$name" "$zip"
  curl -fsSL -o "$tmp/summen" "$sums"
  (cd "$tmp" && grep -F "  $name" summen | tr -d '\r' | sha256sum -c --quiet -) || fehler "Die Datei wurde nicht richtig geladen. Bitte noch einmal versuchen."
  unzip -q "$tmp/$name" -d "$tmp/paket"
  bash "$tmp/paket/wvt-jingle-player-pi/pi/install.sh" </dev/null
}
main "$@"

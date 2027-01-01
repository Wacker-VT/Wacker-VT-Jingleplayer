#!/bin/bash
# Installiert oder aktualisiert den Wacker-VT Jingle Player auf dem Raspberry Pi.
#   sudo bash install.sh              installieren / aktualisieren (Tasten und Dateien bleiben)
#   sudo bash install.sh --entfernen  Programm entfernen (Tasten und Dateien bleiben)
set -euo pipefail

ZIEL=/opt/wvt-jingle-player
DATEN=/var/lib/wvt-jingle-player
DIENST=wvt-jingle-player
NUTZER=wvtjp
QUELLE="$(cd "$(dirname "$0")/.." && pwd)"

sag() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fehler() { printf '\n\033[1;31mFehler: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fehler "Bitte mit sudo starten: sudo bash install.sh"

if [ "${1:-}" = "--entfernen" ]; then
  systemctl disable --now "$DIENST" 2>/dev/null || true
  rm -f "/etc/systemd/system/$DIENST.service" "/etc/sudoers.d/$DIENST" /etc/udev/rules.d/60-wvt-streamdeck.rules
  systemctl daemon-reload
  systemctl enable getty@tty1.service 2>/dev/null || true
  rm -rf "$ZIEL"
  sag "Entfernt. Tasten und Audiodateien liegen weiter in $DATEN."
  exit 0
fi

[ -f "$QUELLE/pi/main.js" ] || fehler "Das Paket ist unvollständig. Bitte neu entpacken."
[ "$(uname -m)" = aarch64 ] || [ "${WVT_JEDE_CPU:-}" = 1 ] || fehler "Es wird Raspberry Pi OS mit 64 Bit gebraucht (gefunden: $(uname -m))."

sag "1/4 Benötigte Programme installieren (dauert beim ersten Mal einige Minuten)"
export DEBIAN_FRONTEND=noninteractive
PAKETE="nodejs ffmpeg alsa-utils gcc libc6-dev libasound2-dev avahi-daemon sudo kbd iputils-arping libusb-1.0-0 libudev1"
FEHLT=""
for p in $PAKETE; do dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q '^install ok installed' || FEHLT="$FEHLT $p"; done
if [ -n "$FEHLT" ]; then
  apt-get update
  # shellcheck disable=SC2086
  apt-get install -y --no-install-recommends $FEHLT || fehler "Diese Programme ließen sich nicht laden:$FEHLT. Hat der Pi Internet?"
else
  echo "Schon alles vorhanden, kein Internet nötig."
fi
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || fehler "Node.js ist zu alt ($(node -v)). Bitte Raspberry Pi OS auf Basis von Debian 12 oder neuer verwenden."

sag "2/4 Tonausgabe übersetzen"
HELFER="$(mktemp)"
gcc -O2 -Wall -o "$HELFER" "$QUELLE/pi/alsa-out.c" -lasound || fehler "Die Tonausgabe ließ sich nicht übersetzen."

sag "3/4 Programm einrichten"
systemctl stop "$DIENST" 2>/dev/null || true
id "$NUTZER" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$DATEN" --shell /usr/sbin/nologin "$NUTZER"
if [ "$QUELLE" != "$ZIEL" ]; then
  rm -rf "$ZIEL.neu"
  mkdir -p "$ZIEL.neu"
  cp -r "$QUELLE/app" "$QUELLE/src" "$QUELLE/pi" "$QUELLE/assets" "$QUELLE/package.json" "$QUELLE/CHANGELOG.md" "$QUELLE/LICENSE" "$QUELLE/NOTICE.md" "$QUELLE/THIRD-PARTY-LICENSES.txt" "$ZIEL.neu/"
  rm -rf "$ZIEL.weg"
  [ ! -e "$ZIEL" ] || mv "$ZIEL" "$ZIEL.weg"
  mv "$ZIEL.neu" "$ZIEL"
  sync
  rm -rf "$ZIEL.weg"
fi
install -m 755 "$HELFER" "$ZIEL/pi/alsa-out"
rm -f "$HELFER"
chown -R root:root "$ZIEL"
chmod -R u=rwX,go=rX "$ZIEL"
chmod 755 "$ZIEL/pi/netz.sh" "$ZIEL/pi/update.sh"
mkdir -p "$DATEN"
chown -R "$NUTZER:$NUTZER" "$DATEN"

# Stream Deck ohne Systemrechte ansprechen
printf 'KERNEL=="hidraw*", ATTRS{idVendor}=="0fd9", MODE="0660", GROUP="%s"\n' "$NUTZER" > /etc/udev/rules.d/60-wvt-streamdeck.rules
udevadm control --reload 2>/dev/null && udevadm trigger --subsystem-match=hidraw 2>/dev/null || true

# Der Dienst darf nur neu starten, herunterfahren, die IP-Adresse umstellen und unterschriebene Updates einspielen
printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl reboot, /usr/bin/systemctl poweroff, %s/pi/netz.sh, %s/pi/update.sh\n' "$NUTZER" "$ZIEL" "$ZIEL" > "/etc/sudoers.d/$DIENST"
chmod 440 "/etc/sudoers.d/$DIENST"
visudo -cf "/etc/sudoers.d/$DIENST" >/dev/null || { rm -f "/etc/sudoers.d/$DIENST"; fehler "Die Rechte für Neustart und Herunterfahren ließen sich nicht einrichten."; }

sag "4/4 Autostart einrichten"
install -m 644 "$ZIEL/pi/$DIENST.service" "/etc/systemd/system/$DIENST.service"
systemctl daemon-reload
# Bildschirm 1 zeigt die Adresse; anmelden geht weiter über SSH oder mit Strg+Alt+F2
systemctl disable --now getty@tty1.service 2>/dev/null || true
systemctl enable --now avahi-daemon 2>/dev/null || true
systemctl enable "$DIENST"
systemctl restart "$DIENST"

PORT="$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).settings.webPort||61090)}catch(e){console.log(61090)}' "$DATEN/config.json")"
for _ in $(seq 1 30); do
  if node -e 'fetch("http://127.0.0.1:'"$PORT"'/api/pi").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' 2>/dev/null; then
    sag "Fertig. Der Player läuft. Im Browser öffnen:"
    echo "   http://$(hostname).local"
    for ip in $(hostname -I); do case "$ip" in *:*) ;; *) echo "   http://$ip:$PORT" ;; esac; done
    echo
    exit 0
  fi
  sleep 1
done
journalctl -u "$DIENST" -n 30 --no-pager || true
fehler "Der Player antwortet nicht. Bitte die Zeilen oben kopieren und schicken."

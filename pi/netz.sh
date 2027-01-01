#!/bin/bash
# Aendert die IPv4-Adresse ueber NetworkManager, mit Rueckfall auf die alten Werte. Laeuft mit Systemrechten und nimmt
# deshalb nur streng gepruefte Werte an.
#   netz.sh frei <geraet> <ip>                         0 = frei, 3 = belegt
#   netz.sh set <geraet> auto
#   netz.sh set <geraet> manual <ip/laenge> <gateway|-> <dns,dns|->
#   netz.sh behalten | zurueck | offen                 "offen" gibt Restsekunden und Geraet aus (0 = nichts offen)
set -uo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin
ABLAGE=/var/lib/wvt-jingle-player-netz
ALT="$ABLAGE/alt"
UHR=wvt-netz-zurueck
FRIST=120
NAME=
umask 077
IP='([0-9]{1,3}\.){3}[0-9]{1,3}'
pruef() { [[ "$1" =~ ^$2$ ]] || { echo "ungueltig" >&2; exit 2; }; }
jetzt() { cut -d. -f1 /proc/uptime; }

uhr_aus() { systemctl stop "$UHR.timer" 2>/dev/null; systemctl reset-failed "$UHR.service" 2>/dev/null; true; }
uhr_an() { uhr_aus; systemd-run --quiet --collect --unit="$UHR" --on-active="$1" --timer-property=AccuracySec=1s "$(readlink -f "$0")" zurueck; }
verbindung() { # aktive Verbindung des Geraets, sonst die gemerkte (Kennung oder Name)
  local u; u="$(nmcli -e no -g GENERAL.CON-UUID device show "$1" 2>/dev/null | head -1)"
  if [ -z "$u" ] || [ "$u" = "--" ]; then
    for u in "${2:-}" "${3:-}" ""; do [ -n "$u" ] && nmcli connection show "$u" >/dev/null 2>&1 && break; done
  fi
  echo "$u"
}
stelle() { # geraet verbindung methode adressen gateway dns
  nmcli connection modify "$2" ipv4.method "$3" ipv4.addresses "$4" ipv4.gateway "$5" ipv4.dns "$6" || return 1
  # Unter Debian 13 kann NetworkManager die Verbindung dabei neu anlegen: danach neu nachsehen
  local u; u="$(verbindung "$1" "$2" "$NAME")"
  nmcli --wait 40 connection up "${u:-$2}" ifname "$1" >/dev/null
}
zurueck() {
  [ -f "$ALT" ] || return 0
  mapfile -t Z < "$ALT" # geraet kennung name methode adressen gateway dns start frist
  NAME="${Z[2]}"
  local u r; u="$(verbindung "${Z[0]}" "${Z[1]}" "${Z[2]}")"
  stelle "${Z[0]}" "${u:-${Z[1]}}" "${Z[3]}" "${Z[4]}" "${Z[5]}" "${Z[6]}"; r=$?
  rm -f "$ALT"
  return $r
}

case "${1:-}" in
  frei)
    pruef "${2:-}" '[a-z][a-z0-9]{1,14}'; pruef "${3:-}" "$IP"
    ip -4 -o addr show | grep -qF " $3/" && exit 0 # eigene Adresse
    command -v arping >/dev/null || exit 0
    arping -q -D -I "$2" -c 2 -w 3 "$3" >/dev/null 2>&1; [ $? = 1 ] && exit 3
    exit 0 ;;
  set)
    G="${2:-}"; pruef "$G" '[a-z][a-z0-9]{1,14}'; pruef "${3:-}" '(auto|manual)'
    A=; W=; D=
    if [ "$3" = manual ]; then
      pruef "${4:-}" "$IP/[0-9]{1,2}"; A="$4"
      pruef "${5:-}" "(-|$IP)"; [ "$5" = - ] || W="$5"
      pruef "${6:-}" "(-|$IP(,$IP){0,2})"; [ "$6" = - ] || D="$6"
    fi
    mkdir -p "$ABLAGE"
    exec 9>"$ABLAGE/sperre"; flock -n 9 || { echo "laeuft schon" >&2; exit 4; }
    [ -f "$ALT" ] && { echo "noch offen" >&2; exit 4; }
    U="$(verbindung "$G")"; [ -n "$U" ] || { echo "keine Verbindung" >&2; exit 5; }
    feld() { nmcli -e no -g "$1" connection show "$U" | head -1; }
    NAME="$(feld connection.id)"
    M="$(feld ipv4.method)"
    printf '%s\n' "$G" "$U" "$NAME" "${M:-auto}" "$(feld ipv4.addresses)" "$(feld ipv4.gateway)" "$(feld ipv4.dns)" "$(cat /proc/sys/kernel/random/boot_id)" "$(( $(jetzt) + 180 ))" > "$ALT"
    uhr_an 180 || { rm -f "$ALT"; echo "kein Rueckfall moeglich" >&2; exit 6; }
    if stelle "$G" "$U" "$3" "$A" "$W" "$D"; then
      sed -i '$d' "$ALT"; echo "$(( $(jetzt) + FRIST ))" >> "$ALT"
      uhr_an "$FRIST"
    else
      uhr_aus; zurueck; echo "nicht uebernommen" >&2; exit 7
    fi ;;
  behalten) uhr_aus; rm -f "$ALT" ;;
  zurueck) uhr_aus; zurueck ;;
  offen)
    [ -f "$ALT" ] || { echo 0; exit 0; }
    mapfile -t Z < "$ALT"
    R=$(( ${Z[8]:-0} - $(jetzt) ))
    # nach einem Neustart oder wenn die Frist vorbei ist: alte Werte herstellen
    if [ "${Z[7]:-}" != "$(cat /proc/sys/kernel/random/boot_id)" ] || [ "$R" -le -5 ]; then uhr_aus; zurueck; echo 0; else echo "$(( R > 1 ? R : 1 )) ${Z[0]}"; fi ;;
  *) echo "Aufruf?" >&2; exit 2 ;;
esac

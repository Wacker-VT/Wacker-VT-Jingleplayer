#!/bin/sh
# Huelle fuer pi/update-root.js, damit sudo genau dieses eine Programm erlaubt.
exec /usr/bin/node "$(dirname "$(readlink -f "$0")")/update-root.js" "$1"

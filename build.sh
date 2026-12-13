#!/bin/sh
# Buduje searchlistview.xpi z plików wtyczki.
cd "$(dirname "$0")" || exit 1
rm -f searchlistview.xpi
zip -q -r searchlistview.xpi manifest.json background.js options.html options.js logo-icon.svg api LICENSE
echo "Gotowe: searchlistview.xpi"

# Wacker-VT Jingle Player 0.18.0

Jingle- und Effekt-Player für Veranstaltungen, für Windows und für Raspberry Pi. Freie Software unter der GPLv3.

**Download:** [Neueste Version](https://github.com/Wacker-VT/Wacker-VT-Jingleplayer/releases/latest) – `WVT-Jingle-Player-portable_vX.Y.Z.exe` (portabel, keine Installation), `WVT-Jingle-Player-Handbuch_vX.Y.Z.pdf`, `wvt-jingle-player-pi_vX.Y.Z.zip` (Update-Paket für Raspberry Pi), `SHA256SUMS.txt` zur Prüfung der Dateien. `X.Y.Z` steht für die Version.

Das Companion-Modul dazu: https://github.com/Wacker-VT/companion-module-wackervt-jingleplayer

**Raspberry Pi:** [Installationsanleitung](docs/RASPBERRY-PI.md) · [Installation guide (English)](docs/RASPBERRY-PI.en.md)

**Kompatibilität:** Windows 10/11 (64 Bit). Ausgabe über die Windows-Geräte oder per ASIO®-Treiber (mehrkanalig). Raspberry Pi 4 mit Raspberry Pi OS Lite (64 Bit). Companion-Modul ab Version 0.2.0 passt zum Player ab 0.11.0, dB-Werte ab Modul 0.2.2.

## Bedienung
- **Bearbeiten** einschalten, dann Audiodateien auf leere Felder ziehen oder ein leeres Feld anklicken.
- **Lautheit angleichen:** Der Player misst die Buttons und trägt die Korrektur in „Lautstärke (dB)“ ein (Einstellungen → Medien, Ziel −23 LUFS; im Editor pro Button). Die Dateien bleiben unverändert.
- **Fehlende Dateien:** Einstellungen → Medien → „Fehlende Dateien suchen …“ sucht in einem gewählten Ordner samt Unterordnern.
- Button anklicken (im Bearbeiten-Modus) öffnet den Editor.
- **Mehrere Buttons gemeinsam ändern:** im Bearbeiten-Modus „Mehrere auswählen“, Buttons anklicken (auch Strg- oder Umschalt-Klick), dann „Einstellungen ändern …“. Die letzte gemeinsame Änderung lässt sich zurücknehmen.
- **Panic** stoppt alles sofort (Buttons und Playlist). **Stop all jingles** blendet alle Jingle-Buttons aus (Zeit in den Einstellungen), die Playlist läuft weiter. Im Netzwerk: `http://<Rechner-IP>:61090/control`.

## Steuerung per TCP (Port 61012, Textzeilen mit CRLF)
`PLAY <id>` · `STOP <id> [sek]` · `TOGGLE <id>` · `EXIT <id>` (aus dem Loop-Bereich auslaufen) · `PANIC` (alles sofort) · `STOPALL [sek]` (Jingles ausblenden) · `MASTER -12dB` (0 bis −60, `-inf` = stumm) · `MASTER STEP -3dB` · `MASTER DB` (abfragen) · `MASTER 0-100` (Pegel in Prozent, 100 = 0 dB) · `BANK <nr|name|NEXT|PREV>` · `BUTTONS` · `STATE` · `UPDATES ON|OFF` · `VERSION`

Playlist: `PLAYLIST PLAY [nr]` · `PLAYLIST PAUSE|TOGGLE|STOP|NEXT|PREV` · `PLAYLIST TRACK <nr>` · `PLAYLIST SELECT <nr|name>` · `PLAYLIST VOLUME …` (wie `MASTER`) · `PLAYLIST REPEAT OFF|ALL|ONE` · `PLAYLIST SHUFFLE ON|OFF|TOGGLE` · `PLAYLIST MODE SINGLE|CONTINUOUS|TOGGLE` · `PLAYLISTS`

`<id>` ist die ID des Buttons (im Editor kopierbar) oder `bank/zeile/spalte`, z. B. `1/1/3` (Bank 1, Zeile 1 von oben, Spalte 3 von links).

Alle Befehle, Ports und Beispiele zeigt das Programm selbst unter Einstellungen → Info. Zurücksetzen auf Werkseinstellungen: Einstellungen → Allgemein (fragt vorher nach einer Sicherung; die Sprache bleibt).

## UDP und OSC
- **UDP** (Port 61013): dieselben Textbefehle wie bei TCP, ein Befehl pro Zeile, mehrere Zeilen pro Datagramm möglich, keine Antwort.
- **OSC** (Port 8010, UDP): die Adresse ist der Befehl. `/play/gong` · `/play/1/2/3` · `/stop/gong 1.5` · `/toggle/…` · `/fadeout/…` · `/exit/…` · `/panic` · `/stopall [sek]` · `/master "-12dB"` · `/master/step -3` · `/master 80` · `/bank/2` · `/playlist/next` · `/playlist/repeat/all` · `/playlist/play 3`. Zahlen ohne dB sind Prozent bzw. Sekunden wie bei TCP.
- Ports einstellbar unter Einstellungen → Weboberfläche (Änderung nach Neustart).

Die Konfiguration liegt unter `%APPDATA%\wvt-jingle-player\config.json`. Zum Sichern oder für einen Rechnerwechsel: Einstellungen → Allgemein → Sicherung (Datei `.wvtjp`, ZIP-Archiv, optional mit Audiodateien).


## ASIO (ab 0.4.0)
Für die ASIO-Ausgabe müssen nur die ASIO-Treiber des Audio-Interfaces vorhanden sein. Auf dem Zielrechner wird sonst nichts installiert; der ASIO-Kern steckt in der EXE.


## Lizenz und Haftung
Wacker-VT Jingle Player, Copyright (C) Stefan Wacker (Wacker Veranstaltungstechnik).
Dieses Programm ist freie Software unter der **GNU General Public License, Version 3** (Datei `LICENSE`). Weitergabe und Änderung sind unter den Bedingungen der GPLv3 erlaubt, abgeleitete Programme müssen ebenfalls unter der GPLv3 stehen und ihren Quellcode bereitstellen.

Die Software ist kostenlos und befindet sich in Entwicklung. Sie ist nicht für sicherheitskritische Anwendungen vorgesehen; bitte vor jedem Einsatz ausführlich testen. Die Haftung ist auf Vorsatz und grobe Fahrlässigkeit sowie auf Schäden an Leben, Körper und Gesundheit und auf zwingende gesetzliche Fälle beschränkt. Für abgespielte Inhalte, auch urheberrechtlich (z. B. GEMA-pflichtige Musik), sind die Nutzer selbst verantwortlich; es werden keine Audioinhalte Dritter mitgeliefert.

*English:* Free software under the GNU GPL version 3 (file `LICENSE`). Free of charge, in development, not for safety-critical use – test thoroughly before every use. Liability is limited to intent and gross negligence, injury to life, body or health, and cases required by mandatory law. Users are responsible for the content they play, including copyright; no third-party audio is included.

Name und Logo „Wacker Veranstaltungstechnik“ sowie das Programm-Icon (Ordner `assets/branding`) sind von dieser Lizenz nicht umfasst, siehe `assets/branding/BRANDING-NOTICE.md`.

<img src="assets/asio-compatible-logo.png" alt="ASIO Compatible" width="70"/>

ASIO is a registered trademark of Steinberg Media Technologies GmbH. Raspberry Pi is a trademark of Raspberry Pi Ltd. Elgato und Stream Deck sind Marken ihrer jeweiligen Inhaber.

Fremdbausteine und ihre Lizenzen: `THIRD-PARTY-LICENSES.txt` (beim Release-Build aus den echten Paketen erzeugt) und `NOTICE.md`, für die Raspberry-Pi-Fassung zusätzlich `pi/THIRD-PARTY-PI.txt`.

## Updates
Der Player prüft nie von selbst auf Updates. Unter Einstellungen → Info gibt es die Schaltfläche „Nach Updates suchen“; sie fragt nur auf Knopfdruck die öffentliche GitHub-Release-Seite ab. Auf dem Raspberry Pi steht sie unter Einstellungen → System → Software und installiert das Update auf Wunsch gleich mit.

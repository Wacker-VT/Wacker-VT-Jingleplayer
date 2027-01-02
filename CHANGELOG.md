# Änderungen

## 0.18.1 – 02.01.2027
- Neues Programm-Icon
- Name des Ausgangs unter dem Pegelmeter

## 0.18.0 – 02.01.2027
- Pegelmeter unter dem Master-Regler
- Windows: Pegel je Ausgang einzeln anzeigen
- Meldung, wenn Buttons die Ziel-Lautheit nicht erreichen
- Raspberry Pi: „Herunterfahren“ auch unter „Allgemein“

## 0.17.0 – 01.01.2027
- Einstellungen neu sortiert
- Raspberry Pi: Verlauf von Prozessor und Arbeitsspeicher
- Raspberry Pi: mehr Angaben zu Netzwerk und Tonformat
- Raspberry Pi: Warnung bei Fehlern der Speicherkarte

## 0.16.0 – 01.01.2027
- Jetzt auch als Version für Raspberry Pi 4
- Lautstärke in dB statt Prozent
- Neue Befehle `MASTER -12dB`, `MASTER STEP -3dB`, `MASTER DB`, auch für `PLAYLIST VOLUME`
- Ladekreis auf Tasten, die noch nicht bereit sind

## 0.15.0 – 31.12.2026
- Mehrere Tasten gemeinsam ändern
- Fortschrittsbalken auch bei Loops, Loop-Bereich markiert
- Lautstärke wirkt schon beim Ziehen
- Loop-Vorschläge nur zwischen Start und Ende, mehr Vorschläge
- Behoben: Taste ließ sich nach Wechsel zwischen Windows und ASIO nicht stoppen

## 0.14.1 – 30.12.2026
- Behoben: lautes Störgeräusch bei ASIO
- ASIO-Protokoll speichern (Einstellungen → Info)

## 0.14.0 – 21.12.2026
- Bewegte Balken am Reiter, solange dort etwas läuft
- „Nach Updates suchen“ (Einstellungen → Info)
- Lizenz und Haftung unter Einstellungen → Info

## 0.13.0 – 20.12.2026
- Lizenz: GPLv3
- ASIO wieder enthalten

## 0.12.0 – 20.12.2026
- ASIO entfernt

## 0.11.1 – 23.11.2026
- Fehlende Dateien: Playlist wird mitgeprüft
- Medienordner: Unterordner `Jingles` und `Playlist`

## 0.11.0 – 23.11.2026
- Playlist: beide Titel bei Überblendung markiert
- Überblendung ab Werk 0 Sekunden
- Handbuch aktualisiert

## 0.10.5 – 23.11.2026
- Playlist: Titel bleibt nach Stopp markiert

## 0.10.4 – 23.11.2026
- Playlist: Klick wählt den Titel nur aus
- Playlist: Position per Maus ändern
- Rückfrage beim Wechsel der Playlist während der Wiedergabe
- Neue Befehle `PLAYLIST PICK`, `PLAYLIST SEEK`

## 0.10.3 – 23.11.2026
- Neue Webseite `/playlist`
- `/bank/N`: ohne Master-Regler
- Master-Regler folgt Änderungen von außen

## 0.10.2 – 23.11.2026
- `/bank/N`: „STOP ALL JINGLES“ nur für diese Bank
- `/bank/N`: ohne Panic, Einstellungen und Bearbeiten
- Versionsnummer im Startbild

## 0.10.1 – 23.11.2026
- Genutzte Dateien in den Medienordner kopieren
- Speichern und Entfernen oben im Tasten-Editor
- Umbenennen und neue Ordner im Browser
- Behoben: falsche Warnung „Es läuft noch Ton“

## 0.10.0 – 22.11.2026
- Medienordner mit Dateiverwaltung
- Dateien über den Browser hochladen
- Neue Dateien automatisch in den Medienordner kopieren (einstellbar)

## 0.9.3 – 17.11.2026
- Änderungsprotokoll im Programm
- Behoben: falsche Warnung beim Beenden nach dem Vorhören

## 0.9.2 – 17.11.2026
- Vorhören stoppt beim Schließen des Editors

## 0.9.1 – 17.11.2026
- Ladefenster erscheint früher
- Startbild beim Entpacken

## 0.9.0 – 17.11.2026
- Ladefenster beim Start
- Lautheit: Wert steht direkt in „Lautstärke (dB)“
- Alle Tasten auf einmal angleichen
- Messwerte werden gespeichert
- Fehlende Dateien suchen
- Konfiguration laden: Ablageort der Audiodateien wählbar
- `BUTTONS` ohne `normalize`

## 0.8.0 – 16.11.2026
- Lautheit angleichen (Ziel −23 LUFS)
- Nachfrage beim Hinzufügen von Dateien
- Hinweis beim ersten Start
- `BUTTONS` mit `lufs`

## 0.7.2 – 12.11.2026
- Behoben: Scrollbalken und springende Ansicht

## 0.7.1 – 12.11.2026
- `PANIC` stoppt alles sofort, auch die Playlist
- `STOPALL` blendet nur die Jingles aus
- Neuer Knopf „STOP ALL JINGLES“

## 0.7.0
- Zurücksetzen auf Werkseinstellungen
- Info-Reiter mit Adressen, Ports und Befehlen

## 0.6.1
- Steuerung per UDP und OSC
- Tasten per `Bank/Zeile/Spalte` ansprechen
- Entfallen: altes Format `bank/position`
- Bänke direkt in der Liste ändern
- Sprache nur noch in den Einstellungen

## 0.6.0
- Playlist: Einzelmodus
- Playlist: Bearbeiten ohne Bearbeiten-Modus
- Playlist: Titel per Ziehen sortieren

## 0.5.0
- Playlist für Hintergrundmusik
- Ducking
- ASIO: Gerät und Kanäle getrennt wählbar, auch Mono
- Anzeige der aktiven Ausgänge
- Tasten zwischen Bänken ziehen
- Bänke löschen
- Konfiguration speichern und laden (`.wvtjp`)
- Einstellungen in Reitern

## 0.4.1
- Behoben: Programm lief nach dem Schließen weiter
- Warnung beim Schließen, wenn noch Ton läuft

## 0.4.0
- ASIO-Ausgabe
- Web-Freigabe je Bank mit eigenem Link
- QR-Code für Weblinks
- Rechtsklick öffnet die Tasten-Einstellungen
- Größere Knöpfe auf den Tasten

## 0.3.0
- Ausgabegerät je Taste und Gruppe
- Eigener Vorhör-Ausgang
- Vorhören mit Position in der Wellenform
- Gruppen verwalten

## 0.2.0
- Start- und Endpunkt je Taste
- Loop-Bereich mit Vorschlägen
- Andere Tasten stoppen (Gruppe, Bank, alle)
- Neues Programm-Icon

## 0.1.1
- Stop-Knopf auf laufenden Tasten
- Weicheres Ausblenden

## 0.1.0
- Erste Version

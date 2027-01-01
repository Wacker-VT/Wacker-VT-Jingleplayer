# Änderungen

## 0.16.0 – 01.01.2027
- **Der Player läuft jetzt auch auf einem Raspberry Pi 4**, ohne Bildschirm und Tastatur. Bedient wird er im Browser, auch die Audiodateien werden dort hochgeladen und verwaltet. Installation: [Anleitung](https://github.com/Wacker-VT/Wacker-VT-Jingleplayer/blob/main/docs/RASPBERRY-PI.md).
  - Ton über USB-Soundkarte, Klinke oder HDMI. Vorhören im Browser, über den Raspberry Pi oder eine eigene Soundkarte.
  - Stream Deck direkt am USB-Anschluss: 15 und 32 Tasten sowie Stream Deck +.
  - Neuer Reiter „System“ mit Zustand, IP-Adresse (automatisch oder fest), Update, Neustart und Herunterfahren.
  - Sicherungen lassen sich zwischen Windows und Raspberry Pi austauschen.
- **Lautstärke in dB:** Master und Playlist zeigen 0 bis −60 dB, ganz unten stumm. Die Regler arbeiten wie am Mischpult: oben fein, unten schnell leiser. Gespeicherte Einstellungen klingen unverändert.
- **Fernsteuerung in dB:** neue Befehle `MASTER -12dB`, `MASTER STEP -3dB` und `MASTER DB`, ebenso für `PLAYLIST VOLUME`. Die bisherigen Prozentwerte gelten weiter. Dazu passt das Companion-Modul 0.2.2.
- Der „Listen-Player“ heißt jetzt **Playlist**.
- Tasten, deren Datei noch geladen wird, sind blass und zeigen einen drehenden Kreis.

## 0.15.0 – 31.12.2026
- **Mehrere Tasten gemeinsam ändern:** Im Bearbeiten-Modus „Mehrere auswählen“ drücken (oder Strg- bzw. Umschalt-Klick), Tasten anklicken und Farbe, Lautstärke, Ein- und Ausblenden, Wiederholen, „Erneut drücken“, Ausgang, Ducking, Gruppe oder „Andere Tasten stoppen“ für alle zugleich ändern. Geändert wird nur, was eingestellt wird. Die Lautstärke lässt sich auch um einen Betrag anheben oder absenken. Die letzte Änderung kann rückgängig gemacht werden; ausgewählte Tasten lassen sich zusammen entfernen.
- **Fortschrittsbalken auch bei Loops:** Der Loop-Bereich ist mit zwei gelben Linien markiert, der Balken springt dazwischen. Nach dem Verlassen des Loops verschwinden die Linien.
- **Lautstärke beim Ziehen:** Master und Playlist-Lautstärke wirken schon während der Bewegung.
- **Loop vorschlagen** sucht nur noch zwischen Start und Ende, zeigt bis zu 5 Vorschläge und mit „Weitere Vorschläge“ die nächsten. Der Startpunkt bleibt beim Übernehmen unverändert.
- Tasten-Editor: Die Zeile mit „Vorhören“ springt nicht mehr.
- Behoben: Wurde der Ausgang einer laufenden Taste zwischen Windows und ASIO gewechselt, ließ sie sich danach nur noch mit Panic stoppen.

## 0.14.1 – 30.12.2026
- **ASIO: lautes, anschwellendes Störgeräusch behoben.** Bei Ausgabe über ASIO wurde der Audiopuffer vor jedem Block nur zu einem Viertel geleert; der Ton schaukelte sich auf und blieb auch nach dem Stopp stehen. Betroffen waren Tasten, Playlist und Vorhören mit ASIO-Ausgang.
- Einstellungen → Info: „ASIO-Protokoll speichern“ (nur auf Knopfdruck).

## 0.14.0 – 21.12.2026
- **Bewegte Balken an den Reitern:** Vor dem Namen einer Bank erscheinen drei Balken, solange dort eine Taste spielt; beim Reiter „Playlist“ während der Wiedergabe (bei Pause grau und stehend). Bei „Animationen reduzieren“ in Windows stehen sie still.
- ASIO-Logo kleiner; „ASIO®“ mit Registrierungszeichen bei der ersten Nennung (Steinberg-Richtlinien).
- **Nach Updates suchen:** neue Schaltfläche unter Einstellungen → Info. Sie fragt nur auf Knopfdruck die GitHub-Releases ab und zeigt, ob eine neuere Version vorliegt (mit Link zur Download-Seite). Der Player prüft nie von selbst.
- **Lizenz und Haftung** unter Einstellungen → Info (Deutsch/Englisch): GPLv3 mit Link zum Quellcode, kostenlos und in Entwicklung, nicht für sicherheitskritische Anwendungen, Haftungsbegrenzung, Verantwortung für abgespielte Inhalte, Link auf `THIRD-PARTY-LICENSES.txt` und `LICENSE`. Der Markentext steht zentral in `app/legal.js`.
- **Veröffentlichung vorbereitet:** Release mit festen Dateinamen (`WVT-Jingle-Player-portable.exe`, `WVT-Jingle-Player-Handbuch.pdf`, `SHA256SUMS.txt`), GitHub-Action für den Bau, `THIRD-PARTY-LICENSES.txt` wird aus den echten Paketen erzeugt, Logos und Icon im Ordner `assets/branding` mit Hinweisdatei (keine Namens- und Markenrechte).

## 0.13.0 – 20.12.2026
- **Lizenz: GNU General Public License, Version 3.** Der Player ist jetzt freie Software; Lizenztext in der Datei `LICENSE`, Hinweise zu Fremdbausteinen in `NOTICE.md`, Hinweis auch unter Einstellungen → Info.
- **ASIO-Ausgabe wieder enthalten** (Stand von 0.11.1). Markenhinweis: ASIO is a registered trademark of Steinberg Media Technologies GmbH.

## 0.12.0 – 20.12.2026
- **Treiber-Ausgabe über einen eigenen Audio-Kern entfernt.** Der Player gibt den Ton nur noch über die Windows-Geräte aus. Entfallen sind der zusätzliche Kern samt .NET-Teil beim Bauen, die zugehörigen Einstellungen (Abtastrate, Kanalauswahl) und die Gerätegruppe in den Ausgabelisten. Gespeicherte Ausgänge dieser Art erscheinen als fehlendes Gerät und laufen über den Windows-Standard.

## 0.11.1 – 23.11.2026
- **Fehlende Dateien: Playlist wird mitgeprüft.** Der Hinweis „Nicht gefundene Dateien“ zählt jetzt auch Playlist-Titel; fehlende Titel stehen in der Liste rot und durchgestrichen mit „– fehlt“.
- **Getrennte Ordner im Medienordner:** Beim Kopieren (Hinzufügen, Browser-Upload, „Genutzte Dateien in den Medienordner kopieren …“) landen Jingles im Unterordner `Jingles` und Playlist-Titel im Unterordner `Playlist`. Wird eine Datei von beiden genutzt, kommt sie nach `Jingles`.

## 0.11.0 – 23.11.2026
- **Handbuch 0.11.0** mit allen Änderungen seit 0.10.0 (Listen-Player, Web-Seiten `/bank/N` und `/playlist`, Medien-Kopieren, Befehle `PLAYLIST PICK`/`SEEK`).
- **Listen-Player: Überblendung ist in der Liste sichtbar.** Während ein Titel überblendet wird, sind beide Titel markiert (der ausblendende etwas blasser).
- **Standard der Überblendung ist jetzt 0 Sekunden** (Titel laufen bis zum Ende, danach kommt der nächste). Gilt für neue Installationen und nach einem Werksreset; eine bereits gespeicherte Einstellung (Einstellungen → Musik → Überblendung) bleibt unverändert.

## 0.10.5 – 23.11.2026
- **Listen-Player:** Nach „Stopp“ bleibt der zuletzt gespielte Titel in der Liste markiert („Als Nächstes“) und startet mit Play erneut; vorher sprang die Markierung auf den ersten Titel zurück.
- **build.bat:** beendet vor dem Bauen einen noch laufenden Player und löscht den alten Ordner `dist\win-unpacked` (verhindert den Fehler „EBUSY: resource busy or locked“).

## 0.10.4 – 23.11.2026
- **Listen-Player: Titel nur auswählen.** Ein Klick auf einen Titel spielt ihn nicht mehr ab, sondern wählt ihn aus („Als Nächstes“). Abgespielt wird erst mit dem Play-Knopf; läuft gerade etwas, kommt der gewählte Titel als Nächstes. Neuer Befehl `PLAYLIST PICK <nr>`; `PLAYLIST TRACK <nr>` spielt weiterhin sofort ab.
- **Play-Knopf:** hell wie die anderen Knöpfe, solange nichts läuft; beim Abspielen dunkel und als Pause-Knopf.
- **Position per Maus:** Klicken oder Ziehen auf den Fortschrittsbalken des Listen-Players springt an die Stelle (beim Ziehen direkt mit), auch im pausierten Zustand. Neuer Befehl `PLAYLIST SEEK <sek>`.
- **Playlist wechseln:** Läuft gerade die Wiedergabe, fragt das Programm vor dem Wechsel nach (nur in der Oberfläche, nicht bei Befehlen von außen).

## 0.10.3 – 23.11.2026
- **Neue Seite nur für den Listen-Player:** `/playlist` (Link mit QR in Einstellungen → Weboberfläche, Karte „Web-Link Listen-Player“). Ohne Master-Regler, Panic, Einstellungen und Bearbeiten.
- **Web-Seiten der Bänke (`/bank/N`):** kein Master-Regler mehr (nur unter `/control`). In der Kopfleiste bleibt nur „STOP ALL JINGLES“, das nur die laufenden Jingles dieser Bank stoppt. Die in 0.10.2 eingeführte Einstellung „Link zeigt nur die Tasten“ entfällt wieder.
- **Master-Regler** folgt jetzt dem Player: Wird die Gesamtlautstärke woanders verändert (Browser, Companion, TCP/OSC), bewegt sich der Regler im Haupttool und in anderen Ansichten mit.

## 0.10.2 – 23.11.2026
- **Web-Links einzelner Bänke (`/bank/N`):** „STOP ALL JINGLES“ stoppt dort nur die Jingles dieser Bank. Panic, Einstellungen und Bearbeiten gibt es in dieser Ansicht nicht mehr. Der Bankname steht in der Titelzeile.
- **Neue Einstellung je Bank** (Einstellungen → Weboberfläche → Web-Freigabe je Bank): „Link zeigt nur die Tasten (ohne Kopfleiste)“. Dann entfallen in der Kopfleiste alle Knöpfe und der Master-Regler; Logo, Titel und Bankname bleiben.
- **Startbild der portablen EXE:** zeigt jetzt „Version x.y.z wird gestartet“ mit der Versionsnummer.

## 0.10.2 – 23.11.2026
- **Web-Links einzelner Bänke (`/bank/N`):** „STOP ALL JINGLES“ stoppt dort nur die Jingles dieser Bank. Panic, Einstellungen und Bearbeiten gibt es in dieser Ansicht nicht. Der Bankname steht unter dem Titel.
- **Neue Einstellung je Bank** (Einstellungen → Weboberfläche → Web-Freigabe je Bank): „Link zeigt nur die Tasten (ohne Kopfleiste)“. Dann entfallen in der Kopfleiste alle Knöpfe und der Master-Regler; Logo, Titel und Bankname bleiben.
- **Startfenster:** Die Versionsnummer steht im Text („Version 0.10.2 wird gestartet …“).

## 0.10.1 – 23.11.2026
- **Warnung beim Beenden:** „Es läuft noch Ton“ erscheint nur, wenn wirklich eine Taste, die Playlist oder ein laufendes Vorhören Ton ausgibt.
- **Reiter Medien am Player-Rechner:** zeigt nur noch die Ordner-Einstellungen (Pfad, „Im Dateibrowser öffnen“, „Ändern …“, „Standard“, Kopier-Option) und die aktuelle Größe des Ordners. Dateiverwaltung und Hochladen gibt es im Browser; dort funktionieren „Umbenennen“ und „Neuer Ordner“ jetzt über eine Eingabezeile. Im Tasten-Editor des Browsers ersetzt „Datei ersetzen (hochladen) …“ die Dateiauswahl per Pfad.
- **Neu: „Genutzte Dateien in den Medienordner kopieren …“:** Alle von Tasten und Playlists genutzten Dateien außerhalb des Medienordners (z. B. vom USB-Stick) werden kopiert und die Tasten umgestellt. Es wird nur kopiert, die Originale bleiben immer unverändert. Mit Fortschrittsbalken; „Abbrechen“ gibt es nur während des Kopierens.
- **Tasten-Editor:** Speichern-Knopf und Entfernen (Papierkorb-Symbol) stehen zusätzlich oben rechts in einer festen Kopfzeile.

## 0.10.0 – 22.11.2026
- **Medienordner:** Neuer Reiter **Einstellungen → Medien**. Dort liegt ein Ordner für Audiodateien (Standard: `Dokumente\WVT Jingle Player\Medien`, änderbar). Dateien in diesem Ordner werden in der Konfiguration relativ gespeichert; Konfiguration und Ordner lassen sich so gemeinsam auf einen anderen Rechner mitnehmen.
- **Hochladen über den Webbrowser:** Mit freigegebenem „Bearbeiten über Web“ lassen sich Dateien im Browser auswählen oder hineinziehen (leere Taste im Bearbeiten-Modus, Playlist, Reiter Medien). Sie landen im Medienordner, optional in einem Unterordner.
- **Dateiverwaltung** im Reiter Medien (auch im Browser): Ordner anlegen, Dateien und Ordner umbenennen und löschen, „Als Taste“ anlegen. Beim Umbenennen werden Tasten und Playlist-Titel automatisch nachgeführt; beim Löschen benutzter Dateien gibt es eine Rückfrage.
- **Neue Einstellung „Hinzugefügte Dateien in den Medienordner kopieren“** (nur am Player-Rechner, standardmäßig aus). Eine gleiche Datei im Medienordner wird wiederverwendet, sonst bekommt die Kopie bei gleichem Namen eine Nummer.
- Der Ordnerpfad des Rechners wird Netzwerk-Clients nicht gemeldet. Uploads sind auf Audiodateien und 1 GB je Datei begrenzt.

## 0.9.3 – 17.11.2026
- **Änderungsprotokoll im Programm:** In der Fußzeile steht neben der Versionsnummer der Link „Änderungsprotokoll“. Ein Klick zeigt alle Versionen, die neueste oben. Es öffnet sich nie von selbst.
- **Warnung beim Beenden korrigiert:** „Es läuft noch Ton“ erscheint nur noch, wenn wirklich etwas läuft: eine Taste, die Playlist oder ein laufendes Vorhören. Vorher kam die Warnung nach jedem früheren Vorhören, auch ohne Tasten.

## 0.9.2 – 17.11.2026
- **Vorhören endet beim Schließen des Tasten-Editors:** Egal wie der Editor geschlossen wird (Speichern, Abbrechen, Esc, Klick neben das Fenster), das Vorhören wird sofort gestoppt und läuft nicht weiter.

## 0.9.1 – 17.11.2026
- **Ladefenster früher sichtbar:** Das Ladefenster erscheint jetzt sofort beim Programmstart und bleibt mindestens kurz stehen (vorher nur kurz vor dem Hauptfenster). Zusätzlich zeigt die portable EXE schon beim Entpacken ein Startbild mit dem Wacker-Logo (`build/splash.bmp`, Einstellung `splashImage`). Die Entpackzeit selbst bleibt; wer sie vermeiden will, nimmt den Ordner `dist\win-unpacked` statt der portablen EXE.

## 0.9.0 – 17.11.2026
- **Ladefenster beim Start:** Ein kleines Fenster mit dem Wacker-Logo zeigt, was der Player gerade tut (Konfiguration laden, Audio-Kern starten, Server starten, Oberfläche laden). Es verschwindet, sobald das Hauptfenster da ist. Fehler beim Start erscheinen wie bisher in einem Meldungsfenster.
- **Lautheit umgebaut:** Der berechnete Wert steht jetzt direkt im Feld **„Lautstärke (dB)“** der Taste und lässt sich von Hand ändern; es gibt keinen getrennten Offset mehr. Im Tasten-Editor steht die Lautheit-Zeile direkt darunter: gemessene Lautheit, Vorschlag, **Angleichen** (trägt den Vorschlag in das Feld ein, gilt mit „Speichern“) und **Neu messen**. Die pro-Taste-Auswahl „wie global / Ein / Aus“ entfällt.
- **Einstellungen → Allgemein → Lautheit angleichen:** „Neue Tasten beim Hinzufügen angleichen“, Ziel-Lautheit (−23 LUFS), „Beim Hinzufügen von Dateien nachfragen“ und der Knopf **„Alle Tasten jetzt angleichen …“** (mit Rückfrage: nur Tasten ohne Wert oder alle).
- Ändert man Start/Ende oder die Datei einer automatisch angeglichenen Taste, wird der Wert neu berechnet, solange man ihn nicht von Hand geändert hat.
- **Messwerte werden gespeichert** (mit Dateipfad, Änderungsdatum, Größe und Start/Ende) und nur bei Änderungen neu gemessen. Der Start geht dadurch schneller.
- **Fortschrittsbalken** unten rechts („Lautheit messen: 3 von 12“), solange gemessen wird; im Editor läuft ein kleiner Balken, solange die Taste gemessen wird.
- **Fehlende Dateien suchen:** Einstellungen → Allgemein → „Fehlende Dateien suchen …“ oder der Knopf in der orangefarbenen Leiste. Du wählst einen Ordner, der Player sucht dort samt Unterordnern nach den Dateinamen (bei mehreren Treffern gewinnt der Pfad, der dem alten am ähnlichsten ist; bei Gleichstand wird nichts geraten) und trägt die gefundenen Pfade ein. Nach dem Laden einer Konfiguration mit fehlenden Dateien fragt der Player automatisch danach.
- **Konfiguration laden mit Audiodateien:** Der Player fragt, **wo die Dateien abgelegt werden sollen** (statt in AppData), legt auf Wunsch einen Unterordner an und fragt bei schon vorhandenen Dateien, ob ersetzt oder behalten werden soll.
- Konfiguration aus 0.8.0: die Einstellung „Lautheit aller Tasten angleichen“ gilt jetzt für neu hinzugefügte Tasten; die bisherige „Ein/Aus“-Auswahl pro Taste und die interne Korrektur entfallen (bereits angeglichene Tasten klingen deshalb wieder wie vor dem Angleichen, bis neu angeglichen wird).
- Protokoll: `BUTTONS` ohne `normalize` (weiterhin mit `lufs`); `STATE` mit `loudness` (`lufs`, `peak`, `short`, `auto`, `propose`, `limited`), `measuring` (`done`, `total`, `ids`) und `missingCount`.

## 0.8.0 – 16.11.2026
- **Lautheit angleichen (Normalisieren):** Neu in Einstellungen → Allgemein: „Lautheit aller Tasten angleichen“ mit Ziel-Lautheit (Standard −23 LUFS). Der Player misst jede Jingle-Taste (nach ITU-R BS.1770, K-bewertet, über den Bereich zwischen Start und Ende) und gleicht die Lautstärke beim Abspielen an. Die Audiodateien bleiben unverändert; die Korrektur wirkt auf Web Audio und ASIO. Erhöhen geht nur so weit, dass der Spitzenpegel nicht über 0 dBFS kommt; Absenken immer. Die Playlist ist nicht betroffen.
- **Pro Taste einstellbar:** Im Tasten-Editor gibt es „Lautheit angleichen“ (wie global / Ein / Aus), die gemessene Lautheit und die angewendete Korrektur sowie den Knopf „Neu messen“.
- **Beim Hinzufügen nachfragen:** Werden Dateien als neue Tasten hinzugefügt, fragt der Player, ob sie angeglichen werden sollen (abschaltbar mit „Beim Hinzufügen von Dateien nachfragen“).
- **Hinweis beim ersten Start:** Solange noch keine Taste angelegt ist, zeigt eine kleine Sprechblase direkt unter „Bearbeiten“, dass man dort Tasten hinzufügt.
- Protokoll: `BUTTONS` liefert zusätzlich `normalize` und `lufs`; der Companion-Zustand enthält `loudness`. Bestehende Module (z. B. Companion 0.1.1) funktionieren unverändert weiter.

## 0.7.2 – 12.11.2026
- **Fehler behoben:** Beim Klicken auf Tasten erschien rechts ein sinnloser Scrollbalken, und die Ansicht sprang leicht. Die Seite hat jetzt eine feste Fensterhöhe (Kopfleiste, Bank-Reiter und Fußzeile bleiben stehen); nur das Tastenfeld scrollt in sich, und nur wenn es wirklich nicht mehr hineinpasst. Handy und Tablet im Hochformat bleiben wie bisher.

## 0.7.1 – 12.11.2026
- **Panic und Stop all vertauscht:** `PANIC` stoppt jetzt alles sofort, auch den Listen-Player (kein Argument mehr). Neuer Knopf **STOP ALL JINGLES** in der Kopfleiste links neben Panic: `STOPALL [sek]` blendet alle Jingle-Tasten aus (Standard: die Ausblendzeit aus den Einstellungen, jetzt „Ausblendzeit für Stop all jingles“); der Listen-Player läuft weiter. Info-Reiter, README und OSC (`/panic`, `/stopall [sek]`) angepasst.
- Zurücksetzen und Konfiguration laden stoppen den Ton sofort (wie Panic).

## 0.7.0
- **Zurücksetzen auf Werkseinstellungen** (Einstellungen → Allgemein, nur am Player-Rechner): setzt Tasten, Bänke, Gruppen, Playlists und alle Einstellungen zurück (leere Bank 1), auch das Design (hell/dunkel) dieses Geräts. Die **Sprache bleibt**. Vorher fragt ein Dialog, ob erst eine `.wvtjp`-Sicherung gespeichert werden soll, und weist darauf hin, dass das Zurücksetzen endgültig ist. Audiodateien auf der Festplatte bleiben unberührt. Geänderte Ports gelten nach einem Neustart.
- **Info-Reiter** in den Einstellungen: zeigt Adressen und Ports (TCP, UDP, OSC, HTTP), wie Tasten angesprochen werden (ID oder Bank/Zeile/Spalte, mit einem Beispiel aus deiner Belegung), alle Textbefehle, die Listen-Player-Befehle, die OSC-Adressen und die Web-/HTTP-Möglichkeiten. Auch in der Web-Ansicht.
- Der Knopf „Einstellungen“ ist wie im Countdown-Tool blau mit weißer Schrift (war 0.6.2).

## 0.6.2
- Der Knopf „Einstellungen“ oben rechts ist wie im Countdown-Tool blau (Navy) gefüllt mit weißer Schrift.

## 0.6.1
- **UDP und OSC:** Neben TCP (61012) gibt es jetzt UDP (Port 61013, Textbefehle wie bei TCP, mehrere Zeilen pro Datagramm, keine Antwort) und OSC (Port 8010, Nachrichten und Bundles). OSC: die Adresse ist der Befehl, z. B. `/play/gong`, `/play/1/2/3`, `/stop/gong 1.5`, `/panic`, `/bank/2`, `/playlist/next`, `/playlist/repeat/all`; die Taste darf auch als Argument kommen (`/play "1/2/3"`). Ports einstellbar (Einstellungen → Weboberfläche, Änderung braucht Neustart).
- **Tasten per Nummer ansprechen:** `Bank/Zeile/Spalte`, z. B. `1/1/1` (Zeile von oben, Spalte von links, ab 1), in TCP, UDP und OSC. Die Ansprache über die Tasten-ID bleibt parallel erhalten. **Das alte Format `bank/position` (z. B. `2/5`) entfällt.** `BUTTONS` liefert statt `pos` jetzt `row`, `col` und `addr`.
- **Sprachumschalter** nicht mehr in der Kopfleiste, nur noch in Einstellungen → Allgemein.
- **„+ Bank“** auch außerhalb des Bearbeiten-Modus (am Player-Rechner; im Web nur mit erlaubter Web-Bearbeitung).
- **Einstellungen → Bänke:** Name, Spalten und Zeilen jeder Bank direkt in der Liste ändern; der Block „Bank: …“ darüber entfällt.

## 0.6.0
- **Listen-Player: Einzelmodus** (Knopf „Einzeln“ neben Wiederholen und Zufall, Befehl `PLAYLIST MODE SINGLE|CONTINUOUS|TOGGLE`): Ein Titel wird gespielt, danach hält der Player an und der nächste Titel ist vorgemerkt („Als Nächstes“, in der Liste markiert). **Play** startet den vorgemerkten Titel. Drückt man Play, während ein Titel läuft, wird dieser mit der eingestellten Überblendzeit beendet und der nächste direkt (ohne Einblendung) angespielt. Nach dem letzten Titel richtet sich das Verhalten nach „Wiederholen“ (Alle: wieder vorn, sonst Ende). Stopp, Listenwechsel und Änderungen an der Liste löschen die Vormerkung.
- **Playlist bearbeiten ohne Bearbeiten-Modus:** „+“, Umbenennen, Löschen, „+ Dateien“, Datei-Drop und das × am Titel sind immer da (am Player-Rechner; im Web nur, wenn in den Einstellungen „Web-Änderungen erlauben“ aktiv ist, sonst ist die Playlist schreibgeschützt und nur abspielbar). Das × am Titel fragt vorher nach (die Datei selbst bleibt erhalten).
- **Titel per Drag and Drop umsortieren** (Markierung zeigt, ob davor oder danach eingefügt wird).
- Kopfleiste: bei laufender Playlist steht „Playlist“ statt „Musik“.

## 0.5.0
- **Listen-Player (Hintergrundmusik):** Playlists mit Start/Pause/Stopp, Vor/Zurück, Lautstärke, Wiederholen (aus/alle/Titel), Zufall und Überblendung (einstellbar, 0–12 s). Als Reiter „♪ Playlist“ neben den Bänken und zusätzlich als schmale Seitenleiste (Einstellungen → Musik → Seitenleiste), damit er dauernd im Blick ist. Titel per Drag and Drop aus dem Explorer in die Liste ziehen, Reihenfolge per Ziehen ändern (im Bearbeiten-Modus). Eigener Ausgang (auch ASIO) und eigene Lautstärke. Fernsteuerung per TCP (`PLAYLIST PLAY|PAUSE|TOGGLE|STOP|NEXT|PREV|TRACK|SELECT|VOLUME|REPEAT|SHUFFLE`, `PLAYLISTS`) und Web.
- **Ducking:** Solange eine Taste mit Ducking läuft, wird die Musik abgesenkt und danach wieder angehoben. Global einschaltbar oder je Taste/Gruppe (Taste vor Gruppe vor global). Vorgabe: −12 dB, 0,3 s runter, 1,5 s zurück, global aus; alle Werte einstellbar.
- **ASIO-Ausgang in zwei Feldern:** erst das Gerät (Treiber), dann die Kanäle als Stereopaare (1-2, 3-4 …) oder Mono (einzelne Kanäle, Stereo-Quelle als Summe). Gilt für Standard-, Vorhör-, Gruppen-, Tasten- und Playlist-Ausgang.
- **Ausgangsanzeige:** In der Kopfleiste stehen die Ausgänge, über die gerade Ton läuft (orange, wenn nicht der Standardausgang). Tasten mit abweichendem Ausgang (eigener oder über die Gruppe) zeigen ein Lautsprecher-Symbol.
- **Bänke:** im Bearbeiten-Modus löscht ein × am Reiter die Bank (Sicherheitsabfrage nennt die Zahl der Tasten, die mit gelöscht werden). „+ Bank“ auch in den Einstellungen (Reiter Bänke).
- **Tasten zwischen Bänken ziehen** wie Dateien in Ordnern: über einem Bank-Reiter kurz halten öffnet die Bank, dann auf dem gewünschten Platz ablegen. Ablegen direkt auf dem Reiter nimmt den ersten freien Platz.
- **Einstellungen neu gegliedert** wie im Countdown-Tool: Reiter Allgemein, Ausgabe, Gruppen, Bänke, Musik, Weboberfläche; Karten mit Überschrift und Hilfetext; Titel EINSTELLUNGEN mit rotem ×.
- **Konfiguration speichern und laden** (Einstellungen → Allgemein → Sicherung): als Datei `.wvtjp`, ein ZIP-Archiv mit `manifest.json`, `config.json` und optional den Audiodateien (`audio/`), mit 7-Zip lesbar. Laden ersetzt alles (mit Rückfrage), eingepackte Audiodateien werden unter `%APPDATA%\wvt-jingle-player\Archive` entpackt. Eine `.wvtjp`-Datei lässt sich auch auf die EXE ziehen.

## 0.4.1
- Fehler behoben: Das Schließen des Fensters beendet das Programm jetzt vollständig (Audio-Host, ASIO-Kern, Server). Vorher liefen Jingles und die Webapp im Hintergrund weiter und ein Neustart wurde blockiert.
- Warnung beim Schließen, wenn noch Ton läuft (Tasten oder Vorhören): „Es läuft noch Ton.“ mit Beenden und Abbrechen.

## 0.4.0
- **ASIO:** eigener Audio-Kern (.NET 8 mit NAudio, Ordner `audio-core`). ASIO-Treiber erscheinen als „ASIO: <Treiber> 1-2“, „3-4“ … (je Stereopaar) in allen Ausgangs-Listen: Standardausgang, Vorhör-Ausgang, je Gruppe, je Taste. Abtastrate in den Einstellungen (Standard 48 kHz). Der Kern ist ein eigener Prozess; startet er nicht oder fehlt das .NET SDK beim Bauen, läuft der Player wie bisher über die Windows-Treiber, mit Hinweis in den Einstellungen.
- Panic, Stopp, Master, Fades, Loop-Bereiche und Vorhören funktionieren auf ASIO-Ausgängen wie auf Windows-Ausgängen.
- Kleine Knöpfe auf den Tasten (Stop, Auslaufen) etwa 30 % größer.
- Loop-Symbol als geschlossener Kreispfeil (Auslaufen-Knopf und Anzeige auf der Taste).
- Unterzeile „Jingles und Playlists“.
- Weblinks in den Einstellungen anklickbar (öffnen im Standardbrowser), mit Knöpfen „Kopieren“ und „QR-Code“ (QR wird im Programm erzeugt, ohne Internet).
- Web-Freigabe je Bank: nur angehakte Bänke sind über Web/Tablet sichtbar und bedienbar (auch Befehle auf gesperrte Tasten werden abgewiesen). Jede Bank hat einen eigenen Link `/bank/1`, `/bank/2` … der nur diese Bank ohne Reiter zeigt.
- Sprachumschalter DE | EN in der Kopfleiste (zusätzlich zur Einstellung).
- Rechtsklick (am Touchgerät langes Drücken) auf eine Taste öffnet ihre Einstellungen, ohne den Bearbeiten-Knopf.

## 0.3.0
- Ausgabegeräte: Standardausgang in den Einstellungen, je Gruppe und je Taste ein eigenes Windows-Gerät wählbar (Taste vor Gruppe vor Standard). Fehlt ein Gerät, läuft der Ton über den Windows-Standard und oben erscheint eine Warnung. ASIO folgt in 0.4.0.
- Eigener Vorhör-Ausgang (oder auf den Standardausgang gepatcht). Vorhören läuft nie über Master oder Panic. Ohne gewählten Vorhör-Ausgang ist Vorhören gesperrt, mit Hinweis.
- Vorhören im Tastenmenü mit Playhead: Klicken/Ziehen auf der Wellenform setzt die Position, auch während des Abspielens (Springen), Leertaste startet/stoppt. Funktioniert auch ohne Loop, optional über die ganze Datei.
- Gruppen: Auswahlliste im Tastenmenü mit „+ Neue Gruppe“, Verwaltung in den Einstellungen (anlegen, umbenennen, löschen, Ausgang je Gruppe). Umbenennen gilt sofort für alle Tasten der Gruppe. Gruppen-Namen unterscheiden Groß-/Kleinschreibung nicht.
- Zahlenfelder lassen sich mit der Tastatur ausfüllen (Komma oder Punkt), werden auf den erlaubten Bereich begrenzt, ungültige Eingaben werden rot; Pfeiltasten ändern in Schritten.
- Beschriftung „Gruppe (Name, fasst Tasten zusammen)“ mit Erklärung.

## 0.2.0
- Neues Programm-Icon (Lautsprecher mit Puls und Pfeil)
- Start- und Ende-Punkt je Taste, mit Wellenform zum Ziehen der Marken
- Loop-Bereich je Taste: Bereich wiederholt sich, erneutes Drücken (oder der Knopf ↪ auf der Taste, Befehl `EXIT <id>`) lässt die Taste aus dem Loop bis zum Ende auslaufen
- Loop-Vorschlag: erkennt wiederholbare Bereiche der Datei, bis zu drei Vorschläge zum Anhören und Übernehmen
- „Andere Tasten stoppen“ je Taste: aus / Gruppe / Bank / alle (blenden mit ihrer eigenen Ausblendzeit aus). Alte Konfigurationen mit Gruppe wirken wie bisher als „Gruppe“.

## 0.1.1
- Laufende Tasten haben einen Stop-Knopf (■), blendet mit der Ausblendzeit der Taste aus
- Ausblenden (Panic und Stop) läuft weich in dB-Verlauf, kein Lautstärkesprung am Anfang mehr
- Logo-Schrift im Dunkelmodus fest Hellblau, Auswahl entfernt

## 0.1.0 (Erstversion)
- Tastenfeld mit mehreren Bänken, Raster pro Bank frei einstellbar (1–12 Spalten/Zeilen)
- Wiedergabe über den Windows-Standardausgang, Master-Lautstärke
- Pro Taste: Lautstärke (dB), Ein-/Ausblenden, Loop, Verhalten bei erneutem Drücken, Gruppe, Tastenkürzel, Farbe
- Panic mit Ausblendzeit, Panic-Tastenkürzel
- Bedienoberfläche am Rechner und per Browser/Tablet im Netzwerk (`/control`), Deutsch/Englisch, hell/dunkel
- Steuerung per TCP (Port 61012) und HTTP; Dokumentation der Befehle in `claude/jingle-schnittstelle.md` im Projekt

Noch nicht enthalten: ASIO und mehrere Ausgänge, Vorhören, Listen-Player, Ducking, OSC/UDP, Companion-Modul, Export/Import.

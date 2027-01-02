# Jingle Player auf dem Raspberry Pi installieren

**Deutsch** · [English](https://github.com/Wacker-VT/Wacker-VT-Jingleplayer/blob/main/docs/RASPBERRY-PI.en.md)

Der Raspberry Pi wird zum festen Abspielgerät. Bedient wird er im Browser von PC, Tablet oder Handy, auf Wunsch auch mit einem Stream Deck. Ein Bildschirm ist nicht nötig.

## Das brauchst du

- Raspberry Pi 4 mit mindestens 2 GB Arbeitsspeicher und passendem Netzteil (5,1 V / 3 A)
- Speicherkarte, am besten ab 32 GB
- LAN-Kabel oder WLAN. Internet wird nur für die Installation gebraucht.
- Kopfhörerbuchse, USB-Soundkarte oder HDMI-Gerät für den Ton
- Optional: Elgato Stream Deck mit 32 Tasten oder Stream Deck +

## 1. Speicherkarte vorbereiten

1. Den **Raspberry Pi Imager** von [raspberrypi.com/software](https://www.raspberrypi.com/software/) am PC installieren und starten.
2. Als Gerät **Raspberry Pi 4** wählen.
3. Als Betriebssystem **Raspberry Pi OS Lite (64-bit)** wählen. Es steht unter „Raspberry Pi OS (other)“.
4. Die Speicherkarte wählen. **Alles darauf wird gelöscht.**
5. In den Einstellungen des Imagers festlegen:
   - Hostname: `jingleplayer`
   - Benutzername und Passwort (bitte merken)
   - WLAN-Name und WLAN-Passwort, falls kein Kabel benutzt wird
   - SSH einschalten, Anmeldung mit Passwort
6. Karte schreiben, in den Pi stecken, Netzwerk und Strom anschließen. Der erste Start dauert einige Minuten.

## 2. Player installieren

1. Am PC die **PowerShell** öffnen (am Mac das Terminal) und anmelden. `NAME` ist der Benutzername aus Schritt 1:

   ```
   ssh NAME@jingleplayer.local
   ```

   Die Frage beim ersten Mal mit `yes` beantworten, dann das Passwort eingeben. Beim Tippen ist nichts zu sehen, das ist normal.

2. Diese Zeile einfügen und Enter drücken:

   ```
   curl -fsSL https://raw.githubusercontent.com/Wacker-VT/Wacker-VT-Jingleplayer/main/pi/get.sh | sudo bash
   ```

3. Einige Minuten warten, bis **„Fertig. Der Player läuft.“** erscheint. Das Fenster kann danach geschlossen werden.

## 3. Loslegen

1. Im Browser **http://jingleplayer.local** öffnen. Klappt der Name nicht, die angezeigte IP-Adresse benutzen. Sie steht auch auf einem angeschlossenen HDMI-Bildschirm.
2. Lautsprecher leise stellen. Unter **Einstellungen → Ausgabe** die Soundkarte prüfen und **Testton** drücken.
3. Auf **Bearbeiten** klicken, dann auf ein freies Feld mit **+**, und eine Audiodatei hochladen. Solange sich auf dem Button ein Kreis dreht, wird die Datei noch eingelesen.

Der Player startet ab jetzt bei jedem Einschalten von selbst. Eine Sicherung aus der Windows-Version lässt sich unter **Einstellungen → Allgemein → Konfiguration laden** übernehmen.

## Gut zu wissen

- **Kein Passwort:** Jeder im selben Netz kann den Player bedienen und auch ausschalten. Deshalb ein eigenes Netz verwenden und nie aus dem Internet erreichbar machen.
- **Ausschalten:** Immer über **Einstellungen → Allgemein → Ausschalten → Herunterfahren**, etwa 15 Sekunden warten, dann den Strom trennen. Sonst kann die Speicherkarte Schaden nehmen.
- **Update:** Unter **Einstellungen → System → Software** auf „Nach Updates suchen“ klicken. Hat der Pi kein Internet, dort die ZIP-Datei `wvt-jingle-player-pi_vX.Y.Z.zip` aus dem [neuesten Release](https://github.com/Wacker-VT/Wacker-VT-Jingleplayer/releases/latest) auswählen. Buttons und Dateien bleiben erhalten.
- **Feste IP-Adresse:** Unter **Einstellungen → System → Netzwerk → IP-Adresse ändern**. Die neue Adresse innerhalb von 2 Minuten öffnen und „Adresse behalten“ drücken, sonst gilt wieder die alte.
- **Stream Deck:** Einfach am Pi einstecken. Panic-Taste und Helligkeit stehen unter **Einstellungen → Stream Deck**.

## Wenn etwas nicht klappt

| Problem | Lösung |
|---|---|
| `jingleplayer.local` wird nicht gefunden | Ein paar Minuten warten. Sonst die IP-Adresse im Router oder am HDMI-Bildschirm nachsehen. |
| Kein Ton | Unter **Ausgabe** die richtige Soundkarte wählen. HDMI gibt nur Ton aus, wenn ein Gerät angeschlossen ist. |
| Ton setzt kurz aus | Unter **Ausgabe** die Verzögerung auf „Sicher“ stellen. |
| Gelbes Warnzeichen „System“ | Anklicken, dort steht der Grund, z. B. Unterspannung durch ein zu schwaches Netzteil. |
| Stream Deck bleibt dunkel | Aus- und wieder einstecken, möglichst direkt am Pi oder an einem USB-Hub mit eigenem Netzteil. |

Für eine Fehlermeldung bitte unter **Einstellungen → System** das Protokoll speichern und mitschicken. Es enthält auch Dateinamen und Netzwerkadressen.

## Entfernen

```
sudo bash /opt/wvt-jingle-player/pi/install.sh --entfernen
```

Buttons und Audiodateien bleiben dabei unter `/var/lib/wvt-jingle-player` erhalten.

---

Raspberry Pi is a trademark of Raspberry Pi Ltd. Elgato und Stream Deck sind Marken ihrer jeweiligen Inhaber. Dieser Player ist kein Produkt dieser Firmen und wird nicht von ihnen unterstützt.

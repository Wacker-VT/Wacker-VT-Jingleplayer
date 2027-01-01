# Hinweise zu Fremdbausteinen

Der Wacker-VT Jingle Player steht unter der GNU General Public License, Version 3 (Datei `LICENSE`).

## Marken
ASIO is a registered trademark of Steinberg Media Technologies GmbH.
Raspberry Pi is a trademark of Raspberry Pi Ltd.
Elgato und Stream Deck sind Marken ihrer jeweiligen Inhaber. Dieser Player ist kein Produkt dieser Firmen und wird nicht von ihnen unterstützt.

Der Player verwendet ASIO-Treiber über die Bibliothek NAudio. Das Steinberg-ASIO-SDK ist nicht Teil dieses Quellcodes. Die Datei `assets/asio-compatible-logo.png` ist das offizielle, unveränderte ASIO-Compatible-Logo aus dem Steinberg ASIO SDK 2.3.5 (Steinberg Media Technologies GmbH), verwendet nach den Steinberg ASIO Usage Guidelines. ASIO-Technologie wird von Steinberg wahlweise unter der Steinberg-ASIO-Lizenz oder der GPLv3 angeboten; dieses Programm nutzt die GPLv3.

Logo „Wacker Veranstaltungstechnik“ und Programm-Icon: siehe `assets/branding/BRANDING-NOTICE.md` (nicht von der GPLv3-Lizenzierung umfasst, keine Namens- oder Markenrechte).

Vollständige Lizenztexte der Bausteine: `THIRD-PARTY-LICENSES.txt`.

## Verwendete Bausteine
- Electron (MIT-Lizenz), https://www.electronjs.org/
- NAudio 2.2.1 (MIT-Lizenz), https://github.com/naudio/NAudio
- Weitere Bibliotheken aus `package.json` bzw. `node_modules` mit ihren jeweiligen Lizenzen (MIT/BSD/ISC), die ihre Lizenztexte in den Paketen mitbringen.
- Nur Raspberry-Pi-Fassung: @elgato-stream-deck/node, node-hid, jpeg-js und weitere, Schrift Inter; Lizenztexte in `pi/THIRD-PARTY-PI.txt`

Alle genannten Lizenzen sind mit der GPLv3 vereinbar.

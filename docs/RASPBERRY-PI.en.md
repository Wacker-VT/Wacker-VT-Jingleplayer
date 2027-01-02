# Installing the Jingle Player on a Raspberry Pi

[Deutsch](RASPBERRY-PI.md) · **English**

The Raspberry Pi becomes a dedicated playback device. You operate it in the browser on a PC, tablet or phone, and with a Stream Deck if you like. No screen is needed.

## What you need

- Raspberry Pi 4 with at least 2 GB of RAM and a suitable power supply (5.1 V / 3 A)
- Memory card, ideally 32 GB or larger
- Network cable or Wi-Fi. Internet access is only needed for the installation.
- Headphone jack, USB sound card or HDMI device for audio
- Optional: Elgato Stream Deck with 32 keys or Stream Deck +

## 1. Prepare the memory card

1. Install **Raspberry Pi Imager** from [raspberrypi.com/software](https://www.raspberrypi.com/software/) on your PC and start it.
2. Select **Raspberry Pi 4** as the device.
3. Select **Raspberry Pi OS Lite (64-bit)** as the operating system. You will find it under “Raspberry Pi OS (other)”.
4. Select the memory card. **Everything on it will be erased.**
5. In the Imager settings, set the following:
   - Hostname: `jingleplayer`
   - User name and password (please remember them)
   - Wi-Fi name and password if you are not using a cable
   - Enable SSH with password login
6. Write the card, insert it into the Pi, then connect network and power. The first start takes a few minutes.

## 2. Install the player

1. Open **PowerShell** on your PC (Terminal on a Mac) and log in. `NAME` is the user name from step 1:

   ```
   ssh NAME@jingleplayer.local
   ```

   Answer the first question with `yes`, then enter the password. Nothing is shown while you type, which is normal.

2. Paste this line and press Enter:

   ```
   curl -fsSL https://raw.githubusercontent.com/Wacker-VT/Wacker-VT-Jingleplayer/main/pi/get.sh | sudo bash
   ```

3. Wait a few minutes. The installer's messages are in German. When you see **“Fertig. Der Player läuft.”** (“Done. The player is running.”), you can close the window.

## 3. Get started

1. Open **http://jingleplayer.local** in your browser. If the name does not work, use the IP address shown by the installer. It also appears on a connected HDMI screen.
2. The interface starts in German. To switch, click **Einstellungen** (Settings), stay on the **Allgemein** (General) tab and set **Sprache** (Language) to **English**. Each browser remembers its own choice.
3. Turn your speakers down. Check the sound card under **Settings → Output** and press **Test tone**.
4. Click **Edit**, then an empty slot with a **+**, and upload an audio file. While a circle is spinning on the button, the file is still being read.

From now on the player starts by itself whenever the Pi is switched on. You can load a backup from the Windows version under **Settings → General → Load configuration**.

## Good to know

- **No password:** anyone on the same network can operate the player and shut it down. Use a separate network and never make the player reachable from the internet.
- **Switching off:** always use **Settings → General → Switch off → Shut down**, wait about 15 seconds, then disconnect the power. Otherwise the memory card may be damaged.
- **Updates:** click “Check for updates” under **Settings → System → Software**. If the Pi has no internet access, choose the ZIP file `wvt-jingle-player-pi_vX.Y.Z.zip` from the [latest release](https://github.com/Wacker-VT/Wacker-VT-Jingleplayer/releases/latest) there. Your buttons and files are kept.
- **Fixed IP address:** under **Settings → System → Network → Change IP address**. Open the new address within 2 minutes and press “Keep address”, otherwise the old one is restored.
- **Stream Deck:** just plug it into the Pi. The Panic key and brightness can be set under **Settings → Stream Deck**.

## Troubleshooting

| Problem | Solution |
|---|---|
| `jingleplayer.local` cannot be found | Wait a few minutes. Otherwise look up the IP address in your router or on the HDMI screen. |
| No sound | Select the right sound card under **Output**. HDMI only plays audio when a device is connected. |
| Short dropouts | Set the latency to “Safe” under **Output**. |
| Yellow “System” warning | Click it to see the reason, e.g. undervoltage caused by a weak power supply. |
| Stream Deck stays dark | Unplug it and plug it back in, ideally directly into the Pi or a powered USB hub. |

When reporting a problem, please save the log under **Settings → System** and include it. It also contains file names and network addresses.

## Uninstall

```
sudo bash /opt/wvt-jingle-player/pi/install.sh --entfernen
```

Your buttons and audio files are kept in `/var/lib/wvt-jingle-player`.

---

Raspberry Pi is a trademark of Raspberry Pi Ltd. Elgato and Stream Deck are trademarks of their respective owners. This player is not a product of these companies and is not endorsed by them.

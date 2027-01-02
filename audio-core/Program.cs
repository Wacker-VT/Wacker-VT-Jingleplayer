// Wacker-VT Jingle Player - ASIO-Audio-Kern.
// Spricht mit dem Player ueber Textzeilen (JSON) auf stdin/stdout:
//   Befehle (stdin):  sync, pcm, play, stop, exit, stopAll, master, audition, auditionStop, quit
//   Ereignisse (stdout): asioReady, asioDevices, asioStatus, started, ended, tick, auditionPos, error
// Die Audiodaten kommen als 32-bit-Float-WAV (Stereo), die der Player vorab aus der Originaldatei erzeugt.

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace WvtAudioCore
{
    // ---------- Hilfen ----------
    static class J
    {
        public static string S(JsonNode n, string k, string d = "")
        {
            try { var v = n?[k]; return v == null ? d : v.GetValue<string>(); } catch { return d; }
        }
        public static double D(JsonNode n, string k, double d = 0)
        {
            try { var v = n?[k]; return v == null ? d : v.GetValue<double>(); } catch { return d; }
        }
        public static bool B(JsonNode n, string k, bool d = false)
        {
            try { var v = n?[k]; return v == null ? d : v.GetValue<bool>(); } catch { return d; }
        }
    }

    // Audio im Speicher (Stereo, getrennte Kanaele) in der Abtastrate des Treibers
    class Pcm
    {
        public float[] L;
        public float[] R;
        public int Rate;
        public int SrcRate;   // Abtastrate der Datei vor einer Umrechnung
        public float Peak;    // groesster Betrag der Quelldaten
        public long Frames => L.Length;
    }

    class MemProvider : ISampleProvider
    {
        readonly float[] data;
        int pos;
        public WaveFormat WaveFormat { get; }
        public MemProvider(float[] interleaved, int rate)
        {
            data = interleaved;
            WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(rate, 2);
        }
        public int Read(float[] buffer, int offset, int count)
        {
            int n = Math.Min(count, data.Length - pos);
            if (n <= 0) return 0;
            Array.Copy(data, pos, buffer, offset, n);
            pos += n;
            return n;
        }
    }

    static class PcmLoader
    {
        // Liest die vom Player geschriebene Float-WAV (Stereo) und wandelt sie bei Bedarf auf die Treiber-Rate
        public static Pcm Load(string path, int targetRate)
        {
            byte[] b = File.ReadAllBytes(path);
            int rate = 44100, ch = 2, bits = 32, fmtTag = 3;
            int dataOff = -1, dataLen = 0;
            int p = 12;
            while (p + 8 <= b.Length)
            {
                string id = Encoding.ASCII.GetString(b, p, 4);
                int len = BitConverter.ToInt32(b, p + 4);
                if (id == "fmt ")
                {
                    fmtTag = BitConverter.ToInt16(b, p + 8);
                    ch = BitConverter.ToInt16(b, p + 10);
                    rate = BitConverter.ToInt32(b, p + 12);
                    bits = BitConverter.ToInt16(b, p + 22);
                }
                else if (id == "data")
                {
                    dataOff = p + 8;
                    dataLen = Math.Min(len, b.Length - dataOff);
                    break;
                }
                p += 8 + len + (len & 1);
            }
            if (dataOff < 0 || ch < 1 || fmtTag != 3 || bits != 32) throw new InvalidDataException("pcm-format");
            int frames = dataLen / (4 * ch);
            var inter = new float[frames * 2];
            for (int i = 0; i < frames; i++)
            {
                float l = BitConverter.ToSingle(b, dataOff + i * 4 * ch);
                float r = ch > 1 ? BitConverter.ToSingle(b, dataOff + i * 4 * ch + 4) : l;
                inter[i * 2] = l;
                inter[i * 2 + 1] = r;
            }
            if (rate != targetRate)
            {
                var rs = new WdlResamplingSampleProvider(new MemProvider(inter, rate), targetRate);
                var list = new List<float>(inter.Length * targetRate / Math.Max(1, rate) + 16);
                var tmp = new float[8192];
                int n;
                while ((n = rs.Read(tmp, 0, tmp.Length)) > 0)
                    for (int i = 0; i < n; i++) list.Add(tmp[i]);
                inter = list.ToArray();
            }
            int fr = inter.Length / 2;
            var pcm = new Pcm { L = new float[fr], R = new float[fr], Rate = targetRate };
            float pk = 0f;
            for (int i = 0; i < fr; i++)
            {
                float lv = inter[i * 2], rv = inter[i * 2 + 1];
                pcm.L[i] = lv; pcm.R[i] = rv;
                float al = lv < 0 ? -lv : lv, ar = rv < 0 ? -rv : rv;
                if (al > pk) pk = al;
                if (ar > pk) pk = ar;
            }
            pcm.Peak = pk;
            pcm.SrcRate = rate;
            return pcm;
        }
    }

    // ---------- Stimme (eine laufende Taste oder das Vorhoeren) ----------
    class Voice
    {
        public string Id;
        public int Seq;
        public bool Preview;
        public bool Silent;       // beim Ersetzen kein 'ended' melden
        public string Label = ""; // Ausgang (fuer das Pegelmeter)
        public int Ch0;           // erster Kanal (0-basiert) im Treiber
        public bool Mono;         // true: Summe aus L und R auf einen Kanal Ch0
        public bool Bus;          // Musik-Bus (Listen-Player): Pegel vom Mischer
        public Pcm Pcm;
        public int Rate;
        public long Pos, InP, OutP;
        public bool Region, LoopAll;
        public volatile bool Looping;
        public long Ls, Le;
        public float Gain = 1f;
        public long FadeInFrames, FadeInDone;
        public volatile bool Fading;
        public long FadeTotal, FadeDone;
        public float FadeV0;
        public float LastG;
        public volatile bool Done;
        public Mixer Owner;

        // Mischt 'frames' Frames in buf (interleaved, ch Kanaele)
        public void Mix(float[] buf, int offset, int frames, int ch, float masterA, float masterB, float busA, float busB)
        {
            int c0 = Ch0;
            if (c0 >= ch) { Done = true; return; }
            bool hasR = !Mono && c0 + 1 < ch;
            var L = Pcm.L;
            var R = Pcm.R;
            for (int i = 0; i < frames; i++)
            {
                if (Done) return;
                if (Looping && Region) { if (Pos >= Le) Pos = Ls + (Pos - Le); }
                else if (LoopAll) { if (Pos >= OutP) Pos = InP; }
                if (Pos >= OutP || Pos >= Pcm.Frames) { Done = true; return; }
                float g = Gain;
                if (FadeInDone < FadeInFrames) { g *= (float)FadeInDone / FadeInFrames; FadeInDone++; }
                if (Fading)
                {
                    if (FadeDone >= FadeTotal) { Done = true; return; }
                    double s = (double)FadeDone / FadeTotal;
                    g = FadeV0 * (float)Math.Pow(10.0, -3.0 * (1.0 - Math.Cos(Math.PI * s)) / 2.0 * 1.0);
                    FadeDone++;
                }
                LastG = g;
                float m = g * (masterA + (masterB - masterA) * i / frames);
                if (Bus) m *= busA + (busB - busA) * i / frames;
                int o = offset + i * ch + c0;
                if (Mono) buf[o] += (L[Pos] + R[Pos]) * 0.5f * m;
                else
                {
                    buf[o] += L[Pos] * m;
                    if (hasR) buf[o + 1] += R[Pos] * m;
                }
                Pos++;
            }
        }

        public void StartFade(double seconds)
        {
            if (Fading) return;
            FadeV0 = LastG > 0 ? LastG : Gain;
            FadeTotal = Math.Max(1, (long)(seconds * Rate));
            FadeDone = 0;
            Fading = true;
        }
    }

    // ---------- Protokoll im Speicher (wird nur auf Abruf an den Player gegeben) ----------
    static class Ring
    {
        static readonly object g = new object();
        static readonly List<string> lines = new List<string>();
        public static void Add(string s)
        {
            lock (g)
            {
                lines.Add(DateTime.Now.ToString("HH:mm:ss.fff") + "  " + s);
                if (lines.Count > 400) lines.RemoveRange(0, lines.Count - 400);
            }
        }
        public static string[] Snapshot() { lock (g) return lines.ToArray(); }
    }

    // Schuetzt den ASIO-Callback: Fehler -> Stille (statt dass der Treiber den letzten Puffer endlos wiederholt),
    // NaN/unendlich -> 0, Werte ausserhalb -1..1 werden begrenzt. Wichtige Ereignisse kommen ins Protokoll.
    class SafeMixer : ISampleProvider
    {
        readonly Mixer inner;
        readonly string name;
        readonly int channels;
        readonly int rate;
        long blocks;
        long badCount, clipCount;
        float winPeak;
        int winFrames;
        public volatile int WatchWindows;   // Anzahl 250-ms-Fenster, die noch protokolliert werden
        public long BlockCount => blocks;
        bool firstLogged, signalLogged, errLogged, badLogged, clipLogged;
        public WaveFormat WaveFormat => inner.WaveFormat;
        public SafeMixer(Mixer m, string driverName, int sampleRate) { inner = m; name = driverName; rate = Math.Max(8000, sampleRate); channels = Math.Max(1, m.Channels); }

        public int Read(float[] buffer, int offset, int count)
        {
            try
            {
                int n = inner.Read(buffer, offset, count);
                blocks++;
                float peak = 0f;
                int end = offset + count;
                for (int i = offset; i < end; i++)
                {
                    float x = buffer[i];
                    if (float.IsNaN(x) || float.IsInfinity(x)) { buffer[i] = 0f; badCount++; continue; }
                    float a = x < 0 ? -x : x;
                    if (a > peak) peak = a;
                    if (a > 1f) { buffer[i] = x < 0 ? -1f : 1f; clipCount++; }
                }
                if (WatchWindows > 0)
                {
                    if (peak > winPeak) winPeak = peak;
                    winFrames += count / channels;
                    if (winFrames >= rate / 4)
                    {
                        Ring.Add("[" + name + "] Pegel " + winPeak.ToString("0.000", System.Globalization.CultureInfo.InvariantCulture) + " (Block " + blocks + ")");
                        winPeak = 0f; winFrames = 0; WatchWindows--;
                    }
                }
                if (!firstLogged) { firstLogged = true; Ring.Add("[" + name + "] erster Block: " + (count / channels) + " Frames, " + channels + " Kanaele"); }
                if (!signalLogged && peak > 0f) { signalLogged = true; Ring.Add("[" + name + "] erstes Signal in Block " + blocks + ", Spitze " + peak.ToString("0.000", System.Globalization.CultureInfo.InvariantCulture)); }
                if (!badLogged && badCount > 0) { badLogged = true; Ring.Add("[" + name + "] WARNUNG: ungueltige Werte (NaN/unendlich) im Signal, auf 0 gesetzt"); }
                if (!clipLogged && clipCount > 0) { clipLogged = true; Ring.Add("[" + name + "] WARNUNG: Pegel ueber 0 dBFS im Signal, begrenzt (Spitze " + peak.ToString("0.000", System.Globalization.CultureInfo.InvariantCulture) + ")"); }
                return count;
            }
            catch (Exception e)
            {
                Mixer.Silence(buffer, offset, count);
                if (!errLogged) { errLogged = true; Ring.Add("[" + name + "] FEHLER im Audio-Callback: " + e.GetType().Name + ": " + e.Message); }
                return count;
            }
        }
    }

    // ---------- Mischer eines ASIO-Treibers ----------
    class Mixer : ISampleProvider
    {
        readonly object gate = new object();
        readonly List<Voice> voices = new List<Voice>();
        readonly ConcurrentQueue<Voice> finished;
        public int Channels;
        public volatile float Master = 1f;
        public volatile float BusTarget = 1f;
        float masterCur = -1f; // gleitet je Block zum Zielwert, damit ein gezogener Regler nicht knistert
        public float BusCur = 1f;
        public volatile float BusStep = 1f; // Aenderung je Frame (immer >= 0)
        public WaveFormat WaveFormat { get; }

        public Mixer(int rate, int channels, ConcurrentQueue<Voice> finishedQueue)
        {
            Channels = channels;
            finished = finishedQueue;
            WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(rate, channels);
        }

        public void Add(Voice v)
        {
            v.Owner = this;
            lock (gate) voices.Add(v);
        }

        public List<Voice> Snapshot()
        {
            lock (gate) return new List<Voice>(voices);
        }

        // Puffer leeren - bewusst als Schleife, NICHT mit Array.Clear: NAudio reicht hier ein byte[] durch, das nur als
        // float[] ausgegeben wird (WaveBuffer). Array.Clear wuerde 'count' Bytes statt Floats loeschen, also nur ein
        // Viertel; der Rest wuerde sich mit jedem Block aufschaukeln.
        public static void Silence(float[] buffer, int offset, int count)
        {
            for (int i = offset; i < offset + count; i++) buffer[i] = 0f;
        }

        public int Read(float[] buffer, int offset, int count)
        {
            Silence(buffer, offset, count);
            int frames = count / Channels;
            float busA = BusCur;
            float tgt = BusTarget;
            float delta = tgt - busA;
            float maxD = BusStep * frames;
            float busB = Math.Abs(delta) <= maxD ? tgt : busA + Math.Sign(delta) * maxD;
            BusCur = busB;
            float mB = Master;
            float mA = masterCur < 0f ? mB : masterCur;
            masterCur = mB;
            lock (gate)
            {
                bool any = false;
                for (int i = voices.Count - 1; i >= 0; i--)
                {
                    var v = voices[i];
                    if (v.Preview) continue;
                    any = true;
                    v.Mix(buffer, offset, frames, Channels, mA, mB, busA, busB);
                    if (v.Done) { voices.RemoveAt(i); finished.Enqueue(v); }
                }
                // Pegelmeter: nach dem Master, vor dem Vorhoeren und vor der Begrenzung
                if (any) Measure(buffer, offset, frames);
                for (int i = voices.Count - 1; i >= 0; i--)
                {
                    var v = voices[i];
                    if (!v.Preview) continue;
                    v.Mix(buffer, offset, frames, Channels, 1f, 1f, busA, busB);
                    if (v.Done) { voices.RemoveAt(i); finished.Enqueue(v); }
                }
            }
            return count;
        }

        float[] peaks = new float[0]; // je Kanal seit der letzten Abfrage
        void Measure(float[] buffer, int offset, int frames)
        {
            if (peaks.Length != Channels) peaks = new float[Channels];
            int o = offset;
            for (int i = 0; i < frames; i++)
                for (int c = 0; c < Channels; c++, o++)
                {
                    float a = Math.Abs(buffer[o]);
                    if (a > peaks[c]) peaks[c] = a;
                }
        }

        // Spitzen holen und zuruecksetzen; der neue Puffer entsteht ausserhalb der Sperre
        public float[] TakePeaks()
        {
            var fresh = new float[Channels];
            lock (gate) { var p = peaks; peaks = fresh; return p; }
        }
    }

    // ---------- ASIO-Treiber ----------
    class Driver
    {
        public string Name;
        public int Channels;
        public int Rate;
        public AsioOut Asio;
        public Mixer Mixer;
        public SafeMixer Safe;
        public long LastBlocks;
        public int StallSec;
        public bool Stalled;
        public bool Open => Asio != null;
    }

    class Core
    {
        readonly object outLock = new object();
        readonly Dictionary<string, Driver> drivers = new Dictionary<string, Driver>();
        readonly Dictionary<string, (string driver, int ch0, bool mono)> labels = new Dictionary<string, (string, int, bool)>();
        readonly Dictionary<string, JsonNode> buttons = new Dictionary<string, JsonNode>();
        readonly Dictionary<string, string> pcmPath = new Dictionary<string, string>();
        readonly Dictionary<string, Pcm> pcmCache = new Dictionary<string, Pcm>(); // Pfad|Rate
        readonly Dictionary<string, Voice> active = new Dictionary<string, Voice>();
        readonly ConcurrentQueue<Voice> finished = new ConcurrentQueue<Voice>();
        Voice preview;
        int rate = 48000;
        float master = 1f;
        float busGain = 1f;
        float busRamp = 0f;
        string previewLabel = "";

        public void Send(JsonObject o)
        {
            lock (outLock)
            {
                Console.Out.WriteLine(o.ToJsonString());
                Console.Out.Flush();
            }
        }
        JsonObject Evt(string t) => new JsonObject { ["t"] = t };

        // ---------- Start: Treiber auflisten ----------
        public void Probe()
        {
            string[] names;
            try { names = AsioOut.GetDriverNames(); }
            catch (Exception e) { Log("GetDriverNames: " + e.Message); names = new string[0]; }
            foreach (var n in names)
            {
                int ch = 2;
                try
                {
                    using (var a = new AsioOut(n)) ch = Math.Max(1, a.DriverOutputChannelCount);
                }
                catch (Exception e)
                {
                    Log("Treiber " + n + " nicht abfragbar: " + e.Message);
                    continue;
                }
                var d = new Driver { Name = n, Channels = ch };
                drivers[n] = d;
                // Stereopaare (1-2, 3-4 ...) und einzelne Kanaele (Mono-Summe)
                for (int p = 0; p < ch / 2; p++)
                    labels["ASIO: " + n + " " + (p * 2 + 1) + "-" + (p * 2 + 2)] = (n, p * 2, false);
                for (int c = 0; c < ch; c++)
                    labels["ASIO: " + n + " " + (c + 1)] = (n, c, true);
            }
            AnnounceDevices();
        }

        void AnnounceDevices()
        {
            var arr = new JsonArray();
            foreach (var kv in labels.OrderBy(k => k.Key, StringComparer.OrdinalIgnoreCase))
            {
                int chs = drivers.TryGetValue(kv.Value.driver, out var dd) ? dd.Channels : 2;
                arr.Add(new JsonObject
                {
                    ["label"] = kv.Key,
                    ["driver"] = kv.Value.driver,
                    ["ch"] = kv.Value.ch0 + 1,
                    ["mono"] = kv.Value.mono,
                    ["channels"] = chs,
                });
            }
            var o = Evt("asioDevices");
            o["list"] = arr;
            Send(o);
        }

        static void Log(string s) { Ring.Add(s); Console.Error.WriteLine(s); }

        // ---------- Treiber oeffnen ----------
        Driver OpenDriver(string name)
        {
            if (!drivers.TryGetValue(name, out var d)) return null;
            if (d.Open) return d;
            int[] tries = new[] { rate, 48000, 44100, 96000 }.Distinct().ToArray();
            Exception last = null;
            foreach (int r in tries)
            {
                AsioOut a = null;
                try
                {
                    a = new AsioOut(name);
                    d.Channels = Math.Max(1, a.DriverOutputChannelCount);
                    var mixer = new Mixer(r, d.Channels, finished) { Master = master };
                    ApplyBus(mixer, r, true);
                    Log("Oeffne Treiber '" + name + "': " + d.Channels + " Ausgangskanaele, " + r + " Hz");
                    var safe = new SafeMixer(mixer, name, r);
                    a.Init(new SampleToWaveProvider(safe));
                    a.PlaybackStopped += (s, e) =>
                    {
                        Log("Treiber '" + name + "' gestoppt" + (e.Exception != null ? ": " + e.Exception.Message : ""));
                        if (d.Asio == a) { d.Asio = null; d.Mixer = null; d.Safe = null; var o = Evt("asioStatus"); o["driver"] = name; o["ok"] = false; o["err"] = e.Exception != null ? e.Exception.Message : "gestoppt"; Send(o); }
                    };
                    a.Play();
                    d.Asio = a; d.Mixer = mixer; d.Safe = safe; d.Rate = r; d.LastBlocks = 0; d.StallSec = 0; d.Stalled = false;
                    Log("Treiber '" + name + "' laeuft (" + r + " Hz)");
                    var ok = Evt("asioStatus"); ok["driver"] = name; ok["ok"] = true; Send(ok);
                    return d;
                }
                catch (Exception e)
                {
                    last = e;
                    Log("Treiber '" + name + "' bei " + r + " Hz fehlgeschlagen: " + e.GetType().Name + ": " + e.Message);
                    try { a?.Dispose(); } catch { }
                }
            }
            var er = Evt("asioStatus"); er["driver"] = name; er["ok"] = false; er["err"] = last != null ? last.Message : "Treiber nicht verfuegbar"; Send(er);
            return null;
        }

        void CloseAllDrivers()
        {
            foreach (var d in drivers.Values)
            {
                try { d.Asio?.Stop(); } catch { }
                try { d.Asio?.Dispose(); } catch { }
                d.Asio = null; d.Mixer = null; d.Safe = null;
            }
        }

        Pcm GetPcm(string file, int driverRate)
        {
            if (!pcmPath.TryGetValue(file, out var path)) return null;
            string key = path + "|" + driverRate;
            if (!pcmCache.TryGetValue(key, out var pcm))
            {
                pcm = PcmLoader.Load(path, driverRate);
                pcmCache[key] = pcm;
                Log("Geladen " + Path.GetFileName(path) + ": Quellrate " + pcm.SrcRate + " Hz, Treiberrate " + driverRate + " Hz" + (pcm.SrcRate != driverRate ? " (umgerechnet)" : "") + ", Spitze der Daten " + pcm.Peak.ToString("0.000", System.Globalization.CultureInfo.InvariantCulture) + ", " + (pcm.Frames / (double)driverRate).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " s");
            }
            return pcm;
        }

        // ---------- Befehle ----------
        public void Handle(JsonNode m)
        {
            string t = J.S(m, "t");
            switch (t)
            {
                case "sync": Sync(m); break;
                case "getLog":
                    {
                        var lo = Evt("log");
                        var la = new JsonArray();
                        foreach (var ln in Ring.Snapshot()) la.Add(ln);
                        lo["lines"] = la;
                        Send(lo);
                        break;
                    }
                case "pcm":
                    pcmPath[J.S(m, "file")] = J.S(m, "path");
                    foreach (var k in pcmCache.Keys.Where(k => k.StartsWith(J.S(m, "path") + "|")).ToList()) pcmCache.Remove(k);
                    Preload();
                    break;
                case "play": Play(J.S(m, "id"), (int)J.D(m, "seq")); break;
                case "stop": StopVoice(J.S(m, "id"), J.D(m, "fade")); break;
                case "exit":
                    if (active.TryGetValue(J.S(m, "id"), out var ev) && ev.Region) ev.Looping = false;
                    break;
                case "stopAll":
                    foreach (var v in active.Values.ToList()) StopVoice(v.Id, J.D(m, "fade"));
                    break;
                case "master":
                    SetMaster((float)J.D(m, "v", 1));
                    break;
                case "bus":
                    busGain = (float)J.D(m, "gain", 1);
                    busRamp = (float)J.D(m, "ramp", 0);
                    foreach (var d in drivers.Values) if (d.Mixer != null) ApplyBus(d.Mixer, d.Rate, false);
                    break;
                case "audition": Audition(m); break;
                case "auditionStop": KillPreview(true); break;
                case "quit": CloseAllDrivers(); Environment.Exit(0); break;
            }
        }

        // Bus-Pegel setzen; sofort = ohne Rampe
        void ApplyBus(Mixer mx, int rt, bool immediate)
        {
            mx.BusTarget = busGain;
            if (immediate || busRamp <= 0.001f) { mx.BusCur = busGain; mx.BusStep = 1f; }
            else mx.BusStep = Math.Abs(busGain - mx.BusCur) / Math.Max(1f, busRamp * rt);
        }

        void SetMaster(float v)
        {
            master = v;
            foreach (var d in drivers.Values) if (d.Mixer != null) d.Mixer.Master = v;
        }

        void Sync(JsonNode m)
        {
            rate = (int)J.D(m, "rate", 48000);
            SetMaster((float)J.D(m, "master", 1));
            previewLabel = J.S(m, "previewOutput");
            buttons.Clear();
            var arr = m["buttons"] as JsonArray;
            if (arr != null) foreach (var b in arr) buttons[J.S(b, "id")] = b;
            // Laufende Stimmen von Tasten, die es nicht mehr gibt, beenden
            foreach (var v in active.Values.ToList()) if (!buttons.ContainsKey(v.Id)) KillVoice(v, true);
            // benoetigte Treiber vorab oeffnen
            var need = new HashSet<string>();
            foreach (var b in buttons.Values) if (labels.TryGetValue(J.S(b, "output"), out var tgt)) need.Add(tgt.driver);
            if (previewLabel != "" && labels.TryGetValue(previewLabel, out var pt)) need.Add(pt.driver);
            foreach (var n in need) OpenDriver(n);
            Preload();
        }

        void Preload()
        {
            foreach (var b in buttons.Values)
            {
                if (!labels.TryGetValue(J.S(b, "output"), out var tgt)) continue;
                if (!drivers.TryGetValue(tgt.driver, out var d) || !d.Open) continue;
                try { GetPcm(J.S(b, "file"), d.Rate); } catch (Exception e) { Log("Laden: " + e.Message); }
            }
        }

        void Play(string id, int seq)
        {
            if (!buttons.TryGetValue(id, out var b)) { Err(id, seq, "unknown"); return; }
            if (!labels.TryGetValue(J.S(b, "output"), out var tgt)) { Err(id, seq, "nodevice"); return; }
            var d = OpenDriver(tgt.driver);
            if (d == null) { Err(id, seq, "driver"); return; }
            Pcm pcm;
            try { pcm = GetPcm(J.S(b, "file"), d.Rate); }
            catch (Exception e) { Log("Laden: " + e.Message); Err(id, seq, "pcm"); return; }
            if (pcm == null) { Err(id, seq, "pcm"); return; }

            if (active.TryGetValue(id, out var old)) KillVoice(old, true);

            double dur = pcm.Frames / (double)d.Rate;
            double inS = Math.Min(Math.Max(0, J.D(b, "inPoint")), Math.Max(0, dur - 0.01));
            double outS = J.D(b, "outPoint") > inS + 0.01 ? Math.Min(J.D(b, "outPoint"), dur) : dur;
            bool region = J.B(b, "loopRegion") && J.D(b, "loopStart") >= inS && J.D(b, "loopEnd") <= outS + 1e-6 && J.D(b, "loopEnd") - J.D(b, "loopStart") >= 0.05;
            var v = new Voice
            {
                Id = id, Seq = seq, Label = J.S(b, "output"), Ch0 = tgt.ch0, Mono = tgt.mono, Bus = J.S(b, "bus") == "music", Pcm = pcm, Rate = d.Rate,
                InP = (long)(inS * d.Rate), OutP = (long)(outS * d.Rate),
                Region = region, Looping = region,
                LoopAll = !region && J.B(b, "loop"),
                Gain = (float)Math.Pow(10.0, J.D(b, "gainDb") / 20.0),
                FadeInFrames = (long)(J.D(b, "fadeIn") * d.Rate),
            };
            v.Pos = v.InP;
            if (region) { v.Ls = (long)(J.D(b, "loopStart") * d.Rate); v.Le = Math.Min((long)(J.D(b, "loopEnd") * d.Rate), v.OutP); }
            Log("Start " + id + ": Kanal " + (tgt.ch0 + 1) + (tgt.mono ? " (mono)" : "-" + (tgt.ch0 + 2)) + ", " + pcm.Frames + " Frames, Verstaerkung " + v.Gain.ToString("0.000", System.Globalization.CultureInfo.InvariantCulture) + ", Master " + master.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture));
            active[id] = v;
            d.Mixer.Add(v);
            if (d.Safe != null) { d.Safe.WatchWindows = 16; Log("  aktive Stimmen im Treiber: " + d.Mixer.Snapshot().Count + ", Callbacks bisher " + d.Safe.BlockCount); }
            watchSec = 8;
            var o = Evt("started"); o["id"] = id; o["seq"] = seq; o["dur"] = outS - inS; Send(o);
        }

        void StopVoice(string id, double fade)
        {
            if (!active.TryGetValue(id, out var v)) return;
            Log("Stopp " + id + (fade > 0 ? " mit Ausblendung " + fade.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " s" : " sofort"));
            watchSec = 8;
            if (fade > 0) v.StartFade(fade);
            else KillVoice(v, false);
        }

        // Stimme sofort beenden; silent = kein 'ended' melden
        void KillVoice(Voice v, bool silent)
        {
            v.Silent = silent;
            v.Done = true; // der Mischer entfernt sie beim naechsten Block
            if (active.TryGetValue(v.Id, out var cur) && cur == v) active.Remove(v.Id);
            if (!silent) { var o = Evt("ended"); o["id"] = v.Id; o["seq"] = v.Seq; Send(o); v.Silent = true; }
        }

        void Err(string id, int seq, string why)
        {
            var o = Evt("error"); o["id"] = id; o["seq"] = seq; o["err"] = why; Send(o);
        }

        // ---------- Vorhoeren ----------
        void KillPreview(bool report)
        {
            var p = preview;
            if (p == null) return;
            preview = null;
            p.Silent = true;
            if (!p.Fading) p.StartFade(0.01);
            if (report) SendAuditionPos(p, false);
        }

        void SendAuditionPos(Voice p, bool playing)
        {
            var o = Evt("auditionPos");
            o["pos"] = p.Pos / (double)p.Rate;
            o["dur"] = p.Pcm.Frames / (double)p.Rate;
            o["playing"] = playing;
            Send(o);
        }

        void Audition(JsonNode m)
        {
            string label = J.S(m, "output");
            if (!labels.TryGetValue(label, out var tgt)) return;
            var d = OpenDriver(tgt.driver);
            if (d == null) return;
            Pcm pcm;
            try { pcm = GetPcm(J.S(m, "file"), d.Rate); } catch (Exception e) { Log("Vorhoeren: " + e.Message); return; }
            if (pcm == null) return;
            KillPreview(false); // Springen: altes kurz ausblenden, kein 'beendet'
            double dur = pcm.Frames / (double)d.Rate;
            double hi = J.D(m, "hi") > 0.01 ? Math.Min(J.D(m, "hi"), dur) : dur;
            double from = Math.Max(0, Math.Min(J.D(m, "from"), Math.Max(0, hi - 0.01)));
            double ls = Math.Max(0, J.D(m, "loopStart"));
            double le = Math.Min(J.D(m, "loopEnd"), dur);
            bool looping = le - ls >= 0.05 && from < le;
            var v = new Voice
            {
                Id = "__preview__", Preview = true, Ch0 = tgt.ch0, Mono = tgt.mono, Pcm = pcm, Rate = d.Rate,
                InP = 0, OutP = (long)(hi * d.Rate), Pos = (long)(from * d.Rate),
                Region = looping, Looping = looping,
                Ls = (long)(ls * d.Rate), Le = (long)(le * d.Rate),
                Gain = (float)Math.Pow(10.0, J.D(m, "gainDb") / 20.0),
                FadeInFrames = (long)(0.01 * d.Rate),
            };
            preview = v;
            d.Mixer.Add(v);
            if (d.Safe != null) d.Safe.WatchWindows = 16;
            Log("Vorhoeren Start: " + Path.GetFileName(pcmPath.TryGetValue(J.S(m, "file"), out var apath) ? apath : "?") + ", Kanal " + (tgt.ch0 + 1) + (tgt.mono ? " (mono)" : "-" + (tgt.ch0 + 2)) + ", aktive Stimmen im Treiber: " + d.Mixer.Snapshot().Count);
            watchSec = 8;
            SendAuditionPos(v, true);
        }

        // ---------- Pegelmeter: Spitzen je benutztem Ausgang, alle 50 ms, solange Ton laeuft ----------
        readonly HashSet<string> metered = new HashSet<string>();
        void SendLevels()
        {
            var now = new HashSet<string>(active.Values.Select(v => v.Label));
            metered.UnionWith(now);
            if (metered.Count == 0) return;
            var taken = new Dictionary<string, float[]>();
            var arr = new JsonArray();
            foreach (var label in metered.ToList())
            {
                if (!labels.TryGetValue(label, out var tgt) || !drivers.TryGetValue(tgt.driver, out var d)) { metered.Remove(label); continue; }
                if (!taken.TryGetValue(tgt.driver, out var pk)) taken[tgt.driver] = pk = d.Mixer != null ? d.Mixer.TakePeaks() : new float[0];
                float l = PeakAt(pk, tgt.ch0), r = tgt.mono ? l : PeakAt(pk, tgt.ch0 + 1);
                if (!now.Contains(label) && l < 1e-4f && r < 1e-4f) metered.Remove(label); // ausgeklungen: einmal Stille melden
                arr.Add(new JsonObject { ["o"] = label, ["l"] = l, ["r"] = r });
            }
            var o = Evt("level"); o["list"] = arr; Send(o);
        }
        static float PeakAt(float[] p, int i) => i >= 0 && i < p.Length ? Math.Min(p[i], 100f) : 0f;

        // ---------- Takt: Positionen und beendete Stimmen melden ----------
        int tickCount;
        int watchSec;
        public void Tick()
        {
            // beendete Stimmen
            while (finished.TryDequeue(out var v))
            {
                if (v.Preview)
                {
                    if (!v.Silent && preview == v) { preview = null; SendAuditionPos(v, false); }
                    continue;
                }
                if (active.TryGetValue(v.Id, out var cur) && cur == v) active.Remove(v.Id);
                if (!v.Silent) { var o = Evt("ended"); o["id"] = v.Id; o["seq"] = v.Seq; Send(o); }
            }
            tickCount++;
            if (tickCount % 20 == 0)
            {
                foreach (var dr in drivers.Values)
                {
                    if (!dr.Open || dr.Safe == null) continue;
                    long b = dr.Safe.BlockCount;
                    if (b == dr.LastBlocks)
                    {
                        dr.StallSec++;
                        if (dr.StallSec == 2 && !dr.Stalled) { dr.Stalled = true; Log("WARNUNG [" + dr.Name + "]: ASIO-Callback steht seit 2 s (Zaehler " + b + ")"); }
                    }
                    else
                    {
                        if (dr.Stalled) Log("[" + dr.Name + "] Callback laeuft wieder (Zaehler " + b + ")");
                        if (watchSec > 0) Log("[" + dr.Name + "] Callbacks gesamt " + b + " (+" + (b - dr.LastBlocks) + " in 1 s)");
                        dr.Stalled = false; dr.StallSec = 0; dr.LastBlocks = b;
                    }
                }
                if (watchSec > 0) watchSec--;
            }
            var p = preview;
            if (p != null) SendAuditionPos(p, true);
            SendLevels();
            if (tickCount % 2 == 0 && active.Count > 0)
            {
                var arr = new JsonArray();
                foreach (var v in active.Values.ToList())
                {
                    arr.Add(new JsonObject
                    {
                        ["id"] = v.Id,
                        ["seq"] = v.Seq,
                        ["pos"] = Math.Max(0, (v.Pos - v.InP)) / (double)v.Rate,
                        ["dur"] = (v.OutP - v.InP) / (double)v.Rate,
                        ["fading"] = v.Fading,
                        ["looping"] = v.Region && v.Looping,
                    });
                }
                var o = Evt("tick"); o["voices"] = arr; Send(o);
            }
        }
    }

    static class Program
    {
        [STAThread]
        static void Main()
        {
            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);
            var core = new Core();
            // Takt in eigenem Thread (50 ms); Befehle und ASIO-Zugriffe bleiben im Hauptthread
            var q = new BlockingCollection<JsonNode>();
            var tick = new Timer(_ => { q.Add(null); }, null, 50, 50);
            var reader = new Thread(() =>
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    if (line.Length == 0) continue;
                    try { q.Add(JsonNode.Parse(line)); } catch { }
                }
                q.Add(new JsonObject { ["t"] = "quit" });
            }) { IsBackground = true };
            reader.Start();

            try { core.Probe(); }
            catch (Exception e) { Console.Error.WriteLine("Probe: " + e); }
            core.Send(new JsonObject { ["t"] = "asioReady" });

            foreach (var m in q.GetConsumingEnumerable())
            {
                try
                {
                    if (m == null) core.Tick();
                    else core.Handle(m);
                }
                catch (Exception e)
                {
                    Console.Error.WriteLine("Fehler: " + e);
                }
            }
            GC.KeepAlive(tick);
        }
    }
}

// Tonausgabe fuer die Raspberry-Pi-Fassung: liest Stereo-Float-Bloecke von stdin und schreibt sie an ALSA.
// Nach jedem geschriebenen Block fordert ein Byte auf stdout den naechsten an (der Mischer rechnet also genau
// so viel, wie die Soundkarte braucht). Meldungen gehen zeilenweise nach stderr: "OPEN name rate buffer", "XRUN n", "ERR text".
// Aufruf: alsa-out <rate> <periode> <puffer> <geraet> [weitere Geraete als Ausweg ...]
#include <alsa/asoundlib.h>
#include <errno.h>
#include <sched.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int readAll(char *p, size_t n) {
  while (n) {
    ssize_t r = read(0, p, n);
    if (r == 0) return 0;
    if (r < 0) { if (errno == EINTR) continue; return 0; }
    p += r; n -= (size_t)r;
  }
  return 1;
}

static int setup(snd_pcm_t *pcm, unsigned rate, snd_pcm_uframes_t *per, snd_pcm_uframes_t *buf, snd_pcm_format_t *fmt) {
  static const snd_pcm_format_t F[] = { SND_PCM_FORMAT_S32_LE, SND_PCM_FORMAT_S16_LE, SND_PCM_FORMAT_FLOAT_LE };
  snd_pcm_hw_params_t *hw; snd_pcm_sw_params_t *sw; int e, dir = 0; unsigned i;
  snd_pcm_hw_params_alloca(&hw); snd_pcm_sw_params_alloca(&sw);
  if ((e = snd_pcm_hw_params_any(pcm, hw)) < 0) return e;
  if ((e = snd_pcm_hw_params_set_access(pcm, hw, SND_PCM_ACCESS_RW_INTERLEAVED)) < 0) return e;
  for (i = 0, e = -EINVAL; i < 3 && e < 0; i++) if ((e = snd_pcm_hw_params_set_format(pcm, hw, F[i])) >= 0) *fmt = F[i];
  if (e < 0) return e;
  if ((e = snd_pcm_hw_params_set_channels(pcm, hw, 2)) < 0) return e;
  if ((e = snd_pcm_hw_params_set_rate(pcm, hw, rate, 0)) < 0) return e;
  if ((e = snd_pcm_hw_params_set_period_size_near(pcm, hw, per, &dir)) < 0) return e;
  if ((e = snd_pcm_hw_params_set_buffer_size_near(pcm, hw, buf)) < 0) return e;
  if ((e = snd_pcm_hw_params(pcm, hw)) < 0) return e;
  snd_pcm_hw_params_get_buffer_size(hw, buf);
  if ((e = snd_pcm_sw_params_current(pcm, sw)) < 0) return e;
  snd_pcm_uframes_t start = *buf > *per ? *buf - *per : *buf;
  if ((e = snd_pcm_sw_params_set_start_threshold(pcm, sw, start)) < 0) return e;
  if ((e = snd_pcm_sw_params(pcm, sw)) < 0) return e;
  return snd_pcm_prepare(pcm);
}

int main(int argc, char **argv) {
  if (argc < 5) { fprintf(stderr, "ERR aufruf\n"); return 2; }
  unsigned rate = (unsigned)atoi(argv[1]);
  snd_pcm_uframes_t block = (snd_pcm_uframes_t)atoi(argv[2]), want = (snd_pcm_uframes_t)atoi(argv[3]);
  snd_pcm_uframes_t per = block, buf = want;
  snd_pcm_format_t fmt = SND_PCM_FORMAT_S16_LE;
  snd_pcm_t *pcm = NULL; int e = -ENODEV, i; const char *dev = "";
  if (block < 32 || block > 8192) { fprintf(stderr, "ERR periode\n"); return 2; }
  signal(SIGPIPE, SIG_IGN);
  for (i = 4; i < argc; i++) {
    dev = argv[i]; per = block; buf = want;
    if ((e = snd_pcm_open(&pcm, dev, SND_PCM_STREAM_PLAYBACK, 0)) < 0) { pcm = NULL; continue; }
    if ((e = setup(pcm, rate, &per, &buf, &fmt)) >= 0) break;
    snd_pcm_close(pcm); pcm = NULL;
  }
  if (!pcm) { fprintf(stderr, "ERR %s\n", snd_strerror(e)); return 3; }
  struct sched_param sp; memset(&sp, 0, sizeof sp); sp.sched_priority = 20;
  sched_setscheduler(0, SCHED_FIFO, &sp); // nur mit Berechtigung wirksam, sonst ohne
  fprintf(stderr, "OPEN %s %u %lu\n", dev, rate, (unsigned long)buf);

  float *in = malloc(block * 2 * sizeof(float));
  int32_t *o32 = malloc(block * 2 * sizeof(int32_t));
  int16_t *o16 = (int16_t *)o32;
  unsigned long xr = 0; uint32_t rnd = 22222;
  char one = 'r';
  if (!in || !o32 || write(1, &one, 1) != 1) return 4;
  while (readAll((char *)in, block * 2 * sizeof(float))) {
    const void *out = in; size_t fb = 8; snd_pcm_uframes_t k, n = block * 2;
    if (fmt == SND_PCM_FORMAT_S32_LE) {
      for (k = 0; k < n; k++) { float v = in[k]; v = v > 1.f ? 1.f : v < -1.f ? -1.f : v; o32[k] = (int32_t)(v * 2147483520.0f); }
      out = o32;
    } else if (fmt == SND_PCM_FORMAT_S16_LE) {
      for (k = 0; k < n; k++) { // Dither, aber echte Stille bleibt still
        float v = in[k], d = 0.f;
        if (v != 0.f) { rnd = rnd * 1664525u + 1013904223u; float a = (rnd >> 8) / 16777216.f; rnd = rnd * 1664525u + 1013904223u; d = a - (rnd >> 8) / 16777216.f; }
        v = v * 32766.f + d; v = v > 32767.f ? 32767.f : v < -32768.f ? -32768.f : v;
        o16[k] = (int16_t)(v < 0 ? v - .5f : v + .5f);
      }
      out = o16; fb = 4;
    }
    snd_pcm_uframes_t left = block; const char *p = out;
    while (left) {
      snd_pcm_sframes_t w = snd_pcm_writei(pcm, p, left);
      if (w == -EPIPE) { xr++; fprintf(stderr, "XRUN %lu\n", xr); if (snd_pcm_prepare(pcm) < 0) { fprintf(stderr, "ERR xrun\n"); return 5; } continue; }
      if (w == -EINTR || w == -EAGAIN) continue;
      if (w < 0) { if (snd_pcm_recover(pcm, (int)w, 1) < 0) { fprintf(stderr, "ERR %s\n", snd_strerror((int)w)); return 5; } continue; }
      left -= (snd_pcm_uframes_t)w; p += (size_t)w * fb;
    }
    if (write(1, &one, 1) != 1) break;
  }
  snd_pcm_drop(pcm); snd_pcm_close(pcm);
  return 0;
}

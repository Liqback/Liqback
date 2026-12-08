"""Original, quiet background music bed for the Liqback videos.

Everything is synthesised here (no samples, no outside music), so there is
nothing to license. Warm minor pad with a soft sidechain pump, a gentle
plucked arpeggio, a sub pulse and a faint shaker, in a small room reverb.

Usage: python music_bed.py <seconds> <out.wav> [--bpm 96] [--seed 7]
"""
import argparse

import numpy as np
import soundfile as sf

SR = 44100


def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def fft_filter(x, lo=None, hi=None, slope=2.0):
    """Static low/high-pass by shaping the spectrum (works on mono or stereo)."""
    n = x.shape[0]
    spec = np.fft.rfft(x, axis=0)
    f = np.fft.rfftfreq(n, 1 / SR)
    g = np.ones_like(f)
    if hi:
        g *= 1 / np.sqrt(1 + (f / hi) ** (2 * slope))
    if lo:
        g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** (2 * slope))
    if x.ndim == 2:
        g = g[:, None]
    return np.fft.irfft(spec * g, n=n, axis=0)


def fft_convolve(x, ir):
    n = x.shape[0] + ir.shape[0] - 1
    size = 1 << (n - 1).bit_length()
    y = np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(ir, size), size)
    return y[: x.shape[0]]


def saw(freq, t, harmonics=10):
    out = np.zeros_like(t)
    for k in range(1, harmonics + 1):
        if freq * k > 9000:
            break
        out += np.sin(2 * np.pi * freq * k * t) / k
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("seconds", type=float)
    ap.add_argument("out")
    ap.add_argument("--bpm", type=float, default=96)
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)

    dur = a.seconds
    n = int(dur * SR)
    t = np.arange(n) / SR
    beat = 60 / a.bpm
    bar = 4 * beat

    # Am9 - Fmaj9 - Cmaj7 - G6 (vi - IV - I - V), voiced around middle C.
    chords = [
        (45, [57, 60, 64, 67, 71]),  # Am9
        (41, [57, 60, 64, 65, 67]),  # Fmaj9
        (48, [55, 59, 60, 64, 67]),  # Cmaj7
        (43, [55, 59, 62, 64, 67]),  # G6
    ]

    pad = np.zeros((n, 2))
    pluck = np.zeros((n, 2))
    sub = np.zeros(n)
    shaker = np.zeros(n)

    nbars = int(np.ceil(dur / bar)) + 1
    for b in range(nbars):
        root, notes = chords[b % 4]
        start = b * bar
        if start >= dur:
            break
        # Pad: each chord overlaps the next by its release, for smooth changes.
        s0 = int(start * SR)
        s1 = min(n, int((start + bar + 0.9) * SR))
        tt = t[s0:s1] - start
        env = np.minimum(1, tt / 0.9) * np.clip((bar + 0.9 - tt) / 0.9, 0, 1)
        for i, m in enumerate(notes):
            f = midi_hz(m)
            for side, det in ((0, -0.07), (1, 0.07)):
                tone = saw(f * 2 ** (det / 12), tt, 8) + 0.6 * saw(f * 2 ** (-det / 24), tt, 8)
                pad[s0:s1, side] += env * tone * (0.9 if i else 1.0)

        # Plucked arpeggio, eighth notes, chord tones an octave up.
        arp = [notes[0] + 12, notes[2] + 12, notes[3] + 12, notes[1] + 12, notes[4] + 12, notes[2] + 12, notes[3] + 12, notes[1] + 12]
        for k in range(8):
            on = start + k * beat / 2
            if on >= dur:
                break
            p0 = int(on * SR)
            p1 = min(n, p0 + int(1.6 * SR))
            tp = t[p0:p1] - on
            f = midi_hz(arp[k])
            tone = np.sin(2 * np.pi * f * tp) + 0.25 * np.sin(2 * np.pi * 2 * f * tp) + 0.08 * np.sin(2 * np.pi * 3 * f * tp)
            e = (1 - np.exp(-tp / 0.004)) * np.exp(-tp / 0.28)
            vel = 0.75 + 0.25 * rng.random()
            pan = 0.35 if k % 2 else -0.35
            pluck[p0:p1, 0] += tone * e * vel * (1 - pan) / 2
            pluck[p0:p1, 1] += tone * e * vel * (1 + pan) / 2

        # Sub pulse on every beat, root note.
        for k in range(4):
            on = start + k * beat
            if on >= dur:
                break
            p0 = int(on * SR)
            p1 = min(n, p0 + int(beat * SR))
            tp = t[p0:p1] - on
            e = (1 - np.exp(-tp / 0.015)) * (0.55 + 0.45 * np.exp(-tp / 0.18)) * np.clip((beat - tp) / 0.03, 0, 1)
            sub[p0:p1] += np.sin(2 * np.pi * midi_hz(root - 12 if root > 40 else root) * tp) * e

        # Faint shaker on the off-beats.
        for k in range(4):
            on = start + k * beat + beat / 2
            if on >= dur:
                break
            p0 = int(on * SR)
            p1 = min(n, p0 + int(0.12 * SR))
            tp = t[p0:p1] - on
            shaker[p0:p1] += rng.standard_normal(p1 - p0) * (1 - np.exp(-tp / 0.004)) * np.exp(-tp / 0.035)

    # Shape each part.
    pad = fft_filter(pad, lo=110, hi=1400, slope=2)
    ph = t % beat
    pump = 1 - 0.28 * (1 - np.exp(-ph / 0.012)) * np.exp(-ph / 0.11)  # soft sidechain-style breathing, no step
    pad *= pump[:, None]
    pluck = fft_filter(pluck, lo=250, hi=3200, slope=1.5)
    sub = fft_filter(sub, hi=160, slope=2)
    shaker = fft_filter(shaker, lo=6000, hi=12000, slope=2)

    def norm(x):
        return x / (np.max(np.abs(x)) + 1e-9)

    dry = (
        0.55 * norm(pad)
        + 0.30 * norm(pluck)
        + 0.30 * norm(sub)[:, None]
        + 0.035 * norm(shaker)[:, None]
    )

    # Small, dark room: decaying stereo noise impulse.
    ir_len = int(2.4 * SR)
    ti = np.arange(ir_len) / SR
    ir = rng.standard_normal((ir_len, 2)) * np.exp(-ti / 0.75)[:, None]
    ir = fft_filter(ir, hi=3500, slope=1)
    ir /= np.sqrt(np.sum(ir ** 2, axis=0))
    send = 0.8 * norm(pad) + 0.6 * norm(pluck)
    wet = np.stack([fft_convolve(send[:, c], ir[:, c]) for c in (0, 1)], axis=1)
    mix = dry + 0.22 * norm(wet)

    mix = fft_filter(mix, hi=9000, slope=1.5)

    # Fade in, fade out.
    fin = np.minimum(1, t / 2.0)
    fout = np.clip((dur - t) / 3.0, 0, 1)
    mix *= (fin * fout)[:, None]
    mix *= 10 ** (-1 / 20) / (np.max(np.abs(mix)) + 1e-9)
    sf.write(a.out, mix.astype(np.float32), SR)
    print(f"{a.out}: {dur:.2f} s, {a.bpm:g} BPM, stereo {SR} Hz")


if __name__ == "__main__":
    main()

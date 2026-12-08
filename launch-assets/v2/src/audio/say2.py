"""Speak lines built from phrases, with set pauses and per-line pace.

python say2.py <lines.json> <out-folder-name> [voice]

lines.json is a list of:
  {"key", "caption", "phrases": [["text", pause_ms_after], ...], "speed": 1.0}
"spoken" (the joined phrases) is written back into durations.json, so the
sync sheets keep working. One WAV per line, durations.json, and
preview-all-lines.wav (lines joined with 0.45 s of air).
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parent.parent
lines = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
out = ROOT / "out" / sys.argv[2]
voice = sys.argv[3] if len(sys.argv) > 3 else "af_heart"
out.mkdir(parents=True, exist_ok=True)

kokoro = Kokoro(str(ROOT / "models" / "kokoro-v1.0.onnx"), str(ROOT / "models" / "voices-v1.0.bin"))
lang = "en-gb" if voice.startswith("b") else "en-us"


def speak(text, speed):
    samples, rate = kokoro.create(text, voice=voice, speed=speed, lang=lang)
    s = np.asarray(samples, dtype=np.float32)
    loud = np.flatnonzero(np.abs(s) > 0.01)
    if loud.size:
        pad = int(rate * 0.04)
        s = s[max(loud[0] - pad, 0): loud[-1] + pad]
    fade = min(int(rate * 0.006), len(s) // 2)
    if fade:
        ramp = np.linspace(0, 1, fade, dtype=np.float32)
        s[:fade] *= ramp
        s[-fade:] *= ramp[::-1]
    return s, rate


report = {"voice": voice, "lines": []}
joined, total, rate = [], 0.0, 24000
for line in lines:
    speed = float(line.get("speed", 1.0))
    parts = []
    for text, pause_ms in line["phrases"]:
        s, rate = speak(text, speed)
        parts.append(s)
        if pause_ms:
            parts.append(np.zeros(int(rate * pause_ms / 1000), dtype=np.float32))
    samples = np.concatenate(parts)
    seconds = round(len(samples) / rate, 3)
    name = f"line-{line['key']}.wav"
    sf.write(str(out / name), samples, rate)
    spoken = " ".join(t for t, _ in line["phrases"])
    entry = {k: v for k, v in line.items() if k != "phrases"}
    report["lines"].append({**entry, "spoken": spoken, "file": name, "seconds": seconds})
    joined += [samples, np.zeros(int(rate * 0.45), dtype=np.float32)]
    total += seconds
    print(f"{line['key']:>4}  {seconds:5.2f} s  x{speed:.2f}  {spoken[:80]}")
report["speechSeconds"] = round(total, 2)
(out / "durations.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
sf.write(str(out / "preview-all-lines.wav"), np.concatenate(joined), rate)
print(f"speech total {total:.1f} s -> {out}")

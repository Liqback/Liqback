# Audio sources of the narrated videos

- `say2.py` read `launch-lines-v4.json` (launch cut) and `demo-lines-v3.json` (demo) with Kokoro, voice af_heart, generated locally. Each line is built from its phrases, with the pause after each phrase and the line's own pace. The output is one WAV per line plus `durations.json`, which `launch-cut.mjs` and `demo-cut.mjs` take as `--voice`. The caption in each line is what the screen shows; the phrases spell the name "Lickback" so it is pronounced right.
- `music_bed.py <seconds> <out.wav>` synthesises the background music at the cut's exact length: a pad, a plucked arpeggio, a sub pulse and a shaker, all generated in code with no samples or outside music.
- In the final mix the voice is lightly compressed, and the music is set 20 dB down and ducked under the voice. The mix is then brought to −16 LUFS, and the picture is copied unchanged. See "Music" in `../../README.md`.

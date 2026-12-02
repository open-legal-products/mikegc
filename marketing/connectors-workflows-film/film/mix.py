"""Build the film's soundtrack: the segments of Clair de lune in cues.json.

Each segment is cut from the recording with its gain, joined with a short
equal-power crossfade just before the next segment's first attack, then the
whole is evened out with slow gain riding (half the deviation from its
median level, so the quiet opening and the forte climax sit closer together
without pumping). Under the end card the music fades out (cues.json,
music.fade), gently at first and reaching silence at the film's end.

    python3 mix.py <audio-dir> <out.wav>
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 48000
ROOT = Path(__file__).resolve().parent
cues = json.loads((ROOT / "cues.json").read_text())
audio = Path(sys.argv[1])
out = Path(sys.argv[2])

full, sr = sf.read(audio / "music" / "clair_de_lune.wav", always_2d=True, dtype="float64")
assert sr == SR, sr
segs = cues["music"]["segments"]
n_end = int(round(cues["end"] * SR))
xf = int(0.03 * SR)                 # 30 ms crossfade, ending at each splice
music = np.zeros((n_end + xf, 2))
for i, s in enumerate(segs):
    a, b = int(round(s["file_start"] * SR)), int(round(s["file_end"] * SR))
    f0 = int(round(s["film_start"] * SR))
    seg = full[a - (xf if i else 0): b].copy() * 10 ** (s["gain_db"] / 20)
    if i:   # fade in over the 30 ms before the segment's start
        seg[:xf] *= np.sin(np.linspace(0, np.pi / 2, xf))[:, None]
    if i < len(segs) - 1:   # fade out over the 30 ms before the next segment starts
        nxt = int(round(segs[i + 1]["film_start"] * SR))
        keep = nxt - (f0 - (xf if i else 0))
        seg = seg[:keep]
        seg[-xf:] *= np.cos(np.linspace(0, np.pi / 2, xf))[:, None]
    start = f0 - (xf if i else 0)
    music[start: start + len(seg)] += seg[: len(music) - start]
music = music[:n_end]

# Slow gain riding: level in 0.4 s windows, smoothed over 3 s, pulled halfway to the median.
mono = music.mean(axis=1)
w = int(0.4 * SR)
pw = np.convolve(mono ** 2, np.ones(w) / w, mode="same")
lev = 10 * np.log10(pw + 1e-12)
active = lev > lev.max() - 45
ref = np.median(lev[active])
k = int(3.0 * SR)
smooth = np.convolve(np.where(active, lev, ref), np.ones(k) / k, mode="same")
gain_db = np.clip(-0.5 * (smooth - ref), -6, 9)
gain_db = np.convolve(gain_db, np.ones(int(1.0 * SR)) / int(1.0 * SR), mode="same")
music *= 10 ** (gain_db / 20)[:, None]

# The fade-out under the end card: a raised-cosine curve from full level to silence.
f0, f1 = (int(round(cues["music"]["fade"][k] * SR)) for k in ("start", "end"))
curve = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, f1 - f0))
music[f0:f1] *= curve[:, None]
music[f1:] = 0
music *= 10 ** (-1.0 / 20) / (np.max(np.abs(music)) + 1e-9)
sf.write(out, music, SR, subtype="PCM_24")
print("wrote", out, f"{n_end / SR:.3f}s")

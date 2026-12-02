"""Every score event (each distinct note onset) located in the recording.

    python3 -I events.py <clair_de_lune.wav> <align.json> <out.json>

The DTW bar map places each score onset roughly; the nearest detected attack
within 0.3 s (refined to the steepest rise of high-band energy) gives its
time. Each event records its level jump, so loud attacks can be preferred.
"""
import json
import sys

import librosa
import numpy as np
import scipy.signal as sps
import soundfile as sf

wav, alignf, out = sys.argv[1:4]
y, sr = sf.read(wav, dtype="float64", always_2d=True)
x = y.mean(axis=1)
al = json.load(open(alignf))

hop = 128
xf = x.astype(np.float32)
oenv = librosa.onset.onset_strength(y=xf, sr=sr, hop_length=hop, n_mels=128)
det = librosa.onset.onset_detect(onset_envelope=oenv, sr=sr, hop_length=hop, units="time", delta=0.02, wait=3)
rms = librosa.feature.rms(y=xf, frame_length=1024, hop_length=hop)[0]
db = 20 * np.log10(rms + 1e-9)
sos = sps.butter(4, 1500, btype="highpass", fs=sr, output="sos")
hf = sps.sosfiltfilt(sos, x)


def refine(tc, before=0.06, after=0.04):
    """The steepest rise of high-band level near a detected onset (1 ms grid)."""
    a = max(0, int((tc - before - 0.01) * sr)); b = min(len(hf), int((tc + after + 0.01) * sr))
    seg = hf[a:b]
    w, h = int(0.003 * sr), int(0.0005 * sr)
    c = np.concatenate([[0.0], np.cumsum(seg * seg)])
    st = np.arange(0, len(seg) - w, h)
    e = 10 * np.log10((c[st + w] - c[st]) / w + 1e-20)
    t = (st + w / 2) / sr + a / sr
    e = np.convolve(e, np.ones(5) / 5, mode="same")
    s = np.gradient(e, t)
    m = (t >= tc - before) & (t <= tc + after)
    return float(t[int(np.argmax(np.where(m, s, -np.inf)))])


def jump(t):
    f = int(t * sr / hop)
    return float(db[f + 1: f + 12].max() - db[max(0, f - 16): max(1, f - 2)].mean())


groups = {}
for n in al["notes"]:
    groups.setdefault(n["tick"], {"bar": n["bar"], "eighth": round(n["eighth"], 2), "dtw": n["t"], "pitches": []})["pitches"].append(n["pitch"])
events = []
for tick in sorted(groups):
    g = groups[tick]
    near = det[np.abs(det - g["dtw"]) <= 0.3]
    if len(near):
        tc = float(near[np.argmin(np.abs(near - g["dtw"]))])
        t = refine(tc)
        events.append({**g, "t": round(t, 3), "matched": True, "jump_db": round(jump(t), 1), "low": min(g["pitches"])})
    else:
        events.append({**g, "t": round(g["dtw"], 3), "matched": False, "jump_db": None, "low": min(g["pitches"])})
# Keep time order (DTW can locally reorder near-identical groups).
for a, b in zip(events, events[1:]):
    if b["t"] <= a["t"]:
        b["matched"] = False
json.dump({"events": events, "detected": [round(float(d), 3) for d in det]}, open(out, "w"), indent=0)
print("events", len(events), "matched", sum(e["matched"] for e in events))

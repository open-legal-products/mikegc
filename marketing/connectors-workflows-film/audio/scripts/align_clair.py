"""Align the Mutopia score of Clair de lune (9/8, 72 bars) to a recording with chroma DTW.

    python3 -I align_clair.py <clair_de_lune.wav> <score.mid> <out.json>

Writes the bar map (bar -> downbeat time in file seconds), every score note's
onset mapped to time, and the DTW path.
"""
import json
import sys

import librosa
import mido
import numpy as np
import soundfile as sf

wav, mid, out = sys.argv[1:4]
y, sr = sf.read(wav, dtype="float64", always_2d=True)
x = y.mean(axis=1).astype(np.float32)

m = mido.MidiFile(mid)
tpb = m.ticks_per_beat
BAR = 9 * tpb // 2          # 9/8: nine eighths
notes = []
for tr in m.tracks:
    t, on = 0, {}
    for msg in tr:
        t += msg.time
        if msg.type == "note_on" and msg.velocity > 0:
            on.setdefault(msg.note, []).append(t)
        elif msg.type in ("note_off", "note_on") and msg.note in on and on[msg.note]:
            notes.append((on[msg.note].pop(0), t, msg.note))
notes.sort()
last_tick = max(n[1] for n in notes)
RES = tpb // 8               # 32nd-note frames
nfr = last_tick // RES + 1
S = np.zeros((12, nfr))
for s, e, p in notes:
    f0 = s // RES
    for f in range(f0, min(nfr, f0 + (max(e - s, tpb) + 3 * tpb) // RES)):
        S[p % 12, f] += np.exp(-(f - f0) * RES / (2.0 * tpb))   # pedalled, slow decay
S = librosa.util.normalize(S + 1e-6, axis=0)

HOP = 2400                   # 50 ms at 48 kHz
C = librosa.feature.chroma_cqt(y=x, sr=sr, hop_length=HOP, bins_per_octave=36)
C = librosa.util.normalize(C + 1e-6, axis=0)
# Trim leading/trailing near-silence so the path starts and ends on the music.
rms = librosa.feature.rms(y=x, frame_length=4096, hop_length=HOP)[0]
db = 20 * np.log10(rms + 1e-9)
loud = np.where(db > db.max() - 50)[0]
a0, a1 = int(loud[0]), int(loud[-1]) + 1
D, wp = librosa.sequence.dtw(X=S, Y=C[:, a0:a1], metric="cosine")
wp = wp[::-1].astype(float)
wp[:, 1] += a0
ft = lambda j: float(librosa.frames_to_time(j, sr=sr, hop_length=HOP))


def tick_to_time(tick):
    f = tick / RES
    js = wp[np.abs(wp[:, 0] - round(f)) < 0.5, 1]
    if len(js):
        return ft(np.median(js))
    i = np.searchsorted(wp[:, 0], f)
    lo, hi = wp[max(0, i - 1)], wp[min(len(wp) - 1, i)]
    return ft(np.interp(f, [lo[0], hi[0]], [lo[1], hi[1]]))


bars = {b: round(tick_to_time((b - 1) * BAR), 3) for b in range(1, last_tick // BAR + 2)}
note_times = [{"tick": s, "bar": s // BAR + 1, "eighth": (s % BAR) / (tpb / 2) + 1, "pitch": p, "t": round(tick_to_time(s), 3)} for s, e, p in notes]
json.dump({"tpb": tpb, "bar_ticks": BAR, "bars": bars, "notes": note_times, "audio_start_s": ft(a0), "audio_end_s": ft(a1)}, open(out, "w"), indent=0)
print("audio music span", round(ft(a0), 2), "-", round(ft(a1), 2))
for b in sorted(bars):
    print(f"{b}:{bars[b]}", end="  ")
print()

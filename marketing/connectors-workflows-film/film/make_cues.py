"""Write cues.json: the music edit and the film's beat schedule, snapped to the music.

The music is Debussy's Clair de lune, performed by Laurens Goedhart (CC BY 3.0),
edited to the film's length in two segments:

  A  bars 1-4, the opening, under the title and the first connector logos;
  B  bar 15 ("Tempo rubato") onwards, under the product, with the forte climax
     of bars 20-25 at the workflows chapter and bar 29's downbeat on the
     invitation to contribute. The end card arrives on bar 29's seventh eighth,
     and the music plays on under it and fades out.

The splice keeps the harmony: bar 5 and bar 15 both open on E-flat minor. Every cut, entrance and click lands on
a note of the score as played: audio/music/events.json locates each score
onset in the recording (scripts/align_clair.py, then scripts/events.py), and
hit() snaps each planned moment to the nearest one, failing if none is within
0.12 seconds.

    python3 make_cues.py <audio-dir>     # this film's audio/ (music/events.json)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
audio = Path(sys.argv[1])
ev = json.loads((audio / "music" / "events.json").read_text())["events"]


def attack(bar, eighth):
    e = next(e for e in ev if e["bar"] == bar and abs(e["eighth"] - eighth) < 0.01 and e["matched"])
    return e["t"]


PRE = 0.02          # each segment starts this long before its first attack
LEAD_IN = 0.40      # silence before the first note, while the white fades
first = attack(1, 2)                       # bar 1's first notes (the bar opens on a rest)
a_in, a_out = first - LEAD_IN, attack(5, 1) - PRE
END_CARD = 5.5      # seconds of end card, over which the music fades out
b_in = attack(15, 1) - PRE
b_film = a_out - a_in
endcard = attack(29, 7) - b_in + b_film    # bar 29's seventh eighth, a D-flat major chord
end = round(endcard + END_CARD, 3)
b_out = b_in + (end - b_film)
segments = [
    {"name": "A", "file_start": round(a_in, 3), "file_end": round(a_out, 3), "film_start": 0.0, "gain_db": 7.0},
    {"name": "B", "file_start": round(b_in, 3), "file_end": round(b_out, 3), "film_start": round(b_film, 3), "gain_db": 0.0},
]
# The fade: from the end card's arrival to silence at the film's end.
fade = {"start": round(endcard, 3), "end": end}


def to_film(t):
    for s in segments:
        if s["file_start"] <= t < s["file_end"]:
            return t - s["file_start"] + s["film_start"]
    return None


EVENTS = sorted(round(f, 3) for f in (to_film(e["t"]) for e in ev if e["matched"]) if f is not None)


def hit(t, tol=0.12):
    best = min(EVENTS, key=lambda e: abs(e - t))
    assert abs(best - t) <= tol, f"no note within {tol}s of {t} (nearest {best})"
    return round(best, 3)


hits = {
    # Beat 3: the nine logos land on the melody of bars 3 and 4, the last three on
    # bar 15's first notes; they gather on bar 15's sixth eighth.
    "logos": [hit(t) for t in (10.19, 11.25, 11.91, 12.31, 12.70, 13.14, 15.68, 16.00, 16.61)],
    "gather": hit(17.12),
    # Beat 4: Settings from bar 16's downbeat; Linear added across bar 17's long note;
    # Gmail's dialog on bar 18's downbeat.
    "settings": hit(18.35), "savedFor": hit(19.22), "discover": hit(21.41), "addClick": hit(22.08),
    "added": hit(24.09), "gmailClick": hit(24.80), "gmail": hit(25.64), "approvalRow": hit(26.55), "writeTools": hit(27.79),
    # Beat 5: the Assistant through the crescendo of bars 19 to 21.
    "chat": hit(28.70), "prompt": hit(29.30), "steps": hit(30.79), "approval": hit(32.13),
    "approve": hit(33.96), "sent": hit(34.76), "mail": hit(36.16), "mailMsg": hit(36.59),
    # Beat 6: "Workflows" at the forte of bar 22; the library through bars 23 and 24.
    "chapter": hit(37.49), "chapterWord": hit(38.42), "list": hit(39.87), "gcRows": hit(41.08),
    "detail": hit(43.12), "detailZoom": hit(44.35),
    # Beat 7: the quick action from bar 25's accent, the climax's last chord; the result
    # arrives with bar 27's arpeggios ("Un poco mosso").
    # The quick actions' glow (not a cut) comes while bar 25's chord rings.
    "home": hit(45.50), "quick": 46.2, "qaClick": hit(48.50), "composer": hit(49.71), "send": hit(52.05),
    "result": hit(54.75), "table": hit(55.55), "doc": hit(57.52), "docGlow": hit(58.89),
    # Beat 8: the catalog in the open; then the invitation to contribute on bar 29's
    # downbeat, lit on its third eighth; the end card follows on its seventh eighth.
    "repo": hit(59.55), "repoRows": hit(60.16), "repoGlow": hit(61.38),
    "contrib": hit(62.78), "contribGlow": hit(63.63),
}

cues = {
    "music": {
        "title": "Claude Debussy, Suite bergamasque, III. Clair de lune",
        "performer": "Laurens Goedhart (2011)",
        "licence": "CC BY 3.0, https://creativecommons.org/licenses/by/3.0/",
        "source": "https://commons.wikimedia.org/wiki/File:Clair_de_lune_(Claude_Debussy)_Suite_bergamasque.ogg",
        "segments": segments,
        "fade": fade,
    },
    # Beat 1: "Feature demo" with the first notes, the wordmark on bar 2's downbeat, the
    # subtitle on its third eighth; the lift just before bar 3.
    "eyebrowIn": hit(0.40), "mikeIn": hit(4.28), "subIn": hit(5.17), "b2": 7.85,
    # Beat 2: "In this demo" on bar 3's downbeat, then "Connectors" and "& Workflows" on its
    # third and fourth eighths.
    "featureIn": hit(8.27), "word1": hit(9.16), "word2": hit(9.59), "b2out": 9.95,
    "hits": hits,
    "endcard": round(endcard, 3),
    "end": end,
}
(ROOT / "cues.json").write_text(json.dumps(cues, indent=2) + "\n")
print(json.dumps({k: v for k, v in cues.items() if k != "hits"}, indent=1))

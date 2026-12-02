# MikeGC connectors and workflows film

The source for a 71-second feature demo of MikeGC's connectors and its
workflows library, in the style of the [Intake launch film](../intake-launch-film/README.md).
Everything on screen is rendered from code: the product shots are the real
frontend captured with demo data, and the titles, logos, mailbox and
repository card are an HTML composition rendered frame by frame. Nothing here
ships with the app.

The film has no voiceover: on-screen text carries it, set to Debussy's
*Clair de lune*. The rendered film is build output and is not committed.
Rebuild it with the steps below.

## What's in the film

| Beat | Time | On screen |
| --- | --- | --- |
| 1. Title | 0:00 | *Feature demo* with the first notes; the MikeGC wordmark lands on bar 2's downbeat; *For in-house legal teams* |
| 2. The two features | 0:08.3 | *In this demo* / **Connectors & Workflows**, one word on each of two notes of bar 3 |
| 3. Connectors | 0:10.2 | Google Drive, Gmail, Google Calendar, CourtListener, Slack, Notion, Linear, Airtable and Lawve land on successive melody notes, then gather into a *Connectors · Installed* card |
| 4. Settings | 0:18.4 | Settings > Connectors: Installed, saved for the Alia workspace; Linear added from Discover; Gmail's Manage dialog, with **Ask for permission for write actions** on and the tools marked **Write** |
| 5. In the Assistant | 0:28.7 | Priya asks for the Harbor & Pine MSA's liability cap under California law and an email to Tom. The Assistant searches and reads Drive, searches case law and checks its citations on CourtListener, then asks to approve **Send email**; approved, the email is sent from Priya's Gmail and arrives in Tom's inbox |
| 6. The library | 0:37.5 | *The MikeGC workflows library* / **Workflows**; the Workflows page with its eight workflows, the three MikeGC contract workflows highlighted; Contract Markup's instructions |
| 7. A quick action | 0:45.5 | **Contract Markup** from the Assistant's Quick actions, with the MSA attached in the composer; the change table, and the copy redlined at section 11 |
| 8. In the open | 0:59.6 | The `open-legal-products/mikegc-workflows` repository: the eight workflow folders, their authors and licences; then *Contributions welcome*, pointing to its CONTRIBUTING.md |
| 9. End card | 1:05.98 | The MikeGC wordmark, with *Sponsored by* and General Legal's logo beneath it, on the piece's final chord |

## Timed to the music

The music is Laurens Goedhart's recording of *Clair de lune*, edited to the
film in three segments (`film/cues.json`, under `music`):

| Segment | In the film | In the piece |
| --- | --- | --- |
| A | 0:00–0:15.66 | Bars 1–4, the opening, under the title and the first six logos |
| B | 0:15.66–1:05.98 | Bar 15 ("Tempo rubato") to bar 29's seventh eighth, under the product; the forte climax of bars 20–25 arrives with the *Workflows* chapter |
| C | 1:05.98–1:11.33 | The final chord (bar 72), under the end card |

Both splices keep the harmony: bars 5 and 15 both open on E-flat minor, and
bar 29's seventh eighth and bar 72 are both a D-flat major chord. Each splice is a 30 ms equal-power
crossfade just before the new segment's first attack. `film/mix.py` lifts the
quiet opening and the final chord, evens out the rest with slow gain riding
(half of each section's distance from the median level), and the build
normalises the result to -16 LUFS, -1.5 dBTP.

Every cut, entrance and click lands on a note. `audio/scripts/align_clair.py`
aligns the Mutopia score to the recording (chroma DTW, 9/8 bars), and
`audio/scripts/events.py` finds each score onset's attack in the recording
(`audio/music/events.json`). `film/make_cues.py` snaps each planned moment to
the nearest one and fails if none is within 0.12 seconds. For example:

| Moment | Time | In the music |
| --- | --- | --- |
| The MikeGC wordmark | 0:04.28 | Bar 2's downbeat |
| *Connectors*, then *& Workflows* | 0:09.16, 0:09.59 | Bar 3's third and fourth eighths |
| The nine logos | 0:10.19–0:16.61 | The melody of bars 3 and 4, then bar 15's first notes |
| Settings | 0:18.35 | Bar 16's downbeat |
| The Assistant | 0:28.70 | Bar 19's downbeat |
| *Workflows* | 0:38.42 | Bar 22, at the climax |
| The quick action | 0:45.50 | Bar 25's accent, the climax's last chord |
| The redline | 0:54.75 | Bar 27's downbeat, "Un poco mosso" |
| *Contributions welcome* | 1:02.78 | Bar 29's downbeat |
| The end card | 1:05.98 | Bar 29's seventh eighth, cut to the final chord |

As in the Intake film, a cut is centred on its hit (a crossfade starts 0.1 s
before it, a push 0.05 s before), and the cursor arrives 0.13 s early so the
click lands on the note.

## Choices worth knowing

- **What is shown is what the app does.** Every product shot is the current
  frontend. The two Assistant conversations are loaded from history, so the
  film shows real rendering of a scripted answer, not a live model run. The
  answer's legal content was written for the demo: it cites only California
  Civil Code section 1668, and the case law search shows its count, not case
  names.
- **Adding Linear** cuts from the **Add** click to Linear under Installed,
  leaving out the sign-in window the real flow opens.
- **The workflows** are the eight in `open-legal-products/mikegc-workflows`,
  read from a checkout of it. All eight are defaults that MikeGC installs for
  every member, so its Add-ons catalog is empty and the film shows the **All**
  tab. Contract Markup's instructions open in the editor's raw Markdown view,
  as they do in the app today, because the catalog's hard-wrapped Markdown
  does not round-trip through the rich editor.
- **The document view** opens from the second tracked change, at section 11,
  where both liability changes are. The first change's new text, "twelve (12)
  months", also appears earlier in the MSA, in section 3.2, and opening from it
  goes there.
- **Tom's inbox and the repository** are neutral stand-ins, not Gmail's or
  GitHub's own interface. The email is the one the approval card shows. The
  invitation to contribute quotes the catalog's own CONTRIBUTING.md
  ("Contributions to MikeGC Legal Workflows are welcome").

## Rebuilding

Requires Node 22, Python 3 with `numpy` and `soundfile`, ffmpeg, and
Playwright's Chromium. Re-running the music analysis also needs `librosa`,
`scipy` and `mido`.

1. **The workflows.** Clone the catalog the shots read:
   `git clone https://github.com/open-legal-products/mikegc-workflows capture/mikegc-workflows`,
   or point `MIKEGC_WORKFLOWS` at an existing checkout.
2. **The contract.** `python3 capture/make_docx.py capture/docx/Harbor_Pine_MSA.docx msa-original`
   and `python3 capture/make_docx.py capture/docx/Harbor_Pine_MSA_markup.docx msa`
   write Harbor & Pine's draft and the redlined copy, with the Intake film's
   generator.
3. **Product shots.** Start the frontend (`npm run dev --prefix frontend -- -p 3100`;
   no backend is needed), then run `node capture/capture.cjs`. It signs in a
   fictional member, answers every `/api` call from `capture/mock.cjs`, and
   writes `capture/shots/*.png` (1600 × 1000 at 2×) with `shots.json`.
4. **Assets.** `film/fetch-assets.sh` copies the fonts, the MikeGC mark and the
   connector logos from this repository, downloads Google's vector logos from
   Wikimedia Commons, takes General Legal's logo and the avatars from the
   Intake film, and copies the shots.
5. **Music.** `audio/fetch-music.sh` downloads the recording (Commons' 199 kbps
   MP3 rendition of the Ogg, which the analysis was measured on, checked by
   SHA-1), converts it to `audio/music/clair_de_lune.wav`, and fetches the
   Mutopia score for re-running the alignment.
6. **Build.** `film/build.sh audio <out>` writes the cues,
   builds the soundtrack (two-pass loudness to -16 LUFS, -1.5 dBTP), renders
   the film and writes `MikeGC_Connectors_Workflows_16x9.mp4`.
   `node film/render.cjs stills 16x9 3,24,45` renders single frames for review.

## Demo data

The workspace is the Intake film's Alia, Inc., a fictional AI startup, with
Priya Shah signed in and everyone at `firstname@alia.ai`. The counterparty,
Harbor & Pine Data Services, and its people are fictional too.

The contract is a full-length draft written for the demo, in
`capture/contracts.py`: Harbor & Pine's nine-page Master Services Agreement
for renewing its data-labelling work, with three schedules, under California
law. Contract Markup's copy carries four tracked changes in Priya's name (the
app signs an Assistant edit with the person who asked for it): a cap of 12
months' fees instead of three, confidentiality, data protection and the IP
indemnity outside the cap, 30 days' notice of non-renewal instead of 90, and
renewal price rises capped at 5%. The figures agree throughout: $18,000 a
month, so three months' fees are $54,000 and the three-year term $648,000.

Priya's photo is the Intake film's AI-generated face from the SFHQ dataset
(CC0); no real person appears.

## Credits

- **Music:** "Clair de lune" from Claude Debussy's *Suite bergamasque*, performed
  by Laurens Goedhart (2011), licensed under
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), via
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Clair_de_lune_(Claude_Debussy)_Suite_bergamasque.ogg).
  Edited for the film: shortened to three segments, with level adjustments.
  The licence requires this credit wherever the film is published (a video
  description is enough). The score used for the alignment is Mutopia's
  public-domain edition.
- **Fonts:** Inter and EB Garamond, SIL Open Font License (`frontend/src/app/fonts/`).
- **Workflows:** the instructions and metadata shown are from
  `open-legal-products/mikegc-workflows`: MikeGC's three contract workflows
  under Apache-2.0, and the others, from Open Legal Products' `mike-workflows`,
  under MIT (Proofread by Anna Guo).
- **Logos:** Google Drive, Gmail and Google Calendar (Google's vector logos
  from Wikimedia Commons), CourtListener (Free Law Project), Slack, Notion,
  Linear, Airtable and Lawve (as the connectors page draws them) are their
  owners' trademarks, shown unmodified as services MikeGC connects to. The
  General Legal logo is used with the sponsor's approval (pending).

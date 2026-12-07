# Style guide: the Hindi manhwa recap

Taken from a breakdown of a successful channel's video of this exact manhwa: "A Nobody Soldier Awakened a Space Marine System That Changed Everything! Hindi Recap", 50:16, 1080p30. Every number below was measured from that file.

## 1. Video structure

| Part | Reference | What to do |
|---|---|---|
| Hook | 0:00–0:36. A fast montage of the best panels (a cut every ~3.5 s) with a spoken summary of the premise. It ends on a cliffhanger: "…उसे बिल्कुल अंदाज़ा नहीं था कि…" | The trailer: `--trailer 30`, plus a hook paragraph spoken over it (see 3) |
| Story start | 0:40 "कहानी शुरू होती है जब…". It restarts from panel 1. | First line of the main script |
| Body | Calm, continuous narration. About one sentence every 3–4 s, with no dead air. | One line per kept panel |
| Length | 50 min for several chapters, so about 8–12 min per chapter | Don't pad. Cut boring panels. |
| End | Cliffhanger plus a short call to action | Last line: question + "comment karo / subscribe" |

## 2. Picture and editing

- **Layout: "Recap style"** (`--style recap`). The panel fills the full frame height, centred, with no border or shadow. The sides show the same panel zoomed about 2.4× and darkened. No black bars.
- **Punch-ins:** a panel stays on screen while its sentences are read, often 6–12 s. Every ~3 s the framing jump-cuts to a new zoom (1.0 → 1.14 → 1.06 → 1.2), with a slow push-in between jumps. This keeps a long panel alive.
- **Shot length:** median 5.9 s, middle 80% between 3.0 and 11.8 s. There were 446 picture changes in 50 min.
- **Transitions:** mostly hard cuts. The hook has quick cuts.
- **Text on screen:** no subtitles (`--subs off`, the default), like the reference. Use `--subs on` only if the user asks for them.
- **Text-only panels** (narration boxes, sound effects, credits, "Read at …" banners) are dropped. Their words go into the narration.

## 3. Narration (the most important part)

- **Voice:** one male storyteller. It is calm and confident, not shouting, with an even pace of about 150 words a minute.
- **Person and tense:** third person, mostly the present narrative tense ("वह पूछता है कि…", "सोजुन तुरंत जवाब देता है कि…"), with past tense for background.
- **Dialogue becomes reported speech.** Write "उसका दोस्त उससे पूछता है कि क्या उसका दिमाग खराब हो गया है", not a quoted line in a character's voice. Keep a direct quote only for the one punchline of a scene.
- **Explain, don't only describe.** Give the reason and the stakes: "आम लोगों के लिए इतनी बड़ी रकम कमाने का यही एकमात्र रास्ता था". Name the world's terms (मॉग, स्टिमपैक, स्टेटस विंडो) and say what they are the first time.
- **Connectors carry the flow:** तभी, अचानक, लेकिन, इसी वजह से, इसका मतलब था कि, हालांकि, वहीं दूसरी तरफ, और फिर.
- **Language:** simple spoken Hindi in Devanagari, with common English words written in Devanagari (मिलिट्री, ट्रीटमेंट, सिस्टम, मिशन). Avoid bookish Sanskritised words.
- **Hook formula (first 30 s):** "कल्पना कीजिए कि…" (the world) → the problem ("लेकिन इन सब के बीच एक बड़ी समस्या थी") → the hero's choice → the cliffhanger ("उसे बिल्कुल अंदाज़ा नहीं था कि…").
- **Comedy:** short and dry, only where the panel is funny (the pants scene). Never add "हाहाहा" as narration; TTS reads it badly.
- **Numbers:** write them as words ("तीन सौ तैंतीस"), but avoid long number phrases where you can ("साल 2126" → "आज से सौ साल बाद, बाईस सौ छब्बीस में"). Long numbers are where every TTS engine stumbles.
- **Profanity:** soften it (कमीने, कमबख्त) to stay advertiser-friendly.

## 4. Sound

- **Music:** a constant background bed under the whole video. The pauses measure about −24 dB against speech at about −20 dB, so the music sits only about 4–6 dB under the voice. Overall loudness is about −20 LUFS (we normalise to −14 LUFS for YouTube in `finish.sh`).
- **This channel uses no background music** (`--music none`, the default). If the user asks for music, `--music auto` matches it to the mood per panel: tense or epic in fights, soft in the sad backstory.
- No sound effects are needed. The narration and music carry it.

## 5. Thumbnail and packaging

- One huge number or contrast ("1 vs 333"), a blue "system" badge, and a two-line Hindi hook with one red word.
- The title has the official English title (for search), a Hindi hook and an emoji.
- The description has the hook paragraph, timestamps (chapters), a call to action, credit to the original creators, and hashtags last.

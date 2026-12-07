"""Step 2: write a script that sounds like a person talking, plus all the YouTube text.

Uses any OpenAI-compatible chat API (OpenRouter by default). Without a key it
falls back to a plain template so the pipeline still runs.
"""
import json
import os
import re
import time

import requests

LANG_RULES = {
    "english": "Write in casual spoken English.",
    "hinglish": ("Write in Hinglish (Hindi + English mixed, the way young Indians talk), "
                 "in Latin letters only. Example: 'Bhai, honestly ye manhwa mujhe pehle boring laga, "
                 "but chapter 5 ke baad? Next level.'"),
    "hindi": ("Write the narration (segments, short_script, comment, description_intro) in everyday spoken Hindi, "
              "in Devanagari script, the way a Hindi YouTuber talks to friends: 'yaar', 'bhai', 'sach bataun?', "
              "and common English words people actually use (story, character, art, level, twist) written in Devanagari "
              "(स्टोरी, कैरेक्टर, आर्ट). No heavy shuddh Hindi words. Write the manga and character names in Devanagari "
              "the way they are pronounced, so the Hindi voice says them right (Solo Leveling -> सोलो लेवलिंग). "
              "Write numbers as words (आठ पॉइंट नौ). Use । or . to end sentences and commas for small pauses. "
              "For search, video_title and short_title mix Hindi and English: the manga's English name in English "
              "letters plus a Hindi hook, e.g. 'Solo Leveling Review: ये मैनहवा क्यों पढ़ना चाहिए?'. "
              "tags: half in English, half in Hindi/Hinglish (e.g. 'manhwa review in hindi', 'manhwa hindi explanation'). "
              "heading and thumbnail_text in short Hindi."),
}

STYLE = """How the narration must sound (it is read aloud by a voice, so write for the ear):
- Like a real fan talking to a friend, not an article. Use "I", "you", contractions, small reactions
  ("okay, this part got me", "honestly?", "wait for it").
- Mix short punchy sentences with longer ones. Ask the viewer questions now and then.
- Share real opinions: what works, and one honest weakness. No hype words with nothing behind them.
- Never use: delve, tapestry, testament, embark, realm, journey (as a metaphor), captivating, masterpiece,
  "in conclusion", "firstly/secondly", "let's dive in", em dashes, emojis, hashtags, markdown, stage directions.
- No spoilers past the setup. Only use facts given below; never invent plot points, names or numbers.
- Say numbers the way people say them ("eight point nine out of ten").
"""

SCHEMA = """Reply with ONLY one JSON object, no other text:
{
  "video_title": "max 70 characters, curiosity-driven but honest, includes the manga name",
  "segments": [
    {"heading": "2-4 word chapter name", "visual": "one of the visual ids", "text": "the narration for this part"}
  ],
  "description_intro": "2-3 short paragraphs for the YouTube description, written like a person, first line hooks",
  "tags": ["15-25 search phrases people type, lowercase"],
  "hashtags": ["3 hashtags without #"],
  "thumbnail_text": "2-4 punchy words for the thumbnail",
  "comment": "a question to post as the first comment, to start a conversation",
  "short_title": "max 60 characters, for the YouTube Short",
  "short_script": "110-130 words for a 45-second Short: a hook in the first sentence, why to read it, a call to watch the full video"
}"""


def build_prompt(cfg, mangas, visuals):
    words = int(cfg["target_minutes"] * 150)
    if len(mangas) == 1:
        m = mangas[0]
        task = (f"Write a {cfg['target_minutes']}-minute YouTube review/recommendation of the {m['kind']} "
                f"'{m['title']}' for the channel '{cfg['channel_name']}'. About {words} words in total, "
                "in 6 to 9 segments. Segment 1 is a hook (first 15 seconds decide if people stay: open with a "
                "bold claim or a question, not 'hello guys'). Then the premise, the main characters, what makes it "
                "special (art and colour, story, pacing), one honest weakness, who should read it, and an outro "
                "that asks for a comment on one specific question and to subscribe, said naturally.")
    else:
        task = (f"Write a {cfg['target_minutes']}-minute YouTube countdown: 'Top {len(mangas)} full-colour manga/manhwa "
                f"rated above 8/10' for the channel '{cfg['channel_name']}'. About {words} words. Segment 1 is a hook, "
                f"then one segment per title counting down from #{len(mangas)} to #1 (in the order given), then an "
                "outro asking which one they would put at number 1 and to subscribe.")
    facts = []
    for i, m in enumerate(mangas):
        f = {k: m[k] for k in ("title", "title_romaji", "kind", "status", "chapters", "year", "score",
                               "mal_score", "genres", "themes", "synopsis", "creators", "recommendations")
             if m.get(k) not in (None, "", [])}
        f["characters"] = [{k: c[k] for k in ("name", "role", "about") if c.get(k)} for c in m["characters"]]
        f["visual_ids"] = [v for v in visuals if v.startswith(f"{i}:")]
        facts.append(f)
    return "\n\n".join([
        task,
        LANG_RULES.get(cfg["language"], LANG_RULES["english"]),
        STYLE,
        "Visual ids show the cover, banner or a character portrait on screen during that segment. "
        "Pick the one that matches what you are talking about, and vary them.",
        "FACTS (the only source of truth):\n" + json.dumps(facts, ensure_ascii=False, indent=1),
        SCHEMA,
    ])


def _extract_json(text):
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.M)
    start, end = text.find("{"), text.rfind("}")
    return json.loads(text[start:end + 1])


def call_llm(cfg, prompt, log=print):
    key = os.environ.get("LLM_API_KEY") or os.environ.get("OPENROUTER_API_KEY")
    if not key and "openrouter.ai" not in cfg["llm_base_url"]:
        return None
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {key or 'proxy'}",
               "X-Title": "manga-review-agent"}
    body = {"model": cfg["llm_model"], "temperature": 0.9, "max_tokens": 8000,
            "messages": [{"role": "user", "content": prompt}]}
    last = None
    for attempt in range(3):
        try:
            r = requests.post(cfg["llm_base_url"].rstrip("/") + "/chat/completions",
                              headers=headers, json=body, timeout=240)
            if r.status_code in (401, 403) and not key:
                return None
            r.raise_for_status()
            return _extract_json(r.json()["choices"][0]["message"]["content"])
        except (requests.RequestException, ValueError, KeyError) as e:
            last = e
            log(f"  script AI attempt {attempt + 1} failed: {e}")
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"script AI failed: {last}")


BANNED = {"delve": "dig", "tapestry": "mix", "testament": "proof", "embark": "start",
          "captivating": "gripping", "realm": "world"}


def humanize(text):
    text = text.replace("—", ", ").replace("–", ", ").replace("*", "").replace("#", "")
    for bad, good in BANNED.items():
        text = re.sub(rf"\b{bad}\b", good, text, flags=re.I)
    return re.sub(r"\s+", " ", text).strip()


def template_script_hindi(mangas, visuals):
    m = mangas[0]
    g = ", ".join(m["genres"][:3])
    segs = [
        {"heading": "क्यों पढ़ें", "visual": "0:banner" if "0:banner" in visuals else "0:cover",
         "text": f"यार, अगर आपको ऐसा {m['kind']} चाहिए जो पढ़ने में भी ज़बरदस्त हो और दिखने में भी पूरा रंगीन, "
                 f"तो ये वीडियो आखिर तक देखना। {m['title']} की रेटिंग है {m['score']} आउट ऑफ़ टेन, और इसकी वजह है।"},
        {"heading": "कहानी", "visual": "0:cover", "text": "कहानी कुछ ऐसी है। " + m["synopsis"][:900]},
    ]
    for i, c in enumerate(m["characters"][:2]):
        segs.append({"heading": c["name"], "visual": f"0:char{i}",
                     "text": f"अब बात करते हैं {c['name']} की। " + (c["about"] or "इस कैरेक्टर पर नज़र रखना।")})
    segs.append({"heading": "पढ़ें या नहीं", "visual": "0:cover",
                 "text": f"ये {g} है, पूरा कलर में। अगर आपने पढ़ा है तो कमेंट में बताओ कैसा लगा, "
                         "और ऐसे ही रंगीन मैनहवा के लिए चैनल को सब्सक्राइब कर लो।"})
    return {
        "video_title": f"{m['title']} Review in Hindi: {m['score']}/10 वाला कलर {m['kind']}"[:95], "segments": segs,
        "description_intro": f"{m['title']} अभी के सबसे अच्छे रेटिंग वाले फुल कलर {m['kind']} में से एक है। पूरी बात वीडियो में।",
        "tags": [m["title"].lower(), f"{m['title'].lower()} hindi", f"{m['kind']} review in hindi",
                 f"{m['kind']} explained in hindi", "manhwa hindi", "full color manga", "webtoon hindi"]
                + [x.lower() for x in m["genres"]],
        "hashtags": ["manhwa", "mangahindi", "webtoon"],
        "thumbnail_text": f"{m['score']}/10 ज़रूर पढ़ो",
        "comment": f"क्या आपने {m['title']} पढ़ा है? कैसा लगा?",
        "short_title": f"{m['title']} 45 सेकंड में",
        "short_script": f"रुको! अगर आपको अच्छी कहानियाँ पसंद हैं तो {m['title']} आपके लिए है। "
                        f"ये फुल कलर {m['kind']} है, रेटिंग {m['score']} आउट ऑफ़ टेन। " + m["synopsis"][:400]
                        + " पूरा रिव्यू चैनल पर है।",
    }


def template_script(cfg, mangas, visuals):
    """No-AI fallback: plain but correct. Set LLM_API_KEY for the real thing."""
    if cfg["language"] == "hindi" and len(mangas) == 1:
        return template_script_hindi(mangas, visuals)
    segs = []
    if len(mangas) == 1:
        m = mangas[0]
        segs.append({"heading": "Why this one", "visual": "0:banner" if "0:banner" in visuals else "0:cover",
                     "text": f"If you want a {m['kind']} that looks as good as it reads, stay with me, because "
                             f"{m['title']} sits at {m['score']} out of ten and there's a reason for that."})
        segs.append({"heading": "The story", "visual": "0:cover", "text": m["synopsis"][:900]})
        for i, c in enumerate(m["characters"][:2]):
            segs.append({"heading": c["name"], "visual": f"0:char{i}",
                         "text": f"Now, {c['name']}. " + (c["about"] or "A character you'll want to watch closely.")})
        segs.append({"heading": "Should you read it", "visual": "0:cover",
                     "text": f"It's {', '.join(m['genres'][:3])}, fully in colour, and it's {m['status']}. "
                             "Tell me in the comments if you've read it, and subscribe for more full colour gems."})
        title = f"{m['title']}: The Full Color {m['kind'].title()} Rated {m['score']}/10"
    else:
        segs.append({"heading": "Intro", "visual": "0:cover",
                     "text": f"Here are {len(mangas)} full colour manga and manhwa, every one rated above eight out of ten."})
        for i, m in enumerate(mangas):
            segs.append({"heading": f"#{len(mangas) - i} {m['title']}"[:40], "visual": f"{i}:cover",
                         "text": f"Number {len(mangas) - i}: {m['title']}, {m['score']} out of ten. {m['synopsis'][:500]}"})
        segs.append({"heading": "Your pick", "visual": f"{len(mangas) - 1}:cover",
                     "text": "Which one would be your number one? Comment below and subscribe."})
        title = f"Top {len(mangas)} Full Color Manga Rated Above 8/10"
    m = mangas[-1]
    return {
        "video_title": title[:95], "segments": segs,
        "description_intro": f"{m['title']} is one of the best rated full colour {m['kind']} right now.",
        "tags": [x.lower() for x in [m["title"], f"{m['kind']} recommendation", "full color manga", "webtoon review"] + m["genres"]],
        "hashtags": ["manga", m["kind"], "webtoon"],
        "thumbnail_text": f"{m['score']}/10 MUST READ",
        "comment": f"Have you read {m['title']}? What did you think?",
        "short_title": f"{m['title']} in 45 seconds",
        "short_script": f"Stop scrolling if you love {m['genres'][0] if m['genres'] else 'great'} stories. "
                        f"{m['title']} is a full colour {m['kind']} rated {m['score']} out of ten. "
                        + m["synopsis"][:450] + " Full review on my channel.",
    }


def write(cfg, mangas, visuals, log=print):
    data = None
    try:
        data = call_llm(cfg, build_prompt(cfg, mangas, visuals), log)
    except RuntimeError as e:
        log(f"  {e}; using the template script")
    if not data:
        log("  no script AI key (LLM_API_KEY): using the plain template script")
        data = template_script(cfg, mangas, visuals)
    for s in data["segments"]:
        s["text"] = humanize(s["text"])
        if s.get("visual") not in visuals:
            s["visual"] = "0:cover"
    data["segments"] = [s for s in data["segments"] if s["text"]]
    data["short_script"] = humanize(data.get("short_script", ""))
    return data

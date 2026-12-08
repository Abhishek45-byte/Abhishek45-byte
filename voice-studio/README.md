# Voice Studio

Voice tools that run in the browser: https://abhishek45-byte.github.io/Abhishek45-byte/voice-studio/

| Tab | What it does |
|---|---|
| 📝 Script → Voice | Paste or upload a script. Each line, sentence or paragraph becomes a clip. Redo any clip on its own. Download the full voiceover as WAV and the subtitles as .srt. You can set a target length, such as 23:40. |
| 🧬 Clone my voice (free) | Record or upload 15–30 s of your voice. **Free, no key, no account:** the sample is kept in your browser and every line is spoken in your voice by Chatterbox Multilingual (Hindi + English) on a free Hugging Face Space. With an ElevenLabs or Cartesia plan it can clone there instead. You must tick a consent box. |
| 🎚 Record & clean | Record or upload audio, then clean it: reduce hiss and hum, even out the volume, cut silence, shorten long pauses, change the speed. Download as WAV, or use it as a clone sample. |
| अ Hinglish → Hindi | Turns Hindi written in English letters into देवनागरी, so voices read it with a Hindi accent. |
| 🛰 Kaggle server | Steps and a check for your own voice clone served from a Kaggle notebook. |

Voices:
- **My cloned voice — free.** No key. Uses the free Chatterbox Multilingual Space on Hugging Face (`js/freeclone.js`). Free GPU time is limited per day; a free Hugging Face token (optional) gives more. Long lines are split at 280 characters and joined.
- **Free voice in the browser.** No server and no key. Uses Piper: Hindi male, Hindi female or English male. The voice downloads once, about 80 MB.
- **Your Kaggle voice clone server.**
- **ElevenLabs, Cartesia and OpenAI.** These need your own API key, which stays in this browser.

Dub a whole video into another language, with automatic editing: [Dub Studio](../dub-studio/).

The voice code is shared with Manhwa Studio (`../manhwa-studio/js/tts.js`, `localvoice.js`).

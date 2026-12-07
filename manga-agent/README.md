# Manga Agent: find the best stories and download chapters

A small command-line agent that:

1. **Finds the best manga, manhwa and manhua** using AniList rankings (score, fans, trending), filtered by country and genre.
2. **Picks the best ones for your goal** with AI (any OpenRouter model). Without a key it uses a built-in ranking of score, fans and chapter count.
3. **Downloads chapters** through the official MangaDex API, saved as `001.jpg`, `002.jpg`, ... so a chapter folder goes straight into **Manhwa Studio**.

## Setup

```bash
cd manga-agent
pip install -r requirements.txt
```

Optional, for AI picks (free key from openrouter.ai):

```bash
export OPENROUTER_API_KEY=your-key
```

## Use

List the top-rated manhwa:

```bash
python agent.py top --country KR --limit 20
```

Let the AI pick the 5 best action manhwa for recap videos:

```bash
python agent.py pick --country KR --genre Action --count 5
```

Download chapters 1 to 5 of a story:

```bash
python agent.py download "The Greatest Estate Developer" --chapters 1-5
```

Do everything at once: pick the 3 best and download their first 2 chapters:

```bash
python agent.py auto --country KR --count 3 --chapters first2
```

### Options

| Option | Meaning |
|---|---|
| `--country KR / JP / CN` | manhwa / manga / manhua |
| `--genre Action` | Action, Fantasy, Romance, Comedy, Drama, ... |
| `--sort score / popular / trending` | how to rank (default `score`) |
| `--chapters 1-5,8` / `first3` / `all` | which chapters to download (`first3` warns you when MangaDex has no chapter 1) |
| `--lang en` | chapter language |
| `--data-saver` | smaller images, faster download |
| `--goal "..."` | what the AI should pick for |
| `--model` | OpenRouter model (default `openrouter/auto`) |

Pages are saved to `downloads/<Title>/Chapter 0001/001.jpg`. A re-run skips pages that are already saved.

## Good to know

- Many licensed series (for example Solo Leveling) are only on official sites like Webtoon or Tapas. MangaDex does not host them, so the agent says so and skips them. Read those on the official apps.
- When the chapters you ask for are missing, the agent tells you which chapter numbers MangaDex has.
- Respect the creators: use downloads for personal reading, and check the rights before using pages in videos you publish.

# Manhwa Studio — auto explainer video maker

Turn a **whole manhwa / webtoon chapter** into a long explainer video, right in the browser.
Nothing is uploaded to a server: images, voiceover and the finished video stay on your computer.

## What it does

1. **Upload the chapter.** Drop all the chapter images (or a whole folder). They are joined top to bottom in file-name order (`001.jpg`, `002.jpg`, …), so a panel that is split across two images is still cropped as one panel.
2. **Panels crop automatically.** The app finds the empty gutters between panels (white, black or any solid colour), trims the side margins, and splits panels that are very tall.
3. **Effects are set automatically for each panel**, based on what the panel looks like:

   | Panel looks like | Camera | Filter | Transition |
   |---|---|---|---|
   | Tall (long vertical panel) | Scrolls down through it | — | Crossfade |
   | Wide panel (in 9:16 Shorts mode) | Pans left / right | — | — |
   | Lots of action lines and contrast | Impact punch + shake | — | White flash |
   | Lots of red | Tension shake | Rage (red pulse) | — |
   | Dark + blue | Slow zoom in | Cold / mystery | Crossfade |
   | Dark | Slow zoom in | Dramatic vignette | Crossfade |
   | Grey panel in a colour chapter | — | Flashback (sepia + grain) | — |
   | Bright and colourful | — | Glow | — |
   | Everything else | Alternating zoom in / zoom out / drift | — | Crossfade, slide, zoom |

   Every choice can be changed per panel from the dropdowns. "Re-apply auto effects" resets them.
4. **Upload the voiceover and it syncs automatically.** The app finds the pauses between your sentences and moves to the next panel *on a pause*, giving each panel time in proportion to its "time weight" (busy and tall panels get more). You can fine-tune any panel change by dragging its line on the timeline (it snaps to pauses).
5. **Optional background music** loops under the narration and gets quieter while you speak.
6. **Export** a 16:9 (YouTube) or 9:16 (Shorts / Reels) video at 720p, 1080p Full HD, 1440p 2K or 2160p 4K (3840×2160).
   In Chrome or Edge it exports an **MP4 faster than real time**; long videos are written straight to disk. Other browsers record a WebM in real time.

## How to run it

It is a static website, no install or build step.

- **Locally:** open `manhwa-studio/index.html` in Chrome or Edge, or run
  `python3 -m http.server` inside `manhwa-studio/` and open http://localhost:8000.
- **Online:** enable GitHub Pages for this repository (Settings → Pages → deploy from branch) and open `/manhwa-studio/`.

## Long videos (hours)

The app is built for long recaps:

- **Many chapters at once:** choose one folder that has a sub-folder per chapter (`ch01/`, `ch02/`, …). Images are joined in folder, then file-name order.
- Full-size images are not kept in memory; only a small copy for analysis. The real image is decoded again only when its panel is on screen.
- The voiceover is stored as 16-bit mono (about 345 MB per hour). For narration longer than about 1 hour, upload it as **several parts** (select `part1.mp3`, `part2.mp3`… together); they are joined in name order. One very long file can be too big for the browser to decode in one go.
- Videos bigger than ~250 MB are written straight to disk (Chrome/Edge asks where to save), so the file size is not limited by memory.
- The panel list shows 120 panels at a time ("Show more" loads the next ones).

Tested: 25 chapter folders (300 images, 800 panels) + a 1-hour voiceover loaded in seconds, all 799 panel changes landed on pauses, and a 1-hour 720p MP4 exported. Export speed depends on the computer: roughly real time for 1080p on a machine without a hardware video encoder, faster with one (most recent laptops/GPUs).

## Tips

- If two panels get joined, open **Panel detection settings** and lower *Min gap between panels*, or use **Split** on that panel. If one panel gets cut in two, use **Merge ↓**.
- If panel changes happen in the middle of sentences, raise *Change panels only on pauses*. If too few pauses are found, raise *Pause detection*.
- Give a panel a higher **Time weight** to keep it on screen longer.
- Space bar plays / pauses the preview.
- 4K takes about 4× longer to export than 1080p and the file is much bigger (~35 Mbps). Most chapter images are only 700–1100 px wide, so 4K is upscaled: it looks sharper on YouTube (higher bitrate) but adds no real detail.

## Files

```
index.html          UI
css/style.css       styles (light + dark)
js/strip.js         load chapter, detect & crop panels
js/analyze.js       per-panel analysis + automatic effects
js/audio.js         voiceover pauses, panel/voice sync, music ducking
js/render.js        frame renderer (shared by preview and export)
js/timeline.js      waveform timeline with draggable panel changes
js/export.js        MP4 export (WebCodecs + mp4-muxer), WebM fallback
js/app.js           wiring
vendor/mp4-muxer.js mp4-muxer 5.2.1 (MIT)
```

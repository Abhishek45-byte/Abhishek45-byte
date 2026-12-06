# Abhi Gupta: YouTube channel kit

A ready-to-use kit for a **manhwa explainer / recap channel** with desi comedy, the kind of video [Manhwa Studio](../manhwa-studio) makes.

To change the name, colours or tagline, edit the top of `make_brand.py` and run `python3 make_brand.py`. All images are made again in `assets/`.

## 1. Images (in `assets/`)

| File | Use it for | Where to upload |
|---|---|---|
| `profile-picture-800.png` | Profile picture (800×800, shown as a circle) | YouTube Studio → Customisation → Branding → Picture |
| `banner-2560x1440.png` | Channel banner. All text sits in the 1546×423 area every device shows | Customisation → Branding → Banner image |
| `banner-safe-area-preview.png` | Preview only. Shows what phones and desktops crop. **Don't upload it** | — |
| `watermark-subscribe-300.png` | Video watermark (shows a subscribe button on every video) | Customisation → Branding → Video watermark → "End of video" or "Entire video" |
| `thumbnail-template-1280x720.png` | Layout guide for thumbnails: 3 big hook lines on the left, panel on the right, chapter badge | Use as a guide in Canva or in Manhwa Studio's thumbnail step |
| `end-screen-1920x1080.png` | Last 10–20 seconds of every video. Place YouTube's end-screen elements on the boxes | Add as the last clip, then YouTube Studio → video → End screen |
| `profile-picture-circle-preview.png` | Preview of the round profile picture | — |

## 2. Create the channel (10 minutes)

1. Go to **youtube.com**, sign in with your Google account, click your avatar → **Create a channel**.
   - Want a different name from your personal Google name? Choose **"Use a custom name"** / create a **Brand Account**. That also lets you add managers later.
2. **Name:** `Abhi Gupta` · **Handle:** `@AbhiGuptaManhwa` (if taken: `@AbhiGuptaRecaps`, `@AbhiGuptaHindi`, `@TheAbhiGupta`). If you want a brand name instead of your own, `Recap Raja` (`@RecapRaja`) was the first idea: change `NAME`, `MONOGRAM` and `HANDLE` in `make_brand.py` and run it again.
3. **Verify your phone:** youtube.com/verify. You need this for custom thumbnails and videos longer than 15 minutes, and recap videos are usually 15–40 minutes.
4. Open **YouTube Studio → Customisation** and fill in each tab with the text below.
5. **Settings → Upload defaults:** paste the defaults from section 4, so every upload starts already filled in.
6. **Settings → Channel → Basic info:** Country = India, Keywords = section 3.
7. **Settings → Channel → Advanced:** Audience = **"No, set this channel as not made for kids"**. Manhwa is often violent, and "made for kids" turns off comments and most ads.
8. Optional: connect the channel in Manhwa Studio's **YouTube** step to upload straight from the app.

## 3. Channel text

**Description (About)**

```
Manhwa recaps in Hinglish, with full story, zero boring parts 👑

Hi, I'm Abhi Gupta! I turn whole manhwa and webtoon arcs into one easy explainer: weak MC to overpowered, system awakenings, regression, revenge and the murim world. Every chapter is explained in simple language, with desi comedy on top.

📅 New recaps every week
🔔 Subscribe and turn on notifications so you don't miss the next arc
💬 Comment which manhwa you want explained next. I read every comment!

⚠️ All artwork belongs to its original authors and publishers. Support the official release on Webtoon, Tapas, Kakao and others. These videos are commentary and reviews.

📩 Business: [your email]
```

**Keywords** (Settings → Channel → Basic info)

```
manhwa recap, manhwa explained, manhwa in hindi, manhwa recap hindi, webtoon recap, manhwa explanation, solo leveling, overpowered mc, system manhwa, regression manhwa, murim, manhua recap, anime recap hindi, abhi gupta, abhi gupta manhwa
```

**Links** (Customisation → Profile → Links): Instagram, Discord, and an email for business.

## 4. Upload defaults (Settings → Upload defaults)

**Title:** `[Manhwa name] Chapter X–Y Explained in Hindi | [hook]`
Example: `He Was the Weakest Hunter… Now He's a God | Manhwa Recap Ch. 1–50 (Hindi)`

**Description:**

```
[Manhwa name] chapters [X–Y] explained in Hindi! [one-line hook about the story].

⏱️ Chapters
0:00 Intro
[add timestamps. Manhwa Studio writes these for you]

📖 Read the official manhwa: [official link]
🔔 Subscribe for weekly recaps: https://www.youtube.com/@AbhiGuptaManhwa

#manhwa #manhwarecap #manhwaexplained

⚠️ Artwork © original authors and publishers. Used for commentary and review.
```

**Tags:** `manhwa recap, manhwa explained in hindi, [manhwa name], [manhwa name] recap, webtoon recap, manhwa hindi`
**Category:** Film & Animation · **Language:** Hindi · **Visibility:** Private (switch to Public or Scheduled after checking)

## 5. Playlists to create

- **Full Manhwa Recaps** (long videos)
- **System & Leveling Manhwa**
- **Regression / Revenge Manhwa**
- **Murim & Martial Arts**
- **Shorts: 60-second Manhwa Moments** (make 9:16 cuts in Manhwa Studio's Export step)

## 6. Channel trailer and first videos

Customisation → Layout → **Channel trailer for people who haven't subscribed**: use a 30–60 second Short of your best moment, or your best first video.

The first 10 videos can be popular "weak to strong" stories, where search traffic is highest. Check the Webtoon and Tapas trending lists before choosing. Post 1–2 long recaps a week, plus 3 or more Shorts cut from them.

## 7. Checklist for every upload

- [ ] Thumbnail: at most 3–4 words, one face or a dramatic panel, readable on a phone
- [ ] First 30 seconds: say the hook, not "hello guys"
- [ ] Chapters and timestamps in the description
- [ ] End screen added (two videos + subscribe), last 20 seconds
- [ ] Added to a playlist
- [ ] Pinned comment: "Which manhwa should I explain next? 👇"
- [ ] Altered/synthetic content: only tick it for realistic content that could pass for real people or events

## 8. Rules that protect the channel

- **Reused content / monetisation:** YouTube checks whether a video adds original value. Write or edit your own script and commentary, don't just read the panels out, and keep each video distinct.
- **Copyright:** the artwork belongs to its creators, and you're responsible for how you use it. Credit the official source, show panels as commentary, and avoid uploading whole chapters page by page.
- **Monetisation (YouTube Partner Program):** you need 1,000 subscribers plus 4,000 watch hours in 12 months, or 10M Shorts views in 90 days.

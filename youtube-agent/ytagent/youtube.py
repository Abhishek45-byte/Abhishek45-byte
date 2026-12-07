"""Step 3: upload to your channel with title, description, tags, thumbnail,
playlist and a first comment. Also reads video stats for growth.py.

Login: run `python agent.py auth` once on your computer (needs client_secret.json
from Google Cloud). It saves token.json and prints the refresh token to store as
the YT_REFRESH_TOKEN secret for GitHub Actions.
"""
import os
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .config import ROOT

SCOPES = ["https://www.googleapis.com/auth/youtube.upload",
          "https://www.googleapis.com/auth/youtube.force-ssl"]
TOKEN = ROOT / "token.json"
CLIENT_SECRET = ROOT / "client_secret.json"


def auth():
    from google_auth_oauthlib.flow import InstalledAppFlow
    flow = InstalledAppFlow.from_client_secrets_file(str(CLIENT_SECRET), SCOPES)
    creds = flow.run_local_server(port=0, prompt="consent", access_type="offline")
    TOKEN.write_text(creds.to_json())
    print(f"Saved {TOKEN}")
    print("For GitHub Actions, add these repository secrets:")
    print(f"  YT_CLIENT_ID     = {creds.client_id}")
    print("  YT_CLIENT_SECRET = (client_secret from client_secret.json)")
    print(f"  YT_REFRESH_TOKEN = {creds.refresh_token}")


def credentials():
    from google.oauth2.credentials import Credentials
    from google.auth.transport.requests import Request
    if os.environ.get("YT_REFRESH_TOKEN"):
        creds = Credentials(None, refresh_token=os.environ["YT_REFRESH_TOKEN"],
                            token_uri="https://oauth2.googleapis.com/token",
                            client_id=os.environ["YT_CLIENT_ID"], client_secret=os.environ["YT_CLIENT_SECRET"],
                            scopes=SCOPES)
    elif TOKEN.exists():
        creds = Credentials.from_authorized_user_file(str(TOKEN), SCOPES)
    else:
        raise RuntimeError("Not logged in to YouTube: run `python agent.py auth` (or set the YT_* secrets)")
    if not creds.valid:
        creds.refresh(Request())
    return creds


def client():
    from googleapiclient.discovery import build
    return build("youtube", "v3", credentials=credentials(), cache_discovery=False)


def clean(text, limit):
    text = text.replace("<", "(").replace(">", ")")  # YouTube rejects angle brackets
    return text[:limit]


def publish_time(cfg):
    tz = ZoneInfo(cfg["timezone"])
    now = datetime.now(tz)
    t = now.replace(hour=cfg["publish_hour"], minute=0, second=0, microsecond=0)
    if t <= now + timedelta(hours=1):
        t += timedelta(days=1)
    return t.isoformat()


def upload(yt, path, title, description, tags, cfg, privacy, thumb=None, log=print):
    from googleapiclient.http import MediaFileUpload
    tags, total = [t[:100] for t in tags], 0
    kept = []
    for t in tags:  # YouTube caps tags at 500 characters in total
        total += len(t) + 3
        if total > 490:
            break
        kept.append(t)
    status = {"selfDeclaredMadeForKids": False, "containsSyntheticMedia": cfg["contains_synthetic_media"]}
    if privacy == "schedule":
        status.update(privacyStatus="private", publishAt=publish_time(cfg))
    else:
        status["privacyStatus"] = privacy
    lang = {"hindi": "hi", "hinglish": "hi"}.get(cfg["language"], "en")
    body = {"snippet": {"title": clean(title, 100), "description": clean(description, 4900), "tags": kept,
                        "categoryId": cfg["category_id"], "defaultLanguage": lang, "defaultAudioLanguage": lang},
            "status": status}
    req = yt.videos().insert(part="snippet,status", body=body,
                             media_body=MediaFileUpload(str(path), chunksize=8 * 1024 * 1024, resumable=True))
    resp = None
    while resp is None:
        st, resp = req.next_chunk()
        if st:
            log(f"  uploading {int(st.progress() * 100)}%")
    vid = resp["id"]
    log(f"  uploaded: https://youtu.be/{vid} ({status['privacyStatus']}"
        + (f", goes public {status['publishAt']}" if "publishAt" in status else "") + ")")
    if thumb:
        try:
            yt.thumbnails().set(videoId=vid, media_body=MediaFileUpload(str(thumb))).execute()
        except Exception as e:  # noqa: BLE001 - needs a phone-verified channel
            log(f"  thumbnail not set (verify your channel at youtube.com/verify): {e}")
    return vid, status.get("publishAt")


def add_to_playlist(yt, vid, title, log=print):
    try:
        pid = None
        resp = yt.playlists().list(part="snippet", mine=True, maxResults=50).execute()
        for p in resp.get("items", []):
            if p["snippet"]["title"] == title:
                pid = p["id"]
        if not pid:
            pid = yt.playlists().insert(part="snippet,status", body={
                "snippet": {"title": title, "description": "Full colour manga, manhwa and webtoons rated above 8/10."},
                "status": {"privacyStatus": "public"}}).execute()["id"]
        yt.playlistItems().insert(part="snippet", body={
            "snippet": {"playlistId": pid, "resourceId": {"kind": "youtube#video", "videoId": vid}}}).execute()
    except Exception as e:  # noqa: BLE001
        log(f"  playlist step skipped: {e}")


def comment(yt, vid, text, log=print):
    try:
        ch = yt.channels().list(part="id", mine=True).execute()["items"][0]["id"]
        yt.commentThreads().insert(part="snippet", body={"snippet": {
            "channelId": ch, "videoId": vid, "topLevelComment": {"snippet": {"textOriginal": text}}}}).execute()
    except Exception as e:  # noqa: BLE001 - comments fail on private videos
        log(f"  first comment not posted (it works once the video is public): {e}")


def stats(yt, ids):
    out = {}
    for i in range(0, len(ids), 50):
        resp = yt.videos().list(part="statistics,status,snippet", id=",".join(ids[i:i + 50])).execute()
        for v in resp.get("items", []):
            s = v["statistics"]
            out[v["id"]] = {"views": int(s.get("viewCount", 0)), "likes": int(s.get("likeCount", 0)),
                            "comments": int(s.get("commentCount", 0)), "privacy": v["status"]["privacyStatus"],
                            "published": v["snippet"]["publishedAt"]}
    return out


def channel_stats(yt):
    c = yt.channels().list(part="statistics,snippet", mine=True).execute()["items"][0]
    s = c["statistics"]
    return {"name": c["snippet"]["title"], "subscribers": int(s.get("subscriberCount", 0)),
            "views": int(s.get("viewCount", 0)), "videos": int(s.get("videoCount", 0))}


def exists(path):
    return Path(path).exists()

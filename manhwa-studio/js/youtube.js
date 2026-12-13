/*
 * youtube.js — connect a YouTube channel (Google sign-in, in the browser) and
 * upload the finished video with its title, description, tags and thumbnail.
 *
 * Needs a Google Cloud "OAuth client ID" (type: Web application) with this
 * site's address as an authorised JavaScript origin, and the YouTube Data API
 * v3 enabled. See README for the 5-minute setup.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const SCOPES = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';

  const yt = (MS.YT = { token: null, expires: 0, channel: null });

  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Could not load Google sign-in.'));
      document.head.appendChild(s);
    });
  }

  /** Sign in with Google and get an access token for uploading. */
  function requestToken(clientId, prompt) {
    return new Promise((resolve, reject) => {
      const tc = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES,
        callback: (r) => (r && r.access_token ? resolve(r) : reject(new Error(r && r.error_description || 'Google sign-in failed.'))),
        error_callback: (e) => reject(new Error(e && e.message ? e.message : 'Google sign-in was closed.')),
      });
      tc.requestAccessToken({ prompt });
    });
  }

  function setToken(token) {
    yt.token = token.access_token;
    yt.expires = Date.now() + (token.expires_in || 3600) * 1000;
  }

  /** Get a fresh access token without asking for consent again (tokens last about 1 hour). */
  async function refreshToken() {
    if (!yt.clientId) throw new Error('YouTube sign-in expired. Connect again.');
    setToken(await requestToken(yt.clientId, ''));
  }

  yt.connect = async function (clientId) {
    if (!clientId) throw new Error('Add your Google OAuth client ID first (see the setup steps).');
    await loadGis();
    setToken(await requestToken(clientId, yt.token ? '' : 'consent'));
    yt.clientId = clientId;
    const res = await api('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true');
    const ch = res.items && res.items[0];
    if (!ch) throw new Error('This Google account has no YouTube channel.');
    yt.channel = { id: ch.id, title: ch.snippet.title, thumb: ch.snippet.thumbnails && ch.snippet.thumbnails.default && ch.snippet.thumbnails.default.url };
    return yt.channel;
  };

  yt.connected = () => !!yt.token && Date.now() < yt.expires - 60000;

  async function api(url, opts = {}) {
    const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${yt.token}`, ...(opts.headers || {}) } });
    if (!res.ok) throw await ytError(res);
    return res.status === 204 ? null : res.json();
  }

  async function ytError(res) {
    let msg = `YouTube error ${res.status}`;
    try {
      const j = await res.json();
      const reason = j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason;
      if (reason === 'quotaExceeded') msg = 'YouTube API daily quota used up (about 6 uploads/day by default). Try tomorrow or request more quota.';
      else if (reason === 'uploadLimitExceeded') msg = 'This channel hit its YouTube upload limit for today.';
      else if (res.status === 401) msg = 'YouTube sign-in expired. Connect again.';
      else if (j.error && j.error.message) msg += ': ' + j.error.message;
    } catch (e) { /* not json */ }
    const e = new Error(msg);
    e.status = res.status;
    return e;
  }

  /**
   * Resumable upload. meta: { title, description, tags[], categoryId, privacy,
   * publishAt (ISO, optional), madeForKids, syntheticMedia, language }
   * Returns the new video's id.
   */
  yt.upload = async function (blob, meta, onProgress, signal) {
    if (!yt.connected()) throw new Error('Connect your YouTube channel first.');
    const body = {
      snippet: {
        title: (meta.title || 'Untitled').slice(0, 100),
        description: (meta.description || '').slice(0, 4900),
        tags: meta.tags || [],
        categoryId: meta.categoryId || '24',
        defaultLanguage: meta.language || undefined,
        defaultAudioLanguage: meta.language || undefined,
      },
      status: {
        privacyStatus: meta.publishAt ? 'private' : meta.privacy || 'private',
        publishAt: meta.publishAt || undefined,
        selfDeclaredMadeForKids: !!meta.madeForKids,
        containsSyntheticMedia: !!meta.syntheticMedia,
      },
    };
    const type = blob.type || 'video/mp4';
    const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${yt.token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(blob.size),
        'X-Upload-Content-Type': type,
      },
      body: JSON.stringify(body),
    });
    if (!init.ok) throw await ytError(init);
    const url = init.headers.get('Location');
    if (!url) throw new Error('YouTube did not return an upload address.');

    const CHUNK = 16 * 1024 * 1024; // multiple of 256 KiB
    let pos = 0, fails = 0, refreshes = 0;
    /** Ask YouTube how much it has stored. Returns the video id if the upload is already complete. */
    const askStatus = async () => {
      const st = await fetch(url, { method: 'PUT', signal, headers: { Authorization: `Bearer ${yt.token}`, 'Content-Range': `bytes */${blob.size}` } });
      if (st.status === 200 || st.status === 201) return (await st.json()).id;
      if (st.status === 308) { const range = st.headers.get('Range'); pos = range ? +range.split('-')[1] + 1 : 0; }
      return null;
    };
    while (true) {
      if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const end = Math.min(blob.size, pos + CHUNK);
      let res;
      try {
        res = await fetch(url, {
          method: 'PUT',
          signal,
          headers: { Authorization: `Bearer ${yt.token}`, 'Content-Range': `bytes ${pos}-${end - 1}/${blob.size}` },
          body: blob.slice(pos, end),
        });
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        res = null;
      }
      if (res && (res.status === 200 || res.status === 201)) {
        onProgress && onProgress(1);
        const j = await res.json();
        return j.id;
      }
      if (res && res.status === 308) {
        const range = res.headers.get('Range');
        // no Range header = YouTube has stored nothing yet, so start again from byte 0
        pos = range ? +range.split('-')[1] + 1 : 0;
        fails = 0;
        onProgress && onProgress(pos / blob.size);
        continue;
      }
      if (res && res.status === 401 && refreshes < 3) {
        // the access token expired during a long upload: get a new one and resume
        refreshes++;
        await refreshToken();
        const id = await askStatus();
        if (id) { onProgress && onProgress(1); return id; }
        continue;
      }
      if (res && res.status < 500 && res.status !== 429) throw await ytError(res);
      // network error / 5xx: wait, then ask YouTube how much it has
      if (++fails > 8) throw new Error('Upload keeps failing; check your connection and try again.');
      await new Promise((r) => setTimeout(r, Math.min(60000, 1000 * 2 ** fails)));
      try {
        const id = await askStatus();
        if (id) { onProgress && onProgress(1); return id; }
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        /* retry */
      }
    }
  };

  /** Custom thumbnail (the channel must be verified on YouTube for this to work). */
  yt.setThumbnail = async function (videoId, jpegBlob) {
    return api(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: jpegBlob,
    });
  };

  /* ---------------- thumbnail ---------------- */

  /** 1280x720 thumbnail: striking panel + big outlined text. Returns a canvas. */
  MS.makeThumbnail = async function (proj, panelIndex, text) {
    const P = proj.panels;
    const p = P[Math.max(0, Math.min(P.length - 1, panelIndex))];
    const entry = await MS.preparePanel(proj.strip, p);
    const img = entry.canvas;
    const W = 1280, H = 720;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    // background: blurred cover
    const s = Math.max(W / entry.bg.width, H / entry.bg.height);
    ctx.drawImage(entry.bg, (W - entry.bg.width * s) / 2, (H - entry.bg.height * s) / 2, entry.bg.width * s, entry.bg.height * s);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0, 0, W, H);
    // panel on the right, cropped to its upper/middle part if tall
    const boxW = W * 0.58, boxH = H;
    const f = Math.max(boxW / img.width, boxH / img.height);
    const sw = boxW / f, sh = boxH / f;
    const sx = (img.width - sw) / 2, sy = Math.max(0, Math.min(img.height - sh, img.height * 0.3 - sh / 2));
    ctx.drawImage(img, sx, sy, sw, sh, W - boxW, 0, boxW, boxH);
    const g = ctx.createLinearGradient(W - boxW - 2, 0, W - boxW + 160, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.85)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(W - boxW - 2, 0, 162, H);
    // text on the left
    const words = (text || '').toUpperCase().split(/\s+/).filter(Boolean).slice(0, 5);
    const lines = [];
    for (const w of words) {
      const l = lines[lines.length - 1];
      if (l && (l + ' ' + w).length <= 9) lines[lines.length - 1] = l + ' ' + w;
      else lines.push(w);
    }
    const fs = Math.min(150, (H * 0.8) / Math.max(1, lines.length) / 1.05);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    lines.forEach((l, k) => {
      let size = fs;
      ctx.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
      while (ctx.measureText(l).width > W * 0.5 && size > 40) { size -= 4; ctx.font = `900 ${size}px Impact, "Arial Black", sans-serif`; }
      const y = H / 2 + (k - (lines.length - 1) / 2) * fs * 1.05;
      ctx.lineWidth = size * 0.16;
      ctx.strokeStyle = '#000';
      ctx.strokeText(l, 44, y);
      ctx.fillStyle = k === lines.length - 1 ? '#ffd60a' : '#ffffff';
      ctx.fillText(l, 44, y);
    });
    return cv;
  };
})();

/*
 * review.js — the timing sheet Claude Code reads while it watches the exported
 * video (skill: .claude/skills/manhwa-review), and the fix list it writes back.
 *
 * Timing sheet (manhwa-timing.json):
 *   { app, version, duration, panels: [{ panel, start, end, narration, motion,
 *     filter, transition, sfx, mood, voice_issue }] }
 *
 * Fix list (manhwa-fixes.json):
 *   { summary, fixes: [{ panel, narration?, motion?, filter?, transition?,
 *     sfx?, weight?, remove?, reason }] }
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const r2 = (x) => Math.round((x || 0) * 100) / 100;

  MS.timingSheet = function (panels, extra = {}) {
    const last = panels[panels.length - 1];
    return {
      app: 'manhwa-studio',
      version: 1,
      duration: last ? r2(last.start + last.dur) : 0,
      ...extra,
      panels: panels.map((p, i) => ({
        panel: i + 1,
        start: r2(p.start),
        end: r2(p.start + p.dur),
        narration: p.narration || '',
        motion: p.motion,
        filter: p.filter,
        transition: p.transition,
        sfx: p.sfx && p.sfx !== 'auto' ? p.sfx : (MS.autoSfxOf ? MS.autoSfxOf(p) : 'none'),
        mood: p.mood || null,
        voice_issue: p.voiceIssue || null,
      })),
    };
  };

  const ALLOWED = {
    motion: () => MS.MOTIONS,
    filter: () => MS.FILTERS,
    transition: () => MS.TRANSITIONS,
    sfx: () => MS.SFX_KINDS,
  };

  /**
   * Apply a fix list to the panels. Panel numbers refer to the timing sheet the
   * review was made from, so removals are done last, from the end.
   * Returns { applied, skipped: [text], narrationChanged, removed, summary, notes: [text] }.
   */
  MS.applyFixes = function (panels, json) {
    let data = json;
    if (typeof json === 'string') {
      const m = json.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('No JSON found in that file.');
      data = JSON.parse(m[0]);
    }
    const fixes = Array.isArray(data) ? data : data.fixes;
    if (!Array.isArray(fixes)) throw new Error('The file has no "fixes" list.');
    const out = { applied: 0, skipped: [], narrationChanged: 0, removed: 0, summary: (data && data.summary) || '', notes: [] };
    const remove = [];
    for (const f of fixes) {
      const n = Math.round(+f.panel);
      const p = panels[n - 1];
      if (!p) { out.skipped.push(`panel ${f.panel} does not exist`); continue; }
      let did = false;
      if (f.remove === true) { remove.push(n - 1); did = true; }
      if (typeof f.narration === 'string' && f.narration.trim() && f.narration.trim() !== p.narration) {
        p.narration = f.narration.trim().slice(0, 600);
        out.narrationChanged++;
        did = true;
      }
      for (const k of Object.keys(ALLOWED)) {
        if (f[k] == null) continue;
        const v = String(f[k]).toLowerCase();
        if (ALLOWED[k]()[v]) { p[k] = v; if (k !== 'sfx') p.locked = true; did = true; }
        else out.skipped.push(`panel ${n}: unknown ${k} "${f[k]}"`);
      }
      if (f.weight != null && +f.weight > 0) { p.weight = Math.min(10, Math.max(0.1, +f.weight)); did = true; }
      if (did) out.applied++;
      if (f.reason) out.notes.push(`#${n}: ${String(f.reason).slice(0, 160)}`);
    }
    [...new Set(remove)].sort((a, b) => b - a).forEach((i) => { panels.splice(i, 1); out.removed++; });
    return out;
  };
})();

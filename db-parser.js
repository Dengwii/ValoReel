const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  resolveAgent,
  resolveMap,
  resolveMode,
  resolveWeapon,
  classifyVideo,
  buildSlogan,
} = require('./valorant-data');

const ACLOS_ROOT_DIR = path.join(process.env.APPDATA || '', 'ACLOS');
const ACLOS_DB_DIR = path.join(ACLOS_ROOT_DIR, 'WonderfulDb');
const ACLOS_CONFIG_PATH = path.join(ACLOS_ROOT_DIR, 'config.json');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractOpenIdFromDir(videoDir) {
  if (!videoDir) return null;
  const base = path.basename(videoDir.replace(/[\\/]+$/, ''));
  const m = base.match(/wonderfulVideos(\d+)/i);
  return m ? m[1] : null;
}

function decryptWonderfulDbFile(filePath, openid) {
  if (!fs.existsSync(filePath)) return null;
  const hex = fs.readFileSync(filePath, 'utf8').trim();
  if (!hex) return null;
  const sha = crypto.createHash('sha256').update(String(openid)).digest('hex');
  const key = Buffer.from(sha.substring(0, 32), 'utf8');
  const iv = Buffer.from(sha.substring(0, 16), 'utf8');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const cipherBuf = Buffer.from(hex, 'hex');
  const plainBuf = Buffer.concat([decipher.update(cipherBuf), decipher.final()]);
  return JSON.parse(plainBuf.toString('utf8'));
}

/**
 * Resolve a stored WonderfulDb/snapshot file path into the active videoDir FIRST
 * (so SMB/NAS mirrors or moved drives always serve from the user's selected videoDir),
 * falling back to the literal rawPath only if not present inside videoDir.
 */
function resolveLocalAssetPath(rawPath, videoDir, matchId) {
  if (!rawPath) return '';

  if (videoDir) {
    const norm = rawPath.replace(/\//g, '\\');
    const idx = norm.toLowerCase().indexOf('wonderfulvideos');
    if (idx !== -1) {
      const afterRoot = norm.slice(idx);
      const sepIdx = afterRoot.indexOf('\\');
      if (sepIdx !== -1) {
        const rel = afterRoot.slice(sepIdx + 1);
        const candidate = path.join(videoDir, rel);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    const base = path.basename(norm);
    if (matchId) {
      const candidate = path.join(videoDir, matchId, base);
      if (fs.existsSync(candidate)) return candidate;
    }
    if (base.startsWith('package_match_') || base.startsWith('snapshot_match_')) {
      const c = path.join(videoDir, 'snapshot', base);
      if (fs.existsSync(c)) return c;
    }
    if (base.startsWith('thumb_match_')) {
      const c = path.join(videoDir, 'snapshot', 'thumb', base);
      if (fs.existsSync(c)) return c;
    }
  }

  if (fs.existsSync(rawPath)) return rawPath;
  return rawPath;
}

/**
 * Extract kill timestamps (ms) + detailed event info from a WonderfulDb VideoItem.
 */
function extractKillEvents(video) {
  const durationMs = Number(video.video_duration) || 0;
  const kills = [];

  // Collect exact visual anchor timestamps from clips[] if present (for highlight videos)
  const anchors = [];
  if (Array.isArray(video.clips)) {
    for (const c of video.clips) {
      if (!Array.isArray(c.events)) continue;
      for (const ev of c.events) {
        if (!Array.isArray(ev.anchors)) continue;
        for (const a of ev.anchors) {
          if (typeof a.time === 'number' && a.time >= 0) {
            anchors.push(a.time);
          }
        }
      }
    }
  }
  anchors.sort((a, b) => a - b);

  // Extract detailed kill events from rounds[]
  if (Array.isArray(video.rounds)) {
    for (const round of video.rounds) {
      const roundId = round.round_id || '';
      const roundClips = Array.isArray(round.round_clips) ? round.round_clips : [];
      for (const rc of roundClips) {
        const clipStart = Number(rc.clip_sTime) || 0;
        const evList = Array.isArray(rc.clip_events) ? rc.clip_events : [];
        for (const ev of evList) {
          if (ev.event_type !== 'kill') continue;
          let timeMs = clipStart + (Number(ev.event_sTime) || 0);
          if (durationMs > 0 && timeMs > durationMs) {
            timeMs = Math.min(Number(ev.event_sTime) || 0, durationMs);
          }
          const ext = ev.event_ext || {};
          kills.push({
            timeMs: Math.max(0, Math.round(timeMs)),
            roundId: String(ext.RoundID || roundId || ''),
            killedName: ext.KilledPlayerName || '',
            killerName: ext.KillerPlayerName || '',
            weapon: resolveWeapon(ext.WeaponID || ''),
            headshot: ext.GetShotRolePart === 1,
            killerHp: typeof ext.KillerBlood === 'number' ? Math.round(ext.KillerBlood) : null,
            eventTime: ext.EventTime || '',
          });
        }
      }
    }
  }

  kills.sort((a, b) => a.timeMs - b.timeMs);

  // If anchors match kill count 1-to-1 and are close to round times, refine timeMs to the exact visual anchor frame
  if (anchors.length > 0 && anchors.length === kills.length) {
    for (let i = 0; i < kills.length; i++) {
      if (Math.abs(anchors[i] - kills[i].timeMs) <= 2000) {
        kills[i].timeMs = Math.round(anchors[i]);
      }
    }
  } else if (kills.length === 0 && anchors.length > 0) {
    for (let i = 0; i < anchors.length; i++) {
      kills.push({
        timeMs: Math.round(anchors[i]),
        roundId: '',
        killedName: '',
        killerName: '',
        weapon: '',
        headshot: false,
        killerHp: null,
        eventTime: '',
      });
    }
  }

  return kills;
}

/**
 * Parse MP4 duration quickly from mvhd box without requiring ffprobe!
 */
function readMp4DurationMs(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const size = stat.size;
    const hdr = Buffer.alloc(16);
    let pos = 0;
    while (pos < size) {
      const n = fs.readSync(fd, hdr, 0, 8, pos);
      if (n < 8) break;
      let bsize = hdr.readUInt32BE(0);
      const btype = hdr.toString('ascii', 4, 8);
      let headerLen = 8;
      if (bsize === 1) {
        fs.readSync(fd, hdr, 8, 8, pos + 8);
        bsize = Number(hdr.readBigUInt64BE(8));
        headerLen = 16;
      } else if (bsize === 0) {
        bsize = size - pos;
      }
      if (btype === 'moov') {
        const moovSize = Math.min(bsize - headerLen, 2 * 1024 * 1024);
        const buf = Buffer.alloc(moovSize);
        fs.readSync(fd, buf, 0, moovSize, pos + headerLen);
        const idx = buf.indexOf('mvhd');
        if (idx !== -1 && idx + 28 < buf.length) {
          const version = buf[idx + 4];
          if (version === 0) {
            const timescale = buf.readUInt32BE(idx + 16);
            const duration = buf.readUInt32BE(idx + 20);
            fs.closeSync(fd);
            return timescale > 0 ? Math.round((duration / timescale) * 1000) : 0;
          } else if (version === 1 && idx + 36 < buf.length) {
            const timescale = buf.readUInt32BE(idx + 24);
            const duration = Number(buf.readBigUInt64BE(idx + 28));
            fs.closeSync(fd);
            return timescale > 0 ? Math.round((duration / timescale) * 1000) : 0;
          }
        }
        break;
      }
      if (bsize < 8) break;
      pos += bsize;
    }
    fs.closeSync(fd);
  } catch (_) {}
  return 0;
}

function formatDateTime(ms) {
  if (!ms || Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatDateShort(ms) {
  if (!ms || Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateDay(ms) {
  if (!ms || Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Compute directory total size recursively in bytes (non-blocking cacheable).
 */
function calcDirSizeBytes(dirPath) {
  let total = 0;
  function walk(cur) {
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch (_) {}
      }
    }
  }
  if (dirPath && fs.existsSync(dirPath)) walk(dirPath);
  return total;
}

/**
 * Quick count of UUID match directories inside a videoDir (instant, non-recursive).
 */
function quickCountMatchFolders(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let count = 0;
  try {
    for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (ent.isDirectory() && UUID_RE.test(ent.name)) count++;
    }
  } catch (_) {}
  return count;
}

/**
 * Extract the wonderfulVideos<openid> root folder from a sample video_src path.
 */
function extractRootFromVideoSrc(videoSrc) {
  if (!videoSrc) return '';
  const norm = path.resolve(videoSrc);
  const parts = norm.split(path.sep);
  const idx = parts.findIndex((p) => /^wonderfulvideos\d+$/i.test(p));
  if (idx === -1) return '';
  return parts.slice(0, idx + 1).join(path.sep);
}

/**
 * Universal multi-source account & video directory auto-discovery (fast <50ms, no full-disk scan).
 * Sources:
 *  1) %APPDATA%\ACLOS\config.json (HighlightSettingGroup*.saveDir)
 *  2) %APPDATA%\ACLOS\WonderfulDb\<openid> (newest video_src paths)
 *  3) Default ACLOS highlight paths (%USERPROFILE%\AppData\ACLOS\aclos-highlight\wonderfulVideos*)
 *  4) Sibling wonderfulVideos* directories of currentVideoDir
 */
function discoverAccounts(currentVideoDir, extraRoots = []) {
  const byDir = new Map();

  function addCandidate(dirPath, openidHint, source) {
    if (!dirPath) return;
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved)) return;
    try {
      if (!fs.statSync(resolved).isDirectory()) return;
    } catch (_) {
      return;
    }
    const key = resolved.toLowerCase();
    const openid = openidHint || extractOpenIdFromDir(resolved) || '';
    const hasDb = openid ? fs.existsSync(path.join(ACLOS_DB_DIR, openid)) : false;
    const matchCount = quickCountMatchFolders(resolved);

    if (byDir.has(key)) {
      const existing = byDir.get(key);
      if (!existing.openid && openid) existing.openid = openid;
      if (!existing.hasDb && hasDb) existing.hasDb = hasDb;
      return;
    }

    byDir.set(key, {
      openid,
      videoDir: resolved,
      hasDb,
      nick: openid ? readAccountNick(openid) : '',
      matchCount,
      source: resolved.startsWith('\\\\') ? 'SMB 网络共享' : source,
    });
  }

  function scanParentForWonderfulDirs(parentDir, source) {
    if (!parentDir || !fs.existsSync(parentDir)) return;
    try {
      for (const ent of fs.readdirSync(parentDir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const m = ent.name.match(/^wonderfulVideos(\d+)$/i);
        if (m) addCandidate(path.join(parentDir, ent.name), m[1], source);
      }
    } catch (_) {}
  }

  // Source 1: %APPDATA%\ACLOS\config.json
  try {
    if (fs.existsSync(ACLOS_CONFIG_PATH)) {
      const aclosCfg = JSON.parse(fs.readFileSync(ACLOS_CONFIG_PATH, 'utf8'));
      const seenSaveDirs = new Set();
      for (const [k, group] of Object.entries(aclosCfg || {})) {
        if (!/^HighlightSettingGroup/i.test(k) || !group || typeof group !== 'object') continue;
        for (const [openid, settings] of Object.entries(group)) {
          if (!/^\d+$/.test(openid) || !settings || typeof settings !== 'object') continue;
          const saveDir = settings.saveDir;
          if (typeof saveDir === 'string' && saveDir.trim()) {
            const candidate = path.join(saveDir.trim(), `wonderfulVideos${openid}`);
            addCandidate(candidate, openid, '官方配置自动识别');
            const normSave = path.resolve(saveDir.trim()).toLowerCase();
            if (!seenSaveDirs.has(normSave)) {
              seenSaveDirs.add(normSave);
              scanParentForWonderfulDirs(saveDir.trim(), '官方录像目录');
            }
          }
        }
      }
    }
  } catch (_) {}

  // Source 2: %APPDATA%\ACLOS\WonderfulDb\<openid>
  try {
    if (fs.existsSync(ACLOS_DB_DIR)) {
      for (const ent of fs.readdirSync(ACLOS_DB_DIR, { withFileTypes: true })) {
        if (!ent.isFile() || !/^\d+$/.test(ent.name)) continue;
        const openid = ent.name;
        try {
          const db = decryptWonderfulDbFile(path.join(ACLOS_DB_DIR, openid), openid);
          const list = db ? (db['key_wonderful_list_' + openid] || Object.values(db)[0] || []) : [];
          for (let i = list.length - 1; i >= Math.max(0, list.length - 5); i--) {
            const m = list[i];
            for (const v of (m && m.videos) || []) {
              const root = extractRootFromVideoSrc(v && v.video_src);
              if (root) addCandidate(root, openid, '数据库索引识别');
            }
          }
        } catch (_) {}
      }
    }
  } catch (_) {}

  // Source 3: Default ACLOS highlight locations
  const userProfile = process.env.USERPROFILE || '';
  if (userProfile) {
    scanParentForWonderfulDirs(path.join(userProfile, 'AppData', 'ACLOS', 'aclos-highlight'), 'C盘默认目录');
    scanParentForWonderfulDirs(path.join(userProfile, 'Videos', 'Valorant'), '系统视频目录');
  }
  scanParentForWonderfulDirs(path.join(ACLOS_ROOT_DIR, 'aclos-highlight'), '默认目录');

  // Source 4: Saved extra roots (e.g. SMB / NAS parent dirs)
  for (const r of (extraRoots || [])) {
    if (!r) continue;
    const clean = r.replace(/[\\/]+$/, '');
    if (/^wonderfulvideos\d+$/i.test(path.basename(clean))) {
      addCandidate(clean, extractOpenIdFromDir(clean), '自定义目录');
    } else {
      scanParentForWonderfulDirs(clean, '自定义目录');
    }
  }

  // Source 5: Current configured dir & its siblings
  if (currentVideoDir) {
    const clean = currentVideoDir.replace(/[\\/]+$/, '');
    addCandidate(clean, extractOpenIdFromDir(clean), '当前目录');
    scanParentForWonderfulDirs(path.dirname(clean), '同级目录');
  }

  // Deduplicate & sort: accounts with DB and more matches first
  const list = [...byDir.values()].filter((a) => a.matchCount > 0 || a.hasDb || (currentVideoDir && a.videoDir.toLowerCase() === path.resolve(currentVideoDir).toLowerCase()));
  list.sort((a, b) => {
    if (a.hasDb !== b.hasDb) return a.hasDb ? -1 : 1;
    return b.matchCount - a.matchCount;
  });

  return list;
}

/**
 * Check if a user-selected directory is a parent folder containing wonderfulVideos* subdirectories
 * (e.g. D:\Videos\Valorant or \\192.168.1.10\Videos\Valorant).
 */
function inspectDirectoryForAccounts(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  const resolved = path.resolve(dirPath);
  const found = [];
  try {
    for (const ent of fs.readdirSync(resolved, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const m = ent.name.match(/^wonderfulVideos(\d+)$/i);
      if (m) {
        const full = path.join(resolved, ent.name);
        const openid = m[1];
        found.push({
          openid,
          videoDir: full,
          hasDb: fs.existsSync(path.join(ACLOS_DB_DIR, openid)),
          nick: readAccountNick(openid),
          matchCount: quickCountMatchFolders(full),
          source: full.startsWith('\\\\') ? 'SMB 网络共享' : '所选上级目录',
        });
      }
    }
  } catch (_) {}
  found.sort((a, b) => b.matchCount - a.matchCount);
  return found;
}

function readAccountNick(openid) {
  if (!openid) return '';
  try {
    const snPath = path.join(ACLOS_DB_DIR, 'snapshot' + openid);
    const data = decryptWonderfulDbFile(snPath, openid);
    if (!data) return '';
    const arr = Object.values(data)[0];
    if (Array.isArray(arr)) {
      for (let i = arr.length - 1; i >= 0; i--) {
        const s = arr[i] && arr[i].snapshot;
        if (s && s.ss_nick) {
          return s.ss_nick_id ? `${s.ss_nick}#${s.ss_nick_id}` : s.ss_nick;
        }
      }
    }
  } catch (_) {}
  return '';
}

/**
 * Load snapshot list from snapshot<openid>.
 */
function loadSnapshots(videoDir, openid, deletedSnapshotIds) {
  const snapshots = [];
  const matchMetaById = new Map();
  if (!openid) return { snapshots, matchMetaById };

  try {
    const snPath = path.join(ACLOS_DB_DIR, 'snapshot' + openid);
    const data = decryptWonderfulDbFile(snPath, openid);
    if (!data) return { snapshots, matchMetaById };
    const list = data['key_snapshot_list' + openid] || Object.values(data)[0] || [];
    for (const item of list) {
      if (!item || !item.snapshot) continue;
      const sn = item.snapshot;
      const imgPath = resolveLocalAssetPath(sn.ss_package_src || '', videoDir, item.matches_id);
      const thumbPath = resolveLocalAssetPath(sn.ss_thumb_src || sn.ss_package_src || '', videoDir, item.matches_id);
      const snapId = sn.ss_id || path.basename(imgPath);
      if (deletedSnapshotIds && deletedSnapshotIds.has(snapId)) continue;
      const agent = resolveAgent(item.agent && item.agent.agent_name, null);
      const map = resolveMap(item.map, null);
      const mode = resolveMode(item.mode, item.stats && item.stats.mode_name, null);
      const timeMs = Number(sn.ss_time || item.matches_time || 0);

      if (item.matches_id && !matchMetaById.has(item.matches_id)) {
        matchMetaById.set(item.matches_id, {
          matches_id: item.matches_id,
          matches_time: Number(item.matches_time || timeMs),
          agent,
          map,
          mode,
          stats: item.stats || null,
          achieveType: sn.ss_achieve_type || '',
          killList: sn.ss_kill_list || [],
        });
      }

      if (imgPath && fs.existsSync(imgPath)) {
        let size = Number(sn.ss_size || 0);
        if (!size) {
          try { size = fs.statSync(imgPath).size; } catch (_) {}
        }
        snapshots.push({
          id: sn.ss_id || path.basename(imgPath),
          matchId: item.matches_id || '',
          timeMs,
          timeStr: formatDateTime(timeMs),
          dateDay: formatDateDay(timeMs),
          src: imgPath,
          thumb: (thumbPath && fs.existsSync(thumbPath)) ? thumbPath : imgPath,
          size,
          width: sn.ss_width || 1920,
          height: sn.ss_height || 1080,
          type: sn.ss_type || 'match',
          achieveType: sn.ss_achieve_type || '',
          killList: sn.ss_kill_list || [],
          nick: sn.ss_nick ? (sn.ss_nick_id ? `${sn.ss_nick}#${sn.ss_nick_id}` : sn.ss_nick) : '',
          agent,
          map,
          mode,
          stats: item.stats ? {
            kills: Number(item.stats.kills) || 0,
            deaths: Number(item.stats.deaths) || 0,
            assists: Number(item.stats.assists) || 0,
            score: Number(item.stats.score) || 0,
            hasWon: Boolean(item.stats.has_won),
            roundsWon: Number(item.stats.rounds_won) || 0,
            roundsLost: Number(item.stats.rounds_lost) || 0,
          } : null,
        });
      }
    }
  } catch (e) {
    console.error('[db-parser] snapshot parse error:', e.message);
  }

  snapshots.sort((a, b) => b.timeMs - a.timeMs);
  return { snapshots, matchMetaById };
}

const DURATION_CACHE_FILE = path.join(__dirname, 'duration-cache.json');
const durationCache = new Map();
let durationCacheDirty = false;

try {
  if (fs.existsSync(DURATION_CACHE_FILE)) {
    const saved = JSON.parse(fs.readFileSync(DURATION_CACHE_FILE, 'utf8'));
    for (const [k, v] of Object.entries(saved)) durationCache.set(k, v);
  }
} catch (_) {}

function flushDurationCache() {
  if (!durationCacheDirty) return;
  durationCacheDirty = false;
  try {
    const obj = {};
    for (const [k, v] of durationCache.entries()) obj[k] = v;
    fs.writeFileSync(DURATION_CACHE_FILE, JSON.stringify(obj), 'utf8');
  } catch (_) {}
}

function readMp4DurationMsCached(filePath, mtimeMs) {
  const key = `${filePath}|${mtimeMs}`;
  if (durationCache.has(key)) return durationCache.get(key);
  const d = readMp4DurationMs(filePath);
  durationCache.set(key, d);
  durationCacheDirty = true;
  return d;
}

/**
 * Pair each MP4 file in a historical match folder with its corresponding cover JPEG
 * using file mtime proximity (covers are generated 0.2s–10s right after each MP4).
 */
function pairMp4sWithCovers(matchPath, mp4Names, jpegNames) {
  const mp4Infos = mp4Names.map((name) => {
    const full = path.join(matchPath, name);
    let stat = null;
    try { stat = fs.statSync(full); } catch (_) {}
    return { name, full, stat, mtime: stat ? stat.mtimeMs : 0 };
  }).filter((x) => x.stat);

  const jpegInfos = jpegNames.map((name) => {
    const full = path.join(matchPath, name);
    let stat = null;
    try { stat = fs.statSync(full); } catch (_) {}
    return { name, full, mtime: stat ? stat.mtimeMs : 0, used: false };
  }).filter((x) => x.mtime > 0);

  // Sort chronologically so sequential exports match 1-to-1
  mp4Infos.sort((a, b) => a.mtime - b.mtime);
  jpegInfos.sort((a, b) => a.mtime - b.mtime);

  return mp4Infos.map((mp4) => {
    let best = null;
    let bestScore = Infinity;

    for (const jpg of jpegInfos) {
      if (jpg.used) continue;
      // Compatibility hint bonus
      const isTemplate = mp4.name.includes('-template-');
      const isCustomCover = jpg.name.includes('custom-cut');
      const isKillStreak = /KillStreakAchv/i.test(mp4.name);
      const isStreakCover = /KillStreakAchv/i.test(jpg.name);
      const isLegacyKill = /-kill-/i.test(mp4.name);
      const isLegacyKillCover = /^cover-kill-/i.test(jpg.name);

      if (isTemplate && !isCustomCover) continue;
      if (!isTemplate && isCustomCover) continue;
      if (isKillStreak && jpegInfos.some((j) => !j.used && /KillStreakAchv/i.test(j.name)) && !isStreakCover) continue;
      if (isLegacyKill && jpegInfos.some((j) => !j.used && /^cover-kill-/i.test(j.name)) && !isLegacyKillCover) continue;

      const delta = jpg.mtime - mp4.mtime;
      // Prefer cover created slightly after MP4 (0..60s), else nearest timestamp
      const score = delta >= -1000 && delta <= 60000 ? Math.abs(delta) : Math.abs(delta) + 100000;
      if (score < bestScore) {
        bestScore = score;
        best = jpg;
      }
    }

    if (best) best.used = true;
    return { mp4, cover: best };
  });
}

/**
 * Parse YYYYMMDD-HHMMSS prefix from a filename if present (e.g. 20261219-143556-template-8930.mp4).
 */
function parseStampFromFilename(name) {
  const m = String(name || '').match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/);
  if (!m) return 0;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  const ms = d.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Scan historical match directories on disk not present in WonderfulDb.
 */
function scanUnindexedDiskVideos(videoDir, indexedSrcSet, snapshotMatchMeta, deletedIds, customClips) {
  const extraMatches = [];
  if (!videoDir || !fs.existsSync(videoDir)) return extraMatches;

  const customBySrc = new Map();
  for (const cc of (customClips || [])) {
    if (cc && cc.src) customBySrc.set(path.resolve(cc.src).toLowerCase(), cc);
  }

  let dirs;
  try {
    dirs = fs.readdirSync(videoDir, { withFileTypes: true });
  } catch (_) {
    return extraMatches;
  }

  for (const ent of dirs) {
    if (!ent.isDirectory() || !UUID_RE.test(ent.name)) continue;
    const matchId = ent.name;
    const matchPath = path.join(videoDir, matchId);
    let files;
    try {
      files = fs.readdirSync(matchPath);
    } catch (_) {
      continue;
    }

    const mp4s = files.filter((f) => f.toLowerCase().endsWith('.mp4'));
    if (mp4s.length === 0) continue;

    let folderBirthMs = 0;
    try {
      const dirStat = fs.statSync(matchPath);
      if (dirStat.birthtimeMs && dirStat.birthtimeMs > 946684800000) {
        folderBirthMs = Math.round(dirStat.birthtimeMs);
      }
    } catch (_) {}

    const jpegs = files.filter((f) => /\.(jpe?g|png)$/i.test(f));
    const pairs = pairMp4sWithCovers(matchPath, mp4s, jpegs);
    const videos = [];
    let inferredAgentEn = '';
    let earliestOrigMtime = Infinity;
    let earliestAnyMtime = Infinity;
    let savedMatchTimeMs = 0;

    // First pass: hero name from legacy filename & original match timestamp
    for (const { mp4 } of pairs) {
      const hm = mp4.name.match(/^\d{8}-\d{6}-([A-Za-z]+)-(\d+)-kill-/i);
      if (hm && !inferredAgentEn) inferredAgentEn = hm[1];

      const cc = customBySrc.get(path.resolve(mp4.full).toLowerCase());
      if (cc && cc.matchTimeMs && !savedMatchTimeMs) savedMatchTimeMs = cc.matchTimeMs;

      const isEditClip = mp4.name.includes('-template-') || mp4.name.includes('-custom-cut-') || Boolean(cc);
      const t = mp4.mtime;
      if (t > 0 && t < earliestAnyMtime) earliestAnyMtime = t;
      if (!isEditClip && t > 0 && t < earliestOrigMtime) earliestOrigMtime = t;
    }

    const snapMeta = snapshotMatchMeta.get(matchId);
    const agent = snapMeta ? snapMeta.agent : resolveAgent(inferredAgentEn, null);
    const map = snapMeta ? snapMeta.map : { id: '', cn: '历史战局', img: '' };
    const mode = snapMeta ? snapMeta.mode : { key: '', cn: '', icon: '' };

    // Determine true original match time (never let a newly trimmed clip drag an old match to today!)
    let matchTimeMs = 0;
    if (snapMeta && snapMeta.matches_time) {
      matchTimeMs = snapMeta.matches_time;
    } else if (savedMatchTimeMs > 0) {
      matchTimeMs = savedMatchTimeMs;
    } else if (earliestOrigMtime < Infinity) {
      matchTimeMs = Math.round(earliestOrigMtime);
    } else if (folderBirthMs > 0) {
      matchTimeMs = earliestAnyMtime < Infinity ? Math.min(folderBirthMs, Math.round(earliestAnyMtime)) : folderBirthMs;
    } else if (earliestAnyMtime < Infinity) {
      matchTimeMs = Math.round(earliestAnyMtime);
    }

    let cutIdx = 0;
    for (const { mp4, cover } of pairs) {
      const fullPath = mp4.full;
      const cc = customBySrc.get(path.resolve(fullPath).toLowerCase());
      const vid = cc ? cc.videoId : `${matchId}_${mp4.name}`;
      if (indexedSrcSet.has(fullPath.toLowerCase()) || (deletedIds && deletedIds.has(vid))) continue;

      const mtimeMs = mp4.mtime;
      const coverName = cover ? cover.name : '';
      let videoType = '击杀集锦';
      let videoName = '击杀集锦';
      let highLightType;

      const killStreakM = mp4.name.match(/--(\d+)-KillStreakAchv/i);
      const heroKillM = mp4.name.match(/^\d{8}-\d{6}-([A-Za-z]+)-(\d+)-kill-/i);

      if (cc || mp4.name.includes('-template-') || mp4.name.includes('-custom-cut-') || coverName.includes('custom-cut')) {
        cutIdx++;
        videoType = '进阶剪辑';
        videoName = (cc && cc.name) || `进阶剪辑${cutIdx}`;
      } else if (killStreakM) {
        const n = Number(killStreakM[1]);
        if (n >= 6) { videoType = '六杀时刻'; videoName = '六杀时刻'; highLightType = 10; }
        else if (n === 5) { videoType = '五杀时刻'; videoName = '五杀时刻'; highLightType = 10; }
        else if (n === 4) { videoType = '四杀时刻'; videoName = '四杀时刻'; highLightType = 6; }
        else if (n === 3) { videoType = '三杀时刻'; videoName = '三杀时刻'; highLightType = 4; }
        else { videoType = `${n}杀时刻`; videoName = `${n}杀时刻`; }
      } else if (heroKillM) {
        videoType = '击杀集锦';
        videoName = '击杀集锦';
        highLightType = 2;
      } else if (coverName.startsWith('cover-10-')) {
        videoType = '五杀时刻';
        videoName = '五杀时刻';
        highLightType = 10;
      } else if (coverName.startsWith('cover-6-')) {
        videoType = '四杀时刻';
        videoName = '四杀时刻';
        highLightType = 6;
      } else if (coverName.startsWith('cover-4-')) {
        videoType = '三杀时刻';
        videoName = '三杀时刻';
        highLightType = 4;
      } else if (coverName.startsWith('cover-2-') || coverName.startsWith('cover-kill-')) {
        videoType = '击杀集锦';
        videoName = '击杀集锦';
        highLightType = 2;
      } else {
        videoType = '击杀集锦';
        videoName = '击杀集锦';
        highLightType = 2;
      }

      const poster = (cc && cc.poster && fs.existsSync(cc.poster))
        ? cc.poster
        : (cover ? cover.full : (jpegs.length > 0 ? path.join(matchPath, jpegs[0]) : ''));
      const durationMs = readMp4DurationMsCached(fullPath, Math.round(mtimeMs));
      const classification = classifyVideo({
        video_name: videoName,
        video_type: videoType,
        video_src: fullPath,
        highLightType,
      });

      const isEditClip = classification.group === '进阶剪辑';
      const editTimeMs = (cc && cc.editTimeMs) || parseStampFromFilename(mp4.name) || Math.round(mtimeMs);
      // Keep clip's sort/date anchor tied to original matchTimeMs for edited clips so they never jump to today!
      const clipTimeMs = isEditClip ? matchTimeMs : Math.round(mtimeMs);
      const heroLabel = agent.cn && agent.cn !== '未知英雄' ? agent.cn : '';

      videos.push({
        videoId: vid,
        matchId,
        name: videoName,
        src: fullPath,
        poster,
        durationMs,
        size: mp4.stat.size,
        timeMs: clipTimeMs,
        timeStr: formatDateTime(clipTimeMs),
        editTimeStr: formatDateTime(editTimeMs),
        dateDay: formatDateDay(matchTimeMs || clipTimeMs),
        type: classification.subType,
        group: classification.group,
        isHighlight: classification.isHighlight,
        killCount: classification.killCount,
        highLightType: highLightType || null,
        roundScore: null,
        isUpload: false,
        kills: (cc && Array.isArray(cc.kills)) ? cc.kills : [],
        slogan: (cc && cc.slogan && !cc.slogan.includes('未知英雄')) ? cc.slogan : buildSlogan(heroLabel || '特工', classification, [], mp4.name),
        isHistorical: true,
        isCustomTrim: Boolean(cc),
      });
    }

    if (videos.length === 0) continue;

    // Sort videos inside match: multi-kills first, then 击杀集锦, then 进阶剪辑
    videos.sort((a, b) => {
      const rank = (v) => (v.killCount ? 10 + v.killCount : v.group === '击杀集锦' ? 5 : 1);
      return rank(b) - rank(a) || b.timeMs - a.timeMs;
    });

    const st = snapMeta && snapMeta.stats ? snapMeta.stats : null;

    extraMatches.push({
      matchId,
      timeMs: matchTimeMs,
      timeShort: formatDateShort(matchTimeMs),
      timeFull: formatDateTime(matchTimeMs),
      dateDay: formatDateDay(matchTimeMs),
      agent,
      map,
      mode,
      stats: st ? {
        kills: Number(st.kills) || 0,
        deaths: Number(st.deaths) || 0,
        assists: Number(st.assists) || 0,
        score: Number(st.score) || 0,
        hasWon: Boolean(st.has_won),
        roundsWon: Number(st.rounds_won) || 0,
        roundsLost: Number(st.rounds_lost) || 0,
      } : null,
      videos,
      isHistorical: true,
    });
  }

  flushDurationCache();
  return extraMatches;
}

/**
 * Main loader: loads all matches, videos, snapshots, and custom trimmed clips.
 */
function loadLibrary(config) {
  const videoDir = config.videoDir;
  const includeHistorical = Boolean(config.includeHistorical);
  const customClips = Array.isArray(config.customClips) ? config.customClips : [];
  const deletedIds = new Set(Array.isArray(config.deletedVideoIds) ? config.deletedVideoIds : []);
  const deletedSnapshotIds = new Set(Array.isArray(config.deletedSnapshotIds) ? config.deletedSnapshotIds : []);

  const openid = config.openid || extractOpenIdFromDir(videoDir);
  const { snapshots, matchMetaById } = loadSnapshots(videoDir, openid, deletedSnapshotIds);

  const matches = [];
  const indexedSrcSet = new Set();
  let dbFound = false;

  if (openid) {
    const dbPath = path.join(ACLOS_DB_DIR, openid);
    try {
      const db = decryptWonderfulDbFile(dbPath, openid);
      if (db) {
        dbFound = true;
        const rawList = db['key_wonderful_list_' + openid] || Object.values(db)[0] || [];
        for (const m of rawList) {
          if (!m || !Array.isArray(m.videos) || m.videos.length === 0) continue;

          const agent = resolveAgent(m.agent && m.agent.agent_name, m.career);
          const map = resolveMap(m.map, m.career);
          const mode = resolveMode(m.mode, m.stats && m.stats.mode_name, m.career);
          const stats = m.stats ? {
            kills: Number(m.stats.kills) || 0,
            deaths: Number(m.stats.deaths) || 0,
            assists: Number(m.stats.assists) || 0,
            score: Number(m.stats.score) || Number(m.career && m.career.score) || 0,
            hasWon: typeof m.stats.has_won === 'boolean' ? m.stats.has_won : (m.career ? m.career.won_match === 1 : true),
            roundsWon: Number(m.stats.rounds_won) || 0,
            roundsLost: Number(m.stats.rounds_lost) || 0,
          } : null;

          const matchTimeMs = Number(m.matches_time) || (m.gameStartTime ? Date.parse(m.gameStartTime.replace(' ', 'T')) : 0) || 0;
          const videos = [];

          for (const v of m.videos) {
            if (!v || deletedIds.has(v.video_id)) continue;
            const resolvedSrc = resolveLocalAssetPath(v.video_src, videoDir, m.matches_id);
            if (!resolvedSrc || !fs.existsSync(resolvedSrc)) continue;
            indexedSrcSet.add(resolvedSrc.toLowerCase());

            const resolvedPoster = resolveLocalAssetPath(v.video_poster, videoDir, m.matches_id);
            let fileSize = Number(v.video_size) || 0;
            try {
              fileSize = fs.statSync(resolvedSrc).size;
            } catch (_) {}

            const classification = classifyVideo(v);
            const kills = extractKillEvents(v);
            const videoTimeMs = Number(v.video_time) || matchTimeMs;

            videos.push({
              videoId: v.video_id || path.basename(resolvedSrc),
              matchId: m.matches_id,
              name: v.video_name || classification.subType,
              src: resolvedSrc,
              poster: (resolvedPoster && fs.existsSync(resolvedPoster)) ? resolvedPoster : '',
              durationMs: Number(v.video_duration) || readMp4DurationMs(resolvedSrc),
              fps: Number(v.video_fps) || 60,
              resolution: v.video_resolution || '1920x1080',
              size: fileSize,
              timeMs: matchTimeMs || videoTimeMs,
              timeStr: formatDateTime(matchTimeMs || videoTimeMs),
              editTimeStr: formatDateTime(videoTimeMs),
              dateDay: formatDateDay(matchTimeMs || videoTimeMs),
              type: classification.subType,
              group: classification.group,
              isHighlight: classification.isHighlight,
              killCount: classification.killCount,
              highLightType: v.highLightType || null,
              roundScore: typeof v.round_score === 'number' ? v.round_score : null,
              isUpload: Boolean(v.is_upload),
              kills,
              slogan: buildSlogan(agent.cn, classification, kills, v.video_id),
              isHistorical: false,
            });
          }

          // Append user-created custom trimmed clips belonging to this match & account root
          const normRoot = videoDir ? path.resolve(videoDir).toLowerCase() : '';
          for (const cc of customClips) {
            if (cc.matchId === m.matches_id && cc.src && fs.existsSync(cc.src) && !deletedIds.has(cc.videoId)) {
              const ccSrcNorm = path.resolve(cc.src).toLowerCase();
              if (normRoot && !ccSrcNorm.startsWith(normRoot + path.sep) && ccSrcNorm !== normRoot) continue;
              indexedSrcSet.add(ccSrcNorm);
              let size = cc.size || 0;
              try { size = fs.statSync(cc.src).size; } catch (_) {}
              const clipAnchorMs = cc.matchTimeMs || matchTimeMs || cc.timeMs;
              const editMs = cc.editTimeMs || cc.timeMs;
              videos.push({
                ...cc,
                size,
                timeMs: clipAnchorMs,
                timeStr: formatDateTime(clipAnchorMs),
                editTimeStr: formatDateTime(editMs),
                dateDay: formatDateDay(clipAnchorMs),
                group: '进阶剪辑',
                type: '进阶剪辑',
                isHighlight: false,
                isCustomTrim: true,
              });
            }
          }

          if (videos.length === 0) continue;

          // Sort videos inside match: highlights first, then newest
          videos.sort((a, b) => {
            if (a.isHighlight !== b.isHighlight) return a.isHighlight ? -1 : 1;
            return b.timeMs - a.timeMs;
          });

          matches.push({
            matchId: m.matches_id,
            timeMs: matchTimeMs,
            timeShort: formatDateShort(matchTimeMs),
            timeFull: formatDateTime(matchTimeMs),
            dateDay: formatDateDay(matchTimeMs),
            agent,
            map,
            mode,
            stats,
            videos,
            isHistorical: false,
          });
        }
      }
    } catch (e) {
      console.error('[db-parser] WonderfulDb parse error:', e.message);
    }
  }

  // If no DB found OR user enabled historical disk scan, scan disk folders
  if (!dbFound || includeHistorical) {
    const extra = scanUnindexedDiskVideos(videoDir, indexedSrcSet, matchMetaById, deletedIds, customClips);
    for (const em of extra) {
      // If match already exists in matches, merge videos into it
      const existing = matches.find((x) => x.matchId === em.matchId);
      if (existing) {
        existing.videos.push(...em.videos);
      } else {
        matches.push(em);
      }
    }
  }

  // Sort matches newest first
  matches.sort((a, b) => b.timeMs - a.timeMs);

  let totalVideos = 0;
  for (const m of matches) totalVideos += m.videos.length;

  return {
    openid: openid || '',
    nick: readAccountNick(openid),
    videoDir,
    dbFound,
    includeHistorical,
    totalMatches: matches.length,
    totalVideos,
    matches,
    snapshots,
    accounts: discoverAccounts(videoDir, config.extraSearchRoots),
  };
}

/**
 * Load & aggregate multiple account directories simultaneously into one unified library.
 */
function loadMultiAccountLibrary(config) {
  const rawDirs = Array.isArray(config.activeDirs) && config.activeDirs.length > 0
    ? config.activeDirs
    : (config.videoDir ? [config.videoDir] : []);

  const validDirs = [];
  const seenDirKeys = new Set();
  for (const d of rawDirs) {
    if (!d) continue;
    const resolved = path.resolve(d);
    const key = resolved.toLowerCase();
    if (seenDirKeys.has(key)) continue;
    if (!fs.existsSync(resolved)) continue;
    seenDirKeys.add(key);
    validDirs.push(resolved);
  }

  if (validDirs.length === 0) {
    return {
      multiAccount: false,
      activeDirs: [],
      activeAccounts: [],
      openid: '',
      nick: '',
      videoDir: '',
      dbFound: false,
      includeHistorical: Boolean(config.includeHistorical),
      totalMatches: 0,
      totalVideos: 0,
      matches: [],
      snapshots: [],
      accounts: discoverAccounts('', config.extraSearchRoots),
    };
  }

  const allMatches = [];
  const allSnapshots = [];
  const activeAccounts = [];
  const seenMatchIds = new Set();
  const seenSnapIds = new Set();
  let anyDbFound = false;

  validDirs.forEach((dir, accIdx) => {
    const sub = loadLibrary({ ...config, videoDir: dir, openid: '' });
    if (sub.dbFound) anyDbFound = true;

    const fullNick = sub.nick || (sub.openid ? `账号 ${sub.openid.slice(0, 8)}` : path.basename(dir));
    const shortNick = fullNick.includes('#') ? fullNick.split('#')[0] : fullNick;
    const accountKey = sub.openid || dir.toLowerCase();
    const accountMeta = {
      key: accountKey,
      colorIdx: accIdx % 4,
      openid: sub.openid || '',
      nick: fullNick,
      shortNick,
      videoDir: dir,
      matchCount: sub.totalMatches,
      videoCount: sub.totalVideos,
    };
    activeAccounts.push(accountMeta);

    for (const m of sub.matches) {
      let uid = m.matchId;
      if (seenMatchIds.has(uid)) {
        uid = `${m.matchId}_${accountKey}`;
      }
      seenMatchIds.add(uid);

      const taggedVideos = m.videos.map((v) => ({
        ...v,
        matchId: uid,
        account: accountMeta,
      }));

      allMatches.push({
        ...m,
        matchId: uid,
        rawMatchId: m.matchId,
        account: accountMeta,
        videos: taggedVideos,
      });
    }

    for (const s of sub.snapshots) {
      let sid = s.id;
      if (seenSnapIds.has(sid)) {
        sid = `${s.id}_${accountKey}`;
      }
      seenSnapIds.add(sid);
      allSnapshots.push({
        ...s,
        id: sid,
        rawId: s.id,
        account: accountMeta,
      });
    }
  });

  allMatches.sort((a, b) => b.timeMs - a.timeMs);
  allSnapshots.sort((a, b) => b.timeMs - a.timeMs);

  let totalVideos = 0;
  for (const m of allMatches) totalVideos += m.videos.length;

  // Merge discovered accounts across all active dirs + extra roots
  const discoveredMap = new Map();
  const extraRoots = [...(config.extraSearchRoots || []), ...validDirs];
  for (const acc of discoverAccounts(validDirs[0], extraRoots)) {
    discoveredMap.set(path.resolve(acc.videoDir).toLowerCase(), acc);
  }

  return {
    multiAccount: activeAccounts.length > 1,
    activeDirs: validDirs,
    activeAccounts,
    openid: activeAccounts.length === 1 ? activeAccounts[0].openid : '',
    nick: activeAccounts.length === 1 ? activeAccounts[0].nick : `全部 ${activeAccounts.length} 个账号`,
    videoDir: validDirs[0],
    dbFound: anyDbFound,
    includeHistorical: Boolean(config.includeHistorical),
    totalMatches: allMatches.length,
    totalVideos,
    matches: allMatches,
    snapshots: allSnapshots,
    accounts: [...discoveredMap.values()],
  };
}

module.exports = {
  ACLOS_DB_DIR,
  extractOpenIdFromDir,
  loadLibrary,
  loadMultiAccountLibrary,
  calcDirSizeBytes,
  readMp4DurationMs,
  discoverAccounts,
  inspectDirectoryForAccounts,
};

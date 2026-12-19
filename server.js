const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const { spawn, execFile } = require('child_process');
const {
  loadLibrary,
  loadMultiAccountLibrary,
  calcDirSizeBytes,
  readMp4DurationMs,
  discoverAccounts,
  inspectDirectoryForAccounts,
} = require('./db-parser');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PORT = Number(process.env.PORT) || 17420;
const HOST = '127.0.0.1';
const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const CONFIG_PATH = path.join(APP_DIR, 'app-config.json');
const ASSET_CACHE_DIR = path.join(APP_DIR, 'asset-cache');

function detectFfmpeg(configured) {
  if (configured && fs.existsSync(configured)) return configured;
  // 1. Check bundled ffmpeg.exe in app directory (great for portable sharing!)
  for (const local of [path.join(APP_DIR, 'ffmpeg.exe'), path.join(APP_DIR, 'bin', 'ffmpeg.exe')]) {
    if (fs.existsSync(local)) return local;
  }
  // 2. Check common Valorant install paths across drives C:..H:
  const drives = ['C:', 'D:', 'E:', 'F:', 'G:', 'H:'];
  const rels = [
    'Program Files (x86)\\Tencent Games\\VALORANT\\ACLOS\\Cross\\recorder-release\\ffmpeg.exe',
    'Program Files\\Tencent Games\\VALORANT\\ACLOS\\Cross\\recorder-release\\ffmpeg.exe',
    'Tencent Games\\VALORANT\\ACLOS\\Cross\\recorder-release\\ffmpeg.exe',
    'WeGameApps\\无畏契约\\ACLOS\\Cross\\recorder-release\\ffmpeg.exe',
    'VALORANT\\ACLOS\\Cross\\recorder-release\\ffmpeg.exe',
  ];
  for (const d of drives) {
    for (const r of rels) {
      const p = path.join(d + '\\', r);
      if (fs.existsSync(p)) return p;
    }
  }
  // 3. Check system PATH
  const pathEnv = (process.env.PATH || '').split(path.delimiter);
  for (const dir of pathEnv) {
    if (!dir) continue;
    const p = path.join(dir, 'ffmpeg.exe');
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function extractSmbShareRoot(uncPath) {
  const m = String(uncPath || '').trim().match(/^(\\\\[^\\\/]+\\[^\\\/]+)/);
  return m ? m[1] : '';
}

function connectSmbShare(uncPath, username, password, persist = true) {
  return new Promise((resolve, reject) => {
    const shareRoot = extractSmbShareRoot(uncPath);
    if (!shareRoot) return reject(new Error('SMB 路径格式不正确，应类似 \\\\192.168.1.10\\共享名\\...'));
    const host = shareRoot.replace(/^\\\\/, '').split('\\')[0];

    const runNetUse = () => {
      const args = ['use', shareRoot];
      if (password) args.push(password);
      if (username) args.push(`/user:${username}`);
      args.push(persist ? '/persistent:yes' : '/persistent:no');

      execFile('net.exe', args, { encoding: 'utf8' }, (err, _out, stderr) => {
        if (err) {
          // If an existing session conflicts (error 1219), clear that share first and retry once
          execFile('net.exe', ['use', shareRoot, '/delete', '/y'], () => {
            execFile('net.exe', args, { encoding: 'utf8' }, (err2, _out2, stderr2) => {
              if (err2) return reject(new Error((stderr2 || stderr || err2.message || 'SMB 登录失败').trim()));
              resolve();
            });
          });
          return;
        }
        resolve();
      });
    };

    if (persist && username && password && host) {
      execFile('cmdkey.exe', [`/add:${host}`, `/user:${username}`, `/pass:${password}`], () => runNetUse());
    } else {
      runNetUse();
    }
  });
}

let autoSelectedAccount = null;

function loadConfig() {
  const defaults = {
    videoDir: '',
    activeDirs: [],
    includeHistorical: true,
    ffmpegPath: '',
    onboardingCompleted: false,
    extraSearchRoots: [],
    deletedVideoIds: [],
    deletedSnapshotIds: [],
    customClips: [],
    favorites: {},
  };
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      const merged = { ...defaults, ...saved };
      const savedActive = Array.isArray(merged.activeDirs)
        ? merged.activeDirs.filter((d) => typeof d === 'string' && d.trim() && fs.existsSync(d.trim()))
        : [];
      if (savedActive.length > 0) {
        merged.activeDirs = savedActive;
        merged.videoDir = savedActive[0];
        merged.onboardingCompleted = true;
      } else if (merged.videoDir && fs.existsSync(merged.videoDir)) {
        merged.activeDirs = [merged.videoDir];
        merged.onboardingCompleted = true;
      }
      return merged;
    }
  } catch (e) {
    console.error('[config] load error:', e.message);
  }

  // First run (no app-config.json): auto-discover local Valorant accounts
  const detected = discoverAccounts('');
  if (detected.length === 1) {
    defaults.videoDir = detected[0].videoDir;
    defaults.activeDirs = [detected[0].videoDir];
    defaults.onboardingCompleted = true;
    autoSelectedAccount = detected[0];
    saveConfig(defaults);
  }
  return defaults;
}

function getActiveDirs() {
  const list = Array.isArray(config.activeDirs) && config.activeDirs.length > 0
    ? config.activeDirs
    : (config.videoDir ? [config.videoDir] : []);
  const out = [];
  const seen = new Set();
  for (const d of list) {
    if (!d) continue;
    const resolved = path.resolve(d);
    const key = resolved.toLowerCase();
    if (!seen.has(key) && fs.existsSync(resolved)) {
      seen.add(key);
      out.push(resolved);
    }
  }
  return out;
}

function needsOnboarding() {
  return !config.onboardingCompleted || getActiveDirs().length === 0;
}

function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (e) {
    console.error('[config] save error:', e.message);
  }
}

let config = loadConfig();
let cachedLibrary = null;
let cachedStorageInfo = null;
let storageCalcInProgress = false;
let knownLibraryPaths = new Set();

function rebuildKnownPaths(lib) {
  const s = new Set();
  if (!lib) return s;
  for (const m of (lib.matches || [])) {
    for (const v of (m.videos || [])) {
      if (v.src) s.add(path.resolve(v.src).toLowerCase());
      if (v.poster) s.add(path.resolve(v.poster).toLowerCase());
    }
  }
  for (const sn of (lib.snapshots || [])) {
    if (sn.src) s.add(path.resolve(sn.src).toLowerCase());
    if (sn.thumb) s.add(path.resolve(sn.thumb).toLowerCase());
  }
  return s;
}

function getExtraAccountRoots(lib) {
  const roots = new Set();
  for (const d of getActiveDirs()) {
    roots.add(path.resolve(d).toLowerCase());
  }
  if (!lib) return [...roots];
  for (const m of (lib.matches || [])) {
    for (const v of (m.videos || [])) {
      if (!v.src) continue;
      const parent = path.dirname(path.dirname(path.resolve(v.src)));
      if (/^wonderfulvideos\d+$/i.test(path.basename(parent)) && fs.existsSync(parent)) {
        roots.add(parent.toLowerCase());
      }
    }
  }
  return [...roots];
}

function calcStorageBreakdown(dirPath, lib = null) {
  const res = { totalBytes: 0, videoBytes: 0, coverSnapBytes: 0, otherBytes: 0, mp4Count: 0 };
  const roots = getExtraAccountRoots(lib || cachedLibrary);
  if (roots.length === 0 && dirPath && fs.existsSync(dirPath)) {
    roots.push(path.resolve(dirPath));
  }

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
          const sz = fs.statSync(full).size;
          const ext = path.extname(ent.name).toLowerCase();
          res.totalBytes += sz;
          if (ext === '.mp4') {
            res.videoBytes += sz;
            res.mp4Count++;
          } else if (ext === '.jpeg' || ext === '.jpg' || ext === '.png') {
            res.coverSnapBytes += sz;
          } else {
            res.otherBytes += sz;
          }
        } catch (_) {}
      }
    }
  }
  for (const r of roots) {
    if (fs.existsSync(r)) walk(r);
  }
  return res;
}

function applyFavoritesToLibrary(lib) {
  if (!lib) return lib;
  const favMap = (config.favorites && typeof config.favorites === 'object') ? config.favorites : {};
  let totalFavoriteVideos = 0;
  let totalFavoriteSnapshots = 0;

  for (const m of (lib.matches || [])) {
    for (const v of (m.videos || [])) {
      const entry = favMap[v.videoId];
      if (entry) {
        v.isFavorited = true;
        v.favoritedAt = Number(entry.favoritedAt) || 0;
        v.favoriteNote = typeof entry.note === 'string' ? entry.note : '';
        totalFavoriteVideos++;
      } else {
        v.isFavorited = false;
        v.favoritedAt = 0;
        v.favoriteNote = '';
      }
    }
  }

  for (const s of (lib.snapshots || [])) {
    const entry = favMap[`snap:${s.id}`];
    if (entry) {
      s.isFavorited = true;
      s.favoritedAt = Number(entry.favoritedAt) || 0;
      s.favoriteNote = typeof entry.note === 'string' ? entry.note : '';
      totalFavoriteSnapshots++;
    } else {
      s.isFavorited = false;
      s.favoritedAt = 0;
      s.favoriteNote = '';
    }
  }

  lib.totalFavoriteVideos = totalFavoriteVideos;
  lib.totalFavoriteSnapshots = totalFavoriteSnapshots;
  lib.totalFavorites = totalFavoriteVideos + totalFavoriteSnapshots;
  return lib;
}

function getLibrary(forceReload = false) {
  if (!cachedLibrary || forceReload) {
    cachedLibrary = loadMultiAccountLibrary({ ...config, activeDirs: getActiveDirs() });
    applyFavoritesToLibrary(cachedLibrary);
    knownLibraryPaths = rebuildKnownPaths(cachedLibrary);
    if (forceReload) {
      cachedStorageInfo = null;
    }
  }
  return cachedLibrary;
}

function ensureStorageAsync(force = false) {
  if (!force && (cachedStorageInfo !== null || storageCalcInProgress)) return;
  storageCalcInProgress = true;
  setImmediate(() => {
    try {
      cachedStorageInfo = calcStorageBreakdown(config.videoDir);
    } catch (_) {
      cachedStorageInfo = { totalBytes: 0, videoBytes: 0, coverSnapBytes: 0, otherBytes: 0, mp4Count: 0 };
    } finally {
      storageCalcInProgress = false;
    }
  });
}

function findVideoById(videoId) {
  const lib = getLibrary(false);
  for (const m of lib.matches) {
    for (const v of m.videos) {
      if (v.videoId === videoId) return { match: m, video: v };
    }
  }
  return null;
}

function findSnapshotById(snapshotId) {
  const lib = getLibrary(false);
  return (lib.snapshots || []).find((s) => s.id === snapshotId) || null;
}

function isAllowedLocalFile(targetPath) {
  if (!targetPath) return false;
  const resolved = path.resolve(targetPath);
  const resolvedLower = resolved.toLowerCase();
  if (knownLibraryPaths.has(resolvedLower)) return true;

  for (const d of getActiveDirs()) {
    const videoRoot = path.resolve(d);
    const parentRoot = path.dirname(videoRoot);
    if (resolvedLower.startsWith(videoRoot.toLowerCase())) return true;
    if (
      path.basename(parentRoot).toLowerCase() === 'valorant' &&
      resolvedLower.startsWith(parentRoot.toLowerCase())
    ) {
      return true;
    }
  }
  // Allow ACLOS default highlight folder if user previously recorded there
  if (resolvedLower.includes('\\wonderfulvideos') && /\.(mp4|jpe?g|png|webp)$/i.test(resolvedLower)) {
    return true;
  }
  return false;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function serveStaticFile(res, filePath) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime });
  fs.createReadStream(filePath).pipe(res);
}

function serveLocalMedia(req, res, filePath) {
  if (!isAllowedLocalFile(filePath) || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('File not found');
    return;
  }
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  const total = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : Math.min(start + 4 * 1024 * 1024 - 1, total - 1);
    if (Number.isNaN(start) || start >= total || end >= total || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': mime,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': total,
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
      'Cache-Control': ext === '.mp4' ? 'no-cache' : 'public, max-age=86400',
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

/**
 * Proxy & locally cache Valorant official hero/map/mode PNG assets from gtimg.cn.
 * Checks: 1) local ./asset-cache/, 2) Tencent's own local base64 cache in <videoDir>/edit/, 3) HTTPS fetch.
 */
function serveRemoteAsset(res, remoteUrl) {
  if (!remoteUrl || !/^https:\/\/(game\.gtimg\.cn|mval\.qpic\.cn|mlol-\d+\.qpic\.cn)\//i.test(remoteUrl)) {
    res.writeHead(400);
    res.end('Invalid asset URL');
    return;
  }

  if (!fs.existsSync(ASSET_CACHE_DIR)) {
    fs.mkdirSync(ASSET_CACHE_DIR, { recursive: true });
  }
  const hash = crypto.createHash('md5').update(remoteUrl).digest('hex');
  const ext = path.extname(new URL(remoteUrl).pathname).toLowerCase() || '.png';
  const cachePath = path.join(ASSET_CACHE_DIR, hash + ext);

  if (fs.existsSync(cachePath)) {
    res.writeHead(200, {
      'Content-Type': MIME_MAP[ext] || 'image/png',
      'Cache-Control': 'public, max-age=604800',
    });
    fs.createReadStream(cachePath).pipe(res);
    return;
  }

  // Check Tencent's own base64-named local cache inside <videoDir>/edit/
  try {
    if (config.videoDir) {
      const b64 = Buffer.from(remoteUrl, 'utf8').toString('base64').replace(/\//g, '_');
      const editCache = path.join(config.videoDir, 'edit', b64 + '.png');
      if (fs.existsSync(editCache)) {
        fs.copyFileSync(editCache, cachePath);
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'public, max-age=604800',
        });
        fs.createReadStream(cachePath).pipe(res);
        return;
      }
    }
  } catch (_) {}

  // Fetch from HTTPS and cache
  const reqOut = https.get(remoteUrl, { timeout: 8000 }, (upRes) => {
    if (upRes.statusCode !== 200) {
      res.writeHead(upRes.statusCode || 502);
      res.end();
      upRes.resume();
      return;
    }
    const chunks = [];
    upRes.on('data', (c) => chunks.push(c));
    upRes.on('end', () => {
      const buf = Buffer.concat(chunks);
      try { fs.writeFileSync(cachePath, buf); } catch (_) {}
      res.writeHead(200, {
        'Content-Type': upRes.headers['content-type'] || MIME_MAP[ext] || 'image/png',
        'Cache-Control': 'public, max-age=604800',
      });
      res.end(buf);
    });
  });
  reqOut.on('error', () => {
    res.writeHead(502);
    res.end();
  });
  reqOut.on('timeout', () => {
    reqOut.destroy();
    res.writeHead(504);
    res.end();
  });
}

function openFileInExplorer(filePath) {
  return new Promise((resolve, reject) => {
    if (!filePath || !fs.existsSync(filePath)) {
      return reject(new Error('文件不存在'));
    }
    const child = spawn('explorer.exe', ['/select,', path.resolve(filePath)], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    resolve();
  });
}

function openFolderInExplorer(dirPath) {
  return new Promise((resolve, reject) => {
    if (!dirPath || !fs.existsSync(dirPath)) {
      return reject(new Error('目录不存在'));
    }
    const child = spawn('explorer.exe', [path.resolve(dirPath)], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    resolve();
  });
}

function moveToRecycleBin(filePath, isDir = false) {
  return new Promise((resolve, reject) => {
    if (!filePath || !fs.existsSync(filePath)) return resolve();
    const escaped = path.resolve(filePath).replace(/'/g, "''");
    const method = isDir ? 'DeleteDirectory' : 'DeleteFile';
    const ps = `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${method}('${escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], (err) => {
      if (err) {
        try {
          if (isDir) fs.rmdirSync(filePath, { recursive: true });
          else fs.unlinkSync(filePath);
          resolve();
        } catch (e2) {
          reject(e2);
        }
      } else {
        resolve();
      }
    });
  });
}

function pickFolderDialog(initialDir) {
  return new Promise((resolve) => {
    const escaped = (initialDir || '').replace(/'/g, "''");
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '选择无畏时刻视频目录 (如 wonderfulVideos...)'
$dlg.SelectedPath = '${escaped}'
$dlg.ShowNewFolderButton = $false
$top = New-Object System.Windows.Forms.Form
$top.TopMost = $true
$res = $dlg.ShowDialog($top)
$top.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', ps],
      { encoding: 'utf8' },
      (err, stdout) => {
        if (err) return resolve('');
        resolve((stdout || '').trim());
      },
    );
  });
}

function runFfmpegSegments(ffmpegPath, inputPath, outputPath, segments, posterPath) {
  return new Promise((resolve, reject) => {
    const valid = segments
      .map((s) => ({
        start: Math.max(0, Number(s.startSec) || 0),
        end: Math.max(0, Number(s.endSec) || 0),
      }))
      .filter((s) => s.end - s.start >= 0.2);

    if (valid.length === 0) return reject(new Error('没有有效的剪辑片段'));

    const totalDur = valid.reduce((a, s) => a + (s.end - s.start), 0);

    function capturePoster() {
      const thumbSec = Math.min(totalDur * 0.4, 1.0);
      const pArgs = [
        '-ss', thumbSec.toFixed(3),
        '-i', outputPath,
        '-frames:v', '1',
        '-q:v', '3',
        '-y',
        posterPath,
      ];
      execFile(ffmpegPath, pArgs, () => resolve());
    }

    if (valid.length === 1) {
      const seg = valid[0];
      const dur = seg.end - seg.start;
      const args = [
        '-ss', seg.start.toFixed(3),
        '-i', inputPath,
        '-t', dur.toFixed(3),
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '20',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-movflags', '+faststart',
        '-y',
        outputPath,
      ];
      execFile(ffmpegPath, args, { maxBuffer: 10 * 1024 * 1024 }, (err, _o, stderr) => {
        if (!err) return capturePoster();
        const copyArgs = [
          '-ss', seg.start.toFixed(3),
          '-i', inputPath,
          '-t', dur.toFixed(3),
          '-c', 'copy',
          '-avoid_negative_ts', 'make_zero',
          '-y',
          outputPath,
        ];
        execFile(ffmpegPath, copyArgs, { maxBuffer: 10 * 1024 * 1024 }, (err2, _o2, stderr2) => {
          if (err2) return reject(new Error(stderr2 || stderr || err2.message));
          capturePoster();
        });
      });
      return;
    }

    // Multiple segments: build FFmpeg filter_complex concat
    const inputArgs = [];
    const filterParts = [];
    const concatInputs = [];
    valid.forEach((seg, idx) => {
      const dur = seg.end - seg.start;
      inputArgs.push('-ss', seg.start.toFixed(3), '-t', dur.toFixed(3), '-i', inputPath);
      filterParts.push(`[${idx}:v]setpts=PTS-STARTPTS[v${idx}]`);
      filterParts.push(`[${idx}:a]asetpts=PTS-STARTPTS[a${idx}]`);
      concatInputs.push(`[v${idx}][a${idx}]`);
    });
    const filterComplex = `${filterParts.join(';')};${concatInputs.join('')}concat=n=${valid.length}:v=1:a=1[vout][aout]`;

    const tryEncoders = ['h264_nvenc', 'libx264', 'h264_qsv', 'mpeg4'];
    function runWithEncoder(encIdx) {
      const vcodec = tryEncoders[encIdx];
      const args = [
        ...inputArgs,
        '-filter_complex', filterComplex,
        '-map', '[vout]',
        '-map', '[aout]',
        '-c:v', vcodec,
        ...(vcodec === 'h264_nvenc' ? ['-b:v', '8M'] : vcodec === 'libx264' ? ['-preset', 'fast', '-crf', '20'] : ['-q:v', '3']),
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-movflags', '+faststart',
        '-y',
        outputPath,
      ];
      execFile(ffmpegPath, args, { maxBuffer: 20 * 1024 * 1024 }, (err, _o, stderr) => {
        if (!err) return capturePoster();
        if (encIdx + 1 < tryEncoders.length) {
          return runWithEncoder(encIdx + 1);
        }
        reject(new Error(stderr || err.message));
      });
    }
    runWithEncoder(0);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = parsedUrl.pathname;

    // API routes
    if (pathname === '/api/discover' && req.method === 'GET') {
      const activeDirs = getActiveDirs();
      const accounts = discoverAccounts(activeDirs[0] || '', [...(config.extraSearchRoots || []), ...activeDirs]);
      return sendJson(res, 200, {
        needsOnboarding: needsOnboarding(),
        accounts,
        currentVideoDir: activeDirs[0] || '',
        activeDirs,
        ffmpegPath: detectFfmpeg(config.ffmpegPath),
      });
    }

    if (pathname === '/api/library' && req.method === 'GET') {
      if (needsOnboarding()) {
        const accounts = discoverAccounts('', config.extraSearchRoots);
        return sendJson(res, 200, {
          needsOnboarding: true,
          accounts,
          videoDir: '',
          totalMatches: 0,
          totalVideos: 0,
          matches: [],
          snapshots: [],
          storageBytes: 0,
          storageInfo: null,
          ffmpegPath: detectFfmpeg(config.ffmpegPath),
        });
      }
      const lib = getLibrary(false);
      ensureStorageAsync(false);
      const justAutoSelected = autoSelectedAccount;
      autoSelectedAccount = null;
      return sendJson(res, 200, {
        ...lib,
        needsOnboarding: false,
        autoSelectedAccount: justAutoSelected,
        storageBytes: cachedStorageInfo ? cachedStorageInfo.totalBytes : null,
        storageInfo: cachedStorageInfo,
        ffmpegPath: detectFfmpeg(config.ffmpegPath),
      });
    }

    if (pathname === '/api/storage' && req.method === 'GET') {
      if (needsOnboarding()) {
        return sendJson(res, 200, { storageBytes: 0, storageInfo: null });
      }
      const force = parsedUrl.searchParams.get('force') === '1';
      if (force || cachedStorageInfo === null) {
        cachedStorageInfo = calcStorageBreakdown(config.videoDir);
      }
      return sendJson(res, 200, {
        storageBytes: cachedStorageInfo.totalBytes,
        storageInfo: cachedStorageInfo,
      });
    }

    if (pathname === '/api/refresh' && req.method === 'POST') {
      if (needsOnboarding()) {
        return sendJson(res, 200, {
          needsOnboarding: true,
          accounts: discoverAccounts(''),
          matches: [],
          snapshots: [],
          totalMatches: 0,
          totalVideos: 0,
        });
      }
      const lib = getLibrary(true);
      cachedStorageInfo = calcStorageBreakdown(config.videoDir);
      return sendJson(res, 200, {
        ...lib,
        needsOnboarding: false,
        storageBytes: cachedStorageInfo.totalBytes,
        storageInfo: cachedStorageInfo,
        ffmpegPath: detectFfmpeg(config.ffmpegPath),
      });
    }

    if (pathname === '/api/smb-connect' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const smbPath = String(body.path || '').trim().replace(/[\\/]+$/, '');
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const persist = body.persist !== false;
      if (!smbPath.startsWith('\\\\')) {
        return sendJson(res, 400, { error: '请输入有效的 SMB 路径（以 \\\\ 开头）' });
      }
      await connectSmbShare(smbPath, username, password, persist);
      if (!fs.existsSync(smbPath)) {
        return sendJson(res, 400, { error: `已连接共享，但子目录不存在: ${smbPath}` });
      }
      return sendJson(res, 200, { ok: true, path: smbPath });
    }

    if (pathname === '/api/settings' && req.method === 'POST') {
      const body = await readJsonBody(req);

      // Multi-account activeDirs update
      if (Array.isArray(body.activeDirs)) {
        const cleaned = [];
        const seen = new Set();
        for (const raw of body.activeDirs) {
          if (typeof raw !== 'string' || !raw.trim()) continue;
          const norm = path.resolve(raw.trim().replace(/[\\/]+$/, ''));
          const key = norm.toLowerCase();
          if (seen.has(key)) continue;
          if (!fs.existsSync(norm)) continue;
          seen.add(key);
          cleaned.push(norm);
        }
        if (cleaned.length === 0) {
          return sendJson(res, 400, { error: '请至少保留 1 个有效的视频目录' });
        }
        config.activeDirs = cleaned;
        config.videoDir = cleaned[0];
        config.onboardingCompleted = true;
      }

      if (typeof body.videoDir === 'string' && body.videoDir.trim()) {
        let nextDir = body.videoDir.trim().replace(/[\\/]+$/, '');
        if (!fs.existsSync(nextDir)) {
          if (nextDir.startsWith('\\\\')) {
            return sendJson(res, 200, {
              needSmbAuth: true,
              smbPath: nextDir,
              error: '无法直接访问该 SMB 路径，请输入共享账号密码进行连接',
            });
          }
          return sendJson(res, 400, { error: `目录不存在或无法访问: ${nextDir}` });
        }

        // Smart parent-directory support: if user picked a parent folder containing wonderfulVideos* subfolders
        if (!/^wonderfulvideos\d+$/i.test(path.basename(nextDir))) {
          const nested = inspectDirectoryForAccounts(nextDir);
          if (nested.length === 1) {
            nextDir = nested[0].videoDir;
          } else if (nested.length > 1) {
            config.extraSearchRoots = Array.isArray(config.extraSearchRoots) ? config.extraSearchRoots : [];
            if (!config.extraSearchRoots.some((r) => r.toLowerCase() === nextDir.toLowerCase())) {
              config.extraSearchRoots.push(nextDir);
              saveConfig(config);
            }
            return sendJson(res, 200, {
              pickAccount: true,
              parentDir: nextDir,
              activeDirs: getActiveDirs(),
              accounts: discoverAccounts(config.videoDir, [...config.extraSearchRoots, ...getActiveDirs()]),
              ffmpegPath: detectFfmpeg(config.ffmpegPath),
            });
          }
        }

        const parentOfNext = path.dirname(nextDir);
        if (nextDir.startsWith('\\\\') || !config.extraSearchRoots?.some((r) => r.toLowerCase() === parentOfNext.toLowerCase())) {
          config.extraSearchRoots = Array.isArray(config.extraSearchRoots) ? config.extraSearchRoots : [];
          const rootToSave = /^wonderfulvideos\d+$/i.test(path.basename(nextDir)) ? parentOfNext : nextDir;
          if (rootToSave && !config.extraSearchRoots.some((r) => r.toLowerCase() === rootToSave.toLowerCase())) {
            config.extraSearchRoots.push(rootToSave);
          }
        }

        const resolvedNext = path.resolve(nextDir);
        if (body.append) {
          const cur = getActiveDirs();
          if (!cur.some((d) => d.toLowerCase() === resolvedNext.toLowerCase())) {
            cur.push(resolvedNext);
          }
          config.activeDirs = cur;
          config.videoDir = cur[0];
        } else {
          config.activeDirs = [resolvedNext];
          config.videoDir = resolvedNext;
        }
        config.onboardingCompleted = true;
      }
      if (typeof body.includeHistorical === 'boolean') {
        config.includeHistorical = body.includeHistorical;
      }
      if (typeof body.ffmpegPath === 'string') {
        config.ffmpegPath = body.ffmpegPath.trim();
      }
      saveConfig(config);
      const lib = getLibrary(true);
      cachedStorageInfo = calcStorageBreakdown(config.videoDir, lib);
      return sendJson(res, 200, {
        ...lib,
        needsOnboarding: false,
        storageBytes: cachedStorageInfo.totalBytes,
        storageInfo: cachedStorageInfo,
        ffmpegPath: detectFfmpeg(config.ffmpegPath),
      });
    }

    if (pathname === '/api/pick-folder' && req.method === 'POST') {
      const selected = await pickFolderDialog(config.videoDir);
      return sendJson(res, 200, { path: selected });
    }

    if (pathname === '/api/open-file' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const target = body.path || (body.videoId ? (findVideoById(body.videoId)?.video?.src) : '');
      if (!target || !isAllowedLocalFile(target)) {
        return sendJson(res, 400, { error: '无效的文件路径' });
      }
      await openFileInExplorer(target);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/open-folder' && req.method === 'POST') {
      const dirs = getActiveDirs();
      let folderToOpen = dirs[0] || config.videoDir;
      if (dirs.length > 1) {
        const parents = new Set(dirs.map((d) => path.dirname(d).toLowerCase()));
        if (parents.size === 1) folderToOpen = path.dirname(dirs[0]);
      }
      await openFolderInExplorer(folderToOpen);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/favorites/toggle' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const kind = body.kind === 'snapshot' ? 'snapshot' : 'video';
      const rawId = String(body.id || body.snapshotId || body.videoId || '').trim();
      if (!rawId) return sendJson(res, 400, { error: '缺少目标 ID' });
      const favKey = kind === 'snapshot' ? `snap:${rawId}` : rawId;
      config.favorites = (config.favorites && typeof config.favorites === 'object') ? config.favorites : {};
      const existing = config.favorites[favKey];
      const nextState = typeof body.favorited === 'boolean' ? body.favorited : !existing;
      if (nextState) {
        config.favorites[favKey] = {
          favoritedAt: existing ? existing.favoritedAt : Date.now(),
          note: typeof body.note === 'string' ? body.note.trim().slice(0, 120) : ((existing && existing.note) || ''),
        };
      } else {
        delete config.favorites[favKey];
      }
      saveConfig(config);
      const lib = getLibrary(false);
      applyFavoritesToLibrary(lib);
      const cur = config.favorites[favKey];
      return sendJson(res, 200, {
        ok: true,
        kind,
        id: rawId,
        videoId: kind === 'video' ? rawId : undefined,
        isFavorited: Boolean(cur),
        favoritedAt: cur ? cur.favoritedAt : 0,
        favoriteNote: cur ? cur.note : '',
        totalFavorites: lib.totalFavorites || 0,
      });
    }

    if (pathname === '/api/favorites/batch' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const favKeys = [];
      if (Array.isArray(body.items)) {
        for (const it of body.items) {
          if (!it || !it.id) continue;
          favKeys.push(it.kind === 'snapshot' ? `snap:${it.id}` : String(it.id));
        }
      } else if (Array.isArray(body.videoIds)) {
        for (const vid of body.videoIds) {
          if (vid) favKeys.push(String(vid));
        }
      }
      if (favKeys.length === 0) return sendJson(res, 400, { error: '缺少目标列表' });
      const favorited = body.favorited !== false;
      config.favorites = (config.favorites && typeof config.favorites === 'object') ? config.favorites : {};
      const now = Date.now();
      let changed = 0;
      for (const k of favKeys) {
        if (favorited) {
          if (!config.favorites[k]) {
            config.favorites[k] = { favoritedAt: now, note: '' };
            changed++;
          }
        } else if (config.favorites[k]) {
          delete config.favorites[k];
          changed++;
        }
      }
      saveConfig(config);
      const lib = getLibrary(false);
      applyFavoritesToLibrary(lib);
      return sendJson(res, 200, {
        ok: true,
        favorited,
        changed,
        totalFavorites: lib.totalFavorites || 0,
      });
    }

    if (pathname === '/api/favorites/note' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const kind = body.kind === 'snapshot' ? 'snapshot' : 'video';
      const rawId = String(body.id || body.snapshotId || body.videoId || '').trim();
      if (!rawId) return sendJson(res, 400, { error: '缺少目标 ID' });
      const favKey = kind === 'snapshot' ? `snap:${rawId}` : rawId;
      const note = String(body.note || '').trim().slice(0, 120);
      config.favorites = (config.favorites && typeof config.favorites === 'object') ? config.favorites : {};
      const existing = config.favorites[favKey];
      config.favorites[favKey] = {
        favoritedAt: existing ? existing.favoritedAt : Date.now(),
        note,
      };
      saveConfig(config);
      const lib = getLibrary(false);
      applyFavoritesToLibrary(lib);
      return sendJson(res, 200, {
        ok: true,
        kind,
        id: rawId,
        favoriteNote: note,
        totalFavorites: lib.totalFavorites || 0,
      });
    }

    if (pathname === '/api/delete-snapshot' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body.snapshotIds) ? body.snapshotIds : (body.snapshotId ? [body.snapshotId] : []);
      if (ids.length === 0) return sendJson(res, 400, { error: '缺少 snapshotId' });

      config.deletedSnapshotIds = Array.isArray(config.deletedSnapshotIds) ? config.deletedSnapshotIds : [];
      const deleted = [];

      for (const sid of ids) {
        const snap = findSnapshotById(sid);
        if (!snap) continue;
        if (snap.src && isAllowedLocalFile(snap.src) && fs.existsSync(snap.src)) {
          await moveToRecycleBin(snap.src, false).catch(() => {});
        }
        if (snap.thumb && snap.thumb !== snap.src && isAllowedLocalFile(snap.thumb) && fs.existsSync(snap.thumb)) {
          await moveToRecycleBin(snap.thumb, false).catch(() => {});
        }
        const rawId = snap.rawId || snap.id;
        if (!config.deletedSnapshotIds.includes(rawId)) config.deletedSnapshotIds.push(rawId);
        if (!config.deletedSnapshotIds.includes(snap.id)) config.deletedSnapshotIds.push(snap.id);
        if (config.favorites && config.favorites[`snap:${snap.id}`]) {
          delete config.favorites[`snap:${snap.id}`];
        }
        deleted.push(snap.id);
      }

      saveConfig(config);
      const lib = getLibrary(true);
      cachedStorageInfo = calcStorageBreakdown(config.videoDir, lib);
      return sendJson(res, 200, {
        ok: true,
        deleted,
        library: lib,
        storageBytes: cachedStorageInfo.totalBytes,
        storageInfo: cachedStorageInfo,
      });
    }

    if (pathname === '/api/delete-video' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body.videoIds) ? body.videoIds : (body.videoId ? [body.videoId] : []);
      if (ids.length === 0) return sendJson(res, 400, { error: '缺少 videoId' });

      const deleted = [];
      const touchedMatchDirs = new Set();
      const deletedFolders = [];

      for (const vid of ids) {
        const found = findVideoById(vid);
        if (!found) continue;
        const { match, video } = found;
        const matchDir = video.src ? path.dirname(video.src) : '';
        if (matchDir) touchedMatchDirs.add(matchDir);

        // Delete video file to Recycle Bin
        if (video.src && isAllowedLocalFile(video.src) && fs.existsSync(video.src)) {
          await moveToRecycleBin(video.src, false);
        }

        // Also delete paired cover image if no other remaining video in this match uses it
        if (video.poster && isAllowedLocalFile(video.poster) && fs.existsSync(video.poster)) {
          const posterNorm = path.resolve(video.poster).toLowerCase();
          const shared = match.videos.some(
            (other) => other.videoId !== vid && !ids.includes(other.videoId) && other.poster && path.resolve(other.poster).toLowerCase() === posterNorm,
          );
          if (!shared) {
            await moveToRecycleBin(video.poster, false).catch(() => {});
          }
        }

        if (!config.deletedVideoIds.includes(vid)) {
          config.deletedVideoIds.push(vid);
        }
        config.customClips = (config.customClips || []).filter((c) => c.videoId !== vid);
        if (config.favorites && config.favorites[vid]) {
          delete config.favorites[vid];
        }
        deleted.push(vid);
      }

      // If a match UUID folder has 0 .mp4 files left, move the entire folder (including leftover cover/jpeg) to Recycle Bin
      const activeRootNorms = new Set(getActiveDirs().map((d) => path.resolve(d).toLowerCase()));
      for (const dirPath of touchedMatchDirs) {
        if (!fs.existsSync(dirPath)) continue;
        const resolved = path.resolve(dirPath);
        const parentDir = path.dirname(resolved);
        const parentNorm = parentDir.toLowerCase();
        const parentBase = path.basename(parentDir);
        const baseName = path.basename(resolved);
        if ((activeRootNorms.has(parentNorm) || /^wonderfulvideos\d+$/i.test(parentBase)) && UUID_RE.test(baseName)) {
          try {
            const remaining = fs.readdirSync(resolved);
            const hasRemainingMp4 = remaining.some((f) => f.toLowerCase().endsWith('.mp4'));
            if (!hasRemainingMp4) {
              await moveToRecycleBin(resolved, true);
              deletedFolders.push(baseName);
            }
          } catch (_) {}
        }
      }

      saveConfig(config);
      const lib = getLibrary(true);
      cachedStorageInfo = calcStorageBreakdown(config.videoDir);
      return sendJson(res, 200, {
        ok: true,
        deleted,
        deletedFolders,
        library: lib,
        storageBytes: cachedStorageInfo.totalBytes,
        storageInfo: cachedStorageInfo,
      });
    }

    if (pathname === '/api/trim-video' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const { videoId, startSec, endSec } = body;
      const found = findVideoById(videoId);
      if (!found) return sendJson(res, 404, { error: '未找到原视频' });

      const ffmpegPath = detectFfmpeg(config.ffmpegPath);
      if (!ffmpegPath) {
        return sendJson(res, 400, { error: '未检测到 FFmpeg，请在设置中配置 ffmpeg.exe 路径' });
      }

      const segments = Array.isArray(body.segments) && body.segments.length > 0
        ? body.segments.map((x) => ({ startSec: Math.max(0, Number(x.startSec) || 0), endSec: Math.max(0, Number(x.endSec) || 0) }))
        : [{ startSec: Math.max(0, Number(startSec) || 0), endSec: Math.max(0, Number(endSec) || 0) }];

      const validSegs = segments.filter((x) => x.endSec - x.startSec >= 0.3);
      if (validSegs.length === 0) {
        return sendJson(res, 400, { error: '有效剪辑片段时长至少 0.3 秒' });
      }
      validSegs.sort((a, b) => a.startSec - b.startSec);

      const srcDir = path.dirname(found.video.src);
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const suffix = crypto.randomBytes(2).toString('hex');
      const outMp4 = path.join(srcDir, `${stamp}-template-${suffix}.mp4`);
      const outPoster = path.join(srcDir, `cover-custom-cut-${suffix}.jpeg`);

      await runFfmpegSegments(ffmpegPath, found.video.src, outMp4, validSegs, outPoster);

      // Preserve the original match's timestamp on the exported files so editing an older video
      // NEVER pulls that match or clip to today's date!
      const origMatchTimeMs = Number(found.match.timeMs) || Number(found.video.timeMs) || Date.now();
      const origDate = new Date(origMatchTimeMs);
      try {
        if (fs.existsSync(outMp4)) fs.utimesSync(outMp4, origDate, origDate);
        if (fs.existsSync(outPoster)) fs.utimesSync(outPoster, origDate, origDate);
      } catch (_) {}

      const expectedDurMs = Math.round(validSegs.reduce((a, x) => a + (x.endSec - x.startSec) * 1000, 0));
      const newDurMs = readMp4DurationMs(outMp4) || expectedDurMs;

      // Remap kill timestamps across kept segments
      const shiftedKills = [];
      let accOffsetMs = 0;
      for (const seg of validSegs) {
        const sMs = seg.startSec * 1000;
        const eMs = seg.endSec * 1000;
        for (const k of (found.video.kills || [])) {
          if (k.timeMs >= sMs - 250 && k.timeMs <= eMs + 250) {
            const clamped = Math.max(sMs, Math.min(eMs, k.timeMs));
            shiftedKills.push({
              ...k,
              timeMs: Math.max(0, Math.round(accOffsetMs + (clamped - sMs))),
            });
          }
        }
        accOffsetMs += (eMs - sMs);
      }

      const existingCutCount = found.match.videos.filter((v) => v.name && v.name.startsWith('进阶剪辑')).length;
      const heroLabel = found.match.agent && found.match.agent.cn && found.match.agent.cn !== '未知英雄'
        ? found.match.agent.cn
        : '';
      const newClip = {
        videoId: `cut_${Date.now()}_${suffix}`,
        matchId: found.match.rawMatchId || found.match.matchId,
        name: `进阶剪辑${existingCutCount + 1}`,
        src: outMp4,
        poster: fs.existsSync(outPoster) ? outPoster : found.video.poster,
        durationMs: newDurMs,
        size: fs.existsSync(outMp4) ? fs.statSync(outMp4).size : 0,
        timeMs: origMatchTimeMs,
        matchTimeMs: origMatchTimeMs,
        editTimeMs: Date.now(),
        kills: shiftedKills,
        slogan: heroLabel ? `${heroLabel}精彩片段剪辑` : '精彩片段剪辑',
        isUpload: false,
        isCustomTrim: true,
      };
      config.customClips = config.customClips || [];
      config.customClips.push(newClip);
      saveConfig(config);

      const lib = getLibrary(true);
      cachedStorageInfo = calcStorageBreakdown(config.videoDir);
      return sendJson(res, 200, {
        ok: true,
        clip: newClip,
        savedPath: outMp4,
        library: lib,
        storageBytes: cachedStorageInfo.totalBytes,
        storageInfo: cachedStorageInfo,
      });
    }

    if (pathname === '/api/media' && req.method === 'GET') {
      const targetPath = parsedUrl.searchParams.get('path');
      return serveLocalMedia(req, res, targetPath);
    }

    if (pathname === '/api/asset' && req.method === 'GET') {
      const remoteUrl = parsedUrl.searchParams.get('url');
      return serveRemoteAsset(res, remoteUrl);
    }

    // Static frontend
    let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    relPath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const staticFile = path.join(PUBLIC_DIR, relPath);
    if (staticFile.startsWith(PUBLIC_DIR) && fs.existsSync(staticFile) && fs.statSync(staticFile).isFile()) {
      return serveStaticFile(res, staticFile);
    }
    return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
  } catch (err) {
    console.error('[server error]', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[ValoReel] Server running at http://${HOST}:${PORT}`);
  if (needsOnboarding()) {
    console.log('[ValoReel] First-run onboarding ready (no active video directory selected yet)');
  } else {
    console.log(`[ValoReel] Video Dir: ${config.videoDir}`);
    getLibrary(true);
    ensureStorageAsync();
  }
});

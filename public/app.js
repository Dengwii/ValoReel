(() => {
  'use strict';

  // ==================== STATE ====================
  const state = {
    library: null,
    view: 'manager',       // 'manager' | 'detail'
    section: 'moments',    // 'moments' | 'snapshots'
    filters: {
      hero: '',            // '' = 全部
      mode: '',            // '' = 全部模式
      type: '',            // '' = 全部类型 | '进阶剪辑' | '击杀集锦' | '精彩操作' | '五杀时刻' | '精准预判' | '四杀时刻' | '三杀时刻' | '六杀时刻'
      sort: 'match',       // 'match' (按战局) | 'date' (按日期)
    },
    selectedVideoIds: new Set(),
    activeMatchId: null,
    activeVideoId: null,
    isLooping: false,
    playbackRate: 1,
    isScrubbing: false,
    lightboxSnapshot: null,
    hudTimer: null,
    toastTimer: null,

    // Scroll persistence & Date quick-jump rail
    savedScrollTop: 0,
    galleryDirty: true,
    dateIndex: [],         // [{ key:'2026-12', short:'26/12', full:'2026年12月', groupIdx:0, count:12 }]
    groupMeta: [],         // [{ ym:'2026-12', day:'2026-12-06' }]
    isDraggingRail: false,

    // 1:1 Visual Multi-Segment Clip Editor
    editor: {
      active: false,
      duration: 0,
      segments: [],        // [{ id, start, end }]
      selectedIdx: 0,
      drag: null,          // { mode:'left'|'right'|'move', segIdx, startX, origStart, origEnd, minBound, maxBound, rect }
    },
  };

  // ==================== HELPERS ====================
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDuration(secOrMs, isMs = true) {
    const totalSec = Math.max(0, Math.floor(isMs ? secOrMs / 1000 : secOrMs));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatSizeMB(bytes) {
    if (!bytes || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
    return `${Number(mb.toFixed(2))} MB`;
  }

  function formatSizeMBCompact(bytes) {
    if (!bytes || bytes <= 0) return '0MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)}GB`;
    return `${Number(mb.toFixed(2))}MB`;
  }

  function formatSizeGB(bytes) {
    if (bytes === null || bytes === undefined) return '--G';
    return `${(bytes / (1024 ** 3)).toFixed(3)}G`;
  }

  function mediaUrl(localPath) {
    if (!localPath) return '';
    return `/api/media?path=${encodeURIComponent(localPath)}`;
  }

  function assetUrl(remoteUrl) {
    if (!remoteUrl) return '';
    return `/api/asset?url=${encodeURIComponent(remoteUrl)}`;
  }

  function showToast(msg, duration = 3000) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function showHud(text) {
    const el = $('#video-hud');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(state.hudTimer);
    state.hudTimer = setTimeout(() => el.classList.add('hidden'), 900);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
    return data;
  }

  // ==================== SVG TEMPLATES ====================
  function svgReticle(num) {
    const label = num ? `<span class="hl-reticle-num">${num}</span>` : '';
    return `
      <div class="hl-reticle">
        <svg viewBox="0 0 44 44" width="38" height="38" fill="none" stroke="currentColor" stroke-width="2.4">
          <circle cx="22" cy="22" r="13"/>
          <line x1="22" y1="2" x2="22" y2="10"/>
          <line x1="22" y1="34" x2="22" y2="42"/>
          <line x1="2" y1="22" x2="10" y2="22"/>
          <line x1="34" y1="22" x2="42" y2="22"/>
        </svg>
        ${label}
      </div>
    `;
  }

  function svgClapperScissors() {
    return `
      <svg class="edit-clapper-icon" viewBox="0 0 40 44" fill="none">
        <rect x="3" y="4" width="32" height="36" rx="2" fill="#ffffff"/>
        <path d="M3 13h32" stroke="#181a1f" stroke-width="2.2"/>
        <path d="M9 4l-3 9M17 4l-3 9M25 4l-3 9M33 4l-3 9" stroke="#181a1f" stroke-width="2.2"/>
        <circle cx="14" cy="31" r="3.4" stroke="#181a1f" stroke-width="2.2"/>
        <circle cx="24" cy="31" r="3.4" stroke="#181a1f" stroke-width="2.2"/>
        <line x1="16" y1="28.5" x2="27" y2="18" stroke="#181a1f" stroke-width="2.3" stroke-linecap="round"/>
        <line x1="22" y1="28.5" x2="11" y2="18" stroke="#181a1f" stroke-width="2.3" stroke-linecap="round"/>
      </svg>
    `;
  }

  function svgCloudIcon() {
    return `
      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
        <path d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM14 13v4h-4v-4H7l5-5 5 5h-3z"/>
      </svg>
    `;
  }

  function svgScissorsSmall() {
    return `
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;opacity:.85;">
        <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>
        <line x1="20" y1="4" x2="8.12" y2="15.88"/>
        <line x1="14.47" y1="14.48" x2="20" y2="20"/>
        <line x1="8.12" y1="8.12" x2="12" y2="12"/>
      </svg>
    `;
  }

  function svgHeroPlaceholder() {
    return `
      <div class="match-hero-placeholder" title="该早期战局记录已被官方数据库清理，仅保留本地录像">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
          <path d="M3 4.5v6.8l8.6 10.2h4.2L3 4.5zm18 0l-6.7 8.1 2.1 2.5L21 9.6V4.5z"/>
        </svg>
      </div>
    `;
  }

  function svgKillCross() {
    return `
      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8">
        <line x1="4" y1="4" x2="16" y2="16"/>
        <line x1="16" y1="4" x2="4" y2="16"/>
        <circle cx="10" cy="10" r="2.2" fill="currentColor" stroke="none"/>
      </svg>
    `;
  }

  // ==================== DATA LOADING & ONBOARDING ====================
  async function loadLibrary(forceRefresh = false) {
    try {
      const btn = $('#btn-top-refresh');
      btn.classList.add('spinning');
      const data = forceRefresh
        ? await api('/api/refresh', { method: 'POST' })
        : await api('/api/library');
      state.library = data;
      state.galleryDirty = true;

      if (data.needsOnboarding) {
        showOnboarding(data.accounts || [], false, data.ffmpegPath || '');
        return;
      }

      hideOnboarding();
      updateTopAccountPill();
      updateStorageUI(data.storageBytes, data.storageInfo);
      buildDropdownMenus();
      renderCurrentView();
      if (data.autoSelectedAccount) {
        const who = data.autoSelectedAccount.nick || data.autoSelectedAccount.openid || '本地目录';
        showToast(`已自动识别无畏时刻（${who}），点击右上角可随时切换账号或目录`, 4200);
      }
      if (data.storageBytes === null || data.storageBytes === undefined || !data.storageInfo) {
        fetchStorageAsync(true);
      }
    } catch (err) {
      $('#moments-content').innerHTML = `<div class="empty-state">读取本地视频库失败：${escHtml(err.message)}</div>`;
      showToast(`读取失败: ${err.message}`);
    } finally {
      $('#btn-top-refresh').classList.remove('spinning');
    }
  }

  function showOnboarding(accounts, allowClose = false, ffmpegPath = '') {
    const overlay = $('#onboarding-overlay');
    const titleEl = $('#onboarding-title');
    const closeBtn = $('#btn-onboarding-close');
    const bodyEl = $('#onboarding-body');
    const statusEl = $('#onboarding-env-status');

    titleEl.textContent = allowClose ? '切换无畏时刻账号 / 目录' : '欢迎使用 ValoReel';
    closeBtn.classList.toggle('hidden', !allowClose);

    const curDir = (state.library && state.library.videoDir) || '';
    $('#onboarding-dir-input').value = '';
    $('#smb-auth-box').classList.add('hidden');
    $('#smb-pass-input').value = '';

    if (accounts && accounts.length > 0) {
      bodyEl.innerHTML = `
        <div class="onboarding-section-label">已自动检测到 ${accounts.length} 个无畏时刻目录（点击即可进入）</div>
        ${accounts
          .map((a) => {
            const isCur = curDir && a.videoDir.toLowerCase() === curDir.toLowerCase();
            const displayNick = a.nick || (a.openid ? `账号 ${a.openid}` : '本地视频目录');
            const matchText = a.matchCount ? `约 ${a.matchCount} 场对局` : '点击扫描';
            return `
              <button class="ob-account-card ${isCur ? 'current' : ''}" type="button" data-ob-dir="${escHtml(a.videoDir)}">
                <div class="ob-acc-left">
                  <div class="ob-acc-top">
                    <span class="ob-acc-nick">${escHtml(displayNick)}</span>
                    ${a.hasDb ? '<span class="ob-tag">已关联官方战绩库</span>' : '<span class="ob-tag muted">纯视频目录</span>'}
                    ${a.source ? `<span class="ob-tag muted">${escHtml(a.source)}</span>` : ''}
                  </div>
                  <div class="ob-acc-path">${escHtml(a.videoDir)}</div>
                </div>
                <div class="ob-acc-right">
                  <span class="ob-acc-count">${escHtml(matchText)}</span>
                  <span class="ob-acc-enter">${isCur ? '当前使用 ✓' : '进入 →'}</span>
                </div>
              </button>
            `;
          })
          .join('')}
      `;
    } else {
      bodyEl.innerHTML = `
        <div class="ob-empty-box">
          <strong>未在本机自动检测到无畏时刻视频目录</strong><br/>
          如果您尚未在本机登录过《无畏契约》，或视频存放在移动硬盘 / 自定义目录，请在下方点击「浏览文件夹」选择您的 <code>wonderfulVideos...</code> 目录即可。<br/>
          常见位置：<code>D:\\Videos\\Valorant\\wonderfulVideos...</code> 或 <code>C:\\Users\\&lt;用户名&gt;\\AppData\\ACLOS\\aclos-highlight\\wonderfulVideos...</code>
        </div>
      `;
    }

    statusEl.textContent = ffmpegPath
      ? '✓ 已自动检测到 FFmpeg，剪辑导出功能就绪'
      : '提示：未检测到本机 FFmpeg，播放与筛选不受影响，剪辑导出可在设置中指定路径';

    overlay.classList.remove('hidden');
  }

  function hideOnboarding() {
    $('#onboarding-overlay').classList.add('hidden');
  }

  async function selectOnboardingDir(videoDir) {
    if (!videoDir || !videoDir.trim()) {
      showToast('请先选择或输入有效的视频目录');
      return;
    }
    try {
      const data = await api('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ videoDir: videoDir.trim() }),
      });

      // If SMB path requires username & password:
      if (data.needSmbAuth) {
        $('#onboarding-dir-input').value = data.smbPath || videoDir.trim();
        $('#smb-auth-box').classList.remove('hidden');
        $('#smb-user-input').focus();
        showToast(data.error || '请输入 SMB 共享账号密码');
        return;
      }

      $('#smb-auth-box').classList.add('hidden');
      $('#smb-pass-input').value = '';

      // If user selected a parent directory (local or SMB) containing multiple wonderfulVideos* accounts:
      if (data.pickAccount) {
        const allowClose = !$('#btn-onboarding-close').classList.contains('hidden');
        showOnboarding(data.accounts || [], allowClose, data.ffmpegPath || '');
        showToast(`已在所选上级目录中发现多个账号，请点击选择要进入的账号`, 3500);
        return;
      }

      state.library = data;
      state.galleryDirty = true;
      state.savedScrollTop = 0;
      state.activeMatchId = null;
      state.activeVideoId = null;
      state.view = 'manager';
      state.filters.hero = '';
      state.filters.mode = '';
      state.filters.type = '';
      state.selectedVideoIds.clear();
      exitEditorMode();
      $('#video-player').pause();
      $('#tab-detail').classList.add('hidden');
      hideOnboarding();
      updateTopAccountPill();
      updateStorageUI(data.storageBytes, data.storageInfo);
      buildDropdownMenus();
      renderCurrentView();
      showToast(`已加载 ${data.nick || data.openid || '指定目录'}（共 ${data.totalVideos} 个视频）`);
    } catch (err) {
      showToast(`切换失败: ${err.message}`);
    }
  }

  async function fetchStorageAsync(force = false) {
    try {
      const res = await api(`/api/storage${force ? '?force=1' : ''}`);
      if (state.library) {
        state.library.storageBytes = res.storageBytes;
        state.library.storageInfo = res.storageInfo;
      }
      updateStorageUI(res.storageBytes, res.storageInfo);
    } catch (_) {}
  }

  function updateTopAccountPill() {
    const pill = $('#account-pill');
    const lib = state.library;
    if (!lib) return;
    if (lib.nick) {
      pill.textContent = lib.nick;
      pill.classList.remove('hidden');
    } else if (lib.openid) {
      pill.textContent = `ID: ${lib.openid.slice(0, 8)}...`;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  }

  function updateStorageUI(bytes, info, filteredBytes = null) {
    const usedEl = $('#storage-used');
    const fillEl = $('#storage-fill');
    const helpEl = $('#storage-help');
    const displayBytes = filteredBytes !== null ? filteredBytes : bytes;
    usedEl.textContent = formatSizeGB(displayBytes);

    if (info) {
      const tipLines = [
        `目录实时占用统计 (按 1GB = 1024MB 计算):`,
        `· 视频文件 (${info.mp4Count} 个 MP4): ${formatSizeGB(info.videoBytes)}`,
        `· 封面与截图: ${formatSizeGB(info.coverSnapBytes)}`,
        `· 剪辑素材及其他: ${formatSizeGB(info.otherBytes)}`,
        `· 整个目录合计: ${formatSizeGB(info.totalBytes)}`,
      ];
      if (filteredBytes !== null) {
        tipLines.unshift(`当前筛选视频合计: ${formatSizeGB(filteredBytes)}`);
      }
      helpEl.title = tipLines.join('\n');
    }

    if (displayBytes && displayBytes > 0) {
      const gb = displayBytes / (1024 ** 3);
      const pct = Math.max(6, Math.min(94, (gb / 200) * 100));
      fillEl.style.width = `${pct.toFixed(1)}%`;
    } else {
      fillEl.style.width = '8%';
    }
  }

  // ==================== DROPDOWN MENUS ====================
  function buildDropdownMenus() {
    const lib = state.library;
    if (!lib) return;

    const heroSet = new Set();
    const modeSet = new Set();
    for (const m of lib.matches) {
      if (m.agent && m.agent.cn && m.agent.cn !== '未知英雄') heroSet.add(m.agent.cn);
      if (m.mode && m.mode.cn) modeSet.add(m.mode.cn);
    }

    const preferredHeroes = ['捷风', '幽影', '贤者', '猎枭', '蝰蛇', '零', '芮娜', '奇乐', '斯凯', '暮蝶', '黑梦', '盖可', '星礈', '壹决', '海神', '迷核', '遐思'];
    const heroes = [
      ...preferredHeroes.filter((h) => heroSet.has(h)),
      ...[...heroSet].filter((h) => !preferredHeroes.includes(h)),
    ];

    $('#dd-hero-menu').innerHTML = [
      `<button class="dd-item ${state.filters.hero === '' ? 'selected' : ''}" data-val="">全部</button>`,
      ...heroes.map((h) => `<button class="dd-item ${state.filters.hero === h ? 'selected' : ''}" data-val="${escHtml(h)}">${escHtml(h)}</button>`),
    ].join('');

    const preferredModes = ['普通模式', '极速模式', '竞技模式'];
    const modes = [
      ...preferredModes.filter((m) => modeSet.has(m)),
      ...[...modeSet].filter((m) => !preferredModes.includes(m)),
    ];
    if (modes.length === 0) modes.push('普通模式', '极速模式', '竞技模式');

    $('#dd-mode-menu').innerHTML = [
      `<button class="dd-item ${state.filters.mode === '' ? 'selected' : ''}" data-val="">全部模式</button>`,
      ...modes.map((m) => `<button class="dd-item ${state.filters.mode === m ? 'selected' : ''}" data-val="${escHtml(m)}">${escHtml(m)}</button>`),
    ].join('');

    const subHighlights = ['五杀时刻', '精准预判', '四杀时刻', '三杀时刻', '六杀时刻'];
    const isSubSelected = subHighlights.includes(state.filters.type) || state.filters.type === '精彩操作';
    $('#dd-type-menu').innerHTML = `
      <button class="dd-item ${state.filters.type === '' ? 'selected' : ''}" data-val="">全部类型</button>
      <button class="dd-item ${state.filters.type === '进阶剪辑' ? 'selected' : ''}" data-val="进阶剪辑">进阶剪辑</button>
      <button class="dd-item ${state.filters.type === '击杀集锦' ? 'selected' : ''}" data-val="击杀集锦">击杀集锦</button>
      <div class="dd-submenu-wrap">
        <button class="dd-item has-submenu ${isSubSelected ? 'selected' : ''}" data-val="精彩操作">精彩操作</button>
        <div class="dd-submenu">
          ${subHighlights.map((s) => `<button class="dd-item ${state.filters.type === s ? 'selected' : ''}" data-val="${escHtml(s)}">${escHtml(s)}</button>`).join('')}
        </div>
      </div>
    `;

    $('#dd-sort-menu').innerHTML = `
      <button class="dd-item ${state.filters.sort === 'date' ? 'selected' : ''}" data-val="date">按日期</button>
      <button class="dd-item ${state.filters.sort === 'match' ? 'selected' : ''}" data-val="match">按战局</button>
    `;

    syncDropdownLabels();
  }

  function syncDropdownLabels() {
    const ddHero = $('#dd-hero');
    ddHero.querySelector('.dropdown-label').textContent = state.filters.hero || '选择英雄';
    ddHero.classList.toggle('has-value', Boolean(state.filters.hero));

    const ddMode = $('#dd-mode');
    ddMode.querySelector('.dropdown-label').textContent = state.filters.mode || '游戏模式';
    ddMode.classList.toggle('has-value', Boolean(state.filters.mode));

    const ddType = $('#dd-type');
    ddType.querySelector('.dropdown-label').textContent = state.filters.type || '视频类型';
    ddType.classList.toggle('has-value', Boolean(state.filters.type));

    const ddSort = $('#dd-sort');
    ddSort.querySelector('.dropdown-label').textContent = state.filters.sort === 'date' ? '按日期' : '排列方式';
    ddSort.classList.toggle('has-value', state.filters.sort === 'date');

    const hasActiveFilter = Boolean(state.filters.hero || state.filters.mode || state.filters.type);
    $('#btn-reset-filters').classList.toggle('hidden', !hasActiveFilter);
  }

  function closeAllDropdowns() {
    $$('.dropdown.open').forEach((d) => d.classList.remove('open'));
  }

  // ==================== FILTERING ====================
  function getFilteredMatches() {
    const lib = state.library;
    if (!lib) return { matches: [], totalCount: 0, filteredCount: 0, filteredBytes: 0, isFiltered: false };

    const { hero, mode, type } = state.filters;
    const isFiltered = Boolean(hero || mode || type);

    let totalCount = 0;
    let filteredCount = 0;
    let filteredBytes = 0;
    const out = [];

    for (const m of lib.matches) {
      totalCount += m.videos.length;
      if (hero && (!m.agent || m.agent.cn !== hero)) continue;
      if (mode && (!m.mode || m.mode.cn !== mode)) continue;

      const matchedVideos = m.videos.filter((v) => {
        if (!type) return true;
        if (type === '进阶剪辑') return v.group === '进阶剪辑';
        if (type === '击杀集锦') return v.group === '击杀集锦' || v.type === '击杀集锦';
        if (type === '精彩操作') return v.isHighlight && v.group !== '击杀集锦';
        return v.type === type || (v.name && v.name.replace(/\d+$/, '') === type);
      });

      if (matchedVideos.length > 0) {
        filteredCount += matchedVideos.length;
        for (const v of matchedVideos) filteredBytes += (v.size || 0);
        out.push({ ...m, videos: matchedVideos });
      }
    }

    return { matches: out, totalCount, filteredCount, filteredBytes, isFiltered };
  }

  // ==================== RENDER GALLERY + SCROLL PERSISTENCE + DATE JUMP RAIL ====================
  let renderQueue = [];
  let renderCursor = 0;
  const RENDER_BATCH = 40;
  let scrollSentinelObserver = null;

  function renderCurrentView() {
    if (state.view === 'detail' && state.activeVideoId) {
      $('#view-manager').classList.add('hidden');
      $('#view-detail').classList.remove('hidden');
      $('#tab-manager').classList.remove('active');
      $('#tab-detail').classList.remove('hidden');
      $('#tab-detail').classList.add('active');
      return;
    }

    $('#view-detail').classList.add('hidden');
    $('#view-manager').classList.remove('hidden');
    $('#tab-manager').classList.add('active');
    $('#tab-detail').classList.remove('active');

    if (state.section === 'snapshots') {
      $('#subnav-secondary').classList.add('hidden');
      $('#filter-bar').classList.add('hidden');
      $('#moments-stage').classList.add('hidden');
      $('#snapshots-content').classList.remove('hidden');
      renderSnapshots();
    } else {
      $('#subnav-secondary').classList.remove('hidden');
      $('#filter-bar').classList.remove('hidden');
      $('#snapshots-content').classList.add('hidden');
      $('#moments-stage').classList.remove('hidden');

      if (state.galleryDirty) {
        renderMoments(true);
      } else {
        // Restore exact scroll position without rebuilding DOM!
        const scrollEl = $('#moments-content');
        requestAnimationFrame(() => {
          scrollEl.scrollTop = state.savedScrollTop;
          syncActiveDateRail();
        });
      }
    }
  }

  function renderVideoCardHtml(match, video, showDateChip = false) {
    const posterSrc = video.poster ? mediaUrl(video.poster) : '';
    const isSelected = state.selectedVideoIds.has(video.videoId);
    const sizeText = formatSizeMB(video.size);
    const durText = formatDuration(video.durationMs, true);

    let overlayHtml = '';
    if (video.isHighlight) {
      const label = video.type || '精彩操作';
      const line1 = label.slice(0, 2);
      const line2 = label.slice(2, 4) || '时刻';
      let ribbonHtml = '';
      if (video.roundScore !== null && video.roundScore !== undefined) {
        ribbonHtml = `
          <div class="hl-ribbon">
            <span class="hl-score-num">${escHtml(video.roundScore)}</span>
            <span class="hl-score-unit">评分</span>
          </div>
        `;
      } else if (video.killCount) {
        const badgeText = video.killCount >= 5 ? 'ACE' : `${video.killCount} KILL`;
        ribbonHtml = `
          <div class="hl-ribbon">
            <span class="hl-score-num">${badgeText}</span>
          </div>
        `;
      } else if (video.kills && video.kills.length > 0) {
        ribbonHtml = `
          <div class="hl-ribbon">
            <span class="hl-score-num">${video.kills.length}</span>
            <span class="hl-score-unit">击杀</span>
          </div>
        `;
      }

      overlayHtml = `
        <div class="overlay-highlight">
          <div class="hl-left">
            <div class="hl-title-stack">
              <span>${escHtml(line1)}</span>
              <span>${escHtml(line2)}</span>
            </div>
            ${svgReticle(video.killCount)}
          </div>
          ${ribbonHtml}
        </div>
      `;
    } else {
      const [dPart = '', tPart = ''] = (video.editTimeStr || video.timeStr || '').split(' ');
      overlayHtml = `
        <div class="overlay-edit">
          <div class="edit-left">
            <div class="edit-title-stack">
              <span>进阶</span>
              <span>剪辑</span>
            </div>
            ${svgClapperScissors()}
          </div>
          <div class="edit-time-block">
            <div class="edit-time-label">剪辑于</div>
            <div>${escHtml(dPart)}</div>
            <div>${escHtml(tPart)}</div>
          </div>
        </div>
      `;
    }

    const heroLabel = match.agent && match.agent.cn !== '未知英雄' ? match.agent.cn : '历史录像';
    const chipHtml = showDateChip
      ? `<div class="card-date-chip">${escHtml(heroLabel)} · ${escHtml(match.map.cn)}</div>`
      : '';

    return `
      <article class="video-card ${isSelected ? 'selected' : ''}" data-match-id="${escHtml(match.matchId)}" data-video-id="${escHtml(video.videoId)}">
        <div class="card-thumb-frame">
          <div class="card-thumb">
            ${posterSrc ? `<img loading="lazy" src="${posterSrc}" alt="${escHtml(video.name)}" />` : ''}
            ${chipHtml}
            ${overlayHtml}
            <div class="card-play-hover">
              <div class="card-play-circle">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
              </div>
            </div>
          </div>
        </div>
        <div class="card-footer">
          <div class="card-meta-text">
            <span>${escHtml(sizeText)}</span>
            <span class="card-meta-sep">|</span>
            <span>${escHtml(durText)}</span>
          </div>
          <div class="card-footer-actions">
            <button class="card-icon-btn btn-card-locate" data-video-id="${escHtml(video.videoId)}" title="在资源管理器中定位本地文件">
              ${svgCloudIcon()}
            </button>
          </div>
        </div>
      </article>
    `;
  }

  function renderMatchGroupHtml(m, groupIdx) {
    const isWin = m.stats ? m.stats.hasWon : true;
    const winCls = isWin ? 'win' : 'loss';
    const hasHero = m.agent && m.agent.cn && m.agent.cn !== '未知英雄';
    const heroImg = hasHero && m.agent.img ? assetUrl(m.agent.img) : '';
    const heroDisplay = hasHero ? m.agent.cn : '历史录像';
    const modeIcon = m.mode && m.mode.icon ? assetUrl(m.mode.icon) : '';
    const mapImg = m.map && m.map.img ? assetUrl(m.map.img) : '';
    const allChecked = m.videos.every((v) => state.selectedVideoIds.has(v.videoId));
    const ym = (m.dateDay || '').slice(0, 7);

    const statsHtml = m.stats
      ? `
        <span class="result-pill ${winCls}">${isWin ? '胜利' : '失败'}</span>
        <span class="match-score">${m.stats.roundsWon}/${m.stats.roundsLost}</span>
        <span class="match-kda-wrap">
          <span class="match-meta-label">KDA</span>
          <span class="match-kda-val">${m.stats.kills}/${m.stats.deaths}/${m.stats.assists}</span>
        </span>
      `
      : `<span class="match-meta-label" title="官方本地数据库仅保留最近100局战绩，更早战局仅保留视频与连杀分类">早期战局（无官方战绩索引）</span>`;

    return `
      <div class="match-group" data-match-id="${escHtml(m.matchId)}" data-group-idx="${groupIdx}" data-ym="${escHtml(ym)}">
        <div class="match-banner ${winCls}">
          ${mapImg ? `<div class="match-banner-mapbg" style="background-image:url('${mapImg}')"></div>` : ''}
          <div class="match-banner-left">
            ${heroImg ? `<img class="match-hero-avatar" loading="lazy" src="${heroImg}" alt="${escHtml(heroDisplay)}" />` : svgHeroPlaceholder()}
            <span class="match-hero-name">${escHtml(heroDisplay)}</span>
            <span class="match-time">${escHtml(m.timeShort)}</span>
            <span class="match-mode">
              ${modeIcon ? `<img class="match-mode-icon" loading="lazy" src="${modeIcon}" alt="" />` : ''}
              <span>${escHtml(m.mode.cn)}</span>
            </span>
            ${statsHtml}
            ${m.stats || (m.map && m.map.cn !== '历史战局') ? `
              <span class="match-map-wrap">
                <span class="match-meta-label">地图</span>
                <span class="match-map-name">${escHtml(m.map.cn)}</span>
              </span>
            ` : ''}
          </div>
          <label class="match-banner-right">
            <input type="checkbox" class="match-checkbox" data-match-id="${escHtml(m.matchId)}" ${allChecked ? 'checked' : ''} />
            <span>共${m.videos.length}个视频</span>
          </label>
        </div>
        <div class="video-grid">
          ${m.videos.map((v) => renderVideoCardHtml(m, v, false)).join('')}
        </div>
      </div>
    `;
  }

  function appendNextRenderBatch(container, targetCount = RENDER_BATCH) {
    if (renderCursor >= renderQueue.length) return;
    const oldSentinel = container.querySelector('.scroll-sentinel');
    if (oldSentinel) oldSentinel.remove();

    const slice = renderQueue.slice(renderCursor, renderCursor + targetCount);
    renderCursor += slice.length;
    const fragHtml = slice.map((fn) => fn()).join('');
    container.insertAdjacentHTML('beforeend', fragHtml);

    if (renderCursor < renderQueue.length) {
      const sentinel = document.createElement('div');
      sentinel.className = 'scroll-sentinel';
      sentinel.style.cssText = 'padding:18px;text-align:center;color:#7f8691;font-size:12px;';
      sentinel.textContent = `向下滚动继续加载（已显示 ${renderCursor} / ${renderQueue.length} 组）...`;
      container.appendChild(sentinel);
      if (scrollSentinelObserver) scrollSentinelObserver.disconnect();
      scrollSentinelObserver = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          appendNextRenderBatch(container, RENDER_BATCH);
        }
      }, { root: container, rootMargin: '500px' });
      scrollSentinelObserver.observe(sentinel);
    }
  }

  function buildDateRail(groupsMeta) {
    const rail = $('#date-rail');
    const listEl = $('#date-rail-list');
    const byYm = new Map();

    groupsMeta.forEach((g, idx) => {
      const ym = g.ym || '未知';
      if (!byYm.has(ym)) {
        const [y = '', m = ''] = ym.split('-');
        byYm.set(ym, {
          key: ym,
          short: y && m ? `${y.slice(2)}/${m}` : ym,
          full: y && m ? `${y}年${Number(m)}月` : ym,
          groupIdx: idx,
          count: 0,
        });
      }
      byYm.get(ym).count += g.videoCount;
    });

    const items = [...byYm.values()];
    state.dateIndex = items;

    if (items.length <= 1) {
      rail.classList.add('hidden');
      return;
    }

    rail.classList.remove('hidden');
    listEl.innerHTML = items
      .map(
        (it, i) => `
        <div class="date-rail-item ${i === 0 ? 'active' : ''}" data-rail-idx="${i}" data-ym="${escHtml(it.key)}">
          ${escHtml(it.short)}
        </div>
      `,
      )
      .join('');
  }

  function jumpToDateRailIndex(railIdx, showBubble = true) {
    const item = state.dateIndex[railIdx];
    if (!item) return;
    const container = $('#moments-content');

    // Ensure groups up to item.groupIdx + 10 are rendered in DOM
    if (renderCursor <= item.groupIdx) {
      const needed = item.groupIdx - renderCursor + 15;
      appendNextRenderBatch(container, needed);
    }

    const targetEl = container.querySelector(`.match-group[data-group-idx="${item.groupIdx}"]`);
    if (targetEl) {
      container.scrollTop = Math.max(0, targetEl.offsetTop - 6);
      state.savedScrollTop = container.scrollTop;
    }

    $$('.date-rail-item').forEach((el, i) => el.classList.toggle('active', i === railIdx));

    if (showBubble) {
      const bubble = $('#date-rail-bubble');
      const itemEl = $(`.date-rail-item[data-rail-idx="${railIdx}"]`);
      if (itemEl) {
        const railRect = $('#date-rail').getBoundingClientRect();
        const itemRect = itemEl.getBoundingClientRect();
        bubble.style.top = `${itemRect.top - railRect.top + itemRect.height / 2}px`;
      }
      bubble.textContent = `${item.full} · ${item.count}个视频`;
      bubble.classList.remove('hidden');
    }
  }

  function syncActiveDateRail() {
    if (state.dateIndex.length <= 1) return;
    const container = $('#moments-content');
    const st = container.scrollTop;
    const groups = container.querySelectorAll('.match-group');
    let activeYm = state.dateIndex[0].key;
    for (let i = 0; i < groups.length; i++) {
      if (groups[i].offsetTop <= st + 60) {
        activeYm = groups[i].dataset.ym || activeYm;
      } else {
        break;
      }
    }
    $$('.date-rail-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.ym === activeYm);
    });
  }

  function renderMoments(preserveScroll = false) {
    const container = $('#moments-content');
    const targetScrollTop = preserveScroll ? state.savedScrollTop : 0;

    if (scrollSentinelObserver) {
      scrollSentinelObserver.disconnect();
      scrollSentinelObserver = null;
    }

    const { matches, totalCount, filteredCount, filteredBytes, isFiltered } = getFilteredMatches();

    const countLabel = $('#total-items-label');
    if (filteredCount !== totalCount) {
      countLabel.textContent = `筛选 ${filteredCount} / 本地共${totalCount}个项目`;
    } else {
      countLabel.textContent = `本地共${totalCount}个项目`;
    }

    // Update storage display (show filtered video size when filtering, or full directory size otherwise)
    if (state.library) {
      updateStorageUI(
        state.library.storageBytes,
        state.library.storageInfo,
        isFiltered ? filteredBytes : null,
      );
    }

    updateBatchBar();
    state.galleryDirty = false;

    if (matches.length === 0) {
      $('#date-rail').classList.add('hidden');
      container.innerHTML = `<div class="empty-state">当前筛选条件下没有找到匹配的视频。</div>`;
      return;
    }

    container.innerHTML = '';
    renderCursor = 0;
    const groupsMeta = [];

    if (state.filters.sort === 'date') {
      const byDay = new Map();
      for (const m of matches) {
        for (const v of m.videos) {
          const day = v.dateDay || m.dateDay || '未知日期';
          if (!byDay.has(day)) byDay.set(day, []);
          byDay.get(day).push({ match: m, video: v });
        }
      }
      const days = [...byDay.keys()].sort((a, b) => b.localeCompare(a));
      renderQueue = days.map((day, idx) => {
        const items = byDay.get(day).sort((a, b) => b.video.timeMs - a.video.timeMs);
        const ym = day.slice(0, 7);
        groupsMeta.push({ ym, day, videoCount: items.length });
        return () => `
          <div class="match-group" data-group-idx="${idx}" data-ym="${escHtml(ym)}">
            <div class="date-banner">
              <span class="date-banner-title">${escHtml(day)}</span>
              <span class="date-banner-count">共${items.length}个视频</span>
            </div>
            <div class="video-grid">
              ${items.map((it) => renderVideoCardHtml(it.match, it.video, true)).join('')}
            </div>
          </div>
        `;
      });
    } else {
      renderQueue = matches.map((m, idx) => {
        const ym = (m.dateDay || '').slice(0, 7);
        groupsMeta.push({ ym, day: m.dateDay, videoCount: m.videos.length });
        return () => renderMatchGroupHtml(m, idx);
      });
    }

    buildDateRail(groupsMeta);
    appendNextRenderBatch(container, RENDER_BATCH);

    if (preserveScroll && targetScrollTop > 0) {
      // Render enough batches so scrollHeight covers targetScrollTop
      let safety = 0;
      while (container.scrollHeight < targetScrollTop + container.clientHeight && renderCursor < renderQueue.length && safety < 25) {
        appendNextRenderBatch(container, RENDER_BATCH);
        safety++;
      }
      requestAnimationFrame(() => {
        container.scrollTop = targetScrollTop;
        syncActiveDateRail();
      });
    } else {
      container.scrollTop = 0;
      state.savedScrollTop = 0;
    }
  }

  function renderSnapshots() {
    const container = $('#snapshots-content');
    const snaps = (state.library && state.library.snapshots) || [];
    if (snaps.length === 0) {
      container.innerHTML = `<div class="empty-state">未在当前账号的本地快照库中检测到游戏截图。</div>`;
      return;
    }

    container.innerHTML = `
      <div class="snapshot-grid">
        ${snaps
          .map(
            (s) => `
          <article class="snapshot-card" data-snap-id="${escHtml(s.id)}">
            <img class="snapshot-thumb" loading="lazy" src="${mediaUrl(s.thumb)}" alt="" />
            <div class="snapshot-info">
              <span>${escHtml(s.agent.cn)} · ${escHtml(s.map.cn)} ${s.stats ? `(${s.stats.kills}/${s.stats.deaths}/${s.stats.assists})` : ''}</span>
              <span style="color:#8f96a0;">${escHtml(s.dateDay)}</span>
            </div>
          </article>
        `,
          )
          .join('')}
      </div>
    `;
  }

  function updateBatchBar() {
    const count = state.selectedVideoIds.size;
    const bar = $('#batch-bar');
    if (count > 0) {
      $('#batch-count').textContent = `已选 ${count} 个视频`;
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  }

  // ==================== DETAIL / VIDEO PLAYER VIEW ====================
  function openVideoDetail(matchId, videoId) {
    const lib = state.library;
    if (!lib) return;
    const match = lib.matches.find((m) => m.matchId === matchId);
    if (!match) return;
    const video = match.videos.find((v) => v.videoId === videoId) || match.videos[0];
    if (!video) return;

    // Save current gallery scroll position BEFORE switching away!
    if (state.view === 'manager') {
      state.savedScrollTop = $('#moments-content').scrollTop;
    }

    exitEditorMode();

    state.activeMatchId = match.matchId;
    state.activeVideoId = video.videoId;
    state.view = 'detail';

    // Populate Left Match Summary Card
    $('#detail-match-time').textContent = match.timeFull || match.timeShort || '--';
    const isWin = match.stats ? match.stats.hasWon : true;
    const topEl = $('#detail-match-top');
    topEl.className = `detail-match-top ${isWin ? 'win' : 'loss'}`;

    const heroImgEl = $('#detail-hero-img');
    const hasHero = match.agent && match.agent.cn !== '未知英雄' && match.agent.img;
    heroImgEl.src = hasHero ? assetUrl(match.agent.img) : '';
    heroImgEl.style.visibility = hasHero ? 'visible' : 'hidden';

    const resChar = $('#detail-result-char');
    resChar.textContent = match.stats ? (isWin ? '胜' : '败') : '录';
    resChar.className = `detail-result-char ${isWin ? 'win' : 'loss'}`;

    $('#detail-kda').textContent = match.stats
      ? `KDA ${match.stats.kills}/${match.stats.deaths}/${match.stats.assists}`
      : '历史录像';
    $('#detail-mode').textContent = (match.mode && match.mode.cn) || '--';
    $('#detail-score').textContent = match.stats
      ? `${match.stats.roundsWon} : ${match.stats.roundsLost}`
      : '--';
    $('#detail-combat-score').textContent = match.stats && match.stats.score ? String(match.stats.score) : '--';

    renderDetailClipList(match, video);
    loadVideoIntoPlayer(video);
    renderCurrentView();
  }

  function renderDetailClipList(match, activeVideo) {
    const listEl = $('#detail-clip-list');
    listEl.innerHTML = match.videos
      .map((v) => {
        const isActive = v.videoId === activeVideo.videoId;
        const durStr = formatDuration(v.durationMs, true);
        return `
          <div class="detail-clip-item ${isActive ? 'active' : ''}" data-video-id="${escHtml(v.videoId)}">
            <div class="detail-clip-header">
              <span class="detail-clip-name-wrap">
                ${isActive ? '<span style="color:#ffffff;font-size:11px;">▶</span>' : ''}
                <span class="detail-clip-name" title="${escHtml(v.name)}">${escHtml(v.name)}</span>
                ${svgScissorsSmall()}
              </span>
              <span class="detail-clip-dur">${durStr}</span>
            </div>
            ${
              isActive
                ? `
              <div class="detail-clip-actions">
                <button class="detail-action-btn" id="btn-detail-open-local" type="button">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="3" y="4" width="18" height="16" rx="2"/>
                    <polygon points="10,9 15,12 10,15" fill="currentColor" stroke="none"/>
                  </svg>
                  <span>打开本地视频</span>
                </button>
                <button class="detail-action-btn danger" id="btn-detail-delete" type="button">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="3 6 5 6 21 6"/>
                    <path d="M19 6l-1 14H6L5 6"/>
                    <path d="M10 11v6M14 11v6"/>
                    <path d="M9 6V4h6v2"/>
                  </svg>
                  <span>删除该视频</span>
                </button>
              </div>
            `
                : ''
            }
          </div>
        `;
      })
      .join('');
  }

  function getActiveVideo() {
    if (!state.library || !state.activeMatchId || !state.activeVideoId) return null;
    const m = state.library.matches.find((x) => x.matchId === state.activeMatchId);
    if (!m) return null;
    return m.videos.find((v) => v.videoId === state.activeVideoId) || null;
  }

  function syncSpeedUI(rate) {
    const r = Number(rate) || 1;
    state.playbackRate = r;
    const btn = $('#btn-speed');
    btn.textContent = Math.abs(r - 1) < 0.001 ? '倍速' : `${r}x`;
    btn.classList.toggle('active', Math.abs(r - 1) >= 0.001);
    $$('#speed-menu button').forEach((b) => {
      b.classList.toggle('active', Math.abs(Number(b.dataset.rate) - r) < 0.001);
    });
  }

  function loadVideoIntoPlayer(video) {
    const player = $('#video-player');
    $('#detail-slogan').textContent = video.slogan || '';
    $('#player-file-size').textContent = formatSizeMBCompact(video.size);
    $('#time-current').textContent = '00:00';
    $('#time-total').textContent = `/${formatDuration(video.durationMs, true)}`;
    $('#timeline-progress').style.width = '0%';
    $('#kill-popover').classList.add('hidden');
    $('#speed-menu').classList.add('hidden');

    // Reset playback speed to normal 1.0x when opening a new video and keep UI strictly synced
    player.pause();
    player.defaultPlaybackRate = 1;
    player.playbackRate = 1;
    syncSpeedUI(1);

    player.src = mediaUrl(video.src);
    player.loop = state.isLooping;
    player.load();
    player.playbackRate = 1;
    player.play().catch(() => {});

    renderKillMarkers(video);
    renderKillPopover(video);
    syncPlayPauseIcon();
  }

  function renderKillMarkers(video, actualDurationSec = null) {
    const markersEl = $('#timeline-markers');
    const kills = video.kills || [];
    const totalMs = actualDurationSec && actualDurationSec > 0
      ? actualDurationSec * 1000
      : (video.durationMs || 0);

    if (!totalMs || kills.length === 0) {
      markersEl.innerHTML = '';
      return;
    }

    markersEl.innerHTML = kills
      .map((k, idx) => {
        const pct = Math.max(0.5, Math.min(99.5, (k.timeMs / totalMs) * 100));
        return `<div class="kill-dot" data-kill-idx="${idx}" style="left:${pct.toFixed(3)}%"></div>`;
      })
      .join('');
  }

  function renderKillPopover(video) {
    const kills = video.kills || [];
    $('#kill-popover-count').textContent = `${kills.length} 次击杀`;
    const listEl = $('#kill-popover-list');
    if (kills.length === 0) {
      listEl.innerHTML = `<div style="padding:14px 12px;color:#8c939e;font-size:12px;">该片段无结构化击杀时间轴记录</div>`;
      return;
    }
    listEl.innerHTML = kills
      .map((k, idx) => {
        const tStr = formatDuration(k.timeMs, true);
        const roundTag = k.roundId ? `R${k.roundId}` : `#${idx + 1}`;
        const victim = k.killedName ? `击杀 ${escHtml(k.killedName)}` : `击杀 #${idx + 1}`;
        const weapon = k.weapon ? ` · ${escHtml(k.weapon)}` : '';
        const hs = k.headshot ? `<span class="kill-row-hs">爆头</span>` : '';
        return `
          <div class="kill-row" data-jump-ms="${k.timeMs}">
            <span class="kill-row-dot"></span>
            <span class="kill-row-time">${tStr}</span>
            <span style="color:#8f96a0;">${roundTag}</span>
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${victim}${weapon}</span>
            ${hs}
          </div>
        `;
      })
      .join('');
  }

  // ==================== 1:1 VISUAL MULTI-SEGMENT CLIP EDITOR ====================
  function enterEditorMode() {
    const player = $('#video-player');
    const v = getActiveVideo();
    if (!v) return;
    const dur = player.duration && Number.isFinite(player.duration) && player.duration > 0
      ? player.duration
      : (v.durationMs || 10000) / 1000;

    state.editor.active = true;
    state.editor.duration = dur;
    state.editor.segments = [{ id: 1, start: 0, end: dur }];
    state.editor.selectedIdx = 0;

    $('#btn-trim').classList.add('active');
    $('#btn-trim-label').textContent = '取消剪辑';
    $$('.editor-only').forEach((el) => el.classList.remove('hidden'));
    $('#timeline-wrap').classList.add('hidden');
    $('#editor-timeline-wrap').classList.remove('hidden');
    $('#editor-aside').classList.remove('hidden');
    $('#detail-footer-hint').textContent = '按住下方青色光标手柄可拖动画面，拖动白色两端可裁剪片段，按住片段可拖拽位置 · 按 S 分割';

    renderEditorTimeline();
    renderEditorKillPins(v, dur);
    updateEditorPlayhead();
  }

  function exitEditorMode() {
    state.editor.active = false;
    state.editor.drag = null;
    $('#btn-trim').classList.remove('active');
    $('#btn-trim-label').textContent = '剪辑';
    $$('.editor-only').forEach((el) => el.classList.add('hidden'));
    $('#timeline-wrap').classList.remove('hidden');
    $('#editor-timeline-wrap').classList.add('hidden');
    $('#editor-aside').classList.add('hidden');
    $('#detail-footer-hint').textContent = '空格可操控播放或暂停 · ←/→ 快退/快进5秒 · [ / ] 切换击杀红点';
  }

  function renderEditorTimeline() {
    const { duration, segments, selectedIdx } = state.editor;
    if (!duration) return;

    const segsEl = $('#editor-segments');
    segsEl.innerHTML = segments
      .map((seg, idx) => {
        const leftPct = (seg.start / duration) * 100;
        const widthPct = Math.max(0.5, ((seg.end - seg.start) / duration) * 100);
        const isSel = idx === selectedIdx;
        return `
          <div class="editor-seg ${isSel ? 'selected' : ''}" data-seg-idx="${idx}" style="left:${leftPct.toFixed(3)}%;width:${widthPct.toFixed(3)}%;">
            ${
              isSel
                ? `
              <span class="seg-time-tag left">${formatDuration(seg.start, false)}</span>
              <span class="seg-time-tag right">${formatDuration(seg.end, false)}</span>
              <div class="seg-handle left" data-handle="left" data-seg-idx="${idx}"></div>
              <div class="seg-handle right" data-handle="right" data-seg-idx="${idx}"></div>
            `
                : ''
            }
          </div>
        `;
      })
      .join('');

    // Update right sidebar summary
    const totalOut = segments.reduce((a, s) => a + (s.end - s.start), 0);
    $('#editor-seg-count').textContent = `${segments.length} 段`;
    $('#editor-out-dur').textContent = formatDuration(totalOut, false);
    $('#btn-seg-delete').disabled = segments.length <= 1;
    $('#btn-seg-delete').style.opacity = segments.length <= 1 ? '0.4' : '1';
  }

  function renderEditorKillPins(video, durationSec) {
    const pinsEl = $('#editor-kill-pins');
    const kills = video.kills || [];
    if (!durationSec || kills.length === 0) {
      pinsEl.innerHTML = '';
      return;
    }

    // Group kills within 1.5s into one cluster badge (e.g. "2" or "1", matching official screenshot!)
    const clusters = [];
    for (const k of kills) {
      const tSec = k.timeMs / 1000;
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(tSec - last.tSec) < 1.8) {
        last.kills.push(k);
      } else {
        clusters.push({ tSec, kills: [k] });
      }
    }

    pinsEl.innerHTML = clusters
      .map((c) => {
        const pct = Math.max(1.5, Math.min(98.5, (c.tSec / durationSec) * 100));
        const tip = c.kills
          .map((k) => `${formatDuration(k.timeMs, true)} ${k.killedName || '击杀'}${k.weapon ? `(${k.weapon})` : ''}`)
          .join(' / ');
        return `
          <div class="editor-kill-pin" data-jump-sec="${c.tSec.toFixed(3)}" style="left:${pct.toFixed(3)}%;" title="${escHtml(tip)}">
            <div class="pin-dot"></div>
            <div class="pin-stem"></div>
            <div class="pin-badge">${c.kills.length}</div>
            <div class="pin-skull">${svgKillCross()}</div>
          </div>
        `;
      })
      .join('');
  }

  function updateEditorPlayhead() {
    if (!state.editor.active || !state.editor.duration) return;
    const player = $('#video-player');
    const pct = Math.max(0, Math.min(100, ((player.currentTime || 0) / state.editor.duration) * 100));
    $('#editor-playhead').style.left = `${pct.toFixed(3)}%`;
  }

  function splitSegmentAtPlayhead() {
    if (!state.editor.active) return;
    const player = $('#video-player');
    const t = player.currentTime || 0;
    const segs = state.editor.segments;
    const idx = segs.findIndex((s) => t > s.start + 0.4 && t < s.end - 0.4);
    if (idx === -1) {
      showToast('请将播放进度移到某个片段内部（距两端至少 0.4 秒）再分割');
      return;
    }
    const target = segs[idx];
    const leftSeg = { id: Date.now() + Math.random(), start: target.start, end: t };
    const rightSeg = { id: Date.now() + Math.random() + 1, start: t, end: target.end };
    segs.splice(idx, 1, leftSeg, rightSeg);
    state.editor.selectedIdx = idx + 1;
    renderEditorTimeline();
    showHud(`][ 已在 ${formatDuration(t, false)} 处分割`);
  }

  function deleteSelectedSegment() {
    if (!state.editor.active) return;
    const segs = state.editor.segments;
    if (segs.length <= 1) {
      showToast('至少需要保留 1 个视频片段');
      return;
    }
    segs.splice(state.editor.selectedIdx, 1);
    state.editor.selectedIdx = Math.max(0, Math.min(state.editor.selectedIdx, segs.length - 1));
    renderEditorTimeline();
    showHud('🗑 已删除选中片段');
  }

  async function saveEditedVideo() {
    if (!state.editor.active || state.editor.segments.length === 0) return;
    const btn = $('#btn-save-clip');
    btn.disabled = true;
    btn.textContent = '正在导出...';
    try {
      const segments = state.editor.segments.map((s) => ({
        startSec: Number(s.start.toFixed(3)),
        endSec: Number(s.end.toFixed(3)),
      }));
      const res = await api('/api/trim-video', {
        method: 'POST',
        body: JSON.stringify({ videoId: state.activeVideoId, segments }),
      });
      state.library = {
        ...state.library,
        ...res.library,
        storageBytes: res.storageBytes,
        storageInfo: res.storageInfo,
      };
      state.galleryDirty = true;
      updateStorageUI(res.storageBytes, res.storageInfo);
      exitEditorMode();
      showToast(`已保存至原对局目录：${res.clip.name}`, 3600);
      openVideoDetail(state.activeMatchId, res.clip.videoId);
    } catch (err) {
      showToast(`剪辑导出失败: ${err.message}`, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = '保存视频';
    }
  }

  // ==================== PLAYER CONTROLS ====================
  function syncPlayPauseIcon() {
    const player = $('#video-player');
    const paused = player.paused || player.ended;
    $('#icon-play').classList.toggle('hidden', !paused);
    $('#icon-pause').classList.toggle('hidden', paused);
  }

  function togglePlayPause() {
    const player = $('#video-player');
    if (!player.src) return;
    if (player.paused || player.ended) {
      if (state.editor.active && state.editor.segments.length > 0) {
        const cur = player.currentTime || 0;
        const inSeg = state.editor.segments.some((s) => cur >= s.start - 0.05 && cur <= s.end - 0.05);
        if (!inSeg) {
          player.currentTime = state.editor.segments[0].start;
        }
      }
      player.play().catch(() => {});
      showHud('▶ 播放');
    } else {
      player.pause();
      showHud('⏸ 暂停');
    }
  }

  function jumpToKillMs(ms, preRollSec = 1.2) {
    const player = $('#video-player');
    const targetSec = Math.max(0, ms / 1000 - preRollSec);
    player.currentTime = targetSec;
    if (player.paused) player.play().catch(() => {});
    updateEditorPlayhead();
    showHud(`● 跳转至 ${formatDuration(ms, true)}`);
  }

  function jumpRelativeKill(direction) {
    const video = getActiveVideo();
    if (!video || !video.kills || video.kills.length === 0) return;
    const player = $('#video-player');
    const curMs = player.currentTime * 1000;
    const kills = video.kills;
    if (direction > 0) {
      const next = kills.find((k) => k.timeMs > curMs + 1600) || kills[0];
      jumpToKillMs(next.timeMs);
    } else {
      const prevList = kills.filter((k) => k.timeMs < curMs - 600);
      const prev = prevList.length > 0 ? prevList[prevList.length - 1] : kills[kills.length - 1];
      jumpToKillMs(prev.timeMs);
    }
  }

  function setPlaybackRate(rate) {
    const player = $('#video-player');
    player.defaultPlaybackRate = rate;
    player.playbackRate = rate;
    syncSpeedUI(rate);
    $('#speed-menu').classList.add('hidden');
    showHud(`倍速 ${rate}x`);
  }

  // ==================== DELETE ACTION ====================
  async function deleteVideos(videoIds) {
    if (!videoIds || videoIds.length === 0) return;
    const label = videoIds.length === 1
      ? '确定将该视频移入 Windows 回收站吗？（若该对局已无其他视频，将自动把整个对局文件夹一并移入回收站）'
      : `确定将选中的 ${videoIds.length} 个视频移入 Windows 回收站吗？（空对局文件夹也会一并清理）`;
    if (!window.confirm(label)) return;

    try {
      const res = await api('/api/delete-video', {
        method: 'POST',
        body: JSON.stringify({ videoIds }),
      });
      for (const id of videoIds) state.selectedVideoIds.delete(id);
      state.library = {
        ...state.library,
        ...res.library,
        storageBytes: res.storageBytes,
        storageInfo: res.storageInfo,
      };
      state.galleryDirty = true;
      updateStorageUI(res.storageBytes, res.storageInfo);
      buildDropdownMenus();

      if (state.view === 'detail' && videoIds.includes(state.activeVideoId)) {
        const match = state.library.matches.find((m) => m.matchId === state.activeMatchId);
        if (match && match.videos.length > 0) {
          openVideoDetail(match.matchId, match.videos[0].videoId);
        } else {
          exitEditorMode();
          state.activeMatchId = null;
          state.activeVideoId = null;
          state.view = 'manager';
          $('#video-player').pause();
          $('#tab-detail').classList.add('hidden');
          renderCurrentView();
        }
      } else {
        renderMoments(true);
      }

      const folderMsg = res.deletedFolders && res.deletedFolders.length > 0
        ? `（已同时清理 ${res.deletedFolders.length} 个空对局文件夹）`
        : '';
      showToast(`已将 ${videoIds.length} 个视频移入回收站${folderMsg}`, 3400);
    } catch (err) {
      showToast(`删除失败: ${err.message}`);
    }
  }

  function openSettingsModal() {
    const lib = state.library;
    if (!lib) return;
    $('#settings-cur-nick').textContent = lib.nick || (lib.openid ? `账号 ${lib.openid}` : '当前目录');
    $('#settings-cur-dir').textContent = lib.videoDir || '--';
    $('#chk-include-historical').checked = Boolean(lib.includeHistorical);
    $('#input-ffmpeg-path').value = lib.ffmpegPath || '';
    $('#modal-settings').classList.remove('hidden');
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    // Top tabs
    $('#tab-manager').addEventListener('click', () => {
      state.view = 'manager';
      $('#video-player').pause();
      renderCurrentView();
    });

    $('#tab-detail').addEventListener('click', (e) => {
      if (e.target.id === 'close-detail-tab') {
        e.stopPropagation();
        $('#video-player').pause();
        exitEditorMode();
        state.activeVideoId = null;
        state.activeMatchId = null;
        state.view = 'manager';
        $('#tab-detail').classList.add('hidden');
        renderCurrentView();
        return;
      }
      if (state.activeVideoId) {
        if (state.view === 'manager') {
          state.savedScrollTop = $('#moments-content').scrollTop;
        }
        state.view = 'detail';
        renderCurrentView();
      }
    });

    $('#btn-top-refresh').addEventListener('click', () => {
      state.savedScrollTop = $('#moments-content').scrollTop;
      loadLibrary(true).then(() => showToast('已重新扫描本地视频库并更新空间统计'));
    });

    // Quick account switcher (clicking top-right account pill)
    $('#account-pill').addEventListener('click', async () => {
      try {
        const res = await api('/api/discover');
        showOnboarding(res.accounts || [], true, res.ffmpegPath || '');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Onboarding overlay events
    $('#btn-onboarding-close').addEventListener('click', hideOnboarding);
    $('#onboarding-body').addEventListener('click', (e) => {
      const card = e.target.closest('.ob-account-card');
      if (!card) return;
      selectOnboardingDir(card.dataset.obDir);
    });
    $('#btn-onboarding-pick').addEventListener('click', async () => {
      try {
        const res = await api('/api/pick-folder', { method: 'POST' });
        if (res.path) $('#onboarding-dir-input').value = res.path;
      } catch (err) {
        showToast(err.message);
      }
    });
    $('#btn-onboarding-enter').addEventListener('click', () => {
      selectOnboardingDir($('#onboarding-dir-input').value);
    });
    $('#btn-smb-connect').addEventListener('click', async () => {
      const btn = $('#btn-smb-connect');
      const smbPath = $('#onboarding-dir-input').value.trim();
      const username = $('#smb-user-input').value.trim();
      const password = $('#smb-pass-input').value;
      const persist = $('#smb-persist-chk').checked;
      if (!username) {
        showToast('请输入 SMB 用户名');
        return;
      }
      btn.disabled = true;
      btn.textContent = '连接中...';
      try {
        await api('/api/smb-connect', {
          method: 'POST',
          body: JSON.stringify({ path: smbPath, username, password, persist }),
        });
        showToast('SMB 共享连接成功，正在加载视频...');
        await selectOnboardingDir(smbPath);
      } catch (err) {
        showToast(`SMB 连接失败: ${err.message}`, 4500);
      } finally {
        btn.disabled = false;
        btn.textContent = '连接并进入';
      }
    });
    $('#btn-onboarding-rescan').addEventListener('click', async () => {
      try {
        const res = await api('/api/discover');
        const allowClose = !$('#btn-onboarding-close').classList.contains('hidden');
        showOnboarding(res.accounts || [], allowClose, res.ffmpegPath || '');
        showToast(`重新检测完成，共发现 ${(res.accounts || []).length} 个目录`);
      } catch (err) {
        showToast(err.message);
      }
    });

    // Primary tabs: 时刻 / 截图
    $$('.primary-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.section === 'moments') {
          state.savedScrollTop = $('#moments-content').scrollTop;
        }
        $$('.primary-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.section = btn.dataset.section;
        renderCurrentView();
      });
    });

    // Dropdown open/close
    $$('.dropdown-trigger').forEach((trigger) => {
      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const dd = trigger.closest('.dropdown');
        const wasOpen = dd.classList.contains('open');
        closeAllDropdowns();
        if (!wasOpen) dd.classList.add('open');
      });
    });

    document.addEventListener('click', () => {
      closeAllDropdowns();
      $('#speed-menu').classList.add('hidden');
    });

    $('#dd-hero-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.filters.hero = item.dataset.val;
      closeAllDropdowns();
      buildDropdownMenus();
      renderMoments(false);
    });

    $('#dd-mode-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.filters.mode = item.dataset.val;
      closeAllDropdowns();
      buildDropdownMenus();
      renderMoments(false);
    });

    $('#dd-type-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.filters.type = item.dataset.val;
      closeAllDropdowns();
      buildDropdownMenus();
      renderMoments(false);
    });

    $('#dd-sort-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.filters.sort = item.dataset.val;
      closeAllDropdowns();
      buildDropdownMenus();
      renderMoments(false);
    });

    $('#btn-reset-filters').addEventListener('click', () => {
      state.filters.hero = '';
      state.filters.mode = '';
      state.filters.type = '';
      buildDropdownMenus();
      renderMoments(false);
    });

    // Track scroll position & active month on Date Jump Rail
    let scrollRaf = null;
    $('#moments-content').addEventListener('scroll', () => {
      state.savedScrollTop = $('#moments-content').scrollTop;
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        syncActiveDateRail();
      });
    });

    // Date Quick-Jump Rail click / drag / hover
    const dateRail = $('#date-rail');
    function railIndexFromClientY(clientY) {
      const items = $$('.date-rail-item');
      if (items.length === 0) return -1;
      let bestIdx = 0;
      let bestDist = Infinity;
      items.forEach((el, i) => {
        const r = el.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        const d = Math.abs(clientY - mid);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      });
      return bestIdx;
    }

    dateRail.addEventListener('mousedown', (e) => {
      e.preventDefault();
      state.isDraggingRail = true;
      const idx = railIndexFromClientY(e.clientY);
      if (idx >= 0) jumpToDateRailIndex(idx, true);
    });

    dateRail.addEventListener('mousemove', (e) => {
      const idx = railIndexFromClientY(e.clientY);
      if (idx < 0) return;
      if (state.isDraggingRail) {
        jumpToDateRailIndex(idx, true);
      } else {
        const item = state.dateIndex[idx];
        const itemEl = $(`.date-rail-item[data-rail-idx="${idx}"]`);
        const bubble = $('#date-rail-bubble');
        if (item && itemEl) {
          const railRect = dateRail.getBoundingClientRect();
          const itemRect = itemEl.getBoundingClientRect();
          bubble.style.top = `${itemRect.top - railRect.top + itemRect.height / 2}px`;
          bubble.textContent = `${item.full} · ${item.count}个视频`;
          bubble.classList.remove('hidden');
        }
      }
    });

    dateRail.addEventListener('mouseleave', () => {
      if (!state.isDraggingRail) {
        $('#date-rail-bubble').classList.add('hidden');
      }
    });

    // Moments gallery delegated events
    $('#moments-content').addEventListener('click', (e) => {
      const locateBtn = e.target.closest('.btn-card-locate');
      if (locateBtn) {
        e.stopPropagation();
        api('/api/open-file', {
          method: 'POST',
          body: JSON.stringify({ videoId: locateBtn.dataset.videoId }),
        }).catch((err) => showToast(err.message));
        return;
      }

      if (e.target.classList.contains('match-checkbox')) {
        const matchId = e.target.dataset.matchId;
        const { matches } = getFilteredMatches();
        const match = matches.find((m) => m.matchId === matchId);
        if (match) {
          for (const v of match.videos) {
            if (e.target.checked) state.selectedVideoIds.add(v.videoId);
            else state.selectedVideoIds.delete(v.videoId);
          }
          // Toggle card selected classes in-place without losing scroll!
          const groupEl = e.target.closest('.match-group');
          if (groupEl) {
            groupEl.querySelectorAll('.video-card').forEach((card) => {
              card.classList.toggle('selected', state.selectedVideoIds.has(card.dataset.videoId));
            });
          }
          updateBatchBar();
        }
        return;
      }

      const card = e.target.closest('.video-card');
      if (card) {
        openVideoDetail(card.dataset.matchId, card.dataset.videoId);
      }
    });

    // Batch actions
    $('#btn-batch-delete').addEventListener('click', () => {
      deleteVideos([...state.selectedVideoIds]);
    });
    $('#btn-batch-clear').addEventListener('click', () => {
      state.selectedVideoIds.clear();
      $$('.video-card.selected').forEach((c) => c.classList.remove('selected'));
      $$('.match-checkbox:checked').forEach((c) => { c.checked = false; });
      updateBatchBar();
    });

    // Snapshots lightbox
    $('#snapshots-content').addEventListener('click', (e) => {
      const card = e.target.closest('.snapshot-card');
      if (!card || !state.library) return;
      const snap = state.library.snapshots.find((s) => s.id === card.dataset.snapId);
      if (!snap) return;
      state.lightboxSnapshot = snap;
      $('#lightbox-img').src = mediaUrl(snap.src);
      $('#lightbox-meta').textContent = `${snap.agent.cn} · ${snap.map.cn} · ${snap.mode.cn}${snap.stats ? ` · KDA ${snap.stats.kills}/${snap.stats.deaths}/${snap.stats.assists}` : ''} · ${snap.timeStr}`;
      $('#modal-lightbox').classList.remove('hidden');
    });

    $('#btn-lightbox-open').addEventListener('click', () => {
      if (!state.lightboxSnapshot) return;
      api('/api/open-file', {
        method: 'POST',
        body: JSON.stringify({ path: state.lightboxSnapshot.src }),
      }).catch((err) => showToast(err.message));
    });

    // Settings & Root folder buttons
    $('#btn-settings').addEventListener('click', openSettingsModal);
    $('#btn-open-root').addEventListener('click', () => {
      api('/api/open-folder', { method: 'POST' }).catch((err) => showToast(err.message));
    });

    $('#btn-settings-switch-acc').addEventListener('click', async () => {
      $('#modal-settings').classList.add('hidden');
      try {
        const res = await api('/api/discover');
        showOnboarding(res.accounts || [], true, res.ffmpegPath || '');
      } catch (err) {
        showToast(err.message);
      }
    });

    $('#btn-save-settings').addEventListener('click', async () => {
      const includeHistorical = $('#chk-include-historical').checked;
      const ffmpegPath = $('#input-ffmpeg-path').value.trim();
      try {
        const data = await api('/api/settings', {
          method: 'POST',
          body: JSON.stringify({ includeHistorical, ffmpegPath }),
        });
        state.library = data;
        state.galleryDirty = true;
        state.savedScrollTop = 0;
        updateStorageUI(data.storageBytes, data.storageInfo);
        buildDropdownMenus();
        renderCurrentView();
        $('#modal-settings').classList.add('hidden');
        showToast(`设置已保存，当前共加载 ${data.totalVideos} 个视频`);
      } catch (err) {
        showToast(err.message);
      }
    });

    // Detail sidebar clip list & buttons
    $('#detail-clip-list').addEventListener('click', (e) => {
      if (e.target.closest('#btn-detail-open-local')) {
        e.stopPropagation();
        if (state.activeVideoId) {
          api('/api/open-file', {
            method: 'POST',
            body: JSON.stringify({ videoId: state.activeVideoId }),
          }).catch((err) => showToast(err.message));
        }
        return;
      }
      if (e.target.closest('#btn-detail-delete')) {
        e.stopPropagation();
        if (state.activeVideoId) deleteVideos([state.activeVideoId]);
        return;
      }
      const item = e.target.closest('.detail-clip-item');
      if (item && item.dataset.videoId !== state.activeVideoId) {
        openVideoDetail(state.activeMatchId, item.dataset.videoId);
      }
    });

    // Video Player Events
    const player = $('#video-player');

    player.addEventListener('click', togglePlayPause);
    player.addEventListener('dblclick', () => $('#btn-fullscreen').click());
    player.addEventListener('play', syncPlayPauseIcon);
    player.addEventListener('pause', syncPlayPauseIcon);
    player.addEventListener('ended', syncPlayPauseIcon);
    player.addEventListener('ratechange', () => syncSpeedUI(player.playbackRate));

    player.addEventListener('loadedmetadata', () => {
      const dur = player.duration || 0;
      $('#time-total').textContent = `/${formatDuration(dur, false)}`;
      const v = getActiveVideo();
      if (v) renderKillMarkers(v, dur);
      if (state.editor.active && dur > 0) {
        state.editor.duration = dur;
        renderEditorTimeline();
        if (v) renderEditorKillPins(v, dur);
      }
    });

    player.addEventListener('timeupdate', () => {
      if (state.isScrubbing || state.editor.drag) return;
      const cur = player.currentTime || 0;
      const dur = player.duration || 0;
      $('#time-current').textContent = formatDuration(cur, false);
      if (dur > 0) {
        const pct = Math.min(100, (cur / dur) * 100);
        $('#timeline-progress').style.width = `${pct.toFixed(3)}%`;
      }

      // In Edit Mode: keep playhead synced and skip over deleted/trimmed gaps during preview playback!
      if (state.editor.active) {
        updateEditorPlayhead();
        if (!player.paused && state.editor.segments.length > 0) {
          const segs = state.editor.segments;
          const activeSeg = segs.find((s) => cur >= s.start - 0.08 && cur <= s.end - 0.04);
          if (!activeSeg) {
            const nextSeg = segs.find((s) => s.start > cur - 0.05);
            if (nextSeg) {
              player.currentTime = nextSeg.start;
            } else if (state.isLooping) {
              player.currentTime = segs[0].start;
            } else {
              player.pause();
            }
          }
        }
      }
    });

    player.addEventListener('progress', () => {
      const dur = player.duration || 0;
      if (dur > 0 && player.buffered.length > 0) {
        const end = player.buffered.end(player.buffered.length - 1);
        $('#timeline-buffered').style.width = `${Math.min(100, (end / dur) * 100).toFixed(2)}%`;
      }
    });

    $('#btn-play-pause').addEventListener('click', togglePlayPause);

    $('#btn-loop').addEventListener('click', () => {
      if (player.ended) {
        player.currentTime = state.editor.active && state.editor.segments[0] ? state.editor.segments[0].start : 0;
        player.play().catch(() => {});
        return;
      }
      state.isLooping = !state.isLooping;
      player.loop = state.isLooping;
      $('#btn-loop').classList.toggle('active', state.isLooping);
      showHud(state.isLooping ? '↻ 已开启循环播放' : '已关闭循环播放');
    });

    // Speed menu
    $('#btn-speed').addEventListener('click', (e) => {
      e.stopPropagation();
      $('#speed-menu').classList.toggle('hidden');
    });
    $('#speed-menu').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-rate]');
      if (!btn) return;
      e.stopPropagation();
      setPlaybackRate(Number(btn.dataset.rate));
    });

    // Kill info popover
    $('#btn-kill-info').addEventListener('click', () => {
      const pop = $('#kill-popover');
      pop.classList.toggle('hidden');
      $('#btn-kill-info').classList.toggle('active', !pop.classList.contains('hidden'));
    });

    $('#kill-popover-list').addEventListener('click', (e) => {
      const row = e.target.closest('.kill-row');
      if (!row) return;
      jumpToKillMs(Number(row.dataset.jumpMs));
    });

    // Volume & Mute
    const volSlider = $('#volume-slider');
    volSlider.addEventListener('input', () => {
      player.volume = Number(volSlider.value);
      player.muted = player.volume === 0;
      $('#icon-vol-on').classList.toggle('hidden', player.muted);
      $('#icon-vol-off').classList.toggle('hidden', !player.muted);
    });

    $('#btn-mute').addEventListener('click', () => {
      player.muted = !player.muted;
      $('#icon-vol-on').classList.toggle('hidden', player.muted);
      $('#icon-vol-off').classList.toggle('hidden', !player.muted);
      showHud(player.muted ? '🔇 静音' : '🔊 取消静音');
    });

    // Fullscreen
    $('#btn-fullscreen').addEventListener('click', () => {
      const stage = $('#video-stage');
      if (!document.fullscreenElement) {
        (stage.requestFullscreen ? stage.requestFullscreen() : player.requestFullscreen()).catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });

    // Visual Clip Editor Toggle / Split / Delete / Save
    $('#btn-trim').addEventListener('click', () => {
      if (state.editor.active) exitEditorMode();
      else enterEditorMode();
    });
    $('#btn-seg-split').addEventListener('click', splitSegmentAtPlayhead);
    $('#btn-seg-delete').addEventListener('click', deleteSelectedSegment);
    $('#btn-save-clip').addEventListener('click', saveEditedVideo);

    // Editor Track Interactions:
    // - ONLY the lower cyan playhead handle (#editor-playhead-handle) or empty area below track drags the playhead
    // - Segment track & white trim handles (.seg-handle) are NEVER obstructed by the playhead!
    const editorTrack = $('#editor-track');
    const editorPlayhead = $('#editor-playhead');
    const editorPlayheadHandle = $('#editor-playhead-handle');
    const editorPlayheadTip = $('#editor-playhead-tip');

    function startPlayheadScrub(e) {
      if (!state.editor.active || !state.editor.duration) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = editorTrack.getBoundingClientRect();
      const wasPlaying = !player.paused;
      if (wasPlaying) player.pause();
      state.editor.drag = { mode: 'playhead', rect, wasPlaying };
      editorPlayhead.classList.add('dragging');
      editorPlayheadTip.classList.remove('hidden');
      scrubEditorPlayhead(e.clientX, rect);
    }

    function scrubEditorPlayhead(clientX, rect) {
      const dur = state.editor.duration;
      if (!dur) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const t = ratio * dur;
      player.currentTime = t;
      const tStr = formatDuration(t, false);
      $('#time-current').textContent = tStr;
      editorPlayheadTip.textContent = tStr;
      editorPlayhead.style.left = `${(ratio * 100).toFixed(3)}%`;
    }

    editorPlayheadHandle.addEventListener('mousedown', startPlayheadScrub);

    editorTrack.addEventListener('mousedown', (e) => {
      if (!state.editor.active || !state.editor.duration) return;
      if (e.target.closest('#editor-playhead-handle')) return;
      const rect = editorTrack.getBoundingClientRect();
      const dur = state.editor.duration;
      const segs = state.editor.segments;

      const handleEl = e.target.closest('.seg-handle');
      if (handleEl) {
        e.preventDefault();
        const segIdx = Number(handleEl.dataset.segIdx);
        const mode = handleEl.dataset.handle;
        const seg = segs[segIdx];
        const minBound = segIdx > 0 ? segs[segIdx - 1].end : 0;
        const maxBound = segIdx < segs.length - 1 ? segs[segIdx + 1].start : dur;
        state.editor.selectedIdx = segIdx;
        state.editor.drag = { mode, segIdx, startX: e.clientX, origStart: seg.start, origEnd: seg.end, minBound, maxBound, rect };
        return;
      }

      const segEl = e.target.closest('.editor-seg');
      if (segEl) {
        e.preventDefault();
        const segIdx = Number(segEl.dataset.segIdx);
        const seg = segs[segIdx];
        const minBound = segIdx > 0 ? segs[segIdx - 1].end : 0;
        const maxBound = segIdx < segs.length - 1 ? segs[segIdx + 1].start : dur;
        state.editor.selectedIdx = segIdx;
        renderEditorTimeline();

        // Seek playhead to clicked position
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        player.currentTime = ratio * dur;
        $('#time-current').textContent = formatDuration(ratio * dur, false);
        updateEditorPlayhead();

        state.editor.drag = { mode: 'move', segIdx, startX: e.clientX, origStart: seg.start, origEnd: seg.end, minBound, maxBound, rect };
        return;
      }

      // Click empty gap in track -> move playhead to clicked spot
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      player.currentTime = ratio * dur;
      $('#time-current').textContent = formatDuration(ratio * dur, false);
      updateEditorPlayhead();
    });

    $('#editor-kill-pins').addEventListener('click', (e) => {
      const pin = e.target.closest('.editor-kill-pin');
      if (!pin) return;
      const tSec = Number(pin.dataset.jumpSec);
      if (Number.isFinite(tSec)) {
        jumpToKillMs(tSec * 1000, 1.0);
      }
    });

    // Normal Timeline Scrubbing + Red Kill Dot Hover & Click
    const timelineBar = $('#timeline-bar');
    const tooltip = $('#timeline-tooltip');
    const hoverLine = $('#timeline-hover-line');

    function seekFromClientX(clientX) {
      const rect = timelineBar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const dur = player.duration || (getActiveVideo()?.durationMs || 0) / 1000;
      if (dur > 0) {
        player.currentTime = ratio * dur;
        $('#time-current').textContent = formatDuration(ratio * dur, false);
        $('#timeline-progress').style.width = `${(ratio * 100).toFixed(3)}%`;
      }
    }

    timelineBar.addEventListener('mousemove', (e) => {
      const rect = timelineBar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const dur = player.duration || (getActiveVideo()?.durationMs || 0) / 1000;

      hoverLine.style.left = `${(ratio * 100).toFixed(2)}%`;
      hoverLine.classList.remove('hidden');

      const dot = e.target.closest('.kill-dot');
      const v = getActiveVideo();
      if (dot && v && v.kills) {
        const k = v.kills[Number(dot.dataset.killIdx)];
        if (k) {
          const tStr = formatDuration(k.timeMs, true);
          const victim = k.killedName ? `击杀 ${escHtml(k.killedName)}` : `击杀 #${Number(dot.dataset.killIdx) + 1}`;
          const weapon = k.weapon ? ` (${escHtml(k.weapon)})` : '';
          const hs = k.headshot ? ' · 爆头' : '';
          tooltip.innerHTML = `<span class="tt-kill-tag">● ${tStr}</span>${victim}${weapon}${hs}`;
          tooltip.classList.add('is-kill');
          tooltip.style.left = `${Math.max(12, Math.min(88, ratio * 100))}%`;
          tooltip.classList.remove('hidden');
          return;
        }
      }

      tooltip.textContent = formatDuration(ratio * dur, false);
      tooltip.classList.remove('is-kill');
      tooltip.style.left = `${Math.max(5, Math.min(95, ratio * 100))}%`;
      tooltip.classList.remove('hidden');
    });

    timelineBar.addEventListener('mouseleave', () => {
      hoverLine.classList.add('hidden');
      tooltip.classList.add('hidden');
    });

    timelineBar.addEventListener('mousedown', (e) => {
      const dot = e.target.closest('.kill-dot');
      if (dot) {
        const v = getActiveVideo();
        const k = v && v.kills && v.kills[Number(dot.dataset.killIdx)];
        if (k) {
          jumpToKillMs(k.timeMs, e.shiftKey ? 0 : 1.2);
          return;
        }
      }
      state.isScrubbing = true;
      seekFromClientX(e.clientX);
    });

    // Global Mousemove & Mouseup (scrubbing, editor segment drag, date rail drag)
    window.addEventListener('mousemove', (e) => {
      if (state.isScrubbing) {
        seekFromClientX(e.clientX);
      }

      if (state.isDraggingRail) {
        const idx = railIndexFromClientY(e.clientY);
        if (idx >= 0) jumpToDateRailIndex(idx, true);
      }

      if (state.editor.drag) {
        const d = state.editor.drag;
        if (d.mode === 'playhead') {
          scrubEditorPlayhead(e.clientX, d.rect);
          return;
        }
        const deltaSec = ((e.clientX - d.startX) / d.rect.width) * state.editor.duration;
        const seg = state.editor.segments[d.segIdx];
        if (!seg) return;

        if (d.mode === 'left') {
          seg.start = Math.max(d.minBound, Math.min(d.origEnd - 0.5, d.origStart + deltaSec));
          player.currentTime = seg.start;
          $('#time-current').textContent = formatDuration(seg.start, false);
        } else if (d.mode === 'right') {
          seg.end = Math.min(d.maxBound, Math.max(d.origStart + 0.5, d.origEnd + deltaSec));
          player.currentTime = seg.end;
          $('#time-current').textContent = formatDuration(seg.end, false);
        } else if (d.mode === 'move' && Math.abs(e.clientX - d.startX) > 4) {
          const len = d.origEnd - d.origStart;
          const clampedStart = Math.max(d.minBound, Math.min(d.maxBound - len, d.origStart + deltaSec));
          seg.start = clampedStart;
          seg.end = clampedStart + len;
          player.currentTime = seg.start;
          $('#time-current').textContent = formatDuration(seg.start, false);
        }
        renderEditorTimeline();
        updateEditorPlayhead();
      }
    });

    window.addEventListener('mouseup', () => {
      state.isScrubbing = false;
      if (state.editor.drag) {
        const wasPlayhead = state.editor.drag.mode === 'playhead';
        const resume = state.editor.drag.wasPlaying;
        state.editor.drag = null;
        if (wasPlayhead) {
          editorPlayhead.classList.remove('dragging');
          editorPlayheadTip.classList.add('hidden');
          if (resume) player.play().catch(() => {});
        }
      }
      if (state.isDraggingRail) {
        state.isDraggingRail = false;
        $('#date-rail-bubble').classList.add('hidden');
      }
    });

    // Modals close & FAQ
    $('#btn-faq').addEventListener('click', () => $('#modal-faq').classList.remove('hidden'));
    $$('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const modal = document.getElementById(btn.dataset.close);
        if (modal) modal.classList.add('hidden');
      });
    });
    $$('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) bg.classList.add('hidden');
      });
    });

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        $$('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
        closeAllDropdowns();
        return;
      }

      if (state.view !== 'detail') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        player.currentTime = Math.min(player.duration || 0, player.currentTime + 5);
        updateEditorPlayhead();
        showHud('⏩ +5s');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        player.currentTime = Math.max(0, player.currentTime - 5);
        updateEditorPlayhead();
        showHud('⏪ -5s');
      } else if (e.key === ']') {
        e.preventDefault();
        jumpRelativeKill(1);
      } else if (e.key === '[') {
        e.preventDefault();
        jumpRelativeKill(-1);
      } else if (state.editor.active && e.key.toLowerCase() === 's') {
        e.preventDefault();
        splitSegmentAtPlayhead();
      } else if (state.editor.active && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        deleteSelectedSegment();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        player.volume = Math.min(1, player.volume + 0.1);
        volSlider.value = player.volume;
        showHud(`🔊 ${Math.round(player.volume * 100)}%`);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        player.volume = Math.max(0, player.volume - 0.1);
        volSlider.value = player.volume;
        showHud(`🔊 ${Math.round(player.volume * 100)}%`);
      } else if (e.key.toLowerCase() === 'm') {
        $('#btn-mute').click();
      } else if (e.key.toLowerCase() === 'f') {
        $('#btn-fullscreen').click();
      }
    });
  }

  // ==================== INIT ====================
  bindEvents();
  loadLibrary(false);
})();

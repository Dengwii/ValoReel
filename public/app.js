(() => {
  'use strict';

  // ==================== STATE ====================
  const state = {
    library: null,
    view: 'manager',       // 'manager' | 'detail'
    section: 'moments',    // 'moments' | 'snapshots'
    filters: {
      account: '',         // '' = 全部账号; else account.key
      hero: '',            // '' = 全部
      mode: '',            // '' = 全部模式
      types: new Set(),    // empty Set = 全部
      multiType: false,    // multi-select mode for video types
      showWholeMatch: false, // when type filter active, show ALL clips of matched matches
    },
    heroAvatarMap: new Map(), // heroCn -> remoteImgUrl
    selectedVideoIds: new Set(),
    favFilters: {
      kind: 'all',         // 'all' | 'video' | 'snapshot'
      account: '',         // '' = 全部账号
      type: '',            // '' | '六杀时刻' | '五杀时刻' | ...
      sort: 'favoritedAt', // 'favoritedAt' | 'matchTime' | 'size'
      query: '',
    },
    selectedFavKeys: new Set(), // 'video:<id>' | 'snapshot:<id>'
    snapFilters: {
      account: '',         // '' = 全部账号
      type: '',            // '' | 'match' | 'night' | 'hotkey'
      query: '',
    },
    activeMatchId: null,
    activeVideoId: null,
    isLooping: false,
    autoplayMatch: false,
    playbackRate: 1,
    isScrubbing: false,
    lightboxSnapshot: null,
    hudTimer: null,
    toastTimer: null,

    // Scroll persistence & Left fused date quick-jump rail
    savedScrollTop: 0,
    galleryDirty: true,
    dateIndex: [],
    isDraggingRail: false,

    // Visual Multi-Segment Clip Editor
    editor: {
      active: false,
      duration: 0,
      segments: [],        // [{ id, start, end }]
      selectedIdx: 0,
      drag: null,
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
    return `${Number(mb.toFixed(1))} MB`;
  }

  function formatSizeGB(bytes) {
    if (bytes === null || bytes === undefined) return '--G';
    return `${(bytes / (1024 ** 3)).toFixed(2)}G`;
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
    state.hudTimer = setTimeout(() => el.classList.add('hidden'), 1000);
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

  // ==================== CLIP BADGE CLASSIFICATION (Clean Chinese, NO 3K/4K prefixes) ====================
  function getClipBadgeMeta(video) {
    if (!video) return { label: '普通集锦', shortLabel: '普通集锦', cls: 'pill-normal' };
    if (video.group === '进阶剪辑' || video.type === '进阶剪辑') {
      return {
        label: video.name || '进阶剪辑',
        shortLabel: video.name || '进阶剪辑',
        cls: 'pill-edit',
      };
    }

    const t = video.type || '';
    if (t === '六杀时刻' || video.killCount >= 6) {
      return { label: '六杀', shortLabel: video.name || '六杀时刻', cls: 'pill-6k' };
    }
    if (t === '五杀时刻' || video.killCount === 5) {
      return { label: '五杀', shortLabel: video.name || '五杀时刻', cls: 'pill-ace' };
    }
    if (t === '四杀时刻' || video.killCount === 4) {
      return { label: '四杀', shortLabel: video.name || '四杀时刻', cls: 'pill-4k' };
    }
    if (t === '三杀时刻' || video.killCount === 3) {
      return { label: '三杀', shortLabel: video.name || '三杀时刻', cls: 'pill-3k' };
    }
    if (t === '精准预判') {
      return { label: '精准预判', shortLabel: video.name || '精准预判', cls: 'pill-clutch' };
    }
    if (video.isHighlight && t && t !== '击杀集锦' && t !== '精彩操作') {
      return { label: t, shortLabel: video.name || t, cls: 'pill-3k' };
    }
    return { label: '普通集锦', shortLabel: video.name || '普通集锦', cls: 'pill-normal' };
  }

  function getSnapshotDisplayMeta(s) {
    if (!s) return { title: '截图', badgeText: '截图', badgeCls: 'pill-normal', hasHero: false, hasStats: false, hasScore: false };
    const hasHero = Boolean(s.agent && s.agent.cn && s.agent.cn !== '未知英雄');
    const hasMap = Boolean(s.map && s.map.cn && s.map.cn !== '未知地图' && s.map.cn !== '历史战局');
    const st = s.stats;
    const hasStats = Boolean(st && ((st.kills || 0) + (st.deaths || 0) + (st.assists || 0) > 0 || (st.roundsWon || 0) + (st.roundsLost || 0) > 0));
    const hasScore = Boolean(st && ((st.roundsWon || 0) + (st.roundsLost || 0) > 0));

    let badgeText = '';
    let badgeCls = 'pill-normal';
    let title = '';

    if (s.type === 'night') {
      title = '夜市截图';
      badgeText = '夜市截图';
      badgeCls = 'pill-6k';
    } else if (s.type === 'hotkey') {
      title = hasMap ? s.map.cn : '手动截图';
      badgeText = '手动截图';
      badgeCls = 'pill-normal';
    } else {
      title = hasMap ? s.map.cn : (hasHero ? s.agent.cn : '对局截图');
      const ach = String(s.achieveType || '').toLowerCase();
      if (ach === 'mvp') {
        badgeText = 'MVP';
        badgeCls = 'pill-4k';
      } else if (ach === 'svp') {
        badgeText = 'SVP';
        badgeCls = 'pill-3k';
      } else {
        badgeText = '对局截图';
        badgeCls = 'pill-3k';
      }
    }

    return {
      title,
      badgeText,
      badgeCls,
      hasHero,
      hasMap,
      hasStats,
      hasScore,
      heroImg: hasHero && s.agent.img ? assetUrl(s.agent.img) : '',
    };
  }

  // ==================== SVG ICONS ====================
  function svgHeroPlaceholder() {
    return `
      <div class="tl-hero-placeholder">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
          <path d="M3 4.5v6.8l8.6 10.2h4.2L3 4.5zm18 0l-6.7 8.1 2.1 2.5L21 9.6V4.5z"/>
        </svg>
      </div>
    `;
  }

  function svgScissorsMini() {
    return `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>
        <line x1="20" y1="4" x2="8.12" y2="15.88"/>
        <line x1="14.47" y1="14.48" x2="20" y2="20"/>
        <line x1="8.12" y1="8.12" x2="12" y2="12"/>
      </svg>
    `;
  }

  function svgFolderMini() {
    return `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>
      </svg>
    `;
  }

  function svgTrashMini() {
    return `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="3 6 5 6 21 6"/>
        <path d="M19 6l-1 14H6L5 6"/>
        <path d="M10 11v6M14 11v6"/>
      </svg>
    `;
  }

  function svgStarMini(filled = false) {
    return `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
      </svg>
    `;
  }

  // ==================== DATA LOADING & UNIFIED SETTINGS / ONBOARDING ====================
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
        showUnifiedSettings(data.accounts || [], false, data.ffmpegPath || '');
        return;
      }

      hideUnifiedSettings();
      updateTopAccountPill();
      updateFavTabBadge();
      updateStorageUI(data.storageBytes, data.storageInfo);
      buildDropdownMenus();
      renderCurrentView();
      if (data.autoSelectedAccount) {
        const who = data.autoSelectedAccount.nick || data.autoSelectedAccount.openid || '本地目录';
        showToast(`已自动识别无畏时刻（${who}），点击右上角设置可随时切换账号或目录`, 4200);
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

  function showUnifiedSettings(accounts, allowClose = true, ffmpegPath = '', activeDirsOverride = null) {
    const overlay = $('#onboarding-overlay');
    const titleEl = $('#onboarding-title');
    const closeBtn = $('#btn-onboarding-close');
    const bodyEl = $('#onboarding-body');
    const prefsEl = $('#settings-prefs-section');
    const statusEl = $('#onboarding-env-status');

    titleEl.textContent = allowClose ? '设置与多账号目录管理' : '欢迎使用 ValoReel';
    closeBtn.classList.toggle('hidden', !allowClose);
    prefsEl.classList.toggle('hidden', !allowClose);
    $('#btn-onboarding-enter').textContent = allowClose ? '添加并启用' : '进入';

    const activeDirs = Array.isArray(activeDirsOverride)
      ? activeDirsOverride
      : ((state.library && Array.isArray(state.library.activeDirs) && state.library.activeDirs.length > 0)
        ? state.library.activeDirs
        : (state.library && state.library.videoDir ? [state.library.videoDir] : []));
    const activeSet = new Set(activeDirs.map((d) => d.toLowerCase()));

    $('#onboarding-dir-input').value = '';
    $('#smb-auth-box').classList.add('hidden');
    $('#smb-pass-input').value = '';

    if (state.library) {
      $('#chk-include-historical').checked = Boolean(state.library.includeHistorical);
      $('#input-ffmpeg-path').value = state.library.ffmpegPath || ffmpegPath || '';
    }

    if (accounts && accounts.length > 0) {
      const allSelected = accounts.every((a) => activeSet.has(a.videoDir.toLowerCase()));
      const headerHint = allowClose
        ? `已检测到 ${accounts.length} 个账号目录（可同时勾选多个账号聚合展示）`
        : `已检测到 ${accounts.length} 个账号目录（点击进入，或一键聚合全部账号）`;
      const allBtnLabel = allowClose
        ? (allSelected ? '✓ 已全部聚合' : '★ 全部聚合显示')
        : '★ 全部账号聚合进入';

      bodyEl.innerHTML = `
        <div class="ob-section-header">
          <div class="onboarding-section-label">${escHtml(headerHint)}</div>
          ${accounts.length > 1 ? `<button id="btn-ob-select-all" class="ob-select-all-btn" type="button" ${allowClose && allSelected ? 'disabled' : ''}>${allBtnLabel}</button>` : ''}
        </div>
        ${accounts
          .map((a) => {
            const isCur = activeSet.has(a.videoDir.toLowerCase());
            const displayNick = a.nick || (a.openid ? `账号 ${a.openid}` : '本地视频目录');
            const matchText = a.matchCount ? `约 ${a.matchCount} 场对局` : '点击扫描';
            return `
              <button class="ob-account-card ${isCur ? 'current' : ''}" type="button" data-ob-dir="${escHtml(a.videoDir)}">
                <div class="ob-acc-left-row">
                  ${allowClose ? `<input type="checkbox" class="ob-acc-check" tabindex="-1" ${isCur ? 'checked' : ''} />` : ''}
                  <div class="ob-acc-left" style="min-width:0;">
                    <div class="ob-acc-top">
                      <span class="ob-acc-nick">${escHtml(displayNick)}</span>
                      ${a.hasDb ? '<span class="ob-tag">已关联官方战绩库</span>' : '<span class="ob-tag muted">纯视频目录</span>'}
                      ${a.source ? `<span class="ob-tag muted">${escHtml(a.source)}</span>` : ''}
                    </div>
                    <div class="ob-acc-path">${escHtml(a.videoDir)}</div>
                  </div>
                </div>
                <div class="ob-acc-right">
                  <span class="ob-acc-count">${escHtml(matchText)}</span>
                  <span class="ob-acc-enter">${allowClose ? (isCur ? '已启用 ✓' : '点击启用') : '进入 →'}</span>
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
          如果您尚未在本机登录过《无畏契约》，或视频存放在移动硬盘 / SMB 网络共享，请在下方选择您的上级目录或 <code>wonderfulVideos...</code> 目录即可。<br/>
          常见位置：<code>D:\\Videos\\Valorant\\wonderfulVideos...</code> 或 <code>C:\\Users\\&lt;用户名&gt;\\AppData\\ACLOS\\aclos-highlight\\wonderfulVideos...</code>
        </div>
      `;
    }

    const effectiveFfmpeg = ffmpegPath || (state.library && state.library.ffmpegPath) || '';
    statusEl.textContent = effectiveFfmpeg
      ? '✓ 已自动检测到 FFmpeg，剪辑导出功能就绪'
      : '提示：未检测到本机 FFmpeg，播放与筛选不受影响，剪辑导出可在上方指定路径';

    overlay.classList.remove('hidden');
  }

  function hideUnifiedSettings() {
    $('#onboarding-overlay').classList.add('hidden');
  }

  async function openUnifiedSettingsModal() {
    try {
      const res = await api('/api/discover');
      showUnifiedSettings(res.accounts || [], true, res.ffmpegPath || '', res.activeDirs || null);
    } catch (err) {
      showUnifiedSettings((state.library && state.library.accounts) || [], true, (state.library && state.library.ffmpegPath) || '');
    }
  }

  function applyLoadedLibraryState(data, keepModalOpen = false) {
    state.library = data;
    state.galleryDirty = true;
    state.savedScrollTop = 0;
    state.activeMatchId = null;
    state.activeVideoId = null;
    state.view = 'manager';
    state.filters.account = '';
    state.filters.hero = '';
    state.filters.mode = '';
    state.filters.types.clear();
    state.favFilters.account = '';
    state.snapFilters.account = '';
    state.selectedVideoIds.clear();
    state.selectedFavKeys.clear();
    exitEditorMode();
    $('#video-player').pause();
    if (!keepModalOpen) hideUnifiedSettings();
    updateTopAccountPill();
    updateFavTabBadge();
    updateStorageUI(data.storageBytes, data.storageInfo);
    buildDropdownMenus();
    renderCurrentView();
  }

  async function updateActiveDirs(nextDirs, closeAfter = false) {
    if (!nextDirs || nextDirs.length === 0) {
      showToast('请至少保留 1 个账号视频目录');
      return;
    }
    try {
      const data = await api('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ activeDirs: nextDirs }),
      });
      applyLoadedLibraryState(data, !closeAfter);
      if (!closeAfter) {
        showUnifiedSettings(data.accounts || [], true, data.ffmpegPath || '', data.activeDirs || nextDirs);
      }
      const label = data.multiAccount
        ? `已聚合显示 ${data.activeAccounts.length} 个账号（共 ${data.totalMatches} 局 · ${data.totalVideos} 个视频）`
        : `已加载 ${data.nick || '指定目录'}（共 ${data.totalMatches} 局 · ${data.totalVideos} 个视频）`;
      showToast(label, 3400);
    } catch (err) {
      showToast(`切换失败: ${err.message}`);
    }
  }

  async function selectOnboardingDir(videoDir, append = false) {
    if (!videoDir || !videoDir.trim()) {
      showToast('请先选择或输入有效的视频目录');
      return;
    }
    try {
      const data = await api('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ videoDir: videoDir.trim(), append }),
      });

      if (data.needSmbAuth) {
        $('#onboarding-dir-input').value = data.smbPath || videoDir.trim();
        $('#smb-auth-box').classList.remove('hidden');
        $('#smb-user-input').focus();
        showToast(data.error || '请输入 SMB 共享账号密码');
        return;
      }

      $('#smb-auth-box').classList.add('hidden');
      $('#smb-pass-input').value = '';

      if (data.pickAccount) {
        const allowClose = !$('#btn-onboarding-close').classList.contains('hidden');
        showUnifiedSettings(data.accounts || [], allowClose, data.ffmpegPath || '', data.activeDirs || null);
        showToast('已在所选上级目录中发现多个账号，请勾选或点击「全部聚合显示」', 3500);
        return;
      }

      applyLoadedLibraryState(data, false);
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
      updateTopAccountPill();
    } catch (_) {}
  }

  function updateTopAccountPill() {
    const pill = $('#account-pill');
    const lib = state.library;
    if (!lib) return;
    const name = lib.nick || (lib.openid ? `ID ${lib.openid.slice(0, 8)}` : '本地目录');
    const matchCount = (lib.matches && lib.matches.length) || 0;
    const gbText = formatSizeGB(lib.storageBytes);
    $('#account-pill-name').textContent = name;
    $('#account-pill-meta').textContent = `${matchCount} 局 · ${gbText}`;
    pill.classList.remove('hidden');
  }

  function updateFavTabBadge() {
    const badge = $('#fav-tab-count');
    if (!badge || !state.library) return;
    let count = 0;
    for (const m of (state.library.matches || [])) {
      for (const v of (m.videos || [])) {
        if (v.isFavorited) count++;
      }
    }
    for (const s of (state.library.snapshots || [])) {
      if (s.isFavorited) count++;
    }
    state.library.totalFavorites = count;
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count === 0);
  }

  function findVideoRecord(videoId) {
    if (!state.library || !videoId) return null;
    for (const m of (state.library.matches || [])) {
      const v = m.videos.find((x) => x.videoId === videoId);
      if (v) return { match: m, video: v };
    }
    return null;
  }

  function findSnapshotRecord(snapshotId) {
    if (!state.library || !snapshotId) return null;
    return (state.library.snapshots || []).find((s) => s.id === snapshotId) || null;
  }

  function syncCardFavDomInPlace(videoId, isFavorited) {
    const card = $(`#moments-content .clip-card[data-video-id="${CSS.escape(videoId)}"]`);
    if (!card) return;
    const favBtn = card.querySelector('.btn-card-fav');
    if (favBtn) {
      favBtn.classList.toggle('active', isFavorited);
      favBtn.title = isFavorited ? '取消收藏' : '收藏该视频';
      favBtn.innerHTML = svgStarMini(isFavorited);
    }
    const thumb = card.querySelector('.clip-thumb');
    if (thumb) {
      const existingBadge = thumb.querySelector('.clip-fav-badge');
      if (isFavorited && !existingBadge) {
        thumb.insertAdjacentHTML('beforeend', `<span class="clip-fav-badge" title="已收藏">${svgStarMini(true)}</span>`);
      } else if (!isFavorited && existingBadge) {
        existingBadge.remove();
      }
    }
  }

  function syncDetailFavUI(video) {
    const btn = $('#btn-detail-fav');
    if (!btn) return;
    const isFav = Boolean(video && video.isFavorited);
    btn.classList.toggle('active', isFav);
    btn.dataset.tip = isFav ? '取消收藏 (B)' : '收藏视频 (B)';
    btn.setAttribute('aria-label', isFav ? '取消收藏' : '收藏视频');
  }

  function syncLightboxFavUI(snap) {
    const btn = $('#btn-lightbox-fav');
    if (!btn) return;
    const isFav = Boolean(snap && snap.isFavorited);
    btn.classList.toggle('active', isFav);
    btn.dataset.tip = isFav ? '取消收藏截图' : '收藏截图';
    btn.setAttribute('aria-label', isFav ? '取消收藏截图' : '收藏截图');
  }

  async function toggleFavoriteVideo(videoId) {
    if (!videoId) return;
    try {
      const res = await api('/api/favorites/toggle', {
        method: 'POST',
        body: JSON.stringify({ kind: 'video', id: videoId, videoId }),
      });
      const rec = findVideoRecord(videoId);
      if (rec) {
        rec.video.isFavorited = res.isFavorited;
        rec.video.favoritedAt = res.favoritedAt;
        rec.video.favoriteNote = res.favoriteNote;
      }
      if (!res.isFavorited) state.selectedFavKeys.delete(`video:${videoId}`);
      updateFavTabBadge();
      syncCardFavDomInPlace(videoId, res.isFavorited);

      if (state.view === 'detail') {
        const activeMatch = getActiveMatch();
        const activeVideo = getActiveVideo();
        if (activeVideo && activeVideo.videoId === videoId) {
          syncDetailFavUI(activeVideo);
        }
        if (activeMatch && activeVideo) {
          renderMatchClipStrip(activeMatch, activeVideo);
        }
        showHud(res.isFavorited ? '★ 已收藏该视频' : '☆ 已取消收藏');
      } else {
        showToast(res.isFavorited ? '★ 已加入收藏' : '已取消收藏', 2000);
      }

      if (state.section === 'favorites') {
        renderFavorites();
      }
    } catch (err) {
      showToast(`收藏操作失败: ${err.message}`);
    }
  }

  async function toggleFavoriteSnapshot(snapshotId) {
    if (!snapshotId) return;
    try {
      const res = await api('/api/favorites/toggle', {
        method: 'POST',
        body: JSON.stringify({ kind: 'snapshot', id: snapshotId }),
      });
      const snap = findSnapshotRecord(snapshotId);
      if (snap) {
        snap.isFavorited = res.isFavorited;
        snap.favoritedAt = res.favoritedAt;
        snap.favoriteNote = res.favoriteNote;
      }
      if (!res.isFavorited) state.selectedFavKeys.delete(`snapshot:${snapshotId}`);
      updateFavTabBadge();
      if (state.lightboxSnapshot && state.lightboxSnapshot.id === snapshotId) {
        syncLightboxFavUI(snap);
      }
      if (state.section === 'snapshots') renderSnapshots();
      if (state.section === 'favorites') renderFavorites();
      showToast(res.isFavorited ? '★ 已收藏该截图' : '已取消收藏截图', 2000);
    } catch (err) {
      showToast(`收藏操作失败: ${err.message}`);
    }
  }

  async function batchFavoriteItems(items, favorited) {
    if (!items || items.length === 0) return;
    try {
      await api('/api/favorites/batch', {
        method: 'POST',
        body: JSON.stringify({ items, favorited }),
      });
      const now = Date.now();
      for (const it of items) {
        if (it.kind === 'snapshot') {
          const snap = findSnapshotRecord(it.id);
          if (snap) {
            snap.isFavorited = favorited;
            if (favorited && !snap.favoritedAt) snap.favoritedAt = now;
            if (!favorited) { snap.favoritedAt = 0; snap.favoriteNote = ''; }
          }
          if (!favorited) state.selectedFavKeys.delete(`snapshot:${it.id}`);
        } else {
          const rec = findVideoRecord(it.id);
          if (rec) {
            rec.video.isFavorited = favorited;
            if (favorited && !rec.video.favoritedAt) rec.video.favoritedAt = now;
            if (!favorited) { rec.video.favoritedAt = 0; rec.video.favoriteNote = ''; }
          }
          syncCardFavDomInPlace(it.id, favorited);
          if (!favorited) state.selectedFavKeys.delete(`video:${it.id}`);
        }
      }
      updateFavTabBadge();
      if (state.section === 'favorites') renderFavorites();
      if (state.section === 'snapshots') renderSnapshots();
      showToast(favorited ? `★ 已批量收藏 ${items.length} 项` : `已取消收藏 ${items.length} 项`);
    } catch (err) {
      showToast(`批量操作失败: ${err.message}`);
    }
  }

  async function saveFavoriteNote(kind, id, note) {
    if (!id) return;
    try {
      const res = await api('/api/favorites/note', {
        method: 'POST',
        body: JSON.stringify({ kind, id, note }),
      });
      if (kind === 'snapshot') {
        const snap = findSnapshotRecord(id);
        if (snap) {
          snap.isFavorited = true;
          snap.favoriteNote = res.favoriteNote;
        }
      } else {
        const rec = findVideoRecord(id);
        if (rec) {
          rec.video.isFavorited = true;
          rec.video.favoriteNote = res.favoriteNote;
        }
      }
      updateFavTabBadge();
      showToast(res.favoriteNote ? '备注已保存' : '备注已清空', 1800);
    } catch (err) {
      showToast(`保存备注失败: ${err.message}`);
    }
  }

  async function deleteSnapshots(snapshotIds) {
    if (!snapshotIds || snapshotIds.length === 0) return;
    const msg = snapshotIds.length === 1
      ? '确定将该截图移入 Windows 回收站吗？'
      : `确定将选中的 ${snapshotIds.length} 张截图移入 Windows 回收站吗？`;
    if (!window.confirm(msg)) return;
    try {
      const res = await api('/api/delete-snapshot', {
        method: 'POST',
        body: JSON.stringify({ snapshotIds }),
      });
      for (const id of snapshotIds) state.selectedFavKeys.delete(`snapshot:${id}`);
      state.library = {
        ...state.library,
        ...res.library,
        storageBytes: res.storageBytes,
        storageInfo: res.storageInfo,
      };
      if (state.lightboxSnapshot && snapshotIds.includes(state.lightboxSnapshot.id)) {
        $('#modal-lightbox').classList.add('hidden');
        state.lightboxSnapshot = null;
      }
      updateStorageUI(res.storageBytes, res.storageInfo);
      updateTopAccountPill();
      updateFavTabBadge();
      buildDropdownMenus();
      if (state.section === 'snapshots') renderSnapshots();
      if (state.section === 'favorites') renderFavorites();
      showToast(`已将 ${snapshotIds.length} 张截图移入回收站`);
    } catch (err) {
      showToast(`删除截图失败: ${err.message}`);
    }
  }

  function updateStorageUI(bytes, info, filteredBytes = null) {
    const badge = $('#storage-badge');
    const displayBytes = filteredBytes !== null ? filteredBytes : bytes;
    badge.textContent = formatSizeGB(displayBytes);

    if (info) {
      const tipLines = [
        '目录实时占用统计 (1GB = 1024MB):',
        `· 视频文件 (${info.mp4Count} 个 MP4): ${formatSizeGB(info.videoBytes)}`,
        `· 封面与截图: ${formatSizeGB(info.coverSnapBytes)}`,
        `· 剪辑素材及其他: ${formatSizeGB(info.otherBytes)}`,
        `· 整个目录合计: ${formatSizeGB(info.totalBytes)}`,
      ];
      if (filteredBytes !== null) {
        tipLines.unshift(`当前筛选视频合计: ${formatSizeGB(filteredBytes)}`);
      }
      badge.title = tipLines.join('\n');
    }
  }

  // ==================== FILTER PILLS & DROPDOWN MENUS (WITH HERO AVATARS!) ====================
  function buildDropdownMenus() {
    const lib = state.library;
    if (!lib) return;

    // Build Account Filter Dropdowns (visible when 2+ accounts are aggregated!)
    const activeAccs = Array.isArray(lib.activeAccounts) ? lib.activeAccounts : [];
    const showAccFilter = activeAccs.length > 1;
    $('#dd-account').classList.toggle('hidden', !showAccFilter);
    $('#dd-fav-account').classList.toggle('hidden', !showAccFilter);
    $('#dd-snap-account').classList.toggle('hidden', !showAccFilter);

    if (showAccFilter) {
      const renderAccItems = (selectedKey) => [
        `<button class="dd-item ${selectedKey === '' ? 'selected' : ''}" data-val="" type="button"><span>全部账号</span><span class="dd-item-count">${lib.totalMatches}局</span></button>`,
        ...activeAccs.map((a) => `
          <button class="dd-item ${selectedKey === a.key ? 'selected' : ''}" data-val="${escHtml(a.key)}" type="button">
            <span class="acc-color-dot acc-c${a.colorIdx}"></span>
            <span>${escHtml(a.shortNick)}</span>
            <span class="dd-item-count">${a.matchCount}局</span>
          </button>
        `),
      ].join('');
      $('#dd-account-menu').innerHTML = renderAccItems(state.filters.account);
      $('#dd-fav-account-menu').innerHTML = renderAccItems(state.favFilters.account);

      // Snapshot account counts
      const snapCounts = new Map();
      for (const s of (lib.snapshots || [])) {
        const k = s.account && s.account.key;
        if (k) snapCounts.set(k, (snapCounts.get(k) || 0) + 1);
      }
      $('#dd-snap-account-menu').innerHTML = [
        `<button class="dd-item ${state.snapFilters.account === '' ? 'selected' : ''}" data-val="" type="button"><span>全部账号</span><span class="dd-item-count">${(lib.snapshots || []).length}张</span></button>`,
        ...activeAccs.map((a) => `
          <button class="dd-item ${state.snapFilters.account === a.key ? 'selected' : ''}" data-val="${escHtml(a.key)}" type="button">
            <span class="acc-color-dot acc-c${a.colorIdx}"></span>
            <span>${escHtml(a.shortNick)}</span>
            <span class="dd-item-count">${snapCounts.get(a.key) || 0}张</span>
          </button>
        `),
      ].join('');
    }

    const heroSet = new Set();
    const modeSet = new Set();
    state.heroAvatarMap.clear();

    for (const m of lib.matches) {
      if (m.agent && m.agent.cn && m.agent.cn !== '未知英雄') {
        heroSet.add(m.agent.cn);
        if (m.agent.img && !state.heroAvatarMap.has(m.agent.cn)) {
          state.heroAvatarMap.set(m.agent.cn, m.agent.img);
        }
      }
      if (m.mode && m.mode.cn) modeSet.add(m.mode.cn);
    }

    const preferredHeroes = ['捷风', '幽影', '贤者', '猎枭', '蝰蛇', '零', '芮娜', '奇乐', '斯凯', '暮蝶', '黑梦', '盖可', '星礈', '壹决', '海神', '雷兹', '不死鸟', '炼狱', '铁臂'];
    const heroes = [
      ...preferredHeroes.filter((h) => heroSet.has(h)),
      ...[...heroSet].filter((h) => !preferredHeroes.includes(h)),
    ];

    $('#dd-hero-menu').innerHTML = [
      `
        <button class="dd-item ${state.filters.hero === '' ? 'selected' : ''}" data-val="" type="button">
          <span class="dd-hero-all-icon">全</span>
          <span>全部英雄</span>
        </button>
      `,
      ...heroes.map((h) => {
        const imgUrl = state.heroAvatarMap.get(h);
        const avatarHtml = imgUrl
          ? `<img class="dd-hero-avatar" loading="lazy" src="${assetUrl(imgUrl)}" alt="" />`
          : `<span class="dd-hero-all-icon">${escHtml(h.slice(0, 1))}</span>`;
        return `
          <button class="dd-item ${state.filters.hero === h ? 'selected' : ''}" data-val="${escHtml(h)}" type="button">
            ${avatarHtml}
            <span>${escHtml(h)}</span>
          </button>
        `;
      }),
    ].join('');

    const preferredModes = ['竞技模式', '普通模式', '极速模式'];
    const modes = [
      ...preferredModes.filter((m) => modeSet.has(m)),
      ...[...modeSet].filter((m) => !preferredModes.includes(m)),
    ];
    if (modes.length === 0) modes.push('竞技模式', '普通模式', '极速模式');

    $('#dd-mode-menu').innerHTML = [
      `<button class="dd-item ${state.filters.mode === '' ? 'selected' : ''}" data-val="" type="button">全部模式</button>`,
      ...modes.map((m) => `<button class="dd-item ${state.filters.mode === m ? 'selected' : ''}" data-val="${escHtml(m)}" type="button">${escHtml(m)}</button>`),
    ].join('');

    syncFilterUI();
  }

  function syncFilterUI() {
    const types = state.filters.types;
    $$('#type-pill-group .type-pill').forEach((btn) => {
      const t = btn.dataset.type;
      if (t === '') {
        btn.classList.toggle('active', types.size === 0);
      } else {
        btn.classList.toggle('active', types.has(t));
      }
    });

    $('#chk-multi-type').checked = state.filters.multiType;
    $('#wrap-multi-type').classList.toggle('active', state.filters.multiType);

    $('#chk-whole-match').checked = state.filters.showWholeMatch;
    $('#wrap-whole-match').classList.toggle('active', state.filters.showWholeMatch);

    const ddAcc = $('#dd-account');
    const activeAccs = (state.library && state.library.activeAccounts) || [];
    const selAcc = activeAccs.find((a) => a.key === state.filters.account);
    ddAcc.querySelector('.dropdown-label').textContent = selAcc ? selAcc.shortNick : '全部账号';
    ddAcc.classList.toggle('has-value', Boolean(state.filters.account));

    const ddHero = $('#dd-hero');
    ddHero.querySelector('.dropdown-label').textContent = state.filters.hero || '全部英雄';
    ddHero.classList.toggle('has-value', Boolean(state.filters.hero));
    const triggerAvatar = $('#dd-hero-trigger-avatar');
    const heroImg = state.filters.hero ? state.heroAvatarMap.get(state.filters.hero) : '';
    if (heroImg) {
      triggerAvatar.src = assetUrl(heroImg);
      triggerAvatar.classList.remove('hidden');
    } else {
      triggerAvatar.classList.add('hidden');
    }

    const ddMode = $('#dd-mode');
    ddMode.querySelector('.dropdown-label').textContent = state.filters.mode || '全部模式';
    ddMode.classList.toggle('has-value', Boolean(state.filters.mode));

    const hasActiveFilter = Boolean(state.filters.account || state.filters.hero || state.filters.mode || types.size > 0);
    $('#btn-reset-filters').classList.toggle('hidden', !hasActiveFilter);
  }

  function closeAllDropdowns() {
    $$('.dropdown.open').forEach((d) => d.classList.remove('open'));
  }

  // ==================== FILTERING (Multi-Type + Show-Whole-Match Option!) ====================
  function videoMatchesSingleType(v, type) {
    if (!type) return true;
    if (type === '进阶剪辑') return v.group === '进阶剪辑' || v.type === '进阶剪辑';
    if (type === '击杀集锦') return v.group === '击杀集锦' || v.type === '击杀集锦';
    if (type === '六杀时刻') return v.type === '六杀时刻' || v.killCount >= 6;
    if (type === '五杀时刻') return v.type === '五杀时刻' || v.killCount === 5;
    if (type === '四杀时刻') return v.type === '四杀时刻' || v.killCount === 4;
    if (type === '三杀时刻') return v.type === '三杀时刻' || v.killCount === 3;
    return v.type === type || (v.name && v.name.replace(/\d+$/, '') === type);
  }

  function videoMatchesSelectedTypes(v, typesSet) {
    if (!typesSet || typesSet.size === 0) return true;
    for (const t of typesSet) {
      if (videoMatchesSingleType(v, t)) return true;
    }
    return false;
  }

  function getFilteredMatches() {
    const lib = state.library;
    if (!lib) return { matches: [], totalCount: 0, filteredCount: 0, filteredBytes: 0, isFiltered: false };

    const { account, hero, mode, types, showWholeMatch } = state.filters;
    const hasTypeFilter = types.size > 0;
    const isFiltered = Boolean(account || hero || mode || hasTypeFilter);

    let totalCount = 0;
    let filteredCount = 0;
    let filteredBytes = 0;
    const out = [];

    for (const m of lib.matches) {
      totalCount += m.videos.length;
      if (account && (!m.account || m.account.key !== account)) continue;
      if (hero && (!m.agent || m.agent.cn !== hero)) continue;
      if (mode && (!m.mode || m.mode.cn !== mode)) continue;

      const matchedVideos = m.videos.filter((v) => videoMatchesSelectedTypes(v, types));
      if (matchedVideos.length > 0) {
        const videosToShow = (hasTypeFilter && showWholeMatch) ? m.videos : matchedVideos;
        const matchedIds = new Set(matchedVideos.map((v) => v.videoId));
        filteredCount += videosToShow.length;
        for (const v of videosToShow) filteredBytes += (v.size || 0);
        out.push({ ...m, videos: videosToShow, _matchedIds: (hasTypeFilter && showWholeMatch) ? matchedIds : null });
      }
    }

    return { matches: out, totalCount, filteredCount, filteredBytes, isFiltered };
  }

  // ==================== M3 TIMELINE GALLERY RENDERING ====================
  let renderQueue = [];
  let renderCursor = 0;
  const RENDER_BATCH = 36;
  let scrollSentinelObserver = null;

  // ==================== FIT VIDEO STAGE & TIGHTLY ATTACHED DOCK (ZERO BLACK BARS / ZERO DEAD GAP) ====================
  function fitVideoStage() {
    if (state.view !== 'detail') return;
    if (document.fullscreenElement) return;
    const body = $('.theater-body');
    const stage = $('#video-stage');
    const dock = $('#theater-dock');
    const player = $('#video-player');
    if (!body || !stage || !dock) return;

    const cs = getComputedStyle(body);
    const gap = parseFloat(cs.rowGap || cs.gap) || 10;
    const availW = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const dockH = dock.offsetHeight || 84;
    const availH = body.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - dockH - gap;
    if (availW <= 0 || availH <= 0) return;

    const ratio = (player && player.videoWidth > 0 && player.videoHeight > 0)
      ? (player.videoWidth / player.videoHeight)
      : (16 / 9);

    let fitW = availW;
    let fitH = fitW / ratio;
    if (fitH > availH) {
      fitH = availH;
      fitW = fitH * ratio;
    }

    const wPx = Math.floor(fitW);
    const hPx = Math.floor(fitH);
    stage.style.width = `${wPx}px`;
    stage.style.height = `${hPx}px`;
    dock.style.width = `${Math.min(Math.floor(availW), Math.max(wPx, 920))}px`;
  }

  function renderCurrentView() {
    if (state.view === 'detail' && state.activeVideoId) {
      $('#view-manager').classList.add('hidden');
      $('#view-detail').classList.remove('hidden');
      fitVideoStage();
      return;
    }

    $('#view-detail').classList.add('hidden');
    $('#view-manager').classList.remove('hidden');

    if (state.section === 'snapshots') {
      $('#filter-bar').classList.add('hidden');
      $('#moments-stage').classList.add('hidden');
      $('#favorites-view').classList.add('hidden');
      $('#snapshots-view').classList.remove('hidden');
      $('#batch-bar').classList.add('hidden');
      $('#fav-batch-bar').classList.add('hidden');
      renderSnapshots();
    } else if (state.section === 'favorites') {
      $('#filter-bar').classList.add('hidden');
      $('#moments-stage').classList.add('hidden');
      $('#snapshots-view').classList.add('hidden');
      $('#favorites-view').classList.remove('hidden');
      $('#batch-bar').classList.add('hidden');
      renderFavorites();
    } else {
      $('#filter-bar').classList.remove('hidden');
      $('#snapshots-view').classList.add('hidden');
      $('#favorites-view').classList.add('hidden');
      $('#fav-batch-bar').classList.add('hidden');
      $('#moments-stage').classList.remove('hidden');
      updateBatchBar();

      if (state.galleryDirty) {
        renderMoments(true);
      } else {
        const scrollEl = $('#moments-content');
        requestAnimationFrame(() => {
          scrollEl.scrollTop = state.savedScrollTop;
          syncActiveDateRail();
        });
      }
    }
  }

  function renderMiniKillStripHtml(video) {
    const kills = video.kills || [];
    const totalMs = video.durationMs || 0;
    if (!totalMs || kills.length === 0) return '';
    const dots = kills
      .map((k) => {
        const pct = Math.max(2, Math.min(98, (k.timeMs / totalMs) * 100));
        return `<span class="clip-kill-dot" style="left:${pct.toFixed(2)}%"></span>`;
      })
      .join('');
    return `
      <div class="clip-kill-strip" title="本段含 ${kills.length} 次击杀红点">
        <div class="clip-kill-rail">${dots}</div>
      </div>
    `;
  }

  function renderClipCardHtml(match, video) {
    const posterSrc = video.poster ? mediaUrl(video.poster) : '';
    const isSelected = state.selectedVideoIds.has(video.videoId);
    const isSiblingContext = Boolean(match._matchedIds && !match._matchedIds.has(video.videoId));
    const sizeText = formatSizeMB(video.size);
    const durText = formatDuration(video.durationMs, true);
    const badge = getClipBadgeMeta(video);
    const killStrip = renderMiniKillStripHtml(video);

    const footerSub = video.group === '进阶剪辑' && video.editTimeStr
      ? `剪辑于 ${video.editTimeStr.slice(0, 16)}`
      : (video.kills && video.kills.length > 0 ? `${video.kills.length} 次击杀` : badge.shortLabel);

    return `
      <article class="clip-card ${isSelected ? 'selected' : ''} ${isSiblingContext ? 'sibling-context' : ''}" data-match-id="${escHtml(match.matchId)}" data-video-id="${escHtml(video.videoId)}">
        <div class="clip-thumb">
          ${posterSrc ? `<img loading="lazy" src="${posterSrc}" alt="${escHtml(video.name)}" />` : `<div class="clip-thumb-fallback">无封面预览</div>`}
          <span class="clip-type-pill ${badge.cls}">${escHtml(badge.label)}</span>
          ${video.isFavorited ? `<span class="clip-fav-badge" title="已收藏">${svgStarMini(true)}</span>` : ''}
          <span class="clip-dur-chip">${escHtml(durText)} · ${escHtml(sizeText)}</span>
          <div class="clip-play-overlay">
            <div class="clip-play-btn">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
            </div>
          </div>
        </div>
        ${killStrip}
        <div class="clip-footer">
          <div class="clip-footer-left">
            <span class="clip-footer-title" title="${escHtml(video.name)}">${escHtml(footerSub)}</span>
          </div>
          <div class="clip-footer-actions">
            <button class="mini-action-btn fav btn-card-fav ${video.isFavorited ? 'active' : ''}" type="button" data-video-id="${escHtml(video.videoId)}" title="${video.isFavorited ? '取消收藏' : '收藏该视频'}">
              ${svgStarMini(Boolean(video.isFavorited))}
            </button>
            <button class="mini-action-btn btn-card-trim" type="button" data-match-id="${escHtml(match.matchId)}" data-video-id="${escHtml(video.videoId)}" title="直接进入剪辑">
              ${svgScissorsMini()}
            </button>
            <button class="mini-action-btn btn-card-locate" type="button" data-video-id="${escHtml(video.videoId)}" title="在资源管理器中定位文件">
              ${svgFolderMini()}
            </button>
            <button class="mini-action-btn danger btn-card-delete" type="button" data-video-id="${escHtml(video.videoId)}" title="移入回收站">
              ${svgTrashMini()}
            </button>
          </div>
        </div>
      </article>
    `;
  }

  function renderMatchTimelineRowHtml(m, groupIdx, showYearDivider) {
    const hasStats = Boolean(m.stats);
    const isWin = hasStats ? m.stats.hasWon : true;
    const nodeCls = hasStats ? (isWin ? 'win' : 'loss') : 'neutral';
    const hasHero = m.agent && m.agent.cn && m.agent.cn !== '未知英雄';
    const heroImg = hasHero && m.agent.img ? assetUrl(m.agent.img) : '';
    const mapDisplay = (m.map && m.map.cn) || '历史战局';
    const modeDisplay = (m.mode && m.mode.cn) || '';
    const allChecked = m.videos.every((v) => state.selectedVideoIds.has(v.videoId));

    const ym = (m.dateDay || '').slice(0, 7);
    const yearStr = (m.dateDay || '').slice(0, 4);
    const dateDayStr = m.dateDay || '--';
    const hmStr = m.timeShort && m.timeShort.includes(' ') ? m.timeShort.split(' ')[1] : '';

    const matchTotalBytes = m.videos.reduce((acc, v) => acc + (v.size || 0), 0);

    // Clean subtitle: only show known agent & known mode (never fake '普通模式' or '历史录像')
    const subParts = [];
    if (hasHero) subParts.push(m.agent.cn);
    if (modeDisplay) subParts.push(modeDisplay);
    const subHtml = subParts.length > 0
      ? `<div class="tl-mode-agent">${escHtml(subParts.join(' · '))}</div>`
      : '';

    // Omit score & KDA cleanly when unavailable (no '早期历史录像' / '无官方战绩索引' clutter)
    const scoreHtml = hasStats
      ? `<div class="tl-score-row"><span class="score-pill ${isWin ? 'win' : 'loss'}">${isWin ? '胜' : '败'} ${m.stats.roundsWon}:${m.stats.roundsLost}</span></div>`
      : '';

    const kdaHtml = hasStats
      ? (() => {
          const kdCls = m.stats.kills > m.stats.deaths ? 'pos' : (m.stats.kills < m.stats.deaths ? 'neg' : 'even');
          return `<div class="tl-kda"><span class="kda-pill ${kdCls}">KDA ${m.stats.kills}/${m.stats.deaths}/${m.stats.assists}</span></div>`;
        })()
      : '';

    const yearBanner = showYearDivider && yearStr
      ? `
        <div class="year-divider">
          <span class="year-divider-pill">${escHtml(yearStr)} 年</span>
          <span class="year-divider-line"></span>
        </div>
      `
      : '';

    const accBadgeHtml = (state.library && state.library.multiAccount && m.account)
      ? `<span class="account-chip acc-c${m.account.colorIdx}" title="${escHtml(m.account.nick)}">${escHtml(m.account.shortNick)}</span>`
      : '';

    return `
      ${yearBanner}
      <section class="timeline-match match-group" data-match-id="${escHtml(m.matchId)}" data-group-idx="${groupIdx}" data-ym="${escHtml(ym)}">
        <div class="tl-spine-col">
          <span class="tl-node ${nodeCls}"></span>
        </div>

        <div class="tl-dossier-col" data-open-match="${escHtml(m.matchId)}" title="点击进入本局全部视频放映室">
          <div class="tl-inline-date">
            <span class="tl-inline-day">${escHtml(dateDayStr)}</span>
            <span class="tl-inline-hm">${escHtml(hmStr)}</span>
            ${accBadgeHtml}
          </div>

          <div class="tl-agent-row">
            ${heroImg ? `<img class="tl-hero-avatar" loading="lazy" src="${heroImg}" alt="${escHtml(hasHero ? m.agent.cn : '')}" />` : svgHeroPlaceholder()}
            <div class="tl-map-block">
              <div class="tl-map-name">${escHtml(mapDisplay)}</div>
              ${subHtml}
            </div>
          </div>

          ${kdaHtml}
          ${scoreHtml}
          <div class="tl-size-meta">共 ${m.videos.length} 段 · ${formatSizeMB(matchTotalBytes)}</div>

          <div class="tl-match-actions">
            <label class="match-check-wrap" title="选中/取消本局所有视频">
              <input type="checkbox" class="match-checkbox" data-match-id="${escHtml(m.matchId)}" ${allChecked ? 'checked' : ''} />
              <span>选中</span>
            </label>
            <button class="tl-del-match-btn" type="button" data-del-match="${escHtml(m.matchId)}" title="将本局全部视频与文件夹移入回收站">
              ${svgTrashMini()}
            </button>
          </div>
        </div>

        <div class="filmstrip-grid">
          ${m.videos.map((v) => renderClipCardHtml(m, v)).join('')}
        </div>
      </section>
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
      sentinel.style.cssText = 'padding:20px;text-align:center;color:#8a94a2;font-size:12px;';
      sentinel.textContent = `向下滚动继续加载（已展示 ${renderCursor} / ${renderQueue.length} 局）...`;
      container.appendChild(sentinel);
      if (scrollSentinelObserver) scrollSentinelObserver.disconnect();
      scrollSentinelObserver = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          appendNextRenderBatch(container, RENDER_BATCH);
        }
      }, { root: container, rootMargin: '550px' });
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

    if (renderCursor <= item.groupIdx) {
      const needed = item.groupIdx - renderCursor + 15;
      appendNextRenderBatch(container, needed);
    }

    const targetEl = container.querySelector(`.match-group[data-group-idx="${item.groupIdx}"]`);
    if (targetEl) {
      container.scrollTop = Math.max(0, targetEl.offsetTop - 16);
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
      bubble.textContent = `${item.full} · ${item.count} 个视频`;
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
      if (groups[i].offsetTop <= st + 70) {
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
    if (isFiltered) {
      countLabel.textContent = `筛选 ${matches.length} 局 · ${filteredCount} / ${totalCount} 段`;
    } else {
      countLabel.textContent = `共 ${matches.length} 局 · ${totalCount} 段视频`;
    }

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

    let lastYear = '';
    renderQueue = matches.map((m, idx) => {
      const ym = (m.dateDay || '').slice(0, 7);
      const yr = (m.dateDay || '').slice(0, 4);
      const showYearDivider = Boolean(yr && lastYear && yr !== lastYear);
      if (yr) lastYear = yr;
      groupsMeta.push({ ym, day: m.dateDay, videoCount: m.videos.length });
      return () => renderMatchTimelineRowHtml(m, idx, showYearDivider);
    });

    buildDateRail(groupsMeta);
    appendNextRenderBatch(container, RENDER_BATCH);

    if (preserveScroll && targetScrollTop > 0) {
      let safety = 0;
      while (container.scrollHeight < targetScrollTop + container.clientHeight && renderCursor < renderQueue.length && safety < 28) {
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

  function openSnapshotLightbox(snap) {
    if (!snap) return;
    state.lightboxSnapshot = snap;
    const meta = getSnapshotDisplayMeta(snap);
    $('#lightbox-img').src = mediaUrl(snap.src);

    const parts = [];
    if (state.library && state.library.multiAccount && snap.account) {
      parts.push(`<span class="account-chip acc-c${snap.account.colorIdx}">${escHtml(snap.account.shortNick)}</span>`);
    }
    if (meta.hasHero) parts.push(`<span>${escHtml(snap.agent.cn)}</span>`);
    parts.push(`<span>${escHtml(meta.title)}</span>`);
    if (snap.mode && snap.mode.cn && snap.type === 'match') {
      parts.push(`<span style="color:var(--text-muted);font-weight:500;">${escHtml(snap.mode.cn)}</span>`);
    }
    if (meta.hasStats) {
      const kdCls = snap.stats.kills > snap.stats.deaths ? 'pos' : (snap.stats.kills < snap.stats.deaths ? 'neg' : 'even');
      parts.push(`<span class="fav-kda-pill ${kdCls}">KDA ${snap.stats.kills}/${snap.stats.deaths}/${snap.stats.assists}</span>`);
    }
    if (meta.hasScore) {
      const isWin = Boolean(snap.stats.hasWon);
      parts.push(`<span class="score-pill ${isWin ? 'win' : 'loss'}" style="height:19px;font-size:11px;padding:0 6px;">${isWin ? '胜' : '败'} ${snap.stats.roundsWon}:${snap.stats.roundsLost}</span>`);
    }
    if (snap.timeStr) {
      parts.push(`<span style="color:var(--text-muted);font-weight:400;font-size:12px;">${escHtml(snap.timeStr)}</span>`);
    }
    $('#lightbox-meta').innerHTML = parts.join('');
    syncLightboxFavUI(snap);
    $('#modal-lightbox').classList.remove('hidden');
  }

  function renderSnapshots() {
    const container = $('#snapshots-content');
    const allSnaps = (state.library && state.library.snapshots) || [];
    const { account, type, query } = state.snapFilters;
    const q = (query || '').trim().toLowerCase();

    // Sync toolbar UI
    $$('#snap-type-pill-group .type-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.snapType === type);
    });
    const activeAccs = (state.library && state.library.activeAccounts) || [];
    const selAcc = activeAccs.find((a) => a.key === account);
    $('#dd-snap-account .dropdown-label').textContent = selAcc ? selAcc.shortNick : '全部账号';
    $('#dd-snap-account').classList.toggle('has-value', Boolean(account));
    $$('#dd-snap-account-menu .dd-item').forEach((b) => {
      b.classList.toggle('selected', b.dataset.val === account);
    });

    const filtered = allSnaps.filter((s) => {
      if (account && (!s.account || s.account.key !== account)) return false;
      if (type && s.type !== type) return false;
      if (q) {
        const meta = getSnapshotDisplayMeta(s);
        const hay = [
          s.account && s.account.nick,
          s.account && s.account.shortNick,
          meta.title,
          meta.badgeText,
          meta.hasHero ? s.agent.cn : '',
          s.dateDay,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const summaryEl = $('#snap-summary-label');
    if (filtered.length !== allSnaps.length) {
      summaryEl.textContent = `筛选 ${filtered.length} / 共 ${allSnaps.length} 张截图`;
    } else {
      summaryEl.textContent = `共 ${allSnaps.length} 张截图`;
    }

    if (allSnaps.length === 0) {
      container.innerHTML = `<div class="empty-state">未在当前账号的本地快照库中检测到游戏截图。</div>`;
      return;
    }

    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">当前筛选条件下没有匹配的截图。</div>`;
      return;
    }

    const showAcc = Boolean(state.library && state.library.multiAccount);

    container.innerHTML = `
      <div class="snapshot-grid">
        ${filtered
          .map((s) => {
            const meta = getSnapshotDisplayMeta(s);
            const accBadge = (showAcc && s.account)
              ? `<span class="account-chip acc-c${s.account.colorIdx}" title="${escHtml(s.account.nick)}">${escHtml(s.account.shortNick)}</span>`
              : '';
            const kdaBadge = meta.hasStats
              ? (() => {
                  const kdCls = s.stats.kills > s.stats.deaths ? 'pos' : (s.stats.kills < s.stats.deaths ? 'neg' : 'even');
                  return `<span class="fav-kda-pill ${kdCls}">KDA ${s.stats.kills}/${s.stats.deaths}/${s.stats.assists}</span>`;
                })()
              : '';
            const scoreBadge = meta.hasScore
              ? `<span class="score-pill ${s.stats.hasWon ? 'win' : 'loss'}" style="height:19px;font-size:11px;padding:0 6px;">${s.stats.hasWon ? '胜' : '败'} ${s.stats.roundsWon}:${s.stats.roundsLost}</span>`
              : '';

            return `
              <article class="snapshot-card" data-snap-id="${escHtml(s.id)}">
                <div class="fav-card-top">
                  <div class="fav-card-match" data-open-snap="${escHtml(s.id)}">
                    ${meta.heroImg ? `<img class="fav-card-avatar" loading="lazy" src="${meta.heroImg}" alt="" />` : ''}
                    <div class="fav-card-match-meta">
                      ${accBadge}
                      <span class="fav-card-map">${escHtml(meta.title)}</span>
                      ${kdaBadge}
                      ${scoreBadge}
                    </div>
                  </div>
                </div>

                <div class="snapshot-thumb-wrap" data-open-snap="${escHtml(s.id)}">
                  <img class="snapshot-thumb" loading="lazy" src="${mediaUrl(s.thumb)}" alt="" />
                  <span class="clip-type-pill ${meta.badgeCls}">${escHtml(meta.badgeText)}</span>
                  ${s.isFavorited ? `<span class="clip-fav-badge" title="已收藏">${svgStarMini(true)}</span>` : ''}
                </div>

                <div class="snapshot-card-footer">
                  <span class="snapshot-date">${escHtml((s.timeStr || s.dateDay || '').slice(0, 16))}</span>
                  <div class="fav-card-actions">
                    <button class="mini-action-btn fav btn-snap-fav ${s.isFavorited ? 'active' : ''}" type="button" data-snap-id="${escHtml(s.id)}" title="${s.isFavorited ? '取消收藏' : '收藏该截图'}">
                      ${svgStarMini(Boolean(s.isFavorited))}
                    </button>
                    <button class="mini-action-btn btn-snap-locate" type="button" data-snap-id="${escHtml(s.id)}" title="在资源管理器中定位文件">
                      ${svgFolderMini()}
                    </button>
                    <button class="mini-action-btn danger btn-snap-delete" type="button" data-snap-id="${escHtml(s.id)}" title="移入回收站">
                      ${svgTrashMini()}
                    </button>
                  </div>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function updateBatchBar() {
    const count = state.selectedVideoIds.size;
    const bar = $('#batch-bar');
    if (state.section === 'moments' && count > 0) {
      $('#batch-count').textContent = `已选 ${count} 个视频`;
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  }

  // ==================== FAVORITES MANAGEMENT VIEW (VIDEOS + SNAPSHOTS) ====================
  function getFilteredFavorites() {
    const lib = state.library;
    if (!lib) return { items: [], totalFavCount: 0, filteredBytes: 0 };

    const { kind, account, type, sort, query } = state.favFilters;
    const q = (query || '').trim().toLowerCase();
    const all = [];

    for (const m of (lib.matches || [])) {
      for (const v of (m.videos || [])) {
        if (v.isFavorited) {
          all.push({
            kind: 'video',
            id: v.videoId,
            favKey: `video:${v.videoId}`,
            favoritedAt: v.favoritedAt || 0,
            timeMs: m.timeMs || v.timeMs || 0,
            size: v.size || 0,
            match: m,
            video: v,
          });
        }
      }
    }

    for (const s of (lib.snapshots || [])) {
      if (s.isFavorited) {
        all.push({
          kind: 'snapshot',
          id: s.id,
          favKey: `snapshot:${s.id}`,
          favoritedAt: s.favoritedAt || 0,
          timeMs: s.timeMs || 0,
          size: s.size || 0,
          snapshot: s,
        });
      }
    }

    const filtered = all.filter((item) => {
      if (kind !== 'all' && item.kind !== kind) return false;

      if (item.kind === 'video') {
        const { match: m, video: v } = item;
        if (account && (!m.account || m.account.key !== account)) return false;
        if (type && !videoMatchesSingleType(v, type)) return false;
        if (q) {
          const hay = [
            m.account && m.account.nick,
            m.account && m.account.shortNick,
            m.map && m.map.cn,
            m.agent && m.agent.cn,
            m.mode && m.mode.cn,
            m.dateDay,
            v.name,
            v.type,
            v.favoriteNote,
          ].filter(Boolean).join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }

      // Snapshot item
      const s = item.snapshot;
      if (account && (!s.account || s.account.key !== account)) return false;
      if (type && kind !== 'snapshot') return false; // Video-only kill type filter excludes snapshots
      if (q) {
        const meta = getSnapshotDisplayMeta(s);
        const hay = [
          s.account && s.account.nick,
          s.account && s.account.shortNick,
          meta.title,
          meta.badgeText,
          meta.hasHero ? s.agent.cn : '',
          s.dateDay,
          s.favoriteNote,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sort === 'matchTime') {
      filtered.sort((a, b) => b.timeMs - a.timeMs);
    } else if (sort === 'size') {
      filtered.sort((a, b) => b.size - a.size);
    } else {
      filtered.sort((a, b) => b.favoritedAt - a.favoritedAt);
    }

    let filteredBytes = 0;
    for (const it of filtered) filteredBytes += it.size;

    return { items: filtered, totalFavCount: all.length, filteredBytes };
  }

  function updateFavBatchBar() {
    const count = state.selectedFavKeys.size;
    const bar = $('#fav-batch-bar');
    if (state.section === 'favorites' && count > 0) {
      $('#fav-batch-count').textContent = `已选 ${count} 个收藏`;
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  }

  function formatFavDateShort(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function renderFavorites() {
    const container = $('#favorites-content');
    const { items, totalFavCount, filteredBytes } = getFilteredFavorites();

    // Sync Kind Switcher (全部 | 视频 | 截图) & Hide video-only pills when viewing Snapshots
    $$('#fav-kind-group .kind-seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.favKind === state.favFilters.kind);
    });
    const isSnapOnly = state.favFilters.kind === 'snapshot';
    $('#fav-type-pill-group').classList.toggle('hidden', isSnapOnly);
    $('#fav-type-divider').classList.toggle('hidden', isSnapOnly);

    $$('#fav-type-pill-group .type-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.favType === state.favFilters.type);
    });
    const activeAccs = (state.library && state.library.activeAccounts) || [];
    const selFavAcc = activeAccs.find((a) => a.key === state.favFilters.account);
    $('#dd-fav-account .dropdown-label').textContent = selFavAcc ? selFavAcc.shortNick : '全部账号';
    $('#dd-fav-account').classList.toggle('has-value', Boolean(state.favFilters.account));
    $$('#dd-fav-account-menu .dd-item').forEach((b) => {
      b.classList.toggle('selected', b.dataset.val === state.favFilters.account);
    });
    const sortLabels = { favoritedAt: '按收藏时间', matchTime: '按时间先后', size: '按文件大小' };
    $('#dd-fav-sort .dropdown-label').textContent = sortLabels[state.favFilters.sort] || '按收藏时间';
    $$('#dd-fav-sort-menu .dd-item').forEach((b) => {
      b.classList.toggle('selected', b.dataset.val === state.favFilters.sort);
    });

    const summaryEl = $('#fav-summary-label');
    if (items.length !== totalFavCount) {
      summaryEl.textContent = `筛选 ${items.length} / 共 ${totalFavCount} 个收藏 · ${formatSizeMB(filteredBytes)}`;
    } else {
      summaryEl.textContent = `共 ${totalFavCount} 个收藏 · ${formatSizeMB(filteredBytes)}`;
    }

    const selectAllBtn = $('#btn-fav-select-all');
    const allSelected = items.length > 0 && items.every((it) => state.selectedFavKeys.has(it.favKey));
    selectAllBtn.textContent = allSelected ? '取消全选' : '全选当前';
    selectAllBtn.disabled = items.length === 0;

    updateFavBatchBar();

    if (totalFavCount === 0) {
      container.innerHTML = `
        <div class="fav-empty-state">
          <div class="fav-empty-icon">${svgStarMini(true)}</div>
          <div class="fav-empty-title">还没有收藏任何视频或截图</div>
          <div class="fav-empty-desc">在「时刻」、「截图」列表或播放/大图界面点击星标 ☆（播放时快捷键 B），即可随时收藏并在此统一管理、筛选与备注。</div>
        </div>
      `;
      return;
    }

    if (items.length === 0) {
      container.innerHTML = `<div class="empty-state">当前筛选或搜索条件下没有匹配的收藏内容。</div>`;
      return;
    }

    const showAcc = Boolean(state.library && state.library.multiAccount);

    container.innerHTML = `
      <div class="favorites-grid">
        ${items
          .map((item) => {
            const isChecked = state.selectedFavKeys.has(item.favKey);
            const favTimeStr = item.favoritedAt ? `收藏于 ${formatFavDateShort(item.favoritedAt)}` : '';

            if (item.kind === 'snapshot') {
              const s = item.snapshot;
              const meta = getSnapshotDisplayMeta(s);
              const accBadge = (showAcc && s.account)
                ? `<span class="account-chip acc-c${s.account.colorIdx}" title="${escHtml(s.account.nick)}">${escHtml(s.account.shortNick)}</span>`
                : '';
              const kdaBadge = meta.hasStats
                ? (() => {
                    const kdCls = s.stats.kills > s.stats.deaths ? 'pos' : (s.stats.kills < s.stats.deaths ? 'neg' : 'even');
                    return `<span class="fav-kda-pill ${kdCls}">KDA ${s.stats.kills}/${s.stats.deaths}/${s.stats.assists}</span>`;
                  })()
                : '';
              const scoreBadge = meta.hasScore
                ? `<span class="score-pill ${s.stats.hasWon ? 'win' : 'loss'}" style="height:19px;font-size:11px;padding:0 6px;">${s.stats.hasWon ? '胜' : '败'} ${s.stats.roundsWon}:${s.stats.roundsLost}</span>`
                : '';

              return `
                <article class="fav-card ${isChecked ? 'selected' : ''}" data-fav-kind="snapshot" data-fav-id="${escHtml(s.id)}">
                  <div class="fav-card-top">
                    <div class="fav-card-match" data-open-fav-snap="${escHtml(s.id)}" title="点击查看大图">
                      ${meta.heroImg ? `<img class="fav-card-avatar" loading="lazy" src="${meta.heroImg}" alt="" />` : ''}
                      <div class="fav-card-match-meta">
                        ${accBadge}
                        <span class="fav-card-map">${escHtml(meta.title)}</span>
                        ${kdaBadge}
                        ${scoreBadge}
                        <span class="fav-card-sub">${escHtml(s.dateDay || '')}</span>
                      </div>
                    </div>
                    <input type="checkbox" class="fav-card-check" data-fav-key="${escHtml(item.favKey)}" ${isChecked ? 'checked' : ''} title="选中用于批量管理" />
                  </div>

                  <div class="snapshot-thumb-wrap" data-open-fav-snap="${escHtml(s.id)}">
                    <img class="snapshot-thumb" loading="lazy" src="${mediaUrl(s.thumb)}" alt="" />
                    <span class="clip-type-pill ${meta.badgeCls}">${escHtml(meta.badgeText)}</span>
                  </div>

                  <div class="fav-note-row">
                    <input
                      class="fav-note-input"
                      type="text"
                      maxlength="120"
                      data-note-kind="snapshot"
                      data-note-id="${escHtml(s.id)}"
                      value="${escHtml(s.favoriteNote || '')}"
                      placeholder="添加收藏备注（回车自动保存）..."
                    />
                  </div>

                  <div class="fav-card-footer">
                    <span class="fav-card-time">${escHtml(favTimeStr)}</span>
                    <div class="fav-card-actions">
                      <button class="mini-action-btn fav active btn-fav-unfav" type="button" data-fav-kind="snapshot" data-fav-id="${escHtml(s.id)}" title="取消收藏">
                        ${svgStarMini(true)}
                      </button>
                      <button class="mini-action-btn btn-fav-locate" type="button" data-fav-kind="snapshot" data-fav-id="${escHtml(s.id)}" title="在资源管理器中定位">
                        ${svgFolderMini()}
                      </button>
                      <button class="mini-action-btn danger btn-fav-delete" type="button" data-fav-kind="snapshot" data-fav-id="${escHtml(s.id)}" title="移入回收站">
                        ${svgTrashMini()}
                      </button>
                    </div>
                  </div>
                </article>
              `;
            }

            // Video favorite card
            const { match: m, video: v } = item;
            const posterSrc = v.poster ? mediaUrl(v.poster) : '';
            const badge = getClipBadgeMeta(v);
            const durText = formatDuration(v.durationMs, true);
            const sizeText = formatSizeMB(v.size);
            const killStrip = renderMiniKillStripHtml(v);
            const hasHero = m.agent && m.agent.cn && m.agent.cn !== '未知英雄';
            const heroImg = hasHero && m.agent.img ? assetUrl(m.agent.img) : '';
            const mapName = (m.map && m.map.cn) || '历史战局';
            const hasStats = Boolean(m.stats);
            const isWin = hasStats ? m.stats.hasWon : true;
            const scoreBadge = hasStats
              ? `<span class="score-pill ${isWin ? 'win' : 'loss'}" style="height:19px;font-size:11px;padding:0 6px;">${isWin ? '胜' : '败'} ${m.stats.roundsWon}:${m.stats.roundsLost}</span>`
              : '';
            const kdaBadge = hasStats
              ? (() => {
                  const kdCls = m.stats.kills > m.stats.deaths ? 'pos' : (m.stats.kills < m.stats.deaths ? 'neg' : 'even');
                  return `<span class="fav-kda-pill ${kdCls}">KDA ${m.stats.kills}/${m.stats.deaths}/${m.stats.assists}</span>`;
                })()
              : (hasHero ? `<span class="fav-card-sub">${escHtml(m.agent.cn)}</span>` : '');
            const favAccBadge = (showAcc && m.account)
              ? `<span class="account-chip acc-c${m.account.colorIdx}" title="${escHtml(m.account.nick)}">${escHtml(m.account.shortNick)}</span>`
              : '';

            return `
              <article class="fav-card ${isChecked ? 'selected' : ''}" data-fav-kind="video" data-fav-id="${escHtml(v.videoId)}" data-match-id="${escHtml(m.matchId)}">
                <div class="fav-card-top">
                  <div class="fav-card-match" data-open-fav-match="${escHtml(m.matchId)}" data-open-fav-video="${escHtml(v.videoId)}" title="点击播放该视频">
                    ${heroImg ? `<img class="fav-card-avatar" loading="lazy" src="${heroImg}" alt="" />` : ''}
                    <div class="fav-card-match-meta">
                      ${favAccBadge}
                      <span class="fav-card-map">${escHtml(mapName)}</span>
                      ${kdaBadge}
                      ${scoreBadge}
                      <span class="fav-card-sub">${escHtml(m.dateDay || '')}</span>
                    </div>
                  </div>
                  <input type="checkbox" class="fav-card-check" data-fav-key="${escHtml(item.favKey)}" ${isChecked ? 'checked' : ''} title="选中用于批量管理" />
                </div>

                <div class="clip-thumb" data-open-fav-match="${escHtml(m.matchId)}" data-open-fav-video="${escHtml(v.videoId)}">
                  ${posterSrc ? `<img loading="lazy" src="${posterSrc}" alt="${escHtml(v.name)}" />` : `<div class="clip-thumb-fallback">无封面预览</div>`}
                  <span class="clip-type-pill ${badge.cls}">${escHtml(badge.label)}</span>
                  <span class="clip-dur-chip">${escHtml(durText)} · ${escHtml(sizeText)}</span>
                  <div class="clip-play-overlay">
                    <div class="clip-play-btn">
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
                    </div>
                  </div>
                </div>
                ${killStrip}

                <div class="fav-note-row">
                  <input
                    class="fav-note-input"
                    type="text"
                    maxlength="120"
                    data-note-kind="video"
                    data-note-id="${escHtml(v.videoId)}"
                    value="${escHtml(v.favoriteNote || '')}"
                    placeholder="添加收藏备注（回车自动保存）..."
                  />
                </div>

                <div class="fav-card-footer">
                  <span class="fav-card-time">${escHtml(favTimeStr)}</span>
                  <div class="fav-card-actions">
                    <button class="mini-action-btn fav active btn-fav-unfav" type="button" data-fav-kind="video" data-fav-id="${escHtml(v.videoId)}" title="取消收藏">
                      ${svgStarMini(true)}
                    </button>
                    <button class="mini-action-btn btn-fav-trim" type="button" data-match-id="${escHtml(m.matchId)}" data-video-id="${escHtml(v.videoId)}" title="剪辑该视频">
                      ${svgScissorsMini()}
                    </button>
                    <button class="mini-action-btn btn-fav-locate" type="button" data-fav-kind="video" data-fav-id="${escHtml(v.videoId)}" title="在资源管理器中定位">
                      ${svgFolderMini()}
                    </button>
                    <button class="mini-action-btn danger btn-fav-delete" type="button" data-fav-kind="video" data-fav-id="${escHtml(v.videoId)}" title="移入回收站">
                      ${svgTrashMini()}
                    </button>
                  </div>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  // ==================== VIEW 2: FULL-CANVAS WHOLE-MATCH THEATER ====================
  function getActiveMatch() {
    if (!state.library || !state.activeMatchId) return null;
    return state.library.matches.find((m) => m.matchId === state.activeMatchId) || null;
  }

  function getActiveVideo() {
    const m = getActiveMatch();
    if (!m || !state.activeVideoId) return null;
    return m.videos.find((v) => v.videoId === state.activeVideoId) || null;
  }

  function openMatchTheater(matchId, videoId = null, autoEnterEdit = false) {
    const lib = state.library;
    if (!lib) return;
    const match = lib.matches.find((m) => m.matchId === matchId);
    if (!match || !match.videos || match.videos.length === 0) return;
    const video = (videoId && match.videos.find((v) => v.videoId === videoId)) || match.videos[0];

    if (state.view === 'manager') {
      state.savedScrollTop = $('#moments-content').scrollTop;
    }

    exitEditorMode();

    state.activeMatchId = match.matchId;
    state.activeVideoId = video.videoId;
    state.view = 'detail';

    // Top Match Identity Pill (WITH YEAR & FILE SIZE & MULTI-ACCOUNT TAG)
    const accTagEl = $('#detail-account-tag');
    if (state.library && state.library.multiAccount && match.account) {
      accTagEl.textContent = match.account.shortNick;
      accTagEl.title = match.account.nick;
      accTagEl.className = `account-chip acc-c${match.account.colorIdx}`;
    } else {
      accTagEl.className = 'account-chip hidden';
    }

    const hasStats = Boolean(match.stats);
    const isWin = hasStats ? match.stats.hasWon : true;
    const hasHero = match.agent && match.agent.cn !== '未知英雄' && match.agent.img;
    const heroImgEl = $('#detail-hero-img');
    heroImgEl.src = hasHero ? assetUrl(match.agent.img) : '';
    heroImgEl.classList.toggle('hidden', !hasHero);

    $('#detail-map-name').textContent = (match.map && match.map.cn) || '历史战局';

    const modeText = (match.mode && match.mode.cn) || '';
    const modeEl = $('#detail-mode');
    modeEl.textContent = modeText;
    modeEl.classList.toggle('hidden', !modeText);

    const resPill = $('#detail-result-pill');
    if (hasStats) {
      resPill.textContent = `${isWin ? '胜' : '败'} ${match.stats.roundsWon}:${match.stats.roundsLost}`;
      resPill.className = `score-pill ${isWin ? 'win' : 'loss'}`;
      resPill.classList.remove('hidden');
    } else {
      resPill.classList.add('hidden');
    }

    const kdaEl = $('#detail-kda');
    if (hasStats) {
      kdaEl.textContent = `KDA ${match.stats.kills}/${match.stats.deaths}/${match.stats.assists}`;
      kdaEl.classList.remove('hidden');
    } else if (hasHero) {
      kdaEl.textContent = match.agent.cn;
      kdaEl.classList.remove('hidden');
    } else {
      kdaEl.classList.add('hidden');
    }

    // Full date with YEAR (YYYY-MM-DD HH:MM)
    $('#detail-match-time').textContent = match.timeShort || match.dateDay || '--';

    // Show multi-clip nav arrows & autoplay when match has >1 clips
    const multi = match.videos.length > 1;
    $('#btn-prev-clip').classList.toggle('hidden', !multi);
    $('#btn-next-clip').classList.toggle('hidden', !multi);
    $('#autoplay-match-wrap').classList.toggle('hidden', !multi);

    renderMatchClipStrip(match, video);
    loadVideoIntoPlayer(video);
    renderCurrentView();

    if (autoEnterEdit) {
      const player = $('#video-player');
      if (player.readyState >= 1 && player.duration > 0) {
        enterEditorMode();
      } else {
        player.addEventListener('loadedmetadata', () => enterEditorMode(), { once: true });
      }
    }
  }

  function closeMatchTheater() {
    $('#video-player').pause();
    exitEditorMode();
    state.view = 'manager';
    renderCurrentView();
  }

  function renderMatchClipStrip(match, activeVideo) {
    const strip = $('#detail-clip-strip');
    strip.innerHTML = match.videos
      .map((v) => {
        const isActive = v.videoId === activeVideo.videoId;
        const badge = getClipBadgeMeta(v);
        const durStr = formatDuration(v.durationMs, true);
        return `
          <button class="match-clip-pill ${isActive ? 'active' : ''}" type="button" data-video-id="${escHtml(v.videoId)}" title="${escHtml(v.name)} (${durStr})">
            <span class="clip-pill-dot ${badge.cls}"></span>
            <span>${escHtml(badge.shortLabel)}</span>
            ${v.isFavorited ? '<span class="clip-pill-star" title="已收藏">★</span>' : ''}
            <span class="clip-pill-dur">${durStr}</span>
          </button>
        `;
      })
      .join('');

    const activePill = strip.querySelector('.match-clip-pill.active');
    if (activePill) {
      activePill.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }

  function switchMatchClip(delta) {
    const match = getActiveMatch();
    if (!match || match.videos.length <= 1) return;
    const idx = match.videos.findIndex((v) => v.videoId === state.activeVideoId);
    if (idx === -1) return;
    const nextIdx = (idx + delta + match.videos.length) % match.videos.length;
    const nextVideo = match.videos[nextIdx];
    openMatchTheater(match.matchId, nextVideo.videoId, false);
    showHud(`本局第 ${nextIdx + 1}/${match.videos.length} 段 · ${getClipBadgeMeta(nextVideo).shortLabel}`);
  }

  function syncSpeedUI(rate) {
    const r = Number(rate) || 1;
    state.playbackRate = r;
    const btn = $('#btn-speed');
    btn.textContent = `${r}x`;
    btn.classList.toggle('active', Math.abs(r - 1) >= 0.001);
    $$('#speed-menu button').forEach((b) => {
      b.classList.toggle('active', Math.abs(Number(b.dataset.rate) - r) < 0.001);
    });
  }

  function loadVideoIntoPlayer(video) {
    const player = $('#video-player');
    const badge = getClipBadgeMeta(video);

    const badgeEl = $('#player-clip-badge');
    badgeEl.textContent = badge.label;
    badgeEl.className = `clip-type-pill ${badge.cls}`;
    syncDetailFavUI(video);

    // File size is now displayed in the TOP header next to the year/date!
    $('#player-file-size').textContent = formatSizeMB(video.size);
    $('#time-current').textContent = '00:00';
    $('#time-total').textContent = `/${formatDuration(video.durationMs, true)}`;
    $('#timeline-progress').style.width = '0%';
    $('#timeline-buffered').style.width = '0%';
    $('#kill-popover').classList.add('hidden');
    $('#btn-kill-info').classList.remove('active');
    $('#speed-menu').classList.add('hidden');

    // Strictly reset playback speed to 1.0x on every clip switch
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

    const killBtn = $('#btn-kill-info');
    if (kills.length > 0) {
      killBtn.classList.remove('hidden');
      $('#btn-kill-info-text').textContent = `${kills.length} 击杀`;
    } else {
      killBtn.classList.add('hidden');
    }

    if (!totalMs || kills.length === 0) {
      markersEl.innerHTML = '';
      return;
    }

    markersEl.innerHTML = kills
      .map((k, idx) => {
        const pct = Math.max(0.6, Math.min(99.4, (k.timeMs / totalMs) * 100));
        return `<div class="kill-dot" data-kill-idx="${idx}" style="left:${pct.toFixed(3)}%"></div>`;
      })
      .join('');
  }

  function renderKillPopover(video) {
    const kills = video.kills || [];
    $('#kill-popover-count').textContent = `${kills.length} 次击杀`;
    const listEl = $('#kill-popover-list');
    if (kills.length === 0) {
      listEl.innerHTML = `<div style="padding:14px 12px;color:#8a94a2;font-size:12px;">该片段无结构化击杀时间轴记录</div>`;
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
            <span style="color:#8a94a2;">${roundTag}</span>
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${victim}${weapon}</span>
            ${hs}
          </div>
        `;
      })
      .join('');
  }

  // ==================== VISUAL MULTI-SEGMENT CLIP EDITOR ====================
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
    $('#detail-footer-hint').classList.add('hidden');
    $('#timeline-wrap').classList.add('hidden');
    $('#editor-timeline-wrap').classList.remove('hidden');

    renderEditorTimeline();
    renderEditorKillPins(v, dur);
    updateEditorPlayhead();
    fitVideoStage();
  }

  function exitEditorMode() {
    state.editor.active = false;
    state.editor.drag = null;
    $('#btn-trim').classList.remove('active');
    $('#btn-trim-label').textContent = '剪辑';
    $$('.editor-only').forEach((el) => el.classList.add('hidden'));
    $('#detail-footer-hint').classList.remove('hidden');
    $('#timeline-wrap').classList.remove('hidden');
    $('#editor-timeline-wrap').classList.add('hidden');
    fitVideoStage();
  }

  function renderEditorTimeline() {
    const { duration, segments, selectedIdx } = state.editor;
    if (!duration) return;

    const segsEl = $('#editor-segments');
    segsEl.innerHTML = segments
      .map((seg, idx) => {
        const leftPct = (seg.start / duration) * 100;
        const widthPct = Math.max(0.8, ((seg.end - seg.start) / duration) * 100);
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

    const totalOut = segments.reduce((a, s) => a + (s.end - s.start), 0);
    const outStr = formatDuration(totalOut, false);
    $('#editor-out-dur-top').textContent = outStr;
    $('#editor-summary-inline').textContent = `保留 ${segments.length} 段 · 预计 ${outStr} · 存回源目录`;
    $('#btn-seg-delete').disabled = segments.length <= 1;
  }

  function renderEditorKillPins(video, durationSec) {
    const pinsEl = $('#editor-kill-pins');
    const kills = video.kills || [];
    if (!durationSec || kills.length === 0) {
      pinsEl.innerHTML = '';
      return;
    }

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
            <div class="pin-stem"></div>
            <div class="pin-badge">${c.kills.length}</div>
          </div>
        `;
      })
      .join('');
  }

  function updateEditorPlayhead() {
    if (!state.editor.active || !state.editor.duration) return;
    const player = $('#video-player');
    const cur = player.currentTime || 0;
    const pct = Math.max(0, Math.min(100, (cur / state.editor.duration) * 100));
    $('#editor-playhead').style.left = `${pct.toFixed(3)}%`;
    $('#editor-playhead-tip').textContent = formatDuration(cur, false);
  }

  function splitSegmentAtPlayhead() {
    if (!state.editor.active) return;
    const player = $('#video-player');
    const t = player.currentTime || 0;
    const segs = state.editor.segments;
    const idx = segs.findIndex((s) => t > s.start + 0.4 && t < s.end - 0.4);
    if (idx === -1) {
      showToast('请将下方青色光标移到某个片段内部（距两端至少 0.4 秒）再拆分');
      return;
    }
    const target = segs[idx];
    const leftSeg = { id: Date.now() + Math.random(), start: target.start, end: t };
    const rightSeg = { id: Date.now() + Math.random() + 1, start: t, end: target.end };
    segs.splice(idx, 1, leftSeg, rightSeg);
    state.editor.selectedIdx = idx + 1;
    renderEditorTimeline();
    showHud(`][ 已在 ${formatDuration(t, false)} 处拆分`);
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

  function resetEditorSegments() {
    if (!state.editor.active || !state.editor.duration) return;
    state.editor.segments = [{ id: Date.now(), start: 0, end: state.editor.duration }];
    state.editor.selectedIdx = 0;
    renderEditorTimeline();
    showHud('↺ 已重置为完整片段');
  }

  async function saveEditedVideo() {
    if (!state.editor.active || state.editor.segments.length === 0) return;
    const btn = $('#btn-save-clip-top');
    const origHtml = btn.innerHTML;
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
      updateTopAccountPill();
      exitEditorMode();
      showToast(`已保存至原对局目录：${res.clip.name}`, 3600);
      openMatchTheater(state.activeMatchId, res.clip.videoId, false);
    } catch (err) {
      showToast(`剪辑导出失败: ${err.message}`, 4000);
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
      if (state.editor.active) renderEditorTimeline();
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
  async function deleteVideos(videoIds, customPrompt = null) {
    if (!videoIds || videoIds.length === 0) return;
    const label = customPrompt || (
      videoIds.length === 1
        ? '确定将该视频移入 Windows 回收站吗？（若该对局已无其他视频，将自动把整个对局文件夹一并移入回收站）'
        : `确定将选中的 ${videoIds.length} 个视频移入 Windows 回收站吗？（空对局文件夹也会一并清理）`
    );
    if (!window.confirm(label)) return;

    try {
      const res = await api('/api/delete-video', {
        method: 'POST',
        body: JSON.stringify({ videoIds }),
      });
      for (const id of videoIds) {
        state.selectedVideoIds.delete(id);
        state.selectedFavKeys.delete(`video:${id}`);
      }
      state.library = {
        ...state.library,
        ...res.library,
        storageBytes: res.storageBytes,
        storageInfo: res.storageInfo,
      };
      state.galleryDirty = true;
      updateStorageUI(res.storageBytes, res.storageInfo);
      updateTopAccountPill();
      updateFavTabBadge();
      buildDropdownMenus();

      if (state.view === 'detail' && videoIds.includes(state.activeVideoId)) {
        const match = state.library.matches.find((m) => m.matchId === state.activeMatchId);
        if (match && match.videos.length > 0) {
          openMatchTheater(match.matchId, match.videos[0].videoId, false);
        } else {
          exitEditorMode();
          state.activeMatchId = null;
          state.activeVideoId = null;
          state.view = 'manager';
          $('#video-player').pause();
          renderCurrentView();
        }
      } else if (state.section === 'favorites') {
        renderFavorites();
      } else {
        renderMoments(true);
      }

      const folderMsg = res.deletedFolders && res.deletedFolders.length > 0
        ? `（已清理 ${res.deletedFolders.length} 个空对局文件夹）`
        : '';
      showToast(`已将 ${videoIds.length} 个视频移入回收站${folderMsg}`, 3400);
    } catch (err) {
      showToast(`删除失败: ${err.message}`);
    }
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    // Refresh & Unified Settings (both gear & account pill open the ONE unified Settings panel!)
    $('#btn-top-refresh').addEventListener('click', () => {
      state.savedScrollTop = $('#moments-content').scrollTop;
      loadLibrary(true).then(() => showToast('已重新扫描本地视频库并更新空间统计'));
    });

    $('#account-pill').addEventListener('click', openUnifiedSettingsModal);
    $('#btn-settings').addEventListener('click', openUnifiedSettingsModal);

    $('#btn-open-root').addEventListener('click', () => {
      api('/api/open-folder', { method: 'POST' }).catch((err) => showToast(err.message));
    });

    // Unified Settings / Onboarding overlay events
    $('#btn-onboarding-close').addEventListener('click', hideUnifiedSettings);
    $('#onboarding-overlay').addEventListener('click', (e) => {
      if (e.target === $('#onboarding-overlay') && !$('#btn-onboarding-close').classList.contains('hidden')) {
        hideUnifiedSettings();
      }
    });
    $('#onboarding-body').addEventListener('click', (e) => {
      const allowClose = !$('#btn-onboarding-close').classList.contains('hidden');

      // One-click "Select All Accounts" aggregation button
      if (e.target.closest('#btn-ob-select-all')) {
        const allDirs = $$('#onboarding-body .ob-account-card')
          .map((el) => el.dataset.obDir)
          .filter(Boolean);
        if (allDirs.length > 0) {
          updateActiveDirs(allDirs, !allowClose);
        }
        return;
      }

      const card = e.target.closest('.ob-account-card');
      if (!card) return;
      const targetDir = card.dataset.obDir;
      if (!targetDir) return;

      // On first-run onboarding: clicking a card enters it directly
      if (!allowClose) {
        selectOnboardingDir(targetDir, false);
        return;
      }

      // In Settings mode: toggle this account in/out of activeDirs for multi-account aggregation!
      const curDirs = (state.library && Array.isArray(state.library.activeDirs) && state.library.activeDirs.length > 0)
        ? [...state.library.activeDirs]
        : (state.library && state.library.videoDir ? [state.library.videoDir] : []);
      const targetLower = targetDir.toLowerCase();
      const idx = curDirs.findIndex((d) => d.toLowerCase() === targetLower);
      if (idx >= 0) {
        if (curDirs.length <= 1) {
          showToast('请至少保留 1 个已启用的账号目录');
          return;
        }
        curDirs.splice(idx, 1);
      } else {
        curDirs.push(targetDir);
      }
      updateActiveDirs(curDirs, false);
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
      const allowClose = !$('#btn-onboarding-close').classList.contains('hidden');
      selectOnboardingDir($('#onboarding-dir-input').value, allowClose);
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
        const allowClose = !$('#btn-onboarding-close').classList.contains('hidden');
        await selectOnboardingDir(smbPath, allowClose);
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
        showUnifiedSettings(res.accounts || [], allowClose, res.ffmpegPath || '', res.activeDirs || null);
        showToast(`重新检测完成，共发现 ${(res.accounts || []).length} 个目录`);
      } catch (err) {
        showToast(err.message);
      }
    });

    // Auto-save historical toggle immediately on click (no extra Save button needed!)
    $('#chk-include-historical').addEventListener('change', async (e) => {
      const includeHistorical = e.target.checked;
      try {
        const data = await api('/api/settings', {
          method: 'POST',
          body: JSON.stringify({ includeHistorical }),
        });
        state.library = data;
        state.galleryDirty = true;
        state.savedScrollTop = 0;
        updateStorageUI(data.storageBytes, data.storageInfo);
        updateTopAccountPill();
        buildDropdownMenus();
        renderCurrentView();
        showToast(
          includeHistorical
            ? `已开启显示无战绩历史录像（共 ${data.totalMatches} 局 · ${data.totalVideos} 个视频）`
            : `已切换为仅显示完整战绩对局（共 ${data.totalMatches} 局 · ${data.totalVideos} 个视频）`,
        );
      } catch (err) {
        e.target.checked = !includeHistorical;
        showToast(`切换失败: ${err.message}`);
      }
    });

    // Save FFmpeg path explicitly
    $('#btn-save-settings').addEventListener('click', async () => {
      const ffmpegPath = $('#input-ffmpeg-path').value.trim();
      try {
        const data = await api('/api/settings', {
          method: 'POST',
          body: JSON.stringify({ ffmpegPath }),
        });
        state.library = data;
        $('#onboarding-env-status').textContent = data.ffmpegPath
          ? '✓ 已检测到 FFmpeg，剪辑导出功能就绪'
          : '提示：未检测到本机 FFmpeg，播放与筛选不受影响，剪辑导出可在上方指定路径';
        showToast(data.ffmpegPath ? 'FFmpeg 路径已保存并就绪' : '已重置为自动检测 FFmpeg');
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

    // Pastel Type Pill Quick Filters (Single-select or Multi-select!)
    $('#type-pill-group').addEventListener('click', (e) => {
      const pill = e.target.closest('.type-pill');
      if (!pill) return;
      const t = pill.dataset.type;
      const useMulti = state.filters.multiType || e.ctrlKey || e.metaKey;

      if (t === '') {
        state.filters.types.clear();
      } else if (useMulti) {
        if (state.filters.types.has(t)) state.filters.types.delete(t);
        else state.filters.types.add(t);
      } else {
        if (state.filters.types.size === 1 && state.filters.types.has(t)) {
          state.filters.types.clear();
        } else {
          state.filters.types.clear();
          state.filters.types.add(t);
        }
      }
      syncFilterUI();
      renderMoments(false);
    });

    // Multi-Type Toggle Option
    $('#chk-multi-type').addEventListener('change', (e) => {
      state.filters.multiType = e.target.checked;
      if (!state.filters.multiType && state.filters.types.size > 1) {
        const first = [...state.filters.types][0];
        state.filters.types.clear();
        state.filters.types.add(first);
      }
      syncFilterUI();
      renderMoments(false);
    });

    // Show-Whole-Match Toggle Option
    $('#chk-whole-match').addEventListener('change', (e) => {
      state.filters.showWholeMatch = e.target.checked;
      syncFilterUI();
      renderMoments(false);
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

    $('#dd-account-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.filters.account = item.dataset.val;
      closeAllDropdowns();
      buildDropdownMenus();
      renderMoments(false);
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

    $('#btn-reset-filters').addEventListener('click', () => {
      state.filters.account = '';
      state.filters.hero = '';
      state.filters.mode = '';
      state.filters.types.clear();
      buildDropdownMenus();
      renderMoments(false);
    });

    // Track scroll position & Left Fused Date Quick-Jump Rail
    let scrollRaf = null;
    $('#moments-content').addEventListener('scroll', () => {
      state.savedScrollTop = $('#moments-content').scrollTop;
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        syncActiveDateRail();
      });
    });

    const dateRail = $('#date-rail');
    function railIndexFromClientY(clientY) {
      const items = $$('.date-rail-item');
      if (items.length === 0) return -1;
      let bestIdx = 0;
      let bestDist = Infinity;
      items.forEach((el, i) => {
        const r = el.getBoundingClientRect();
        const d = Math.abs(clientY - (r.top + r.height / 2));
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
          bubble.textContent = `${item.full} · ${item.count} 个视频`;
          bubble.classList.remove('hidden');
        }
      }
    });

    dateRail.addEventListener('mouseleave', () => {
      if (!state.isDraggingRail) {
        $('#date-rail-bubble').classList.add('hidden');
      }
    });

    // Moments timeline delegated events
    $('#moments-content').addEventListener('click', (e) => {
      const favBtn = e.target.closest('.btn-card-fav');
      if (favBtn) {
        e.stopPropagation();
        toggleFavoriteVideo(favBtn.dataset.videoId);
        return;
      }

      const trimBtn = e.target.closest('.btn-card-trim');
      if (trimBtn) {
        e.stopPropagation();
        openMatchTheater(trimBtn.dataset.matchId, trimBtn.dataset.videoId, true);
        return;
      }

      const locateBtn = e.target.closest('.btn-card-locate');
      if (locateBtn) {
        e.stopPropagation();
        api('/api/open-file', {
          method: 'POST',
          body: JSON.stringify({ videoId: locateBtn.dataset.videoId }),
        }).catch((err) => showToast(err.message));
        return;
      }

      const delClipBtn = e.target.closest('.btn-card-delete');
      if (delClipBtn) {
        e.stopPropagation();
        deleteVideos([delClipBtn.dataset.videoId]);
        return;
      }

      const delMatchBtn = e.target.closest('.tl-del-match-btn');
      if (delMatchBtn) {
        e.stopPropagation();
        const matchId = delMatchBtn.dataset.delMatch;
        const m = state.library && state.library.matches.find((x) => x.matchId === matchId);
        if (m && m.videos.length > 0) {
          deleteVideos(
            m.videos.map((v) => v.videoId),
            `确定将本局（${m.map.cn} · 共 ${m.videos.length} 个视频）及整个对局文件夹移入 Windows 回收站吗？`,
          );
        }
        return;
      }

      if (e.target.classList.contains('match-checkbox')) {
        e.stopPropagation();
        const matchId = e.target.dataset.matchId;
        const { matches } = getFilteredMatches();
        const match = matches.find((m) => m.matchId === matchId);
        if (match) {
          for (const v of match.videos) {
            if (e.target.checked) state.selectedVideoIds.add(v.videoId);
            else state.selectedVideoIds.delete(v.videoId);
          }
          const groupEl = e.target.closest('.match-group');
          if (groupEl) {
            groupEl.querySelectorAll('.clip-card').forEach((card) => {
              card.classList.toggle('selected', state.selectedVideoIds.has(card.dataset.videoId));
            });
          }
          updateBatchBar();
        }
        return;
      }

      if (e.target.closest('.match-check-wrap')) {
        e.stopPropagation();
        return;
      }

      const dossier = e.target.closest('[data-open-match]');
      if (dossier) {
        openMatchTheater(dossier.dataset.openMatch, null, false);
        return;
      }

      const card = e.target.closest('.clip-card');
      if (card) {
        openMatchTheater(card.dataset.matchId, card.dataset.videoId, false);
      }
    });

    // Batch actions (Moments)
    $('#btn-batch-fav').addEventListener('click', () => {
      batchFavoriteItems([...state.selectedVideoIds].map((id) => ({ kind: 'video', id })), true);
    });
    $('#btn-batch-delete').addEventListener('click', () => {
      deleteVideos([...state.selectedVideoIds]);
    });
    $('#btn-batch-clear').addEventListener('click', () => {
      state.selectedVideoIds.clear();
      $$('.clip-card.selected').forEach((c) => c.classList.remove('selected'));
      $$('.match-checkbox:checked').forEach((c) => { c.checked = false; });
      updateBatchBar();
    });

    // ==================== FAVORITES MANAGEMENT EVENTS (VIDEOS + SNAPSHOTS) ====================
    $('#fav-kind-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.kind-seg-btn');
      if (!btn) return;
      state.favFilters.kind = btn.dataset.favKind;
      if (state.favFilters.kind === 'snapshot') state.favFilters.type = '';
      renderFavorites();
    });

    $('#fav-type-pill-group').addEventListener('click', (e) => {
      const pill = e.target.closest('.type-pill');
      if (!pill) return;
      state.favFilters.type = pill.dataset.favType;
      renderFavorites();
    });

    $('#fav-search-input').addEventListener('input', (e) => {
      state.favFilters.query = e.target.value;
      renderFavorites();
    });

    $('#dd-fav-account-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.favFilters.account = item.dataset.val;
      closeAllDropdowns();
      renderFavorites();
    });

    $('#dd-fav-sort-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.favFilters.sort = item.dataset.val;
      closeAllDropdowns();
      renderFavorites();
    });

    $('#btn-fav-select-all').addEventListener('click', () => {
      const { items } = getFilteredFavorites();
      const allSelected = items.length > 0 && items.every((it) => state.selectedFavKeys.has(it.favKey));
      if (allSelected) {
        for (const it of items) state.selectedFavKeys.delete(it.favKey);
      } else {
        for (const it of items) state.selectedFavKeys.add(it.favKey);
      }
      renderFavorites();
    });

    $('#favorites-content').addEventListener('click', (e) => {
      if (e.target.classList.contains('fav-card-check')) {
        e.stopPropagation();
        const key = e.target.dataset.favKey;
        if (e.target.checked) state.selectedFavKeys.add(key);
        else state.selectedFavKeys.delete(key);
        const card = e.target.closest('.fav-card');
        if (card) card.classList.toggle('selected', e.target.checked);
        updateFavBatchBar();
        return;
      }

      const unfavBtn = e.target.closest('.btn-fav-unfav');
      if (unfavBtn) {
        e.stopPropagation();
        if (unfavBtn.dataset.favKind === 'snapshot') toggleFavoriteSnapshot(unfavBtn.dataset.favId);
        else toggleFavoriteVideo(unfavBtn.dataset.favId);
        return;
      }

      const trimBtn = e.target.closest('.btn-fav-trim');
      if (trimBtn) {
        e.stopPropagation();
        openMatchTheater(trimBtn.dataset.matchId, trimBtn.dataset.videoId, true);
        return;
      }

      const locateBtn = e.target.closest('.btn-fav-locate');
      if (locateBtn) {
        e.stopPropagation();
        if (locateBtn.dataset.favKind === 'snapshot') {
          const snap = findSnapshotRecord(locateBtn.dataset.favId);
          if (snap) {
            api('/api/open-file', { method: 'POST', body: JSON.stringify({ path: snap.src }) }).catch((err) => showToast(err.message));
          }
        } else {
          api('/api/open-file', { method: 'POST', body: JSON.stringify({ videoId: locateBtn.dataset.favId }) }).catch((err) => showToast(err.message));
        }
        return;
      }

      const delBtn = e.target.closest('.btn-fav-delete');
      if (delBtn) {
        e.stopPropagation();
        if (delBtn.dataset.favKind === 'snapshot') deleteSnapshots([delBtn.dataset.favId]);
        else deleteVideos([delBtn.dataset.favId]);
        return;
      }

      const openSnap = e.target.closest('[data-open-fav-snap]');
      if (openSnap) {
        openSnapshotLightbox(findSnapshotRecord(openSnap.dataset.openFavSnap));
        return;
      }

      const openTarget = e.target.closest('[data-open-fav-match]');
      if (openTarget) {
        openMatchTheater(openTarget.dataset.openFavMatch, openTarget.dataset.openFavVideo, false);
      }
    });

    // Inline favorite note editing (for BOTH videos & snapshots!)
    $('#favorites-content').addEventListener('keydown', (e) => {
      if (e.target.classList.contains('fav-note-input') && e.key === 'Enter') {
        e.preventDefault();
        e.target.blur();
      }
    });
    $('#favorites-content').addEventListener('focusout', (e) => {
      if (!e.target.classList.contains('fav-note-input')) return;
      const kind = e.target.dataset.noteKind || 'video';
      const id = e.target.dataset.noteId;
      const nextNote = e.target.value.trim();
      const curNote = kind === 'snapshot'
        ? ((findSnapshotRecord(id) && findSnapshotRecord(id).favoriteNote) || '')
        : ((findVideoRecord(id) && findVideoRecord(id).video.favoriteNote) || '');
      if (curNote !== nextNote) {
        saveFavoriteNote(kind, id, nextNote);
      }
    });

    // Favorites batch bar actions (supports mixed videos + snapshots!)
    $('#btn-fav-batch-unfav').addEventListener('click', () => {
      const items = [...state.selectedFavKeys].map((k) => {
        const idx = k.indexOf(':');
        return { kind: k.slice(0, idx), id: k.slice(idx + 1) };
      });
      batchFavoriteItems(items, false);
    });
    $('#btn-fav-batch-delete').addEventListener('click', async () => {
      const vidIds = [];
      const snapIds = [];
      for (const k of state.selectedFavKeys) {
        if (k.startsWith('snapshot:')) snapIds.push(k.slice('snapshot:'.length));
        else if (k.startsWith('video:')) vidIds.push(k.slice('video:'.length));
      }
      if (vidIds.length > 0) await deleteVideos(vidIds);
      if (snapIds.length > 0) await deleteSnapshots(snapIds);
    });
    $('#btn-fav-batch-clear').addEventListener('click', () => {
      state.selectedFavKeys.clear();
      renderFavorites();
    });

    // ==================== SNAPSHOTS TOOLBAR & CARD EVENTS ====================
    $('#snap-type-pill-group').addEventListener('click', (e) => {
      const pill = e.target.closest('.type-pill');
      if (!pill) return;
      state.snapFilters.type = pill.dataset.snapType;
      renderSnapshots();
    });

    $('#dd-snap-account-menu').addEventListener('click', (e) => {
      const item = e.target.closest('.dd-item');
      if (!item) return;
      state.snapFilters.account = item.dataset.val;
      closeAllDropdowns();
      renderSnapshots();
    });

    $('#snap-search-input').addEventListener('input', (e) => {
      state.snapFilters.query = e.target.value;
      renderSnapshots();
    });

    $('#snapshots-content').addEventListener('click', (e) => {
      const favBtn = e.target.closest('.btn-snap-fav');
      if (favBtn) {
        e.stopPropagation();
        toggleFavoriteSnapshot(favBtn.dataset.snapId);
        return;
      }

      const locBtn = e.target.closest('.btn-snap-locate');
      if (locBtn) {
        e.stopPropagation();
        const snap = findSnapshotRecord(locBtn.dataset.snapId);
        if (snap) {
          api('/api/open-file', { method: 'POST', body: JSON.stringify({ path: snap.src }) }).catch((err) => showToast(err.message));
        }
        return;
      }

      const delBtn = e.target.closest('.btn-snap-delete');
      if (delBtn) {
        e.stopPropagation();
        deleteSnapshots([delBtn.dataset.snapId]);
        return;
      }

      const openEl = e.target.closest('[data-open-snap]');
      if (openEl) {
        openSnapshotLightbox(findSnapshotRecord(openEl.dataset.openSnap));
      }
    });

    $('#btn-lightbox-fav').addEventListener('click', () => {
      if (state.lightboxSnapshot) toggleFavoriteSnapshot(state.lightboxSnapshot.id);
    });

    $('#btn-lightbox-open').addEventListener('click', () => {
      if (!state.lightboxSnapshot) return;
      api('/api/open-file', {
        method: 'POST',
        body: JSON.stringify({ path: state.lightboxSnapshot.src }),
      }).catch((err) => showToast(err.message));
    });

    $('#btn-lightbox-delete').addEventListener('click', () => {
      if (state.lightboxSnapshot) deleteSnapshots([state.lightboxSnapshot.id]);
    });

    // ==================== THEATER TOPBAR EVENTS ====================
    $('#btn-back-timeline').addEventListener('click', closeMatchTheater);

    $('#detail-clip-strip').addEventListener('click', (e) => {
      const pill = e.target.closest('.match-clip-pill');
      if (!pill || pill.dataset.videoId === state.activeVideoId) return;
      openMatchTheater(state.activeMatchId, pill.dataset.videoId, false);
    });

    $('#btn-prev-clip').addEventListener('click', () => switchMatchClip(-1));
    $('#btn-next-clip').addEventListener('click', () => switchMatchClip(1));

    $('#chk-autoplay-match').addEventListener('change', (e) => {
      state.autoplayMatch = e.target.checked;
      showHud(state.autoplayMatch ? '已开启本局自动连播' : '已关闭本局自动连播');
    });

    $('#btn-detail-fav').addEventListener('click', () => {
      if (state.activeVideoId) toggleFavoriteVideo(state.activeVideoId);
    });

    $('#btn-detail-open-local').addEventListener('click', () => {
      if (!state.activeVideoId) return;
      api('/api/open-file', {
        method: 'POST',
        body: JSON.stringify({ videoId: state.activeVideoId }),
      }).catch((err) => showToast(err.message));
    });

    $('#btn-detail-delete').addEventListener('click', () => {
      if (state.activeVideoId) deleteVideos([state.activeVideoId]);
    });

    // ==================== VIDEO PLAYER EVENTS ====================
    const player = $('#video-player');

    player.addEventListener('click', togglePlayPause);
    player.addEventListener('dblclick', () => $('#btn-fullscreen').click());
    player.addEventListener('play', syncPlayPauseIcon);
    player.addEventListener('pause', syncPlayPauseIcon);
    player.addEventListener('ratechange', () => syncSpeedUI(player.playbackRate));

    player.addEventListener('ended', () => {
      syncPlayPauseIcon();
      if (!state.isLooping && !state.editor.active && state.autoplayMatch) {
        const match = getActiveMatch();
        if (match && match.videos.length > 1) {
          const idx = match.videos.findIndex((v) => v.videoId === state.activeVideoId);
          if (idx >= 0 && idx < match.videos.length - 1) {
            const nextV = match.videos[idx + 1];
            openMatchTheater(match.matchId, nextV.videoId, false);
            showHud(`自动连播 · 第 ${idx + 2}/${match.videos.length} 段`);
          }
        }
      }
    });

    player.addEventListener('loadedmetadata', () => {
      fitVideoStage();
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
      showHud(state.isLooping ? '↻ 单段循环已开启' : '已关闭单段循环');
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

    // Editor Actions
    $('#btn-trim').addEventListener('click', () => {
      if (state.editor.active) exitEditorMode();
      else enterEditorMode();
    });
    $('#btn-seg-split').addEventListener('click', splitSegmentAtPlayhead);
    $('#btn-seg-delete').addEventListener('click', deleteSelectedSegment);
    $('#btn-seg-reset').addEventListener('click', resetEditorSegments);
    $('#btn-save-clip-top').addEventListener('click', saveEditedVideo);

    // Editor Track Interactions (Anti-Overlap Bottom-Only Cyan Playhead!)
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

        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        player.currentTime = ratio * dur;
        $('#time-current').textContent = formatDuration(ratio * dur, false);
        updateEditorPlayhead();

        state.editor.drag = { mode: 'move', segIdx, startX: e.clientX, origStart: seg.start, origEnd: seg.end, minBound, maxBound, rect };
        return;
      }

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

    // Normal Red-Dot Timeline Scrubbing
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

    // Global Mousemove & Mouseup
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

    window.addEventListener('resize', fitVideoStage);
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) requestAnimationFrame(fitVideoStage);
    });

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        const openModal = $$('.modal-backdrop:not(.hidden)');
        if (openModal.length > 0) {
          openModal.forEach((m) => m.classList.add('hidden'));
          return;
        }
        if (!$('#onboarding-overlay').classList.contains('hidden') && !$('#btn-onboarding-close').classList.contains('hidden')) {
          hideUnifiedSettings();
          return;
        }
        closeAllDropdowns();
        if (state.view === 'detail') {
          if (state.editor.active) exitEditorMode();
          else closeMatchTheater();
        }
        return;
      }

      if (state.view !== 'detail') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'PageDown' || (e.altKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        switchMatchClip(1);
      } else if (e.key === 'PageUp' || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        switchMatchClip(-1);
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
      } else if (e.key.toLowerCase() === 'b') {
        if (state.activeVideoId) toggleFavoriteVideo(state.activeVideoId);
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

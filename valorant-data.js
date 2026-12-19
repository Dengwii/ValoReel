/**
 * Valorant CN (无畏契约) static mappings for Agents, Maps, Game Modes,
 * Weapons, and Highlight Types — with official gtimg.cn icon URLs.
 */

const BASE_IMG = 'https://game.gtimg.cn/images/val/agamezlk';

const AGENTS = {
  Breach:     { cn: '铁臂',   img: `${BASE_IMG}/headicon/01.png` },
  Jett:       { cn: '捷风',   img: `${BASE_IMG}/headicon/02.png` },
  Raze:       { cn: '雷兹',   img: `${BASE_IMG}/headicon/03.png` },
  Omen:       { cn: '幽影',   img: `${BASE_IMG}/headicon/04.png` },
  Brimstone:  { cn: '炼狱',   img: `${BASE_IMG}/headicon/05.png` },
  Phoenix:    { cn: '不死鸟', img: `${BASE_IMG}/headicon/06.png` },
  Sage:       { cn: '贤者',   img: `${BASE_IMG}/headicon/07.png` },
  Sova:       { cn: '猎枭',   img: `${BASE_IMG}/headicon/08.png` },
  Viper:      { cn: '蝰蛇',   img: `${BASE_IMG}/headicon/09.png` },
  Cypher:     { cn: '零',     img: `${BASE_IMG}/headicon/10.png` },
  Reyna:      { cn: '芮娜',   img: `${BASE_IMG}/headicon/11.png` },
  Killjoy:    { cn: '奇乐',   img: `${BASE_IMG}/headicon/12.png` },
  Skye:       { cn: '斯凯',   img: `${BASE_IMG}/headicon/13.png` },
  Yoru:       { cn: '夜露',   img: `${BASE_IMG}/headicon/14.png` },
  Astra:      { cn: '星礈',   img: `${BASE_IMG}/headicon/15.png` },
  KAYO:       { cn: 'K/O',    img: `${BASE_IMG}/headicon/16.png` },
  Kayo:       { cn: 'K/O',    img: `${BASE_IMG}/headicon/16.png` },
  'KAY/O':    { cn: 'K/O',    img: `${BASE_IMG}/headicon/16.png` },
  Chamber:    { cn: '尚勃勒', img: `${BASE_IMG}/headicon/17.png` },
  Neon:       { cn: '霓虹',   img: `${BASE_IMG}/headicon/18.png` },
  Fade:       { cn: '黑梦',   img: `${BASE_IMG}/headicon/19.png` },
  Harbor:     { cn: '海神',   img: `${BASE_IMG}/headicon/20.png` },
  Gekko:      { cn: '盖可',   img: `${BASE_IMG}/headicon/21.png` },
  Deadlock:   { cn: '钢锁',   img: `${BASE_IMG}/headicon/22.png` },
  Iso:        { cn: '壹决',   img: `${BASE_IMG}/headicon/23.png` },
  Clove:      { cn: '暮蝶',   img: `${BASE_IMG}/headicon/24.png` },
  Vyse:       { cn: '维斯',   img: `${BASE_IMG}/headicon/25.png` },
  Tejo:       { cn: '钛狐',   img: `${BASE_IMG}/headicon/26.png` },
  Waylay:     { cn: '幻棱',   img: `${BASE_IMG}/headicon/27.png` },
  Veto:       { cn: '维托',   img: `${BASE_IMG}/headicon/28.png` },
  Miks:       { cn: '迷核',   img: `${BASE_IMG}/headicon/29.png` },
  Hush:       { cn: '遐思',   img: `${BASE_IMG}/headicon/30.png` },
};

// Also support lowercase lookup
const AGENTS_LOWER = {};
for (const [k, v] of Object.entries(AGENTS)) {
  AGENTS_LOWER[k.toLowerCase()] = { en: k, ...v };
}

const MAPS = {
  '/Game/Maps/Ascent/Ascent':      { cn: '亚海悬城', img: `${BASE_IMG}/map/ascent/cover.PNG` },
  '/Game/Maps/Bonsai/Bonsai':      { cn: '霓虹町',   img: `${BASE_IMG}/map/split/cover.PNG` },
  '/Game/Maps/Canyon/Canyon':      { cn: '裂变峡谷', img: `${BASE_IMG}/map/fracture/cover.PNG` },
  '/Game/Maps/Duality/Duality':    { cn: '源工重镇', img: `${BASE_IMG}/map/bind/cover.PNG` },
  '/Game/Maps/Foxtrot/Foxtrot':    { cn: '微风岛屿', img: `${BASE_IMG}/map/breeze/cover.PNG` },
  '/Game/Maps/Triad/Triad':        { cn: '隐世修所', img: `${BASE_IMG}/map/haven/cover.PNG` },
  '/Game/Maps/Port/Port':          { cn: '森寒冬港', img: `${BASE_IMG}/map/icebox/cover.PNG` },
  '/Game/Maps/Pitt/Pitt':          { cn: '深海明珠', img: `${BASE_IMG}/map/pearl/cover.PNG` },
  '/Game/Maps/Jam/Jam':            { cn: '莲华古城', img: `${BASE_IMG}/map/lotus/cover.PNG` },
  '/Game/Maps/Juliett/Juliett':    { cn: '日落之城', img: `${BASE_IMG}/map/sunset/cover.PNG` },
  '/Game/Maps/Infinity/Infinity':  { cn: '幽邃地窟', img: `${BASE_IMG}/map/abyss/cover.PNG` },
  '/Game/Maps/Rook/Rook':          { cn: '盐海矿镇', img: `${BASE_IMG}/map/corrode/cover.PNG` },
  '/Game/Maps/Plummet/Plummet':    { cn: '天枢云阙', img: `${BASE_IMG}/map/summit/cover.PNG` },
  '/Game/Maps/HURM/HURM_Alley/HURM_Alley':     { cn: '广场',     img: `${BASE_IMG}/map/piazza/cover.PNG` },
  '/Game/Maps/HURM/HURM_Yard/HURM_Yard':       { cn: '区段',     img: `${BASE_IMG}/map/district/cover.PNG` },
  '/Game/Maps/HURM/HURM_Bowl/HURM_Bowl':       { cn: '古堡',     img: `${BASE_IMG}/map/kasbah/cover.PNG` },
  '/Game/Maps/HURM/HURM_Helix/HURM_Helix':     { cn: '漂移',     img: `${BASE_IMG}/map/drift/cover.PNG` },
  '/Game/Maps/HURM/HURM_HighTide/HURM_HighTide': { cn: '故障',   img: `${BASE_IMG}/map/glitch/cover.PNG` },
};

const MODES = {
  competitive:      { cn: '竞技模式',   icon: `${BASE_IMG}/gamemode/competitive.png` },
  bombgamemode:     { cn: '普通模式',   icon: `${BASE_IMG}/gamemode/unrated.png` },
  unrated:          { cn: '普通模式',   icon: `${BASE_IMG}/gamemode/unrated.png` },
  swiftplay:        { cn: '极速模式',   icon: `${BASE_IMG}/gamemode/swiftplay.png` },
  spikerush:        { cn: '爆能快攻',   icon: `${BASE_IMG}/gamemode/spikerush.png` },
  quickbombgamemode:{ cn: '爆能快攻',   icon: `${BASE_IMG}/gamemode/spikerush.png` },
  deathmatch:       { cn: '乱斗模式',   icon: `${BASE_IMG}/gamemode/deathmatch.png` },
  hurm:             { cn: '团队乱斗',   icon: `${BASE_IMG}/gamemode/hurm.png` },
  escalation:       { cn: '武装升级',   icon: `${BASE_IMG}/gamemode/escalation.png` },
  gungame:          { cn: '武装升级',   icon: `${BASE_IMG}/gamemode/escalation.png` },
  customgame:       { cn: '自定义游戏', icon: `${BASE_IMG}/gamemode/unrated.png` },
  valaram:          { cn: '爆能大乱斗', icon: `${BASE_IMG}/gamemode/unrated.png` },
  premier:          { cn: '无畏契约联赛', icon: `${BASE_IMG}/gamemode/competitive.png` },
};

const WEAPONS = {
  AssaultRifle_AK: '狂徒',
  AssaultRifle_ACR: '幻影',
  AssaultRifle_Burst: '獠犬',
  DMR: '戍卫',
  Sniper_BoltAction: '冥驹',
  Sniper_LeverAction: '飞将',
  Sniper_DoubleSniper: '莽侠',
  SMG_MP5: '骇灵',
  SMG_Vector: '蜂刺',
  Shotgun_Pump: '雄鹿',
  Shotgun_Auto: '判官',
  LMG: '战神',
  HMG: '奥丁',
  BasePistol: '标配',
  CompactPistol: '鬼魅',
  LugerPistol: '鬼魅',
  AutomaticPistol: '狂怒',
  SawedOffShotgun: '短炮',
  RevolverPistol: '正义',
  Melee: '近战武器',
};

function resolveAgent(agentName, career) {
  const key = (agentName || '').trim().toLowerCase();
  const mapped = AGENTS_LOWER[key];
  const cn = (career && career.hero_name) || (mapped && mapped.cn) || agentName || '未知英雄';
  const img = (career && career.hero_image) || (mapped && mapped.img) || '';
  return { en: agentName || '', cn, img };
}

function resolveMap(mapObj, career) {
  const mapId = (mapObj && mapObj.map_id) || '';
  const mapped = MAPS[mapId];
  const cn = (career && career.map_name) || (mapObj && mapObj.map_name) || (mapped && mapped.cn) || (mapId ? mapId.split('/').pop() : '未知地图');
  const img = (career && career.map_image) || (mapObj && mapObj.map_image) || (mapped && mapped.img) || '';
  return { id: mapId, cn, img };
}

function resolveMode(modeRaw, statsModeName, career) {
  const raw = (modeRaw || '').trim().toLowerCase();
  let mapped = MODES[raw];
  if (!mapped && statsModeName) {
    const s = statsModeName.toLowerCase();
    if (s.includes('competitive')) mapped = MODES.competitive;
    else if (s.includes('swiftplay')) mapped = MODES.swiftplay;
    else if (s.includes('quickbomb') || s.includes('spikerush')) mapped = MODES.spikerush;
    else if (s.includes('deathmatch')) mapped = MODES.deathmatch;
    else if (s.includes('hurm')) mapped = MODES.hurm;
    else if (s.includes('bomb')) mapped = MODES.bombgamemode;
  }
  const cn = (career && career.game_mode) || (mapped && mapped.cn) || '普通模式';
  const icon = (career && career.game_mode_icon) || (mapped && mapped.icon) || MODES.bombgamemode.icon;
  return { id: raw || 'bombgamemode', cn, icon };
}

function resolveWeapon(weaponId) {
  if (!weaponId) return '';
  for (const [key, cn] of Object.entries(WEAPONS)) {
    if (weaponId.includes(key)) return cn;
  }
  const m = weaponId.match(/\.([A-Za-z0-9_]+)_C/);
  return m ? m[1] : '';
}

/**
 * Normalize a video's highlight category for exact 1:1 filtering
 * matching the official cascading dropdown:
 *   - 进阶剪辑
 *   - 精彩操作 -> 五杀时刻 / 精准预判 / 四杀时刻 / 三杀时刻 / 六杀时刻
 */
function classifyVideo(video) {
  const rawName = (video.video_name || '').trim();
  const baseName = rawName.replace(/\d+$/, '').trim();
  const rawType = (video.video_type || '').trim();
  const hl = video.highLightType;

  if (rawType === '进阶剪辑' || baseName === '进阶剪辑' || (video.video_src || '').includes('-template-')) {
    return {
      group: '进阶剪辑',
      subType: '进阶剪辑',
      badgeTitle: '进阶剪辑',
      killCount: null,
      isHighlight: false,
    };
  }

  if (rawType === '击杀集锦' || baseName === '击杀集锦' || hl === 2) {
    return {
      group: '击杀集锦',
      subType: '击杀集锦',
      badgeTitle: '击杀集锦',
      killCount: null,
      isHighlight: true,
    };
  }

  // Determine exact sub-type
  let subType = baseName || rawType || '精彩操作';
  if (baseName === '六杀时刻') subType = '六杀时刻';
  else if (baseName === '五杀时刻') subType = '五杀时刻';
  else if (baseName === '四杀时刻') subType = '四杀时刻';
  else if (baseName === '三杀时刻') subType = '三杀时刻';
  else if (baseName === '精准预判') subType = '精准预判';
  else if (rawType === '五杀时刻' || hl === 10) subType = '五杀时刻';
  else if (rawType === '四杀时刻' || hl === 6) subType = '四杀时刻';
  else if (rawType === '三杀时刻' || hl === 4) subType = '三杀时刻';

  let killCount = null;
  if (subType === '六杀时刻') killCount = 6;
  else if (subType === '五杀时刻') killCount = 5;
  else if (subType === '四杀时刻') killCount = 4;
  else if (subType === '三杀时刻') killCount = 3;
  else if (rawType === '五杀时刻' || hl === 10) killCount = 5;
  else if (rawType === '四杀时刻' || hl === 6) killCount = 4;
  else if (rawType === '三杀时刻' || hl === 4) killCount = 3;

  return {
    group: '精彩操作',
    subType,
    badgeTitle: subType,
    killCount,
    isHighlight: true,
  };
}

/**
 * Generate an authentic Valorant CN highlight slogan shown at top-right of 视频详情.
 */
function buildSlogan(heroCn, classification, killEvents, videoId) {
  const kills = killEvents ? killEvents.length : 0;
  const sub = classification.subType;
  const seed = (videoId || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0);

  if (sub === '六杀时刻') {
    return `超越极限！${heroCn}单回合六杀彻底统治全场`;
  }
  if (sub === '五杀时刻') {
    const pool = [
      `团灭对手！${heroCn}五杀ACE就是绝对统治力`,
      `一己之力清空战局！${heroCn}教科书级五杀时刻`,
      `枪法拉满！${heroCn}化身战神收割全场五杀`,
    ];
    return pool[seed % pool.length];
  }
  if (sub === '四杀时刻') {
    const pool = [
      `绝境看${heroCn}！残局1v4就是我的个人舞台`,
      `火力全开！${heroCn}四杀瞬间瓦解对手防线`,
      `枪枪到肉！${heroCn}丝滑连杀豪取四杀时刻`,
    ];
    return pool[seed % pool.length];
  }
  if (sub === '三杀时刻') {
    const pool = [
      `精准锁头！${heroCn}一波干脆利落的三杀收割`,
      `稳住节奏！${heroCn}三杀打开局面掌控全场`,
      `关键先生！${heroCn}关键回合三杀奠定胜局`,
    ];
    return pool[seed % pool.length];
  }
  if (sub === '精准预判') {
    const pool = [
      `意识拉满！${heroCn}神级预判让对手无处遁形`,
      `先发制人！${heroCn}精准预瞄打出高能连杀`,
    ];
    return pool[seed % pool.length];
  }
  // 进阶剪辑
  if (kills >= 5) {
    return `高能合集！${heroCn}全场${kills}杀精彩击杀高燃剪辑`;
  }
  if (kills > 0) {
    return `精彩瞬间！${heroCn}本局${kills}次高光击杀集锦`;
  }
  return `${heroCn}本局高光时刻剪辑回放`;
}

module.exports = {
  AGENTS,
  MAPS,
  MODES,
  WEAPONS,
  resolveAgent,
  resolveMap,
  resolveMode,
  resolveWeapon,
  classifyVideo,
  buildSlogan,
};

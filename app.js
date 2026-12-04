const SUPABASE_URL = 'https://cqdzfsucpivsgznfpjxl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_XkUBjE3M7HUiuDv7YwsbKA_mSu0ToEc';
const PAGE_SIZE = 1000; // PostgREST จำกัดแถวต่อ request
const NOTES_KEY = 'tokan_notes_v1';
const SESSION_KEY = 'tokan_session_v1';

const LEVEL_LABEL = { all: 'รวมภาค', phak: 'ภาค', khet: 'เขต', tambon: 'ตำบล', moo: 'หมู่' };

// เก็บใน localStorage เพื่อให้ login ค้างไว้จนกว่าจะออกจากระบบหรือเปลี่ยนเครื่อง
function loadSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; }
}
function saveSession(s) { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); }
function clearSession() { localStorage.removeItem(SESSION_KEY); }

// คืน null เมื่อ server ปฏิเสธ refresh token; ถ้าเน็ตมีปัญหาจะ throw (ห้ามล้าง session)
async function refreshSession(s) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: s.refresh_token }),
  });
  if (!res.ok) return null;
  const d = await res.json();
  return { ...s, access_token: d.access_token, refresh_token: d.refresh_token, expires_at: d.expires_at };
}

async function fetchMembers(token) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/tokan?select=*&order=mt_co`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${token}`,
        Range: `${from}-${from + PAGE_SIZE - 1}`,
      },
    });
    if (!res.ok) throw Object.assign(new Error(`tokan ${res.status}`), { status: res.status });
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

// ห้องที่ระลึก อ. ผู้มีพระคุณ: ตาราง sensei_room (RLS ให้เห็นเฉพาะคนที่เห็นในรายชื่ออยู่แล้ว)
async function fetchSenseiRoom(token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/sensei_room?select=mt_co,entered_on,round_note&limit=5000`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`sensei_room ${res.status}`);
  return res.json();
}

const THEME_KEY = 'tokan_theme';

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function renderThemeButtons() {
  const label = currentTheme() === 'dark' ? '☀ โหมดสว่าง' : '🌙 โหมดมืด';
  document.querySelectorAll('[data-theme-toggle]').forEach(b => { b.textContent = label; });
  document.querySelector('meta[name="theme-color"]').content = currentTheme() === 'dark' ? '#0f1218' : '#f4f5f7';
}

function initTheme() {
  renderThemeButtons();
  document.querySelectorAll('[data-theme-toggle]').forEach(b => b.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
    renderThemeButtons();
  }));
}

let allRecords = [];
let scope = null;   // { phak: 'all'|string[], khet: 'all'|string[] }
let profile = null; // { name, po, level, phak, khet, tambon, moo }
let canForms = false; // ออกเอกสารได้ไหม (ช่วงทดสอบ: เฉพาะบัญชีใน form_testers; RLS บังคับซ้ำฝั่ง server)
let notes = {};     // { [mt_co]: { name, text, updatedAt } }
let senseiRoom = null; // Map mt_co -> { entered_on, round_note }; null = โหลดไม่ได้ (ซ่อนตัวกรองและเครื่องหมาย)

function senseiText(rec) {
  const r = senseiRoom?.get(rec.mt_co);
  if (!senseiRoom) return '';
  if (!r) return 'ยังไม่เข้า';
  const d = r.entered_on
    ? new Date(`${r.entered_on}T00:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })
    : '';
  return d ? `เข้าแล้ว (${d})` : 'เข้าแล้ว';
}

init();

function showLogin(msg = '') {
  document.getElementById('app').hidden = true;
  document.getElementById('loginView').hidden = false;
  BKKLoader.hide();
  const err = document.getElementById('loginError');
  err.textContent = msg;
  err.hidden = !msg;
}

// ต้องเป็น function declaration: init() ถูกเรียกก่อนถึงบรรทัดนี้
function isInstalledApp() { return matchMedia('(display-mode: standalone)').matches || !!navigator.standalone; }

function initTopMenu() {
  const btn = document.getElementById('menuBtn');
  const menu = document.getElementById('topMenu');
  const set = open => { menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
  btn.addEventListener('click', () => set(menu.hidden));
  menu.addEventListener('click', () => set(false));
  document.addEventListener('pointerdown', e => { if (!menu.contains(e.target) && !btn.contains(e.target)) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
}

// ปุ่มวิธีลงแอป: ซ่อนเมื่อเปิดจากแอปที่ลงแล้ว
function initInstallGuide() {
  document.querySelectorAll('[data-install]').forEach(b => {
    b.hidden = isInstalledApp();
    b.addEventListener('click', () => document.getElementById('installModal').showModal());
  });
}

// แอปที่ติดตั้งบน iOS ไม่ใช้ session ร่วมกับ Safari และลิงก์เข้าระบบเปิดใน Safari เสมอ จึงต้องให้วางลิงก์ในแอปได้
function initLinkLogin() {
  if (!isInstalledApp()) return;
  const box = document.getElementById('linkLogin');
  const input = document.getElementById('loginLink');
  const btn = document.getElementById('linkLoginBtn');
  const submit = async () => {
    const m = /#i=([A-Za-z0-9_-]{20,64})/.exec(input.value);
    if (!m) { showLogin('ลิงก์ไม่ถูกต้อง คัดลอกมาทั้งลิงก์แล้ววางใหม่'); return; }
    btn.disabled = true;
    input.value = '';
    await redeemInvite(m[1]);
    btn.disabled = false;
  };
  btn.addEventListener('click', submit);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  box.hidden = false;
}

async function init() {
  initTheme();
  initLinkLogin();
  initInstallGuide();
  initTopMenu();
  navigator.serviceWorker?.register('sw.js').catch(() => {});
  document.getElementById('loginForm').addEventListener('submit', onLogin);
  // สมาชิกใช้ Password ตัวเลข (แป้นตัวเลข) ส่วน staff ใช้ Password ที่มีตัวอักษร
  document.getElementById('loginName').addEventListener('input', e => {
    document.getElementById('loginCode').inputMode = /^staff/i.test(e.target.value.trim()) ? 'text' : 'numeric';
  });
  document.getElementById('logoutBtn').addEventListener('click', () => {
    clearSession();
    location.reload();
  });

  const invite = takeInviteToken();
  if (invite && await redeemInvite(invite)) return;

  let s = loadSession();
  if (s && s.expires_at * 1000 < Date.now() + 60000) {
    try {
      s = await refreshSession(s);
    } catch {
      showLogin('เชื่อมต่อไม่ได้ ลองรีเฟรชหน้าอีกครั้ง');
      return;
    }
  }
  if (!s) {
    clearSession();
    showLogin();
    return;
  }
  if (isSessionExpired(s)) {
    clearSession();
    showLogin('หมดเวลาประจำวัน กรุณาเข้าสู่ระบบใหม่');
    return;
  }
  saveSession(s);
  await start(s);
}

// ---------- ลิงก์เข้าระบบ (invite link) ----------
// หัวหน้าสร้างลิงก์ให้คนในพื้นที่ตัวเอง (ปุ่มในรายละเอียดของแต่ละคน) ลิงก์เก็บ token ไว้หลัง # จึงไม่ถูกส่งไปกับ request ใดๆ
// และใช้ได้ครั้งเดียว เปิดแล้วเข้าระบบทันที ผูกกับเครื่องนี้ (session เดิมใน localStorage)
function takeInviteToken() {
  const m = /^#i=([A-Za-z0-9_-]{20,64})$/.exec(location.hash);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);  // ไม่ทิ้ง token ไว้ใน URL/ประวัติเบราว์เซอร์
  return m[1];
}

// true = จัดการเสร็จแล้ว (เข้าสำเร็จ หรือแสดงหน้า login พร้อมข้อความ), false = ผู้ใช้เลือกไม่สลับบัญชี ให้ไปต่อตามปกติ
async function redeemInvite(token) {
  const cur = loadSession();
  const hasLive = !!cur && !isSessionExpired(cur);
  if (hasLive && !confirm('ลิงก์นี้จะเข้าระบบเป็นบัญชีของอีกคน และออกจากบัญชีปัจจุบันบนเครื่องนี้\nต้องการดำเนินการต่อหรือไม่?')) return false;
  BKKLoader.show('กำลังเปิดลิงก์เข้าระบบ…');
  let msg = 'เปิดลิงก์ไม่สำเร็จ ลองใหม่อีกครั้ง';
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/login`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite: token }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.session) {
      const s = { ...d.session, profile: d.profile };
      saveSession(s);
      await start(s);
      return true;
    }
    if (d.error && d.error !== 'server') msg = d.error;
  } catch { msg = 'เชื่อมต่อไม่ได้ ลองเปิดลิงก์อีกครั้ง'; }
  showLogin(msg);
  return true;
}

// staff ต้องเข้าสู่ระบบใหม่ทุกวัน: server ส่ง session_until (สิ้นวันเวลาไทย) มาให้
// RLS บังคับที่ฐานข้อมูลอยู่แล้ว ส่วนนี้แค่ล้างหน้าจอและพากลับไปหน้า login
function isSessionExpired(s) {
  const until = s?.profile?.session_until;
  return !!until && Date.now() >= Date.parse(until);
}

function watchSessionExpiry(s) {
  const until = s?.profile?.session_until;
  if (!until) return;
  const expire = () => {
    if (!isSessionExpired(loadSession() ?? s)) return;
    clearSession();
    location.reload();
  };
  // ตั้งเวลาไว้ตอนสิ้นวัน และเช็คซ้ำเมื่อกลับมาเปิดแท็บ (iPad หลับ/สลับแอปแล้ว timer อาจหยุด)
  setTimeout(expire, Math.max(0, Math.min(Date.parse(until) - Date.now(), 2 ** 31 - 1)));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) expire(); });
}

async function onLogin(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  BKKLoader.show('กำลังเข้าสู่ระบบ…');
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/login`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('loginName').value,
        code: document.getElementById('loginCode').value,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.session) {
      showLogin(d.error && d.error !== 'server' ? d.error : 'เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง');
      return;
    }
    const s = { ...d.session, profile: d.profile };
    saveSession(s);
    document.getElementById('loginCode').value = '';
    await start(s);
  } catch {
    showLogin('เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง');
  } finally {
    btn.disabled = false;
  }
}

async function start(s, retried = false) {
  BKKLoader.show('กำลังโหลดข้อมูลสมาชิก…');
  let records;
  try {
    records = await fetchMembers(s.access_token);
  } catch (e) {
    if (e.status === 401 && !retried) {
      const next = await refreshSession(s).catch(() => null);
      if (next) {
        saveSession(next);
        return start(next, true);
      }
    }
    if (e.status === 401) clearSession();
    showLogin(e.status === 401 ? 'หมดเวลาเข้าสู่ระบบ กรุณาเข้าใหม่' : 'โหลดข้อมูลไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วรีเฟรช');
    return;
  }
  if (!records.length) {
    clearSession();
    showLogin('ไม่มีสิทธิ์ดูข้อมูล');
    return;
  }

  // สิทธิ์จริงถูกกรองโดย RLS ฝั่ง server แล้ว ส่วนนี้ใช้กำหนดการแสดงผลเท่านั้น
  profile = s.profile;
  const lvl = profile.level;
  scope = {
    phak: lvl === 'all' ? 'all' : [profile.phak],
    khet: lvl === 'all' || lvl === 'phak' ? 'all' : [profile.khet],
  };
  allRecords = records;
  senseiRoom = await fetchSenseiRoom(s.access_token).then(rows => new Map(rows.map(r => [r.mt_co, r]))).catch(() => null);
  document.getElementById('filterSensei').hidden = !senseiRoom;
  await loadAreaOrder();
  canForms = await restCall('rpc/can_issue_forms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    .then(async r => r.ok && await r.json() === true).catch(() => false);
  notes = loadNotes();
  watchSessionExpiry(s);

  document.getElementById('loginView').hidden = true;
  document.getElementById('app').hidden = false;
  BKKLoader.hide();
  renderScopeBadge();
  initSignatureButton();
  populateFilterOptions();
  if (!bindEvents.done) { bindEvents(); bindEvents.done = true; }
  applyFilters();
  renderNotesList();
  openDeepLink();
}

// ?m=<รหัสสมาชิก> เปิดรายละเอียดของสมาชิกคนนั้นทันที (ใช้จากแอป BKK11-YMDGoogleMaps)
function openDeepLink() {
  const m = new URLSearchParams(location.search).get('m');
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.hash);
  const rec = allRecords.find(r => String(r.mt_co) === m);
  if (rec) openDetail(rec);
}

function renderScopeBadge() {
  const badge = document.getElementById('scopeBadge');
  const where = profile.level === 'all' ? LEVEL_LABEL.all : `${LEVEL_LABEL[profile.level]}${profile[profile.level]}`;
  badge.textContent = `${profile.name} · ${where}`;
}

function personId(rec) { return String(rec.mt_co); }

function fullName(rec) {
  return [rec.given_name, rec.family_name].filter(Boolean).join(' ');
}

function uniqueSorted(values) {
  return Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b, 'th'));
}

function populateFilterOptions() {
  document.getElementById('sortOrder').value = 'area';
  fillSelect('filterKhet', uniqueSorted(allRecords.map(r => r.khet_name)), 'เขต: ทั้งหมด');
  fillSelect('filterFa', uniqueSorted(allRecords.map(r => r.division_name)), 'ฝ่าย: ทั้งหมด');
  fillSelect('filterPo', uniqueSorted(allRecords.map(r => r.position_name)), 'ตำแหน่ง: ทั้งหมด');

  // Single-เขต scope: no need to let the user pick a different เขต.
  if (scope.khet !== 'all' && scope.khet.length === 1) {
    const sel = document.getElementById('filterKhet');
    sel.value = scope.khet[0];
    sel.disabled = true;
  }

  updateDependentFilters();
}

// เขต จำกัดตัวเลือกของตำบล และตำบล จำกัดตัวเลือกของหมู่ต่ออีกชั้น
function updateDependentFilters() {
  const khet = document.getElementById('filterKhet').value;
  const khetScoped = khet ? allRecords.filter(r => r.khet_name === khet) : allRecords;

  const tambonSel = document.getElementById('filterTambon');
  const prevTambon = tambonSel.value;
  const tambonOptions = uniqueSorted(khetScoped.map(r => r.tambon_name));
  fillSelect('filterTambon', tambonOptions, 'ตำบล: ทั้งหมด');
  if (tambonOptions.includes(prevTambon)) tambonSel.value = prevTambon;

  const tambon = tambonSel.value;
  const tambonScoped = tambon ? khetScoped.filter(r => r.tambon_name === tambon) : khetScoped;

  const mooSel = document.getElementById('filterMoo');
  const prevMoo = mooSel.value;
  const mooOptions = uniqueSorted(tambonScoped.map(r => r.moo_name));
  fillSelect('filterMoo', mooOptions, 'หมู่: ทั้งหมด');
  if (mooOptions.includes(prevMoo)) mooSel.value = prevMoo;
}

function fillSelect(id, values, placeholder) {
  const sel = document.getElementById(id);
  sel.innerHTML = '';
  const opt0 = document.createElement('option');
  opt0.value = '';
  opt0.textContent = placeholder;
  sel.appendChild(opt0);
  for (const v of values) {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = v;
    sel.appendChild(opt);
  }
}

function bindEvents() {
  document.getElementById('searchBox').addEventListener('input', applyFilters);
  ['filterKhet', 'filterTambon'].forEach(id => document.getElementById(id).addEventListener('input', () => {
    updateDependentFilters();
    applyFilters();
  }));
  ['filterMoo', 'filterFa', 'filterPo', 'filterSensei']
    .forEach(id => document.getElementById(id).addEventListener('input', applyFilters));
  document.getElementById('filterNoPhoto').addEventListener('change', applyFilters);
  document.getElementById('filterHasNote').addEventListener('change', applyFilters);
  document.getElementById('sortOrder').addEventListener('change', applyFilters);
  document.getElementById('resetFilters').addEventListener('click', () => {
    document.getElementById('searchBox').value = '';
    ['filterTambon', 'filterMoo', 'filterFa', 'filterPo', 'filterSensei'].forEach(id => document.getElementById(id).value = '');
    if (!document.getElementById('filterKhet').disabled) document.getElementById('filterKhet').value = '';
    document.getElementById('filterNoPhoto').checked = false;
    document.getElementById('filterHasNote').checked = false;
    document.getElementById('sortOrder').value = 'area';
    updateDependentFilters();
    applyFilters();
  });
  document.getElementById('exportBtn').addEventListener('click', exportXlsx);
  document.getElementById('modalClose').addEventListener('click', closeDetail);
  bindDetailEvents();

  document.getElementById('filterToggle').addEventListener('click', () => {
    setFilterPanelOpen(!document.getElementById('filterPanel').classList.contains('open'));
  });
  document.getElementById('closeFilterPanel').addEventListener('click', () => setFilterPanelOpen(false));
}

function setFilterPanelOpen(open) {
  document.getElementById('filterPanel').classList.toggle('open', open);
  document.getElementById('filterToggle').classList.toggle('open', open);
  document.getElementById('filterToggle').setAttribute('aria-expanded', String(open));
  document.getElementById('filterToggleLabel').textContent = open ? 'ซ่อนตัวกรอง' : 'แสดงตัวกรอง';
}

function applyFilters() {
  const q = document.getElementById('searchBox').value.trim().toLowerCase();
  const khet = document.getElementById('filterKhet').value;
  const tambon = document.getElementById('filterTambon').value;
  const moo = document.getElementById('filterMoo').value;
  const fa = document.getElementById('filterFa').value;
  const po = document.getElementById('filterPo').value;
  const sensei = senseiRoom ? document.getElementById('filterSensei').value : '';
  const noPhotoOnly = document.getElementById('filterNoPhoto').checked;
  const hasNoteOnly = document.getElementById('filterHasNote').checked;

  const result = allRecords.filter(r => {
    if (khet && r.khet_name !== khet) return false;
    if (tambon && r.tambon_name !== tambon) return false;
    if (moo && r.moo_name !== moo) return false;
    if (fa && r.division_name !== fa) return false;
    if (po && r.position_name !== po) return false;
    if (sensei && (sensei === 'yes') !== senseiRoom.has(r.mt_co)) return false;
    if (noPhotoOnly && r.photo_flag !== 'ขาดรูปถ่าย') return false;
    if (hasNoteOnly && !notes[personId(r)]?.text) return false;
    if (q && !fullName(r).toLowerCase().includes(q)) return false;
    return true;
  });

  shownRecords = result;
  document.getElementById('exportBtn').disabled = !result.length;
  renderCards(result);
  document.getElementById('resultCount').textContent = `พบ ${result.length} จาก ${allRecords.length} คน`;

  const activeCount = [khet, tambon, moo, fa, po, sensei].filter(Boolean).length + (noPhotoOnly ? 1 : 0) + (hasNoteOnly ? 1 : 0);
  const countEl = document.getElementById('filterCount');
  countEl.textContent = activeCount;
  countEl.hidden = activeCount === 0;
}

// ดาวน์โหลดรายชื่อที่แสดงอยู่ (ตามตัวกรอง) เป็น .xlsx แยกแท็บตามเขต
// ลำดับแถวเหมือนไฟล์ทะเบียนต้นฉบับ: พื้นที่ > ครอบครัว > รหัสสมาชิก (ไม่ขึ้นกับการเรียงบนหน้าจอ)
let shownRecords = [];

function exportXlsx() {
  const cols = [
    ['ลำดับ', 7, (r, i) => i + 1],
    ['รหัสสมาชิก', 12, r => r.mt_co],
    ['ชื่อ', 16, r => r.given_name],
    ['นามสกุล', 20, r => r.family_name],
    ['ภาค', 16, r => r.phak_name],
    ['เขต', 16, r => r.khet_name],
    ['ตำบล', 16, r => r.tambon_name],
    ['หมู่', 16, r => r.moo_name],
    ['ฝ่าย', 13, r => r.division_name],
    ['ตำแหน่ง', 16, r => r.position_name],
    ['สถานะโงะฮนซน', 18, r => r.member_status],
    ...(senseiRoom ? [['ห้องที่ระลึก อ. ผู้มีพระคุณ', 28, senseiText]] : []),
    ['รูปถ่าย', 12, r => (r.photo_flag ? 'ขาดรูปถ่าย' : 'มีรูปถ่าย')],
    ['รหัสหัวหน้าครอบครัว', 18, r => r.family_head_code],
  ];
  const familyKey = r => r.family_head_code ?? r.mt_co;
  const compareRegistry = (a, b) => compareArea(a, b) || familyKey(a) - familyKey(b) || a.mt_co - b.mt_co;
  const byKhet = new Map(); // เรียงแท็บตามลำดับพื้นที่
  for (const r of [...shownRecords].sort(compareRegistry)) {
    const key = `${r.phak_name || ''}\u0001${r.khet_name || ''}`;
    if (!byKhet.has(key)) byKhet.set(key, []);
    byKhet.get(key).push(r);
  }
  const sheets = [...byKhet.values()].map(group => ({
    name: group[0].khet_name || 'ไม่ระบุเขต',
    rows: [cols.map(c => c[0]), ...group.map((r, i) => cols.map(c => c[2](r, i)))],
  }));
  const url = URL.createObjectURL(buildXlsx(sheets, cols.map(c => c[1])));
  const a = document.createElement('a');
  a.href = url;
  a.download = `Tokan-BKK11-${new Date().toLocaleDateString('sv-SE')}.xlsx`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// สระนำ (เ แ โ ใ ไ) เขียนไว้หน้าพยัญชนะ แต่จัดลำดับตามพยัญชนะ จึงต้องขยับตัวอักษร
// ที่ใช้แสดงดัชนี A-Z ให้เป็นพยัญชนะจริงเพื่อให้กลุ่มตรงกับลำดับ localeCompare('th')
const LEADING_VOWELS = new Set(['เ', 'แ', 'โ', 'ใ', 'ไ']);

function firstLetter(rec) {
  const n = fullName(rec).trim();
  if (!n) return '#';
  if (LEADING_VOWELS.has(n[0]) && n[1]) return n[1];
  return n[0];
}

// เมื่อสิทธิ์ถูกจำกัดไว้ที่เขตเดียว (มาจาก url param khet) ไม่ต้องย้ำชื่อเขตซ้ำในแต่ละแถว
function khetIsLocked() {
  return scope.khet !== 'all' && scope.khet.length === 1;
}

// ลำดับพื้นที่มาจากตาราง areas (หน้าจัดการพื้นที่ จัดลำดับได้) ถ้าโหลดไม่ได้ใช้ลำดับสำรองด้านล่าง
// (ไม่มีชื่อภาคฝังในโค้ด; ถ้าโหลดตารางไม่ได้ เรียงตามตัวอักษรไทย)
let areaOrd = null; // Map: 'รวมภาค\u0001ภาค\u0001เขต…' -> sort_order

async function loadAreaOrder() {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/areas?select=id,parent_id,name,sort_order&limit=5000`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    });
    if (!res.ok) return;
    const rows = await res.json();
    const byId = new Map(rows.map(r => [r.id, r]));
    const key = r => (r.parent_id == null ? [r.name] : [...key(byId.get(r.parent_id)), r.name]);
    areaOrd = new Map(rows.map(r => [key(r).join('\u0001'), r.sort_order]));
  } catch { /* ใช้ลำดับสำรอง */ }
}

// เทียบทีละระดับ: ถ้าทั้งสองฝั่งอยู่ในตาราง areas ใช้ sort_order ไม่เช่นนั้นใช้ลำดับสำรอง
function compareArea(a, b) {
  const lv = ['rwp_name', 'phak_name', 'khet_name', 'tambon_name', 'moo_name'];
  for (let i = 1; i <= lv.length; i++) {
    const na = a[lv[i - 1]] || '', nb = b[lv[i - 1]] || '';
    if (na === nb) continue;
    const ra = areaOrd?.get(lv.slice(0, i).map(k => a[k] || '').join('\u0001'));
    const rb = areaOrd?.get(lv.slice(0, i).map(k => b[k] || '').join('\u0001'));
    if (ra != null && rb != null && ra !== rb) return ra - rb;
    return na.localeCompare(nb, 'th');
  }
  return 0;
}

function sortRecords(records, mode) {
  if (mode === 'area') {
    return [...records].sort((a, b) => compareArea(a, b) || fullName(a).localeCompare(fullName(b), 'th'));
  }
  return [...records].sort((a, b) => fullName(a).localeCompare(fullName(b), 'th'));
}

function renderCards(records) {
  const grid = document.getElementById('cardGrid');
  grid.innerHTML = '';

  if (records.length === 0) {
    grid.innerHTML = '<div class="empty-state">ไม่พบข้อมูลตามเงื่อนไขที่เลือก</div>';
    renderAzIndex([]);
    return;
  }

  const mode = document.getElementById('sortOrder').value;
  const sorted = sortRecords(records, mode);

  const frag = document.createDocumentFragment();
  const indexItems = [];
  let lastKey = null;
  let groupIdx = 0;
  for (const rec of sorted) {
    const key = mode === 'area' ? areaGroupKey(rec) : firstLetter(rec);
    if (key !== lastKey) {
      const id = `group-${groupIdx++}`;
      const label = document.createElement('div');
      label.className = 'letter-label';
      label.id = id;
      label.textContent = mode === 'area' ? areaGroupLabel(rec) : key;
      frag.appendChild(label);
      lastKey = key;
      // ดัชนีด้านขวาไว้กระโดดเฉพาะโหมดตัวอักษร เพราะโหมดพื้นที่มีหัวข้อคั่นแบบเต็มเส้นทางให้ไล่ดูอยู่แล้ว
      if (mode !== 'area') indexItems.push({ label: key, id });
    }
    frag.appendChild(buildCard(rec));
  }
  grid.appendChild(frag);
  renderAzIndex(indexItems);
}

// ป้ายหัวข้อคั่นในโหมดเรียงตามพื้นที่: ภาค[เขต]ตำบล[ค่า]หมู่[ค่า] เต็มเส้นทาง
// (ไม่ใส่เขตซ้ำถ้าสิทธิ์ถูกล็อกไว้ที่เขตเดียวอยู่แล้ว เหมือนที่ทำกับบรรทัดข้อมูลแต่ละแถว)
function areaGroupKey(rec) {
  return [rec.phak_name, khetIsLocked() ? '' : rec.khet_name, rec.tambon_name, rec.moo_name].join('|');
}

function areaGroupLabel(rec) {
  const parts = [`ภาค${rec.phak_name || '-'}`];
  if (!khetIsLocked()) parts.push(`เขต${rec.khet_name || '-'}`);
  parts.push(`ตำบล${rec.tambon_name || '-'}`);
  parts.push(`หมู่${rec.moo_name || '-'}`);
  return parts.join(' ');
}

function renderAzIndex(items) {
  const nav = document.getElementById('azIndex');
  if (!items.length) {
    nav.innerHTML = '';
    return;
  }
  nav.innerHTML = items.map(it =>
    `<button type="button" class="az-item" data-target="${it.id}">${escapeHtml(it.label)}</button>`
  ).join('');
  nav.querySelectorAll('.az-item').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.target)?.scrollIntoView({ block: 'start' });
    });
  });
}

// ย่อสถานะโงะฮนซนให้สั้น เพื่อรวมไว้ในบรรทัดเดียวกับ pill ฝ่าย จะได้ไม่เพิ่มความสูงของแถว
const GO_SHORT = {
  'เป็นผู้รับโงะฮนซน': 'รับโงะฮนซน',
  'ผู้รับโงะฮนซน': 'รับโงะฮนซน',
  'เป็นผู้ติดตาม': 'ผู้ติดตาม',
};

function buildCard(rec) {
  const el = document.createElement('article');
  el.className = 'friend-row';
  el.dataset.id = personId(rec);
  if (currentRec && personId(currentRec) === personId(rec) && isDrawerMode()) el.classList.add('selected');
  el.addEventListener('click', () => openDetail(rec));

  const note = notes[personId(rec)];

  const locationParts = [];
  if (!khetIsLocked()) locationParts.push(`เขต ${rec.khet_name || '-'}`);
  locationParts.push(`ตำบล ${rec.tambon_name || '-'}`);
  locationParts.push(`หมู่ ${rec.moo_name || '-'}`);

  const goShort = GO_SHORT[rec.member_status] || rec.member_status || '';
  const faText = [rec.division_name, goShort].filter(Boolean).join(' · ');

  el.innerHTML = `
    <div class="friend-info">
      <div class="friend-name">${escapeHtml(fullName(rec))}</div>
      <div class="friend-location">${escapeHtml(locationParts.join(' · '))}</div>
      ${senseiRoom?.has(rec.mt_co) || note?.text ? `<div class="badges">${senseiRoom?.has(rec.mt_co) ? '<span class="badge badge-sensei">เข้าห้องที่ระลึกแล้ว</span>' : ''}${note?.text ? '<span class="badge badge-note">มีบันทึก</span>' : ''}</div>` : ''}
      ${note?.text ? `<div class="card-note-preview">${escapeHtml(truncate(note.text, 80))}</div>` : ''}
    </div>
    <div class="friend-side">
      ${rec.position_name ? `<span class="pill pill-role">${escapeHtml(rec.position_name)}</span>` : ''}
      ${faText ? `<span class="pill pill-fa">${escapeHtml(faText)}</span>` : ''}
    </div>
  `;
  return el;
}

function truncate(s, n) { return s.length > n ? s.slice(0, n) + '…' : s; }

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// แนวนอนบนจอกว้าง (iPad landscape, เดสก์ท็อป): รายละเอียดเป็นแผงด้านขวา ไม่ใช่ modal ทับรายชื่อ
// ต้องตรงกับ media query ใน style.css
const drawerMq = matchMedia('(min-width: 1024px) and (orientation: landscape)');
const isDrawerMode = () => drawerMq.matches;
let currentRec = null;

function markSelectedRow() {
  document.querySelectorAll('.friend-row.selected').forEach(el => el.classList.remove('selected'));
  if (!currentRec || !isDrawerMode()) return;
  document.querySelector(`.friend-row[data-id="${currentRec.mt_co}"]`)?.classList.add('selected');
}

function closeDetail() {
  document.getElementById('detailModal').close();
}

function bindDetailEvents() {
  const modal = document.getElementById('detailModal');
  // 'close' ถูกยิงแบบ async: ถ้าเพิ่งเปิดรายละเอียดใหม่ทันที (เช่น หมุนจอ) อย่าล้างสถานะ
  modal.addEventListener('close', () => {
    if (modal.open) return;
    currentRec = null;
    document.getElementById('app').classList.remove('has-drawer');
    markSelectedRow();
  });
  // dialog แบบไม่ modal ไม่ปิดด้วย Esc เอง
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modal.open && isDrawerMode()) closeDetail();
  });
  // หมุน iPad ระหว่าง modal <-> แผงด้านข้าง: เปิดใหม่ให้เป็นโหมดที่ตรงกับหน้าจอ
  drawerMq.addEventListener('change', () => {
    if (!modal.open || !currentRec) return;
    const rec = currentRec;
    modal.close();
    openDetail(rec);
  });
}

// ---------- แชร์ลิงก์เข้าระบบ ----------
// ตำแหน่ง -> ระดับสิทธิ์ (ต้องตรงกับ levelOf ใน Edge Function `login` ฝั่ง server เป็นตัวตัดสินจริง ตรงนี้ใช้แค่บอกผู้ใช้ล่วงหน้า)
const LEVEL_RANK = { moo: 1, tambon: 2, khet: 3, phak: 4, all: 5 };
function levelOfPo(po) {
  if (!po) return null;
  if (po.includes('รวมภาค')) return 'all';
  if (po.includes('ภาค')) return 'phak';
  if (po.includes('เขต') || po.includes('ฝ่าย')) return 'khet';
  if (po.includes('ตำบล')) return 'tambon';
  if (po.includes('หมู่')) return 'moo';
  return null;
}
function jwtClaims(tok) {
  try {
    const b = String(tok).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b + '='.repeat((4 - (b.length % 4)) % 4)), c => c.charCodeAt(0))));
  } catch { return {}; }
}
const myMtCo = () => Number(jwtClaims(loadSession()?.access_token).app_metadata?.mt_co) || null;

function inviteSectionHtml(rec) {
  if (!profile || profile.staff || myMtCo() === rec.mt_co) return '';
  const lv = levelOfPo(rec.position_name);
  let reason = '';
  if (!lv) reason = 'คนนี้ไม่มีตำแหน่ง จึงเข้าระบบไม่ได้';
  else if (LEVEL_RANK[lv] > LEVEL_RANK[profile.level]) reason = 'ตำแหน่งของคนนี้สูงกว่าคุณ จึงออกลิงก์ให้ไม่ได้';
  return `
    <div class="invite-section">
      <div class="invite-title">ลิงก์เข้าระบบ</div>
      <p class="invite-hint">${reason ? escapeHtml(reason) : 'ลิงก์ส่วนตัวของคนนี้ ใช้ได้ตลอดไม่หมดอายุ กดแล้วเข้าระบบได้ทันที ส่งทาง LINE หรือให้สแกน QR ก็ได้'}</p>
      <button type="button" class="invite-btn" id="inviteBtn" ${reason ? 'disabled' : ''}>🔗 ลิงก์เข้าระบบ / QR Code</button>
      <div class="invite-result" id="inviteResult" hidden></div>
    </div>`;
}

// เรียก Edge Function login ด้วย token ของผู้ใช้ (สร้างลิงก์ / ยกเลิกลิงก์)
async function callLogin(body, failText, retried = false) {
  const s = loadSession();
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/login`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch { throw new Error('เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง'); }
  if (res.status === 401 && !retried) {
    const next = await refreshSession(s).catch(() => null);
    if (next) { saveSession(next); return callLogin(body, failText, true); }
  }
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error && d.error !== 'server' ? d.error : failText);
  return d;
}
const requestInvite = (mtCo, renew = false) => callLogin({ action: 'invite', mt_co: mtCo, renew }, 'สร้างลิงก์ไม่สำเร็จ ลองใหม่อีกครั้ง');
const revokeInvite = mtCo => callLogin({ action: 'revoke_link', mt_co: mtCo }, 'ยกเลิกลิงก์ไม่สำเร็จ ลองใหม่อีกครั้ง');

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  const ta = Object.assign(document.createElement('textarea'), { value: text });
  ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
  return ok;
}

// QR Code เป็น SVG (วาดเองจากตารางของ qrcode.js ด้วย DOM ไม่ใช้ style แทรกในหน้า เพราะ CSP) พื้นขาวตัวดำเสมอไม่ว่าธีมไหน
function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), quiet = 4, size = n + quiet * 2, NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR Code ลิงก์เข้าระบบ');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', size); bg.setAttribute('height', size); bg.setAttribute('fill', '#fff');
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d); path.setAttribute('fill', '#000');
  svg.append(bg, path);
  return svg;
}

// SVG -> รูป PNG (ส่งต่อทาง LINE หรือบันทึกลงเครื่อง)
function qrPng(svg, px = 720) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = px;
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, px, px);
      cv.toBlob(b => (b ? resolve(b) : reject(new Error('png'))), 'image/png');
    };
    img.onerror = reject;
    const xml = new XMLSerializer().serializeToString(svg).replace('<svg ', `<svg width="${px}" height="${px}" `);  // XMLSerializer already adds the xmlns
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  });
}

function showInviteResult(out, d, rec) {
  const url = `${location.origin}${location.pathname}?openExternalBrowser=1#i=${d.token}`;
  const text = `🔑 ลิงก์เข้าระบบ Tokan BKK11\nสำหรับ ${d.target.name}\nกดลิงก์เพื่อเข้าใช้งานได้เลย (ลิงก์ส่วนตัว ใช้ได้ตลอด) กรุณาอย่าส่งต่อให้ผู้อื่น\n${url}`;
  out.hidden = false;
  out.innerHTML = `
    <p class="invite-ok">${d.renewed ? '✅ สร้างลิงก์ใหม่' : '✅ ลิงก์'}ของ ${escapeHtml(d.target.name)} (ใช้ได้ตลอด ไม่หมดอายุ)</p>
    <div class="invite-actions">
      <a class="invite-act invite-line" href="https://line.me/R/share?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">ส่งทาง LINE</a>
      ${navigator.share ? '<button type="button" class="invite-act" data-act="share">แชร์…</button>' : ''}
      <button type="button" class="invite-act" data-act="copy">คัดลอก</button>
    </div>
    <div class="invite-qr" id="inviteQr"></div>
    <p class="invite-qr-note">ให้เขาสแกนด้วยกล้องมือถือ แล้วกดลิงก์ที่ขึ้นมา</p>
    <div class="invite-actions">
      <button type="button" class="invite-act" data-act="qrsave">บันทึกรูป QR</button>
    </div>
    <div class="invite-actions invite-manage">
      <button type="button" class="invite-act" data-act="renew">สร้างลิงก์ใหม่</button>
      <button type="button" class="invite-act invite-danger" data-act="revoke">ยกเลิกลิงก์</button>
    </div>
    <p class="invite-hint">สร้างลิงก์ใหม่ = ลิงก์เดิมใช้ไม่ได้อีก (คนที่เข้าระบบอยู่แล้วยังใช้ต่อได้). ยกเลิกลิงก์ = ลิงก์ใช้ไม่ได้ และคนนี้ถูกออกจากระบบทุกเครื่อง</p>`;

  let svg = null;
  try { svg = qrSvg(url); out.querySelector('#inviteQr').append(svg); }
  catch { out.querySelector('#inviteQr').textContent = 'สร้าง QR ไม่สำเร็จ (ลิงก์ยังใช้ได้ตามปกติ)'; }

  out.querySelector('[data-act="copy"]').addEventListener('click', async e => {
    const ok = await copyText(text);
    e.target.textContent = ok ? 'คัดลอกแล้ว ✓' : 'คัดลอกไม่ได้';
    setTimeout(() => { e.target.textContent = 'คัดลอก'; }, 2500);
  });
  out.querySelector('[data-act="share"]')?.addEventListener('click', () => {
    navigator.share({ text }).catch(() => { /* ผู้ใช้ปิดหน้าต่างแชร์ */ });
  });
  out.querySelector('[data-act="qrsave"]').addEventListener('click', async e => {
    if (!svg) return;
    try {
      const file = new File([await qrPng(svg)], `qr-${d.target.name}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else {
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
    } catch (x) {
      if (x?.name !== 'AbortError') { e.target.textContent = 'บันทึกไม่ได้'; setTimeout(() => { e.target.textContent = 'บันทึกรูป QR'; }, 2500); }
    }
  });
  out.querySelector('[data-act="renew"]').addEventListener('click', async e => {
    if (!confirm('สร้างลิงก์ใหม่ให้คนนี้?\nลิงก์เดิมจะใช้ไม่ได้อีก (ต้องส่งลิงก์ใหม่ให้เขา)')) return;
    e.target.disabled = true;
    try { showInviteResult(out, await requestInvite(rec.mt_co, true), rec); }
    catch (x) { e.target.disabled = false; alert(x.message); }
  });
  out.querySelector('[data-act="revoke"]').addEventListener('click', async e => {
    if (!confirm(`ยกเลิกลิงก์ของ ${d.target.name}?\nลิงก์เดิมจะใช้ไม่ได้อีก และเขาจะถูกออกจากระบบทุกเครื่อง`)) return;
    e.target.disabled = true;
    try {
      const r = await revokeInvite(rec.mt_co);
      out.innerHTML = `<p class="invite-ok">✅ ยกเลิกลิงก์ของ ${escapeHtml(r.target.name)} แล้ว (ออกจากระบบ ${Number(r.sessions_ended) || 0} เครื่อง) กดปุ่มด้านบนเพื่อสร้างลิงก์ใหม่ได้เมื่อต้องการ</p>`;
    } catch (x) { e.target.disabled = false; alert(x.message); }
  });
}

function bindInvite(body, rec) {
  const btn = body.querySelector('#inviteBtn'), out = body.querySelector('#inviteResult');
  if (!btn || btn.disabled) return;
  const label = btn.textContent;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'กำลังโหลดลิงก์…';
    out.hidden = true;
    try {
      showInviteResult(out, await requestInvite(rec.mt_co), rec);
    } catch (e) {
      out.hidden = false;
      out.innerHTML = `<p class="invite-error">${escapeHtml(e.message)}</p>`;
    } finally {
      btn.textContent = label;
      btn.disabled = false;
    }
  });
}

// เรียก PostgREST ด้วย token ของผู้ใช้ (401 -> ต่ออายุแล้วลองใหม่หนึ่งครั้ง)
async function restCall(path, init = {}, retried = false) {
  const s = loadSession();
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, ...init.headers } });
  } catch { throw new Error('เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง'); }
  if (res.status === 401 && !retried) {
    const next = await refreshSession(s).catch(() => null);
    if (next) { saveSession(next); return restCall(path, init, true); }
  }
  return res;
}

// ลายเซ็น + รหัส 8 หลักของฉัน (ตาราง member_signature, RLS = เห็นเฉพาะแถวตัวเอง); undefined = ยังไม่โหลด, null = ยังไม่เคยตั้ง
let mySigCache;
const myCode8 = () => String(myMtCo() || '').padStart(8, '0');
async function loadMySignature(force) {
  if (!force && mySigCache !== undefined) return mySigCache;
  if (!myMtCo()) return (mySigCache = null);
  const res = await restCall('member_signature?select=code,sig&limit=1');
  if (!res.ok) throw new Error('โหลดลายเซ็นไม่สำเร็จ');
  const row = (await res.json())[0];
  return (mySigCache = row ? { png: row.sig, code: row.code } : null);
}
// เปิดหน้าต่างตั้งค่า; คืน { png, code } ที่บันทึก, หรือ null (ปิดเฉย ๆ / ลบ)
async function openMySignature() {
  const cur = await loadMySignature(true).catch(() => mySigCache || null);
  const r = await window.openSignatureEditor({
    png: cur?.png || null,
    code: cur?.code || null,
    defaultCode: myCode8(),
    save: async ({ png, code }) => {
      const res = await restCall('member_signature?on_conflict=mt_co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ mt_co: myMtCo(), code, sig: png, updated_at: new Date().toISOString() }),
      });
      if (!res.ok) throw new Error('บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง');
      mySigCache = { png, code };
    },
    remove: async () => {
      const res = await restCall(`member_signature?mt_co=eq.${myMtCo()}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('ลบไม่สำเร็จ ลองใหม่อีกครั้ง');
      mySigCache = null;
    },
  });
  return r && r.png ? r : null;
}
function initSignatureButton() {
  const b = document.getElementById('sigBtn');
  if (!profile || profile.staff || !myMtCo() || initSignatureButton.done) return;
  initSignatureButton.done = true;
  b.hidden = false;
  b.addEventListener('click', () => { openMySignature(); });
  loadMySignature().catch(() => {}); // โหลดรอไว้ ตอนเปิดฟอร์มจะได้ไม่ต้องรอ
}

// เรียก Supabase Storage ด้วย token ของผู้ใช้ (401 -> ต่ออายุแล้วลองใหม่หนึ่งครั้ง)
async function storageCall(path, init, retried = false) {
  const s = loadSession();
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/storage/v1/${path}`, { ...init, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, ...init.headers } });
  } catch { throw new Error('เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง'); }
  if (res.status === 401 && !retried) {
    const next = await refreshSession(s).catch(() => null);
    if (next) { saveSession(next); return storageCall(path, init, true); }
  }
  return res;
}

// ส่งแบบฟอร์ม (1050 / 1020 / 2020) ไปหลังบ้าน: (ถ้ามีรูป) อัปโหลดรูปที่ย่อแล้วขึ้น bucket form1050-photos ก่อน แล้ว insert ตาราง form_1050
// RLS ตรวจว่าเป็นสมาชิกที่ผู้ส่งมองเห็น และไม่เกิน 30 ฉบับ/ชั่วโมง; ถ้า insert ไม่ผ่านจะลบรูปที่เพิ่งอัปโหลดทิ้ง
async function submitForm(formType, mtCo, values, photoBlob, retried = false) {
  const s = loadSession();
  let photoPath = null;
  if (photoBlob) {
    photoPath = `${crypto.randomUUID()}.jpg`;
    const up = await storageCall(`object/form1050-photos/${photoPath}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: photoBlob });
    if (!up.ok) throw new Error('ส่งรูปไม่สำเร็จ ลองใหม่อีกครั้ง (หรือลบรูปออกแล้วส่งเฉพาะแบบฟอร์ม)');
  }
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/form_1050`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ mt_co: mtCo, data: values, photo_path: photoPath, form_type: formType }),
    });
  } catch { res = null; }
  if (res && res.status === 401 && !retried) {
    const next = await refreshSession(s).catch(() => null);
    if (next) { saveSession(next); if (photoPath) await storageCall(`object/form1050-photos/${photoPath}`, { method: 'DELETE' }).catch(() => {}); return submitForm(formType, mtCo, values, photoBlob, true); }
  }
  if (!res || !res.ok) {
    if (photoPath) storageCall(`object/form1050-photos/${photoPath}`, { method: 'DELETE' }).catch(() => {});
    throw new Error(!res ? 'เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง'
      : res.status === 403 || res.status === 401 ? 'ส่งไม่สำเร็จ: ไม่มีสิทธิ์ หรือส่งบ่อยเกินไป (ไม่เกิน 30 ฉบับต่อชั่วโมง)' : 'ส่งไม่สำเร็จ ลองใหม่อีกครั้ง');
  }
}

// แบบฟอร์ม (1050/1020/2020) ที่ "ฉัน" ส่งเกี่ยวกับคนนี้ พร้อมขั้นตอนปัจจุบัน (RLS: ผู้ส่งเห็นเฉพาะที่ตัวเองส่ง, แอดมินเห็นทั้งหมด)
async function loadForm1050History(rec, box) {
  try {
    const s = loadSession();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/form_1050?select=id,status,submitted_at,reviewed_at,emailed_at,admin_note,form_type&mt_co=eq.${Number(rec.mt_co)}&order=submitted_at.desc&limit=5`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}` },
    });
    if (!res.ok) return;
    const rows = await res.json();
    if (!rows.length || currentRec !== rec || !box.isConnected) return;
    box.replaceChildren();
    const title = document.createElement('p');
    title.className = 'f1050-history-title';
    title.textContent = 'แบบฟอร์มที่ส่งไว้';
    box.append(title);
    for (const f of rows) {
      const item = document.createElement('div');
      item.className = 'f1050-history-item';
      const when = document.createElement('p');
      when.textContent = `แบบ ${f.form_type || '1050'} · ส่งเมื่อ ${new Date(f.submitted_at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}`;
      item.append(form1050Chip(f), form1050Steps(f), when);
      if (f.status === 'rejected' && f.admin_note) {
        const note = document.createElement('p');
        note.textContent = `เหตุผล: ${f.admin_note}`;
        item.append(note);
      }
      box.append(item);
    }
    box.hidden = false;
  } catch { /* ไม่แสดงประวัติ */ }
}

function openDetail(rec) {
  currentRec = rec;
  const id = personId(rec);
  const modal = document.getElementById('detailModal');
  const body = document.getElementById('modalBody');
  const existingNote = notes[id]?.text || '';

  const rows = [
    ['รหัสสมาชิก', rec.mt_co],
    ['รหัสหัวหน้าครอบครัว', rec.family_head_code],
    ['เขต', rec.khet_name],
    ['ตำบล', rec.tambon_name],
    ['หมู่', rec.moo_name],
    ['ฝ่าย', rec.division_name],
    ['ตำแหน่ง', rec.position_name],
    ['สถานะโงะฮนซน', rec.member_status],
    ['ห้องที่ระลึก อ. ผู้มีพระคุณ', senseiText(rec)],
    ['หมายเหตุระบบ (an_co)', rec.an_co],
    ['รูปถ่าย', rec.photo_flag ? 'ขาดรูปถ่าย' : 'มีรูปถ่าย'],
    ['ชื่อเดิม', rec.given_name_original],
    ['นามสกุลเดิม', rec.family_name_original],
    ['ไฟล์ต้นทาง', rec.source_file],
  ].filter(([, v]) => v !== null && v !== undefined && v !== '');

  const familyMembers = rec.family_head_code == null ? [] : allRecords.filter(r => r.family_head_code === rec.family_head_code && personId(r) !== id);

  body.innerHTML = `
    <div class="modal-title">${escapeHtml(fullName(rec))}</div>
    <div class="modal-sub">${escapeHtml(rec.position_name || rec.division_name || '')}</div>
    <dl class="detail-grid">
      ${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}
    </dl>
    <div class="form-btns">
      <button type="button" class="form1050-btn" data-form="1050" ${canForms ? '' : 'disabled'}>📄 แบบติดต่องานทะเบียน 1050</button>
      <button type="button" class="form1050-btn" data-form="1020" ${canForms ? '' : 'disabled'}>📄 แบบขอเสนอหัวหน้า 1020 (เสนอคนนี้)</button>
      <button type="button" class="form1050-btn" data-form="2020" ${canForms ? '' : 'disabled'}>📄 แบบติดต่อบัตรสมาชิกบำรุง 2020</button>
    </div>
    ${canForms ? '' : '<p class="form-btns-note">ปิดใช้งานชั่วคราว อยู่ระหว่างทดสอบระบบ</p>'}
    <div class="f1050-history" id="form1050History" hidden></div>
    ${familyMembers.length ? `
      <div class="family-section">
        <div class="family-title">สมาชิกในครอบครัวเดียวกัน (${familyMembers.length})</div>
        <div class="family-list">
          ${familyMembers.map(m => `
            <button type="button" class="family-item" data-family="${escapeHtml(personId(m))}">
              <span class="family-name">${escapeHtml(fullName(m))}</span>
              <span class="family-role">${escapeHtml(m.position_name || m.division_name || '')}</span>
            </button>
          `).join('')}
        </div>
      </div>
    ` : ''}
    <div class="note-editor">
      <label for="noteText">บันทึกช่วยจำ</label>
      <textarea id="noteText" placeholder="พิมพ์บันทึกสำหรับคนนี้...">${escapeHtml(existingNote)}</textarea>
      <div class="note-editor-actions">
        <button type="button" class="btn-save" id="noteSaveBtn">บันทึก</button>
        <button type="button" class="btn-delete" id="noteDeleteBtn" ${existingNote ? '' : 'disabled'}>ลบบันทึก</button>
      </div>
    </div>
    ${inviteSectionHtml(rec)}
  `;

  body.querySelector('#noteSaveBtn').addEventListener('click', () => {
    const text = body.querySelector('#noteText').value.trim();
    if (!text) { deleteNote(id); } else { saveNote(id, fullName(rec), text); }
    modal.close();
    applyFilters();
    renderNotesList();
  });
  body.querySelector('#noteDeleteBtn').addEventListener('click', () => {
    deleteNote(id);
    modal.close();
    applyFilters();
    renderNotesList();
  });
  bindInvite(body, rec);
  loadForm1050History(rec, body.querySelector('#form1050History'));
  body.querySelectorAll('[data-form]').forEach(btn => btn.addEventListener('click', async () => {
    const type = btn.dataset.form;
    // ลายเซ็นของฉัน (เฉพาะแบบ 1050 และไม่ใช่ staff): โหลดจากฐานข้อมูลครั้งแรกครั้งเดียว ถ้าโหลดไม่ได้ก็เปิดฟอร์มต่อโดยไม่มีลายเซ็น
    let mySig = null;
    if (type === '1050' && profile && !profile.staff && myMtCo()) {
      const saved = await loadMySignature().catch(() => null);
      mySig = { png: saved?.png || null, code: saved?.code || myCode8(), self: myCode8() };
    }
    const meRec = allRecords.find(r => r.mt_co === myMtCo()); // ผู้ใช้ที่ล็อกอิน (ใช้กรอก "รายละเอียดผู้ขอ" ในแบบ 1020)
    openForm(type, {
      id: String(rec.mt_co).padStart(8, '0'),
      name: fullName(rec),
      rwp: rec.rwp_name || '',
      phak: rec.phak_name || '',
      khet: rec.khet_name || '',
      tambon: rec.tambon_name || '',
      moo: rec.moo_name || '',
      fa: rec.division_name || '',
      po: rec.position_name || '',
      me: meRec ? { id: String(meRec.mt_co).padStart(8, '0'), name: fullName(meRec), po: meRec.position_name || '', rwp: meRec.rwp_name || '', phak: meRec.phak_name || '', khet: meRec.khet_name || '' } : null,
    }, {
      refill: true,
      mySig,
      needSignature: mySig ? openMySignature : null,
      fileName: `${type}-${rec.mt_co}`,
      actions: [{
        label: 'ส่งไปหลังบ้าน',
        kind: 'primary',
        close: true,
        confirm: 'ส่งแบบฟอร์มนี้ไปหลังบ้านเพื่อตรวจสอบและอนุมัติ?',
        run: async (values, { photoBlob }) => {
          await submitForm(type, rec.mt_co, values, photoBlob);
          const hist = document.getElementById('form1050History');
          if (hist) loadForm1050History(rec, hist);
          return 'ส่งแล้ว ✅ รอหลังบ้านตรวจสอบและอนุมัติ';
        },
      }],
    });
  }));
  body.querySelectorAll('[data-family]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = allRecords.find(r => personId(r) === btn.dataset.family);
      if (target) openDetail(target);
    });
  });

  if (!modal.open) {
    if (isDrawerMode()) modal.show();
    else modal.showModal();
  }
  document.getElementById('app').classList.toggle('has-drawer', isDrawerMode());
  modal.scrollTop = 0;
  markSelectedRow();
}

function loadNotes() {
  try {
    return JSON.parse(localStorage.getItem(NOTES_KEY)) || {};
  } catch (e) {
    return {};
  }
}

function persistNotes() {
  localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
}

function saveNote(id, name, text) {
  notes[id] = { name, text, updatedAt: Date.now() };
  persistNotes();
}

function deleteNote(id) {
  delete notes[id];
  persistNotes();
}

function renderNotesList() {
  const list = document.getElementById('notesList');
  const entries = Object.entries(notes).sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  document.getElementById('notesCount').textContent = entries.length;

  if (entries.length === 0) {
    list.innerHTML = '<div class="empty-state">ยังไม่มีบันทึก</div>';
    return;
  }

  list.innerHTML = entries.map(([id, n]) => `
    <div class="note-item" data-id="${escapeHtml(id)}">
      <div class="note-item-body">
        <div class="note-item-name" data-jump="${escapeHtml(id)}">${escapeHtml(n.name)}</div>
        <div class="note-item-text">${escapeHtml(n.text)}</div>
        <div class="note-item-time">${new Date(n.updatedAt).toLocaleString('th-TH')}</div>
      </div>
      <button type="button" data-del="${escapeHtml(id)}">ลบ</button>
    </div>
  `).join('');

  list.querySelectorAll('[data-del]').forEach(btn => {
    btn.addEventListener('click', () => {
      deleteNote(btn.dataset.del);
      applyFilters();
      renderNotesList();
    });
  });

  list.querySelectorAll('[data-jump]').forEach(el => {
    el.addEventListener('click', () => {
      const rec = allRecords.find(r => personId(r) === el.dataset.jump);
      if (rec) openDetail(rec);
    });
  });
}

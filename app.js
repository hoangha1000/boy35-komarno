/* ============================================================
   Boy35 Komárno — Phần mềm Quản lý Thu Chi & Chia Lợi Nhuận
   Hoạt động offline (PWA) + Đồng bộ file JSON qua server.js
   ============================================================ */
'use strict';

const STORAGE_KEY = 'boy35_komarno_data_v1';
const AUTH_SESSION_KEY = 'boy35_auth_session_v1';
const APP_VERSION = '2.4.1';
const IS_ENCRYPTED_MODE = Boolean(window.BOY35_ENCRYPTED_DATA);
let pendingUpdateInfo = null;
let updateDismissedKey = '';

// ---------- WebCrypto Decrypt (Online Encrypted Mode) ----------
function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function decryptBoy35Data(encObj, user, pass) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Trình duyệt không hỗ trợ giải mã (cần mở qua https:// hoặc localhost)');
  }
  const secretStr = `${String(user || '').trim().toLowerCase()}:${String(pass || '')}`;
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretStr),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: b64ToBytes(encObj.salt),
      iterations: Number(encObj.iter) || 150000,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(encObj.iv) },
    aesKey,
    b64ToBytes(encObj.ct)
  );
  const plainText = new TextDecoder().decode(plainBuf);
  return normalizeData(JSON.parse(plainText));
}

function getSavedAuth() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY) || sessionStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj && typeof obj.u === 'string' && typeof obj.p === 'string') return obj;
  } catch (_) {}
  return null;
}

function saveAuthSession(user, pass, remember) {
  const payload = JSON.stringify({ u: user.trim().toLowerCase(), p: pass });
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
    sessionStorage.removeItem(AUTH_SESSION_KEY);
    if (remember) localStorage.setItem(AUTH_SESSION_KEY, payload);
    else sessionStorage.setItem(AUTH_SESSION_KEY, payload);
  } catch (_) {}
}

function clearAuthSession() {
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
    sessionStorage.removeItem(AUTH_SESSION_KEY);
  } catch (_) {}
}

function showLockScreen(msg = '') {
  document.body.classList.add('locked');
  const err = document.getElementById('loginError');
  if (err) err.textContent = msg;
  const userEl = document.getElementById('loginUser');
  if (userEl && !userEl.value) userEl.focus();
}

function hideLockScreen() {
  document.body.classList.remove('locked');
  const err = document.getElementById('loginError');
  if (err) err.textContent = '';
}

function mergeDecryptedWithLocal(decrypted) {
  let local = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) local = normalizeData(JSON.parse(raw));
  } catch (_) {
    local = null;
  }
  if (local) {
    const srvTime = Date.parse(decrypted.updatedAt) || 0;
    const locTime = Date.parse(local.updatedAt) || 0;
    // Khi bản online mới được cập nhật từ ảnh, ưu tiên dữ liệu mới hơn
    return srvTime >= locTime ? decrypted : local;
  }
  return decrypted;
}

const EXPENSE_CATEGORIES = [
  { id: 'rent', label: 'Tiền thuê mặt bằng', color: '#F43F5E' },
  { id: 'utilities', label: 'Điện, nước, internet, sưởi', color: '#38BDF8' },
  { id: 'supplies', label: 'Sản phẩm & vật tư tóc', color: '#D4A853' },
  { id: 'tax', label: 'Thuế, bảo hiểm, kế toán', color: '#A78BFA' },
  { id: 'marketing', label: 'Quảng cáo & đặt lịch', color: '#22C55E' },
  { id: 'salary', label: 'Lương phụ / Hỗ trợ', color: '#F59E0B' },
  { id: 'other', label: 'Chi phí khác', color: '#94A3B8' }
];

const STARTUP_CATEGORIES = [
  { id: 'deposit', label: 'Đặt cọc & thuê ban đầu', color: '#F43F5E' },
  { id: 'renovation', label: 'Sửa chữa & trang trí (Decor)', color: '#F59E0B' },
  { id: 'furniture', label: 'Ghế cắt tóc, gương & nội thất', color: '#D4A853' },
  { id: 'tools', label: 'Tông đơ, kéo, máy sấy & dụng cụ', color: '#38BDF8' },
  { id: 'signage', label: 'Bảng hiệu Boy35 & ánh sáng', color: '#A78BFA' },
  { id: 'pos', label: 'Máy tính tiền / POS / Camera', color: '#22C55E' },
  { id: 'license', label: 'Giấy phép & khai trương', color: '#EC4899' },
  { id: 'other', label: 'Hạng mục khác', color: '#94A3B8' }
];

const PAYMENT_LABELS = {
  cash: 'Tiền mặt',
  card: 'Thẻ',
  transfer: 'Chuyển khoản'
};

const VIEW_TITLES = {
  dashboard: 'Tổng quan',
  revenue: 'Doanh số ngày',
  expenses: 'Chi phí tháng',
  startup: 'Vốn đầu vào mở quán',
  split: 'Chia lợi nhuận 2 người',
  staff: 'Thợ, Quỹ & Lịch hẹn',
  reports: 'Xuất báo cáo hàng tháng',
  settings: 'Cài đặt hệ thống'
};

const BOOKING_STATUS_LABELS = {
  pending: { label: 'Chờ cắt', cls: 'badge-amber' },
  done: { label: 'Đã cắt', cls: 'badge-green' },
  cancelled: { label: 'Hủy', cls: 'badge-neutral' }
};

function defaultData() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    settings: {
      shopName: 'Boy35 Komárno',
      address: 'Komárno, Slovakia',
      currency: '€',
      currencyPosition: 'after',
      includeTipInSplit: false,
      reinvestPercent: 0,
      partner1: { name: 'Kiên', sharePercent: 50 },
      partner2: { name: 'Xô', sharePercent: 50 },
      staffList: ['Hoàn'],
      theme: 'dark'
    },
    revenues: [],
    expenses: [],
    startupCosts: [],
    settlements: [],
    cashHandovers: [],
    appointments: []
  };
}

let state = defaultData();
let serverSyncAvailable = false;
let currentView = 'dashboard';
let selectedMonth = getTodayMonth(); // YYYY-MM

// ---------- Helpers ----------
function getTodayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getTodayMonth() {
  return getTodayISO().slice(0, 7);
}

function shiftMonth(monthStr, delta) {
  const [y, m] = monthStr.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(monthStr) {
  const [y, m] = monthStr.split('-');
  return `Tháng ${Number(m)}/${y}`;
}

function formatDateVN(dateStr) {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function formatMoney(amount, showSign = false) {
  const num = Number(amount) || 0;
  const cur = state.settings.currency || '€';
  const isVND = cur === '₫' || cur === 'Ft';
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('de-DE', {
    minimumFractionDigits: isVND ? 0 : (abs % 1 === 0 ? 0 : 2),
    maximumFractionDigits: isVND ? 0 : 2
  });
  const sign = num < 0 ? '-' : (showSign && num > 0 ? '+' : '');
  return cur === '$' ? `${sign}$${formatted}` : `${sign}${formatted} ${cur}`;
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getExpCat(id) {
  return EXPENSE_CATEGORIES.find((c) => c.id === id) || EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1];
}

function getCapCat(id) {
  return STARTUP_CATEGORIES.find((c) => c.id === id) || STARTUP_CATEGORIES[STARTUP_CATEGORIES.length - 1];
}

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-4px)';
    el.style.transition = 'all 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}

// ---------- Data Normalization & Sync ----------
function normalizeData(raw) {
  const base = defaultData();
  if (!raw || typeof raw !== 'object') return base;
  return {
    version: 1,
    updatedAt: raw.updatedAt || base.updatedAt,
    settings: {
      ...base.settings,
      ...(raw.settings || {}),
      partner1: { ...base.settings.partner1, ...((raw.settings && raw.settings.partner1) || {}) },
      partner2: { ...base.settings.partner2, ...((raw.settings && raw.settings.partner2) || {}) },
      staffList: Array.isArray(raw.settings && raw.settings.staffList) && raw.settings.staffList.length > 0
        ? raw.settings.staffList
        : base.settings.staffList
    },
    revenues: Array.isArray(raw.revenues) ? raw.revenues : [],
    expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
    startupCosts: Array.isArray(raw.startupCosts) ? raw.startupCosts : [],
    settlements: Array.isArray(raw.settlements) ? raw.settlements : [],
    cashHandovers: Array.isArray(raw.cashHandovers) ? raw.cashHandovers : [],
    appointments: Array.isArray(raw.appointments) ? raw.appointments : []
  };
}

function updateSyncBadge() {
  const dot = document.getElementById('syncDot');
  const text = document.getElementById('syncText');
  if (serverSyncAvailable) {
    dot.classList.add('online');
    text.textContent = 'Đồng bộ file boy35-data.json';
  } else if (IS_ENCRYPTED_MODE) {
    dot.classList.add('online');
    text.textContent = 'Online HTTPS (Đã mã hóa)';
  } else {
    dot.classList.remove('online');
    text.textContent = 'Lưu cục bộ (trình duyệt)';
  }
}

async function initData() {
  // 1) Try local server API (live file sync)
  if (location.protocol.startsWith('http')) {
    try {
      const res = await fetch('/api/data', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json && json.ok && json.data) {
          serverSyncAvailable = true;
          state = normalizeData(json.data);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          updateSyncBadge();
          applyTheme();
          return;
        }
      }
    } catch (_) {
      serverSyncAvailable = false;
    }
  }

  // 2) Fallback: compare localStorage vs seed-data.js (pick whichever is newer!)
  const seed = window.BOY35_SEED_DATA ? normalizeData(window.BOY35_SEED_DATA) : null;
  let local = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) local = normalizeData(JSON.parse(raw));
  } catch (_) {
    local = null;
  }

  if (seed && local) {
    const seedTime = Date.parse(seed.updatedAt) || 0;
    const localTime = Date.parse(local.updatedAt) || 0;
    state = seedTime >= localTime ? seed : local;
  } else {
    state = seed || local || defaultData();
  }
  updateSyncBadge();
  applyTheme();
}

async function saveData(silent = false) {
  state.updatedAt = new Date().toISOString();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

  if (serverSyncAvailable) {
    try {
      const res = await fetch('/api/data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state)
      });
      if (!res.ok) throw new Error('Save failed');
    } catch (_) {
      serverSyncAvailable = false;
      updateSyncBadge();
      if (!silent) showToast('⚠️ Không ghi được file máy chủ, đã lưu tạm trên trình duyệt.');
    }
  }
}

async function reloadFromFile() {
  if (location.protocol.startsWith('http')) {
    try {
      const res = await fetch('/api/data', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.ok && json.data) {
          state = normalizeData(json.data);
          serverSyncAvailable = true;
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          updateSyncBadge();
          applyTheme();
          renderAll();
          showToast('✅ Đã tải dữ liệu mới nhất từ data/boy35-data.json');
          return;
        }
      }
    } catch (_) {}
  }
  if (window.BOY35_SEED_DATA) {
    state = normalizeData(window.BOY35_SEED_DATA);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    applyTheme();
    renderAll();
    showToast('✅ Đã tải lại từ seed-data.js (hãy tải lại trang nếu vừa cập nhật ảnh)');
  } else {
    showToast('Chưa kết nối được file đồng bộ. Hãy mở qua Start-Boy35.bat');
  }
}

function applyTheme() {
  const theme = state.settings.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme === 'light' ? '#F5F4F0' : '#0F0F12');
  document.getElementById('sidebarShopName').textContent = state.settings.shopName || 'Boy35 Komárno';
  document.title = `${state.settings.shopName || 'Boy35 Komárno'} — Quản Lý Thu Chi Tiệm Tóc`;
}

// ---------- Calculations ----------
function getSettlement(monthStr) {
  let s = state.settlements.find((x) => x.month === monthStr);
  if (!s) {
    s = {
      month: monthStr,
      settled: false,
      settledAt: '',
      partner1Advance: 0,
      partner2Advance: 0,
      note: ''
    };
  }
  return s;
}

function ensureSettlement(monthStr) {
  let s = state.settlements.find((x) => x.month === monthStr);
  if (!s) {
    s = {
      month: monthStr,
      settled: false,
      settledAt: '',
      partner1Advance: 0,
      partner2Advance: 0,
      note: ''
    };
    state.settlements.push(s);
  }
  return s;
}

function calcMonth(monthStr) {
  const revenues = state.revenues
    .filter((r) => (r.date || '').startsWith(monthStr))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const expenses = state.expenses
    .filter((e) => ((e.month || (e.date || '').slice(0, 7)) === monthStr))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const totalCash = round2(revenues.reduce((s, r) => s + (Number(r.cash) || 0), 0));
  const totalCard = round2(revenues.reduce((s, r) => s + (Number(r.card) || 0), 0));
  const totalTip = round2(revenues.reduce((s, r) => s + (Number(r.tip) || 0), 0));
  const totalCustomers = revenues.reduce((s, r) => s + (Number(r.customers) || 0), 0);
  const daysRecorded = new Set(revenues.map((r) => r.date)).size;

  const includeTip = Boolean(state.settings.includeTipInSplit);
  const totalRevenue = round2(totalCash + totalCard + (includeTip ? totalTip : 0));
  const totalExpenses = round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const netProfit = round2(totalRevenue - totalExpenses);

  const reinvestPct = Math.max(0, Math.min(100, Number(state.settings.reinvestPercent) || 0));
  const reinvestAmount = netProfit > 0 ? round2(netProfit * (reinvestPct / 100)) : 0;
  const distributable = round2(netProfit - reinvestAmount);

  const p1Pct = Number(state.settings.partner1.sharePercent) || 0;
  const p2Pct = Number(state.settings.partner2.sharePercent) || 0;
  const p1Share = round2(distributable * (p1Pct / 100));
  const p2Share = round2(distributable * (p2Pct / 100));

  const settlement = getSettlement(monthStr);
  const p1Advance = round2(Number(settlement.partner1Advance) || 0);
  const p2Advance = round2(Number(settlement.partner2Advance) || 0);
  const p1NetPayout = round2(p1Share - p1Advance);
  const p2NetPayout = round2(p2Share - p2Advance);

  const expenseByCat = {};
  for (const e of expenses) {
    const cid = e.category || 'other';
    expenseByCat[cid] = round2((expenseByCat[cid] || 0) + (Number(e.amount) || 0));
  }

  return {
    month: monthStr,
    revenues,
    expenses,
    totalCash,
    totalCard,
    totalTip,
    totalCustomers,
    daysRecorded,
    includeTip,
    totalRevenue,
    totalExpenses,
    netProfit,
    reinvestPct,
    reinvestAmount,
    distributable,
    p1Pct,
    p2Pct,
    p1Share,
    p2Share,
    p1Advance,
    p2Advance,
    p1NetPayout,
    p2NetPayout,
    settlement,
    expenseByCat,
    avgDaily: daysRecorded > 0 ? round2(totalRevenue / daysRecorded) : 0,
    avgTicket: totalCustomers > 0 ? round2((totalCash + totalCard) / totalCustomers) : 0,
    marginPct: totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : 0
  };
}

function calcStartupStats() {
  const items = [...state.startupCosts].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const totalStartup = round2(items.reduce((s, x) => s + (Number(x.amount) || 0), 0));

  let p1PaidDirect = 0;
  let p2PaidDirect = 0;
  let sharedPaid = 0;
  for (const item of items) {
    const amt = Number(item.amount) || 0;
    if (item.paidBy === 'partner1') p1PaidDirect += amt;
    else if (item.paidBy === 'partner2') p2PaidDirect += amt;
    else sharedPaid += amt;
  }
  const p1TotalContributed = round2(p1PaidDirect + sharedPaid / 2);
  const p2TotalContributed = round2(p2PaidDirect + sharedPaid / 2);
  // Positive => Partner 1 put in more than Partner 2; imbalance is what P2 owes P1 to be 50/50
  const equalizeAmount = round2((p1TotalContributed - p2TotalContributed) / 2);

  // Cumulative operating profit across all months recorded
  const months = new Set([
    ...state.revenues.map((r) => (r.date || '').slice(0, 7)),
    ...state.expenses.map((e) => e.month || (e.date || '').slice(0, 7))
  ]);
  months.delete('');
  let cumulativeProfit = 0;
  for (const m of months) {
    const stats = calcMonth(m);
    cumulativeProfit += stats.netProfit;
  }
  cumulativeProfit = round2(cumulativeProfit);

  const recovered = Math.max(0, cumulativeProfit);
  const recoveryPct = totalStartup > 0 ? Math.min(100, round2((recovered / totalStartup) * 100)) : 0;
  const remaining = totalStartup > 0 ? Math.max(0, round2(totalStartup - cumulativeProfit)) : 0;

  return {
    items,
    totalStartup,
    p1PaidDirect: round2(p1PaidDirect),
    p2PaidDirect: round2(p2PaidDirect),
    sharedPaid: round2(sharedPaid),
    p1TotalContributed,
    p2TotalContributed,
    equalizeAmount,
    cumulativeProfit,
    recoveryPct,
    remaining
  };
}

function getExpPaidByLabel(paidBy) {
  if (paidBy === 'manager') return 'Quản lý (Anh)';
  if (paidBy === 'partner1') return state.settings.partner1.name || 'Kiên';
  if (paidBy === 'partner2') return state.settings.partner2.name || 'Xô';
  return 'Quỹ tiệm';
}

function getExpPaidByBadge(paidBy) {
  if (paidBy === 'manager') return `<span class="badge badge-gold">${escapeHtml(getExpPaidByLabel(paidBy))}</span>`;
  if (paidBy === 'partner1' || paidBy === 'partner2') return `<span class="badge badge-purple">${escapeHtml(getExpPaidByLabel(paidBy))}</span>`;
  return `<span class="badge badge-neutral">Quỹ tiệm</span>`;
}

// ---------- Rendering ----------
function renderAll() {
  document.getElementById('currentMonthLabel').textContent = formatMonthLabel(selectedMonth);
  document.getElementById('reportMonthSpan').textContent = formatMonthLabel(selectedMonth).replace('Tháng ', '');

  // Update partner labels in startup & expense modals
  const p1Name = state.settings.partner1.name || 'Kiên';
  const p2Name = state.settings.partner2.name || 'Xô';
  document.getElementById('capOptP1').textContent = p1Name;
  document.getElementById('capOptP2').textContent = p2Name;
  const ep1 = document.getElementById('expOptP1');
  const ep2 = document.getElementById('expOptP2');
  if (ep1) ep1.textContent = p1Name;
  if (ep2) ep2.textContent = p2Name;

  // Update staff datalist
  const staffList = state.settings.staffList || ['Hoàn'];
  const dl = document.getElementById('staffDatalist');
  if (dl) dl.innerHTML = staffList.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('');

  renderDashboard();
  renderRevenueView();
  renderExpensesView();
  renderStartupView();
  renderSplitView();
  renderStaffView();
  renderReportsView();
  renderSettingsView();
}

function renderDashboard() {
  const m = calcMonth(selectedMonth);
  const startup = calcStartupStats();
  const p1Name = escapeHtml(state.settings.partner1.name);
  const p2Name = escapeHtml(state.settings.partner2.name);

  // KPI cards
  document.getElementById('dashboardKpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">Doanh thu tháng</span>
        <div class="kpi-icon green"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg></div>
      </div>
      <div class="kpi-value num positive">${formatMoney(m.totalRevenue)}</div>
      <div class="kpi-sub">Tiền mặt ${formatMoney(m.totalCash)} · Thẻ ${formatMoney(m.totalCard)}${m.totalTip > 0 ? ` · Tip ${formatMoney(m.totalTip)}` : ''}</div>
    </div>

    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">Chi phí tháng</span>
        <div class="kpi-icon red"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 18 13.5 8.5 8.5 13.5 1 6"/><polyline points="17 18 23 18 23 12"/></svg></div>
      </div>
      <div class="kpi-value num negative">${formatMoney(m.totalExpenses)}</div>
      <div class="kpi-sub">${m.expenses.length} khoản chi trong tháng</div>
    </div>

    <div class="kpi-card accent-gold">
      <div class="kpi-top">
        <span class="kpi-label">${m.netProfit >= 0 ? 'Lợi nhuận ròng (Lãi)' : 'Chênh lệch (Lỗ)'}</span>
        <div class="kpi-icon gold"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg></div>
      </div>
      <div class="kpi-value num ${m.netProfit >= 0 ? 'gold' : 'negative'}">${formatMoney(m.netProfit, true)}</div>
      <div class="kpi-sub">Biên lợi nhuận: ${m.totalRevenue > 0 ? `${m.marginPct}%` : '—'} · ${m.totalCustomers} khách</div>
    </div>

    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">Tổng vốn đầu vào</span>
        <div class="kpi-icon blue"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></div>
      </div>
      <div class="kpi-value num">${formatMoney(startup.totalStartup)}</div>
      <div class="kpi-sub">Đã hoàn vốn: ${startup.recoveryPct}% (${formatMoney(Math.max(0, startup.cumulativeProfit))})</div>
    </div>
  `;

  // Partner split banner
  document.getElementById('dashSplitSubtitle').textContent = m.reinvestPct > 0
    ? `Đã trừ chi phí tháng và trích lại ${m.reinvestPct}% (${formatMoney(m.reinvestAmount)}) tái đầu tư`
    : 'Sau khi trừ toàn bộ chi phí hàng tháng';

  document.getElementById('dashPartnerSplit').innerHTML = `
    <div class="partner-box">
      <div class="partner-box-head">
        <span class="partner-name">${p1Name}</span>
        <span class="partner-pct num">${m.p1Pct}%</span>
      </div>
      <div class="partner-amount num ${m.p1NetPayout >= 0 ? 'text-green' : 'text-red'}">${formatMoney(m.p1NetPayout)}</div>
      <div class="partner-detail">${m.p1Advance > 0 ? `Phần chia ${formatMoney(m.p1Share)} − tạm ứng ${formatMoney(m.p1Advance)}` : 'Số tiền thực nhận tháng này'}</div>
    </div>
    <div class="partner-box">
      <div class="partner-box-head">
        <span class="partner-name">${p2Name}</span>
        <span class="partner-pct num">${m.p2Pct}%</span>
      </div>
      <div class="partner-amount num ${m.p2NetPayout >= 0 ? 'text-green' : 'text-red'}">${formatMoney(m.p2NetPayout)}</div>
      <div class="partner-detail">${m.p2Advance > 0 ? `Phần chia ${formatMoney(m.p2Share)} − tạm ứng ${formatMoney(m.p2Advance)}` : 'Số tiền thực nhận tháng này'}</div>
    </div>
  `;

  // 6-month chart (inline SVG, offline-ready)
  renderMonthlyChart();

  // Startup progress
  const spEl = document.getElementById('dashStartupProgress');
  if (startup.totalStartup === 0) {
    spEl.innerHTML = `
      <div class="empty-state" style="padding:20px 10px;">
        <p style="margin-bottom:10px;">Chưa ghi nhận chi phí đầu vào mở quán (tiền cọc, sửa mặt bằng, ghế, tông đơ...).</p>
        <button class="btn btn-sm btn-primary" onclick="openEntryModal('startup')">+ Thêm vốn đầu vào</button>
      </div>
    `;
  } else {
    spEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:4px;">
        <span style="font-size:13px; color:var(--text-muted);">Hoàn vốn lũy kế</span>
        <strong class="num text-gold" style="font-size:20px;">${startup.recoveryPct}%</strong>
      </div>
      <div class="progress-track"><div class="progress-fill" style="width:${startup.recoveryPct}%;"></div></div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:14px;">
        <div class="partner-box" style="padding:10px 12px;">
          <span class="text-muted" style="font-size:11.5px;">Tổng lãi lũy kế</span>
          <strong class="num ${startup.cumulativeProfit >= 0 ? 'text-green' : 'text-red'}" style="font-size:16px;">${formatMoney(startup.cumulativeProfit, true)}</strong>
        </div>
        <div class="partner-box" style="padding:10px 12px;">
          <span class="text-muted" style="font-size:11.5px;">Còn cần thu hồi</span>
          <strong class="num" style="font-size:16px;">${formatMoney(startup.remaining)}</strong>
        </div>
      </div>
      <div style="margin-top:12px; font-size:12.5px; color:var(--text-muted);">
        Đóng góp: <strong>${p1Name}</strong> ${formatMoney(startup.p1TotalContributed)} · <strong>${p2Name}</strong> ${formatMoney(startup.p2TotalContributed)}
      </div>
    `;
  }

  // Expense breakdown
  const ebEl = document.getElementById('dashExpenseBreakdown');
  const entries = Object.entries(m.expenseByCat).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    ebEl.innerHTML = `<div class="empty-state" style="padding:20px 10px;"><p style="margin:0;">Chưa có chi phí nào trong ${formatMonthLabel(selectedMonth).toLowerCase()}.</p></div>`;
  } else {
    ebEl.innerHTML = `<div class="breakdown-list">${entries.map(([cid, amt]) => {
      const cat = getExpCat(cid);
      const pct = m.totalExpenses > 0 ? Math.round((amt / m.totalExpenses) * 100) : 0;
      return `
        <div class="breakdown-item">
          <div class="breakdown-row">
            <span>${escapeHtml(cat.label)}</span>
            <span class="num"><strong>${formatMoney(amt)}</strong> <span class="text-muted">(${pct}%)</span></span>
          </div>
          <div class="breakdown-bar">
            <div class="breakdown-bar-fill" style="width:${pct}%; background:${cat.color};"></div>
          </div>
        </div>
      `;
    }).join('')}</div>`;
  }

  // Recent activity
  const actEl = document.getElementById('dashRecentActivity');
  const combined = [
    ...m.revenues.map((r) => ({
      date: r.date,
      label: r.note || `Doanh số ngày (${r.customers || 0} khách)`,
      amount: (Number(r.cash) || 0) + (Number(r.card) || 0) + (m.includeTip ? (Number(r.tip) || 0) : 0),
      type: 'rev',
      source: r.source
    })),
    ...m.expenses.map((e) => ({
      date: e.date || `${selectedMonth}-01`,
      label: e.title || getExpCat(e.category).label,
      amount: -(Number(e.amount) || 0),
      type: 'exp',
      source: e.source
    }))
  ].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 6);

  if (combined.length === 0) {
    actEl.innerHTML = `<div class="empty-state" style="padding:20px 10px;"><p style="margin:0;">Chưa có giao dịch trong tháng này. Bấm <strong>+ Nhập nhanh</strong> hoặc gửi ảnh cho em để điền số liệu.</p></div>`;
  } else {
    actEl.innerHTML = `<div class="breakdown-list">${combined.map((item) => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:7px 0; border-bottom:1px solid var(--border);">
        <div style="min-width:0;">
          <div style="font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(item.label)}</div>
          <div style="font-size:11.5px; color:var(--text-soft);">${formatDateVN(item.date)} ${item.source === 'photo' ? '· <span class="badge badge-gold">Từ ảnh</span>' : ''}</div>
        </div>
        <strong class="num ${item.type === 'rev' ? 'text-green' : 'text-red'}" style="white-space:nowrap;">${formatMoney(item.amount, true)}</strong>
      </div>
    `).join('')}</div>`;
  }
}

function renderMonthlyChart() {
  const el = document.getElementById('monthlyChart');
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const ms = shiftMonth(selectedMonth, -i);
    const stats = calcMonth(ms);
    months.push({
      label: `T${Number(ms.slice(5))}`,
      rev: stats.totalRevenue,
      exp: stats.totalExpenses,
      net: stats.netProfit
    });
  }

  const maxVal = Math.max(100, ...months.flatMap((x) => [x.rev, x.exp, Math.abs(x.net)]));
  const w = 540;
  const h = 210;
  const padL = 46;
  const padR = 12;
  const padT = 16;
  const padB = 30;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const groupW = chartW / months.length;
  const barW = Math.min(18, groupW / 4.2);

  let gridSvg = '';
  for (let i = 0; i <= 4; i++) {
    const val = (maxVal / 4) * i;
    const y = padT + chartH - (chartH * i) / 4;
    gridSvg += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="${i === 0 ? '' : '3 3'}"/>`;
    gridSvg += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-soft)">${Math.round(val)}</text>`;
  }

  let barsSvg = '';
  months.forEach((m, idx) => {
    const gx = padL + idx * groupW + groupW / 2;
    const revH = (m.rev / maxVal) * chartH;
    const expH = (m.exp / maxVal) * chartH;
    const netH = (Math.max(0, m.net) / maxVal) * chartH;
    const netColor = m.net >= 0 ? 'var(--gold)' : 'var(--amber)';
    const x1 = gx - barW * 1.65;
    const x2 = gx - barW * 0.5;
    const x3 = gx + barW * 0.65;
    barsSvg += `
      <rect x="${x1}" y="${padT + chartH - revH}" width="${barW}" height="${Math.max(0, revH)}" rx="3" fill="var(--green)">
        <title>${m.label} Doanh thu: ${formatMoney(m.rev)}</title>
      </rect>
      <rect x="${x2}" y="${padT + chartH - expH}" width="${barW}" height="${Math.max(0, expH)}" rx="3" fill="var(--red)">
        <title>${m.label} Chi phí: ${formatMoney(m.exp)}</title>
      </rect>
      <rect x="${x3}" y="${padT + chartH - netH}" width="${barW}" height="${Math.max(0, netH)}" rx="3" fill="${netColor}">
        <title>${m.label} Lãi ròng: ${formatMoney(m.net)}</title>
      </rect>
      <text x="${gx}" y="${h - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text-muted)">${m.label}</text>
    `;
  });

  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; max-height:220px; display:block;">${gridSvg}${barsSvg}</svg>`;
}

function renderRevenueView() {
  const m = calcMonth(selectedMonth);
  document.getElementById('revenueKpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Tổng doanh thu</div>
      <div class="kpi-value num positive">${formatMoney(m.totalRevenue)}</div>
      <div class="kpi-sub">${m.daysRecorded} ngày có doanh số</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Tiền mặt (Cash)</div>
      <div class="kpi-value num">${formatMoney(m.totalCash)}</div>
      <div class="kpi-sub">${m.totalCash + m.totalCard > 0 ? Math.round((m.totalCash / (m.totalCash + m.totalCard)) * 100) : 0}% tổng thu</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Thẻ / CK (Card)</div>
      <div class="kpi-value num">${formatMoney(m.totalCard)}</div>
      <div class="kpi-sub">${m.totalCash + m.totalCard > 0 ? Math.round((m.totalCard / (m.totalCash + m.totalCard)) * 100) : 0}% tổng thu</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Lượt khách & TB/ngày</div>
      <div class="kpi-value num gold">${m.totalCustomers}</div>
      <div class="kpi-sub">TB/ngày: ${formatMoney(m.avgDaily)} · Tip: ${formatMoney(m.totalTip)}</div>
    </div>
  `;

  const q = (document.getElementById('revenueSearch').value || '').toLowerCase().trim();
  const srcFilter = document.getElementById('revenueSourceFilter').value;
  const rows = m.revenues.filter((r) => {
    if (srcFilter !== 'all' && (r.source || 'manual') !== srcFilter) return false;
    if (q) {
      const hay = `${r.date} ${r.note || ''} ${r.serviceBreakdown || ''}`.toLowerCase();
      return hay.includes(q);
    }
    return true;
  });

  const el = document.getElementById('revenueTableContainer');
  if (rows.length === 0) {
    el.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
        <h4>Chưa có doanh số trong ${formatMonthLabel(selectedMonth)}</h4>
        <p>Anh có thể tự bấm thêm doanh số từng ngày, hoặc gửi ảnh sổ/hóa đơn trong chat để em điền sẵn cho anh.</p>
        <button class="btn btn-primary" onclick="openEntryModal('revenue')">+ Thêm doanh số ngày</button>
      </div>
    `;
    return;
  }

  el.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Ngày</th>
            <th>Thợ</th>
            <th class="text-center">Khách</th>
            <th class="text-right">Tiền mặt</th>
            <th class="text-right">Thẻ / CK</th>
            <th class="text-right">Tip (riêng)</th>
            <th class="text-right">Tổng ngày</th>
            <th>Ghi chú dịch vụ</th>
            <th>Nguồn</th>
            <th class="text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r) => {
            const sumDay = (Number(r.cash) || 0) + (Number(r.card) || 0) + (m.includeTip ? (Number(r.tip) || 0) : 0);
            return `
              <tr>
                <td class="num fw-600">${formatDateVN(r.date)}</td>
                <td><span class="badge badge-blue">${escapeHtml(r.barber || '—')}</span></td>
                <td class="text-center num">${r.customers || 0}</td>
                <td class="text-right num">${formatMoney(r.cash)}</td>
                <td class="text-right num">${formatMoney(r.card)}</td>
                <td class="text-right num text-muted">${formatMoney(r.tip)}</td>
                <td class="text-right num fw-700 text-green">${formatMoney(sumDay)}</td>
                <td>${escapeHtml(r.note || r.serviceBreakdown || '—')}</td>
                <td>${r.source === 'photo' ? '<span class="badge badge-gold">Từ ảnh</span>' : '<span class="badge badge-neutral">Tự nhập</span>'}</td>
                <td class="text-right" style="white-space:nowrap;">
                  <button class="btn btn-ghost btn-sm" onclick="editEntry('revenue','${r.id}')">Sửa</button>
                  <button class="btn btn-ghost btn-sm text-red" onclick="deleteEntry('revenue','${r.id}')">Xóa</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderExpensesView() {
  const m = calcMonth(selectedMonth);
  const recurringSum = round2(m.expenses.filter((e) => e.recurring).reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const variableSum = round2(m.totalExpenses - recurringSum);

  document.getElementById('expenseKpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Tổng chi phí tháng</div>
      <div class="kpi-value num negative">${formatMoney(m.totalExpenses)}</div>
      <div class="kpi-sub">${m.expenses.length} khoản chi</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Chi cố định định kỳ</div>
      <div class="kpi-value num">${formatMoney(recurringSum)}</div>
      <div class="kpi-sub">Thuê nhà, điện nước, thuế...</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Chi phát sinh</div>
      <div class="kpi-value num">${formatMoney(variableSum)}</div>
      <div class="kpi-sub">Vật tư, sáp, sửa chữa...</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Tỷ lệ / Doanh thu</div>
      <div class="kpi-value num gold">${m.totalRevenue > 0 ? Math.round((m.totalExpenses / m.totalRevenue) * 100) + '%' : '—'}</div>
      <div class="kpi-sub">Càng thấp lãi càng cao</div>
    </div>
  `;

  const payerTotals = { shop: 0, manager: 0, partner1: 0, partner2: 0 };
  for (const e of m.expenses) {
    const key = payerTotals[e.paidBy] !== undefined ? e.paidBy : 'shop';
    payerTotals[key] = round2(payerTotals[key] + (Number(e.amount) || 0));
  }
  const p1Label = escapeHtml(state.settings.partner1.name || 'Kiên');
  const p2Label = escapeHtml(state.settings.partner2.name || 'Xô');
  const payerSumEl = document.getElementById('expensePayerSummary');
  if (payerSumEl) {
    payerSumEl.innerHTML = `
      <div class="partner-split-grid" style="grid-template-columns: repeat(4, minmax(0, 1fr));">
        <div class="partner-box" style="padding:11px 13px;">
          <span class="text-muted" style="font-size:11.5px;">Quỹ tiệm chi</span>
          <strong class="num" style="font-size:16px;">${formatMoney(payerTotals.shop)}</strong>
        </div>
        <div class="partner-box" style="padding:11px 13px; border-color:var(--gold-border);">
          <span class="text-gold" style="font-size:11.5px;">Quản lý (Anh) mua hộ</span>
          <strong class="num text-gold" style="font-size:16px;">${formatMoney(payerTotals.manager)}</strong>
        </div>
        <div class="partner-box" style="padding:11px 13px;">
          <span class="text-muted" style="font-size:11.5px;">${p1Label} chi riêng</span>
          <strong class="num" style="font-size:16px;">${formatMoney(payerTotals.partner1)}</strong>
        </div>
        <div class="partner-box" style="padding:11px 13px;">
          <span class="text-muted" style="font-size:11.5px;">${p2Label} chi riêng</span>
          <strong class="num" style="font-size:16px;">${formatMoney(payerTotals.partner2)}</strong>
        </div>
      </div>
    `;
  }

  const q = (document.getElementById('expenseSearch').value || '').toLowerCase().trim();
  const catFilter = document.getElementById('expenseCategoryFilter').value;
  const rows = m.expenses.filter((e) => {
    if (catFilter !== 'all' && e.category !== catFilter) return false;
    if (q) {
      const hay = `${e.title || ''} ${e.note || ''} ${getExpCat(e.category).label} ${getExpPaidByLabel(e.paidBy)}`.toLowerCase();
      return hay.includes(q);
    }
    return true;
  });

  const el = document.getElementById('expenseTableContainer');
  if (rows.length === 0) {
    el.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/></svg>
        <h4>Chưa có chi phí trong ${formatMonthLabel(selectedMonth)}</h4>
        <p>Thêm tiền thuê mặt bằng, điện nước, mua sáp/kéo/dao cạo... hoặc chép nhanh các khoản cố định từ tháng trước.</p>
        <button class="btn btn-primary" onclick="openEntryModal('expense')">+ Thêm chi phí</button>
      </div>
    `;
    return;
  }

  el.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Ngày</th>
            <th>Danh mục</th>
            <th>Nội dung khoản chi</th>
            <th>Người chi</th>
            <th>Thanh toán</th>
            <th class="text-right">Số tiền</th>
            <th>Loại</th>
            <th class="text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((e) => {
            const cat = getExpCat(e.category);
            return `
              <tr>
                <td class="num">${formatDateVN(e.date)}</td>
                <td><span class="badge badge-neutral" style="border-left:3px solid ${cat.color}; border-radius:4px;">${escapeHtml(cat.label)}</span></td>
                <td>
                  <div class="fw-600">${escapeHtml(e.title)}</div>
                  ${e.note ? `<div style="font-size:11.5px; color:var(--text-soft);">${escapeHtml(e.note)}</div>` : ''}
                </td>
                <td>${getExpPaidByBadge(e.paidBy)}</td>
                <td class="text-muted">${PAYMENT_LABELS[e.paymentMethod] || '—'}</td>
                <td class="text-right num fw-700 text-red">${formatMoney(e.amount)}</td>
                <td>
                  ${e.recurring ? '<span class="badge badge-blue">Cố định</span>' : '<span class="badge badge-neutral">Phát sinh</span>'}
                  ${e.source === 'photo' ? ' <span class="badge badge-gold">Từ ảnh</span>' : ''}
                </td>
                <td class="text-right" style="white-space:nowrap;">
                  <button class="btn btn-ghost btn-sm" onclick="editEntry('expense','${e.id}')">Sửa</button>
                  <button class="btn btn-ghost btn-sm text-red" onclick="deleteEntry('expense','${e.id}')">Xóa</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderStartupView() {
  const s = calcStartupStats();
  const p1Name = escapeHtml(state.settings.partner1.name);
  const p2Name = escapeHtml(state.settings.partner2.name);

  document.getElementById('startupKpis').innerHTML = `
    <div class="kpi-card accent-gold">
      <div class="kpi-label">Tổng chi phí đầu vào mở quán</div>
      <div class="kpi-value num gold">${formatMoney(s.totalStartup)}</div>
      <div class="kpi-sub">${s.items.length} hạng mục đầu tư</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${p1Name} đã góp</div>
      <div class="kpi-value num">${formatMoney(s.p1TotalContributed)}</div>
      <div class="kpi-sub">Chi riêng ${formatMoney(s.p1PaidDirect)} + ½ chung ${formatMoney(s.sharedPaid / 2)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${p2Name} đã góp</div>
      <div class="kpi-value num">${formatMoney(s.p2TotalContributed)}</div>
      <div class="kpi-sub">Chi riêng ${formatMoney(s.p2PaidDirect)} + ½ chung ${formatMoney(s.sharedPaid / 2)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Tiến độ hoàn vốn</div>
      <div class="kpi-value num ${s.recoveryPct >= 100 ? 'positive' : ''}">${s.recoveryPct}%</div>
      <div class="kpi-sub">Còn thiếu: ${formatMoney(s.remaining)}</div>
    </div>
  `;

  // Balance / equalization card
  let eqText = 'Hai người hiện đang đóng góp vốn mở quán ngang nhau (50/50).';
  if (s.equalizeAmount > 0.01) {
    eqText = `<strong>${p1Name}</strong> đang ứng trước nhiều hơn. Để cân bằng 50/50, <strong>${p2Name}</strong> cần thanh toán lại cho <strong>${p1Name}</strong>: <strong class="num text-gold">${formatMoney(s.equalizeAmount)}</strong>.`;
  } else if (s.equalizeAmount < -0.01) {
    eqText = `<strong>${p2Name}</strong> đang ứng trước nhiều hơn. Để cân bằng 50/50, <strong>${p1Name}</strong> cần thanh toán lại cho <strong>${p2Name}</strong>: <strong class="num text-gold">${formatMoney(Math.abs(s.equalizeAmount))}</strong>.`;
  }
  document.getElementById('startupBalanceCard').innerHTML = `
    <div class="card-header" style="margin-bottom:8px;">
      <div>
        <h3 class="card-title">Đối soát vốn góp ban đầu (Tách riêng khỏi lãi/lỗ hàng tháng)</h3>
        <div class="card-subtitle">Chi phí đầu vào được theo dõi riêng để không làm sai lệch tiền lãi chia mỗi tháng</div>
      </div>
    </div>
    <div style="font-size:13.5px; margin-bottom:10px;">${eqText}</div>
    <div class="progress-track"><div class="progress-fill" style="width:${s.recoveryPct}%;"></div></div>
    <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-muted);">
      <span>Lãi lũy kế thu hồi: <strong class="num text-green">${formatMoney(Math.max(0, s.cumulativeProfit))}</strong></span>
      <span>Mục tiêu hoàn vốn: <strong class="num">${formatMoney(s.totalStartup)}</strong></span>
    </div>
  `;

  const q = (document.getElementById('startupSearch').value || '').toLowerCase().trim();
  const catFilter = document.getElementById('startupCategoryFilter').value;
  const rows = s.items.filter((i) => {
    if (catFilter !== 'all' && i.category !== catFilter) return false;
    if (q) {
      const hay = `${i.title || ''} ${i.note || ''} ${getCapCat(i.category).label}`.toLowerCase();
      return hay.includes(q);
    }
    return true;
  });

  const el = document.getElementById('startupTableContainer');
  if (rows.length === 0) {
    el.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
        <h4>Chưa có chi phí đầu vào mở quán</h4>
        <p>Lưu toàn bộ tiền cọc nhà, sửa sang, mua ghế cắt tóc, gương, tông đơ, bảng hiệu Boy35 Komárno... tại đây.</p>
        <button class="btn btn-primary" onclick="openEntryModal('startup')">+ Thêm chi phí đầu vào</button>
      </div>
    `;
    return;
  }

  el.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Ngày chi</th>
            <th>Hạng mục</th>
            <th>Nội dung chi</th>
            <th>Ai đóng góp</th>
            <th class="text-right">Số tiền</th>
            <th>Nguồn</th>
            <th class="text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((i) => {
            const cat = getCapCat(i.category);
            const paidLabel = i.paidBy === 'partner1' ? p1Name : (i.paidBy === 'partner2' ? p2Name : 'Chia chung 50/50');
            return `
              <tr>
                <td class="num">${formatDateVN(i.date)}</td>
                <td><span class="badge badge-neutral" style="border-left:3px solid ${cat.color}; border-radius:4px;">${escapeHtml(cat.label)}</span></td>
                <td>
                  <div class="fw-600">${escapeHtml(i.title)}</div>
                  ${i.note ? `<div style="font-size:11.5px; color:var(--text-soft);">${escapeHtml(i.note)}</div>` : ''}
                </td>
                <td>${paidLabel}</td>
                <td class="text-right num fw-700 text-gold">${formatMoney(i.amount)}</td>
                <td>${i.source === 'photo' ? '<span class="badge badge-gold">Từ ảnh</span>' : '<span class="badge badge-neutral">Tự nhập</span>'}</td>
                <td class="text-right" style="white-space:nowrap;">
                  <button class="btn btn-ghost btn-sm" onclick="editEntry('startup','${i.id}')">Sửa</button>
                  <button class="btn btn-ghost btn-sm text-red" onclick="deleteEntry('startup','${i.id}')">Xóa</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderSplitView() {
  const m = calcMonth(selectedMonth);
  const p1Name = escapeHtml(state.settings.partner1.name);
  const p2Name = escapeHtml(state.settings.partner2.name);
  const st = m.settlement;

  document.getElementById('splitContent').innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Bảng chốt lãi/lỗ & chia tiền ${formatMonthLabel(selectedMonth)}</h3>
          <div class="card-subtitle">Tự động lấy tổng doanh thu trừ tổng chi phí hàng tháng rồi chia cho 2 người</div>
        </div>
        <span class="badge ${st.settled ? 'badge-green' : 'badge-amber'}">${st.settled ? '✓ Đã chốt & chia tháng này' : 'Chưa chốt sổ'}</span>
      </div>

      <div class="table-wrap" style="margin-bottom:18px;">
        <table class="table-compact">
          <tbody>
            <tr>
              <td class="fw-600">1. Tổng doanh thu (${m.daysRecorded} ngày, ${m.totalCustomers} khách)</td>
              <td class="text-right num fw-700 text-green" style="white-space:nowrap;">${formatMoney(m.totalRevenue)}</td>
            </tr>
            <tr>
              <td colspan="2" class="text-muted" style="padding-left:20px; font-size:12px;">• Tiền mặt: ${formatMoney(m.totalCash)} · Thẻ/CK: ${formatMoney(m.totalCard)} · Tip: ${formatMoney(m.totalTip)} (${m.includeTip ? 'đã gộp chia' : 'để riêng từng thợ'})</td>
            </tr>
            <tr>
              <td class="fw-600">2. Tổng chi phí tháng (${m.expenses.length} khoản)</td>
              <td class="text-right num fw-700 text-red" style="white-space:nowrap;">− ${formatMoney(m.totalExpenses)}</td>
            </tr>
            <tr style="background:var(--bg-input);">
              <td class="fw-700">= 3. Lợi nhuận ròng (Lãi / Lỗ)</td>
              <td class="text-right num fw-700 ${m.netProfit >= 0 ? 'text-gold' : 'text-red'}" style="font-size:16px; white-space:nowrap;">${formatMoney(m.netProfit, true)}</td>
            </tr>
            ${m.reinvestPct > 0 ? `
              <tr>
                <td class="fw-600">4. Trích lại quỹ tái đầu tư / trả vốn (${m.reinvestPct}%)</td>
                <td class="text-right num" style="white-space:nowrap;">− ${formatMoney(m.reinvestAmount)}</td>
              </tr>
              <tr style="background:var(--bg-input);">
                <td class="fw-700">= 5. Số tiền đem chia cho 2 người</td>
                <td class="text-right num fw-700 text-green" style="white-space:nowrap;">${formatMoney(m.distributable)}</td>
              </tr>
            ` : ''}
          </tbody>
        </table>
      </div>

      <div class="partner-split-grid">
        <div class="partner-box" style="padding:18px;">
          <div class="partner-box-head">
            <span class="partner-name" style="font-size:15px;">${p1Name}</span>
            <span class="partner-pct num">${m.p1Pct}%</span>
          </div>
          <div style="font-size:12.5px; color:var(--text-muted); margin-top:4px;">Phần được chia: <strong class="num">${formatMoney(m.p1Share)}</strong></div>
          <div style="font-size:12.5px; color:var(--text-muted);">Đã tạm ứng trong tháng: <strong class="num">− ${formatMoney(m.p1Advance)}</strong></div>
          <div style="border-top:1px solid var(--border); margin:8px 0;"></div>
          <div style="font-size:12px; color:var(--text-muted);">Thực nhận cuối tháng:</div>
          <div class="partner-amount num ${m.p1NetPayout >= 0 ? 'text-green' : 'text-red'}" style="font-size:26px;">${formatMoney(m.p1NetPayout)}</div>
        </div>

        <div class="partner-box" style="padding:18px;">
          <div class="partner-box-head">
            <span class="partner-name" style="font-size:15px;">${p2Name}</span>
            <span class="partner-pct num">${m.p2Pct}%</span>
          </div>
          <div style="font-size:12.5px; color:var(--text-muted); margin-top:4px;">Phần được chia: <strong class="num">${formatMoney(m.p2Share)}</strong></div>
          <div style="font-size:12.5px; color:var(--text-muted);">Đã tạm ứng trong tháng: <strong class="num">− ${formatMoney(m.p2Advance)}</strong></div>
          <div style="border-top:1px solid var(--border); margin:8px 0;"></div>
          <div style="font-size:12px; color:var(--text-muted);">Thực nhận cuối tháng:</div>
          <div class="partner-amount num ${m.p2NetPayout >= 0 ? 'text-green' : 'text-red'}" style="font-size:26px;">${formatMoney(m.p2NetPayout)}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Ghi nhận tạm ứng & chốt sổ tháng</h3>
          <div class="card-subtitle">Nếu trong tháng ai đã rút tiền trước thì điền vào ô tạm ứng để phần mềm tự trừ ra</div>
        </div>
      </div>
      <form id="settlementForm" class="form-grid">
        <div class="field">
          <label>${p1Name} đã tạm ứng (${escapeHtml(state.settings.currency)})</label>
          <input type="number" step="0.01" class="input num" id="advP1" value="${m.p1Advance}" />
        </div>
        <div class="field">
          <label>${p2Name} đã tạm ứng (${escapeHtml(state.settings.currency)})</label>
          <input type="number" step="0.01" class="input num" id="advP2" value="${m.p2Advance}" />
        </div>
        <div class="field full">
          <label>Ghi chú chốt tháng</label>
          <textarea class="textarea" id="settleNote" placeholder="Ví dụ: Đã chuyển khoản chia lãi ngày 01...">${escapeHtml(st.note || '')}</textarea>
        </div>
        <div class="field full" style="flex-direction:row; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; color:var(--text); font-weight:600;">
            <input type="checkbox" id="settleDone" style="width:17px; height:17px;" ${st.settled ? 'checked' : ''} />
            Đánh dấu đã chốt & chia tiền tháng này
          </label>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn" onclick="switchView('reports')">Xuất báo cáo chia lãi</button>
            <button type="submit" class="btn btn-primary">Lưu chốt tháng</button>
          </div>
        </div>
      </form>
    </div>
  `;

  document.getElementById('settlementForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const sObj = ensureSettlement(selectedMonth);
    sObj.partner1Advance = round2(Number(document.getElementById('advP1').value) || 0);
    sObj.partner2Advance = round2(Number(document.getElementById('advP2').value) || 0);
    sObj.note = document.getElementById('settleNote').value.trim();
    sObj.settled = document.getElementById('settleDone').checked;
    sObj.settledAt = sObj.settled ? new Date().toISOString() : '';
    await saveData();
    renderAll();
    showToast('✅ Đã lưu thông tin chốt & chia lãi tháng!');
  });
}

function renderStaffView() {
  const m = calcMonth(selectedMonth);
  const salaryExpenses = m.expenses.filter((e) => e.category === 'salary');
  const totalSalaryPaid = round2(salaryExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  // Chỉ trừ ứng lương lấy từ tiền mặt quầy (Quỹ tiệm), KHÔNG trừ khoản do Kiên/Xô/Quản lý bỏ tiền riêng trả!
  const salaryCashFromDrawer = round2(
    salaryExpenses
      .filter((e) => e.paymentMethod === 'cash' && (!e.paidBy || e.paidBy === 'shop'))
      .reduce((s, e) => s + (Number(e.amount) || 0), 0)
  );
  const managerPaidCash = round2(
    m.expenses
      .filter((e) => e.paidBy === 'manager' && e.paymentMethod === 'cash')
      .reduce((s, e) => s + (Number(e.amount) || 0), 0)
  );

  const handovers = (state.cashHandovers || [])
    .filter((h) => (h.date || '').startsWith(selectedMonth))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const totalHandedOver = round2(handovers.reduce((s, h) => s + (Number(h.amount) || 0), 0));

  // Đối soát tiền mặt thực tế anh đang cầm: TM thu − ứng lương từ quầy − Quản lý đã chi hộ
  const cashNetToHandover = round2(m.totalCash - salaryCashFromDrawer - managerPaidCash);
  const cashRemainingAfterHandover = round2(cashNetToHandover - totalHandedOver);

  // Per-barber aggregation
  const byBarber = {};
  const defaultBarbers = state.settings.staffList || ['Hoàn'];
  for (const name of defaultBarbers) {
    byBarber[name] = { name, customers: 0, cash: 0, card: 0, tip: 0, days: new Set(), advances: 0 };
  }
  for (const r of m.revenues) {
    const b = (r.barber || defaultBarbers[0] || 'Khác').trim();
    if (!byBarber[b]) byBarber[b] = { name: b, customers: 0, cash: 0, card: 0, tip: 0, days: new Set(), advances: 0 };
    byBarber[b].customers += Number(r.customers) || 0;
    byBarber[b].cash = round2(byBarber[b].cash + (Number(r.cash) || 0));
    byBarber[b].card = round2(byBarber[b].card + (Number(r.card) || 0));
    byBarber[b].tip = round2(byBarber[b].tip + (Number(r.tip) || 0));
    byBarber[b].days.add(r.date);
  }
  for (const e of salaryExpenses) {
    const txt = `${e.title || ''} ${e.note || ''}`.toLowerCase();
    const matched = Object.keys(byBarber).find((name) => txt.includes(name.toLowerCase()));
    const target = matched || defaultBarbers[0];
    if (byBarber[target]) {
      byBarber[target].advances = round2(byBarber[target].advances + (Number(e.amount) || 0));
    }
  }
  const barberRows = Object.values(byBarber);

  const pendingBookings = (state.appointments || []).filter((a) => a.status === 'pending').length;

  document.getElementById('staffKpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Doanh số thợ tháng</div>
      <div class="kpi-value num positive">${formatMoney(m.totalCash + m.totalCard)}</div>
      <div class="kpi-sub">${m.totalCustomers} khách · ${m.daysRecorded} ngày làm</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Tip thợ giữ riêng</div>
      <div class="kpi-value num gold">${formatMoney(m.totalTip)}</div>
      <div class="kpi-sub">Không cộng vào chia lãi 2 chủ</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Đã ứng / trả lương thợ</div>
      <div class="kpi-value num negative">${formatMoney(totalSalaryPaid)}</div>
      <div class="kpi-sub">${salaryExpenses.length} lần ứng/chi trong tháng</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Lịch khách chờ cắt</div>
      <div class="kpi-value num">${pendingBookings}</div>
      <div class="kpi-sub">Đang chờ xử lý</div>
    </div>
  `;

  document.getElementById('staffSummaryContainer').innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Thợ</th>
            <th class="text-center">Ngày làm</th>
            <th class="text-center">Khách</th>
            <th class="text-right">TM thu</th>
            <th class="text-right">CK / Thẻ</th>
            <th class="text-right">Tổng DT</th>
            <th class="text-right">Tip riêng</th>
            <th class="text-right">Đã ứng / lương</th>
          </tr>
        </thead>
        <tbody>
          ${barberRows.map((b) => `
            <tr>
              <td class="fw-700">${escapeHtml(b.name)}</td>
              <td class="text-center num">${b.days.size}</td>
              <td class="text-center num">${b.customers}</td>
              <td class="text-right num">${formatMoney(b.cash)}</td>
              <td class="text-right num">${formatMoney(b.card)}</td>
              <td class="text-right num fw-700 text-green">${formatMoney(b.cash + b.card)}</td>
              <td class="text-right num text-gold">${formatMoney(b.tip)}</td>
              <td class="text-right num text-red">${formatMoney(b.advances)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
    ${salaryExpenses.length > 0 ? `
      <div style="margin-top:12px; font-size:12.5px; color:var(--text-muted);">
        <strong>Chi tiết các lần ứng/trả lương T${Number(selectedMonth.slice(5))}:</strong>
        ${salaryExpenses.map((e) => `<div style="padding:3px 0;">• ${formatDateVN(e.date)} — ${escapeHtml(e.title)}: <strong class="num text-red">${formatMoney(e.amount)}</strong> (${PAYMENT_LABELS[e.paymentMethod] || ''})</div>`).join('')}
      </div>
    ` : ''}
  `;

  document.getElementById('handoverSummaryBar').innerHTML = `
    <div class="partner-split-grid" style="margin-bottom:14px; grid-template-columns: repeat(4, minmax(0, 1fr));">
      <div class="partner-box" style="padding:11px 13px;">
        <span class="text-muted" style="font-size:11.5px;">TM thu tại quán</span>
        <strong class="num text-green" style="font-size:16px;">${formatMoney(m.totalCash)}</strong>
      </div>
      <div class="partner-box" style="padding:11px 13px;">
        <span class="text-muted" style="font-size:11.5px;">Ứng lương từ TM quầy</span>
        <strong class="num text-red" style="font-size:16px;">− ${formatMoney(salaryCashFromDrawer)}</strong>
      </div>
      <div class="partner-box" style="padding:11px 13px;">
        <span class="text-muted" style="font-size:11.5px;">Quản lý (Anh) mua hộ</span>
        <strong class="num text-red" style="font-size:16px;">− ${formatMoney(managerPaidCash)}</strong>
      </div>
      <div class="partner-box" style="padding:11px 13px; border-color:var(--gold-border);">
        <span class="text-gold" style="font-size:11.5px;">TM thực tế cần bàn giao</span>
        <strong class="num text-gold" style="font-size:17px;">${formatMoney(cashNetToHandover)}</strong>
      </div>
    </div>
    <div style="font-size:12px; color:var(--text-soft); margin-bottom:10px;">
      * Ghi chú: Doanh thu CK/Thẻ (${formatMoney(m.totalCard)}) vào thẳng tài khoản ngân hàng. Các khoản ứng/chi do <strong>Kiên / Xô</strong> tự bỏ tiền riêng không trừ vào tiền mặt quầy. Tiền lẻ quỹ Kassa (${formatMoney((m.expenses.find((e) => /kassa/i.test(e.title || '')) || { amount: 50 }).amount)} cố định) giữ riêng ở ngăn kéo.
      ${totalHandedOver > 0 ? `<br/>• Đã ghi chú bàn giao/cầm: <strong class="num">${formatMoney(totalHandedOver)}</strong> · Chênh lệch chưa bàn giao: <strong class="num">${formatMoney(cashRemainingAfterHandover)}</strong>` : ''}
    </div>
  `;

  const hoEl = document.getElementById('handoverTableContainer');
  if (handovers.length === 0) {
    hoEl.innerHTML = `<div class="empty-state" style="padding:18px;"><p style="margin:0;">Chưa có đợt bàn giao tiền mặt nào trong ${formatMonthLabel(selectedMonth)}.</p></div>`;
  } else {
    hoEl.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Ngày</th>
              <th>Đợt đối soát</th>
              <th>Người nhận</th>
              <th class="text-right">Số tiền mặt nhận</th>
              <th>Ghi chú</th>
              <th class="text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            ${handovers.map((h) => `
              <tr>
                <td class="num fw-600">${formatDateVN(h.date)}</td>
                <td>${escapeHtml(h.period || '—')}</td>
                <td><span class="badge badge-gold">${escapeHtml(h.takenBy)}</span></td>
                <td class="text-right num fw-700 text-green">${formatMoney(h.amount)}</td>
                <td>${escapeHtml(h.note || '—')}</td>
                <td class="text-right" style="white-space:nowrap;">
                  <button class="btn btn-ghost btn-sm" onclick="editHandover('${h.id}')">Sửa</button>
                  <button class="btn btn-ghost btn-sm text-red" onclick="deleteHandover('${h.id}')">Xóa</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  const bookings = [...(state.appointments || [])].sort((a, b) => {
    const order = { pending: 0, done: 1, cancelled: 2 };
    return (order[a.status] ?? 9) - (order[b.status] ?? 9);
  });
  const bkEl = document.getElementById('bookingsTableContainer');
  if (bookings.length === 0) {
    bkEl.innerHTML = `<div class="empty-state" style="padding:18px;"><p style="margin:0;">Chưa có lịch hẹn nào. Bấm <strong>+ Thêm khách đặt lịch</strong> để lưu nhanh số điện thoại khách hẹn.</p></div>`;
  } else {
    bkEl.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Ngày / Giờ hẹn</th>
              <th>Số điện thoại</th>
              <th>Thợ</th>
              <th>Ghi chú</th>
              <th>Trạng thái</th>
              <th class="text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            ${bookings.map((a) => {
              const st = BOOKING_STATUS_LABELS[a.status] || BOOKING_STATUS_LABELS.pending;
              const telHref = String(a.phone || '').replace(/[^\d+]/g, '');
              return `
                <tr>
                  <td class="fw-600">${escapeHtml(a.when)}</td>
                  <td class="num"><a href="tel:${telHref}" style="color:var(--gold-light); text-decoration:none; font-weight:600;">${escapeHtml(a.phone)}</a></td>
                  <td>${escapeHtml(a.barber || '—')}</td>
                  <td>${escapeHtml(a.note || '—')}</td>
                  <td><span class="badge ${st.cls}">${st.label}</span></td>
                  <td class="text-right" style="white-space:nowrap;">
                    ${a.status === 'pending' ? `<button class="btn btn-ghost btn-sm text-green" onclick="markBookingDone('${a.id}')">Xong</button>` : ''}
                    <button class="btn btn-ghost btn-sm" onclick="editBooking('${a.id}')">Sửa</button>
                    <button class="btn btn-ghost btn-sm text-red" onclick="deleteBooking('${a.id}')">Xóa</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
}

function buildSummaryText(monthStr) {
  const m = calcMonth(monthStr);
  const s = calcStartupStats();
  const p1 = state.settings.partner1.name;
  const p2 = state.settings.partner2.name;
  const salaryTotal = round2(m.expenses.filter((e) => e.category === 'salary').reduce((sum, e) => sum + (Number(e.amount) || 0), 0));
  const handovers = (state.cashHandovers || []).filter((h) => (h.date || '').startsWith(monthStr));
  const handedTotal = round2(handovers.reduce((sum, h) => sum + (Number(h.amount) || 0), 0));

  const lines = [
    `✂️ BÁO CÁO ${state.settings.shopName.toUpperCase()} — ${formatMonthLabel(monthStr).toUpperCase()}`,
    `─────────────────────────`,
    `💰 Tổng doanh thu: ${formatMoney(m.totalRevenue)}`,
    `   • Tiền mặt (TM): ${formatMoney(m.totalCash)}`,
    `   • Thẻ / CK: ${formatMoney(m.totalCard)}`,
    `   • Tip thợ giữ riêng: ${formatMoney(m.totalTip)}`,
    `   • Số ngày / Khách: ${m.daysRecorded} ngày · ${m.totalCustomers} khách`,
    `📉 Tổng chi phí tháng: ${formatMoney(m.totalExpenses)} (${m.expenses.length} khoản)`,
    `   • Trong đó ứng/lương thợ: ${formatMoney(salaryTotal)}`,
    `📊 LỢI NHUẬN RÒNG: ${formatMoney(m.netProfit, true)}`,
  ];
  if (handedTotal > 0) {
    lines.push(`💵 Đã bàn giao tiền mặt cho chủ: ${formatMoney(handedTotal)}`);
  }
  if (m.reinvestPct > 0) {
    lines.push(`🏦 Trích lại tái đầu tư (${m.reinvestPct}%): ${formatMoney(m.reinvestAmount)}`);
    lines.push(`💵 Số tiền đem chia: ${formatMoney(m.distributable)}`);
  }
  lines.push(
    `─────────────────────────`,
    `👥 CHIA LỢI NHUẬN 2 CHỦ:`,
    `   • ${p1} (${m.p1Pct}%): ${formatMoney(m.p1Share)}${m.p1Advance > 0 ? ` − tạm ứng ${formatMoney(m.p1Advance)} = Thực nhận ${formatMoney(m.p1NetPayout)}` : ''}`,
    `   • ${p2} (${m.p2Pct}%): ${formatMoney(m.p2Share)}${m.p2Advance > 0 ? ` − tạm ứng ${formatMoney(m.p2Advance)} = Thực nhận ${formatMoney(m.p2NetPayout)}` : ''}`,
    `─────────────────────────`,
    `🏠 Vốn đầu vào mở quán: ${formatMoney(s.totalStartup)} (đã hoàn ${s.recoveryPct}%)`,
    `   • ${p1} đã góp: ${formatMoney(s.p1TotalContributed)}`,
    `   • ${p2} đã góp: ${formatMoney(s.p2TotalContributed)}`
  );
  if (m.settlement.settled) lines.push(`✅ Trạng thái: Đã chốt sổ`);
  return lines.join('\n');
}

function renderReportsView() {
  document.getElementById('summaryPreview').textContent = buildSummaryText(selectedMonth);
}

function renderSettingsView() {
  const s = state.settings;
  document.getElementById('setShopName').value = s.shopName || 'Boy35 Komárno';
  document.getElementById('setAddress').value = s.address || '';
  document.getElementById('setCurrency').value = s.currency || '€';
  document.getElementById('setReinvest').value = s.reinvestPercent || 0;
  document.getElementById('setP1Name').value = s.partner1.name || 'Kiên';
  document.getElementById('setP1Share').value = s.partner1.sharePercent ?? 50;
  document.getElementById('setP2Name').value = s.partner2.name || 'Xô';
  document.getElementById('setP2Share').value = s.partner2.sharePercent ?? 50;
  document.getElementById('setStaffList').value = (s.staffList || ['Hoàn']).join(', ');
  document.getElementById('setIncludeTip').checked = Boolean(s.includeTipInSplit);

  // Version & sync info
  const vBadge = `v${APP_VERSION}`;
  const svl = document.getElementById('sidebarVersionLabel');
  const avl = document.getElementById('appVersionLabel');
  const svb = document.getElementById('settingsVersionBadge');
  const dul = document.getElementById('dataUpdatedAtLabel');
  if (svl) svl.textContent = vBadge;
  if (avl) avl.textContent = vBadge;
  if (svb) svb.textContent = vBadge;
  if (dul) dul.textContent = formatDateTimeVN(state.updatedAt);
}

function formatDateTimeVN(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

// ---------- Print A4 Report ----------
function buildPrintReport() {
  const m = calcMonth(selectedMonth);
  const s = calcStartupStats();
  const p1 = escapeHtml(state.settings.partner1.name);
  const p2 = escapeHtml(state.settings.partner2.name);

  document.getElementById('printReport').innerHTML = `
    <div class="pr-header">
      <div class="pr-brand">
        <img src="./icons/icon-192.png" onerror="this.src='./icons/icon.svg'" alt="Boy35" />
        <div>
          <h1>${escapeHtml(state.settings.shopName)}</h1>
          <p>${escapeHtml(state.settings.address || 'Komárno, Slovakia')} — Báo cáo tài chính tiệm tóc</p>
        </div>
      </div>
      <div class="pr-meta">
        <div><strong>Kỳ báo cáo:</strong> ${formatMonthLabel(selectedMonth)}</div>
        <div><strong>Ngày xuất:</strong> ${formatDateVN(getTodayISO())}</div>
        <div><strong>Trạng thái:</strong> ${m.settlement.settled ? 'Đã chốt sổ' : 'Tạm tính'}</div>
      </div>
    </div>

    <div class="pr-kpis">
      <div class="pr-kpi"><span>Tổng doanh thu</span><strong>${formatMoney(m.totalRevenue)}</strong></div>
      <div class="pr-kpi"><span>Tổng chi phí tháng</span><strong>${formatMoney(m.totalExpenses)}</strong></div>
      <div class="pr-kpi"><span>Lợi nhuận ròng</span><strong>${formatMoney(m.netProfit, true)}</strong></div>
      <div class="pr-kpi"><span>Vốn đầu vào (hoàn ${s.recoveryPct}%)</span><strong>${formatMoney(s.totalStartup)}</strong></div>
    </div>

    <div class="pr-section">
      <h2>Chia lợi nhuận 2 người (${m.reinvestPct > 0 ? `đã trích lại ${m.reinvestPct}% = ${formatMoney(m.reinvestAmount)}` : 'chia toàn bộ lợi nhuận ròng'})</h2>
      <div class="pr-split">
        <div class="pr-split-box">
          <div><strong>${p1}</strong> (${m.p1Pct}%)</div>
          <div>Phần được chia: ${formatMoney(m.p1Share)}</div>
          <div>Tạm ứng: − ${formatMoney(m.p1Advance)}</div>
          <div style="font-size:14px; margin-top:4px;"><strong>Thực nhận: ${formatMoney(m.p1NetPayout)}</strong></div>
        </div>
        <div class="pr-split-box">
          <div><strong>${p2}</strong> (${m.p2Pct}%)</div>
          <div>Phần được chia: ${formatMoney(m.p2Share)}</div>
          <div>Tạm ứng: − ${formatMoney(m.p2Advance)}</div>
          <div style="font-size:14px; margin-top:4px;"><strong>Thực nhận: ${formatMoney(m.p2NetPayout)}</strong></div>
        </div>
      </div>
    </div>

    <div class="pr-section">
      <h2>Chi tiết doanh số hàng ngày (${m.revenues.length} dòng)</h2>
      <table class="pr-table">
        <thead>
          <tr><th>Ngày</th><th>Thợ</th><th>Khách</th><th>Tiền mặt</th><th>Thẻ / CK</th><th>Tip riêng</th><th>Tổng ngày</th><th>Ghi chú</th></tr>
        </thead>
        <tbody>
          ${m.revenues.length === 0 ? '<tr><td colspan="8" style="text-align:center;">Không có dữ liệu</td></tr>' :
            [...m.revenues].reverse().map((r) => `
              <tr>
                <td>${formatDateVN(r.date)}</td>
                <td>${escapeHtml(r.barber || '—')}</td>
                <td>${r.customers || 0}</td>
                <td>${formatMoney(r.cash)}</td>
                <td>${formatMoney(r.card)}</td>
                <td>${formatMoney(r.tip)}</td>
                <td><strong>${formatMoney((Number(r.cash) || 0) + (Number(r.card) || 0) + (m.includeTip ? (Number(r.tip) || 0) : 0))}</strong></td>
                <td>${escapeHtml(r.note || '')}</td>
              </tr>
            `).join('')}
        </tbody>
      </table>
    </div>

    <div class="pr-section">
      <h2>Chi tiết chi phí hàng tháng (${m.expenses.length} khoản)</h2>
      <table class="pr-table">
        <thead>
          <tr><th>Ngày</th><th>Danh mục</th><th>Nội dung</th><th>Người chi</th><th>Thanh toán</th><th>Số tiền</th></tr>
        </thead>
        <tbody>
          ${m.expenses.length === 0 ? '<tr><td colspan="6" style="text-align:center;">Không có dữ liệu</td></tr>' :
            [...m.expenses].reverse().map((e) => `
              <tr>
                <td>${formatDateVN(e.date)}</td>
                <td>${escapeHtml(getExpCat(e.category).label)}</td>
                <td>${escapeHtml(e.title)}</td>
                <td>${escapeHtml(getExpPaidByLabel(e.paidBy))}</td>
                <td>${PAYMENT_LABELS[e.paymentMethod] || ''}</td>
                <td><strong>${formatMoney(e.amount)}</strong></td>
              </tr>
            `).join('')}
        </tbody>
      </table>
    </div>

    <div class="pr-signatures">
      <div class="pr-sig">
        <strong>${p1}</strong>
        <div class="pr-sig-line"></div>
        <span style="font-size:10px; color:#666;">Ký và ghi rõ họ tên</span>
      </div>
      <div class="pr-sig">
        <strong>${p2}</strong>
        <div class="pr-sig-line"></div>
        <span style="font-size:10px; color:#666;">Ký và ghi rõ họ tên</span>
      </div>
    </div>
  `;
}

// ---------- CSV / Excel Export ----------
function csvCell(v) {
  const s = String(v ?? '');
  if (/[",\n\r;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 150);
}

function exportMonthlyCsv() {
  const m = calcMonth(selectedMonth);
  const s = calcStartupStats();
  const p1 = state.settings.partner1.name;
  const p2 = state.settings.partner2.name;
  const cur = state.settings.currency;

  const lines = [];
  lines.push([`BÁO CÁO DOANH SỐ & LỢI NHUẬN — ${state.settings.shopName}`].map(csvCell).join(','));
  lines.push(['Kỳ báo cáo', formatMonthLabel(selectedMonth), 'Đơn vị tiền tệ', cur].map(csvCell).join(','));
  lines.push('');
  lines.push(['TỔNG KẾT THÁNG', 'Số tiền'].map(csvCell).join(','));
  lines.push(['Tổng doanh thu tiền mặt', m.totalCash].map(csvCell).join(','));
  lines.push(['Tổng doanh thu thẻ / CK', m.totalCard].map(csvCell).join(','));
  lines.push(['Tổng tiền Tip', m.totalTip].map(csvCell).join(','));
  lines.push(['Tổng doanh thu tính chia', m.totalRevenue].map(csvCell).join(','));
  lines.push(['Tổng chi phí hàng tháng', m.totalExpenses].map(csvCell).join(','));
  lines.push(['Lợi nhuận ròng (Lãi/Lỗ)', m.netProfit].map(csvCell).join(','));
  if (m.reinvestPct > 0) {
    lines.push([`Trích lại tái đầu tư (${m.reinvestPct}%)`, m.reinvestAmount].map(csvCell).join(','));
    lines.push(['Số tiền đem chia 2 người', m.distributable].map(csvCell).join(','));
  }
  lines.push([`${p1} (${m.p1Pct}%) - Phần chia`, m.p1Share].map(csvCell).join(','));
  lines.push([`${p1} - Tạm ứng`, m.p1Advance].map(csvCell).join(','));
  lines.push([`${p1} - Thực nhận`, m.p1NetPayout].map(csvCell).join(','));
  lines.push([`${p2} (${m.p2Pct}%) - Phần chia`, m.p2Share].map(csvCell).join(','));
  lines.push([`${p2} - Tạm ứng`, m.p2Advance].map(csvCell).join(','));
  lines.push([`${p2} - Thực nhận`, m.p2NetPayout].map(csvCell).join(','));
  lines.push('');

  lines.push(['CHI TIẾT DOANH SỐ HÀNG NGÀY'].map(csvCell).join(','));
  lines.push(['Ngày', 'Thợ', 'Số khách', 'Tiền mặt', 'Thẻ / CK', 'Tip riêng', 'Tổng ngày', 'Ghi chú', 'Nguồn'].map(csvCell).join(','));
  for (const r of [...m.revenues].reverse()) {
    const totalDay = (Number(r.cash) || 0) + (Number(r.card) || 0) + (m.includeTip ? (Number(r.tip) || 0) : 0);
    lines.push([r.date, r.barber || '', r.customers || 0, r.cash || 0, r.card || 0, r.tip || 0, totalDay, r.note || '', r.source === 'photo' ? 'Từ ảnh' : 'Tự nhập'].map(csvCell).join(','));
  }
  lines.push('');

  lines.push(['CHI TIẾT CHI PHÍ HÀNG THÁNG'].map(csvCell).join(','));
  lines.push(['Ngày', 'Danh mục', 'Nội dung', 'Người chi', 'Thanh toán', 'Số tiền', 'Cố định', 'Ghi chú'].map(csvCell).join(','));
  for (const e of [...m.expenses].reverse()) {
    lines.push([e.date, getExpCat(e.category).label, e.title, getExpPaidByLabel(e.paidBy), PAYMENT_LABELS[e.paymentMethod] || '', e.amount, e.recurring ? 'Có' : 'Không', e.note || ''].map(csvCell).join(','));
  }
  lines.push('');

  lines.push(['CHI PHÍ ĐẦU VÀO MỞ QUÁN (TỔNG HỢP)'].map(csvCell).join(','));
  lines.push(['Tổng vốn đầu vào', s.totalStartup, `${p1} góp`, s.p1TotalContributed, `${p2} góp`, s.p2TotalContributed, 'Đã hoàn (%)', s.recoveryPct].map(csvCell).join(','));
  lines.push(['Ngày', 'Hạng mục', 'Nội dung', 'Ai chi', 'Số tiền', 'Ghi chú'].map(csvCell).join(','));
  for (const i of [...s.items].reverse()) {
    const who = i.paidBy === 'partner1' ? p1 : (i.paidBy === 'partner2' ? p2 : 'Chia chung');
    lines.push([i.date, getCapCat(i.category).label, i.title, who, i.amount, i.note || ''].map(csvCell).join(','));
  }

  // UTF-8 BOM so Microsoft Excel displays Vietnamese diacritics perfectly
  const bom = '\uFEFF';
  const filename = `Boy35-Komarno-Bao-Cao-${selectedMonth}.csv`;
  downloadBlob(bom + lines.join('\r\n'), filename, 'text/csv;charset=utf-8;');
  showToast(`✅ Đã xuất file ${filename}`);
}

function exportJsonBackup() {
  const filename = `Boy35-Komarno-Backup-${getTodayISO()}.json`;
  downloadBlob(JSON.stringify(state, null, 2), filename, 'application/json;charset=utf-8;');
  showToast(`✅ Đã xuất file sao lưu ${filename}`);
}

// ---------- Navigation ----------
function switchView(viewId) {
  currentView = viewId;
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  const target = document.getElementById(`view-${viewId}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === viewId);
  });
  document.querySelectorAll('.bnav-item[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === viewId);
  });
  document.getElementById('pageTitle').textContent = VIEW_TITLES[viewId] || 'Boy35 Komárno';
  document.getElementById('moreModalBackdrop').classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Modal CRUD ----------
function setEntryTypeTab(type) {
  document.getElementById('entryType').value = type;
  document.querySelectorAll('#entryTypeTabs .tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.type === type);
  });
  document.getElementById('fields-revenue').style.display = type === 'revenue' ? 'grid' : 'none';
  document.getElementById('fields-expense').style.display = type === 'expense' ? 'grid' : 'none';
  document.getElementById('fields-startup').style.display = type === 'startup' ? 'grid' : 'none';
}

function openEntryModal(defaultType = 'revenue', item = null, prefill = null) {
  const modal = document.getElementById('entryModalBackdrop');
  document.getElementById('entryForm').reset();
  document.getElementById('entryId').value = item ? item.id : '';
  document.getElementById('entryTypeTabs').style.display = item ? 'none' : 'inline-flex';
  setEntryTypeTab(defaultType);

  const defaultDate = getTodayISO().startsWith(selectedMonth) ? getTodayISO() : `${selectedMonth}-01`;
  document.getElementById('revDate').value = defaultDate;
  document.getElementById('revBarber').value = (state.settings.staffList && state.settings.staffList[0]) || 'Hoàn';
  document.getElementById('expDate').value = defaultDate;
  document.getElementById('capDate').value = defaultDate;

  if (item) {
    if (defaultType === 'revenue') {
      document.getElementById('entryModalTitle').textContent = 'Sửa doanh số ngày';
      document.getElementById('revDate').value = item.date || defaultDate;
      document.getElementById('revBarber').value = item.barber || '';
      document.getElementById('revCustomers').value = item.customers || '';
      document.getElementById('revCash').value = item.cash ?? '';
      document.getElementById('revCard').value = item.card ?? '';
      document.getElementById('revTip').value = item.tip ?? '';
      document.getElementById('revSource').value = item.source || 'manual';
      document.getElementById('revNote').value = item.note || item.serviceBreakdown || '';
    } else if (defaultType === 'expense') {
      document.getElementById('entryModalTitle').textContent = 'Sửa khoản chi tháng';
      document.getElementById('expDate').value = item.date || defaultDate;
      document.getElementById('expCategory').value = item.category || 'other';
      document.getElementById('expTitle').value = item.title || '';
      document.getElementById('expAmount').value = item.amount ?? '';
      document.getElementById('expPayment').value = item.paymentMethod || 'cash';
      document.getElementById('expPaidBy').value = item.paidBy || 'shop';
      document.getElementById('expSource').value = item.source || 'manual';
      document.getElementById('expRecurring').checked = Boolean(item.recurring);
      document.getElementById('expNote').value = item.note || '';
    } else {
      document.getElementById('entryModalTitle').textContent = 'Sửa chi phí đầu vào';
      document.getElementById('capDate').value = item.date || defaultDate;
      document.getElementById('capCategory').value = item.category || 'other';
      document.getElementById('capTitle').value = item.title || '';
      document.getElementById('capAmount').value = item.amount ?? '';
      document.getElementById('capPaidBy').value = item.paidBy || 'shared';
      document.getElementById('capSource').value = item.source || 'manual';
      document.getElementById('capNote').value = item.note || '';
    }
  } else {
    document.getElementById('entryModalTitle').textContent = 'Nhập nhanh số liệu';
    if (prefill && defaultType === 'expense') {
      if (prefill.category) document.getElementById('expCategory').value = prefill.category;
      if (prefill.title) document.getElementById('expTitle').value = prefill.title;
    }
  }

  modal.classList.add('open');
}

function closeEntryModal() {
  document.getElementById('entryModalBackdrop').classList.remove('open');
}

window.openEntryModal = openEntryModal;
window.switchView = switchView;

window.editEntry = function (type, id) {
  let item = null;
  if (type === 'revenue') item = state.revenues.find((x) => x.id === id);
  if (type === 'expense') item = state.expenses.find((x) => x.id === id);
  if (type === 'startup') item = state.startupCosts.find((x) => x.id === id);
  if (item) openEntryModal(type, item);
};

window.deleteEntry = async function (type, id) {
  if (!confirm('Bạn có chắc muốn xóa mục này?')) return;
  if (type === 'revenue') state.revenues = state.revenues.filter((x) => x.id !== id);
  if (type === 'expense') state.expenses = state.expenses.filter((x) => x.id !== id);
  if (type === 'startup') state.startupCosts = state.startupCosts.filter((x) => x.id !== id);
  await saveData();
  renderAll();
  showToast('🗑️ Đã xóa mục đã chọn.');
};

async function handleEntrySubmit(ev) {
  ev.preventDefault();
  const type = document.getElementById('entryType').value;
  const id = document.getElementById('entryId').value;

  if (type === 'revenue') {
    const date = document.getElementById('revDate').value;
    if (!date) return showToast('Vui lòng chọn ngày!');
    const cash = round2(Number(document.getElementById('revCash').value) || 0);
    const card = round2(Number(document.getElementById('revCard').value) || 0);
    const tip = round2(Number(document.getElementById('revTip').value) || 0);
    if (cash + card + tip <= 0) return showToast('Vui lòng nhập số tiền mặt, thẻ hoặc tip!');
    const record = {
      id: id || uid('rev'),
      date,
      barber: document.getElementById('revBarber').value.trim() || ((state.settings.staffList && state.settings.staffList[0]) || 'Hoàn'),
      cash,
      card,
      tip,
      customers: Math.max(0, Math.round(Number(document.getElementById('revCustomers').value) || 0)),
      note: document.getElementById('revNote').value.trim(),
      source: document.getElementById('revSource').value || 'manual',
      imageRef: ''
    };
    if (id) {
      const idx = state.revenues.findIndex((x) => x.id === id);
      if (idx >= 0) state.revenues[idx] = { ...state.revenues[idx], ...record };
    } else {
      state.revenues.push(record);
    }
    selectedMonth = date.slice(0, 7);
    await saveData();
    closeEntryModal();
    renderAll();
    showToast(id ? '✅ Đã cập nhật doanh số!' : '✅ Đã thêm doanh số ngày!');
  } else if (type === 'expense') {
    const date = document.getElementById('expDate').value || `${selectedMonth}-01`;
    const title = document.getElementById('expTitle').value.trim();
    const amount = round2(Number(document.getElementById('expAmount').value) || 0);
    if (!title) return showToast('Vui lòng nhập nội dung khoản chi!');
    if (amount <= 0) return showToast('Vui lòng nhập số tiền hợp lệ!');
    const record = {
      id: id || uid('exp'),
      date,
      month: date.slice(0, 7),
      category: document.getElementById('expCategory').value || 'other',
      title,
      amount,
      paymentMethod: document.getElementById('expPayment').value || 'cash',
      paidBy: document.getElementById('expPaidBy').value || 'shop',
      recurring: document.getElementById('expRecurring').checked,
      note: document.getElementById('expNote').value.trim(),
      source: document.getElementById('expSource').value || 'manual',
      imageRef: ''
    };
    if (id) {
      const idx = state.expenses.findIndex((x) => x.id === id);
      if (idx >= 0) state.expenses[idx] = { ...state.expenses[idx], ...record };
    } else {
      state.expenses.push(record);
    }
    selectedMonth = record.month;
    await saveData();
    closeEntryModal();
    renderAll();
    showToast(id ? '✅ Đã cập nhật chi phí!' : '✅ Đã thêm chi phí tháng!');
  } else {
    const date = document.getElementById('capDate').value || getTodayISO();
    const title = document.getElementById('capTitle').value.trim();
    const amount = round2(Number(document.getElementById('capAmount').value) || 0);
    if (!title) return showToast('Vui lòng nhập tên hạng mục đầu vào!');
    if (amount <= 0) return showToast('Vui lòng nhập số tiền hợp lệ!');
    const record = {
      id: id || uid('cap'),
      date,
      category: document.getElementById('capCategory').value || 'other',
      title,
      amount,
      paidBy: document.getElementById('capPaidBy').value || 'shared',
      note: document.getElementById('capNote').value.trim(),
      source: document.getElementById('capSource').value || 'manual',
      imageRef: ''
    };
    if (id) {
      const idx = state.startupCosts.findIndex((x) => x.id === id);
      if (idx >= 0) state.startupCosts[idx] = { ...state.startupCosts[idx], ...record };
    } else {
      state.startupCosts.push(record);
    }
    await saveData();
    closeEntryModal();
    renderAll();
    showToast(id ? '✅ Đã cập nhật vốn đầu vào!' : '✅ Đã thêm chi phí đầu vào!');
  }
}

async function copyRecurringExpenses() {
  const prevMonth = shiftMonth(selectedMonth, -1);
  const prevRecurring = state.expenses.filter(
    (e) => ((e.month || (e.date || '').slice(0, 7)) === prevMonth) && e.recurring
  );
  if (prevRecurring.length === 0) {
    showToast(`Không có khoản chi cố định nào ở ${formatMonthLabel(prevMonth)}.`);
    return;
  }
  const existingTitles = new Set(
    state.expenses
      .filter((e) => (e.month || (e.date || '').slice(0, 7)) === selectedMonth)
      .map((e) => e.title.toLowerCase().trim())
  );
  let added = 0;
  for (const e of prevRecurring) {
    if (existingTitles.has(e.title.toLowerCase().trim())) continue;
    state.expenses.push({
      ...e,
      id: uid('exp'),
      date: `${selectedMonth}-01`,
      month: selectedMonth,
      source: 'manual'
    });
    added++;
  }
  if (added === 0) {
    showToast('Các khoản chi cố định tháng trước đã có đủ ở tháng này.');
    return;
  }
  await saveData();
  renderAll();
  showToast(`✅ Đã chép ${added} khoản chi cố định từ ${formatMonthLabel(prevMonth)}!`);
}

async function loadSampleData() {
  if (!confirm('Nạp dữ liệu mẫu để xem thử biểu đồ và bảng chia lãi? (Bạn có thể xóa sạch bất cứ lúc nào trong Cài đặt)')) return;
  const m = selectedMonth;
  const pm = shiftMonth(m, -1);
  state.revenues = [
    { id: uid('rev'), date: `${pm}-12`, cash: 260, card: 140, tip: 22, customers: 18, note: '10 cắt nam, 5 combo, 3 fade', source: 'photo' },
    { id: uid('rev'), date: `${pm}-20`, cash: 310, card: 190, tip: 30, customers: 22, note: 'Cuối tuần đông khách', source: 'photo' },
    { id: uid('rev'), date: `${m}-02`, cash: 240, card: 120, tip: 18, customers: 16, note: 'Cắt tóc nam, Fade', source: 'manual' },
    { id: uid('rev'), date: `${m}-05`, cash: 325, card: 215, tip: 35, customers: 24, note: 'Combo tóc + râu, bán 2 sáp', source: 'photo' },
    { id: uid('rev'), date: `${m}-10`, cash: 290, card: 180, tip: 25, customers: 20, note: 'Uốn / nhuộm 2 khách, còn lại cắt nam', source: 'photo' },
    { id: uid('rev'), date: `${m}-15`, cash: 410, card: 250, tip: 40, customers: 29, note: 'Ngày cao điểm', source: 'photo' }
  ];
  state.expenses = [
    { id: uid('exp'), date: `${pm}-01`, month: pm, category: 'rent', title: 'Tiền thuê mặt bằng Komárno', amount: 650, paymentMethod: 'transfer', recurring: true, note: 'Mẫu', source: 'manual' },
    { id: uid('exp'), date: `${m}-01`, month: m, category: 'rent', title: 'Tiền thuê mặt bằng Komárno', amount: 650, paymentMethod: 'transfer', recurring: true, note: 'Nájom', source: 'manual' },
    { id: uid('exp'), date: `${m}-03`, month: m, category: 'utilities', title: 'Điện, nước, internet, sưởi', amount: 185, paymentMethod: 'transfer', recurring: true, note: '', source: 'photo' },
    { id: uid('exp'), date: `${m}-08`, month: m, category: 'supplies', title: 'Mua sáp, dao cạo, khăn & dầu gội', amount: 142.5, paymentMethod: 'card', recurring: false, note: 'Hóa đơn tiệm vật tư', source: 'photo' }
  ];
  state.startupCosts = [
    { id: uid('cap'), date: `${shiftMonth(m, -2)}-10`, category: 'deposit', title: 'Đặt cọc mặt bằng (2 tháng)', amount: 1300, paidBy: 'shared', note: 'Hợp đồng thuê', source: 'manual' },
    { id: uid('cap'), date: `${shiftMonth(m, -2)}-18`, category: 'furniture', title: '3 ghế barber + gương LED', amount: 2450, paidBy: 'partner1', note: '', source: 'photo' },
    { id: uid('cap'), date: `${shiftMonth(m, -2)}-24`, category: 'renovation', title: 'Sơn sửa & decor tường gạch', amount: 1800, paidBy: 'partner2', note: '', source: 'manual' },
    { id: uid('cap'), date: `${shiftMonth(m, -1)}-02`, category: 'tools', title: 'Tông đơ, kéo, máy sấy chuyên nghiệp', amount: 920, paidBy: 'shared', note: '', source: 'photo' },
    { id: uid('cap'), date: `${shiftMonth(m, -1)}-05`, category: 'signage', title: 'Bảng hiệu Boy35 Komárno', amount: 680, paidBy: 'partner1', note: '', source: 'photo' }
  ];
  await saveData();
  renderAll();
  showToast('✨ Đã nạp dữ liệu mẫu!');
}

// ---------- Populate static category dropdowns ----------
function populateCategorySelects() {
  const expModal = document.getElementById('expCategory');
  const expFilter = document.getElementById('expenseCategoryFilter');
  expModal.innerHTML = EXPENSE_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');
  expFilter.innerHTML = `<option value="all">Tất cả danh mục</option>` + EXPENSE_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');

  const capModal = document.getElementById('capCategory');
  const capFilter = document.getElementById('startupCategoryFilter');
  capModal.innerHTML = STARTUP_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');
  capFilter.innerHTML = `<option value="all">Tất cả hạng mục</option>` + STARTUP_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');
}

// ---------- Wire events ----------
function bindEvents() {
  // Navigation
  document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.querySelectorAll('.bnav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.goto));
  });
  document.getElementById('mobileMoreBtn').addEventListener('click', () => {
    document.getElementById('moreModalBackdrop').classList.add('open');
  });
  document.getElementById('closeMoreModal').addEventListener('click', () => {
    document.getElementById('moreModalBackdrop').classList.remove('open');
  });
  document.querySelectorAll('[data-more-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.moreView));
  });

  // Month picker
  document.getElementById('prevMonthBtn').addEventListener('click', () => {
    selectedMonth = shiftMonth(selectedMonth, -1);
    renderAll();
  });
  document.getElementById('nextMonthBtn').addEventListener('click', () => {
    selectedMonth = shiftMonth(selectedMonth, 1);
    renderAll();
  });

  // Theme toggles
  const toggleTheme = async () => {
    state.settings.theme = state.settings.theme === 'light' ? 'dark' : 'light';
    applyTheme();
    await saveData(true);
    document.getElementById('moreModalBackdrop').classList.remove('open');
  };
  document.getElementById('themeToggleSidebar').addEventListener('click', toggleTheme);
  document.getElementById('themeToggleMobile').addEventListener('click', toggleTheme);

  // Entry modal triggers
  document.getElementById('quickAddBtn').addEventListener('click', () => {
    const def = currentView === 'expenses' ? 'expense' : (currentView === 'startup' ? 'startup' : 'revenue');
    openEntryModal(def);
  });
  document.getElementById('addRevenueBtn').addEventListener('click', () => openEntryModal('revenue'));
  document.getElementById('addExpenseBtn').addEventListener('click', () => openEntryModal('expense'));
  document.getElementById('addStartupBtn').addEventListener('click', () => openEntryModal('startup'));
  document.getElementById('closeEntryModal').addEventListener('click', closeEntryModal);
  document.getElementById('cancelEntryBtn').addEventListener('click', closeEntryModal);
  document.getElementById('entryModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'entryModalBackdrop') closeEntryModal();
  });
  document.getElementById('moreModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'moreModalBackdrop') document.getElementById('moreModalBackdrop').classList.remove('open');
  });

  document.querySelectorAll('#entryTypeTabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => setEntryTypeTab(btn.dataset.type));
  });

  document.getElementById('entryForm').addEventListener('submit', handleEntrySubmit);

  // Quick service tags
  document.querySelectorAll('.quick-tag').forEach((tag) => {
    tag.addEventListener('click', () => {
      const target = document.getElementById(tag.dataset.append);
      const val = target.value.trim();
      target.value = val ? `${val}, ${tag.dataset.text}` : tag.dataset.text;
    });
  });

  // Filters
  document.getElementById('revenueSearch').addEventListener('input', renderRevenueView);
  document.getElementById('revenueSourceFilter').addEventListener('change', renderRevenueView);
  document.getElementById('expenseSearch').addEventListener('input', renderExpensesView);
  document.getElementById('expenseCategoryFilter').addEventListener('change', renderExpensesView);
  document.getElementById('startupSearch').addEventListener('input', renderStartupView);
  document.getElementById('startupCategoryFilter').addEventListener('change', renderStartupView);

  // Copy recurring
  document.getElementById('copyRecurringBtn').addEventListener('click', copyRecurringExpenses);

  // Reports
  document.getElementById('exportCsvBtn').addEventListener('click', exportMonthlyCsv);
  document.getElementById('printReportBtn').addEventListener('click', () => {
    buildPrintReport();
    setTimeout(() => window.print(), 80);
  });
  document.getElementById('copySummaryBtn').addEventListener('click', async () => {
    const text = buildSummaryText(selectedMonth);
    try {
      await navigator.clipboard.writeText(text);
      showToast('📋 Đã sao chép tóm tắt tháng để gửi tin nhắn!');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('📋 Đã sao chép tóm tắt tháng!');
    }
  });
  document.getElementById('exportJsonBtn').addEventListener('click', exportJsonBackup);
  document.getElementById('importJsonBtn').addEventListener('click', () => {
    document.getElementById('importJsonFile').click();
  });
  document.getElementById('importJsonFile').addEventListener('change', (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        state = normalizeData(parsed);
        await saveData();
        applyTheme();
        renderAll();
        showToast('✅ Đã nhập dữ liệu sao lưu thành công!');
      } catch (_) {
        showToast('⚠️ File JSON không hợp lệ.');
      }
      ev.target.value = '';
    };
    reader.readAsText(file, 'utf8');
  });

  // Settings form auto-balance partner %
  const p1ShareInput = document.getElementById('setP1Share');
  const p2ShareInput = document.getElementById('setP2Share');
  p1ShareInput.addEventListener('input', () => {
    const v = Number(p1ShareInput.value);
    if (!Number.isNaN(v) && v >= 0 && v <= 100) p2ShareInput.value = round2(100 - v);
  });

  document.getElementById('settingsForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const p1Pct = Number(document.getElementById('setP1Share').value);
    const p2Pct = Number(document.getElementById('setP2Share').value);
    if (Math.abs(p1Pct + p2Pct - 100) > 0.01) {
      showToast('⚠️ Tổng tỷ lệ chia của 2 người phải bằng 100%!');
      return;
    }
    state.settings.shopName = document.getElementById('setShopName').value.trim() || 'Boy35 Komárno';
    state.settings.address = document.getElementById('setAddress').value.trim();
    state.settings.currency = document.getElementById('setCurrency').value;
    state.settings.reinvestPercent = Math.max(0, Math.min(100, Number(document.getElementById('setReinvest').value) || 0));
    state.settings.partner1.name = document.getElementById('setP1Name').value.trim() || 'Kiên';
    state.settings.partner1.sharePercent = round2(p1Pct);
    state.settings.partner2.name = document.getElementById('setP2Name').value.trim() || 'Xô';
    state.settings.partner2.sharePercent = round2(p2Pct);
    const staffRaw = document.getElementById('setStaffList').value || 'Hoàn';
    state.settings.staffList = staffRaw.split(',').map((x) => x.trim()).filter(Boolean);
    if (state.settings.staffList.length === 0) state.settings.staffList = ['Hoàn'];
    state.settings.includeTipInSplit = document.getElementById('setIncludeTip').checked;
    await saveData();
    applyTheme();
    renderAll();
    showToast('✅ Đã lưu cài đặt Boy35 Komárno!');
  });

  // Data management & update buttons
  document.getElementById('topUpdateBtn').addEventListener('click', () => handleUpdateButtonClick());
  document.getElementById('applyUpdateBtn').addEventListener('click', () => performFullUpdate());
  document.getElementById('dismissUpdateBtn').addEventListener('click', () => {
    if (pendingUpdateInfo) {
      updateDismissedKey = `${pendingUpdateInfo.appVersion}|${pendingUpdateInfo.dataUpdatedAt || ''}`;
    }
    document.getElementById('updateBanner').classList.remove('open', 'show');
  });
  document.getElementById('checkUpdateBtn').addEventListener('click', () => checkForUpdates(true));
  document.getElementById('forceUpdateBtn').addEventListener('click', () => performFullUpdate());
  document.getElementById('reloadFileBtn').addEventListener('click', reloadFromFile);
  document.getElementById('loadSampleBtn').addEventListener('click', loadSampleData);
  document.getElementById('resetDataBtn').addEventListener('click', async () => {
    if (!confirm('Xóa TOÀN BỘ doanh số, chi phí và vốn đầu vào? Hãy xuất sao lưu JSON trước nếu cần!')) return;
    const keepSettings = { ...state.settings };
    state = defaultData();
    state.settings = keepSettings;
    await saveData();
    renderAll();
    showToast('🗑️ Đã xóa sạch toàn bộ dữ liệu số liệu.');
  });

  // Handover & Booking modal events
  document.getElementById('addHandoverBtn').addEventListener('click', () => openHandoverModal());
  document.getElementById('closeHandoverModal').addEventListener('click', () => document.getElementById('handoverModalBackdrop').classList.remove('open'));
  document.getElementById('cancelHandoverBtn').addEventListener('click', () => document.getElementById('handoverModalBackdrop').classList.remove('open'));
  document.getElementById('handoverModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'handoverModalBackdrop') e.target.classList.remove('open');
  });
  document.getElementById('handoverForm').addEventListener('submit', handleHandoverSubmit);

  document.getElementById('addBookingBtn').addEventListener('click', () => openBookingModal());
  document.getElementById('closeBookingModal').addEventListener('click', () => document.getElementById('bookingModalBackdrop').classList.remove('open'));
  document.getElementById('cancelBookingBtn').addEventListener('click', () => document.getElementById('bookingModalBackdrop').classList.remove('open'));
  document.getElementById('bookingModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'bookingModalBackdrop') e.target.classList.remove('open');
  });
  document.getElementById('bookingForm').addEventListener('submit', handleBookingSubmit);
}

// ---------- Handover & Booking CRUD ----------
function openHandoverModal(item = null) {
  document.getElementById('handoverForm').reset();
  document.getElementById('hoId').value = item ? item.id : '';
  document.getElementById('hoDate').value = item ? item.date : getTodayISO();
  document.getElementById('hoPeriod').value = item ? (item.period || '') : '';
  document.getElementById('hoTakenBy').value = item ? (item.takenBy || '') : (state.settings.partner1.name || '');
  document.getElementById('hoAmount').value = item ? item.amount : '';
  document.getElementById('hoNote').value = item ? (item.note || '') : '';
  document.getElementById('handoverModalTitle').textContent = item ? 'Sửa bàn giao tiền mặt' : 'Ghi bàn giao tiền mặt';
  document.getElementById('handoverModalBackdrop').classList.add('open');
}

async function handleHandoverSubmit(ev) {
  ev.preventDefault();
  const id = document.getElementById('hoId').value;
  const rec = {
    id: id || uid('ho'),
    date: document.getElementById('hoDate').value || getTodayISO(),
    period: document.getElementById('hoPeriod').value.trim(),
    takenBy: document.getElementById('hoTakenBy').value.trim() || 'Chủ tiệm',
    amount: round2(Number(document.getElementById('hoAmount').value) || 0),
    note: document.getElementById('hoNote').value.trim(),
    source: 'manual'
  };
  if (rec.amount <= 0) return showToast('Vui lòng nhập số tiền bàn giao!');
  if (!Array.isArray(state.cashHandovers)) state.cashHandovers = [];
  if (id) {
    const idx = state.cashHandovers.findIndex((x) => x.id === id);
    if (idx >= 0) state.cashHandovers[idx] = { ...state.cashHandovers[idx], ...rec };
  } else {
    state.cashHandovers.push(rec);
  }
  await saveData();
  document.getElementById('handoverModalBackdrop').classList.remove('open');
  renderAll();
  showToast('✅ Đã lưu đợt bàn giao tiền mặt!');
}

window.editHandover = (id) => {
  const item = (state.cashHandovers || []).find((x) => x.id === id);
  if (item) openHandoverModal(item);
};

window.deleteHandover = async (id) => {
  if (!confirm('Xóa đợt bàn giao tiền mặt này?')) return;
  state.cashHandovers = (state.cashHandovers || []).filter((x) => x.id !== id);
  await saveData();
  renderAll();
  showToast('🗑️ Đã xóa đợt bàn giao.');
};

function openBookingModal(item = null) {
  document.getElementById('bookingForm').reset();
  document.getElementById('bkId').value = item ? item.id : '';
  document.getElementById('bkWhen').value = item ? (item.when || '') : '';
  document.getElementById('bkPhone').value = item ? (item.phone || '') : '';
  document.getElementById('bkBarber').value = item ? (item.barber || '') : ((state.settings.staffList && state.settings.staffList[0]) || 'Hoàn');
  document.getElementById('bkStatus').value = item ? (item.status || 'pending') : 'pending';
  document.getElementById('bkNote').value = item ? (item.note || '') : '';
  document.getElementById('bookingModalTitle').textContent = item ? 'Sửa lịch hẹn' : 'Thêm khách đặt lịch';
  document.getElementById('bookingModalBackdrop').classList.add('open');
}

async function handleBookingSubmit(ev) {
  ev.preventDefault();
  const id = document.getElementById('bkId').value;
  const rec = {
    id: id || uid('bk'),
    when: document.getElementById('bkWhen').value.trim(),
    phone: document.getElementById('bkPhone').value.trim(),
    barber: document.getElementById('bkBarber').value.trim() || 'Hoàn',
    status: document.getElementById('bkStatus').value || 'pending',
    note: document.getElementById('bkNote').value.trim()
  };
  if (!rec.when || !rec.phone) return showToast('Vui lòng nhập thời gian và số điện thoại!');
  if (!Array.isArray(state.appointments)) state.appointments = [];
  if (id) {
    const idx = state.appointments.findIndex((x) => x.id === id);
    if (idx >= 0) state.appointments[idx] = { ...state.appointments[idx], ...rec };
  } else {
    state.appointments.push(rec);
  }
  await saveData();
  document.getElementById('bookingModalBackdrop').classList.remove('open');
  renderAll();
  showToast('✅ Đã lưu lịch hẹn khách!');
}

window.markBookingDone = async (id) => {
  const item = (state.appointments || []).find((x) => x.id === id);
  if (!item) return;
  item.status = 'done';
  await saveData();
  renderAll();
  showToast('✅ Đã đánh dấu khách cắt xong!');
};

window.editBooking = (id) => {
  const item = (state.appointments || []).find((x) => x.id === id);
  if (item) openBookingModal(item);
};

window.deleteBooking = async (id) => {
  if (!confirm('Xóa lịch hẹn này?')) return;
  state.appointments = (state.appointments || []).filter((x) => x.id !== id);
  await saveData();
  renderAll();
  showToast('🗑️ Đã xóa lịch hẹn.');
};

// ---------- Service Worker & Auto-Update ----------
let swRegistration = null;

function registerSW() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swRegistration = reg;
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (nw) {
            nw.addEventListener('statechange', () => {
              if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdateAvailable({
                  hasNewApp: true,
                  hasNewData: false,
                  appVersion: APP_VERSION,
                  dataUpdatedAt: state.updatedAt,
                  notes: 'Phiên bản giao diện mới đã sẵn sàng để cài đặt.'
                });
              }
            });
          }
        });
      })
      .catch(() => {});
  }
}

function showUpdateAvailable(info) {
  pendingUpdateInfo = info;
  const key = `${info.appVersion}|${info.dataUpdatedAt || ''}`;
  const topBtn = document.getElementById('topUpdateBtn');
  if (topBtn) topBtn.classList.add('has-update');

  const notesEl = document.getElementById('updateNotesLabel');
  if (notesEl && info.notes) {
    notesEl.innerHTML = `<strong>Ghi chú bản mới (v${escapeHtml(info.appVersion)}):</strong> ${escapeHtml(info.notes)}`;
  }

  if (key === updateDismissedKey) return;

  const banner = document.getElementById('updateBanner');
  const titleEl = document.getElementById('updateBannerTitle');
  const descEl = document.getElementById('updateBannerDesc');
  if (!banner || !titleEl || !descEl) return;

  if (info.hasNewApp && info.hasNewData) {
    titleEl.textContent = `Có phiên bản mới (v${info.appVersion}) & số liệu mới!`;
    descEl.textContent = info.notes || 'Bấm "Cập nhật ngay" để nâng cấp phần mềm và nạp số liệu mới nhất.';
  } else if (info.hasNewApp) {
    titleEl.textContent = `Có phiên bản phần mềm mới (v${info.appVersion})!`;
    descEl.textContent = info.notes || 'Bấm "Cập nhật ngay" để nâng cấp ứng dụng.';
  } else if (info.hasNewData) {
    titleEl.textContent = 'Có số liệu mới trong file boy35-data.json!';
    descEl.textContent = `Cập nhật lúc ${formatDateTimeVN(info.dataUpdatedAt)} — bấm "Cập nhật ngay" để đồng bộ.`;
  }
  banner.classList.add('show');
}

async function checkForUpdates(manual = false) {
  const topBtn = document.getElementById('topUpdateBtn');
  if (manual && topBtn) topBtn.classList.add('spinning');

  try {
    let remote = null;
    if (location.protocol.startsWith('http')) {
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) remote = await res.json();
      } catch (_) {}

      if (!remote) {
        try {
          const res2 = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
          if (res2.ok) {
            const meta = await res2.json();
            remote = {
              appVersion: meta.appVersion,
              notes: meta.notes,
              dataUpdatedAt: meta.dataUpdatedAt || meta.updatedAt || null
            };
          }
        } catch (_) {}
      }
    }

    if (swRegistration) {
      swRegistration.update().catch(() => {});
    }

    if (!remote) {
      if (manual) showToast('ℹ️ Đang ở chế độ offline — không thể kiểm tra bản mới qua máy chủ.');
      return null;
    }

    const notesEl = document.getElementById('updateNotesLabel');
    if (notesEl && remote.notes) {
      notesEl.innerHTML = `<strong>Bản hiện hành (v${escapeHtml(remote.appVersion)}):</strong> ${escapeHtml(remote.notes)}`;
    }

    const hasNewApp = Boolean(remote.appVersion && remote.appVersion !== APP_VERSION);
    const remoteTime = remote.dataUpdatedAt ? Date.parse(remote.dataUpdatedAt) : 0;
    const localTime = state.updatedAt ? Date.parse(state.updatedAt) : 0;
    const hasNewData = Boolean(remoteTime && remoteTime > localTime + 1000);

    if (hasNewApp || hasNewData) {
      const info = {
        hasNewApp,
        hasNewData,
        appVersion: remote.appVersion || APP_VERSION,
        dataUpdatedAt: remote.dataUpdatedAt || null,
        notes: remote.notes || ''
      };
      showUpdateAvailable(info);
      if (manual) {
        showToast(hasNewApp ? `✨ Có phiên bản mới v${info.appVersion}!` : '✨ Có số liệu mới từ file đồng bộ!');
      }
      return info;
    } else {
      if (topBtn) topBtn.classList.remove('has-update');
      document.getElementById('updateBanner')?.classList.remove('show');
      if (manual) showToast(`✅ Đang dùng bản mới nhất (v${APP_VERSION}) & số liệu đã đồng bộ!`);
      return null;
    }
  } finally {
    if (manual && topBtn) {
      setTimeout(() => topBtn.classList.remove('spinning'), 350);
    }
  }
}

async function handleUpdateButtonClick() {
  const anyModalOpen = Boolean(document.querySelector('.modal-backdrop.open'));
  if (anyModalOpen) {
    showToast('Vui lòng lưu hoặc đóng biểu mẫu đang mở trước khi cập nhật.');
    return;
  }
  await performFullUpdate();
}

async function performFullUpdate() {
  const topBtn = document.getElementById('topUpdateBtn');
  if (topBtn) topBtn.classList.add('spinning');
  showToast('🔄 Đang tải lại số liệu & phiên bản mới nhất...');

  try {
    // 1) Lấy số liệu mới nhất từ server trước khi tải lại trang
    if (location.protocol.startsWith('http')) {
      try {
        const res = await fetch(`/api/data?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          if (json && json.ok && json.data) {
            state = normalizeData(json.data);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          }
        }
      } catch (_) {}
    }

    // 2) Xóa toàn bộ cache cũ (Cache Storage) để nhận HTML/CSS/JS mới 100%
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }

    // 3) Yêu cầu Service Worker cập nhật / gỡ bản cũ
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' });
      }
      await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
    }
  } catch (_) {}

  // 4) Tải lại trang kèm query phá cache
  const url = new URL(location.href);
  url.searchParams.set('v', String(Date.now()));
  location.replace(url.toString());
}

// ---------- Lock / Login Wiring ----------
function wireLockScreen() {
  const showLockBtns = IS_ENCRYPTED_MODE;
  const sideLock = document.getElementById('lockAppSidebar');
  const mobLock = document.getElementById('lockAppMobile');
  if (sideLock) sideLock.style.display = showLockBtns ? 'inline-flex' : 'none';
  if (mobLock) mobLock.style.display = showLockBtns ? 'inline-flex' : 'none';

  const doLock = () => {
    clearAuthSession();
    state = defaultData();
    document.getElementById('moreModalBackdrop').classList.remove('open');
    document.getElementById('loginPass').value = '';
    showLockScreen('');
    showToast('🔒 Đã khóa phần mềm Boy35 Komárno.');
  };
  if (sideLock) sideLock.addEventListener('click', doLock);
  if (mobLock) mobLock.addEventListener('click', doLock);

  const toggleBtn = document.getElementById('toggleLoginPass');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const inp = document.getElementById('loginPass');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }

  const form = document.getElementById('loginForm');
  if (form) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = document.getElementById('loginSubmitBtn');
      const err = document.getElementById('loginError');
      const user = document.getElementById('loginUser').value.trim();
      const pass = document.getElementById('loginPass').value;
      const remember = document.getElementById('loginRemember').checked;

      err.textContent = '';
      btn.disabled = true;
      btn.textContent = 'Đang giải mã...';
      try {
        const decrypted = await decryptBoy35Data(window.BOY35_ENCRYPTED_DATA, user, pass);
        saveAuthSession(user, pass, remember);
        state = mergeDecryptedWithLocal(decrypted);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        updateSyncBadge();
        applyTheme();
        renderAll();
        hideLockScreen();
        showToast('✅ Đăng nhập thành công Boy35 Komárno!');
        setTimeout(() => checkForUpdates(false), 1000);
      } catch (e) {
        err.textContent = e && e.message && e.message.includes('https')
          ? e.message
          : '❌ Sai tên đăng nhập hoặc mật khẩu / mã khóa!';
      } finally {
        btn.disabled = false;
        btn.textContent = '🔓 Mở khóa phần mềm';
      }
    });
  }
}

// ---------- Boot ----------
(async function boot() {
  // Dọn query ?v=... sau khi cập nhật xong cho gọn thanh địa chỉ
  try {
    const u = new URL(location.href);
    if (u.searchParams.has('v')) {
      u.searchParams.delete('v');
      history.replaceState({}, '', u.pathname + (u.search ? u.search : '') + u.hash);
    }
  } catch (_) {}

  populateCategorySelects();
  bindEvents();
  wireLockScreen();

  if (IS_ENCRYPTED_MODE) {
    updateSyncBadge();
    const saved = getSavedAuth();
    if (saved) {
      try {
        const decrypted = await decryptBoy35Data(window.BOY35_ENCRYPTED_DATA, saved.u, saved.p);
        state = mergeDecryptedWithLocal(decrypted);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        applyTheme();
        renderAll();
        hideLockScreen();
      } catch (_) {
        clearAuthSession();
        showLockScreen('Mã khóa đã thay đổi — vui lòng đăng nhập lại.');
      }
    } else {
      showLockScreen('');
    }
  } else {
    await initData();
    renderAll();
    hideLockScreen();
  }

  registerSW();

  // Tự động kiểm tra bản mới / số liệu mới khi mở app, quay lại tab và mỗi 30 giây
  setTimeout(() => {
    if (!document.body.classList.contains('locked')) checkForUpdates(false);
  }, 1200);
  setInterval(() => {
    if (!document.hidden && !document.body.classList.contains('locked') && !document.querySelector('.modal-backdrop.open')) {
      checkForUpdates(false);
    }
  }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.body.classList.contains('locked') && !document.querySelector('.modal-backdrop.open')) {
      checkForUpdates(false);
    }
  });
})();

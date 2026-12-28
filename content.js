const DEBUG = false; // set to false (or delete the dbg lines) before publishing
function dbg(...args) { if (DEBUG) console.log('Gmail Pinner:', ...args); }

const BAR_ID = 'gp-bar';
const MAX_PINS = 20; // chrome.storage.sync allows ~8KB per key, so keep this modest
const MODES = ['floating', 'above'];
const DEFAULT_MODE = 'floating';

let pins = [];            // [{ id, from, subject, time }]
let mode = DEFAULT_MODE;  // 'floating' | 'above'
let syncTimer = null;
let lastSummary = '';
let pendingNav = null;    // { id, t }  set when we open a pin from the bar
let lastClick = null;     // { id, t }  set when the user clicks an email row
let panelOpen = false;    // floating mode only

// Pins are stored per Google account (key: "pins:<email>"), so two accounts
// open in different tabs never see each other's pins.
let accountKey = null;    // e.g. "me@gmail.com"
let pinsLoaded = false;
let loadingPins = false;
const startedAt = Date.now();

// ---------- icons (Material Design "push pin", Apache 2.0) ----------

const SVG_NS = 'http://www.w3.org/2000/svg';
const PIN_OUTLINE =
  'M14 4v5c0 1.12.37 2.16 1 3H9c.65-.86 1-1.9 1-3V4h4m3-2H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3V4h1c.55 0 1-.45 1-1s-.45-1-1-1z';
const PIN_FILLED =
  'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z';

// Built with DOM methods (not innerHTML) because Gmail enforces Trusted Types
function pinIcon(filled, size) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', filled ? PIN_FILLED : PIN_OUTLINE);
  path.setAttribute('fill', 'currentColor');
  svg.appendChild(path);
  return svg;
}

// ---------- helpers ----------

function normalize(raw) {
  return (Array.isArray(raw) ? raw : []).filter(p => p && p.id);
}

// Anything unrecognized (including the removed "reorder" mode) falls back to the default
function validMode(m) {
  return MODES.includes(m) ? m : DEFAULT_MODE;
}

// Only visible rows. Gmail keeps hidden views in the DOM.
function getRows() {
  const main = document.querySelector('div[role="main"]');
  if (!main) return [];
  return Array.from(main.querySelectorAll('tr.zA')).filter(r => r.offsetParent !== null);
}

function getEmailId(row) {
  const el = row.querySelector('[data-legacy-thread-id]');
  return el ? el.getAttribute('data-legacy-thread-id') : null;
}

function textOf(el) {
  return el ? el.textContent.trim() : '';
}

// Snapshot of what a row looks like, so the bar/panel can show it even when
// the email isn't on the current page.
function getSnapshot(row, id) {
  const msgEl = row.querySelector('[data-legacy-last-message-id]');
  return {
    id,
    msg: (msgEl && msgEl.getAttribute('data-legacy-last-message-id')) || '',
    from: textOf(row.querySelector('.yW')).slice(0, 40),
    subject: textOf(row.querySelector('.bog')).slice(0, 100),
    time: textOf(row.querySelector('.xW')).slice(0, 20),
  };
}

// Inbox list (and its pages), not an open thread
function isInboxList() {
  return /^#inbox(\/p\d+)?(\?.*)?$/.test(location.hash);
}

function pinsStorageKey() {
  return 'pins:' + accountKey;
}

// Work out which Google account this tab is signed into.
// (The /u/0/ number in the URL is not stable, so we use the email address.)
function resolveAccount() {
  // 1. The account button in the top-right: aria-label "Google Account: Name (me@gmail.com)"
  const btn = document.querySelector(
    'a[href*="accounts.google.com/SignOutOptions"], a[aria-label*="Google Account"], button[aria-label*="Google Account"]'
  );
  const label = btn && btn.getAttribute('aria-label');
  const m1 = label && label.match(/\(([^()\s]+@[^()\s]+)\)/);
  if (m1) return m1[1].toLowerCase();

  // 2. The tab title: "Inbox (3) - me@gmail.com - Gmail"
  const m2 = document.title.match(/([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}) - Gmail\s*$/i);
  if (m2) return m2[1].toLowerCase();

  // 3. Last resort after 10s: the account number in the URL
  if (Date.now() - startedAt > 10000) {
    const u = location.pathname.match(/\/mail\/u\/(\d+)/);
    return 'u' + (u ? u[1] : '0');
  }
  return null;
}

// True once we know the account AND have loaded its pins
function accountReady() {
  if (accountKey) return pinsLoaded;
  if (loadingPins) return false;

  const key = resolveAccount();
  if (!key) return false; // page still loading; the observer will try again

  accountKey = key;
  loadingPins = true;
  chrome.storage.sync.get([pinsStorageKey()], (result) => {
    pins = normalize(result[pinsStorageKey()]);
    pinsLoaded = true;
    loadingPins = false;
    dbg('pins loaded for', accountKey, '->', pins.length);
    scheduleSync();
  });
  return false;
}

function persist() {
  chrome.storage.sync.set({ [pinsStorageKey()]: pins }, () => {
    if (chrome.runtime.lastError) {
      console.warn('Gmail Pinner: could not save pins', chrome.runtime.lastError.message);
    }
  });
}

// Small message at the bottom-left, like Gmail's own notifications
let toastTimer = null;
function showToast(text) {
  let toast = document.getElementById('gp-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'gp-toast';
    toast.setAttribute('role', 'status');
    document.body.appendChild(toast);
  }
  toast.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.remove(), 4500);
}

function togglePin(id, row) {
  if (pins.some(p => p.id === id)) {
    pins = pins.filter(p => p.id !== id);
  } else {
    // At the limit: refuse, don't silently delete someone's oldest pin
    if (pins.length >= MAX_PINS) {
      showToast('Pin limit reached (' + MAX_PINS + '). Unpin one to pin another.');
      return;
    }
    const snap = row ? getSnapshot(row, id) : { id, from: '', subject: 'Pinned email', time: '' };
    pins = [snap, ...pins];
  }
  persist();
  syncNow();
}

// ---------- pin button on each row ----------

function appendPin(row) {
  const list = row.querySelector('ul.bqY');
  if (!list) return;

  const id = getEmailId(row);
  const pinned = !!id && pins.some(p => p.id === id);

  let btn = list.querySelector('.my-pin-btn');
  if (!btn) {
    btn = document.createElement('li');
    btn.className = 'bqX my-pin-btn';
    btn.setAttribute('role', 'button');
    list.prepend(btn);

    ['mousedown', 'mouseup'].forEach(type =>
      btn.addEventListener(type, e => e.stopPropagation())
    );

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      // Read the id at click time: Gmail reuses <tr> elements for different emails
      const currentId = getEmailId(row);
      if (currentId) togglePin(currentId, row);
    });
  }

  // Swap the icon only when the state actually changes
  if (btn.dataset.pinned !== String(pinned)) {
    btn.dataset.pinned = String(pinned);
    btn.replaceChildren(pinIcon(pinned, 20));
  }
  btn.classList.toggle('is-on', pinned);
  const label = pinned ? 'Unpin' : 'Pin';
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

// ---------- opening a pinned email ----------
//
// Gmail's address bar uses opaque IDs ("FMfcgz...") that can't be computed from
// the hex thread ID we save. A link built from the hex ID only works while Gmail
// already has that email loaded (e.g. it's on the page you're viewing), which is
// why pins from other pages failed. So we LEARN the real ID: whenever a pinned
// thread gets opened and the address bar shows its real ID, we save it on the pin.

// The thread ID in the address bar, if there is one (e.g. #inbox/FMfcgz...)
function tokenFromHash() {
  const seg = location.hash.replace(/^#/, '').split('?')[0].split('/').pop();
  return /^[A-Za-z]{28,48}$/.test(seg) ? seg : null;
}

function learnToken() {
  if (!pinsLoaded) return;
  const token = tokenFromHash();
  if (!token) return;

  // Which thread did this open? Whichever of our last two actions was most recent.
  const now = Date.now();
  const candidates = [pendingNav, lastClick].filter(c => c && now - c.t < 5000);
  if (candidates.length === 0) return;
  const source = candidates.sort((a, b) => b.t - a.t)[0];

  const pin = pins.find(p => p.id === source.id);
  if (pin && pin.token !== token) {
    pin.token = token;
    persist();
    dbg('learned real URL id for', pin.id);
  }
  if (pendingNav && pendingNav.id === source.id) pendingNav = null;
}

// Did the thread actually open?
function threadOpened(id) {
  if (tokenFromHash()) return true;
  try {
    const decimal = BigInt('0x' + id).toString();
    return !!document.querySelector('[data-thread-perm-id="thread-f:' + decimal + '"]');
  } catch (e) {
    return false;
  }
}

function searchFallback(p) {
  const subject = p.subject.replace(/["\\]/g, ' ').trim();
  dbg('falling back to search for', p.id);
  pendingNav = null;
  location.hash = '#search/' + encodeURIComponent('in:anywhere subject:"' + subject + '"');
}

// Click the real email row, exactly like the user would. Gmail opens it itself,
// so this works for any thread, including ones with many replies.
function clickRow(row) {
  const target = row.querySelector('.bog') || row;
  ['mousedown', 'mouseup', 'click'].forEach((type) => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 }));
  });
}

function openPin(p) {
  const row = getRows().find(r => getEmailId(r) === p.id);
  dbg('opening pin', p.id, '| known real id:', !!p.token, '| row on screen:', !!row);

  pendingNav = { id: p.id, t: Date.now() };

  // 1. We already learned the email's real Gmail URL id
  if (p.token) {
    location.hash = '#inbox/' + p.token;
    return;
  }

  // 2. The email is on screen: click it like a person would
  if (row) {
    clickRow(row);
    return;
  }

  // 3. Not on screen: try a link built from the newest message id in the thread
  //    (a thread's own id isn't enough once it has replies), then fall back to a search.
  location.hash = '#inbox/' + (p.msg || p.id);

  if (p.subject && p.subject !== 'Pinned email') {
    setTimeout(() => {
      if (pendingNav && pendingNav.id === p.id && !threadOpened(p.id)) searchFallback(p);
    }, 2000);
  }
}

// ---------- pinned bar / floating panel ----------

function makeItem(p) {
  const a = document.createElement('a');
  a.className = 'gp-item';
  a.href = '#inbox/' + (p.token || p.id); // used for middle-click / open in new tab
  a.addEventListener('click', (e) => {
    // Let ctrl/cmd/shift/middle-click behave like a normal link
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (mode === 'floating') {
      panelOpen = false;
      renderBar();
    }
    openPin(pins.find(x => x.id === p.id) || p);
  });

  const from = document.createElement('span');
  from.className = 'gp-from';
  from.textContent = p.from || 'Pinned email';

  const subject = document.createElement('span');
  subject.className = 'gp-subject';
  subject.textContent = p.subject || '';

  const time = document.createElement('span');
  time.className = 'gp-time';
  time.textContent = p.time || '';

  // Filled pin = "this is pinned". Clicking it unpins.
  const unpin = document.createElement('button');
  unpin.className = 'gp-unpin';
  unpin.type = 'button';
  unpin.title = 'Unpin';
  unpin.setAttribute('aria-label', 'Unpin');
  unpin.appendChild(pinIcon(true, 18));
  unpin.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    togglePin(p.id, null);
  });

  a.append(from, subject, time, unpin);
  return a;
}

function buildBar(bar) {
  if (mode === 'floating') {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'gp-toggle';
    toggle.append(pinIcon(true, 16), document.createTextNode('Pinned · ' + pins.length));
    toggle.addEventListener('click', () => {
      panelOpen = !panelOpen;
      renderBar();
    });

    const children = [toggle];
    if (panelOpen) {
      const panel = document.createElement('div');
      panel.className = 'gp-panel';
      panel.append(...pins.map(makeItem));
      children.unshift(panel);
    }
    bar.replaceChildren(...children);
  } else {
    const head = document.createElement('div');
    head.className = 'gp-head';
    head.append(pinIcon(true, 14), document.createTextNode('Pinned · ' + pins.length));
    bar.replaceChildren(head, ...pins.map(makeItem));
  }
}

function renderBar() {
  let bar = document.getElementById(BAR_ID);

  const wantBar =
    pins.length > 0 &&
    (mode === 'floating' || isInboxList());

  if (pins.length === 0) panelOpen = false;

  if (!wantBar) {
    if (bar) bar.remove();
    return;
  }

  // Switched modes: throw the old element away and start fresh
  if (bar && bar.dataset.mode !== mode) {
    bar.remove();
    bar = null;
  }

  if (!bar) {
    bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'gp-' + mode;
    bar.dataset.mode = mode;
  }

  if (mode === 'floating') {
    // Lives on <body>, completely outside Gmail's layout
    if (bar.parentElement !== document.body) document.body.appendChild(bar);
  } else {
    // 'above': placed just above Gmail's main area (not inside the list itself)
    const main = document.querySelector('div[role="main"]');
    if (!main) {
      bar.remove();
      return;
    }
    if (bar.nextElementSibling !== main) main.insertAdjacentElement('beforebegin', bar);
  }

  // Only rebuild contents when something actually changed
  const sig = JSON.stringify(pins) + '|' + panelOpen;
  if (bar.dataset.sig !== sig) {
    bar.dataset.sig = sig;
    buildBar(bar);
  }
}

// ---------- light / dark theme ----------
// Gmail's theme is separate from the operating system's, so look at what Gmail
// actually draws: the first solid background behind the email list.
function isDarkTheme() {
  const main = document.querySelector('div[role="main"]') || document.body;
  for (let el = main; el; el = el.parentElement) {
    const n = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || []).map(Number);
    const alpha = n.length > 3 ? n[3] : 1;
    if (n.length >= 3 && alpha > 0.5) {
      return (0.2126 * n[0] + 0.7152 * n[1] + 0.0722 * n[2]) / 255 < 0.45;
    }
  }
  // No solid background found (e.g. a photo theme): judge by the text color instead
  const t = (getComputedStyle(main).color.match(/[\d.]+/g) || []).map(Number);
  return t.length >= 3 && (0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2]) / 255 > 0.6;
}

function applyTheme() {
  const theme = isDarkTheme() ? 'dark' : 'light';
  if (document.documentElement.dataset.gpTheme !== theme) {
    document.documentElement.dataset.gpTheme = theme;
  }
}

// ---------- main sync ----------

function syncNow() {
  if (!accountReady()) return;
  observer.disconnect();
  try {
    applyTheme();
    const rows = getRows();
    let changed = false;

    rows.forEach((row) => {
      const id = getEmailId(row);
      const idx = id ? pins.findIndex(p => p.id === id) : -1;
      row.classList.toggle('is-pinned', idx !== -1);

      // Keep the saved snapshot fresh whenever the real row is on screen
      if (idx !== -1) {
        const snap = getSnapshot(row, id);
        const old = pins[idx];
        if (snap.subject &&
            (snap.from !== old.from || snap.subject !== old.subject ||
             snap.time !== old.time || snap.msg !== old.msg)) {
          pins[idx] = { ...snap, token: old.token };
          changed = true;
        }
      }

      appendPin(row);
    });

    if (changed) persist();
    renderBar();

    const withToolbar = rows.filter(r => r.querySelector('ul.bqY')).length;
    const summary = rows.length + '/' + withToolbar + '/' + document.querySelectorAll('.my-pin-btn').length;
    if (summary !== lastSummary) {
      lastSummary = summary;
      dbg('visible rows:', rows.length, '| rows with ul.bqY:', withToolbar,
          '| pin buttons:', document.querySelectorAll('.my-pin-btn').length);
    }
  } catch (err) {
    console.error('Gmail Pinner sync error:', err);
  } finally {
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

// Gmail fires tons of mutations; run once things settle
function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 150);
}

// ---------- wiring ----------

const observer = new MutationObserver((mutations) => {
  if (mutations.some(m => m.type === 'childList')) scheduleSync();
});

chrome.storage.sync.get(['pinMode'], (result) => {
  mode = validMode(result.pinMode);
  // Pins from older versions weren't tied to an account, so we can't tell
  // which account they belonged to. Clear them.
  chrome.storage.sync.remove('pinnedEmails');
  observer.observe(document.body, { childList: true, subtree: true });
  scheduleSync();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  if (changes.pinMode) mode = validMode(changes.pinMode.newValue);
  if (accountKey && changes[pinsStorageKey()]) {
    pins = normalize(changes[pinsStorageKey()].newValue);
  }
  scheduleSync();
});

window.addEventListener('hashchange', () => {
  learnToken();
  scheduleSync();
});

// Remember which email row the user clicked, so we can learn its real ID
document.addEventListener('click', (e) => {
  const row = e.target && e.target.closest ? e.target.closest('tr.zA') : null;
  const id = row && getEmailId(row);
  if (id) lastClick = { id, t: Date.now() };
}, true);

// Until we know the account, keep retrying. The tab title / account button can
// finish loading AFTER Gmail's last page change, so we can't rely on the
// observer alone. Stops as soon as the account is found.
const accountRetry = setInterval(() => {
  if (accountKey) {
    clearInterval(accountRetry);
    return;
  }
  scheduleSync();
}, 500);
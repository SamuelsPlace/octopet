// debug_log.js — Unified runtime debug logger for Octopus Pet (content, background, offscreen)

(() => {
  const root = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self);
  if (root.PetDebugLog) return;

  const DEV_BUILD = false;
  const DEFAULT_CHANNELS = ['onnx', 'target', 'tabs', 'lair', 'state', 'vocab'];
  const MAX_ENTRIES = 300;

  const TAG_COLORS = {
    onnx: '#38bdf8',
    target: '#facc15',
    tabs: '#a78bfa',
    lair: '#4ade80',
    state: '#f472b6',
    vocab: '#fb923c'
  };

  function detectContext() {
    if (typeof document === 'undefined') return 'bg';
    if (typeof location !== 'undefined' && location.protocol === 'chrome-extension:' && location.pathname.endsWith('offscreen.html')) {
      return 'offscreen';
    }
    return 'content';
  }

  const CTX = detectContext();
  let enabled = false;
  let activeChannels = new Set(DEFAULT_CHANNELS);
  const buffer = [];
  const lastThrottleAt = Object.create(null);

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function pad3(n) { return n < 10 ? '00' + n : (n < 100 ? '0' + n : '' + n); }

  function formatTime(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`;
  }

  function applySettings(res) {
    if (!DEV_BUILD) {
      enabled = false;
      return;
    }
    if (res && typeof res.debugLogEnabled === 'boolean') {
      enabled = res.debugLogEnabled;
    }
    if (res && Array.isArray(res.debugLogChannels)) {
      activeChannels = new Set(res.debugLogChannels.filter((t) => typeof t === 'string'));
    }
  }

  function initStorageSync() {
    if (!DEV_BUILD) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(['debugLogEnabled', 'debugLogChannels'], (res) => {
          if (chrome.runtime && chrome.runtime.lastError) return;
          applySettings(res);
        });
      }
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local') return;
          if (changes.debugLogEnabled) {
            enabled = Boolean(changes.debugLogEnabled.newValue);
          }
          if (changes.debugLogChannels && Array.isArray(changes.debugLogChannels.newValue)) {
            activeChannels = new Set(changes.debugLogChannels.newValue.filter((t) => typeof t === 'string'));
          }
        });
      }
    } catch {
      // Ignore outside extension context
    }
  }

  function petLog(tag, event, data = null, opts = {}) {
    if (!DEV_BUILD || !enabled || !activeChannels.has(tag)) return;

    const throttleMs = opts && opts.throttleMs ? opts.throttleMs : 0;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (throttleMs > 0) {
      const key = `${tag}:${event}`;
      const prev = lastThrottleAt[key];
      if (prev !== undefined && nowPerf - prev < throttleMs) return;
      lastThrottleAt[key] = nowPerf;
    }

    const ts = Date.now();
    const entry = {
      ts,
      time: formatTime(ts),
      ctx: CTX,
      tag,
      event,
      data: data === undefined ? null : data
    };

    buffer.push(entry);
    if (buffer.length > MAX_ENTRIES) {
      buffer.shift();
    }

    const color = TAG_COLORS[tag] || '#94a3b8';
    const header = `%c[Pet][${CTX}][${tag}] ${event}`;
    const style = `color:${color};font-weight:600`;
    if (entry.data !== null) {
      if (typeof console.groupCollapsed === 'function') {
        console.groupCollapsed(header, style);
        console.log(entry.data);
        console.groupEnd();
      } else {
        console.log(header, style, entry.data);
      }
    } else {
      console.log(header, style);
    }
  }

  const helper = {
    on() {
      if (!DEV_BUILD) return false;
      enabled = true;
      try { chrome.storage.local.set({ debugLogEnabled: true }); } catch {}
      return true;
    },
    off() {
      enabled = false;
      try { chrome.storage.local.set({ debugLogEnabled: false }); } catch {}
      return false;
    },
    only(...tags) {
      if (!DEV_BUILD) return [];
      const list = tags.flat().filter((t) => typeof t === 'string' && t.length > 0);
      activeChannels = new Set(list);
      try { chrome.storage.local.set({ debugLogChannels: list }); } catch {}
      return list;
    },
    all() {
      if (!DEV_BUILD) return [];
      activeChannels = new Set(DEFAULT_CHANNELS);
      try { chrome.storage.local.set({ debugLogChannels: [...DEFAULT_CHANNELS] }); } catch {}
      return [...DEFAULT_CHANNELS];
    },
    dump(lastN = 100) {
      const slice = buffer.slice(-Math.max(1, lastN));
      if (slice.length > 0 && typeof console.table === 'function') {
        console.table(slice.map((e) => ({ time: e.time, ctx: e.ctx, tag: e.tag, event: e.event })));
      }
      return slice;
    },
    copy(lastN = 150) {
      const slice = buffer.slice(-Math.max(1, lastN));
      const json = JSON.stringify(slice, null, 2);
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(json).catch(() => {});
        }
      } catch {}
      return json;
    },
    clear() {
      buffer.length = 0;
    },
    status() {
      return {
        devBuild: DEV_BUILD,
        enabled,
        ctx: CTX,
        channels: Array.from(activeChannels),
        buffered: buffer.length
      };
    }
  };

  initStorageSync();

  const api = {
    DEV_BUILD,
    DEFAULT_CHANNELS,
    log: petLog,
    helper
  };

  root.PetDebugLog = api;
  root.petLog = petLog;
  if (DEV_BUILD) {
    root.__petDebug = helper;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();

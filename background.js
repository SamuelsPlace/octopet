// background.js — Single source of truth for the Octopus Pet
importScripts('debug_log.js');

const VALID_MOODS = new Set(['спокойное', 'игривое', 'ленивое', 'подозрительное']);

const PRESET_TEMPERAMENTS = {
  balanced: { label: 'Базовый', tier: 'free', temperament: { klepto: 0.5, mischief: 0.5, caution: 0.5 } },
  klepto: { label: 'Клептоман', tier: 'free', temperament: { klepto: 0.92, mischief: 0.45, caution: 0.25 } },
  gremlin: { label: 'Гремлин', tier: 'free', temperament: { klepto: 0.55, mischief: 0.92, caution: 0.15 } },
  shy: { label: 'Тихоня', tier: 'free', temperament: { klepto: 0.2, mischief: 0.2, caution: 0.9 } }
};

const VALID_ACCESSORIES = new Set(['none', 'glasses', 'crown', 'headphones', 'tophat']);

function normalizePhase(p) {
  const now = Date.now();
  if (p && (p.kind === 'archetype' || p.kind === 'word') && typeof p.target === 'string' && typeof p.label === 'string' && Number.isFinite(p.until) && p.until > now) {
    return { kind: p.kind, target: p.target, label: p.label, until: p.until };
  }
  return null;
}

function normalizePresetId(id) {
  return id && PRESET_TEMPERAMENTS[id] ? id : 'balanced';
}

function normalizeAccessoryId(id) {
  return id && VALID_ACCESSORIES.has(id) ? id : 'none';
}

function normalizeMood(m) {
  const now = Date.now();
  if (m && typeof m.name === 'string' && VALID_MOODS.has(m.name) && Number.isFinite(m.until) && m.until > now) {
    return { name: m.name, until: m.until };
  }
  return { name: 'спокойное', until: now + 90000 };
}

const DEFAULT_PET = {
  tabId: null,
  tabIndex: 0,
  state: 'гуляет',
  hunger: 0.4,
  moisture: 0.7,
  boredom: 0.3,
  trust: 0.1,
  fear: 0,
  hue: 12,
  yNorm: 0.7,
  carrying: false,
  pendingReturnAt: 0,
  nextWanderAt: 0,
  mood: { name: 'спокойное', until: 0 },
  phase: null,
  presetId: 'balanced',
  accessoryId: 'none',
  temperament: { klepto: 0.5, mischief: 0.5, caution: 0.5 }
};

const ALARM_RETURN = 'octopus_pending_return';
const ALARM_WANDER = 'octopus_autonomous_wander';

let pet = { ...DEFAULT_PET, mood: normalizeMood(null) };
let disabledHosts = new Set();
let showVision = false;
let hydratePromise = null;
let pendingMoveTimer = null;
let pendingDelayedTimer = null;
let pendingExitTimer = null;

function ensureHydrated() {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const localRes = await chrome.storage.local.get(['disabledHosts', 'showVision', 'petPreset', 'petAccessory']);
      if (Array.isArray(localRes.disabledHosts)) {
        disabledHosts = new Set(localRes.disabledHosts);
      }
      if (typeof localRes.showVision === 'boolean') {
        showVision = localRes.showVision;
      } else {
        showVision = false;
      }
      pet.presetId = normalizePresetId(localRes.petPreset);
      pet.accessoryId = normalizeAccessoryId(localRes.petAccessory);
      pet.temperament = { ...PRESET_TEMPERAMENTS[pet.presetId].temperament };
    } catch {
      // Ignore storage errors
    }

    try {
      if (chrome.storage.session) {
        const sessionRes = await chrome.storage.session.get(['pet']);
        if (sessionRes && sessionRes.pet) {
          pet = {
            ...DEFAULT_PET,
            ...sessionRes.pet,
            presetId: pet.presetId,
            accessoryId: pet.accessoryId,
            temperament: { ...PRESET_TEMPERAMENTS[pet.presetId].temperament },
            mood: normalizeMood(sessionRes.pet.mood),
            phase: normalizePhase(sessionRes.pet.phase)
          };
        }
      }
    } catch {
      // Ignore session storage errors
    }

    try {
      if (chrome.alarms) {
        chrome.alarms.get(ALARM_WANDER, (alarm) => {
          if (!alarm) {
            chrome.alarms.create(ALARM_WANDER, { periodInMinutes: 1 });
          }
        });
      }
    } catch {
      // Ignore alarms errors
    }
  })();
  return hydratePromise;
}

function savePetSession() {
  if (!chrome.storage.session) return;
  chrome.storage.session.set({ pet: { ...pet } }).catch(() => {});
}

function saveDisabledHosts() {
  chrome.storage.local.set({ disabledHosts: Array.from(disabledHosts) }).catch(() => {});
}

function getHostname(url) {
  try {
    if (!url || !url.startsWith('http')) return null;
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function isTabAllowed(tab) {
  if (!tab || !tab.url) return false;
  if (!tab.url.startsWith('http://') && !tab.url.startsWith('https://')) return false;
  const host = getHostname(tab.url);
  return host ? !disabledHosts.has(host) : false;
}

function safeSendMessage(tabId, message) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, message).catch(() => {
    // Tab might not have content script loaded (e.g. chrome:// or still loading)
  });
}

function getPetSnapshot() {
  return {
    state: pet.state,
    hunger: pet.hunger,
    moisture: pet.moisture,
    boredom: pet.boredom,
    trust: pet.trust,
    fear: pet.fear,
    hue: pet.hue,
    yNorm: Number.isFinite(pet.yNorm) ? Math.min(0.85, Math.max(0.2, pet.yNorm)) : 0.7,
    mood: normalizeMood(pet.mood),
    phase: normalizePhase(pet.phase),
    presetId: normalizePresetId(pet.presetId),
    accessoryId: normalizeAccessoryId(pet.accessoryId),
    temperament: pet.temperament || { ...PRESET_TEMPERAMENTS.balanced.temperament }
  };
}

const CONTENT_SCRIPTS = [
  'debug_log.js',
  'archetypes.js',
  'vocab.js',
  'sensors.js',
  'world_rules.js',
  'onnx_brain.js',
  'world_actions.js',
  'objects.js',
  'activities.js',
  'brain.js',
  'body.js',
  'content.js'
];

let offscreenCreating = null;

async function ensureOffscreenDocument() {
  try {
    if (chrome.runtime.getContexts) {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL('offscreen.html')]
      });
      if (contexts.length > 0) return true;
    } else if (chrome.offscreen && chrome.offscreen.hasDocument) {
      if (await chrome.offscreen.hasDocument()) return true;
    }

    if (offscreenCreating) {
      await offscreenCreating;
      return true;
    }

    offscreenCreating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run local ONNX Runtime Web inference for pet_brain_v2.onnx'
    });
    await offscreenCreating;
    return true;
  } catch (err) {
    if (typeof petLog === 'function') {
      petLog('onnx', 'init_error', { error: (err && err.message) || String(err), stage: 'offscreen_create' });
    }
    return false;
  } finally {
    offscreenCreating = null;
  }
}

async function movePetToTab(newTab, entry = 'home') {
  if (!newTab || !isTabAllowed(newTab)) return false;
  const oldTabId = pet.tabId;
  const payload = {
    type: 'PET_ENTER',
    entry,
    petState: getPetSnapshot(),
    showVision
  };

  let entered = false;
  try {
    const res = await chrome.tabs.sendMessage(newTab.id, payload);
    entered = Boolean(res && res.ok);
  } catch {
    entered = false;
  }

  if (!entered) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: newTab.id },
        files: CONTENT_SCRIPTS
      });
      const res = await chrome.tabs.sendMessage(newTab.id, payload);
      entered = Boolean(res && res.ok);
    } catch {
      entered = false;
    }
  }

  if (!entered) return false;

  if (oldTabId !== null && oldTabId !== newTab.id) {
    safeSendMessage(oldTabId, { type: 'PET_LEAVE' });
  }
  pet.tabId = newTab.id;
  pet.tabIndex = newTab.index;
  savePetSession();
  return true;
}

function clearPendingTransitionTimers(clearReturn = true) {
  if (pendingMoveTimer) {
    clearTimeout(pendingMoveTimer);
    pendingMoveTimer = null;
  }
  if (pendingDelayedTimer) {
    clearTimeout(pendingDelayedTimer);
    pendingDelayedTimer = null;
  }
  if (pendingExitTimer) {
    clearTimeout(pendingExitTimer);
    pendingExitTimer = null;
  }
  if (clearReturn) {
    pet.pendingReturnAt = 0;
    try {
      chrome.alarms?.clear(ALARM_RETURN);
    } catch {}
  }
}

function computeTransitionDelayMs() {
  const moodName = pet.mood && pet.mood.name;
  if (moodName === 'игривое') return 1500 + Math.random() * 800;
  if (moodName === 'ленивое' || moodName === 'подозрительное') return 2500 + Math.random() * 1000;
  return 1800 + Math.random() * 1000;
}

function scheduleDelayedReturn(delayMs) {
  if (pendingDelayedTimer) {
    clearTimeout(pendingDelayedTimer);
    pendingDelayedTimer = null;
  }
  pet.pendingReturnAt = Date.now() + delayMs;
  savePetSession();
  try {
    chrome.alarms?.create(ALARM_RETURN, { delayInMinutes: Math.max(0.25, delayMs / 60000) });
  } catch {}
  pendingDelayedTimer = setTimeout(() => {
    pendingDelayedTimer = null;
    handlePendingReturn();
  }, delayMs);
}

async function handlePendingReturn() {
  await ensureHydrated();
  if (!pet.pendingReturnAt || Date.now() < pet.pendingReturnAt - 200) return;
  pet.pendingReturnAt = 0;
  try { chrome.alarms?.clear(ALARM_RETURN); } catch {}
  savePetSession();

  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !isTabAllowed(activeTab) || activeTab.id === pet.tabId) return;
    if (pet.state === 'спит' || pet.state === 'обиделся') return;

    let oldTab = null;
    if (pet.tabId !== null) {
      try { oldTab = await chrome.tabs.get(pet.tabId); } catch { oldTab = null; }
    }
    const exitSide = oldTab ? (activeTab.index > oldTab.index ? 'right' : 'left') : 'right';
    const entry = oldTab ? (activeTab.index > oldTab.index ? 'left' : 'right') : 'emergency';

    if (typeof petLog === 'function') {
      petLog('tabs', 'tab_roam', { phase: 'return', fromTabId: pet.tabId, toTabId: activeTab.id, entry });
    }
    if (oldTab) {
      safeSendMessage(oldTab.id, { type: 'PET_EXIT', side: exitSide });
    }
    if (pendingExitTimer) clearTimeout(pendingExitTimer);
    pendingExitTimer = setTimeout(async () => {
      pendingExitTimer = null;
      await movePetToTab(activeTab, entry);
    }, oldTab ? 950 : 0);
  } catch {
    // Ignore errors
  }
}

async function executeMoveToActiveTab(allowLazySkip = true) {
  await ensureHydrated();
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !isTabAllowed(activeTab)) {
      if (activeTab && typeof petLog === 'function') {
        petLog('tabs', 'tab_skip', { reason: 'site_disabled', toTabId: activeTab.id });
      }
      return;
    }
    if (pet.tabId === activeTab.id) {
      clearPendingTransitionTimers(true);
      savePetSession();
      return;
    }

    let oldTab = null;
    if (pet.tabId !== null) {
      try { oldTab = await chrome.tabs.get(pet.tabId); } catch { oldTab = null; }
    }

    if (oldTab && (pet.state === 'спит' || pet.state === 'обиделся')) {
      if (typeof petLog === 'function') {
        petLog('tabs', 'tab_skip', {
          reason: pet.state === 'спит' ? 'sleeping' : 'sulking',
          fromTabId: pet.tabId,
          toTabId: activeTab.id
        });
      }
      return;
    }
    if (!oldTab && (pet.state === 'спит' || pet.state === 'обиделся')) {
      pet.state = 'гуляет';
    }

    const moodName = pet.mood && pet.mood.name;
    if (allowLazySkip && oldTab && (moodName === 'ленивое' || moodName === 'подозрительное') && Math.random() < 0.35) {
      const delayMs = 15000 + Math.random() * 15000;
      if (typeof petLog === 'function') {
        petLog('tabs', 'tab_skip', {
          reason: 'mood_delay',
          mood: moodName,
          fromTabId: pet.tabId,
          toTabId: activeTab.id,
          delayMs: Math.round(delayMs)
        });
      }
      scheduleDelayedReturn(delayMs);
      return;
    }

    clearPendingTransitionTimers(true);
    let entry = 'home';
    if (oldTab) {
      entry = activeTab.index > oldTab.index ? 'left' : 'right';
    } else if (pet.tabId !== null) {
      entry = 'emergency';
    }
    await movePetToTab(activeTab, entry);
  } catch {
    // Ignore errors
  }
}

function scheduleTransitionToTab(toTab = null) {
  if (pendingMoveTimer) {
    clearTimeout(pendingMoveTimer);
    pendingMoveTimer = null;
    if (typeof petLog === 'function') {
      petLog('tabs', 'tab_skip', { reason: 'replaced_by_newer_tab', toTabId: toTab ? toTab.id : null });
    }
  }
  const delay = computeTransitionDelayMs();
  if (typeof petLog === 'function') {
    const entry = toTab && pet.tabId !== null ? (toTab.index > pet.tabIndex ? 'left' : 'right') : 'home';
    petLog('tabs', 'tab_schedule', {
      fromTabId: pet.tabId,
      toTabId: toTab ? toTab.id : null,
      delayMs: Math.round(delay),
      entry,
      mood: pet.mood ? pet.mood.name : 'спокойное'
    });
  }
  pendingMoveTimer = setTimeout(() => {
    pendingMoveTimer = null;
    executeMoveToActiveTab(true);
  }, delay);
}

async function tryAutonomousWander() {
  await ensureHydrated();
  if (pet.tabId === null || pet.state !== 'гуляет' || pet.carrying || pet.boredom <= 0.72 || pet.fear >= 0.15) {
    return;
  }
  if (pet.pendingReturnAt || pendingMoveTimer || pendingDelayedTimer || pendingExitTimer) {
    return;
  }

  const now = Date.now();
  if (!pet.nextWanderAt) {
    pet.nextWanderAt = now + 180000 + Math.random() * 120000;
    savePetSession();
    return;
  }
  if (now < pet.nextWanderAt) return;

  try {
    const currentTab = await chrome.tabs.get(pet.tabId);
    const windowTabs = await chrome.tabs.query({ windowId: currentTab.windowId });
    const others = windowTabs.filter((t) => t.id !== pet.tabId && isTabAllowed(t));
    if (others.length === 0) {
      pet.nextWanderAt = now + 60000;
      savePetSession();
      return;
    }

    const destTab = others[Math.floor(Math.random() * others.length)];
    const exitSide = destTab.index > currentTab.index ? 'right' : 'left';
    const destEntry = destTab.index > currentTab.index ? 'left' : 'right';

    pet.nextWanderAt = now + 180000 + Math.random() * 120000;
    savePetSession();

    if (typeof petLog === 'function') {
      petLog('tabs', 'tab_roam', { phase: 'start', fromTabId: currentTab.id, toTabId: destTab.id, entry: destEntry });
    }

    try {
      await chrome.tabs.sendMessage(currentTab.id, { type: 'PET_EXIT', side: exitSide });
    } catch {}

    if (pendingExitTimer) clearTimeout(pendingExitTimer);
    pendingExitTimer = setTimeout(async () => {
      pendingExitTimer = null;
      const moved = await movePetToTab(destTab, destEntry);
      if (moved) {
        scheduleDelayedReturn(15000 + Math.random() * 20000);
      }
    }, 1000);
  } catch {
    // Ignore errors
  }
}

// Tab activated: debounced pet transition (1.5-3.5s)
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  await ensureHydrated();
  try {
    const newTab = await chrome.tabs.get(activeInfo.tabId);
    if (!isTabAllowed(newTab)) return;

    if (pet.tabId === newTab.id) {
      clearPendingTransitionTimers(true);
      savePetSession();
      return;
    }

    if (pet.pendingReturnAt && Date.now() >= pet.pendingReturnAt) {
      await handlePendingReturn();
      return;
    }

    scheduleTransitionToTab(newTab);
  } catch {
    // Ignore errors if tab disappeared
  }
});

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_RETURN) {
      handlePendingReturn();
    } else if (alarm.name === ALARM_WANDER) {
      tryAutonomousWander();
    }
  });
}

// Tab closed: emergency appear on current active tab if pet was there
chrome.tabs.onRemoved.addListener(async (closedTabId) => {
  await ensureHydrated();
  if (pet.tabId !== closedTabId) return;

  pet.tabId = null;
  if (pet.state === 'спит') {
    pet.state = 'гуляет';
  }
  savePetSession();

  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab && isTabAllowed(activeTab)) {
      await movePetToTab(activeTab, 'emergency');
    }
  } catch {
    // Ignore
  }
});

// Listen for messages from content scripts and popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'CONTENT_READY' && sender.tab) {
    (async () => {
      await ensureHydrated();
      const tab = sender.tab;
      if (!isTabAllowed(tab)) {
        sendResponse({ active: false });
        return;
      }

      if (pet.tabId === tab.id) {
        sendResponse({ active: true, entry: 'home', petState: getPetSnapshot(), showVision });
        return;
      }

      let oldTabExists = false;
      if (pet.tabId !== null) {
        try {
          await chrome.tabs.get(pet.tabId);
          oldTabExists = true;
        } catch {
          oldTabExists = false;
        }
      }

      if (oldTabExists) {
        // Never teleport instantaneously while pet already lives on another open tab
        sendResponse({ active: false });
        if (tab.active && pet.state !== 'спит' && pet.state !== 'обиделся') {
          scheduleTransitionToTab();
        }
      } else if (tab.active) {
        if (pet.tabId !== null && (pet.state === 'спит' || pet.state === 'обиделся')) {
          pet.state = 'гуляет';
        }
        const entry = pet.tabId === null ? 'home' : 'emergency';
        pet.tabId = tab.id;
        pet.tabIndex = tab.index;
        savePetSession();
        sendResponse({ active: true, entry, petState: getPetSnapshot(), showVision });
      } else {
        sendResponse({ active: false });
      }
    })();
    return true;
  }

  if (msg.type === 'SYNC_STATE' && sender.tab) {
    (async () => {
      await ensureHydrated();
      if (sender.tab.id !== pet.tabId) return;
      const s = msg.petState;
      if (s) {
        pet.state = s.state ?? pet.state;
        pet.hunger = s.hunger ?? pet.hunger;
        pet.moisture = s.moisture ?? pet.moisture;
        pet.boredom = s.boredom ?? pet.boredom;
        pet.trust = s.trust ?? pet.trust;
        pet.fear = s.fear ?? pet.fear;
        pet.hue = s.hue ?? pet.hue;
        if (Number.isFinite(s.yNorm)) {
          pet.yNorm = Math.min(0.85, Math.max(0.2, s.yNorm));
        }
        if (typeof s.carrying === 'boolean') {
          pet.carrying = s.carrying;
        }
        if (s.mood) {
          pet.mood = normalizeMood(s.mood);
        }
        if ('phase' in s) {
          pet.phase = normalizePhase(s.phase);
        }
        savePetSession();
        if (pet.state === 'гуляет' && pet.boredom > 0.72) {
          tryAutonomousWander();
        }
      }
    })();
    return false;
  }

  if (msg.type === 'GET_STATUS') {
    (async () => {
      await ensureHydrated();
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0] || null;
      const host = currentTab ? getHostname(currentTab.url) : null;
      const isSiteDisabled = host ? disabledHosts.has(host) : false;

      let localData = {};
      try {
        localData = await chrome.storage.local.get(['petAffinities', 'petVocab', 'petPreset', 'petAccessory', 'petConcepts', 'petCombos']);
      } catch {}

      const rawAff = localData.petAffinities && typeof localData.petAffinities === 'object' ? localData.petAffinities : {};
      const affEntries = Object.entries(rawAff).filter(([, v]) => v && Number.isFinite(v.valence));
      const likes = affEntries
        .filter(([, v]) => v.valence > 0.15)
        .sort((a, b) => b[1].valence - a[1].valence)
        .slice(0, 2)
        .map(([k, v]) => ({ domType: k, valence: Number(v.valence.toFixed(2)) }));
      const fears = affEntries
        .filter(([, v]) => v.valence < -0.15)
        .sort((a, b) => a[1].valence - b[1].valence)
        .slice(0, 2)
        .map(([k, v]) => ({ domType: k, valence: Number(v.valence.toFixed(2)) }));

      const rawVocab = localData.petVocab && typeof localData.petVocab === 'object' ? localData.petVocab : {};
      const topWords = Object.entries(rawVocab)
        .filter(([, r]) => r && r.display && (r.weight || 0) >= 0.05)
        .sort((a, b) => (b[1].weight || 0) - (a[1].weight || 0))
        .slice(0, 5)
        .map(([, r]) => ({
          display: r.display,
          weight: Number((r.weight || 0).toFixed(2)),
          valence: Number((r.valence || 0).toFixed(2))
        }));

      const presetId = normalizePresetId(localData.petPreset || pet.presetId);
      const accessoryId = normalizeAccessoryId(localData.petAccessory || pet.accessoryId);
      const conceptsCount = localData.petConcepts ? Object.keys(localData.petConcepts).length : 0;
      const combosCount = localData.petCombos
        ? Object.values(localData.petCombos).reduce((a, b) => a + b, 0)
        : 0;

      sendResponse({
        pet: { ...pet, presetId, accessoryId },
        currentTab: currentTab ? { id: currentTab.id, title: currentTab.title, url: currentTab.url, host } : null,
        isSiteDisabled,
        showVision,
        character: {
          mood: pet.mood ? pet.mood.name : 'спокойное',
          phase: pet.phase ? pet.phase.label : 'Свободный поиск',
          likes,
          fears,
          topWords,
          presetId,
          accessoryId,
          conceptsCount,
          combosCount
        }
      });
    })();
    return true;
  }

  if (msg.type === 'SET_CUSTOMIZATION') {
    (async () => {
      await ensureHydrated();
      const presetId = normalizePresetId(msg.presetId !== undefined ? msg.presetId : pet.presetId);
      const accessoryId = normalizeAccessoryId(msg.accessoryId !== undefined ? msg.accessoryId : pet.accessoryId);
      const temperament = { ...PRESET_TEMPERAMENTS[presetId].temperament };

      pet.presetId = presetId;
      pet.accessoryId = accessoryId;
      pet.temperament = temperament;
      savePetSession();

      try {
        await chrome.storage.local.set({ petPreset: presetId, petAccessory: accessoryId });
      } catch {}

      const custPayload = {
        type: 'SET_CUSTOMIZATION',
        presetId,
        accessoryId,
        temperament
      };
      if (pet.tabId !== null) {
        safeSendMessage(pet.tabId, custPayload);
      } else {
        try {
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (activeTab) safeSendMessage(activeTab.id, custPayload);
        } catch {}
      }
      sendResponse({ ok: true, presetId, accessoryId, temperament });
    })();
    return true;
  }

  if (msg.type === 'CALL_HERE') {
    (async () => {
      await ensureHydrated();
      clearPendingTransitionTimers(true);
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0];
      if (!currentTab || !isTabAllowed(currentTab)) {
        sendResponse({ ok: false, reason: 'site_disabled_or_unsupported' });
        return;
      }
      if (pet.state === 'спит' || pet.state === 'обиделся') {
        pet.state = 'гуляет';
      }
      await movePetToTab(currentTab, 'home');
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'TOGGLE_SITE') {
    (async () => {
      await ensureHydrated();
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0];
      const host = currentTab ? getHostname(currentTab.url) : null;
      if (!host) {
        sendResponse({ ok: false });
        return;
      }
      if (disabledHosts.has(host)) {
        disabledHosts.delete(host);
        saveDisabledHosts();
        if (pet.tabId === null) {
          await movePetToTab(currentTab, 'home');
        }
        sendResponse({ ok: true, isSiteDisabled: false });
      } else {
        disabledHosts.add(host);
        saveDisabledHosts();
        if (pet.tabId === currentTab.id) {
          safeSendMessage(currentTab.id, { type: 'PET_LEAVE' });
          pet.tabId = null;
          savePetSession();
        }
        sendResponse({ ok: true, isSiteDisabled: true });
      }
    })();
    return true;
  }

  if (msg.type === 'TOGGLE_VISION') {
    (async () => {
      await ensureHydrated();
      showVision = !showVision;
      await chrome.storage.local.set({ showVision });
      if (pet.tabId !== null) {
        safeSendMessage(pet.tabId, { type: 'VISION_TOGGLE', showVision });
      }
      sendResponse({ ok: true, showVision });
    })();
    return true;
  }

  if (msg.type === 'ONNX_EVALUATE') {
    (async () => {
      const ready = await ensureOffscreenDocument();
      if (!ready) {
        sendResponse({ ok: false, error: 'offscreen недоступен' });
        return;
      }
      try {
        const result = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_EVALUATE',
          featuresList: msg.featuresList,
          brainState: msg.brainState,
          actionBiases: msg.actionBiases,
          lastAction: msg.lastAction
        });
        sendResponse(result || { ok: false, error: 'пустой ответ offscreen' });
      } catch (err) {
        sendResponse({ ok: false, error: (err && err.message) || 'ошибка связи с offscreen' });
      }
    })();
    return true;
  }

  if (msg.type === 'RESET_MEMORY') {
    (async () => {
      await ensureHydrated();
      pet.phase = null;
      savePetSession();
      await chrome.storage.local.set({
        petMemorySchemaVersion: 3,
        petExperienceBuffer: [],
        petCombos: {},
        petConcepts: {},
        petAffinities: null,
        petVocab: {}
      });
      // Broadcast reset to ALL open tabs so stale memory in any tab is cleared
      try {
        const allTabs = await chrome.tabs.query({});
        for (const t of allTabs) {
          safeSendMessage(t.id, { type: 'RESET_MEMORY' });
        }
      } catch {
        if (pet.tabId !== null) {
          safeSendMessage(pet.tabId, { type: 'RESET_MEMORY' });
        }
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});

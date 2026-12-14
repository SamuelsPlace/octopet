// popup.js — Localized compact UI, symmetric grids, trust bar, and 2-click reset

function t(key, substitutions) {
  if (typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getMessage) {
    const msg = chrome.i18n.getMessage(key, substitutions);
    if (msg) return msg;
  }
  return key;
}

function applyStaticI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const translated = t(key);
    if (translated && translated !== key) {
      el.textContent = translated;
    }
  });
  const switchLabel = document.getElementById('site-switch-label');
  if (switchLabel) {
    switchLabel.title = t('siteToggleTitle');
  }
}

const stateBadge = document.getElementById('state-badge');
const moodInfo = document.getElementById('mood-info');
const tabInfo = document.getElementById('tab-info');
const trustInfo = document.getElementById('trust-info');
const trustBar = document.getElementById('trust-bar');
const affinitiesChips = document.getElementById('affinities-chips');
const vocabChips = document.getElementById('vocab-chips');
const presetGroup = document.getElementById('preset-group');
const accessoryGroup = document.getElementById('accessory-group');
const callBtn = document.getElementById('call-btn');
const resetBtn = document.getElementById('reset-btn');
const siteToggle = document.getElementById('site-toggle');
const visionToggle = document.getElementById('vision-toggle');

const STATE_KEY_MAP = {
  'гуляет': 'stateWalking',
  'ест': 'stateEating',
  'играет': 'statePlaying',
  'спит': 'stateSleeping',
  'прячется': 'stateHiding',
  'бесится': 'stateRaging',
  'обиделся': 'stateSulking',
  'мимикрия': 'stateMimic',
};

const MOOD_KEY_MAP = {
  'спокойное': 'moodCalm',
  'игривое': 'moodPlayful',
  'ленивое': 'moodLazy',
  'подозрительное': 'moodSuspicious',
  'обиженное': 'moodSulking',
  'воодушевлённое': 'moodExcited',
  calm: 'moodCalm',
  playful: 'moodPlayful',
  lazy: 'moodLazy',
  suspicious: 'moodSuspicious',
  sulking: 'moodSulking',
  excited: 'moodExcited',
};

const DOM_KEY_MAP = {
  button: 'domButton',
  icon: 'domIcon',
  image: 'domImage',
  video: 'domVideo',
  heading: 'domHeading',
  modal: 'domModal',
  code: 'domCode',
};

const PRESET_OPTIONS = [
  { id: 'balanced', key: 'presetBalanced' },
  { id: 'klepto', key: 'presetKlepto' },
  { id: 'gremlin', key: 'presetGremlin' },
  { id: 'shy', key: 'presetShy' },
];

const ACCESSORY_OPTIONS = [
  { id: 'none', icon: '✕', key: 'accNone' },
  { id: 'glasses', icon: '👓', key: 'accGlasses' },
  { id: 'crown', icon: '👑', key: 'accCrown' },
  { id: 'headphones', icon: '🎧', key: 'accHeadphones' },
  { id: 'tophat', icon: '🎩', key: 'accTophat' },
];

let currentPresetId = 'balanced';
let currentAccessoryId = 'none';
let resetConfirmTimer = null;
let resetConfirmPending = false;

function makeChip(text, className) {
  const el = document.createElement('span');
  el.className = `chip ${className}`;
  el.textContent = text;
  el.title = text;
  return el;
}

function renderCustomizationButtons() {
  presetGroup.textContent = '';
  for (const p of PRESET_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${p.id === currentPresetId ? ' active' : ''}`;
    const label = t(p.key);
    btn.textContent = label;
    btn.title = label;
    btn.addEventListener('click', () => {
      currentPresetId = p.id;
      renderCustomizationButtons();
      chrome.runtime.sendMessage(
        { type: 'SET_CUSTOMIZATION', presetId: p.id, accessoryId: currentAccessoryId },
        () => refresh()
      );
    });
    presetGroup.appendChild(btn);
  }

  accessoryGroup.textContent = '';
  for (const a of ACCESSORY_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${a.id === currentAccessoryId ? ' active' : ''}`;
    const label = t(a.key);
    const fullText = a.id === 'none' ? label : `${a.icon} ${label}`;
    btn.textContent = fullText;
    btn.title = fullText;
    btn.addEventListener('click', () => {
      currentAccessoryId = a.id;
      renderCustomizationButtons();
      chrome.runtime.sendMessage(
        { type: 'SET_CUSTOMIZATION', presetId: currentPresetId, accessoryId: a.id },
        () => refresh()
      );
    });
    accessoryGroup.appendChild(btn);
  }
}

function renderStatus(data) {
  if (!data || !data.pet) return;
  const { pet, currentTab, isSiteDisabled, character } = data;

  const stateKey = STATE_KEY_MAP[pet.state];
  stateBadge.textContent = stateKey ? t(stateKey) : pet.state;

  const trustPct = Math.max(0, Math.min(100, Math.round(pet.trust * 100)));
  trustInfo.textContent = `${trustPct}%`;
  if (trustBar) {
    trustBar.style.width = `${trustPct}%`;
  }

  if (pet.tabId === null) {
    tabInfo.textContent = t('tabNotActive');
  } else if (currentTab && pet.tabId === currentTab.id) {
    tabInfo.textContent = t('tabThisTab');
  } else {
    tabInfo.textContent = t('tabOtherTab', [String((pet.tabIndex || 0) + 1)]);
  }

  const supported = Boolean(currentTab && currentTab.host);
  siteToggle.disabled = !supported;
  siteToggle.checked = supported && !isSiteDisabled;
  callBtn.disabled = !supported || isSiteDisabled;
  if (typeof data.showVision === 'boolean') {
    visionToggle.checked = data.showVision;
  }

  if (character) {
    const moodRaw = character.mood || 'спокойное';
    const moodKey = MOOD_KEY_MAP[moodRaw];
    moodInfo.textContent = moodKey ? t(moodKey) : moodRaw;

    affinitiesChips.textContent = '';
    if (Array.isArray(character.likes) && character.likes.length > 0) {
      const names = character.likes
        .map((l) => (DOM_KEY_MAP[l.domType] ? t(DOM_KEY_MAP[l.domType]) : l.domType))
        .join(', ');
      affinitiesChips.appendChild(makeChip(`${t('likesPrefix')}: ${names}`, 'chip-like'));
    }
    if (Array.isArray(character.fears) && character.fears.length > 0) {
      const names = character.fears
        .map((f) => (DOM_KEY_MAP[f.domType] ? t(DOM_KEY_MAP[f.domType]) : f.domType))
        .join(', ');
      affinitiesChips.appendChild(makeChip(`${t('fearsPrefix')}: ${names}`, 'chip-fear'));
    }

    vocabChips.textContent = '';
    if (Array.isArray(character.topWords) && character.topWords.length > 0) {
      for (const w of character.topWords) {
        vocabChips.appendChild(makeChip(w.display, 'chip-word'));
      }
    }

    currentPresetId = character.presetId || 'balanced';
    currentAccessoryId = character.accessoryId || 'none';
    renderCustomizationButtons();
  }
}

function refresh() {
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (res) => {
    if (chrome.runtime.lastError) return;
    renderStatus(res);
  });
}

callBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CALL_HERE' }, () => {
    refresh();
  });
});

// Two-click confirmation for memory reset
function clearResetConfirm() {
  resetConfirmPending = false;
  if (resetConfirmTimer) {
    clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
  }
  resetBtn.classList.remove('confirming');
  resetBtn.textContent = t('resetMemoryBtn');
}

resetBtn.addEventListener('click', () => {
  if (!resetConfirmPending) {
    resetConfirmPending = true;
    resetBtn.classList.add('confirming');
    resetBtn.textContent = t('resetMemoryConfirm');
    resetConfirmTimer = setTimeout(clearResetConfirm, 3500);
    return;
  }
  clearResetConfirm();
  chrome.runtime.sendMessage({ type: 'RESET_MEMORY' }, () => {
    refresh();
  });
});

siteToggle.addEventListener('change', () => {
  chrome.runtime.sendMessage({ type: 'TOGGLE_SITE' }, () => {
    refresh();
  });
});

visionToggle.addEventListener('change', () => {
  chrome.runtime.sendMessage({ type: 'TOGGLE_VISION' }, () => {
    refresh();
  });
});

applyStaticI18n();
renderCustomizationButtons();
refresh();

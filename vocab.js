// vocab.js — Privacy-first public-markup word memory & valence dictionary

(() => {
  if (typeof window !== 'undefined' && window.PetVocab) return;

  const MAX_WORDS = 100;

  const STOP_WORDS = new Set([
    // Russian stop words
    'и', 'в', 'во', 'не', 'что', 'он', 'на', 'я', 'с', 'со', 'как', 'а', 'то', 'все', 'она', 'так',
    'его', 'но', 'да', 'ты', 'к', 'у', 'же', 'вы', 'за', 'бы', 'по', 'ее', 'мне', 'вот', 'от', 'еще',
    'нет', 'из', 'ему', 'до', 'вас', 'уж', 'вам', 'там', 'ней', 'для', 'мы', 'их', 'чем', 'сам', 'без',
    'раз', 'под', 'кто', 'тут', 'где', 'уже', 'или', 'ни', 'при', 'про', 'над', 'это', 'этот', 'эта', 'эти',
    'этом', 'той', 'того', 'тем', 'быть', 'был', 'была', 'были', 'есть', 'будет', 'может', 'очень',
    // English stop words
    'the', 'and', 'for', 'with', 'you', 'this', 'that', 'from', 'are', 'was', 'were', 'not', 'but',
    'have', 'has', 'had', 'your', 'can', 'will', 'more', 'all', 'one', 'out', 'new', 'about', 'what',
    'which', 'when', 'how', 'who', 'why', 'into', 'over', 'our', 'his', 'her', 'its', 'they', 'them'
  ]);

  const DANGER_WORDS = new Set([
    'удалить', 'удали', 'отмена', 'отменить', 'ошибка', 'сброс', 'сбросить', 'выход', 'выйти', 'закрыть',
    'блокировать', 'заблокировать', 'жалоба', 'спам', 'опасно',
    'delete', 'remove', 'error', 'close', 'cancel', 'reset', 'abort', 'block', 'spam', 'warning', 'danger'
  ]);

  const REWARD_WORDS = new Set([
    'купить', 'играть', 'игра', 'скачать', 'лайк', 'нравится', 'подарок', 'бонус', 'скидка', 'бесплатно',
    'смотреть', 'старт', 'открыть', 'сохранить', 'добавить', 'избранное',
    'play', 'like', 'free', 'bonus', 'buy', 'download', 'gift', 'start', 'watch', 'save', 'love', 'win'
  ]);

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  class PetVocab {
    constructor() {
      this.words = {}; // { [stem]: { display, weight, valence, category, count, lastSeen, lastDecayedAt } }
      this.dirty = false;
      this.lastSaveAt = 0;
      this.isReady = false;
    }

    isStorageAvailable() {
      try {
        return (
          typeof chrome !== 'undefined' &&
          Boolean(chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local)
        );
      } catch {
        return false;
      }
    }

    stemToken(rawLower) {
      if (!rawLower) return '';
      const isCyr = /[а-яё]/i.test(rawLower);
      if (isCyr) {
        const clean = rawLower.replace(/ё/g, 'е');
        return clean.length > 5 ? clean.slice(0, 5) : clean;
      }
      if (rawLower.length > 6) {
        return rawLower.slice(0, 6);
      }
      return rawLower;
    }

    classifyCategory(rawLower, stem) {
      if (DANGER_WORDS.has(rawLower) || DANGER_WORDS.has(stem)) {
        return { category: 'danger', valence: -0.35 };
      }
      if (REWARD_WORDS.has(rawLower) || REWARD_WORDS.has(stem)) {
        return { category: 'reward', valence: 0.25 };
      }
      return { category: 'neutral', valence: 0 };
    }

    tokenize(text) {
      if (!text || typeof text !== 'string') return [];
      // Remove URLs, file paths, and hex codes before splitting
      const cleaned = text
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/www\.\S+/gi, ' ')
        .replace(/#[0-9a-f]{3,8}\b/gi, ' ')
        .replace(/0x[0-9a-f]+\b/gi, ' ');

      const parts = cleaned.split(/[^\p{L}\p{N}_]+/u);
      const out = [];
      for (let i = 0; i < parts.length; i++) {
        const raw = parts[i];
        if (!raw || raw.length < 3) continue;
        if (/^\d+$/.test(raw)) continue;
        if (/^[0-9a-f]{6,}$/i.test(raw)) continue;
        const lower = raw.toLowerCase();
        if (STOP_WORDS.has(lower)) continue;
        // Skip pure ASCII tokens mixed with digits (IDs/hashes)
        if (/\d/.test(lower) && !/^[a-zа-яё]{3,}/i.test(lower)) continue;
        const stem = this.stemToken(lower);
        if (!stem || stem.length < 3 || STOP_WORDS.has(stem)) continue;
        out.push({ display: raw.slice(0, 24), lower, stem });
      }
      return out;
    }

    decay(nowWall = Date.now()) {
      let changed = false;
      for (const stem of Object.keys(this.words)) {
        const rec = this.words[stem];
        if (!rec || typeof rec !== 'object') {
          delete this.words[stem];
          changed = true;
          continue;
        }
        const ref = rec.lastDecayedAt || rec.lastSeen || nowWall;
        const dtHours = Math.max(0, (nowWall - ref) / 3600000);
        if (dtHours > 0) {
          rec.weight = (rec.weight || 0) * Math.exp(-dtHours / 4);
          rec.lastDecayedAt = nowWall;
          changed = true;
        }
        if (rec.weight < 0.05) {
          delete this.words[stem];
          changed = true;
        }
      }
      if (changed) this.dirty = true;
    }

    enforceLimit(nowWall = Date.now()) {
      const keys = Object.keys(this.words);
      if (keys.length <= MAX_WORDS) return;
      keys.sort((a, b) => {
        const ra = this.words[a];
        const rb = this.words[b];
        const recA = Math.exp(-Math.max(0, (nowWall - (ra.lastSeen || nowWall)) / 3600000) / 4);
        const recB = Math.exp(-Math.max(0, (nowWall - (rb.lastSeen || nowWall)) / 3600000) / 4);
        return (ra.weight * recA) - (rb.weight * recB);
      });
      const toRemove = keys.length - MAX_WORDS;
      for (let i = 0; i < toRemove; i++) {
        delete this.words[keys[i]];
      }
      this.dirty = true;
    }

    ingestTokens(tokens, startWeight = 0.35, boostWeight = 0.12, nowWall = Date.now(), source = 'element') {
      if (!Array.isArray(tokens) || tokens.length === 0) return;
      let sampleWord = null;
      for (const tok of tokens) {
        const existing = this.words[tok.stem];
        if (existing) {
          existing.weight = clamp((existing.weight || 0) + boostWeight, 0.05, 2.0);
          existing.count = (existing.count || 0) + 1;
          existing.lastSeen = nowWall;
          existing.lastDecayedAt = nowWall;
          if (!existing.display || tok.display.length > existing.display.length) {
            existing.display = tok.display;
          }
          sampleWord = { stem: tok.stem, display: existing.display, valence: existing.valence, weight: existing.weight };
        } else {
          const cat = this.classifyCategory(tok.lower, tok.stem);
          this.words[tok.stem] = {
            display: tok.display,
            weight: clamp(startWeight, 0.05, 2.0),
            valence: cat.valence,
            category: cat.category,
            count: 1,
            lastSeen: nowWall,
            lastDecayedAt: nowWall
          };
          sampleWord = { stem: tok.stem, display: tok.display, valence: cat.valence, weight: clamp(startWeight, 0.05, 2.0) };
        }
      }
      if (sampleWord && typeof petLog === 'function') {
        petLog('vocab', 'word_learn', {
          stem: sampleWord.stem,
          display: sampleWord.display,
          valence: Number((sampleWord.valence || 0).toFixed(2)),
          weight: Number((sampleWord.weight || 0).toFixed(2)),
          count: tokens.length,
          source
        }, { throttleMs: 800 });
      }
      this.dirty = true;
      this.enforceLimit(nowWall);
    }

    extractPublicLabel(el, maxLen = 80) {
      if (!el || el.nodeType !== 1) return '';
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return '';
      if (typeof el.closest === 'function' && el.closest('input, textarea, select, [contenteditable="true"]')) {
        return '';
      }
      const aria = el.getAttribute ? el.getAttribute('aria-label') : '';
      const title = el.getAttribute ? el.getAttribute('title') : '';
      let alt = el.getAttribute ? el.getAttribute('alt') : '';
      if (!alt && el.querySelector) {
        const img = el.querySelector('img[alt]');
        if (img) alt = img.getAttribute('alt') || '';
      }
      const rawText = aria || title || alt || (el.innerText || '');
      if (!rawText || typeof rawText !== 'string') return '';
      return rawText.replace(/\s+/g, ' ').trim().slice(0, maxLen);
    }

    ingestPageContext(isBlocked = false, nowWall = Date.now()) {
      if (isBlocked || typeof document === 'undefined') return;
      const chunks = [];
      if (document.title) chunks.push(document.title);
      const h1 = document.querySelector ? document.querySelector('h1') : null;
      if (h1) {
        const t = this.extractPublicLabel(h1, 120);
        if (t) chunks.push(t);
      }
      const h2s = document.querySelectorAll ? document.querySelectorAll('h2') : [];
      for (let i = 0; i < Math.min(2, h2s.length); i++) {
        const t = this.extractPublicLabel(h2s[i], 120);
        if (t) chunks.push(t);
      }
      if (chunks.length === 0) return;
      const tokens = this.tokenize(chunks.join(' '));
      this.ingestTokens(tokens, 0.35, 0.08, nowWall, 'page');
    }

    ingestElement(el, nowWall = Date.now()) {
      if (!el) return '';
      const label = this.extractPublicLabel(el, 120);
      if (!label) return '';
      const tokens = this.tokenize(label);
      this.ingestTokens(tokens, 0.38, 0.18, nowWall, 'element');
      return label;
    }

    updateValenceForText(text, delta, nowWall = Date.now()) {
      if (!text || !Number.isFinite(delta) || delta === 0) return;
      const tokens = this.tokenize(text);
      if (tokens.length === 0) return;
      const seen = new Set();
      for (const tok of tokens) {
        if (seen.has(tok.stem)) continue;
        seen.add(tok.stem);
        const rec = this.words[tok.stem];
        if (rec) {
          rec.valence = clamp((rec.valence || 0) + delta, -1, 1);
          rec.lastSeen = nowWall;
          this.dirty = true;
        }
      }
    }

    getTextValence(text) {
      if (!text) return 0;
      const tokens = this.tokenize(text);
      if (tokens.length === 0) return 0;
      let sum = 0;
      let count = 0;
      const seen = new Set();
      for (const tok of tokens) {
        if (seen.has(tok.stem)) continue;
        seen.add(tok.stem);
        const rec = this.words[tok.stem];
        if (rec && Number.isFinite(rec.valence)) {
          sum += rec.valence;
          count++;
        }
      }
      return count > 0 ? clamp(sum / count, -1, 1) : 0;
    }

    hasStem(text, targetStem) {
      if (!text || !targetStem) return false;
      const tokens = this.tokenize(text);
      for (const tok of tokens) {
        if (tok.stem === targetStem || tok.lower === targetStem) return true;
      }
      return false;
    }

    pickBubbleSnippet(labelText, phase = null) {
      const tokens = this.tokenize(labelText);
      if (tokens.length === 0) return null;

      // Prefer word of the day if present
      let prioritized = null;
      if (phase && phase.kind === 'word' && phase.target) {
        prioritized = tokens.find((t) => t.stem === phase.target || t.lower === phase.target) || null;
      }

      // Score tokens: favor new or high-weight recognizable words
      let isNew = false;
      const scored = [];
      const seen = new Set();
      for (const tok of tokens) {
        if (seen.has(tok.stem)) continue;
        seen.add(tok.stem);
        const rec = this.words[tok.stem];
        const tokenIsNew = !rec || (rec.count || 0) <= 1;
        if (tokenIsNew) isNew = true;
        const priority =
          (prioritized && prioritized.stem === tok.stem ? 10 : 0) +
          (tokenIsNew ? 2 : 0) +
          (rec ? rec.weight : 0.4);
        scored.push({ tok, priority });
      }
      scored.sort((a, b) => b.priority - a.priority);
      const picked = scored.slice(0, 2).map((s) => s.tok.display.toLowerCase());
      return {
        snippet: picked.join(' '),
        isNew
      };
    }

    pickWordOfTheDay() {
      const candidates = [];
      for (const [stem, rec] of Object.entries(this.words)) {
        if (rec && (rec.weight || 0) >= 0.45 && rec.display) {
          candidates.push({ stem, display: rec.display, weight: rec.weight });
        }
      }
      if (candidates.length === 0) return null;
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      return { stem: chosen.stem, display: chosen.display };
    }

    getTopWords(limit = 5) {
      return Object.entries(this.words)
        .filter(([, r]) => r && r.display)
        .sort((a, b) => (b[1].weight || 0) - (a[1].weight || 0))
        .slice(0, limit)
        .map(([stem, r]) => ({
          stem,
          display: r.display,
          weight: Number((r.weight || 0).toFixed(2)),
          valence: Number((r.valence || 0).toFixed(2)),
          category: r.category || 'neutral'
        }));
    }

    load() {
      if (!this.isStorageAvailable()) {
        this.isReady = true;
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        try {
          chrome.storage.local.get(['petVocab'], (res) => {
            if (!this.isStorageAvailable() || (chrome.runtime && chrome.runtime.lastError)) {
              this.isReady = true;
              resolve();
              return;
            }
            if (res && res.petVocab && typeof res.petVocab === 'object') {
              this.words = { ...res.petVocab };
            } else {
              this.words = {};
            }
            this.decay(Date.now());
            this.isReady = true;
            resolve();
          });
        } catch {
          this.isReady = true;
          resolve();
        }
      });
    }

    save(force = false) {
      if (!this.dirty && !force) return;
      const now = Date.now();
      if (!force && now - this.lastSaveAt < 5000) return;
      if (!this.isStorageAvailable()) return;
      this.lastSaveAt = now;
      this.dirty = false;
      try {
        chrome.storage.local.set({ petVocab: { ...this.words } });
      } catch {
        // Ignore storage write errors on context invalidation
      }
    }

    reset() {
      this.words = {};
      this.dirty = false;
      if (this.isStorageAvailable()) {
        try {
          chrome.storage.local.set({ petVocab: {} });
        } catch {}
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PetVocab;
  }
  if (typeof window !== 'undefined') {
    window.PetVocab = PetVocab;
  }
})();

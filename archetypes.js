// archetypes.js — 7 semantic DOM archetypes + siteMood detector (privacy-first)

(function (root) {
  const DOM_TYPES = ['button', 'icon', 'image', 'video', 'heading', 'modal', 'code'];
  const SITE_MOODS = ['video', 'code', 'shop', 'article', 'social', 'general'];

  function isStyledAnchorButton(style) {
    if (!style) return false;
    const bg = style.backgroundColor || '';
    const hasBg = Boolean(bg && bg !== 'transparent' && !/rgba?\([^)]*,\s*0(?:\.0+)?\)/.test(bg));
    const borderW = parseFloat(style.borderTopWidth) || 0;
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const radius = parseFloat(style.borderRadius) || 0;
    return hasBg || (borderW >= 1 && (padX >= 8 || radius >= 3));
  }

  function classifyDomElement(el, rect, style, mediaType = 'none') {
    const tag = el && el.tagName ? el.tagName.toUpperCase() : '';
    const role = el && el.getAttribute ? (el.getAttribute('role') || '').toLowerCase() : '';
    const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const H = typeof window !== 'undefined' ? window.innerHeight : 800;

    const inputType = tag === 'INPUT' ? (el.type || 'text').toLowerCase() : '';
    const isButtonInput = tag === 'INPUT' && (inputType === 'button' || inputType === 'submit' || inputType === 'checkbox' || inputType === 'radio');
    const isInput = Boolean(
      (tag === 'INPUT' && !isButtonInput) ||
      tag === 'TEXTAREA' ||
      (el && el.isContentEditable)
    );

    const hasVideoChild = Boolean(tag !== 'VIDEO' && el && el.querySelector && el.querySelector('video'));
    const isVideo = Boolean(
      mediaType === 'video' ||
      tag === 'VIDEO' ||
      (tag === 'IFRAME' && rect && rect.width >= 160 && rect.height >= 100) ||
      hasVideoChild
    );

    const zIdx = style ? (parseInt(style.zIndex, 10) || 0) : 0;
    const areaFrac = rect ? (rect.width * rect.height) / Math.max(1, W * H) : 0;
    const isModal = Boolean(
      tag === 'DIALOG' ||
      role === 'dialog' ||
      role === 'alertdialog' ||
      (el && el.getAttribute && el.getAttribute('aria-modal') === 'true') ||
      (style && style.position === 'fixed' && zIdx >= 100 && areaFrac > 0.12)
    );

    const isCode = Boolean((tag === 'PRE' || tag === 'CODE') && rect && rect.width > 60);
    const isHeading = Boolean(tag === 'H1' || tag === 'H2' || tag === 'H3' || role === 'heading');
    const maxDim = rect ? Math.max(rect.width, rect.height) : 0;
    const isIcon = Boolean(
      mediaType === 'icon' ||
      ((tag === 'SVG' || tag === 'IMG') && maxDim > 0 && maxDim < 48)
    );
    const isImage = Boolean(
      mediaType === 'image' ||
      mediaType === 'gif' ||
      ((tag === 'IMG' || tag === 'CANVAS') && maxDim >= 48)
    );
    const isButton = Boolean(
      tag === 'BUTTON' ||
      role === 'button' ||
      role === 'tab' ||
      isButtonInput ||
      (tag === 'A' && rect && rect.width < 220 && rect.height < 64 && isStyledAnchorButton(style))
    );

    let domType = 'generic';
    if (isInput) domType = 'input';
    else if (isVideo) domType = 'video';
    else if (isModal) domType = 'modal';
    else if (isCode) domType = 'code';
    else if (isHeading) domType = 'heading';
    else if (isIcon) domType = 'icon';
    else if (isImage) domType = 'image';
    else if (isButton) domType = 'button';

    let isPlaying = false;
    if (domType === 'video' && el) {
      if (tag === 'VIDEO') {
        isPlaying = Boolean(!el.paused && !el.ended && el.readyState >= 2);
      } else if (el.querySelector) {
        const v = el.querySelector('video');
        if (v) isPlaying = Boolean(!v.paused && !v.ended && v.readyState >= 2);
      }
    }

    const isClickable = Boolean(
      isButton ||
      tag === 'A' ||
      (style && style.cursor === 'pointer')
    );
    const isStructural = Boolean(
      tag === 'HEADER' || tag === 'NAV' || tag === 'ASIDE' || tag === 'FOOTER' || tag === 'TABLE'
    );

    return {
      domType,
      traits: {
        isClickable,
        isPlaying,
        isInput,
        isStructural,
        isHeading,
        isMedia: isVideo || isImage || isIcon,
        isModal,
        isCode
      }
    };
  }

  function detectSiteMood(isStopDomain = false) {
    if (isStopDomain || typeof document === 'undefined') return 'general';
    const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const H = typeof window !== 'undefined' ? window.innerHeight : 800;

    // 1. Visible video / large video iframe
    const media = document.querySelectorAll('video, iframe');
    for (let i = 0; i < Math.min(media.length, 25); i++) {
      const m = media[i];
      if (!m || m.id === 'octopus-pet-overlay-host') continue;
      const r = m.getBoundingClientRect();
      if (r.width >= 160 && r.height >= 100 && r.right > 0 && r.bottom > 0 && r.left < W && r.top < H) {
        return 'video';
      }
    }

    // 2. Code docs / repos
    if (document.querySelectorAll('pre, code').length >= 4) {
      return 'code';
    }

    // 3. Shop markers across first 40 buttons/links (no input values read)
    const actions = document.querySelectorAll('button, a, [role="button"]');
    let shopHits = 0;
    const shopRe = /(₽|\$|€|купить|корзин|cart|checkout|buy)/i;
    const limit = Math.min(actions.length, 40);
    for (let i = 0; i < limit; i++) {
      const txt = (actions[i].textContent || '').trim();
      if (txt && txt.length <= 60 && shopRe.test(txt)) {
        shopHits++;
        if (shopHits >= 2) return 'shop';
      }
    }

    // 4. Article / longread
    if (document.querySelector('article')) {
      return 'article';
    }
    if (document.querySelector('h1')) {
      const ps = document.querySelectorAll('p');
      let longP = 0;
      for (let i = 0; i < Math.min(ps.length, 25); i++) {
        if ((ps[i].textContent || '').trim().length > 80) longP++;
        if (longP >= 5) return 'article';
      }
    }

    // 5. Social feeds
    const imgCount = document.querySelectorAll('img').length;
    if (actions.length >= 12 && imgCount >= 6) {
      return 'social';
    }

    return 'general';
  }

  const api = {
    DOM_TYPES,
    SITE_MOODS,
    classifyDomElement,
    detectSiteMood
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.PetArchetypes = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);

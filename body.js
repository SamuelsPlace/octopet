// body.js — Tentacle physics and Canvas rendering (separated from AI)

(() => {
  if (window.OctopusBody) return;

class OctopusBody {
  constructor(canvas, brain) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.brain = brain;
    this.N = 12;
    this.LINE = '#3a1f24';
    this._lastT = 0;

    this.nextBlinkAt = performance.now() + 2000 + Math.random() * 4000;
    this.blinkUntil = 0;
    this.doubleBlinkQueued = false;
    this.prevFear = brain.fear || 0;

    this.arms = Array.from({ length: 8 }, (_, i) => ({
      i,
      pts: Array.from({ length: this.N }, (_, j) => ({
        x: brain.head.x,
        y: brain.head.y + j * (8 * brain.S)
      }))
    }));
  }

  getMoodPace() {
    const name = this.brain && this.brain.mood ? this.brain.mood.name : 'спокойное';
    if (name === 'игривое') return 1.25;
    if (name === 'ленивое') return 0.65;
    if (name === 'подозрительное') return 0.85;
    return 1.0;
  }

  resetArmsToHead() {
    const SEG = 8 * this.brain.S;
    for (const a of this.arms) {
      for (let j = 0; j < this.N; j++) {
        a.pts[j].x = this.brain.head.x;
        a.pts[j].y = this.brain.head.y + j * SEG;
      }
    }
  }

  physics(t, mouse) {
    this._lastT = t;
    const b = this.brain;
    const S = b.S;
    const SEG = 8 * S;
    const calm = b.state === 'спит' ? 0.3 : (b.state === 'обиделся' ? 0.45 : 1);
    const pace = this.getMoodPace();
    const lookPt = b.lookTarget ? b.resolveLookPoint(b.lookTarget) : null;
    const target = b.food[0] || b.activeTarget || lookPt || null;
    const waveArmIdx = b.waveAttention ? (mouse && mouse.x >= b.head.x ? 7 : 0) : -1;

    this.arms.forEach((a) => {
      const i = a.i;
      const p = a.pts;
      const side = (i - 3.5) / 3.5;
      p[0].x = b.head.x + side * 44 * S;
      p[0].y = b.head.y + 20 * S;

      const isWavingArm = i === waveArmIdx;
      const reach =
        !isWavingArm &&
        target &&
        (i === 3 || i === 4 || (i === 1 && target.x < b.head.x) || (i === 6 && target.x > b.head.x)) &&
        Math.hypot(target.x - b.head.x, target.y - b.head.y) < 190 * S;

      for (let j = 1; j < this.N; j++) {
        const u = j / this.N;
        let ang;
        if (isWavingArm) {
          const waveSign = i === 0 ? -1 : 1;
          ang = -Math.PI / 2 + waveSign * (0.65 + u * 0.35) + Math.sin(t * 9 - j * 0.35) * 0.48 * u;
        } else {
          ang =
            Math.PI / 2 -
            side * 0.9 +
            side * u * u * 1.4 +
            Math.sin(t * 1.8 * calm * pace + i * 1.7 - j * 0.55) * u * 0.9 * calm;
        }
        const q = p[j];
        const prev = p[j - 1];
        const k = isWavingArm ? 0.25 : (reach ? 0.04 : 0.12);

        q.x += (prev.x + Math.cos(ang) * SEG - q.x) * k;
        q.y += (prev.y + Math.sin(ang) * SEG - q.y) * k + (isWavingArm ? -0.15 * S : 0.3 * S);

        if (reach) {
          q.x += (target.x - q.x) * u * u * 0.12;
          q.y += (target.y - q.y) * u * u * 0.12;
        }

        const d = Math.hypot(q.x - prev.x, q.y - prev.y) || 1;
        q.x = prev.x + ((q.x - prev.x) / d) * SEG;
        q.y = Math.min(b.H - 4, prev.y + ((q.y - prev.y) / d) * SEG);
      }
    });
  }

  skin(l, a = 1) {
    const b = this.brain;
    const moodCfg = typeof b.getMoodConfig === 'function' ? b.getMoodConfig() : { satBias: 0 };
    const moodName = b.mood ? b.mood.name : 'спокойное';
    const baseSat = b.state === 'спит' ? 35 : 65;
    const sulkBias = b.state === 'обиделся' ? -18 : 0;
    const pulseFreq =
      moodName === 'игривое' ? 3.2 :
      (moodName === 'подозрительное' ? 2.2 : (moodName === 'ленивое' ? 0.9 : 1.5));
    const pulse = b.state === 'спит' ? 0 : Math.sin((this._lastT || 0) * pulseFreq) * 4;
    const minSat = b.state === 'обиделся' ? 20 : 25;
    const sat = Math.min(85, Math.max(minSat, baseSat + (moodCfg.satBias || 0) + sulkBias + pulse));
    return `hsla(${(b.hue + 360) % 360},${sat.toFixed(1)}%,${l}%,${a})`;
  }

  circle(a, b, r, col) {
    const x = this.ctx;
    x.fillStyle = col;
    x.beginPath();
    x.arc(a, b, r, 0, Math.PI * 2);
    x.fill();
  }

  drawArm(p, light) {
    const x = this.ctx;
    const S = this.brain.S;
    const L = [];
    const R = [];

    for (let j = 0; j < this.N; j++) {
      const a = p[Math.max(j - 1, 0)];
      const b = p[Math.min(j + 1, this.N - 1)];
      const n = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
      const r = (15 - (7 * j) / this.N) * S;
      L.push([p[j].x + Math.cos(n) * r, p[j].y + Math.sin(n) * r]);
      R.push([p[j].x - Math.cos(n) * r, p[j].y - Math.sin(n) * r]);
    }

    const end = p[this.N - 1];
    x.strokeStyle = this.LINE;
    x.lineWidth = 9 * S;
    x.lineJoin = 'round';
    x.beginPath();
    [...L, ...R.reverse()].forEach(([ax, ay]) => x.lineTo(ax, ay));
    x.closePath();
    x.stroke();

    const tip = new Path2D();
    tip.arc(end.x, end.y, 8 * S, 0, Math.PI * 2);
    x.stroke(tip);

    x.fillStyle = this.skin(light);
    x.fill();
    x.fill(tip);
  }

  drawVisionDebug(mouse, debugVision) {
    if (!debugVision || !debugVision.enabled) return;
    const x = this.ctx;
    const b = this.brain;
    const S = b.S;

    const eyeX = b.head.x;
    const eyeY = b.head.y - 2 * S;
    const look = b.getLookPoint(mouse, performance.now(), debugVision.inputAvoidZone);
    const angle = Math.atan2(look.y - eyeY, look.x - eyeX);

    // Vision cone radius (halved)
    const radius = 0.5 * Math.sqrt((b.W * b.H) / Math.PI);
    const halfFov = Math.PI / 4; // 90 deg total cone

    x.save();
    // Semi-transparent vision cone
    const grad = x.createRadialGradient(eyeX, eyeY, 10 * S, eyeX, eyeY, radius);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0.02)');
    x.fillStyle = grad;
    x.beginPath();
    x.moveTo(eyeX, eyeY);
    x.arc(eyeX, eyeY, radius, angle - halfFov, angle + halfFov);
    x.closePath();
    x.fill();

    // Gaze ray vector to current target of interest (strictly inside vision cone)
    const target = look;
    if (target) {
      x.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      x.lineWidth = 1.5;
      x.setLineDash([5, 4]);
      x.beginPath();
      x.moveTo(eyeX, eyeY);
      x.lineTo(target.x, target.y);
      x.stroke();
      x.setLineDash([]);

      x.fillStyle = 'rgba(56, 189, 248, 0.85)';
      x.beginPath();
      x.arc(target.x, target.y, 3.5, 0, Math.PI * 2);
      x.fill();
    }

    // Highlight visible DOM elements inside the vision cone
    if (Array.isArray(debugVision.targets)) {
      x.font = '600 11px system-ui, -apple-system, sans-serif';
      for (const item of debugVision.targets) {
        const { rect, archetype, domType, temp, concept, action, mediaType } = item;
        const isHot = temp === 'hot';
        x.strokeStyle = isHot ? 'rgba(249, 115, 22, 0.9)' : 'rgba(250, 204, 21, 0.85)';
        x.lineWidth = isHot ? 1.75 : 1.25;
        x.strokeRect(rect.left, rect.top, rect.width, rect.height);

        const baseName = domType && domType !== 'generic' ? domType : (concept || archetype);
        const mediaPart = mediaType && mediaType !== 'none' ? ` [${mediaType}]` : '';
        const actionPart = action ? ` → ${action}` : '';
        const phaseStar = item.features && item.features[27] > 0.5 ? ' ★' : '';
        const label = isHot ? `${baseName}${mediaPart}${actionPart}${phaseStar} 🔥` : `${baseName}${mediaPart}${actionPart}${phaseStar}`;
        const tw = x.measureText(label).width + 8;
        const lx = rect.left;
        const ly = Math.max(14, rect.top - 3);
        x.fillStyle = 'rgba(15, 23, 42, 0.85)';
        x.fillRect(lx, ly - 12, tw, 14);
        x.fillStyle = isHot ? '#fdba74' : '#fde047';
        x.fillText(label, lx + 4, ly - 1);
      }
    }

    // Draw pet-chosen lair marker in debug mode
    if (debugVision.lair && Number.isFinite(debugVision.lair.x) && Number.isFinite(debugVision.lair.y)) {
      x.save();
      x.strokeStyle = 'rgba(74, 222, 128, 0.75)';
      x.lineWidth = 1.5;
      x.setLineDash([4, 4]);
      x.beginPath();
      x.arc(debugVision.lair.x, debugVision.lair.y, 26 * S, 0, Math.PI * 2);
      x.stroke();
      x.setLineDash([]);
      x.fillStyle = 'rgba(74, 222, 128, 0.9)';
      x.font = '600 10px system-ui, -apple-system, sans-serif';
      x.textAlign = 'center';
      x.fillText('логово', debugVision.lair.x, debugVision.lair.y - 30 * S);
      x.restore();
    }

    // Decision diagnostics HUD (source, siteMood, mood, target, action, score, scanMs, top 3 candidates)
    const info = debugVision.decisionInfo;
    const isOnnx = info && (info.source === 'ONNX v3' || info.source === 'ONNX');
    const scanText = `Скан: ${(debugVision.scanMs || 0).toFixed(1)} мс | Целей: ${(debugVision.targets || []).length}`;
    const siteMoodVal = debugVision.siteMood || (info && info.siteMood) || 'general';
    const moodText = `Настроение: ${b.mood ? b.mood.name : 'спокойное'} | Сайт: ${siteMoodVal}`;
    const activityText = debugVision.activityName ? `Занятие: ${debugVision.activityName}` : '';
    const line1 = info
      ? (isOnnx
        ? `Источник: ${info.source}`
        : `Источник: эвристика (${info.reason || 'фолбэк'})`)
      : 'Источник: ожидание...';
    const line2 = info
      ? `Выбор: ${info.concept} → ${info.action} (${Number(info.score || 0).toFixed(2)})`
      : scanText;
    const line3 = info ? scanText : '';
    const topLines = info && Array.isArray(info.top3)
      ? info.top3.map((c, idx) => `#${idx + 1} ${c.concept} → ${c.action}: ${Number(c.score || 0).toFixed(2)}`)
      : [];

    x.font = '600 11px system-ui, -apple-system, sans-serif';
    let maxW = Math.max(
      x.measureText(line1).width,
      x.measureText(moodText).width,
      x.measureText(line2).width,
      line3 ? x.measureText(line3).width : 0,
      activityText ? x.measureText(activityText).width : 0
    );
    for (const tl of topLines) {
      maxW = Math.max(maxW, x.measureText(tl).width);
    }
    const boxW = maxW + 16;
    const baseLines = (line3 ? 4 : 3) + (activityText ? 1 : 0) + topLines.length;
    const boxH = baseLines * 15 + 10;
    x.fillStyle = 'rgba(15, 23, 42, 0.84)';
    x.beginPath();
    x.roundRect(10, 10, boxW, boxH, 6);
    x.fill();
    let curY = 24;
    x.fillStyle = isOnnx ? '#38bdf8' : '#fbbf24';
    x.fillText(line1, 18, curY);
    curY += 15;
    x.fillStyle = '#e879f9';
    x.fillText(moodText, 18, curY);
    curY += 15;
    x.fillStyle = '#f8fafc';
    x.fillText(line2, 18, curY);
    curY += 15;
    if (line3) {
      x.fillStyle = '#94a3b8';
      x.fillText(line3, 18, curY);
      curY += 15;
    }
    if (activityText) {
      x.fillStyle = '#4ade80';
      x.fillText(activityText, 18, curY);
      curY += 15;
    }
    for (const tl of topLines) {
      x.fillStyle = '#cbd5e1';
      x.fillText(tl, 18, curY);
      curY += 15;
    }

    x.restore();
  }

  draw(t, mouse, debugVision) {
    this._lastT = t;
    const nowMs = t * 1000;
    const x = this.ctx;
    const b = this.brain;
    const S = b.S;
    const pace = this.getMoodPace();

    x.clearRect(0, 0, b.W, b.H);
    try {
      this.drawVisionDebug(mouse, debugVision);
    } catch (err) {
      // Never let debug overlay errors block octopus rendering
    }

    // Draw dragged/stacked trophies in the home corner
    if (debugVision && Array.isArray(debugVision.trophies)) {
      for (const tr of debugVision.trophies) {
        x.save();
        x.translate(tr.x, tr.y);
        x.rotate(tr.angle ?? tr.rot ?? 0);
        const sq = tr.squash || 0;
        if (sq !== 0) {
          x.scale(1 + sq, Math.max(0.55, 1 - sq));
        }
        if (tr.kind === 'image' && tr.img && tr.img.complete && tr.img.naturalWidth > 0) {
          x.drawImage(tr.img, -tr.w / 2, -tr.h / 2, tr.w, tr.h);
        } else {
          x.fillStyle = tr.bgColor || tr.color || '#e2e8f0';
          x.strokeStyle = this.LINE;
          x.lineWidth = 1.25;
          x.beginPath();
          x.roundRect(-tr.w / 2, -tr.h / 2, tr.w, tr.h, tr.radius ?? 4);
          x.fill();
          x.stroke();
          if (tr.label) {
            x.fillStyle = tr.textColor || '#0f172a';
            x.font = '600 9px system-ui, -apple-system, sans-serif';
            x.textAlign = 'center';
            x.textBaseline = 'middle';
            x.fillText(tr.label, 0, 0, tr.w - 6);
          }
        }
        x.restore();
      }
    }

    // Draw combo splash/sprout effects
    if (debugVision && Array.isArray(debugVision.effects)) {
      for (const ef of debugVision.effects) {
        x.save();
        x.globalAlpha = Math.max(0, Math.min(1, ef.a));
        this.circle(ef.x, ef.y, ef.r, ef.color);
        x.restore();
      }
    }

    // Food
    b.food.forEach((f) => {
      this.circle(f.x, f.y + Math.sin(t * 3 + f.h) * 3, 9 * S, `hsl(${f.h},80%,60%)`);
    });

    // Ink clouds
    b.ink = b.ink.filter((k) => k.a > 0);
    b.ink.forEach((k) => {
      this.circle(k.x, k.y, k.r, `rgba(25,15,45,${k.a})`);
      k.r += 0.4 * S;
      k.a -= (k.fade || 0.006);
    });

    // Back tentacles
    this.arms.filter((a) => a.i % 2).forEach((a) => this.drawArm(a.pts, 62));

    // Front tentacles + suckers
    this.arms
      .filter((a) => !(a.i % 2))
      .forEach((a) => {
        this.drawArm(a.pts, 72);
        for (let j = 5; j < this.N; j += 3) {
          this.circle(a.pts[j].x, a.pts[j].y, 3.5 * S, '#fff0ee');
          this.circle(a.pts[j].x, a.pts[j].y, 1.3 * S, this.LINE);
        }
      });

    // Mantle (head) with breathing (faster/deeper when panting) & lean
    const isPanting = nowMs < (b.pantUntil || 0) && b.state !== 'прячется' && b.state !== 'спит';
    const breatheFreq = b.state === 'спит' ? 1.2 : (isPanting ? 2.5 * 2.5 : 2.5 * pace);
    const breatheAmp = isPanting ? 0.06 : 0.035;
    const breathe = 1 + Math.sin(t * breatheFreq) * breatheAmp;
    const lean = Math.max(-0.35, Math.min(0.35, b.head.vx * 0.004));

    const isMimic = b.state === 'мимикрия';
    x.save();
    if (isMimic) {
      x.globalAlpha = 0.42 + Math.sin(t * 7) * 0.04;
    }
    x.translate(b.head.x, b.head.y);
    x.scale(S, S);
    x.rotate(lean + (isMimic ? Math.sin(t * 14) * 0.025 : 0));
    x.scale(isMimic ? 1.06 / breathe : 1 / breathe, isMimic ? 0.88 * breathe : breathe);

    x.fillStyle = this.skin(72);
    x.strokeStyle = this.LINE;
    x.lineWidth = isMimic ? 3.5 : 5;
    if (isMimic) {
      x.setLineDash([6, 4]);
    }
    x.beginPath();
    x.moveTo(-54, 28);
    x.bezierCurveTo(-100, -100, 100, -100, 54, 28);
    x.bezierCurveTo(32, 48, -32, 48, -54, 28);
    x.fill();
    x.stroke();
    x.setLineDash([]);

    // Mantle spots & blush (brighter rosy blush when petted)
    const blushAlpha = 0.3 + (b.petGlow || 0) * 0.4;
    this.circle(22, -48, 9, this.skin(62));
    this.circle(37, -30, 5, this.skin(62));
    this.circle(6, -57, 4, this.skin(62));
    this.circle(-37, 17, 8 + (b.petGlow || 0) * 2, `rgba(230,50,90,${blushAlpha})`);
    this.circle(37, 17, 8 + (b.petGlow || 0) * 2, `rgba(230,50,90,${blushAlpha})`);
    x.restore();

    // Eyes (natural random blink, double blink on fear spike, mood & sulk lids & pupils)
    if (b.fear > 0.5 && this.prevFear <= 0.5) {
      this.blinkUntil = nowMs + 110;
      this.doubleBlinkQueued = true;
      this.nextBlinkAt = nowMs + 200; // 110ms closed -> 90ms open -> 110ms closed
    } else if (this.doubleBlinkQueued && nowMs >= this.nextBlinkAt) {
      this.doubleBlinkQueued = false;
      this.blinkUntil = nowMs + 110;
      this.nextBlinkAt = nowMs + 2000 + Math.random() * 4000;
    } else if (nowMs >= this.nextBlinkAt) {
      this.blinkUntil = nowMs + 130;
      this.nextBlinkAt = nowMs + 2000 + Math.random() * 4000;
    }
    this.prevFear = b.fear;

    const blink = b.state === 'спит' || nowMs < this.blinkUntil;
    const happySquint = b.petGlow > 0.35;
    const moodName = b.mood ? b.mood.name : 'спокойное';
    const pupilScale = moodName === 'игривое' ? 1.1 : (moodName === 'подозрительное' ? 0.85 : 1.0);
    const look = b.getLookPoint(mouse, performance.now(), debugVision?.inputAvoidZone);
    [-19, 19].forEach((o) => {
      const ex = b.head.x + o * S;
      const ey = b.head.y - 2 * S;
      if (happySquint) {
        x.strokeStyle = this.LINE;
        x.lineWidth = 3 * S;
        x.beginPath();
        x.arc(ex, ey + 2 * S, 10 * S, Math.PI + 0.4, Math.PI * 2 - 0.4);
        x.stroke();
        return;
      }
      if (blink) {
        x.strokeStyle = this.skin(22);
        x.lineWidth = 3 * S;
        x.beginPath();
        x.arc(ex, ey - 4 * S, 11 * S, 0.4, 2.74);
        x.stroke();
        return;
      }
      const r = (b.state === 'прячется' ? 17 : 14) * S;
      const n = Math.atan2(look.y - ey, look.x - ex);
      this.circle(ex, ey, r, '#fffdf2');
      x.fillStyle = '#14202b';
      x.beginPath();
      x.ellipse(
        ex + Math.cos(n) * 5 * S,
        ey + Math.sin(n) * 5 * S,
        8 * S * pupilScale,
        (b.state === 'прячется' ? 7 : 4.5) * S * pupilScale,
        0,
        0,
        Math.PI * 2
      );
      x.fill();
      this.circle(
        ex + Math.cos(n) * 5 * S - 3 * S,
        ey + Math.sin(n) * 5 * S - 2 * S,
        2 * S,
        '#fff'
      );
      if (moodName === 'игривое') {
        this.circle(
          ex + Math.cos(n) * 5 * S + 3 * S,
          ey + Math.sin(n) * 5 * S + 2 * S,
          1.2 * S,
          '#fff'
        );
      }

      if (moodName === 'ленивое' || b.state === 'обиделся') {
        x.save();
        x.beginPath();
        x.arc(ex, ey, r + 0.5 * S, 0, Math.PI * 2);
        x.clip();
        x.fillStyle = this.skin(72);
        x.fillRect(ex - r - 2 * S, ey - r - 2 * S, (r + 2 * S) * 2, r * (b.state === 'обиделся' ? 0.62 : 0.72));
        x.strokeStyle = this.LINE;
        x.lineWidth = 2 * S;
        x.beginPath();
        const lidY = ey - r * (b.state === 'обиделся' ? 0.38 : 0.28);
        x.moveTo(ex - r, lidY);
        x.lineTo(ex + r, lidY);
        x.stroke();
        x.restore();
      } else if (moodName === 'подозрительное') {
        const outerY = ey - r * 0.55;
        const innerY = ey - r * 0.2;
        const leftY = o < 0 ? outerY : innerY;
        const rightY = o < 0 ? innerY : outerY;
        x.save();
        x.beginPath();
        x.arc(ex, ey, r + 0.5 * S, 0, Math.PI * 2);
        x.clip();
        x.fillStyle = this.skin(66);
        x.beginPath();
        x.moveTo(ex - r - 2 * S, ey - r - 2 * S);
        x.lineTo(ex + r + 2 * S, ey - r - 2 * S);
        x.lineTo(ex + r + 2 * S, rightY);
        x.lineTo(ex - r - 2 * S, leftY);
        x.closePath();
        x.fill();
        x.strokeStyle = this.LINE;
        x.lineWidth = 2.2 * S;
        x.beginPath();
        x.moveTo(ex - r, leftY);
        x.lineTo(ex + r, rightY);
        x.stroke();
        x.restore();
      }
    });

    // Accessories rendered inside head transform (translate -> scale -> rotate -> breathe)
    if (b.accessoryId && b.accessoryId !== 'none') {
      x.save();
      x.translate(b.head.x, b.head.y);
      x.scale(S, S);
      x.rotate(lean);
      x.scale(1 / breathe, breathe);
      this.drawAccessory(x, b.accessoryId, t);
      x.restore();
    }

    // Mouth
    const mx = b.head.x;
    const my = b.head.y + 19 * S;
    x.strokeStyle = this.LINE;
    x.lineWidth = 3.5 * S;
    x.lineCap = 'round';
    if (isPanting && !b.chew) {
      x.fillStyle = this.LINE;
      x.beginPath();
      x.ellipse(mx, my + 1 * S, 4 * S, 5 * S, 0, 0, Math.PI * 2);
      x.fill();
    } else {
      x.beginPath();
      if (b.chew) {
        for (let k = -10; k <= 10; k += 2) {
          x.lineTo(mx + k * S, my + Math.sin(k * 0.8 + t * 28) * 2.8 * S + Math.sin(t * 14) * 1.5 * S);
        }
      } else if (b.state === 'прячется' || b.state === 'обиделся') {
        x.arc(mx, my + 6 * S, 6 * S, 3.7, 5.7);
      } else {
        x.arc(mx, my - 3 * S, 7 * S, 0.5, 2.64);
      }
      x.stroke();
    }

    // Held food
    b.food
      .filter((f) => f.held)
      .forEach((f) => this.circle(f.x, f.y, 7 * S, `hsl(${f.h},80%,60%)`));

    // Sleep 'z z z' with soft outline for contrast on both light and dark pages
    if (b.state === 'спит') {
      const zx = b.head.x + 40 * S;
      const zy = b.head.y - 55 * S - Math.sin(t) * 6;
      x.font = `600 ${Math.round(20 * S)}px system-ui, -apple-system, sans-serif`;
      x.lineJoin = 'round';
      x.lineWidth = 4 * S;
      x.strokeStyle = 'rgba(15, 23, 42, 0.75)';
      x.strokeText('z z z', zx, zy);
      x.fillStyle = '#f8fafc';
      x.fillText('z z z', zx, zy);
    }

    this.drawBubble(nowMs);
  }

  drawAccessory(x, accessoryId, t) {
    if (!accessoryId || accessoryId === 'none') return;

    if (accessoryId === 'glasses') {
      x.save();
      // Left and right horn-rimmed rectangular rounded lenses
      x.fillStyle = 'rgba(255, 255, 255, 0.14)';
      x.strokeStyle = '#3b2314';
      x.lineWidth = 2.8;
      for (const cx of [-19, 19]) {
        x.beginPath();
        x.roundRect(cx - 13, -12, 26, 20, 6);
        x.fill();
        x.stroke();
        // Diagonal lens glare
        x.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        x.lineWidth = 1.6;
        x.beginPath();
        x.moveTo(cx - 8, -7);
        x.lineTo(cx - 3, -2);
        x.stroke();
        x.strokeStyle = '#3b2314';
        x.lineWidth = 2.8;
      }
      // Bridge & temples
      x.beginPath();
      x.moveTo(-6, -3);
      x.quadraticCurveTo(0, -6, 6, -3);
      x.moveTo(-32, -4);
      x.lineTo(-42, -6);
      x.moveTo(32, -4);
      x.lineTo(42, -6);
      x.stroke();
      x.restore();
      return;
    }

    if (accessoryId === 'crown') {
      x.save();
      x.translate(4, -67);
      x.rotate(-0.1 + Math.sin(t * 2) * 0.02);
      x.fillStyle = '#facc15';
      x.strokeStyle = '#92400e';
      x.lineWidth = 2.4;
      x.lineJoin = 'round';
      x.beginPath();
      x.moveTo(-16, 4);
      x.lineTo(-18, -12);
      x.lineTo(-7, -4);
      x.lineTo(0, -16);
      x.lineTo(7, -4);
      x.lineTo(18, -12);
      x.lineTo(16, 4);
      x.closePath();
      x.fill();
      x.stroke();
      this.circle(0, -4, 2.2, '#ef4444');
      this.circle(-10, -2, 1.8, '#38bdf8');
      this.circle(10, -2, 1.8, '#38bdf8');
      x.restore();
      return;
    }

    if (accessoryId === 'headphones') {
      x.save();
      x.strokeStyle = '#334155';
      x.lineWidth = 5.5;
      x.lineCap = 'round';
      x.beginPath();
      x.arc(0, -12, 56, Math.PI * 1.07, Math.PI * 1.93);
      x.stroke();

      // Soft cups on both sides
      for (const side of [-1, 1]) {
        const cx = side * 54;
        x.fillStyle = '#1e293b';
        x.strokeStyle = '#0f172a';
        x.lineWidth = 2.4;
        x.beginPath();
        x.roundRect(cx - 8, -12, 16, 26, 7);
        x.fill();
        x.stroke();
        x.fillStyle = '#38bdf8';
        x.beginPath();
        x.arc(cx + side * 1, 1, 4, 0, Math.PI * 2);
        x.fill();
      }
      x.restore();
      return;
    }

    if (accessoryId === 'tophat') {
      x.save();
      x.translate(2, -67);
      x.rotate(-0.07);
      x.fillStyle = '#1e293b';
      x.strokeStyle = '#0f172a';
      x.lineWidth = 2.5;
      // Crown
      x.beginPath();
      x.roundRect(-14, -26, 28, 26, 3);
      x.fill();
      x.stroke();
      // Band tinted gently with chameleon skin hue
      x.fillStyle = this.skin(55);
      x.fillRect(-13.5, -7, 27, 5);
      // Brim
      x.fillStyle = '#1e293b';
      x.beginPath();
      x.ellipse(0, 0, 24, 4.5, 0, 0, Math.PI * 2);
      x.fill();
      x.stroke();
      x.restore();
    }
  }

  drawBubble(now) {
    const b = this.brain;
    if (!b.bubble) return;
    if (now >= b.bubble.until) {
      b.bubble = null;
      return;
    }

    const S = b.S;
    const age = Math.max(0, now - b.bubble.bornAt);
    const rem = Math.max(0, b.bubble.until - now);
    const alpha = Math.max(0, Math.min(1, age / 150, rem / 300));
    if (alpha <= 0.01) return;

    const totalDur = Math.max(1, b.bubble.until - b.bubble.bornAt);
    const floatOffset = Math.min(1, age / totalDur) * 4 * S;

    const x = this.ctx;
    x.save();
    x.globalAlpha = alpha;
    x.font = `600 ${Math.max(11, Math.round(13 * (0.7 + S * 0.6)))}px system-ui, -apple-system, sans-serif`;
    const padX = 9;
    const boxH = 22;
    const textW = x.measureText(b.bubble.text).width;
    const boxW = Math.max(26, textW + padX * 2);
    const minX = 24 + boxW / 2;
    const maxX = Math.max(minX, b.W - 24 - boxW / 2);
    const bx = Math.max(minX, Math.min(maxX, b.head.x));
    const by = Math.max(28, Math.min(b.H - 24, b.head.y - 74 * S - floatOffset));

    x.fillStyle = 'rgba(15, 23, 42, 0.86)';
    x.strokeStyle = 'rgba(248, 250, 252, 0.38)';
    x.lineWidth = 1.25;
    x.beginPath();
    x.roundRect(bx - boxW / 2, by - boxH / 2, boxW, boxH, 10);
    x.fill();
    x.stroke();

    x.fillStyle = '#f8fafc';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(b.bubble.text, bx, by + 0.5);
    x.restore();
  }
}

window.OctopusBody = OctopusBody;
})();

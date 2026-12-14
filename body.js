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

    this.arms = Array.from({ length: 8 }, (_, i) => ({
      i,
      pts: Array.from({ length: this.N }, (_, j) => ({
        x: brain.head.x,
        y: brain.head.y + j * (8 * brain.S)
      }))
    }));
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
    const b = this.brain;
    const S = b.S;
    const SEG = 8 * S;
    const calm = b.state === 'спит' ? 0.3 : 1;
    const target = b.food[0] || b.activeTarget || null;

    this.arms.forEach((a) => {
      const i = a.i;
      const p = a.pts;
      const side = (i - 3.5) / 3.5;
      p[0].x = b.head.x + side * 44 * S;
      p[0].y = b.head.y + 20 * S;

      const reach =
        target &&
        (i === 3 || i === 4 || (i === 1 && target.x < b.head.x) || (i === 6 && target.x > b.head.x)) &&
        Math.hypot(target.x - b.head.x, target.y - b.head.y) < 190 * S;

      for (let j = 1; j < this.N; j++) {
        const u = j / this.N;
        const ang =
          Math.PI / 2 -
          side * 0.9 +
          side * u * u * 1.4 +
          Math.sin(t * 1.8 * calm + i * 1.7 - j * 0.55) * u * 0.9 * calm;
        const q = p[j];
        const prev = p[j - 1];
        const k = reach ? 0.04 : 0.12;

        q.x += (prev.x + Math.cos(ang) * SEG - q.x) * k;
        q.y += (prev.y + Math.sin(ang) * SEG - q.y) * k + 0.3 * S;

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
    return `hsla(${(b.hue + 360) % 360},${b.state === 'спит' ? 35 : 65}%,${l}%,${a})`;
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
        const { rect, archetype, temp, concept, action, mediaType } = item;
        const isHot = temp === 'hot';
        x.strokeStyle = isHot ? 'rgba(249, 115, 22, 0.9)' : 'rgba(250, 204, 21, 0.85)';
        x.lineWidth = isHot ? 1.75 : 1.25;
        x.strokeRect(rect.left, rect.top, rect.width, rect.height);

        const baseName = concept || archetype;
        const mediaPart = mediaType && mediaType !== 'none' ? ` [${mediaType}]` : '';
        const actionPart = action ? ` → ${action}` : '';
        const label = isHot ? `${baseName}${mediaPart}${actionPart} 🔥` : `${baseName}${mediaPart}${actionPart}`;
        const tw = x.measureText(label).width + 8;
        const lx = rect.left;
        const ly = Math.max(14, rect.top - 3);
        x.fillStyle = 'rgba(15, 23, 42, 0.85)';
        x.fillRect(lx, ly - 12, tw, 14);
        x.fillStyle = isHot ? '#fdba74' : '#fde047';
        x.fillText(label, lx + 4, ly - 1);
      }
    }

    // Decision diagnostics HUD (source, reason, target, action, score, scanMs, top 3 candidates)
    const info = debugVision.decisionInfo;
    const scanText = `Скан: ${(debugVision.scanMs || 0).toFixed(1)} мс | Целей: ${(debugVision.targets || []).length}`;
    const activityText = debugVision.activityName ? `Занятие: ${debugVision.activityName}` : '';
    const line1 = info
      ? (info.source === 'ONNX'
        ? 'Источник: ONNX'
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
      x.measureText(line2).width,
      line3 ? x.measureText(line3).width : 0,
      activityText ? x.measureText(activityText).width : 0
    );
    for (const tl of topLines) {
      maxW = Math.max(maxW, x.measureText(tl).width);
    }
    const boxW = maxW + 16;
    const baseLines = (line3 ? 3 : 2) + (activityText ? 1 : 0) + topLines.length;
    const boxH = baseLines * 15 + 10;
    x.fillStyle = 'rgba(15, 23, 42, 0.84)';
    x.beginPath();
    x.roundRect(10, 10, boxW, boxH, 6);
    x.fill();
    let curY = 24;
    x.fillStyle = info && info.source === 'ONNX' ? '#38bdf8' : '#fbbf24';
    x.fillText(line1, 18, curY);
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
    const x = this.ctx;
    const b = this.brain;
    const S = b.S;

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
        x.rotate(tr.rot || 0);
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
      k.a -= 0.006;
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

    // Mantle (head) with breathing & lean
    const breathe = 1 + Math.sin(t * (b.state === 'спит' ? 1.2 : 2.5)) * 0.035;
    const lean = Math.max(-0.35, Math.min(0.35, b.head.vx * 0.004));

    x.save();
    x.translate(b.head.x, b.head.y);
    x.scale(S, S);
    x.rotate(lean);
    x.scale(1 / breathe, breathe);

    x.fillStyle = this.skin(72);
    x.strokeStyle = this.LINE;
    x.lineWidth = 5;
    x.beginPath();
    x.moveTo(-54, 28);
    x.bezierCurveTo(-100, -100, 100, -100, 54, 28);
    x.bezierCurveTo(32, 48, -32, 48, -54, 28);
    x.fill();
    x.stroke();

    // Mantle spots & blush (brighter rosy blush when petted)
    const blushAlpha = 0.3 + (b.petGlow || 0) * 0.4;
    this.circle(22, -48, 9, this.skin(62));
    this.circle(37, -30, 5, this.skin(62));
    this.circle(6, -57, 4, this.skin(62));
    this.circle(-37, 17, 8 + (b.petGlow || 0) * 2, `rgba(230,50,90,${blushAlpha})`);
    this.circle(37, 17, 8 + (b.petGlow || 0) * 2, `rgba(230,50,90,${blushAlpha})`);
    x.restore();

    // Eyes (happy squint on petting, blink on sleep)
    const blink = b.state === 'спит' || t % 4 < 0.13;
    const happySquint = b.petGlow > 0.35;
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
        8 * S,
        (b.state === 'прячется' ? 7 : 4.5) * S,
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
    });

    // Mouth
    const mx = b.head.x;
    const my = b.head.y + 19 * S;
    x.strokeStyle = this.LINE;
    x.lineWidth = 3.5 * S;
    x.lineCap = 'round';
    x.beginPath();
    if (b.chew) {
      for (let k = -10; k <= 10; k += 2) {
        x.lineTo(mx + k * S, my + Math.sin(k * 0.8 + t * 28) * 2.8 * S + Math.sin(t * 14) * 1.5 * S);
      }
    } else if (b.state === 'прячется') {
      x.arc(mx, my + 6 * S, 6 * S, 3.7, 5.7);
    } else {
      x.arc(mx, my - 3 * S, 7 * S, 0.5, 2.64);
    }
    x.stroke();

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
  }
}

window.OctopusBody = OctopusBody;
})();

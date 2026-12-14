// world_rules.js — Hidden physical laws for 14 concepts and k-NN experience memory

(function (root) {
  // Hidden properties (0..3) NOT visible to the pet's 25-feature input
  const CONCEPT_LAWS = {
    sand:      { weight: 0.4, nutrition: 0.0, danger: 0.1, liveliness: 0.2, stickiness: 0.3, durability: 0.5 },
    stone:     { weight: 2.8, nutrition: 0.0, danger: 0.4, liveliness: 0.0, stickiness: 0.1, durability: 3.0 },
    twig:      { weight: 0.7, nutrition: 0.1, danger: 0.3, liveliness: 0.3, stickiness: 0.2, durability: 1.2 },
    rope:      { weight: 0.8, nutrition: 0.0, danger: 0.2, liveliness: 1.4, stickiness: 0.6, durability: 1.8 },
    nut:       { weight: 1.1, nutrition: 1.6, danger: 0.2, liveliness: 0.4, stickiness: 0.2, durability: 2.2 },
    fruit:     { weight: 1.0, nutrition: 2.4, danger: 0.1, liveliness: 0.5, stickiness: 0.7, durability: 0.8 },
    berry:     { weight: 0.3, nutrition: 2.2, danger: 0.0, liveliness: 0.6, stickiness: 0.5, durability: 0.4 },
    screen:    { weight: 2.5, nutrition: 1.2, danger: 1.5, liveliness: 2.2, stickiness: 0.2, durability: 2.4 },
    bubble:    { weight: 0.1, nutrition: 0.3, danger: 0.0, liveliness: 2.6, stickiness: 0.1, durability: 0.1 },
    thorn:     { weight: 0.5, nutrition: 0.0, danger: 2.8, liveliness: 0.2, stickiness: 0.4, durability: 1.5 },
    toy:       { weight: 0.9, nutrition: 0.0, danger: 0.1, liveliness: 2.5, stickiness: 0.3, durability: 2.0 },
    burrow:    { weight: 3.0, nutrition: 0.0, danger: 0.2, liveliness: 0.1, stickiness: 0.4, durability: 2.8 },
    cliff:     { weight: 3.0, nutrition: 0.0, danger: 0.8, liveliness: 0.1, stickiness: 0.1, durability: 3.0 },
    hot_crumb: { weight: 0.2, nutrition: 2.6, danger: 1.8, liveliness: 1.2, stickiness: 0.8, durability: 0.3 }
  };

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  /**
   * Compute 5-number real outcome [nourish, play, build, pain, curiosity]
   * from hidden concept properties and context (isHot).
   */
  function computeRealOutcome(concept, action, context = {}) {
    const law = CONCEPT_LAWS[concept] || CONCEPT_LAWS.stone;
    const w = law.weight / 3;
    const n = law.nutrition / 3;
    const d = law.danger / 3;
    const l = law.liveliness / 3;
    const s = law.stickiness / 3;
    const dur = law.durability / 3;
    const heat = context.isHot ? 0.65 : 0;

    let nourish = 0;
    let play = 0;
    let build = 0;
    let pain = 0;
    let curiosity = 0.2 + l * 0.2;

    switch (action) {
      case 'touch':
        play = 0.25 + l * 0.45;
        pain = clamp01(d * 0.85 + heat * 0.8);
        curiosity = 0.35 + (1 - dur) * 0.15;
        break;
      case 'consume':
        nourish = clamp01(n * 0.95 - d * 0.3);
        pain = clamp01(d * 0.7 + heat * 0.9 + (n === 0 ? 0.25 : 0));
        curiosity = 0.25;
        break;
      case 'kick':
        play = clamp01(0.2 + l * 0.5 + (1 - w) * 0.3);
        pain = clamp01(w * 0.55 * dur + d * 0.6);
        curiosity = 0.2;
        break;
      case 'drag':
        build = clamp01(0.3 + s * 0.4 + (1 - w) * 0.3);
        pain = clamp01(d * 0.75 + heat * 0.85 + w * 0.2);
        curiosity = 0.25;
        break;
      case 'stack':
        build = clamp01(0.35 + dur * 0.45 + s * 0.2 - l * 0.2);
        pain = clamp01(d * 0.5 + heat * 0.5);
        curiosity = 0.2;
        break;
      case 'observe':
        play = 0.15 + l * 0.35;
        pain = 0.02;
        curiosity = 0.4 + l * 0.3;
        break;
      case 'hide':
        build = 0.2;
        pain = 0.0;
        curiosity = 0.05;
        break;
      case 'prank':
        play = 0.45 + l * 0.2;
        pain = 0.05 + d * 0.2;
        curiosity = 0.3;
        break;
      case 'hoard':
        build = clamp01(0.5 + s * 0.25 + (1 - w) * 0.2);
        pain = 0.02;
        curiosity = 0.3;
        break;
      case 'roll':
        play = clamp01(0.4 + l * 0.3 + (1 - w) * 0.25);
        pain = 0.03;
        curiosity = 0.25;
        break;
      case 'chase':
        play = clamp01(0.55 + l * 0.35);
        pain = 0.03;
        curiosity = 0.35;
        break;
      case 'gift':
        play = 0.45;
        pain = 0.04;
        curiosity = 0.3;
        break;
      case 'seek_attention':
        play = 0.5;
        pain = 0.04;
        curiosity = 0.35;
        break;
      case 'rest':
        nourish = 0.2;
        play = 0.15;
        build = 0.1;
        pain = 0.01;
        curiosity = 0.15;
        break;
    }

    return [
      clamp01(nourish),
      clamp01(play),
      clamp01(build),
      clamp01(pain),
      clamp01(curiosity)
    ];
  }

  function featureDistance(fA, fB) {
    let sum = 0;
    const len = Math.min(24, fA.length, fB.length);
    for (let i = 0; i < len; i++) {
      const diff = (fA[i] || 0) - (fB[i] || 0);
      sum += diff * diff;
    }
    return Math.sqrt(sum / Math.max(1, len));
  }

  /**
   * Adjust predicted 5-outcome vector using k-NN average error from memory,
   * and compute novelty bonus k / (1 + similarCount).
   */
  function adjustOutcomeWithMemory(features24, action, predicted5, memoryBuffer, kNovelty = 0.35) {
    const adjusted = [
      predicted5[0] || 0,
      predicted5[1] || 0,
      predicted5[2] || 0,
      predicted5[3] || 0,
      predicted5[4] || 0
    ];

    if (!Array.isArray(memoryBuffer) || memoryBuffer.length === 0) {
      return { adjusted, noveltyBonus: kNovelty, similarCount: 0 };
    }

    // Collect neighbors for same action and count similar experiences across all actions
    const neighbors = [];
    let similarCount = 0;

    for (let i = 0; i < memoryBuffer.length; i++) {
      const rec = memoryBuffer[i];
      const recFeat = rec && (rec.features24 || rec.features17 || rec.features16);
      if (!recFeat) continue;
      const dist = featureDistance(features24, recFeat);
      if (dist < 0.18) {
        similarCount += 1;
      }
      if (rec.action === action && Array.isArray(rec.predicted) && Array.isArray(rec.actual)) {
        const weight = Math.exp(-dist * dist * 60.0);
        if (weight > 0.05) {
          neighbors.push({ weight, rec });
        }
      }
    }

    if (neighbors.length > 0) {
      neighbors.sort((a, b) => b.weight - a.weight);
      const topK = neighbors.slice(0, 12);
      let wSum = 0;
      const errSum = [0, 0, 0, 0, 0];
      for (const item of topK) {
        wSum += item.weight;
        for (let k = 0; k < 5; k++) {
          errSum[k] += item.weight * ((item.rec.actual[k] || 0) - (item.rec.predicted[k] || 0));
        }
      }
      if (wSum > 0) {
        for (let k = 0; k < 5; k++) {
          adjusted[k] = clamp01(adjusted[k] + errSum[k] / wSum);
        }
      }
    }

    const noveltyBonus = kNovelty / (1 + similarCount);
    return { adjusted, noveltyBonus, similarCount };
  }

  function scoreOutcome(outcome5, noveltyBonus, brainState, isRepeatedAction) {
    const [outNourish, outPlay, outBuild, outPain, outCuriosity] = outcome5;
    const hunger = brainState.hunger ?? 0.4;
    const moisture = brainState.moisture ?? 0.7;
    const boredom = brainState.boredom ?? 0.3;
    const wary = brainState.wary ?? 0;

    let curiosityTerm = outCuriosity * 0.25 + noveltyBonus;
    if (isRepeatedAction) curiosityTerm *= 0.5;

    return (
      outNourish * (0.4 + hunger + (1 - moisture)) +
      outPlay * (0.3 + boredom) +
      outBuild * 0.4 -
      (1.5 + wary * 1.2) * outPain +
      curiosityTerm
    );
  }

  const api = {
    CONCEPT_LAWS,
    computeRealOutcome,
    featureDistance,
    adjustOutcomeWithMemory,
    scoreOutcome
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.PetWorldRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);

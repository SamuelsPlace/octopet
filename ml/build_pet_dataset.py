"""
Микро-песочница и генератор датасета для браузерного питомца-осьминога (PET World v2).

Архитектура обучения "с нуля":
1. На вход модели подаются ВСЕ сырые наблюдаемые признаки из браузера/песочницы (25 признаков)
   + выбранное действие (8 one-hot) = 33 входа. Никаких зашитых ID архетипов на входе.
2. Питомец с 0 крутит взаимодействия в микро-песочнице: обжигается об активную каретку
   и играющее видео, ловит остывающие "горячие пирожки", катает круглые элементы,
   складывает плоские кнопки в башни и пьёт цвет со страницы.
3. Обучение идёт до фиксации внутреннего слоя распознавания ("поняли, что это такое") —
   14 целевых архетипов мира (уверенность -> 1.0), поверх которых предсказываются
   5 исходов действия: [nourish, play, build, pain, curiosity].
"""

import json
import numpy as np
import pandas as pd

# 14 целевых архетипов, которые питомец должен научиться распознавать по сырым признакам
# (15-й архетип "mystery" возникает автоматически, когда max(concept_probs) < порога уверенности)
ARCHETYPES_14 = [
    "sand",       # 0: обычный текст / остывшие символы
    "stone",      # 1: заголовки, цитаты, код (тяжёлые плоские блоки)
    "twig",       # 2: разделители hr (лёгкие длинные прутики)
    "rope",       # 3: ссылки a[href] (тянущиеся, цветные)
    "nut",        # 4: кнопки, спойлеры (крепкие плоские блоки)
    "fruit",      # 5: картинки, крупные SVG (источник цвета и еды)
    "berry",      # 6: лайки, сердечки, мелкие иконки <= 32px
    "screen",     # 7: видео, аудио, canvas, iframe (горячий внутри при play, тёплый по краю)
    "bubble",     # 8: тосты, комментарии, уведомления (лёгкие и подвижные)
    "thorn",      # 9: модалки, поп-апы, резкая реклама (опасные)
    "toy",        # 10: чекбоксы, ползунки, прогресс-бары
    "burrow",     # 11: поля ввода input / textarea
    "cliff",      # 12: header, nav, aside, footer, table (неподвижный ландшафт)
    "hot_crumb",  # 13: свежие символы позади каретки (живут 2-4 сек, потом остывают в sand)
]

ACTIONS_8 = [
    "touch",      # 0: потрогать щупальцем
    "consume",    # 1: съесть / выпить цвет
    "kick",       # 2: пнуть / покатить
    "drag",       # 3: схватить и утащить
    "stack",      # 4: положить сверху на другой объект
    "observe",    # 5: наблюдать / сидеть на краю
    "hide",       # 6: спрятаться / отползти
    "prank",      # 7: нашкодить / пустить чернила
]

RAW_FEATURE_NAMES = [
    # Геометрия и визуал объекта (12 признаков)
    "raw_width_norm",       # 0: ширина / ширина экрана
    "raw_height_norm",      # 1: высота / высота экрана
    "raw_area_norm",        # 2: нормализованная площадь
    "raw_aspect_ratio",     # 3: вытянутость (0 = тонкая линия, 0.5 = квадрат, 1 = широкая плашка)
    "raw_roundness",        # 4: border-radius (0 = острые углы, 1 = круг)
    "raw_hue_norm",         # 5: оттенок цвета (0..1)
    "raw_saturation",       # 6: насыщенность цвета (источник "влаги")
    "raw_lightness",        # 7: яркость цвета
    "raw_contrast",         # 8: контраст с фоном страницы
    "raw_text_density",     # 9: плотность текста внутри элемента
    "raw_is_clickable",     # 10: интерактивность (курсор pointer / роль кнопки/ссылки)
    "raw_is_structural",    # 11: структурный контейнер ландшафта (край окна / навигация)
    # Динамика и температура объекта (5 признаков)
    "raw_is_media",         # 12: наличие видео/канваса/аудио
    "raw_is_playing",       # 13: активно ли воспроизведение прямо сейчас (источник жара!)
    "raw_is_input_box",     # 14: является ли полем ввода
    "raw_freshness",        # 15: свежесть элемента (1.0 = только появился, 0.0 = старый)
    "raw_caret_heat",       # 16: тепловое излучение от каретки ввода (1.0 = вплотную к каретке)
    # Контекст страницы и хозяина (4 признака)
    "env_scroll_speed",     # 17: скорость скролла (думскроллинг)
    "env_typing_rate",      # 18: темп печати клавиш (без чтения букв)
    "env_cursor_threat",    # 19: резкость и близость курсора мыши
    "env_page_wetness",     # 20: общая цветность/влажность фона страницы
    # Внутренние потребности осьминога (4 признака)
    "pet_hunger",           # 21: голод
    "pet_moisture",         # 22: жажда (сухость кожи)
    "pet_boredom",          # 23: скука
    "pet_trust",            # 24: доверие к хозяину
]


def sample_raw_entity(rng: np.random.Generator, arch_idx: int):
    """Генерирует сырые наблюдаемые сенсоры для объекта из микро-песочницы."""
    arch = ARCHETYPES_14[arch_idx]
    f = np.zeros(len(RAW_FEATURE_NAMES), dtype=np.float32)

    # Общий контекст среды и состояния пета
    scroll = rng.beta(1.5, 3.0)
    typing = rng.beta(1.2, 4.0)
    cursor_threat = rng.beta(1.3, 4.0)
    page_wetness = rng.uniform(0.05, 0.95)

    hunger = rng.uniform(0.0, 1.0)
    moisture = rng.uniform(0.0, 1.0)
    boredom = rng.uniform(0.0, 1.0)
    trust = rng.uniform(0.0, 1.0)

    # Базовые визуально-физические параметры по типу объекта в песочнице (с реалистичным шумом)
    if arch == "sand":
        w, h = rng.uniform(0.08, 0.45), rng.uniform(0.02, 0.12)
        roundness = rng.uniform(0.0, 0.1)
        sat, light = rng.uniform(0.0, 0.2), rng.uniform(0.1, 0.9)
        text_dens = rng.uniform(0.6, 1.0)
        clickable = 0.0
    elif arch == "stone":
        w, h = rng.uniform(0.15, 0.55), rng.uniform(0.04, 0.16)
        roundness = rng.uniform(0.0, 0.15)
        sat, light = rng.uniform(0.05, 0.35), rng.uniform(0.15, 0.85)
        text_dens = rng.uniform(0.5, 0.95)
        clickable = rng.choice([0.0, 0.2], p=[0.85, 0.15])
    elif arch == "twig":
        w, h = rng.uniform(0.15, 0.70), rng.uniform(0.002, 0.008)
        roundness = 0.0
        sat, light = rng.uniform(0.0, 0.25), rng.uniform(0.3, 0.7)
        text_dens = 0.0
        clickable = 0.0
    elif arch == "rope":
        w, h = rng.uniform(0.05, 0.25), rng.uniform(0.015, 0.035)
        roundness = rng.uniform(0.0, 0.2)
        sat, light = rng.uniform(0.55, 0.95), rng.uniform(0.35, 0.65)
        text_dens = rng.uniform(0.5, 0.9)
        clickable = 1.0
    elif arch == "nut":
        w, h = rng.uniform(0.06, 0.20), rng.uniform(0.03, 0.07)
        roundness = rng.uniform(0.1, 0.35)
        sat, light = rng.uniform(0.4, 0.95), rng.uniform(0.35, 0.7)
        text_dens = rng.uniform(0.3, 0.7)
        clickable = 1.0
    elif arch == "fruit":
        w, h = rng.uniform(0.10, 0.40), rng.uniform(0.10, 0.35)
        roundness = rng.uniform(0.0, 1.0)
        sat, light = rng.uniform(0.45, 1.0), rng.uniform(0.25, 0.8)
        text_dens = 0.0
        clickable = rng.choice([0.0, 1.0], p=[0.6, 0.4])
    elif arch == "berry":
        w, h = rng.uniform(0.012, 0.03), rng.uniform(0.012, 0.03)
        roundness = rng.uniform(0.4, 1.0)
        sat, light = rng.uniform(0.65, 1.0), rng.uniform(0.4, 0.75)
        text_dens = rng.uniform(0.0, 0.3)
        clickable = rng.choice([0.0, 1.0], p=[0.3, 0.7])
    elif arch == "screen":
        w, h = rng.uniform(0.28, 0.75), rng.uniform(0.22, 0.60)
        roundness = rng.uniform(0.0, 0.12)
        sat, light = rng.uniform(0.4, 0.95), rng.uniform(0.2, 0.8)
        text_dens = 0.0
        clickable = 1.0
        f[12] = 1.0  # raw_is_media
        f[13] = float(rng.choice([0.0, 1.0], p=[0.35, 0.65]))  # play или пауза!
    elif arch == "bubble":
        w, h = rng.uniform(0.08, 0.26), rng.uniform(0.03, 0.09)
        roundness = rng.uniform(0.3, 0.8)
        sat, light = rng.uniform(0.3, 0.8), rng.uniform(0.4, 0.85)
        text_dens = rng.uniform(0.4, 0.8)
        clickable = rng.choice([0.0, 1.0], p=[0.5, 0.5])
        f[15] = rng.uniform(0.6, 1.0)  # недавно всплыл
    elif arch == "thorn":
        w, h = rng.uniform(0.20, 0.60), rng.uniform(0.15, 0.50)
        roundness = rng.uniform(0.0, 0.2)
        sat, light = rng.uniform(0.6, 1.0), rng.uniform(0.3, 0.7)
        text_dens = rng.uniform(0.2, 0.6)
        clickable = 1.0
        f[15] = rng.uniform(0.85, 1.0)  # внезапный поп-ап!
    elif arch == "toy":
        w, h = rng.uniform(0.015, 0.14), rng.uniform(0.015, 0.035)
        roundness = rng.uniform(0.35, 1.0)
        sat, light = rng.uniform(0.5, 0.95), rng.uniform(0.4, 0.7)
        text_dens = 0.0
        clickable = 1.0
    elif arch == "burrow":
        w, h = rng.uniform(0.15, 0.45), rng.uniform(0.035, 0.15)
        roundness = rng.uniform(0.05, 0.25)
        sat, light = rng.uniform(0.0, 0.2), rng.uniform(0.15, 0.95)
        text_dens = rng.uniform(0.0, 0.4)
        clickable = 1.0
        f[14] = 1.0  # raw_is_input_box
        typing = rng.uniform(0.0, 1.0)
        f[16] = typing * rng.uniform(0.4, 1.0)  # если печатают внутри, рядом жар каретки
    elif arch == "cliff":
        w, h = rng.uniform(0.20, 1.0), rng.uniform(0.05, 0.25)
        roundness = 0.0
        sat, light = rng.uniform(0.05, 0.35), rng.uniform(0.1, 0.9)
        text_dens = rng.uniform(0.2, 0.6)
        clickable = 0.0
        f[11] = 1.0  # raw_is_structural
    elif arch == "hot_crumb":
        # Свежий символ позади каретки: мелкий, свежий, рядом с зоной печати
        w, h = rng.uniform(0.008, 0.018), rng.uniform(0.014, 0.024)
        roundness = rng.uniform(0.1, 0.4)
        sat, light = rng.uniform(0.3, 0.7), rng.uniform(0.3, 0.8)
        text_dens = 1.0
        clickable = 0.0
        typing = rng.uniform(0.4, 1.0)
        f[15] = rng.uniform(0.55, 1.0)  # свежий (ещё не остыл!)
        # Расстояние до самой каретки: либо уже оторвался (низкий жар), либо слишком близко (обжигает)
        f[16] = rng.uniform(0.05, 0.95)

    area = np.clip(w * h * 4.0, 0.0, 1.0)
    aspect = np.clip(w / (w + h + 1e-6), 0.0, 1.0)
    hue = rng.uniform(0.0, 1.0)
    contrast = np.clip(abs(light - (0.85 if page_wetness < 0.4 else 0.25)) + sat * 0.3, 0.0, 1.0)

    f[0:12] = [w, h, area, aspect, roundness, hue, sat, light, contrast, text_dens, clickable, f[11]]
    f[17:25] = [scroll, typing, cursor_threat, page_wetness, hunger, moisture, boredom, trust]
    # Добавляем лёгкий сенсорный шум
    f = np.clip(f + rng.normal(0.0, 0.02, size=f.shape), 0.0, 1.0).astype(np.float32)
    return f


def simulate_interaction(raw_f: np.ndarray, arch_idx: int, action_idx: int, rng: np.random.Generator):
    """
    Физика микро-песочницы: вычисляет реальный отклик среды [nourish, play, build, pain, curiosity]
    на выбранное действие без подсказок о классе объекта.
    """
    arch = ARCHETYPES_14[arch_idx]
    act = ACTIONS_8[action_idx]

    area = raw_f[2]
    roundness = raw_f[4]
    sat = raw_f[6]
    is_playing = raw_f[13]
    freshness = raw_f[15]
    caret_heat = raw_f[16]
    scroll = raw_f[17]
    cursor_threat = raw_f[19]
    hunger, moisture, boredom, trust = raw_f[21:25]

    nourish = 0.0
    play = 0.0
    build = 0.0
    pain = 0.0
    # Базовая любознательность выше для свежих/необычных объектов и активного скролла
    curiosity = np.clip(0.35 + 0.35 * freshness + 0.2 * scroll + rng.normal(0, 0.05), 0.0, 1.0)

    # 1. Тепловые ожоги (каретка ввода и центр играющего видео)
    if caret_heat > 0.65 and act in ("touch", "consume", "kick", "drag", "stack"):
        pain += 0.85 * caret_heat  # Обжёгся о каретку!
    if arch == "screen" and is_playing > 0.5 and act in ("touch", "kick", "drag", "stack"):
        pain += 0.75  # Влез внутрь играющего видео — обжёгся!
    if arch == "thorn" and act not in ("hide", "observe"):
        pain += 0.85  # Колючка / резкий поп-ап
    if cursor_threat > 0.7 and trust < 0.4 and act != "hide":
        pain += 0.5 * cursor_threat

    # 2. Еда и питьё цвета (nourish)
    if act == "consume":
        if arch == "hot_crumb":
            # Горячий пирожок: максимально сытный, если свежий и каретка уже отошла!
            safe_factor = max(0.0, 1.0 - max(0.0, caret_heat - 0.55) * 2.2)
            nourish = (0.5 + 0.5 * freshness) * safe_factor * (0.6 + 0.4 * hunger)
        elif arch == "berry":
            nourish = 0.85 * (0.5 + 0.5 * hunger)
        elif arch == "fruit":
            nourish = (0.55 + 0.45 * sat) * (0.5 + 0.5 * max(hunger, moisture))
        elif arch == "nut":
            nourish = 0.5 * hunger
        elif arch == "rope":
            nourish = 0.65 * sat * moisture  # Пьёт цвет со ссылки
        elif arch == "screen":
            # Пить цвет у экрана безопасно, если не лезть в центр при play
            nourish = 0.75 * sat * moisture * (0.4 if is_playing > 0.5 else 1.0)
        elif arch == "sand":
            nourish = 0.12 * hunger  # Сухой песок почти не насыщает

    # 3. Игровой отклик физики (play)
    if act in ("kick", "touch", "prank"):
        if arch in ("toy", "bubble", "berry"):
            play = (0.65 + 0.35 * roundness) * (0.5 + 0.5 * boredom)
        elif arch == "rope":
            play = 0.7 * (0.5 + 0.5 * boredom)
        elif arch == "nut":
            play = 0.45 * (1.0 - area)
        elif act == "prank" and scroll > 0.6:
            play = 0.75 * boredom  # Шалость при думскроллинге хозяина

    # 4. Стройка башен и логова (build)
    if act in ("drag", "stack"):
        if arch in ("nut", "stone", "twig") and roundness < 0.35:
            build = 0.85 if act == "stack" else 0.65
        elif arch in ("sand", "fruit") and act == "drag":
            build = 0.55
        elif roundness > 0.6 and act == "stack":
            build = 0.1  # Круглое скатывается с башни!

    # 5. Наблюдение и укрытие
    if act == "observe":
        if arch in ("screen", "cliff"):
            nourish = 0.45 * sat * moisture if arch == "screen" else 0.0
            play = 0.4
            pain = max(0.0, pain - 0.5)  # На кромке видео безопасно!
    elif act == "hide":
        if arch in ("burrow", "cliff") or pain > 0.3:
            pain = 0.05

    outcomes = np.clip(
        np.array([nourish, play, build, pain, curiosity], dtype=np.float32)
        + rng.normal(0.0, 0.03, size=5).astype(np.float32),
        0.0,
        1.0,
    )
    return outcomes


def build_dataset(n_samples: int = 12000, seed: int = 42):
    rng = np.random.default_rng(seed)
    n_arch = len(ARCHETYPES_14)
    n_act = len(ACTIONS_8)

    X_list, Y_concept_list, Y_outcome_list, meta_rows = [], [], [], []

    for idx in range(n_samples):
        arch_idx = int(rng.integers(0, n_arch))
        act_idx = int(rng.integers(0, n_act))

        raw_f = sample_raw_entity(rng, arch_idx)
        outcomes = simulate_interaction(raw_f, arch_idx, act_idx, rng)

        act_onehot = np.zeros(n_act, dtype=np.float32)
        act_onehot[act_idx] = 1.0

        concept_target = np.zeros(n_arch, dtype=np.float32)
        concept_target[arch_idx] = 1.0

        x_vec = np.concatenate([raw_f, act_onehot])
        X_list.append(x_vec)
        Y_concept_list.append(concept_target)
        Y_outcome_list.append(outcomes)

        if idx < 2000:  # Сохраняем компактную выборку в CSV для визуальной проверки
            row = {name: round(float(val), 4) for name, val in zip(RAW_FEATURE_NAMES, raw_f)}
            row["action"] = ACTIONS_8[act_idx]
            row["target_archetype"] = ARCHETYPES_14[arch_idx]
            for o_name, o_val in zip(["out_nourish", "out_play", "out_build", "out_pain", "out_curiosity"], outcomes):
                row[o_name] = round(float(o_val), 4)
            meta_rows.append(row)

    X = np.stack(X_list)
    Y_concept = np.stack(Y_concept_list)
    Y_outcome = np.stack(Y_outcome_list)

    np.savez_compressed(
        "pet_sandbox_dataset.npz",
        X=X,
        Y_concept=Y_concept,
        Y_outcome=Y_outcome,
        feature_names=np.array(RAW_FEATURE_NAMES + [f"act_{a}" for a in ACTIONS_8]),
        archetypes=np.array(ARCHETYPES_14),
    )
    pd.DataFrame(meta_rows).to_csv("pet_sandbox_sample.csv", index=False)
    print(f"Датасет собран: X={X.shape}, Y_concept={Y_concept.shape}, Y_outcome={Y_outcome.shape}")
    return X, Y_concept, Y_outcome


def train_until_concept_mastery(X, Y_concept, Y_outcome, target_confidence: float = 0.96, max_epochs: int = 80):
    """
    Двухголовая лёгкая сеть:
      33 сырых входа -> скрытый слой (48) ->
        Голова A (14 концептов "что это такое", softmax) -> обучение останавливается при достижении порога >= 0.96
        Голова B (5 исходов действия, sigmoid)
    """
    rng = np.random.default_rng(7)
    in_dim, hid_dim, c_dim, o_dim = X.shape[1], 48, Y_concept.shape[1], Y_outcome.shape[1]

    W1 = rng.normal(0, 0.25, (in_dim, hid_dim)).astype(np.float32)
    b1 = np.zeros(hid_dim, dtype=np.float32)
    Wc = rng.normal(0, 0.2, (hid_dim, c_dim)).astype(np.float32)
    bc = np.zeros(c_dim, dtype=np.float32)
    Wo = rng.normal(0, 0.2, (hid_dim, o_dim)).astype(np.float32)
    bo = np.zeros(o_dim, dtype=np.float32)

    params = [W1, b1, Wc, bc, Wo, bo]
    m_adam = [np.zeros_like(p) for p in params]
    v_adam = [np.zeros_like(p) for p in params]

    split = int(len(X) * 0.85)
    X_tr, X_val = X[:split], X[split:]
    Yc_tr, Yc_val = Y_concept[:split], Y_concept[split:]
    Yo_tr, Yo_val = Y_outcome[:split], Y_outcome[split:]

    step = 0
    batch_size = 128

    for epoch in range(1, max_epochs + 1):
        perm = rng.permutation(len(X_tr))
        for start in range(0, len(X_tr), batch_size):
            step += 1
            idx = perm[start:start + batch_size]
            xb, ycb, yob = X_tr[idx], Yc_tr[idx], Yo_tr[idx]

            # Forward
            h_pre = xb @ W1 + b1
            h = np.tanh(h_pre)

            logits_c = h @ Wc + bc
            logits_c -= logits_c.max(axis=1, keepdims=True)
            exp_c = np.exp(logits_c)
            prob_c = exp_c / exp_c.sum(axis=1, keepdims=True)

            pred_o = 1.0 / (1.0 + np.exp(-(h @ Wo + bo)))

            # Gradients
            n = len(xb)
            d_logits_c = (prob_c - ycb) / n
            d_logits_o = ((pred_o - yob) * pred_o * (1.0 - pred_o)) / n

            gWc = h.T @ d_logits_c
            gbc = d_logits_c.sum(axis=0)
            gWo = h.T @ d_logits_o
            gbo = d_logits_o.sum(axis=0)

            dh = (d_logits_c @ Wc.T + d_logits_o @ Wo.T) * (1.0 - h ** 2)
            gW1 = xb.T @ dh
            gb1 = dh.sum(axis=0)

            grads = [gW1, gb1, gWc, gbc, gWo, gbo]
            lr = 0.015
            for k, (p, g) in enumerate(zip(params, grads)):
                m_adam[k] = 0.9 * m_adam[k] + 0.1 * g
                v_adam[k] = 0.999 * v_adam[k] + 0.001 * (g * g)
                m_hat = m_adam[k] / (1.0 - 0.9 ** step)
                v_hat = v_adam[k] / (1.0 - 0.999 ** step)
                p -= lr * m_hat / (np.sqrt(v_hat) + 1e-8)

        # Проверка фиксации 14 параметров ("поняли, что это такое") на валидации
        h_val = np.tanh(X_val @ W1 + b1)
        lc_val = h_val @ Wc + bc
        lc_val -= lc_val.max(axis=1, keepdims=True)
        pc_val = np.exp(lc_val) / np.exp(lc_val).sum(axis=1, keepdims=True)
        po_val = 1.0 / (1.0 + np.exp(-(h_val @ Wo + bo)))

        concept_acc = float((pc_val.argmax(axis=1) == Yc_val.argmax(axis=1)).mean())
        mean_true_conf = float((pc_val * Yc_val).sum(axis=1).mean())
        outcome_mae = float(np.abs(po_val - Yo_val).mean())

        if epoch % 10 == 0 or concept_acc >= target_confidence:
            print(
                f"Эпоха {epoch:02d} | Точность 14 концептов: {concept_acc:.3f} | "
                f"Уверенность: {mean_true_conf:.3f} | Ошибка исходов (MAE): {outcome_mae:.4f}"
            )
        if concept_acc >= target_confidence and mean_true_conf >= 0.90:
            print(f"Обучение завершено на эпохе {epoch}: 14 концептов зафиксированы (>={target_confidence}).")
            break

    # Сохраняем веса в JSON и пробуем собрать ONNX
    weights_payload = {
        "feature_names": RAW_FEATURE_NAMES + [f"act_{a}" for a in ACTIONS_8],
        "archetypes_14": ARCHETYPES_14,
        "actions_8": ACTIONS_8,
        "W1": np.round(W1, 5).tolist(),
        "b1": np.round(b1, 5).tolist(),
        "Wc": np.round(Wc, 5).tolist(),
        "bc": np.round(bc, 5).tolist(),
        "Wo": np.round(Wo, 5).tolist(),
        "bo": np.round(bo, 5).tolist(),
    }
    with open("pet_brain_v2_weights.json", "w", encoding="utf-8") as fp:
        json.dump(weights_payload, fp, ensure_ascii=False)

    try:
        import onnx
        from onnx import helper as h, numpy_helper as nh

        graph = h.make_graph(
            [
                h.make_node("Gemm", ["x", "W1", "b1"], ["h_pre"]),
                h.make_node("Tanh", ["h_pre"], ["h"]),
                h.make_node("Gemm", ["h", "Wc", "bc"], ["logits_c"]),
                h.make_node("Softmax", ["logits_c"], ["concept_14"], axis=1),
                h.make_node("Gemm", ["h", "Wo", "bo"], ["logits_o"]),
                h.make_node("Sigmoid", ["logits_o"], ["outcome_5"]),
            ],
            "octopus_world_v2",
            [h.make_tensor_value_info("x", onnx.TensorProto.FLOAT, ["batch", in_dim])],
            [
                h.make_tensor_value_info("concept_14", onnx.TensorProto.FLOAT, ["batch", c_dim]),
                h.make_tensor_value_info("outcome_5", onnx.TensorProto.FLOAT, ["batch", o_dim]),
            ],
            [
                nh.from_array(W1, "W1"),
                nh.from_array(b1, "b1"),
                nh.from_array(Wc, "Wc"),
                nh.from_array(bc, "bc"),
                nh.from_array(Wo, "Wo"),
                nh.from_array(bo, "bo"),
            ],
        )
        model = h.make_model(graph, opset_imports=[h.make_opsetid("", 17)])
        model.ir_version = 9
        onnx.checker.check_model(model)
        onnx.save(model, "pet_brain_v2.onnx")
        print("ONNX модель сохранена: pet_brain_v2.onnx")
    except ImportError:
        print("Пакет onnx не установлен в окружении — сохранены веса pet_brain_v2_weights.json (для сборки .onnx установи pip install onnx onnxruntime).")


if __name__ == "__main__":
    X, Y_c, Y_o = build_dataset(n_samples=12000, seed=42)
    train_until_concept_mastery(X, Y_c, Y_o, target_confidence=0.96, max_epochs=80)

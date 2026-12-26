(function () {
  const STORAGE_KEY = "binder4e_state_v1";
  const INDEX_URL = "./sheets/index.json";

  let characters = [];
  let charMap = {};

  let state = loadState();
  let activeCharId = state.activeCharId || "";
  let activeTab = "sheet";
  let powerFilter = "all";
  let powerQuery = "";
  let selectedDefenseIdx = null;
  let openPowers = new Set();

  function defaultCharState(c) {
    return {
      hp: c.stats.maxHp,
      tempHp: 0,
      surges: c.stats.maxSurges,
      pp: c.stats.maxPowerPoints || 0,
      usedPowers: {},
      conditions: {},
      equipped: {}
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { activeCharId: "", chars: {} };
  }

  function saveState() {
    state.activeCharId = activeCharId;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function getCharState(c) {
    if (!state.chars) state.chars = {};
    if (!state.chars[c.id]) {
      state.chars[c.id] = defaultCharState(c);
    }
    return state.chars[c.id];
  }

  function getChar() {
    return charMap[activeCharId] || characters[0];
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function openModal(title, subtitle, bodyHtml) {
    const backdrop = document.getElementById("modalBackdrop");
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalSubtitle").textContent = subtitle || "";
    document.getElementById("modalBody").innerHTML = bodyHtml;
    backdrop.hidden = false;
  }

  function closeModal() {
    const backdrop = document.getElementById("modalBackdrop");
    if (backdrop) backdrop.hidden = true;
  }

  function renderBreakdownHtml(calc, options) {
    const opts = options || {};
    const rows = [];
    if (opts.includeBase && calc.base !== undefined) {
      rows.push(`<div class="bd-row"><span class="bd-label">${esc(opts.baseLabel || calc.baseLabel || "Base")}</span><span class="bd-val">${calc.base}</span></div>`);
    }
    for (const x of calc.applied || []) {
      const sign = x.value >= 0 ? "+" : "";
      const typeLabel = x.type && x.type !== "untyped" && x.type !== "unnamed" ? x.type : "";
      rows.push(
        `<div class="bd-row ${x.value < 0 ? "penalty" : ""}">
          <span class="bd-label">${esc(x.label)}${typeLabel ? `<span class="bd-type">(${esc(typeLabel)})</span>` : ""}</span>
          <span class="bd-val">${sign}${x.value}</span>
        </div>`
      );
    }
    let html = `<div class="bd-list">${rows.join("")}</div>`;
    if (opts.totalLabel !== null) {
      const totalDisplay = opts.signed && calc.total >= 0 ? `+${calc.total}` : String(calc.total);
      html += `<div class="bd-total"><span>${esc(opts.totalLabel || "Total")}</span><span>${esc(totalDisplay)}</span></div>`;
    }
    if (calc.overridden && calc.overridden.length > 0) {
      html += `<div class="bd-section-label">Ignorados (não acumula)</div><div class="bd-list">`;
      html += calc.overridden
        .map(
          (o) =>
            `<div class="bd-row ignored">
              <span class="bd-label">${esc(o.label)} <span class="bd-type">(${esc(o.type)})</span></span>
              <span class="bd-val">+${o.value}</span>
            </div>`
        )
        .join("");
      html += `</div>`;
    }
    if (opts.note) {
      html += `<div class="bd-note">${esc(opts.note)}</div>`;
    }
    return html;
  }

  function updateHeader() {
    const c = getChar();
    document.documentElement.style.setProperty("--accent", c.accent);
    document.getElementById("brandDot").style.background = c.accent;
    document.getElementById("brandDot").style.boxShadow = `0 0 12px ${c.accent}`;
    document.getElementById("charName").textContent = `${c.name} (${c.alias})`;
    document.getElementById("charSub").textContent = c.subtitle;

    const switcher = document.getElementById("charSwitcher");
    if (switcher) {
      switcher.innerHTML = characters
        .map(
          (ch) =>
            `<button class="switch-btn ${ch.id === activeCharId ? "active" : ""}" data-char="${esc(ch.id)}" type="button">${esc(ch.name)}</button>`
        )
        .join("");
      switcher.querySelectorAll(".switch-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeCharId = btn.dataset.char;
          selectedDefenseIdx = null;
          powerQuery = "";
          saveState();
          render();
          window.scrollTo({ top: 0, behavior: "instant" });
        });
      });
    }
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === activeTab);
    });
  }

  function render() {
    updateHeader();
    const content = document.getElementById("content");
    const c = getChar();
    if (activeTab === "sheet") {
      content.innerHTML = renderSheet(c);
      bindSheetEvents(c);
      bindTriggerLinks(c);
    } else if (activeTab === "powers") {
      content.innerHTML = renderPowers(c);
      bindPowerEvents(c);
    } else if (activeTab === "attacks") {
      content.innerHTML = renderAttacks(c);
      bindAttackEvents(c);
      bindTriggerLinks(c);
    } else {
      content.innerHTML = renderMore(c);
      bindMoreEvents(c);
    }
  }

  function renderSheet(c) {
    const cs = getCharState(c);
    if (!cs.conditions) cs.conditions = {};
    const pct = Math.max(0, Math.min(100, (cs.hp / c.stats.maxHp) * 100));
    const bloodiedPct = (c.stats.bloodied / c.stats.maxHp) * 100;
    const isBloodied = cs.hp <= c.stats.bloodied;

    const liveAll = window.calc4E ? window.calc4E.computeAllDefenses(c, cs.conditions, cs.equipped) : null;
    const baseAll = window.calc4E ? window.calc4E.computeAllDefenses(c, {}, cs.equipped) : null;
    const initCalc = window.calc4E ? window.calc4E.computeInitiative(c, cs.conditions, cs.equipped) : null;
    const speedCalc = window.calc4E ? window.calc4E.computeSpeed(c, cs.conditions, cs.equipped) : null;
    const skillsCalc = window.calc4E ? window.calc4E.computeAllSkills(c, cs.conditions, cs.equipped) : null;
    const percSkill = skillsCalc ? skillsCalc.find((s) => s.name.toLowerCase() === "perception") : null;
    const insightSkill = skillsCalc ? skillsCalc.find((s) => s.name.toLowerCase() === "insight") : null;
    const passivePerc = percSkill ? 10 + percSkill.total : c.stats.passivePerception;
    const passiveIns = insightSkill ? 10 + insightSkill.total : c.stats.passiveInsight;
    const sharedConditions = liveAll
      ? liveAll.conditions.filter((cond) => !cond.auto || cond.active)
      : [];
    const DEFENSE_ORDER = ["AC", "Fortitude", "Reflex", "Will"];
    const legacyDefMap = Object.fromEntries((c.defenses || []).map((d) => [d.name, d]));
    const defensesToRender = DEFENSE_ORDER.map((name) => {
      const calc = liveAll && liveAll.defenses[name];
      if (calc) {
        const baseVal = baseAll && baseAll.defenses[name] ? baseAll.defenses[name].total : calc.total;
        return {
          name,
          total: calc.total,
          breakdown: calc.breakdown,
          note: "",
          overridden: calc.overridden,
          live: true,
          boosted: calc.total > baseVal
        };
      }
      const fallback = legacyDefMap[name] || { name, total: "—", breakdown: "", note: "" };
      return { ...fallback, live: false, boosted: false, overridden: [] };
    });

    const defDetail =
      selectedDefenseIdx !== null && defensesToRender[selectedDefenseIdx]
        ? defensesToRender[selectedDefenseIdx]
        : null;

    return `
      <section class="card">
        <div class="hp-header">
          <div class="hp-value">${cs.hp} <small>/ ${c.stats.maxHp} HP${cs.tempHp > 0 ? ` (+${cs.tempHp} temp)` : ""}</small></div>
          ${isBloodied ? `<span class="bloodied-badge">BLOODIED</span>` : `<span style="font-size:0.75rem;color:var(--text-muted)">Bloodied: ${c.stats.bloodied}</span>`}
        </div>
        <div class="hp-bar-wrap">
          <div class="hp-bar-fill ${isBloodied ? "bloodied" : ""}" style="width:${pct}%"></div>
          <div class="hp-bloodied-mark" style="left:${bloodiedPct}%" title="Bloodied"></div>
        </div>
        <div class="btn-row">
          <button class="mini-btn dmg" data-hp="-10">−10</button>
          <button class="mini-btn dmg" data-hp="-5">−5</button>
          <button class="mini-btn dmg" data-hp="-1">−1</button>
          <button class="mini-btn heal" data-hp="1">+1</button>
          <button class="mini-btn heal" data-hp="5">+5</button>
          <button class="mini-btn heal" data-hp="10">+10</button>
        </div>

        <div class="counters-grid" style="${c.stats.maxPowerPoints > 0 ? "" : "grid-template-columns:1fr"}">
          <div class="counter-box">
            <div class="counter-top">
              <span>Surges (cura +${c.stats.surgeValue})</span>
              <span class="counter-val">${cs.surges}/${c.stats.maxSurges}</span>
            </div>
            <div class="counter-actions">
              <button data-surge="spend" title="Gastar surge e curar">Gastar</button>
              <button data-surge="-1">−</button>
              <button data-surge="1">+</button>
            </div>
          </div>
          ${
            c.stats.maxPowerPoints > 0
              ? `
            <div class="counter-box">
              <div class="counter-top">
                <span>Power Points</span>
                <span class="counter-val">${cs.pp}/${c.stats.maxPowerPoints}</span>
              </div>
              <div class="counter-actions">
                <button data-pp="-1">−1</button>
                <button data-pp="-2">−2</button>
                <button data-pp="1">+</button>
              </div>
            </div>`
              : ""
          }
        </div>

        <div class="rest-row" style="margin-top:8px">
          <button class="rest-btn" data-temp="prompt">Temp HP: ${cs.tempHp}</button>
          <button class="rest-btn" data-temp="clear">Zerar Temp HP</button>
        </div>

        <div class="rest-row">
          <button class="rest-btn" data-rest="short">Short Rest</button>
          <button class="rest-btn primary" data-rest="extended">Extended Rest</button>
        </div>
      </section>

      <section class="card">
        <div class="card-title">
          <span>Defesas</span>
          <span style="font-weight:500;text-transform:none">toque para detalhes</span>
        </div>
        <div class="def-grid">
          ${defensesToRender
            .map(
              (d, i) => `
            <button class="def-box ${d.live ? "live" : ""} ${d.boosted ? "boosted" : ""}" data-def="${i}" type="button">
              <div class="label">${esc(d.name)}${d.live ? " ●" : ""}</div>
              <div class="value">${d.total}</div>
            </button>`
            )
            .join("")}
        </div>
        ${
          sharedConditions.length > 0
            ? `<div class="cond-row">
                ${sharedConditions
                  .map((cond) => {
                    const classes = ["cond-chip"];
                    if (cond.active) classes.push("active");
                    if (cond.auto) classes.push("auto");
                    const suffix = cond.auto ? " • auto" : "";
                    const disabled = cond.auto || !cond.available ? "disabled" : "";
                    return `<button class="${classes.join(" ")}" ${cond.auto ? "" : `data-cond="${esc(cond.id)}"`} ${disabled} type="button" title="${esc(cond.source)}">${esc(cond.label)} (+${cond.value}${cond.type !== "untyped" ? " " + esc(cond.type) : ""}${suffix})</button>`;
                  })
                  .join("")}
              </div>`
            : ""
        }

        <div class="quick-stats">
          <button class="qstat" data-modal="initiative" type="button">
            <div class="k">Iniciativa${initCalc ? " ●" : ""}</div>
            <div class="v">${esc(initCalc ? initCalc.formatted : c.stats.initiative)}${initCalc && initCalc.note ? `<div style="font-size:0.68rem;font-weight:500;color:var(--text-muted);margin-top:2px">${esc(initCalc.note)}</div>` : ""}</div>
          </button>
          <button class="qstat" data-modal="speed" type="button">
            <div class="k">Speed${speedCalc ? " ●" : ""}</div>
            <div class="v">${esc(speedCalc ? speedCalc.formatted : c.stats.speed)}</div>
          </button>
          <button class="qstat" data-modal="passives" type="button">
            <div class="k">Perception / Insight${skillsCalc ? " ●" : ""}</div>
            <div class="v">${passivePerc} / ${passiveIns}</div>
          </button>
          <div class="qstat"><div class="k">Visão</div><div class="v">${esc((c.race && typeof c.race === "object" && c.race.vision) || c.stats.vision || "Normal")}</div></div>
        </div>
        ${c.stats.resistances ? `<div class="def-detail" style="margin-top:8px"><strong>Resistência:</strong> ${esc(c.stats.resistances)}</div>` : ""}
        ${(window.calc4E ? window.calc4E.getOriginNotesForTarget(c, "sheet", cs.equipped, cs.conditions) : [])
          .map((n) => `<div class="bd-note" style="margin-top:8px">${esc(n)}</div>`)
          .join("")}
      </section>

      <section class="card">
        <div class="card-title">Atributos</div>
        <div class="ability-grid">
          ${c.abilities
            .map(
              (a) => `
            <div class="ab-box">
              <div class="k">${a.key}</div>
              <div class="m">${a.mod}</div>
              <div class="s">${a.score}</div>
            </div>`
            )
            .join("")}
        </div>
      </section>

      <section class="card">
        <div class="card-title">Triggers Rápidos</div>
        ${renderTriggerButtons(c)}
      </section>
    `;
  }

  function resolveTriggerTarget(c, rawName) {
    const clean = String(rawName || "")
      .replace(/\s*\([^)]*\)\s*/g, " ")
      .trim()
      .toLowerCase();
    const words = clean.split(/\s+/).filter((w) => w.length >= 3);

    // 1) Powers (exact or prefix match)
    const power = (c.powers || []).find((p) => {
      const pn = p.name.toLowerCase();
      return pn === clean || pn.includes(clean) || clean.includes(pn);
    });
    if (power) return { tab: "powers", type: "power", id: power.id };

    // 2) Equipment (exact/partial or shared significant words, e.g. "Dilatory Armor" -> "Dilatory Scale Armor +3")
    const eq = (c.equipment || []).find((e) => {
      const en = e.name.toLowerCase();
      if (en === clean || en.includes(clean) || clean.includes(en)) return true;
      return words.length >= 2 && words.every((w) => en.includes(w));
    });
    if (eq) return { tab: "more", type: "equip", id: eq.id || eq.name };

    // 3) Feats
    const feat = (c.feats || []).find((f) => {
      const fn = f.name.toLowerCase();
      return fn === clean || fn.includes(clean) || clean.includes(fn);
    });
    if (feat) return { tab: "more", type: "feat", id: feat.name };

    // 4) Extras (match name or body text, e.g. "Virtue of Cunning" -> "Bardic Virtue")
    const extra = (c.extras || []).find((ex) => {
      const en = ex.name.toLowerCase();
      const et = String(ex.text || "").toLowerCase();
      return en === clean || en.includes(clean) || clean.includes(en) || (words.length >= 2 && words.every((w) => en.includes(w) || et.includes(w)));
    });
    if (extra) return { tab: "more", type: "extra", id: extra.name };

    return null;
  }

  function renderTriggerButtons(c) {
    return (c.triggers || [])
      .map((t, i) => {
        const target = resolveTriggerTarget(c, t.power);
        if (target) {
          return `<button class="trigger-item trigger-link" data-trigger-idx="${i}" type="button">
            <strong>${esc(t.power)}</strong>
            ${esc(t.when)}
          </button>`;
        }
        return `<div class="trigger-item">
          <strong>${esc(t.power)}</strong>
          ${esc(t.when)}
        </div>`;
      })
      .join("");
  }

  function bindTriggerLinks(c) {
    document.querySelectorAll("[data-trigger-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = c.triggers[Number(btn.dataset.triggerIdx)];
        if (!t) return;
        const target = resolveTriggerTarget(c, t.power);
        if (!target) return;

        if (target.tab === "powers") {
          powerFilter = "all";
          powerQuery = "";
          openPowers.add(target.id);
          activeTab = "powers";
          render();
          requestAnimationFrame(() => {
            const el = document.querySelector(`[data-power-card="${CSS.escape(target.id)}"]`);
            if (el) {
              el.scrollIntoView({ behavior: "smooth", block: "center" });
              el.classList.add("flash-target");
              setTimeout(() => el.classList.remove("flash-target"), 950);
            }
          });
        } else if (target.tab === "more") {
          activeTab = "more";
          render();
          requestAnimationFrame(() => {
            const attr = target.type === "equip" ? "data-equip-card" : target.type === "feat" ? "data-feat-card" : "data-extra-card";
            const el = document.querySelector(`[${attr}="${CSS.escape(target.id)}"]`);
            if (el) {
              const details = el.closest("details");
              if (details) details.open = true;
              el.scrollIntoView({ behavior: "smooth", block: "center" });
              el.classList.add("flash-target");
              setTimeout(() => el.classList.remove("flash-target"), 950);
            }
          });
        }
      });
    });
  }

  function bindSheetEvents(c) {
    const cs = getCharState(c);
    document.querySelectorAll("[data-hp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.dataset.hp);
        if (delta < 0 && cs.tempHp > 0) {
          let dmg = Math.abs(delta);
          const absorbed = Math.min(cs.tempHp, dmg);
          cs.tempHp -= absorbed;
          dmg -= absorbed;
          cs.hp = Math.max(0, cs.hp - dmg);
        } else {
          cs.hp = Math.max(0, Math.min(c.stats.maxHp, cs.hp + delta));
        }
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-surge]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const action = btn.dataset.surge;
        if (action === "spend") {
          if (cs.surges <= 0) return showToast("Sem surges restantes!");
          cs.surges -= 1;
          cs.hp = Math.min(c.stats.maxHp, cs.hp + c.stats.surgeValue);
          showToast(`+ ${c.stats.surgeValue} HP (1 surge gasto)`);
        } else {
          cs.surges = Math.max(0, Math.min(c.stats.maxSurges, cs.surges + Number(action)));
        }
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-pp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cs.pp = Math.max(0, Math.min(c.stats.maxPowerPoints, cs.pp + Number(btn.dataset.pp)));
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-temp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.temp;
        if (val === "clear") {
          cs.tempHp = 0;
        } else if (val === "prompt") {
          const input = window.prompt("Definir Temp HP:", String(cs.tempHp));
          if (input !== null) {
            const parsed = parseInt(input, 10);
            if (!Number.isNaN(parsed) && parsed >= 0) cs.tempHp = parsed;
          }
        } else {
          cs.tempHp = Math.max(cs.tempHp, Number(val));
        }
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-rest]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const type = btn.dataset.rest;
        if (type === "short") {
          c.powers.forEach((p) => {
            if (p.usage === "encounter") delete cs.usedPowers[p.id];
          });
          cs.pp = c.stats.maxPowerPoints || 0;
          cs.tempHp = 0;
          showToast("Short Rest: Powers Encounter e PP restaurados");
        } else {
          if (!window.confirm("Fazer Extended Rest? Restaura HP, Surges, PP e todos os powers.")) return;
          state.chars[c.id] = defaultCharState(c);
          showToast("Extended Rest completo!");
        }
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-def]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.def);
        const order = ["AC", "Fortitude", "Reflex", "Will"];
        const name = order[idx];
        const liveAll = window.calc4E ? window.calc4E.computeAllDefenses(c, cs.conditions, cs.equipped) : null;
        const calc = liveAll && liveAll.defenses[name];
        if (!calc) return;
        openModal(
          `${name} ${calc.total}`,
          "Defesa • cálculo em tempo real",
          renderBreakdownHtml(calc, { includeBase: true, totalLabel: name })
        );
      });
    });

    const initBtn = document.querySelector('[data-modal="initiative"]');
    if (initBtn) {
      initBtn.addEventListener("click", () => {
        if (!window.calc4E) return;
        const calc = window.calc4E.computeInitiative(c, cs.conditions, cs.equipped);
        openModal(
          `Iniciativa ${calc.formatted}`,
          "Cálculo em tempo real",
          renderBreakdownHtml(calc, { includeBase: false, signed: true, totalLabel: "Total", note: calc.note })
        );
      });
    }

    const speedBtn = document.querySelector('[data-modal="speed"]');
    if (speedBtn) {
      speedBtn.addEventListener("click", () => {
        if (!window.calc4E) return;
        const calc = window.calc4E.computeSpeed(c, cs.conditions, cs.equipped);
        openModal(
          `Speed ${calc.formatted}`,
          "Cálculo em tempo real",
          renderBreakdownHtml(calc, { includeBase: true, totalLabel: "Total", note: calc.note })
        );
      });
    }

    const passivesBtn = document.querySelector('[data-modal="passives"]');
    if (passivesBtn) {
      passivesBtn.addEventListener("click", () => {
        if (!window.calc4E) return;
        const skills = window.calc4E.computeAllSkills(c, cs.conditions, cs.equipped);
        const perc = skills.find((s) => s.name.toLowerCase() === "perception");
        const ins = skills.find((s) => s.name.toLowerCase() === "insight");
        let html = "";
        if (perc) {
          html += `<div class="bd-section-label">Passive Perception (${10 + perc.total})</div>`;
          html += renderBreakdownHtml(
            { base: 10, applied: perc.applied, overridden: perc.overridden, total: 10 + perc.total },
            { includeBase: true, totalLabel: "Passive Perception" }
          );
        }
        if (ins) {
          html += `<div class="bd-section-label" style="margin-top:10px">Passive Insight (${10 + ins.total})</div>`;
          html += renderBreakdownHtml(
            { base: 10, applied: ins.applied, overridden: ins.overridden, total: 10 + ins.total },
            { includeBase: true, totalLabel: "Passive Insight" }
          );
        }
        openModal("Perception / Insight", "Valores passivos (10 + skill)", html);
      });
    }

    document.querySelectorAll("[data-cond]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!cs.conditions) cs.conditions = {};
        const id = btn.dataset.cond;
        cs.conditions[id] = !cs.conditions[id];
        if (selectedDefenseIdx === null) selectedDefenseIdx = 0;
        saveState();
        render();
      });
    });
  }

  function getUsedCount(cs, p) {
    return Number(cs.usedPowers[p.id] || 0);
  }

  function isSpent(cs, p) {
    return p.maxUses > 0 && getUsedCount(cs, p) >= p.maxUses;
  }

  function renderPowers(c) {
    const cs = getCharState(c);
    const q = powerQuery.trim().toLowerCase();

    const filtered = c.powers.filter((p) => {
      if (powerFilter === "available" && isSpent(cs, p)) return false;
      if (["at-will", "encounter", "daily"].includes(powerFilter) && p.usage !== powerFilter) return false;
      if (!q) return true;
      const hay = [
        p.name,
        p.source,
        p.action,
        p.range,
        p.keywords.join(" "),
        p.lines.map((l) => l.text).join(" ")
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const filters = [
      { id: "all", label: `Todos (${c.powers.length})` },
      { id: "available", label: "Disponíveis" },
      { id: "at-will", label: "At-Will" },
      { id: "encounter", label: "Encounter" },
      { id: "daily", label: "Daily" }
    ];

    return `
      <input id="powerSearch" class="search-input" type="search" placeholder="Buscar power, keyword, ação..." value="${esc(powerQuery)}">
      <div class="filter-row">
        ${filters
          .map(
            (f) => `<button class="chip ${powerFilter === f.id ? "active" : ""}" data-filter="${f.id}" type="button">${f.label}</button>`
          )
          .join("")}
      </div>
      ${
        filtered.length === 0
          ? `<div class="empty">Nenhum power encontrado.</div>`
          : filtered
              .map((p) => {
                const used = getUsedCount(cs, p);
                const spent = isSpent(cs, p);
                const open = openPowers.has(p.id);
                let control = "";
                if (p.maxUses === 1) {
                  control = `<button class="use-toggle" data-toggle-power="${p.id}" type="button">${spent ? "Usado" : "Usar"}</button>`;
                } else if (p.maxUses > 1) {
                  control = `<div class="use-pips" title="Usos restantes">
                    ${Array.from({ length: p.maxUses })
                      .map(
                        (_, i) =>
                          `<button class="pip ${i < used ? "used" : ""}" data-pip-power="${p.id}" data-pip-idx="${i}" type="button" aria-label="Uso ${i + 1}"></button>`
                      )
                      .join("")}
                  </div>`;
                }
                return `
                  <article class="power-card ${p.usage} ${spent ? "spent" : ""} ${open ? "open" : ""}" data-power-card="${p.id}">
                    <div class="power-header" data-expand-power="${p.id}">
                      <div class="power-header-main">
                        <div class="power-name">${esc(p.name)}</div>
                        <div class="power-meta">${esc(p.usageLabel)} • ${esc(p.action)} • ${esc(p.range)}</div>
                        ${p.quickAttack ? `<div class="power-quick">${esc(p.quickAttack)}</div>` : ""}
                      </div>
                      ${control}
                    </div>
                    <div class="power-body">
                      <div class="power-tags">
                        <span class="tag">${esc(p.source)}</span>
                        ${p.keywords.map((k) => `<span class="tag">${esc(k)}</span>`).join("")}
                      </div>
                      ${p.flavor ? `<p class="power-flavor">${esc(p.flavor)}</p>` : ""}
                      ${p.lines
                        .map(
                          (l) => `<div class="power-line"><strong>${esc(l.label)}:</strong> ${esc(l.text)}</div>`
                        )
                        .join("")}
                      ${
                        p.augments
                          ? p.augments
                              .map(
                                (a) =>
                                  `<div class="augment-box"><strong>Augment ${a.cost}:</strong> ${esc(a.text)}</div>`
                              )
                              .join("")
                          : ""
                      }
                    </div>
                  </article>`;
              })
              .join("")
      }
    `;
  }

  function bindPowerEvents(c) {
    const cs = getCharState(c);
    const search = document.getElementById("powerSearch");
    if (search) {
      search.addEventListener("input", (e) => {
        powerQuery = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const next = document.getElementById("powerSearch");
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      });
    }

    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        powerFilter = btn.dataset.filter;
        render();
      });
    });

    document.querySelectorAll("[data-expand-power]").forEach((hdr) => {
      hdr.addEventListener("click", (e) => {
        if (e.target.closest("[data-toggle-power]") || e.target.closest("[data-pip-power]")) return;
        const id = hdr.dataset.expandPower;
        if (openPowers.has(id)) openPowers.delete(id);
        else openPowers.add(id);
        const card = hdr.closest(".power-card");
        if (card) card.classList.toggle("open", openPowers.has(id));
      });
    });

    document.querySelectorAll("[data-toggle-power]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.togglePower;
        const used = cs.usedPowers[id] || 0;
        cs.usedPowers[id] = used >= 1 ? 0 : 1;
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-pip-power]").forEach((pip) => {
      pip.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = pip.dataset.pipPower;
        const idx = Number(pip.dataset.pipIdx);
        const used = cs.usedPowers[id] || 0;
        cs.usedPowers[id] = idx < used ? idx : idx + 1;
        saveState();
        render();
      });
    });
  }

  function renderAttacks(c) {
    const cs = getCharState(c);
    if (!cs.conditions) cs.conditions = {};
    if (!cs.equipped) cs.equipped = {};
    const liveBasics = window.calc4E ? window.calc4E.computeBasicAttacks(c, cs.conditions, cs.equipped) : [];
    const sharedConditions = window.calc4E
      ? window.calc4E.getSharedConditions(c, cs.conditions, cs.equipped).filter((cond) => !cond.auto || cond.active)
      : [];

    return `
      ${
        sharedConditions.length > 0
          ? `<section class="card">
              <div class="card-title">Condições ativas</div>
              <div class="cond-row" style="margin-top:0">
                ${sharedConditions
                  .map((cond) => {
                    const classes = ["cond-chip"];
                    if (cond.active) classes.push("active");
                    if (cond.auto) classes.push("auto");
                    const suffix = cond.auto ? " • auto" : "";
                    const disabled = cond.auto || !cond.available ? "disabled" : "";
                    return `<button class="${classes.join(" ")}" ${cond.auto ? "" : `data-atk-cond="${esc(cond.id)}"`} ${disabled} type="button" title="${esc(cond.source)}">${esc(cond.label)}${suffix}</button>`;
                  })
                  .join("")}
              </div>
            </section>`
          : ""
      }
      <section class="card">
        <div class="card-title">
          <span>Ataques Básicos${liveBasics.length > 0 ? " ●" : ""}</span>
          <span style="font-weight:500;text-transform:none">toque para detalhes</span>
        </div>
        ${
          liveBasics.length > 0
            ? liveBasics
                .map(
                  (a, i) => `
                <button class="attack-card" data-basic-atk="${i}" type="button" style="width:100%;text-align:left;color:inherit;font:inherit;cursor:pointer">
                  <div class="attack-head">
                    <span class="attack-name">${esc(a.name)}${a.twoHanded ? " (2 mãos)" : ""}</span>
                    <div style="display:flex;align-items:center;gap:6px">
                      ${
                        a.versatile
                          ? `<span class="equip-toggle ${a.twoHanded ? "equipped" : ""}" data-toggle-hands="${esc(a.id)}" role="button" tabindex="0">${a.twoHanded ? "2 mãos" : "1 mão"}</span>`
                          : ""
                      }
                      <span class="attack-hit">${esc(a.hitFormatted)}</span>
                    </div>
                  </div>
                  <div class="attack-nums">
                    <span>Dano: <strong>${esc(a.damageFormatted)}</strong></span>
                    <span>Crítico: <strong>${esc(a.critFormatted)}</strong></span>
                  </div>
                  ${a.extras ? `<div class="attack-extra">${esc(a.extras)}</div>` : ""}
                </button>`
                )
                .join("")
            : `<div class="empty">Nenhuma arma equipada em Main-hand.</div>`
        }
      </section>

      <section class="card">
        <div class="card-title">
          <span>Power Attacks${window.calc4E ? " ●" : ""}</span>
          <span style="font-weight:500;text-transform:none">toque para detalhes</span>
        </div>
        ${(window.calc4E ? window.calc4E.computePowerAttacks(c, cs.conditions, cs.equipped) : [])
          .map(
            (a, i) => `
          <button class="attack-card" data-power-atk="${i}" type="button" style="width:100%;text-align:left;color:inherit;font:inherit;cursor:pointer">
            <div class="attack-head">
              <span class="attack-name">${esc(a.name)}${a.twoHanded ? " (2 mãos)" : ""}</span>
              <span class="attack-hit">${esc(a.hitFormatted)}${a.defense ? ` <small style="font-weight:600;color:var(--text-muted)">vs ${esc(a.defense)}</small>` : ""}</span>
            </div>
            <div class="attack-nums">
              <span>Dano: <strong>${esc(a.damageFormatted)}</strong></span>
              <span>Crítico: <strong>${esc(a.critFormatted)}</strong></span>
            </div>
            ${a.extras ? `<div class="attack-extra">${esc(a.extras)}</div>` : ""}
          </button>`
          )
          .join("")}
      </section>

      <section class="card">
        <div class="card-title">Power Triggers</div>
        ${renderTriggerButtons(c)}
      </section>
    `;
  }

  function bindAttackEvents(c) {
    const cs = getCharState(c);
    if (!cs.conditions) cs.conditions = {};
    if (!cs.equipped) cs.equipped = {};

    document.querySelectorAll("[data-atk-cond]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.atkCond;
        cs.conditions[id] = !cs.conditions[id];
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-toggle-hands]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!cs.lastOffHand) cs.lastOffHand = {};
        const weaponId = btn.dataset.toggleHands;
        const equippedOffHand = (c.equipment || []).find(
          (item) => item.slot === "off-hand" && window.calc4E && window.calc4E.isItemEquipped(item, cs.equipped)
        );
        if (equippedOffHand) {
          const oid = equippedOffHand.id || equippedOffHand.name;
          cs.lastOffHand[weaponId] = oid;
          cs.equipped[oid] = false;
          showToast("Empunhadura: 2 mãos (+1 dano Versatile)");
        } else {
          const prevId = cs.lastOffHand[weaponId];
          const restore =
            (prevId && (c.equipment || []).find((i) => (i.id || i.name) === prevId && i.slot === "off-hand")) ||
            (c.equipment || []).find((i) => i.slot === "off-hand");
          if (restore) {
            const rid = restore.id || restore.name;
            cs.equipped[rid] = true;
            showToast(`Empunhadura: 1 mão (${restore.name})`);
          } else {
            return showToast("Nenhum item off-hand para equipar");
          }
        }
        saveState();
        render();
      });
    });

    document.querySelectorAll("[data-basic-atk]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!window.calc4E) return;
        const idx = Number(btn.dataset.basicAtk);
        const atk = window.calc4E.computeBasicAttacks(c, cs.conditions, cs.equipped)[idx];
        if (!atk) return;
        let html = `<div class="bd-section-label">Acerto (${esc(atk.hitFormatted)})</div>`;
        html += renderBreakdownHtml(atk.hit, { includeBase: false, signed: true, totalLabel: "Total Acerto" });
        html += `<div class="bd-section-label" style="margin-top:10px">Dano (${esc(atk.damageFormatted)})</div>`;
        html += `<div class="bd-list"><div class="bd-row"><span class="bd-label">Base da arma</span><span class="bd-val">${esc(atk.damageDice)}</span></div></div>`;
        html += renderBreakdownHtml(atk.damage, { includeBase: false, signed: true, totalLabel: "Bônus fixo" });
        html += `<div class="bd-section-label" style="margin-top:10px">Crítico</div>`;
        html += `<div class="bd-note"><strong>${esc(atk.critFormatted)}</strong> (máximo da arma + bônus fixo${atk.critDice ? ` + ${esc(atk.critDice)} de enhancement` : ""})</div>`;
        if (atk.extras) {
          html += `<div class="bd-section-label" style="margin-top:10px">Extras</div>`;
          html += `<div class="bd-note">${esc(atk.extras)}</div>`;
        }
        openModal(
          atk.name,
          `Ataque Básico • ${atk.attackType === "ranged" ? "Ranged" : "Melee"}${atk.twoHanded ? " • 2 mãos" : ""}`,
          html
        );
      });
    });
    document.querySelectorAll("[data-power-atk]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!window.calc4E) return;
        const idx = Number(btn.dataset.powerAtk);
        const atk = window.calc4E.computePowerAttacks(c, cs.conditions, cs.equipped)[idx];
        if (!atk) return;
        let html = `<div class="bd-section-label">Acerto (${esc(atk.hitFormatted)}${atk.defense ? ` vs ${esc(atk.defense)}` : ""})</div>`;
        html += renderBreakdownHtml(atk.hit, { includeBase: false, signed: true, totalLabel: "Total Acerto" });
        if (!atk.noDamage && atk.damage) {
          html += `<div class="bd-section-label" style="margin-top:10px">Dano (${esc(atk.damageFormatted)})</div>`;
          if (atk.damageDice) {
            html += `<div class="bd-list"><div class="bd-row"><span class="bd-label">Dados do poder</span><span class="bd-val">${esc(atk.damageDice)}</span></div></div>`;
          }
          html += renderBreakdownHtml(atk.damage, { includeBase: false, signed: true, totalLabel: "Bônus fixo" });
          html += `<div class="bd-section-label" style="margin-top:10px">Crítico</div>`;
          html += `<div class="bd-note"><strong>${esc(atk.critFormatted)}</strong></div>`;
        }
        if (atk.extras) {
          html += `<div class="bd-section-label" style="margin-top:10px">Extras</div>`;
          html += `<div class="bd-note">${esc(atk.extras)}</div>`;
        }
        const sub = `${atk.kind === "implement" ? "Implement" : "Weapon"} • ${atk.gearName}${atk.keywords.length ? ` • ${atk.keywords.join(", ")}` : ""}`;
        openModal(atk.name, sub, html);
      });
    });
  }

  function renderMore(c) {
    const cs = getCharState(c);
    if (!cs.equipped) cs.equipped = {};
    const slotLabels = (window.calc4E && window.calc4E.SLOT_LABELS) || {};
    return `
      <details class="section" open>
        <summary>Algoritmo (Tática)</summary>
        <div class="section-body">
          ${c.algorithm.map((step) => `<div class="list-item">${esc(step)}</div>`).join("")}
        </div>
      </details>

      <details class="section">
        <summary>Skills (${c.skills.length})</summary>
        <div class="section-body">
          <div class="skill-grid">
            ${(window.calc4E ? window.calc4E.computeAllSkills(c, cs.conditions, cs.equipped) : c.skills)
              .map(
                (s) => `
              <button class="skill-row ${s.trained ? "trained" : ""}" data-skill="${esc(s.name)}" type="button">
                <span>${esc(s.name)} <small style="color:var(--text-muted)">(${s.ability})${s.trained ? " ★" : ""}</small></span>
                <span class="tot">${s.total >= 0 ? `+${s.total}` : s.total}</span>
              </button>`
              )
              .join("")}
          </div>
        </div>
      </details>

      <details class="section" open>
        <summary>Equipamentos (${c.equipment.length})</summary>
        <div class="section-body">
          ${c.equipment
            .map((eq) => {
              const id = eq.id || eq.name;
              const isEq = window.calc4E ? window.calc4E.isItemEquipped(eq, cs.equipped) : eq.equipped !== false;
              const slotLabel = eq.slot ? slotLabels[eq.slot] || eq.slot : "";
              return `
            <div class="list-item equip-item ${isEq ? "" : "unequipped"}" data-equip-card="${esc(id)}">
              <div class="title"><span>${esc(eq.name)}</span><span class="subtag">${esc(eq.tag)}</span></div>
              <div class="equip-controls">
                <button class="equip-toggle ${isEq ? "equipped" : ""}" data-equip-id="${esc(id)}" type="button">
                  ${isEq ? "Equipado" : "Desequipado"}
                </button>
                ${slotLabel ? `<span class="slot-badge">${esc(slotLabel)}</span>` : ""}
              </div>
              ${eq.text ? `<p>${esc(eq.text)}</p>` : ""}
            </div>`;
            })
            .join("")}
        </div>
      </details>

      <details class="section">
        <summary>Feats (${c.feats.length})</summary>
        <div class="section-body">
          ${c.feats
            .map(
              (f) => `
            <div class="list-item" data-feat-card="${esc(f.name)}">
              <div class="title"><span>${esc(f.name)}</span></div>
              ${f.text ? `<p>${esc(f.text)}</p>` : ""}
            </div>`
            )
            .join("")}
        </div>
      </details>

      <details class="section">
        <summary>Extras & Features (${c.extras.length})</summary>
        <div class="section-body">
          ${c.extras
            .map(
              (ex) => `
            <div class="list-item" data-extra-card="${esc(ex.name)}">
              <div class="title"><span>${esc(ex.name)}</span></div>
              ${ex.text ? `<p>${esc(ex.text)}</p>` : ""}
            </div>`
            )
            .join("")}
        </div>
      </details>

      ${
        c.rituals.length > 0
          ? `
        <details class="section">
          <summary>Rituais (${c.rituals.length})</summary>
          <div class="section-body">
            ${c.rituals.map((r) => `<div class="list-item">${esc(r)}</div>`).join("")}
          </div>
        </details>`
          : ""
      }

      <details class="section">
        <summary>Proficiências & Identidade</summary>
        <div class="section-body">
          <div class="list-item"><strong>Classe:</strong> ${esc(c.className)}</div>
          <div class="list-item"><strong>Paragon Path:</strong> ${esc(c.paragonPath)}</div>
          <div class="list-item"><strong>Epic Destiny:</strong> ${esc(c.epicDestiny)}</div>
          <div class="list-item"><strong>Armas:</strong> ${esc(c.proficiencies.weapons)}</div>
          <div class="list-item"><strong>Armaduras:</strong> ${esc(Array.isArray(c.proficiencies.armor) ? c.proficiencies.armor.join(", ") : c.proficiencies.armor)}</div>
          <div class="list-item"><strong>Implements:</strong> ${esc(c.proficiencies.implements)}</div>
          <div class="list-item"><strong>Alinhamento:</strong> ${esc(c.alignment)}</div>
        </div>
      </details>
    `;
  }

  function bindMoreEvents(c) {
    const cs = getCharState(c);
    if (!cs.equipped) cs.equipped = {};
    document.querySelectorAll("[data-skill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!window.calc4E) return;
        const name = btn.dataset.skill;
        const skill = window.calc4E.computeAllSkills(c, cs.conditions, cs.equipped).find((s) => s.name === name);
        if (!skill) return;
        openModal(
          `${skill.name} ${skill.formatted}`,
          `${skill.ability}${skill.trained ? " • Treinada ★" : " • Não treinada"}`,
          renderBreakdownHtml(skill, { includeBase: false, signed: true, totalLabel: "Total" })
        );
      });
    });
    document.querySelectorAll("[data-equip-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.equipId;
        const item = c.equipment.find((e) => (e.id || e.name) === id);
        if (!item) return;
        const currentlyEq = window.calc4E ? window.calc4E.isItemEquipped(item, cs.equipped) : item.equipped !== false;
        const nextEq = !currentlyEq;
        // One item per slot rule
        if (nextEq && item.slot) {
          c.equipment.forEach((other) => {
            const oid = other.id || other.name;
            if (oid !== id && other.slot === item.slot) {
              cs.equipped[oid] = false;
            }
          });
        }
        cs.equipped[id] = nextEq;
        saveState();
        render();
        showToast(`${item.name}: ${nextEq ? "equipado" : "desequipado"}`);
      });
    });
  }

  document.querySelectorAll(".switch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeCharId = btn.dataset.char;
      selectedDefenseIdx = null;
      powerQuery = "";
      saveState();
      render();
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  });

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.tab;
      render();
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  });

  async function loadSheets(notify) {
    const content = document.getElementById("content");
    if (characters.length === 0) {
      content.innerHTML = `<div class="empty">Carregando fichas...</div>`;
    }
    try {
      const idxRes = await fetch(INDEX_URL, { cache: "no-store" });
      if (!idxRes.ok) throw new Error(`Falha ao ler ${INDEX_URL} (${idxRes.status})`);
      const files = await idxRes.json();
      if (!Array.isArray(files) || files.length === 0) {
        throw new Error("sheets/index.json está vazio.");
      }

      const loaded = await Promise.all(
        files.map(async (entry) => {
          const fileName = typeof entry === "string" ? entry : entry.file;
          const url = `./sheets/${encodeURIComponent(fileName)}`;
          const res = await fetch(url, { cache: "no-store" });
          if (!res.ok) throw new Error(`Falha ao ler ${url} (${res.status})`);
          const data = await res.json();
          if (!data.id) data.id = fileName.replace(/\.json$/i, "");
          return data;
        })
      );

      // Ensure unique ids even if a cloned JSON kept the original id
      const seen = new Set();
      for (const ch of loaded) {
        let id = ch.id;
        let n = 2;
        while (seen.has(id)) {
          id = `${ch.id}-${n++}`;
        }
        ch.id = id;
        seen.add(id);
      }

      characters = loaded;
      charMap = Object.fromEntries(characters.map((c) => [c.id, c]));
      if (!charMap[activeCharId]) activeCharId = characters[0].id;

      // Clamp saved HP/surges/PP if max values changed after editing the JSON
      for (const c of characters) {
        const cs = getCharState(c);
        cs.hp = Math.min(cs.hp, c.stats.maxHp);
        cs.surges = Math.min(cs.surges, c.stats.maxSurges);
        cs.pp = Math.min(cs.pp, c.stats.maxPowerPoints || 0);
      }
      saveState();
      render();
      if (notify) showToast("Fichas atualizadas!");
    } catch (err) {
      content.innerHTML = `
        <section class="card">
          <div class="card-title">Erro ao carregar fichas (.json)</div>
          <p style="margin:0;color:var(--text-muted);font-size:0.86rem">
            ${esc(err && err.message ? err.message : String(err))}
          </p>
          <p style="margin:8px 0 0;color:var(--text-muted);font-size:0.82rem">
            Para ler os arquivos <code>sheets/*.json</code> diretamente, abra o app por um servidor HTTP (ex.: <code>python -m http.server 8080</code>) ou hospedado via HTTPS.
          </p>
        </section>`;
    }
  }

  const modalBackdrop = document.getElementById("modalBackdrop");
  const modalClose = document.getElementById("modalClose");
  if (modalClose) modalClose.addEventListener("click", closeModal);
  if (modalBackdrop) {
    modalBackdrop.addEventListener("click", (e) => {
      if (e.target === modalBackdrop) closeModal();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });

  const reloadBtn = document.getElementById("reloadBtn");
  if (reloadBtn) {
    reloadBtn.addEventListener("click", () => loadSheets(true));
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  loadSheets(false);
})();

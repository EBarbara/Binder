(function () {
  const STORAGE_KEY = "binder4e_state_v1";
  const SHEET_DEFS = [
    { id: "lola", url: "./sheets/lola.json" },
    { id: "nayuki", url: "./sheets/nayuki.json" }
  ];

  let characters = [];
  let charMap = {};

  let state = loadState();
  let activeCharId = state.activeCharId || SHEET_DEFS[0].id;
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
    return { activeCharId: SHEET_DEFS[0].id, chars: {} };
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

  function updateHeader() {
    const c = getChar();
    document.documentElement.style.setProperty("--accent", c.accent);
    document.getElementById("brandDot").style.background = c.accent;
    document.getElementById("brandDot").style.boxShadow = `0 0 12px ${c.accent}`;
    document.getElementById("charName").textContent = `${c.name} (${c.alias})`;
    document.getElementById("charSub").textContent = c.subtitle;

    document.querySelectorAll(".switch-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.char === activeCharId);
    });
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
    } else if (activeTab === "powers") {
      content.innerHTML = renderPowers(c);
      bindPowerEvents(c);
    } else if (activeTab === "attacks") {
      content.innerHTML = renderAttacks(c);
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
    const sharedConditions = liveAll ? liveAll.conditions : [];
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

        <div class="counters-grid">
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
              : `
            <div class="counter-box">
              <div class="counter-top">
                <span>Temp HP</span>
                <span class="counter-val">${cs.tempHp}</span>
              </div>
              <div class="counter-actions">
                <button data-temp="6">+6</button>
                <button data-temp="50">+50</button>
                <button data-temp="clear">Zerar</button>
              </div>
            </div>`
          }
        </div>

        ${
          c.stats.maxPowerPoints > 0
            ? `
          <div class="rest-row" style="margin-top:8px">
            <button class="rest-btn" data-temp="prompt">Temp HP: ${cs.tempHp}</button>
            <button class="rest-btn" data-temp="clear">Zerar Temp HP</button>
          </div>`
            : ""
        }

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
            <button class="def-box ${d.live ? "live" : ""} ${d.boosted ? "boosted" : ""}" data-def="${i}" type="button" style="${selectedDefenseIdx === i ? "border-color:var(--accent)" : ""}">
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
        ${
          defDetail
            ? `<div class="def-detail">
                <strong>${esc(defDetail.name)} ${defDetail.total}:</strong> ${esc(defDetail.breakdown)}
                ${
                  defDetail.overridden && defDetail.overridden.length > 0
                    ? `<div style="margin-top:4px;color:var(--text-muted)">Ignorados (não acumula): ${defDetail.overridden
                        .map((o) => `+${o.value} ${esc(o.type)} (${esc(o.label)})`)
                        .join(", ")}</div>`
                    : ""
                }
                ${defDetail.note ? `<div style="margin-top:4px;color:var(--text)">${esc(defDetail.note)}</div>` : ""}
              </div>`
            : ""
        }

        <div class="quick-stats">
          <div class="qstat" title="${initCalc ? esc(initCalc.breakdown) : ""}">
            <div class="k">Iniciativa${initCalc ? " ●" : ""}</div>
            <div class="v">${esc(initCalc ? initCalc.formatted : c.stats.initiative)}${initCalc && initCalc.note ? `<div style="font-size:0.68rem;font-weight:500;color:var(--text-muted);margin-top:2px">${esc(initCalc.note)}</div>` : ""}</div>
          </div>
          <div class="qstat"><div class="k">Speed</div><div class="v">${esc(c.stats.speed)}</div></div>
          <div class="qstat"><div class="k">Percepção / Insight</div><div class="v">${c.stats.passivePerception} / ${c.stats.passiveInsight}</div></div>
          <div class="qstat"><div class="k">Visão</div><div class="v">${esc(c.stats.vision)}</div></div>
        </div>
        ${c.stats.resistances ? `<div class="def-detail" style="margin-top:8px"><strong>Resistência:</strong> ${esc(c.stats.resistances)}</div>` : ""}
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
        ${c.triggers
          .map(
            (t) => `
          <div class="trigger-item">
            <strong>${esc(t.power)}</strong>
            ${esc(t.when)}
          </div>`
          )
          .join("")}
      </section>
    `;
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
        selectedDefenseIdx = selectedDefenseIdx === idx ? null : idx;
        render();
      });
    });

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
    return `
      <section class="card">
        <div class="card-title">Ataques Básicos</div>
        ${c.basicAttacks
          .map(
            (a) => `
          <div class="attack-card">
            <div class="attack-head">
              <span class="attack-name">${esc(a.name)}</span>
              <span class="attack-hit">${esc(a.attack)}</span>
            </div>
            <div class="attack-nums">
              <span>Dano: <strong>${esc(a.damage)}</strong></span>
              <span>Crítico: <strong>${esc(a.crit)}</strong></span>
            </div>
            ${a.attackBreakdown ? `<div class="attack-extra">Acerto: ${esc(a.attackBreakdown)}</div>` : ""}
            ${a.damageBreakdown ? `<div class="attack-extra">Dano: ${esc(a.damageBreakdown)}</div>` : ""}
            ${a.extras ? `<div class="attack-extra">${esc(a.extras)}</div>` : ""}
          </div>`
          )
          .join("")}
      </section>

      <section class="card">
        <div class="card-title">Power Attacks</div>
        ${c.powerAttacks
          .map(
            (a) => `
          <div class="attack-card">
            <div class="attack-head">
              <span class="attack-name">${esc(a.name)}</span>
              <span class="attack-hit">${esc(a.attack)}</span>
            </div>
            <div class="attack-nums">
              <span>Dano: <strong>${esc(a.damage)}</strong></span>
              <span>Crítico: <strong>${esc(a.crit)}</strong></span>
            </div>
            ${a.extras ? `<div class="attack-extra">${esc(a.extras)}</div>` : ""}
          </div>`
          )
          .join("")}
      </section>

      <section class="card">
        <div class="card-title">Power Triggers</div>
        ${c.triggers
          .map(
            (t) => `
          <div class="trigger-item">
            <strong>${esc(t.power)}</strong>
            ${esc(t.when)}
          </div>`
          )
          .join("")}
      </section>
    `;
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
            ${c.skills
              .map(
                (s) => `
              <div class="skill-row ${s.trained ? "trained" : ""}">
                <span>${esc(s.name)} <small style="color:var(--text-muted)">(${s.ability})${s.trained ? " ★" : ""}</small></span>
                <span class="tot">+${s.total}</span>
              </div>`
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
            <div class="list-item equip-item ${isEq ? "" : "unequipped"}">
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
            <div class="list-item">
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
            <div class="list-item">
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
      const loaded = await Promise.all(
        SHEET_DEFS.map(async (meta) => {
          const res = await fetch(meta.url, { cache: "no-store" });
          if (!res.ok) throw new Error(`Falha ao ler ${meta.url} (${res.status})`);
          return res.json();
        })
      );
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

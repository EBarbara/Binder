(function () {
  const TYPE_LABELS = {
    untyped: "unnamed",
    armor: "armor",
    enhancement: "enhancement",
    item: "item",
    shield: "shield",
    feat: "feat",
    power: "power",
    racial: "racial",
    class: "class",
    proficiency: "proficiency"
  };

  function getAbilityMod(character, key) {
    const ab = (character.abilities || []).find((a) => a.key.toUpperCase() === key.toUpperCase());
    if (!ab) return 0;
    return Math.floor((Number(ab.score || 10) - 10) / 2);
  }

  function resolveValue(entry, character) {
    const level = Number(character.level || 0);
    if (entry.computed === "halfLevel") {
      return Math.floor(level / 2);
    }
    if (entry.computed === "bestAbility" && Array.isArray(entry.abilities)) {
      const mods = entry.abilities.map((k) => getAbilityMod(character, k));
      return Math.max(...mods);
    }
    if (entry.computed === "tierFeat" && Array.isArray(entry.values)) {
      const tier = level >= 21 ? 2 : level >= 11 ? 1 : 0;
      return Number(entry.values[tier] ?? entry.values[entry.values.length - 1] ?? 0);
    }
    return Number(entry.value || 0);
  }

  function resolveLabel(entry, character) {
    if (entry.computed === "bestAbility" && Array.isArray(entry.abilities)) {
      let bestKey = entry.abilities[0];
      let bestMod = getAbilityMod(character, bestKey);
      for (const k of entry.abilities.slice(1)) {
        const m = getAbilityMod(character, k);
        if (m > bestMod) {
          bestMod = m;
          bestKey = k;
        }
      }
      return bestKey;
    }
    return entry.label || entry.source || "";
  }

  /**
   * D&D 4E Bonus Stacking Rules:
   * - Named bonuses (item, feat, shield, armor, enhancement, power, etc.) do NOT stack:
   *   only the highest positive bonus of each named type applies.
   * - Unnamed/untyped bonuses stack (all summed).
   * - Penalties (negative values) always stack.
   */
  function resolveBonuses(base, entries, character) {
    const resolved = entries.map((e) => ({
      id: e.id || "",
      label: resolveLabel(e, character),
      source: e.source || "",
      type: String(e.type || "untyped").toLowerCase(),
      value: resolveValue(e, character)
    }));

    const bestByType = new Map();
    const applied = [];
    const overridden = [];

    for (const item of resolved) {
      if (item.value === 0) continue;

      if (item.value < 0 || item.type === "untyped" || item.type === "unnamed") {
        applied.push(item);
        continue;
      }

      const prev = bestByType.get(item.type);
      if (!prev) {
        bestByType.set(item.type, item);
      } else if (item.value > prev.value) {
        overridden.push({ ...prev, overriddenBy: item });
        bestByType.set(item.type, item);
      } else {
        overridden.push({ ...item, overriddenBy: prev });
      }
    }

    for (const winner of bestByType.values()) {
      applied.push(winner);
    }

    const total = Number(base || 0) + applied.reduce((sum, x) => sum + x.value, 0);

    const fmtPart = (x) => {
      const sign = x.value >= 0 ? "+" : "";
      const typeLabel = TYPE_LABELS[x.type] || x.type;
      const typeSuffix = x.type && x.type !== "untyped" && x.type !== "unnamed" ? ` ${typeLabel}` : "";
      return `${sign}${x.value}${typeSuffix} (${x.label})`;
    };

    const breakdown = [`${base} (base)`, ...applied.map(fmtPart)].join(" ");

    return { total, base: Number(base || 0), applied, overridden, breakdown };
  }

  function getSharedConditions(character, activeConditions) {
    const calcs = (character && character.calculations) || {};
    const condMap = activeConditions || {};
    const raw = Array.isArray(calcs.conditions)
      ? calcs.conditions
      : (calcs.ac && Array.isArray(calcs.ac.conditions) ? calcs.ac.conditions : []);
    return raw.map((c) => ({
      ...c,
      active: condMap[c.id] !== undefined ? Boolean(condMap[c.id]) : Boolean(c.default)
    }));
  }

  function computeDefense(character, defenseKey, activeConditions) {
    const calcs = (character && character.calculations) || {};
    const cfg = calcs[defenseKey];
    if (!cfg) return null;

    const entries = [...(cfg.bonuses || [])];
    const shared = getSharedConditions(character, activeConditions);
    for (const c of shared) {
      if (!c.active) continue;
      if (!Array.isArray(c.appliesTo) || c.appliesTo.includes(defenseKey)) {
        entries.push(c);
      }
    }

    return resolveBonuses(cfg.base ?? 10, entries, character);
  }

  function computeAllDefenses(character, activeConditions) {
    const keys = [
      { key: "ac", name: "AC" },
      { key: "fortitude", name: "Fortitude" },
      { key: "reflex", name: "Reflex" },
      { key: "will", name: "Will" }
    ];
    const results = {};
    for (const { key, name } of keys) {
      const calc = computeDefense(character, key, activeConditions);
      if (calc) results[name] = calc;
    }
    return {
      defenses: results,
      conditions: getSharedConditions(character, activeConditions)
    };
  }

  function computeAC(character, activeConditions) {
    const calc = computeDefense(character, "ac", activeConditions);
    if (!calc) return null;
    const conditions = getSharedConditions(character, activeConditions).filter(
      (c) => !Array.isArray(c.appliesTo) || c.appliesTo.includes("ac")
    );
    return { ...calc, conditions };
  }

  window.calc4E = {
    getAbilityMod,
    resolveBonuses,
    computeDefense,
    computeAllDefenses,
    computeAC
  };
})();

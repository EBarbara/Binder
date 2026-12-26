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

  const BASE_DEFENSE_ABILITIES = {
    fortitude: ["STR", "CON"],
    reflex: ["DEX", "INT"],
    will: ["WIS", "CHA"]
  };

  const SLOT_LABELS = {
    "main-hand": "Main-hand",
    "off-hand": "Off-hand",
    armor: "Armor",
    head: "Head",
    neck: "Neck",
    arms: "Arms",
    hands: "Hands",
    waist: "Waist",
    feet: "Feet"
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

  function isItemEquipped(item, equippedState) {
    const key = item.id || item.name;
    if (equippedState && equippedState[key] !== undefined) {
      return Boolean(equippedState[key]);
    }
    return item.equipped !== false;
  }

  function getEquippedItems(character, equippedState) {
    return (character.equipment || []).filter((item) => isItemEquipped(item, equippedState));
  }

  function getEquippedKinds(character, equippedState) {
    return new Set(getEquippedItems(character, equippedState).map((i) => i.kind).filter(Boolean));
  }

  function hasArmorProficiency(character, armorItem) {
    if (!armorItem || !armorItem.armorType) return true;
    const list = character && character.proficiencies && character.proficiencies.armor;
    if (!Array.isArray(list)) return true;
    const normalized = new Set(list.map((x) => String(x).toLowerCase().trim()));
    return normalized.has(String(armorItem.armorType).toLowerCase().trim());
  }

  function bonusAppliesNow(b, activeConditions, equippedKinds, itemIsEquipped) {
    if (!itemIsEquipped) return false;
    if (b.requiresEquippedKind && !equippedKinds.has(b.requiresEquippedKind)) return false;
    if (b.condition && !(activeConditions && activeConditions[b.condition])) return false;
    return true;
  }

  function getRaceBonusesForDefense(character, defenseKey, activeConditions, equippedKinds) {
    const race = character.race;
    if (!race || typeof race !== "object") return [];
    const out = [];
    for (const b of race.bonuses || []) {
      if (String(b.target || "").toLowerCase() !== defenseKey) continue;
      if (!bonusAppliesNow(b, activeConditions, equippedKinds, true)) continue;
      out.push({
        id: `race-${race.name || "racial"}-${b.type || "racial"}`,
        label: b.label || race.name || "Race",
        source: race.name || "Race",
        type: b.type || "racial",
        value: Number(b.value || 0),
        computed: b.computed,
        values: b.values
      });
    }
    return out;
  }

  function getClassBonusesForDefense(character, defenseKey, activeConditions, equippedKinds) {
    const cls = character.class;
    if (!cls || typeof cls !== "object") return [];
    const isHybrid = Boolean(cls.hybrid);
    const components = Array.isArray(cls.components) && cls.components.length > 0
      ? cls.components
      : [{ name: cls.name || "Class", bonuses: cls.bonuses || [] }];

    const out = [];
    for (const comp of components) {
      for (const b of comp.bonuses || []) {
        if (String(b.target || "").toLowerCase() !== defenseKey) continue;
        if (!bonusAppliesNow(b, activeConditions, equippedKinds, true)) continue;
        out.push({
          id: `class-${comp.name || "comp"}-${defenseKey}`,
          label: isHybrid ? `Hybrid ${comp.name}` : (b.label || comp.name || "Class"),
          source: isHybrid ? `Hybrid ${comp.name}` : (comp.name || "Class"),
          // Hybrid class components always sum together even if targeting the same defense
          type: isHybrid ? "untyped" : (b.type || "class"),
          value: Number(b.value || 0),
          computed: b.computed,
          values: b.values
        });
      }
    }
    return out;
  }

  function getFeatBonusesForDefense(character, defenseKey, activeConditions, equippedKinds) {
    const out = [];
    for (const feat of character.feats || []) {
      for (const b of feat.bonuses || []) {
        if (String(b.target || "").toLowerCase() !== defenseKey) continue;
        if (!bonusAppliesNow(b, activeConditions, equippedKinds, true)) continue;
        out.push({
          id: `${feat.name}-${b.type || "feat"}`,
          label: b.label || feat.name,
          source: feat.name,
          type: b.type || "feat",
          value: Number(b.value || 0),
          computed: b.computed,
          values: b.values
        });
      }
    }
    return out;
  }

  function getEquipmentBonusesForDefense(character, defenseKey, activeConditions, equippedState, equippedKinds) {
    const out = [];

    for (const item of character.equipment || []) {
      const equipped = isItemEquipped(item, equippedState);
      const enh = Number(item.enhancement || 0);
      // Slot rule: Armor enhancement applies to AC only
      if (equipped && item.slot === "armor" && defenseKey === "ac" && enh !== 0) {
        out.push({
          id: `${item.id || item.name}-enh`,
          label: item.name,
          source: item.name,
          type: "enhancement",
          value: enh
        });
      }
      // Slot rule: Neck enhancement applies to Fortitude, Reflex, and Will
      if (equipped && item.slot === "neck" && ["fortitude", "reflex", "will"].includes(defenseKey) && enh !== 0) {
        out.push({
          id: `${item.id || item.name}-enh`,
          label: item.name,
          source: item.name,
          type: "enhancement",
          value: enh
        });
      }
      // Explicit item bonuses (static or conditional; ignoreEquipped skips equipped check)
      for (const b of item.bonuses || []) {
        if (String(b.target || "").toLowerCase() !== defenseKey) continue;
        if (!bonusAppliesNow(b, activeConditions, equippedKinds, equipped || Boolean(b.ignoreEquipped))) continue;
        out.push({
          id: `${item.id || item.name}-${b.type || "bonus"}-${b.condition || "static"}`,
          label: b.label || item.name,
          source: item.name,
          type: b.type || "untyped",
          value: Number(b.value || 0),
          computed: b.computed,
          values: b.values
        });
      }
    }

    return out;
  }

  /**
   * Auto-discovers interactive condition chips and automatic equipped-kind chips
   * directly from their origin objects (equipment, feats, race, class).
   */
  function getSharedConditions(character, activeConditions, equippedState) {
    const condMap = activeConditions || {};
    const equippedKinds = getEquippedKinds(character, equippedState);
    const chipMap = new Map();

    const register = (sourceName, b, available) => {
      if (b.condition) {
        const id = b.condition;
        if (!chipMap.has(id)) {
          chipMap.set(id, {
            id,
            label: b.conditionLabel || id,
            type: b.type || "untyped",
            value: Number(b.value || 0),
            source: sourceName,
            auto: false,
            available,
            active: available && Boolean(condMap[id])
          });
        } else if (available) {
          chipMap.get(id).available = true;
          chipMap.get(id).active = Boolean(condMap[id]);
        }
      } else if (b.requiresEquippedKind) {
        const id = `auto-kind-${b.requiresEquippedKind}-${sourceName}`;
        if (!chipMap.has(id)) {
          chipMap.set(id, {
            id,
            label: b.conditionLabel || `${b.requiresEquippedKind} equipado`,
            type: b.type || "untyped",
            value: Number(b.value || 0),
            source: sourceName,
            auto: true,
            available: true,
            active: equippedKinds.has(b.requiresEquippedKind)
          });
        }
      }
    };

    for (const item of character.equipment || []) {
      const equipped = isItemEquipped(item, equippedState);
      for (const b of item.bonuses || []) {
        if (b.condition || b.requiresEquippedKind) register(item.name, b, equipped || Boolean(b.ignoreEquipped));
      }
    }
    for (const feat of character.feats || []) {
      for (const b of feat.bonuses || []) {
        if (b.condition || b.requiresEquippedKind) register(feat.name, b, true);
      }
    }
    for (const ex of character.extras || []) {
      for (const b of ex.bonuses || []) {
        if (b.condition || b.requiresEquippedKind) register(ex.name, b, true);
      }
    }
    if (character.race && typeof character.race === "object") {
      for (const b of character.race.bonuses || []) {
        if (b.condition || b.requiresEquippedKind) register(character.race.name || "Race", b, true);
      }
    }
    if (character.class && typeof character.class === "object") {
      for (const comp of character.class.components || []) {
        for (const b of comp.bonuses || []) {
          if (b.condition || b.requiresEquippedKind) register(comp.name || "Class", b, true);
        }
      }
    }

    return Array.from(chipMap.values());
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

  function computeDefense(character, defenseKey, activeConditions, equippedState) {
    const equippedKinds = getEquippedKinds(character, equippedState);

    // Core D&D 4E rules hardcoded: base 10, half-level, and best ability mod
    const entries = [
      {
        id: "half-level",
        label: "Metade do nível",
        type: "untyped",
        computed: "halfLevel",
        source: "Level"
      }
    ];

    if (BASE_DEFENSE_ABILITIES[defenseKey]) {
      entries.push({
        id: "ability",
        type: "untyped",
        computed: "bestAbility",
        abilities: BASE_DEFENSE_ABILITIES[defenseKey],
        source: "Ability Mod"
      });
    } else if (defenseKey === "ac") {
      // D&D 4E rule: AC adds best of DEX/INT when unarmored or wearing light armor
      const equippedArmor = getEquippedItems(character, equippedState).find((i) => i.slot === "armor");
      const isLightOrNone = !equippedArmor || String(equippedArmor.category || "").toLowerCase() === "light";
      if (isLightOrNone) {
        entries.push({
          id: "ability",
          type: "untyped",
          computed: "bestAbility",
          abilities: ["DEX", "INT"],
          source: equippedArmor ? "Light Armor (DEX/INT)" : "Unarmored (DEX/INT)"
        });
      }
    }

    // All character-specific bonuses come purely from their origins
    entries.push(...getRaceBonusesForDefense(character, defenseKey, activeConditions, equippedKinds));
    entries.push(...getClassBonusesForDefense(character, defenseKey, activeConditions, equippedKinds));
    entries.push(...getFeatBonusesForDefense(character, defenseKey, activeConditions, equippedKinds));
    entries.push(...getEquipmentBonusesForDefense(character, defenseKey, activeConditions, equippedState, equippedKinds));

    // D&D 4E rule: non-proficient armor imposes a -2 penalty to Reflex (and attacks)
    if (defenseKey === "reflex") {
      const equippedArmor = getEquippedItems(character, equippedState).find((i) => i.slot === "armor");
      if (equippedArmor && !hasArmorProficiency(character, equippedArmor)) {
        entries.push({
          id: "armor-nonprof",
          label: `Sem proficiência: ${equippedArmor.name}`,
          source: "Armor Proficiency",
          type: "untyped",
          value: -2
        });
      }
    }

    return resolveBonuses(10, entries, character);
  }

  function computeAllDefenses(character, activeConditions, equippedState) {
    const keys = [
      { key: "ac", name: "AC" },
      { key: "fortitude", name: "Fortitude" },
      { key: "reflex", name: "Reflex" },
      { key: "will", name: "Will" }
    ];
    const results = {};
    for (const { key, name } of keys) {
      results[name] = computeDefense(character, key, activeConditions, equippedState);
    }
    return {
      defenses: results,
      conditions: getSharedConditions(character, activeConditions, equippedState)
    };
  }

  function getOriginNotesForTarget(character, targetKey, equippedState, activeConditions) {
    const out = [];
    const pushFrom = (obj, requireEquipped) => {
      for (const n of (obj && obj.notes) || []) {
        if (String(n.target || "").toLowerCase() !== targetKey || !n.text) continue;
        if (requireEquipped && !n.ignoreEquipped) continue;
        if (n.condition && !(activeConditions && activeConditions[n.condition])) continue;
        out.push(n.text);
      }
    };
    if (character.race && typeof character.race === "object") pushFrom(character.race, false);
    if (character.class && typeof character.class === "object") {
      for (const comp of character.class.components || []) pushFrom(comp, false);
    }
    for (const feat of character.feats || []) pushFrom(feat, false);
    for (const item of character.equipment || []) {
      pushFrom(item, !isItemEquipped(item, equippedState));
    }
    return out;
  }

  function computeInitiative(character, activeConditions, equippedState) {
    const equippedKinds = getEquippedKinds(character, equippedState);

    // Core D&D 4E rules hardcoded: half-level + DEX mod
    const entries = [
      {
        id: "half-level",
        label: "Metade do nível",
        type: "untyped",
        computed: "halfLevel",
        source: "Level"
      },
      {
        id: "ability-dex",
        label: "DEX",
        type: "untyped",
        value: getAbilityMod(character, "DEX"),
        source: "Ability Mod"
      }
    ];

    entries.push(...getRaceBonusesForDefense(character, "initiative", activeConditions, equippedKinds));
    entries.push(...getClassBonusesForDefense(character, "initiative", activeConditions, equippedKinds));
    entries.push(...getFeatBonusesForDefense(character, "initiative", activeConditions, equippedKinds));
    entries.push(...getEquipmentBonusesForDefense(character, "initiative", activeConditions, equippedState, equippedKinds));

    const result = resolveBonuses(0, entries, character);
    const fmtBreakdown = result.applied
      .map((x) => {
        const sign = x.value >= 0 ? "+" : "";
        const typeSuffix = x.type && x.type !== "untyped" && x.type !== "unnamed" ? ` ${TYPE_LABELS[x.type] || x.type}` : "";
        return `${sign}${x.value}${typeSuffix} (${x.label})`;
      })
      .join(" ");

    const notes = getOriginNotesForTarget(character, "initiative", equippedState, activeConditions);
    return {
      ...result,
      formatted: result.total >= 0 ? `+${result.total}` : String(result.total),
      breakdown: fmtBreakdown,
      note: notes.join(" • ")
    };
  }

  function computeSkill(character, skill, activeConditions, equippedState) {
    const skillKey = `skill:${String(skill.name || "").toLowerCase().trim()}`;
    const equippedKinds = getEquippedKinds(character, equippedState);

    // Core D&D 4E rules hardcoded: half-level + ability mod + trained (+5)
    const entries = [
      {
        id: "half-level",
        label: "Metade do nível",
        type: "untyped",
        computed: "halfLevel",
        source: "Level"
      },
      {
        id: `ability-${skill.ability}`,
        label: String(skill.ability || "").toUpperCase(),
        type: "untyped",
        value: getAbilityMod(character, skill.ability),
        source: "Ability Mod"
      }
    ];

    if (skill.trained) {
      entries.push({
        id: "trained",
        label: "Treinada",
        type: "untyped",
        value: 5,
        source: "Trained"
      });
    }

    const pushFromTarget = (target) => {
      entries.push(...getRaceBonusesForDefense(character, target, activeConditions, equippedKinds));
      entries.push(...getClassBonusesForDefense(character, target, activeConditions, equippedKinds));
      entries.push(...getFeatBonusesForDefense(character, target, activeConditions, equippedKinds));
      entries.push(...getEquipmentBonusesForDefense(character, target, activeConditions, equippedState, equippedKinds));
    };

    pushFromTarget(skillKey);
    if (!skill.trained) {
      pushFromTarget("skill:untrained");
    }

    const result = resolveBonuses(0, entries, character);
    const breakdown = result.applied
      .map((x) => {
        const sign = x.value >= 0 ? "+" : "";
        const typeSuffix = x.type && x.type !== "untyped" && x.type !== "unnamed" ? ` ${TYPE_LABELS[x.type] || x.type}` : "";
        return `${sign}${x.value}${typeSuffix} (${x.label})`;
      })
      .join(" ");

    return {
      ...skill,
      total: result.total,
      formatted: result.total >= 0 ? `+${result.total}` : String(result.total),
      breakdown,
      overridden: result.overridden
    };
  }

  function computeAllSkills(character, activeConditions, equippedState) {
    return (character.skills || []).map((s) => computeSkill(character, s, activeConditions, equippedState));
  }

  function computeSpeed(character, activeConditions, equippedState) {
    const equippedKinds = getEquippedKinds(character, equippedState);
    const raceSpeed =
      character.race && typeof character.race === "object" && character.race.speed !== undefined
        ? Number(character.race.speed)
        : 6;
    const raceName =
      character.race && typeof character.race === "object" && character.race.name
        ? character.race.name
        : "Race";

    const entries = [];
    entries.push(...getRaceBonusesForDefense(character, "speed", activeConditions, equippedKinds));
    entries.push(...getClassBonusesForDefense(character, "speed", activeConditions, equippedKinds));
    entries.push(...getFeatBonusesForDefense(character, "speed", activeConditions, equippedKinds));
    entries.push(...getEquipmentBonusesForDefense(character, "speed", activeConditions, equippedState, equippedKinds));

    const result = resolveBonuses(raceSpeed, entries, character);
    const notes = getOriginNotesForTarget(character, "speed", equippedState, activeConditions);
    return {
      ...result,
      baseLabel: `Base (${raceName})`,
      formatted: `${result.total} squares`,
      note: notes.join(" • ")
    };
  }

  function getAttackAbility(character, attackType) {
    // D&D 4E default: Melee uses STR, Ranged uses DEX
    let ability = attackType === "ranged" ? "DEX" : "STR";
    let overrideSource = null;
    for (const feat of character.feats || []) {
      const ov = feat.attackAbilityOverride;
      if (ov && ov.attackType === attackType && ov.ability) {
        const currentMod = getAbilityMod(character, ability);
        const ovMod = getAbilityMod(character, ov.ability);
        if (ovMod >= currentMod) {
          ability = ov.ability.toUpperCase();
          overrideSource = feat.name;
        }
      }
    }
    return {
      key: ability,
      mod: getAbilityMod(character, ability),
      label: overrideSource ? `${ability} (${overrideSource})` : ability
    };
  }

  function collectMatchingOriginBonuses(character, targets, context, activeConditions, equippedState) {
    const equippedKinds = getEquippedKinds(character, equippedState);
    const targetSet = new Set(targets.map((t) => String(t).toLowerCase()));
    const wg = context && context.weaponGroup ? String(context.weaponGroup).toLowerCase() : "";
    const ig = context && context.implementGroup ? String(context.implementGroup).toLowerCase() : "";
    const kwSet = new Set(((context && context.keywords) || []).map((k) => String(k).toLowerCase()));
    const out = [];

    const checkList = (sourceName, list, requireEquipped, isEquipped) => {
      for (const b of list || []) {
        const t = String(b.target || "").toLowerCase();
        if (!targetSet.has(t)) continue;
        if (Array.isArray(b.weaponGroups) && (!wg || !b.weaponGroups.map((g) => g.toLowerCase()).includes(wg))) continue;
        if (Array.isArray(b.implementGroups) && (!ig || !b.implementGroups.map((g) => g.toLowerCase()).includes(ig))) continue;
        if (b.requiredKeyword && !kwSet.has(String(b.requiredKeyword).toLowerCase())) continue;
        if (!bonusAppliesNow(b, activeConditions, equippedKinds, !requireEquipped || isEquipped || Boolean(b.ignoreEquipped))) continue;
        out.push({
          id: `${sourceName}-${t}-${b.type || "bonus"}-${b.condition || "static"}`,
          label: b.label || sourceName,
          source: sourceName,
          type: b.type || "untyped",
          value: Number(b.value || 0),
          computed: b.computed,
          values: b.values
        });
      }
    };

    if (character.race && typeof character.race === "object") {
      checkList(character.race.name || "Race", character.race.bonuses, false, true);
    }
    if (character.class && typeof character.class === "object") {
      for (const comp of character.class.components || []) {
        checkList(comp.name || "Class", comp.bonuses, false, true);
      }
    }
    for (const feat of character.feats || []) {
      checkList(feat.name, feat.bonuses, false, true);
    }
    for (const ex of character.extras || []) {
      checkList(ex.name, ex.bonuses, false, true);
    }
    for (const item of character.equipment || []) {
      checkList(item.name, item.bonuses, true, isItemEquipped(item, equippedState));
    }

    return out;
  }

  function parseDice(diceStr) {
    const m = String(diceStr || "").trim().match(/^(\d+)d(\d+)$/i);
    if (!m) return { count: 0, sides: 0, max: 0 };
    const count = Number(m[1]);
    const sides = Number(m[2]);
    return { count, sides, max: count * sides };
  }

  function computeBasicAttack(character, weapon, activeConditions, equippedState) {
    const attackType = weapon.attackType === "ranged" ? "ranged" : "melee";
    const ability = getAttackAbility(character, attackType);
    const enh = Number(weapon.enhancement || 0);
    const prof = Number(weapon.proficiencyBonus || 0);

    // Attack bonus entries
    const hitEntries = [
      { id: "half-level", label: "Metade do nível", type: "untyped", computed: "halfLevel", source: "Level" },
      { id: "ability", label: ability.label, type: "untyped", value: ability.mod, source: ability.key }
    ];
    if (prof !== 0) {
      hitEntries.push({ id: "prof", label: `Proficiência (${weapon.name})`, type: "proficiency", value: prof, source: weapon.name });
    }
    if (enh !== 0) {
      hitEntries.push({ id: "enh", label: `Enhancement (${weapon.name})`, type: "enhancement", value: enh, source: weapon.name });
    }
    hitEntries.push(
      ...collectMatchingOriginBonuses(
        character,
        ["attack", "attack:basic", `attack:${attackType}`, "attack:weapon"],
        weapon,
        activeConditions,
        equippedState
      )
    );

    // D&D 4E rule: non-proficient armor imposes a -2 penalty to all attacks
    const equippedArmor = getEquippedItems(character, equippedState).find((i) => i.slot === "armor");
    if (equippedArmor && !hasArmorProficiency(character, equippedArmor)) {
      hitEntries.push({
        id: "armor-nonprof",
        label: `Sem proficiência: ${equippedArmor.name}`,
        source: "Armor Proficiency",
        type: "untyped",
        value: -2
      });
    }

    const hitCalc = resolveBonuses(0, hitEntries, character);

    // Damage flat bonus entries
    const dmgEntries = [
      { id: "ability", label: ability.label, type: "untyped", value: ability.mod, source: ability.key }
    ];
    if (enh !== 0) {
      dmgEntries.push({ id: "enh", label: `Enhancement (${weapon.name})`, type: "enhancement", value: enh, source: weapon.name });
    }
    // Versatile rule: +1 damage if wielded two-handed (no off-hand item equipped)
    const offHandEquipped = getEquippedItems(character, equippedState).some((i) => i.slot === "off-hand");
    const isTwoHanded = Boolean(weapon.versatile && !offHandEquipped);
    if (isTwoHanded) {
      dmgEntries.push({ id: "versatile", label: "Versatile (2 mãos)", type: "untyped", value: 1, source: weapon.name });
    }
    dmgEntries.push(
      ...collectMatchingOriginBonuses(
        character,
        ["damage", "damage:basic", `damage:${attackType}`, "damage:weapon"],
        weapon,
        activeConditions,
        equippedState
      )
    );

    const dmgCalc = resolveBonuses(0, dmgEntries, character);
    const diceStr = weapon.damageDice || "1d6";
    const dice = parseDice(diceStr);
    const damageFormatted = dmgCalc.total >= 0 ? `${diceStr}+${dmgCalc.total}` : `${diceStr}${dmgCalc.total}`;

    // Critical damage: max weapon dice + flat damage bonus + (enhancement)d6
    const critBase = dice.max + dmgCalc.total;
    const critExtra = enh > 0 ? `${enh}d6 + ` : "";
    const critFormatted = `${critExtra}MAX (${critBase})`;

    return {
      id: weapon.id || weapon.name,
      name: weapon.name,
      attackType,
      hit: hitCalc,
      hitFormatted: hitCalc.total >= 0 ? `+${hitCalc.total}` : String(hitCalc.total),
      damageDice: diceStr,
      damage: dmgCalc,
      damageFormatted,
      critBase,
      critDice: enh > 0 ? `${enh}d6` : "",
      critFormatted,
      versatile: Boolean(weapon.versatile),
      twoHanded: isTwoHanded,
      extras: weapon.extras || weapon.text || ""
    };
  }

  function getEquippedImplements(character, equippedState) {
    return getEquippedItems(character, equippedState).filter((i) => i.isImplement === true);
  }

  function computeBasicAttacks(character, activeConditions, equippedState) {
    const weapons = getEquippedItems(character, equippedState).filter((i) => i.kind === "weapon" && i.damageDice);
    return weapons.map((w) => computeBasicAttack(character, w, activeConditions, equippedState));
  }

  function computePowerAttack(character, atk, activeConditions, equippedState) {
    const kind = atk.kind === "implement" ? "implement" : "weapon";
    const attackType = atk.attackType || (kind === "implement" ? "ranged" : "melee");
    const abilityKey = String(atk.ability || (attackType === "ranged" ? "DEX" : "STR")).toUpperCase();
    const abilityMod = getAbilityMod(character, abilityKey);

    const equipped = getEquippedItems(character, equippedState);
    const weapon = kind === "weapon" ? equipped.find((i) => i.kind === "weapon" && i.slot === "main-hand") || equipped.find((i) => i.kind === "weapon") : null;
    const implement = kind === "implement" ? equipped.find((i) => i.isImplement === true) : null;
    const gear = kind === "weapon" ? weapon : implement;

    const enh = gear ? Number(gear.enhancement || 0) : 0;
    const prof = kind === "weapon" && weapon ? Number(weapon.proficiencyBonus || 0) : 0;
    const context = {
      weaponGroup: weapon ? weapon.weaponGroup : "",
      implementGroup: implement ? implement.implementGroup : "",
      keywords: atk.keywords || []
    };

    const hitTargets = ["attack", `attack:${attackType}`, `attack:${kind}`];
    const dmgTargets = ["damage", `damage:${attackType}`, `damage:${kind}`];

    // Attack roll
    const hitEntries = [
      { id: "half-level", label: "Metade do nível", type: "untyped", computed: "halfLevel", source: "Level" },
      { id: "ability", label: abilityKey, type: "untyped", value: abilityMod, source: abilityKey }
    ];
    if (prof !== 0) {
      hitEntries.push({ id: "prof", label: `Proficiência (${weapon.name})`, type: "proficiency", value: prof, source: weapon.name });
    }
    if (enh !== 0) {
      hitEntries.push({ id: "enh", label: `Enhancement (${gear.name})`, type: "enhancement", value: enh, source: gear.name });
    }
    hitEntries.push(...collectMatchingOriginBonuses(character, hitTargets, context, activeConditions, equippedState));

    const equippedArmor = equipped.find((i) => i.slot === "armor");
    if (equippedArmor && !hasArmorProficiency(character, equippedArmor)) {
      hitEntries.push({
        id: "armor-nonprof",
        label: `Sem proficiência: ${equippedArmor.name}`,
        source: "Armor Proficiency",
        type: "untyped",
        value: -2
      });
    }

    const hitCalc = resolveBonuses(0, hitEntries, character);

    // Damage roll
    let damageDice = "";
    let diceCount = 0;
    let diceSides = 0;
    let isTwoHanded = false;
    let dmgCalc = null;
    let damageFormatted = "—";
    let critFormatted = "—";
    let critDice = "";
    let critBase = 0;

    if (!atk.noDamage) {
      if (kind === "weapon" && typeof atk.weaponDiceCount === "number") {
        if (atk.weaponDiceCount > 0 && weapon && weapon.damageDice) {
          const wd = parseDice(weapon.damageDice);
          diceCount = wd.count * atk.weaponDiceCount;
          diceSides = wd.sides;
          damageDice = `${diceCount}d${diceSides}`;
        }
      } else if (atk.damageDice) {
        const pd = parseDice(atk.damageDice);
        diceCount = pd.count;
        diceSides = pd.sides;
        damageDice = atk.damageDice;
      }

      const dmgEntries = [
        { id: "ability", label: abilityKey, type: "untyped", value: abilityMod, source: abilityKey }
      ];
      if (enh !== 0) {
        dmgEntries.push({ id: "enh", label: `Enhancement (${gear.name})`, type: "enhancement", value: enh, source: gear.name });
      }
      const offHandEquipped = equipped.some((i) => i.slot === "off-hand");
      if (kind === "weapon" && weapon && weapon.versatile && !offHandEquipped && diceCount > 0) {
        isTwoHanded = true;
        dmgEntries.push({ id: "versatile", label: "Versatile (2 mãos)", type: "untyped", value: 1, source: weapon.name });
      }
      dmgEntries.push(...collectMatchingOriginBonuses(character, dmgTargets, context, activeConditions, equippedState));

      dmgCalc = resolveBonuses(0, dmgEntries, character);
      if (damageDice) {
        damageFormatted = dmgCalc.total >= 0 ? `${damageDice}+${dmgCalc.total}` : `${damageDice}${dmgCalc.total}`;
      } else {
        damageFormatted = String(dmgCalc.total);
      }

      critBase = diceCount * diceSides + dmgCalc.total;
      critDice = enh > 0 ? `${enh}d6` : "";
      critFormatted = critDice ? `${critDice} + MAX (${critBase})` : `MAX (${critBase})`;
    }

    return {
      name: atk.name,
      kind,
      attackType,
      ability: abilityKey,
      defense: atk.defense || "",
      gearName: gear ? gear.name : (kind === "implement" ? "Sem implemento equipado" : "Sem arma equipada"),
      keywords: atk.keywords || [],
      noDamage: Boolean(atk.noDamage),
      hit: hitCalc,
      hitFormatted: hitCalc.total >= 0 ? `+${hitCalc.total}` : String(hitCalc.total),
      damageDice,
      damage: dmgCalc,
      damageFormatted,
      critBase,
      critDice,
      critFormatted,
      twoHanded: isTwoHanded,
      extras: atk.extras || ""
    };
  }

  function computePowerAttacks(character, activeConditions, equippedState) {
    return (character.powerAttacks || [])
      .filter((a) => a && a.kind)
      .map((a) => computePowerAttack(character, a, activeConditions, equippedState));
  }

  window.calc4E = {
    SLOT_LABELS,
    getAbilityMod,
    isItemEquipped,
    getEquippedItems,
    getEquippedImplements,
    hasArmorProficiency,
    getOriginNotesForTarget,
    getSharedConditions,
    resolveBonuses,
    computeDefense,
    computeAllDefenses,
    computeInitiative,
    computeSpeed,
    computeSkill,
    computeAllSkills,
    computeBasicAttack,
    computeBasicAttacks,
    computePowerAttack,
    computePowerAttacks
  };
})();

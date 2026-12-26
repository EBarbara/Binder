(function () {
  function splitLines(text) {
    return String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  }

  function slugify(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[’'`]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function normalizePowerKey(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/\[[^\]]*\]/g, "")
      .replace(/augment\s*\d+/gi, "")
      .replace(/sec\.?/gi, "")
      .replace(/\bthe\b/g, "")
      .replace(/jynx/g, "jinx")
      .replace(/[’'`]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function findSectionRange(lines, headerRegex, allHeaderRegexes) {
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
      if (headerRegex.test(lines[i].trim())) {
        start = i + 1;
        break;
      }
    }
    if (start === -1) return [];
    let end = lines.length;
    for (let i = start; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      if (allHeaderRegexes.some((rx) => rx.test(trimmed))) {
        end = i;
        break;
      }
    }
    return lines.slice(start, end);
  }

  function parseAttackBlock(sectionLines, isBasic) {
    const attacks = [];
    let current = null;
    let headerCols = null;

    for (const rawLine of sectionLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      if (/^Total\s+level\/2/i.test(trimmed)) {
        headerCols = trimmed.split(/\t+/).map((s) => s.trim().toLowerCase());
        continue;
      }

      // Check indentation: new attack lines start with exactly 1 tab (or minimal indent) followed by name
      const leadingTabs = (rawLine.match(/^\t+/) || [""])[0].length;
      const parts = rawLine.split(/\t+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) continue;

      // Continuation line (indented deeply or no numeric attack bonus in col 1)
      const hasAttackNum = parts.length >= 2 && /^-?\d+$/.test(parts[1]);
      if (current && (!hasAttackNum || leadingTabs >= 3)) {
        const extraText = parts.join(" ");
        current.extras = current.extras ? `${current.extras} ${extraText}` : extraText;
        continue;
      }

      if (!hasAttackNum) continue;

      const name = parts[0];
      const attack = `+${parts[1].replace(/^\+/, "")}`;

      // Check if this is a special non-damage line like "Whispers of the Dream King [I] ... Hit: ..."
      const hitIdx = parts.findIndex((p) => /^Hit:/i.test(p));
      if (hitIdx !== -1) {
        current = {
          name,
          attack,
          attackBreakdown: "",
          damage: "—",
          damageBreakdown: "",
          crit: "—",
          extras: parts.slice(hitIdx).join(" ")
        };
        attacks.push(current);
        continue;
      }

      // Find damage total column: first token after attack numbers that looks like dice (1d10+11, 2d12+6) or
      // appears where Damage total starts. In tab-split arrays with empty tabs collapsed, we locate crit (MAX/3d6+MAX)
      // and walk back.
      const critIdx = parts.findIndex((p) => /MAX\(/i.test(p) || /^\d+d\d+\+MAX/i.test(p));
      let damage = "—";
      let crit = "—";
      let extras = "";
      let attackBreakdown = "";
      let damageBreakdown = "";

      if (critIdx !== -1) {
        crit = parts[critIdx];
        extras = parts.slice(critIdx + 1).join(" ");

        // Locate damage total between col 2 and critIdx
        let dmgIdx = -1;
        for (let i = 2; i < critIdx; i++) {
          if (/^\d+d\d+/i.test(parts[i])) {
            dmgIdx = i;
            break;
          }
        }
        // Fallback for flat damage powers like Intellect Snap (11) or Staggering Note (9)
        if (dmgIdx === -1) {
          const maxMatch = crit.match(/MAX\((\d+)\)/i);
          if (maxMatch) {
            const target = maxMatch[1];
            const exactIdx = parts.findIndex((p, i) => i >= 2 && i < critIdx && p === target);
            if (exactIdx !== -1) dmgIdx = exactIdx;
          }
          if (dmgIdx === -1) {
            let best = -1;
            for (let i = 2; i < critIdx; i++) {
              if (/^\d+$/.test(parts[i]) && Number(parts[i]) > best) {
                best = Number(parts[i]);
                dmgIdx = i;
              }
            }
          }
        }

        if (dmgIdx !== -1) {
          damage = parts[dmgIdx];
          if (isBasic) {
            attackBreakdown = parts.slice(2, dmgIdx).join(" + ");
            damageBreakdown = parts.slice(dmgIdx + 1, critIdx).join(" + ");
          }
        }
      } else {
        // Fallback if no MAX() crit token found
        const diceIdx = parts.findIndex((p, idx) => idx >= 2 && /^\d+d\d+/i.test(p));
        if (diceIdx !== -1) damage = parts[diceIdx];
      }

      // Clean up crit display slightly
      crit = crit.replace(/MAX\(/i, "MAX (");

      current = {
        name,
        attack,
        attackBreakdown,
        damage,
        damageBreakdown,
        crit,
        extras
      };
      attacks.push(current);
    }

    return attacks;
  }

  function parsePowersText(powersText) {
    const lines = splitLines(powersText);
    const blocks = [];
    let current = [];

    for (const line of lines) {
      if (!line.trim()) {
        if (current.length > 0) {
          blocks.push(current);
          current = [];
        }
        continue;
      }
      current.push(line);
    }
    if (current.length > 0) blocks.push(current);

    return blocks.map((block) => {
      const titleLine = block[0].trim();
      const dashIdx = titleLine.indexOf(" - ");
      const name = dashIdx !== -1 ? titleLine.slice(0, dashIdx).trim() : titleLine;
      const source = dashIdx !== -1 ? titleLine.slice(dashIdx + 3).trim() : "";

      let flavor = "";
      let usage = "at-will";
      let usageLabel = "At-Will";
      let keywords = [];
      let action = "";
      let range = "";
      const powerLines = [];
      const augments = [];
      let inAugment = null;

      let idx = 1;
      // Optional flavor line (before usage line)
      if (idx < block.length && !/^(At-Will|Encounter|Daily)\b/i.test(block[idx].trim())) {
        flavor = block[idx].trim();
        idx++;
      }

      // Usage + keywords line
      if (idx < block.length) {
        const uLine = block[idx].trim();
        if (/^Encounter/i.test(uLine)) usage = "encounter";
        else if (/^Daily/i.test(uLine)) usage = "daily";
        else usage = "at-will";

        const starParts = uLine.split(/[✦•*]/);
        usageLabel = starParts[0].trim();
        if (starParts[1]) {
          keywords = starParts[1]
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean);
        }
        idx++;
      }

      // Action + range line
      if (idx < block.length) {
        const arLine = block[idx].trim();
        const match = arLine.match(
          /^((?:No Action|Free Action|Minor Action|Move Action|Standard Action|Immediate Reaction|Immediate Interrupt|Opportunity Action))\s+(.*)$/i
        );
        if (match) {
          action = match[1].trim();
          range = match[2].trim();
        } else {
          action = arLine;
        }
        idx++;
      }

      // Remaining lines
      for (; idx < block.length; idx++) {
        const raw = block[idx];
        const trimmed = raw.trim();
        if (!trimmed) continue;

        const augMatch = trimmed.match(/^Augment\s+(\d+)\s*(.*)$/i);
        if (augMatch) {
          inAugment = { cost: Number(augMatch[1]), text: augMatch[2].trim() };
          augments.push(inAugment);
          continue;
        }

        if (inAugment && /^\t/.test(raw)) {
          inAugment.text = inAugment.text ? `${inAugment.text} ${trimmed}` : trimmed;
          continue;
        }
        inAugment = null;

        const kv = trimmed.match(/^([^:]{2,36}):\s*(.+)$/);
        if (kv) {
          powerLines.push({ label: kv[1].trim(), text: kv[2].trim() });
        } else if (powerLines.length > 0) {
          powerLines[powerLines.length - 1].text += ` ${trimmed}`;
        } else {
          powerLines.push({ label: "Info", text: trimmed });
        }
      }

      // Determine maxUses from usage + text hints (e.g. twice per encounter, three times per encounter)
      let maxUses = 0;
      if (usage === "encounter" || usage === "daily") {
        maxUses = 1;
        const fullText = powerLines.map((l) => l.text).join(" ");
        if (/three times per encounter/i.test(fullText)) maxUses = 3;
        else if (/twice per encounter|two times per encounter/i.test(fullText)) maxUses = 2;
      }

      return {
        id: slugify(name),
        name,
        source,
        usage,
        usageLabel,
        maxUses,
        keywords,
        action,
        range,
        quickAttack: "",
        flavor,
        lines: powerLines,
        augments: augments.length > 0 ? augments : undefined
      };
    });
  }

  function parseNamedList(sectionLines, dashMode) {
    const items = [];
    for (const raw of sectionLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;

      const isSubLine = /^\t{2,}/.test(raw);
      if (isSubLine && items.length > 0) {
        items[items.length - 1].text = items[items.length - 1].text
          ? `${items[items.length - 1].text} ${trimmed}`
          : trimmed;
        continue;
      }

      if (dashMode === "colon-or-dash") {
        const m = trimmed.match(/^([^:\-–]{2,55}?)\s*(?::|\s[-–])\s*(.+)$/);
        if (m) {
          items.push({ name: m[1].trim(), text: m[2].trim() });
        } else {
          items.push({ name: trimmed, text: "" });
        }
      } else {
        const m = trimmed.match(/^(.+?)\s+[-–]\s+(.+)$/);
        if (m) {
          items.push({ name: m[1].trim(), text: m[2].trim() });
        } else {
          items.push({ name: trimmed, text: "" });
        }
      }
    }
    return items;
  }

  function parseEquipment(sectionLines) {
    const items = [];
    let current = null;

    for (const raw of sectionLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const tabs = (raw.match(/^\t+/) || [""])[0].length;

      if (tabs <= 1 && !/^Power\s*\(/i.test(trimmed)) {
        current = { name: trimmed, tag: "", text: "" };
        items.push(current);
        continue;
      }
      if (!current) continue;

      const powerTag = trimmed.match(/^Power\s*\(([^)]+)\)(?:\s*[-–]\s*(.*))?$/i);
      if (powerTag) {
        current.tag = powerTag[1].trim();
        if (powerTag[2]) {
          current.text = current.text ? `${current.text} ${powerTag[2].trim()}` : powerTag[2].trim();
        }
        continue;
      }

      current.text = current.text ? `${current.text} ${trimmed}` : trimmed;
    }

    return items.map((it) => ({
      name: it.name,
      tag: it.tag || "Item",
      text: it.text
    }));
  }

  function parseCharacterSheet(sheetText, powersText, meta) {
    const lines = splitLines(sheetText);
    const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);

    const headerRegexes = [
      /^Weapon Proficiency/i,
      /^Armor Proficiency/i,
      /^Implements/i,
      /^Defenses/i,
      /^Basic Attacks/i,
      /^Power Attacks/i,
      /^Power Triggers/i,
      /^Extras/i,
      /^Feats/i,
      /^Skills/i,
      /^Equipment:?/i,
      /^Rituals Known/i,
      /^Algoritmo/i
    ];

    // Header info
    const firstLine = nonEmpty[0] || meta.name;
    const nameMatch = firstLine.match(/^([^\(]+?)(?:\s*\(([^)]+)\))?$/);
    const name = nameMatch ? nameMatch[1].trim() : meta.name;
    const alias = nameMatch && nameMatch[2] ? nameMatch[2].trim() : meta.alias || "";

    const levelLine = nonEmpty.find((l) => /^Level\s+\d+/i.test(l)) || "";
    const level = Number((levelLine.match(/\d+/) || [0])[0]);
    const raceLine = nonEmpty[2] || "";
    const alignment = nonEmpty[3] || "";

    const classLine = nonEmpty.find((l) => /^Class:/i.test(l)) || "";
    const paragonLine = nonEmpty.find((l) => /^Paragon Path:/i.test(l)) || "";
    const epicLine = nonEmpty.find((l) => /^Epic Destiny:/i.test(l)) || "";

    const className = classLine.replace(/^Class:\s*/i, "").trim();
    const paragonPath = paragonLine.replace(/^Paragon Path:\s*/i, "").trim();
    const epicDestiny = epicLine.replace(/^Epic Destiny:\s*/i, "").trim();

    // Abilities
    const abilities = [];
    for (const key of ["STR", "CON", "DEX", "INT", "WIS", "CHA"]) {
      const rx = new RegExp(`^${key}\\s+(\\d+)\\s+([+-]?\\d+)`, "i");
      const line = nonEmpty.find((l) => rx.test(l));
      if (line) {
        const m = line.match(rx);
        const modNum = Number(m[2]);
        abilities.push({
          key,
          score: Number(m[1]),
          mod: modNum >= 0 ? `+${modNum}` : String(modNum)
        });
      }
    }

    // Core stats
    const findNum = (rx, fallback = 0) => {
      const line = nonEmpty.find((l) => rx.test(l));
      if (!line) return fallback;
      const m = line.match(rx);
      return Number(m[1]);
    };
    const findStr = (rx, fallback = "") => {
      const line = nonEmpty.find((l) => rx.test(l));
      if (!line) return fallback;
      const m = line.match(rx);
      return (m[1] || "").trim();
    };

    const maxHp = findNum(/^HP\s*[-–:]\s*(\d+)/i);
    const bloodied = findNum(/^Bloodied at\s*[-–:]\s*(\d+)/i);
    const surgeValue = findNum(/^Healing Surge\s*[-–:]\s*(\d+)/i);
    const maxSurges = findNum(/^Surges per day\s*[-–:]\s*(\d+)/i);
    const maxPowerPoints = findNum(/^Power points\s*[-–:]\s*(\d+)/i, 0);
    const speed = findStr(/^Speed\s*[-–:]\s*(.+)$/i);
    const vision = findStr(/^Vision\s*[-–:]\s*(.+)$/i);
    const passivePerception = findNum(/^Passive Perception\s*[-–:]\s*(\d+)/i);
    const passiveInsight = findNum(/^Passive Insight\s*[-–:]\s*(\d+)/i);
    const resistances = nonEmpty.filter((l) => /Resistance\s+\d+|Resist\s+\d+/i.test(l) && !/Superior Fortitude/i.test(l)).join(" • ");

    // Initiative
    const initLine = nonEmpty.find((l) => /^Initiative\s+/i.test(l)) || "";
    const initMatch = initLine.match(/^Initiative\s+(\d+)\s*=\s*(.+)$/i);
    const initiative = initMatch ? `+${initMatch[1]}` : "+0";
    const initiativeNote = initMatch ? initMatch[2].replace(/\t+/g, " ").trim() : "";

    // Proficiencies
    const weapons = findSectionRange(lines, /^Weapon Proficiency/i, headerRegexes).map((l) => l.trim()).filter(Boolean).join(" ");
    const armor = findSectionRange(lines, /^Armor Proficiency/i, headerRegexes).map((l) => l.trim()).filter(Boolean).join(" ");
    const implementsStr = findSectionRange(lines, /^Implements/i, headerRegexes).map((l) => l.trim()).filter(Boolean).join(" ");

    // Defenses
    const defLines = findSectionRange(lines, /^Defenses/i, headerRegexes);
    const defenses = [];
    for (const raw of defLines) {
      const trimmed = raw.trim();
      if (!trimmed || /^Total\s*=/i.test(trimmed)) continue;
      const parts = raw.split(/\t+/).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2 || !/^\d+$/.test(parts[1])) continue;
      const defName = parts[0] === "Reflexes" ? "Reflex" : parts[0];
      const total = Number(parts[1]);
      // Trailing note (non-numeric)
      let note = "";
      let lastNumIdx = parts.length - 1;
      while (lastNumIdx > 1 && !/^[+-]?\d+$/.test(parts[lastNumIdx])) {
        lastNumIdx--;
      }
      if (lastNumIdx < parts.length - 1) {
        note = parts.slice(lastNumIdx + 1).join(" ");
      }
      const breakdown = parts.slice(2, lastNumIdx + 1).join(" + ");
      defenses.push({ name: defName, total, breakdown, note });
    }

    // Attacks
    const basicAttacks = parseAttackBlock(findSectionRange(lines, /^Basic Attacks/i, headerRegexes), true);
    const powerAttacks = parseAttackBlock(findSectionRange(lines, /^Power Attacks/i, headerRegexes), false);

    // Triggers
    const triggers = findSectionRange(lines, /^Power Triggers/i, headerRegexes)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const idx = line.lastIndexOf(" - ");
        if (idx !== -1) {
          return { when: line.slice(0, idx).trim(), power: line.slice(idx + 3).trim() };
        }
        return { when: line, power: "Trigger" };
      });

    // Powers + auto quickAttack link from powerAttacks
    const powers = parsePowersText(powersText);
    for (const p of powers) {
      const pKey = normalizePowerKey(p.name);
      const match = powerAttacks.find((a) => {
        const aKey = normalizePowerKey(a.name);
        return aKey === pKey || (aKey && pKey && (aKey.startsWith(pKey) || pKey.startsWith(aKey)));
      });
      if (match) {
        const attackLine = p.lines.find((l) => /^(Primary )?Attack$/i.test(l.label));
        let vsDef = "";
        if (attackLine) {
          const vsMatch = attackLine.text.match(/vs\.?\s*(AC|Fortitude|Fort|Reflex|Ref|Will)/i);
          if (vsMatch) {
            const shortDef = vsMatch[1].replace(/Fortitude/i, "Fort").replace(/Reflex/i, "Ref");
            vsDef = ` vs ${shortDef}`;
          }
        }
        const dmgPart = match.damage && match.damage !== "—" ? ` • ${match.damage}` : "";
        p.quickAttack = `${match.attack}${vsDef}${dmgPart}`;
      }
    }

    // Skills
    const skills = findSectionRange(lines, /^Skills/i, headerRegexes)
      .map((l) => l.trim())
      .filter((l) => l && !/^Total\s*=/i.test(l))
      .map((line) => {
        const parts = line.split(/\t+/).map((p) => p.trim()).filter(Boolean);
        const m = parts[0].match(/^([A-Za-z]+)\s*\(([^)]+)\)\s*(\d+)?$/);
        if (!m) return null;
        const skillName = m[1];
        const ability = m[2];
        let total = 0;
        let trained = false;
        const nums = line.split(/\s+/).filter((tok) => /^-?\d+$/.test(tok)).map(Number);
        if (nums.length > 0) total = nums[0];
        if (nums.length >= 4 && nums[3] === 5) trained = true;
        return { name: skillName, ability, total, trained };
      })
      .filter(Boolean);

    // Extras, Feats, Equipment, Rituals, Algorithm
    const extras = parseNamedList(findSectionRange(lines, /^Extras/i, headerRegexes), "colon-or-dash");
    const feats = parseNamedList(findSectionRange(lines, /^Feats/i, headerRegexes), "dash");
    const equipment = parseEquipment(findSectionRange(lines, /^Equipment:?/i, headerRegexes));
    const rituals = findSectionRange(lines, /^Rituals Known/i, headerRegexes).map((l) => l.trim()).filter(Boolean);
    const algorithm = findSectionRange(lines, /^Algoritmo/i, headerRegexes).map((l) => l.trim()).filter(Boolean);

    // Short subtitle
    const raceShort = raceLine.split(/\s+/).pop() || "";
    const subtitle = `Level ${level} ${raceShort} • ${className}`;

    return {
      id: meta.id,
      name,
      alias,
      subtitle,
      level,
      race: raceShort,
      size: raceLine.split(/\s+/)[0] || "",
      gender: raceLine.split(/\s+/)[1] || "",
      alignment,
      className,
      paragonPath,
      epicDestiny,
      accent: meta.accent,
      stats: {
        maxHp,
        bloodied,
        surgeValue,
        maxSurges,
        maxPowerPoints,
        resistances,
        speed,
        vision,
        passivePerception,
        passiveInsight,
        initiative,
        initiativeNote
      },
      abilities,
      defenses,
      proficiencies: {
        weapons,
        armor,
        implements: implementsStr
      },
      triggers,
      basicAttacks,
      powerAttacks,
      powers,
      skills,
      equipment,
      feats,
      extras,
      rituals,
      algorithm
    };
  }

  window.parseCharacterSheet = parseCharacterSheet;
})();

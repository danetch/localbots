// Ascendant Voidcores (Voidforge, patch 12.0.5): one Voidcore raises one FULLY UPGRADED weapon, off-hand or trinket ("Ascendant
// Voidforged", no further upgrade). Gain, as the user saw it in game (29 Nov 2026): crafted items +6 (331 -> 337), others +7 (Myth 6/6
// 334 -> 341); the real rule ("6 or 7 depending on the starting item level") is not known yet: change GAIN when it is.
// Eligible (user's choice): fully upgraded only = Hero or Myth track at its last level (from the item's upgrade bonus id, as lib/upgrade.js
// reads it), or a crafted item at the crafted maximum. No limit on the number of Voidcores: every eligible item gets one.
// Items without a known track (older seasons, PvP...) are left as they are; a raised item is never raised again (it is above its maximum).
const { setIlevel, ilvlOf } = require('./upgrade');
const GAIN = { crafted: 6, track: 7 };
const SLOT = /^(main_hand|off_hand|trinket[12]?)$/;
const ELIGIBLE_TRACKS = /^(hero|myth)$/i;
const idOf = it => (/(?:^|,)id=(\d+)/.exec(it || '') || [])[1] || '';

// ctx = { upgrade: enhance.json upgrade map, prog: loadProg(), craftIds: Set<string>, craftMax: crafted item level maximum }
// -> gain (0 when not eligible)
function gainOf(item, label, ctx) {
  const cur = ilvlOf(item, label); if (!cur) return 0;
  if (ctx.craftIds?.has(idOf(item)) || /crafted_stats=/.test(item)) return cur === ctx.craftMax ? GAIN.crafted : 0;
  const bonus = (/bonus_id=([\d\/:]+)/.exec(item || '') || [])[1];
  for (const b of (bonus || '').split(/[\/:]/)) {
    const u = ctx.upgrade?.[b]; if (!u) continue;
    const T = ctx.prog?.tracks?.[ctx.prog?.upgradeTracks?.[u[0]]];
    if (!T || !ELIGIBLE_TRACKS.test(T.name)) return 0;
    return cur === T.ilvl[T.ilvl.length - 1] ? GAIN.track : 0;
  }
  return 0;
}
// A loot drop has no bonus ids: it is fully upgraded only when the run asks for fully upgraded drops; then its level is its track's last
// level, and only the Hero and Myth maxima are eligible.
function dropGain(ilvl, ctx, fullyUpgraded) {
  if (!fullyUpgraded) return 0;
  const maxes = Object.values(ctx.prog?.tracks || {}).filter(T => ELIGIBLE_TRACKS.test(T.name)).map(T => T.ilvl[T.ilvl.length - 1]);
  return maxes.includes(+ilvl) ? GAIN.track : 0;
}
// -> { item, from, to } | null
function raise(item, label, ctx) {
  const g = gainOf(item, label, ctx); if (!g) return null;
  const from = ilvlOf(item, label); return { item: setIlevel(item, from + g), from, to: from + g };
}

// The /simc export (equipped and bag lines): eligible weapon / off-hand / trinket lines get ilevel=<new>, and the "# Name (ilvl)" comment
// above them shows the new level. -> { text, done: [{ name, from, to }] }
function text(src, ctx) {
  const lines = String(src || '').split(/\r?\n/), done = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#\s*)?(main_hand|off_hand|trinket1|trinket2)=(,.*)$/.exec(lines[i]); if (!m) continue;
    const c = i > 0 ? /^#\s*(.*?)\s*\((\d{2,3})\)\s*$/.exec(lines[i - 1]) : null;
    const r = raise(m[3], c ? `${c[1]} (${c[2]})` : '', ctx); if (!r) continue;
    lines[i] = `${m[1] || ''}${m[2]}=${r.item}`;
    if (c) lines[i - 1] = `# ${c[1]} · Voidcore (${r.to})`;
    done.push({ name: c ? c[1] : `item ${idOf(m[3])}`, from: r.from, to: r.to });
  }
  return { text: lines.join('\n'), done };
}
// Top Gear pools after "fully upgraded bag items" (items that just reached their track's last level). -> [{ name, from, to }]
function pools(parsed, ctx) {
  const done = [];
  for (const [key, items] of Object.entries(parsed.pools)) {
    if (!SLOT.test(key)) continue;
    items.forEach((it, i) => {
      const lab = parsed.labels[it] || '', r = raise(it, lab, ctx); if (!r) return;
      items[i] = r.item;
      parsed.labels[r.item] = `${lab.replace(/\s*\([^()]*\)\s*$/, '') || 'item'} · Voidcore (${r.to})`;
      for (const arr of Object.values(parsed.equipped)) { const j = arr.indexOf(it); if (j >= 0) arr[j] = r.item; }
      done.push({ name: lab.replace(/\s*\([^()]*\)\s*$/, ''), from: r.from, to: r.to });
    });
  }
  return done;
}
// Crafted variants ({ slot, item, label }) at the crafted maximum. -> count
function variants(vars, ctx) {
  let n = 0;
  for (const v of vars) {
    if (!SLOT.test(v.slot)) continue;
    const r = raise(v.item, '', ctx); if (!r) continue;
    v.item = r.item; v.label = v.label.replace(/\((\d{2,3})\)/, `(${r.to}, Voidcore)`); n++;
  }
  return n;
}
// Loot drops ({ ilvl, slots, name }) of a run whose drops are fully upgraded. -> count
function drops(items, ctx, fullyUpgraded) {
  let n = 0;
  for (const it of items) {
    if (!it.slots?.some(s => SLOT.test(s))) continue;
    const g = dropGain(it.ilvl, ctx, fullyUpgraded); if (!g) continue;
    it.ilvl += g; it.voidcore = true; n++;
  }
  return n;
}
module.exports = { GAIN, SLOT, gainOf, dropGain, raise, text, pools, variants, drops };

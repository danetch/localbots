// End-to-end: loads main.js with a stubbed `electron`, a fake simc (test/fakesimc.js).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-')), H = {}, logs = [];
process.env.FAKESIMC_LOG = path.join(ud, 'inputs.log');
process.env.POLYGNOME_DATA = path.join(__dirname, 'fixtures', 'data');   // frozen season data (not the live data/, which changes every season)   // own fake-simc log: test files run in parallel
const electron = { app: { getPath: () => ud, getVersion: () => '0.2.0', isPackaged: false, whenReady: () => ({ then: f => f() }), on() {}, quit() {} },
  BrowserWindow: function () { this.webContents = { send: (ch, l) => { if (ch === 'sim:log') logs.push(l); }, setWindowOpenHandler() {}, on() {} }; this.setTitle = this.setMenuBarVisibility = this.loadFile = () => {}; },
  ipcMain: { handle: (n, f) => (H[n] = f) }, dialog: {}, shell: {} };
const orig = Module._load; Module._load = function (r, ...a) { return r === 'electron' ? electron : orig.call(this, r, ...a); };
fs.writeFileSync(ud + '/settings.json', JSON.stringify({ simcPath: path.join(__dirname, 'fakesimc.js') }));
fs.chmodSync(path.join(__dirname, 'fakesimc.js'), 0o755);
require('../main.js');
Module._load = orig;

test('top gear runs end to end with the fake simc', async () => {
  const text = 'warrior="Bob"\nspec=fury\nlevel=90\nhead=,id=10\nfinger1=,id=12\nfinger2=,id=13\n# Helm B (300)\n# head=,id=20\n';
  const r = await H['sim:topgear']({}, { text, threads: 1, topN: 5, fight: { fightStyle: 'Patchwerk' }, precision: 'fast' });
  assert.ok(r.total >= 1); assert.ok(r.rows.length >= 1);
  assert.ok(r.report && fs.readFileSync(r.report, 'utf8').includes('fake report'), 'simc html report kept');
  assert.ok(r.rows[0].items[0].wh.startsWith('item='), 'wowhead params');
  const off = await H['sim:topgear']({}, { text, threads: 1, topN: 5, fight: { fightStyle: 'Patchwerk' }, precision: 'fast', report: false });
  assert.strictEqual(off.report, null);
});

test('best in slot: enchants and gems join at round 2, sockets added, DR table', async () => {
  const text = 'rogue="Ann"\nspec=outlaw\nlevel=90\nhead=,id=10\nneck=,id=11,gem_id=240910\nfinger1=,id=12,enchant_id=7965\nfinger2=,id=13\nchest=,id=14\nmain_hand=,id=15\n# Helm B (300)\n# head=,id=20\n';
  logs.length = 0;
  const r = await H['sim:bis']({}, { text, threads: 1, fight: { fightStyle: 'Patchwerk' }, precision: 'fast', report: false, maxRounds: 4, consFrom: 2,
    consumables: {}, enhance: { ench: true, gems: true, add: ['head'] } });
  const f1 = r.set.find(s => s.slot === 'finger1'), head = r.set.find(s => s.slot === 'head');
  assert.ok(/Zul'jin's Mastery/.test(f1.enh), 'best ring enchant chosen: ' + f1.enh);
  assert.ok(/Flawless Deadly Garnet/.test(head.enh), 'jewelbinder socket on head filled: ' + head.enh);
  assert.ok(r.set.every(s => !/^ench:|^gems$/.test(s.slot)), 'pseudo-slots hidden from the set table');
  assert.strictEqual(r.dr.length, 4); assert.ok(r.dr.find(d => d.stat === 'crit').rating > 1300);
  assert.ok(r.rounds.length >= 1 && r.rounds.every(x => x.round > 1 || x.changes.every(c => !/^ench:|^gems$/.test(c.slot))), 'round 1 is gear only');
  const inputs = fs.readFileSync(process.env.FAKESIMC_LOG, 'utf8');
  assert.ok(/profileset_output_data=stats/.test(inputs));
  assert.ok(!/gem_id=240983\/|240983.*240983/.test(inputs.split('=====').pop()), 'diamond used once');
});

test('best in slot: stronger non-tier head over a set piece - Catalyst twin, capped Catalyst, no Catalyst', async () => {
  fs.writeFileSync(ud + '/loot.json', JSON.stringify({ builtAt: new Date().toISOString(), instances: {}, items: {}, consVer: 2,
    tierSets: [{ set: '1', name: 'Test set', tier: 'MID2', cls: 4, ids: ['900', '901', '902', '903', '904'], slots: { head: '900', shoulder: '901', chest: '902', hands: '903', legs: '904' } }] }));
  const text = 'rogue="Ann"\nspec=outlaw\nlevel=90\nhead=,id=900,ilevel=330\nshoulder=,id=901,ilevel=330\nchest=,id=902,ilevel=330\nhands=,id=903,ilevel=330\nlegs=,id=50,ilevel=330\n# Ula\'tek Helm (344)\n# head=,id=777,ilevel=344\n';
  const go = (catalyst, t = text) => H['sim:bis']({}, { text: t, threads: 1, fight: { fightStyle: 'Patchwerk' }, precision: 'fast', report: false, maxRounds: 3, consumables: {}, catalyst });
  const headOf = r => r.set.find(s => s.slot === 'head').label;
  // 1. Catalyst, no charge limit: the twin "Ula'tek Helm -> tier" wins on its own (tier pairs not needed)
  assert.ok(/Ula'tek Helm.*→ tier/.test(headOf(await go({ on: true, max: null }))));
  // 2. Catalyst limited to 1 charge: the head twin is still possible; with 0 charges only a real tier piece elsewhere keeps the 4-piece
  logs.length = 0;
  const bagLegs = text + '# Tier Legs (330)\n# legs=,id=904,ilevel=330\n';
  const r0 = await go({ on: true, max: 0 }, bagLegs);
  assert.ok(/^Ula'tek Helm \(344\)$/.test(headOf(r0)) && /Tier Legs/.test(r0.set.find(s => s.slot === 'legs').label), 'pair head + bag tier legs');
  assert.ok(logs.some(l => /tier piece elsewhere pairs/.test(l)));
  // 3. Catalyst off: same pair
  assert.ok(/^Ula'tek Helm \(344\)$/.test(headOf(await go({ on: false }, bagLegs))));
  fs.rmSync(ud + '/loot.json');
});

test('every run writes a full log file with the export and the per-round trace', () => {
  const d = path.join(ud, 'logs'), f = fs.readdirSync(d).filter(x => /^run-.*\.log$/.test(x)).sort().pop();
  const t = fs.readFileSync(path.join(d, f), 'utf8');
  assert.ok(/--- export ---/.test(t) && /-- Round 1: all options/.test(t) && /validated upgrade sets/.test(t) && />> Finished\./.test(t));
});

test('top gear: bag items fully upgraded and consumables ranked on the best combination', async () => {
  logs.length = 0;
  const text = 'warrior="Bob"\nspec=fury\nlevel=90\nhead=,id=10\nfinger1=,id=12\nfinger2=,id=13\n# Helm B (311)\n# head=,id=20,bonus_id=12843\n';
  const r = await H['sim:topgear']({}, { text, threads: 1, topN: 5, fight: { fightStyle: 'Patchwerk' }, precision: 'fast', report: false, upgradeBags: 'bags',
    consumables: { flask: ['flask_a', 'flask_b'] } });
  assert.ok(logs.some(l => /Helm B 311 → 321 \(Hero 6\/6\)/.test(l)), 'upgrade logged');
  assert.ok(r.rows.some(x => x.items.some(t => /Helm B \(311 → 321\)/.test(t.label))));
  assert.strictEqual(r.consumablesRank.length, 1); assert.strictEqual(r.consumablesRank[0].options.length, 2);
});

test('top gear: gems optimised on the best combination, jewelbinder socket used', async () => {
  logs.length = 0;
  const text = 'rogue="Ann"\nspec=outlaw\nlevel=90\nhead=,id=10\nneck=,id=11,gem_id=240910\nfinger1=,id=12\nfinger2=,id=13\n# Helm B (300)\n# head=,id=20\n';
  const r = await H['sim:topgear']({}, { text, threads: 1, topN: 3, fight: { fightStyle: 'Patchwerk' }, precision: 'fast', report: false, enhance: { gems: true, add: ['head'] } });
  assert.ok(/Flawless Deadly Garnet/.test(r.gemsNote), 'gems: ' + r.gemsNote);
  assert.ok(logs.some(l => /4 gem socket/.test(l)), 'neck + 2 rings + jewelbinder head');
});

test('top gear: enchants with gems, crafted stats probe and per-finalist stat pairs', async () => {
  logs.length = 0;
  const text = 'rogue="Ann"\nspec=outlaw\nlevel=90\nhead=,id=10\nneck=,id=11,gem_id=240910\nfinger1=,id=12,enchant_id=7965\nfinger2=,id=13\nchest=,id=14\nmain_hand=,id=15\n';
  fs.writeFileSync(ud + '/loot.json', JSON.stringify({ builtAt: new Date().toISOString(), instances: {}, items: {}, consVer: 2, crafted: [],
    embellishments: [{ name: 'Arcanoweave Lining', key: 'arcanoweave_lining', bonusId: 99001 }] }));
  fs.writeFileSync(ud + '/crafted.json', JSON.stringify({ ilvl: 331, statPairs: ['32/36', '36/49', '32/49'], embellishments: { 'arcanoweave lining': { slots: ['wrist', 'back'] } },
    extraItems: [{ id: 501, name: 'Woven Bracers', slot: 'wrist' }, { id: 502, name: 'Woven Cloak', slot: 'back' }] }));
  const r = await H['sim:topgear']({}, { text, threads: 1, topN: 4, fight: { fightStyle: 'Patchwerk' }, precision: 'fast', report: false,
    crafted: { on: true, emb: ['arcanoweave lining'], pairs: ['32/36', '36/49', '32/49'], plain: false }, enhance: { ench: true, gems: true, add: [] } });
  assert.ok(logs.some(l => /Crafted stats probe/.test(l)), 'probe ran');
  assert.ok(logs.some(l => /stat-pair combinations of the crafted pieces/.test(l)), 'per-finalist pairs ran');
  assert.ok(/Zul'jin's Mastery/.test(r.enchNote), 'enchants: ' + r.enchNote);
  assert.ok(r.rows[0].items.some(t => /Woven/.test(t.label)), 'two embellished crafted pieces in the best row (fake simc rewards embellishments)');
  fs.rmSync(ud + '/loot.json'); fs.rmSync(ud + '/crafted.json');
});

test('game data log: startup check written to logs/data-updates.log', async () => {
  await H['loot:status']({}, 'app start');
  const t = fs.readFileSync(path.join(ud, 'logs', 'data-updates.log'), 'utf8');
  assert.match(t, /Check \(app start, live data\): (update needed: .+|up to date)/);
});

test('food check: same foods and same simc reuse the previous result (no simc run)', async () => {
  const { checkFoods, foodKey } = require('../main.js'), simc = path.join(__dirname, 'fakesimc.js');
  const food = [{ value: 'roast', label: 'Roast' }, { value: 'tea', label: 'Tea' }], kept = [{ value: 'roast', label: 'Roast — +59 Mastery' }];
  fs.writeFileSync(path.join(ud, 'food-check.json'), JSON.stringify({ key: foodKey(food, simc), at: '2026-10-26T10:00:00Z', list: kept, dropped: ['Tea'] }));
  const lines = [], built = { consumables: { food: [...food] } };
  await checkFoods(built, l => lines.push(l));
  assert.deepStrictEqual(built.consumables.food, kept); assert.strictEqual(built.foodVer, 1);
  assert.match(lines.join('\n'), /not simulated again/);
  // another food list: checked again (the cached result does not apply)
  const other = { consumables: { food: [...food, { value: 'stew', label: 'Stew' }] } }, l2 = [];
  await checkFoods(other, l => l2.push(l));
  assert.match(l2.join('\n'), /checking 3 foods/);
});

test('bloodlust choice reaches simc (time; health; off with raid buffs off)', async () => {
  const text = 'warrior="Bob"\nspec=fury\nlevel=90\nhead=,id=10\n# Helm B (300)\n# head=,id=20\n';
  const run = async fight => { fs.writeFileSync(process.env.FAKESIMC_LOG, ''); await H['sim:topgear']({}, { text, threads: 1, topN: 2, fight, precision: 'fast', report: false }); return fs.readFileSync(process.env.FAKESIMC_LOG, 'utf8'); };
  assert.match(await run({ fightStyle: 'Patchwerk', raid: 'full', lust: { mode: 'time', value: 95 } }), /bloodlust_time=95/);
  assert.match(await run({ boss: 'kithix', difficulty: 'mythic', raid: 'full', lust: { mode: 'pct', value: 30 } }), /bloodlust_percent=30/);
  assert.doesNotMatch(await run({ fightStyle: 'Patchwerk', raid: 'none', lust: { mode: 'time', value: 95 } }), /bloodlust_time/);
});

test('droptimizer: loot drops ranked end to end (custom item level, class armor filter)', async () => {
  const text = 'warrior="Bob"\nspec=fury\nlevel=90\nhead=,id=10\nfinger1=,id=12\nfinger2=,id=13\n';
  fs.writeFileSync(ud + '/loot.json', JSON.stringify({ builtAt: new Date().toISOString(), consVer: 2, craftVer: 2, crafted: [], embellishments: [], tierSets: [],
    instances: { 900: { name: 'Test Raid', bosses: { 1: { name: 'Boss One', items: [30001, 30002, 30003] } } } },
    items: { 30001: { name: 'Plate Helm', ilvl: 300, cls: 4, sub: 4, inv: 1 }, 30002: { name: 'Cloth Hood', ilvl: 300, cls: 4, sub: 1, inv: 1 }, 30003: { name: 'Band', ilvl: 300, cls: 4, sub: 0, inv: 11 } } }));
  try {
    const r = await H['sim:drop']({}, { text, threads: 1, instanceIds: ['900'], ilvl: 330, instanceSources: {}, fight: { fightStyle: 'Patchwerk' }, precision: 'fast', report: false });
    const names = r.rows.map(x => x.name);
    assert.ok(names.includes('Plate Helm (330)') && names.includes('Band (330)'), names.join(', '));   // custom item level applied
    assert.ok(!names.some(n => /Cloth Hood/.test(n)), 'a warrior does not get cloth');
    assert.ok(r.rows.some(x => x.slot === 'finger1' || x.slot === 'finger2'));
    await assert.rejects(H['sim:drop']({}, { text, threads: 1, instanceIds: [], fight: { fightStyle: 'Patchwerk' }, precision: 'fast' }), /at least one instance/);
  } finally { fs.rmSync(ud + '/loot.json', { force: true }); }
});

test('loot info: the Journal tier identical to "This season" is listed once', () => {
  fs.writeFileSync(ud + '/loot.json', JSON.stringify({ builtAt: new Date().toISOString(), consVer: 2, craftVer: 2, crafted: [], embellishments: [], tierSets: [],
    tiers: { 9: { name: 'Current Season', instances: ['900'] }, 8: { name: 'Midnight', instances: ['900', '901'] } },
    instances: { 900: { name: 'Test Raid', bosses: { 1: { name: 'Boss One', items: [] } } }, 901: { name: 'Old Dungeon', bosses: { 2: { name: 'Old Boss', items: [] } } } }, items: {} }));
  try {
    const ids = H['loot:info']().tiers.map(t => t.id);
    assert.ok(ids.includes('season') && !ids.includes('9') && ids.includes('8'), ids.join(','));
  } finally { fs.rmSync(ud + '/loot.json', { force: true }); }
});

test('season preview: a switch left on with no upcoming season goes back to Live, PTR data deleted, logged', () => {
  const sf = ud + '/settings.json', before = fs.readFileSync(sf, 'utf8');
  fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(before), ptr: true, ptrSeason: 'MID3' }));
  fs.writeFileSync(ud + '/loot-ptr.json', '{}'); fs.writeFileSync(ud + '/food-check-ptr.json', '{}');
  try {
    const st = H['preview:get']();
    assert.deepStrictEqual([st.available, st.reset], [false, true]);
    const s = JSON.parse(fs.readFileSync(sf, 'utf8'));
    assert.strictEqual(s.ptr, false); assert.ok(!('ptrSeason' in s));
    assert.ok(!fs.existsSync(ud + '/loot-ptr.json') && !fs.existsSync(ud + '/food-check-ptr.json'));
    assert.match(fs.readFileSync(path.join(ud, 'logs', 'data-updates.log'), 'utf8'), /Season preview: No upcoming season in testing any more/);
    assert.throws(() => H['settings:set']({}, { ptr: true }), /No upcoming season/);   // the switch cannot be turned on
  } finally { fs.writeFileSync(sf, before); }
});

test('simc readiness: a missing or broken simc stops runs with a clear reason; engine info says why', async () => {
  const sf = ud + '/settings.json', keep = fs.readFileSync(sf, 'utf8'), text = 'warrior="Bob"\nspec=fury\nlevel=90\nhead=,id=10\n';
  const broken = path.join(ud, 'not-simc.js'); fs.writeFileSync(broken, '#!/usr/bin/env node\nprocess.exit(0)\n'); fs.chmodSync(broken, 0o755);
  try {
    for (const [simcPath, why] of [[path.join(ud, 'nowhere', 'simc.exe'), /was not found/], [broken, /did not start or is not SimulationCraft/], ['', /No simc selected/]]) {
      fs.writeFileSync(sf, JSON.stringify({ simcPath }));
      const e = await H['engine:info']({});
      assert.strictEqual(e.ready, false); assert.match(e.reason, why);
      await assert.rejects(H['sim:topgear']({}, { text, threads: 1, topN: 2, fight: { fightStyle: 'Patchwerk' }, precision: 'fast' }), /SimulationCraft is not ready/);
    }
  } finally { fs.writeFileSync(sf, keep); }
  const ok = await H['engine:info']({});
  assert.strictEqual(ok.ready, true); assert.strictEqual(ok.version.simc, '1210-01');
});

test('foods: hidden until simc has checked them; food:check checks them alone once simc is ready', async () => {
  const { foodKey } = require('../main.js'), simc = path.join(__dirname, 'fakesimc.js');
  const food = [{ value: 'roast', label: 'Roast' }, { value: 'tea', label: 'Tea' }], kept = [{ value: 'roast', label: 'Roast — +59 Mastery' }];
  fs.writeFileSync(ud + '/loot.json', JSON.stringify({ builtAt: new Date().toISOString(), consVer: 2, craftVer: 2, crafted: [], embellishments: [], tierSets: [],
    consumables: { flask: [{ value: 'flask_a', label: 'Flask A' }], food, potion: [], augmentation: [] }, instances: {}, items: {} }));
  fs.writeFileSync(path.join(ud, 'food-check.json'), JSON.stringify({ key: foodKey(food, simc), at: '2026-10-28T08:00:00Z', list: kept, dropped: ['Tea'] }));
  try {
    const before = H['loot:info']({});
    assert.strictEqual(before.foodChecked, false); assert.deepStrictEqual(before.consumables.food, [], 'no food before the simc check');
    assert.strictEqual(before.consumables.flask.length, 1, 'other consumables are not held back');
    assert.deepStrictEqual(await H['food:check']({}, 'simc ready'), { checked: true });
    const after = H['loot:info']({});
    assert.strictEqual(after.foodChecked, true); assert.deepStrictEqual(after.consumables.food.map(f => f.value), ['roast']);
    assert.deepStrictEqual(await H['food:check']({}, 'again'), { checked: true }, 'nothing to do the second time');
  } finally { fs.rmSync(ud + '/loot.json', { force: true }); fs.rmSync(path.join(ud, 'food-check.json'), { force: true }); }
});

test('voidcores option: simc gets the raised weapon / trinket in Top Gear, Droptimizer and Best in Slot; off by default', async () => {
  const text = ['warrior="Bob"', 'spec=arms', 'level=90', 'head=,id=10', 'finger1=,id=12', 'finger2=,id=13', '# Blade (334)', 'main_hand=,id=20,bonus_id=12854', '# Charm (331)', 'trinket1=,id=21,bonus_id=12853', '# Other Charm (300)', 'trinket2=,id=23',
    '# Bag Charm (321)', '# trinket1=,id=22,bonus_id=12846'].join('\n');
  const fight = { fightStyle: 'Patchwerk' }, last = () => fs.readFileSync(process.env.FAKESIMC_LOG, 'utf8');
  const run = async (h, extra) => { fs.writeFileSync(process.env.FAKESIMC_LOG, ''); await H[h]({}, { text, threads: 1, topN: 3, fight, precision: 'fast', report: false, maxRounds: 2, consumables: {}, ...extra }); return last(); };
  for (const h of ['sim:topgear', 'sim:bis']) {
    const on = await run(h, { voidcore: true });
    assert.match(on, /main_hand=,id=20,bonus_id=12854,ilevel=341/, h);
    assert.match(on, /id=22,bonus_id=12846,ilevel=328/, h + ': bag trinket (Hero 6/6)');
    assert.doesNotMatch(on, /id=21,bonus_id=12853,ilevel=/, h + ': Myth 5/6 untouched');
    assert.doesNotMatch(await run(h, {}), /ilevel=341/, h + ': off by default');
  }
  fs.writeFileSync(ud + '/loot.json', JSON.stringify({ builtAt: new Date().toISOString(), consVer: 2, craftVer: 2, embVer: 1, crafted: [], embellishments: [], tierSets: [],
    instances: { 900: { name: 'Test Raid', bosses: { 1: { name: 'Boss One', items: [30010, 30003] } } } },
    items: { 30010: { name: 'Drop Sword', ilvl: 318, cls: 2, sub: 7, inv: 13 }, 30003: { name: 'Drop Band', ilvl: 318, cls: 4, sub: 0, inv: 11 } } }));
  try {
    const r = await H['sim:drop']({}, { text, threads: 1, instanceIds: ['900'], ilvl: 334, instanceSources: {}, fight, precision: 'fast', report: false, voidcore: true, upgrade: 'none' });
    assert.match(last(), /main_hand=,id=20,bonus_id=12854,ilevel=341/, 'baseline weapon raised');
    assert.ok(r.rows.some(x => /Drop Band \(334\)/.test(x.name)), 'a ring drop keeps its level ' + r.rows.map(x => x.name));
  } finally { fs.rmSync(ud + '/loot.json', { force: true }); }
});

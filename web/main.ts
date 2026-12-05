import Phaser from 'phaser';
import './style.css';
import actorsUrl from './actors.png?url';
import farmAtlasUrl from './farm_atlas.png?url';
import portraitShop from '../src/assets/images/chibi_shop_1796304099486.jpg?url';
import portraitCarpenter from '../src/assets/images/chibi_carpenter_1796304098467.jpg?url';
import portraitFisher from '../src/assets/images/chibi_fisher_1796304105237.jpg?url';
import portraitDaughter from '../src/assets/images/chibi_daughter_1796304102393.jpg?url';
import portraitMother from '../src/assets/images/chibi_mother_1796304103390.jpg?url';
import {
  answerVisit,
  areaWork,
  attend,
  buyFertilizer,
  buySeed,
  capacity,
  clockLabel,
  cook,
  craftFertilizer,
  date,
  deliver,
  deposit,
  dispatch,
  earlyMarket,
  farmingLevel,
  fertilizerPrice,
  gather,
  gift,
  inventory,
  isMature,
  jot,
  later,
  marketOrder,
  meetingFor,
  night,
  pendingVisit,
  propose,
  raining,
  ruleLabel,
  season,
  siteWorkDetailed,
  sprinklerCost,
  toolTierNames,
  toolUpgradeCost,
  upgradeTool,
  validateRule,
  visitLabel,
  type BuildMode,
  type WorkOutcome,
} from './game';
import { activeJob, defaultJobs, npcJobs, playerJobs, todaysPlan, transitions, zoneNames } from './map';
import { activeErrand, advanceErrand, assign, currentErrand, defaultPlan, distance, errandOffer, errandStatus, inspect, knows, memories, showTo, story, testimony, validatePlan } from './story';
import {
  actors,
  cropList,
  crops,
  fertilizerNames,
  fertilizers,
  itemNames,
  items,
  jobsSchema,
  people,
  readSave,
  restore,
  save,
  sprinklerNames,
  venues,
  type Actor,
  type Crop,
  type Fertilizer,
  type Job,
  type Rule,
  type State,
  type Tool,
} from './state';
import { bool, characterCards, farmPerception, lineContract, Models, num, residentPrompt, shape, str } from './ai';
import { compileDialogueToPlugin, type HarnessOutcome } from './pluginHarness';
import {
  activePlugins,
  canRunPluginAction,
  describePlugin,
  dispatchPluginEvent,
  effectiveFertilizerPrice,
  effectiveSeedPrice,
  effectiveUpgradeCoins,
  exportPluginJson,
  importPluginJson,
  installPlugin,
  listLedgerPluginActions,
  listNpcPluginActions,
  pluginPerception,
  removePlugin,
  runPluginAction,
  togglePlugin,
} from './plugins';
import { TownScene } from './scene';
import { sound } from './sound';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const sheet = byId<HTMLDialogElement>('sheet'), title = byId('sheet-title'), body = byId('sheet-content'), world = byId('world');
const loaded = restore(localStorage);
let state: State = loaded.state;
const models = new Models(), ambient = new Models();
const toolNames: Record<Tool, string> = { hand: '空手', hoe: '短锄', seed: '种袋', can: '水壶', rod: '竹竿' };
const actorRows: Record<Actor, number> = { shop: 1, carpenter: 2, fisher: 3, daughter: 4 };
const speakerPortraits: Record<Actor | 'mother', string> = {
  shop: portraitShop,
  carpenter: portraitCarpenter,
  fisher: portraitFisher,
  daughter: portraitDaughter,
  mother: portraitMother,
};
const speakerRoles: Record<Actor | 'mother', string> = {
  shop: '红布菜铺掌柜',
  carpenter: '河岸木工坊',
  fisher: '柳下老渡工',
  daughter: '镇上水畔少女',
  mother: '祖宅远方来电',
};

const toolIcons: Record<Tool, string> = {
  hand: '<svg class="slot-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M7 9V4.5a1.2 1.2 0 1 1 2.4 0V8M9.4 8V3.8a1.2 1.2 0 1 1 2.4 0V8M11.8 8V4.6a1.2 1.2 0 1 1 2.4 0v5.9c0 3.3-2.2 5.5-5.2 5.5-2.6 0-4.3-1.6-5.2-3.8l-1.1-2.7a1.1 1.1 0 0 1 1.8-1.1L7 10.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hoe: '<svg class="slot-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 16L13.5 7M10.5 4.5l5.5 3-1.6 3-3.9-2.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  seed: '<svg class="slot-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 6.5h7l1.5 8.5a2 2 0 0 1-2 2.3H7a2 2 0 0 1-2-2.3l1.5-8.5zM7.5 6.5L6.5 3.8h7l-1 2.7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="10" cy="11.8" r="1.4" fill="currentColor"/></svg>',
  can: '<svg class="slot-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 9h7v7h-7zM12.5 10.5l4-2.5v2.2l-4 2.3M6.5 9V6.5a2.5 2.5 0 0 1 5 0V9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  rod: '<svg class="slot-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 16.5C7 10 10.5 5.5 15.5 3.5v8.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M15.5 11.7a1.8 1.8 0 1 1-1.8 1.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};

const speakerOnSvg = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 8h3.5L12 4.5v11L7.5 12H4zM14.5 7.5a3.5 3.5 0 0 1 0 5M16.5 5.5a6.2 6.2 0 0 1 0 9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const speakerOffSvg = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 8h3.5L12 4.5v11L7.5 12H4zM14.5 8l4 4m0-4l-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

let page = 0, toastTimer = 0, lastTick = 0, saveTimer = 0, dayRequested = 0;
let buildMode: BuildMode | undefined;
let job: { entry: Job; continuous: boolean; target: string } | undefined;
let fishing: { bite: number; end: number; alerted: boolean } | undefined;
let talking = false, spokenDay = 0, lastBanter = 0;
let speech: { actor: Actor; line: string; until: number } | undefined;
const heard = new Set<string>();
const pairs: [Actor, Actor, string, string][] = [
  ['fisher', 'daughter', '别踩湿石头，站近些看。', '爹，你看那只水鸟！'],
  ['carpenter', 'fisher', '这根缆绳该换头了。', '我待会儿仔细看看。'],
  ['shop', 'daughter', '阿菱，别跑得这么急。', '我刚看见水里闪了一下。'],
];

function note(text: string) {
  const el = byId('toast');
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.textContent = ''; }, 5200);
}

function persist() {
  try { save(localStorage, state); } catch { note('这次没能保存，请从设置导出存档。'); }
  updateHud();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
}

function paragraph(text: string, className = '') {
  const p = el('p', text);
  if (className) p.className = className;
  body.append(p);
  return p;
}

function heading(text: string) { body.append(el('h2', text)); }

function action(text: string, fn: () => void, primary = false) {
  const b = el('button', text);
  b.type = 'button';
  if (primary) b.className = 'primary';
  b.addEventListener('click', () => { sound.click(); fn(); });
  body.append(b);
  return b;
}

function speakerHeader(id: Actor | 'mother', subtitle: string) {
  const card = el('div');
  card.className = 'speaker-card';
  const frame = el('div');
  frame.className = 'portrait-frame';

  const img = document.createElement('img');
  img.className = 'portrait-img';
  img.src = speakerPortraits[id];
  img.alt = `${people[id]}像素头像`;
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => {
    frame.replaceChildren();
    if (id === 'mother') {
      frame.innerHTML = '<svg class="portrait-crest" viewBox="0 0 36 36" aria-hidden="true"><rect x="6" y="7" width="24" height="22" rx="4" fill="#3a826f" stroke="#213242" stroke-width="2"/><path d="M12 15c2-2 10-2 12 0l1.5 3.2-3 1.2-1-1.8h-7l-1 1.8-3-1.2z" fill="#faf0d7"/><circle cx="18" cy="23" r="2.2" fill="#e6b655"/></svg>';
    } else {
      const sprite = el('div');
      sprite.className = 'portrait-sprite';
      sprite.style.backgroundImage = `url(${actorsUrl})`;
      sprite.style.backgroundPosition = `-6px -${actorRows[id] * 96 + 4}px`;
      frame.append(sprite);
    }
  });
  frame.append(img);

  const info = el('div');
  info.className = 'speaker-info';
  const name = el('div', people[id]);
  name.className = 'speaker-name';
  const meta = el('div', `${speakerRoles[id]} · ${subtitle}`);
  meta.className = 'speaker-meta';
  info.append(name, meta);
  card.append(frame, info);
  body.append(card);
}

function open(name: string) {
  if (job) stopJob('');
  const wasOpen = sheet.open;
  scene.cancel();
  fishing = undefined;
  speech = undefined;
  byId('hint-bar').dataset.alert = 'false';
  page++;
  body.replaceChildren();
  title.textContent = name;
  if (!wasOpen) {
    sound.open();
    sheet.showModal();
  }
  sheet.scrollTop = 0;
}

function close() {
  if (sheet.open) {
    sound.close();
    sheet.close();
  }
  world.focus();
}

function sayError(e: unknown) {
  return e instanceof Error && e.name !== 'ZodError' && e.name !== 'SyntaxError'
    ? e.message
    : '回信里的格式或内容还没法落实，请再试一次。';
}

function form(label: string, submit: string, fn: (text: string) => Promise<void>) {
  const f = el('form'), l = el('label', label), input = el('textarea'), b = el('button', submit);
  b.className = 'primary';
  input.required = true;
  input.maxLength = 800;
  input.rows = 2;
  l.append(input);
  f.append(l, b);
  body.append(f);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    sound.click();
    const current = page;
    b.disabled = true;
    const old = b.textContent;
    b.textContent = '等回信……';
    try { await fn(text); } catch (err) { if (page === current && sheet.open) paragraph(sayError(err)); }
    finally { b.disabled = false; b.textContent = old; }
  });
}

sheet.addEventListener('close', () => { page++; world.focus(); });

function syncSoundButton() {
  const btn = byId('sound-toggle');
  const muted = sound.isMuted();
  btn.innerHTML = muted ? speakerOffSvg : speakerOnSvg;
  btn.setAttribute('aria-pressed', String(!muted));
  btn.title = muted ? '声音已关闭（点击开启）' : '声音已开启（点击静音）';
}

byId('sound-toggle').addEventListener('click', () => {
  sound.toggle();
  syncSoundButton();
});
syncSoundButton();

function starSummaryText(stars: State['star_bag']): string {
  const parts: string[] = [];
  for (const i of items) {
    const g = stars.gold[i], s = stars.silver[i];
    if (g > 0 || s > 0) {
      const detail = [g > 0 ? `金星×${g}` : '', s > 0 ? `银星×${s}` : ''].filter(Boolean).join(' ');
      parts.push(`${itemNames[i]}（${detail}）`);
    }
  }
  return parts.join('、');
}

const seedIconPos: Record<Crop, [number, number]> = {
  turnip: [3, 1],
  bean: [3, 2],
  lotus: [3, 3],
  taro: [3, 4],
};
const fertIconPos: Record<Fertilizer, [number, number]> = {
  ash: [2, 0],
  silt: [4, 0],
};

function renderSeedTray() {
  const tray = byId('seed-tray');
  const show = state.zone === 'farm' && state.tool === 'seed';
  tray.hidden = !show;
  byId('hint-bar').dataset.raised = String(show);
  if (!show) return;

  tray.replaceChildren();
  const curSeason = season(state);

  for (const crop of cropList) {
    const inSeason = crops[crop].seasons.includes(curSeason);
    const active = state.seed_mode === 'seed' && state.crop === crop;
    const btn = el('button');
    btn.type = 'button';
    btn.className = 'seed-chip';
    btn.setAttribute('aria-pressed', String(active));
    btn.dataset.offseason = String(!inSeason);
    const [col, row] = seedIconPos[crop];
    const iconStyle = `background-image:url(${farmAtlasUrl});background-position:-${col * 24 + 1}px -${row * 24 + 1}px`;
    const meta = !inSeason ? '休季' : crops[crop].regrow > 0 ? '复收' : '当季';
    btn.innerHTML = `<span class="seed-icon" style="${iconStyle}" aria-hidden="true"></span><span>${itemNames[crop]} ×${state.seeds[crop]}</span><span class="seed-meta">${meta}</span>`;
    btn.addEventListener('click', () => {
      state.tool = 'seed';
      state.seed_mode = 'seed';
      state.crop = crop;
      buildMode = undefined;
      sound.click();
      world.focus();
      persist();
    });
    tray.append(btn);
  }

  const div = el('span');
  div.className = 'seed-divider';
  div.setAttribute('aria-hidden', 'true');
  tray.append(div);

  for (const fert of fertilizers) {
    const active = state.seed_mode === 'fertilizer' && state.fertilizer_selected === fert;
    const btn = el('button');
    btn.type = 'button';
    btn.className = 'seed-chip';
    btn.setAttribute('aria-pressed', String(active));
    const [col, row] = fertIconPos[fert];
    const iconStyle = `background-image:url(${farmAtlasUrl});background-position:-${col * 24 + 1}px -${row * 24 + 1}px`;
    const effect = fert === 'ash' ? '提星' : '保湿';
    btn.innerHTML = `<span class="seed-icon" style="${iconStyle}" aria-hidden="true"></span><span>${fertilizerNames[fert]} ×${state.fertilizers[fert]}</span><span class="seed-meta">${effect}</span>`;
    btn.addEventListener('click', () => {
      state.tool = 'seed';
      state.seed_mode = 'fertilizer';
      state.fertilizer_selected = fert;
      buildMode = undefined;
      sound.click();
      world.focus();
      persist();
    });
    tray.append(btn);
  }
}

function cycleSeedOrFertilizer() {
  state.tool = 'seed';
  buildMode = undefined;
  const slots: ({ mode: 'seed'; crop: Crop } | { mode: 'fertilizer'; fert: Fertilizer })[] = [
    ...cropList.map((crop) => ({ mode: 'seed' as const, crop })),
    ...fertilizers.map((fert) => ({ mode: 'fertilizer' as const, fert })),
  ];
  const curIdx = slots.findIndex((item) =>
    item.mode === 'seed'
      ? state.seed_mode === 'seed' && state.crop === item.crop
      : state.seed_mode === 'fertilizer' && state.fertilizer_selected === item.fert,
  );
  const next = slots[(curIdx + 1) % slots.length];
  if (next.mode === 'seed') {
    state.seed_mode = 'seed';
    state.crop = next.crop;
  } else {
    state.seed_mode = 'fertilizer';
    state.fertilizer_selected = next.fert;
  }
  sound.click();
  world.focus();
  persist();
}

function updateHud() {
  byId('zone-name').textContent = zoneNames[state.zone];
  byId('location').textContent = `${date(state)} · ${clockLabel(state.minutes)} · ${raining(state.day) ? '细雨' : '晴'}`;
  byId('coins').textContent = state.coins + ' 文';
  byId('energy').textContent = `${state.energy}/40`;
  byId<HTMLMeterElement>('energy-meter').value = state.energy;

  const fill = byId('energy-fill');
  const ratio = Math.max(0, Math.min(1, state.energy / 40));
  fill.style.transform = `scaleX(${ratio})`;
  fill.dataset.level = state.energy <= 10 ? 'low' : state.energy <= 22 ? 'mid' : 'high';

  byId('build').hidden = state.zone !== 'farm';
  const maxWater = capacity(state);
  const tierShort = ['', '铜', '精'] as const;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    const tool = button.dataset.tool as Tool;
    button.setAttribute('aria-pressed', String(tool === state.tool));
    const nameEl = button.querySelector('.slot-name');
    const tierEl = button.querySelector('.slot-tier');
    if (nameEl) {
      if (tool === 'seed') {
        nameEl.textContent = state.seed_mode === 'fertilizer'
          ? `${fertilizerNames[state.fertilizer_selected].slice(0, 3)}×${state.fertilizers[state.fertilizer_selected]}`
          : `${itemNames[state.crop]}×${state.seeds[state.crop]}`;
      } else if (tool === 'can') {
        nameEl.textContent = `水壶 ${state.water}/${maxWater}`;
      } else {
        nameEl.textContent = toolNames[tool];
      }
    }
    if (tierEl) {
      if (tool === 'hoe') tierEl.textContent = tierShort[state.hoe_level];
      else if (tool === 'can') tierEl.textContent = tierShort[state.can_level];
      else tierEl.textContent = '';
    }
    if (tool === 'can') {
      const meterFill = button.querySelector<HTMLElement>('.slot-meter-fill');
      if (meterFill) meterFill.style.width = `${Math.round((state.water / Math.max(1, maxWater)) * 100)}%`;
    }
  }
  renderSeedTray();
}

function useTool(tool: Tool) {
  stopJob('');
  state.tool = tool;
  buildMode = undefined;
  sound.click();
  world.focus();
  persist();
}

(Object.keys(toolNames) as Tool[]).forEach((tool, idx) => {
  const b = el('button');
  b.type = 'button';
  b.className = 'tool-slot';
  b.dataset.tool = tool;
  const meterHtml = tool === 'can' ? '<span class="slot-meter" aria-hidden="true"><span class="slot-meter-fill"></span></span>' : '';
  const tierHtml = tool === 'hoe' || tool === 'can' ? '<span class="slot-tier" aria-hidden="true"></span>' : '';
  b.innerHTML = `<span class="slot-key">${idx + 1}</span>${tierHtml}${toolIcons[tool]}<span class="slot-name">${toolNames[tool]}</span>${meterHtml}`;
  byId('tools').append(b);
  b.addEventListener('click', () => useTool(tool));
});

window.addEventListener('keydown', (e) => {
  if (sheet.open || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
  const tag = (document.activeElement as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === 'Escape') {
    buildMode = undefined;
    stopJob('日程已暂停。');
    sound.click();
    return;
  }
  if (key === 'q' && state.zone === 'farm') { e.preventDefault(); cycleSeedOrFertilizer(); return; }
  if (key === 'j') { e.preventDefault(); book(); return; }
  if (key === 'b') { e.preventDefault(); bag(); return; }
  const tool = (Object.keys(toolNames) as Tool[])[Number(key) - 1];
  if (tool) useTool(tool);
});

window.addEventListener('pagehide', () => {
  try { save(localStorage, state); } catch { /* Manual export remains available. */ }
});

function travel(zone: State['zone'], at: [number, number]) {
  state.zone = zone;
  state.location = at;
  buildMode = undefined;
  scene.syncZone();
  persist();
}

function storeResult(text: string) { note(text); persist(); }

function playWorkAudio(outcome: WorkOutcome) {
  if (!outcome.ok) { sound.click(); return; }
  if (outcome.action === 'water') sound.water();
  else if (outcome.action === 'sprinkler') sound.sprinkler();
  else if (outcome.action === 'seed' || outcome.action === 'fertilize') sound.seed();
  else if (outcome.action === 'harvest') sound.harvest(outcome.quality ?? 'normal');
  else sound.work();
}

function doNight() {
  const bill = night(state);
  if (bill.coins > 0) sound.coin();
  travel('farm', [235, 220]);
  close();
  if (state.sprinklers.length && !raining(state.day)) {
    window.setTimeout(() => scene.playSprinklerMist(), 240);
  }
  const bonuses: string[] = [];
  if (bill.star_bonus > 0) bonuses.push(`星级溢价 +${bill.star_bonus} 文`);
  if (bill.plugin_bonus > 0) bonuses.push(`契约加价 +${bill.plugin_bonus} 文`);
  const bonusNote = bonuses.length ? `（含${bonuses.join('、')}）` : '';
  const dawnNote = bill.dawn_plugin_notes?.length ? ' ' + bill.dawn_plugin_notes.join(' ') : '';
  if (bill.dawn_plugin_notes?.length) sound.clue();
  note(`早安。昨晚出货 ${bill.coins} 文${bonusNote}。${dawnNote}`);
}

function areaInteract(sites: number[], tool: 'hoe' | 'can') {
  if (sheet.open) return;
  const outcome = areaWork(state, sites, tool);
  playWorkAudio(outcome);
  scene.triggerFarmFx(outcome);
  storeResult(outcome.message);
}

function interact(id: string) {
  if (sheet.open) return;
  if (job && job.target === id) { jobArrival(id); return; }
  const transition = transitions[state.zone + ':' + id];
  if (transition) {
    sound.click();
    travel(...transition);
    if (id === 'storage_door' && !knows(state, 'player', 'note')) {
      open('祖宅杂物间');
      paragraph(story.intro);
      action('从旧竹筐开始', close, true);
    }
    return;
  }
  if (id.startsWith('story_')) {
    const result = inspect(state, 'player', id.slice(6), state.zone, scene.playerPosition());
    if (result.status === 'found') {
      sound.clue();
      const clue = story.clues[result.clue];
      persist();
      open(clue.title);
      paragraph(clue.text);
      paragraph(clue.source, 'muted');
      action('翻开家事手记', family, true);
    } else {
      sound.work();
      storeResult(result.message);
    }
    return;
  }
  if (id.startsWith('tile:')) {
    const outcome = siteWorkDetailed(state, Number(id.slice(5)), state.tool, buildMode);
    playWorkAudio(outcome);
    scene.triggerFarmFx(outcome);
    storeResult(outcome.message);
    return;
  }
  if (id.startsWith('sprinkler:')) {
    const site = Number(id.slice(10));
    if (buildMode === 'reclaim') {
      const outcome = siteWorkDetailed(state, site, state.tool, 'reclaim');
      playWorkAudio(outcome);
      scene.triggerFarmFx(outcome);
      storeResult(outcome.message);
    } else {
      const sp = state.sprinklers.find((x) => x.site === site);
      if (sp) {
        sound.sprinkler();
        note(`${sprinklerNames[sp.kind]} · ${sprinklerCost[sp.kind].label}（在营造中选「拆收」可收回木料）。`);
      }
    }
    return;
  }
  if (id.startsWith('chest:')) {
    if (buildMode === 'reclaim') {
      const outcome = siteWorkDetailed(state, Number(id.slice(6)), state.tool, 'reclaim');
      playWorkAudio(outcome);
      scene.triggerFarmFx(outcome);
      storeResult(outcome.message);
    } else {
      shippingBox();
    }
    return;
  }
  if (actors.includes(id as Actor)) { resident(id as Actor); return; }
  switch (id) {
    case 'mother_phone': witness('mother'); break;
    case 'well':
      state.water = capacity(state);
      sound.water();
      storeResult('井水装满一壶。');
      break;
    case 'wood':
    case 'greens_a':
    case 'greens_b':
      sound.work();
      storeResult(gather(state, id));
      break;
    case 'bed':
      open('歇息');
      paragraph('睡到次日清晨，今晚的货物随晚船结算。');
      action('收工，睡到明早', doNight, true);
      break;
    case 'pantry':
      open('灶边竹篮');
      paragraph('家里留了　' + inventory(state.pantry));
      action('把食材装进背篓', () => {
        for (const i of items) { state.bag[i] += state.pantry[i]; state.pantry[i] = 0; }
        close();
        storeResult('食材装进了背篓。');
      }, true);
      break;
    case 'stove':
      open('青砖灶台');
      paragraph('马兰鲫鱼汤　河鲫 ×1　马兰头 ×1');
      action('起火煮汤', () => { sound.work(); close(); storeResult(cook(state)); }, true);
      break;
    case 'dock':
      open('柳下渡口');
      paragraph(`船板已补 ${state.boat} / 8。逢双日清晨开渡。`);
      if (earlyMarket(state)) {
        action('搭早渡到芦湾钓台', () => { close(); later(state, 1); travel('marsh', [680, 347]); }, true);
      }
      break;
    case 'board': {
      const o = marketOrder(state);
      open('街坊托单');
      paragraph(`${people[o.person]}想收 ${itemNames[o.item]} × ${o.quantity}，酬谢 ${o.pay} 文。`);
      action('从背篓交货', () => {
        const before = state.coins;
        const msg = deliver(state);
        if (state.coins > before) sound.coin();
        close();
        storeResult(msg);
      }, true);
      break;
    }
    case 'bank':
    case 'angler':
      if (state.tool !== 'rod') { note('换上竹竿（5）再抛竿。'); break; }
      if (state.energy < 3) { note('体力不足。'); break; }
      state.energy -= 3;
      later(state, 12);
      sound.water();
      fishing = { bite: performance.now() + 1600 + Math.random() * 1400, end: 0, alerted: false };
      fishing.end = fishing.bite + 2100;
      note('浮子已落水，等它沉下去。');
      persist();
      break;
    case 'reel':
      if (!fishing) break;
      byId('hint-bar').dataset.alert = 'false';
      if (performance.now() >= fishing.bite && performance.now() < fishing.end) {
        state.bag.fish++;
        const hooks = dispatchPluginEvent(state, 'on_fish', { item: 'fish', count: 1 });
        sound.coin();
        const extra = hooks.messages.length ? ' ' + hooks.messages.join(' ') : '';
        storeResult('竹篓里多了一尾河鲫。' + extra);
      } else {
        sound.work();
        note('收回了空钩。');
      }
      fishing = undefined;
      break;
  }
}

function places() {
  open('附近去处');
  for (const spot of scene.menuSpots().filter((s) => !s.id.startsWith('tile:'))) {
    action(spot.label, () => { close(); scene.goTo(spot.id); });
  }
}

function bag() {
  open('竹编行囊');
  const stars = starSummaryText(state.star_bag);
  paragraph('背篓　' + inventory(state.bag) + (stars ? `\n其中星级品相　${stars}` : ''), 'note-card');
  paragraph(
    `农耕熟练 Lv.${farmingLevel(state)}（已收 ${state.farming_xp} 畦） · ${toolTierNames[state.hoe_level]}短锄 · ${toolTierNames[state.can_level]}水壶`,
    'muted',
  );
  heading('种子与肥料');
  for (const crop of cropList) {
    const regrowTag = crops[crop].regrow > 0 ? ' · 可复收' : '';
    const active = state.seed_mode === 'seed' && crop === state.crop;
    action(`${itemNames[crop]}种子 × ${state.seeds[crop]}${regrowTag}${active ? ' · 当前选中' : ''}`, () => {
      state.crop = crop;
      state.seed_mode = 'seed';
      state.tool = 'seed';
      persist();
      bag();
    }, active);
  }
  for (const fert of fertilizers) {
    const active = state.seed_mode === 'fertilizer' && fert === state.fertilizer_selected;
    const desc = fert === 'ash' ? '提星级' : '保湿促熟';
    action(`${fertilizerNames[fert]} × ${state.fertilizers[fert]}（${desc}）${active ? ' · 当前选中' : ''}`, () => {
      state.fertilizer_selected = fert;
      state.seed_mode = 'fertilizer';
      state.tool = 'seed';
      persist();
      bag();
    }, active);
  }
  const snacks = items.filter((i) => i !== 'fish' && i !== 'wood' && state.bag[i] > 0);
  if (snacks.length) {
    heading('点心回力');
    for (const i of snacks) {
      action('吃一份' + itemNames[i] + '（恢复 5 体力）', () => {
        if (state.energy === 40) { paragraph('精神正好。'); return; }
        state.bag[i]--;
        const rem = state.bag[i];
        if (state.star_bag.gold[i] > rem) state.star_bag.gold[i] = rem;
        if (state.star_bag.silver[i] > rem - state.star_bag.gold[i]) state.star_bag.silver[i] = Math.max(0, rem - state.star_bag.gold[i]);
        state.energy = Math.min(40, state.energy + 5);
        sound.work();
        persist();
        bag();
      });
    }
  }
  heading('手记');
  action('翻看生活手记', history);
}

function history() {
  open('生活手记');
  action('镇上契约（插件簿）', pacts);
  action('家事手记', family);
  action('今日日程', daily);
  heading('近日记事');
  for (const line of [...state.log].reverse().slice(0, 25)) paragraph(line);
}

function construction() {
  open('院里营造');
  paragraph('挑好设施后点院内正方形地格落位，按 Esc 结束。', 'muted');
  const itemsList: readonly [BuildMode, string][] = [
    ['field', '开新方畦　20 分钟'],
    ['chest', '田头出货箱　木料 2 份'],
    ['sprinkler_basic', `竹筒洒水器（十字 4 格）　木料 ${sprinklerCost.basic.wood}、${sprinklerCost.basic.coins} 文`],
    ['sprinkler_wide', `木轮洒水器（九宫 8 格）　木料 ${sprinklerCost.wide.wood}、${sprinklerCost.wide.coins} 文`],
    ['reclaim', '平整空畦 / 拆收出货箱与洒水器'],
  ];
  for (const [id, label] of itemsList) {
    action(label, () => {
      close();
      buildMode = id;
      note('点院里的正方形地格选址，Esc 结束。');
    });
  }
  heading('自制农肥');
  action('木料 1 → 烧制草木灰肥 ×2（提升银/金星概率）', () => {
    const msg = craftFertilizer(state, 'ash');
    sound.seed();
    persist();
    construction();
    paragraph(msg);
  });
  action('马兰头 1 → 沤制保水塘泥 ×2（次日留湿、长周期提速）', () => {
    const msg = craftFertilizer(state, 'silt');
    sound.seed();
    persist();
    construction();
    paragraph(msg);
  });
}

function shippingBox() {
  open('出货箱');
  const boxStars = starSummaryText(state.star_box);
  const bagStars = starSummaryText(state.star_bag);
  paragraph('箱中　' + inventory(state.box) + (boxStars ? `\n箱中星级　${boxStars}` : ''), 'note-card');
  paragraph('背篓　' + inventory(state.bag) + (bagStars ? `（含 ${bagStars}）` : ''));
  action('将背篓货物装箱', () => {
    const message = deposit(state);
    sound.work();
    persist();
    shippingBox();
    paragraph(message);
  }, true);
  action('翻开托运簿', book);
}

function bill() {
  const b = dispatch(state);
  open('今晚的出货单');
  const bonusLine =
    (b.star_bonus > 0 ? `\n星级品相溢价　+${b.star_bonus} 文` : '') +
    (b.plugin_bonus > 0 ? `\n镇上契约加价　+${b.plugin_bonus} 文` : '');
  paragraph(`卖出　${inventory(b.sold)}\n留在灶边　${inventory(b.kept)}\n送工坊　${inventory(b.sent)}${bonusLine}\n预计入账　${b.coins} 文`, 'note-card');
  action('回托运簿', book);
}

function applyRule(r: Rule) {
  if (r.action === 'remove') delete state.rules[r.selector];
  else state.rules[r.selector] = r;
  jot(state, '托运簿改记：' + ruleLabel(r));
  persist();
}

function confirmRule(input: unknown) {
  const r = validateRule(state, input);
  open('核对约定');
  paragraph(ruleLabel(r), 'note-card');
  action('记入托运簿', () => {
    applyRule(r);
    open('托运约定已登记');
    paragraph(ruleLabel(r));
    action('回托运簿', book, true);
  }, true);
}

function select<T extends string>(options: Record<T, string>, initial?: T) {
  const s = el('select');
  for (const key of Object.keys(options) as T[]) {
    const o = el('option', options[key]);
    o.value = key;
    s.append(o);
  }
  if (initial) s.value = initial;
  return s;
}

function field(label: string, input: HTMLElement) {
  const l = el('label', label);
  l.append(input);
  body.append(l);
}

function manualRule() {
  open('填写托运单');
  const i = select({ vegetable: '每种蔬菜', ...itemNames });
  const mode = select({ keep: '留在家里', sell: '全部卖出', workshop: '送往工坊', remove: '撤回条款' });
  const count = el('input');
  count.type = 'number';
  count.min = '1';
  count.max = '999';
  count.value = '2';
  field('对象', i);
  field('办法', mode);
  field('每次数量', count);
  action('核对这项约定', () => {
    try { confirmRule({ selector: i.value, action: mode.value, count: Number(count.value) }); }
    catch (e) { paragraph(sayError(e)); }
  }, true);
}

function book() {
  open('渡口托运簿');
  paragraph('晚船按登记的规则装货。具体物品的约定优先于整类。', 'muted');
  for (const rule of Object.values(state.rules)) {
    action(ruleLabel(rule) + '　×', () => confirmRule({ selector: rule.selector, action: 'remove' }));
  }
  form('给账房留一句话', '请账房先生拟约', async (goal) => {
    const current = page;
    const out = await models.ask(
      'clerk',
      '你是账房先生。拟订一条晚船规则。selector 取物品 ID 或 vegetable；action 为 keep/sell/workshop/remove，count 为正整数。信息缺失返回 question。',
      { goal, items: itemNames, rules: state.rules, workshop: state.boat_agreed, boat: state.boat },
      { selector: str, action: str, count: num, question: str },
    );
    if (current !== page) return;
    if (typeof out.question === 'string') paragraph(out.question);
    else confirmRule(out);
  });
  action('按项目填托运单', manualRule);
  action('查看今晚试算', bill);
}

function family() {
  open(story.title);
  if (!knows(state, 'player', 'note')) {
    paragraph('爸妈托你年前把杂物间腾出来。从祖宅正屋后墙的小门进去。', 'note-card');
  } else {
    paragraph(
      knows(state, 'mother', 'crossing')
        ? '这一章已收录。外公那天到了渡口，却没有走进家门。'
        : '那天外公有没有过河？可以给妈妈打电话、问周叔，或去柳下渡口东侧翻旧船簿。',
      'note-card',
    );
    for (const [id, entry] of Object.entries(state.chapter.knowledge.player ?? {})) {
      const clue = story.clues[id];
      if (!clue) continue;
      heading(clue.title);
      paragraph(clue.source + ' · ' + (entry.from === 'fisher' ? '周叔代查' : '实物查阅'), 'muted');
      paragraph(clue.text);
    }
    for (const t of testimony(state)) {
      heading(story.people[t.actor] + '的回忆');
      paragraph(t.line);
    }
  }
  const errand = currentErrand(state);
  if (errand) paragraph(errandStatus(errand), 'note-card');
}

function evidenceButtons(id: 'mother' | 'fisher') {
  for (const [key, clue] of Object.entries(story.clues)) if (knows(state, 'player', key)) {
    action(clue.show_label.replace('{person}', people[id]), () => {
      showTo(state, id, key);
      sound.clue();
      persist();
      witness(id);
    }, key === 'crossing');
  }
}

function witness(id: 'mother' | 'fisher') {
  open(id === 'mother' ? '给妈妈打电话' : '周叔 · 说起那年');
  speakerHeader(id, id === 'mother' ? '家中长辈' : `往来情分 ${state.friendship.fisher ?? 0}`);
  for (const memory of memories(state, id)) paragraph(memory, 'note-card');
  evidenceButtons(id);
  if (id === 'fisher' && errandOffer(state, id)) {
    action('请周叔有空时帮查船簿', () => previewErrand(id, defaultPlan()));
  }
  conversation(id);
  action('翻开家事手记', family);
}

function previewErrand(id: Actor, value: unknown, quote?: string, agreedDay?: number, turn?: State['talk'][string][number]) {
  const plan = validatePlan(value);
  open('托付 · 核对安排');
  if (quote) paragraph('「' + quote + '」', 'note-card');
  paragraph('去渡口 → 查阅旧船簿 → 捎回记录。' + (plan.on_unavailable === 'wait' ? '船簿被借走时等归还再查。' : '船簿被借走时先停下来。'));
  action('确认这份托付', () => {
    try {
      assign(state, id, plan, quote, agreedDay);
      if (turn) turn.registered_errand = true;
      sound.clue();
      persist();
      family();
    } catch (e) { paragraph(sayError(e)); }
  }, true);
}

function resident(id: Actor) {
  open(people[id]);
  speakerHeader(id, `往来情分 ${state.friendship[id] ?? 0}`);
  if (id === 'shop') {
    paragraph(`红布菜铺 · 收到镇上鲜菜 ${state.sold_veg} 份。`, 'muted');
    if (state.minutes < 1080) {
      for (const crop of cropList) if (crops[crop].seasons.includes(season(state))) {
        const tag = crops[crop].regrow > 0 ? '（可复收）' : '';
        const cost = effectiveSeedPrice(state, crop);
        const disc = cost < 2 ? ' · 契约优惠' : '';
        action(`买${itemNames[crop]}种${tag} · ${cost} 文${disc}`, () => {
          const before = state.coins;
          const msg = buySeed(state, crop);
          if (state.coins < before) sound.coin();
          persist();
          resident(id);
          paragraph(msg);
        });
      }
      for (const fert of fertilizers) {
        const desc = fert === 'ash' ? '提星级' : '保湿促熟';
        const base = fertilizerPrice[fert];
        const cost = effectiveFertilizerPrice(state, fert, base);
        const disc = cost < base ? ' · 契约优惠' : '';
        action(`买${fertilizerNames[fert]} ×2（${desc}）· ${cost} 文${disc}`, () => {
          const before = state.coins;
          const msg = buyFertilizer(state, fert);
          if (state.coins < before) sound.coin();
          persist();
          resident(id);
          paragraph(msg);
        });
      }
    }
    if (earlyMarket(state)) {
      action('早渡鱼市 · 卖河鲫', () => {
        if (!state.bag.fish) { paragraph('背篓里没有鲜鱼。'); return; }
        const sale = state.bag.fish * 8;
        state.coins += sale;
        state.bag.fish = 0;
        sound.coin();
        persist();
        resident(id);
        paragraph('现付 ' + sale + ' 文。');
      }, true);
    }
  }
  if (id === 'carpenter') {
    paragraph(`河岸修船 · 船板 ${state.boat} / 8 · 洒水器可在小院「营造」架设`, 'muted');
    if (!state.boat_agreed && state.boat < 8) {
      action('商量把拾来的木料送工坊', () => {
        state.boat_agreed = true;
        jot(state, '陆木匠同意收修船的木料。');
        persist();
        open('工坊收料已说定');
        paragraph('船修好便停。每次送几份，可以在托运簿登记。');
      });
    }
    if (state.hoe_level < 2) {
      const spec = toolUpgradeCost.hoe[state.hoe_level];
      const cost = effectiveUpgradeCoins(state, 'hoe', spec.coins);
      const disc = cost < spec.coins ? ' · 契约减免' : '';
      action(`升级短锄：${spec.title} · ${cost} 文、木料 ${spec.wood}${disc}（${spec.effect}）`, () => {
        const before = state.hoe_level;
        const msg = upgradeTool(state, 'hoe');
        if (state.hoe_level > before) sound.coin();
        persist();
        resident(id);
        paragraph(msg);
      });
    }
    if (state.can_level < 2) {
      const spec = toolUpgradeCost.can[state.can_level];
      const cost = effectiveUpgradeCoins(state, 'can', spec.coins);
      const disc = cost < spec.coins ? ' · 契约减免' : '';
      action(`升级水壶：${spec.title} · ${cost} 文、木料 ${spec.wood}${disc}（${spec.effect}）`, () => {
        const before = state.can_level;
        const msg = upgradeTool(state, 'can');
        if (state.can_level > before) sound.coin();
        persist();
        resident(id);
        paragraph(msg);
      });
    }
  }
  if (id === 'fisher') {
    evidenceButtons(id);
    if (errandOffer(state, id)) action('请周叔有空时帮查船簿', () => previewErrand(id, defaultPlan()));
  }

  // Mount live custom plugin actions authored with this NPC!
  const npcPluginActions = listNpcPluginActions(state, id);
  if (npcPluginActions.length) {
    heading('已立下的特别约定');
    for (const { plugin, action: act } of npcPluginActions) {
      const check = canRunPluginAction(state, plugin, act);
      const desc = act.description ? ` · ${act.description}` : '';
      const suffix = check.ok ? '' : `（${check.reason ?? '暂不可用'}）`;
      const btn = action(`${act.label}${desc}${suffix}`, () => {
        const res = runPluginAction(state, plugin.id, act.id);
        if (res.ok) sound.clue();
        persist();
        resident(id);
        paragraph(res.message, 'note-card');
      }, check.ok);
      if (!check.ok) btn.disabled = true;
    }
  }

  const visit = meetingFor(state, id) ?? pendingVisit(state, id);
  if (visit) {
    heading(visit.state + ' · ' + visit.title);
    paragraph(visitLabel(visit), 'note-card');
    if (visit.state === '待答') {
      for (const yes of [true, false]) {
        action(yes ? '应下这场约' : '这次婉拒', () => {
          const msg = answerVisit(state, visit, yes);
          persist();
          if (msg) paragraph(msg);
          else if (yes) { open('邀约已确认'); paragraph(visitLabel(visit)); }
          else resident(id);
        }, yes);
      }
    }
    if (visit.state === '候你' && scene.positionOf(id)) {
      action(visit.kind === 'meal' ? '坐下一起吃' : '上前赴约', () => {
        const msg = attend(state, visit);
        sound.clue();
        persist();
        open(visit.title);
        paragraph(msg);
      }, true);
    }
  }
  if (state.gifts[id] !== state.day && items.some((i) => state.bag[i] > 0)) {
    action('从背篓里送份心意', () => {
      open('送给' + people[id]);
      for (const i of items.filter((item) => state.bag[item] > 0)) {
        action(itemNames[i], () => {
          const msg = gift(state, id, i);
          sound.clue();
          persist();
          resident(id);
          paragraph(msg);
        });
      }
    });
  }
  const t = state.talk[id]?.at(-1);
  if (t && !t.registered_visit && !t.registered_errand) {
    if (t.draft_day === state.day && t.errand_plan && t.errand_target === story.errand.target && t.agreement_quote && errandOffer(state, id)) {
      action('确认这份托付', () => previewErrand(id, t.errand_plan, t.agreement_quote, t.day, t), true);
    } else {
      action('核对见面邀约 / 托付', () => void review(id).catch((e) => paragraph(sayError(e))));
    }
  }
  if (t && !t.registered_plugin) {
    action('把这段约定做成游戏规则（插件）', () => void draftPlugin(id).catch((e) => paragraph(sayError(e))));
  }
  conversation(id);
}

function conversation(id: Actor | 'mother') {
  const recent = (state.talk[id] ?? []).slice(-3);
  if (recent.length) {
    const log = el('div');
    log.className = 'chat-log';
    for (const t of recent) {
      const card = el('div');
      card.className = 'chat-turn';
      const mine = el('div', '你：' + t.player);
      mine.className = 'chat-player';
      const theirs = el('div', people[id] + '：' + t.reply);
      theirs.className = 'chat-reply';
      card.append(mine, theirs);
      log.append(card);
    }
    body.append(log);
  }

  form('和' + people[id] + '聊一句', '说给对方听', async (words) => {
    const current = page, r = residentPrompt(state, id);
    const out = await models.ask(id === 'mother' ? 'default' : id, r.prompt, { ...r.context, player: words }, lineContract);
    if (page !== current || !sheet.open) return;
    if (typeof out.line !== 'string' || !out.line.trim()) throw Error('对方没有返回有效答话。');
    const turns = state.talk[id] ??= [];
    turns.push({ player: words, reply: out.line.trim().slice(0, 300), day: state.day, minute: state.minutes });
    state.talk[id] = turns.slice(-12);
    if (id === 'carpenter' && out.accept_wood === true && state.boat < 8) {
      state.boat_agreed = true;
      jot(state, '陆木匠同意收修船的木料。');
    }
    later(state, 8);
    persist();
    if (id === 'mother') witness(id);
    else resident(id);
    if (id !== 'mother' && out.plugin_candidate === true) {
      try { await draftPlugin(id); } catch (e) { if (sheet.open) paragraph(sayError(e)); }
      return;
    }
    if (id !== 'mother' && out.event_candidate === true) {
      try { await review(id); } catch (e) { if (sheet.open) paragraph(sayError(e)); }
    }
  });
}

function normalizeInviteDraft(raw: unknown, host: Actor) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const inv = { ...(raw as Record<string, unknown>) };
  if (inv.kind !== 'meal' && inv.kind !== 'visit') {
    const titleStr = typeof inv.title === 'string' ? inv.title : '';
    inv.kind = /吃|饭|面|茶|点心|喝|汤/.test(titleStr) ? 'meal' : 'visit';
  }
  if (!['dock', 'square', 'shed'].includes(String(inv.venue))) {
    inv.venue = host === 'carpenter' ? 'shed' : host === 'fisher' ? 'dock' : 'square';
  }
  if (Array.isArray(inv.companions)) {
    inv.companions = host === 'fisher' && inv.companions.includes('daughter') ? ['daughter'] : [];
  } else {
    inv.companions = [];
  }
  return inv;
}

async function review(id: Actor) {
  const turn = state.talk[id]?.at(-1);
  if (!turn || turn.registered_visit || turn.registered_errand) return;
  const current = page, day = state.day, offer = errandOffer(state, id);
  const out = await models.ask(
    'clerk',
    '仅核对居民最新一轮已经明确答应的见面邀约或主线代查。邀约返回 status="schedule" 与 invite：kind 只能填 "meal" 或 "visit"；venue 只能填 "dock"|"square"|"shed"；companions 仅当周叔(fisher)带阿菱同行时填 ["daughter"]，其余一律填 []；时间用 after_days 和 24 小时 hour/minute。若明确答应代查且在 errands 内，返回 status="errand"、target、逐字复制居民答应的 agreement_quote 和 plan。条件不清返回 clarify 和 question；泛泛客套返回 no_event。',
    { day, time: state.minutes, conversation: state.talk[id].slice(-6), venues, errands: offer ? { [offer.target]: offer } : {} },
    {
      status: str, question: str, target: str, agreement_quote: str,
      invite: shape({ title: str, kind: str, venue: str, after_days: num, hour: num, minute: num, companions: { type: 'array', items: str } }),
      plan: shape({ steps: { type: 'array', items: shape({ skill: str, target: str }) }, on_unavailable: str, start_minute: num }),
    },
  );
  if (current !== page || day !== state.day || state.talk[id].at(-1) !== turn || !sheet.open) return;
  if (out.status === 'schedule') {
    propose(state, id, normalizeInviteDraft(out.invite, id));
    turn.registered_visit = true;
  } else if (out.status === 'errand') {
    if (!offer || out.target !== offer.target || typeof out.agreement_quote !== 'string' || !out.agreement_quote.trim() || !turn.reply.includes(out.agreement_quote)) {
      throw Error('没能对上居民答应这件事的原话或目标。');
    }
    turn.errand_plan = validatePlan(out.plan);
    turn.errand_target = offer.target;
    turn.agreement_quote = out.agreement_quote;
    turn.draft_day = day;
  } else {
    paragraph(typeof out.question === 'string' ? out.question : '这轮还没有说定新的见面邀约或托付。');
    return;
  }
  persist();
  resident(id);
}

async function draftPlugin(id: Actor, options?: { feedback?: string; previousDraft?: State['plugins'][number] }) {
  const turn = state.talk[id]?.at(-1);
  if (!turn) return;
  const current = page;
  const noticeEl = paragraph('正在由插件 Harness 编译并沙盒试运行这项约定……', 'note-card');
  const outcome = await compileDialogueToPlugin(models, state, id, options);
  if (current !== page || !sheet.open) return;
  noticeEl.remove();

  if (outcome.status === 'ready') {
    previewPlugin(id, outcome, turn);
  } else if (outcome.status === 'error') {
    paragraph(`${outcome.message}\n校验详情：${outcome.diagnostics.join('；')}`, 'note-card');
  } else {
    paragraph(outcome.message, 'note-card');
  }
}

function renderPluginCodeDetails(plugin: State['plugins'][number]) {
  const details = el('details');
  details.className = 'plugin-code';
  const summary = el('summary', '查看插件规范 JSON（Whisperbrook Plugin Spec v1）');
  const pre = el('pre', exportPluginJson(plugin));
  details.append(summary, pre);
  return details;
}

function previewPlugin(
  id: Actor,
  outcome: Extract<HarnessOutcome, { status: 'ready' }>,
  turn?: State['talk'][string][number],
) {
  const { plugin, summaryLines, simulatedEvents, attempts } = outcome;
  open('新契约插件待签收');
  const card = el('div');
  card.className = 'plugin-card';

  const head = el('div');
  head.className = 'plugin-head';
  const titleEl = el('strong', plugin.title);
  titleEl.className = 'plugin-title';
  const expiryText = plugin.expires_day ? `有效至第 ${plugin.expires_day} 日` : '长期有效';
  const metaEl = el(
    'span',
    `${people[id]} · ${expiryText} · 沙盒试跑通过（第 ${attempts} 轮）`,
  );
  metaEl.className = 'plugin-meta';
  head.append(titleEl, metaEl);

  const summaryP = el('p', plugin.summary);
  card.append(head, summaryP);

  if (plugin.agreement_quote) {
    const quoteP = el('p', `对话原话：「${plugin.agreement_quote}」`);
    quoteP.className = 'muted';
    card.append(quoteP);
  }

  const ul = el('ul');
  ul.className = 'plugin-rules';
  for (const line of summaryLines) ul.append(el('li', line));
  card.append(ul);

  if (simulatedEvents.length) {
    const simP = el('p', `沙盒自检：${simulatedEvents.join(' · ')}`);
    simP.className = 'plugin-meta';
    card.append(simP);
  }

  card.append(renderPluginCodeDetails(plugin));
  body.append(card);

  action('签字装入游戏（立刻生效）', () => {
    const res = installPlugin(state, plugin);
    if (!res.ok) {
      paragraph(res.message);
      return;
    }
    if (turn) turn.registered_plugin = true;
    sound.clue();
    persist();
    open('新机制已装入');
    paragraph(res.message, 'note-card');
    for (const line of summaryLines) paragraph('· ' + line);
    action('去镇上契约簿查看', pacts, true);
    action('继续与' + people[id] + '聊', () => resident(id));
  }, true);

  form('需要微调条件或数值？告诉 AI 重新编译', '让 AI 重新调整', async (feedback) => {
    await draftPlugin(id, { feedback, previousDraft: plugin });
  });

  action('暂不装入，返回对话', () => resident(id));
}

function downloadPluginFile(plugin: State['plugins'][number]) {
  const url = URL.createObjectURL(new Blob([exportPluginJson(plugin)], { type: 'application/json' }));
  const link = el('a');
  link.href = url;
  link.download = `whisperbrook-plugin-${plugin.id}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pacts() {
  open('镇上契约');
  const activeCount = activePlugins(state).length;
  paragraph(
    `所有由居民对话编译或手动导入的游戏插件都会记录在此，目前生效 ${activeCount} 项，共 ${state.plugins.length} 项。`,
    'muted',
  );

  const ledgerActions = listLedgerPluginActions(state);
  if (ledgerActions.length) {
    heading('可执行的契约行动');
    for (const { plugin, action: act } of ledgerActions) {
      const check = canRunPluginAction(state, plugin, act);
      const suffix = check.ok ? '' : `（${check.reason ?? '暂不可用'}）`;
      const btn = action(`${plugin.title}：${act.label}${suffix}`, () => {
        const res = runPluginAction(state, plugin.id, act.id);
        if (res.ok) sound.clue();
        persist();
        pacts();
        paragraph(res.message, 'note-card');
      }, check.ok);
      if (!check.ok) btn.disabled = true;
    }
  }

  heading('已装入的契约插件');
  if (!state.plugins.length) {
    paragraph('还没有装入自定义契约插件。去集市或渡口和居民聊出一个新约定，或在下方导入一份符合 Plugin Spec v1 的 JSON 插件。', 'note-card');
  } else {
    const statusLabels = { active: '生效中', paused: '已暂停', completed: '已履约', expired: '已过期' } as const;
    for (const plugin of state.plugins) {
      const card = el('div');
      card.className = 'plugin-card';

      const head = el('div');
      head.className = 'plugin-head';
      const titleEl = el('strong', plugin.title);
      titleEl.className = 'plugin-title';
      const authorName = plugin.author_npc === 'custom' ? '手动导入' : people[plugin.author_npc];
      const metaParts = [
        authorName,
        statusLabels[plugin.status],
        `已触发 ${plugin.trigger_count} 次`,
      ];
      if (plugin.expires_day) metaParts.push(`至第 ${plugin.expires_day} 日`);
      const metaEl = el('span', metaParts.join(' · '));
      metaEl.className = 'plugin-meta';
      head.append(titleEl, metaEl);
      card.append(head, el('p', plugin.summary));

      const varEntries = Object.entries(plugin.vars);
      if (varEntries.length) {
        const varLine = el('p', '当前进度：' + varEntries.map(([k, v]) => `${k} = ${String(v)}`).join(' · '));
        varLine.className = 'plugin-meta';
        card.append(varLine);
      }

      const ul = el('ul');
      ul.className = 'plugin-rules';
      for (const line of describePlugin(plugin)) ul.append(el('li', line));
      card.append(ul);

      const row = el('div');
      row.className = 'plugin-actions-row';
      if (plugin.status === 'active' || plugin.status === 'paused') {
        const toggleBtn = el('button', plugin.enabled ? '暂停生效' : '恢复生效');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => {
          const msg = togglePlugin(state, plugin.id);
          sound.click();
          persist();
          pacts();
          paragraph(msg);
        });
        row.append(toggleBtn);
      }
      const expBtn = el('button', '导出 JSON');
      expBtn.type = 'button';
      expBtn.addEventListener('click', () => downloadPluginFile(plugin));
      const delBtn = el('button', '卸载契约');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        const msg = removePlugin(state, plugin.id);
        sound.click();
        persist();
        pacts();
        paragraph(msg);
      });
      row.append(expBtn, delBtn);
      card.append(row, renderPluginCodeDetails(plugin));
      body.append(card);
    }
  }

  heading('手动导入规范插件（离线测试）');
  const ta = el('textarea');
  ta.className = 'plugin-json-input';
  ta.placeholder = '粘贴符合 Whisperbrook Plugin Spec v1 的 JSON 插件……';
  field('插件 JSON 内容', ta);
  action('校验并装入粘贴的插件', () => {
    const raw = ta.value.trim();
    if (!raw) { paragraph('请先粘贴插件 JSON 内容。'); return; }
    const res = importPluginJson(raw, state);
    if (res.ok) {
      sound.clue();
      persist();
      pacts();
      paragraph(res.message, 'note-card');
    } else {
      paragraph(res.message, 'note-card');
    }
  }, true);

  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  field('或从本地选择插件 .json 文件', fileInput);
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 200_000) { paragraph('插件文件过大。'); return; }
    const res = importPluginJson(await file.text(), state);
    if (res.ok) {
      sound.clue();
      persist();
      pacts();
      paragraph(res.message, 'note-card');
    } else {
      paragraph(res.message, 'note-card');
    }
  });
}

function displayPlan(jobs: Job[]) {
  open('核对我的日程');
  for (const j of jobs) paragraph(clockLabel(j.minute) + ' ' + playerJobs[j.skill as keyof typeof playerJobs].label);
  action('记入日程簿', () => { todaysPlan(state).player = jobs; persist(); daily(); }, true);
}

function daily() {
  open('今日日程');
  const plan = todaysPlan(state);
  heading('镇上居民');
  for (const id of actors) {
    const role = npcJobs[id] as Record<string, string>;
    paragraph(people[id] + '　' + (plan.residents[id] ?? defaultJobs[id]).map((x) => clockLabel(x.minute) + ' ' + role[x.skill]).join('　'));
  }
  heading('我的日程');
  if (plan.player.some((j) => !j.state)) action('连续执行到时的事项', () => startJob(undefined, true), true);
  for (const j of plan.player) {
    const spec = playerJobs[j.skill as keyof typeof playerJobs];
    if (!spec) continue;
    paragraph(clockLabel(j.minute) + ' ' + spec.label + ' · ' + (j.state ?? '待办'));
    if (!j.state) action('执行：' + spec.label, () => startJob(j, false));
  }
  form('今天想做什么', '请账房排日程', async (goal) => {
    const current = page;
    const draft = await models.ask(
      'clerk',
      '把玩家的一日目标拆成 jobs，使用允许的技能 ID。结合 farm_state 与 active_plugins 感知方畦状态、洒水器覆盖、自定义契约与水壶容量。minute 为从零点起的分钟数，不早于 now。每项处理一个目标，最多六项。未经明确要求不可排装箱。不清楚则返回 question。',
      { goal, now: state.minutes, skills: playerJobs, farm_state: farmPerception(state), active_plugins: pluginPerception(state), bag: state.bag },
      { jobs: { type: 'array', items: shape({ minute: num, skill: str }) }, question: str },
    );
    if (current !== page) return;
    if (typeof draft.question === 'string') { paragraph(draft.question); return; }
    const jobs = jobsSchema.parse(draft.jobs);
    if (!jobs.length || jobs.some((j, i) => !Object.hasOwn(playerJobs, j.skill) || j.minute < (jobs[i - 1]?.minute ?? state.minutes))) {
      throw Error('这份计划有尚不可执行的步骤。');
    }
    displayPlan(jobs);
  });
}

function stopJob(message: string) {
  if (!job) return;
  job = undefined;
  scene.cancel();
  if (message) note(message);
}

function startJob(entry?: Job, continuous = false) {
  const next = entry ?? todaysPlan(state).player.find((j) => !j.state);
  if (!next || !Object.hasOwn(playerJobs, next.skill)) return;
  if (next.minute > state.minutes) { paragraph('这一步从 ' + clockLabel(next.minute) + ' 开始。'); return; }
  close();
  job = { entry: next, continuous, target: '' };
  queueJob();
}

function jobTarget(skill: string) {
  if (skill === 'fill') return 'well';
  if (skill === 'wood') return state.wood_day !== state.day && state.energy >= 2 ? 'wood' : '';
  if (skill === 'forage') return state.energy >= 2 ? ['greens_a', 'greens_b'].find((id) => !state.foraged.includes(id)) ?? '' : '';
  if (skill === 'ship') return inventory(state.bag) === '空' ? '' : state.legacy_box ? 'chest:-1' : state.chests.length ? 'chest:' + state.chests[0] : '';
  const plot = state.plots.find((p) => p.item && (skill === 'water' ? (!p.wet && state.water > 0 && state.energy > 0 && !raining(state.day)) : isMature(p)));
  return plot ? 'tile:' + plot.site : '';
}

function queueJob() {
  if (!job) return;
  const ordered = ['farm', 'market', 'marsh'], destination = playerJobs[job.entry.skill as keyof typeof playerJobs].zone;
  job.target = state.zone === 'storage'
    ? 'storage_exit'
    : state.zone === 'house'
      ? 'outside'
      : state.zone !== destination
        ? (ordered.indexOf(state.zone) < ordered.indexOf(destination) ? 'east' : 'west')
        : jobTarget(job.entry.skill);
  if (!job.target || !scene.goTo(job.target)) stopJob('眼下没有可执行这项日程的目标。');
}

function jobArrival(id: string) {
  if (!job) return;
  const entry = job.entry, continuous = job.continuous, transition = transitions[state.zone + ':' + id];
  if (transition) { travel(...transition); queueJob(); return; }
  if (jobTarget(entry.skill) !== id) { stopJob('情况变了，这项日程还未完成。'); return; }
  job = undefined;
  let message: string;
  if (entry.skill === 'fill') { state.water = capacity(state); sound.water(); message = '井水装满一壶。'; }
  else if (entry.skill === 'ship') { sound.work(); message = deposit(state); }
  else if (entry.skill === 'water' || entry.skill === 'harvest') {
    const outcome = siteWorkDetailed(state, Number(id.slice(5)), entry.skill === 'water' ? 'can' : 'hand');
    playWorkAudio(outcome);
    scene.triggerFarmFx(outcome);
    message = outcome.message;
  } else { sound.work(); message = gather(state, id); }
  entry.state = '完成';
  storeResult(message);
  if (continuous) {
    const next = todaysPlan(state).player.find((j) => !j.state);
    if (next && next.minute <= state.minutes && Object.hasOwn(playerJobs, next.skill)) {
      job = { entry: next, continuous, target: '' };
      queueJob();
    }
  }
}

async function planResidents() {
  const day = state.day;
  if (day === dayRequested || todaysPlan(state).residents_requested || ambient.busy) return;
  dayRequested = day;
  if (!ambient.profile('clerk') && !await ambient.available()) return;
  try {
    const result = await ambient.ask(
      'clerk',
      '按天气、修船进度、镇上新契约与玩家小院近况为居民编排今日小镇日程。只使用 skills 里的技能 ID。每人最多六项，第一项从 420 开始，minute 递增。返回 plans。',
      { day, weather: raining(day) ? '细雨' : '晴', boat: state.boat, farm_state: farmPerception(state), active_plugins: pluginPerception(state), skills: npcJobs, baseline: defaultJobs },
      { plans: { type: 'array', items: shape({ actor: str, jobs: { type: 'array', items: shape({ skill: str, minute: num }) } }) } },
    );
    if (state.day !== day || !Array.isArray(result.plans)) return;
    const plan = todaysPlan(state);
    for (const p of result.plans) {
      if (!actors.includes(p?.actor)) continue;
      const id: Actor = p.actor, jobs = jobsSchema.safeParse(p.jobs), allowed = npcJobs[id];
      if (jobs.success && jobs.data[0]?.minute === 420 && jobs.data.every((j, i) => Object.hasOwn(allowed, j.skill) && j.minute >= (jobs.data[i - 1]?.minute ?? 420))) {
        plan.residents[id] = jobs.data;
      }
    }
    plan.residents_requested = true;
    persist();
  } catch { /* The authored schedules remain usable. */ }
}

async function banter(now: number) {
  if (talking || ambient.busy || now - lastBanter < 4500) return;
  if (spokenDay !== state.day) { spokenDay = state.day; heard.clear(); }
  const row = pairs.find(([a, b]) => {
    const pa = scene.positionOf(a), pb = scene.positionOf(b);
    return !heard.has(a + '/' + b) && pa && pb && distance(pa, pb) <= 74 && distance(pa, scene.playerPosition()) <= 115 && !meetingFor(state, a) && !meetingFor(state, b) && activeErrand(state)?.host !== a && activeErrand(state)?.host !== b;
  });
  if (!row) return;
  const [a, b, fallbackA, fallbackB] = row, key = a + '/' + b, day = state.day;
  talking = true;
  heard.add(key);
  lastBanter = now;
  let first = fallbackA, second = fallbackB;
  const fp = farmPerception(state);
  const sceneFacts = {
    weather: raining(day) ? '细雨' : '晴',
    boat: state.boat,
    activities: { [a]: activeJob(state, a), [b]: activeJob(state, b) },
    farm_highlights: {
      plots: fp.plots,
      sprinklers: fp.sprinklers,
      quality_produce: fp.quality_produce,
      tools: fp.tools,
    },
    active_plugins: pluginPerception(state).active.map((p) => p.title),
  };
  try {
    if (ambient.profile(a) || await ambient.available()) {
      const line = await ambient.ask(a, JSON.stringify(characterCards[a]) + '。结合天气、修船、玩家方畦农事或镇上新契约和附近居民说一句不超过 24 字的闲话。', sceneFacts, { line: str });
      if (typeof line.line === 'string' && line.line.trim()) first = line.line.trim().slice(0, 26);
      const answer = await ambient.ask(b, JSON.stringify(characterCards[b]) + '。接一句不超过 24 字的闲话。', { ...sceneFacts, heard: first }, { line: str });
      if (typeof answer.line === 'string' && answer.line.trim()) second = answer.line.trim().slice(0, 26);
    }
  } catch { /* The local exchange is always available. */ }
  finally { talking = false; }
  if (state.zone !== 'market' || state.day !== day || sheet.open) return;
  const pa = scene.positionOf(a), pb = scene.positionOf(b);
  if (!pa || !pb || distance(pa, pb) > 85 || distance(pa, scene.playerPosition()) > 120) return;
  speech = { actor: a, line: first, until: performance.now() + 3000 };
  setTimeout(() => {
    if (state.zone === 'market' && state.day === day && !sheet.open && speech?.actor === a) {
      speech = { actor: b, line: second, until: performance.now() + 3000 };
    }
  }, 2850);
}

function exportSave() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  const link = el('a');
  link.href = url;
  link.download = 'whisperbrook-farm.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function settings() {
  open('设置');
  heading('对话服务');
  const server = paragraph('正在检查服务端 Gemini 对话服务……', 'note-card');
  void models.status().then(({ available, model }) => {
    server.textContent = available
      ? `服务端 Gemini 对话服务已就绪${model ? ` · 模型 ${model}` : ''}。`
      : '尚未连接服务端 Gemini 服务，日常经营、家事调查与默认日程仍可离线游玩。';
  });
  action('测试当前连接', () => void models.ask('default', '只返回 line 字段，用简短中文打个招呼。', { test: 'OK' }, { line: str })
    .then((r) => paragraph('模型回话：' + String(r.line ?? '')))
    .catch((e) => paragraph(sayError(e))), true);

  heading('声音与操作');
  action(sound.isMuted() ? '开启网页轻音效' : '关闭网页轻音效', () => {
    sound.toggle();
    syncSoundButton();
    settings();
  });
  paragraph('快捷键：方向键 / WASD 移动 · E 互动（升级短锄/水壶长按蓄力）· Tab 切换目标 · 1–5 农具 · Q 切换种子/肥料 · J 托运簿 · B 行囊 · Esc 暂停', 'muted');

  heading('存档');
  action('导出当前存档', exportSave);
  const input = el('input');
  input.type = 'file';
  input.accept = 'application/json,.json,.bak';
  field('导入 Godot 或网页版存档', input);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 5_000_000) throw Error('存档文件太大。');
      const incoming = readSave(await file.text());
      open('核对导入的存档');
      paragraph(`第 ${incoming.day} 日 · ${zoneNames[incoming.zone]} · ${incoming.coins} 文`, 'note-card');
      action('先导出当前进度', exportSave);
      action('使用导入的存档', () => {
        state = incoming;
        dayRequested = 0;
        speech = undefined;
        close();
        scene.syncZone();
        persist();
        note('已载入导入的存档。');
      }, true);
    } catch (e) { paragraph(sayError(e)); }
  });
}

for (const [id, fn] of Object.entries({ book, pacts, family, settings, bag, build: construction, places, daily })) {
  document.querySelector(`[data-open="${id}"]`)?.addEventListener('click', () => fn());
}

function tick(dt: number) {
  if (state.minutes >= 1320) { doNight(); return; }
  const progress = advanceErrand(state, scene.positionOf('fisher'));
  if (progress) {
    persist();
    if (!activeErrand(state) || activeErrand(state)?.status === 'waiting') note(progress);
  }
  lastTick += dt;
  saveTimer += dt;
  if (lastTick >= 4 && !fishing) { lastTick -= 4; later(state, 5); updateHud(); }
  if (saveTimer >= 12) { saveTimer = 0; persist(); }
  const now = performance.now();
  if (fishing && now > fishing.end) {
    fishing = undefined;
    byId('hint-bar').dataset.alert = 'false';
    note('鱼游走了。');
  }
  if (fishing && now >= fishing.bite && now < fishing.end) {
    if (!fishing.alerted) {
      fishing.alerted = true;
      sound.bite();
    }
    byId('hint-bar').dataset.alert = 'true';
    byId('hint').textContent = '浮子沉了！按 E 或点击水面收竿';
  }
  for (const v of state.visits) if (v.state === '候你' && !v.reminded) {
    v.reminded = true;
    persist();
    note(people[v.host] + '在' + venues[v.venue] + '等你。');
    break;
  }
  if (state.zone === 'market' && Math.floor(saveTimer * 2) !== Math.floor((saveTimer - dt) * 2)) {
    void planResidents();
    void banter(now);
  }
}

const scene = new TownScene({
  state: () => state,
  blocked: () => sheet.open,
  accessible: () => document.activeElement === world,
  elapsed: tick,
  interact,
  areaInteract,
  interrupt: () => { stopJob('日程已暂停。'); world.focus(); },
  hint: (label) => {
    if (!fishing) {
      byId('hint-bar').dataset.alert = 'false';
      byId('hint').textContent = label;
    }
  },
  buildMode: () => buildMode,
  fishing: () => Boolean(fishing),
  speech: () => (speech && performance.now() < speech.until ? speech : undefined),
});

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'world',
  width: 960,
  height: 540,
  pixelArt: true,
  backgroundColor: '#263e51',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [scene],
});

if (import.meta.hot) import.meta.hot.dispose(() => game.destroy(true));
updateHud();
world.focus();
note(loaded.notice || (knows(state, 'player', 'note') ? '家事手记里可以接着查线索。' : '爸妈托你收拾杂物间。进正屋后，找后墙的小门。'));

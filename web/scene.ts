import Phaser from 'phaser';
import atlas from './actors.png?url';
import farmAtlas from './farm_atlas.png?url';
import homestead from '../assets/art_v2/homestead.png?url';
import village from '../assets/art_v2/village.png?url';
import reedbank from '../assets/art_v2/reedbank.png?url';
import farmhouse from '../assets/art_v2/farmhouse_room.png?url';
import storage from '../assets/art_v2/storage.png?url';
import {
  actors,
  crops,
  fertilizerNames,
  itemNames,
  people,
  qualityNames,
  sprinklerNames,
  type Actor,
  type Crop,
  type Plot,
  type Point,
  type State,
} from './state';
import {
  activeJob,
  approach,
  chargeSites,
  clearLine,
  contains,
  destination,
  FARM_COLS,
  FARM_ORIGIN_X,
  FARM_ORIGIN_Y,
  FARM_ROWS,
  FARM_TILE,
  mapSpots,
  mapWalkable,
  neighborSites,
  route,
  tileAt,
  tileCenter,
  zoneAssets,
  type Spot,
} from './map';
import { brush, isMature, plotGrowthTarget, raining, type BuildMode, type WorkOutcome } from './game';
import { distance, knows } from './story';
import { sound } from './sound';

export const worldWidth = 960, worldHeight = 540;
type ActorSprite = { sprite: Phaser.GameObjects.Sprite; point: Point; path: Point[]; target?: Point; frame: number; face: number; flip: boolean };
const rows = { hero: 0, shop: 1, carpenter: 2, fisher: 3, daughter: 4 };
const colsPerRow = 15;
const cropRowMap: Record<Crop, number> = { turnip: 1, bean: 2, lotus: 3, taro: 4 };
const directionKeys: Record<string, Point> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
};

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  color: number;
  age: number;
  life: number;
}

interface FloatingNote {
  text: Phaser.GameObjects.Text;
  age: number;
  life: number;
  startY: number;
}

interface ChargeState {
  source: 'key' | 'pointer';
  anchorSite: number;
  dir: Point;
  tool: 'hoe' | 'can';
  maxTier: number;
  elapsed: number;
  tier: number;
}

export interface WorldCommands {
  state: () => State;
  blocked: () => boolean;
  accessible: () => boolean;
  elapsed: (dt: number) => void;
  interact: (id: string) => void;
  areaInteract: (sites: number[], tool: 'hoe' | 'can') => void;
  interrupt: () => void;
  hint: (label: string) => void;
  buildMode: () => BuildMode | undefined;
  fishing: () => boolean;
  speech: () => { actor: Actor; line: string } | undefined;
}

function move(from: Point, to: Point, limit: number): Point {
  const d = distance(from, to);
  return d <= limit ? to : [from[0] + (to[0] - from[0]) * limit / d, from[1] + (to[1] - from[1]) * limit / d];
}

function soilFrame(p: Plot, rainToday: boolean): number {
  const wet = p.wet || rainToday ? 1 : 0;
  if (p.fertilizer === 'ash') return 2 + wet;
  if (p.fertilizer === 'silt') return 4 + wet;
  return wet;
}

function cropStage(p: Plot): number {
  if (!p.item) return 0;
  const target = plotGrowthTarget(p);
  if (p.age >= target) return 3;
  if (p.regrowing) return 2; // Regrowing vines stay lush & flowering until next harvest!
  if (p.age <= 0) return 0;
  const ratio = p.age / Math.max(1, target);
  return ratio < 0.55 ? 1 : 2;
}

export class TownScene extends Phaser.Scene {
  constructor(private commands: WorldCommands) { super('town'); }

  private background!: Phaser.GameObjects.Image;
  private drawing!: Phaser.GameObjects.Graphics;
  private overlay!: Phaser.GameObjects.Graphics;
  private fxGraphics!: Phaser.GameObjects.Graphics;
  private weather!: Phaser.GameObjects.Graphics;
  private hero!: ActorSprite;
  private residents = new Map<Actor, ActorSprite>();
  private keySet = new Set<string>();
  private action?: Spot;
  private nearby: Spot[] = [];
  private selectedId?: string;
  private best?: Spot;
  private hoverSite = -1;
  private clickRipple?: { point: Point; age: number };
  private charge?: ChargeState;
  private particles: Particle[] = [];
  private popups: FloatingNote[] = [];
  private soilSprites: Phaser.GameObjects.Image[] = [];
  private cropSprites: Phaser.GameObjects.Image[] = [];
  private propSprites: Phaser.GameObjects.Image[] = [];
  private legacyChestSprite?: Phaser.GameObjects.Image;
  private bubbleBox!: Phaser.GameObjects.Container;
  private bubbleBg!: Phaser.GameObjects.Graphics;
  private bubbleText!: Phaser.GameObjects.Text;
  private lastSpeechKey = '';
  private elapsed = 0;
  private zone = '';
  private mistTimer = 0;
  private reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  preload() {
    this.load.spritesheet('actor', atlas, { frameWidth: 56, frameHeight: 64 });
    this.load.spritesheet('farm', farmAtlas, { frameWidth: 48, frameHeight: 48 });
    for (const [k, v] of Object.entries({ homestead, village, reedbank, farmhouse_room: farmhouse, storage })) {
      this.load.image(k, v);
    }
  }

  create() {
    this.background = this.add.image(0, 0, 'farmhouse_room').setOrigin(0).setDisplaySize(worldWidth, worldHeight);
    this.drawing = this.add.graphics().setDepth(1);
    this.overlay = this.add.graphics().setDepth(490);
    this.fxGraphics = this.add.graphics().setDepth(495);
    this.weather = this.add.graphics().setDepth(500);
    this.hero = this.character('hero', [478, 369]);

    // Pre-allocate 52 Stardew square tile sprite slots (soil + crop + prop) for zero-GC smooth rendering
    for (let i = 0; i < FARM_COLS * FARM_ROWS; i++) {
      const [cx, cy] = tileCenter(i);
      const soil = this.add.image(cx, cy, 'farm', 0).setDepth(2).setVisible(false);
      const crop = this.add.image(cx, cy - 3, 'farm', 8).setDepth(cy - 2).setVisible(false);
      const prop = this.add.image(cx, cy - 1, 'farm', 40).setDepth(cy).setVisible(false);
      this.soilSprites.push(soil);
      this.cropSprites.push(crop);
      this.propSprites.push(prop);
    }
    this.legacyChestSprite = this.add.image(325, 219, 'farm', 41).setDepth(220).setVisible(false);

    this.bubbleBg = this.add.graphics();
    this.bubbleText = this.add.text(0, 0, '', {
      fontFamily: '"Noto Sans SC", "Microsoft YaHei", sans-serif',
      fontSize: '13px',
      fontStyle: '600',
      color: '#213242',
    }).setOrigin(0.5, 1);
    this.bubbleBox = this.add.container(0, 0, [this.bubbleBg, this.bubbleText]).setDepth(600).setVisible(false);

    this.syncZone();
    this.input.mouse?.disableContextMenu();

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const s = this.commands.state();
      this.hoverSite = s.zone === 'farm' ? tileAt([p.worldX, p.worldY]) : -1;
    });

    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.commands.blocked()) return;
      if (this.commands.fishing()) { this.commands.interact('reel'); return; }
      this.commands.interrupt();
      const at: Point = [p.worldX, p.worldY];
      this.clickRipple = { point: at, age: 0 };
      if (p.rightButtonDown()) { this.go(at); return; }

      const s = this.commands.state();
      const clickedSite = s.zone === 'farm' ? tileAt(at) : -1;

      // Start Stardew hold-to-charge if clicking a reachable square with upgraded hoe or watering can!
      if (
        clickedSite >= 0
        && !this.commands.buildMode()
        && (s.tool === 'hoe' || s.tool === 'can')
        && this.toolLevel(s, s.tool) >= 1
      ) {
        const plot = s.plots.find((x) => x.site === clickedSite);
        const canQuickHarvest = Boolean(plot && isMature(plot));
        const tileSpot: Spot = { id: 'tile:' + clickedSite, point: tileCenter(clickedSite), label: '' };
        if (!canQuickHarvest && this.canReach(tileSpot)) {
          this.faceToward(tileSpot.point);
          this.charge = {
            source: 'pointer',
            anchorSite: clickedSite,
            dir: this.aimDir(tileSpot.point),
            tool: s.tool,
            maxTier: this.toolLevel(s, s.tool),
            elapsed: 0,
            tier: 0,
          };
          return;
        }
      }

      const exact = this.select(at);
      if (exact) {
        this.selectedId = exact.id;
        this.goTo(exact.id);
      } else {
        this.go(at);
      }
    });

    this.input.on('pointerup', () => {
      if (this.charge?.source === 'pointer') this.releaseCharge();
    });

    this.input.keyboard?.on('keydown', (event: KeyboardEvent) => {
      if (this.commands.blocked() || !this.commands.accessible() || event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (key in directionKeys && !this.commands.fishing()) {
        event.preventDefault();
        this.commands.interrupt();
        this.keySet.add(key);
        this.cancel();
      }
      if (key === 'Tab' && this.nearby.length > 1 && !event.repeat) {
        event.preventDefault();
        const cur = this.nearby.findIndex((s) => s.id === this.best?.id);
        const nextIdx = (cur + 1) % this.nearby.length;
        this.selectedId = this.nearby[nextIdx].id;
        this.best = this.nearby[nextIdx];
        sound.click();
      }
      if ((key === 'e' || key === ' ') && !event.repeat) {
        event.preventDefault();
        if (this.commands.fishing()) { this.commands.interact('reel'); return; }
        if (!this.best) return;
        const s = this.commands.state();
        if (
          this.best.id.startsWith('tile:')
          && !this.commands.buildMode()
          && (s.tool === 'hoe' || s.tool === 'can')
          && this.toolLevel(s, s.tool) >= 1
        ) {
          const site = Number(this.best.id.slice(5));
          const plot = s.plots.find((x) => x.site === site);
          if (!(plot && isMature(plot))) {
            this.commands.interrupt();
            this.cancel();
            this.faceToward(this.best.point);
            this.charge = {
              source: 'key',
              anchorSite: site,
              dir: this.aimDir(this.best.point),
              tool: s.tool,
              maxTier: this.toolLevel(s, s.tool),
              elapsed: 0,
              tier: 0,
            };
            return;
          }
        }
        this.commands.interrupt();
        this.cancel();
        this.commands.interact(this.best.id);
      }
    });

    this.input.keyboard?.on('keyup', (event: KeyboardEvent) => {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      this.keySet.delete(key);
      if ((key === 'e' || key === ' ') && this.charge?.source === 'key') {
        this.releaseCharge();
      }
    });

    this.game.events.on(Phaser.Core.Events.BLUR, () => {
      this.keySet.clear();
      this.charge = undefined;
    });
  }

  private toolLevel(s: State, tool: 'hoe' | 'can'): number {
    return tool === 'can' ? s.can_level : s.hoe_level;
  }

  private aimDir(target: Point): Point {
    const dx = target[0] - this.hero.point[0];
    const dy = target[1] - this.hero.point[1];
    if (Math.hypot(dx, dy) > 8) {
      return Math.abs(dx) >= Math.abs(dy) ? [dx < 0 ? -1 : 1, 0] : [0, dy < 0 ? -1 : 1];
    }
    if (this.hero.face === 1) return [this.hero.flip ? -1 : 1, 0];
    return [0, this.hero.face === 2 ? -1 : 1];
  }

  private faceToward(target: Point) {
    const dx = target[0] - this.hero.point[0];
    const dy = target[1] - this.hero.point[1];
    if (Math.hypot(dx, dy) <= 6) return;
    this.hero.face = Math.abs(dx) > Math.abs(dy) ? 1 : (dy < 0 ? 2 : 0);
    this.hero.flip = this.hero.face === 1 && dx < 0;
  }

  private releaseCharge() {
    const c = this.charge;
    this.charge = undefined;
    if (!c || this.commands.blocked()) return;
    if (c.tier >= 1) {
      const targets = chargeSites(c.anchorSite, c.dir, c.tier);
      this.commands.areaInteract(targets, c.tool);
    } else {
      this.commands.interact('tile:' + c.anchorSite);
    }
  }

  /**
   * Spawn crisp Stardew-style pixel particles & floating harvest popups.
   */
  triggerFarmFx(outcome: WorkOutcome) {
    if (!outcome.ok || !outcome.sites.length) return;
    const s = this.commands.state();
    if (s.zone !== 'farm') return;

    for (const site of outcome.sites) {
      const [cx, cy] = tileCenter(site);
      if (this.reducedMotion) continue;

      if (outcome.action === 'till' || outcome.action === 'clear' || outcome.action === 'reclaim') {
        for (let i = 0; i < 8; i++) {
          const a = -Math.PI * (0.15 + Math.random() * 0.7);
          const spd = 28 + Math.random() * 42;
          this.particles.push({
            x: cx + (Math.random() - 0.5) * 14,
            y: cy + (Math.random() - 0.5) * 8,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd - 20,
            gravity: 165,
            size: i % 2 === 0 ? 4 : 3,
            color: i % 3 === 0 ? 0x6b472b : 0xb88656,
            age: 0,
            life: 0.36 + Math.random() * 0.16,
          });
        }
      } else if (outcome.action === 'water' || outcome.action === 'sprinkler') {
        for (let i = 0; i < 10; i++) {
          const a = (Math.PI * 2 * i) / 10 + Math.random() * 0.3;
          const spd = 22 + Math.random() * 34;
          this.particles.push({
            x: cx,
            y: cy - 2,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd * 0.55 - 24,
            gravity: 130,
            size: i % 2 === 0 ? 3 : 2,
            color: i % 2 === 0 ? 0x7ad0eb : 0xd8f6ff,
            age: 0,
            life: 0.38 + Math.random() * 0.16,
          });
        }
      } else if (outcome.action === 'seed' || outcome.action === 'fertilize') {
        const col = outcome.action === 'seed' ? 0xe8d39e : (s.fertilizer_selected === 'ash' ? 0xf0ece0 : 0x56968b);
        for (let i = 0; i < 7; i++) {
          this.particles.push({
            x: cx + (Math.random() - 0.5) * 18,
            y: cy - 10 + (Math.random() - 0.5) * 6,
            vx: (Math.random() - 0.5) * 18,
            vy: 14 + Math.random() * 18,
            gravity: 40,
            size: 3,
            color: col,
            age: 0,
            life: 0.35 + Math.random() * 0.12,
          });
        }
      } else if (outcome.action === 'harvest') {
        const starCol = outcome.quality === 'gold' ? 0xf6cf52 : outcome.quality === 'silver' ? 0xdbe5f2 : 0x95d464;
        for (let i = 0; i < 12; i++) {
          const a = (Math.PI * 2 * i) / 12;
          const spd = 28 + Math.random() * 44;
          this.particles.push({
            x: cx,
            y: cy - 6,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd * 0.65 - 32,
            gravity: 140,
            size: i % 3 === 0 ? 4 : 3,
            color: i % 2 === 0 ? starCol : 0x73bf6b,
            age: 0,
            life: 0.48 + Math.random() * 0.2,
          });
        }
      }
    }

    // Floating Stardew harvest text popup!
    if (outcome.action === 'harvest' && outcome.crop && outcome.count) {
      const [cx, cy] = tileCenter(outcome.sites[0]);
      const starBadge = outcome.quality === 'gold' ? ' ★金星' : outcome.quality === 'silver' ? ' ★银星' : '';
      const color = outcome.quality === 'gold' ? '#ffe066' : outcome.quality === 'silver' ? '#e6f0ff' : '#faf0d7';
      const txt = this.add.text(cx, cy - 18, `+${outcome.count} ${itemNames[outcome.crop]}${starBadge}`, {
        fontFamily: '"Noto Sans SC", "Microsoft YaHei", sans-serif',
        fontSize: '13px',
        fontStyle: '700',
        color,
        stroke: '#213242',
        strokeThickness: 3,
      }).setOrigin(0.5, 1).setDepth(580);
      this.popups.push({ text: txt, age: 0, life: 1.15, startY: cy - 18 });
    }
  }

  playSprinklerMist() {
    const s = this.commands.state();
    if (s.zone !== 'farm' || !s.sprinklers.length) return;
    this.mistTimer = 1.4;
    sound.sprinkler();
    for (const sp of s.sprinklers) {
      const sites = [sp.site, ...neighborSites(sp.site, sp.kind)];
      this.triggerFarmFx({ ok: true, action: 'sprinkler', sites, message: '' });
    }
  }

  private character(id: keyof typeof rows, p: Point): ActorSprite {
    return { sprite: this.add.sprite(...p, 'actor', rows[id] * colsPerRow).setOrigin(0.5, 60 / 64), point: p, path: [], frame: 0, face: 0, flip: false };
  }

  syncZone() {
    const s = this.commands.state();
    this.zone = s.zone;
    this.selectedId = undefined;
    this.clickRipple = undefined;
    this.charge = undefined;
    this.hoverSite = -1;
    this.particles = [];
    for (const pop of this.popups) pop.text.destroy();
    this.popups = [];
    this.background.setTexture(zoneAssets[s.zone]).setDisplaySize(worldWidth, worldHeight);
    const start: Point = s.location.length === 2 ? s.location : [478, 369];
    this.hero.point = approach(s, [478, 369], start);
    s.location = this.hero.point;
    this.hero.sprite.setPosition(...this.hero.point);
    this.cancel();
    this.residents.forEach((a) => a.sprite.destroy());
    this.residents.clear();
    if (s.zone === 'market') {
      for (const id of actors) this.residents.set(id, this.character(id, approach(s, [500, 290], destination(s, id))));
    }
    this.redraw();
  }

  playerPosition() { return this.hero.point; }
  positionOf(id: Actor) { return this.residents.get(id)?.point; }
  menuSpots() { return this.available(); }
  cancel() { this.hero.path = []; this.action = undefined; }

  go(point: Point) {
    this.cancel();
    const s = this.commands.state();
    this.hero.path = route(this.hero.point, approach(s, this.hero.point, point), mapWalkable(s));
  }

  goTo(id: string) {
    const selected = this.available().find((x) => x.id === id);
    if (!selected) return false;
    if (this.canReach(selected)) { this.cancel(); this.commands.interact(id); return true; }
    if (id === 'bank') selected.point = [Math.max(86, Math.min(616, this.hero.point[0])), 346];
    this.go(selected.point);
    const end = this.hero.path.at(-1);
    if (!end || distance(end, selected.point) > 54) { this.cancel(); this.commands.hint('这会儿走不过去。'); return false; }
    this.action = selected;
    return true;
  }

  private tileHintLabel(s: State, site: number): string {
    const p = s.plots.find((x) => x.site === site);
    const bm = this.commands.buildMode();
    if (bm === 'reclaim') return p ? '平整菜畦' : '拆除设施';
    if (bm === 'sprinkler_basic') return '架设竹筒洒水器（十字 4 格）';
    if (bm === 'sprinkler_wide') return '架设木轮洒水器（九宫 8 格）';
    if (bm === 'chest') return '搭建田头出货箱';
    if (bm === 'field') return '开新方畦';

    if (!p) {
      if (brush.includes(site) && !s.cleared.includes(site)) return '枯枝杂草 · 短锄清理';
      const chargeTip = s.tool === 'hoe' && s.hoe_level > 0
        ? ` · 长按蓄力 ${s.hoe_level >= 2 ? '3×3' : '1×3'}`
        : '';
      return `空草地 · 短锄开畦${chargeTip}`;
    }

    const fertText = p.fertilizer !== 'none' ? ` · ${fertilizerNames[p.fertilizer]}` : '';
    const wetText = p.wet || raining(s.day) ? '已浇水' : '待浇水';
    if (p.item) {
      const name = itemNames[p.item];
      const target = plotGrowthTarget(p);
      if (isMature(p)) {
        const regrowTag = crops[p.item].regrow > 0 ? '（可复收）' : '';
        return `${name} · 已成熟${regrowTag} · 直接按 E 或点击收获`;
      }
      const chargeWater = s.tool === 'can' && s.can_level > 0 && !(p.wet || raining(s.day))
        ? ` · 长按蓄力 ${s.can_level >= 2 ? '3×3' : '1×3'}`
        : '';
      return `${name} · 成长 ${p.age}/${target} 天 · ${wetText}${fertText}${chargeWater}`;
    }

    const actionTip = s.tool === 'seed'
      ? (s.seed_mode === 'fertilizer' ? `撒${fertilizerNames[s.fertilizer_selected]}` : `种${itemNames[s.crop]}`)
      : (s.tool === 'can' && s.can_level > 0 && !(p.wet || raining(s.day))
        ? `浇水 · 长按蓄力 ${s.can_level >= 2 ? '3×3' : '1×3'}`
        : wetText);
    return `方畦 · ${actionTip}${fertText}`;
  }

  private available(): Spot[] {
    const s = this.commands.state(), list = mapSpots(s);
    for (const [id, a] of this.residents) list.push({ id, point: a.point, label: people[id] });
    if (s.zone === 'farm') {
      const plots = new Map(s.plots.map((p) => [p.site, p]));
      const sprinklers = new Set(s.sprinklers.map((sp) => sp.site));
      const bm = this.commands.buildMode();
      for (let i = 0; i < FARM_COLS * FARM_ROWS; i++) {
        if (s.chests.includes(i) || sprinklers.has(i)) continue;
        const p = plots.get(i);
        if (!p && s.tool !== 'hoe' && !bm) continue;
        list.push({ id: 'tile:' + i, point: tileCenter(i), label: this.tileHintLabel(s, i) });
      }
    }
    return list;
  }

  private select(point: Point) {
    const tile = tileAt(point);
    return this.available().filter((x) => {
      if (x.id.startsWith('tile:')) return tile === Number(x.id.slice(5));
      if (x.id.startsWith('sprinkler:')) return tile === Number(x.id.slice(10));
      if (x.id.startsWith('chest:') && Number(x.id.slice(6)) >= 0) return tile === Number(x.id.slice(6));
      if (this.residents.has(x.id as Actor)) return contains([x.point[0] - 21, x.point[1] - 56, 42, 64], point);
      return (x.rect && contains(x.rect, point)) || distance(point, x.point) < 26;
    }).sort((a, b) => distance(a.point, point) - distance(b.point, point))[0];
  }

  private canReach(s: Spot) {
    const state = this.commands.state(), walkable = mapWalkable(state);
    const dest = approach(state, this.hero.point, s.point);
    const reach = s.id.startsWith('tile:') ? 50 : 42;
    return distance(this.hero.point, dest) <= reach && clearLine(this.hero.point, dest, walkable);
  }

  private animate(a: ActorSprite, id: keyof typeof rows, next: Point, dt: number) {
    const before = a.point, dx = next[0] - before[0], dy = next[1] - before[1];
    const moving = Math.hypot(dx, dy) > 0.05;
    if (moving) {
      a.face = Math.abs(dx) > Math.abs(dy) ? 1 : (dy < 0 ? 2 : 0);
      a.flip = a.face === 1 && dx < 0;
      a.frame = (a.frame + dt * 9.5) % 4;
    } else {
      a.frame = 0;
    }
    a.point = next;
    let frameIndex: number;
    if (moving) {
      frameIndex = rows[id] * colsPerRow + a.face * 4 + Math.floor(a.frame);
    } else {
      const exhale = !this.reducedMotion && Math.sin(this.elapsed * 2.6 + rows[id] * 1.45) > 0.25;
      frameIndex = rows[id] * colsPerRow + (exhale ? 12 + a.face : a.face * 4);
    }
    a.sprite
      .setFrame(frameIndex)
      .setFlipX(a.flip)
      .setPosition(Math.round(next[0]), Math.round(next[1]))
      .setDepth(next[1]);
  }

  private next(a: ActorSprite, speed: number, dt: number) {
    if (!a.path.length) return a.point;
    const next = move(a.point, a.path[0], speed * dt);
    if (distance(next, a.path[0]) < 0.1) a.path.shift();
    return next;
  }

  update(_time: number, delta: number) {
    const dt = Math.min(0.05, delta / 1000), s = this.commands.state();
    if (s.zone !== this.zone) this.syncZone();
    if (this.commands.blocked()) {
      this.keySet.clear();
      this.charge = undefined;
      return;
    }
    this.elapsed += dt;
    if (this.mistTimer > 0) this.mistTimer = Math.max(0, this.mistTimer - dt);

    if (this.clickRipple) {
      this.clickRipple.age += dt;
      if (this.clickRipple.age > 0.42) this.clickRipple = undefined;
    }

    // Advance hold-to-charge timer & chime on tier up!
    if (this.charge) {
      this.charge.elapsed += dt;
      const nextTier = this.charge.elapsed >= 0.72 && this.charge.maxTier >= 2
        ? 2
        : this.charge.elapsed >= 0.30 && this.charge.maxTier >= 1
          ? 1
          : 0;
      if (nextTier > this.charge.tier) {
        this.charge.tier = nextTier;
        sound.charge(nextTier);
      }
    }

    // Update particles & floating harvest popups
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += dt;
      if (pt.age >= pt.life) { this.particles.splice(i, 1); continue; }
      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.age += dt;
      if (pop.age >= pop.life) { pop.text.destroy(); this.popups.splice(i, 1); continue; }
      const t = pop.age / pop.life;
      pop.text.setY(Math.round(pop.startY - t * 26)).setAlpha(t < 0.7 ? 1 : Math.max(0, (1 - t) / 0.3));
    }

    let next = this.next(this.hero, 165, dt);
    if (!this.charge && this.keySet.size) {
      const sum: Point = [0, 0];
      for (const key of this.keySet) { const step = directionKeys[key]; sum[0] += step[0]; sum[1] += step[1]; }
      const scale = 152 * dt / (Math.hypot(...sum) || 1), [x, y] = this.hero.point, walkable = mapWalkable(s);
      const nx = x + sum[0] * scale, ny = y + sum[1] * scale;
      next = [walkable([nx, y]) ? nx : x, y];
      if (walkable([next[0], ny])) next[1] = ny;
    }
    this.animate(this.hero, 'hero', next, dt);
    s.location = next;

    for (const [id, a] of this.residents) {
      const dest = destination(s, id), walkable = mapWalkable(s);
      if (!a.target || distance(a.target, dest) > 1) {
        a.target = dest;
        a.path = route(a.point, approach(s, a.point, dest), walkable);
      }
      this.animate(a, id, this.next(a, 42, dt), dt);
    }

    if (this.action) {
      const latest = this.available().find((x) => x.id === this.action?.id);
      if (latest && this.canReach(latest)) { this.cancel(); this.commands.interact(latest.id); }
      else if (this.hero.path.length === 0) {
        const previous = this.action;
        this.cancel();
        if (latest && distance(previous.point, latest.point) > 8) this.goTo(latest.id);
        else this.commands.hint('这会儿走不过去。');
      }
    }

    this.nearby = this.available()
      .filter((x) => distance(next, x.point) < 100 && this.canReach(x))
      .sort((a, b) => distance(a.point, next) - distance(b.point, next));

    if (this.charge) {
      const rangeLabel = this.charge.tier >= 2 ? '3×3 九宫范围' : this.charge.tier === 1 ? '1×3 直线范围' : '蓄力中……';
      this.commands.hint(`${this.charge.tool === 'can' ? '水壶蓄力' : '短锄蓄力'} · ${rangeLabel} · 松手作业`);
    } else if (this.nearby.length) {
      const kept = this.selectedId ? this.nearby.find((x) => x.id === this.selectedId) : undefined;
      this.best = kept ?? this.nearby[0];
      this.selectedId = this.best.id;
      const idx = this.nearby.indexOf(this.best);
      const suffix = this.nearby.length > 1 ? ` · Tab 切换 (${idx + 1}/${this.nearby.length})` : '';
      this.commands.hint(`E · ${this.best.label}${suffix}`);
    } else if (s.zone === 'farm' && this.hoverSite >= 0) {
      this.best = undefined;
      this.selectedId = undefined;
      this.commands.hint(this.tileHintLabel(s, this.hoverSite));
    } else {
      this.best = undefined;
      this.selectedId = undefined;
      this.commands.hint('点击移动或方向键漫步 · 走近物件按 E · Q 切换种子/肥料');
    }

    this.commands.elapsed(dt);
    this.redraw();
  }

  private drawSpeechBubble(text: string, x: number, y: number) {
    if (this.lastSpeechKey !== text) {
      this.lastSpeechKey = text;
      this.bubbleText.setText(text);
      const padX = 12, padY = 7;
      const w = Math.ceil(this.bubbleText.width) + padX * 2;
      const h = Math.ceil(this.bubbleText.height) + padY * 2;
      const left = -w / 2, top = -h - 8;

      this.bubbleText.setPosition(0, -padY - 8);
      this.bubbleBg.clear();
      this.bubbleBg.fillStyle(0x0d1b28, 0.35).fillRoundedRect(left + 2, top + 3, w, h, 4);
      this.bubbleBg.fillStyle(0x6c4b29, 1).fillRoundedRect(left - 2, top - 2, w + 4, h + 4, 5);
      this.bubbleBg.fillStyle(0xcfa366, 1).fillRoundedRect(left - 1, top - 1, w + 2, h + 2, 4);
      this.bubbleBg.fillStyle(0xfaf0d7, 1).fillRoundedRect(left, top, w, h, 3);
      this.bubbleBg.fillStyle(0x6c4b29, 1).fillTriangle(-7, -8, 7, -8, 0, 1);
      this.bubbleBg.fillStyle(0xfaf0d7, 1).fillTriangle(-5, -9, 5, -9, 0, -2);
    }
    const halfW = (this.bubbleText.width + 32) / 2;
    const clampedX = Math.max(halfW + 12, Math.min(worldWidth - halfW - 12, x));
    this.bubbleBox.setPosition(Math.round(clampedX), Math.round(y)).setVisible(true);
  }

  private drawSquareBrackets(g: Phaser.GameObjects.Graphics, site: number, color: number, alpha: number, fillAlpha = 0) {
    const [cx, cy] = tileCenter(site);
    const half = FARM_TILE / 2 - 1;
    const x1 = cx - half, y1 = cy - half, x2 = cx + half, y2 = cy + half, len = 8;
    if (fillAlpha > 0) g.fillStyle(color, fillAlpha).fillRect(x1, y1, half * 2, half * 2);
    g.lineStyle(2, 0x243444, Math.min(0.85, alpha));
    g.strokeRect(x1 - 1, y1 - 1, half * 2 + 2, half * 2 + 2);
    g.lineStyle(2, color, alpha);
    g.lineBetween(x1, y1, x1 + len, y1); g.lineBetween(x1, y1, x1, y1 + len);
    g.lineBetween(x2, y1, x2 - len, y1); g.lineBetween(x2, y1, x2, y1 + len);
    g.lineBetween(x1, y2, x1 + len, y2); g.lineBetween(x1, y2, x1, y2 - len);
    g.lineBetween(x2, y2, x2 - len, y2); g.lineBetween(x2, y2, x2, y2 - len);
  }

  private syncFarmSprites(s: State) {
    const inFarm = s.zone === 'farm';
    if (this.legacyChestSprite) this.legacyChestSprite.setVisible(inFarm && s.legacy_box);
    if (!inFarm) {
      for (let i = 0; i < FARM_COLS * FARM_ROWS; i++) {
        this.soilSprites[i].setVisible(false);
        this.cropSprites[i].setVisible(false);
        this.propSprites[i].setVisible(false);
      }
      return;
    }

    const rainToday = raining(s.day);
    const plotMap = new Map(s.plots.map((p) => [p.site, p]));
    const chestSet = new Set(s.chests);
    const sprinklerMap = new Map(s.sprinklers.map((sp) => [sp.site, sp]));

    for (let i = 0; i < FARM_COLS * FARM_ROWS; i++) {
      const soil = this.soilSprites[i];
      const crop = this.cropSprites[i];
      const prop = this.propSprites[i];
      const p = plotMap.get(i);
      const sp = sprinklerMap.get(i);
      const isChest = chestSet.has(i);
      const isBrush = !p && !sp && !isChest && brush.includes(i) && !s.cleared.includes(i);

      if (p) {
        soil.setFrame(soilFrame(p, rainToday)).setVisible(true);
        if (p.item) {
          const row = cropRowMap[p.item];
          const stage = cropStage(p);
          const mature = isMature(p);
          const [, cy] = tileCenter(i);
          const bob = mature && !this.reducedMotion ? Math.round(Math.sin(this.elapsed * 3.8 + i * 0.7) * 1) : 0;
          crop.setFrame(row * 8 + stage).setY(cy - 3 + bob).setVisible(true);
        } else {
          crop.setVisible(false);
        }
        prop.setVisible(false);
      } else {
        soil.setVisible(false);
        crop.setVisible(false);
        if (isChest) prop.setFrame(41).setVisible(true);
        else if (sp) prop.setFrame(sp.kind === 'wide' ? 7 : 6).setVisible(true);
        else if (isBrush) prop.setFrame(40).setVisible(true);
        else prop.setVisible(false);
      }
    }
  }

  private redraw() {
    const s = this.commands.state(), g = this.drawing, ov = this.overlay, fx = this.fxGraphics;
    g.clear();
    ov.clear();
    fx.clear();
    this.syncFarmSprites(s);
    const rect = (x: number, y: number, w: number, h: number, c: number) => g.fillStyle(c, 1).fillRect(x, y, w, h);

    if (s.zone === 'farm') {
      // Subtle Stardew courtyard wooden corner stakes framing the 13x4 square garden
      const gx1 = FARM_ORIGIN_X - 4, gy1 = FARM_ORIGIN_Y - 4;
      const gx2 = FARM_ORIGIN_X + FARM_COLS * FARM_TILE + 4;
      const gy2 = FARM_ORIGIN_Y + FARM_ROWS * FARM_TILE + 4;
      for (const [px, py] of [[gx1, gy1], [gx2 - 6, gy1], [gx1, gy2 - 6], [gx2 - 6, gy2 - 6]]) {
        rect(px, py, 6, 8, 0x6b472b);
        rect(px + 1, py + 1, 4, 3, 0xb88954);
      }

      // Faint square grid lines when holding farming tools or building so Stardew square placement is effortless!
      const bm = this.commands.buildMode();
      if (bm || s.tool === 'hoe' || s.tool === 'seed' || s.tool === 'can') {
        g.lineStyle(1, 0x243444, 0.16);
        for (let c = 0; c <= FARM_COLS; c++) {
          const x = FARM_ORIGIN_X + c * FARM_TILE;
          g.lineBetween(x, FARM_ORIGIN_Y, x, FARM_ORIGIN_Y + FARM_ROWS * FARM_TILE);
        }
        for (let r = 0; r <= FARM_ROWS; r++) {
          const y = FARM_ORIGIN_Y + r * FARM_TILE;
          g.lineBetween(FARM_ORIGIN_X, y, FARM_ORIGIN_X + FARM_COLS * FARM_TILE, y);
        }
      }

      // Golden harvest glint over mature crops!
      if (!this.reducedMotion) {
        for (const p of s.plots) {
          if (!isMature(p)) continue;
          const [cx, cy] = tileCenter(p.site);
          const phase = (this.elapsed * 2.2 + p.site * 0.63) % 1;
          const alpha = Math.sin(phase * Math.PI);
          if (alpha > 0.2) {
            const sx = cx + Math.sin(p.site * 2.1) * 9;
            const sy = cy - 11 - phase * 5;
            ov.fillStyle(0xfff4b0, alpha * 0.9).fillRect(sx - 2, sy, 5, 1).fillRect(sx, sy - 2, 1, 5);
          }
        }
      }

      // Sprinkler coverage aqua highlight when placing or targeting a sprinkler
      if ((bm === 'sprinkler_basic' || bm === 'sprinkler_wide') && this.hoverSite >= 0) {
        const kind = bm === 'sprinkler_wide' ? 'wide' : 'basic';
        this.drawSquareBrackets(ov, this.hoverSite, 0x7ad0eb, 0.95, 0.18);
        for (const nSite of neighborSites(this.hoverSite, kind)) {
          this.drawSquareBrackets(ov, nSite, 0x7ad0eb, 0.72, 0.14);
        }
      } else if (this.best?.id.startsWith('sprinkler:')) {
        const site = Number(this.best.id.slice(10));
        const sp = s.sprinklers.find((x) => x.site === site);
        if (sp) {
          for (const nSite of neighborSites(sp.site, sp.kind)) {
            this.drawSquareBrackets(ov, nSite, 0x7ad0eb, 0.55, 0.1);
          }
        }
      }

      // Gentle morning mist rings around active sprinklers
      if (this.mistTimer > 0 && !this.reducedMotion) {
        const t = 1 - this.mistTimer / 1.4;
        for (const sp of s.sprinklers) {
          const [cx, cy] = tileCenter(sp.site);
          const rad = (sp.kind === 'wide' ? 56 : 40) * t;
          fx.lineStyle(2, 0x9de6fc, (1 - t) * 0.75).strokeEllipse(cx, cy, rad * 2, rad * 1.45);
        }
      }
    }

    if (s.zone === 'storage') {
      if (!s.chapter.cleared.includes('bamboo_basket')) {
        rect(336, 263, 35, 28, 0x8b633e);
        rect(332, 260, 43, 8, 0xd0a66b);
        for (let y = 271; y < 289; y += 4) rect(336, y, 35, 2, 0xc29457);
      }
      const [x, y] = knows(s, 'player', 'note') ? [655, 269] : [508, 308];
      rect(x - 22, y - 22, 5, 22, 0x624737);
      rect(x + 19, y - 22, 5, 22, 0x624737);
      g.fillStyle(0x694e3c).fillEllipse(x, y - 22, 62, 30).fillStyle(0xb58760).fillEllipse(x, y - 25, 58, 25);
    }

    if (s.zone === 'house' && knows(s, 'player', 'note')) {
      rect(540, 262, 19, 9, 0x47646a);
      rect(543, 258, 12, 6, 0x709189);
    }

    if (s.zone === 'market') {
      rect(831, 251, 47, 10, 0xc49962);
      rect(835, 261, 5, 8, 0x644735);
      rect(869, 261, 5, 8, 0x644735);
      rect(586, 235, 28, 12, 0x896744);
      rect(588, 232, 22, 4, 0x93a769);
      if (knows(s, 'player', 'note')) {
        rect(829, 348, 25, 11, 0x6a5345);
        rect(834, 343, 15, 7, 0x8dabc4);
      }
      g.fillStyle(0x433025).fillEllipse(824, 410, 67, 17).fillStyle(0x9b7854).fillEllipse(824, 406, 60, 10);
      for (let i = 0; i < s.boat; i++) rect(802 + i * 6, 404, 4, 6, 0xbd9768);
      for (const [id, a] of this.residents) if (distance(a.point, destination(s, id)) < 3) {
        const work = activeJob(s, id), beat = Math.sin(this.elapsed * 11);
        if (work === 'plane' || work === 'inspect') rect(a.point[0] + 21 + beat * 5, a.point[1] - 10, 16, 4, 0xe6bc7d);
        if (work === 'rope') { g.lineStyle(2, 0xc7aa76).strokeEllipse(a.point[0] + 24, a.point[1] + 14, 20 + beat * 4, 9); }
        if (work === 'stock') rect(a.point[0] + 22, a.point[1] - 9 - beat * 4, 7, 5, 0xadd077);
      }
    }

    if (this.clickRipple) {
      const t = this.clickRipple.age / 0.42;
      const [rx, ry] = this.clickRipple.point;
      g.lineStyle(2, 0xe6b655, Math.max(0, 0.85 * (1 - t))).strokeEllipse(rx, ry, 10 + t * 28, 5 + t * 14);
    }

    // Active hold-to-charge Stardew multi-square golden highlight!
    if (this.charge && s.zone === 'farm') {
      const previewTier = Math.max(0, this.charge.tier);
      const targets = chargeSites(this.charge.anchorSite, this.charge.dir, previewTier);
      const col = this.charge.tool === 'can' ? 0x7ad0eb : 0xf8d777;
      const pulse = 0.72 + 0.25 * Math.sin(this.elapsed * 10);
      for (const site of targets) {
        this.drawSquareBrackets(ov, site, col, pulse, 0.22);
      }
    } else if (this.best && !this.commands.blocked() && !this.commands.fishing()) {
      const pulse = 0.58 + 0.32 * Math.sin(this.elapsed * 5.2);
      const bob = Math.sin(this.elapsed * 5.2) * 2.5;
      const [tx, ty] = this.best.point;
      if (this.best.id.startsWith('tile:')) {
        const site = Number(this.best.id.slice(5));
        this.drawSquareBrackets(ov, site, 0xf6cf74, pulse + 0.1, 0.08);
      } else {
        g.lineStyle(2, 0xe6b655, pulse).strokeEllipse(tx, ty + 2, 34, 14);
        const markerY = this.residents.has(this.best.id as Actor) ? ty - 62 + bob : ty - 28 + bob;
        ov.fillStyle(0x6c4b29, 0.95).fillPoints([
          { x: tx, y: markerY - 8 }, { x: tx + 7, y: markerY - 1 },
          { x: tx, y: markerY + 6 }, { x: tx - 7, y: markerY - 1 },
        ], true);
        ov.fillStyle(0xf8d777, 1).fillPoints([
          { x: tx, y: markerY - 6 }, { x: tx + 5, y: markerY - 1 },
          { x: tx, y: markerY + 4 }, { x: tx - 5, y: markerY - 1 },
        ], true);
      }
    } else if (s.zone === 'farm' && this.hoverSite >= 0 && !this.commands.blocked()) {
      this.drawSquareBrackets(ov, this.hoverSite, 0xfaf0d7, 0.45, 0.04);
    }

    // Draw pixel VFX particles
    for (const pt of this.particles) {
      const alpha = Math.max(0, 1 - pt.age / pt.life);
      fx.fillStyle(pt.color, alpha).fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
    }

    const speech = this.commands.speech(), position = speech && this.positionOf(speech.actor);
    if (speech && position) {
      this.drawSpeechBubble(`${people[speech.actor]}：${speech.line}`, position[0], position[1] - 64);
    } else {
      this.bubbleBox.setVisible(false);
    }

    this.weather.clear();
    if (this.commands.fishing()) {
      const [x, y] = this.hero.point;
      g.lineStyle(1, 0xf3e5c3).lineBetween(x + 14, y - 34, x + 32, y + 28);
      rect(x + 31, y + 26 + Math.sin(this.elapsed * 9) * 3, 4, 5, 0xe8856b);
    }
    if (s.minutes > 960) this.weather.fillStyle(0x283a64, Math.min(0.48, (s.minutes - 960) / 720)).fillRect(0, 0, 960, 540);
    if (raining(s.day) && ['farm', 'market', 'marsh'].includes(s.zone)) {
      this.weather.lineStyle(1, 0xc7e4ef, 0.38);
      for (let i = 0; i < 32; i++) {
        const x = (i * 151 + this.elapsed * 39) % 960, y = (i * 71 + this.elapsed * 186) % 540;
        this.weather.lineBetween(x, y, x - 7, y + 12);
      }
    }
  }
}

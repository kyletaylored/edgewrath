import { Color3, type Engine, Matrix, Vector3 } from "@babylonjs/core";
import {
  ARENA_RADIUS,
  BLESSINGS,
  CLASSES,
  ENEMIES,
  ITEMS,
  ROUND_WIN_LINES,
  TAUNT_LINES,
  TICK_DT,
} from "@edgewrath/content";
import {
  type ActionState,
  BTN,
  createFighter,
  type Fighter,
  type FighterLoadout,
  handItem,
  makeInput,
  type SimEvent,
} from "@edgewrath/sim";
import { audio, type Cue } from "../audio/Audio.js";
import type { InputManager } from "../input/InputManager.js";
import { AssetCache, cdnAvailable } from "../render/assets.js";
import { CameraRig, type Pose } from "../render/CameraRig.js";
import { Fx } from "../render/Fx.js";
import { type FighterViewLike, makeFighterView, preferredKind } from "../render/views.js";
import { World } from "../render/World.js";
import { TINTS as TINT_HEX } from "../ui/flow/common.js";
import type { Hud } from "../ui/Hud.js";
import type { Popups } from "../ui/Popups.js";
import type { GameMode, RenderFrame } from "./types.js";

const TINTS = [new Color3(0.2, 0.45, 0.9), new Color3(0.9, 0.3, 0.2)];

function tintOf(loadout: FighterLoadout, fallback: number): Color3 {
  const hex = loadout.tint !== undefined ? TINT_HEX[loadout.tint] : undefined;
  return hex ? Color3.FromHexString(hex) : (TINTS[fallback] ?? new Color3(1, 1, 1));
}
const MAX_CATCHUP_TICKS = 8;

export interface SessionCallbacks {
  onMatchEnd(winner: number, localId: number): void;
  onPause(): void;
}

interface CharacterPreview {
  fighter: Fighter;
  view: FighterViewLike;
  key: string;
  turn: number;
  showcase: number;
  showcaseHeavy: boolean;
  side: "left" | "right" | "center";
}

/**
 * Owns the scene and runs the fixed-timestep loop for whichever GameMode is active.
 * With no match running it draws a menu backdrop: a slow orbit, a character turntable,
 * or an AI-vs-AI attract-mode demo.
 */
export class Session {
  readonly world: World;
  readonly rig: CameraRig;
  private fx: Fx;
  views: (FighterViewLike | undefined)[] = [];
  private viewKeys: string[] = [];
  private lastHordePhase = "";
  readonly assets: AssetCache;
  private cdn: Promise<boolean>;

  /** Start streaming skeleton models (call when a horde run is about to start). */
  preloadHorde(): void {
    void this.cdn.then((ok) => ok && this.assets.preloadHorde());
  }
  private game: GameMode | null = null;
  private demo: { make: () => GameMode } | null = null;
  private preview: CharacterPreview | null = null;
  private acc = 0;
  private seq = 0;
  private lastFrame: RenderFrame | null = null;
  private paused = false;
  private matchEndFired = false;
  private lastPhase = "";
  private hudShown = false;
  private cinematicYaw = 0;
  /** Fraction of the half-screen to push backdrop subjects right (menus cover the left). */
  backdropShift = 0;
  private dragX: number | null = null;
  frameTimes: number[] = [];
  tickCount = 0;

  constructor(
    private engine: Engine,
    private input: InputManager,
    private hud: Hud,
    private popups: Popups,
    private callbacks: SessionCallbacks,
  ) {
    this.world = new World(engine);
    this.rig = new CameraRig(this.world.scene);
    this.fx = new Fx(this.world.scene);
    this.assets = new AssetCache(this.world.scene);
    // KayKit models stream in when the /cdn tree exists; until then the procedural rig is used.
    this.cdn = cdnAvailable().then((ok) => {
      if (ok) this.assets.preloadPlayers();
      return ok;
    });
    this.rig.update(0, { x: 0, z: -5, face: 0 }, null, 0, 0);
    engine.runRenderLoop(() => this.loop());
    window.addEventListener("resize", () => engine.resize());
    // Drag to spin the character turntable.
    const canvas = engine.getRenderingCanvas();
    canvas?.addEventListener("pointerdown", (e) => {
      if (this.preview) this.dragX = e.clientX;
    });
    window.addEventListener("pointermove", (e) => {
      if (this.preview && this.dragX !== null) {
        this.preview.turn += (e.clientX - this.dragX) * 0.012;
        this.dragX = e.clientX;
      }
    });
    window.addEventListener("pointerup", () => {
      this.dragX = null;
    });
  }

  get active(): GameMode | null {
    return this.demo ? null : this.game;
  }

  get frameData(): RenderFrame | null {
    return this.demo ? null : this.lastFrame;
  }

  get isDemo(): boolean {
    return this.demo !== null;
  }

  start(game: GameMode): void {
    this.stop();
    this.begin(game);
    this.input.enabled = true;
    const me = game.frame(0)?.poses[game.localId];
    if (me) this.rig.snapBehind(me.face);
  }

  private begin(game: GameMode): void {
    this.game = game;
    this.acc = 0;
    this.matchEndFired = false;
    this.paused = false;
    this.lastPhase = "";
    this.hudShown = false;
    const f = game.frame(0);
    if (f) this.ensureViews(f);
  }

  stop(): void {
    this.demo = null;
    this.game?.dispose();
    this.game = null;
    for (const v of this.views) v?.dispose();
    this.views = [];
    this.viewKeys = [];
    this.lastHordePhase = "";
    this.clearPreview();
    this.fx.dispose();
    this.popups.clear();
    audio.syncMusic(null);
    this.hud.setVisible(false);
    this.hudShown = false;
    this.hud.setReticle(null);
    this.hud.setCrosshair(false);
    // Horde HUD (wave counter, blessing picker, active blessings) must not leak into the next match.
    this.hud.setHorde(null, 0, () => {});
    this.lastFrame = null;
  }

  // ------------------------------------------------------------ menu backdrops

  /** Slow orbit around the empty arena. */
  showOrbit(): void {
    this.stop();
  }

  /** AI-vs-AI match running behind a menu; restarts itself when it ends. */
  showDemo(make: () => GameMode): void {
    this.stop();
    this.demo = { make };
    this.input.enabled = false;
    this.begin(make());
  }

  /** Character turntable with an idle stance and the occasional showcase swing. */
  showCharacter(loadout: FighterLoadout, setIndex = 0, side: "left" | "right" | "center" = "right"): void {
    if (this.game || this.demo) this.stop();
    this.input.enabled = false;
    const key = `${loadout.cls}:${loadout.armor}:${loadout.tint ?? 0}:${preferredKind(this.assets, loadout)}`;
    if (this.preview && this.preview.key !== key) this.clearPreview();
    if (!this.preview) {
      const fighter = createFighter(0, loadout);
      fighter.hp = fighter.maxHp;
      this.preview = {
        fighter,
        view: makeFighterView(this.world.scene, this.world.shadows, fighter, tintOf(loadout, 0), this.assets),
        key,
        turn: 0.35,
        showcase: 1.2,
        showcaseHeavy: false,
        side,
      };
    }
    const p = this.preview;
    p.side = side;
    p.fighter.loadout = { ...loadout, sets: loadout.sets.map((s) => [s[0], s[1]] as const) };
    if (p.fighter.setIndex !== setIndex) {
      p.fighter.setIndex = Math.max(0, Math.min(loadout.sets.length - 1, setIndex));
      p.fighter.action = null;
      p.showcase = 0.5;
    }
  }

  private clearPreview(): void {
    this.preview?.view.dispose();
    this.preview = null;
  }

  private updatePreview(dt: number): void {
    const p = this.preview;
    if (!p) return;
    if (p.view.kind !== preferredKind(this.assets, p.fighter.loadout)) {
      // A model finished loading: swap the turntable to it.
      const { loadout, setIndex } = p.fighter;
      const side = p.side;
      this.clearPreview();
      this.showCharacter(loadout, setIndex, side);
      return;
    }
    const f = p.fighter;
    // Showcase: periodically perform the right-hand (or left) tap/hold action so the gear reads in motion.
    p.showcase -= dt;
    if (!f.action && p.showcase <= 0) {
      const hand = handItem(f, 1) ? 1 : handItem(f, 0) ? 0 : -1;
      if (hand >= 0) {
        const item = handItem(f, hand as 0 | 1);
        if (item) {
          p.showcaseHeavy = !p.showcaseHeavy;
          const act = p.showcaseHeavy ? item.hold : item.tap;
          const active = act.kind === "melee" ? act.active : act.kind === "beam" ? 0.8 : act.kind === "fan" ? 0.8 : 0.1;
          f.action = {
            hand: hand as 0 | 1,
            item: item.id,
            heavy: p.showcaseHeavy,
            kind: act.kind,
            t: 0,
            windup: act.windup,
            active,
            recovery: act.recovery,
            hitMask: 0,
            meta: "none",
            dmgMul: 1,
            count: 0,
            shots: 6,
            channeling: true,
          } satisfies ActionState;
        }
      }
      p.showcase = 3.2;
    }
    if (f.action) {
      f.action.t += dt;
      if (f.action.t > f.action.windup + f.action.active + f.action.recovery) f.action = null;
    }
    if (this.dragX === null) p.turn *= Math.exp(-dt * 0.6);
    const pose: Pose = { x: 0, z: 0, face: Math.PI + p.turn };
    p.view.update(dt, f, pose);

    // Frame the fighter on one side of the screen so the panel has room.
    const cam = this.rig.camera;
    // Shift the look-at point sideways so the fighter lands in the free half of the screen.
    const dist = 4.8;
    const halfWidth = Math.tan(cam.fov / 2) * dist * this.engine.getAspectRatio(cam);
    const frac = p.side === "right" ? 0.42 : p.side === "left" ? -0.42 : 0;
    cam.position.set(-halfWidth * frac + 0.3, 1.5, -dist);
    cam.setTarget(new Vector3(-halfWidth * frac, 1.0, 0));
  }

  private cinematic(dt: number, frame: RenderFrame): void {
    const a = frame.poses[0];
    const b = frame.poses[1];
    if (!a || !b) return;
    this.cinematicYaw += dt * 0.12;
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    const spread = Math.hypot(a.x - b.x, a.z - b.z);
    const dist = 7.5 + spread * 0.9;
    const cam = this.rig.camera;
    const target = new Vector3(
      mx + Math.sin(this.cinematicYaw) * -dist,
      2.4 + spread * 0.1,
      mz + Math.cos(this.cinematicYaw) * -dist,
    );
    // Stay inside the podium wall: the stands start just past the camera's reach.
    const r = Math.hypot(target.x, target.z);
    const maxR = ARENA_RADIUS + 3;
    if (r > maxR) {
      target.x *= maxR / r;
      target.z *= maxR / r;
    }
    Vector3.LerpToRef(cam.position, target, Math.min(1, dt * 2), cam.position);
    // Shift so the action sits in the part of the screen the menu leaves free.
    const right = new Vector3(Math.cos(this.cinematicYaw), 0, -Math.sin(this.cinematicYaw));
    const halfWidth = Math.tan(cam.fov / 2) * dist * this.engine.getAspectRatio(cam);
    const shift = right.scale(-halfWidth * this.backdropShift);
    cam.setTarget(new Vector3(mx + shift.x, 1.1, mz + shift.z));
  }

  // ------------------------------------------------------------ match loop

  setPaused(p: boolean): void {
    this.paused = p;
    this.input.enabled = !p;
    if (p && document.pointerLockElement) document.exitPointerLock();
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** One view per fighter slot; only slots whose look changed (or that respawned) are rebuilt. */
  private ensureViews(frame: RenderFrame): void {
    const n = frame.fighters.length;
    for (let i = 0; i < Math.max(n, this.views.length); i++) {
      const f = frame.fighters[i];
      const want = f && f.active !== false;
      const l = f?.loadout;
      const key =
        want && l
          ? `${l.cls}:${l.armor}:${l.tint ?? i}:${l.enemy ?? ""}:${l.armorMythic ?? ""}:${f.spawn ?? 0}:${preferredKind(this.assets, l)}`
          : "";
      if (key === this.viewKeys[i]) continue;
      this.views[i]?.dispose();
      this.views[i] =
        want && f
          ? makeFighterView(this.world.scene, this.world.shadows, f, tintOf(f.loadout, i), this.assets)
          : undefined;
      this.viewKeys[i] = key;
    }
    this.views.length = n;
    this.viewKeys.length = n;
  }

  /** Online opponents' names over their heads (not your own), from the server's player list. */
  private nameplates(game: GameMode, frame: RenderFrame) {
    const out: { id: number; x: number; y: number; name: string; staff: boolean; sub: string }[] = [];
    for (const p of game.plates?.() ?? []) {
      const pose = frame.poses[p.slot];
      if (p.slot === frame.localId || !pose) continue;
      const at = this.project(pose.x, 2.35, pose.z);
      if (!at) continue;
      const sub = p.character ? `${p.character}${p.level ? ` · Lv ${p.level}` : ""}` : "";
      out.push({ id: p.slot, x: at.x, y: at.y, name: p.name, staff: p.role !== "player", sub });
    }
    return out;
  }

  private project(x: number, y: number, z: number): { x: number; y: number } | null {
    const scene = this.world.scene;
    const cam = this.rig.camera;
    const w = this.engine.getRenderWidth();
    const h = this.engine.getRenderHeight();
    const p = Vector3.Project(
      new Vector3(x, y, z),
      Matrix.Identity(),
      scene.getTransformMatrix(),
      cam.viewport.toGlobal(w, h),
    );
    if (p.z < 0 || p.z > 1) return null;
    const scale = this.engine.getHardwareScalingLevel();
    return { x: p.x * scale, y: p.y * scale };
  }

  private loop(): void {
    const dtMs = this.engine.getDeltaTime();
    const dt = Math.min(0.1, dtMs / 1000);
    // The sim catches up further than visuals do (up to MAX_CATCHUP_TICKS), so a slow software renderer at a few
    // fps still plays in real time instead of slow motion. Visual dt stays clamped for smooth animation.
    const simDt = Math.min(MAX_CATCHUP_TICKS * TICK_DT, dtMs / 1000);
    this.frameTimes.push(dtMs);
    if (this.frameTimes.length > 240) this.frameTimes.shift();

    const snap = this.input.frame(dt);
    const demo = this.demo !== null;
    if (snap.pausePressed && this.game && !demo) this.callbacks.onPause();

    const game = this.game;
    if (game && !this.paused) {
      this.acc += simDt * (game.timeScale?.() ?? 1);
      let ticks = 0;
      while (this.acc >= TICK_DT && ticks < MAX_CATCHUP_TICKS) {
        this.acc -= TICK_DT;
        ticks++;
        this.tickCount++;
        const buttons = demo ? 0 : this.input.consumeTickButtons(snap.buttons);
        const input = makeInput(++this.seq, {
          moveX: demo ? 0 : snap.moveX,
          moveY: demo ? 0 : snap.moveY,
          cameraYaw: this.rig.yaw,
          buttons: demo ? buttons : buttons | BTN.AIM,
          swap: demo ? 0 : this.input.consumeTickSwap(snap.swap),
        });
        game.tick(input);
      }
      if (ticks === MAX_CATCHUP_TICKS) this.acc = 0;
    }

    const frame = game ? game.frame(this.acc / TICK_DT) : null;
    if (frame && !this.lastFrame && !demo) {
      // First frame of a match (online matches start once the opponent arrives).
      const me = frame.poses[frame.localId];
      if (me) this.rig.snapBehind(me.face);
    }
    this.lastFrame = frame;
    const wantHud = !!frame && !demo;
    if (this.hudShown !== wantHud) {
      this.hudShown = wantHud;
      this.hud.setVisible(wantHud);
    }
    if (frame && game) {
      this.ensureViews(frame);
      for (let i = 0; i < this.views.length; i++) {
        const v = this.views[i];
        const f = frame.fighters[i];
        const pose = frame.poses[i];
        if (v && f && pose) v.update(dt, f, pose);
      }
      this.fx.syncProjectiles(frame.projectiles);
      this.fx.syncBeams(frame.fighters, frame.poses, (id, hand) => this.views[id]?.handPosition(hand) ?? null);
      for (const e of game.drainEvents()) this.onEvent(e, frame);

      if (demo) {
        this.cinematic(dt, frame);
        if (frame.match.phase === "matchEnd" && this.demo) {
          const make = this.demo.make;
          for (const v of this.views) v?.dispose();
          this.views = [];
          this.viewKeys = [];
          game.dispose();
          this.fx.dispose();
          this.begin(make());
        }
      } else {
        const me = frame.fighters[frame.localId];
        const myPose = frame.poses[frame.localId];
        const h = frame.horde;
        // Horde: the foe bar tracks the boss (if any); duels: the opponent.
        const foe = h
          ? h.bossId >= 0
            ? frame.fighters[h.bossId]
            : undefined
          : frame.fighters.find((f) => f.id !== frame.localId);
        if (h) this.hordeHud(frame);
        if (me && myPose) {
          const lockedFighter = me.lockTarget >= 0 ? frame.fighters[me.lockTarget] : undefined;
          const locked = lockedFighter && lockedFighter.hp > 0 ? (frame.poses[me.lockTarget] ?? null) : null;
          this.rig.update(dt, myPose, locked, this.paused ? 0 : snap.lookX, this.paused ? 0 : snap.lookY);
          const foePlate = !h && foe ? game.plates?.().find((p) => p.slot === foe.id) : undefined;
          this.hud.setFoePlate(foePlate ? { name: foePlate.name, staff: foePlate.role !== "player" } : null);
          // Loudmouth's flaw: the opponent sees your resource meter.
          this.hud.update(
            dt,
            me,
            foe,
            frame.match,
            game.showFoeResource || foe?.loadout.trait === "loudmouth",
            frame.tick ?? 0,
          );
          this.hud.setReticle(locked ? this.project(locked.x, 1.3, locked.z) : null);
          // Free aim: the crosshair stays fixed at screen center, where the camera (and so the fighter) aims.
          this.hud.setCrosshair(!locked && me.hp > 0);
        }
        this.hud.setNameplates(this.nameplates(game, frame));
        // The Bard's backing track plays whenever a Bard is in the fight, locked to the sim's beat.
        const bard = frame.fighters.some((f) => f.loadout.cls === "bard");
        const live = !this.paused && frame.match.phase !== "matchEnd";
        audio.syncMusic(bard && live ? ((frame.tick ?? 0) + this.acc / TICK_DT) * TICK_DT : null);
        this.phaseAnnouncements(frame);
      }
    } else if (this.preview) {
      audio.syncMusic(null);
      this.updatePreview(dt);
    } else {
      // Idle orbit behind the menu.
      this.rig.update(dt, { x: 0, z: 0, face: performance.now() / 9000 }, null, dt * 0.08, 0);
    }
    this.fx.update(dt);
    this.world.update(dt);
    this.world.scene.render();
  }

  private hordeHud(frame: RenderFrame): void {
    const h = frame.horde;
    if (!h) return;
    if (h.phase !== this.lastHordePhase) {
      this.lastHordePhase = h.phase;
      if (h.phase === "blessing" && document.pointerLockElement) document.exitPointerLock();
    }
    const alive = frame.fighters.filter((f) => f.team === 1 && f.active && f.hp > 0).length;
    this.hud.setHorde(h, alive + h.toSpawn, (n) => {
      this.input.setVirtual({ swap: n });
      window.setTimeout(() => this.input.clearVirtual(), 150);
    });
  }

  /** Give the mouse back as soon as a match is decided, so the results screen is clickable. */
  private releaseMouse(): void {
    this.input.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private phaseAnnouncements(frame: RenderFrame): void {
    const m = frame.match;
    if (frame.horde) {
      if (m.phase === "matchEnd" && !this.matchEndFired) {
        this.matchEndFired = true;
        this.releaseMouse();
        this.hud.announce(`The horde wins. You reached wave ${frame.horde.wave}.`, 3);
        audio.play("defeat");
        window.setTimeout(() => this.callbacks.onMatchEnd(1, frame.localId), 1800);
      }
      return;
    }
    const key = `${m.phase}:${m.round}`;
    if (key === this.lastPhase) return;
    this.lastPhase = key;
    const localId = frame.localId;
    if (m.phase === "countdown") {
      this.hud.announce(m.round === 1 ? "Round 1. Try not to die." : `Round ${m.round}`, 2.2);
      audio.play("roundStart");
    }
    if (m.phase === "fighting") {
      this.hud.announce("Fight", 0.9);
      audio.play("fight");
      this.world.cheer(0.5);
      audio.play("crowd", { gain: 0.5 });
    }
    if (m.phase === "roundEnd") {
      const w = m.roundWinner;
      const line = ROUND_WIN_LINES[m.round % ROUND_WIN_LINES.length] ?? "";
      this.hud.announce(w === 2 ? "Draw. Everyone loses." : w === localId ? `Round won. ${line}` : "Round lost.", 2.5);
      audio.play(w === localId ? "roundWon" : "roundLost");
    }
    if (m.phase === "matchEnd" && !this.matchEndFired) {
      this.matchEndFired = true;
      this.releaseMouse();
      const winner = m.matchWinner;
      const cls = frame.fighters[winner]?.loadout.cls;
      this.hud.announce(winner === localId ? "Victory" : `Defeat. The ${cls ? CLASSES[cls].name : "foe"} wins`, 3);
      audio.play(winner === localId ? "victory" : "defeat");
      this.world.cheer(1);
      audio.play("crowd", { gain: 1 });
      window.setTimeout(() => this.callbacks.onMatchEnd(winner, localId), 1500);
    }
  }

  private poseOf(frame: RenderFrame, id: number): Pose | undefined {
    return frame.poses[id];
  }

  private onEvent(e: SimEvent, frame: RenderFrame): void {
    this.fx.onEvent(e);
    if (this.demo) return; // keep menus clean: no popups or sounds from the attract-mode demo
    this.sound(e, frame);
    this.crowdReacts(e, frame);
    switch (e.type) {
      case "hit": {
        const tp = this.poseOf(frame, e.target);
        const pos = tp ? this.project(tp.x, 2.3, tp.z) : null;
        if (pos) this.popups.roll(pos.x, pos.y, e.roll, e.damage, e.blocked);
        // Lucky's flaw: the (cosmetic) fumble animation plays 3× as often (rolls 1–3).
        const lucky = frame.fighters[e.attacker]?.loadout.trait === "lucky";
        if (e.fumble || (lucky && !e.crit && e.roll <= 3)) this.views[e.attacker]?.playFumble();
        this.views[e.target]?.flinch();
        if (e.crit) this.rig.addShake(e.target === frame.localId ? 0.35 : 0.2);
        else if (e.target === frame.localId) this.rig.addShake(0.08);
        break;
      }
      case "parry": {
        const p = this.poseOf(frame, e.target);
        const pos = p ? this.project(p.x, 2.4, p.z) : null;
        if (pos) this.popups.parry(pos.x, pos.y);
        break;
      }
      case "onBeat":
      case "mockery":
      case "anthem":
      case "smite":
      case "layOnHands":
      case "sneak":
      case "smoke": {
        const who = e.type === "mockery" || e.type === "smite" || e.type === "sneak" ? e.target : e.fighter;
        if (e.type === "onBeat" && e.fighter !== frame.localId) break;
        const p = this.poseOf(frame, who);
        const pos = p ? this.project(p.x, 2.7, p.z) : null;
        const text =
          e.type === "onBeat"
            ? `On beat · ${e.insp}`
            : e.type === "mockery"
              ? e.interrupted
                ? "Mocked, interrupted"
                : "Mocked"
              : e.type === "anthem"
                ? "Anthem"
                : e.type === "smite"
                  ? `Smite +${e.damage}`
                  : e.type === "layOnHands"
                    ? `+${Math.round(e.amount)} HP (Lay on Hands)`
                    : e.type === "sneak"
                      ? "Sneak attack"
                      : "Poof";
        if (pos) this.popups.text(pos.x, pos.y, text, e.type === "layOnHands" ? "heal" : "rage");
        break;
      }
      case "waveStart": {
        const boss = e.boss ? ENEMIES[e.boss].name : null;
        this.hud.announce(boss ? `Wave ${e.wave}: ${boss}` : `Wave ${e.wave}`, 2);
        if (e.boss) this.rig.addShake(0.25);
        break;
      }
      case "waveCleared":
        this.hud.announce(`Wave ${e.wave} cleared`, 1.6);
        break;
      case "blessing":
        this.hud.announce(`Blessed: ${BLESSINGS[e.id].name}`, 1.6);
        break;
      case "drop":
        this.hud.announce(`+${e.count} ${e.material === "dragonscale" ? "Dragonscale" : e.material}`, 2.2);
        break;
      case "heal": {
        const p = this.poseOf(frame, e.fighter);
        const pos = p ? this.project(p.x, 2.4, p.z) : null;
        if (pos && e.amount >= 1) this.popups.text(pos.x, pos.y, `+${Math.round(e.amount)} HP`, "heal");
        break;
      }
      case "taunt": {
        const p = this.poseOf(frame, e.fighter);
        const pos = p ? this.project(p.x, 2.6, p.z) : null;
        const line = TAUNT_LINES[Math.floor(Math.random() * TAUNT_LINES.length)] ?? "";
        if (pos)
          this.popups.text(pos.x, pos.y, e.stamina > 0 ? `${line} (+${Math.round(e.stamina)} STA)` : line, "taunt");
        break;
      }
      case "guardBreak":
      case "evade":
      case "rage":
      case "metamagic":
      case "reload": {
        const id = e.type === "guardBreak" || e.type === "evade" ? e.target : e.fighter;
        const p = this.poseOf(frame, id);
        const pos = p ? this.project(p.x, 2.5, p.z) : null;
        const text =
          e.type === "guardBreak"
            ? "Guard broken"
            : e.type === "evade"
              ? "Dodged"
              : e.type === "rage"
                ? "Raaagh"
                : e.type === "reload"
                  ? "Reloading…"
                  : e.meta === "none"
                    ? "Metamagic off"
                    : `${e.meta.charAt(0).toUpperCase()}${e.meta.slice(1)} armed`;
        if (pos && (e.type !== "metamagic" || id === frame.localId)) this.popups.text(pos.x, pos.y, text, e.type);
        break;
      }
      default:
        break;
    }
  }

  /** The stands react to big moments: crits, knockouts, guard breaks, smites, boss waves. */
  private crowdReacts(e: SimEvent, frame: RenderFrame): void {
    const amount =
      e.type === "hit"
        ? e.crit
          ? 0.55
          : e.fumble
            ? 0.3
            : 0.06
        : e.type === "ko"
          ? frame.horde && e.fighter !== frame.localId
            ? 0.12
            : 0.9
          : e.type === "guardBreak" || e.type === "smite" || e.type === "sneak"
            ? 0.4
            : e.type === "parry"
              ? 0.25
              : e.type === "waveStart" && e.boss
                ? 0.7
                : e.type === "waveCleared"
                  ? 0.5
                  : 0;
    if (!amount) return;
    this.world.cheer(amount);
    if (amount >= 0.25) audio.play("crowd", { gain: Math.min(1, 0.35 + amount * 0.7) });
  }

  /** Stereo position of a fighter on screen, -1..1. */
  private panOf(frame: RenderFrame, id: number): number {
    const p = this.poseOf(frame, id);
    const pos = p ? this.project(p.x, 1.2, p.z) : null;
    const w = window.innerWidth || 1;
    return pos ? Math.max(-1, Math.min(1, ((pos.x / w) * 2 - 1) * 0.8)) : 0;
  }

  private sound(e: SimEvent, frame: RenderFrame): void {
    const local = frame.localId;
    const at = (id: number, cue: Cue, gain = 1) =>
      audio.play(cue, { pan: id === local ? 0 : this.panOf(frame, id), gain });
    // In a horde, enemies trading blows with nobody in particular sit a little lower in the mix.
    const near = (a: number, b = a) => (a === local || b === local ? 1 : frame.horde ? 0.6 : 0.9);
    switch (e.type) {
      case "hit": {
        const g = near(e.attacker, e.target);
        if (e.fumble) at(e.attacker, "fumble", g);
        else at(e.target, e.crit ? "crit" : e.blocked ? "hitBlocked" : "hit", g);
        break;
      }
      case "parry":
        at(e.target, "parry");
        break;
      case "evade":
        at(e.target, "evade", near(e.target));
        break;
      case "dodge":
        at(e.fighter, "dodge", near(e.fighter));
        break;
      case "stagger":
        at(e.target, "stagger", near(e.target));
        break;
      case "guardBreak":
        at(e.target, "guardBreak");
        break;
      case "ko":
        at(e.fighter, "ko", near(e.fighter));
        break;
      case "swing": {
        // Ranged wind-ups get an audible tell so they can be parried by ear as well as by eye.
        const it = ITEMS[e.item];
        const act = e.heavy ? it.hold : it.tap;
        const ranged =
          act.kind === "projectile" || act.kind === "hitscan" || act.kind === "fan" || act.kind === "scatter";
        // Guns and bows creak/click; spells and chords hum up.
        const tell = it.category === "contraption" || e.item === "boneBow" ? "cock" : "charge";
        if (ranged) at(e.fighter, tell, near(e.fighter));
        else at(e.fighter, e.heavy ? "swingHeavy" : "swingLight", near(e.fighter) * 0.9);
        break;
      }
      case "fire": {
        const cue: Cue =
          e.item === "pistol" || e.item === "arquebus" || e.item === "repeater"
            ? "pistol"
            : e.item === "blunderbuss"
              ? "blast"
              : e.item === "boneBow"
                ? "bow"
                : e.item === "dragonBreath"
                  ? "breath"
                  : "spell";
        at(e.fighter, cue, near(e.fighter));
        break;
      }
      case "reload":
        if (e.fighter === local) at(e.fighter, "reload");
        break;
      case "rage":
        at(e.fighter, "rage");
        break;
      case "metamagic":
        if (e.fighter === local) at(e.fighter, "metamagic");
        break;
      case "smiteArmed":
        if (e.fighter === local && e.armed) at(e.fighter, "metamagic");
        break;
      case "onBeat":
        if (e.fighter === local) at(e.fighter, "onBeat");
        break;
      case "mockery":
        at(e.fighter, "mockery");
        break;
      case "anthem":
        at(e.fighter, "anthem");
        break;
      case "smite":
        at(e.target, "smite");
        break;
      case "layOnHands":
        at(e.fighter, "heal");
        break;
      case "heal":
        if (e.amount >= 1 && e.fighter === local) at(e.fighter, "heal", 0.7);
        break;
      case "smoke":
        at(e.fighter, "smoke");
        break;
      case "sneak":
        at(e.target, "sneak");
        break;
      case "shockwave":
        at(e.fighter, "shockwave");
        break;
      case "taunt":
        at(e.fighter, "taunt");
        break;
      case "explode":
        at(e.fighter, "blast", 1);
        this.rig.addShake(0.2);
        break;
      case "waveStart":
        audio.play(e.boss ? "bossWave" : "waveStart");
        break;
      case "waveCleared":
        audio.play("waveCleared");
        break;
      case "drop":
        audio.play("drop");
        break;
      case "blessing":
        audio.play("blessing");
        break;
      default:
        break;
    }
  }

  fps(): number {
    if (this.frameTimes.length < 10) return 0;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    return 1000 / avg;
  }
}

import tall from "./tall.json" with { type: "json" };
import wide from "./wide.json" with { type: "json" };

/**
 * The marble machine. The picture behind it is a photo, rendered in Blender.
 * Marbles, gates, lamps and shadows are drawn on top, in the same light.
 */
export type Colour = "white" | "blue" | "red";
type Form = {
  /** Units: a tenth of the width of a column. The ground of the glasses is 0. */
  pitch: number;
  wide: number;
  side: number;
  low: number;
  high: number;
  /** Height at x = 0, rise for each unit, and where it ends. */
  track: number[];
  gap: number;
  r: number;
  /** Width, depth and height of a glass. */
  beaker: number[];
  at: number[];
  lamp: number[];
  inlet: number;
  back: number;
  sun: { azimuth: number; height: number };
};

type Marble = {
  /** The glass in which it ends. */
  goal: number;
  colour: Colour;
  state: "pipe" | "track" | "air";
  x: number;
  z: number;
  /** Where it was one step ago. The difference is its speed. */
  px: number;
  pz: number;
  speed: number;
  turned: boolean;
  /** How often it may still roll off another one, before it stays where it is. */
  rolls: number;
  onLand?: () => void;
};

const GRAVITY = 26;
const STEP = 1 / 120;
const GLASS = 0.045;
const GROUND = 0.09;
const ROLLS = 260;

const load = (name: string) => {
  const image = new Image();
  image.src = `./machine/${name}`;
  return image;
};

export class Machine {
  private form: Form = wide;
  private readonly pen: CanvasRenderingContext2D;
  private marbles: Marble[] = [];
  private queue: { goal: number; colour: Colour }[] = [];
  /** Marbles that fall out at the bottom before the next attack. */
  private leaving: Marble[] = [];
  private gates = new Array<number>(6).fill(0);
  private glow = new Array<number>(6).fill(0);
  private wait = 0;
  private last = 0;
  private rest = 0;
  private scale = 100;
  private left = 0;
  private bottom = 0;
  private frame = 0;
  private readonly sprites = {
    white: load("white.webp"),
    red: load("red.webp"),
    blue: load("blue.webp"),
  };
  private readonly flap = {
    wide: load("wide-flap.webp"),
    tall: load("tall-flap.webp"),
  };
  private readonly shadow: HTMLCanvasElement;
  counts = new Array<number>(6).fill(0);
  onCount: (glass: number) => void = () => {};
  onSound: (kind: "land" | "glass", strength: number) => void = () => {};
  onPlace: (places: { x: number; y: number }[], pitch: number) => void =
    () => {};
  readonly still = window.matchMedia("(prefers-reduced-motion: reduce)");

  private readonly stage: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly photo: HTMLElement;
  private readonly glass: HTMLElement;
  private readonly edges: HTMLElement[];

  constructor(
    stage: HTMLElement,
    canvas: HTMLCanvasElement,
    photo: HTMLElement,
    glass: HTMLElement,
  ) {
    this.stage = stage;
    this.canvas = canvas;
    this.photo = photo;
    this.glass = glass;
    this.edges = ["left", "right", "top"].map((side) => {
      const edge = document.createElement("div");
      edge.className = `edge ${side}`;
      photo.before(edge);
      return edge;
    });
    this.pen = canvas.getContext("2d")!;
    this.shadow = this.softDisc();
    new ResizeObserver(() => this.fit()).observe(stage);
    this.fit();
  }

  /** The whole machine fits into the stage, and the wall goes on around it. */
  private fit() {
    const { clientWidth: width, clientHeight: height } = this.stage;
    if (!width || !height) return;
    const form: Form = width < 640 ? tall : wide;
    if (form !== this.form) {
      this.form = form;
      this.marbles = [];
      this.leaving = [];
    }
    const { wide: units, side, low, high, track, lamp } = form;
    const needed = Math.max(track[0]!, lamp[0]!) + 0.55 - low;
    this.scale = Math.min(width / units, height / needed);
    this.left = (width - units * this.scale) / 2;
    this.bottom = height + low * this.scale;
    const density = Math.min(3, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * density);
    this.canvas.height = Math.round(height * density);
    this.pen.setTransform(density, 0, 0, density, 0, 0);

    const name = form === tall ? "tall" : "wide";
    for (const picture of [this.photo, this.glass]) {
      Object.assign(picture.style, {
        width: `${(units + side * 2) * this.scale}px`,
        height: `${(high - low) * this.scale}px`,
        left: `${this.left - side * this.scale}px`,
        top: `${height - (high - low) * this.scale}px`,
      });
      picture.dataset["form"] = name;
    }
    // Where the photo ends, its last column or its first row goes on.
    const { left, top, width: across, height: down } = this.photo.style;
    for (const edge of this.edges) {
      const isTop = edge.classList.contains("top");
      Object.assign(edge.style, {
        width: isTop ? across : `${Math.max(0, parseFloat(left) + 1)}px`,
        height: isTop ? `${Math.max(0, parseFloat(top) + 1)}px` : down,
        top: isTop ? 0 : top,
      });
      if (isTop) edge.style.left = left;
      edge.dataset["form"] = name;
    }
    this.onPlace(
      form.at.map((x) => ({ x: this.x(x), y: this.y(-0.2) })),
      form.pitch * this.scale,
    );
    this.ask();
  }

  private x = (x: number) => this.left + x * this.scale;
  private y = (z: number) => this.bottom - z * this.scale;
  private groundAt = (x: number) =>
    this.form.track[0]! + this.form.track[1]! * x;

  /** One more request. It waits until the marble before it has gone. */
  add(goal: number, colour: Colour) {
    if (this.still.matches) {
      this.count(goal);
      this.drop(goal, colour);
      return;
    }
    this.queue.push({ goal, colour });
    this.ask();
  }

  /** Opens all glasses. */
  empty() {
    this.queue = [];
    this.counts.fill(0);
    this.counts.forEach((_, glass) => this.onCount(glass));
    if (this.still.matches) this.marbles = [];
    this.leaving = this.marbles.map((marble) => ({
      ...marble,
      px: marble.x,
      pz: marble.z,
    }));
    this.marbles = [];
    this.ask();
  }

  get busy() {
    return (
      this.queue.length > 0 || this.marbles.some(({ state }) => state !== "air")
    );
  }

  private count(glass: number) {
    this.counts[glass]! += 1;
    this.onCount(glass);
  }

  /** Without movement, marbles lie in rows right away. */
  private drop(goal: number, colour: Colour) {
    const { r, beaker, at } = this.form;
    const across = Math.floor((beaker[0]! - GLASS * 2) / (r * 2));
    const i = this.counts[goal]! - 1;
    const row = Math.floor(i / across);
    const x = at[goal]! - (across - 1) * r + (i % across) * r * 2;
    const z = GROUND + r + row * r * 1.9;
    this.marbles.push({
      goal,
      colour,
      state: "air",
      x,
      z,
      px: x,
      pz: z,
      speed: 0,
      turned: true,
      rolls: 0,
    });
    this.ask();
  }

  private ask() {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = 0;
    const passed = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;
    this.rest += passed;
    let moves = false;
    while (this.rest >= STEP) {
      this.rest -= STEP;
      moves = this.step() || moves;
    }
    this.draw();
    if (moves || this.queue.length || passed === 0) this.ask();
    else this.last = 0;
  };

  /** One 120th of a second. Says whether anything still moves. */
  private step(): boolean {
    const { r, at, track, inlet, gap } = this.form;
    let moves = false;

    this.wait -= STEP;
    const next = this.queue[0];
    // Several can be in the pipe, as long as there is no jam below it.
    const free = this.marbles.every(
      ({ state, x, speed }) =>
        state !== "track" || x > inlet + r * 2.1 || speed > 2,
    );
    if (next && this.wait <= 0 && free) {
      this.queue.shift();
      // The longer the line, the faster it runs.
      this.wait = Math.max(0.06, 0.11 - this.queue.length * 0.001);
      const z = this.groundAt(inlet) + 0.62;
      this.marbles.push({
        ...next,
        colour: "white",
        state: "pipe",
        x: inlet + (Math.random() - 0.5) * 0.03,
        z,
        px: inlet,
        pz: z,
        speed: 0,
        turned: false,
        rolls: ROLLS,
        onLand: () => {},
      });
      const added = this.marbles.at(-1)!;
      const { colour, goal } = next;
      added.onLand = () => {
        added.colour = colour;
        this.count(goal);
      };
    }

    // On the track, from the first to the last, each keeps its distance.
    const rolling = this.marbles
      .filter(({ state }) => state !== "air")
      .sort((a, b) => b.x - a.x);
    let ahead = Infinity;
    for (const marble of rolling) {
      moves = true;
      if (marble.state === "pipe") {
        marble.speed += GRAVITY * STEP;
        marble.z -= marble.speed * STEP;
        const ground = this.groundAt(marble.x) + r;
        if (marble.z <= ground) {
          marble.z = ground;
          marble.state = "track";
          // The track turns the fall into speed.
          marble.speed = 2.9;
          this.onSound("land", 0.3);
        }
        continue;
      }
      marble.speed = Math.min(5.2, marble.speed + 2.3 * STEP);
      const wanted = marble.x + marble.speed * STEP;
      marble.x = Math.min(wanted, Math.max(marble.x, ahead - r * 2.04));
      if (marble.x < wanted) marble.speed *= 0.96;
      marble.z = this.groundAt(marble.x) + r;
      ahead = marble.x;

      const gate = at[marble.goal]!;
      const isLast = marble.goal === at.length - 1;
      const edge = isLast ? track[2]! : gate - gap * 0.18;
      if (marble.x >= edge) {
        marble.state = "air";
        // It keeps some of its speed, so that it does not fall like a stone.
        const drift = isLast
          ? 1.5 + Math.random() * 0.5
          : 0.25 + Math.random() * 0.5;
        marble.px = marble.x - drift * STEP;
        marble.pz = marble.z;
        marble.onLand?.();
        this.gates[marble.goal] = 1;
        this.glow[marble.goal] = 1;
      }
    }

    for (let glass = 0; glass < at.length; glass++) {
      const inside = this.marbles.filter(
        ({ state, goal }) => state === "air" && goal === glass,
      );
      if (inside.length && this.settle(inside, at[glass]!)) moves = true;
      if (this.gates[glass]! > 0) {
        this.gates[glass] = Math.max(0, this.gates[glass]! - STEP * 4.2);
        moves = true;
      }
      if (this.glow[glass]! > 0.004) {
        this.glow[glass]! *= 0.985;
        moves = true;
      }
    }

    for (const marble of this.leaving) {
      marble.speed += GRAVITY * STEP;
      marble.z -= marble.speed * STEP;
    }
    this.leaving = this.leaving.filter(({ z }) => z > -r);
    return moves || this.leaving.length > 0;
  }

  /** Marbles in one glass push each other away until none lies in another. */
  private settle(marbles: Marble[], middle: number): boolean {
    const { r, beaker } = this.form;
    const wall = beaker[0]! / 2 - GLASS - r;
    const rim = beaker[2]!;
    let moves = false;

    for (const marble of marbles) {
      const vx = (marble.x - marble.px) * 0.996;
      const vz = (marble.z - marble.pz) * 0.999;
      marble.px = marble.x;
      marble.pz = marble.z;
      if (Math.abs(vx) + Math.abs(vz) > 0.00035 || marble.speed) moves = true;
      marble.x += vx;
      marble.z += vz - GRAVITY * STEP * STEP;
      marble.speed = 0;
    }
    marbles.sort((a, b) => a.z - b.z);
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < marbles.length; i++) {
        const a = marbles[i]!;
        for (let j = i + 1; j < marbles.length; j++) {
          const b = marbles[j]!;
          const dz = b.z - a.z;
          if (dz > r * 2) break;
          const dx = b.x - a.x;
          const far = dx * dx + dz * dz;
          if (far >= r * r * 4 || far === 0) continue;
          const apart = Math.sqrt(far);
          // Nothing stays on top of something round. It rolls off, away from the wall.
          if (Math.abs(dx) < r * 0.9 && b.rolls > 0) {
            b.rolls -= 1;
            b.x += (b.x > middle ? -1 : 1) * r * 0.03;
          }
          const push = ((r * 2 - apart) / apart) * 0.5;
          a.x -= dx * push;
          a.z -= dz * push;
          b.x += dx * push;
          b.z += dz * push;
        }
        if (a.z < GROUND + r) {
          const hit = a.pz - a.z;
          if (round === 0 && hit > 0.02)
            this.onSound("glass", Math.min(1, hit * 9));
          a.z = GROUND + r;
          // A little of the fall comes back, and it does not slide for ever.
          a.pz = a.z - hit * -0.22;
          a.px += (a.x - a.px) * 0.05;
        }
        if (a.z < rim) {
          const off = a.x - middle;
          if (Math.abs(off) > wall) a.x = middle + Math.sign(off) * wall;
        }
      }
    }
    // What hardly moves lies still.
    for (const marble of marbles) {
      const dx = marble.x - marble.px;
      const dz = marble.z - marble.pz;
      if (dx * dx + dz * dz < 1.6e-7 && marble.z < rim) {
        marble.px = marble.x;
        marble.pz = marble.z;
      }
    }
    return moves;
  }

  private draw() {
    const { pen, form, scale } = this;
    const { r, at, lamp, gap, track, sun, back, inlet } = form;
    const { clientWidth: width, clientHeight: height } = this.stage;
    pen.clearRect(0, 0, width, height);

    // Shadows on the wall, away from the sun.
    const a = (sun.azimuth * Math.PI) / 180;
    const h = (sun.height * Math.PI) / 180;
    const sx = -Math.tan(a) * back;
    const sz = (-Math.tan(h) / Math.cos(a)) * back;
    pen.save();
    pen.beginPath();
    pen.rect(0, 0, width, this.y(0));
    pen.clip();
    const soft = r * 3.4;
    for (const { x, z, state } of this.marbles) {
      if (state === "pipe") continue;
      pen.globalAlpha = 0.34;
      this.stamp(this.shadow, x + sx, z + sz, soft);
    }
    pen.globalAlpha = 1;

    // Lamps, and their light on the wall.
    at.forEach((x, glass) => {
      const light = this.glow[glass]!;
      if (light < 0.01) return;
      const [px, py] = [this.x(x), this.y(lamp[glass]!)];
      const colour = glass === at.length - 1 ? "38, 88, 220" : "222, 44, 22";
      const wide = scale * 0.85;
      const halo = pen.createRadialGradient(px, py, 0, px, py, wide);
      halo.addColorStop(0, `rgba(${colour}, ${0.5 * light})`);
      halo.addColorStop(0.35, `rgba(${colour}, ${0.17 * light})`);
      halo.addColorStop(1, `rgba(${colour}, 0)`);
      pen.fillStyle = halo;
      pen.fillRect(px - wide, py - wide, wide * 2, wide * 2);
      pen.globalAlpha = Math.min(1, light * 1.6);
      this.stamp(
        this.sprites[glass === at.length - 1 ? "blue" : "red"],
        x,
        lamp[glass]!,
        0.244,
      );
      pen.globalAlpha = 1;
    });

    // Gates: closed, or hanging open for a moment.
    const slope = Math.atan(track[1]!);
    const flap = this.flap[form === tall ? "tall" : "wide"];
    const side = 0.7 * scale;
    for (let glass = 0; glass < at.length - 1; glass++) {
      const open = Math.min(1, this.gates[glass]! * 1.7);
      const x = at[glass]! - gap / 2;
      pen.save();
      pen.translate(this.x(x), this.y(this.groundAt(x)));
      pen.rotate(-slope + open * 1.25);
      if (flap.complete) {
        pen.drawImage(
          flap,
          (gap / 2) * scale - side / 2,
          -side / 2,
          side,
          side,
        );
      }
      pen.restore();
    }

    for (const marble of this.marbles) {
      const { x, z, state, colour } = marble;
      if (state === "pipe") {
        // It only shows below the end of the pipe.
        const lip = this.y(this.groundAt(inlet) + r * 2 + 0.3);
        pen.save();
        pen.beginPath();
        pen.rect(0, lip, width, height);
        pen.clip();
        this.stamp(this.sprites.white, x, z, r * 2);
        pen.restore();
      } else this.stamp(this.sprites[colour], x, z, r * 2);
    }
    pen.restore();

    if (this.leaving.length) {
      pen.save();
      pen.beginPath();
      pen.rect(0, 0, width, this.y(GROUND));
      pen.clip();
      for (const { x, z, colour } of this.leaving) {
        this.stamp(this.sprites[colour], x, z, r * 2);
      }
      pen.restore();
    }
  }

  private stamp(
    image: HTMLImageElement | HTMLCanvasElement,
    x: number,
    z: number,
    size: number,
  ) {
    if (image instanceof HTMLImageElement && !image.complete) return;
    // The photo of a marble has a small margin around it.
    const side =
      image === this.shadow ? size * this.scale : size * this.scale * 1.15;
    this.pen.drawImage(
      image,
      this.x(x) - side / 2,
      this.y(z) - side / 2,
      side,
      side,
    );
  }

  private softDisc() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const pen = canvas.getContext("2d")!;
    const light = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, "rgba(70, 82, 98, 1)");
    light.addColorStop(0.42, "rgba(70, 82, 98, .82)");
    light.addColorStop(0.66, "rgba(70, 82, 98, .26)");
    light.addColorStop(1, "rgba(70, 82, 98, 0)");
    pen.fillStyle = light;
    pen.fillRect(0, 0, 64, 64);
    return canvas;
  }
}

import {
  BackSide,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  NoColorSpace,
  PerspectiveCamera,
  Quaternion,
  RingGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import type { AtlasArc, AtlasModel, AtlasPin } from './atlasModel';
import { ATLAS_COLORS, hexToRgb } from './atlasTheme';
import {
  MAX_PITCH,
  angularDistance,
  liftedArc,
  orientationFacing,
  shortestYawDelta,
  toCartesian,
} from './globeGeo';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface GlobeSceneOptions {
  canvas: HTMLCanvasElement;
  reducedMotion: boolean;
  onHover?: (pinId: string | null) => void;
  /** `pointerType` lets a tap open a label where a click opens the trip. */
  onSelect?: (pinId: string, pointerType: string) => void;
  /**
   * Fires on every drawn frame with the tracked pin's position in CSS pixels,
   * or null while it is round the back. Lets a DOM label follow a pin without
   * React state changing sixty times a second.
   */
  onTrack?: (point: ScreenPoint | null) => void;
}

const CAMERA_FOV = 30;
/** Far enough that the tallest arc still clears the canvas edge at the limb. */
const CAMERA_DISTANCE = 5.2;

/** Radians per second. A full turn takes about three minutes. */
const DRIFT_SPEED = 0.035;
/** How long the globe holds still after someone lets go of it. */
const DRIFT_RESUME_MS = 2600;
const DRAG_SENSITIVITY = 0.0052;
/** Fraction of spin velocity kept per 60 Hz frame after release. */
const INERTIA_DECAY = 0.94;

const ENTRY_MS = 1700;
const FLY_MS = 1100;
const ARC_DRAW_MS = 950;
const ARC_STAGGER_MS = 110;
const PULSE_MS = 2600;

const PIN_RADIUS = 0.026;
const HIT_RADIUS_MOUSE = 16;
const HIT_RADIUS_TOUCH = 26;
/** A pin this close to the limb is foreshortened to a sliver; ignore it. */
const FACING_MIN = 0.12;

const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

const GLOBE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  void main() {
    vUv = uv;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * The texture is drawn in palette colours and written back unconverted, so
 * what reaches the screen is the hex that was painted. Shading multiplies a
 * bronze tint in rather than darkening toward grey: a lit sheet of paper, not
 * a planet. The light is fixed to the camera, so the lit side never rotates
 * away with the globe.
 */
const GLOBE_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uShade;
  varying vec2 vUv;
  varying vec3 vNormalView;
  void main() {
    vec3 base = texture2D(uMap, vUv).rgb;
    vec3 n = normalize(vNormalView);
    float lit = clamp(dot(n, normalize(vec3(-0.5, 0.6, 0.62))), 0.0, 1.0);
    float limb = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.6);
    float shadow = clamp((1.0 - lit) * 0.5 + limb * 0.42, 0.0, 1.0);
    gl_FragColor = vec4(mix(base, base * uShade, shadow), 1.0);
  }
`;

const ARC_VERTEX = /* glsl */ `
  uniform float uCameraDistance;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    // Distance in front of the globe's centre plane, in globe radii.
    vDepth = view.z + uCameraDistance;
    gl_Position = projectionMatrix * view;
  }
`;

/**
 * The tube's u runs along its length, which gives both the ink-in and the
 * dashes. Arcs fade out as they pass behind the globe: lifted off the surface,
 * a far-side arc would otherwise show past the limb as a stray loop.
 */
const ARC_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uProgress;
  uniform float uDashes;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    if (vUv.x > uProgress) discard;
    if (uDashes > 0.0 && fract(vUv.x * uDashes) > 0.56) discard;
    float alpha = smoothstep(-0.05, 0.3, vDepth);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

interface PinEntry {
  pin: AtlasPin;
  /** Unit vector in the globe's own frame. */
  local: Vector3;
  group: Group;
  pulse: Mesh | null;
}

interface ArcEntry {
  material: ShaderMaterial;
  mesh: Mesh;
  /** ms after the reveal starts that this arc begins to draw. */
  delay: number;
}

interface Tween {
  fromYaw: number;
  fromPitch: number;
  toYaw: number;
  toPitch: number;
  start: number;
  duration: number;
  ease: (t: number) => number;
}

/**
 * The atlas globe: a paper sphere, pins for trips, and arcs from home.
 *
 * Plain three rather than a React renderer: one scene, driven imperatively,
 * with nothing here that React needs to reconcile. The React component owns
 * the canvas and the labels and talks to this through a handful of methods.
 */
export class GlobeScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.1, 50);
  private readonly globe = new Group();
  private readonly sphereMaterial: ShaderMaterial;
  private readonly markers = new Group();
  private readonly arcsGroup = new Group();
  private texture: CanvasTexture | null = null;

  private pins: PinEntry[] = [];
  private arcs: ArcEntry[] = [];
  private trackedPinId: string | null = null;
  private hoveredPinId: string | null = null;

  private yaw = 0;
  private pitch = 0;
  private spin = 0;
  private tween: Tween | null = null;
  private revealStart: number | null = null;
  private revealed = false;
  private entered = false;

  private dragging = false;
  private dragMoved = 0;
  private pointerId: number | null = null;
  private lastPointer: ScreenPoint = { x: 0, y: 0 };
  private lastMoveAt = 0;
  private idleSince = 0;
  private pointerInside = false;

  private width = 1;
  private height = 1;
  private frame: number | null = null;
  private lastFrameAt = 0;
  private dirty = true;
  private running = false;
  private reducedMotion: boolean;
  private disposed = false;

  private readonly onHover?: GlobeSceneOptions['onHover'];
  private readonly onSelect?: GlobeSceneOptions['onSelect'];
  private readonly onTrack?: GlobeSceneOptions['onTrack'];

  private readonly scratch = new Vector3();

  constructor(options: GlobeSceneOptions) {
    this.canvas = options.canvas;
    this.reducedMotion = options.reducedMotion;
    this.onHover = options.onHover;
    this.onSelect = options.onSelect;
    this.onTrack = options.onTrack;

    // Throws when WebGL is unavailable; the caller treats that as "no globe".
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0);

    this.camera.position.set(0, 0, CAMERA_DISTANCE);

    this.sphereMaterial = new ShaderMaterial({
      vertexShader: GLOBE_VERTEX,
      fragmentShader: GLOBE_FRAGMENT,
      uniforms: {
        uMap: { value: null },
        uShade: { value: hexToRgb(ATLAS_COLORS.shade) },
      },
    });
    const sphere = new Mesh(new SphereGeometry(1, 96, 64), this.sphereMaterial);
    // Hidden until its texture arrives: an untextured sphere would flash black.
    sphere.visible = false;
    sphere.name = 'sphere';

    // A back-facing shell a hair larger than the globe leaves a one-pixel
    // outline round the silhouette, like the ruled edge of an engraving.
    const rim = new Mesh(
      new SphereGeometry(1.007, 64, 32),
      new MeshBasicMaterial({ color: ATLAS_COLORS.rim, side: BackSide }),
    );
    rim.visible = false;
    rim.name = 'rim';

    this.globe.add(rim, sphere, this.arcsGroup, this.markers);
    this.scene.add(this.globe);

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  /* ---------------------------------------------------------------- data */

  /** Dress the sphere. Safe to call again when the visited countries change. */
  setTexture(source: HTMLCanvasElement): void {
    if (this.disposed) return;
    this.texture?.dispose();
    const texture = new CanvasTexture(source);
    texture.colorSpace = NoColorSpace;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.texture = texture;
    this.sphereMaterial.uniforms.uMap.value = texture;
    this.globe.getObjectByName('sphere')!.visible = true;
    this.globe.getObjectByName('rim')!.visible = true;
    this.dirty = true;
  }

  setModel(model: AtlasModel): void {
    if (this.disposed) return;
    this.clearGroup(this.markers);
    this.clearGroup(this.arcsGroup);
    this.pins = [];
    this.arcs = [];

    model.arcs.forEach((arc, index) => this.addArc(arc, index, model.focusPinId));
    if (model.home) this.addHome(model.home);
    model.pins.forEach((pin) => this.addPin(pin, pin.id === model.focusPinId));

    if (this.hoveredPinId && !this.pins.some((p) => p.pin.id === this.hoveredPinId)) {
      this.hoveredPinId = null;
      this.onHover?.(null);
    }

    const focus = this.pins.find((p) => p.pin.id === model.focusPinId) ?? this.pins[0];
    if (!this.entered) {
      this.enter(focus?.pin ?? model.home ?? null);
    } else if (this.revealed) {
      // Data that arrives after the first reveal appears drawn, not replayed.
      this.arcs.forEach((arc) => {
        arc.material.uniforms.uProgress.value = 1;
      });
    }
    this.dirty = true;
  }

  /** Which pin `onTrack` reports. */
  track(pinId: string | null): void {
    this.trackedPinId = pinId;
    this.dirty = true;
  }

  /** Turn the globe to face a pin. */
  flyTo(pinId: string): void {
    const entry = this.pins.find((p) => p.pin.id === pinId);
    if (!entry) return;
    const target = orientationFacing(entry.pin);
    this.spin = 0;
    this.idleSince = performance.now();
    if (this.reducedMotion) {
      this.tween = null;
      this.yaw = target.yaw;
      this.pitch = target.pitch;
    } else {
      this.tween = {
        fromYaw: this.yaw,
        fromPitch: this.pitch,
        toYaw: this.yaw + shortestYawDelta(this.yaw, target.yaw),
        toPitch: target.pitch,
        start: performance.now(),
        duration: FLY_MS,
        ease: easeOutCubic,
      };
    }
    this.dirty = true;
  }

  /** Nudge the globe from the keyboard. */
  rotateBy(dYaw: number, dPitch: number): void {
    this.tween = null;
    this.spin = 0;
    this.yaw += dYaw;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + dPitch));
    this.idleSince = performance.now();
    this.dirty = true;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      this.finishMotion();
    }
    this.dirty = true;
  }

  /* ----------------------------------------------------------- lifecycle */

  resize(width: number, height: number, pixelRatio: number): void {
    if (this.disposed || width <= 0 || height <= 0) return;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(2, pixelRatio));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Begin drawing. Paired with `stop` so an off-screen globe costs nothing. */
  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.lastFrameAt = performance.now();
    this.dirty = true;
    this.frame = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
  }

  dispose(): void {
    this.stop();
    this.disposed = true;
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.scene.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const material = mesh.material as Material | Material[];
      (Array.isArray(material) ? material : [material]).forEach((m) => m.dispose());
    });
    this.texture?.dispose();
    this.renderer.dispose();
  }

  /* -------------------------------------------------------------- build */

  private clearGroup(group: Group): void {
    group.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      (mesh.material as Material).dispose();
    });
    group.clear();
  }

  /** A flat disc lying on the surface at `local`, `lift` above it. */
  private disc(
    geometry: BufferGeometry,
    color: string,
    local: Vector3,
    lift: number,
    transparent = false,
  ): Mesh {
    const mesh = new Mesh(
      geometry,
      new MeshBasicMaterial({ color, transparent, depthWrite: !transparent }),
    );
    mesh.position.copy(local).multiplyScalar(1 + lift);
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), local));
    return mesh;
  }

  private addPin(pin: AtlasPin, isFocus: boolean): void {
    const local = new Vector3(...toCartesian(pin));
    const group = new Group();
    // The trip that is next or now is marked by size and a pulse, not by
    // colour: sunset is spent on the page's one call to action, never here.
    const lead = isFocus && pin.status !== 'past';
    const ink = ATLAS_COLORS.bronze;
    const r = lead ? PIN_RADIUS * 1.25 : PIN_RADIUS;

    // Cream collar, so a pin stays legible on visited-country bronze.
    group.add(this.disc(new CircleGeometry(r * 1.5, 32), ATLAS_COLORS.cream, local, 0.004));

    if (pin.visited) {
      group.add(this.disc(new CircleGeometry(r, 32), ink, local, 0.006));
    } else {
      // Somewhere not yet been: an open ring, the outline of a pin to come.
      group.add(this.disc(new RingGeometry(r * 0.62, r, 32), ink, local, 0.006));
    }

    let pulse: Mesh | null = null;
    if (lead) {
      pulse = this.disc(new RingGeometry(r * 1.5, r * 1.75, 40), ATLAS_COLORS.bronze, local, 0.003, true);
      (pulse.material as MeshBasicMaterial).opacity = this.reducedMotion ? 0.35 : 0;
      group.add(pulse);
    }

    this.markers.add(group);
    this.pins.push({ pin, local, group, pulse });
  }

  private addHome(home: { lat: number; lng: number }): void {
    const local = new Vector3(...toCartesian(home));
    const r = PIN_RADIUS * 0.9;
    const group = new Group();
    group.add(this.disc(new CircleGeometry(r * 1.45, 32), ATLAS_COLORS.bronze, local, 0.004));
    group.add(this.disc(new CircleGeometry(r * 1.15, 32), ATLAS_COLORS.cream, local, 0.005));
    group.add(this.disc(new CircleGeometry(r * 0.5, 24), ATLAS_COLORS.bronze, local, 0.006));
    this.markers.add(group);
  }

  private addArc(arc: AtlasArc, index: number, focusPinId: string | null): void {
    const points = liftedArc(arc.from, arc.to);
    if (points.length < 3) return;

    const isFocus = arc.id === `arc:${focusPinId}` && arc.status !== 'past';
    // Routes already flown recede; the ones ahead take the full ink.
    const color = arc.status === 'past' ? ATLAS_COLORS.bronzeSoft : ATLAS_COLORS.bronze;
    const omega = angularDistance(arc.from, arc.to);

    const material = new ShaderMaterial({
      vertexShader: ARC_VERTEX,
      fragmentShader: ARC_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uCameraDistance: { value: CAMERA_DISTANCE },
        uColor: { value: hexToRgb(color) },
        uProgress: { value: this.reducedMotion || this.revealed ? 1 : 0 },
        // Planned legs are dashed: a line not yet travelled.
        uDashes: { value: arc.status === 'upcoming' ? Math.max(6, Math.round(omega * 16)) : 0 },
      },
    });

    const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)));
    const mesh = new Mesh(new TubeGeometry(curve, 72, isFocus ? 0.007 : 0.0046, 6, false), material);
    this.arcsGroup.add(mesh);
    this.arcs.push({ material, mesh, delay: Math.min(index * ARC_STAGGER_MS, 1400) });
  }

  /* ------------------------------------------------------------- motion */

  /** First appearance: turn into place while the arcs ink themselves in. */
  private enter(target: { lat: number; lng: number } | null): void {
    this.entered = true;
    const facing = target ? orientationFacing(target) : { yaw: -Math.PI / 2, pitch: 0.25 };
    const now = performance.now();
    this.idleSince = now;

    if (this.reducedMotion) {
      this.yaw = facing.yaw;
      this.pitch = facing.pitch;
      this.revealed = true;
      this.arcs.forEach((arc) => {
        arc.material.uniforms.uProgress.value = 1;
      });
      return;
    }

    this.yaw = facing.yaw - 1.1;
    this.pitch = facing.pitch * 0.4;
    this.tween = {
      fromYaw: this.yaw,
      fromPitch: this.pitch,
      toYaw: facing.yaw,
      toPitch: facing.pitch,
      start: now,
      duration: ENTRY_MS,
      ease: easeOutExpo,
    };
    this.revealStart = now + 350;
  }

  /** Jump every running animation to its end state. */
  private finishMotion(): void {
    if (this.tween) {
      this.yaw = this.tween.toYaw;
      this.pitch = this.tween.toPitch;
      this.tween = null;
    }
    this.spin = 0;
    this.revealStart = null;
    this.revealed = true;
    this.arcs.forEach((arc) => {
      arc.material.uniforms.uProgress.value = 1;
    });
    this.pins.forEach((entry) => {
      if (!entry.pulse) return;
      entry.pulse.scale.setScalar(1);
      (entry.pulse.material as MeshBasicMaterial).opacity = 0.35;
    });
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.tick);

    const dt = Math.min(64, now - this.lastFrameAt);
    this.lastFrameAt = now;
    if (this.advance(now, dt)) this.dirty = true;

    if (!this.dirty) return;
    this.dirty = false;

    this.globe.rotation.set(this.pitch, this.yaw, 0);
    this.renderer.render(this.scene, this.camera);
    this.reportTracked();
  };

  /** Step every animation; true when something moved and a redraw is due. */
  private advance(now: number, dt: number): boolean {
    let moved = false;

    if (this.tween) {
      const t = Math.min(1, (now - this.tween.start) / this.tween.duration);
      const e = this.tween.ease(t);
      this.yaw = this.tween.fromYaw + (this.tween.toYaw - this.tween.fromYaw) * e;
      this.pitch = this.tween.fromPitch + (this.tween.toPitch - this.tween.fromPitch) * e;
      if (t >= 1) {
        this.tween = null;
        this.idleSince = now;
      }
      moved = true;
    } else if (!this.dragging) {
      if (Math.abs(this.spin) > 0.00002) {
        this.yaw += this.spin * dt;
        this.spin *= INERTIA_DECAY ** (dt / 16.67);
        this.idleSince = now;
        moved = true;
      } else if (
        !this.reducedMotion &&
        !this.pointerInside &&
        now - this.idleSince > DRIFT_RESUME_MS
      ) {
        this.yaw += (DRIFT_SPEED * dt) / 1000;
        moved = true;
      }
    }

    if (this.revealStart !== null && now >= this.revealStart) {
      const elapsed = now - this.revealStart;
      let pending = false;
      this.arcs.forEach((arc) => {
        const t = Math.max(0, Math.min(1, (elapsed - arc.delay) / ARC_DRAW_MS));
        arc.material.uniforms.uProgress.value = easeOutCubic(t);
        if (t < 1) pending = true;
      });
      if (!pending) {
        this.revealStart = null;
        this.revealed = true;
      }
      moved = true;
    }

    if (!this.reducedMotion) {
      this.pins.forEach((entry) => {
        if (!entry.pulse) return;
        const t = (now % PULSE_MS) / PULSE_MS;
        entry.pulse.scale.setScalar(1 + t * 1.5);
        (entry.pulse.material as MeshBasicMaterial).opacity = 0.55 * (1 - t) ** 1.6;
        moved = true;
      });
    }

    return moved;
  }

  /* ---------------------------------------------------------- projection */

  /** A pin's place on the canvas in CSS pixels, plus how squarely it faces us. */
  private project(entry: PinEntry): ScreenPoint & { facing: number } {
    const world = this.scratch.copy(entry.local).applyEuler(this.globe.rotation);
    const toCamera = CAMERA_DISTANCE - world.z;
    // Facing: the surface normal against the direction to the camera.
    const facing =
      (world.x * -world.x + world.y * -world.y + world.z * toCamera) /
      Math.hypot(world.x, world.y, toCamera);
    world.project(this.camera);
    return {
      x: (world.x * 0.5 + 0.5) * this.width,
      y: (-world.y * 0.5 + 0.5) * this.height,
      facing,
    };
  }

  private reportTracked(): void {
    if (!this.onTrack) return;
    const entry = this.trackedPinId
      ? this.pins.find((p) => p.pin.id === this.trackedPinId)
      : undefined;
    if (!entry) {
      this.onTrack(null);
      return;
    }
    const point = this.project(entry);
    this.onTrack(point.facing > FACING_MIN ? { x: point.x, y: point.y } : null);
  }

  private pinAt(x: number, y: number, radius: number): PinEntry | null {
    let best: PinEntry | null = null;
    let bestDistance = radius;
    this.globe.rotation.set(this.pitch, this.yaw, 0);
    this.pins.forEach((entry) => {
      const point = this.project(entry);
      if (point.facing <= FACING_MIN) return;
      const distance = Math.hypot(point.x - x, point.y - y);
      if (distance < bestDistance) {
        best = entry;
        bestDistance = distance;
      }
    });
    return best;
  }

  /* ------------------------------------------------------------ pointer */

  private localPoint(event: PointerEvent): ScreenPoint {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private setHover(pinId: string | null): void {
    if (pinId === this.hoveredPinId) return;
    this.hoveredPinId = pinId;
    this.canvas.style.cursor = pinId ? 'pointer' : 'grab';
    this.onHover?.(pinId);
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.dragging = true;
    this.dragMoved = 0;
    this.pointerId = event.pointerId;
    this.pointerInside = true;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.lastMoveAt = performance.now();
    this.tween = null;
    this.spin = 0;
    this.canvas.setPointerCapture?.(event.pointerId);
    this.canvas.style.cursor = 'grabbing';
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    this.pointerInside = true;

    if (!this.dragging || event.pointerId !== this.pointerId) {
      if (event.pointerType === 'mouse') {
        const point = this.localPoint(event);
        this.setHover(this.pinAt(point.x, point.y, HIT_RADIUS_MOUSE)?.pin.id ?? null);
      }
      return;
    }

    const now = performance.now();
    const dx = event.clientX - this.lastPointer.x;
    const dy = event.clientY - this.lastPointer.y;
    const dt = Math.max(1, now - this.lastMoveAt);
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.lastMoveAt = now;
    this.dragMoved += Math.abs(dx) + Math.abs(dy);

    this.yaw += dx * DRAG_SENSITIVITY;
    // A finger owns the horizontal axis only; vertical swipes scroll the page
    // (touch-action: pan-y on the canvas), so the globe must not fight them.
    if (event.pointerType !== 'touch') {
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + dy * DRAG_SENSITIVITY));
    }
    this.spin = (dx * DRAG_SENSITIVITY) / dt;
    this.idleSince = now;
    this.dirty = true;
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    const wasDrag = this.dragMoved > 6;
    this.endDrag(event);

    if (wasDrag) {
      if (this.reducedMotion || performance.now() - this.lastMoveAt > 80) this.spin = 0;
      return;
    }

    this.spin = 0;
    const point = this.localPoint(event);
    const hit = this.pinAt(
      point.x,
      point.y,
      event.pointerType === 'touch' ? HIT_RADIUS_TOUCH : HIT_RADIUS_MOUSE,
    );
    if (hit) this.onSelect?.(hit.pin.id, event.pointerType);
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    this.spin = 0;
    this.endDrag(event);
  };

  private endDrag(event: PointerEvent): void {
    this.dragging = false;
    this.pointerId = null;
    this.idleSince = performance.now();
    this.canvas.releasePointerCapture?.(event.pointerId);
    this.canvas.style.cursor = this.hoveredPinId ? 'pointer' : 'grab';
    if (event.pointerType !== 'mouse') this.pointerInside = false;
  }

  private readonly handlePointerLeave = (): void => {
    this.pointerInside = false;
    this.idleSince = performance.now();
    if (!this.dragging) this.setHover(null);
  };

  private readonly handleContextLost = (event: Event): void => {
    // Without this the browser never offers the context back.
    event.preventDefault();
    this.stop();
  };

  private readonly handleContextRestored = (): void => {
    this.dirty = true;
    this.start();
  };
}

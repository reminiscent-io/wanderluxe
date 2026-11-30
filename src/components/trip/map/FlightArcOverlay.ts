import { Camera, Scene, WebGLRenderer } from 'three';
import { buildArcBuffers } from './flightArcGeometry';
import { createArcMesh, disposeArcMesh, styleArcMesh, type ArcMesh, type ArcStyle } from './flightArcMesh';
import type { LatLng } from './stopModel';

export interface FlightArcSpec extends ArcStyle {
  id: string;
  /** The leg's ground path, the same line the route layer draws. */
  path: LatLng[];
  distanceKm: number;
}

interface ArcEntry {
  mesh: ArcMesh;
  anchor: LatLng;
  /** Rebuild the geometry only when the leg itself changed, not its colour. */
  shape: string;
  opacity: number;
}

/** Below this tilt a lifted arc sits on top of its own ground line and only muddies it. */
const TILT_FADE_START = 6;
const TILT_FADE_END = 24;

const shapeKey = (spec: FlightArcSpec) =>
  `${spec.distanceKm.toFixed(1)}:${spec.path.length}:${spec.path[0]?.lat},${spec.path[0]?.lng}:${
    spec.path[spec.path.length - 1]?.lat
  },${spec.path[spec.path.length - 1]?.lng}`;

/**
 * Flight legs drawn as arcs that actually leave the ground, inside the map's
 * own WebGL context so they share its depth and move with its camera.
 *
 * Only meaningful on a vector map: the caller creates this once the map
 * reports VECTOR and drops it otherwise. Three renders into Google's context
 * and hands the GL state back after every frame; nothing here owns the canvas.
 */
export class FlightArcOverlay {
  private readonly overlay: google.maps.WebGLOverlayView;
  private readonly scene = new Scene();
  private readonly camera = new Camera();
  private renderer: WebGLRenderer | null = null;
  private arcs = new Map<string, ArcEntry>();
  /** Set if drawing ever throws, so a bad frame cannot repeat sixty times a second. */
  private broken = false;

  constructor(private readonly map: google.maps.Map) {
    const overlay = new google.maps.WebGLOverlayView();

    // Both must exist for the overlay to render, even when there is nothing to do.
    overlay.onAdd = () => {};
    overlay.onRemove = () => {};

    overlay.onContextRestored = ({ gl }) => {
      this.renderer = new WebGLRenderer({
        canvas: gl.canvas,
        context: gl,
        ...gl.getContextAttributes(),
      });
      // The map has already drawn this frame; clearing would erase it.
      this.renderer.autoClear = false;
    };

    overlay.onContextLost = () => {
      this.renderer?.dispose();
      this.renderer = null;
    };

    overlay.onDraw = ({ gl, transformer }) => {
      const renderer = this.renderer;
      if (!renderer || this.broken || this.arcs.size === 0) return;

      const tilt = this.map.getTilt?.() ?? 0;
      const fade = Math.max(0, Math.min(1, (tilt - TILT_FADE_START) / (TILT_FADE_END - TILT_FADE_START)));
      if (fade <= 0) return;

      try {
        const width = gl.drawingBufferWidth;
        const height = gl.drawingBufferHeight;
        const pixelRatio = window.devicePixelRatio || 1;

        this.arcs.forEach(({ mesh, anchor, opacity }) => {
          const uniforms = mesh.material.uniforms;
          uniforms.uMvp.value.fromArray(
            transformer.fromLatLngAltitude({ lat: anchor.lat, lng: anchor.lng, altitude: 0 }),
          );
          uniforms.uViewport.value.set(width, height);
          uniforms.uOpacity.value = opacity * fade;
          uniforms.uHalfWidth.value = (mesh.userData.width * pixelRatio) / 2;
        });

        // Three remembers the canvas size it was created with; the map resizes
        // its canvas without telling it.
        renderer.setViewport(0, 0, width, height);
        renderer.render(this.scene, this.camera);
      } catch (error) {
        this.broken = true;
        console.warn('3D flight arcs disabled:', error);
      } finally {
        // Always hand Google its GL state back, or the next map frame draws
        // with ours.
        renderer.resetState();
      }
    };

    overlay.setMap(map);
    this.overlay = overlay;
  }

  setArcs(specs: FlightArcSpec[]): void {
    const next = new Map<string, ArcEntry>();

    specs.forEach((spec) => {
      const shape = shapeKey(spec);
      const existing = this.arcs.get(spec.id);

      if (existing && existing.shape === shape) {
        styleArcMesh(existing.mesh, spec);
        existing.mesh.userData.width = spec.width;
        existing.opacity = spec.opacity;
        next.set(spec.id, existing);
        return;
      }

      const buffers = buildArcBuffers(spec.path, spec.distanceKm);
      if (!buffers) return;
      const mesh = createArcMesh(buffers, spec);
      mesh.userData.width = spec.width;
      this.scene.add(mesh);
      next.set(spec.id, { mesh, anchor: buffers.anchor, shape, opacity: spec.opacity });
    });

    this.arcs.forEach((entry, id) => {
      if (next.get(id) === entry) return;
      this.scene.remove(entry.mesh);
      disposeArcMesh(entry.mesh);
    });

    this.arcs = next;
    this.overlay.requestRedraw();
  }

  dispose(): void {
    this.arcs.forEach(({ mesh }) => {
      this.scene.remove(mesh);
      disposeArcMesh(mesh);
    });
    this.arcs.clear();
    this.overlay.setMap(null);
    // Not renderer.dispose(): the context is the map's, and it is still using it.
    this.renderer = null;
  }
}

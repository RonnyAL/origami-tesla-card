import * as THREE from 'three';
import type { AirflowDef } from '../pack';
import { assetUrl } from './assets';

/** Plays a pack-supplied opacity atlas on the original cabin surfaces. */
export class CabinAirflow {
  static async load(def: AirflowDef, base: string) {
    const texture = await new THREE.TextureLoader().loadAsync(assetUrl(def.atlas, base));
    if (texture.image.width % def.columns || texture.image.height % def.rows) {
      texture.dispose();
      throw new Error('Cabin airflow atlas dimensions do not match the frame grid');
    }
    texture.flipY = false;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    return new CabinAirflow(def, texture);
  }

  private phase = 0;
  private readonly tint = new THREE.Color(1, 1, 1);
  private readonly meshes: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] = [];

  private constructor(private readonly def: AirflowDef, private readonly texture: THREE.Texture) {}

  addSurface(parent: THREE.Object3D, matrix: number[] | undefined, width: number, height: number) {
    const { columns, rows } = this.def;
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        atlas: { value: this.texture },
        tint: { value: this.tint },
        grid: { value: new THREE.Vector2(columns, rows) },
        inset: { value: new THREE.Vector2(columns / (2 * this.texture.image.width), rows / (2 * this.texture.image.height)) },
        frame: { value: 0 },
      },
      vertexShader: `
        varying vec2 surfaceUv;
        void main() {
          surfaceUv = vec2(uv.x, 1.0 - uv.y);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D atlas;
        uniform vec3 tint;
        uniform vec2 grid, inset;
        uniform float frame;
        varying vec2 surfaceUv;

        float opacityAt(float i) {
          vec2 tile = vec2(mod(i, grid.x), floor(i / grid.x));
          return texture2D(atlas, (tile + mix(inset, 1.0 - inset, surfaceUv)) / grid).r;
        }

        void main() {
          float first = floor(frame);
          float next = mod(first + 1.0, grid.x * grid.y);
          gl_FragColor = vec4(tint, mix(opacityAt(first), opacityAt(next), fract(frame)));
        }
      `,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    if (matrix) mesh.applyMatrix4(new THREE.Matrix4().fromArray(matrix));
    parent.add(mesh);
    this.meshes.push(mesh);
  }

  set visible(value: boolean) { for (const mesh of this.meshes) mesh.visible = value; }

  setAppearance(heating: boolean, climateView: boolean) {
    const viewTint = climateView ? this.def.climate_tint?.[heating ? 'heat' : 'cool'] : undefined;
    const tint = viewTint ?? (heating ? this.def.heating_tint : undefined);
    this.tint.setRGB(tint?.[0] ?? 1, tint?.[1] ?? 1, tint?.[2] ?? 1);
  }

  update(dt: number) {
    const frames = this.def.columns * this.def.rows;
    this.phase = (this.phase + dt / this.def.duration_s) % 1;
    this.meshes.forEach((mesh, i) => {
      mesh.material.uniforms.frame.value = ((this.phase + i / this.meshes.length) % 1) * frames;
    });
  }

  dispose() {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.texture.dispose();
  }
}

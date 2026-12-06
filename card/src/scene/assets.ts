import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

/** Where the asset packs live. The integration registers the card as
 *  `/origami_tesla/origami-tesla-card.js?v=<version>&assets=/origami_tesla_assets/&p=<index rev>`; the dev harness sets
 *  `window.ORIGAMI_TESLA_ASSET_BASE` instead. Legacy fallback: `./assets/` next to the bundle. */
// (a variable, not the literal `new URL('./assets/', import.meta.url)` pattern, which Vite rewrites as an asset import)
const moduleUrl: string = import.meta.url;

function moduleParam(name: string): string | null {
  try { return new URL(moduleUrl).searchParams.get(name); } catch { return null; }
}
export const ASSETS_ROOT: string = (() => {
  const g = (globalThis as any).ORIGAMI_TESLA_ASSET_BASE;
  if (g) return String(g);
  const q = moduleParam('assets');
  if (q) { try { return new URL(q.endsWith('/') ? q : q + '/', moduleUrl).href; } catch { /* fall through */ } }
  return moduleUrl.slice(0, moduleUrl.lastIndexOf('/') + 1) + 'assets/';
})();
/** revision of index.json the integration registered the resource with (cache busting) */
export const INDEX_REV: string = moduleParam('p') || '';

export const assetUrl = (rel: string, base: string = ASSETS_ROOT) => new URL(rel, base).href;
export const yieldToBrowser = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const jsonCache = new Map<string, Promise<any>>();
export function fetchJson<T = any>(rel: string, base: string = ASSETS_ROOT, opts: { noStore?: boolean } = {}): Promise<T> {
  const url = assetUrl(rel, base);
  const cached = jsonCache.get(url);
  if (cached) return cached;
  const request = fetch(url, { cache: opts.noStore ? 'no-store' : 'default' }).then(r => {
    if (!r.ok) throw new Error(`${rel}: HTTP ${r.status}`);
    return r.json();
  });
  jsonCache.set(url, request);
  // The index can change. Share concurrent reads and retry after transient failures.
  request.then(() => { if (opts.noStore) jsonCache.delete(url); }, () => jsonCache.delete(url));
  return request;
}

const gltfLoader = new GLTFLoader();
const objLoader = new OBJLoader();
const GLB_CACHE_LIMIT = 48 * 1024 * 1024;
const glbBytes = new Map<string, ArrayBuffer>();
const glbRequests = new Map<string, Promise<ArrayBuffer>>();
let glbCacheBytes = 0;

function loadGlbBytes(url: string): Promise<ArrayBuffer> {
  const cached = glbBytes.get(url);
  if (cached) {
    glbBytes.delete(url);
    glbBytes.set(url, cached);
    return Promise.resolve(cached);
  }
  const pending = glbRequests.get(url);
  if (pending) return pending;
  const request = fetch(url).then(response => {
    if (!response.ok) throw new Error(`Model load failed: HTTP ${response.status}`);
    return response.arrayBuffer();
  }).then(bytes => {
    if (bytes.byteLength <= GLB_CACHE_LIMIT) {
      while (glbCacheBytes + bytes.byteLength > GLB_CACHE_LIMIT || glbBytes.size >= 16) {
        const [oldest, entry] = glbBytes.entries().next().value!;
        glbBytes.delete(oldest);
        glbCacheBytes -= entry.byteLength;
      }
      glbBytes.set(url, bytes);
      glbCacheBytes += bytes.byteLength;
    }
    return bytes;
  }).finally(() => glbRequests.delete(url));
  glbRequests.set(url, request);
  return request;
}

/** Share immutable downloads while giving each card its own scene and mutable materials. */
export async function loadGltf(rel: string, base: string = ASSETS_ROOT): Promise<GLTF> {
  const url = assetUrl(rel, base);
  const bytes = await loadGlbBytes(url);
  await yieldToBrowser();
  return gltfLoader.parseAsync(bytes, new URL('.', url).href);
}
export const loadObj = (rel: string, base: string = ASSETS_ROOT) => new Promise<THREE.Group>((res, rej) => objLoader.load(assetUrl(rel, base), res, undefined, rej));

/** Texture cache shared by all materials of a card. `gamma` = GLES2 look: no sRGB decode on colour textures. */
export class TextureCache {
  private loader = new THREE.TextureLoader();
  private cache = new Map<string, THREE.Texture>();
  private disposed = false;
  private anisotropy = 1;
  constructor(private gamma: boolean, readonly base: string = ASSETS_ROOT, private onLoad?: () => void) {}

  setAnisotropy(value: number) {
    if (this.anisotropy === value) return;
    this.anisotropy = value;
    for (const texture of this.cache.values()) {
      texture.anisotropy = value;
      if (texture.image) texture.needsUpdate = true;
    }
  }

  texture(rel: string, { color = false, channel = 0 } = {}): THREE.Texture {
    const k = `${rel}|${color}|${channel}`;
    let t = this.cache.get(k);
    if (t) return t;
    t = this.loader.load(assetUrl(rel, this.base), () => { if (!this.disposed) this.onLoad?.(); });
    t.flipY = false;                                  // glTF UV convention
    t.colorSpace = color && !this.gamma ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.channel = channel;                              // 0 = TEXCOORD_0, 1 = TEXCOORD_1 (Godot "on_uv2")
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = this.anisotropy;
    this.cache.set(k, t);
    return t;
  }

  /** Godot packs metal/rough/AO in arbitrary channels (0=R 1=G 2=B 3=A 4=gray); three.js reads AO from R,
   *  roughness from G, metalness from B. Re-pack the requested source channel into the channel three.js expects. */
  packed(rel: string, srcChannel: number, dstChannel: number, uvChannel = 0): THREE.Texture {
    const k = `pack|${rel}|${srcChannel}|${dstChannel}|${uvChannel}`;
    let t = this.cache.get(k);
    if (t) return t;
    // Publish the canvas only after packing completes. WebGL allocates immutable storage on the first upload.
    const tex = new THREE.Texture();
    tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.channel = uvChannel;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;     // body UVs sit outside 0..1 and rely on repeat
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = async () => {
      await yieldToBrowser();
      if (this.disposed) return;
      const canvas = document.createElement('canvas');
      canvas.width = img.width; canvas.height = img.height;
      const g = canvas.getContext('2d')!; g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height); const p = d.data; const si = Math.min(srcChannel, 3);
      const chunk = 4 * 64 * 1024;
      let deadline = performance.now() + 6;
      for (let start = 0; start < p.length; start += chunk) {
        for (let i = start; i < Math.min(start + chunk, p.length); i += 4) {
          const v = srcChannel === 4 ? (p[i] + p[i + 1] + p[i + 2]) / 3 : p[i + si];
          p[i] = p[i + 1] = p[i + 2] = 255; p[i + dstChannel] = v; p[i + 3] = 255;
        }
        if (performance.now() >= deadline) {
          await yieldToBrowser();
          if (this.disposed) return;
          deadline = performance.now() + 6;
        }
      }
      g.putImageData(d, 0, 0);
      tex.image = canvas;
      tex.needsUpdate = true; this.onLoad?.();
    };
    img.src = assetUrl(rel, this.base);
    tex.anisotropy = this.anisotropy;
    this.cache.set(k, tex);
    return tex;
  }

  dispose() { this.disposed = true; for (const t of this.cache.values()) t.dispose(); this.cache.clear(); }
}

import * as THREE from 'three';
import { TextureCache } from './assets';
import { studioPaintColor, type StudioSettings } from './render-profile';

/** Paint definition from paint-colors.json (what the Tesla app feeds its paint shader). */
export interface Paint { albedo: string; metallic: number; roughness: number }

/** Normalised material description from the asset pack's *.overrides.json (tesla-view-extractor). */
export interface MaterialDesc {
  name?: string; kind: string; source?: string; params?: Record<string, any>;
  albedo?: number[]; alpha?: number; albedo_texture?: string | null;
  metallic?: number; metallic_texture?: string | null; metallic_channel?: number; specular?: number;
  roughness?: number; roughness_texture?: string | null; roughness_channel?: number;
  ao_texture?: string | null; ao_channel?: number; ao_on_uv2?: boolean;
  normal_texture?: string | null; normal_scale?: number;
  emission?: number[]; emission_energy?: number; emission_texture?: string | null; emission_on_uv2?: boolean;
  transparent?: boolean; unshaded?: boolean; cull_mode?: number; blend_mode?: number; depth_draw_mode?: number;
  render_priority?: number;
}

/**
 * Turns Godot SpatialMaterial / ShaderMaterial descriptions into three.js materials.
 * `gamma` reproduces the app (Godot 3.2 GLES2 shades in gamma space: colours used raw, no sRGB decode/encode).
 */
export class MaterialFactory {
  private cache = new Map<string, THREE.Material>();
  private exteriorPaint = new Set<THREE.MeshPhysicalMaterial>();
  private shadows = new Map<THREE.Material, number>();

  constructor(public readonly textures: TextureCache, public paint: Paint, private gamma = true,
              private studio?: Readonly<StudioSettings>) {}

  get enhanced() { return !!this.studio; }

  calibrate(settings: Readonly<StudioSettings>) {
    this.studio = settings;
    for (const material of this.exteriorPaint) this.applyStudioPaint(material, settings);
    for (const [material, original] of this.shadows) material.opacity = original * settings.shadow;
  }

  private applyStudioPaint(material: THREE.MeshPhysicalMaterial, settings: Readonly<StudioSettings>) {
    const hadCoat = material.clearcoat > 0;
    material.color.copy(studioPaintColor(this.paint.albedo));
    material.metalness = THREE.MathUtils.clamp(this.paint.metallic + settings.metallic - 0.7, 0, 1);
    material.roughness = THREE.MathUtils.clamp(this.paint.roughness + settings.roughness - 0.05, 0.04, 1);
    material.clearcoat = settings.clearcoat;
    material.clearcoatRoughness = settings.coatRoughness;
    if (hadCoat !== (material.clearcoat > 0)) material.needsUpdate = true;
  }

  /** Godot colours are sRGB values; GLES2 uses them untransformed. */
  color(rgb: number[]) {
    return new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], this.gamma ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace);
  }
  private paintColor() {
    const c = new THREE.Color(this.paint.albedo); c.convertLinearToSRGB();
    return this.gamma ? c : c.convertSRGBToLinear();
  }

  build(desc: MaterialDesc, key: string, wheel = false): THREE.Material {
    const cacheKey = wheel && this.studio ? `wheel:${key}` : key;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    const T = this.textures;
    const side = desc.cull_mode === 2 ? THREE.DoubleSide : desc.cull_mode === 1 ? THREE.BackSide : THREE.FrontSide;
    const base = (desc.source || '').split('/').pop() || '';
    const isPaintRough = /^Paint_Rough(_Fade)?\.|^Paint_Fade\./.test(base);
    let m: THREE.Material;

    if (desc.kind === 'car_paint' || isPaintRough) {
      // opaque_skybox.shader: ALBEDO=color, METALLIC/ROUGHNESS from the paint table, AO = CarPaint_AO.b on UV0;
      // Vehicle.gd gives paint_rough_material the same colour/metallic with roughness 1.0.
      const isPaint = desc.kind === 'car_paint';
      const pm = new THREE.MeshPhysicalMaterial({
        color: this.paintColor(), metalness: this.paint.metallic, roughness: isPaint ? this.paint.roughness : 1.0,
        clearcoat: isPaint && !this.gamma && !this.studio ? 1.0 : 0.0, clearcoatRoughness: 0.06, side,
      });
      if (this.studio) {
        pm.color.copy(studioPaintColor(this.paint.albedo));
        if (isPaint) {
          this.exteriorPaint.add(pm);
          this.applyStudioPaint(pm, this.studio);
        }
      }
      const ao = desc.params?.ao || desc.ao_texture;
      if (ao) { pm.aoMap = T.packed(ao, 2, 0, 0); pm.aoMapIntensity = 1.0; }
      m = pm;
    } else if (desc.kind === 'tinted_glass') {
      // glass_skybox.shader: ALBEDO=color.rgb, ALPHA=color.a, METALLIC, ROUGHNESS, SPECULAR
      const c = desc.params!.color as number[];
      m = new THREE.MeshPhysicalMaterial({
        color: this.color(c), transparent: true, opacity: c[3], roughness: desc.params!.roughness ?? 0.2,
        metalness: desc.params!.metalic ?? 0, specularIntensity: (desc.params!.specular ?? 0.5) / 0.5, depthWrite: false, side,
      });
    } else if (desc.kind === 'chrome_badge') {
      m = new THREE.MeshPhysicalMaterial({ color: this.color([0.87, 0.87, 0.87]), metalness: 1, roughness: 0.12, side });
    } else if (desc.kind === 'beam_glow') {
      // headlights_beam_glow.shader: blend_add, unshaded, ALBEDO = albedo × tex, ALPHA = albedo.a × tex.a × fades
      const c = (desc.params!.albedo as number[]) || [1, 1, 1, 1];
      m = new THREE.MeshBasicMaterial({
        color: this.color(c), map: T.texture(desc.params!.texture_albedo, { color: true }), transparent: true, opacity: c[3],
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
    } else if (desc.kind === 'pbr') {
      const P = desc;
      if (P.unshaded) {
        m = new THREE.MeshBasicMaterial({ color: this.color(P.albedo!), side });
      } else {
        const pm = new THREE.MeshPhysicalMaterial({
          color: this.color(P.albedo!), metalness: P.metallic ?? 0, roughness: P.roughness ?? 1, side,
          specularIntensity: (P.specular ?? 0.5) / 0.5,
        });
        if (P.metallic_texture) pm.metalnessMap = T.packed(P.metallic_texture, P.metallic_channel ?? 0, 2);
        if (P.roughness_texture) pm.roughnessMap = T.packed(P.roughness_texture, P.roughness_channel ?? 0, 1);
        if (P.ao_texture) { pm.aoMap = T.packed(P.ao_texture, P.ao_channel ?? 0, 0, P.ao_on_uv2 ? 1 : 0); pm.aoMapIntensity = 1.0; }
        if (P.normal_texture) { pm.normalMap = T.texture(P.normal_texture); pm.normalScale.setScalar(P.normal_scale ?? 1); }
        if (P.emission) {
          pm.emissive = P.emission_texture ? new THREE.Color(1, 1, 1) : this.color(P.emission);
          pm.emissiveIntensity = P.emission_energy ?? 1;
          if (P.emission_texture) pm.emissiveMap = T.texture(P.emission_texture, { color: true, channel: P.emission_on_uv2 ? 1 : 0 });
        }
        m = pm;
      }
      if (this.studio && m instanceof THREE.MeshPhysicalMaterial && !P.emission_texture) {
        const role = (P.name || base).replace(/\.[^.]+$/, '').replace(/[_ -]/g, '').toLowerCase();
        if (P.albedo_texture && (role === 'lights' || role === 'lightsglobal')) {
          // The pack already carries the passive red/clear lens color in the color map.
          m.color.multiplyScalar(22);
          m.metalness *= 0.38;
          m.roughness = Math.max(0.35, m.roughness);
        } else if (role === 'glasslights') {
          // The lens cover transmits more of the textured parts behind it.
          m.userData.lensTransmission = true;
          m.roughness = Math.max(0.18, m.roughness);
          m.specularIntensity *= 0.7;
        } else if (wheel && m.metalness >= 0.5) {
          // Painted wheel faces need diffuse response as well as reflected panels.
          m.color.multiplyScalar(P.albedo_texture ? 3.1 : 3.3);
          m.metalness *= P.albedo_texture ? 0.72 : 0.88;
          if (m.aoMap) m.aoMapIntensity = 0.82;
        } else if (role === 'reflector') {
          m.color.multiplyScalar(3);
        }
      }
      const mm = m as THREE.MeshBasicMaterial | THREE.MeshPhysicalMaterial;
      if (P.albedo_texture) mm.map = T.texture(P.albedo_texture, { color: true });
      // Godot's flags_transparent with alpha 1 and no texture is only there so the app can fade the part: keep it opaque.
      if ((P.alpha ?? 1) < 1 || (P.transparent && P.albedo_texture)) {
        mm.transparent = true; mm.opacity = (P.alpha ?? 1) * (m.userData.lensTransmission ? 0.62 : 1); mm.depthWrite = P.depth_draw_mode === 3 || P.depth_draw_mode === 1;
      }
      if (P.blend_mode === 1) { mm.blending = THREE.AdditiveBlending; mm.transparent = true; mm.depthWrite = false; }
    } else {
      m = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6, metalness: 0.5 });   // binary_unsupported / missing / unknown shader: neutral dark metal
    }
    if (this.studio) {
      if (m instanceof THREE.MeshBasicMaterial || m.blending === THREE.AdditiveBlending) m.toneMapped = false;
      if (m instanceof THREE.MeshBasicMaterial && m.transparent && m.blending === THREE.NormalBlending
          && /shadow|ground[_ ]?plane/i.test(desc.name || key)) {
        this.shadows.set(m, m.opacity);
        m.opacity *= this.studio.shadow;
      }
    }
    m.name = desc.name || key;
    m.userData.packMaterial = key;
    m.userData.renderPriority = desc.render_priority || 0;
    this.cache.set(cacheKey, m);
    return m;
  }

  dispose() {
    for (const material of this.cache.values()) material.dispose();
    this.cache.clear();
    this.exteriorPaint.clear();
    this.shadows.clear();
  }
}

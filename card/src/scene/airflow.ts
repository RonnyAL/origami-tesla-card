import * as THREE from 'three';

/** Dashed airflow paths through the cabin, positioned using the two axles and the track width. */
export class CabinAirflow {
  readonly object: THREE.LineSegments;
  private readonly positions = new THREE.Float32BufferAttribute(new Float32Array(4 * 6 * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly point = new THREE.Vector3();
  private readonly length: number;
  private phase = 0;

  constructor(private readonly front: THREE.Vector3, private readonly rear: THREE.Vector3, private readonly track: THREE.Vector3) {
    this.length = front.distanceTo(rear);
    const geometry = new THREE.BufferGeometry().setAttribute('position', this.positions);
    const material = new THREE.LineBasicMaterial({ color: 0x79dbff, opacity: 0.8, transparent: true, depthTest: false, depthWrite: false });
    this.object = new THREE.LineSegments(geometry, material);
    this.object.name = 'CabinAirflow';
    this.object.renderOrder = 100;
    this.object.frustumCulled = false;
  }

  update(dt: number) {
    this.phase = (this.phase + dt * 0.6) % 1;
    const point = this.point;
    let index = 0;
    for (let lane = 0; lane < 4; lane++) {
      for (let dash = 0; dash < 6; dash++) {
        const phase = (this.phase + dash / 6 + (lane % 2) / 12) % 1;
        for (const end of [Math.max(0, phase - 0.07), phase]) {
          point.lerpVectors(this.front, this.rear, 0.22 + end * 0.64);
          point.addScaledVector(this.track, (lane - 1.5) * (0.12 + 0.1 * end));
          point.y += this.length * (0.15 + 0.13 * Math.sin(end * Math.PI));
          this.positions.setXYZ(index++, point.x, point.y, point.z);
        }
      }
    }
    this.positions.needsUpdate = true;
  }

  dispose() {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }
}

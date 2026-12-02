interface Point { x: number; y: number }

interface InspectionCallbacks {
  start: () => void;
  move: (yaw: number, pitch: number, zoom: number) => void;
  restore: () => void;
  timeout: () => number;
}

/** Local pointer gestures. The selected pack preset remains the destination throughout. */
export class CameraInspection {
  private readonly listeners = new AbortController();
  private pointers = new Map<number, Point>();
  private timer?: number;
  private wheelFocused = false;
  active = false;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly callbacks: InspectionCallbacks) {
    const options = { signal: this.listeners.signal };
    canvas.addEventListener('pointerdown', this.down, options);
    canvas.addEventListener('pointermove', this.move, options);
    canvas.addEventListener('pointerup', this.up, options);
    canvas.addEventListener('pointercancel', this.up, options);
    canvas.addEventListener('lostpointercapture', this.up, options);
    canvas.addEventListener('wheel', this.wheel, { ...options, passive: false });
    canvas.addEventListener('keydown', this.key, options);
  }

  private begin() {
    window.clearTimeout(this.timer);
    if (!this.active) this.callbacks.start();
    this.active = true;
  }

  private scheduleRestore() {
    window.clearTimeout(this.timer);
    if (this.pointers.size) return;
    this.timer = window.setTimeout(() => {
      this.active = false;
      this.wheelFocused = false;
      this.callbacks.restore();
    }, this.callbacks.timeout());
  }

  private down = (event: PointerEvent) => {
    if (event.button !== 0 || this.pointers.size >= 2) return;
    this.begin();
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.canvas.setPointerCapture(event.pointerId);
    if (event.pointerType === 'mouse') {
      this.wheelFocused = true;
      this.canvas.focus({ preventScroll: true });
    }
  };

  private move = (event: PointerEvent) => {
    const last = this.pointers.get(event.pointerId);
    if (!last) return;
    const point = { x: event.clientX, y: event.clientY };
    const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
    this.pointers.set(event.pointerId, point);
    if (other) {
      const from = Math.hypot(other.x - last.x, other.y - last.y);
      const to = Math.hypot(other.x - point.x, other.y - point.y);
      if (from > 3 && to > 3) this.callbacks.move(0, 0, from / to);
    } else {
      const radians = Math.PI / Math.max(100, this.canvas.clientHeight);
      this.callbacks.move((point.x - last.x) * radians, (point.y - last.y) * radians, 1);
    }
  };

  private up = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return;
    this.scheduleRestore();
  };

  private wheel = (event: WheelEvent) => {
    // Leave ordinary wheel scrolling with the dashboard until the viewer takes focus.
    if (!(this.wheelFocused && this.canvas.matches(':focus')) && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    this.begin();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.canvas.clientHeight : 1;
    this.callbacks.move(0, 0, Math.exp(Math.max(-1, Math.min(1, event.deltaY * unit * 0.002))));
    this.scheduleRestore();
  };

  private key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      this.cancel();
      this.callbacks.restore();
      this.canvas.blur();
    }
  };

  cancel() {
    window.clearTimeout(this.timer);
    const ids = [...this.pointers.keys()];
    this.pointers.clear();
    this.wheelFocused = false;
    this.active = false;
    for (const id of ids) if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
  }

  dispose() {
    this.cancel();
    this.listeners.abort();
  }
}

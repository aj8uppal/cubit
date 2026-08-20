// Gyro tilt-peek: a small parallax window layered on top of the camera.
// Deliberately capped well inside the 45-degree swipe-snap boundary so the
// view can lean without ever changing what a swipe means.

export const MAX_TILT_DEG = 12;
// baseline slowly follows the hold posture, so a new resting position
// (couch, bus, bed) becomes neutral instead of a permanent lean
export const DRIFT = 0.004;

const DEG = Math.PI / 180;
const clampDeg = (v) => Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, v));

// beta/gamma are device-frame; the screen rotates inside that frame, so the
// mapping to view yaw/pitch depends on the current orientation angle.
// Returns radians. Positive yaw peeks around the right side of the cube,
// positive pitch peeks over the top.
export function mapTilt(beta, gamma, base, screenAngle = 0) {
  const db = beta - base.beta;
  const dg = gamma - base.gamma;
  const a = ((Math.round(screenAngle) % 360) + 360) % 360;
  let dYaw;
  let dPitch;
  if (a === 90) { dYaw = db; dPitch = -dg; }
  else if (a === 270) { dYaw = -db; dPitch = dg; }
  else if (a === 180) { dYaw = -dg; dPitch = -db; }
  else { dYaw = dg; dPitch = db; }
  // tilting the top of the phone away reads as looking down onto the cube;
  // + 0 folds -0 into 0 so callers can compare exactly
  return { yaw: clampDeg(dYaw) * DEG + 0, pitch: clampDeg(-dPitch) * DEG + 0 };
}

export function driftBaseline(base, beta, gamma, k = DRIFT) {
  return {
    beta: base.beta + (beta - base.beta) * k,
    gamma: base.gamma + (gamma - base.gamma) * k,
  };
}

export class TiltControl {
  constructor(onTilt) {
    this.onTilt = onTilt;
    this.enabled = false;
    this._base = null;
    this._handler = (e) => this._onEvent(e);
  }

  static supported() {
    return typeof DeviceOrientationEvent !== 'undefined';
  }

  // iOS gates the sensor behind a permission prompt that must come from a tap
  static needsPermission() {
    return typeof DeviceOrientationEvent !== 'undefined'
      && typeof DeviceOrientationEvent.requestPermission === 'function';
  }

  async enable() {
    if (this.enabled) return true;
    if (TiltControl.needsPermission()) {
      try {
        if (await DeviceOrientationEvent.requestPermission() !== 'granted') return false;
      } catch {
        return false;
      }
    }
    this._base = null;
    window.addEventListener('deviceorientation', this._handler);
    this.enabled = true;
    return true;
  }

  disable() {
    if (!this.enabled) return;
    window.removeEventListener('deviceorientation', this._handler);
    this.enabled = false;
    this._base = null;
    this.onTilt(0, 0);
  }

  recenter() {
    this._base = null;
  }

  _onEvent(e) {
    // desktop browsers fire one all-null event on attach
    if (e.beta == null || e.gamma == null) return;
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    if (!this._base) this._base = { beta: e.beta, gamma: e.gamma };
    else this._base = driftBaseline(this._base, e.beta, e.gamma);
    const { yaw, pitch } = mapTilt(e.beta, e.gamma, this._base, angle);
    this.onTilt(yaw, pitch);
  }
}

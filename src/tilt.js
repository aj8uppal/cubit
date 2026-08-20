// Gyro tilt-peek: a small parallax window layered on top of the camera.
// Deliberately capped well inside the 45-degree swipe-snap boundary so the
// view can lean without ever changing what a swipe means.

export const MAX_TILT_DEG = 12;
// baseline slowly follows the hold posture, so a new resting position
// (couch, bus, bed) becomes neutral instead of a permanent lean
export const DRIFT = 0.004;

const DEG = Math.PI / 180;
const clampDeg = (v) => Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, v));
const wrap180 = (d) => (((d + 180) % 360) + 360) % 360 - 180;

// The device reports Z-X'-Y'' Euler angles, and that parametrization is
// singular near the upright hold: tiny physical motions can re-express as
// huge beta/gamma jumps. Gravity in the device frame is continuous where the
// Euler pair is not, so all tilt math goes through it. Rotating its x/y into
// the screen frame folds the four screen orientations into one code path.
// Returns degrees: yawDeg leans right, pitchDeg is screen-top-away elevation.
export function leanOf(betaDeg, gammaDeg, screenAngle = 0) {
  const b = betaDeg * DEG;
  const g = gammaDeg * DEG;
  const x = Math.sin(g) * Math.cos(b);
  const y = -Math.sin(b);
  const z = -Math.cos(g) * Math.cos(b);
  const t = -screenAngle * DEG;
  const sx = x * Math.cos(t) + y * Math.sin(t);
  const sy = -x * Math.sin(t) + y * Math.cos(t);
  return {
    yawDeg: Math.asin(Math.max(-1, Math.min(1, sx))) / DEG,
    pitchDeg: Math.atan2(-sy, -z) / DEG,
  };
}

// Offsets from baseline, clamped, in radians. Positive yaw peeks around the
// right side of the cube; tilting the screen top away peeks over it.
// + 0 folds -0 into 0 so callers can compare exactly.
export function tiltFromLean(lean, base) {
  const dYaw = lean.yawDeg - base.yaw;
  const dPitch = wrap180(lean.pitchDeg - base.pitch);
  return { yaw: clampDeg(dYaw) * DEG + 0, pitch: clampDeg(-dPitch) * DEG + 0 };
}

export function mapTilt(beta, gamma, base, screenAngle = 0) {
  return tiltFromLean(leanOf(beta, gamma, screenAngle), base);
}

export function driftBaseline(base, lean, k = DRIFT) {
  return {
    yaw: base.yaw + (lean.yawDeg - base.yaw) * k,
    pitch: wrap180(base.pitch + wrap180(lean.pitchDeg - base.pitch) * k),
  };
}

export class TiltControl {
  constructor(onTilt) {
    this.onTilt = onTilt;
    this.enabled = false;
    this._base = null;
    this._angle = null;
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
    // rotating the screen redefines the lean axes; start a fresh baseline
    if (angle !== this._angle) {
      this._angle = angle;
      this._base = null;
    }
    const lean = leanOf(e.beta, e.gamma, angle);
    if (!this._base) this._base = { yaw: lean.yawDeg, pitch: lean.pitchDeg };
    else this._base = driftBaseline(this._base, lean);
    const { yaw, pitch } = tiltFromLean(lean, this._base);
    this.onTilt(yaw, pitch);
  }
}

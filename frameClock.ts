export function clampFrameDt(rawDt: number, maxDt = 0.05): number {
  if (!Number.isFinite(rawDt) || rawDt < 0) return 0;
  return Math.min(rawDt, maxDt);
}

export function smoothFrameDt(previous: number, rawDt: number, maxDt = 0.05): number {
  const clamped = clampFrameDt(rawDt, maxDt);
  if (!(previous > 0)) return clamped;
  return previous * 0.65 + clamped * 0.35;
}

export interface DprState {
  scale: number;
  slowFrames: number;
  fastFrames: number;
}

export function nextDprScale(state: DprState, frameMs: number, _cap = 2): DprState {
  const slowFrames = frameMs > 28 ? state.slowFrames + 1 : 0;
  const fastFrames = frameMs < 18 ? state.fastFrames + 1 : 0;
  let scale = state.scale;
  if (slowFrames >= 45) scale = Math.max(0.7, scale - 0.05);
  else if (fastFrames >= 90) scale = Math.min(1, scale + 0.05);
  return {
    scale: Math.min(scale, 1),
    slowFrames: slowFrames >= 45 ? 0 : slowFrames,
    fastFrames: fastFrames >= 90 ? 0 : fastFrames,
  };
}

export function cappedPixelRatio(deviceDpr: number, qualityCap: number, adaptive: number): number {
  const cap = Math.min(2, qualityCap);
  return Math.min(Math.max(1, deviceDpr || 1), cap) * adaptive;
}

export interface PeerPose {
  x: number;
  z: number;
  yaw: number;
}

export function lerpAngle(from: number, to: number, t: number): number {
  let delta = to - from;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return from + delta * t;
}

export function interpolatePeer(current: PeerPose, target: PeerPose, dt: number): PeerPose {
  const t = 1 - Math.exp(-12 * Math.max(0, dt));
  return {
    x: current.x + (target.x - current.x) * t,
    z: current.z + (target.z - current.z) * t,
    yaw: lerpAngle(current.yaw, target.yaw, t),
  };
}

export function hudTextChanged(previous: string | undefined, next: string): boolean {
  return previous !== next;
}

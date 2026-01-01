// Define minimal interface locally to avoid import errors
export interface Keypoint {
  x: number;
  y: number;
  z?: number;
  score?: number;
  name?: string;
}

/**
 * Calculates the angle between three points (A, B, C).
 * B is the vertex (e.g., Elbow).
 * Returns angle in degrees (0-180).
 */
export const calculateAngle = (a: Keypoint, b: Keypoint, c: Keypoint): number => {
  if (!a || !b || !c) return 0;

  const radians = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let angle = Math.abs(radians * 180.0 / Math.PI);

  if (angle > 180.0) {
    angle = 360 - angle;
  }

  return angle;
};

/**
 * Checks if shoulders are level (Horizontal alignment).
 * Useful for frontal view to ensure camera or body isn't tilted.
 * Returns true if the Y difference is within tolerance.
 */
export const isShoulderLevel = (shoulderLeft: Keypoint, shoulderRight: Keypoint, tolerance: number = 40): boolean => {
  if (!shoulderLeft || !shoulderRight) return false;
  const yDiff = Math.abs(shoulderLeft.y - shoulderRight.y);
  return yDiff < tolerance;
};

// Keypoint mapping for MoveNet
export const KEYPOINT_DICT = {
  nose: 0,
  left_eye: 1,
  right_eye: 2,
  left_ear: 3,
  right_ear: 4,
  left_shoulder: 5,
  right_shoulder: 6,
  left_elbow: 7,
  right_elbow: 8,
  left_wrist: 9,
  right_wrist: 10,
  left_hip: 11,
  right_hip: 12,
  left_knee: 13,
  right_knee: 14,
  left_ankle: 15,
  right_ankle: 16,
};
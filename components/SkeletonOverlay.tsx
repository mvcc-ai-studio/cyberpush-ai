import React, { useEffect, useRef } from 'react';
import { Keypoint } from '../utils/mathUtils';

interface SkeletonOverlayProps {
  keypoints: Keypoint[];
  width: number;
  height: number;
  isCorrectForm: boolean;
}

const CONNECTIONS = [
  [5, 7], [7, 9],       // Left arm
  [6, 8], [8, 10],      // Right arm
  [5, 6],               // Shoulders
  [5, 11], [6, 12],     // Torso
  [11, 12],             // Hips
  [11, 13], [13, 15],   // Left Leg
  [12, 14], [14, 16]    // Right Leg
];

const SkeletonOverlay: React.FC<SkeletonOverlayProps> = ({ keypoints, width, height, isCorrectForm }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || keypoints.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Clear previous frame
    ctx.clearRect(0, 0, width, height);

    const lineColor = isCorrectForm ? '#00FF88' : '#FF3B5C';
    const jointColor = '#00D9FF';

    // Draw lines
    ctx.lineWidth = 4;
    ctx.strokeStyle = lineColor;
    
    CONNECTIONS.forEach(([i, j]) => {
      const p1 = keypoints[i];
      const p2 = keypoints[j];

      // MoveNet scores > 0.3 are usually reliable
      if (p1 && p2 && (p1.score || 0) > 0.3 && (p2.score || 0) > 0.3) {
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    });

    // Draw joints
    ctx.fillStyle = jointColor;
    keypoints.forEach((kp) => {
      if ((kp.score || 0) > 0.3) {
        ctx.beginPath();
        ctx.arc(kp.x, kp.y, 6, 0, 2 * Math.PI);
        ctx.fill();
      }
    });

  }, [keypoints, width, height, isCorrectForm]);

  return (
    <canvas 
      ref={canvasRef} 
      width={width} 
      height={height} 
      className="absolute top-0 left-0 w-full h-full mirror pointer-events-none"
    />
  );
};

export default SkeletonOverlay;
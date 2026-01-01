import React, { useEffect, useRef, useState } from 'react';
import { calculateAngle, isShoulderLevel, KEYPOINT_DICT } from './utils/mathUtils';
import SkeletonOverlay from './components/SkeletonOverlay';
import { playFeedbackSound } from './services/soundService';

// Declare globals loaded via script tags
declare const tf: any;
declare const poseDetection: any;

// App States
enum AppState {
  IDLE = 'IDLE',
  LOADING = 'LOADING',
  WORKOUT = 'WORKOUT',
  FINISHED = 'FINISHED'
}

// Push-up Machine States
enum PushUpState {
  IDLE = 'IDLE', // Waiting to start
  UP = 'UP',     // Arms extended
  DOWN = 'DOWN'  // Arms bent
}

// Posture Quality Status
type PostureStatus = 'OK' | 'WARN' | 'BAD';

const VIDEO_WIDTH = 640;
const VIDEO_HEIGHT = 480;

const App: React.FC = () => {
  // UI State
  const [appState, setAppState] = useState<AppState>(AppState.LOADING);
  const [count, setCount] = useState(0);
  const [feedback, setFeedback] = useState<string>("Posicione o Celular");
  const [timer, setTimer] = useState(0);
  
  // Posture State
  const [postureStatus, setPostureStatus] = useState<PostureStatus>('BAD');
  const [postureMessage, setPostureMessage] = useState<string>("AGUARDANDO");

  const [debugMode, setDebugMode] = useState<boolean>(false);
  const [debugInfo, setDebugInfo] = useState({ angle: 0, conf: 0, state: 'IDLE', shoulderDiff: 0 });
  
  // Visual feedback for depth (0-100%)
  const [repProgress, setRepProgress] = useState(0);

  // Refs needed for loop logic (to avoid closure staleness)
  const appStateRef = useRef<AppState>(AppState.LOADING);
  
  // ML & Video Refs
  const videoRef = useRef<HTMLVideoElement>(null);
  const detectorRef = useRef<any | null>(null);
  const requestRef = useRef<number>();
  const pushUpStateRef = useRef<PushUpState>(PushUpState.IDLE);
  const [poses, setPoses] = useState<any[]>([]);

  // Smoothing Refs
  const angleSmootherRef = useRef<number>(180); // Stores previous smoothed angle

  // Timer Ref
  const timerRef = useRef<number | null>(null);

  // Constants for thresholds (Adjusted for Frontal Perspective)
  // In frontal view, full extension (180) is easy to see. 
  // Going down, the angle might not look like 90 due to foreshortening, so we set DOWN to 125.
  const UP_THRESHOLD = 160;    
  const DOWN_THRESHOLD = 125;  
  const PROBABILITY_THRESHOLD = 0.35; 
  const SMOOTHING_FACTOR = 0.65;
  const SHOULDER_TOLERANCE_PX = 50; // Max pixels difference between shoulders Y

  // Sync ref with state
  useEffect(() => {
    appStateRef.current = appState;
  }, [appState]);

  const startWorkout = () => {
    setAppState(AppState.WORKOUT);
    setCount(0);
    setTimer(0);
    setRepProgress(0);
    pushUpStateRef.current = PushUpState.IDLE;
    playFeedbackSound('start');
    
    if (timerRef.current !== null) clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setTimer(t => t + 1);
    }, 1000);
  };

  const stopWorkout = () => {
    setAppState(AppState.FINISHED);
    if (timerRef.current !== null) clearInterval(timerRef.current);
  };

  const resetApp = () => {
    setAppState(AppState.IDLE);
    setCount(0);
    setTimer(0);
    setRepProgress(0);
    setFeedback("Prepare-se");
  };

  const initTF = async () => {
    try {
      await tf.ready();
      console.log('TFJS Pronto');
      
      const model = poseDetection.SupportedModels.MoveNet;
      const detectorConfig = {
        modelType: poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING,
        enableSmoothing: true, 
      };
      
      detectorRef.current = await poseDetection.createDetector(model, detectorConfig);
      console.log('Detector Pronto');
      // Do not set IDLE here yet, wait for camera
    } catch (err) {
      console.error("Falha ao carregar TFJS", err);
      setFeedback("Erro ao carregar IA");
    }
  };

  const setupCamera = async (): Promise<boolean> => {
    if (!videoRef.current) return false;
    
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { 
          width: VIDEO_WIDTH, 
          height: VIDEO_HEIGHT,
          facingMode: 'user' 
        },
        audio: false,
      });
      
      videoRef.current.srcObject = stream;
      
      return new Promise<boolean>((resolve) => {
        if(videoRef.current) {
          videoRef.current.onloadedmetadata = () => {
            videoRef.current?.play();
            resolve(true);
          };
          videoRef.current.onerror = () => {
            console.error("Erro no video stream");
            resolve(false);
          }
        } else {
          resolve(false);
        }
      });
    } catch (err) {
      console.error("Permissão de câmera negada", err);
      setFeedback("Permissão de câmera NEGADA");
      setPostureMessage("ERRO CÂMERA");
      setPostureStatus('BAD');
      return false;
    }
  };

  const processPose = (pose: any) => {
    if (!pose || !pose.keypoints) return;

    const kp = pose.keypoints;
    
    // Keypoints
    const rightShoulder = kp[KEYPOINT_DICT.right_shoulder];
    const rightElbow = kp[KEYPOINT_DICT.right_elbow];
    const rightWrist = kp[KEYPOINT_DICT.right_wrist];
    
    const leftShoulder = kp[KEYPOINT_DICT.left_shoulder];
    const leftElbow = kp[KEYPOINT_DICT.left_elbow];
    const leftWrist = kp[KEYPOINT_DICT.left_wrist];

    // Calculate confidence for both arms
    const rightConf = (rightShoulder.score + rightElbow.score + rightWrist.score) / 3;
    const leftConf = (leftShoulder.score + leftElbow.score + leftWrist.score) / 3;

    // --- 1. DETERMINE ACTIVE SIDE & BASIC METRICS ---
    let rawArmAngle = 0;
    let activeConf = 0;
    
    // For symmetry check
    const shoulderLevel = isShoulderLevel(leftShoulder, rightShoulder, SHOULDER_TOLERANCE_PX);
    const shoulderDiff = Math.abs(leftShoulder.y - rightShoulder.y);

    // Prefer the arm with higher confidence
    if (rightConf > leftConf && rightConf > PROBABILITY_THRESHOLD) {
      rawArmAngle = calculateAngle(rightShoulder, rightElbow, rightWrist);
      activeConf = rightConf;
    } else if (leftConf > PROBABILITY_THRESHOLD) {
      rawArmAngle = calculateAngle(leftShoulder, leftElbow, leftWrist);
      activeConf = leftConf;
    } else {
      setFeedback("Enquadre o corpo");
      setPostureStatus('BAD');
      setPostureMessage("NÃO DETECTADO");
      setDebugInfo({ angle: 0, conf: 0, state: pushUpStateRef.current, shoulderDiff: 0 });
      return;
    }

    // --- 2. SMOOTHING ---
    const prevAngle = angleSmootherRef.current;
    const smoothAngle = (rawArmAngle * SMOOTHING_FACTOR) + (prevAngle * (1 - SMOOTHING_FACTOR));
    angleSmootherRef.current = smoothAngle;

    // --- 3. UI BAR UPDATE ---
    const range = UP_THRESHOLD - DOWN_THRESHOLD;
    const currentVal = UP_THRESHOLD - smoothAngle;
    const percent = Math.min(100, Math.max(0, (currentVal / range) * 100));
    setRepProgress(percent);

    // --- 4. FRONTAL POSTURE VALIDATION LOGIC ---
    let currentStatus: PostureStatus = 'OK';
    let currentMessage = 'POSTURA OK';
    let allowCounting = true;

    // Rule A: Shoulders must be relatively level (Prevents crooked camera or bad form)
    if (!shoulderLevel) {
      currentStatus = 'WARN';
      currentMessage = 'ALINHE OS OMBROS'; // Align Shoulders
      allowCounting = false;
    }
    
    // Rule B: Wrists should generally be below shoulders in a pushup plank view (Y axis)
    // In browser coordinates, Y increases downwards. So Wrist Y > Shoulder Y.
    // We allow a little bit of error, but generally hands support the body.
    if (rightWrist.y < rightShoulder.y && leftWrist.y < leftShoulder.y) {
       // If hands are above shoulders, user is likely inverted or standing with hands up
       currentStatus = 'BAD';
       currentMessage = 'POSICIONE AS MÃOS';
       allowCounting = false;
    }

    setPostureStatus(currentStatus);
    setPostureMessage(currentMessage);

    setDebugInfo({ 
      angle: Math.round(smoothAngle), 
      conf: Number(activeConf.toFixed(2)),
      state: pushUpStateRef.current,
      shoulderDiff: Math.round(shoulderDiff)
    });

    // --- 5. COUNTING STATE MACHINE ---
    if (appStateRef.current === AppState.WORKOUT && allowCounting) {
        const currentState = pushUpStateRef.current;

        if (currentState === PushUpState.IDLE || currentState === PushUpState.UP) {
          if (smoothAngle < DOWN_THRESHOLD) {
            pushUpStateRef.current = PushUpState.DOWN;
            setFeedback("Suba!");
            playFeedbackSound('start'); 
          } else if (currentState === PushUpState.IDLE && smoothAngle > UP_THRESHOLD) {
            pushUpStateRef.current = PushUpState.UP;
            setFeedback("Desça");
          }
        } else if (currentState === PushUpState.DOWN) {
          if (smoothAngle > UP_THRESHOLD) {
            pushUpStateRef.current = PushUpState.UP;
            setCount(c => c + 1);
            playFeedbackSound('count');
            setFeedback("Boa!");
          }
        }
    } else if (appStateRef.current === AppState.WORKOUT && !allowCounting) {
        // If workout is active but posture is bad, show feedback
        setFeedback(currentMessage);
    }
  };

  const loop = async () => {
    // 1. Safety Check: If detector is missing, wait.
    if (!detectorRef.current) {
        requestRef.current = requestAnimationFrame(loop);
        return;
    }

    // 2. CRITICAL FIX: Check if video is actually ready and has dimensions.
    // This prevents the "Requested texture size [0x0]" error.
    if (!videoRef.current || videoRef.current.readyState < 2 || videoRef.current.videoWidth === 0) {
        requestRef.current = requestAnimationFrame(loop);
        return;
    }

    try {
      const poses = await detectorRef.current.estimatePoses(videoRef.current, {
        maxPoses: 1,
        flipHorizontal: false,
      });

      setPoses(poses);

      if (poses.length > 0) {
        processPose(poses[0]);
      }
    } catch (e) {
      // Log only if it's not the texture size error (though the check above should prevent it)
      if (!(e instanceof Error) || !e.message.includes('texture size')) {
         console.warn("Error detecting pose", e);
      }
    }

    requestRef.current = requestAnimationFrame(loop);
  };

  useEffect(() => {
    const init = async () => {
      await initTF();
      const cameraSuccess = await setupCamera();
      
      if (cameraSuccess) {
        console.log("Câmera iniciada com sucesso. Iniciando loop.");
        setAppState(AppState.IDLE);
        requestRef.current = requestAnimationFrame(loop);
      } else {
        console.error("Falha ao iniciar câmera. Loop cancelado.");
      }
    };
    init();

    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
      if (timerRef.current !== null) clearInterval(timerRef.current);
    };
  }, []);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  // Helper for UI colors
  const getStatusColor = (s: PostureStatus) => {
    if (s === 'OK') return 'bg-green-500 shadow-[0_0_10px_#00FF88]';
    if (s === 'WARN') return 'bg-yellow-500 shadow-[0_0_10px_#FFD700]';
    return 'bg-red-500 shadow-[0_0_10px_#FF3B5C]';
  };

  return (
    <div className="relative w-full h-screen flex flex-col items-center justify-center bg-slate-900">
      
      {/* Debug Panel */}
      <div className="absolute top-20 left-4 z-50">
        <button 
          onClick={() => setDebugMode(!debugMode)}
          className="text-[10px] text-gray-500 hover:text-white uppercase tracking-wider mb-2"
        >
          {debugMode ? 'Ocultar Debug' : 'Mostrar Debug'}
        </button>
        {debugMode && (
          <div className="bg-black/80 p-4 rounded text-xs font-mono text-green-400 border border-green-900 shadow-xl">
             <p>ESTADO APP: {appState}</p>
             <p>ESTADO FLEX: {debugInfo.state}</p>
             <p>ÂNGULO: {debugInfo.angle}°</p>
             <p>DIF OMBROS: {debugInfo.shoulderDiff}px</p>
             <p>CONFIANÇA: {debugInfo.conf}</p>
          </div>
        )}
      </div>

      {/* Header / HUD */}
      <div className="absolute top-0 w-full z-20 p-4 flex justify-between items-start bg-gradient-to-b from-black/70 to-transparent">
        <div>
          <h1 className="text-2xl font-bold text-cyan-400 tracking-wider">CYBERPUSH</h1>
          <div className="flex items-center space-x-2 mt-1">
            <div className={`w-3 h-3 rounded-full transition-colors duration-300 ${getStatusColor(postureStatus)}`}></div>
            <span className={`text-xs font-mono font-bold transition-colors duration-300 ${postureStatus === 'WARN' ? 'text-yellow-400' : postureStatus === 'OK' ? 'text-green-400' : 'text-red-400'}`}>
              {postureMessage}
            </span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-4xl font-mono font-bold text-white tabular-nums">
            {formatTime(timer)}
          </div>
          <div className="text-xs text-cyan-300">DURAÇÃO</div>
        </div>
      </div>

      {/* Main Viewport */}
      <div className="relative w-full max-w-2xl aspect-[3/4] md:aspect-[4/3] bg-black rounded-xl overflow-hidden shadow-[0_0_50px_rgba(0,217,255,0.1)] border border-slate-700">
        
        {/* Loading State */}
        {(appState === AppState.LOADING) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center z-30 bg-slate-900">
            <div className="w-12 h-12 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin mb-4"></div>
            <p className="text-cyan-400 font-mono animate-pulse">CARREGANDO IA...</p>
          </div>
        )}

        {/* Video Element */}
        <video 
          ref={videoRef} 
          width={VIDEO_WIDTH}
          height={VIDEO_HEIGHT}
          className="absolute inset-0 w-full h-full object-cover mirror"
          playsInline
          muted
        />

        {/* Overlay Canvas */}
        <SkeletonOverlay 
          keypoints={poses.length > 0 ? poses[0].keypoints : []} 
          width={VIDEO_WIDTH}
          height={VIDEO_HEIGHT}
          isCorrectForm={postureStatus === 'OK'}
        />
        
        {/* Depth Progress Bar */}
        <div className="absolute right-4 top-1/2 -translate-y-1/2 h-48 w-4 bg-slate-800/80 rounded-full overflow-hidden border border-slate-600">
            <div 
              className={`absolute bottom-0 left-0 w-full transition-all duration-200 ${repProgress >= 100 ? 'bg-green-400' : 'bg-cyan-500'}`}
              style={{ height: `${repProgress}%` }}
            />
            {/* Target Line */}
            <div className="absolute top-0 w-full h-[2px] bg-white opacity-50" />
        </div>

        {/* Feedback Text Overlay */}
        <div className="absolute bottom-20 left-0 w-full text-center pointer-events-none">
          <p className={`text-2xl font-bold drop-shadow-md tracking-wider uppercase animate-bounce ${postureStatus === 'WARN' ? 'text-yellow-400' : 'text-white'}`}>
            {feedback}
          </p>
        </div>
      </div>

      {/* Big Counter Footer */}
      <div className="absolute bottom-0 w-full bg-slate-800/80 backdrop-blur-md p-6 flex items-center justify-between border-t border-cyan-900/50 z-20">
        <div className="flex flex-col">
          <span className="text-cyan-500 text-sm font-bold tracking-widest uppercase">Repetições</span>
          <span className="text-6xl font-black text-white leading-none font-mono" style={{ textShadow: '0 0 20px rgba(0,255,136,0.5)' }}>
            {count}
          </span>
        </div>

        <div>
          {appState === AppState.IDLE ? (
             <button 
             onClick={startWorkout}
             className="bg-cyan-500 hover:bg-cyan-400 text-slate-900 font-bold py-4 px-12 rounded-full transition-all transform hover:scale-105 shadow-[0_0_20px_rgba(0,217,255,0.4)]"
           >
             INICIAR
           </button>
          ) : appState === AppState.WORKOUT ? (
            <button 
            onClick={stopWorkout}
            className="bg-red-500 hover:bg-red-400 text-white font-bold py-4 px-12 rounded-full transition-all shadow-[0_0_20px_rgba(255,59,92,0.4)]"
          >
            PARAR
          </button>
          ) : (
            <button 
              onClick={resetApp}
              className="bg-white hover:bg-gray-200 text-slate-900 font-bold py-4 px-12 rounded-full transition-all"
            >
              REINICIAR
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default App;
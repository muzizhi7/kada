import { useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import { createKadaScene, cloneKadaInstance, loadKadaModelTemplate } from "./kada-model";

export type CompanionMood = "idle" | "working" | "waiting" | "happy" | "error" | "sleep";

export type CompanionPointerState = {
  x: number;
  y: number;
  hovering: boolean;
};

type MoodPreset = {
  eyeScaleX: number;
  eyeScaleY: number;
  eyeColor: number;
  eyeEmissive: number;
  eyeIntensity: number;
  basePitch: number;
  baseYaw: number;
  baseRoll: number;
  bobAmp: number;
  bobSpeed: number;
  swayAmp: number;
  swaySpeed: number;
  yOffset: number;
  pulseSpeed: number;
  pulseAmp: number;
  allowBlink: boolean;
};

const MOOD_PRESETS: Record<CompanionMood, MoodPreset> = {
  idle: {
    eyeScaleX: 1,
    eyeScaleY: 1,
    eyeColor: 0xbaf8d4,
    eyeEmissive: 0x52e89d,
    eyeIntensity: 0.72,
    basePitch: 0.13,
    baseYaw: 0.34,
    baseRoll: 0,
    bobAmp: 0.042,
    bobSpeed: 1.85,
    swayAmp: 0.09,
    swaySpeed: 0.85,
    yOffset: 0.04,
    pulseSpeed: 1.6,
    pulseAmp: 0.08,
    allowBlink: true,
  },
  working: {
    eyeScaleX: 1.15,
    eyeScaleY: 0.46,
    eyeColor: 0xb5fce8,
    eyeEmissive: 0x3ce8c0,
    eyeIntensity: 0.95,
    basePitch: 0.18,
    baseYaw: 0.26,
    baseRoll: 0,
    bobAmp: 0.045,
    bobSpeed: 5.0,
    swayAmp: 0.06,
    swaySpeed: 2.6,
    yOffset: 0.05,
    pulseSpeed: 5.0,
    pulseAmp: 0.22,
    allowBlink: false,
  },
  waiting: {
    eyeScaleX: 1.02,
    eyeScaleY: 1.05,
    eyeColor: 0xffeeb8,
    eyeEmissive: 0xf5b841,
    eyeIntensity: 0.82,
    basePitch: 0.1,
    baseYaw: 0.28,
    baseRoll: 0.08,
    bobAmp: 0.032,
    bobSpeed: 1.6,
    swayAmp: 0.15,
    swaySpeed: 1.25,
    yOffset: 0.04,
    pulseSpeed: 2.4,
    pulseAmp: 0.16,
    allowBlink: true,
  },
  happy: {
    eyeScaleX: 1.12,
    eyeScaleY: 0.78,
    eyeColor: 0xb8fad2,
    eyeEmissive: 0x45eb94,
    eyeIntensity: 0.98,
    basePitch: 0.06,
    baseYaw: 0.24,
    baseRoll: 0,
    bobAmp: 0.085,
    bobSpeed: 5.4,
    swayAmp: 0.18,
    swaySpeed: 3.6,
    yOffset: 0.07,
    pulseSpeed: 4.5,
    pulseAmp: 0.2,
    allowBlink: false,
  },
  error: {
    eyeScaleX: 1.04,
    eyeScaleY: 0.72,
    eyeColor: 0xffc4cb,
    eyeEmissive: 0xf05268,
    eyeIntensity: 0.9,
    basePitch: 0.18,
    baseYaw: 0.32,
    baseRoll: -0.06,
    bobAmp: 0.018,
    bobSpeed: 2.0,
    swayAmp: 0.04,
    swaySpeed: 1.2,
    yOffset: 0.02,
    pulseSpeed: 4.2,
    pulseAmp: 0.22,
    allowBlink: false,
  },
  sleep: {
    eyeScaleX: 1.08,
    eyeScaleY: 0.16,
    eyeColor: 0xabd4c4,
    eyeEmissive: 0x6c9c90,
    eyeIntensity: 0.34,
    basePitch: 0.24,
    baseYaw: 0.38,
    baseRoll: -0.04,
    bobAmp: 0.014,
    bobSpeed: 0.9,
    swayAmp: 0.025,
    swaySpeed: 0.45,
    yOffset: -0.02,
    pulseSpeed: 0.9,
    pulseAmp: 0.06,
    allowBlink: false,
  },
};

export interface Kada3DAvatarProps {
  mood: CompanionMood;
  pokeCount: number;
  pointerRef: RefObject<CompanionPointerState>;
  onReady: () => void;
  onError: () => void;
}

export default function Kada3DAvatar({
  mood,
  pokeCount,
  pointerRef,
  onReady,
  onError,
}: Kada3DAvatarProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const moodRef = useRef<CompanionMood>(mood);
  const pokeStateRef = useRef({ lastCount: pokeCount, taps: 0, startTime: -10, duration: 0 });
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);

  moodRef.current = mood;
  onReadyRef.current = onReady;
  onErrorRef.current = onError;

  useEffect(() => {
    const poke = pokeStateRef.current;
    if (pokeCount === poke.lastCount) return;
    poke.lastCount = pokeCount;
    const now = performance.now() / 1000;
    if (now < poke.startTime + poke.duration) return;
    poke.startTime = now;
    poke.duration = ++poke.taps % 5 === 0 ? .68 : .92;
  }, [pokeCount]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const ownedMaterials: THREE.Material[] = [];

    const fail = () => {
      if (!disposed) onErrorRef.current();
    };

    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      fail();
      return;
    }

    const canvas = renderer.domElement;
    canvas.className = "mascot-canvas";
    canvas.setAttribute("aria-hidden", "true");
    const { scene, camera, pmrem, envTarget } = createKadaScene(renderer);

    const updateSize = () => {
      if (!renderer || !container) return;
      const width = Math.max(1, Math.round(container.clientWidth || container.getBoundingClientRect().width));
      const height = Math.max(1, Math.round(container.clientHeight || container.getBoundingClientRect().height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };

    container.appendChild(canvas);
    updateSize();

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateSize);
      resizeObserver.observe(container);
    }

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
      fail();
    };
    canvas.addEventListener("webglcontextlost", handleContextLost);

    const startClock = performance.now() / 1000;
    let instance: ReturnType<typeof cloneKadaInstance> | null = null;
    let currentYaw = MOOD_PRESETS[moodRef.current].baseYaw;
    let currentPitch = MOOD_PRESETS[moodRef.current].basePitch;
    let currentRoll = MOOD_PRESETS[moodRef.current].baseRoll;
    let currentY = MOOD_PRESETS[moodRef.current].yOffset;
    let currentScale = 1;
    let currentEyeScaleX = MOOD_PRESETS[moodRef.current].eyeScaleX;
    let currentEyeScaleY = MOOD_PRESETS[moodRef.current].eyeScaleY;
    const currentEyeColor = new THREE.Color(MOOD_PRESETS[moodRef.current].eyeColor);
    const currentEyeEmissive = new THREE.Color(MOOD_PRESETS[moodRef.current].eyeEmissive);
    const targetColor = new THREE.Color();
    const targetEmissive = new THREE.Color();
    let currentEyeIntensity = MOOD_PRESETS[moodRef.current].eyeIntensity;
    let lastFrameTime = startClock;
    let firstFrameNotified = false;

    const renderFrame = (nowMs: number) => {
      if (disposed || !renderer || !instance) return;
      if (document.hidden) {
        frameId = 0;
        return;
      }

      const now = nowMs / 1000;
      const dt = Math.min(0.05, Math.max(0.001, now - lastFrameTime));
      lastFrameTime = now;
      const t = now - startClock;
      const smooth = 1 - Math.exp(-8.5 * dt);

      const activeMood = moodRef.current;
      const preset = MOOD_PRESETS[activeMood];
      const pointer = pointerRef.current;

      const lookYaw = pointer?.hovering ? pointer.x * 0.36 : 0;
      const lookPitch = pointer?.hovering ? pointer.y * 0.2 : 0;
      const hoverLift = pointer?.hovering ? 0.04 : 0;
      const hoverScale = pointer?.hovering ? 1.05 : 1;

      const poke = pokeStateRef.current;
      const progress = poke.duration ? THREE.MathUtils.clamp((now - poke.startTime) / poke.duration, 0, 1) : 1;
      const turn = poke.taps % 5 === 0;
      const join = instance.assemble(turn ? 0 : progress);
      const spin = turn ? THREE.MathUtils.smoothstep(progress, 0, 1) : 0;
      const hop = Math.sin(spin * Math.PI);

      const bob =
        activeMood === "happy"
          ? Math.abs(Math.sin(t * preset.bobSpeed)) * preset.bobAmp
          : Math.sin(t * preset.bobSpeed) * preset.bobAmp;
      const sway = Math.sin(t * preset.swaySpeed) * preset.swayAmp;
      const errorShake =
        activeMood === "error" ? Math.sin(t * 14) * 0.07 * Math.max(0, Math.sin(t * 1.6)) : 0;
      const waitRoll =
        activeMood === "waiting" ? Math.sin(t * 1.45) * 0.07 + preset.baseRoll : preset.baseRoll;

      const targetYaw = preset.baseYaw + sway + lookYaw + errorShake;
      const targetPitch = preset.basePitch + lookPitch + (activeMood === "working" ? Math.sin(t * 5.0) * 0.035 : 0);
      const targetRoll = waitRoll + (pointer?.hovering ? -pointer.x * 0.05 : 0);
      const targetY = preset.yOffset + bob + hoverLift;

      currentYaw += (targetYaw - currentYaw) * smooth;
      currentPitch += (targetPitch - currentPitch) * smooth;
      currentRoll += (targetRoll - currentRoll) * smooth;
      currentY += (targetY - currentY) * smooth;
      currentScale += (hoverScale - currentScale) * smooth;

      // Face forward while apart so neither side can cover the eyes, even under the pointer.
      const follow = 1 - join.open;
      instance.rig.position.set(0, currentY * follow + join.lift + hop * .18, 0);
      instance.rig.rotation.set(currentPitch * follow, currentYaw * follow + spin * Math.PI * 2, currentRoll * follow);
      instance.rig.scale.setScalar((instance.rig.userData.baseScale as number) *
        (1 + (currentScale - 1) * follow) * join.scale * (1 - .12 * hop));

      let blinkFactor = 1;
      if (preset.allowBlink) {
        const blinkCycle = t % 4.4;
        if (blinkCycle > 4.22) {
          const b = (blinkCycle - 4.22) / 0.18;
          blinkFactor = Math.max(0.12, Math.abs(Math.cos(b * Math.PI)));
        }
      }

      const targetEyeX = preset.eyeScaleX;
      const targetEyeY = preset.eyeScaleY * blinkFactor;
      const eyeSmooth = 1 - Math.exp(-16 * dt);
      currentEyeScaleX += (targetEyeX - currentEyeScaleX) * eyeSmooth;
      currentEyeScaleY += (targetEyeY - currentEyeScaleY) * eyeSmooth;

      instance.eyeLeft?.scale.set(currentEyeScaleX * join.eyeX, currentEyeScaleY * join.eyeY, 1);
      instance.eyeRight?.scale.set(currentEyeScaleX * join.eyeX, currentEyeScaleY * join.eyeY, 1);

      targetColor.setHex(preset.eyeColor);
      targetEmissive.setHex(preset.eyeEmissive);
      const pulse = Math.sin(t * preset.pulseSpeed) * preset.pulseAmp;
      const targetIntensity = Math.max(0.2, preset.eyeIntensity + pulse);

      currentEyeColor.lerp(targetColor, smooth);
      currentEyeEmissive.lerp(targetEmissive, smooth);
      currentEyeIntensity += (targetIntensity - currentEyeIntensity) * smooth;

      for (const eyeMat of instance.eyeMaterials) {
        eyeMat.color.copy(currentEyeColor);
        eyeMat.emissive.copy(currentEyeEmissive);
        eyeMat.emissiveIntensity = currentEyeIntensity + .5 * join.open;
      }

      renderer.render(scene, camera);

      if (!firstFrameNotified) {
        firstFrameNotified = true;
        onReadyRef.current();
      }

      frameId = requestAnimationFrame(renderFrame);
    };

    const handleVisibility = () => {
      if (!document.hidden && !disposed && instance && frameId === 0) {
        lastFrameTime = performance.now() / 1000;
        frameId = requestAnimationFrame(renderFrame);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    void loadKadaModelTemplate()
      .then((template) => {
        if (disposed || !renderer) return;
        instance = cloneKadaInstance(template);
        instance.rig.userData.baseScale = instance.rig.scale.x;
        ownedMaterials.push(...instance.clonedMaterials);
        scene.add(instance.rig);
        lastFrameTime = performance.now() / 1000;
        renderFrame(performance.now());
      })
      .catch(() => {
        fail();
      });

    return () => {
      disposed = true;
      if (frameId) cancelAnimationFrame(frameId);
      document.removeEventListener("visibilitychange", handleVisibility);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      resizeObserver?.disconnect();
      for (const mat of ownedMaterials) mat.dispose();
      envTarget?.dispose();
      pmrem?.dispose();
      renderer?.dispose();
      canvas.remove();
    };
  }, [pointerRef]);

  return <div ref={containerRef} className="mascot-stage" aria-hidden="true" />;
}

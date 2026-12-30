import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

// Shared by the interactive companion and the native desktop frame renderer.
const KADA_MODEL_URL = "/ui/kada-3d.glb";

let cachedModelPromise: Promise<THREE.Group> | null = null;

export function loadKadaModelTemplate(): Promise<THREE.Group> {
  if (!cachedModelPromise) {
    const loader = new GLTFLoader();
    cachedModelPromise = loader
      .loadAsync(KADA_MODEL_URL)
      .then((gltf) => {
        gltf.scene.updateMatrixWorld(true);
        return gltf.scene;
      })
      .catch((error) => {
        cachedModelPromise = null;
        throw error;
      });
  }
  return cachedModelPromise;
}

function recenterInPivot(obj: THREE.Object3D | undefined): THREE.Group | null {
  if (!obj || !obj.parent) return null;
  const parent = obj.parent;
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) return null;
  const worldCenter = box.getCenter(new THREE.Vector3());
  const localCenter = parent.worldToLocal(worldCenter.clone());
  const pivot = new THREE.Group();
  pivot.position.copy(localCenter);
  parent.add(pivot);
  pivot.add(obj);
  obj.position.sub(localCenter);
  return pivot;
}

// Each plated half travels as a rigid piece. The screen and eyes stay on the core.
function shell(model: THREE.Group, names: string[]) {
  const group = new THREE.Group();
  const parent = model.getObjectByName("Kada_Root")!;
  parent.add(group);
  for (const name of names) group.add(model.getObjectByName(name)!);
  return recenterInPivot(group)!;
}

const ramp = (t: number, start: number, end: number) => THREE.MathUtils.smoothstep(t, start, end);

function assembleMotion(model: THREE.Group) {
  const left = shell(model, ["Left_Purple_Module", "Left_Purple_Backing", "Connector_Top", "Foot_Left"]);
  const right = shell(model, ["Right_Lilac_Module", "Right_Lilac_Backing", "Connector_Bottom", "Foot_Right"]);
  const homeL = left.position.clone(), homeR = right.position.clone();
  // Absolute poses let the native atlas and real-time avatar use exactly the same motion.
  return (t: number) => {
    const windup = ramp(t, 0, .09) - ramp(t, .09, .18);
    const open = ramp(t, .09, .41) - ramp(t, .56, .76);
    const bounce = ramp(t, .76, .83) - ramp(t, .83, 1);
    const impact = ramp(t, .66, .76) - ramp(t, .76, .87);
    const gap = 1.16 * open + .08 * bounce - .035 * windup;
    left.position.set(homeL.x - gap, homeL.y + .15 * open, homeL.z);
    right.position.set(homeR.x + gap, homeR.y - .07 * open, homeR.z);
    left.rotation.z = .14 * open - .045 * impact;
    right.rotation.z = -.14 * open + .045 * impact;
    return {
      open,
      lift: .09 * open - .035 * windup - .055 * impact + .045 * bounce,
      scale: 1 / (1 + .83 * Math.max(0, gap)),
      eyeX: 1 + .52 * open,
      eyeY: 1 + .65 * open - .72 * impact - .35 * windup,
    };
  };
}

export function cloneKadaInstance(template: THREE.Group) {
  const model = template.clone(true);
  model.updateMatrixWorld(true);

  const eyeMaterials: THREE.MeshStandardMaterial[] = [];
  const clonedMaterials: THREE.Material[] = [];

  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const isEye = node.name === "Eye_Left_Idle" || node.name === "Eye_Right_Idle";
    const cloneMat = (material: THREE.Material) => {
      const cloned = material.clone();
      clonedMaterials.push(cloned);
      if (isEye && cloned instanceof THREE.MeshStandardMaterial) {
        eyeMaterials.push(cloned);
      }
      return cloned;
    };
    if (Array.isArray(node.material)) {
      node.material = node.material.map(cloneMat);
    } else if (node.material) {
      node.material = cloneMat(node.material);
    }
  });

  const box = new THREE.Box3().setFromObject(model);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = 1.98 / maxDim;

  model.position.sub(center);
  const rig = new THREE.Group();
  rig.scale.setScalar(scale);
  rig.add(model);
  rig.updateMatrixWorld(true);

  const eyeLeft = recenterInPivot(model.getObjectByName("Eye_Left_Idle"));
  const eyeRight = recenterInPivot(model.getObjectByName("Eye_Right_Idle"));

  return { rig, eyeLeft, eyeRight, eyeMaterials, clonedMaterials, assemble: assembleMotion(model) };
}

export function createKadaScene(renderer: THREE.WebGLRenderer) {
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.94;

  const scene = new THREE.Scene();

  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.48;
  roomEnv.dispose();

  const hemi = new THREE.HemisphereLight(0xf6f5ff, 0xc3b9e2, 0.52);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfffdf9, 1.15);
  keyLight.position.set(-3.4, 4.6, 4.2);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xf2f4ff, 0.42);
  fillLight.position.set(4.2, 2.0, 2.8);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xe6dcff, 0.65);
  rimLight.position.set(2.4, 3.6, -4.2);
  scene.add(rimLight);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
  camera.position.set(0, 0.08, 4.05);
  camera.lookAt(0, 0.02, 0);
  return { scene, camera, pmrem, envTarget };
}

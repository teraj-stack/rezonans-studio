import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AudioEngine } from '../audio/AudioEngine';
import { HapticEngine, HapticTelemetry } from '../audio/HapticEngine';
import { SpatialParams, SynthParams } from '../types/synth';

interface TriangularMembrane3DProps {
  audioEngine: AudioEngine;
  hapticEngine: HapticEngine;
  synth: SynthParams;
  spatial: SpatialParams;
  isPlaying: boolean;
  onHapticTelemetry?: (t: HapticTelemetry) => void;
  onSpatialOrbitTick?: (x: number, y: number, z: number) => void;
}

type CameraPreset = 'iso' | 'front' | 'top' | 'profile';
type MeshRenderMode = 'hybrid' | 'wireframe' | 'chladni';

interface MembraneMeshData {
  geometry: THREE.BufferGeometry;
  baseX: Float32Array;
  baseZ: Float32Array;
  radii: Float32Array;
  angles: Float32Array;
  heights: Float32Array;
  velocities: Float32Array;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Generates a concentric hexagonal triangular lattice (near-equilateral triangles)
 * spanning a circular acoustic membrane of radius R.
 */
function buildTriangularMembraneGeometry(radius: number, rings: number): MembraneMeshData {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Center vertex (index 0)
  positions.push(0, 0, 0);
  colors.push(0.14, 0.17, 0.23);

  const ringStarts: number[] = [0];

  for (let r = 1; r <= rings; r++) {
    ringStarts.push(positions.length / 3);
    const count = r * 6;
    const dist = (r / rings) * radius;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      positions.push(x, 0, z);
      colors.push(0.14, 0.17, 0.23);
    }
  }

  // Ring 0 -> Ring 1 (6 central triangles)
  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6;
    indices.push(0, ringStarts[1] + next, ringStarts[1] + i);
  }

  // Ring r -> Ring r+1 (hexagonal sector triangulation)
  for (let r = 1; r < rings; r++) {
    const innerStart = ringStarts[r];
    const outerStart = ringStarts[r + 1];
    const innerCount = r * 6;
    const outerCount = (r + 1) * 6;

    for (let sector = 0; sector < 6; sector++) {
      for (let step = 0; step < r; step++) {
        const i0 = innerStart + ((sector * r + step) % innerCount);
        const i1 = innerStart + ((sector * r + step + 1) % innerCount);
        const o0 = outerStart + ((sector * (r + 1) + step) % outerCount);
        const o1 = outerStart + ((sector * (r + 1) + step + 1) % outerCount);

        indices.push(i0, o1, o0);
        indices.push(i0, i1, o1);
      }
      // Corner triangle for the extra outer segment in each 60-deg sector
      const iCorner = innerStart + ((sector * r + r) % innerCount);
      const oPrev = outerStart + ((sector * (r + 1) + r) % outerCount);
      const oCorner = outerStart + ((sector * (r + 1) + r + 1) % outerCount);
      indices.push(iCorner, oCorner, oPrev);
    }
  }

  const vertexCount = positions.length / 3;
  const baseX = new Float32Array(vertexCount);
  const baseZ = new Float32Array(vertexCount);
  const radii = new Float32Array(vertexCount);
  const angles = new Float32Array(vertexCount);
  const heights = new Float32Array(vertexCount);
  const velocities = new Float32Array(vertexCount);

  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const z = positions[i * 3 + 2];
    baseX[i] = x;
    baseZ[i] = z;
    radii[i] = Math.min(1, Math.hypot(x, z) / radius);
    angles[i] = Math.atan2(z, x);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  return {
    geometry,
    baseX,
    baseZ,
    radii,
    angles,
    heights,
    velocities,
    vertexCount,
    triangleCount: indices.length / 3,
  };
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 22, 128, 128, 126);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.65, 'rgba(0, 0, 0, 0.34)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDialRingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);
  ctx.translate(256, 256);

  // Calibrated azimuth scale ticks
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 30 === 0;
    const r0 = isMajor ? 216 : 226;
    const r1 = 242;
    ctx.beginPath();
    ctx.moveTo(Math.cos(rad) * r0, Math.sin(rad) * r0);
    ctx.lineTo(Math.cos(rad) * r1, Math.sin(rad) * r1);
    ctx.strokeStyle = isMajor ? 'rgba(245, 158, 11, 0.52)' : 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = isMajor ? 2 : 1;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(0, 0, 244, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Pre-allocated vectors for zero-GC render loop
const _camTargetPos = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3(0, 0, 0);

const CAMERA_PRESETS: Record<CameraPreset, [number, number, number]> = {
  iso: [4.2, 3.6, 5.1],
  front: [0, 1.35, 6.4],
  top: [0.01, 7.2, 0.65],
  profile: [6.4, 1.45, 0.2],
};

export const TriangularMembrane3D: React.FC<TriangularMembrane3DProps> = ({
  audioEngine,
  hapticEngine,
  synth,
  spatial,
  isPlaying,
  onHapticTelemetry,
  onSpatialOrbitTick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('iso');
  const [meshMode, setMeshMode] = useState<MeshRenderMode>('hybrid');
  const [webglError, setWebglError] = useState<string | null>(null);
  const [stats, setStats] = useState({ triangles: 0, modeLabel: 'J₀(r)', rmsPct: 0, freqHz: 55 });

  // Store latest props in refs so WebGL scene mounts strictly ONCE
  const synthRef = useRef(synth);
  const spatialRef = useRef(spatial);
  const isPlayingRef = useRef(isPlaying);
  const meshModeRef = useRef(meshMode);
  const hapticCbRef = useRef(onHapticTelemetry);
  const orbitCbRef = useRef(onSpatialOrbitTick);
  const camTransitionRef = useRef<{ active: boolean; target: [number, number, number] }>({
    active: false,
    target: CAMERA_PRESETS.iso,
  });

  synthRef.current = synth;
  spatialRef.current = spatial;
  isPlayingRef.current = isPlaying;
  meshModeRef.current = meshMode;
  hapticCbRef.current = onHapticTelemetry;
  orbitCbRef.current = onSpatialOrbitTick;

  const triggerCameraPreset = (preset: CameraPreset) => {
    setCameraPreset(preset);
    camTransitionRef.current = {
      active: true,
      target: CAMERA_PRESETS[preset],
    };
  };

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    // Software WebGL detection from GPU renderer string
    const isSoftwareGl = (() => {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL nie jest dostępny w tej przeglądarce.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = Math.max(300, mount.clientWidth);
    const initH = Math.max(240, mount.clientHeight);
    renderer.setSize(initW, initH);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090b10');
    scene.fog = new THREE.FogExp2('#090b10', 0.048);

    // Mandatory studio environment map via RoomEnvironment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, initW / initH, 0.1, 80);
    camera.position.set(...CAMERA_PRESETS.iso);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 3.2;
    controls.maxDistance = 12.5;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.target.set(0, 0, 0);

    const onControlStart = () => {
      camTransitionRef.current.active = false;
    };
    controls.addEventListener('start', onControlStart);

    // 3-Point Warm/Cool Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xa5c4e8, 0x161922, 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffe1b8, 2.2);
    keyLight.position.set(4.5, 7.2, 4.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -4.5;
      keyLight.shadow.camera.right = 4.5;
      keyLight.shadow.camera.top = 4.5;
      keyLight.shadow.camera.bottom = -4.5;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rimLight.position.set(-5.2, 3.0, -4.8);
    scene.add(rimLight);

    // Composite Acoustic Transducer Housing Group (8 distinct mechanical parts)
    const transducerGroup = new THREE.Group();
    scene.add(transducerGroup);

    const MEMBRANE_RADIUS = 2.18;
    const RINGS = 20; // 1,261 vertices, 2,400 near-equilateral triangles
    const membraneData = buildTriangularMembraneGeometry(MEMBRANE_RADIUS, RINGS);
    setStats((prev) => ({ ...prev, triangles: membraneData.triangleCount }));

    // Part 1: Hero Triangular Mesh Surface (faceted PBR catches every triangle tilt)
    const surfaceMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      flatShading: true,
      metalness: 0.52,
      roughness: 0.32,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
      side: THREE.DoubleSide,
    });
    const membraneMesh = new THREE.Mesh(membraneData.geometry, surfaceMat);
    membraneMesh.castShadow = !isSoftwareGl;
    membraneMesh.receiveShadow = !isSoftwareGl;
    transducerGroup.add(membraneMesh);

    // Part 2: Crisp Triangular Wireframe Lattice Overlay
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      wireframe: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const wireMesh = new THREE.Mesh(membraneData.geometry, wireMat);
    wireMesh.position.y = 0.004;
    transducerGroup.add(wireMesh);

    // Part 3: Elastic Rubber Suspension Surround (Torus roll)
    const surroundGeo = new THREE.TorusGeometry(MEMBRANE_RADIUS + 0.08, 0.13, 18, 72);
    surroundGeo.rotateX(Math.PI / 2);
    const surroundMat = new THREE.MeshStandardMaterial({
      color: 0x14171f,
      roughness: 0.82,
      metalness: 0.08,
    });
    const surroundMesh = new THREE.Mesh(surroundGeo, surroundMat);
    surroundMesh.position.y = -0.02;
    transducerGroup.add(surroundMesh);

    // Part 4: Machined Anodized Aluminum Bezel Flange (LatheGeometry)
    const bezelProfile = [
      new THREE.Vector2(MEMBRANE_RADIUS + 0.16, -0.42),
      new THREE.Vector2(MEMBRANE_RADIUS + 0.56, -0.42),
      new THREE.Vector2(MEMBRANE_RADIUS + 0.62, -0.32),
      new THREE.Vector2(MEMBRANE_RADIUS + 0.62, 0.04),
      new THREE.Vector2(MEMBRANE_RADIUS + 0.54, 0.13),
      new THREE.Vector2(MEMBRANE_RADIUS + 0.24, 0.13),
      new THREE.Vector2(MEMBRANE_RADIUS + 0.16, 0.03),
    ];
    const bezelGeo = new THREE.LatheGeometry(bezelProfile, 72);
    const bezelMat = new THREE.MeshPhysicalMaterial({
      color: 0x1e2430,
      metalness: 0.86,
      roughness: 0.24,
      clearcoat: 0.2,
    });
    const bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
    bezelMesh.receiveShadow = !isSoftwareGl;
    transducerGroup.add(bezelMesh);

    // Part 5: Brass Precision Inner Accent Ring
    const accentRingGeo = new THREE.TorusGeometry(MEMBRANE_RADIUS + 0.24, 0.022, 12, 72);
    accentRingGeo.rotateX(Math.PI / 2);
    const accentRingMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      metalness: 0.92,
      roughness: 0.2,
    });
    const accentRing = new THREE.Mesh(accentRingGeo, accentRingMat);
    accentRing.position.y = 0.135;
    transducerGroup.add(accentRing);

    // Part 6: 12 Instanced Hex Socket Flange Bolts
    const boltGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.07, 6);
    const boltMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.92,
      roughness: 0.26,
    });
    const bolts = new THREE.InstancedMesh(boltGeo, boltMat, 12);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const rad = MEMBRANE_RADIUS + 0.41;
      dummy.position.set(Math.cos(ang) * rad, 0.145, Math.sin(ang) * rad);
      dummy.rotation.set(0, ang, 0);
      dummy.updateMatrix();
      bolts.setMatrixAt(i, dummy.matrix);
    }
    bolts.instanceMatrix.needsUpdate = true;
    bolts.computeBoundingSphere();
    transducerGroup.add(bolts);

    // Part 7: Recessed Acoustic Chamber Basket & Magnet Core
    const chamberGeo = new THREE.CylinderGeometry(MEMBRANE_RADIUS + 0.18, MEMBRANE_RADIUS * 0.72, 0.75, 48);
    const chamberMat = new THREE.MeshStandardMaterial({
      color: 0x10131a,
      metalness: 0.65,
      roughness: 0.45,
    });
    const chamberMesh = new THREE.Mesh(chamberGeo, chamberMat);
    chamberMesh.position.y = -0.8;
    transducerGroup.add(chamberMesh);

    // Part 8: Calibrated Azimuth Dial Floor Plane & Contact Shadow
    const dialTex = createDialRingTexture();
    dialTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const dialGeo = new THREE.PlaneGeometry(7.2, 7.2);
    dialGeo.rotateX(-Math.PI / 2);
    const dialMat = new THREE.MeshBasicMaterial({
      map: dialTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const dialPlane = new THREE.Mesh(dialGeo, dialMat);
    dialPlane.position.y = -1.16;
    scene.add(dialPlane);

    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(7.6, 7.6);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.position.y = -1.19;
    scene.add(shadowPlane);

    // Spatial 3D Sound Emitter Orb + Orbit Track
    const orbitRingGeo = new THREE.RingGeometry(2.98, 3.02, 72);
    orbitRingGeo.rotateX(-Math.PI / 2);
    const orbitRingMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const orbitRing = new THREE.Mesh(orbitRingGeo, orbitRingMat);
    orbitRing.position.y = 0.2;
    scene.add(orbitRing);

    const emitterGeo = new THREE.OctahedronGeometry(0.16, 1);
    const emitterMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0891b2,
      emissiveIntensity: 1.4,
      metalness: 0.3,
      roughness: 0.2,
    });
    const emitterOrb = new THREE.Mesh(emitterGeo, emitterMat);
    scene.add(emitterOrb);

    // Acoustic pressure halo expanding during strong bass transients
    const pulseRingGeo = new THREE.RingGeometry(MEMBRANE_RADIUS + 0.1, MEMBRANE_RADIUS + 0.16, 64);
    pulseRingGeo.rotateX(-Math.PI / 2);
    const pulseRingMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pulseRing = new THREE.Mesh(pulseRingGeo, pulseRingMat);
    pulseRing.position.y = 0.16;
    scene.add(pulseRing);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Context lost/restored resilience
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('Kontekst WebGL został wstrzymany — przywracanie...');
    };
    const handleContextRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    // ResizeObserver for crisp layout adaptation
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, Math.floor(entry.contentRect.width));
        const h = Math.max(200, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(mount);

    // Animation state
    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;
    let orbitAngle = 0;
    let statsTimer = 0;
    let wavePhase = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      const s = synthRef.current;
      const sp = spatialRef.current;
      const mode = meshModeRef.current;

      // 1. Read live audio & compute sub-bass haptic drive
      const telemetry = audioEngine.getTelemetry();
      const haptic = hapticEngine.processFrame(telemetry);

      // 2. Smooth Spatial Auto-Orbit in 3D space
      let curX = sp.x;
      let curY = sp.y;
      let curZ = sp.z;
      if (sp.autoOrbit) {
        orbitAngle += dt * sp.orbitSpeed * Math.PI * 2;
        curX = Math.cos(orbitAngle) * sp.orbitRadius;
        curZ = Math.sin(orbitAngle) * sp.orbitRadius;
        curY = sp.y + Math.sin(orbitAngle * 2) * 0.45;
        audioEngine.setSpatialCoordsImmediate(curX, curY, curZ);
      }
      // Map spatial meters (-10..10) into 3D viewport coordinates (~3.2 radius)
      const orbScale = 0.42;
      emitterOrb.position.set(
        THREE.MathUtils.clamp(curX * orbScale, -3.9, 3.9),
        THREE.MathUtils.clamp(0.45 + curY * 0.25, -0.3, 2.2),
        THREE.MathUtils.clamp(curZ * orbScale, -3.9, 3.9)
      );
      emitterOrb.rotation.y += dt * 1.4;
      const orbPulse = 1 + telemetry.bassEnergy * 0.55;
      emitterOrb.scale.setScalar(orbPulse);

      const ringScale = Math.max(0.3, (sp.orbitRadius * orbScale) / 3.0);
      orbitRing.scale.set(ringScale, 1, ringScale);
      orbitRing.position.y = Math.max(-0.2, 0.2 + sp.y * 0.22);
      orbitRingMat.opacity = sp.autoOrbit ? 0.36 : 0.14;

      // 3. Real-Time Acoustic Triangular Mesh Deformation Physics
      const freq = Math.max(20, telemetry.activeFreqHz || s.baseFrequency);
      const logFreq = Math.log2(freq / 28); // 0 around 28Hz, ~5 around 900Hz
      const radialMode = Math.max(1.0, Math.min(5.5, 1.0 + logFreq * 0.85));
      const angularMode = freq < 70 ? 0 : freq < 140 ? 2 : freq < 280 ? 3 : freq < 520 ? 4 : 6;

      // Visual wave speed scales gently with frequency & responsiveness
      wavePhase += dt * (4.2 + Math.min(18, freq * 0.045));

      const ampGain = s.amplitude * (0.25 + telemetry.rms * 3.1 + telemetry.bassEnergy * 0.85);
      const idleBreath = isPlayingRef.current || telemetry.isPlaying ? 0 : 0.032;
      const stiffness = 18 + s.responsiveness * 68;
      const dampingCoeff = 4.2 + s.damping * 14.5;

      // Spatial directional tilt vector from sound source
      const dirLen = Math.max(0.001, Math.hypot(curX, curZ));
      const dirX = curX / dirLen;
      const dirZ = curZ / dirLen;
      const spatialInfluence = Math.min(0.45, Math.hypot(curX, curZ) * 0.045);

      const posAttr = membraneData.geometry.attributes.position as THREE.BufferAttribute;
      const colAttr = membraneData.geometry.attributes.color as THREE.BufferAttribute;
      const posArr = posAttr.array as Float32Array;
      const colArr = colAttr.array as Float32Array;
      const td = telemetry.timeDomain;
      const tdLen = td.length;
      const fd = telemetry.frequencyData;

      for (let i = 0; i < membraneData.vertexCount; i++) {
        const r = membraneData.radii[i];
        const ang = membraneData.angles[i];

        // Clamped circular boundary condition at membrane rim: (1 - r^2)
        const rimClamp = Math.pow(Math.max(0, 1 - r * r), 0.72);
        // Physical radial damping envelope controlled by user's Stłumienie
        const radialAtten = Math.exp(-s.damping * r * 1.9);

        // Live time-domain sample mapped radially across membrane
        const tdIdx = Math.min(tdLen - 1, Math.floor(r * (tdLen * 0.25)));
        const liveSample = td[tdIdx] || 0;

        // Live bass/mid FFT spectral bin mapped radially
        const fIdx = Math.min(64, Math.max(1, Math.floor(r * 26) + 1));
        const specSample = (fd[fIdx] || 0) / 255;

        // Standing-wave Chladni / Bessel circular drumhead mode
        const radialWave = Math.cos(r * Math.PI * radialMode - wavePhase);
        const angularWave = angularMode === 0 ? 1.0 : Math.cos(angularMode * ang + elapsed * 0.35);
        const spatialWave = 1 + (Math.cos(ang) * dirX + Math.sin(ang) * dirZ) * spatialInfluence * r;

        const targetY =
          rimClamp *
          radialAtten *
          spatialWave *
          (idleBreath * Math.cos(r * Math.PI * 1.2 - elapsed * 1.8) +
            (liveSample * 0.95 + radialWave * angularWave * (0.28 + specSample * 0.62)) * ampGain * 0.72);

        // Second-order damped harmonic oscillator per vertex for silky, physical inertia
        const curH = membraneData.heights[i];
        const accel = (targetY - curH) * stiffness - membraneData.velocities[i] * dampingCoeff;
        membraneData.velocities[i] += accel * dt;
        const nextH = THREE.MathUtils.clamp(curH + membraneData.velocities[i] * dt, -1.35, 1.35);
        membraneData.heights[i] = nextH;

        posArr[i * 3 + 1] = nextH;

        // Calibrated studio energy coloring per triangle vertex
        const absH = Math.min(1, Math.abs(nextH) * 1.55);
        const signPos = nextH >= 0 ? 1 : 0;

        if (mode === 'chladni') {
          // High-contrast nodal line visualization (dark nodal lines, luminous amber/cyan antinodes)
          const rCol = 0.08 + absH * (signPos ? 0.92 : 0.14);
          const gCol = 0.1 + absH * (signPos ? 0.56 : 0.72);
          const bCol = 0.14 + absH * (signPos ? 0.12 : 0.88);
          colArr[i * 3] = rCol;
          colArr[i * 3 + 1] = gCol;
          colArr[i * 3 + 2] = bCol;
        } else {
          // Matte obsidian carbon -> warm copper/amber on crests, cool steel-cyan on troughs
          const baseR = 0.11;
          const baseG = 0.13;
          const baseB = 0.18;
          if (signPos) {
            colArr[i * 3] = baseR + absH * 0.84;
            colArr[i * 3 + 1] = baseG + absH * 0.48;
            colArr[i * 3 + 2] = baseB + absH * 0.04;
          } else {
            colArr[i * 3] = baseR + absH * 0.04;
            colArr[i * 3 + 1] = baseG + absH * 0.52;
            colArr[i * 3 + 2] = baseB + absH * 0.68;
          }
        }
      }

      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      membraneData.geometry.computeVertexNormals();

      // Switch mesh visibility according to render mode
      surfaceMat.visible = mode !== 'wireframe';
      wireMat.opacity = mode === 'wireframe' ? 0.88 : mode === 'chladni' ? 0.24 : 0.42;
      wireMat.color.setHex(
        mode === 'wireframe'
          ? 0x22d3ee
          : telemetry.bassEnergy > 0.45
          ? 0xfbbf24
          : 0xf59e0b
      );

      // 4. Physical Chassis Resonance Micro-Vibration (driven by Haptic Engine)
      const chassisDrive = haptic.motorForce * (0.4 + s.chassisResonanceGain * 0.8);
      if (chassisDrive > 0.04) {
        const microY = Math.sin(elapsed * 95) * chassisDrive * 0.022;
        const microRot = Math.cos(elapsed * 78) * chassisDrive * 0.004;
        transducerGroup.position.y = microY;
        transducerGroup.rotation.z = microRot;
        surroundMesh.scale.set(1, 1 + chassisDrive * 0.18, 1);

        // Acoustic pressure ring around housing
        const ringExpand = 1 + ((elapsed * 1.4) % 0.65);
        pulseRing.scale.set(ringExpand, 1, ringExpand);
        pulseRingMat.opacity = Math.max(0, (1 - (ringExpand - 1) / 0.65) * chassisDrive * 0.55);
      } else {
        transducerGroup.position.y = THREE.MathUtils.damp(transducerGroup.position.y, 0, 12, dt);
        transducerGroup.rotation.z = THREE.MathUtils.damp(transducerGroup.rotation.z, 0, 12, dt);
        surroundMesh.scale.y = THREE.MathUtils.damp(surroundMesh.scale.y, 1, 12, dt);
        pulseRingMat.opacity = THREE.MathUtils.damp(pulseRingMat.opacity, 0, 10, dt);
      }

      // 5. Smooth damped camera preset transitions
      if (camTransitionRef.current.active) {
        const [tx, ty, tz] = camTransitionRef.current.target;
        _camTargetPos.set(tx, ty, tz);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, tx, 6.5, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, ty, 6.5, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, tz, 6.5, dt);
        controls.target.lerp(_camLookTarget, 1 - Math.exp(-6.5 * dt));
        if (camera.position.distanceTo(_camTargetPos) < 0.04) {
          camTransitionRef.current.active = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // Throttled UI telemetry callbacks (~15 Hz so React stays silky smooth)
      statsTimer += dt;
      if (statsTimer >= 0.066) {
        statsTimer = 0;
        const modeStr =
          angularMode === 0
            ? `J₀(${radialMode.toFixed(1)}r)`
            : `J${angularMode}(${radialMode.toFixed(1)}r)`;
        setStats({
          triangles: membraneData.triangleCount,
          modeLabel: modeStr,
          rmsPct: Math.min(100, Math.round(telemetry.rms * 240)),
          freqHz: Math.round(freq * 10) / 10,
        });
        if (hapticCbRef.current) hapticCbRef.current(haptic);
        if (sp.autoOrbit && orbitCbRef.current) {
          orbitCbRef.current(
            Math.round(curX * 10) / 10,
            Math.round(curY * 10) / 10,
            Math.round(curZ * 10) / 10
          );
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      // Clean GPU resource disposal
      membraneData.geometry.dispose();
      surfaceMat.dispose();
      wireMat.dispose();
      surroundGeo.dispose();
      surroundMat.dispose();
      bezelGeo.dispose();
      bezelMat.dispose();
      accentRingGeo.dispose();
      accentRingMat.dispose();
      boltGeo.dispose();
      boltMat.dispose();
      chamberGeo.dispose();
      chamberMat.dispose();
      dialGeo.dispose();
      dialMat.dispose();
      dialTex.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      orbitRingGeo.dispose();
      orbitRingMat.dispose();
      emitterGeo.dispose();
      emitterMat.dispose();
      pulseRingGeo.dispose();
      pulseRingMat.dispose();
      envRT.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [audioEngine, hapticEngine]);

  return (
    <div className="relative w-full h-full min-h-[340px] bg-[#090b10] rounded-lg border border-[#1f2532] overflow-hidden select-none">
      {/* Isolated WebGL mount container */}
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* WebGL fallback notice if unavailable */}
      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#090b10]/95 p-6 text-center">
          <div className="max-w-sm space-y-2">
            <p className="text-sm font-medium text-amber-400">Wizualizacja 3D</p>
            <p className="text-xs text-slate-400">{webglError}</p>
          </div>
        </div>
      )}

      {/* Minimal top-left acoustic readout (no backdrop-blur over WebGL, no pills) */}
      <div className="pointer-events-none absolute top-3 left-3.5 right-3.5 flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-slate-100 font-[var(--font-display)]">
            Membrana Akustyczna 3D
          </h2>
          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
            <span>{stats.triangles} trójkątów</span>
            <span aria-hidden="true">·</span>
            <span>Mod {stats.modeLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-400">{stats.freqHz.toFixed(1)} Hz</span>
          </div>
        </div>
        <div className="text-right font-mono tabular-nums text-[11px] text-slate-400">
          <span>Wychylenie </span>
          <span className="text-slate-100 font-medium">{stats.rmsPct}%</span>
        </div>
      </div>

      {/* Compact bottom control dock inside 3D viewport (no backdrop-filter over WebGL) */}
      <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-1 bg-[#0e1118]/92 border border-[#242b3a] rounded-md p-1">
          {(
            [
              ['iso', 'Izometria'],
              ['front', 'Front'],
              ['top', 'Góra'],
              ['profile', 'Profil'],
            ] as [CameraPreset, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => triggerCameraPreset(id)}
              className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
                cameraPreset === id
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 bg-[#0e1118]/92 border border-[#242b3a] rounded-md p-1">
          {(
            [
              ['hybrid', 'Siatka + PBR'],
              ['wireframe', 'Siatka 3D'],
              ['chladni', 'Chladni'],
            ] as [MeshRenderMode, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMeshMode(id)}
              className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
                meshMode === id
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

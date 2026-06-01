import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const isWallAttached = (name) => {
  if (!name) return false;
  const n = name.toLowerCase();
  return n.includes('window') || n.includes('door') || n.includes('painting') || n.includes('curtains') || n.includes('mirror') || n.includes('shelf') || n.includes('partition');
};

export class ThreeEngine {
  constructor(canvasContainer, onSelectCallback, onMoveCallback) {
    this.container = canvasContainer;
    this.onSelect = onSelectCallback;
    this.onMove = onMoveCallback;
    
    this.itemsMap = new Map(); // database of active 3D meshes in scene
    this.selectedItem = null;
    this.outlineHelper = null;
    this.floorMesh = null;
    this.wallGroup = null;
    this.wallShellMesh = null;

    // Multi-Room Maps
    this.floorsMap = new Map();
    this.wallsMap = new Map();
    this.wallShellsMap = new Map();

    // First-Person Walking Mode State
    this.isWalkingMode = false;
    this.walkKeys = { w: false, a: false, s: false, d: false };
    this.mouseLook = { active: false, yaw: 0, pitch: 0, prevX: 0, prevY: 0 };
    this.activeRoomCenter = null;
    this.activeRoomSize = null;
    this.onExitWalkingMode = null; // Callback mapped from main.js
    this.onRoomTransition = null;  // Callback(newRoomId) when player walks through a door
    this.roomRegistry = [];        // Array of { id, center: {x,z}, size: {width,length} }

    // Drag-and-drop state variables
    this.isDragging = false;
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.dragIntersection = new THREE.Vector3();
    this.dragOffset = new THREE.Vector3();
    this.draggedWallSide = null;

    // Interactive Paintbrush States
    this.paintbrushActive = false;
    this.onPaintbrushApply = null;
    this.hoveredPaintMesh = null;

    this.initMaterials();
    this.initScene();
    this.initLights();
    this.initHelpers();
    this.animate();

    // Event bindings
    this.setupInteractions();
  }

  initMaterials() {
    // Dynamic Materials Database for dynamic swatches swapping
    this.materialsDb = {
      // Fabrics
      'navy-velvet': new THREE.MeshStandardMaterial({ color: '#1e3a8a', roughness: 0.6, metalness: 0.1 }),
      'forest-velvet': new THREE.MeshStandardMaterial({ color: '#064e3b', roughness: 0.6, metalness: 0.1 }),
      'cognac-leather': new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.3, metalness: 0.15 }),
      'onyx-leather': new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.25, metalness: 0.1 }),
      'boucle-cream': new THREE.MeshStandardMaterial({ color: '#f5f5f4', roughness: 0.9 }),
      'charcoal-fabric': new THREE.MeshStandardMaterial({ color: '#374151', roughness: 0.8 }),
      
      // Woods
      'walnut': new THREE.MeshStandardMaterial({ color: '#3b1c0a', roughness: 0.55 }),
      'oak': new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.6 }),
      'cherry': new THREE.MeshStandardMaterial({ color: '#7c2d12', roughness: 0.45 }),
      'white-lacquer': new THREE.MeshStandardMaterial({ color: '#f3f4f6', roughness: 0.25 }),
      
      // Metals
      'brushed-gold': new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.9, roughness: 0.2 }),
      'chrome': new THREE.MeshStandardMaterial({ color: '#e4e4e7', metalness: 0.95, roughness: 0.1 }),
      'matte-black': new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.5, roughness: 0.6 })
    };
  }

  initScene() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;

    // Create Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0d0f14');
    this.scene.fog = new THREE.FogExp2('#0d0f14', 0.05);

    // Create Camera
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    this.camera.position.set(6, 7, 9);

    // Create Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    // Clear previous canvas
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05; // Don't go below floor
    this.controls.minDistance = 2;
    this.controls.maxDistance = 25;
    this.controls.target.set(0, 0.5, 0);

    // Resize Handler
    window.addEventListener('resize', this.onWindowResize.bind(this));
  }

  initLights() {
    // Ambient Light
    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.35);
    this.scene.add(this.ambientLight);

    // Directional sunlight
    this.sunLight = new THREE.DirectionalLight('#fff5e6', 0.95);
    this.sunLight.position.set(7, 10, 4);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 25;
    
    const d = 6;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    // Soft filling light
    this.fillLight = new THREE.DirectionalLight('#90b0ff', 0.25);
    this.fillLight.position.set(-6, 3, -6);
    this.scene.add(this.fillLight);
  }

  initHelpers() {
    // Selection outline helper
    const boxGeom = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(boxGeom);
    this.outlineHelper = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: '#a855f7', linewidth: 2 })
    );
    this.outlineHelper.visible = false;
    this.scene.add(this.outlineHelper);

    // Precise CAD-like Grid Helper for aligning design elements
    this.gridHelper = new THREE.GridHelper(30, 30, '#a855f7', 'rgba(255, 255, 255, 0.05)');
    this.gridHelper.position.y = 0.02; // slightly above floor level to prevent z-fighting
    this.gridHelper.material.opacity = 0.4;
    this.gridHelper.material.transparent = true;
    this.scene.add(this.gridHelper);

    // Interactive Raycaster
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
  }

  onWindowResize() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  animate() {
    requestAnimationFrame(this.animate.bind(this));

    // Smooth door interpolation & Walkthrough proximity triggers
    this.itemsMap.forEach((group) => {
      // 1. Standard swinging/sliding doors (connecting doors, sliding glass doors)
      if (group.userData && group.userData.doorType) {
        // Proximity detection in Walkthrough Mode
        if (this.isWalkingMode) {
          const camPos = this.camera.position;
          const doorPos = group.position;
          const dx = camPos.x - doorPos.x;
          const dz = camPos.z - doorPos.z;
          const distance = Math.sqrt(dx * dx + dz * dz);
          
          if (distance < 1.5) {
            group.userData.isOpen = true;
          } else if (distance > 1.8) {
            group.userData.isOpen = false;
          }
        }

        // Smoothly interpolate openProgress (fast, snappy response)
        const targetProgress = group.userData.isOpen ? 1.0 : 0.0;
        const diff = targetProgress - group.userData.openProgress;
        
        if (Math.abs(diff) > 0.001) {
          group.userData.openProgress += diff * 0.18;
        } else {
          group.userData.openProgress = targetProgress;
        }

        const progress = group.userData.openProgress;

        // Apply physical transformations
        if (group.userData.doorType === 'swing') {
          const hinge = group.userData.hingePivot;
          if (hinge) {
            hinge.rotation.y = progress * group.userData.openRotation;
          }
        } else if (group.userData.doorType === 'slide') {
          const slidePane = group.userData.slidingPane;
          if (slidePane) {
            slidePane.position.x = group.userData.closedX + progress * (group.userData.openX - group.userData.closedX);
          }
        }
      }

      // 2. Wardrobe & Modular Kitchen Counter cabinet doors swing hinges animation
      if (group.userData && (group.userData.hingeL || group.userData.hingeR)) {
        const targetProgress = group.userData.isOpen ? 1.0 : 0.0;
        const diff = targetProgress - (group.userData.doorOpenProgress || 0);
        
        if (Math.abs(diff) > 0.001) {
          group.userData.doorOpenProgress = (group.userData.doorOpenProgress || 0) + diff * 0.12;
        } else {
          group.userData.doorOpenProgress = targetProgress;
        }
        
        const progress = group.userData.doorOpenProgress;
        if (group.userData.hingeL) {
          // Open left door pivoting outward (rotate negative Y for left hinge)
          group.userData.hingeL.rotation.y = -Math.PI * 0.75 * progress;
        }
        if (group.userData.hingeR) {
          // Open right door pivoting outward (rotate positive Y for right hinge)
          group.userData.hingeR.rotation.y = Math.PI * 0.75 * progress;
        }
      }

      // 3. Desk & Side Table sliding drawers Z-axis offset animation
      if (group.userData && group.userData.drawerGroup) {
        const targetProgress = group.userData.isOpen ? 1.0 : 0.0;
        const diff = targetProgress - (group.userData.drawerProgress || 0);
        
        if (Math.abs(diff) > 0.001) {
          group.userData.drawerProgress = (group.userData.drawerProgress || 0) + diff * 0.12;
        } else {
          group.userData.drawerProgress = targetProgress;
        }
        
        const progress = group.userData.drawerProgress;
        // Slide drawer outward along Z axis (0.35m sliding distance)
        group.userData.drawerGroup.position.z = progress * 0.35;
      }
    });

    // 4. TV retro synthwave animated visualizer screens rendering loop
    if (this.animatedTVs && this.animatedTVs.length > 0) {
      this.animatedTVs.forEach(tv => {
        if (tv.userData && tv.userData.screenPower) {
          const canvas = tv.userData.tvCanvas;
          const texture = tv.userData.tvTexture;
          if (canvas && texture) {
            const ctx = canvas.getContext('2d');
            const w = canvas.width;
            const h = canvas.height;
            tv.userData.tvTimer = (tv.userData.tvTimer || 0) + 1;
            const t = tv.userData.tvTimer;

            // Clear screen / Deep synthwave base purple
            ctx.fillStyle = '#0b001a';
            ctx.fillRect(0, 0, w, h);

            // 4a. Draw neon horizon sunset gradient
            const grad = ctx.createLinearGradient(0, 0, 0, h);
            grad.addColorStop(0, '#ff007f'); // hot pink
            grad.addColorStop(0.5, '#7f00ff'); // neon purple
            grad.addColorStop(1, '#0b001a');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);

            // 4b. Draw glowing synthwave sun in the center
            const sunX = w / 2;
            const sunY = h * 0.65;
            const sunRadius = 35;
            const sunGrad = ctx.createLinearGradient(0, sunY - sunRadius, 0, sunY + sunRadius);
            sunGrad.addColorStop(0, '#ffea00'); // bright yellow
            sunGrad.addColorStop(1, '#ff007f'); // orange/pink
            ctx.fillStyle = sunGrad;
            ctx.beginPath();
            ctx.arc(sunX, sunY, sunRadius, Math.PI, 0, false); // draw upper half
            ctx.fill();

            // Sun horizontal black retro laser lines
            ctx.strokeStyle = '#0b001a';
            for (let sy = sunY - sunRadius; sy < sunY; sy += 6) {
              const thickness = Math.max(1.0, (sunY - sy) / 8);
              ctx.lineWidth = thickness;
              ctx.beginPath();
              ctx.moveTo(sunX - sunRadius - 10, sy);
              ctx.lineTo(sunX + sunRadius + 10, sy);
              ctx.stroke();
            }

            // 4c. Draw perspective horizontal grid lines moving down
            ctx.strokeStyle = '#00ffff'; // neon cyan
            ctx.lineWidth = 1.5;
            const horizonY = h * 0.65;
            const numLines = 8;
            const speed = 0.4;
            const offset = (t * speed) % 15;

            for (let i = 0; i < numLines; i++) {
              const py = horizonY + Math.pow(i + offset / 15, 2.2) * 1.5;
              if (py < h) {
                ctx.globalAlpha = Math.min(1.0, (py - horizonY) / (h - horizonY));
                ctx.beginPath();
                ctx.moveTo(0, py);
                ctx.lineTo(w, py);
                ctx.stroke();
              }
            }

            // 4d. Draw perspective vertical grid lines merging at the horizon center
            ctx.globalAlpha = 0.6;
            const numVerts = 14;
            for (let i = 0; i <= numVerts; i++) {
              const ratio = i / numVerts;
              const startX = w * ratio;
              ctx.beginPath();
              ctx.moveTo(w / 2 + (startX - w / 2) * 0.15, horizonY);
              ctx.lineTo(startX, h);
              ctx.stroke();
            }
            ctx.globalAlpha = 1.0;

            // 4e. Draw green equalizer frequency audio waves at the bottom corners
            ctx.lineWidth = 2.0;
            const numBars = 10;
            const barWidth = 6;
            const barSpacing = 2;
            
            // Left equalizer (green)
            for (let i = 0; i < numBars; i++) {
              const amp = Math.sin(t * 0.12 + i) * Math.cos(t * 0.05 + i * 2) * 18 + 20;
              const barHeight = Math.max(4, amp);
              const bx = 10 + i * (barWidth + barSpacing);
              ctx.fillStyle = '#39ff14';
              ctx.fillRect(bx, h - barHeight - 5, barWidth, barHeight);
            }

            // Right equalizer (pink)
            for (let i = 0; i < numBars; i++) {
              const amp = Math.cos(t * 0.15 - i) * Math.sin(t * 0.08 + i * 1.5) * 18 + 20;
              const barHeight = Math.max(4, amp);
              const bx = w - 10 - numBars * (barWidth + barSpacing) + i * (barWidth + barSpacing);
              ctx.fillStyle = '#ff007f';
              ctx.fillRect(bx, h - barHeight - 5, barWidth, barHeight);
            }

            texture.needsUpdate = true;
          }
        } else {
          // Screen is OFF: static deep slate color with a glowing red standby LED dot
          const canvas = tv.userData.tvCanvas;
          const texture = tv.userData.tvTexture;
          if (canvas && texture) {
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#060608';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            ctx.fillStyle = '#ef4444';
            ctx.beginPath();
            ctx.arc(10, canvas.height - 10, 3.5, 0, Math.PI * 2);
            ctx.fill();
            
            texture.needsUpdate = true;
          }
        }
      });
    }

    if (this.isWalkingMode) {
      // Compute movement directions projected onto XZ plane
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      dir.y = 0; // Lock to XZ floor plane
      dir.normalize();

      const right = new THREE.Vector3();
      right.crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();

      const moveVector = new THREE.Vector3(0, 0, 0);
      if (this.walkKeys.w) moveVector.add(dir);
      if (this.walkKeys.s) moveVector.sub(dir);
      if (this.walkKeys.d) moveVector.add(right);
      if (this.walkKeys.a) moveVector.sub(right);

      if (moveVector.lengthSq() > 0) {
        const moveSpeed = 0.05; // smooth displacement speed (5cm per frame)
        const moveStep = moveVector.normalize().multiplyScalar(moveSpeed);

        // Calculate potential new positions
        const nextX = this.camera.position.x + moveStep.x;
        const nextZ = this.camera.position.z + moveStep.z;
        const currentX = this.camera.position.x;
        const currentZ = this.camera.position.z;

        let collideX = false;
        let collideZ = false;

        this.itemsMap.forEach((group, id) => {
          const name = group.name;
          // Skip wall-attached objects, helpers, doors/portals, light bulbs, ceiling lights, wall paintings, mirror, curtains, rug
          if (!name || isWallAttached(name) || name === 'BBoxHelper' || name.includes('Door') || name.includes('Light') || name.includes('Painting') || name.includes('Mirror') || name.includes('Curtains') || name.includes('Window') || name === 'Rug') {
            return;
          }

          // Compute global AABB box boundaries of this furniture mesh group
          const box = new THREE.Box3().setFromObject(group);
          // Expand bounding box dynamically by a 30cm player physical body radius buffer
          box.min.x -= 0.30;
          box.max.x += 0.30;
          box.min.z -= 0.30;
          box.max.z += 0.30;

          // Check if moving to nextX results in a XZ collision with this solid item
          if (nextX >= box.min.x && nextX <= box.max.x &&
              currentZ >= box.min.z && currentZ <= box.max.z) {
            collideX = true;
          }

          // Check if moving to nextZ results in a XZ collision with this solid item
          if (currentX >= box.min.x && currentX <= box.max.x &&
              nextZ >= box.min.z && nextZ <= box.max.z) {
            collideZ = true;
          }
        });

        // Apply movement components only if no collisions occurred, enabling smooth sliding alongside solid obstacles
        if (!collideX) {
          this.camera.position.x = nextX;
        }
        if (!collideZ) {
          this.camera.position.z = nextZ;
        }
      }

      // Enforce strict eye-level height
      this.camera.position.y = 1.6;

      // Clamp camera coordinate bounds strictly within active room boundaries (with a 30cm buffer)
      // BUT allow passage through open doors by checking for nearby door openings
      if (this.activeRoomCenter && this.activeRoomSize) {
        const wLimit = this.activeRoomSize.width / 2 - 0.35; // 35cm buffer margin
        const lLimit = this.activeRoomSize.length / 2 - 0.35;

        const localX = this.camera.position.x - this.activeRoomCenter.x;
        const localZ = this.camera.position.z - this.activeRoomCenter.z;

        // Check if the player is near an open door — if so, allow crossing the wall
        let doorPassageX = false;
        let doorPassageZ = false;

        this.itemsMap.forEach((group) => {
          if (group.userData && group.userData.doorType && group.userData.isOpen) {
            const doorWorldX = group.position.x;
            const doorWorldZ = group.position.z;
            const doorLocalX = doorWorldX - this.activeRoomCenter.x;
            const doorLocalZ = doorWorldZ - this.activeRoomCenter.z;

            // Is this door on the south/north wall (Z boundary)?
            const halfL = this.activeRoomSize.length / 2;
            if (Math.abs(Math.abs(doorLocalZ) - halfL) < 0.3) {
              // Player must be within 1.0m X-range of the door to pass
              if (Math.abs(localX - doorLocalX) < 1.0) {
                doorPassageZ = true;
              }
            }

            // Is this door on the east/west wall (X boundary)?
            const halfW = this.activeRoomSize.width / 2;
            if (Math.abs(Math.abs(doorLocalX) - halfW) < 0.3) {
              if (Math.abs(localZ - doorLocalZ) < 1.0) {
                doorPassageX = true;
              }
            }
          }
        });

        // Clamp X unless door passage on X boundary
        const clampedX = doorPassageX ? localX : Math.max(-wLimit, Math.min(wLimit, localX));
        // Clamp Z unless door passage on Z boundary  
        const clampedZ = doorPassageZ ? localZ : Math.max(-lLimit, Math.min(lLimit, localZ));

        this.camera.position.x = clampedX + this.activeRoomCenter.x;
        this.camera.position.z = clampedZ + this.activeRoomCenter.z;

        // Detect room transition: has the player fully crossed into another room?
        if (doorPassageX || doorPassageZ) {
          this._checkRoomTransition();
        }
      }
    } else {
      this.controls.update();
    }

    this.renderer.render(this.scene, this.camera);
  }

  // ----------------------------------------------------
  // Room Generation
  // ----------------------------------------------------
  buildRoom(dimensions, flooring, wallColor, roomId = 'default-room', offset = { x: 0, z: 0 }) {
    const { width, length } = dimensions;
    const height = 2.8;

    // Clear existing floor and walls for this specific roomId
    if (this.floorsMap.has(roomId)) {
      this.scene.remove(this.floorsMap.get(roomId));
    }
    if (this.wallsMap.has(roomId)) {
      this.scene.remove(this.wallsMap.get(roomId));
    }

    // 1. Procedural Floor Texture
    let floorMat;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    if (flooring === 'wooden') {
      ctx.fillStyle = '#6b4c35'; // warm brown
      ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = '#422f20';
      ctx.lineWidth = 2;
      // Draw wood planks
      for (let i = 0; i < 512; i += 64) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, 512);
        ctx.stroke();
        
        for (let j = (i/64)%2 * 32; j < 512; j += 128) {
          ctx.beginPath();
          ctx.moveTo(i, j);
          ctx.lineTo(i + 64, j);
          ctx.stroke();
        }
      }
    } else if (flooring === 'marble') {
      ctx.fillStyle = '#e5e7eb'; // light grey
      ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = '#9ca3af';
      ctx.lineWidth = 1;
      // Draw subtle marble cracks
      for (let k = 0; k < 5; k++) {
        ctx.beginPath();
        ctx.moveTo(Math.random() * 512, 0);
        ctx.bezierCurveTo(Math.random() * 512, 128, Math.random() * 512, 384, Math.random() * 512, 512);
        ctx.stroke();
      }
    } else if (flooring === 'concrete') {
      ctx.fillStyle = '#4b5563'; // rich cool concrete grey
      ctx.fillRect(0, 0, 512, 512);
      
      // Draw grid slate seams
      ctx.strokeStyle = '#2d3748';
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 0, 512, 512);
      ctx.beginPath();
      ctx.moveTo(256, 0);
      ctx.lineTo(256, 512);
      ctx.moveTo(0, 256);
      ctx.lineTo(512, 256);
      ctx.stroke();

      // Draw subtle concrete weathering / modeling patches
      for (let k = 0; k < 15; k++) {
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        const r = 20 + Math.random() * 60;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
        const opacity = 0.05 + Math.random() * 0.08;
        const color = Math.random() > 0.5 ? '255,255,255' : '0,0,0';
        grad.addColorStop(0, `rgba(${color}, ${opacity})`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Fine concrete grit noise
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      for (let i = 0; i < 4000; i++) {
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 1, 2);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.05)';
      for (let i = 0; i < 4000; i++) {
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 1);
      }
    } else if (flooring === 'tile') {
      ctx.fillStyle = '#f1f5f9'; // porcelain off-white/light grey
      ctx.fillRect(0, 0, 512, 512);

      // Draw elegant grout line boundaries (tiles grid)
      ctx.strokeStyle = '#cbd5e1'; // light slate grey grout
      ctx.lineWidth = 2;
      for (let i = 0; i <= 512; i += 128) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, 512);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(512, i);
        ctx.stroke();
      }

      // Add subtle pearlescent porcelain sheen details/variations to each tile
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          const x = col * 128;
          const y = row * 128;
          
          // Draw faint diagonal streaks on each tile representing marble veins / reflections
          ctx.strokeStyle = 'rgba(100, 116, 139, 0.08)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x + 10, y + 20);
          ctx.bezierCurveTo(x + 40, y + 30, x + 80, y + 90, x + 110, y + 110);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(x + 80, y + 10);
          ctx.bezierCurveTo(x + 90, y + 30, x + 100, y + 60, x + 115, y + 80);
          ctx.stroke();

          // Subtle radial variance per tile
          const grad = ctx.createRadialGradient(x + 64, y + 64, 5, x + 64, y + 64, 80);
          grad.addColorStop(0, 'rgba(255,255,255,0.06)');
          grad.addColorStop(1, 'rgba(0,0,0,0.02)');
          ctx.fillStyle = grad;
          ctx.fillRect(x + 2, y + 2, 124, 124);
        }
      }
    } else if (flooring === 'terrazzo') {
      ctx.fillStyle = '#e7e5e4'; // stone warm cream background
      ctx.fillRect(0, 0, 512, 512);

      const colors = [
        '#c2410c', // terracotta orange
        '#1e293b', // charcoal dark grey
        '#166534', // sage green
        '#b45309', // copper brown
        '#78716c', // medium grey
        '#ffffff'  // white marble bits
      ];

      for (let i = 0; i < 400; i++) {
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        const size = 3 + Math.random() * 8;
        const color = colors[Math.floor(Math.random() * colors.length)];
        
        ctx.fillStyle = color;
        
        ctx.beginPath();
        const numPoints = 3 + Math.floor(Math.random() * 3);
        for (let p = 0; p < numPoints; p++) {
          const angle = (p * Math.PI * 2) / numPoints;
          const radius = size * (0.6 + Math.random() * 0.4);
          const px = x + Math.cos(angle) * radius;
          const py = y + Math.sin(angle) * radius;
          if (p === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }

      ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
      for (let i = 0; i < 3000; i++) {
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 1, 1);
      }
    } else if (flooring === 'herringbone') {
      ctx.fillStyle = '#b45309'; // warm amber base wood
      ctx.fillRect(0, 0, 512, 512);

      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#451a03'; // dark grout line

      const plankW = 32;
      const plankH = 128;

      for (let x = -256; x < 768; x += plankW * 2) {
        for (let y = -256; y < 768; y += plankH) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.PI / 4);
          
          const variance = Math.random();
          if (variance > 0.7) {
            ctx.fillStyle = '#92400e';
          } else if (variance > 0.4) {
            ctx.fillStyle = '#d97706';
          } else {
            ctx.fillStyle = '#b45309';
          }
          ctx.fillRect(-plankW/2, -plankH/2, plankW, plankH);
          ctx.strokeRect(-plankW/2, -plankH/2, plankW, plankH);

          ctx.strokeStyle = 'rgba(69, 26, 3, 0.12)';
          ctx.beginPath();
          ctx.moveTo(-plankW/3, -plankH/2);
          ctx.lineTo(-plankW/3, plankH/2);
          ctx.moveTo(plankW/3, -plankH/2);
          ctx.lineTo(plankW/3, plankH/2);
          ctx.stroke();

          ctx.restore();
        }
      }
    } else { // carpet
      ctx.fillStyle = '#4b5563'; // dark charcoal
      ctx.fillRect(0, 0, 512, 512);
      // noise pattern
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      for (let i = 0; i < 5000; i++) {
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
      }
    }

    const floorTex = new THREE.CanvasTexture(canvas);
    floorTex.wrapS = THREE.RepeatWrapping;
    floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(width / 2, length / 2);

    floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: flooring === 'marble' ? 0.15 : (flooring === 'tile' ? 0.2 : (flooring === 'concrete' ? 0.6 : (flooring === 'terrazzo' ? 0.4 : (flooring === 'herringbone' ? 0.5 : 0.8)))),
      metalness: (flooring === 'marble' || flooring === 'tile' || flooring === 'terrazzo') ? 0.05 : 0.0
    });

    const floorGeom = new THREE.PlaneGeometry(width, length);
    const floorMesh = new THREE.Mesh(floorGeom, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(offset.x, 0.01, offset.z); // Offset floor position to prevent coplanar z-fighting with wall shell bottom face
    floorMesh.receiveShadow = true;
    floorMesh.userData = { roomId: roomId, type: 'floor' };
    this.scene.add(floorMesh);

    // Save to Multi-Room floors collection and sync legacy fallback
    this.floorsMap.set(roomId, floorMesh);
    this.floorMesh = floorMesh;

    // 2. Room Walls Group
    const wallGroup = new THREE.Group();
    wallGroup.position.set(offset.x, 0, offset.z); // Offset parent walls group translation

    const wallColors = {
      white: '#fafafa',
      grey: '#52525b',
      beige: '#d4d4d8',
      blue: '#1e293b',
      green: '#86efac',
      terracotta: '#c2410c',
      cream: '#fffbeb',
      charcoal: '#27272a'
    };
    const wallHex = wallColors[wallColor] || (wallColor && wallColor.startsWith('#') ? wallColor : '#fafafa');
    const wallMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wallHex),
      roughness: 0.9,
      side: THREE.BackSide // Render inside of walls
    });

    // Create a shell box for the room walls
    const wallGeom = new THREE.BoxGeometry(width, height, length);
    const wallShell = new THREE.Mesh(wallGeom, wallMat);
    wallShell.position.y = height / 2;
    wallShell.receiveShadow = true;
    wallShell.userData = { roomId: roomId, type: 'wall' };
    wallGroup.add(wallShell);

    // Save references to shell maps and sync legacy fallback
    this.wallShellsMap.set(roomId, wallShell);
    this.wallShellMesh = wallShell;

    // Ground trim baseboards (thin strips along each wall base)
    const baseboardMat = new THREE.MeshStandardMaterial({ color: '#3f3f46', roughness: 0.5 });
    const bbThick = 0.04; // baseboard depth into room
    const bbH = 0.12;     // baseboard height

    // North & South baseboards (run along X axis)
    const bbNS = new THREE.BoxGeometry(width - 0.02, bbH, bbThick);
    const bbN = new THREE.Mesh(bbNS, baseboardMat);
    bbN.position.set(0, bbH / 2, -length / 2 + bbThick / 2);
    bbN.castShadow = true;
    const bbS = new THREE.Mesh(bbNS, baseboardMat);
    bbS.position.set(0, bbH / 2, length / 2 - bbThick / 2);
    bbS.castShadow = true;
    wallGroup.add(bbN, bbS);

    // East & West baseboards (run along Z axis)
    const bbEW = new THREE.BoxGeometry(bbThick, bbH, length - 0.02);
    const bbE = new THREE.Mesh(bbEW, baseboardMat);
    bbE.position.set(width / 2 - bbThick / 2, bbH / 2, 0);
    bbE.castShadow = true;
    const bbW = new THREE.Mesh(bbEW, baseboardMat);
    bbW.position.set(-width / 2 + bbThick / 2, bbH / 2, 0);
    bbW.castShadow = true;
    wallGroup.add(bbE, bbW);

    // Exposed Ceiling Beams (transverse along length, parallel to X axis)
    // Beams hang visibly below the ceiling surface for clear visibility from orbit view
    const beamWoodMat = (flooring === 'concrete' || flooring === 'carpet') ? this.materialsDb['matte-black'] : this.materialsDb['walnut'];
    const beamGeom = new THREE.BoxGeometry(width - 0.04, 0.18, 0.14);
    for (let zPos = -length / 2 + 1.0; zPos <= length / 2 - 1.0; zPos += 1.5) {
      const beam = new THREE.Mesh(beamGeom, beamWoodMat);
      beam.name = 'wood-part';
      beam.position.set(0, height - 0.22, zPos);
      beam.castShadow = true;
      beam.receiveShadow = true;
      wallGroup.add(beam);
    }

    // Elegant Crown Moldings (running all around the top edge of the room)
    const moldMat = new THREE.MeshStandardMaterial({ color: '#f3f4f6', roughness: 0.95 });
    const moldN = new THREE.Mesh(new THREE.BoxGeometry(width - 0.02, 0.06, 0.06), moldMat);
    moldN.position.set(0, height - 0.03, -length / 2 + 0.03);
    const moldS = moldN.clone();
    moldS.position.z = length / 2 - 0.03;
    wallGroup.add(moldN, moldS);

    const moldE = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, length - 0.08), moldMat);
    moldE.position.set(width / 2 - 0.03, height - 0.03, 0);
    const moldW = moldE.clone();
    moldW.position.x = -width / 2 + 0.03;
    wallGroup.add(moldE, moldW);
    this.scene.add(wallGroup);

    // Save references to wall groups and sync legacy fallback
    this.wallsMap.set(roomId, wallGroup);
    this.wallGroup = wallGroup;
  }

  setPaintbrushActive(active) {
    this.paintbrushActive = active;
    if (!active && this.hoveredPaintMesh) {
      if (this.hoveredPaintMesh.material) {
        this.hoveredPaintMesh.material.emissive.setHex(this.hoveredPaintMesh.userData.originalEmissive || 0x000000);
      }
      this.hoveredPaintMesh = null;
    }
  }

  updateWallColor(colorHex, roomId = 'default-room') {
    const wallShell = this.wallShellsMap.get(roomId);
    if (wallShell && wallShell.material) {
      wallShell.material.color.set(colorHex);
    } else if (this.wallShellMesh && this.wallShellMesh.material) {
      this.wallShellMesh.material.color.set(colorHex);
    }
  }

  // ----------------------------------------------------
  // Procedural 3D Model Factory (High Fidelity + Material tags)
  // ----------------------------------------------------
  spawnProceduralMesh(name, position, rotationY = 0, roomId = 'default-room') {
    const group = new THREE.Group();
    group.name = name;
    group.userData.roomId = roomId;

    // Default procedural materials (cherry wood, fabric-blue, chrome steel, etc.)
    const woodMat = this.materialsDb['cherry'];
    const metalMat = this.materialsDb['chrome'];
    const fabricMat = this.materialsDb['charcoal-fabric'];
    const darkPlaster = new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.9 }); // matte black
    const screenMat = new THREE.MeshStandardMaterial({ color: '#09090b', roughness: 0.1, metalness: 0.9 }); // glass screen
    const goldMat = this.materialsDb['brushed-gold'];
    const leafMat = new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.9 }); // deep green
    const potMat = new THREE.MeshStandardMaterial({ color: '#e4e4e7', roughness: 0.8 }); // white ceramic

    switch (name) {
      case 'Wall Partition': {
        const plasterMat = new THREE.MeshStandardMaterial({ color: '#f4f4f5', roughness: 0.9 });
        const wall = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.8, 0.2), plasterMat);
        wall.position.y = 1.4;
        wall.castShadow = wall.receiveShadow = true;
        group.add(wall);
        break;
      }

      case 'Sofa': {
        // Main base board
        const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.15, 0.9), woodMat);
        base.name = 'wood-part';
        base.position.y = 0.15;
        base.castShadow = base.receiveShadow = true;
        group.add(base);

        // Sofa feet (metallic cylinders)
        const footG = new THREE.CylinderGeometry(0.04, 0.02, 0.15);
        const feetLocs = [
          [-1.0, 0.075, -0.4], [1.0, 0.075, -0.4],
          [-1.0, 0.075, 0.4], [1.0, 0.075, 0.4]
        ];
        feetLocs.forEach(loc => {
          const foot = new THREE.Mesh(footG, metalMat);
          foot.name = 'metal-part';
          foot.position.set(loc[0], loc[1], loc[2]);
          group.add(foot);
        });

        // Sofa bottom cushions
        const cushionG = new THREE.BoxGeometry(0.95, 0.25, 0.75);
        const cushion1 = new THREE.Mesh(cushionG, fabricMat);
        cushion1.name = 'fabric-part';
        cushion1.position.set(-0.5, 0.35, 0.05);
        cushion1.castShadow = true;
        
        const cushion2 = cushion1.clone();
        cushion2.name = 'fabric-part';
        cushion2.position.x = 0.5;
        group.add(cushion1, cushion2);

        // Backrest cushion
        const backrest = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.55, 0.15), fabricMat);
        backrest.name = 'fabric-part';
        backrest.position.set(0, 0.65, -0.35);
        backrest.castShadow = true;
        group.add(backrest);

        // Armrests
        const armG = new THREE.BoxGeometry(0.15, 0.5, 0.85);
        const armL = new THREE.Mesh(armG, fabricMat);
        armL.name = 'fabric-part';
        armL.position.set(-1.05, 0.45, 0.025);
        armL.castShadow = true;
        
        const armR = armL.clone();
        armR.name = 'fabric-part';
        armR.position.x = 1.05;
        group.add(armL, armR);
        break;
      }

      case 'Coffee Table': {
        // Legs
        const legGeom = new THREE.BoxGeometry(0.04, 0.42, 0.04);
        const legL1 = new THREE.Mesh(legGeom, metalMat);
        legL1.name = 'metal-part';
        legL1.position.set(-0.5, 0.21, -0.25);
        legL1.castShadow = true;
        
        const legL2 = legL1.clone(); legL2.name = 'metal-part'; legL2.position.set(0.5, 0.21, -0.25);
        const legR1 = legL1.clone(); legR1.name = 'metal-part'; legR1.position.set(-0.5, 0.21, 0.25);
        const legR2 = legL1.clone(); legR2.name = 'metal-part'; legR2.position.set(0.5, 0.21, 0.25);
        group.add(legL1, legL2, legR1, legR2);

        const railLong = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.02, 0.02), metalMat);
        railLong.name = 'metal-part';
        railLong.position.set(0, 0.4, 0);
        group.add(railLong);

        // Table Top
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.03, 0.6), woodMat);
        top.name = 'wood-part';
        top.position.y = 0.435;
        top.castShadow = true;
        group.add(top);

        // Tabletop Accessories: Books Stack
        const book1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.18), new THREE.MeshStandardMaterial({ color: '#1e3a8a', roughness: 0.85 }));
        book1.position.set(-0.2, 0.465, -0.05);
        book1.rotation.y = 0.12;
        book1.castShadow = true;
        
        const book2 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.025, 0.16), new THREE.MeshStandardMaterial({ color: '#c2410c', roughness: 0.85 }));
        book2.position.set(-0.18, 0.4925, -0.04);
        book2.rotation.y = -0.15;
        book2.castShadow = true;
        group.add(book1, book2);

        // Glowing Coffee Cup
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.08, 16), potMat);
        cup.position.set(0.25, 0.49, 0.05);
        cup.castShadow = true;
        
        const coffeeLiquid = new THREE.Mesh(
          new THREE.CylinderGeometry(0.037, 0.037, 0.005, 12),
          new THREE.MeshStandardMaterial({ color: '#7c2d12', emissive: '#ea580c', emissiveIntensity: 0.8, roughness: 0.9 })
        );
        coffeeLiquid.position.set(0.25, 0.525, 0.05);
        group.add(cup, coffeeLiquid);

        break;
      }

      case 'TV Unit': {
        // Cabinet stand (wooden sideboard)
        const stand = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.45, 0.45), woodMat);
        stand.name = 'wood-part';
        stand.position.y = 0.225;
        stand.castShadow = stand.receiveShadow = true;
        group.add(stand);

        // Drawers / partitions
        const doorG = new THREE.BoxGeometry(0.55, 0.35, 0.02);
        const dL = new THREE.Mesh(doorG, darkPlaster);
        dL.position.set(-0.55, 0.225, 0.226);
        const dR = dL.clone();
        dR.position.x = 0.55;
        group.add(dL, dR);

        // TV base frame
        const tvFoot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 0.25), darkPlaster);
        tvFoot.position.set(0, 0.46, 0);
        tvFoot.castShadow = true;
        group.add(tvFoot);

        const tvStem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.15), metalMat);
        tvStem.name = 'metal-part';
        tvStem.position.set(0, 0.535, 0);
        group.add(tvStem);

        // TV Screen
        const tvScreen = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.8, 0.06), darkPlaster);
        tvScreen.position.set(0, 1.0, 0);
        tvScreen.castShadow = true;
        group.add(tvScreen);

        // Canvas screen texture for retro synthwave animation
        const tvCanvas = document.createElement('canvas');
        tvCanvas.width = 256;
        tvCanvas.height = 128;
        const tvTexture = new THREE.CanvasTexture(tvCanvas);
        const tvMat = new THREE.MeshStandardMaterial({
          map: tvTexture,
          roughness: 0.15,
          metalness: 0.8,
          emissive: new THREE.Color('#3b82f6'),
          emissiveIntensity: 0.35
        });

        const glassDisplay = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.76, 0.01), tvMat);
        glassDisplay.position.set(0, 1.0, 0.031);
        group.add(glassDisplay);

        // Save reference for live screen updates
        group.userData.tvTexture = tvTexture;
        group.userData.tvCanvas = tvCanvas;
        group.userData.screenMat = tvMat;
        group.userData.screenPower = true;
        group.userData.tvTimer = 0;

        if (!this.animatedTVs) {
          this.animatedTVs = [];
        }
        this.animatedTVs.push(group);
        break;
      }

      case 'Floor Lamp': {
        // Round brass foot base
        const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 32), goldMat);
        lampBase.name = 'metal-part';
        lampBase.position.y = 0.015;
        lampBase.castShadow = true;
        group.add(lampBase);

        // Tall curved metallic stem
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.5, 16), goldMat);
        stem.name = 'metal-part';
        stem.position.set(0, 0.78, 0);
        stem.castShadow = true;
        group.add(stem);

        // Lamp shade (light cylinder)
        const shadeMat = new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#eab308',
          emissiveIntensity: 1.0,
          roughness: 0.6
        });
        const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.35, 24), shadeMat);
        shade.position.set(0, 1.6, 0);
        shade.castShadow = true;
        group.add(shade);

        const pl = new THREE.PointLight('#f59e0b', 1.8, 6);
        pl.position.set(0, 1.6, 0);
        pl.castShadow = true;
        pl.shadow.bias = -0.002;
        group.add(pl);
        break;
      }

      case 'Table Lamp': {
        const bulbBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.2, 16), potMat);
        bulbBase.position.y = 0.1;
        bulbBase.castShadow = true;
        group.add(bulbBase);

        // Small glowing shade (Metal swap)
        const bulbShade = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.18, 16), goldMat);
        bulbShade.name = 'metal-part';
        bulbShade.position.set(0, 0.25, 0);
        group.add(bulbShade);

        const pl = new THREE.PointLight('#fbbf24', 0.8, 3.5);
        pl.position.set(0, 0.25, 0);
        group.add(pl);
        break;
      }

      case 'Rug': {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        
        // Luxury slate and purple geometric checked diamonds
        ctx.fillStyle = '#1e293b'; 
        ctx.fillRect(0, 0, 256, 256);
        
        ctx.strokeStyle = '#a855f7'; 
        ctx.lineWidth = 3;
        for (let x = -256; x < 512; x += 32) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x + 256, 256);
          ctx.stroke();
          
          ctx.beginPath();
          ctx.moveTo(x + 256, 0);
          ctx.lineTo(x, 256);
          ctx.stroke();
        }
        
        // Solid borders
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 6;
        ctx.strokeRect(6, 6, 244, 244);
        
        const rugTex = new THREE.CanvasTexture(canvas);
        const rugMat = new THREE.MeshStandardMaterial({
          map: rugTex,
          roughness: 1.0
        });
        
        const rugGeom = new THREE.BoxGeometry(3.0, 0.02, 2.0);
        const rug = new THREE.Mesh(rugGeom, rugMat);
        rug.position.y = 0.012;
        rug.receiveShadow = true;
        group.add(rug);
        break;
      }

      case 'Dining Table': {
        const top = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.04, 1.0), woodMat);
        top.name = 'wood-part';
        top.position.y = 0.74;
        top.castShadow = true;
        group.add(top);

        const legGeom = new THREE.CylinderGeometry(0.04, 0.03, 0.72);
        const legLocations = [
          [-0.8, 0.36, -0.35], [0.8, 0.36, -0.35],
          [-0.8, 0.36, 0.35], [0.8, 0.36, 0.35]
        ];
        legLocations.forEach(loc => {
          const leg = new THREE.Mesh(legGeom, woodMat);
          leg.name = 'wood-part';
          leg.position.set(loc[0], loc[1], loc[2]);
          leg.castShadow = true;
          group.add(leg);

          const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.03, 0.08), goldMat);
          tip.name = 'metal-part';
          tip.position.set(loc[0], 0.04, loc[2]);
          group.add(tip);
        });

        // Glowing porcelain decorative bowl
        const bowlMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.1, metalness: 0.1 });
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.1, 0.06, 24), bowlMat);
        bowl.position.set(0, 0.79, 0);
        bowl.castShadow = true;
        group.add(bowl);

        // Decorative fruits inside bowl
        const orangeMat = new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.7 });
        const fruit1 = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), orangeMat);
        fruit1.position.set(0.02, 0.81, 0.01);
        const fruit2 = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), orangeMat);
        fruit2.position.set(-0.03, 0.81, -0.02);
        const fruit3 = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 8), new THREE.MeshStandardMaterial({ color: '#16a34a', roughness: 0.6 })); // green apple
        fruit3.position.set(0, 0.825, 0.0);
        group.add(fruit1, fruit2, fruit3);

        break;
      }

      case 'Dining Chair': {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.48), fabricMat);
        seat.name = 'fabric-part';
        seat.position.y = 0.43;
        seat.castShadow = true;
        group.add(seat);

        const back = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.4, 0.05), fabricMat);
        back.name = 'fabric-part';
        back.position.set(0, 0.65, -0.215);
        back.castShadow = true;
        group.add(back);

        const legGeom = new THREE.CylinderGeometry(0.015, 0.01, 0.4);
        const legLocations = [
          [-0.2, 0.2, -0.2], [0.2, 0.2, -0.2],
          [-0.2, 0.2, 0.2], [0.2, 0.2, 0.2]
        ];
        legLocations.forEach((loc) => {
          const leg = new THREE.Mesh(legGeom, metalMat);
          leg.name = 'metal-part';
          leg.position.set(loc[0], loc[1], loc[2]);
          leg.rotation.z = loc[0] > 0 ? -0.08 : 0.08;
          leg.rotation.x = loc[2] > 0 ? -0.08 : 0.08;
          leg.castShadow = true;
          group.add(leg);
        });
        break;
      }

      case 'Wall Painting': {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 0.04), woodMat);
        frame.name = 'wood-part';
        frame.position.y = 1.6;
        frame.castShadow = true;
        group.add(frame);

        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 160;
        const ctx = canvas.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 256, 160);
        grad.addColorStop(0, '#a855f7'); 
        grad.addColorStop(0.5, '#ec4899'); 
        grad.addColorStop(1, '#06b6d4'); 
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 256, 160);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
        ctx.beginPath();
        ctx.arc(128, 80, 50, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(30, 130);
        ctx.lineTo(226, 30);
        ctx.stroke();

        const canvasTex = new THREE.CanvasTexture(canvas);
        const canvasMat = new THREE.MeshStandardMaterial({
          map: canvasTex,
          roughness: 0.3
        });
        const painting = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.92, 0.01), canvasMat);
        painting.position.set(0, 1.6, 0.021);
        group.add(painting);
        break;
      }

      case 'Ceiling Light': {
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 1.0), goldMat);
        rod.name = 'metal-part';
        rod.position.y = 2.3;
        rod.castShadow = true;
        group.add(rod);

        const globeMat = new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#fef08a',
          emissiveIntensity: 1.5,
          roughness: 0.2
        });
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.18, 24, 24), globeMat);
        globe.position.y = 1.7;
        globe.castShadow = true;
        group.add(globe);

        const pl = new THREE.PointLight('#fef08a', 2.0, 7);
        pl.position.set(0, 1.7, 0);
        pl.castShadow = true;
        pl.shadow.bias = -0.002;
        group.add(pl);
        break;
      }

      case 'Plant': {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.45, 20), potMat);
        pot.position.y = 0.225;
        pot.castShadow = true;
        group.add(pot);

        for (let i = 0; i < 5; i++) {
          const leafGroup = new THREE.Group();
          leafGroup.position.set(0, 0.4, 0);
          leafGroup.rotation.y = (i * Math.PI * 2) / 5;
          leafGroup.rotation.z = 0.35 + Math.random() * 0.2;

          const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.5, 0.02), leafMat);
          leaf.position.y = 0.25;
          leaf.rotation.x = -0.25;
          leaf.castShadow = true;
          leafGroup.add(leaf);
          group.add(leafGroup);
        }
        break;
      }

      case 'Bed': {
        // Heavy wooden bed frame
        const frame = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.28, 2.1), woodMat);
        frame.name = 'wood-part';
        frame.position.set(0, 0.14, 0);
        frame.castShadow = frame.receiveShadow = true;
        group.add(frame);

        // Headboard (tall wood panel backing)
        const hb = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.1, 0.15), woodMat);
        hb.name = 'wood-part';
        hb.position.set(0, 0.55, -0.98);
        hb.castShadow = true;
        group.add(hb);

        const hbPadding = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.85, 0.05), fabricMat);
        hbPadding.name = 'fabric-part';
        hbPadding.position.set(0, 0.65, -0.88);
        group.add(hbPadding);

        // Mattress (soft fabric block)
        const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.32, 1.85), new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.95 }));
        mattress.position.set(0, 0.44, 0.08);
        mattress.castShadow = true;
        group.add(mattress);

        // Pillows
        const pillowG = new THREE.BoxGeometry(0.7, 0.12, 0.4);
        const pillowL = new THREE.Mesh(pillowG, fabricMat);
        pillowL.name = 'fabric-part';
        pillowL.position.set(-0.42, 0.64, -0.6);
        pillowL.rotation.x = -0.15;
        const pillowR = pillowL.clone();
        pillowR.name = 'fabric-part';
        pillowR.position.x = 0.42;
        group.add(pillowL, pillowR);
        break;
      }

      case 'Wardrobe': {
        const shell = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.1, 0.6), woodMat);
        shell.name = 'wood-part';
        shell.position.y = 1.05;
        shell.castShadow = shell.receiveShadow = true;
        group.add(shell);

        const handleGeom = new THREE.BoxGeometry(0.03, 0.3, 0.03);

        // Hinge Left Group (pivot at far-left corner of the cabinet face)
        const hingeL = new THREE.Group();
        hingeL.position.set(-0.78, 1.05, 0.29); // outer-left corner edge
        
        const doorL = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.95, 0.02), woodMat);
        doorL.name = 'wood-part';
        doorL.position.set(0.38, 0, 0.01); // offset by half width so it aligns flush
        doorL.castShadow = doorL.receiveShadow = true;
        
        const hL = new THREE.Mesh(handleGeom, metalMat);
        hL.name = 'metal-part';
        hL.position.set(0.32, 0.05, 0.02); // close to right opening edge
        doorL.add(hL);
        hingeL.add(doorL);

        // Hinge Right Group (pivot at far-right corner of the cabinet face)
        const hingeR = new THREE.Group();
        hingeR.position.set(0.78, 1.05, 0.29); // outer-right corner edge
        
        const doorR = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.95, 0.02), woodMat);
        doorR.name = 'wood-part';
        doorR.position.set(-0.38, 0, 0.01); // offset by half width so it aligns flush
        doorR.castShadow = doorR.receiveShadow = true;
        
        const hR = new THREE.Mesh(handleGeom, metalMat);
        hR.name = 'metal-part';
        hR.position.set(-0.32, 0.05, 0.02); // close to left opening edge
        doorR.add(hR);
        hingeR.add(doorR);

        group.add(hingeL, hingeR);

        // Store hinge references and state variables
        group.userData.hingeL = hingeL;
        group.userData.hingeR = hingeR;
        group.userData.isOpen = false;
        group.userData.doorOpenProgress = 0;
        break;
      }

      case 'Side Table': {
        const table = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), woodMat);
        table.name = 'wood-part';
        table.position.y = 0.25;
        table.castShadow = table.receiveShadow = true;
        group.add(table);

        // Sliding drawer box
        const drawerGroup = new THREE.Group();
        drawerGroup.position.set(0, 0, 0);

        const drawerFront = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.02), darkPlaster);
        drawerFront.name = 'wood-part'; // make customizable
        drawerFront.position.set(0, 0.28, 0.251);

        const drawerBox = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.35), new THREE.MeshStandardMaterial({ color: '#27272a', roughness: 0.9 }));
        drawerBox.position.set(0, 0.28, 0.08);

        drawerGroup.add(drawerFront, drawerBox);

        const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.03), metalMat);
        knob.name = 'metal-part';
        knob.rotation.x = Math.PI / 2;
        knob.position.set(0, 0.28, 0.265);
        drawerGroup.add(knob);

        group.add(drawerGroup);

        // Save reference for drawer animations
        group.userData.drawerGroup = drawerGroup;
        group.userData.isOpen = false;
        group.userData.drawerProgress = 0;

        // Tabletop Accessories: Small Book Stack
        const book1 = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.025, 0.15), new THREE.MeshStandardMaterial({ color: '#0f766e', roughness: 0.85 }));
        book1.position.set(-0.06, 0.5125, -0.06);
        book1.rotation.y = 0.08;
        book1.castShadow = true;
        
        const book2 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.022, 0.13), new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.85 }));
        book2.position.set(-0.05, 0.536, -0.05);
        book2.rotation.y = -0.12;
        book2.castShadow = true;
        group.add(book1, book2);

        // Glowing Coffee Cup
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.027, 0.07, 16), potMat);
        cup.position.set(0.08, 0.535, 0.06);
        cup.castShadow = true;
        
        const coffeeLiquid = new THREE.Mesh(
          new THREE.CylinderGeometry(0.032, 0.032, 0.005, 12),
          new THREE.MeshStandardMaterial({ color: '#7c2d12', emissive: '#ea580c', emissiveIntensity: 0.8, roughness: 0.9 })
        );
        coffeeLiquid.position.set(0.08, 0.5675, 0.06);
        group.add(cup, coffeeLiquid);

        break;
      }

      case 'Desk': {
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.04, 0.7), woodMat);
        top.name = 'wood-part';
        top.position.y = 0.73;
        top.castShadow = true;
        group.add(top);

        const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.71, 0.65), metalMat);
        frameL.name = 'metal-part';
        frameL.position.set(-0.65, 0.355, 0);
        frameL.castShadow = true;
        const frameR = frameL.clone();
        frameR.name = 'metal-part';
        frameR.position.x = 0.65;
        group.add(frameL, frameR);

        const backing = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 0.02), darkPlaster);
        backing.position.set(0, 0.5, -0.28);
        group.add(backing);

        // Sliding drawer box under desk top
        const drawerGroup = new THREE.Group();
        drawerGroup.position.set(0, 0, 0);

        const drawerFront = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 0.02), woodMat);
        drawerFront.name = 'wood-part'; // make customizable
        drawerFront.position.set(0, 0.63, 0.32);
        drawerFront.castShadow = true;

        const drawerBox = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.5), new THREE.MeshStandardMaterial({ color: '#27272a', roughness: 0.9 }));
        drawerBox.position.set(0, 0.63, 0.07);

        drawerGroup.add(drawerFront, drawerBox);

        const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.03, 12), metalMat);
        knob.name = 'metal-part';
        knob.rotation.x = Math.PI / 2;
        knob.position.set(0, 0.63, 0.332);
        drawerGroup.add(knob);

        group.add(drawerGroup);

        // Save reference for drawer animations
        group.userData.drawerGroup = drawerGroup;
        group.userData.isOpen = false;
        group.userData.drawerProgress = 0;

        // Tabletop Accessories: Book Stack
        const book1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.18), new THREE.MeshStandardMaterial({ color: '#1e3a8a', roughness: 0.85 }));
        book1.position.set(-0.42, 0.765, -0.1);
        book1.rotation.y = 0.05;
        book1.castShadow = true;
        
        const book2 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.025, 0.16), new THREE.MeshStandardMaterial({ color: '#be123c', roughness: 0.85 }));
        book2.position.set(-0.4, 0.7925, -0.09);
        book2.rotation.y = -0.1;
        book2.castShadow = true;
        group.add(book1, book2);

        // Desktop Organizer
        const organizer = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.16), darkPlaster);
        organizer.position.set(0.42, 0.79, -0.18);
        organizer.castShadow = true;
        
        const organizerDivider = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.06, 0.14), metalMat);
        organizerDivider.name = 'metal-part';
        organizerDivider.position.set(0.42, 0.81, -0.18);
        group.add(organizer, organizerDivider);

        // Glowing Coffee Cup
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.08, 16), potMat);
        cup.position.set(0.35, 0.79, 0.12);
        cup.castShadow = true;
        
        const coffeeLiquid = new THREE.Mesh(
          new THREE.CylinderGeometry(0.037, 0.037, 0.005, 12),
          new THREE.MeshStandardMaterial({ color: '#7c2d12', emissive: '#ea580c', emissiveIntensity: 0.8, roughness: 0.9 })
        );
        coffeeLiquid.position.set(0.35, 0.825, 0.12);
        group.add(cup, coffeeLiquid);

        break;
      }

      case 'Office Chair': {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.35), metalMat);
        stem.name = 'metal-part';
        stem.position.y = 0.225;
        stem.castShadow = true;
        group.add(stem);

        const legGeom = new THREE.BoxGeometry(0.55, 0.03, 0.06);
        const legBase = new THREE.Mesh(legGeom, darkPlaster);
        legBase.position.y = 0.06;
        group.add(legBase);

        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.08, 0.52), fabricMat);
        seat.name = 'fabric-part';
        seat.position.y = 0.44;
        seat.castShadow = true;
        group.add(seat);

        const backSupport = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.08), metalMat);
        backSupport.name = 'metal-part';
        backSupport.position.set(0, 0.7, -0.23);
        group.add(backSupport);

        const meshBack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.48, 0.04), fabricMat);
        meshBack.name = 'fabric-part';
        meshBack.position.set(0, 0.88, -0.23);
        meshBack.castShadow = true;
        group.add(meshBack);
        break;
      }

      case 'Bookcase': {
        const shell = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.8, 0.4), woodMat);
        shell.name = 'wood-part';
        shell.position.y = 0.9;
        shell.castShadow = shell.receiveShadow = true;
        group.add(shell);

        const shelfHeights = [0.35, 0.75, 1.15, 1.55];
        shelfHeights.forEach(h => {
          const insert = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.03, 0.38), darkPlaster);
          insert.position.set(0, h, 0.01);
          group.add(insert);
        });

        const colors = ['#b91c1c', '#1d4ed8', '#15803d', '#f59e0b', '#7c2d12'];
        for (let i = 0; i < 4; i++) {
          const bookG = new THREE.Group();
          bookG.position.set(-0.4 + i * 0.25, shelfHeights[i] + 0.125, 0.05);

          const size = 0.05 + Math.random() * 0.08;
          const bookCol = colors[Math.floor(Math.random() * colors.length)];
          const bookMesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.12, 0.22, 0.22),
            new THREE.MeshStandardMaterial({ color: bookCol })
          );
          bookMesh.castShadow = true;
          bookG.add(bookMesh);
          group.add(bookG);
        }
        break;
      }

      case 'Modular Kitchen Counter': {
        // Cabinet wooden body
        const body = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.82, 0.58), woodMat);
        body.name = 'wood-part';
        body.position.y = 0.41;
        body.castShadow = body.receiveShadow = true;
        group.add(body);

        // Subdued kickboard base
        const kickboard = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.08, 0.52), darkPlaster);
        kickboard.position.set(0, 0.04, 0.02);
        kickboard.castShadow = true;
        group.add(kickboard);

        // Countertop slab (marble top / wood customizer)
        const topSlab = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.04, 0.6), this.materialsDb['white-lacquer']);
        topSlab.position.y = 0.84;
        topSlab.castShadow = true;
        group.add(topSlab);

        // Faucet and sink portion
        const sink = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.002, 0.4), metalMat);
        sink.name = 'metal-part';
        sink.position.set(0, 0.861, 0);
        group.add(sink);

        const tapBase = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 16), metalMat);
        tapBase.name = 'metal-part';
        tapBase.position.set(0, 0.97, -0.15);
        tapBase.castShadow = true;
        group.add(tapBase);

        const tapSpout = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.02), metalMat);
        tapSpout.name = 'metal-part';
        tapSpout.position.set(0, 1.07, -0.1);
        group.add(tapSpout);

        // Hinge Left Door
        const hingeL = new THREE.Group();
        hingeL.position.set(-0.96, 0.44, 0.29); // far left corner pivot of cabinet face
        
        const doorL = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.72, 0.02), woodMat);
        doorL.name = 'wood-part';
        doorL.position.set(0.47, 0, 0.01);
        doorL.castShadow = doorL.receiveShadow = true;
        
        const knobL = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), metalMat);
        knobL.name = 'metal-part';
        knobL.position.set(0.41, 0.2, 0.02); // close to center opening edge
        doorL.add(knobL);
        hingeL.add(doorL);

        // Hinge Right Door
        const hingeR = new THREE.Group();
        hingeR.position.set(0.96, 0.44, 0.29); // far right corner pivot of cabinet face
        
        const doorR = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.72, 0.02), woodMat);
        doorR.name = 'wood-part';
        doorR.position.set(-0.47, 0, 0.01);
        doorR.castShadow = doorR.receiveShadow = true;

        const knobR = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), metalMat);
        knobR.name = 'metal-part';
        knobR.position.set(-0.41, 0.2, 0.02); // close to center opening edge
        doorR.add(knobR);
        hingeR.add(doorR);

        group.add(hingeL, hingeR);

        // Store references for swing doors animation
        group.userData.hingeL = hingeL;
        group.userData.hingeR = hingeR;
        group.userData.isOpen = false;
        group.userData.doorOpenProgress = 0;
        break;
      }

      case 'Bar Stool': {
        // Slender black steel legs
        const legGeom = new THREE.CylinderGeometry(0.012, 0.008, 0.72, 8);
        const legLocs = [
          [-0.15, 0.36, -0.15], [0.15, 0.36, -0.15],
          [-0.15, 0.36, 0.15], [0.15, 0.36, 0.15]
        ];
        legLocs.forEach(loc => {
          const leg = new THREE.Mesh(legGeom, this.materialsDb['matte-black']);
          leg.position.set(loc[0], loc[1], loc[2]);
          leg.castShadow = true;
          group.add(leg);
        });

        // Footrest ring connectors
        const ringPart1 = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.015, 0.015), this.materialsDb['matte-black']);
        ringPart1.position.set(0, 0.2, -0.15);
        const ringPart2 = ringPart1.clone();
        ringPart2.position.z = 0.15;
        const ringPart3 = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.015, 0.3), this.materialsDb['matte-black']);
        ringPart3.position.set(-0.15, 0.2, 0);
        const ringPart4 = ringPart3.clone();
        ringPart4.position.x = 0.15;
        group.add(ringPart1, ringPart2, ringPart3, ringPart4);

        // Circular cushion seat top
        const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 24), fabricMat);
        seat.name = 'fabric-part';
        seat.position.y = 0.75;
        seat.castShadow = true;
        group.add(seat);
        break;
      }

      case 'Sliding Glass Door': {
        // Dynamic metal frame
        const frameBottom = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 0.06), metalMat);
        frameBottom.name = 'metal-part';
        frameBottom.position.y = 0.03;
        frameBottom.castShadow = true;
        const frameTop = frameBottom.clone();
        frameTop.name = 'metal-part';
        frameTop.position.y = 2.17;

        const stileLeft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.2, 0.06), metalMat);
        stileLeft.name = 'metal-part';
        stileLeft.position.set(-0.97, 1.1, 0);
        stileLeft.castShadow = true;
        const stileRight = stileLeft.clone();
        stileRight.name = 'metal-part';
        stileRight.position.x = 0.97;
        group.add(frameBottom, frameTop, stileLeft, stileRight);

        // Glass sheets
        const glassMat = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.05,
          metalness: 0.9,
          transparent: true,
          opacity: 0.3,
          side: THREE.DoubleSide
        });

        const glass1 = new THREE.Mesh(new THREE.BoxGeometry(0.96, 2.08, 0.02), glassMat);
        glass1.position.set(-0.47, 1.1, -0.01);
        const glass2 = new THREE.Mesh(new THREE.BoxGeometry(0.96, 2.08, 0.02), glassMat);
        glass2.position.set(0.47, 1.1, 0.01);
        group.add(glass1, glass2);

        // Small steel handles attached to sliding pane (glass2)
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.25, 0.04), metalMat);
        handle.name = 'metal-part';
        handle.position.set(-0.44, -0.1, 0.02); // Local coordinates relative to glass2 (centered at 0.47, 1.1, 0.01)
        glass2.add(handle);

        group.userData.doorType = 'slide';
        group.userData.isOpen = false;
        group.userData.openProgress = 0.0;
        group.userData.slidingPane = glass2;
        group.userData.closedX = 0.47;
        group.userData.openX = -0.41;
        break;
      }

      case 'Window': {
        // Dark window frame material for clear contrast against any wall color
        const winFrameMatDark = new THREE.MeshStandardMaterial({
          color: '#1c1917',
          roughness: 0.4,
          metalness: 0.6
        });

        // Glass material with sky-blue emissive glow to simulate daylight
        const winGlassMat = new THREE.MeshStandardMaterial({
          color: '#87CEEB',
          transparent: true,
          opacity: 0.35,
          metalness: 0.8,
          roughness: 0.05,
          emissive: '#4fc3f7',
          emissiveIntensity: 0.3,
          side: THREE.DoubleSide
        });

        // Outer Frame (thicker for visibility)
        const outerFrame = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.3, 0.07), winFrameMatDark);
        outerFrame.name = 'metal-part';
        outerFrame.position.y = 1.35;
        outerFrame.castShadow = outerFrame.receiveShadow = true;
        group.add(outerFrame);

        // Glass Pane (slightly thicker and placed in front of frame for raycast priority)
        const glassPane = new THREE.Mesh(new THREE.BoxGeometry(1.68, 1.18, 0.02), winGlassMat);
        glassPane.position.set(0, 1.35, 0.025);
        group.add(glassPane);

        // Horizontal Divider (crossbar)
        const hDivider = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.035, 0.03), winFrameMatDark);
        hDivider.name = 'metal-part';
        hDivider.position.set(0, 1.35, 0.025);
        group.add(hDivider);

        // Vertical Divider
        const divider = new THREE.Mesh(new THREE.BoxGeometry(0.035, 1.18, 0.03), winFrameMatDark);
        divider.name = 'metal-part';
        divider.position.set(0, 1.35, 0.025);
        group.add(divider);

        // Outer Sill (wider and more prominent)
        const sill = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.12), winFrameMatDark);
        sill.name = 'metal-part';
        sill.position.set(0, 1.35 - 0.65, 0.04);
        sill.castShadow = true;
        group.add(sill);

        // Elegant Curtains and Brass hanging Rod (attached directly to the Window!)
        const rodGeo = new THREE.CylinderGeometry(0.015, 0.015, 2.3, 8);
        const rodMesh = new THREE.Mesh(rodGeo, this.materialsDb['brushed-gold'] || goldMat);
        rodMesh.name = 'metal-part';
        rodMesh.rotation.z = Math.PI / 2;
        rodMesh.position.set(0, 2.08, 0.06);
        rodMesh.castShadow = true;
        group.add(rodMesh);

        // Rod finials (decorative end caps)
        const finialGeo = new THREE.SphereGeometry(0.025, 8, 8);
        const finialL = new THREE.Mesh(finialGeo, this.materialsDb['brushed-gold'] || goldMat);
        finialL.position.set(-1.15, 2.08, 0.06);
        const finialR = finialL.clone();
        finialR.position.set(1.15, 2.08, 0.06);
        group.add(finialL, finialR);

        const curtainMat = this.materialsDb['boucle-cream'] || fabricMat;
        const drapeGeo = new THREE.CylinderGeometry(0.12, 0.16, 1.6, 16);

        const drapeL = new THREE.Mesh(drapeGeo, curtainMat);
        drapeL.name = 'fabric-part';
        drapeL.position.set(-0.98, 1.25, 0.06);
        drapeL.castShadow = true;

        const drapeR = new THREE.Mesh(drapeGeo, curtainMat);
        drapeR.name = 'fabric-part';
        drapeR.position.set(0.98, 1.25, 0.06);
        drapeR.castShadow = true;

        group.add(drapeL, drapeR);

        console.log(`[WINDOW] Spawned Window in room "${roomId}" at position:`, position);
        break;
      }

      case 'Door': {
        // Outer Door Frame
        const frameMat = this.materialsDb['matte-black'];
        const frameTop = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.06, 0.08), frameMat);
        frameTop.position.set(0, 2.12, 0);
        frameTop.castShadow = true;
        
        const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.12, 0.08), frameMat);
        jambL.position.set(-0.48, 1.06, 0);
        jambL.castShadow = true;
        
        const jambR = jambL.clone();
        jambR.position.x = 0.48;
        
        group.add(frameTop, jambL, jambR);

        // Hinge Pivot Group
        const hingeGroup = new THREE.Group();
        hingeGroup.position.set(-0.45, 0, 0); // Position at left jamb edge
        
        // Door slab wood panel
        const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.88, 2.06, 0.04), woodMat);
        doorPanel.name = 'wood-part';
        doorPanel.position.set(0.44, 1.05, 0); // Offset so left edge aligns with hingeGroup pivot
        doorPanel.castShadow = true;
        doorPanel.receiveShadow = true;
        
        // Front Handle Escutcheon Plate
        const plateF = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.01), goldMat);
        plateF.name = 'metal-part';
        plateF.position.set(0.36, 0.0, 0.025);
        doorPanel.add(plateF);
        
        // Front Lever
        const leverF = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.02), goldMat);
        leverF.name = 'metal-part';
        leverF.position.set(0.32, 0.0, 0.045);
        doorPanel.add(leverF);

        // Back Handle Escutcheon Plate
        const plateB = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.01), goldMat);
        plateB.name = 'metal-part';
        plateB.position.set(0.36, 0.0, -0.025);
        doorPanel.add(plateB);
        
        // Back Lever
        const leverB = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.02), goldMat);
        leverB.name = 'metal-part';
        leverB.position.set(0.32, 0.0, -0.045);
        doorPanel.add(leverB);

        hingeGroup.add(doorPanel);
        group.add(hingeGroup);

        group.userData.doorType = 'swing';
        group.userData.isOpen = false;
        group.userData.openProgress = 0.0;
        group.userData.hingePivot = hingeGroup;
        group.userData.closedRotation = 0.0;
        group.userData.openRotation = Math.PI / 2; // Swing 90 degrees
        break;
      }

      case 'Curtains': {
        // High fidelity brass/chrome rod and beautiful velvet drapes
        const rodGeo = new THREE.CylinderGeometry(0.015, 0.015, 2.0, 8);
        const rodMesh = new THREE.Mesh(rodGeo, this.materialsDb['chrome'] || metalMat);
        rodMesh.name = 'metal-part';
        rodMesh.rotation.z = Math.PI / 2;
        rodMesh.position.set(0, 2.2, 0);
        rodMesh.castShadow = true;
        group.add(rodMesh);

        // Rod finials (decorative end caps)
        const finialGeo = new THREE.SphereGeometry(0.035, 12, 12);
        const finialL = new THREE.Mesh(finialGeo, this.materialsDb['chrome'] || metalMat);
        finialL.name = 'metal-part';
        finialL.position.set(-1.02, 2.2, 0);
        
        const finialR = finialL.clone();
        finialR.name = 'metal-part';
        finialR.position.set(1.02, 2.2, 0);
        group.add(finialL, finialR);

        // Beautiful heavy folds curtains
        const curtainMat = this.materialsDb['charcoal-fabric'] || fabricMat;
        const drapeGeo = new THREE.CylinderGeometry(0.12, 0.15, 1.9, 16);
        
        const drapeL = new THREE.Mesh(drapeGeo, curtainMat);
        drapeL.name = 'fabric-part';
        drapeL.position.set(-0.85, 1.25, 0);
        drapeL.castShadow = true;

        const drapeR = new THREE.Mesh(drapeGeo, curtainMat);
        drapeR.name = 'fabric-part';
        drapeR.position.set(0.85, 1.25, 0);
        drapeR.castShadow = true;

        group.add(drapeL, drapeR);
        break;
      }

      case 'Mirror': {
        // Bevelled metal frame with highly reflective silver core
        const frameMat = this.materialsDb['brushed-gold'] || metalMat;
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.4, 0.06), frameMat);
        frame.name = 'metal-part';
        frame.position.set(0, 1.3, 0);
        frame.castShadow = true;
        group.add(frame);

        // Highly polished inner mirror pane (reflects sky blue / studio lights)
        const mirrorPaneMat = new THREE.MeshStandardMaterial({
          color: '#c0fafc',
          roughness: 0.0,
          metalness: 1.0,
          envMapIntensity: 1.0
        });
        const pane = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.3, 0.03), mirrorPaneMat);
        pane.position.set(0, 1.3, 0.02);
        group.add(pane);

        // Frame hanging hooks / string on wall
        const wireGeo = new THREE.BoxGeometry(0.015, 0.12, 0.015);
        const hookL = new THREE.Mesh(wireGeo, frameMat);
        hookL.name = 'metal-part';
        hookL.position.set(-0.3, 2.05, -0.01);
        
        const hookR = hookL.clone();
        hookR.position.x = 0.3;
        group.add(hookL, hookR);
        break;
      }

      case 'Shelf': {
        // Wooden wall plank carrying mini plants and books
        const shelfWoodMat = this.materialsDb['cherry'] || woodMat;
        const plank = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.04, 0.3), shelfWoodMat);
        plank.name = 'wood-part';
        plank.position.set(0, 1.2, 0);
        plank.castShadow = true;
        plank.receiveShadow = true;
        group.add(plank);

        // Two stylish metal wall brackets below the shelf plank
        const bracketMat = this.materialsDb['chrome'] || metalMat;
        const bracketGeo = new THREE.BoxGeometry(0.03, 0.14, 0.22);
        const bracketL = new THREE.Mesh(bracketGeo, bracketMat);
        bracketL.name = 'metal-part';
        bracketL.position.set(-0.4, 1.13, -0.02);
        
        const bracketR = bracketL.clone();
        bracketR.name = 'metal-part';
        bracketR.position.x = 0.4;
        group.add(bracketL, bracketR);

        // Mini plant on shelf (green sphere with tiny white ceramic pot)
        const miniPot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.04, 0.12, 8), potMat);
        miniPot.position.set(-0.35, 1.28, 0.02);
        miniPot.castShadow = true;
        
        const miniLeaves = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), leafMat);
        miniLeaves.position.set(-0.35, 1.36, 0.02);
        miniLeaves.castShadow = true;
        group.add(miniPot, miniLeaves);

        // Small stack of three stylized books with colorful bindings
        const bookMat1 = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.8 }); // Red
        const bookMat2 = new THREE.MeshStandardMaterial({ color: '#3b82f6', roughness: 0.8 }); // Blue
        const bookMat3 = new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.8 }); // Amber
        const bookPagesMat = new THREE.MeshStandardMaterial({ color: '#f4f4f5', roughness: 0.9 }); // Off-white pages

        // Book 1 (bottom)
        const book1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.16), bookMat1);
        book1.position.set(0.2, 1.24, 0.02);
        book1.castShadow = true;
        const pages1 = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.03, 0.15), bookPagesMat);
        pages1.position.set(0.2, 1.24, 0.025);
        group.add(book1, pages1);

        // Book 2 (middle)
        const book2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.14), bookMat2);
        book2.position.set(0.22, 1.28, 0.02);
        book2.rotation.y = 0.1;
        book2.castShadow = true;
        const pages2 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.03, 0.13), bookPagesMat);
        pages2.position.set(0.22, 1.28, 0.025);
        group.add(book2, pages2);

        // Book 3 (top, standing tilted)
        const book3 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.15, 0.13), bookMat3);
        book3.position.set(0.32, 1.31, 0.02);
        book3.rotation.z = -0.15;
        book3.castShadow = true;
        group.add(book3);
        break;
      }

      case 'Appliance': {
        // Brushed metallic washer/dryer cuboid cabinet with circular glass door and glowing LED dashboard
        const cabinetMat = this.materialsDb['chrome'] || metalMat;
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.83, 0.65), cabinetMat);
        body.name = 'metal-part';
        body.position.y = 0.415;
        body.castShadow = true;
        body.receiveShadow = true;
        group.add(body);

        // Front Circular Washer Glass Door with metallic ring
        const outerDoorGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.03, 24);
        const doorRing = new THREE.Mesh(outerDoorGeo, this.materialsDb['chrome'] || metalMat);
        doorRing.name = 'metal-part';
        doorRing.rotation.x = Math.PI / 2;
        doorRing.position.set(0, 0.4, 0.32);
        doorRing.castShadow = true;
        group.add(doorRing);

        const innerGlassGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.035, 16);
        const glassMat = new THREE.MeshStandardMaterial({
          color: '#09090b',
          roughness: 0.1,
          metalness: 0.9,
          transparent: true,
          opacity: 0.85
        });
        const glassDoor = new THREE.Mesh(innerGlassGeo, glassMat);
        glassDoor.rotation.x = Math.PI / 2;
        glassDoor.position.set(0, 0.4, 0.322);
        group.add(glassDoor);

        // Control board panel at top
        const panelBox = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 0.02), darkPlaster);
        panelBox.position.set(0, 0.74, 0.316);
        group.add(panelBox);

        // Small glowing LED cyan dashboard display screen
        const displayScreen = new THREE.Mesh(
          new THREE.BoxGeometry(0.15, 0.05, 0.005),
          new THREE.MeshStandardMaterial({ color: '#09090b', emissive: '#06b6d4', emissiveIntensity: 1.0 })
        );
        displayScreen.position.set(-0.16, 0.74, 0.328);
        group.add(displayScreen);

        // Tiny metal selection knobs
        const knobGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.015, 8);
        const knob = new THREE.Mesh(knobGeo, this.materialsDb['chrome'] || metalMat);
        knob.name = 'metal-part';
        knob.rotation.x = Math.PI / 2;
        knob.position.set(0.14, 0.74, 0.328);
        group.add(knob);
        break;
      }

      default: {
        const geo = new THREE.BoxGeometry(0.8, 0.8, 0.8);
        const mat = new THREE.MeshStandardMaterial({ color: '#78716c', roughness: 0.7 });
        const box = new THREE.Mesh(geo, mat);
        box.position.y = 0.4;
        box.castShadow = true;
        group.add(box);
      }
    }

    group.position.copy(position);
    group.rotation.y = rotationY;

    // Bounding Box Helper
    const size = this.getItemBoundSize(name);
    const wireGeom = new THREE.BoxGeometry(size.w, 0.1, size.l);
    const wireMat = new THREE.MeshBasicMaterial({
      color: '#22c55e',
      wireframe: true,
      transparent: true,
      opacity: 0.0
    });
    const bboxMesh = new THREE.Mesh(wireGeom, wireMat);
    bboxMesh.name = "BBoxHelper";
    bboxMesh.position.y = 0.05;
    group.add(bboxMesh);

    this.scene.add(group);
    return group;
  }

  getItemBoundSize(name) {
    const itemSizes = {
      'Sofa': { w: 2.2, l: 0.9 },
      'Coffee Table': { w: 1.2, l: 0.6 },
      'TV Unit': { w: 1.8, l: 0.45 },
      'Floor Lamp': { w: 0.4, l: 0.4 },
      'Table Lamp': { w: 0.35, l: 0.35 },
      'Rug': { w: 3.0, l: 2.0 },
      'Plant': { w: 0.5, l: 0.5 },
      'Bed': { w: 2.0, l: 2.1 },
      'Wardrobe': { w: 1.6, l: 0.6 },
      'Side Table': { w: 0.5, l: 0.5 },
      'Desk': { w: 1.4, l: 0.7 },
      'Office Chair': { w: 0.65, l: 0.65 },
      'Bookcase': { w: 1.2, l: 0.4 },
      'Window': { w: 1.8, l: 0.2 },
      'Door': { w: 0.9, l: 0.2 },
      'Dining Table': { w: 2.0, l: 1.0 },
      'Dining Chair': { w: 0.5, l: 0.5 },
      'Wall Painting': { w: 1.6, l: 0.05 },
      'Ceiling Light': { w: 0.4, l: 0.4 },
      'Modular Kitchen Counter': { w: 2.0, l: 0.6 },
      'Bar Stool': { w: 0.45, l: 0.45 },
      'Sliding Glass Door': { w: 2.0, l: 0.2 },
      'Curtains': { w: 2.0, l: 0.2 },
      'Mirror': { w: 1.2, l: 0.1 },
      'Shelf': { w: 1.2, l: 0.3 },
      'Appliance': { w: 0.65, l: 0.65 }
    };
    return itemSizes[name] || { w: 0.8, l: 0.8 };
  }

  removeItem(id) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;

    // If it's selected, unselect it
    if (this.selectedItem && this.selectedItem.id === id) {
      this.unselectItem();
    }

    // Recursively dispose geometry and materials
    mesh.traverse(child => {
      if (child.isMesh) {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (Array.isArray(child.material)) {
            child.material.forEach(mat => mat.dispose());
          } else {
            child.material.dispose();
          }
        }
      }
    });

    // Remove from scene
    this.scene.remove(mesh);

    // Delete from itemsMap ledger
    this.itemsMap.delete(id);

    // Clean up from animated TV lists
    if (this.animatedTVs) {
      this.animatedTVs = this.animatedTVs.filter(g => g !== mesh);
    }
  }

  // ----------------------------------------------------
  // Dynamic Material Swapper
  // ----------------------------------------------------
  updateItemMaterial(id, materialKey) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;

    const targetMaterial = this.materialsDb[materialKey];
    if (!targetMaterial) return;

    mesh.traverse(child => {
      if (child.isMesh && child.name !== 'BBoxHelper') {
        const isFabric = materialKey.includes('velvet') || materialKey.includes('leather') || materialKey.includes('fabric') || materialKey.includes('boucle');
        const isWood = materialKey.includes('walnut') || materialKey.includes('oak') || materialKey.includes('cherry') || materialKey.includes('lacquer');
        const isMetal = materialKey.includes('gold') || materialKey.includes('chrome') || materialKey.includes('black');

        if (isFabric && child.name === 'fabric-part') {
          child.material = targetMaterial;
          if (child.userData.originalMaterial) child.userData.originalMaterial = targetMaterial;
        } else if (isWood && child.name === 'wood-part') {
          child.material = targetMaterial;
          if (child.userData.originalMaterial) child.userData.originalMaterial = targetMaterial;
        } else if (isMetal && child.name === 'metal-part') {
          child.material = targetMaterial;
          if (child.userData.originalMaterial) child.userData.originalMaterial = targetMaterial;
        }
      }
    });
  }

  // ----------------------------------------------------
  // Interactions & Raycasting
  // ----------------------------------------------------
  setupInteractions() {
    const dom = this.renderer.domElement;

    // Detect click & drag events
    // Track pointer start position to distinguish click vs drag
    let pointerStartX = 0;
    let pointerStartY = 0;
    let pendingDoorToggle = null; // Deferred door toggle (fires on pointerup if no drag)

    dom.addEventListener('pointerdown', (e) => {
      if (this.isWalkingMode) {
        this.mouseLook.active = true;
        this.mouseLook.prevX = e.clientX;
        this.mouseLook.prevY = e.clientY;
        return;
      }

      pointerStartX = e.clientX;
      pointerStartY = e.clientY;
      pendingDoorToggle = null;

      if (this.paintbrushActive) {
        // Intercept pointerdown when in Paintbrush mode. DO NOT select/drag furniture items.
        return;
      }

      const rect = dom.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / dom.clientWidth) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / dom.clientHeight) * 2 + 1;

      this.raycaster.setFromCamera(this.mouse, this.camera);
      
      const interactable = [];
      this.itemsMap.forEach((mesh) => {
        interactable.push(mesh);
      });

      const intersects = this.raycaster.intersectObjects(interactable, true);

      if (intersects.length > 0) {
        let current = intersects[0].object;
        while (current.parent && current.parent !== this.scene) {
          current = current.parent;
        }

        let matchedId = null;
        this.itemsMap.forEach((mesh, id) => {
          if (mesh === current) {
            matchedId = id;
          }
        });

        if (matchedId) {
          // If it's a door, defer the open/close toggle to pointerup (only if no drag)
          if (current.userData && current.userData.doorType) {
            pendingDoorToggle = { id: matchedId, mesh: current };
          }

          this.selectItem(matchedId);
          if (this.onSelect) this.onSelect(matchedId);
          
          // Start dragging for ALL items (including doors!)
          this.isDragging = true;
          this.controls.enabled = false; // Disable camera orbiting

          // Align drag plane to the height of the item
          this.dragPlane.constant = -current.position.y;
          
          if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragIntersection)) {
            this.dragOffset.copy(current.position).sub(this.dragIntersection);
          }

          if (isWallAttached(current.name)) {
            const room = this.roomRegistry.find(r => r.id === current.userData.roomId);
            if (room) {
              const center = room.center;
              const size = room.size;
              const wLimit = size.width / 2;
              const lLimit = size.length / 2;
              const localX = current.position.x - center.x;
              const localZ = current.position.z - center.z;

              const dNorth = Math.abs(localZ + lLimit);
              const dSouth = Math.abs(localZ - lLimit);
              const dWest = Math.abs(localX + wLimit);
              const dEast = Math.abs(localX - wLimit);
              const minD = Math.min(dNorth, dSouth, dWest, dEast);

              if (minD === dNorth) this.draggedWallSide = 'North';
              else if (minD === dSouth) this.draggedWallSide = 'South';
              else if (minD === dWest) this.draggedWallSide = 'West';
              else this.draggedWallSide = 'East';
              console.log(`[DRAG] Wall-attached item "${current.name}" on wall: ${this.draggedWallSide}`);
            } else {
              this.draggedWallSide = null;
            }
          } else {
            this.draggedWallSide = null;
          }
        }
      } else {
        this.unselectItem();
      }
    });

    // Throttled hover detection for door cursor hint
    let hoverThrottle = 0;

    dom.addEventListener('pointermove', (e) => {
      if (this.isWalkingMode) {
        if (!this.mouseLook.active) return;
        const dx = e.clientX - this.mouseLook.prevX;
        const dy = e.clientY - this.mouseLook.prevY;
        this.mouseLook.prevX = e.clientX;
        this.mouseLook.prevY = e.clientY;

        const sensitivity = 0.003; // smooth looking sensitivity
        this.mouseLook.yaw -= dx * sensitivity;
        this.mouseLook.pitch -= dy * sensitivity;
        // Clamp pitch to prevent camera flipping (72 deg standard)
        this.mouseLook.pitch = Math.max(-Math.PI / 2.5, Math.min(Math.PI / 2.5, this.mouseLook.pitch));

        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y = this.mouseLook.yaw;
        this.camera.rotation.x = this.mouseLook.pitch;
        return;
      }

      // Live 3D Paintbrush hover detection & neon glowing highlights
      if (this.paintbrushActive) {
        const rect = dom.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / dom.clientWidth) * 2 - 1;
        const py = -((e.clientY - rect.top) / dom.clientHeight) * 2 + 1;
        this.raycaster.setFromCamera({ x: px, y: py }, this.camera);

        const paintable = [];
        this.floorsMap.forEach((mesh) => paintable.push(mesh));
        this.wallShellsMap.forEach((mesh) => paintable.push(mesh));
        const intersects = this.raycaster.intersectObjects(paintable, true);

        if (intersects.length > 0) {
          const hoveredMesh = intersects[0].object;
          dom.style.cursor = 'copy'; // paint/copy icon cursor

          if (this.hoveredPaintMesh !== hoveredMesh) {
            // Reset previous glow highlight
            if (this.hoveredPaintMesh && this.hoveredPaintMesh.material) {
              this.hoveredPaintMesh.material.emissive.setHex(this.hoveredPaintMesh.userData.originalEmissive || 0x000000);
            }
            this.hoveredPaintMesh = hoveredMesh;
            if (hoveredMesh.material && hoveredMesh.material.emissive) {
              if (hoveredMesh.userData.originalEmissive === undefined) {
                hoveredMesh.userData.originalEmissive = hoveredMesh.material.emissive.getHex();
              }
              // Glow emerald green for floors, purple for wall shells
              const glowColor = hoveredMesh.userData.type === 'floor' ? 0x10b981 : 0x8b5cf6;
              hoveredMesh.material.emissive.setHex(glowColor);
            }
          }
        } else {
          dom.style.cursor = 'default';
          if (this.hoveredPaintMesh) {
            if (this.hoveredPaintMesh.material) {
              this.hoveredPaintMesh.material.emissive.setHex(this.hoveredPaintMesh.userData.originalEmissive || 0x000000);
            }
            this.hoveredPaintMesh = null;
          }
        }
        return; // Early return to prevent furniture hover overlays
      }

      // Door hover cursor detection (throttled to every 80ms for performance)
      if (!this.isDragging) {
        const now = Date.now();
        if (now - hoverThrottle > 80) {
          hoverThrottle = now;
          const rect = dom.getBoundingClientRect();
          const hx = ((e.clientX - rect.left) / dom.clientWidth) * 2 - 1;
          const hy = -((e.clientY - rect.top) / dom.clientHeight) * 2 + 1;
          this.raycaster.setFromCamera({ x: hx, y: hy }, this.camera);

          const hoverTargets = [];
          this.itemsMap.forEach((mesh) => hoverTargets.push(mesh));
          const hoverHits = this.raycaster.intersectObjects(hoverTargets, true);

          let isDoorHover = false;
          if (hoverHits.length > 0) {
            let hovered = hoverHits[0].object;
            while (hovered.parent && hovered.parent !== this.scene) {
              hovered = hovered.parent;
            }
            if (hovered.userData && hovered.userData.doorType) {
              isDoorHover = true;
            }
          }
          dom.style.cursor = isDoorHover ? 'pointer' : 'default';
        }
      }

      if (!this.isDragging || !this.selectedItem) return;

      const rect = dom.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / dom.clientWidth) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / dom.clientHeight) * 2 + 1;

      this.raycaster.setFromCamera(this.mouse, this.camera);

      if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragIntersection)) {
        const newPos = this.dragIntersection.clone().add(this.dragOffset);
        
        // Update item position in XZ plane
        this.updateItemTransform(this.selectedItem.id, newPos.x, newPos.z, undefined);
      }
    });

    const onPointerUp = (e) => {
      if (this.isWalkingMode) {
        this.mouseLook.active = false;
        return;
      }

      // Clear glow highlights if leaving canvas completely
      if (e.type === 'pointerleave' && this.hoveredPaintMesh) {
        if (this.hoveredPaintMesh.material) {
          this.hoveredPaintMesh.material.emissive.setHex(this.hoveredPaintMesh.userData.originalEmissive || 0x000000);
        }
        this.hoveredPaintMesh = null;
        dom.style.cursor = 'default';
      }

      // Check if this was a click (no significant drag movement)
      const dx = e.clientX - pointerStartX;
      const dy = e.clientY - pointerStartY;
      const wasDrag = Math.sqrt(dx * dx + dy * dy) > 5; // 5px threshold

      if (this.paintbrushActive) {
        if (!wasDrag && e.type === 'pointerup') {
          const rect = dom.getBoundingClientRect();
          this.mouse.x = ((e.clientX - rect.left) / dom.clientWidth) * 2 - 1;
          this.mouse.y = -((e.clientY - rect.top) / dom.clientHeight) * 2 + 1;

          this.raycaster.setFromCamera(this.mouse, this.camera);

          const paintable = [];
          this.floorsMap.forEach((mesh) => paintable.push(mesh));
          this.wallShellsMap.forEach((mesh) => paintable.push(mesh));
          const intersects = this.raycaster.intersectObjects(paintable, true);

          if (intersects.length > 0) {
            const hitMesh = intersects[0].object;
            const uData = hitMesh.userData;
            if (uData && uData.roomId && uData.type) {
              // De-select any active items first
              this.unselectItem();
              if (this.onSelect) this.onSelect(null);

              // Apply paint finish
              if (this.onPaintbrushApply) {
                this.onPaintbrushApply({ roomId: uData.roomId, type: uData.type });
              }
            }
          }
        }
        return; // Intercept pointerup to prevent default item actions
      }

      if (this.isDragging) {
        this.isDragging = false;
        this.draggedWallSide = null;
        this.controls.enabled = true; // Re-enable camera orbiting
      }

      // If it was a click (not a drag) and we have a pending door toggle, fire it now
      if (!wasDrag && pendingDoorToggle) {
        const { id, mesh } = pendingDoorToggle;
        mesh.userData.isOpen = !mesh.userData.isOpen;
        console.log(`[DOOR] ${mesh.userData.doorType} door toggled: ${mesh.userData.isOpen ? 'OPENING' : 'CLOSING'}`);

        // Flash the door handles bright for visual click feedback
        mesh.traverse(child => {
          if (child.isMesh && child.name === 'metal-part' && child.material) {
            child.material.emissive = child.material.emissive || new THREE.Color(0);
            child.material.emissive.set('#ffffff');
            child.material.emissiveIntensity = 2.0;
            setTimeout(() => {
              child.material.emissive.set('#000000');
              child.material.emissiveIntensity = 0;
            }, 300);
          }
        });
      }

      pendingDoorToggle = null;
    };

    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointerleave', onPointerUp);

    // Keyboard rotation & walking keys
    window.addEventListener('keydown', (e) => {
      // Scoped safety: block when writing inside input controls
      if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
        return;
      }

      if (this.isWalkingMode) {
        const key = e.key.toLowerCase();
        if (key === 'w' || key === 'a' || key === 's' || key === 'd') {
          this.walkKeys[key] = true;
        }
        if (e.key === 'Escape') {
          if (this.onExitWalkingMode) {
            this.onExitWalkingMode();
          }
        }
        return;
      }

      if ((e.key === 'r' || e.key === 'R') && this.selectedItem) {
        e.preventDefault(); // Prevent default browser actions
        
        const id = this.selectedItem.id;
        const mesh = this.selectedItem.mesh;
        
        if (isWallAttached(mesh.name)) {
          console.log(`[ROTATION] Rotation bypassed: "${mesh.name}" is locked to wall.`);
          return;
        }
        
        // Rotate by 15 degrees (Math.PI / 12)
        const newRotation = (mesh.rotation.y + Math.PI / 12) % (Math.PI * 2);
        
        this.updateItemTransform(id, mesh.position.x, mesh.position.z, newRotation);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (this.isWalkingMode) {
        const key = e.key.toLowerCase();
        if (key === 'w' || key === 'a' || key === 's' || key === 'd') {
          this.walkKeys[key] = false;
        }
      }
    });
  }

  selectItem(id, skipCallback = false) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;

    this.selectedItem = { id: id, mesh: mesh };

    const box = new THREE.Box3().setFromObject(mesh);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    this.outlineHelper.scale.copy(size).multiplyScalar(1.02);
    this.outlineHelper.position.copy(center);
    this.outlineHelper.rotation.y = mesh.rotation.y;
    this.outlineHelper.visible = true;

    const bboxHelper = mesh.getObjectByName("BBoxHelper");
    if (bboxHelper) {
      bboxHelper.material.opacity = 0.25;
    }

    if (!skipCallback && this.onSelect) this.onSelect(id);
  }

  unselectItem() {
    if (this.selectedItem) {
      const bboxHelper = this.selectedItem.mesh.getObjectByName("BBoxHelper");
      if (bboxHelper) {
        bboxHelper.material.opacity = 0.0;
      }
    }
    this.selectedItem = null;
    this.outlineHelper.visible = false;
    if (this.onSelect) this.onSelect(null);
  }

  updateCollisionVisuals(collisionIds) {
    this.itemsMap.forEach((mesh, id) => {
      const bboxHelper = mesh.getObjectByName("BBoxHelper");
      if (!bboxHelper) return;

      const isColliding = collisionIds.includes(id);

      if (isColliding) {
        bboxHelper.material.color.setHex(0xef4444);
        bboxHelper.material.opacity = 0.4;
      } else {
        bboxHelper.material.color.setHex(0x22c55e);
        bboxHelper.material.opacity = (this.selectedItem && this.selectedItem.id === id) ? 0.25 : 0.0;
      }
    });

    if (this.selectedItem) {
      const mesh = this.selectedItem.mesh;
      const box = new THREE.Box3().setFromObject(mesh);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      this.outlineHelper.scale.copy(size).multiplyScalar(1.02);
      this.outlineHelper.position.copy(center);
      this.outlineHelper.rotation.y = mesh.rotation.y;
    }
  }

  getWallSideFromRotation(rotation) {
    if (rotation === undefined || rotation === null) return null;
    let rot = rotation;
    while (rot > Math.PI) rot -= Math.PI * 2;
    while (rot < -Math.PI) rot += Math.PI * 2;
    
    const deg = rot * (180 / Math.PI);
    
    if (deg >= -45 && deg < 45) return 'North';
    if (deg >= 45 && deg < 135) return 'East';
    if (deg >= -135 && deg < -45) return 'West';
    if (deg >= 135 || deg < -135) return 'South';
    
    return null;
  }

  updateItemTransform(id, x, z, rotation, forceWallSide) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;

    if (isWallAttached(mesh.name)) {
      const room = this.roomRegistry.find(r => r.id === mesh.userData.roomId);
      if (room) {
        const center = room.center;
        const size = room.size;
        const wLimit = size.width / 2;
        const lLimit = size.length / 2;
        const boundSize = this.getItemBoundSize(mesh.name);
        const halfW = boundSize.w / 2;

        const targetX = x !== undefined ? x : mesh.position.x;
        const targetZ = z !== undefined ? z : mesh.position.z;

        const localX = targetX - center.x;
        const localZ = targetZ - center.z;

        let activeWallSide = forceWallSide;
        if (!activeWallSide && this.isDragging && this.selectedItem && this.selectedItem.id === id) {
          // Dynamically recalculate nearest wall during drag so items can move between walls
          const dNorth = Math.abs(localZ + lLimit);
          const dSouth = Math.abs(localZ - lLimit);
          const dWest = Math.abs(localX + wLimit);
          const dEast = Math.abs(localX - wLimit);
          const minD = Math.min(dNorth, dSouth, dWest, dEast);

          if (minD === dNorth) activeWallSide = 'North';
          else if (minD === dSouth) activeWallSide = 'South';
          else if (minD === dWest) activeWallSide = 'West';
          else activeWallSide = 'East';

          // Update draggedWallSide so the drag stays consistent
          this.draggedWallSide = activeWallSide;
        }
        if (!activeWallSide) {
          activeWallSide = this.getWallSideFromRotation(mesh.rotation.y);
        }
        if (!activeWallSide) {
          const dNorth = Math.abs(localZ + lLimit);
          const dSouth = Math.abs(localZ - lLimit);
          const dWest = Math.abs(localX + wLimit);
          const dEast = Math.abs(localX - wLimit);
          const minD = Math.min(dNorth, dSouth, dWest, dEast);

          if (minD === dNorth) activeWallSide = 'North';
          else if (minD === dSouth) activeWallSide = 'South';
          else if (minD === dWest) activeWallSide = 'West';
          else activeWallSide = 'East';
        }

        if (activeWallSide === 'North') {
          mesh.position.z = center.z - lLimit + 0.08;
          mesh.position.x = Math.max(center.x - wLimit + halfW, Math.min(center.x + wLimit - halfW, targetX));
          mesh.rotation.y = 0;
        } else if (activeWallSide === 'South') {
          mesh.position.z = center.z + lLimit - 0.08;
          mesh.position.x = Math.max(center.x - wLimit + halfW, Math.min(center.x + wLimit - halfW, targetX));
          mesh.rotation.y = Math.PI;
        } else if (activeWallSide === 'West') {
          mesh.position.x = center.x - wLimit + 0.08;
          mesh.position.z = Math.max(center.z - lLimit + halfW, Math.min(center.z + lLimit - halfW, targetZ));
          mesh.rotation.y = -Math.PI / 2;
        } else if (activeWallSide === 'East') {
          mesh.position.x = center.x + wLimit - 0.08;
          mesh.position.z = Math.max(center.z - lLimit + halfW, Math.min(center.z + lLimit - halfW, targetZ));
          mesh.rotation.y = Math.PI / 2;
        }
      } else {
        if (x !== undefined) mesh.position.x = x;
        if (z !== undefined) mesh.position.z = z;
        if (rotation !== undefined) mesh.rotation.y = rotation;
      }
    } else {
      if (x !== undefined) mesh.position.x = x;
      if (z !== undefined) mesh.position.z = z;
      if (rotation !== undefined) mesh.rotation.y = rotation;
    }

    if (this.selectedItem && this.selectedItem.id === id) {
      this.selectItem(id, true);
    }

    if (this.onMove) this.onMove(id);
  }

  clearScene() {
    this.unselectItem();
    this.itemsMap.forEach((mesh) => {
      this.scene.remove(mesh);
    });
    this.itemsMap.clear();

    this.floorsMap.forEach((mesh) => {
      this.scene.remove(mesh);
    });
    this.floorsMap.clear();

    this.wallsMap.forEach((group) => {
      this.scene.remove(group);
    });
    this.wallsMap.clear();

    this.wallShellsMap.forEach((mesh) => {
      this.scene.remove(mesh);
    });
    this.wallShellsMap.clear();

    this.floorMesh = null;
    this.wallGroup = null;
    this.wallShellMesh = null;
  }

  removeRoom(roomId) {
    if (this.floorsMap.has(roomId)) {
      this.scene.remove(this.floorsMap.get(roomId));
      this.floorsMap.delete(roomId);
    }
    if (this.wallsMap.has(roomId)) {
      this.scene.remove(this.wallsMap.get(roomId));
      this.wallsMap.delete(roomId);
    }
    if (this.wallShellsMap.has(roomId)) {
      this.scene.remove(this.wallShellsMap.get(roomId));
      this.wallShellsMap.delete(roomId);
    }
    // Remove items belonging to this room
    this.itemsMap.forEach((mesh, itemId) => {
      if (mesh.userData.roomId === roomId) {
        this.scene.remove(mesh);
        this.itemsMap.delete(itemId);
      }
    });
  }

  exportSceneGLB() {
    const exporter = new GLTFExporter();
    const activeId = this.selectedItem ? this.selectedItem.id : null;
    this.unselectItem();

    const helpersRef = [];
    this.itemsMap.forEach(mesh => {
      const helper = mesh.getObjectByName("BBoxHelper");
      if (helper) {
        helpersRef.push({ mesh, helper });
        mesh.remove(helper);
      }
    });

    exporter.parse(
      this.scene,
      (gltf) => {
        helpersRef.forEach(({ mesh, helper }) => {
          mesh.add(helper);
        });

        if (activeId) {
          this.selectItem(activeId);
        }

        const output = JSON.stringify(gltf, null, 2);
        this.downloadFile(output, 'architrix_3d_design.gltf', 'application/json');
      },
      (error) => {
        console.error('An error occurred during GLTF scene export:', error);
      },
      { binary: false }
    );
  }

  downloadFile(content, fileName, contentType) {
    const a = document.createElement("a");
    const file = new Blob([content], { type: contentType });
    a.href = URL.createObjectURL(file);
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  updateSunAndSky(timeOfDay, azimuth, elevation) {
    // Convert azimuth and elevation angles to a 3D direction vector
    const azimuthRad = azimuth * (Math.PI / 180);
    const elevationRad = elevation * (Math.PI / 180);
    
    // Calculate sun position on a hemisphere of radius 12
    const radius = 12;
    const x = radius * Math.cos(elevationRad) * Math.sin(azimuthRad);
    const y = radius * Math.sin(elevationRad);
    const z = radius * Math.cos(elevationRad) * Math.cos(azimuthRad);
    
    this.sunLight.position.set(x, y, z);
    
    // Time-of-day based sky atmosphere color transitions
    let skyColor = new THREE.Color();
    let fogColor = new THREE.Color();
    let sunColor = new THREE.Color();
    let ambientColor = new THREE.Color();
    let sunIntensity = 0;
    let ambientIntensity = 0.15;
    let fillIntensity = 0.1;
    let exposure = 1.0;
    let lampIntensity = 0.1;
    let lampColor = '#000000';
    let isNight = false;

    if (timeOfDay >= 5 && timeOfDay < 7) {
      // Dawn / Sunrise (5:00 - 7:00)
      const t = (timeOfDay - 5) / 2; // 0 to 1
      skyColor.lerpColors(new THREE.Color('#030307'), new THREE.Color('#1f102e'), t);
      fogColor.lerpColors(new THREE.Color('#030307'), new THREE.Color('#1f102e'), t);
      sunColor.set('#ea580c'); // reddish orange dawn
      sunIntensity = t * 0.9;
      ambientColor.lerpColors(new THREE.Color('#080812'), new THREE.Color('#c084fc'), t * 0.3);
      ambientIntensity = 0.15 + t * 0.15;
      fillIntensity = 0.1 + t * 0.1;
      exposure = 0.85 + t * 0.15;
    } else if (timeOfDay >= 7 && timeOfDay < 17) {
      // Daylight (7:00 - 17:00)
      skyColor.set('#0d0f14');
      fogColor.set('#0d0f14');
      sunColor.set('#fff5e6'); // warm bright white
      sunIntensity = 1.25;
      ambientColor.set('#ffffff');
      ambientIntensity = 0.45;
      fillIntensity = 0.3;
      exposure = 1.05;
    } else if (timeOfDay >= 17 && timeOfDay < 19) {
      // Sunset (17:00 - 19:00)
      const t = (timeOfDay - 17) / 2; // 0 to 1
      skyColor.lerpColors(new THREE.Color('#0d0f14'), new THREE.Color('#0d0510'), t);
      fogColor.lerpColors(new THREE.Color('#0d0f14'), new THREE.Color('#0d0510'), t);
      sunColor.lerpColors(new THREE.Color('#fff5e6'), new THREE.Color('#d97706'), t); // fade to golden amber
      sunIntensity = 1.25 - t * 0.6;
      ambientColor.lerpColors(new THREE.Color('#ffffff'), new THREE.Color('#ea580c'), t);
      ambientIntensity = 0.45 - t * 0.25;
      fillIntensity = 0.3 - t * 0.15;
      exposure = 1.05 - t * 0.15;
      lampIntensity = t * 1.5;
      lampColor = '#f59e0b';
    } else {
      // Night (19:00 - 5:00)
      isNight = true;
      let t = 0;
      if (timeOfDay >= 19) {
        t = (timeOfDay - 19) / 5; // 19:00 to 24:00 -> 0 to 1
      } else {
        t = (5 - timeOfDay) / 5; // 0:00 to 5:00 -> 1 to 0
      }
      skyColor.set('#030307');
      fogColor.set('#030307');
      sunColor.set('#4b6cb7'); // soft blue moon light
      sunIntensity = 0.15;
      ambientColor.set('#0f172a'); // deep midnight blue
      ambientIntensity = 0.1;
      fillIntensity = 0.05;
      exposure = 0.85;
      lampIntensity = 2.0;
      lampColor = '#fbbf24'; // warm gold lamp glow
    }

    this.scene.background.copy(skyColor);
    this.scene.fog.color.copy(fogColor);
    this.sunLight.color.copy(sunColor);
    this.sunLight.intensity = sunIntensity;
    this.ambientLight.color.copy(ambientColor);
    this.ambientLight.intensity = ambientIntensity;
    this.fillLight.intensity = fillIntensity;
    this.renderer.toneMappingExposure = exposure;

    // Automatically toggle/update lamp point lights emissive based on night state
    this.updateLampsEmissive(lampIntensity, lampColor);
    
    // Automatically turn on/off smart lamp lights in the database
    this.itemsMap.forEach((mesh, id) => {
      if (mesh.name === 'Floor Lamp' || mesh.name === 'Table Lamp' || mesh.name === 'Ceiling Light') {
        this.toggleSmartLight(id, isNight);
      }
    });
  }

  setLightingPreset(presetKey) {
    if (presetKey === 'daylight') {
      this.scene.background.set('#0d0f14');
      this.scene.fog.color.set('#0d0f14');
      this.renderer.toneMappingExposure = 1.0;
      this.ambientLight.color.set('#ffffff');
      this.ambientLight.intensity = 0.45;
      
      this.sunLight.color.set('#fff5e6');
      this.sunLight.intensity = 1.1;
      this.sunLight.position.set(7, 10, 4);

      this.fillLight.color.set('#90b0ff');
      this.fillLight.intensity = 0.3;
      
      this.updateLampsEmissive(0.1, '#000000');
    } else if (presetKey === 'sunset') {
      this.scene.background.set('#0a060d');
      this.scene.fog.color.set('#0a060d');
      this.renderer.toneMappingExposure = 0.95;
      this.ambientLight.color.set('#f97316');
      this.ambientLight.intensity = 0.25;

      this.sunLight.color.set('#ea580c');
      this.sunLight.intensity = 1.4;
      this.sunLight.position.set(10, 3.5, 2);

      this.fillLight.color.set('#a855f7');
      this.fillLight.intensity = 0.2;

      this.updateLampsEmissive(1.5, '#f59e0b');
    } else if (presetKey === 'cyberpunk') {
      this.scene.background.set('#030307');
      this.scene.fog.color.set('#030307');
      this.renderer.toneMappingExposure = 1.1;
      this.ambientLight.color.set('#0f172a');
      this.ambientLight.intensity = 0.15;

      this.sunLight.color.set('#ec4899'); 
      this.sunLight.intensity = 0.7;
      this.sunLight.position.set(-6, 8, -4);

      this.fillLight.color.set('#06b6d4'); 
      this.fillLight.intensity = 0.6;

      this.updateLampsEmissive(2.5, '#06b6d4');
    } else if (presetKey === 'cozy') {
      this.scene.background.set('#080402');
      this.scene.fog.color.set('#080402');
      this.renderer.toneMappingExposure = 0.85;
      this.ambientLight.color.set('#78350f'); 
      this.ambientLight.intensity = 0.25;

      this.sunLight.color.set('#d97706');
      this.sunLight.intensity = 0.4;
      this.sunLight.position.set(3, 8, 3);

      this.fillLight.color.set('#1e293b');
      this.fillLight.intensity = 0.1;

      this.updateLampsEmissive(2.0, '#fbbf24');
    }
  }

  updateLampsEmissive(intensity, colorHex) {
    this.itemsMap.forEach((mesh) => {
      mesh.traverse(child => {
        if (child.isLight && child instanceof THREE.PointLight) {
          child.intensity = intensity;
          child.color.set(colorHex);
        }
        if (child.isMesh && child.material) {
          if (child.material.emissive) {
            child.material.emissive.set(colorHex);
            child.material.emissiveIntensity = intensity * 0.5;
          }
        }
      });
    });
  }

  setWalkingMode(active, roomCenter, roomSize) {
    this.isWalkingMode = active;
    this.controls.enabled = !active;
    this.activeRoomCenter = roomCenter;
    this.activeRoomSize = roomSize;

    if (active) {
      // Position camera inside the active room at eye level (1.6m)
      this.camera.position.set(roomCenter.x, 1.6, roomCenter.z);
      
      // Reset rotation angles
      this.mouseLook.yaw = 0;
      this.mouseLook.pitch = 0;
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(0, 0, 0);

      // Set OrbitControls target to match
      this.controls.target.set(roomCenter.x, 0.5, roomCenter.z);
      
      // Enable fine keyboard/mouse inputs
      this.walkKeys = { w: false, a: false, s: false, d: false };
      this.mouseLook.active = false;
    } else {
      // Reset to a nice aerial orbit perspective
      this.camera.position.set(roomCenter.x + 6, 7, roomCenter.z + 9);
      this.camera.rotation.order = 'XYZ';
      
      this.controls.target.set(roomCenter.x, 0.5, roomCenter.z);
      this.controls.update();
    }
  }

  /**
   * Register all rooms so the engine can detect which room the player is in.
   * @param {Array<{id: string, center: {x:number, z:number}, size: {width:number, length:number}}>} rooms
   */
  registerRooms(rooms) {
    this.roomRegistry = rooms;
  }

  /**
   * Update walking bounds to a new room without resetting the camera position/rotation.
   * Used during seamless room transitions.
   */
  transitionWalkingBounds(newCenter, newSize) {
    this.activeRoomCenter = newCenter;
    this.activeRoomSize = newSize;
  }

  /**
   * Check if the player camera has crossed into a different registered room.
   * If so, fire the onRoomTransition callback.
   */
  _checkRoomTransition() {
    if (!this.roomRegistry.length || !this.onRoomTransition) return;

    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;

    // Find which room the camera is currently inside
    for (const room of this.roomRegistry) {
      const halfW = room.size.width / 2;
      const halfL = room.size.length / 2;

      const insideX = camX >= room.center.x - halfW && camX <= room.center.x + halfW;
      const insideZ = camZ >= room.center.z - halfL && camZ <= room.center.z + halfL;

      if (insideX && insideZ) {
        // Player is inside this room — is it a different room than current?
        const currentCenterMatch =
          this.activeRoomCenter &&
          Math.abs(this.activeRoomCenter.x - room.center.x) < 0.01 &&
          Math.abs(this.activeRoomCenter.z - room.center.z) < 0.01;

        if (!currentCenterMatch) {
          console.log(`[WALK] Room transition detected → ${room.id}`);
          this.onRoomTransition(room.id);
        }
        break;
      }
    }
  }

  setFocusedRoom(activeRoomId) {
    // 1. Loop through all wall shells and floors and dim the inactive ones
    this.wallShellsMap.forEach((wallShell, roomId) => {
      const isFocused = roomId === activeRoomId;
      if (wallShell && wallShell.material) {
        if (wallShell.userData.originalTransparent === undefined) {
          wallShell.userData.originalTransparent = wallShell.material.transparent || false;
        }
        if (isFocused) {
          wallShell.material.opacity = 1.0;
          wallShell.material.transparent = wallShell.userData.originalTransparent;
        } else {
          wallShell.material.transparent = true;
          wallShell.material.opacity = 0.15;
        }
      }
    });

    this.floorsMap.forEach((floor, roomId) => {
      const isFocused = roomId === activeRoomId;
      if (floor && floor.material) {
        if (floor.userData.originalTransparent === undefined) {
          floor.userData.originalTransparent = floor.material.transparent || false;
        }
        if (isFocused) {
          floor.material.opacity = 1.0;
          floor.material.transparent = floor.userData.originalTransparent;
        } else {
          floor.material.transparent = true;
          floor.material.opacity = 0.40;
        }
      }
    });

    // 2. Also dim items belonging to other rooms to emphasize focused room visual boundaries
    this.itemsMap.forEach((mesh, itemId) => {
      const itemRoomId = mesh.userData.roomId;
      if (itemRoomId) {
        const isFocused = itemRoomId === activeRoomId;
        mesh.traverse(child => {
          if (child.isMesh && child.name !== 'BBoxHelper') {
            if (!child.userData.originalMaterial) {
              child.userData.originalMaterial = child.material;
            }
            if (isFocused) {
              child.material = child.userData.originalMaterial;
            } else {
              child.material = child.userData.originalMaterial.clone();
              child.material.transparent = true;
              child.material.opacity = 0.35;
            }
          }
        });
      }
    });
  }

  createProceduralTexture(type, colorHex) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    if (type === 'wood') {
      // Wood base color
      ctx.fillStyle = colorHex;
      ctx.fillRect(0, 0, 512, 512);

      // Organic linear grains & concentric rings
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
      ctx.lineWidth = 1.8;

      // Draw linear micro-grain lines
      for (let i = 0; i < 50; i++) {
        const x = Math.random() * 512;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(
          x + (Math.random() - 0.5) * 30, 128,
          x + (Math.random() - 0.5) * 30, 384,
          x + (Math.random() - 0.5) * 15, 512
        );
        ctx.stroke();
      }

      // Draw concentric organic rings (knots)
      const knotX = 200 + Math.random() * 112;
      const knotY = 200 + Math.random() * 112;
      for (let r = 20; r < 600; r += 16) {
        ctx.beginPath();
        // Add micro-deviations to the radius using ellipse/bezier to look organic
        const steps = 60;
        for (let s = 0; s <= steps; s++) {
          const theta = (s / steps) * Math.PI * 2;
          const noise = Math.sin(theta * 5) * 2.5 + Math.cos(theta * 3) * 1.5;
          const px = knotX + Math.cos(theta) * (r + noise);
          const py = knotY + Math.sin(theta) * (r + noise) * 0.65; // squished ellipse
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    } else if (type === 'tile') {
      // Base tile color
      ctx.fillStyle = colorHex;
      ctx.fillRect(0, 0, 512, 512);

      // Checkered tiles dark grout borders
      ctx.strokeStyle = 'rgba(39, 39, 42, 0.6)'; // dark charcoal grout
      ctx.lineWidth = 4;
      const tileSize = 128;
      for (let x = 0; x <= 512; x += tileSize) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 512);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, x);
        ctx.lineTo(512, x);
        ctx.stroke();
      }

      // Individual tile marbleized shading
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          const tx = col * tileSize;
          const ty = row * tileSize;

          // Draw a soft marble vein in each tile
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(tx + 10, ty + 10);
          ctx.bezierCurveTo(
            tx + 40, ty + 50,
            tx + 80, ty + 20,
            tx + 118, ty + 118
          );
          ctx.stroke();

          // Soft ambient corner gradient
          const grad = ctx.createRadialGradient(tx + 64, ty + 64, 10, tx + 64, ty + 64, 90);
          grad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
          grad.addColorStop(1, 'rgba(0, 0, 0, 0.08)');
          ctx.fillStyle = grad;
          ctx.fillRect(tx + 2, ty + 2, tileSize - 4, tileSize - 4);
        }
      }
    } else if (type === 'marble') {
      // Carrera Marble base color
      ctx.fillStyle = colorHex;
      ctx.fillRect(0, 0, 512, 512);

      // Create subtle cloudy background variations
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      for (let i = 0; i < 20; i++) {
        ctx.beginPath();
        ctx.arc(Math.random() * 512, Math.random() * 512, 50 + Math.random() * 100, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.03)';
      for (let i = 0; i < 15; i++) {
        ctx.beginPath();
        ctx.arc(Math.random() * 512, Math.random() * 512, 40 + Math.random() * 80, 0, Math.PI * 2);
        ctx.fill();
      }

      // Elegant linear branching veins using randomized bezier curves
      const drawVein = (startX, startY, endX, endY, color, width) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        const cp1x = startX + (endX - startX) * 0.33 + (Math.random() - 0.5) * 120;
        const cp1y = startY + (endY - startY) * 0.33 + (Math.random() - 0.5) * 120;
        const cp2x = startX + (endX - startX) * 0.66 + (Math.random() - 0.5) * 120;
        const cp2y = startY + (endY - startY) * 0.66 + (Math.random() - 0.5) * 120;
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, endX, endY);
        ctx.stroke();
      };

      // Draw dark veins
      for (let i = 0; i < 8; i++) {
        const sx = Math.random() * 512;
        const sy = 0;
        const ex = Math.random() * 512;
        const ey = 512;
        drawVein(sx, sy, ex, ey, 'rgba(0, 0, 0, 0.12)', 1.5 + Math.random() * 2);
        if (Math.random() > 0.4) {
          drawVein(sx + (ex - sx) * 0.5, sy + 256, sx + (ex - sx) * 0.5 + (Math.random() - 0.5) * 150, sy + 384, 'rgba(0, 0, 0, 0.08)', 0.8 + Math.random());
        }
      }

      // Draw bright highlights veins
      for (let i = 0; i < 5; i++) {
        const sx = 0;
        const sy = Math.random() * 512;
        const ex = 512;
        const ey = Math.random() * 512;
        drawVein(sx, sy, ex, ey, 'rgba(255, 255, 255, 0.25)', 1.0 + Math.random());
      }
    } else if (type === 'terrazzo') {
      // Base paint background color
      ctx.fillStyle = colorHex;
      ctx.fillRect(0, 0, 512, 512);

      // Curated slate, teal, ochre, amber chips
      const chipsColors = [
        '#ea580c', // terracotta
        '#3f3f46', // slate grey
        '#f5f5f4', // cream
        '#d97706', // ochre gold
        '#16a34a', // sage green
        '#0891b2', // blue teal
        '#ffffff', // bright white
        '#b45309'  // brick amber
      ];

      // Draw scattered multi-angle chips
      const numChips = 220;
      for (let i = 0; i < numChips; i++) {
        const cx = Math.random() * 512;
        const cy = Math.random() * 512;
        const size = 6 + Math.random() * 18;
        const color = chipsColors[Math.floor(Math.random() * chipsColors.length)];

        ctx.fillStyle = color;
        ctx.beginPath();

        if (Math.random() > 0.45) {
          // Polygon stone chip
          const numPoints = 3 + Math.floor(Math.random() * 3); // 3 to 5 sides
          for (let p = 0; p < numPoints; p++) {
            const angle = (p / numPoints) * Math.PI * 2 + Math.random() * 0.5;
            const px = cx + Math.cos(angle) * (size * 0.65);
            const py = cy + Math.sin(angle) * (size * 0.65);
            if (p === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
        } else {
          // Rounded pebble chip
          ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2);
        }
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.06)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    } else if (type === 'velvet') {
      // Royal Velvet base color
      ctx.fillStyle = colorHex;
      ctx.fillRect(0, 0, 512, 512);

      // Micro-pile noise grain overlay
      const imgData = ctx.getImageData(0, 0, 512, 512);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        const noise = (Math.random() - 0.5) * 16;
        data[i] = Math.max(0, Math.min(255, data[i] + noise));
        data[i+1] = Math.max(0, Math.min(255, data[i+1] + noise));
        data[i+2] = Math.max(0, Math.min(255, data[i+2] + noise));
      }
      ctx.putImageData(imgData, 0, 0);

      // Velvet sheen radial gradient overlay
      const grad1 = ctx.createLinearGradient(0, 0, 512, 512);
      grad1.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
      grad1.addColorStop(0.5, 'rgba(0, 0, 0, 0.12)');
      grad1.addColorStop(1, 'rgba(255, 255, 255, 0.08)');
      ctx.fillStyle = grad1;
      ctx.fillRect(0, 0, 512, 512);

      const grad2 = ctx.createRadialGradient(256, 256, 50, 256, 256, 350);
      grad2.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
      grad2.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
      ctx.fillStyle = grad2;
      ctx.fillRect(0, 0, 512, 512);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    return texture;
  }

  updateItemCustomColor(id, category, colorHex, textureType = null) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;

    mesh.traverse(child => {
      if (child.isMesh && child.name !== 'BBoxHelper') {
        const isFabric = category === 'fabric' && child.name === 'fabric-part';
        const isWood = category === 'wood' && child.name === 'wood-part';
        const isMetal = category === 'metal' && child.name === 'metal-part';

        if (isFabric || isWood || isMetal) {
          // Clone material to prevent updating other instances of the same standard color swatch
          if (child.material && !child.userData.customMaterialCloned) {
            child.material = child.material.clone();
            child.userData.customMaterialCloned = true;
          }

          child.material.color.set(colorHex);

          if (textureType) {
            const texture = this.createProceduralTexture(textureType, colorHex);
            child.material.map = texture;
            if (textureType === 'wood') {
              child.material.roughness = 0.55;
              child.material.metalness = 0.0;
            } else if (textureType === 'tile') {
              child.material.roughness = 0.25;
              child.material.metalness = 0.15;
            } else if (textureType === 'marble') {
              child.material.roughness = 0.12;
              child.material.metalness = 0.10;
            } else if (textureType === 'terrazzo') {
              child.material.roughness = 0.40;
              child.material.metalness = 0.0;
            } else if (textureType === 'velvet') {
              child.material.roughness = 0.95;
              child.material.metalness = 0.05;
            }
            child.material.needsUpdate = true;
          } else {
            // Remove previous map texture if not procedurally textured
            child.material.map = null;
            child.material.needsUpdate = true;
          }
        }
      }
    });
  }

  toggleSmartLight(id, isOn) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;

    mesh.traverse(child => {
      if (child instanceof THREE.PointLight) {
        child.intensity = isOn ? (mesh.name === 'Floor Lamp' ? 1.8 : (mesh.name === 'Table Lamp' ? 0.8 : 2.0)) : 0;
      }
      if (child.isMesh && child.material) {
        if (child.material.emissive) {
          // If cloned, update emissive; otherwise clone first
          if (!child.userData.customMaterialCloned) {
            child.material = child.material.clone();
            child.userData.customMaterialCloned = true;
          }
          child.material.emissiveIntensity = isOn ? 1.2 : 0.05;
        }
      }
    });
  }

  toggleCabinet(id, isOpen) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;
    mesh.userData.isOpen = isOpen;
    console.log(`[ENGINE] Toggled open/close state of ${id} to: ${isOpen}`);
  }

  toggleTVScreen(id, isOn) {
    const mesh = this.itemsMap.get(id);
    if (!mesh) return;
    mesh.userData.screenPower = isOn;
    console.log(`[ENGINE] TV Screen power state for ${id} set to: ${isOn}`);
  }
}

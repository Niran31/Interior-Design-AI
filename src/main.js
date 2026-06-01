import './style.css';
import { NLPProcessor } from './nlp-processor.js';
import { CollisionEngine } from './collision-engine.js';
import { ThreeEngine } from './three-engine.js';
import { BlueprintParser } from './blueprint-parser.js';

// Instantiate Core Engines
const nlp = new NLPProcessor();
const physics = new CollisionEngine();
const blueprintParser = new BlueprintParser();
let threeApp;

// App State
let roomList = [];
let activeRoomId = null;
let currentRoomConfig = null; // Pointer synchronization for backward compatibility
let placedItems = [];
let selectedItemId = null;
let shadowEnabled = true;

// Paintbrush Customizer State
let paintbrushActive = false;
let loadedPaintbrushSwatch = { category: 'wall', key: 'white', color: '#fafafa', name: 'Alabaster White', extraCost: 0 };

// Vector Editor Global States
let activeBlueprintPreset = null;
let uploadedImgObject = null;
let blueprintDrawMode = 'select';
let blueprintPortalRotation = 0; // degrees: 0, 90, 180, 270
let customBlueprintEdits = { walls: [], portals: [] };
let dragStartPoint = null; // { x, y } in canvas space
let currentMousePos = null; // { x, y } in canvas space
let activePolygonVertices = [];


// ----------------------------------------------------
// Architrix Premium HSL Conversion Helpers
// ----------------------------------------------------
function hslToHex(h, s, l) {
  l /= 100;
  const a = (s * Math.min(l, 1 - l)) / 100;
  const f = n => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function hexToHsl(hex) {
  hex = hex.replace(/^#/, '');
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  }
  let r = parseInt(hex.substring(0, 2), 16) / 255;
  let g = parseInt(hex.substring(2, 4), 16) / 255;
  let b = parseInt(hex.substring(4, 6), 16) / 255;

  let max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;

  if (max === min) {
    h = s = 0;
  } else {
    let d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100)
  };
}

// ----------------------------------------------------
// Multi-Room Helper Operations & Navigation Manager
// ----------------------------------------------------
function getCurrentRoom() {
  return roomList.find(r => r.id === activeRoomId) || null;
}

function deduplicateConnectingDoors() {
  if (roomList.length <= 1) return;

  logConsole('[SYSTEM]', 'Checking for duplicate doors on shared room boundaries...', 'system');

  const doors = placedItems.filter(item => item.name === 'Door' || item.name === 'Sliding Glass Door');
  if (doors.length <= 1) return;

  const toRemoveIds = new Set();

  // Find all adjacent room pairs and their shared boundaries
  for (let i = 0; i < roomList.length; i++) {
    for (let j = i + 1; j < roomList.length; j++) {
      const rA = roomList[i];
      const rB = roomList[j];

      const offsetA = rA.offset || { x: 0, z: 0 };
      const offsetB = rB.offset || { x: 0, z: 0 };
      const dimA = rA.dimensions;
      const dimB = rB.dimensions;

      const xMinA = offsetA.x - dimA.width / 2;
      const xMaxA = offsetA.x + dimA.width / 2;
      const zMinA = offsetA.z - dimA.length / 2;
      const zMaxA = offsetA.z + dimA.length / 2;

      const xMinB = offsetB.x - dimB.width / 2;
      const xMaxB = offsetB.x + dimB.width / 2;
      const zMinB = offsetB.z - dimB.length / 2;
      const zMaxB = offsetB.z + dimB.length / 2;

      let sharesWall = false;
      let wallType = ''; // 'X' or 'Z'
      let wallCoord = 0;
      let rangeMin = 0;
      let rangeMax = 0;

      // Check if they share an East/West wall
      if (Math.abs(xMaxA - xMinB) < 0.15) {
        sharesWall = true;
        wallType = 'X';
        wallCoord = (xMaxA + xMinB) / 2;
        rangeMin = Math.max(zMinA, zMinB);
        rangeMax = Math.min(zMaxA, zMaxB);
      } else if (Math.abs(xMaxB - xMinA) < 0.15) {
        sharesWall = true;
        wallType = 'X';
        wallCoord = (xMaxB + xMinA) / 2;
        rangeMin = Math.max(zMinA, zMinB);
        rangeMax = Math.min(zMaxA, zMaxB);
      }
      // Check if they share a North/South wall
      else if (Math.abs(zMaxA - zMinB) < 0.15) {
        sharesWall = true;
        wallType = 'Z';
        wallCoord = (zMaxA + zMinB) / 2;
        rangeMin = Math.max(xMinA, xMinB);
        rangeMax = Math.min(xMaxA, xMaxB);
      } else if (Math.abs(zMaxB - zMinA) < 0.15) {
        sharesWall = true;
        wallType = 'Z';
        wallCoord = (zMaxB + zMinA) / 2;
        rangeMin = Math.max(xMinA, xMinB);
        rangeMax = Math.min(xMaxA, xMaxB);
      }

      // If they share a wall and overlap range is valid
      if (sharesWall && (rangeMax - rangeMin > 0.1)) {
        // Find all doors on this shared wall
        const boundaryDoors = doors.filter(door => {
          if (toRemoveIds.has(door.id)) return false;
          
          const posX = door.position.x;
          const posZ = door.position.z;

          if (wallType === 'X') {
            const nearWall = Math.abs(posX - wallCoord) < 0.25;
            const inRange = posZ >= rangeMin - 0.2 && posZ <= rangeMax + 0.2;
            return nearWall && inRange;
          } else {
            const nearWall = Math.abs(posZ - wallCoord) < 0.25;
            const inRange = posX >= rangeMin - 0.2 && posX <= rangeMax + 0.2;
            return nearWall && inRange;
          }
        });

        // If there is more than 1 door on this shared boundary, deduplicate!
        if (boundaryDoors.length > 1) {
          logConsole('[SYSTEM]', `Deduplicating ${boundaryDoors.length} doors on shared wall between "${rA.name}" and "${rB.name}" at ${wallType}=${wallCoord.toFixed(2)}m`, 'system');
          
          // Keep the first door, mark the rest for removal
          for (let k = 1; k < boundaryDoors.length; k++) {
            toRemoveIds.add(boundaryDoors[k].id);
          }
        }
      }
    }
  }

  if (toRemoveIds.size > 0) {
    // Perform cleanup from placedItems and roomList items
    placedItems = placedItems.filter(item => {
      const shouldKeep = !toRemoveIds.has(item.id);
      if (!shouldKeep) {
        // Also remove from the room's logical items array
        const parentRoom = roomList.find(r => r.id === item.roomId);
        if (parentRoom && parentRoom.items) {
          const idx = parentRoom.items.indexOf(item.name);
          if (idx !== -1) {
            parentRoom.items.splice(idx, 1);
          }
        }
      }
      return shouldKeep;
    });

    logConsole('[SYSTEM]', `Removed ${toRemoveIds.size} duplicate/overlapping connecting door(s) from layout.`, 'system');
  }
}

function updateConnectingDoorsRoomId(newActiveRoomId) {
  if (roomList.length <= 1) return;

  const activeRoom = roomList.find(r => r.id === newActiveRoomId);
  if (!activeRoom) return;

  const doors = placedItems.filter(item => item.name === 'Door' || item.name === 'Sliding Glass Door');
  
  doors.forEach(door => {
    for (const room of roomList) {
      if (room.id === newActiveRoomId) continue;

      const offsetA = activeRoom.offset || { x: 0, z: 0 };
      const offsetB = room.offset || { x: 0, z: 0 };
      const dimA = activeRoom.dimensions;
      const dimB = room.dimensions;

      const xMinA = offsetA.x - dimA.width / 2;
      const xMaxA = offsetA.x + dimA.width / 2;
      const zMinA = offsetA.z - dimA.length / 2;
      const zMaxA = offsetA.z + dimA.length / 2;

      const xMinB = offsetB.x - dimB.width / 2;
      const xMaxB = offsetB.x + dimB.width / 2;
      const zMinB = offsetB.z - dimB.length / 2;
      const zMaxB = offsetB.z + dimB.length / 2;

      let sharesWall = false;
      let wallType = '';
      let wallCoord = 0;
      let rangeMin = 0;
      let rangeMax = 0;

      if (Math.abs(xMaxA - xMinB) < 0.15) {
        sharesWall = true;
        wallType = 'X';
        wallCoord = (xMaxA + xMinB) / 2;
        rangeMin = Math.max(zMinA, zMinB);
        rangeMax = Math.min(zMaxA, zMaxB);
      } else if (Math.abs(xMaxB - xMinA) < 0.15) {
        sharesWall = true;
        wallType = 'X';
        wallCoord = (xMaxB + xMinA) / 2;
        rangeMin = Math.max(zMinA, zMinB);
        rangeMax = Math.min(zMaxA, zMaxB);
      } else if (Math.abs(zMaxA - zMinB) < 0.15) {
        sharesWall = true;
        wallType = 'Z';
        wallCoord = (zMaxA + zMinB) / 2;
        rangeMin = Math.max(xMinA, xMinB);
        rangeMax = Math.min(xMaxA, xMaxB);
      } else if (Math.abs(zMaxB - zMinA) < 0.15) {
        sharesWall = true;
        wallType = 'Z';
        wallCoord = (zMaxB + zMinA) / 2;
        rangeMin = Math.max(xMinA, xMinB);
        rangeMax = Math.min(xMaxA, xMaxB);
      }

      if (sharesWall && (rangeMax - rangeMin > 0.1)) {
        const posX = door.position.x;
        const posZ = door.position.z;
        let onBoundary = false;

        if (wallType === 'X') {
          const nearWall = Math.abs(posX - wallCoord) < 0.25;
          const inRange = posZ >= rangeMin - 0.2 && posZ <= rangeMax + 0.2;
          onBoundary = nearWall && inRange;
          if (onBoundary) {
            const currentWallSide = threeApp.getWallSideFromRotation(door.rotation);
            if (currentWallSide !== 'East' && currentWallSide !== 'West') {
              onBoundary = false; // skip perpendicular corner doors
            }
          }
        } else {
          const nearWall = Math.abs(posZ - wallCoord) < 0.25;
          const inRange = posX >= rangeMin - 0.2 && posX <= rangeMax + 0.2;
          onBoundary = nearWall && inRange;
          if (onBoundary) {
            const currentWallSide = threeApp.getWallSideFromRotation(door.rotation);
            if (currentWallSide !== 'North' && currentWallSide !== 'South') {
              onBoundary = false; // skip perpendicular corner doors
            }
          }
        }

        if (onBoundary && door.roomId !== newActiveRoomId) {
          const currentWallSide = threeApp.getWallSideFromRotation(door.rotation);
          let oppositeWallSide = null;
          if (currentWallSide === 'North') oppositeWallSide = 'South';
          else if (currentWallSide === 'South') oppositeWallSide = 'North';
          else if (currentWallSide === 'East') oppositeWallSide = 'West';
          else if (currentWallSide === 'West') oppositeWallSide = 'East';

          logConsole('[SYSTEM]', `Migrating boundary door "${door.name}" room association from "${door.roomId}" to active room "${newActiveRoomId}" on ${oppositeWallSide} wall for visual synchronization.`, 'system');
          door.roomId = newActiveRoomId;
          
          if (door.mesh) {
            door.mesh.userData.roomId = newActiveRoomId;
            threeApp.updateItemTransform(door.id, door.position.x, door.position.z, undefined, oppositeWallSide);
          }
        }
      }
    }
  });
}

function createRoomItems(room) {
  const wLimit = room.dimensions.width / 2;
  const lLimit = room.dimensions.length / 2;
  const offset = room.offset || { x: 0, z: 0 };
  let diningChairCount = 0;
  const newItems = [];

  room.items.forEach((item, index) => {
    let x = 0;
    let z = 0;
    let rotation = 0;

    const bSize = threeApp.getItemBoundSize(item);

    if (item === 'Sofa') {
      x = 0;
      z = lLimit - bSize.l / 2 - 0.1;
      rotation = Math.PI;
    } else if (item === 'TV Unit') {
      x = 0;
      z = -lLimit + bSize.l / 2 + 0.1;
      rotation = 0;
    } else if (item === 'Coffee Table') {
      x = 0;
      z = 0.4;
    } else if (item === 'Rug') {
      x = 0;
      z = 0;
    } else if (item === 'Floor Lamp') {
      x = wLimit - 0.5;
      z = lLimit - 0.5;
    } else if (item === 'Bed') {
      x = 0;
      z = -lLimit + bSize.l / 2 + 0.1;
      rotation = 0;
    } else if (item === 'Wardrobe') {
      x = -wLimit + bSize.w / 2 + 0.1;
      z = lLimit / 2;
      rotation = Math.PI / 2;
    } else if (item === 'Side Table') {
      x = 1.3;
      z = -lLimit + bSize.l / 2 + 0.1;
    } else if (item === 'Desk') {
      x = wLimit - bSize.w / 2 - 0.1;
      z = -lLimit + bSize.l / 2 + 0.1;
      rotation = -Math.PI / 2;
    } else if (item === 'Office Chair') {
      x = wLimit - bSize.w / 2 - 0.6;
      z = -lLimit + bSize.l / 2 + 0.1;
      rotation = Math.PI / 2;
    } else if (item === 'Bookcase') {
      x = -wLimit + bSize.w / 2 + 0.1;
      z = -lLimit / 2;
      rotation = Math.PI / 2;
    } else if (item === 'Dining Table') {
      x = -wLimit + bSize.w / 2 + 0.8;
      z = 0;
      rotation = Math.PI / 2;
    } else if (item === 'Dining Chair') {
      const tableX = -wLimit + 1.8;
      const chairIndex = diningChairCount++;
      if (chairIndex % 2 === 0) {
        x = tableX + 0.6;
        rotation = -Math.PI / 2;
      } else {
        x = tableX - 0.6;
        rotation = Math.PI / 2;
      }
      const staggerIndex = Math.floor(chairIndex / 2);
      z = 0.5 - (staggerIndex * 0.8);
    } else if (item === 'Wall Painting') {
      x = 0;
      z = -lLimit + 0.08;
      rotation = 0;
    } else if (item === 'Ceiling Light') {
      x = 0;
      z = 0;
    } else if (item === 'Modular Kitchen Counter') {
      x = -wLimit + bSize.w / 2 + 0.1;
      z = -lLimit + bSize.l / 2 + 0.1;
      rotation = 0;
    } else if (item === 'Bar Stool') {
      const stoolIndex = newItems.filter(i => i.name === 'Bar Stool').length;
      x = -wLimit + 1.2 + (stoolIndex * 0.45);
      z = -lLimit + 1.0;
      rotation = 0;
    } else if (item === 'Window') {
      // Smart window placement: avoid the connecting door wall and the TV/furniture wall (north)
      let windowWall = 'west'; // default for single rooms
      if (room.connection) {
        const dir = room.connection.direction;
        // Door is placed on the wall facing the parent room.
        // 'east' means parent is east → door on west wall → window on south or east wall
        // 'west' means parent is west → door on east wall → window on south or west wall
        // 'north' means parent is north → door on south wall → window on west or east wall
        // 'south' means parent is south → door on north wall → window on west or east wall
        if (dir === 'east') windowWall = 'south';
        else if (dir === 'west') windowWall = 'south';
        else if (dir === 'north') windowWall = 'west';
        else if (dir === 'south') windowWall = 'west';
      }
      if (windowWall === 'west') {
        x = -wLimit + 0.08;
        z = 0;
        rotation = -Math.PI / 2;
      } else if (windowWall === 'east') {
        x = wLimit - 0.08;
        z = 0;
        rotation = Math.PI / 2;
      } else if (windowWall === 'south') {
        x = 0;
        z = lLimit - 0.08;
        rotation = Math.PI;
      } else { // north
        x = 0;
        z = -lLimit + 0.08;
        rotation = 0;
      }
    } else if (item === 'Sliding Glass Door') {
      x = wLimit - 0.08;
      z = 0;
      rotation = -Math.PI / 2;
    } else if (item === 'Door') {
      if (room.connection) {
        const dir = room.connection.direction;
        if (dir === 'east') {
          x = -wLimit + 0.08;
          z = 0;
          rotation = -Math.PI / 2;
        } else if (dir === 'west') {
          x = wLimit - 0.08;
          z = 0;
          rotation = Math.PI / 2;
        } else if (dir === 'north') {
          x = 0;
          z = lLimit - 0.08;
          rotation = 0;
        } else if (dir === 'south') {
          x = 0;
          z = -lLimit + 0.08;
          rotation = Math.PI;
        }
      } else {
        x = wLimit - 1.0;
        z = lLimit - 0.08;
        rotation = Math.PI;
      }
    } else if (item === 'Curtains') {
      const hasWindow = room.items.includes('Window');
      if (hasWindow) {
        let windowWall = 'west';
        if (room.connection) {
          const dir = room.connection.direction;
          if (dir === 'east' || dir === 'west') windowWall = 'south';
          else windowWall = 'west';
        }
        if (windowWall === 'west') {
          x = -wLimit + 0.12;
          z = 0;
          rotation = -Math.PI / 2;
        } else if (windowWall === 'east') {
          x = wLimit - 0.12;
          z = 0;
          rotation = Math.PI / 2;
        } else if (windowWall === 'south') {
          x = 0;
          z = lLimit - 0.12;
          rotation = Math.PI;
        } else {
          x = 0;
          z = -lLimit + 0.12;
          rotation = 0;
        }
      } else {
        x = 0;
        z = lLimit - 0.08;
        rotation = Math.PI;
      }
    } else if (item === 'Mirror') {
      x = 0;
      z = -lLimit + 0.08;
      rotation = 0;
    } else if (item === 'Shelf') {
      x = 1.0;
      z = -lLimit + 0.08;
      rotation = 0;
    } else if (item === 'Appliance') {
      x = -wLimit + bSize.w / 2 + 0.15;
      z = lLimit - bSize.l / 2 - 0.15;
      rotation = 0;
    } else {
      x = -wLimit + 1.2 + (index * 0.4);
      z = -lLimit + 1.5 + (index * 0.3);
    }

    // Default material keys
    let defaultMaterial = 'cherry';
    if (['Sofa', 'Bed', 'Office Chair', 'Dining Chair', 'Bar Stool', 'Curtains'].includes(item)) {
      defaultMaterial = 'charcoal-fabric';
    } else if (['Floor Lamp', 'Table Lamp', 'Ceiling Light', 'Sliding Glass Door', 'Window', 'Mirror', 'Appliance'].includes(item)) {
      defaultMaterial = 'chrome';
    } else if (['Modular Kitchen Counter'].includes(item)) {
      defaultMaterial = 'walnut';
    }

    // Determine Multi-Component Swatch initializers
    let materialKeys = {};
    if (item === 'Sofa' || item === 'Bed') {
      materialKeys = { fabric: 'charcoal-fabric', wood: 'cherry' };
    } else if (item === 'Dining Chair' || item === 'Office Chair') {
      materialKeys = { fabric: 'charcoal-fabric', metal: 'chrome' };
    } else if (item === 'Bar Stool') {
      materialKeys = { fabric: 'charcoal-fabric', wood: 'cherry', metal: 'chrome' };
    } else if (item === 'Dining Table') {
      materialKeys = { wood: 'cherry', metal: 'brushed-gold' };
    } else if (item === 'Coffee Table' || item === 'Desk') {
      materialKeys = { wood: 'cherry', metal: 'chrome' };
    } else if (item === 'Side Table' || item === 'Wardrobe' || item === 'Bookcase' || item === 'TV Unit' || item === 'Door') {
      materialKeys = { wood: 'cherry', metal: 'chrome' };
    } else if (item === 'Curtains') {
      materialKeys = { fabric: 'charcoal-fabric', metal: 'chrome' };
    } else if (item === 'Mirror') {
      materialKeys = { metal: 'brushed-gold' };
    } else if (item === 'Shelf') {
      materialKeys = { wood: 'cherry', metal: 'chrome' };
    } else if (item === 'Appliance') {
      materialKeys = { metal: 'chrome' };
    } else if (['Floor Lamp', 'Table Lamp', 'Ceiling Light', 'Sliding Glass Door', 'Window'].includes(item)) {
      materialKeys = { metal: 'chrome' };
    } else {
      // Default fallback
      materialKeys = { wood: 'cherry' };
    }

    newItems.push({
      id: `${item.toLowerCase().replace(/ /g, '-')}-${Math.floor(Math.random() * 1000)}`,
      name: item,
      position: { x: offset.x + x, z: offset.z + z }, // Absolute world coords
      size: { w: bSize.w, l: bSize.l },
      rotation: rotation,
      materialKey: defaultMaterial,
      materialKeys: materialKeys,
      roomId: room.id
    });
  });

  // Align Rug to Coffee Table or Dining Table center if present in the same room
  const rugItem = newItems.find(i => i.name === 'Rug');
  if (rugItem) {
    const tableItem = newItems.find(i => i.name === 'Coffee Table') || newItems.find(i => i.name === 'Dining Table');
    if (tableItem) {
      rugItem.position.x = tableItem.position.x;
      rugItem.position.z = tableItem.position.z;
    }
  }

  return newItems;
}

function rebuildAllRoomsScene() {
  // Deduplicate duplicate/redundant doors on shared wall boundaries before spawning
  deduplicateConnectingDoors();

  // Shift active connecting doors to the active room's interior side before spawning
  if (activeRoomId) {
    updateConnectingDoorsRoomId(activeRoomId);
  }

  // Clear scene items and room structures
  threeApp.clearScene();

  logConsole('[SCENE]', 'Rebuilding multi-room scene from coordinate offsets...', 'scene');

  // Build each room's floor and walls
  roomList.forEach(room => {
    const offset = room.offset || { x: 0, z: 0 };
    threeApp.buildRoom(room.dimensions, room.flooring, room.wallColor, room.id, offset);
  });

  // Spawn each item's mesh
  placedItems.forEach(item => {
    const mesh = threeApp.spawnProceduralMesh(item.name, { x: item.position.x, y: 0, z: item.position.z }, item.rotation, item.roomId);
    item.mesh = mesh;
    threeApp.itemsMap.set(item.id, mesh);
    
    // Scale custom wall partitions dynamically
    if (item.name === 'Wall Partition' && item.size && item.size.w !== undefined) {
      mesh.scale.set(item.size.w, 1, 1);
    }
    
    // Restore custom materials
    if (item.materialKeys) {
      Object.keys(item.materialKeys).forEach(cat => {
        threeApp.updateItemMaterial(item.id, item.materialKeys[cat]);
      });
    } else {
      threeApp.updateItemMaterial(item.id, item.materialKey);
    }

    // Restore Bespoke paint customizer & texture overlay settings
    if (item.hasCustomColor && item.customHSL) {
      const customHex = hslToHex(item.customHSL.h, item.customHSL.s, item.customHSL.l);
      threeApp.updateItemCustomColor(item.id, item.customCategory || 'wood', customHex, item.customTextureType || null);
    }

    // Restore smart interaction toggle features states
    if (item.smartLightOn !== undefined) {
      threeApp.toggleSmartLight(item.id, item.smartLightOn);
    }
    if (item.cabinetOpen !== undefined) {
      threeApp.toggleCabinet(item.id, item.cabinetOpen);
    }
    if (item.tvScreenOn !== undefined) {
      threeApp.toggleTVScreen(item.id, item.tvScreenOn);
    }
    if (item.drawerOpen !== undefined) {
      threeApp.toggleCabinet(item.id, item.drawerOpen);
    }
  });

  // Sync active room visual transparencies/dimming
  if (activeRoomId) {
    threeApp.setFocusedRoom(activeRoomId);
  }

  // Register all rooms with the engine for walkthrough room transitions
  threeApp.registerRooms(roomList.map(r => ({
    id: r.id,
    center: r.offset || { x: 0, z: 0 },
    size: { width: r.dimensions.width, length: r.dimensions.length }
  })));

  // Refresh tabs and quotation ledger
  renderRoomTabs();
  renderQuotationLedger();
  updateCollisions();
}

function renderRoomTabs() {
  const container = document.getElementById('room-tabs-container');
  if (!container) return;

  container.innerHTML = '';
  roomList.forEach(room => {
    const isActive = room.id === activeRoomId;
    const tab = document.createElement('div');
    tab.className = `room-tab ${isActive ? 'active' : ''}`;
    
    // Create tab content with a close button if there is more than 1 room
    const nameSpan = document.createElement('span');
    nameSpan.innerText = `${room.name} (${room.dimensions.width}x${room.dimensions.length}m)`;
    nameSpan.style.cursor = 'pointer';
    nameSpan.addEventListener('click', () => {
      selectActiveRoom(room.id);
    });
    tab.appendChild(nameSpan);

    if (roomList.length > 1) {
      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'room-tab-delete-btn';
      deleteBtn.innerHTML = '&times;';
      deleteBtn.title = 'Delete room';
      deleteBtn.style.marginLeft = '8px';
      deleteBtn.style.background = 'transparent';
      deleteBtn.style.border = 'none';
      deleteBtn.style.color = 'var(--text-muted)';
      deleteBtn.style.cursor = 'pointer';
      deleteBtn.style.fontSize = '14px';
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteRoom(room.id);
      });
      tab.appendChild(deleteBtn);
    }

    container.appendChild(tab);
  });
}

function selectActiveRoom(roomId) {
  activeRoomId = roomId;
  const activeRoom = getCurrentRoom();
  currentRoomConfig = activeRoom; // pointer compatibility
  
  // Dynamically shift connecting doors to the active room's interior side
  updateConnectingDoorsRoomId(roomId);
  
  threeApp.setFocusedRoom(roomId);
  
  // Sync the wall color picker UI values
  const wallGroupEl = document.getElementById('wall-paint-picker-group');
  if (wallGroupEl && activeRoom) {
    wallGroupEl.style.display = 'block';
    const wallColorPicker = document.getElementById('wall-color-picker');
    const wallColorHex = document.getElementById('wall-color-hex');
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
    const hex = wallColors[activeRoom.wallColor] || (activeRoom.wallColor.startsWith('#') ? activeRoom.wallColor : '#fafafa');
    if (wallColorPicker) wallColorPicker.value = hex;
    if (wallColorHex) wallColorHex.innerText = hex.toUpperCase();
  }

  // Redraw tabs
  renderRoomTabs();

  // If inspector is open on an item belonging to this room, keep it, otherwise unselect
  if (threeApp.selectedItem) {
    const item = placedItems.find(i => i.id === threeApp.selectedItem.id);
    if (!item || item.roomId !== roomId) {
      threeApp.unselectItem();
      renderInspector(null);
    } else {
      renderInspector(item.id);
    }
  } else {
    renderInspector(null);
  }

  // Sync NLP parsed extraction logs sidebar
  if (activeRoom) {
    renderExtractionLogs({
      roomType: activeRoom.type,
      dimensions: activeRoom.dimensions,
      style: activeRoom.style || 'modern',
      flooring: activeRoom.flooring,
      lighting: activeRoom.lighting || 'daylight',
      constraints: []
    });
  }

  logConsole('[SYSTEM]', `Focused active room to: ${activeRoom ? activeRoom.name : roomId}`, 'system');
}

function deleteRoom(roomId) {
  logConsole('[SYSTEM]', `Deleting room: ${roomId}`, 'warn');
  
  // Remove room structures and active items from ThreeEngine
  threeApp.removeRoom(roomId);

  // Prune arrays
  roomList = roomList.filter(r => r.id !== roomId);
  placedItems = placedItems.filter(item => item.roomId !== roomId);

  // Re-focus remaining room
  if (activeRoomId === roomId && roomList.length > 0) {
    activeRoomId = roomList[0].id;
  }

  rebuildAllRoomsScene();
  if (roomList.length > 0) {
    selectActiveRoom(activeRoomId);
  } else {
    activeRoomId = null;
    currentRoomConfig = null;
    renderInspector(null);
  }
}

function addNewAdjacentRoom(type, dimensions, direction) {
  const activeRoom = getCurrentRoom();
  if (!activeRoom) return;

  const W1 = activeRoom.dimensions.width;
  const L1 = activeRoom.dimensions.length;
  const W2 = dimensions.width;
  const L2 = dimensions.length;

  let newOffset = { x: activeRoom.offset.x, z: activeRoom.offset.z };

  if (direction === 'east') {
    newOffset.x += W1/2 + W2/2;
  } else if (direction === 'west') {
    newOffset.x -= W1/2 + W2/2;
  } else if (direction === 'north') {
    newOffset.z -= L1/2 + L2/2;
  } else if (direction === 'south') {
    newOffset.z += L1/2 + L2/2;
  }

  // Create default furniture items list based on room type, automatically including a connecting 'Door'
  let items = [];
  if (type === 'living-room') {
    items = ['Sofa', 'Coffee Table', 'TV Unit', 'Floor Lamp', 'Rug', 'Door', 'Window'];
  } else if (type === 'bedroom') {
    items = ['Bed', 'Side Table', 'Table Lamp', 'Wardrobe', 'Door', 'Window'];
  } else if (type === 'kitchen') {
    items = ['Modular Kitchen Counter', 'Bar Stool', 'Bar Stool', 'Ceiling Light', 'Door', 'Window'];
  } else if (type === 'office') {
    items = ['Desk', 'Office Chair', 'Bookcase', 'Table Lamp', 'Door', 'Window'];
  } else {
    items = ['Sofa', 'Coffee Table', 'Plant', 'Door', 'Window'];
  }

  // Check if parent room already has a door on this boundary wall
  const parentWLimit = W1 / 2;
  const parentLLimit = L1 / 2;
  let wallCoord = 0;
  let isXWall = false;

  if (direction === 'east') {
    wallCoord = activeRoom.offset.x + parentWLimit;
    isXWall = true;
  } else if (direction === 'west') {
    wallCoord = activeRoom.offset.x - parentWLimit;
    isXWall = true;
  } else if (direction === 'north') {
    wallCoord = activeRoom.offset.z - parentLLimit;
    isXWall = false;
  } else if (direction === 'south') {
    wallCoord = activeRoom.offset.z + parentLLimit;
    isXWall = false;
  }

  const parentDoors = placedItems.filter(item => 
    item.roomId === activeRoom.id && 
    (item.name === 'Door' || item.name === 'Sliding Glass Door')
  );

  let hasDoorOnConnectingWall = false;
  parentDoors.forEach(door => {
    if (isXWall) {
      if (Math.abs(door.position.x - wallCoord) < 0.25) {
        hasDoorOnConnectingWall = true;
      }
    } else {
      if (Math.abs(door.position.z - wallCoord) < 0.25) {
        hasDoorOnConnectingWall = true;
      }
    }
  });

  if (hasDoorOnConnectingWall) {
    items = items.filter(item => item !== 'Door');
  }

  const newRoomId = `room-${Date.now()}`;
  const newRoom = {
    id: newRoomId,
    name: type.charAt(0).toUpperCase() + type.slice(1).replace('-', ' ') + ' ' + (roomList.length + 1),
    type: type,
    dimensions: dimensions,
    offset: newOffset,
    flooring: 'wooden',
    wallColor: 'white',
    lighting: 'daylight',
    style: activeRoom.style || 'modern',
    connection: { direction, parentId: activeRoom.id },
    items: items
  };

  roomList.push(newRoom);
  
  // Calculate furniture placements for the new room
  const newRoomItems = createRoomItems(newRoom);
  placedItems = placedItems.concat(newRoomItems);

  // Redraw the scene
  rebuildAllRoomsScene();

  // Select the newly created room
  selectActiveRoom(newRoomId);

  logConsole('[SYSTEM]', `Added adjacent room "${newRoom.name}" connected on the ${direction.toUpperCase()}.`, 'system');
}

// Price Sheet Database (Base costs)
const priceSheet = {
  'Sofa': 850,
  'Coffee Table': 320,
  'TV Unit': 450,
  'Floor Lamp': 150,
  'Table Lamp': 75,
  'Rug': 240,
  'Plant': 60,
  'Bed': 1200,
  'Wardrobe': 950,
  'Side Table': 180,
  'Desk': 380,
  'Office Chair': 220,
  'Bookcase': 290,
  'Dining Table': 650,
  'Dining Chair': 140,
  'Wall Painting': 210,
  'Ceiling Light': 320,
  'Modular Kitchen Counter': 980,
  'Bar Stool': 120,
  'Door': 250,
  'Sliding Glass Door': 750,
  'Window': 400,
  'Curtains': 180,
  'Mirror': 260,
  'Shelf': 95,
  'Appliance': 680
};

// Swatch Database representing premium upgrade materials
const materialSwatches = {
  fabric: [
    { key: 'charcoal-fabric', name: 'Charcoal Fabric', color: '#374151', extraCost: 0 },
    { key: 'navy-velvet', name: 'Royal Navy Velvet', color: '#1e3a8a', extraCost: 120 },
    { key: 'forest-velvet', name: 'Forest Velvet', color: '#064e3b', extraCost: 120 },
    { key: 'cognac-leather', name: 'Cognac Leather', color: '#92400e', extraCost: 240 },
    { key: 'onyx-leather', name: 'Onyx Leather', color: '#111827', extraCost: 200 },
    { key: 'boucle-cream', name: 'Pearl Bouclé', color: '#f5f5f4', extraCost: 80 }
  ],
  wood: [
    { key: 'cherry', name: 'Warm Cherry', color: '#7c2d12', extraCost: 0 },
    { key: 'walnut', name: 'Dark Walnut', color: '#3b1c0a', extraCost: 100 },
    { key: 'oak', name: 'Natural Oak', color: '#b45309', extraCost: 60 },
    { key: 'white-lacquer', name: 'White Matte', color: '#f3f4f6', extraCost: 40 }
  ],
  metal: [
    { key: 'chrome', name: 'Chrome Silver', color: '#e4e4e7', extraCost: 0 },
    { key: 'brushed-gold', name: 'Brushed Brass', color: '#fbbf24', extraCost: 50 },
    { key: 'matte-black', name: 'Matte Black', color: '#1f2937', extraCost: 30 }
  ]
};

// Room Finishes Swatches Database representing walls & flooring upgrades
const roomSwatches = {
  wall: [
    { key: 'white', name: 'Alabaster White', color: '#fafafa', extraCost: 0 },
    { key: 'grey', name: 'Charcoal Slate', color: '#52525b', extraCost: 80 },
    { key: 'beige', name: 'Travertine Beige', color: '#d4d4d8', extraCost: 60 },
    { key: 'blue', name: 'Classic Navy', color: '#1e293b', extraCost: 100 },
    { key: 'green', name: 'Sage Green Plaster', color: '#86efac', extraCost: 120 },
    { key: 'terracotta', name: 'Ochre Terracotta', color: '#c2410c', extraCost: 110 },
    { key: 'cream', name: 'Pearl Cream', color: '#fffbeb', extraCost: 50 }
  ],
  flooring: [
    { key: 'wooden', name: 'Warm Cherry Wood', color: '#6b4c35', extraCost: 0 },
    { key: 'herringbone', name: 'Dark Herringbone Oak', color: '#b45309', extraCost: 350 },
    { key: 'marble', name: 'Pearl White Marble', color: '#e5e7eb', extraCost: 500 },
    { key: 'concrete', name: 'Slate Concrete', color: '#4b5563', extraCost: 200 },
    { key: 'terrazzo', name: 'Terrazzo Mosaic', color: '#e7e5e4', extraCost: 400 },
    { key: 'tile', name: 'Porcelain Tile', color: '#f1f5f9', extraCost: 150 },
    { key: 'carpet', name: 'Charcoal Plush Carpet', color: '#3f3f46', extraCost: 180 }
  ]
};

// ----------------------------------------------------
// Console Logger Utility
// ----------------------------------------------------
function logConsole(prefix, text, category = 'system') {
  const container = document.getElementById('console-log');
  if (!container) return;

  const entry = document.createElement('div');
  entry.className = 'log-entry';

  // Get current timestamp
  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];

  entry.innerHTML = `
    <span class="log-time">${timeStr}</span>
    <span class="log-prefix ${category}">${prefix}</span>
    <span class="log-msg">${text}</span>
  `;

  container.appendChild(entry);
  container.scrollTop = container.scrollHeight;
}

// ----------------------------------------------------
// UI Flowchart pipeline animation node state managers
// ----------------------------------------------------
function resetPipelineNodes() {
  const nodes = ['node-input', 'node-nlp', 'node-asset', 'node-scene', 'node-edit', 'node-export'];
  nodes.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.className = 'pipeline-node';
  });
}

function updatePipelineNode(activeId, completedIds = []) {
  resetPipelineNodes();
  completedIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('completed');
  });
  const activeEl = document.getElementById(activeId);
  if (activeEl) activeEl.classList.add('active');
}

// ----------------------------------------------------
// Interactive 3D Generation Pipeline Orchestration
// ----------------------------------------------------
async function runGenerationPipeline(text) {
  document.getElementById('engine-status').innerText = "GENERATION PIPELINE RUNNING...";
  logConsole('[SYSTEM]', 'User launched 3D Layout Generation pipeline.', 'system');

  // Step 1: Input Validation
  updatePipelineNode('node-input');
  logConsole('[INPUT]', `Evaluating prompt format...`, 'system');
  await sleep(400);

  if (!text || text.trim().length < 5) {
    updatePipelineNode('node-input');
    logConsole('[INPUT]', 'Validation Failed: Input description too short.', 'err');
    showWarningBadge("Input invalid. Please describe the room type and desired furniture pieces (min 5 characters).", "error");
    document.getElementById('engine-status').innerText = "SYSTEM ERROR";
    return;
  }

  // Step 2: NLP Parsing
  updatePipelineNode('node-nlp', ['node-input']);
  logConsole('[NLP]', 'Parsing room dimensions, style preference, and constraint dependencies...', 'nlp');
  await sleep(600);

  const parsed = nlp.parseDescription(text);
  currentRoomConfig = parsed;
  logConsole('[NLP]', `Semantic parsing successful. Extracted Room: ${parsed.roomType.toUpperCase()} (${parsed.dimensions.width}mx${parsed.dimensions.length}m), Style: ${parsed.style.toUpperCase()}`, 'nlp');

  // Render extracted constraint variables on left inspector
  renderExtractionLogs(parsed);

  if (parsed.warnings.length > 0) {
    parsed.warnings.forEach(warn => {
      logConsole('[NLP-WARN]', warn, 'warn');
    });
    showWarningBadge(parsed.warnings.join('<br>'), 'warning');
  } else {
    hideWarningBadge();
  }

  // Step 3: Asset Retrieval matching styles
  updatePipelineNode('node-asset', ['node-input', 'node-nlp']);
  logConsole('[ASSETS]', 'Querying Architrix 3D asset catalog database...', 'asset');
  await sleep(500);

  logConsole('[ASSETS]', `Styling Theme "${parsed.style.toUpperCase()}" matches verified assets. Applying procedurals...`, 'asset');
  parsed.items.forEach(item => {
    const cost = priceSheet[item] || 100;
    logConsole('[ASSETS]', `Retrieved asset model: "${item}" (Est price: $${cost}) with ${parsed.style} materials.`, 'asset');
  });

  // Step 4: Scene Assembly 3D construction
  updatePipelineNode('node-scene', ['node-input', 'node-nlp', 'node-asset']);
  logConsole('[SCENE]', `Initializing ${parsed.dimensions.width}mx${parsed.dimensions.length}m scene boundary shell...`, 'scene');
  await sleep(600);

  // Initialize standard default room structure at center offset (0, 0)
  const defaultRoom = {
    id: `room-${Date.now()}`,
    name: parsed.roomType.charAt(0).toUpperCase() + parsed.roomType.slice(1),
    type: parsed.roomType,
    dimensions: parsed.dimensions,
    offset: { x: 0, z: 0 },
    flooring: parsed.flooring,
    wallColor: parsed.wallColor,
    lighting: parsed.lighting,
    style: parsed.style,
    items: parsed.items
  };

  roomList = [defaultRoom];
  activeRoomId = defaultRoom.id;
  currentRoomConfig = defaultRoom; // compatibility pointer

  // Clean placed items lists
  placedItems = [];
  threeApp.clearScene();
  threeApp.itemsMap.clear();

  logConsole('[SCENE]', 'Calculating spatial anchor points and aligning furniture coordinate indices...', 'scene');

  // Generate local item variables inside default room
  const defaultItems = createRoomItems(defaultRoom);
  placedItems = defaultItems;

  // Re-render multi-room scenes
  rebuildAllRoomsScene();
  selectActiveRoom(defaultRoom.id);

  // Step 5: Collision Detection & Validation Checks
  updatePipelineNode('node-edit', ['node-input', 'node-nlp', 'node-asset', 'node-scene']);
  logConsole('[COLLISION]', 'Running spatial check intersections...', 'scene');
  await sleep(400);

  updateCollisions();

  // Step 6: Export ready state
  updatePipelineNode('node-export', ['node-input', 'node-nlp', 'node-asset', 'node-scene', 'node-edit']);
  logConsole('[SYSTEM]', 'Procedural generation sequence finished. User editing workspace unlocked.', 'scene');
  document.getElementById('engine-status').innerText = "SYSTEM ONLINE: DESIGN COMPLETED";

  // Toggle wall paint customizer panel and sync values
  const wallGroupEl = document.getElementById('wall-paint-picker-group');
  if (wallGroupEl) {
    wallGroupEl.style.display = 'block';
    const wallColorPicker = document.getElementById('wall-color-picker');
    const wallColorHex = document.getElementById('wall-color-hex');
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
    const hex = wallColors[parsed.wallColor] || '#fafafa';
    if (wallColorPicker) wallColorPicker.value = hex;
    if (wallColorHex) wallColorHex.innerText = hex.toUpperCase();
  }

  // Build quotation table
  renderQuotationLedger();
}

// ----------------------------------------------------
// Collision Checks & UI Markers
// ----------------------------------------------------
function updateCollisions() {
  if (roomList.length === 0) return;

  const collisions = physics.checkCollisions(placedItems, roomList);
  const toast = document.getElementById('collision-toast');
  const toastText = document.getElementById('collision-toast-text');
  const solverBox = document.getElementById('solver-container');
  const solverSummary = document.getElementById('solver-summary');

  const collidingIds = [];

  if (collisions.length > 0) {
    logConsole('[COLLISION]', `Spatial warning: ${collisions.length} overlaps/bounds violations detected.`, 'warn');
    
    const primaryWarn = collisions[0].description;
    toastText.innerText = primaryWarn;
    toast.classList.add('visible');

    solverSummary.innerHTML = collisions.map(c => `&bull; ${c.description}`).join('<br>');
    solverBox.style.display = 'block';

    collisions.forEach(c => {
      if (c.itemA && !collidingIds.includes(c.itemA.id)) collidingIds.push(c.itemA.id);
      if (c.itemB && !collidingIds.includes(c.itemB.id)) collidingIds.push(c.itemB.id);
    });
  } else {
    toast.classList.remove('visible');
    solverBox.style.display = 'none';
  }

  threeApp.updateCollisionVisuals(collidingIds);
}

// ----------------------------------------------------
// Vector Nudging Layout Optimization Solver
// ----------------------------------------------------
function solveActiveLayout() {
  if (roomList.length === 0 || placedItems.length === 0) return;

  logConsole('[SOLVER]', 'Initiating layout optimization. Applying AABB boundary force nudging...', 'nlp');
  
  const result = physics.resolveLayout(placedItems, roomList);
  
  if (result.fixesApplied > 0) {
    placedItems.forEach(item => {
      threeApp.updateItemTransform(item.id, item.position.x, item.position.z, item.rotation);
    });

    if (activeRoomId) {
      updateConnectingDoorsRoomId(activeRoomId);
    }

    logConsole('[SOLVER]', `Optimization successful: resolved coordinates using ${result.iterations} solver passes and applied ${result.fixesApplied} vector offsets.`, 'scene');
  } else {
    logConsole('[SOLVER]', 'Spatial optimization complete: layout coordinates already conform to spacing constraints.', 'scene');
  }

  updateCollisions();
  renderQuotationLedger();

  if (threeApp.selectedItem) {
    renderInspector(threeApp.selectedItem.id);
  }
}

// ----------------------------------------------------
// UI Render Components
// ----------------------------------------------------
function renderExtractionLogs(parsed) {
  const container = document.getElementById('extraction-results');
  if (!container) return;

  let constraintsHtml = parsed.constraints.length > 0 
    ? parsed.constraints.map(c => `<div style="font-size:11.5px; color:var(--text-secondary); margin-bottom:4px;">&bull; ${c.description}</div>`).join('')
    : '<div style="font-size:11.5px; color:var(--text-muted);">None parsed from raw text.</div>';

  container.innerHTML = `
    <div class="extraction-row">
      <span class="extraction-label">Room Type</span>
      <span class="extraction-val highlight">${parsed.roomType.toUpperCase()}</span>
    </div>
    <div class="extraction-row">
      <span class="extraction-label">Dimensions</span>
      <span class="extraction-val">${parsed.dimensions.width}m x ${parsed.dimensions.length}m</span>
    </div>
    <div class="extraction-row">
      <span class="extraction-label">Style / Theme</span>
      <span class="extraction-val">${parsed.style}</span>
    </div>
    <div class="extraction-row">
      <span class="extraction-label">Flooring Type</span>
      <span class="extraction-val">${parsed.flooring}</span>
    </div>
    <div class="extraction-row">
      <span class="extraction-label">Lighting Theme</span>
      <span class="extraction-val">${parsed.lighting}</span>
    </div>
    <div style="margin-top: 8px;">
      <div style="font-size: 11px; text-transform:uppercase; font-weight:600; color:var(--text-muted); margin-bottom:4px;">Constraint Maps</div>
      ${constraintsHtml}
    </div>
  `;
}

function renderInspector(id) {
  const container = document.getElementById('inspector-container');
  if (!container) return;

  if (!id) {
    selectedItemId = null;
    const activeRoom = getCurrentRoom();
    if (activeRoom) {
      const typeBadge = activeRoom.type.toUpperCase().replace('-', ' ');
      
      const wallHtml = roomSwatches.wall.map(sw => {
        const isActive = paintbrushActive 
          ? (loadedPaintbrushSwatch.category === 'wall' && loadedPaintbrushSwatch.key === sw.key)
          : (sw.key === activeRoom.wallColor);
        const priceText = sw.extraCost > 0 ? `<span class="swatch-price-badge">+$${sw.extraCost}</span>` : '<span class="swatch-price-badge standard">Standard</span>';
        return `
          <button class="swatch-chip ${isActive ? 'active' : ''}" data-room-swatch-key="${sw.key}" data-category="wall">
            <span class="swatch-color-preview" style="background-color: ${sw.color}; border: 1px solid var(--border-color);"></span>
            <span>${sw.name}</span>
            ${priceText}
          </button>
        `;
      }).join('');

      const floorHtml = roomSwatches.flooring.map(sw => {
        const isActive = paintbrushActive 
          ? (loadedPaintbrushSwatch.category === 'floor' && loadedPaintbrushSwatch.key === sw.key)
          : (sw.key === activeRoom.flooring);
        const priceText = sw.extraCost > 0 ? `<span class="swatch-price-badge">+$${sw.extraCost}</span>` : '<span class="swatch-price-badge standard">Standard</span>';
        return `
          <button class="swatch-chip ${isActive ? 'active' : ''}" data-room-swatch-key="${sw.key}" data-category="flooring">
            <span class="swatch-color-preview" style="background-color: ${sw.color}; border: 1px solid var(--border-color);"></span>
            <span>${sw.name}</span>
            ${priceText}
          </button>
        `;
      }).join('');

      const roomOptions = roomList.map(r => `
        <option value="${r.id}" ${r.id === activeRoomId ? 'selected' : ''}>
          ${r.name} (${r.dimensions.width}x${r.dimensions.length}m)
        </option>
      `).join('');
      
      const roomSelectorHtml = `
        <div style="margin-bottom: 12px; display: flex; flex-direction: column; gap: 4px;">
          <label for="focused-room-selector" style="font-size: 11px; font-weight: 700; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px;">Focus Room (2D Layout)</label>
          <select id="focused-room-selector" class="preset-dropdown" style="width: 100%; padding: 8px; border-radius: 8px; background: rgba(0,0,0,0.25); border: 1px solid var(--border-color); color: var(--text-primary); font-size: 12px; outline: none; cursor: pointer; transition: border-color 0.2s;">
            ${roomOptions}
          </select>
        </div>
      `;

      const paintbrushToggleBtnHtml = `
        <button id="paintbrush-mode-toggle" class="paintbrush-toggle-btn ${paintbrushActive ? 'active' : ''}">
          🎨 ${paintbrushActive ? 'Deactivate Paintbrush' : 'Activate 3D Paintbrush'}
        </button>
      `;

      const paintbrushStatusBadgeHtml = paintbrushActive
        ? `<span class="paintbrush-status-badge scanning">Active Painting</span>`
        : `<span class="paintbrush-status-badge ready">Inactive</span>`;

      let swatchPreviewHtml = '';
      if (paintbrushActive) {
        const colorPreview = `<span class="swatch-color-preview" style="background-color: ${loadedPaintbrushSwatch.color}; border: 1px solid var(--border-color); width: 16px; height: 16px; display: inline-block; border-radius: 4px; flex-shrink: 0;"></span>`;
        swatchPreviewHtml = `
          <div class="paintbrush-preview-block">
            ${colorPreview}
            <div style="display:flex; flex-direction:column; gap:2px; overflow:hidden;">
              <span style="font-size:10px; font-weight:700; text-transform:uppercase; color:var(--text-muted);">${loadedPaintbrushSwatch.category === 'wall' ? 'Wall Paint Accent' : 'Flooring Finish'}</span>
              <span style="font-size:12px; font-weight:600; color:var(--text-primary); text-overflow:ellipsis; overflow:hidden; white-space:nowrap;">${loadedPaintbrushSwatch.name}</span>
            </div>
            <span style="margin-left:auto; font-size:10px; font-weight:600; color:var(--accent-purple); flex-shrink: 0;">${loadedPaintbrushSwatch.extraCost > 0 ? `+$${loadedPaintbrushSwatch.extraCost}` : 'Standard'}</span>
          </div>
        `;
      }

      const paintbrushCardHtml = `
        <div class="paintbrush-card ${paintbrushActive ? 'active' : ''}">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <span style="font-size:12px; font-weight:700; color:var(--text-primary); text-transform:uppercase; letter-spacing:0.5px;">3D Paintbrush Customizer</span>
            ${paintbrushStatusBadgeHtml}
          </div>
          <div style="font-size:11px; color:var(--text-secondary); margin-bottom:10px; line-height:1.4;">
            ${paintbrushActive 
              ? 'Hover over floors or walls in the 3D viewport (green for floors, purple for walls) and click to paint rooms individually!' 
              : 'Toggle 3D paintbrush to load any swatch or bespoke mixture and paint surfaces dynamically in the viewport.'}
          </div>
          ${paintbrushToggleBtnHtml}
          ${swatchPreviewHtml}
        </div>
      `;

      // Interactive manual lighting switches per room
      const roomLights = placedItems.filter(item => 
        item.roomId === activeRoomId && 
        ['Floor Lamp', 'Table Lamp', 'Ceiling Light'].includes(item.name)
      );

      let roomLightsHtml = '';
      if (roomLights.length === 0) {
        roomLightsHtml = `
          <div class="empty-state" style="padding: 10px 0; text-align: center; color: var(--text-muted); font-size: 11px;">
            No light fixtures detected in this room. Spawn a Ceiling Light or Lamp from the library to toggle manual controls!
          </div>
        `;
      } else {
        const allOn = roomLights.every(light => light.smartLightOn !== false);
        const lightsListHtml = roomLights.map(light => {
          if (light.smartLightOn === undefined) light.smartLightOn = true;
          return `
            <div class="light-fixture-item" style="display: flex; justify-content: space-between; align-items: center; padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,0.03);">
              <div style="display: flex; flex-direction: column;">
                <span style="font-size: 11.5px; font-weight: 600; color: var(--text-primary);">${light.name}</span>
                <span style="font-size: 9.5px; color: var(--text-muted);">${light.id}</span>
              </div>
              <label class="premium-switch">
                <input type="checkbox" class="room-light-toggle" data-light-id="${light.id}" ${light.smartLightOn ? 'checked' : ''}>
                <span class="slider"></span>
              </label>
            </div>
          `;
        }).join('');

        roomLightsHtml = `
          <div class="premium-switch-group" style="padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,0.08); margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
            <div style="display: flex; flex-direction: column;">
              <span style="font-size: 11.5px; font-weight: 700; color: var(--accent-purple); text-transform: uppercase;">Master Light Switch</span>
              <span style="font-size: 9.5px; color: var(--text-muted);">Toggle all lamps/lights in this room</span>
            </div>
            <label class="premium-switch">
              <input type="checkbox" id="room-master-light-toggle" ${allOn ? 'checked' : ''}>
              <span class="slider"></span>
            </label>
          </div>
          <div class="lights-list-container" style="max-height: 160px; overflow-y: auto; padding-right: 4px;">
            ${lightsListHtml}
          </div>
        `;
      }

      const lightsCardHtml = `
        <div class="paintbrush-card" style="margin-top: 12px; background: rgba(139, 92, 246, 0.04); border-color: rgba(139, 92, 246, 0.15);">
          <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 8px;">
            <span style="font-size: 14px;">💡</span>
            <span style="font-size: 12px; font-weight: 700; color: var(--text-primary); text-transform: uppercase; letter-spacing: 0.5px;">Room Lighting Devices</span>
          </div>
          ${roomLightsHtml}
        </div>
      `;

      container.innerHTML = `
        <div style="font-size:13.5px; font-weight:600; color:var(--text-primary); margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
          <span>🏠 Room Finishes: ${activeRoom.name}</span>
          <span style="font-size:10px; font-weight:600; color:var(--accent-purple); background:rgba(139,92,246,0.1); padding:2px 6px; border-radius:12px; text-transform:uppercase;">${typeBadge}</span>
        </div>

        ${roomSelectorHtml}
        ${paintbrushCardHtml}
        ${lightsCardHtml}

        <div style="font-size:11.5px; color:var(--text-secondary); margin-bottom:12px;">
          ${paintbrushActive 
            ? 'Paintbrush Mode is ON. Select any curated swatch or custom sidebar paint color to load it, then click on floor/walls to paint.' 
            : 'Select from the curated swatches below to customize this room\'s wall paint accents and floor textures. Real-time surcharge modifications will be added to the project ledger.'}
        </div>

        <div id="room-swatches-wrapper">
          <!-- WALL PAINT ACCENTS -->
          <div class="swatches-container" style="margin-top: 10px;">
            <div class="swatches-label" style="font-weight: 700; color: var(--accent-purple); text-transform: uppercase; font-size: 9.5px; letter-spacing: 0.5px; margin-bottom: 6px;">
              Wall Paint Accents
            </div>
            <div class="swatches-grid">
              ${wallHtml}
            </div>
          </div>

          <!-- FLOORING FINISHES -->
          <div class="swatches-container" style="margin-top: 16px;">
            <div class="swatches-label" style="font-weight: 700; color: var(--accent-purple); text-transform: uppercase; font-size: 9.5px; letter-spacing: 0.5px; margin-bottom: 6px;">
              Flooring Finishes
            </div>
            <div class="swatches-grid">
              ${floorHtml}
            </div>
          </div>
        </div>

        <div style="font-size:11px; color:var(--text-muted); line-height:1.3; margin-top:16px;">
          Dimensions: ${activeRoom.dimensions.width}m (width) x ${activeRoom.dimensions.length}m (length)
        </div>
      `;

      // Bind Focused Room Selector
      const roomSelector = document.getElementById('focused-room-selector');
      if (roomSelector) {
        roomSelector.addEventListener('change', (e) => {
          selectActiveRoom(e.target.value);
        });
      }

      // Bind Room Lights Master Toggle
      const masterToggle = document.getElementById('room-master-light-toggle');
      if (masterToggle) {
        masterToggle.addEventListener('change', (e) => {
          const isOn = e.target.checked;
          roomLights.forEach(light => {
            light.smartLightOn = isOn;
            threeApp.toggleSmartLight(light.id, isOn);
          });
          logConsole('[LIGHTING]', `Master toggled all room light fixtures: ${isOn ? 'ON' : 'OFF'}`, 'scene');
          renderInspector(null);
        });
      }

      // Bind Individual Room Lights Toggles
      const lightToggles = document.querySelectorAll('.room-light-toggle');
      lightToggles.forEach(toggle => {
        toggle.addEventListener('change', (e) => {
          const lightId = e.target.dataset.lightId;
          const isOn = e.target.checked;
          const lightItem = roomLights.find(l => l.id === lightId);
          if (lightItem) {
            lightItem.smartLightOn = isOn;
            threeApp.toggleSmartLight(lightId, isOn);
            logConsole('[LIGHTING]', `Toggled "${lightItem.name}" (${lightId}): ${isOn ? 'ON' : 'OFF'}`, 'scene');
            renderInspector(null);
          }
        });
      });

      // Bind Paintbrush Mode Toggle
      const pbToggle = document.getElementById('paintbrush-mode-toggle');
      if (pbToggle) {
        pbToggle.addEventListener('click', () => {
          paintbrushActive = !paintbrushActive;
          threeApp.setPaintbrushActive(paintbrushActive);
          
          if (paintbrushActive) {
            if (selectedItemId) {
              threeApp.unselectItem();
              selectedItemId = null;
            }
          }
          renderInspector(null);
        });
      }

      // Bind Swatch Swapping clicks with event delegation
      document.getElementById('room-swatches-wrapper').addEventListener('click', (e) => {
        const button = e.target.closest('.swatch-chip');
        if (!button) return;

        const key = button.dataset.roomSwatchKey;
        const category = button.dataset.category;

        if (paintbrushActive) {
          const swList = category === 'wall' ? roomSwatches.wall : roomSwatches.flooring;
          const sw = swList.find(s => s.key === key);
          if (sw) {
            loadedPaintbrushSwatch = {
              category: category === 'wall' ? 'wall' : 'floor',
              key: sw.key,
              color: sw.color,
              name: sw.name,
              extraCost: sw.extraCost
            };
            logConsole('[SYSTEM]', `Loaded Paintbrush with ${loadedPaintbrushSwatch.category} swatch: "${loadedPaintbrushSwatch.name}"`, 'system');
            renderInspector(null);
          }
          return;
        }

        if (category === 'wall') {
          activeRoom.wallColor = key;
          
          // Rebuild room in 3D
          threeApp.buildRoom(activeRoom.dimensions, activeRoom.flooring, activeRoom.wallColor, activeRoom.id, activeRoom.offset);
          threeApp.setFocusedRoom(activeRoom.id);

          // Sync the wall color picker UI and hex string in the left sidebar
          const wallColorPicker = document.getElementById('wall-color-picker');
          const wallColorHex = document.getElementById('wall-color-hex');
          const wallColors = {
            white: '#fafafa',
            grey: '#52525b',
            beige: '#d4d4d8',
            blue: '#1e293b',
            green: '#86efac',
            terracotta: '#c2410c',
            cream: '#fffbeb'
          };
          const hex = wallColors[key] || '#fafafa';
          if (wallColorPicker) wallColorPicker.value = hex;
          if (wallColorHex) wallColorHex.innerText = hex.toUpperCase();

          logConsole('[SCENE]', `Wall Accent updated to "${key}" in real-time.`, 'scene');
        } else if (category === 'flooring') {
          activeRoom.flooring = key;
          
          // Rebuild room in 3D
          threeApp.buildRoom(activeRoom.dimensions, activeRoom.flooring, activeRoom.wallColor, activeRoom.id, activeRoom.offset);
          threeApp.setFocusedRoom(activeRoom.id);

          logConsole('[SCENE]', `Flooring Finish updated to "${key}" in real-time.`, 'scene');
        }

        // Re-render inspector state to reflect active class updates
        renderInspector(null);

        // Refresh quotation estimations ledger in real-time
        renderQuotationLedger();
      });
    } else {
      container.innerHTML = `
        <div class="empty-state">
          <svg class="empty-state-svg" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239l.777 2.897M5.136 7.965l-2.898-.777M13.95 4.05l-2.122 2.122m-5.657 5.656l-2.12 2.122" />
          </svg>
          <span>Select any furniture inside the 3D scene to edit fine transformations.</span>
        </div>
      `;
    }
    return;
  }

  selectedItemId = id;
  const item = placedItems.find(i => i.id === id);
  if (!item) return;

  const room = roomList.find(r => r.id === item.roomId) || getCurrentRoom();
  const offset = room ? (room.offset || { x: 0, z: 0 }) : { x: 0, z: 0 };
  const wLimit = room ? room.dimensions.width / 2 : 5;
  const lLimit = room ? room.dimensions.length / 2 : 5;

  const localX = item.position.x - offset.x;
  const localZ = item.position.z - offset.z;

  const isWallAttached = (name) => {
    if (!name) return false;
    const n = name.toLowerCase();
    return n.includes('window') || n.includes('door') || n.includes('painting') || n.includes('curtains') || n.includes('mirror') || n.includes('shelf') || n.includes('partition');
  };

  const isAttached = isWallAttached(item.name);
  let isLockedX = false;
  let isLockedZ = false;
  let labelXSuffix = '';
  let labelZSuffix = '';
  let labelRotSuffix = '';

  if (isAttached && room) {
    const dNorth = Math.abs(localZ + lLimit);
    const dSouth = Math.abs(localZ - lLimit);
    const dWest = Math.abs(localX + wLimit);
    const dEast = Math.abs(localX - wLimit);
    const minD = Math.min(dNorth, dSouth, dWest, dEast);

    if (minD === dNorth || minD === dSouth) {
      isLockedZ = true;
      labelZSuffix = ' <span style="font-size:10px; font-weight:600; color:var(--accent-amber); background:rgba(245,158,11,0.15); padding:1.5px 5px; border-radius:4px; margin-left:8px; border:1px solid rgba(245,158,11,0.25);">Locked to Wall</span>';
      labelRotSuffix = ' <span style="font-size:10px; font-weight:600; color:var(--accent-amber); background:rgba(245,158,11,0.15); padding:1.5px 5px; border-radius:4px; margin-left:8px; border:1px solid rgba(245,158,11,0.25);">Locked to Wall</span>';
    } else {
      isLockedX = true;
      labelXSuffix = ' <span style="font-size:10px; font-weight:600; color:var(--accent-amber); background:rgba(245,158,11,0.15); padding:1.5px 5px; border-radius:4px; margin-left:8px; border:1px solid rgba(245,158,11,0.25);">Locked to Wall</span>';
      labelRotSuffix = ' <span style="font-size:10px; font-weight:600; color:var(--accent-amber); background:rgba(245,158,11,0.15); padding:1.5px 5px; border-radius:4px; margin-left:8px; border:1px solid rgba(245,158,11,0.25);">Locked to Wall</span>';
    }
  }

  // Map of applicable customizer component categories per asset
  const itemComponents = {
    'Sofa': ['fabric', 'wood'],
    'Bed': ['fabric', 'wood'],
    'Dining Chair': ['fabric', 'metal'],
    'Office Chair': ['fabric', 'metal'],
    'Bar Stool': ['fabric', 'wood', 'metal'],
    'Dining Table': ['wood', 'metal'],
    'Coffee Table': ['wood', 'metal'],
    'Desk': ['wood', 'metal'],
    'Side Table': ['wood', 'metal'],
    'Wardrobe': ['wood', 'metal'],
    'Bookcase': ['wood'],
    'TV Unit': ['wood'],
    'Door': ['wood', 'metal'],
    'Sliding Glass Door': ['metal'],
    'Floor Lamp': ['metal'],
    'Table Lamp': ['metal'],
    'Ceiling Light': ['metal'],
    'Curtains': ['fabric', 'metal'],
    'Mirror': ['metal'],
    'Shelf': ['wood', 'metal'],
    'Appliance': ['metal']
  };

  const components = itemComponents[item.name] || ['wood'];
  let allSwatchesHtml = '';

  components.forEach(cat => {
    const swatchesList = materialSwatches[cat] || [];
    const activeMatKey = item.materialKeys ? item.materialKeys[cat] : item.materialKey;
    const catLabel = cat.charAt(0).toUpperCase() + cat.slice(1);

    const swatchesHtml = swatchesList.map(sw => {
      const isActive = sw.key === activeMatKey;
      const priceText = sw.extraCost > 0 ? `<span class="swatch-price-badge">+$${sw.extraCost}</span>` : '';
      return `
        <button class="swatch-chip ${isActive ? 'active' : ''}" data-material-key="${sw.key}" data-category="${cat}">
          <span class="swatch-color-preview" style="background-color: ${sw.color};"></span>
          <span>${sw.name}</span>
          ${priceText}
        </button>
      `;
    }).join('');

    allSwatchesHtml += `
      <div class="swatches-container" style="margin-top: 10px;">
        <div class="swatches-label" style="font-weight: 700; color: var(--accent-purple); text-transform: uppercase; font-size: 9.5px; letter-spacing: 0.5px; margin-bottom: 6px;">
          ${catLabel} Finish
        </div>
        <div class="swatches-grid">
          ${swatchesHtml}
        </div>
      </div>
    `;
  });

  // HSL Customizer calculations
  let h = 260, s = 80, l = 60; // beautiful default violet
  let selectedCategory = components[0];
  let customTexture = '';

  if (item.hasCustomColor && item.customHSL) {
    h = item.customHSL.h;
    s = item.customHSL.s;
    l = item.customHSL.l;
    selectedCategory = item.customCategory || components[0];
    customTexture = item.customTextureType || '';
  } else {
    // Determine active swatch color to initialize HSL coordinates
    const activeMatKey = item.materialKeys ? item.materialKeys[selectedCategory] : item.materialKey;
    const sw = (materialSwatches[selectedCategory] || []).find(s => s.key === activeMatKey);
    const hexColor = sw ? sw.color : '#7c2d12';
    const activeHsl = hexToHsl(hexColor);
    h = activeHsl.h;
    s = activeHsl.s;
    l = activeHsl.l;
  }
  const activeHex = hslToHex(h, s, l);

  let smartFeaturesHtml = '';
  const isLightItem = ['Floor Lamp', 'Table Lamp', 'Ceiling Light'].includes(item.name);
  const isCabinetItem = ['Wardrobe', 'Modular Kitchen Counter'].includes(item.name);
  const isTVItem = item.name === 'TV Unit';
  const isDrawerItem = ['Desk', 'Side Table'].includes(item.name);

  if (isLightItem) {
    if (item.smartLightOn === undefined) item.smartLightOn = true;
    smartFeaturesHtml = `
      <div class="premium-switch-group animate-slide-up-delay-2">
        <div class="premium-switch-label">
          <span class="premium-switch-title">💡 Smart Light Switch</span>
          <span class="premium-switch-desc">Control lamp illumination and bulb glowing level</span>
        </div>
        <label class="premium-switch">
          <input type="checkbox" id="smart-toggle-light" ${item.smartLightOn !== false ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>
    `;
  } else if (isCabinetItem) {
    if (item.cabinetOpen === undefined) item.cabinetOpen = false;
    smartFeaturesHtml = `
      <div class="premium-switch-group animate-slide-up-delay-2">
        <div class="premium-switch-label">
          <span class="premium-switch-title">🚪 Cabinet Doors Switch</span>
          <span class="premium-switch-desc">Open or close cabinet hinge doors</span>
        </div>
        <label class="premium-switch">
          <input type="checkbox" id="smart-toggle-cabinet" ${item.cabinetOpen ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>
    `;
  } else if (isTVItem) {
    if (item.tvScreenOn === undefined) item.tvScreenOn = true;
    smartFeaturesHtml = `
      <div class="premium-switch-group animate-slide-up-delay-2">
        <div class="premium-switch-label">
          <span class="premium-switch-title">📺 Screen Power Switch</span>
          <span class="premium-switch-desc">Toggle the animated retro synthwave visualizer</span>
        </div>
        <label class="premium-switch">
          <input type="checkbox" id="smart-toggle-tv" ${item.tvScreenOn !== false ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>
    `;
  } else if (isDrawerItem) {
    if (item.drawerOpen === undefined) item.drawerOpen = false;
    smartFeaturesHtml = `
      <div class="premium-switch-group animate-slide-up-delay-2">
        <div class="premium-switch-label">
          <span class="premium-switch-title">📥 Sliding Drawers Switch</span>
          <span class="premium-switch-desc">Slide drawers outward or inward</span>
        </div>
        <label class="premium-switch">
          <input type="checkbox" id="smart-toggle-drawer" ${item.drawerOpen ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>
    `;
  }

  const hslCustomizerHtml = `
    <div class="premium-hsl-customizer animate-slide-up-delay-2">
      <div style="font-weight: 700; color: var(--accent-purple); text-transform: uppercase; font-size: 9.5px; letter-spacing: 0.5px; display: flex; justify-content: space-between; align-items: center;">
        <span>🎨 Bespoke Paint Customizer</span>
        <span class="paint-surcharge-badge">+$15 Fee</span>
      </div>
      <div style="font-size: 11px; color: var(--text-secondary); margin-bottom: 4px; line-height: 1.35;">
        Mix a unique color directly on this element. Procedural texturing can be layered over the paint.
      </div>
      
      <div class="premium-select-wrapper" style="margin-bottom: 6px;">
        <label class="slider-labels" style="font-size: 10px; color: var(--text-muted);">Procedural Texture Overlay</label>
        <select id="hsl-texture-type" class="premium-select">
          <option value="" ${customTexture === '' ? 'selected' : ''}>None (Smooth Finish)</option>
          <option value="wood" ${customTexture === 'wood' ? 'selected' : ''}>Concentric Wood Grain</option>
          <option value="tile" ${customTexture === 'tile' ? 'selected' : ''}>Checkered Tiles Grid</option>
          <option value="marble" ${customTexture === 'marble' ? 'selected' : ''}>Bespoke Carrera Marble</option>
          <option value="terrazzo" ${customTexture === 'terrazzo' ? 'selected' : ''}>Organic Terrazzo Chips</option>
          <option value="velvet" ${customTexture === 'velvet' ? 'selected' : ''}>Plush Royal Velvet</option>
        </select>
      </div>
      
      <div class="premium-select-wrapper" style="margin-bottom: 8px;">
        <label class="slider-labels" style="font-size: 10px; color: var(--text-muted);">Component Category</label>
        <select id="hsl-component-category" class="premium-select">
          ${components.map(c => `<option value="${c}" ${selectedCategory === c ? 'selected' : ''}>${c.charAt(0).toUpperCase() + c.slice(1)} Part</option>`).join('')}
        </select>
      </div>

      <div class="slider-row" style="margin-bottom: 6px;">
        <div class="slider-labels">
          <span>Hue Angle</span>
          <span id="label-hsl-h">${h}&deg;</span>
        </div>
        <input type="range" class="premium-range-hue" id="slider-hsl-h" min="0" max="360" step="1" value="${h}">
      </div>

      <div class="slider-row" style="margin-bottom: 6px;">
        <div class="slider-labels">
          <span>Saturation</span>
          <span id="label-hsl-s">${s}%</span>
        </div>
        <input type="range" class="premium-range" id="slider-hsl-s" min="0" max="100" step="1" value="${s}">
      </div>

      <div class="slider-row" style="margin-bottom: 8px;">
        <div class="slider-labels">
          <span>Lightness</span>
          <span id="label-hsl-l">${l}%</span>
        </div>
        <input type="range" class="premium-range" id="slider-hsl-l" min="0" max="100" step="1" value="${l}">
      </div>

      <div class="hsl-color-preview-container">
        <div id="hsl-preview-box" class="hsl-color-preview-box" style="background-color: ${activeHex};"></div>
        <div class="hsl-color-preview-text">
          <span id="hsl-preview-hex" class="hsl-color-preview-hex">${activeHex.toUpperCase()}</span>
          <span id="hsl-preview-details" class="hsl-color-preview-details">HSL(${h}, ${s}%, ${l}%)</span>
        </div>
      </div>
      
      <button id="btn-reset-hsl" class="btn-delete-item" style="margin-top: 6px; padding: 6px 8px; font-size: 11px; background: rgba(244, 63, 94, 0.08); border-color: rgba(244, 63, 94, 0.25); color: #fda4af; width: 100%;">
        Reset to Curated Swatches
      </button>
    </div>
  `;

  // Render range sliders + Swatches customizer
  container.innerHTML = `
    <div class="animate-slide-up" style="font-size:13.5px; font-weight:600; color:var(--text-primary); margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
      <span>${item.name} (${room ? room.name : 'Active Room'})</span>
      <span style="font-size:11px; font-weight:500; color:var(--accent-emerald); background:rgba(16,185,129,0.1); padding:1px 5px; border-radius:3px;">ACTIVE</span>
    </div>

    <div class="transform-slider-group animate-slide-up-delay-1">
      <div class="slider-row" style="${isLockedX ? 'opacity: 0.55; cursor: not-allowed;' : ''}">
        <div class="slider-labels">
          <span>Position X (Lateral)${labelXSuffix}</span>
          <span id="label-val-x">${localX.toFixed(2)}m</span>
        </div>
        <input 
          type="range" 
          class="premium-range" 
          id="slider-pos-x" 
          min="-${wLimit.toFixed(2)}" 
          max="${wLimit.toFixed(2)}" 
          step="0.05" 
          value="${localX}"
          ${isLockedX ? 'disabled' : ''}
        >
      </div>

      <div class="slider-row" style="${isLockedZ ? 'opacity: 0.55; cursor: not-allowed;' : ''}">
        <div class="slider-labels">
          <span>Position Z (Depth)${labelZSuffix}</span>
          <span id="label-val-z">${localZ.toFixed(2)}m</span>
        </div>
        <input 
          type="range" 
          class="premium-range" 
          id="slider-pos-z" 
          min="-${lLimit.toFixed(2)}" 
          max="${lLimit.toFixed(2)}" 
          step="0.05" 
          value="${localZ}"
          ${isLockedZ ? 'disabled' : ''}
        >
      </div>

      <div class="slider-row" style="${isAttached ? 'opacity: 0.55; cursor: not-allowed;' : ''}">
        <div class="slider-labels">
          <span>Rotation (Angle Y)${labelRotSuffix}</span>
          <span id="label-val-rot">${Math.round(item.rotation * (180 / Math.PI))}&deg;</span>
        </div>
        <input 
          type="range" 
          class="premium-range" 
          id="slider-rot-y" 
          min="-3.1415" 
          max="3.1415" 
          step="0.05" 
          value="${item.rotation}"
          ${isAttached ? 'disabled' : ''}
        >
      </div>
    </div>

    <!-- SMART FEATURES CARD -->
    ${smartFeaturesHtml}

    <!-- BESPOKE HSL COLOR CUSTOMIZER -->
    ${hslCustomizerHtml}

    <!-- MULTI-COMPONENT MATERIAL UPGRADES -->
    <div id="swatches-wrapper" class="animate-slide-up-delay-2">
      ${allSwatchesHtml}
    </div>

    <div class="animate-slide-up-delay-2" style="font-size:11px; color:var(--text-muted); line-height:1.3; margin-top:10px;">
      Bound volume: ${item.size.w}m (width) x ${item.size.l}m (length)
    </div>

    <!-- Premium Delete Selected Item button inside active inspector -->
    <div class="animate-slide-up-delay-2" style="width: 100%;">
      <button class="btn-delete-item" id="btn-delete-selected-item">
        <span>🗑️ Delete Selected Element</span>
      </button>
    </div>
  `;

  // Bind sliders events
  const sX = document.getElementById('slider-pos-x');
  const sZ = document.getElementById('slider-pos-z');
  const sRot = document.getElementById('slider-rot-y');

  const onSliderChange = () => {
    const currLocalX = item.position.x - offset.x;
    const currLocalZ = item.position.z - offset.z;
    const newLocalX = (sX && sX.disabled) ? currLocalX : parseFloat(sX.value);
    const newLocalZ = (sZ && sZ.disabled) ? currLocalZ : parseFloat(sZ.value);
    const newRot = (sRot && sRot.disabled) ? item.rotation : parseFloat(sRot.value);

    item.position.x = offset.x + newLocalX;
    item.position.z = offset.z + newLocalZ;
    item.rotation = newRot;

    document.getElementById('label-val-x').innerText = `${newLocalX.toFixed(2)}m`;
    document.getElementById('label-val-z').innerText = `${newLocalZ.toFixed(2)}m`;
    document.getElementById('label-val-rot').innerText = `${Math.round(newRot * (180 / Math.PI))}°`;

    threeApp.updateItemTransform(id, item.position.x, item.position.z, newRot);
  };

  sX.addEventListener('input', onSliderChange);
  sZ.addEventListener('input', onSliderChange);
  sRot.addEventListener('input', onSliderChange);

  // Bind smart power / action toggles
  const toggleLight = document.getElementById('smart-toggle-light');
  if (toggleLight) {
    toggleLight.addEventListener('change', (e) => {
      item.smartLightOn = e.target.checked;
      threeApp.toggleSmartLight(item.id, item.smartLightOn);
      logConsole('[SMART FEATURES]', `Smart Light on "${item.name}" toggled: ${item.smartLightOn ? 'ON' : 'OFF'}`, 'scene');
    });
  }

  const toggleCabinet = document.getElementById('smart-toggle-cabinet');
  if (toggleCabinet) {
    toggleCabinet.addEventListener('change', (e) => {
      item.cabinetOpen = e.target.checked;
      threeApp.toggleCabinet(item.id, item.cabinetOpen);
      logConsole('[SMART FEATURES]', `Cabinet doors on "${item.name}" toggled: ${item.cabinetOpen ? 'OPEN' : 'CLOSED'}`, 'scene');
    });
  }

  const toggleTV = document.getElementById('smart-toggle-tv');
  if (toggleTV) {
    toggleTV.addEventListener('change', (e) => {
      item.tvScreenOn = e.target.checked;
      threeApp.toggleTVScreen(item.id, item.tvScreenOn);
      logConsole('[SMART FEATURES]', `TV Screen visualizer on "${item.name}" toggled: ${item.tvScreenOn ? 'ON' : 'OFF'}`, 'scene');
    });
  }

  const toggleDrawer = document.getElementById('smart-toggle-drawer');
  if (toggleDrawer) {
    toggleDrawer.addEventListener('change', (e) => {
      item.drawerOpen = e.target.checked;
      threeApp.toggleCabinet(item.id, item.drawerOpen);
      logConsole('[SMART FEATURES]', `Drawers on "${item.name}" toggled: ${item.drawerOpen ? 'OPEN' : 'CLOSED'}`, 'scene');
    });
  }

  // Bind HSL sliders & texture overlay selectors
  const hSlider = document.getElementById('slider-hsl-h');
  const sSlider = document.getElementById('slider-hsl-s');
  const lSlider = document.getElementById('slider-hsl-l');
  const texSelect = document.getElementById('hsl-texture-type');
  const catSelect = document.getElementById('hsl-component-category');
  const btnResetHsl = document.getElementById('btn-reset-hsl');

  const onHslChange = () => {
    const hh = parseInt(hSlider.value);
    const ss = parseInt(sSlider.value);
    const ll = parseInt(lSlider.value);
    const category = catSelect.value;
    const textureType = texSelect.value;

    const hexColor = hslToHex(hh, ss, ll);
    
    // Update active state in database
    item.hasCustomColor = true;
    item.customHSL = { h: hh, s: ss, l: ll };
    item.customCategory = category;
    item.customTextureType = textureType || null;

    // Apply color in ThreeEngine
    threeApp.updateItemCustomColor(item.id, category, hexColor, textureType || null);

    // Live update color preview nodes instantly for optimal drag frame rate performance!
    const pBox = document.getElementById('hsl-preview-box');
    const pHex = document.getElementById('hsl-preview-hex');
    const pDetails = document.getElementById('hsl-preview-details');
    const lblH = document.getElementById('label-hsl-h');
    const lblS = document.getElementById('label-hsl-s');
    const lblL = document.getElementById('label-hsl-l');

    if (pBox) pBox.style.backgroundColor = hexColor;
    if (pHex) pHex.innerText = hexColor.toUpperCase();
    if (pDetails) pDetails.innerText = `HSL(${hh}, ${ss}%, ${ll}%)`;
    if (lblH) lblH.innerHTML = `${hh}&deg;`;
    if (lblS) lblS.innerText = `${ss}%`;
    if (lblL) lblL.innerText = `${ll}%`;
  };

  if (hSlider && sSlider && lSlider) {
    hSlider.addEventListener('input', onHslChange);
    sSlider.addEventListener('input', onHslChange);
    lSlider.addEventListener('input', onHslChange);

    // After mixing is finished, update cost ledger to add surcharge
    hSlider.addEventListener('change', () => renderQuotationLedger());
    sSlider.addEventListener('change', () => renderQuotationLedger());
    lSlider.addEventListener('change', () => renderQuotationLedger());
  }

  if (texSelect) {
    texSelect.addEventListener('change', () => {
      onHslChange();
      renderQuotationLedger();
    });
  }

  if (catSelect) {
    catSelect.addEventListener('change', () => {
      // Re-initialize slider values based on current category color
      const currentCategory = catSelect.value;
      const activeMatKey = item.materialKeys ? item.materialKeys[currentCategory] : item.materialKey;
      const sw = (materialSwatches[currentCategory] || []).find(s => s.key === activeMatKey);
      const hexColor = sw ? sw.color : '#7c2d12';
      const activeHsl = hexToHsl(hexColor);

      hSlider.value = activeHsl.h;
      sSlider.value = activeHsl.s;
      lSlider.value = activeHsl.l;
      
      onHslChange();
      renderQuotationLedger();
    });
  }

  if (btnResetHsl) {
    btnResetHsl.addEventListener('click', () => {
      const category = catSelect ? catSelect.value : components[0];
      item.hasCustomColor = false;
      delete item.customHSL;
      delete item.customTextureType;
      delete item.customCategory;

      const activeMatKey = item.materialKeys ? item.materialKeys[category] : item.materialKey;
      threeApp.updateItemMaterial(item.id, activeMatKey);

      logConsole('[ASSETS]', `Reset "${item.name}" bespoke customizer back to curated swatch "${activeMatKey}"`, 'asset');
      
      // Re-draw full inspector Card
      renderInspector(item.id);
      renderQuotationLedger();
    });
  }

  // Bind Delete button event
  const btnDelete = document.getElementById('btn-delete-selected-item');
  if (btnDelete) {
    btnDelete.addEventListener('click', () => {
      // 1. Delete from placedItems
      placedItems = placedItems.filter(i => i.id !== id);
      // 2. Call threeApp.removeItem
      threeApp.removeItem(id);
      // 3. Clear inspector
      renderInspector(null);
      // 4. Update ledger and collisions
      updateCollisions();
      renderQuotationLedger();
      logConsole('[ASSETS]', `Removed element "${item.name}" from room.`, 'warn');
    });
  }

  // Bind Swatch Swapping clicks with event delegation
  document.getElementById('swatches-wrapper').addEventListener('click', (e) => {
    const button = e.target.closest('.swatch-chip');
    if (!button) return;

    const newMatKey = button.dataset.materialKey;
    const cat = button.dataset.category;
    
    const swatch = materialSwatches[cat].find(s => s.key === newMatKey);
    if (!swatch) return;

    // Apply material swap inside ThreeEngine
    threeApp.updateItemMaterial(id, newMatKey);
    
    // Save state
    if (!item.materialKeys) {
      item.materialKeys = getMaterialKeysForItem(item.name, item.materialKey);
    }
    item.materialKeys[cat] = newMatKey;
    item.materialKey = newMatKey; // backup flat compatibility

    // Clear HSL bespoke state if they clicked a swatch (curated swatches override custom mixed paint)
    item.hasCustomColor = false;
    delete item.customHSL;
    delete item.customTextureType;
    delete item.customCategory;

    // Redraw inspector active classes
    renderInspector(id);

    // Refresh quotation estimations ledger in real-time
    renderQuotationLedger();

    logConsole('[ASSETS]', `Dynamic Upgrade applied: "${item.name}" [${cat}] finish updated to "${swatch.name}" ${swatch.extraCost > 0 ? '(+$' + swatch.extraCost + ')' : '(Standard)'}.`, 'asset');
  });
}

function renderQuotationLedger() {
  const container = document.getElementById('quotation-container');
  if (!container) return;

  if (placedItems.length === 0 && roomList.length === 0) {
    container.innerHTML = `<div class="empty-state" style="padding:15px 0;">No active elements list.</div>`;
    return;
  }

  let subtotal = 0;

  // 1. Room Finishes Upgrades Surcharges
  const roomRowsHtml = roomList.map(room => {
    const isBespokeWall = room.wallColor && room.wallColor.startsWith('#');
    const wallSwatch = roomSwatches.wall.find(s => s.key === room.wallColor || s.color.toLowerCase() === room.wallColor.toLowerCase());
    const wallCost = isBespokeWall ? 15 : (wallSwatch ? wallSwatch.extraCost : 0);
    const wallName = isBespokeWall ? 'Bespoke HSL Paint Surcharge' : (wallSwatch ? wallSwatch.name : 'Custom Wall Paint');

    const floorSwatch = roomSwatches.flooring.find(s => s.key === room.flooring || s.color.toLowerCase() === room.flooring.toLowerCase());
    const floorCost = floorSwatch ? floorSwatch.extraCost : 0;
    const floorName = floorSwatch ? floorSwatch.name : 'Custom Flooring';

    const finishesCost = wallCost + floorCost;
    subtotal += finishesCost;

    return `
      <tr>
        <td style="font-weight: 500; color: var(--text-primary); padding: 8px 10px;">
          🏠 Room Finishes: ${room.name}
          <br/>
          <span style="font-size:10px; color:var(--text-muted); font-style:italic;">
            ${floorName}, ${wallName}
          </span>
        </td>
        <td style="padding: 8px 10px;">${room.dimensions.width}x${room.dimensions.length}m</td>
        <td style="font-family: 'JetBrains Mono', monospace; font-weight:500; text-align:right; padding: 8px 10px;">$${finishesCost}</td>
      </tr>
    `;
  }).join('');

  // 2. Placed Furniture Items
  const itemsRowsHtml = placedItems.map(item => {
    const baseCost = priceSheet[item.name] || 100;
    
    // Locate material extraCost for all components
    let extraCost = 0;
    let swatchNames = [];
    const keys = item.materialKeys || getMaterialKeysForItem(item.name, item.materialKey);
    for (const cat in keys) {
      const keyVal = keys[cat];
      if (materialSwatches[cat]) {
        const sw = materialSwatches[cat].find(s => s.key === keyVal);
        if (sw) {
          extraCost += sw.extraCost;
          swatchNames.push(sw.name);
        }
      }
    }

    if (item.hasCustomColor) {
      extraCost += 15;
      let label = "Bespoke HSL Paint";
      if (item.customTextureType) {
        label += ` (${item.customTextureType})`;
      }
      swatchNames.push(label);
    }

    const itemTotal = baseCost + extraCost;
    subtotal += itemTotal;

    const detailText = swatchNames.length > 0 ? `<br/><span style="font-size:10px; color:var(--text-muted); font-style:italic;">${swatchNames.join(', ')}</span>` : '';
    
    const room = roomList.find(r => r.id === item.roomId);
    const roomPrefix = room ? `[${room.name}] ` : '';
    const isSelected = selectedItemId === item.id;

    return `
      <tr class="quotation-item-row ${isSelected ? 'active' : ''}" data-item-id="${item.id}" style="cursor: pointer;">
        <td style="font-weight: 500; color: var(--text-primary); padding: 8px 10px; ${isSelected ? 'border-left: 3px solid var(--accent-emerald);' : ''}">
          ${roomPrefix}${item.name}${detailText}
        </td>
        <td style="padding: 8px 10px;">${item.size.w}x${item.size.l}m</td>
        <td style="font-family: 'JetBrains Mono', monospace; font-weight:500; text-align:right; padding: 8px 10px;">$${itemTotal}</td>
      </tr>
    `;
  }).join('');

  const rowsHtml = roomRowsHtml + itemsRowsHtml;

  const fee = 1500;
  const grandTotal = subtotal + fee;

  container.innerHTML = `
    <table class="quotation-table">
      <thead>
        <tr>
          <th>Asset</th>
          <th>Size</th>
          <th style="text-align: right;">Cost</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr>
          <td>Architrix Install Fee</td>
          <td>Service</td>
          <td style="font-family: 'JetBrains Mono', monospace; font-weight:500; text-align:right;">$${fee}</td>
        </tr>
        <tr class="quotation-total-row">
          <td>Grand Estimated Total</td>
          <td>Total</td>
          <td style="font-family: 'JetBrains Mono', monospace; font-weight:700; text-align:right; color:var(--text-primary);">$${grandTotal}</td>
        </tr>
      </tbody>
    </table>
  `;
}

// ----------------------------------------------------
// Notification Badges (Semantic Clarifications)
// ----------------------------------------------------
function showWarningBadge(msg, type = 'warning') {
  const box = document.getElementById('validation-warning-box');
  if (!box) return;
  box.className = `status-badge ${type}`;
  box.innerHTML = `
    <span style="font-size:16px; margin-right:4px;">${type === 'warning' ? '⚠️' : '❌'}</span>
    <div>${msg}</div>
  `;
  box.style.display = 'flex';
}

function hideWarningBadge() {
  const box = document.getElementById('validation-warning-box');
  if (box) box.style.display = 'none';
}

// ----------------------------------------------------
// Preset Templates
// ----------------------------------------------------
function applyTemplatePreset(presetKey) {
  const inputEl = document.getElementById('room-input');
  if (!inputEl) return;

  if (presetKey === 'living-room') {
    inputEl.value = "Create a modern 2BHK living room with wooden flooring, white walls, sofa near window, coffee table, TV unit opposite sofa, and a floor lamp next to the sofa.";
  } else if (presetKey === 'bedroom') {
    inputEl.value = "Cozy master bedroom 5x4 meters with carpet flooring, beige walls, warm lighting, king size bed with two side tables, a small lamp, and wardrobe on the left.";
  } else if (presetKey === 'office') {
    inputEl.value = "Minimalist work office 4x4 meters with grey walls, bright cool lighting, wooden flooring, sleek desk facing wall, ergonomic office chair, and bookcase.";
  } else if (presetKey === 'kitchen') {
    inputEl.value = "Industrial loft kitchen 5x5 meters with concrete flooring, charcoal walls, warm hanging ceiling light, large wooden dining table, and three dining chairs spaced around it.";
  } else if (presetKey === 'bohemian') {
    inputEl.value = "Create a bohemian studio flat 6x4 meters with terrazzo flooring, terracotta walls, cozy comfortable sofa, bed in the corner, sliding glass door, custom rug, and plant.";
  } else if (presetKey === 'bathroom') {
    inputEl.value = "Cozy modern bathroom 4x3 meters with terrazzo flooring, beige walls, small window, dark door, and a beautiful premium Mirror above a custom shelf, with washing Appliance in the corner.";
  } else if (presetKey === 'dining-room') {
    inputEl.value = "Stunning luxury dining room 6x5 meters with herringbone wood flooring, blue walls, a large dining table with four dining chairs, lovely Curtains on the window, and a warm ceiling light.";
  } else if (presetKey === 'balcony') {
    inputEl.value = "Scenic modern balcony 4x2 meters with stone flooring, terracota walls, sliding glass door, a cozy side table, two bar stools, a custom shelf, and two plants.";
  }

  logConsole('[INPUT]', `Selected template preset: ${presetKey.toUpperCase()}`, 'system');
}

// ----------------------------------------------------
// Event Listeners & Binding
// ----------------------------------------------------
function setupDashboardBinds() {
  // Mobile sidebar drawer toggling
  const leftToggle = document.getElementById('btn-toggle-left-panel');
  const rightToggle = document.getElementById('btn-toggle-right-panel');
  const leftClose = document.getElementById('btn-close-left-panel');
  const rightClose = document.getElementById('btn-close-right-panel');

  const sidebarLeft = document.querySelector('.sidebar-left');
  const sidebarRight = document.querySelector('.sidebar-right');

  if (leftToggle && sidebarLeft) {
    leftToggle.addEventListener('click', () => {
      sidebarLeft.classList.toggle('open');
      if (sidebarRight) sidebarRight.classList.remove('open');
    });
  }

  if (rightToggle && sidebarRight) {
    rightToggle.addEventListener('click', () => {
      sidebarRight.classList.toggle('open');
      if (sidebarLeft) sidebarLeft.classList.remove('open');
    });
  }

  if (leftClose && sidebarLeft) {
    leftClose.addEventListener('click', () => {
      sidebarLeft.classList.remove('open');
    });
  }

  if (rightClose && sidebarRight) {
    rightClose.addEventListener('click', () => {
      sidebarRight.classList.remove('open');
    });
  }

  document.getElementById('btn-submit-generation').addEventListener('click', () => {
    const text = document.getElementById('room-input').value;
    runGenerationPipeline(text);
  });

  document.getElementById('presets-container').addEventListener('click', (e) => {
    const chip = e.target.closest('.preset-chip');
    if (chip) {
      applyTemplatePreset(chip.dataset.preset);
    }
  });

  // Quick NLP Command Bar Presets Binder
  const quickPillsContainer = document.querySelector('.quick-pills-container');
  if (quickPillsContainer) {
    quickPillsContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.quick-pill-btn');
      if (btn) {
        const cmd = btn.dataset.cmd;
        const inputEl = document.getElementById('room-input');
        if (inputEl) inputEl.value = cmd;
        logConsole('[INPUT]', `Triggered quick command shortcut: "${cmd}"`, 'system');
        runGenerationPipeline(cmd);
      }
    });
  }

  // Presets Save Button Binder
  const presetsSaveBtn = document.getElementById('presets-save-btn');
  if (presetsSaveBtn) {
    presetsSaveBtn.addEventListener('click', () => {
      const nameInput = document.getElementById('presets-name-input');
      const name = nameInput ? nameInput.value.trim() : '';
      if (name) {
        saveCurrentDesign(name);
        if (nameInput) nameInput.value = '';
      } else {
        showWarningBadge("Please enter a design name.", "warning");
        setTimeout(() => hideWarningBadge(), 2000);
      }
    });
  }

  // Presets Saved List Delegation
  const presetsSavedList = document.getElementById('presets-saved-list');
  if (presetsSavedList) {
    presetsSavedList.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-preset-action');
      if (btn) {
        const id = btn.dataset.id;
        if (btn.classList.contains('load-action')) {
          loadSavedDesign(id);
        } else if (btn.classList.contains('delete-action')) {
          deleteSavedDesign(id);
          renderWorkspaceUI();
        }
      }
    });
  }

  // Built-in Templates list click bindings
  const presetsTabContent = document.getElementById('tab-content-presets');
  if (presetsTabContent) {
    presetsTabContent.addEventListener('click', (e) => {
      const card = e.target.closest('.preset-visual-card');
      if (card && card.dataset.preset) {
        const preset = card.dataset.preset;
        applyTemplatePreset(preset);
        // Automatically run generation pipeline
        const text = document.getElementById('room-input').value;
        runGenerationPipeline(text);
      }
    });
  }

  // Walking Mode state helper
  const btnToggleWalk = document.getElementById('btn-toggle-walk');
  const walkingHud = document.getElementById('walking-hud');

  const setWalkModeActive = (active) => {
    const activeRoom = getCurrentRoom();
    if (!activeRoom) return;

    const center = activeRoom.offset || { x: 0, z: 0 };
    const size = activeRoom.dimensions;

    threeApp.setWalkingMode(active, center, size);

    if (active) {
      if (walkingHud) walkingHud.style.display = 'block';
      if (btnToggleWalk) btnToggleWalk.classList.add('active');
      
      const btnOrtho = document.getElementById('btn-view-ortho');
      const btnPersp = document.getElementById('btn-view-persp');
      if (btnOrtho) btnOrtho.classList.remove('active');
      if (btnPersp) btnPersp.classList.remove('active');

      logConsole('[SYSTEM]', 'Switched camera viewport projection to WASD Walking First-Person Mode.', 'system');
    } else {
      if (walkingHud) walkingHud.style.display = 'none';
      if (btnToggleWalk) btnToggleWalk.classList.remove('active');
    }
  };

  document.getElementById('btn-view-ortho').addEventListener('click', (e) => {
    if (threeApp.isWalkingMode) {
      setWalkModeActive(false);
    }
    threeApp.controls.reset();
    threeApp.camera.position.set(0, 8, 0);
    threeApp.controls.update();

    document.getElementById('btn-view-ortho').classList.add('active');
    document.getElementById('btn-view-persp').classList.remove('active');
    logConsole('[SYSTEM]', 'Switched camera viewport projection to Orthographic Top-Down.', 'system');
  });

  document.getElementById('btn-view-persp').addEventListener('click', (e) => {
    if (threeApp.isWalkingMode) {
      setWalkModeActive(false);
    }
    threeApp.camera.position.set(6, 7, 9);
    threeApp.controls.update();

    document.getElementById('btn-view-persp').classList.add('active');
    document.getElementById('btn-view-ortho').classList.remove('active');
    logConsole('[SYSTEM]', 'Switched camera viewport projection to 3D Perspective Orbit.', 'system');
  });

  if (btnToggleWalk) {
    btnToggleWalk.addEventListener('click', () => {
      const active = !threeApp.isWalkingMode;
      setWalkModeActive(active);
    });
  }

  // Tying escape-key exit callback from ThreeEngine
  threeApp.onExitWalkingMode = () => {
    setWalkModeActive(false);
    
    // Default restore active class to orbit view
    const btnPersp = document.getElementById('btn-view-persp');
    if (btnPersp) btnPersp.classList.add('active');
    logConsole('[SYSTEM]', 'Restored camera viewport projection to 3D Perspective Orbit.', 'system');
  };

  document.getElementById('btn-toggle-shadows').addEventListener('click', (e) => {
    shadowEnabled = !shadowEnabled;
    threeApp.sunLight.castShadow = shadowEnabled;
    e.target.classList.toggle('active', shadowEnabled);
    logConsole('[SYSTEM]', `Sunlight shadows toggled ${shadowEnabled ? 'ON' : 'OFF'}.`, 'system');
  });

  document.getElementById('btn-clear-scene').addEventListener('click', () => {
    threeApp.clearScene();
    placedItems = [];
    currentRoomConfig = null;
    selectedItemId = null;
    hideWarningBadge();
    resetPipelineNodes();
    renderExtractionLogs({ roomType: 'None', dimensions: { width: 0, length: 0 }, style: 'None', flooring: 'None', lighting: 'None', constraints: [] });
    renderQuotationLedger();
    renderInspector(null);
    document.getElementById('solver-container').style.display = 'none';
    document.getElementById('collision-toast').classList.remove('visible');
    document.getElementById('engine-status').innerText = "SYSTEM ONLINE: EMPTY SCENE";
    
    const wallGroupEl = document.getElementById('wall-paint-picker-group');
    if (wallGroupEl) wallGroupEl.style.display = 'none';
    
    customBlueprintEdits = { walls: [], portals: [] };
    activePolygonVertices = [];
    
    logConsole('[SYSTEM]', 'Cleared active layout viewport and blueprint edits.', 'warn');
  });

  document.getElementById('btn-solve-layout').addEventListener('click', () => {
    solveActiveLayout();
  });

  document.getElementById('btn-export-gltf').addEventListener('click', () => {
    logConsole('[EXPORT]', 'Packaging active room layout assets... converting to GLTF...', 'system');
    threeApp.exportSceneGLB();
    logConsole('[EXPORT]', 'Scene glTF package compile complete! Initiating browser download.', 'asset');
  });

  document.getElementById('btn-export-receipt').addEventListener('click', () => {
    exportInvoiceReceipt();
  });

  document.getElementById('btn-reset-layout').addEventListener('click', () => {
    if (!currentRoomConfig) return;
    logConsole('[SYSTEM]', 'Resetting layout positions to default procedural anchors...', 'system');
    const text = document.getElementById('room-input').value;
    runGenerationPipeline(text);
  });

  // Solar & Sky custom controller bindings
  const toggleSolarBtn = document.getElementById('btn-toggle-solar-tray');
  const sunControlsCard = document.getElementById('sun-controls-card');
  const timeSlider = document.getElementById('solar-time-slider');
  const elevationSlider = document.getElementById('solar-elevation-slider');
  const azimuthSlider = document.getElementById('solar-azimuth-slider');

  function formatTime12H(val) {
    const hours = Math.floor(val);
    const minutes = Math.round((val - hours) * 60);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    let displayHours = hours % 12;
    displayHours = displayHours ? displayHours : 12;
    const displayMinutes = minutes.toString().padStart(2, '0');
    return `${displayHours}:${displayMinutes} ${ampm}`;
  }

  function updateSolarControls() {
    if (!timeSlider || !elevationSlider || !azimuthSlider) return;
    const time = parseFloat(timeSlider.value);
    const elevation = parseInt(elevationSlider.value);
    const azimuth = parseInt(azimuthSlider.value);

    // Update displays
    const timeDisplay = document.getElementById('sun-time-display');
    const labelTime = document.getElementById('label-sun-time');
    const labelElevation = document.getElementById('label-sun-elevation');
    const labelAzimuth = document.getElementById('label-sun-azimuth');

    const formatted = formatTime12H(time);
    if (timeDisplay) timeDisplay.innerText = formatted;
    if (labelTime) labelTime.innerText = formatted;
    if (labelElevation) labelElevation.innerText = `${elevation}°`;
    if (labelAzimuth) labelAzimuth.innerText = `${azimuth}°`;

    // Trigger ThreeEngine solar simulation update
    threeApp.updateSunAndSky(time, azimuth, elevation);
  }

  if (toggleSolarBtn && sunControlsCard) {
    toggleSolarBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isVisible = sunControlsCard.style.display === 'flex';
      sunControlsCard.style.display = isVisible ? 'none' : 'flex';
      toggleSolarBtn.classList.toggle('active', !isVisible);
      
      if (!isVisible) {
        document.querySelectorAll('.lighting-btn').forEach(b => {
          if (b !== toggleSolarBtn) b.classList.remove('active');
        });
        updateSolarControls();
      }
    });
  }

  if (timeSlider) {
    timeSlider.addEventListener('input', () => {
      // Intelligently calculate elevation based on time to look organic if not manually override
      const time = parseFloat(timeSlider.value);
      if (time >= 6 && time <= 18) {
        const t = (time - 6) / 12;
        const autoElevation = Math.round(Math.sin(t * Math.PI) * 75);
        if (elevationSlider) {
          elevationSlider.value = autoElevation;
        }
      } else {
        if (elevationSlider) elevationSlider.value = 0;
      }
      updateSolarControls();
    });
  }

  if (elevationSlider) {
    elevationSlider.addEventListener('input', updateSolarControls);
  }

  if (azimuthSlider) {
    azimuthSlider.addEventListener('input', updateSolarControls);
  }

  // Bind Scenic Lighting Presets click actions
  const lightingContainer = document.getElementById('lighting-presets-container');
  if (lightingContainer) {
    lightingContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.lighting-btn');
      if (!btn || btn === toggleSolarBtn) return;
      
      const preset = btn.dataset.preset;
      
      // Sync sliders to preset locations to maintain seamless state mapping
      if (timeSlider && elevationSlider && azimuthSlider) {
        if (preset === 'daylight') {
          timeSlider.value = 12;
          elevationSlider.value = 75;
          azimuthSlider.value = 120;
        } else if (preset === 'sunset') {
          timeSlider.value = 17.5;
          elevationSlider.value = 15;
          azimuthSlider.value = 195;
        } else if (preset === 'cyberpunk') {
          timeSlider.value = 21;
          elevationSlider.value = 0;
          azimuthSlider.value = 270;
        } else if (preset === 'cozy') {
          timeSlider.value = 22;
          elevationSlider.value = 0;
          azimuthSlider.value = 300;
        }
        updateSolarControls();
      } else {
        threeApp.setLightingPreset(preset);
      }
      
      document.querySelectorAll('.lighting-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (sunControlsCard) sunControlsCard.style.display = 'none';
      
      logConsole('[SYSTEM]', `Scene environment lighting preset changed to: ${preset.toUpperCase()}`, 'system');
    });
  }

  // Bind Wall Paint customizer picker (Option 2)
  const wallColorPicker = document.getElementById('wall-color-picker');
  if (wallColorPicker) {
    wallColorPicker.addEventListener('input', (e) => {
      const hex = e.target.value;
      const hexUpper = hex.toUpperCase();
      
      const hexLabel = document.getElementById('wall-color-hex');
      if (hexLabel) hexLabel.innerText = hexUpper;
      
      if (paintbrushActive) {
        loadedPaintbrushSwatch = {
          category: 'wall',
          key: '', // Bespoke mix
          color: hex,
          name: 'Bespoke HSL Paint',
          extraCost: 15
        };
        if (!selectedItemId) renderInspector(null);
        logConsole('[SYSTEM]', `Loaded Paintbrush with custom Bespoke HSL Paint color: ${hexUpper}`, 'system');
        return;
      }
      
      const activeRoom = getCurrentRoom();
      const roomId = activeRoom ? activeRoom.id : 'default-room';

      // Live paint the walls
      threeApp.updateWallColor(hex, roomId);
      
      // Sync logical config
      if (activeRoom) {
        activeRoom.wallColor = hex;
      }
      if (currentRoomConfig) {
        currentRoomConfig.wallColor = hex;
      }
      
      // Refresh quotation ledger and inspector customizer swatches in real-time
      renderQuotationLedger();
      if (!selectedItemId) {
        renderInspector(null);
      }
      
      logConsole('[SYSTEM]', `Custom Room Wall paint color updated to ${hexUpper} in real-time.`, 'system');
    });
  }

  // Add Room Modal Connection bindings
  const btnAddRoomTrigger = document.getElementById('btn-add-room-trigger');
  const addRoomModal = document.getElementById('add-room-modal');
  const btnModalClose = document.getElementById('btn-modal-close');
  const btnModalCancel = document.getElementById('btn-modal-cancel');
  const btnModalAdd = document.getElementById('btn-modal-add');

  if (btnAddRoomTrigger && addRoomModal) {
    btnAddRoomTrigger.addEventListener('click', () => {
      addRoomModal.style.display = 'flex';
      logConsole('[SYSTEM]', 'Open Add Adjacent Room configuration dialog.', 'system');
    });
  }

  const hideAddRoomModal = () => {
    if (addRoomModal) {
      addRoomModal.style.display = 'none';
    }
  };

  if (btnModalClose) btnModalClose.addEventListener('click', hideAddRoomModal);
  if (btnModalCancel) btnModalCancel.addEventListener('click', hideAddRoomModal);

  // Sync sliders in modal
  const modalWidthSlider = document.getElementById('modal-room-width');
  const modalLengthSlider = document.getElementById('modal-room-length');
  const modalWidthLabel = document.getElementById('modal-val-width');
  const modalLengthLabel = document.getElementById('modal-val-length');

  if (modalWidthSlider && modalWidthLabel) {
    modalWidthSlider.addEventListener('input', (e) => {
      modalWidthLabel.innerText = `${parseFloat(e.target.value).toFixed(2)}m`;
    });
  }
  if (modalLengthSlider && modalLengthLabel) {
    modalLengthSlider.addEventListener('input', (e) => {
      modalLengthLabel.innerText = `${parseFloat(e.target.value).toFixed(2)}m`;
    });
  }

  if (btnModalAdd) {
    btnModalAdd.addEventListener('click', () => {
      const type = document.getElementById('modal-room-type').value;
      const direction = document.getElementById('modal-room-direction').value;
      const w = parseFloat(modalWidthSlider ? modalWidthSlider.value : 5);
      const l = parseFloat(modalLengthSlider ? modalLengthSlider.value : 5);

      addNewAdjacentRoom(type, { width: w, length: l }, direction);
      hideAddRoomModal();
    });
  }

  // Workspace save button click listener
  const btnSave = document.getElementById('btn-workspace-save');
  if (btnSave) {
    btnSave.addEventListener('click', () => {
      const nameInput = document.getElementById('workspace-name-input');
      const customName = nameInput ? nameInput.value : '';
      saveCurrentDesign(customName);
      if (nameInput) nameInput.value = ''; // clear input
    });
  }

  // Workspace load button click listener
  const btnLoad = document.getElementById('btn-workspace-load');
  if (btnLoad) {
    btnLoad.addEventListener('click', () => {
      const selectSlot = document.getElementById('workspace-slot-select');
      if (selectSlot && selectSlot.value) {
        loadSavedDesign(selectSlot.value);
      } else {
        logConsole('[SYSTEM]', 'Cannot load: no layout selected.', 'err');
      }
    });
  }

  // Workspace delete button click listener
  const btnDelete = document.getElementById('btn-workspace-delete');
  if (btnDelete) {
    btnDelete.addEventListener('click', () => {
      const selectSlot = document.getElementById('workspace-slot-select');
      if (selectSlot && selectSlot.value) {
        deleteSavedDesign(selectSlot.value);
      } else {
        logConsole('[SYSTEM]', 'Cannot delete: no layout selected.', 'err');
      }
    });
  }

  // Bind clickable list selection delegation
  const quoteContainer = document.getElementById('quotation-container');
  if (quoteContainer) {
    quoteContainer.addEventListener('click', (e) => {
      const row = e.target.closest('.quotation-item-row');
      if (row) {
        const itemId = row.dataset.itemId;
        const itemObj = placedItems.find(i => i.id === itemId);
        if (itemObj) {
          if (itemObj.roomId !== activeRoomId) {
            selectActiveRoom(itemObj.roomId);
          }
          threeApp.selectItem(itemId);
          renderQuotationLedger(); // Refresh table selections
          logConsole('[SYSTEM]', `Selected item "${itemObj.name}" via inspector list.`, 'system');
        }
      }
    });
  }

  // ----------------------------------------------------
  // AI Sidebar Navigation Tab Wiring (Three-Panel)
  // ----------------------------------------------------
  const tabBtnNlp = document.getElementById('tab-btn-nlp');
  const tabBtnBlueprint = document.getElementById('tab-btn-blueprint');
  const tabBtnLibrary = document.getElementById('tab-btn-library');
  const tabBtnPresets = document.getElementById('tab-btn-presets');
  const tabContentNlp = document.getElementById('tab-content-nlp');
  const tabContentBlueprint = document.getElementById('tab-content-blueprint');
  const tabContentLibrary = document.getElementById('tab-content-library');
  const tabContentPresets = document.getElementById('tab-content-presets');

  function selectLeftTab(activeKey) {
    const tabBtns = [
      { key: 'nlp', btn: tabBtnNlp, content: tabContentNlp },
      { key: 'blueprint', btn: tabBtnBlueprint, content: tabContentBlueprint },
      { key: 'library', btn: tabBtnLibrary, content: tabContentLibrary },
      { key: 'presets', btn: tabBtnPresets, content: tabContentPresets }
    ];

    tabBtns.forEach(t => {
      if (!t.btn || !t.content) return;
      const isActive = t.key === activeKey;
      t.btn.classList.toggle('active', isActive);
      t.content.style.display = isActive ? 'block' : 'none';

      if (isActive) {
        t.btn.style.background = 'var(--accent-purple)';
        t.btn.style.color = 'var(--text-primary)';
        t.btn.style.fontWeight = '600';
      } else {
        t.btn.style.background = 'transparent';
        t.btn.style.color = 'var(--text-muted)';
        t.btn.style.fontWeight = '500';
      }
    });
  }

  if (tabBtnNlp) {
    tabBtnNlp.addEventListener('click', () => {
      selectLeftTab('nlp');
      logConsole('[SYSTEM]', 'Switched active workflow to natural language prompt parsing.', 'system');
    });
  }
  if (tabBtnBlueprint) {
    tabBtnBlueprint.addEventListener('click', () => {
      selectLeftTab('blueprint');
      logConsole('[SYSTEM]', 'Switched active workflow to floor plan blueprint scanning.', 'system');
    });
  }
  if (tabBtnLibrary) {
    tabBtnLibrary.addEventListener('click', () => {
      selectLeftTab('library');
      logConsole('[SYSTEM]', 'Switched active workflow to manual component library placement.', 'system');
    });
  }
  if (tabBtnPresets) {
    tabBtnPresets.addEventListener('click', () => {
      selectLeftTab('presets');
      logConsole('[SYSTEM]', 'Switched active workflow to presets & layouts manager.', 'system');
      renderWorkspaceUI(); // Refresh visual preset cards list
    });
  }

  // Component library manual item placement click listener
  const libraryWrapper = document.getElementById('tab-content-library');
  if (libraryWrapper) {
    libraryWrapper.addEventListener('click', (e) => {
      const btn = e.target.closest('.library-item-btn');
      if (btn) {
        const itemName = btn.dataset.itemName;
        spawnComponent(itemName);
      }
    });
  }

  // Component library live search bar input filter
  const librarySearchInput = document.getElementById('library-search-input');
  if (librarySearchInput) {
    librarySearchInput.addEventListener('input', (e) => {
      const query = e.target.value.toLowerCase().trim();
      const items = document.querySelectorAll('.library-item-btn');
      const categories = document.querySelectorAll('.library-category');

      items.forEach(btn => {
        const name = btn.dataset.itemName.toLowerCase();
        const text = btn.innerText.toLowerCase();
        const matches = name.includes(query) || text.includes(query);
        btn.style.display = matches ? 'flex' : 'none';
      });

      // Hide category headings if all their items are filtered out
      categories.forEach(cat => {
        const catBtns = cat.querySelectorAll('.library-item-btn');
        const hasVisible = Array.from(catBtns).some(b => b.style.display !== 'none');
        cat.style.display = hasVisible ? 'block' : 'none';
      });
    });
  }

  const dropzone = document.getElementById('blueprint-dropzone');
  const fileInput = document.getElementById('blueprint-file-input');
  const browseBtn = document.getElementById('btn-blueprint-browse');

  if (browseBtn && fileInput) {
    browseBtn.addEventListener('click', () => {
      fileInput.click();
    });
  }

  if (fileInput) {
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        processUploadedBlueprint(e.target.files[0]);
      }
    });
  }

  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
      dropzone.style.borderColor = 'var(--accent-purple)';
      dropzone.style.background = 'rgba(139, 92, 246, 0.05)';
      dropzone.style.boxShadow = '0 0 15px rgba(139, 92, 246, 0.2)';
    });

    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('dragover');
      dropzone.style.borderColor = 'var(--border-glass)';
      dropzone.style.background = 'transparent';
      dropzone.style.boxShadow = 'none';
    });

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      dropzone.style.borderColor = 'var(--border-glass)';
      dropzone.style.background = 'transparent';
      dropzone.style.boxShadow = 'none';
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        processUploadedBlueprint(e.dataTransfer.files[0]);
      }
    });
  }

  const blueprintPresetsGrid = document.getElementById('blueprint-presets-container');
  if (blueprintPresetsGrid) {
    blueprintPresetsGrid.addEventListener('click', (e) => {
      const chip = e.target.closest('.blueprint-preset-chip');
      if (chip) {
        const presetKey = chip.dataset.blueprint;
        processPresetBlueprint(presetKey);
      }
    });
  }

  // Premium Floor Plan Vector Drafting Toolbar Bindings
  const toolChips = document.querySelectorAll('.editor-btn-chip');
  toolChips.forEach(chip => {
    chip.addEventListener('click', () => {
      toolChips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      blueprintDrawMode = chip.dataset.mode;
      activePolygonVertices = []; // Reset active polygon vertices on tool switch
      logConsole('[BLUEPRINT EDITOR]', `Active drafting tool changed to: ${blueprintDrawMode.toUpperCase()}`, 'system');
      redrawBlueprint();
    });
  });

  const segmentBtns = document.querySelectorAll('.orientation-control-group .segment-btn');
  segmentBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      segmentBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      blueprintPortalRotation = parseFloat(btn.dataset.angle);
      logConsole('[BLUEPRINT EDITOR]', `Portal stamp orientation updated to: ${blueprintPortalRotation}°`, 'system');
      redrawBlueprint();
    });
  });

  const btnClearDraft = document.getElementById('btn-blueprint-clear-draft');
  if (btnClearDraft) {
    btnClearDraft.addEventListener('click', () => {
      customBlueprintEdits = { walls: [], portals: [] };
      activePolygonVertices = []; // Reset active polygon vertices on clear
      dragStartPoint = null;
      currentMousePos = null;
      logConsole('[BLUEPRINT EDITOR]', 'Cleared all custom vector drafting edits from active canvas floorplan.', 'warn');
      redrawBlueprint();
    });
  }

  const btnScanAndGenerate = document.getElementById('btn-scan-and-generate-scene');
  if (btnScanAndGenerate) {
    btnScanAndGenerate.addEventListener('click', () => {
      const canvas = document.getElementById('blueprint-scanner-canvas');
      if (canvas) {
        runBlueprintCVScanner(canvas, activeBlueprintPreset);
      }
    });
  }

  // Pointer event listeners on blueprint scanner drawing canvas
  const drawingCanvas = document.getElementById('blueprint-scanner-canvas');
  if (drawingCanvas) {
    drawingCanvas.addEventListener('pointerdown', (e) => {
      const rect = drawingCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (blueprintDrawMode === 'wall') {
        dragStartPoint = { x, y };
      } else if (blueprintDrawMode === 'polygon') {
        const threshold = 12; // 12px snapping distance
        if (activePolygonVertices.length > 0) {
          const first = activePolygonVertices[0];
          const distToFirst = Math.hypot(x - first.x, y - first.y);
          if (distToFirst < threshold) {
            // Snap-close: connect the last vertex to the first vertex
            const last = activePolygonVertices[activePolygonVertices.length - 1];
            customBlueprintEdits.walls.push({
              x1: last.x,
              y1: last.y,
              x2: first.x,
              y2: first.y
            });
            logConsole('[BLUEPRINT EDITOR]', 'Completed closed polygon wall outline.', 'scene');
            activePolygonVertices = [];
            redrawBlueprint();
            return;
          }
        }
        
        // Add new vertex
        const newVertex = { x, y };
        activePolygonVertices.push(newVertex);
        
        // If we have at least 2 vertices, draw/commit the segment immediately
        if (activePolygonVertices.length > 1) {
          const prev = activePolygonVertices[activePolygonVertices.length - 2];
          customBlueprintEdits.walls.push({
            x1: prev.x,
            y1: prev.y,
            x2: newVertex.x,
            y2: newVertex.y
          });
        }
        redrawBlueprint();
      } else if (blueprintDrawMode === 'door' || blueprintDrawMode === 'window') {
        customBlueprintEdits.portals.push({
          type: blueprintDrawMode === 'door' ? 'Door' : 'Window',
          x: x,
          y: y,
          rotation: blueprintPortalRotation
        });
        redrawBlueprint();
      } else if (blueprintDrawMode === 'eraser') {
        // Proximity eraser check within 12px
        const threshold = 12;
        const initialWallsCount = customBlueprintEdits.walls.length;
        const initialPortalsCount = customBlueprintEdits.portals.length;

        customBlueprintEdits.walls = customBlueprintEdits.walls.filter(wall => {
          return getDistanceToSegment(x, y, wall.x1, wall.y1, wall.x2, wall.y2) >= threshold;
        });

        customBlueprintEdits.portals = customBlueprintEdits.portals.filter(portal => {
          return Math.hypot(x - portal.x, y - portal.y) >= threshold;
        });

        if (customBlueprintEdits.walls.length < initialWallsCount || customBlueprintEdits.portals.length < initialPortalsCount) {
          logConsole('[BLUEPRINT EDITOR]', 'Erased nearest custom vector draft elements.', 'warn');
        }
        redrawBlueprint();
      }
    });

    drawingCanvas.addEventListener('pointermove', (e) => {
      const rect = drawingCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      currentMousePos = { x, y };

      if (blueprintDrawMode === 'polygon' && activePolygonVertices.length > 0) {
        const first = activePolygonVertices[0];
        if (Math.hypot(x - first.x, y - first.y) < 12) {
          currentMousePos = { x: first.x, y: first.y }; // snap to first vertex
        }
      }

      redrawBlueprint();
    });

    drawingCanvas.addEventListener('pointerup', (e) => {
      const rect = drawingCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (blueprintDrawMode === 'wall' && dragStartPoint) {
        const dist = Math.hypot(x - dragStartPoint.x, y - dragStartPoint.y);
        if (dist >= 5) {
          customBlueprintEdits.walls.push({
            x1: dragStartPoint.x,
            y1: dragStartPoint.y,
            x2: x,
            y2: y
          });
        }
        dragStartPoint = null;
        redrawBlueprint();
      }
    });

    drawingCanvas.addEventListener('pointerleave', () => {
      currentMousePos = null;
      dragStartPoint = null;
      redrawBlueprint();
    });

    drawingCanvas.addEventListener('dblclick', (e) => {
      if (blueprintDrawMode === 'polygon') {
        e.preventDefault();
        if (activePolygonVertices.length >= 3) {
          const last = activePolygonVertices[activePolygonVertices.length - 1];
          const first = activePolygonVertices[0];
          // Connect last to first if not already connected
          customBlueprintEdits.walls.push({
            x1: last.x,
            y1: last.y,
            x2: first.x,
            y2: first.y
          });
          logConsole('[BLUEPRINT EDITOR]', 'Completed closed polygon wall outline via double-click.', 'scene');
        }
        activePolygonVertices = [];
        redrawBlueprint();
      }
    });
  }
}

// ----------------------------------------------------
// AI Floor Plan Blueprint Pipeline Helper Functions
// ----------------------------------------------------
function processUploadedBlueprint(file) {
  if (!file) return;

  activeBlueprintPreset = null;
  customBlueprintEdits = { walls: [], portals: [] };

  const scannerView = document.getElementById('blueprint-scanner-view');
  const terminalView = document.getElementById('blueprint-terminal-view');
  if (scannerView) scannerView.style.display = 'block';
  if (terminalView) terminalView.style.display = 'block';

  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      uploadedImgObject = img;
      logConsole('[BLUEPRINT EDITOR]', 'Successfully loaded custom blueprint layout image.', 'system');
      redrawBlueprint();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function processPresetBlueprint(presetKey) {
  activeBlueprintPreset = presetKey;
  uploadedImgObject = null;
  customBlueprintEdits = { walls: [], portals: [] };

  const scannerView = document.getElementById('blueprint-scanner-view');
  const terminalView = document.getElementById('blueprint-terminal-view');
  if (scannerView) scannerView.style.display = 'block';
  if (terminalView) terminalView.style.display = 'block';

  const canvas = document.getElementById('blueprint-scanner-canvas');
  if (!canvas) return;

  logConsole('[BLUEPRINT EDITOR]', `Loaded standard ${presetKey.toUpperCase()} preset blueprint schema.`, 'system');
  redrawBlueprint();
}

function getDistanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

function drawDimensionLabel(ctx, x1, y1, x2, y2, color = '#06b6d4') {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenPixels = Math.hypot(dx, dy);
  if (lenPixels < 5) return;

  const lenMeters = lenPixels / 25;
  const labelText = `${lenMeters.toFixed(2)}m`;

  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;

  // Compute perpendicular normal vector for 12px offset
  let ox = cx;
  let oy = cy;
  if (lenPixels > 0) {
    const px = -(dy / lenPixels);
    const py = dx / lenPixels;
    ox = cx + px * 12;
    oy = cy + py * 12;
  }

  ctx.save();
  ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
  const textW = ctx.measureText(labelText).width;
  const badgeW = textW + 8;
  const badgeH = 13;

  // Draw background box
  ctx.fillStyle = 'rgba(9, 9, 11, 0.9)';
  ctx.strokeStyle = color === '#06b6d4' ? 'rgba(6, 182, 212, 0.4)' : 'rgba(168, 85, 247, 0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(ox - badgeW / 2, oy - badgeH / 2, badgeW, badgeH, 3);
  ctx.fill();
  ctx.stroke();

  // Draw text
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(labelText, ox, oy);
  ctx.restore();
}

function redrawBlueprint() {
  const canvas = document.getElementById('blueprint-scanner-canvas');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  // 1. Draw base layer
  if (activeBlueprintPreset) {
    blueprintParser.drawPresetBlueprint(canvas, activeBlueprintPreset);
  } else if (uploadedImgObject) {
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min(w / uploadedImgObject.width, h / uploadedImgObject.height);
    const imgW = uploadedImgObject.width * scale;
    const imgH = uploadedImgObject.height * scale;
    const imgX = (w - imgW) / 2;
    const imgY = (h - imgH) / 2;
    ctx.drawImage(uploadedImgObject, imgX, imgY, imgW, imgH);
  } else {
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, w, h);
  }

  // 2. Draw custom wall partition boundaries (thick cyan lines)
  customBlueprintEdits.walls.forEach(wall => {
    ctx.strokeStyle = '#06b6d4'; // Cyan
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.stroke();

    // Draw visual length dimension label directly beside segment
    drawDimensionLabel(ctx, wall.x1, wall.y1, wall.x2, wall.y2, '#06b6d4');
  });

  // 3. Draw custom portal stamps
  customBlueprintEdits.portals.forEach(portal => {
    ctx.save();
    ctx.translate(portal.x, portal.y);
    ctx.rotate((portal.rotation * Math.PI) / 180);

    if (portal.type === 'Door') {
      // Draw blue door stamp with swing arc
      ctx.strokeStyle = '#3b82f6'; // Blue
      ctx.lineWidth = 2.5;

      // Draw Door Frame (opening: width is approx 24px)
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(12, 0);
      ctx.stroke();

      // Swing arc (open towards top/inside)
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.4)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(-12, 0, 24, 0, -Math.PI / 2, true);
      ctx.stroke();

      // Door panel
      ctx.strokeStyle = '#3b82f6';
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(-12, -24);
      ctx.stroke();
    } else if (portal.type === 'Window') {
      // Draw green window stamp (double pane box)
      ctx.fillStyle = 'rgba(16, 185, 129, 0.2)'; // Green tint
      ctx.strokeStyle = '#10b981'; // Green
      ctx.lineWidth = 2;
      
      // Outer rect (width 30px, thickness 6px)
      ctx.beginPath();
      ctx.rect(-15, -3, 30, 6);
      ctx.fill();
      ctx.stroke();

      // Inner double glass lines
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-15, -1);
      ctx.lineTo(15, -1);
      ctx.moveTo(-15, 1);
      ctx.lineTo(15, 1);
      ctx.stroke();
    }
    ctx.restore();
  });

  // 4. Draw real-time drafting pen drag line
  if (blueprintDrawMode === 'wall' && dragStartPoint && currentMousePos) {
    ctx.strokeStyle = 'rgba(6, 182, 212, 0.7)'; // Cyan dotted drag line
    ctx.lineWidth = 4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(dragStartPoint.x, dragStartPoint.y);
    ctx.lineTo(currentMousePos.x, currentMousePos.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Small end points circles
    ctx.fillStyle = '#06b6d4';
    ctx.beginPath();
    ctx.arc(dragStartPoint.x, dragStartPoint.y, 4, 0, Math.PI * 2);
    ctx.arc(currentMousePos.x, currentMousePos.y, 4, 0, Math.PI * 2);
    ctx.fill();

    // Draw visual length dimension label directly beside active segment in real-time
    drawDimensionLabel(ctx, dragStartPoint.x, dragStartPoint.y, currentMousePos.x, currentMousePos.y, '#06b6d4');
  }

  // Draw real-time polygon drafting line & snaps
  if (blueprintDrawMode === 'polygon' && activePolygonVertices.length > 0 && currentMousePos) {
    const last = activePolygonVertices[activePolygonVertices.length - 1];
    ctx.strokeStyle = 'rgba(168, 85, 247, 0.75)'; // Purple dotted drag line for polygon drafting
    ctx.lineWidth = 4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(currentMousePos.x, currentMousePos.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw active polygon vertices as premium green / purple snapped circles
    activePolygonVertices.forEach((v, idx) => {
      ctx.beginPath();
      if (idx === 0) {
        const dist = Math.hypot(currentMousePos.x - v.x, currentMousePos.y - v.y);
        if (dist < 12) {
          ctx.fillStyle = '#a855f7'; // Purple snap closure target
          ctx.arc(v.x, v.y, 7, 0, Math.PI * 2);
        } else {
          ctx.fillStyle = '#22c55e'; // Green starting point
          ctx.arc(v.x, v.y, 5, 0, Math.PI * 2);
        }
      } else {
        ctx.fillStyle = '#cbd5e1'; // Premium light gray vertices
        ctx.arc(v.x, v.y, 4, 0, Math.PI * 2);
      }
      ctx.fill();
    });

    // Draw visual length dimension label directly beside active polygon segment in real-time
    drawDimensionLabel(ctx, last.x, last.y, currentMousePos.x, currentMousePos.y, '#a855f7');
  }


  // 5. Draw ghost stamp previews
  if (currentMousePos && (blueprintDrawMode === 'door' || blueprintDrawMode === 'window')) {
    ctx.save();
    ctx.translate(currentMousePos.x, currentMousePos.y);
    ctx.rotate((blueprintPortalRotation * Math.PI) / 180);

    if (blueprintDrawMode === 'door') {
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.5)';
      ctx.lineWidth = 2.5;
      
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(12, 0);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(59, 130, 246, 0.25)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(-12, 0, 24, 0, -Math.PI / 2, true);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(59, 130, 246, 0.5)';
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(-12, -24);
      ctx.stroke();
    } else if (blueprintDrawMode === 'window') {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.1)';
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
      ctx.lineWidth = 2;
      
      ctx.beginPath();
      ctx.rect(-15, -3, 30, 6);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Draw telemetry coordinate HUD overlay
  if (currentMousePos) {
    const x3d = (currentMousePos.x - 155) / 25;
    const z3d = (currentMousePos.y - 115) / 25;
    const signX = x3d >= 0 ? '+' : '';
    const signZ = z3d >= 0 ? '+' : '';
    const hudText = `[X: ${signX}${x3d.toFixed(2)}m, Z: ${signZ}${z3d.toFixed(2)}m]`;

    ctx.save();
    ctx.font = 'bold 9px monospace';
    const textWidth = ctx.measureText(hudText).width;
    
    ctx.fillStyle = 'rgba(9, 9, 11, 0.85)';
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(6, 6, textWidth + 10, 16, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#a78bfa';
    ctx.fillText(hudText, 11, 17);
    ctx.restore();
  }

  // 7. Draw premium floating room type badges at the center of each room
  if (roomList && roomList.length > 0) {
    roomList.forEach(room => {
      const offset = room.offset || { x: 0, z: 0 };
      const cx = offset.x * 25 + 155;
      const cy = offset.z * 25 + 115;

      ctx.save();
      
      // Determine appropriate emoji based on room type
      let emoji = '🛋️';
      const rType = room.type.toLowerCase();
      if (rType.includes('bedroom')) emoji = '🛏️';
      else if (rType.includes('office') || rType.includes('study')) emoji = '💻';
      else if (rType.includes('kitchen')) emoji = '🍳';
      else if (rType.includes('bathroom') || rType.includes('washroom')) emoji = '🛁';
      else if (rType.includes('dining')) emoji = '🍽️';
      else if (rType.includes('balcony') || rType.includes('terrace')) emoji = '🌿';

      const labelText = `${emoji} ${room.name}`;
      const subText = `${room.dimensions.width}m x ${room.dimensions.length}m`;

      ctx.font = 'bold 10px "Outfit", "Inter", sans-serif';
      const labelW = ctx.measureText(labelText).width;
      ctx.font = '8px "JetBrains Mono", monospace';
      const subW = ctx.measureText(subText).width;
      const badgeW = Math.max(labelW, subW) + 16;
      const badgeH = 28;

      // Draw glassmorphic badge background
      ctx.fillStyle = 'rgba(9, 9, 11, 0.9)';
      ctx.strokeStyle = 'rgba(139, 92, 246, 0.45)'; // purple outline glow
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(cx - badgeW / 2, cy - badgeH / 2, badgeW, badgeH, 6);
      ctx.fill();
      ctx.stroke();

      // Draw text
      ctx.fillStyle = '#fafafa';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 9.5px "Outfit", "Inter", sans-serif';
      ctx.fillText(labelText, cx, cy - 6);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(subText, cx, cy + 6);

      ctx.restore();
    });
  }
}


async function runBlueprintCVScanner(canvas, presetName) {
  document.getElementById('engine-status').innerText = "COMPUTER VISION SCANNING...";
  logConsole('[SYSTEM]', 'User launched AI Floor Plan blueprint scanner pipeline.', 'system');

  // Clear and initialize terminal
  const term = document.getElementById('blueprint-cv-terminal');
  if (term) {
    term.innerHTML = '<div class="cv-log-row system">> Initializing neural network scanner...</div>';
  }

  const laserLine = document.querySelector('.laser-scan-line');
  if (laserLine) {
    laserLine.style.display = 'block';
  }

  // Step 1: Input Validation
  updatePipelineNode('node-input');
  await sleep(400);

  // Step 2: Computer Vision scanning
  updatePipelineNode('node-nlp', ['node-input']);
  const parsedData = await blueprintParser.analyzeCanvas(canvas, presetName);

  if (!parsedData || !parsedData.success) {
    logConsole('[CV SCAN]', 'Scan failed: Invalid or low-contrast blueprint layout image.', 'err');
    document.getElementById('engine-status').innerText = "SYSTEM ERROR";
    if (term) {
      term.innerHTML += '<div class="cv-log-row dim">> CV Segmentation failed. Image contrast too low.</div>';
    }
    return;
  }

  // Staggered typewriter diagnostic log printer loop
  let logDelay = 0;
  parsedData.logs.forEach((log, index) => {
    logDelay += 200 + Math.random() * 200; // staggered delay 200ms - 400ms per row
    setTimeout(() => {
      if (term) {
        const row = document.createElement('div');
        row.className = `cv-log-row ${log.level}`;
        row.innerHTML = `<span class="cv-prompt-symbol">></span> <span>${log.text}</span>`;
        term.appendChild(row);
        term.scrollTop = term.scrollHeight;
      }

      if (log.level === 'contour') {
        updatePipelineNode('node-nlp', ['node-input']);
      } else if (log.level === 'room') {
        updatePipelineNode('node-asset', ['node-input', 'node-nlp']);
      } else if (log.level === 'portal') {
        updatePipelineNode('node-scene', ['node-input', 'node-nlp', 'node-asset']);
      }

      // Scan completes on the last log entry!
      if (index === parsedData.logs.length - 1) {
        if (laserLine) {
          laserLine.style.display = 'none';
        }
        generateBlueprintScene(parsedData);
        document.getElementById('engine-status').innerText = "SYSTEM ONLINE: BLUEPRINT LOADED";
      }
    }, logDelay);
  });
}

function generateBlueprintScene(parsedBlueprint) {
  logConsole('[SCENE]', 'Rebuilding structural layout from parsed coordinate vectors...', 'scene');
  roomList = [];
  placedItems = [];

  // 1. Reconstruct room configurations
  parsedBlueprint.rooms.forEach(room => {
    roomList.push({
      id: room.id,
      name: room.name,
      type: room.type,
      dimensions: room.dimensions,
      flooring: room.flooring || 'wooden',
      wallColor: room.wallColor || 'white',
      offset: room.offset || { x: 0, z: 0 },
      items: room.items || []
    });
  });

  // 2. Generate and place custom furniture (excluding doors and windows since we use exact portals)
  roomList.forEach(room => {
    const itemsWithoutPortals = room.items.filter(item => !['Door', 'Window', 'Sliding Glass Door'].includes(item));
    const tempRoom = { ...room, items: itemsWithoutPortals };
    const roomFurniture = createRoomItems(tempRoom);
    placedItems.push(...roomFurniture);
  });

  // 3. Spawning precise portal openings (Doors, Windows, Sliders)
  parsedBlueprint.portals.forEach(portal => {
    const bSize = threeApp.getItemBoundSize(portal.type);
    let defaultMaterial = 'cherry';
    let materialKeys = { wood: 'cherry', metal: 'chrome' };
    if (portal.type === 'Sliding Glass Door' || portal.type === 'Window') {
      defaultMaterial = 'chrome';
      materialKeys = { metal: 'chrome' };
    }

    placedItems.push({
      id: `${portal.type.toLowerCase().replace(/ /g, '-')}-${Math.floor(Math.random() * 1000)}`,
      name: portal.type,
      position: { x: portal.position.x, z: portal.position.z },
      size: { w: bSize.w, l: bSize.l },
      rotation: portal.rotation,
      materialKey: defaultMaterial,
      materialKeys: materialKeys,
      roomId: portal.roomId
    });
  });

  // 3b. Spawn custom portals drawn by user
  customBlueprintEdits.portals.forEach(portal => {
    const px = portal.x;
    const py = portal.y;
    const x3d = (px - 155) / 25;
    const z3d = (py - 115) / 25;
    const rotationRad = (portal.rotation * Math.PI) / 180;
    
    // Resolve containing room
    let matchingRoomId = parsedBlueprint.rooms[0]?.id || 'default-room';
    for (const room of parsedBlueprint.rooms) {
      const offset = room.offset || { x: 0, z: 0 };
      const w = room.dimensions.width;
      const l = room.dimensions.length;
      const xMin = offset.x - w / 2 - 0.5;
      const xMax = offset.x + w / 2 + 0.5;
      const zMin = offset.z - l / 2 - 0.5;
      const zMax = offset.z + l / 2 + 0.5;
      if (x3d >= xMin && x3d <= xMax && z3d >= zMin && z3d <= zMax) {
        matchingRoomId = room.id;
        break;
      }
    }

    const bSize = threeApp.getItemBoundSize(portal.type);
    let defaultMaterial = 'cherry';
    let materialKeys = { wood: 'cherry', metal: 'chrome' };
    if (portal.type === 'Window') {
      defaultMaterial = 'chrome';
      materialKeys = { metal: 'chrome' };
    }

    placedItems.push({
      id: `${portal.type.toLowerCase().replace(/ /g, '-')}-${Math.floor(Math.random() * 1000)}`,
      name: portal.type,
      position: { x: x3d, z: z3d },
      size: { w: bSize.w, l: bSize.l },
      rotation: rotationRad,
      materialKey: defaultMaterial,
      materialKeys: materialKeys,
      roomId: matchingRoomId
    });
  });

  // 3c. Spawn custom partition walls drawn by user
  customBlueprintEdits.walls.forEach(wall => {
    const x1_3d = (wall.x1 - 155) / 25;
    const z1_3d = (wall.y1 - 115) / 25;
    const x2_3d = (wall.x2 - 155) / 25;
    const z2_3d = (wall.y2 - 115) / 25;

    const x_mid = (x1_3d + x2_3d) / 2;
    const z_mid = (z1_3d + z2_3d) / 2;

    const dx = x2_3d - x1_3d;
    const dz = z2_3d - z1_3d;
    const length = Math.sqrt(dx * dx + dz * dz);
    if (length < 0.1) return; // ignore tiny segments

    // Resolve containing room
    let matchingRoomId = parsedBlueprint.rooms[0]?.id || 'default-room';
    for (const room of parsedBlueprint.rooms) {
      const offset = room.offset || { x: 0, z: 0 };
      const w = room.dimensions.width;
      const l = room.dimensions.length;
      const xMin = offset.x - w / 2 - 0.5;
      const xMax = offset.x + w / 2 + 0.5;
      const zMin = offset.z - l / 2 - 0.5;
      const zMax = offset.z + l / 2 + 0.5;
      if (x_mid >= xMin && x_mid <= xMax && z_mid >= zMin && z_mid <= zMax) {
        matchingRoomId = room.id;
        break;
      }
    }

    placedItems.push({
      id: `partition-${Math.floor(Math.random() * 10000)}`,
      name: 'Wall Partition',
      position: { x: x_mid, z: z_mid },
      size: { w: length, l: 0.2 },
      rotation: -Math.atan2(dz, dx),
      materialKey: 'white-lacquer',
      materialKeys: { wood: 'white-lacquer' },
      roomId: matchingRoomId
    });
  });


  // 4. Rebuild Three.js scene models
  activeRoomId = roomList[0].id;
  rebuildAllRoomsScene();
  selectActiveRoom(activeRoomId);

  // Collision Engine solver pass
  updatePipelineNode('node-edit', ['node-input', 'node-nlp', 'node-asset', 'node-scene']);
  updateCollisions();

  // Complete pipeline
  updatePipelineNode('node-export', ['node-input', 'node-nlp', 'node-asset', 'node-scene', 'node-edit']);
}

// ----------------------------------------------------
// Workspace Local Storage Serializer Engine (Phase 3)
// ----------------------------------------------------
let savedDesigns = [];

function loadWorkspaceList() {
  const stored = localStorage.getItem('architrix_workspace');
  if (stored) {
    try {
      savedDesigns = JSON.parse(stored);
    } catch (e) {
      savedDesigns = [];
    }
  }
  renderWorkspaceUI();
}

function renderWorkspaceUI() {
  const selectEl = document.getElementById('workspace-slot-select');
  if (selectEl) {
    selectEl.innerHTML = '';
    if (savedDesigns.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.innerText = 'No Saved Designs';
      selectEl.appendChild(opt);
    } else {
      savedDesigns.sort((a, b) => b.timestamp - a.timestamp);
      savedDesigns.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.id;
        opt.innerText = `${d.name} (${d.roomType})`;
        selectEl.appendChild(opt);
      });
    }
  }

  // Populate visual presets list inside left panel TAB 4
  const presetsListEl = document.getElementById('presets-saved-list');
  if (!presetsListEl) return;

  presetsListEl.innerHTML = '';
  if (savedDesigns.length === 0) {
    presetsListEl.innerHTML = `
      <div class="empty-state" style="padding: 15px 0; text-align: center; color: var(--text-muted); font-size: 11px;">
        No saved designs found. Enter a name above to save your layout!
      </div>
    `;
    return;
  }

  savedDesigns.forEach(d => {
    const gradients = [
      'linear-gradient(135deg, #3b82f6, #06b6d4)', // Blue-cyan
      'linear-gradient(135deg, #8b5cf6, #ec4899)', // Purple-pink
      'linear-gradient(135deg, #10b981, #14b8a6)', // Emerald-teal
      'linear-gradient(135deg, #f59e0b, #ea580c)', // Amber-orange
      'linear-gradient(135deg, #6366f1, #a855f7)'  // Indigo-purple
    ];
    const gradIndex = Math.abs(d.name.length) % gradients.length;
    const bannerGradient = gradients[gradIndex];
    
    // Choose emoji
    let roomEmoji = '🛋️';
    if (d.roomType.includes('bedroom')) roomEmoji = '🛏️';
    else if (d.roomType.includes('office')) roomEmoji = '💻';
    else if (d.roomType.includes('kitchen')) roomEmoji = '🍳';
    else if (d.roomType.includes('bathroom')) roomEmoji = '🛁';
    else if (d.roomType.includes('dining')) roomEmoji = '🍽️';

    const card = document.createElement('div');
    card.className = 'preset-visual-card';
    card.dataset.id = d.id;
    card.innerHTML = `
      <div class="preset-card-banner" style="background: ${bannerGradient};">${roomEmoji}</div>
      <div class="preset-card-info">
        <div class="preset-card-title">${d.name}</div>
        <div class="preset-card-desc">${d.roomType.toUpperCase().replace('-', ' ')} • ${new Date(d.timestamp).toLocaleDateString()}</div>
      </div>
      <div class="preset-card-actions">
        <button class="btn-preset-action load-action" data-id="${d.id}" title="Load layout">📥</button>
        <button class="btn-preset-action delete-action" data-id="${d.id}" title="Delete layout">🗑️</button>
      </div>
    `;
    presetsListEl.appendChild(card);
  });
}

function saveCurrentDesign(customName) {
  const activeRoom = getCurrentRoom();
  if (!activeRoom) {
    logConsole('[SYSTEM]', 'Cannot save: no active room layout exists.', 'err');
    showWarningBadge("Cannot save: please generate a room layout first.", "error");
    return;
  }
  const name = customName ? customName.trim() : `Layout ${new Date().toLocaleDateString()}`;
  if (name.length === 0) return;

  const serialized = {
    id: `layout-${Date.now()}`,
    name: name,
    timestamp: Date.now(),
    roomType: activeRoom.type,
    roomList: roomList.map(r => ({
      id: r.id,
      name: r.name,
      type: r.type,
      dimensions: r.dimensions,
      offset: r.offset,
      flooring: r.flooring,
      wallColor: r.wallColor,
      lighting: r.lighting,
      style: r.style,
      items: r.items
    })),
    placedItems: placedItems.map(item => ({
      id: item.id,
      name: item.name,
      position: { x: item.position.x, z: item.position.z },
      size: item.size ? { w: item.size.w, l: item.size.l } : null,
      rotation: item.rotation,
      materialKey: item.materialKey,
      materialKeys: item.materialKeys || getMaterialKeysForItem(item.name, item.materialKey),
      roomId: item.roomId,
      hasCustomColor: item.hasCustomColor || false,
      customHSL: item.customHSL || null,
      customCategory: item.customCategory || null,
      customTextureType: item.customTextureType || null,
      smartLightOn: item.smartLightOn !== undefined ? item.smartLightOn : false,
      cabinetOpen: item.cabinetOpen !== undefined ? item.cabinetOpen : false,
      tvScreenOn: item.tvScreenOn !== undefined ? item.tvScreenOn : false,
      drawerOpen: item.drawerOpen !== undefined ? item.drawerOpen : false
    }))
  };

  savedDesigns = savedDesigns.filter(d => d.name !== name);
  savedDesigns.push(serialized);
  localStorage.setItem('architrix_workspace', JSON.stringify(savedDesigns));

  logConsole('[SYSTEM]', `Saved active layout "${name}" to LocalStorage profile widget.`, 'scene');
  loadWorkspaceList();
}

function getMaterialKeysForItem(name, flatMaterialKey) {
  let materialKeys = {};
  if (name === 'Sofa' || name === 'Bed') {
    materialKeys = { fabric: 'charcoal-fabric', wood: 'cherry' };
  } else if (name === 'Dining Chair' || name === 'Office Chair') {
    materialKeys = { fabric: 'charcoal-fabric', metal: 'chrome' };
  } else if (name === 'Bar Stool') {
    materialKeys = { fabric: 'charcoal-fabric', wood: 'cherry', metal: 'chrome' };
  } else if (name === 'Dining Table') {
    materialKeys = { wood: 'cherry', metal: 'brushed-gold' };
  } else if (name === 'Coffee Table' || name === 'Desk') {
    materialKeys = { wood: 'cherry', metal: 'chrome' };
  } else if (name === 'Side Table' || name === 'Wardrobe' || name === 'Bookcase' || name === 'TV Unit' || name === 'Door') {
    materialKeys = { wood: 'cherry', metal: 'chrome' };
  } else if (['Floor Lamp', 'Table Lamp', 'Ceiling Light', 'Sliding Glass Door'].includes(name)) {
    materialKeys = { metal: 'chrome' };
  } else {
    materialKeys = { wood: 'cherry' };
  }

  if (flatMaterialKey && typeof flatMaterialKey === 'string') {
    const isFabric = flatMaterialKey.includes('velvet') || flatMaterialKey.includes('leather') || flatMaterialKey.includes('fabric') || flatMaterialKey.includes('boucle');
    const isWood = flatMaterialKey.includes('walnut') || flatMaterialKey.includes('oak') || flatMaterialKey.includes('cherry') || flatMaterialKey.includes('lacquer');
    const isMetal = flatMaterialKey.includes('gold') || flatMaterialKey.includes('chrome') || flatMaterialKey.includes('black');

    if (isFabric && 'fabric' in materialKeys) materialKeys.fabric = flatMaterialKey;
    else if (isWood && 'wood' in materialKeys) materialKeys.wood = flatMaterialKey;
    else if (isMetal && 'metal' in materialKeys) materialKeys.metal = flatMaterialKey;
    else {
      const firstCat = Object.keys(materialKeys)[0];
      if (firstCat) {
        materialKeys[firstCat] = flatMaterialKey;
      }
    }
  }
  return materialKeys;
}

function spawnComponent(itemName) {
  if (!threeApp) return;
  const room = getCurrentRoom();
  if (!room) {
    logConsole('[SYSTEM-WARN]', 'Cannot spawn component: No active room is selected.', 'warn');
    return;
  }

  const uId = `${itemName.toLowerCase().replace(/ /g, '-')}-${Math.floor(Math.random() * 1000)}`;
  const bSize = threeApp.getItemBoundSize(itemName);
  const offset = room.offset || { x: 0, z: 0 };
  const position = { x: offset.x, y: 0, z: offset.z };

  const materialKeys = getMaterialKeysForItem(itemName);
  const defaultMaterial = Object.values(materialKeys)[0] || 'cherry';

  logConsole('[SYSTEM]', `Spawning new ${itemName} in room "${room.name}"...`, 'system');

  const mesh = threeApp.spawnProceduralMesh(itemName, { x: position.x, y: 0, z: position.z }, 0, room.id);
  threeApp.itemsMap.set(uId, mesh);

  if (materialKeys) {
    Object.keys(materialKeys).forEach(cat => {
      threeApp.updateItemMaterial(uId, materialKeys[cat]);
    });
  } else {
    threeApp.updateItemMaterial(uId, defaultMaterial);
  }

  const newItem = {
    id: uId,
    name: itemName,
    position: position,
    size: { w: bSize.w, l: bSize.l },
    rotation: 0,
    materialKey: defaultMaterial,
    materialKeys: materialKeys,
    roomId: room.id,
    mesh: mesh,
    hasCustomColor: false,
    customHSL: null,
    customCategory: null,
    customTextureType: null,
    smartLightOn: false,
    cabinetOpen: false,
    tvScreenOn: false,
    drawerOpen: false
  };

  placedItems.push(newItem);

  if (!room.items) room.items = [];
  room.items.push(itemName);

  threeApp.selectItem(uId);
  renderInspector(uId);

  updateCollisions();
  renderQuotationLedger();
}

async function loadSavedDesign(layoutId) {
  const layout = savedDesigns.find(d => d.id === layoutId);
  if (!layout) return;

  document.getElementById('engine-status').innerText = "LOADING LAYOUT...";
  logConsole('[SYSTEM]', `Deserializing layout profile: "${layout.name}"`, 'system');

  let loadedRoomList = [];
  let loadedPlacedItems = [];

  if (!layout.roomList) {
    // Legacy single-room design: wrap on the fly
    const legacyRoomId = `room-${Date.now()}`;
    const legacyRoom = {
      id: legacyRoomId,
      name: layout.roomType ? (layout.roomType.charAt(0).toUpperCase() + layout.roomType.slice(1).replace('-', ' ')) : 'Living Room',
      type: layout.roomType || 'living-room',
      dimensions: layout.dimensions || { width: 5, length: 5 },
      offset: { x: 0, z: 0 },
      flooring: layout.flooring || 'wooden',
      wallColor: layout.wallColor || 'white',
      lighting: layout.lighting || 'daylight',
      style: layout.style || 'modern',
      items: layout.items ? layout.items.map(i => i.name) : []
    };
    loadedRoomList = [legacyRoom];
    loadedPlacedItems = (layout.items || []).map(iData => {
      const bSize = threeApp.getItemBoundSize(iData.name);
      const mKeys = getMaterialKeysForItem(iData.name, iData.materialKey || iData.materialKeys);
      return {
        id: `${iData.name.toLowerCase().replace(/ /g, '-')}-${Math.floor(Math.random() * 1000)}`,
        name: iData.name,
        position: { x: iData.position.x, z: iData.position.z },
        size: iData.size || { w: bSize.w, l: bSize.l },
        rotation: iData.rotation,
        materialKey: iData.materialKey || Object.values(mKeys)[0],
        materialKeys: iData.materialKeys || mKeys,
        roomId: legacyRoomId,
        hasCustomColor: iData.hasCustomColor || false,
        customHSL: iData.customHSL || null,
        customCategory: iData.customCategory || null,
        customTextureType: iData.customTextureType || null,
        smartLightOn: iData.smartLightOn !== undefined ? iData.smartLightOn : false,
        cabinetOpen: iData.cabinetOpen !== undefined ? iData.cabinetOpen : false,
        tvScreenOn: iData.tvScreenOn !== undefined ? iData.tvScreenOn : false,
        drawerOpen: iData.drawerOpen !== undefined ? iData.drawerOpen : false
      };
    });
  } else {
    // New multi-room format
    loadedRoomList = layout.roomList;
    loadedPlacedItems = layout.placedItems.map(iData => {
      const bSize = threeApp.getItemBoundSize(iData.name);
      const mKeys = getMaterialKeysForItem(iData.name, iData.materialKey || iData.materialKeys);
      return {
        id: iData.id || `${iData.name.toLowerCase().replace(/ /g, '-')}-${Math.floor(Math.random() * 1000)}`,
        name: iData.name,
        position: { x: iData.position.x, z: iData.position.z },
        size: iData.size || { w: bSize.w, l: bSize.l },
        rotation: iData.rotation,
        materialKey: iData.materialKey || Object.values(mKeys)[0],
        materialKeys: iData.materialKeys || mKeys,
        roomId: iData.roomId,
        hasCustomColor: iData.hasCustomColor || false,
        customHSL: iData.customHSL || null,
        customCategory: iData.customCategory || null,
        customTextureType: iData.customTextureType || null,
        smartLightOn: iData.smartLightOn !== undefined ? iData.smartLightOn : false,
        cabinetOpen: iData.cabinetOpen !== undefined ? iData.cabinetOpen : false,
        tvScreenOn: iData.tvScreenOn !== undefined ? iData.tvScreenOn : false,
        drawerOpen: iData.drawerOpen !== undefined ? iData.drawerOpen : false
      };
    });
  }

  // Clear three.js scene and rebuild
  threeApp.clearScene();
  threeApp.itemsMap.clear();

  roomList = loadedRoomList;
  placedItems = loadedPlacedItems;
  activeRoomId = roomList[0].id;
  currentRoomConfig = roomList[0]; // legacy pointer compatibility

  logConsole('[SCENE]', `Rebuilding layout workspace containing ${roomList.length} rooms...`, 'scene');
  await sleep(300);

  rebuildAllRoomsScene();
  selectActiveRoom(activeRoomId);

  logConsole('[SYSTEM]', `Layout "${layout.name}" reloaded successfully with custom upgrades!`, 'scene');
  document.getElementById('engine-status').innerText = "SYSTEM ONLINE: DESIGN LOADED";
}

function deleteSavedDesign(layoutId) {
  const layout = savedDesigns.find(d => d.id === layoutId);
  if (!layout) return;

  savedDesigns = savedDesigns.filter(d => d.id !== layoutId);
  localStorage.setItem('architrix_workspace', JSON.stringify(savedDesigns));

  logConsole('[SYSTEM]', `Deleted layout profile: "${layout.name}" from workspace database.`, 'warn');
  loadWorkspaceList();
}

function exportInvoiceReceipt() {
  if (roomList.length === 0) return;

  logConsole('[SYSTEM]', 'Compiling custom estimated invoice receipt ledger...', 'system');

  const now = new Date();
  const dateStr = now.toLocaleDateString();
  const timeStr = now.toLocaleTimeString();

  let subtotal = 0;
  let itemsBreakdown = "";

  // 1. Calculate and build furniture items breakdown
  placedItems.forEach(item => {
    const baseCost = priceSheet[item.name] || 100;
    
    let swatchNames = [];
    let extraCost = 0;
    const keys = item.materialKeys || getMaterialKeysForItem(item.name, item.materialKey);
    for (const cat in keys) {
      const keyVal = keys[cat];
      if (materialSwatches[cat]) {
        const sw = materialSwatches[cat].find(s => s.key === keyVal);
        if (sw) {
          extraCost += sw.extraCost;
          swatchNames.push(sw.name);
        }
      }
    }

    if (item.hasCustomColor) {
      extraCost += 15;
      let label = "Bespoke HSL Paint";
      if (item.customTextureType) {
        label += ` (${item.customTextureType})`;
      }
      swatchNames.push(label);
    }

    const swatchName = swatchNames.length > 0 ? swatchNames.join(', ') : 'Standard Finish';
    const itemTotal = baseCost + extraCost;
    subtotal += itemTotal;

    const room = roomList.find(r => r.id === item.roomId);
    const roomName = room ? room.name : "Unknown Room";

    itemsBreakdown += `
--------------------------------------------------
Room:         ${roomName}
Asset:        ${item.name}
Dimensions:   ${item.size.w}m x ${item.size.l}m
Material:     ${swatchName}
Base Cost:    $${baseCost}
Surcharge:    +$${extraCost}
Item Total:   $${itemTotal}
`;
  });

  // 2. Calculate and build detailed room finishes breakdown block
  let roomsFinishesBreakdown = "";
  let finishesSubtotal = 0;
  roomList.forEach(room => {
    const isBespokeWall = room.wallColor && room.wallColor.startsWith('#');
    const wallSwatch = roomSwatches.wall.find(s => s.key === room.wallColor || s.color.toLowerCase() === room.wallColor.toLowerCase());
    const wallCost = isBespokeWall ? 15 : (wallSwatch ? wallSwatch.extraCost : 0);
    const wallName = isBespokeWall ? 'Bespoke HSL Paint Surcharge' : (wallSwatch ? wallSwatch.name : 'Custom Wall Paint');

    const floorSwatch = roomSwatches.flooring.find(s => s.key === room.flooring || s.color.toLowerCase() === room.flooring.toLowerCase());
    const floorCost = floorSwatch ? floorSwatch.extraCost : 0;
    const floorName = floorSwatch ? floorSwatch.name : 'Custom Flooring';

    const finishesCost = wallCost + floorCost;
    finishesSubtotal += finishesCost;

    roomsFinishesBreakdown += `
--------------------------------------------------
Room Finishes:  ${room.name}
Dimensions:     ${room.dimensions.width}m x ${room.dimensions.length}m
Wall Style:     ${wallName} (+$${wallCost})
Floor Style:    ${floorName} (+$${floorCost})
Finishes Total: $${finishesCost}
`;
  });

  // Add finishes subtotal to grand subtotal
  subtotal += finishesSubtotal;

  let roomsSummary = "";
  roomList.forEach(room => {
    roomsSummary += ` - ${room.name} (${room.type}, ${room.dimensions.width}m x ${room.dimensions.length}m) at offset {x: ${room.offset.x}, z: ${room.offset.z}}\n`;
  });

  const installFee = 1500;
  const grandTotal = subtotal + installFee;

  const invoiceContent = `
==================================================
        ARCHITRIX AI - MULTI-ROOM MODEL INVOICE
==================================================
Date: ${dateStr} at ${timeStr}

================ ACTIVE ROOMS SUMMARY ================
${roomsSummary}
==================================================

============= ROOM FINISHES UPGRADES =============
${roomsFinishesBreakdown}
==================================================

================== ASSET BREAKDOWN ==================
${itemsBreakdown}
==================================================

Subtotal Surcharges:   $${subtotal}
Architrix Install Fee: $${installFee}
--------------------------------------------------
GRAND ESTIMATED TOTAL: $${grandTotal}
==================================================
Thank you for choosing Architrix AI.
This quotation is based on procedural geometry volume calculations.
`;

  const a = document.createElement("a");
  const file = new Blob([invoiceContent], { type: 'text/plain' });
  a.href = URL.createObjectURL(file);
  a.download = `architrix_multiroom_invoice.txt`;
  a.click();
  URL.revokeObjectURL(a.href);

  logConsole('[SYSTEM]', 'Invoice receipt exported successfully!', 'scene');
}

// Helper sleep delay
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ----------------------------------------------------
// DOM Initialize Mount
// ----------------------------------------------------
window.addEventListener('DOMContentLoaded', () => {
  const container = document.getElementById('canvas-container');
  
  threeApp = new ThreeEngine(
    container,
    (id) => {
      renderInspector(id);
      renderQuotationLedger();
    },
    (movedId) => {
      // Sync 3D viewport dragging/programmatic coordinates back to logical state!
      const targetId = movedId || (threeApp.selectedItem ? threeApp.selectedItem.id : null);
      if (targetId) {
        const item = placedItems.find(i => i.id === targetId);
        if (item) {
          const mesh = threeApp.itemsMap.get(targetId);
          if (mesh) {
            item.position.x = mesh.position.x;
            item.position.z = mesh.position.z;
            item.rotation = mesh.rotation.y; // Sync rotation!
          }

          if (threeApp.selectedItem && threeApp.selectedItem.id === targetId) {
            const room = roomList.find(r => r.id === item.roomId) || getCurrentRoom();
            const offset = room ? (room.offset || { x: 0, z: 0 }) : { x: 0, z: 0 };
            const localX = item.position.x - offset.x;
            const localZ = item.position.z - offset.z;

            const sX = document.getElementById('slider-pos-x');
            const sZ = document.getElementById('slider-pos-z');
            const sRot = document.getElementById('slider-rot-y'); // Get rotation slider too!
            if (sX) sX.value = localX;
            if (sZ) sZ.value = localZ;
            if (sRot) sRot.value = item.rotation; // Sync rotation slider!
            
            const labelX = document.getElementById('label-val-x');
            const labelZ = document.getElementById('label-val-z');
            const labelRot = document.getElementById('label-val-rot'); // Sync rotation label!
            if (labelX) labelX.innerText = `${localX.toFixed(2)}m`;
            if (labelZ) labelZ.innerText = `${localZ.toFixed(2)}m`;
            if (labelRot) labelRot.innerText = `${Math.round(item.rotation * (180 / Math.PI))}°`;
            const isWallAttached = (name) => {
              if (!name) return false;
              const n = name.toLowerCase();
              return n.includes('window') || n.includes('door') || n.includes('painting') || n.includes('curtains') || n.includes('mirror') || n.includes('shelf') || n.includes('partition');
            };

            const isAttached = isWallAttached(item.name);
            if (isAttached && room) {
              const wLimit = room.dimensions.width / 2;
              const lLimit = room.dimensions.length / 2;
              const dNorth = Math.abs(localZ + lLimit);
              const dSouth = Math.abs(localZ - lLimit);
              const dWest = Math.abs(localX + wLimit);
              const dEast = Math.abs(localX - wLimit);
              const minD = Math.min(dNorth, dSouth, dWest, dEast);

              const rowX = sX ? sX.closest('.slider-row') : null;
              const rowZ = sZ ? sZ.closest('.slider-row') : null;
              const rowRot = sRot ? sRot.closest('.slider-row') : null;

              if (minD === dNorth || minD === dSouth) {
                if (sZ) sZ.disabled = true;
                if (rowZ) {
                  rowZ.style.opacity = '0.55';
                  rowZ.style.cursor = 'not-allowed';
                  const labelTitle = rowZ.querySelector('.slider-labels span:first-child');
                  if (labelTitle) labelTitle.innerHTML = 'Position Z (Depth) <span style="font-size:10px; font-weight:600; color:var(--accent-amber); background:rgba(245,158,11,0.15); padding:1.5px 5px; border-radius:4px; margin-left:8px; border:1px solid rgba(245,158,11,0.25);">Locked to Wall</span>';
                }
                if (sX) sX.disabled = false;
                if (rowX) {
                  rowX.style.opacity = '1.0';
                  rowX.style.cursor = 'default';
                  const labelTitle = rowX.querySelector('.slider-labels span:first-child');
                  if (labelTitle) labelTitle.innerHTML = 'Position X (Lateral)';
                }
              } else {
                if (sX) sX.disabled = true;
                if (rowX) {
                  rowX.style.opacity = '0.55';
                  rowX.style.cursor = 'not-allowed';
                  const labelTitle = rowX.querySelector('.slider-labels span:first-child');
                  if (labelTitle) labelTitle.innerHTML = 'Position X (Lateral) <span style="font-size:10px; font-weight:600; color:var(--accent-amber); background:rgba(245,158,11,0.15); padding:1.5px 5px; border-radius:4px; margin-left:8px; border:1px solid rgba(245,158,11,0.25);">Locked to Wall</span>';
                }
                if (sZ) sZ.disabled = false;
                if (rowZ) {
                  rowZ.style.opacity = '1.0';
                  rowZ.style.cursor = 'default';
                  const labelTitle = rowZ.querySelector('.slider-labels span:first-child');
                  if (labelTitle) labelTitle.innerHTML = 'Position Z (Depth)';
                }
              }

              if (sRot) sRot.disabled = true;
              if (rowRot) {
                rowRot.style.opacity = '0.55';
                rowRot.style.cursor = 'not-allowed';
                const labelTitle = rowRot.querySelector('.slider-labels span:first-child');
                if (labelTitle) labelTitle.innerHTML = 'Rotation (Angle Y) <span style="font-size:10px; font-weight:600; color:var(--accent-amber); background:rgba(245,158,11,0.15); padding:1.5px 5px; border-radius:4px; margin-left:8px; border:1px solid rgba(245,158,11,0.25);">Locked to Wall</span>';
              }
            }
          }
        }
      }

      updateCollisions();
      renderQuotationLedger();
    }
  );

  setupDashboardBinds();
  loadWorkspaceList();

  // Wire up interactive paintbrush application callback
  threeApp.onPaintbrushApply = ({ roomId, type }) => {
    const room = roomList.find(r => r.id === roomId);
    if (!room) return;

    if (type !== loadedPaintbrushSwatch.category) {
      logConsole('[SYSTEM-WARN]', `Surface mismatch: Cannot paint ${type} with a ${loadedPaintbrushSwatch.category} swatch.`, 'warn');
      showWarningBadge(`Cannot paint ${type} with a ${loadedPaintbrushSwatch.category} swatch.`, 'warning');
      setTimeout(() => hideWarningBadge(), 2500);
      return;
    }

    if (type === 'wall') {
      room.wallColor = loadedPaintbrushSwatch.key || loadedPaintbrushSwatch.color;
      threeApp.buildRoom(room.dimensions, room.flooring, room.wallColor, room.id, room.offset);
      threeApp.setFocusedRoom(room.id);
      
      if (room.id === activeRoomId) {
        const wallColorPicker = document.getElementById('wall-color-picker');
        const wallColorHex = document.getElementById('wall-color-hex');
        const hex = loadedPaintbrushSwatch.color;
        if (wallColorPicker) wallColorPicker.value = hex;
        if (wallColorHex) wallColorHex.innerText = hex.toUpperCase();
      }
      logConsole('[SCENE]', `Painted wall in room "${room.name}" with "${loadedPaintbrushSwatch.name}"`, 'scene');
    } else if (type === 'floor') {
      room.flooring = loadedPaintbrushSwatch.key;
      threeApp.buildRoom(room.dimensions, room.flooring, room.wallColor, room.id, room.offset);
      threeApp.setFocusedRoom(room.id);
      logConsole('[SCENE]', `Painted flooring in room "${room.name}" with "${loadedPaintbrushSwatch.name}"`, 'scene');
    }

    renderQuotationLedger();
    if (!selectedItemId) {
      renderInspector(null);
    }
  };

  // Wire up seamless room transition during walkthrough mode
  threeApp.onRoomTransition = (newRoomId) => {
    const newRoom = roomList.find(r => r.id === newRoomId);
    if (!newRoom || newRoomId === activeRoomId) return;

    // Switch active room state
    activeRoomId = newRoomId;
    currentRoomConfig = newRoom;

    // Update walking bounds to the new room (without moving the camera)
    const newCenter = newRoom.offset || { x: 0, z: 0 };
    const newSize = newRoom.dimensions;
    threeApp.transitionWalkingBounds(newCenter, newSize);

    // Update visual dimming to focus the new room
    threeApp.setFocusedRoom(newRoomId);

    // Refresh UI
    renderRoomTabs();
    renderQuotationLedger();
    renderInspector(null);

    logConsole('[SYSTEM]', `Walked into room: ${newRoom.name}`, 'system');
  };

  applyTemplatePreset('living-room');
  logConsole('[SYSTEM]', 'Architrix modules connected. Viewport canvas mounted successfully.', 'scene');
});

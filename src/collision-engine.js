/**
 * Architrix Collision Detection & Layout Optimization Engine
 * Operates on the 2D floor grid (XZ plane) using Bounding Boxes.
 */

const isSpecialHeightItem = (name) => {
  if (!name) return false;
  const n = name.toLowerCase();
  return n.includes('window') || n.includes('painting') || n.includes('light') || n.includes('curtains') || n.includes('mirror') || n.includes('shelf');
};

const isWallAttached = (name) => {
  if (!name) return false;
  const n = name.toLowerCase();
  return n.includes('window') || n.includes('door') || n.includes('painting') || n.includes('curtains') || n.includes('mirror') || n.includes('shelf') || n.includes('partition');
};

export class CollisionEngine {
  constructor() {
    // Standard sizes for items to use if three.js bounding box isn't ready
    this.itemSizes = {
      'Sofa': { w: 2.2, l: 0.9 },
      'Coffee Table': { w: 1.2, l: 0.6 },
      'TV Unit': { w: 1.8, l: 0.45 },
      'Floor Lamp': { w: 0.4, l: 0.4 },
      'Table Lamp': { w: 0.35, l: 0.35 },
      'Rug': { w: 3.0, l: 2.0 }, // Rugs are allowed to overlap with other items!
      'Plant': { w: 0.5, l: 0.5 },
      'Bed': { w: 2.0, l: 2.1 },
      'Wardrobe': { w: 1.6, l: 0.6 },
      'Side Table': { w: 0.5, l: 0.5 },
      'Desk': { w: 1.4, l: 0.7 },
      'Office Chair': { w: 0.65, l: 0.65 },
      'Bookcase': { w: 1.2, l: 0.4 },
      'Window': { w: 1.5, l: 0.2 },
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
      'Appliance': { w: 0.65, l: 0.65 },
      'Wall Partition': { w: 1.0, l: 0.2 }
    };
  }

  /**
   * Checks if two boxes are overlapping in XZ plane
   * Box format: { x, z, w, l, rotation } (w = width along X-axis, l = length along Z-axis)
   */
  checkBoxOverlap(b1, b2) {
    // If one of the boxes is a Rug, we don't count it as a hard collision!
    if (b1.id === 'Rug' || b2.id === 'Rug' || b1.name === 'Rug' || b2.name === 'Rug') {
      return false;
    }

    if (isSpecialHeightItem(b1.name) || isSpecialHeightItem(b2.name) || isSpecialHeightItem(b1.id) || isSpecialHeightItem(b2.id)) {
      return false;
    }

    // Simplification: AABB collision check on bounding circles first (fast exit)
    const dx = b1.x - b2.x;
    const dz = b1.z - b2.z;
    const distSq = dx * dx + dz * dz;

    // Bounding radii
    const r1 = Math.sqrt(b1.w * b1.w + b1.l * b1.l) / 2;
    const r2 = Math.sqrt(b2.w * b2.w + b2.l * b2.l) / 2;
    const minDist = r1 + r2;

    if (distSq > minDist * minDist) {
      return false; // No overlap possible
    }

    // Standard AABB check (expanded slightly for a safety buffer margin)
    // Box dimensions can rotate. We check axis-aligned overlapping:
    const margin = 0.05; // 5cm safety margin
    const overlapX = Math.abs(dx) < (b1.w + b2.w) / 2 - margin;
    const overlapZ = Math.abs(dz) < (b1.l + b2.l) / 2 - margin;

    return overlapX && overlapZ;
  }

  /**
   * Evaluates all collisions in the current layout list
   * @param {Array} items Placed items inside the room
   * @param {object} roomSize Room width and length { width, length }
   * @returns {Array} List of active collision events
   */
  checkCollisions(items, roomSizeOrRooms) {
    const collisions = [];
    const isMultiRoom = Array.isArray(roomSizeOrRooms);
    
    if (isMultiRoom) {
      const rooms = roomSizeOrRooms;
      rooms.forEach(room => {
        const roomItems = items.filter(item => item.roomId === room.id);
        const wLimit = room.dimensions.width / 2;
        const lLimit = room.dimensions.length / 2;
        const offset = room.offset || { x: 0, z: 0 };

        for (let i = 0; i < roomItems.length; i++) {
          const itemA = roomItems[i];
          const boxA = {
            id: itemA.id,
            name: itemA.name,
            x: itemA.position.x,
            z: itemA.position.z,
            w: itemA.size.w,
            l: itemA.size.l
          };

          const localX = boxA.x - offset.x;
          const localZ = boxA.z - offset.z;
          const halfW = boxA.w / 2;
          const halfL = boxA.l / 2;
          let wallCollision = false;
          let details = "";

          if (!isWallAttached(itemA.name)) {
            if (Math.abs(localX) + halfW > wLimit + 0.02) {
              wallCollision = true;
              details = `Crosses ${localX > 0 ? 'Right' : 'Left'} Wall boundary.`;
            }
            if (Math.abs(localZ) + halfL > lLimit + 0.02) {
              wallCollision = true;
              details = `Crosses ${localZ > 0 ? 'Back' : 'Front'} Wall boundary.`;
            }
          }

          if (wallCollision) {
            collisions.push({
              type: 'wall',
              itemA: itemA,
              description: `"${itemA.name}" in room [${room.name}] exceeds boundaries. ${details}`
            });
          }

          for (let j = i + 1; j < roomItems.length; j++) {
            const itemB = roomItems[j];
            const boxB = {
              id: itemB.id,
              name: itemB.name,
              x: itemB.position.x,
              z: itemB.position.z,
              w: itemB.size.w,
              l: itemB.size.l
            };

            if (this.checkBoxOverlap(boxA, boxB)) {
              const depthX = (boxA.w + boxB.w) / 2 - Math.abs(boxA.x - boxB.x);
              const depthZ = (boxA.l + boxB.l) / 2 - Math.abs(boxA.z - boxB.z);
              const overlapAmt = Math.min(depthX, depthZ).toFixed(2);

              collisions.push({
                type: 'overlap',
                itemA: itemA,
                itemB: itemB,
                overlapAmount: parseFloat(overlapAmt),
                description: `"${itemA.name}" overlaps with "${itemB.name}" in [${room.name}] by ${overlapAmt}m.`
              });
            }
          }
        }
      });
    } else {
      const roomSize = roomSizeOrRooms || { width: 5, length: 5 };
      const wLimit = roomSize.width / 2;
      const lLimit = roomSize.length / 2;

      for (let i = 0; i < items.length; i++) {
        const itemA = items[i];
        const boxA = {
          id: itemA.id,
          name: itemA.name,
          x: itemA.position.x,
          z: itemA.position.z,
          w: itemA.size.w,
          l: itemA.size.l
        };

        const halfW = boxA.w / 2;
        const halfL = boxA.l / 2;
        let wallCollision = false;
        let details = "";

        if (!isWallAttached(itemA.name)) {
          if (Math.abs(boxA.x) + halfW > wLimit + 0.02) {
            wallCollision = true;
            details = `Crosses ${boxA.x > 0 ? 'Right' : 'Left'} Wall boundary.`;
          }
          if (Math.abs(boxA.z) + halfL > lLimit + 0.02) {
            wallCollision = true;
            details = `Crosses ${boxA.z > 0 ? 'Back' : 'Front'} Wall boundary.`;
          }
        }

        if (wallCollision) {
          collisions.push({
            type: 'wall',
            itemA: itemA,
            description: `"${itemA.name}" exceeds room limits. ${details}`
          });
        }

        for (let j = i + 1; j < items.length; j++) {
          const itemB = items[j];
          const boxB = {
            id: itemB.id,
            name: itemB.name,
            x: itemB.position.x,
            z: itemB.position.z,
            w: itemB.size.w,
            l: itemB.size.l
          };

          if (this.checkBoxOverlap(boxA, boxB)) {
            const depthX = (boxA.w + boxB.w) / 2 - Math.abs(boxA.x - boxB.x);
            const depthZ = (boxA.l + boxB.l) / 2 - Math.abs(boxA.z - boxB.z);
            const overlapAmt = Math.min(depthX, depthZ).toFixed(2);

            collisions.push({
              type: 'overlap',
              itemA: itemA,
              itemB: itemB,
              overlapAmount: parseFloat(overlapAmt),
              description: `"${itemA.name}" is overlapping with "${itemB.name}" by ${overlapAmt}m.`
            });
          }
        }
      }
    }

    return collisions;
  }

  resolveLayout(items, roomSizeOrRooms) {
    const maxIterations = 20;
    let fixesApplied = 0;
    let iterations = 0;
    const isMultiRoom = Array.isArray(roomSizeOrRooms);

    while (iterations < maxIterations) {
      let overlapsCount = 0;

      if (isMultiRoom) {
        const rooms = roomSizeOrRooms;
        rooms.forEach(room => {
          const roomItems = items.filter(item => item.roomId === room.id);
          const wLimit = room.dimensions.width / 2;
          const lLimit = room.dimensions.length / 2;
          const offset = room.offset || { x: 0, z: 0 };

          for (const item of roomItems) {
            const name = item.name || '';
            if (isWallAttached(name) || isSpecialHeightItem(name)) continue;

            const halfW = item.size.w / 2;
            const halfL = item.size.l / 2;

            const minX = offset.x - wLimit + halfW;
            const maxX = offset.x + wLimit - halfW;
            const minZ = offset.z - lLimit + halfL;
            const maxZ = offset.z + lLimit - halfL;

            if (item.position.x < minX) {
              item.position.x = minX;
              fixesApplied++;
            } else if (item.position.x > maxX) {
              item.position.x = maxX;
              fixesApplied++;
            }

            if (item.position.z < minZ) {
              item.position.z = minZ;
              fixesApplied++;
            } else if (item.position.z > maxZ) {
              item.position.z = maxZ;
              fixesApplied++;
            }
          }

          for (let i = 0; i < roomItems.length; i++) {
            for (let j = 0; j < roomItems.length; j++) {
              if (i === j) continue;

              const itemA = roomItems[i];
              const itemB = roomItems[j];

              if (itemA.name === 'Rug' || itemB.name === 'Rug') continue;

              const boxA = { x: itemA.position.x, z: itemA.position.z, w: itemA.size.w, l: itemA.size.l };
              const boxB = { x: itemB.position.x, z: itemB.position.z, w: itemB.size.w, l: itemB.size.l };

              if (this.checkBoxOverlap(boxA, boxB)) {
                overlapsCount++;

                let dx = itemB.position.x - itemA.position.x;
                let dz = itemB.position.z - itemA.position.z;

                if (dx === 0 && dz === 0) {
                  dx = Math.random() * 0.1 - 0.05;
                  dz = Math.random() * 0.1 - 0.05;
                }

                const overlapX = (itemA.size.w + itemB.size.w) / 2 - Math.abs(dx);
                const overlapZ = (itemA.size.l + itemB.size.l) / 2 - Math.abs(dz);

                const nameA = itemA.name || '';
                const nameB = itemB.name || '';
                const isSpecialA = isWallAttached(nameA) || isSpecialHeightItem(nameA);
                const isSpecialB = isWallAttached(nameB) || isSpecialHeightItem(nameB);

                let weightA = 0.5;
                let weightB = 0.5;

                if (isSpecialA && isSpecialB) {
                  weightA = 0;
                  weightB = 0;
                } else if (isSpecialA) {
                  weightA = 0;
                  weightB = 1.0;
                } else if (isSpecialB) {
                  weightA = 1.0;
                  weightB = 0;
                }

                if (weightA > 0 || weightB > 0) {
                  if (overlapX < overlapZ) {
                    const nudgeAmt = (overlapX / 2) + 0.05;
                    const dir = dx > 0 ? 1 : -1;
                    itemA.position.x -= nudgeAmt * dir * weightA;
                    itemB.position.x += nudgeAmt * dir * weightB;
                  } else {
                    const nudgeAmt = (overlapZ / 2) + 0.05;
                    const dir = dz > 0 ? 1 : -1;
                    itemA.position.z -= nudgeAmt * dir * weightA;
                    itemB.position.z += nudgeAmt * dir * weightB;
                  }

                  fixesApplied++;
                }
              }
            }
          }
        });
      } else {
        const roomSize = roomSizeOrRooms || { width: 5, length: 5 };
        const wLimit = roomSize.width / 2;
        const lLimit = roomSize.length / 2;

        for (const item of items) {
          const name = item.name || '';
          if (isWallAttached(name) || isSpecialHeightItem(name)) continue;

          const halfW = item.size.w / 2;
          const halfL = item.size.l / 2;

          if (item.position.x - halfW < -wLimit) {
            item.position.x = -wLimit + halfW;
            fixesApplied++;
          } else if (item.position.x + halfW > wLimit) {
            item.position.x = wLimit - halfW;
            fixesApplied++;
          }

          if (item.position.z - halfL < -lLimit) {
            item.position.z = -lLimit + halfL;
            fixesApplied++;
          } else if (item.position.z + halfL > lLimit) {
            item.position.z = lLimit - halfL;
            fixesApplied++;
          }
        }

        for (let i = 0; i < items.length; i++) {
          for (let j = 0; j < items.length; j++) {
            if (i === j) continue;

            const itemA = items[i];
            const itemB = items[j];

            if (itemA.name === 'Rug' || itemB.name === 'Rug') continue;

            const boxA = { x: itemA.position.x, z: itemA.position.z, w: itemA.size.w, l: itemA.size.l };
            const boxB = { x: itemB.position.x, z: itemB.position.z, w: itemB.size.w, l: itemB.size.l };

            if (this.checkBoxOverlap(boxA, boxB)) {
              overlapsCount++;

              let dx = itemB.position.x - itemA.position.x;
              let dz = itemB.position.z - itemA.position.z;

              if (dx === 0 && dz === 0) {
                dx = Math.random() * 0.1 - 0.05;
                dz = Math.random() * 0.1 - 0.05;
              }

              const overlapX = (itemA.size.w + itemB.size.w) / 2 - Math.abs(dx);
              const overlapZ = (itemA.size.l + itemB.size.l) / 2 - Math.abs(dz);

              const nameA = itemA.name || '';
              const nameB = itemB.name || '';
              const isSpecialA = isWallAttached(nameA) || isSpecialHeightItem(nameA);
              const isSpecialB = isWallAttached(nameB) || isSpecialHeightItem(nameB);

              let weightA = 0.5;
              let weightB = 0.5;

              if (isSpecialA && isSpecialB) {
                weightA = 0;
                weightB = 0;
              } else if (isSpecialA) {
                weightA = 0;
                weightB = 1.0;
              } else if (isSpecialB) {
                weightA = 1.0;
                weightB = 0;
              }

              if (weightA > 0 || weightB > 0) {
                if (overlapX < overlapZ) {
                  const nudgeAmt = (overlapX / 2) + 0.05;
                  const dir = dx > 0 ? 1 : -1;
                  itemA.position.x -= nudgeAmt * dir * weightA;
                  itemB.position.x += nudgeAmt * dir * weightB;
                } else {
                  const nudgeAmt = (overlapZ / 2) + 0.05;
                  const dir = dz > 0 ? 1 : -1;
                  itemA.position.z -= nudgeAmt * dir * weightA;
                  itemB.position.z += nudgeAmt * dir * weightB;
                }

                fixesApplied++;
              }
            }
          }
        }
      }

      if (overlapsCount === 0) {
        break;
      }

      iterations++;
    }

    if (isMultiRoom) {
      const rooms = roomSizeOrRooms;
      rooms.forEach(room => {
        const roomItems = items.filter(item => item.roomId === room.id);
        const wLimit = room.dimensions.width / 2;
        const lLimit = room.dimensions.length / 2;
        const offset = room.offset || { x: 0, z: 0 };

        for (const item of roomItems) {
          const name = item.name || '';
          if (isWallAttached(name) || isSpecialHeightItem(name)) continue;

          const halfW = item.size.w / 2;
          const halfL = item.size.l / 2;
          item.position.x = Math.max(offset.x - wLimit + halfW, Math.min(offset.x + wLimit - halfW, item.position.x));
          item.position.z = Math.max(offset.z - lLimit + halfL, Math.min(offset.z + lLimit - halfL, item.position.z));
        }
      });
    } else {
      const roomSize = roomSizeOrRooms || { width: 5, length: 5 };
      const wLimit = roomSize.width / 2;
      const lLimit = roomSize.length / 2;
      for (const item of items) {
        const name = item.name || '';
        if (isWallAttached(name) || isSpecialHeightItem(name)) continue;

        const halfW = item.size.w / 2;
        const halfL = item.size.l / 2;
        item.position.x = Math.max(-wLimit + halfW, Math.min(wLimit - halfW, item.position.x));
        item.position.z = Math.max(-lLimit + halfL, Math.min(lLimit - halfL, item.position.z));
      }
    }

    const remainingCollisions = this.checkCollisions(items, roomSizeOrRooms);

    return {
      success: remainingCollisions.length === 0,
      iterations: iterations,
      fixesApplied: fixesApplied,
      remaining: remainingCollisions.length
    };
  }
}

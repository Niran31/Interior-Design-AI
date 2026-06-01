/**
 * Architrix AI-powered NLP Processor
 * Analyzes room descriptions and extracts semantic constraints and layout instructions.
 */

export class NLPProcessor {
  constructor() {
    // Default room specs
    this.defaults = {
      "living room": { width: 6, length: 5, items: ['Door', 'Window', 'Sofa', 'Coffee Table', 'TV Unit', 'Floor Lamp', 'Rug', 'Plant'] },
      "bedroom": { width: 5, length: 4, items: ['Door', 'Window', 'Bed', 'Wardrobe', 'Side Table', 'Table Lamp', 'Rug'] },
      "office": { width: 4, length: 4, items: ['Door', 'Window', 'Desk', 'Office Chair', 'Bookcase', 'Table Lamp', 'Plant'] },
      "kitchen": { width: 5, length: 5, items: ['Door', 'Window', 'Dining Table', 'Dining Chair', 'Dining Chair', 'Ceiling Light', 'Plant'] },
      "bohemian studio": { width: 6, length: 4, items: ['Door', 'Window', 'Bed', 'Sofa', 'Sliding Glass Door', 'Rug', 'Plant'] },
      "mid-century office": { width: 5, length: 4, items: ['Door', 'Window', 'Desk', 'Office Chair', 'Bookcase', 'Floor Lamp'] },
      "bathroom": { width: 4, length: 3, items: ['Door', 'Window', 'Modular Kitchen Counter', 'Mirror', 'Appliance', 'Ceiling Light'] },
      "dining room": { width: 5, length: 4, items: ['Door', 'Window', 'Dining Table', 'Dining Chair', 'Dining Chair', 'Dining Chair', 'Dining Chair', 'Shelf', 'Mirror'] },
      "balcony": { width: 4, length: 2, items: ['Door', 'Sliding Glass Door', 'Coffee Table', 'Bar Stool', 'Bar Stool', 'Shelf', 'Curtains'] },
      "generic": { width: 5, length: 5, items: ['Door', 'Window', 'Sofa', 'Table', 'Plant'] }
    };

    this.styles = ['modern', 'minimalist', 'cozy', 'industrial', 'scandinavian', 'classic', 'luxury', 'loft', 'bohemian', 'mid-century'];
    this.flooringTypes = ['wooden', 'marble', 'carpet', 'concrete', 'tile', 'terrazzo', 'herringbone'];
    this.wallColors = ['white', 'grey', 'beige', 'blue', 'charcoal', 'cream', 'terracotta', 'marble'];
  }

  /**
   * Parses natural language room descriptions into structured JSON room configurations
   * @param {string} text Raw text input from user
   * @returns {object} Parsed layout configuration and validation status
   */
  parseDescription(text) {
    if (!text || text.trim().length < 5) {
      return {
        success: false,
        error: "Input text is too short. Please provide a brief description of your room (e.g., room type, dimensions, style).",
        needsClarification: true,
        clarificationQuestion: "What type of room would you like to design (e.g. living room, bedroom, office)?"
      };
    }

    const lower = text.toLowerCase();
    const result = {
      success: true,
      rawInput: text,
      roomType: 'living room', // default
      dimensions: { width: 6, length: 5 },
      style: 'modern',
      flooring: 'wooden',
      wallColor: 'white',
      lighting: 'warm',
      items: [],
      constraints: [],
      warnings: [],
      needsClarification: false,
      clarificationQuestion: ""
    };

    // 1. Detect Room Type
    if (lower.includes('bohemian') || lower.includes('boho')) {
      result.roomType = 'bohemian studio';
    } else if (lower.includes('mid-century') || lower.includes('mid century')) {
      result.roomType = 'mid-century office';
    } else if (lower.includes('bedroom') || lower.includes('bed room')) {
      result.roomType = 'bedroom';
    } else if (lower.includes('office') || lower.includes('study') || lower.includes('workspace')) {
      result.roomType = 'office';
    } else if (lower.includes('living') || lower.includes('hall') || lower.includes('lounge')) {
      result.roomType = 'living room';
    } else if (lower.includes('kitchen')) {
      result.roomType = 'kitchen';
    } else if (lower.includes('bathroom') || lower.includes('bath room') || lower.includes('washroom') || lower.includes('restroom') || lower.includes('toilet')) {
      result.roomType = 'bathroom';
    } else if (lower.includes('dining')) {
      result.roomType = 'dining room';
    } else if (lower.includes('balcony') || lower.includes('patio') || lower.includes('terrace')) {
      result.roomType = 'balcony';
    } else {
      // Vague room type, trigger validation warning or generic default
      result.roomType = 'generic';
      result.warnings.push("Room type not clearly specified. Defaulting to standard multi-purpose space.");
    }

    // Apply defaults based on room type
    const def = this.defaults[result.roomType] || this.defaults.generic;
    result.dimensions.width = def.width;
    result.dimensions.length = def.length;
    result.items = [...def.items];

    // 2. Parse Dimensions (e.g. "5x4", "6 by 5", "5m x 4m", "4 x 4 meters")
    const dimRegexes = [
      /(\d+(?:\.\d+)?)\s*(?:x|by)\s*(\d+(?:\.\d+)?)\s*(?:meters|meter|m)?/i,
      /(\d+(?:\.\d+)?)\s*meters?\s*(?:width|wide)?\s*(?:and|by|x)?\s*(\d+(?:\.\d+)?)\s*meters?\s*(?:length|long|deep)?/i
    ];

    let foundDims = false;
    for (const regex of dimRegexes) {
      const match = lower.match(regex);
      if (match) {
        const w = parseFloat(match[1]);
        const l = parseFloat(match[2]);
        if (w >= 2 && w <= 15 && l >= 2 && l <= 15) {
          result.dimensions.width = w;
          result.dimensions.length = l;
          foundDims = true;
          break;
        } else {
          result.warnings.push(`Extracted dimensions ${w}x${l}m are outside reasonable bounds (2m - 15m). Using default: ${def.width}x${def.length}m.`);
        }
      }
    }

    if (!foundDims && !lower.includes('dimension') && !lower.includes('meter') && !lower.includes('size')) {
      // Missing dimension is fine, but we let user know we assigned a standard size
      result.warnings.push(`Dimensions not specified. Defaulted to standard ${def.width}x${def.length}m room size.`);
    }

    // 3. Extract Style
    for (const style of this.styles) {
      if (lower.includes(style)) {
        result.style = style;
        break;
      }
    }

    // 4. Extract Flooring
    let foundFloor = false;
    for (const floor of this.flooringTypes) {
      if (lower.includes(floor)) {
        result.flooring = floor;
        foundFloor = true;
        break;
      }
    }

    // Default room template flooring and walls if not specified
    if (result.style === 'loft' && !foundFloor) {
      result.flooring = 'concrete';
    } else if (result.style === 'bohemian' && !foundFloor) {
      result.flooring = 'terrazzo';
    } else if (result.style === 'mid-century' && !foundFloor) {
      result.flooring = 'herringbone';
    } else if (result.roomType === 'bathroom') {
      if (!foundFloor) result.flooring = 'tile';
      if (!lower.includes('wall')) result.wallColor = 'marble';
    } else if (result.roomType === 'dining room') {
      if (!foundFloor) result.flooring = 'wooden';
      if (!lower.includes('wall')) result.wallColor = 'beige';
    } else if (result.roomType === 'balcony') {
      if (!foundFloor) result.flooring = 'tile';
      if (!lower.includes('wall')) result.wallColor = 'terracotta';
    }

    // 5. Extract Wall Colors
    for (const color of this.wallColors) {
      if (lower.includes(`${color} wall`)) {
        result.wallColor = color;
        break;
      }
    }

    // 6. Lighting preferences
    if (lower.includes('warm') || lower.includes('yellow') || lower.includes('cozy lighting')) {
      result.lighting = 'warm';
    } else if (lower.includes('cool') || lower.includes('white light') || lower.includes('bright')) {
      result.lighting = 'cool';
    } else if (lower.includes('neon') || lower.includes('ambient') || lower.includes('rgb')) {
      result.lighting = 'ambient';
    }

    // 7. Spatial Constraints & Relative Placements (NLP semantic mapping)
    // Constraint 1: "sofa near window" or "sofa by the window"
    if (lower.includes('sofa') && (lower.includes('near window') || lower.includes('by window') || lower.includes('next to window'))) {
      result.constraints.push({
        itemA: 'Sofa',
        itemB: 'Window',
        type: 'proximity',
        distance: 1.2,
        description: 'Position Sofa near the Window'
      });
    }

    // Constraint 2: "tv opposite sofa" or "tv unit facing sofa"
    if (lower.includes('tv') && (lower.includes('opposite sofa') || lower.includes('facing sofa') || lower.includes('across sofa'))) {
      result.constraints.push({
        itemA: 'TV Unit',
        itemB: 'Sofa',
        type: 'opposite',
        distance: 3.0,
        description: 'Align TV Unit directly opposite the Sofa'
      });
    }

    // Constraint 3: "lamp next to sofa" or "lamp near bed"
    if (lower.includes('lamp') && (lower.includes('next to sofa') || lower.includes('beside sofa') || lower.includes('by sofa'))) {
      result.constraints.push({
        itemA: 'Floor Lamp',
        itemB: 'Sofa',
        type: 'adjacent',
        distance: 0.8,
        description: 'Place Floor Lamp directly next to the Sofa'
      });
    } else if (lower.includes('lamp') && (lower.includes('next to bed') || lower.includes('beside bed') || lower.includes('by bed') || lower.includes('side table'))) {
      const lampName = result.roomType === 'bedroom' ? 'Table Lamp' : 'Floor Lamp';
      const targetName = result.roomType === 'bedroom' ? 'Side Table' : 'Sofa';
      result.constraints.push({
        itemA: lampName,
        itemB: targetName,
        type: 'adjacent',
        distance: 0.6,
        description: `Place ${lampName} on/next to the ${targetName}`
      });
    }

    // Constraint 4: "rug in center" or "rug middle"
    if (lower.includes('rug') && (lower.includes('center') || lower.includes('middle') || lower.includes('midst'))) {
      result.constraints.push({
        itemA: 'Rug',
        itemB: 'Room Center',
        type: 'center',
        distance: 0,
        description: 'Position the Rug precisely in the center of the room'
      });
    }

    // Constraint 5: "desk facing wall"
    if (lower.includes('desk') && (lower.includes('facing wall') || lower.includes('against wall'))) {
      result.constraints.push({
        itemA: 'Desk',
        itemB: 'Wall',
        type: 'against_wall',
        distance: 0.1,
        description: 'Position Desk flat against the wall boundary'
      });
    }

    // Special check for Dining Chair counts in prompt
    const chairMatch = lower.match(/(?:(\d+|two|three|four)\s+)?dining chair/i);
    if (chairMatch) {
      let count = 1;
      if (chairMatch[1]) {
        const numWord = chairMatch[1].toLowerCase();
        if (numWord === 'two' || numWord === '2') count = 2;
        else if (numWord === 'three' || numWord === '3') count = 3;
        else if (numWord === 'four' || numWord === '4') count = 4;
      } else if (lower.includes('dining chairs')) {
        count = 2; // plural default
      }
      
      // Ensure we push that many Dining Chair items
      // First, filter out any existing ones to avoid double-adding
      result.items = result.items.filter(item => item !== 'Dining Chair');
      for (let i = 0; i < count; i++) {
        result.items.push('Dining Chair');
      }
    }

    // 8. Custom items specified by user (dynamic addition to basic items list)
    const possibleItems = [
      { names: ['dining table', 'dinning table', 'dinner table'], match: 'Dining Table' },
      { names: ['dining chair', 'dining chairs'], match: 'Dining Chair' },
      { names: ['bookshelf', 'bookcase', 'book shelf'], match: 'Bookcase' },
      { names: ['wardrobe', 'closet', 'cupboard'], match: 'Wardrobe' },
      { names: ['painting', 'artwork', 'wall art', 'frame'], match: 'Wall Painting' },
      { names: ['ceiling light', 'chandelier', 'pendant light', 'hanging lamp'], match: 'Ceiling Light' },
      { names: ['chair', 'armchair', 'recliner', 'desk chair'], match: 'Office Chair' },
      { names: ['plant', 'flowerpot', 'vase'], match: 'Plant' },
      { names: ['coffee table', 'center table'], match: 'Coffee Table' },
      { names: ['side table', 'nightstand'], match: 'Side Table' },
      { names: ['kitchen counter', 'modular counter', 'bar counter', 'countertop'], match: 'Modular Kitchen Counter' },
      { names: ['bar stool', 'bar stools', 'high stool', 'tall stool'], match: 'Bar Stool' },
      { names: ['sliding glass door', 'sliding door', 'glass door', 'patio door'], match: 'Sliding Glass Door' },
      { names: ['door', 'interior door', 'wood door'], match: 'Door' },
      { names: ['window', 'windows', 'glass window', 'parametric window'], match: 'Window' },
      { names: ['curtains', 'curtain', 'drapes', 'drapery', 'blinds'], match: 'Curtains' },
      { names: ['mirror', 'mirrors', 'vanity mirror', 'wall mirror'], match: 'Mirror' },
      { names: ['shelf', 'shelves', 'floating shelf', 'wall shelf'], match: 'Shelf' },
      { names: ['appliance', 'appliances', 'washing machine', 'washer', 'dryer', 'fridge', 'refrigerator'], match: 'Appliance' }
    ];

    possibleItems.forEach(pi => {
      const matchFound = pi.names.some(n => lower.includes(n));
      if (matchFound && !result.items.includes(pi.match)) {
        result.items.push(pi.match);
      }
    });

    // Semantic checks (validation check)
    // E.g., if bedroom doesn't have a bed, ask if they want a bed
    if (result.roomType === 'bedroom' && !result.items.includes('Bed')) {
      result.needsClarification = true;
      result.clarificationQuestion = "It looks like you're designing a bedroom but didn't mention a bed. Should we add a King Bed or a Queen Bed?";
    }

    // Ensure Sofa is present if Coffee Table or TV Unit opposite sofa is requested
    if (result.roomType === 'living room' && !result.items.includes('Sofa')) {
      result.items.unshift('Sofa');
    }

    return result;
  }
}

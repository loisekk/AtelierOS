/** ── Premium 2D palette (Reference A Reconstruction) ─────────────────────
 *  Single token source for the 2D reference-accurate office reconstruction.
 *  Strictly matched to AtelierOS Pixel 2d.png:
 *    · Rich, warm pixel-art wood, tile, and carpet tones
 *    · High-tech violet energy rotunda
 *    · Two-face extruded stone walls with warm sandstone coping
 *    · Lush exterior landscaping (deep greens, cobblestone, limestone)
 *    · Dark charcoal background (#201F2B) matching application shell */

export const P2 = {
  // Application background & exterior slate
  paper: '#201F2B',
  grid: 'rgba(255, 255, 255, 0.03)',
  frame: 'rgba(74, 56, 38, 0.40)',
  ink: '#3E2E20',
  inkSoft: 'rgba(62, 46, 32, 0.55)',

  // Exterior landscaping & courtyard
  exterior: {
    bg: '#201F2B',
    cobble: '#3B3733',
    cobbleAlt: '#44403B',
    cobbleJoint: '#262422',
    curb: '#6E645A',
    curbShadow: '#1A1816',
    stairTop: '#D8C9B0',
    stairSide: '#A6957C',
    stairBorder: '#4A3B2C',
    treeDark: '#1E3E1A',
    treeMid: '#306424',
    treeLight: '#52963A',
    treeHighlight: '#74BC4E',
    treeBorder: '#12260F',
    trunk: '#503826',
    trunkShadow: '#322318',
  },

  // Foundation & Corridor Floors
  floorBase: '#42352B',
  corridor: '#78685A',
  corridorJoint: '#5E5146',
  aoTop: 'rgba(24, 18, 12, 0.35)', // Inset ambient shadow where floor meets walls

  // Reference A Authentic Room Floor Tones
  rooms: {
    home_workspace: '#966D47', // Warm honey oak planks
    brain_chamber:  '#281738', // Deep high-tech violet dais
    showcase:        '#926943', // Warm parquet oak
    agent_space:     '#9E754E', // Studio warm planking
    command_hub:     '#665B54', // Slate command tiles
    office_floor:    '#966D47', // Office parquet
    knowledge_hub:   '#865E3A', // Rich library dark oak
    meeting_room:    '#7E5634', // Boardroom executive parquet
    ai_club:         '#604642', // Cozy lounge dark wood
    reception:       '#9E846A', // Sandstone foyer tile
  } as Record<string, string>,

  // Per-room floor material patterns
  materials: {
    wood: 'rgba(54, 34, 18, 0.38)',
    woodEdge: 'rgba(54, 34, 18, 0.52)',
    carpet: 'rgba(40, 24, 20, 0.32)',
    tile: 'rgba(48, 38, 30, 0.42)',
  },

  // Two-face extruded walls (sunlight from NW)
  walls: {
    top: '#B8A38B',
    side: '#6B5746',
    line: '#33261D',
    shadow: 'rgba(16, 12, 8, 0.55)',
    pillarTop: '#C8B49C',
  },

  // Furniture symbol tokens (if needed for fallback)
  fur: {
    wood: '#D8C4A4',
    woodFace: '#B49B78',
    fabric: '#C9A26B',
    fabricFace: '#A9865B',
    leaf: '#6B8E4E',
    leafDeep: '#577441',
    pot: '#A9714B',
    screen: '#2A2826',
    screenGlow: 'rgba(127, 216, 232, 0.75)',
    ink: 'rgba(62, 46, 32, 0.60)',
  },

  // CEO Brain rotunda energy platform
  brain: {
    dais: '#3B2158',
    daisRing: 'rgba(192, 132, 252, 0.55)',
    glow: 'rgba(216, 180, 254, 0.45)',
    spokes: 'rgba(168, 85, 247, 0.35)',
    core: '#A855F7',
  },

  // High-Resolution Room Plaques (Reference A Style)
  plaque: {
    bg: '#1C1815',
    border: '#D4AF37',
    title: '#FBD042',
    subtitle: '#C7BBAA',
  },

  // Live layers
  label: {
    bg: 0x1C1815,
    bgAlpha: 0.95,
    border: 0xD4AF37,
    borderAlpha: 1.0,
    fg: '#FBD042',
    sub: '#C7BBAA',
    accent: 0xD4AF37,
  },
  egress: 0xe2542c,
} as const;

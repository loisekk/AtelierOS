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
    stairBorder: '#9f8164ff',
    treeDark: '#1E3E1A',
    treeMid: '#306424',
    treeLight: '#52963A',
    treeHighlight: '#74BC4E',
    treeBorder: '#12260F',
    trunk: '#a97f5eff',
    trunkShadow: '#b79176ff',
  },

  // Foundation & Corridor Floors
  floorBase: '#7A5B42',
  corridor: '#B88A68',
  corridorJoint: '#8A6448',
  aoTop: 'rgba(24, 18, 12, 0.35)', // Inset ambient shadow where floor meets walls

  // Reference A Authentic Room Floor Tones
  rooms: {
    home_workspace: '#C8946E', // Warm golden honey oak planks
    brain_chamber: '#2E1C44',  // Deep high-tech indigo-violet dais
    showcase: '#BA8058',       // Warm parquet oak
    agent_space: '#BE865E',    // Studio warm planking
    command_hub: '#B88258',    // Slate command tiles
    office_floor: '#C28C64',   // Office parquet
    knowledge_hub: '#B67E54',  // Rich library warm oak
    meeting_room: '#C08860',   // Boardroom executive honey parquet
    ai_club: '#684848',        // Cozy wine/burgundy lounge carpet
    reception: '#DECBB1',      // Sandstone foyer tile
  } as Record<string, string>,

  // Per-room floor material patterns
  materials: {
    wood: 'rgba(54, 34, 18, 0.28)',
    woodEdge: 'rgba(54, 34, 18, 0.40)',
    carpet: 'rgba(40, 24, 20, 0.28)',
    tile: 'rgba(78, 58, 44, 0.35)',
  },

  // Two-face extruded walls & modular architecture (Reference sampled values)
  walls: {
    // Coping sandstone top
    top: '#EDCCAB',
    topHighlight: '#F6E2CD',
    topShadow: '#423223',
    topJoint: '#5A4535',

    // Vertical elevation face
    side: '#705A4D',
    sideDark: '#5E4C3E',
    sideHighlight: '#8A6E5C',
    mortar: '#402E24',
    baseboard: '#36261C',

    // Contours & outlines
    line: '#2A1D15',
    lineInner: '#402E24',

    // Shadows
    shadow: 'rgba(16, 12, 8, 0.55)',
    shadowSoft: 'rgba(16, 12, 8, 0.30)',
    ao: 'rgba(24, 18, 12, 0.40)',

    // Structural Pillars
    pillarTop: '#F6D9BB',
    pillarCapHighlight: '#FBF1E6',
    pillarCapShadow: '#6E513D',
    pillarShaft: '#705A4D',
    pillarShaftLight: '#856B5A',
    pillarShaftDark: '#503D32',
    pillarPlinth: '#3A2A1E',

    // Doorway frames & thresholds
    threshold: '#DECBB1',
    thresholdDark: '#B8A48B',
    thresholdJoint: '#8C755E',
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

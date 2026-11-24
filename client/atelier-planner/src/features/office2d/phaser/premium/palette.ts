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

  // Reference-sampled multi-shade pixel-art floor color ramps (AtelierOS Pixel 2d.png)
  floorRamps: {
    home_workspace: {
      base: '#C9956F',
      alt: '#C38F69',
      light: '#CF9C76',
      highlight: '#D7A580',
      shadow: '#BD8862',
      seam: '#A67554',
      deepSeam: '#84593E',
      grain: '#BE8964',
      knot: '#9D6D4D',
    },
    showcase: {
      base: '#C89471',
      alt: '#C18D6A',
      light: '#CF9B78',
      highlight: '#D7A481',
      shadow: '#BC8764',
      seam: '#A47353',
      deepSeam: '#82573D',
      grain: '#BD8865',
      knot: '#9A6B4C',
    },
    agent_space: {
      base: '#C69068',
      alt: '#BF8961',
      light: '#CD976F',
      highlight: '#D5A078',
      shadow: '#BA835C',
      seam: '#A16F4D',
      deepSeam: '#7F5438',
      grain: '#BB855E',
      knot: '#976747',
    },
    command_hub_wood: {
      base: '#C18F6C',
      alt: '#BA8865',
      light: '#C89673',
      highlight: '#D1A07D',
      shadow: '#B5825F',
      seam: '#9C6D4E',
      deepSeam: '#7B5239',
      grain: '#B68462',
      knot: '#936648',
    },
    command_hub_mat: {
      base: '#59474F',
      alt: '#53424A',
      light: '#624F58',
      highlight: '#8E7A7C',
      shadow: '#4C3B43',
      seam: '#3E2F36',
      deepSeam: '#2E2227',
      grain: '#5E4B54',
      knot: '#4E3E46',
    },
    office_floor: {
      base: '#C48F69',
      alt: '#BD8862',
      light: '#CB9670',
      highlight: '#D39F79',
      shadow: '#B7815C',
      seam: '#9F6E4D',
      deepSeam: '#7D5237',
      grain: '#B9845E',
      knot: '#956546',
    },
    knowledge_hub: {
      base: '#BF8C68',
      alt: '#B88561',
      light: '#C6936F',
      highlight: '#CF9D79',
      shadow: '#B27E5A',
      seam: '#996A4A',
      deepSeam: '#784F35',
      grain: '#B4815E',
      knot: '#8F6244',
    },
    meeting_room_wood: {
      base: '#C28D67',
      alt: '#BB8660',
      light: '#C9946E',
      highlight: '#D29E78',
      shadow: '#B57F5A',
      seam: '#9C6B4B',
      deepSeam: '#7B5036',
      grain: '#B7825D',
      knot: '#926344',
    },
    meeting_room_inlay: {
      base: '#95623C',
      alt: '#8E5C37',
      light: '#9E6B44',
      highlight: '#B98357',
      shadow: '#855533',
      seam: '#6F4324',
      deepSeam: '#4F2E16',
      grain: '#8A5935',
      knot: '#673D20',
    },
    ai_club: {
      base: '#644D49',
      alt: '#5E4844',
      light: '#6B544F',
      highlight: '#775F59',
      shadow: '#58433F',
      seam: '#483532',
      deepSeam: '#372624',
      grain: '#5B4542',
      knot: '#4C3936',
    },
    reception_wood: {
      base: '#BD906E',
      alt: '#B68967',
      light: '#C59876',
      highlight: '#D2A684',
      shadow: '#B08261',
      seam: '#976E51',
      deepSeam: '#77533B',
      grain: '#B28564',
      knot: '#8D654A',
    },
    reception_stone: {
      base: '#716362',
      alt: '#6B5D5C',
      light: '#7C6D6C',
      highlight: '#C8B29D',
      shadow: '#605353',
      seam: '#514544',
      deepSeam: '#3A302F',
      grain: '#756665',
      knot: '#594C4B',
    },
    corridor: {
      base: '#BC8B67',
      alt: '#B58460',
      light: '#C3926E',
      highlight: '#CE9E79',
      shadow: '#AF7D5A',
      seam: '#96694A',
      deepSeam: '#764F35',
      grain: '#B1805D',
      knot: '#8E6244',
    },
    brain_dais: {
      base: '#6B4362',
      alt: '#633D5B',
      light: '#754C6C',
      highlight: '#C89EC4',
      shadow: '#593552',
      seam: '#4E2D48',
      deepSeam: '#3E223D',
      grain: '#6E4565',
      knot: '#5D3956',
    },
    brain_outer_ring: {
      base: '#654B50',
      alt: '#5E454A',
      light: '#6E5358',
      highlight: '#96767B',
      shadow: '#533C41',
      seam: '#433034',
      deepSeam: '#312124',
      grain: '#60474C',
      knot: '#4E393D',
    },
  },

  // Two-face extruded walls & modular architecture (sampled from AtelierOS Pixel 2d-v1.png)
  walls: {
    // Coping sandstone top
    top: '#E8C49B',
    topHighlight: '#F7E5CA',
    topShadow: '#8B6B4F',
    topJoint: '#9A785A',

    // Vertical elevation face
    side: '#A58066',
    sideDark: '#82634F',
    sideHighlight: '#C9A483',
    mortar: '#5E4637',
    baseboard: '#443025',

    // South exterior plinth & recessed basement windows
    plinth: '#AF8460',
    plinthDark: '#835E42',
    plinthTrim: '#D7B084',
    windowGlass: '#38302D',
    windowFrame: '#22171C',

    // Contours & outlines
    line: '#1F1510',
    lineInner: '#4A3528',

    // Shadows
    shadow: 'rgba(16, 12, 8, 0.50)',
    shadowSoft: 'rgba(16, 12, 8, 0.26)',
    ao: 'rgba(24, 18, 12, 0.36)',

    // Structural Pillars
    pillarTop: '#F0CC9F',
    pillarCapHighlight: '#FFF3DA',
    pillarCapShadow: '#9B7558',
    pillarShaft: '#9A785F',
    pillarShaftLight: '#BA9476',
    pillarShaftDark: '#735543',
    pillarPlinth: '#4C3629',

    // Doorway frames & thresholds
    threshold: '#DECBB1',
    thresholdDark: '#A89077',
    thresholdJoint: '#7E6550',
  },

  // Wooden door components (sampled from AtelierOS Pixel 2d-v1.png)
  doors: {
    woodDark: '#371D13',
    woodShadow: '#68381A',
    woodMid: '#724222',
    woodLight: '#8E5732',
    woodHighlight: '#AE7248',
    archStone: '#C79B74',
    archStoneLight: '#EED0AA',
    iron: '#454148',
    brass: '#D8AD56',
    glassGlow: '#9FB86A',
    frameLine: '#1A110C',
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

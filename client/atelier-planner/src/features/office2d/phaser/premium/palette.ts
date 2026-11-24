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
  corridor: '#DDA074',
  corridorJoint: '#A4714C',
  aoTop: 'rgba(24, 18, 12, 0.28)',

  // Reference v1 Authentic Room Floor Tones (sampled from AtelierOS Pixel 2d-v1.png)
  rooms: {
    home_workspace: '#D09262',
    brain_chamber: '#4A2B56',
    showcase: '#D49664',
    agent_space: '#D19463',
    command_hub: '#D59766',
    office_floor: '#DDA06B',
    knowledge_hub: '#DFA06B',
    meeting_room: '#E19E60',
    ai_club: '#6C4B3B',
    reception: '#D19668',
  } as Record<string, string>,

  // Per-room floor material patterns
  materials: {
    wood: 'rgba(54, 34, 18, 0.28)',
    woodEdge: 'rgba(54, 34, 18, 0.40)',
    carpet: 'rgba(40, 24, 20, 0.28)',
    tile: 'rgba(78, 58, 44, 0.35)',
  },

  // Reference-sampled multi-shade pixel-art floor color ramps (AtelierOS Pixel 2d-v1.png)
  floorRamps: {
    home_workspace: {
      base: '#DC9E6C',
      alt: '#D69866',
      light: '#E4A876',
      highlight: '#ECB382',
      shadow: '#CE8F5E',
      seam: '#BC7F50',
      deepSeam: '#986039',
      grain: '#D39564',
      knot: '#B27648',
    },
    showcase: {
      base: '#DDA06D',
      alt: '#D79A67',
      light: '#E5AA77',
      highlight: '#EDB583',
      shadow: '#CF925F',
      seam: '#BC8151',
      deepSeam: '#976138',
      grain: '#D49664',
      knot: '#B3784A',
    },
    agent_space: {
      base: '#DA9C69',
      alt: '#D39562',
      light: '#E2A572',
      highlight: '#EBB17E',
      shadow: '#CC8D5B',
      seam: '#B97C4C',
      deepSeam: '#955E35',
      grain: '#D19260',
      knot: '#AF7446',
    },
    command_hub_wood: {
      base: '#DFA06A',
      alt: '#D89964',
      light: '#E7A974',
      highlight: '#EFB481',
      shadow: '#D0915D',
      seam: '#BC804E',
      deepSeam: '#976036',
      grain: '#D59661',
      knot: '#B37748',
    },
    command_hub_mat: {
      base: '#5E4952',
      alt: '#57434B',
      light: '#6D5660',
      highlight: '#967F85',
      shadow: '#4E3B43',
      seam: '#3E2E35',
      deepSeam: '#2B1F24',
      grain: '#644E57',
      knot: '#4A3840',
    },
    office_floor: {
      base: '#E1A46E',
      alt: '#DA9D67',
      light: '#E9AE78',
      highlight: '#F1B985',
      shadow: '#D39560',
      seam: '#BF8452',
      deepSeam: '#9A6439',
      grain: '#D79A65',
      knot: '#B57B4A',
    },
    knowledge_hub: {
      base: '#E3A46F',
      alt: '#DC9D68',
      light: '#EBAE79',
      highlight: '#F3B986',
      shadow: '#D49561',
      seam: '#C08352',
      deepSeam: '#9A6338',
      grain: '#D89964',
      knot: '#B67A49',
    },
    meeting_room_wood: {
      base: '#E5A366',
      alt: '#DE9C5F',
      light: '#EDAD70',
      highlight: '#F4B87D',
      shadow: '#D69458',
      seam: '#C18048',
      deepSeam: '#9B6030',
      grain: '#DA985B',
      knot: '#B67741',
    },
    meeting_room_inlay: {
      base: '#D68947',
      alt: '#CE8140',
      light: '#E09451',
      highlight: '#ECA361',
      shadow: '#C57838',
      seam: '#A96128',
      deepSeam: '#7D4216',
      grain: '#CC7F3E',
      knot: '#9F5924',
    },
    ai_club: {
      base: '#6C4B3B',
      alt: '#644536',
      light: '#765342',
      highlight: '#855E4B',
      shadow: '#5D4032',
      seam: '#4A3125',
      deepSeam: '#352219',
      grain: '#634435',
      knot: '#52372A',
    },
    reception_wood: {
      base: '#D69A6B',
      alt: '#CE9263',
      light: '#E0A475',
      highlight: '#E9B183',
      shadow: '#C68A5C',
      seam: '#AD7449',
      deepSeam: '#875632',
      grain: '#CA8E60',
      knot: '#A36C43',
    },
    reception_stone: {
      base: '#957C80',
      alt: '#8E7579',
      light: '#A38A8E',
      highlight: '#E4D2C1',
      shadow: '#826A6E',
      seam: '#6F585C',
      deepSeam: '#4C3B3E',
      grain: '#977E82',
      knot: '#7B6468',
    },
    corridor: {
      base: '#DDA074',
      alt: '#D4976B',
      light: '#E6AA7E',
      highlight: '#EFB78B',
      shadow: '#CD9065',
      seam: '#B2774F',
      deepSeam: '#8A5837',
      grain: '#D19468',
      knot: '#AA7048',
    },
    brain_dais: {
      base: '#7E478C',
      alt: '#754082',
      light: '#9154A0',
      highlight: '#E3B0EA',
      shadow: '#663673',
      seam: '#522A5E',
      deepSeam: '#42204D',
      grain: '#834A91',
      knot: '#6E3B7B',
    },
    brain_outer_ring: {
      base: '#634952',
      alt: '#5B434B',
      light: '#6F545E',
      highlight: '#A1818B',
      shadow: '#503A42',
      seam: '#3F2D34',
      deepSeam: '#2B1E23',
      grain: '#5E454E',
      knot: '#4B363D',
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

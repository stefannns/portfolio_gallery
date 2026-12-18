// Design notes and workbench media from the kitchen portfolio.
export const projectNotes={
  "evoforge": {
    "notes": [
      [
        "The strategy behind a run",
        "Do you build on what your beast already does well, or use its next evolution to address a weakness you spotted in the last fight? Each battle gives you a chance to rethink your strategy."
      ],
      [
        "Creature design",
        "The crab on the cover wears a stack of stone slabs as a shell. Its tiny red legs peek out underneath, giving a heavy, armored beast a playful silhouette."
      ]
    ]
  },
  "dead-on-paper": {
    "notes": [
      [
        "Design",
        "Five talisman weapons cover distinct combat roles: Flow, Cloud Pierce, Petal, Blast and Impact. Raised terraces and connected routes keep movement central, while rewards between waves let the player adapt their loadout."
      ],
      [
        "AI production and development tools",
        "I used AI tools for code and art direction, Tripo for custom enemies and the first-person arm, and Blender to prepare rigs and animation. Dev Studio and Fulu Studio let me tune combat, waves, materials and weapon effects against live previews. The game uses Three.js, TypeScript and Rapier."
      ]
    ],
    "gallery": [
      {
        "title": "Enemy characters",
        "caption": "I generated custom enemies with Tripo, then prepared their rigs and animation in Blender. These models show the lantern keeper and the teleporting Red Thread Executioner.",
        "images": [
          {
            "src": "./assets/details/dao-arena/lantern-keeper.webp",
            "title": "Lantern keeper",
            "caption": "I adjusted the sleeve rig and attached lantern so the prop stayed with the character during animation.",
            "alt": "Tripo-generated lantern keeper in pale robes with jade trim, holding a large red lantern.",
            "width": 1400,
            "height": 1700,
            "model": true
          },
          {
            "src": "./assets/details/dao-arena/red-thread-executioner.webp",
            "title": "Red Thread Executioner",
            "caption": "A Tripo-generated melee enemy with a hood, pale mask and execution saber. In the game, it dissolves away and reforms at a marked destination, giving the player a warning before it attacks.",
            "alt": "Hooded Red Thread Executioner model with a pale mask, red bindings and a broad execution saber.",
            "width": 1400,
            "height": 1700,
            "model": true
          }
        ]
      },
      {
        "title": "AI 3D and Rigging",
        "caption": "From a Tripo-generated first-person arm to a working talisman throw: I compared hand designs, refined the rig, and timed the fingers, release and recovery.",
        "images": [
          {
            "src": "./assets/details/dao-arena/jade-scholar-arm.webp",
            "title": "First-person arm",
            "caption": "I compared generated hand designs before choosing the Jade Scholar sleeve. The arm became part of the throwing rig, with the talisman placed between the fingers and timed to release from the hand.",
            "alt": "Generated first-person arm with a dark jade sleeve, cream cuff and open hand.",
            "width": 1400,
            "height": 1700,
            "model": true
          },
          {
            "src": "./assets/details/dao-arena/hand-rigging.webp",
            "title": "Throwing rig",
            "caption": "I used a joint-placement preview to review the finger, wrist and forearm anchors. The throw needed the fingers to open naturally, release the fulu from the right position, and recover without freezing.",
            "alt": "Joint-placement tool showing finger, wrist and forearm anchors on the generated first-person arm.",
            "width": 1905,
            "height": 895,
            "model": false
          }
        ]
      },
      {
        "title": "Five weapon identities",
        "images": [
          {
            "src": "./assets/details/dao-arena/five-fulu.webp",
            "title": "Five weapon identities",
            "caption": "Flow, Cloud Pierce, Petal, Blast and Impact each have a distinct combat role. Generated paper textures are combined with energy strands, trails and particles built in code.",
            "alt": "Five fulu designs with distinct purple, blue, green, red and gold energy effects.",
            "width": 1600,
            "height": 900,
            "model": false
          }
        ]
      },
      {
        "title": "Courtyard layout",
        "images": [
          {
            "src": "./assets/details/dao-arena/courtyard-layout.webp",
            "title": "Courtyard layout",
            "caption": "I tested the map with simple blocks before adding the architecture. The courtyard needed room to dash and jump, raised side platforms, and clear routes between different heights.",
            "alt": "Early palace arena blockout with simple platforms, raised terraces and open movement routes.",
            "width": 1707,
            "height": 960,
            "model": false
          }
        ]
      },
      {
        "title": "Shader studies",
        "images": [
          {
            "src": "./assets/details/dao-arena/shader-comparison.webp",
            "title": "Shader studies",
            "caption": "I built a comparison scene to test rendering styles on the same buildings and enemies, then chose Ink contours for the world and the player’s hand. Lighting, fog and contrast were tuned for readability.",
            "alt": "Shader comparison workspace testing rendering treatments on the same palace architecture and enemies.",
            "width": 1500,
            "height": 1080,
            "model": false
          }
        ]
      },
      {
        "title": "Fulu Studio",
        "images": [
          {
            "src": "./assets/details/dao-arena/fulu-studio.webp",
            "title": "Fulu Studio",
            "caption": "An early version of Fulu Studio, a tool I built to tune each weapon’s paper, ink and energy effects against a live 3D preview.",
            "alt": "Early Fulu Studio with a live 3D talisman preview and controls for paper, ink and energy effects.",
            "width": 1440,
            "height": 960,
            "model": false
          }
        ]
      },
      {
        "title": "Wave editor",
        "images": [
          {
            "src": "./assets/details/dao-arena/wave-editor.webp",
            "title": "Wave editor",
            "caption": "I built Dev Studio to adjust enemy sets, wave progression, stats, scene placement and visual settings without needing a code change for every tweak. The wave editor keeps the arena visible while I work.",
            "alt": "Custom Dev Studio wave editor showing enemy composition and progression controls beside the playable arena.",
            "width": 1600,
            "height": 798,
            "model": false
          }
        ]
      }
    ]
  },
  "seed-squad": {
    "notes": [
      [
        "Design",
        "Garden space is limited, so every seed is a trade-off. Mix fighters, tanks, ranged attackers and support, then shape your defense with growth timing, branching upgrades and wave augments."
      ],
      [
        "Character pipeline",
        "I built a character-generation pipeline that produces a new character in under 4 minutes. It connects AI-generated artwork and animation with transparent sprite sheets and consistent sizing for Phaser, helping me expand the cast while keeping its visual style consistent."
      ]
    ],
    "gallery": [
      {
        "title": "Level editor",
        "images": [
          {
            "src": "./assets/details/seed-squad/level-editor.jpg",
            "title": "Level editor",
            "caption": "I built a map editor to arrange clearable grass, permanent rocks and special soil, then check how players can open space for their garden.",
            "alt": "Seed Squad level editor showing a garden map, terrain placement tools, and a selected two-by-two rock with position and size controls.",
            "width": 1707,
            "height": 960,
            "model": false
          }
        ]
      },
      {
        "title": "Character sets",
        "images": [
          {
            "src": "./assets/details/seed-squad/character-library.jpg",
            "title": "Character sets",
            "caption": "Portraits, planted forms and combat animations share one character library, with playback and frame-by-frame checks to keep each kit consistent.",
            "alt": "The 14-seed character roster beside Orange’s attack animation preview, frame controls, and gameplay stats in the content library.",
            "width": 1707,
            "height": 960,
            "model": false
          }
        ]
      },
      {
        "title": "World layouts",
        "images": [
          {
            "src": "./assets/details/seed-squad/world-layouts.jpg",
            "title": "World layouts",
            "caption": "Coral Cove’s five maps use two lawns, permanent obstacles and special soil to vary expansion choices around a winding enemy route.",
            "alt": "Five Coral Cove level layouts side by side, showing two lawns, winding enemy routes, rocks, grass and special soil.",
            "width": 1707,
            "height": 960,
            "model": false
          }
        ]
      },
      {
        "title": "Wave planning",
        "images": [
          {
            "src": "./assets/details/seed-squad/wave-planning.jpg",
            "title": "Wave planning",
            "caption": "I pair each layout with authored enemy waves, starting resources and terrain bonuses, so the challenge develops through both space and pacing.",
            "alt": "Sunny Orchard level six planning view with its terrain diagram, starting resources, and all nine authored enemy waves.",
            "width": 1707,
            "height": 960,
            "model": false
          }
        ]
      },
      {
        "title": "Upgrade branches",
        "images": [
          {
            "src": "./assets/details/seed-squad/upgrade-branches.jpg",
            "title": "Upgrade branches",
            "caption": "Two upgrade branches for each seed support different builds, from faster attacks and longer range to team protection and healing.",
            "alt": "Seed upgrade branches comparing tier-three and tier-four choices for Orange, Durian, Corn, Chili and other characters.",
            "width": 1707,
            "height": 960,
            "model": false
          }
        ]
      }
    ]
  },
  "h3-otome": {
    "notes": [
      [
        "Design",
        "The design centers on meaningful choices, narrative pacing, and keeping a character recognizable from scene to scene."
      ],
      [
        "Real-time story scenes",
        "I integrated Reactor AI’s FastH3 API with a scene queue: while one clip plays, the next prepares in the background. Character references and the previous clip’s final frame help maintain continuity."
      ]
    ],
    "workflow": {
      "title": "AI workflow",
      "src": "./assets/details/workflows/otome-story-engine.html",
      "query": "?present=1&theme=light"
    },
    "links": [
      [
        "View the story engine source",
        "https://github.com/stefannns/lian-yu-h3"
      ]
    ]
  },
  "smarttester": {
    "notes": [
      [
        "Design",
        "The local recorder captures footage, commentary and inputs, then uploads them to the online analysis and review workspace. A shared timeline and clickable evidence let designers inspect what happened before deciding what to change."
      ],
      [
        "AI workflow",
        "Local code prepares scenes and short audio windows. Gemini transcribes, reviews sampled video, can request closer visual detail, then consolidates the report. Artifact IDs, source ranges and timestamps are checked before findings are saved."
      ]
    ],
    "workflow": {
      "title": "Full API map",
      "src": "./assets/details/workflows/smarttester-api-map.html",
      "query": "?theme=light"
    },
    "links": [
      [
        "Explore the recording and analysis workflow",
        "https://smarttester.vercel.app/how-it-works#workflow"
      ]
    ]
  },
  "recurve": {
    "notes": [
      [
        "Design",
        "Arrows make the flight path readable. Puzzles ask the player to use that reversing trajectory to repair the environment and move forward."
      ],
      [
        "Development",
        "A mechanic-led exploration inspired by Tenet, developed through different uses of the same reversing shot."
      ]
    ]
  },
  "assassin": {
    "notes": [
      [
        "Design",
        "Two modes share one musical rhythm, moving between third-person running and first-person ranged attacks."
      ],
      [
        "Development",
        "The experience brings together level construction, musical timing, and readable feedback."
      ]
    ],
    "links": [
      [
        "Watch level 2",
        "https://recrjycnqclmqvbcryya.supabase.co/storage/v1/object/public/reels/assassin-l2.mp4"
      ]
    ]
  },
  "niflheim": {
    "notes": [
      [
        "Design",
        "Atmosphere and reaction time meet in the transition between two versions of the same environment."
      ],
      [
        "Development",
        "An interactive adaptation of the Dragon Raja scene in which a Maybach escapes Niflheim."
      ]
    ]
  },
  "toad-defense": {
    "notes": [
      [
        "Design",
        "Distinct tower roles, a rerollable shop, merging, and random buffs connect combat choices to progression."
      ],
      [
        "Development",
        "A solo project exploring a complete tower-defense system, character attacks, traits, and authored enemy waves."
      ]
    ]
  },
  "a-bot-can-do-better": {
    "notes": [
      [
        "Design",
        "A short drawing challenge sets up the anticipation and surprise of the bot’s response."
      ],
      [
        "Development",
        "Gemini interprets the drawing and generates the roast. The player’s own work becomes the material for the joke."
      ]
    ]
  },
  "skybridge-siege": {
    "notes": [
      [
        "The duel",
        "On the castle bridge, hand gestures let you cast a fireball or raise a shield. You can also dodge the Hex Warden’s incoming attacks."
      ],
      [
        "AI animation",
        "I used MiniMax H3 to create the character and spell animations in Skybridge Siege."
      ]
    ]
  },
  "pixel-racer": {
    "notes": [
      [
        "Design",
        "A road-detection neural network analyzes each video frame in real time and maps the road into 3D space to position the car. A separate system estimates the scene’s lighting and applies matching light and shadow to the car. Steering responds immediately because the car is rendered over the video, rather than generated with it."
      ],
      [
        "One day, and what comes next",
        "Road detection and lighting are still rough in this one-day prototype. I also tried live MiniMax FastH3 streaming, but it drifted after about 15 seconds because of the single-segment length. If live generation becomes fast and consistent enough, it could support infinite custom maps generated in real time."
      ]
    ]
  },
  "birdwatcher": {
    "notes": [
      [
        "Playing as a bird",
        "Watch a Cooper’s hawk perched above a wooded lake, then take flight over the same clearing. The perspective changes from watching the bird to steering it."
      ],
      [
        "Prototype",
        "Birdwatcher is a work in progress. I used 6.2 Astra for the 3D models and the Three.js code."
      ]
    ],
    "gallery": [
      {
        "title": "Perched by the lake",
        "images": [
          {
            "src": "./assets/details/birdwatcher/perch.webp",
            "title": "Perched by the lake",
            "alt": "A Cooper’s hawk sits on a branch above the lake, with a nearby dove marked in the clearing."
          }
        ]
      },
      {
        "title": "In flight",
        "images": [
          {
            "src": "./assets/details/birdwatcher/flight.webp",
            "title": "In flight",
            "alt": "A Cooper’s hawk spreads its wings over a wooded clearing as the player follows from behind."
          }
        ]
      }
    ]
  }
};

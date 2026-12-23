/*! Bundled font license: Amatic SC Bold
Copyright 2015 The Amatic SC Project Authors (https://github.com/googlefonts/AmaticSC)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.

*/
import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

/* Original animal puzzle. All geometry, state, rendering and styles live here.
 * State: pieces {id,rotation,x,y}; null x/y means tray. A drag never mutates
 * pieces until a valid pointerup, so cancellation and invalid moves are atomic.
 * Every accepted edit snapshots history. Victory is derived from placements.
 * Hints solve the remaining exact-cover problem with existing pieces fixed.
 * Layout: safe shell -> independent board, separate paged tray, compact controls.
 */
// MODEL_BEGIN — pure packing and collision model. BigInt supports boards over 31 cells.
const SHAPES = {
  line2: [[0, 0], [1, 0]],
  line3: [[0, 0], [1, 0], [2, 0]],
  line4: [[0, 0], [1, 0], [2, 0], [3, 0]],
  elbow3: [[0, 0], [0, 1], [1, 1]],
  elbow4: [[0, 0], [0, 1], [0, 2], [1, 2]],
  square: [[0, 0], [1, 0], [0, 1], [1, 1]],
  bend: [[1, 0], [2, 0], [0, 1], [1, 1]]
};
const LEVELS = [{
  "cols": 8,
  "rows": 8,
  "animals": [["line3", "dog", 0], ["elbow3", "cat", 0], ["square", "cat", 0], ["line4", "cat", 0], ["elbow4", "cat", 2], ["line2", "cat", 0], ["line4", "cat", 1], ["elbow4", "cat", 0], ["square", "cat", 0], ["bend", "cat", 2], ["line4", "cat", 1], ["elbow4", "cat", 1], ["square", "cat", 0], ["bend", "cat", 0], ["line4", "cat", 0], ["elbow4", "cat", 3], ["square", "cat", 0]],
  "starter": [{
    "id": 6,
    "rotation": 1,
    "x": 5,
    "y": 2
  }, {
    "id": 7,
    "rotation": 2,
    "x": 5,
    "y": 1
  }, {
    "id": 8,
    "rotation": 0,
    "x": 2,
    "y": 5
  }, {
    "id": 9,
    "rotation": 1,
    "x": 3,
    "y": 1
  }, {
    "id": 10,
    "rotation": 1,
    "x": 7,
    "y": 0
  }, {
    "id": 11,
    "rotation": 1,
    "x": 4,
    "y": 0
  }, {
    "id": 12,
    "rotation": 0,
    "x": 0,
    "y": 4
  }, {
    "id": 13,
    "rotation": 0,
    "x": 0,
    "y": 2
  }, {
    "id": 14,
    "rotation": 0,
    "x": 0,
    "y": 0
  }, {
    "id": 15,
    "rotation": 1,
    "x": 0,
    "y": 1
  }, {
    "id": 16,
    "rotation": 0,
    "x": 2,
    "y": 3
  }],
  "solution": [{
    "id": 0,
    "rotation": 0,
    "x": 5,
    "y": 7
  }, {
    "id": 1,
    "rotation": 1,
    "x": 0,
    "y": 6
  }, {
    "id": 2,
    "rotation": 0,
    "x": 6,
    "y": 5
  }, {
    "id": 3,
    "rotation": 0,
    "x": 1,
    "y": 7
  }, {
    "id": 4,
    "rotation": 0,
    "x": 4,
    "y": 4
  }, {
    "id": 5,
    "rotation": 0,
    "x": 6,
    "y": 4
  }, {
    "id": 6,
    "rotation": 1,
    "x": 5,
    "y": 2
  }, {
    "id": 7,
    "rotation": 2,
    "x": 5,
    "y": 1
  }, {
    "id": 8,
    "rotation": 0,
    "x": 2,
    "y": 5
  }, {
    "id": 9,
    "rotation": 1,
    "x": 3,
    "y": 1
  }, {
    "id": 10,
    "rotation": 1,
    "x": 7,
    "y": 0
  }, {
    "id": 11,
    "rotation": 1,
    "x": 4,
    "y": 0
  }, {
    "id": 12,
    "rotation": 0,
    "x": 0,
    "y": 4
  }, {
    "id": 13,
    "rotation": 0,
    "x": 0,
    "y": 2
  }, {
    "id": 14,
    "rotation": 0,
    "x": 0,
    "y": 0
  }, {
    "id": 15,
    "rotation": 1,
    "x": 0,
    "y": 1
  }, {
    "id": 16,
    "rotation": 0,
    "x": 2,
    "y": 3
  }]
}, {
  "cols": 8,
  "rows": 8,
  "animals": [["elbow4", "cat", 0], ["square", "cat", 0], ["line4", "cat", 0], ["bend", "cat", 0], ["elbow3", "cat", 1], ["line3", "dog", 0], ["line4", "cat", 0], ["square", "cat", 0], ["line2", "cat", 0], ["line4", "cat", 1], ["elbow4", "cat", 0], ["square", "cat", 0], ["bend", "cat", 2], ["line4", "cat", 1], ["elbow4", "cat", 1], ["square", "cat", 0], ["bend", "cat", 0]],
  "starter": [{
    "id": 9,
    "rotation": 1,
    "x": 2,
    "y": 3
  }, {
    "id": 10,
    "rotation": 1,
    "x": 0,
    "y": 1
  }, {
    "id": 11,
    "rotation": 0,
    "x": 0,
    "y": 4
  }, {
    "id": 12,
    "rotation": 0,
    "x": 0,
    "y": 2
  }, {
    "id": 13,
    "rotation": 0,
    "x": 0,
    "y": 0
  }, {
    "id": 14,
    "rotation": 3,
    "x": 3,
    "y": 1
  }, {
    "id": 15,
    "rotation": 0,
    "x": 3,
    "y": 3
  }, {
    "id": 16,
    "rotation": 0,
    "x": 3,
    "y": 0
  }],
  "solution": [{
    "id": 0,
    "rotation": 0,
    "x": 6,
    "y": 5
  }, {
    "id": 1,
    "rotation": 0,
    "x": 6,
    "y": 0
  }, {
    "id": 2,
    "rotation": 1,
    "x": 7,
    "y": 3
  }, {
    "id": 3,
    "rotation": 0,
    "x": 5,
    "y": 2
  }, {
    "id": 4,
    "rotation": 1,
    "x": 5,
    "y": 4
  }, {
    "id": 5,
    "rotation": 0,
    "x": 3,
    "y": 6
  }, {
    "id": 6,
    "rotation": 0,
    "x": 2,
    "y": 7
  }, {
    "id": 7,
    "rotation": 0,
    "x": 0,
    "y": 6
  }, {
    "id": 8,
    "rotation": 0,
    "x": 3,
    "y": 5
  }, {
    "id": 9,
    "rotation": 1,
    "x": 2,
    "y": 3
  }, {
    "id": 10,
    "rotation": 1,
    "x": 0,
    "y": 1
  }, {
    "id": 11,
    "rotation": 0,
    "x": 0,
    "y": 4
  }, {
    "id": 12,
    "rotation": 0,
    "x": 0,
    "y": 2
  }, {
    "id": 13,
    "rotation": 0,
    "x": 0,
    "y": 0
  }, {
    "id": 14,
    "rotation": 3,
    "x": 3,
    "y": 1
  }, {
    "id": 15,
    "rotation": 0,
    "x": 3,
    "y": 3
  }, {
    "id": 16,
    "rotation": 0,
    "x": 3,
    "y": 0
  }]
}, {
  "cols": 8,
  "rows": 8,
  "animals": [["elbow4", "cat", 0], ["bend", "cat", 0], ["square", "cat", 0], ["line4", "cat", 0], ["elbow4", "cat", 2], ["bend", "cat", 2], ["square", "cat", 0], ["line4", "cat", 0], ["elbow3", "cat", 1], ["line3", "dog", 0], ["elbow3", "cat", 3], ["line3", "dog", 0], ["line4", "cat", 1], ["elbow4", "cat", 0], ["square", "cat", 0], ["bend", "cat", 2], ["line4", "cat", 1]],
  "starter": [{
    "id": 12,
    "rotation": 1,
    "x": 0,
    "y": 1
  }, {
    "id": 13,
    "rotation": 3,
    "x": 0,
    "y": 6
  }, {
    "id": 14,
    "rotation": 0,
    "x": 0,
    "y": 5
  }, {
    "id": 15,
    "rotation": 1,
    "x": 1,
    "y": 3
  }, {
    "id": 16,
    "rotation": 1,
    "x": 3,
    "y": 4
  }],
  "solution": [{
    "id": 0,
    "rotation": 0,
    "x": 6,
    "y": 5
  }, {
    "id": 1,
    "rotation": 0,
    "x": 5,
    "y": 0
  }, {
    "id": 2,
    "rotation": 0,
    "x": 5,
    "y": 3
  }, {
    "id": 3,
    "rotation": 1,
    "x": 7,
    "y": 3
  }, {
    "id": 4,
    "rotation": 3,
    "x": 5,
    "y": 1
  }, {
    "id": 5,
    "rotation": 0,
    "x": 3,
    "y": 0
  }, {
    "id": 6,
    "rotation": 0,
    "x": 4,
    "y": 6
  }, {
    "id": 7,
    "rotation": 0,
    "x": 0,
    "y": 0
  }, {
    "id": 8,
    "rotation": 0,
    "x": 4,
    "y": 4
  }, {
    "id": 9,
    "rotation": 0,
    "x": 2,
    "y": 2
  }, {
    "id": 10,
    "rotation": 1,
    "x": 1,
    "y": 1
  }, {
    "id": 11,
    "rotation": 0,
    "x": 2,
    "y": 3
  }, {
    "id": 12,
    "rotation": 1,
    "x": 0,
    "y": 1
  }, {
    "id": 13,
    "rotation": 3,
    "x": 0,
    "y": 6
  }, {
    "id": 14,
    "rotation": 0,
    "x": 0,
    "y": 5
  }, {
    "id": 15,
    "rotation": 1,
    "x": 1,
    "y": 3
  }, {
    "id": 16,
    "rotation": 1,
    "x": 3,
    "y": 4
  }]
}, {
  "cols": 8,
  "rows": 8,
  "animals": [["line4", "cat", 0], ["elbow4", "cat", 0], ["square", "cat", 0], ["bend", "cat", 0], ["line4", "cat", 0], ["elbow4", "cat", 2], ["square", "cat", 0], ["bend", "cat", 2], ["line4", "cat", 0], ["elbow4", "cat", 1], ["line3", "dog", 0], ["line3", "dog", 0], ["line2", "cat", 0], ["line4", "cat", 1], ["elbow4", "cat", 0], ["square", "cat", 0], ["bend", "cat", 2]],
  "starter": [],
  "solution": [{
    "id": 0,
    "rotation": 0,
    "x": 4,
    "y": 7
  }, {
    "id": 1,
    "rotation": 0,
    "x": 0,
    "y": 5
  }, {
    "id": 2,
    "rotation": 0,
    "x": 2,
    "y": 6
  }, {
    "id": 3,
    "rotation": 1,
    "x": 6,
    "y": 4
  }, {
    "id": 4,
    "rotation": 1,
    "x": 1,
    "y": 3
  }, {
    "id": 5,
    "rotation": 2,
    "x": 0,
    "y": 0
  }, {
    "id": 6,
    "rotation": 0,
    "x": 5,
    "y": 1
  }, {
    "id": 7,
    "rotation": 1,
    "x": 3,
    "y": 4
  }, {
    "id": 8,
    "rotation": 1,
    "x": 0,
    "y": 1
  }, {
    "id": 9,
    "rotation": 0,
    "x": 5,
    "y": 4
  }, {
    "id": 10,
    "rotation": 0,
    "x": 5,
    "y": 0
  }, {
    "id": 11,
    "rotation": 1,
    "x": 2,
    "y": 0
  }, {
    "id": 12,
    "rotation": 1,
    "x": 2,
    "y": 4
  }, {
    "id": 13,
    "rotation": 1,
    "x": 7,
    "y": 1
  }, {
    "id": 14,
    "rotation": 1,
    "x": 4,
    "y": 3
  }, {
    "id": 15,
    "rotation": 0,
    "x": 3,
    "y": 0
  }, {
    "id": 16,
    "rotation": 0,
    "x": 2,
    "y": 2
  }]
}];
const PALETTE = [['#cf965f', '#a26840', '#f6dfba'], ['#f6e3be', '#c89c63', '#fff1da'], ['#aeb6a6', '#73836f', '#e0e4d5'], ['#d6ab9d', '#a17568', '#f4dbcc'], ['#c5bdcf', '#92859f', '#eee6ed'], ['#cfb983', '#a38a54', '#f5e6bf']];
function cellsFor(shape, rotation = 0) {
  let c = SHAPES[shape].map(p => [...p]);
  for (let r = 0; r < rotation % 4; r++) {
    c = c.map(([x, y]) => [-y, x]);
    const mx = Math.min(...c.map(p => p[0])),
      my = Math.min(...c.map(p => p[1]));
    c = c.map(([x, y]) => [x - mx, y - my]);
  }
  return c;
}
function dimensions(c) {
  return {
    w: Math.max(...c.map(p => p[0])) + 1,
    h: Math.max(...c.map(p => p[1])) + 1
  };
}
function freshPieces(level) {
  return level.animals.map(([shape, kind, rotation], id) => ({
    id,
    shape,
    kind,
    rotation,
    x: null,
    y: null,
    ...level.starter?.find(p => p.id === id)
  }));
}
function pieceMask(level, piece) {
  let mask = 0n;
  for (const [dx, dy] of cellsFor(piece.shape, piece.rotation)) {
    const x = piece.x + dx,
      y = piece.y + dy;
    if (x < 0 || y < 0 || x >= level.cols || y >= level.rows) return -1n;
    mask |= 1n << BigInt(y * level.cols + x);
  }
  return mask;
}
function canPlace(level, pieces, piece) {
  const mask = pieceMask(level, piece);
  return mask !== -1n && !pieces.some(p => p.id !== piece.id && p.x !== null && (mask & pieceMask(level, p)) !== 0n);
}
function turnPlacement(level, pieces, piece) {
  const turned = {
    ...piece,
    rotation: (piece.rotation + 1) % 4
  };
  if (piece.x === null) return {
    pose: turned,
    reason: null,
    preview: null
  };
  const before = dimensions(cellsFor(piece.shape, piece.rotation));
  const after = dimensions(cellsFor(piece.shape, turned.rotation));
  if (after.w > level.cols || after.h > level.rows) return {
    pose: null,
    reason: 'rotationSpace',
    preview: null
  };
  // Rotate about the bounding-box centre. A half-cell offset cannot stay exactly
  // centred on an integer grid: try both equally close snaps. Ties favour the
  // old origin, preventing cumulative drift across four unobstructed turns.
  const ideal = {
    x: piece.x + (before.w - after.w) / 2,
    y: piece.y + (before.h - after.h) / 2
  };
  const clamp = (v, max) => Math.max(0, Math.min(max, v)),
    seen = new Set(),
    anchors = [];
  const add = (list, x, y) => {
    const key = x + ',' + y;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({
      ...turned,
      x,
      y
    });
  };
  for (const x of [Math.floor(ideal.x), Math.ceil(ideal.x)]) for (const y of [Math.floor(ideal.y), Math.ceil(ideal.y)]) add(anchors, clamp(x, level.cols - after.w), clamp(y, level.rows - after.h));
  const distance = (p, origin) => (p.x - origin.x) ** 2 + (p.y - origin.y) ** 2;
  const rank = (a, b) => distance(a, ideal) - distance(b, ideal) || distance(a, piece) - distance(b, piece) || a.y - b.y || a.x - b.x;
  anchors.sort(rank);
  let pose = anchors.find(p => canPlace(level, pieces, p));
  if (pose) return {
    pose,
    reason: null,
    preview: null
  };
  // A local one-cell nudge can clear a neighbour after an inward edge correction.
  // Never move another animal or search distant positions across the board.
  const nearby = [];
  for (const a of anchors) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const x = a.x + dx,
      y = a.y + dy;
    if (x >= 0 && y >= 0 && x + after.w <= level.cols && y + after.h <= level.rows) add(nearby, x, y);
  }
  pose = nearby.sort(rank).find(p => canPlace(level, pieces, p));
  return pose ? {
    pose,
    reason: null,
    preview: null
  } : {
    pose: null,
    reason: 'rotationBlocked',
    preview: anchors[0]
  };
}
const placementCache = new Map();
function placements(level, shape) {
  const key = `${level.cols}x${level.rows}:${shape}`;
  if (placementCache.has(key)) return placementCache.get(key);
  const out = [],
    seen = new Set();
  for (let r = 0; r < 4; r++) {
    const cells = cellsFor(shape, r),
      key2 = cells.map(c => c.join(',')).sort().join(';');
    if (seen.has(key2)) continue;
    seen.add(key2);
    const {
      w,
      h
    } = dimensions(cells);
    for (let y = level.rows - h; y >= 0; y--) for (let x = 0; x <= level.cols - w; x++) {
      const pose = {
        shape,
        rotation: r,
        x,
        y
      };
      out.push({
        pose,
        mask: pieceMask(level, pose)
      });
    }
  }
  placementCache.set(key, out);
  return out;
}
function solve(level, pieces, budget = 18000) {
  solve.limited = false;
  let occupied = 0n;
  const fixed = {},
    remaining = [];
  let area = 0;
  for (const p of pieces) {
    area += SHAPES[p.shape].length;
    if (p.x === null) {
      remaining.push(p);
      continue;
    }
    const mask = pieceMask(level, p);
    if (mask < 0n || (mask & occupied) !== 0n) return null;
    occupied |= mask;
    fixed[p.id] = p;
  }
  if (area > level.cols * level.rows) return null;
  // A verified witness is immediate for the entry state and moves matching it.
  // Every fixed piece is retained and collision-checked before using this path.
  if (level.solution) {
    const known = pieces.map(p => p.x === null ? {
      ...p,
      ...level.solution.find(q => q.id === p.id)
    } : p);
    if (known.every(p => p.x !== null && canPlace(level, known, p))) return Object.fromEntries(known.map(p => [p.id, p]));
  }
  const exact = area === level.cols * level.rows,
    options = {};
  for (const p of remaining) options[p.id] = placements(level, p.shape).filter(o => (o.mask & occupied) === 0n).map(o => ({
    mask: o.mask,
    pose: {
      ...p,
      ...o.pose
    }
  }));
  // Equivalent shapes are interchangeable. Index legal placements by cell so a
  // larger board never scans every placement for every empty cell on each node.
  const byCell = {};
  for (const p of remaining) {
    byCell[p.id] = Array.from({
      length: level.cols * level.rows
    }, () => []);
    for (const op of options[p.id]) for (const [dx, dy] of cellsFor(op.pose.shape, op.pose.rotation)) byCell[p.id][(op.pose.y + dy) * level.cols + op.pose.x + dx].push(op);
  }
  const dead = new Set(),
    started = Date.now();
  let nodes = 0;
  function search(mask, ids, answer) {
    if (!ids.length) return answer;
    if (++nodes > budget || nodes % 64 === 0 && Date.now() - started > 160) {
      solve.limited = true;
      return null;
    }
    const key = mask + ':' + ids.map(id => pieces.find(p => p.id === id).shape).sort().join(',');
    if (dead.has(key)) return null;
    let best = null;
    const shapes = new Set(),
      unique = ids.filter(id => {
        const shape = options[id][0]?.pose.shape;
        if (shapes.has(shape)) return false;
        shapes.add(shape);
        return true;
      });
    if (exact) {
      for (let c = level.cols * level.rows - 1; c >= 0; c--) {
        const bit = 1n << BigInt(c);
        if ((mask & bit) !== 0n) continue;
        const choices = [];
        for (const id of unique) for (const op of byCell[id][c]) if ((op.mask & mask) === 0n) choices.push(op);
        if (!choices.length) {
          dead.add(key);
          return null;
        }
        if (best === null || choices.length < best.length) best = choices;
      }
    } else {
      for (const id of ids) {
        const choices = options[id].filter(op => (op.mask & mask) === 0n);
        if (!choices.length) {
          dead.add(key);
          return null;
        }
        if (best === null || choices.length < best.length) best = choices;
      }
    }
    for (const op of best || []) {
      const out = search(mask | op.mask, ids.filter(id => id !== op.pose.id), {
        ...answer,
        [op.pose.id]: op.pose
      });
      if (out) return out;
      if (solve.limited) return null;
    }
    dead.add(key);
    return null;
  }
  return search(occupied, remaining.map(p => p.id), fixed);
}
function getHint(level, pieces, selected) {
  const solution = solve(level, pieces);
  if (solution) {
    const p = pieces.find(p => p.id === selected && p.x === null) || pieces.find(p => p.x === null);
    return p ? {
      pose: solution[p.id],
      blocked: null
    } : {
      pose: null,
      blocked: null
    };
  }
  if (solve.limited) return {
    pose: null,
    blocked: -1
  };
  for (const p of [...pieces].reverse().filter(p => p.x !== null)) {
    if (solve(level, pieces.map(q => q.id === p.id ? {
      ...q,
      x: null,
      y: null
    } : q), 5000)) return {
      pose: null,
      blocked: p.id
    };
    if (solve.limited) return {
      pose: null,
      blocked: -1
    };
  }
  return {
    pose: null,
    blocked: -1
  };
}
// MODEL_END

if (window.SFX) window.SFX.register({
  // Interaction: buttons and selection; original soft felt tap.
  tap: './assets/sfx_felt_tap.mp3',
  // Interaction: valid clockwise turn; original rounded wooden tick pair.
  rotate: './assets/sfx_wood_turn.mp3',
  // Interaction: valid placement; original soft cushion plop.
  place: './assets/sfx_cushion_place.mp3',
  // Result: everyone falls asleep; original warm celesta three-note cadence.
  win: './assets/sfx_sleep_win.mp3'
});
function sound(key, once = false) {
  try {
    if (window.SFX) window.SFX[once ? 'playOnce' : 'play'](key);
  } catch (_) {/* silent fallback */}
}

// The continuous silhouette is constructed from exposed cell edges. Rounded
// corners do not change hit cells; ears, paws and tails remain INSIDE them.
function silhouette(cells) {
  const has = (x, y) => cells.some(c => c[0] === x && c[1] === y),
    edges = [];
  cells.forEach(([x, y]) => {
    if (!has(x, y - 1)) edges.push([[x, y], [x + 1, y]]);
    if (!has(x + 1, y)) edges.push([[x + 1, y], [x + 1, y + 1]]);
    if (!has(x, y + 1)) edges.push([[x + 1, y + 1], [x, y + 1]]);
    if (!has(x - 1, y)) edges.push([[x, y + 1], [x, y]]);
  });
  const pts = [edges[0][0]];
  let end = edges[0][1];
  edges.splice(0, 1);
  while (edges.length) {
    pts.push(end);
    const i = edges.findIndex(e => e[0][0] === end[0] && e[0][1] === end[1]);
    if (i < 0) break;
    end = edges.splice(i, 1)[0][1];
  }
  const corners = pts.filter((v, i) => {
    const a = pts[(i + pts.length - 1) % pts.length],
      b = pts[(i + 1) % pts.length];
    return (v[0] - a[0]) * (b[1] - v[1]) !== (v[1] - a[1]) * (b[0] - v[0]);
  });
  const round = 0.19,
    parts = [];
  corners.forEach((v, i) => {
    const a = corners[(i + corners.length - 1) % corners.length],
      b = corners[(i + 1) % corners.length];
    const al = Math.hypot(a[0] - v[0], a[1] - v[1]),
      bl = Math.hypot(b[0] - v[0], b[1] - v[1]);
    const from = [v[0] + (a[0] - v[0]) * round / al, v[1] + (a[1] - v[1]) * round / al],
      to = [v[0] + (b[0] - v[0]) * round / bl, v[1] + (b[1] - v[1]) * round / bl];
    parts.push(`${i ? 'L' : 'M'}${from.join(' ')} Q${v.join(' ')} ${to.join(' ')}`);
  });
  return parts.join(' ') + ' Z';
}
function VectorAnimal({
  piece,
  cell = 50,
  selected = false,
  sleep = false,
  ghost = false,
  onDown,
  onKey,
  label,
  tray = false
}) {
  const base = SHAPES[piece.shape],
    size = dimensions(base),
    rot = piece.rotation % 4;
  const current = dimensions(cellsFor(piece.shape, rot));
  const [fur, mark, cream] = PALETTE[piece.id % PALETTE.length];
  const head = base[0],
    tail = base[base.length - 1];
  const transform = ['', `translate(${size.h} 0) rotate(90)`, `translate(${size.w} ${size.h}) rotate(180)`, `translate(0 ${size.w}) rotate(270)`][rot];
  return <svg className={`animal ${selected ? 'chosen' : ''} ${tray ? 'in-tray' : ''} ${sleep ? 'asleep' : ''} ${ghost ? 'lifted' : ''}`} viewBox={`0 0 ${current.w} ${current.h}`} width={current.w * cell} height={current.h * cell} style={{
    width: current.w * cell,
    height: current.h * cell,
    overflow: 'visible',
    touchAction: 'none'
  }} role={onDown ? 'button' : 'img'} aria-label={label} tabIndex={onDown ? 0 : undefined} onKeyDown={onKey} data-animal={onDown ? piece.id : undefined} data-rotation={piece.rotation}>
    <g transform={transform} onPointerDown={onDown} style={{
      cursor: onDown ? 'grab' : 'inherit',
      pointerEvents: onDown ? 'auto' : 'none'
    }}>
      {base.map(([x, y]) => <rect key={`${x},${y}`} x={x} y={y} width="1" height="1" fill="transparent" />)}
      <g transform={`translate(.045 .045) scale(${(size.w - .09) / size.w} ${(size.h - .09) / size.h})`} stroke="#655449" strokeWidth=".035" strokeLinecap="round" strokeLinejoin="round">
        <path d={silhouette(base)} fill={fur} className="animal-body" />
        {base.slice(1, -1).map(([x, y], i) => <g key={i} opacity=".55" stroke={mark} strokeWidth=".075"><path d={`M${x + .25} ${y + .10} l-.025 .20 M${x + .47} ${y + .08} l.02 .18`} fill="none" /></g>)}
        <g transform={`translate(${tail[0]} ${tail[1]})`}>
          <path className="tail" d={piece.kind === 'dog' ? 'M.72 .80 Q.93 .68 .80 .43' : 'M.72 .82 C.97 .70 .80 .39 .63 .48 C.48 .55 .64 .66 .72 .61'} fill="none" stroke={mark} strokeWidth=".11" />
          <path d="M.17 .80 q.06 -.09 .13 0 m-.11 .015 v.045 m.06 -.055 v.05" fill="none" />
        </g>
        <g transform={`translate(${head[0]} ${head[1]})`}>
          {piece.kind === 'cat' ? <><path d="M.12 .34 L.13 .075 Q.17 .035 .33 .23 M.64 .23 Q.81 .04 .85 .095 L.87 .38" fill={fur} /><path d="M.18 .27 L.18 .15 .27 .25 M.73 .25 L.81 .15 .81 .29" fill="#d59a8e" stroke="none" /></> : <><path d="M.18 .19 C-.015 .18 .03 .65 .18 .61 Q.30 .51 .29 .25 M.72 .24 C.90 .15 .97 .59 .82 .63 Q.67 .60 .65 .36" fill={mark} /><ellipse cx=".49" cy=".58" rx=".22" ry=".17" fill={cream} stroke="none" /></>}
          <path d="M.36 .22 l.015 .11 M.49 .19 l.01 .10 M.61 .23 l-.025 .10" stroke={mark} strokeWidth=".055" />
          <g className="eyes" fill="#55463e" stroke="#55463e" strokeWidth=".032">
            {sleep ? <path d="M.29 .45 q.065 -.065 .13 0 M.58 .45 q.065 -.065 .13 0" fill="none" /> : <><ellipse cx=".35" cy=".43" rx=".025" ry=".042" /><ellipse cx=".65" cy=".43" rx=".025" ry=".042" /></>}
          </g>
          <ellipse cx=".26" cy=".53" rx=".07" ry=".035" fill="#db9c88" stroke="none" opacity=".6" /><ellipse cx=".74" cy=".53" rx=".07" ry=".035" fill="#db9c88" stroke="none" opacity=".6" />
          <path d="M.46 .51 Q.5 .48 .54 .51 L.50 .55 Z" fill="#705148" stroke="none" />
          <path d="M.50 .55 q-.065 .105 -.12 .025 M.50 .55 q.065 .105 .12 .025" fill="none" strokeWidth=".025" />
          {piece.kind === 'cat' && <path d="M.13 .45 l.105 .035 M.12 .54 l.11 -.01 M.78 .48 l.11 -.04 M.79 .54 l.11 .015" strokeWidth=".023" />}
          <path d="M.28 .78 q.07 -.08 .13 0 m-.1 .0 v.045 m.05 -.05 v.04" fill="none" />
        </g>
      </g>
    </g>
  </svg>;
}
// Original generated atlases. Exact cell rectangles remain the hit/collision truth;
// atlas crops are display metadata only. The source sheet is always drawn at 2:1.
const ART_CROPS = [[27, 153, 395, 142], [465, 156, 398, 141], [911, 120, 398, 199], [1353, 135, 398, 184], [32, 465, 390, 383], [512, 461, 301, 387], [911, 477, 389, 369], [1349, 518, 404, 286]];
// Cut the L notches through transparent margins, never through their ink outlines.
// The S has staggered hand-drawn notches. A connected source mesh aligns both
// bends with the grid without slicing through their ink or separating the body.
const ART_CUTS = {
  elbow3: {
    xs: [32, 226, 422],
    ys: [465, 654, 848]
  },
  elbow4: {
    xs: [512, 675, 813],
    ys: [461, 584, 706, 848]
  },
  bend: {
    xs: [1349, 1468, 1626, 1753],
    rows: [[518, 518, 518, 518], [652, 652, 684, 684], [804, 804, 804, 804]]
  }
};
function artCellCrop(cuts, x, y) {
  return [cuts.xs[x], cuts.ys[y], cuts.xs[x + 1] - cuts.xs[x], cuts.ys[y + 1] - cuts.ys[y]];
}
function triangleMatrix(source, target) {
  const [s, u, v] = source,
    [t, p, q] = target,
    ux = u[0] - s[0],
    uy = u[1] - s[1],
    vx = v[0] - s[0],
    vy = v[1] - s[1],
    det = ux * vy - uy * vx;
  const px = p[0] - t[0],
    py = p[1] - t[1],
    qx = q[0] - t[0],
    qy = q[1] - t[1];
  const a = (px * vy - qx * uy) / det,
    c = (qx * ux - px * vx) / det,
    b = (py * vy - qy * uy) / det,
    d = (qy * ux - py * vx) / det;
  return `matrix(${a} ${b} ${c} ${d} ${t[0] - a * s[0] - c * s[1]} ${t[1] - b * s[0] - d * s[1]})`;
}
function MeshCell({
  cuts,
  x,
  y,
  id,
  src,
  onError
}) {
  const source = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([a, b]) => [cuts.xs[a], cuts.rows[b][a]]),
    target = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
  return [[0, 1, 2], [0, 2, 3]].map((indices, i) => {
    const to = indices.map(j => target[j]),
      cx = to.reduce((a, p) => a + p[0], 0) / 3,
      cy = to.reduce((a, p) => a + p[1], 0) / 3;
    const polygon = to.map(([a, b]) => `${cx + (a - cx) * 1.006},${cy + (b - cy) * 1.006}`).join(' '),
      clip = `${id}-${x}-${y}-${i}`;
    return <g key={i}><defs><clipPath id={clip}><polygon points={polygon} /></clipPath></defs><g clipPath={`url(#${clip})`}><image href={src} width="1774" height="887" transform={triangleMatrix(indices.map(j => source[j]), to)} onError={onError} /></g></g>;
  });
}
function Animal(props) {
  const {
    piece,
    cell = 50,
    selected = false,
    sleep = false,
    ghost = false,
    onDown,
    onKey,
    label,
    art,
    tray = false
  } = props;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [art?.src]);
  if (!art?.src || failed) return <VectorAnimal {...props} />;
  const base = SHAPES[piece.shape],
    size = dimensions(base),
    rot = piece.rotation % 4,
    current = dimensions(cellsFor(piece.shape, rot));
  const index = piece.kind === 'dog' ? {
    line4: 1,
    line3: 1,
    line2: 3
  }[piece.shape] : {
    line4: 0,
    line3: 0,
    line2: 2,
    elbow3: 4,
    elbow4: 5,
    square: 6,
    bend: 7
  }[piece.shape];
  const crop = ART_CROPS[index],
    cuts = ART_CUTS[piece.shape],
    clipId = `pet-${piece.id}-${ghost ? 'drag' : 'rest'}`;
  const transform = ['', `translate(${size.h} 0) rotate(90)`, `translate(${size.w} ${size.h}) rotate(180)`, `translate(0 ${size.w}) rotate(270)`][rot];
  return <svg className={`animal sprite ${selected ? 'chosen' : ''} ${tray ? 'in-tray' : ''} ${sleep ? 'asleep' : ''} ${ghost ? 'lifted' : ''}`} viewBox={`0 0 ${current.w} ${current.h}`} width={current.w * cell} height={current.h * cell} style={{
    width: current.w * cell,
    height: current.h * cell,
    overflow: 'visible',
    touchAction: 'none'
  }} role={onDown && !tray ? 'button' : 'img'} aria-label={label} tabIndex={onDown && !tray ? 0 : undefined} onKeyDown={onKey} data-animal={onDown ? piece.id : undefined} data-rotation={piece.rotation}>
    <g transform={transform} onPointerDown={onDown} style={{
      cursor: onDown ? 'grab' : 'inherit',
      pointerEvents: onDown ? 'auto' : 'none'
    }}>
      {base.map(([x, y]) => <rect key={`${x},${y}`} x={x} y={y} width="1" height="1" fill="transparent" />)}
      <defs><clipPath id={clipId}>{base.map(([x, y]) => <rect key={`${x},${y}`} x={x} y={y} width="1" height="1" />)}</clipPath></defs>
      <g clipPath={`url(#${clipId})`} style={{
        pointerEvents: 'none'
      }}>
        <g transform={`translate(.008 .008) scale(${(size.w - .016) / size.w} ${(size.h - .016) / size.h})`}>
          {cuts ? base.map(([x, y]) => {
            if (cuts.rows) return <MeshCell key={`${x},${y}`} cuts={cuts} x={x} y={y} id={clipId} src={art.src} onError={() => setFailed(true)} />;
            const [sx, sy, sw, sh] = artCellCrop(cuts, x, y);
            return <svg key={`${x},${y}`} x={x - .008} y={y - .008} width="1.016" height="1.016" viewBox={`${sx - sw * .008} ${sy - sh * .008} ${sw * 1.016} ${sh * 1.016}`} preserveAspectRatio="none" overflow="hidden"><image href={art.src} width="1774" height="887" onError={() => setFailed(true)} /></svg>;
          }) : <svg width={size.w} height={size.h} viewBox={crop.join(' ')} preserveAspectRatio="none" overflow="hidden"><image href={art.src} width="1774" height="887" onError={() => setFailed(true)} /></svg>}

        </g>
      </g>
    </g>
  </svg>;
}
function Icon({
  type
}) {
  const paths = {
    rotate: 'M4.3 12.7l8 .25-.25 8-8-.25z M6.5 7.5C12.5 3 21 6.5 20 14.5 M16.5 12l3.5 4 3-4',
    reset: 'M5 7a8 8 0 1 1-1 9 M5 3v5h5',
    undo: 'M9 5 3 11l6 6 M3 11h11a6 6 0 0 1 6 6',
    sound: 'M11 5 6 9H3v6h3l5 4z M15 8q5 4 0 8 M18 5q8 7 0 14',
    muted: 'M11 5 6 9H3v6h3l5 4z M16 9l5 6 M21 9l-5 6',
    arrow: 'M5 12h14 M13 6l6 6-6 6',
    paw: 'M8 14q4-5 8 0q5 7-4 5q-9 2-4-5'
  };
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{type === 'hint' ? <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 5 .5c0 2-2.5 2-2.5 4 M12 17h.01" /></> : <path d={paths[type]} />}</svg>;
}
function PartyPopper() {
  return <svg className="party-popper" viewBox="0 0 80 80" fill="none" stroke="#716356" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <g className="popper-cone">
      <path d="M15 68 24 38Q37 42 47 58L15 68Z" fill="#e9c381" />
      <path d="m20 54 12 9M23 44l18 15" stroke="#bb8b6e" strokeWidth="2.7" />
      <path d="M24 38c5-4 27 15 23 20S19 42 24 38Z" fill="#f5dfc1" />
      <path d="m17 64 4-12" stroke="#f8e8bf" />
    </g>
    <g className="popper-burst">
      <path d="M34 35c-5-8 11-10 7-17-2-3-6-2-6 1" stroke="#a08ca9" strokeWidth="2" />
      <path d="M43 43c9-10 14 2 20-7 2-4-1-6-4-4" stroke="#c58e7c" strokeWidth="1.8" />
      <path d="m43 30 11-11m-3 32 13 1M24 27l-3-7" stroke="#aa925f" />
      <path d="m52 9 1 4 4 1-4 1-1 4-1-4-4-1 4-1Z" fill="#e6c884" />
      <path d="m64 22 3 2-2 4-3-2Z" fill="#cbbdd1" />
      <path d="m22 13 4 1-1 5-4-1Z" fill="#dbb0a0" />
      <path d="m58 59 2-2 3 3-2 2Z" fill="#dcb27c" />
      <circle cx="13" cy="32" r="1.5" fill="#b8ba97" stroke="none" />
      <circle cx="70" cy="43" r="1.6" fill="#b8ba97" stroke="none" />
    </g>
  </svg>;
}
// Design reference: 390 × 520; the game fills its host container responsively.
function GlobalStyle() {
  return <style>{`
  @font-face{font-family:'Nook Hand';src:url('./assets/fonts/amatic/AmaticSC-Bold.ttf') format('truetype');font-style:normal;font-weight:700;font-display:swap}
  :root{--font-display:'Nook Hand','Segoe Print',cursive;--font-body:'Nook Hand','Segoe Print',cursive;--font-mono:var(--font-body);font-synthesis:none}
  html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}*{box-sizing:border-box}button{font:inherit;color:inherit;cursor:pointer}button:disabled{cursor:default;opacity:.26}button:focus-visible,.animal:focus-visible{outline:2px solid #a37058;outline-offset:2px}
  .room{--paper:#f3c99a;--ink:#60493f;--line:#fff8ed;isolation:isolate;color:var(--ink);font-family:var(--font-body);background-color:#efbf8b;background-image:linear-gradient(115deg,#fff6dc38 0%,#fff4dc08 48%,#c37e350a 100%),var(--wood-image);background-size:cover;background-position:center}
  .safe{position:absolute;inset:0;padding:calc(40px + env(safe-area-inset-top,0px)) calc(30px + env(safe-area-inset-right,0px)) calc(40px + env(safe-area-inset-bottom,0px)) calc(30px + env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:8px;min-width:0;min-height:0;max-width:520px;margin:auto}
  .playfield{flex:1;min-height:0;min-width:0;display:flex;align-items:center;justify-content:center;position:relative}.floor{position:relative;isolation:isolate;flex:0 0 auto;background:transparent;touch-action:none}.rug-material{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:0;filter:drop-shadow(0 1px .55px #83543b38)}.rug{position:absolute;left:0;top:0;touch-action:none;z-index:2}.grid-cell{position:absolute;border:0;border-right:.7px solid #fffaf3e0;border-bottom:.7px solid #fffaf3e0;box-shadow:.35px .35px 0 #9c607d40;pointer-events:none;border-radius:0;z-index:1}
  .board-piece{position:absolute;pointer-events:none}.animal{display:block;pointer-events:none;filter:drop-shadow(0 .7px 0 #49382a15)}.animal{transform-origin:50% 50%;transition:transform .16s ease-out}.animal.chosen{transform:scale(1.025)}.animal.in-tray{transform:scale(.94)}.animal.in-tray.chosen{transform:scale(1.06)}.animal.lifted{filter:drop-shadow(0 3px 2px #56462f29)}.animal.asleep{animation:breathe 2.4s ease-in-out infinite}
  .preview-cell{position:absolute;pointer-events:none;border:1.4px dashed #927349;background:#fff1bb9c;border-radius:3px;z-index:2}.preview-cell.bad{border-color:#9d4664;background:#c9627d40;z-index:7}.preview-cell.hint{border-color:#95713d;background:#fff3b4c2;animation:glimmer 1.3s ease-in-out infinite}.blocked{animation:gentle .45s ease-in-out 2}.sleep-z{position:absolute;right:3px;top:0;font:italic 11px var(--font-body);color:#a16d70;pointer-events:none;animation:float 2.5s infinite}
  .tray-wrap{position:relative;isolation:isolate;flex:0 0 auto;min-height:92px;display:grid;grid-template-columns:32px minmax(0,1fr) 32px;align-items:center;background:transparent;border:1px solid transparent;padding:4px 0 10px}.tray-material{position:absolute;inset:-1px;width:calc(100% + 2px);height:calc(100% + 2px);overflow:visible;z-index:-1;pointer-events:none;filter:drop-shadow(0 .7px .6px #93603318)}.tray{height:76px;width:100%;min-width:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.tray-arrow{border:0;background:transparent;color:#85614e;min-width:32px;width:32px;height:76px;padding:0;display:flex;align-items:center;justify-content:center}.tray-arrow:disabled{opacity:.16}.tray-pages{position:absolute;left:0;right:0;bottom:7px;display:flex;justify-content:center;gap:5px;pointer-events:none}.tray-pages i{width:3px;height:3px;border-radius:50%;background:#dec2a7}.tray-pages i.active{background:#9a6a57}.slot{border:0;background:transparent;padding:0;position:relative;min-width:0;min-height:0;display:flex;align-items:center;justify-content:center;touch-action:none;cursor:grab}
  .tray-guide{position:absolute;left:10px;right:10px;width:max-content;max-width:calc(100% - 20px);margin-inline:auto;bottom:calc(100% + 7px);z-index:12;display:flex;align-items:center;justify-content:center;gap:6px;padding:5px 8px;pointer-events:none;color:#6e4d42;background:#fff4e3f5;border-radius:7px 10px 6px 9px;animation:arrive .18s ease-out;transition:opacity .12s ease-out}.tray-guide.guide-hidden{opacity:0}.tray-guide span{font:700 22px/1.25 var(--font-body);text-align:center;overflow-wrap:anywhere;min-width:0}.tray-guide svg{flex:0 0 18px;animation:guide-point 1.1s ease-in-out infinite}.controls{position:relative;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:center;justify-items:center;gap:0;flex:0 0 auto;min-height:44px}.level{flex:none;align-self:center;text-align:center;font:700 24px/30px var(--font-mono);color:#755346;letter-spacing:1px}.level small{font:inherit;color:#986f59;margin:0}.control{position:relative;border:0;background:transparent;border-radius:50%;width:44px;min-width:44px;height:44px;padding:11px;display:flex;align-items:center;justify-content:center;color:#795442}.control svg{width:22px;height:22px;flex:none;stroke-width:1.5}.rotate.coaching svg{animation:glimmer 1.2s ease-in-out infinite}.control:active:not(:disabled){transform:translateY(1px)}
  .feedback{position:absolute;left:10px;right:10px;top:8px;z-index:8;display:flex;justify-content:center;pointer-events:none;animation:arrive .18s ease-out}.message{max-width:100%;font:700 25px/1.25 var(--font-body);margin:0;padding:6px 10px;text-align:center;color:#674b40;background:#fff4e3f5;border-radius:6px 9px 5px 8px;overflow-wrap:anywhere;box-shadow:0 1px 6px #98644112}
  .drag-layer{position:fixed;pointer-events:none;z-index:30}.win-shade{position:absolute;inset:0;z-index:40;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:calc(40px + env(safe-area-inset-top,0px)) 30px calc(40px + env(safe-area-inset-bottom,0px));pointer-events:auto}.win-card{width:100%;max-width:290px;max-height:144px;overflow:auto;background:transparent;border:0;padding:0;text-align:center;animation:arrive .25s ease-out;scrollbar-width:thin}.win-heading{display:flex;justify-content:center;align-items:center;gap:8px;min-height:70px;margin-bottom:8px}.win-card h2{font:700 clamp(18px,6.4vw,24px)/1.25 var(--font-display);margin:0;overflow-wrap:anywhere;min-width:0}.party-popper{width:70px;height:70px;flex:0 0 70px;overflow:visible;pointer-events:none}.popper-cone{transform-origin:28px 57px;animation:popper-tip .55s .1s ease-out both}.popper-burst{transform-origin:35px 44px;animation:popper-open .8s .15s ease-out both}.win-actions{display:flex;gap:12px;flex-wrap:wrap}.win-actions button{flex:1;min-width:90px;min-height:44px;border:0;padding:6px 3px;background:transparent;font:700 clamp(16px,5.3vw,20px)/1.25 var(--font-body);color:#805b48;white-space:normal;overflow-wrap:anywhere;display:flex;align-items:center;justify-content:center;gap:6px}.win-actions button span{min-width:0;overflow-wrap:anywhere}.win-actions .next{color:#60493f}.win-actions svg{flex:none;width:20px;height:20px;stroke-width:1.4}.room[data-won="true"] .controls,.room[data-won="true"] .tray-wrap{visibility:hidden}
  @keyframes popper-tip{0%{transform:rotate(-9deg)}55%{transform:rotate(5deg)}100%{transform:rotate(0)}}@keyframes popper-open{0%{opacity:0;transform:translate(-4px,7px) scale(.45)}60%{opacity:1;transform:translate(1px,-2px) scale(1.04)}100%{opacity:1;transform:none}}
  @keyframes guide-point{50%{transform:translateY(3px) rotate(-5deg)}}
  @keyframes blink{0%,44%,48%,100%{transform:scaleY(1)}46%{transform:scaleY(.1)}}@keyframes wag{50%{transform:rotate(8deg)}}@keyframes breathe{50%{filter:drop-shadow(0 2px 1px #56462f20)}}@keyframes glimmer{50%{opacity:.5}}@keyframes gentle{25%{transform:translateX(-2px)}75%{transform:translateX(2px)}}@keyframes float{0%{opacity:0;transform:translateY(4px)}50%{opacity:1}100%{opacity:0;transform:translateY(-8px)}}@keyframes arrive{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
  @media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`}</style>;
}
function RugMaterial() {
  const edge = 'M4-1.8Q28-2 48-1.2T96-1.5T144-1.1T192-1.8L235-1.6Q241.5-1.5 241.4 5L241.9 48Q240.8 72 241.7 97T241.2 145T241.8 191L241.4 235Q241.2 241.8 235 241.6L194 241.2Q168 242 145 241.3T96 241.8T48 241.2L5 241.7Q-1.6 241.5-1.7 235L-1.1 194Q-2 167-1.3 145T-1.8 96T-1.2 48L-1.6 5Q-1.5-1.4 4-1.8Z';
  return <svg className="rug-material" viewBox="0 0 240 240" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <clipPath id="nook-rug-face"><rect width="240" height="240" rx="1.6" /></clipPath>
      <pattern id="nook-checkers" width="60" height="60" patternUnits="userSpaceOnUse">
        <rect width="60" height="60" fill="#f8d5df" />
        <path d="M0 0H30V30H0ZM30 30H60V60H30Z" fill="#eda9bb" />
      </pattern>
      <pattern id="nook-weave" width="3" height="3" patternUnits="userSpaceOnUse">
        <path d="M0 .5H3M.5 0V3" fill="none" stroke="#fff7ee" strokeWidth=".35" opacity=".065" />
        <path d="M0 2H3" stroke="#b8758b" strokeWidth=".3" opacity=".04" />
      </pattern>
      <linearGradient id="nook-rug-light" x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#fff1dc" stopOpacity=".13" /><stop offset="1" stopColor="#d27b99" stopOpacity=".04" />
      </linearGradient>
    </defs>
    <path d={edge} transform="translate(0 1.3)" fill="#bd7c92" opacity=".9" />
    <path d={edge} fill="#e9acbc" />
    <g clipPath="url(#nook-rug-face)">
      <rect width="240" height="240" fill="url(#nook-checkers)" />
      <rect width="240" height="240" fill="url(#nook-weave)" />
      <rect width="240" height="240" fill="url(#nook-rug-light)" />
    </g>
    <path d="M-0.8 232Q-1.1 191-0.3 151T-0.8 71L-0.5 5Q-0.4-0.4 5-0.7Q28-1 48-0.3T96-0.6T144-0.2T192-0.9L234-0.7" fill="none" stroke="#ffe3ea" strokeWidth=".8" opacity=".85" strokeLinecap="round" />
    <path d="M7 241.2 48 240.7Q71 241.4 96 241.1T145 240.8T194 240.7L235 241.1Q240.6 241.2 240.9 235" fill="none" stroke="#c98a9e" strokeWidth=".65" opacity=".7" strokeLinecap="round" />
  </svg>;
}
function StrawMat({
  src
}) {
  const edge = 'M4 2.5Q24 1 43 2.3L69 1.6 94 2.4 126 1.5 151 2.3 178 1.7 203 2.7 228 2 255 2.5Q278 1.7 295.5 3.2L297 12 296.3 28 297.2 44 296.6 63 297.5 79Q298 88 294 89L265 90 238 89 211 90.2 186 89.3 159 90 135 89 110 90 85 89.4 61 90.3 35 89.5 15 90Q4 90.4 2.5 86L3 63 2.2 43 3 24 2 8Q2 3 4 2.5Z';
  return <svg className="tray-material" viewBox="0 0 300 92" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <clipPath id="nook-straw-edge"><path d={edge} /></clipPath>
      <linearGradient id="nook-straw-strand">
        <stop stopColor="#9d8358" stopOpacity=".02" />
        <stop offset=".35" stopColor="#a58a5d" stopOpacity=".10" />
        <stop offset=".65" stopColor="#fff4ce" stopOpacity=".12" />
        <stop offset="1" stopColor="#fff4ce" stopOpacity="0" />
      </linearGradient>
      <pattern id="nook-straw-fibers" width="23" height="92" patternUnits="userSpaceOnUse">
        <rect width="7.5" height="92" fill="url(#nook-straw-strand)" />
        <rect x="8.5" width="6" height="92" fill="url(#nook-straw-strand)" />
        <rect x="16" width="7" height="92" fill="url(#nook-straw-strand)" />
        <path d="M2.1 0Q1.5 32 2.5 60L2.1 92M10.8 9Q10.3 40 11 69L10.8 87M18.5 0Q19.1 39 18.3 63L18.5 92" fill="none" stroke="#a48855" strokeWidth=".35" opacity=".13" />
        <path d="M4.8 5Q4.3 47 4.9 83M13.4 0Q14 44 13.5 92M21.7 8 21.3 91" fill="none" stroke="#fff6d9" strokeWidth=".5" opacity=".24" />
      </pattern>
    </defs>
    <g clipPath="url(#nook-straw-edge)">
      <path d={edge} fill="#e3cd9b" />
      <image href={src} width="300" height="92" preserveAspectRatio="xMidYMid slice" />
      <path d={edge} fill="#fff1d4" opacity=".08" />
      <rect width="300" height="92" fill="url(#nook-straw-fibers)" opacity=".65" />
    </g>
    <path d={edge} fill="none" stroke="#aa915f" strokeWidth=".6" opacity=".48" />
    {Array.from({
      length: 48
    }, (_, i) => {
      const x = 6 + i * 6.1,
        y = 89.2 + i % 5 * .18;
      return <path key={i} d={`M${x} ${y - 1.4}l${i % 2 ? '.25' : '-.25'} ${1.8 + i % 3 * .35}`} stroke="#aa925f" strokeWidth=".45" opacity=".3" />;
    })}
  </svg>;
}
function Game({
  cfg
}) {
  const [levelIndex, setLevelIndex] = useState(Math.max(0, Math.min(3, Math.round(cfg.START_LEVEL ?? 1) - 1)));
  const level = LEVELS[levelIndex];
  const art = {
    style: 'fitted-ink',
    src: cfg.ANIMALS_FITTED || './assets/animals_fitted.png'
  };
  const [pieces, setPieces] = useState(() => freshPieces(level));
  const [selected, setSelected] = useState(0),
    [history, setHistory] = useState([]),
    [trayPage, setTrayPage] = useState(0);
  const [hint, setHint] = useState(null),
    [turnFeedback, setTurnFeedback] = useState(null),
    [notice, setNotice] = useState('intro'),
    [pulse, setPulse] = useState(0);
  const [drag, setDrag] = useState(null);
  const [coachId, setCoachId] = useState(null);
  const strugglesRef = useRef(new Map()),
    coachedRef = useRef(new Set());
  const [field, setField] = useState({
      w: 270,
      h: 210
    }),
    [trayWidth, setTrayWidth] = useState(270);
  const fieldRef = useRef(null),
    rugRef = useRef(null),
    safeRef = useRef(null),
    trayRef = useRef(null),
    dragRef = useRef(null),
    rootRef = useRef(null),
    victoryRef = useRef(false);
  const currentRef = useRef(pieces);
  currentRef.current = pieces;
  const won = pieces.every(p => p.x !== null);
  const cell = Math.max(8, Math.min((field.w - 2) / level.cols, (field.h - 2) / level.rows, 48));
  const waiting = pieces.filter(p => p.x === null),
    pageCount = Math.max(1, Math.ceil(waiting.length / 3)),
    page = Math.min(trayPage, pageCount - 1),
    visiblePieces = waiting.slice(page * 3, page * 3 + 3);
  const selectedPiece = pieces.find(p => p.id === selected);
  const coachedPiece = pieces.find(p => p.id === coachId);
  function stopDrag() {
    dragRef.current = null;
    setDrag(null);
  }
  function clearCoach(id) {
    if (id === undefined) {
      strugglesRef.current.clear();
      setCoachId(null);
    } else {
      strugglesRef.current.delete(id);
      if (coachId === id) setCoachId(null);
    }
  }
  function noteStruggle(id, type) {
    const prior = strugglesRef.current.get(id) || {
      drops: 0,
      turn: false
    };
    const next = {
      drops: prior.drops + (type === 'drop' ? 1 : 0),
      turn: prior.turn || type === 'turn'
    };
    strugglesRef.current.set(id, next);
    const p = pieces.find(p => p.id === id);
    if (!coachedRef.current.has(id) && (next.drops > 0 && next.turn || next.drops >= 2 && p?.x === null)) {
      coachedRef.current.add(id);
      setCoachId(id);
    }
  }
  function commit(next) {
    setHistory(h => [...h, pieces.map(p => ({
      ...p
    }))].slice(-80));
    setPieces(next);
    setHint(null);
    setTurnFeedback(null);
    setNotice('placed');
  }
  function restart(nextLevel = levelIndex) {
    stopDrag();
    try {
      window.SFX?.stopAll();
      window.SFX?.reset();
    } catch (_) {}
    clearCoach();
    coachedRef.current.clear();
    victoryRef.current = false;
    setLevelIndex(nextLevel);
    setPieces(freshPieces(LEVELS[nextLevel]));
    setSelected(0);
    setTrayPage(0);
    setHistory([]);
    setHint(null);
    setTurnFeedback(null);
    setNotice('intro');
    sound('tap');
  }
  function undo() {
    if (!history.length || won) return;
    stopDrag();
    clearCoach();
    setPieces(history[history.length - 1]);
    setHistory(h => h.slice(0, -1));
    setHint(null);
    setTurnFeedback(null);
    setNotice('intro');
    sound('tap');
  }
  function rotate() {
    if (!selectedPiece || won || dragRef.current) return;
    const result = turnPlacement(level, pieces, selectedPiece);
    if (!result.pose) {
      setHint(null);
      setTurnFeedback(result);
      setNotice(result.reason);
      noteStruggle(selected, 'turn');
      setPulse(p => p + 1);
      return;
    }
    clearCoach(selected);
    commit(pieces.map(p => p.id === selected ? result.pose : p));
    setNotice('rotated');
    sound('rotate');
  }
  function showHint() {
    if (won || dragRef.current) return;
    clearCoach();
    setTurnFeedback(null);
    const result = getHint(level, pieces, selected);
    setHint(result);
    setNotice(result.pose ? 'hint' : result.blocked === -1 ? 'blockedMany' : 'blocked');
    if (result.pose) {
      setSelected(result.pose.id);
      setTrayPage(Math.floor(waiting.findIndex(p => p.id === result.pose.id) / 3));
    }
    if (Number.isInteger(result.blocked) && result.blocked >= 0) setSelected(result.blocked);
    setPulse(p => p + 1);
    sound('tap');
  }
  function changePage(dir) {
    if (dragRef.current || won) return;
    clearCoach();
    const next = Math.max(0, Math.min(pageCount - 1, page + dir));
    setTrayPage(next);
    setSelected(waiting[next * 3]?.id ?? null);
    setTurnFeedback(null);
    setNotice('selected');
    sound('tap');
  }
  function down(e, piece, displayCell) {
    if (won || dragRef.current || e.isPrimary === false || e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const svg = e.currentTarget.ownerSVGElement || e.currentTarget.querySelector('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const renderedCell = rect.width / dimensions(cellsFor(piece.shape, piece.rotation)).w;
    let ox = (e.clientX - rect.left) / renderedCell,
      oy = (e.clientY - rect.top) / renderedCell;
    const occupied = cellsFor(piece.shape, piece.rotation);
    if (!occupied.some(([x, y]) => Math.floor(ox) === x && Math.floor(oy) === y)) {
      const nearest = [...occupied].sort((a, b) => Math.hypot(a[0] + .5 - ox, a[1] + .5 - oy) - Math.hypot(b[0] + .5 - ox, b[1] + .5 - oy))[0];
      ox = nearest[0] + .5;
      oy = nearest[1] + .5;
    }
    const d = {
      id: piece.id,
      pointerId: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      cx: e.clientX,
      cy: e.clientY,
      ox,
      oy,
      moved: false
    };
    dragRef.current = d;
    setSelected(piece.id);
    setTurnFeedback(null);
    setNotice('selected');
    rootRef.current?.setPointerCapture(e.pointerId);
    sound('tap');
  }
  function dragPose(d) {
    const rect = rugRef.current?.getBoundingClientRect(),
      safe = safeRef.current?.getBoundingClientRect();
    const p = currentRef.current.find(q => q.id === d.id);
    if (!rect || !p || !safe) return null;
    const {
      w,
      h
    } = dimensions(cellsFor(p.shape, p.rotation));
    const css = getComputedStyle(safeRef.current),
      left = safe.left + parseFloat(css.paddingLeft) + 3,
      right = safe.right - parseFloat(css.paddingRight) - 3,
      top = safe.top + parseFloat(css.paddingTop) + 3,
      bottom = safe.bottom - parseFloat(css.paddingBottom) - 3;
    const x = Math.max(left, Math.min(right - w * cell, d.cx - d.ox * cell)),
      y = Math.max(top, Math.min(bottom - h * cell, d.cy - d.oy * cell));
    const gx = Math.round((x - rect.left) / cell),
      gy = Math.round((y - rect.top) / cell),
      pose = {
        ...p,
        x: gx,
        y: gy
      };
    const near = d.cx >= rect.left - cell * .25 && d.cx <= rect.right + cell * .25 && d.cy >= rect.top - cell * .25 && d.cy <= rect.bottom + cell * .25;
    const valid = near && canPlace(level, currentRef.current, pose);
    return {
      x,
      y,
      pose,
      valid,
      near
    };
  }
  function move(e) {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    d.cx = e.clientX;
    d.cy = e.clientY;
    if (Math.hypot(d.cx - d.sx, d.cy - d.sy) > 4) d.moved = true;
    if (d.moved) {
      setDrag({
        ...d
      });
      setHint(null);
    }
  }
  function up(e) {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    d.cx = e.clientX;
    d.cy = e.clientY;
    const position = dragPose(d);
    stopDrag();
    // Keep the guide's layout stable during a drag; dismiss only after release.
    if (coachId !== null && coachId !== d.id) clearCoach();
    if (!d.moved) return;
    if (position?.valid) {
      clearCoach(d.id);
      commit(pieces.map(p => p.id === d.id ? position.pose : p));
      if (!pieces.filter(p => p.id !== d.id).every(p => p.x !== null)) sound('place');
    } else {
      const tray = trayRef.current?.closest('.tray-wrap')?.getBoundingClientRect(),
        original = pieces.find(p => p.id === d.id);
      if (original?.x !== null && tray && d.cx >= tray.left && d.cx <= tray.right && d.cy >= tray.top && d.cy <= tray.bottom) {
        const next = pieces.map(p => p.id === d.id ? {
          ...p,
          x: null,
          y: null
        } : p);
        commit(next);
        setTrayPage(Math.floor(next.filter(p => p.x === null).findIndex(p => p.id === d.id) / 3));
        sound('place');
      } else {
        setNotice('invalid');
        if (position?.near) noteStruggle(d.id, 'drop');
        setPulse(p => p + 1);
      }
    }
  }
  function cancel(e) {
    if (dragRef.current?.pointerId === e.pointerId) stopDrag();
  }
  function selectKeyboard(e, p) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (coachId !== p.id) clearCoach();
      setSelected(p.id);
      setTurnFeedback(null);
      setNotice('selected');
      sound('tap');
    }
  }
  useEffect(() => {
    const measure = () => {
      const r = fieldRef.current?.getBoundingClientRect();
      if (r?.width && r?.height) setField({
        w: r.width,
        h: r.height
      });
      if (trayRef.current) setTrayWidth(trayRef.current.clientWidth);
      stopDrag();
    };
    measure();
    const ob = new ResizeObserver(measure);
    if (fieldRef.current) ob.observe(fieldRef.current);
    if (trayRef.current) ob.observe(trayRef.current);
    return () => ob.disconnect();
  }, []);
  useEffect(() => {
    document.documentElement.lang = 'ja';
    document.title = cfg.GAME_TITLE || "ぴったりお昼寝パズル";
  }, [cfg.GAME_TITLE]);
  useEffect(() => {
    try {
      window.SFX?.setMuted(cfg.SOUND_ENABLED === false);
    } catch (_) {}
  }, [cfg.SOUND_ENABLED]);
  useEffect(() => {
    if (won && !victoryRef.current) {
      victoryRef.current = true;
      sound('win', true);
    }
  }, [won]);
  useEffect(() => {
    const blur = () => stopDrag();
    window.addEventListener('blur', blur);
    const hidden = () => {
      if (document.hidden) stopDrag();
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', hidden);
      try {
        window.SFX?.stopAll();
      } catch (_) {}
    };
  }, []);
  const ghost = drag ? dragPose(drag) : null;
  const feedbackVisible = !coachedPiece && ['invalid', 'rotationBlocked', 'rotationSpace', 'hint', 'blocked', 'blockedMany'].includes(notice);
  const messages = {
    invalid: cfg.INVALID || "別の場所を試そう。",
    rotationBlocked: cfg.ROTATION_BLOCKED || "ほかの子がいるよ。少し場所を空けよう。",
    rotationSpace: cfg.ROTATION_SPACE || "マットの上では回転できないよ。",
    hint: cfg.HINT_MESSAGE || "この形に合わせてみよう。",
    blocked: cfg.BLOCKED || "この子を動かすか「元に戻す」をタップ。",
    blockedMany: cfg.BLOCKED_MANY || "何手か戻ってからヒントを使おう。"
  };
  const message = messages[notice] || '';
  function previews(p, kind) {
    return cellsFor(p.shape, p.rotation).filter(([x, y]) => p.x + x >= 0 && p.x + x < level.cols && p.y + y >= 0 && p.y + y < level.rows).map(([x, y]) => <div key={`${kind}-${x}-${y}`} className={`preview-cell ${kind}`} style={{
      left: (p.x + x) * cell,
      top: (p.y + y) * cell,
      width: cell,
      height: cell
    }} />);
  }
  return <div ref={rootRef} className="room" style={{
    width: '100%',
    height: '100%',
    margin: 0,
    overflow: 'hidden',
    position: 'relative',
    minHeight: 0,
    '--wood-image': `url("${cfg.WOOD_FLOOR || './assets/floor_wood.webp'}")`
  }} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel} data-level={levelIndex} data-won={won} data-art={art.style}>
    <GlobalStyle />
    <div className="safe" ref={safeRef}>
        <span className="level" aria-label={`${cfg.LEVEL_LABEL || "レベル"} ${levelIndex + 1} / ${LEVELS.length}`}>{levelIndex + 1}<small>/{LEVELS.length}</small></span>
      <div className="playfield" ref={fieldRef}>
        <div className="floor" style={{
          width: cell * level.cols,
          height: cell * level.rows
        }}>
          <RugMaterial />
          {Array.from({
            length: level.cols * level.rows
          }, (_, i) => <div className="grid-cell" key={i} style={{
            left: i % level.cols * cell,
            top: Math.floor(i / level.cols) * cell,
            width: cell,
            height: cell
          }} />)}
          <div ref={rugRef} className="rug" data-testid="board" data-cols={level.cols} data-rows={level.rows} style={{
            width: cell * level.cols,
            height: cell * level.rows
          }} role="group" aria-label={cfg.BOARD_LABEL || "お昼寝マット"}>
            {hint?.pose && previews(hint.pose, 'hint')}
            {ghost?.near && previews(ghost.pose, ghost.valid ? '' : 'bad')}
            {turnFeedback?.preview && previews(turnFeedback.preview, 'bad')}
            {pieces.filter(p => p.x !== null).map(p => <div key={`${p.id}-${pulse}`} className={`board-piece ${selected === p.id && ['rotationBlocked', 'rotationSpace'].includes(notice) || hint?.blocked === p.id ? 'blocked' : ''}`} data-piece={p.id} data-x={p.x} data-y={p.y} style={{
              left: p.x * cell,
              top: p.y * cell,
              opacity: drag?.id === p.id ? .2 : 1,
              zIndex: selected === p.id ? 5 : 4
            }}><Animal art={art} piece={p} cell={cell} selected={selected === p.id && !won} sleep={won} onDown={won ? null : e => down(e, p, cell)} onKey={e => selectKeyboard(e, p)} label={`${p.kind === 'cat' ? cfg.CAT_LABEL || "猫" : cfg.DOG_LABEL || "ダックスフンド"} ${p.id + 1}`} />{won && <span className="sleep-z">z</span>}</div>)}
          </div>
          {feedbackVisible && !won && <div className="feedback"><p className="message" aria-live="polite" data-testid="message">{message}</p></div>}
        </div>
      </div>
      <section className="tray-wrap" aria-label={cfg.TRAY_LABEL || "順番待ちの子たち"}>
        <StrawMat src={cfg.STRAW_MAT || './assets/tray_straw.webp'} />
        {coachedPiece && <div className={`tray-guide ${drag ? 'guide-hidden' : ''}`} data-testid="tray-guide" role="status"><svg width="18" height="22" viewBox="0 0 22 26" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3C17 1 19 14 11 21M6 16l5 6 6-5" /></svg><span>{coachedPiece.x === null ? cfg.TRAY_TURN_GUIDE || "「回転」をタップして向きを変えよう。" : cfg.TRAY_RETURN_GUIDE || "ここにドラッグして「回転」をタップ。"}</span></div>}
        <button className="tray-arrow" aria-label={cfg.PREV_ANIMALS || "前の動物"} data-testid="tray-prev" disabled={page === 0 || !!drag || won} onClick={() => changePage(-1)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m14 7-5 5 5 5" /></svg></button>
        <div className="tray" ref={trayRef}>
          {visiblePieces.map(p => {
            const {
                w,
                h
              } = dimensions(cellsFor(p.shape, p.rotation)),
              smallCell = Math.min((trayWidth / 3 - 8) / w, 66 / h, cell);
            return <button type="button" key={p.id} data-slot={p.id} aria-label={`${p.kind === 'cat' ? cfg.CAT_LABEL || "猫" : cfg.DOG_LABEL || "ダックスフンド"} ${p.id + 1}`} onClick={() => {
              if (coachId !== null && coachId !== p.id) clearCoach();
              setSelected(p.id);
            }} className={`slot ${selected === p.id ? 'selected' : ''}`} onPointerDown={e => down(e, p, smallCell)}><div style={{
                opacity: drag?.id === p.id ? .18 : 1
              }}><Animal tray art={art} piece={p} cell={smallCell} selected={selected === p.id} onDown={e => down(e, p, smallCell)} onKey={e => selectKeyboard(e, p)} label={`${p.kind === 'cat' ? cfg.CAT_LABEL || "猫" : cfg.DOG_LABEL || "ダックスフンド"} ${p.id + 1}`} /></div></button>;
          })}
        </div>
        <button className="tray-arrow" aria-label={cfg.NEXT_ANIMALS || "ほかの動物"} data-testid="tray-next" disabled={page >= pageCount - 1 || !!drag || won} onClick={() => changePage(1)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m10 7 5 5-5 5" /></svg></button>
        {pageCount > 1 && <div className="tray-pages" aria-hidden="true">{Array.from({
            length: pageCount
          }, (_, i) => <i key={i} className={i === page ? 'active' : ''} />)}</div>}
      </section>
      <nav className="controls" aria-label={cfg.CONTROLS_LABEL || "ゲーム操作"}>
        <button className="control" title={cfg.RESET_LABEL} aria-label={cfg.RESET_LABEL || "やり直す"} onClick={() => restart()} disabled={won || !!drag}><Icon type="reset" /></button>
        <button className="control" title={cfg.UNDO_LABEL} aria-label={cfg.UNDO_LABEL || "元に戻す"} onClick={undo} disabled={!history.length || won || !!drag}><Icon type="undo" /></button>
        <button className={`control rotate ${coachedPiece?.x === null ? 'coaching' : ''}`} aria-label={cfg.ROTATE_LABEL || "回転"} title={cfg.ROTATE_LABEL || "回転"} onClick={rotate} disabled={!selectedPiece || won || !!drag} data-testid="rotate"><Icon type="rotate" /></button>
        <button className="control" title={cfg.HINT_LABEL} aria-label={cfg.HINT_LABEL || "ヒント"} onClick={showHint} disabled={won || !!drag || cfg.HINT_ENABLED === false}><Icon type="hint" /></button>
      </nav>
    </div>
    {drag && ghost && <div className="drag-layer" style={{
      left: ghost.x,
      top: ghost.y
    }}><Animal art={art} piece={pieces.find(p => p.id === drag.id)} cell={cell} ghost /></div>}
    {won && <div className="win-shade" role="dialog" aria-modal="true" aria-labelledby="win-title" onPointerDown={e => e.stopPropagation()}>
      <div className="win-card"><div className="win-heading">{cfg.CELEBRATION_ENABLED !== false && <PartyPopper />}<h2 id="win-title">{levelIndex === 3 ? cfg.ALL_WIN_TITLE || "いい夢を！" : cfg.WIN_TITLE || "みんなぴったり！"}</h2></div><div className="win-actions"><button onClick={() => restart()}><Icon type="reset" /><span>{cfg.REPLAY_LABEL || "もう一度"}</span></button><button className="next" onClick={() => restart((levelIndex + 1) % LEVELS.length)}><span>{cfg.NEXT_LABEL || "次へ"}</span><Icon type="arrow" /></button></div></div>
    </div>}
  </div>;
}
function App() {
  const [cfg, setCfg] = useState(null);
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    (async () => {
      let raw = {};
      try {
        const r = await fetch('./game.config.json', {
          cache: 'no-store',
          signal: controller.signal
        });
        if (r.ok) raw = await r.json();
      } catch (_) {/* Game remains playable with default copy. */} finally {
        clearTimeout(timer);
      }
      const flat = {};
      for (const group of ['tweaks', 'texts', 'images']) for (const item of Array.isArray(raw[group]) ? raw[group] : []) if (item && item.id) flat[item.id] = group === 'images' ? item.path : item.value;
      if (alive) setCfg(flat);
    })();
    return () => {
      alive = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  return cfg ? <Game cfg={cfg} /> : <div style={{
    width: '100%',
    height: '100%',
    margin: 0,
    overflow: 'hidden',
    position: 'relative',
    background: '#f3c99a'
  }}><GlobalStyle /></div>;
}
createRoot(document.getElementById('root')).render(<App />);

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/animals_fitted.png", "./assets/floor_wood.webp", "./assets/fonts/amatic/AmaticSC-Bold.ttf", "./assets/sfx_cushion_place.mp3", "./assets/sfx_felt_tap.mp3", "./assets/sfx_sleep_win.mp3", "./assets/sfx_wood_turn.mp3", "./assets/tray_straw.webp"],
  "image_ids": ["ANIMALS_FITTED", "WOOD_FLOOR", "STRAW_MAT"]
};
void EXTRA_ASSET_REFS;

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";

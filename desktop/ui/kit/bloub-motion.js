// Bloub 3.0.0 motion engine (MIT License)
// Source: https://github.com/meowsora/bloub
// Tag: v3.0.0 | Commit: 1b73d065f87e78923bdadbf9df95dff69d6f027e
// Subset: animation, geometry, expressions, 4 shapes (circle, squircle, hexagon, diamond),
// 6 behaviors (idle, listen, think, work, speak, sleep) and 5 gestures (nod, startle, hop, laugh, wink).
// Excluded: WebGL renderer, materials, player DOM layer, color palettes, unused shapes and gestures.
// See desktop/ui/kit/THIRD_PARTY.md for the full MIT license notice.


// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/constants.ts
var DESIGN_SIZE = 305;
var DESIGN_RADIUS = 100;
var VIEW_EXTENT = DESIGN_SIZE / DESIGN_RADIUS;
var STANDARD_TRAVEL = [0.74, 0.68];
var MAX_EYE_GAP = 2;
var APPEARANCE_DURATION = 0.3;
var TAU = Math.PI * 2;
var RADIAL_SAMPLES = 512;

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/math.ts
function clamp(value, min = 0, max = 1) {
  return Math.min(Math.max(value, min), max);
}
function lerp(from, to, t) {
  return from + (to - from) * t;
}
function sizeWeight(size, midpoint, slope) {
  return 1 / (1 + (size / midpoint) ** slope);
}
function wrap(value, period = 1) {
  return (value % period + period) % period;
}
function ramp(t, start, end) {
  return clamp((t - start) / (end - start));
}
function ease(t, start, end) {
  const u = ramp(t, start, end);
  const x = Math.min(u, 1 - u);
  const rise = x ** 3 * (10 + x * (6 * x - 15));
  return u <= 0.5 ? rise : 1 - rise;
}
function pulse(t, start, peak, release, end) {
  return ease(t, start, peak) * (1 - ease(t, release, end));
}
function radians(degrees) {
  return degrees * Math.PI / 180;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/face.ts
var EYE_MID_SIZE = 80;
var EYE_SLOPE = 2.2;
var THIN_STROKE = 0.185;
var FULL_STROKE = 0.4;
var EYE_GAIN = 0.24;
var STROKE_GAIN = 0.24;
var MAX_LID_SPAN = 0.5;
var ARC_SPAN = 0.25;
var ARC_RISE = 0.04;
var ARC_RELIEF = 0.38;
var GAP_GAIN = 0.6;
function eye(width, height, tilt = 0, bend = 0, dy = 0, oval = 0) {
  return { width, height, tilt, bend, dy, oval, open: 1 };
}
function eyePair(width, height, tilt = 0, bend = 0, dy = 0, oval = 0) {
  return [eye(width, height, tilt, bend, dy, oval), eye(width, height, -tilt, bend, dy, oval)];
}
function createFace([yaw, pitch, roll], gap, eyes) {
  return { gaze: { yaw, pitch, roll }, gap, eyes };
}
function blendEyes(from, to, t) {
  return {
    width: lerp(from.width, to.width, t),
    height: lerp(from.height, to.height, t),
    tilt: lerp(from.tilt, to.tilt, t),
    open: lerp(from.open, to.open, t),
    bend: lerp(from.bend ?? 0, to.bend ?? 0, t),
    oval: lerp(from.oval ?? 0, to.oval ?? 0, t),
    dy: lerp(from.dy ?? 0, to.dy ?? 0, t)
  };
}
function blendGaze(from, to, t) {
  return {
    yaw: lerp(from.yaw, to.yaw, t),
    pitch: lerp(from.pitch, to.pitch, t),
    roll: lerp(from.roll, to.roll, t)
  };
}
function blendFaces(from, to, t) {
  return {
    gaze: blendGaze(from.gaze, to.gaze, t),
    gap: lerp(from.gap, to.gap, t),
    eyes: [blendEyes(from.eyes[0], to.eyes[0], t), blendEyes(from.eyes[1], to.eyes[1], t)]
  };
}
function opticalFace(base, size) {
  const weight = sizeWeight(size, EYE_MID_SIZE, EYE_SLOPE);
  const gain = weight * EYE_GAIN;
  function adjust(shape) {
    const { width, height, bend = 0 } = shape;
    const stroke = Math.min(width, height);
    const extra = stroke * weight * STROKE_GAIN * (1 - ease(stroke, THIN_STROKE, FULL_STROKE));
    const across = 1 - ease(width - height, 0, MAX_LID_SPAN);
    const scaleX = 1 + gain * across;
    const widened = width * scaleX + extra * across;
    const arc = ease(width - height, 0, ARC_SPAN) * ease(Math.abs(bend), 0, ARC_RISE);
    const thickened = height * (1 + gain) + extra * (1 - ARC_RELIEF * arc);
    const chord = Math.max(0, width - height);
    const span = lerp(widened, thickened + chord, arc);
    return {
      ...shape,
      width: span,
      height: thickened,
      bend: bend * lerp(scaleX, 1, arc)
    };
  }
  const left = adjust(base.eyes[0]);
  const right = adjust(base.eyes[1]);
  const added = left.width + right.width - base.eyes[0].width - base.eyes[1].width;
  return {
    ...base,
    gaze: base.gaze,
    eyes: [left, right],
    gap: Math.min(MAX_EYE_GAP, base.gap + GAP_GAIN * added / 2)
  };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/validation.ts
function checkObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Expected an object for ${label}`);
  }
}
function checkFields(value, allowed, label) {
  checkObject(value, label);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new TypeError(`Unknown ${label} field "${key}"`);
    }
  }
}
function checkDefinition(value, allowed, label) {
  checkFields(value, allowed, label);
  if ("name" in value && typeof value.name !== "string") {
    throw new TypeError(`Expected a name string for ${label}`);
  }
}
function checkNumber(value, label, min = -Infinity, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`Invalid ${label}: ${value}`);
  }
  return value;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/catalog/lookup.ts
function createLookup(entries) {
  const index = new Map(entries.map((entry) => [entry.id, entry]));
  function find(id) {
    return index.get(id);
  }
  return find;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/catalog/expressions.ts
var EYE_FIELDS = ["width", "height", "tilt", "open", "bend", "dy", "oval"];
var expressions = [
  { id: "natural", ...createFace([12, 8, -4], 0.535, eyePair(0.216, 0.453)) },
  { id: "focus", ...createFace([0, -5, 0], 0.45, eyePair(0.245, 0.218, 0, 0, 5e-3, 0.84)) },
  {
    id: "curious",
    ...createFace([11, 11, -7], 0.605, [
      eye(0.366, 0.51, 0, 0, 0, 0.66),
      eye(0.195, 0.245, 0, 0, -0.055, 0.78)
    ])
  },
  {
    id: "unsure",
    ...createFace([-5, 0, 3], 0.584, [
      eye(0.397, 0.142, -18, 0, -0.109),
      eye(0.244, 0.382, 0, 0, 0.058, 0.25)
    ])
  },
  { id: "smile", ...createFace([0, 3, 0], 0.674, eyePair(0.478, 0.134, 0, 0.108, -0.072)) },
  { id: "surprise", ...createFace([0, 3, 0], 0.762, eyePair(0.422, 0.422, 0, 0, 0.04, 1)) },
  { id: "concern", ...createFace([0, -12, 0], 0.588, eyePair(0.42, 0.15, -34, -0.022, 0.06)) },
  { id: "firm", ...createFace([0, 1, 0], 0.732, eyePair(0.422, 0.16, 33, 0, 0.03)) },
  { id: "drowsy", ...createFace([-5, -10, 5], 0.644, eyePair(0.42, 0.144, 0, -0.05, 0.115)) }
];
var EXPRESSIONS = expressions;
var DEFAULT_EXPRESSION = "natural";
var findExpression = createLookup(EXPRESSIONS);
var STYLE = /* @__PURE__ */ Symbol("expression");
function styleOf(face) {
  return STYLE in face ? face[STYLE] : void 0;
}
function presetOf(face) {
  const preset = "id" in face && typeof face.id === "string" ? findExpression(face.id) : void 0;
  return preset?.id ?? DEFAULT_EXPRESSION;
}
function sameGaze(a, b) {
  return a === b || a.yaw === b.yaw && a.pitch === b.pitch && a.roll === b.roll;
}
function sameEye(a, b) {
  return a === b || EYE_FIELDS.every((key) => a[key] === b[key]);
}
function sameExpression(a, b) {
  if (a === b) {
    return true;
  }
  const first = styleOf(a);
  const second = styleOf(b);
  return a.gap === b.gap && sameEye(a.eyes[0], b.eyes[0]) && sameEye(a.eyes[1], b.eyes[1]) && (first?.preset ?? presetOf(a)) === (second?.preset ?? presetOf(b)) && first?.blink === second?.blink && first?.amplitude === second?.amplitude && first?.durationScale === second?.durationScale;
}
function validEye(e) {
  return !!e && Number.isFinite(e.width) && e.width > 0 && Number.isFinite(e.height) && e.height > 0 && Number.isFinite(e.open) && e.open >= 0 && e.open <= 1 && Number.isFinite(e.tilt) && (e.bend === void 0 || Number.isFinite(e.bend)) && (e.dy === void 0 || Number.isFinite(e.dy)) && (e.oval === void 0 || Number.isFinite(e.oval) && e.oval >= 0 && e.oval <= 1);
}
function validGaze(g) {
  return !!g && Number.isFinite(g.yaw) && Number.isFinite(g.pitch) && Number.isFinite(g.roll);
}
function patchEye(base, ...patches) {
  let result = base;
  for (const patch of patches) {
    checkFields(patch, EYE_FIELDS, "eye");
    result = { ...result, ...patch };
    if (!validEye(result)) {
      throw new RangeError("Invalid eye geometry");
    }
  }
  return result;
}
function patchGaze(base, patch) {
  checkFields(patch, ["yaw", "pitch", "roll"], "gaze");
  const result = { ...base, ...patch };
  if (!validGaze(result)) {
    throw new RangeError("Expected finite gaze angles");
  }
  return result;
}
function resolveExpression(value) {
  if (typeof value === "string") {
    return findExpression(value);
  }
  return value && Number.isFinite(value.gap) && value.gap > 0 && value.gap <= MAX_EYE_GAP && validGaze(value.gaze) && Array.isArray(value.eyes) && value.eyes.length === 2 && validEye(value.eyes[0]) && validEye(value.eyes[1]) ? value : void 0;
}
function defineExpression(options) {
  checkDefinition(
    options,
    ["name", "from", "gap", "gaze", "both", "left", "right", "motion", "blink"],
    "expression"
  );
  const {
    from = DEFAULT_EXPRESSION,
    motion = {},
    gaze = {},
    both = {},
    left = {},
    right = {}
  } = options;
  const base = resolveExpression(from);
  if (!base) {
    throw new TypeError("Invalid expression.from");
  }
  checkFields(motion, ["durationScale", "amplitude"], "motion");
  if (motion.durationScale !== void 0) {
    checkNumber(motion.durationScale, "durationScale", Number.MIN_VALUE);
  }
  if (motion.amplitude !== void 0) {
    checkNumber(motion.amplitude, "amplitude", 0);
  }
  if (options.blink !== void 0 && typeof options.blink !== "function") {
    throw new TypeError("Expected a blink function");
  }
  const inherited = styleOf(base);
  const style = {
    ...inherited,
    preset: inherited?.preset ?? presetOf(base),
    ...motion,
    blink: options.blink ?? inherited?.blink
  };
  const direction = patchGaze(base.gaze, gaze);
  const eyes = [
    Object.freeze(patchEye(base.eyes[0], both, left)),
    Object.freeze(patchEye(base.eyes[1], both, right))
  ];
  const gap = checkNumber(
    options.gap === void 0 ? base.gap : options.gap,
    "gap",
    Number.MIN_VALUE,
    MAX_EYE_GAP
  );
  return Object.freeze({
    name: options.name ?? "custom",
    [STYLE]: Object.freeze(style),
    gaze: Object.freeze(direction),
    gap,
    eyes: Object.freeze(eyes)
  });
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/curves.ts
function sampleCubics(controls, steps) {
  const points = [];
  for (let i = 0; i < controls.length - 1; i += 3) {
    const start = controls[i];
    const first = controls[i + 1];
    const second = controls[i + 2];
    const end = controls[i + 3];
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      const u = 1 - t;
      const a = u ** 3;
      const b = 3 * t * u ** 2;
      const c = 3 * t ** 2 * u;
      const d = t ** 3;
      points.push({
        x: a * start.x + b * first.x + c * second.x + d * end.x,
        y: a * start.y + b * first.y + c * second.y + d * end.y
      });
    }
  }
  return points;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/path.ts
var SAMPLE_DECIMALS = 12;
function pathControls(path) {
  const tokens = path.replace(/([MCLZ])/g, " $1 ").trim().split(/[\s,]+/);
  if (tokens[0] !== "M" || tokens.at(-1) !== "Z") {
    throw new Error("Expected a closed SVG path");
  }
  let index = 1;
  function point() {
    const x = Number(tokens[index++]);
    const y = Number(tokens[index++]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error("Expected an SVG coordinate pair");
    }
    return { x, y };
  }
  const start = point();
  const controls = [start];
  function lineTo(end2) {
    controls.push(controls.at(-1), end2, end2);
  }
  while (index < tokens.length - 1) {
    const command = tokens[index++];
    if (command === "C") {
      controls.push(point(), point(), point());
    } else if (command === "L") {
      lineTo(point());
    } else {
      throw new Error(`Unsupported SVG path command: ${command}`);
    }
  }
  const end = controls.at(-1);
  if (end.x !== start.x || end.y !== start.y) {
    lineTo(start);
  }
  return controls;
}
function roundSample(value) {
  const rounded = Number(value.toFixed(SAMPLE_DECIMALS));
  return rounded === 0 ? 0 : rounded;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/silhouette.ts
var SAMPLE_ANGLES = Array.from({ length: RADIAL_SAMPLES }, (_, i) => i / RADIAL_SAMPLES * TAU);
function radiusAt(radii, angle) {
  const position = wrap(angle / TAU) * radii.length;
  const index = Math.floor(position);
  const from = radii[index % radii.length];
  const to = radii[(index + 1) % radii.length];
  return lerp(from, to, position - index);
}
function blendRadii(from, to, t) {
  if (from === to || t === 0) {
    return from;
  }
  if (t === 1) {
    return to;
  }
  return to.map((radius, i) => lerp(from[i], radius, t));
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/profiles.ts
var TARGET_SAMPLE_COUNT = 740;
var MIN_STEPS_PER_SEGMENT = 10;
var EYE_CLEARANCE = 20.2;
var NORMALIZED_CLEARANCE = roundSample(EYE_CLEARANCE / DESIGN_RADIUS);
function eyeLimit(along, across, clearance) {
  if (along <= 0 || Math.abs(across) >= clearance) {
    return Infinity;
  }
  return along - Math.sqrt(clearance ** 2 - across ** 2);
}
function pathProfile(path, unitCircle) {
  const controls = pathControls(path);
  const segments = (controls.length - 1) / 3;
  const steps = Math.max(MIN_STEPS_PER_SEGMENT, Math.ceil(TARGET_SAMPLE_COUNT / segments));
  const points = sampleCubics(controls, steps);
  const radii = [];
  const safeRadii = [];
  for (const angle of SAMPLE_ANGLES) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let radius = 0;
    let safe = Infinity;
    for (let i = 0; i < points.length; i++) {
      const { x, y } = points[i];
      const next = points[(i + 1) % points.length];
      const along = x * dx + y * dy;
      const across = x * dy - y * dx;
      const nextAcross = next.x * dy - next.y * dx;
      if (across * nextAcross <= 0 && across !== nextAcross) {
        const t = across / (across - nextAcross);
        radius = Math.max(radius, along + t * ((next.x - x) * dx + (next.y - y) * dy));
      }
      safe = Math.min(safe, eyeLimit(along, across, EYE_CLEARANCE));
    }
    radii.push(unitCircle ? 1 : roundSample(radius / DESIGN_RADIUS));
    safeRadii.push(roundSample(safe / DESIGN_RADIUS));
  }
  return { radii, safeRadii };
}
function resample(radii) {
  return radii.length === SAMPLE_ANGLES.length ? radii : SAMPLE_ANGLES.map((angle) => radiusAt(radii, angle));
}
function radialProfile(radii, clearance) {
  const samples = resample(radii);
  if (!samples.some((radius) => radius > 0)) {
    throw new RangeError("Shape must have a positive radius after resampling");
  }
  if (clearance !== void 0) {
    return { radii: samples, safeRadii: resample(clearance) };
  }
  const points = samples.map((r, i) => ({
    x: r * Math.cos(SAMPLE_ANGLES[i]),
    y: r * Math.sin(SAMPLE_ANGLES[i])
  }));
  const safeRadii = SAMPLE_ANGLES.map((angle, i) => {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let safe = samples[i];
    for (const point of points) {
      const along = point.x * dx + point.y * dy;
      const across = point.x * dy - point.y * dx;
      safe = Math.min(safe, eyeLimit(along, across, NORMALIZED_CLEARANCE));
    }
    return Math.max(0, safe);
  });
  return { radii: samples, safeRadii };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/shape.ts
var fittedShapes = /* @__PURE__ */ new WeakMap();
function validateRadii(name, values) {
  if (!Array.isArray(values)) {
    throw new TypeError("Expected an array for " + name);
  }
  if (values.length === 0) {
    throw new RangeError(`${name} must contain at least one radius`);
  }
  for (const value of values) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} must contain finite, nonnegative radii`);
    }
  }
}
function fitShape(shape) {
  const cached = fittedShapes.get(shape);
  if (cached) {
    return cached;
  }
  const { radii, safeRadii, zoom, shiftY, faceY = 0, travel = STANDARD_TRAVEL } = shape;
  validateRadii("radii", radii);
  if (safeRadii !== void 0) {
    validateRadii("safeRadii", safeRadii);
  }
  if (!Array.isArray(travel) || travel.length !== 2) {
    throw new TypeError("Expected a travel pair");
  }
  if (![zoom, shiftY, faceY, travel[0], travel[1]].every(Number.isFinite)) {
    throw new RangeError("Shape zoom, shiftY, faceY and travel must be finite");
  }
  if (zoom <= 0) {
    throw new RangeError("Shape must have positive zoom");
  }
  const fitted = { ...radialProfile(radii, safeRadii), zoom, shiftY, faceY, travel };
  fittedShapes.set(shape, fitted);
  return fitted;
}
function blendShapes(from, to, t) {
  if (from === to || t === 0) {
    return from;
  }
  if (t === 1) {
    return to;
  }
  return {
    radii: blendRadii(from.radii, to.radii, t),
    safeRadii: blendRadii(from.safeRadii, to.safeRadii, t),
    faceY: lerp(from.faceY, to.faceY, t),
    travel: [lerp(from.travel[0], to.travel[0], t), lerp(from.travel[1], to.travel[1], t)],
    zoom: lerp(from.zoom, to.zoom, t),
    shiftY: lerp(from.shiftY, to.shiftY, t)
  };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/catalog/colors.ts
var DEFAULT_COLOR = "blue";
var resolveColor = () => true;

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/catalog/contours.ts
var contours = {
  circle: `M 100 0
    C 100 4.363 99.714 8.727 99.145 13.053
    C 98.575 17.379 97.722 21.667 96.593 25.882
    C 95.463 30.097 94.058 34.237 92.388 38.268
    C 90.718 42.3 88.784 46.221 86.603 50
    C 84.421 53.779 81.992 57.415 79.335 60.876
    C 76.679 64.338 73.796 67.625 70.711 70.711
    C 67.625 73.796 64.338 76.679 60.876 79.335
    C 57.415 81.992 53.779 84.421 50 86.603
    C 46.221 88.784 42.3 90.718 38.268 92.388
    C 34.237 94.058 30.097 95.463 25.882 96.593
    C 21.667 97.722 17.379 98.575 13.053 99.145
    C 8.727 99.714 4.363 100 0 100
    C -4.363 100 -8.727 99.714 -13.053 99.145
    C -17.379 98.575 -21.667 97.722 -25.882 96.593
    C -30.097 95.463 -34.237 94.058 -38.268 92.388
    C -42.3 90.718 -46.221 88.784 -50 86.603
    C -53.779 84.421 -57.415 81.992 -60.876 79.335
    C -64.338 76.679 -67.625 73.796 -70.711 70.711
    C -73.796 67.625 -76.679 64.338 -79.335 60.876
    C -81.992 57.415 -84.421 53.779 -86.603 50
    C -88.784 46.221 -90.718 42.3 -92.388 38.268
    C -94.058 34.237 -95.463 30.097 -96.593 25.882
    C -97.722 21.667 -98.575 17.379 -99.145 13.053
    C -99.714 8.727 -100 4.363 -100 0
    C -100 -4.363 -99.714 -8.727 -99.145 -13.053
    C -98.575 -17.379 -97.722 -21.667 -96.593 -25.882
    C -95.463 -30.097 -94.058 -34.237 -92.388 -38.268
    C -90.718 -42.3 -88.784 -46.221 -86.603 -50
    C -84.421 -53.779 -81.992 -57.415 -79.335 -60.876
    C -76.679 -64.338 -73.796 -67.625 -70.711 -70.711
    C -67.625 -73.796 -64.338 -76.679 -60.876 -79.335
    C -57.415 -81.992 -53.779 -84.421 -50 -86.603
    C -46.221 -88.784 -42.3 -90.718 -38.268 -92.388
    C -34.237 -94.058 -30.097 -95.463 -25.882 -96.593
    C -21.667 -97.722 -17.379 -98.575 -13.053 -99.145
    C -8.727 -99.714 -4.363 -100 0 -100
    C 4.363 -100 8.727 -99.714 13.053 -99.145
    C 17.379 -98.575 21.667 -97.722 25.882 -96.593
    C 30.097 -95.463 34.237 -94.058 38.268 -92.388
    C 42.3 -90.718 46.221 -88.784 50 -86.603
    C 53.779 -84.421 57.415 -81.992 60.876 -79.335
    C 64.338 -76.679 67.625 -73.796 70.711 -70.711
    C 73.796 -67.625 76.679 -64.338 79.335 -60.876
    C 81.992 -57.415 84.421 -53.779 86.603 -50
    C 88.784 -46.221 90.718 -42.3 92.388 -38.268
    C 94.058 -34.237 95.463 -30.097 96.593 -25.882
    C 97.722 -21.667 98.575 -17.379 99.145 -13.053
    C 99.714 -8.727 100 -4.363 100 0
    Z`,
  diamond: `M -17.723 -104.748
    C -4.661 -112.82 4.661 -112.82 17.723 -104.748
    C 30.784 -96.676 47.587 -80.533 64.06 -64.06
    C 80.533 -47.587 96.676 -30.784 104.748 -17.723
    C 112.82 -4.661 112.82 4.661 104.748 17.723
    C 96.676 30.784 80.533 47.587 64.06 64.06
    C 47.587 80.533 30.784 96.676 17.723 104.748
    C 4.661 112.82 -4.661 112.82 -17.723 104.748
    C -30.784 96.676 -47.587 80.533 -64.06 64.06
    C -80.533 47.587 -96.676 30.784 -104.748 17.723
    C -112.82 4.661 -112.82 -4.661 -104.748 -17.723
    C -96.676 -30.784 -80.533 -47.587 -64.06 -64.06
    C -47.587 -80.533 -30.784 -96.676 -17.723 -104.748
    Z`,
  squircle: `M 91.74 0
    C 91.74 5.348 91.747 10.696 91.713 16.045
    C 91.68 21.393 91.604 26.742 91.347 32.084
    C 91.09 37.426 90.651 42.762 89.793 48.044
    C 88.935 53.327 87.658 58.556 85.566 63.483
    C 83.474 68.41 80.567 73.036 76.801 76.801
    C 73.036 80.567 68.41 83.474 63.483 85.566
    C 58.556 87.658 53.327 88.935 48.044 89.793
    C 42.762 90.651 37.426 91.09 32.084 91.347
    C 26.742 91.604 21.393 91.68 16.045 91.713
    C 10.696 91.747 5.348 91.74 0 91.74
    C -5.348 91.74 -10.696 91.747 -16.045 91.713
    C -21.393 91.68 -26.742 91.604 -32.084 91.347
    C -37.426 91.09 -42.762 90.651 -48.044 89.793
    C -53.327 88.935 -58.556 87.658 -63.483 85.566
    C -68.41 83.474 -73.036 80.567 -76.801 76.801
    C -80.567 73.036 -83.474 68.41 -85.566 63.483
    C -87.658 58.556 -88.935 53.327 -89.793 48.044
    C -90.651 42.762 -91.09 37.426 -91.347 32.084
    C -91.604 26.742 -91.68 21.393 -91.713 16.045
    C -91.747 10.696 -91.74 5.348 -91.74 0
    C -91.74 -5.348 -91.747 -10.696 -91.713 -16.045
    C -91.68 -21.393 -91.604 -26.742 -91.347 -32.084
    C -91.09 -37.426 -90.651 -42.762 -89.793 -48.044
    C -88.935 -53.327 -87.658 -58.556 -85.566 -63.483
    C -83.474 -68.41 -80.567 -73.036 -76.801 -76.801
    C -73.036 -80.567 -68.41 -83.474 -63.483 -85.566
    C -58.556 -87.658 -53.327 -88.935 -48.044 -89.793
    C -42.762 -90.651 -37.426 -91.09 -32.084 -91.347
    C -26.742 -91.604 -21.393 -91.68 -16.045 -91.713
    C -10.696 -91.747 -5.348 -91.74 0 -91.74
    C 5.348 -91.74 10.696 -91.747 16.045 -91.713
    C 21.393 -91.68 26.742 -91.604 32.084 -91.347
    C 37.426 -91.09 42.762 -90.651 48.044 -89.793
    C 53.327 -88.935 58.556 -87.658 63.483 -85.566
    C 68.41 -83.474 73.036 -80.567 76.801 -76.801
    C 80.567 -73.036 83.474 -68.41 85.566 -63.483
    C 87.658 -58.556 88.935 -53.327 89.793 -48.044
    C 90.651 -42.762 91.09 -37.426 91.347 -32.084
    C 91.604 -26.742 91.68 -21.393 91.713 -16.045
    C 91.747 -10.696 91.74 -5.348 91.74 0
    Z`,
  hexagon: `M 39.932 -93.746
    C 49.918 -92.231 54.915 -89.345 61.22 -81.455
    C 67.524 -73.565 75.136 -60.67 82.623 -47.702
    C 90.109 -34.735 97.471 -21.695 101.152 -12.29
    C 104.833 -2.885 104.833 2.885 101.152 12.29
    C 97.471 21.695 90.109 34.735 82.623 47.702
    C 75.136 60.67 67.524 73.565 61.22 81.455
    C 54.915 89.345 49.918 92.231 39.932 93.746
    C 29.947 95.26 14.973 95.405 0 95.405
    C -14.973 95.405 -29.947 95.26 -39.932 93.746
    C -49.918 92.231 -54.915 89.345 -61.22 81.455
    C -67.524 73.565 -75.136 60.67 -82.623 47.702
    C -90.109 34.735 -97.471 21.695 -101.152 12.29
    C -104.833 2.885 -104.833 -2.885 -101.152 -12.29
    C -97.471 -21.695 -90.109 -34.735 -82.623 -47.702
    C -75.136 -60.67 -67.524 -73.565 -61.22 -81.455
    C -54.915 -89.345 -49.918 -92.231 -39.932 -93.746
    C -29.947 -95.26 -14.973 -95.405 0 -95.405
    C 14.973 -95.405 29.947 -95.26 39.932 -93.746
    Z`
};

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/catalog/shapes.ts
var DEFAULT_SHAPE = "circle";
function presetShape(id, color, faceY = 0, travel = STANDARD_TRAVEL) {
  let profile;
  function geometry() {
    profile ??= pathProfile(contours[id], id === "circle");
    return profile;
  }
  return {
    id,
    color,
    faceY,
    travel,
    zoom: 1,
    shiftY: 0,
    get radii() {
      return geometry().radii;
    },
    get safeRadii() {
      return geometry().safeRadii;
    }
  };
}
var SHAPES = [
  presetShape("circle", DEFAULT_COLOR),
  presetShape("diamond", "green", 0, [0.64, 0.57]),
  presetShape("squircle", "purple"),
  presetShape("hexagon", "turquoise")
];
var findShape = createLookup(SHAPES);
function defineShape(options) {
  checkDefinition(
    options,
    ["name", "radius", "radii", "color", "zoom", "shiftY", "faceY", "travel", "safeRadii"],
    "shape"
  );
  const {
    radius,
    radii,
    zoom = 1,
    shiftY = 0,
    faceY = 0,
    travel = STANDARD_TRAVEL,
    safeRadii,
    color = DEFAULT_COLOR
  } = options;
  if (radius === void 0 === (radii === void 0) || radius !== void 0 && typeof radius !== "function" || radii !== void 0 && !Array.isArray(radii)) {
    throw new TypeError("Provide either radii or radius(angle)");
  }
  if (!resolveColor(color, "light")) {
    throw new TypeError("Invalid shape color");
  }
  const geometry = fitShape({
    radii: radius ? SAMPLE_ANGLES.map((angle) => radius(angle)) : radii,
    zoom,
    shiftY,
    faceY,
    travel,
    ...safeRadii === void 0 ? {} : { safeRadii }
  });
  return Object.freeze({
    ...geometry,
    radii: Object.freeze([...geometry.radii]),
    safeRadii: Object.freeze([...geometry.safeRadii]),
    travel: Object.freeze([...geometry.travel]),
    color,
    name: options.name ?? "custom"
  });
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/gaze.ts
var NATURAL_LOOK = {
  yaw: 0,
  pitch: 0,
  mix: 0,
  spin: 0,
  wander: 1,
  blink: 1
};
function directGaze({ yaw, pitch, roll }, look) {
  return {
    yaw: lerp(yaw, look.yaw, look.mix) - look.spin,
    pitch: lerp(pitch, look.pitch, look.mix),
    roll
  };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/performance.ts
var profiles = {
  natural: { time: 1, energy: 1, soft: [] },
  focus: { time: 0.81, energy: 0.84, soft: ["startle", "hop"] },
  curious: { time: 1.08, energy: 1.11, soft: ["hop"] },
  unsure: { time: 1.09, energy: 0.88, soft: ["work", "startle", "stretch"] },
  smile: { time: 0.96, energy: 0.96, soft: ["think", "shake", "startle", "wink", "stretch"] },
  surprise: { time: 0.9, energy: 0.9, soft: ["idle", "think", "speak", "nod", "shake", "laugh"] },
  concern: { time: 1.18, energy: 0.78, soft: ["work", "startle", "laugh"] },
  firm: { time: 0.94, energy: 0.91, soft: [] },
  drowsy: { time: 1.24, energy: 0.76, soft: ["nod", "tilt"] }
};
var SOFT_GAIN = 0.68;
var SOFT_TIME = 1.08;
function performanceFor(face, id, loop, adapt = true) {
  const style = styleOf(face);
  const expression = style?.preset ?? presetOf(face);
  const profile = profiles[expression];
  const soft = profile.soft.some((item) => item === id);
  return {
    expression,
    blink: style?.blink,
    gain: !adapt ? 1 : (loop ? 1 : style?.amplitude ?? profile.energy) * (soft ? SOFT_GAIN : 1),
    time: loop || !adapt ? 1 : (style?.durationScale ?? profile.time) * (soft ? SOFT_TIME : 1)
  };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/poses.ts
var BLINK_CLOSE = 0.36;
var BLINK_HOLD = 0.09;
var BLINK_OPEN = 1 - BLINK_CLOSE;
var TAKEOVER_PEAK = 0.23;
var TAKEOVER_RELEASE = 0.64;
var LIFT = { smileBend: 0.08, smileWidth: 0.06, round: 0.14, height: 0.22, gap: 0.035 };
var BLINK = { minWidth: 0.283, height: 0.092, widthScale: 0.98, tiltScale: 0.22 };
var SMILE_BLINK = { scale: 0.94, bend: 0.89 };
var DROWSY = eye(0.417, 0.108, 0, -0.08, 0.019);
var WINK = eyePair(0.404, 0.1, 8, 0.071, 0.044);
var NARROW_WINK = eyePair(0.29, 0.086, 5, 0.012, 0.052);
var NEUTRAL = { x: 0, y: 0, turn: 0, squash: 0, scale: 1, ground: 0 };
var SLEEP_GAP = 0.582;
var SLEEP_EYES = eyePair(0.433, 0.106, 0, -0.097, 0.018);
var LIDS = {
  reach: eye(0.405, 0.105, 0, -0.028, 0.021),
  grin: eye(0.411, 0.11, 0, 0.083, 7e-3),
  peek: eye(0.336, 0.096, 0, -0.026, 0.04)
};
function createPose(appearance, profile, time) {
  const { look } = appearance;
  const { expression, gain } = profile;
  const { progress, duration, elapsed, takeover } = time;
  const bump = (start, peak, release, end) => pulse(progress, start, peak, release, end);
  const wave = (phase = 0, cycles = 1) => (1 - Math.cos(TAU * (cycles * progress + phase))) / 2;
  const base = appearance.stance ?? NEUTRAL;
  const strength = appearance.stance ? bump(0, TAKEOVER_PEAK, TAKEOVER_RELEASE, 1) : 1;
  const displacement = takeover * strength;
  const keep = 1 - displacement;
  function move({ x = 0, y = 0, turn = 0, squash = 0, scale = 1, ground = base.ground }, groundWeight = appearance.stance ? takeover : 1) {
    const planted = ground === "plant";
    if (planted && progress === 0) {
      return;
    }
    const offset = planted ? appearance.footOffset?.() ?? 0 : base.y * keep;
    frame.stance = {
      x: x * gain + base.x * keep,
      y: y * gain + offset,
      turn: turn * gain + base.turn * keep,
      squash: squash * gain + base.squash * keep,
      scale: lerp(1, scale, gain) * lerp(base.scale, 1, displacement),
      ground: planted ? 1 : lerp(base.ground, ground, groundWeight * strength)
    };
  }
  function aim(yaw, pitch, weight = 1, roll = frame.gaze.roll) {
    const { gaze } = frame;
    frame.gaze = {
      yaw: lerp(gaze.yaw, yaw, weight),
      pitch: lerp(gaze.pitch, pitch, weight),
      roll: lerp(gaze.roll, roll, weight)
    };
  }
  function changeEyes(change) {
    const { eyes } = frame;
    frame.eyes = [change(eyes[0], 0), change(eyes[1], 1)];
  }
  function liftEyes(amount, widen = 0) {
    changeEyes((shape) => {
      if (expression === "smile") {
        return {
          ...shape,
          bend: (shape.bend ?? 0) * (1 + LIFT.smileBend * amount),
          width: shape.width * (1 + LIFT.smileWidth * amount)
        };
      }
      const round = expression === "surprise";
      return {
        ...shape,
        width: shape.width * (1 + (round ? LIFT.round : widen) * amount),
        height: shape.height * (1 + (round ? LIFT.round : LIFT.height) * amount)
      };
    });
    frame.gap += LIFT.gap * amount;
  }
  function closedEye(shape, index, mode) {
    if (mode === "wink") {
      if (expression === "smile" || expression === "drowsy" || expression === "unsure") {
        const lid = NARROW_WINK[index];
        return { ...lid, dy: (shape.dy ?? 0) + (lid.dy ?? 0) };
      }
      return WINK[index];
    }
    if (mode !== "blink") {
      return LIDS[mode];
    }
    if (profile.blink) {
      const target = profile.blink(shape, index === 0 ? "left" : "right");
      if (!validEye(target)) {
        throw new RangeError("Invalid blink target");
      }
      return target;
    }
    if (expression === "smile") {
      return {
        ...shape,
        width: shape.width * SMILE_BLINK.scale,
        height: shape.height * SMILE_BLINK.scale,
        bend: (shape.bend ?? 0) * SMILE_BLINK.bend
      };
    }
    if (expression === "drowsy") {
      return { ...DROWSY, dy: (shape.dy ?? 0) + (DROWSY.dy ?? 0) };
    }
    return eye(
      Math.max(BLINK.minWidth, shape.width * BLINK.widthScale),
      BLINK.height,
      shape.tilt * BLINK.tiltScale,
      0,
      shape.dy
    );
  }
  function shut(amount, which = -1, mode = "blink") {
    if (amount > 0) {
      changeEyes(
        (shape, index) => which === -1 || index === which ? blendEyes(shape, closedEye(shape, index, mode), amount) : shape
      );
    }
  }
  function blink(peak, blinkDuration, period = duration) {
    const clock = elapsed % period;
    const start = peak - BLINK_CLOSE * blinkDuration;
    if (appearance.suppressBlink?.(start - clock)) {
      return 0;
    }
    return pulse(
      clock,
      start,
      peak,
      peak + BLINK_HOLD * blinkDuration,
      peak + BLINK_OPEN * blinkDuration
    ) * look.blink;
  }
  const frame = {
    gaze: appearance.gaze,
    eyes: appearance.eyes,
    gap: appearance.gap,
    stance: base,
    look,
    expression,
    get direction() {
      if (appearance.direction === void 0) {
        throw new TypeError("Only actions have a direction");
      }
      return appearance.direction;
    },
    level: appearance.level,
    input: appearance.input ?? 0,
    idleOffset: appearance.idleOffset ?? 0,
    gain,
    bump,
    wave,
    move,
    aim,
    changeEyes,
    liftEyes,
    shut,
    blink,
    scheduleBlink(timing) {
      checkFields(timing, ["at", "duration"], "blink");
      const blinkDuration = checkNumber(
        timing.duration,
        "blink duration",
        Number.MIN_VALUE,
        duration
      );
      const peak = checkNumber(
        timing.at,
        "blink peak",
        blinkDuration * BLINK_CLOSE,
        duration - blinkDuration * BLINK_OPEN
      );
      shut(blink(peak, blinkDuration));
    },
    rest() {
      frame.eyes = SLEEP_EYES;
      frame.gap = SLEEP_GAP;
    }
  };
  return frame;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/define.ts
var HANDOFF_LIMIT = 0.41;
function createClip(source) {
  const { id, duration, poster, loop = true, follow = false, takeover = 0, adapt = true } = source;
  function pose(seconds, appearance) {
    const elapsed = Math.max(0, seconds);
    const progress = (loop ? elapsed % duration : Math.min(elapsed, duration)) / duration;
    const profile = performanceFor(appearance.character, id, loop, adapt);
    const frame = createPose(appearance, profile, { progress, duration, elapsed, takeover });
    if (follow) {
      frame.gaze = directGaze(frame.gaze, appearance.look);
    }
    source.pose(progress, frame);
    const { gaze, gap, eyes, stance } = frame;
    return { gaze, gap, eyes, stance };
  }
  function durationFor(face) {
    return duration * performanceFor(face, id, loop, adapt).time;
  }
  return {
    id,
    duration,
    durationFor,
    follow,
    pose,
    posterFor: (face) => poster * (face ? durationFor(face) : duration),
    morph: source.morph,
    handoffLimit: source.handoffLimit ?? HANDOFF_LIMIT,
    allowActions: source.allowActions ?? true,
    direction: source.direction,
    protectBlink: source.protectBlink
  };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/author.ts
var CLIP = /* @__PURE__ */ Symbol("clip");
function clipOf(value, kind) {
  return value?.kind === kind ? value[CLIP] : void 0;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/hop.ts
var TAKEOFF = 0.232;
var AIR_TIME = 0.468;
var CONTACT = 0.08;
var TRAVEL = { x: 0.041, y: -0.218 };
var SMILE_BEND = 0.015;
var TURN = { coil: -1.6, flight: 4.8, land: -1.9 };
var PITCH = { rise: 9, land: -3.5 };
var SQUASH = { coil: 0.119, push: -0.039, stretch: -0.034, land: 0.101, rebound: -0.019 };
var hop = createClip({
  id: "hop",
  duration: 0.86,
  morph: 0.21,
  poster: 0.47,
  loop: false,
  takeover: 0.82,
  pose(progress, frame) {
    const coil = frame.bump(0, 0.141, 0.146, 0.305);
    const push = frame.bump(0.158, 0.322, 0.322, 0.452);
    const land = frame.bump(0.626, 0.769, 0.769, 0.903);
    const rebound = frame.bump(0.811, 0.909, 0.909, 1);
    const flight = clamp((progress - TAKEOFF) / AIR_TIME);
    const edge = Math.min(flight, 1 - flight);
    const phase = edge < CONTACT ? edge ** 2 * (2 - edge / CONTACT) / CONTACT : edge;
    const height = 4 * phase * (1 - phase);
    const rise = frame.bump(0.05, 0.25, 0.355, 0.716);
    const stretch = frame.bump(0.514, 0.621, 0.63, 0.767);
    frame.aim(frame.gaze.yaw, frame.gaze.pitch + PITCH.rise * rise + PITCH.land * land);
    frame.move({
      x: TRAVEL.x * height,
      y: TRAVEL.y * height,
      turn: TURN.coil * coil + TURN.flight * height + TURN.land * land,
      squash: SQUASH.coil * coil + SQUASH.push * push + SQUASH.stretch * stretch + SQUASH.land * land + SQUASH.rebound * rebound,
      ground: 1 - height
    });
    if (frame.expression === "smile") {
      const bend = SMILE_BEND * frame.bump(0.161, 0.355, 0.55, 0.715);
      frame.changeEyes((eye2) => ({ ...eye2, bend: (eye2.bend ?? 0) + bend }));
    }
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/idle.ts
var FIRST_BLINK = 0.157;
var SECOND_BLINK = 0.205;
var DRIFT = { x: 0.012, turn: 0.93, yaw: 4.5 };
var BREATH = { squash: 0.019, pitch: 1.7 };
var idle = createClip({
  id: "idle",
  duration: 7.6,
  morph: 0.3,
  poster: 0,
  follow: true,
  pose(_progress, frame) {
    const breath = 0.62 * frame.wave(0, 2) + 0.38 * frame.wave(0, 3);
    const drift = frame.bump(0.12, 0.19, 0.337, 0.43) - frame.bump(0.635, 0.68, 0.81, 0.93);
    frame.move({
      x: DRIFT.x * drift,
      turn: DRIFT.turn * drift,
      squash: -BREATH.squash * breath,
      ground: 1
    });
    frame.aim(
      frame.gaze.yaw + DRIFT.yaw * drift * frame.look.wander,
      frame.gaze.pitch + BREATH.pitch * breath * frame.look.wander
    );
    frame.shut(
      frame.blink(1.86 + frame.idleOffset, FIRST_BLINK) + frame.blink(5.93 - frame.idleOffset, SECOND_BLINK)
    );
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/laugh.ts
var GRIN = { width: 0.092, height: 0.017, bend: 0.048, bounce: 0.018, gap: 0.702 };
var PITCH2 = { rest: 9, lift: 5 };
var TURN2 = { first: -3.8, second: 3 };
var SQUASH2 = { beat: 0.075, grin: -0.032 };
var laugh = createClip({
  id: "laugh",
  duration: 1.05,
  morph: 0.24,
  poster: 0.23,
  loop: false,
  takeover: 0.51,
  protectBlink: { until: 0.8 },
  pose(_progress, frame) {
    const grin = frame.bump(0, 0.169, 0.636, 0.991);
    const first = frame.bump(0.054, 0.222, 0.236, 0.379);
    const second = 0.67 * frame.bump(0.339, 0.501, 0.523, 0.713);
    const beat = first + second;
    const intensity = frame.expression === "concern" ? 0.36 : frame.expression === "firm" ? 0.67 : 0.92;
    const smile = intensity * grin;
    frame.shut(smile, -1, "grin");
    frame.changeEyes((eye2) => ({
      ...eye2,
      width: eye2.width + GRIN.width * smile,
      height: eye2.height + GRIN.height * smile,
      bend: (eye2.bend ?? 0) + GRIN.bend * smile + GRIN.bounce * beat
    }));
    frame.gap = lerp(frame.gap, GRIN.gap, smile);
    frame.aim(0, PITCH2.rest + PITCH2.lift * beat, smile, 0);
    frame.move({
      turn: TURN2.first * first + TURN2.second * second,
      squash: SQUASH2.beat * beat + SQUASH2.grin * grin,
      ground: "plant"
    });
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/listen.ts
var BLINK_DURATION = 0.148;
var REST = { x: -0.043, turn: -5.1, scale: 1.054 };
var LEAN = { x: -0.037, y: 9e-3, turn: -3.6, squash: 0.024, scale: 0.032 };
var LIFT2 = { rest: 0.42, extra: 0.31 };
var BREATH_SQUASH = 0.013;
var GAZE = { yaw: -4.5, lean: -3.5, pitch: 1, breath: 0.95, roll: 1.5 };
var listen = createClip({
  id: "listen",
  duration: 4.8,
  morph: 0.26,
  poster: 0.55,
  pose(_progress, frame) {
    const preview = 0.74 * frame.bump(0.04, 0.142, 0.22, 0.38) + frame.bump(0.43, 0.48, 0.65, 0.78) + 0.61 * frame.bump(0.79, 0.836, 0.86, 0.98);
    const volume = lerp(preview, frame.level ?? 0, frame.input);
    const breath = frame.wave(0, 2);
    frame.aim(GAZE.yaw + GAZE.lean * volume, GAZE.pitch + GAZE.breath * breath, 0.96, GAZE.roll);
    frame.liftEyes(LIFT2.rest + LIFT2.extra * volume);
    frame.move({
      x: REST.x + LEAN.x * volume,
      y: LEAN.y * volume,
      turn: REST.turn + LEAN.turn * volume,
      squash: LEAN.squash * volume - BREATH_SQUASH * breath,
      scale: REST.scale + LEAN.scale * volume
    });
    frame.shut(frame.blink(1.94, BLINK_DURATION) * (1 - volume));
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/nod.ts
var PITCH3 = { anticipation: 4, dip: -22, settle: 3 };
var SMILE_TURN = 2.1;
var SQUASH3 = { dip: 0.114, focus: 0.013, anticipation: -0.013, settle: -0.019 };
var nod = createClip({
  id: "nod",
  duration: 0.62,
  morph: 0.235,
  handoffLimit: 0.48,
  poster: 0.38,
  loop: false,
  takeover: 0.12,
  pose(_progress, frame) {
    const dip = frame.bump(0.083, 0.351, 0.412, 0.79);
    const gazeDip = frame.bump(0.016, 0.32, 0.37, 0.74);
    const anticipation = frame.bump(0, 0.105, 0.105, 0.21);
    const settle = frame.bump(0.611, 0.786, 0.786, 1);
    frame.aim(
      frame.gaze.yaw,
      frame.gaze.pitch + PITCH3.anticipation * anticipation + PITCH3.dip * gazeDip + PITCH3.settle * settle
    );
    const focusDip = frame.expression === "focus" ? SQUASH3.focus * frame.bump(0.11, 0.33, 0.4, 0.58) : 0;
    const turn = frame.expression === "smile" ? SMILE_TURN * frame.bump(0.06, 0.32, 0.5, 0.91) : 0;
    if (frame.expression === "drowsy") {
      frame.shut(0.76 * frame.bump(0.08, 0.36, 0.45, 0.73));
    }
    const squash = SQUASH3.dip * dip + focusDip + SQUASH3.anticipation * anticipation + SQUASH3.settle * settle;
    frame.move({ turn, squash, ground: "plant" });
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/sleep.ts
var INHALE = 0.415;
var GAZE2 = { yaw: -4, pitch: -13, roll: 1 };
var REST2 = { x: -0.044, turn: -9.5, squash: 0.142 };
var BREATH2 = { pitch: 1.5, turn: 1.4, squash: 0.059 };
var sleep = createClip({
  id: "sleep",
  duration: 4.4,
  morph: 0.46,
  poster: 0.2,
  allowActions: false,
  pose(progress, frame) {
    const breath = ease(progress, 0, INHALE) - ease(progress, INHALE, 1);
    const sway = Math.sin(TAU * progress);
    frame.rest();
    frame.aim(GAZE2.yaw, GAZE2.pitch + BREATH2.pitch * breath, 1, GAZE2.roll);
    frame.move({
      x: REST2.x,
      turn: REST2.turn + BREATH2.turn * sway,
      squash: REST2.squash - BREATH2.squash * breath,
      ground: 1
    });
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/speak.ts
var PREVIEW_BLINK = 0.196;
var LIVE_BLINK = 0.18;
var LIVE_PERIOD = 6.4;
var REST_PITCH = 2;
var OPENING = { yaw: 2.2, pitch: 4, lift: 0.21 };
var ENDING = { yaw: -1.5, pitch: -2.6, lift: 0.09 };
var PRESENCE = { turn: 0.46, scale: 9e-3 };
var FIRST = { x: 0.032, turn: 1.55, squash: -9e-3, scale: 0.017 };
var SECOND = { x: 8e-3, turn: 0.42, squash: -5e-3, scale: 0.012 };
var speak = createClip({
  id: "speak",
  duration: 5.2,
  morph: 0.32,
  poster: 0.18,
  pose(_progress, frame) {
    const level = frame.level ?? 0;
    const opening = lerp(frame.bump(0, 0.138, 0.188, 0.417), level, frame.input);
    const ending = (1 - frame.input) * frame.bump(0.456, 0.612, 0.708, 0.963);
    frame.aim(
      OPENING.yaw * opening + ENDING.yaw * ending,
      REST_PITCH + OPENING.pitch * opening + ENDING.pitch * ending,
      0.94,
      0
    );
    frame.liftEyes(OPENING.lift * opening + ENDING.lift * ending);
    const previewBlink = frame.blink(2.28, PREVIEW_BLINK);
    const liveBlink = (1 - level) * frame.blink(4.02, LIVE_BLINK, LIVE_PERIOD);
    frame.shut(lerp(previewBlink, liveBlink, frame.input));
    const presence = lerp(frame.bump(0, 0.13, 0.81, 1), level, frame.input);
    const first = lerp(frame.bump(0.016, 0.166, 0.21, 0.455), level, frame.input);
    const second = (1 - frame.input) * frame.bump(0.472, 0.648, 0.721, 0.974);
    frame.move({
      x: FIRST.x * first + SECOND.x * second,
      turn: PRESENCE.turn * presence + FIRST.turn * first + SECOND.turn * second,
      squash: FIRST.squash * first + SECOND.squash * second,
      scale: 1 + PRESENCE.scale * presence + FIRST.scale * first + SECOND.scale * second,
      ground: 1
    });
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/startle.ts
var GAZE3 = { yaw: 8, pitch: 6, roll: 1 };
var EYES = { narrow: 0.27, height: 0.204, widen: 0.28, gap: 0.028 };
var CHARGE = { y: 0.014, squash: 0.02 };
var RECOIL = { x: -0.148, y: -0.153, turn: -7.8, squash: -0.049, shrink: 0.077 };
var SETTLE = { x: 0.015, y: 0.027, turn: 1.1, squash: 0.024 };
var startle = createClip({
  id: "startle",
  duration: 0.7,
  morph: 0.29,
  poster: 0.29,
  loop: false,
  takeover: 0.76,
  protectBlink: { until: 0.62 },
  pose(_progress, frame) {
    const charge = frame.bump(0, 0.077, 0.077, 0.163);
    const recoil = frame.bump(0.048, 0.232, 0.406, 0.877);
    const alert = frame.bump(0.012, 0.158, 0.507, 0.961);
    const settle = frame.bump(0.64, 0.81, 0.81, 1);
    frame.aim(GAZE3.yaw, GAZE3.pitch, 0.63 * alert, GAZE3.roll);
    if (frame.expression === "smile") {
      frame.changeEyes((eye2) => ({
        ...eye2,
        bend: (eye2.bend ?? 0) * (1 - alert),
        width: eye2.width * (1 - EYES.narrow * alert),
        height: eye2.height + EYES.height * alert,
        oval: lerp(eye2.oval ?? 0, 1, alert)
      }));
    } else {
      frame.liftEyes(0.99 * alert, EYES.widen);
    }
    frame.move({
      x: RECOIL.x * recoil + SETTLE.x * settle,
      y: RECOIL.y * recoil + CHARGE.y * charge + SETTLE.y * settle,
      turn: RECOIL.turn * recoil + SETTLE.turn * settle,
      squash: CHARGE.squash * charge + RECOIL.squash * recoil + SETTLE.squash * settle,
      scale: 1 - RECOIL.shrink * recoil,
      ground: 0
    });
    if (frame.expression === "surprise") {
      frame.gap += EYES.gap * frame.bump(0.087, 0.18, 0.42, 0.75);
    }
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/think.ts
var FIRST_BLINK2 = 0.172;
var SECOND_BLINK2 = 0.163;
var GAZE4 = { yaw: -21, sweep: 40, pitch: 24, rise: 3, dip: 6, roll: -3, twist: 6 };
var HEAD = { x: -0.05, travel: 0.094, y: -0.036, turn: -6.2, sweep: 13.4, squash: -0.012 };
var think = createClip({
  id: "think",
  duration: 5.6,
  morph: 0.32,
  poster: 0.57,
  pose(_progress, frame) {
    const gaze = frame.bump(0.31, 0.394, 0.675, 0.797);
    const head = frame.bump(0.325, 0.459, 0.691, 0.867);
    const dip = frame.bump(0.47, 0.61, 0.69, 0.755);
    const breath = frame.wave(0.05, 2);
    frame.aim(
      GAZE4.yaw + GAZE4.sweep * gaze,
      GAZE4.pitch + GAZE4.rise * breath - GAZE4.dip * dip,
      0.94,
      GAZE4.roll + GAZE4.twist * gaze
    );
    frame.move({
      x: HEAD.x + HEAD.travel * head,
      y: HEAD.y * breath,
      turn: HEAD.turn + HEAD.sweep * head,
      squash: HEAD.squash * breath
    });
    frame.shut(frame.blink(1.69, FIRST_BLINK2) + frame.blink(4.34, SECOND_BLINK2));
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/wink.ts
var HEAD2 = { x: 0.018, y: -0.017, turn: 3.6, rebound: 0.52, squash: 0.012 };
var wink = createClip({
  id: "wink",
  duration: 0.48,
  morph: 0.18,
  poster: 0.35,
  loop: false,
  takeover: 0,
  protectBlink: { until: 1, tail: 0.12 },
  pose(_progress, frame) {
    const closure = frame.bump(0.063, 0.263, 0.45, 0.76);
    const tip = frame.bump(8e-3, 0.339, 0.466, 0.973);
    const rebound = frame.bump(0.7, 0.837, 0.837, 1);
    const side = frame.expression === "unsure" ? -1 : 1;
    frame.shut(closure, Number(side > 0), "wink");
    frame.move({
      x: side * HEAD2.x * tip,
      y: HEAD2.y * tip,
      turn: side * (HEAD2.turn * tip - HEAD2.rebound * rebound),
      squash: HEAD2.squash * closure
    });
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/work.ts
var BLINK_DURATION2 = 0.145;
var GAZE5 = { yaw: -18, sweep: 36, pitch: -13, drop: 8 };
var REST3 = { x: -0.032, turn: -1.8, squash: 0.047 };
var SCAN = { x: 0.075, y: 0.011, turn: 3.9, squash: 0.022 };
var work = createClip({
  id: "work",
  duration: 3.2,
  morph: 0.36,
  poster: 0.315,
  pose(progress, frame) {
    const firstLine = 0.54 * ease(progress, 0.085, 0.165) + 0.46 * ease(progress, 0.241, 0.321) - ease(progress, 0.376, 0.444);
    const secondLine = 0.63 * ease(progress, 0.524, 0.594) + 0.29 * ease(progress, 0.684, 0.747) - 0.92 * ease(progress, 0.809, 0.886);
    const lineDrop = frame.bump(0.38, 0.457, 0.783, 0.864);
    const scan = frame.bump(0.109, 0.35, 0.36, 0.526) + frame.bump(0.53, 0.756, 0.8, 0.967);
    frame.aim(
      GAZE5.yaw + GAZE5.sweep * (firstLine + secondLine),
      GAZE5.pitch - GAZE5.drop * lineDrop,
      0.96,
      0
    );
    frame.move({
      x: REST3.x + SCAN.x * scan,
      y: SCAN.y * lineDrop,
      turn: REST3.turn + SCAN.turn * scan,
      squash: REST3.squash + SCAN.squash * lineDrop,
      ground: 1
    });
    frame.shut(frame.blink(2.96, BLINK_DURATION2));
  }
});

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/states/index.ts
var behaviors = [idle, listen, think, work, speak, sleep];
var gestures = [nod, startle, hop, laugh, wink];
var STATES = Object.freeze(
  behaviors.map(
    ({ id, duration, posterFor, follow }) => Object.freeze({ id, duration, poster: posterFor(), follow })
  )
);
var ACTIONS = Object.freeze(
  gestures.map(
    ({ id, duration, posterFor, durationFor }) => Object.freeze({ id, duration, posterFor, durationFor })
  )
);
var DEFAULT_STATE = "idle";
var findAction = createLookup(gestures);
var findState = createLookup(behaviors);
function resolveState(value) {
  const clip = typeof value === "string" ? findState(value) : clipOf(value, "state");
  if (!clip) {
    throw new TypeError("Expected a behavior or built-in state ID");
  }
  return clip;
}
function resolveAction(value, direction) {
  if (direction !== void 0 && direction !== "left" && direction !== "right") {
    throw new TypeError("Expected left or right");
  }
  const clip = typeof value === "string" ? findAction(value) : clipOf(value, "action");
  if (!clip) {
    throw new TypeError("Expected a gesture or built-in action ID");
  }
  return clip;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/body.ts
var LIMIT = VIEW_EXTENT / 2 - 0.065;
var FIT_STEPS = 10;
var directions = SAMPLE_ANGLES.map((angle) => [Math.cos(angle), Math.sin(angle)]);
function fitBody(shape, stance, lean) {
  const { radii, zoom, shiftY } = shape;
  const { turn, squash, scale, ground } = stance;
  if (squash <= -1 || scale <= 0 || !Object.values(stance).every(Number.isFinite)) {
    throw new RangeError("Expected a finite pose with positive body dimensions");
  }
  const x = stance.x + (lean?.x ?? 0);
  const roll = radians(turn) + (lean?.roll ?? 0);
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  const bodyScale = scale * zoom;
  const offset = stance.y + shiftY + (lean?.y ?? 0);
  function bounds(width) {
    const scaleX = bodyScale * width;
    const scaleY = bodyScale / width;
    let left = 0, right = 0, low = 0, high = 0, foot = 0;
    for (let i = 0; i < radii.length; i++) {
      const r = radii[i];
      const dx = r * directions[i][0] * scaleX;
      const restY = r * directions[i][1];
      const dy = restY * scaleY;
      const px = dx * cos - dy * sin;
      const py = dx * sin + dy * cos;
      left = Math.min(left, px);
      right = Math.max(right, px);
      low = Math.min(low, py);
      high = Math.max(high, py);
      foot = Math.max(foot, restY);
    }
    foot *= zoom;
    const lift = offset + (foot - high) * ground;
    return { left, right, low, high, lift, scaleX, scaleY, foot };
  }
  function overflow(test) {
    return squash < 0 ? Math.max(test.high + test.lift, -test.low - test.lift) > LIMIT : Math.max(test.right + x, -test.left - x) > LIMIT;
  }
  let fit = bounds(1 + squash);
  if (squash !== 0 && overflow(fit)) {
    let safe = 1;
    let excess = 1 + squash;
    for (let i = 0; i < FIT_STEPS; i++) {
      const mid = (safe + excess) / 2;
      if (overflow(bounds(mid))) {
        excess = mid;
      } else {
        safe = mid;
      }
    }
    fit = bounds(safe);
  }
  const span = Math.max(fit.right - fit.left, fit.high - fit.low);
  if (span > 2 * LIMIT) {
    const shrink = 2 * LIMIT / span;
    fit.left *= shrink;
    fit.right *= shrink;
    fit.low *= shrink;
    fit.high *= shrink;
    fit.scaleX *= shrink;
    fit.scaleY *= shrink;
    fit.lift = offset + (fit.foot - fit.high) * ground;
  }
  return {
    ...fit,
    roll,
    x: clamp(x, -LIMIT - fit.left, LIMIT - fit.right),
    y: clamp(fit.lift, -LIMIT - fit.low, LIMIT - fit.high)
  };
}
function footOffset(shape, stance, lean) {
  const fit = fitBody(shape, stance, lean);
  return fit.y - shape.shiftY - (lean?.y ?? 0) + (fit.high - fit.foot);
}
function bodyMotion(shape, stance, lean) {
  const { x, y, scaleX, scaleY, roll } = fitBody(shape, stance, lean);
  return { x, y, scaleX, scaleY, roll };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/animation/envelope.ts
var SPEAK_RATE = 26;
var DEFAULT_RATE = 11;
var HANDOFF = 0.75;
function createEnvelope(origin, speaking, initial) {
  const rate = speaking ? SPEAK_RATE : DEFAULT_RATE;
  let liveAt = initial === void 0 ? void 0 : origin;
  let level = initial;
  let changedAt = origin;
  let first = 0;
  let second = 0;
  let third = 0;
  function integrate(now) {
    const target = level ?? 0;
    const t = rate * Math.max(0, now - changedAt);
    if (t === 0) {
      return [first, second, third];
    }
    const decay = Math.exp(-t);
    if (decay === 0) {
      return [target, target, target];
    }
    const a = first - target;
    const b = second - target;
    return [
      target + a * decay,
      target + (b + a * t) * decay,
      target + (third - target + (b + a * t / 2) * t) * decay
    ];
  }
  function set(value, now) {
    if (value === level) {
      return;
    }
    if (value !== void 0) {
      liveAt ??= now;
    }
    [first, second, third] = integrate(now);
    if (value === void 0) {
      first = third;
      second = third;
    }
    level = value;
    changedAt = now;
  }
  function at(now) {
    if (liveAt === void 0) {
      return {};
    }
    const duration = Math.min(HANDOFF, liveAt - origin);
    const input = duration <= 0 ? 1 : ease(now - liveAt, 0, duration);
    return input === 0 ? {} : { level: integrate(now)[2], input };
  }
  return { at, set };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/animation/loop.ts
var TIME_EPSILON = 1e-9;
function createLoop(state, startedAt, idleOffset, level) {
  const morphEnd = startedAt + state.morph;
  const envelope = createEnvelope(startedAt, state.id === "speak", level);
  let guards = [];
  function protect(now, until = now) {
    guards = guards.filter((guard) => guard.until + state.duration >= now);
    const last = guards.at(-1);
    if (last && last.until >= now) {
      last.until = until;
    } else if (until > now) {
      guards.push({ from: now, until });
    }
  }
  function pose(now, input, voice = envelope.at(now)) {
    return state.pose(now - startedAt, {
      ...input,
      idleOffset,
      ...voice,
      suppressBlink(onset) {
        const time = now + onset;
        return guards.some(
          ({ from, until }) => time >= from - TIME_EPSILON && time <= until + TIME_EPSILON
        );
      }
    });
  }
  function leave(now) {
    protect(now);
    const voice = envelope.at(now);
    return { pose: (time, input) => pose(time, input, voice), protect };
  }
  return {
    state,
    startedAt,
    morphEnd,
    voiceAt: envelope.at,
    setLevel: envelope.set,
    pose,
    protect,
    leave
  };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/eye.ts
var OUTLINE_LIMIT = 2;
var outlines = [];
var ROUND_EPSILON = 1e-5;
var MIN_SPAN = 1e-6;
var MIN_RISE = 1e-8;
var ELLIPSE_THRESHOLD = 0.999;
var MAX_RISE_RATIO = 0.91;
var CURVATURE_LIMIT = 2.15;
var STEPS_PER_SEGMENT = 10;
var QUARTER = 4 / 3 * Math.tan(Math.PI / 8);
var EIGHTH = 4 / 3 * Math.tan(Math.PI / 16);
function ellipse(rx, ry) {
  function anchor(angle, handle) {
    return {
      x: rx * (Math.sin(angle) + handle * EIGHTH * Math.cos(angle)),
      y: ry * (-Math.cos(angle) + handle * EIGHTH * Math.sin(angle))
    };
  }
  const controls = [anchor(0, 0)];
  for (let i = 0; i < 8; i++) {
    const start = i * Math.PI / 4;
    const end = start + Math.PI / 4;
    controls.push(anchor(start, 1), anchor(end, -1), anchor(end, 0));
  }
  return controls;
}
function eyeCurve({ width, height, bend = 0, oval = 0 }) {
  if (Math.abs(width - height) < ROUND_EPSILON || oval > ELLIPSE_THRESHOLD) {
    return ellipse(width / 2, height / 2);
  }
  const vertical = height > width;
  const length = Math.max(width, height);
  const radius = Math.min(width, height) / 2;
  const half = Math.max(MIN_SPAN, (length / 2 - radius) * (1 - oval));
  const stretch = length / (2 * (half + radius));
  const limit = vertical ? 0 : Math.min(half * MAX_RISE_RATIO, half ** 2 / (CURVATURE_LIMIT * radius));
  const rise = clamp(bend, -limit, limit);
  const angle = 2 * Math.atan(rise / half);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const handle = 4 / 3 * Math.tan(angle / 4);
  const mid = Math.abs(rise) < MIN_RISE ? half / 3 : handle * (half ** 2 + rise ** 2) / (2 * rise);
  const outer = mid + handle * radius;
  const inner = mid - handle * radius;
  function end(tangent, normal) {
    return {
      x: half + tangent * cos + normal * sin,
      y: rise / 2 + tangent * sin - normal * cos
    };
  }
  const cap = radius * QUARTER;
  const right = [
    { x: 0, y: -rise / 2 - radius },
    { x: outer, y: -rise / 2 - radius },
    end(-outer, radius),
    end(0, radius),
    end(cap, radius),
    end(radius, cap),
    end(radius, 0),
    end(radius, -cap),
    end(cap, -radius),
    end(0, -radius),
    end(-inner, -radius),
    { x: inner, y: -rise / 2 + radius },
    { x: 0, y: -rise / 2 + radius }
  ];
  const left = right.slice(0, -1).reverse().map(({ x, y }) => ({ x: -x, y }));
  return [...right, ...left].map(
    ({ x, y }) => vertical ? { x: -y, y: x * stretch } : { x: x * stretch, y }
  );
}
function eyeOutline(eye2) {
  const { width, height, bend = 0, oval = 0 } = eye2;
  for (const cached of outlines) {
    if (cached.width === width && cached.height === height && cached.bend === bend && cached.oval === oval) {
      return cached.points;
    }
  }
  const points = sampleCubics(eyeCurve(eye2), STEPS_PER_SEGMENT);
  if (outlines.length === OUTLINE_LIMIT) {
    outlines.shift();
  }
  outlines.push({ width, height, bend, oval, points });
  return points;
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/geometry/projection.ts
var PROJECTION_WEIGHT = 0.68;
var FRONT_WEIGHT = 1 - PROJECTION_WEIGHT;
var TANGENT_X = 0.964;
var TANGENT_Z = 0.265;
var MIN_GAP = 0.18;
var INSET = 1 - 1e-10;
function projectEyes(face, shape) {
  const { yaw, pitch, roll } = face.gaze;
  const sy = Math.sin(radians(yaw));
  const cy = Math.cos(radians(yaw));
  const sp = Math.sin(radians(pitch));
  const cp = Math.cos(radians(pitch));
  const sr = Math.sin(radians(roll));
  const cr = Math.cos(radians(roll));
  const rightX = cy * cr + sy * sp * sr;
  const rightY = cp * sr;
  const downX = (sy * sp * cr - cy * sr) * PROJECTION_WEIGHT;
  const downY = PROJECTION_WEIGHT * cp * cr + FRONT_WEIGHT;
  const { gap } = face;
  function project(eye2, side) {
    const acrossX = PROJECTION_WEIGHT * (rightX * TANGENT_X - side * sy * cp * TANGENT_Z) + FRONT_WEIGHT * TANGENT_X;
    const acrossY = PROJECTION_WEIGHT * (rightY * TANGENT_X + side * sp * TANGENT_Z);
    const cos = Math.cos(radians(eye2.tilt));
    const sin = Math.sin(radians(eye2.tilt));
    const a = acrossX * cos + downX * sin;
    const b = acrossY * cos + downY * sin;
    const c = (downX * cos - acrossX * sin) * eye2.open;
    const d = (downY * cos - acrossY * sin) * eye2.open;
    let inner = -Infinity;
    if (!Number.isFinite(a + b + c + d)) {
      throw new RangeError("Eye transform must be finite");
    }
    const points = eyeOutline(eye2).map(({ x, y }) => {
      const px = a * x + c * y;
      inner = Math.max(inner, -side * px);
      return { x: px, y: b * x + d * y };
    });
    return {
      width: eye2.width,
      height: eye2.height,
      matrix: [a, b, c, d],
      points,
      inner,
      y: (eye2.dy ?? 0) + side * gap * rightY / 2
    };
  }
  const left = project(face.eyes[0], -1);
  const right = project(face.eyes[1], 1);
  const half = Math.max(rightX * gap, left.inner + right.inner + MIN_GAP) / 2;
  const eyes = [
    { ...left, x: -half },
    { ...right, x: half }
  ];
  return { eyes, dx: sy * cp * shape.travel[0], dy: -sp * shape.travel[1] };
}
function fitEyes(face, shape) {
  const { eyes, dx, dy } = projectEyes(face, shape);
  const { faceY, safeRadii } = shape;
  let size = 1;
  for (const eye2 of eyes) {
    for (const point of eye2.points) {
      const x = dx + eye2.x + point.x;
      const y = faceY + dy + eye2.y + point.y;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new RangeError("Eye coordinates must be finite");
      }
      const angle = Math.atan2(y, x);
      const limit = Math.min(radiusAt(safeRadii, angle), radiusAt(shape.radii, angle));
      if (limit <= 0) {
        return [];
      }
      const radius = Math.hypot(x, y);
      if (radius > 0) {
        size = Math.min(size, limit * INSET / radius);
      }
    }
  }
  if (!(size > 0)) {
    return [];
  }
  return eyes.map((eye2) => {
    const x = (dx + eye2.x) * size;
    const y = (faceY + dy + eye2.y) * size;
    const [a, b, c, d] = eye2.matrix;
    return {
      x,
      y,
      width: eye2.width,
      height: eye2.height,
      matrix: [a * size, b * size, c * size, d * size],
      points: eye2.points.map((point) => ({ x: x + size * point.x, y: y + size * point.y }))
    };
  });
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/animation/snapshot.ts
function capturePose(pose, reference) {
  const { gaze } = pose;
  return (direction) => ({
    ...pose,
    gaze: {
      yaw: gaze.yaw + (direction.yaw - reference.yaw),
      pitch: gaze.pitch + (direction.pitch - reference.pitch),
      roll: gaze.roll + (direction.roll - reference.roll)
    }
  });
}
function blendPoses(from, to, t) {
  if (t === 0) {
    return from;
  }
  if (t === 1) {
    return to;
  }
  const a = from.stance;
  const b = to.stance;
  return {
    ...blendFaces(from, to, t),
    stance: {
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      turn: lerp(a.turn, b.turn, t),
      squash: lerp(a.squash, b.squash, t),
      scale: lerp(a.scale, b.scale, t),
      ground: lerp(a.ground, b.ground, t)
    }
  };
}
function renderFrame(pose, shape, size, lean) {
  const transform = bodyMotion(shape, pose.stance, lean);
  if (!Object.values(transform).every(Number.isFinite)) {
    throw new RangeError("Body transform must be finite");
  }
  const face = size === void 0 ? pose : opticalFace(pose, size * Math.sqrt(transform.scaleX * transform.scaleY));
  return { transform, body: { radii: shape.radii }, eyes: fitEyes(face, shape) };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/animation/tween.ts
function appearanceWeight(now, start, redirected) {
  const end = start + APPEARANCE_DURATION;
  return redirected ? 1 - (1 - ramp(now, start, end)) ** 3 : ease(now, start, end);
}
function createTween(initial, blend) {
  let from = initial;
  let to = initial;
  let startedAt;
  let redirected = false;
  function moving(now) {
    return startedAt !== void 0 && now < startedAt + APPEARANCE_DURATION;
  }
  function at(now) {
    if (startedAt === void 0 || !moving(now)) {
      return to;
    }
    return blend(from, to, appearanceWeight(now, startedAt, redirected));
  }
  function redirect(target, now) {
    if (target === to) {
      return;
    }
    from = now === void 0 ? target : at(now);
    redirected = now !== void 0 && moving(now);
    to = target;
    startedAt = now;
  }
  return { at, redirect };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/animation/playback.ts
function createPlaybackEngine(options) {
  const { shape, face, idleOffset = 0 } = options;
  const shapes = createTween(shape, blendShapes);
  const gaze = createTween(face.gaze, blendGaze);
  let character = face;
  let expressionFade;
  let look = NATURAL_LOOK;
  let targetX = 0;
  let lean;
  let active = createLoop(options.state, options.now ?? 0, idleOffset);
  let departure;
  let gesture;
  function outgoingAt(now) {
    return now < active.morphEnd ? departure : void 0;
  }
  function hasCapturedGesture(outgoing) {
    return !!outgoing && "snapshot" in outgoing && outgoing.hasGesture;
  }
  function gestureAt(now) {
    return gesture && (gesture.audioTime ?? now) < gesture.startedAt + gesture.duration ? gesture : void 0;
  }
  function fadeAt(now) {
    return expressionFade && now < expressionFade.start + APPEARANCE_DURATION ? expressionFade : void 0;
  }
  function appearanceAt(now, rest = character) {
    return { character: rest, eyes: rest.eyes, gap: rest.gap, gaze: gaze.at(now), look };
  }
  function stateAt(now, rest, previous, voice = active.voiceAt(now)) {
    const input = appearanceAt(now, rest);
    const arriving = active.pose(now, input, voice);
    if (!previous) {
      return arriving;
    }
    const leaving = "snapshot" in previous ? previous.snapshot(arriving.gaze) : previous.pose(now, input);
    return blendPoses(leaving, arriving, ease(now, active.startedAt, active.morphEnd));
  }
  function loopAt(now, previous, voice = active.voiceAt(now)) {
    const arriving = stateAt(now, character, previous, voice);
    const fade = fadeAt(now);
    if (!fade) {
      return arriving;
    }
    const { from } = fade;
    const interrupted = typeof from === "function";
    const leaving = interrupted ? from(arriving.gaze) : stateAt(now, from, previous, voice);
    return blendPoses(leaving, arriving, appearanceWeight(now, fade.start, interrupted));
  }
  function baseAt(now) {
    const voice = active.voiceAt(now);
    const base = loopAt(now, outgoingAt(now), voice);
    return { base, voice, silhouette: shapes.at(now) };
  }
  function visibleAt(now, { base, voice, silhouette } = baseAt(now)) {
    const action = gestureAt(now);
    if (!action) {
      return base;
    }
    const { clip, duration, interrupted, direction } = action;
    const elapsed = (action.audioTime ?? now) - action.startedAt;
    const phase = elapsed / duration;
    const accent = clip.pose(phase * clip.duration, {
      ...base,
      footOffset: () => footOffset(silhouette, base.stance, lean),
      look,
      direction,
      character: action.character,
      ...voice
    });
    if (interrupted && elapsed < interrupted.duration) {
      const u = ramp(elapsed, 0, interrupted.duration);
      return blendPoses(interrupted.pose(base.gaze), accent, u * u * (3 - 2 * u));
    }
    return accent;
  }
  function fixedDirection(clip, side) {
    if (!clip.direction) {
      return 1;
    }
    if (side) {
      return side === "left" ? -1 : 1;
    }
    if (active.state.follow && targetX !== 0) {
      return targetX < 0 ? -1 : 1;
    }
  }
  function play(clip, now, side, audio) {
    if (!active.state.allowActions) {
      return;
    }
    const playing = gestureAt(now);
    if (active.state.id === "speak" && clip.id === "nod" && playing?.clip === clip) {
      return;
    }
    const duration = clip.durationFor(character);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RangeError("Invalid action duration");
    }
    const previous = outgoingAt(now);
    const releasing = hasCapturedGesture(previous);
    const handoff = clip.morph > 0 && (releasing || !!playing);
    let direction = fixedDirection(clip, side);
    let frame;
    let interrupted;
    if (!direction || handoff) {
      frame = baseAt(now);
      const visible = visibleAt(now, frame);
      const facingLeft = visible.gaze.yaw < 0;
      const turnLeft = clip.direction === "opposite" ? !facingLeft : facingLeft;
      direction ??= turnLeft ? -1 : 1;
      if (releasing) {
        frame.base = loopAt(now, void 0, frame.voice);
      }
      if (handoff) {
        const remaining = releasing ? active.morphEnd - now : 0;
        interrupted = {
          pose: capturePose(visible, frame.base.gaze),
          duration: Math.min(Math.max(clip.morph, remaining), duration * clip.handoffLimit)
        };
      }
    }
    if (releasing) {
      departure = void 0;
    }
    const protection = clip.protectBlink;
    const until = protection ? now + duration * protection.until + (protection.tail ?? 0) : now;
    active.protect(now, until);
    if (previous && "protect" in previous) {
      previous.protect(now, until);
    }
    gesture = {
      clip,
      duration,
      direction,
      character,
      interrupted,
      startedAt: audio?.start ?? now,
      audioTime: audio?.time
    };
    return frame;
  }
  function syncAccent(now, time, onset) {
    if (gesture?.audioTime !== void 0) {
      if (time === void 0) {
        const elapsed = gesture.audioTime - gesture.startedAt;
        gesture = { ...gesture, startedAt: now - elapsed, audioTime: void 0 };
      } else if (time < gesture.audioTime) {
        gesture = void 0;
      } else {
        gesture.audioTime = time;
      }
    }
    if (time !== void 0 && onset !== void 0 && !gestureAt(now)) {
      play(resolveAction("nod"), now, void 0, { start: onset, time });
    }
  }
  function setState(next, now, level) {
    const incoming = createLoop(next, now, idleOffset, level);
    const previous = outgoingAt(now);
    const playing = gestureAt(now);
    if (playing || previous || typeof fadeAt(now)?.from === "function") {
      const visible = next.morph > 0 ? visibleAt(now) : void 0;
      departure = visible && {
        snapshot: capturePose(visible, incoming.pose(now, appearanceAt(now)).gaze),
        hasGesture: !!playing || hasCapturedGesture(previous)
      };
      expressionFade = void 0;
    } else {
      departure = next.morph > 0 ? active.leave(now) : void 0;
    }
    gesture = void 0;
    active = incoming;
  }
  function setLook(next, horizontal = next.mix > 0 ? next.yaw : 0, tilt) {
    look = next;
    targetX = horizontal;
    lean = tilt;
  }
  function setFace(next, now) {
    if (next === character) {
      return;
    }
    if (!sameExpression(character, next)) {
      expressionFade = now === void 0 ? void 0 : { start: now, from: previousExpression(next, now) };
    }
    if (!sameGaze(character.gaze, next.gaze)) {
      gaze.redirect(next.gaze, now);
    }
    character = next;
  }
  function previousExpression(next, now) {
    if (!fadeAt(now)) {
      return character;
    }
    const previous = outgoingAt(now);
    return capturePose(loopAt(now, previous), stateAt(now, next, previous).gaze);
  }
  function setLevel(next, now) {
    active.setLevel(next, now);
  }
  function sample(now, size, action, side) {
    const frame = (action && play(action, now, side)) ?? baseAt(now);
    return renderFrame(visibleAt(now, frame), frame.silhouette, size, lean);
  }
  return {
    syncAccent,
    setState,
    play,
    setShape: shapes.redirect,
    setFace,
    setLook,
    setLevel,
    sample
  };
}

// ../../../.gemini/antigravity-cli/brain/b30426e2-58d6-4f95-8e84-88b7ef657e01/scratch/bloub-v3/packages/core/src/animation/engine.ts
function checkFace(face) {
  if (typeof face !== "object" || !resolveExpression(face)) {
    throw new TypeError("Expected a face with gaze, gap and two eyes");
  }
  return face;
}
function createEngine(options = {}) {
  checkFields(options, ["state", "face", "shape", "now"], "engine");
  const {
    state = DEFAULT_STATE,
    shape = findShape(DEFAULT_SHAPE),
    face = findExpression(DEFAULT_EXPRESSION),
    now = 0
  } = options;
  let sampledAt = checkNumber(now, "time");
  const engine = createPlaybackEngine({
    state: resolveState(state),
    face: checkFace(face),
    shape: fitShape(shape),
    now
  });
  let level;
  return {
    setState: (value, time) => engine.setState(resolveState(value), checkNumber(time, "time"), level),
    play(id, time, direction) {
      engine.play(resolveAction(id, direction), checkNumber(time, "time"), direction);
    },
    setShape: (value, time) => engine.setShape(fitShape(value), checkNumber(time, "time")),
    setFace: (value, time) => engine.setFace(checkFace(value), checkNumber(time, "time")),
    setLook(fields = {}) {
      checkFields(fields, Object.keys(NATURAL_LOOK), "look");
      const look = { ...NATURAL_LOOK, ...fields };
      checkNumber(look.yaw, "yaw");
      checkNumber(look.pitch, "pitch");
      checkNumber(look.spin, "spin");
      checkNumber(look.mix, "mix", 0, 1);
      checkNumber(look.wander, "wander", 0, 1);
      checkNumber(look.blink, "blink", 0, 1);
      engine.setLook(look);
    },
    setLevel(value, time = sampledAt) {
      if (value !== void 0) {
        checkNumber(value, "level", 0, 1);
      }
      engine.setLevel(value, checkNumber(time, "time"));
      level = value;
    },
    sample(time, size) {
      if (size !== void 0) {
        checkNumber(size, "size", Number.MIN_VALUE);
      }
      sampledAt = checkNumber(time, "time");
      return engine.sample(time, size);
    }
  };
}
export {
  ACTIONS,
  DEFAULT_EXPRESSION,
  DEFAULT_SHAPE,
  DEFAULT_STATE,
  EXPRESSIONS,
  RADIAL_SAMPLES,
  SHAPES,
  STATES,
  createEngine,
  defineExpression,
  defineShape
};

// Run the shipped viewer in a VM with in-memory DOM/canvas surfaces. No browser
// modules or viewer functions are mocked. The boot event stays pending so each
// test can provide a deterministic graph and drive animation frames itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(process.argv[2], "utf8");
const baselineSource = process.argv[3] && readFileSync(process.argv[3], "utf8");

function fixture(skillCount = 1) {
  const positions = {
    __tree_root__: { x: 10, y: -20, angle: -Math.PI / 2, radius: 0 },
    area: { x: 180, y: 80, angle: 0.4, radius: 200 },
    topic: { x: 420, y: 160, angle: 0.5, radius: 450 },
  };
  const branchParents = { area: "__tree_root__", topic: "area" };
  const nodes = Array.from({ length: skillCount }, (_, index) => {
    const id = `skill-${index}`;
    positions[id] = { x: 680 + index, y: 260 + index, angle: 0.7, radius: 740 + index };
    branchParents[id] = "topic";
    return { id, name: id, level: 4, confidence: 1, freshness: "active", domain: "Test" };
  });
  return {
    nodes,
    layout: {
      positions,
      branchParents,
      treeNodes: [
        { id: "__tree_root__", kind: "tree-root", _synthetic: true },
        { id: "area", kind: "skill-area", _synthetic: true },
        { id: "topic", kind: "branch-topic", _synthetic: true },
      ],
      treeLinks: [],
      domainBBoxes: {},
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 500 },
      totalWidth: 1000,
      totalHeight: 500,
    },
  };
}

function createViewer(code, data = fixture(), reducedMotion = false) {
  const counts = { hashes: 0, parentReads: 0, clearPixels: 0, arcs: 0, svgTransforms: 0 };
  const clears = [];
  const elements = new Map();
  const frames = new Map();
  let nextFrame = 0;
  const rect = { x: 0, y: 0, left: 0, top: 0, width: 1280, height: 720 };
  const context2d = {
    setTransform() {},
    clearRect(_x, _y, width, height) {
      counts.clearPixels += width * height;
      clears.push({ width, height });
    },
    drawImage() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fill() {},
    arc() { counts.arcs++; },
    save() {},
    restore() {},
    setLineDash() {},
    fillText() {},
    measureText(text) { return { width: text.length * 6 }; },
    createRadialGradient() { return { addColorStop() {} }; },
  };
  function element(tag = "div") {
    const attributes = new Map();
    const classes = new Set();
    const children = [];
    return {
      tagName: tag.toUpperCase(),
      children,
      dataset: {},
      style: { setProperty(name, value) { this[name] = value; } },
      classList: {
        add(...names) { names.forEach((name) => classes.add(name)); },
        remove(...names) { names.forEach((name) => classes.delete(name)); },
        contains(name) { return classes.has(name); },
        toggle(name, enabled) {
          if (enabled ?? !classes.has(name)) classes.add(name);
          else classes.delete(name);
        },
      },
      setAttribute(name, value) {
        attributes.set(name, String(value));
        if (name === "id") elements.set(String(value), this);
        if (name === "class") String(value).split(" ").forEach((value) => classes.add(value));
        if (name === "transform" && classes.has("graph-node")) counts.svgTransforms++;
      },
      getAttribute(name) { return attributes.get(name) ?? null; },
      removeAttribute(name) { attributes.delete(name); },
      appendChild(child) {
        if (child.tagName === "FRAGMENT") children.push(...child.children);
        else children.push(child);
        return child;
      },
      replaceChildren(...next) {
        children.length = 0;
        next.forEach((child) => this.appendChild(child));
      },
      querySelector(selector) {
        for (const child of children) {
          if (selector.startsWith(".") && child.classList.contains(selector.slice(1))) return child;
          const nested = child.querySelector(selector);
          if (nested) return nested;
        }
        return null;
      },
      getBoundingClientRect() { return rect; },
      getContext() { return context2d; },
      addEventListener() {},
      removeEventListener() {},
    };
  }
  const document = {
    readyState: "loading",
    body: element(),
    documentElement: element(),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    createElement: element,
    createElementNS(_ns, tag) { return element(tag); },
    createDocumentFragment() { return element("fragment"); },
    addEventListener() {},
  };
  // SFX is an optional browser surface and is never invoked by these tests.
  const window = {
    SfxEngine: class {},
    devicePixelRatio: 2,
    innerWidth: rect.width,
    innerHeight: rect.height,
    addEventListener() {},
    removeEventListener() {},
    matchMedia() { return { matches: reducedMotion }; },
  };
  const measuredMath = Object.create(Math);
  measuredMath.imul = (...args) => { counts.hashes++; return Math.imul(...args); };
  data.layout.branchParents = new Proxy(data.layout.branchParents, {
    get(target, key) { counts.parentReads++; return target[key]; },
  });
  const context = vm.createContext({
    window, document, console, Math: measuredMath, fixture: data,
    HTMLElement: class {},
    customElements: { get() {}, define() {} },
    requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout() { return 1; },
    clearTimeout() {},
    getComputedStyle() { return { getPropertyValue() { return ""; } }; },
  });
  assert.ok(code.includes("  // --- Boot ---"));
  vm.runInContext(code.replace("  // --- Boot ---", `
  globalThis.runViewerTest = function (code) { return eval(code); };
  // --- Boot ---`), context);
  const run = context.runViewerTest;
  run(`
    cacheDom();
    layoutCache = fixture.layout;
    nodes = fixture.nodes;
    nodeById = new Map(nodes.map(function (node) { return [node.id, node]; }));
    filters.freshness = "";
    filters.minConfidence = 0;
    filters.maxSkills = "all";
    viewSettings.showLines = false;
    viewSettings.showCategories = false;
    viewSettings.showCategoryLabels = false;
    viewSettings.showSkillLabels = false;
    viewSettings.showLevelBadges = false;
    focusDisplay = emptyFocusDisplay();
    viewState = { x: 120, y: 80, scale: 0.2 };
    initCanvas();
  `);
  return {
    run, counts, frames, document, clears,
    resetCounts() { Object.keys(counts).forEach((key) => { counts[key] = 0; }); },
    frame(now) {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(now));
    },
  };
}

function snapshot(viewer, progress, id = "skill-0") {
  return JSON.parse(viewer.run(`
    if (!graphIntro) graphIntro = { active: true, progress: 0 };
    graphIntro.progress = ${progress};
    JSON.stringify({
      point: getDisplayPoint(${JSON.stringify(id)}),
      alpha: getDisplayAlpha(${JSON.stringify(id)}),
      scale: getDisplayScale(${JSON.stringify(id)})
    });
  `));
}

function near(actual, expected) {
  if (typeof expected === "number") assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
  else for (const key of Object.keys(expected)) near(actual[key], expected[key]);
}

function testGeometry() {
  const viewer = createViewer(source);
  near(snapshot(viewer, 0), { point: { x: 10, y: -20, angle: 0.7, radius: 0 }, alpha: 0, scale: 0.18 });
  near(snapshot(viewer, 1), { point: { x: 680, y: 260, angle: 0.7, radius: 740 }, alpha: 1, scale: 1 });
  // A not-yet-revealed child follows its parent's current expansion point.
  const child = snapshot(viewer, 0.48);
  const parent = snapshot(viewer, 0.48, "area");
  near(child.point.x, parent.point.x);
  near(child.point.y, parent.point.y);
  assert.ok(parent.point.x > 10 && parent.point.x < 180);
  assert.equal(child.alpha, 0);

  // Recorded from the original viewer: verify the staged waterfall, including
  // a child whose topic parent is itself still growing.
  near(snapshot(viewer, 0.72), {
    point: { x: 222.89115379438934, y: 94.29705126479645, angle: 0.7, radius: 244.6782852024889 },
    alpha: 0, scale: 0.18,
  });
  near(snapshot(viewer, 0.78), {
    point: { x: 492.0355376696526, y: 189.92253513075903, angle: 0.7, radius: 533.5336341896457 },
    alpha: 0.4140017821743259, scale: 0.5435073883137999,
  });
  near(snapshot(viewer, 0.85), {
    point: { x: 647.811786268389, y: 247.7086492995772, angle: 0.7, radius: 704.225313144111 },
    alpha: 0.8766884639563839, scale: 0.903940313422023,
  });

  const before = snapshot(viewer, 0.78);
  viewer.resetCounts();
  for (let index = 0; index < 8; index++) near(snapshot(viewer, 0.78), before);
  assert.equal(viewer.counts.hashes, 0, "repeated point/alpha/scale reads must reuse timing");
  assert.equal(viewer.counts.parentReads, 0, "repeated reads must not walk parents");
  assert.notDeepEqual(snapshot(viewer, 0.85), before, "progress changes must invalidate geometry");

  viewer.run(`
    layoutCache = { ...layoutCache, positions: { ...layoutCache.positions,
      "skill-0": { x: 900, y: 500, angle: 0.9, radius: 1000 }
    }};
  `);
  near(snapshot(viewer, 1).point, { x: 900, y: 500, angle: 0.9, radius: 1000 });
  viewer.run(`focusDisplay.points.set("skill-0", { x: 1100, y: 600, angle: 1, radius: 1250 });`);
  near(snapshot(viewer, 1).point, { x: 1100, y: 600, angle: 1, radius: 1250 });
  viewer.run(`layoutCache.positions = {...layoutCache.positions, area: {x: 300, y: 200}};`);
  near(snapshot(viewer, 1, "area").point, { x: 300, y: 200 });
  assert.equal(viewer.run('getDisplayPoint("missing")'), undefined);

  viewer.run("graphIntro = null;");
  near(JSON.parse(viewer.run('JSON.stringify({alpha: getDisplayAlpha("skill-0"), scale: getDisplayScale("skill-0")})')),
    { alpha: 1, scale: 1 });
}

function testCycles() {
  const data = fixture();
  data.layout.branchParents.area = "topic";
  const viewer = createViewer(source, data);
  const first = snapshot(viewer, 0.8, "area");
  snapshot(viewer, 0.8, "topic");
  near(snapshot(viewer, 0.8, "area"), first);
  assert.ok(Number.isFinite(first.point.x));
  viewer.run(`layoutCache = {...layoutCache, branchParents: {area: "area"}};`);
  assert.ok(Number.isFinite(snapshot(viewer, 0.8, "area").point.x));
  viewer.run(`layoutCache = {...layoutCache, branchParents: {area: "missing"}};`);
  assert.ok(Number.isFinite(snapshot(viewer, 0.8, "area").point.x));
}

function testLifecycle() {
  const reduced = createViewer(source, fixture(), true);
  const originalPad = reduced.run("canvasCachePad");
  reduced.run("startGraphIntro();");
  assert.equal(reduced.run("graphIntro"), null);
  assert.equal(reduced.frames.size, 0);
  assert.equal(reduced.run("canvasCachePad"), originalPad);

  const viewer = createViewer(source);
  const original = JSON.parse(viewer.run("JSON.stringify({viewState, width:canvasBitmap.width, height:canvasBitmap.height})"));
  viewer.run("startGraphIntro();");
  assert.equal(viewer.run("canvasCachePad"), 0);
  assert.equal(viewer.run("canvasViewportPad"), 0);
  assert.equal(viewer.run("canvasBitmap.width"), 1728);
  assert.equal(viewer.run("canvasBitmap.height"), 972);
  assert.ok(viewer.document.body.classList.contains("viewer-intro"));
  viewer.frame(100);
  viewer.resetCounts();
  viewer.frame(140);
  assert.equal(viewer.counts.svgTransforms, 1, "one intro frame must update each SVG node once");
  const paintedView = viewer.run("JSON.stringify(viewState)");
  viewer.resetCounts();
  viewer.frame(150);
  assert.equal(viewer.run("JSON.stringify(viewState)"), paintedView, "camera must wait for the next bitmap paint");
  assert.equal(viewer.counts.clearPixels, 0);
  assert.equal(viewer.counts.svgTransforms, 0);
  viewer.frame(5300);
  assert.equal(viewer.run("graphIntro"), null);
  assert.equal(viewer.run("graphIntroFrame"), null);
  assert.ok(!viewer.document.body.classList.contains("viewer-intro"));
  near(JSON.parse(viewer.run("JSON.stringify(viewState)")), original.viewState);
  assert.equal(viewer.run("canvasBitmap.width"), original.width);
  assert.equal(viewer.run("canvasBitmap.height"), original.height);
  near(viewer.clears.at(-2), { width: original.width, height: original.height });
  assert.equal(viewer.run("canvasRedrawPending"), false, "restored buffers must be painted in the completion frame");
}

function benchmark(code) {
  const viewer = createViewer(code, fixture(12000));
  viewer.run("graphIntro = { active: true, progress: 0.1 }; resizeCanvas();");
  viewer.resetCounts();
  for (const progress of [0.1, 0.48, 0.72, 0.85, 1]) {
    viewer.run(`graphIntro.progress = ${progress}; renderCanvas();`);
  }
  return { ...viewer.counts };
}

testGeometry();
testCycles();
testLifecycle();
const results = { tests: 3, current: benchmark(source) };
if (baselineSource) {
  const before = createViewer(baselineSource);
  const after = createViewer(source);
  for (const progress of [0, 0.12, 0.32, 0.4, 0.48, 0.52, 0.64, 0.72, 0.78, 0.84, 0.94, 1]) {
    for (const id of ["__tree_root__", "area", "topic", "skill-0"]) {
      near(snapshot(after, progress, id), snapshot(before, progress, id));
    }
  }
  results.baseline = benchmark(baselineSource);
}
console.log(JSON.stringify(results));

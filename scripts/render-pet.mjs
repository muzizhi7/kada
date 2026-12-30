// Optional art export: node scripts/render-pet.mjs (requires Playwright and Chrome).
// Native hosts play these short takes on demand, with no permanent WebGL process.
import { readFile, writeFile } from "node:fs/promises";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = new URL("../", import.meta.url);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  // Resolve only local model and renderer assets, without a server or a user session.
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://localhost") return route.abort();
    const path = url.pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body:
      '<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>' });
    if (path === "/rig.js") return route.fulfill({ contentType: "text/javascript",
      body: stripTypeScriptTypes(await readFile(new URL("ui/src/kada-model.ts", root), "utf8")) });
    if (path === "/ui/kada-3d.glb") return route.fulfill({ path: fileURLToPath(new URL("ui/public/kada-3d.glb", root)) });
    if (/^\/three\/[\w./-]+\.js$/.test(path)) {
      return route.fulfill({ contentType: "text/javascript", path: fileURLToPath(new URL("node_modules" + path, root)) });
    }
    return route.abort();
  });
  await page.goto("http://localhost/");
  const data = await page.evaluate(async () => {
    const THREE = await import("three");
    const model = await import("/rig.js");
    const size = 192;
    const sheet = document.createElement("canvas");
    sheet.width = size * 8;
    sheet.height = size * 7;
    const ctx = sheet.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(size * 2, size * 2, false);
    const { scene, camera } = model.createKadaScene(renderer);
    const { rig, eyeLeft, eyeRight, eyeMaterials, assemble } = model.cloneKadaInstance(await model.loadKadaModelTemplate());
    scene.add(rig);
    const base = rig.scale.x;
    const smooth = t => t * t * (3 - 2 * t);
    for (let i = 0; i < 56; i++) {
      // Blink (0–7), hover (8–13), occasional turn (14–31), open and click together (32–55).
      const idle = i < 8 ? Math.sin(Math.PI * i / 7) : 0;
      const look = i >= 8 && i < 14 ? smooth((i - 8) / 5) : 0;
      const t = i < 14 || i >= 32 ? 0 : (i - 14) / 17;
      const join = assemble(i < 32 ? 0 : (i - 32) / 23);
      const flight = Math.min(1, Math.max(0, (t - 0.12) / 0.70));
      const jump = 4 * flight * (1 - flight);
      const bend = Math.max(0, 1 - Math.abs(t - 0.12) / 0.12) + Math.max(0, 1 - Math.abs(t - 0.84) / 0.14);
      const blink = [1, 1, 0.84, 0.12, 0.35, 0.96, 1, 1][i] ?? 1;
      rig.position.y = 0.015 + idle * 0.025 + look * 0.055 + jump * 0.24 - bend * 0.045 + join.lift;
      rig.rotation.set(0.13 - look * 0.22 - jump * 0.27 + bend * 0.13 - join.open * 0.1,
        0.34 - look * 0.42 + idle * 0.08 + 2 * Math.PI * smooth(t) - join.open * 0.34, 0.105 * look + 0.12 * jump - idle * 0.04);
      const scale = base * (1 - 0.10 * jump - 0.05 * bend) * join.scale;
      rig.scale.set(scale, scale * (1 - bend * 0.08), scale);
      for (const eye of [eyeLeft, eyeRight]) eye?.scale.set((1 + look * 0.12) * join.eyeX, blink * (1 + look * 0.14 - bend * 0.55) * join.eyeY, 1);
      for (const eye of eyeMaterials) {
        eye.color.setHex(0xbaf8d4);
        eye.emissive.setHex(0x52e89d);
        eye.emissiveIntensity = 0.72 + look * 0.26 + jump * 0.32 + join.open * 0.5;
      }
      renderer.render(scene, camera);
      ctx.drawImage(renderer.domElement, (i % 8) * size, Math.floor(i / 8) * size, size, size);
    }
    const pixels = ctx.getImageData(0, 0, sheet.width, sheet.height).data;
    for (let p = 0; p < pixels.length; p += 4) {
      if (!pixels[p + 3]) continue;
      const x = (p / 4) % size;
      const y = Math.floor(p / 4 / sheet.width) % size;
      if (x < 2 || y < 2 || x >= size - 2 || y >= size - 2) throw Error("Clipped motion frame");
    }
    return sheet.toDataURL().split(",")[1];
  });
  await writeFile(new URL("ui/public/kada-pet-motion.png", root), Buffer.from(data, "base64"));
} finally {
  await browser.close();
}

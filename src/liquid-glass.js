/*!
 * liquid-glass.js — Liquid Glass (液态玻璃) optics for Claude Biu
 * ---------------------------------------------------------------------------
 * MIT License
 *
 * Copyright (c) 2023 rdev            (liquid-glass-react)
 * Copyright (c) 2025 9und30          (glassy-liquid)
 * Copyright (c) 2024 shuding         (liquid-glass)
 * Copyright (c) 2026 Claude Biu contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 *
 * ---------------------------------------------------------------------------
 * Optical model — Snell-law rounded-rectangle bezel
 *
 * The displacement maps below are the classic "liquid glass" bevel model: a
 * signed-distance field describes the rounded rectangle, a quarter-superellipse
 * dome describes the optical thickness of the rim, the analytical gradient of
 * that dome gives the local surface normal, and Snell's law (ior = 1.5) turns
 * the normal into a lateral refraction offset. The maths is adapted from:
 *
 *   rdev/liquid-glass-react   https://github.com/rdev/liquid-glass-react
 *   9und30/glassy-liquid      https://github.com/9und30/glassy-liquid
 *   shuding/liquid-glass      https://github.com/shuding/liquid-glass
 *
 * The generated maps are 24-bit PNG data URLs. R/G encode the X/Y offset
 * around a neutral 128, which is exactly what <feDisplacementMap> reads.
 * ---------------------------------------------------------------------------
 */
(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const XLINK_NS = "http://www.w3.org/1999/xlink";

  /* Refractive index of ordinary window glass. */
  const IOR = 1.5;
  /* Neutral 50% grey: no displacement. */
  const NEUTRAL = 128;
  /* Encoding half-range around the neutral 128. */
  const DISP_RANGE = 127;

  /* Optical profiles: one displacement map + one <filter> per surface family. */
  const PROFILES = [
    /* floating bottom player dock */
    { id: "lg-refract-bar", w: 640, h: 72, radius: 36, bezel: 16, maxDisp: 18, chromatic: 0.035 },
    /* capsule search field in the top bar */
    { id: "lg-refract-search", w: 360, h: 44, radius: 22, bezel: 11, maxDisp: 12, chromatic: 0.025 },
    /* clear glass capsule buttons, chips and active pills */
    { id: "lg-refract-btn", w: 180, h: 44, radius: 22, bezel: 10, maxDisp: 11, chromatic: 0.02 },
    /* tinted glass menus, the folder picker and popovers */
    { id: "lg-refract-menu", w: 360, h: 240, radius: 26, bezel: 12, maxDisp: 10, chromatic: 0.015 },
  ];

  /* Delegated selector for every glass interactive surface. */
  const GLASS_SELECTOR =
    '[data-lg="btn"], .nx-primary-btn, .nx-ghost-btn, .nx-tab, .nx-chip, ' +
    '.rcmd-icon-btn, a[class~="bg-primary/20"]';

  /* ------------------------------------------------------------------ maths */

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  /**
   * Signed distance to a rounded rectangle. Negative inside.
   * Standard iq formula: length(max(q, 0)) + min(max(q.x, q.y), 0) - r
   */
  const sdRoundedRect = (px, py, w, h, r) => {
    const qx = Math.abs(px - w * 0.5) - (w * 0.5 - r);
    const qy = Math.abs(py - h * 0.5) - (h * 0.5 - r);
    const ax = Math.max(qx, 0);
    const ay = Math.max(qy, 0);
    return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(qx, qy), 0) - r;
  };

  /**
   * Analytical inward normal of the rounded-rect SDF (the gradient points
   * outward, so the optical normal is its negation). Corner regions use the
   * radial gradient; straight edges use the dominant axis.
   */
  const inwardNormal = (px, py, w, h, r) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const qx = Math.abs(px - cx) - (cx - r);
    const qy = Math.abs(py - cy) - (cy - r);
    const sx = px < cx ? -1 : 1;
    const sy = py < cy ? -1 : 1;

    let gx = 0;
    let gy = 0;
    if (qx > 0 && qy > 0) {
      gx = sx * qx;
      gy = sy * qy;
    } else if (qx > qy) {
      gx = sx;
    } else {
      gy = sy;
    }

    const len = Math.sqrt(gx * gx + gy * gy) || 1;
    return { nx: -gx / len, ny: -gy / len };
  };

  /** Convex dome profile of the bezel: h(0) = 0 at the rim, h(1) = 1 inside. */
  const domeAt = (t) => Math.pow(1 - Math.pow(1 - t, 4), 0.25);

  /**
   * Lateral refraction (px) at bezel parameter t.
   *
   *   dh/dt  =  (1 - t)^3 / (1 - (1 - t)^4)^(3/4)      (analytical gradient)
   *   slope  =  (dh/dt) / bezel                        (glass thickness in px)
   *   sin_i  =  slope / sqrt(1 + slope^2)
   *   sin_t  =  sin_i / ior                            (Snell, ior = 1.5)
   *   bend   =  tan(asin(sin_i) - asin(sin_t))
   *   offset =  thickness * bend
   *
   * t is clamped just above zero because the superellipse rim is vertical
   * there and dh/dt diverges; the limit is finite after Snell's law.
   */
  const refractionAt = (t, bezel) => {
    const tt = Math.max(t, 1e-4);
    const q = 1 - tt;
    const u = 1 - Math.pow(q, 4);
    const thickness = domeAt(tt) * bezel;
    const dhdt = Math.pow(q, 3) / Math.pow(Math.max(u, 1e-12), 0.75);
    const slope = dhdt / bezel;
    const sinI = slope / Math.sqrt(1 + slope * slope);
    const sinT = clamp(sinI / IOR, -1, 1);
    const bend = Math.tan(Math.atan(slope) - Math.asin(sinT));
    if (!Number.isFinite(bend)) return 0;
    return Math.abs(thickness * bend);
  };

  /** Peak optical offset for one bezel depth, used to normalise the map. */
  const peakRefraction = (bezel) => {
    let peak = 0;
    for (let i = 0; i <= 512; i++) {
      const m = refractionAt(Math.max(i / 512, 1e-4), bezel);
      if (m > peak) peak = m;
    }
    return peak || 1;
  };

  /**
   * Render one displacement map. Each pixel stores the refraction offset:
   *   R = 128 + (dx / maxDisp) * 127
   *   G = 128 + (dy / maxDisp) * 127
   *   B = 128, A = 255
   * Pixels on the flat centre or outside the rounded rect stay neutral.
   */
  const buildDisplacementMap = (profile) => {
    const { w, h, radius, bezel, maxDisp } = profile;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const image = ctx.createImageData(w, h);
    const data = image.data;
    const strength = maxDisp / peakRefraction(bezel);

    let i = 0;
    for (let y = 0; y < h; y++) {
      const py = y + 0.5;
      for (let x = 0; x < w; x++) {
        const px = x + 0.5;
        let r = NEUTRAL;
        let g = NEUTRAL;

        /* d = inward distance from the rounded-rect edge. */
        const d = -sdRoundedRect(px, py, w, h, radius);
        if (d > 0 && d < bezel) {
          const t = d / bezel;
          const mag = refractionAt(t, bezel) * strength;
          if (mag > 0.0001) {
            const n = inwardNormal(px, py, w, h, radius);
            r = NEUTRAL + (clamp(n.nx * mag, -maxDisp, maxDisp) / maxDisp) * DISP_RANGE;
            g = NEUTRAL + (clamp(n.ny * mag, -maxDisp, maxDisp) / maxDisp) * DISP_RANGE;
          }
        }

        data[i++] = Math.round(r);
        data[i++] = Math.round(g);
        data[i++] = NEUTRAL;
        data[i++] = 255;
      }
    }

    ctx.putImageData(image, 0, 0);
    const url = canvas.toDataURL("image/png");

    /* Release the backing store immediately — these canvases are one-shot. */
    canvas.width = 0;
    canvas.height = 0;
    return url;
  };

  /* -------------------------------------------------------------------- SVG */

  const svgEl = (name, attrs) => {
    const node = document.createElementNS(SVG_NS, name);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        const value = attrs[key];
        if (value === undefined || value === null) continue;
        if (key === "xlink:href") node.setAttributeNS(XLINK_NS, "xlink:href", value);
        else node.setAttribute(key, value);
      }
    }
    return node;
  };

  const channelMatrix = (channel) => {
    /* Keep one colour channel and the alpha; zero everything else. */
    const rows = [
      channel === 0 ? "1 0 0 0 0" : "0 0 0 0 0",
      channel === 1 ? "0 1 0 0 0" : "0 0 0 0 0",
      channel === 2 ? "0 0 1 0 0" : "0 0 0 0 0",
      "0 0 0 1 0",
    ];
    return rows.join("  ");
  };

  /**
   * One optical filter:
   *   feImage (the displacement map)
   *   → three feDisplacementMap passes (R/G/B chromatic split)
   *   → feColorMatrix channel isolation
   *   → feBlend screen recombination
   *   → tiny feGaussianBlur for optical smoothness.
   */
  const buildFilter = (profile, href) => {
    const filter = svgEl("filter", {
      id: profile.id,
      x: "0%",
      y: "0%",
      width: "100%",
      height: "100%",
      "color-interpolation-filters": "sRGB",
    });

    filter.appendChild(svgEl("feImage", {
      href,
      "xlink:href": href,
      x: "0",
      y: "0",
      width: "100%",
      height: "100%",
      preserveAspectRatio: "none",
      result: "disp",
    }));

    const scales = [
      profile.maxDisp * (1 + profile.chromatic),
      profile.maxDisp,
      profile.maxDisp * (1 - profile.chromatic),
    ];
    const results = ["dispR", "dispG", "dispB"];

    for (let pass = 0; pass < 3; pass++) {
      filter.appendChild(svgEl("feDisplacementMap", {
        in: "SourceGraphic",
        in2: "disp",
        scale: scales[pass].toFixed(4),
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: results[pass],
      }));
    }

    for (let pass = 0; pass < 3; pass++) {
      filter.appendChild(svgEl("feColorMatrix", {
        in: results[pass],
        type: "matrix",
        values: channelMatrix(pass),
        result: `${results[pass]}Only`,
      }));
    }

    filter.appendChild(svgEl("feBlend", {
      in: "dispROnly",
      in2: "dispGOnly",
      mode: "screen",
      result: "dispRG",
    }));
    filter.appendChild(svgEl("feBlend", {
      in: "dispRG",
      in2: "dispBOnly",
      mode: "screen",
      result: "dispRGB",
    }));
    filter.appendChild(svgEl("feGaussianBlur", {
      in: "dispRGB",
      stdDeviation: "0.45",
    }));

    return filter;
  };

  const mountFilters = (urls) => {
    const existing = document.getElementById("lg-svg-defs");
    if (existing) return existing;

    const svg = svgEl("svg", {
      id: "lg-svg-defs",
      "aria-hidden": "true",
      style: "position:fixed;width:0;height:0;pointer-events:none;overflow:hidden",
    });
    const defs = svgEl("defs");

    for (const profile of PROFILES) {
      const href = urls.get(profile.id);
      if (!href) continue;
      defs.appendChild(buildFilter(profile, href));
    }

    svg.appendChild(defs);
    document.body.appendChild(svg);
    return svg;
  };

  /* --------------------------------------------------------------- feedback */

  const preferred = (query) => {
    try {
      return window.matchMedia ? window.matchMedia(query) : null;
    } catch {
      return null;
    }
  };

  const reducedMotion = preferred("(prefers-reduced-motion: reduce)");
  const reducedTransparency = preferred("(prefers-reduced-transparency: reduce)");

  const motionOff = () => !!(reducedMotion && reducedMotion.matches);

  const isElement = (node) =>
    !!node && node.nodeType === 1 && typeof node.closest === "function";

  let pressedEl = null;
  let pressedId = null;
  let startX = 0;
  let raf = 0;
  let pendingGlint = null;

  const paintGlint = (el, clientX, clientY) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const gx = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    const gy = clamp(((clientY - rect.top) / rect.height) * 100, 0, 100);
    el.style.setProperty("--lg-gx", `${gx.toFixed(1)}%`);
    el.style.setProperty("--lg-gy", `${gy.toFixed(1)}%`);
  };

  const scheduleGlint = (el, ev) => {
    pendingGlint = { el, x: ev.clientX, y: ev.clientY };
    if (raf) return;
    raf = window.requestAnimationFrame(() => {
      raf = 0;
      const job = pendingGlint;
      pendingGlint = null;
      if (job) paintGlint(job.el, job.x, job.y);
    });
  };

  const clearStretch = (el) => {
    el.style.removeProperty("--lg-stretch-x");
    el.style.removeProperty("--lg-stretch-y");
  };

  const release = () => {
    if (!pressedEl) return;
    const el = pressedEl;
    pressedEl = null;
    pressedId = null;
    el.classList.remove("lg-pressed");
    /* Clearing the stretch vars lets the 420ms CSS spring settle to rest. */
    clearStretch(el);
  };

  const onPointerMove = (ev) => {
    const target = ev.target;
    if (!isElement(target)) return;

    if (!motionOff()) {
      const glass = target.closest(GLASS_SELECTOR);
      const bar = glass ? null : target.closest(".lg-bar");
      const host = glass || bar;
      if (host) scheduleGlint(host, ev);

      if (pressedEl && ev.pointerId === pressedId) {
        const dx = ev.clientX - startX;
        const adx = Math.abs(dx);
        if (adx > 4) {
          const ramp = clamp((adx - 4) / 48, 0, 1);
          pressedEl.style.setProperty("--lg-stretch-x", (1 + 0.035 * ramp).toFixed(4));
          pressedEl.style.setProperty("--lg-stretch-y", (1 - 0.03 * ramp).toFixed(4));
        } else {
          clearStretch(pressedEl);
        }
      }
    }
  };

  const onPointerDown = (ev) => {
    if (motionOff() || ev.button !== 0) return;
    const target = ev.target;
    if (!isElement(target)) return;

    const glass = target.closest(GLASS_SELECTOR);
    if (!glass) return;
    if (glass.disabled === true || glass.getAttribute("aria-disabled") === "true") return;

    pressedEl = glass;
    pressedId = ev.pointerId;
    startX = ev.clientX;
    clearStretch(glass);
    glass.classList.remove("lg-pressed");
    /* Force a style flush so a fast re-press restarts the 110ms compression. */
    void glass.offsetWidth;
    glass.classList.add("lg-pressed");
  };

  const bindFeedback = () => {
    document.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    /* pointerleave does not bubble, but it does reach a capture listener. */
    document.addEventListener("pointerleave", release, true);
    window.addEventListener("blur", release);
  };

  /* ------------------------------------------------ background blur setting */

  const BLUR_KEY = "claude-biu:bg-blur:v1";
  const DEFAULT_BLUR = 18;
  const MIN_BLUR = 0;
  const MAX_BLUR = 40;

  const readBgBlur = () => {
    try {
      const raw = window.localStorage.getItem(BLUR_KEY);
      if (raw === null || raw === "") return DEFAULT_BLUR;
      const n = Number(raw);
      return Number.isFinite(n) ? clamp(Math.round(n), MIN_BLUR, MAX_BLUR) : DEFAULT_BLUR;
    } catch {
      return DEFAULT_BLUR;
    }
  };

  const applyBgBlur = (value) => {
    const v = clamp(Math.round(Number(value) || 0), MIN_BLUR, MAX_BLUR);
    const ratio = v / MAX_BLUR;
    const root = document.documentElement;
    root.style.setProperty("--lg-bg-blur", `${v}px`);
    root.style.setProperty("--lg-bg-blur-soft", `${Math.round(v * 0.65)}px`);
    root.style.setProperty("--lg-bg-veil-dark", (ratio * 0.42).toFixed(3));
    root.style.setProperty("--lg-bg-veil-light", (ratio * 0.46).toFixed(3));
    return v;
  };

  const saveBgBlur = (value) => {
    const v = applyBgBlur(value);
    try {
      window.localStorage.setItem(BLUR_KEY, String(v));
    } catch {
      /* ignore storage quota errors */
    }
    return v;
  };

  // Apply saved blur immediately before first paint
  applyBgBlur(readBgBlur());

  const injectBlurSetting = () => {
    if (!document.body || document.querySelector('[data-lg-blur-setting="1"]')) return;
    // Locate the native "圆角" row inside Settings -> 外观
    const candidates = document.querySelectorAll("div.text-medium");
    let anchorRow = null;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if ((el.textContent || "").trim() === "圆角") {
        const labelBox = el.parentElement;
        if (labelBox && /圆角大小/.test(labelBox.textContent || "")) {
          anchorRow = labelBox.parentElement;
          break;
        }
      }
    }
    if (!anchorRow || !anchorRow.parentElement) return;

    const current = readBgBlur();
    const row = document.createElement("div");
    row.className = "flex w-full items-center justify-between lg-blur-setting-row";
    row.setAttribute("data-lg-blur-setting", "1");

    const left = document.createElement("div");
    left.className = "mr-6 space-y-1";
    const title = document.createElement("div");
    title.className = "text-medium font-medium";
    title.textContent = "背景模糊度";
    const desc = document.createElement("div");
    desc.className = "text-sm text-zinc-500";
    desc.textContent = "调整透明背景与液态玻璃的模糊强度（0px 为完全通透）";
    left.appendChild(title);
    left.appendChild(desc);

    const right = document.createElement("div");
    right.className = "lg-blur-control";

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = String(MIN_BLUR);
    slider.max = String(MAX_BLUR);
    slider.step = "1";
    slider.value = String(current);
    slider.className = "lg-blur-slider";
    slider.setAttribute("aria-label", "背景模糊度");
    slider.style.setProperty("--lg-slider-pct", `${(current / MAX_BLUR) * 100}%`);

    const readout = document.createElement("span");
    readout.className = "lg-blur-value";
    readout.textContent = `${current}px`;

    slider.addEventListener("input", () => {
      const v = saveBgBlur(slider.value);
      readout.textContent = `${v}px`;
      slider.style.setProperty("--lg-slider-pct", `${(v / MAX_BLUR) * 100}%`);
    });

    right.appendChild(slider);
    right.appendChild(readout);
    row.appendChild(left);
    row.appendChild(right);

    anchorRow.insertAdjacentElement("afterend", row);

    /* ---- 桌面歌词方向（横排 / 竖排）与配色设置 ---- */
    const DL_ORIENT_KEY = "claude-biu:dl-orientation:v1";
    const DL_PALETTE_KEY = "claude-biu:dl-palette:v1";
    const DL_PALETTES = [
      { id: "mist", label: "海盐银", dot: "#9ED4CF" },
      { id: "azure", label: "晴空蓝", dot: "#7CC4FA" },
      { id: "sunset", label: "日落桃", dot: "#F4977A" },
      { id: "aurora", label: "极光绿", dot: "#6FD3B4" },
      { id: "pure", label: "纯粹白", dot: "#FFFFFF" },
    ];
    const readOrient = () => {
      try { return window.localStorage.getItem(DL_ORIENT_KEY) === "vertical" ? "vertical" : "horizontal"; }
      catch { return "horizontal"; }
    };
    const readPal = () => {
      try {
        const v = window.localStorage.getItem(DL_PALETTE_KEY);
        return DL_PALETTES.some((p) => p.id === v) ? v : "mist";
      } catch { return "mist"; }
    };

    // 1. 桌面歌词方向行
    const orientRow = document.createElement("div");
    orientRow.className = "flex w-full items-center justify-between lg-dl-setting-row";
    orientRow.setAttribute("data-lg-dl-orient", "1");

    const orientLeft = document.createElement("div");
    orientLeft.className = "mr-6 space-y-1";
    orientLeft.innerHTML = '<div class="text-medium font-medium">桌面歌词方向</div><div class="text-sm text-zinc-500">切换桌面悬浮歌词为横排或竖排显示</div>';

    const orientSeg = document.createElement("div");
    orientSeg.className = "lg-seg";
    let activeOrient = readOrient();
    const orientBtns = [
      { id: "horizontal", label: "横排" },
      { id: "vertical", label: "竖排" },
    ].map((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `lg-seg-btn ${activeOrient === opt.id ? "is-active" : ""}`;
      btn.textContent = opt.label;
      btn.addEventListener("click", () => {
        activeOrient = opt.id;
        try { window.localStorage.setItem(DL_ORIENT_KEY, opt.id); } catch { /* ignore */ }
        orientBtns.forEach((b) => b.el.classList.toggle("is-active", b.id === activeOrient));
        if (window.electron && typeof window.electron.setDesktopLyricsOrientation === "function") {
          window.electron.setDesktopLyricsOrientation(opt.id).catch(() => {});
        }
        if (window.electron && typeof window.electron.broadcastDesktopLyricsStyle === "function") {
          window.electron.broadcastDesktopLyricsStyle({ orientation: opt.id });
        }
      });
      orientSeg.appendChild(btn);
      return { id: opt.id, el: btn };
    });

    orientRow.appendChild(orientLeft);
    orientRow.appendChild(orientSeg);
    row.insertAdjacentElement("afterend", orientRow);

    // 2. 桌面歌词配色行
    const palRow = document.createElement("div");
    palRow.className = "flex w-full items-center justify-between lg-dl-setting-row";
    palRow.setAttribute("data-lg-dl-palette", "1");

    const palLeft = document.createElement("div");
    palLeft.className = "mr-6 space-y-1";
    palLeft.innerHTML = '<div class="text-medium font-medium">桌面歌词配色</div><div class="text-sm text-zinc-500">选择桌面歌词的渐变色彩主题</div>';

    const palGroup = document.createElement("div");
    palGroup.className = "lg-swatches";
    let activePal = readPal();
    const palBtns = DL_PALETTES.map((p) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `lg-swatch-btn ${activePal === p.id ? "is-active" : ""}`;
      btn.title = p.label;
      const dot = document.createElement("span");
      dot.className = "lg-swatch-dot";
      dot.style.backgroundColor = p.dot;
      const txt = document.createElement("span");
      txt.textContent = p.label;
      btn.appendChild(dot);
      btn.appendChild(txt);
      btn.addEventListener("click", () => {
        activePal = p.id;
        try { window.localStorage.setItem(DL_PALETTE_KEY, p.id); } catch { /* ignore */ }
        palBtns.forEach((b) => b.el.classList.toggle("is-active", b.id === activePal));
        if (window.electron && typeof window.electron.broadcastDesktopLyricsStyle === "function") {
          window.electron.broadcastDesktopLyricsStyle({ palette: p.id });
        }
      });
      palGroup.appendChild(btn);
      return { id: p.id, el: btn };
    });

    palRow.appendChild(palLeft);
    palRow.appendChild(palGroup);
    orientRow.insertAdjacentElement("afterend", palRow);
  };

  const watchSettings = () => {
    injectBlurSetting();
    if (typeof MutationObserver !== "function") return;
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        injectBlurSetting();
      });
    };
    const obs = new MutationObserver(schedule);
    obs.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("hashchange", schedule);
    window.addEventListener("popstate", schedule);
  };

  /* -------------------------------------------------------------------- boot */

  /* True only when every optical filter was actually mounted. */
  let filtersReady = false;

  const syncTransparency = () => {
    const reduce = !!(reducedTransparency && reducedTransparency.matches);
    document.documentElement.classList.toggle("lg-svg-ready", filtersReady && !reduce);
  };

  const tagDock = () => {
    const dock =
      document.querySelector('div[class~="relative"][class~="z-50"][class~="h-[88px]"]') ||
      document.querySelector('div[class~="z-50"][class~="h-[88px]"]') ||
      document.querySelector('div[class~="h-[88px]"]');
    if (!dock) return false;
    dock.classList.add("lg-bar");
    return true;
  };

  /**
   * The player dock is rendered by the React bundle, which may mount after
   * DOMContentLoaded. Watch for it once and stop as soon as it is tagged.
   */
  const watchDock = () => {
    if (tagDock() || typeof MutationObserver !== "function") return;
    const observer = new MutationObserver(() => {
      if (tagDock()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  };

  const boot = () => {
    if (!document.body || document.getElementById("lg-svg-defs")) return;

    applyBgBlur(readBgBlur());

    const urls = new Map();
    for (const profile of PROFILES) {
      const href = buildDisplacementMap(profile);
      if (href && href.length > 32) urls.set(profile.id, href);
    }

    mountFilters(urls);
    filtersReady = PROFILES.every((profile) => urls.has(profile.id));
    watchDock();
    watchSettings();
    syncTransparency();

    if (reducedTransparency) {
      if (typeof reducedTransparency.addEventListener === "function") {
        reducedTransparency.addEventListener("change", syncTransparency);
      } else if (typeof reducedTransparency.addListener === "function") {
        reducedTransparency.addListener(syncTransparency);
      }
    }

    bindFeedback();
  };

  if (document.body) boot();
  else document.addEventListener("DOMContentLoaded", boot, { once: true });
})();

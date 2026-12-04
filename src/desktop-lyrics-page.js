/* 桌面歌词页 —— 独立文件，加载在应用主包之前。
 *
 * 特性：
 * - 液态玻璃风格动效：弹性微焦淡入/滑出、翻译行错峰跟进、播放态柔光呼吸微扫
 * - 5 套精选渐变配色（海盐银 / 晴空蓝 / 日落桃 / 极光绿 / 霜白），带高对比双层阴影
 * - 支持「横排 / 竖排（writing-mode: vertical-rl）」实时切换，自动适配窗口尺寸与排版
 * - 解锁状态下悬浮液态玻璃控制胶囊：一键切方向、切配色、锁定穿透、关闭
 */
(() => {
  const ORIENT_KEY = "claude-biu:dl-orientation:v1";
  const PALETTE_KEY = "claude-biu:dl-palette:v1";

  const PALETTES = [
    { id: "mist", label: "海盐银", dot: "#9ED4CF" },
    { id: "azure", label: "晴空蓝", dot: "#7CC4FA" },
    { id: "sunset", label: "日落桃", dot: "#F4977A" },
    { id: "aurora", label: "极光绿", dot: "#6FD3B4" },
    { id: "pure", label: "纯粹白", dot: "#FFFFFF" },
  ];

  const VALID_PALETTE = new Set(PALETTES.map((p) => p.id));

  const readOrientation = () => {
    try {
      return window.localStorage.getItem(ORIENT_KEY) === "vertical" ? "vertical" : "horizontal";
    } catch {
      return "horizontal";
    }
  };

  const readPalette = () => {
    try {
      const v = window.localStorage.getItem(PALETTE_KEY);
      return VALID_PALETTE.has(v) ? v : "mist";
    } catch {
      return "mist";
    }
  };

  const writeStyle = (orientation, palette) => {
    try {
      if (orientation) window.localStorage.setItem(ORIENT_KEY, orientation);
      if (palette) window.localStorage.setItem(PALETTE_KEY, palette);
    } catch { /* ignore */ }
  };

  window.__DESKTOP_LYRICS_PAGE__ = function DesktopLyricsPage() {
    const B = window.__BIU__;
    if (!B) return null;
    const { jsx: h, jsxs: F, useState, useEffect, useCallback } = B;

    const [payload, setPayload] = useState(null);
    const [orientation, setOrientation] = useState(readOrientation);
    const [palette, setPalette] = useState(readPalette);

    // 透明窗口画布基础设置
    useEffect(() => {
      const html = document.documentElement;
      const body = document.body;
      const root = document.querySelector("#root");
      html.classList.add("dl-window");
      html.style.background = "transparent";
      body.style.background = "transparent";
      body.style.margin = "0";
      body.style.overflow = "hidden";
      if (root) {
        root.style.background = "transparent";
        root.style.overflow = "hidden";
      }
      return () => {
        html.classList.remove("dl-window");
        html.style.removeProperty("background");
        body.style.removeProperty("background");
        body.style.removeProperty("margin");
        body.style.removeProperty("overflow");
        if (root) {
          root.style.removeProperty("background");
          root.style.removeProperty("overflow");
        }
      };
    }, []);

    // 订阅主进程推送的歌词内容
    useEffect(() => {
      const api = window.electron;
      const off = api && typeof api.onDesktopLyricsContent === "function"
        ? api.onDesktopLyricsContent((data) => { if (data) setPayload(data); })
        : null;
      if (api && typeof api.getDesktopLyricsContent === "function") {
        api.getDesktopLyricsContent().then((data) => {
          if (data) setPayload((prev) => prev ?? data);
        }).catch(() => {});
      }
      return () => { if (typeof off === "function") off(); };
    }, []);

    // 订阅设置页或跨窗口发来的方向 / 配色变更
    useEffect(() => {
      const onStorage = (ev) => {
        if (ev.key === ORIENT_KEY) setOrientation(readOrientation());
        if (ev.key === PALETTE_KEY) setPalette(readPalette());
      };
      window.addEventListener("storage", onStorage);
      let offIpc = null;
      if (window.electron && typeof window.electron.onDesktopLyricsStyle === "function") {
        offIpc = window.electron.onDesktopLyricsStyle((st) => {
          if (!st || typeof st !== "object") return;
          if (st.orientation === "vertical" || st.orientation === "horizontal") {
            setOrientation(st.orientation);
          }
          if (st.palette && VALID_PALETTE.has(st.palette)) {
            setPalette(st.palette);
          }
        });
      }
      return () => {
        window.removeEventListener("storage", onStorage);
        if (typeof offIpc === "function") offIpc();
      };
    }, []);

    const toggleOrientation = useCallback(() => {
      const next = orientation === "vertical" ? "horizontal" : "vertical";
      setOrientation(next);
      writeStyle(next, null);
      if (window.electron && typeof window.electron.setDesktopLyricsOrientation === "function") {
        window.electron.setDesktopLyricsOrientation(next).catch(() => {});
      }
    }, [orientation]);

    const cyclePalette = useCallback(() => {
      const idx = PALETTES.findIndex((p) => p.id === palette);
      const next = PALETTES[(idx + 1) % PALETTES.length].id;
      setPalette(next);
      writeStyle(null, next);
    }, [palette]);

    const locked = payload ? Boolean(payload.locked) : true;
    const unlocked = !locked;
    const isPlaying = payload ? Boolean(payload.isPlaying) : false;
    const isVertical = orientation === "vertical";
    const fontSize = (payload && Number(payload.fontSize)) || 32;
    const transSize = Math.max(14, Math.round(fontSize * 0.56));
    const lineKey = payload ? `${payload.playId || "p"}-${payload.index ?? 0}-${orientation}` : `idle-${orientation}`;
    const currentPalette = PALETTES.find((p) => p.id === palette) || PALETTES[0];

    const stage = payload && payload.text
      ? F("div", {
          className: `dl-stage ${isVertical ? "is-vertical" : "is-horizontal"} ${isPlaying ? "is-playing" : "is-paused"} dl-palette-${palette}`,
          children: [
            h("div", {
              className: "dl-main-line",
              style: { fontSize: `${fontSize}px` },
              children: payload.text,
            }),
            payload.translation
              ? h("div", {
                  className: "dl-trans-line",
                  style: { fontSize: `${transSize}px` },
                  children: payload.translation,
                })
              : null,
          ],
        }, lineKey)
      : h("div", {
          className: `dl-idle ${isVertical ? "is-vertical" : ""}`,
          children: "歌词准备中…",
        });

    const toolbar = unlocked
      ? F("div", {
          className: `window-no-drag dl-toolbar ${isVertical ? "is-vertical" : ""}`,
          onMouseDown: (ev) => ev.stopPropagation(),
          children: [
            h("button", {
              type: "button",
              className: "dl-tool-btn",
              title: isVertical ? "切换为横排歌词" : "切换为竖排歌词",
              "aria-label": isVertical ? "切换为横排歌词" : "切换为竖排歌词",
              onClick: toggleOrientation,
              children: isVertical ? "横" : "竖",
            }),
            h("button", {
              type: "button",
              className: "dl-tool-btn",
              title: `切换配色（当前：${currentPalette.label}）`,
              "aria-label": "切换桌面歌词配色",
              onClick: cyclePalette,
              children: h("span", {
                className: "dl-tool-dot",
                style: { backgroundColor: currentPalette.dot },
              }),
            }),
            h("button", {
              type: "button",
              className: "dl-tool-btn",
              title: "锁定桌面歌词（鼠标穿透）",
              "aria-label": "锁定桌面歌词",
              onClick: () => window.electron.requestDesktopLyricsToggleLock(),
              children: "锁",
            }),
            h("button", {
              type: "button",
              className: "dl-tool-btn dl-tool-close",
              title: "关闭桌面歌词",
              "aria-label": "关闭桌面歌词",
              onClick: () => window.electron.requestDesktopLyricsToggle(),
              children: "✕",
            }),
          ],
        })
      : null;

    return F("div", {
      className: `window-drag dl-root ${unlocked ? "is-unlocked" : "is-locked"} ${isVertical ? "is-vertical" : "is-horizontal"}`,
      children: [stage, toolbar],
    });
  };
})();

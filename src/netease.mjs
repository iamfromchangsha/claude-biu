// 网易云音乐推荐接入（主进程）
//
// 只用网易云 Web 端的老版免加密 /api/ 端点 —— 与本应用已有的
// getSongByNetease / getLyricsByNetease 同一套风格，不需要 weapi 加密。
//
//   /api/nuser/account/get          登录状态
//   /api/v1/discovery/recommend/songs  每日推荐（需登录）
//   /api/v1/radio/get               私人 FM（免登录也可）
//
// 登录方式：打开网易云网页登录页，登录后从 Chromium cookie jar 里取 MUSIC_U。
import { BrowserWindow, ipcMain, session } from "electron";
import got from "got";
import Store from "electron-store";

const NETEASE_API = "https://interface.music.163.com";
const NETEASE_WEB = "https://music.163.com";
const NETEASE_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36`;

const neteaseGet = (path, params, cookie) =>
  got.get(`${NETEASE_API}${path}`, {
    searchParams: params || {},
    timeout: { request: 1e4 },
    retry: { limit: 2 },
    headers: {
      Referer: `${NETEASE_WEB}/`,
      origin: NETEASE_WEB,
      "user-agent": NETEASE_UA,
      ...(cookie ? { cookie } : {}),
    },
  }).json();

const normalizeSong = (s) => ({
  id: String(s.id ?? ""),
  name: s.name ?? "",
  artists: (s.ar || s.artists || []).map((a) => ({ id: String(a.id ?? ""), name: a.name ?? "" })),
  album: {
    name: s.al?.name ?? s.album?.name ?? "",
    cover: (s.al?.picUrl ?? s.album?.picUrl ?? "").replace(/^http:\/\//, "https://"),
  },
  duration: Number(s.dt ?? s.duration ?? 0),
});

// 不同接口把歌曲列表放在不同位置：每日推荐可能是 result.dailySongs /
// result.recommend / 顶层 recommend，私人 FM 是顶层 data 数组。
const pickList = (r) => {
  const candidates = [
    r?.result?.dailySongs,
    r?.result?.recommend,
    r?.result?.data,
    r?.result?.songs,
    r?.dailySongs,
    r?.recommend,
    r?.songs,
    r?.data,
  ];
  for (const c of candidates) if (Array.isArray(c)) return c;
  return [];
};

/* ------------------------------------------------------------------ 搜索 */

// /api/search/get 命中率高且返回 artists / album，但不带封面；
// 封面用 /api/song/detail 补（那个接口带 al.picUrl）。
const neteaseSearch = async (keyword, limit = 20, offset = 0) => {
  const r = await neteaseGet("/api/search/get", { s: keyword, type: "1", limit: String(limit), offset: String(offset) });
  if (r?.code !== 200) return [];
  return (r?.result?.songs || []).map(normalizeSong).filter((s) => s.name);
};

const neteaseSongDetail = async (ids) => {
  const list = (ids || []).filter(Boolean);
  if (!list.length) return [];
  // 老版 /api/song/detail 已返回 405，/api/album/{id} 返回 -462；
  // 只有 /api/v1/song/detail 还能用，且它带 al.picUrl（实测 50 个批量也没问题）。
  const r = await neteaseGet("/api/v1/song/detail", { ids: JSON.stringify(list) });
  if (r?.code !== 200 || !Array.isArray(r.songs)) return [];
  return r.songs.map(normalizeSong);
};

// 补封面：按批取 song/detail（/api/v1/song/detail 实测可一次 50 个）
const withCovers = async (songs) => {
  const need = songs.filter((s) => s.id && !s.album.cover).slice(0, 50);
  if (!need.length) return songs;
  try {
    const details = await neteaseSongDetail(need.map((s) => s.id));
    const byId = new Map(details.map((d) => [d.id, d]));
    return songs.map((s) => {
      const d = byId.get(s.id);
      if (!d) return s;
      return { ...s, album: { name: d.album.name || s.album.name, cover: d.album.cover || s.album.cover } };
    });
  } catch {
    return songs;
  }
};

export function registerNeteaseIpc({ channel, getUserDataPath }) {
  const store = new Store({ name: "netease-account", cwd: getUserDataPath() });
  const musicU = () => String(store.get("musicU") || "");
  const cookie = () => (musicU() ? `MUSIC_U=${musicU()}` : "");

  ipcMain.handle(channel.netease.account, async () => {
    if (!musicU()) return { loggedIn: false };
    try {
      const r = await neteaseGet("/api/nuser/account/get", {}, cookie());
      if (r?.code === 200 && r.profile) {
        return {
          loggedIn: true,
          userId: String(r.profile.userId ?? ""),
          nickname: r.profile.nickname ?? "",
          avatar: r.profile.avatarUrl ?? "",
        };
      }
      return { loggedIn: false };
    } catch (e) {
      return { loggedIn: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle(channel.netease.recommend, async () => {
    if (!musicU()) return { ok: false, reason: "not-logged-in", songs: [] };
    try {
      const r = await neteaseGet("/api/v1/discovery/recommend/songs", { total: "true" }, cookie());
      const list = pickList(r);
      return { ok: true, songs: list.map(normalizeSong) };
    } catch (e) {
      return { ok: false, reason: String(e?.message || e), songs: [] };
    }
  });

  ipcMain.handle(channel.netease.fm, async () => {
    try {
      const r = await neteaseGet("/api/v1/radio/get", { type: "0", id: "0" }, cookie());
      const list = pickList(r);
      return { ok: true, songs: list.map(normalizeSong) };
    } catch (e) {
      return { ok: false, reason: String(e?.message || e), songs: [] };
    }
  });

  ipcMain.handle(channel.netease.login, async () => {
    if (musicU()) return { ok: true, already: true };
    return new Promise((resolve) => {
      let settled = false;
      const win = new BrowserWindow({
        width: 1000,
        height: 760,
        title: "登录网易云音乐",
        autoHideMenuBar: true,
        backgroundColor: "#faf9f5",
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearInterval(poll);
        clearTimeout(deadline);
        try { win.destroy(); } catch { /* already gone */ }
        resolve(result);
      };
      const poll = setInterval(async () => {
        try {
          const cookies = await session.defaultSession.cookies.get({
            name: "MUSIC_U",
            domain: ".music.163.com",
          });
          const value = cookies?.[0]?.value;
          if (value) {
            store.set("musicU", value);
            finish({ ok: true });
          }
        } catch { /* cookie jar not ready yet */ }
      }, 1500);
      const deadline = setTimeout(() => finish({ ok: false, reason: "timeout" }), 5 * 60 * 1000);
      win.on("closed", () => finish({ ok: false, reason: "closed" }));
      win.loadURL(`${NETEASE_WEB}/#/login`).catch(() => finish({ ok: false, reason: "load-failed" }));
    });
  });

  ipcMain.handle(channel.netease.logout, async () => {
    store.delete("musicU");
    try {
      await session.defaultSession.cookies.remove(".music.163.com", "MUSIC_U");
    } catch { /* nothing to remove */ }
    return { ok: true };
  });

  // 按关键词搜歌 —— 收藏夹推荐用它做「种子定位」和「同艺人扩展」
  ipcMain.handle(channel.netease.search, async (_e, { keyword, limit } = {}) => {
    const q = String(keyword || "").trim();
    if (!q) return { ok: false, reason: "empty-keyword", songs: [] };
    try {
      const songs = await neteaseSearch(q, Math.min(30, Math.max(1, Number(limit) || 20)));
      return { ok: true, songs: await withCovers(songs) };
    } catch (e) {
      return { ok: false, reason: String(e?.message || e), songs: [] };
    }
  });

  // 批量补歌曲详情（封面 / 专辑 / 时长）
  ipcMain.handle(channel.netease.songDetail, async (_e, { ids } = {}) => {
    try {
      return { ok: true, songs: await neteaseSongDetail(Array.isArray(ids) ? ids : []) };
    } catch (e) {
      return { ok: false, reason: String(e?.message || e), songs: [] };
    }
  });
}

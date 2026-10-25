/* 网易云推荐页 —— 独立文件，加载在应用主包之前。
 *
 * 主包通过 window.__BIU__ 暴露 React 运行时、播放器 store、axios 实例和 toast；
 * 本文件在渲染时才读取它们，因此脚本的先后顺序不影响可用性。
 * 路由由主包注入：element: window.__NETEASE_PAGE__
 *
 * 注意：React 的自动运行时（jsx/jsxs）把子节点放在 props.children 里，
 * 不能把子节点当额外参数传（那会被当成 key）。
 */
(() => {
  const stripHtml = (t) => (t || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();

  // 归一化：去掉空白与标点，便于做包含判断
  const norm = (t) => stripHtml(t)
    .toLowerCase()
    .replace(/[\s\-_()（）【】\[\]「」『』《》·,，.。!！?？:：;；'"、/\\|~`@#$%^&*+=]/g, "");

  const parseDuration = (v) => {
    if (typeof v === "number") return v;
    if (!v) return 0;
    const s = String(v);
    if (s.includes(":")) {
      const parts = s.split(":").map((x) => Number(x) || 0);
      return parts.length === 3
        ? parts[0] * 3600 + parts[1] * 60 + parts[2]
        : parts[0] * 60 + parts[1];
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };

  const fmtDuration = (sec) => {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };

  // 从 B 站搜索结果里挑最像这首歌的一条
  const pickBest = (song, candidates) => {
    const ns = norm(song.name);
    const na = song.artists.map((a) => norm(a.name)).filter(Boolean);
    let best = null;
    let bestScore = -Infinity;
    for (const c of candidates || []) {
      if (!c || !c.bvid) continue;
      const title = stripHtml(c.title);
      const nt = norm(title);
      let score = 0;
      if (ns && nt && (nt.includes(ns) || ns.includes(nt))) score += 60;
      if (na.some((a) => a && nt.includes(a))) score += 26;
      const dur = parseDuration(c.duration);
      if (song.duration && dur) {
        const sd = song.duration / 1000;
        if (!sd) continue;
        const diff = Math.abs(sd - dur) / Math.max(sd, 1);
        if (diff < 0.08) score += 22;
        else if (diff < 0.2) score += 10;
        else if (diff > 0.6) score -= 12;
      }
      score += Math.log10(Math.max(1, Number(c.play) || 1)) * 3;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  };

  const toPlayItem = (song, c) => ({
    song,
    video: c,
    item: {
      type: "mv",
      bvid: c.bvid,
      title: stripHtml(c.title),
      cover: c.pic,
      ownerName: c.author,
      ownerMid: c.mid,
    },
  });

  /* =======================================================================
     收藏夹推荐：把一个收藏夹当种子，做个性化推荐
     ===================================================================== */

  // 标题里的噪声词
  const NOISE = /(官方|Official|official|MV|mv|高清|超清|蓝光|4K|1080P|720P|完整版|高音质|无损|Hi-?Res|动态歌词|歌词|纯享|现场|Remix|remix|Live|live|Cover|cover|翻唱|伴奏|纯音乐|轻音乐|首发|独家)/g;

  const cleanTitle = (t) => (t || "")
    .replace(/[【】\[\]（）()「」『』《》]/g, " ")
    .replace(NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 一条标题可能给出多个可搜的关键词
  const titleQueries = (t) => {
    const out = [];
    // 《》/【】里的内容最可能是歌名本身，优先搜
    for (const m of (t || "").match(/[《【]([^》】]{1,40})[》】]/g) || []) {
      const v = m.replace(/^[《【]|[\》】]$/g, "").trim();
      if (v && v.length >= 2) out.push(v);
    }
    const c = cleanTitle(t);
    out.push(c);
    const parts = c.split(/\s+[-–—－]\s+|\s{2,}/).filter(Boolean);
    if (parts.length === 2) out.push(parts[0], parts[1]);
    // 去重后最多 3 个
    return [...new Set(out)].filter((x) => x && x.length >= 2).slice(0, 3);
  };

  // 在候选里挑与原标题最接近的一首
  const pickClosest = (title, songs) => {
    const nt = norm(title);
    if (!nt) return null;
    let best = null;
    let bestScore = 0;
    for (const s of songs || []) {
      const ns = norm(s.name);
      const na = s.artists.map((a) => norm(a.name)).filter(Boolean);
      let sc = 0;
      if (ns && nt.includes(ns)) sc += 60;
      else if (ns && ns.includes(nt)) sc += 34;
      for (const a of na) if (a && nt.includes(a)) sc += 20;
      // 字符重合度
      if (ns) {
        const hit = [...nt].filter((ch) => ns.includes(ch)).length;
        sc += (hit / Math.max(1, nt.length)) * 30;
      }
      if (sc > bestScore) {
        bestScore = sc;
        best = s;
      }
    }
    return bestScore >= 30 ? best : null;
  };

  // 从种子歌名/专辑 + B 站原始标题里提取风格词。
  // 收藏夹标题里的「纯音乐」「钢琴版」「Remix」往往比规范歌名更能说明风格。
  const STYLE_WORDS = [
    "钢琴", "钢琴版", "纯音乐", "轻音乐", "八音盒", "助眠", "白噪音", "asmr",
    "古风", "国风", "电子", "电音", "摇滚", "朋克", "金属", "民谣", "说唱", "嘻哈", "R&B",
    "City Pop", "citypop", "爵士", "古典", "弦乐", "小提琴", "大提琴",
    "吉他", "琵琶", "二胡", "笛子", "萨克斯", "尤克里里", "口琴", "手风琴", "长笛", "竖琴",
    "BGM", "OST", "同人", "同人音乐", "游戏", "动漫", "二次元", "动画",
    "live", "现场", "remix", "dj", "cover", "翻唱", "重编", "改编", "伴奏",
    "慢歌", "快歌", "治愈", "伤感", "温柔", "抒情",
  ];
  const extractStyles = (song, rawTitle) => {
    const text = `${song.name} ${song.album.name} ${rawTitle || ""}`;
    const n = norm(text);
    // 用归一化后的词去重（live/Live、dj/DJ 算同一个），避免白占风格名额
    const hit = new Map();
    for (const w of STYLE_WORDS) {
      const nw = norm(w);
      if (nw && n.includes(nw) && !hit.has(nw)) hit.set(nw, w);
    }
    return [...hit.values()];
  };

  window.__NETEASE_PAGE__ = function NeteasePage() {
    const B = window.__BIU__;
    if (!B) return null;
    const { jsx: h, jsxs: F, useState, useEffect, useCallback, useRef, player, axios, toast } = B;

    const [account, setAccount] = useState(null);
    const [mode, setMode] = useState("daily");
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const [folders, setFolders] = useState([]);
    const [folderId, setFolderId] = useState(null);
    const cursor = useRef(0);
    const alive = useRef(true);

    const notify = useCallback((title, color) => {
      try { toast({ title, color }); } catch { /* toast unavailable */ }
    }, [toast]);

    // 登录：主进程开网易云网页登录页，拿到 cookie 后回写
    const login = useCallback(async () => {
      setLoading(true);
      try {
        const r = await window.electron.neteaseLogin();
        if (r && r.ok) {
          const a = await window.electron.neteaseAccount();
          setAccount(a);
          notify("登录成功", "success");
        } else {
          notify((r && r.reason) === "closed" ? "已取消登录" : ((r && r.reason) || "登录失败"), "warning");
        }
      } catch (e) {
        notify(String((e && e.message) || e), "warning");
      }
      if (alive.current) setLoading(false);
    }, [notify]);

    const logout = useCallback(async () => {
      try {
        await window.electron.neteaseLogout();
        setAccount({ loggedIn: false });
        notify("已退出网易云音乐", "success");
      } catch (e) {
        notify(String((e && e.message) || e), "warning");
      }
    }, [notify]);

    useEffect(() => {
      alive.current = true;
      window.electron.neteaseAccount()
        .then((a) => { if (alive.current) setAccount(a); })
        .catch(() => { if (alive.current) setAccount({ loggedIn: false }); });
      return () => { alive.current = false; };
    }, []);

    const searchOne = useCallback(async (song) => {
      const keyword = `${song.name} ${song.artists.map((a) => a.name).join(" ")}`.trim();
      if (!keyword) return null;
      const r = await axios.get("/x/web-interface/wbi/search/type", {
        params: {
          search_type: "video",
          keyword,
          page: 1,
          page_size: 8,
          order: "totalrank",
          tids: 3,
        },
        useWbi: true,
      });
      const cands = (r && r.data && r.data.result) || [];
      const best = pickBest(song, cands);
      return best ? toPlayItem(song, best) : null;
    }, [axios]);

    /* ---------------------------------------------------- 每日推荐 / 私人 FM */

    const load = useCallback(async (nextMode) => {
      const m = nextMode || mode;
      setMode(m);
      setLoading(true);
      setError("");
      setRows([]);
      cursor.current = 0;
      try {
        const res = m === "fm"
          ? await window.electron.neteaseFm()
          : await window.electron.neteaseRecommend();
        if (!res || !res.ok) {
          setError(res && res.reason === "not-logged-in"
            ? "请先登录网易云音乐，再获取每日推荐"
            : ((res && res.reason) || "获取推荐失败"));
          setLoading(false);
          return;
        }
        const songs = res.songs || [];
        if (!songs.length) {
          setError("没有取到推荐内容");
          setLoading(false);
          return;
        }
        setStatus(`正在为 ${songs.length} 首歌曲匹配 B 站视频…`);
        const collected = [];
        const worker = async () => {
          for (;;) {
            if (!alive.current) return;
            const i = cursor.current++;
            if (i >= songs.length) return;
            try {
              const hit = await searchOne(songs[i]);
              if (hit) {
                collected.push(hit);
                setRows([...collected]);
              }
            } catch { /* 单条失败不影响整批 */ }
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        if (alive.current) {
          setStatus(collected.length
            ? `匹配到 ${collected.length} / ${songs.length} 首`
            : "没有匹配到可播放的 B 站视频");
        }
      } catch (e) {
        setError(String((e && e.message) || e));
      }
      if (alive.current) setLoading(false);
    }, [mode, searchOne]);

    /* ------------------------------------------------------- 收藏夹推荐 */

    const loadFolders = useCallback(async () => {
      try {
        const nav = await axios.get("/x/web-interface/nav");
        const mid = nav && nav.data && nav.data.mid;
        if (!mid) return [];
        const [mine, collected] = await Promise.all([
          axios.get("/x/v3/fav/folder/created/list", { params: { up_mid: mid, ps: 50, pn: 1 } }),
          axios.get("/x/v3/fav/folder/collected/list", { params: { up_mid: mid, ps: 50, pn: 1, platform: "web" } }),
        ]);
        const map = (list, group) => (Array.isArray(list) ? list : [])
          // state: 0 = 正常；没这个字段的（我收藏的分组常见）一律保留
          .filter((f) => f.state === undefined || f.state === 0)
          .map((f) => ({
            id: f.id,
            title: f.title,
            group,
            // type=21 是「收藏夹合集」，内容要走 season/list 才有
            type: f.type,
            count: f.media_count || f.count || 0,
          }));
        return [
          ...map(mine && mine.data && mine.data.list, "我创建的"),
          ...map(collected && collected.data && collected.data.list, "我收藏的"),
        ];
      } catch {
        return [];
      }
    }, [axios]);

    const loadFolderItems = useCallback(async (fid, ftype) => {
      // 合集（type=21）：只能走 /x/space/fav/season/list，
      // 而且它直接带 bvid / title / upper / duration，不用再查 infos。
      if (ftype === 21) {
        const r = await axios.get("/x/space/fav/season/list", {
          params: { season_id: Number(fid), pn: 1, ps: 50 },
        });
        const medias = (r && r.data && r.data.medias) || [];
        return (Array.isArray(medias) ? medias : [])
          .filter((m) => m && (m.bvid || m.bv_id))
          .map((m) => ({
            type: m.type,
            bvid: m.bvid || m.bv_id,
            title: m.title,
            cover: m.cover,
            ownerName: m.upper && m.upper.name,
            ownerMid: m.upper && m.upper.mid,
            duration: m.duration,
          }));
      }

      const r1 = await axios.get("/x/v3/fav/resource/ids", {
        params: { media_id: Number(fid), platform: "web" },
      });
      const raw = (r1 && r1.data) || [];
      const ids = (Array.isArray(raw) ? raw : [])
        .filter((x) => x.type === 2 || x.type === 12)
        .map((x) => ({ id: x.id, type: x.type }));
      if (!ids.length) return [];
      // /x/v3/fav/resource/infos 一次最多 50 个，分批查（与应用自身一致）
      const batches = [];
      for (let i = 0; i < ids.length; i += 50) batches.push(ids.slice(i, i + 50));
      const results = await Promise.allSettled(batches.map((b) =>
        axios.get("/x/v3/fav/resource/infos", {
          params: { resources: b.map((x) => `${x.id}:${x.type}`).join(","), platform: "web" },
        })));
      const out = [];
      for (const r of results) {
        if (r.status !== "fulfilled") continue;
        const list = r.value && r.value.data;
        if (!Array.isArray(list)) continue;
        for (const x of list) {
          if (x.attr !== 0) continue;
          out.push({
            type: x.type,
            bvid: x.bvid || x.bv_id,
            title: x.title,
            cover: x.cover,
            ownerName: x.upper && x.upper.name,
            ownerMid: x.upper && x.upper.mid,
            duration: x.duration,
          });
        }
      }
      return out;
    }, [axios]);

    // 收藏夹 → 种子歌（去网易云定位规范歌曲）
    const seedFromItem = useCallback(async (item) => {
      for (const q of titleQueries(item.title)) {
        const r = await window.electron.neteaseSearch({ keyword: q, limit: 5 });
        if (!r || !r.ok || !r.songs || !r.songs.length) continue;
        const best = pickClosest(item.title, r.songs);
        if (best) return { item, song: best };
      }
      return null;
    }, []);

    // 由种子扩展候选：同艺人 > 合作者 > 风格相近
    const expand = useCallback(async (seeds) => {
      const artistWeight = new Map();
      const styleWeight = new Map();
      const seedIds = new Set();
      for (const s of seeds) {
        seedIds.add(s.song.id);
        s.song.artists.forEach((a, i) => {
          if (!a.name) return;
          const w = i === 0 ? 1 : 0.45;
          artistWeight.set(a.name, (artistWeight.get(a.name) || 0) + w);
        });
        extractStyles(s.song, s.item && s.item.title).forEach((w) => styleWeight.set(w, (styleWeight.get(w) || 0) + 1));
      }
      const topArtists = [...artistWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
      const topStyles = [...styleWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

      // A. 同艺人：按艺人名搜网易云，再筛出该艺人的歌
      const artistPool = [];
      for (const [artist, weight] of topArtists) {
        const r = await window.electron.neteaseSearch({ keyword: artist, limit: 20 });
        if (!r || !r.ok) continue;
        const mine = (r.songs || []).filter((s) => s.artists.some((a) => a.name === artist));
        mine.slice(0, 8).forEach((s, i) => {
          artistPool.push({ song: s, score: 50 * weight + (8 - i) * 0.4, reason: { kind: "artist", text: artist } });
        });
      }
      // B. 风格相近
      const stylePool = [];
      for (const [style] of topStyles) {
        const r = await window.electron.neteaseSearch({ keyword: style, limit: 20 });
        if (!r || !r.ok) continue;
        (r.songs || []).slice(0, 6).forEach((s, i) => {
          stylePool.push({ song: s, score: 20 + (6 - i) * 0.4, reason: { kind: "style", text: style } });
        });
      }
      // C. 合作者（种子歌里的非主艺人）
      const collabPool = [];
      const collaborators = new Map();
      for (const s of seeds) {
        s.song.artists.slice(1).forEach((a) => {
          if (a.name) collaborators.set(a.name, (collaborators.get(a.name) || 0) + 1);
        });
      }
      for (const [name] of [...collaborators.entries()].slice(0, 3)) {
        const r = await window.electron.neteaseSearch({ keyword: name, limit: 15 });
        if (!r || !r.ok) continue;
        (r.songs || []).slice(0, 5).forEach((s, i) => {
          collabPool.push({ song: s, score: 26 + (5 - i) * 0.4, reason: { kind: "collab", text: name } });
        });
      }

      // 三层按配额合并：否则同艺人(50)会把风格(20)/合作者(26)全挤掉，
      // 用户永远只看到一种推荐理由。
      const QUOTA = { artist: 12, style: 6, collab: 6 };
      const taken = new Set();
      const picked = [];
      const takeFrom = (pool, kind) => {
        let n = 0;
        for (const c of pool) {
          if (n >= QUOTA[kind]) break;
          if (!c.song || !c.song.id) continue;
          if (seedIds.has(c.song.id) || taken.has(c.song.id)) continue;
          taken.add(c.song.id);
          picked.push(c);
          n++;
        }
      };
      takeFrom(artistPool, "artist");
      takeFrom(stylePool, "style");
      takeFrom(collabPool, "collab");
      // 某一层不够就用其它层补满 24 条
      if (picked.length < 24) {
        for (const pool of [artistPool, collabPool, stylePool]) {
          for (const c of pool) {
            if (picked.length >= 24) break;
            if (!c.song || !c.song.id) continue;
            if (seedIds.has(c.song.id) || taken.has(c.song.id)) continue;
            taken.add(c.song.id);
            picked.push(c);
          }
        }
      }

      return picked.sort((a, b) => b.score - a.score).slice(0, 24);
    }, []);

    const loadFromFolder = useCallback(async (fid, folderTitle, ftype) => {
      setLoading(true);
      setError("");
      setRows([]);
      setStatus("正在读取收藏夹内容…");
      try {
        const items = await loadFolderItems(fid, ftype);
        if (!items.length) {
          setError("这个收藏夹里没有可用的内容");
          setLoading(false);
          return;
        }
        setStatus(`收藏夹里有 ${items.length} 个视频，正在定位对应的歌曲…`);
        const seeds = [];
        for (const item of items.slice(0, 40)) {
          if (!alive.current) return;
          try {
            const s = await seedFromItem(item);
            if (s) seeds.push(s);
          } catch { /* 单条失败继续 */ }
          if (seeds.length % 5 === 0) setStatus(`已定位 ${seeds.length} / ${Math.min(items.length, 40)} 首歌曲…`);
        }
        if (!seeds.length) {
          setError("没能从收藏夹标题定位到歌曲，换个收藏夹试试");
          setLoading(false);
          return;
        }
        setStatus(`已定位 ${seeds.length} 首，正在按你的口味扩展候选…`);
        const candidates = await expand(seeds);
        if (!candidates.length) {
          setError("没有扩展出新的候选");
          setLoading(false);
          return;
        }
        setStatus(`找到 ${candidates.length} 首候选，正在匹配 B 站视频…`);
        const collected = [];
        // 游标必须在创建 worker 之前归零：Array.from 的 mapper 是同步执行的，
        // worker 在第一个 await 之前就会取走索引，写在后面会把游标重置回去。
        cursor.current = 0;
        const workers = Array.from({ length: 3 }, async () => {
          for (;;) {
            if (!alive.current) return;
            const i = cursor.current++;
            if (i >= candidates.length) return;
            const c = candidates[i];
            try {
              const hit = await searchOne(c.song);
              if (hit) {
                hit.reason = c.reason;
                hit.score = c.score;
                collected.push(hit);
                // 按推荐分排序后再渲染，避免完成顺序打乱排名
                setRows([...collected].sort((a, b) => (b.score || 0) - (a.score || 0)));
              }
            } catch { /* 单条失败继续 */ }
          }
        });
        await Promise.all(workers);
        if (alive.current) {
          setStatus(`基于《${folderTitle}》推荐 ${collected.length} 首`);
        }
      } catch (e) {
        setError(String((e && e.message) || e));
      }
      if (alive.current) setLoading(false);
    }, [loadFolderItems, seedFromItem, expand, searchOne]);

    const startCollectionMode = useCallback(async () => {
      setMode("collection");
      setError("");
      setRows([]);
      if (!folders.length) {
        setStatus("正在读取收藏夹…");
        const list = await loadFolders();
        setFolders(list);
        if (!list.length) {
          setError("没有读到收藏夹（需要登录 B 站）");
          return;
        }
        setStatus(`已读取 ${list.length} 个收藏夹，选一个开始推荐`);
        return;
      }
      setStatus(`已读取 ${folders.length} 个收藏夹，选一个开始推荐`);
    }, [folders, loadFolders]);

    const chooseFolder = useCallback((f) => {
      setFolderId(f.id);
      loadFromFolder(f.id, f.title, f.type);
    }, [loadFromFolder]);

    const playAll = useCallback(async () => {
      const items = rows.map((r) => r.item).filter(Boolean);
      if (!items.length) {
        notify("没有可播放的内容", "warning");
        return;
      }
      await player.getState().playList(items);
      notify(`已加入 ${items.length} 首到播放列表`, "success");
    }, [rows, player, notify]);

    const playOne = useCallback(async (row) => {
      if (!row || !row.item) return;
      await player.getState().playList([row.item]);
    }, [player]);

    /* ------------------------------------------------------------ 渲染 */

    const rowList = rows.map((r, i) =>
      F("div", {
        key: `${r.song.id}-${i}`,
        className: "nx-row",
        children: [
          F("div", {
            className: "nx-cover",
            style: r.song.album.cover
              ? { backgroundImage: `url("${r.song.album.cover}")` }
              : undefined,
          }),
          F("div", {
            className: "nx-row-main min-w-0 flex-1",
            children: [
              F("div", { className: "nx-song truncate", children: r.song.name }),
              F("div", {
                className: "nx-meta truncate",
                children: `${r.song.artists.map((a) => a.name).join(" / ") || "未知歌手"}${r.song.album.name ? ` · ${r.song.album.name}` : ""}`,
              }),
              F("div", {
                className: "nx-hit truncate",
                children: [
                  r.item.title,
                  F("span", { className: "nx-hit-up", children: ` @${r.video.author || "未知UP"}` }),
                  r.video.duration
                    ? F("span", { className: "nx-hit-dur", children: ` ${fmtDuration(parseDuration(r.video.duration))}` })
                    : null,
                ],
              }),
            ],
          }),
          r.reason
            ? F("span", { className: `nx-tag is-${r.reason.kind}`, children:
                r.reason.kind === "artist" ? `同艺人 · ${r.reason.text}`
                  : r.reason.kind === "collab" ? `同合作者 · ${r.reason.text}`
                    : `风格相近 · ${r.reason.text}` })
            : null,
          F("button", {
            className: "nx-play",
            title: "播放",
            onClick: () => playOne(r),
            children: "▶",
          }),
        ],
      }));

    const listBody = rows.length
      ? F("div", { className: "nx-rows", children: rowList })
      : F("div", {
          className: "nx-empty",
          children: loading ? "正在生成推荐…" : "还没有内容，点「换一批」试试",
        });

    const accountBlock = account && account.loggedIn
      ? F("div", {
          className: "nx-user flex items-center gap-2",
          children: [
            account.avatar ? F("img", { className: "nx-avatar", src: account.avatar, alt: "" }) : null,
            F("span", { className: "text-sm", children: account.nickname || "已登录" }),
            F("button", { className: "nx-ghost-btn", onClick: logout, children: "退出" }),
          ],
        })
      : F("button", { className: "nx-primary-btn", onClick: login, children: "登录网易云音乐" });

    // 收藏夹选择（仅收藏夹推荐模式）
    const folderPicker = mode === "collection"
      ? F("div", {
          className: "nx-folders",
          children: [
            F("div", {
              className: "nx-folder-group",
              children: [
                F("span", { className: "nx-folder-label", children: "我创建的" }),
                F("div", {
                  className: "nx-chips",
                  children: folders.filter((f) => f.group === "我创建的").map((f) =>
                    F("button", {
                      key: `c-${f.id}`,
                      className: `nx-chip ${folderId === f.id ? "is-active" : ""}`,
                      onClick: () => chooseFolder(f),
                      title: f.title,
                      children: f.title,
                    })),
                }),
              ],
            }),
            F("div", {
              className: "nx-folder-group",
              children: [
                F("span", { className: "nx-folder-label", children: "我收藏的" }),
                F("div", {
                  className: "nx-chips",
                  children: folders.filter((f) => f.group === "我收藏的").map((f) =>
                    F("button", {
                      key: `f-${f.id}`,
                      className: `nx-chip ${folderId === f.id ? "is-active" : ""}`,
                      onClick: () => chooseFolder(f),
                      title: f.title,
                      children: f.title,
                    })),
                }),
              ],
            }),
          ],
        })
      : null;

    return F("div", {
      className: "nx-page h-full w-full flex flex-col",
      children: [
        F("div", {
          className: "nx-head px-4 pt-4 pb-2 flex flex-none flex-col gap-3",
          children: [
            F("div", {
              className: "flex items-center justify-between gap-3",
              children: [
                F("h1", { className: "nx-title", children: "网易云推荐" }),
                F("div", { className: "flex items-center gap-2", children: accountBlock }),
              ],
            }),
            F("div", {
              className: "flex items-center justify-between gap-3 flex-wrap",
              children: [
                F("div", {
                  className: "nx-tabs flex items-center gap-1",
                  children: [
                    F("button", {
                      className: `nx-tab ${mode === "daily" ? "is-active" : ""}`,
                      onClick: () => load("daily"),
                      children: "每日推荐",
                    }),
                    F("button", {
                      className: `nx-tab ${mode === "fm" ? "is-active" : ""}`,
                      onClick: () => load("fm"),
                      children: "私人 FM",
                    }),
                    F("button", {
                      className: `nx-tab ${mode === "collection" ? "is-active" : ""}`,
                      onClick: () => startCollectionMode(),
                      children: "收藏夹推荐",
                    }),
                  ],
                }),
                F("div", {
                  className: "flex items-center gap-2",
                  children: [
                    // 「换一批」只在每日推荐 / 私人 FM 模式下有；
                    // 收藏夹模式没有「下一批」的概念，但「播放全部」两种模式都要有。
                    mode !== "collection"
                      ? F("button", {
                          className: "nx-ghost-btn",
                          disabled: loading,
                          onClick: () => load(mode),
                          children: loading ? "加载中…" : "换一批",
                        })
                      : null,
                    F("button", {
                      className: "nx-primary-btn",
                      disabled: !rows.length,
                      onClick: playAll,
                      children: `播放全部${rows.length ? ` (${rows.length})` : ""}`,
                    }),
                  ],
                }),
              ],
            }),
            folderPicker,
            status || error
              ? F("div", { className: `nx-status ${error ? "is-error" : ""}`, children: error || status })
              : null,
          ],
        }),
        F("div", { className: "nx-list px-4 pb-6 flex-1 min-h-0 overflow-auto", children: listBody }),
      ],
    });
  };
})();

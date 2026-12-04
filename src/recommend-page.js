/* 首页「推荐音乐」—— 基于 B 站收藏夹的个性化推荐页（独立文件）。
 *
 * 主包通过 window.__BIU__ 暴露 React 运行时、播放器 store、axios 实例、toast 和
 * 收藏夹弹窗；本文件在渲染时才读取它们，因此脚本的先后顺序不影响可用性。
 * 路由由主包注入：首页 index 路由的 element 渲染 window.__RECOMMEND_PAGE__。
 *
 * 推荐是三路并行的「多通道」引擎：
 *   A. B 站协同关联（related）—— 快，先渲染，负责「和别人一起被收藏的歌」
 *   B. 网易云语义扩展（同艺人 / 同合作者 / 风格相近）—— 慢，负责品味迁移
 *   C. 常听 UP 主 —— 负责「你就是喜欢这个 UP」
 *
 * 注意：React 的自动运行时（jsx/jsxs）把子节点放在 props.children 里，
 * 不能把子节点当额外参数传（那会被当成 key）。
 */
(() => {
  const STORAGE_KEY = "claude-biu:rcmd-folders:v1";
  const RELATED_QUOTA = 14;
  const QUOTA = { artist: 7, collab: 4, style: 4, up: 4 };
  const MAX_ROWS = 28;

  /* ------------------------------------------------------------ 文本工具 */

  const stripHtml = (t) => (t || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();

  // 归一化：去掉空白与标点，便于做包含判断与标题去重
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

  const fmtCount = (n) => {
    const v = Number(n) || 0;
    if (v >= 1e8) return `${(v / 1e8).toFixed(1)}亿`;
    if (v >= 1e4) return `${(v / 1e4).toFixed(1)}万`;
    return String(Math.round(v));
  };

  // 封面统一走 https：B 站接口经常给 //i0.hdslb.com/... 或 http://
  const coverUrl = (u) => {
    const s = String(u || "").trim();
    if (!s) return "";
    if (s.startsWith("//")) return `https:${s}`;
    if (s.startsWith("http://")) return `https://${s.slice(7)}`;
    return s;
  };

  // 推荐理由里引用的种子标题：去括号、截断，避免把整条长标题塞进标签
  const shortTitle = (t) => {
    const s = stripHtml(t || "").replace(/^[【\[（(]\s*|\s*[】\]）)]$/g, "").trim();
    return s.length > 18 ? `${s.slice(0, 18)}…` : s;
  };

  /* -------------------------------------------------- 标题 → 搜索关键词 */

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
    for (const m of (t || "").match(/[《【]([^》】]{1,40})[》】]/g) || []) {
      const v = m.replace(/^[《【]|[\》】]$/g, "").trim();
      if (v && v.length >= 2) out.push(v);
    }
    const c = cleanTitle(t);
    out.push(c);
    const parts = c.split(/\s+[-–—－]\s+|\s{2,}/).filter(Boolean);
    if (parts.length === 2) out.push(parts[0], parts[1]);
    return [...new Set(out)].filter((x) => x && x.length >= 2).slice(0, 3);
  };

  /* ------------------------------------------- 网易云结果 → 最像的一首 */

  // 在候选里挑与原标题最接近的一首
  const pickClosest = (title, songs) => {
    const nt = norm(title);
    if (!nt) return null;
    let best = null;
    let bestScore = 0;
    for (const s of songs || []) {
      const ns = norm(s.name);
      const na = (s.artists || []).map((a) => norm(a.name)).filter(Boolean);
      let sc = 0;
      if (ns && nt.includes(ns)) sc += 60;
      else if (ns && ns.includes(nt)) sc += 34;
      for (const a of na) if (a && nt.includes(a)) sc += 20;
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

  // 从 B 站搜索结果里挑最像这首歌的一条（minScore 用来挡掉明显不相关的）
  const pickBest = (song, candidates, minScore) => {
    const ns = norm(song.name);
    const na = (song.artists || []).map((a) => norm(a.name)).filter(Boolean);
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
    return bestScore >= (minScore === undefined ? -Infinity : minScore) ? best : null;
  };

  /* ---------------------------------------------------------- 风格词库 */

  // 与 src/netease-page.js 保持一致：风格词从种子歌名/专辑 + B 站原始标题里提取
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
    const album = (song.album && song.album.name) || "";
    const n = norm(`${song.name} ${album} ${rawTitle || ""}`);
    const hit = new Map();
    for (const w of STYLE_WORDS) {
      const nw = norm(w);
      if (nw && n.includes(nw) && !hit.has(nw)) hit.set(nw, w);
    }
    return [...hit.values()];
  };

  /* ------------------------------------------------------ 音乐性判定规则 */

  const MUSIC_TIDS = new Set([3, 28, 29, 30, 31, 59, 130, 193, 194, 243, 244, 266, 267]);
  const MUSIC_TITLE_RE = /《[^》]+》|翻唱|Cover|MV|OST|BGM|纯音乐|轻音乐|钢琴|吉他|Remix|Live|完整版|单曲|主题曲|片尾曲|插曲|合唱|Vocaloid|初音|洛天依|演奏/i;

  /* ------------------------------------------------------------ 小工具 */

  // Fisher-Yates；返回副本，不动原数组
  const shuffle = (list) => {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  };

  // 取 n 个种子，优先 ownerMid 不重复，保证跨 UP 的多样性
  const diverseSeeds = (items, n) => {
    const pool = shuffle(items || []);
    const picked = [];
    const mids = new Set();
    for (const it of pool) {
      if (picked.length >= n) break;
      if (it.ownerMid && mids.has(it.ownerMid)) continue;
      if (it.ownerMid) mids.add(it.ownerMid);
      picked.push(it);
    }
    for (const it of pool) {
      if (picked.length >= n) break;
      if (!picked.includes(it)) picked.push(it);
    }
    return picked;
  };

  // 固定并发的 worker 池：游标在第一个 await 之前自增，因此是安全的
  const runPool = async (list, limit, worker) => {
    let cursor = 0;
    const run = async () => {
      for (;;) {
        const i = cursor++;
        if (i >= list.length) return;
        try {
          await worker(list[i], i);
        } catch { /* 单条失败不影响整批 */ }
      }
    };
    const n = Math.max(1, Math.min(limit || 3, list.length || 1));
    await Promise.all(Array.from({ length: n }, run));
  };

  // 同上的池，但拿到 quota 条就停（用于「同艺人 / 同合作者 / 风格」分层配额）
  const fillQuota = async (list, quota, limit, worker) => {
    const out = [];
    let cursor = 0;
    const run = async () => {
      for (;;) {
        if (out.length >= quota) return;
        const i = cursor++;
        if (i >= list.length) return;
        let hit = null;
        try {
          hit = await worker(list[i], i);
        } catch { hit = null; }
        if (hit && out.length < quota) out.push(hit);
      }
    };
    const n = Math.max(1, Math.min(limit || 3, list.length || 1));
    await Promise.all(Array.from({ length: n }, run));
    return out;
  };

  /* ---------------------------------------------------------- 持久化 */

  const folderKeyOf = (folders) => (folders || [])
    .filter((f) => f && f.id != null)
    .map((f) => `${f.id}:${f.type == null ? "" : f.type}`)
    .sort()
    .join(",");

  const readStored = () => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((f) => f && f.id != null)
        .map((f) => ({
          id: f.id,
          title: f.title || "未命名收藏夹",
          type: f.type,
          group: f.group || "我创建的",
        }));
    } catch {
      return [];
    }
  };

  const writeStored = (folders) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify((folders || []).map((f) => ({
        id: f.id,
        title: f.title,
        type: f.type,
        group: f.group,
      }))));
    } catch { /* 隐私模式下写入会失败，忽略 */ }
  };

  // folderKey -> 已经推给用户过的 bvid：换一批时用来跳过
  const SEEN = new Map();

  /* ============================================================ 页面 */

  window.__RECOMMEND_PAGE__ = function RecommendPage() {
    if (!window.__BIU__) return null;
    const { jsx: h, jsxs: F, useState, useEffect, useCallback, useRef, player, axios, toast, favModal } = window.__BIU__;

    // 首屏只读一次 localStorage / 缓存：之后的 state 变化不再回读
    const bootRef = useRef(null);
    if (!bootRef.current) {
      const stored = readStored();
      const cache = window.__RCMD_CACHE__;
      const matched = !!(cache && cache.folderKey === folderKeyOf(stored) &&
        Array.isArray(cache.rows) && cache.rows.length);
      bootRef.current = {
        stored,
        cache: cache || null,
        restored: matched,
      };
    }

    const [folders, setFolders] = useState([]);
    const [selected, setSelected] = useState(() => bootRef.current.stored);
    const [pickerOpen, setPickerOpen] = useState(() => bootRef.current.stored.length === 0);
    const [multi, setMulti] = useState(false);
    const [rows, setRows] = useState(() => (bootRef.current.restored ? bootRef.current.cache.rows : []));
    const [status, setStatus] = useState(() => (bootRef.current.restored ? (bootRef.current.cache.status || "") : ""));
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [busyFolders, setBusyFolders] = useState(false);
    const [needLogin, setNeedLogin] = useState(false);

    const runIdRef = useRef(0);
    const alive = useRef(true);
    const firstSelection = useRef(true);

    useEffect(() => {
      alive.current = true;
      return () => { alive.current = false; };
    }, []);

    // 选中即持久化（首次渲染不写，避免把空选择盖掉已存的值）
    useEffect(() => {
      if (firstSelection.current) {
        firstSelection.current = false;
        return;
      }
      writeStored(selected);
    }, [selected]);

    const notify = useCallback((title, color) => {
      try { toast({ title, color }); } catch { /* toast unavailable */ }
    }, [toast]);

    /* ------------------------------------------------------ 收藏夹读取 */

    const fetchFolders = useCallback(async () => {
      const nav = await axios.get("/x/web-interface/nav");
      const mid = nav && nav.data && nav.data.mid;
      if (!mid) return { mid: 0, list: [] };
      const [mine, collected] = await Promise.all([
        axios.get("/x/v3/fav/folder/created/list", { params: { up_mid: mid, ps: 50, pn: 1 } }),
        axios.get("/x/v3/fav/folder/collected/list", { params: { up_mid: mid, ps: 50, pn: 1, platform: "web" } }),
      ]);
      const map = (list, group) => (Array.isArray(list) ? list : [])
        // state: 0 = 正常；没这个字段的（我收藏的分组常见）一律保留
        .filter((f) => f && (f.state === undefined || f.state === 0))
        .map((f) => ({
          id: f.id,
          title: f.title || "未命名收藏夹",
          group,
          // type=21 是「收藏夹合集」，内容要走 season/list 才有
          type: f.type,
          count: f.media_count || f.count || 0,
        }));
      return {
        mid,
        list: [
          ...map(mine && mine.data && mine.data.list, "我创建的"),
          ...map(collected && collected.data && collected.data.list, "我收藏的"),
        ],
      };
    }, [axios]);

    // 收藏夹内容 → 统一的 item 结构
    const loadFolderItems = useCallback(async (fid, ftype) => {
      // 合集（type=21）：走 season/list，它直接带 bvid / title / upper / duration
      if (ftype === 21) {
        const page = async (pn) => {
          const r = await axios.get("/x/space/fav/season/list", {
            params: { season_id: Number(fid), pn, ps: 50 },
          });
          const medias = (r && r.data && r.data.medias) || [];
          return Array.isArray(medias) ? medias : [];
        };
        const first = await page(1);
        let medias = first;
        if (first.length === 50) {
          try {
            medias = first.concat(await page(2));
          } catch { /* 第二页失败不影响第一页 */ }
        }
        return medias
          .filter((m) => m && (m.bvid || m.bv_id))
          .map((m) => ({
            bvid: m.bvid || m.bv_id,
            aid: m.aid,
            title: m.title || "",
            cover: coverUrl(m.cover),
            ownerName: (m.upper && m.upper.name) || "",
            ownerMid: m.upper && m.upper.mid,
            duration: parseDuration(m.duration),
          }));
      }

      const r1 = await axios.get("/x/v3/fav/resource/ids", {
        params: { media_id: Number(fid), platform: "web" },
      });
      const raw = (r1 && r1.data) || [];
      const ids = (Array.isArray(raw) ? raw : [])
        .filter((x) => x && (x.type === 2 || x.type === 12))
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
          if (!x || x.attr !== 0) continue;
          if (!(x.bvid || x.bv_id)) continue;
          out.push({
            bvid: x.bvid || x.bv_id,
            aid: x.id,
            title: x.title || "",
            cover: coverUrl(x.cover),
            ownerName: (x.upper && x.upper.name) || "",
            ownerMid: x.upper && x.upper.mid,
            duration: parseDuration(x.duration),
          });
        }
      }
      return out;
    }, [axios]);

    /* ------------------------------------------------------- B 站接口 */

    const relatedOf = useCallback(async (bvid) => {
      const r = await axios.get("/x/web-interface/archive/related", { params: { bvid } });
      const list = (r && r.data) || [];
      return Array.isArray(list) ? list : [];
    }, [axios]);

    const searchByKeyword = useCallback(async (keyword, pageSize) => {
      const r = await axios.get("/x/web-interface/wbi/search/type", {
        params: {
          search_type: "video",
          keyword,
          page: 1,
          page_size: pageSize || 8,
          order: "totalrank",
          tids: 3,
        },
        useWbi: true,
      });
      const list = (r && r.data && r.data.result) || [];
      return Array.isArray(list) ? list : [];
    }, [axios]);

    // 网易云的一首歌 → B 站视频；reject 用来跳过自有 / 已推 / 已选
    const searchSong = useCallback(async (song, pageSize, reject) => {
      const keyword = `${song.name} ${(song.artists || []).map((a) => a.name).join(" ")}`.trim();
      if (!keyword) return null;
      const list = await searchByKeyword(keyword, pageSize || 8);
      const cands = list.filter((v) => v && v.bvid && !(reject && reject(v.bvid, stripHtml(v.title || ""))));
      return pickBest(song, cands, 20);
    }, [searchByKeyword]);

    // 收藏夹条目 → 网易云规范歌曲（给 B 通道做语义扩展）
    const resolveSong = useCallback(async (item) => {
      if (!window.electron || typeof window.electron.neteaseSearch !== "function") return null;
      for (const q of titleQueries(item.title)) {
        try {
          const r = await window.electron.neteaseSearch({ keyword: q, limit: 5 });
          if (!r || !r.ok || !r.songs || !r.songs.length) continue;
          const best = pickClosest(item.title, r.songs);
          if (best) return { item, song: best };
        } catch { /* 单条失败继续 */ }
      }
      return null;
    }, []);

    /* --------------------------------------------------------- 生成器 */

    const generate = useCallback(async (folderList, opts) => {
      const list = (folderList || []).filter((f) => f && f.id != null);
      if (!list.length) return;
      const options = opts || {};
      const next = !!options.next;
      const key = folderKeyOf(list);
      const runId = ++runIdRef.current;
      const live = () => alive.current && runId === runIdRef.current;

      setError("");
      setLoading(true);
      if (!next) setRows([]);
      setStatus("正在读取收藏夹内容…");

      try {
        /* ---------------------------------------------------- 读收藏夹 */
        const parts = await Promise.all(list.map(async (f) => {
          try {
            return await loadFolderItems(f.id, f.type);
          } catch {
            return [];
          }
        }));
        const items = [];
        for (const part of parts) for (const it of part) items.push(it);
        if (!live()) return;
        if (!items.length) {
          setError("收藏夹里没有可用的视频（需要公开的、带 bvid 的视频）");
          setLoading(false);
          return;
        }

        /* ------------------------------------------------ 自有内容索引 */
        const ownedBvids = new Set();
        const ownedNormTitles = new Set();
        const ownedUpMids = new Set();
        const upCounts = new Map();
        for (const it of items) {
          if (it.bvid) ownedBvids.add(it.bvid);
          const nt = norm(it.title);
          if (nt) ownedNormTitles.add(nt);
          if (it.ownerMid) {
            ownedUpMids.add(it.ownerMid);
            const rec = upCounts.get(it.ownerMid) || { mid: it.ownerMid, name: it.ownerName || "", count: 0 };
            rec.count += 1;
            if (!rec.name && it.ownerName) rec.name = it.ownerName;
            upCounts.set(it.ownerMid, rec);
          }
        }

        const seenSet = SEEN.get(key) || new Set();
        const seeds = diverseSeeds(items, 10).filter((s) => s.bvid);
        if (!seeds.length) {
          setError("收藏夹里的视频缺少 bvid，读不到内容");
          setLoading(false);
          return;
        }

        /* ============================================ A. B 站协同关联 */
        setStatus("正在分析收藏夹里的歌曲关联…");
        const agg = new Map();
        const aSeeds = seeds.slice(0, 8);
        await runPool(aSeeds, 3, async (seed) => {
          const related = await relatedOf(seed.bvid);
          for (const v of related) {
            if (!v || !v.bvid) continue;
            const title = stripHtml(v.title || "");
            const tid = Number(v.tid);
            const isMusicZone = MUSIC_TIDS.has(tid) || v.pid_name_v2 === "音乐";
            const ownerMid = v.owner && v.owner.mid;
            const isSameUp = !!(ownerMid && ownedUpMids.has(ownerMid));
            if (!isMusicZone && !MUSIC_TITLE_RE.test(title) && !isSameUp) continue;
            const dur = parseDuration(v.duration);
            if (dur < 40 || dur > 1200) continue;
            if (ownedBvids.has(v.bvid) || seenSet.has(v.bvid)) continue;
            if (ownedNormTitles.has(norm(title))) continue;

            const hit = agg.get(v.bvid);
            if (hit) {
              if (!hit.seeds.some((s) => s.bvid === seed.bvid)) hit.seeds.push(seed);
              hit.isMusicZone = hit.isMusicZone || isMusicZone;
              hit.isSameUp = hit.isSameUp || isSameUp;
              hit.play = Math.max(hit.play, Number(v.stat && v.stat.view) || 0);
              continue;
            }
            agg.set(v.bvid, {
              video: v,
              title,
              dur,
              play: Number(v.stat && v.stat.view) || 0,
              isMusicZone,
              isSameUp,
              seeds: [seed],
            });
          }
        });
        if (!live()) return;

        const relatedRows = [];
        for (const rec of agg.values()) {
          const hitCount = rec.seeds.length;
          const seed = rec.seeds[0];
          const shortSeed = shortTitle(seed.title) || "收藏夹";
          const score = hitCount * 38 +
            (rec.isMusicZone ? 16 : 0) +
            (rec.isSameUp ? 12 : 0) +
            Math.log10(Math.max(1, rec.play)) * 2.5 +
            (rec.dur >= 90 && rec.dur <= 420 ? 6 : 0);
          relatedRows.push({
            bvid: rec.video.bvid,
            aid: rec.video.aid,
            score,
            play: rec.play,
            duration: rec.dur,
            hint: "",
            reason: {
              kind: "related",
              text: hitCount >= 2
                ? `与《${shortSeed}》等 ${hitCount} 首相关`
                : `源自《${shortSeed}》`,
            },
            item: {
              type: "mv",
              bvid: rec.video.bvid,
              title: rec.title || "未命名视频",
              cover: coverUrl(rec.video.pic),
              ownerName: (rec.video.owner && rec.video.owner.name) || "",
              ownerMid: rec.video.owner && rec.video.owner.mid,
            },
          });
        }
        relatedRows.sort((a, b) => b.score - a.score);

        // 配额 + 标题去重
        const aPick = [];
        const aTitles = new Set();
        for (const r of relatedRows) {
          if (aPick.length >= RELATED_QUOTA) break;
          const nt = norm(r.item.title);
          if (nt && aTitles.has(nt)) continue;
          if (nt) aTitles.add(nt);
          aPick.push(r);
        }

        // 先把 A 通道渲染出来，别让用户干等 B/C
        setRows(aPick.slice());
        setLoading(false);
        setStatus(aPick.length
          ? `已找到 ${aPick.length} 首相关推荐，正在扩展同艺人 / 风格 / 常听 UP 主…`
          : "相关推荐为空，正在用网易云语义扩展…");

        if (!live()) return;

        /* ------------------------------------- 已占用（跨通道去重） */
        const pickedBvids = new Set(aPick.map((r) => r.bvid));
        const pickedTitles = new Set(aPick.map((r) => norm(r.item.title)).filter(Boolean));
        const taken = (bvid, title) => {
          if (!bvid) return true;
          if (ownedBvids.has(bvid) || seenSet.has(bvid) || pickedBvids.has(bvid)) return true;
          const nt = norm(title);
          return !!(nt && (ownedNormTitles.has(nt) || pickedTitles.has(nt)));
        };
        const claim = (bvid, title) => {
          pickedBvids.add(bvid);
          const nt = norm(title);
          if (nt) pickedTitles.add(nt);
        };

        /* ======================================== B. 网易云语义扩展 */
        const channelB = async () => {
          const out = { artist: [], collab: [], style: [] };
          if (!window.electron || typeof window.electron.neteaseSearch !== "function") return out;

          const bSeeds = diverseSeeds(items, 12).filter((s) => s.bvid);
          const resolved = [];
          await runPool(bSeeds, 3, async (item) => {
            const hit = await resolveSong(item);
            if (hit) resolved.push(hit);
          });
          if (!alive.current || runId !== runIdRef.current) return out;
          if (!resolved.length) return out;

          const artistWeight = new Map();
          const collabWeight = new Map();
          const styleWeight = new Map();
          for (const s of resolved) {
            (s.song.artists || []).forEach((a, i) => {
              if (!a || !a.name) return;
              artistWeight.set(a.name, (artistWeight.get(a.name) || 0) + (i === 0 ? 1 : 0.45));
            });
            (s.song.artists || []).slice(1).forEach((a) => {
              if (a && a.name) collabWeight.set(a.name, (collabWeight.get(a.name) || 0) + 1);
            });
            extractStyles(s.song, s.item && s.item.title).forEach((w) =>
              styleWeight.set(w, (styleWeight.get(w) || 0) + 1));
          }
          const topArtists = [...artistWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
          const topCollabs = [...collabWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
          const topStyles = [...styleWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

          const netease = async (keyword, limit) => {
            try {
              const r = await window.electron.neteaseSearch({ keyword, limit });
              return r && r.ok && Array.isArray(r.songs) ? r.songs : [];
            } catch {
              return [];
            }
          };

          // 候选池：同艺人 > 同合作者 > 风格相近
          const artistPool = [];
          for (const [artist] of topArtists) {
            const songs = await netease(artist, 20);
            const mine = songs.filter((s) => (s.artists || []).some((a) => a.name === artist));
            mine.slice(0, 8).forEach((song) => artistPool.push({ song, kind: "artist", label: artist }));
          }
          const collabPool = [];
          for (const [name] of topCollabs) {
            const songs = await netease(name, 15);
            songs.slice(0, 5).forEach((song) => collabPool.push({ song, kind: "collab", label: name }));
          }
          const stylePool = [];
          for (const [style] of topStyles) {
            const songs = await netease(style, 20);
            songs.slice(0, 6).forEach((song) => stylePool.push({ song, kind: "style", label: style }));
          }

          const LABEL = { artist: "同艺人", collab: "同合作者", style: "风格相近" };
          const BASE = { artist: 86, collab: 74, style: 66 };
          const toRow = (best, cand, score) => {
            const title = stripHtml(best.title || "");
            const dur = parseDuration(best.duration);
            claim(best.bvid, title);
            return {
              bvid: best.bvid,
              aid: best.aid,
              score,
              play: Number(best.play) || 0,
              duration: dur,
              hint: [cand.song.name, (cand.song.artists || []).map((a) => a.name).join(" / ")]
                .filter(Boolean).join(" · "),
              reason: { kind: cand.kind, text: `${LABEL[cand.kind]} · ${cand.label}` },
              item: {
                type: "mv",
                bvid: best.bvid,
                title: title || "未命名视频",
                cover: coverUrl(best.pic),
                ownerName: best.author || "",
                ownerMid: best.mid,
              },
            };
          };

          out.artist = await fillQuota(artistPool, QUOTA.artist, 3, async (cand) => {
            const best = await searchSong(cand.song, 8, taken);
            if (!best) return null;
            const title = stripHtml(best.title || "");
            if (taken(best.bvid, title)) return null;
            return toRow(best, cand, BASE.artist - out.artist.length * 0.7);
          });
          out.collab = await fillQuota(collabPool, QUOTA.collab, 3, async (cand) => {
            const best = await searchSong(cand.song, 8, taken);
            if (!best) return null;
            const title = stripHtml(best.title || "");
            if (taken(best.bvid, title)) return null;
            return toRow(best, cand, BASE.collab - out.collab.length * 0.7);
          });
          out.style = await fillQuota(stylePool, QUOTA.style, 3, async (cand) => {
            const best = await searchSong(cand.song, 8, taken);
            if (!best) return null;
            const title = stripHtml(best.title || "");
            if (taken(best.bvid, title)) return null;
            return toRow(best, cand, BASE.style - out.style.length * 0.7);
          });
          return out;
        };

        /* ============================================ C. 常听 UP 主 */
        const channelC = async () => {
          const tops = [...upCounts.values()]
            .filter((u) => u.count >= 2 && u.name)
            .sort((a, b) => b.count - a.count)
            .slice(0, 3);
          if (!tops.length) return [];
          const out = [];
          for (const up of tops) {
            if (out.length >= QUOTA.up) break;
            if (!alive.current || runId !== runIdRef.current) break;
            const list = await searchByKeyword(up.name, 10);
            let perUp = 0;
            for (const v of list) {
              if (out.length >= QUOTA.up || perUp >= 2) break;
              if (!v || !v.bvid) continue;
              if (stripHtml(v.author || "") !== up.name) continue;
              const title = stripHtml(v.title || "");
              if (taken(v.bvid, title)) continue;
              const dur = parseDuration(v.duration);
              claim(v.bvid, title);
              out.push({
                bvid: v.bvid,
                aid: v.aid,
                score: 70 - out.length * 0.8 + Math.log10(Math.max(1, Number(v.play) || 1)) * 0.6,
                play: Number(v.play) || 0,
                duration: dur,
                hint: "",
                reason: { kind: "up", text: `常听UP · ${up.name}` },
                item: {
                  type: "mv",
                  bvid: v.bvid,
                  title: title || "未命名视频",
                  cover: coverUrl(v.pic),
                  ownerName: up.name,
                  ownerMid: up.mid,
                },
              });
              perUp++;
            }
          }
          return out;
        };

        const [bOut, cRows] = await Promise.all([
          channelB().catch(() => ({ artist: [], collab: [], style: [] })),
          channelC().catch(() => []),
        ]);
        if (!live()) return;

        /* --------------------------------------------------- 合并配额 */
        const queues = [
          { rows: aPick.slice(), quota: RELATED_QUOTA, taken: 0 },
          { rows: bOut.artist.slice(), quota: QUOTA.artist, taken: 0 },
          { rows: bOut.collab.slice(), quota: QUOTA.collab, taken: 0 },
          { rows: bOut.style.slice(), quota: QUOTA.style, taken: 0 },
          { rows: cRows.slice(), quota: QUOTA.up, taken: 0 },
        ];
        const merged = [];
        const usedBvids = new Set();
        const usedTitles = new Set();
        let progressed = true;
        while (merged.length < MAX_ROWS && progressed) {
          progressed = false;
          for (const q of queues) {
            if (merged.length >= MAX_ROWS) break;
            // 每轮每个通道只取 1 首：否则 A 通道会把 B/C 的理由全挤掉
            while (q.rows.length && q.taken < q.quota) {
              const r = q.rows.shift();
              const nt = norm(r.item.title);
              if (!r.bvid || usedBvids.has(r.bvid) || (nt && usedTitles.has(nt))) continue;
              usedBvids.add(r.bvid);
              if (nt) usedTitles.add(nt);
              merged.push(r);
              q.taken++;
              progressed = true;
              break;
            }
          }
        }
        merged.sort((a, b) => (b.score || 0) - (a.score || 0));

        /* ------------------------------------------ 池子干了就重新洗牌 */
        if (!merged.length && next && seenSet.size > 0 && !options.retried) {
          SEEN.delete(key);
          setStatus("推荐池已经用完，正在重新洗牌…");
          setLoading(false);
          return generate(list, { next: true, retried: true });
        }
        if (!live()) return;

        /* ------------------------------------------------- 落盘 + 缓存 */
        const title = list.length > 1 ? `${list.length} 个收藏夹` : `《${list[0].title}》`;
        const statusText = merged.length
          ? `基于${title}推荐 ${merged.length} 首`
          : "没有生成新的推荐，换个收藏夹或稍后再试";
        window.__RCMD_CACHE__ = { folderKey: key, rows: merged, status: statusText };

        const seen = SEEN.get(key) || new Set();
        for (const r of merged) if (r.bvid) seen.add(r.bvid);
        SEEN.set(key, seen);

        setRows(merged);
        setStatus(statusText);
        setLoading(false);
        if (!merged.length) setError("没有生成新的推荐，换个收藏夹或稍后再试");
      } catch (e) {
        if (!live()) return;
        setError(String((e && e.message) || e));
        setLoading(false);
      }
    }, [loadFolderItems, relatedOf, searchByKeyword, searchSong, resolveSong]);

    /* ---------------------------------------------- 首次进入 / 重检测 */

    useEffect(() => {
      alive.current = true;
      let cancelled = false;
      (async () => {
        setBusyFolders(true);
        try {
          const res = await fetchFolders();
          if (cancelled || !alive.current) return;
          setFolders(res.list);
          setNeedLogin(!res.mid);
          if (!res.mid) {
            setStatus("");
            return;
          }
          const stored = readStored();
          if (stored.length && !bootRef.current.restored) {
            generate(stored, {});
          } else if (stored.length) {
            setStatus((window.__RCMD_CACHE__ && window.__RCMD_CACHE__.status) || "");
          } else {
            setStatus(res.list.length
              ? `已读取 ${res.list.length} 个收藏夹，选一个开始推荐`
              : "没有读到收藏夹，请确认已在右上角登录 B 站账号");
          }
        } catch (e) {
          if (!cancelled && alive.current) {
            setError(`读取收藏夹失败：${String((e && e.message) || e)}`);
          }
        } finally {
          if (!cancelled && alive.current) setBusyFolders(false);
        }
      })();
      return () => { cancelled = true; };
    }, [fetchFolders, generate]);

    const reloadLogin = useCallback(async () => {
      setBusyFolders(true);
      setError("");
      setStatus("正在重新检测 B 站登录状态…");
      try {
        const res = await fetchFolders();
        setFolders(res.list);
        setNeedLogin(!res.mid);
        setStatus(res.mid
          ? (res.list.length ? `已读取 ${res.list.length} 个收藏夹` : "没有读到收藏夹，请确认已在右上角登录 B 站账号")
          : "");
      } catch (e) {
        setError(`读取收藏夹失败：${String((e && e.message) || e)}`);
      } finally {
        setBusyFolders(false);
      }
    }, [fetchFolders]);

    /* ------------------------------------------------------- 交互 */

    const isChosen = useCallback((f) => selected.some((x) => x.id === f.id), [selected]);

    const chooseFolder = useCallback((f) => {
      if (multi) {
        setSelected((prev) => (prev.some((x) => x.id === f.id)
          ? prev.filter((x) => x.id !== f.id)
          : [...prev, f]));
        return;
      }
      const list = [f];
      setSelected(list);
      setPickerOpen(false);
      generate(list, {});
    }, [multi, generate]);

    const startMulti = useCallback(() => {
      if (!selected.length) return;
      setPickerOpen(false);
      generate(selected, {});
    }, [selected, generate]);

    const refresh = useCallback(() => {
      if (!selected.length) return;
      generate(selected, { next: true });
    }, [selected, generate]);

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

    const playNext = useCallback(async (row) => {
      if (!row || !row.item) return;
      await player.getState().addToNext(row.item);
      notify("已添加到下一首", "success");
    }, [player, notify]);

    const favOne = useCallback((row) => {
      if (!row || !row.aid || !favModal || typeof favModal.getState !== "function") return;
      favModal.getState().onOpenFavSelectModal({
        rid: Number(row.aid),
        type: 2,
        title: row.item.title,
      });
    }, [favModal]);

    const openOne = useCallback((row) => {
      if (!row || !row.item || !row.item.bvid) return;
      try {
        window.electron.openExternal(`https://www.bilibili.com/video/${row.item.bvid}`);
      } catch {
        notify("无法打开外部浏览器", "warning");
      }
    }, [notify]);

    /* ------------------------------------------------------------ 渲染 */

    const metaOf = (r) => {
      const bits = [`@${r.item.ownerName || "未知UP"}`];
      bits.push(`${fmtCount(r.play)} 播放`);
      if (r.duration) bits.push(fmtDuration(r.duration));
      return bits.join(" · ");
    };

    const iconBtn = (label, tip, onClick) => F("button", {
      type: "button",
      className: "rcmd-icon-btn",
      title: tip,
      "aria-label": tip,
      onClick,
      children: label,
    });

    const rowList = rows.map((r, i) => F("div", {
      key: `${r.bvid}-${i}`,
      className: "nx-row rcmd-row",
      children: [
        F("div", { className: "rcmd-index", children: String(i + 1) }),
        F("div", {
          className: "nx-cover",
          role: "button",
          tabIndex: 0,
          title: "播放",
          "aria-label": `播放 ${r.item.title}`,
          style: r.item.cover ? { backgroundImage: `url("${coverUrl(r.item.cover)}")` } : undefined,
          onClick: () => playOne(r),
          onKeyDown: (e) => {
            if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
              e.preventDefault();
              playOne(r);
            }
          },
        }),
        F("div", {
          className: "rcmd-row-main min-w-0 flex-1",
          children: [
            F("div", { className: "nx-song truncate", children: r.item.title }),
            F("div", { className: "nx-meta truncate", children: metaOf(r) }),
            r.hint
              ? F("div", { className: "rcmd-hint truncate", children: r.hint })
              : null,
          ],
        }),
        F("span", {
          className: `nx-tag is-${r.reason.kind}`,
          title: r.reason.text,
          children: r.reason.text,
        }),
        F("div", {
          className: "rcmd-actions",
          children: [
            iconBtn("▶", "立即播放", () => playOne(r)),
            iconBtn("+", "下一首播放", () => playNext(r)),
            r.aid && favModal ? iconBtn("☆", "收藏到 B 站收藏夹", () => favOne(r)) : null,
            iconBtn("↗", "在 B 站打开", () => openOne(r)),
          ],
        }),
      ],
    }));

    // 曲目列表放在「实心阅读卡」里：玻璃只用在外层漂移的控件上，长列表保持
    // 稳定清晰的纸面材质，扫读时不折射、不眩晕。
    const listBody = rows.length
      ? F("div", {
          className: "rcmd-card",
          children: [
            F("div", { className: "nx-rows rcmd-rows", children: rowList }),
          ],
        })
      : F("div", {
          className: "nx-empty rcmd-card rcmd-empty-card",
          children: needLogin
            ? "登录 B 站后即可基于你的收藏夹生成推荐"
            : (loading ? "正在生成推荐…" : "还没有内容，选择一个收藏夹开始推荐"),
        });

    const folderBlock = (group) => {
      const list = folders.filter((f) => f.group === group);
      if (!list.length) return null;
      return F("div", {
        className: "nx-folder-group",
        children: [
          F("span", { className: "nx-folder-label", children: group }),
          F("div", {
            className: "nx-chips",
            children: list.map((f) => F("button", {
              key: `pick-${group}-${f.id}`,
              className: `nx-chip ${isChosen(f) ? "is-active" : ""}`,
              title: f.title,
              onClick: () => chooseFolder(f),
              children: [
                F("span", { className: "truncate", children: f.title }),
                F("span", { className: "rcmd-chip-count", children: `· ${f.count || 0}` }),
              ],
            })),
          }),
        ],
      });
    };

    const picker = pickerOpen
      ? F("div", {
          className: "rcmd-picker",
          "data-lg": "menu",
          children: [
            F("div", {
              className: "rcmd-picker-bar",
              children: [
                F("span", {
                  className: "nx-folder-label",
                  children: multi
                    ? `多选组合${selected.length ? ` · 已选 ${selected.length}` : ""}`
                    : "单选 · 点一个收藏夹立即推荐",
                }),
                F("div", {
                  className: "flex items-center gap-2",
                  children: [
                    F("button", {
                      className: `nx-chip ${multi ? "is-active" : ""}`,
                      title: multi ? "切回单选（点一下立即推荐）" : "切到多选，自由组合收藏夹",
                      onClick: () => setMulti((v) => !v),
                      children: "多选组合",
                    }),
                    multi
                      ? F("button", {
                          className: "nx-primary-btn",
                          "data-lg": "btn",
                          disabled: !selected.length || loading,
                          onClick: startMulti,
                          children: `开始推荐${selected.length ? ` (${selected.length})` : ""}`,
                        })
                      : null,
                  ],
                }),
              ],
            }),
            folderBlock("我创建的"),
            folderBlock("我收藏的"),
            busyFolders
              ? F("div", { className: "nx-status", children: "正在读取收藏夹…" })
              : null,
          ],
        })
      : null;

    const loginPrompt = needLogin
      ? F("div", {
          className: "rcmd-login",
          children: [
            F("div", {
              className: "rcmd-login-text",
              children: "请先点击右上角登录 B 站账号，即可基于你的收藏夹生成个性化推荐",
            }),
            F("button", {
              className: "nx-primary-btn",
              "data-lg": "btn",
              disabled: busyFolders,
              onClick: reloadLogin,
              children: busyFolders ? "检测中…" : "重新检测",
            }),
          ],
        })
      : null;

    const header = F("div", {
      className: "nx-head px-4 pt-4 pb-2 flex flex-none flex-col gap-3",
      children: [
        F("div", {
          className: "flex items-center justify-between gap-3 flex-wrap",
          children: [
            F("h1", { className: "nx-title", children: "推荐音乐" }),
            F("div", {
              className: "flex items-center gap-2",
              children: [
                F("button", {
                  className: "nx-ghost-btn",
                  "data-lg": "btn",
                  disabled: loading || !selected.length,
                  onClick: refresh,
                  children: loading ? "生成中…" : "换一批",
                }),
                F("button", {
                  className: "nx-primary-btn",
                  "data-lg": "btn",
                  disabled: !rows.length,
                  onClick: playAll,
                  children: rows.length ? `全部播放 (${rows.length})` : "全部播放",
                }),
              ],
            }),
          ],
        }),
        F("div", {
          className: "flex items-center gap-2 flex-wrap",
          children: [
            ...selected.map((f) => F("span", {
              key: `pill-${f.id}`,
              className: "rcmd-active-pill",
              title: f.title,
              children: [
                F("span", { className: "truncate", children: f.title }),
                f.count ? F("span", { className: "rcmd-chip-count", children: `· ${f.count}` }) : null,
              ],
            })),
            selected.length
              ? null
              : F("span", { className: "rcmd-hint", children: "还没有选择收藏夹" }),
            F("button", {
              className: "nx-ghost-btn",
              "data-lg": "btn",
              onClick: () => setPickerOpen((v) => !v),
              children: pickerOpen ? "收起收藏夹" : "切换收藏夹",
            }),
          ],
        }),
        picker,
        loginPrompt,
        status || error
          ? F("div", {
              className: `nx-status ${error ? "is-error" : ""}`,
              children: error || status,
            })
          : null,
      ],
    });

    return F("div", {
      className: "nx-page rcmd-page h-full w-full flex flex-col",
      children: [
        header,
        F("div", {
          className: "nx-list px-4 pb-6 flex-1 min-h-0 overflow-auto",
          children: listBody,
        }),
      ],
    });
  };
})();

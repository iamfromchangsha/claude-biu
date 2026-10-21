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
    const cursor = useRef(0);
    const alive = useRef(true);

    const notify = useCallback((title, color) => {
      try { toast({ title, color }); } catch { /* toast unavailable */ }
    }, [toast]);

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

    const login = useCallback(async () => {
      setStatus("请在弹出的窗口里完成网易云登录…");
      const r = await window.electron.neteaseLogin();
      if (r && r.ok) {
        const a = await window.electron.neteaseAccount();
        setAccount(a);
        setStatus("登录成功");
        notify("已连接网易云音乐", "success");
        load("daily");
      } else {
        setStatus("登录未完成");
      }
    }, [load, notify]);

    const logout = useCallback(async () => {
      await window.electron.neteaseLogout();
      setAccount({ loggedIn: false });
      setRows([]);
      setStatus("已退出网易云登录");
    }, []);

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

    const rowList = rows.map((r, i) =>
      F("div", {
        key: `${r.song.id}-${i}`,
        className: "nx-row",
        children: [
          F("div", {
            className: "nx-cover",
            style: r.song.album.cover ? { backgroundImage: `url("${r.song.album.cover}")` } : undefined,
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
                  ],
                }),
                F("div", {
                  className: "flex items-center gap-2",
                  children: [
                    F("button", {
                      className: "nx-ghost-btn",
                      disabled: loading,
                      onClick: () => load(mode),
                      children: loading ? "加载中…" : "换一批",
                    }),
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

# Claude Biu

> 把 [Biu](https://github.com/wood3n/biu)（B 站音乐客户端）重新包装成 **Claude 品牌**的发行版，
> 并新增一个「**网易云推荐**」页：拉取网易云账号的推荐歌单，逐首在 B 站匹配到可播放的视频。

本仓库不包含 Biu 源码本体（那是上游项目），而是**一套可复现的换牌 / 换肤 / 加功能的构建工具链**，
外加新增功能的源码。

| | 原始 Biu 1.16.0 | Claude Biu |
|---|---|---|
| 名称 | Biu | **Claude Biu** |
| 品牌色 | 绿 `#1ed760` | **液态玻璃（Paper / Deep Sea / Sage `#557B79`）** |
| 窗口与材质 | 不透明冷灰黑 | **全透明无边框窗口 ＋ 真实 SVG 折射液态玻璃 ＋ 可调背景模糊度** |
| 桌面歌词 | 纯白横排 | **弹性微焦动效 ＋ 5 套柔光配色 ＋ 横排 / 竖排双列切换** |
| 图标 | 绿色电视机 | **三墨版画拟人形象** |
| 推荐 | B 站官方 feed | **首页按指定收藏夹个性推荐** ＋ 网易云每日推荐 / 私人 FM |

---

## 截图

| 首页 | 网易推荐页 | 设置页 | 浅色主题 |
|---|---|---|---|
| ![home](docs/after-home.png) | ![netease](docs/after-netease.png) | ![settings](docs/after-settings.png) | ![light](docs/after-light.png) |

收藏夹推荐（选收藏夹 → 按你的口味扩展 → 逐条标注推荐理由）：

| 收藏夹选择 | 推荐结果 | 三种推荐理由 |
|---|---|---|
| ![folders](docs/collection-folders.png) | ![collection-result](docs/collection-result.png) | ![tags](docs/collection-tags.png) |

新图标（侧边栏 / 窗口 / 托盘）：

![icon](icon/claude-icon.png)

改造前（原版 Biu）：

![before](docs/before.png)

---

## 做了什么

### 1. 换牌（Claude Biu）

* 名称：`Claude Biu` —— 侧栏字标、窗口标题、托盘提示、浏览器标签页、exe 文件名、`package.json` 的
  `productName` 全部一致。
* 图标：**三墨版画风的拟人形象**，不是画出来的，是从原画分色套印出来的（见
  [图标管线](#图标管线)）。
* 皮肤：整张令牌表重调（`content1..4` / `default` 阶梯 / `divider` / `focus` / 圆角 / 三档阴影），
  字标与页面标题改用衬线栈，侧栏、列表、播放器、标签页、弹层全部重做。

### 2. 新增「网易推荐」页

侧栏多一项「网易推荐」：

```
网易云 Web API（免加密 /api/ 端点，主进程）
   │  每日推荐  /api/v1/discovery/recommend/songs   （需登录）
   │  私人 FM   /api/v1/radio/get                   （免登录即可）
   ▼
渲染进程逐首匹配：/x/web-interface/wbi/search/type（音乐区 tids=3）
   │  打分 = 标题含歌名(+60) + 含歌手(+26) + 时长接近(+22) + 播放量
   ▼
命中项 → {type:"mv", bvid, title, cover, ownerName, ownerMid}
   ▼
player.getState().playList(items)   ← 复用应用自己的播放器
```

* 用网易云**旧版免加密端点**（`interface.music.163.com/api/…`），和应用已有的网易云歌词
  代码同一套风格，**零额外依赖**。
* 网易云的二维码登录接口已下线（`/api/login/qr/key` 返回 404），所以改成**打开网易云网页登录页**，
  登录后从 Chromium 的 cookie jar 里取 `MUSIC_U`。
* 页面组件**未压缩**（`src/netease-page.js`），改起来很直接。

### 3. 收藏夹推荐：按你收藏夹里的东西推荐

「网易推荐」页第三个 tab。选一个 B 站收藏夹 → 把里面的视频标题还原成规范歌曲 →
按你的口味往外扩一圈 → 每条都标注**为什么推给你**。

```
收藏夹（我创建的 / 我收藏的）
   │  普通收藏夹 → /x/v3/fav/resource/ids  +  /x/v3/fav/resource/infos
   │  合集(type=21) → /x/space/fav/season/list
   ▼
标题 → 规范歌曲：优先取《》里的歌名 → 网易云 /api/search/get → 就近匹配
   │  （最多取前 40 个条目做种子）
   ▼
三层扩展，各自带配额：
   │  同艺人   12 条   权重 50   按艺人名搜网易云再按 artistId 过滤
   │  同合作者  6 条   权重 26   种子歌里的非主艺人
   │  风格相近  6 条   权重 20   从歌名/专辑/B站原标题里抽风格词
   ▼
逐首在 B 站音乐区搜同名视频 → 命中即成一条推荐
   ▼
每条带理由标签：同艺人 · XXX / 同合作者 · XXX / 风格相近 · XXX
```

* **三层必须配额度**，否则同艺人（权重 50）会把风格（20）和合作者（26）全挤掉，
  用户永远只看到一种推荐理由 —— 分层就白做了。
* 收藏夹分「我创建的」「我收藏的」两组，后者大多是 UP 主的**合集**，
  得走 `season/list`，用普通收藏夹的接口读会**静默返回空数组**（HTTP 200、code=0）。
* 风格词同时从**歌名、专辑名和 B 站原始标题**里抽 —— 收藏夹标题里的
  「纯音乐」「钢琴版」「Remix」往往比规范歌名更能说明风格。
* 网易云 `/api/search/get` 不返回封面，用 `/api/v1/song/detail` 批量补
  （老版 `/api/song/detail` 已返回 405，`/api/album/{id}` 已返回 -462）。
* 播放复用应用自己的播放器：单曲点 ▶，`播放全部 (24)` 一次把整批塞进队列。

### 4. 首页「推荐音乐」升级：基于指定收藏夹的多通道个性推荐

不再在首页（`/`）照搬 B 站官方的「音乐 / 鬼畜 / 流行」通用流，而是由 `src/recommend-page.js`（`window.__RECOMMEND_PAGE__`）接管首页：

* **指定收藏夹与持久化**：读取当前 B 站账号的「我创建的」与「我收藏的」（兼容普通收藏夹与 `type=21` 合集），支持**单选即切**和**多选组合**，所选收藏夹持久化到 `localStorage`，页面切换自带内存缓存。
* **三路融合推荐引擎**：
  * **B 站协同关联推荐**（`/x/web-interface/archive/related`）：跨种子共现聚合，1–2 秒优先流式渲染，覆盖 OST、同人、Vocaloid、翻唱等小众曲目。
  * **网易云语义扩展**：按同艺人、同合作者、风格词扩展并匹配 B 站音乐区视频。
  * **常听 UP 推荐**：针对收藏夹内高频 UP 扩展未收藏曲目。
* 自动排除所选收藏夹中已有的视频与同名曲目，支持「换一批」去重刷新、全部播放、单曲播放、下一首、原生收藏弹窗与外链打开。

### 5. 液态玻璃（Liquid Glass）全透明窗口与背景模糊度调节

* **真实 SVG 光学折射引擎**（`src/liquid-glass.js`）：在离屏 Canvas 上按 Snell 折射曲线与圆角矩形解析法线生成 4 组曲面位移贴图，挂载 `#lg-refract-bar` / `#lg-refract-search` / `#lg-refract-btn` / `#lg-refract-menu` 滤镜，并带指针定向高光与 `110ms` 轻压 / `420ms` 弹性回弹反馈（光学算法参考 `rdev/liquid-glass-react`、`9und30/glassy-liquid`、`shuding/liquid-glass`，均保留 MIT 署名）。
* **全透明主窗口与文字适配**：主进程 `mainWindow` 启用 `transparent: true` + `#00000000`；渲染层采用全透明底 + 悬浮磨砂玻璃岛屿（侧栏、搜索胶囊、列表卡、底部悬浮播放条），同步提升浅/深桌面壁纸下的文字与标签对比度。
* **背景模糊度滑块**：在「**设置 → 常规设置 → 外观**」新增「背景模糊度」滑块（`0px`–`40px`，实时联动所有玻璃层与窗口磨砂浓度并持久化）。

### 6. 桌面歌词美化与横排 / 竖排双列切换

* **独立桌面歌词页**（`src/desktop-lyrics-page.js`）：弹性滑入动效、翻译行错峰跟进、播放态柔光呼吸；提供「海盐银 / 晴空蓝 / 日落桃 / 极光绿 / 纯粹白」5 套高对比配色。
* **横排 / 竖排双列排版**：支持 `writing-mode: vertical-rl` 竖排，含翻译歌词自动分为**右列原歌词 + 左列翻译**双列排布；主进程放宽 `MIN_WIDTH` 至 `100` 并新增 `desktop-lyrics:set-orientation` IPC，切换方向时自动调整窗口尺寸与位置。解锁态悬浮工具栏与「设置 → 外观」均可一键切换方向与配色。

---

## 怎么用

### 启动方式（重要）

双击 `启动 Claude Biu.cmd`（或直接双击 `Claude Biu\Claude Biu.exe`）。
**如果自己建快捷方式，只加 `--no-sandbox`，不要加任何 `--disable-gpu*`。**

原因：某些机器的 GPU 进程会崩（`GPU process exited unexpectedly: 0x80000003`
→ `FATAL: GPU process isn't usable`），Chromium 只能回落到 **SwiftShader 软件 GL**
才能渲染。加 `--no-sandbox` 是为了让那个 GPU 进程别崩。

而 `--disable-gpu` / `--disable-gpu-compositing` / `--disable-software-rasterizer`
恰恰**把这条回落路径也堵死**。实测同一台机器上，全屏播放器的帧率：

| 启动参数 | 全屏播放器 FPS |
|---|---|
| `--no-sandbox` | **≈120（满帧）** |
| `--no-sandbox --disable-gpu` | 8 |
| `--no-sandbox --disable-gpu --disable-gpu-compositing` | 10 |
| `… --disable-software-rasterizer` | 5.7 |

也就是加了 `--disable-gpu` 会**慢 15 倍**——表现为打开全屏播放器（歌词区）后
整个界面卡顿、频谱和歌词滚动掉帧。

### 覆盖 app.asar

把 `app.asar` 覆盖到 Biu 的安装目录即可：

```
Biu安装目录/resources/app.asar   ←  用本仓库构建出来的 app.asar 覆盖
```

`app.asar` 是对**已发布版** app.asar 的补丁，所以不需要重新编译上游源码。

> ⚠️ 覆盖前建议先备份原 `app.asar`。另外应用自带 electron-updater，官方更新会覆盖
> `app.asar` 把换牌和皮肤冲掉 —— 重新覆盖一次即可，或者删掉
> `resources/.electron/disable-updater` 之外的更新源。本仓库的构建脚本会写入一个
> `disable-updater` 标记文件来停用更新。

---

## 从头构建

```bash
# 1. 拿到官方发布包并解开
#    NSIS 安装器 → $PLUGINSDIR/app-64.7z → resources/app.asar
node build/asar-pack.js            # 只解包/打包用；见下

# 2. 解开 app.asar 到 asar/ 目录（Chromium pickle 格式的 asar）

# 3. 打换牌补丁（改 JS / HTML / main.mjs / package.json，装图标与 CSS）
node build/build-claude.js <workDir> <iconDir> <original-app.asar>

# 4. 打推荐功能补丁（主进程模块 + preload + 页面 + 路由 + 侧栏入口）
node build/build-netease.js <workDir>

# 5. 重新打包
node build/asar-pack.js <asarDir> <out.asar> <original-app.asar>
```

`<workDir>` 的布局：

```
<workDir>/
  asar/                 解开的 app.asar（脚本改这里）
  icon/                 成品图标
  src/                  netease.mjs + netease-page.js（脚本会复制进 asar/）
  beautify.css          主题层
  resources/app.asar    原始包（只用来读 unpacked 标记）
```

所有脚本**幂等**，可以重复执行；对**旧版本打过补丁**的树也能跑，会把旧的 netease
通道块替换成新的而不是追加一份。

`asar-pack.js` 不依赖任何第三方包，并且打包后会做往返完整性校验：
14,813 个 in-asar 载荷 sha256 全等，20 个 `unpacked` 条目按设计留在
`app.asar.unpacked`。

> 从官方原始包走完整流程，产出的 `app.asar` 与本仓库交付的成品 **sha256 完全一致**，
> 也就是说这套补丁是可复现的。

### 图标管线

图标是用 [three-ink-character](https://github.com/iamfromchangsha/three-ink-character)
的分色流程做的，不是手画的：

1. **去底**：原画是白底平涂。按 `P = a·C + (1-a)·B`（B = 纸白）对三种纸墨分别做最小二乘拟合，
   取残差最小的混合线得到 α，再在 50% 覆盖线把 α 硬化成 0/255 → 干净的硬 alpha。
2. **分色**：`three-ink.mjs separate` 出三张**累积**墨版（`plate0 ⊇ plate1 ⊇ plate2`）。
3. **错版套印**：奶油版在原位，橙版偏 (+3,−2)、黑版偏 (−2,+3)（比例对齐参考片的 0.39%），
   按「先奶油、再橙黑、最后黑」印在暖黑底 `#262624` 上。
4. **出图**：暖黑底圆角 tile（多尺寸 ICO）、透明底版、托盘白剪影。

`icon/tools/` 里是这个流程的可复现脚本。

---

## 仓库结构

```
beautify.css            Claude 风格主题层（整张令牌表 + 组件重做）
build/
  build-claude.js       换牌补丁（幂等）
  build-netease.js      推荐、液态玻璃与桌面歌词构建补丁（幂等）
  route-surgery.cjs     路由数组的深度感知插桩（首页 / 网易推荐 / 桌面歌词，带逐元素字节级校验）
  asar-pack.js          无依赖 asar 打包器
  asar-unpack.js        无依赖 asar 解包器（自动保留 unpacked 条目）
src/
  recommend-page.js     首页「推荐音乐」多通道收藏夹个性推荐组件（未压缩）
  netease-page.js       网易云推荐页页面组件（未压缩）
  netease.mjs           推荐功能的主进程模块
  liquid-glass.js       液态玻璃 SVG 位移折射引擎、弹性交互与设置页外观扩展
  desktop-lyrics-page.js  桌面歌词美化与横/竖排双列组件（未压缩）
icon/                   成品图标 + 生成工具
tools/netease-client.cjs  网易云 weapi 客户端（附赠工具）
docs/                   截图
```

---

## 踩过的坑（都写在代码注释里了）

* **React 自动运行时的 `jsx(Component)` 必须带 props 对象**，子节点放 `props.children` ——
  当额外参数传会被当成 key，页面渲染成空 div。
* **压缩包里 `let a=1, b=2` 这种声明列表不能插对象字面量或 `var`**，图标组件只能内联进数组元素。
* **改路由数组要按"元素列表"处理**，用深度感知的顶层逗号分割器切开、插入、再切一次逐元素比对。
* **Electron 里每个路由各自渲染整套外壳**（侧栏 / 顶栏 / 播放条），没有共享 layout，新路由必须复用。
* **CDP 调试要挑对 target**：主窗口和迷你播放器是同一个 document 的两个 page target，
  按 viewport 面积挑最大的那个；迷你播放器在屏幕外，截图会一直挂到超时。
* **React 组件的子节点不能当第三个参数传**：`jsx(type, props, child)` 的第三参是 `key`，
  子节点会被当成 key 丢弃，页面直接白屏。必须写进 `props.children`。
* **收藏夹内容接口按 `type` 分派**：普通收藏夹走 `resource/ids` + `resource/infos`，
  **合集（type=21）走 `season/list`**。用错接口不报错，只是**静默返回空数组**。
* **网易云老端点会悄悄失效**：`/api/song/detail` 已 405、`/api/album/{id}` 已 -462，
  取封面只剩 `/api/v1/song/detail` 可用。补不到封面时 UI 上是灰色空占位块，不报错。
* **权重再高也会被单分支吃满**：同艺人 50 分会把风格 20 / 合作者 26 全挤掉，
  多路扩展必须**按分支设配额**，否则「分层推荐」只剩一层。
* **新路由必须照抄首页的整层外壳**：应用里每个路由除了侧栏/顶栏/播放条，还挂着一串
  **全局浮层** —— `t5` 全屏播放器（**歌词页就在里面**）、`t7` 播放列表抽屉、
  `eJ` 收藏夹弹窗、`eZ` 确认弹窗、`al` 下载弹窗、`as` 更新说明。
  少挂一个，歌词页就点不开，而且没有任何报错。
* **`app.getPath()` 没有 `'resources'` 这个名字**，会抛 `Failed to get 'resources' path`。
  resources 目录要从 `path.dirname(app.getAppPath())` 推（app.asar 就在它下面）。
  这条让「停用自动更新」曾经**完全失效** —— 代码在，异常被 catch 吞了。
* **脚本里的硬编码路径最会骗人**：`route-surgery.cjs` 曾把目标写死成某个本地目录，
  于是它改的是**别的树**，却照样打印 "verified"。构建脚本必须只认传进来的参数。
* **`Array.from(mapper)` 的 mapper 是同步执行的**：共享游标必须在创建 worker
  **之前**归零，写在后面会把游标重置回去，前几条被重复处理。

---

## 归属与许可

* **Biu** 本体是 [wood3n/biu](https://github.com/wood3n/biu) 的作品，采用
  **PolyForm-Noncommercial-1.0.0**。本仓库**不包含** Biu 源码与二进制，只包含补丁与工具链；
  分发成品前请自行确认上游许可条款。
* `icon/` 里的图标由作者自己的原画分色生成，版权归作者所有；生成流程可复现，但**仓库不包含原画**。
* 本仓库自身的代码（`beautify.css`、`build/`、`src/`、`icon/tools/`、`tools/`）采用 MIT。

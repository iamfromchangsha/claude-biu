# NOTICE

## 上游项目

**Biu** 是一个 B 站音乐播放器，版权归 [wood3n](https://github.com/wood3n) 所有，
采用 **PolyForm-Noncommercial-1.0.0** 许可。

* 上游仓库：https://github.com/wood3n/biu
* 本仓库**不包含** Biu 的源码、二进制或 `app.asar`，只包含：
  * 对已发布版 `app.asar` 的补丁脚本（`build/`）
  * 新增功能的源码（`src/`）
  * 界面主题层（`beautify.css`）
  * 图标与图标生成工具（`icon/`）

用本仓库的工具链产出的 `app.asar` 是 Biu 的**衍生作品**，同样受上游许可约束
（非商业用途）。请在分发前确认条款。

## 美术

`icon/` 中的图标由作者自己的原画经三墨分色流程生成，版权归作者所有。
生成流程（`icon/tools/`）可复现，但**本仓库不包含原画文件**，
请从你自己的素材重新运行 `icon/tools/matte.mjs` → `crop-head.mjs` → `print-icon.mjs`。

## 第三方

* 三墨分色流程参考并移植自 [three-ink-character](https://github.com/iamfromchangsha/three-ink-character)（MIT）。
* 网易云音乐接口为公开 Web 端接口，本仓库未做任何逆向破解，仅使用其仍可用的旧版
  免加密端点。
* Anthropic 品牌橙 `#d97757`、奶油 `#faf9f5`、近黑 `#1f1e1d` 为公开品牌色值。

@echo off
rem ===================================================================
rem  Claude Biu launcher
rem
rem  Only --no-sandbox is required on this machine. The GPU process here
rem  crashes (0x80000003), so Chromium has to fall back to SwiftShader
rem  (software GL) to render at all.
rem
rem  Do NOT add --disable-gpu / --disable-gpu-compositing /
rem  --disable-software-rasterizer: they cut off that fallback and the
rem  full-screen player (lyrics view) drops from ~120 FPS to ~8 FPS.
rem
rem  See README.md for details.
rem ===================================================================
start "" "%~dp0Claude Biu\Claude Biu.exe" --no-sandbox

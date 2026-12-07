# Starisland Unity 轻量远程控制桥

零第三方依赖的单文件 Unity Editor 脚本，让主机上的 Starisland AI（Astra / Neon 等）与局域网联机队友无需队友本机安装 Unity，就能直接：
- 查看主机 Unity 实时状态（是否编译中、是否运行中、当前场景、报错数）
- 拉取 Unity Console 最近报错与堆栈
- 一键刷新资源/触发重编译、进入或退出 Play Mode
- 直接截取主摄像机 / Game 视窗 PNG 验收画面

## 安装方式（10 秒）

把 `StarislandUnityBridge.cs` 复制到你的本地 Unity 工程目录下：
```
<你的Unity工程>/Assets/Editor/StarislandUnityBridge.cs
```
切回 Unity 等待编译完成，即自动监听本机 `http://127.0.0.1:18890/`（仅限本机回环访问，安全不暴露外网；顶部菜单 `Starisland -> Unity Bridge` 可手动重启或停止）。

## 接口速查（AI / 终端直接调用）

| 接口 | 说明 |
|---|---|
| `GET http://127.0.0.1:18890/status` | 查询工程名、场景、PlayMode/Compiling 状态与错误数 |
| `GET http://127.0.0.1:18890/console?level=error&limit=30` | 拉取最近 Console 报错（`level` 可选 `error` / `warning` / `all`） |
| `POST http://127.0.0.1:18890/console/clear` | 清空桥接日志缓存 |
| `POST http://127.0.0.1:18890/refresh` | 触发 `AssetDatabase.Refresh()` 重编译 |
| `POST http://127.0.0.1:18890/play` | 进入 Play Mode |
| `POST http://127.0.0.1:18890/stop` | 退出 Play Mode |
| `POST http://127.0.0.1:18890/pause` | 切换 Pause 状态 |
| `GET http://127.0.0.1:18890/screenshot?width=1280&height=720&save=C:/temp/game.png` | 截取当前画面（不传 `save` 直接返回 PNG 字节流；传 `save` 则保存为文件并返回路径 JSON） |

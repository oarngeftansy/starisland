// Starisland Unity Editor Lightweight Bridge (Zero External Dependencies)
// 用法：将本文件直接放入 Unity 工程的 Assets/Editor/StarislandUnityBridge.cs 即可自动启动。
// 仅监听本机 http://127.0.0.1:18890/，供主机上的 Starisland AI 与联机队友通过终端/工具调用。
// 兼容 Unity 2020.3 / 2021 / 2022 / Unity 6。

#if UNITY_EDITOR
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace Starisland.UnityBridge
{
    [InitializeOnLoad]
    public static class StarislandUnityBridge
    {
        public const int DefaultPort = 18890;
        private const int MaxConsoleEntries = 200;

        private struct LogEntry
        {
            public long timestampMs;
            public string level;
            public string message;
            public string stackTrace;
        }

        private static HttpListener _listener;
        private static CancellationTokenSource _cts;
        private static readonly ConcurrentQueue<Action> MainThreadQueue = new ConcurrentQueue<Action>();
        private static readonly object LogLock = new object();
        private static readonly List<LogEntry> LogBuffer = new List<LogEntry>(MaxConsoleEntries);

        static StarislandUnityBridge()
        {
            Application.logMessageReceivedThreaded -= OnLogReceived;
            Application.logMessageReceivedThreaded += OnLogReceived;
            EditorApplication.update -= PumpMainThread;
            EditorApplication.update += PumpMainThread;
            AssemblyReloadEvents.beforeAssemblyReload -= StopServer;
            AssemblyReloadEvents.beforeAssemblyReload += StopServer;
            EditorApplication.quitting -= StopServer;
            EditorApplication.quitting += StopServer;

            StartServer();
        }

        [MenuItem("Starisland/Unity Bridge/Restart (127.0.0.1:18890)")]
        public static void RestartMenu()
        {
            StopServer();
            StartServer();
            Debug.Log($"[StarislandUnityBridge] Listening on http://127.0.0.1:{DefaultPort}/");
        }

        [MenuItem("Starisland/Unity Bridge/Stop")]
        public static void StopMenu()
        {
            StopServer();
            Debug.Log("[StarislandUnityBridge] Stopped.");
        }

        private static void OnLogReceived(string condition, string stackTrace, LogType type)
        {
            string level;
            switch (type)
            {
                case LogType.Error:
                case LogType.Assert:
                case LogType.Exception:
                    level = "error";
                    break;
                case LogType.Warning:
                    level = "warning";
                    break;
                default:
                    level = "log";
                    break;
            }

            var entry = new LogEntry
            {
                timestampMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                level = level,
                message = condition ?? string.Empty,
                stackTrace = stackTrace ?? string.Empty
            };

            lock (LogLock)
            {
                if (LogBuffer.Count >= MaxConsoleEntries)
                {
                    LogBuffer.RemoveAt(0);
                }
                LogBuffer.Add(entry);
            }
        }

        private static void PumpMainThread()
        {
            int processed = 0;
            while (processed < 16 && MainThreadQueue.TryDequeue(out var action))
            {
                processed++;
                try
                {
                    action();
                }
                catch (Exception ex)
                {
                    Debug.LogError($"[StarislandUnityBridge] MainThread action error: {ex.Message}");
                }
            }
        }

        private static Task<T> RunOnMainThread<T>(Func<T> func, int timeoutMs = 15000)
        {
            var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            MainThreadQueue.Enqueue(() =>
            {
                try
                {
                    tcs.TrySetResult(func());
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            });

            var delayTask = Task.Delay(timeoutMs);
            return Task.WhenAny(tcs.Task, delayTask).ContinueWith(done =>
            {
                if (done.Result == tcs.Task) return tcs.Task.GetAwaiter().GetResult();
                throw new TimeoutException("Unity main thread timed out (editor may be compiling or busy).");
            });
        }

        private static void StartServer()
        {
            if (_listener != null && _listener.IsListening) return;
            try
            {
                var listener = new HttpListener();
                listener.Prefixes.Add($"http://127.0.0.1:{DefaultPort}/");
                listener.Start();
                _listener = listener;
                _cts = new CancellationTokenSource();
                var token = _cts.Token;
                Task.Run(() => ListenLoop(listener, token), token);
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"[StarislandUnityBridge] Could not bind port {DefaultPort}: {ex.Message}");
            }
        }

        private static void StopServer()
        {
            try { _cts?.Cancel(); } catch { }
            try { _listener?.Stop(); } catch { }
            try { _listener?.Close(); } catch { }
            _listener = null;
            _cts = null;
        }

        private static async Task ListenLoop(HttpListener listener, CancellationToken token)
        {
            while (!token.IsCancellationRequested && listener.IsListening)
            {
                HttpListenerContext ctx;
                try
                {
                    ctx = await listener.GetContextAsync().ConfigureAwait(false);
                }
                catch
                {
                    break;
                }
                _ = Task.Run(() => HandleRequestAsync(ctx), token);
            }
        }

        private static async Task HandleRequestAsync(HttpListenerContext ctx)
        {
            var req = ctx.Request;
            var res = ctx.Response;
            res.Headers["Cache-Control"] = "no-store";

            try
            {
                var path = (req.Url?.AbsolutePath ?? "/").TrimEnd('/').ToLowerInvariant();
                if (string.IsNullOrEmpty(path)) path = "/status";
                var method = (req.HttpMethod ?? "GET").ToUpperInvariant();

                if (path == "/status" && method == "GET")
                {
                    var json = await RunOnMainThread(BuildStatusJson).ConfigureAwait(false);
                    WriteJson(res, 200, json);
                    return;
                }

                if (path == "/console" && method == "GET")
                {
                    var limitStr = req.QueryString["limit"];
                    int limit = 50;
                    if (int.TryParse(limitStr, out var parsedLimit)) limit = Math.Max(1, Math.Min(MaxConsoleEntries, parsedLimit));
                    var level = (req.QueryString["level"] ?? "all").ToLowerInvariant();
                    WriteJson(res, 200, BuildConsoleJson(limit, level));
                    return;
                }

                if (path == "/console/clear" && method == "POST")
                {
                    lock (LogLock) { LogBuffer.Clear(); }
                    WriteJson(res, 200, "{\"ok\":true}");
                    return;
                }

                if (path == "/play" && method == "POST")
                {
                    var json = await RunOnMainThread(() =>
                    {
                        if (EditorApplication.isCompiling)
                            return "{\"ok\":false,\"error\":\"Unity is currently compiling scripts.\"}";
                        EditorApplication.isPaused = false;
                        EditorApplication.isPlaying = true;
                        return "{\"ok\":true,\"isPlaying\":true}";
                    }).ConfigureAwait(false);
                    WriteJson(res, 200, json);
                    return;
                }

                if (path == "/stop" && method == "POST")
                {
                    var json = await RunOnMainThread(() =>
                    {
                        EditorApplication.isPlaying = false;
                        EditorApplication.isPaused = false;
                        return "{\"ok\":true,\"isPlaying\":false}";
                    }).ConfigureAwait(false);
                    WriteJson(res, 200, json);
                    return;
                }

                if (path == "/pause" && method == "POST")
                {
                    var json = await RunOnMainThread(() =>
                    {
                        EditorApplication.isPaused = !EditorApplication.isPaused;
                        return "{\"ok\":true,\"isPaused\":" + (EditorApplication.isPaused ? "true" : "false") + "}";
                    }).ConfigureAwait(false);
                    WriteJson(res, 200, json);
                    return;
                }

                if (path == "/refresh" && method == "POST")
                {
                    var json = await RunOnMainThread(() =>
                    {
                        AssetDatabase.Refresh();
                        return "{\"ok\":true,\"refreshed\":true}";
                    }).ConfigureAwait(false);
                    WriteJson(res, 200, json);
                    return;
                }

                if (path == "/screenshot" && method == "GET")
                {
                    int width = 1280;
                    int height = 720;
                    if (int.TryParse(req.QueryString["width"], out var w)) width = Math.Max(320, Math.Min(3840, w));
                    if (int.TryParse(req.QueryString["height"], out var h)) height = Math.Max(180, Math.Min(2160, h));
                    var savePath = req.QueryString["save"];

                    var pngBytes = await RunOnMainThread(() => CaptureCameraPng(width, height)).ConfigureAwait(false);
                    if (pngBytes == null || pngBytes.Length == 0)
                    {
                        WriteJson(res, 500, "{\"ok\":false,\"error\":\"No active Game/Scene camera available to capture.\"}");
                        return;
                    }

                    if (!string.IsNullOrWhiteSpace(savePath))
                    {
                        var fullOut = Path.GetFullPath(savePath);
                        var dir = Path.GetDirectoryName(fullOut);
                        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                        File.WriteAllBytes(fullOut, pngBytes);
                        WriteJson(res, 200, $"{{\"ok\":true,\"path\":{JsonEscape(fullOut)},\"bytes\":{pngBytes.Length}}}");
                        return;
                    }

                    res.StatusCode = 200;
                    res.ContentType = "image/png";
                    res.ContentLength64 = pngBytes.Length;
                    res.OutputStream.Write(pngBytes, 0, pngBytes.Length);
                    res.Close();
                    return;
                }

                WriteJson(res, 404, "{\"ok\":false,\"error\":\"Unknown endpoint. Available: GET /status, GET /console, POST /console/clear, POST /play, POST /stop, POST /pause, POST /refresh, GET /screenshot\"}");
            }
            catch (Exception ex)
            {
                WriteJson(res, 500, $"{{\"ok\":false,\"error\":{JsonEscape(ex.Message)}}}");
            }
        }

        private static string BuildStatusJson()
        {
            var scene = EditorSceneManager.GetActiveScene();
            var selected = Selection.activeGameObject != null ? Selection.activeGameObject.name : "";
            int errorCount = 0;
            int warningCount = 0;
            lock (LogLock)
            {
                for (int i = 0; i < LogBuffer.Count; i++)
                {
                    if (LogBuffer[i].level == "error") errorCount++;
                    else if (LogBuffer[i].level == "warning") warningCount++;
                }
            }

            var sb = new StringBuilder(256);
            sb.Append('{');
            sb.Append("\"ok\":true,");
            sb.Append($"\"productName\":{JsonEscape(Application.productName)},");
            sb.Append($"\"unityVersion\":{JsonEscape(Application.unityVersion)},");
            sb.Append($"\"scene\":{JsonEscape(scene.IsValid() ? scene.name : "")},");
            sb.Append($"\"scenePath\":{JsonEscape(scene.IsValid() ? scene.path : "")},");
            sb.Append($"\"selectedObject\":{JsonEscape(selected)},");
            sb.Append($"\"isPlaying\":{(EditorApplication.isPlaying ? "true" : "false")},");
            sb.Append($"\"isPaused\":{(EditorApplication.isPaused ? "true" : "false")},");
            sb.Append($"\"isCompiling\":{(EditorApplication.isCompiling ? "true" : "false")},");
            sb.Append($"\"isUpdating\":{(EditorApplication.isUpdating ? "true" : "false")},");
            sb.Append($"\"errorCount\":{errorCount},");
            sb.Append($"\"warningCount\":{warningCount}");
            sb.Append('}');
            return sb.ToString();
        }

        private static string BuildConsoleJson(int limit, string levelFilter)
        {
            List<LogEntry> snapshot;
            lock (LogLock)
            {
                snapshot = new List<LogEntry>(LogBuffer);
            }

            var filtered = new List<LogEntry>();
            for (int i = snapshot.Count - 1; i >= 0 && filtered.Count < limit; i--)
            {
                var item = snapshot[i];
                if (levelFilter == "error" && item.level != "error") continue;
                if (levelFilter == "warning" && item.level != "error" && item.level != "warning") continue;
                filtered.Add(item);
            }
            filtered.Reverse();

            var sb = new StringBuilder(1024);
            sb.Append("{\"ok\":true,\"entries\":[");
            for (int i = 0; i < filtered.Count; i++)
            {
                if (i > 0) sb.Append(',');
                var e = filtered[i];
                sb.Append('{');
                sb.Append($"\"timestampMs\":{e.timestampMs},");
                sb.Append($"\"level\":{JsonEscape(e.level)},");
                sb.Append($"\"message\":{JsonEscape(e.message)},");
                sb.Append($"\"stackTrace\":{JsonEscape(e.stackTrace)}");
                sb.Append('}');
            }
            sb.Append("]}");
            return sb.ToString();
        }

        private static byte[] CaptureCameraPng(int width, int height)
        {
            Camera cam = Camera.main;
            if (cam == null)
            {
                var all = UnityEngine.Object.FindObjectsOfType<Camera>();
                if (all != null && all.Length > 0) cam = all[0];
            }
            if (cam == null && SceneView.lastActiveSceneView != null)
            {
                cam = SceneView.lastActiveSceneView.camera;
            }
            if (cam == null) return null;

            var rt = new RenderTexture(width, height, 24, RenderTextureFormat.ARGB32);
            var prevTarget = cam.targetTexture;
            var prevActive = RenderTexture.active;
            var tex = new Texture2D(width, height, TextureFormat.RGB24, false);
            try
            {
                cam.targetTexture = rt;
                cam.Render();
                RenderTexture.active = rt;
                tex.ReadPixels(new Rect(0, 0, width, height), 0, 0);
                tex.Apply();
                return tex.EncodeToPNG();
            }
            finally
            {
                cam.targetTexture = prevTarget;
                RenderTexture.active = prevActive;
                UnityEngine.Object.DestroyImmediate(rt);
                UnityEngine.Object.DestroyImmediate(tex);
            }
        }

        private static void WriteJson(HttpListenerResponse res, int status, string json)
        {
            var bytes = Encoding.UTF8.GetBytes(json);
            res.StatusCode = status;
            res.ContentType = "application/json; charset=utf-8";
            res.ContentLength64 = bytes.Length;
            res.OutputStream.Write(bytes, 0, bytes.Length);
            res.Close();
        }

        private static string JsonEscape(string input)
        {
            if (input == null) return "\"\"";
            var sb = new StringBuilder(input.Length + 8);
            sb.Append('"');
            foreach (char c in input)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }
    }
}
#endif

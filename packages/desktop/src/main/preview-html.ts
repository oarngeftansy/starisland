// Injected into sandboxed HTML previews before the page's own styles/scripts:
// 1) Semantic Generative UI theme tokens + light/dark live themechange events for canvas/JS.
// 2) Media autoplay gate until genuine user interaction.

export const PREVIEW_THEME_STYLE = String.raw`:root{
  color-scheme: light dark;
  --background:#ffffff;
  --content:#fafafa;
  --card:#f6f7f9;
  --sidebar:#f3f4f6;
  --card-border:rgba(15,23,42,0.10);
  --border:rgba(15,23,42,0.14);
  --foreground:#18181b;
  --muted-foreground:#64748b;
  --placeholder:#94a3b8;
  --code-foreground:#0f172a;
  --primary:#2563eb;
  --primary-foreground:#ffffff;
  --secondary:#e2e8f0;
  --secondary-foreground:#1e293b;
  --accent:#c96442;
  --link:#2563eb;
  --success:#16a34a;
  --warning:#d97706;
  --error:#dc2626;
  --chart-1:#2563eb;
  --chart-2:#0d9488;
  --chart-3:#d97706;
  --chart-4:#7c3aed;
  --chart-5:#e11d48;
  --chart-6:#0284c7;
}
@media (prefers-color-scheme: dark){
  :root:not(.light){
    --background:#16171a;
    --content:#1c1e22;
    --card:#23262c;
    --sidebar:#1b1d21;
    --card-border:rgba(255,255,255,0.10);
    --border:rgba(255,255,255,0.15);
    --foreground:#f1f5f9;
    --muted-foreground:#94a3b8;
    --placeholder:#64748b;
    --code-foreground:#e2e8f0;
    --primary:#60a5fa;
    --primary-foreground:#0f172a;
    --secondary:#2e333d;
    --secondary-foreground:#e2e8f0;
    --accent:#e07a5f;
    --link:#60a5fa;
    --success:#4ade80;
    --warning:#fbbf24;
    --error:#f87171;
    --chart-1:#60a5fa;
    --chart-2:#2dd4bf;
    --chart-3:#fbbf24;
    --chart-4:#a78bfa;
    --chart-5:#fb7185;
    --chart-6:#38bdf8;
  }
}
*,*::before,*::after{box-sizing:border-box;}
html,body{margin:0;padding:0;background:var(--background);color:var(--foreground);font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;}`

export const PREVIEW_THEME_SCRIPT = String.raw`(() => {
  const root = document.documentElement
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
  const sync = (emit) => {
    const dark = mq ? mq.matches : false
    root.classList.toggle('dark', dark)
    root.classList.toggle('light', !dark)
    if (emit) window.dispatchEvent(new CustomEvent('themechange', { detail: { theme: dark ? 'dark' : 'light' } }))
  }
  sync(false)
  mq?.addEventListener?.('change', () => sync(true))
})();`

// This runs in the preview's sandbox before any of the file's own scripts.
export const PREVIEW_MEDIA_SCRIPT = String.raw`(() => {
  let activated = false
  const allowed = () => activated || navigator.userActivation?.hasBeenActive === true
  const activate = (event) => { if (event.isTrusted) activated = true }
  document.addEventListener('pointerdown', activate, true)
  document.addEventListener('keydown', activate, true)

  const quiet = (media) => {
    if (allowed()) return
    if (media.autoplay) media.autoplay = false
    if (!media.paused) media.pause()
  }
  document.addEventListener('play', (event) => {
    if (event.target instanceof HTMLMediaElement) quiet(event.target)
  }, true)

  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function () {
    if (allowed()) return play.call(this)
    quiet(this)
    return Promise.reject(new DOMException('Interact with this preview before playing media.', 'NotAllowedError'))
  }

  // Muted autoplay bypasses the browser's usual gesture policy, including inside iframes.
  const observer = new MutationObserver((records) => {
    if (allowed()) { observer.disconnect(); return }
    for (const record of records) {
      if (record.target instanceof HTMLMediaElement) quiet(record.target)
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node instanceof HTMLMediaElement) quiet(node)
        node.querySelectorAll('video, audio').forEach(quiet)
      }
    }
  })
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['autoplay'] })
})();`

export function previewHtml(html: string): string {
  // Keep the doctype first: inserting a script/style before it would change standards mode to quirks.
  const prefix = /^(?:\uFEFF)?(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(html)?.[0] ?? ''
  const head = /^(?:\s|<!--[\s\S]*?-->)*(?:<html\b[^>]*>(?:\s|<!--[\s\S]*?-->)*)?<head\b[^>]*>/i.exec(html.slice(prefix.length))?.[0] ?? ''
  const at = prefix.length + head.length
  const inject = `<style data-starisland-genui>${PREVIEW_THEME_STYLE}</style><script>${PREVIEW_THEME_SCRIPT}\n${PREVIEW_MEDIA_SCRIPT}</script>`
  return `${html.slice(0, at)}${inject}${html.slice(at)}`
}

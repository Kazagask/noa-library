/**
 * REVIEW-009A probe-only interactive UI asset format.
 *
 * This is presentation metadata validation, not business adjudication. The
 * asset is a self-contained HTML5 document with inline CSS/JS. External code,
 * network access and nested browsing contexts are rejected so the only way to
 * reach authoritative tools is the fixed Bridge in ui://noa/host/v3.html.
 */
export const INTERACTIVE_UI_ASSET_FORMAT = 'html-interactive/v1';
export const INTERACTIVE_UI_HTML_LIMIT = 20000;

const FORBIDDEN = Object.freeze([
  [/<script\b[^>]*\bsrc\s*=/i, '动态资产不得加载外部脚本'],
  [/<(iframe|frame|object|embed|link|base)\b/i, '动态资产不得声明嵌套浏览上下文或外部资源'],
  [/\bjavascript:/i, '动态资产不得使用 javascript: 协议'],
  [/\son[a-z]+\s*=/i, '动态资产必须使用 addEventListener 绑定事件'],
  [/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bimportScripts\s*\(|\bimport\s*\(/i,
    '动态资产不得访问网络或动态加载模块'],
  [/\beval\s*\(|\bnew\s+Function\b/i, '动态资产不得使用动态代码生成'],
  [/\bdocument\s*\.\s*(write|writeln|open|close)\s*\(/i, '动态资产不得重写宿主文档'],
  [/\bwindow\s*\.\s*open\s*\(|\blocation\s*=|document\s*\.\s*location/i, '动态资产不得导航宿主'],
  [/<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i, '动态资产不得声明刷新指令'],
  [/\b(src|href)\s*=\s*["']https?:\/\//i, '动态资产不得引用外部 URL']
]);

/** Returns a failure message, or null when the HTML is a bounded, self-contained document. */
export function interactiveHtmlFailure(html) {
  if (typeof html !== 'string' || !html.length || html.length > INTERACTIVE_UI_HTML_LIMIT)
    return '交互式 UI 资产必须是非空且不超过 20000 字符的 HTML 文档';
  if (!/^\s*<!doctype html>/i.test(html) || !/<html\b/i.test(html))
    return '交互式 UI 资产必须是完整 HTML5 文档';
  for (const [pattern, message] of FORBIDDEN) if (pattern.test(html)) return message;
  return null;
}

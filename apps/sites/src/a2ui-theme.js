// NOA Design System — 星夜紫 × 银白. Mobile first, restrained, refined,
// fantasy-epic. This module is the single source of visual tokens for the
// standalone Web shell, the MCP App host, the official A2UI basic components
// (through their public --a2ui-* theme variables) and all NOA extension
// components. Light, dark and host themes are selected by CSS variables on
// the shell root, never by duplicating components.
export const NOA_THEME_KEY='noa.theme';

const shared=`
.noa-shell,.noa-mcp{
  --noa-font-display:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif;
  --noa-font-body:system-ui,-apple-system,"PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",sans-serif;
  --noa-radius-s:10px;--noa-radius-m:16px;--noa-radius-l:22px;--noa-radius-xl:28px;--noa-radius-pill:999px;
  --noa-space-1:4px;--noa-space-2:8px;--noa-space-3:12px;--noa-space-4:16px;--noa-space-5:20px;--noa-space-6:24px;--noa-space-8:32px;
  --noa-tap:46px;
  font-family:var(--noa-font-body);font-size:15px;line-height:1.6;letter-spacing:.01em;
  color:var(--noa-text);background:var(--noa-bg-0);
  -webkit-text-size-adjust:100%;text-size-adjust:100%;
  -webkit-tap-highlight-color:transparent;
}
.noa-shell.noa-theme-dark,.noa-mcp.noa-theme-dark{
  color-scheme:dark;
  --noa-bg-0:#0a0717;--noa-bg-1:#110d22;--noa-bg-2:#18132f;--noa-bg-3:#221b44;
  --noa-surface:rgba(27,21,54,.86);--noa-surface-solid:#1b1536;--noa-surface-2:rgba(40,31,78,.78);--noa-surface-3:rgba(58,45,110,.55);
  --noa-line:rgba(190,180,255,.16);--noa-line-strong:rgba(198,186,255,.34);
  --noa-text:#f5f2ff;--noa-text-muted:#b9b1dc;--noa-text-faint:#8c84b4;
  --noa-primary:#b9a3ff;--noa-primary-strong:#8b71ff;--noa-on-primary:#130e2a;
  --noa-silver:#e8ebf7;--noa-gold:#ecd9a8;
  --noa-success:#7ee0b3;--noa-warning:#f2c66f;--noa-danger:#ff92a0;--noa-info:#9ad4ff;
  --noa-shadow:0 18px 44px rgba(2,1,10,.58);--noa-shadow-soft:0 8px 24px rgba(2,1,10,.38);
  --noa-glow:0 0 32px rgba(139,113,255,.32);
  --noa-hero:radial-gradient(120% 86% at 82% 0%,rgba(150,124,255,.42) 0%,rgba(84,62,180,.18) 42%,rgba(10,7,23,0) 72%),linear-gradient(168deg,#1b1440 0%,#120d28 52%,#0c081c 100%);
  --noa-hero-dawn:radial-gradient(110% 80% at 20% 0%,rgba(255,224,178,.30) 0%,rgba(160,120,255,.22) 46%,rgba(10,7,23,0) 76%),linear-gradient(170deg,#241a4e,#120d28 60%,#0c081c);
  --noa-glass:rgba(16,12,34,.72);
  --noa-skeleton:linear-gradient(100deg,rgba(190,180,255,.06) 20%,rgba(190,180,255,.16) 40%,rgba(190,180,255,.06) 60%);
}
.noa-shell.noa-theme-light,.noa-mcp.noa-theme-light{
  color-scheme:light;
  --noa-bg-0:#f4f3fb;--noa-bg-1:#ecebf8;--noa-bg-2:#e3e1f4;--noa-bg-3:#d8d5ee;
  --noa-surface:rgba(255,255,255,.9);--noa-surface-solid:#ffffff;--noa-surface-2:rgba(244,242,255,.92);--noa-surface-3:rgba(226,220,252,.8);
  --noa-line:rgba(64,48,128,.14);--noa-line-strong:rgba(74,56,150,.3);
  --noa-text:#1b1736;--noa-text-muted:#5b5484;--noa-text-faint:#8580a8;
  --noa-primary:#5a3fd0;--noa-primary-strong:#452cba;--noa-on-primary:#ffffff;
  --noa-silver:#3d3860;--noa-gold:#8a661f;
  --noa-success:#1c7a57;--noa-warning:#96610f;--noa-danger:#b3364a;--noa-info:#2a6aa8;
  --noa-shadow:0 18px 40px rgba(46,36,110,.14);--noa-shadow-soft:0 8px 22px rgba(46,36,110,.1);
  --noa-glow:0 0 28px rgba(110,86,230,.16);
  --noa-hero:radial-gradient(120% 86% at 84% 0%,rgba(150,130,255,.34) 0%,rgba(110,90,230,.12) 44%,rgba(244,243,251,0) 72%),linear-gradient(168deg,#e9e5ff 0%,#f3f1fc 54%,#f8f7fd 100%);
  --noa-hero-dawn:radial-gradient(110% 80% at 20% 0%,rgba(255,216,160,.5) 0%,rgba(160,140,255,.2) 48%,rgba(244,243,251,0) 76%),linear-gradient(170deg,#f1e9ff,#f7f5fd 60%,#fbfafe);
  --noa-glass:rgba(248,247,254,.82);
  --noa-skeleton:linear-gradient(100deg,rgba(90,70,180,.06) 20%,rgba(90,70,180,.14) 40%,rgba(90,70,180,.06) 60%);
}
`;

// Official A2UI basic catalog theme variables are mapped to NOA tokens so the
// Lit components inherit the same palette, radii, spacing and type scale.
const a2uiBridge=`
.noa-shell,.noa-mcp{
  --a2ui-color-background:var(--noa-bg-1);
  --a2ui-color-on-background:var(--noa-text);
  --a2ui-color-surface:var(--noa-surface-solid);
  --a2ui-color-on-surface:var(--noa-text);
  --a2ui-color-primary:var(--noa-primary-strong);
  --a2ui-color-primary-light:var(--noa-primary);
  --a2ui-color-primary-dark:var(--noa-primary-strong);
  --a2ui-color-primary-hover:var(--noa-primary-strong);
  --a2ui-color-on-primary:var(--noa-on-primary);
  --a2ui-color-secondary:var(--noa-surface-2);
  --a2ui-color-secondary-light:var(--noa-surface-2);
  --a2ui-color-secondary-dark:var(--noa-surface-3);
  --a2ui-color-secondary-hover:var(--noa-surface-3);
  --a2ui-color-on-secondary:var(--noa-text);
  --a2ui-color-border:var(--noa-line-strong);
  --a2ui-border-radius:var(--noa-radius-m);
  --a2ui-border-width:1px;
  --a2ui-color-input:var(--noa-bg-2);
  --a2ui-color-on-input:var(--noa-text);
  --a2ui-font-family-title:var(--noa-font-display);
  --a2ui-font-family-monospace:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;
  --a2ui-grid-base:8px;
  --a2ui-font-size:15px;
  --a2ui-font-scale:1.2;
  --a2ui-line-height-body:1.6;
}
`;

const shell=`
.noa-shell *,.noa-mcp *{box-sizing:border-box}
.noa-shell{position:relative;max-width:760px;margin:0 auto;min-height:100dvh;background:
  radial-gradient(120% 60% at 50% -10%,rgba(124,98,255,.18) 0%,rgba(124,98,255,0) 60%),var(--noa-bg-0);
  overflow-x:clip}
.noa-shell::before{content:"";position:fixed;inset:0;pointer-events:none;z-index:0;opacity:.5;
  background-image:radial-gradient(1px 1px at 12% 18%,rgba(230,228,255,.7) 50%,transparent 51%),radial-gradient(1px 1px at 78% 8%,rgba(230,228,255,.55) 50%,transparent 51%),radial-gradient(1.4px 1.4px at 42% 32%,rgba(214,204,255,.5) 50%,transparent 51%),radial-gradient(1px 1px at 88% 46%,rgba(230,228,255,.4) 50%,transparent 51%),radial-gradient(1px 1px at 22% 62%,rgba(230,228,255,.32) 50%,transparent 51%)}
.noa-theme-light.noa-shell::before{opacity:.35}
.noa-top{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:10px;padding:calc(10px + env(safe-area-inset-top)) 16px 10px;background:var(--noa-glass);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3);border-bottom:1px solid var(--noa-line)}
.noa-brand{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.noa-brand-mark{width:36px;height:36px;flex:none;border-radius:12px;display:grid;place-items:center;color:var(--noa-on-primary);background:linear-gradient(150deg,var(--noa-primary) 0%,var(--noa-primary-strong) 100%);box-shadow:var(--noa-glow);font-size:17px}
.noa-brand-text{display:grid;line-height:1.15;min-width:0}
.noa-brand-text b{font-family:var(--noa-font-display);font-weight:700;font-size:16px;letter-spacing:.14em;color:var(--noa-silver)}
.noa-brand-text small{font-size:11px;color:var(--noa-text-faint);letter-spacing:.18em}
.noa-top-actions{display:flex;align-items:center;gap:8px;flex:none}
.noa-icon-btn{appearance:none;width:40px;height:40px;border-radius:12px;border:1px solid var(--noa-line);background:var(--noa-surface);color:var(--noa-text);font-size:16px;display:grid;place-items:center;cursor:pointer;transition:transform .16s ease,border-color .16s ease,background .16s ease}
.noa-icon-btn:active{transform:scale(.94)}
.noa-icon-btn:focus-visible,.noa-nav button:focus-visible,.noa-btn:focus-visible,a:focus-visible,button:focus-visible{outline:2px solid var(--noa-primary);outline-offset:2px}
.noa-scope{position:relative;z-index:5;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:10px 16px 2px}
.noa-scope label{display:grid;gap:4px;font-size:11px;letter-spacing:.08em;color:var(--noa-text-faint);min-width:0}
.noa-scope select{appearance:none;-webkit-appearance:none;width:100%;min-height:42px;padding:8px 30px 8px 12px;border-radius:12px;border:1px solid var(--noa-line);background:var(--noa-surface) no-repeat right 10px center/10px 6px;background-image:linear-gradient(45deg,transparent 50%,var(--noa-text-muted) 50%),linear-gradient(135deg,var(--noa-text-muted) 50%,transparent 50%);background-position:calc(100% - 16px) 50%,calc(100% - 11px) 50%;background-size:5px 5px,5px 5px;background-repeat:no-repeat;color:var(--noa-text);font:inherit;font-size:14px;text-overflow:ellipsis}
.noa-main{position:relative;z-index:2;padding:12px 16px calc(104px + env(safe-area-inset-bottom));overflow-wrap:anywhere}
.noa-nav{position:fixed;left:50%;bottom:0;transform:translateX(-50%);z-index:30;width:min(100%,760px);display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:8px 10px calc(8px + env(safe-area-inset-bottom));background:var(--noa-glass);backdrop-filter:blur(20px) saturate(1.35);-webkit-backdrop-filter:blur(20px) saturate(1.35);border-top:1px solid var(--noa-line)}
.noa-nav button{appearance:none;border:0;background:transparent;color:var(--noa-text-muted);min-height:54px;border-radius:16px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font:inherit;font-size:11px;letter-spacing:.08em;cursor:pointer;transition:color .18s ease,background .18s ease,transform .18s ease}
.noa-nav button .noa-nav-ico{font-size:19px;line-height:1}
.noa-nav button[aria-current="page"]{color:var(--noa-primary);background:linear-gradient(180deg,var(--noa-surface-3),transparent)}
.noa-nav button[aria-current="page"] .noa-nav-ico{filter:drop-shadow(0 0 8px var(--noa-primary))}
.noa-nav button:active{transform:scale(.95)}
.noa-section-label{margin:14px 2px 8px;font-family:var(--noa-font-display);font-size:15px;font-weight:700;letter-spacing:.08em;color:var(--noa-text)}
.noa-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:26px 2px 10px}
.noa-section-head h2{margin:0;font-family:var(--noa-font-display);font-size:18px;font-weight:700;letter-spacing:.06em;color:var(--noa-text)}
.noa-section-head small{color:var(--noa-text-faint);font-size:12px}
.noa-grid{display:grid;grid-template-columns:repeat(var(--noa-cols,2),minmax(0,1fr));gap:10px}
.noa-stack{display:grid;gap:10px}
.noa-loader{display:flex;align-items:center;gap:10px;padding:22px 16px;color:var(--noa-text-muted);font-size:13px;justify-content:center}
.noa-spinner{width:18px;height:18px;border-radius:50%;border:2px solid var(--noa-line-strong);border-top-color:var(--noa-primary);animation:noa-spin .8s linear infinite}
@keyframes noa-spin{to{transform:rotate(360deg)}}
.noa-skel{display:grid;gap:10px;padding:4px 0}
.noa-skel i{display:block;height:14px;border-radius:8px;background:var(--noa-skeleton);background-size:200% 100%;animation:noa-shimmer 1.3s ease infinite}
@keyframes noa-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
.noa-alert{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:var(--noa-radius-m);border:1px solid var(--noa-line-strong);background:var(--noa-surface);margin:10px 0;font-size:13px}
.noa-alert strong{display:block;font-size:14px;margin-bottom:2px}
.noa-alert.is-danger{border-color:color-mix(in srgb,var(--noa-danger) 55%,transparent);background:color-mix(in srgb,var(--noa-danger) 12%,var(--noa-surface))}
.noa-alert.is-success{border-color:color-mix(in srgb,var(--noa-success) 55%,transparent);background:color-mix(in srgb,var(--noa-success) 12%,var(--noa-surface))}
.noa-alert.is-info{border-color:color-mix(in srgb,var(--noa-info) 45%,transparent)}
.noa-inline-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.noa-chip-row{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}
.noa-chip{display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:5px 12px;border-radius:var(--noa-radius-pill);border:1px solid var(--noa-line);background:var(--noa-surface);color:var(--noa-text-muted);font:inherit;font-size:12.5px;cursor:pointer;transition:all .16s ease}
.noa-chip[aria-pressed="true"],.noa-chip.is-on{border-color:var(--noa-primary);color:var(--noa-primary);background:color-mix(in srgb,var(--noa-primary) 14%,transparent)}
.noa-chip:active{transform:scale(.96)}
.noa-overlay{width:min(94vw,720px);max-height:86dvh;overflow:auto;color:var(--noa-text);background:var(--noa-bg-1);border:1px solid var(--noa-line-strong);border-radius:var(--noa-radius-xl);padding:18px;box-shadow:var(--noa-shadow)}
.noa-overlay.drawer{position:fixed;inset:auto 0 0;margin:0 auto;width:min(100%,760px);max-height:88dvh;border-radius:var(--noa-radius-xl) var(--noa-radius-xl) 0 0;padding-bottom:calc(18px + env(safe-area-inset-bottom))}
.noa-overlay::backdrop{background:rgba(4,2,14,.66);backdrop-filter:blur(4px)}
.noa-overlay-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}
.noa-overlay-head strong{font-family:var(--noa-font-display);font-size:16px}
.noa-mono{font-family:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;font-size:12px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--noa-bg-2);border:1px solid var(--noa-line);border-radius:var(--noa-radius-s);padding:10px;max-height:320px;overflow:auto}
a{color:var(--noa-primary)}
::selection{background:color-mix(in srgb,var(--noa-primary) 35%,transparent)}
`;

// NOA extension components (React) — each is an A2UI catalog component.
const components=`
.noa-heading{margin:0;color:var(--noa-text)}
.noa-heading.is-display{font-family:var(--noa-font-display);font-size:clamp(30px,8.4vw,42px);font-weight:800;letter-spacing:.04em;line-height:1.14;background:linear-gradient(120deg,var(--noa-silver) 0%,var(--noa-primary) 72%,var(--noa-gold) 120%);-webkit-background-clip:text;background-clip:text;color:transparent;padding-bottom:2px}
.noa-heading.is-title{font-family:var(--noa-font-display);font-size:22px;font-weight:700;letter-spacing:.05em;line-height:1.25}
.noa-heading.is-section{font-family:var(--noa-font-display);font-size:17px;font-weight:700;letter-spacing:.06em}
.noa-heading.is-eyebrow{font-size:11.5px;font-weight:600;letter-spacing:.24em;text-transform:uppercase;color:var(--noa-text-faint)}
.noa-hero{position:relative;overflow:hidden;border-radius:var(--noa-radius-xl);padding:24px 20px 22px;background:var(--noa-hero);border:1px solid var(--noa-line);box-shadow:var(--noa-shadow-soft)}
.noa-hero.tone-dawn{background:var(--noa-hero-dawn)}
.noa-hero.tone-silver{background:linear-gradient(160deg,var(--noa-surface-2),var(--noa-bg-1))}
.noa-hero-body{position:relative;z-index:2;display:grid;gap:8px;max-width:100%}
.noa-hero.has-art .noa-hero-body{padding-right:34%;min-height:116px;align-content:end}
.noa-hero-eyebrow{font-size:11.5px;letter-spacing:.22em;color:var(--noa-primary);font-weight:600}
.noa-hero-title{margin:0;font-family:var(--noa-font-display);font-size:clamp(26px,7.6vw,36px);font-weight:800;letter-spacing:.04em;line-height:1.16;color:var(--noa-silver)}
.noa-hero-sub{margin:0;color:var(--noa-text-muted);font-size:13.5px;line-height:1.6}
.noa-hero-art{position:absolute;right:-6px;top:50%;transform:translateY(-50%);width:46%;max-width:220px;pointer-events:none;z-index:1;opacity:.96;filter:drop-shadow(0 10px 26px rgba(8,4,28,.45))}
.noa-hero-art svg{display:block;width:100%;height:auto}
.noa-badge{display:inline-flex;align-items:center;gap:5px;padding:3px 10px;min-height:24px;border-radius:var(--noa-radius-pill);font-size:11.5px;font-weight:600;letter-spacing:.04em;line-height:1.35;border:1px solid var(--noa-line-strong);color:var(--noa-text-muted);background:var(--noa-surface);white-space:nowrap}
.noa-badge.tone-violet{color:var(--noa-primary);border-color:color-mix(in srgb,var(--noa-primary) 55%,transparent);background:color-mix(in srgb,var(--noa-primary) 13%,transparent)}
.noa-badge.tone-silver{color:var(--noa-silver);border-color:var(--noa-line-strong);background:var(--noa-surface-2)}
.noa-badge.tone-success{color:var(--noa-success);border-color:color-mix(in srgb,var(--noa-success) 50%,transparent);background:color-mix(in srgb,var(--noa-success) 12%,transparent)}
.noa-badge.tone-warning{color:var(--noa-warning);border-color:color-mix(in srgb,var(--noa-warning) 50%,transparent);background:color-mix(in srgb,var(--noa-warning) 12%,transparent)}
.noa-badge.tone-danger{color:var(--noa-danger);border-color:color-mix(in srgb,var(--noa-danger) 50%,transparent);background:color-mix(in srgb,var(--noa-danger) 12%,transparent)}
.noa-avatar{display:inline-grid;place-items:center;flex:none;border-radius:50%;background:linear-gradient(150deg,var(--noa-primary) 0%,var(--noa-primary-strong) 100%);color:var(--noa-on-primary);font-family:var(--noa-font-display);font-weight:700;overflow:hidden;box-shadow:var(--noa-glow)}
.noa-avatar.size-s{width:32px;height:32px;font-size:13px}.noa-avatar.size-m{width:44px;height:44px;font-size:17px}.noa-avatar.size-l{width:64px;height:64px;font-size:24px}
.noa-avatar img{width:100%;height:100%;object-fit:cover}
.noa-accordion{display:grid;gap:8px}
.noa-accordion-item{border:1px solid var(--noa-line);border-radius:var(--noa-radius-m);background:var(--noa-surface);overflow:hidden}
.noa-accordion-item summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:48px;padding:10px 14px;font-weight:600;font-size:14px}
.noa-accordion-item summary::-webkit-details-marker{display:none}
.noa-accordion-item summary::after{content:"＋";color:var(--noa-primary);font-size:14px;transition:transform .18s ease}
.noa-accordion-item[open] summary::after{content:"－"}
.noa-accordion-body{padding:0 14px 14px;color:var(--noa-text-muted);font-size:13.5px;white-space:pre-wrap}
.noa-switch{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:48px;padding:8px 12px;border-radius:var(--noa-radius-m);border:1px solid var(--noa-line);background:var(--noa-surface);color:var(--noa-text);font:inherit;font-size:14px;cursor:pointer;text-align:left}
.noa-switch-track{position:relative;flex:none;width:46px;height:28px;border-radius:999px;background:var(--noa-bg-3);border:1px solid var(--noa-line-strong);transition:background .18s ease}
.noa-switch-track::after{content:"";position:absolute;left:3px;top:3px;width:20px;height:20px;border-radius:50%;background:var(--noa-silver);transition:transform .18s ease,background .18s ease}
.noa-switch[aria-checked="true"] .noa-switch-track{background:var(--noa-primary-strong);border-color:var(--noa-primary)}
.noa-switch[aria-checked="true"] .noa-switch-track::after{transform:translateX(18px);background:var(--noa-on-primary)}
.noa-switch:disabled{opacity:.55;cursor:not-allowed}
.noa-choice{display:grid;gap:8px}
.noa-choice-label{font-size:12px;letter-spacing:.06em;color:var(--noa-text-faint)}
.noa-choice-options{display:flex;flex-wrap:wrap;gap:8px}
.noa-choice-btn{appearance:none;min-height:42px;padding:8px 14px;border-radius:var(--noa-radius-pill);border:1px solid var(--noa-line);background:var(--noa-surface);color:var(--noa-text-muted);font:inherit;font-size:13px;cursor:pointer;transition:all .16s ease}
.noa-choice-btn[aria-pressed="true"]{border-color:var(--noa-primary);color:var(--noa-primary);background:color-mix(in srgb,var(--noa-primary) 14%,transparent)}
.noa-table{width:100%;border-collapse:collapse;font-size:13px;border:1px solid var(--noa-line);border-radius:var(--noa-radius-m);overflow:hidden;display:table}
.noa-table caption{caption-side:top;text-align:left;padding:6px 2px 8px;color:var(--noa-text-faint);font-size:12px}
.noa-table th{text-align:left;font-weight:600;color:var(--noa-text-muted);background:var(--noa-surface-2);padding:9px 10px;border-bottom:1px solid var(--noa-line);white-space:nowrap}
.noa-table td{padding:9px 10px;border-bottom:1px solid var(--noa-line);vertical-align:top;overflow-wrap:anywhere}
.noa-table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:var(--noa-radius-m)}
.noa-timeline{display:grid;gap:0;margin:0;padding:0;list-style:none}
.noa-timeline li{position:relative;padding:0 0 16px 24px}
.noa-timeline li::before{content:"";position:absolute;left:5px;top:6px;width:9px;height:9px;border-radius:50%;background:var(--noa-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--noa-primary) 22%,transparent)}
.noa-timeline li::after{content:"";position:absolute;left:9px;top:20px;bottom:0;width:1px;background:var(--noa-line)}
.noa-timeline li:last-child{padding-bottom:2px}
.noa-timeline li:last-child::after{display:none}
.noa-timeline time{display:block;font-size:11px;letter-spacing:.08em;color:var(--noa-text-faint);margin-bottom:2px}
.noa-timeline strong{display:block;font-size:14px;font-weight:600;color:var(--noa-text)}
.noa-timeline p{margin:2px 0 0;color:var(--noa-text-muted);font-size:13px}
.noa-progress{display:grid;gap:6px}
.noa-progress-head{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;color:var(--noa-text-muted)}
.noa-progress-value{font-variant-numeric:tabular-nums;color:var(--noa-text)}
.noa-progress-track{height:8px;border-radius:999px;background:var(--noa-bg-3);overflow:hidden}
.noa-progress-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--noa-primary-strong),var(--noa-primary),var(--noa-silver))}
.noa-chart{background:var(--noa-surface);border:1px solid var(--noa-line);border-radius:var(--noa-radius-m);padding:12px;margin:0}
.noa-chart-range{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:var(--noa-text-faint);margin-top:4px}
.noa-shell svg[role="img"],.noa-mcp svg[role="img"]{max-width:100%;height:auto;display:block}
/* MCP App frames size to their real content: errors, empty states and short
   cards must not expand to a full viewport. */
.noa-mcp{padding:12px;min-height:0;height:auto}
.noa-mcp .noa-stack{display:grid;gap:var(--noa-space-3)}
.noa-mcp .noa-alert{margin:0}
.noa-mcp .noa-top{border-radius:var(--noa-radius-m)}
.noa-mcp .noa-main{padding:12px 2px 18px}
.noa-mcp .noa-empty,.noa-mcp .noa-error-state{padding:14px 12px}
.noa-shell .noa-shimmer{display:block}
.noa-chart figcaption{font-size:12px;color:var(--noa-text-muted);margin-bottom:6px;display:flex;justify-content:space-between;gap:8px}
.noa-chart svg{display:block;width:100%;height:auto}
.noa-item-section{display:grid;gap:6px;min-width:0}
.noa-item-grid{display:grid;grid-template-columns:repeat(var(--noa-cols,2),minmax(0,1fr));gap:8px}
.noa-item{border:1px solid var(--noa-line);border-radius:var(--noa-radius-m);background:var(--noa-surface);padding:11px 12px;display:grid;gap:4px;min-width:0}
.noa-item-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.noa-item strong{font-size:13.5px;font-weight:600;color:var(--noa-text);overflow-wrap:anywhere}
.noa-item small{font-size:12px;color:var(--noa-text-muted);line-height:1.5;overflow-wrap:anywhere}
.noa-order{display:grid;gap:8px}
.noa-order-label{margin:0;font-size:12px;color:var(--noa-text-faint)}
.noa-order-label span{color:var(--noa-text-faint)}
.noa-order ol{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.noa-order li{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--noa-line);border-radius:var(--noa-radius-m);background:var(--noa-surface);font-size:13.5px}
.noa-order li.dragging{opacity:.55;border-style:dashed}
.noa-order-handle{flex:none;color:var(--noa-text-faint);font-size:12px;letter-spacing:-1px;cursor:grab}
.noa-order-text{flex:1;min-width:0;overflow-wrap:anywhere;display:grid}
.noa-order-text small{color:var(--noa-text-muted);font-size:12px}
.noa-order-actions{display:inline-flex;gap:6px;flex:none}
.noa-order .noa-order-btn{appearance:none;width:34px;height:34px;border-radius:10px;border:1px solid var(--noa-line);background:var(--noa-bg-2);color:var(--noa-text);font:inherit;cursor:pointer;flex:none}
.noa-order .noa-order-btn:disabled{opacity:.35}
.noa-field{display:grid;gap:6px;min-width:0}
.noa-select{appearance:none;-webkit-appearance:none;width:100%;min-height:var(--noa-tap);padding:8px 34px 8px 12px;border-radius:14px;border:1px solid var(--noa-line-strong);background:var(--noa-bg-2);color:var(--noa-text);font:inherit;font-size:14px}
.noa-select:focus-visible{outline:2px solid var(--noa-primary);outline-offset:1px}
.noa-markdown{overflow-wrap:anywhere;font-size:14.5px;line-height:1.72;color:var(--noa-text)}
.noa-markdown h1,.noa-markdown h2,.noa-markdown h3{font-family:var(--noa-font-display);letter-spacing:.04em;margin:.8em 0 .35em;color:var(--noa-silver)}
.noa-markdown h1{font-size:21px}.noa-markdown h2{font-size:18px}.noa-markdown h3{font-size:15.5px}
.noa-markdown p{margin:.5em 0}
.noa-markdown ul,.noa-markdown ol{padding-inline-start:1.35em;margin:.45em 0}
.noa-markdown li{margin:.2em 0}
.noa-markdown blockquote{margin:.6em 0;padding:6px 12px;border-left:3px solid var(--noa-primary);background:var(--noa-surface);border-radius:0 10px 10px 0;color:var(--noa-text-muted)}
.noa-markdown code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.9em;background:var(--noa-bg-2);border:1px solid var(--noa-line);border-radius:6px;padding:1px 5px}
.noa-markdown pre{background:var(--noa-bg-2);border:1px solid var(--noa-line);border-radius:12px;padding:12px;overflow:auto}
.noa-markdown pre code{border:0;background:transparent;padding:0}
.noa-markdown table{border-collapse:collapse;width:100%;font-size:13px}
.noa-markdown th,.noa-markdown td{border:1px solid var(--noa-line);padding:6px 8px;text-align:left}
.noa-markdown a{color:var(--noa-primary)}
.noa-svg{display:block;max-width:100%}
.noa-svg svg{display:block;width:100%;height:auto}
.noa-empty,.noa-error-state{display:grid;justify-items:center;text-align:center;gap:6px;padding:24px 16px;border-radius:var(--noa-radius-l);border:1px dashed var(--noa-line-strong);background:var(--noa-surface);color:var(--noa-text-muted)}
.noa-empty-glyph{font-size:26px;color:var(--noa-primary);line-height:1}
.noa-empty strong,.noa-error-state strong{font-family:var(--noa-font-display);font-size:15px;color:var(--noa-text);letter-spacing:.04em}
.noa-empty p,.noa-error-state p{margin:0;font-size:12.5px;max-width:36ch}
.noa-error-state{border-color:color-mix(in srgb,var(--noa-danger) 45%,transparent);border-style:solid}
.noa-error-state strong{color:var(--noa-danger)}
.noa-card-head{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.noa-card-head-ico{width:34px;height:34px;flex:none;border-radius:11px;display:grid;place-items:center;background:var(--noa-surface-3);color:var(--noa-primary);font-size:16px}
.noa-card-head-text{display:grid;line-height:1.3;min-width:0}
.noa-card-head-text strong{font-size:14.5px;font-weight:600}
.noa-card-head-text small{font-size:12px;color:var(--noa-text-muted)}
.noa-empty-state-inline{display:flex;align-items:center;gap:8px}
.noa-stat-row{display:flex;align-items:baseline;gap:8px}
`;

// Restyle official A2UI basic components at the host level. Their internal
// design tokens come from the a2uiBridge block above; these rules harmonize
// layout geometry and interaction affordances without forking the SDK.
const official=`
.noa-shell a2ui-basic-text,.noa-mcp a2ui-basic-text{display:block;font-size:14.5px;line-height:1.65;color:var(--noa-text)}
.noa-shell a2ui-card,.noa-mcp a2ui-card{display:block;border-radius:var(--noa-radius-l);border:1px solid var(--noa-line);background:var(--noa-surface);box-shadow:var(--noa-shadow-soft);overflow:hidden}
.noa-shell a2ui-basic-column,.noa-mcp a2ui-basic-column{display:flex;flex-direction:column;gap:var(--noa-space-2)}
.noa-shell a2ui-basic-row,.noa-mcp a2ui-basic-row{display:flex;flex-direction:row;gap:var(--noa-space-2);align-items:center;flex-wrap:wrap}
.noa-shell a2ui-list,.noa-mcp a2ui-list{display:flex;flex-direction:column;gap:8px}
.noa-shell a2ui-basic-button,.noa-mcp a2ui-basic-button{display:inline-flex;min-height:var(--noa-tap);border-radius:var(--noa-radius-pill);font-weight:600;letter-spacing:.03em}
.noa-shell a2ui-basic-textfield,.noa-mcp a2ui-basic-textfield{display:block;width:100%}
.noa-shell a2ui-basic-textfield input,.noa-shell a2ui-basic-textfield textarea,.noa-mcp a2ui-basic-textfield input,.noa-mcp a2ui-basic-textfield textarea{min-height:var(--noa-tap);border-radius:14px;border:1px solid var(--noa-line-strong);background:var(--noa-bg-2);color:var(--noa-text);padding:10px 12px;font:inherit;font-size:15px;width:100%}
.noa-shell a2ui-basic-textfield input:focus-visible,.noa-shell a2ui-basic-textfield textarea:focus-visible{outline:2px solid var(--noa-primary);outline-offset:1px}
.noa-shell a2ui-tabs,.noa-mcp a2ui-tabs{display:block;border-radius:var(--noa-radius-m)}
.noa-shell a2ui-divider,.noa-mcp a2ui-divider{display:block;border-color:var(--noa-line)}
.noa-shell a2ui-image,.noa-mcp a2ui-image{display:block;border-radius:var(--noa-radius-m);overflow:hidden}
.noa-shell a2ui-icon,.noa-mcp a2ui-icon{display:inline-flex;color:var(--noa-primary)}
`;

export const NOA_THEME_CSS=shared+a2uiBridge+shell+components+official;

export function resolveTheme(preference,hostTheme){
  if(preference==='light'||preference==='dark')return preference;
  if(hostTheme==='light'||hostTheme==='dark')return hostTheme;
  if(typeof matchMedia==='function'&&matchMedia('(prefers-color-scheme: light)').matches)return 'light';
  return 'dark';
}

export function readStoredTheme(){
  try{const v=globalThis.localStorage?.getItem(NOA_THEME_KEY);return v==='light'||v==='dark'||v==='system'?v:'system';}catch{return 'system';}
}
export function storeTheme(preference){
  try{globalThis.localStorage?.setItem(NOA_THEME_KEY,preference);}catch{/* storage is optional */}
}

let injected=false;
export function injectNoaTheme(doc=globalThis.document){
  if(injected||!doc?.head)return;
  const style=doc.createElement('style');
  style.id='noa-theme';
  style.textContent=NOA_THEME_CSS;
  doc.head.appendChild(style);
  injected=true;
}

/** Applies NOA theme classes and mirrors them onto the official A2UI theme hooks. */
export function applyTheme(root,theme){
  if(!root)return;
  const mode=theme==='light'?'light':'dark';
  root.classList.remove('noa-theme-light','noa-theme-dark','a2ui-light','a2ui-dark');
  root.classList.add('noa-theme-'+mode,'a2ui-'+mode);
  root.dataset.theme=mode;
  try{globalThis.document?.documentElement?.style.setProperty('color-scheme',mode);}catch{/* non-DOM hosts */}
}

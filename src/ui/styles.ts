/**
 * The styles of the studio.
 *
 * The page is one document without a build step, and the styles are a sheet of their
 * own: they live here, apart from the markup and the script, so that both stay small
 * enough to be read.
 */

export const STUDIO_STYLES = `  :root {
    --bg: #0f1117; --panel: #171b24; --panel-2: #1e2430; --border: #2c3446;
    --text: #e6ebf5; --muted: #8b95ab; --accent: #7aa2f7;
    --info: #2ac3de; --error: #f7768e; --warning: #e0af68; --success: #9ece6a;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); color: var(--text); font-size: 14px; }
  header { position: sticky; top: 0; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; background: var(--panel); border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  .brand { display: flex; align-items: center; gap: 10px; min-width: 0; flex-wrap: wrap; }
  .brand h1 { margin: 0; font-size: 16px; font-weight: 600; }
  /* The path of the config is long: on a narrow page it gives way and shows its tail. */
  .path { font-family: ui-monospace, monospace; font-size: 12px; color: var(--muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .badge { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: var(--panel-2); color: var(--warning); display: none; }
  .badge.dirty { display: inline-block; }
  .actions { display: flex; gap: 8px; align-items: center; }
  button { cursor: pointer; border: 1px solid var(--border); background: var(--panel-2); color: var(--text); padding: 6px 12px; border-radius: 6px; font-size: 13px; }
  button:hover { border-color: var(--accent); }
  button.primary { background: var(--accent); color: #0b0d12; border-color: var(--accent); font-weight: 600; }
  button.primary:hover { filter: brightness(1.08); }
  button.danger { color: var(--error); }
  button.small { padding: 3px 8px; font-size: 12px; }
  nav.tabs { display: flex; gap: 6px; padding: 10px 20px 0; border-bottom: 1px solid var(--border); background: var(--panel); flex-wrap: wrap; }
  nav.tabs button { border-radius: 6px 6px 0 0; border-bottom: none; padding: 8px 14px; background: transparent; color: var(--muted); }
  nav.tabs button.active { background: var(--bg); color: var(--text); border-color: var(--border); font-weight: 600; }
  main { max-width: 1160px; margin: 0 auto; padding: 20px; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 14px; margin-bottom: 12px; }
  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 820px) { .grid-2 { grid-template-columns: 1fr; } }
  label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  input[type=text], input[type=number], select, textarea {
    width: 100%; background: var(--bg); color: var(--text); border: 1px solid var(--border);
    border-radius: 6px; padding: 7px 9px; font-family: inherit; font-size: 13px;
  }
  textarea { min-height: 76px; resize: vertical; font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.45; }
  .pill-bar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; align-items: center; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--border); background: var(--panel); cursor: pointer; }
  .pill.active { border-color: var(--accent); background: var(--panel-2); font-weight: 600; }
  .dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
  .dot-info { background: var(--info); } .dot-error { background: var(--error); }
  .dot-warning { background: var(--warning); } .dot-success { background: var(--success); }
  .dot-accent { background: var(--accent); }
  .dot-base { background: var(--muted); }
  .test-bar { display: grid; grid-template-columns: 2fr 1.5fr auto; gap: 8px; align-items: end; }
  pre.out { background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 10px; font-size: 12px; overflow-x: auto; white-space: pre-wrap; margin: 8px 0 0; }
  .toast { position: fixed; right: 20px; bottom: 20px; padding: 10px 14px; border-radius: 8px; background: var(--panel-2); border: 1px solid var(--accent); display: none; max-width: 420px; }
  .toast.err { border-color: var(--error); color: var(--error); }
  .toast.ok { border-color: var(--success); color: var(--success); }
  .muted { color: var(--muted); font-size: 12px; }
  .spacer { flex: 1; }
  .disabled-card { opacity: 0.55; }
  .governed-card { border-left: 3px solid var(--warning); }
  .governed-badge { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; border: 1px solid var(--warning); color: var(--warning); white-space: nowrap; }
  .governed-card input[disabled], .governed-card textarea[disabled], .governed-card button[disabled] { opacity: 0.7; cursor: not-allowed; }
  .scope-card { border-left: 3px solid var(--border); }
  .scope-card.develop { border-left-color: var(--accent); }
  .scope-card.use { border-left-color: var(--info); }
  .scope-tag { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); }
  .scope-tag.develop { color: var(--accent); border-color: var(--accent); }
  .scope-tag.use { color: var(--info); border-color: var(--info); }
  .skill-pills { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  .skill-pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--border); background: var(--panel-2); font-size: 12px; font-family: ui-monospace, monospace; }
  .skill-pill button { padding: 0 6px; font-size: 11px; background: transparent; border: none; color: var(--muted); }
  .skill-pill button:hover { color: var(--accent); }
  .scope-tag.domain { color: var(--success); border-color: var(--success); }
  .domain-pills { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .domain-pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--border); background: var(--panel-2); font-size: 12px; font-family: ui-monospace, monospace; }
  .domain-pill button { padding: 0 6px; font-size: 11px; background: transparent; border: none; color: var(--muted); }
  .domain-pill button:hover { color: var(--accent); }
  .domain-pill.attached { border-color: var(--success); color: var(--success); }
  .view-only-note { margin: 12px 0; padding: 10px 14px; border: 1px solid var(--accent); border-radius: 8px; background: var(--panel-2); color: var(--accent); font-size: 13px; }
  .ro-section { margin-bottom: 16px; }
  .ro-card { margin-bottom: 8px; }
  .ro-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
  .ro-badge { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); }
  .ro-row { display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 10px; padding: 2px 0; font-size: 13px; }
  .ro-label { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .05em; }
  .ro-value { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ro-form { margin: 6px 0; }
  .ro-pre { margin: 2px 0 0; padding: 8px 10px; background: var(--bg); border: 1px solid var(--border); border-radius: 6px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .prompt-forms { margin: 6px 0; }
  .prompt-forms > summary { cursor: pointer; font-size: 12px; color: var(--accent); }
  .sessions-panel { position: relative; }
  .sessions-row { margin-bottom: 12px; }
  .sessions-row select { width: auto; min-width: 0; max-width: 100%; }
  .session-tooltip { position: fixed; z-index: 40; pointer-events: none; background: var(--panel-2); border: 1px solid var(--accent); border-radius: 6px; padding: 8px 10px; font-size: 12px; white-space: pre-wrap; max-width: 320px; }
  .mix-body { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 12px; align-items: start; }
  #mixCanvas { width: 100%; height: 420px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; display: block; }
  .mix-side { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
  .mix-heading { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .mix-list { list-style: none; margin: 0; padding: 0; max-height: 420px; overflow: auto; }
  .mix-list li { margin-bottom: 4px; }
  .mix-line { width: 100%; text-align: left; font-family: ui-monospace, monospace; font-size: 11px; line-height: 1.4; white-space: normal; }
  .mix-line.selected { border-color: var(--accent); background: var(--panel-2); }
  .mix-detail { margin-top: 12px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 12px; font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.45; white-space: pre-wrap; overflow: auto; max-height: 360px; }
  .mix-detail-heading { font-weight: 600; margin-bottom: 8px; }
  .mix-deliveries { list-style: none; margin: 0 0 8px; padding: 0; }
  .mix-deliveries li { margin-bottom: 4px; }
  .mix-delivery { width: 100%; text-align: left; font-family: ui-monospace, monospace; font-size: 11px; white-space: normal; }
  .mix-delivery.selected { border-color: var(--accent); background: var(--panel-2); }
  .mix-delivery-body { border-top: 1px solid var(--border); padding-top: 8px; white-space: pre-wrap; }
  .swimlane-panel { margin-top: 16px; }
  .swimlane-row { margin-bottom: 8px; }
  .swimlane-row input[type=range] { width: auto; flex: 1; min-width: 120px; }
  #swimlaneCanvas { width: 100%; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; display: block; }
  #swimlaneOverview { width: 100%; height: 44px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; display: block; margin-top: 6px; cursor: crosshair; }
  .swimlane-hint { margin: 10px 0 2px; font-size: 12px; color: var(--muted); }
  .lane-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
  .lane-name { font-family: ui-monospace, monospace; font-size: 11px; padding: 3px 8px; }
  @media (max-width: 900px) {
    .mix-body { grid-template-columns: minmax(0, 1fr); }
    #mixCanvas { height: 320px; }
    .mix-list { max-height: 260px; }
  }
`

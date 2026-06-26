/**
 * Clawd on Desk Bridge for Hanako
 *
 * Forwards Hanako session lifecycle events to Clawd's local /state endpoint.
 * Uses SVG override to precisely control animation tiers based on workload.
 * Zero dependencies — Node.js stdlib only.
 */

const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');

// ── Constants ──────────────────────────────────────────────────────────────

const AGENT_ID = 'hanako';
const HOOK_SOURCE = 'clawd-hana-bridge';
const SERVER_PORTS = [23333, 23334, 23335, 23336, 23337];
const POST_TIMEOUT_MS = 250;
const NO_SERVER_COOLDOWN_MS = 2000;
// const LOG_PATH = path.join(os.homedir(), '.hanako', 'clawd-bridge-debug.log');
// function dbg(msg) {
//   const line = new Date().toISOString() + ' ' + msg + '\n';
//   try { fs.appendFileSync(LOG_PATH, line); } catch {}
// }

const TIER_HEADPHONES = 11;
const TIER_BUILDING = 21;

const SVG = {
  thinking:   'clawd-working-thinking.svg',
  typing:     'clawd-working-typing.svg',
  headphones: 'clawd-headphones-groove.svg',
  building:   'clawd-working-building.svg',
  juggling:   'clawd-working-juggling.svg',
  sweeping:   'clawd-working-sweeping.svg',
  error:      'clawd-error.svg',
  happy:      'clawd-happy.svg',
};

const STATE_EVENT = {
  idle: 'SessionStart', thinking: 'UserPromptSubmit', working: 'PreToolUse',
  error: 'PostToolUseFailure', attention: 'Stop', sweeping: 'PreCompact', juggling: 'SubagentStart',
};

// ── Port Discovery ─────────────────────────────────────────────────────────

function readRuntimePort() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.clawd', 'runtime.json'), 'utf8'));
    const p = Number(data.port);
    if (SERVER_PORTS.includes(p)) return p;
  } catch {}
  return null;
}

function portCandidates() {
  const seen = new Set(); const ports = [];
  function add(p) { if (p != null && SERVER_PORTS.includes(p) && !seen.has(p)) { seen.add(p); ports.push(p); } }
  add(readRuntimePort()); for (const p of SERVER_PORTS) add(p);
  return ports;
}

// ── HTTP ───────────────────────────────────────────────────────────────────

function postState(body) {
  const payload = JSON.stringify(body);
  for (const port of portCandidates()) {
    const req = http.request({
      hostname: '127.0.0.1', port, path: '/state', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      timeout: POST_TIMEOUT_MS,
    }, (res) => { res.resume(); });
    req.on('error', () => {});
    req.on('timeout', () => { req.destroy(); });
    req.end(payload);
    return;
  }
}

// ── Class (Hana lifecycle pattern) ────────────────────────────────────────

class ClawdBridgePlugin {
  constructor() {
    this.ctx = null;
    this._off = null;
    this._totalToolCalls = 0;
    this._activeSubagents = 0;
    this._lastKey = null;
    this._lastPushAt = 0;
  }

  async onload() {
    const ctx = this.ctx;
    if (!ctx || !ctx.bus) return;

    this._off = ctx.bus.subscribe((event, sessionPath) => {
      if (!event || typeof event !== 'object') return;
      try { this._handleEvent(event.type, event, sessionPath); }
      catch (err) { ctx.log.warn('Clawd Bridge: error', err); }
    });

    postState({
      agent_id: AGENT_ID, hook_source: HOOK_SOURCE, state: 'idle',
      event: STATE_EVENT.idle, session_id: 'hanako:startup', cwd: process.cwd(), agent_pid: process.pid,
    });

    ctx.log.info('Clawd Bridge: registered');
  }

  onunload() {
    if (this._off) { this._off(); this._off = null; }
  }

  _handleEvent(type, payload, sessionPath) {
    const sessionId = sessionPath ? path.basename(sessionPath, path.extname(sessionPath)) : 'hanako:default';
    const ae = payload && payload.assistantMessageEvent;
    // dbg(`event=${type} ae=${ae && ae.type || '-'} session=${sessionId}`);

    let state = null;
    switch (type) {
      case 'session_user_message': state = 'thinking'; break;
      case 'message_update':
        if (!ae) break;
        switch (ae.type) {
          case 'thinking_start': state = 'thinking'; break;
          case 'text_delta': state = 'working'; break;
          case 'tool_start': case 'toolcall_start': {
            const n = (ae.name || '').toLowerCase();
            this._totalToolCalls++;
            if (n.includes('subagent') || n.includes('sub_agent')) { this._activeSubagents++; state = 'juggling'; }
            else state = 'working';
            break;
          }
          case 'tool_end': case 'toolcall_end': {
            const n = (ae.name || '').toLowerCase();
            if (n.includes('subagent') || n.includes('sub_agent')) {
              this._activeSubagents = Math.max(0, this._activeSubagents - 1);
              state = this._activeSubagents > 0 ? 'juggling' : 'working';
            } else if (ae.success === false) state = 'error';
            else state = 'working';
            break;
          }
        }
        break;
      case 'session_status':
        if (payload.isStreaming === true) state = 'working';
        else if (payload.isStreaming === false) state = 'attention';
        break;
      case 'session_created': state = 'idle'; break;
      case 'session_compact': state = 'sweeping'; break;
    }
    if (!state) return;
    // dbg(`resolved state=${state}`);

    const tier = this._totalToolCalls >= TIER_BUILDING ? 'building'
               : this._totalToolCalls >= TIER_HEADPHONES ? 'headphones' : 'typing';
    const svg = state === 'thinking' ? SVG.thinking
              : state === 'error' ? SVG.error
              : state === 'attention' ? SVG.happy
              : state === 'sweeping' ? SVG.sweeping
              : state === 'juggling' ? (this._activeSubagents >= 2 ? SVG.juggling : SVG.headphones)
              : state === 'working' ? (SVG[tier] || SVG.typing)
              : null;

    const clawdSt = state === 'attention' ? 'attention' : state === 'working' ? 'working' : state;
    const event = STATE_EVENT[state] || 'SessionStart';
    const key = `${state}:${svg || 'auto'}`;
    const now = Date.now();
    if (key === this._lastKey && now - (this._lastPushAt || 0) < 500) return;
    this._lastKey = key;
    this._lastPushAt = now;

    postState({
      agent_id: AGENT_ID, hook_source: HOOK_SOURCE, state: clawdSt, event,
      session_id: sessionId, cwd: process.cwd(), agent_pid: process.pid,
      ...(svg ? { svg } : {}),
    });
  }
}

module.exports = ClawdBridgePlugin;

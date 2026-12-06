// 会话记忆（RNN 的等价实现：把状态结构化存下来，避免多轮"失忆"）
// 真实现场：这份状态就是算法侧 RNN 要维护的 hidden state；产品侧要定义"记什么、什么时候用"
import { DB, save } from './state.mjs';

export function createSession(subject, sceneId) {
  const id = 's_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  DB.sessions[id] = {
    id,
    subject,
    sceneId,
    round: 0,
    instructions: [],          // 用户提出的修改要求（按轮次累积）
    constraints: {},           // 结构化后的约束，如 {背景:'纯白', 光影:'更亮'}
    lastStyles: [],
    lastQualities: [],
    lastCombos: [],
    history: [],
    createdAt: new Date().toISOString()
  };
  save();
  return DB.sessions[id];
}

export function getSession(id) {
  return id ? DB.sessions[id] || null : null;
}

export function ensureSession(id, subject, sceneId) {
  const s = getSession(id);
  if (s) {
    s.subject = subject || s.subject;
    s.sceneId = sceneId || s.sceneId;
    return s;
  }
  return createSession(subject, sceneId);
}

export function nextRound(s, payload) {
  s.round += 1;
  s.lastStyles = payload.styles || [];
  s.lastQualities = payload.qualities || [];
  s.lastCombos = payload.combos || [];
  s.history.push({
    round: s.round,
    mode: payload.mode,
    at: new Date().toISOString(),
    styles: s.lastStyles,
    qualities: s.lastQualities
  });
  if (s.history.length > 20) s.history = s.history.slice(-20);
  save();
  return s;
}

export function addInstruction(s, text) {
  const t = String(text || '').trim();
  if (!t) return;
  s.instructions.push({ round: Math.max(1, s.round), text: t, at: new Date().toISOString() });
  if (s.instructions.length > 10) s.instructions = s.instructions.slice(-10);
  save();
}

export function memoryView(s) {
  if (!s) return null;
  return {
    sessionId: s.id,
    round: s.round,
    subject: s.subject,
    sceneId: s.sceneId,
    instructions: s.instructions.map(x => ({ round: x.round, text: x.text })),
    lastStyles: s.lastStyles,
    lastQualities: s.lastQualities,
    lastCombos: s.lastCombos.map(c => c.style + ' + ' + c.quality),
    history: s.history.map(h => ({ round: h.round, mode: h.mode, styles: h.styles, qualities: h.qualities }))
  };
}

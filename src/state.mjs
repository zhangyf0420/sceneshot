// 状态持久化：偏好池（KNN 用）+ Q 表（强化学习用）+ 会话记忆（RNN 等价物）
// 全部落盘到 data/state/state.json，重启不丢
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, STATELESS } from './config.mjs';

const DIR = path.join(DATA_DIR, 'state');
const FILE = path.join(DIR, 'state.json');

fs.mkdirSync(DIR, { recursive: true });

const empty = () => ({ profiles: [], qtable: {}, sessions: {} });

function load() {
  try {
    if (!fs.existsSync(FILE)) return empty();
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      profiles: Array.isArray(raw.profiles) ? raw.profiles : [],
      qtable: raw.qtable && typeof raw.qtable === 'object' ? raw.qtable : {},
      sessions: raw.sessions && typeof raw.sessions === 'object' ? raw.sessions : {}
    };
  } catch (e) {
    console.error('[state] 读取失败，重置：', e.message);
    return empty();
  }
}

export const DB = load();

let timer = null;
export function save() {
  if (STATELESS) return; // 无状态模式：只保留内存副本
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    try {
      fs.writeFileSync(FILE, JSON.stringify(DB, null, 2), 'utf8');
    } catch (e) {
      console.error('[state] 写入失败：', e.message);
    }
  }, 200);
}

export function resetState() {
  DB.profiles = [];
  DB.qtable = {};
  DB.sessions = {};
  save();
}

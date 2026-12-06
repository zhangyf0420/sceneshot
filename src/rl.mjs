// Q-learning（表格版 / bandit 近似）：把用户行为变成奖励，持续修正风格与质量偏好
// 学习公式：Q <- Q + alpha * (reward - Q)，alpha 随该动作被选次数衰减
import { DB, save } from './state.mjs';

export const REWARD = {
  download: 3.0,     // 终态，最强正信号
  like: 2.0,         // 明确认可
  view: 0.3,         // 弱正信号（点开大图）
  dislike: -2.0,     // 明确排斥
  regenerate: -1.0,  // 换掉这一张
  reroll: -0.6       // 全部换一批：4 组都给负反馈
};

const k = (sceneId, word) => sceneId + '|' + word;

export function qValue(sceneId, word) {
  const e = DB.qtable[k(sceneId, word)];
  return e ? e.q : 0;
}

export function learn(sceneId, word, reward) {
  if (!word) return;
  const key = k(sceneId, word);
  const e = DB.qtable[key] || (DB.qtable[key] = { n: 0, q: 0 });
  e.n += 1;
  const alpha = Math.max(0.12, 1 / (e.n + 2));
  e.q = Number((e.q + alpha * (reward - e.q)).toFixed(4));
  save();
}

export function topWords(sceneId, words, n) {
  return words
    .map(w => {
      const e = DB.qtable[k(sceneId, w)] || { n: 0, q: 0 };
      return { word: w, q: Number(e.q.toFixed(2)), n: e.n };
    })
    .sort((a, b) => b.q - a.q)
    .slice(0, n || 5);
}

export function snapshot(sceneId, styleWords, qualityWords) {
  const rows = Object.entries(DB.qtable)
    .filter(([key]) => key.startsWith(sceneId + '|'))
    .map(([key, v]) => ({ word: key.split('|')[1], q: Number(v.q.toFixed(2)), n: v.n }))
    .sort((a, b) => b.q - a.q);
  return {
    totalDecisions: rows.reduce((s, r) => s + r.n, 0),
    topPositive: rows.filter(r => r.q > 0).slice(0, 5),
    topNegative: rows.filter(r => r.q < 0).slice(-5).reverse(),
    knownWords: rows.length
  };
}

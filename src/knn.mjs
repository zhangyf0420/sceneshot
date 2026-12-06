// KNN：相似用户偏好召回
// 相似度 = 场景是否相同(0.55) + 主体文本相似度(0.45)
// 主体相似度用字符 bigram 的 Jaccard —— 不依赖任何外部 embedding，可解释、可离线跑
import { DB, save } from './state.mjs';
import { SCENES } from './scenes.mjs';

const K = 5;
const MIN_SIM = 0.25;

function bigrams(s) {
  const t = String(s || '').replace(/\s+/g, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  if (t.length === 1) set.add(t);
  return set;
}

export function subjectSim(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach(x => { if (B.has(x)) inter++; });
  return inter / (A.size + B.size - inter);
}

export function similarity(profile, sceneId, subject) {
  const sceneMatch = profile.sceneId === sceneId ? 1 : 0;
  return 0.55 * sceneMatch + 0.45 * subjectSim(profile.subject, subject);
}

// 召回：返回 [ {style, quality, score, from} ]，按得分降序
export function recall(sceneId, subject) {
  const scored = DB.profiles
    .map(p => ({ p: p, sim: similarity(p, sceneId, subject) }))
    .filter(x => x.sim >= MIN_SIM)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, K);

  const styleScore = new Map();
  const qualityScore = new Map();
  const pairs = [];

  for (const { p, sim } of scored) {
    const w = sim * (p.signal === 'download' ? 1.0 : 0.7);
    styleScore.set(p.style, (styleScore.get(p.style) || 0) + w);
    qualityScore.set(p.quality, (qualityScore.get(p.quality) || 0) + w);
    pairs.push({ style: p.style, quality: p.quality, score: Number(sim.toFixed(3)), signal: p.signal });
  }

  const norm = arr => {
    const max = Math.max(1e-6, ...arr.map(x => x[1]));
    return arr.map(x => ({ word: x[0], score: Number((x[1] / max).toFixed(3)), raw: x[1] }));
  };

  return {
    neighbors: scored.map(x => ({
      subject: x.p.subject,
      sceneId: x.p.sceneId,
      sim: Number(x.sim.toFixed(3)),
      style: x.p.style,
      quality: x.p.quality,
      signal: x.p.signal
    })),
    styles: norm([...styleScore]).sort((a, b) => b.score - a.score),
    qualities: norm([...qualityScore]).sort((a, b) => b.score - a.score),
    pairs: pairs.sort((a, b) => b.score - a.score),
    poolSize: DB.profiles.length
  };
}

// 记录一个"认可"事件（点赞 / 下载）→ 进入偏好池，供后续召回
export function recordPreference(sceneId, subject, style, quality, signal) {
  if (!style || !quality) return;
  const dup = DB.profiles.find(
    p => p.sceneId === sceneId && p.subject === subject && p.style === style && p.quality === quality
  );
  if (dup) {
    dup.signal = signal === 'download' ? 'download' : dup.signal;
    dup.hits = (dup.hits || 1) + 1;
  } else {
    DB.profiles.push({
      sceneId,
      subject,
      style,
      quality,
      signal: signal || 'like',
      hits: 1,
      at: new Date().toISOString()
    });
  }
  save();
}

// 首次运行灌入种子偏好池（模拟历史用户），让 KNN 第二轮就有东西可召回
export function seedIfEmpty() {
  if (DB.profiles.length > 0) return false;
  let n = 0;
  for (const s of SCENES) {
    const picks = [
      [s.styleWords[1], s.qualityWords[0]],
      [s.styleWords[2], s.qualityWords[1]],
      [s.styleWords[3], s.qualityWords[0]],
      [s.styleWords[5], s.qualityWords[3]]
    ];
    const subjects = [s.example, s.example.replace('白色', ''), s.example];
    picks.forEach(([style, quality], i) => {
      DB.profiles.push({
        sceneId: s.id,
        subject: subjects[i % subjects.length],
        style: style,
        quality: quality,
        signal: i % 2 === 0 ? 'download' : 'like',
        hits: 1 + i,
        at: new Date().toISOString(),
        seed: true
      });
      n++;
    });
  }
  save();
  return n > 0;
}

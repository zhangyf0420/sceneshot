// 抽词策略：随机（探索） / KNN 召回（利用） / Q 值（利用）
// epsilon-greedy：首轮必然探索；后续 25% 概率纯随机探索，75% 走"召回 + Q 值"
import { recall } from './knn.mjs';
import { qValue } from './rl.mjs';

const EPSILON_EXPLORE = 0.25;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function normalizeQ(words, sceneId) {
  const vals = words.map(w => qValue(sceneId, w));
  const min = Math.min(0, ...vals);
  const max = Math.max(1e-6, ...vals);
  return words.map((w, i) => ({
    word: w,
    q: Number(vals[i].toFixed(3)),
    norm: (vals[i] - min) / (max - min || 1)
  }));
}

export function pickWords(scene, subject, session, mode) {
  const isFirst = mode === 'initial' || !session || session.round === 0;
  const explore = isFirst || Math.random() < EPSILON_EXPLORE;

  const knn = recall(scene.id, subject);
  const stylesQ = normalizeQ(scene.styleWords, scene.id);
  const qualityQ = normalizeQ(scene.qualityWords, scene.id);

  const knnStyleMap = new Map(knn.styles.map(x => [x.word, x.score]));
  const knnQualityMap = new Map(knn.qualities.map(x => [x.word, x.score]));

  // 综合打分：0.6 KNN + 0.4 Q
  const styleRanked = stylesQ
    .map(x => ({
      word: x.word,
      q: x.q,
      knn: Number((knnStyleMap.get(x.word) || 0).toFixed(3)),
      score: Number((0.6 * (knnStyleMap.get(x.word) || 0) + 0.4 * x.norm).toFixed(4))
    }))
    .sort((a, b) => b.score - a.score);

  const qualityRanked = qualityQ
    .map(x => ({
      word: x.word,
      q: x.q,
      knn: Number((knnQualityMap.get(x.word) || 0).toFixed(3)),
      score: Number((0.6 * (knnQualityMap.get(x.word) || 0) + 0.4 * x.norm).toFixed(4))
    }))
    .sort((a, b) => b.score - a.score);

  let styles;
  let qualities;

  if (explore) {
    styles = shuffle(scene.styleWords).slice(0, 2);
    qualities = shuffle(scene.qualityWords).slice(0, 2);
  } else {
    // 取 top3 里再抖一次，避免每次都是同一对（"换一批"必须真的换）
    const topS = styleRanked.slice(0, 3).map(x => x.word);
    const topQ = qualityRanked.slice(0, 3).map(x => x.word);
    styles = shuffle(topS).slice(0, 2);
    qualities = shuffle(topQ).slice(0, 2);
  }

  // 和上一轮完全重合就往后退一位
  if (session && session.lastStyles && styles.join() === session.lastStyles.join()) {
    const alt = styleRanked.map(x => x.word).find(w => !styles.includes(w));
    if (alt) styles[1] = alt;
  }

  const combos = [
    { style: styles[0], quality: qualities[0] },
    { style: styles[0], quality: qualities[1] },
    { style: styles[1], quality: qualities[0] },
    { style: styles[1], quality: qualities[1] }
  ];

  return {
    combos,
    styles,
    qualities,
    insight: {
      mode: explore ? 'explore' : 'exploit',
      epsilon: EPSILON_EXPLORE,
      knnPool: knn.poolSize,
      neighbors: knn.neighbors.slice(0, 3),
      styleRank: styleRanked.slice(0, 3),
      qualityRank: qualityRanked.slice(0, 3),
      rationale: explore
        ? '随机探索（epsilon=' + EPSILON_EXPLORE + '）：给系统留出发现新偏好的机会'
        : 'KNN 召回 ' + knn.neighbors.length + ' 个相似偏好 + Q 值排序：同类用户认可的风格优先'
    }
  };
}

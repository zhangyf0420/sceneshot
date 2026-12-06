// 2×2 抽词 + 扩写模板
// 关键设计：
// 1) 每个场景随机抽 2 个风格词 + 2 个质量词，交叉组合成 4 组 → 4 张图
// 2) 4 组互不相同，保证用户能"比较"，才有偏好信号
// 3) LLM 一次调用返回 4 条（共享系统提示，比调 4 次省 60%+ token）

export function pickTwo(arr, rnd) {
  const r = rnd || Math.random;
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return [a[0], a[1]];
}

// 2 风格 × 2 质量 = 4 组交叉组合
export function buildCombos(scene, rnd) {
  const [s1, s2] = pickTwo(scene.styleWords, rnd);
  const [q1, q2] = pickTwo(scene.qualityWords, rnd);
  return [
    { style: s1, quality: q1 },
    { style: s1, quality: q2 },
    { style: s2, quality: q1 },
    { style: s2, quality: q2 }
  ];
}

export const SYSTEM_PROMPT = [
  '你是资深电商视觉提示词工程师，服务于淘宝/拼多多/跨境独立站的中小商家。',
  '任务：把一组结构化要素，扩写成 4 条用于文生图模型的专业提示词。',
  '',
  '硬性要求：',
  '1) 保留主体与场景的业务含义，绝对不要发明不存在的元素（防幻觉）；',
  '2) 每条都要写清构图、光影、背景、材质、镜头；',
  '3) 风格词与质量词要自然融入句子，不要生硬罗列；',
  '4) 中文输出，每条不超过 120 字；',
  '5) 4 条之间要有明显可见的差异（风格/质量差异必须体现出来）；',
  '6) 只输出 JSON，不要任何解释、不要 markdown 代码块。',
  '',
  '输出格式（严格）：',
  '{"prompts":["...","...","...","..."]}'
].join('\n');

export function buildUserPrompt(subject, scene, combos, instructions) {
  const lines = [];
  lines.push('主体：' + subject);
  lines.push('场景：' + scene.level1 + ' / ' + scene.level2);
  if (instructions && instructions.length) {
    lines.push('');
    lines.push('【用户之前提过的修改要求，本轮必须继续生效，不要改回去】');
    instructions.forEach((t, i) => lines.push((i + 1) + '. ' + t));
  }
  lines.push('');
  lines.push('请按顺序生成 4 条提示词，每条的风格词与质量词如下：');
  combos.forEach((c, i) => {
    lines.push((i + 1) + '. 风格词：' + c.style + '；质量词：' + c.quality);
  });
  lines.push('');
  lines.push('注意：第 1 条与第 2 条只在质量词上不同；第 1 条与第 3 条只在风格词上不同。请让这种差异在画面描述上明确可辨。');
  return lines.join('\n');
}

// 纯本地兜底：不调 LLM 也能拼出可用的提示词（Mock 模式 / LLM 失败降级）
export function localExpand(subject, scene, combo) {
  return [
    subject,
    scene.level2,
    combo.style,
    '光影柔和均匀',
    '构图规整主体居中',
    combo.quality
  ].join('，');
}

// 负面提示词：默认带上，提升下限（灰度报告里用户呼声最高的功能）
export const NEGATIVE_PROMPT =
  'blurry, low quality, watermark, text, logo, deformed, extra limbs, oversaturated, cluttered background, low resolution';

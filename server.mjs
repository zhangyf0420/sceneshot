// 场景出图 · 电商文生图工作台（本地 demo）
// 零依赖：只用 Node 内置模块。Node >= 18
// 三大算法都在这一层：KNN(src/knn.mjs) / 记忆(src/session.mjs) / 强化学习(src/rl.mjs)
import dns from 'node:dns';

// 部分网络环境下 IPv6 无出口，走 AAAA 记录会连接超时；优先解析 IPv4
try { dns.setDefaultResultOrder('ipv4first'); } catch (e) { /* 低版本 Node 忽略 */ }

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CFG, ROOT, IMG_DIR, PRICE, useMockLLM, useMockImage, imageProviderName } from './src/config.mjs';
import { getScene, sceneTree } from './src/scenes.mjs';
import { pickWords } from './src/picker.mjs';
import { expandWithLLM, expandRefine } from './src/providers/llm.mjs';
import { generateImage } from './src/providers/image.mjs';
import { ensureSession, getSession, nextRound, addInstruction, memoryView } from './src/session.mjs';
import { recall, recordPreference, seedIfEmpty } from './src/knn.mjs';
import { learn, snapshot, REWARD } from './src/rl.mjs';
import { DB, resetState } from './src/state.mjs';

const PUBLIC = path.join(ROOT, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > (limit || 1048576)) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('JSON 解析失败'));
      }
    });
    req.on('error', reject);
  });
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, buf) => {
    if (err) return sendJson(res, 404, { error: '文件不存在' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache'
    });
    res.end(buf);
  });
}

// 每日生成总量上限：公开链接 + 真实 key 的必要保险丝
// 0 或负数 = 不限制
const DAILY_LIMIT = Number(process.env.DAILY_GENERATE_LIMIT || 0);
const quota = { day: '', used: 0 };

function quotaExceeded() {
  if (!(DAILY_LIMIT > 0)) return false;
  const today = new Date().toISOString().slice(0, 10);
  if (quota.day !== today) {
    quota.day = today;
    quota.used = 0;
  }
  return quota.used >= DAILY_LIMIT;
}

function quotaConsume() {
  if (DAILY_LIMIT > 0) quota.used += 1;
}

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 60;
}

function estimateCost(usage, imageCount) {
  const u = usage || { input: 0, output: 0 };
  const llm = (u.input / 1e6) * PRICE.inputPerM + (u.output / 1e6) * PRICE.outputPerM;
  const img = imageCount * PRICE.imagePerImage;
  return {
    llm: Number(llm.toFixed(5)),
    image: Number(img.toFixed(4)),
    total: Number((llm + img).toFixed(5)),
    imageUnit: PRICE.imagePerImage
  };
}

// ---------------- 生成 ----------------
async function handleGenerate(req, res, ip) {
  if (rateLimited(ip)) return sendJson(res, 429, { error: '请求太频繁，请稍后再试' });

  if (quotaExceeded()) {
    return sendJson(res, 429, {
      error: '今天的演示额度已用完（每日上限 ' + DAILY_LIMIT + ' 次），明天会自动恢复',
      quota: { limit: DAILY_LIMIT, used: quota.used }
    });
  }

  const body = await readBody(req);
  const subject = String(body.subject || '').trim();
  const sceneId = String(body.sceneId || '').trim();
  const mode = ['initial', 'reroll'].includes(body.mode) ? body.mode : null;

  if (!subject) return sendJson(res, 400, { error: '请填写商品主体' });
  if (subject.length > 60) return sendJson(res, 400, { error: '主体描述请控制在 60 字以内' });
  if (!sceneId) return sendJson(res, 400, { error: '请选择图片场景' });

  const scene = getScene(sceneId);
  if (!scene) return sendJson(res, 400, { error: '场景不存在' });

  const t0 = Date.now();
  const sess = ensureSession(body.sessionId, subject, sceneId);
  const realMode = mode || (sess.round === 0 ? 'initial' : 'reroll');

  // ① 抽词：首轮探索；后续 KNN 召回 + Q 值排序（epsilon-greedy 保留探索）
  const pick = pickWords(scene, subject, sess, realMode);

  // ② 扩写：把"用户之前提过的修改要求"带上（记忆对生成结果的约束）
  const instructions = sess.instructions.map(x => x.text);
  const expanded = await expandWithLLM(subject, scene, pick.combos, instructions);

  // ③ 出图
  const results = await Promise.all(expanded.prompts.map((p, i) => generateImage(p, i)));

  const images = results.map((r, i) => ({
    index: i,
    url: r.url,
    error: r.error,
    style: pick.combos[i].style,
    quality: pick.combos[i].quality,
    prompt: expanded.prompts[i],
    model: r.source,
    ms: r.ms
  }));

  // ④ 记一轮
  nextRound(sess, {
    mode: realMode,
    styles: pick.styles,
    qualities: pick.qualities,
    combos: pick.combos
  });

  const okCount = images.filter(x => x.url).length;
  if (okCount > 0) quotaConsume();

  sendJson(res, 200, {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    subject,
    scene: { id: scene.id, level1: scene.level1, level2: scene.level2 },
    round: sess.round,
    mode: realMode,
    images,
    insight: pick.insight,
    memory: memoryView(sess),
    meta: {
      mockLLM: useMockLLM(),
      mockImage: useMockImage(),
      llmSource: expanded.source,
      llmNote: expanded.note,
      llmMs: expanded.ms,
      usage: expanded.usage,
      okCount,
      cost: estimateCost(expanded.usage, okCount),
      totalMs: Date.now() - t0
    }
  });
}

// ---------------- 多轮修改（记忆 + 只改指定部分）----------------
async function handleRefine(req, res, ip) {
  if (rateLimited(ip)) return sendJson(res, 429, { error: '请求太频繁，请稍后再试' });

  const body = await readBody(req);
  const instruction = String(body.instruction || '').trim();
  const index = Number(body.index || 0);
  const sceneId = String(body.sceneId || '').trim();
  const subject = String(body.subject || '').trim();
  const style = String(body.style || '').trim();
  const quality = String(body.quality || '').trim();
  const prevPrompt = String(body.prevPrompt || '').trim();

  if (!instruction) return sendJson(res, 400, { error: '请填写修改要求' });
  if (instruction.length > 120) return sendJson(res, 400, { error: '修改要求请控制在 120 字以内' });

  const scene = getScene(sceneId);
  if (!scene) return sendJson(res, 400, { error: '场景不存在' });

  const sess = ensureSession(body.sessionId, subject, sceneId);
  const historyBefore = sess.instructions.map(x => x.text);
  addInstruction(sess, instruction);

  const t0 = Date.now();
  const expanded = await expandRefine(subject, scene, { style, quality }, prevPrompt, historyBefore, instruction);
  const img = await generateImage(expanded.prompts[0], index % 4);

  // 用户愿意在同一张上继续微调 → 风格方向是接近的，给弱正信号
  learn(scene.id, style, 0.5);

  sendJson(res, 200, {
    index,
    image: {
      index,
      url: img.url,
      error: img.error,
      style,
      quality,
      prompt: expanded.prompts[0],
      model: img.source,
      ms: img.ms
    },
    memory: memoryView(sess),
    meta: {
      llmSource: expanded.source,
      llmNote: expanded.note,
      usage: expanded.usage,
      ms: Date.now() - t0
    }
  });
}

// ---------------- 反馈（强化学习的奖励信号）----------------
async function handleFeedback(req, res, ip) {
  if (rateLimited(ip)) return sendJson(res, 429, { error: '请求太频繁，请稍后再试' });

  const body = await readBody(req);
  const action = String(body.action || '');
  const sceneId = String(body.sceneId || '');
  const subject = String(body.subject || '');
  const pairs = Array.isArray(body.pairs) ? body.pairs : [];

  const scene = getScene(sceneId);
  if (!scene) return sendJson(res, 400, { error: '场景不存在' });
  if (!REWARD.hasOwnProperty(action)) return sendJson(res, 400, { error: '未知的反馈类型' });

  const reward = REWARD[action];

  for (const p of pairs) {
    const style = String(p.style || '');
    const quality = String(p.quality || '');
    if (!style) continue;
    learn(scene.id, style, reward);
    if (quality) learn(scene.id, quality, reward * 0.5);
    // 正向且强 → 进入偏好池，供 KNN 召回
    if (action === 'like' || action === 'download') {
      recordPreference(scene.id, subject, style, quality, action);
    }
  }

  sendJson(res, 200, {
    ok: true,
    action,
    reward,
    weights: snapshot(scene.id, scene.styleWords, scene.qualityWords)
  });
}

// ---------------- 查询 ----------------
function handleSessionQuery(res, url) {
  const id = url.searchParams.get('id');
  const s = getSession(id);
  if (!s) return sendJson(res, 404, { error: '会话不存在' });
  sendJson(res, 200, { memory: memoryView(s) });
}

function handleInsight(res, url) {
  const sceneId = url.searchParams.get('sceneId');
  const subject = url.searchParams.get('subject') || '';
  const scene = getScene(sceneId);
  if (!scene) return sendJson(res, 400, { error: '场景不存在' });
  const knn = recall(scene.id, subject);
  sendJson(res, 200, {
    knn: {
      poolSize: knn.poolSize,
      neighbors: knn.neighbors,
      styles: knn.styles.slice(0, 5),
      qualities: knn.qualities.slice(0, 5)
    },
    rl: snapshot(scene.id, scene.styleWords, scene.qualityWords)
  });
}

export async function handle(req, res) {
  const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const pathname = decodeURIComponent(url.pathname);

  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        node: process.version,
        mockLLM: useMockLLM(),
        mockImage: useMockImage(),
        llmModel: useMockLLM() ? 'mock' : CFG.deepseekModel,
        imageModel: imageProviderName(),
        price: PRICE,
        algorithms: {
          knn: { enabled: true, profiles: DB.profiles.length, pool: 'K=5, 场景0.55 + 主体文本0.45' },
          memory: { enabled: true, sessions: Object.keys(DB.sessions).length },
          rl: { enabled: true, qEntries: Object.keys(DB.qtable).length, epsilon: 0.25 }
        }
      });
    }

    if (pathname === '/api/scenes') return sendJson(res, 200, { tree: sceneTree() });
    if (pathname === '/api/session') return handleSessionQuery(res, url);
    if (pathname === '/api/insight') return handleInsight(res, url);

    if (pathname === '/api/generate' && req.method === 'POST') return await handleGenerate(req, res, ip);
    if (pathname === '/api/refine' && req.method === 'POST') return await handleRefine(req, res, ip);
    if (pathname === '/api/feedback' && req.method === 'POST') return await handleFeedback(req, res, ip);
    if (pathname === '/api/reset' && req.method === 'POST') {
      resetState();
      return sendJson(res, 200, { ok: true, message: '偏好池与 Q 表已清空' });
    }

    if (pathname.startsWith('/generated/')) {
      return serveFile(res, path.join(IMG_DIR, path.basename(pathname)));
    }

    let rel = pathname === '/' ? '/index.html' : pathname;
    const abs = path.join(PUBLIC, path.normalize(rel));
    if (!abs.startsWith(PUBLIC)) return sendJson(res, 403, { error: '禁止访问' });
    if (!fs.existsSync(abs)) return sendJson(res, 404, { error: '页面不存在' });
    return serveFile(res, abs);
  } catch (e) {
    return sendJson(res, 500, { error: String((e && e.message) || e) });
  }
}

const seeded = seedIfEmpty();

export const server = http.createServer(handle);

// 只有直接运行 node server.mjs 时才监听端口（在 Vercel 上由 api/index.js 调用 handle）
const isDirectRun = typeof process.argv[1] === 'string' && process.argv[1].endsWith('server.mjs');

if (isDirectRun) server.listen(CFG.port, CFG.host, () => {
  const line = '='.repeat(62);
  console.log(line);
  console.log('场景出图 · 电商文生图工作台（本地 demo）');
  console.log('地址:  http://' + CFG.host + ':' + CFG.port);
  console.log('LLM:   ' + (useMockLLM() ? 'MOCK（未配置 DEEPSEEK_API_KEY）' : CFG.deepseekModel));
  console.log('出图:  ' + (useMockImage() ? 'MOCK（未配置 ZHIPU_API_KEY）' : imageProviderName()));
  console.log('算法:  KNN 偏好池 ' + DB.profiles.length + ' 条' + (seeded ? '（已灌入种子）' : '') +
    ' | Q 表 ' + Object.keys(DB.qtable).length + ' 条');
  console.log(line);
});

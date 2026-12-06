// 图像：智谱 CogView（默认 cogview-3-flash，免费）
// Mock 模式下生成本地 SVG 占位图，保证没有 key 也能完整跑通链路
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CFG, IMG_DIR, STATELESS, useMockImage } from '../config.mjs';

fs.mkdirSync(IMG_DIR, { recursive: true });

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function wrap(text, perLine, maxLines) {
  const t = String(text || '');
  const lines = [];
  for (let i = 0; i < t.length && lines.length < maxLines; i += perLine) {
    lines.push(t.slice(i, i + perLine));
  }
  return lines;
}

const HUES = [210, 20, 150, 280];

function makeMockSvg(prompt, index) {
  const hue = HUES[index % HUES.length];
  const w = 1024, h = 1024;
  const lines = wrap(prompt, 22, 6);
  const textEls = lines.map((ln, i) =>
    '<text x="72" y="' + (620 + i * 46) + '" font-size="30" fill="rgba(255,255,255,0.94)" font-family="Microsoft YaHei, PingFang SC, sans-serif">' + esc(ln) + '</text>'
  ).join('');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">',
    '<defs>',
    '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0%" stop-color="hsl(' + hue + ',62%,58%)"/>',
    '<stop offset="100%" stop-color="hsl(' + ((hue + 55) % 360) + ',68%,38%)"/>',
    '</linearGradient>',
    '</defs>',
    '<rect width="' + w + '" height="' + h + '" fill="url(#g)"/>',
    '<circle cx="820" cy="190" r="150" fill="rgba(255,255,255,0.10)"/>',
    '<circle cx="160" cy="880" r="220" fill="rgba(255,255,255,0.07)"/>',
    '<text x="72" y="140" font-size="26" fill="rgba(255,255,255,0.75)" font-family="Microsoft YaHei, sans-serif" letter-spacing="4">MOCK 占位图 / 未接入生图 API</text>',
    '<text x="72" y="300" font-size="150" font-weight="700" fill="rgba(255,255,255,0.92)" font-family="Microsoft YaHei, sans-serif">#' + (index + 1) + '</text>',
    '<rect x="60" y="586" width="904" height="' + (lines.length * 46 + 40) + '" rx="18" fill="rgba(0,0,0,0.22)"/>',
    textEls,
    '<text x="72" y="960" font-size="24" fill="rgba(255,255,255,0.70)" font-family="Microsoft YaHei, sans-serif">配置 ZHIPU_API_KEY 后换成真实生成结果</text>',
    '</svg>'
  ].join('');
}

const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };

async function saveBuffer(buf, ext) {
  if (STATELESS) {
    return 'data:' + (MIME_BY_EXT[ext] || 'image/png') + ';base64,' + buf.toString('base64');
  }
  const name = crypto.randomUUID() + '.' + ext;
  const p = path.join(IMG_DIR, name);
  await fs.promises.writeFile(p, buf);
  return '/generated/' + name;
}

async function saveSvg(svg) {
  return saveBuffer(Buffer.from(svg, 'utf8'), 'svg');
}

// 按魔数判断真实格式：智谱返回的 Content-Type 不可靠（曾把 JPEG 标成 image/png）
function extFromBuffer(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 12 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'webp';
  return null;
}

async function downloadToLocal(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('下载图片失败 HTTP ' + res.status);
  const ct = res.headers.get('content-type') || '';
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = extFromBuffer(buf) || (ct.includes('jpeg') ? 'jpg' : ct.includes('webp') ? 'webp' : 'png');
  return saveBuffer(buf, ext);
}

// 免注册兜底：pollinations.ai（免费、无需 key，国内网络可能不稳）
async function pollinations(prompt) {
  const seed = Math.floor(Math.random() * 1e9);
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) +
    '?width=1024&height=1024&nologo=true&seed=' + seed;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const ct = res.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) throw new Error('返回不是图片: ' + ct);
    const ab = await res.arrayBuffer();
    return await saveBuffer(Buffer.from(ab), ct.includes('jpeg') ? 'jpg' : 'png');
  } finally {
    clearTimeout(timer);
  }
}

// 并发闸门：智谱免费模型有速率限制，4 张并行会触发 429
// 默认并发 2，可用 IMAGE_CONCURRENCY 调整
function createLimiter(n) {
  let active = 0;
  const queue = [];
  function next() {
    if (active >= n || queue.length === 0) return;
    const job = queue.shift();
    active++;
    job.fn()
      .then(job.resolve, job.reject)
      .finally(function () { active--; next(); });
  }
  return function (fn) {
    return new Promise(function (resolve, reject) {
      queue.push({ fn: fn, resolve: resolve, reject: reject });
      next();
    });
  };
}

const CONCURRENCY = Math.max(1, Number(process.env.IMAGE_CONCURRENCY || 2));
const limit = createLimiter(CONCURRENCY);

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

// 429 / 5xx 退避重试
async function withRetry(fn, attempts, label) {
  let last;
  const n = attempts || 3;
  for (let i = 0; i < n; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const msg = String(e.message || e);
      const retryable = /(^|\s)429/.test(msg) || /(^|\s)5\d\d/.test(msg) || /aborted|timeout|network/i.test(msg);
      if (!retryable) break;
      if (i < n - 1) await sleep(1200 * (i + 1));
    }
  }
  const msg2 = String((last && last.message) || last);
  if (/429/.test(msg2)) throw new Error('请求被限流（429），已重试 ' + n + ' 次：' + msg2);
  throw last;
}

export function generateImage(prompt, index) {
  return limit(function () { return generateImageInner(prompt, index); });
}

async function generateImageInner(prompt, index) {
  const t0 = Date.now();

  if (CFG.imageProvider === 'pollinations' && CFG.mock !== 'on') {
    try {
      const url = await pollinations(prompt);
      return { url, source: 'pollinations', ms: Date.now() - t0, error: null };
    } catch (e) {
      return { url: null, source: 'pollinations', ms: Date.now() - t0, error: String(e.message || e) };
    }
  }

  if (useMockImage()) {
    const url = await saveSvg(makeMockSvg(prompt, index));
    return { url, source: 'mock', ms: Date.now() - t0, error: null };
  }

  try {
    const body = {
      model: CFG.imageModel,
      prompt: prompt.slice(0, 1000),
      size: CFG.imageSize,
      n: 1
    };
    const json = await withRetry(async function () {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90000);
      try {
        const res = await fetch(CFG.zhipuBase + '/images/generations', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + CFG.zhipuKey
          },
          body: JSON.stringify(body),
          signal: ctrl.signal
        });
        const text = await res.text();
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 300));
        return JSON.parse(text);
      } finally {
        clearTimeout(timer);
      }
    }, 3);

    const item = json && json.data && json.data[0];
    if (!item) throw new Error('返回里没有 data[0]');

    let url;
    if (item.url) {
      url = await downloadToLocal(item.url);
    } else if (item.b64_json) {
      url = await saveBuffer(Buffer.from(item.b64_json, 'base64'), 'png');
    } else {
      throw new Error('返回里既无 url 也无 b64_json');
    }
    return { url, source: CFG.imageModel, ms: Date.now() - t0, error: null };
  } catch (e) {
    return { url: null, source: CFG.imageModel, ms: Date.now() - t0, error: String(e.message || e) };
  }
}

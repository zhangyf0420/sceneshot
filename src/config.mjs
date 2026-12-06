// 配置：从 .env 读取（自己解析，不依赖 dotenv）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

// Serverless（Vercel）没有持久磁盘：状态只放内存，图片以 data URL 内联返回
export const STATELESS = process.env.STATELESS === '1' || !!process.env.VERCEL;

export const DATA_DIR = STATELESS
  ? path.join(process.env.TMPDIR || '/tmp', 'sceneshot')
  : path.join(ROOT, 'data');
export const IMG_DIR = path.join(DATA_DIR, 'images');

function readEnvFile() {
  const p = path.join(ROOT, '.env');
  if (!fs.existsSync(p)) return;
  const text = fs.readFileSync(p, 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

readEnvFile();

export const CFG = {
  port: Number(process.env.PORT || 3000),
  // 云端（Render / Railway 等）必须监听 0.0.0.0，本地默认只监听本机
  host: process.env.HOST ||
    ((process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === 'production') ? '0.0.0.0' : '127.0.0.1'),

  deepseekKey: process.env.DEEPSEEK_API_KEY || '',
  deepseekBase: (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
  deepseekModel: process.env.DEEPSEEK_MODEL || 'deepseek-chat',

  zhipuKey: process.env.ZHIPU_API_KEY || '',
  zhipuBase: (process.env.ZHIPU_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, ''),
  imageModel: process.env.ZHIPU_IMAGE_MODEL || 'cogview-3-flash',
  imageSize: process.env.IMAGE_SIZE || '1024x1024',
  // auto=有智谱 key 走智谱，否则 Mock；也可强制 zhipu / pollinations / mock
  imageProvider: (process.env.IMAGE_PROVIDER || 'auto').toLowerCase(),

  // auto = 有 key 就真调，没 key 就 mock
  mock: (process.env.MOCK || 'auto').toLowerCase()
};

// 成本估算单价（用于 UI 展示，非精确计费；以官网为准）
const IMAGE_PRICE_TABLE = {
  'cogview-3-flash': 0,
  'cogview-3': 0.1,
  'cogview-4': 0.1,
  'cogview-4-250304': 0.1,
  'glm-image': 0.1
};

export const PRICE = {
  inputPerM: Number(process.env.PRICE_INPUT_PER_M || 1),   // 元 / 百万 input token
  outputPerM: Number(process.env.PRICE_OUTPUT_PER_M || 2), // 元 / 百万 output token
  imagePerImage: Number(process.env.PRICE_IMAGE || IMAGE_PRICE_TABLE[CFG.imageModel] || 0)
};

export function useMockLLM() {
  return CFG.mock === 'on' || (CFG.mock === 'auto' && !CFG.deepseekKey);
}
export function useMockImage() {
  if (CFG.mock === 'on') return true;
  if (CFG.imageProvider === 'mock') return true;
  if (CFG.imageProvider === 'pollinations') return false;
  if (CFG.mock === 'auto' && !CFG.zhipuKey) return true;
  return false;
}

export function imageProviderName() {
  if (useMockImage()) return 'mock';
  if (CFG.imageProvider === 'pollinations') return 'pollinations';
  return CFG.imageModel;
}

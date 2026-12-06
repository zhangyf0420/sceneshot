// LLM：DeepSeek（OpenAI 兼容接口），把结构化要素扩写成提示词
import { CFG, useMockLLM } from '../config.mjs';
import { SYSTEM_PROMPT, buildUserPrompt, localExpand } from '../prompt.mjs';

const TICK = String.fromCharCode(96);
const FENCE = TICK + TICK + TICK;

function stripFence(t) {
  let s = String(t || '').trim();
  if (s.indexOf(FENCE) === 0) {
    s = s.replace(new RegExp('^' + FENCE + '[a-zA-Z]*\\s*'), '').replace(new RegExp(FENCE + '\\s*$'), '').trim();
  }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  return s;
}

async function callDeepSeek(messages, maxTokens) {
  const body = {
    model: CFG.deepseekModel,
    messages,
    temperature: 0.8,
    max_tokens: maxTokens || 900,
    response_format: { type: 'json_object' }
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(CFG.deepseekBase + '/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + CFG.deepseekKey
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
}

// 一次调用出 4 条：共享系统提示，比调 4 次省 60%+ token
export async function expandWithLLM(subject, scene, combos, instructions) {
  const t0 = Date.now();

  if (useMockLLM()) {
    return {
      prompts: combos.map(c => localExpand(subject, scene, c)),
      source: 'mock',
      usage: { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: '未配置 DEEPSEEK_API_KEY，使用本地模板拼装'
    };
  }

  let json;
  try {
    json = await callDeepSeek([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(subject, scene, combos, instructions) }
    ], 900);
  } catch (e) {
    return {
      prompts: combos.map(c => localExpand(subject, scene, c)),
      source: 'local-fallback',
      usage: { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: 'LLM 调用失败，已降级为本地拼接：' + e.message
    };
  }

  const content = (json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '';
  let prompts = [];
  try {
    const parsed = JSON.parse(stripFence(content));
    prompts = Array.isArray(parsed) ? parsed : parsed.prompts;
    if (!Array.isArray(prompts) || prompts.length < 4) throw new Error('prompts 不是 4 条数组');
    prompts = prompts.slice(0, 4).map(String);
  } catch (e) {
    return {
      prompts: combos.map(c => localExpand(subject, scene, c)),
      source: 'local-fallback',
      usage: (json && json.usage) || { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: 'LLM 返回无法解析，已降级为本地拼接：' + e.message
    };
  }

  return {
    prompts,
    source: 'deepseek',
    usage: {
      input: (json && json.usage && json.usage.prompt_tokens) || 0,
      output: (json && json.usage && json.usage.completion_tokens) || 0
    },
    ms: Date.now() - t0,
    note: null
  };
}

// 单张重生成：只扩写 1 条，成本更低
export async function expandSingle(subject, scene, combo) {
  const t0 = Date.now();

  if (useMockLLM()) {
    return {
      prompts: [localExpand(subject, scene, combo)],
      source: 'mock',
      usage: { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: '未配置 DEEPSEEK_API_KEY，使用本地模板拼装'
    };
  }

  const userText = [
    '主体：' + subject,
    '场景：' + scene.level1 + ' / ' + scene.level2,
    '风格词：' + combo.style,
    '质量词：' + combo.quality,
    '',
    '请只生成 1 条提示词。要求：保留主体与场景含义，不发明不存在的元素；写清构图、光影、背景、材质、镜头；风格词与质量词自然融入；中文，不超过 120 字。',
    '只输出 JSON：{"prompt":"..."}'
  ].join('\n');

  let json;
  try {
    json = await callDeepSeek([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userText }
    ], 400);
  } catch (e) {
    return {
      prompts: [localExpand(subject, scene, combo)],
      source: 'local-fallback',
      usage: { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: 'LLM 调用失败，已降级为本地拼接：' + e.message
    };
  }

  const content = (json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '';
  let prompt;
  try {
    const parsed = JSON.parse(stripFence(content));
    prompt = parsed && (parsed.prompt || (Array.isArray(parsed.prompts) && parsed.prompts[0]));
    if (!prompt) throw new Error('没有 prompt 字段');
  } catch (e) {
    return {
      prompts: [localExpand(subject, scene, combo)],
      source: 'local-fallback',
      usage: (json && json.usage) || { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: 'LLM 返回无法解析，已降级为本地拼接：' + e.message
    };
  }

  return {
    prompts: [String(prompt)],
    source: 'deepseek',
    usage: {
      input: (json && json.usage && json.usage.prompt_tokens) || 0,
      output: (json && json.usage && json.usage.completion_tokens) || 0
    },
    ms: Date.now() - t0,
    note: null
  };
}

// 多轮修改：叠加历史指令 + 本次指令，只改用户要求的部分（RNN 记忆的产品化落地）
export async function expandRefine(subject, scene, combo, prevPrompt, instructions, instruction) {
  const t0 = Date.now();
  const history = (instructions || []).map((x, i) => (i + 1) + '. ' + x).join('\n') || '（暂无）';

  if (useMockLLM()) {
    return {
      prompts: [localExpand(subject, scene, combo) + '（已应用：' + instruction + '）'],
      source: 'mock',
      usage: { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: '未配置 DEEPSEEK_API_KEY，使用本地模板拼装'
    };
  }

  const userText = [
    '【必须保留】主体：' + subject,
    '【必须保留】场景：' + scene.level1 + ' / ' + scene.level2,
    '【保留】风格词：' + combo.style + '；质量词：' + combo.quality,
    '',
    '【上一版提示词】' + (prevPrompt || '（无）'),
    '',
    '【用户之前提过的修改要求】',
    history,
    '',
    '【本次修改要求】' + instruction,
    '',
    '请输出修改后的 1 条提示词。规则：',
    '1) 绝对不要丢掉主体和场景，也不要把它换成别的东西；',
    '2) 只修改用户本次要求的部分，其余描述尽量沿用上一版；',
    '3) 之前提过的修改要求要继续生效，不能因为这次修改又被改回去；',
    '4) 中文，不超过 120 字；只输出 JSON：{"prompt":"..."}'
  ].join('\n');

  let json;
  try {
    json = await callDeepSeek([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userText }
    ], 400);
  } catch (e) {
    return {
      prompts: [prevPrompt || localExpand(subject, scene, combo)],
      source: 'local-fallback',
      usage: { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: 'LLM 调用失败，沿用上一版提示词：' + e.message
    };
  }

  const content = (json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '';
  let prompt;
  try {
    const parsed = JSON.parse(stripFence(content));
    prompt = parsed && (parsed.prompt || (Array.isArray(parsed.prompts) && parsed.prompts[0]));
    if (!prompt) throw new Error('没有 prompt 字段');
  } catch (e) {
    return {
      prompts: [prevPrompt || localExpand(subject, scene, combo)],
      source: 'local-fallback',
      usage: (json && json.usage) || { input: 0, output: 0 },
      ms: Date.now() - t0,
      note: 'LLM 返回无法解析，沿用上一版提示词：' + e.message
    };
  }

  return {
    prompts: [String(prompt)],
    source: 'deepseek',
    usage: {
      input: (json && json.usage && json.usage.prompt_tokens) || 0,
      output: (json && json.usage && json.usage.completion_tokens) || 0
    },
    ms: Date.now() - t0,
    note: null
  };
}

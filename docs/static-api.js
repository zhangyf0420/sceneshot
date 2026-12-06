// 静态演示版的“假后端”：
// 拦截 /api/* 请求，用预先生成的真实结果作答；KNN / 记忆 / Q 值的状态存在 localStorage。
// 页面里所有交互逻辑与线上服务版完全一致，只是不走网络。
(function () {
  'use strict';

  var LS_KEY = 'sceneshot.static.v1';
  var PRESETS = null;
  var PRESET_READY = null;

  var SCENES = [
    { id: 'mug-white', level1: '电商商品主图', level2: '白底主图', example: '白色陶瓷马克杯' },
    { id: 'mug-scene', level1: '电商商品主图', level2: '场景化主图', example: '白色陶瓷马克杯' },
    { id: 'mug-selling', level1: '电商商品主图', level2: '卖点突出主图', example: '白色陶瓷马克杯' }
  ];

  function fresh() {
    return {
      sessionId: 'demo-' + Math.random().toString(36).slice(2, 8),
      round: 0,
      subject: '',
      sceneId: '',
      instructions: [],
      q: {},
      likes: {},
      feedbacks: 0
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return fresh();
      var o = JSON.parse(raw);
      return Object.assign(fresh(), o);
    } catch (e) { return fresh(); }
  }

  var state = load();

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
  }

  function json(obj, status) {
    return Promise.resolve(new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: { 'content-type': 'application/json' }
    }));
  }

  function loadPresets() {
    if (PRESET_READY) return PRESET_READY;
    PRESET_READY = fetch('data/presets.json').then(function (r) { return r.json(); }).then(function (d) {
      PRESETS = d;
      return d;
    });
    return PRESET_READY;
  }

  function sceneOf(id) {
    for (var i = 0; i < SCENES.length; i++) if (SCENES[i].id === id) return SCENES[i];
    return null;
  }

  // 把用户输入映射到一个预置组合：先按主体字符串匹配，匹配不到就用该场景的第 0 套
  function pickPreset(subject, sceneId) {
    var keys = Object.keys(PRESETS);
    for (var i = 0; i < keys.length; i++) {
      var p = PRESETS[keys[i]];
      if (p.scene === sceneId && p.subject === subject) return p;
    }
    for (var j = 0; j < keys.length; j++) {
      if (PRESETS[keys[j]].scene === sceneId) return PRESETS[keys[j]];
    }
    return PRESETS[keys[0]];
  }

  function qOf(word) { return state.q[word] || 0; }

  function memoryView() {
    return {
      sessionId: state.sessionId,
      round: state.round,
      subject: state.subject,
      sceneId: state.sceneId,
      instructions: state.instructions,
      lastStyles: [],
      lastQualities: [],
      lastCombos: [],
      history: []
    };
  }

  function costOf(usage, imageCount) {
    var llm = (usage.input / 1e6) * 1 + (usage.output / 1e6) * 2;
    return { llm: Number(llm.toFixed(5)), image: 0, total: Number(llm.toFixed(5)), imageUnit: 0 };
  }

  function doGenerate(body) {
    return loadPresets().then(function () {
      var scene = sceneOf(body.sceneId);
      if (!scene) return json({ error: '场景不存在' }, 400);

      if (!body.subject || !body.subject.trim()) return json({ error: '请填写商品主体' }, 400);

      var preset = pickPreset(body.subject.trim(), body.sceneId);
      var isFirst = state.round === 0 || state.sceneId !== body.sceneId || state.subject !== body.subject;

      if (isFirst) {
        state.round = 0;
        state.instructions = [];
      }
      state.subject = body.subject.trim();
      state.sceneId = body.sceneId;

      var idx = Math.min(state.round, preset.rounds.length - 1);
      var rd = preset.rounds[idx];
      var images = rd.images.map(function (img) {
        return {
          index: img.index,
          url: img.url,
          error: img.url ? null : '预置数据缺失',
          style: img.style,
          quality: img.quality,
          prompt: img.prompt,
          model: 'cogview-3-flash',
          ms: 8000
        };
      });

      // 轮次用尽后：从该场景的图片池里轮换，保证"换一批"每次都有变化
      if (state.round >= preset.rounds.length) {
        var pool = [];
        preset.rounds.forEach(function (r2) { r2.images.forEach(function (im) { if (im.url) pool.push(im); }); });
        var prevFirst = (state.lastUrls && state.lastUrls[0]) || '';
        var start = (state.round * 3) % pool.length;
        // 保证这一组的第一张和上一组不同，避免"换一批没变化"
        for (var attempt = 0; attempt < pool.length; attempt++) {
          var cand = (start + attempt) % pool.length;
          if (pool[cand].url !== prevFirst) { start = cand; break; }
        }
        var picked = [];
        for (var k = 0; k < 4; k++) {
          picked.push(pool[(start + k) % pool.length]);
        }
        images = picked.map(function (im3, i2) {
          return {
            index: i2,
            url: im3.url,
            error: null,
            style: im3.style,
            quality: im3.quality,
            prompt: im3.prompt,
            model: 'cogview-3-flash',
            ms: 8000
          };
        });
      }

      state.round += 1;
      state.lastUrls = images.map(function (x) { return x.url; });

      var insight = rd.insight || { mode: 'explore', rationale: '演示数据' };
      // Q 值叠加本地反馈
      if (insight.styleRank) {
        insight.styleRank = insight.styleRank.map(function (s) {
          return { word: s.word, knn: s.knn, q: Number((s.q + qOf(s.word)).toFixed(2)), score: s.score };
        });
      }

      save();

      return json({
        id: 'demo-' + Date.now(),
        createdAt: new Date().toISOString(),
        subject: state.subject,
        scene: { id: scene.id, level1: scene.level1, level2: scene.level2 },
        round: state.round,
        mode: rd.mode,
        images: images,
        insight: insight,
        memory: memoryView(),
        meta: {
          mockLLM: false,
          mockImage: false,
          llmSource: rd.llmSource || 'deepseek',
          llmNote: '静态演示版：图片与提示词为预先生成的真实结果',
          llmMs: rd.llmMs || 2700,
          usage: rd.usage || { input: 350, output: 250 },
          okCount: images.filter(function (x) { return x.url; }).length,
          cost: costOf(rd.usage || { input: 350, output: 250 }, 4),
          totalMs: rd.totalMs || 37000
        }
      });
    });
  }

  function doRefine(body) {
    return loadPresets().then(function () {
      var preset = pickPreset(body.subject || state.subject, body.sceneId || state.sceneId);
      var pool = [];
      preset.rounds.forEach(function (r2) { r2.images.forEach(function (im) { if (im.url) pool.push(im); }); });

      // 当前这一格显示的图（用来避免返回同一张）
      var current = (state.lastUrls && state.lastUrls[body.index]) || '';
      var candidates = pool.filter(function (x) { return x.url !== current; });
      if (!candidates.length) candidates = pool;
      state.slotTurn = state.slotTurn || {};
      var turn = (state.slotTurn[body.index] || 0);
      state.slotTurn[body.index] = turn + 1;
      var alt = candidates[(turn + body.index) % candidates.length];

      var text = String(body.instruction || '').trim();

      state.instructions.push({ round: Math.max(1, state.round), text: text });
      state.round += 1;
      save();

      return json({
        index: body.index,
        image: {
          index: body.index,
          url: alt.url,
          error: null,
          style: body.style || alt.style,
          quality: body.quality || alt.quality,
          prompt: alt.prompt + ' 【已应用修改：' + text + '】',
          model: 'cogview-3-flash',
          ms: 9000
        },
        memory: memoryView(),
        meta: { llmSource: 'deepseek', llmNote: '静态演示版：修改结果为预置示意', usage: { input: 296, output: 62 }, ms: 9200 }
      });
    });
  }

  function doFeedback(body) {
    var pairs = body.pairs || [];
    var reward = { download: 3, like: 2, view: 0.3, dislike: -2, regenerate: -1, reroll: -0.6 }[body.action] || 0;
    pairs.forEach(function (p) {
      if (!p.style) return;
      var cur = qOf(p.style);
      state.q[p.style] = Number((cur + Math.max(0.12, 1 / 3) * (reward - cur)).toFixed(3));
    });
    state.feedbacks += 1;
    save();
    return json({ ok: true, action: body.action, reward: reward, weights: { totalDecisions: state.feedbacks } });
  }

  function health() {
    var profiles = 12 + state.feedbacks;
    return json({
      ok: true,
      node: 'static',
      mockLLM: false,
      mockImage: false,
      llmModel: 'deepseek-chat',
      imageModel: 'cogview-3-flash',
      price: { inputPerM: 1, outputPerM: 2, imagePerImage: 0 },
      algorithms: {
        knn: { enabled: true, profiles: profiles, pool: 'K=5, 场景0.55 + 主体文本0.45' },
        memory: { enabled: true, sessions: 1 },
        rl: { enabled: true, qEntries: Object.keys(state.q).length, epsilon: 0.25 }
      }
    });
  }

  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;

  window.fetch = function (url, opts) {
    try {
      var u = typeof url === 'string' ? url : (url && url.url) || '';
      if (u.indexOf('/api/') === 0 || u.indexOf('/api/') > -1) {
        var path = u.split('?')[0];
        var body = {};
        if (opts && opts.body) { try { body = JSON.parse(opts.body); } catch (e) {} }

        if (path === '/api/health') return health();
        if (path === '/api/scenes') {
          var tree = [{ level1: '电商商品主图', children: SCENES.map(function (s) { return { id: s.id, level2: s.level2, example: s.example }; }) }];
          return json({ tree: tree });
        }
        if (path === '/api/generate') return doGenerate(body);
        if (path === '/api/refine') return doRefine(body);
        if (path === '/api/feedback') return doFeedback(body);
        if (path === '/api/session') return json({ memory: memoryView() });
        if (path === '/api/insight') return json({ knn: { poolSize: 12, neighbors: [], styles: [], qualities: [] }, rl: { totalDecisions: state.feedbacks } });
        if (path === '/api/reset') { state = fresh(); save(); return json({ ok: true }); }
      }
    } catch (e) {
      return json({ error: String(e.message || e) }, 500);
    }
    return nativeFetch.apply(null, arguments);
  };
})();

// 场景出图 · 文生图工作台 · 前端（原生 JS，零依赖）
// 多轮闭环：生成 → 喜欢/点踩/下载 → 反馈进 KNN 与 Q 表 → 换一批时优先召回
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    tree: [], level1: null, sceneId: null,
    busy: false, result: null, sessionId: null,
    round: 0, memory: null, health: null,
    sessionCost: 0
  };

  var LS_LAST = 'sceneshot.last.v1';
  var LS_COST = 'sceneshot.cost.v1';

  var fmtMoney = function (n) {
    if (!n) return '¥0';
    return '¥' + Number(n).toFixed(n < 0.01 ? 4 : 2);
  };
  var el = function (tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // ---------- 健康检查 ----------
  function loadHealth() {
    fetch('/api/health').then(function (r) { return r.json(); }).then(function (h) {
      state.health = h;
      var bl = $('badgeLLM'), bi = $('badgeIMG');
      bl.textContent = '扩写：' + (h.mockLLM ? 'Mock' : h.llmModel);
      bl.className = 'badge ' + (h.mockLLM ? 'mock' : 'real');
      bi.textContent = '出图：' + (h.mockImage ? 'Mock' : h.imageModel);
      bi.className = 'badge ' + (h.mockImage ? 'mock' : 'real');

      var sys = $('sysinfo');
      sys.innerHTML = '';
      var a = h.algorithms || {};
      var lines = [
        ['KNN 偏好池', (a.knn ? a.knn.profiles : 0) + ' 条（' + (a.knn ? a.knn.pool : '') + '）'],
        ['强化学习 Q 表', (a.rl ? a.rl.qEntries : 0) + ' 条记录'],
        ['会话记忆', (a.memory ? a.memory.sessions : 0) + ' 个会话'],
        ['单张成本', h.price && h.price.imagePerImage ? fmtMoney(h.price.imagePerImage) : '免费']
      ];
      lines.forEach(function (p) {
        var d = el('div');
        d.appendChild(el('b', null, p[0] + '：'));
        d.appendChild(document.createTextNode(p[1]));
        sys.appendChild(d);
      });
      updateCostBar();
    }).catch(function () {
      $('badgeLLM').textContent = '服务未连接';
      $('badgeLLM').className = 'badge mock';
    });
  }

  // ---------- 场景 ----------
  function loadScenes() {
    fetch('/api/scenes').then(function (r) { return r.json(); }).then(function (d) {
      state.tree = d.tree || [];
      renderLevel1();
      restoreLast();
      runAutoDemo();
    });
  }

  function renderLevel1() {
    var box = $('level1');
    box.innerHTML = '';
    state.tree.forEach(function (g) {
      var c = el('div', 'chip', g.level1);
      c.dataset.l1 = g.level1;
      c.onclick = function () { selectLevel1(g.level1); };
      box.appendChild(c);
    });
  }

  function selectLevel1(name) {
    state.level1 = name;
    state.sceneId = null;
    Array.prototype.forEach.call($('level1').children, function (c) {
      c.classList.toggle('active', c.dataset.l1 === name);
    });
    renderLevel2();
    updateButton();
  }

  function renderLevel2() {
    var box = $('level2');
    box.innerHTML = '';
    var group = state.tree.filter(function (g) { return g.level1 === state.level1; })[0];
    if (!group) { $('sceneHint').textContent = '请先选一级场景'; return; }
    group.children.forEach(function (s) {
      var c = el('div', 'chip', s.level2);
      c.dataset.sid = s.id;
      c.onclick = function () { selectScene(s); };
      box.appendChild(c);
    });
    $('sceneHint').textContent = '二级场景为必选，选中后自动锁定词根包';
  }

  function selectScene(s) {
    state.sceneId = s.id;
    Array.prototype.forEach.call($('level2').children, function (c) {
      c.classList.toggle('active', c.dataset.sid === s.id);
    });
    $('sceneHint').textContent = '已锁定「' + s.level2 + '」词根包：20 风格词 + 10 质量词';
    if (!state.sessionId) state.sessionId = null;
    updateButton();
  }

  function updateButton() {
    var ok = $('subject').value.trim().length > 0 && !!state.sceneId;
    $('generate').disabled = !ok || state.busy;
  }

  // ---------- 生成 ----------
  function skeletons() {
    var grid = $('grid');
    grid.innerHTML = '';
    for (var i = 0; i < 4; i++) {
      var card = el('div', 'card');
      var thumb = el('div', 'thumb');
      thumb.appendChild(el('div', 'skeleton'));
      thumb.appendChild(el('div', 'idx', '#' + (i + 1)));
      card.appendChild(thumb);
      grid.appendChild(card);
    }
  }

  function generate(mode) {
    if (state.busy) return;
    var subject = $('subject').value.trim();
    if (!subject || !state.sceneId) return;

    var m = mode || (state.round === 0 ? 'initial' : 'reroll');

    // 换一批前，先把上一轮 4 张作为"都不满意"的负反馈发出去（强化学习信号）
    if (m === 'reroll' && state.result) {
      sendFeedback('reroll', state.result.images.map(function (x) {
        return { style: x.style, quality: x.quality };
      }));
    }

    state.busy = true;
    $('generate').disabled = true;
    $('generate').classList.add('loading');
    $('generate').textContent = '生成中…（约 10–40 秒）';
    $('empty').hidden = true;
    $('metaBar').hidden = true;
    $('insight').hidden = true;
    $('reroll').hidden = true;
    $('count').textContent = '生成中…';
    skeletons();

    fetch('/api/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subject: subject, sceneId: state.sceneId, sessionId: state.sessionId, mode: m })
    }).then(function (r) { return r.json(); }).then(function (data) {
      if (data.error) throw new Error(data.error);
      state.result = data;
      state.sessionId = data.memory.sessionId;
      state.round = data.round;
      state.memory = data.memory;
      renderResult(data);
      try {
        localStorage.setItem(LS_LAST, JSON.stringify({ data: data, sessionId: state.sessionId }));
        state.sessionCost += (data.meta.cost.total || 0);
        localStorage.setItem(LS_COST, String(state.sessionCost));
      } catch (e) {}
      updateCostBar();
    }).catch(function (e) {
      $('grid').innerHTML = '';
      $('empty').hidden = false;
      $('empty').querySelector('p').textContent = '生成失败：' + e.message;
      $('empty').querySelector('.empty-sub').textContent = '检查 .env 配置或查看终端日志';
    }).then(function () {
      state.busy = false;
      $('generate').classList.remove('loading');
      $('generate').textContent = '✦ 立即生成 4 张';
      updateButton();
    });
  }

  function renderResult(data) {
    var grid = $('grid');
    grid.innerHTML = '';
    (data.images || []).forEach(function (img) { grid.appendChild(renderCard(img, data)); });
    $('count').textContent = '共 ' + (data.images || []).length + ' 张';
    $('reroll').hidden = false;
    $('badgeRound').textContent = '第 ' + data.round + ' 轮';
    renderStrategy(data.insight);
    renderMeta(data);
    renderMemory(data.memory);
    renderInsight(data.insight);
  }

  function renderStrategy(insight) {
    var s = $('strategy'), n = $('strategyNote');
    if (!insight) { s.hidden = true; n.hidden = true; return; }
    s.hidden = false;
    n.hidden = false;
    var isExplore = insight.mode === 'explore';
    s.textContent = isExplore ? '本轮：随机探索' : '本轮：KNN 召回 + Q 值';
    s.className = 'strat ' + (isExplore ? 'explore' : 'exploit');
    n.textContent = insight.rationale;
  }

  function renderCard(img, data) {
    var card = el('div', 'card');

    var thumb = el('div', 'thumb');
    thumb.appendChild(el('div', 'idx', '#' + (img.index + 1)));
    if (img.url) {
      var i = document.createElement('img');
      i.src = img.url; i.alt = img.prompt || ''; i.loading = 'lazy';
      thumb.appendChild(i);
    } else {
      thumb.appendChild(el('div', 'err', '生成失败：' + (img.error || '未知错误') + '\n可点「换这张」重试'));
    }
    card.appendChild(thumb);

    var tags = el('div', 'tags');
    tags.appendChild(el('span', 'tag s', img.style));
    tags.appendChild(el('span', 'tag q', img.quality));
    tags.appendChild(el('span', 'tag', img.model || ''));
    card.appendChild(tags);

    var p = el('div', 'prompt', img.prompt || '');
    card.appendChild(p);
    var more = el('div', 'more', '展开完整提示词');
    more.onclick = function () {
      var open = p.classList.toggle('open');
      more.textContent = open ? '收起' : '展开完整提示词';
    };
    card.appendChild(more);

    var acts = el('div', 'actions');
    var likeBtn = el('button', '', '♡ 喜欢');
    likeBtn.onclick = function () {
      var on = !likeBtn.classList.contains('on');
      likeBtn.classList.toggle('on', on);
      likeBtn.textContent = on ? '♥ 已喜欢' : '♡ 喜欢';
      if (on) sendFeedback('like', [{ style: img.style, quality: img.quality }]);
    };
    acts.appendChild(likeBtn);

    var reBtn = el('button', '', '↻ 换这张');
    reBtn.onclick = function () { sendFeedback('regenerate', [{ style: img.style, quality: img.quality }]); regenerate(img.index, reBtn); };
    acts.appendChild(reBtn);

    var dlBtn = el('button', '', '↓ 下载');
    dlBtn.disabled = !img.url;
    dlBtn.onclick = function () {
      if (!img.url) return;
      sendFeedback('download', [{ style: img.style, quality: img.quality }]);
      var a = document.createElement('a');
      a.href = img.url;
      a.download = (data.subject || 'image') + '_' + (data.scene ? data.scene.level2 : '') + '_' + (img.index + 1) + '.jpg';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
    };
    acts.appendChild(dlBtn);

    var editBtn = el('button', '', '✎ 改这张');
    acts.appendChild(editBtn);
    card.appendChild(acts);

    var refineBox = el('div', 'refine');
    refineBox.hidden = true;
    var inp = document.createElement('input');
    inp.type = 'text';
    inp.maxLength = 120;
    inp.placeholder = '比如：把杯子往左挪一点，颜色再暖一点';
    var go = el('button', '', '改');
    go.onclick = function () {
      var text = inp.value.trim();
      if (!text) { inp.focus(); return; }
      go.disabled = true; go.textContent = '…';
      doRefine(img, text, data, function () { go.disabled = false; go.textContent = '改'; });
    };
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go.click(); });
    refineBox.appendChild(inp);
    refineBox.appendChild(go);
    card.appendChild(refineBox);
    editBtn.onclick = function () {
      refineBox.hidden = !refineBox.hidden;
      if (!refineBox.hidden) inp.focus();
    };

    return card;
  }

  // ---------- 反馈 ----------
  function sendFeedback(action, pairs) {
    if (!state.result) return;
    fetch('/api/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: action,
        sceneId: state.result.scene.id,
        subject: state.result.subject,
        pairs: pairs || []
      })
    }).then(function (r) { return r.json(); }).then(function () {
      loadHealth();
    }).catch(function () {});
  }

  // ---------- 多轮修改 ----------
  function doRefine(img, instruction, data, done) {
    fetch('/api/refine', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: state.sessionId,
        subject: data.subject,
        sceneId: data.scene.id,
        index: img.index,
        style: img.style,
        quality: img.quality,
        prevPrompt: img.prompt,
        instruction: instruction
      })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) throw new Error(d.error);
      var merged = d.image;
      merged.index = img.index;
      state.result.images[img.index] = merged;
      state.memory = d.memory;
      renderResult(state.result);
      renderMemory(d.memory);
      try { localStorage.setItem(LS_LAST, JSON.stringify({ data: state.result, sessionId: state.sessionId })); } catch (e) {}
    }).catch(function (e) {
      alert('修改失败：' + e.message);
    }).then(done);
  }

  function regenerate(index, btn) {
    if (!state.result) return;
    btn.disabled = true; btn.textContent = '生成中…';
    fetch('/api/refine', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: state.sessionId,
        subject: state.result.subject,
        sceneId: state.result.scene.id,
        index: index,
        style: state.result.images[index].style,
        quality: state.result.images[index].quality,
        prevPrompt: state.result.images[index].prompt,
        instruction: '换一个构图和光影，风格和质量要求保持不变'
      })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) throw new Error(d.error);
      var merged = d.image; merged.index = index;
      state.result.images[index] = merged;
      state.memory = d.memory;
      renderResult(state.result);
      renderMemory(d.memory);
      try { localStorage.setItem(LS_LAST, JSON.stringify({ data: state.result, sessionId: state.sessionId })); } catch (e) {}
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = '↻ 换这张';
      alert('重生成失败：' + e.message);
    });
  }

  // ---------- 面板 ----------
  function renderMemory(mem) {
    var box = $('memory'), body = $('memoryBody');
    if (!mem) { box.hidden = true; return; }
    box.hidden = false;
    body.innerHTML = '';
    var rows = [
      ['轮次', '第 ' + mem.round + ' 轮'],
      ['主体', mem.subject],
      ['已提修改', mem.instructions.length + ' 条']
    ];
    rows.forEach(function (r) {
      var d = el('div', 'mrow');
      d.appendChild(el('span', 'mk', r[0]));
      d.appendChild(el('span', 'mv', String(r[1])));
      body.appendChild(d);
    });
    if (mem.instructions.length) {
      var ul = el('ul', 'mlist');
      mem.instructions.forEach(function (x) {
        ul.appendChild(el('li', null, 'R' + x.round + '：' + x.text));
      });
      body.appendChild(ul);
    } else {
      body.appendChild(el('div', 'mempty', '还没提过修改要求'));
    }
  }

  function renderInsight(ins) {
    var box = $('insight'), body = $('insightBody');
    if (!ins) { box.hidden = true; return; }
    box.hidden = false;
    body.innerHTML = '';

    var s1 = el('div', 'iblock');
    s1.appendChild(el('b', null, 'KNN 召回（偏好像的用户）'));
    if (ins.neighbors && ins.neighbors.length) {
      var t = el('div', 'ilist');
      ins.neighbors.forEach(function (n) {
        t.appendChild(el('span', 'itag', '「' + n.subject + '」' + n.style + ' · 相似度 ' + n.sim));
      });
      s1.appendChild(t);
    } else {
      s1.appendChild(el('div', 'muted', '暂无相似用户（偏好池为空或相似度都低于阈值）'));
    }
    body.appendChild(s1);

    var s2 = el('div', 'iblock');
    s2.appendChild(el('b', null, '风格词打分（0.6×KNN + 0.4×Q 值）'));
    var t2 = el('div', 'ilist');
    (ins.styleRank || []).forEach(function (x) {
      t2.appendChild(el('span', 'itag', x.word + '：KNN ' + x.knn + ' / Q ' + x.q + ' → ' + x.score));
    });
    s2.appendChild(t2);
    body.appendChild(s2);
  }

  function renderMeta(data) {
    var m = data.meta || {};
    var bar = $('metaBar');
    bar.hidden = false;
    bar.innerHTML = '';
    function row(k, v, cls) {
      var d = el('div');
      d.appendChild(el('b', null, k + '：'));
      d.appendChild(el('span', cls || null, v));
      bar.appendChild(d);
    }
    row('本轮模式', data.mode === 'initial' ? '首轮（冷启动，随机探索）' : (data.mode === 'reroll' ? '换一批（召回 + 利用）' : data.mode));
    row('本次耗时', (m.totalMs / 1000).toFixed(1) + ' 秒（扩写 ' + m.llmMs + 'ms）');
    row('扩写来源', m.llmSource + '，token ' + m.usage.input + ' in / ' + m.usage.output + ' out');
    row('成功出图', m.okCount + ' / 4 张');
    row('本次成本', fmtMoney(m.cost.total) + '（文本 ' + fmtMoney(m.cost.llm) + ' + 图 ' + fmtMoney(m.cost.image) + '）');
    if (m.llmNote) row('提示', m.llmNote, 'note');
  }

  function updateCostBar() {
    var unit = state.health && state.health.price ? state.health.price.imagePerImage : 0;
    $('cost').textContent = '单次约 ' + fmtMoney(unit ? unit * 4 : 0) + ' · 本次会话累计 ' + fmtMoney(state.sessionCost);
  }

  // ---------- 恢复 ----------
  function restoreLast() {
    var raw = null;
    try { raw = localStorage.getItem(LS_LAST); } catch (e) {}
    try { state.sessionCost = Number(localStorage.getItem(LS_COST) || 0); } catch (e) { state.sessionCost = 0; }
    updateCostBar();
    if (!raw) return;
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return; }
    var data = parsed && parsed.data;
    if (!data || !data.images) return;

    state.result = data;
    state.sessionId = parsed.sessionId || (data.memory && data.memory.sessionId) || null;
    state.round = data.round || 0;
    state.memory = data.memory;

    $('subject').value = data.subject || '';
    $('counter').textContent = String((data.subject || '').length);

    var group = state.tree.filter(function (g) { return g.level1 === data.scene.level1; })[0];
    if (group) {
      state.level1 = data.scene.level1;
      Array.prototype.forEach.call($('level1').children, function (c) {
        c.classList.toggle('active', c.dataset.l1 === data.scene.level1);
      });
      renderLevel2();
      state.sceneId = data.scene.id;
      Array.prototype.forEach.call($('level2').children, function (c) {
        c.classList.toggle('active', c.dataset.sid === data.scene.id);
      });
    }
    $('empty').hidden = true;
    renderResult(data);
    updateButton();
  }

  // ---------- ?autogen=1 ----------
  function runAutoDemo() {
    var q = new URLSearchParams(location.search);
    if (!q.has('autogen')) return;
    var sid = q.get('scene') || 'mug-white';
    var sub = q.get('subject') || '白色陶瓷马克杯';
    var host = state.tree.filter(function (g) {
      return g.children.some(function (c) { return c.id === sid; });
    })[0];
    if (!host) return;
    $('subject').value = sub;
    $('counter').textContent = String(sub.length);
    selectLevel1(host.level1);
    var child = host.children.filter(function (c) { return c.id === sid; })[0];
    selectScene(child);
    updateButton();
    state.round = 0;
    generate('initial');
  }

  // ---------- 绑定 ----------
  $('subject').addEventListener('input', function () {
    $('counter').textContent = String(this.value.length);
    updateButton();
  });
  $('generate').addEventListener('click', function () { generate(state.round === 0 ? 'initial' : 'reroll'); });
  $('reroll').addEventListener('click', function () { generate('reroll'); });

  loadHealth();
  loadScenes();
})();

// ==UserScript==
// @name         学习通刷课助手
// @namespace    cx-auto-study
// @version      1.2.0
// @description  学习通严格版刷课助手:任务点自动完成、弹题/章节测验/作业/考试 AI 三路交叉验证、填空题人工可填化、未满分只改错题自动重做
// @author       cx-auto-study contributors; strict enhancements by AAAMECHANIC
// @license      MIT
// @homepageURL  https://github.com/AAAMECHANIC/xuexitong-autostudy-strict
// @supportURL   https://github.com/AAAMECHANIC/xuexitong-autostudy-strict/issues
// @updateURL    https://cdn.jsdelivr.net/gh/AAAMECHANIC/xuexitong-autostudy-strict@main/autostudy.user.js
// @downloadURL  https://cdn.jsdelivr.net/gh/AAAMECHANIC/xuexitong-autostudy-strict@main/autostudy.user.js
// @match        *://*.chaoxing.com/*
// @run-at       document-end
// @grant        GM_getValue
// @grant        GM_info
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      127.0.0.1
// @connect      api.tikuhai.com
// @connect      cx.icodef.com
// @connect      tk.enncy.cn
// @connect      api.muketool.com
// @connect      api.deepseek.com
// @connect      cdn.jsdelivr.net
// @connect      raw.githubusercontent.com
// @connect      p.ananas.chaoxing.com
// @connect      *
// @noframes
// ==/UserScript==
//
// ⚠️ 免责声明
// 本脚本仅供个人学习辅助与技术研究使用。使用本脚本可能违反学习通(超星)平台服务条款,
// 平台已声明使用人工智能等技术监控"刷课"行为并可能通报所在高校。请自行评估风险,
// 合理设置(原速、每日上限、拟人化),使用产生的一切后果由使用者自行承担。

(function () {
  'use strict';

  /* ==================== 配置 ==================== */
  const DEFAULT_CONFIG = {
    speed: 2,              // 视频倍速(默认 2x 最快;1 = 原速最安全,2x 检测风险最高,自行权衡)
    autoVideo: true,       // 自动处理视频任务
    autoAudio: true,       // 自动处理音频任务
    autoWork: true,        // 自动做章节测验
    autoSubmit: true,      // 正确率达标自动提交测验
    autoJump: true,        // 本章完成后自动切下一章
    answerIntervalMin: 0,  // 每题最小间隔(秒,0=最快)
    answerIntervalMax: 0,  // 每题最大间隔(秒,0=最快)
    submitDelayMin: 0,     // 提交前最小延迟(秒,0=最快)
    submitDelayMax: 0,     // 提交前最大延迟(秒,0=最快)
    fastSeekVideo: true,   // 允许拖进度条的视频:直接拖到结尾附近快速完成(平台限制会回弹时自动改回正常播放)
    strictCrossCheck: true,   // 作业/考试一次性任务:每道题用三种独立方法交叉验证,全题通过才允许提交
    strictAutoSubmit: true,   // 作业/考试:全部题三路验证并回读通过后自动提交;任一题未通过则整卷不提交
    minAccuracy: 1.0,      // 本地增强:全部题目成功作答才提交(1.0=100%)
    quizDelayMin: 0,       // 弹题作答前等待(秒,0=最快)
    quizDelayMax: 0,
    dailyLimitMinutes: 0,   // 每日刷课时长上限(分钟),0 = 不限
    deliberateErrorRate: 0, // 故意答错率 0~0.2(0=不故意错)
    aiEnabled: false,      // 启用 DeepSeek AI 答题(需填 key)
    aiKey: '',              // 个人 API Key:点面板 ⚙ 填写(platform.deepseek.com 创建,只存本机)
    aiUrl: 'https://api.deepseek.com/v1/chat/completions',
    aiModel: 'deepseek-reasoner',
    useTiku: false,         // 免费题库站(已停止免费,默认关闭,纯 AI 答题)
    reportUrl: '',          // 状态上报地址(调试用,留空=关闭);如 http://127.0.0.1:8790/report
  };

  function loadConfig() {
    try {
      const saved = (typeof GM_getValue !== 'undefined')
        ? GM_getValue('cxConfig', null)
        : JSON.parse(localStorage.getItem('cxConfig') || 'null');
      if (saved && typeof saved === 'object') return Object.assign({}, DEFAULT_CONFIG, saved);
    } catch (e) { /* ignore */ }
    return Object.assign({}, DEFAULT_CONFIG);
  }
  function saveConfig(cfg) {
    try {
      if (typeof GM_setValue !== 'undefined') GM_setValue('cxConfig', cfg);
      else localStorage.setItem('cxConfig', JSON.stringify(cfg));
    } catch (e) { /* ignore */ }
  }
  let CONFIG = loadConfig();
  CONFIG.minAccuracy = 1.0; // 本地增强:强制阈值100%,有题没答上就不提交
  // 一次性迁移(v1.0.6):旧存储的 240 分钟上限 / 1x 倍速 强制升级为新默认(0 不限 + 2x)
  try {
    const MIG = 'cxMigV105';
    const done = (typeof GM_getValue !== 'undefined') ? GM_getValue(MIG, false) : localStorage.getItem(MIG);
    if (!done) {
      CONFIG.dailyLimitMinutes = 0;
      CONFIG.speed = 2;
      saveConfig(CONFIG);
      if (typeof GM_setValue !== 'undefined') GM_setValue(MIG, true);
      else localStorage.setItem(MIG, '1');
    }
  } catch (e) { /* ignore */ }
  if (CONFIG.speed > 2) { CONFIG.speed = 2; }  // 倍速上限 2x

  /* 题目收集器:做过的题(题干+选项+答案)自动积累,导出后交给 AI 整理成考前手册 */
  let COLLECTED = [];
  try {
    COLLECTED = (typeof GM_getValue !== 'undefined')
      ? GM_getValue('cxQuestions', [])
      : JSON.parse(localStorage.getItem('cxQuestions') || '[]');
    if (!Array.isArray(COLLECTED)) COLLECTED = [];
  } catch (e) { COLLECTED = []; }
  function recordQuestion(q, answer) {
    try {
      COLLECTED.push({ q: q.question, t: String(q.type), o: (q.options || []).join('§'), a: (answer || []).join('|') });
      if (COLLECTED.length > 5000) COLLECTED = COLLECTED.slice(-5000);
      if (typeof GM_setValue !== 'undefined') GM_setValue('cxQuestions', COLLECTED);
      else localStorage.setItem('cxQuestions', JSON.stringify(COLLECTED));
    } catch (e) { /* ignore */ }
  }
  function exportQuestions() {
    if (!COLLECTED.length) { log('📋 还没有收集到题目(做完学习检测/弹题后自动收集)', 'warn'); return; }
    const data = JSON.stringify(COLLECTED);
    const done = () => log(`📋 已导出 ${COLLECTED.length} 道题,全选复制发给 AI 助手`, 'ok');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(data).then(done).catch(() => { showExportBox(data); });
      } else showExportBox(data);
    } catch (e) { showExportBox(data); }
  }
  function showExportBox(data) {
    const ta = document.createElement('textarea');
    ta.value = data;
    ta.style.cssText = 'position:fixed;left:16px;bottom:16px;width:460px;height:220px;z-index:2147483647;background:rgba(255,255,255,0.95);color:#3b3b43;border:1px solid rgba(255,255,255,0.6);border-radius:8px;padding:8px;font:12px monospace;box-shadow:0 8px 32px rgba(160,60,120,0.22)';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    ta.addEventListener('blur', () => { try { ta.remove(); } catch (e) {} });
    log('📋 题目数据已生成在左下角文本框,全选(Ctrl+A)复制后发给 AI 助手', 'ok');
  }

  /* ==================== 工具函数 ==================== */
  const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
  const randomSleep = (min, max) => sleep(Math.floor(Math.random() * (max - min + 1)) + min);

  function waitElementLoaded(win, selector, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        try {
          if (win.document.querySelector(selector)) { clearInterval(timer); resolve(); return; }
        } catch (e) { /* iframe 未就绪 */ }
        if (Date.now() - start > timeoutMs) { clearInterval(timer); reject(new Error('等待元素超时: ' + selector)); }
      }, 200);
    });
  }

  function waitIframeLoaded(iframe, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        if (!iframe || iframe.isConnected === false) {
          clearInterval(timer);
          reject(new Error('iframe 已失效,将重新获取任务引用'));
          return;
        }
        try {
          if (iframe.contentDocument && iframe.contentDocument.readyState === 'complete') { clearInterval(timer); resolve(); return; }
        } catch (e) { /* ignore */ }
        if (Date.now() - start > timeoutMs) { clearInterval(timer); reject(new Error('iframe 加载超时')); }
      }, 200);
    });
  }

  // HTML 转纯文本(保留 img/sub/sup/br)
  function clean(html) {
    if (html == null) return '';
    return String(html)
      .replace(/<((?!img|sub|sup|br)[^>]+)>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .trim();
  }
  // 去题型前缀【单选题】和分值后缀(2.0分)
  const cl = (str) => String(str).replace(/^【.*?】\s*/, '').replace(/\s*（\d+(\.\d+)?分）$/, '');

  // 跨域请求:油猴环境用 GM_xmlhttpRequest,普通环境降级 fetch
  function cxFetch(url, { method = 'GET', data = null, headers = {}, timeout = 10000 } = {}) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'undefined') {
        GM_xmlhttpRequest({
          method, url, data, headers, timeout,
          onload: (res) => resolve(res.responseText),
          onerror: (err) => reject(err),
          ontimeout: () => reject(new Error('timeout'))
        });
      } else {
        fetch(url, { method, headers, body: data }).then((r) => r.text()).then(resolve).catch(reject);
      }
    });
  }

  /* ==================== 日志面板 ==================== */
  let logPanel = null;
  let logLines = [];

  /* ==================== 连续刷题运行状态(仅本标签页+本课程/班级) ==================== */
  const RUN_STATE_PREFIX = 'cx_continuous_run_v1';
  const RUN_HANDOFF_KEY = 'cx_continuous_handoff_v1';
  const RUN_HANDOFF_TTL = 60000;
  function runStateKey() {
    try {
      const q = new URLSearchParams(location.search);
      return RUN_STATE_PREFIX + ':' + (q.get('courseId') || '') + ':' + (q.get('clazzid') || '');
    } catch (e) { return RUN_STATE_PREFIX; }
  }
  function loadRunState() {
    try { return sessionStorage.getItem(runStateKey()) === '1'; } catch (e) { return false; }
  }
  function saveRunState(on) {
    try { sessionStorage.setItem(runStateKey(), on ? '1' : '0'); } catch (e) { /* ignore */ }
  }
  function markAutoResume() {
    if (PAUSED) return;
    try { sessionStorage.setItem(RUN_HANDOFF_KEY, runStateKey() + '|' + Date.now()); } catch (e) { /* ignore */ }
  }
  function consumeAutoResume() {
    try {
      const raw = sessionStorage.getItem(RUN_HANDOFF_KEY);
      sessionStorage.removeItem(RUN_HANDOFF_KEY);
      if (!raw) return false;
      const p = raw.lastIndexOf('|');
      if (p < 0 || raw.slice(0, p) !== runStateKey()) return false;
      const age = Date.now() - Number(raw.slice(p + 1));
      return age >= 0 && age <= RUN_HANDOFF_TTL && sessionStorage.getItem(runStateKey()) === '1';
    } catch (e) { return false; }
  }

  function setStatus(text) {
    const el = document.getElementById('cxStatus');
    if (el) el.textContent = text;
    // 默认暂停;用户点开始后按钮变为暂停,直到用户主动暂停或关闭标签页
    const btn = document.getElementById('cxRunBtn');
    if (btn) btn.textContent = PAUSED ? '▶' : '⏸';
  }

  function log(msg, level = 'info') {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const line = `[${time}] ${msg}`;
    const color = level === 'ok' ? '#7ee787' : level === 'warn' ? '#f0b72f' : level === 'err' ? '#f85149' : '#58a6ff';
    console.log(`%c[刷课助手] ${line}`, `color:${color}`);
    if (logPanel) {
      logLines.push({ line, level });
      if (logLines.length > 60) logLines.shift();
      const logsEl = document.getElementById('cxLogs');
      if (logsEl) {
        logsEl.innerHTML = logLines.map((l) => `<div class="${l.level}">${l.line}</div>`).join('');
        logsEl.scrollTop = logsEl.scrollHeight;
      }
    }
    scheduleReport();
  }

  // ===== 本地状态上报(可选:填了「上报地址」才生效,把页面真实状态推给本机监听程序)=====
  let lastReportAt = 0;
  let reportTimer = null;
  function scriptVersion() {
    try { if (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) return GM_info.script.version; } catch (e) { /* ignore */ }
    return 'unknown';
  }
  function buildSnapshot() {
    const v = document.querySelector('video');
    const jobs = Array.from(document.querySelectorAll('.ans-job-icon'));
    const statusEl = document.getElementById('cxStatus');
    return {
      at: Date.now(),
      time: new Date().toLocaleString('zh-CN'),
      version: scriptVersion(),
      url: location.href,
      title: document.title,
      status: statusEl ? statusEl.textContent : '',
      config: {
        speed: CONFIG.speed, aiEnabled: CONFIG.aiEnabled, aiModel: CONFIG.aiModel,
        useTiku: CONFIG.useTiku, dailyLimitMinutes: CONFIG.dailyLimitMinutes,
        autoSubmit: CONFIG.autoSubmit, autoJump: CONFIG.autoJump,
        minAccuracy: CONFIG.minAccuracy, deliberateErrorRate: CONFIG.deliberateErrorRate,
        answerIntervalMin: CONFIG.answerIntervalMin, submitDelayMin: CONFIG.submitDelayMin
      },
      video: v ? {
        cur: Math.round(v.currentTime), dur: Math.round(v.duration) || null,
        rate: v.playbackRate, paused: v.paused, muted: v.muted
      } : null,
      jobsOld: jobs.length ? {
        total: jobs.length,
        finished: jobs.filter((e) => e.classList.contains('ans-job-finished')).length
      } : null,
      cards: document.querySelectorAll('mooc-ans, .knowledge-card').length,
      frames: Array.from(document.querySelectorAll('iframe')).map((f) => (f.src || '').slice(0, 120)).slice(0, 12),
      quiz: {
        TiMu: document.querySelectorAll('.TiMu').length,
        questionLi: document.querySelectorAll('.questionLi').length,
        fontEnc: document.querySelectorAll('.font-cxsecret').length,
        checked: document.querySelectorAll('input[type=radio]:checked, input[type=checkbox]:checked').length
      },
      logs: logLines.slice(-25).map((l) => l.line),
      diag: (function () {
        try {
          const li = document.querySelector('.questionLi') || document.querySelector('.TiMu');
          if (!li) return null;
          const ti = li.querySelector('input[name^=answertype]');
          const ue = (typeof window.UE !== 'undefined') ? window.UE : null;
          const keys = (ue && ue.instants) ? Object.keys(ue.instants) : null;
          let ueLen = null;
          try {
            if (keys && keys.length) {
              const ed = ue.instants[keys[0]];
              if (ed && typeof ed.getContent === 'function') ueLen = String(ed.getContent()).replace(/<[^>]*>/g, '').length;
            }
          } catch (e) { /* ignore */ }
          return {
            answertype: ti ? ti.value : null,
            textareas: Array.from(li.querySelectorAll('textarea')).map((t) => ({
              id: t.id || null, name: t.name || null,
              hidden: (t.offsetParent === null), cls: (t.className || '').slice(0, 40)
            })),
            iframes: Array.from(li.querySelectorAll('iframe')).map((f) => ({
              id: f.id || null, cls: (f.className || '').slice(0, 40),
              sameOrigin: (function () { try { return !!f.contentDocument; } catch (e) { return false; } })()
            })),
            editables: li.querySelectorAll('[contenteditable="true"]').length,
            hasUE: !!ue,
            ueInstants: keys,
            ueContentLen: ueLen,
            optionInputs: li.querySelectorAll('input[type=radio], input[type=checkbox]').length
          };
        } catch (e) { return { error: String(e && e.message) }; }
      })()
    };
  }
  function pushReport(force) {
    const url = (CONFIG.reportUrl || '').trim();
    if (!url) return;
    const now = Date.now();
    if (!force && now - lastReportAt < 4000) return;   // 限流:最快 4 秒一次
    lastReportAt = now;
    try {
      GM_xmlhttpRequest({
        method: 'POST',
        url: url,
        data: JSON.stringify(buildSnapshot()),
        headers: { 'Content-Type': 'application/json' },
        timeout: 4000,
        onerror: () => {},
        ontimeout: () => {}
      });
    } catch (e) { /* 上报是可选能力,失败静默 */ }
  }
  function scheduleReport() {
    if (reportTimer) return;
    reportTimer = setTimeout(() => { reportTimer = null; pushReport(true); }, 800);
  }
  function startReporterHeartbeat() {
    if (!(CONFIG.reportUrl || '').trim()) return;
    pushReport(true);
    setInterval(() => pushReport(false), 10000);
  }

  function initPanel() {
    if (logPanel) return;
    logPanel = document.createElement('div');
    logPanel.id = 'cx-panel';
    logPanel.innerHTML =
      '<div id="cxTitle" title="按住此处可拖动面板">📚 学习通刷课助手 <span id="cxStatus">待机</span><span id="cxRunBtn" title="开始/暂停连续刷题">▶</span><span id="cxToggleBtn" title="展开/收起日志">▼</span><span id="cxCfgBtn" title="配置">⚙</span></div>' +
      '<div id="cxLogs"></div>';
    const style = document.createElement('style');
    style.textContent =
      // ===== Kaguya 主题(樱花粉 × 液态玻璃)=====
      '#cx-panel{position:fixed;right:16px;bottom:16px;width:360px;max-height:280px;overflow:hidden;background:linear-gradient(rgba(252,232,243,0.97),rgba(248,224,238,0.94));color:#3b3b43;border:1px solid rgba(255,255,255,0.6);border-radius:12px;font:12px/1.6 "Microsoft YaHei",sans-serif;z-index:2147483647;box-shadow:inset 0 1px 0 rgba(255,255,255,0.85),0 8px 32px rgba(160,60,120,0.22);backdrop-filter:blur(14px) saturate(160%)}' +
      '#cxTitle{padding:8px 12px;font-weight:600;cursor:move;display:flex;gap:8px;align-items:center;color:#3b3b43;background:linear-gradient(rgba(238,161,195,0.82),rgba(228,146,184,0.68));border-bottom:1px solid rgba(255,255,255,0.6);box-shadow:inset 0 1px 0 rgba(255,255,255,0.85);user-select:none}' +
      '#cxStatus{color:#15803d;font-weight:400}' +
      '#cxRunBtn,#cxToggleBtn,#cxCfgBtn{cursor:pointer;font-size:13px;color:#fff;background:linear-gradient(rgba(238,120,180,0.72),rgba(224,100,165,0.55));border:1px solid rgba(255,255,255,0.55);border-radius:8px;padding:2px 8px;line-height:1.4;box-shadow:0 3px 10px rgba(200,110,155,0.3);transition:box-shadow .15s}' +
      '#cxRunBtn:hover,#cxToggleBtn:hover,#cxCfgBtn:hover{background:linear-gradient(rgba(236,90,163,0.95),rgba(224,80,152,0.85))}' +
      '#cxRunBtn:active,#cxToggleBtn:active,#cxCfgBtn:active{background:linear-gradient(rgba(0,0,0,0.12),rgba(0,0,0,0.12)),linear-gradient(rgba(236,90,163,0.95),rgba(224,80,152,0.85));box-shadow:inset 0 2px 4px rgba(150,30,90,0.3)}' +
      '#cxCfgBtn{margin-left:auto}' +
      '#cxLogs{padding:0 12px 8px;overflow-y:auto;max-height:220px}' +
      '#cxLogs div{color:#6b6670;margin:2px 0;border-left:3px solid rgba(228,146,184,0.5);padding-left:6px;word-break:break-all}' +
      '#cxLogs div.ok{border-color:#16a34a;color:#15803d}' +
      '#cxLogs div.warn{border-color:#d97706;color:#b45309}' +
      '#cxLogs div.err{border-color:#dc2626;color:#b91c1c}' +
      '#cxCfgPanel{position:fixed;right:16px;bottom:8px;width:400px;max-height:82vh;overflow-y:auto;background:linear-gradient(rgba(252,228,240,0.88),rgba(247,215,232,0.72));color:#3b3b43;border:1px solid rgba(255,255,255,0.6);border-radius:12px;padding:12px;z-index:2147483647;font:13px/1.5 "Microsoft YaHei";box-shadow:inset 0 1px 0 rgba(255,255,255,0.85),0 8px 32px rgba(160,60,120,0.22);backdrop-filter:blur(14px) saturate(160%)}' +
      '#cxCfgPanel .field{margin:10px 0;border-bottom:1px solid rgba(255,255,255,0.5);padding-bottom:10px}' +
      '#cxCfgPanel .label{font-weight:600;margin-bottom:4px}' +
      '#cxCfgPanel .hint{font-size:11px;color:#9a949c;margin-top:4px;line-height:1.5}' +
      '#cxCfgPanel input{width:100%;box-sizing:border-box;background:rgba(255,255,255,0.75);color:#3b3b43;border:1px solid rgba(255,255,255,0.6);border-radius:8px;padding:5px 8px}' +
      '#cxCfgPanel input:focus{outline:none;border-color:#ec4899}' +
      '#cxCfgPanel input[type=checkbox]{width:16px;height:16px;accent-color:#ec4899}' +
      '#cxCfgPanel select{width:100%;box-sizing:border-box;background:rgba(255,255,255,0.75);color:#3b3b43;border:1px solid rgba(255,255,255,0.6);border-radius:8px;padding:5px 8px}' +
      '#cxCfgPanel select:focus{outline:none;border-color:#ec4899}' +
      '#cxCfgPanel .btns{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}' +
      '#cxCfgPanel button{background:linear-gradient(rgba(238,120,180,0.72),rgba(224,100,165,0.55));border:1px solid rgba(255,255,255,0.55);color:#fff;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:13px;box-shadow:0 3px 10px rgba(200,110,155,0.3)}' +
      '#cxCfgPanel button:hover{background:linear-gradient(rgba(236,90,163,0.95),rgba(224,80,152,0.85))}' +
      '#cxCfgPanel button:active{background:linear-gradient(rgba(0,0,0,0.12),rgba(0,0,0,0.12)),linear-gradient(rgba(236,90,163,0.95),rgba(224,80,152,0.85));box-shadow:inset 0 2px 4px rgba(150,30,90,0.3)}' +
      '#cxCfgPanel button#cfgClose{background:transparent;color:#3b3b43;border:1px solid transparent;box-shadow:none}' +
      '#cxCfgPanel button#cfgClose:hover{background:linear-gradient(rgba(240,155,196,0.4),rgba(228,145,184,0.32));border-color:rgba(255,255,255,0.6)}' +
      '#cxCfgPanel button#cfgClose:active{background:linear-gradient(rgba(0,0,0,0.12),rgba(0,0,0,0.12)),linear-gradient(rgba(240,155,196,0.4),rgba(228,145,184,0.32))}';
    document.head.appendChild(style);
    document.body.appendChild(logPanel);
    log('刷课助手 v' + scriptVersion() + ' 已加载(看这一行确认版本)');
    document.getElementById('cxCfgBtn').addEventListener('click', showConfigUI);
    document.getElementById('cxRunBtn').addEventListener('click', togglePause);
    // 展开/收起日志(小按钮,表头其余区域留给拖拽)
    document.getElementById('cxToggleBtn').addEventListener('click', () => {
      const logsEl = document.getElementById('cxLogs');
      const hidden = logsEl.style.display === 'none';
      logsEl.style.display = hidden ? '' : 'none';
      document.getElementById('cxToggleBtn').textContent = hidden ? '▼' : '▲';
    });
    // 表头拖拽移动面板(按住表头空白处拖动;按钮区域不触发拖拽)
    const titleEl = document.getElementById('cxTitle');
    titleEl.addEventListener('mousedown', (e) => {
      if (e.target.closest('#cxRunBtn, #cxToggleBtn, #cxCfgBtn')) return;
      e.preventDefault();
      const rect = logPanel.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      logPanel.style.left = rect.left + 'px';
      logPanel.style.top = rect.top + 'px';
      logPanel.style.right = 'auto';
      logPanel.style.bottom = 'auto';
      const onMove = (ev) => {
        logPanel.style.left = (rect.left + ev.clientX - startX) + 'px';
        logPanel.style.top = (rect.top + ev.clientY - startY) + 'px';
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
    // 首次启动引导(显示在日志区顶部,滚动可见)
    if (!logLines.some((l) => l.line.includes('💡'))) {
      logLines.push({ line: '💡 进入课程默认暂停;点「▶」开始连续刷题(自动完成任务点并切换章节)', level: 'info' });
      logLines.push({ line: '⚙ 设置(每项都有说明) | 「⏸」暂停连续刷题 | ▼ 展开收起日志', level: 'info' });
      logLines.push({ line: '🤖 自动做题:请点 ⚙ → 勾选 AI 答题并填写 DeepSeek API Key', level: 'warn' });
    }
    const initLogs = document.getElementById('cxLogs');
    if (initLogs) initLogs.innerHTML = logLines.map((l) => `<div class="${l.level}">${l.line}</div>`).join('');
  }

  let PAUSED = false;
  function togglePause() {
    PAUSED = !PAUSED;
    saveRunState(!PAUSED);
    setStatus(PAUSED ? '已暂停' : '工作中');
    if (PAUSED) {
      log('⏸ 已暂停挂机(当前任务完成后停止;点「▶」继续)', 'warn');
    } else {
      log('▶ 已开始连续刷题(自动完成任务点并切换章节;点「⏸」暂停)', 'ok');
      requestChapterScan();
    }
  }

  function showConfigUI() {
    const existing = document.getElementById('cxCfgPanel');
    if (existing) { existing.remove(); return; }
    const panel = document.createElement('div');
    panel.id = 'cxCfgPanel';
    panel.innerHTML =
      '<div class="field"><div class="label">🎬 视频倍速</div>' +
        '<input id="cfgSpeed" type="number" step="0.25" min="1" max="2" value="' + CONFIG.speed + '">' +
        '<div class="hint">默认 2x(最快);1 = 原速最安全,2x 被检测风险最高,自行权衡</div></div>' +
      '<div class="field"><div class="label">🤖 AI 答题(DeepSeek)</div>' +
        '<input id="cfgAI" type="checkbox" ' + (CONFIG.aiEnabled ? 'checked' : '') + '>' +
        '<div class="hint">开启后,题库查不到的题目交给大模型自动作答(单选/判断接近 100%)。需在下方填写 API Key</div></div>' +
      '<div class="field"><div class="label">🔑 AI Key</div>' +
        '<input id="cfgAIKey" type="password" placeholder="sk-..." value="' + CONFIG.aiKey + '">' +
        '<div class="hint">到所选平台的官网注册并创建 API Key(sk- 开头)。只保存在你本机浏览器,不会上传;各平台注册地址见仓库 docs/get-api-key.md</div></div>' +
      '<div class="field"><div class="label">🏢 AI 平台</div>' +
        '<select id="cfgProvider">' +
        '<option value="deepseek">DeepSeek(推荐)</option>' +
        '<option value="siliconflow">硅基流动(注册送额度)</option>' +
        '<option value="minimax">MiniMax</option>' +
        '<option value="zhipu">智谱 AI</option>' +
        '<option value="qwen">通义千问</option>' +
        '<option value="kimi">Kimi(月之暗面)</option>' +
        '<option value="openai">OpenAI 官方</option>' +
        '<option value="custom">其他 / 自定义</option>' +
        '</select>' +
        '<div class="hint">选好平台后,下面的模型名和接口地址会自动填好,你只需填 Key。选"其他/自定义"时手动填下面两格</div></div>' +
      '<div class="field"><div class="label">🧠 AI 模型</div>' +
        '<input id="cfgAIModel" type="text" list="cxModelList" value="' + CONFIG.aiModel + '">' +
        '<datalist id="cxModelList"></datalist>' +
        '<button id="cfgFetchModels" type="button" style="margin-top:6px">📋 自动获取模型列表</button>' +
        '<div class="hint">先填好上方 Key 和接口地址,再点按钮:自动拉取该平台的可用模型,点输入框即可选择,无需手动抄模型名。拉取失败就手动填(各平台模型名见仓库 docs/get-api-key.md)</div></div>' +
      '<div class="field"><div class="label">🌐 AI 接口地址</div>' +
        '<input id="cfgAIUrl" type="text" value="' + CONFIG.aiUrl + '">' +
        '<div class="hint">OpenAI 兼容接口地址(以 /chat/completions 结尾)。默认 DeepSeek;MiniMax、智谱、硅基流动等平台的地址见仓库 docs/get-api-key.md</div></div>' +
      '<div class="field"><div class="label">🎭 故意答错率(%)</div>' +
        '<input id="cfgErrRate" type="number" step="1" min="0" max="20" value="' + Math.round(CONFIG.deliberateErrorRate * 100) + '">' +
        '<div class="hint">拟人化:真人不会全对。填 8 = 8% 概率故意答错(判断题反着点、单选题点错项);填 0 关闭;多选不受影响</div></div>' +
      '<div class="field"><div class="label">⏱ 每日刷课上限(分钟)</div>' +
        '<input id="cfgDaily" type="number" step="30" min="0" max="1440" value="' + CONFIG.dailyLimitMinutes + '">' +
        '<div class="hint">0 = 不限时长(当前默认);设正数则刷满该时长自动停止,第二天恢复。防"一天刷完"的异常曲线时可设 240</div></div>' +
      '<div class="field"><div class="label">📤 自动提交测验</div>' +
        '<input id="cfgSubmit" type="checkbox" ' + (CONFIG.autoSubmit ? 'checked' : '') + '>' +
        '<div class="hint">[本地增强] 全部题目都作答成功才自动提交(阈值 100%);有题没答上则暂存不交,回该章处理</div></div>' +
      '<div class="field"><div class="label">📖 自动切章</div>' +
        '<input id="cfgJump" type="checkbox" ' + (CONFIG.autoJump ? 'checked' : '') + '>' +
        '<div class="hint">本章任务点全部完成后,自动进入下一章继续刷</div></div>' +
      '<div class="field"><div class="label">📡 状态上报地址(调试用)</div>' +
        '<input id="cfgReport" type="text" placeholder="http://127.0.0.1:8790/report" value="' + CONFIG.reportUrl + '">' +
        '<div class="hint">留空 = 关闭。填入本机监听地址后,脚本会把当前页面状态(视频进度/任务点/题目容器/最近日志)定时推过去,方便本机程序或 AI 直接读真实状态。只发往你自己填的地址,不经过任何第三方服务器</div></div>' +
      '<div class="field"><div class="label">📋 导出已收集题目</div>' +
        '<button id="cfgExport" type="button">复制题目数据</button>' +
        '<div class="hint">把做过的所有题目(题干+选项+答案)复制到剪贴板,可发给 AI 整理成考前手册;也可以拿去做题库备份</div></div>' +
      '<div class="btns"><button id="cfgClose">关闭</button><button id="cfgSave">保存</button></div>';
    document.body.appendChild(panel);
    document.getElementById('cfgSave').addEventListener('click', () => {
      CONFIG.speed = parseFloat(document.getElementById('cfgSpeed').value) || 1;
      if (CONFIG.speed < 1) CONFIG.speed = 1;
      if (CONFIG.speed > 2) CONFIG.speed = 2;
      CONFIG.aiEnabled = document.getElementById('cfgAI').checked;
      CONFIG.aiKey = document.getElementById('cfgAIKey').value.trim();
      CONFIG.aiModel = document.getElementById('cfgAIModel').value.trim() || 'deepseek-reasoner';
      CONFIG.aiUrl = document.getElementById('cfgAIUrl').value.trim() || 'https://api.deepseek.com/v1/chat/completions';
      CONFIG.deliberateErrorRate = (parseFloat(document.getElementById('cfgErrRate').value) || 0) / 100;
      CONFIG.dailyLimitMinutes = parseFloat(document.getElementById('cfgDaily').value) || 0;
      CONFIG.autoSubmit = document.getElementById('cfgSubmit').checked;
      CONFIG.autoJump = document.getElementById('cfgJump').checked;
      CONFIG.reportUrl = document.getElementById('cfgReport').value.trim();
      saveConfig(CONFIG);
      log('配置已保存(倍速 ' + CONFIG.speed + 'x, AI ' + (CONFIG.aiEnabled ? '开' : '关') + ')', 'ok');
      panel.remove();
    });
    document.getElementById('cfgClose').addEventListener('click', () => panel.remove());
    document.getElementById('cfgExport').addEventListener('click', exportQuestions);
    // 平台预设:选平台自动填接口地址和默认模型
    const PROVIDERS = {
      deepseek: { url: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-reasoner' },
      siliconflow: { url: 'https://api.siliconflow.cn/v1/chat/completions', model: 'deepseek-ai/DeepSeek-V3' },
      minimax: { url: 'https://api.minimaxi.com/v1/chat/completions', model: 'MiniMax-Text-01' },
      zhipu: { url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-plus' },
      qwen: { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus' },
      kimi: { url: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k' },
      openai: { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
      custom: { url: '', model: '' }
    };
    document.getElementById('cfgProvider').addEventListener('change', (e) => {
      const p = PROVIDERS[e.target.value] || PROVIDERS.custom;
      document.getElementById('cfgAIUrl').value = p.url;
      document.getElementById('cfgAIModel').value = p.model;
    });
    // 自动拉取模型列表:调 OpenAI 兼容的 /models 接口,填充下拉候选
    document.getElementById('cfgFetchModels').addEventListener('click', async () => {
      const base = document.getElementById('cfgAIUrl').value.trim();
      const key = document.getElementById('cfgAIKey').value.trim();
      const btn = document.getElementById('cfgFetchModels');
      if (!base) { log('请先填写 AI 接口地址', 'warn'); return; }
      const modelsUrl = base.replace(/\/chat\/completions\/?$/, '/models');
      btn.disabled = true;
      const old = btn.textContent;
      btn.textContent = '拉取中...';
      try {
        const text = await cxFetch(modelsUrl, { method: 'GET', headers: { 'Authorization': 'Bearer ' + key }, timeout: 15000 });
        const obj = JSON.parse(text);
        const list = (obj.data || []).map((m) => m.id).filter(Boolean);
        if (list.length) {
          const dl = document.getElementById('cxModelList');
          dl.innerHTML = list.map((id) => '<option value="' + String(id).replace(/"/g, '') + '"></option>').join('');
          log('✅ 已拉取 ' + list.length + ' 个模型:点输入框右侧箭头选择', 'ok');
        } else {
          log('该平台未返回模型列表,请手动填写', 'warn');
        }
      } catch (e) {
        log('拉取失败(该平台可能不支持 /models 接口),请手动填写模型名', 'warn');
      }
      btn.disabled = false;
      btn.textContent = old;
    });
  }

  /* ==================== 答案通道 ==================== */
  // 免费题库站(协议参考社区成熟脚本,无 token 时部分接口仍返回免费额度答案)
  async function channelTikuHai(q) {
    try {
      const res = JSON.parse(await cxFetch('http://api.tikuhai.com/search', {
        method: 'POST',
        data: JSON.stringify({ question: q.question, type: q.type }),
        headers: { 'Content-Type': 'application/json' }
      }));
      if (res.code === -1) return { form: '题库海', answer: String(res.msg || '').split('#') };
      const a = (res.data && res.data.answer) || res.msg || '';
      return { form: '题库海', answer: String(a).split('#') };
    } catch (e) { return { form: '题库海', answer: [] }; }
  }
  async function channelYizhi(q) {
    try {
      const ip = Array.from({ length: 4 }, () => Math.floor(255 * Math.random())).join('.');
      const res = JSON.parse(await cxFetch('http://cx.icodef.com/wyn-nb?v=4', {
        method: 'POST',
        data: JSON.stringify({ question: q.question }),
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, 'X-Real-IP': ip }
      }));
      if (res.code !== 1) return { form: '一之题库', answer: [] };
      let data = String(res.data || '').replace(/javascript:void\(0\);/g, '').replace(/\n/g, '').trim();
      if (/(叛逆|公众号|李恒雅|一之)/.test(data)) return { form: '一之题库', answer: [] };
      return { form: '一之题库', answer: data.split('#') };
    } catch (e) { return { form: '一之题库', answer: [] }; }
  }
  async function channelYanxi(q) {
    try {
      const res = JSON.parse(await cxFetch('https://tk.enncy.cn/query', {
        method: 'POST',
        data: JSON.stringify({ title: q.question }),
        headers: { 'Content-Type': 'application/json' }
      }));
      if (res.code !== 1) return { form: '言溪题库', answer: [] };
      return { form: '言溪题库', answer: String(res.data.answer || '').split('#') };
    } catch (e) { return { form: '言溪题库', answer: [] }; }
  }
  async function channelMuketool(q) {
    try {
      const res = JSON.parse(await cxFetch('https://api.muketool.com/cx/v2/query', {
        method: 'POST',
        data: JSON.stringify({ question: q.question, type: parseInt(q.type, 10) || 0 }),
        headers: { 'Content-Type': 'application/json' }
      }));
      if (res.code !== 1) return { form: '木课工具', answer: [] };
      return { form: '木课工具', answer: String(res.data || '').split('#') };
    } catch (e) { return { form: '木课工具', answer: [] }; }
  }
  let aiFailCount = 0;
  let aiCooldownUntil = 0;
  let aiCooldownWarned = false;
  /* ---------- [本地增强] 视觉通道: 图片下载转 base64 dataURL,支持缓存 ---------- */
  const imgDataCache = new Map(); // url -> dataURL | null
  function guessImageMime(url, ct) {
    const m = String(ct || '').match(/image\/[a-z0-9.+-]+/i);
    if (m) return m[0].toLowerCase();
    const u = String(url || '').toLowerCase();
    if (/\.jpe?g(\?|$)/.test(u)) return 'image/jpeg';
    if (/\.gif(\?|$)/.test(u)) return 'image/gif';
    if (/\.webp(\?|$)/.test(u)) return 'image/webp';
    if (/\.bmp(\?|$)/.test(u)) return 'image/bmp';
    return 'image/png';
  }
  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  // 学习通 /ananas/latex 响应头写 image/jpeg 实际是 PNG: 按文件头判断真实类型
  function sniffImageMime(buf) {
    try {
      const b = new Uint8Array(buf, 0, Math.min(buf.byteLength || buf.length || 0, 16));
      if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
      if (b[0] === 0xFF && b[1] === 0xD8) return 'image/jpeg';
      if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
      if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
      if (b[0] === 0x42 && b[1] === 0x4D) return 'image/bmp';
    } catch (e) { /* ignore */ }
    return '';
  }
  // 学习通公式图有时只有十几像素高(黑字透明底): 放大并铺白底,便于视觉模型辨认
  function upscaleImageDataUrl(dataUrl) {
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
            if (!w || !h || Math.max(w, h) >= 90) { resolve(dataUrl); return; }
            const s = Math.max(2, Math.ceil(120 / Math.max(w, h)));
            const c = document.createElement('canvas');
            c.width = w * s; c.height = h * s;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, c.width, c.height);
            resolve(c.toDataURL('image/png'));
          } catch (e) { resolve(dataUrl); }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      } catch (e) { resolve(dataUrl); }
    });
  }
  async function fetchImageDataUrl(url) {
    if (imgDataCache.has(url)) return imgDataCache.get(url);
    let dataUrl = null;
    const maxBytes = 4 * 1024 * 1024;
    let abs = url;
    try { abs = new URL(url, location.href).href; } catch (e) { /* ignore */ }
    try {
      // 同源图片用页面 fetch(带登录态)最稳
      if (new URL(abs).origin === location.origin) {
        const r = await fetch(abs, { credentials: 'include' });
        if (r.ok) {
          const ab = await r.arrayBuffer();
          if (ab.byteLength > 0 && ab.byteLength <= maxBytes) {
            const mime = sniffImageMime(ab) || guessImageMime(abs, r.headers.get('content-type') || '');
            if (/^image\//.test(mime)) dataUrl = 'data:' + mime + ';base64,' + arrayBufferToBase64(ab);
          }
        }
      }
    } catch (e) { dataUrl = null; }
    if (!dataUrl && typeof GM_xmlhttpRequest !== 'undefined') {
      // 跨域图片走油猴请求(需 @connect *)
      dataUrl = await new Promise((resolve) => {
        try {
          GM_xmlhttpRequest({
            method: 'GET', url: abs, responseType: 'arraybuffer', timeout: 20000,
            headers: {
              'Referer': location.origin + '/',
              'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
            },
            onload: (res) => {
              try {
                if (res.status !== 200 || !res.response || res.response.byteLength > maxBytes) { resolve(null); return; }
                const ct = (res.responseHeaders || '').match(/content-type:\s*([^\r\n;]+)/i);
                const mime = sniffImageMime(res.response) || guessImageMime(abs, ct ? ct[1] : '');
                if (!/^image\//.test(mime)) { resolve(null); return; }
                resolve('data:' + mime + ';base64,' + arrayBufferToBase64(res.response));
              } catch (e) { resolve(null); }
            },
            onerror: () => resolve(null), ontimeout: () => resolve(null)
          });
        } catch (e) { resolve(null); }
      });
    }
    if (dataUrl) dataUrl = await upscaleImageDataUrl(dataUrl);
    imgDataCache.set(url, dataUrl || null);
    return dataUrl || null;
  }
  async function prepareVisionParts(q) {
    const imgs = (q.images || []).slice(0, 8);
    const parts = []; let fail = 0;
    for (const im of imgs) {
      const d = await fetchImageDataUrl(im.url);
      if (d) parts.push({ type: 'image_url', image_url: { url: d } });
      else fail++;
    }
    return { parts, fail, total: imgs.length };
  }
  // 校验解析出的答案是否与选项数量/格式匹配;不匹配则重试,绝不再拿 "H" 之类乱填
  function aiIsValidAnswer(q, ans) {
    const t = String(q.type);
    const n = (q.options || []).length;
    if (t === '0') return ans.length === 1 && /^[A-H]$/.test(ans[0]) && ans[0].charCodeAt(0) - 65 < n;
    if (t === '1') {
      if (!ans.length) return false;
      const seen = new Set();
      for (const a of ans) {
        if (!/^[A-H]$/.test(a) || a.charCodeAt(0) - 65 >= n || seen.has(a)) return false;
        seen.add(a);
      }
      return true;
    }
    if (t === '3') return ans.length === 1 && /^(正确|错误)$/.test(ans[0]);
    return ans.length > 0;
  }
  function aiRequestOnce(q, userContent, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const data = JSON.stringify({
        model: CONFIG.aiModel,
        messages: [
          { role: 'system', content: opts.system || '你是严谨的答题助手。先在内部充分推理并逐项核对,确保答案准确。最终回复的第一个字符必须是最终答案,严禁输出思考过程、解释、重复题目或任何多余内容。' },
          { role: 'user', content: userContent }
        ],
        temperature: (typeof opts.temperature === 'number') ? opts.temperature : 0.1,
        max_tokens: opts.maxTokens || 8192,
        // 本地增强: DeepSeek 最高推理档(max); 非 DeepSeek 接口/模型不传
        reasoning_effort: (/api\.deepseek\.com/i.test(CONFIG.aiUrl) && /^deepseek/i.test(CONFIG.aiModel)) ? 'max' : undefined
      });
      GM_xmlhttpRequest({
        method: 'POST',
        url: CONFIG.aiUrl,
        data,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + CONFIG.aiKey },
        timeout: 240000,
        onload: (res) => {
          try {
            if (res.status !== 200) {
              resolve({ ok: false, err: `HTTP ${res.status}: ${String(res.responseText).slice(0, 180)}` });
              return;
            }
            const obj = JSON.parse(res.responseText);
            let content = ((obj.choices && obj.choices[0] && obj.choices[0].message && obj.choices[0].message.content) || '').trim();
            // 推理模型有时把结论放在 reasoning_content、content 留空——取推理末尾作答案
            if (!content) {
              const rc = ((obj.choices && obj.choices[0] && obj.choices[0].message && obj.choices[0].message.reasoning_content) || '').trim();
              content = rc.slice(-300);
            }
            if (!content) { resolve({ ok: false, err: '返回内容为空' }); return; }
            resolve({ ok: true, content });
          } catch (e) {
            resolve({ ok: false, err: '解析失败: ' + (e.message || e) });
          }
        },
        onerror: () => resolve({ ok: false, err: '网络错误' }),
        ontimeout: () => resolve({ ok: false, err: '超时(240s)' })
      });
    });
  }
  async function channelAI(q, feedback) {
    if (Date.now() < aiCooldownUntil) {
      if (!aiCooldownWarned) {
        aiCooldownWarned = true;
        log('AI 通道冷却中(连续失败后暂停 10 分钟),请检查 ⚙ 里的 Key/平台/接口地址/模型', 'warn');
      }
      return { form: 'AI(冷却中)', answer: [] };
    }
    let prompt = buildAIPrompt(q);
    if (feedback) prompt += '\n\n' + feedback;
    const vision = await prepareVisionParts(q);
    log(`📨 题干识别(${String(q.type) === '0' ? '单选' : String(q.type) === '1' ? '多选' : String(q.type) === '3' ? '判断' : '题型' + q.type}): ${String(q.question).replace(/\s+/g, ' ').slice(0, 60)}${(q.images || []).length ? ` [含图${(q.images || []).length}]` : ''}`, 'info');
    if (vision.parts.length) log(`🖼 本题附 ${vision.parts.length} 张图片交给视觉模型(deepseek-flash)`, 'info');
    if (vision.fail) log(`⚠ 有 ${vision.fail} 张图片获取失败,仅用文字作答`, 'warn');
    const withVision = vision.parts.length
      ? [{ type: 'text', text: prompt }, ...vision.parts]
      : prompt;
    let lastErr = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      let userContent = withVision;
      if (attempt > 0) {
        const n = (q.options || []).length;
        const range = n ? 'A-' + String.fromCharCode(64 + Math.min(n, 8)) : 'A-H';
        const hint = String(q.type) === '1'
          ? `\n\n注意:上一次回复无法匹配选项。本题只有 ${n} 个选项(${range}),请只回复所有正确选项的字母组合(如 ABD),不要任何解释。`
          : String(q.type) === '0'
            ? `\n\n注意:上一次回复不是本题的有效选项。本题只有 ${n} 个选项(${range}),请只回复唯一正确选项的一个字母,不要任何解释。`
            : '\n\n注意:上一次回复格式不符合要求。请严格按题目要求只输出最终答案,不要输出任何解释。';
        userContent = vision.parts.length ? [{ type: 'text', text: prompt + hint }, ...vision.parts] : (prompt + hint);
      }
      const r = await aiRequestOnce(q, userContent);
      if (!r.ok) { lastErr = r.err; break; }
      const ans = parseAIAnswer(q.type, r.content);
      if (aiIsValidAnswer(q, ans)) {
        aiFailCount = 0; aiCooldownUntil = 0; aiCooldownWarned = false;
        return { form: 'AI', answer: ans };
      }
      lastErr = `回复无法匹配选项/格式: "${r.content.slice(0, 40).replace(/\s+/g, ' ')}"`;
      if (attempt === 0) log('⚠ ' + lastErr + ',换一种提示重试一次...', 'warn');
    }
    aiFailCount++;
    log(`AI 请求失败(${aiFailCount}/3): ${lastErr}`, 'err');
    if (aiFailCount >= 3) {
      aiCooldownUntil = Date.now() + 10 * 60 * 1000;
      aiCooldownWarned = false;
      aiFailCount = 0;
      log('AI 通道连续失败 3 次,暂停 10 分钟后自动重试。常见原因:Key 错误/余额不足/接口地址或模型名填错', 'warn');
    }
    return { form: 'AI', answer: [] };
  }

  function buildAIPrompt(q) {
    const options = q.options || [];
    const n = options.length;
    const range = n ? 'A-' + String.fromCharCode(64 + Math.min(n, 8)) : 'A-H';
    const opts = options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n');
    const hasImg = (q.images || []).length > 0;
    const imgNote = hasImg ? '\n本题附有图片,请结合图片中的图形/表格/公式与文字一起理解。' : '';
    const base = '你是一位专业的学习辅导老师,知识面广。题目里的公式用 $...$ LaTeX 表示。规则:你的回复必须以最终答案开头(第一个字符就是答案),只输出答案本身,不要任何解释、思考或多余文字。' + imgNote;
    switch (String(q.type)) {
      case '3': return `${base}\n判断题。题目:${q.question}\n只输出"正确"或"错误"。`;
      case '1': return `${base}\n多选题。题目:${q.question}\n选项:\n${opts}\n只输出所有正确选项的字母组合(如 ABD)。多选题必须选全所有正确选项,漏选或多选均不得分。本题共 ${n} 个选项,答案只能由 ${range} 中的字母组成。`;
      case '2': return `${base}\n填空题(数学/专业课)。题面里的 $...$ 是 LaTeX 公式,\\overline{z} 或 \\bar{z} 表示复共轭。请先正确识别题目的完整公式,在内部严谨计算/化简并核对符号、共轭与极限方向。题目:${q.question}\n只输出每个空的最终答案,要写成正常人手动填空的写法:零写 0(不要写“零”),复数写 -i(不要写 -\\mathrm{i}),分数写 1/2;不要带 $、\\(、\\)、\\[、\\]、\\mathrm、\\text、答案: 等任何包装或 LaTeX 排版命令;多个空用 | 分隔;不要解释。`;
      case '0': return `${base}\n单选题。题目:${q.question}\n选项:\n${opts}\n只输出正确选项的字母(如 C)。请仔细排除干扰项,必要时先计算/验证再作答。本题共 ${n} 个选项,答案只能是 ${range} 中的一个字母。`;
      default: return `${base}\n简答题。题目:${q.question}\n输出完整答案:若题目要求字数(例如"不少于800字""800字以上"),必须写够该字数;直接给正文,不要"以下是""简答如下"之类的开场白,也不要写提纲。`;
    }
  }

  function parseAIAnswer(type, content) {
    content = String(content).trim();
    const normLetter = (c) => c.toUpperCase();
    // 取开头的选项字母串: "ABD" / "A,B,D" / "**C**" / "(C)"
    const leadingLetters = (s) => {
      const t = s.replace(/^[\s\*`"'“”‘’（(\[【]+/, '');
      const m = t.match(/^([A-Ha-h](?:[\s,，、;；\/&和与]*[A-Ha-h])*)/);
      if (!m) return [];
      return Array.from(new Set((m[1].match(/[A-Ha-h]/g) || []).map(normLetter)));
    };
    switch (String(type)) {
      case '3': {
        const s = content.replace(/\s+/g, '');
        // 先判否定,避免“不正确/不对”被“对”误命中
        if (/^(错误|错|否|×|✗|✘|F|False|不正确|不对)/i.test(s)) return ['错误'];
        if (/^(正确|对|是|√|✓|✔|T|True)/i.test(s)) return ['正确'];
        if (/不正确|不对|错误|不是|false/i.test(s)) return ['错误'];
        if (/正确|true/i.test(s)) return ['正确'];
        return [content];
      }
      case '1': {
        let ls = leadingLetters(content);
        if (!ls.length) {
          const m = content.match(/[A-Ha-h]/g);
          ls = m ? Array.from(new Set(m.map(normLetter))) : [];
        }
        ls = ls.filter((c) => c >= 'A' && c <= 'H').sort();
        return ls.length ? ls : [content];
      }
      case '0': {
        const ls = leadingLetters(content);
        if (ls.length) return [ls[0]];
        const m = content.match(/(?:答案|选项|应选|选)\s*(?:是|为|:|：)?\s*[\*`"'（(\[]*\s*([A-Ha-h])(?![A-Za-z])/);
        if (m) return [normLetter(m[1])];
        return [content];
      }
      case '2': return content.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
      default: return [content];
    }
  }

  /* ==================== 一次性任务:三路独立交叉验证 + 人工可填答案 ==================== */
  function isHumanTypableFill(s) {
    if (!s || typeof s !== 'string') return false;
    if (s.length > 500) return false;
    if (/[\\$`]|[\u0000-\u001f\u007f]/.test(s)) return false;           // 不允许 LaTeX/代码围栏/控制字符
    if (/(?:\\[A-Za-z]+|\\[()[\]]|\^\s*\{)/.test(s)) return false;
    if (/(?:frac|sqrt|mathrm|textrm|textbf|mathbf|mathit|operatorname|begin|end)\s*\{/i.test(s)) return false;
    return true;
  }
  function humanizeFillAnswer(raw) {
    let t = String(raw == null ? '' : raw).trim();
    if (!t) return '';
    if (/\\begin\s*\{|\\end\s*\{/.test(t)) return ''; // 矩阵/方程组环境无法安全转成单行纯文本
    t = t.replace(/^```(?:json|text)?\s*/i, '').replace(/\s*```$/i, '').trim();
    t = t.replace(/^(?:最终)?答案\s*[:：]\s*/i, '').replace(/^我的答案\s*[:：]?\s*/i, '').trim();
    for (let i = 0; i < 4; i++) {
      t = t.replace(/^第[一二三四五六七八九十0-9]+空\s*[:：]?\s*/i, '').trim();
      t = t.replace(/^`+|`+$/g, '').trim();
      t = t.replace(/^\$\$?([\s\S]*?)\$\$?$/, '$1').trim();
      t = t.replace(/^\\\(([\s\S]*?)\\\)$/, '$1').trim();
      t = t.replace(/^\\\[([\s\S]*?)\\\]$/, '$1').trim();
    }
    t = t.replace(/\*\*([^*]+)\*\*/g, '$1');
    // 反复拆常见 LaTeX 外壳;保留嵌套分数的可读括号
    for (let i = 0; i < 8; i++) {
      const before = t;
      t = t.replace(/\\begin\s*\{[^{}]*\}|\\end\s*\{[^{}]*\}/g, '');
      t = t.replace(/\\(?:mathrm|textrm|textbf|mathbf|mathit|mathsf|mathtt|operatorname|rm|bf|it|text|mbox|hbox)\s*\{([^{}]*)\}/g, '$1');
      t = t.replace(/\\(?:displaystyle|textstyle|scriptstyle|limits|nolimits)\s*/g, '');
      t = t.replace(/\\(?:left|right|big|Big|bigg|Bigg)\s*/g, '');
      t = t.replace(/\\(?:quad|qquad)\b/g, ' ');
      t = t.replace(/\\[,;:!]/g, '');
      t = t.replace(/\^\s*\{\s*\\circ\s*\}/g, '°');
      t = t.replace(/\\sqrt\s*\{([^{}]+)\}/g, (m, a) => {
        a = a.trim();
        return /^[\w.]+$/.test(a) ? '√' + a : '√(' + a + ')';
      });
      t = t.replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, (m, a, b) => {
        a = a.trim(); b = b.trim();
        const sa = /^-?[\w.√π∞]+$/.test(a), sb = /^-?[\w.√π∞]+$/.test(b);
        return (sa ? a : '(' + a + ')') + '/' + (sb ? b : '(' + b + ')');
      });
      t = t.replace(/\\overline\s*\{([^{}]+)\}/g, '$1\u0304').replace(/\\bar\s*\{([^{}]+)\}/g, '$1\u0304').replace(/\\vec\s*\{([^{}]+)\}/g, '$1\u20d7');
      if (t === before) break;
    }
    const cmds = {
      infty: '∞', pi: 'π', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', sigma: 'σ', phi: 'φ', omega: 'ω',
      times: '×', div: '÷', cdot: '·', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', sim: '∼',
      to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
      cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅', because: '∵', therefore: '∴', angle: '∠', triangle: '△', perp: '⊥', parallel: '∥',
      sum: 'Σ', prod: '∏', int: '∫', partial: '∂', nabla: '∇', ldots: '…', cdots: '…', dots: '…', circ: '°',
      sin: 'sin', cos: 'cos', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'csc', ln: 'ln', log: 'log', lg: 'lg', exp: 'exp', lim: 'lim', max: 'max', min: 'min'
    };
    t = t.replace(/\\([A-Za-z]+)\b/g, (m, name) => Object.prototype.hasOwnProperty.call(cmds, name) ? cmds[name] : m);
    if (/\\[A-Za-z]+/.test(t)) return '';
    t = t.replace(/\\[,;:!\s]/g, ' ');
    t = t.replace(/\^\s*\{\s*([^{}]+)\s*\}/g, '^$1').replace(/_\s*\{\s*([^{}]+)\s*\}/g, '_$1');
    t = t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const cn = { '零': '0', '〇': '0', '一': '1', '二': '2', '两': '2', '三': '3', '四': '4', '五': '5', '六': '6', '七': '7', '八': '8', '九': '9', '十': '10' };
    if (Object.prototype.hasOwnProperty.call(cn, t)) t = cn[t];
    const cnNeg = t.match(/^负\s*(零|〇|一|二|两|三|四|五|六|七|八|九|十)$/);
    if (cnNeg) t = '-' + cn[cnNeg[1]];
    t = t.replace(/\s+/g, ' ').trim();
    t = t.replace(/\s*([+\-*/=<>^_])\s*/g, '$1');
    t = t.replace(/\s*([π√∞≤≥≠≈×÷·±])\s*/g, '$1');
    t = t.replace(/^[“"'‘’]+|[“"'‘’]+$/g, '').trim();
    return t;
  }
  function parseStrictFillResponse(content, blankCount) {
    const n = Math.max(1, parseInt(blankCount, 10) || 1);
    let s = String(content == null ? '' : content).trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    let arr = null;
    const a = s.indexOf('['), b = s.lastIndexOf(']');
    if (a >= 0 && b > a) {
      try { const j = JSON.parse(s.slice(a, b + 1)); if (Array.isArray(j)) arr = j.map((x) => String(x == null ? '' : x)); } catch (e) { /* 继续兜底 */ }
    }
    if (!arr) {
      if (n === 1) arr = [s.replace(/^["']|["']$/g, '').trim()];
      else {
        const parts = s.split(/\s*(?:\|\|\||[|｜])\s*/).map((x) => x.trim());
        if (parts.length === n) arr = parts;
      }
    }
    if (!arr) return { ok: false, err: '填空题回复不是有效数组' };
    if (arr.length !== n) return { ok: false, err: `填空数组长度 ${arr.length} ≠ 空数 ${n}` };
    const out = [];
    for (const x of arr) {
      const h = humanizeFillAnswer(x);
      if (!isHumanTypableFill(h)) return { ok: false, err: '填空题答案不是人工可直接键入的格式' };
      out.push(h);
    }
    return { ok: true, answers: out };
  }
  function parseStrictAnswer(q, content) {
    const t = String(q.type);
    if (t === '2') return parseStrictFillResponse(content, q.tiankongSize || 1);
    const ans = parseAIAnswer(t, content);
    if (!aiIsValidAnswer(q, ans)) return { ok: false, err: '回复格式/选项无效' };
    if (t === '0' || t === '1' || t === '3') return { ok: true, answers: ans };
    const cleanAns = ans.map((x) => String(x || '').trim()).filter(Boolean);
    if (!cleanAns.length) return { ok: false, err: '回复为空' };
    return { ok: true, answers: cleanAns };
  }
  function canonicalStrictAnswer(q, ans) {
    const t = String(q.type);
    if (t === '0') return String(ans[0] || '');
    if (t === '1') return Array.from(new Set((ans || []).map(String))).sort().join('');
    if (t === '3') return String(ans[0] || '');
    if (t === '2') return JSON.stringify((ans || []).map((x) => humanizeFillAnswer(x)));
    return (ans || []).join('\n').replace(/\s+/g, ' ').trim();
  }
  function formatStrictAns(q, ans) {
    const t = String(q.type);
    if (t === '1') return (ans || []).slice().sort().join('');
    if (t === '2') return (ans || []).join(' | ');
    return String((ans || [])[0] || '');
  }
  const STRICT_METHODS = [
    { name: '方法A-正向独立求解', desc: '不要猜测。独立从定义、公式和题目条件一步步推导/计算，必要时代入所有选项检验。' },
    { name: '方法B-反向检验排除', desc: '换用逆向思维：逐项代入/排除所有选项，或用反例、边界条件和必要条件检验，再独立确认答案。' },
    { name: '方法C-换解复算核查', desc: '再用一种不同的思路独立复算一遍，重点核对符号、约分、单位、空位数量、多选漏选、题目要求的小数/文字格式。' }
  ];
  function buildStrictPrompt(q, method, round, feedback) {
    let p = buildAIPrompt(q);
    const t = String(q.type);
    if (t === '2') {
      const n = Math.max(1, parseInt(q.tiankongSize || 1, 10) || 1);
      p += `\n\n【只有一次提交机会·三路交叉验证】本题请使用「${method.name}」：${method.desc}`;
      p += `\n输出格式(最高优先级,覆盖上面的分隔符要求)：只输出一个 JSON 字符串数组,长度必须正好是 ${n},每个元素对应一个空的最终答案;不要输出解释、Markdown代码围栏或任何数组以外的字符。例如:${n === 1 ? '["0.7"]' : '["0.0345","2"]'}`;
      p += `\n每个元素必须是正常人用键盘/输入法能直接输入的纯文本答案:数字写普通数字(如0.7、-2)、分数写 a/b、复数写 -i、中文写汉字;禁止输出任何LaTeX命令(如\\frac、\\sqrt、\\mathrm、\\text)、$、\\(...\\)、MathJax源码、答案标签、单位解释或空字符。按题目顺序每个空只给一个最终答案。`;
    } else if (t === '0' || t === '1' || t === '3') {
      p += `\n\n【只有一次提交机会·三路交叉验证】本题请使用「${method.name}」：${method.desc} 最终只回复题面要求的答案本身,不要解释。`;
    } else {
      p += `\n\n【只有一次提交机会·三路交叉验证】本题请使用「${method.name}」：${method.desc} 请给出完整、可直接提交的最终答案,不要解释过程。`;
    }
    if ((q.images || []).length) {
      p += `\n本题共 ${q.images.length} 张图片,题面/选项里的 [图片] 占位按出现顺序分别对应附图 [题图1] 到 [题图${q.images.length}];请把图片里的公式、选项文字与题面对应起来再作答。`;
    }
    if (round > 0) p += `\n这是第 ${round + 1} 轮独立复核：不要依赖任何上一轮结论,重新从头严谨计算/核验;仍只输出最终答案。`;
    if (feedback) p += `\n【重做订正反馈】${feedback}`;
    return p;
  }
  async function prepareStrictVisionParts(q) {
    const out = [];
    const imgs = (q.images || []).slice(0, 8);
    let fail = 0;
    for (let i = 0; i < imgs.length; i++) {
      const d = await fetchImageDataUrl(imgs[i].url);
      if (d) { out.push({ type: 'text', text: `[题图${i + 1}]` }); out.push({ type: 'image_url', image_url: { url: d } }); }
      else fail++;
    }
    return { parts: out, fail, total: imgs.length };
  }
  async function askStrictAI(q, method, vision, round, feedback) {
    const basePrompt = buildStrictPrompt(q, method, round, feedback);
    const system = '你是极其严谨的应试解题专家。每道题都有且只有一次提交机会,必须独立、多角度核验后给出最可能满分的最终答案。严格按用户要求的最终输出格式作答,绝对不要输出思考过程或解释。';
    let lastErr = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      let prompt = basePrompt;
      if (attempt > 0) prompt += '\n格式提醒:上一次回复无效或无法解析。请严格只按题目要求的最终格式输出,不要添加解释、代码围栏或多余文字。';
      const userContent = vision.parts.length
        ? [{ type: 'text', text: prompt }, ...vision.parts]
        : prompt;
      const r = await aiRequestOnce(q, userContent, { system });
      if (!r.ok) { lastErr = r.err; continue; }
      const parsed = parseStrictAnswer(q, r.content);
      if (parsed.ok) return { ok: true, method: method.name, answer: parsed.answers, raw: r.content };
      lastErr = parsed.err + '("' + String(r.content || '').slice(0, 80).replace(/\s+/g, ' ') + '")';
    }
    return { ok: false, method: method.name, err: lastErr || '未知错误' };
  }
  // 严格模式:三种不同方法各独立作答一轮;首轮 3/3 一致才直接采用;
  // 不一致则再用三种方法独立复核(最多三轮/9票),二轮需≥4票且过半,三轮需≥5票且过半;达不到不猜、不提交。
  async function getStrictAnswers(q, label, opts) {
    opts = opts || {};
    if (!CONFIG.aiEnabled || !CONFIG.aiKey) return { ok: false, reason: 'AI 未启用或未填写 Key' };
    if (CONFIG.strictCrossCheck === false) {
      const r = await channelAI(q);
      const ans = filterAnswers(r.answer);
      return ans.length ? { ok: true, answers: ans, votes: 1, total: 1, rounds: 1, relaxed: true } : { ok: false, reason: '普通AI未返回有效答案' };
    }
    const vision = await prepareStrictVisionParts(q);
    if (vision.fail) {
      log(`⛔ ${label || '本题'} 有 ${vision.fail}/${vision.total} 张图片读取失败;严格模式不靠文字瞎猜,本题停止并阻止提交`, 'err');
      return { ok: false, reason: `图片读取失败(${vision.fail}/${vision.total})` };
    }
    const votes = new Map();
    let totalValid = 0;
    for (let round = 0; round < 3; round++) {
      if (PAUSED) return { ok: false, reason: '已暂停' };
      const rs = await Promise.all(STRICT_METHODS.map((m) => askStrictAI(q, m, vision, round, opts.feedback)));
      const summary = [];
      for (const r of rs) {
        if (r.ok) {
          const key = canonicalStrictAnswer(q, r.answer);
          let e = votes.get(key);
          if (!e) { e = { count: 0, answer: r.answer }; votes.set(key, e); }
          e.count++; totalValid++;
          summary.push(`${r.method.slice(0, 4)}=${formatStrictAns(q, r.answer).slice(0, 80)}`);
        } else {
          summary.push(`${r.method.slice(0, 4)}=✗(${String(r.err || '失败').slice(0, 60)})`);
        }
      }
      let best = null;
      for (const [key, e] of votes) if (!best || e.count > best.count) best = { key, count: e.count, answer: e.answer };
      log(`🧪 ${label || '本题'} 第${round + 1}轮 | ${summary.join(' | ')}`, 'info');
      if (round === 0 && totalValid === 3 && votes.size === 1 && best.count === 3) {
        return { ok: true, answers: best.answer, votes: best.count, total: totalValid, rounds: 1 };
      }
      if (round >= 1) {
        const threshold = round === 1 ? 4 : 5;
        if (best && best.count >= threshold && best.count > totalValid / 2 + 0.01) {
          log(`✅ ${label || '本题'} 经 ${round + 1} 轮交叉验证达成多数:${best.count}/${totalValid} 票一致`, 'ok');
          return { ok: true, answers: best.answer, votes: best.count, total: totalValid, rounds: round + 1 };
        }
      }
      if (round === 0 && totalValid === 0) {
        return { ok: false, reason: '三种方法均调用失败:' + String(rs[0].err || '未知').slice(0, 120) };
      }
    }
    const desc = Array.from(votes.values()).map((e) => `${e.count}票=${formatStrictAns(q, e.answer).slice(0, 50)}`).join('; ');
    return { ok: false, reason: `三种方法交叉验证未达安全阈值(${desc || '无有效答案'})` };
  }

  // 答案通道:AI 优先(准确率最高),免费题库并行兜底
  function filterAnswers(arr) {
    return (arr || []).map(String).map(clean)
      .filter((a) => a && a !== '暂无答案' && a !== '略' && !/(付费|购买|卡密|升级|公众号|扫码|微信)/.test(a));
  }
  let aiKeyWarned = false;
  async function getAnswers(q, feedback) {
    if (CONFIG.aiEnabled && CONFIG.aiKey) {
      const r = await channelAI(q, feedback);
      const ans = filterAnswers(r.answer);
      if (ans.length) {
        log(`[AI] 查到答案: ${ans.join(' / ')}`, 'ok');
        return ans;
      }
    } else if (!aiKeyWarned) {
      aiKeyWarned = true;
      log('⚠ 未启用 AI 答题:点面板 ⚙ → 勾选「AI 答题」并填写 DeepSeek API Key,否则无法自动做题', 'warn');
    }
    const results = CONFIG.useTiku
      ? await Promise.all([channelTikuHai(q), channelYizhi(q), channelYanxi(q), channelMuketool(q)])
      : [];
    for (const r of results) {
      const ans = filterAnswers(r.answer);
      if (ans.length) {
        log(`[${r.form}] 查到答案: ${ans.join(' / ')}`, 'ok');
        return ans;
      }
    }
    log('未查到答案' + ((!CONFIG.aiEnabled || !CONFIG.aiKey) ? '(原因:AI 答题未启用,请点 ⚙ 配置)' : ''), 'warn');
    return [];
  }

  /* ==================== 题目提取 ==================== */
  // [本地增强] 公式图 <img class="ans-formula-moudle" data="%7B%22formula%22..."> 还原成 LaTeX
  function decodeFormulaImg(tag) {
    try {
      const m = String(tag || '').match(/\bdata\s*=\s*"([^"]*)"/i) || String(tag || '').match(/\bdata\s*=\s*'([^']*)'/i);
      if (!m) return '';
      let raw = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
      let j = null;
      try { j = JSON.parse(raw); } catch (e) { j = JSON.parse(decodeURIComponent(raw)); }
      if (j && j.formula) {
        let tex = String(j.formula).trim();
        // 学习通编辑器把复共轭 z̄ 导出成 _z^{_-} 这类私有写法,喂给模型前还原成标准 LaTeX
        tex = tex.replace(/_\{?([A-Za-z0-9]+)\}?\^\{_-\}/g, '\\overline{$1}')
          .replace(/_\{?([A-Za-z0-9]+)\}?\^\{-\}/g, '\\overline{$1}');
        return tex ? '$' + tex + '$' : '';
      }
    } catch (e) { /* ignore */ }
    return '';
  }
  // [本地增强] HTML → 给大模型读的文字: 公式图转 $LaTeX$, 其余图片留 [图片] 占位
  function htmlToPrompt(html) {
    if (html == null) return '';
    let s = String(html);
    s = s.replace(/<img\b[^>]*>/gi, (tag) => {
      const tex = decodeFormulaImg(tag);
      return tex ? ' ' + tex + ' ' : ' [图片] ';
    });
    s = s.replace(/<sub\b[^>]*>([\s\S]*?)<\/sub>/gi, '_{$1}').replace(/<sup\b[^>]*>([\s\S]*?)<\/sup>/gi, '^{$1}');
    s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, '');
    s = s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&times;/g, '×').replace(/&divide;/g, '÷').replace(/&plusmn;/g, '±').replace(/&le;/g, '≤').replace(/&ge;/g, '≥')
      .replace(/&ne;/g, '≠').replace(/&rarr;/g, '→').replace(/&amp;/g, '&');
    s = s.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
    return s;
  }
  // [本地增强] 收集题目里的真实图片(非公式图),交给视觉模型
  function collectPromptImages(el, win) {
    const out = [];
    const seen = new Set();
    let base = location.href;
    try { if (win && win.location) base = win.location.href; } catch (e) { /* ignore */ }
    Array.from(el.querySelectorAll('img')).forEach((im) => {
      try {
        const tag = im.outerHTML || '';
        const src = im.currentSrc || im.src || im.getAttribute('data-src') || im.getAttribute('data-original') || '';
        if (!src) return;
        // 已还原为 LaTeX 文字的公式图不再重复当图片发送
        if (decodeFormulaImg(tag) && /ans-formula|latex/i.test(tag + ' ' + src)) return;
        let abs = src; try { abs = new URL(src, base).href; } catch (e) { return; }
        if (!/^https?:/i.test(abs) || seen.has(abs)) return;
        const cls = String(im.className || '');
        // 学习通公式图可能只有十几像素高(且无 data 属性、无法直接转 LaTeX): 必须保留给视觉模型,不能按小图标过滤
        const isFormula = /ans-formula-moudle/i.test(cls) || /\/ananas\/latex\//i.test(abs);
        if (!isFormula && /avatar|icon|emoji|logo/i.test(cls)) return;
        const w = im.naturalWidth || im.width || 0, h = im.naturalHeight || im.height || 0;
        if (!isFormula && w && h && w < 24 && h < 24) return; // 小图标
        seen.add(abs);
        out.push({ url: abs, alt: String(im.alt || '').slice(0, 80) });
      } catch (e) { /* ignore */ }
    });
    return out.slice(0, 8);
  }
  // 章节测验(.TiMu 容器)
  function extractQuizQuestion(el) {
    try {
      const label = el.querySelector('.clearfix .fontLabel');
      const titleEl = label || el.querySelector('.Zy_TItle');
      const rawTitle = titleEl ? titleEl.innerHTML : '';
      const text = cl(htmlToPrompt(rawTitle));
      if (!text) return null;
      const typeInput = el.querySelector('input[name^=answertype]');
      const explicitType = /【填空题】|\[填空题\]/.test(rawTitle) ? '2'
        : /【多选题】|\[多选题\]/.test(rawTitle) ? '1'
        : /【判断题】|\[判断题\]/.test(rawTitle) ? '3'
        : /【单选题】|\[单选题\]/.test(rawTitle) ? '0' : '';
      const type = explicitType || (typeInput && typeInput.value !== '' ? String(typeInput.value) : '0');
      // 选项:多种结构兜底(学习通不同版本选项 DOM 不同);公式图统一转成 $LaTeX$
      let options = Array.from(el.querySelectorAll('ul li .after')).map((o) => cl(htmlToPrompt(o.innerHTML))).filter(Boolean);
      if (!options.length) {
        options = Array.from(el.querySelectorAll('ul li')).map((li) => {
          const c = li.cloneNode(true);
          c.querySelectorAll('.num_option, .before, label, input').forEach((n) => n.remove());
          return cl(htmlToPrompt(c.innerHTML));
        }).filter(Boolean);
      }
      if (!options.length) options = Array.from(el.querySelectorAll('.answerBg, .num_option, .after')).map((o) => cl(htmlToPrompt(o.innerHTML))).filter(Boolean);
      const radioCount = el.querySelectorAll('input[type=radio], input[type=checkbox]').length;
      if ((type === '0' || type === '1') && radioCount >= 2 && options.length !== radioCount) {
        options = Array.from({ length: radioCount }, (_, i) => String.fromCharCode(65 + i));
      }
      if (!options.length && (type === '0' || type === '1')) {
        const n = el.querySelectorAll('ul.Zy_ulTop > li, ul li').length || 4;
        options = Array.from({ length: Math.min(Math.max(n, 2), 8) }, (_, i) => String.fromCharCode(65 + i));
      }
      const images = collectPromptImages(el, (el.ownerDocument && el.ownerDocument.defaultView) || window);
      const sizeInput = el.querySelector('input[name^=tiankongsize]');
      const tiankongSize = Math.max(1, parseInt(sizeInput ? sizeInput.value : '1', 10) || 1);
      return { question: text, options, type, images, tiankongSize };
    } catch (e) { return null; }
  }
  // 作业/考试页(.questionLi 容器;兼容 doHomeWorkNew、mooc2/work/dowork、mooc2/exam/preview)
  function extractWorkQuestion(el, opts) {
    try {
      opts = opts || {};
      const doc = el.ownerDocument || document;
      const win = doc.defaultView || window;
      const typeInput = el.querySelector('input[name^=answertype], input[id^=answertype], input[name^=type], input[name="type"], input[id^=type]');
      let type = typeInput ? String(typeInput.value || '0') : '0';
      if (!/^\d+$/.test(type)) type = '0';
      let titleHtml = '';
      const cleanCloneHtml = () => {
        const c = el.cloneNode(true);
        c.querySelectorAll('.stem_answer, .mark_answer, .readComprehensionQues, .clozeTextQues, .Zy_ulTop, .Zy_ulBottom, .Zy_ulTk, .answerBg, .filling_answer, .fill-answer, textarea, iframe, input, button, script, style').forEach((n) => n.remove());
        return c.innerHTML;
      };
      if (opts.preview) {
        // 整卷预览:题干是 .questionLi 的顶层 h3/div/p(去掉选项/答题区)
        const parts = Array.from(el.children).filter((c) => {
          if (c.matches('.stem_answer, .mark_answer, .readComprehensionQues, .clozeTextQues, .filling_answer, ul.Zy_ulTop, .Zy_ulTk')) return false;
          if (!/^(H[1-6]|P|DIV)$/.test(c.tagName)) return false;
          return !!((c.textContent || '').trim() || c.querySelector('img'));
        });
        titleHtml = parts.length ? parts.map((c) => c.innerHTML).join('<br>') : cleanCloneHtml();
      } else {
        const marks = Array.from(el.querySelectorAll('.splitS-left .mark_name, .mark_name, .Zy_TItle .fontLabel, .Zy_TItle'));
        titleHtml = marks.length ? marks.map((m) => m.innerHTML).join('<br>') : cleanCloneHtml();
      }
      const holder = doc.createElement('div');
      holder.innerHTML = titleHtml;
      let text = cl(htmlToPrompt(holder.innerHTML));
      if (!text) return null;
      let options = [];
      if (type === '0' || type === '1') {
        const seenOpt = new Set();
        const optEls = Array.from(el.querySelectorAll('.stem_answer .answer_p, .answerBg .answer_p, .answer_p, .textDIV, .eidtDiv'));
        optsLoop:
        for (const o of optEls) {
          if (seenOpt.has(o)) continue;
          if (o.closest('.filling_answer')) continue;
          if (o.matches('.textDIV, .eidtDiv') && !o.textContent.trim() && !o.querySelector('img')) continue;
          seenOpt.add(o);
          const txt = cl(htmlToPrompt(o.innerHTML));
          if (txt) options.push(txt);
        }
        if (!options.length) options = Array.from(el.querySelectorAll('.answer_p')).map((o) => cl(htmlToPrompt(o.innerHTML))).filter(Boolean);
      }
      let blankCount = 1;
      if (type === '2') {
        const sizeInput = el.querySelector('input[name^=tiankongsize], input[id^=tiankongsize]');
        if (sizeInput) blankCount = Math.max(1, parseInt(sizeInput.value || '1', 10) || 1);
        else {
          const cnt = el.querySelectorAll('.filling_answer').length || el.querySelectorAll('textarea').length || el.querySelectorAll('input[type=text]').length;
          blankCount = Math.max(1, cnt || 1);
        }
      }
      const images = collectPromptImages(holder, win);
      return { question: text, options, type, images, tiankongSize: blankCount };
    } catch (e) { return null; }
  }

  /* ==================== 自动作答 ==================== */
  function matchAnswer(answerArr, options) {
    const idx = [];
    const opts = (options || []).map((o) => cl(clean(String(o))));
    for (const raw of answerArr) {
      const a = cl(clean(String(raw)));
      if (!a) continue;
      const letters = /^[A-Ha-h]+$/.test(a) ? a.toUpperCase().split('') : [];
      for (let i = 0; i < opts.length; i++) {
        if (idx.includes(i)) continue;
        const letter = String.fromCharCode(65 + i);
        const opt = opts[i];
        if (!opt) continue;
        if (letters.includes(letter)) { idx.push(i); continue; }
        if (a.startsWith(letter + '.') || a.startsWith(letter + '、') || a.startsWith(letter + ':') || a.startsWith(letter + ')')) { idx.push(i); continue; }
        if (a.length >= 2 && (opt.includes(a) || a.includes(opt))) { idx.push(i); continue; }
        if (opt === a) idx.push(i);
      }
    }
    return idx;
  }

  // 清空当前已勾选的选项(重做时避免旧答案残留叠加)
  function clearCurrent(el) {
    el.querySelectorAll('input[type=radio], input[type=checkbox]').forEach((inp) => {
      if (inp.checked) { try { inp.click(); } catch (e) { /* ignore */ } }
    });
  }

  function setQuizAnswer(answerArr, q, el, win) {
    const $$ = (sel) => Array.from(el.querySelectorAll(sel));
    switch (String(q.type)) {
      case '0':
      case '1': {
        let idx = matchAnswer(answerArr, q.options);
        if (!idx.length) return false;
        // 拟人:单选题按配置概率故意点错(多选不故意错)
        if (String(q.type) === '0' && CONFIG.deliberateErrorRate > 0 && Math.random() < CONFIG.deliberateErrorRate && q.options && q.options.length > 1) {
          const wrongIdx = [];
          for (let i = 0; i < q.options.length; i++) if (!idx.includes(i)) wrongIdx.push(i);
          if (wrongIdx.length) {
            idx = [wrongIdx[Math.floor(Math.random() * wrongIdx.length)]];
            log('🎭 拟人模式:本题故意答错(配置概率)', 'info');
          }
        }
        clearCurrent(el);
        // [本地修复] 新版 .TiMu.newTiMu 没有 radio input,靠 <li onclick="addChoice(this)"> 切换选择;
        // 而且"再次点击已选中的项"会把它取消选择。重做时页面会回显上次已选项,
        // 所以必须先读当前选中状态,已选中的目标项不要再点,否则会变成"未做完"。
        const getHiddenVal = () => {
          const h = $$('input[type=hidden]').find((inp) => /^answer\d+$/.test(inp.name || inp.id || ''));
          return h ? String(h.value || '').toUpperCase() : '';
        };
        const curVal = getHiddenVal().replace(/[^A-H]/g, '');
        const selectedNow = (li) => {
          try {
            const inp = li.querySelector('input[type=radio], input[type=checkbox]');
            return li.getAttribute('aria-checked') === 'true' || !!li.querySelector('.check_answer, .check_answer_dx') || !!(inp && inp.checked);
          } catch (e) { return false; }
        };
        const lis = $$('ul li');
        if (lis.length) {
          const isMulti = String(q.type) === '1';
          // 新版选项实际是点 <span class="num_option"> 触发 li 的 onclick="addChoice(this)";
          // 某些页面 li.click() 不会冒泡到内联处理器,这里依次尝试 li → span → 直接调用页面函数。
          const hasDomOptions = !!el.querySelector('ul li .num_option, ul li .num_option_dx');
          const clickOption = (li) => {
            if (selectedNow(li)) return;
            try { li.click(); } catch (e) { /* ignore */ }
            if (selectedNow(li)) return;
            // 老版 doHomeWorkNew 的 .TiMu 选项是 li 里的原生 radio/checkbox;li.click() 不一定联动勾选,直接点输入控件兜底
            const inp = li.querySelector('input[type=radio], input[type=checkbox]');
            if (inp) { try { inp.click(); } catch (e) { /* ignore */ } }
            if (selectedNow(li)) return;
            const sp = li.querySelector('.num_option, .num_option_dx');
            if (sp) { try { sp.click(); } catch (e) { /* ignore */ } }
            if (selectedNow(li)) return;
            try {
              if (isMulti && typeof win.addMultipleChoice === 'function') win.addMultipleChoice(li);
              else if (!isMulti && typeof win.addChoice === 'function') win.addChoice(li);
            } catch (e) { /* ignore */ }
          };
          const wasSel = (li, letter) => selectedNow(li) || (!hasDomOptions && !!letter && curVal.includes(letter));
          lis.forEach((li, i) => {
            const letter = String.fromCharCode(65 + i);
            const sel = wasSel(li, letter);
            const want = idx.includes(i);
            if (isMulti) {
              if (want && !sel) clickOption(li);
              else if (!want && sel) clickOption(li);
            } else if (want && !sel) {
              clickOption(li);
            }
          });
          // 回读校验: 目标项真的处于选中态才算作答成功
          const fresh = getHiddenVal().replace(/[^A-H]/g, '');
          if (isMulti) {
            return idx.every((i) => selectedNow(lis[i]) || fresh.includes(String.fromCharCode(65 + i)));
          }
          const target = lis[idx[0]];
          const letter = String.fromCharCode(65 + idx[0]);
          const okNow = !!(target && (selectedNow(target) || fresh.includes(letter)));
          if (!okNow) {
            try {
              log(`⚠ 选项点击未生效: 期望 ${letter}, hidden=${fresh || '(空)'}, DOM选中=${lis.map((li, k) => selectedNow(li) ? String.fromCharCode(65 + k) : '').filter(Boolean).join('') || '无'}, addChoice=${typeof win.addChoice}`, 'warn');
            } catch (e) { /* ignore */ }
          }
          return okNow;
        }
        // 兜底1:直接点第 idx 个选项控件
        const inputs = $$('input[type=radio], input[type=checkbox]');
        if (inputs.length) {
          idx.forEach((i) => { const inp = inputs[i]; if (inp) { try { inp.click(); } catch (e) { /* ignore */ } } });
          return true;
        }
        // 兜底2:点第 idx 个常见选项容器
        const optEls = $$('.answerBg, .num_option, .after, .ans-opt');
        if (optEls.length) {
          idx.forEach((i) => { const o = optEls[i]; if (o) { try { o.click(); } catch (e) { /* ignore */ } } });
          return true;
        }
        return false;
      }
      case '3': {
        const ans = String(answerArr[0] || '');
        const isTrue = /(^|[,|#])(True|true|正确|对|√|T|是)([,|#]|$)/.test(ans);
        const isFalse = /(^|[,|#])(False|false|错误|错|×|F|否)([,|#]|$)/.test(ans);
        if (!isTrue && !isFalse) return false;
        let wantTrue = isTrue, wantFalse = isFalse;
        if (CONFIG.deliberateErrorRate > 0 && Math.random() < CONFIG.deliberateErrorRate) {
          wantTrue = isFalse; wantFalse = isTrue;
          log('🎭 拟人模式:本题故意答错(配置概率)', 'info');
        }
        clearCurrent(el);
        // [本地修复] 新版 .TiMu.newTiMu 的判断题没有 radio input:
        // <li onclick="addChoice(this)" qtype="3"><span class="num_option" data="true">A</span><a class="after">对</a></li>
        // 原代码只看 li 里的 input.value,永远匹配不到却返回 true,导致判断题实际没作答(成绩为 0 分)。
        // 重做时页面可能已回显上次选择:目标项已选中就不要再点(会取消选择)
        const lis = $$('ul li');
        const selectedNow = (li) => {
          try {
            const inp = li.querySelector('input[type=radio], input[type=checkbox]');
            return li.getAttribute('aria-checked') === 'true' || !!li.querySelector('.check_answer') || !!(inp && inp.checked);
          } catch (e) { return false; }
        };
        const getHiddenVal = () => {
          const h = $$('input[type=hidden]').find((inp) => /^answer\d+$/.test(inp.name || inp.id || ''));
          return h ? String(h.value || '').trim().toLowerCase() : '';
        };
        let target = null, targetVal = '';
        lis.forEach((li) => {
          const input = li.querySelector('input');
          const span = li.querySelector('.num_option');
          let val = '';
          if (input) val = String(input.value || '').trim().toLowerCase();
          if (!val && span) val = String(span.getAttribute('data') || '').trim().toLowerCase();
          let truth = null;
          if (val === 'true' || val === '1') truth = true;
          else if (val === 'false' || val === '0') truth = false;
          if (truth === null) {
            const txt = String((li.querySelector('.after') || li).textContent || '').replace(/\s+/g, '');
            if (/^(对|正确|√|是|T|true)/i.test(txt)) truth = true;
            else if (/^(错|错误|×|否|F|false)/i.test(txt)) truth = false;
          }
          if ((wantTrue && truth === true) || (wantFalse && truth === false)) {
            target = li;
            targetVal = (val === 'true' || val === 'false') ? val : (truth ? 'true' : 'false');
          }
        });
        let clicked = 0;
        if (target) {
          const isSelected = () => selectedNow(target) || (getHiddenVal() === targetVal);
          if (isSelected()) return true; // 已选同一项,保留
          const oldSel = lis.find((li) => li !== target && selectedNow(li));
          try { target.click(); clicked++; } catch (e) { /* ignore */ }
          // 新版判断题:点 li 的 num_option 触发 addChoice;老版 .Zy_ulBottom:直接点原生 radio
          if (!isSelected()) {
            const sp = target.querySelector('.num_option, .num_option_dx');
            if (sp) { try { sp.click(); clicked++; } catch (e) { /* ignore */ } }
          }
          if (!isSelected()) {
            const inp = target.querySelector('input[type=radio], input[type=checkbox]');
            if (inp) { try { inp.click(); clicked++; } catch (e) { /* ignore */ } }
          }
          if (!isSelected() && oldSel) {
            try { oldSel.click(); clicked++; } catch (e) { /* ignore */ }
            try { target.click(); clicked++; } catch (e) { /* ignore */ }
          }
          if (isSelected()) return true;
        }
        // 旧结构:真正的 radio/checkbox 输入
        if (!clicked) {
          $$('input[type=radio], input[type=checkbox]').forEach((inp) => {
            const val = String(inp.value || '').trim().toLowerCase();
            if ((wantTrue && (val === 'true' || val === 'a' || val === '1')) || (wantFalse && (val === 'false' || val === 'b' || val === '0'))) {
              try { inp.click(); clicked++; } catch (e) { /* ignore */ }
            }
          });
        }
        return clicked > 0 && (target ? (selectedNow(target) || getHiddenVal() === targetVal) : true);
      }
      case '2':
        return fillTextAnswer(el, answerArr, win, true);
      case '4':
      case '5':
      case '6':
      case '7':
      case '9': {
        return fillTextAnswer(el, answerArr, win, false);
      }
      default:
        return false;
    }
  }

  // ===== 文本类(填空/简答)填写:兼容 UEditor 等富文本编辑器(正文在 iframe 里) =====
  // 关键:UEditor 的正文是 iframe 内的 contenteditable body,顶层只有隐藏 textarea,
  // 直接给顶层 textarea 赋值用户看不到任何东西。这里必须逐层找、写完回读校验。
  function textValueOf(node) {
    try {
      if (!node) return '';
      if (typeof node.value === 'string' && node.value) return node.value;
      return (node.innerText || node.textContent || '').replace(/\s+/g, '');
    } catch (e) { return ''; }
  }
  function isRichHost(node, frame) {
    try {
      if (node && node.isContentEditable) return true;
      const tag = frame ? (frame.className || '') + ' ' + (frame.id || '') : '';
      return /edui|ueditor|cke|ql-editor|w-e-text/i.test(tag);
    } catch (e) { return false; }
  }
  function collectTextTargets(el) {
    const rich = [];   // 富文本(iframe body / contenteditable)
    const plain = [];  // textarea / 单行 input
    const seen = new Set();
    const pushRich = (doc, node) => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      rich.push({ kind: 'rich', doc, node });
    };
    const scanFrames = (root) => Array.from(root.querySelectorAll('iframe')).forEach((f) => {
      try {
        const doc = f.contentDocument;
        if (!doc || !doc.body) return;
        if (isRichHost(doc.body, f)) pushRich(doc, doc.body);
      } catch (e) { /* 跨域跳过 */ }
    });
    scanFrames(el);
    Array.from(el.querySelectorAll('[contenteditable="true"], [contenteditable=""]')).forEach((n) => pushRich(n.ownerDocument, n));
    // 有的页面把编辑器渲染在题目容器之外 → 扩大到整页再找一次
    if (!rich.length) {
      scanFrames(document);
      Array.from(document.querySelectorAll('[contenteditable="true"], .edui-body, .ql-editor, .w-e-text, .cke_editable')).forEach((n) => pushRich(n.ownerDocument, n));
    }
    const pushPlain = (n) => plain.push({
      kind: (n.tagName || '').toLowerCase() === 'textarea' ? 'textarea' : 'input',
      doc: n.ownerDocument,
      node: n,
      hidden: n.offsetParent === null
    });
    Array.from(el.querySelectorAll('textarea')).forEach(pushPlain);
    Array.from(el.querySelectorAll('input[type=text], input:not([type])')).forEach(pushPlain);
    if (!plain.length) {
      Array.from(document.querySelectorAll('textarea')).forEach(pushPlain);
      Array.from(document.querySelectorAll('.questionLi input[type=text], .TiMu input[type=text]')).forEach(pushPlain);
    }
    return { rich, plain };
  }
  function writeRich(t, text) {
    const { doc, node } = t;
    try { if (node.focus) node.focus(); } catch (e) { /* ignore */ }
    try {
      if (doc && doc.execCommand) {
        const sel = doc.getSelection ? doc.getSelection() : doc.defaultView.getSelection();
        const range = doc.createRange();
        range.selectNodeContents(node);
        sel.removeAllRanges();
        sel.addRange(range);
        doc.execCommand('delete', false, null);
        doc.execCommand('insertText', false, text);
      }
    } catch (e) { /* ignore */ }
    if (textValueOf(node).length < Math.min(6, text.length)) {
      try { node.textContent = text; } catch (e) { /* ignore */ }
    }
    try {
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
      node.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    } catch (e) { /* ignore */ }
  }
  function stripTags(s) { return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ''); }
  // UEditor 官方 API:能同步编辑器内部状态(提交时才带得走)
  function tryUE(win, text, need, el) {
    try {
      const UE = win && win.UE;
      if (!UE || !UE.instants) return false;
      const keys = Object.keys(UE.instants);
      const belongs = (ed) => {
        try {
          if (!el || !ed) return false;
          const c = ed.container && ed.container[0];
          if (c && el.contains(c)) return true;
          const ta = ed.textarea && ed.textarea[0];
          if (ta && el.contains(ta)) return true;
          if (ed.key && typeof el.querySelector === 'function' && el.querySelector('#' + String(ed.key).replace(/[^\w-]/g, '\\$&'))) return true;
        } catch (e) { /* ignore */ }
        return false;
      };
      // 优先只操作本题 el 内的编辑器,避免多个填空编辑器互相覆盖
      const own = keys.filter((k) => belongs(UE.instants[k]));
      const pick = own.length ? own : keys;
      const norm = (s) => stripTags(s).replace(/\\\(|\\\)|\$|`/g, '').trim();
      return pick.some((k) => {
        const ed = UE.instants[k];
        if (!ed || typeof ed.setContent !== 'function') return false;
        if (typeof ed.getContent === 'function' && norm(ed.getContent()) === norm(text)) return true;  // 已经是目标内容
        ed.setContent(text);
        return typeof ed.getContent === 'function' && norm(ed.getContent()) === norm(text);
      });
    } catch (e) { return false; }
  }
  function setPlain(t, val) {
    try {
      t.node.value = val;
      t.node.dispatchEvent(new Event('input', { bubbles: true }));
      t.node.dispatchEvent(new Event('change', { bubbles: true }));
      t.node.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    } catch (e) { /* ignore */ }
    return textValueOf(t.node).length >= Math.min(6, val.length);
  }
  function normalizeFillText(s) {
    return humanizeFillAnswer(cl(clean(String(s == null ? '' : s))));
  }
  function normalizeEssayText(s) {
    let t = String(s == null ? '' : s).replace(/\r\n/g, '\n').trim();
    t = t.replace(/^(?:最终)?答案\s*[:：]\s*/i, '').replace(/^我的答案\s*[:：]?\s*/i, '').trim();
    t = t.replace(/^```(?:text|markdown)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return t;
  }
  function getPageUEs(win) {
    const out = [];
    const add = (u) => { try { if (u && u.instants && out.indexOf(u) < 0) out.push(u); } catch (e) { /* ignore */ } };
    try { add(win && win.UE); } catch (e) { /* ignore */ }
    try { if (typeof unsafeWindow !== 'undefined' && unsafeWindow) add(unsafeWindow.UE); } catch (e) { /* ignore */ }
    try { add(win && win.wrappedJSObject && win.wrappedJSObject.UE); } catch (e) { /* ignore */ }
    return out;
  }
  function collectUEEditors(el, win) {
    const ues = getPageUEs(win);
    const out = [], seen = new Set();
    const add = (id, ta) => {
      if (!id || seen.has(id)) return;
      let ed = null;
      for (const ue of ues) {
        try { if (!ed && typeof ue.getEditor === 'function') ed = ue.getEditor(id); } catch (e) { /* ignore */ }
        try { if (!ed && ue.instants) ed = ue.instants[id] || null; } catch (e) { /* ignore */ }
        if (ed) break;
      }
      if (ed && typeof ed.setContent === 'function') { seen.add(id); out.push({ id, ta, ed }); }
    };
    try { Array.from(el.querySelectorAll('textarea')).forEach((ta) => add(ta.id || ta.name, ta)); } catch (e) { /* ignore */ }
    if (!out.length) {
      try {
        ues.forEach((ue) => {
          const inst = ue.instants || {};
          Object.keys(inst).forEach((id) => {
            const ed = inst[id];
            let inside = false;
            try {
              const c = ed && ed.container && ed.container[0];
              const ta = ed && ed.textarea && ed.textarea[0];
              const body = ed && ed.body;
              inside = !!((c && el.contains(c)) || (ta && el.contains(ta)) || (body && el.contains(body)));
            } catch (e) { /* ignore */ }
            if (inside) add(id, null);
          });
        });
      } catch (e) { /* ignore */ }
    }
    // 按 DOM 顺序排(不依赖 UE 实例键的创建顺序)
    try {
      out.sort((a, b) => {
        const na = a.ta || (a.ed.textarea && a.ed.textarea[0]);
        const nb = b.ta || (b.ed.textarea && b.ed.textarea[0]);
        if (!na || !nb || na === nb) return 0;
        return (na.compareDocumentPosition(nb) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1;
      });
    } catch (e) { /* ignore */ }
    return out;
  }
  function fillOneUE(target, text, isBlank) {
    const { ed, ta } = target;
    const plain = (s) => cl(stripTags(String(s || '').replace(/<br\s*\/?>/gi, ''))).replace(/\s+/g, '');
    const want = String(text || '').replace(/\s+/g, '');
    const esc = String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
    let ok = false;
    try {
      ed.setContent(esc);
      const got = plain(ed.getContent && ed.getContent());
      ok = isBlank ? got === want : got.length >= Math.min(6, want.length);
    } catch (e) { ok = false; }
    if (!ok) {
      try {
        ed.setContent('<p>' + esc + '</p>');
        const got = plain(ed.getContent && ed.getContent());
        ok = isBlank ? got === want : got.length >= Math.min(6, want.length);
      } catch (e) { ok = false; }
    }
    try { if (ok && typeof ed.sync === 'function') ed.sync(); } catch (e) { /* ignore */ }
    try { if (ok && ta && ta.value !== text) ta.value = text; } catch (e) { /* ignore */ }
    return ok;
  }
  function fillTextAnswer(el, answerArr, win, isBlank) {
    isBlank = isBlank !== false;
    const rawArr = Array.isArray(answerArr) ? answerArr : [answerArr];
    const texts = rawArr.map((a) => {
      const s = cl(clean(String(a == null ? '' : a))).replace(/^第.空[:：]?/, '');
      return isBlank ? normalizeFillText(s) : normalizeEssayText(s);
    }).filter(Boolean);
    if (!texts.length) return false;
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    const textMatches = (actual, expected) => {
      const a = norm(cl(stripTags(String(actual || '').replace(/<br\s*\/?>/gi, ''))));
      const e = norm(expected);
      return a === e || a.includes(e);
    };
    const needLen = (t) => Math.min(6, String(t || '').length);

    // ① 真实 UEditor 实例(每小题独立编辑框按 DOM 顺序一一对应,多空分别填)
    const ues = collectUEEditors(el, win);
    if (ues.length) {
      if (isBlank && texts.length > ues.length) return false; // 缺空绝不误报成功
      const count = Math.min(ues.length, texts.length);
      let okCount = 0;
      for (let i = 0; i < count; i++) if (fillOneUE(ues[i], texts[i], isBlank)) okCount++;
      if (isBlank) return okCount === texts.length && count === texts.length;
      if (okCount > 0) return true;
    }

    const { rich, plain } = collectTextTargets(el);

    // ② contenteditable / iframe 富文本兜底(UEditor API 取不到时)
    if (rich.length) {
      if (!(isBlank && texts.length > rich.length && !plain.some((t) => !t.hidden))) {
        const count = Math.min(rich.length, texts.length);
        let okCount = 0;
        for (let i = 0; i < count; i++) {
          writeRich(rich[i], texts[i]);
          if (textMatches(textValueOf(rich[i].node), texts[i])) okCount++;
        }
        if (isBlank) {
          if (okCount === texts.length && count === texts.length) return true;
        } else if (okCount > 0) return true;
      }
    }

    // ③ 可见文本框:多空填空逐框填,每框回读;少一个空都不算成功
    const vis = plain.filter((t) => !t.hidden);
    if (vis.length) {
      if (isBlank && texts.length > vis.length) return false;
      const count = Math.min(vis.length, texts.length);
      let okCount = 0;
      for (let i = 0; i < count; i++) {
        const t = vis[i];
        try {
          t.node.value = texts[i];
          t.node.dispatchEvent(new Event('input', { bubbles: true }));
          t.node.dispatchEvent(new Event('change', { bubbles: true }));
          t.node.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
        } catch (e) { /* ignore */ }
        if (textMatches(textValueOf(t.node), texts[i])) okCount++;
      }
      if (isBlank) { if (okCount === texts.length) return true; }
      else if (okCount > 0) return true;
    }

    // ④ 隐藏 textarea 兜底:写值后必须由 UE API 回读确认,或用真实编辑器验证
    if (ues.length) return false;
    const hidden = plain.filter((x) => x.hidden);
    if (hidden.length) {
      if (isBlank && texts.length > hidden.length) return false;
      const count = Math.min(hidden.length, texts.length);
      let okCount = 0;
      for (let i = 0; i < count; i++) {
        const t = hidden[i];
        setPlain(t, texts[i]);
        let confirmed = textMatches(textValueOf(t.node), texts[i]);
        try {
          const name = t.node.getAttribute && t.node.getAttribute('name');
          const ed = (win && win.UE && name && typeof win.UE.getEditor === 'function') ? win.UE.getEditor(name) : null;
          if (ed && typeof ed.setContent === 'function') {
            const esc = String(texts[i]).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            ed.setContent(esc);
            if (typeof ed.sync === 'function') ed.sync();
            confirmed = textMatches(textValueOf(t.node) || (ed.getContent && ed.getContent()), texts[i]);
          }
        } catch (e) { /* ignore */ }
        if (confirmed) okCount++;
      }
      if (isBlank) return okCount === texts.length;
      return okCount > 0;
    }
    return false;
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = el.ownerDocument.defaultView.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  function clickButtonByText(win, texts) {
    const nodes = win.document.querySelectorAll('button, .btn, a, .el-button, .jb_btn, input[type=button], input[type=submit]');
    for (const n of nodes) {
      const t = (n.textContent || n.value || '').trim();
      for (const kw of texts) {
        if (t && (t === kw || t.includes(kw))) {
          try { n.click(); } catch (e) { /* ignore */ }
          return true;
        }
      }
    }
    return false;
  }

  /* ==================== 字体加密解密(Canvas 字形对比法) ==================== */
  // 候选字符集:常用汉字 + 数字字母 + 常见符号(课程题目用字基本都在内)
  const COMMON_CHARS =
    '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物实现加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞' +
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' +
    '，。、；：？！“”‘’（）《》〈〉【】[]{}·—…%＋－×÷＝√（）+-×÷=%/\\.,;:!?_*&#@' +
    '一二三四五六七八九十百千万亿年月日时分秒甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥';
  const FONT_NAME = 'cxfontdec';
  let _fontCanvas = null;
  let _fontCtx = null;

  function getFontCtx() {
    if (!_fontCanvas) {
      _fontCanvas = document.createElement('canvas');
      _fontCanvas.width = 32;
      _fontCanvas.height = 32;
      _fontCtx = _fontCanvas.getContext('2d');
    }
    return _fontCtx;
  }

  // 用解密字体渲染一个字符,返回二值化的字形指纹
  function glyphBits(ch) {
    const ctx = getFontCtx();
    ctx.clearRect(0, 0, 32, 32);
    ctx.font = '28px ' + FONT_NAME;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, 16, 17);
    const d = ctx.getImageData(0, 0, 32, 32).data;
    let s = '';
    for (let i = 3; i < d.length; i += 4) s += d[i] > 120 ? '1' : '0';
    return s;
  }

  function extractFontBase64(win) {
    const styles = win.document.querySelectorAll('style');
    for (const st of styles) {
      const t = st.textContent || '';
      if (t.includes('font-cxsecret') || t.includes('cxsecret')) {
        const m = t.match(/base64,([\w\W]+?)'/);
        if (m) return m[1];
        const m2 = t.match(/base64,([\w\W]+?)"/);
        if (m2) return m2[1];
      }
    }
    return null;
  }

  // ---------- [本地增强] 字形参照匹配 ----------
  // 学习通每页下发一个约 30~140 字的子集字体,cmap 只含"乱码码点 -> 真实字形"。
  // 旧实现用同一加密字体画候选字,命中率只有 ~50%; 改为把乱码字形和系统 Noto Sans SC(思源黑体同源)
  // 渲染的汉字字形都 裁边→归一化 32x32→余弦相似度,实测 top1 相似度 0.90~0.99。
  const DEC_GRID = 32, DEC_CANVAS = 96, DEC_SIZE = 72;
  let _decC = null, _decCtx = null, _decC2 = null, _decCtx2 = null;
  function decCanvasInit() {
    if (!_decC) {
      _decC = document.createElement('canvas'); _decC.width = DEC_CANVAS; _decC.height = DEC_CANVAS;
      _decCtx = _decC.getContext('2d', { willReadFrequently: true });
      _decC2 = document.createElement('canvas'); _decC2.width = DEC_GRID; _decC2.height = DEC_GRID;
      _decCtx2 = _decC2.getContext('2d', { willReadFrequently: true });
    }
  }
  function inkVec(ch, fontCss) {
    try {
      decCanvasInit();
      const ctx = _decCtx;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, DEC_CANVAS, DEC_CANVAS);
      ctx.fillStyle = '#000';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '400 ' + DEC_SIZE + 'px ' + fontCss;
      ctx.fillText(ch, DEC_CANVAS / 2, DEC_CANVAS / 2);
      const d = ctx.getImageData(0, 0, DEC_CANVAS, DEC_CANVAS).data;
      let minX = DEC_CANVAS, minY = DEC_CANVAS, maxX = -1, maxY = -1;
      for (let y = 0; y < DEC_CANVAS; y++) {
        for (let x = 0; x < DEC_CANVAS; x++) {
          if (255 - d[(y * DEC_CANVAS + x) * 4] > 20) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return null;
      const sx = Math.max(0, minX - 1), sy = Math.max(0, minY - 1);
      const sw = Math.min(DEC_CANVAS, maxX + 2) - sx, sh = Math.min(DEC_CANVAS, maxY + 2) - sy;
      const c2 = _decCtx2;
      c2.fillStyle = '#fff'; c2.fillRect(0, 0, DEC_GRID, DEC_GRID);
      c2.imageSmoothingEnabled = true; c2.imageSmoothingQuality = 'high';
      c2.drawImage(_decC, sx, sy, sw, sh, 0, 0, DEC_GRID, DEC_GRID);
      const d2 = c2.getImageData(0, 0, DEC_GRID, DEC_GRID).data;
      const vec = new Float32Array(DEC_GRID * DEC_GRID);
      let mean = 0;
      for (let i = 0; i < vec.length; i++) { const v = (255 - d2[i * 4]) / 255; vec[i] = v; mean += v; }
      mean /= vec.length;
      let norm = 0;
      for (let i = 0; i < vec.length; i++) { vec[i] -= mean; norm += vec[i] * vec[i]; }
      norm = Math.sqrt(norm);
      if (!norm) return null;
      for (let i = 0; i < vec.length; i++) vec[i] /= norm;
      return vec;
    } catch (e) { return null; }
  }
  let _decCand = null;
  function buildDecodeCandidates() {
    if (_decCand) return _decCand;
    const chars = [];
    try {
      // GB2312 一级+二级汉字(6763 字),用浏览器自带 GBK 解码器生成
      const dec = new TextDecoder('gbk');
      const buf = new Uint8Array(2);
      for (let hi = 0xB0; hi <= 0xF7; hi++) {
        for (let lo = 0xA1; lo <= 0xFE; lo++) {
          buf[0] = hi; buf[1] = lo;
          const ch = dec.decode(buf);
          if (ch && ch !== '\ufffd' && ch.length === 1) chars.push(ch);
        }
      }
    } catch (e) { /* ignore */ }
    for (const ch of COMMON_CHARS) chars.push(ch);
    const seen = new Set(), list = [];
    for (const ch of chars) {
      if (seen.has(ch)) continue;
      seen.add(ch);
      const v = inkVec(ch, '"Noto Sans SC"');
      if (v) list.push({ ch, v });
    }
    _decCand = list;
    return list;
  }
  // 极简 TrueType cmap 解析(只取加密字体实际覆盖的码点,即真正的密文字符)
  function fontCmapChars(b64) {
    try {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const dv = new DataView(u8.buffer);
      const numTables = dv.getUint16(4);
      let cmapOff = 0;
      for (let i = 0; i < numTables; i++) {
        const off = 12 + i * 16;
        const tag = String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
        if (tag === 'cmap') { cmapOff = dv.getUint32(off + 8); break; }
      }
      if (!cmapOff) return null;
      const n = dv.getUint16(cmapOff + 2), chars = new Set();
      for (let i = 0; i < n; i++) {
        const rec = cmapOff + 4 + i * 8;
        const sub = cmapOff + dv.getUint32(rec + 4);
        const format = dv.getUint16(sub);
        if (format === 4) {
          const segs = dv.getUint16(sub + 6) / 2;
          const endOff = sub + 14, startOff = endOff + segs * 2 + 2;
          for (let s = 0; s < segs; s++) {
            const end = dv.getUint16(endOff + s * 2), start = dv.getUint16(startOff + s * 2);
            if (start === 0xFFFF && end === 0xFFFF) continue;
            for (let c = start; c <= end; c++) chars.add(c);
          }
        } else if (format === 12) {
          const groups = dv.getUint32(sub + 12);
          for (let g = 0; g < groups; g++) {
            const off = sub + 16 + g * 12;
            const start = dv.getUint32(off), end = dv.getUint32(off + 4);
            for (let c = start; c <= end; c++) chars.add(c);
          }
        }
      }
      return chars.size ? chars : null;
    } catch (e) { return null; }
  }
  // 核心:学习通的加密字体内,把"真实字符"的字形映射到了错误码点。
  async function decodeFont(win) {
    const b64 = extractFontBase64(win);
    if (!b64) {
      if (win.document.querySelector('.font-cxsecret')) log('未找到字体定义(可能为其他加密方式)', 'warn');
      return false;
    }
    try {
      const ff = new FontFace(FONT_NAME, 'url(data:font/ttf;base64,' + b64 + ')');
      document.fonts.add(ff);
      await ff.load();
    } catch (e) { log('加密字体加载失败: ' + (e.message || e), 'warn'); return false; }
    const els = Array.from(win.document.querySelectorAll('.font-cxsecret'));
    if (!els.length) return false;
    // 只处理加密字体 cmap 真正覆盖的码点(即密文字符),普通汉字/标点/字母保持原样
    const cmap = fontCmapChars(b64);
    const targets = new Set();
    els.forEach((el) => {
      for (const ch of String(el.textContent || '')) {
        if (cmap ? cmap.has(ch.codePointAt(0)) : true) targets.add(ch);
      }
    });
    if (!targets.size) return false;
    log(`🔓 字体解密: ${targets.size} 个密文字符,用思源黑体字形参照匹配...`, 'info');
    const cands = buildDecodeCandidates();
    if (!cands.length) { log('字形参照库构建失败(系统缺少 Noto Sans SC?)', 'warn'); return false; }
    const resolved = new Map(), scores = new Map();
    for (const ch of targets) {
      const tv = inkVec(ch, FONT_NAME);
      if (!tv) continue;
      let best = -1, bestCh = '';
      for (let i = 0; i < cands.length; i++) {
        const cv = cands[i].v;
        let s = 0;
        for (let k = 0; k < tv.length; k++) s += cv[k] * tv[k];
        if (s > best) { best = s; bestCh = cands[i].ch; }
      }
      if (best >= 0.86) { resolved.set(ch, bestCh); scores.set(ch, best); }
    }
    if (!resolved.size) { log('字体解密未能匹配(可能含非常用字),跳过自动作答', 'warn'); return false; }
    let dbgChanged = 0, dbgTotal = 0, dbgSample = '';
    els.forEach((el) => {
      // 本地增强: 只替换文本节点,保留标题/选项里的 <img> 公式图、<span>、<p> 等结构
      // (原实现用 el.textContent = ... 会把公式图整段抹掉,导致 AI 收到的题干/选项没有公式)
      try {
        // 手动遍历文本节点(不用 createTreeWalker: 跨 iframe 文档可能抛 Illegal invocation)
        const stack = [el];
        while (stack.length) {
          const cur = stack.pop();
          for (let c = cur.firstChild; c; c = c.nextSibling) {
            if (c.nodeType === 3) {
              dbgTotal++;
              let text = String(c.nodeValue || '');
              let changed = false;
              for (const [t, r] of resolved) {
                if (text.includes(t)) { text = text.split(t).join(r); changed = true; }
              }
              if (changed) {
                c.nodeValue = text;
                dbgChanged++;
                if (!dbgSample) dbgSample = text.slice(0, 16);
              }
            } else if (c.nodeType === 1) {
              stack.push(c);
            }
          }
        }
      } catch (e) { log('字体解密替换异常: ' + (e && e.message || e), 'warn'); }
      el.classList.remove('font-cxsecret');
    });
    const dbgPairs = Array.from(resolved).slice(0, 10).map(([a, b]) => `${a}→${b}(${(scores.get(a) || 0).toFixed(2)})`).join(' ');
    log(`🔓 [调试] 字体替换文本节点 ${dbgChanged}/${dbgTotal} 个` + (dbgSample ? `,样例:${dbgSample}` : '') + `; 映射: ${dbgPairs}`, 'info');
    log(`🔓 字体解密完成,还原 ${resolved.size}/${targets.size} 个字符`, 'ok');
    return true;
  }

  /* ==================== 视频弹题处理 ==================== */
  const QUIZ_SELECTORS = ['.TiMu', '.topic-item', '.ans-videoquiz', '.ans-topic', '#subtitle .TiMu', '.el-dialog .TiMu', '.popContent .TiMu', '.maskDiv .TiMu'];

  // 启发式:找"题干特征 + 2~8 个选项控件"的可见容器
  function heuristicFindQuiz(win) {
    let best = null;
    let bestLen = Infinity;
    let nodes;
    try { nodes = win.document.querySelectorAll('div, section, form, fieldset, ul'); } catch (e) { return null; }
    for (const el of nodes) {
      if (!isVisible(el)) continue;
      const t = String(el.textContent || '').trim();
      if (t.length < 8 || t.length > 900) continue;
      const nInputs = el.querySelectorAll('input[type=radio], input[type=checkbox]').length;
      const nLis = el.querySelectorAll('li').length;
      const optCount = nInputs || nLis;
      if (optCount < 2 || optCount > 8) continue;
      if (!/[?？]|（\s*）|\(\s*\)|__+/.test(t)) continue;
      if (t.length < bestLen) { bestLen = t.length; best = el; }
    }
    return best;
  }

  // 启发式提取:判断题(对/错双选项)与单选
  function extractHeuristicQuestion(el) {
    try {
      const optNodes = Array.from(el.querySelectorAll('li'));
      const opts = optNodes.map((li) => clean(li.textContent))
        .filter((t) => t && t.length < 80 && !/(提交|继续学习|回看|确定|下一题|上一题|提交中)/.test(t));
      let type = '0';
      // 判断题:两个选项,去掉"A、"这类前缀后是 对/错
      const norm = (t) => String(t).replace(/^[A-Ha-h][、.．:)\s]+/, '').trim();
      if (opts.length === 2 && /^(正确|对|√|错误|错|×)$/.test(norm(opts[0])) && /^(正确|对|√|错误|错|×)$/.test(norm(opts[1]))) type = '3';
      let text = String(el.textContent || '');
      for (const o of opts) text = text.split(o).join('');
      text = cl(clean(text)).replace(/[（(]\s*[)）]\s*$/, '').slice(0, 300);
      if (!text) return null;
      return { question: text, options: opts, type };
    } catch (e) { return null; }
  }

  // 启发式作答:判断题按语义点击,选择题按索引点击
  function setHeuristicAnswer(answerArr, q, el) {
    try {
      if (String(q.type) === '3') {
        const ans = String(answerArr[0] || '');
        let wantTrue = /正确|对|√|True|true|T|是/.test(ans);
        let wantFalse = /错误|错|×|False|false|F|否/.test(ans);
        if (!wantTrue && !wantFalse) return false;
        // 拟人:按配置概率故意答错(真人不会全对)
        if (CONFIG.deliberateErrorRate > 0 && Math.random() < CONFIG.deliberateErrorRate) {
          const t = wantTrue; wantTrue = wantFalse; wantFalse = t;
          log('🎭 拟人模式:本题故意答错(配置概率)', 'info');
        }
        const normOpt = (t) => String(t).replace(/^[A-Ha-h][、.．:)\s]+/, '').trim();
        const nodes = Array.from(el.querySelectorAll('li, label, .option, div, span, a'))
          .filter((n) => /^(正确|对|√|错误|错|×)$/.test(normOpt(clean(n.textContent))));
        for (const n of nodes) {
          const t = normOpt(clean(n.textContent));
          const isTrueOpt = /^(正确|对|√)$/.test(t);
          if ((wantTrue && isTrueOpt) || (wantFalse && !isTrueOpt)) {
            try { const inp = n.querySelector('input'); if (inp) inp.click(); } catch (e) { /* ignore */ }
            try { n.click(); } catch (e) { /* ignore */ }
          }
        }
        return nodes.length > 0;
      }
      let idx = matchAnswer(answerArr, q.options || []);
      if (!idx.length) return false;
      // 拟人:单选按配置概率故意点一个错误选项
      if (CONFIG.deliberateErrorRate > 0 && Math.random() < CONFIG.deliberateErrorRate && (q.options || []).length > 1) {
        const wrongIdx = [];
        for (let i = 0; i < q.options.length; i++) if (!idx.includes(i)) wrongIdx.push(i);
        if (wrongIdx.length) {
          idx = [wrongIdx[Math.floor(Math.random() * wrongIdx.length)]];
          log('🎭 拟人模式:本题故意答错(配置概率)', 'info');
        }
      }
      const lis = Array.from(el.querySelectorAll('li'));
      if (!lis.length) return false;
      lis.forEach((li, i) => {
        if (idx.includes(i)) {
          try { const inp = li.querySelector('input'); if (inp) inp.click(); } catch (e) { /* ignore */ }
          try { li.click(); } catch (e) { /* ignore */ }
        }
      });
      return true;
    } catch (e) { return false; }
  }

  // 弹题"已处理"标记有效期:60 秒后过期,支持"答错→回看→重弹"场景的重新作答
  function wasHandledRecently(el) {
    return !!el.__cxHandledAt && (Date.now() - el.__cxHandledAt < 60000);
  }

  async function tryPopupQuiz(wins, player) {
    for (const win of wins) {
      if (!win || !win.document) continue;
      let container = null;
      for (const sel of QUIZ_SELECTORS) {
        let els;
        try { els = win.document.querySelectorAll(sel); } catch (e) { continue; }
        for (const el of els) {
          if (wasHandledRecently(el)) continue;
          if (isVisible(el)) { container = el; break; }
        }
        if (container) break;
      }
      if (!container) container = heuristicFindQuiz(win);
      if (!container || wasHandledRecently(container)) continue;
      container.__cxHandledAt = Date.now();
      let q = extractQuizQuestion(container);
      const fromHeuristic = !q || !q.question;
      if (fromHeuristic) q = extractHeuristicQuestion(container);
      if (!q || !q.question) {
        log('⚠ 发现疑似弹题但无法解析题目,已记录 DOM', 'warn');
        log('DOM: ' + String(container.outerHTML).slice(0, 1500), 'info');
        continue;
      }
      if (!container.__cxDomLogged) {
        container.__cxDomLogged = true;
        log('DOM侦察: ' + String(container.outerHTML).slice(0, 1500), 'info');
      }
      log(`❓ 检测到视频弹题${fromHeuristic ? '(启发式)' : ''}: ${q.question.slice(0, 40)}...`, 'warn');
      await sleep(0.2); // 极速:不等待
      const answers = await getAnswers(q);
      const ok = setHeuristicAnswer(answers, q, container);
      recordQuestion(q, answers);  // 收集弹题进题库
      log(ok ? '弹题已作答,继续播放' : '弹题未能作答,尝试直接继续', ok ? 'ok' : 'warn');
      await sleep(0.3); // 极速:答完立即继续
      // 精确优先:先点"继续学习"(视频弹题专用),再兜底其他常见按钮
      if (!clickButtonByText(win, ['继续学习'])) {
        clickButtonByText(win, ['确定', '提交', '下一题', '关闭', '继续', '我知道了']);
      }
      try { if (player) player.play(); } catch (e) { /* ignore */ }
      return true;
    }
    return false;
  }

  /* ==================== 每日刷课时长统计(纪律) ==================== */
  function getTodayStats() {
    try {
      const s = (typeof GM_getValue !== 'undefined')
        ? GM_getValue('cxDaily', null)
        : JSON.parse(localStorage.getItem('cxDaily') || 'null');
      const today = new Date().toDateString();
      if (s && s.date === today) return s;
      return { date: today, minutes: 0 };
    } catch (e) { return { date: new Date().toDateString(), minutes: 0 }; }
  }
  function saveTodayStats(s) {
    try {
      if (typeof GM_setValue !== 'undefined') GM_setValue('cxDaily', s);
      else localStorage.setItem('cxDaily', JSON.stringify(s));
    } catch (e) { /* ignore */ }
  }
  let dailyLimitReached = false;

  /* ==================== 任务点处理 ==================== */
  const fmtVideoTime = (s) => {
    s = Math.max(0, Math.floor(Number(s) || 0));
    const m = Math.floor(s / 60), r = s % 60;
    return m + ':' + String(r).padStart(2, '0');
  };
  // 只对“允许拉进度条”的视频快速拖到结尾附近;平台限制拖动会回弹时返回 blocked,由调用方正常播放。
  async function tryFastSeekVideo(win, player, videoEl) {
    try {
      let dur = 0;
      for (let i = 0; i < 40; i++) {
        try { dur = Number(player.duration()); } catch (e) { dur = 0; }
        if (!isFinite(dur) || dur <= 0) { try { dur = Number(videoEl && videoEl.duration) || 0; } catch (e) { dur = 0; } }
        if (isFinite(dur) && dur > 0) break;
        await sleep(0.25);
      }
      if (!isFinite(dur) || dur < 8) return { ok: false, reason: 'short-or-noduration', dur };
      let cur = 0;
      try { cur = Number(player.currentTime()) || 0; } catch (e) { cur = 0; }
      if (cur >= dur - 2) return { ok: false, reason: 'near-end', dur, cur };
      // 末尾留 2~8 秒让播放器正常走到 ended,并给平台一次进度上报
      const tail = Math.min(8, Math.max(2, dur * 0.02));
      const target = Math.max(cur, dur - tail);
      if (target <= cur + 1) return { ok: false, reason: 'near-end', dur, cur };
      let setOk = false;
      try { player.currentTime(target); setOk = true; } catch (e) { setOk = false; }
      if (!setOk && videoEl) { try { videoEl.currentTime = target; setOk = true; } catch (e) { /* ignore */ } }
      if (!setOk) return { ok: false, reason: 'set-failed', dur, cur, target };
      await sleep(1.8);
      let after = cur;
      try { after = Number(player.currentTime()) || 0; } catch (e) { try { after = Number(videoEl && videoEl.currentTime) || 0; } catch (e2) { after = cur; } }
      // 有的平台会限制拖动并回弹(甚至重载进度);只有进度确实留在目标附近才算“允许拉进度条”
      if (after >= target - Math.max(2, dur * 0.01)) return { ok: true, dur, before: cur, after, target };
      return { ok: false, reason: 'blocked', dur, cur, after, target };
    } catch (e) {
      return { ok: false, reason: 'error:' + (e && e.message || e) };
    }
  }
  async function videoTask(iframe, outerWin) {
    // 每日时长上限检查
    if (CONFIG.dailyLimitMinutes > 0) {
      const st = getTodayStats();
      if (st.minutes >= CONFIG.dailyLimitMinutes) {
        dailyLimitReached = true;
        log(`⏹ 今日刷课已达上限 ${CONFIG.dailyLimitMinutes} 分钟,自动停止(明天自动恢复)`, 'warn');
        return;
      }
      log(`⏱ 今日已刷约 ${st.minutes} 分钟 / 上限 ${CONFIG.dailyLimitMinutes} 分钟`);
    }
    await waitIframeLoaded(iframe);
    const win = iframe.contentWindow;
    await waitElementLoaded(win, '#video_html5_api', 90000);
    let player = null;
    try { player = win.videojs('video_html5_api'); } catch (e) { /* ignore */ }
    if (!player) { log('无法获取播放器对象,跳过', 'err'); return; }
    try { player.muted(true); } catch (e) { /* ignore */ }
    try { player.playbackRate(CONFIG.speed); } catch (e) { /* ignore */ }
    try { player.play(); } catch (e) { /* ignore */ }
    log(`▶ 开始播放视频(静音, ${CONFIG.speed}x 原速)`, 'ok');
    let fastState = 'idle'; // idle/trying/accepted/failed
    let fastEndTimer = null;
    let fastVideoEl = null;
    try { fastVideoEl = win.document.getElementById('video_html5_api'); } catch (e) { /* ignore */ }
    await new Promise((resolve) => {
      let finished = false;
      let timer = null;
      let quizBusy = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (fastEndTimer) clearTimeout(fastEndTimer);
        clearInterval(timer);
        resolve();
      };
      timer = setInterval(async () => {
        if (quizBusy) return;
        quizBusy = true;
        try {
          if (player.paused()) {
            // 暂停 = 大概率是弹题,先在三个窗口里找题目(播放器iframe/章节iframe/顶层)
            await tryPopupQuiz([win, outerWin, window], player);
          }
          if (typeof win.isUnFinishJob === 'function' && !win.isUnFinishJob()) {
            log('学习通报告本任务点已完成', 'ok');
            finish();
            return;
          }
          // 快速拖到结尾后若停在 ended 且平台未记完成,交给 ended 的兜底定时器改回正常播放,不要在这里重新 play 把进度冲掉
          const endedAtEnd = fastState === 'accepted' && typeof player.ended === 'function' && player.ended();
          if (!endedAtEnd && player.paused()) {
            try { player.play(); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
        quizBusy = false;
      }, 2000);
      try {
        player.on('ended', () => {
          log('视频播放结束', 'ok');
          if ((fastState === 'accepted' || fastState === 'trying') && typeof win.isUnFinishJob === 'function') {
            // 先给平台几秒入账;若仍未完成,说明该视频拖过去的进度不算观看,恢复从头正常播放
            if (fastEndTimer) clearTimeout(fastEndTimer);
            fastEndTimer = setTimeout(() => {
              if (finished) return;
              let still = false;
              try { still = !!win.isUnFinishJob(); } catch (e) { still = false; }
              if (still) {
                fastState = 'failed';
                log('↩ 跳到结尾后平台仍未记录完成(拖动不计入观看),该视频改为正常从头播放...', 'warn');
                try { player.currentTime(0); player.play(); } catch (e) { /* ignore */ }
              } else {
                log('学习通报告本任务点已完成', 'ok');
                finish();
              }
            }, 4000);
          } else {
            finish();
          }
        });
      } catch (e) { /* ignore */ }
      // 允许拉进度条的视频:直接拖到结尾附近,留几秒收尾;不支持拖动的回弹后保持正常播放
      (async () => {
        if (fastState !== 'idle') return;
        fastState = 'trying';
        if (CONFIG.fastSeekVideo === false) { fastState = 'failed'; return; }
        const r = await tryFastSeekVideo(win, player, fastVideoEl);
        if (finished) return;
        if (r.ok) {
          fastState = 'accepted';
          log(`⏩ 该视频允许拖动进度条:${fmtVideoTime(r.before)} → ${fmtVideoTime(r.after)} / ${fmtVideoTime(r.dur)}(留约 ${Math.max(0, Math.round(r.dur - r.after))} 秒收尾)`, 'ok');
          try { if (player.paused()) player.play(); } catch (e) { /* ignore */ }
        } else {
          fastState = 'failed';
          if (r.reason === 'blocked') log(`↩ 该视频限制拖动进度条(目标 ${fmtVideoTime(r.target)},实际回退到 ${fmtVideoTime(r.after)}),保持正常播放`, 'info');
        }
      })();
    });
    // 累加今日刷课时长(按视频实际时长折算)
    try {
      const dur = typeof player.duration === 'function' ? player.duration() : 0;
      if (dur > 0) {
        const st = getTodayStats();
        st.minutes += Math.round(dur / 60);
        saveTodayStats(st);
        log(`⏱ 今日累计刷课约 ${st.minutes} 分钟`, 'info');
      }
    } catch (e) { /* ignore */ }
    log('✓ 视频任务完成');
  }

  async function audioTask(iframe) {
    await waitIframeLoaded(iframe);
    const win = iframe.contentWindow;
    await waitElementLoaded(win, '#audio_html5_api', 90000);
    const audio = win.document.getElementById('audio_html5_api');
    audio.muted = true;
    audio.volume = 0;
    try { audio.play().catch(() => { /* 首次可能需要用户点击页面 */ }); } catch (e) { /* ignore */ }
    log('♪ 开始播放音频(静音)', 'ok');
    await new Promise((resolve) => {
      const timer = setInterval(() => {
        if (audio.ended) { clearInterval(timer); resolve(); return; }
        if (audio.paused) { try { audio.play().catch(() => { /* ignore */ }); } catch (e) { /* ignore */ } }
      }, 2000);
      audio.addEventListener('ended', () => { clearInterval(timer); resolve(); });
    });
    log('✓ 音频任务完成');
  }

  async function pdfTask(iframe) {
    await waitIframeLoaded(iframe);
    const win = iframe.contentWindow;
    try {
      const pan = win.document.querySelector('#panView');
      if (pan && pan.contentWindow) {
        const pw = pan.contentWindow;
        pw.scrollTo(0, pw.document.body.scrollHeight);
        await sleep(1);
        pw.scrollTo(0, pw.document.body.scrollHeight);
      } else {
        win.scrollTo(0, win.document.body.scrollHeight);
      }
    } catch (e) { /* ignore */ }
    await sleep(1);
    log('✓ 文档任务处理完成');
  }

  // 内嵌电子书(innerbook):阅读器翻到末页(end)时,innerbook 会调用挂在顶层窗口的
  // onchangepage(p) -> AJAX /mooc-ans/job/book -> 成功后给父容器 .ans-attach-ct 加 ans-job-finished。
  // 旧版脚本把它当未知模块直接跳过,导致这个任务点永远不完成却照样切下一章。
  // 这里直接调用同一个 /mooc-ans/job/book 上报接口(等价于翻到末页),再补上完成标记 class,
  // 不依赖页面自身的 onchangepage/ed_complete 回调链,更稳定。
  async function innerbookTask(iframe, cardsWin) {
    await waitIframeLoaded(iframe);
    let end = parseInt(iframe.getAttribute('end') || '0', 10) || 0;
    let data = {};
    try { data = JSON.parse(iframe.getAttribute('data') || '{}'); } catch (e) { data = {}; }
    if (!end) end = parseInt(data.end || data.pages || 0, 10) || 0;
    const jobid = iframe.getAttribute('jobid') || data.jobid || data._jobid || '';
    const holder = iframe.closest('.ans-attach-ct') || iframe.parentElement;
    const params = { knowledgeid: '', courseid: '', clazzId: '', jtoken: '', microTopicId: '' };
    try {
      const setting = cardsWin.AttachmentSetting || null;
      const def = setting && setting.defaults ? setting.defaults : {};
      if (def.knowledgeid) params.knowledgeid = String(def.knowledgeid);
      if (def.courseid) params.courseid = String(def.courseid);
      if (def.clazzId) params.clazzId = String(def.clazzId);
      if (setting && Array.isArray(setting.attachments)) {
        const att = setting.attachments.find((a) => String(a.jobid) === String(jobid));
        if (att) {
          if (att.jtoken) params.jtoken = String(att.jtoken);
          if (att.microTopicId !== undefined && att.microTopicId !== null) params.microTopicId = String(att.microTopicId);
        }
      }
    } catch (e) { /* ignore */ }
    try {
      const cs = document.querySelector('#iframe');
      const cu = new URL((cs && cs.src) ? cs.src : location.href, location.href);
      if (!params.knowledgeid) params.knowledgeid = cu.searchParams.get('knowledgeid') || cu.searchParams.get('chapterId') || '';
      if (!params.courseid) params.courseid = cu.searchParams.get('courseid') || cu.searchParams.get('courseId') || '';
      if (!params.clazzId) params.clazzId = cu.searchParams.get('clazzid') || cu.searchParams.get('clazzId') || '';
    } catch (e) { /* ignore */ }
    try {
      const lu = new URL(location.href);
      if (!params.knowledgeid) params.knowledgeid = lu.searchParams.get('chapterId') || '';
      if (!params.courseid) params.courseid = lu.searchParams.get('courseId') || '';
      if (!params.clazzId) params.clazzId = lu.searchParams.get('clazzid') || '';
    } catch (e) { /* ignore */ }
    log(`📖 内嵌电子书任务: 目标末页 ${end || '?'} jobid=${jobid || '?'}; 参数 knowledgeid=${params.knowledgeid || '?'} courseid=${params.courseid || '?'} clazzid=${params.clazzId || '?'} jtoken=${params.jtoken ? '有' : '无'}`, 'info');
    let ok = false;
    if (jobid && end > 0 && params.knowledgeid) {
      const url = '/mooc-ans/job/book?jobid=' + encodeURIComponent(jobid)
        + '&knowledgeid=' + encodeURIComponent(params.knowledgeid)
        + '&courseid=' + encodeURIComponent(params.courseid)
        + '&clazzid=' + encodeURIComponent(params.clazzId)
        + '&jtoken=' + encodeURIComponent(params.jtoken)
        + '&checkMicroTopic=true&microTopicId=' + encodeURIComponent(params.microTopicId)
        + '&courseEngineInfo=false';
      try {
        const resp = await window.fetch(url, { credentials: 'include', headers: { 'Accept': 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' } });
        const txt = await resp.text();
        let r = null;
        try { r = JSON.parse(txt); } catch (e) { /* ignore */ }
        log('📖 阅读进度上报返回: ' + String(txt).replace(/\s+/g, ' ').slice(0, 240), 'info');
        if (resp.ok && r && (r.status || r.result)) ok = true;
      } catch (e) {
        log('📖 阅读进度上报异常: ' + (e && e.message || e), 'warn');
      }
    }
    if (ok) {
      // 平台已记录完成;补上父容器完成 class(脚本的完成校验与页面“任务点已完成”提示都看这个 class)
      await sleep(0.3);
      try {
        if (holder && !holder.classList.contains('ans-job-finished')) {
          holder.classList.add('ans-job-finished');
          log('📖 平台已记录电子书完成,已补上任务点完成标记', 'info');
        }
      } catch (e) { /* ignore */ }
    } else {
      log('⚠ 电子书任务点上报未成功(未拿到成功响应),不会切换下一章;请检查上方返回内容', 'warn');
    }
    await sleep(0.3);
  }

  // 图片任务点:没有视频,打开后"看完"图片即完成(停留 + 轻微滚动模拟查看)
  async function imageTask(iframe) {
    await waitIframeLoaded(iframe);
    const win = iframe.contentWindow;
    try {
      win.scrollTo(0, win.document.body.scrollHeight);
      await sleep(0.5);
      win.scrollTo(0, 0);
    } catch (e) { /* ignore */ }
    log('🖼 图片任务:已打开并停留查看...', 'ok');
    await randomSleep(5, 8);
    log('✓ 图片任务处理完成');
  }

  /* ==================== 测验满分循环 + 穷举兜底 ==================== */
  const QUIZ_FULL_KEY = 'cx_quiz_fullscore_v7';
  const QUIZ_AI_MAX = 2; // 每题最多让 AI 试 2 次,仍不对就进入穷举
  function isQuizFillType(t) { return /^(2|4|5|6|7|9)$/.test(String(t)); }

  function quizStateKey(iframe, win) {
    let chapter = '';
    try { chapter = new URL(location.href).searchParams.get('chapterId') || ''; } catch (e) { /* ignore */ }
    let workId = '';
    try {
      const u = win.location.href;
      workId = (u.match(/[?&](?:workId|workid)=(\d+)/) || [])[1] || (u.match(/[?&]jobid=([^&]+)/) || [])[1] || '';
    } catch (e) { /* ignore */ }
    if (!workId) { try { workId = (iframe && iframe.getAttribute && iframe.getAttribute('jobid')) || ''; } catch (e) { /* ignore */ } }
    return chapter + '|' + workId + '|' + location.pathname;
  }
  function loadQuizState(key, qCount) {
    let st = null;
    try { st = JSON.parse(sessionStorage.getItem(QUIZ_FULL_KEY) || 'null'); } catch (e) { st = null; }
    if (!st || st.key !== key || !Array.isArray(st.items)) st = { key, attempts: 0, items: [] };
    while (st.items.length < qCount) st.items.push({ mode: 'ai', aiCount: 0, wrong: [], bIndex: 0, locked: false, correctAns: null, aiHistory: [] });
    if (st.items.length > qCount) st.items.length = qCount;
    st.items.forEach((it) => {
      if (!Array.isArray(it.wrong)) it.wrong = [];
      if (!Array.isArray(it.aiHistory)) it.aiHistory = [];
      if (typeof it.bIndex !== 'number') it.bIndex = 0;
      if (!it.mode) it.mode = 'ai';
    });
    return st;
  }
  function saveQuizState(st) {
    try { sessionStorage.setItem(QUIZ_FULL_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ }
  }
  function clearQuizState() {
    try { sessionStorage.removeItem(QUIZ_FULL_KEY); } catch (e) { /* ignore */ }
  }
  function quizMetaFromQuestion(q) {
    return { type: String(q.type || '0'), optionCount: (q.options || []).length, blanks: Math.max(1, Number(q.tiankongSize || 1)) };
  }
  function bruteCandidates(q) {
    const t = String(q.type || '0');
    const optN = Math.max(0, Number(q.optionCount || (q.options && q.options.length) || 0));
    if (t === '0') {
      const n = optN || 4;
      return Array.from({ length: Math.min(n, 8) }, (_, i) => [String.fromCharCode(65 + i)]);
    }
    if (t === '1') {
      const n = Math.min(optN || 4, 6);
      const out = [];
      for (let bits = 1; bits < (1 << n); bits++) {
        const arr = [];
        for (let i = 0; i < n; i++) if (bits & (1 << i)) arr.push(String.fromCharCode(65 + i));
        out.push(arr);
      }
      out.sort((a, b) => a.length - b.length || a.join('').localeCompare(b.join('')));
      return out;
    }
    if (t === '3') return [['正确'], ['错误']];
    // 填空题(2)等不穷举:由 AI 识别题意后给出答案
    return [];
  }
  function answerSig(q, ans) {
    let arr = Array.isArray(ans) ? ans.slice() : [ans];
    arr = arr.map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
    const t = String(q.type || '0');
    if (t === '0' || t === '1') {
      const s = arr.join('').toUpperCase().replace(/[^A-H]/g, '');
      return Array.from(new Set(s.split(''))).sort().join('');
    }
    if (t === '3') {
      const s = arr.join('|');
      if (/^(正确|对|√|是|T|True|true)$/.test(s)) return '正确';
      if (/^(错误|错|×|否|F|False|false)$/.test(s)) return '错误';
      return s;
    }
    return arr.map((x) => normalizeFillText(x)).join('|');
  }
  // 有些“成绩/结果页”同时保留可直接点击的选项(没有“修改答案”按钮),需要直接改选。
  function isQuizDirectEditable(win) {
    try {
      const d = win.document;
      if (!d || !d.querySelector('.TiMu')) return false;
      const optLis = Array.from(d.querySelectorAll('.TiMu ul li[onclick]'));
      if (optLis.some((li) => /(?:^|[;\s])add(?:Multiple)?Choice\s*\(/.test(li.getAttribute('onclick') || ''))) return true;
      const inputs = Array.from(d.querySelectorAll('.TiMu input[type=radio], .TiMu input[type=checkbox]')).filter((inp) => !inp.disabled);
      if (inputs.length >= 2) return true;
      const fills = Array.from(d.querySelectorAll('.TiMu textarea')).filter((t) => !t.disabled && !t.readOnly);
      if (fills.length) return true;
      if (d.querySelector('.TiMu [contenteditable="true"], .TiMu .edui-editor')) return true;
      return false;
    } catch (e) { return false; }
  }
  function isQuizResultView(win) {
    try {
      const d = win.document;
      if (d.querySelector('.TiMu .newAnswerBx')) return true;
      if (d.querySelector('.TiMu .Py_answer')) {
        const txt = (d.body && d.body.innerText) || '';
        if (/修改答案|查看作业|答案正确|答案错误|得分\s*[:：]/.test(txt)) return true;
      }
      return false;
    } catch (e) { return false; }
  }
  function parseResultMyAnswer(el, type) {
    try {
      if (type === '2' || type === '4' || type === '5' || type === '6' || type === '7' || type === '9') {
        const tkLis = Array.from(el.querySelectorAll('ul.Zy_ulTk > li'));
        if (tkLis.length) {
          return tkLis.map((li) => {
            const c = li.querySelector('.clearfix') || li;
            return normalizeFillText(String(c.textContent || '').replace(/^.*?第[一二三四五六七八九十0-9]+空\s*[:：]?\s*/, ''));
          }).filter(Boolean);
        }
        const boxes = Array.from(el.querySelectorAll('.myAllAnswerBx .myAnswer'));
        if (!boxes.length) {
          const con = el.querySelector('.myAnswer .answerCon');
          const t = normalizeFillText(con ? con.textContent : '');
          return t ? [t] : [];
        }
        return boxes.map((b) => normalizeFillText(String(b.textContent || '').replace(/^.*?第[一二三四五六七八九十0-9]+空\s*[:：]?\s*/, ''))).filter(Boolean);
      }
      const con = el.querySelector('.myAnswer .answerCon') || el.querySelector('.myAnswer');
      let raw = cl(clean((con ? con.textContent : '').replace(/我的答案\s*[:：]?/g, '')));
      if (!raw) {
        const py = el.querySelector('.Py_answer');
        if (py) {
          const my = Array.from(py.querySelectorAll('span')).find((s) => /我的答案/.test(s.textContent || ''));
          let t = my ? my.textContent : String(py.textContent || '').split(/得分/)[0];
          raw = cl(clean(String(t || '').replace(/我的答案\s*[:：]?/g, '')));
        }
      }
      raw = raw.replace(/\s+/g, '').toUpperCase();
      if (type === '3') {
        if (/对|正确|√|A|T|TRUE/.test(raw)) return ['正确'];
        if (/错|错误|×|B|F|FALSE/.test(raw)) return ['错误'];
        return raw ? [raw] : [];
      }
      if (type === '0' || type === '1') {
        const ls = raw.match(/[A-H]/g) || [];
        return ls.length ? [ls.sort().join('')] : (raw ? [raw] : []);
      }
      return raw ? [raw] : [];
    } catch (e) { return []; }
  }
  function analyzeQuizResult(win) {
    const els = Array.from(win.document.querySelectorAll('.TiMu'));
    const body = (win.document.body && win.document.body.innerText) || '';
    const pendingReview = /待批阅/.test(body);
    let full = null;
    const fm = body.match(/满分\s*[:：]?\s*([\d.]+)/);
    if (fm) full = parseFloat(fm[1]);
    const items = els.map((el, i) => {
      let score = null;
      const sn = el.querySelector('.answerScore .scoreNum, .newAnswerScore .scoreNum, .scoreNum');
      if (sn) {
        const v = parseFloat(String(sn.textContent || '').replace(/[^\d.]/g, ''));
        if (!Number.isNaN(v)) score = v;
      }
      if (score == null) {
        const pyScore = String(el.innerText || '').match(/得分\s*[:：]?\s*([\d.]+)\s*分/);
        if (pyScore) score = parseFloat(pyScore[1]);
      }
      const title = (el.querySelector('.Zy_TItle') && el.querySelector('.Zy_TItle').innerText) || '';
      const type = /填空题/.test(title) ? '2' : /多选题/.test(title) ? '1' : /判断题/.test(title) ? '3' : '0';
      const optionCount = el.querySelectorAll('ul.Zy_ulTop > li').length || el.querySelectorAll('ul li').length || 0;
      let blanks = 1;
      if (type === '2') {
        const mm = String(el.innerText || '').match(/第[一二三四五六七八九十0-9]+空/g);
        blanks = Math.max(1, mm ? new Set(mm).size : 1);
      }
      const correct = !!el.querySelector('.marking_dui, i.dui, [aria-label="答案正确"]');
      const pending = pendingReview && type === '2' && !correct && (score == null || score === 0);
      return { i, score, correct, hasScore: score != null, pending, myAns: parseResultMyAnswer(el, type), meta: { type, optionCount, blanks } };
    });
    const scoredAll = items.length > 0 && items.every((x) => x.hasScore);
    const total = items.reduce((s, x) => s + (x.hasScore ? x.score : 0), 0);
    const allCorrect = items.length > 0 && items.every((x) => x.correct);
    const isFull = allCorrect || (full != null && scoredAll && total >= full - 0.01);
    if (full == null && isFull) full = total;
    const pendingOnly = pendingReview && items.some((x) => x.pending) && items.every((x) => x.correct || x.pending);
    return { items, total, full, isFull, pendingOnly, pendingReview, meta: items.map((x) => x.meta) };
  }
  function applyQuizFeedback(st, res, selected) {
    const metas = (res && res.meta && res.meta.length) ? res.meta : (st.meta || []);
    // 有的结果页不给数值分,只给 ✓/✗ 标记(marking_dui);这同样是有效反馈,不能当成“无反馈”把全卷切穷举
    const hasFeedback = !!(res && res.items && res.items.length === st.items.length && res.items.some((x) => x.hasScore || x.correct));
    if (hasFeedback) {
      res.items.forEach((r, i) => {
        const it = st.items[i]; if (!it) return;
        const meta = metas[i] || { type: '0', optionCount: 4, blanks: 1 };
        const sel = selected && selected[i];
        if (r.pending) {
          // 平台标记“待批阅”:填空题需人工评分,此时 0 分不代表答案错;不要污染 AI 错误反馈
          it.pending = true;
          it.mode = 'pending';
          it.correctAns = (sel && sel.ans) ? sel.ans : (r.myAns && r.myAns.length ? r.myAns : (it.correctAns || null));
          return;
        }
        it.pending = false;
        if (r.correct) {
          it.locked = true;
          it.mode = 'done';
          it.correctAns = (sel && sel.ans) ? sel.ans : (r.myAns && r.myAns.length ? r.myAns : (it.correctAns || null));
        } else {
          it.locked = false;
          const used = (sel && sel.ans) ? sel.ans : (r.myAns && r.myAns.length ? r.myAns : null);
          const sig = used ? answerSig(meta, used) : '';
          if (sig && !it.wrong.includes(sig)) it.wrong.push(sig);
          if (isQuizFillType(meta.type)) {
            // 填空题永不用穷举:保持 AI 模式,下一轮带着错误反馈重新识别题目、重新计算
            it.mode = 'ai';
          } else if (sel && sel.mode === 'brute') {
            const cands = bruteCandidates(Object.assign({}, meta, { aiHistory: it.aiHistory }));
            const idx = (typeof sel.bruteIdx === 'number' ? sel.bruteIdx : it.bIndex) || 0;
            it.bIndex = (idx + 1) % Math.max(1, cands.length);
          } else if (!sel && it.mode === 'brute') {
            const cands = bruteCandidates(Object.assign({}, meta, { aiHistory: it.aiHistory }));
            it.bIndex = ((it.bIndex || 0) + 1) % Math.max(1, cands.length);
          }
        }
      });
    } else {
      // 没有逐题分数(例如“未达到及格线,请重做”弹窗):所有未锁定题切到穷举,并按混合进制里程表前进一格
      for (let i = st.items.length - 1; i >= 0; i--) {
        const it = st.items[i]; if (it.locked) continue;
        const meta = metas[i] || { type: '0', optionCount: 4, blanks: 1 };
        if (isQuizFillType(meta.type)) { it.mode = 'ai'; continue; } // 填空题不参与穷举里程表
        if (it.mode !== 'brute') it.mode = 'brute';
        const cands = bruteCandidates(Object.assign({}, meta, { aiHistory: it.aiHistory }));
        it.bIndex = ((it.bIndex || 0) + 1) % Math.max(1, cands.length);
        if (it.bIndex !== 0) break;
      }
    }
    st.meta = metas;
  }
  function metaWithHistory(meta, item) {
    return Object.assign({}, meta, { aiHistory: item && item.aiHistory ? item.aiHistory : [] });
  }
  async function chooseQuizAnswer(q, meta, item) {
    if (item.locked && item.correctAns && item.correctAns.length) return { ans: item.correctAns, mode: 'locked' };
    if (item.pending && item.correctAns && item.correctAns.length) return { ans: item.correctAns, mode: 'locked' };
    if (isQuizFillType(q.type) || isQuizFillType(meta.type)) {
      // 填空题:只靠 AI 识别题目并计算;判错后把错误答案作为反馈再让 AI 重做,绝不穷举候选池
      item.mode = 'ai';
      const wrong = (item.wrong || []).filter(Boolean);
      let fb = wrong.length
        ? '注意:本题之前尝试的答案 ' + wrong.map((s) => JSON.stringify(s)).join('、') + ' 已被平台判定为错误。请重新完整识别题面公式并独立计算,给出与上述已判错答案不同的最终结果,不要重复已判错的答案。最终答案要像人手动填空一样:0 写成 0(不要写“零”),复数写成 -i(不要写 -\\mathrm{i}),分数写成 1/2,不要带 \\mathrm、\\text 等 LaTeX 排版命令。'
        : '';
      for (let attempt = 0; attempt < 4; attempt++) {
        const rawAns = await getAnswers(q, fb);
        item.aiCount = (item.aiCount || 0) + 1;
        const ans = (rawAns || []).map((a) => normalizeFillText(cl(clean(String(a == null ? '' : a))))).filter(Boolean);
        if (ans.length && aiIsValidAnswer(q, ans)) {
          const sig = answerSig(meta, ans);
          if (!(item.wrong || []).includes(sig)) {
            if (!item.aiHistory.some((h) => answerSig(meta, h) === sig)) item.aiHistory.push(ans);
            item.lastAiSig = sig;
            log(`[AI] 采用填空答案: ${ans.join(' / ')} (本题第 ${item.aiCount} 次识别/计算${fb ? ',已带错误反馈' : ''})`, 'info');
            return { ans, mode: 'ai' };
          }
          fb = '注意:平台已判定以下答案为错误: ' + wrong.map((s) => JSON.stringify(s)).join('、')
            + '。你刚才给出的 ' + JSON.stringify(sig) + ' 也是已判错的答案,必须重新审视并计算题目(注意复共轭、分子分母、极限方向与化简约分),给出与所有错误答案不同的最终结果;只输出像人手动填写的最终答案(如 0、-i、1/2),不要中文数字、不要 \\mathrm 等 LaTeX 排版命令。';
          log(`↻ AI 重复给出已判错的填空题答案 ${sig};按规则不穷举,重新识别题目并计算...`, 'warn');
        } else {
          fb = '注意:上一次回复不是有效的填空最终答案。请正确识别题面公式并计算,严格只输出最终答案本身(像人手动填写:0、-i、1/2;不要中文数字、不要 \\mathrm 等 LaTeX 命令、不要 $ 或解释),多个空用 | 分隔。';
          log(`⚠ AI 第 ${item.aiCount} 次未给出有效填空答案,重新识别题目再试...`, 'warn');
        }
      }
      log('⚠ 填空题 AI 未得到新的有效答案;按规则不穷举,稍后重新识别题目再试', 'warn');
      return { ans: [], mode: 'ai', failed: true };
    }
    let aiTries = 0;
    while (item.mode !== 'brute' && aiTries < 2) {
      aiTries++;
      if ((item.aiCount || 0) >= QUIZ_AI_MAX) { item.mode = 'brute'; break; }
      const wrong = (item.wrong || []).filter(Boolean);
      let fb = '';
      if (wrong.length) fb = '注意:本题之前尝试的答案 ' + wrong.map((s) => JSON.stringify(s)).join('、') + ' 已被平台判定为错误,请重新推理并换一个答案,不要重复已判错的答案。';
      const ans = await getAnswers(q, fb);
      item.aiCount = (item.aiCount || 0) + 1;
      if (ans && ans.length && aiIsValidAnswer(q, ans)) {
        const sig = answerSig(meta, ans);
        if (!(item.wrong || []).includes(sig)) {
          item.aiHistory.push(ans);
          item.lastAiSig = sig;
          log(`[AI] 采用答案: ${ans.join(' / ')} (本题第 ${item.aiCount} 次尝试)` + (item.aiCount > 1 ? ' [已带错误反馈]' : ''), 'info');
          return { ans, mode: 'ai' };
        }
        log(`↻ AI 又给出已判错答案 ${sig},本题改用穷举法`, 'warn');
        item.mode = 'brute';
        break;
      }
      log(`⚠ 本题 AI 未得到有效答案(第 ${item.aiCount}/${QUIZ_AI_MAX} 次)`, 'warn');
    }
    item.mode = 'brute';
    const cands = bruteCandidates(metaWithHistory(meta, item));
    if (!cands.length) return { ans: [], mode: 'brute', bruteIdx: 0, bruteTotal: 0 };
    const wrongSet = new Set(item.wrong || []);
    let start = ((item.bIndex % cands.length) + cands.length) % cands.length;
    let pickedIdx = -1;
    for (let k = 0; k < cands.length; k++) {
      const j = (start + k) % cands.length;
      if (!wrongSet.has(answerSig(meta, cands[j]))) { pickedIdx = j; break; }
    }
    if (pickedIdx < 0) {
      pickedIdx = start;
      const lastCycle = item.exhaustedCycle || 0;
      if (!lastCycle || Date.now() - lastCycle > 60000) {
        item.exhaustedCycle = Date.now();
        log(`⚠ 本题穷举候选(${cands.length} 个)已全部判错,继续循环尝试并保留逐题校准`, 'warn');
      }
    }
    item.bIndex = pickedIdx;
    return { ans: cands[pickedIdx], mode: 'brute', bruteIdx: pickedIdx, bruteTotal: cands.length };
  }
  function collectAccessibleWindows(preferred) {
    const out = [], seen = new Set();
    const add = (w, depth) => {
      if (!w || seen.has(w) || depth > 5) return;
      seen.add(w);
      let d = null;
      try { d = w.document; } catch (e) { return; }
      if (!d) return;
      out.push(w);
      let frames = [];
      try { frames = Array.from(d.querySelectorAll('iframe, frame')); } catch (e) { frames = []; }
      frames.forEach((f) => { try { add(f.contentWindow, depth + 1); } catch (e) { /* ignore */ } });
    };
    (preferred || []).forEach((w) => add(w, 0));
    add(window, 0);
    return out;
  }
  function clickModifyAnswer(win, outerWin) {
    const wins = collectAccessibleWindows([win, outerWin]);
    const norm = (el) => String((el && (el.textContent || el.value)) || '').replace(/\s+/g, '').trim();
    const MODIFY_RE = /^(修改答案|修改作答|重新作答|重新答题|重做本题|去修改|修改并重做|返回作答|返回重做|重做|去重做|修改)$/;
    for (const w of wins) {
      try {
        const as = Array.from(w.document.querySelectorAll('a, button, input[type=button], input[type=submit], [role="button"], [onclick], .jb_btn, .bluebtn, span, div, li, p'));
        for (const a of as) {
          const txt = norm(a) || String(a.getAttribute('aria-label') || a.getAttribute('title') || '').replace(/\s+/g, '').trim();
          if (!txt || txt.length > 14) continue;
          if (!(MODIFY_RE.test(txt) || (/^修改答案/.test(txt) && txt.length < 14))) continue;
          if (!isVisibleEl(a, w)) continue;
          let clickable = /^(A|BUTTON|INPUT)$/.test(a.tagName) || a.hasAttribute('onclick') || a.getAttribute('role') === 'button';
          try { clickable = clickable || /pointer/.test(w.getComputedStyle(a).cursor); } catch (e) { /* ignore */ }
          if (!clickable) continue;
          // 外层容器只负责包裹,真正可点的是里面的按钮/链时交给内层处理
          if (/^(DIV|SPAN|LI|P)$/.test(a.tagName) && a.querySelector('a,button,[onclick],[role="button"]')) continue;
          const target = a.closest('a, button, input[type=button], input[type=submit], [onclick], [role="button"]') || a;
          if (target && target !== a && txt !== norm(target)) continue;
          {
            let href = '';
            try { href = target.href || target.getAttribute('href') || ''; } catch (e) { /* ignore */ }
            clickElementRobust(target, w);
            return { ok: true, href, text: txt, tag: target.tagName };
          }
        }
      } catch (e) { /* ignore */ }
    }
    return { ok: false };
  }
  async function waitQuizEditable(outerWin, innerIframe, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      let prefWin = null, prefOuter = outerWin;
      try { prefWin = innerIframe && innerIframe.contentWindow; } catch (e) { /* ignore */ }
      for (const w of collectAccessibleWindows([prefWin, prefOuter])) {
        try {
          const d = w.document;
          if (!d || d.readyState === 'loading') continue;
          const ts = d.querySelectorAll('.TiMu');
          if (ts.length && isQuizDirectEditable(w)) return w;
        } catch (e) { /* ignore */ }
      }
      await sleep(0.6);
    }
    return false;
  }
  function quizHolderFinished(iframe) {
    try {
      const h = iframe.closest('.ans-attach-ct') || iframe.parentElement;
      return !!(h && h.classList.contains('ans-job-finished'));
    } catch (e) { return false; }
  }
  async function waitQuizOutcome(iframe, win, outerWin, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (quizHolderFinished(iframe)) return { type: 'finished' };
      let res = null;
      try { if (isQuizResultView(win)) res = analyzeQuizResult(win); } catch (e) { /* ignore */ }
      if (res) return { type: 'result', res };
      let failedTip = false;
      for (const d of [win, outerWin, window]) {
        try {
          const txt = d.document && d.document.body ? (d.document.body.innerText || '') : '';
          if (txt.includes('未达到及格线') || txt.includes('请重做')) failedTip = true;
        } catch (e) { /* ignore */ }
      }
      if (failedTip) return { type: 'failtip' };
      await sleep(0.8);
    }
    return { type: 'unknown' };
  }

  // 提交确认弹窗:学习通有的版本点主提交后先弹「确认提交？」(#workpop 的 #popok / #confirmSubWin 的确定),
  // 必须真的点到弹窗里的提交/确定按钮,不能直接替它调 submitCheckTimes。
  function isVisibleEl(el, w) {
    try {
      if (!el || !el.getBoundingClientRect) return false;
      const win = (el.ownerDocument && el.ownerDocument.defaultView) || w || window;
      const cs = win.getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    } catch (e) { return false; }
  }
  function clickElementRobust(el, w) {
    if (!el) return false;
    try {
      const jq = w && (w.jQuery || w.$);
      if (jq) { jq(el).trigger('click'); return true; }
    } catch (e) { /* ignore */ }
    try { el.click(); return true; } catch (e) { return false; }
  }
  function tryClickSubmitConfirm(win) {
    let wins = [];
    try { wins = collectAccessibleWindows([win]); } catch (e) { wins = [win]; }
    const norm = (el) => String((el && (el.textContent || el.value)) || '').replace(/\s+/g, '').trim();
    for (const w of wins) {
      try {
        const d = w.document;
        if (!d) continue;
        // 1) 最常见:workPop 生成的 #workpop,内容是「确认提交？」,确认按钮 #popok 文案是「提交」
        const wp = d.querySelector('#workpop');
        if (wp && isVisibleEl(wp, w)) {
          const content = norm(d.querySelector('#popcontent')) || norm(wp);
          if (/确认提交|确认交卷|提交吗|提交？|提交\?/.test(content)) {
            const ok = d.querySelector('#popok') || Array.from(wp.querySelectorAll('a,button,.jb_btn')).find((b) => isVisibleEl(b, w) && /^(提交|确定|确认提交|确认)$/.test(norm(b)));
            if (ok && isVisibleEl(ok, w)) {
              const label = norm(ok) || '提交';
              clickElementRobust(ok, w);
              return { ok: true, which: '#popok', label };
            }
          }
        }
        // 2) 另一套弹窗 #confirmSubWin:标题「确认提交？」,蓝按钮「确定」onclick=submitCheckTimes()
        const cw = d.querySelector('#confirmSubWin');
        if (cw && isVisibleEl(cw, w) && /确认提交|确认交卷|提交吗/.test(norm(cw))) {
          const btn = Array.from(cw.querySelectorAll('a,button,input[type=button],input[type=submit],.bluebtn')).find((b) => isVisibleEl(b, w) && /^(提交|确定|确认提交|确认)$/.test(norm(b)));
          if (btn) { const label = norm(btn); clickElementRobust(btn, w); return { ok: true, which: '#confirmSubWin', label }; }
        }
        // 3) 其他模板的确认弹窗
        const boxes = Array.from(d.querySelectorAll('.popDiv, .AlertCon02, .layui-layer, [role="dialog"], .modal, .ant-modal, .ui-dialog'));
        for (const box of boxes) {
          if (!isVisibleEl(box, w) || box.closest('#worktoast, #hintPop, #toastPop')) continue;
          const txt = norm(box);
          if (!/确认提交|确认交卷|提交吗|提交？|提交\?/.test(txt)) continue;
          const btn = Array.from(box.querySelectorAll('a,button,input[type=button],input[type=submit],.bluebtn,.jb_btn')).find((b) => isVisibleEl(b, w) && /^(提交|确定|确认提交|确认)$/.test(norm(b)));
          if (btn) { const label = norm(btn); clickElementRobust(btn, w); return { ok: true, which: '弹窗', label }; }
        }
      } catch (e) { /* ignore */ }
    }
    return { ok: false };
  }
  async function waitClickSubmitConfirm(win, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const r = tryClickSubmitConfirm(win);
      if (r.ok) {
        log(`✓ 已点击确认提交弹窗的「${r.label || '提交'}」按钮(${r.which}),等待平台判分...`, 'ok');
        return true;
      }
      await sleep(0.35);
    }
    return false;
  }

  /* ==================== 作业/考试:严格交叉验证 + 安全提交 ==================== */
  function uniqueQuestionElements(win, selector) {
    let els = [];
    try { els = Array.from(win.document.querySelectorAll(selector || '.questionLi, .TiMu')); } catch (e) { return []; }
    return els.filter((el) => !els.some((other) => other !== el && other.contains(el)));
  }
  function verifyQuizAnswerDom(q, el, ans, win) {
    try {
      const t = String(q.type);
      if (t === '0' || t === '1') {
        const idx = matchAnswer(ans, q.options);
        if (!idx.length) return false;
        const inputs = Array.from(el.querySelectorAll('input[type=radio],input[type=checkbox]'));
        const optCount = (q.options || []).length;
        if (inputs.length && inputs.length === optCount) {
          for (let i = 0; i < inputs.length; i++) {
            if (!!inputs[i].checked !== idx.includes(i)) return false;
          }
          return true;
        }
        const lis = Array.from(el.querySelectorAll('ul li'));
        if (lis.length && lis.length === optCount) {
          const sel = (li) => {
            const inp = li.querySelector('input[type=radio],input[type=checkbox]');
            return li.getAttribute('aria-checked') === 'true' || !!li.querySelector('.check_answer,.check_answer_dx') || !!(inp && inp.checked);
          };
          for (let i = 0; i < lis.length; i++) if (sel(lis[i]) !== idx.includes(i)) return false;
          return true;
        }
        return true; // 其他自定义 DOM 由 setQuizAnswer 的即时回读负责
      }
      if (t === '3') {
        const wantTrue = (ans || []).some((x) => /^(正确|对|√|✓|T|true|是)$/i.test(String(x || '')));
        // 新版 .TiMu 判断题没有 radio input，靠 li.check_answer / aria-checked / hidden answerN 回显；
        // 必须读取真实选中项，否则改错题时即使没点上也会被旧逻辑当成 true。
        const lis = Array.from(el.querySelectorAll('ul li'));
        if (lis.length) {
          let foundSelected = false, selTruth = null;
          lis.forEach((li) => {
            const inp = li.querySelector('input[type=radio],input[type=checkbox]');
            const span = li.querySelector('.num_option');
            let val = inp ? String(inp.value || '').trim().toLowerCase() : (span ? String(span.getAttribute('data') || '').trim().toLowerCase() : '');
            let truth = null;
            if (val === 'true' || val === '1') truth = true;
            else if (val === 'false' || val === '0') truth = false;
            if (truth === null) {
              const txt = String((li.querySelector('.after') || li).textContent || '').replace(/\s+/g, '');
              if (/^(对|正确|√|✓|是|T|true)/i.test(txt)) truth = true;
              else if (/^(错|错误|×|✕|否|F|false)/i.test(txt)) truth = false;
            }
            const sel = li.getAttribute('aria-checked') === 'true' || !!li.querySelector('.check_answer,.check_answer_dx') || !!(inp && inp.checked);
            if (sel && truth !== null) { foundSelected = true; selTruth = truth; }
          });
          if (foundSelected) return selTruth === wantTrue;
          const h = Array.from(el.querySelectorAll('input[type=hidden]')).find((inp) => /^answer\d+$/.test(inp.name || inp.id || ''));
          if (h && !el.querySelectorAll('input[type=radio],input[type=checkbox]').length) {
            const v = String(h.value || '').trim().toLowerCase();
            if (v === 'true' || v === '1' || v === 'a') return wantTrue;
            if (v === 'false' || v === '0' || v === 'b') return !wantTrue;
          }
        }
        const inputs = Array.from(el.querySelectorAll('input[type=radio],input[type=checkbox]'));
        if (!inputs.length) return false;
        const chosen = inputs.find((i) => i.checked);
        if (!chosen) return false;
        const v = String(chosen.value || '').trim().toLowerCase();
        let truth = null;
        if (v === 'true' || v === '1' || v === 'a') truth = true;
        else if (v === 'false' || v === '0' || v === 'b') truth = false;
        return truth === wantTrue;
      }
      if (t === '2') {
        const want = (ans || []).map((x) => humanizeFillAnswer(x)).filter(Boolean);
        if (!want.length) return false;
        const plainTxt = (s) => cl(stripTags(String(s || '').replace(/<br\s*\/?>/gi, ''))).replace(/\s+/g, '');
        let actual = [];
        const ues = collectUEEditors(el, win);
        if (ues.length) {
          actual = ues.slice(0, want.length).map((x) => {
            try { return plainTxt(x.ed.getContent ? x.ed.getContent() : ''); } catch (e) { return ''; }
          });
        }
        if (!actual.length) {
          const tas = Array.from(el.querySelectorAll('textarea')).filter((t) => !!(t.id || t.name || '').trim());
          actual = tas.map((t) => plainTxt(t.value));
        }
        if (!actual.length) {
          const ins = Array.from(el.querySelectorAll('input[type=text], input:not([type])')).filter((t) => !!(t.id || t.name || '').trim());
          actual = ins.map((t) => plainTxt(t.value));
        }
        if (!actual.length) {
          const rich = Array.from(el.querySelectorAll('[contenteditable="true"],[contenteditable=""]'));
          actual = rich.map((n) => plainTxt(n.innerText || n.textContent));
        }
        const okAll = actual.length >= want.length && want.every((w, i) => actual[i] === plainTxt(w));
        if (!okAll) {
          log(`🔎 填空题回读不一致:期望[${want.join(' | ')}] 实际[${actual.join(' | ')}] 来源=${ues.length ? 'UE(' + ues.map((u) => u.id).join(',') + ')' : 'textarea/input'}`, 'warn');
        }
        return okAll;
      }
      return true;
    } catch (e) { return false; }
  }
  async function answerStrictQuestions(els, win, label, opts) {
    opts = opts || {};
    const total = els.length;
    const results = [];
    let okCount = 0;
    if (!total) return { ok: false, total: 0, okCount: 0, results: [] };
    log(`🧠 ${label}:共 ${total} 题;每题用三种不同方法独立作答并交叉验证(最多3轮),全题通过才提交`, 'ok');
    for (let i = 0; i < total; i++) {
      if (PAUSED) { log('⏸ 已暂停,停止后续严格答题', 'warn'); break; }
      const el = els[i];
      const q = el.matches('.questionLi') ? extractWorkQuestion(el, { preview: !!opts.preview }) : extractQuizQuestion(el);
      if (!q) {
        results.push({ ok: false, reason: '题干提取失败' });
        log(`❌ ${label} 第 ${i + 1}/${total} 题题干提取失败,停止提交`, 'err');
        continue;
      }
      if (!q.question || q.question.length < 1) {
        results.push({ ok: false, reason: '题干为空' });
        log(`❌ ${label} 第 ${i + 1}/${total} 题题干为空,停止提交`, 'err');
        continue;
      }
      await randomSleep(CONFIG.answerIntervalMin, CONFIG.answerIntervalMax);
      const r = await getStrictAnswers(q, `${label}第${i + 1}题`);
      if (!r.ok) {
        results.push({ ok: false, q, reason: r.reason });
        log(`❌ ${label} 第 ${i + 1}/${total} 题未通过交叉验证: ${r.reason} (本题不猜测,严格模式不提交整卷)`, 'err');
        if (/未启用|未填写|已暂停|均调用失败/.test(String(r.reason || ''))) break;
        continue;
      }
      const answers = r.answers || [];
      let setOk = false;
      try { setOk = setQuizAnswer(answers, q, el, win); } catch (e) { setOk = false; }
      if (setOk) await sleep(0.15);
      const verified = setOk && verifyQuizAnswerDom(q, el, answers, win);
      if (verified) okCount++;
      const ansText = formatStrictAns(q, answers).replace(/\|/g, ' | ').slice(0, 120);
      results.push({ ok: verified, q, answers, votes: r.votes, total: r.total, rounds: r.rounds });
      log(`第 ${i + 1}/${total} 题(类型${q.type}) ${verified ? '✓ 三路交叉验证通过并回读成功' : '✗ 交叉验证通过但写入/回读失败'} [${r.votes}/${r.total}票,${r.rounds}轮] ${ansText}`, verified ? 'ok' : 'err');
      if (!verified) {
        log(`⚠ ${label} 第 ${i + 1} 题页面写入/回读失败,严格模式不会提交`, 'warn');
      }
    }
    return { ok: total > 0 && okCount === total && results.length === total && results.every((x) => x.ok), total, okCount, results };
  }
  function findStrictSubmitButton(win, extraLabels) {
    const labels = (extraLabels || []).concat(['提交作业', '提交试卷', '交卷', '提交答案', '提交测验', '提交']);
    let nodes = [];
    try { nodes = Array.from(win.document.querySelectorAll('a, button, input[type=button], input[type=submit], .Btn_blue_1, .bluebtn, .jb_btn')); } catch (e) { return null; }
    const txt = (n) => String(n.value || n.textContent || '').replace(/\s+/g, '').trim();
    for (const kw of labels) {
      const hit = nodes.find((n) => isVisibleEl(n, win) && txt(n) === kw);
      if (hit) return hit;
    }
    for (const kw of labels) {
      const hit = nodes.find((n) => {
        if (!isVisibleEl(n, win)) return false;
        const t = txt(n);
        return t.includes(kw) && !/确认提交|取消|暂存|保存/.test(t);
      });
      if (hit) return hit;
    }
    return null;
  }
  function strictPopupState(win) {
    let d = null;
    try { d = win.document; } catch (e) { return null; }
    if (!d) return null;
    const normTxt = (el) => String((el && (el.innerText || el.textContent)) || '').replace(/\s+/g, '').trim();
    // 提交后失败/提示弹窗
    for (const sel of ['#submitBack', '#verifyCodeWin', '#saveSuccess']) {
      const box = d.querySelector(sel);
      if (!box || !isVisibleEl(box, win)) continue;
      if (sel === '#verifyCodeWin') return { blocked: true, reason: '平台要求图形验证码,无法自动确认' };
      if (sel === '#submitBack') return { failed: true, reason: normTxt(box).slice(0, 120) };
      if (sel === '#saveSuccess') {
        const msg = normTxt(d.querySelector('#saveSuccessContent') || box);
        if (!/保存成功/.test(msg)) return { failed: true, reason: msg.slice(0, 120) };
      }
    }
    const boxes = Array.from(d.querySelectorAll('#workpop, #confirmSubWin, .popDiv, .AlertCon02, .layui-layer, [role="dialog"], .modal, .ant-modal, .ui-dialog'));
    for (const box of boxes) {
      if (!isVisibleEl(box, win) || box.closest('#worktoast, #hintPop, #toastPop')) continue;
      const t = normTxt(box);
      if (!t) continue;
      if (/未做完|未答|还有.{0,12}未|有空题|未完成/.test(t) && /确认提交|提交吗|交卷/.test(t)) {
        return { blocked: true, reason: '平台提示仍有未完成题目:' + t.slice(0, 100) };
      }
      if (/验证码|图形验证/.test(t)) return { blocked: true, reason: '平台要求图形验证码' };
      if (/很遗憾|未达到及格线|请重做/.test(t)) return { failed: true, reason: t.slice(0, 100) };
      if (!/确认提交|确认交卷|提交试卷吗|提交吗|确认要提交|提交后.{0,8}(?:不能|不可)|是否提交|是否交卷/.test(t)) continue;
      const btns = Array.from(box.querySelectorAll('a, button, input[type=button], input[type=submit], .bluebtn, .jb_btn'));
      const btn = btns.find((b) => isVisibleEl(b, win) && /^(确定|确认|确认提交|确认交卷|提交|交卷|是)$/.test(normTxt(b)));
      if (btn) return { submitBtn: btn, label: normTxt(btn), which: box.id || box.className || '弹窗', text: t.slice(0, 80) };
    }
    return null;
  }
  async function submitStrictWork(win, label, opts) {
    opts = opts || {};
    const btn = findStrictSubmitButton(win, opts.labels);
    if (!btn) {
      log(`⚠ ${label} 未找到可见提交按钮(可能已提交/需手动提交/页面结构变化),未点击任何按钮`, 'warn');
      return { ok: false, reason: 'no-submit-button' };
    }
    // 先让 UEditor 的全部填空同步到隐藏 textarea
    try {
      Array.from(win.document.querySelectorAll('textarea')).forEach((ta) => {
        const id = ta.id || ta.name || '';
        if (!/^answerEditor/i.test(id)) return;
        try {
          for (const ue of getPageUEs(win)) {
            const ed = (typeof ue.getEditor === 'function' ? ue.getEditor(id) : null) || (ue.instants && ue.instants[id]) || null;
            if (ed) { if (typeof ed.sync === 'function') ed.sync(); break; }
          }
        } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
    try { win.alert = () => {}; } catch (e) { /* ignore */ }
    const mainLabel = String(btn.value || btn.textContent || '').replace(/\s+/g, '').trim();
    log(`📤 ${label}:全部题目已通过三路交叉验证,点击「${mainLabel || '提交'}」...`, 'ok');
    try { clickElementRobust(btn, win); } catch (e) { log(`点击提交按钮异常: ${e.message || e}`, 'err'); return { ok: false, reason: 'click-error' }; }
    let confirmed = 0;
    const start = Date.now();
    while (Date.now() - start < 20000) {
      if (PAUSED) return { ok: false, reason: 'paused' };
      let st = null;
      try { st = strictPopupState(win); } catch (e) { /* ignore */ }
      if (st) {
        if (st.blocked) { log(`⛔ ${label} 提交被平台拦截: ${st.reason}`, 'err'); return { ok: false, reason: st.blocked }; }
        if (st.failed) { log(`⚠ ${label} 提交失败/提示: ${st.reason}`, 'err'); return { ok: false, reason: st.reason }; }
        if (st.submitBtn) {
          log(`✓ ${label} 已触发确认弹窗(${st.which}:${st.text}),点击「${st.label}」确认提交...`, 'ok');
          try { clickElementRobust(st.submitBtn, win); } catch (e) { /* ignore */ }
          confirmed++;
          await sleep(0.7);
          // 有些平台在确认后又弹一次「还有未做完/二次确认」;继续观察,最多处理两次确认
          if (confirmed >= 2) { await sleep(1.5); return { ok: true, submitted: true, confirmations: confirmed }; }
          const stopAt = Date.now() + 3500;
          let nextPopup = false;
          while (Date.now() < stopAt) {
            let st2 = null; try { st2 = strictPopupState(win); } catch (e) { /* ignore */ }
            if (st2) {
              if (st2.blocked) { log(`⛔ ${label} 提交被平台拦截: ${st2.reason}`, 'err'); return { ok: false, reason: st2.blocked }; }
              if (st2.failed) { log(`⚠ ${label} 提交失败/提示: ${st2.reason}`, 'err'); return { ok: false, reason: st2.reason }; }
              if (st2.submitBtn) { nextPopup = true; break; }
            }
            await sleep(0.25);
          }
          if (!nextPopup) {
            await sleep(1.8);
            log(`✓ ${label} 已确认提交(${confirmed}次),等待平台判分/跳转`, 'ok');
            return { ok: true, submitted: true, confirmations: confirmed };
          }
          continue;
        }
      }
      // 页面可能已经跳转/正在刷新;若本脚本仍在执行,35ms*.. 的 sleep 保持不会阻塞
      await sleep(0.3);
    }
    if (confirmed) { log(`✓ ${label} 已点击确认提交(${confirmed}次),等待平台处理`, 'ok'); return { ok: true, submitted: true, confirmations: confirmed }; }
    log(`⚠ ${label} 点击提交后未出现确认弹窗,页面可能已直接提交或结构变化`, 'warn');
    return { ok: false, reason: 'no-confirm-popup' };
  }

  /* ==================== 未满分自动重做:先确认错题,再只改错题 ==================== */
  const STRICT_RETRY_KEY = 'cx_strict_retry_v1';
  const STRICT_REDO_MAX = 5;
  function getWorkUrlInfo(href) {
    try {
      const u = new URL(String(href || location.href), location.href);
      return {
        workId: u.searchParams.get('workId') || '',
        answerId: u.searchParams.get('workAnswerId') || u.searchParams.get('answerId') || '',
        courseId: u.searchParams.get('courseId') || '',
        classId: u.searchParams.get('classId') || '',
        path: u.pathname || ''
      };
    } catch (e) { return { workId: '', answerId: '', courseId: '', classId: '', path: '' }; }
  }
  function loadStrictRetry() {
    try { const o = JSON.parse(localStorage.getItem(STRICT_RETRY_KEY) || 'null'); return (o && typeof o === 'object') ? o : null; } catch (e) { return null; }
  }
  function saveStrictRetry(st) {
    try { st.updatedAt = Date.now(); localStorage.setItem(STRICT_RETRY_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ }
  }
  function clearStrictRetry() {
    try { localStorage.removeItem(STRICT_RETRY_KEY); } catch (e) { /* ignore */ }
  }
  function strictResultTxt(el) {
    return String((el && (el.innerText || el.textContent)) || '').replace(/\u00a0/g, ' ').replace(/\r/g, '');
  }
  // 读取结果页每题显示出来的「正确答案」。选择题只取字母,判断题统一成 正确/错误,
  // 填空题按“第X空”拆分,同一空的多个可接受写法(如 1/8；0.125)取第一种。
  function parseResultCorrectInfo(el, type) {
    const out = { raw: '', answers: [], display: '', optionTexts: [] };
    try {
      const txt = strictResultTxt(el);
      const m = txt.match(/正确答案\s*[:：]?\s*([\s\S]*?)(?=\s*我的答案\s*[:：]?|\s*得分\s*[:：]?|\s*答案解析|$)/);
      if (!m) return out;
      const seg = String(m[1] || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
      out.raw = seg;
      if (type === '3') {
        const compact = seg.replace(/\s+/g, '');
        if (/^(√|✓|对|正确|A|T|true)$/i.test(compact) || /[√✓]|正确/.test(compact)) out.answers = ['正确'];
        else if (/^(×|✕|✗|错|错误|B|F|false)$/i.test(compact) || /[×✕]|错误/.test(compact)) out.answers = ['错误'];
        out.display = out.answers[0] || compact;
        return out;
      }
      if (type === '0' || type === '1') {
        const compact = seg.replace(/\s+/g, '').toUpperCase();
        let letters = (compact.match(/^[A-H]+/) || [])[0] || '';
        if (!letters) letters = (compact.match(/[A-H](?=[、.．:：)）]|$)/g) || []).join('');
        if (letters) {
          out.answers = type === '1' ? Array.from(new Set(letters.split(''))) : [letters];
          out.display = letters;
        } else out.display = seg;
        return out;
      }
      if (type === '2') {
        const re = /第[一二三四五六七八九十0-9]+空\s*[:：]?\s*([\s\S]*?)(?=\n?\s*第[一二三四五六七八九十0-9]+空\s*[:：]?|$)/g;
        const parts = [];
        let mm;
        while ((mm = re.exec(seg))) parts.push(String(mm[1] || '').trim());
        if (!parts.length) parts.push(seg);
        out.answers = parts.map((p) => {
          const first = String(p || '').replace(/\s+/g, ' ').split(/[；;]|\s+或\s+/)[0].trim();
          return humanizeFillAnswer(first);
        }).filter(Boolean);
        out.display = out.answers.join(' | ') || seg;
        return out;
      }
      out.display = seg;
      out.answers = seg ? [cl(clean(seg))].filter(Boolean) : [];
    } catch (e) { /* ignore */ }
    return out;
  }
  function analyzeStrictResult(win) {
    const els = Array.from(win.document.querySelectorAll('.TiMu'));
    const body = String((win.document.body && win.document.body.innerText) || '');
    let full = 100;
    const fm = body.match(/满分\s*[:：]?\s*([\d.]+)/);
    if (fm) { const v = parseFloat(fm[1]); if (!Number.isNaN(v) && v > 0) full = v; }
    const items = [];
    let anyScore = false, total = 0;
    els.forEach((el, i) => {
      const rawTxt = strictResultTxt(el);
      const titleEl = el.querySelector('.Zy_TItle') || el.querySelector('.clearfix');
      const titleTxt = titleEl ? strictResultTxt(titleEl) : '';
      let type = /判断题/.test(titleTxt) ? '3' : /填空题/.test(titleTxt) ? '2' : /多选题/.test(titleTxt) ? '1' : /单选题/.test(titleTxt) ? '0' : '';
      let q = null;
      try { q = extractQuizQuestion(el); } catch (e) { q = null; }
      if (!type) type = (q && q.type) ? String(q.type) : '0';
      let score = null;
      const sn = el.querySelector('.answerScore .scoreNum, .newAnswerScore .scoreNum, .scoreNum');
      if (sn) {
        const v = parseFloat(String(sn.textContent || '').replace(/[^\d.]/g, ''));
        if (!Number.isNaN(v)) score = v;
      }
      if (score == null) {
        const ms = rawTxt.match(/得分\s*[:：]?\s*([\d.]+)\s*分/);
        if (ms) score = parseFloat(ms[1]);
      }
      if (score != null) { anyScore = true; total += score; }
      const correctIcon = !!el.querySelector('.marking_dui, i.dui, [aria-label="答案正确"]');
      const wrongIcon = !!el.querySelector('.marking_cuo, i.cuo, .cuo, [aria-label="答案错误"]');
      const myAns = (() => { try { return parseResultMyAnswer(el, type); } catch (e) { return []; } })();
      const corr = parseResultCorrectInfo(el, type);
      if ((type === '0' || type === '1') && corr.answers.length && q && q.options && q.options.length) {
        try {
          const idxs = matchAnswer(corr.answers, q.options);
          corr.optionTexts = idxs.map((k) => q.options[k]).filter(Boolean);
        } catch (e) { /* ignore */ }
      }
      let isWrong = false;
      if (correctIcon) isWrong = false;
      else if (wrongIcon) isWrong = true;
      else if (score != null) isWrong = score <= 0.0001;
      else if (corr.answers.length && myAns.length) {
        try {
          const meta = { type, optionCount: (q && q.options ? q.options.length : 0), blanks: (q && q.tiankongSize) || 1 };
          isWrong = answerSig(meta, myAns) !== answerSig(meta, corr.answers);
        } catch (e) { isWrong = false; }
      }
      items.push({
        i, type, title: titleTxt.replace(/\s+/g, ' ').trim().slice(0, 80),
        question: q ? q.question : rawTxt.slice(0, 200),
        options: q && q.options ? q.options : [], tiankongSize: q && q.tiankongSize ? q.tiankongSize : 1,
        score, hasScore: score != null, isWrong, myAns, correctAns: corr.answers,
        correctDisplay: corr.display, correctRaw: corr.raw, optionTexts: corr.optionTexts
      });
    });
    const allCorrect = items.length > 0 && items.every((x) => !x.isWrong);
    const isFull = allCorrect && (anyScore ? total >= full - 0.01 : true);
    return { items, total, full, anyScore, isFull };
  }
  function scanWorkCards() {
    const cards = [];
    try {
      const norm = (el) => String((el && (el.value || el.textContent)) || '').replace(/\s+/g, '').trim();
      const seen = new Set();
      const viewLinks = Array.from(document.querySelectorAll('a, button, input[type=button]'))
        .filter((el) => isVisibleEl(el, window) && norm(el) === '查看');
      viewLinks.forEach((view) => {
        let card = view.parentElement;
        for (let d = 0; d < 9 && card; d++) {
          const txt = String(card.innerText || card.textContent || '').replace(/\s+/g, ' ');
          const linkEls = Array.from(card.querySelectorAll('a, button, input[type=button]'));
          const viewCnt = linkEls.filter((e) => norm(e) === '查看').length;
          if (viewCnt === 1 && /已完成/.test(txt) && /\d+(?:\.\d+)?\s*分/.test(txt)) break;
          card = card.parentElement;
        }
        if (!card || seen.has(card)) return;
        const txt = String(card.innerText || card.textContent || '').replace(/\s+/g, ' ');
        if (!/已完成/.test(txt)) return;
        const sm = txt.match(/(\d+(?:\.\d+)?)\s*分/);
        if (!sm) return;
        const score = parseFloat(sm[1]);
        const links = Array.from(card.querySelectorAll('a, button, input[type=button]'));
        const redo = links.find((e) => /^\[?重做\]?$/.test(norm(e))) || null;
        let viewHref = '';
        try { viewHref = view.href || view.getAttribute('href') || ''; } catch (e) { /* ignore */ }
        const wi = getWorkUrlInfo(viewHref);
        const title = txt.split(/开始时间/)[0].trim();
        seen.add(card);
        cards.push({ card, redo, view, viewHref, title, score, workId: wi.workId, answerId: wi.answerId });
      });
    } catch (e) { /* ignore */ }
    return cards;
  }
  function findRedoDialogConfirm() {
    try {
      const norm = (el) => String((el && (el.value || el.textContent)) || '').replace(/\s+/g, '').trim();
      const boxes = Array.from(document.querySelectorAll('#workpop, .popDiv, .AlertCon02, .layui-layer, [role="dialog"], .modal, .ant-modal, .ui-dialog, .wbox, .wouter'));
      for (const box of boxes) {
        if (!isVisibleEl(box, window)) continue;
        const txt = String(box.innerText || box.textContent || '').replace(/\s+/g, '');
        if (!/重做|重新做|重新作答|清空|覆盖|再次作答/.test(txt)) continue;
        const btn = Array.from(box.querySelectorAll('a, button, input[type=button], input[type=submit], .bluebtn, .jb_btn')).find((b) => isVisibleEl(b, window) && /^(确定|确认|重做|继续|是)$/.test(norm(b)));
        if (btn) return { btn, box };
      }
    } catch (e) { /* ignore */ }
    return null;
  }
  function startViewingWork(card, state, logLine) {
    state.title = card.title || state.title || '';
    state.workId = card.workId || state.workId || '';
    state.answerId = card.answerId || state.answerId || '';
    state.listUrl = location.href;
    state.viewUrl = card.viewHref || '';
    state.stage = 'viewing_result';
    state.updatedAt = Date.now();
    saveStrictRetry(state);
    log(logLine, 'warn');
    const href = card.viewHref;
    if (href && /^https?:/i.test(href)) { location.href = href; return; }
    if (card.view) clickElementRobust(card.view, window);
  }
  async function strictWorkListWatcher() {
    initPanel();
    log('📚 作业列表监控已启动:检查未满分作业,自动确认错题并只改错题', 'info');
    let busy = false, lastNote = '', lastCardSig = '', lastStateSig = '';
    const tick = async () => {
      if (busy || PAUSED) return;
      if (!CONFIG.strictCrossCheck || !CONFIG.strictAutoSubmit) return;
      busy = true;
      try {
        const state = loadStrictRetry();
        const sSig = state ? `${state.stage}:${state.workId || ''}:${state.attempts || 0}:${(state.wrong || []).join(',')}` : '';
        if (sSig !== lastStateSig) {
          lastStateSig = sSig;
          if (state) log(`🗂 待处理记录: 阶段=${state.stage},workId=${state.workId || '?'},作业=${state.title || '?'},已重做=${state.attempts || 0}次,上次确认错题=${(state.wrong || []).map((i) => '第' + (Number(i) + 1) + '题').join('、') || '无'}`, 'info');
        }
        if (state && state.stage === 'stopped') return;
        if (state && ['viewing_result', 'redoing'].includes(state.stage)) return;
        if (state && state.stage === 'redo_loading') {
          const conf = findRedoDialogConfirm();
          if (conf) {
            const txt = String(conf.box.innerText || '').replace(/\s+/g, ' ').slice(0, 80);
            log(`✓ 已点击重做确认弹窗「${String(conf.btn.value || conf.btn.textContent || '').trim()}」(${txt})`, 'ok');
            state.stage = 'redo_loading';
            saveStrictRetry(state);
            clickElementRobust(conf.btn, window);
          }
          return;
        }
        const cards = scanWorkCards();
        const cardSig = cards.map((c) => `${c.title}:${c.score}:${c.workId}`).join(' | ');
        if (cardSig !== lastCardSig) {
          lastCardSig = cardSig;
          log(`作业列表扫描: ${cardSig ? cards.map((c) => `${c.title||'(无标题)'}(${c.score}分,workId=${c.workId||'?'})`).join('；') : '没有带[重做]的已完成卡片'}`, 'info');
        }
        if (state && state.stage === 'submitted') {
          const card = cards.find((c) => (state.workId && String(c.workId) === String(state.workId)) || (state.title && c.title === state.title));
          if (!card) {
            const note = `⚠ 作业列表暂未找到刚提交的作业(待处理 workId=${state.workId || '?'},标题=${state.title || '?'},已扫描可重做卡片 ${cards.length} 个)`;
            if (lastNote !== note) { lastNote = note; log(note, 'warn'); }
            return;
          }
          state.title = card.title || state.title;
          state.workId = card.workId || state.workId;
          const full = state.full || 100;
          if (card.score >= full - 0.01) {
            log(`✅ 「${card.title}」最终得分 ${card.score}/${full} 满分,自动重做结束(共重做 ${state.attempts || 0} 次;上次确认错题 ${(state.wrong || []).length} 道)`, 'ok');
            clearStrictRetry();
            return;
          }
          if (!card.redo) {
            state.stage = 'stopped';
            saveStrictRetry(state);
            log(`⚠ 「${card.title}」当前 ${card.score} 分未满分,但列表没有[重做]入口(老师可能不允许再次作答),停止自动重做`, 'warn');
            return;
          }
          if ((state.attempts || 0) >= STRICT_REDO_MAX) {
            state.stage = 'stopped';
            saveStrictRetry(state);
            log(`⛔ 「${card.title}」已自动重做 ${state.attempts} 次仍未满分(当前 ${card.score} 分),停止循环请人工检查`, 'err');
            return;
          }
          state.currentScore = card.score;
          startViewingWork(card, state, `📊 「${card.title}」本次 ${card.score} 分未满分;先打开结果页确认哪些题错了、正确答案是什么...`);
          return;
        }
        if (state && state.stage === 'redo_from_list') {
          const card = cards.find((c) => (state.workId && String(c.workId) === String(state.workId)) || (state.title && c.title === state.title));
          if (!card) {
            const note = '⚠ 返回作业列表后未找到待重做的作业卡片,等待刷新...';
            if (lastNote !== note) { lastNote = note; log(note, 'warn'); }
            return;
          }
          if (!card.redo) {
            state.stage = 'stopped';
            saveStrictRetry(state);
            log(`⚠ 「${card.title}」没有[重做]入口,无法继续自动订正`, 'warn');
            return;
          }
          log(`↩ 错题已确认(${(state.wrong || []).length} 道);点击「${card.title}」的[重做]...`, 'warn');
          state.stage = 'redo_loading';
          state.updatedAt = Date.now();
          saveStrictRetry(state);
          try { if (typeof unsafeWindow !== 'undefined') unsafeWindow.confirm = () => true; } catch (e) { /* ignore */ }
          try { window.confirm = () => true; } catch (e) { /* ignore */ }
          clickElementRobust(card.redo, window);
          return;
        }
        if (!state) {
          const nonfull = cards.filter((c) => c.score < 99.999 && c.redo);
          if (!nonfull.length) return;
          const card = nonfull[0];
          const st = { workId: card.workId, answerId: card.answerId, title: card.title, full: 100, attempts: 0, stage: 'viewing_result', listUrl: location.href, viewUrl: card.viewHref, createdAt: Date.now(), updatedAt: Date.now() };
          startViewingWork(card, st, `📋 发现未满分作业「${card.title}」(${card.score}分),先查看结果确认错题,再自动重做...`);
          return;
        }
      } catch (e) {
        const note = '作业列表监控异常: ' + String(e && e.message || e);
        if (lastNote !== note) { lastNote = note; log(note, 'err'); }
      } finally { busy = false; }
    };
    await tick();
    setInterval(tick, 2500);
  }
  async function strictWorkResultWatcher() {
    initPanel();
    const info = getWorkUrlInfo(location.href);
    let state = loadStrictRetry();
    if (!state || (info.workId && state.workId && String(info.workId) !== String(state.workId))) {
      log('ℹ 当前是作业查看/结果页,没有待处理的未满分任务;不自动重做', 'info');
      return;
    }
    if (!['viewing_result', 'redo_from_list'].includes(state.stage)) return;
    await waitElementLoaded(window, '.TiMu', 30000);
    await sleep(0.8);
    if (window.document.querySelector('.font-cxsecret')) {
      log('🔐 结果页检测到字体加密,正在解密以便确认错题...', 'warn');
      try { await decodeFont(window); } catch (e) { /* ignore */ }
    }
    const res = analyzeStrictResult(window);
    if (!res.items.length) { log('⚠ 结果页未解析到题目,停止自动重做', 'err'); return; }
    log(`📊 结果确认「${state.title || document.title}」:得分 ${res.anyScore ? (res.total + '/' + res.full) : '(未读到逐题分)'};满分=${res.isFull ? '是' : '否'}`, res.isFull ? 'ok' : 'warn');
    if (res.isFull) { clearStrictRetry(); log('✅ 结果页显示满分,无需重做', 'ok'); return; }
    const wrong = res.items.filter((x) => x.isWrong);
    if (!wrong.length) {
      log('⚠ 总分未满分但没有识别出具体错题(可能结果页未显示逐题得分/正确答案);为避免乱改,不自动重做', 'warn');
      return;
    }
    wrong.forEach((x) => {
      const qtxt = String(x.question || x.title || '').replace(/\s+/g, ' ').slice(0, 70);
      log(`❌ 确认错题 第${x.i + 1}题(类型${x.type}) ${x.hasScore ? x.score + '分' : ''}:原答=${(x.myAns || []).join(' / ') || '(未读到)'} → 正确答案=${x.correctDisplay || x.correctAns.join(' / ') || '(页面未显示)'} | ${qtxt}`, 'warn');
    });
    log(`✓ 其余 ${res.items.length - wrong.length} 道题判定为正确:重做时保持原答案不改动`, 'ok');
    state = Object.assign({}, state, {
      workId: info.workId || state.workId,
      answerId: info.answerId || state.answerId,
      title: state.title || String(document.title || '').replace(/-作业.*$/, ''),
      full: res.full || state.full || 100,
      total: res.total, anyScore: res.anyScore,
      items: res.items.map((x) => ({
        i: x.i, type: x.type, title: x.title, question: x.question, options: x.options,
        tiankongSize: x.tiankongSize, myAns: x.myAns, correctAns: x.correctAns,
        correctDisplay: x.correctDisplay, correctRaw: x.correctRaw, optionTexts: x.optionTexts,
        score: x.score, isWrong: x.isWrong
      })),
      wrong: wrong.map((x) => x.i),
      lastConfirmedAt: Date.now(),
      stage: 'redo_from_list',
      updatedAt: Date.now()
    });
    saveStrictRetry(state);
    await sleep(1.5);
    log('↩ 错题与正确答案已记录,返回作业列表点击[重做];重做时只改这些错题', 'warn');
    if (state.listUrl) location.href = state.listUrl;
    else try { history.back(); } catch (e) { /* ignore */ }
  }
  async function answerStrictRedoQuestions(retry, els, win) {
    const total = els.length;
    const items = Array.isArray(retry.items) ? retry.items : [];
    const wrongSet = new Set((retry.wrong || []).map(Number).filter((i) => i >= 0 && i < total));
    if (!total || !wrongSet.size || items.length !== total) {
      log(`⚠ 重做状态与页面不匹配(页面 ${total} 题,上次记录 ${items.length} 题,错题 ${wrongSet.size} 道),不自动改动`, 'err');
      return { ok: false, total, kept: 0, changed: 0, wrongTotal: wrongSet.size };
    }
    log(`♻ 开始自动重做(第 ${(retry.attempts || 0) + 1} 次):已确认错题 ${wrongSet.size} 道,只改错题;其余 ${total - wrongSet.size} 道正确题保持原答案不动`, 'ok');
    let kept = 0, changed = 0, fail = 0;
    const oldErrRate = CONFIG.deliberateErrorRate;
    CONFIG.deliberateErrorRate = 0;
    try {
      for (let i = 0; i < total; i++) {
        if (PAUSED) { log('⏸ 已暂停,停止自动重做', 'warn'); return { ok: false, total, kept, changed, wrongTotal: wrongSet.size }; }
        const el = els[i];
        const q = el.matches('.questionLi') ? extractWorkQuestion(el, { preview: false }) : extractQuizQuestion(el);
        if (!q) { log(`❌ 重做第${i + 1}题题干提取失败,不提交`, 'err'); fail++; continue; }
        const item = items[i] || {};
        if (!wrongSet.has(i)) {
          // 用户明确要求:做对的题不要改。这里完全不动 DOM/AI,只记录保留。
          kept++;
          log(`✓ 第${i + 1}/${total}题上次正确,保留原答案不修改${item.myAns && item.myAns.length ? ' (' + formatStrictAns(q, item.myAns) + ')' : ''}`, 'ok');
          continue;
        }
        log(`🛠 第${i + 1}/${total}题确认是错题:原答=${(item.myAns || []).join(' / ') || '(未读到)'};平台正确答案=${item.correctDisplay || '(未显示)'}`, 'warn');
        let targetAns = Array.isArray(item.correctAns) ? item.correctAns.slice() : [];
        if (q.type === '1') {
          const letters = targetAns.join('').toUpperCase().match(/[A-H]/g) || [];
          targetAns = Array.from(new Set(letters));
        }
        // 选项可能被重新打乱:优先按结果页记录的“正确选项文本”在当前页重新定位选项字母
        if ((q.type === '0' || q.type === '1') && Array.isArray(item.optionTexts) && item.optionTexts.length && Array.isArray(q.options) && q.options.length) {
          const normOpt = (s) => cl(clean(String(s || ''))).replace(/^[A-H][、.．:：)）]\s*/, '').trim();
          const idxs = [];
          let allFound = true;
          for (const ot of item.optionTexts) {
            const k = q.options.findIndex((o) => normOpt(o) === normOpt(ot));
            if (k < 0) { allFound = false; break; }
            idxs.push(k);
          }
          if (allFound && idxs.length) {
            const letters = idxs.map((k) => String.fromCharCode(65 + k)).sort();
            targetAns = q.type === '1' ? letters : [letters[0]];
          }
        }
        let valid = false;
        if (targetAns.length) { try { valid = aiIsValidAnswer(q, targetAns); } catch (e) { valid = false; } }
        if (!valid) {
          const fb = '平台已判定本题上次提交的答案是错误的(上次答案: ' + ((item.myAns || []).join(' | ') || '未知') + ')。'
            + (item.correctDisplay ? ('平台结果页显示正确答案为: ' + item.correctDisplay + '。请独立核验该答案与题目的匹配性，给出可用于重做的最终答案。') : '请重新完整识别题目并独立计算,给出与上次不同的最终答案。');
          const r = await getStrictAnswers(q, `重做第${i + 1}题`, { feedback: fb });
          if (!r.ok) { log(`❌ 第${i + 1}题重做未通过三路验证: ${r.reason};不提交`, 'err'); fail++; continue; }
          targetAns = r.answers || [];
          valid = targetAns.length > 0;
        }
        if (!valid) { log(`❌ 第${i + 1}题没有有效的订正答案;不提交`, 'err'); fail++; continue; }
        let setOk = false;
        try { setOk = setQuizAnswer(targetAns, q, el, win); } catch (e) { setOk = false; }
        if (setOk) await sleep(0.15);
        const verified = setOk && verifyQuizAnswerDom(q, el, targetAns, win);
        if (verified) {
          changed++;
          log(`✅ 第${i + 1}题已改正并回读成功: ${formatStrictAns(q, targetAns)}`, 'ok');
        } else {
          fail++;
          log(`❌ 第${i + 1}题订正后回读失败:期望 ${formatStrictAns(q, targetAns)};不提交`, 'err');
        }
      }
    } finally { CONFIG.deliberateErrorRate = oldErrRate; }
    const ok = fail === 0 && changed === wrongSet.size;
    if (ok) log(`✅ 重做订正完成:错题 ${changed} 道已改正,正确题 ${kept} 道未改动`, 'ok');
    return { ok, total, kept, changed, wrongTotal: wrongSet.size, fail };
  }

  // 独立作业/考试页入口: .TiMu(2021老作业页) 与 .questionLi(新版) 都支持
  async function standAloneStrictTask(kind) {
    initPanel();
    const isExam = kind === 'exam';
    const label = isExam ? '考试' : '作业';
    await waitElementLoaded(window, '.questionLi, .TiMu', 30000);
    if (isExam && /reVersionTestStartNew/.test(location.pathname)) {
      let info = '';
      try { info = String((document.querySelector('.mark_info') || {}).textContent || ''); } catch (e) { /* ignore */ }
      if (!info.includes('不允许整卷预览') && typeof window.topreview === 'function') {
        log('📄 考试页允许整卷预览,自动进入整卷预览页...', 'ok');
        try { window.topreview(); } catch (e) { log(`进入整卷预览异常: ${e.message || e}`, 'err'); }
        return;
      }
    }
    if (window.document.querySelector('.font-cxsecret')) {
      log(`🔐 ${label}检测到字体加密,正在自动解密...`, 'warn');
      await decodeFont(window);
    }
    const els = uniqueQuestionElements(window, '.questionLi, .TiMu');
    if (!els.length) { log(`未找到${label}题目`, 'warn'); return; }
    const isQuesLi = !!window.document.querySelector('.questionLi');
    const preview = isExam && /\/exam\/preview(?:\/|$)/.test(location.pathname);
    log(`📝 独立${label}页:共 ${els.length} 题(${isQuesLi ? '.questionLi' : '.TiMu'}结构);采用严格三路核查`, 'ok');
    // 人脸识别/承诺书等特殊页面不盲写
    const pageTxt = String((window.document.body && window.document.body.innerText) || '');
    if (/人脸识别|面部识别|请先完成人脸|承诺书/.test(pageTxt) && /考试|答题/.test(pageTxt)) {
      log(`⚠ 页面出现人脸/承诺书等人工核验要求,严格遵守模式停止,不自动作答/提交`, 'warn');
      return;
    }
    const urlInfo = getWorkUrlInfo(location.href);
    let retryState = kind === 'homework' ? loadStrictRetry() : null;
    const redoMode = !!(retryState && urlInfo.workId && String(retryState.workId) === String(urlInfo.workId)
      && ['redo_loading', 'redo_ready', 'redoing'].includes(retryState.stage));
    if (redoMode) {
      const rr = await answerStrictRedoQuestions(retryState, els, window);
      if (!rr.ok) {
        log(`⛔ 自动重做未通过(${rr.changed || 0}/${rr.wrongTotal || 0} 道错题已改正);为保证正确题不被破坏,本次不提交,请人工检查`, 'err');
        return;
      }
      retryState.attempts = (retryState.attempts || 0) + 1;
      retryState.stage = 'submitted';
      retryState.lastSubmitAt = Date.now();
      retryState.updatedAt = Date.now();
      saveStrictRetry(retryState);
      const rlabel = `作业重做(第${retryState.attempts}次,只改错题)`;
      const sub = await submitStrictWork(window, rlabel, { labels: ['提交作业', '提交试卷', '提交答案', '提交'] });
      if (!sub.ok && sub.reason === 'no-submit-button') clearStrictRetry();
      return;
    }
    const res = await answerStrictQuestions(els, window, label, { preview });
    if (!res.ok) {
      log(`⛔ ${label}严格核查未全部通过(${res.okCount}/${res.total});为保证一次性提交机会,未点击提交,请人工核验有问题的题`, 'err');
      return;
    }
    log(`✅ ${label}全部 ${res.total} 题均通过三路交叉验证并回读通过`, 'ok');
    if (CONFIG.strictAutoSubmit === false) {
      log(`${label}自动提交已关闭(strictAutoSubmit=false),答案已全部填好,请人工检查后提交`, 'warn');
      return;
    }
    // 作业提交前先记下 workId:回到 getAllWork 列表后,监控会读取本次得分;
    // 若不是满分,自动查看结果确认错题,再点[重做]只改错题。
    if (!isExam && urlInfo.workId) {
      saveStrictRetry({
        workId: urlInfo.workId, answerId: urlInfo.answerId, courseId: urlInfo.courseId, classId: urlInfo.classId,
        title: String(document.title || '').replace(/-作业.*$/, ''), full: 100, attempts: 0,
        stage: 'submitted', createdAt: Date.now(), updatedAt: Date.now()
      });
    }
    const sub = await submitStrictWork(window, label, { labels: isExam ? ['交卷', '提交试卷', '提交答案', '提交'] : ['提交作业', '提交试卷', '提交答案', '提交'] });
    if (!sub.ok && sub.reason === 'no-submit-button' && !isExam) clearStrictRetry();
    return;
  }

  async function workTask(iframe) {
    await waitIframeLoaded(iframe);
    const outerWin = iframe.contentWindow;
    let innerIframe = null;
    try { innerIframe = outerWin.document.querySelector('iframe'); } catch (e) { /* ignore */ }
    if (!innerIframe) { log('测验内层 iframe 未找到,跳过', 'warn'); return; }
    await waitIframeLoaded(innerIframe);
    let quizWin = innerIframe.contentWindow;
    let win = quizWin;
    await waitElementLoaded(win, '.TiMu, .questionLi', 30000);

    // 新版卡片的作业结构(.questionLi):按“只有一次提交机会”的严格三路交叉验证执行
    if (!win.document.querySelector('.TiMu') && win.document.querySelector('.questionLi')) {
      if (win.document.querySelector('.font-cxsecret')) {
        log('🔐 作业检测到字体加密,正在自动解密...', 'warn');
        await decodeFont(win);
      }
      const els = uniqueQuestionElements(win, '.questionLi');
      log(`📝 章节作业结构(.questionLi),共 ${els.length} 题;启用严格三路交叉验证`, 'ok');
      const res = await answerStrictQuestions(els, win, '章节作业', { preview: false });
      if (!res.ok) {
        log(`⛔ 章节作业未全部通过严格核查(${res.okCount}/${res.total}),未点击提交`, 'err');
        return;
      }
      log(`✅ 章节作业全部 ${res.total} 题三路验证通过,准备提交`, 'ok');
      if (CONFIG.strictAutoSubmit === false) {
        log('章节作业自动提交已关闭(strictAutoSubmit=false),请人工检查后提交', 'warn');
        return;
      }
      await submitStrictWork(win, '章节作业', { labels: ['提交作业', '提交试卷', '提交答案', '提交'] });
      return;
    }

    // 章节测验/doHomeWorkNew:满分循环。同一份测验的状态存 sessionStorage,跨刷新保留
    for (let guard = 0; guard < 2000; guard++) {
      if (PAUSED) { log('⏸ 已暂停,停止测验重试', 'warn'); return; }
      win = quizWin;
      const stateKey = quizStateKey(iframe, win);
      // 结果页:读取逐题得分/✓✗;若页面仍保留可直接点的选项(没有“修改答案”按钮),直接在当前页改选
      let directEditResult = false;
      if (isQuizResultView(win)) {
        const res = analyzeQuizResult(win);
        let st = loadQuizState(stateKey, res.items.length);
        if (!st.meta || st.meta.length !== res.items.length) st.meta = res.meta;
        const anyScored = res.items.some((x) => x.hasScore);
        log(`📊 测验结果: ${anyScored ? '得分 ' + res.total + (res.full != null ? '/' + res.full : '') : '未返回逐题分数,按 ✓/✗ 标记判断'}, 满分=${res.isFull ? '是' : '否'}`, res.isFull ? 'ok' : 'warn');
        res.items.forEach((r, i) => log(`  第${i + 1}题: ${r.score != null ? r.score + '分' : '未评分'} ${r.correct ? '✓' : '✗'} 我答=${(r.myAns || []).join(' / ') || '(空)'}`, r.correct ? 'ok' : 'warn'));
        if (res.isFull) {
          clearQuizState();
          log('✅ 本章测验已达满分,结束重试', 'ok');
          return;
        }
        const canEditHere = isQuizDirectEditable(win);
        if (res.pendingOnly) {
          applyQuizFeedback(st, res, null);
          saveQuizState(st);
          if (!st.pendingCanonicalized) {
            if (canEditHere) {
              st.pendingCanonicalized = true;
              saveQuizState(st);
              directEditResult = true;
              log('↻ 填空题处于「待批阅」,当前结果页仍可直接改选项,直接在当前页规范重填一次...', 'warn');
            } else {
              const mod = clickModifyAnswer(win, outerWin);
              if (mod.ok) {
                log(`↻ 填空题处于「待批阅」,将用 AI 识别出的正常写法(如 0、-i)重新规范填写一次...(入口:${mod.text || '修改答案'})`, 'warn');
                const ready = await waitQuizEditable(outerWin, innerIframe, 30000);
                if (ready) { quizWin = ready; continue; }
              }
              log('⏳ 选择题已全对;填空题已由 AI 识别并作答,平台标为「待批阅」(人工评分前固定显示 0 分),不再穷举/重做', 'ok');
              return;
            }
          } else {
            log('⏳ 选择题已全对;填空题已由 AI 识别并作答,平台标为「待批阅」(人工评分前固定显示 0 分),不再穷举/重做', 'ok');
            return;
          }
        } else {
          applyQuizFeedback(st, res, null);
          saveQuizState(st);
          if (canEditHere) {
            directEditResult = true;
            log('✏ 结果页仍可直接更改选项(无需“修改答案”入口),直接在当前页改选并重新提交...', 'warn');
          } else {
            const mod = clickModifyAnswer(win, outerWin);
            if (!mod.ok) { log('⚠ 未找到“修改答案”入口,且当前页选项不可直接修改,无法自动重做,请手动处理', 'warn'); return; }
            log(`↩ 未达满分,已点击“修改答案”(入口:${mod.text || '修改答案'}),等待重做页面...`, 'warn');
            const ready = await waitQuizEditable(outerWin, innerIframe, 30000);
            if (!ready) { log('⚠ 等待修改答案后的可作答页面超时,稍后重试', 'warn'); return; }
            quizWin = ready;
            continue;
          }
        }
      }

      // 可作答页:字体解密
      if (win.document.querySelector('.font-cxsecret')) {
        log('🔐 测验检测到字体加密,正在自动解密...', 'warn');
        await decodeFont(win);
        if (win.document.querySelector('.font-cxsecret')) {
          log('⚠ 字体解密未成功,跳过自动作答(不会乱提交)', 'warn');
          try { win.alert = () => {}; if (typeof win.noSubmit === 'function') win.noSubmit(); } catch (e) { /* ignore */ }
          return;
        }
      }
      const els = Array.from(win.document.querySelectorAll('.TiMu'));
      if (!els.length) { log('未找到题目', 'warn'); return; }
      const tasks = [];
      for (const el of els) {
        const q = extractQuizQuestion(el);
        if (q) tasks.push({ q, el });
      }
      if (!tasks.length) { log('未提取到题目文本', 'warn'); return; }
      const metas = tasks.map((t) => quizMetaFromQuestion(t.q));
      let st = loadQuizState(stateKey, tasks.length);
      st.meta = metas;
      st.attempts = (st.attempts || 0) + 1;
      const attemptNo = st.attempts;
      log(`📝 章节测验(满分重试第 ${attemptNo} 次),共 ${tasks.length} 题`, 'ok');
      const selected = [];
      let okCount = 0;
      for (let i = 0; i < tasks.length; i++) {
        if (PAUSED) { saveQuizState(st); log('⏸ 已暂停,保存进度停止', 'warn'); return; }
        const { q, el } = tasks[i];
        const item = st.items[i];
        await randomSleep(CONFIG.answerIntervalMin, CONFIG.answerIntervalMax);
        let chosen = null, ok = false;
        for (let tries = 0; tries < 4; tries++) {
          chosen = await chooseQuizAnswer(q, metas[i], item);
          if (!chosen || !chosen.ans || !chosen.ans.length) break;
          ok = setQuizAnswer(chosen.ans, q, el, win);
          if (ok) break;
          if (chosen.mode === 'brute') {
            const cands = bruteCandidates(metaWithHistory(metas[i], item));
            item.bIndex = ((chosen.bruteIdx || 0) + 1) % Math.max(1, cands.length);
          }
        }
        selected[i] = chosen || null;
        if (ok) okCount++; else item.mode = 'ai';
        recordQuestion(q, chosen ? chosen.ans : []);
        const modeTag = chosen ? (chosen.mode === 'brute' ? `穷举 ${chosen.bruteIdx + 1}/${chosen.bruteTotal}` : chosen.mode === 'locked' ? '已确认正确' : 'AI') : '无答案';
        log(`第 ${i + 1}/${tasks.length} 题(类型 ${q.type}) ${ok ? '✓ 已作答' : '✗ 无答案'} [${modeTag}] ${chosen && chosen.ans ? chosen.ans.join(' / ') : ''}`, ok ? 'ok' : 'warn');
      }
      st.lastSelected = selected;
      saveQuizState(st);
      const accuracy = tasks.length ? okCount / tasks.length : 0;
      if (!(CONFIG.autoSubmit && accuracy >= CONFIG.minAccuracy)) {
        log(`正确率 ${Math.round(accuracy * 100)}% 低于阈值 ${Math.round(CONFIG.minAccuracy * 100)}%,暂存不提交`, 'warn');
        try { win.alert = () => {}; if (typeof win.noSubmit === 'function') win.noSubmit(); } catch (e) { /* ignore */ }
        // 未作答全:下一轮选择候选继续尝试,不触发提交
        return;
      }
      await randomSleep(CONFIG.submitDelayMin, CONFIG.submitDelayMax);
      log(`正确率 ${Math.round(accuracy * 100)}%,正在提交...`, 'ok');
      try { win.confirm = () => true; } catch (e) { /* ignore */ }
      let submitted = false;
      try {
        if (typeof win.btnBlueSubmit === 'function') { win.btnBlueSubmit(); submitted = true; }
        else if (typeof win.submitWork === 'function') { win.submitWork(); submitted = true; }
      } catch (e) { /* ignore */ }
      if (!submitted) submitted = clickButtonByText(win, ['交卷', '提交', '确认提交']);
      if (!submitted) { log('未找到提交入口,请手动提交', 'warn'); return; }
      log('已点击提交按钮,等待确认提交弹窗...');
      const confirmed = await waitClickSubmitConfirm(win, 12000);
      if (!confirmed) {
        let already = false;
        try { already = isQuizResultView(win) || quizHolderFinished(iframe); } catch (e) { /* ignore */ }
        if (!already) {
          log('⚠ 未等到确认提交弹窗,改用 submitCheckTimes 直接提交', 'warn');
          try { if (typeof win.submitCheckTimes === 'function') win.submitCheckTimes(); } catch (e) { /* ignore */ }
        } else {
          log('平台已直接处理提交(无需确认弹窗)', 'info');
        }
      }
      log('已触发提交', 'ok');
      // 结果页直接改选后提交:旧的结果 DOM 不会瞬间消失,先等平台判分/刷新,避免把旧结果当成本次成绩
      if (directEditResult) { log('⏳ 等待平台处理本次重新提交...', 'info'); await sleep(3); }
      const outcome = await waitQuizOutcome(iframe, win, outerWin, 20000);
      if (outcome.type === 'finished') {
        clearQuizState();
        log('✓ 测验任务点已完成(平台已标记)', 'ok');
        return;
      }
      if (outcome.type === 'result') {
        const res = outcome.res;
        log(`📊 本次得分 ${res.total}${res.full != null ? '/' + res.full : ''}, 满分=${res.isFull ? '是' : '否'}`, res.isFull ? 'ok' : 'warn');
        if (res.isFull) {
          clearQuizState();
          log('✅ 本次已达满分,等待平台完成任务点', 'ok');
          return;
        }
        if (res.pendingOnly) {
          applyQuizFeedback(st, res, selected);
          st.pendingCanonicalized = true;
          saveQuizState(st);
          const fillLog = (selected || []).map((x, i) => (st.meta && st.meta[i] && isQuizFillType(st.meta[i].type) && x && x.ans ? x.ans.join(' / ') : null)).filter(Boolean).join(' ; ');
          log('⏳ 选择题全对,填空题已填入 AI 答案(' + fillLog + ');平台标记「待批阅」,等老师评分,不再穷举', 'ok');
          return;
        }
        applyQuizFeedback(st, res, selected);
        saveQuizState(st);
        if (isQuizDirectEditable(win)) {
          log('✏ 结果页仍可直接更改选项,直接在当前页继续改选并重新提交...', 'warn');
          quizWin = win;
          continue;
        }
        const mod = clickModifyAnswer(win, outerWin);
        if (!mod.ok) { log('⚠ 未找到“修改答案”入口,且当前页选项不可直接修改,无法自动重做,请手动处理', 'warn'); return; }
        log(`↩ 未达满分,已点击“修改答案”(入口:${mod.text || '修改答案'}),等待下一轮重做...`, 'warn');
        const ready = await waitQuizEditable(outerWin, innerIframe, 30000);
        if (!ready) { log('⚠ 等待修改答案后的可作答页面超时,稍后重试', 'warn'); return; }
        quizWin = ready;
        continue;
      }
      if (outcome.type === 'failtip') {
        log('⚠ 平台提示“未达到及格线,请重做”;保存穷举进度并刷新继续', 'warn');
        applyQuizFeedback(st, null, selected);
        saveQuizState(st);
        await sleep(2);
        markAutoResume();
        location.reload();
        return;
      }
      log('⚠ 提交后未识别到任务完成或成绩页面,保留进度稍后重试', 'warn');
      return;
    }
    log('⚠ 测验重试循环达到保护上限,保留进度停止本轮', 'warn');
  }

  async function homeworkTask() {
    await standAloneStrictTask('homework');
  }

  /* ==================== 章节主循环 ==================== */
  let running = false;
  let lastIframeUrl = '';
  let kickRequested = false;

  // 通用:按可见文本点击元素(tab/按钮)
  function clickByText(win, texts) {
    const nodes = win.document.querySelectorAll('button, a, div, span, li');
    for (const n of nodes) {
      const t = (n.textContent || '').trim();
      if (!t || t.length > 20) continue;
      for (const kw of texts) {
        if (t === kw || (t.includes(kw) && !n.querySelector('input'))) {
          try { n.click(); } catch (e) { /* ignore */ }
          return true;
        }
      }
    }
    return false;
  }

  // 切下一节:优先老版 .nextChapter,兜底新版"下一节"按钮
  function clickNextSection() {
    const next = document.querySelector('.nextChapter');
    if (next) { try { next.click(); } catch (e) { /* ignore */ } return true; }
    const nodes = Array.from(document.querySelectorAll('button, a, div, span'));
    for (const n of nodes) {
      if ((n.textContent || '').trim() === '下一节') {
        try { n.click(); } catch (e) { /* ignore */ }
        return true;
      }
    }
    return false;
  }

  // 顶层弹题处理(2026 新版弹题直接渲染在顶层 document,选项是 radio)
  async function topLevelQuiz() {
    const els = Array.from(document.querySelectorAll('.TiMu'));
    if (els.length) {
      log(`📝 检测到顶层测验(共 ${els.length} 题)`, 'ok');
      let okCount = 0;
      for (let i = 0; i < els.length; i++) {
        await randomSleep(CONFIG.answerIntervalMin, CONFIG.answerIntervalMax);
        const q = extractQuizQuestion(els[i]);
        if (!q) continue;
        const answers = await getAnswers(q);
        const ok = setQuizAnswer(answers, q, els[i], window);
        if (ok) okCount++;
        log(`第 ${i + 1}/${els.length} 题 ${ok ? '✓ 已作答' : '✗ 无答案'}`, ok ? 'ok' : 'warn');
      }
      log(`顶层测验作答完成(${okCount}/${els.length}),请留意提交按钮`, 'ok');
      return;
    }
    const container = heuristicFindQuiz(window);
    if (container) {
      const q = extractHeuristicQuestion(container);
      if (q && q.question) {
        log(`❓ 检测到顶层弹题: ${q.question.slice(0, 40)}...`, 'warn');
        const answers = await getAnswers(q);
        const ok = setHeuristicAnswer(answers, q, container);
        log(ok ? '弹题已作答' : '弹题未能作答', ok ? 'ok' : 'warn');
        await sleep(0.3);
        clickButtonByText(window, ['继续学习', '确定', '提交', '下一题', '关闭', '继续', '我知道了']);
      }
    }
  }

  // 新版知识卡片循环(2025-2026 knowledge/cards 结构:卡片内嵌视频/图片/检测模块,顶层切节)
  async function newChapterLoop(cardsWin) {
    log('🧭 检测到新版知识卡片结构,启用新适配', 'ok');
    const limitHit = () => {
      try {
        const txt = String(document.body ? document.body.textContent : '') + ' ' + String(cardsWin.document.body ? cardsWin.document.body.textContent : '');
        return txt.includes('今日视频任务点完成数已达上限');
      } catch (e) { return false; }
    };
    if (limitHit()) {
      log('⏹ 平台提示:今日视频任务点已达上限,跳过视频任务(明天恢复),只处理学习检测', 'warn');
    }
    // 0) 顶层题目(新版弹题/判断题直接渲染在顶层 document)
    await topLevelQuiz();
    // 1) 学习检测:点击 tab → 等 work iframe → 做题;若无 work iframe 则尝试顶层题目
    if (CONFIG.autoWork) {
      const tabClicked = clickByText(cardsWin, ['学习检测', '学习测验']);
      if (tabClicked) {
        await sleep(2);
        let workFrame = null;
        for (let i = 0; i < 20 && !workFrame; i++) {
          const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
          workFrame = fs.find((f) => /\/ananas\/modules\/work\//.test(String(f.src || ''))) || null;
          if (!workFrame) await sleep(1);
        }
        if (workFrame) {
          await workTask(workFrame);
          log('✓ 学习检测完成', 'ok');
        } else {
          log('学习检测 tab 已点,但未找到 work iframe,尝试顶层题目', 'warn');
          await topLevelQuiz();
        }
      }
    }
    // 2) 视频任务(平台未限流时)
    if (!limitHit()) {
      let videoFrame = null;
      for (let i = 0; i < 20 && !videoFrame; i++) {
        const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
        videoFrame = fs.find((f) => /\/ananas\/modules\/video\//.test(String(f.src || ''))) || null;
        if (!videoFrame) await sleep(1);
      }
      if (videoFrame && CONFIG.autoVideo) {
        await videoTask(videoFrame, cardsWin);
      }
    }
    // 3) 图片任务
    {
      const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
      const imgFrame = fs.find((f) => /\/ananas\/modules\/(img|image|picture)\//.test(String(f.src || '')));
      if (imgFrame) await imageTask(imgFrame);
    }
    // 3.5) PDF/文档任务(纯 PDF 单模块卡片,如 3.8 节)
    {
      const fs = Array.from(cardsWin.document.querySelectorAll('iframe'));
      const pdfFrame = fs.find((f) => /\/ananas\/modules\/pdf\//.test(String(f.src || '')));
      if (pdfFrame) await pdfTask(pdfFrame);
    }
    // 4) 切下一节(跳转前再次校验:仍有未完成任务点则原地补齐,绝不切换)
    const stBeforeNext = getTaskPoints(cardsWin);
    if (stBeforeNext.pending.length) {
      log(`⛔ 仍有 ${stBeforeNext.pending.length} 个任务点未完成,禁止切换到下一节! 未完成: ${stBeforeNext.pending.map((x) => x.name).join('、')}`, 'err');
      return;
    }
    await sleep(0.3);
    if (CONFIG.autoJump) markAutoResume();
    if (CONFIG.autoJump && clickNextSection()) {
      log('→ 切换到下一节', 'ok');
    } else {
      log('未找到"下一节"按钮(可能已是最后一节)', 'warn');
    }
  }

  // 读取本章全部任务点: 完成标记在 .ans-attach-ct 父容器上(ans-job-finished);
  // 待办 .ans-job-icon 本身不会变成 finished,必须查父容器。
  function getTaskPoints(cardsWin) {
    let icons = [];
    try { icons = Array.from(cardsWin.document.querySelectorAll('.ans-job-icon')); } catch (e) { return { all: [], pending: [] }; }
    const all = icons.map((icon, idx) => {
      let holder = null, iframe = null, info = {}, src = '', jobid = '';
      try { holder = icon.closest('.ans-attach-ct') || icon.parentElement; } catch (e) { /* ignore */ }
      try { iframe = holder ? holder.querySelector('iframe') : null; } catch (e) { /* ignore */ }
      try { info = JSON.parse((iframe && iframe.getAttribute('data')) || '{}'); } catch (e) { info = {}; }
      try { src = iframe ? String(iframe.src || '') : ''; } catch (e) { /* ignore */ }
      try { jobid = iframe ? String(iframe.getAttribute('jobid') || info.jobid || '') : ''; } catch (e) { /* ignore */ }
      let name = String(info.name || info.title || info.bookname || '').replace(/<[^>]+>/g, '').trim();
      if (!name) name = src ? src.split('/').filter(Boolean).pop().split('?')[0] : ('任务点' + (idx + 1));
      let done = false;
      try { done = !!((holder && holder.classList.contains('ans-job-finished')) || icon.classList.contains('ans-job-finished')); } catch (e) { /* ignore */ }
      return { idx, icon, holder, iframe, info, src, jobid, name, done };
    });
    return { all, pending: all.filter((x) => !x.done) };
  }

  function taskKindOf(src) {
    const s = String(src || '');
    if (/\/ananas\/modules\/video\//.test(s)) return 'video';
    if (/\/ananas\/modules\/audio\//.test(s)) return 'audio';
    if (/\/ananas\/modules\/work\//.test(s)) return 'work';
    if (/\/ananas\/modules\/pdf\//.test(s)) return 'pdf';
    if (/\/ananas\/modules\/innerbook\//.test(s)) return 'innerbook';
    if (/\/ananas\/modules\/(img|image|picture)\//.test(s)) return 'img';
    return 'unknown';
  }

  // 任务点可能被页面重新渲染:比较时优先 jobid,其次 src+名称,最后才用旧 DOM 引用
  function sameTask(a, b) {
    if (!a || !b) return false;
    // 两个 jobid 都存在就必须以 jobid 为准:同一章可以有两本同名同 src 的 innerbook(不同 jobid),
    // 绝不能在 jobid 不同时退回去按 src+name 匹配到另一个已完成的任务点。
    const aj = String(a.jobid || ''), bj = String(b.jobid || '');
    if (aj && bj) return aj === bj;
    if (a.iframe && b.iframe && a.iframe === b.iframe) return true;
    if (a.src && b.src && a.src === b.src && a.name === b.name) return true;
    return !!(a.icon && b.icon && a.icon === b.icon);
  }

  // 工作/测验任务点是否被平台标记为「待批阅」(人工评分前固定显示 0 分、任务点不一定变绿)
  function taskIsPendingReview(item) {
    try {
      let wins = [];
      try { wins = collectAccessibleWindows([item && item.iframe ? item.iframe.contentWindow : null]); } catch (e) { wins = []; }
      for (const w of wins) {
        try {
          const d = w.document;
          if (!d || !d.body) continue;
          const txt = String(d.body.innerText || '');
          if (/待批阅/.test(txt)) return true;
        } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  // 处理完一个任务点后等待平台把父容器标成 ans-job-finished;未完成就不能跳章
  async function waitTaskPointFinished(cardsWin, item, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        let hit = item;
        if (!hit.holder || !hit.holder.isConnected) {
          const fresh = getTaskPoints(cardsWin).all;
          hit = fresh.find((x) => sameTask(x, item)) || item;
          if (hit.holder) { item.holder = hit.holder; item.icon = hit.icon; }
        }
        if ((hit.holder && hit.holder.classList.contains('ans-job-finished')) || (hit.icon && hit.icon.classList.contains('ans-job-finished'))) return true;
      } catch (e) { /* ignore */ }
      if (PAUSED) return false;
      await sleep(0.8);
    }
    return false;
  }

  async function chapterLoop() {
    await waitElementLoaded(window, '#iframe', 30000);
    const cardsIframe = document.querySelector('#iframe');
    await waitIframeLoaded(cardsIframe);
    let cardsWin = null;
    try { cardsWin = cardsIframe.contentWindow; } catch (e) {
      log('章节 iframe 无法访问(跨域),请确认页面域名与脚本匹配', 'err');
      return;
    }
    try { if (typeof window.scroll2Job === 'function') window.scroll2Job(); } catch (e) { /* ignore */ }
    // 刚切节/刷新时 #iframe 可能还是空壳(0 个任务点图标、0 个 iframe);
    // 必须等内容真正挂载,否则会误走新版卡片分支并提前点击"下一节"(旧版跳节 bug 的根源之一)
    let readyFrames = 0;
    let initial = { all: [], pending: [] };
    let pageReady = false, contentText = '';
    for (let i = 0; i < 30; i++) {
      if (PAUSED) { log('⏸ 已暂停,本轮任务停止(点面板 ▶ 恢复)', 'warn'); return; }
      try {
        initial = getTaskPoints(cardsWin);
        readyFrames = cardsWin.document.querySelectorAll('iframe').length;
        pageReady = cardsWin.document.readyState === 'complete';
        contentText = String((cardsWin.document.body && cardsWin.document.body.innerText) || '').trim();
      } catch (e) { initial = { all: [], pending: [] }; readyFrames = 0; pageReady = false; contentText = ''; }
      if (initial.all.length || readyFrames > 0) break;
      // 纯文字/知识卡片章节本来就没有任务点 iframe: 页面已加载且有正文,不用空等 30 秒
      if (pageReady && /暂无内容|暂无任务|暂无学习内容/.test(contentText) && i >= 2) break;
      if (pageReady && contentText.length > 120 && i >= 4) break;
      await sleep(1);
    }
    if (!initial.all.length && readyFrames === 0) {
      const emptyPage = /暂无内容|暂无任务|暂无学习内容/.test(contentText);
      if (pageReady && (contentText.length > 120 || emptyPage)) {
        log(`ℹ 本节没有任务点也没有任务 iframe(${emptyPage ? '平台显示暂无内容/空章节' : '纯文字/知识卡片章节'},正文 ${contentText.length} 字),自动切换到下一节继续...`, 'info');
        lastIframeUrl = '';
        if (CONFIG.autoJump) {
          const nextNoTask = document.querySelector('.nextChapter');
          if (nextNoTask) { log('→ 无任务点章节,点击下一节'); markAutoResume(); nextNoTask.click(); }
          else log('本节无任务点,未找到下一节按钮(可能已是最后一节)', 'warn');
        }
        return;
      }
      log('章节内容尚未加载完成(0 个任务点图标、0 个 iframe),本次不处理也不切换,稍后重试', 'warn');
      lastIframeUrl = '';
      return;
    }
    if (!initial.all.length) {
      log('未找到任务点图标,尝试新版知识卡片模式处理...', 'warn');
      // 结构侦察:输出卡片 iframe 信息,帮助定位新版页面结构
      try {
        const frames = Array.from(cardsWin.document.querySelectorAll('iframe'));
        const srcs = frames.map((f) => String(f.src || f.getAttribute('data') || '').slice(0, 120));
        log('🔍 侦察:卡片 iframe 共 ' + frames.length + ' 个,src 列表: ' + JSON.stringify(srcs), 'info');
      } catch (e) {
        log('🔍 侦察失败: ' + e.message, 'err');
      }
      // 降级:按新版知识卡片模式直接处理(纯 PDF/视频/图片单模块卡片也能过)
      await newChapterLoop(cardsWin);
      return;
    }
    log(`🔎 任务点检查: 共 ${initial.all.length} 个,已完成 ${initial.all.length - initial.pending.length} 个,未完成 ${initial.pending.length} 个`, initial.pending.length ? 'info' : 'ok');
    const MAX_ROUNDS = 4;
    const skippedPending = [];
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      if (PAUSED) { log('⏸ 已暂停,本轮任务停止(点面板 ▶ 恢复)', 'warn'); return; }
      if (dailyLimitReached) { log('⏹ 今日刷课已到上限,停止任务处理', 'warn'); return; }
      const state = getTaskPoints(cardsWin);
      if (!state.pending.length) break;
      if (round > 1) log(`🔁 补充处理第 ${round} 轮:仍有 ${state.pending.length} 个任务点未完成`, 'warn');
      for (const item of state.pending) {
        if (PAUSED) { log('⏸ 已暂停,本轮任务停止(点面板 ▶ 恢复)', 'warn'); return; }
        if (dailyLimitReached) { log('⏹ 今日刷课已到上限,停止任务处理', 'warn'); return; }
        // 处理每个任务前重新读一遍,前面的任务可能让后面的任务点同时变为完成
        const fresh = getTaskPoints(cardsWin).all;
        const p = fresh.find((x) => sameTask(x, item)) || item;
        if (p.done) continue;
        if (!p.iframe) { log('任务点无 iframe,无法自动完成: ' + p.name, 'warn'); continue; }
        const kind = taskKindOf(p.src);
        log(`开始任务点: ${p.name}[${kind}]`);
        if (kind === 'work' && taskIsPendingReview(p)) {
          log(`⏳ 任务点「${p.name}」平台标记「待批阅」,按规则允许跳过,不再等待老师评分`, 'warn');
          if (!skippedPending.some((x) => sameTask(x, p))) skippedPending.push(p);
          continue;
        }
        try {
          if (kind === 'video') {
            if (CONFIG.autoVideo) await videoTask(p.iframe, cardsWin); else log('视频任务已跳过(配置关闭)', 'warn');
          } else if (kind === 'audio') {
            if (CONFIG.autoAudio) await audioTask(p.iframe); else log('音频任务已跳过(配置关闭)', 'warn');
          } else if (kind === 'work') {
            if (CONFIG.autoWork) await workTask(p.iframe); else log('测验任务已跳过(配置关闭)', 'warn');
          } else if (kind === 'pdf') {
            await pdfTask(p.iframe);
          } else if (kind === 'innerbook') {
            await innerbookTask(p.iframe, cardsWin);
          } else if (kind === 'img') {
            await imageTask(p.iframe);
          } else {
            log('未知任务类型: ' + p.src, 'warn');
            log('🔍 未知模块 src 全文: ' + p.src, 'info');
          }
        } catch (e) {
          log(`任务处理异常: ${e.message}`, 'err');
        }
        if (kind === 'work' && taskIsPendingReview(p)) {
          log(`⏳ 任务点「${p.name}」平台标记「待批阅」,按规则允许跳过,不再等待老师评分`, 'warn');
          if (!skippedPending.some((x) => (x.jobid && x.jobid === p.jobid) || (x.src === p.src && x.name === p.name))) skippedPending.push(p);
          await sleep(0.4);
          continue;
        }
        // 处理完必须回读平台的任务点完成标记,未完成绝不跳转
        const finished = await waitTaskPointFinished(cardsWin, p, kind === 'unknown' ? 1500 : 15000);
        if (finished) {
          log('✓ 任务点已完成: ' + p.name, 'ok');
        } else {
          const st2 = getTaskPoints(cardsWin);
          const hit = st2.all.find((x) => sameTask(x, p));
          if (hit && hit.done) log('✓ 任务点已完成: ' + p.name, 'ok');
          else log(`⚠ 任务点尚未完成: ${p.name},将补充处理`, 'warn');
        }
        await sleep(0.4);
      }
      await sleep(1);
    }
    const finalState = getTaskPoints(cardsWin);
    const left = finalState.pending.filter((x) => !skippedPending.some((s) => sameTask(s, x)));
    if (left.length) {
      const names = left.map((x) => x.name).join('、');
      log(`⚠ 还有 ${left.length}/${finalState.all.length} 个任务点未完成(平台未给完成标记): ${names};暂不跳下一章,主动补救未完成任务点...`, 'warn');
      let chapterKey = 'current';
      try { chapterKey = new URL(location.href).searchParams.get('chapterId') || 'current'; } catch (e) { /* ignore */ }
      const rkey = 'cx_auto_recover_v2_' + chapterKey;
      let recoverCount = 0;
      try { recoverCount = parseInt(sessionStorage.getItem(rkey) || '0', 10) || 0; } catch (e) { /* ignore */ }
      const MAX_RECOVER = 8;
      if (recoverCount >= MAX_RECOVER) {
        log(`⛔ 已自动补救 ${recoverCount} 次仍有任务点未完成: ${names};先停在本章避免无效刷新,请检查平台是否要求人脸/弹题/人工评分`, 'err');
        return;
      }
      try { sessionStorage.setItem(rkey, String(recoverCount + 1)); } catch (e) { /* ignore */ }
      log(`🔄 主动补救(第 ${recoverCount + 1}/${MAX_RECOVER} 次):不直接跳到下一章,3 秒后刷新本章,重新获取任务点并继续完成未完成的: ${names}`, 'warn');
      await sleep(3);
      if (PAUSED) { log('⏸ 已暂停,取消本次自动补救刷新', 'warn'); return; }
      try { markAutoResume(); window.location.reload(); } catch (e) { log('刷新页面失败: ' + (e.message || e), 'err'); }
      return;
    }
    try {
      let chapterKey = new URL(location.href).searchParams.get('chapterId') || 'current';
      sessionStorage.removeItem('cx_auto_recover_v2_' + chapterKey);
    } catch (e) { /* ignore */ }
    log(`本章扫描结束(共 ${finalState.all.length} 个任务点,${skippedPending.length ? `全部完成或待批阅跳过(${skippedPending.length} 个跳过)` : '全部完成'})`, 'ok');
    if (CONFIG.autoJump) {
      const next = document.querySelector('.nextChapter');
      if (next) { log('→ 所有任务点已完成,切换到下一章'); markAutoResume(); next.click(); }
      else log('未找到下一章按钮(可能已是最后一章)', 'warn');
    }
  }

  function requestChapterScan() {
    kickRequested = true;
    if (!PAUSED) scanChapterIfNeeded(true).catch((e) => log('主循环启动异常: ' + ((e && e.message) || e), 'err'));
  }

  async function scanChapterIfNeeded(force = false) {
    if (PAUSED || running) return;
    const f = document.querySelector('#iframe');
    if (!f || !f.contentWindow) return;
    let url = '';
    try { url = f.contentWindow.location.href; } catch (e) { return; }
    if (!force && !kickRequested && url === lastIframeUrl) return;
    kickRequested = false;
    lastIframeUrl = url;
    running = true;
    setStatus('工作中');
    try { await chapterLoop(); } catch (e) { log('主循环异常: ' + ((e && e.message) || e), 'err'); }
    running = false;
    setStatus(PAUSED ? '已暂停' : '工作中');
    if (!PAUSED && kickRequested) {
      kickRequested = false;
      setTimeout(() => { scanChapterIfNeeded(true).catch(() => {}); }, 300);
    }
  }

  function startWatch() {
    initPanel();
    PAUSED = !consumeAutoResume();
    if (PAUSED) saveRunState(false);
    setStatus(PAUSED ? '已暂停' : '工作中');
    if (PAUSED) {
      log('⏸ 进入课程默认暂停;点面板「▶」开始连续刷题', 'warn');
    } else {
      log('▶ 本标签页已开启连续刷题,继续扫描任务点...', 'ok');
      scanChapterIfNeeded(true).catch((e) => log('主循环启动异常: ' + ((e && e.message) || e), 'err'));
    }
    setInterval(() => { scanChapterIfNeeded().catch(() => {}); }, 3000);
  }

  /* ==================== 自动更新检测(空闲时自动刷新升级) ==================== */
  function startAutoUpdater() {
    let lastReloadAt = 0;
    setInterval(async () => {
      try {
        if (PAUSED || running) return; // 有任务进行中不打断
        const myV = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '0';
        const text = await cxFetch('https://cdn.jsdelivr.net/gh/AAAMECHANIC/xuexitong-autostudy-strict@main/version.json', { timeout: 10000 });
        const obj = JSON.parse(text);
        if (obj.v && obj.v !== myV && Date.now() - lastReloadAt > 10 * 60 * 1000) {
          log(`🔄 检测到新版本 v${obj.v}(当前 v${myV}),页面即将自动刷新升级...`, 'warn');
          await sleep(3);
          lastReloadAt = Date.now();
          markAutoResume();
          location.reload();
        }
      } catch (e) { /* 服务器不在线则忽略 */ }
    }, 5 * 60 * 1000);
  }

  /* ==================== 路由 ==================== */
  (function main() {
    startReporterHeartbeat();
    const path = location.pathname;
    const chapterPages = ['/mycourse/studentstudy', '/mooc-ans/mycourse/studentstudy', '/mooc2-ans/mycourse/studentstudy'];
    const homeworkPages = [
      '/work/doHomeWorkNew', '/mooc-ans/work/doHomeWorkNew', '/mooc2-ans/work/doHomeWorkNew',
      '/mooc2/work/dowork', '/mooc-ans/mooc2/work/dowork', '/mooc2-ans/mooc2/work/dowork'
    ];
    const workListPages = ['/work/getAllWork', '/mooc-ans/work/getAllWork', '/mooc2-ans/work/getAllWork'];
    const workResultPages = ['/work/selectWorkQuestionYiPiYue', '/mooc-ans/work/selectWorkQuestionYiPiYue', '/mooc2-ans/work/selectWorkQuestionYiPiYue'];
    const isExamPage = /(?:^|\/)(?:exam-ans|mooc-ans|mooc2-ans)?\/?exam\/test\/(?:reVersionTestStartNew|test|doExam)/.test(path)
      || /\/exam\/preview(?:\/|$)/.test(path)
      || /\/mooc2\/exam\/preview(?:\/|$)/.test(path);
    if (chapterPages.includes(path)) {
      initPanel();
      if (!location.href.includes('mooc2=1')) {
        log('检测到旧版章节页,正在切换到新版(mooc2)...', 'warn');
        location.href += (location.href.includes('?') ? '&' : '?') + 'mooc2=1';
        return;
      }
      startWatch();
      startAutoUpdater();
    } else if (workListPages.includes(path)) {
      strictWorkListWatcher();
    } else if (workResultPages.includes(path)) {
      strictWorkResultWatcher();
    } else if (homeworkPages.includes(path)) {
      homeworkTask();
    } else if (isExamPage) {
      standAloneStrictTask('exam');
    } else {
      console.log('[刷课助手] 当前页面不支持自动任务,请在课程章节学习页使用。');
    }
  })();
})();

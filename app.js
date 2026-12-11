(function () {
  'use strict';

  const DATA = window.MAYUAN_DATA;
  const STORAGE_KEY = 'mayuan_quiz_state_v1';
  const CLOUD_CFG_KEY = 'mayuan_cloud_cfg_v1';
  const CLOUD_SYNC_URL = 'https://mayuan-sync.fixedily.workers.dev/sync';
  const LETTERS = ['A', 'B', 'C', 'D'];

  const allMcqs = DATA.chapters.flatMap((c) => c.questions);
  const mcqById = Object.fromEntries(allMcqs.map((q) => [q.id, q]));

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          history: parsed.history || {},
          wrongIds: parsed.wrongIds || [],
          favIds: parsed.favIds || [],
          wrongAnswers: parsed.wrongAnswers || {},
          lastWrongIndex: parsed.lastWrongIndex || { wrong: 0, fav: 0 },
          saMastered: parsed.saMastered || [],
          saDrafts: parsed.saDrafts || {},
          kpMastered: parsed.kpMastered || [],
          kpDrafts: parsed.kpDrafts || {},
          examMastered: parsed.examMastered || [],
          examDrafts: parsed.examDrafts || {},
          lastExamId: parsed.lastExamId || (DATA.pastExams?.[0]?.id || ''),
          lastExamIndex: parsed.lastExamIndex || {},
          lastChapterId: parsed.lastChapterId || 'all',
          lastIndexByChapter: parsed.lastIndexByChapter || {}
        };
      }
    } catch (e) {
      // ignore storage errors
    }
    return {
      history: {},
      wrongIds: [],
      favIds: [],
      wrongAnswers: {},
      lastWrongIndex: { wrong: 0, fav: 0 },
      saMastered: [],
      saDrafts: {},
      kpMastered: [],
      kpDrafts: {},
      examMastered: [],
      examDrafts: {},
      lastExamId: DATA.pastExams?.[0]?.id || '',
      lastExamIndex: {},
      lastChapterId: 'all',
      lastIndexByChapter: {}
    };
  }

  let store = loadStore();

  function loadCloudCfg() {
    try {
      const raw = localStorage.getItem(CLOUD_CFG_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return { room: p.room || '', updatedAt: p.updatedAt || 0 };
      }
    } catch (e) {
      // ignore
    }
    return { room: '', updatedAt: 0 };
  }

  let cloudCfg = loadCloudCfg();

  function saveCloudCfg() {
    try {
      localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(cloudCfg));
    } catch (e) {
      // ignore
    }
  }

  function saveStore(skipCloudPush) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (e) {
      // ignore storage errors
    }
    if (!skipCloudPush && cloudCfg.room) {
      scheduleCloudPush();
    }
  }

  // Runtime UI state
  const state = {
    tab: 'quiz', // quiz | mock | wrong | short | keypoints
    // Quiz state
    quizChapterId: store.lastChapterId || 'all',
    quizMode: 'instant', // instant | exam
    quizShuffle: false,
    quizList: [],
    quizIndex: 0,
    quizAnswers: {}, // { qId: 'A' }
    quizSubmitted: false,
    // Mock exam state
    mockActive: false,
    mockQuestions: [],
    mockShortAnswers: [],
    mockAnswers: {},
    mockSubmitted: false,
    mockIndex: 0,
    mockSecondsLeft: 30 * 60,
    mockTimer: null,
    mockRevealedSa: {},
    // Wrong / Fav state
    wrongSubTab: 'wrong', // wrong | fav
    wrongIndex: 0,
    wrongAnswers: {},
    // Short answer state
    saFilter: 'all', // all | todo | done
    saView: 'focus', // focus | list
    saIndex: 0,
    saShowDraft: false,
    saRevealed: {},
    saUndoDrafts: {},
    // Keypoints state
    kpChapter: 'all',
    kpPriorityOnly: false,
    kpSearch: '',
    kpView: 'focus', // focus | list
    kpIndex: 0,
    kpMask: false,
    kpReciteMode: false,
    kpChecked: {},
    kpRevealedQuotes: {},
    kpUndoDrafts: {},
    // Past exams state
    examView: 'focus', // focus | list
    examShowDraft: false,
    examRevealed: {},
    examUndoDrafts: {},
    // Sync modal state
    syncOpen: false,
    syncStatus: null, // { ok: boolean, msg: string }
    cloudState: 'idle' // idle | syncing | ok | error
  };

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function buildQuizList(resetAnswers) {
    let list =
      state.quizChapterId === 'all'
        ? allMcqs.slice()
        : (DATA.chapters.find((c) => c.id === state.quizChapterId)?.questions || []).slice();
    if (state.quizShuffle) {
      list = shuffleArray(list);
    }
    state.quizList = list;
    state.quizSubmitted = false;

    if (!resetAnswers && state.quizMode === 'instant') {
      const restored = {};
      list.forEach((q) => {
        if (store.history[q.id]?.selected) {
          restored[q.id] = store.history[q.id].selected;
        }
      });
      state.quizAnswers = restored;

      const savedIdx = store.lastIndexByChapter[state.quizChapterId];
      if (!state.quizShuffle && typeof savedIdx === 'number' && savedIdx >= 0 && savedIdx < list.length) {
        state.quizIndex = savedIdx;
      } else {
        const firstTodo = list.findIndex((q) => !restored[q.id]);
        state.quizIndex = firstTodo !== -1 ? firstTodo : 0;
      }
    } else {
      state.quizAnswers = {};
      state.quizIndex = 0;
      if (resetAnswers) {
        store.lastIndexByChapter[state.quizChapterId] = 0;
        saveStore();
      }
    }
  }

  function setQuizIndex(idx) {
    state.quizIndex = idx;
    if (!state.quizShuffle && state.quizMode === 'instant') {
      store.lastIndexByChapter[state.quizChapterId] = idx;
      saveStore();
    }
  }

  buildQuizList();

  function recordMcqResult(q, chosenLetter) {
    const isCorrect = chosenLetter === q.answer;
    const prev = store.history[q.id];
    const prevAttempts = prev ? prev.attempts || 1 : 0;
    const prevWrong = prev ? (prev.wrongCount !== undefined ? prev.wrongCount : prev.isCorrect ? 0 : 1) : 0;
    store.history[q.id] = {
      selected: chosenLetter,
      isCorrect,
      attempts: prevAttempts + 1,
      wrongCount: prevWrong + (isCorrect ? 0 : 1)
    };
    if (!isCorrect && !store.wrongIds.includes(q.id)) {
      store.wrongIds.push(q.id);
    }
    saveStore();
  }

  function toggleFav(qId) {
    const idx = store.favIds.indexOf(qId);
    if (idx === -1) store.favIds.push(qId);
    else store.favIds.splice(idx, 1);
    saveStore();
    render();
  }

  function removeWrong(qId) {
    store.wrongIds = store.wrongIds.filter((id) => id !== qId);
    saveStore();
    render();
  }

  function getStats() {
    const histVals = Object.values(store.history);
    const doneCount = histVals.length;
    const correctCount = histVals.filter((x) => x.isCorrect).length;
    const totalAttempts = histVals.reduce((s, x) => s + (x.attempts || 1), 0);
    const acc = doneCount ? Math.round((correctCount / doneCount) * 100) : 0;
    return {
      doneCount,
      totalMcq: allMcqs.length,
      totalAttempts,
      acc,
      wrongCount: store.wrongIds.length,
      favCount: store.favIds.length,
      saDone: store.saMastered.length,
      saTotal: DATA.shortAnswers.length,
      kpDone: store.kpMastered.length,
      kpTotal: DATA.keyPoints.reduce((s, c) => s + c.topics.length, 0),
      examDone: store.examMastered.length,
      examTotal: (DATA.pastExams || []).reduce((s, e) => s + e.questions.length, 0)
    };
  }

  function renderNav() {
    const st = getStats();
    const tabs = [
      { id: 'quiz', label: '章节刷题', count: `${st.doneCount}/${st.totalMcq}` },
      { id: 'mock', label: '模拟自测' },
      { id: 'wrong', label: '错题/收藏', count: st.wrongCount },
      { id: 'short', label: '简答题', count: `${st.saDone}/${st.saTotal}` },
      { id: 'exams', label: '往年真题', count: `${st.examDone}/${st.examTotal}` },
      { id: 'keypoints', label: '教材重点', count: `${st.kpDone}/${st.kpTotal}` }
    ];
    const syncLabel = cloudCfg.room
      ? state.cloudState === 'syncing'
        ? '☁ 同步中…'
        : state.cloudState === 'error'
          ? '☁ 同步异常'
          : '☁ 云同步已开'
      : '⇄ 同步进度';

    const nav = document.getElementById('navTabs');
    nav.innerHTML =
      tabs
        .map(
          (t) => `
      <button class="nav-tab ${state.tab === t.id ? 'active' : ''}" data-tab="${t.id}">
        ${t.label}
        ${t.count !== undefined ? `<span class="pill-count">${t.count}</span>` : ''}
      </button>
    `
        )
        .join('') +
      `<button class="nav-tab sync-tab" id="btnOpenSync">${syncLabel}</button>`;

    nav.querySelectorAll('.nav-tab[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.tab;
        render();
      });
    });

    document.getElementById('btnOpenSync').addEventListener('click', () => {
      state.syncOpen = true;
      state.syncStatus = null;
      renderSyncModal();
    });
  }

  function renderStatsStrip() {
    const st = getStats();
    return `
      <section class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">单选刷题进度</div>
          <div class="stat-value">${st.doneCount} / ${st.totalMcq}</div>
          <div class="stat-sub">累计做题 ${st.totalAttempts} 次 · 正确率 ${st.acc}%</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">错题本 / 收藏</div>
          <div class="stat-value">${st.wrongCount} / ${st.favCount}</div>
          <div class="stat-sub">答错自动收录到错题本</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">简答题掌握</div>
          <div class="stat-value">${st.saDone} / ${st.saTotal}</div>
          <div class="stat-sub">支持自写草稿与对比答案</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">教材重点背诵</div>
          <div class="stat-value">${st.kpDone} / ${st.kpTotal}</div>
          <div class="stat-sub">含【优先背诵】与遮罩模式</div>
        </div>
      </section>
    `;
  }

  function renderMcqCard(q, idx, total, chosen, showResult, onSelect, extraActionsHtml) {
    const isFav = store.favIds.includes(q.id);
    const isWrong = store.wrongIds.includes(q.id);
    const rec = store.history[q.id];
    const att = rec ? rec.attempts || 1 : 0;
    const wc = rec ? (rec.wrongCount !== undefined ? rec.wrongCount : rec.isCorrect ? 0 : 1) : 0;
    const attBadge = att
      ? `<span class="badge ${wc > 0 ? 'badge-warn' : 'badge-ok'}">做过 ${att} 次${wc > 0 ? ` · 错 ${wc} 次` : ''}</span>`
      : '';
    const answered = Boolean(chosen);
    const reveal = showResult && answered;

    const optionsHtml = q.options
      .map((opt, i) => {
        const letter = LETTERS[i];
        let cls = 'option-btn';
        if (reveal) {
          if (letter === q.answer) cls += ' correct';
          else if (letter === chosen) cls += ' wrong';
        } else if (chosen === letter) {
          cls += ' selected';
        }
        return `
        <button class="${cls}" data-opt="${letter}" ${reveal && state.quizMode === 'instant' && state.tab === 'quiz' ? '' : ''}>
          <span class="option-key">${letter}</span>
          <span>${escapeHtml(opt)}</span>
        </button>
      `;
      })
      .join('');

    let feedbackHtml = '';
    if (reveal) {
      const ok = chosen === q.answer;
      feedbackHtml = `
        <div class="feedback-box ${ok ? 'ok' : 'err'}">
          ${ok ? '<strong>回答正确！</strong>' : `<strong>回答错误。</strong>你的选择：${chosen}，`}
          正确答案：<strong>${q.answer}</strong>（${escapeHtml(q.options[LETTERS.indexOf(q.answer)])}）
        </div>
        ${
          q.explanation
            ? `<div class="explain-box"><div class="explain-title">📖 题目解析</div><div class="explain-text">${escapeHtml(q.explanation)}</div></div>`
            : ''
        }
      `;
    }

    return `
      <div class="card">
        <div class="quiz-toolbar">
          <div class="toolbar-group">
            <span class="badge badge-chap">${escapeHtml(q.chapter)}</span>
            <span style="font-size:13px;color:var(--text-muted);font-weight:600;">第 ${idx + 1} / ${total} 题（原题 #${q.num}）</span>
            ${attBadge}
            ${isWrong ? '<span class="badge badge-warn">在错题本中</span>' : ''}
          </div>
          <div class="toolbar-group">
            <button class="btn btn-sm" id="btnFav">${isFav ? '★ 已收藏' : '☆ 收藏'}</button>
            ${extraActionsHtml || ''}
          </div>
        </div>
        <div class="question-stem">${escapeHtml(q.stem)}</div>
        <div class="options-list" id="optionsList">${optionsHtml}</div>
        ${feedbackHtml}
        <div class="quiz-footer">
          <div class="toolbar-group">
            <button class="btn" id="btnPrev" ${idx === 0 ? 'disabled' : ''}>← 上一题</button>
            <button class="btn btn-primary" id="btnNext" ${idx >= total - 1 ? 'disabled' : ''}>下一题 →</button>
          </div>
          <span class="kbd-hint">快捷键：A-D / 1-4 选答案，← / → 切题</span>
        </div>
      </div>
    `;
  }

  // ================= TAB 1: QUIZ =================
  function renderQuizTab(root) {
    const chaptersHtml = [
      { id: 'all', title: '全部章节合集', questions: allMcqs },
      ...DATA.chapters
    ]
      .map((c) => {
        const done = c.questions.filter((q) => store.history[q.id]).length;
        const pct = Math.round((done / c.questions.length) * 100);
        return `
        <button class="chapter-item ${state.quizChapterId === c.id ? 'active' : ''}" data-chap="${c.id}">
          <div class="chapter-name">${escapeHtml(c.title)}</div>
          <div class="chapter-meta">
            <span>共 ${c.questions.length} 题</span>
            <span>已做 ${done} 题 (${pct}%)</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        </button>
      `;
      })
      .join('');

    const q = state.quizList[state.quizIndex];
    const chosen = state.quizAnswers[q.id];
    const showResult = state.quizMode === 'instant' || state.quizSubmitted;

    const sheetHtml = state.quizList
      .map((item, i) => {
        const ans = state.quizAnswers[item.id];
        let cls = 'sheet-btn';
        if (i === state.quizIndex) cls += ' current';
        if (ans) {
          if (showResult) {
            cls += ans === item.answer ? ' correct' : ' wrong';
          } else {
            cls += ' answered';
          }
        }
        return `<button class="${cls}" data-idx="${i}">${i + 1}</button>`;
      })
      .join('');

    let examSummary = '';
    if (state.quizMode === 'exam' && state.quizSubmitted) {
      const answered = state.quizList.filter((x) => state.quizAnswers[x.id]).length;
      const correct = state.quizList.filter((x) => state.quizAnswers[x.id] === x.answer).length;
      const score = Math.round((correct / state.quizList.length) * 100);
      examSummary = `
        <div class="feedback-box ok" style="margin-bottom:16px;">
          <strong>本轮自测已交卷！</strong>作答 ${answered}/${state.quizList.length} 题，答对 <strong>${correct}</strong> 题，得分 <strong>${score}</strong> 分。错题已自动加入错题本。
        </div>
      `;
    }

    root.innerHTML = `
      ${renderStatsStrip()}
      <div class="card" style="margin-bottom:20px;">
        <div class="card-header">
          <div class="card-title">选择练习章节</div>
          <div class="toolbar-group">
            <button class="toggle-chip ${state.quizMode === 'instant' ? 'active' : ''}" data-mode="instant">即时判题模式</button>
            <button class="toggle-chip ${state.quizMode === 'exam' ? 'active' : ''}" data-mode="exam">交卷自测模式</button>
            <button class="toggle-chip ${state.quizShuffle ? 'active' : ''}" id="btnShuffle">乱序出题</button>
            <button class="btn btn-sm" id="btnResetProgress">清空刷题记录</button>
          </div>
        </div>
        <div class="chapter-grid" id="chapterGrid">${chaptersHtml}</div>
      </div>

      ${examSummary}

      <div class="quiz-layout">
        <div id="quizMain">
          ${renderMcqCard(q, state.quizIndex, state.quizList.length, chosen, showResult)}
        </div>
        <aside class="card">
          <div class="card-header" style="margin-bottom:12px;">
            <div class="card-title" style="font-size:15px;">答题卡 (${state.quizList.length} 题)</div>
            ${
              state.quizMode === 'exam' && !state.quizSubmitted
                ? `<button class="btn btn-primary btn-sm" id="btnSubmitExam">交卷</button>`
                : `<button class="btn btn-sm" id="btnRestartQuiz">重刷本组</button>`
            }
          </div>
          <div class="sheet-grid" id="sheetGrid">${sheetHtml}</div>
          <div class="sheet-legend">
            <span><i class="legend-dot" style="background:var(--success-soft);border:1px solid var(--success)"></i>正确</span>
            <span><i class="legend-dot" style="background:var(--danger-soft);border:1px solid var(--danger)"></i>错误</span>
            <span><i class="legend-dot" style="background:var(--surface-alt);border:1px solid var(--border)"></i>未答</span>
          </div>
        </aside>
      </div>
    `;

    root.querySelectorAll('[data-chap]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.quizChapterId = btn.dataset.chap;
        store.lastChapterId = state.quizChapterId;
        saveStore();
        buildQuizList();
        render();
      });
    });

    root.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.quizMode = btn.dataset.mode;
        buildQuizList();
        render();
      });
    });

    document.getElementById('btnShuffle').addEventListener('click', () => {
      state.quizShuffle = !state.quizShuffle;
      buildQuizList();
      render();
    });

    document.getElementById('btnResetProgress').addEventListener('click', () => {
      if (confirm('确定要清空所有刷题记录、错题本和背诵标记吗？')) {
        localStorage.removeItem(STORAGE_KEY);
        store = loadStore();
        buildQuizList();
        render();
      }
    });

    root.querySelectorAll('#optionsList [data-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.quizMode === 'exam' && state.quizSubmitted) return;
        const letter = btn.dataset.opt;
        state.quizAnswers[q.id] = letter;
        if (state.quizMode === 'instant') {
          recordMcqResult(q, letter);
        }
        render();
      });
    });

    document.getElementById('btnFav').addEventListener('click', () => toggleFav(q.id));
    document.getElementById('btnPrev').addEventListener('click', () => {
      if (state.quizIndex > 0) {
        setQuizIndex(state.quizIndex - 1);
        render();
      }
    });
    document.getElementById('btnNext').addEventListener('click', () => {
      if (state.quizIndex < state.quizList.length - 1) {
        setQuizIndex(state.quizIndex + 1);
        render();
      }
    });

    root.querySelectorAll('#sheetGrid [data-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setQuizIndex(Number(btn.dataset.idx));
        render();
      });
    });

    const submitBtn = document.getElementById('btnSubmitExam');
    if (submitBtn) {
      submitBtn.addEventListener('click', () => {
        state.quizSubmitted = true;
        state.quizList.forEach((item) => {
          if (state.quizAnswers[item.id]) {
            recordMcqResult(item, state.quizAnswers[item.id]);
          }
        });
        render();
      });
    }

    const restartBtn = document.getElementById('btnRestartQuiz');
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        buildQuizList(true);
        render();
      });
    }
  }

  // ================= TAB 2: MOCK EXAM =================
  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function startMockExam() {
    if (state.mockTimer) clearInterval(state.mockTimer);
    state.mockActive = true;
    state.mockQuestions = shuffleArray(allMcqs).slice(0, 30);
    state.mockShortAnswers = shuffleArray(DATA.shortAnswers).slice(0, 3);
    state.mockAnswers = {};
    state.mockSubmitted = false;
    state.mockIndex = 0;
    state.mockSecondsLeft = 30 * 60;
    state.mockRevealedSa = {};

    state.mockTimer = setInterval(() => {
      if (state.mockSubmitted) {
        clearInterval(state.mockTimer);
        return;
      }
      state.mockSecondsLeft--;
      const timerEl = document.getElementById('mockTimerDisplay');
      if (timerEl) timerEl.textContent = formatTime(Math.max(0, state.mockSecondsLeft));
      if (state.mockSecondsLeft <= 0) {
        submitMockExam();
      }
    }, 1000);
    render();
  }

  function submitMockExam() {
    state.mockSubmitted = true;
    if (state.mockTimer) clearInterval(state.mockTimer);
    state.mockQuestions.forEach((q) => {
      if (state.mockAnswers[q.id]) {
        recordMcqResult(q, state.mockAnswers[q.id]);
      }
    });
    render();
  }

  function renderMockTab(root) {
    if (!state.mockActive) {
      root.innerHTML = `
        <div class="card" style="max-width:680px;margin:20px auto;text-align:center;padding:36px 24px;">
          <h2 style="margin-bottom:10px;">全真模拟自测</h2>
          <p style="color:var(--text-muted);margin-bottom:22px;">
            系统将从题库中随机抽取 <strong>30 道单项选择题</strong> + <strong>3 道简答题</strong>，限时 30 分钟。<br/>
            交卷后自动批改选择题、统计各章正确率，并将错题自动收录至错题本。
          </p>
          <button class="btn btn-primary" id="btnStartMock" style="padding:11px 26px;font-size:16px;">开始模拟考试</button>
        </div>
      `;
      document.getElementById('btnStartMock').addEventListener('click', startMockExam);
      return;
    }

    const q = state.mockQuestions[state.mockIndex];
    const chosen = state.mockAnswers[q.id];

    let resultBanner = '';
    if (state.mockSubmitted) {
      const correct = state.mockQuestions.filter((x) => state.mockAnswers[x.id] === x.answer).length;
      const score = Math.round((correct / state.mockQuestions.length) * 100);
      resultBanner = `
        <div class="feedback-box ok" style="margin-bottom:18px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <strong>模拟考已交卷！</strong>单选答对 <strong>${correct} / ${state.mockQuestions.length}</strong> 题，折合客观题得分 <strong>${score} 分</strong>。
          </div>
          <button class="btn btn-primary btn-sm" id="btnRetryMock">再来一套模拟题</button>
        </div>
      `;
    }

    const sheetHtml = state.mockQuestions
      .map((item, i) => {
        const ans = state.mockAnswers[item.id];
        let cls = 'sheet-btn';
        if (i === state.mockIndex) cls += ' current';
        if (ans) {
          cls += state.mockSubmitted ? (ans === item.answer ? ' correct' : ' wrong') : ' answered';
        }
        return `<button class="${cls}" data-idx="${i}">${i + 1}</button>`;
      })
      .join('');

    const mockSaHtml = state.mockShortAnswers
      .map((sa, idx) => {
        const rev = state.mockRevealedSa[sa.id];
        return `
          <div class="sa-card" style="margin-top:14px;">
            <div class="sa-header">
              <div class="sa-title">简答题 ${idx + 1}：${escapeHtml(sa.question)}</div>
              <button class="btn btn-sm" data-msa="${sa.id}">${rev ? '隐藏参考答案' : '查看参考答案'}</button>
            </div>
            <textarea class="sa-draft" placeholder="在此输入你的答题要点..." data-msadraft="${sa.id}">${escapeHtml(store.saDrafts[sa.id] || '')}</textarea>
            ${rev ? `<div class="sa-answer">${escapeHtml(sa.answer)}</div>` : ''}
          </div>
        `;
      })
      .join('');

    root.innerHTML = `
      ${resultBanner}
      <div class="quiz-layout">
        <div>
          ${renderMcqCard(q, state.mockIndex, state.mockQuestions.length, chosen, state.mockSubmitted)}
          <div class="card" style="margin-top:20px;">
            <div class="card-title">附加简答题（3 题）</div>
            ${mockSaHtml}
          </div>
        </div>
        <aside class="card">
          <div class="card-header" style="margin-bottom:12px;">
            <div>
              <div class="card-title" style="font-size:15px;">模拟答题卡</div>
              <div style="font-size:13px;color:var(--primary);font-weight:700;">剩余时间：<span id="mockTimerDisplay">${formatTime(Math.max(0, state.mockSecondsLeft))}</span></div>
            </div>
            ${
              !state.mockSubmitted
                ? `<button class="btn btn-primary btn-sm" id="btnSubmitMock">交卷</button>`
                : `<button class="btn btn-sm" id="btnNewMockSide">重抽一套</button>`
            }
          </div>
          <div class="sheet-grid" id="mockSheet">${sheetHtml}</div>
        </aside>
      </div>
    `;

    root.querySelectorAll('#optionsList [data-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.mockSubmitted) return;
        state.mockAnswers[q.id] = btn.dataset.opt;
        render();
      });
    });

    document.getElementById('btnFav').addEventListener('click', () => toggleFav(q.id));
    document.getElementById('btnPrev').addEventListener('click', () => {
      if (state.mockIndex > 0) {
        state.mockIndex--;
        render();
      }
    });
    document.getElementById('btnNext').addEventListener('click', () => {
      if (state.mockIndex < state.mockQuestions.length - 1) {
        state.mockIndex++;
        render();
      }
    });

    root.querySelectorAll('#mockSheet [data-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mockIndex = Number(btn.dataset.idx);
        render();
      });
    });

    const btnSub = document.getElementById('btnSubmitMock');
    if (btnSub) btnSub.addEventListener('click', submitMockExam);
    const btnRetry = document.getElementById('btnRetryMock');
    if (btnRetry) btnRetry.addEventListener('click', startMockExam);
    const btnNewSide = document.getElementById('btnNewMockSide');
    if (btnNewSide) btnNewSide.addEventListener('click', startMockExam);

    root.querySelectorAll('[data-msa]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.msa;
        state.mockRevealedSa[id] = !state.mockRevealedSa[id];
        render();
      });
    });

    root.querySelectorAll('[data-msadraft]').forEach((ta) => {
      ta.addEventListener('input', () => {
        store.saDrafts[ta.dataset.msadraft] = ta.value;
        saveStore();
      });
    });
  }

  // ================= TAB 3: WRONG & FAVORITES =================
  function renderWrongTab(root) {
    const ids = state.wrongSubTab === 'wrong' ? store.wrongIds : store.favIds;
    const list = ids.map((id) => mcqById[id]).filter(Boolean);

    const headerHtml = `
      <div class="card" style="margin-bottom:20px;">
        <div class="card-header" style="margin-bottom:0;">
          <div class="toolbar-group">
            <button class="toggle-chip ${state.wrongSubTab === 'wrong' ? 'active' : ''}" data-sub="wrong">错题本 (${store.wrongIds.length})</button>
            <button class="toggle-chip ${state.wrongSubTab === 'fav' ? 'active' : ''}" data-sub="fav">收藏夹 (${store.favIds.length})</button>
          </div>
          ${
            state.wrongSubTab === 'wrong' && list.length
              ? `<button class="btn btn-sm" id="btnClearWrong">清空错题本</button>`
              : ''
          }
        </div>
      </div>
    `;

    if (!list.length) {
      root.innerHTML =
        headerHtml +
        `<div class="card empty-state">${
          state.wrongSubTab === 'wrong'
            ? '目前还没有错题记录，去“章节刷题”练练手吧！'
            : '还没有收藏任何题目，刷题时点击右上角“☆ 收藏”即可加入这里。'
        }</div>`;
      bindWrongSubTabs(root);
      return;
    }

    const savedWIdx = store.lastWrongIndex?.[state.wrongSubTab];
    if (typeof savedWIdx === 'number' && savedWIdx >= 0 && savedWIdx < list.length) {
      state.wrongIndex = savedWIdx;
    } else if (state.wrongIndex >= list.length) {
      state.wrongIndex = 0;
    }
    const q = list[state.wrongIndex];
    const chosen = store.wrongAnswers[q.id];
    const extraBtn =
      state.wrongSubTab === 'wrong'
        ? `<button class="btn btn-sm" id="btnRemoveWrong">✓ 已掌握，移出错题本</button>`
        : '';

    const sheetHtml = list
      .map((item, i) => {
        const ans = store.wrongAnswers[item.id];
        let cls = 'sheet-btn';
        if (i === state.wrongIndex) cls += ' current';
        if (ans) cls += ans === item.answer ? ' correct' : ' wrong';
        return `<button class="${cls}" data-idx="${i}">${i + 1}</button>`;
      })
      .join('');

    root.innerHTML = `
      ${headerHtml}
      <div class="quiz-layout">
        <div>
          ${renderMcqCard(q, state.wrongIndex, list.length, chosen, true, null, extraBtn)}
        </div>
        <aside class="card">
          <div class="card-header" style="margin-bottom:12px;">
            <div class="card-title" style="font-size:15px;">题目列表 (${list.length})</div>
            <button class="btn btn-sm" id="btnRestartWrong">重刷本组</button>
          </div>
          <div class="sheet-grid" id="wrongSheet">${sheetHtml}</div>
        </aside>
      </div>
    `;

    bindWrongSubTabs(root);

    root.querySelectorAll('#optionsList [data-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const letter = btn.dataset.opt;
        store.wrongAnswers[q.id] = letter;
        recordMcqResult(q, letter);
        render();
      });
    });

    document.getElementById('btnFav').addEventListener('click', () => toggleFav(q.id));
    const remBtn = document.getElementById('btnRemoveWrong');
    if (remBtn) {
      remBtn.addEventListener('click', () => {
        delete store.wrongAnswers[q.id];
        removeWrong(q.id);
      });
    }

    document.getElementById('btnRestartWrong').addEventListener('click', () => {
      list.forEach((item) => {
        delete store.wrongAnswers[item.id];
      });
      store.lastWrongIndex[state.wrongSubTab] = 0;
      state.wrongIndex = 0;
      saveStore();
      render();
    });

    document.getElementById('btnPrev').addEventListener('click', () => {
      if (state.wrongIndex > 0) {
        state.wrongIndex--;
        store.lastWrongIndex[state.wrongSubTab] = state.wrongIndex;
        saveStore();
        render();
      }
    });
    document.getElementById('btnNext').addEventListener('click', () => {
      if (state.wrongIndex < list.length - 1) {
        state.wrongIndex++;
        store.lastWrongIndex[state.wrongSubTab] = state.wrongIndex;
        saveStore();
        render();
      }
    });

    root.querySelectorAll('#wrongSheet [data-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.wrongIndex = Number(btn.dataset.idx);
        store.lastWrongIndex[state.wrongSubTab] = state.wrongIndex;
        saveStore();
        render();
      });
    });
  }

  function bindWrongSubTabs(root) {
    root.querySelectorAll('[data-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.wrongSubTab = btn.dataset.sub;
        state.wrongIndex = 0;
        render();
      });
    });
    const clr = document.getElementById('btnClearWrong');
    if (clr) {
      clr.addEventListener('click', () => {
        if (confirm('确定清空错题本吗？')) {
          store.wrongIds = [];
          saveStore();
          render();
        }
      });
    }
  }

  // ================= TAB 4: SHORT ANSWERS =================
  function formatSaAnswerHtml(text) {
    const formatted = String(text || '')
      .replace(/(?<!^)\s*(第[一二三四五]、|一方面，|另一方面，|首先，|其次，|再次，|最后，|积极方面：|消极后果|表现形式：|作用：)/g, '\n$1')
      .trim();
    return formatted
      .split(/\n+/)
      .map((line) => `<p class="sa-ans-p">${escapeHtml(line.trim())}</p>`)
      .join('');
  }

  function autoResizeTextarea(ta) {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.max(96, ta.scrollHeight + 4) + 'px';
  }

  function renderShortTab(root) {
    const filtered = DATA.shortAnswers.filter((sa) => {
      const done = store.saMastered.includes(sa.id);
      if (state.saFilter === 'todo') return !done;
      if (state.saFilter === 'done') return done;
      return true;
    });

    const topBarHtml = `
      <div class="card" style="margin-bottom:18px;">
        <div class="card-header" style="margin-bottom:0;">
          <div class="toolbar-group">
            <button class="toggle-chip ${state.saFilter === 'all' ? 'active' : ''}" data-safilter="all">全部 (${DATA.shortAnswers.length})</button>
            <button class="toggle-chip ${state.saFilter === 'todo' ? 'active' : ''}" data-safilter="todo">待复习 (${DATA.shortAnswers.length - store.saMastered.length})</button>
            <button class="toggle-chip ${state.saFilter === 'done' ? 'active' : ''}" data-safilter="done">已掌握 (${store.saMastered.length})</button>
          </div>
          <div class="toolbar-group">
            <button class="toggle-chip ${state.saView === 'focus' ? 'active' : ''}" data-saview="focus">专注背诵</button>
            <button class="toggle-chip ${state.saView === 'list' ? 'active' : ''}" data-saview="list">全部清单</button>
            ${
              state.saView === 'focus'
                ? `<button class="toggle-chip ${state.saShowDraft ? 'active' : ''}" id="btnSaToggleDraft">✍ 默写区</button>`
                : `<button class="btn btn-sm" id="btnSaRevealAll">全部展开</button>
                   <button class="btn btn-sm" id="btnSaHideAll">全部收起</button>`
            }
          </div>
        </div>
      </div>
    `;

    if (!filtered.length) {
      root.innerHTML = topBarHtml + `<div class="card empty-state">该筛选下暂无简答题，去看看其他分类吧！</div>`;
      bindSaTopEvents(root);
      return;
    }

    if (state.saView === 'list') {
      const listHtml = filtered
        .map((sa) => {
          const done = store.saMastered.includes(sa.id);
          const rev = Boolean(state.saRevealed[sa.id]);
          const hasDraft = Boolean((store.saDrafts[sa.id] || '').trim());
          return `
          <div class="sa-clean-card ${done ? 'is-done' : ''}">
            <div class="sa-clean-head">
              <div class="sa-clean-title">
                <span class="sa-num-pill">${sa.num}</span>
                <span>${escapeHtml(sa.question)}</span>
              </div>
              <div class="toolbar-group">
                ${hasDraft ? '<span class="badge badge-chap">有笔记</span>' : ''}
                <button class="btn btn-sm ${done ? 'btn-accent' : ''}" data-samaster="${sa.id}">
                  ${done ? '✓ 已掌握' : '标记掌握'}
                </button>
                <button class="btn btn-sm ${rev ? '' : 'btn-primary'}" data-sareveal="${sa.id}">
                  ${rev ? '收起答案' : '看答案'}
                </button>
              </div>
            </div>
            ${rev ? `<div class="sa-answer-rich">${formatSaAnswerHtml(sa.answer)}</div>` : ''}
          </div>
        `;
        })
        .join('');

      root.innerHTML = topBarHtml + `<div class="sa-list">${listHtml}</div>`;
      bindSaTopEvents(root);
      bindSaItemEvents(root);
      return;
    }

    // Focus mode (one card at a time + side index)
    if (state.saIndex >= filtered.length) state.saIndex = 0;
    const sa = filtered[state.saIndex];
    const done = store.saMastered.includes(sa.id);
    const rev = Boolean(state.saRevealed[sa.id]);
    const draftVal = store.saDrafts[sa.id] || '';
    const hasDraft = Boolean(draftVal.trim());
    const matchPct = rev && hasDraft ? calcReciteMatch(draftVal, [{ text: sa.answer }]) : null;

    const sheetHtml = filtered
      .map((item, i) => {
        const isDone = store.saMastered.includes(item.id);
        let cls = 'sheet-btn';
        if (i === state.saIndex) cls += ' current';
        if (isDone) cls += ' correct';
        return `<button class="${cls}" data-saidx="${i}" title="${escapeHtml(item.question)}">${item.num}</button>`;
      })
      .join('');

    root.innerHTML = `
      ${topBarHtml}
      <div class="quiz-layout">
        <div class="card sa-focus-card">
          <div class="quiz-toolbar">
            <div class="toolbar-group">
              <span class="badge badge-chap">简答题 ${state.saIndex + 1} / ${filtered.length}</span>
              ${done ? '<span class="badge badge-ok">✓ 已掌握</span>' : '<span class="badge badge-warn">待背诵</span>'}
              ${matchPct !== null ? `<span class="badge ${matchPct >= 55 ? 'badge-ok' : 'badge-warn'}">默写重合度 ${matchPct}%</span>` : ''}
            </div>
            <div class="toolbar-group">
              <button class="btn btn-sm ${done ? 'btn-accent' : ''}" data-samaster="${sa.id}">
                ${done ? '✓ 已掌握' : '标记已掌握'}
              </button>
            </div>
          </div>

          <div class="sa-focus-question">${sa.num}. ${escapeHtml(sa.question)}</div>

          ${
            state.saShowDraft
              ? `<div class="sa-draft-wrap">
                   <div class="sa-draft-label">
                     <span>✍ 默写草稿（自动保存，输入框随内容自动增高）</span>
                     ${
                       hasDraft
                         ? `<button class="btn btn-sm btn-ghost" id="btnSaClearDraft">清空重写</button>`
                         : state.saUndoDrafts[sa.id]
                           ? `<button class="btn btn-sm btn-accent" id="btnSaUndoDraft">↩ 撤回清空</button>`
                           : ''
                     }
                   </div>
                   <textarea class="sa-draft-clean" id="saFocusDraft" placeholder="试着先写下核心分点，再点击下方“查看参考答案”对照..." data-sadraft="${sa.id}">${escapeHtml(draftVal)}</textarea>
                 </div>`
              : hasDraft
                ? `<div class="sa-draft-hint">你为本题写过默写笔记，点击右上角 <strong>✍ 默写区</strong> 可查看或继续编辑。</div>`
                : ''
          }

          <div class="sa-answer-area">
            ${
              rev
                ? `<div class="sa-answer-rich">
                     <div class="sa-answer-head">参考答案</div>
                     ${formatSaAnswerHtml(sa.answer)}
                   </div>`
                : `<div class="sa-answer-placeholder" id="btnSaRevealBox">
                     <span>先在脑海里过一遍要点，点击此处或下方按钮查看参考答案</span>
                   </div>`
            }
          </div>

          <div class="quiz-footer">
            <div class="toolbar-group">
              <button class="btn" id="btnSaPrev" ${state.saIndex === 0 ? 'disabled' : ''}>← 上一题</button>
              <button class="btn btn-primary" data-sareveal="${sa.id}">${rev ? '收起答案' : '查看参考答案'}</button>
              <button class="btn" id="btnSaNext" ${state.saIndex >= filtered.length - 1 ? 'disabled' : ''}>下一题 →</button>
            </div>
          </div>
        </div>

        <aside class="card">
          <div class="card-header" style="margin-bottom:12px;">
            <div class="card-title" style="font-size:15px;">简答题目录 (${filtered.length} 题)</div>
          </div>
          <div class="sheet-grid" id="saSheetGrid">${sheetHtml}</div>
          <div class="sheet-legend">
            <span><i class="legend-dot" style="background:var(--success-soft);border:1px solid var(--success)"></i>已掌握</span>
            <span><i class="legend-dot" style="background:var(--surface-alt);border:1px solid var(--border)"></i>待背诵</span>
          </div>
        </aside>
      </div>
    `;

    bindSaTopEvents(root);
    bindSaItemEvents(root);

    const ta = document.getElementById('saFocusDraft');
    if (ta) {
      autoResizeTextarea(ta);
      ta.addEventListener('input', () => autoResizeTextarea(ta));
    }

    const clrDraft = document.getElementById('btnSaClearDraft');
    if (clrDraft) {
      clrDraft.addEventListener('click', () => {
        if (store.saDrafts[sa.id]) {
          state.saUndoDrafts[sa.id] = store.saDrafts[sa.id];
        }
        delete store.saDrafts[sa.id];
        saveStore();
        render();
      });
    }

    const undoDraft = document.getElementById('btnSaUndoDraft');
    if (undoDraft) {
      undoDraft.addEventListener('click', () => {
        if (state.saUndoDrafts[sa.id]) {
          store.saDrafts[sa.id] = state.saUndoDrafts[sa.id];
          delete state.saUndoDrafts[sa.id];
          saveStore();
          render();
        }
      });
    }

    const revBox = document.getElementById('btnSaRevealBox');
    if (revBox) {
      revBox.addEventListener('click', () => {
        state.saRevealed[sa.id] = true;
        render();
      });
    }

    const prevBtn = document.getElementById('btnSaPrev');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.saIndex > 0) {
          state.saIndex--;
          render();
        }
      });
    }

    const nextBtn = document.getElementById('btnSaNext');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (state.saIndex < filtered.length - 1) {
          state.saIndex++;
          render();
        }
      });
    }

    root.querySelectorAll('#saSheetGrid [data-saidx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.saIndex = Number(btn.dataset.saidx);
        render();
      });
    });
  }

  function bindSaTopEvents(root) {
    root.querySelectorAll('[data-safilter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.saFilter = btn.dataset.safilter;
        state.saIndex = 0;
        render();
      });
    });
    root.querySelectorAll('[data-saview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.saView = btn.dataset.saview;
        render();
      });
    });
    const toggleDraft = document.getElementById('btnSaToggleDraft');
    if (toggleDraft) {
      toggleDraft.addEventListener('click', () => {
        state.saShowDraft = !state.saShowDraft;
        render();
      });
    }
    const revAll = document.getElementById('btnSaRevealAll');
    if (revAll) {
      revAll.addEventListener('click', () => {
        DATA.shortAnswers.forEach((sa) => (state.saRevealed[sa.id] = true));
        render();
      });
    }
    const hideAll = document.getElementById('btnSaHideAll');
    if (hideAll) {
      hideAll.addEventListener('click', () => {
        state.saRevealed = {};
        render();
      });
    }
  }

  function bindSaItemEvents(root) {
    root.querySelectorAll('[data-sareveal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.sareveal;
        state.saRevealed[id] = !state.saRevealed[id];
        render();
      });
    });
    root.querySelectorAll('[data-samaster]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.samaster;
        const idx = store.saMastered.indexOf(id);
        if (idx === -1) store.saMastered.push(id);
        else store.saMastered.splice(idx, 1);
        saveStore();
        render();
      });
    });
    root.querySelectorAll('[data-sadraft]').forEach((ta) => {
      ta.addEventListener('input', () => {
        store.saDrafts[ta.dataset.sadraft] = ta.value;
        saveStore();
      });
    });
  }

  // ================= TAB: PAST EXAMS =================
  function formatMultilineHtml(text) {
    return String(text || '')
      .trim()
      .split(/\n+/)
      .map((line) => `<p>${escapeHtml(line.trim())}</p>`)
      .join('');
  }

  function renderExamsTab(root) {
    const papers = DATA.pastExams || [];
    if (!papers.length) {
      root.innerHTML = '<div class="card empty-state">暂无往年真题数据。</div>';
      return;
    }

    const curPaper = papers.find((p) => p.id === store.lastExamId) || papers[0];
    store.lastExamId = curPaper.id;
    const list = curPaper.questions;

    const papersHtml = papers
      .map((p) => {
        const done = p.questions.filter((q) => store.examMastered.includes(q.id)).length;
        const pct = Math.round((done / p.questions.length) * 100);
        return `
          <button class="chapter-item ${p.id === curPaper.id ? 'active' : ''}" data-exampaper="${p.id}">
            <div class="chapter-name">${escapeHtml(p.title)}</div>
            <div class="chapter-meta">
              <span>${escapeHtml(p.subtitle)}</span>
              <span>已掌握 ${done}/${p.questions.length}</span>
            </div>
            <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
          </button>
        `;
      })
      .join('');

    const topBarHtml = `
      <div class="card" style="margin-bottom:20px;">
        <div class="card-header">
          <div class="card-title">选择真题试卷</div>
          <div class="toolbar-group">
            <button class="toggle-chip ${state.examView === 'focus' ? 'active' : ''}" data-examview="focus">专注刷题</button>
            <button class="toggle-chip ${state.examView === 'list' ? 'active' : ''}" data-examview="list">整卷浏览</button>
            ${
              state.examView === 'focus'
                ? `<button class="toggle-chip ${state.examShowDraft ? 'active' : ''}" id="btnExamToggleDraft">✍ 默写区</button>`
                : `<button class="btn btn-sm" id="btnExamRevealAll">全部展开答案</button>
                   <button class="btn btn-sm" id="btnExamHideAll">全部收起答案</button>`
            }
          </div>
        </div>
        <div class="chapter-grid">${papersHtml}</div>
      </div>
    `;

    if (state.examView === 'list') {
      const listHtml = list
        .map((q) => {
          const done = store.examMastered.includes(q.id);
          const rev = Boolean(state.examRevealed[q.id]);
          const hasDraft = Boolean((store.examDrafts[q.id] || '').trim());
          return `
            <div class="sa-clean-card ${done ? 'is-done' : ''}">
              <div class="sa-clean-head" style="margin-bottom:10px;">
                <div class="toolbar-group">
                  <span class="sa-num-pill">${q.num}</span>
                  <span class="badge badge-chap">${escapeHtml(q.type)}</span>
                  <span class="badge badge-priority">${escapeHtml(q.score)}</span>
                  ${hasDraft ? '<span class="badge badge-chap">有笔记</span>' : ''}
                </div>
                <div class="toolbar-group">
                  <button class="btn btn-sm ${done ? 'btn-accent' : ''}" data-exammaster="${q.id}">
                    ${done ? '✓ 已掌握' : '标记掌握'}
                  </button>
                  <button class="btn btn-sm ${rev ? '' : 'btn-primary'}" data-examreveal="${q.id}">
                    ${rev ? '收起答案' : '看答案'}
                  </button>
                </div>
              </div>
              ${
                q.material
                  ? `<div class="exam-material-box"><div class="exam-material-head">阅读材料</div><div class="exam-material-body">${formatMultilineHtml(q.material)}</div></div>`
                  : ''
              }
              <div class="sa-focus-question" style="font-size:16px;margin-bottom:${rev ? '12px' : '0'};">${formatMultilineHtml(q.question)}</div>
              ${rev ? `<div class="sa-answer-rich"><div class="sa-answer-head">参考答案</div>${formatSaAnswerHtml(q.answer)}</div>` : ''}
            </div>
          `;
        })
        .join('');

      root.innerHTML = topBarHtml + `<div class="sa-list">${listHtml}</div>`;
      bindExamEvents(root, curPaper, list);
      return;
    }

    // Focus view
    let curIdx = store.lastExamIndex[curPaper.id];
    if (typeof curIdx !== 'number' || curIdx < 0 || curIdx >= list.length) curIdx = 0;
    const q = list[curIdx];
    const done = store.examMastered.includes(q.id);
    const rev = Boolean(state.examRevealed[q.id]);
    const draftVal = store.examDrafts[q.id] || '';
    const hasDraft = Boolean(draftVal.trim());
    const matchPct = rev && hasDraft ? calcReciteMatch(draftVal, [{ text: q.answer }]) : null;

    const sheetHtml = list
      .map((item, i) => {
        const isDone = store.examMastered.includes(item.id);
        let cls = 'sheet-btn';
        if (i === curIdx) cls += ' current';
        if (isDone) cls += ' correct';
        return `<button class="${cls}" data-examidx="${i}" title="${escapeHtml(item.type)}">${item.num}</button>`;
      })
      .join('');

    root.innerHTML = `
      ${topBarHtml}
      <div class="quiz-layout">
        <div class="card sa-focus-card">
          <div class="quiz-toolbar">
            <div class="toolbar-group">
              <span class="badge badge-chap">${escapeHtml(q.type)}</span>
              <span class="badge badge-priority">${escapeHtml(q.score)}</span>
              <span style="font-size:13px;color:var(--text-muted);font-weight:600;">第 ${curIdx + 1} / ${list.length} 题</span>
              ${done ? '<span class="badge badge-ok">✓ 已掌握</span>' : '<span class="badge badge-warn">待练习</span>'}
              ${matchPct !== null ? `<span class="badge ${matchPct >= 55 ? 'badge-ok' : 'badge-warn'}">重合度 ${matchPct}%</span>` : ''}
            </div>
            <button class="btn btn-sm ${done ? 'btn-accent' : ''}" data-exammaster="${q.id}">
              ${done ? '✓ 已掌握' : '标记已掌握'}
            </button>
          </div>

          ${
            q.material
              ? `<div class="exam-material-box">
                   <div class="exam-material-head">阅读材料</div>
                   <div class="exam-material-body">${formatMultilineHtml(q.material)}</div>
                 </div>`
              : ''
          }

          <div class="sa-focus-question">${formatMultilineHtml(q.question)}</div>

          ${
            state.examShowDraft
              ? `<div class="sa-draft-wrap">
                   <div class="sa-draft-label">
                     <span>✍ 答题草稿（自动保存，输入框随内容自动增高）</span>
                     ${
                       hasDraft
                         ? `<button class="btn btn-sm btn-ghost" data-examclear="${q.id}">清空重写</button>`
                         : state.examUndoDrafts[q.id]
                           ? `<button class="btn btn-sm btn-accent" data-examundo="${q.id}">↩ 撤回清空</button>`
                           : ''
                     }
                   </div>
                   <textarea class="sa-draft-clean" id="examFocusDraft" placeholder="先尝试按真题分点作答，再查看参考答案对照..." data-examdraft="${q.id}">${escapeHtml(draftVal)}</textarea>
                 </div>`
              : hasDraft
                ? `<div class="sa-draft-hint">你为本题写过作答笔记，点击右上角 <strong>✍ 默写区</strong> 可查看或继续编辑。</div>`
                : ''
          }

          <div class="sa-answer-area">
            ${
              rev
                ? `<div class="sa-answer-rich">
                     <div class="sa-answer-head">参考答案</div>
                     ${formatSaAnswerHtml(q.answer)}
                   </div>`
                : `<div class="sa-answer-placeholder" data-examreveal="${q.id}">
                     <span>思考作答思路后，点击此处或下方按钮查看参考答案</span>
                   </div>`
            }
          </div>

          <div class="quiz-footer">
            <div class="toolbar-group">
              <button class="btn" id="btnExamPrev" ${curIdx === 0 ? 'disabled' : ''}>← 上一题</button>
              <button class="btn btn-primary" data-examreveal="${q.id}">${rev ? '收起答案' : '查看参考答案'}</button>
              <button class="btn" id="btnExamNext" ${curIdx >= list.length - 1 ? 'disabled' : ''}>下一题 →</button>
            </div>
          </div>
        </div>

        <aside class="card">
          <div class="card-header" style="margin-bottom:12px;">
            <div class="card-title" style="font-size:15px;">试卷题号 (${list.length} 题)</div>
          </div>
          <div class="sheet-grid" id="examSheetGrid">${sheetHtml}</div>
          <div class="sheet-legend">
            <span><i class="legend-dot" style="background:var(--success-soft);border:1px solid var(--success)"></i>已掌握</span>
            <span><i class="legend-dot" style="background:var(--surface-alt);border:1px solid var(--border)"></i>待练习</span>
          </div>
        </aside>
      </div>
    `;

    bindExamEvents(root, curPaper, list);

    const ta = document.getElementById('examFocusDraft');
    if (ta) {
      autoResizeTextarea(ta);
      ta.addEventListener('input', () => autoResizeTextarea(ta));
    }

    const prevBtn = document.getElementById('btnExamPrev');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (curIdx > 0) {
          store.lastExamIndex[curPaper.id] = curIdx - 1;
          saveStore();
          render();
        }
      });
    }
    const nextBtn = document.getElementById('btnExamNext');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (curIdx < list.length - 1) {
          store.lastExamIndex[curPaper.id] = curIdx + 1;
          saveStore();
          render();
        }
      });
    }
    root.querySelectorAll('#examSheetGrid [data-examidx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.lastExamIndex[curPaper.id] = Number(btn.dataset.examidx);
        saveStore();
        render();
      });
    });
  }

  function bindExamEvents(root, curPaper, list) {
    root.querySelectorAll('[data-exampaper]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.lastExamId = btn.dataset.exampaper;
        saveStore();
        render();
      });
    });
    root.querySelectorAll('[data-examview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.examView = btn.dataset.examview;
        render();
      });
    });
    const toggleDraft = document.getElementById('btnExamToggleDraft');
    if (toggleDraft) {
      toggleDraft.addEventListener('click', () => {
        state.examShowDraft = !state.examShowDraft;
        render();
      });
    }
    const revAll = document.getElementById('btnExamRevealAll');
    if (revAll) {
      revAll.addEventListener('click', () => {
        list.forEach((q) => (state.examRevealed[q.id] = true));
        render();
      });
    }
    const hideAll = document.getElementById('btnExamHideAll');
    if (hideAll) {
      hideAll.addEventListener('click', () => {
        list.forEach((q) => (state.examRevealed[q.id] = false));
        render();
      });
    }
    root.querySelectorAll('[data-examreveal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.examreveal;
        state.examRevealed[id] = !state.examRevealed[id];
        render();
      });
    });
    root.querySelectorAll('[data-exammaster]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.exammaster;
        const idx = store.examMastered.indexOf(id);
        if (idx === -1) store.examMastered.push(id);
        else store.examMastered.splice(idx, 1);
        saveStore();
        render();
      });
    });
    root.querySelectorAll('[data-examdraft]').forEach((ta) => {
      ta.addEventListener('input', () => {
        store.examDrafts[ta.dataset.examdraft] = ta.value;
        saveStore();
      });
    });
    root.querySelectorAll('[data-examclear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.examclear;
        if (store.examDrafts[id]) {
          state.examUndoDrafts[id] = store.examDrafts[id];
        }
        delete store.examDrafts[id];
        saveStore();
        render();
      });
    });
    root.querySelectorAll('[data-examundo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.examundo;
        if (state.examUndoDrafts[id]) {
          store.examDrafts[id] = state.examUndoDrafts[id];
          delete state.examUndoDrafts[id];
          saveStore();
          render();
        }
      });
    });
  }

  // ================= TAB 5: KEY POINTS =================
  function calcReciteMatch(draft, quotes) {
    const cleanDraft = (draft || '').replace(/[\s，。、；：！？“”"'（）()《》·]/g, '');
    const fullRef = quotes.map((q) => q.text).join('');
    const cleanRef = fullRef.replace(/[\s，。、；：！？“”"'（）()《》·]/g, '');
    if (!cleanDraft || !cleanRef) return null;
    // Count 2-char Chinese/alnum shingles from reference present in draft
    const grams = new Set();
    for (let i = 0; i < cleanRef.length - 1; i++) {
      grams.add(cleanRef.slice(i, i + 2));
    }
    if (!grams.size) return null;
    let hit = 0;
    grams.forEach((g) => {
      if (cleanDraft.includes(g)) hit++;
    });
    return Math.round((hit / grams.size) * 100);
  }

  function renderKpPointsRich(t, showQuotes) {
    return t.points
      .map((p) => {
        const quotesHtml = showQuotes
          ? p.quotes
              .map((q, qi) => {
                const qKey = `${t.id}_${p.label}_${qi}`;
                const rev = state.kpRevealedQuotes[qKey];
                return `
                  <div class="kp-quote-rich ${rev ? 'revealed' : ''}" data-qkey="${escapeHtml(qKey)}">
                    ${q.page ? `<span class="kp-page">${escapeHtml(q.page)}</span>` : ''}
                    <span class="kp-quote-text">${escapeHtml(q.text)}</span>
                  </div>
                `;
              })
              .join('')
          : '';
        return `
          <div class="kp-point-block">
            <div class="kp-point-label">${escapeHtml(p.label)}</div>
            ${quotesHtml}
          </div>
        `;
      })
      .join('');
  }

  function renderKeyPointsTab(root) {
    const kw = state.kpSearch.trim().toLowerCase();

    const chapterOptions = [
      `<option value="all">全部章节</option>`,
      ...DATA.keyPoints.map(
        (c) => `<option value="${escapeHtml(c.title)}" ${state.kpChapter === c.title ? 'selected' : ''}>${escapeHtml(c.title)}</option>`
      )
    ].join('');

    const filteredTopics = [];
    DATA.keyPoints
      .filter((c) => state.kpChapter === 'all' || c.title === state.kpChapter)
      .forEach((chap) => {
        chap.topics.forEach((t) => {
          if (state.kpPriorityOnly && !t.priority) return;
          if (kw) {
            const hay = (
              t.title +
              ' ' +
              t.points.map((p) => p.label + ' ' + p.quotes.map((q) => q.text).join(' ')).join(' ')
            ).toLowerCase();
            if (!hay.includes(kw)) return;
          }
          filteredTopics.push({ chapTitle: chap.title, topic: t });
        });
      });

    const filterBarHtml = `
      <div class="card" style="margin-bottom:20px;">
        <div class="kp-filters" style="margin-bottom:10px;">
          <select class="btn" id="kpChapSelect" style="max-width:260px;">${chapterOptions}</select>
          <input type="text" class="search-input" id="kpSearchInput" placeholder="搜索教材原文关键词（如：物质、矛盾、实践、剩余价值）..." value="${escapeHtml(state.kpSearch)}" />
        </div>
        <div class="toolbar-group" style="justify-content:space-between;">
          <div class="toolbar-group">
            <button class="toggle-chip ${state.kpView === 'focus' ? 'active' : ''}" data-kpview="focus">专注背诵</button>
            <button class="toggle-chip ${state.kpView === 'list' ? 'active' : ''}" data-kpview="list">全部清单</button>
            <button class="toggle-chip ${state.kpPriorityOnly ? 'active' : ''}" id="btnKpPriority">只看【优先背诵】</button>
            <button class="toggle-chip ${state.kpReciteMode ? 'active' : ''}" id="btnKpRecite">✍ 默写自测</button>
            ${
              !state.kpReciteMode
                ? `<button class="toggle-chip ${state.kpMask ? 'active' : ''}" id="btnKpMask">背诵遮罩</button>`
                : ''
            }
          </div>
          <span style="font-size:12.5px;color:var(--text-muted);">共匹配 ${filteredTopics.length} 题</span>
        </div>
      </div>
    `;

    if (!filteredTopics.length) {
      root.innerHTML = filterBarHtml + '<div class="card empty-state">没有找到匹配的教材重点。</div>';
      bindKpFilterEvents(root);
      return;
    }

    if (state.kpView === 'focus' && !kw) {
      if (state.kpIndex >= filteredTopics.length) state.kpIndex = 0;
      const { chapTitle, topic: t } = filteredTopics[state.kpIndex];
      const mastered = store.kpMastered.includes(t.id);
      const checked = Boolean(state.kpChecked[t.id]);
      const draftVal = store.kpDrafts[t.id] || '';
      const hasDraft = Boolean(draftVal.trim());
      const allQuotes = t.points.flatMap((p) => p.quotes);
      const matchPct = state.kpReciteMode && checked && hasDraft ? calcReciteMatch(draftVal, allQuotes) : null;
      const showQuotes = !state.kpReciteMode || checked;

      const sheetHtml = filteredTopics
        .map((item, i) => {
          const isDone = store.kpMastered.includes(item.topic.id);
          let cls = 'sheet-btn';
          if (i === state.kpIndex) cls += ' current';
          if (isDone) cls += ' correct';
          return `<button class="${cls}" data-kpidx="${i}" title="${escapeHtml(item.topic.title)}">${i + 1}</button>`;
        })
        .join('');

      root.innerHTML = `
        ${filterBarHtml}
        <div class="quiz-layout">
          <div class="card sa-focus-card ${!state.kpReciteMode && state.kpMask ? 'blur-mask' : ''}">
            <div class="quiz-toolbar">
              <div class="toolbar-group">
                <span class="badge badge-chap">${escapeHtml(chapTitle)}</span>
                <span style="font-size:13px;color:var(--text-muted);font-weight:600;">第 ${state.kpIndex + 1} / ${filteredTopics.length} 题</span>
                ${t.priority ? '<span class="badge badge-priority">优先背诵</span>' : ''}
                ${mastered ? '<span class="badge badge-ok">✓ 已背熟</span>' : ''}
                ${matchPct !== null ? `<span class="badge ${matchPct >= 55 ? 'badge-ok' : 'badge-warn'}">重合度 ${matchPct}%</span>` : ''}
              </div>
              <button class="btn btn-sm ${mastered ? 'btn-accent' : ''}" data-kpmaster="${t.id}">
                ${mastered ? '✓ 已背熟' : '标记已背'}
              </button>
            </div>

            <div class="sa-focus-question">${escapeHtml(t.title)}</div>

            ${
              state.kpReciteMode
                ? `
                  <div class="kp-prompts-box">
                    <div class="kp-prompts-title">答题分点提示</div>
                    ${renderKpPointsRich(t, false)}
                  </div>
                  <div class="sa-draft-wrap">
                    <div class="sa-draft-label">
                      <span>✍ 默写区（自动保存，输入框随内容自动增高）</span>
                      ${
                        hasDraft
                          ? `<button class="btn btn-sm btn-ghost" data-kpclear="${t.id}">清空重写</button>`
                          : state.kpUndoDrafts[t.id]
                            ? `<button class="btn btn-sm btn-accent" data-kpundo="${t.id}">↩ 撤回清空</button>`
                            : ''
                      }
                    </div>
                    <textarea class="sa-draft-clean kp-auto-ta" id="kpFocusDraft" placeholder="结合上方分点提示，试着默写教材核心观点..." data-kpdraft="${t.id}">${escapeHtml(draftVal)}</textarea>
                  </div>
                  ${
                    showQuotes
                      ? `<div class="sa-answer-rich">
                           <div class="sa-answer-head">教材重点对照</div>
                           ${renderKpPointsRich(t, true)}
                         </div>`
                      : `<div class="sa-answer-placeholder" data-kpcheck="${t.id}">
                           <span>默写完成后，点击此处或下方“核对原文”对照教材要点</span>
                         </div>`
                  }
                `
                : `
                  <div class="sa-answer-rich" style="margin-top:0;">
                    <div class="sa-answer-head">教材要点${state.kpMask ? '（点击模糊内容可单独显示）' : ''}</div>
                    ${renderKpPointsRich(t, true)}
                  </div>
                `
            }

            <div class="quiz-footer">
              <div class="toolbar-group">
                <button class="btn" id="btnKpPrev" ${state.kpIndex === 0 ? 'disabled' : ''}>← 上一题</button>
                ${
                  state.kpReciteMode
                    ? `<button class="btn btn-primary" data-kpcheck="${t.id}">${checked ? '收起原文' : '核对原文'}</button>`
                    : ''
                }
                <button class="btn ${state.kpReciteMode ? '' : 'btn-primary'}" id="btnKpNext" ${state.kpIndex >= filteredTopics.length - 1 ? 'disabled' : ''}>下一题 →</button>
              </div>
            </div>
          </div>

          <aside class="card">
            <div class="card-header" style="margin-bottom:12px;">
              <div class="card-title" style="font-size:15px;">重点目录 (${filteredTopics.length} 题)</div>
            </div>
            <div class="sheet-grid" id="kpSheetGrid">${sheetHtml}</div>
            <div class="sheet-legend">
              <span><i class="legend-dot" style="background:var(--success-soft);border:1px solid var(--success)"></i>已背熟</span>
              <span><i class="legend-dot" style="background:var(--surface-alt);border:1px solid var(--border)"></i>待背诵</span>
            </div>
          </aside>
        </div>
      `;

      bindKpFilterEvents(root);
      bindKpItemEvents(root);

      const focusTa = document.getElementById('kpFocusDraft');
      if (focusTa) {
        autoResizeTextarea(focusTa);
        focusTa.addEventListener('input', () => autoResizeTextarea(focusTa));
      }

      const prevBtn = document.getElementById('btnKpPrev');
      if (prevBtn) {
        prevBtn.addEventListener('click', () => {
          if (state.kpIndex > 0) {
            state.kpIndex--;
            render();
          }
        });
      }
      const nextBtn = document.getElementById('btnKpNext');
      if (nextBtn) {
        nextBtn.addEventListener('click', () => {
          if (state.kpIndex < filteredTopics.length - 1) {
            state.kpIndex++;
            render();
          }
        });
      }
      root.querySelectorAll('#kpSheetGrid [data-kpidx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.kpIndex = Number(btn.dataset.kpidx);
          render();
        });
      });
      return;
    }

    // List view (or when searching by keyword)
    const grouped = new Map();
    filteredTopics.forEach(({ chapTitle, topic: t }) => {
      if (!grouped.has(chapTitle)) grouped.set(chapTitle, []);
      grouped.get(chapTitle).push(t);
    });

    const blocksHtml = Array.from(grouped.entries())
      .map(([chapTitle, topics]) => {
        const topicsHtml = topics
          .map((t) => {
            const mastered = store.kpMastered.includes(t.id);
            const checked = Boolean(state.kpChecked[t.id]);
            const draftVal = store.kpDrafts[t.id] || '';
            const hasDraft = Boolean(draftVal.trim());
            const allQuotes = t.points.flatMap((p) => p.quotes);
            const matchPct = checked && hasDraft ? calcReciteMatch(draftVal, allQuotes) : null;
            const showQuotes = !state.kpReciteMode || checked;

            return `
            <div class="kp-topic-card">
              <div class="kp-topic-header">
                <div class="toolbar-group">
                  <span class="kp-topic-title">${escapeHtml(t.title)}</span>
                  ${t.priority ? '<span class="badge badge-priority">优先背诵</span>' : ''}
                  ${mastered ? '<span class="badge badge-ok">✓ 已背熟</span>' : ''}
                </div>
                <button class="btn btn-sm ${mastered ? 'btn-accent' : ''}" data-kpmaster="${t.id}">
                  ${mastered ? '✓ 已背熟' : '标记已背'}
                </button>
              </div>
              ${
                state.kpReciteMode
                  ? `
                    <div class="kp-prompts-box" style="margin-bottom:10px;">
                      ${renderKpPointsRich(t, false)}
                    </div>
                    <div class="sa-draft-wrap">
                      <textarea class="sa-draft-clean kp-auto-ta" placeholder="根据上方分点提示，在此默写教材核心观点..." data-kpdraft="${t.id}">${escapeHtml(draftVal)}</textarea>
                    </div>
                    <div class="kp-recite-actions" style="margin-bottom:${showQuotes ? '10px' : '0'};">
                      <button class="btn btn-sm btn-primary" data-kpcheck="${t.id}">${checked ? '收起原文' : '核对原文'}</button>
                      ${
                        hasDraft
                          ? `<button class="btn btn-sm" data-kpclear="${t.id}">清空重写</button>`
                          : state.kpUndoDrafts[t.id]
                            ? `<button class="btn btn-sm btn-accent" data-kpundo="${t.id}">↩ 撤回清空</button>`
                            : ''
                      }
                      ${matchPct !== null ? `<span class="badge ${matchPct >= 55 ? 'badge-ok' : 'badge-warn'}">重合度 ${matchPct}%</span>` : ''}
                    </div>
                    ${showQuotes ? `<div class="sa-answer-rich">${renderKpPointsRich(t, true)}</div>` : ''}
                  `
                  : `<div class="sa-answer-rich" style="margin-top:6px;">${renderKpPointsRich(t, true)}</div>`
              }
            </div>
          `;
          })
          .join('');

        return `
          <div class="kp-chapter-block">
            <div class="kp-chapter-title">${escapeHtml(chapTitle)}</div>
            ${topicsHtml}
          </div>
        `;
      })
      .join('');

    root.innerHTML = `
      ${filterBarHtml}
      <div class="${!state.kpReciteMode && state.kpMask ? 'blur-mask' : ''}">
        ${blocksHtml}
      </div>
    `;

    bindKpFilterEvents(root);
    bindKpItemEvents(root);
    root.querySelectorAll('.kp-auto-ta').forEach((ta) => {
      autoResizeTextarea(ta);
      ta.addEventListener('input', () => autoResizeTextarea(ta));
    });
  }

  function bindKpFilterEvents(root) {
    document.getElementById('kpChapSelect').addEventListener('change', (e) => {
      state.kpChapter = e.target.value;
      state.kpIndex = 0;
      render();
    });

    const searchInput = document.getElementById('kpSearchInput');
    searchInput.addEventListener('input', (e) => {
      state.kpSearch = e.target.value;
      state.kpIndex = 0;
      render();
      const el = document.getElementById('kpSearchInput');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });

    root.querySelectorAll('[data-kpview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.kpView = btn.dataset.kpview;
        render();
      });
    });

    document.getElementById('btnKpPriority').addEventListener('click', () => {
      state.kpPriorityOnly = !state.kpPriorityOnly;
      state.kpIndex = 0;
      render();
    });

    document.getElementById('btnKpRecite').addEventListener('click', () => {
      state.kpReciteMode = !state.kpReciteMode;
      render();
    });

    const maskBtn = document.getElementById('btnKpMask');
    if (maskBtn) {
      maskBtn.addEventListener('click', () => {
        state.kpMask = !state.kpMask;
        state.kpRevealedQuotes = {};
        render();
      });
    }
  }

  function bindKpItemEvents(root) {
    root.querySelectorAll('[data-kpmaster]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.kpmaster;
        const idx = store.kpMastered.indexOf(id);
        if (idx === -1) store.kpMastered.push(id);
        else store.kpMastered.splice(idx, 1);
        saveStore();
        render();
      });
    });

    root.querySelectorAll('[data-kpdraft]').forEach((ta) => {
      ta.addEventListener('input', () => {
        store.kpDrafts[ta.dataset.kpdraft] = ta.value;
        saveStore();
      });
    });

    root.querySelectorAll('[data-kpcheck]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.kpcheck;
        state.kpChecked[id] = !state.kpChecked[id];
        render();
      });
    });

    root.querySelectorAll('[data-kpclear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.kpclear;
        if (store.kpDrafts[id]) {
          state.kpUndoDrafts[id] = store.kpDrafts[id];
        }
        delete store.kpDrafts[id];
        state.kpChecked[id] = false;
        saveStore();
        render();
      });
    });

    root.querySelectorAll('[data-kpundo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.kpundo;
        if (state.kpUndoDrafts[id]) {
          store.kpDrafts[id] = state.kpUndoDrafts[id];
          delete state.kpUndoDrafts[id];
          saveStore();
          render();
        }
      });
    });

    if (!state.kpReciteMode && state.kpMask) {
      root.querySelectorAll('[data-qkey]').forEach((el) => {
        el.addEventListener('click', () => {
          const k = el.dataset.qkey;
          state.kpRevealedQuotes[k] = !state.kpRevealedQuotes[k];
          el.classList.toggle('revealed', state.kpRevealedQuotes[k]);
        });
      });
    }
  }

  // ================= SYNC MODAL =================
  function encodeSyncCode(dataObj) {
    const json = JSON.stringify(dataObj);
    const b64 = btoa(unescape(encodeURIComponent(json)));
    return 'MY1:' + b64;
  }

  function decodeSyncCode(raw) {
    const text = (raw || '').trim();
    if (!text) throw new Error('请输入同步口令或选择备份文件');
    let jsonText = text;
    if (text.startsWith('MY1:')) {
      const b64 = text.slice(4).trim();
      jsonText = decodeURIComponent(escape(atob(b64)));
    }
    const obj = JSON.parse(jsonText);
    if (!obj || typeof obj !== 'object' || (!obj.history && !obj.wrongIds && !obj.favIds && !obj.saMastered && !obj.kpMastered)) {
      throw new Error('口令格式无效，请确认复制完整');
    }
    return {
      history: obj.history || {},
      wrongIds: Array.isArray(obj.wrongIds) ? obj.wrongIds : [],
      favIds: Array.isArray(obj.favIds) ? obj.favIds : [],
      wrongAnswers: obj.wrongAnswers || {},
      lastWrongIndex: obj.lastWrongIndex || { wrong: 0, fav: 0 },
      saMastered: Array.isArray(obj.saMastered) ? obj.saMastered : [],
      saDrafts: obj.saDrafts || {},
      kpMastered: Array.isArray(obj.kpMastered) ? obj.kpMastered : [],
      kpDrafts: obj.kpDrafts || {},
      examMastered: Array.isArray(obj.examMastered) ? obj.examMastered : [],
      examDrafts: obj.examDrafts || {},
      lastExamId: obj.lastExamId || (DATA.pastExams?.[0]?.id || ''),
      lastExamIndex: obj.lastExamIndex || {},
      lastChapterId: obj.lastChapterId || 'all',
      lastIndexByChapter: obj.lastIndexByChapter || {}
    };
  }

  function mergeArrayUnique(a, b) {
    return Array.from(new Set([...(a || []), ...(b || [])]));
  }

  function mergeHistoryEntries(localHist, incomingHist) {
    const out = { ...(localHist || {}) };
    Object.entries(incomingHist || {}).forEach(([id, inc]) => {
      const loc = out[id];
      if (!loc) {
        out[id] = inc;
        return;
      }
      const locAtt = loc.attempts || 1;
      const incAtt = inc.attempts || 1;
      out[id] = incAtt >= locAtt ? inc : loc;
    });
    return out;
  }

  function applyImportedStore(incoming, mode, skipCloudPush) {
    if (mode === 'replace') {
      store = incoming;
    } else {
      store.history = mergeHistoryEntries(store.history, incoming.history);
      store.wrongIds = mergeArrayUnique(store.wrongIds, incoming.wrongIds);
      store.favIds = mergeArrayUnique(store.favIds, incoming.favIds);
      store.wrongAnswers = { ...store.wrongAnswers, ...(incoming.wrongAnswers || {}) };
      store.lastWrongIndex = { ...store.lastWrongIndex, ...(incoming.lastWrongIndex || {}) };
      store.saMastered = mergeArrayUnique(store.saMastered, incoming.saMastered);
      store.kpMastered = mergeArrayUnique(store.kpMastered, incoming.kpMastered);
      store.examMastered = mergeArrayUnique(store.examMastered, incoming.examMastered);
      store.saDrafts = { ...store.saDrafts, ...incoming.saDrafts };
      store.kpDrafts = { ...store.kpDrafts, ...incoming.kpDrafts };
      store.examDrafts = { ...store.examDrafts, ...(incoming.examDrafts || {}) };
      if (!store.lastChapterId || store.lastChapterId === 'all') {
        store.lastChapterId = incoming.lastChapterId || 'all';
      }
      store.lastIndexByChapter = { ...store.lastIndexByChapter, ...incoming.lastIndexByChapter };
      store.lastExamIndex = { ...store.lastExamIndex, ...(incoming.lastExamIndex || {}) };
    }
    saveStore(skipCloudPush);
    state.quizChapterId = store.lastChapterId || 'all';
    buildQuizList();
    render();
  }

  let cloudPushTimer = null;
  let cloudSyncBusy = false;

  function setCloudState(st) {
    state.cloudState = st;
    renderNav();
  }

  function scheduleCloudPush() {
    if (!cloudCfg.room) return;
    if (cloudPushTimer) clearTimeout(cloudPushTimer);
    cloudPushTimer = setTimeout(() => {
      pushCloud(true);
    }, 1000);
  }

  async function pushCloud(silent) {
    if (!cloudCfg.room) return false;
    setCloudState('syncing');
    try {
      const resp = await fetch(`${CLOUD_SYNC_URL}?room=${encodeURIComponent(cloudCfg.room)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: store })
      });
      const res = await resp.json();
      if (!resp.ok || !res.ok) throw new Error(res.error || '上传失败');
      cloudCfg.updatedAt = res.updatedAt || Date.now();
      saveCloudCfg();
      setCloudState('ok');
      return true;
    } catch (err) {
      setCloudState('error');
      if (!silent) throw err;
      return false;
    }
  }

  async function pullCloud(mode, silent) {
    if (!cloudCfg.room || cloudSyncBusy) return false;
    cloudSyncBusy = true;
    setCloudState('syncing');
    try {
      const resp = await fetch(`${CLOUD_SYNC_URL}?room=${encodeURIComponent(cloudCfg.room)}`);
      const res = await resp.json();
      if (!resp.ok || !res.ok) throw new Error(res.error || '拉取失败');
      if (res.data && typeof res.data === 'object') {
        if (!silent || (res.updatedAt && res.updatedAt > cloudCfg.updatedAt)) {
          const normalized = {
            history: res.data.history || {},
            wrongIds: Array.isArray(res.data.wrongIds) ? res.data.wrongIds : [],
            favIds: Array.isArray(res.data.favIds) ? res.data.favIds : [],
            wrongAnswers: res.data.wrongAnswers || {},
            lastWrongIndex: res.data.lastWrongIndex || { wrong: 0, fav: 0 },
            saMastered: Array.isArray(res.data.saMastered) ? res.data.saMastered : [],
            saDrafts: res.data.saDrafts || {},
            kpMastered: Array.isArray(res.data.kpMastered) ? res.data.kpMastered : [],
            kpDrafts: res.data.kpDrafts || {},
            examMastered: Array.isArray(res.data.examMastered) ? res.data.examMastered : [],
            examDrafts: res.data.examDrafts || {},
            lastExamId: res.data.lastExamId || (DATA.pastExams?.[0]?.id || ''),
            lastExamIndex: res.data.lastExamIndex || {},
            lastChapterId: res.data.lastChapterId || 'all',
            lastIndexByChapter: res.data.lastIndexByChapter || {}
          };
          applyImportedStore(normalized, mode || 'merge', true);
          cloudCfg.updatedAt = res.updatedAt || Date.now();
          saveCloudCfg();
        }
      }
      setCloudState('ok');
      return Boolean(res.data);
    } catch (err) {
      setCloudState('error');
      if (!silent) throw err;
      return false;
    } finally {
      cloudSyncBusy = false;
    }
  }

  function copySyncText(text, onDone) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => onDone(true),
        () => fallbackCopy(text, onDone)
      );
    } else {
      fallbackCopy(text, onDone);
    }
  }

  function fallbackCopy(text, onDone) {
    const el = document.getElementById('syncExportBox');
    if (el) {
      el.focus();
      el.select();
      try {
        const ok = document.execCommand('copy');
        onDone(ok);
        return;
      } catch (e) {
        // ignore
      }
    }
    onDone(false);
  }

  function renderSyncModal() {
    const root = document.getElementById('modalRoot');
    if (!root) return;
    if (!state.syncOpen) {
      root.innerHTML = '';
      return;
    }

    const code = encodeSyncCode(store);
    const st = getStats();
    const statusHtml = state.syncStatus
      ? `<div class="sync-status ${state.syncStatus.ok ? 'ok' : 'err'}">${escapeHtml(state.syncStatus.msg)}</div>`
      : '';
    const lastSyncTime = cloudCfg.updatedAt
      ? new Date(cloudCfg.updatedAt).toLocaleTimeString('zh-CN', { hour12: false })
      : '尚未同步';

    root.innerHTML = `
      <div class="modal-backdrop" id="syncBackdrop">
        <div class="modal-dialog" role="dialog" aria-modal="true">
          <div class="modal-header">
            <div class="modal-title">⇄ 手机 / 电脑进度同步</div>
            <button class="btn btn-sm" id="btnCloseSync">关闭</button>
          </div>

          <div class="sync-section" style="border-color:rgba(43,76,126,0.3);background:var(--accent-soft);">
            <div class="sync-section-title">☁ 云端自动实时同步（推荐）</div>
            <div class="sync-desc">
              在电脑和手机上输入<strong>同一个自定义同步口令</strong>（如 <code>fixedily2026</code>），即可自动上传与拉取进度。
              ${cloudCfg.room ? `<br/>当前已绑定：<strong>${escapeHtml(cloudCfg.room)}</strong> · 最近同步：${escapeHtml(lastSyncTime)}` : ''}
            </div>
            <div class="toolbar-group" style="margin-bottom:8px;">
              <input type="text" class="search-input" id="cloudRoomInput" placeholder="输入自定义同步口令（3~100字符）..." value="${escapeHtml(cloudCfg.room)}" style="min-width:180px;" />
              <button class="btn btn-sm btn-primary" id="btnBindCloud">${cloudCfg.room ? '立即双向同步' : '绑定并开启同步'}</button>
            </div>
            ${
              cloudCfg.room
                ? `<div class="toolbar-group">
                    <button class="btn btn-sm" id="btnCloudPull">↓ 仅拉取合并</button>
                    <button class="btn btn-sm" id="btnCloudPush">↑ 强制上传本机</button>
                    <button class="btn btn-sm" id="btnCloudDisconnect">断开云同步</button>
                  </div>`
                : ''
            }
            ${statusHtml}
          </div>

          <div class="sync-section">
            <div class="sync-section-title">离线口令导出（备用）</div>
            <div class="sync-desc">当前已做单选 ${st.doneCount}/${st.totalMcq} 题 · 错题 ${st.wrongCount} · 收藏 ${st.favCount} · 简答 ${st.saDone}/${st.saTotal} · 重点 ${st.kpDone}/${st.kpTotal}</div>
            <textarea class="sync-textarea" id="syncExportBox" readonly>${escapeHtml(code)}</textarea>
            <div class="toolbar-group">
              <button class="btn btn-sm btn-primary" id="btnCopySync">📋 复制同步口令</button>
              <button class="btn btn-sm" id="btnDownloadSync">⬇ 下载备份文件</button>
            </div>
          </div>

          <div class="sync-section" style="margin-bottom:0;">
            <div class="sync-section-title">离线口令导入（备用）</div>
            <div class="sync-desc">把另一台设备复制的“同步口令”粘贴到下方，或直接选择备份文件。</div>
            <textarea class="sync-textarea" id="syncImportBox" placeholder="在此粘贴 MY1:... 同步口令或 JSON 内容..."></textarea>
            <div class="toolbar-group">
              <button class="btn btn-sm btn-primary" id="btnMergeImport">智能合并导入</button>
              <button class="btn btn-sm" id="btnReplaceImport">覆盖当前进度</button>
              <label class="btn btn-sm" style="cursor:pointer;">
                📁 从文件导入
                <input type="file" id="syncFileInput" accept=".json,.txt" style="display:none;" />
              </label>
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btnBindCloud').addEventListener('click', async () => {
      const room = (document.getElementById('cloudRoomInput').value || '').trim();
      if (room.length < 3 || room.length > 100) {
        state.syncStatus = { ok: false, msg: '同步口令长度需在 3~100 个字符之间。' };
        renderSyncModal();
        return;
      }
      cloudCfg.room = room;
      cloudCfg.updatedAt = 0;
      saveCloudCfg();
      state.syncStatus = { ok: true, msg: '正在连接云端并双向合并进度…' };
      renderSyncModal();
      try {
        await pullCloud('merge', false);
        await pushCloud(false);
        const newSt = getStats();
        state.syncStatus = {
          ok: true,
          msg: `云同步已开启（口令：${room}）！当前单选 ${newSt.doneCount}/${newSt.totalMcq} 题，错题 ${newSt.wrongCount} 题。`
        };
      } catch (err) {
        state.syncStatus = { ok: false, msg: '云端连接失败：' + (err.message || '请检查网络') };
      }
      renderSyncModal();
    });

    const btnPull = document.getElementById('btnCloudPull');
    if (btnPull) {
      btnPull.addEventListener('click', async () => {
        try {
          const hasData = await pullCloud('merge', false);
          state.syncStatus = {
            ok: true,
            msg: hasData ? '已从云端拉取并合并最新进度！' : '云端暂无数据，可先点击“强制上传本机”。'
          };
        } catch (err) {
          state.syncStatus = { ok: false, msg: '拉取失败：' + (err.message || '请检查网络') };
        }
        renderSyncModal();
      });
    }

    const btnPush = document.getElementById('btnCloudPush');
    if (btnPush) {
      btnPush.addEventListener('click', async () => {
        try {
          await pushCloud(false);
          state.syncStatus = { ok: true, msg: '已将本机当前进度上传并覆盖云端！' };
        } catch (err) {
          state.syncStatus = { ok: false, msg: '上传失败：' + (err.message || '请检查网络') };
        }
        renderSyncModal();
      });
    }

    const btnDisc = document.getElementById('btnCloudDisconnect');
    if (btnDisc) {
      btnDisc.addEventListener('click', () => {
        cloudCfg = { room: '', updatedAt: 0 };
        saveCloudCfg();
        setCloudState('idle');
        state.syncStatus = { ok: true, msg: '已断开云同步（本地刷题记录仍保留）。' };
        renderSyncModal();
      });
    }

    document.getElementById('btnCloseSync').addEventListener('click', () => {
      state.syncOpen = false;
      renderSyncModal();
    });
    document.getElementById('syncBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'syncBackdrop') {
        state.syncOpen = false;
        renderSyncModal();
      }
    });

    document.getElementById('btnCopySync').addEventListener('click', () => {
      copySyncText(code, (ok) => {
        state.syncStatus = ok
          ? { ok: true, msg: '同步口令已复制到剪贴板，发到另一台设备导入即可！' }
          : { ok: false, msg: '自动复制失败，请手动全选上方文本框复制。' };
        renderSyncModal();
      });
    });

    document.getElementById('btnDownloadSync').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mayuan-progress-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    function handleImport(mode) {
      const raw = document.getElementById('syncImportBox').value;
      try {
        const incoming = decodeSyncCode(raw);
        if (mode === 'replace' && !confirm('覆盖导入会替换本机当前全部刷题与背诵记录，确定继续吗？')) {
          return;
        }
        applyImportedStore(incoming, mode);
        const newSt = getStats();
        state.syncStatus = {
          ok: true,
          msg: `${mode === 'merge' ? '智能合并' : '覆盖'}成功！当前单选 ${newSt.doneCount}/${newSt.totalMcq} 题，错题 ${newSt.wrongCount} 题。`
        };
        renderSyncModal();
      } catch (err) {
        state.syncStatus = { ok: false, msg: err.message || '导入失败，请检查口令是否完整。' };
        renderSyncModal();
      }
    }

    document.getElementById('btnMergeImport').addEventListener('click', () => handleImport('merge'));
    document.getElementById('btnReplaceImport').addEventListener('click', () => handleImport('replace'));

    document.getElementById('syncFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const box = document.getElementById('syncImportBox');
        if (box) box.value = String(reader.result || '');
      };
      reader.readAsText(file, 'utf-8');
    });
  }

  // Keyboard shortcuts for MCQ modes
  document.addEventListener('keydown', (e) => {
    if (state.syncOpen) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!['quiz', 'mock', 'wrong'].includes(state.tab)) return;
    if (state.tab === 'mock' && !state.mockActive) return;

    const key = e.key.toUpperCase();
    const numMap = { '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
    const letter = LETTERS.includes(key) ? key : numMap[key];

    if (letter) {
      const optBtn = document.querySelector(`#optionsList [data-opt="${letter}"]`);
      if (optBtn) optBtn.click();
    } else if (e.key === 'ArrowLeft') {
      const prev = document.getElementById('btnPrev');
      if (prev && !prev.disabled) prev.click();
    } else if (e.key === 'ArrowRight') {
      const next = document.getElementById('btnNext');
      if (next && !next.disabled) next.click();
    }
  });

  function render() {
    renderNav();
    const root = document.getElementById('app');
    if (state.tab === 'quiz') renderQuizTab(root);
    else if (state.tab === 'mock') renderMockTab(root);
    else if (state.tab === 'wrong') renderWrongTab(root);
    else if (state.tab === 'short') renderShortTab(root);
    else if (state.tab === 'exams') renderExamsTab(root);
    else if (state.tab === 'keypoints') renderKeyPointsTab(root);
  }

  render();

  // Auto cloud sync on startup, tab focus, and every 25s
  if (cloudCfg.room) {
    pullCloud('merge', true);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && cloudCfg.room) {
      pullCloud('merge', true);
    }
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && cloudCfg.room) {
      pullCloud('merge', true);
    }
  }, 25000);
})();

// TOEIC Pro Interactive Testing Platform Engine

(function () {
  'use strict';

  // State
  let currentMode = 'practice'; // 'practice' | 'exam' | 'mistakes'
  let currentTestId = '多益1';
  let currentTest = null;
  let rawQuestions = []; // All questions of current test or mistakes
  let questions = []; // Filtered active question list
  let currentFilter = 'all'; // 'all' | 'part5' | 'part6' | 'part7'
  let currentIndex = 0;
  let userAnswers = {}; // { qId: selectedOpt }
  let flaggedQuestions = new Set();
  let currentRenderedGroupId = null; // 紀錄目前正在渲染的題組 ID，避免同題組切換時整頁重繪
  
  // Stats for Practice Mode
  let practiceStats = { correct: 0, wrong: 0 };

  // Exam Timer
  let examDuration = 75 * 60; // 75 mins in seconds
  let examTimeLeft = examDuration;
  let examTimerInterval = null;

  // LocalStorage Keys (v2: 題庫清洗完成升版，自動清除舊版殘留作答與錯題快照)
  const STORAGE_MISTAKES_KEY = 'toeic_pro_mistakes_v2';
  const STORAGE_ANSWERS_PREFIX = 'toeic_pro_answers_v2_';
  const STORAGE_FLAGS_PREFIX = 'toeic_pro_flags_v2_';
  const STORAGE_INDEX_PREFIX = 'toeic_pro_index_v2_';
  const STORAGE_CURRENT_TEST_KEY = 'toeic_pro_current_test_v2';
  const STORAGE_FILTER_KEY = 'toeic_pro_filter_v2';
  const STORAGE_MODE_KEY = 'toeic_pro_mode_v2';

  // Auto-clean legacy v1 keys once
  (function cleanupLegacyV1Storage() {
    try {
      const legacyKeys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('toeic_pro_') && k.includes('_v1')) {
          legacyKeys.push(k);
        }
      }
      legacyKeys.forEach(k => localStorage.removeItem(k));
    } catch (e) {}
  })();

  // State Persistence Helpers
  function saveCurrentState() {
    try {
      if (currentMode !== 'mistakes') {
        localStorage.setItem(STORAGE_CURRENT_TEST_KEY, currentTestId);
      }
      localStorage.setItem(STORAGE_MODE_KEY, currentMode);
      localStorage.setItem(STORAGE_FILTER_KEY, currentFilter);

      const storageKey = (currentMode === 'mistakes') ? 'mistakes' : currentTestId;
      localStorage.setItem(STORAGE_ANSWERS_PREFIX + storageKey, JSON.stringify(userAnswers));
      localStorage.setItem(STORAGE_FLAGS_PREFIX + storageKey, JSON.stringify(Array.from(flaggedQuestions)));
      localStorage.setItem(STORAGE_INDEX_PREFIX + storageKey, String(currentIndex));
    } catch (e) {
      console.error('Failed to save state to localStorage:', e);
    }
  }

  function loadSavedStateForTest(testId) {
    try {
      const storageKey = (currentMode === 'mistakes') ? 'mistakes' : testId;
      const rawAns = localStorage.getItem(STORAGE_ANSWERS_PREFIX + storageKey);
      userAnswers = rawAns ? JSON.parse(rawAns) : {};

      const rawFlags = localStorage.getItem(STORAGE_FLAGS_PREFIX + storageKey);
      flaggedQuestions = rawFlags ? new Set(JSON.parse(rawFlags)) : new Set();

      const savedIdx = parseInt(localStorage.getItem(STORAGE_INDEX_PREFIX + storageKey), 10);
      if (!isNaN(savedIdx) && savedIdx >= 0) {
        currentIndex = savedIdx;
      } else {
        currentIndex = 0;
      }
    } catch (e) {
      userAnswers = {};
      flaggedQuestions = new Set();
      currentIndex = 0;
    }
  }

  function recalculatePracticeStats() {
    let correct = 0;
    let wrong = 0;
    const qList = (rawQuestions && rawQuestions.length > 0) ? rawQuestions : questions;
    qList.forEach(q => {
      const ans = userAnswers[q.id];
      if (ans) {
        if (ans === q.answer) {
          correct++;
        } else {
          wrong++;
        }
      }
    });
    practiceStats = { correct, wrong };
    updatePracticeStats();
  }

  // DOM Elements
  const testSelect = document.getElementById('testSelect');
  const btnModePractice = document.getElementById('btnModePractice');
  const btnModeExam = document.getElementById('btnModeExam');
  const btnModeMistakes = document.getElementById('btnModeMistakes');
  const mistakesCountEl = document.getElementById('mistakesCount');
  
  const examControls = document.getElementById('examControls');
  const timerDisplay = document.getElementById('timerDisplay');
  const btnSubmitExam = document.getElementById('btnSubmitExam');

  const progressText = document.getElementById('progressText');
  const progressStat = document.getElementById('progressStat');
  const progressFill = document.getElementById('progressFill');

  const practiceBanner = document.getElementById('practiceBanner');
  const practiceCorrectEl = document.getElementById('practiceCorrect');
  const practiceWrongEl = document.getElementById('practiceWrong');
  const practiceRateEl = document.getElementById('practiceRate');

  const btnToggleAnswer = document.getElementById('btnToggleAnswer');
  const answerToggleText = document.getElementById('answerToggleText');
  const btnToggleExplain = document.getElementById('btnToggleExplain');
  const explainToggleText = document.getElementById('explainToggleText');
  const btnTogglePassageText = document.getElementById('btnTogglePassageText');
  const passageTextToggleText = document.getElementById('passageTextToggleText');
  const btnToggleQTrans = document.getElementById('btnToggleQTrans');
  const qTransToggleText = document.getElementById('qTransToggleText');
  const btnResetTest = document.getElementById('btnResetTest');
  const practiceFilterGroup = document.getElementById('practiceFilterGroup');
  const filterBtns = practiceFilterGroup ? practiceFilterGroup.querySelectorAll('.filter-btn') : [];

  let showAnswerInPractice = (localStorage.getItem('toeic_show_answer') !== 'false');
  let showExplainInPractice = (localStorage.getItem('toeic_show_explain') !== 'false');
  let showPassageText = (localStorage.getItem('toeic_show_passage_text') === 'true');
  let showQuestionTrans = (localStorage.getItem('toeic_show_q_trans') === 'true');

  const cardQNum = document.getElementById('cardQNum');
  const cardQPart = document.getElementById('cardQPart');
  const btnFlag = document.getElementById('btnFlag');
  const questionPrompt = document.getElementById('questionPrompt');
  const optionsContainer = document.getElementById('optionsContainer');
  const questionCard = document.getElementById('questionCard');
  const readingGroupStage = document.getElementById('readingGroupStage');
  const feedbackCard = document.getElementById('feedbackCard');
  const feedbackHeader = feedbackCard ? feedbackCard.querySelector('.feedback-header') : null;
  const feedbackStatus = document.getElementById('feedbackStatus');
  const feedbackCorrectOpt = document.getElementById('feedbackCorrectOpt');
  const feedbackNotes = document.getElementById('feedbackNotes');

  const btnPrevQ = document.getElementById('btnPrevQ');
  const btnNextQ = document.getElementById('btnNextQ');
  const btnOpenDrawer = document.getElementById('btnOpenDrawer');
  const stageNavBottom = document.getElementById('stageNavBottom');
  const btnPrevQBottom = document.getElementById('btnPrevQBottom');
  const btnNextQBottom = document.getElementById('btnNextQBottom');
  const btnOpenDrawerBottom = document.getElementById('btnOpenDrawerBottom');
  const answeredCountBadgeBottom = document.getElementById('answeredCountBadgeBottom');
  const totalQuestionsBadgeBottom = document.getElementById('totalQuestionsBadgeBottom');
  const btnCloseDrawer = document.getElementById('btnCloseDrawer');
  const paletteSidebar = document.getElementById('paletteSidebar');
  const paletteGrid = document.getElementById('paletteGrid');
  const answeredCountBadge = document.getElementById('answeredCountBadge');
  const totalQuestionsBadge = document.getElementById('totalQuestionsBadge');

  // Modal Elements
  const resultModal = document.getElementById('resultModal');
  const modalTestName = document.getElementById('modalTestName');
  const modalScore = document.getElementById('modalScore');
  const resCorrectCount = document.getElementById('resCorrectCount');
  const resWrongCount = document.getElementById('resWrongCount');
  const resUnansweredCount = document.getElementById('resUnansweredCount');
  const resAccuracy = document.getElementById('resAccuracy');
  const btnReviewMistakes = document.getElementById('btnReviewMistakes');
  const btnRetakeTest = document.getElementById('btnRetakeTest');
  const btnCloseModal = document.getElementById('btnCloseModal');
  const toast = document.getElementById('toast');

  // Initialize: 獨立全螢幕圖片檢視器（置中顯示、原生兩指縮放與平移，完全不影響底層頁面位置與比例）
  window.__openPassageLightbox = function (src, alt) {
    let overlay = document.getElementById('passageLightboxOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'passageLightboxOverlay';
      overlay.className = 'passage-lightbox-overlay';
      overlay.innerHTML = `
        <div class="passage-lightbox-topbar">
          <span class="passage-lightbox-zoom-badge" id="passageLightboxZoomBadge">100%</span>
          <div class="passage-lightbox-actions">
            <button type="button" class="passage-lightbox-btn" id="passageLightboxReset">🔄 重置</button>
            <button type="button" class="passage-lightbox-close" id="passageLightboxClose" aria-label="關閉放大檢視">✕ 關閉</button>
          </div>
        </div>
        <div class="passage-lightbox-stage" id="passageLightboxStage">
          <img class="passage-lightbox-img" id="passageLightboxImg" src="" alt="" draggable="false" />
        </div>
      `;
      document.body.appendChild(overlay);

      const stageEl = overlay.querySelector('#passageLightboxStage');
      const imgEl = overlay.querySelector('#passageLightboxImg');
      const zoomBadge = overlay.querySelector('#passageLightboxZoomBadge');
      const resetBtn = overlay.querySelector('#passageLightboxReset');
      const closeBtn = overlay.querySelector('#passageLightboxClose');

      let lbScale = 1;
      let lbTx = 0;
      let lbTy = 0;
      let lbMode = 'none'; // 'pan1' | 'pinch2'
      let startX = 0, startY = 0;
      let startTx = 0, startTy = 0;
      let lastMidX = 0, lastMidY = 0, lastDist = 0;
      let lastTapTime = 0;
      let savedScrollY = 0;

      const LB_MIN = 1;
      const LB_MAX = 4.5;

      function applyLbTransform(animate = false) {
        lbScale = Math.max(LB_MIN, Math.min(LB_MAX, lbScale));
        if (lbScale <= 1.01) {
          lbScale = 1;
          lbTx = 0;
          lbTy = 0;
        } else {
          const maxX = (window.innerWidth * (lbScale - 1)) / 2 + window.innerWidth * 0.35;
          const maxY = (window.innerHeight * (lbScale - 1)) / 2 + window.innerHeight * 0.35;
          lbTx = Math.max(-maxX, Math.min(maxX, lbTx));
          lbTy = Math.max(-maxY, Math.min(maxY, lbTy));
        }
        imgEl.style.transition = animate ? 'transform 0.2s ease' : 'none';
        imgEl.style.transform = `translate3d(${lbTx.toFixed(1)}px, ${lbTy.toFixed(1)}px, 0) scale(${lbScale.toFixed(3)})`;
        if (zoomBadge) zoomBadge.textContent = `${Math.round(lbScale * 100)}%`;
      }

      function resetLbTransform(animate = true) {
        lbScale = 1;
        lbTx = 0;
        lbTy = 0;
        applyLbTransform(animate);
      }

      function closeLightbox() {
        overlay.classList.remove('open');
        document.documentElement.classList.remove('lightbox-locked');
        document.body.classList.remove('lightbox-locked');
        resetLbTransform(false);
        // 確保關閉後底層頁面捲動位置完全維持原位
        window.scrollTo(0, savedScrollY);
      }

      overlay.__resetAndOpen = function (newSrc, newAlt) {
        savedScrollY = window.scrollY;
        imgEl.src = newSrc;
        imgEl.alt = newAlt || '';
        resetLbTransform(false);
        document.documentElement.classList.add('lightbox-locked');
        document.body.classList.add('lightbox-locked');
        overlay.classList.add('open');
      };

      resetBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        resetLbTransform(true);
      });
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeLightbox();
      });

      // 點擊圖片外黑色空白處關閉（僅在未放大且非拖曳時）
      stageEl.addEventListener('click', (e) => {
        if (e.target === stageEl && lbScale <= 1.01) {
          closeLightbox();
        }
      });

      // 雙指縮放＋移動、單指平移（放大時）、雙擊切換放大；完全攔截原生縮放與底層滾動
      stageEl.addEventListener('touchstart', (e) => {
        e.stopPropagation();
        if (e.touches.length === 2) {
          e.preventDefault();
          lbMode = 'pinch2';
          const t0 = e.touches[0], t1 = e.touches[1];
          lastMidX = (t0.clientX + t1.clientX) / 2;
          lastMidY = (t0.clientY + t1.clientY) / 2;
          lastDist = Math.max(Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY), 1);
        } else if (e.touches.length === 1) {
          const now = Date.now();
          if (now - lastTapTime < 280) {
            e.preventDefault();
            lastTapTime = 0;
            if (lbScale > 1.1) {
              resetLbTransform(true);
            } else {
              lbScale = 2.0;
              lbTx = 0;
              lbTy = 0;
              applyLbTransform(true);
            }
            return;
          }
          lastTapTime = now;
          if (lbScale > 1.01) {
            e.preventDefault();
            lbMode = 'pan1';
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            startTx = lbTx;
            startTy = lbTy;
          } else {
            lbMode = 'none';
          }
        }
      }, { passive: false });

      stageEl.addEventListener('touchmove', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lbMode === 'pinch2' && e.touches.length === 2) {
          const t0 = e.touches[0], t1 = e.touches[1];
          const midX = (t0.clientX + t1.clientX) / 2;
          const midY = (t0.clientY + t1.clientY) / 2;
          const dist = Math.max(Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY), 1);

          const dx = midX - lastMidX;
          const dy = midY - lastMidY;
          const oldScale = lbScale;
          const nextScale = Math.max(LB_MIN, Math.min(LB_MAX, oldScale * (dist / lastDist)));
          const factor = nextScale / oldScale;

          const stageRect = stageEl.getBoundingClientRect();
          const cx = stageRect.left + stageRect.width / 2;
          const cy = stageRect.top + stageRect.height / 2;
          const relX = midX - cx;
          const relY = midY - cy;

          lbTx = relX - (relX - lbTx) * factor + dx;
          lbTy = relY - (relY - lbTy) * factor + dy;
          lbScale = nextScale;
          applyLbTransform(false);

          lastMidX = midX;
          lastMidY = midY;
          lastDist = dist;
        } else if (lbMode === 'pan1' && e.touches.length === 1 && lbScale > 1.01) {
          lbTx = startTx + (e.touches[0].clientX - startX);
          lbTy = startTy + (e.touches[0].clientY - startY);
          applyLbTransform(false);
        }
      }, { passive: false });

      stageEl.addEventListener('touchend', (e) => {
        e.stopPropagation();
        if (e.touches.length === 1 && lbScale > 1.01) {
          lbMode = 'pan1';
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          startTx = lbTx;
          startTy = lbTy;
        } else if (e.touches.length === 0) {
          lbMode = 'none';
          if (lbScale <= 1.03) resetLbTransform(true);
        }
      }, { passive: true });

      // 桌機滾輪縮放支援
      stageEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.deltaY < 0 ? 1.15 : 0.87;
        lbScale = Math.max(LB_MIN, Math.min(LB_MAX, lbScale * delta));
        applyLbTransform(false);
      }, { passive: false });
    }
    overlay.__resetAndOpen(src, alt);
  };

  function init() {
    try {
      const savedTest = localStorage.getItem(STORAGE_CURRENT_TEST_KEY);
      if (savedTest) {
        currentTestId = savedTest;
        if (testSelect) testSelect.value = savedTest;
      }
      const savedMode = localStorage.getItem(STORAGE_MODE_KEY);
      if (savedMode && ['practice', 'exam', 'mistakes'].includes(savedMode)) {
        currentMode = savedMode;
      }
      const savedFilter = localStorage.getItem(STORAGE_FILTER_KEY);
      if (savedFilter && ['all', 'part5', 'part6', 'part7'].includes(savedFilter)) {
        currentFilter = savedFilter;
      }
    } catch (e) {}

    loadMistakesCount();
    updateToggleButtonsUI();
    setupEventListeners();

    btnModePractice.classList.toggle('active', currentMode === 'practice');
    btnModeExam.classList.toggle('active', currentMode === 'exam');
    btnModeMistakes.classList.toggle('active', currentMode === 'mistakes');
    if (filterBtns && filterBtns.length > 0) {
      filterBtns.forEach(b => b.classList.toggle('active', b.dataset.filter === currentFilter));
    }

    if (currentMode === 'exam') {
      practiceBanner.style.display = 'none';
      examControls.style.display = 'flex';
      loadTest(currentTestId);
    } else if (currentMode === 'mistakes') {
      practiceBanner.style.display = 'none';
      examControls.style.display = 'none';
      loadMistakesMode();
    } else {
      practiceBanner.style.display = 'flex';
      examControls.style.display = 'none';
      loadTest(currentTestId);
    }
  }

  // Determine Question Part (Part 5: 句子填空, Part 6: 段落填空, Part 7: 閱讀理解)
  function getQuestionPart(q) {
    if (!q) return 'part5';
    // Part 5: Question 1-30 (or <= 40 with no range)
    if (q.id <= 30) return 'part5';
    // Part 6: Short passage cloze with range like 31-34, 35-38, etc.
    if (q.id <= 46) {
      if (q.range && String(q.range).trim() !== '') return 'part6';
      if (q.id <= 40) return 'part5';
      return 'part6';
    }
    // Part 7: Reading Comprehension
    return 'part7';
  }

  // Get User-Friendly Part Name
  function getQuestionPartLabel(q) {
    const part = getQuestionPart(q);
    if (part === 'part5') return 'Part 5 句子填空';
    if (part === 'part6') return 'Part 6 段落填空';
    return 'Part 7 閱讀理解';
  }

  // Filter Questions for Practice Mode
  function applyFilter(filterKey) {
    currentRenderedGroupId = null;
    currentFilter = filterKey;
    
    // Update Filter Tab UI
    filterBtns.forEach(b => {
      b.classList.toggle('active', b.dataset.filter === filterKey);
    });

    if (filterKey === 'all') {
      questions = [...rawQuestions];
    } else {
      questions = rawQuestions.filter(q => getQuestionPart(q) === filterKey);
    }

    if (questions.length === 0) {
      showToast('此分類在此試卷中暫無題目，已切換回全部題型');
      currentFilter = 'all';
      filterBtns.forEach(b => b.classList.toggle('active', b.dataset.filter === 'all'));
      questions = [...rawQuestions];
    }

    currentIndex = 0;
    renderPalette();
    renderQuestion(currentIndex);
    saveCurrentState();
  }

  // Load Test Data
  function loadTest(testId) {
    currentRenderedGroupId = null;
    currentTestId = testId;
    if (testSelect && testSelect.value !== testId) {
      testSelect.value = testId;
    }

    if (currentMode === 'mistakes') {
      loadMistakesMode();
      return;
    }

    if (typeof TOEIC_DATA !== 'undefined' && TOEIC_DATA.tests) {
      currentTest = TOEIC_DATA.tests.find(t => t.test_id === testId) || TOEIC_DATA.tests[0];
      rawQuestions = currentTest ? [...currentTest.questions] : [];
    } else {
      rawQuestions = [];
    }

    if (rawQuestions.length === 0) {
      showToast('⚠️ 題庫載入失敗或無題目');
      return;
    }

    // Load saved answers, flags, and index for this test
    loadSavedStateForTest(testId);
    recalculatePracticeStats();

    // Apply active filter (or default to 'all' if in exam mode)
    if (currentMode === 'exam') {
      questions = [...rawQuestions];
    } else {
      if (currentFilter === 'all') {
        questions = [...rawQuestions];
      } else {
        const filtered = rawQuestions.filter(q => getQuestionPart(q) === currentFilter);
        questions = filtered.length > 0 ? filtered : [...rawQuestions];
      }
    }

    if (currentIndex >= questions.length || currentIndex < 0) {
      currentIndex = 0;
    }

    renderPalette();
    renderQuestion(currentIndex);
    saveCurrentState();

    if (currentMode === 'exam') {
      startExamTimer();
    }
  }

  // Render Palette Grid
  function renderPalette() {
    paletteGrid.innerHTML = '';
    totalQuestionsBadge.textContent = questions.length;
    if (totalQuestionsBadgeBottom) totalQuestionsBadgeBottom.textContent = questions.length;

    questions.forEach((q, idx) => {
      const btn = document.createElement('button');
      btn.className = 'palette-btn';
      if (q.group_id) {
        btn.classList.add('is-group-q');
        btn.dataset.group = q.group_id;
      }
      btn.textContent = q.id || (idx + 1);
      btn.dataset.index = idx;

      btn.addEventListener('click', () => {
        currentIndex = idx;
        // On mobile, close drawer after picking a question
        if (window.innerWidth <= 960) {
          paletteSidebar.classList.remove('mobile-open');
        }
        renderQuestion(currentIndex, { scrollToTop: true });
      });

      paletteGrid.appendChild(btn);
    });

    updatePaletteStatus();
  }

  // Update Palette Grid Status Styles
  function updatePaletteStatus() {
    const btns = paletteGrid.querySelectorAll('.palette-btn');
    let answeredCount = 0;

    btns.forEach((btn, idx) => {
      const q = questions[idx];
      btn.className = 'palette-btn';

      if (idx === currentIndex) {
        btn.classList.add('current');
      }

      const ans = userAnswers[q.id];
      if (ans) {
        answeredCount++;
        btn.classList.add('answered');

        if (currentMode === 'practice') {
          if (showAnswerInPractice) {
            if (ans === q.answer) {
              btn.classList.add('practice-correct');
            } else {
              btn.classList.add('practice-wrong');
            }
          }
        }
      }

      if (flaggedQuestions.has(q.id)) {
        btn.classList.add('flagged');
      }
    });

    answeredCountBadge.textContent = answeredCount;
    if (answeredCountBadgeBottom) answeredCountBadgeBottom.textContent = answeredCount;
    if (totalQuestionsBadgeBottom) totalQuestionsBadgeBottom.textContent = questions.length;
    progressStat.textContent = `已答 ${answeredCount} 題`;

    const progressPct = questions.length > 0 ? Math.round(((currentIndex + 1) / questions.length) * 100) : 0;
    progressFill.style.width = `${progressPct}%`;
    progressText.textContent = `Question ${currentIndex + 1} of ${questions.length}`;
  }

  // 切換題目後自動捲動至題目卡片頂部（對齊 Question 卡片位置，減少拖曳）
  function scrollToQuestionCardTop() {
    const targetEl = (questionCard && questionCard.style.display !== 'none')
      ? questionCard
      : (readingGroupStage && readingGroupStage.style.display !== 'none' ? readingGroupStage : null);
    if (!targetEl) return;

    const doScroll = () => {
      const navbar = document.querySelector('.navbar');
      let topOffset = 14;
      if (navbar) {
        const navStyle = window.getComputedStyle(navbar);
        if (navStyle.position === 'sticky' || navStyle.position === 'fixed') {
          topOffset = Math.round(navbar.getBoundingClientRect().height) + 14;
        }
      }
      const rect = targetEl.getBoundingClientRect();
      const targetY = Math.max(0, window.scrollY + rect.top - topOffset);
      window.scrollTo({ top: targetY, behavior: 'smooth' });
    };

    requestAnimationFrame(doScroll);
  }

  // Render Current Question (支援單題與題組同頁連貫閱讀)
  function renderQuestion(index, options = {}) {
    if (index < 0 || index >= questions.length) return;
    currentIndex = index;
    saveCurrentState();
    const q = questions[index];
    const shouldScrollToCard = Boolean(options && options.scrollToTop);
    let handledOwnScroll = false;

    // Card Header Info
    cardQNum.textContent = `Question ${q.id}`;
    cardQPart.textContent = getQuestionPartLabel(q);

    // Flag Button Status
    if (flaggedQuestions.has(q.id)) {
      btnFlag.classList.add('flagged');
    } else {
      btnFlag.classList.remove('flagged');
    }

    // 檢查是否為題組題 (Reading Group)
    if (q.type === 'group' && q.passages && q.passages.length > 0) {
      if (questionCard) questionCard.style.display = 'none';
      if (feedbackCard) feedbackCard.style.display = 'none';
      if (stageNavBottom) stageNavBottom.style.display = 'none';
      if (readingGroupStage) {
        readingGroupStage.classList.add('is-visible');
        readingGroupStage.style.display = 'grid';
        if (currentRenderedGroupId === q.group_id) {
          // 核心優化：同一個文章的題組已在頁面上，絕不銷毀重繪，只平滑聚焦當前子題！
          updateReadingGroupSubQActive(q);
          handledOwnScroll = true;
        } else {
          currentRenderedGroupId = q.group_id;
          renderReadingGroupStage(q);
        }
      }
    } else {
      currentRenderedGroupId = null;
      if (readingGroupStage) {
        readingGroupStage.classList.remove('is-visible');
        readingGroupStage.style.display = 'none';
        readingGroupStage.innerHTML = '';
      }
      if (questionCard) questionCard.style.display = 'block';
      renderSingleQuestionStage(q);
    }

    // Navigation Buttons State (同步上方與解釋區塊下方兩組切換按鈕)
    const isFirst = (index === 0);
    const isLast = (index === questions.length - 1);
    btnPrevQ.disabled = isFirst;
    btnNextQ.disabled = isLast;
    if (btnPrevQBottom) btnPrevQBottom.disabled = isFirst;
    if (btnNextQBottom) btnNextQBottom.disabled = isLast;

    updatePaletteStatus();

    if (shouldScrollToCard && !handledOwnScroll) {
      scrollToQuestionCardTop();
    }
  }

  // 渲染單題視窗
  function renderSingleQuestionStage(q) {
    const chosen = userAnswers[q.id];
    let promptHtml = escapeHtml(q.question);
    const blankRegex = /_{3,}|＿＿＿+/g;

    if (blankRegex.test(promptHtml)) {
      promptHtml = promptHtml.replace(blankRegex, () => {
        if (chosen && q.options[chosen]) {
          return `<span class="blank-slot filled" id="blankSlot">${escapeHtml(q.options[chosen])}</span>`;
        } else {
          return `<span class="blank-slot" id="blankSlot">＿＿＿＿＿＿</span>`;
        }
      });
    }
    questionPrompt.innerHTML = promptHtml;

    // 題目中文翻譯（位於英文題目正下方）
    let inlineTransEl = document.getElementById('singleInlineQTrans');
    const qZhSingle = (q.explanation && (q.explanation.question_zh || q.explanation.context_translation)) || '';
    if (currentMode === 'practice' && showQuestionTrans && qZhSingle) {
      if (!inlineTransEl) {
        inlineTransEl = document.createElement('div');
        inlineTransEl.id = 'singleInlineQTrans';
        inlineTransEl.className = 'inline-q-trans-box';
        questionPrompt.parentNode.insertBefore(inlineTransEl, questionPrompt.nextSibling);
      }
      inlineTransEl.innerHTML = `<span class="inline-q-trans-badge">🌐 中文翻譯</span><span class="inline-q-trans-text">${escapeHtml(qZhSingle)}</span>`;
      inlineTransEl.style.display = 'flex';
    } else if (inlineTransEl) {
      inlineTransEl.style.display = 'none';
    }

    optionsContainer.innerHTML = '';
    const optionKeys = ['A', 'B', 'C', 'D'];

    optionKeys.forEach(optKey => {
      const optVal = q.options[optKey];
      if (!optVal && optVal !== '') return;

      const btn = document.createElement('button');
      btn.className = 'opt-btn';
      btn.dataset.opt = optKey;

      if (chosen === optKey) {
        btn.classList.add('selected');
      }

      let badgeHtml = '';
      if (currentMode === 'practice' && showAnswerInPractice && chosen) {
        if (optKey === q.answer) {
          btn.classList.add('correct-choice');
          badgeHtml = `<span class="ans-mark-badge correct">✓ 正解</span>`;
        } else if (chosen === optKey) {
          btn.classList.add('wrong-choice');
          badgeHtml = `<span class="ans-mark-badge wrong">✕ 你的選擇</span>`;
        }
      }

      const optZh = (currentMode === 'practice' && showQuestionTrans && q.explanation && q.explanation.options_zh)
        ? (q.explanation.options_zh[optKey] || '')
        : '';

      btn.innerHTML = `
        <span class="opt-badge">${optKey}</span>
        <span class="opt-content-col">
          <span class="opt-text">${escapeHtml(optVal)}</span>
          ${optZh ? `<span class="opt-zh-inline">${escapeHtml(optZh)}</span>` : ''}
        </span>
        ${badgeHtml}
      `;

      btn.addEventListener('click', () => {
        selectOption(q, optKey);
      });

      optionsContainer.appendChild(btn);
    });

    // Feedback Card (Practice Mode — 必須先填寫作答後才顯示答案與題目解析，避免提前爆雷)
    if (currentMode === 'practice' && Boolean(chosen)) {
      const isAnswered = Boolean(chosen);
      const isCorrect = (chosen === q.answer);
      feedbackCard.style.display = 'block';
      if (feedbackHeader) {
        feedbackHeader.className = `feedback-header ${isAnswered ? (isCorrect ? 'correct' : 'wrong') : ''}`;
      }

      if (showAnswerInPractice) {
        if (isAnswered) {
          feedbackStatus.textContent = isCorrect ? '🎉 作答正確！' : '❌ 作答錯誤！';
          feedbackCorrectOpt.innerHTML = `(${q.answer}) ${escapeHtml(q.options[q.answer] || '')}`;
        } else {
          feedbackStatus.textContent = '💡 參考正解';
          feedbackCorrectOpt.innerHTML = `(${q.answer}) ${escapeHtml(q.options[q.answer] || '')}`;
        }
      } else {
        feedbackStatus.textContent = isAnswered ? '📝 已完成作答' : '🔒 答案已隱藏';
        feedbackCorrectOpt.innerHTML = `已隱藏答案 <button class="btn-peek-ans" id="btnPeekAns">點擊揭曉</button>`;
        setTimeout(() => {
          const btnPeek = document.getElementById('btnPeekAns');
          if (btnPeek) {
            btnPeek.onclick = (e) => {
              e.stopPropagation();
              feedbackStatus.textContent = isAnswered ? (isCorrect ? '🎉 作答正確！' : '❌ 作答錯誤！') : '💡 正確解答';
              feedbackCorrectOpt.innerHTML = `(${q.answer}) ${escapeHtml(q.options[q.answer] || '')}`;
              const optBtns = optionsContainer.querySelectorAll('.opt-btn');
              optBtns.forEach(b => {
                if (b.dataset.opt === q.answer) b.classList.add('correct-choice');
                else if (b.dataset.opt === chosen) b.classList.add('wrong-choice');
              });
            };
          }
        }, 0);
      }

      if (showExplainInPractice) {
        feedbackNotes.style.display = 'block';
        feedbackNotes.innerHTML = generateMentorCard(q, isCorrect, isAnswered);
      } else {
        feedbackNotes.style.display = 'none';
        feedbackNotes.innerHTML = '';
      }
      if (stageNavBottom) stageNavBottom.style.display = 'flex';
    } else {
      feedbackCard.style.display = 'none';
      if (stageNavBottom) stageNavBottom.style.display = 'none';
    }
  }

  // 切換當前顯示的子題卡片與上下標籤高亮（不重繪文章區，零閃爍）
  function updateReadingGroupSubQActive(currentQ, shouldScroll = true) {
    if (!readingGroupStage || !currentQ) return;
    const cards = readingGroupStage.querySelectorAll('.subquestion-card');
    cards.forEach(card => {
      const isTarget = (card.id === `subqCard_${currentQ.id}`);
      card.classList.toggle('active-subq', isTarget);
    });

    const tabBtns = readingGroupStage.querySelectorAll('.subq-tab-btn');
    tabBtns.forEach(btn => {
      const btnQId = parseInt(btn.dataset.subqid, 10);
      const isTarget = (btnQId === currentQ.id);
      btn.classList.toggle('active', isTarget);
      btn.setAttribute('aria-selected', isTarget ? 'true' : 'false');

      // 同步更新各標籤的作答狀態小圓點
      const dot = btn.querySelector('.subq-tab-dot');
      if (dot) {
        const subQ = questions.find(item => item.id === btnQId);
        const chosen = userAnswers[btnQId];
        dot.className = 'subq-tab-dot';
        if (chosen && subQ) {
          if (currentMode === 'practice' && showAnswerInPractice) {
            dot.classList.add(chosen === subQ.answer ? 'correct' : 'wrong');
          } else {
            dot.classList.add('answered');
          }
        }
      }
    });

    if (!shouldScroll) return;

    // 切換閱讀題目後自動重置題目獨立捲動區塊至頂部（不影響上方文章捲動位置）
    const scrollToQuestionFocus = () => {
      const subqPane = readingGroupStage.querySelector('.subquestions-pane');
      if (subqPane) {
        subqPane.scrollTo({ top: 0, behavior: 'smooth' });
      }

      const activeCard = document.getElementById(`subqCard_${currentQ.id}`);
      if (!activeCard) return;

      activeCard.scrollTop = 0;
      activeCard.querySelectorAll('.subq-layout-row, .subq-left-panel, .subq-right-panel').forEach(el => {
        el.scrollTop = 0;
      });

      const isSplitScrollMobile = window.innerWidth <= 1100;
      if (isSplitScrollMobile) {
        // 手機／平板雙獨立捲動模式：確保閱讀題組容器對齊視窗頂部，讓上下雙區塊完整入鏡
        const stageRect = readingGroupStage.getBoundingClientRect();
        if (stageRect.top < 0 || stageRect.top > 120) {
          scrollToQuestionCardTop();
        }
      } else {
        const rect = activeCard.getBoundingClientRect();
        if (rect.top < 92) {
          window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - 92), behavior: 'smooth' });
        }
      }
    };

    scrollToQuestionFocus();
    requestAnimationFrame(scrollToQuestionFocus);
  }

  // 建立題組子題切換標籤列 HTML（放置於文章下方與題目下方）
  function renderSubqTabsBarHtml(groupQuestions, activeQId, placement) {
    if (!groupQuestions || groupQuestions.length <= 1) return '';
    let tabsHtml = `<div class="subq-tabs-bar subq-tabs-${placement}" role="tablist" aria-label="題組題目切換">`;
    tabsHtml += `<span class="subq-tabs-label">切換題目：</span><div class="subq-tabs-pills">`;
    groupQuestions.forEach(subQ => {
      const isTarget = (subQ.id === activeQId);
      const chosen = userAnswers[subQ.id];
      let dotClass = 'subq-tab-dot';
      if (chosen) {
        if (currentMode === 'practice' && showAnswerInPractice) {
          dotClass += (chosen === subQ.answer) ? ' correct' : ' wrong';
        } else {
          dotClass += ' answered';
        }
      }
      tabsHtml += `
        <button type="button" role="tab" aria-selected="${isTarget ? 'true' : 'false'}"
          class="subq-tab-btn ${isTarget ? 'active' : ''}" data-subqid="${subQ.id}">
          <span class="${dotClass}"></span>
          <span>第 ${subQ.id} 題</span>
        </button>
      `;
    });
    tabsHtml += `</div></div>`;
    return tabsHtml;
  }

  // 渲染小題選項按鈕 HTML（支援正解與錯題反饋標籤）
  function renderSubqOptionsHtml(subQ) {
    const chosen = userAnswers[subQ.id];
    const optionKeys = ['A', 'B', 'C', 'D'];
    let html = '';

    optionKeys.forEach(optKey => {
      const optVal = subQ.options[optKey];
      if (!optVal && optVal !== '') return;

      let optClass = 'opt-btn';
      let badgeHtml = '';

      if (chosen === optKey) {
        optClass += ' selected';
      }

      if (currentMode === 'practice' && showAnswerInPractice && chosen) {
        if (optKey === subQ.answer) {
          optClass += ' correct-choice';
          badgeHtml = `<span class="ans-mark-badge correct">✓ 正解</span>`;
        } else if (chosen === optKey) {
          optClass += ' wrong-choice';
          badgeHtml = `<span class="ans-mark-badge wrong">✕ 你的選擇</span>`;
        }
      }

      const optZh = (currentMode === 'practice' && showQuestionTrans && subQ.explanation && subQ.explanation.options_zh)
        ? (subQ.explanation.options_zh[optKey] || '')
        : '';

      html += `
        <button class="${optClass}" data-subqid="${subQ.id}" data-opt="${optKey}" type="button">
          <span class="opt-badge">${optKey}</span>
          <span class="opt-content-col">
            <span class="opt-text">${escapeHtml(optVal)}</span>
            ${optZh ? `<span class="opt-zh-inline">${escapeHtml(optZh)}</span>` : ''}
          </span>
          ${badgeHtml}
        </button>
      `;
    });

    return html;
  }

  // 渲染小題答案與錯題反饋條
  function renderSubqAnsBarHtml(subQ) {
    if (currentMode !== 'practice' || !showAnswerInPractice) {
      return '';
    }

    const chosen = userAnswers[subQ.id];
    const ansVal = subQ.options[subQ.answer] || '';

    if (chosen) {
      const isCorrect = (chosen === subQ.answer);
      if (isCorrect) {
        return `
          <div class="subq-ans-bar correct">
            <span class="ans-bar-icon">🎉</span>
            <div class="ans-bar-text">
              <strong>作答正確！</strong> 正解：<strong>(${subQ.answer}) ${escapeHtml(ansVal)}</strong>
            </div>
          </div>
        `;
      } else {
        const chosenVal = subQ.options[chosen] || '';
        return `
          <div class="subq-ans-bar wrong">
            <span class="ans-bar-icon">❌</span>
            <div class="ans-bar-text">
              <strong>作答錯誤！</strong> 你的選擇：<span class="ans-bar-user">(${chosen}) ${escapeHtml(chosenVal)}</span> ｜ 正確解答：<span class="ans-bar-correct">(${subQ.answer}) ${escapeHtml(ansVal)}</span>
            </div>
          </div>
        `;
      }
    } else {
      // 未作答前先遮蓋答案，不提前透露正解
      return '';
    }
  }

  // 渲染小題右手側解析內容 (放置於題目右手側位置解釋每一個題目)
  function renderSubqExplanation(subQ) {
    const chosen = userAnswers[subQ.id];
    const isAnswered = Boolean(chosen);
    const isCorrect = (chosen === subQ.answer);

    let statusBadgeHtml = '';
    if (isAnswered) {
      if (isCorrect) {
        statusBadgeHtml = `<span class="explain-status-badge correct">🎉 作答正確</span>`;
      } else {
        statusBadgeHtml = `<span class="explain-status-badge wrong">❌ 答錯檢討</span>`;
      }
    } else {
      statusBadgeHtml = `<span class="explain-status-badge hint">📖 核心考點提示</span>`;
    }

    const expBody = generateMentorCard(subQ, isCorrect, isAnswered);

    return `
      <div class="subq-explain-inner">
        <div class="subq-explain-header">
          <div class="subq-explain-title">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
            <span>Question ${subQ.id} 題目解析</span>
          </div>
          ${statusBadgeHtml}
        </div>
        <div class="subq-explain-body">
          ${expBody}
        </div>
      </div>
    `;
  }

  // 渲染小題題幹 HTML（將當前題號的 __(N)__ 高亮或即時填入所選單字，加快辨識）
  function renderSubqPromptHtml(subQ) {
    let promptHtml = escapeHtml(subQ.question || '');
    const chosen = userAnswers[subQ.id];
    const targetBlank = `__\\(${subQ.id}\\)__`;
    const targetRegex = new RegExp(targetBlank, 'g');
    if (targetRegex.test(promptHtml)) {
      const optVal = (chosen && subQ.options && subQ.options[chosen]) ? subQ.options[chosen] : '';
      // 僅單字／片語選項才直接填入空格內；整句插入題維持高亮題號空格
      const isShortWord = optVal && !/[\.\?\!]$/.test(optVal.trim());
      promptHtml = promptHtml.replace(targetRegex, () => {
        if (isShortWord) {
          return `<span class="blank-slot filled">${escapeHtml(optVal)}</span>`;
        }
        return `<span class="blank-slot">__(${subQ.id})__</span>`;
      });
    }
    return promptHtml;
  }

  // 局部即時更新小題作答狀態與右手側解析（不刷新整頁）
  function updateSingleSubQCardInDOM(subQ) {
    const cardEl = document.getElementById(`subqCard_${subQ.id}`);
    if (!cardEl) return;

    // 0. 同步更新小題題幹中的空格填入狀態
    const promptEl = document.getElementById(`subqPrompt_${subQ.id}`);
    if (promptEl) {
      promptEl.innerHTML = renderSubqPromptHtml(subQ);
    }

    // 1. 更新選項按鈕
    const optContainer = document.getElementById(`subqOptions_${subQ.id}`);
    if (optContainer) {
      optContainer.innerHTML = renderSubqOptionsHtml(subQ);
    }

    // 2. 更新答案與錯題反饋條
    const ansBarWrapper = document.getElementById(`subqAnsBar_${subQ.id}`);
    if (ansBarWrapper) {
      ansBarWrapper.innerHTML = renderSubqAnsBarHtml(subQ);
    }

    // 3. 更新右手側題目解析欄位（須先填寫答案後才展開顯示）
    const isAnsweredSubQ = Boolean(userAnswers[subQ.id]);
    const showExplain = (currentMode === 'practice' && showExplainInPractice && isAnsweredSubQ);
    const explainPanel = document.getElementById(`subqExplainPanel_${subQ.id}`);
    const layoutRow = document.getElementById(`subqLayoutRow_${subQ.id}`);

    if (layoutRow) {
      layoutRow.classList.toggle('with-explain', showExplain);
    }

    if (explainPanel) {
      if (showExplain) {
        explainPanel.style.display = 'block';
        explainPanel.innerHTML = renderSubqExplanation(subQ);
      } else {
        explainPanel.style.display = 'none';
        explainPanel.innerHTML = '';
      }
    }
  }

  // 渲染題組連貫同頁視窗 (Reading Group Stage)
  function renderReadingGroupStage(currentQ) {
    if (!readingGroupStage) return;

    // 取得同一題組的所有小題
    const groupQuestions = questions.filter(item => item.group_id === currentQ.group_id);

    // 1. 組裝左側文章面板 (Passage Pane)
    let passageHtml = `
      <div class="passage-pane">
        <div class="passage-header-badge">
          📌 ${escapeHtml(currentQ.group_range || '閱讀理解題組')} · ${escapeHtml(currentQ.group_part || 'Part 7 閱讀理解')}
        </div>
    `;

    currentQ.passages.forEach(p => {
      passageHtml += `
        <div class="passage-item-box">
          <h2 class="passage-title-main">${escapeHtml(p.title || '閱讀文章')}</h2>
      `;

      if (p.type === 'chat' && p.messages) {
        passageHtml += `<div class="chat-room-container">`;
        p.messages.forEach(msg => {
          passageHtml += `
            <div class="chat-bubble-item">
              <div class="chat-meta">
                <span class="chat-sender">${escapeHtml(msg.sender)}</span>
                <span class="chat-time">${escapeHtml(msg.time)}</span>
              </div>
              <div class="chat-msg">${escapeHtml(msg.text)}</div>
            </div>
          `;
        });
        passageHtml += `</div>`;
      } else if (p.type === 'recipe') {
        passageHtml += `
          <div class="recipe-box">
            <div class="section-label">🥣 食材清單 (Ingredients)</div>
            <ul class="ingredient-list">
              ${(p.ingredients || []).map(ing => `<li>${escapeHtml(ing)}</li>`).join('')}
            </ul>
            <div class="section-label">👨‍🍳 烘焙步驟 (Directions)</div>
            <ol class="instruction-list">
              ${(p.instructions || []).map(ins => `<li>${escapeHtml(ins)}</li>`).join('')}
            </ol>
            ${p.nutrition ? `<div style="font-size:12.5px;color:#94a3b8;margin-top:10px;">📊 營養標示：${escapeHtml(p.nutrition)}</div>` : ''}
          </div>
        `;
      } else if (p.type === 'form') {
        passageHtml += `
          <div class="form-box">
            ${p.order_number ? `<div style="font-weight:700;color:var(--gold);margin-bottom:8px;">訂單編號：${escapeHtml(p.order_number)}</div>` : ''}
            ${p.customer ? `
              <div style="font-size:13.5px;color:#cbd5e1;margin-bottom:12px;padding:8px;background:rgba(255,255,255,0.04);border-radius:8px;">
                <strong>顧客姓名：</strong>${escapeHtml(p.customer.name || '')} | <strong>Email：</strong>${escapeHtml(p.customer.email || '')}
              </div>
            ` : ''}
            ${p.flavors ? `
              <div class="section-label">📋 訂購品項與數量</div>
              <ul class="ingredient-list">
                ${p.flavors.map(f => `<li><strong>${escapeHtml(f.flavor)}:</strong> ${f.qty} 顆</li>`).join('')}
              </ul>
            ` : ''}
            ${p.sections ? `
              <div class="evaluation-sections">
                ${p.sections.map(sec => `
                  <div style="margin-bottom:12px;padding:10px;background:rgba(255,255,255,0.03);border-radius:8px;">
                    <div style="font-weight:700;color:#93c5fd;">${escapeHtml(sec.q)}</div>
                    <div style="font-size:13.5px;color:#e2e8f0;margin-top:4px;">${escapeHtml(sec.why || sec.answer || '')}</div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
            ${p.requirement ? `<div style="font-size:13px;color:#f59e0b;margin-bottom:6px;">⚠️ <strong>起訂限制：</strong>${escapeHtml(p.requirement)}</div>` : ''}
            ${p.special_details ? `<div style="font-size:13px;color:#60a5fa;margin-bottom:6px;">📝 <strong>特殊備註：</strong>${escapeHtml(p.special_details)}</div>` : ''}
            ${p.note ? `<div style="font-size:12px;color:#ef4444;margin-top:8px;">📌 <strong>取消政策：</strong>${escapeHtml(p.note)}</div>` : ''}
          </div>
        `;
      } else if (p.type === 'image' && p.src) {
        const hasSelectableText = !!(p.text_content && p.text_content.trim());
        passageHtml += `
          <div class="passage-image-wrap">
            <img class="passage-image-img" src="${escapeHtml(p.src)}" alt="${escapeHtml(p.title || 'Part 7 試題文章')}" loading="eager" onclick="window.__openPassageLightbox && window.__openPassageLightbox(this.src, this.alt)" />
            <div class="passage-image-footer">
              <span class="passage-image-hint">🔍 點擊圖片可全螢幕放大</span>
              ${hasSelectableText ? `
                <button type="button" class="btn-inline-passage-text ${showPassageText ? 'active' : ''}">
                  📄 內文文字：${showPassageText ? '已開啟（可選取翻譯）' : '點此展開選取'}
                </button>
              ` : ''}
            </div>
          </div>
          ${hasSelectableText && showPassageText ? `
            <div class="passage-selectable-text-box">
              <div class="passage-selectable-header">📄 閱讀理解內文（長按或拖曳文字即可選取翻譯）</div>
              <div class="passage-selectable-body">${escapeHtml(p.text_content)}</div>
            </div>
          ` : ''}
        `;
      } else {
        const hasParaZh = (currentMode === 'practice' && showQuestionTrans && Array.isArray(p.paragraphs_zh) && p.paragraphs_zh.length > 0);
        if (hasParaZh) {
          const enParas = String(p.content || '')
            .split(/(?:\r?\n){2,}/)
            .map(s => s.trim())
            .filter(Boolean);
          const blocksHtml = enParas.map((enText, idx) => {
            const zhText = p.paragraphs_zh[idx] || '';
            return `
              <div class="passage-para-block">
                <div class="passage-para-en">${escapeHtml(enText)}</div>
                ${zhText ? `<div class="passage-para-zh"><span class="passage-para-zh-tag">譯</span><span>${escapeHtml(zhText)}</span></div>` : ''}
              </div>
            `;
          }).join('');
          passageHtml += `<div class="passage-text-content passage-bilingual-list">${blocksHtml}</div>`;
        } else {
          passageHtml += `
            <div class="passage-text-content">${escapeHtml(p.content || '')}</div>
          `;
        }
      }

      passageHtml += `</div>`;
    });

    passageHtml += `</div>`; // 結束 passage-pane

    // 2. 組裝題目面板（單題顯示＋文章下方與題目下方雙標籤列切換）
    const topTabsHtml = renderSubqTabsBarHtml(groupQuestions, currentQ.id, 'after-passage');
    const bottomTabsHtml = renderSubqTabsBarHtml(groupQuestions, currentQ.id, 'after-question');
    let subqHtml = `<div class="subquestions-pane subquestions-tabbed">${topTabsHtml}`;

    groupQuestions.forEach(subQ => {
      const isCurrentActive = (subQ.id === currentQ.id);
      const isAnsweredSubQ = Boolean(userAnswers[subQ.id]);
      const showExplain = (currentMode === 'practice' && showExplainInPractice && isAnsweredSubQ);

      subqHtml += `
        <div class="subquestion-card ${isCurrentActive ? 'active-subq' : ''}" id="subqCard_${subQ.id}">
          <div class="subq-layout-row ${showExplain ? 'with-explain' : ''}" id="subqLayoutRow_${subQ.id}">
            <!-- 左側欄位：題目與選項區 -->
            <div class="subq-left-panel">
              <div class="subq-header">
                <span class="subq-num-badge">Question ${subQ.id}</span>
                <button class="btn-flag ${flaggedQuestions.has(subQ.id) ? 'flagged' : ''}" data-subqid="${subQ.id}" title="標記稍後檢查" type="button">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  <span>${flaggedQuestions.has(subQ.id) ? '已標記' : '標記'}</span>
                </button>
              </div>

              <div class="subq-prompt" id="subqPrompt_${subQ.id}">${renderSubqPromptHtml(subQ)}</div>
              ${(currentMode === 'practice' && showQuestionTrans && subQ.explanation && (subQ.explanation.question_zh || subQ.explanation.context_translation)) ? `
                <div class="inline-q-trans-box">
                  <span class="inline-q-trans-badge">🌐 中文翻譯</span>
                  <span class="inline-q-trans-text">${escapeHtml(subQ.explanation.question_zh || subQ.explanation.context_translation)}</span>
                </div>
              ` : ''}

              <div class="subq-options" id="subqOptions_${subQ.id}">
                ${renderSubqOptionsHtml(subQ)}
              </div>

              <div class="subq-ans-bar-wrapper" id="subqAnsBar_${subQ.id}">
                ${renderSubqAnsBarHtml(subQ)}
              </div>
            </div>

            <!-- 右手側欄位：題目解釋區 (放置於題目右手側位置解釋每一個題目) -->
            <div class="subq-right-panel" id="subqExplainPanel_${subQ.id}" style="${showExplain ? '' : 'display: none;'}">
              ${showExplain ? renderSubqExplanation(subQ) : ''}
            </div>
          </div>
        </div>
      `;
    });

    subqHtml += `${bottomTabsHtml}</div>`; // 結束 subquestions-pane

    readingGroupStage.innerHTML = passageHtml + subqHtml;

    // 聚焦捲動至當前子題
    updateReadingGroupSubQActive(currentQ);
  }


  // Handle Option Click
  function selectOption(q, optKey) {
    userAnswers[q.id] = optKey;

    if (currentMode === 'practice') {
      const isCorrect = (optKey === q.answer);
      if (!isCorrect) {
        saveMistake(q);
      }
      recalculatePracticeStats();
    }

    saveCurrentState();

    // 核心優化：若當前正在題組舞台內，局部更新該子題，保持同文章頁面穩定不跳頁！
    if (q.type === 'group' && currentRenderedGroupId === q.group_id) {
      updateSingleSubQCardInDOM(q);
      updatePaletteStatus();
    } else {
      renderQuestion(currentIndex);
      updatePaletteStatus();
    }
  }

  // Clear current test answers & reset progress
  function clearCurrentTestAnswers() {
    const testTitle = currentTest ? currentTest.title : currentTestId;
    if (!confirm(`確定要清除【${testTitle}】的所有作答紀錄並重新練習嗎？`)) {
      return;
    }

    const storageKey = (currentMode === 'mistakes') ? 'mistakes' : currentTestId;
    userAnswers = {};
    flaggedQuestions.clear();
    currentIndex = 0;
    try {
      localStorage.removeItem(STORAGE_ANSWERS_PREFIX + storageKey);
      localStorage.removeItem(STORAGE_FLAGS_PREFIX + storageKey);
      localStorage.removeItem(STORAGE_INDEX_PREFIX + storageKey);
    } catch (e) {}

    recalculatePracticeStats();
    renderPalette();
    renderQuestion(0);
    showToast(`🧹 已清除【${testTitle}】的作答紀錄！`);
  }

  // Update Practice Stats Banner
  function updatePracticeStats() {
    practiceCorrectEl.textContent = practiceStats.correct;
    practiceWrongEl.textContent = practiceStats.wrong;
    const total = practiceStats.correct + practiceStats.wrong;
    const rate = total > 0 ? Math.round((practiceStats.correct / total) * 100) : 0;
    practiceRateEl.textContent = `${rate}%`;
  }

  // Save Mistake to LocalStorage
  function saveMistake(q) {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_MISTAKES_KEY) || '[]');
      if (!stored.some(item => item.id === q.id && item.testId === currentTestId)) {
        stored.push({
          testId: currentTestId,
          id: q.id,
          question: q.question,
          options: q.options,
          answer: q.answer
        });
        localStorage.setItem(STORAGE_MISTAKES_KEY, JSON.stringify(stored));
        loadMistakesCount();
      }
    } catch (e) {
      console.error(e);
    }
  }

  // Load Mistakes Count Badge
  function loadMistakesCount() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_MISTAKES_KEY) || '[]');
      mistakesCountEl.textContent = stored.length;
    } catch (e) {
      mistakesCountEl.textContent = '0';
    }
  }

  // Load Mistakes Mode
  function loadMistakesMode() {
    currentRenderedGroupId = null;
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_MISTAKES_KEY) || '[]');
      rawQuestions = [...stored];
      questions = [...stored];
      if (questions.length === 0) {
        showToast('🎉 太棒了！目前沒有任何錯題記錄！');
        switchMode('practice');
        return;
      }
      loadSavedStateForTest('mistakes');
      if (currentIndex >= questions.length || currentIndex < 0) {
        currentIndex = 0;
      }
      renderPalette();
      renderQuestion(currentIndex);
    } catch (e) {
      showToast('讀取錯題記錄失敗');
    }
  }

  // Switch Modes (Practice / Exam / Mistakes)
  function switchMode(newMode) {
    currentRenderedGroupId = null;
    currentMode = newMode;
    btnModePractice.classList.toggle('active', currentMode === 'practice');
    btnModeExam.classList.toggle('active', currentMode === 'exam');
    btnModeMistakes.classList.toggle('active', currentMode === 'mistakes');

    saveCurrentState();

    if (currentMode === 'exam') {
      practiceBanner.style.display = 'none';
      examControls.style.display = 'flex';
      startExamTimer();
    } else if (currentMode === 'practice') {
      practiceBanner.style.display = 'flex';
      examControls.style.display = 'none';
      stopExamTimer();
    } else if (currentMode === 'mistakes') {
      practiceBanner.style.display = 'none';
      examControls.style.display = 'none';
      stopExamTimer();
      loadMistakesMode();
      return;
    }

    loadTest(currentTestId);
  }

  // Exam Timer Functions
  function startExamTimer() {
    stopExamTimer();
    examTimeLeft = examDuration;
    updateTimerDisplay();

    examTimerInterval = setInterval(() => {
      examTimeLeft--;
      updateTimerDisplay();

      if (examTimeLeft <= 300) {
        // Less than 5 mins
        document.getElementById('examTimer').classList.add('urgent');
      }

      if (examTimeLeft <= 0) {
        stopExamTimer();
        showToast('⏰ 考試時間結束，自動交卷！');
        submitExam();
      }
    }, 1000);
  }

  function stopExamTimer() {
    if (examTimerInterval) {
      clearInterval(examTimerInterval);
      examTimerInterval = null;
    }
    const timerBox = document.getElementById('examTimer');
    if (timerBox) timerBox.classList.remove('urgent');
  }

  function updateTimerDisplay() {
    const mins = Math.floor(examTimeLeft / 60);
    const secs = examTimeLeft % 60;
    timerDisplay.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // Submit Exam & Score Calculation
  function submitExam() {
    stopExamTimer();
    let correctCount = 0;
    let wrongCount = 0;
    let unansCount = 0;

    questions.forEach(q => {
      const userAns = userAnswers[q.id];
      if (!userAns) {
        unansCount++;
      } else if (userAns === q.answer) {
        correctCount++;
      } else {
        wrongCount++;
        saveMistake(q);
      }
    });

    const total = questions.length;
    const accuracy = total > 0 ? (correctCount / total) : 0;

    // TOEIC Reading Score Mapping (5 ~ 495)
    // Formula: baseline + curved accuracy score
    let toeicScaledScore = 5;
    if (correctCount > 0) {
      toeicScaledScore = Math.round(50 + (accuracy * 445) / 5) * 5;
      toeicScaledScore = Math.min(495, Math.max(5, toeicScaledScore));
    }

    modalTestName.textContent = currentTest ? currentTest.title : '多益全真測驗';
    modalScore.textContent = toeicScaledScore;
    resCorrectCount.textContent = correctCount;
    resWrongCount.textContent = wrongCount;
    resUnansweredCount.textContent = unansCount;
    resAccuracy.textContent = `${(accuracy * 100).toFixed(1)}%`;

    resultModal.style.display = 'flex';
  }

  // Toast Notification
  function showToast(msg) {
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => {
      toast.classList.remove('show');
    }, 2800);
  }

  // Event Listeners
  function setupEventListeners() {
    // Test Selector
    testSelect.addEventListener('change', (e) => {
      loadTest(e.target.value);
    });

    // Mode Buttons
    btnModePractice.addEventListener('click', () => switchMode('practice'));
    btnModeExam.addEventListener('click', () => switchMode('exam'));
    btnModeMistakes.addEventListener('click', () => switchMode('mistakes'));

    // Prev / Next (上方與解釋區塊下方兩組切換按鈕共用同一套邏輯，並自動定位至題目卡片頂部)
    const goPrevQuestion = () => {
      if (currentIndex > 0) {
        currentIndex--;
        renderQuestion(currentIndex, { scrollToTop: true });
      }
    };
    const goNextQuestion = () => {
      if (currentIndex < questions.length - 1) {
        currentIndex++;
        renderQuestion(currentIndex, { scrollToTop: true });
      }
    };

    btnPrevQ.addEventListener('click', goPrevQuestion);
    btnNextQ.addEventListener('click', goNextQuestion);
    if (btnPrevQBottom) btnPrevQBottom.addEventListener('click', goPrevQuestion);
    if (btnNextQBottom) btnNextQBottom.addEventListener('click', goNextQuestion);

    // Keyboard Shortcuts (Arrow keys & A/B/C/D)
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

      if (e.key === 'ArrowLeft') {
        goPrevQuestion();
      } else if (e.key === 'ArrowRight') {
        goNextQuestion();
      } else if (['a', 'b', 'c', 'd', 'A', 'B', 'C', 'D'].includes(e.key)) {
        const optKey = e.key.toUpperCase();
        if (questions[currentIndex]) {
          selectOption(questions[currentIndex], optKey);
        }
      }
    });

    // Flag Button
    btnFlag.addEventListener('click', () => {
      const q = questions[currentIndex];
      if (!q) return;

      if (flaggedQuestions.has(q.id)) {
        flaggedQuestions.delete(q.id);
        btnFlag.classList.remove('flagged');
        showToast(`已取消標記第 ${q.id} 題`);
      } else {
        flaggedQuestions.add(q.id);
        btnFlag.classList.add('flagged');
        showToast(`🚩 已標記第 ${q.id} 題稍後檢查`);
      }
      saveCurrentState();
      updatePaletteStatus();
    });

    // Drawer Toggle (Mobile)
    const openDrawer = () => {
      paletteSidebar.classList.add('mobile-open');
    };
    btnOpenDrawer.addEventListener('click', openDrawer);
    if (btnOpenDrawerBottom) btnOpenDrawerBottom.addEventListener('click', openDrawer);

    btnCloseDrawer.addEventListener('click', () => {
      paletteSidebar.classList.remove('mobile-open');
    });

    // Submit Exam Button
    btnSubmitExam.addEventListener('click', () => {
      const answeredCount = Object.keys(userAnswers).length;
      const unansCount = questions.length - answeredCount;

      if (unansCount > 0) {
        if (confirm(`您還有 ${unansCount} 題尚未作答，確定要立即交卷計分嗎？`)) {
          submitExam();
        }
      } else {
        submitExam();
      }
    });

    // Modal Action Buttons
    btnCloseModal.addEventListener('click', () => {
      resultModal.style.display = 'none';
    });

    btnRetakeTest.addEventListener('click', () => {
      resultModal.style.display = 'none';
      const storageKey = (currentMode === 'mistakes') ? 'mistakes' : currentTestId;
      userAnswers = {};
      flaggedQuestions.clear();
      currentIndex = 0;
      try {
        localStorage.removeItem(STORAGE_ANSWERS_PREFIX + storageKey);
        localStorage.removeItem(STORAGE_FLAGS_PREFIX + storageKey);
        localStorage.removeItem(STORAGE_INDEX_PREFIX + storageKey);
      } catch (e) {}
      recalculatePracticeStats();
      if (currentMode === 'exam') startExamTimer();
      renderPalette();
      renderQuestion(0);
    });

    btnReviewMistakes.addEventListener('click', () => {
      resultModal.style.display = 'none';
      switchMode('mistakes');
    });

    // Reset Test Button (Practice Mode)
    if (btnResetTest) {
      btnResetTest.addEventListener('click', () => {
        clearCurrentTestAnswers();
      });
    }

    // Toggle Answer Display Button (Practice Mode)
    if (btnToggleAnswer) {
      btnToggleAnswer.addEventListener('click', () => {
        showAnswerInPractice = !showAnswerInPractice;
        localStorage.setItem('toeic_show_answer', showAnswerInPractice);
        updateToggleButtonsUI();
        currentRenderedGroupId = null; // 強制清空快取，確保題組即時重繪反應
        renderQuestion(currentIndex);
        updatePaletteStatus();
        showToast(showAnswerInPractice ? '👁️ 已開啟答案顯示' : '🔒 已關閉答案顯示');
      });
    }

    // Toggle Explanation Button (Practice Mode)
    if (btnToggleExplain) {
      btnToggleExplain.addEventListener('click', () => {
        showExplainInPractice = !showExplainInPractice;
        localStorage.setItem('toeic_show_explain', showExplainInPractice);
        updateToggleButtonsUI();
        currentRenderedGroupId = null; // 強制清空快取，確保題組即時重繪反應
        renderQuestion(currentIndex);
        showToast(showExplainInPractice ? '📖 已開啟題目解釋' : '🚫 已關閉題目解釋');
      });
    }

    // Toggle Passage Selectable Text Button (內文)
    if (btnTogglePassageText) {
      btnTogglePassageText.addEventListener('click', () => {
        showPassageText = !showPassageText;
        localStorage.setItem('toeic_show_passage_text', showPassageText);
        updateToggleButtonsUI();
        currentRenderedGroupId = null;
        renderQuestion(currentIndex);
        showToast(showPassageText ? '📄 已開啟閱讀理解內文（可直接選取文字翻譯）' : '🖼️ 已關閉內文文字，僅顯示文章圖片');
      });
    }

    // Toggle Inline Question Translation Button (題目翻譯)
    if (btnToggleQTrans) {
      btnToggleQTrans.addEventListener('click', () => {
        showQuestionTrans = !showQuestionTrans;
        localStorage.setItem('toeic_show_q_trans', showQuestionTrans);
        updateToggleButtonsUI();
        currentRenderedGroupId = null;
        renderQuestion(currentIndex);
        showToast(showQuestionTrans ? '🌐 已開啟題目與選項中文翻譯' : '🔒 已關閉題目與選項中文翻譯');
      });
    }

    // Reading Group Stage Click Delegation (小題選項點選與標記切換)
    if (readingGroupStage) {
      readingGroupStage.addEventListener('click', (e) => {
        // 0. 內文快速切換按鈕
        const inlineTextBtn = e.target.closest('.btn-inline-passage-text');
        if (inlineTextBtn) {
          showPassageText = !showPassageText;
          localStorage.setItem('toeic_show_passage_text', showPassageText);
          updateToggleButtonsUI();
          currentRenderedGroupId = null;
          renderQuestion(currentIndex);
          showToast(showPassageText ? '📄 已展開閱讀理解內文（可選取文字翻譯）' : '🖼️ 已收合內文文字');
          return;
        }

        // 0.5 題組子題切換標籤點擊
        const tabBtn = e.target.closest('.subq-tab-btn');
        if (tabBtn) {
          const targetSubQId = parseInt(tabBtn.dataset.subqid, 10);
          const targetIdx = questions.findIndex(item => item.id === targetSubQId);
          if (targetIdx !== -1) {
            currentIndex = targetIdx;
            const targetQ = questions[targetIdx];
            updateReadingGroupSubQActive(targetQ);
            progressText.textContent = `Question ${targetQ.id} (${currentIndex + 1} of ${questions.length})`;
            const pct = ((currentIndex + 1) / questions.length) * 100;
            progressFill.style.width = `${pct}%`;
            updatePaletteStatus();
            saveCurrentState();
          }
          return;
        }
        // 1. 小題選項按鈕點擊
        const optBtn = e.target.closest('.subq-options .opt-btn');
        if (optBtn) {
          const targetSubQId = parseInt(optBtn.dataset.subqid, 10);
          const optKey = optBtn.dataset.opt;
          const targetQ = questions.find(item => item.id === targetSubQId);
          if (targetQ) {
            const targetIdx = questions.findIndex(item => item.id === targetSubQId);
            if (targetIdx !== -1) {
              currentIndex = targetIdx;
              cardQNum.textContent = `Question ${targetQ.id}`;
              cardQPart.textContent = getQuestionPartLabel(targetQ);
              saveCurrentState();
              updateReadingGroupSubQActive(targetQ, false);
            }
            selectOption(targetQ, optKey);
          }
          return;
        }

        // 2. 小題標記按鈕點擊
        const flagBtn = e.target.closest('.subq-header .btn-flag');
        if (flagBtn) {
          const targetSubQId = parseInt(flagBtn.dataset.subqid, 10);
          if (flaggedQuestions.has(targetSubQId)) {
            flaggedQuestions.delete(targetSubQId);
            flagBtn.classList.remove('flagged');
            const span = flagBtn.querySelector('span');
            if (span) span.textContent = '標記';
          } else {
            flaggedQuestions.add(targetSubQId);
            flagBtn.classList.add('flagged');
            const span = flagBtn.querySelector('span');
            if (span) span.textContent = '已標記';
          }
          saveCurrentState();
          updatePaletteStatus();
          return;
        }
      });
    }

    // Question Type Filter Tabs (Practice Mode)
    if (filterBtns && filterBtns.length > 0) {
      filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          const filter = btn.dataset.filter || 'all';
          applyFilter(filter);
          const filterLabels = {
            'all': '全部題型',
            'part5': 'Part 5 句子填空',
            'part6': 'Part 6 段落填空',
            'part7': 'Part 7 閱讀理解'
          };
          showToast(`🎯 已切換題型：${filterLabels[filter] || filter}（共 ${questions.length} 題）`);
        });
      });
    }

    // Global Tooltip Mobile Long-press & Tap Handlers
    let longPressTimer = null;
    let touchMoved = false;

    document.addEventListener('touchstart', (e) => {
      const trigger = e.target.closest('.word-tooltip-trigger');
      if (!trigger) {
        document.querySelectorAll('.word-tooltip-trigger.active').forEach(t => t.classList.remove('active'));
        return;
      }
      touchMoved = false;
      clearTimeout(longPressTimer);
      longPressTimer = setTimeout(() => {
        if (!touchMoved) {
          document.querySelectorAll('.word-tooltip-trigger.active').forEach(t => {
            if (t !== trigger) t.classList.remove('active');
          });
          trigger.classList.toggle('active');
          if (navigator.vibrate) {
            try { navigator.vibrate(25); } catch (err) {}
          }
        }
      }, 350);
    }, { passive: true });

    document.addEventListener('touchmove', () => {
      touchMoved = true;
      clearTimeout(longPressTimer);
    }, { passive: true });

    document.addEventListener('touchend', () => {
      clearTimeout(longPressTimer);
    }, { passive: true });

    // Tap to toggle tooltip on mobile/desktop
    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('.word-tooltip-trigger');
      if (trigger) {
        const wasActive = trigger.classList.contains('active');
        document.querySelectorAll('.word-tooltip-trigger.active').forEach(t => t.classList.remove('active'));
        if (!wasActive) {
          trigger.classList.add('active');
        }
      } else {
        document.querySelectorAll('.word-tooltip-trigger.active').forEach(t => t.classList.remove('active'));
      }
    });
  }

  // Update Practice Toggles UI
  function updateToggleButtonsUI() {
    if (btnToggleAnswer && answerToggleText) {
      if (showAnswerInPractice) {
        btnToggleAnswer.className = 'toggle-btn active';
        answerToggleText.textContent = '開啟';
        btnToggleAnswer.title = '點擊關閉即時答案顯示';
      } else {
        btnToggleAnswer.className = 'toggle-btn inactive';
        answerToggleText.textContent = '關閉';
        btnToggleAnswer.title = '點擊開啟即時答案顯示';
      }
    }
    if (btnToggleExplain && explainToggleText) {
      if (showExplainInPractice) {
        btnToggleExplain.className = 'toggle-btn active';
        explainToggleText.textContent = '開啟';
        btnToggleExplain.title = '點擊關閉題目解析';
      } else {
        btnToggleExplain.className = 'toggle-btn inactive';
        explainToggleText.textContent = '關閉';
        btnToggleExplain.title = '點擊開啟題目解析';
      }
    }
    if (btnTogglePassageText && passageTextToggleText) {
      if (showPassageText) {
        btnTogglePassageText.className = 'toggle-btn active';
        passageTextToggleText.textContent = '開啟';
        btnTogglePassageText.title = '點擊關閉閱讀理解可選取內文';
      } else {
        btnTogglePassageText.className = 'toggle-btn inactive';
        passageTextToggleText.textContent = '關閉';
        btnTogglePassageText.title = '點擊開啟閱讀理解可選取內文';
      }
    }
    if (btnToggleQTrans && qTransToggleText) {
      if (showQuestionTrans) {
        btnToggleQTrans.className = 'toggle-btn active';
        qTransToggleText.textContent = '開啟';
        btnToggleQTrans.title = '點擊關閉題目中文翻譯';
      } else {
        btnToggleQTrans.className = 'toggle-btn inactive';
        qTransToggleText.textContent = '關閉';
        btnToggleQTrans.title = '點擊開啟題目中文翻譯';
      }
    }
  }

  // Generate Rich Explanation
  
  // Generate High-Pedagogy Mentor Card (專業導師生活化譬喻解析)
  function generateMentorCard(q, isCorrect, isAnswered = true) {
    const exp = q.explanation || {};
    const takeaway = exp.mentor_takeaway || exp.focus || '💡 掌握多益核心考點與上下文關鍵線索';
    const analogy = exp.mentor_analogy || '';
    const translation = exp.context_translation || exp.translation || '';
    const evidence = exp.evidence || '';
    const trapAnalysis = exp.trap_analysis || {};
    const keyVocab = exp.key_vocab || [];

    // 若具備升級版的導師解析欄位
    if (analogy || trapAnalysis['A'] || trapAnalysis['B']) {
      let trapsHtml = '';
      const optionKeys = ['A', 'B', 'C', 'D'];
      const optionsZh = exp.options_zh || {};
      const questionZh = exp.question_zh || translation || '';

      let optionsTransHtml = '';
      optionKeys.forEach(optKey => {
        const optVal = (q.options && q.options[optKey]) ? q.options[optKey] : '';
        const optZh = optionsZh[optKey] || '';
        const isOptCorrect = (optKey === q.answer);
        if (optVal || optZh) {
          optionsTransHtml += `
            <div class="trans-opt-item ${isOptCorrect ? 'trans-opt-correct' : ''}">
              <span class="trans-opt-badge ${isOptCorrect ? 'correct' : ''}">(${optKey})</span>
              <div class="trans-opt-texts">
                ${optVal ? `<span class="trans-opt-en">${escapeHtml(optVal)}</span>` : ''}
                ${optZh ? `<span class="trans-opt-zh">${escapeHtml(optZh)}</span>` : ''}
              </div>
            </div>
          `;
        }
      });

      optionKeys.forEach(optKey => {
        const itemText = trapAnalysis[optKey];
        if (!itemText) return;
        const isOptCorrect = (optKey === q.answer);
        const optVal = (q.options && q.options[optKey]) ? q.options[optKey] : '';
        const optZh = optionsZh[optKey] ? `（${optionsZh[optKey]}）` : '';
        trapsHtml += `
          <div class="trap-item ${isOptCorrect ? 'trap-item-correct' : 'trap-item-wrong'}">
            <div class="trap-item-header">
              <span class="trap-opt-badge ${isOptCorrect ? 'correct' : 'wrong'}">選項 (${optKey})</span>
              ${optVal ? `<span class="trap-opt-text">${escapeHtml(optVal)}<span class="trap-opt-zh">${escapeHtml(optZh)}</span></span>` : ''}
            </div>
            <div class="trap-item-body">${escapeHtml(itemText)}</div>
          </div>
        `;
      });

      const questionBlockHtml = q.question ? `
        <div class="mentor-question-box">
          <div class="mentor-question-title">📝 原題內容對照（Question ${escapeHtml(String(q.id || ''))}）</div>
          <div class="mentor-question-content">${escapeHtml(q.question)}</div>
        </div>
      ` : '';

      const qaTransBlockHtml = (questionZh || optionsTransHtml) ? `
        <div class="mentor-qa-trans-box">
          <div class="mentor-qa-trans-title">🌐 題目與選項中文翻譯</div>
          ${questionZh ? `<div class="mentor-q-zh">${escapeHtml(questionZh)}</div>` : ''}
          ${optionsTransHtml ? `<div class="mentor-opts-zh-grid">${optionsTransHtml}</div>` : ''}
        </div>
      ` : '';

      let vocabHtml = '';
      if (keyVocab && keyVocab.length > 0) {
        vocabHtml = `
          <div class="mentor-block">
            <div class="section-label">🔑 職場實戰高頻必備詞彙</div>
            <div class="vocab-container">
              ${keyVocab.map(v => `
                <div class="vocab-pill">
                  <span class="vocab-word">${escapeHtml(v.word)}</span>
                  <span class="vocab-meaning">${escapeHtml(v.meaning)}</span>
                  ${v.note ? `<span style="font-size:11px;color:#94a3b8;">(${escapeHtml(v.note)})</span>` : ''}
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }

      return `
        <div class="mentor-pedagogy-card">
          <!-- 1. 原題內容對照區塊 -->
          ${questionBlockHtml}

          <!-- 2. 題目與選項中文翻譯區塊 -->
          ${qaTransBlockHtml}

          <!-- 3. 導師生活化譬喻 -->
          ${analogy ? `
            <div class="analogy-box">
              <div class="analogy-title">🎯 導師生動譬喻（為什麼選它？）</div>
              <div class="analogy-content">${escapeHtml(analogy)}</div>
            </div>
          ` : ''}

          <!-- 4. 前後文情境流暢翻譯 -->
          ${translation && translation !== questionZh ? `
            <div class="translation-box">
              <div class="translation-title">📖 前後文情境流暢翻譯</div>
              <div class="translation-content">${escapeHtml(translation)}</div>
            </div>
          ` : ''}

          <!-- 5. 原文關鍵線索定位 -->
          ${evidence ? `
            <div class="evidence-box">
              <div class="evidence-title">🎯【原文破題關鍵線索】</div>
              <div class="evidence-content">${escapeHtml(evidence)}</div>
            </div>
          ` : ''}

          <!-- 6. 避坑防雷指南 -->
          ${trapsHtml ? `
            <div class="traps-container">
              <div class="traps-title">🚨 避坑防雷指南（選項為何錯誤？）</div>
              ${trapsHtml}
            </div>
          ` : ''}

          <!-- 7. 職場高頻詞彙 -->
          ${vocabHtml}
        </div>
      `;
    }

    // 舊版回退相容渲染
    return generateExplanation(q, isCorrect, isAnswered);
  }

  function generateExplanation(q, isCorrect, isAnswered = true) {
    const exp = q.explanation || {};
    const focus = exp.focus || '多益核心文法與語意測驗';
    const type = exp.type || '句型結構與詞彙運用';
    const translation = exp.translation || '';
    const grammar = exp.grammar || '';
    const optionsAnalysis = exp.options_analysis || {};

    const ansText = q.options[q.answer] || '';
    const ansInfo = optionsAnalysis[q.answer] || {};
    const ansMeaning = ansInfo.meaning || '';

    let replacement = `<strong>${escapeHtml(ansText)}</strong>`;
    if (ansMeaning) {
      replacement = `<span class="word-tooltip-trigger" tabindex="0" data-meaning="${escapeHtml(ansMeaning)}" title="懸停或長按查看中文翻譯"><strong class="highlight-ans">${escapeHtml(ansText)}</strong><span class="word-tooltip-box" role="tooltip"><span class="tooltip-header"><span class="tooltip-badge">中文翻譯</span><span class="tooltip-word">${escapeHtml(ansText)}</span></span><span class="tooltip-body">${escapeHtml(ansMeaning)}</span><span class="tooltip-arrow"></span></span></span>`;
    }
    let completeSentence = escapeHtml(q.question).replace(/_{3,}|＿＿＿+/g, replacement);

    const optionKeys = ['A', 'B', 'C', 'D'];
    let optionsGridHtml = '';

    optionKeys.forEach(optKey => {
      const optVal = q.options[optKey];
      if (!optVal) return;

      const isOptCorrect = (optKey === q.answer);
      const optInfo = optionsAnalysis[optKey] || {};
      const pos = optInfo.pos || (isOptCorrect ? '正解詞性' : '選項詞性');
      const meaning = optInfo.meaning ? `「${escapeHtml(optInfo.meaning)}」` : '';
      const reason = optInfo.reason || (isOptCorrect ? '符合本題文法結構與上下文語意。' : '此選項在此處文法結構或語境搭配不符。');
      const example = optInfo.example || '';

      optionsGridHtml += `
        <div class="opt-analysis-item ${isOptCorrect ? 'correct-item' : 'wrong-item'}">
          <div class="opt-item-header">
            <div class="opt-item-title">
              <span>(${optKey}) ${escapeHtml(optVal)}</span>
              ${meaning ? `<span style="font-size:12.5px;color:#94a3b8;">${meaning}</span>` : ''}
            </div>
            <span class="opt-status-tag">${isOptCorrect ? '✅ 正確解答' : '❌ 錯誤排除'}</span>
          </div>
          <div class="opt-item-pos">📌 詞性判斷：<span>${escapeHtml(pos)}</span></div>
          <div class="opt-item-reason">
            <strong>${isOptCorrect ? '【正確解析】' : '【排除原因】'}</strong> ${escapeHtml(reason)}
          </div>
          ${example ? `<div class="opt-item-example"><strong>範例：</strong>${escapeHtml(example)}</div>` : ''}
        </div>
      `;
    });

    return `
      <div class="explain-box">
        <div class="explain-header-row">
          <span class="explain-badge">🎯 核心考點：${escapeHtml(focus)}</span>
          <span class="explain-badge tense">⏳ 句型/時態：${escapeHtml(type)}</span>
        </div>

        <div class="explain-section">
          <span class="explain-tag">📌 完整正確語句</span>
          <div class="explain-sentence">${completeSentence}</div>
        </div>

        ${translation ? `
          <div class="explain-section">
            <span class="explain-tag">🌐 句意中文翻譯</span>
            <div class="explain-translation-text">${escapeHtml(translation)}</div>
          </div>
        ` : ''}

        ${grammar ? `
          <div class="explain-section">
            <span class="explain-tag">📝 文法與結構精析</span>
            <div class="explain-grammar-text">${escapeHtml(grammar)}</div>
          </div>
        ` : ''}

        <div class="explain-section">
          <span class="explain-tag">🔍 四大選項深度剖析（文法 / 詞性 / 時態 / 搭配）</span>
          <div class="options-analysis-grid">
            ${optionsGridHtml}
          </div>
        </div>

        <div class="explain-tip">
          ${!isAnswered ? '💡 建議先仔細研讀上述核心考點與四大選項剖析，掌握破題得分關鍵。' : (isCorrect ? '🌟 觀念清晰，作答精準！請繼續保持！' : '💡 已為您將此題自動收錄至「錯題複習專區」，建議針對上述 4 個選項的詞性與時態重點加強複習。')}
        </div>
      </div>
    `;
  }

  // HTML Escape Helper
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // =========================================================================
  // 三指整體介面位置移動與縮放控制 (3-Finger Pan & Zoom)
  // =========================================================================
  function initThreeFingerViewportControl() {
    const stage = document.getElementById('appViewportStage');
    const resetBtn = document.getElementById('btnGestureReset');
    const zoomLabel = document.getElementById('gestureZoomLabel');
    const hud = document.getElementById('gestureHud');
    if (!stage) return;

    let scale = 1;
    let tx = 0;
    let ty = 0;
    let active = false;
    let lastCx = 0;
    let lastCy = 0;
    let lastSpread = 0;
    let hudTimer = null;

    const MIN_SCALE = 0.75;
    const MAX_SCALE = 2.4;

    function getThreeTouchMetrics(touches) {
      const t0 = touches[0], t1 = touches[1], t2 = touches[2];
      const cx = (t0.clientX + t1.clientX + t2.clientX) / 3;
      const cy = (t0.clientY + t1.clientY + t2.clientY) / 3;
      const d0 = Math.hypot(t0.clientX - cx, t0.clientY - cy);
      const d1 = Math.hypot(t1.clientX - cx, t1.clientY - cy);
      const d2 = Math.hypot(t2.clientX - cx, t2.clientY - cy);
      const spread = (d0 + d1 + d2) / 3;
      return { cx, cy, spread };
    }

    function showHud(text) {
      if (!hud) return;
      hud.textContent = text;
      hud.classList.add('show');
      clearTimeout(hudTimer);
      hudTimer = setTimeout(() => hud.classList.remove('show'), 1100);
    }

    function clampTransform() {
      scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const maxPanX = Math.max(vw * 0.6, vw * scale * 0.85);
      const maxPanY = Math.max(vh * 0.6, vh * scale * 0.85);
      tx = Math.max(-maxPanX, Math.min(maxPanX, tx));
      ty = Math.max(-maxPanY, Math.min(maxPanY, ty));
    }

    function applyTransform() {
      clampTransform();
      const isDefault = (Math.abs(scale - 1) < 0.01 && Math.abs(tx) < 2 && Math.abs(ty) < 2);
      if (isDefault) {
        scale = 1;
        tx = 0;
        ty = 0;
        stage.style.transform = '';
        if (resetBtn) resetBtn.style.display = 'none';
      } else {
        stage.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
        if (resetBtn) resetBtn.style.display = 'inline-flex';
        if (zoomLabel) zoomLabel.textContent = `${Math.round(scale * 100)}%`;
      }
    }

    function resetViewport() {
      scale = 1;
      tx = 0;
      ty = 0;
      stage.classList.add('gesture-resetting');
      stage.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
      if (resetBtn) resetBtn.style.display = 'none';
      showHud('🔄 已重置畫面至 100%');
      setTimeout(() => {
        stage.classList.remove('gesture-resetting');
        stage.style.transform = '';
      }, 260);
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', resetViewport);
    }

    document.addEventListener('touchstart', (e) => {
      // 圖片全螢幕檢視開啟時，完全交由檢視器處理，不影響底層介面
      const lb = document.getElementById('passageLightboxOverlay');
      if (lb && lb.classList.contains('open')) return;
      if (e.touches.length === 3) {
        e.preventDefault();
        active = true;
        stage.classList.remove('gesture-resetting');
        stage.classList.add('gesture-active');
        const m = getThreeTouchMetrics(e.touches);
        lastCx = m.cx;
        lastCy = m.cy;
        lastSpread = Math.max(m.spread, 1);
      }
    }, { passive: false });

    document.addEventListener('touchmove', (e) => {
      if (!active || e.touches.length !== 3) return;
      e.preventDefault();

      const m = getThreeTouchMetrics(e.touches);
      const dx = m.cx - lastCx;
      const dy = m.cy - lastCy;
      const curSpread = Math.max(m.spread, 1);
      const ratio = curSpread / lastSpread;

      // 判斷是否為明顯縮放動作（避免純拖曳時微幅抖動造成誤縮放）
      const isZooming = Math.abs(ratio - 1) > 0.012;

      if (isZooming || Math.abs(scale - 1) >= 0.015 || Math.abs(tx) >= 2 || Math.abs(ty) >= 2) {
        const oldScale = scale;
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, oldScale * (isZooming ? ratio : 1)));
        const factor = nextScale / oldScale;

        // 以三指中心點作為縮放錨點，並加上三指位移
        tx = m.cx - (m.cx - tx) * factor + dx;
        ty = m.cy - (m.cy - ty) * factor + dy;
        scale = nextScale;
        applyTransform();
        showHud(`🖐️ 三指操控 ${Math.round(scale * 100)}%`);
      } else {
        // 未縮放狀態下：三指上下滑動直接捲動整體外層頁面，左右大幅滑動則平移畫面
        if (Math.abs(dy) >= Math.abs(dx)) {
          window.scrollBy(0, -dy);
          showHud('🖐️ 三指移動整體介面');
        } else {
          tx += dx;
          ty += dy;
          applyTransform();
          showHud('🖐️ 三指移動整體介面');
        }
      }

      lastCx = m.cx;
      lastCy = m.cy;
      lastSpread = curSpread;
    }, { passive: false });

    const endGesture = (e) => {
      if (active && e.touches.length < 3) {
        active = false;
        stage.classList.remove('gesture-active');
        // 若縮放非常接近 100% 且幾乎無位移，自動吸附回 100%
        if (Math.abs(scale - 1) < 0.04 && Math.abs(tx) < 12 && Math.abs(ty) < 12) {
          resetViewport();
        }
      }
    };

    document.addEventListener('touchend', endGesture, { passive: true });
    document.addEventListener('touchcancel', endGesture, { passive: true });
  }

  // Bootstrap on DOM ready
  document.addEventListener('DOMContentLoaded', () => {
    init();
    initThreeFingerViewportControl();
  });
})();

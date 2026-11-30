(() => {
  const STORAGE_KEY = "aof_vize_app_v2";
  const COURSES = window.AOF_DATA || [];
  (window.AOF_PAST || []).forEach((p) => {
    const c = COURSES.find((x) => x.id === p.courseId);
    if (c) c.pastBlocks = p.blocks;
  });

  let store = loadStore();
  let state = {
    view: "home", // home | course | quiz | result | analytics
    courseId: null,
    mode: "exam",
    quiz: null,
    reviewFilter: "all",
  };
  let timerHandle = null;

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("aof_vize_app_v1");
      if (raw) {
        const p = JSON.parse(raw);
        return {
          theme: p.theme || "light",
          blockScores: p.blockScores || {},
          wrongIds: p.wrongIds || {},
          solvedIds: p.solvedIds || {},
          // Per-question detailed analytics: qId -> { attempts, wrongs, rights, lastWrongOpt }
          qStats: p.qStats || {},
        };
      }
    } catch (_) {}
    return { theme: "light", blockScores: {}, wrongIds: {}, solvedIds: {}, qStats: {} };
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (_) {}
  }

  function recordAnswer(q, picked) {
    if (!store.qStats[q.id]) {
      store.qStats[q.id] = { attempts: 0, wrongs: 0, rights: 0, lastWrongOpt: null };
    }
    const qs = store.qStats[q.id];
    qs.attempts++;
    store.solvedIds[q.id] = true;
    if (picked === q.answer) {
      qs.rights++;
      delete store.wrongIds[q.id];
    } else {
      qs.wrongs++;
      qs.lastWrongOpt = picked;
      store.wrongIds[q.id] = true;
    }
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", store.theme);
    const btn = document.getElementById("btn-theme");
    if (btn) btn.textContent = store.theme === "dark" ? "☀️" : "🌙";
  }

  function escHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
      .replace(/\n/g, "<br>");
  }

  function escCode(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function formatStem(s) {
    let h = escHtml(s);
    // Format graph edge pairs like S→A: 6 as readable monospace pills
    h = h.replace(/([A-Z]\s*(?:→|-&gt;)\s*[A-Z]\s*:\s*\d+)/g, '<span class="edge-pill">$1</span>');
    // Put Roman numeral list items (I., II., III., IV.) on separate lines
    h = h.replace(/\s+(II\.|III\.|IV\.|V\.)\s+/g, "<br><strong>$1</strong> ");
    h = h.replace(/(^|\s)(I\.)\s+/g, "$1<br><strong>I.</strong> ");
    // Separate final question sentence cleanly if multi-sentence
    const sentences = h.split(/(?<=\.)\s+(?=[^<]*\?)/);
    if (sentences.length > 1) {
      const last = sentences.pop();
      h = sentences.join(" ") + '<span class="q-ask">' + last + "</span>";
    }
    return h;
  }

  function getCourse(id) {
    return COURSES.find((c) => c.id === id);
  }

  function getAllCourseQuestions(course) {
    return course.blocks.concat(course.pastBlocks || []).flatMap((b) => b.questions);
  }

  function findBlock(course, bid) {
    return course.blocks.concat(course.pastBlocks || []).find((b) => b.id === bid);
  }

  function getCourseStats(course) {
    const allQs = getAllCourseQuestions(course);
    let completedBlocks = 0;
    let scoreSum = 0;
    course.blocks.forEach((b) => {
      const sc = store.blockScores[b.id];
      if (sc) {
        completedBlocks++;
        scoreSum += sc.score;
      }
    });
    const wrongCount = allQs.filter((q) => store.wrongIds[q.id]).length;
    const solvedCount = allQs.filter((q) => store.solvedIds[q.id]).length;
    const avgScore = completedBlocks > 0 ? Math.round((scoreSum / completedBlocks) * 10) / 10 : null;
    return { totalQ: allQs.length, completedBlocks, avgScore, wrongCount, solvedCount };
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function stopTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function startQuiz({ courseId, blockId = null, title, questions, mode }) {
    stopTimer();
    const durationSec = Math.max(60, Math.round(questions.length * 1.5 * 60));
    state.view = "quiz";
    state.courseId = courseId;
    state.mode = mode;
    state.quiz = {
      courseId,
      blockId,
      title,
      mode,
      questions,
      current: 0,
      answers: {},
      flags: {},
      startedAt: Date.now(),
      remainingSec: durationSec,
      totalSec: durationSec,
      finished: false,
      result: null,
    };

    if (mode === "exam") {
      timerHandle = setInterval(() => {
        if (!state.quiz || state.quiz.finished) {
          stopTimer();
          return;
        }
        state.quiz.remainingSec--;
        const el = document.getElementById("quiz-timer");
        if (el) {
          el.textContent = `⏱️ ${formatTime(Math.max(0, state.quiz.remainingSec))}`;
          if (state.quiz.remainingSec <= 300) el.classList.add("danger");
        }
        if (state.quiz.remainingSec <= 0) finishQuiz(true);
      }, 1000);
    }

    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function finishQuiz(autoTimeout = false) {
    stopTimer();
    const qz = state.quiz;
    if (!qz || qz.finished) return;
    qz.finished = true;

    let correct = 0;
    let wrong = 0;
    let blank = 0;
    const unitStats = { 1: { c: 0, t: 0 }, 2: { c: 0, t: 0 }, 3: { c: 0, t: 0 }, 4: { c: 0, t: 0 } };

    qz.questions.forEach((q, idx) => {
      const u = q.unit || 1;
      if (!unitStats[u]) unitStats[u] = { c: 0, t: 0 };
      unitStats[u].t++;

      const picked = qz.answers[idx];
      if (!picked) {
        blank++;
      } else {
        if (picked === q.answer) {
          correct++;
          unitStats[u].c++;
        } else {
          wrong++;
        }
      }
    });

    const net = Math.max(0, correct - wrong / 4);
    const score = Math.round(((net / qz.questions.length) * 100) * 100) / 100;
    const elapsedSec = Math.max(1, Math.round((Date.now() - qz.startedAt) / 1000));

    qz.result = { correct, wrong, blank, net, score, elapsedSec, unitStats, autoTimeout };

    if (qz.blockId) {
      store.blockScores[qz.blockId] = {
        score: Math.round(score * 10) / 10,
        net: Math.round(net * 100) / 100,
        correct,
        wrong,
        blank,
        date: new Date().toLocaleDateString("tr-TR"),
      };
    }
    saveStore();

    state.view = "result";
    state.reviewFilter = wrong > 0 ? "wrong" : "all";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateBottomNav() {
    const nav = document.getElementById("bottom-nav");
    if (!nav) return;
    nav.style.display = state.view === "quiz" ? "none" : "";
    nav.querySelectorAll(".bnav-btn").forEach((b) => {
      const tab = b.getAttribute("data-tab");
      const active =
        (tab === "home" && (state.view === "home" || state.view === "course")) ||
        (tab === "analytics" && state.view === "analytics");
      b.classList.toggle("active", active);
    });
  }

  function renderHome() {
    const totalQ = COURSES.reduce((acc, c) => acc + getAllCourseQuestions(c).length, 0);
    const totalSolved = Object.keys(store.solvedIds).length;
    const totalWrong = Object.keys(store.wrongIds).length;
    const allScores = Object.values(store.blockScores).map((s) => s.score);
    const globalAvg = allScores.length
      ? (allScores.reduce((a, b) => a + b, 0) / allScores.length).toFixed(1)
      : "—";

    const courseCards = COURSES.map((c) => {
      const st = getCourseStats(c);
      const pct = Math.round((st.solvedCount / st.totalQ) * 100);
      const scoreClass =
        st.avgScore === null ? "" : st.avgScore >= 50 ? "color:var(--success)" : st.avgScore >= 35 ? "color:var(--warn)" : "color:var(--danger)";
      return `
        <div class="course-card">
          <div class="course-head">
            <div class="course-icon" style="background:${c.color}18;color:${c.color}">${c.icon}</div>
            <div>
              <div class="course-code">${c.code} • 10 Deneme × 20 Soru</div>
              <div class="course-name">${c.name}</div>
            </div>
          </div>

          <div class="course-metrics">
            <div class="metric-box">
              <div class="metric-v">${st.completedBlocks}/10</div>
              <div class="metric-k">Deneme</div>
            </div>
            <div class="metric-box">
              <div class="metric-v" style="${scoreClass}">${st.avgScore !== null ? st.avgScore : "—"}</div>
              <div class="metric-k">Ort. Puan</div>
            </div>
            <div class="metric-box">
              <div class="metric-v" style="${st.wrongCount > 0 ? "color:var(--danger)" : ""}">${st.wrongCount}</div>
              <div class="metric-k">Yanlış</div>
            </div>
          </div>

          <div>
            <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text-muted);margin-bottom:4px;">
              <span>Çözülen Soru</span>
              <span>${st.solvedCount} / ${st.totalQ} (%${pct})</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill" style="width:${pct}%;background:${c.color}"></div>
            </div>
          </div>

          <div class="course-actions">
            <button class="btn btn-primary" data-open-course="${c.id}">📚 Denemeler</button>
            <button class="btn" data-quick-shuffle="${c.id}">🎲 Karışık 20</button>
          </div>
        </div>
      `;
    }).join("");

    return `
      <section class="hero">
        <div class="hero-top">
          <div>
            <div class="hero-kicker">2026–2027 GÜZ VİZE • 5–6 ARALIK 2026</div>
            <h1>AÖF Vize & Yanlış Analizi</h1>
            <p>5 dersten <strong>1.000 özgün AÖF sorusu</strong>. Her yanlışın ders ve ünite bazında otomatik analiz edilir.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn" style="background:rgba(255,255,255,0.16);color:#fff;border-color:rgba(255,255,255,0.3)" id="btn-open-analytics">📊 Yanlış Analizi</button>
            ${
              totalWrong > 0
                ? `<button class="btn" style="background:#ef4444;color:#fff;border-color:#ef4444" id="btn-global-wrongs">🔁 Yanlışları Çöz (${totalWrong})</button>`
                : ""
            }
          </div>
        </div>
        <div class="stats-row">
          <div class="stat-card">
            <div class="stat-value">${totalQ}</div>
            <div class="stat-label">Soru Bankası</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">${totalSolved}</div>
            <div class="stat-label">Çözülen Soru</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">${totalWrong}</div>
            <div class="stat-label">Aktif Yanlış</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">${globalAvg}</div>
            <div class="stat-label">Ort. Puan (Baraj: 35)</div>
          </div>
        </div>
      </section>

      <div class="section-head">
        <div class="section-title">Dersler (Ünite 1–4)</div>
      </div>

      <div class="course-grid">${courseCards}</div>
    `;
  }

  function renderAnalytics() {
    // Compute course-level & unit-level accuracy from store.qStats
    let totalAttempts = 0;
    let totalWrongs = 0;
    const courseAnalytics = [];
    const weakestUnits = [];
    const chronicList = [];

    COURSES.forEach((c) => {
      const qs = getAllCourseQuestions(c);
      let cAtt = 0;
      let cWr = 0;
      const units = { 1: { a: 0, w: 0 }, 2: { a: 0, w: 0 }, 3: { a: 0, w: 0 }, 4: { a: 0, w: 0 } };

      qs.forEach((q) => {
        const st = store.qStats[q.id];
        if (st && st.attempts > 0) {
          cAtt += st.attempts;
          cWr += st.wrongs;
          totalAttempts += st.attempts;
          totalWrongs += st.wrongs;
          const u = q.unit || 1;
          units[u].a += st.attempts;
          units[u].w += st.wrongs;
          if (st.wrongs > 0 && store.wrongIds[q.id]) {
            chronicList.push({ course: c, q, st });
          }
        }
      });

      const acc = cAtt > 0 ? Math.round(((cAtt - cWr) / cAtt) * 100) : null;
      courseAnalytics.push({ course: c, attempts: cAtt, wrongs: cWr, acc, units });

      [1, 2, 3, 4].forEach((u) => {
        if (units[u].a > 0) {
          const uAcc = Math.round(((units[u].a - units[u].w) / units[u].a) * 100);
          weakestUnits.push({ course: c, unit: u, acc: uAcc, wrongs: units[u].w, attempts: units[u].a });
        }
      });
    });

    weakestUnits.sort((a, b) => a.acc - b.acc || b.wrongs - a.wrongs);
    chronicList.sort((a, b) => b.st.wrongs - a.st.wrongs);

    let recoHtml = "";
    if (totalAttempts === 0) {
      recoHtml = `
        <div class="smart-reco good">
          <div>
            <div style="font-size:12px;opacity:.85;font-weight:700">📊 YANLIŞ ANALİZİ HAZIR</div>
            <h2 style="font-size:18px;margin:2px 0">Henüz çözülmüş soru yok</h2>
            <div style="font-size:13px;opacity:.9">Herhangi bir dersten 1 deneme çözdüğünde zayıf ünitelerin ve kronik hataların burada otomatik çıkacak.</div>
          </div>
          <button class="btn" style="background:#fff;color:#14532d;border:none" id="btn-back-home">📚 Derse Başla</button>
        </div>
      `;
    } else if (weakestUnits.length > 0 && weakestUnits[0].acc < 80) {
      const w = weakestUnits[0];
      recoHtml = `
        <div class="smart-reco">
          <div>
            <div style="font-size:11.5px;opacity:.9;font-weight:700">🎯 AKILLI ÇALIŞMA ÖNERİSİ (EN ZAYIF ÜNİTEN)</div>
            <h2 style="font-size:18px;margin:2px 0">${w.course.name} — Ünite ${w.unit} (%${w.acc} başarı)</h2>
            <div style="font-size:13px;opacity:.92">Bu ünitede ${w.attempts} denemede ${w.wrongs} yanlış yaptın. Hemen bu üniteye odaklanarak puanını hızlıca yükseltebilirsin.</div>
          </div>
          <button class="btn" style="background:#fff;color:#9a3412;border:none" data-drill-unit="${w.course.id}:${w.unit}">⚡ Ünite ${w.unit}'i Çalış</button>
        </div>
      `;
    } else {
      recoHtml = `
        <div class="smart-reco good">
          <div>
            <div style="font-size:11.5px;opacity:.9;font-weight:700">🏆 HARİKA GİDİYORSUN</div>
            <h2 style="font-size:18px;margin:2px 0">Genel Başarı Oranın: %${Math.round(((totalAttempts - totalWrongs) / totalAttempts) * 100)}</h2>
            <div style="font-size:13px;opacity:.92">Tüm çözülen ünitelerde %80 üzerindesin! Farklı denemelerle hızını test etmeye devam et.</div>
          </div>
        </div>
      `;
    }

    const courseBars = courseAnalytics
      .map((ca) => {
        const pct = ca.acc !== null ? ca.acc : 0;
        const barColor = ca.acc === null ? "var(--border)" : pct >= 70 ? "var(--success)" : pct >= 45 ? "var(--warn)" : "var(--danger)";
        return `
          <div class="bar-row">
            <div class="bar-head">
              <span>${ca.course.icon} ${ca.course.name}</span>
              <span>${ca.acc !== null ? `%${pct} (${ca.wrongs} yanlış / ${ca.attempts})` : "Veri yok"}</span>
            </div>
            <div class="bar-track">
              <div class="bar-fill" style="width:${pct}%;background:${barColor}"></div>
            </div>
          </div>
        `;
      })
      .join("");

    const heatmapRows = courseAnalytics
      .map((ca) => {
        const cells = [1, 2, 3, 4]
          .map((u) => {
            const un = ca.units[u];
            if (un.a === 0) {
              return `<div class="hm-cell" data-drill-unit="${ca.course.id}:${u}" title="Ünite ${u}'i çöz">—</div>`;
            }
            const pct = Math.round(((un.a - un.w) / un.a) * 100);
            const cls = pct >= 70 ? "good" : pct >= 45 ? "warn" : "bad";
            return `<div class="hm-cell ${cls}" data-drill-unit="${ca.course.id}:${u}" title="${ca.course.name} Ünite ${u}: ${un.w} yanlış / ${un.a} deneme">%${pct}</div>`;
          })
          .join("");
        return `
          <div class="heatmap-row">
            <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${ca.course.icon} ${ca.course.name}</div>
            ${cells}
          </div>
        `;
      })
      .join("");

    const chronicHtml = chronicList.length
      ? chronicList
          .slice(0, 15)
          .map(
            (item) => `
          <div class="chronic-item">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px">
              <span class="badge badge-primary">${item.course.name} • Ünite ${item.q.unit}</span>
              <span class="badge badge-danger">${item.st.wrongs} kez yanlış</span>
            </div>
            <div style="font-weight:700;margin-bottom:5px">${escHtml(item.q.question)}</div>
            <div style="font-size:12.5px;color:var(--danger);margin-bottom:3px">Son yanlışın: ${item.st.lastWrongOpt}) ${escHtml(item.q.options[item.st.lastWrongOpt] || "")}</div>
            <div style="font-size:12.5px;color:var(--success);font-weight:700;margin-bottom:4px">Doğru cevap: ${item.q.answer}) ${escHtml(item.q.options[item.q.answer])}</div>
            <div style="font-size:12px;color:var(--text-muted)">${escHtml(item.q.explanation)}</div>
          </div>
        `
          )
          .join("")
      : `<div style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px">Şu an aktif yanlış sorun yok 🎉</div>`;

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:8px">
        <button class="btn btn-sm" id="btn-back-home">← Dersler</button>
        ${
          chronicList.length > 0
            ? `<button class="btn btn-danger btn-sm" id="btn-global-wrongs">🔁 Tüm Yanlışları Çöz (${chronicList.length})</button>`
            : ""
        }
      </div>

      ${recoHtml}

      <div class="analytics-grid">
        <div class="panel">
          <div class="panel-title"><span>📈 Ders Bazlı Başarı Oranı</span></div>
          ${courseBars}
        </div>
        <div class="panel">
          <div class="panel-title"><span>🔥 Ünite Zayıf Nokta Haritası</span><span style="font-size:11px;color:var(--text-muted)">Çalışmak için tıkla</span></div>
          <div class="heatmap-row" style="font-weight:800;color:var(--text-muted);margin-bottom:8px">
            <div>Ders</div>
            <div style="text-align:center">Ü1</div>
            <div style="text-align:center">Ü2</div>
            <div style="text-align:center">Ü3</div>
            <div style="text-align:center">Ü4</div>
          </div>
          ${heatmapRows}
        </div>
      </div>

      <div class="panel">
        <div class="panel-title">
          <span>⚠️ En Çok Yanlış Yapılan Sorular (${chronicList.length})</span>
        </div>
        ${chronicHtml}
      </div>
    `;
  }

  function renderCourse() {
    const course = getCourse(state.courseId);
    if (!course) return renderHome();
    const st = getCourseStats(course);

    const examCards = course.blocks
      .map((blk) => {
        const sc = store.blockScores[blk.id];
        let badge = `<span class="badge badge-neutral">Çözülmedi</span>`;
        if (sc) {
          const cls = sc.score >= 50 ? "badge-success" : sc.score >= 35 ? "badge-warn" : "badge-danger";
          badge = `<span class="badge ${cls}">${sc.score} Puan (${sc.net} Net)</span>`;
        }
        return `
          <div class="exam-card" data-start-block="${blk.id}">
            <div>
              <div class="exam-card-top">
                <div class="exam-title">${blk.title}</div>
                ${badge}
              </div>
              <div class="exam-focus" style="margin-top:6px">${escHtml(blk.focus)}</div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--text-muted);padding-top:8px;border-top:1px solid var(--border)">
              <span>20 Soru • Ünite 1–4</span>
              <span style="color:var(--primary-accent);font-weight:700">Başla →</span>
            </div>
          </div>
        `;
      })
      .join("");

    const pastCards = (course.pastBlocks || [])
      .map((blk) => {
        const sc = store.blockScores[blk.id];
        let badge = `<span class="badge badge-warn">📜 Gerçek</span>`;
        if (sc) {
          const cls = sc.score >= 50 ? "badge-success" : sc.score >= 35 ? "badge-warn" : "badge-danger";
          badge = `<span class="badge ${cls}">${sc.score} Puan</span>`;
        }
        return `
          <div class="exam-card" data-start-block="${blk.id}" style="border-left:4px solid var(--warn)">
            <div>
              <div class="exam-card-top"><div class="exam-title">${escHtml(blk.title)}</div>${badge}</div>
              <div class="exam-focus" style="margin-top:6px">${escHtml(blk.focus)}</div>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);padding-top:8px;border-top:1px solid var(--border)">
              <span>${blk.questions.length} Soru • Birebir AÖF</span>
              <span style="color:var(--primary-accent);font-weight:700">Başla →</span>
            </div>
          </div>`;
      })
      .join("");

    return `
      ${
        pastCards
          ? `<div class="section-head" style="margin-top:4px"><div class="section-title">📜 Gerçek Çıkmış Ara Sınavlar</div></div>
             <div class="exam-grid" style="margin-bottom:22px">${pastCards}</div>`
          : ""
      }
      <div style="margin-bottom:14px">
        <button class="btn btn-sm" id="btn-back-home">← Tüm Dersler</button>
      </div>

      <div class="mode-bar">
        <div style="display:flex;align-items:center;gap:12px">
          <div class="course-icon" style="background:${course.color}18;color:${course.color}">${course.icon}</div>
          <div>
            <div class="course-code">${course.code} • 200 Soru (10 Deneme)</div>
            <div class="course-name" style="font-size:19px">${course.name}</div>
          </div>
        </div>
        <div>
          <div class="mode-toggle">
            <button class="mode-btn ${state.mode === "exam" ? "active" : ""}" data-set-mode="exam">⏱️ Sınav (30dk)</button>
            <button class="mode-btn ${state.mode === "practice" ? "active" : ""}" data-set-mode="practice">⚡ Anında Öğren</button>
          </div>
        </div>
      </div>

      <div class="quick-modes">
        <button class="btn btn-primary btn-sm" data-quick-shuffle="${course.id}">🎲 Karışık 20</button>
        ${
          st.wrongCount > 0
            ? `<button class="btn btn-danger btn-sm" id="btn-course-wrongs">🔁 Yanlışlarım (${st.wrongCount})</button>`
            : ""
        }
        <button class="btn btn-sm" data-unit-quiz="1">📘 Ünite 1</button>
        <button class="btn btn-sm" data-unit-quiz="2">📘 Ünite 2</button>
        <button class="btn btn-sm" data-unit-quiz="3">📘 Ünite 3</button>
        <button class="btn btn-sm" data-unit-quiz="4">📘 Ünite 4</button>
      </div>

      <div class="section-head">
        <div class="section-title">20'şer Soruluk Denemeler</div>
      </div>

      <div class="exam-grid">${examCards}</div>
    `;
  }

  function renderQuiz() {
    const qz = state.quiz;
    const course = getCourse(qz.courseId);
    const idx = qz.current;
    const q = qz.questions[idx];
    const picked = qz.answers[idx];
    const isPracticeRevealed = !!picked;
    const isFlagged = !!qz.flags[idx];
    const answeredCount = Object.keys(qz.answers).length;

    const optionsHtml = ["A", "B", "C", "D", "E"]
      .map((letter) => {
        let cls = "";
        if (isPracticeRevealed) {
          if (letter === q.answer) cls = "correct";
          else if (letter === picked && picked !== q.answer) cls = "wrong";
        } else if (picked === letter) {
          cls = "selected";
        }
        return `
          <button class="option-btn ${cls}" data-pick="${letter}" ${isPracticeRevealed ? "disabled" : ""}>
            <span class="option-letter">${letter}</span>
            <span>${escHtml(q.options[letter])}</span>
          </button>
        `;
      })
      .join("");

    const explainHtml = isPracticeRevealed
      ? `
        <div class="explain-box ${picked === q.answer ? "" : "is-wrong"}">
          <div style="font-weight:800;margin-bottom:4px;color:${picked === q.answer ? "var(--success)" : "var(--danger)"}">
            ${picked === q.answer ? "✅ Doğru Cevap!" : `❌ Yanlış — Doğru Cevap: ${q.answer}`}
          </div>
          <div>${escHtml(q.explanation)}</div>
        </div>
      `
      : "";

    const dotBtns = qz.questions
      .map((item, i) => {
        const ans = qz.answers[i];
        let cls = "";
        if (i === idx) cls += " current";
        if (ans) cls += ans === item.answer ? " p-correct" : " p-wrong";
        return `<button class="q-dot ${cls}" data-jump="${i}">${i + 1}</button>`;
      })
      .join("");

    return `
      <div class="quiz-layout">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
          <button class="btn btn-sm" id="btn-quit-quiz">← Çık</button>
          <div style="font-weight:700;font-size:13.5px">${course ? course.name + " • " : ""}${escHtml(qz.title)}</div>
          <div style="display:flex;align-items:center;gap:6px">
            ${
              qz.mode === "exam"
                ? `<span class="timer-pill ${qz.remainingSec <= 300 ? "danger" : ""}" id="quiz-timer">⏱️ ${formatTime(qz.remainingSec)}</span>`
                : ""
            }
            <button class="btn btn-success btn-sm" id="btn-finish-side">✅ Bitir</button>
          </div>
        </div>

        <div class="quiz-progress-dots">${dotBtns}</div>

        <div class="quiz-card">
          <div class="quiz-meta">
            <div style="display:flex;align-items:center;gap:6px">
              <span class="badge badge-primary">Soru ${idx + 1} / ${qz.questions.length}</span>
              <span class="badge badge-neutral">Ünite ${q.unit || 1}</span>
            </div>
            <div style="display:flex;gap:6px">
              ${!picked ? `<button class="btn btn-sm" id="btn-reveal">👁️ Cevabı Gör</button>` : ""}
              <button class="btn btn-sm" id="btn-flag">${isFlagged ? "🚩" : "🏳️"}</button>
            </div>
          </div>

          <div class="q-stem">${formatStem(q.question)}</div>
          ${q.code ? `<pre class="code-block"><code>${escCode(q.code)}</code></pre>` : ""}

          <div class="options-list">${optionsHtml}</div>
          ${explainHtml}

          <div class="quiz-footer">
            <button class="btn" id="btn-prev" ${idx === 0 ? "disabled" : ""}>← Önceki</button>
            <div style="font-size:12.5px;color:var(--text-muted)"><span style="color:var(--success);font-weight:800">✔ ${qz.questions.filter((it, i) => qz.answers[i] === it.answer).length}</span> • <span style="color:var(--danger);font-weight:800">✘ ${qz.questions.filter((it, i) => qz.answers[i] && qz.answers[i] !== it.answer).length}</span> • <strong>${answeredCount}/${qz.questions.length}</strong></div>
            ${
              idx < qz.questions.length - 1
                ? `<button class="btn btn-primary" id="btn-next">Sonraki →</button>`
                : `<button class="btn btn-success" id="btn-finish">✅ Bitir</button>`
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderResult() {
    const qz = state.quiz;
    const r = qz.result;
    const course = getCourse(qz.courseId);
    const circleCls = r.score >= 50 ? "" : r.score >= 35 ? "warn" : "danger";
    const statusText =
      r.score >= 50
        ? "🎉 Harika! Doğrudan geçme bandındasın."
        : r.score >= 35
        ? "⚠️ Koşullu geçme bandı (35–49)."
        : "❌ 35 barajının altında — yanlışlarını incele!";

    const unitPills = [1, 2, 3, 4]
      .filter((u) => r.unitStats[u] && r.unitStats[u].t > 0)
      .map((u) => {
        const us = r.unitStats[u];
        const ratio = us.c / us.t;
        const bCls = ratio >= 0.7 ? "badge-success" : ratio >= 0.4 ? "badge-warn" : "badge-danger";
        return `<span class="badge ${bCls}">Ünite ${u}: ${us.c}/${us.t}</span>`;
      })
      .join(" ");

    const reviewCards = qz.questions
      .map((q, idx) => {
        const picked = qz.answers[idx];
        const status = !picked ? "blank" : picked === q.answer ? "correct" : "wrong";
        if (state.reviewFilter !== "all" && state.reviewFilter !== status) return "";

        const statusBadge =
          status === "correct"
            ? `<span class="badge badge-success">✅ Doğru (${picked})</span>`
            : status === "wrong"
            ? `<span class="badge badge-danger">❌ Yanlış (Sen: ${picked} • Doğru: ${q.answer})</span>`
            : `<span class="badge badge-warn">⬜ Boş (Doğru: ${q.answer})</span>`;

        return `
          <div class="review-card is-${status}">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px">
              <div style="display:flex;gap:6px">
                <span class="badge badge-primary">Soru ${idx + 1}</span>
                <span class="badge badge-neutral">Ünite ${q.unit || 1}</span>
              </div>
              ${statusBadge}
            </div>
            <div style="font-weight:700;margin-bottom:8px">${escHtml(q.question)}</div>
            ${q.code ? `<pre class="code-block"><code>${escCode(q.code)}</code></pre>` : ""}
            <div style="font-size:13.5px;margin-bottom:6px;color:var(--success);font-weight:600">
              Doğru Şık: ${q.answer}) ${escHtml(q.options[q.answer])}
            </div>
            ${
              status === "wrong"
                ? `<div style="font-size:13px;margin-bottom:6px;color:var(--danger)">Senin Seçimin: ${picked}) ${escHtml(q.options[picked])}</div>`
                : ""
            }
            <div style="font-size:13px;color:var(--text-muted);background:var(--surface-2);padding:9px 12px;border-radius:8px;border:1px solid var(--border)">
              <strong>Açıklama:</strong> ${escHtml(q.explanation)}
            </div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="result-hero">
        <div class="score-circle ${circleCls}">
          <div class="score-big">${r.score.toFixed(1)}</div>
          <div class="score-sub">100 ÜZERİNDEN</div>
        </div>
        <div>
          <div style="font-size:12px;font-weight:700;color:var(--text-muted)">${course ? course.name + " • " : ""}${escHtml(qz.title)}</div>
          <h2 style="font-size:20px;margin:2px 0 6px 0">${statusText}</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">${unitPills}</div>
          <div class="result-grid">
            <div class="metric-box"><div class="metric-v" style="color:var(--success)">${r.correct}</div><div class="metric-k">Doğru</div></div>
            <div class="metric-box"><div class="metric-v" style="color:var(--danger)">${r.wrong}</div><div class="metric-k">Yanlış</div></div>
            <div class="metric-box"><div class="metric-v" style="color:var(--warn)">${r.blank}</div><div class="metric-k">Boş</div></div>
            <div class="metric-box"><div class="metric-v" style="color:var(--primary-accent)">${r.net.toFixed(2)}</div><div class="metric-k">Net</div></div>
            <div class="metric-box"><div class="metric-v">${formatTime(r.elapsedSec)}</div><div class="metric-k">Süre</div></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
            <button class="btn btn-primary" id="btn-retry-quiz">🔄 Tekrar Çöz</button>
            <button class="btn" id="btn-open-analytics">📊 Yanlış Analizi</button>
            ${course ? `<button class="btn" id="btn-back-course">📚 Denemeler</button>` : ""}
          </div>
        </div>
      </div>

      <div class="filter-tabs">
        <button class="btn btn-sm ${state.reviewFilter === "all" ? "btn-primary" : ""}" data-rfilter="all">Tümü (${qz.questions.length})</button>
        <button class="btn btn-sm ${state.reviewFilter === "wrong" ? "btn-primary" : ""}" data-rfilter="wrong">❌ Yanlışlar (${r.wrong})</button>
        <button class="btn btn-sm ${state.reviewFilter === "blank" ? "btn-primary" : ""}" data-rfilter="blank">⬜ Boşlar (${r.blank})</button>
        <button class="btn btn-sm ${state.reviewFilter === "correct" ? "btn-primary" : ""}" data-rfilter="correct">✅ Doğrular (${r.correct})</button>
      </div>

      ${reviewCards || `<div class="review-card" style="text-align:center;color:var(--text-muted)">Bu filtrede soru yok.</div>`}
    `;
  }

  function render() {
    const app = document.getElementById("app");
    if (state.view === "home") app.innerHTML = renderHome();
    else if (state.view === "course") app.innerHTML = renderCourse();
    else if (state.view === "analytics") app.innerHTML = renderAnalytics();
    else if (state.view === "quiz") app.innerHTML = renderQuiz();
    else if (state.view === "result") app.innerHTML = renderResult();
    updateBottomNav();
    bindEvents();
  }

  function openGlobalWrongs() {
    const wrongQs = COURSES.flatMap((c) => getAllCourseQuestions(c)).filter((q) => store.wrongIds[q.id]);
    if (!wrongQs.length) {
      alert("Harika! Şu an yanlış havuzunda bekleyen soru yok.");
      return;
    }
    startQuiz({ courseId: null, title: `Yanlış Havuzu (${wrongQs.length} soru)`, questions: shuffle(wrongQs).slice(0, 20), mode: "practice" });
  }

  function bindEvents() {
    document.querySelectorAll("[data-open-course]").forEach((el) => {
      el.addEventListener("click", () => {
        state.courseId = el.getAttribute("data-open-course");
        state.view = "course";
        render();
        window.scrollTo({ top: 0 });
      });
    });

    document.querySelectorAll("[data-quick-shuffle]").forEach((el) => {
      el.addEventListener("click", () => {
        const cid = el.getAttribute("data-quick-shuffle");
        const c = getCourse(cid);
        const qs = shuffle(getAllCourseQuestions(c)).slice(0, 20);
        startQuiz({ courseId: cid, title: "Karışık 20 Soru Denemesi", questions: qs, mode: state.mode });
      });
    });

    const openAnalytics = document.getElementById("btn-open-analytics");
    if (openAnalytics) {
      openAnalytics.addEventListener("click", () => {
        stopTimer();
        state.view = "analytics";
        render();
        window.scrollTo({ top: 0 });
      });
    }

    const globalWrongs = document.getElementById("btn-global-wrongs");
    if (globalWrongs) globalWrongs.addEventListener("click", openGlobalWrongs);

    document.querySelectorAll("[data-drill-unit]").forEach((el) => {
      el.addEventListener("click", () => {
        const [cid, uStr] = el.getAttribute("data-drill-unit").split(":");
        const c = getCourse(cid);
        const u = Number(uStr);
        const qs = shuffle(getAllCourseQuestions(c).filter((q) => q.unit === u)).slice(0, 20);
        startQuiz({ courseId: cid, title: `Ünite ${u} Odak Çalışma (20 Soru)`, questions: qs, mode: "practice" });
      });
    });

    const backHome = document.getElementById("btn-back-home");
    if (backHome) {
      backHome.addEventListener("click", () => {
        stopTimer();
        state.view = "home";
        render();
      });
    }

    const backCourse = document.getElementById("btn-back-course");
    if (backCourse) {
      backCourse.addEventListener("click", () => {
        stopTimer();
        state.view = "course";
        render();
      });
    }

    document.querySelectorAll("[data-set-mode]").forEach((el) => {
      el.addEventListener("click", () => {
        state.mode = el.getAttribute("data-set-mode");
        render();
      });
    });

    document.querySelectorAll("[data-start-block]").forEach((el) => {
      el.addEventListener("click", () => {
        const bid = el.getAttribute("data-start-block");
        const c = getCourse(state.courseId);
        const blk = findBlock(c, bid);
        startQuiz({ courseId: c.id, blockId: blk.id, title: blk.title, questions: blk.questions, mode: state.mode });
      });
    });

    const courseWrongs = document.getElementById("btn-course-wrongs");
    if (courseWrongs) {
      courseWrongs.addEventListener("click", () => {
        const c = getCourse(state.courseId);
        const qs = getAllCourseQuestions(c).filter((q) => store.wrongIds[q.id]);
        startQuiz({ courseId: c.id, title: "Yanlış Yaptığım Sorular", questions: shuffle(qs), mode: "practice" });
      });
    }

    document.querySelectorAll("[data-unit-quiz]").forEach((el) => {
      el.addEventListener("click", () => {
        const unit = Number(el.getAttribute("data-unit-quiz"));
        const c = getCourse(state.courseId);
        const qs = getAllCourseQuestions(c).filter((q) => q.unit === unit);
        startQuiz({ courseId: c.id, title: `Ünite ${unit} (${qs.length} Soru)`, questions: qs, mode: state.mode });
      });
    });

    const quitBtn = document.getElementById("btn-quit-quiz");
    if (quitBtn) {
      quitBtn.addEventListener("click", () => {
        if (confirm("Sınavdan çıkmak istediğine emin misin?")) {
          stopTimer();
          state.view = state.courseId ? "course" : "home";
          render();
        }
      });
    }

    document.querySelectorAll("[data-pick]").forEach((el) => {
      el.addEventListener("click", () => {
        const letter = el.getAttribute("data-pick");
        const qz = state.quiz;
        if (!qz) return;
        if (qz.answers[qz.current]) return;
        qz.answers[qz.current] = letter;
        recordAnswer(qz.questions[qz.current], letter);
        saveStore();
        render();
      });
    });

    const clearPick = document.getElementById("btn-clear-pick");
    if (clearPick) {
      clearPick.addEventListener("click", () => {
        delete state.quiz.answers[state.quiz.current];
        render();
      });
    }

    const revealBtn = document.getElementById("btn-reveal");
    if (revealBtn) {
      revealBtn.addEventListener("click", () => {
        const q = state.quiz.questions[state.quiz.current];
        state.quiz.answers[state.quiz.current] = q.answer;
        render();
      });
    }

    const flagBtn = document.getElementById("btn-flag");
    if (flagBtn) {
      flagBtn.addEventListener("click", () => {
        const i = state.quiz.current;
        if (state.quiz.flags[i]) delete state.quiz.flags[i];
        else state.quiz.flags[i] = true;
        render();
      });
    }

    const prevBtn = document.getElementById("btn-prev");
    if (prevBtn) {
      prevBtn.addEventListener("click", () => {
        if (state.quiz.current > 0) {
          state.quiz.current--;
          render();
        }
      });
    }

    const nextBtn = document.getElementById("btn-next");
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        if (state.quiz.current < state.quiz.questions.length - 1) {
          state.quiz.current++;
          render();
        }
      });
    }

    document.querySelectorAll("[data-jump]").forEach((el) => {
      el.addEventListener("click", () => {
        state.quiz.current = Number(el.getAttribute("data-jump"));
        render();
      });
    });

    const finishFn = () => {
      const qz = state.quiz;
      const blankCount = qz.questions.length - Object.keys(qz.answers).length;
      if (blankCount > 0 && !confirm(`${blankCount} adet boş sorun var. Sınavı bitirmek istediğine emin misin?`)) return;
      finishQuiz(false);
    };
    const f1 = document.getElementById("btn-finish");
    const f2 = document.getElementById("btn-finish-side");
    if (f1) f1.addEventListener("click", finishFn);
    if (f2) f2.addEventListener("click", finishFn);

    const retryBtn = document.getElementById("btn-retry-quiz");
    if (retryBtn) {
      retryBtn.addEventListener("click", () => {
        const qz = state.quiz;
        startQuiz({ courseId: qz.courseId, blockId: qz.blockId, title: qz.title, questions: qz.questions, mode: qz.mode });
      });
    }

    document.querySelectorAll("[data-rfilter]").forEach((el) => {
      el.addEventListener("click", () => {
        state.reviewFilter = el.getAttribute("data-rfilter");
        render();
      });
    });
  }

  // Global navbar & bottom tab bindings
  document.getElementById("btn-home").addEventListener("click", () => {
    if (state.view === "quiz" && !confirm("Aktif sınavdan çıkılsın mı?")) return;
    stopTimer();
    state.view = "home";
    render();
  });

  const navAnalytics = document.getElementById("btn-nav-analytics");
  if (navAnalytics) {
    navAnalytics.addEventListener("click", () => {
      if (state.view === "quiz" && !confirm("Aktif sınavdan çıkılsın mı?")) return;
      stopTimer();
      state.view = "analytics";
      render();
    });
  }

  document.querySelectorAll(".bnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.getAttribute("data-tab");
      if (tab === "home") {
        stopTimer();
        state.view = "home";
        render();
      } else if (tab === "analytics") {
        stopTimer();
        state.view = "analytics";
        render();
      } else if (tab === "wrongs") {
        openGlobalWrongs();
      }
      window.scrollTo({ top: 0 });
    });
  });

  document.getElementById("btn-theme").addEventListener("click", () => {
    store.theme = store.theme === "dark" ? "light" : "dark";
    saveStore();
    applyTheme();
  });

  document.getElementById("btn-reset").addEventListener("click", () => {
    if (confirm("Tüm puanlar ve yanlış analizi verileri sıfırlansın mı?")) {
      store = { theme: store.theme, blockScores: {}, wrongIds: {}, solvedIds: {}, qStats: {} };
      saveStore();
      stopTimer();
      state.view = "home";
      render();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (state.view !== "quiz" || !state.quiz) return;
    const key = e.key.toUpperCase();
    if (["A", "B", "C", "D", "E"].includes(key)) {
      const btn = document.querySelector(`[data-pick="${key}"]`);
      if (btn && !btn.disabled) btn.click();
    } else if (e.key === "ArrowRight") {
      const n = document.getElementById("btn-next");
      if (n) n.click();
    } else if (e.key === "ArrowLeft") {
      const p = document.getElementById("btn-prev");
      if (p) p.click();
    } else if (e.key === " " && false) {
      e.preventDefault();
      delete state.quiz.answers[state.quiz.current];
      render();
    }
  });

  applyTheme();
  render();
})();

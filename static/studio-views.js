// Three presentations of the existing workspace. Inputs and basket rows are
// moved, never cloned, so every view uses the same draft and export policy.
const VIEW_KEY = "hwpmake.premium.view.v1";
const VIEWS = ["edit", "paper", "order"];

export function previewNumberedStem(problem, outputLabel) {
  const label = String(outputLabel || "—");
  const original = String(problem?.number || "").trim();
  const stem = String(problem?.stem || "문항을 확인할 수 없습니다.");
  const heading = /^(\s*)\[\s*(\d{1,3})\s*[~∼～\-–]\s*(\d{1,3})\s*\]/.exec(stem);
  const shared = problem?.layout?.shared_passage;
  if (/^\d{1,3}$/.test(original) && heading
      && problem?.layout?.block_type === "problem_with_shared_passage"
      && Array.isArray(shared?.range) && shared.range.length === 2
      && Number(heading[2]) === Number(shared.range[0])
      && Number(heading[3]) === Number(shared.range[1])
      && Number(shared.range[0]) <= Number(original) && Number(original) <= Number(shared.range[1])) {
    const marker = new RegExp(`(^[ \\t]*(?:문제[ \\t]*)?)(${original})([ \\t]*[.)](?:[ \\t]+|(?=\\r?$)))`, "gm");
    const matches = [...stem.matchAll(marker)];
    if (matches.length === 1) {
      if (label === original) return stem;
      const match = matches[0];
      const start = match.index + match[1].length;
      const renumbered = stem.slice(0, start) + label + stem.slice(start + original.length);
      return heading[1] + `[${label}]` + renumbered.slice(heading[0].length);
    }
  }
  if (/^\s*\[\s*\d+\s*[~∼\-–]\s*\d+\s*\]?\s*$/.test(original)) return stem;
  // Strip only the known, delimited source label. Decimals and expressions
  // such as '27.5' or '27.+x' remain ordinary question content.
  const body = /^\d{1,3}$/.test(original)
    ? stem.replace(new RegExp(`^[ \\t]*(?:문제[ \\t]*)?${original}[ \\t]*[.)](?:[ \\t]+|(?=\\r?\\n|$))`), "")
    : stem;
  return `${label}. ${body}`;
}

const CIRCLED = ["①", "②", "③", "④", "⑤"];

// A typed 1~5 becomes the circled choice; anything else is kept as written.
export function normalizeAnswer(value) {
  const text = String(value ?? "").trim().slice(0, 50);
  return /^[1-5]$/.test(text) ? CIRCLED[Number(text) - 1] : text;
}

// Problems (other than the moved one) whose output label differs after a move.
export function numberChanges(before, after, movedId) {
  const changed = new Map();
  for (const [id, label] of after) {
    if (id !== movedId && before.has(id) && before.get(id) !== label) changed.set(id, before.get(id));
  }
  return changed;
}

export function createViewTransition({ active, save, apply, failed }) {
  let revision = 0;
  return async (next) => {
    if (!VIEWS.includes(next) || !active()) return false;
    const request = ++revision;
    const saved = await save();
    if (request !== revision || !active()) return false;
    if (!saved) { failed(); return false; }
    apply(next);
    return true;
  };
}

export function createStudioViews(api) {
  const { state, els } = api;
  const byId = (id) => document.getElementById(id);
  const buttons = [...document.querySelectorAll("[data-studio-view]")];
  let mounted = false;
  let view = "edit";
  let settings;
  let activeHeading;
  // Paper-view change marks stay until the numbering changes again.
  let marks = null;

  function disclosure(node, title) {
    if (!node) return;
    const details = document.createElement("details");
    details.className = "studio-disclosure";
    const summary = document.createElement("summary");
    summary.textContent = title;
    node.before(details);
    details.append(summary, node);
    return details;
  }

  function wire() {
    mounted = true;
    document.body.classList.add("studio-ready");
    byId("studioSourceHost").append(document.querySelector(".source-pane"));
    settings = document.querySelector(".preview-controls");
    const numbering = settings.querySelector(".numbering-controls");
    settings.prepend(numbering);
    numbering.after(textNode("h3", "studio-output-heading", "출력 설정"));
    byId("studioTitleHost").append(els.exportTitle.closest("label"));
    byId("studioHeaderActions").append(els.previewButton, els.exportButton);
    byId("studioUtilities").append(els.simpleModeButton, els.editorSessionButton,
      els.shortcutHelpButton, els.aiStatusButton);
    const compactHeader = window.matchMedia("(max-width: 640px)");
    const placeRenderAction = () => {
      if (compactHeader.matches) byId("studioUtilities").prepend(els.previewButton);
      else byId("studioHeaderActions").prepend(els.previewButton);
    };
    compactHeader.addEventListener("change", placeRenderAction);
    placeRenderAction();
    document.querySelector(".app-shell").append(els.layoutPlanWarnings, document.querySelector(".preview-footer"));
    byId("studioOrderList").append(els.basketList);
    document.querySelector(".preview-note").textContent = "구성 미리보기는 추정 배치입니다. 실제 페이지는 HWPX 렌더 보기에서 확인하세요.";
    document.querySelector(".preview-pane .pane-titlebar h2").textContent = "구성 미리보기";

    activeHeading = document.createElement("div");
    activeHeading.className = "studio-active-heading";
    els.editorForm.prepend(activeHeading);
    const metadata = disclosure(document.querySelector(".editor-meta-strip"), "문항 정보");
    const recognition = disclosure(byId("contentInspector"), "인식 내용 확인");
    disclosure(document.querySelector(".secondary-side"), "정답·해설");
    const ai = disclosure(document.querySelector(".ai-assistant"), "AI 문항 도구");
    ai.before(metadata, recognition);
    els.editNumber.closest("label").querySelector("span").textContent = "원번호";

    for (const [modalId, closeId] of [["studioSourceModal", "studioSourceClose"], ["studioSettingsModal", "studioSettingsClose"]]) {
      const modal = byId(modalId);
      byId(closeId).addEventListener("click", () => api.closeModal(modal));
      modal.addEventListener("click", (event) => { if (event.target === modal) api.closeModal(modal); });
    }
    byId("studioAddSource").addEventListener("click", () => openSources());
    byId("studioEditSelected").addEventListener("click", () => setView("edit"));
    byId("studioOpenSettings").addEventListener("click", () => {
      if (view === "order") { els.numberingMode.focus(); return; }
      api.openModal(byId("studioSettingsModal"), byId("studioOpenSettings"), els.numberingMode);
    });
    buttons.forEach((button) => button.addEventListener("click", () => setView(button.dataset.studioView)));
    document.querySelector(".studio-view-switcher").addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const index = buttons.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? 2 : (index + (event.key === "ArrowRight" ? 1 : 2)) % 3;
      buttons[next].focus();
      setView(VIEWS[next]);
    });
    byId("studioPaperUp").addEventListener("click", () => movePaper(selectedIndex(), selectedIndex() - 1));
    byId("studioPaperDown").addEventListener("click", () => movePaper(selectedIndex(), selectedIndex() + 1));
    byId("studioPaperPosition").addEventListener("change", (event) => {
      const target = Math.round(Number(event.target.value)) - 1;
      if (!movePaper(selectedIndex(), Math.max(0, Math.min(target, state.basket.length - 1)))) syncPaperBar();
    });
    byId("studioPaperRemove").addEventListener("click", () => {
      const index = selectedIndex();
      const entry = state.basket[index];
      if (!entry) return;
      const problem = api.resolveBasketProblem(entry);
      api.removeBasketEntry(entry.id);
      const next = state.basket[Math.min(index, state.basket.length - 1)];
      announce(`원본 ${problem?.number || "번호 없음"}번을 시험지에서 뺐습니다.`);
      if (next) selectPaper(next.id, { focus: true });
    });
    byId("studioPaperBar").addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      focusPaperQuestion(state.activeId);
    });
    for (const control of [els.exportTemplate, els.exportFormat, els.exportAnswerSheet]) {
      control.addEventListener("change", refresh);
    }
    // Keep source import available through existing shortcut/workflow controls.
    byId("studioSourceHost").addEventListener("click", (event) => {
      if (event.target.closest(".problem-row")) refresh();
    });
  }

  function applyView(next) {
    view = next;
    document.body.dataset.studioView = view;
    // Legacy canvas sizing still owns zoom and panning; the new grid owns panels.
    state.panelLayout.sourceCollapsed = false;
    state.panelLayout.previewCollapsed = false;
    byId(view === "order" ? "studioInspector" : "studioSettingsHost").append(settings);
    buttons.forEach((button) => {
      const selected = button.dataset.studioView === view;
      button.setAttribute("aria-pressed", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    byId("studioEditSelected").hidden = view === "edit";
    byId("studioOpenSettings").hidden = view === "order";
    if (view !== "paper") marks = null;
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* A session can work without storage. */ }
    refresh();
    if (view === "paper") {
      state.paperBaseWidth = 720;
      state.paperViewportMode = window.matchMedia("(max-width: 980px)").matches ? "mobile" : "desktop";
      window.requestAnimationFrame(() => api.fitPreviewToStage({ announce: false }));
    }
  }

  // A failed save keeps the view and draft; rapid switches apply only the last request.
  const setView = createViewTransition({ active,
    save: () => api.flushActiveDraft({ quiet: true }), apply: applyView,
    failed: () => api.toast("문항을 저장하지 못했습니다. 편집 내용을 확인한 뒤 다시 전환해 주세요."),
  });

  function openSources() {
    if (!active()) return;
    api.setSideMode("source");
    api.openModal(byId("studioSourceModal"), byId("studioAddSource"), byId("sourceTab"));
  }

  function textNode(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function refresh() {
    if (!mounted || !active()) return;
    const nav = byId("studioQuestionNav");
    const focusedId = nav.contains(document.activeElement) ? document.activeElement.dataset.problemId : null;
    nav.replaceChildren();
    byId("studioNavCount").textContent = `${state.basket.length}문항`;
    byId("studioEditSelected").disabled = !state.activeId;
    const emptyOrder = els.basketList.querySelector(".basket-empty");
    if (emptyOrder) emptyOrder.textContent = "자료 추가에서 문항을 담으면 이곳에서 순서를 정할 수 있습니다.";
    if (!state.basket.length) nav.append(textNode("p", "studio-nav-empty", "자료를 추가해 첫 문항을 담아보세요."));
    state.basket.forEach((entry, index) => {
      const problem = api.resolveBasketProblem(entry);
      const row = document.createElement("button");
      row.type = "button";
      row.className = "studio-question-link";
      row.dataset.problemId = String(entry.id);
      row.setAttribute("aria-current", String(state.activeId === entry.id));
      row.disabled = Boolean(entry.availability || !problem);
      const number = api.outputNumber(problem, index) || "—";
      row.append(textNode("span", "studio-nav-number", number.padStart(2, "0")));
      const copy = document.createElement("span");
      copy.className = "studio-nav-copy";
      copy.append(textNode("span", "studio-nav-title", problem?.title || (problem?.stem || entry.label).slice(0, 70)),
        textNode("small", "studio-nav-source", problem ? `원본 ${problem.number || "번호 없음"}` : "문항 확인 필요"));
      row.append(copy);
      row.addEventListener("click", async () => { await api.selectProblem(entry.id); refresh(); });
      nav.append(row);
    });
    if (focusedId) nav.querySelector(`[data-problem-id="${Number(focusedId)}"]`)?.focus({ preventScroll: true });

    const selected = state.basket.findIndex((entry) => entry.id === state.activeId);
    const problem = state.problemById.get(state.activeId);
    activeHeading.replaceChildren(
      textNode("strong", "studio-active-number", selected >= 0 ? String(api.outputNumber(problem, selected) || "—").padStart(2, "0") : "문항"),
      textNode("span", "studio-active-source", `원본 ${problem?.number || "번호 없음"}${problem?.subject ? ` · ${problem.subject}` : ""}`),
    );
    for (const row of els.basketList.querySelectorAll(".basket-row")) {
      const index = Number(row.dataset.index);
      const entry = state.basket[index];
      const item = api.resolveBasketProblem(entry);
      let number = row.querySelector(".studio-order-number");
      if (!number) {
        number = textNode("strong", "studio-order-number", "");
        row.querySelector(".basket-body").before(number);
      }
      number.textContent = String(api.outputNumber(item, index) || "—").padStart(2, "0");
      number.setAttribute("aria-label", `출력 번호 ${number.textContent}`);
      row.querySelector(".basket-label").textContent = `원본 ${item?.number || "번호 없음"} · ${item?.title || entry.label}`;
      row.classList.toggle("studio-selected", entry?.id === state.activeId);
    }
    syncPaperBar();
    if (view === "paper") renderDocument();
  }

  function selectedIndex() { return state.basket.findIndex((entry) => entry.id === state.activeId); }

  function labels() {
    return new Map(state.basket.map((entry, index) => [entry.id, String(api.outputNumber(api.resolveBasketProblem(entry), index) || "—")]));
  }

  function announce(text) {
    const status = byId("studioPaperStatus");
    status.textContent = "";
    window.requestAnimationFrame(() => { status.textContent = text; });
  }

  function syncPaperBar() {
    const bar = byId("studioPaperBar");
    if (!bar) return;
    const index = selectedIndex();
    // Always shown in the paper view so selecting never shifts the paper.
    bar.hidden = view !== "paper" || !state.basket.length;
    if (bar.hidden) return;
    const controls = ["studioPaperUp", "studioPaperDown", "studioPaperPosition", "studioPaperRemove"].map(byId);
    if (index < 0) {
      byId("studioPaperBarNumber").textContent = "—";
      byId("studioPaperBarSource").textContent = "문항을 누르면 여기서 옮기거나 뺄 수 있습니다.";
      controls.forEach((control) => { control.disabled = true; });
      byId("studioPaperPosition").value = "";
      byId("studioPaperCount").textContent = "";
      return;
    }
    byId("studioPaperPosition").disabled = false;
    byId("studioPaperRemove").disabled = false;
    const entry = state.basket[index];
    const problem = api.resolveBasketProblem(entry);
    byId("studioPaperBarNumber").textContent = `${api.outputNumber(problem, index) || "—"}번`;
    byId("studioPaperBarSource").textContent = `원본 ${problem?.number || "번호 없음"} · ${problem?.title || entry.label}`;
    const up = byId("studioPaperUp");
    const down = byId("studioPaperDown");
    const focused = document.activeElement;
    up.disabled = index === 0;
    down.disabled = index === state.basket.length - 1;
    // The bar never moves, so focus stays on the button; only a newly disabled one hands it over.
    if (focused === up && up.disabled && !down.disabled) down.focus();
    if (focused === down && down.disabled && !up.disabled) up.focus();
    const position = byId("studioPaperPosition");
    position.max = String(state.basket.length);
    position.setAttribute("aria-label", `위치, 전체 ${state.basket.length}개 중`);
    if (document.activeElement !== position) position.value = String(index + 1);
    byId("studioPaperCount").textContent = `/ ${state.basket.length}`;
  }

  function movePaper(from, to) {
    if (from < 0 || to < 0 || to >= state.basket.length || from === to) return false;
    const before = labels();
    const entry = state.basket[from];
    api.moveBasketItem(from, to);
    const after = labels();
    marks = { moved: entry.id, changed: numberChanges(before, after, entry.id), after };
    renderDocument();
    syncPaperBar();
    const problem = api.resolveBasketProblem(entry);
    const changed = marks.changed.size ? ` 번호가 바뀐 문항 ${marks.changed.size}개, 정답 순서도 같이 바뀌었습니다.` : "";
    announce(`원본 ${problem?.number || "번호 없음"}번을 ${to + 1}번째로 옮겼습니다. 출력 ${after.get(entry.id)}번.${changed}`);
    return true;
  }

  async function selectPaper(id, { focus = false } = {}) {
    await api.selectProblem(id);
    refresh();
    if (focus) focusPaperQuestion(id);
  }

  function focusPaperQuestion(id) {
    byId("studioDocumentContent").querySelector(`[data-problem-id="${Number(id)}"]`)?.focus();
  }

  function renderDocument() {
    const content = byId("studioDocumentContent");
    const focusedQuestion = content.contains(document.activeElement) ? document.activeElement.dataset.problemId : null;
    const focusedAnswer = content.contains(document.activeElement) ? document.activeElement.dataset.answerId : null;
    const current = labels();
    // Any later change of numbers (add, remove, start number) retires the marks.
    if (marks && [...current].some(([id, label]) => marks.after.has(id) && marks.after.get(id) !== label)) marks = null;
    els.paperLayoutHint.textContent = "구성 확인용 추정 배치 · 최종 줄바꿈과 쪽수는 출력 파일에서 확인하세요.";
    content.replaceChildren();
    content.classList.toggle("two-column", api.currentExportTemplate()?.columns === 2);
    if (!state.basket.length) content.append(textNode("p", "studio-document-empty", "시험지에 담은 문항이 없습니다."));
    state.basket.forEach((entry, index) => {
      const problem = api.resolveBasketProblem(entry);
      const item = document.createElement("article");
      item.className = "studio-document-question";
      const label = current.get(entry.id);
      if (problem && !entry.availability) {
        item.tabIndex = 0;
        item.dataset.problemId = String(entry.id);
        item.setAttribute("aria-current", String(state.activeId === entry.id));
        item.classList.toggle("is-selected", state.activeId === entry.id);
        item.addEventListener("click", () => { if (state.activeId !== entry.id) selectPaper(entry.id); });
        item.addEventListener("keydown", (event) => {
          if (event.target !== item) return;
          if (event.key === "Enter") { event.preventDefault(); selectPaper(entry.id, { focus: true }); }
          if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            const at = state.basket.findIndex((row) => row.id === entry.id);
            if (movePaper(at, at + (event.key === "ArrowUp" ? -1 : 1))) focusPaperQuestion(entry.id);
          }
        });
      }
      if (marks?.moved === entry.id) {
        item.classList.add("is-moved");
        item.append(textNode("span", "studio-change-chip", "방금 옮김"));
      } else if (marks?.changed.has(entry.id)) {
        item.classList.add("is-changed");
        item.append(textNode("span", "studio-change-chip", `번호 바뀜 ${marks.changed.get(entry.id)}→${label}`));
      }
      item.append(textNode("p", "studio-document-stem", previewNumberedStem(problem, api.outputNumber(problem, index))));
      if (problem?.choices?.length) {
        const choices = document.createElement("ol");
        choices.className = "studio-document-choices";
        problem.choices.forEach((choice) => choices.append(textNode("li", "", choice)));
        item.append(choices);
      }
      for (const table of problem?.tables || []) {
        const grid = document.createElement("table");
        for (const cells of table) {
          const row = document.createElement("tr");
          for (const cell of cells) row.append(textNode("td", "", String(cell)));
          grid.append(row);
        }
        item.append(grid);
      }
      for (const url of problem?.image_urls || []) {
        const image = document.createElement("img");
        image.src = url;
        image.alt = `${index + 1}번째 문항 이미지`;
        image.addEventListener("load", () => api.updatePaperCanvasSize({ preserveCenter: true }), { once: true });
        item.append(image);
      }
      content.append(item);
    });
    if (state.basket.length) content.append(renderAnswers(current));
    if (focusedQuestion) focusPaperQuestion(focusedQuestion);
    if (focusedAnswer) content.querySelector(`[data-answer-id="${Number(focusedAnswer)}"]`)?.focus();
    window.requestAnimationFrame(() => api.updatePaperCanvasSize({ preserveCenter: true }));
  }

  // This exam's answers. Edited in place (no re-render) so Tab moves on naturally.
  function renderAnswers(current) {
    const section = document.createElement("section");
    section.className = "studio-document-answers";
    section.setAttribute("aria-labelledby", "studioAnswersHeading");
    const heading = textNode("h3", "studio-answers-heading", "빠른 정답");
    heading.id = "studioAnswersHeading";
    const note = textNode("p", "studio-answers-note", `${els.exportAnswerSheet.checked ? "정답·해설지에 이 정답이 들어갑니다." : "정답·해설지 포함을 켜면 출력에 들어갑니다."} 이 시험지에만 저장하고 원본 문항은 바꾸지 않습니다. 1~5를 입력하면 ①~⑤로 바뀝니다.`);
    const list = document.createElement("ol");
    list.className = "studio-answer-list";
    state.basket.forEach((entry, index) => {
      const problem = api.resolveBasketProblem(entry);
      const label = current.get(entry.id);
      const row = document.createElement("li");
      row.className = "studio-answer-row";
      if (marks?.moved === entry.id || marks?.changed.has(entry.id)) row.classList.add("is-changed");
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 50;
      input.dataset.answerId = String(entry.id);
      input.value = entry.answer || "";
      input.placeholder = problem?.answer || "정답 미입력";
      input.id = `studioAnswer${entry.id}`;
      const name = document.createElement("label");
      name.htmlFor = input.id;
      name.append(textNode("span", "studio-answer-number", `${label}.`), textNode("span", "visually-hidden", ` 원본 ${problem?.number || "번호 없음"}번 정답`));
      const origin = textNode("small", "studio-answer-origin", "");
      const showOrigin = () => {
        origin.textContent = entry.answer && problem?.answer && entry.answer !== problem.answer ? `원본 ${problem.answer}` : "";
        row.classList.toggle("is-empty", !entry.answer && !problem?.answer);
      };
      showOrigin();
      input.addEventListener("change", () => {
        const value = normalizeAnswer(input.value);
        input.value = value;
        if (value) entry.answer = value; else delete entry.answer;
        showOrigin();
        api.persistBasket();
      });
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        input.dispatchEvent(new Event("change"));
        list.querySelectorAll("input")[index + 1]?.focus();
      });
      row.append(name, input, origin);
      if (els.exportAnswerSheet.checked && problem?.explanation) row.append(textNode("small", "studio-answer-explanation", problem.explanation));
      list.append(row);
    });
    section.append(heading, note, list);
    return section;
  }

  function active() { return state.workspaceStage === "editor" && state.session?.authenticated === true; }
  function enter() {
    if (!active()) return;
    if (!mounted) wire();
    try { const saved = localStorage.getItem(VIEW_KEY); if (VIEWS.includes(saved)) view = saved; } catch { /* Default edit. */ }
    applyView(view);
  }
  return { active, enter, refresh, setView, openSources };
}

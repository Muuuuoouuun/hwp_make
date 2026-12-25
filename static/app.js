import { initSimpleHelp } from "./simple-help.js";

import { createStudioViews } from "./studio-views.js?v=3";
import { createExamSync, renderExamList, savedTime } from "./premium-exams.js?v=4";

const DEFAULT_EXPORT_TITLE = "새 시험지";
// 간단 변환이 인식 문항으로 HWPX를 만들 때 쓰는 서식(비 PDF 변환과 PDF 폴백이 함께 쓴다).
// "simple": 원번호·원문자 선지 유지, 문항별 정답·해설 대신 끝 정답표(app/exam_templates.py).
const SIMPLE_EXPORT_TEMPLATE = "simple";
const WORKSPACE_LAYOUT_KEY = "hwp-make:workspace-layout-v2";
const PREVIEW_ZOOM_MIN = 0.5;
const PREVIEW_ZOOM_MAX = 2;
const PREVIEW_ZOOM_STEP = 0.1;
const ACTUAL_PREVIEW_ZOOM_MIN = 0.25;
const ACTUAL_PREVIEW_ZOOM_MAX = 2;
const ACTUAL_PREVIEW_ZOOM_STEP = 0.1;
const MAX_CLIENT_UPLOAD_BYTES = 64 * 1024 * 1024;
const PREMIUM_NUMBERING_KEY = "hwpmake.premium.numbering.v1";

function isPremiumWorkspace() {
  return state.workspaceStage === "editor" && state.session?.authenticated === true;
}

const state = {
  workspaceStage: "input",
  // 서버에 rhwp 변환 도구가 있으면 간단 변환·스튜디오의 기본 결과는 한글(HWP) 파일이다.
  hwpExportAvailable: false,
  exportFormatTouched: false,
  session: { authenticated: false, user: null, setup_required: false },
  sessionBusy: false,
  sessionRequestId: 0,
  recognizedProblems: [],
  recognizedNotices: [],
  recognizedFile: null,
  selectedFile: null,
  recognitionController: null,
  recognitionRequestId: 0,
  editorSourceFile: null,
  editorOpening: false,
  problems: [],
  problemsTotal: 0,
  problemsHasMore: false,
  problemById: new Map(),
  basket: [], // 내보내기 순서를 유지하는 [{id, label}] 목록
  activeId: null,
  templates: [],
  exports: [], // 내보내기 기록 [{name, size, modified, format, url}]
  exportsError: null,
  lastDefaultTitle: DEFAULT_EXPORT_TITLE,
  sideMode: "source",
  activeMathField: null,
  problemsRequestId: 0,
  collecting: false,
  importController: null,
  conversionBusy: false,
  nativeMathTouched: false,
  draftDirty: false,
  draftRevision: 0,
  savingDraft: false,
  savingDraftPromise: null,
  aiStatus: null,
  aiBusy: false,
  panelLayout: {
    sourceWidth: 280,
    previewWidth: 400,
    sourceCollapsed: false,
    previewCollapsed: false,
  },
  previewZoom: 1,
  previewFit: false,
  paperBaseWidth: 0,
  paperViewportMode: null,
  panMode: false,
  spacePanning: false,
  panPointer: null,
  panelResize: null,
  layoutFrame: null,
  mobilePane: "source",
  aiAction: null,
  lastModalTrigger: null,
  orderDraft: [],
  actualPreviewPages: [],
  actualPreviewPageIndex: 0,
  actualPreviewZoom: 1,
  actualPreviewFit: true,
  actualPreviewNaturalWidth: 0,
  actualPreviewNaturalHeight: 0,
  simpleConversionBusy: false,
  simpleCancelRequested: false,
  simpleFailure: "",
  simpleLayoutError: null,
  simpleNotices: [],
  simpleLastArtifact: null,
  numberingMode: "sequential",
  startNumber: 1,
  duplicateConfirmationKey: "",
};

const els = {
  sessionButton: document.querySelector("#sessionButton"),
  editorSessionButton: document.querySelector("#editorSessionButton"),
  sessionModal: document.querySelector("#sessionModal"),
  sessionForm: document.querySelector("#sessionForm"),
  sessionTitle: document.querySelector("#sessionTitle"),
  sessionDescription: document.querySelector("#sessionDescription"),
  sessionNameField: document.querySelector("#sessionNameField"),
  sessionName: document.querySelector("#sessionName"),
  sessionPasswordField: document.querySelector("#sessionPasswordField"),
  sessionPassword: document.querySelector("#sessionPassword"),
  sessionStatus: document.querySelector("#sessionStatus"),
  sessionClose: document.querySelector("#sessionClose"),
  sessionSubmit: document.querySelector("#sessionSubmit"),
  sessionLogout: document.querySelector("#sessionLogout"),
  sessionResume: document.querySelector("#sessionResume"),
  sessionRefresh: document.querySelector("#sessionRefresh"),
  studioPlanLabel: document.querySelector("#studioPlanLabel"),
  sessionLink: document.querySelector("#sessionLink"),
  sessionLinkCode: document.querySelector("#sessionLinkCode"),
  sessionLinkOpen: document.querySelector("#sessionLinkOpen"),
  examSaveStatus: document.querySelector("#examSaveStatus"),
  examSaveAnnounce: document.querySelector("#examSaveAnnounce"),
  examSaveRetry: document.querySelector("#examSaveRetry"),
  examConflict: document.querySelector("#examConflict"),
  examConflictText: document.querySelector("#examConflictText"),
  examCloud: document.querySelector("#examCloud"),
  examCloudText: document.querySelector("#examCloudText"),
  examCloudNow: document.querySelector("#examCloudNow"),
  examCloudToggle: document.querySelector("#examCloudToggle"),
  examReloadLatest: document.querySelector("#examReloadLatest"),
  examKeepCopy: document.querySelector("#examKeepCopy"),
  studioMyExams: document.querySelector("#studioMyExams"),
  examListModal: document.querySelector("#examListModal"),
  examListClose: document.querySelector("#examListClose"),
  examListStatus: document.querySelector("#examListStatus"),
  examList: document.querySelector("#examList"),
  examListRecover: document.querySelector("#examListRecover"),
  examListNew: document.querySelector("#examListNew"),
  simpleRecognitionSummary: document.querySelector("#simpleRecognitionSummary"),
  simpleRecognitionCount: document.querySelector("#simpleRecognitionCount"),
  simpleRecognitionNote: document.querySelector("#simpleRecognitionNote"),
  simpleActions: document.querySelector("#simpleActions"),
  simpleRecognizeRetry: document.querySelector("#simpleRecognizeRetry"),
  simpleHistory: document.querySelector("#simpleHistory"),
  simpleFooter: document.querySelector("#simpleFooter"),
  simpleConverter: document.querySelector("#simpleConverter"),
  simpleHelpButton: document.querySelector("#simpleHelpButton"),
  simpleStudioButton: document.querySelector("#simpleStudioButton"),
  simpleModeButton: document.querySelector("#simpleModeButton"),
  simpleMathAi: document.querySelector("#simpleMathAi"),
  simpleMathAiOption: document.querySelector("#simpleMathAiOption"),
  simpleCancelButton: document.querySelector("#simpleCancelButton"),
  simpleQualityNote: document.querySelector("#simpleQualityNote"),
  simpleResultActions: document.querySelector("#simpleResultActions"),
  simpleHistoryList: document.querySelector("#simpleHistoryList"),
  simpleFileInput: document.querySelector("#simpleFileInput"),
  simpleDropzone: document.querySelector("#simpleDropzone"),
  simpleSelectedFile: document.querySelector("#simpleSelectedFile"),
  simpleFileName: document.querySelector("#simpleFileName"),
  simpleFileMeta: document.querySelector("#simpleFileMeta"),
  simpleFileRemove: document.querySelector("#simpleFileRemove"),
  simpleConvertButton: document.querySelector("#simpleConvertButton"),
  simpleConversionStatus: document.querySelector("#simpleConversionStatus"),
  simpleConversionStatusText: document.querySelector("#simpleConversionStatusText"),
  statusText: document.querySelector("#statusText"),
  workspace: document.querySelector(".workspace"),
  appShell: document.querySelector(".app-shell"),
  saveStatus: document.querySelector("#saveStatus"),
  shortcutHelpButton: document.querySelector("#shortcutHelpButton"),
  viewPresetButtons: document.querySelectorAll("[data-view-preset]"),
  workflowSteps: document.querySelectorAll("[data-workflow-step]"),
  flowProblemCount: document.querySelector("#flowProblemCount"),
  flowBasketCount: document.querySelector("#flowBasketCount"),
  inputModeButtons: document.querySelectorAll("[data-input-mode]"),
  inputModePanels: document.querySelectorAll("[data-input-panel]"),
  sideSwitchButtons: document.querySelectorAll("[data-side-mode]"),
  sidePanes: document.querySelectorAll("[data-side-pane]"),
  mathInsertButtons: document.querySelectorAll("[data-math-insert]"),
  importKind: document.querySelector("#importKind"),
  fileInput: document.querySelector("#fileInput"),
  fileName: document.querySelector("#fileName"),
  dropzone: document.querySelector("#dropzone"),
  importButton: document.querySelector("#importButton"),
  quickImportButton: document.querySelector("#quickImportButton"),
  layoutExportButton: document.querySelector("#layoutExportButton"),
  importProgress: document.querySelector("#importProgress"),
  importProgressText: document.querySelector("#importProgressText"),
  cancelImportButton: document.querySelector("#cancelImportButton"),
  layoutMathAi: document.querySelector("#layoutMathAi"),
  collectUrl: document.querySelector("#collectUrl"),
  collectButton: document.querySelector("#collectButton"),
  quickCollectButton: document.querySelector("#quickCollectButton"),
  metaSubject: document.querySelector("#metaSubject"),
  metaUnit: document.querySelector("#metaUnit"),
  metaTags: document.querySelector("#metaTags"),
  manualTitle: document.querySelector("#manualTitle"),
  manualStem: document.querySelector("#manualStem"),
  manualButton: document.querySelector("#manualButton"),
  quickManualButton: document.querySelector("#quickManualButton"),
  problemList: document.querySelector("#problemList"),
  countBadge: document.querySelector("#countBadge"),
  libraryProblemHint: document.querySelector("#libraryProblemHint"),
  libraryBasketHint: document.querySelector("#libraryBasketHint"),
  searchInput: document.querySelector("#searchInput"),
  sourceFilter: document.querySelector("#sourceFilter"),
  selectedText: document.querySelector("#selectedText"),
  selectAllButton: document.querySelector("#selectAllButton"),
  clearSelectionButton: document.querySelector("#clearSelectionButton"),
  loadMoreProblemsButton: document.querySelector("#loadMoreProblemsButton"),
  basketClearButton: document.querySelector("#basketClearButton"),
  orderEditorButton: document.querySelector("#orderEditorButton"),
  basketList: document.querySelector("#basketList"),
  basketBadge: document.querySelector("#basketBadge"),
  historyList: document.querySelector("#historyList"),
  historyBadge: document.querySelector("#historyBadge"),
  previewButton: document.querySelector("#previewButton"),
  previewModal: document.querySelector("#previewModal"),
  previewPages: document.querySelector("#previewPages"),
  previewNote: document.querySelector("#previewNote"),
  previewClose: document.querySelector("#previewClose"),
  previewThumbs: document.querySelector("#previewThumbs"),
  actualPreviewPrev: document.querySelector("#actualPreviewPrev"),
  actualPreviewNext: document.querySelector("#actualPreviewNext"),
  actualPreviewPageLabel: document.querySelector("#actualPreviewPageLabel"),
  actualPreviewZoomOut: document.querySelector("#actualPreviewZoomOut"),
  actualPreviewZoomIn: document.querySelector("#actualPreviewZoomIn"),
  actualPreviewZoomLabel: document.querySelector("#actualPreviewZoomLabel"),
  actualPreviewFit: document.querySelector("#actualPreviewFit"),
  actualPreviewStage: document.querySelector("#actualPreviewStage"),
  actualPreviewViewport: document.querySelector("#actualPreviewViewport"),
  actualPreviewImage: document.querySelector("#actualPreviewImage"),
  orderEditorModal: document.querySelector("#orderEditorModal"),
  orderEditorList: document.querySelector("#orderEditorList"),
  orderEditorCount: document.querySelector("#orderEditorCount"),
  orderEditorStatus: document.querySelector("#orderEditorStatus"),
  orderEditorClose: document.querySelector("#orderEditorClose"),
  orderEditorCancel: document.querySelector("#orderEditorCancel"),
  orderEditorApply: document.querySelector("#orderEditorApply"),
  exportTitle: document.querySelector("#exportTitle"),
  numberingMode: document.querySelector("#numberingMode"),
  startNumber: document.querySelector("#startNumber"),
  numberingStatus: document.querySelector("#numberingStatus"),
  duplicateNumberOption: document.querySelector("#duplicateNumberOption"),
  confirmDuplicateNumbers: document.querySelector("#confirmDuplicateNumbers"),
  premiumPreviewNotice: document.querySelector("#premiumPreviewNotice"),
  paperTitlePreview: document.querySelector("#paperTitlePreview"),
  paperCountPreview: document.querySelector("#paperCountPreview"),
  paperSheet: document.querySelector("#paperSheet"),
  paperStage: document.querySelector("#paperStage"),
  paperViewport: document.querySelector("#paperViewport"),
  paperTemplateLabel: document.querySelector("#paperTemplateLabel"),
  paperLayoutHint: document.querySelector("#paperLayoutHint"),
  paperColumnLabel: document.querySelector("#paperColumnLabel"),
  layoutPlanSummary: document.querySelector("#layoutPlanSummary"),
  layoutPlanWarnings: document.querySelector("#layoutPlanWarnings"),
  exportTemplate: document.querySelector("#exportTemplate"),
  exportFormat: document.querySelector("#exportFormat"),
  exportAnswerSheet: document.querySelector("#exportAnswerSheet"),
  exportNativeMath: document.querySelector("#exportNativeMath"),
  nativeMathLabel: document.querySelector("#nativeMathLabel"),
  exportButton: document.querySelector("#exportButton"),
  conversionStatus: document.querySelector("#conversionStatus"),
  conversionStatusText: document.querySelector("#conversionStatusText"),
  emptyEditor: document.querySelector("#emptyEditor"),
  editorForm: document.querySelector("#editorForm"),
  contentBadges: document.querySelector("#contentBadges"),
  recognitionLayerButton: document.querySelector("#recognitionLayerButton"),
  recognitionLayerModal: document.querySelector("#recognitionLayerModal"),
  recognitionLayerContext: document.querySelector("#recognitionLayerContext"),
  recognitionLayerSummary: document.querySelector("#recognitionLayerSummary"),
  recognitionLayerMap: document.querySelector("#recognitionLayerMap"),
  recognitionPageLabel: document.querySelector("#recognitionPageLabel"),
  recognitionLayerList: document.querySelector("#recognitionLayerList"),
  recognitionLayerClose: document.querySelector("#recognitionLayerClose"),
  recognitionLayerDone: document.querySelector("#recognitionLayerDone"),
  stemPreview: document.querySelector("#stemPreview"),
  deleteButton: document.querySelector("#deleteButton"),
  editorContext: document.querySelector("#editorContext"),
  editNumber: document.querySelector("#editNumber"),
  editTitle: document.querySelector("#editTitle"),
  editSubject: document.querySelector("#editSubject"),
  editUnit: document.querySelector("#editUnit"),
  editTags: document.querySelector("#editTags"),
  editStem: document.querySelector("#editStem"),
  editChoices: document.querySelector("#editChoices"),
  editAnswer: document.querySelector("#editAnswer"),
  editSource: document.querySelector("#editSource"),
  editExplanation: document.querySelector("#editExplanation"),
  imagePreview: document.querySelector("#imagePreview"),
  attachButton: document.querySelector("#attachButton"),
  attachInput: document.querySelector("#attachInput"),
  aiStatusButton: document.querySelector("#aiStatusButton"),
  aiStatusDot: document.querySelector("#aiStatusDot"),
  aiStatusText: document.querySelector("#aiStatusText"),
  aiPanelStatus: document.querySelector("#aiPanelStatus"),
  aiSettingsButton: document.querySelector("#aiSettingsButton"),
  aiReviewButton: document.querySelector("#aiReviewButton"),
  aiMathButton: document.querySelector("#aiMathButton"),
  aiOcrButton: document.querySelector("#aiOcrButton"),
  aiReconstructButton: document.querySelector("#aiReconstructButton"),
  aiResult: document.querySelector("#aiResult"),
  aiResultContent: document.querySelector("#aiResultContent"),
  aiResultClose: document.querySelector("#aiResultClose"),
  aiSettingsModal: document.querySelector("#aiSettingsModal"),
  aiSettingsForm: document.querySelector("#aiSettingsForm"),
  aiSettingsClose: document.querySelector("#aiSettingsClose"),
  geminiApiKey: document.querySelector("#geminiApiKey"),
  openAiApiKey: document.querySelector("#openAiApiKey"),
  geminiKeyStatus: document.querySelector("#geminiKeyStatus"),
  openAiKeyStatus: document.querySelector("#openAiKeyStatus"),
  sourceDivider: document.querySelector("#sourceDivider"),
  previewDivider: document.querySelector("#previewDivider"),
  collapseButtons: document.querySelectorAll("[data-collapse-pane]"),
  zoomOutButton: document.querySelector("#zoomOutButton"),
  zoomInButton: document.querySelector("#zoomInButton"),
  zoomLabel: document.querySelector("#zoomLabel"),
  zoomFitButton: document.querySelector("#zoomFitButton"),
  previewPanButton: document.querySelector("#previewPanButton"),
  shortcutHelpModal: document.querySelector("#shortcutHelpModal"),
  shortcutHelpClose: document.querySelector("#shortcutHelpClose"),
  toast: document.querySelector("#toast"),
};

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const paths = {
    grip: ["M8 6h.01", "M16 6h.01", "M8 12h.01", "M16 12h.01", "M8 18h.01", "M16 18h.01"],
    up: ["m18 15-6-6-6 6"],
    down: ["m6 9 6 6 6-6"],
    close: ["M18 6 6 18", "m6 6 12 12"],
  };

  for (const d of paths[name] || []) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => els.toast.classList.add("hidden"), 3600);
}

function friendlyErrorMessage(error) {
  const raw = String(error?.message || error || "알 수 없는 오류").trim();
  if (error?.name === "AbortError" || /aborted|aborterror|작업이 취소/i.test(raw)) {
    return "작업이 취소되었습니다.";
  }
  if (/failed to fetch|networkerror|load failed/i.test(raw)) {
    return "서버에 연결하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도하세요.";
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (!parsed || typeof parsed !== "object") return raw;
  const detail = parsed.detail;
  // 서버 오류는 {code, message, hint}(detail 안 또는 최상위)가 우선이다. 안내(hint)는 다음 행동이라 함께 보인다.
  const withHint = (body) => {
    const message = String(body?.message || "").trim();
    const hint = String(body?.hint || "").trim();
    return message && hint && !message.includes(hint) ? `${message} ${hint}` : message;
  };
  if (detail && typeof detail === "object" && !Array.isArray(detail) && detail.message) return withHint(detail);
  if (typeof detail === "string" && detail) return detail;
  if (parsed.message) return withHint(parsed);
  // 입력 검증(422) 목록 원문(영문 JSON)은 교사에게 보이지 않고 한국어 요약으로 바꾼다.
  if (Array.isArray(detail)) return validationErrorSummary(detail);
  return raw;

  // pydantic 422 detail([{type, loc, msg}])을 '입력값이 올바르지 않습니다: …' 한 줄로 요약한다.
  // 테스트 하네스가 함수 단위로 떼어 실행하므로 friendlyErrorMessage 안에 둔다.
  function validationErrorSummary(errors) {
    // [이름, 주격 표현]
    const fields = {
      data_base64: ["파일", "파일이"], filename: ["파일 이름", "파일 이름이"], kind: ["파일 형식", "파일 형식이"],
      ids: ["문항 목록", "문항 목록이"], title: ["제목", "제목이"],
    };
    const labels = errors.map((error) => {
      const type = String(error?.type || "");
      const loc = Array.isArray(error?.loc) ? error.loc : [];
      const [name, subject] = fields[loc[loc.length - 1]] || [];
      if (!name) return "요청 형식 오류";
      if (/too_short/.test(type)) return `${subject} 비어 있습니다`;
      if (/too_long/.test(type)) return `${subject} 너무 깁니다`;
      if (type === "missing") return `${subject} 빠졌습니다`;
      if (/literal_error|enum/.test(type)) return `지원하지 않는 ${name}입니다`;
      return "요청 형식 오류";
    });
    return `입력값이 올바르지 않습니다: ${[...new Set(labels)].join(", ") || "요청 형식 오류"}`;
  }
}

async function responseError(response) {
  let message = response.statusText || `HTTP ${response.status}`;
  let detail = null;
  try {
    const text = await response.text();
    if (text) {
      message = text;
      try { detail = JSON.parse(text)?.detail ?? null; } catch { /* Plain HTTP error. */ }
    }
  } catch {
    // Keep the HTTP status text when the body cannot be read.
  }
  const error = new Error(friendlyErrorMessage(message));
  if (Array.isArray(detail?.items) && detail.items.length) {
    error.message += " · " + detail.items.slice(0, 4).map((item) => `${item.position}번째 문항: ${item.message || item.reason}`).join(" / ");
  }
  error.status = response.status;
  error.detail = detail;
  return error;
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
  } catch (error) {
    throw new Error(friendlyErrorMessage(error));
  }
  if (!response.ok) {
    throw await responseError(response);
  }
  return response.json();
}

function setButtonBusy(button, busy, busyLabel = "처리 중...") {
  if (!button) return;
  if (busy) {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
    button.textContent = busyLabel;
    button.classList.add("is-busy");
    button.setAttribute("aria-busy", "true");
  } else {
    button.textContent = button.dataset.idleLabel || button.textContent;
    delete button.dataset.idleLabel;
    button.classList.remove("is-busy");
    button.removeAttribute("aria-busy");
  }
}

function setConversionStatus(message, tone = "idle") {
  if (els.conversionStatusText) els.conversionStatusText.textContent = message;
  if (els.conversionStatus) els.conversionStatus.dataset.tone = tone;
  if (state.simpleConversionBusy && tone !== "idle") {
    if (tone === "error") state.simpleFailure = message;
    setSimpleConversionStatus(message, tone);
  }
}

function syncConversionReadyStatus() {
  if (state.conversionBusy) return;
  const count = state.basket.length;
  if (!count) {
    setConversionStatus("시험지에 문항을 담으면 변환할 수 있습니다.");
    return;
  }
  const format = String(els.exportFormat?.value || "hwpx").toUpperCase();
  setConversionStatus(`변환 준비 · 문항 ${count}개 · ${format}`);
}

async function loadProblems({ render = true, append = false } = {}) {
  if (!isPremiumWorkspace()) return false;
  const requestId = ++state.problemsRequestId;
  const params = new URLSearchParams();
  if (els.searchInput.value.trim()) params.set("q", els.searchInput.value.trim());
  if (els.sourceFilter.value) params.set("source_type", els.sourceFilter.value);
  params.set("limit", "100");
  params.set("offset", String(append ? state.problems.length : 0));
  const data = await api(`/api/problems?${params.toString()}`);
  if (requestId !== state.problemsRequestId) return false;
  const incoming = data.items || [];
  state.problems = append
    ? [...new Map([...state.problems, ...incoming].map((item) => [item.id, item])).values()]
    : incoming;
  state.problemsTotal = Number(data.total ?? state.problems.length);
  state.problemsHasMore = Boolean(data.has_more);
  for (const problem of incoming) state.problemById.set(problem.id, problem);
  els.countBadge.textContent = `${state.problems.length}/${state.problemsTotal}`;
  if (els.libraryProblemHint) els.libraryProblemHint.textContent = `검색 결과 ${state.problemsTotal}개 · ${state.problems.length}개 표시`;
  els.statusText.textContent = `가져온 문제 ${state.problemsTotal}개`;
  if (els.flowProblemCount) els.flowProblemCount.textContent = `가져온 문제 ${state.problemsTotal}개`;
  if (els.loadMoreProblemsButton) {
    els.loadMoreProblemsButton.classList.toggle("hidden", !state.problemsHasMore);
    els.loadMoreProblemsButton.textContent = `문제 더 불러오기 (${state.problems.length}/${state.problemsTotal})`;
  }
  if (els.selectAllButton) {
    els.selectAllButton.textContent = state.problemsHasMore ? `표시된 ${state.problems.length}개 모두 담기` : "검색 결과 모두 담기";
  }
  if (render) {
    renderList();
    renderBasket();
    renderEditor();
  }
  return true;
}

async function loadExportTemplates() {
  const data = await api("/api/export-templates");
  state.templates = data.items || [];
  els.exportTemplate.innerHTML = "";
  for (const template of state.templates) {
    const option = document.createElement("option");
    option.value = template.key;
    option.textContent = template.label;
    option.title = template.description || template.label;
    els.exportTemplate.append(option);
  }
  const active = state.templates.find((template) => template.key === els.exportTemplate.value) || state.templates[0];
  state.lastDefaultTitle = exportDefaultTitle(active);
  syncTemplatePreview();
}

function currentExportTemplate() {
  return state.templates.find((item) => item.key === els.exportTemplate.value) || state.templates[0] || null;
}

function exportDefaultTitle(template) {
  const title = String(template?.default_title || DEFAULT_EXPORT_TITLE).trim();
  return title === "문항 모음" ? DEFAULT_EXPORT_TITLE : title;
}

function syncExportTitleToTemplate() {
  const template = currentExportTemplate();
  if (!template) return;
  const defaultTitle = exportDefaultTitle(template);
  const current = els.exportTitle.value.trim();
  if (!current || current === state.lastDefaultTitle || current === "문항 모음") {
    els.exportTitle.value = defaultTitle;
  }
  state.lastDefaultTitle = defaultTitle;
  syncPaperPreviewMeta();
}

function syncPaperPreviewMeta() {
  if (els.paperTitlePreview) {
    els.paperTitlePreview.textContent = els.exportTitle.value.trim() || DEFAULT_EXPORT_TITLE;
  }
  if (els.paperCountPreview) {
    els.paperCountPreview.textContent = `${state.basket.length}문항`;
  }
}

function syncExportOptions({ resetNativeMath = false } = {}) {
  // HWP is written as the same HWPX and converted, so it keeps native equations.
  const isHwpx = ["hwpx", "hwp"].includes(els.exportFormat.value);
  const template = currentExportTemplate();
  if (els.exportNativeMath) {
    els.exportNativeMath.disabled = !isHwpx;
    if (resetNativeMath || !state.nativeMathTouched) {
      els.exportNativeMath.checked = Boolean(template?.native_math_default);
    }
  }
  if (els.nativeMathLabel) {
    els.nativeMathLabel.classList.toggle("disabled", !isHwpx);
  }
  if (els.exportButton) {
    const formatLabel = { hwp: "HWP", hwpx: "HWPX", docx: "DOCX" }[els.exportFormat.value] || "HWPX";
    if (!state.conversionBusy) els.exportButton.textContent = `${formatLabel} 만들기`;
  }
  if (els.previewButton && !state.conversionBusy) {
    els.previewButton.textContent = isHwpx ? "HWPX 렌더 보기" : "HWPX 기준 보기";
    els.previewButton.setAttribute("aria-label", isHwpx ? "HWPX 렌더 미리보기" : "DOCX 내보내기 전 HWPX 기준 레이아웃 미리보기");
  }
  syncConversionReadyStatus();
}

function syncTemplatePreview() {
  const template = currentExportTemplate();
  if (!template || !els.paperSheet) return;
  const columns = Number(template.columns) === 2 ? 2 : 1;
  els.paperSheet.classList.toggle("two-column", columns === 2);
  els.paperSheet.classList.toggle("one-column", columns === 1);
  if (els.paperTemplateLabel) els.paperTemplateLabel.textContent = template.label || "문항 모음";
  if (els.paperColumnLabel) els.paperColumnLabel.textContent = `${columns}단`;
  if (els.paperLayoutHint) {
    els.paperLayoutHint.textContent = `구성 목록 · 출력은 ${columns}단 양식입니다. 이 목록의 위치는 출력 배치가 아닙니다.`;
  }
  renderBasket();
}

function setWorkflowStep(step) {
  els.workflowSteps.forEach((item) => {
    const active = Number(item.dataset.workflowStep) === Number(step);
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  });
}

function setSaveStatus(text, tone = "") {
  if (!els.saveStatus) return;
  els.saveStatus.textContent = text;
  els.saveStatus.className = `save-status ${tone}`.trim();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || min));
}

function desktopWorkspaceActive() {
  return window.matchMedia("(min-width: 981px)").matches;
}

function mobileWorkspaceActive() {
  return window.matchMedia("(max-width: 980px)").matches;
}

function setMobilePane(pane, { focus = false } = {}) {
  if (!els.workspace || !["source", "editor", "preview"].includes(pane)) return;
  state.mobilePane = pane;
  els.workspace.dataset.mobilePane = pane;
  if (mobileWorkspaceActive()) {
    const step = pane === "source" ? 1 : pane === "editor" ? 2 : 3;
    setWorkflowStep(step);
    if (focus) {
      const target = pane === "source" ? document.querySelector(".source-pane") : pane === "editor" ? document.querySelector(".editor-pane") : document.querySelector(".preview-pane");
      window.requestAnimationFrame(() => {
        if (!target) return;
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      });
    }
  }
}

function currentViewPreset() {
  const { sourceCollapsed, previewCollapsed } = state.panelLayout;
  if (!sourceCollapsed && !previewCollapsed) return "all";
  if (!sourceCollapsed && previewCollapsed) return "source";
  if (sourceCollapsed && previewCollapsed) return "edit";
  return "preview";
}

function syncViewPresetButtons() {
  const current = currentViewPreset();
  els.viewPresetButtons.forEach((button) => {
    const active = button.dataset.viewPreset === current;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function setViewPreset(preset, { announce = true } = {}) {
  if (!["all", "source", "edit", "preview"].includes(preset)) return;
  if (typeof studioViews !== "undefined" && studioViews.active()) {
    if (preset === "source") studioViews.openSources();
    else studioViews.setView(preset === "preview" ? "paper" : "edit");
    return;
  }
  if (!desktopWorkspaceActive()) {
    setMobilePane(preset === "edit" ? "editor" : preset === "preview" ? "preview" : "source", { focus: true });
    return;
  }
  state.panelLayout.sourceCollapsed = preset === "edit" || preset === "preview";
  state.panelLayout.previewCollapsed = preset === "edit" || preset === "source";
  applyWorkspaceLayout({ announce });
}

function activateWorkflowStep(step) {
  const number = Number(step);
  if (number === 1) {
    setSideMode("source");
    setMobilePane("source", { focus: true });
    if (desktopWorkspaceActive()) setViewPreset("source");
  } else if (number === 2) {
    setWorkflowStep(2);
    setMobilePane("editor", { focus: true });
    if (desktopWorkspaceActive()) setViewPreset("edit");
  } else if (number === 3) {
    setWorkflowStep(3);
    setMobilePane("preview", { focus: true });
    if (desktopWorkspaceActive()) setViewPreset("preview");
  }
}

function workspaceLimits(kind) {
  const width = els.workspace?.clientWidth || window.innerWidth;
  const compact = width <= 1240;
  const editorMin = compact ? 380 : 450;
  const dividerWidth = 18;
  if (kind === "source") {
    const preview = state.panelLayout.previewCollapsed ? 0 : state.panelLayout.previewWidth;
    return { min: 240, max: Math.max(240, Math.min(440, width - editorMin - preview - dividerWidth)) };
  }
  const source = state.panelLayout.sourceCollapsed ? 0 : state.panelLayout.sourceWidth;
  return { min: compact ? 300 : 340, max: Math.max(compact ? 300 : 340, Math.min(620, width - editorMin - source - dividerWidth)) };
}

function normalizePanelLayout() {
  if (!desktopWorkspaceActive()) return;
  let sourceLimits = workspaceLimits("source");
  state.panelLayout.sourceWidth = clamp(state.panelLayout.sourceWidth, sourceLimits.min, sourceLimits.max);
  let previewLimits = workspaceLimits("preview");
  state.panelLayout.previewWidth = clamp(state.panelLayout.previewWidth, previewLimits.min, previewLimits.max);
  sourceLimits = workspaceLimits("source");
  state.panelLayout.sourceWidth = clamp(state.panelLayout.sourceWidth, sourceLimits.min, sourceLimits.max);
}

function restoreWorkspaceLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(WORKSPACE_LAYOUT_KEY) || "null");
    if (saved && typeof saved === "object") {
      if (Number.isFinite(Number(saved.sourceWidth))) state.panelLayout.sourceWidth = Number(saved.sourceWidth);
      if (Number.isFinite(Number(saved.previewWidth))) state.panelLayout.previewWidth = Number(saved.previewWidth);
      state.panelLayout.sourceCollapsed = Boolean(saved.sourceCollapsed);
      state.panelLayout.previewCollapsed = Boolean(saved.previewCollapsed);
    }
  } catch {
    // 손상된 레이아웃 설정은 기본값을 사용한다.
  }
  normalizePanelLayout();
}

function persistWorkspaceLayout() {
  try {
    localStorage.setItem(WORKSPACE_LAYOUT_KEY, JSON.stringify(state.panelLayout));
  } catch {
    // 저장할 수 없는 브라우저 환경에서도 현재 세션 동작은 유지한다.
  }
}

function applyWorkspaceLayout({ announce = false, persist = true } = {}) {
  if (!els.workspace) return;
  normalizePanelLayout();
  els.workspace.style.setProperty("--source-size", `${state.panelLayout.sourceWidth}px`);
  els.workspace.style.setProperty("--preview-size", `${state.panelLayout.previewWidth}px`);
  els.workspace.classList.toggle("source-collapsed", state.panelLayout.sourceCollapsed);
  els.workspace.classList.toggle("preview-collapsed", state.panelLayout.previewCollapsed);
  syncViewPresetButtons();

  for (const button of els.collapseButtons) {
    const pane = button.dataset.collapsePane;
    const collapsed = Boolean(state.panelLayout[`${pane}Collapsed`]);
    button.setAttribute("aria-expanded", String(!collapsed));
    button.setAttribute("aria-label", `${pane === "source" ? "자료" : "미리보기"} 패널 ${collapsed ? "펼치기" : "접기"}`);
    button.title = button.getAttribute("aria-label");
  }
  const sourceLimits = workspaceLimits("source");
  const previewLimits = workspaceLimits("preview");
  Object.entries({ source: els.sourceDivider, preview: els.previewDivider }).forEach(([kind, divider]) => {
    if (!divider) return;
    const limits = kind === "source" ? sourceLimits : previewLimits;
    divider.setAttribute("aria-valuemin", String(limits.min));
    divider.setAttribute("aria-valuemax", String(limits.max));
    divider.setAttribute("aria-valuenow", String(Math.round(state.panelLayout[`${kind}Width`])));
  });
  if (persist) persistWorkspaceLayout();
  if (state.layoutFrame) window.cancelAnimationFrame(state.layoutFrame);
  state.layoutFrame = window.requestAnimationFrame(() => {
    state.layoutFrame = null;
    if (state.previewFit) fitPreviewToStage({ announce: false });
    else updatePaperCanvasSize({ preserveCenter: true });
  });
  if (announce) {
    const source = state.panelLayout.sourceCollapsed ? "자료 접힘" : `자료 ${Math.round(state.panelLayout.sourceWidth)}px`;
    const preview = state.panelLayout.previewCollapsed ? "미리보기 접힘" : `미리보기 ${Math.round(state.panelLayout.previewWidth)}px`;
    toast(`${source} · ${preview}`);
  }
}

function togglePanel(pane, { focusButton = false } = {}) {
  if (!desktopWorkspaceActive()) {
    toast("작은 화면에서는 패널이 세로로 이어집니다.");
    return;
  }
  const key = `${pane}Collapsed`;
  const next = !state.panelLayout[key];
  const panel = pane === "source" ? document.querySelector(".source-pane") : document.querySelector(".preview-pane");
  const button = Array.from(els.collapseButtons).find((item) => item.dataset.collapsePane === pane);
  if (next && panel?.contains(document.activeElement)) button?.focus();
  state.panelLayout[key] = next;
  applyWorkspaceLayout({ announce: true });
  if (focusButton) button?.focus();
}

function resizePanel(kind, nextWidth, { announce = false, persist = true } = {}) {
  if (!desktopWorkspaceActive()) return;
  const limits = workspaceLimits(kind);
  state.panelLayout[`${kind}Width`] = clamp(nextWidth, limits.min, limits.max);
  state.panelLayout[`${kind}Collapsed`] = false;
  applyWorkspaceLayout({ announce, persist });
}

function beginPanelResize(event) {
  if (!desktopWorkspaceActive() || event.button !== 0 || event.target.closest("button")) return;
  const divider = event.currentTarget;
  const kind = divider.dataset.divider;
  state.panelResize = {
    kind,
    divider,
    pointerId: event.pointerId,
    startX: event.clientX,
    startWidth: state.panelLayout[`${kind}Width`],
  };
  divider.setPointerCapture?.(event.pointerId);
  divider.classList.add("resizing");
  els.workspace.classList.add("is-resizing");
  event.preventDefault();
}

function movePanelResize(event) {
  const resize = state.panelResize;
  if (!resize || (event.pointerId != null && event.pointerId !== resize.pointerId)) return;
  const delta = event.clientX - resize.startX;
  resizePanel(resize.kind, resize.startWidth + (resize.kind === "source" ? delta : -delta), { persist: false });
}

function endPanelResize(event) {
  const resize = state.panelResize;
  if (!resize || (event?.pointerId != null && event.pointerId !== resize.pointerId)) return;
  resize.divider.releasePointerCapture?.(resize.pointerId);
  resize.divider.classList.remove("resizing");
  els.workspace.classList.remove("is-resizing");
  state.panelResize = null;
  persistWorkspaceLayout();
}

function handleDividerKeydown(event) {
  const kind = event.currentTarget.dataset.divider;
  const limits = workspaceLimits(kind);
  const current = state.panelLayout[`${kind}Width`];
  let next = null;
  const step = event.shiftKey ? 40 : 10;
  if (event.key === "Home") next = limits.min;
  if (event.key === "End") next = limits.max;
  if (event.key === "ArrowLeft") next = current + (kind === "source" ? -step : step);
  if (event.key === "ArrowRight") next = current + (kind === "source" ? step : -step);
  if (next == null) return;
  event.preventDefault();
  resizePanel(kind, next, { announce: true });
}

function previewZoomPercent() {
  return Math.round(state.previewZoom * 100);
}

function ensurePaperBaseWidth() {
  // 숨김 상태(clientWidth 0, 예: 간단 변환 모드)에서 측정하면 바닥값이 캐시로 굳으므로
  // 실제로 보일 때까지 측정을 미룬다.
  if (!els.paperStage || !els.paperStage.clientWidth) return;
  const mode = mobileWorkspaceActive() ? "mobile" : "desktop";
  state.paperViewportMode = mode;
  if (typeof studioViews !== "undefined" && studioViews.active()) {
    state.paperBaseWidth = 720;
    return;
  }
  state.paperBaseWidth = Math.max(260, els.paperStage.clientWidth - 20);
}

function updatePaperCanvasSize({ preserveCenter = false } = {}) {
  if (!els.paperStage || !els.paperViewport || !els.paperSheet || state.panelLayout.previewCollapsed) return;
  ensurePaperBaseWidth();
  const stage = els.paperStage;
  const hadCanvasSize = Boolean(els.paperViewport.style.width && els.paperViewport.style.height);
  const oldWidth = Math.max(1, els.paperViewport.offsetWidth);
  const oldHeight = Math.max(1, els.paperViewport.offsetHeight);
  const centerX = (stage.scrollLeft + stage.clientWidth / 2) / oldWidth;
  const centerY = (stage.scrollTop + stage.clientHeight / 2) / oldHeight;

  els.paperSheet.style.setProperty("--paper-base-width", `${state.paperBaseWidth}px`);
  els.paperSheet.style.setProperty("--paper-zoom", String(state.previewZoom));
  const baseHeight = Math.max(520, els.paperSheet.offsetHeight);
  const scaledWidth = Math.round(state.paperBaseWidth * state.previewZoom);
  const scaledHeight = Math.round(baseHeight * state.previewZoom);
  els.paperViewport.style.width = `${scaledWidth}px`;
  els.paperViewport.style.height = `${scaledHeight}px`;
  if (preserveCenter && hadCanvasSize) {
    stage.scrollLeft = Math.max(0, centerX * scaledWidth - stage.clientWidth / 2);
    stage.scrollTop = Math.max(0, centerY * scaledHeight - stage.clientHeight / 2);
  } else if (!hadCanvasSize) {
    stage.scrollLeft = 0;
    stage.scrollTop = 0;
  }
  const percent = previewZoomPercent();
  if (els.zoomLabel) {
    els.zoomLabel.textContent = `${percent}%`;
    els.zoomLabel.setAttribute("aria-label", `시험지 배율 ${percent}%, 눌러 100%로 초기화`);
  }
  stage.setAttribute("aria-label", `시험지 구성 목록, 현재 배율 ${percent}%. Space를 누른 채 드래그하여 이동합니다.`);
}

function setPreviewZoom(nextZoom, { announce = true, fit = false } = {}) {
  const rounded = Math.round(clamp(nextZoom, PREVIEW_ZOOM_MIN, PREVIEW_ZOOM_MAX) * 20) / 20;
  state.previewZoom = rounded;
  state.previewFit = fit;
  updatePaperCanvasSize({ preserveCenter: true });
  if (announce) toast(`시험지 배율 ${previewZoomPercent()}%`);
}

function fitPreviewToStage({ announce = true } = {}) {
  if (!els.paperStage || !els.paperSheet || state.panelLayout.previewCollapsed) return;
  ensurePaperBaseWidth();
  els.paperSheet.style.setProperty("--paper-base-width", `${state.paperBaseWidth}px`);
  const widthScale = (els.paperStage.clientWidth - 20) / state.paperBaseWidth;
  if (typeof studioViews !== "undefined" && studioViews.active()) {
    const paperWidthScale = (els.paperStage.clientWidth - 56) / state.paperBaseWidth;
    const paperHeightScale = (els.paperStage.clientHeight - 48) / Math.max(930, els.paperSheet.scrollHeight);
    setPreviewZoom(Math.min(1, paperWidthScale, paperHeightScale), { announce, fit: true });
    els.paperStage.scrollTo?.({ left: 0, top: 0, behavior: "auto" });
    return;
  }
  setPreviewZoom(Math.min(1, widthScale), { announce, fit: true });
  els.paperStage.scrollTo?.({ left: 0, top: 0, behavior: "auto" });
}

function resetPreviewZoom({ announce = true } = {}) {
  setPreviewZoom(1, { announce, fit: false });
  if (els.paperStage) {
    els.paperStage.scrollLeft = 0;
    els.paperStage.scrollTop = 0;
  }
}

function setPanMode(active) {
  state.panMode = Boolean(active);
  els.previewPanButton?.classList.toggle("active", state.panMode);
  els.previewPanButton?.setAttribute("aria-pressed", String(state.panMode));
  els.paperStage?.classList.toggle("pan-ready", state.panMode || state.spacePanning);
}

function interactiveCanvasTarget(target) {
  return Boolean(target.closest("button, input, select, textarea, a, [draggable='true']"));
}

function beginCanvasPan(event) {
  const allowedButton = event.button === 0 || event.button === 1;
  const wantsPan = event.button === 1 || state.panMode || state.spacePanning;
  if (!allowedButton || !wantsPan || interactiveCanvasTarget(event.target)) return;
  event.preventDefault();
  const stage = els.paperStage;
  stage.focus({ preventScroll: true });
  stage.setPointerCapture(event.pointerId);
  state.panPointer = {
    id: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    scrollLeft: stage.scrollLeft,
    scrollTop: stage.scrollTop,
  };
  stage.classList.add("panning");
}

function moveCanvasPan(event) {
  const pan = state.panPointer;
  if (!pan || pan.id !== event.pointerId) return;
  els.paperStage.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX);
  els.paperStage.scrollTop = pan.scrollTop - (event.clientY - pan.startY);
}

function endCanvasPan(event) {
  const pan = state.panPointer;
  if (!pan || pan.id !== event.pointerId) return;
  state.panPointer = null;
  els.paperStage.classList.remove("panning");
  if (!state.panMode && !state.spacePanning) els.paperStage.classList.remove("pan-ready");
}

function canvasContextActive() {
  const active = document.activeElement;
  return Boolean(els.paperStage?.matches(":hover") || els.paperStage?.contains(active) || document.querySelector(".preview-pane")?.contains(active));
}

function visibleModals() {
  return Array.from(document.querySelectorAll(".modal:not(.hidden)"));
}

function syncModalState() {
  if (!els.appShell) return;
  const inactive = visibleModals().length > 0;
  els.appShell.inert = inactive;
  els.appShell.toggleAttribute("inert", inactive);
  if (els.simpleConverter) els.simpleConverter.inert = inactive;
  document.documentElement.classList.toggle("modal-open", inactive);
}

function openModal(modal, trigger, focusTarget) {
  if (!modal) return;
  state.lastModalTrigger = trigger || document.activeElement;
  modal.classList.remove("hidden");
  syncModalState();
  window.requestAnimationFrame(() => (focusTarget || modal.querySelector("button, input, select, textarea, [tabindex='0']"))?.focus());
}

function closeModal(modal) {
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  syncModalState();
  const trigger = state.lastModalTrigger;
  state.lastModalTrigger = null;
  if (trigger?.isConnected) window.requestAnimationFrame(() => trigger.focus());
}

function closeTopmostModal() {
  const modal = visibleModals().pop();
  if (!modal) return false;
  if (modal === els.aiSettingsModal) closeAISettings();
  else if (modal === els.orderEditorModal) cancelOrderEditor();
  else closeModal(modal);
  return true;
}

function trapModalFocus(event, modal) {
  if (event.key !== "Tab") return;
  const focusable = Array.from(modal.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])"))
    .filter((item) => item.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function openShortcutHelp() {
  openModal(els.shortcutHelpModal, document.activeElement, els.shortcutHelpClose);
}

function closeShortcutHelp() {
  closeModal(els.shortcutHelpModal);
}

function editableTarget(target) {
  return Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
}

async function commandSave() {
  if (!activeProblem()) {
    toast("저장할 문항을 먼저 선택하세요.");
    return;
  }
  state.draftRevision += 1;
  state.draftDirty = true;
  await flushActiveDraft({ quiet: false });
}

function commandOpenFile() {
  if (state.panelLayout.sourceCollapsed) togglePanel("source");
  setSideMode("source");
  setInputMode("file");
  els.fileInput.click();
}

function handleGlobalKeydown(event) {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState?.("AltGraph")) return;
  if (document.body.classList.contains("simple-converter-mode") && !visibleModals().length) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "o") {
      event.preventDefault();
      if (!event.repeat && !state.simpleConversionBusy) els.simpleFileInput?.click();
    } else if (event.key === "?" && !event.repeat && !editableTarget(event.target)) {
      document.querySelector("#simpleHelpButton")?.click();
    }
    return;
  }
  const modal = visibleModals().pop();
  if (modal) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeTopmostModal();
      return;
    }
    if (modal === els.previewModal && !editableTarget(event.target)) {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setActualPreviewPage(state.actualPreviewPageIndex - 1);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setActualPreviewPage(state.actualPreviewPageIndex + 1);
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setActualPreviewZoom(state.actualPreviewZoom + ACTUAL_PREVIEW_ZOOM_STEP);
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        setActualPreviewZoom(state.actualPreviewZoom - ACTUAL_PREVIEW_ZOOM_STEP);
        return;
      }
      if (event.shiftKey && event.code === "Digit0") {
        event.preventDefault();
        setActualPreviewZoom(1, { center: true });
        return;
      }
      if (event.shiftKey && event.code === "Digit1") {
        event.preventDefault();
        fitActualPreview();
        return;
      }
    }
    trapModalFocus(event, modal);
    return;
  }
  if (event.key === "Escape") {
    if (state.panelResize) {
      endPanelResize();
      event.preventDefault();
    } else if (state.panPointer) {
      state.panPointer = null;
      els.paperStage?.classList.remove("panning");
      event.preventDefault();
    } else if (state.panMode) {
      setPanMode(false);
      event.preventDefault();
    }
    return;
  }

  const commandKey = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (commandKey && !event.altKey) {
    if (key === "s") {
      event.preventDefault();
      if (event.repeat) return;
      commandSave();
      return;
    }
    if (key === "o") {
      event.preventDefault();
      if (event.repeat) return;
      commandOpenFile();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.repeat) return;
      previewExport();
      return;
    }
    if (!event.repeat && key === "b") {
      event.preventDefault();
      togglePanel("source", { focusButton: true });
      return;
    }
    if (!event.repeat && event.key === "\\") {
      event.preventDefault();
      togglePanel("preview", { focusButton: true });
      return;
    }
  }
  if (editableTarget(event.target)) return;

  if (event.key === "?" && !event.repeat) {
    event.preventDefault();
    openShortcutHelp();
    return;
  }
  if (event.key === "/" && !event.repeat) {
    event.preventDefault();
    if (state.panelLayout.sourceCollapsed) togglePanel("source");
    setSideMode("library");
    els.searchInput.focus();
    return;
  }
  if (event.code === "Space" && !event.repeat && canvasContextActive()) {
    state.spacePanning = true;
    els.paperStage?.classList.add("pan-ready");
    event.preventDefault();
    return;
  }
  if (event.shiftKey && event.key === "0" && canvasContextActive()) {
    event.preventDefault();
    resetPreviewZoom();
    return;
  }
  if (event.shiftKey && event.key === "1" && canvasContextActive()) {
    event.preventDefault();
    fitPreviewToStage();
    return;
  }
  if (canvasContextActive() && (event.key === "+" || event.key === "=")) {
    event.preventDefault();
    setPreviewZoom(state.previewZoom + PREVIEW_ZOOM_STEP);
    return;
  }
  if (canvasContextActive() && event.key === "-") {
    event.preventDefault();
    setPreviewZoom(state.previewZoom - PREVIEW_ZOOM_STEP);
  }
}

function handleGlobalKeyup(event) {
  if (event.code !== "Space") return;
  state.spacePanning = false;
  if (!state.panMode && !state.panPointer) els.paperStage?.classList.remove("pan-ready");
}

function problemLabel(problem) {
  const number = problem.number ? `${problem.number}. ` : "";
  return `${number}${problem.title || "문제"}`;
}

const SOURCE_LABELS = {
  manual: "직접",
  pdf: "PDF",
  image: "이미지",
  hwp: "HWP",
  hwpx: "HWPX",
  docx: "DOCX",
  text: "텍스트",
  web: "웹",
  csv: "CSV",
  sqlite: "SQLite",
};

function sourceLabel(source) {
  return SOURCE_LABELS[source] || source || "자료";
}

function compactText(value, maxLength = 92) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "본문 미리보기 없음";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

const MATH_OPERATOR = String.raw`(?:->|=>|\\(?:to|le|leq|ge|geq|ne|neq|cdot|times|div|pm|mp|approx|in|notin|cup|cap|subset|supset|subseteq|supseteq|circ|mid|vert)(?![A-Za-z])|[+\-*\/=<>≤≥≠≈×÷±∈∉∪∩⊂⊃⊆⊇∘^!])`;
const MATH_SYMBOL = String.raw`[√∑∏∫∞≤≥≠≈±×÷∠△∥⊥∈∉∪∩⊂⊃⊆⊇∘′″]`;
const GREEK_RANGE = String.raw`α-ωΑ-Ω`;
const GREEK_LETTER = String.raw`[${GREEK_RANGE}]`;
const IDENTIFIER = String.raw`[a-zA-Z${GREEK_RANGE}][a-zA-Z0-9${GREEK_RANGE}]*`;
const SUPERSCRIPT_CHARS = String.raw`⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ`;
const SUBSCRIPT_CHARS = String.raw`₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ`;
const VULGAR_FRACTION_CHARS = String.raw`¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞`;
const PRIME_CHARS = String.raw`'′″`;
const UNICODE_SUP_SUB_PATTERN = String.raw`(?<![a-zA-Z0-9${GREEK_RANGE}])[a-zA-Z${GREEK_RANGE}][a-zA-Z0-9${GREEK_RANGE}]*[${SUPERSCRIPT_CHARS}${SUBSCRIPT_CHARS}]+`;
const VULGAR_FRACTION_PATTERN = String.raw`[${VULGAR_FRACTION_CHARS}]`;
const MATH_OPERAND = String.raw`(?:[+\-]?\d+(?:\.\d+)?(?:\s*\/\s*[+\-]?\d+(?:\.\d+)?)?|[+\-]?\d+(?:\.\d+)?\([^()\n]{1,120}\)|[+\-]?\d*(?:\.\d+)?${IDENTIFIER}[${PRIME_CHARS}]*(?:\([^()\n]{0,120}\))?(?:[_^](?:\{[^{}\n]{1,80}\}|[a-zA-Z0-9]+))*|${IDENTIFIER}[${PRIME_CHARS}]*\([^()\n]{0,120}\)(?:[_^](?:\{[^{}\n]{1,80}\}|[a-zA-Z0-9]+))*|\([^()\n]{1,120}\)|${MATH_SYMBOL})`;
const LATEX_GROUP_CONTENT = String.raw`(?:[^{}\n]|\\[A-Za-z]+(?:\{[^{}\n]{0,120}\})?|\{[^{}\n]{0,120}\}){0,180}`;
const LATEX_WRAPPED_OPERAND = String.raw`\\(?:mathrm|mathbb|mathbf|text|operatorname)\{${LATEX_GROUP_CONTENT}\}`;
const LATEX_WRAPPED_FUNCTION_PATTERN = String.raw`${LATEX_WRAPPED_OPERAND}\([^()\n]{0,120}\)`;
const LATEX_LEFT_RIGHT_PATTERN = String.raw`\\left[\s\S]{1,1200}?\\right(?:\\[A-Za-z]+|\\[{}]|\S)?`;
const LATEX_WRAPPED_LEFT_RIGHT_PATTERN = String.raw`${LATEX_WRAPPED_OPERAND}\s*${LATEX_LEFT_RIGHT_PATTERN}`;
const LATEX_WRAPPED_EXPRESSION_PATTERN = String.raw`(?:${MATH_OPERAND}|${LATEX_WRAPPED_OPERAND})\s*${MATH_OPERATOR}\s*(?:${MATH_OPERAND}|${LATEX_WRAPPED_OPERAND})(?:\s*${MATH_OPERATOR}\s*(?:${MATH_OPERAND}|${LATEX_WRAPPED_OPERAND}))*`;
const LATEX_FRACTION_PATTERN = String.raw`\\(?:frac|dfrac|tfrac)\{${LATEX_GROUP_CONTENT}\}\{${LATEX_GROUP_CONTENT}\}`;
const LATEX_BINOM_PATTERN = String.raw`\\(?:binom|dbinom|tbinom)\{${LATEX_GROUP_CONTENT}\}\{${LATEX_GROUP_CONTENT}\}`;
const LATEX_SQRT_PATTERN = String.raw`\\sqrt(?:\[[^\]\n]{0,80}\])?\{${LATEX_GROUP_CONTENT}\}`;
const LATEX_SPACE_COMMAND_PATTERN = String.raw`(?:\\[,;:! ]|\\(?:quad|qquad|enspace|thinspace|medspace|thickspace)(?![A-Za-z]))`;
const ABSOLUTE_VALUE_PATTERN = String.raw`\|(?=[^|$\n]*[a-zA-Z0-9${GREEK_RANGE}])[^|$\n]{1,160}\|`;
const LATEX_NARY_BODY_PATTERN = String.raw`(?:${LATEX_FRACTION_PATTERN}|${LATEX_SQRT_PATTERN}|\([^()\n]{1,120}\)|\[[^\[\]\n]{1,120}\]|${IDENTIFIER}(?:\([^()\n]{0,120}\))?(?:[_^](?:\{[^{}\n]{1,80}\}|[a-zA-Z0-9]+))*(?:d${IDENTIFIER})?|\d+(?:\.\d+)?)`;
const LATEX_NARY_PATTERN = String.raw`\\(?:sum|prod|int|iint)(?![A-Za-z])(?:\s*[_^](?:\{[^{}\n]{0,120}\}|[a-zA-Z0-9]+)){0,2}(?:\s+${LATEX_NARY_BODY_PATTERN})?(?:\s*(?:${LATEX_SPACE_COMMAND_PATTERN}\s*)?d${IDENTIFIER})?`;
const LATEX_FUNCTION_PATTERN = String.raw`\\(?:lim|log|ln|sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|min|max|argmin|argmax|arg|exp|det|gcd|lcm|Pr)(?![A-Za-z])(?:\s*[_^](?:\{[^{}\n]{0,120}\}|[a-zA-Z0-9]+)){0,2}(?:\s*${LATEX_NARY_BODY_PATTERN})?(?:\s*\{${LATEX_GROUP_CONTENT}\})?`;
const LATEX_FUNCTION_EXPRESSION_PATTERN = String.raw`\\(?:lim|log|ln|min|max|argmin|argmax|arg|exp|det|gcd|lcm|Pr)(?![A-Za-z])(?:\s*[_^](?:\{[^{}\n]{0,120}\}|[a-zA-Z0-9]+)){0,2}(?:\s*${LATEX_NARY_BODY_PATTERN})?(?:\s*\{${LATEX_GROUP_CONTENT}\})?(?:\s*${MATH_OPERATOR}\s*(?:${LATEX_NARY_BODY_PATTERN}|${MATH_OPERAND}))+`;
const RADICAL_PLACEHOLDER_PATTERN = String.raw`[□▢]*`;
const RADICAL_BODY_PATTERN = String.raw`(?:${IDENTIFIER}|\([^()\n]{1,120}\)|\d+(?:\.\d+)?)`;
const UNICODE_RADICAL_PATTERN = String.raw`√\s*${RADICAL_PLACEHOLDER_PATTERN}\s*${RADICAL_BODY_PATTERN}`;
const HANCOM_RADICAL_PATTERN = String.raw`(?<![a-zA-Z0-9${GREEK_RANGE}])sqrt\s*${RADICAL_PLACEHOLDER_PATTERN}\s*${RADICAL_BODY_PATTERN}`;
const UNICODE_NARY_PATTERN = String.raw`[∑∏∫](?:[_^](?:\{[^{}\n]{0,120}\}|[a-zA-Z0-9]+)){0,2}(?:\s*${LATEX_NARY_BODY_PATTERN})?`;
const LATEX_COMMAND_PATTERN = String.raw`\\(?:frac|dfrac|tfrac|sqrt|sum|prod|int|iint|lim|log|ln|sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|min|max|argmin|argmax|arg|exp|det|gcd|lcm|Pr|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|varpi|rho|varrho|sigma|varsigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|nabla|le|leq|ge|geq|ne|neq|approx|cdot|times|div|pm|mp|infty|overline|underline|overrightarrow|widehat|hat|tilde|dot|ddot|check|bar|vec|angle|triangle|parallel|perp|because|therefore|binom|dbinom|tbinom|mathrm|mathbb|mathbf|text|operatorname|in|notin|cup|cap|subset|supset|subseteq|supseteq|circ|mid|vert|lvert|rvert|lVert|rVert|lceil|rceil|lfloor|rfloor|langle|rangle|cdots|ldots)(?![A-Za-z])(?:\s*(?:[_^](?:\{[^{}\n]{0,120}\}|[a-zA-Z0-9]+)|\{[^{}\n]{0,120}\}|\[[^\]\n]{0,80}\])){0,4}`;
const SUPER_SUB_PATTERN = String.raw`(?<![a-zA-Z0-9${GREEK_RANGE}])[a-zA-Z${GREEK_RANGE}][a-zA-Z0-9${GREEK_RANGE}]*[${PRIME_CHARS}]*(?:[_^](?:\{[^{}\n]{1,80}\}|[a-zA-Z0-9]+))+`;
const PREFIXED_SUP_SUB_PATTERN = String.raw`(?:\{\})?(?:[_^](?:\{[^{}\n]{1,80}\}|[a-zA-Z0-9]+))+[a-zA-Z${GREEK_RANGE}][a-zA-Z0-9${GREEK_RANGE}]*(?:[_^](?:\{[^{}\n]{1,80}\}|[a-zA-Z0-9]+))+`;
const DATE_LIKE_TOKEN_PATTERN = /^\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?$/;
const NUMERIC_RANGE_TOKEN_PATTERN = /^\d+(?:\.\d+)?\s*[-~]\s*\d+(?:\.\d+)?$/;
const ALNUM_ID_TOKEN_PATTERN = /^[A-Za-z]+\d+\s*[-/]\s*\d{2,}$/;
const CURRENCY_SPAN_TOKEN_PATTERN = /^\$\d+(?:\.\d+)?(?:\s+\w+)?\s+\$\d+(?:\.\d+)?$/;
const CURRENCY_FRAGMENT_TOKEN_PATTERN = /^\$\d+(?:\.\d+)?(?:\s+\w+)?\s*\$$/;
const MATH_SYMBOL_TOKEN_PATTERN = /^[√∑∏∫∞≤≥≠≈±×÷∠△∥⊥∈∉∪∩⊂⊃⊆⊇∘′″¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]$/;
const FORMULA_TOKEN_PATTERN = new RegExp(
  [
    String.raw`\$[^$\n]{1,2000}\$`,
    String.raw`\\\([^)]{1,2000}\\\)`,
    String.raw`\\\[[\s\S]{1,2400}?\\\]`,
    String.raw`\\begin\{(?:aligned|matrix|cases|array|pmatrix|bmatrix)\}[\s\S]{1,2400}?\\end\{[a-zA-Z*]+\}`,
    LATEX_WRAPPED_LEFT_RIGHT_PATTERN,
    LATEX_LEFT_RIGHT_PATTERN,
    LATEX_WRAPPED_FUNCTION_PATTERN,
    LATEX_WRAPPED_EXPRESSION_PATTERN,
    LATEX_FRACTION_PATTERN,
    LATEX_BINOM_PATTERN,
    LATEX_SQRT_PATTERN,
    LATEX_NARY_PATTERN,
    LATEX_FUNCTION_EXPRESSION_PATTERN,
    LATEX_FUNCTION_PATTERN,
    UNICODE_RADICAL_PATTERN,
    HANCOM_RADICAL_PATTERN,
    UNICODE_NARY_PATTERN,
    LATEX_COMMAND_PATTERN,
    UNICODE_SUP_SUB_PATTERN,
    VULGAR_FRACTION_PATTERN,
    ABSOLUTE_VALUE_PATTERN,
    MATH_SYMBOL,
    PREFIXED_SUP_SUB_PATTERN,
    String.raw`${MATH_OPERAND}\s*${MATH_OPERATOR}\s*${MATH_OPERAND}(?:\s*${MATH_OPERATOR}\s*${MATH_OPERAND})*`,
    SUPER_SUB_PATTERN,
  ].join("|"),
  "g"
);

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function formulaMatches(text) {
  const value = String(text || "");
  FORMULA_TOKEN_PATTERN.lastIndex = 0;
  return Array.from(value.matchAll(FORMULA_TOKEN_PATTERN)).filter((match) => {
    const token = match[0].trim();
    return (
      (token.length > 1 || MATH_SYMBOL_TOKEN_PATTERN.test(token)) &&
      !DATE_LIKE_TOKEN_PATTERN.test(token) &&
      !NUMERIC_RANGE_TOKEN_PATTERN.test(token) &&
      !ALNUM_ID_TOKEN_PATTERN.test(token) &&
      !CURRENCY_SPAN_TOKEN_PATTERN.test(token) &&
      !CURRENCY_FRAGMENT_TOKEN_PATTERN.test(token)
    );
  });
}

function contentStats(problem) {
  const stem = String(problem?.stem || "").replace(/\r\n?/g, "\n");
  const choices = asArray(problem?.choices).map((choice) => String(choice || "").trim()).filter(Boolean);
  const imagePaths = asArray(problem?.image_paths).filter(Boolean);
  const tables = asArray(problem?.tables).filter((table) => Array.isArray(table) && table.length);
  const answer = String(problem?.answer || "").trim();
  const explanation = String(problem?.explanation || "").trim();
  const tableCells = tables.flatMap((table) =>
    table.flatMap((row) => (Array.isArray(row) ? row.map((cell) => String(cell || "").trim()) : []))
  ).filter(Boolean);
  const lineCount = stem ? stem.split("\n").length : 0;
  const formulaCount = formulaMatches([stem, ...choices, answer, explanation, ...tableCells].join("\n")).length;

  return {
    stem,
    lineCount,
    formulaCount,
    isLongStem: stem.trim().length >= 220 || lineCount >= 6,
    imageCount: imagePaths.length,
    tableCount: tables.length,
    choiceCount: choices.length,
  };
}

function appendContentBadge(label, tone = "neutral") {
  const badge = document.createElement("span");
  badge.className = `content-badge ${tone}`;
  badge.textContent = label;
  els.contentBadges.append(badge);
}

function renderStemPreview(stem) {
  const text = String(stem || "");
  els.stemPreview.innerHTML = "";
  if (!text.trim()) {
    const empty = document.createElement("span");
    empty.className = "stem-preview-empty";
    empty.textContent = "본문 없음";
    els.stemPreview.append(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  let cursor = 0;
  for (const match of formulaMatches(text)) {
    const index = match.index ?? 0;
    const token = match[0];
    if (index < cursor) continue;
    if (index > cursor) fragment.append(document.createTextNode(text.slice(cursor, index)));

    const code = document.createElement("code");
    code.className = "formula-token";
    code.textContent = token;
    fragment.append(code);
    cursor = index + token.length;
  }
  if (cursor < text.length) {
    fragment.append(document.createTextNode(text.slice(cursor)));
  }
  els.stemPreview.append(fragment);
}

function renderContentInspector(problem) {
  const stats = contentStats(problem);
  els.contentBadges.innerHTML = "";
  appendContentBadge(`본문 ${stats.lineCount}줄`, stats.lineCount ? "neutral" : "empty");
  appendContentBadge(`수식 ${stats.formulaCount}개`, stats.formulaCount ? "math" : "empty");
  if (stats.isLongStem) appendContentBadge("긴 지문", "warn");
  appendContentBadge(`이미지 ${stats.imageCount}개`, stats.imageCount ? "media" : "empty");
  appendContentBadge(`표 ${stats.tableCount}개`, stats.tableCount ? "table" : "empty");
  appendContentBadge(`선지 ${stats.choiceCount}개`, stats.choiceCount ? "neutral" : "empty");
  renderStemPreview(stats.stem);
  if (els.recognitionLayerButton) {
    els.recognitionLayerButton.disabled = !problem;
    els.recognitionLayerButton.title = problem ? "문항의 인식 구조와 원본 좌표 보기" : "문항을 먼저 선택하세요";
  }
}

function recognitionSourceLabel(problem) {
  const layout = problem?.layout || {};
  if (layout.block_type === "image_fallback") return "이미지 보존";
  if (problem?.source_type === "pdf" && layout.bbox_px) return "PDF 텍스트";
  if (problem?.source_type === "manual") return "직접 입력";
  if (problem?.source_type === "web") return "웹 구조";
  return "구조 데이터";
}

function validBbox(value) {
  return Array.isArray(value) && value.length === 4 && value.every((item) => Number.isFinite(Number(item)));
}

function recognitionModel(problem) {
  const stats = contentStats(problem);
  const layout = problem?.layout || {};
  const page = layout.page || {};
  const bbox = validBbox(layout.bbox_px) ? layout.bbox_px.map(Number) : null;
  const pageWidth = Number(page.width_px || page.width || 0);
  const pageHeight = Number(page.height_px || page.height || 0);
  const pdfLines = asArray(layout.pdf_lines).filter((line) => {
    if (!validBbox(line?.bbox_px)) return false;
    const [, , width, height] = line.bbox_px.map(Number);
    if (!(pageWidth > 0 && pageHeight > 0)) return true;
    return width > 0 && height > 0 && width <= pageWidth && height <= pageHeight * .12;
  });
  const imageFallback = layout.block_type === "image_fallback";
  const answer = String(problem?.answer || "").trim();
  const explanation = String(problem?.explanation || "").trim();
  const repairs = asArray(layout.math_geometry_repairs).length;
  const hasBrokenGlyph = /[\uE000-\uF8FF�]/.test([problem?.stem, ...(problem?.choices || []), answer, explanation].join("\n"));
  const parts = [
    { label: "본문", tone: stats.lineCount || imageFallback ? "good" : "error", detail: stats.lineCount ? `${stats.lineCount}줄의 본문이 구조화됨` : imageFallback ? "본문을 이미지 블록으로 보존함" : "본문이 없어 입력 확인 필요" },
    { label: "수식", tone: stats.formulaCount ? "good" : "neutral", detail: `${stats.formulaCount}개 감지${repairs ? ` · 좌표 ${repairs}개 복원` : ""}` },
    { label: "선지", tone: stats.choiceCount && !answer ? "review" : "good", detail: stats.choiceCount ? `${stats.choiceCount}개${answer ? " · 정답 입력됨" : " · 정답 확인 필요"}` : "선지 없는 서술형 또는 미입력" },
    { label: "이미지", tone: stats.imageCount ? "good" : "neutral", detail: stats.imageCount ? `${stats.imageCount}개 첨부 또는 보존` : "이미지 없음" },
    { label: "표", tone: stats.tableCount ? "good" : "neutral", detail: stats.tableCount ? `${stats.tableCount}개 표 구조 보존` : "표 없음" },
    { label: "해설", tone: explanation ? "good" : "review", detail: explanation ? "해설 입력됨" : "해설 없음 · 필요 시 보완" },
  ];
  const issues = [];
  if (!stats.lineCount && !imageFallback) issues.push("본문 없음");
  if (imageFallback) issues.push("OCR 확인 권장");
  if (stats.choiceCount && !answer) issues.push("정답 미입력");
  if (problem?.source_type === "pdf" && (!bbox || !pdfLines.length)) issues.push("PDF 좌표 일부 없음");
  if (hasBrokenGlyph) issues.push("깨진 문자 확인");
  return { stats, layout, page, bbox, pdfLines, repairs, parts, issues, sourceLabel: recognitionSourceLabel(problem) };
}

function appendRecognitionSummary(label, tone = "neutral") {
  const item = document.createElement("span");
  item.className = `recognition-summary-item ${tone}`;
  const dot = document.createElement("i");
  dot.setAttribute("aria-hidden", "true");
  item.append(dot, document.createTextNode(label));
  els.recognitionLayerSummary.append(item);
}

function renderRecognitionMap(model) {
  els.recognitionLayerMap.replaceChildren();
  const width = Number(model.page.width_px || model.page.width || 0);
  const height = Number(model.page.height_px || model.page.height || 0);
  const pageNumber = model.page.number || model.layout.page_number || activeProblem()?.source_page || "";
  els.recognitionPageLabel.textContent = pageNumber ? `${pageNumber}쪽` : "페이지 번호 없음";
  if (!(width > 0 && height > 0)) {
    const empty = document.createElement("div");
    empty.className = "recognition-map-empty";
    empty.textContent = "이 문항에는 페이지 좌표가 없습니다. 내용 항목 상태는 오른쪽 목록에서 확인할 수 있습니다.";
    els.recognitionLayerMap.append(empty);
    return;
  }
  const page = document.createElement("div");
  page.className = "recognition-page";
  page.style.setProperty("--recognition-page-ratio", String(width / height));
  const applyBox = (element, box) => {
    const [x, y, w, h] = box.map(Number);
    element.style.left = `${Math.max(0, Math.min(100, x / width * 100))}%`;
    element.style.top = `${Math.max(0, Math.min(100, y / height * 100))}%`;
    element.style.width = `${Math.max(.7, Math.min(100, w / width * 100))}%`;
    element.style.height = `${Math.max(.4, Math.min(100, h / height * 100))}%`;
  };
  model.pdfLines.slice(0, 120).forEach((line) => {
    const marker = document.createElement("span");
    marker.className = "recognition-line";
    marker.setAttribute("aria-hidden", "true");
    applyBox(marker, line.bbox_px);
    page.append(marker);
  });
  if (model.bbox) {
    const region = document.createElement("div");
    region.className = "recognition-page-region";
    region.dataset.label = "문항 영역";
    region.setAttribute("role", "img");
    region.setAttribute("aria-label", "원본 페이지에서 인식된 문항 영역");
    applyBox(region, model.bbox);
    page.append(region);
  }
  els.recognitionLayerMap.append(page);
}

function renderRecognitionLayer(problem) {
  const model = recognitionModel(problem);
  els.recognitionLayerContext.textContent = `${problemLabel(problem)} · ${model.sourceLabel}`;
  els.recognitionLayerSummary.replaceChildren();
  appendRecognitionSummary(model.sourceLabel, model.bbox || problem.source_type === "manual" ? "good" : "review");
  appendRecognitionSummary(`본문 ${model.stats.lineCount}줄`, model.stats.lineCount ? "good" : model.layout.block_type === "image_fallback" ? "review" : "error");
  appendRecognitionSummary(`수식 ${model.stats.formulaCount}`, model.stats.formulaCount ? "good" : "neutral");
  appendRecognitionSummary(`선지 ${model.stats.choiceCount}`, model.stats.choiceCount ? "good" : "neutral");
  appendRecognitionSummary(`좌표 줄 ${model.pdfLines.length}`, model.pdfLines.length ? "good" : "neutral");
  appendRecognitionSummary(model.issues.length ? `검토 ${model.issues.length}` : "구조 이상 없음", model.issues.length ? "review" : "good");
  els.recognitionLayerList.replaceChildren();
  model.parts.forEach((part) => {
    const item = document.createElement("div");
    item.className = "recognition-layer-item";
    const dot = document.createElement("span");
    dot.className = `recognition-status-dot ${part.tone}`;
    dot.setAttribute("aria-hidden", "true");
    const copy = document.createElement("span");
    copy.className = "recognition-layer-copy";
    const title = document.createElement("strong");
    title.textContent = part.label;
    const detail = document.createElement("span");
    detail.textContent = part.detail;
    copy.append(title, detail);
    item.append(dot, copy);
    els.recognitionLayerList.append(item);
  });
  if (model.issues.length) {
    const item = document.createElement("div");
    item.className = "recognition-layer-item";
    const dot = document.createElement("span");
    dot.className = "recognition-status-dot review";
    const copy = document.createElement("span");
    copy.className = "recognition-layer-copy";
    const title = document.createElement("strong");
    title.textContent = "확인할 항목";
    const detail = document.createElement("span");
    detail.textContent = model.issues.join(" · ");
    copy.append(title, detail);
    item.append(dot, copy);
    els.recognitionLayerList.append(item);
  }
  renderRecognitionMap(model);
}

function openRecognitionLayer() {
  const problem = activeProblem();
  if (!problem) return;
  renderRecognitionLayer(editorDraftProblem(problem));
  openModal(els.recognitionLayerModal, els.recognitionLayerButton, els.recognitionLayerClose);
}

// --- 내보내기 바구니 ---------------------------------------------------------

const BASKET_STORAGE_KEY = "hwpmake.premium.basket.v1";

function persistBasket() {
  if (!isPremiumWorkspace()) return;
  if (typeof examSync !== "undefined") examSync.schedule();
  try {
    localStorage.setItem(BASKET_STORAGE_KEY, JSON.stringify(state.basket));
  } catch {
    // localStorage 비활성(사생활 모드 등)이면 조용히 무시한다. 세션 내 동작엔 지장 없음.
  }
}

function restoreBasket() {
  if (!isPremiumWorkspace()) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(BASKET_STORAGE_KEY) ?? localStorage.getItem("hwpmake.basket.v1") ?? "[]");
    if (Array.isArray(parsed)) {
      return parsed
        .filter((entry) => entry && typeof entry.id === "number")
        .map((entry) => ({ id: entry.id, label: String(entry.label || `#${entry.id}`),
          ...(typeof entry.answer === "string" && entry.answer ? { answer: entry.answer.slice(0, 50) } : {}) }));
    }
  } catch {
    // 손상된 저장값은 무시한다.
  }
  return [];
}

function restoreNumbering() {
  if (!isPremiumWorkspace()) return;
  try {
    const saved = JSON.parse(localStorage.getItem(PREMIUM_NUMBERING_KEY) || "null");
    if (saved?.mode === "preserve" || saved?.mode === "sequential") state.numberingMode = saved.mode;
    if (Number.isInteger(saved?.start) && saved.start >= 1 && saved.start <= 999) state.startNumber = saved.start;
  } catch { /* Ignore damaged or unavailable local recovery data. */ }
  els.numberingMode.value = state.numberingMode;
  els.startNumber.value = String(state.startNumber);
}

function outputNumber(problem, index) {
  return state.numberingMode === "preserve" ? String(problem?.number ?? "").trim() : Number.isInteger(state.startNumber) ? String(state.startNumber + index) : "";
}

function numberMapping(problem, index) {
  return `출력 ${outputNumber(problem, index) || "번호 없음"} · 원본 ${String(problem?.number ?? "").trim() || "번호 없음"}`;
}

function duplicateOriginalNumbers() {
  const seen = new Set();
  const duplicate = new Set();
  for (const entry of state.basket) {
    const value = String(resolveBasketProblem(entry)?.number ?? "").trim();
    if (value && seen.has(value)) duplicate.add(value);
    seen.add(value);
  }
  return [...duplicate];
}

function syncNumberingControls() {
  if (!isPremiumWorkspace()) return;
  const signature = JSON.stringify([state.numberingMode, state.startNumber, state.basket.map((entry) => [entry.id, resolveBasketProblem(entry)?.number])]);
  if (state.duplicateConfirmationKey !== signature) {
    els.confirmDuplicateNumbers.checked = false;
    state.duplicateConfirmationKey = signature;
  }
  const preserve = state.numberingMode === "preserve";
  const duplicates = preserve ? duplicateOriginalNumbers() : [];
  els.startNumber.disabled = preserve;
  els.duplicateNumberOption.classList.toggle("hidden", !duplicates.length);
  const valid = Number.isInteger(state.startNumber) && state.startNumber >= 1 && state.startNumber + Math.max(0, state.basket.length - 1) <= 999;
  const missing = preserve && state.basket.some((entry) => !String(resolveBasketProblem(entry)?.number ?? "").trim());
  els.numberingStatus.textContent = preserve
    ? (missing ? "원번호가 없는 문항이 있습니다. 원본 번호를 입력하거나 자동 번호를 선택하세요." : duplicates.length ? `중복 원번호 ${duplicates.join(", ")} · 아래 확인 후 출력할 수 있습니다.` : "원본 번호를 본문·정답·해설에 유지합니다.")
    : valid ? `${state.startNumber}번부터 ${state.basket.length ? state.startNumber + state.basket.length - 1 : state.startNumber}번까지 본문·정답·해설에 같은 번호를 적용합니다.` : "시작 번호와 마지막 출력 번호는 1~999의 정수여야 합니다.";
}

function numberingPayload({ basic = false } = {}) {
  if (basic || !isPremiumWorkspace()) return { workspace: "basic", numbering_mode: "preserve", start_number: 1 };
  syncNumberingControls();
  if (state.numberingMode === "sequential" && (!Number.isInteger(state.startNumber) || state.startNumber < 1 || state.startNumber + Math.max(0, state.basket.length - 1) > 999)) {
    throw new Error("시작 번호와 마지막 출력 번호는 1~999의 정수여야 합니다.");
  }
  if (state.numberingMode === "preserve" && duplicateOriginalNumbers().length && !els.confirmDuplicateNumbers.checked) {
    throw new Error("중복 원번호를 확인하고 확인란을 선택하거나 자동 번호를 사용하세요.");
  }
  const answers = Object.fromEntries(state.basket.filter((entry) => entry.answer).map((entry) => [entry.id, entry.answer]));
  return { workspace: "premium", numbering_mode: state.numberingMode, start_number: state.numberingMode === "preserve" ? 1 : state.startNumber, confirm_duplicate_numbers: state.numberingMode === "preserve" && els.confirmDuplicateNumbers.checked, answer_overrides: answers };
}

function changeNumbering() {
  if (!isPremiumWorkspace()) return;
  state.numberingMode = els.numberingMode.value === "preserve" ? "preserve" : "sequential";
  state.startNumber = els.startNumber.value === "" ? NaN : Number(els.startNumber.value);
  try { localStorage.setItem(PREMIUM_NUMBERING_KEY, JSON.stringify({ mode: state.numberingMode, start: state.startNumber })); } catch { /* Session remains usable. */ }
  renderBasket();
}

function inBasket(id) {
  return state.basket.some((entry) => entry.id === id);
}

function addToBasket(problem) {
  if (!inBasket(problem.id)) {
    state.basket.push({ id: problem.id, label: problemLabel(problem) });
  }
}

function addManyToBasket(problems, { replace = false } = {}) {
  if (replace) state.basket = [];
  for (const problem of problems) addToBasket(problem);
}

function insertBasketProblemAt(problem, targetIndex) {
  const existingIndex = state.basket.findIndex((entry) => entry.id === problem.id);
  const entry =
    existingIndex >= 0
      ? state.basket.splice(existingIndex, 1)[0]
      : { id: problem.id, label: problemLabel(problem) };
  const adjustedTarget = existingIndex >= 0 && existingIndex < targetIndex ? targetIndex - 1 : targetIndex;
  const index = Math.max(0, Math.min(adjustedTarget, state.basket.length));
  state.basket.splice(index, 0, entry);
}

function toggleBasket(problem) {
  if (inBasket(problem.id)) removeFromBasket(problem.id);
  else addToBasket(problem);
}

function removeFromBasket(id) {
  state.basket = state.basket.filter((entry) => entry.id !== id);
}

function clearBasket() {
  state.basket = [];
  renderList();
  renderBasket();
}

function moveBasketItem(index, target) {
  if (target < 0 || target >= state.basket.length) return;
  const [item] = state.basket.splice(index, 1);
  state.basket.splice(target, 0, item);
  renderBasket();
}

function renderOrderEditor(focusIndex = null) {
  const count = state.orderDraft.length;
  els.orderEditorCount.textContent = `담은 문제 ${count}개`;
  els.orderEditorApply.disabled = !count;
  els.orderEditorList.replaceChildren();
  if (!count) {
    const empty = document.createElement("div");
    empty.className = "order-editor-empty";
    empty.textContent = "적용할 문항이 없습니다. 취소하면 기존 순서를 유지합니다.";
    els.orderEditorList.append(empty);
    els.orderEditorStatus.textContent = "모든 문항이 임시 목록에서 제거됨";
    return;
  }
  state.orderDraft.forEach((entry, index) => {
    const problem = state.problemById.get(entry.id) || state.problems.find((item) => item.id === entry.id);
    const row = document.createElement("div");
    row.className = "order-editor-row";
    row.tabIndex = 0;
    row.dataset.orderIndex = String(index);
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", `${index + 1}번째 문항 ${entry.label}. Alt와 위아래 화살표로 이동하거나 Delete로 제거합니다.`);
    const number = document.createElement("span");
    number.className = "order-editor-index";
    number.textContent = outputNumber(problem, index) || "—";
    const copy = document.createElement("span");
    copy.className = "order-editor-copy";
    const title = document.createElement("strong");
    title.textContent = `${numberMapping(problem, index)} · ${problem?.title || entry.label}`;
    const snippet = document.createElement("span");
    snippet.textContent = compactText(problem?.stem || "본문 미리보기 없음");
    copy.append(title, snippet);
    const makeButton = (label, iconName, disabled, handler, danger = false) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = danger ? "danger" : "ghost";
      button.title = label;
      button.setAttribute("aria-label", label);
      button.disabled = disabled;
      button.append(icon(iconName));
      button.addEventListener("click", handler);
      return button;
    };
    const up = makeButton("위로 이동", "up", index === 0, () => moveOrderDraft(index, index - 1));
    const down = makeButton("아래로 이동", "down", index === count - 1, () => moveOrderDraft(index, index + 1));
    const remove = makeButton("임시 순서에서 제거", "close", false, () => removeOrderDraft(index), true);
    row.addEventListener("keydown", (event) => {
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        event.stopPropagation();
        moveOrderDraft(index, event.key === "ArrowUp" ? index - 1 : index + 1);
      } else if (event.key === "Delete") {
        event.preventDefault();
        event.stopPropagation();
        removeOrderDraft(index);
      }
    });
    row.append(number, copy, up, down, remove);
    els.orderEditorList.append(row);
  });
  if (focusIndex !== null) {
    const index = Math.max(0, Math.min(focusIndex, count - 1));
    window.requestAnimationFrame(() => els.orderEditorList.querySelector(`[data-order-index="${index}"]`)?.focus());
  }
}

function moveOrderDraft(index, target) {
  if (target < 0 || target >= state.orderDraft.length || index === target) return;
  const [item] = state.orderDraft.splice(index, 1);
  state.orderDraft.splice(target, 0, item);
  els.orderEditorStatus.textContent = `${item.label}을 ${target + 1}번째로 이동`;
  renderOrderEditor(target);
}

function removeOrderDraft(index) {
  const [item] = state.orderDraft.splice(index, 1);
  if (!item) return;
  els.orderEditorStatus.textContent = `${item.label}을 임시 목록에서 제거`;
  renderOrderEditor(Math.min(index, state.orderDraft.length - 1));
}

function openOrderEditor() {
  if (!state.basket.length) return;
  state.orderDraft = state.basket.map((entry) => ({ ...entry }));
  els.orderEditorStatus.textContent = "변경은 순서 적용을 누를 때 반영됩니다.";
  renderOrderEditor();
  openModal(els.orderEditorModal, els.orderEditorButton, els.orderEditorClose);
}

function cancelOrderEditor() {
  state.orderDraft = [];
  closeModal(els.orderEditorModal);
}

function applyOrderEditor() {
  if (!state.orderDraft.length) return;
  state.basket = state.orderDraft.map((entry) => ({ ...entry }));
  state.orderDraft = [];
  renderList();
  renderBasket();
  closeModal(els.orderEditorModal);
  toast("문항 순서를 적용했습니다.");
}

async function handleImportedProblems(
  created,
  { quick = false, preserveBasket = false, exportOverrides = null, existingProblems = [], exportSignal = null } = {},
) {
  if (quick && preserveBasket) {
    // 간단 변환: 스튜디오에서 담아 둔 시험지 구성(basket)과 편집 상태를 건드리지 않고
    // 방금 가져온 문항 + 같은 출처 재변환으로 건너뛴 기존 문항을 바로 내보낸다.
    renderList();
    const ids = [];
    for (const problem of [...created, ...existingProblems]) {
      if (problem?.id != null && !ids.includes(problem.id)) ids.push(problem.id);
    }
    if (!ids.length) {
      toast("새로 가져온 문제가 없습니다.");
      return false;
    }
    return exportSelected(ids, exportOverrides, { signal: exportSignal });
  }
  if (!created.length) {
    renderList();
    renderBasket();
    renderEditor();
    toast("새로 가져온 문제가 없습니다.");
    return false;
  }
  addManyToBasket(created, { replace: quick });
  renderBasket();
  await selectProblem(created[0].id);
  setSideMode("library");
  if (quick) {
    return exportSelected(created.map((problem) => problem.id));
  }
  return true;
}

// --- 예상 배치 · 분할 경고 (static/layout-planner.js) -------------------------
// HwpLayoutPlanner.planLayout() 은 문항 높이를 추정해 페이지/단 배치를 미리 계산하는 순수
// 클라이언트 라이브러리다. 실제 출력은 내보내기 시 서버 writer(app/hwpx_writer_v2.py 등)가
// 최종 확정하므로 여기서 만드는 값은 어디까지나 "내보내기 전 추정치"다.
//
// 템플릿 컬럼 수: planLayout 은 template.columns / template.inline_short_choices /
// template.answer_blank / template.include_answers / template.include_explanations 를 읽는다.
// 백엔드 ExamTemplate(app/exam_templates.py)의 export_option() 이 dataclass 전체 필드를
// 그대로 직렬화해 /api/export-templates 로 내려주므로, currentExportTemplate() 이 반환하는
// 객체를 그대로 넘기면 된다 — 별도 매핑표가 필요 없다. 참고로 현재 값은 kice_*(평가원 국어/
// 수학/영어/사탐/과탐 등) = columns 2, 그 외 basic/school_exam/legacy_* = columns 1 이다.
function resolveBasketProblem(entry) {
  return state.problemById.get(entry.id) || state.problems.find((item) => item.id === entry.id) || null;
}

function computeLayoutPlan() {
  const planner = window.HwpLayoutPlanner;
  if (!planner || !state.basket.length) return null;
  const template = currentExportTemplate() || { columns: 1 };
  const problems = state.basket.map(
    (entry, index) => ({ ...(resolveBasketProblem(entry) || { id: entry.id, title: entry.label, stem: entry.label }), number: outputNumber(resolveBasketProblem(entry), index) }),
  );
  return planner.planLayout(problems, template);
}

function layoutRiskLabel(index) {
  const entry = state.basket[index];
  if (!entry) return `${index + 1}번째 문항`;
  const problem = resolveBasketProblem(entry);
  return `${numberMapping(problem, index)} · ${problem?.title || entry.label}`;
}

function renderLayoutPlanSummary(plan) {
  if (els.layoutPlanSummary) {
    if (!plan) {
      els.layoutPlanSummary.textContent = "";
      els.layoutPlanSummary.removeAttribute("title");
      els.layoutPlanSummary.classList.remove("warn");
    } else {
      const parts = [`예상 ${plan.pageCount}쪽`, `${plan.columns}단`];
      if (plan.splitCount > 0) parts.push(`분할주의 ${plan.splitCount}문항`);
      els.layoutPlanSummary.textContent = parts.join(" · ");
      els.layoutPlanSummary.title =
        "내보내기 전 추정치 · 문항 높이 기준으로 계산한 예상 배치이며 실제 결과는 HWPX 만들기에서 확정됩니다.";
      els.layoutPlanSummary.classList.toggle("warn", plan.splitCount > 0);
    }
  }
  if (els.layoutPlanWarnings) {
    const risky = plan?.placements?.filter((item) => item.oversized) || [];
    if (!risky.length) {
      els.layoutPlanWarnings.classList.add("hidden");
      els.layoutPlanWarnings.textContent = "";
    } else {
      const names = risky.map((item) => layoutRiskLabel(item.index)).join(", ");
      els.layoutPlanWarnings.textContent =
        `분할 위험 ${risky.length}문항 — ${names}: 예상 높이가 한 단을 초과해 다음 단·페이지로 ` +
        "이어질 수 있습니다. 내보내기 전 추정치이며 실제 결과는 HWPX 만들기에서 확정됩니다.";
      els.layoutPlanWarnings.classList.remove("hidden");
    }
  }
}

function createLayoutRiskBadge(placement) {
  const badge = document.createElement("button");
  badge.type = "button";
  const isSplit = Boolean(placement.oversized);
  badge.className = `basket-risk-badge ${isSplit ? "split" : "shift"}`;
  const text = isSplit ? "분할 위험" : "단 이동";
  badge.textContent = text;
  const detail = isSplit
    ? "예상 높이가 한 단을 초과해 다음 단·페이지로 이어질 수 있습니다. 내보내기 전 추정치이며 실제 결과는 HWPX 만들기에서 확정됩니다."
    : `앞 문항 뒤 남은 공간에 들어가지 않아 ${placement.label}부터 시작할 것으로 예상됩니다. 내보내기 전 추정치입니다.`;
  badge.title = detail;
  badge.setAttribute("aria-label", `${text}: ${detail}`);
  badge.addEventListener("click", () => toast(detail));
  return badge;
}

function basketHasUnavailableProblems() {
  return state.basket.some((entry) => entry.availability || !resolveBasketProblem(entry));
}

function renderBasket() {
  syncNumberingControls();
  persistBasket();
  const count = state.basket.length;
  els.basketBadge.textContent = String(state.basket.length);
  els.selectedText.textContent = `담은 문제 ${count}개`;
  if (els.flowBasketCount) els.flowBasketCount.textContent = `담은 문제 ${count}개`;
  if (els.libraryBasketHint) els.libraryBasketHint.textContent = `담은 문제 ${count}개`;
  syncPaperPreviewMeta();
  if (els.basketClearButton) els.basketClearButton.disabled = !state.basket.length;
  if (els.orderEditorButton) els.orderEditorButton.disabled = !state.basket.length;
  const unavailable = basketHasUnavailableProblems();
  if (els.previewButton) els.previewButton.disabled = !count || state.conversionBusy || unavailable;
  if (els.exportButton) els.exportButton.disabled = !count || state.conversionBusy || unavailable;
  syncConversionReadyStatus();
  els.basketList.innerHTML = "";
  if (unavailable) {
    const notice = document.createElement("div");
    notice.className = "inline-error basket-recovery";
    notice.setAttribute("role", "status");
    const text = document.createElement("span");
    text.textContent = "확인할 수 없는 문항이 있습니다. 다시 확인하거나 해당 문항을 제거한 뒤 만들어 주세요.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "문항 다시 확인";
    retry.addEventListener("click", async () => {
      retry.disabled = true;
      retry.textContent = "확인 중…";
      await hydrateBasketProblems({ revalidate: true });
      renderBasket();
    });
    notice.append(text, retry);
    els.basketList.append(notice);
  }
  const layoutPlan = computeLayoutPlan();
  renderLayoutPlanSummary(layoutPlan);
  if (!state.basket.length) {
    const empty = document.createElement("div");
    empty.className = "basket-empty";
    empty.textContent = "왼쪽 문제 보관함에서 문항을 담으면 이곳에서 순서를 정할 수 있습니다.";
    els.basketList.append(empty);
    if (typeof studioViews !== "undefined") studioViews.refresh();
    window.requestAnimationFrame(() => updatePaperCanvasSize());
    return;
  }

  state.basket.forEach((entry, index) => {
    const problem = resolveBasketProblem(entry);
    if (problem) entry.label = problemLabel(problem);

    const row = document.createElement("div");
    row.className = `basket-row ${index % 2 === 0 ? "left-slot" : "right-slot"}`;
    row.classList.toggle("unavailable", Boolean(entry.availability || !problem));
    row.draggable = true;
    row.dataset.index = index;
    row.tabIndex = 0;
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", `${index + 1}번째 문항 ${problemLabel(problem || { title: entry.label })}. Alt+위아래 화살표로 순서를 바꾸고 Delete로 제거합니다.`);

    const handle = document.createElement("span");
    handle.className = "basket-handle";
    handle.append(icon("grip"));

    const body = document.createElement("span");
    body.className = "basket-body";

    const label = document.createElement("span");
    label.className = "basket-label";
    label.textContent = `${numberMapping(problem, index)} · ${problem?.title || entry.label}`;
    label.title = entry.label;

    const snippet = document.createElement("span");
    snippet.className = "basket-snippet";
    snippet.textContent = compactText(problem?.stem || entry.label);

    const position = document.createElement("span");
    position.className = "basket-position";
    position.textContent = entry.availability === "missing"
      ? "삭제되었거나 찾을 수 없는 문항 · 목록에서 제거해 주세요"
      : entry.availability || !problem
        ? "문항을 불러오지 못했습니다 · 다시 확인해 주세요"
        : `${index + 1}번째 문항 · 순서대로 출력됩니다`;

    body.append(label, snippet, position);
    const placement = layoutPlan?.placements?.[index];
    if (placement && (placement.oversized || placement.breakBefore)) {
      body.append(createLayoutRiskBadge(placement));
    }
    label.addEventListener("click", async () => {
      await selectProblem(entry.id);
    });

    const up = document.createElement("button");
    up.type = "button";
    up.className = "basket-btn";
    up.title = "위로 이동";
    up.setAttribute("aria-label", "위로 이동");
    up.append(icon("up"));
    up.addEventListener("click", () => moveBasketItem(index, index - 1));

    const down = document.createElement("button");
    down.type = "button";
    down.className = "basket-btn";
    down.title = "아래로 이동";
    down.setAttribute("aria-label", "아래로 이동");
    down.append(icon("down"));
    down.addEventListener("click", () => moveBasketItem(index, index + 1));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "basket-btn danger";
    remove.title = "목록에서 제거";
    remove.setAttribute("aria-label", "목록에서 제거");
    remove.append(icon("close"));
    remove.addEventListener("click", () => {
      removeFromBasket(entry.id);
      renderList();
      renderBasket();
    });

    row.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("text/plain", String(index));
      event.dataTransfer.setData("application/x-basket-index", String(index));
      event.dataTransfer.effectAllowed = "move";
      row.classList.add("dragging");
    });
    row.addEventListener("dragend", () => row.classList.remove("dragging"));
    row.addEventListener("keydown", (event) => {
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        event.stopPropagation();
        const target = event.key === "ArrowUp" ? index - 1 : index + 1;
        if (target >= 0 && target < state.basket.length) {
          moveBasketItem(index, target);
          window.requestAnimationFrame(() => els.basketList.querySelector(`[data-index="${target}"]`)?.focus());
        }
        return;
      }
      if (event.key === "Delete") {
        event.preventDefault();
        event.stopPropagation();
        removeFromBasket(entry.id);
        renderList();
        renderBasket();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        selectProblem(entry.id);
      }
    });
    row.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      row.classList.add("drag-over");
    });
    row.addEventListener("dragleave", () => row.classList.remove("drag-over"));
    row.addEventListener("drop", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      row.classList.remove("drag-over");
      const problemId = Number(event.dataTransfer.getData("application/x-problem-id"));
      if (!Number.isNaN(problemId) && problemId > 0) {
        const dropped = state.problems.find((item) => item.id === problemId);
        if (dropped) {
          insertBasketProblemAt(dropped, index);
          renderBasket();
          await selectProblem(dropped.id);
        }
        return;
      }
      const from = Number(event.dataTransfer.getData("application/x-basket-index") || event.dataTransfer.getData("text/plain"));
      if (!Number.isNaN(from) && from !== index) moveBasketItem(from, index);
    });

    up.disabled = index === 0;
    down.disabled = index === state.basket.length - 1;
    const actions = document.createElement("span");
    actions.className = "basket-row-actions";
    actions.append(up, down, remove);
    row.append(handle, body, actions);
    els.basketList.append(row);
  });
  if (typeof studioViews !== "undefined") studioViews.refresh();
  window.requestAnimationFrame(() => updatePaperCanvasSize());
}

// --- 내보내기 기록 -----------------------------------------------------------

function humanSize(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

function formatExportTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function loadExportHistory({ throwOnError = false } = {}) {
  try {
    const data = await api("/api/exports");
    state.exports = data.items || [];
    state.exportsError = null;
  } catch (error) {
    state.exports = [];
    state.exportsError = friendlyErrorMessage(error);
    renderHistory();
    if (throwOnError) throw error;
    return false;
  }
  renderHistory();
  return true;
}

function renderHistory() {
  renderSimpleHistory();
  const items = state.exports || [];
  els.historyBadge.textContent = String(items.length);
  els.historyList.innerHTML = "";
  if (state.exportsError) {
    const error = document.createElement("div");
    error.className = "inline-error";
    const message = document.createElement("span");
    message.textContent = `기록을 불러오지 못했습니다: ${state.exportsError}`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "다시 시도";
    retry.addEventListener("click", () => loadExportHistory());
    error.append(message, retry);
    els.historyList.append(error);
    return;
  }
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "basket-empty";
    empty.textContent = "아직 없음";
    els.historyList.append(empty);
    return;
  }
  for (const item of items.slice(0, 20)) {
    const row = document.createElement("div");
    row.className = "history-row";

    const link = document.createElement("a");
    link.className = "history-link";
    link.href = item.url;
    link.download = item.display_name || item.name;
    link.title = item.name;

    const name = document.createElement("span");
    name.className = "history-name";
    name.textContent = item.display_name || item.name;

    const meta = document.createElement("span");
    meta.className = "history-meta";
    const formatPill = document.createElement("b");
    formatPill.className = "source-pill";
    formatPill.textContent = (item.format || "").toUpperCase();
    meta.append(formatPill, document.createTextNode(` ${humanSize(item.size)} · ${formatExportTime(item.modified)}`));

    link.append(name, meta);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "basket-btn danger";
    remove.title = "기록 삭제";
    remove.setAttribute("aria-label", "기록 삭제");
    remove.append(icon("close"));
    remove.addEventListener("click", () => deleteExport(item.name));

    row.append(link, remove);
    els.historyList.append(row);
  }
}

async function deleteExport(name) {
  if (!window.confirm(`“${name}” 파일을 로컬 저장소에서 영구 삭제할까요?`)) return;
  try {
    await api(`/api/exports/${encodeURIComponent(name)}`, { method: "DELETE" });
    await loadExportHistory();
    toast("파일을 삭제했습니다.");
  } catch (error) {
    toast(`삭제 실패: ${error.message}`);
  }
}

// --- 문제 목록 ---------------------------------------------------------------

function renderList() {
  els.problemList.innerHTML = "";
  if (!state.problems.length) {
    const empty = document.createElement("div");
    empty.className = "empty-editor";
    empty.textContent = "왼쪽에서 파일·텍스트·URL을 가져오면 문제가 여기에 나타납니다.";
    els.problemList.append(empty);
    return;
  }
  for (const problem of state.problems) {
    const row = document.createElement("article");
    const selected = inBasket(problem.id);
    row.className = `problem-row ${problem.id === state.activeId ? "active" : ""} ${selected ? "selected" : ""}`;
    row.dataset.id = problem.id;
    row.draggable = true;

    const body = document.createElement("div");
    body.className = "problem-body";
    const title = document.createElement("div");
    title.className = "problem-title";
    const titleText = document.createElement("span");
    titleText.textContent = problemLabel(problem);
    const sourcePill = document.createElement("b");
    sourcePill.className = "source-pill";
    sourcePill.textContent = sourceLabel(problem.source_type);
    title.append(titleText, sourcePill);
    if (problem.problem_type === "passage") {
      const passagePill = document.createElement("b");
      passagePill.className = "source-pill passage";
      passagePill.textContent = "지문";
      title.append(passagePill);
    }

    const meta = document.createElement("div");
    meta.className = "problem-meta";
    meta.textContent = [problem.subject, problem.unit, problem.tags].filter(Boolean).join(" · ") || problem.source_name || "로컬";

    const preview = document.createElement("div");
    preview.className = "problem-preview";
    preview.textContent = problem.stem || (problem.image_paths?.length ? "이미지 첨부" : "본문 없음");

    const mergeButton = document.createElement("button");
    mergeButton.type = "button";
    mergeButton.className = `problem-merge-btn ${selected ? "active" : ""}`;
    mergeButton.textContent = selected ? "빼기" : "시험지에 담기";
    mergeButton.title = selected ? "시험지 구성에서 빼기" : "시험지 구성에 담기";
    mergeButton.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleBasket(problem);
      renderList();
      renderBasket();
      window.requestAnimationFrame(() => els.problemList.querySelector(`[data-id="${problem.id}"] .problem-merge-btn`)?.focus());
    });

    const action = document.createElement("div");
    action.className = "problem-action";

    const status = document.createElement("span");
    status.className = `problem-status ${selected ? "selected" : ""}`;
    status.textContent = selected ? "담김" : "보관함";

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "problem-edit-btn";
    editButton.textContent = "편집";
    editButton.setAttribute("aria-label", `${problemLabel(problem)} 편집`);
    editButton.addEventListener("click", async () => {
      await selectProblem(problem.id);
      window.requestAnimationFrame(() => els.editTitle?.focus({ preventScroll: true }));
    });

    body.append(title, meta, preview);
    action.append(status, editButton, mergeButton);
    row.append(body, action);
    row.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("application/x-problem-id", String(problem.id));
      event.dataTransfer.effectAllowed = "copyMove";
      row.classList.add("dragging");
    });
    row.addEventListener("dragend", () => row.classList.remove("dragging"));
    els.problemList.append(row);
  }
}

function activeProblem() {
  return state.problemById.get(state.activeId) || state.problems.find((item) => item.id === state.activeId) || null;
}

async function selectProblem(problemId) {
  if (problemId === state.activeId) return;
  const saved = await flushActiveDraft({ quiet: true });
  if (!saved) return;
  state.activeId = problemId;
  setWorkflowStep(2);
  renderList();
  renderEditor();
  if (mobileWorkspaceActive()) setMobilePane("editor", { focus: true });
  if (typeof studioViews !== "undefined") studioViews.refresh();
}

function renderEditor() {
  const problem = activeProblem();
  clearAIResult();
  if (!problem) {
    els.emptyEditor.classList.remove("hidden");
    els.editorForm.classList.add("hidden");
    renderContentInspector(null);
    if (els.deleteButton) els.deleteButton.disabled = true;
    if (els.editorContext) {
      els.editorContext.textContent = "선택 없음";
      els.editorContext.removeAttribute("title");
    }
    state.draftDirty = false;
    setSaveStatus("변경 없음");
    return;
  }
  els.emptyEditor.classList.add("hidden");
  els.editorForm.classList.remove("hidden");
  if (els.deleteButton) els.deleteButton.disabled = false;
  if (els.editorContext) {
    const context = problemLabel(problem);
    els.editorContext.textContent = context;
    els.editorContext.title = context;
  }
  els.editNumber.value = problem.number || "";
  els.editTitle.value = problem.title || "";
  els.editSubject.value = problem.subject || "";
  els.editUnit.value = problem.unit || "";
  els.editTags.value = problem.tags || "";
  els.editStem.value = problem.stem || "";
  els.editChoices.value = (problem.choices || []).join("\n");
  els.editAnswer.value = problem.answer || "";
  els.editSource.value = problem.source_name || "";
  els.editExplanation.value = problem.explanation || "";
  renderContentInspector(problem);
  els.imagePreview.innerHTML = "";
  (problem.image_urls || []).forEach((url, index) => {
    const figure = document.createElement("div");
    figure.className = "image-figure";

    const image = document.createElement("img");
    image.src = url;
    image.alt = problem.title || "첨부 이미지";

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "image-remove";
    remove.title = "이미지 삭제";
    remove.setAttribute("aria-label", "이미지 삭제");
    remove.append(icon("close"));
    remove.addEventListener("click", () => removeImage(problem, index));

    figure.append(image, remove);
    els.imagePreview.append(figure);
  });
  state.draftDirty = false;
  setSaveStatus("저장됨", "saved");
  syncAIActionState();
  if (typeof studioViews !== "undefined") studioViews.refresh();
}

function editorPayload(problem, imagePaths) {
  return {
    source_type: problem.source_type || "manual",
    source_name: els.editSource.value.trim(),
    source_page: problem.source_page || null,
    number: els.editNumber.value.trim(),
    subject: els.editSubject.value.trim(),
    unit: els.editUnit.value.trim(),
    tags: els.editTags.value.trim(),
    title: els.editTitle.value.trim(),
    stem: els.editStem.value,
    choices: els.editChoices.value.split("\n").map((item) => item.trim()).filter(Boolean),
    answer: els.editAnswer.value.trim(),
    explanation: els.editExplanation.value,
    image_paths: imagePaths,
    tables: Array.isArray(problem.tables) ? problem.tables : [],
  };
}

function editorDraftProblem(problem) {
  return {
    ...problem,
    ...editorPayload(problem, problem.image_paths || []),
  };
}

function refreshEditorInspector() {
  const problem = activeProblem();
  if (!problem || els.editorForm.classList.contains("hidden")) return;
  renderContentInspector(editorDraftProblem(problem));
}

function markDraftDirty() {
  if (!activeProblem() || els.editorForm.classList.contains("hidden")) return;
  state.draftRevision += 1;
  state.draftDirty = true;
  setSaveStatus("저장되지 않은 변경", "saving");
  window.clearTimeout(markDraftDirty.timer);
  markDraftDirty.timer = window.setTimeout(() => flushActiveDraft({ quiet: true }), 900);
}

async function flushActiveDraft({ quiet = false } = {}) {
  const problem = activeProblem();
  if (!problem || !state.draftDirty) return true;
  if (state.savingDraftPromise) {
    const saved = await state.savingDraftPromise;
    if (!saved) return false;
    return state.draftDirty ? flushActiveDraft({ quiet }) : true;
  }
  const problemId = problem.id;
  const revision = state.draftRevision;
  const payload = editorPayload(problem, problem.image_paths || []);
  state.savingDraft = true;
  setSaveStatus("저장 중…", "saving");
  state.savingDraftPromise = (async () => {
    try {
      const updated = await api(`/api/problems/${problemId}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      const savedProblem = updated.item || updated;
      if (savedProblem?.id) {
        state.problemById.set(savedProblem.id, savedProblem);
        const index = state.problems.findIndex((item) => item.id === savedProblem.id);
        if (index >= 0) state.problems[index] = savedProblem;
      }
      const currentRevisionSaved = state.activeId === problemId && state.draftRevision === revision;
      state.draftDirty = !currentRevisionSaved;
      setSaveStatus(currentRevisionSaved ? "저장됨" : "새 변경 저장 대기…", currentRevisionSaved ? "saved" : "saving");
      renderList();
      renderBasket();
      if (!quiet && currentRevisionSaved) toast("문항을 저장했습니다.");
      return true;
    } catch (error) {
      state.draftDirty = true;
      setSaveStatus("저장 실패", "error");
      if (!quiet) toast(`저장 실패: ${friendlyErrorMessage(error)}`);
      return false;
    } finally {
      state.savingDraft = false;
      state.savingDraftPromise = null;
    }
  })();
  const saved = await state.savingDraftPromise;
  if (!saved) return false;
  if (state.activeId === problemId && state.draftDirty) {
    return flushActiveDraft({ quiet });
  }
  return true;
}

async function hydrateBasketProblems({ revalidate = true } = {}) {
  const missingIds = [...new Set(state.basket.map((entry) => entry.id).filter((id) => revalidate || !state.problemById.has(id)))];
  if (!missingIds.length) return;
  for (let offset = 0; offset < missingIds.length; offset += 100) {
    const batch = missingIds.slice(offset, offset + 100);
    const settled = await Promise.allSettled(batch.map((id) => api(`/api/problems/${id}`)));
    settled.forEach((result, index) => {
      const id = batch[index];
      const entry = state.basket.find((item) => item.id === id);
      if (!entry) return;
      if (result.status !== "fulfilled") {
        entry.availability = result.reason?.status === 404 ? "missing" : "retry";
        return;
      }
      const problem = result.value?.item || result.value;
      if (problem?.id === id) {
        state.problemById.set(problem.id, problem);
        delete entry.availability;
      } else {
        entry.availability = "retry";
      }
    });
  }
}

function renderProblemLoadError(error) {
  const message = friendlyErrorMessage(error);
  els.problemList.replaceChildren();
  const panel = document.createElement("div");
  panel.className = "inline-error";
  const text = document.createElement("span");
  text.textContent = `문제 목록을 불러오지 못했습니다: ${message}`;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "다시 시도";
  retry.addEventListener("click", () => loadProblems().catch(renderProblemLoadError));
  panel.append(text, retry);
  els.problemList.append(panel);
  els.loadMoreProblemsButton?.classList.add("hidden");
  els.statusText.textContent = "문제 목록 연결 실패";
}

async function removeImage(problem, index) {
  const imagePaths = (problem.image_paths || []).filter((_, i) => i !== index);
  try {
    await api(`/api/problems/${problem.id}`, {
      method: "PUT",
      body: JSON.stringify(editorPayload(problem, imagePaths)),
    });
    await loadProblems();
    toast("이미지를 삭제했습니다.");
  } catch (error) {
    toast(`이미지 삭제 실패: ${error.message}`);
  }
}

async function attachImages() {
  const problem = activeProblem();
  const files = Array.from(els.attachInput.files || []);
  if (!problem || !files.length) return;
  if (!validateUploadSizes(files)) return;
  try {
    // 첨부 전에 현재 편집 내용을 먼저 저장해 둔다.
    await api(`/api/problems/${problem.id}`, {
      method: "PUT",
      body: JSON.stringify(editorPayload(problem, problem.image_paths || [])),
    });
    for (const file of files) {
      await api(`/api/problems/${problem.id}/images`, {
        method: "POST",
        body: JSON.stringify({ filename: file.name, data_base64: await fileToBase64(file) }),
      });
    }
    els.attachInput.value = "";
    await loadProblems();
    toast(`이미지 ${files.length}개를 첨부했습니다.`);
  } catch (error) {
    toast(`이미지 첨부 실패: ${error.message}`);
  }
}

function metadata() {
  return {
    subject: els.metaSubject.value.trim(),
    unit: els.metaUnit.value.trim(),
    tags: els.metaTags.value.trim(),
  };
}

// --- 가져오기 ----------------------------------------------------------------

const EXT_KINDS = {
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  bmp: "image",
  tif: "image",
  tiff: "image",
  hwp: "hwp",
  hwpx: "hwpx",
  docx: "docx",
  txt: "text",
  text: "text",
  md: "text",
  markdown: "text",
  csv: "csv",
  tsv: "csv",
  db: "sqlite",
  sqlite: "sqlite",
  sqlite3: "sqlite",
};

function kindForFile(file) {
  const chosen = els.importKind.value;
  if (chosen !== "auto") return chosen;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  return EXT_KINDS[ext] || null;
}

function fileToBase64(file, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(new DOMException("작업이 취소되었습니다.", "AbortError"));
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.includes(",") ? result.split(",", 2)[1] : result);
    };
    if (signal?.aborted) {
      reject(new DOMException("작업이 취소되었습니다.", "AbortError"));
      return;
    }
    signal?.addEventListener("abort", () => reader.abort(), { once: true });
    reader.readAsDataURL(file);
  });
}

function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    const chunk = bytes.subarray(index, index + 0x8000);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function setImportButtonsDisabled(buttons, disabled) {
  for (const button of buttons.filter(Boolean)) button.disabled = disabled;
}

function validateUploadSizes(files) {
  // 0바이트 파일은 서버로 보내지 않는다(보내면 422 입력 검증 오류만 돌아온다).
  const empty = Array.from(files || []).find((file) => Number(file?.size) === 0);
  if (empty) {
    toast(`${empty.name}: 빈 파일(0바이트)이라 변환할 수 없습니다. 내용이 들어 있는 파일을 다시 선택해 주세요.`);
    return false;
  }
  const oversized = Array.from(files || []).find((file) => Number(file.size || 0) > MAX_CLIENT_UPLOAD_BYTES);
  if (!oversized) return true;
  const sizeMb = Math.ceil(oversized.size / (1024 * 1024));
  toast(`${oversized.name}은 ${sizeMb}MB입니다. 파일은 64MB 이하만 처리할 수 있습니다.`);
  return false;
}

function setImportProgress(message = "", active = false) {
  if (els.importProgressText) els.importProgressText.textContent = message;
  els.importProgress?.classList.toggle("hidden", !active);
  if (state.simpleConversionBusy && active && message) {
    setSimpleConversionStatus(message, "working");
  }
}

function confirmQuickReplace(quick) {
  if (!quick || !state.basket.length) return true;
  return window.confirm(`현재 시험지의 ${state.basket.length}개 문항을 새로 가져올 문항으로 바꾸고 바로 만들까요? 기존 문항 자체는 삭제되지 않습니다.`);
}

function isPdfFile(file) {
  return file?.type === "application/pdf" || /\.pdf$/i.test(file?.name || "");
}

async function importFiles({
  quick = false,
  skipReplaceConfirm = false,
  preserveBasket = false,
  autoKind = false,
  exportOverrides = null,
} = {}) {
  const files = Array.from(els.fileInput.files || []);
  if (!files.length) {
    toast("파일을 선택하세요.");
    return;
  }
  if (!skipReplaceConfirm && !confirmQuickReplace(quick)) return false;
  if (!validateUploadSizes(files)) return;
  const controller = new AbortController();
  state.importController = controller;
  const actionButton = quick ? els.quickImportButton : els.importButton;
  setButtonBusy(actionButton, true, quick ? "가져와서 만드는 중..." : "가져오는 중...");
  setImportButtonsDisabled([els.importButton, els.quickImportButton, els.layoutExportButton], true);
  let total = 0;
  const notices = [];
  const created = [];
  const existing = [];
  try {
    for (const [index, file] of files.entries()) {
      setImportProgress(`${index + 1}/${files.length} · ${file.name} 읽는 중`, true);
      // autoKind(간단 변환)는 스튜디오의 형식 선택값을 읽지도 바꾸지도 않는다.
      const kind = autoKind
        ? EXT_KINDS[(file.name.split(".").pop() || "").toLowerCase()] || null
        : kindForFile(file);
      if (!kind) {
        notices.push(`${file.name}: 지원하지 않는 형식이라 건너뜀`);
        continue;
      }
      const dataBase64 = await fileToBase64(file, { signal: controller.signal });
      setImportProgress(`${index + 1}/${files.length} · ${file.name} 문항 인식 중`, true);
      const result = await api("/api/import", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          kind,
          filename: file.name,
          data_base64: dataBase64,
          metadata: metadata(),
        }),
      });
      const resultCreated = result.created || [];
      total += resultCreated.length;
      created.push(...resultCreated);
      existing.push(...(result.existing || []));
      notices.push(...(result.notices || []));
    }
    if (state.simpleConversionBusy) state.simpleNotices = notices;
    await loadProblems({ render: false });
    const completed = await handleImportedProblems(created, {
      quick,
      preserveBasket,
      exportOverrides,
      existingProblems: existing,
      exportSignal: controller.signal,
    });
    // 새 문항도 기존 문항도 없으면 '0개 문항을 가져와…' 대신 서버 사유를 먼저 보인다.
    const nothingImported = !created.length && !existing.length && notices.length;
    toast(
      nothingImported
        ? `가져온 문항이 없습니다: ${notices[0]}`
        : quick && completed
          ? `${total}개 문항으로 시험지 파일을 만들었습니다.${notices.length ? ` ${notices[0]}` : ""}`
          : quick
            ? `${total}개 문항은 가져왔지만 파일 만들기는 완료되지 않았습니다.`
            : `${total}개 문항을 가져와 시험지 구성에 담았습니다.${notices.length ? ` ${notices[0]}` : ""}`
    );
    els.fileInput.value = "";
    els.fileName.textContent = "HWP, HWPX, DOCX, PDF, 이미지, TXT";
    return Boolean(completed);
  } catch (error) {
    const message = friendlyErrorMessage(error);
    if (state.simpleConversionBusy) state.simpleFailure = `${message}${created.length ? ` · ${created.length}개 문항은 이미 가져왔습니다.` : ""}`;
    if (!created.length && message === "작업이 취소되었습니다.") {
      try {
        await loadProblems();
      } catch (refreshError) {
        toast(`작업을 취소했지만 서버 목록을 다시 확인하지 못했습니다: ${friendlyErrorMessage(refreshError)}`);
        return;
      }
    }
    if (created.length) {
      try {
        await loadProblems({ render: false });
        if (!preserveBasket) {
          addManyToBasket(created, { replace: quick });
          renderBasket();
          await selectProblem(created[0].id);
          setSideMode("library");
        }
      } catch (refreshError) {
        toast(`${created.length}개는 이미 가져왔지만 목록 새로고침에 실패했습니다: ${friendlyErrorMessage(refreshError)}`);
        return;
      }
    }
    if (message === "작업이 취소되었습니다.") {
      toast(created.length ? `작업을 취소했습니다. ${created.length}개 문항은 이미 가져와 목록에 반영했습니다.` : message);
    } else {
      toast(created.length ? `가져오기가 중단됐습니다. ${created.length}개는 반영했습니다: ${message}` : `가져오기 실패: ${message}`);
    }
    return false;
  } finally {
    // 다른 실행이 이미 새 컨트롤러를 등록했다면(모드 전환 후 동시 실행) 건드리지 않는다.
    if (state.importController === controller) state.importController = null;
    setImportProgress("", false);
    setButtonBusy(actionButton, false);
    setImportButtonsDisabled([els.importButton, els.quickImportButton, els.layoutExportButton], false);
  }
}

async function exportPdfLayoutFiles({ layoutMode = "coordinate", mathAi = null, collect = null } = {}) {
  const files = Array.from(els.fileInput.files || []);
  if (!files.length) {
    toast("PDF 파일을 선택하세요.");
    return;
  }
  const pdfFiles = files.filter(isPdfFile);
  if (!pdfFiles.length) {
    toast("PDF 파일만 원본 레이아웃 HWPX로 만들 수 있습니다.");
    return;
  }
  if (!validateUploadSizes(pdfFiles)) return;
  const controller = new AbortController();
  state.importController = controller;
  const results = [];
  // coordinate는 호환용 요청 이름이며 서버에서 structured와 같은 편집형 경로를 사용한다.
  const useMathAi = mathAi === null ? Boolean(els.layoutMathAi?.checked) : Boolean(mathAi);

  const outputFormat = preferredDocumentFormat();
  const outputLabel = outputFormat === "hwp" ? "한글(HWP)" : "편집형 HWPX";
  setButtonBusy(els.layoutExportButton, true, `${outputLabel} 변환 중...`);
  setImportButtonsDisabled([els.importButton, els.quickImportButton, els.layoutExportButton], true);
  try {
    for (const [index, file] of pdfFiles.entries()) {
      const progressLabel = `${outputLabel} 변환 중`;
      setImportProgress(`${index + 1}/${pdfFiles.length} · ${file.name} ${progressLabel}`, true);
      const payload = {
        filename: file.name,
        data_base64: await fileToBase64(file, { signal: controller.signal }),
        boxed_passages: true,
        layout_mode: layoutMode,
        variant_policy: "all",
        native_math: true,
        output_format: outputFormat,
      };
      if (useMathAi) {
        payload.math_ai_recognition = true;
        payload.math_ai_model = "gemini-3.5-flash";
      }
      const result = await api("/api/pdf-layout-export", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify(payload),
      });
      if (!result.export?.url) throw new Error("생성 파일의 다운로드 주소가 없습니다. 최근 변환을 새로고침해 확인해 주세요.");
      results.push(result);
      if (collect) collect.push(result);
      if (result.export?.url) {
        const link = document.createElement("a");
        link.href = result.export.url;
        link.download = result.export.name || `${file.name}.${outputFormat}`;
        document.body.append(link);
        link.click();
        link.remove();
      }
    }
    await loadExportHistory();
    const reviewNotes = results.map(conversionReview).filter(Boolean).map(reviewHeadline);
    const hwpFallbacks = results.filter((result) => result.hwp && !result.hwp.ok).length;
    const madeLabel = outputFormat === "hwp" && !hwpFallbacks ? "한글(HWP) 파일" : outputFormat === "hwp" ? `한글(HWP) 파일(${hwpFallbacks}개는 HWPX)` : "편집형 HWPX";
    toast(`${results.length}개 PDF를 ${madeLabel}로 만들었습니다.${reviewNotes.length ? ` ${reviewNotes.join(" · ")}` : ""}`);
    return results.length === pdfFiles.length;
  } catch (error) {
    const message = friendlyErrorMessage(error);
    if (state.simpleConversionBusy) {
      // 간단 모드는 서버 사유에 섞인 내부 영문 예외·경로를 빼고 보여 주고, 폴백 판단용으로 오류를 남긴다.
      state.simpleFailure = `${layoutFailureReason(error)}${results.length ? ` · ${results.length}개 파일은 이미 생성되었습니다.` : ""}`;
      if (!results.length) state.simpleLayoutError = error;
    }
    if (!results.length && message === "작업이 취소되었습니다.") {
      try {
        await loadExportHistory();
      } catch (refreshError) {
        toast(`작업을 취소했지만 서버 기록을 다시 확인하지 못했습니다: ${friendlyErrorMessage(refreshError)}`);
        return;
      }
    }
    if (results.length) {
      try {
        await loadExportHistory();
      } catch (refreshError) {
        toast(`${results.length}개 파일은 이미 만들었지만 기록 새로고침에 실패했습니다: ${friendlyErrorMessage(refreshError)}`);
        return;
      }
    }
    if (message === "작업이 취소되었습니다.") {
      toast(results.length ? `작업을 취소했습니다. ${results.length}개 파일은 이미 만들어 기록에 반영했습니다.` : message);
    } else {
      toast(results.length ? `변환이 중단됐습니다. ${results.length}개 파일은 완료했습니다: ${message}` : `원본 레이아웃 변환 실패: ${message}`);
    }
    return false;
  } finally {
    // 다른 실행이 이미 새 컨트롤러를 등록했다면(모드 전환 후 동시 실행) 건드리지 않는다.
    if (state.importController === controller) state.importController = null;
    setImportProgress("", false);
    setButtonBusy(els.layoutExportButton, false);
    setImportButtonsDisabled([els.importButton, els.quickImportButton, els.layoutExportButton], false);
  }
}

async function collectFromUrl({ quick = false } = {}) {
  if (state.collecting) return;
  const url = els.collectUrl.value.trim();
  if (!url) {
    toast("수집할 URL을 입력하세요.");
    return;
  }
  if (!confirmQuickReplace(quick)) return;
  state.collecting = true;
  const actionButton = quick ? els.quickCollectButton : els.collectButton;
  setButtonBusy(actionButton, true, quick ? "가져와서 만드는 중..." : "가져오는 중...");
  setImportButtonsDisabled([els.collectButton, els.quickCollectButton], true);
  try {
    const result = await api("/api/collect", {
      method: "POST",
      body: JSON.stringify({ url, metadata: metadata() }),
    });
    await loadProblems({ render: false });
    const completed = await handleImportedProblems(result.created || [], { quick });
    toast(
      quick && !completed
        ? `${result.created?.length || 0}개 문항은 가져왔지만 파일 만들기는 완료되지 않았습니다.`
        : result.notices?.[0] || `${result.created?.length || 0}개 문항을 가져왔습니다.`
    );
    els.collectUrl.value = "";
  } catch (error) {
    toast(`수집 실패: ${friendlyErrorMessage(error)}`);
  } finally {
    state.collecting = false;
    setButtonBusy(actionButton, false);
    setImportButtonsDisabled([els.collectButton, els.quickCollectButton], false);
  }
}

async function addManualProblem({ quick = false } = {}) {
  const title = els.manualTitle.value.trim();
  const stem = els.manualStem.value.trim();
  if (!title && !stem) {
    toast("제목이나 본문을 입력하세요.");
    return;
  }
  if (!confirmQuickReplace(quick)) return;
  const actionButton = quick ? els.quickManualButton : els.manualButton;
  setButtonBusy(actionButton, true, quick ? "가져와서 만드는 중..." : "추가하는 중...");
  setImportButtonsDisabled([els.manualButton, els.quickManualButton], true);
  try {
    const result = await api("/api/import-text", {
      method: "POST",
      body: JSON.stringify({
        title,
        text: stem || title,
        metadata: metadata(),
        source_type: "manual",
      }),
    });
    const created = result.created || [];
    els.manualTitle.value = "";
    els.manualStem.value = "";
    await loadProblems({ render: false });
    const completed = await handleImportedProblems(created, { quick });
    toast(
      quick && completed
        ? `${created.length}개 문항으로 시험지 파일을 만들었습니다.${result.notices?.[1] ? ` ${result.notices[1]}` : ""}`
        : quick
          ? `${created.length}개 문항은 가져왔지만 파일 만들기는 완료되지 않았습니다.`
          : `${created.length}개 문항을 가져와 시험지 구성에 담았습니다.${result.notices?.[1] ? ` ${result.notices[1]}` : ""}`
    );
  } catch (error) {
    toast(`입력 실패: ${friendlyErrorMessage(error)}`);
  } finally {
    setButtonBusy(actionButton, false);
    setImportButtonsDisabled([els.manualButton, els.quickManualButton], false);
  }
}

async function saveActive(event) {
  event.preventDefault();
  state.draftRevision += 1;
  state.draftDirty = true;
  await flushActiveDraft({ quiet: false });
}

async function deleteActive() {
  const problem = activeProblem();
  if (!problem) return;
  if (!window.confirm(`“${problemLabel(problem)}” 문항을 영구 삭제할까요?`)) return;
  try {
    await api(`/api/problems/${problem.id}`, { method: "DELETE" });
    removeFromBasket(problem.id);
    state.activeId = null;
    await loadProblems();
    toast("삭제했습니다.");
  } catch (error) {
    toast(`삭제 실패: ${error.message}`);
  }
}

// Starlette 는 비ASCII 이름을 소문자 filename*=utf-8''… 로 보낸다. 대소문자를 가리지 않고 읽고,
// 디코딩에 실패하면('%'가 든 제목 등) 예외 대신 대체 이름을 쓴다(예외가 나면 다운로드가 시작되지 않는다).
function downloadFilename(disposition, fallback) {
  const header = String(disposition || "");
  const encoded = /filename\*\s*=\s*[\w-]*'[^']*'([^;]+)/i.exec(header)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim().replace(/^"|"$/g, ""));
    } catch {
      // 잘못된 퍼센트 인코딩이면 아래 일반 filename= 또는 대체 이름을 쓴다.
    }
  }
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header);
  const name = (plain?.[1] ?? plain?.[2] ?? "").trim();
  return name || fallback;
}

async function exportSelected(idsOverride = null, overrides = null, { signal = null } = {}) {
  if (!idsOverride && basketHasUnavailableProblems()) {
    toast("확인하지 못한 문항이 있습니다. 시험지 목록에서 다시 확인해 주세요.");
    return false;
  }
  if (!(Array.isArray(idsOverride) ? idsOverride : state.basket).length) {
    toast("먼저 시험지에 넣을 문제를 담으세요.");
    return false;
  }
  if (!(await flushActiveDraft({ quiet: true }))) {
    toast("편집 중인 문항을 저장하지 못해 내보내기를 중단했습니다.");
    return false;
  }
  // A result is only made from a composition the server has confirmed.
  if (!overrides && typeof examSync !== "undefined" && !(await examSync.flush())) {
    toast("시험지를 저장하지 못해 내보내기를 중단했습니다. 위쪽 저장 상태를 확인해 주세요.");
    return false;
  }
  // Saving can change source numbers and invalidate duplicate acknowledgement.
  const ids = Array.isArray(idsOverride) ? [...idsOverride] : state.basket.map((entry) => entry.id);
  if (!ids.length) return false;
  let numbering;
  try { numbering = numberingPayload({ basic: Boolean(overrides) }); } catch (error) { toast(error.message); return false; }
  if (!overrides) {
    // 간단 변환(overrides)에서는 숨겨진 스튜디오의 워크플로 단계·모바일 pane을 건드리지 않는다.
    setWorkflowStep(3);
    if (mobileWorkspaceActive()) setMobilePane("preview", { focus: true });
  }
  // overrides가 오면(간단 변환) 스튜디오 폼 상태를 읽거나 바꾸지 않고 그대로 사용한다.
  const exportTitle = overrides?.title ?? (els.exportTitle.value.trim() || DEFAULT_EXPORT_TITLE);
  const exportFormat = overrides?.format ?? els.exportFormat.value;
  const templateKey = overrides?.templateKey ?? (els.exportTemplate.value || "basic");
  const includeAnswerSheet = overrides?.includeAnswerSheet ?? els.exportAnswerSheet.checked;
  const nativeMath =
    ["hwpx", "hwp"].includes(exportFormat) && Boolean(overrides?.nativeMath ?? els.exportNativeMath?.checked);
  const format = String(exportFormat || "hwpx").toUpperCase();
  state.conversionBusy = true;
  setButtonBusy(els.exportButton, true, `${format} 변환 중...`);
  setConversionStatus(`문항 ${ids.length}개를 ${format} 파일로 변환하고 있습니다.`, "working");
  els.previewButton.disabled = true;
  els.exportButton.disabled = true;
  let deliveredFormat = exportFormat;
  let hwpFallbackNote = "";
  try {
    const requestExport = async (requestedFormat) => {
      try {
        return await fetch("/api/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: signal || undefined,
          body: JSON.stringify({
            ids,
            title: exportTitle,
            format: requestedFormat,
            template_key: templateKey,
            include_answer_sheet: includeAnswerSheet,
            native_math: nativeMath,
            ...numbering,
          }),
        });
      } catch (error) {
        throw new Error(friendlyErrorMessage(error));
      }
    };
    let response = await requestExport(exportFormat);
    if (!response.ok) {
      const error = await responseError(response);
      // HWP가 HWPX와 같은 내용으로 만들어지지 않으면 확인된 HWPX를 대신 내려받는다.
      if (exportFormat !== "hwp" || !["hwp_convert_failed", "hwp_unavailable"].includes(error.detail?.code)) throw error;
      hwpFallbackNote = error.detail?.message || "HWP로 저장하지 못했습니다.";
      deliveredFormat = "hwpx";
      response = await requestExport("hwpx");
      if (!response.ok) throw await responseError(response);
    }
    const blob = await response.blob();
    const disposition = response.headers.get("content-disposition") || "";
    const filename = downloadFilename(disposition, `${exportTitle}.${deliveredFormat}`);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    if (!state.simpleConversionBusy) URL.revokeObjectURL(url);
    await loadExportHistory();
    if (state.simpleConversionBusy) {
      state.simpleDownloadUrl = url;
      state.simpleLastArtifact = state.exports.find((item) => item.name === filename || item.display_name === filename)
        || { name: filename, url, format: deliveredFormat, size: blob.size };
    }
    if (hwpFallbackNote) {
      setConversionStatus(`HWPX로 대신 저장 · ${filename} 다운로드를 시작했습니다. ${hwpFallbackNote}`, "success");
      toast(`${ids.length}개 문항을 HWPX로 내보냈습니다. ${hwpFallbackNote}`);
    } else {
      setConversionStatus(`${format} 변환 완료 · ${filename} 다운로드를 시작했습니다.`, "success");
      toast(`${ids.length}개 문항을 내보냈습니다.`);
    }
    return true;
  } catch (error) {
    const message = friendlyErrorMessage(error);
    setConversionStatus(`${format} 변환 실패 · ${message}`, "error");
    if (error.detail?.code === "missing_problems") {
      await hydrateBasketProblems({ revalidate: true });
      renderBasket();
      setConversionStatus(`${format} 변환 실패 · ${message}`, "error");
    }
    toast(`내보내기 실패: ${message}`);
    return false;
  } finally {
    state.conversionBusy = false;
    setButtonBusy(els.exportButton, false);
    els.previewButton.disabled = !state.basket.length || basketHasUnavailableProblems();
    els.exportButton.disabled = !state.basket.length || basketHasUnavailableProblems();
  }
}

function renderActualPreviewThumbs() {
  const widthFit = document.getElementById("actualPreviewWidthFit");
  if (widthFit) widthFit.onclick = fitActualPreviewWidth;
  els.previewThumbs.replaceChildren();
  state.actualPreviewPages.forEach((src, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "preview-thumb";
    button.setAttribute("aria-label", `${index + 1}쪽 보기`);
    if (index === state.actualPreviewPageIndex) button.setAttribute("aria-current", "page");
    const image = document.createElement("img");
    image.src = src;
    image.alt = "";
    const label = document.createElement("span");
    label.textContent = String(index + 1);
    button.append(image, label);
    button.addEventListener("click", () => setActualPreviewPage(index, { focusStage: true }));
    els.previewThumbs.append(button);
  });
}

function updateActualPreviewControls() {
  const count = state.actualPreviewPages.length;
  const index = state.actualPreviewPageIndex;
  els.actualPreviewPageLabel.textContent = count ? `${index + 1} / ${count}` : "0 / 0";
  els.actualPreviewPrev.disabled = !count || index === 0;
  els.actualPreviewNext.disabled = !count || index === count - 1;
  els.actualPreviewZoomOut.disabled = !count || state.actualPreviewZoom <= ACTUAL_PREVIEW_ZOOM_MIN;
  els.actualPreviewZoomIn.disabled = !count || state.actualPreviewZoom >= ACTUAL_PREVIEW_ZOOM_MAX;
  els.actualPreviewZoomLabel.textContent = `${Math.round(state.actualPreviewZoom * 100)}%`;
  els.actualPreviewZoomLabel.setAttribute("aria-label", `현재 배율 ${Math.round(state.actualPreviewZoom * 100)}%, 눌러 100%로 초기화`);
  els.actualPreviewFit.classList.toggle("active", state.actualPreviewFit);
  els.actualPreviewFit.setAttribute("aria-pressed", String(state.actualPreviewFit));
}

function updateActualPreviewGeometry({ center = false } = {}) {
  const width = state.actualPreviewNaturalWidth;
  const height = state.actualPreviewNaturalHeight;
  if (!(width > 0 && height > 0)) return;
  const stage = els.actualPreviewStage;
  const oldCenterX = stage.scrollLeft + stage.clientWidth / 2;
  const oldCenterY = stage.scrollTop + stage.clientHeight / 2;
  const oldZoom = Number(els.actualPreviewViewport.dataset.zoom || state.actualPreviewZoom || 1);
  els.actualPreviewViewport.style.width = `${Math.ceil(width * state.actualPreviewZoom) + 2}px`;
  els.actualPreviewViewport.style.height = `${Math.ceil(height * state.actualPreviewZoom) + 2}px`;
  els.actualPreviewViewport.style.setProperty("--actual-preview-zoom", String(state.actualPreviewZoom));
  els.actualPreviewViewport.dataset.zoom = String(state.actualPreviewZoom);
  updateActualPreviewControls();
  window.requestAnimationFrame(() => {
    if (center) {
      stage.scrollLeft = Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2);
      stage.scrollTop = 0;
    } else if (oldZoom > 0) {
      const ratio = state.actualPreviewZoom / oldZoom;
      stage.scrollLeft = Math.max(0, oldCenterX * ratio - stage.clientWidth / 2);
      stage.scrollTop = Math.max(0, oldCenterY * ratio - stage.clientHeight / 2);
    }
  });
}

function setActualPreviewZoom(value, { fit = false, center = false } = {}) {
  if (!state.actualPreviewPages.length) return;
  state.actualPreviewZoom = Math.max(ACTUAL_PREVIEW_ZOOM_MIN, Math.min(ACTUAL_PREVIEW_ZOOM_MAX, Math.round(Number(value) * 100) / 100));
  state.actualPreviewFit = fit;
  updateActualPreviewGeometry({ center });
}

function fitActualPreview() {
  if (!(state.actualPreviewNaturalWidth > 0 && state.actualPreviewNaturalHeight > 0)) return;
  const availableWidth = Math.max(1, els.actualPreviewStage.clientWidth - 44);
  const availableHeight = Math.max(1, els.actualPreviewStage.clientHeight - 44);
  const zoom = Math.min(availableWidth / state.actualPreviewNaturalWidth, availableHeight / state.actualPreviewNaturalHeight, 1);
  setActualPreviewZoom(zoom, { fit: true, center: true });
}

function fitActualPreviewWidth() {
  if (!(state.actualPreviewNaturalWidth > 0)) return;
  const widthScale = (els.actualPreviewStage.clientWidth - 44) / state.actualPreviewNaturalWidth;
  setActualPreviewZoom(widthScale, { fit: false, center: true });
}

function setActualPreviewPage(index, { focusStage = false } = {}) {
  const count = state.actualPreviewPages.length;
  if (!count) return;
  state.actualPreviewPageIndex = Math.max(0, Math.min(index, count - 1));
  state.actualPreviewNaturalWidth = 0;
  state.actualPreviewNaturalHeight = 0;
  state.actualPreviewFit = true;
  renderActualPreviewThumbs();
  updateActualPreviewControls();
  els.actualPreviewViewport.style.width = "1px";
  els.actualPreviewViewport.style.height = "1px";
  els.actualPreviewImage.alt = `HWPX 렌더 미리보기 ${state.actualPreviewPageIndex + 1}쪽`;
  els.actualPreviewImage.onload = () => {
    state.actualPreviewNaturalWidth = els.actualPreviewImage.naturalWidth;
    state.actualPreviewNaturalHeight = els.actualPreviewImage.naturalHeight;
    window.requestAnimationFrame(() => fitActualPreviewWidth());
  };
  els.actualPreviewImage.src = state.actualPreviewPages[state.actualPreviewPageIndex];
  if (els.actualPreviewImage.complete && els.actualPreviewImage.naturalWidth) els.actualPreviewImage.onload();
  if (focusStage) window.requestAnimationFrame(() => els.actualPreviewStage.focus());
}

function resetActualPreview() {
  state.actualPreviewPages = [];
  state.actualPreviewPageIndex = 0;
  state.actualPreviewZoom = 1;
  state.actualPreviewFit = true;
  state.actualPreviewNaturalWidth = 0;
  state.actualPreviewNaturalHeight = 0;
  els.previewThumbs.replaceChildren();
  els.actualPreviewImage.removeAttribute("src");
  els.actualPreviewImage.alt = "";
  updateActualPreviewControls();
}

async function previewExport() {
  if (!isPremiumWorkspace()) return;
  if (state.conversionBusy) return;
  if (basketHasUnavailableProblems()) {
    renderBasket();
    toast("확인할 수 없는 문항을 다시 확인하거나 제거해 주세요.");
    return;
  }
  if (!state.basket.length) {
    toast("먼저 시험지에 넣을 문제를 담으세요.");
    return;
  }
  if (!(await flushActiveDraft({ quiet: true }))) {
    toast("편집 중인 문항을 저장하지 못해 미리보기를 중단했습니다.");
    return;
  }
  const ids = state.basket.map((entry) => entry.id);
  if (!ids.length) return;
  let numbering;
  try { numbering = numberingPayload(); } catch (error) { toast(error.message); return; }
  setWorkflowStep(3);
  if (mobileWorkspaceActive()) setMobilePane("preview", { focus: true });
  const selectedFormat = String(els.exportFormat.value || "hwpx").toLowerCase();
  const previewBasis = selectedFormat === "docx"
    ? "DOCX 내보내기 전 HWPX 기준 레이아웃"
    : selectedFormat === "hwp" ? "HWP 변환 전 HWPX 렌더" : "HWPX 렌더";
  state.conversionBusy = true;
  setButtonBusy(els.previewButton, true, "페이지 생성 중...");
  setConversionStatus(`${previewBasis} 페이지를 생성하고 있습니다.`, "working");
  els.previewButton.disabled = true;
  els.exportButton.disabled = true;
  try {
    const result = await api("/api/preview", {
      method: "POST",
      body: JSON.stringify({
        ids,
        title: els.exportTitle.value.trim() || DEFAULT_EXPORT_TITLE,
        format: "hwpx",
        template_key: els.exportTemplate.value || "basic",
        include_answer_sheet: els.exportAnswerSheet.checked,
        native_math: Boolean(els.exportNativeMath?.checked),
        ...numbering,
      }),
    });
    resetActualPreview();
    state.actualPreviewPages = asArray(result.pages).filter(Boolean);
    if (!state.actualPreviewPages.length) throw new Error("표시할 페이지가 없습니다. 문항을 확인한 뒤 다시 시도해 주세요.");
    const notes = [];
    if (selectedFormat === "docx") notes.push("DOCX와 글꼴·줄바꿈이 달라질 수 있는 HWPX 기준 레이아웃");
    if (result.truncated) notes.push(`렌더 기준 ${result.page_count}쪽 중 앞 ${state.actualPreviewPages.length}쪽만 표시`);
    if (result.note) notes.push(result.note);
    if (!notes.length) notes.push(`렌더된 ${state.actualPreviewPages.length}쪽`);
    els.previewNote.textContent = notes.join(" · ");
    setConversionStatus(`${previewBasis} 미리보기 완료 · ${state.actualPreviewPages.length}쪽`, "success");
    openModal(els.previewModal, els.previewButton, els.previewClose);
    setActualPreviewPage(0);
  } catch (error) {
    const message = friendlyErrorMessage(error);
    if (error.status === 409) {
      await hydrateBasketProblems({ revalidate: true });
      renderBasket();
    }
    setConversionStatus(`HWPX 렌더 실패 · ${message}`, "error");
    toast(`미리보기 실패: ${message}`);
  } finally {
    state.conversionBusy = false;
    setButtonBusy(els.previewButton, false);
    els.previewButton.disabled = !state.basket.length || basketHasUnavailableProblems();
    els.exportButton.disabled = !state.basket.length || basketHasUnavailableProblems();
  }
}

// --- AI 작업 도우미 ---------------------------------------------------------

async function loadAIStatus() {
  try {
    state.aiStatus = await api("/api/ai/status");
    renderAIStatus();
  } catch (error) {
    state.aiStatus = null;
    if (els.aiStatusText) els.aiStatusText.textContent = "AI 연결 실패";
    if (els.aiPanelStatus) els.aiPanelStatus.textContent = `상태를 불러오지 못했습니다: ${error.message}`;
  }
  syncAIActionState();
}

function renderAIStatus() {
  const status = state.aiStatus;
  if (!status) return;
  const settings = status.settings || {};
  const ocr = status.features?.ocr || {};
  const remoteReady = Boolean(settings.hasGeminiApiKey || settings.hasOpenAiApiKey);
  const localReady = Boolean(status.features?.mathAnalysis?.available || ocr.available);
  if (els.aiStatusText) els.aiStatusText.textContent = remoteReady ? "AI 연결됨" : localReady ? "로컬 AI 도구" : "AI 키 필요";
  if (els.aiStatusDot) {
    els.aiStatusDot.classList.toggle("ready", remoteReady);
    els.aiStatusDot.classList.toggle("partial", !remoteReady && localReady);
  }
  if (els.aiPanelStatus) {
    const ocrLabel = ocr.autoBackend && ocr.autoBackend !== "none" ? `OCR ${ocr.autoBackend}` : "OCR 미설정";
    els.aiPanelStatus.textContent = `문항·수식 점검은 로컬 실행 · ${ocrLabel} · 원격 기능은 실행 전 동의`;
  }
  if (els.layoutMathAi) {
    const mathReady = Boolean(status.features?.mathRecognition?.available);
    els.layoutMathAi.disabled = !mathReady;
    if (!mathReady) els.layoutMathAi.checked = false;
    els.layoutMathAi.closest("label")?.classList.toggle("disabled", !mathReady);
    els.layoutMathAi.closest("label")?.setAttribute("title", mathReady ? "PDF 수식 이미지를 Gemini로 인식합니다." : "Gemini API 키를 AI 설정에서 연결하면 사용할 수 있습니다.");
  }
  if (els.simpleMathAi) {
    const mathReady = Boolean(status.features?.mathRecognition?.available);
    els.simpleMathAi.disabled = !mathReady;
    if (!mathReady) els.simpleMathAi.checked = false;
    els.simpleMathAiOption?.classList.toggle("disabled", !mathReady);
    els.simpleMathAiOption?.setAttribute(
      "title",
      mathReady ? "PDF 수식 이미지를 Gemini로 인식합니다." : "Gemini API 키를 AI 설정에서 연결하면 사용할 수 있습니다.",
    );
  }
  if (els.geminiKeyStatus) els.geminiKeyStatus.textContent = settings.hasGeminiApiKey ? `설정됨 (${settings.geminiApiKeyPreview || "보안 저장"})` : "설정되지 않음";
  if (els.openAiKeyStatus) els.openAiKeyStatus.textContent = settings.hasOpenAiApiKey ? `설정됨 (${settings.openAiApiKeyPreview || "보안 저장"})` : "설정되지 않음";
}

function syncAIActionState() {
  const problem = activeProblem();
  const hasImage = Boolean(problem?.image_urls?.length);
  const features = state.aiStatus?.features || {};
  if (els.aiReviewButton) els.aiReviewButton.disabled = !problem || state.aiBusy;
  if (els.aiMathButton) els.aiMathButton.disabled = !problem || state.aiBusy;
  if (els.aiOcrButton) els.aiOcrButton.disabled = !problem || !hasImage || !features.ocr?.available || state.aiBusy;
  if (els.aiReconstructButton) els.aiReconstructButton.disabled = !problem || !hasImage || !features.imageReconstruction?.available || state.aiBusy;
  const states = [
    [els.aiReviewButton, "문항 점검", !problem ? "문항을 먼저 선택하세요" : "문항 완결성과 정답·해설을 점검합니다"],
    [els.aiMathButton, "수식 분석", !problem ? "문항을 먼저 선택하세요" : "본문과 해설의 수식 구조를 분석합니다"],
    [els.aiOcrButton, "이미지 OCR", !problem ? "문항을 먼저 선택하세요" : !hasImage ? "첨부 이미지가 필요합니다" : !features.ocr?.available ? "사용 가능한 OCR 엔진이 없습니다" : "첫 번째 첨부 이미지를 인식합니다"],
    [els.aiReconstructButton, "그림 복원", !problem ? "문항을 먼저 선택하세요" : !hasImage ? "첨부 이미지가 필요합니다" : !features.imageReconstruction?.available ? "AI 연결이 필요합니다" : "첫 번째 첨부 이미지를 선명하게 복원합니다"],
  ];
  states.forEach(([button, label, reason]) => {
    if (!button) return;
    button.title = reason;
    button.setAttribute("aria-label", button.disabled && !state.aiBusy ? `${label} — ${reason}` : label);
  });
}

function setAIBusy(busy, message = "", action = "") {
  state.aiBusy = busy;
  state.aiAction = busy ? action : null;
  const actions = { review: els.aiReviewButton, math: els.aiMathButton, ocr: els.aiOcrButton, reconstruct: els.aiReconstructButton };
  Object.entries(actions).forEach(([name, button]) => {
    if (!button) return;
    const active = busy && name === action;
    button.classList.toggle("loading", active);
    button.toggleAttribute("aria-busy", active);
  });
  document.querySelector(".ai-assistant")?.toggleAttribute("aria-busy", busy);
  syncAIActionState();
  if (message && els.aiPanelStatus) els.aiPanelStatus.textContent = message;
}

function clearAIResult() {
  els.aiResult?.classList.add("hidden");
  if (els.aiResultContent) els.aiResultContent.replaceChildren();
}

function showAIResult(title, content) {
  if (!els.aiResult || !els.aiResultContent) return;
  els.aiResultContent.replaceChildren();
  const heading = document.createElement("strong");
  heading.textContent = title;
  els.aiResultContent.append(heading);
  if (content instanceof Node) els.aiResultContent.append(content);
  else {
    const text = document.createElement("p");
    text.textContent = String(content || "결과가 없습니다.");
    els.aiResultContent.append(text);
  }
  els.aiResult.classList.remove("hidden");
  window.requestAnimationFrame(() => els.aiResult.scrollIntoView({ block: "nearest" }));
}

async function reviewActiveProblem() {
  const problem = activeProblem();
  if (!problem) return;
  const requestProblemId = problem.id;
  setAIBusy(true, "문항의 완결성과 정답·해설을 점검하는 중…", "review");
  try {
    const draft = editorDraftProblem(problem);
    const result = await api("/api/ai/problem/review", {
      method: "POST",
      body: JSON.stringify({
        number: draft.number || "", subject: draft.subject || "", unit: draft.unit || "", tags: draft.tags || "",
        title: draft.title || "", stem: draft.stem || "", choices: draft.choices || [], answer: draft.answer || "", explanation: draft.explanation || "",
      }),
    });
    if (state.activeId !== requestProblemId) return toast("이전 문항의 AI 점검이 완료되었습니다.");
    const wrap = document.createElement("div");
    const summary = document.createElement("p");
    const score = document.createElement("span");
    score.className = "ai-score";
    score.textContent = String(result.score ?? 0);
    summary.append(score, document.createTextNode(result.summary?.text || "점검 완료"));
    wrap.append(summary);
    for (const finding of result.findings || []) {
      const item = document.createElement("div");
      item.className = `ai-finding ${finding.severity || "info"}`;
      const strong = document.createElement("strong");
      strong.textContent = finding.title || "점검 항목";
      const detail = document.createElement("span");
      detail.textContent = finding.detail || "";
      item.append(strong, detail);
      if (finding.suggestion) {
        const suggestion = document.createElement("small");
        suggestion.textContent = `제안: ${finding.suggestion}`;
        item.append(suggestion);
      }
      wrap.append(item);
    }
    showAIResult("문항 점검 결과", wrap);
  } catch (error) {
    toast(`문항 점검 실패: ${error.message}`);
  } finally {
    setAIBusy(false);
    renderAIStatus();
  }
}

async function analyzeActiveMath() {
  const problem = activeProblem();
  if (!problem) return;
  const requestProblemId = problem.id;
  const text = [els.editStem.value, els.editChoices.value, els.editExplanation.value].filter(Boolean).join("\n");
  if (!text.trim()) {
    toast("분석할 본문이나 선지를 입력하세요.");
    return;
  }
  setAIBusy(true, "수식 구조와 한컴 수식 변환 가능성을 분석하는 중…", "math");
  try {
    const result = await api("/api/ai/math/analyze", { method: "POST", body: JSON.stringify({ text }) });
    if (state.activeId !== requestProblemId) return toast("이전 문항의 수식 분석이 완료되었습니다.");
    const wrap = document.createElement("div");
    const summary = document.createElement("p");
    const mathSummary = result.summary || {};
    summary.textContent = `수식 후보 ${mathSummary.count ?? (result.spans || []).length}개${mathSummary.has_latex ? " · LaTeX 표기 있음" : ""}${mathSummary.has_symbolic ? " · 기호식 있음" : ""}`;
    const normalized = document.createElement("pre");
    normalized.textContent = result.normalizedText || text;
    wrap.append(summary, normalized);
    showAIResult("수식 분석 결과", wrap);
  } catch (error) {
    toast(`수식 분석 실패: ${error.message}`);
  } finally {
    setAIBusy(false);
    renderAIStatus();
  }
}

async function imageUrlToBase64(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("첨부 이미지를 읽을 수 없습니다.");
  const blob = await response.blob();
  return fileToBase64(new File([blob], "problem-image", { type: blob.type || "image/png" }));
}

async function ocrActiveImage() {
  const problem = activeProblem();
  const imageUrl = problem?.image_urls?.[0];
  if (!imageUrl) return;
  const requestProblemId = problem.id;
  const backend = state.aiStatus?.features?.ocr?.autoBackend || "none";
  const remote = backend === "gemini";
  if (remote && !window.confirm("첨부 이미지 1장을 Gemini로 전송해 OCR을 실행할까요? 원본 문항은 자동으로 바뀌지 않습니다.")) return;
  setAIBusy(true, `${backend} OCR을 실행하는 중…`, "ocr");
  try {
    const result = await api("/api/ai/ocr", {
      method: "POST",
      body: JSON.stringify({ filename: "problem-image.png", dataBase64: await imageUrlToBase64(imageUrl), backend: "auto", allowRemote: remote }),
    });
    if (state.activeId !== requestProblemId) return toast("이전 문항의 OCR이 완료되었습니다.");
    const wrap = document.createElement("div");
    const meta = document.createElement("p");
    meta.textContent = `${result.backend} · 신뢰도 ${Math.round(Number(result.confidence || 0) * 100)}%`;
    const text = document.createElement("pre");
    text.textContent = result.normalizedText || result.text || "인식된 텍스트가 없습니다.";
    wrap.append(meta, text);
    if (result.normalizedText || result.text) {
      const apply = document.createElement("button");
      apply.type = "button";
      apply.textContent = "본문 끝에 추가";
      apply.addEventListener("click", () => {
        els.editStem.value = `${els.editStem.value.trim()}\n${result.normalizedText || result.text}`.trim();
        markDraftDirty();
        refreshEditorInspector();
        apply.textContent = "추가됨";
        apply.disabled = true;
        toast("OCR 결과를 본문에 추가했습니다. 저장 전에 검토하세요.");
      });
      wrap.append(apply);
    }
    showAIResult("이미지 OCR 결과", wrap);
  } catch (error) {
    toast(`OCR 실패: ${error.message}`);
  } finally {
    setAIBusy(false);
    renderAIStatus();
  }
}

async function reconstructActiveImage() {
  const problem = activeProblem();
  const imageUrl = problem?.image_urls?.[0];
  if (!imageUrl) return;
  const requestProblemId = problem.id;
  const providers = state.aiStatus?.features?.imageReconstruction?.providers || {};
  const provider = providers.gemini?.available ? "gemini" : providers.openai?.available ? "openai" : "";
  if (!provider) return;
  if (!window.confirm(`첨부 이미지 1장을 ${provider === "gemini" ? "Gemini" : "OpenAI"}로 전송해 선명한 문제 그림으로 재구성할까요? 결과를 검토한 뒤 적용할 수 있습니다.`)) return;
  setAIBusy(true, "문제 그림을 재구성하는 중…", "reconstruct");
  try {
    const result = await api("/api/ai/reconstruct", {
      method: "POST",
      body: JSON.stringify({ filename: "problem-image.png", dataBase64: await imageUrlToBase64(imageUrl), provider, allowRemote: true, transparentBackground: true, sharpen: true }),
    });
    if (state.activeId !== requestProblemId) return toast("이전 문항의 그림 복원이 완료되었습니다.");
    const wrap = document.createElement("div");
    const image = document.createElement("img");
    image.src = result.file?.url;
    image.alt = "AI로 재구성한 문제 그림";
    image.style.maxWidth = "100%";
    const apply = document.createElement("button");
    apply.type = "button";
    apply.textContent = "문항 이미지에 추가";
    apply.addEventListener("click", async () => {
      const paths = [...(problem.image_paths || []), result.file.path];
      try {
        await api(`/api/problems/${problem.id}`, { method: "PUT", body: JSON.stringify(editorPayload(problem, paths)) });
        await loadProblems();
        toast("복원 이미지를 문항에 추가했습니다.");
      } catch (error) {
        toast(`이미지 적용 실패: ${error.message}`);
      }
    });
    wrap.append(image, apply);
    showAIResult("그림 복원 결과", wrap);
  } catch (error) {
    toast(`그림 복원 실패: ${error.message}`);
  } finally {
    setAIBusy(false);
    renderAIStatus();
  }
}

function openAISettings() {
  renderAIStatus();
  openModal(els.aiSettingsModal, document.activeElement, els.geminiApiKey);
}

function closeAISettings() {
  closeModal(els.aiSettingsModal);
  if (els.geminiApiKey) els.geminiApiKey.value = "";
  if (els.openAiApiKey) els.openAiApiKey.value = "";
}

async function saveAISettings(event) {
  event.preventDefault();
  const payload = {};
  if (els.geminiApiKey.value.trim()) payload.geminiApiKey = els.geminiApiKey.value.trim();
  if (els.openAiApiKey.value.trim()) payload.openAiApiKey = els.openAiApiKey.value.trim();
  if (!Object.keys(payload).length) {
    toast("변경할 API 키를 입력하세요.");
    return;
  }
  try {
    await api("/api/ai/settings", { method: "PUT", body: JSON.stringify(payload) });
    await loadAIStatus();
    closeAISettings();
    toast("AI 연결 설정을 저장했습니다.");
  } catch (error) {
    toast(`AI 설정 저장 실패: ${error.message}`);
  }
}

function debounce(fn, delay = 250) {
  let timer;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
}

function showSelectedFiles() {
  const files = Array.from(els.fileInput.files || []);
  els.fileName.textContent = files.length
    ? files.map((file) => file.name).join(", ")
    : "HWP, HWPX, DOCX, PDF, 이미지, TXT";
}

function setSimpleConversionStatus(message, tone = "idle") {
  if (els.simpleConversionStatusText) els.simpleConversionStatusText.textContent = message;
  if (els.simpleConversionStatus) els.simpleConversionStatus.dataset.tone = tone;
}

function formatSimpleFileSize(bytes) {
  const size = Number(bytes || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(size >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

function assignSingleFile(input, file) {
  if (!input) return;
  const transfer = new DataTransfer();
  if (file) transfer.items.add(file);
  input.files = transfer.files;
}

function simpleFileExtension(file) {
  return (String(file?.name || "").split(".").pop() || "").toLowerCase();
}

function setSimpleFile(file, { syncInput = false } = {}) {
  if (state.simpleConversionBusy) return;
  state.recognitionController?.abort();
  state.recognitionRequestId += 1;
  state.recognitionController = null;
  state.selectedFile = file;
  state.recognizedProblems = [];
  state.recognizedFile = null;
  state.recognizedNotices = [];
  clearSimpleResult();
  if (syncInput) assignSingleFile(els.simpleFileInput, file);
  els.simpleSelectedFile?.classList.toggle("hidden", !file);
  if (els.simpleFileName) els.simpleFileName.textContent = file?.name || "";
  if (els.simpleFileMeta) els.simpleFileMeta.textContent = file ? formatSimpleFileSize(file.size) : "";
  if (!file) {
    state.workspaceStage = "input";
    setSimpleConversionStatus("");
    renderWorkspaceStage();
    return;
  }
  // 이름에 점이 없으면 확장자 판별(split)이 이름 전체를 돌려줘 'pdf'라는 이름도 PDF로 오인한다.
  const hasExtension = /\.[^.]+$/.test(String(file.name || ""));
  const problem = !hasExtension
    ? "파일 이름에 확장자(.pdf, .hwp 등)가 없어 형식을 알 수 없습니다. 확장자가 붙은 원본 파일을 선택해 주세요."
    : !EXT_KINDS[simpleFileExtension(file)]
      ? "지원하지 않는 파일 형식입니다."
      : Number(file.size || 0) > MAX_CLIENT_UPLOAD_BYTES
        ? "64MB 이하 파일만 변환할 수 있습니다."
        // 0바이트는 서버로 보내지 않는다(보내면 422 입력 검증 오류만 돌아온다).
        : Number(file.size) === 0
          ? "빈 파일(0바이트)이라 변환할 수 없습니다. 내용이 들어 있는 파일을 다시 선택해 주세요."
          : "";
  if (problem) {
    state.workspaceStage = "error";
    setSimpleConversionStatus(problem, "error");
    renderWorkspaceStage();
    els.simpleRecognizeRetry.classList.add("hidden");
    return;
  }
  if (isPdfFile(file)) {
    // 2026-10-03: PDF 원본 배치 변환(/api/pdf-layout-export)은 인식 결과를 쓰지 않으므로 선택 즉시 변환할 수 있다.
    // 문항 인식(/api/import)은 원본 배치 복원이 거절돼 폴백할 때와 '문항 편집'을 누를 때만 한다.
    state.workspaceStage = "ready";
    setSimpleConversionStatus(`${file.name} · 바로 변환할 수 있습니다`, "ready");
    renderWorkspaceStage();
    loadAIStatus().catch(() => {});
    return true;
  }
  return recognizeSimpleFile(file);
}
function setSimpleQualityNote(message) {
  if (!els.simpleQualityNote) return;
  els.simpleQualityNote.textContent = message || "";
  els.simpleQualityNote.classList.toggle("hidden", !message);
}

function showSimpleQuality(results) {
  // review(확인 필요 문항)가 있으면 결과 카드의 review 안내가 우선이라 같은 요약·점수를 위 줄에 되풀이하지 않는다.
  // 서버 notices 는 결과 카드의 '안내·주의사항' 접기로 옮겼다(같은 문장이 두 번 보이지 않게).
  const brief = (results || []).some((result) => conversionReview(result));
  const notes = [];
  for (const result of results || []) notes.push(...simpleQualityMessages(result, { brief }));
  setSimpleQualityNote([...new Set(notes)].join(" · "));
}

function renderWorkspaceStage() {
  const editor = isPremiumWorkspace();
  const stage = state.workspaceStage;
  const hasFile = Boolean(state.selectedFile);
  const recognized = Boolean(state.recognizedFile === state.selectedFile && state.recognizedProblems.length);
  // 2026-10-03: PDF 는 인식 없이 바로 변환한다. 빈 파일·64MB 초과는 서버로 보낼 수 없으므로 변환 버튼도 띄우지 않는다.
  const pdfConvertible = hasFile && isPdfFile(state.selectedFile)
    && Number(state.selectedFile.size) > 0 && state.selectedFile.size <= MAX_CLIENT_UPLOAD_BYTES;
  const convertible = recognized || pdfConvertible;
  document.body.classList.toggle("simple-converter-mode", !editor);
  document.body.dataset.workspaceStage = stage;
  document.title = editor ? "프리미엄 시험지 스튜디오 · HWP Make" : "HWPX 변환 · HWP Make";
  els.simpleRecognitionSummary?.classList.toggle("hidden", !convertible || editor || stage === "recognizing");
  els.simpleActions?.classList.toggle("hidden", !hasFile || stage === "recognizing");
  els.simpleConversionStatus?.classList.toggle("hidden", !hasFile && stage !== "error");
  els.simpleConvertButton?.classList.toggle("hidden", !convertible);
  if (els.simpleConvertButton) {
    els.simpleConvertButton.disabled = !convertible || state.simpleConversionBusy;
    if (!state.simpleConversionBusy) {
      els.simpleConvertButton.textContent = state.hwpExportAvailable ? "한글(HWP)로 변환" : "HWPX로 변환";
    }
  }
  // PDF 는 '다시 인식' 대신 변환 버튼과 '문항 편집'(그때 인식)으로 다시 시도한다.
  els.simpleRecognizeRetry?.classList.toggle("hidden", stage !== "error" || !hasFile || pdfConvertible);
  els.simpleHistory?.classList.toggle("hidden", stage !== "results");
  els.simpleHelpButton?.classList.toggle("hidden", !hasFile);
  els.simpleFooter?.classList.toggle("hidden", stage !== "results");
  els.simpleMathAiOption?.classList.toggle("hidden", !pdfConvertible);
  if (els.simpleStudioButton) {
    els.simpleStudioButton.disabled = !convertible || state.simpleConversionBusy || state.editorOpening || Boolean(state.recognitionController);
    els.simpleStudioButton.textContent = state.session.authenticated ? "문항 편집" : "로그인하고 문항 편집";
  }
  if (els.studioPlanLabel && isOnlineAccount()) {
    els.studioPlanLabel.textContent = state.session.premium_access ? "Premium" : "읽기 전용";
    els.studioPlanLabel.title = state.session.account?.notice || "";
  }
  if (els.sessionButton) els.sessionButton.textContent = state.session.authenticated ? state.session.user?.name || "내 계정" : "로그인";
  if (els.simpleRecognitionCount) {
    els.simpleRecognitionCount.textContent = recognized ? `${state.recognizedProblems.length}개 문항을 인식했습니다`
      : pdfConvertible
        ? (state.hwpExportAvailable ? "원본 배치를 유지한 한글(HWP) 파일로 바로 변환합니다" : "원본 배치를 유지한 편집형 HWPX로 바로 변환합니다")
        : "";
  }
  if (els.simpleRecognitionNote) {
    els.simpleRecognitionNote.textContent = recognized ? "원래 순서와 번호로 변환하거나, 필요한 문항을 골라 편집하세요."
      : pdfConvertible ? "문항을 골라 편집하려면 '문항 편집'을 누르세요. 그때 문항을 먼저 인식합니다." : "";
  }
}

async function refreshSession() {
  const requestId = ++state.sessionRequestId;
  const session = await api("/api/session");
  if (requestId !== state.sessionRequestId) return state.session;
  state.session = session;
  if (!state.session.authenticated && state.workspaceStage === "editor") {
    state.workspaceStage = state.recognizedProblems.length ? "ready" : "input";
  }
  renderWorkspaceStage();
  return state.session;
}

function hasSavedComposition() {
  if (!state.session.authenticated) return false;
  try {
    const saved = JSON.parse(localStorage.getItem(BASKET_STORAGE_KEY) ?? localStorage.getItem("hwpmake.basket.v1") ?? "[]");
    return Array.isArray(saved) && saved.some((entry) => Number.isInteger(entry?.id));
  } catch { return false; }
}

function isOnlineAccount() {
  return state.session.mode === "online_account";
}

function premiumDate(seconds) {
  const day = new Date(seconds * 1000);
  return `${day.getFullYear()}년 ${day.getMonth() + 1}월 ${day.getDate()}일`;
}

// The online account signs in on the web, so this dialog shows a code instead of a password.
function renderOnlineSession() {
  const online = isOnlineAccount();
  const authenticated = Boolean(state.session.authenticated);
  const account = state.session.account || {};
  els.sessionLink?.classList.add("hidden");
  els.sessionRefresh?.classList.toggle("hidden", !online || !authenticated);
  delete els.sessionLogout.dataset.confirm;
  if (!online) return;
  els.sessionPasswordField.classList.add("hidden");
  els.sessionPassword.required = false;
  els.sessionDescription.textContent = !authenticated
    ? "문항 편집은 Premium 계정으로 로그인해야 쓸 수 있습니다. 기본 변환은 로그인 없이 쓸 수 있습니다."
    : account.notice || (account.premium_until ? `Premium 이용 중입니다. ${premiumDate(account.premium_until)}까지 쓸 수 있습니다.` : "");
  if (!authenticated) els.sessionSubmit.focus();
}

function stopSessionLink() {
  clearTimeout(state.sessionLinkTimer);
  state.sessionLinkTimer = null;
  state.sessionLinkId = (state.sessionLinkId || 0) + 1;
  els.sessionLink?.classList.add("hidden");
}

async function startSessionLink() {
  stopSessionLink();
  const run = state.sessionLinkId;
  const link = await api("/api/session/link", { method: "POST" });
  if (run !== state.sessionLinkId) return;
  els.sessionLinkCode.textContent = link.code;
  els.sessionLinkOpen.href = link.url;
  els.sessionLink.classList.remove("hidden");
  els.sessionSubmit.classList.add("hidden");
  els.sessionLinkOpen.focus();
  const deadline = Date.now() + link.expires_in * 1000;
  const finish = (message) => {
    stopSessionLink();
    els.sessionSubmit.classList.remove("hidden");
    els.sessionStatus.textContent = message;
  };
  const poll = async () => {
    if (run !== state.sessionLinkId) return;
    // Closing the dialog stops waiting; signing in again shows a new code.
    if (els.sessionModal.classList.contains("hidden")) { stopSessionLink(); return; }
    let result;
    try { result = await api("/api/session/link/poll", { method: "POST" }); }
    catch { result = { status: "pending", offline: true }; }
    if (run !== state.sessionLinkId) return;
    if (result.status === "approved") {
      stopSessionLink();
      state.sessionRequestId += 1;
      state.session = result.session;
      renderWorkspaceStage();
      if (state.session.premium_access) closeModal(els.sessionModal);
      else await openSessionDialog();
      return;
    }
    if (result.status === "denied") { finish("웹에서 연결을 거절했습니다."); return; }
    if (result.status === "expired" || Date.now() > deadline) {
      finish("연결 코드가 만료되었습니다. 로그인을 다시 눌러 주세요.");
      return;
    }
    els.sessionStatus.textContent = result.offline ? "로그인 서버에 연결하지 못했습니다. 다시 확인하는 중입니다." : "";
    state.sessionLinkTimer = setTimeout(poll, link.interval * 1000);
  };
  state.sessionLinkTimer = setTimeout(poll, link.interval * 1000);
}

async function refreshPremium() {
  if (state.sessionBusy) return;
  state.sessionBusy = true;
  els.sessionRefresh.disabled = true;
  els.sessionStatus.textContent = "";
  try {
    state.sessionRequestId += 1;
    state.session = await api("/api/session/refresh", { method: "POST" });
    renderWorkspaceStage();
    if (state.session.authenticated) renderOnlineSession();
    else await openSessionDialog();
  } catch (error) {
    els.sessionStatus.textContent = friendlyErrorMessage(error);
  } finally {
    state.sessionBusy = false;
    els.sessionRefresh.disabled = false;
  }
}

async function openSessionDialog() {
  stopSessionLink();
  els.sessionStatus.textContent = "";
  els.sessionPassword.value = "";
  els.sessionSubmit.disabled = true;
  openModal(els.sessionModal, isPremiumWorkspace() ? els.editorSessionButton : els.sessionButton, els.sessionPassword);
  try {
    await refreshSession();
    const authenticated = Boolean(state.session.authenticated);
    const setup = !authenticated && state.session.setup_required;
    els.sessionTitle.textContent = authenticated ? state.session.user?.name || "내 계정" : setup ? "작업 계정 만들기" : "로그인";
    els.sessionNameField.classList.toggle("hidden", !setup);
    els.sessionName.required = setup;
    els.sessionPasswordField.classList.toggle("hidden", authenticated);
    els.sessionPassword.required = !authenticated;
    els.sessionPassword.autocomplete = setup ? "new-password" : "current-password";
    els.sessionSubmit.classList.toggle("hidden", authenticated);
    els.sessionSubmit.textContent = setup ? "계정 만들기" : "로그인";
    els.sessionLogout.classList.toggle("hidden", !authenticated);
    els.sessionResume.classList.toggle("hidden", !authenticated);
    (authenticated ? els.sessionClose : setup ? els.sessionName : els.sessionPassword).focus();
    renderOnlineSession();
  } catch (error) {
    els.sessionStatus.textContent = friendlyErrorMessage(error);
  } finally {
    els.sessionSubmit.disabled = false;
  }
}

async function authenticateLocalSession(event) {
  event.preventDefault();
  if (state.sessionBusy) return;
  if (!els.sessionForm.reportValidity()) return;
  state.sessionBusy = true;
  state.sessionRequestId += 1;
  setButtonBusy(els.sessionSubmit, true, "확인 중…");
  els.sessionSubmit.disabled = true;
  els.sessionStatus.textContent = "";
  try {
    if (isOnlineAccount()) {
      await startSessionLink();
      return;
    }
    const setup = Boolean(state.session.setup_required);
    const payload = { password: els.sessionPassword.value };
    if (setup) payload.name = els.sessionName.value.trim();
    state.session = await api(setup ? "/api/session/setup" : "/api/session/login", { method: "POST", body: JSON.stringify(payload) });
    if (!state.session.authenticated) throw new Error("로그인을 확인하지 못했습니다. 다시 시도해 주세요.");
    els.sessionPassword.value = "";
    closeModal(els.sessionModal);
    // Authentication never changes the File, recognized IDs or workspace stage.
    renderWorkspaceStage();
  } catch (error) {
    els.sessionStatus.textContent = friendlyErrorMessage(error);
  } finally {
    state.sessionBusy = false;
    setButtonBusy(els.sessionSubmit, false);
    els.sessionSubmit.disabled = false;
  }
}

async function logoutLocalSession() {
  if (state.sessionBusy) return;
  if (state.simpleConversionBusy || state.conversionBusy || state.importController || state.editorOpening) {
    els.sessionStatus.textContent = "진행 중인 작업이 끝난 뒤 로그아웃해 주세요.";
    return;
  }
  if (state.draftDirty && !(await flushActiveDraft({ quiet: true }))) {
    els.sessionStatus.textContent = "편집 내용을 저장하지 못했습니다. 저장한 뒤 로그아웃해 주세요.";
    return;
  }
  // Logging out clears this browser's copy, so the exam must be on the server first.
  if (!(await examSync.flush())) {
    // Without a current plan saving cannot succeed, so logging out must stay possible.
    const locked = isOnlineAccount() && !state.session.premium_access;
    if (!locked || els.sessionLogout.dataset.confirm !== "yes") {
      if (locked) els.sessionLogout.dataset.confirm = "yes";
      els.sessionStatus.textContent = locked
        ? "이용권이 없어 시험지 변경을 저장하지 못했습니다. 로그아웃을 한 번 더 누르면 이 변경을 버립니다."
        : "시험지 변경을 저장하지 못했습니다. 위쪽 저장 상태를 확인한 뒤 로그아웃해 주세요.";
      return;
    }
  }
  state.sessionBusy = true;
  els.sessionLogout.disabled = true;
  try {
    await api("/api/session/logout", { method: "POST" });
    cloud.enabled = false;
    state.sessionRequestId += 1;
    state.recognitionController?.abort();
    state.recognitionRequestId += 1;
    state.session = { ...(isOnlineAccount() ? { mode: "online_account" } : {}), authenticated: false, user: null, setup_required: false };
    state.workspaceStage = "input";
    state.basket = [];
    state.problems = [];
    state.problemById.clear();
    state.activeId = null;
    state.editorSourceFile = null;
    state.draftDirty = false;
    state.numberingMode = "sequential";
    state.startNumber = 1;
    state.exports = [];
    state.orderDraft = [];
    examSync.reset();
    try {
      for (const key of [BASKET_STORAGE_KEY, PREMIUM_NUMBERING_KEY, "hwpmake.basket.v1", WORKSPACE_LAYOUT_KEY]) localStorage.removeItem(key);
    } catch { /* The clean in-memory session still applies. */ }
    for (const modal of visibleModals()) closeModal(modal);
    setSimpleFile(null, { syncInput: true });
    renderList(); renderEditor(); renderBasket();
    els.simpleDropzone.focus();
  } catch (error) {
    els.sessionStatus.textContent = friendlyErrorMessage(error);
  } finally {
    state.sessionBusy = false;
    els.sessionLogout.disabled = false;
  }
}

// inline: 변환 도중(PDF 3단계 폴백) 호출. 화면 단계·상태 문구는 호출자가 관리하고,
// '변환 취소' 버튼이 이 인식 요청도 중단할 수 있게 importController 를 함께 쥔다.
async function recognizeSimpleFile(file = state.selectedFile, { inline = false } = {}) {
  if (!file || (state.simpleConversionBusy && !inline)) return false;
  state.recognitionController?.abort();
  const requestId = ++state.recognitionRequestId;
  const controller = new AbortController();
  state.recognitionController = controller;
  if (inline) state.importController = controller;
  state.recognizedProblems = [];
  state.recognizedFile = null;
  state.recognizedNotices = [];
  if (!inline) {
    state.workspaceStage = "recognizing";
    setSimpleConversionStatus("파일에서 문항을 인식하고 있습니다…", "working");
    renderWorkspaceStage();
  }
  try {
    const data = await fileToBase64(file, { signal: controller.signal });
    if (requestId !== state.recognitionRequestId || file !== state.selectedFile) return false;
    const result = await api("/api/import", { method: "POST", signal: controller.signal,
      body: JSON.stringify({ kind: EXT_KINDS[simpleFileExtension(file)], filename: file.name, data_base64: data, metadata: {} }),
    });
    if (requestId !== state.recognitionRequestId || file !== state.selectedFile) return false;
    const byId = new Map([...(result.created || []), ...(result.existing || [])].filter((problem) => Number.isInteger(problem?.id)).map((problem) => [problem.id, problem]));
    const ids = Array.isArray(result.ordered_ids) ? [...new Set(result.ordered_ids)] : [...byId.keys()];
    if (ids.length !== byId.size || ids.some((id) => !byId.has(id))) throw new Error("인식 결과의 문항 목록이 일치하지 않습니다. 다시 인식해 주세요.");
    const problems = ids.map((id) => byId.get(id));
    // 0문항이면 서버가 보낸 사유(notices[0], 예: '텍스트에서 문항을 찾지 못했습니다.')를 일반 문구 대신 보여 준다.
    const reason = String(result.notices?.[0] || "").trim();
    if (!problems.length) throw new Error(reason ? `${reason} 파일 내용을 확인하고 다시 인식해 주세요.` : "편집 가능한 문항을 찾지 못했습니다. 파일 내용을 확인하고 다시 인식해 주세요.");
    state.recognizedProblems = problems;
    state.recognizedFile = file;
    state.simpleNotices = result.notices || [];
    // clearSimpleResult 가 simpleNotices 를 비우므로, 결과 카드의 안내 접기용으로 따로 보관한다.
    state.recognizedNotices = [...state.simpleNotices];
    if (inline) return true;
    state.workspaceStage = "ready";
    setSimpleConversionStatus(`${file.name} · 문항 인식 완료`, "ready");
    setSimpleQualityNote(state.simpleNotices.join(" · "));
    loadAIStatus().catch(() => {});
    return true;
  } catch (error) {
    if (requestId !== state.recognitionRequestId || file !== state.selectedFile) return false;
    if (inline) {
      if (error?.name !== "AbortError") state.simpleFailure = friendlyErrorMessage(error);
      return false;
    }
    state.workspaceStage = "error";
    setSimpleConversionStatus(friendlyErrorMessage(error), "error");
    return false;
  } finally {
    if (state.recognitionController === controller) state.recognitionController = null;
    if (inline && state.importController === controller) state.importController = null;
    if (requestId === state.recognitionRequestId && !inline) renderWorkspaceStage();
  }
}

// PDF 변환은 문항 단위 결함이 있어도 파일을 제공하고 review 로 확인할 문항을 알린다.
function conversionReview(result) {
  const review = result?.review || result?.quality?.review;
  return review && review.ok === false ? review : null;
}

function reviewHeadline(review) {
  if (!review) return "";
  if (review.headline) return String(review.headline);
  const questions = Array.isArray(review.flagged_questions) ? review.flagged_questions : [];
  if (!questions.length) return "문서 일부를 한글에서 원본과 비교해 확인해 주세요";
  const labels = questions.slice(0, 8).map((question) => question.label || question.id).join(", ");
  return `확인 필요 문항 ${questions.length}개: ${labels}${questions.length > 8 ? ` 외 ${questions.length - 8}개` : ""}`;
}

// brief: 결과 카드에 review 안내가 따로 있을 때 위 한 줄 요약용. review 요약·점수 문구는 빼고 '검수 내용' 접기에만 둔다.
function simpleQualityMessages(result, { brief = false } = {}) {
  const quality = result?.quality || {};
  const messages = [];
  const review = conversionReview(result);
  if (review && !brief) messages.push(Number(review.flag_count) > 0 ? `확인 필요 문항 ${Number(review.flag_count)}개` : "문서 일부 확인 필요");
  const score = quality.objective_score;
  const target = quality.objective_score_target;
  if (!brief && score != null && Number.isFinite(Number(score))) {
    messages.push(`자동 점검 ${Number(score).toFixed(1)}점${target != null ? ` / 목표 ${target}점` : ""}`);
    if (target != null && Number(score) < Number(target)) messages.push("목표 미달 · 결과 검수가 필요합니다");
  }
  if (result?.fidelity?.available === false || quality.visual_sync_ratio == null) messages.push("시각 일치 미검증");
  if (quality.full_page_raster_fallback || Number(quality.full_page_images) > 0) messages.push("일부 페이지는 이미지로 보존되어 글자 편집이 제한됩니다");
  if (quality.meets_editable_text_target === false) messages.push("편집 가능한 텍스트 비율 확인 필요");
  if (quality.limited_by_max_pages) messages.push("일부 페이지만 변환되었습니다");
  if (result?.scope?.includes_entire_source === false) messages.push(`원본 ${result.scope.original_page_count}쪽 중 ${result.scope.selected_page_count}쪽을 변환했습니다`);
  if (quality.visual_sync_requires_human_review || quality.visual_review_flags?.length) messages.push("원본과 결과의 수식·줄바꿈을 확인해 주세요");
  return messages;
}

// 서버 400 사유에는 내부 영문 예외나 파일 경로가 섞일 수 있어 교사가 읽을 한국어 부분만 남긴다.
// 경로는 공백(한글 파일명·사용자 폴더)을 포함할 수 있고 사유 끝에 붙으므로 경로 시작부터 줄 끝(따옴표 전)까지 지운다.
function layoutFailureReason(error) {
  const message = friendlyErrorMessage(error).replace(/(?:\b[A-Za-z]:[\\/]|\\\\)[^\n'"]*/g, "").trim();
  const cut = message.indexOf(":");
  const head = (cut >= 0 ? message.slice(0, cut) : message).trim();
  const tail = cut >= 0 ? message.slice(cut + 1).trim() : "";
  if (!/[가-힣]/.test(head)) return "원본의 문항 배치를 분석하지 못했습니다.";
  if (tail && !/[가-힣]/.test(tail)) return `${head} · 원본의 문항 배치를 분석하지 못했습니다.`;
  return message;
}

// PDF 레이아웃 변환이 서버에서 4xx로 거절된 경우만 인식 문항 폴백 대상이다(취소·연결 실패 제외).
function simpleLayoutFallbackEligible(error) {
  if (!error || error.name === "AbortError" || state.simpleCancelRequested) return false;
  const status = Number(error.status);
  return status >= 400 && status < 500;
}

// 스캔 PDF처럼 인식 결과에 글자가 없고 이미지만 있으면 폴백 결과도 이미지뿐이다.
function recognizedProblemsImageOnly(problems) {
  const listOf = (value) => (Array.isArray(value) ? value : []);
  const hasText = (problem) => [problem?.stem, problem?.explanation, ...listOf(problem?.choices)].some((value) => String(value ?? "").trim());
  const hasImage = (problem) => listOf(problem?.image_paths).length > 0 || listOf(problem?.image_urls).length > 0;
  return problems.length > 0 && !problems.some(hasText) && problems.some(hasImage);
}

// HWP가 원본과 같게 만들어지지 않으면 서버는 HWPX를 대신 준다. 안내는 실제로 받은 형식을 말한다.
function deliveredDocumentLabel() {
  return /\.hwp$/i.test(state.simpleLastArtifact?.name || "") ? "한글(HWP)" : "HWPX";
}

function simpleFallbackNotice(fallback) {
  const box = document.createElement("div");
  box.className = "simple-review-alert simple-fallback-alert";
  box.setAttribute("role", "status");
  const headline = document.createElement("strong");
  headline.textContent = `원본 배치 복원에 실패해 인식한 문항으로 재구성형 ${deliveredDocumentLabel()} 파일을 만들었습니다.`;
  const reason = document.createElement("p");
  reason.textContent = `실패 사유: ${fallback.reason}`;
  const scope = document.createElement("p");
  scope.textContent = fallback.imageOnly
    ? "원본 배치는 다릅니다. 인식한 내용이 페이지 이미지뿐이라 글자 편집은 할 수 없습니다(이미지로 들어갑니다)."
    : "글자 편집은 가능하지만 원본 배치는 다릅니다.";
  box.append(headline, reason, scope);
  return box;
}

function clearSimpleResult() {
  if (state.simpleDownloadUrl) URL.revokeObjectURL(state.simpleDownloadUrl);
  state.simpleDownloadUrl = null;
  state.simpleLastArtifact = null;
  state.simpleFailure = "";
  state.simpleLayoutError = null;
  state.simpleNotices = [];
  setSimpleQualityNote("");
  els.simpleResultActions?.replaceChildren();
  els.simpleResultActions?.classList.add("hidden");
}

function simpleArtifactLink(label, item, { download = false } = {}) {
  if (!item?.url) return null;
  const link = document.createElement("a");
  link.textContent = label;
  link.href = item.url;
  if (download) link.download = item.display_name || item.name || "";
  else { link.target = "_blank"; link.rel = "noopener"; }
  return link;
}

function appendSimpleArtifactActions(container, artifact, metadata = {}) {
  const links = [
    simpleArtifactLink("다시 받기", artifact, { download: true }),
    simpleArtifactLink("원본 PDF", metadata.source?.copy || metadata.source),
  ].filter(Boolean);
  container.append(...links);
  appendSimpleReview(container, metadata);
}

function appendSimpleReview(container, metadata = {}) {
  if (!metadata.quality && !metadata.scope && !metadata.run?.report && !metadata.report) return;
  const details = document.createElement("details");
  details.className = "simple-review-details";
  const summary = document.createElement("summary");
  summary.textContent = "검수 내용";
  const list = document.createElement("dl");
  const quality = metadata.quality || {};
  const scope = metadata.scope || {};
  const count = value => value != null && Number.isFinite(Number(value)) ? Number(value) : null;
  const problemCount = count(metadata.summary?.output_problem_count ?? metadata.stats?.output_problem_count ?? quality.score_components?.balance?.output_problem_count);
  const originalPages = count(scope.original_page_count);
  const selectedPages = count(scope.selected_page_count);
  const outputPages = count(metadata.summary?.output_page_count ?? metadata.fidelity?.hwpx_page_count);
  const coverage = count(quality.editable_text_coverage_ratio);
  const rows = [
    ["인식 문항", problemCount == null ? "문항 수 미측정" : `${problemCount}개`],
    ["원본 범위", originalPages == null ? "쪽수 미측정" : `${originalPages}쪽${selectedPages != null ? ` 중 ${selectedPages}쪽 변환` : ""}`],
    ["출력 쪽수", outputPages == null ? "한글에서 확인 필요" : `${outputPages}쪽`],
    ["편집 가능한 텍스트", coverage == null ? "미측정" : `${(coverage * 100).toFixed(1)}%`],
    ["검수 상태", simpleQualityMessages(metadata).join(" · ") || "한글에서 원본과 비교해 주세요"],
  ];
  for (const [label, value] of rows) {
    const term = document.createElement("dt"); term.textContent = label;
    const description = document.createElement("dd"); description.textContent = value;
    list.append(term, description);
  }
  details.append(summary, list);
  const report = simpleArtifactLink("상세 기록(JSON)", metadata.run?.report || metadata.report);
  if (report) details.append(report);
  container.append(details);
}

function simpleReviewNotice(review) {
  const box = document.createElement("div");
  box.className = "simple-review-alert";
  box.setAttribute("role", "status");
  const headline = document.createElement("strong");
  headline.textContent = reviewHeadline(review);
  box.append(headline);
  if (review.message) {
    const message = document.createElement("p");
    message.textContent = review.message;
    box.append(message);
  }
  const lines = [
    ...(review.flagged_questions || []).map((question) => question.summary || question.label || question.id),
    ...(review.document_issues || []).map((issue) => `문서 전체: ${issue.summary}`),
  ].filter(Boolean);
  if (lines.length) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "문항별 확인 내용";
    const list = document.createElement("ul");
    for (const line of lines) {
      const item = document.createElement("li");
      item.textContent = line;
      list.append(item);
    }
    details.append(summary, list);
    box.append(details);
  }
  return box;
}

function showSimpleResult(results, fallback = null) {
  if (!els.simpleResultActions) return;
  els.simpleResultActions.replaceChildren();
  const result = results?.[results.length - 1];
  const artifact = result?.export || state.simpleLastArtifact;
  if (!artifact) return;
  if (fallback) els.simpleResultActions.append(simpleFallbackNotice(fallback));
  const review = conversionReview(result || artifact.conversion);
  if (review) els.simpleResultActions.append(simpleReviewNotice(review));
  appendSimpleArtifactActions(els.simpleResultActions, artifact, result || artifact.conversion || {});
  // 서버 notices(주의사항)를 접어서 보인다. PDF 원본 배치 결과는 그 응답의 notices(review 안내와 같은 문장은 제외),
  // 인식 문항으로 만든 결과(비PDF·폴백)는 인식 단계 notices 를 쓴다.
  const serverNotices = result && !fallback ? (result.notices || []).filter((text) => text !== review?.message) : (state.recognizedNotices || []);
  const notices = [...new Set(serverNotices.map((text) => String(text || "").trim()).filter(Boolean))];
  if (notices.length) {
    const details = document.createElement("details");
    details.className = "simple-review-details simple-notice-details";
    const summary = document.createElement("summary");
    summary.textContent = `안내·주의사항 ${notices.length}개`;
    const list = document.createElement("ul");
    for (const text of notices) {
      const item = document.createElement("li");
      item.textContent = text;
      list.append(item);
    }
    details.append(summary, list);
    els.simpleResultActions.append(details);
  }
  const note = document.createElement("small");
  note.textContent = state.hwpExportAvailable
    ? "내려받은 한글(HWP) 파일은 한글에서 열어 검수·편집할 수 있습니다. 같은 내용의 HWPX도 변환 기록에 보관됩니다."
    : "내려받은 HWPX는 한글에서 열어 검수·편집할 수 있습니다.";
  els.simpleResultActions.append(note);
  els.simpleResultActions.classList.remove("hidden");
}

function renderSimpleHistory() {
  if (!els.simpleHistoryList) return;
  els.simpleHistoryList.replaceChildren();
  const appendEmpty = (text) => {
    const empty = document.createElement("p");
    empty.className = "simple-history-empty";
    empty.textContent = text;
    els.simpleHistoryList.append(empty);
  };
  const appendRefresh = () => {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "retry-inline";
    retry.textContent = "다시 불러오기";
    retry.addEventListener("click", async () => {
      retry.disabled = true;
      await loadExportHistory();
    });
    els.simpleHistoryList.append(retry);
  };
  if (state.exportsError) {
    appendEmpty(`기록을 불러오지 못했습니다. ${state.exportsError}`);
    appendRefresh();
    return;
  }
  // 간단 화면은 변환 산출물만 보여준다. run 폴더의 원본 PDF 사본 등은 제외.
  const items = (state.exports || [])
    .filter((item) => ["hwpx", "hwp", "docx"].includes(String(item.format || "").toLowerCase()))
    .slice(0, 5);
  if (!items.length) {
    appendEmpty("아직 변환한 파일이 없습니다.");
    appendRefresh();
    return;
  }
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "simple-history-item";
    const link = document.createElement("a");
    link.className = "simple-history-row";
    link.href = item.url;
    link.download = item.display_name || item.name;
    link.title = item.name;
    const name = document.createElement("span");
    name.className = "simple-history-name";
    name.textContent = item.display_name || item.name;
    const meta = document.createElement("span");
    meta.className = "simple-history-meta";
    meta.textContent = `${(item.format || "").toUpperCase()} · ${humanSize(item.size)} · ${formatExportTime(item.modified)}`;
    link.append(name, meta);
    row.append(link);
    const actions = document.createElement("div");
    actions.className = "simple-history-actions";
    appendSimpleArtifactActions(actions, item, item.conversion || {});
    row.append(actions);
    els.simpleHistoryList.append(row);
  }
  appendRefresh();
}

async function applyUiMode(mode) {
  if (state.simpleConversionBusy || state.conversionBusy || state.importController || state.editorOpening) return;
  if (mode === "studio") return enterPremiumEditor();
  if (state.draftDirty && !(await flushActiveDraft({ quiet: true }))) return;
  for (const modal of visibleModals()) closeModal(modal);
  state.workspaceStage = state.recognizedProblems.length ? (state.simpleLastArtifact ? "results" : "ready") : "input";
  renderWorkspaceStage();
  els.simpleDropzone.focus();
}
async function runSimpleConversion() {
  const file = state.selectedFile;
  if (!file || state.simpleConversionBusy) return;
  if (!isPdfFile(file) && (state.recognizedFile !== file || !state.recognizedProblems.length)) return;
  if (state.recognitionController) return;
  if (state.importController) {
    setSimpleConversionStatus("다른 변환이 아직 진행 중입니다. 완료된 뒤 다시 시도해 주세요.", "error");
    return;
  }
  if (!EXT_KINDS[simpleFileExtension(file)] || !validateUploadSizes([file])) return;
  clearSimpleResult();

  // 스튜디오에서 골라 둔 파일 선택을 잠시 대체했다가 변환이 끝나면 복원한다.
  const studioFiles = Array.from(els.fileInput?.files || []);
  assignSingleFile(els.fileInput, file);

  state.simpleConversionBusy = true;
  state.simpleCancelRequested = false;
  setButtonBusy(els.simpleConvertButton, true, "변환 중...");
  els.simpleConvertButton.disabled = true;
  els.simpleFileRemove.disabled = true;
  els.simpleFileInput.disabled = true;
  if (els.simpleStudioButton) els.simpleStudioButton.disabled = true;
  els.simpleDropzone.setAttribute("aria-disabled", "true");
  els.simpleCancelButton?.classList.remove("hidden");
  if (els.simpleCancelButton) els.simpleCancelButton.disabled = false;
  setSimpleQualityNote("");
  setSimpleConversionStatus(`${file.name} 업로드 중`, "working");

  let completed = false;
  let fallback = null;
  const pdfResults = [];
  const exportRecognized = (signal) => exportSelected(state.recognizedProblems.map((problem) => problem.id), {
    title: file.name.replace(/\.[^.]+$/, "") || DEFAULT_EXPORT_TITLE,
    format: preferredDocumentFormat(),
    templateKey: SIMPLE_EXPORT_TEMPLATE,
    includeAnswerSheet: false,
    nativeMath: true,
  }, { signal });
  try {
    completed = isPdfFile(file)
      ? await exportPdfLayoutFiles({
          layoutMode: "structured",
          mathAi: Boolean(els.simpleMathAi?.checked && !els.simpleMathAi?.disabled),
          collect: pdfResults,
        })
      : await exportRecognized((state.importController = new AbortController()).signal);
    // PDF 원본 배치 복원이 4xx로 거절되면 같은 파일의 문항을 인식해 재구성형 문서(HWP 또는 HWPX)를 만든다.
    if (isPdfFile(file) && !completed && simpleLayoutFallbackEligible(state.simpleLayoutError)) {
      fallback = { reason: layoutFailureReason(state.simpleLayoutError), imageOnly: false };
      state.simpleFailure = "";
      // 2026-10-03: PDF 는 선택 시 인식하지 않으므로 폴백이 필요한 이 시점에 인식한다(이미 인식한 같은 파일이면 재사용).
      let recognized = Boolean(state.recognizedFile === file && state.recognizedProblems.length);
      if (!recognized) {
        setSimpleConversionStatus("원본 배치 복원에 실패해 문항을 인식하고 있습니다…", "working");
        recognized = await recognizeSimpleFile(file, { inline: true });
      }
      if (recognized && !state.simpleCancelRequested) {
        fallback.imageOnly = recognizedProblemsImageOnly(state.recognizedProblems);
        setSimpleConversionStatus("원본 배치 복원에 실패해 인식한 문항으로 다시 만들고 있습니다…", "working");
        const controller = new AbortController();
        state.importController = controller;
        try {
          completed = await exportRecognized(controller.signal);
        } finally {
          if (state.importController === controller) state.importController = null;
        }
      }
      if (!completed) fallback.failure = state.simpleFailure || (recognized ? "인식한 문항으로 파일을 만들지 못했습니다." : "문항을 인식하지 못했습니다.");
    }
    if (state.simpleCancelRequested && !completed) {
      setSimpleConversionStatus("대기를 중단했습니다. 서버에서 생성이 계속될 수 있으니 최근 변환을 다시 불러와 확인해 주세요.", "idle");
    } else if (fallback && !completed) {
      setSimpleConversionStatus(`원본 배치 복원 실패: ${fallback.reason} · 인식한 문항으로 다시 만들기도 실패: ${fallback.failure}`, "error");
    } else {
      setSimpleConversionStatus(
        completed
          ? `${file.name} ${fallback ? `재구성형 ${deliveredDocumentLabel()} ` : ""}생성 완료 · 다운로드를 시작했습니다.`
          : state.simpleFailure || "문항을 인식하지 못했거나 파일 생성이 완료되지 않았습니다. 파일 내용을 확인한 뒤 다시 시도해 주세요.",
        completed ? "success" : "error",
      );
    }
    if (completed) {
      state.workspaceStage = "results";
      showSimpleQuality(pdfResults);
      showSimpleResult(pdfResults, fallback);
    }
  } catch (error) {
    setSimpleConversionStatus(`변환 실패 · ${friendlyErrorMessage(error)}`, "error");
  } finally {
    state.simpleConversionBusy = false;
    state.importController = null;
    state.simpleCancelRequested = false;
    setButtonBusy(els.simpleConvertButton, false);
    els.simpleConvertButton.disabled = false;
    els.simpleFileRemove.disabled = false;
    els.simpleFileInput.disabled = false;
    if (els.simpleStudioButton) els.simpleStudioButton.disabled = false;
    els.simpleDropzone.removeAttribute("aria-disabled");
    if (els.fileInput) {
      const restore = new DataTransfer();
      for (const studioFile of studioFiles) restore.items.add(studioFile);
      els.fileInput.files = restore.files;
      showSelectedFiles();
    }
    // 포커스를 쥔 채 사라지면 키보드 초점이 body로 떨어지므로 먼저 옮긴다.
    if (document.activeElement === els.simpleCancelButton) els.simpleConvertButton?.focus();
    els.simpleCancelButton?.classList.add("hidden");
    renderWorkspaceStage();
  }
}

const EDITOR_MATH_FIELD_IDS = new Set(["editStem", "editChoices", "editAnswer", "editExplanation"]);

function selectableSnippet(text, needle) {
  const index = text.indexOf(needle);
  return {
    text,
    selectionStart: index >= 0 ? index : text.length,
    selectionEnd: index >= 0 ? index + needle.length : text.length,
  };
}

function mathInsertion(snippet, selectedText = "") {
  const selected = String(selectedText || "");
  if (snippet === "x^2") {
    return selected ? { text: `${selected}^{2}` } : selectableSnippet("x^2", "x");
  }
  if (snippet === "x_{n}") {
    return selected ? { text: `${selected}_{n}` } : selectableSnippet("x_{n}", "x");
  }
  if (snippet === String.raw`\frac{a}{b}`) {
    return selected
      ? selectableSnippet(String.raw`\frac{${selected}}{b}`, "b")
      : selectableSnippet(String.raw`\frac{a}{b}`, "a");
  }
  if (snippet === String.raw`\sqrt{x}`) {
    return selected ? { text: String.raw`\sqrt{${selected}}` } : selectableSnippet(String.raw`\sqrt{x}`, "x");
  }
  if (snippet === String.raw`\overline{x}`) {
    return selected ? { text: String.raw`\overline{${selected}}` } : selectableSnippet(String.raw`\overline{x}`, "x");
  }
  if (snippet === String.raw`\vec{v}`) {
    return selected ? { text: String.raw`\vec{${selected}}` } : selectableSnippet(String.raw`\vec{v}`, "v");
  }
  if (snippet === String.raw`\sum_{k=1}^{n}`) {
    return selectableSnippet(snippet, "k=1");
  }
  if (snippet === String.raw`\int_{0}^{1} dx`) {
    return selectableSnippet(snippet, "0");
  }
  return { text: snippet };
}

function focusMathField(field) {
  if (!field) return;
  try {
    field.focus({ preventScroll: true });
  } catch {
    field.focus();
  }
}

function insertAtCursor(textarea, snippet) {
  if (!textarea || !snippet) return;
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const selected = textarea.value.slice(start, end);
  const insertion = mathInsertion(snippet, selected);
  const before = textarea.value.slice(0, start);
  const prefix = before && !/[\s([{]$/.test(before) ? " " : "";
  textarea.setRangeText(prefix + insertion.text, start, end, "end");
  const selectionBase = start + prefix.length;
  const selectionStart = insertion.selectionStart;
  const selectionEnd = insertion.selectionEnd;
  if (
    typeof textarea.setSelectionRange === "function" &&
    Number.isInteger(selectionStart) &&
    Number.isInteger(selectionEnd) &&
    selectionEnd > selectionStart
  ) {
    textarea.setSelectionRange(selectionBase + selectionStart, selectionBase + selectionEnd);
  }
  focusMathField(textarea);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function handleMathInsert(event) {
  const button = event.currentTarget;
  const activeField = state.activeMathField;
  const useActiveEditorField = activeField && EDITOR_MATH_FIELD_IDS.has(activeField.id);
  const target = button.dataset.mathTarget === "manual"
    ? els.manualStem
    : (useActiveEditorField ? activeField : els.editStem);
  insertAtCursor(target, button.dataset.mathInsert || "");
}

function rememberMathField(event) {
  state.activeMathField = event.currentTarget;
}

function setInputMode(mode) {
  const activeMode = mode || "file";
  els.inputModeButtons.forEach((button) => {
    const active = button.dataset.inputMode === activeMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  els.inputModePanels.forEach((panel) => {
    const active = panel.dataset.inputPanel === activeMode;
    panel.classList.toggle("hidden", !active);
    panel.setAttribute("aria-hidden", String(!active));
  });
}

function setSideMode(mode) {
  const activeMode = mode || "source";
  state.sideMode = activeMode;
  els.sideSwitchButtons.forEach((button) => {
    const active = button.dataset.sideMode === activeMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  els.sidePanes.forEach((pane) => {
    const active = pane.dataset.sidePane === activeMode;
    pane.classList.toggle("active", active);
    pane.classList.toggle("hidden", !active);
    pane.setAttribute("aria-hidden", String(!active));
  });
  setWorkflowStep(activeMode === "library" ? 2 : 1);
  if (mobileWorkspaceActive()) setMobilePane("source");
}

function bindTablistKeyboard(buttons) {
  const tabs = Array.from(buttons || []);
  tabs.forEach((tab, index) => {
    tab.addEventListener("keydown", (event) => {
      let targetIndex = null;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") targetIndex = (index + 1) % tabs.length;
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") targetIndex = (index - 1 + tabs.length) % tabs.length;
      if (event.key === "Home") targetIndex = 0;
      if (event.key === "End") targetIndex = tabs.length - 1;
      if (targetIndex === null) return;
      event.preventDefault();
      const target = tabs[targetIndex];
      target.click();
      target.focus();
    });
  });
}

async function safeLoadProblems() {
  try {
    if (!(await flushActiveDraft({ quiet: true }))) return;
    await loadProblems();
  } catch (error) {
    toast(`문제 목록을 불러오지 못했습니다: ${error.message}`);
  }
}

els.sideSwitchButtons.forEach((button) => {
  button.addEventListener("click", () => setSideMode(button.dataset.sideMode));
});
els.viewPresetButtons.forEach((button) => {
  button.addEventListener("click", () => setViewPreset(button.dataset.viewPreset));
});
els.workflowSteps.forEach((button) => {
  button.addEventListener("click", () => activateWorkflowStep(button.dataset.workflowStep));
});

els.inputModeButtons.forEach((button) => {
  button.addEventListener("click", () => setInputMode(button.dataset.inputMode));
});
bindTablistKeyboard(els.sideSwitchButtons);
bindTablistKeyboard(els.inputModeButtons);
els.simpleFileInput?.addEventListener("change", () => {
  setSimpleFile(els.simpleFileInput.files?.[0] || null);
});
els.simpleDropzone?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (!state.simpleConversionBusy) els.simpleFileInput.click();
  }
});
els.simpleDropzone?.addEventListener("click", (event) => {
  if (state.simpleConversionBusy) event.preventDefault();
});
els.simpleDropzone?.addEventListener("dragover", (event) => {
  event.preventDefault();
  if (!state.simpleConversionBusy) els.simpleDropzone.classList.add("drag-over");
});
els.simpleDropzone?.addEventListener("dragleave", () => els.simpleDropzone.classList.remove("drag-over"));
els.simpleDropzone?.addEventListener("drop", (event) => {
  event.preventDefault();
  els.simpleDropzone.classList.remove("drag-over");
  if (state.simpleConversionBusy) return;
  const files = Array.from(event.dataTransfer?.files || []);
  if (!files.length) return;
  setSimpleFile(files[0], { syncInput: true });
  if (files.length > 1 && !els.simpleConvertButton.disabled) setSimpleConversionStatus("한 번에 한 파일만 변환합니다. 첫 번째 파일을 선택했습니다.", "ready");
});
els.simpleFileRemove?.addEventListener("click", () => setSimpleFile(null, { syncInput: true }));
els.simpleRecognizeRetry?.addEventListener("click", () => recognizeSimpleFile());
els.sessionButton?.addEventListener("click", openSessionDialog);
els.editorSessionButton?.addEventListener("click", openSessionDialog);
els.sessionForm?.addEventListener("submit", authenticateLocalSession);
els.sessionClose?.addEventListener("click", () => closeModal(els.sessionModal));
els.sessionLogout?.addEventListener("click", logoutLocalSession);
els.sessionRefresh?.addEventListener("click", refreshPremium);
els.sessionResume?.addEventListener("click", () => openExamList(els.sessionButton));
els.studioMyExams?.addEventListener("click", () => openExamList(els.studioMyExams));
els.examListClose?.addEventListener("click", () => closeModal(els.examListModal));
els.examListModal?.addEventListener("click", (event) => { if (event.target === els.examListModal) closeModal(els.examListModal); });
els.examListNew?.addEventListener("click", createBlankExam);
els.examListRecover?.addEventListener("click", () => { closeModal(els.examListModal); enterPremiumEditor({ resume: true }); });
els.examSaveRetry?.addEventListener("click", () => examSync.flush());
els.examReloadLatest?.addEventListener("click", () => openLatestExam());
els.examKeepCopy?.addEventListener("click", keepExamAsCopy);
for (const [control, type] of [[els.exportTitle, "input"], [els.exportTemplate, "change"], [els.exportFormat, "change"], [els.exportAnswerSheet, "change"]]) {
  control.addEventListener(type, () => { if (isPremiumWorkspace()) examSync.schedule(); });
}
els.simpleConvertButton?.addEventListener("click", runSimpleConversion);
els.simpleCancelButton?.addEventListener("click", () => {
  if (!state.simpleConversionBusy) return;
  state.simpleCancelRequested = true;
  els.simpleCancelButton.disabled = true;
  setSimpleConversionStatus("대기를 중단하는 중입니다...", "working");
  state.importController?.abort();
});
els.simpleStudioButton?.addEventListener("click", () => applyUiMode("studio", { focus: true }));
els.simpleModeButton?.addEventListener("click", () => applyUiMode("simple", { focus: true }));
els.fileInput.addEventListener("change", showSelectedFiles);
els.cancelImportButton?.addEventListener("click", () => state.importController?.abort());
els.dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    els.fileInput.click();
  }
});
els.dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  els.dropzone.classList.add("drag-over");
});
els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("drag-over"));
els.dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  els.dropzone.classList.remove("drag-over");
  if (event.dataTransfer?.files?.length) {
    els.fileInput.files = event.dataTransfer.files;
    showSelectedFiles();
  }
});
els.importButton.addEventListener("click", () => importFiles({ quick: false }));
els.quickImportButton.addEventListener("click", () => importFiles({ quick: true }));
els.layoutExportButton.addEventListener("click", () => exportPdfLayoutFiles());
els.collectButton.addEventListener("click", () => collectFromUrl({ quick: false }));
els.quickCollectButton.addEventListener("click", () => collectFromUrl({ quick: true }));
els.collectUrl.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    collectFromUrl({ quick: false });
  }
});
els.manualButton.addEventListener("click", () => addManualProblem({ quick: false }));
els.quickManualButton.addEventListener("click", () => addManualProblem({ quick: true }));
els.attachButton.addEventListener("click", () => els.attachInput.click());
els.attachInput.addEventListener("change", attachImages);
els.mathInsertButtons.forEach((button) => button.addEventListener("click", handleMathInsert));
els.mathInsertButtons.forEach((button) => {
  if (button.title) button.setAttribute("aria-label", button.title);
});
[
  els.manualStem,
  els.editStem,
  els.editChoices,
  els.editAnswer,
  els.editExplanation,
].filter(Boolean).forEach((field) => {
  field.addEventListener("focus", rememberMathField);
  field.addEventListener("click", rememberMathField);
  field.addEventListener("keyup", rememberMathField);
});
els.editStem.addEventListener("input", refreshEditorInspector);
els.editChoices.addEventListener("input", refreshEditorInspector);
els.editAnswer.addEventListener("input", refreshEditorInspector);
els.editExplanation.addEventListener("input", refreshEditorInspector);
[els.editNumber, els.editTitle, els.editSubject, els.editUnit, els.editTags, els.editStem, els.editChoices, els.editAnswer, els.editSource, els.editExplanation]
  .filter(Boolean)
  .forEach((field) => field.addEventListener("input", markDraftDirty));
els.editorForm.addEventListener("submit", saveActive);
els.deleteButton.addEventListener("click", deleteActive);
els.exportButton.addEventListener("click", exportSelected);
els.previewButton.addEventListener("click", previewExport);
els.previewClose.addEventListener("click", () => closeModal(els.previewModal));
els.previewModal.addEventListener("click", (event) => {
  if (event.target === els.previewModal) closeModal(els.previewModal);
});
els.actualPreviewPrev?.addEventListener("click", () => setActualPreviewPage(state.actualPreviewPageIndex - 1, { focusStage: true }));
els.actualPreviewNext?.addEventListener("click", () => setActualPreviewPage(state.actualPreviewPageIndex + 1, { focusStage: true }));
els.actualPreviewZoomOut?.addEventListener("click", () => setActualPreviewZoom(state.actualPreviewZoom - ACTUAL_PREVIEW_ZOOM_STEP));
els.actualPreviewZoomIn?.addEventListener("click", () => setActualPreviewZoom(state.actualPreviewZoom + ACTUAL_PREVIEW_ZOOM_STEP));
els.actualPreviewZoomLabel?.addEventListener("click", () => setActualPreviewZoom(1, { center: true }));
els.actualPreviewFit?.addEventListener("click", fitActualPreview);
els.orderEditorButton?.addEventListener("click", openOrderEditor);
els.orderEditorClose?.addEventListener("click", cancelOrderEditor);
els.orderEditorCancel?.addEventListener("click", cancelOrderEditor);
els.orderEditorApply?.addEventListener("click", applyOrderEditor);
els.orderEditorModal?.addEventListener("click", (event) => {
  if (event.target === els.orderEditorModal) cancelOrderEditor();
});
els.recognitionLayerButton?.addEventListener("click", openRecognitionLayer);
els.recognitionLayerClose?.addEventListener("click", () => closeModal(els.recognitionLayerModal));
els.recognitionLayerDone?.addEventListener("click", () => closeModal(els.recognitionLayerModal));
els.recognitionLayerModal?.addEventListener("click", (event) => {
  if (event.target === els.recognitionLayerModal) closeModal(els.recognitionLayerModal);
});
els.aiStatusButton?.addEventListener("click", openAISettings);
els.aiSettingsButton?.addEventListener("click", openAISettings);
els.aiSettingsClose?.addEventListener("click", closeAISettings);
els.aiSettingsModal?.addEventListener("click", (event) => {
  if (event.target === els.aiSettingsModal) closeAISettings();
});
els.aiSettingsForm?.addEventListener("submit", saveAISettings);
els.aiReviewButton?.addEventListener("click", reviewActiveProblem);
els.aiMathButton?.addEventListener("click", analyzeActiveMath);
els.aiOcrButton?.addEventListener("click", ocrActiveImage);
els.aiReconstructButton?.addEventListener("click", reconstructActiveImage);
els.aiResultClose?.addEventListener("click", clearAIResult);
els.shortcutHelpButton?.addEventListener("click", openShortcutHelp);
els.shortcutHelpClose?.addEventListener("click", closeShortcutHelp);
els.shortcutHelpModal?.addEventListener("click", (event) => {
  if (event.target === els.shortcutHelpModal) closeShortcutHelp();
});
els.collapseButtons.forEach((button) => button.addEventListener("click", () => togglePanel(button.dataset.collapsePane, { focusButton: true })));
[els.sourceDivider, els.previewDivider].filter(Boolean).forEach((divider) => {
  divider.addEventListener("pointerdown", beginPanelResize);
  divider.addEventListener("keydown", handleDividerKeydown);
  divider.addEventListener("dblclick", () => {
    resizePanel(divider.dataset.divider, divider.dataset.divider === "source" ? 280 : 400, { announce: true });
  });
});
els.zoomOutButton?.addEventListener("click", () => setPreviewZoom(state.previewZoom - PREVIEW_ZOOM_STEP));
els.zoomInButton?.addEventListener("click", () => setPreviewZoom(state.previewZoom + PREVIEW_ZOOM_STEP));
els.zoomLabel?.addEventListener("click", () => resetPreviewZoom());
els.zoomFitButton?.addEventListener("click", () => fitPreviewToStage());
els.previewPanButton?.addEventListener("click", () => setPanMode(!state.panMode));
els.paperStage?.addEventListener("pointerdown", beginCanvasPan);
els.paperStage?.addEventListener("pointermove", moveCanvasPan);
els.paperStage?.addEventListener("pointerup", endCanvasPan);
els.paperStage?.addEventListener("pointercancel", endCanvasPan);
els.paperStage?.addEventListener("dblclick", (event) => {
  if (!interactiveCanvasTarget(event.target)) fitPreviewToStage();
});
els.paperStage?.addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  const distance = event.shiftKey ? 120 : 48;
  if (event.key === "ArrowLeft") els.paperStage.scrollLeft -= distance;
  if (event.key === "ArrowRight") els.paperStage.scrollLeft += distance;
  if (event.key === "ArrowUp") els.paperStage.scrollTop -= distance;
  if (event.key === "ArrowDown") els.paperStage.scrollTop += distance;
});
document.addEventListener("keydown", handleGlobalKeydown);
document.addEventListener("keyup", handleGlobalKeyup);
document.addEventListener("pointermove", movePanelResize);
document.addEventListener("pointerup", endPanelResize);
document.addEventListener("pointercancel", endPanelResize);
window.addEventListener("blur", () => {
  endPanelResize();
  state.spacePanning = false;
  state.panPointer = null;
  els.paperStage?.classList.remove("pan-ready", "panning");
});
window.addEventListener("beforeunload", (event) => {
  if (!state.draftDirty && !state.savingDraft && !state.simpleConversionBusy && !state.importController && !state.recognitionController && !state.conversionBusy && !examSync.dirty()) return;
  event.preventDefault();
  event.returnValue = "";
});
window.addEventListener("resize", debounce(() => {
  normalizePanelLayout();
  applyWorkspaceLayout();
  if (!els.previewModal?.classList.contains("hidden") && state.actualPreviewFit) fitActualPreview();
}, 120));
els.exportTemplate.addEventListener("change", () => {
  state.nativeMathTouched = false;
  syncExportTitleToTemplate();
  syncExportOptions({ resetNativeMath: true });
  syncTemplatePreview();
});
els.exportTitle.addEventListener("input", syncPaperPreviewMeta);
els.numberingMode?.addEventListener("change", changeNumbering);
els.startNumber?.addEventListener("input", changeNumbering);
els.exportFormat.addEventListener("change", () => {
  state.exportFormatTouched = true;
  syncExportOptions();
});
if (els.exportNativeMath) {
  els.exportNativeMath.addEventListener("change", () => {
    state.nativeMathTouched = true;
  });
}
els.searchInput.addEventListener("input", debounce(safeLoadProblems));
els.sourceFilter.addEventListener("change", safeLoadProblems);
els.loadMoreProblemsButton?.addEventListener("click", () => {
  setButtonBusy(els.loadMoreProblemsButton, true, "불러오는 중...");
  loadProblems({ append: true })
    .catch((error) => toast(`추가 문제를 불러오지 못했습니다: ${friendlyErrorMessage(error)}`))
    .finally(() => {
      setButtonBusy(els.loadMoreProblemsButton, false);
      els.loadMoreProblemsButton.textContent = `문제 더 불러오기 (${state.problems.length}/${state.problemsTotal})`;
    });
});
els.selectAllButton.addEventListener("click", () => {
  for (const problem of state.problems) addToBasket(problem);
  renderList();
  renderBasket();
});
els.clearSelectionButton.addEventListener("click", () => {
  clearBasket();
});
els.basketClearButton.addEventListener("click", clearBasket);
els.basketList.addEventListener("dragover", (event) => {
  if (Array.from(event.dataTransfer.types || []).includes("application/x-problem-id")) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    els.basketList.classList.add("board-drag-over");
  }
});
els.basketList.addEventListener("dragleave", (event) => {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    els.basketList.classList.remove("board-drag-over");
  }
});
document.addEventListener("dragend", () => {
  els.basketList.classList.remove("board-drag-over");
});
els.basketList.addEventListener("drop", async (event) => {
  els.basketList.classList.remove("board-drag-over");
  const problemId = Number(event.dataTransfer.getData("application/x-problem-id"));
  if (Number.isNaN(problemId) || problemId <= 0) return;
  event.preventDefault();
  const dropped = state.problems.find((item) => item.id === problemId);
  if (!dropped) return;
  insertBasketProblemAt(dropped, state.basket.length);
  renderBasket();
  await selectProblem(dropped.id);
});

async function enterPremiumEditor({ resume = false } = {}) {
  if (state.editorOpening || state.simpleConversionBusy || state.recognitionController) return false;
  if (!state.session.authenticated) {
    await openSessionDialog();
    return false;
  }
  if (!resume && (!state.recognizedProblems.length || state.recognizedFile !== state.selectedFile)) {
    // 2026-10-03: PDF 는 선택 시 인식하지 않으므로 '문항 편집'을 누른 이 시점에 인식한다.
    if (!(isPdfFile(state.selectedFile) && await recognizeSimpleFile(state.selectedFile))) {
      if (!isPdfFile(state.selectedFile)) setSimpleConversionStatus("파일에서 문항을 인식한 뒤 편집할 수 있습니다.", "error");
      return false;
    }
  }
  state.editorOpening = true;
  const entryFile = state.recognizedFile;
  const recognitionRequestId = state.recognitionRequestId;
  renderWorkspaceStage();
  try {
    await refreshSession();
    if (!state.session.authenticated) {
      await openSessionDialog();
      return false;
    }
    if (isOnlineAccount() && !state.session.premium_access) {
      await openSessionDialog(); // explains why, and offers a new check
      return false;
    }
    const capability = await api("/api/premium-capabilities");
    if (!capability.available) throw new Error("이 작업 계정에서는 편집 공간을 사용할 수 없습니다.");
    if (!resume && (state.recognizedFile !== entryFile || state.selectedFile !== entryFile || state.recognitionRequestId !== recognitionRequestId || !state.recognizedProblems.length)) return false;
    const previousStage = state.workspaceStage;
    state.workspaceStage = "editor";
    if (resume) {
      state.basket = restoreBasket();
      if (!state.basket.length) {
        state.workspaceStage = previousStage;
        throw new Error("이전에 저장한 시험지가 없습니다. 파일을 먼저 넣어주세요.");
      }
      // A browser-only draft becomes a new saved exam.
      if (typeof examSync !== "undefined") examSync.reset();
    } else if (state.editorSourceFile !== state.recognizedFile) {
      // A newly entered file starts a new saved exam.
      if (typeof examSync !== "undefined") examSync.reset();
      state.basket = state.recognizedProblems.map((problem) => ({ id: problem.id, label: problemLabel(problem) }));
      for (const problem of state.recognizedProblems) state.problemById.set(problem.id, problem);
      state.editorSourceFile = state.recognizedFile;
    }
    closeModal(els.sessionModal);
    els.premiumPreviewNotice.textContent = "로컬 작업 계정 · 문항 순서와 출력 번호 편집 미리보기";
    renderWorkspaceStage();
    await initializePremiumEditor();
    if (state.basket.length) await selectProblem(state.basket[0].id);
    els.workspace.focus();
    return true;
  } catch (error) {
    state.workspaceStage = state.recognizedProblems.length ? "ready" : "error";
    setSimpleConversionStatus(friendlyErrorMessage(error), "error");
    return false;
  } finally {
    state.editorOpening = false;
    renderWorkspaceStage();
  }
}

// 한글(HWP) 파일을 기본 결과로 둔다. 서버에 rhwp 변환 도구가 있을 때만 HWP를 쓰고,
// 없으면 지금처럼 HWPX를 만든다.
async function loadHwpExportAvailability() {
  try {
    const health = await api("/api/health");
    state.hwpExportAvailable = Boolean(health?.hwp_export_available);
  } catch {
    state.hwpExportAvailable = false;
  }
  if (state.hwpExportAvailable) {
    const layoutButton = els.layoutExportButton;
    if (layoutButton && !layoutButton.dataset.idleLabel) layoutButton.textContent = "PDF 배치 유지해 HWP 만들기";
    els.simpleModeButton?.setAttribute("title", "파일 하나를 바로 한글(HWP)로 바꾸는 간단 화면으로 이동");
  }
  return state.hwpExportAvailable;
}

function preferredDocumentFormat() {
  return state.hwpExportAvailable ? "hwp" : "hwpx";
}

// The HWP option appears only when the server has the rhwp converter, and is
// selected unless the user already picked a format.
async function loadHwpExportOption() {
  if (!(await loadHwpExportAvailability()) || !els.exportFormat) return;
  if (!els.exportFormat.querySelector('option[value="hwp"]')) {
    const option = document.createElement("option");
    option.value = "hwp";
    option.textContent = "HWP";
    els.exportFormat.prepend(option);
  }
  if (!state.exportFormatTouched) els.exportFormat.value = "hwp";
}

async function initializePremiumEditor({ exam = null } = {}) {
  restoreNumbering();
  restoreWorkspaceLayout();
  setMobilePane(state.mobilePane);
  applyWorkspaceLayout();
  setSideMode(state.sideMode);
  const [templatesResult, problemsResult] = await Promise.allSettled([
    loadExportTemplates(),
    loadHwpExportOption(),
    loadProblems(),
    loadExportHistory({ throwOnError: true }),
    loadAIStatus(),
  ]);
  if (templatesResult.status === "rejected") {
    state.templates = [{ key: "basic", label: "기본 문항 모음", default_title: DEFAULT_EXPORT_TITLE, columns: 1 }];
    els.exportTemplate.innerHTML = '<option value="basic">기본 문항 모음</option>';
    toast(`양식 목록을 불러오지 못해 기본 양식으로 시작합니다: ${friendlyErrorMessage(templatesResult.reason)}`);
  }
  if (problemsResult.status === "rejected") renderProblemLoadError(problemsResult.reason);
  await hydrateBasketProblems();
  syncExportTitleToTemplate();
  if (exam) {
    applySavedExam(exam);
    examSync.begin(exam);
  }
  syncPaperPreviewMeta();
  syncExportOptions({ resetNativeMath: true });
  renderBasket();
  state.paperBaseWidth = 0;
  state.paperViewportMode = null;
  if (typeof studioViews !== "undefined") studioViews.enter();
  if (!exam) examSync.start();
  loadCloud().then(() => syncCloud());
  window.requestAnimationFrame(() => {
    ensurePaperBaseWidth();
    updatePaperCanvasSize();
  });
}

// --- 서버 저장 시험지 ---------------------------------------------------------

function examDraft() {
  const sequential = state.numberingMode !== "preserve";
  const validStart = Number.isInteger(state.startNumber) && state.startNumber >= 1 && state.startNumber <= 999;
  if (sequential && !validStart) return null;
  return {
    title: els.exportTitle.value,
    items: state.basket.map(({ id, label, answer }) => (answer ? { id, label, answer } : { id, label })),
    numbering_mode: sequential ? "sequential" : "preserve",
    start_number: validStart ? state.startNumber : 1,
    template_key: els.exportTemplate.value || "basic",
    format: els.exportFormat.value || "hwpx",
    include_answer_sheet: els.exportAnswerSheet.checked,
  };
}

function applySavedExam(exam) {
  const offers = (select, value) => [...select.options].some((option) => option.value === value);
  if (offers(els.exportTemplate, exam.template_key)) els.exportTemplate.value = exam.template_key;
  if (offers(els.exportFormat, exam.format)) {
    els.exportFormat.value = exam.format;
    state.exportFormatTouched = true;
  }
  state.lastDefaultTitle = exportDefaultTitle(currentExportTemplate());
  els.exportTitle.value = exam.title;
  els.exportAnswerSheet.checked = Boolean(exam.include_answer_sheet);
  state.numberingMode = exam.numbering_mode;
  state.startNumber = exam.start_number;
  els.numberingMode.value = state.numberingMode;
  els.startNumber.value = String(state.startNumber);
  syncTemplatePreview();
}

let lastExamStatus = "idle";
function showExamStatus(kind, text) {
  if (!els.examSaveStatus) return; // A page cached before this feature has no status row.
  els.examSaveStatus.textContent = text;
  els.examSaveStatus.dataset.state = kind;
  els.examSaveRetry.classList.toggle("hidden", kind !== "error");
  els.examConflict.classList.toggle("hidden", kind !== "conflict");
  if (kind !== "conflict" && els.examConflictText) els.examConflictText.textContent = defaultConflictText;
  // Read aloud only what needs action or ends a slow save; the conflict bar is role=alert.
  const announce = kind === "error" ? text : kind === "saved" && lastExamStatus === "saving" ? "저장했습니다." : "";
  if (announce && els.examSaveAnnounce) els.examSaveAnnounce.textContent = announce;
  lastExamStatus = kind;
}

const examSync = createExamSync({ api, snapshot: examDraft, onStatus: showExamStatus, onConflict() {} });

// --- 여러 PC 동기화 -----------------------------------------------------------
// 올리기는 앱 서버가 저장 뒤에 알아서 한다. 여기서는 다른 PC의 변경을 받아 오고,
// 편집 중인 시험지는 건드리지 않은 채 사용자가 고르게 한다.

const cloud = { enabled: false, busy: null, at: 0 };
const CLOUD_INTERVAL = 60_000;
const defaultConflictText = els.examConflictText?.textContent || "";

function renderCloud(status) {
  cloud.enabled = Boolean(status.enabled);
  els.examCloud?.classList.toggle("hidden", !status.available);
  if (!status.available || !els.examCloud) return;
  els.examCloudToggle.textContent = cloud.enabled ? "끄기" : "켜기";
  els.examCloudToggle.setAttribute("aria-label", `동기화 ${cloud.enabled ? "끄기" : "켜기"}`);
  els.examCloudNow.classList.toggle("hidden", !cloud.enabled);
  els.examCloudText.textContent = status.message
    || (!cloud.enabled ? "켜면 시험지를 계정 서버에 저장해 다른 PC에서 이어서 편집할 수 있습니다."
      : status.synced_at ? `동기화됨 · ${savedTime(status.synced_at)}` : "아직 동기화하지 않았습니다.");
}

function syncCloud({ replace = [], closing = false } = {}) {
  if (!isOnlineAccount() || !state.session.authenticated || !cloud.enabled) return Promise.resolve(null);
  if (cloud.busy) return cloud.busy.then((status) => (replace.length || closing ? syncCloud({ replace, closing }) : status));
  const open = isPremiumWorkspace() && !closing ? examSync.current()?.id || null : null;
  cloud.at = Date.now();
  if (els.examCloudText) els.examCloudText.textContent = "동기화하는 중…";
  cloud.busy = (async () => {
    try {
      const status = await api("/api/exam-sync", { method: "POST", body: JSON.stringify({ open, replace }) });
      renderCloud(status);
      const { copies, outdated } = status.result;
      if (copies.length) toast(`두 PC에서 함께 고친 시험지가 있어 이 PC의 내용을 '${copies[0]}'${copies.length > 1 ? ` 등 ${copies.length}개` : ""}로 따로 저장했습니다.`);
      if (open && outdated.includes(open) && examSync.current()?.id === open) {
        els.examConflictText.textContent = "다른 PC에서 이 시험지를 바꿨습니다. 덮어쓰지 않도록 자동 저장을 멈췄습니다. 이 화면의 내용은 그대로 있습니다.";
        examSync.halt();
      }
      return status;
    } catch (error) {
      if (els.examCloudText) els.examCloudText.textContent = friendlyErrorMessage(error);
      return null;
    } finally {
      cloud.busy = null;
    }
  })();
  return cloud.busy;
}

async function loadCloud() {
  if (!isOnlineAccount() || !state.session.authenticated) { renderCloud({ available: false }); return; }
  try { renderCloud(await api("/api/exam-sync")); } catch { renderCloud({ available: false }); }
}

async function toggleCloud() {
  const enabled = !cloud.enabled;
  if (enabled && !window.confirm("이 계정의 시험지를 계정 서버에 저장할까요?\n\n문항 내용, 그림, 정답까지 모두 저장됩니다. 아직 공개하면 안 되는 시험 문제가 있다면 학교나 학원의 규정을 먼저 확인해 주세요.\n\n다른 PC에서도 각각 켜야 합니다. 서버에 저장한 내용은 웹의 '내 기기'에서 지울 수 있습니다.")) return;
  els.examCloudToggle.disabled = true;
  try {
    renderCloud(await api("/api/exam-sync", { method: "PUT", body: JSON.stringify({ enabled }) }));
    if (enabled) { await syncCloud(); await refreshExamList(); }
    else els.examCloudText.textContent = "동기화를 껐습니다. 이 PC와 서버에 이미 있는 시험지는 그대로 남습니다.";
  } catch (error) {
    els.examCloudText.textContent = friendlyErrorMessage(error);
  } finally {
    els.examCloudToggle.disabled = false;
  }
}

function syncCloudIfStale() {
  if (document.visibilityState === "visible" && isPremiumWorkspace() && Date.now() - cloud.at > CLOUD_INTERVAL / 2) syncCloud();
}
document.addEventListener("visibilitychange", syncCloudIfStale);
window.setInterval(syncCloudIfStale, CLOUD_INTERVAL);
els.examCloudToggle?.addEventListener("click", toggleCloud);
els.examCloudNow?.addEventListener("click", async () => { await syncCloud(); await refreshExamList(); });

// The conflict bar's two ways out. With sync on, the other PC's version has to arrive first.
async function openLatestExam() {
  const current = examSync.current();
  if (!current) return;
  els.examReloadLatest.disabled = true;
  try {
    if (cloud.enabled) await flushActiveDraft({ quiet: true });
    await syncCloud({ closing: true });
    await openSavedExam(current.id, { force: true });
  } finally {
    els.examReloadLatest.disabled = false;
  }
}

async function leaveCurrentExam() {
  if (!isPremiumWorkspace()) return true;
  if (await flushActiveDraft({ quiet: true }) && await examSync.flush()) return true;
  toast("지금 시험지를 저장하지 못해 다른 시험지를 열 수 없습니다. 위쪽 저장 상태를 확인해 주세요.");
  return false;
}

// force skips saving the current exam (used to discard it after a conflict).
async function openSavedExam(id, { force = false, exam = null } = {}) {
  if (state.editorOpening || state.simpleConversionBusy) return false;
  if (!force && !(await leaveCurrentExam())) return false;
  state.editorOpening = true;
  try {
    const loaded = exam || await api(`/api/exams/${encodeURIComponent(id)}`);
    examSync.reset();
    state.basket = loaded.items.map(({ id: problemId, label, answer }) => ({ id: problemId, label: label || `#${problemId}`, ...(answer ? { answer } : {}) }));
    state.activeId = null;
    // Re-entering from the simple screen's file then starts a new exam instead of overwriting this one.
    state.editorSourceFile = null;
    state.workspaceStage = "editor";
    for (const modal of visibleModals()) closeModal(modal);
    renderWorkspaceStage();
    await initializePremiumEditor({ exam: loaded });
    if (state.basket.length) await selectProblem(state.basket[0].id);
    else renderEditor();
    return true;
  } catch (error) {
    toast(friendlyErrorMessage(error));
    return false;
  } finally {
    state.editorOpening = false;
    renderWorkspaceStage();
  }
}

async function refreshExamList() {
  els.examListStatus.textContent = "불러오는 중…";
  try {
    const { exams } = await api("/api/exams");
    const editing = isPremiumWorkspace() ? examSync.current()?.id : null;
    renderExamList(els.examList, exams, { open: (exam) => openSavedExam(exam.id), duplicate: duplicateExam, remove: removeExam }, editing);
    els.examListStatus.textContent = exams.length ? `${exams.length}개 · 최근 저장 순` : "";
    els.examListRecover.classList.toggle("hidden", Boolean(exams.length) || !hasSavedComposition());
  } catch (error) {
    els.examListStatus.textContent = friendlyErrorMessage(error);
  }
}

function openExamList(trigger) {
  closeModal(els.sessionModal);
  openModal(els.examListModal, trigger, els.examListNew);
  // Show what is here at once; anything from another PC follows.
  const listed = refreshExamList();
  loadCloud().then(async () => { if (await syncCloud()) await refreshExamList(); });
  return listed;
}

async function duplicateExam(exam) {
  try {
    await api(`/api/exams/${encodeURIComponent(exam.id)}/duplicate`, { method: "POST" });
    await refreshExamList();
  } catch (error) {
    els.examListStatus.textContent = friendlyErrorMessage(error);
  }
}

async function removeExam(exam) {
  if (!window.confirm(`'${exam.title}' 시험지를 삭제할까요? 저장한 구성만 지우며 원본 문항은 남습니다.`)) return;
  try {
    await api(`/api/exams/${encodeURIComponent(exam.id)}`, { method: "DELETE" });
    await refreshExamList();
  } catch (error) {
    els.examListStatus.textContent = friendlyErrorMessage(error);
  }
}

async function createBlankExam() {
  if (!(await leaveCurrentExam())) return;
  try {
    const exam = await api("/api/exams", { method: "POST", body: JSON.stringify({}) });
    await openSavedExam(exam.id, { force: true, exam });
  } catch (error) {
    els.examListStatus.textContent = friendlyErrorMessage(error);
  }
}

async function keepExamAsCopy() {
  const original = examSync.current()?.id;
  const copy = await examSync.keepAsCopy((created) => {
    els.exportTitle.value = created.title;
    syncPaperPreviewMeta();
  });
  if (!copy) {
    toast("새 시험지로 저장하지 못했습니다. 다시 시도하거나 최신본을 여세요. 이 화면의 변경은 그대로 있습니다.");
    return;
  }
  toast(`내 변경을 '${copy.title}'로 저장했습니다. 다른 화면의 시험지는 그대로입니다.`);
  if (original) syncCloud({ replace: [original] }); // this screen's version is already kept
}

const studioViews = createStudioViews({ state, els, selectProblem, resolveBasketProblem,
  outputNumber, numberMapping, flushActiveDraft, openModal, closeModal, setSideMode,
  currentExportTemplate, updatePaperCanvasSize, fitPreviewToStage, toast,
  moveBasketItem, persistBasket,
  removeBasketEntry: (id) => { removeFromBasket(id); renderList(); renderBasket(); } });

(async function init() {
  // Every route starts with only file input. Login, old mode values, and saved
  // baskets never open the editor or fetch its library on initial load.
  renderWorkspaceStage();
  initSimpleHelp({ openSettings: openAISettings });
  loadHwpExportAvailability().then(() => renderWorkspaceStage());
  try { await refreshSession(); } catch { /* Basic file conversion remains usable. */ }
})();

import { PDF_MAGIC_LIMITATION } from '../core/artifacts.mjs';
import { getSyntheticDemoScenarios } from '../core/demo.mjs';
import { createBriefGateSession } from '../core/session.mjs';
import { STAGES } from '../core/time.mjs';

const DEMO_SCENARIOS = getSyntheticDemoScenarios();
const LIVE_CLOCK_REFRESH_MS = 1000;

const session = createBriefGateSession();
const state = session.state;

const el = {
  demoButtons: document.getElementById('demo-buttons'),
  demoDescription: document.getElementById('demo-description'),
  btnResetBlank: document.getElementById('btn-reset-blank'),
  eventName: document.getElementById('input-event-name'),
  stage: document.getElementById('input-stage'),
  stageHint: document.getElementById('stage-hint'),
  deadline: document.getElementById('input-deadline'),
  nowOverride: document.getElementById('input-now-override'),
  btnUseLiveClock: document.getElementById('btn-use-live-clock'),
  clockModeStatus: document.getElementById('clock-mode-status'),
  deadlineReadout: document.getElementById('deadline-live-readout'),
  sourceUrl: document.getElementById('input-source-url'),
  sourceQuote: document.getElementById('input-source-quote'),
  repoUrl: document.getElementById('input-repo-url'),
  repoUrlStatus: document.getElementById('repo-url-status'),
  demoUrl: document.getElementById('input-demo-url'),
  demoUrlStatus: document.getElementById('demo-url-status'),
  rulesList: document.getElementById('rules-list'),
  btnAddRule: document.getElementById('btn-add-rule'),
  inputFiles: document.getElementById('input-files'),
  btnBrowseFiles: document.getElementById('btn-browse-files'),
  btnClearFiles: document.getElementById('btn-clear-files'),
  filePickerBox: document.querySelector('.file-picker-box'),
  artifactsOutput: document.getElementById('artifacts-output'),
  readinessBanner: document.getElementById('readiness-banner'),
  readinessCode: document.getElementById('readiness-code'),
  readinessLabel: document.getElementById('readiness-label'),
  readinessReceipt: document.getElementById('readiness-receipt'),
  factGrid: document.getElementById('fact-grid'),
  findingsContainer: document.getElementById('findings-container'),
  manifestPreview: document.getElementById('manifest-preview'),
  btnDownloadManifest: document.getElementById('btn-download-manifest'),
  btnCopyManifest: document.getElementById('btn-copy-manifest'),
  copyFeedback: document.getElementById('copy-feedback'),
};

function createElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderDemoButtons() {
  el.demoButtons.replaceChildren();
  for (const scenario of DEMO_SCENARIOS) {
    const btn = createElement(
      'button',
      `btn btn-demo btn-sm${state.activeDemoId === scenario.id ? ' active' : ''}`,
      scenario.title
    );
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(state.activeDemoId === scenario.id));
    btn.addEventListener('click', () => {
      void loadDemoScenario(scenario);
    });
    el.demoButtons.appendChild(btn);
  }
}

function focusRule(index) {
  const target = document.getElementById(`rule-name-${index}`);
  (target ?? el.btnAddRule).focus();
}

function renderRulesEditor() {
  el.rulesList.replaceChildren();
  if (state.rules.length === 0) {
    el.rulesList.appendChild(
      createElement(
        'div',
        'empty-state',
        'No artifact rules configured. Add a rule to require specific deliverables.'
      )
    );
    return;
  }

  state.rules.forEach((rule, index) => {
    const row = createElement('div', 'rule-row');

    const nameField = createElement('div', 'field');
    const nameId = `rule-name-${index}`;
    const nameLabel = createElement('label', '', 'Expected filename');
    nameLabel.setAttribute('for', nameId);
    const nameInput = document.createElement('input');
    nameInput.id = nameId;
    nameInput.type = 'text';
    nameInput.className = 'mono';
    nameInput.value = rule.expectedName;
    nameInput.addEventListener('input', () => {
      rule.expectedName = nameInput.value;
      updateRemoveLabel();
      session.bumpInspectionVersion();
      clearDemoTag();
      void runEvaluation('rule_edit');
    });
    nameField.append(nameLabel, nameInput);

    const limitField = createElement('div', 'field');
    const limitId = `rule-limit-${index}`;
    const limitLabel = createElement('label', '', 'Max bytes');
    limitLabel.setAttribute('for', limitId);
    const limitInput = document.createElement('input');
    limitInput.id = limitId;
    limitInput.type = 'number';
    limitInput.min = '1';
    limitInput.className = 'mono';
    limitInput.value = String(rule.maxBytes);
    limitInput.addEventListener('input', () => {
      rule.maxBytes = Number(limitInput.value);
      session.bumpInspectionVersion();
      clearDemoTag();
      void runEvaluation('rule_edit');
    });
    limitField.append(limitLabel, limitInput);

    const pdfCheckWrap = createElement('label', 'checkbox-field');
    const pdfCheck = document.createElement('input');
    pdfCheck.type = 'checkbox';
    pdfCheck.checked = Boolean(rule.requirePdf);
    pdfCheck.addEventListener('change', () => {
      rule.requirePdf = pdfCheck.checked;
      session.bumpInspectionVersion();
      clearDemoTag();
      void runEvaluation('rule_edit');
    });
    pdfCheckWrap.append(pdfCheck, document.createTextNode('Sniff %PDF-'));

    const removeBtn = createElement('button', 'btn btn-danger-ghost btn-sm', 'Remove');
    removeBtn.type = 'button';
    function updateRemoveLabel() {
      const label = rule.expectedName.trim() || `#${index + 1}`;
      removeBtn.setAttribute('aria-label', `Remove rule ${label}`);
    }
    updateRemoveLabel();
    removeBtn.addEventListener('click', () => {
      state.rules.splice(index, 1);
      session.bumpInspectionVersion();
      clearDemoTag();
      renderRulesEditor();
      focusRule(Math.min(index, state.rules.length - 1));
      void runEvaluation('rule_remove');
    });

    row.append(nameField, limitField, pdfCheckWrap, removeBtn);
    el.rulesList.appendChild(row);
  });
}

function renderArtifactsOutput(artifactsEval) {
  el.artifactsOutput.replaceChildren();
  const records = artifactsEval.records;

  if (records.length === 0) {
    el.artifactsOutput.appendChild(
      createElement(
        'div',
        'empty-state',
        state.inspectionPending
          ? 'Inspecting selected local files in browser memory…'
          : 'No local files inspected yet. Select files above or run a synthetic demo scenario.'
      )
    );
    return;
  }

  const list = createElement('div', 'artifact-list');
  for (const rec of records) {
    const card = createElement(
      'div',
      `artifact-card ${rec.status === 'valid' ? 'valid' : 'invalid'}`
    );

    const top = createElement('div', 'artifact-card-top');
    top.append(
      createElement('span', 'artifact-name mono', rec.name || '(unnamed file)'),
      createElement(
        'span',
        'mono',
        `${rec.sizeBytes} bytes · ${rec.status.toUpperCase()}`
      )
    );
    card.appendChild(top);

    const digestText = rec.sha256
      ? `SHA-256: ${rec.sha256}`
      : 'SHA-256: not computed';
    card.appendChild(createElement('p', 'artifact-meta mono', digestText));

    if (rec.requirePdf) {
      const sniffText =
        rec.pdfMagicValid === true
          ? 'PDF header sniff (%PDF-): matched — file-type sniff only, not validity/safety proof.'
          : 'PDF header sniff (%PDF-): NOT matched or skipped.';
      card.appendChild(createElement('p', 'artifact-meta', sniffText));
    }

    if (rec.errors && rec.errors.length > 0) {
      for (const err of rec.errors) {
        card.appendChild(createElement('p', 'field-hint err', err));
      }
    }

    list.appendChild(card);
  }
  el.artifactsOutput.appendChild(list);
}

function renderClockModeStatus(effectiveNow) {
  if (effectiveNow.mode === 'synthetic_override') {
    el.clockModeStatus.textContent =
      'SYNTHETIC DEMO CLOCK OVERRIDE active — live clock ticks and exports preserve this pinned timestamp.';
    el.clockModeStatus.className = 'field-hint';
  } else if (effectiveNow.mode === 'manual_override') {
    el.clockModeStatus.textContent =
      'Manual clock override active — live clock ticks do not overwrite this timestamp.';
    el.clockModeStatus.className = 'field-hint';
  } else {
    el.clockModeStatus.textContent =
      'Live system clock active — refreshes automatically while open, on tab return, and before export.';
    el.clockModeStatus.className = 'field-hint ok';
  }
}

function renderEvaluationResult(result) {
  if (!result || result.stale || !result.evaluation) return;
  const { evaluation, manifestJson, effectiveNow } = result;
  const { readiness, deadline, stage, links, artifacts } = evaluation;

  renderClockModeStatus(effectiveNow);
  el.stageHint.textContent = stage ? stage.description : '';

  if (!deadline.ok) {
    el.deadlineReadout.textContent = deadline.error;
    el.deadlineReadout.className = 'field-hint err';
  } else {
    el.deadlineReadout.textContent = `${deadline.summary} · UTC cutoff: ${deadline.parsedDeadline.utcIso} · Checked at: ${deadline.evaluatedAtUtcIso}`;
    el.deadlineReadout.className = `field-hint ${deadline.isOpen ? 'ok' : 'err'}`;
  }

  if (links.repository.ok) {
    el.repoUrlStatus.textContent = links.repository.notice;
    el.repoUrlStatus.className = 'field-hint ok';
  } else {
    el.repoUrlStatus.textContent = links.repository.error;
    el.repoUrlStatus.className = 'field-hint err';
  }

  if (links.demo.ok) {
    el.demoUrlStatus.textContent = links.demo.notice;
    el.demoUrlStatus.className = 'field-hint';
  } else {
    el.demoUrlStatus.textContent = links.demo.error;
    el.demoUrlStatus.className = 'field-hint err';
  }

  renderArtifactsOutput(artifacts);

  el.readinessBanner.className = `readiness-banner ${readiness.code}`;
  el.readinessCode.textContent = readiness.code;
  document.getElementById('jump-report').textContent = ({
    BLOCKED: 'See blockers',
    READY_FOR_HUMAN_REVIEW: 'Ready for review',
    STAGE_READY_NOT_SUBMISSION: 'Review stage',
  }[readiness.code] || 'View review') + ' ↓';
  el.readinessLabel.textContent = readiness.label;
  el.readinessReceipt.textContent = readiness.receiptNote;

  el.factGrid.replaceChildren();
  const facts = [
    [
      'Stage',
      stage
        ? `${stage.label} (Submission readiness: ${stage.grantsSubmissionReadiness ? 'Allowed if clear' : 'Never'})`
        : 'Invalid',
    ],
    [
      'Deadline Status',
      deadline.ok
        ? `${deadline.status.toUpperCase()} (${deadline.isClosed ? 'Closed' : 'Open'})`
        : 'Invalid timestamp',
    ],
    ['URL Verification', 'Syntax only · Reachability & acceptance NOT verified'],
    ['Aggregate Bytes', `${artifacts.totalBytes} / ${artifacts.maxAggregateBytes} bytes`],
  ];

  for (const [k, v] of facts) {
    const item = createElement('div', 'fact-item');
    item.append(
      createElement('p', 'fact-key', k),
      createElement('p', 'fact-val', v)
    );
    el.factGrid.appendChild(item);
  }

  el.findingsContainer.replaceChildren();
  if (readiness.blockers.length > 0) {
    const block = createElement('div', 'findings-block');
    block.appendChild(createElement('h3', '', `Blockers (${readiness.blockers.length})`));
    const ul = createElement('ul', 'findings-list blockers');
    for (const msg of readiness.blockers) {
      ul.appendChild(createElement('li', '', msg));
    }
    block.appendChild(ul);
    el.findingsContainer.appendChild(block);
  }

  if (readiness.warnings.length > 0) {
    const block = createElement('div', 'findings-block');
    block.appendChild(
      createElement('h3', '', `Notices & Warnings (${readiness.warnings.length})`)
    );
    const ul = createElement('ul', 'findings-list warnings');
    for (const msg of readiness.warnings) {
      ul.appendChild(createElement('li', '', msg));
    }
    block.appendChild(ul);
    el.findingsContainer.appendChild(block);
  }

  if (readiness.blockers.length === 0 && readiness.warnings.length === 0) {
    el.findingsContainer.appendChild(
      createElement(
        'p',
        'field-hint ok',
        `All local checks passed. ${PDF_MAGIC_LIMITATION}`
      )
    );
  }

  el.manifestPreview.textContent = manifestJson;
}

async function runEvaluation(trigger = 'input') {
  const result = await session.evaluateNow({ trigger });
  renderEvaluationResult(result);
}

async function refreshLiveClock(trigger = 'live_clock_tick') {
  const result = await session.refreshLiveClock({ trigger });
  if (!result.skipped && !result.stale) {
    renderEvaluationResult(result);
  }
}

function syncInputsFromState() {
  el.eventName.value = state.eventName;
  el.stage.value = STAGES[state.stage] ? state.stage : 'submission';
  el.deadline.value = state.deadlineIso;
  el.nowOverride.value = state.nowOverrideIso;
  el.sourceUrl.value = state.sourceUrl;
  el.sourceQuote.value = state.sourceQuote;
  el.repoUrl.value = state.repoUrl;
  el.demoUrl.value = state.demoUrl;
  renderRulesEditor();
  renderDemoButtons();
}

function clearDemoTag(options) {
  if (session.exitSyntheticDemo(options)) {
    el.nowOverride.value = state.nowOverrideIso;
    el.demoDescription.textContent =
      'Editing your own submission. Choosing an example replaces these inputs.';
    renderDemoButtons();
  }
}

async function inspectBrowserFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  clearDemoTag();
  const inspectPromise = session.inspectFiles(files);
  void runEvaluation('file_inspect_pending');
  const inspectResult = await inspectPromise;
  if (inspectResult.stale) return;
  await runEvaluation('file_inspect');
}

async function loadDemoScenario(scenario) {
  const s = scenario.state;
  session.applyPatch(
    {
      activeDemoId: scenario.id,
      isSyntheticDemo: true,
      eventName: s.eventName,
      stage: s.stage,
      deadlineIso: s.deadlineIso,
      nowOverrideIso: s.nowIso,
      sourceUrl: s.sourceUrl,
      sourceQuote: s.sourceQuote,
      repoUrl: s.repoUrl,
      demoUrl: s.demoUrl,
      rules: s.rules.map((r) => ({ ...r })),
      artifactRecords: [],
    },
    { bumpInspection: true }
  );

  el.demoDescription.textContent = `Fictional example · ${scenario.description}`;
  syncInputsFromState();

  const inspectPromise = session.inspectFiles(s.files);
  void runEvaluation('demo_pending');
  const inspectResult = await inspectPromise;
  if (inspectResult.stale) return;
  await runEvaluation('demo');
}

function resetToBlank() {
  session.reset();
  el.inputFiles.value = '';
  el.demoDescription.textContent =
    'Enter your deadline below or try one of these four fictional cases.';
  syncInputsFromState();
  void runEvaluation('reset');
}

function showExportFeedback(msg) {
  el.copyFeedback.textContent = msg;
  setTimeout(() => {
    if (el.copyFeedback.textContent === msg) {
      el.copyFeedback.textContent = '';
    }
  }, 3000);
}

function bindEvents() {
  const textBindings = [
    [el.eventName, 'eventName'],
    [el.deadline, 'deadlineIso'],
    [el.nowOverride, 'nowOverrideIso'],
    [el.sourceUrl, 'sourceUrl'],
    [el.sourceQuote, 'sourceQuote'],
    [el.repoUrl, 'repoUrl'],
    [el.demoUrl, 'demoUrl'],
  ];

  for (const [inputEl, key] of textBindings) {
    inputEl.addEventListener('input', () => {
      session.applyPatch({ [key]: inputEl.value });
      clearDemoTag({ preserveClockOverride: key === 'nowOverrideIso' });
      void runEvaluation('input');
    });
  }

  el.stage.addEventListener('change', () => {
    session.applyPatch({ stage: el.stage.value });
    clearDemoTag();
    void runEvaluation('stage_change');
  });

  el.btnUseLiveClock.addEventListener('click', () => {
    session.applyPatch({ nowOverrideIso: '' });
    el.nowOverride.value = '';
    clearDemoTag();
    void runEvaluation('use_live_clock');
  });

  el.btnResetBlank.addEventListener('click', resetToBlank);

  el.btnAddRule.addEventListener('click', () => {
    const names = new Set(state.rules.map((rule) => rule.expectedName));
    let number = state.rules.length + 1;
    while (names.has(`artifact-${number}.txt`)) number += 1;
    state.rules.push({
      id: `rule-${Date.now()}`,
      expectedName: `artifact-${number}.txt`,
      requirePdf: false,
      maxBytes: 1024 * 1024,
      required: true,
    });
    session.bumpInspectionVersion();
    clearDemoTag();
    renderRulesEditor();
    focusRule(state.rules.length - 1);
    void runEvaluation('rule_add');
  });

  el.btnBrowseFiles.addEventListener('click', () => el.inputFiles.click());

  el.inputFiles.addEventListener('change', () => {
    void inspectBrowserFiles(el.inputFiles.files);
  });

  el.btnClearFiles.addEventListener('click', () => {
    session.clearFiles();
    el.inputFiles.value = '';
    clearDemoTag();
    void runEvaluation('clear_files');
  });

  el.filePickerBox.addEventListener('dragover', (event) => {
    event.preventDefault();
    el.filePickerBox.classList.add('dragover');
  });

  el.filePickerBox.addEventListener('dragleave', () => {
    el.filePickerBox.classList.remove('dragover');
  });

  el.filePickerBox.addEventListener('drop', (event) => {
    event.preventDefault();
    el.filePickerBox.classList.remove('dragover');
    if (event.dataTransfer?.files?.length) {
      void inspectBrowserFiles(event.dataTransfer.files);
    }
  });

  el.btnDownloadManifest.addEventListener('click', async () => {
    const exported = await session.exportFreshManifest();
    if (!exported.ok) {
      showExportFeedback(exported.reason);
      return;
    }
    renderEvaluationResult(exported);

    const blob = new Blob([exported.manifestJson], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'briefgate-manifest.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showExportFeedback('Manifest downloaded (re-evaluated with current clock).');
  });

  el.btnCopyManifest.addEventListener('click', async () => {
    const exported = await session.exportFreshManifest();
    if (!exported.ok) {
      showExportFeedback(exported.reason);
      return;
    }
    renderEvaluationResult(exported);

    try {
      await navigator.clipboard.writeText(exported.manifestJson);
      showExportFeedback('Fresh manifest copied to clipboard.');
    } catch {
      showExportFeedback('Clipboard unavailable; select and copy from preview.');
    }
  });

  setInterval(() => {
    void refreshLiveClock('live_clock_tick');
  }, LIVE_CLOCK_REFRESH_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void refreshLiveClock('visibility_return');
    }
  });

  window.addEventListener('focus', () => {
    void refreshLiveClock('window_focus');
  });
}

bindEvents();
syncInputsFromState();
void runEvaluation('init');

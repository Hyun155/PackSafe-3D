import { calibratedDimensions } from './model-scale.js';
import { protectionLevels } from './products.js';
import { pollHi3D } from './hi3d-poll.js';
import { clearCutaway, readCutaway, replaceCutaway, updateCutawayPlan } from './cutaway-cache.js';

const api = '/api/hi3d';
const taskKey = 'safepack-hi3d-task';
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];

function formatElapsed(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? minutes + 'm ' + seconds % 60 + 's' : seconds + 's';
}

function typicalDuration(samples) {
  const durations = samples.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (durations.length < 2) return null;
  const middle = Math.floor(durations.length / 2);
  return durations.length % 2 ? durations[middle] : (durations[middle - 1] + durations[middle]) / 2;
}

async function reviewImage(file, signal) {
  if (!file || !imageTypes.includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error('Choose a JPG, PNG, or WebP photo up to 20 MB.');
  }
  const photo = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const factor = Math.min(1, 768 / Math.max(photo.width, photo.height));
  canvas.width = Math.max(1, Math.round(photo.width * factor));
  canvas.height = Math.max(1, Math.round(photo.height * factor));
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();
  const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .88));
  if (!image) throw new Error('Could not prepare the photo for local review.');
  const response = await fetch('/api/product-analysis', {
    method: 'POST', headers: {'Content-Type': image.type}, body: image, signal,
  });
  const report = await response.json();
  if (!response.ok) throw new Error(report.error ?? 'Local AI review could not finish.');
  return report;
}

async function request(path, options) {
  let response;
  try {
    response = await fetch(api + path, {...options, signal: AbortSignal.timeout(90_000)});
  } catch {
    throw Object.assign(new Error('Could not reach SafePack’s Hi3D connection.'), {retryable: true});
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error ?? 'The Hi3D API is unavailable on this local server.'), {
      retryable: [408, 429, 500, 502, 503, 504].includes(response.status),
    });
  }
  return response;
}

export function setupPhotoWorkflow({loadModel, forgetModel, analyzeProduct, clearPhotoPlan, restorePlan,
  root = document, prefix = '', context, afterAnalyze = () => document.querySelector('#studio').scrollIntoView({block:'start'}),
  calibrateModel,
  cache = {read:readCutaway, save:replaceCutaway, clear:clearCutaway}}) {
  const $ = selector => root.querySelector('#' + prefix + selector.slice(1));
  const productPhoto = $('#product-photo');
  const picker = $('#photo-picker');
  const source = $('#scale-source');
  const height = $('#product-height');
  const send = $('#send-hi3d');
  const confirm = $('#confirm-hi3d');
  const resume = $('#resume-hi3d');
  const restore = $('#restore-hi3d');
  const consent = $('#allow-hi3d');
  const status = $('#hi3d-status');
  const progress = $('#hi3d-progress');
  const steps = [...progress.querySelectorAll('[data-stage]')];
  const timing = $('#hi3d-timing');
  const taskReference = $('#hi3d-task-reference');
  const reviewButton = $('#review-photo');
  const reviewStatus = $('#review-status');
  const reviewResult = $('#review-result');
  const saveStatus = $('#cutaway-save-status');
  let taskId;
  let lastModelId;
  let provider = 'api';
  let quote = null;
  let apiReady = false;
  let busy = false;
  let bounds = null;
  let reviewRequest;
  let photoUrl;
  let selectedPhoto;
  let savedModelId;
  let modelFile;
  let restoring = true;
  let startedAt;
  let generatingUntil;
  let durationSample = false;
  let stage;
  const taskStorage = () => taskKey + (provider === 'oauth' ? '-oauth' : '') + (context ? '-' + (context.taskKey ?? 'batch-'+encodeURIComponent(context.name)) : '');
  const taskEndpoint = () => (provider === 'oauth' ? '/oauth' : '') + '/tasks';
  const invalidate = () => {
    clearPhotoPlan();
    $('#photo-result').textContent = '';
  };

  const select = $('#photo-protection');
  select.add(new Option('Select protection level', ''));
  for (const [key, level] of Object.entries(protectionLevels)) select.add(new Option(level.label, key));
  function fillContext() {
    if (!context) return;
    $('#photo-name').value = context.name;
    $('#photo-name').readOnly = true;
    select.value = context.protection;
    height.value = context.height;
    $('#photo-weight').value = context.grams;
  }
  fillContext();

  function durationHistory() {
    try {
      const values = JSON.parse(localStorage.getItem(taskStorage() + '-durations') ?? '[]');
      return Array.isArray(values) ? values : [];
    } catch {
      return [];
    }
  }

  function renderTiming() {
    if (!startedAt) {
      timing.textContent = '';
      return;
    }
    const elapsed = (generatingUntil ?? Date.now()) - startedAt;
    const typical = typicalDuration(durationHistory());
    if (generatingUntil) {
      timing.textContent = 'Time to generate: ' + formatElapsed(elapsed);
    } else if (typical && elapsed < typical) {
      const remaining = Math.ceil((typical - elapsed) / 30_000) * 30_000;
      timing.textContent = 'Elapsed: ' + formatElapsed(elapsed) + ' · About ' + formatElapsed(remaining) + ' left based on recent runs';
    } else {
      timing.textContent = 'Elapsed: ' + formatElapsed(elapsed) + (typical ? ' · Taking longer than recent runs' : '');
    }
  }

  function setStage(next) {
    stage = next;
    progress.hidden = !next;
    const current = steps.findIndex(step => step.dataset.stage === next);
    steps.forEach((step, index) => {
      step.classList.toggle('done', index < current);
      if (index === current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
    renderTiming();
  }

  function beginGeneration() {
    startedAt = Date.now();
    generatingUntil = null;
    durationSample = true;
    setStage('sending');
  }

  function rememberTask() {
    localStorage.setItem(taskStorage(), taskId);
    if (startedAt) localStorage.setItem(taskStorage() + '-timing', JSON.stringify({id: taskId, startedAt}));
  }

  function controls() {
    send.hidden = !apiReady;
    $('#hi3d-consent').hidden = !apiReady;
    send.disabled = busy || Boolean(taskId) || !consent.checked || !selectedPhoto;
    consent.disabled = busy || Boolean(taskId);
    confirm.hidden = !quote;
    confirm.disabled = busy;
    confirm.textContent = quote ? 'Confirm generation · ' + quote.points + ' credits' : '';
    resume.hidden = !apiReady || !taskId;
    resume.disabled = busy;
    restore.hidden = !apiReady || !lastModelId || Boolean(taskId) || Boolean(bounds);
    restore.disabled = busy;
    const reference = taskId || lastModelId;
    taskReference.hidden = !reference;
    taskReference.textContent = reference ? 'Hi3D task ID: ' + reference : '';
    productPhoto.disabled = busy || restoring;
    $('#photo-model').disabled = busy || restoring;
  }

  const savedCutaway = restoreCutaway().finally(() => {
    restoring = false;
    controls();
  });
  controls();
  Promise.all([request('/config').then(response => response.json()), savedCutaway]).then(([config]) => {
    apiReady = config.enabled || config.signedIn;
    provider = config.signedIn ? 'oauth' : 'api';
    taskId = localStorage.getItem(taskStorage());
    lastModelId = localStorage.getItem(taskStorage() + '-last');
    try {
      const record = JSON.parse(localStorage.getItem(taskStorage() + '-timing') ?? 'null');
      if (taskId && record?.id === taskId && Number.isFinite(record.startedAt)) startedAt = record.startedAt;
    } catch {
      startedAt = null;
    }
    $('#connect-hi3d').textContent = config.signedIn ? 'Reconnect Hi3D account ↗' : 'Connect Hi3D account ↗';
    send.textContent = provider === 'oauth' ? 'Get Hi3D quote' : 'Generate in Hi3D';
    $('#consent-copy').textContent = provider === 'oauth' ? 'Share this photo with Hi3D for a quote.' :
      'Send this photo to Hi3D and use generation credits.';
    if (apiReady) status.textContent = taskId ? 'Checking your existing Hi3D generation…' :
      lastModelId ? 'Restore the last generated model or choose a new photo.' :
        (provider === 'oauth' ? 'Get a quote, then confirm generation to import the model automatically.' :
          'Your photo is sent only when you confirm and select Generate in Hi3D.');
    controls();
    if (apiReady && taskId) void withJob(waitForModel);
  }).catch(controls);
  function choosePhoto(file) {
    if (!file) return;
    const error = $('#photo-file-error');
    if (!imageTypes.includes(file.type) || file.size > 20 * 1024 * 1024 || !file.size) {
      error.textContent = 'Choose a JPG, PNG, or WebP photo up to 20 MB.';
      return;
    }
    error.textContent = '';
    selectedPhoto = file;
    quote = null;
    const oldModel = savedModelId;
    savedModelId = null;
    if (oldModel) void cache.clear(oldModel).catch(() => {
      saveStatus.textContent = 'Could not remove the previous saved model from this browser.';
    });
    saveStatus.textContent = '';
    if (!taskId) {
      startedAt = null;
      generatingUntil = null;
      setStage(null);
    }
    const thumbnail = $('#product-thumbnail');
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(file);
    thumbnail.src = photoUrl;
    thumbnail.hidden = false;
    picker.classList.add('has-photo');
    $('#photo-file-name').textContent = file.name;
    $('#photo-file-name').title = file.name;
    const bytes = file.size;
    $('#photo-file-hint').textContent = bytes >= 1024 * 1024
      ? (bytes / (1024 * 1024)).toFixed(1) + ' MB'
      : Math.max(1, Math.round(bytes / 1024)) + ' KB';
    $('#replace-photo').hidden = false;
    reviewRequest?.abort();
    reviewButton.disabled = false;
    reviewResult.hidden = true;
    reviewStatus.textContent = '';
    bounds = null;
    modelFile = null;
    forgetModel();
    $('#model-status').textContent = '';
    $('#photo-form').reset();
    fillContext();
    updateScaleSource();
    invalidate();
    consent.checked = false;
    controls();
  }
  productPhoto.addEventListener('change', () => {
    const file = productPhoto.files[0];
    productPhoto.value = '';
    choosePhoto(file);
  });
  picker.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = productPhoto.disabled ? 'none' : 'copy';
    picker.classList.toggle('is-dragging', !productPhoto.disabled);
  });
  picker.addEventListener('dragleave', event => {
    if (!picker.contains(event.relatedTarget)) picker.classList.remove('is-dragging');
  });
  picker.addEventListener('drop', event => {
    picker.classList.remove('is-dragging');
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (productPhoto.disabled) return;
    if (event.dataTransfer.files.length !== 1) {
      $('#photo-file-error').textContent = 'Drop one product photo at a time.';
      return;
    }
    choosePhoto(event.dataTransfer.files[0]);
  });
  consent.addEventListener('change', controls);
  reviewButton.addEventListener('click', async () => {
    if (reviewButton.disabled) return;
    const controller = new AbortController();
    reviewRequest = controller;
    reviewButton.disabled = true;
    reviewResult.hidden = true;
    reviewStatus.textContent = 'Reviewing the photo with the local AI agents…';
    try {
      const report = await reviewImage(selectedPhoto, controller.signal);
      if (controller.signal.aborted) return;
      if (report.subject !== 'single' || !report.name) {
        reviewStatus.textContent = 'The AI could not identify one clear product. Try a clearer photo or enter the details yourself.';
        return;
      }
      reviewStatus.textContent = report.reviewed ? 'AI inspection and review complete. Verify the suggestions.' :
        'AI inspection complete. Verify the suggestions.';
      const title = document.createElement('strong');
      title.textContent = report.name + ' · ' + (report.material === 'unknown' ? 'Material uncertain' : 'Likely ' + report.material);
      const notes = [report.observation, report.check].filter(Boolean).map(note => {
        const paragraph = document.createElement('p');
        paragraph.textContent = note;
        return paragraph;
      });
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.textContent = context ? 'Use suggested fragility' : 'Use suggested details';
      apply.addEventListener('click', () => {
        if (!context) $('#photo-name').value = report.name;
        select.value = report.protection === 'unknown' ? '' : report.protection;
        invalidate();
        reviewStatus.textContent = context ? 'Review the fragility setting before applying it to the batch.' :
          report.protection === 'unknown'
          ? 'Product name filled. Choose the fragility level yourself.'
          : 'Product name and fragility filled. Review them before generating a plan.';
      });
      reviewResult.replaceChildren(title, ...notes, ...(!calibrateModel ? [apply] : []));
      reviewResult.hidden = false;
    } catch (error) {
      if (!controller.signal.aborted) reviewStatus.textContent = error.message;
    } finally {
      if (reviewRequest === controller && !controller.signal.aborted) reviewButton.disabled = false;
    }
  });

  async function importModel(file, {savedId} = {}) {
    bounds = null;
    invalidate();
    previewDimensions();
    $('#model-status').textContent = 'Loading returned model…';
    const size = await loadModel(file);
    if (!size) throw new Error('A different model load superseded this import.');
    bounds = size;
    modelFile = file;
    savedModelId = savedId ?? crypto.randomUUID();
    if (!savedId) {
      try {
        await cache.save({id: savedModelId, file});
        saveStatus.textContent = context ? 'Model ready. Apply it to update this product’s templates.' :
          'Model saved in this browser for the cutaway.';
      } catch {
        saveStatus.textContent = 'This browser could not save the model. Keep the GLB to reopen the cutaway after refreshing.';
      }
    }
    $('#model-status').textContent = 'Model loaded. Check that it contains only the product and is upright.';
    previewDimensions();
    controls();
  }

  async function restoreCutaway() {
    try {
      const entry = await cache.read();
      if (!entry?.id || !(entry.file instanceof File)) return;
      await importModel(entry.file, {savedId: entry.id});
      if (context) {
        saveStatus.textContent = 'Loaded the saved model for this product. Review the settings before applying it.';
        return;
      }
      if (entry.plan && Array.isArray(entry.plan.products)) {
        $('#photo-name').value = entry.plan.name ?? '';
        select.value = entry.plan.protection ?? '';
        source.value = entry.plan.source === 'meters' ? 'meters' : 'height';
        height.value = entry.plan.height ?? '';
        $('#photo-weight').value = entry.plan.weight ?? '';
        updateScaleSource();
        if (restorePlan(entry.plan.products)) {
          saveStatus.textContent = 'Restored the saved Hi3D cutaway.';
          return;
        }
      }
      saveStatus.textContent = 'Restored the saved Hi3D model. Generate a packing plan to see it in the cutaway.';
    } catch {
      saveStatus.textContent = 'Could not restore the saved cutaway. Import the Hi3D model again.';
    }
  }

  $('#photo-model').addEventListener('change', async event => {
    const field = event.currentTarget;
    const file = field.files[0];
    field.value = '';
    if (!file || restoring || busy) return;
    restoring = true;
    controls();
    try {
      await importModel(file);
    } catch (error) {
      $('#model-status').textContent = error.message;
    } finally {
      restoring = false;
      controls();
    }
  });

  async function waitForModel() {
    const id = taskId;
    try {
      await pollHi3D({
        check: async () => (await request(taskEndpoint() + '/' + encodeURIComponent(id))).json(),
        update: (message, next) => {
          status.textContent = message;
          if (next) setStage(next);
        },
      });
      if (!generatingUntil) {
        generatingUntil = Date.now();
        if (durationSample && startedAt) {
          localStorage.setItem(taskStorage() + '-durations',
            JSON.stringify([...durationHistory().slice(-4), generatingUntil - startedAt]));
          durationSample = false;
        }
      }
      await downloadModel(id);
      lastModelId = id;
      localStorage.setItem(taskStorage() + '-last', id);
      taskId = null;
      localStorage.removeItem(taskStorage());
      localStorage.removeItem(taskStorage() + '-timing');
    } catch (error) {
      if (error.terminal) {
        taskId = null;
        localStorage.removeItem(taskStorage());
        localStorage.removeItem(taskStorage() + '-timing');
        setStage(null);
      }
      throw error;
    }
  }

  async function downloadModel(id) {
    setStage('loading');
    status.textContent = 'Generation complete. Downloading the 3D model…';
    const result = await request(taskEndpoint() + '/' + encodeURIComponent(id) + '/model');
    await importModel(new File([await result.blob()], 'Hi3D-product.glb'));
    setStage('ready');
    status.textContent = 'Hi3D model loaded. Set its scale to see the estimated dimensions.';
  }

  async function withJob(action) {
    if (busy) return;
    busy = true;
    const timer = setInterval(renderTiming, 1000);
    controls();
    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
      durationSample = false;
      if (!taskId || stage === 'sending') setStage(null);
    } finally {
      clearInterval(timer);
      renderTiming();
      consent.checked = false;
      busy = false;
      controls();
    }
  }

  send.addEventListener('click', () => withJob(async () => {
    const file = selectedPhoto;
    if (!consent.checked || !file || taskId) return;
    if (!imageTypes.includes(file.type) || file.size > 20 * 1024 * 1024) {
      throw new Error('Choose a JPG, PNG, or WebP photo up to 20 MB.');
    }
    status.textContent = 'Sending the product photo to Hi3D…';
    if (provider === 'api') beginGeneration();
    const response = await request(provider === 'oauth' ? '/oauth/quote' : '/tasks', {method: 'POST', headers:
      {'Content-Type': file.type, 'X-Hi3D-Confirm': 'yes'}, body: file});
    if (provider === 'oauth') {
      quote = await response.json();
      status.textContent = 'Hi3D quoted ' + quote.points + ' credits for a private 3D model.';
      return;
    }
    ({id: taskId} = await response.json());
    rememberTask();
    await waitForModel();
  }));
  confirm.addEventListener('click', () => withJob(async () => {
    if (!quote || taskId) return;
    const {id} = quote;
    quote = null;
    controls();
    status.textContent = 'Starting generation in Hi3D…';
    beginGeneration();
    const response = await request('/oauth/tasks', {method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Hi3D-Confirm': 'yes'}, body: JSON.stringify({id})});
    ({id: taskId} = await response.json());
    rememberTask();
    await waitForModel();
  }));
  resume.addEventListener('click', () => withJob(waitForModel));
  restore.addEventListener('click', () => withJob(() => downloadModel(lastModelId)));

  function proposedDimensions() {
    if (!bounds) return null;
    return calibrateModel ? calibrateModel(bounds) : calibratedDimensions(bounds, height.valueAsNumber, source.value);
  }

  function previewDimensions() {
    const preview = $('#dimension-preview');
    const result = proposedDimensions();
    $('#analyze-photo-model').disabled = !result?.dimensions;
    if (!bounds) preview.textContent = 'Generate or import a 3D model to preview its dimensions.';
    else if (source.value === 'height' && !height.value) preview.textContent = 'Enter the product height to calculate its width and depth.';
    else if (result.error) preview.textContent = result.error;
    else {
      const {width, depth, height: productHeight} = result.dimensions;
      const show = value => Number(value.toFixed(2));
      preview.textContent = calibrateModel
        ? 'Packing size: ' + [width,depth,productHeight].map(show).join(' × ') + ' cm (length × width × height) · ' + result.method + '.'
        : 'Estimated product size: ' + width + ' × ' + depth + ' × ' + productHeight + ' cm (width × depth × height).';
    }
  }

  function updateScaleSource() {
    if (calibrateModel) {previewDimensions(); return;}
    const calibrated = source.value === 'meters';
    $('#known-height').hidden = calibrated;
    height.disabled = calibrated;
    height.required = !calibrated;
    $('#scale-help').textContent = calibrated
      ? 'Use this only if the GLB has verified physical dimensions in metres. Hi3D-generated models may be unscaled.'
      : 'Use a height from the label, product listing, or one measurement. SafePack derives width and depth from the upright model.';
    previewDimensions();
  }
  source.addEventListener('change', updateScaleSource);
  updateScaleSource();
  $('#photo-form').addEventListener('input', () => {
    invalidate();
    previewDimensions();
  });

  function prepareCutaway() {
    const result = $('#photo-result');
    if (!bounds) {
      result.textContent = 'Import the returned Hi3D model first.';
      return false;
    }
    const calibrated = proposedDimensions();
    const {dimensions, error} = calibrated;
    if (error) {
      result.textContent = error;
      return false;
    }
    const name = $('#photo-name').value.trim();
    if (!name) {
      result.textContent = 'Enter a product name.';
      return false;
    }
    if (!$('#photo-form').checkValidity()) {
      result.textContent = 'Confirm the product details to generate its carton.';
      return false;
    }
    const product = {...dimensions, name, protection: select.value, grams: $('#photo-weight').valueAsNumber || '',
      ...(calibrateModel ? {calibration:calibrated} : {})};
    if (analyzeProduct(product,modelFile,savedModelId) === false) {
      result.textContent = 'This product is no longer in the catalogue. Close setup and select it again.';
      return false;
    }
    result.textContent = 'Packing plan created from the scaled model. Check the fit on the real product.';
    return true;
  }

  $('#photo-form').addEventListener('submit', event => {
    event.preventDefault();
    if (prepareCutaway()) afterAnalyze();
  });

  return {
    async loadPhoto(file) {
      await savedCutaway;
      choosePhoto(file);
    },
    prepareCutaway,
    rememberPlan(products) {
      if (!savedModelId) return;
      const plan = products ? {
        products, name: $('#photo-name').value, protection: select.value,
        source: source.value, height: height.value, weight: $('#photo-weight').value,
      } : null;
      const modelId = savedModelId;
      void updateCutawayPlan(modelId, plan).then(() => {
        if (savedModelId === modelId) saveStatus.textContent = plan
          ? 'The model and packing plan are saved in this browser.'
          : 'The model is saved. Generate a new plan to save the cutaway.';
      }).catch(() => {
        if (savedModelId === modelId) saveStatus.textContent = 'Could not save the current cutaway in this browser.';
      });
    },
  };
}

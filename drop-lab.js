import {sampleDrop, simulateDrop} from './drop-physics.js';

export function setupDropLab(root = document, prefix = '') {
  const $ = selector => root.querySelector(selector.startsWith('#') ? '#' + prefix + selector.slice(1) : selector);
  const form = $('#drop-form');
  const slider = $('#drop-time');
  const replay = $('#drop-replay');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const cases = [
    {canvas: $('#drop-loose'), metrics: $('#loose-metrics'), padThickness: 1, headGap: 2},
    {canvas: $('#drop-snug'), metrics: $('#snug-metrics'), headGap: 0},
  ];
  let duration = 0;
  let scaleHeight = 0;
  let frameRequest = null;
  const demo = {name: 'Sambal jar', height: 17, width: 7, grams: 420, padThickness: 2};
  let product = demo;

  function draw(canvas, run, time, scaleHeight) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio, 2);
    if (!width || !height) return;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const {boxY, itemY} = sampleDrop(run, time);
    const floor = height - 22;
    const frameAllowance = product.cradle?.rail ?? 0;
    const scale = Math.min((floor - 14) / scaleHeight,
      (width - 28) / ((product.width + 2 * (Math.max(1, cases[1].padThickness) + frameAllowance)) / 100));
    const center = width / 2;
    const bottom = floor - Math.max(0, boxY) * scale;
    const top = bottom - run.boxHeight * scale;
    const itemBottom = bottom - (itemY - boxY) * scale;
    const itemTop = itemBottom - run.itemHeight * scale;
    const pad = (run.travel ? run.travel + run.rail : run.thickness) * scale;
    const itemWidth = product.width * scale / 100;
    const boxWidth = Math.max(36, itemWidth + 2 * pad + 8);
    const fill = (color, left, y, w, h) => {
      context.fillStyle = color;
      context.fillRect(left, y, w, Math.max(0, h));
    };
    fill('#a2b5ce', width * .1, floor, width * .8, 1);
    fill('#f9f0dc', center - boxWidth / 2, top, boxWidth, bottom - top);
    if (run.travel) {
      const left = center - boxWidth / 2 + 2;
      const right = center + boxWidth / 2 - 2;
      context.lineWidth = 2;
      context.strokeStyle = '#364250';
      context.strokeRect(left, top + 2, right - left, bottom - top - 4);
      context.strokeStyle = '#db8d29';
      context.beginPath();
      for (const [anchor, collar] of [[top + 2, itemTop + (itemBottom - itemTop) * .25],
        [bottom - 2, itemTop + (itemBottom - itemTop) * .75]]) {
        context.moveTo(left, anchor);
        context.lineTo(center - itemWidth * .39, collar);
        context.moveTo(right, anchor);
        context.lineTo(center + itemWidth * .39, collar);
      }
      context.stroke();
    } else {
      fill('#73b7a0', center - boxWidth / 2 + 2, Math.max(bottom - pad, itemBottom), boxWidth - 4, Math.min(pad, bottom - itemBottom));
      fill('#73b7a0', center - boxWidth / 2 + 2, top, boxWidth - 4, Math.min(pad, itemTop - top));
    }
    if (product.art) {
      const drawScale = Math.min(itemWidth / product.art.width, (itemBottom - itemTop) / product.art.height);
      const w = product.art.width * drawScale;
      const h = product.art.height * drawScale;
      context.drawImage(product.art, center - w / 2, itemBottom - h, w, h);
    } else {
      const w = Math.max(6, itemWidth);
      fill('#aa4a2c', center - w / 2, itemTop + 3, w, itemBottom - itemTop - 3);
      fill('#f6dcac', center - w / 2, itemTop + (itemBottom - itemTop) * .45, w, (itemBottom - itemTop) * .28);
      fill('#d4a749', center - w * .35, itemTop, w * .7, 4);
    }
    context.strokeStyle = '#85532e';
    context.lineWidth = 2;
    context.strokeRect(center - boxWidth / 2, top, boxWidth, bottom - top);
  }

  function renderAt(time) {
    if (!duration) return;
    slider.value = Math.round(time / duration * 1000);
    $('#drop-elapsed').textContent = Math.round(time * 1000) + ' ms';
    for (const {canvas, run} of cases) draw(canvas, run, time, scaleHeight);
  }

  function updateMetrics(container, run) {
    const metrics = [
      ['Peak item shock', run.peakShock.toFixed(1) + ' g'],
      ['Item movement', (run.maxShift * 1000).toFixed(1) + ' mm'],
      [run.travel ? 'Peak suspension deflection' : 'Peak compression', (run.maxCompression * 1000).toFixed(1) + ' mm'],
      [run.travel ? 'Frame clearance' : 'Cushion travel', run.bottomedOut ? 'Limit exceeded' : 'Within model limit'],
    ];
    container.replaceChildren(...metrics.map(([caption, value]) => {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = caption;
      description.textContent = value;
      row.append(term, description);
      return row;
    }));
  }

  function stopReplay() {
    if (frameRequest !== null) cancelAnimationFrame(frameRequest);
    frameRequest = null;
    replay.textContent = 'Replay in slow motion';
  }

  function startReplay() {
    stopReplay();
    const start = performance.now();
    replay.textContent = 'Pause replay';
    function tick(now) {
      const time = Math.min(duration, Math.max(0, now - start) / 4000);
      renderAt(time);
      if (time < duration) frameRequest = requestAnimationFrame(tick);
      else stopReplay();
    }
    frameRequest = requestAnimationFrame(tick);
  }

  function runComparison(animate) {
    stopReplay();
    const height = $('#drop-height').valueAsNumber;
    const itemMass = $('#item-mass').valueAsNumber / 1000;
    const padThickness = $('#drop-pad').valueAsNumber;
    const suspension = product.cradle;
    cases[1].padThickness = padThickness;
    $('#drop-snug-label').textContent = padThickness + (suspension ? ' cm of travel per side' : ' cm pads · no extra headroom');
    for (const entry of cases) {
      const usesCradle = suspension && entry === cases[1];
      entry.run = simulateDrop({height, itemMass, itemHeight: product.height / 100,
        padThickness: entry.padThickness, headGap: entry.headGap,
        suspensionTravel: usesCradle ? padThickness : 0, frameThickness: usesCradle ? suspension.rail : 0});
      updateMetrics(entry.metrics, entry.run);
    }
    duration = cases[0].run.duration;
    slider.disabled = replay.disabled = false;
    scaleHeight = height / 100 + Math.max(...cases.map(entry => entry.run.boxHeight));
    const [loose, snug] = cases.map(entry => entry.run);
    const change = Math.round((snug.peakShock / loose.peakShock - 1) * 100);
    const summary = change === 0
      ? 'Both layouts showed about the same peak shock.'
      : (suspension ? 'The cradle showed ' : 'The SafePack fit showed ') + Math.abs(change) + '% ' + (change < 0 ? 'less' : 'more') + ' peak shock.';
    const collision = suspension ? ' The item reached the modeled frame clearance.' : ' Its cushioning exceeded the modeled compression limit.';
    $('#drop-result').textContent = summary + (snug.bottomedOut ? collision : '');
    renderAt(animate && reducedMotion.matches ? snug.peakCompressionTime : 0);
    if (animate && !reducedMotion.matches) startReplay();
  }

  function setDropProduct(item) {
    stopReplay();
    product = item ?? demo;
    $('#drop-product').textContent = product === demo ? 'Demo item: Sambal jar' : product.name + (product.art ? ' · 2D art from Hi3D' : ' · Illustrative silhouette');
    for (const {canvas} of cases) {
      canvas.setAttribute('aria-label', '2D drop replay for ' + product.name);
    }
    const mass = $('#item-mass');
    mass.value = product.grams >= 100 && product.grams <= 2000 ? product.grams : '';
    const cradle = product.cradle;
    $('#drop-padding-label').textContent = cradle ? 'Suspension travel (cm)' : 'SafePack pad (cm)';
    $('#drop-pad').value = cradle?.travel ?? product.padThickness;
    $('#drop-fit-title').textContent = cradle ? 'Suspension cradle' : 'SafePack fit';
    $('#drop-method-note').textContent = cradle
      ? 'Compares one item in a vertical drop using assumed strap stiffness and damping. Increase travel to explore frame contact. Physical testing is needed to assess protection.'
      : 'Compares one item in a vertical drop using assumed pad properties and a 60% compression limit. Physical testing is needed to assess breakage.';
    if (form.checkValidity()) {
      runComparison(false);
      return;
    }
    duration = 0;
    slider.disabled = replay.disabled = true;
    slider.value = 0;
    $('#drop-elapsed').textContent = '0 ms';
    for (const {canvas, metrics} of cases) {
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      metrics.replaceChildren();
    }
    $('#drop-result').textContent = 'Enter the measured item mass (100–2,000 g) to run this drop.';
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    runComparison(true);
  });
  slider.addEventListener('input', () => {
    stopReplay();
    renderAt(Number(slider.value) / 1000 * duration);
  });
  replay.addEventListener('click', () => {
    if (frameRequest !== null) stopReplay();
    else startReplay();
  });
  setDropProduct();
  new ResizeObserver(() => renderAt(Number(slider.value) / 1000 * duration)).observe($('.drop-comparison'));
  return setDropProduct;
}

import {sampleDrop, simulateDrop} from './drop-physics.js';

const dropIllustrations = [
  {match:/u[ -]shaped|nordic/, label:'U-shaped vase illustration', color:'#d7c6af',
    outline:'M5 4H32V56Q32 69 50 69T68 56V4H95V61Q95 98 50 98T5 61Z', detail:'M8 6H29M71 6H92'},
  {match:/fluted|glass.*vase/, label:'Fluted glass vase illustration', color:'#a9d6df',
    outline:'M12 4H88L78 95Q50 101 22 95Z', detail:'M15 5H85M27 8L34 94M42 8L44 97M58 8L56 97M73 8L66 94'},
  {match:/sculptural|stoneware/, label:'Stoneware vase illustration', color:'#ad785f',
    outline:'M39 3H72L70 18Q72 29 88 39Q102 50 93 72Q83 91 70 97H22Q7 88 8 72Q8 57 25 46Q40 35 42 19Z',
    detail:'M40 5H70M15 77Q41 85 87 74'},
  {match:/vase/, label:'Ceramic vase illustration', color:'#ede3cc',
    outline:'M32 3H68L66 25Q68 37 84 49Q101 64 92 83Q85 95 72 97H28Q15 95 8 83Q-1 64 16 49Q32 37 34 25Z',
    detail:'M33 5H67M17 79Q49 88 83 79'},
  {match:/jar/, label:'Glass jar illustration', color:'#a93b21', accent:'#e7c47b',
    outline:'M13 7H87V23Q87 29 94 33V91Q94 97 85 97H15Q6 97 6 91V33Q13 29 13 23Z',
    trim:'M10 4H90V18H10Z M10 49H90V72H10Z', detail:'M15 26H85M15 91H85'},
  {match:/cili|chili|chilli|sauce|bottle/, label:'Sauce bottle illustration', color:'#be3824', accent:'#e6b83d',
    outline:'M35 5H65V24Q65 34 80 42Q92 49 92 60V91Q92 97 84 97H16Q8 97 8 91V60Q8 49 20 42Q35 34 35 24Z',
    trim:'M31 3H69V16H31Z M10 55H90V78H10Z', detail:'M37 20H63M17 87H83'},
  {match:/./, label:'Product size illustration', color:'#9ab3d1',
    outline:'M12 4H88Q94 4 94 10V90Q94 96 88 96H12Q6 96 6 90V10Q6 4 12 4Z', detail:'M14 17H85M14 83H85'},
];

function productIllustration(product) {
  const description = (product.name + ' ' + (product.material ?? '')).toLowerCase();
  const shape = dropIllustrations.find(option => option.match.test(description));
  return {...shape, outline:new Path2D(shape.outline), trim:shape.trim && new Path2D(shape.trim), detail:new Path2D(shape.detail)};
}

export function setupDropLab(root = document, prefix = '', {illustrateCrack = false} = {}) {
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
  let illustration;

  function draw(canvas, run, time, scaleHeight, loose) {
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
    if (illustrateCrack) {
      const release = floor - run.frames[0].boxY * scale;
      const rulerX = width * .11;
      context.strokeStyle = '#8296ad';
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(rulerX + 6, release);
      context.lineTo(rulerX, release);
      context.lineTo(rulerX, floor);
      context.stroke();
      context.fillStyle = '#435675';
      context.font = '11px system-ui';
      context.fillText(Math.round(run.frames[0].boxY * 100) + ' cm', rulerX + 8, release - 4);
    }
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
      const padColor = illustrateCrack && !loose ? '#c69257' : '#73b7a0';
      fill(padColor, center - boxWidth / 2 + 2, Math.max(bottom - pad, itemBottom), boxWidth - 4, Math.min(pad, bottom - itemBottom));
      fill(padColor, center - boxWidth / 2 + 2, top, boxWidth - 4, Math.min(pad, itemTop - top));
    }
    if (product.art) {
      const drawScale = Math.min(itemWidth / product.art.width, (itemBottom - itemTop) / product.art.height);
      const w = product.art.width * drawScale;
      const h = product.art.height * drawScale;
      context.drawImage(product.art, center - w / 2, itemBottom - h, w, h);
    } else if (illustration) {
      const w = Math.max(6,itemWidth);
      context.save();
      context.translate(center - w / 2,itemTop);
      context.scale(w / 100,(itemBottom - itemTop) / 100);
      context.fillStyle = illustration.color;
      context.fill(illustration.outline);
      if (illustration.trim) {
        context.fillStyle = illustration.accent;
        context.fill(illustration.trim);
      }
      context.strokeStyle = '#533e36';
      context.lineWidth = 2.3;
      context.stroke(illustration.outline);
      context.stroke(illustration.detail);
      context.restore();
    } else {
      const w = Math.max(6, itemWidth);
      fill('#aa4a2c', center - w / 2, itemTop + 3, w, itemBottom - itemTop - 3);
      fill('#f6dcac', center - w / 2, itemTop + (itemBottom - itemTop) * .45, w, (itemBottom - itemTop) * .28);
      fill('#d4a749', center - w * .35, itemTop, w * .7, 4);
    }
    if (illustrateCrack && !loose && !run.travel) {
      const sleeve = (product.sleeve ?? .5) * scale / 100;
      const left = center - boxWidth / 2 + 2;
      const right = center + boxWidth / 2 - 2;
      const sideFill = Math.max(0, (right - left - itemWidth) / 2);
      const sleeveTop = itemTop + (itemBottom - itemTop) * .42;
      for (const x of [left, right - sideFill]) {
        fill('#d8ad76', x, sleeveTop, sideFill, itemBottom - sleeveTop);
      }
      const bandX = center - itemWidth / 2 - sleeve;
      const bandWidth = itemWidth + sleeve * 2;
      const bandHeight = (itemBottom - itemTop) * .28;
      fill('#ddaf6d86', bandX, sleeveTop, bandWidth, bandHeight);
      context.strokeStyle = '#bb854c';
      context.lineWidth = 1;
      for (let x = bandX + 3; x < bandX + bandWidth - 2; x += 4) {
        context.beginPath();
        context.moveTo(x, sleeveTop);
        context.lineTo(x, sleeveTop + bandHeight);
        context.stroke();
      }
    }
    if (illustrateCrack && loose && time >= run.peakCompressionTime) {
      const y = itemTop + (itemBottom - itemTop) * .53;
      const x = center;
      const w = Math.max(4, itemWidth * .32);
      context.beginPath();
      context.moveTo(x - w, y - w);
      context.lineTo(x - w * .22, y - w * .25);
      context.lineTo(x - w * .38, y + w * .3);
      context.lineTo(x + w, y + w * .8);
      context.moveTo(x - w * .38, y + w * .3);
      context.lineTo(x - w * .9, y + w);
      context.moveTo(x - w * .22, y - w * .25);
      context.lineTo(x + w * .7, y - w * .6);
      context.strokeStyle = '#2a1510';
      context.lineWidth = 2.7;
      context.stroke();
      context.strokeStyle = '#fff5e8';
      context.lineWidth = 1;
      context.stroke();
    }
    context.strokeStyle = '#85532e';
    context.lineWidth = 2;
    context.strokeRect(center - boxWidth / 2, top, boxWidth, bottom - top);
  }

  function renderAt(time) {
    if (!duration) return;
    slider.value = Math.round(time / duration * 1000);
    $('#drop-elapsed').textContent = Math.round(time * 1000) + ' ms';
    for (const {canvas, run} of cases) draw(canvas, run, time, scaleHeight, canvas === cases[0].canvas);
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
    $('#drop-snug-label').textContent = padThickness + (suspension ? ' cm of travel per side' : illustrateCrack ? ' cm pads / protective sleeve and side fill' : ' cm pads · no extra headroom');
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
    illustration = illustrateCrack && !product.art && product !== demo ? productIllustration(product) : undefined;
    $('#drop-product').textContent = product === demo ? 'Demo item: Sambal jar' : product.name + (product.art ? ' · 2D art from Hi3D' : ' / ' + (illustration?.label ?? 'Illustrative silhouette'));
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

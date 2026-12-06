import {dropCarton,simulateDrop} from './drop-physics.js';
import {createDropView} from './drop-view.js';
const weight = new Intl.NumberFormat('en-MY',{maximumFractionDigits:3});
const millimetres = metres => (metres * 1000).toFixed(1) + ' mm';

function comparisonCarton(product,run) {
  const carton=dropCarton(product,run);
  [carton.width,carton.depth,carton.height]=product.cartonSize;
  const insideWidth=carton.width-2*carton.wall;
  const insideDepth=carton.depth-2*carton.wall;
  const grids=Array.from({length:product.units},(_,index)=>{
    const columns=index+1;
    const rows=Math.ceil(product.units/columns);
    return {columns,rows,clearance:Math.min(insideWidth/columns-product.width,insideDepth/rows-product.depth)};
  });
  const {columns,rows}=grids.reduce((best,grid)=>grid.clearance>best.clearance?grid:best);
  return {...carton,columns,rows,pitchX:insideWidth/columns,pitchZ:insideDepth/rows};
}

const packedWeightKg = 20;
const dropHeightCm = 50;
const breakageExamples = {sturdy:[2,1],glass:[12,6],delicate:[20,10]};

export function setupDropLab(root, prefix) {
  const $ = id => root.querySelector('#' + prefix + id);
  const form = $('drop-form');
  const slider = $('drop-time');
  const replay = $('drop-replay');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const cases = [
    ['traditional',2],['pad',0],
  ].map(([id,headGap]) => {
    const host = $('drop-' + id + '-view');
    return {id,headGap,view:createDropView(host),
      highlights:$('drop-' + id + '-key'),metrics:$('drop-' + id + '-metrics'),
      size:$('drop-' + id + '-size'),sizeNote:$('drop-' + id + '-label')};
  });
  let duration = 0;
  let frameRequest = null;
  let product;

  function renderAt(time) {
    if (!duration) return;
    slider.value = Math.round(time / duration * Number(slider.max));
    $('drop-elapsed').textContent = Math.round(time * 1000) + ' ms';
    for (const {view} of cases) view?.at(time);
  }

  function updateMetrics(container,metrics) {
    container.replaceChildren(...metrics.map(([caption,value]) => {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = caption;
      description.textContent = value;
      row.append(term,description);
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
      const time = Math.min(duration, Math.max(0,now - start) / 4000);
      renderAt(time);
      if (time < duration) frameRequest = requestAnimationFrame(tick);
      else stopReplay();
    }
    frameRequest = requestAnimationFrame(tick);
  }

  function runComparison(animate) {
    stopReplay();
    const height = dropHeightCm;
    const itemMass = product.grams / 1000;
    // Model one moving item and lump the rest of the payload into the carton mass.
    const boxMass = packedWeightKg-itemMass;
    const rates = breakageExamples[product.fragility] ?? breakageExamples.glass;
    const [length,width,cartonHeight] = product.cartonSize;
    const results = cases.map((entry,index)=>{
      const size = entry.id==='pad' ? product.cushionCm ?? 1.5 : 1;
      const availableGap = Math.max(0,cartonHeight-product.height-2*(size+.4));
      const run = simulateDrop({height,itemMass,itemHeight:product.height/100,boxMass,
        padThickness:size,headGap:Math.min(entry.headGap,availableGap)});
      return {entry,size,run,carton:comparisonCarton(product,run),rate:rates[index]};
    });
    const framing = {height:height+cartonHeight,cartonHeight,width:Math.max(length,width)+5};
    for (const {entry,size,run,carton,rate} of results) {
      if (entry.size) {
        entry.size.textContent = weight.format(size) + ' cm';
        entry.sizeNote.textContent = product.cushionCm ? 'Vertical cushioning from the packing design' : 'Assumed vertical cushioning';
      }
      entry.view?.setRun({...product,carton,cartonScene:entry.id==='pad'?product.cartonScene:null,
        loose:entry.id==='traditional'},run,framing);
      updateMetrics(entry.highlights,[
        ['Peak item shock',run.peakShock.toFixed(1) + ' g'],
        ['Assumed breakage',weight.format(rate) + '%'],
      ]);
      updateMetrics(entry.metrics,[
        ['Item movement',millimetres(run.maxShift)],
        ['Cushion travel',run.bottomedOut ? 'Limit exceeded' : 'Within model limit'],
      ]);
    }
    duration = results[0].run.duration;
    slider.disabled = replay.disabled = !cases.some(entry => entry.view);
    $('drop-result').textContent = cases.some(entry=>entry.view) ? '' : '3D replay requires WebGL.';
    renderAt(animate && reducedMotion.matches ? results[0].run.peakCompressionTime : 0);
    if (animate && !reducedMotion.matches && !replay.disabled) startReplay();
  }

  function setDropProduct(item) {
    stopReplay();
    product = item;
    $('drop-shared-carton').textContent = 'Both drops use ' + product.units + (product.units===1 ? ' item' : ' items') +
      ' in a ' + product.cartonSize.map(value=>weight.format(value)).join(' × ') + ' cm box (L × W × H), ' +
      packedWeightKg + ' kg packed, dropped from ' + dropHeightCm + ' cm.';
    $('drop-method-note').textContent = 'Breakage percentages are assumptions based on fragility. Shock and movement model one item in a vertical drop.';
    runComparison(false);
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    runComparison(true);
  });
  slider.addEventListener('input', () => {
    stopReplay();
    renderAt(Number(slider.value) / Number(slider.max) * duration);
  });
  replay.addEventListener('click', () => {
    if (frameRequest !== null) stopReplay();
    else startReplay();
  });
  return {setProduct:setDropProduct,pause:stopReplay};
}

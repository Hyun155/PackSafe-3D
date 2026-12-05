import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { protectionFor, protectionLevels, sampleProducts } from './products.js';
import { optimizeRows } from './packing-layout.js';
import { setupPhotoWorkflow } from './photo-workflow.js';
import { setupDropLab } from './drop-lab.js';
import { makeProductArt } from './product-art.js';
import { cradleEnvelope } from './suspension-cradle.js';
import {drawCradle} from './cradle-view.js';

const $ = selector => document.querySelector(selector);
const setDropProduct = setupDropLab();
const currentCarton = { width: 44, depth: 34, height: 28, materials: 5 };
const money = new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR', maximumFractionDigits: 0 });
const lengthFormat = new Intl.NumberFormat('en-MY', {maximumFractionDigits: 1});
const dimensions = ({width, depth, height}) => [width, depth, height].map(value => lengthFormat.format(value)).join(' × ') + ' cm';
const viewport = $('#viewport');
const previewStage = viewport.closest('.stage');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1, .1, 500);
scene.add(new THREE.HemisphereLight(0xfff7eb, 0x8296bc, 2.6));
const key = new THREE.DirectionalLight(0xfff0d5, 2.3);
key.position.set(-5, 12, 7);
scene.add(key);
const parcel = new THREE.Group();
scene.add(parcel);
const cardboard = new THREE.MeshStandardMaterial({color: 0xb9854a, roughness: 1});
const divider = new THREE.MeshStandardMaterial({color: 0xd8aa70, roughness: 1});
const filler = new THREE.MeshStandardMaterial({color: 0x8ecab5, roughness: 1});
const transparentPad = new THREE.MeshStandardMaterial({color: 0xd8aa70, roughness: 1, transparent: true, opacity: .27, depthWrite: false});
const transparentFiller = new THREE.MeshStandardMaterial({color: 0x8ecab5, roughness: 1, transparent: true, opacity: .27, depthWrite: false});
const gold = new THREE.MeshStandardMaterial({color: 0xd7a13e});
const label = new THREE.MeshStandardMaterial({color: 0xffe4b0});
const frameMaterial = new THREE.MeshStandardMaterial({color: 0x333c46, roughness: .72});
const bandMaterial = new THREE.MeshStandardMaterial({color: 0xefd1a2, roughness: .87});
const strapMaterial = new THREE.MeshStandardMaterial({color: 0xed9b32, roughness: .48});
let renderer, controls, asset, assetSize, layout, mode = 'cutaway', loadVersion = 0;
let simulatedItem;
const artByModel = new WeakMap();

try {
  renderer = new THREE.WebGLRenderer({alpha: true, antialias: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  viewport.append(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  camera.position.set(47, 48, 59);
  controls.target.set(0, 6, 0);
  controls.minDistance = 36;
  controls.maxDistance = 155;
  controls.enablePan = false;
  controls.enableDamping = true;
  new ResizeObserver(() => {
    const {clientWidth: width, clientHeight: height} = viewport;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(17)) / Math.min(1, camera.aspect)));
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  }).observe(viewport);
  const draw = () => {
    controls.update();
    renderer.render(scene, camera);
  };
  const syncPreview = () => renderer.setAnimationLoop($('#studio-photo').hidden || document.hidden ? null : draw);
  $('#studio').addEventListener('studiomodechange', syncPreview);
  document.addEventListener('visibilitychange', syncPreview);
  syncPreview();
  renderer.domElement.addEventListener('webglcontextlost', updatePreviewState);
  renderer.domElement.addEventListener('webglcontextrestored', updatePreviewState);
} catch {
  renderer?.dispose();
  renderer = null;
  viewport.replaceChildren();
}

function updatePreviewState() {
  const hasContent = mode === 'asset' ? Boolean(asset) : Boolean(layout);
  const canRender = renderer && !renderer.getContext().isContextLost();
  previewStage.classList.toggle('has-preview', Boolean(hasContent && canRender));
  if (hasContent && !canRender) {
    $('#preview-status').textContent = '3D rendering is unavailable in this browser.';
  } else if ($('#preview-status').textContent === '3D rendering is unavailable in this browser.') {
    $('#preview-status').textContent = '';
  }
}

function block(w, h, d, x, y, z, material, rotation = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.x = rotation;
  parcel.add(mesh);
}

function cylinder(radius, height, x, y, z, material) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 32), material);
  mesh.position.set(x, y, z);
  parcel.add(mesh);
}

function renderParcel() {
  updatePreviewState();
  for (const object of parcel.children) {
    // Imported product instances share their geometry and textures with the model-only view.
    object.geometry?.dispose();
    if (object.material?.userData?.product) object.material.dispose();
  }
  parcel.clear();
  if (asset) asset.visible = mode === 'asset';
  if (!layout || mode === 'asset') return;
  const { carton, positions, pieces } = layout;
  const { width: w, depth: d, height: h } = carton;
  const frontHeight = mode === 'outer' ? h : Math.min(h * .35, 7);
  block(w, .8, d, 0, 0, 0, cardboard);
  block(w, h, .8, 0, h / 2, -d / 2, cardboard);
  block(w, frontHeight, .8, 0, frontHeight / 2, d / 2, cardboard);
  const sideHeight = mode === 'outer' ? h : frontHeight + 2;
  for (const side of [-1, 1]) {
    block(.8, sideHeight, d, side * w / 2, sideHeight / 2, 0, cardboard);
  }
  if (mode === 'outer') {
    block(w, .8, d, 0, h, 0, cardboard);
    block(3, .12, d, 0, h + .45, 0, divider);
    return;
  }
  block(w, .7, 9, 0, h + 3, -d / 2 - 3, cardboard, .92);
  block(w, .7, 7, 0, frontHeight + 1.8, d / 2 + 2.8, cardboard, -.55);
  const modelCutaway = positions.some(({item}) => item.fromPhoto) && Boolean(asset);
  for (const placement of positions) {
    const {item, cradle, x, z} = placement;
    const base = carton.padding + (cradle?.clearance ?? 0);
    if (cradle) drawCradle(parcel, placement, carton.padding, {frame:frameMaterial, collar:bandMaterial, strap:strapMaterial});
    if (item.fromPhoto) {
      if (!asset || !assetSize || Math.min(assetSize.x, assetSize.y, assetSize.z) <= 0) continue;
      const scale = Math.min(item.width / assetSize.x, item.height / assetSize.y, item.depth / assetSize.z);
      const instance = asset.children[0].clone();
      const placement = new THREE.Group();
      placement.add(instance);
      placement.scale.setScalar(scale);
      placement.position.set(x, base + assetSize.y * scale / 2, z);
      parcel.add(placement);
      continue;
    }
    const material = new THREE.MeshStandardMaterial({ color: item.color });
    material.userData.product = true;
    if (item.visual === 'block' || item.width !== item.depth) {
      block(item.width, item.height, item.depth, x, base + item.height / 2, z, material);
      continue;
    }
    const radius = item.width / 2;
    const jar = item.visual === 'jar';
    const cap = item.height * (jar ? .09 : .05);
    cylinder(radius, item.height - cap, x, base + (item.height - cap) / 2, z, material);
    if (jar) cylinder(radius, item.height * .22, x, base + item.height * .48, z, label);
    cylinder(radius * (jar ? .69 : 1), cap, x, base + item.height - cap / 2, z, jar ? gold : label);
  }
  const showFill = $('#fill-view').getAttribute('aria-pressed') === 'true';
  for (const piece of pieces) {
    if (!showFill && (piece.kind === 'Top pad' || piece.kind === 'Height filler')) continue;
    const shownHeight = showFill || piece.kind === 'Base pad' ? piece.h : Math.min(piece.h, 4);
    const isFiller = piece.kind.includes('filler');
    const translucent = modelCutaway && showFill && piece.kind !== 'Base pad';
    block(piece.w, shownHeight, piece.d, piece.x + piece.w / 2 - w / 2,
      piece.y + shownHeight / 2, piece.z + piece.d / 2 - d / 2,
      translucent ? (isFiller ? transparentFiller : transparentPad) : (isFiller ? filler : divider));
  }
}

function buildPackingPlan(carton, rows) {
  const {width, height, depth, padding} = carton;
  const usableHeight = height - 2 * padding;
  const pieces = [];
  const positions = [];
  function piece(kind, x, y, z, w, h, d) {
    if (Math.min(w, h, d) >= .05) pieces.push({kind, x, y, z, w, h, d});
  }
  piece('Base pad', 0, 0, 0, width, padding, depth);
  piece('Top pad', 0, height - padding, 0, width, padding, depth);
  piece('Wall liner', 0, padding, 0, width, usableHeight, padding);
  let z = padding;
  for (const row of rows) {
    const rowDepth = Math.max(...row.map(item => item.depth));
    let x = padding;
    piece('Wall liner', 0, padding, z, padding, usableHeight, rowDepth);
    for (const [index, item] of row.entries()) {
      positions.push({item: item.product ?? item, cradle: item.cradle, x: x + item.width / 2 - width / 2,
        z: z + item.depth / 2 - depth / 2});
      piece('Height filler', x, padding + item.height, z, item.width, usableHeight - item.height, item.depth);
      piece('Side filler', x, padding, z + item.depth, item.width, usableHeight, rowDepth - item.depth);
      x += item.width;
      piece(index === row.length - 1 ? 'Wall liner' : 'Divider', x, padding, z, padding, usableHeight, rowDepth);
      x += padding;
    }
    piece('End filler', x, padding, z, width - x, usableHeight, rowDepth);
    z += rowDepth;
    piece(row === rows.at(-1) ? 'Wall liner' : 'Divider', 0, padding, z, width, usableHeight, padding);
    z += padding;
  }
  piece('End filler', 0, padding, z, width, usableHeight, depth - z);
  return {carton, positions, pieces};
}

function updatePackingPlan() {
  $('#packing-plan').hidden = !layout;
  $('#cut-list').replaceChildren();
  if (!layout) return;
  const inserts = layout.positions.filter(({cradle}) => cradle);
  $('#packing-title').textContent = inserts.length ? 'Suspension cradles and cushioning' : 'Cushioning and void fill';
  const cradleSummary = $('#cradle-summary');
  cradleSummary.hidden = inserts.length === 0;
  cradleSummary.textContent = inserts.length
    ? inserts.length + (inserts.length === 1 ? ' cradle' : ' cradles') +
      ' · per item: 1 frame, 2 split padded bands, 8 straps. Reserved travel: ' +
      Math.max(...inserts.map(({cradle}) => cradle.travel)) + ' cm per side. Check the contact zones on the real item before testing.'
    : '';
  const counts = new Map();
  for (const {kind, w, d, h} of layout.pieces) {
    const description = kind + ' · ' + dimensions({width: w, depth: d, height: h});
    counts.set(description, (counts.get(description) ?? 0) + 1);
  }
  for (const {item, cradle} of inserts) {
    const extra = 2 * cradle.clearance;
    const description = 'Cradle frame envelope · ' + dimensions({
      width: item.width + extra, depth: item.depth + extra, height: item.height + extra,
    });
    counts.set(description, (counts.get(description) ?? 0) + 1);
  }
  for (const [description, count] of counts) {
    const li = document.createElement('li');
    li.textContent = count + ' × ' + description;
    $('#cut-list').append(li);
  }
  $('#packing-summary').textContent = layout.carton.padding +
    (inserts.length ? ' cm for carton pads, liners and dividers outside the cradle frames. Keep the space inside each frame clear for strap movement.' :
      ' cm pads, liners and dividers where needed. Mint blocks fill gaps between pockets. Use soft wrap to support curved items inside each pocket.') +
    ' Cut list dimensions are width × depth × height.';
}

function estimate(carton, units) {
  const actual = units.reduce((weight, item) => weight + item.grams / 1000, .25);
  const volumetric = carton.width * carton.depth * carton.height / 5000;
  const billed = Math.ceil(Math.max(actual, volumetric));
  return {billed, total: 9 + 4 * billed + carton.materials};
}

function setMode(next) {
  mode = next;
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === next));
  }
  $('#scene-name').textContent = {cutaway: 'Carton cutaway', outer: 'Outer carton', asset: 'Hi3D model'}[next];
  $('#preview-status').textContent = '';
  renderParcel();
}

function showPlan({units = [], protection, referenceFits, message = '', plannedCarton} = {}) {
  layout = plannedCarton ?? null;
  $('#test-packed-item').hidden = !renderer || !layout?.positions.some(({item}) => item.fromPhoto);
  if ($('#drop-lab').open) refreshDropProduct();
  $('#order-status').textContent = message;
  const names = [...new Set(units.map(item => item.name))];
  const heading = $('#studio-photo-name');
  heading.hidden = !layout;
  heading.textContent = layout ? names.join(', ') : '';
  $('#studio-photo-start').textContent = layout ? 'Edit photo or model details' : 'Add a photo or model';
  $('#product-quote').hidden = !layout;
  const comparison = $('#box-comparison');
  comparison.hidden = !layout;
  comparison.textContent = layout ? 'Recommended inside dimensions: ' + dimensions(layout.carton) +
    ' · Reference carton: ' + dimensions(currentCarton) + (referenceFits ? '' : ' (too small for this plan)') : '';
  const knownMass = units.every(item => item.grams > 0);
  const hasCradles = layout?.positions.some(({cradle}) => cradle);
  const original = layout && !hasCradles && knownMass && referenceFits && estimate(currentCarton, units);
  const result = layout && !hasCradles && knownMass && estimate(layout.carton, units);
  $('#product-prices').hidden = !result;
  $('#before').textContent = original ? money.format(original.total) : '—';
  $('#after').textContent = result ? money.format(result.total) : '—';
  const saving = original && original.total - result.total;
  $('#saving').textContent = original && result
    ? (saving ? money.format(Math.abs(saving)) + (saving > 0 ? ' estimated saving' : ' estimated increase') : 'Same estimated cost')
    : '';
  $('#basis').textContent = result
    ? (original ? original.billed + ' kg → ' : '') + result.billed + ' kg billed · Sample KK rates + materials'
    : hasCradles ? 'A shipping estimate needs the measured cradle weight and cost.' :
      layout ? 'Enter the product weight to estimate shipping.' : 'Sample courier and material rates';
  updatePackingPlan();
  if (layout) {
    const reason = protection.names.join(', ') + (protection.heavy ? ' (including the allowance for items of 2 kg or more)' : '');
    $('#packing-summary').textContent = 'The highest protection requirement comes from ' + reason + '. ' +
      $('#packing-summary').textContent + ' The cushioning rule is an estimate to validate with physical tests.';
    if (!knownMass) $('#packing-summary').textContent += ' Weight-dependent padding will be checked when you enter the product weight.';
  }
  if (layout && controls) {
    const {width, depth, height} = layout.carton;
    const distance = Math.max(74, Math.hypot(width + 2, depth + 16, height + 8) * 1.35);
    controls.target.set(0, height * .38, 0);
    camera.position.copy(new THREE.Vector3(47, 42, 59).setLength(distance).add(controls.target));
    controls.maxDistance = Math.max(155, distance * 2);
    controls.update();
  }
  if (layout || mode !== 'asset') setMode('cutaway');
}

const productRows = $('#products');
const productForm = $('#product-form');
const profiles = new WeakMap();

function clearPlan(message = 'Generate a new packing plan after reviewing the product details.') {
  if (layout?.positions.some(({item}) => item.fromPhoto)) photoWorkflow?.rememberPlan(null);
  showPlan({message});
}

function addProduct(product = {}) {
  const row = document.createElement('fieldset');
  row.className = 'product-row';
  profiles.set(row, product);
  const legend = document.createElement('legend');
  legend.textContent = product.fromPhoto ? 'Hi3D estimate · verify the fit' :
    product.sample ? 'Sample profile · verify measurements' : 'Custom product';
  row.append(legend);
  const fields = [
    ['name', 'Product name'],
    ['count', 'Quantity', 1, 12, 1],
    ['width', 'Width (cm)', .1, 150, .1],
    ['depth', 'Depth (cm)', .1, 150, .1],
    ['height', 'Height (cm)', .1, 150, .1],
    ['grams', 'Weight (g)', 1, 20000, 1],
  ];
  for (const [key, caption, min, max, step] of fields) {
    const fieldLabel = document.createElement('label');
    const input = document.createElement('input');
    input.name = key;
    input.required = key !== 'grams' || !product.fromPhoto;
    input.value = product[key] ?? (key === 'count' ? 1 : '');
    if (min !== undefined) {
      input.type = 'number';
      input.min = min;
      input.max = max;
      input.step = step;
    } else {
      input.maxLength = 100;
    }
    fieldLabel.append(caption, input);
    row.append(fieldLabel);
  }
  const typeLabel = document.createElement('label');
  typeLabel.className = 'protection-field';
  const select = document.createElement('select');
  select.name = 'protection';
  select.required = true;
  select.add(new Option('Select protection level', ''));
  for (const [key, level] of Object.entries(protectionLevels)) select.add(new Option(level.label, key));
  select.value = product.protection ?? '';
  typeLabel.append('Fragility', select);
  row.append(typeLabel);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove-product';
  remove.textContent = 'Remove product';
  remove.addEventListener('click', () => {
    row.remove();
    clearPlan();
    $('#add-product').focus();
  });
  row.append(remove);
  productRows.append(row);
  return row;
}

function generatePlan({remember = true} = {}) {
  const products = [...productRows.children].map(row => {
    const value = name => row.elements.namedItem(name).value;
    const {visual = 'block', color = 0x617fc2, sample = false, fromPhoto = false, useCradle = false} = profiles.get(row);
    return {name: value('name').trim(), count: Number(value('count')), width: Number(value('width')),
      depth: Number(value('depth')), height: Number(value('height')), grams: Number(value('grams')),
      protection: value('protection'), visual, color, sample, fromPhoto, useCradle};
  });
  if (!products.length || products.some(item => !item.name)) {
    clearPlan('Enter a product name and its measurements to generate a plan.');
    return;
  }
  const count = products.reduce((total, item) => total + item.count, 0);
  if (count > 12) {
    clearPlan('This demo packs up to 12 units in one box.');
    return;
  }
  const units = products.flatMap(item => Array.from({length: item.count}, () => item));
  const protection = protectionFor(units);
  const envelopes = units.map(item => cradleEnvelope(item, protection.padding));
  const cradleCount = envelopes.filter(item => item.cradle).length;
  const {rows, carton, referenceFits} = optimizeRows(envelopes, protection.padding, currentCarton);
  const fallback = units.some((item, index) => item.useCradle && !envelopes[index].cradle);
  showPlan({units, protection, referenceFits, plannedCarton: buildPackingPlan(carton, rows),
    message: (products.some(item => item.sample) ? 'Sample plan · ' : '') + count +
      (count === 1 ? ' unit' : ' units') + ' packed upright in one layer.' +
      (cradleCount ? ' ' + cradleCount + ' in suspension.' : ' Padded inserts selected.') +
      (fallback ? ' Cradles need a measured weight of 100–2,000 g, a body at least 3 cm wide and deep, and at least 5 cm in height.' : '')});
  if (remember && products.some(item => item.fromPhoto)) photoWorkflow?.rememberPlan(products);
}

function loadSample(sample) {
  const products = sampleProducts(sample);
  productRows.replaceChildren();
  products.forEach(addProduct);
  generatePlan();
}

productForm.addEventListener('submit', event => {
  event.preventDefault();
  generatePlan();
});
productForm.addEventListener('input', () => {
  if (layout) clearPlan();
});
$('#add-product').addEventListener('click', () => {
  addProduct().querySelector('input').focus();
  clearPlan();
});
for (const button of document.querySelectorAll('[data-sample]')) {
  button.addEventListener('click', () => {
    loadSample(button.dataset.sample);
  });
}
for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => {
    const next = button.dataset.mode;
    if (next === 'cutaway' && asset && !layout?.positions.some(({item}) => item.fromPhoto)) {
      if (!photoWorkflow?.prepareCutaway()) {
        setMode('asset');
        $('#preview-status').textContent = 'Confirm the product name, fragility, and scale to see this model inside a carton.';
      }
      return;
    }
    setMode(next);
  });
}
$('#fill-view').addEventListener('click', event => {
  const button = event.currentTarget;
  const showFill = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(showFill));
  button.textContent = showFill ? 'Show item cutaway' : 'Show all cushioning';
  setMode('cutaway');
});

function refreshDropProduct() {
  const placement = asset && renderer && layout?.positions.find(({item}) => item.fromPhoto);
  const product = placement?.item;
  if (product === simulatedItem) return;
  simulatedItem = product;
  if (!product) {
    setDropProduct();
    return;
  }
  try {
    if (!artByModel.has(asset)) {
      artByModel.set(asset, makeProductArt(renderer, asset.children[0], Math.max(...assetSize.toArray())));
    }
    const art = artByModel.get(asset);
    if (!art) throw new Error('The model did not render.');
    setDropProduct({...product, art, padThickness: layout.carton.padding, cradle: placement.cradle});
  } catch {
    setDropProduct();
    $('#drop-product').textContent = 'Could not create 2D art for this model. Showing the sambal jar demo.';
  }
}

$('#drop-lab').addEventListener('toggle', event => {
  if (event.currentTarget.open) refreshDropProduct();
});
$('#test-packed-item').addEventListener('click', () => {
  const lab = $('#drop-lab');
  lab.open = true;
  refreshDropProduct();
  lab.scrollIntoView({block: 'start'});
});

async function loadHi3DModel(file) {
    const version = ++loadVersion;
    if (!file.name.toLowerCase().endsWith('.glb')) throw new Error('Select a Hi3D GLB file.');
    if (file.size > 100 * 1024 * 1024) throw new Error('Choose a GLB up to 100 MB.');
    const data = await file.arrayBuffer();
    if (data.byteLength < 12 || new DataView(data).getUint32(0, true) !== 0x46546c67) {
      throw new Error('Select a valid GLB export.');
    }
    const {scene: model} = await new GLTFLoader().parseAsync(data, '');
    if (version !== loadVersion) return null;
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const largest = Math.max(...size.toArray());
    if (!Number.isFinite(largest) || largest <= 0) throw new Error('This model has no visible geometry.');
    const group = new THREE.Group();
    const centered = new THREE.Group();
    centered.add(model);
    centered.position.copy(bounds.getCenter(new THREE.Vector3())).negate();
    group.add(centered);
    group.scale.setScalar(35 / largest);
    group.position.y = 7;
    if (asset) scene.remove(asset);
    asset = group;
    assetSize = size;
    scene.add(asset);
    $('#asset-mode').hidden = false;
    setMode('asset');
    return size;
}

let photoWorkflow;
showPlan({message: 'Add a product photo or Hi3D model to calculate the carton size and cushioning.'});
photoWorkflow = setupPhotoWorkflow({
  loadModel: loadHi3DModel,
  forgetModel() {
    loadVersion++;
    if (asset) {
      asset.traverse(object => {
        object.geometry?.dispose();
        for (const material of [object.material].flat().filter(Boolean)) {
          for (const map of Object.values(material).filter(value => value?.isTexture)) map.dispose();
          material.dispose();
        }
      });
      scene.remove(asset);
      asset = null;
      assetSize = null;
    }
    $('#asset-mode').hidden = true;
    if (mode === 'asset') setMode('cutaway');
  },
  clearPhotoPlan() {
    const stale = [...productRows.children].filter(row => profiles.get(row)?.fromPhoto);
    if (!stale.length) return;
    stale.forEach(row => row.remove());
    clearPlan('Analyze the current photo and model to update the packing plan.');
  },
  analyzeProduct(product) {
    productRows.replaceChildren();
    addProduct({...product, fromPhoto: true, count: 1});
    generatePlan();
  },
  restorePlan(products) {
    if (!Array.isArray(products) || !products.some(product => product.fromPhoto)) return false;
    productRows.replaceChildren();
    products.forEach(product => addProduct({...product, grams: product.grams || ''}));
    if (!productForm.checkValidity()) return false;
    generatePlan({remember: false});
    return mode === 'cutaway' && Boolean(layout?.positions.some(({item}) => item.fromPhoto));
  },
});

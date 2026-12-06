import {countries, sampleProduct, sampleOrders, rowsForOrders, defaultProfiles, normalize,
  parseOrders, analyse, totals, business, designFor, designKey, costOrder} from './batch-engine.js';
import {createPackingStudio, prepareModel} from './batch-studio.js';
import {readCutaway, readBatchModel, saveBatchModel} from './cutaway-cache.js';
import {setupBatchModelDialog} from './batch-model-setup.js';
import {fitsCradle} from './suspension-cradle.js';
import {fillQuantityOptions} from './studio-quantity.js';

const $ = id => document.getElementById(id);
fillQuantityOptions($('studio-qty'));
const field = (id, name) => $(id).elements.namedItem(name);
const workbook = window.XLSX;
const storageKey = 'packsafe-batch-v1';
const myr = new Intl.NumberFormat('en-MY', {style: 'currency', currency: 'MYR'});
const number = new Intl.NumberFormat('en-MY', {maximumFractionDigits: 2});
const money = value => myr.format(value);
const count = value => number.format(value);
const dimensions = box => [box.width,box.depth,box.height].map(count).join(' × ') + ' cm';

const reportDefaults = {monthly: 100, subscription: 29, beforeMinutes: 8, afterMinutes: 5, setupBefore: 30, setupAfter: 45, hours: 120, days: 22};
const marketDefaults = {origin: 'Malaysia', product: sampleProduct.name, qty: 10, revenue: 150, declared: 150, packaging: '', hs: '', terms: 'DAP', mode: 'weight'};
const freshState = () => ({
  catalogue: [{...sampleProduct}], rows: rowsForOrders(sampleOrders()), filename: '100-order demo',
  designs: {}, profiles: {}, market: {...marketDefaults}, report: {...reportDefaults}, verified: {},
});
function loadState() {
  const defaults = freshState();
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!Array.isArray(saved?.catalogue) || !saved.catalogue.length || !Array.isArray(saved.rows)) return defaults;
    return {...defaults, ...saved, market: {...defaults.market,...saved.market}, report: {...defaults.report,...saved.report}};
  } catch {
    return defaults;
  }
}

let state = loadState();
let parsed, plan, aggregate, marketRows, reportNumbers;
let studioData;
let templateParam = new URL(location.href).searchParams.get('template');
let studioFocus = templateParam;
let scopeExample = false;
let previewQty;
let open = true;
let exploded = false;
let removed = new Set();
let reviewRequest;
let importRequest = 0;
let studio;
const models = new Map();
const oauthTargetKey = 'packsafe-batch-model-return';
const batchModelDialog = $('studio-model-dialog');
const openModelDialog = setupBatchModelDialog({
  dialog:batchModelDialog,mount:$('studio-model-host'),source:$('studio-model-template').content.firstElementChild,
  async readConfirmed(name) {
    return models.get(name)?.file ?? await readBatchModel(name).catch(() => null) ?? await findModelFile(name);
  },
  applyProduct:applyBatchProduct,
  rememberTarget() {
    try {sessionStorage.setItem(oauthTargetKey,studioFocus);}
    catch {}
  },
});

function saveState() {
  try {localStorage.setItem(storageKey, JSON.stringify(state));}
  catch {$('batch-import-status').textContent += ' This browser could not save the batch for the next visit.';}
}

function node(tag, value, attrs = {}) {
  const element = document.createElement(tag);
  for (const [key,val] of Object.entries(attrs)) element.setAttribute(key,val);
  if (value instanceof Node) element.append(value);
  else if (value !== null && value !== undefined) element.textContent = String(value);
  return element;
}

function table(host, caption, columns, rows) {
  const element = node('table');
  const tr = node('tr');
  columns.forEach(value => tr.append(node('th',value,{scope:'col'})));
  const head = node('thead');
  head.append(tr);
  const body = node('tbody');
  for (const row of rows) {
    const line = node('tr');
    row.forEach((value,i) => line.append(node(i === 0 ? 'th' : 'td',value,i === 0 ? {scope:'row'} : {})));
    body.append(line);
  }
  if (caption) element.append(node('caption',caption));
  element.append(head,body);
  host.replaceChildren(element);
}

function options(select, values, preferred = select.value) {
  const items = values.map(value => Array.isArray(value) ? value : [value,value]);
  select.replaceChildren(...items.map(([key,label]) => node('option',label,{value:key})));
  if (items.some(([key]) => key === preferred)) select.value = preferred;
}

function setForm(id, values) {
  for (const [key,value] of Object.entries(values)) {
    const input = field(id,key);
    if (input) input.value = value ?? '';
  }
}

function writeFile(name, sheets) {
  if (!workbook) {
    $('batch-import-status').textContent = 'The Excel reader did not load. Refresh and try again.';
    return;
  }
  const file = workbook.utils.book_new();
  for (const [name,rows] of sheets) {
    const sheet = workbook.utils.aoa_to_sheet(rows);
    sheet['!cols'] = rows[0].map(header => ({wch: Math.max(16,String(header).length + 2)}));
    workbook.utils.book_append_sheet(file,sheet,name);
  }
  workbook.writeFile(file,name,{compression:true});
}

function templateUrl(key) {
  const url = new URL(location.href);
  if (key) url.searchParams.set('template',key);
  else url.searchParams.delete('template');
  url.hash = 'studio';
  return url.href;
}

function matchTemplate(key) {
  if (!key) return;
  try {
    const [name,qty] = JSON.parse(key);
    return plan.groups.find(group => group.product.name === name && group.qty === qty);
  } catch {
    return undefined;
  }
}

function openGroup(key) {
  scopeExample = false;
  studioFocus = key;
  templateParam = key;
  resetPreview();
  history.pushState({},'',templateUrl(key));
  renderStudio();
  $('studio').scrollIntoView();
}

function resetPreview() {
  previewQty = undefined;
  open = true;
  exploded = false;
  removed.clear();
  $('studio-view').value = 'after';
  $('studio-box-status').textContent = '';
}

function renderBatch() {
  const {origin,terms} = state.market;
  parsed = parseOrders(state.rows,state.catalogue,origin);
  plan = analyse(parsed.orders,state.catalogue,profiles(),terms,state.designs);
  aggregate = totals(plan.details);
  if (!plan.groups.some(group => group.key === studioFocus)) {
    studioFocus = (matchTemplate(studioFocus) ?? plan.groups.find(group => group.qty === 4) ?? plan.groups[0])?.key;
  }
  $('batch-import-status').textContent = state.filename + ' · ' + count(aggregate.orders) +
    ' valid ' + (aggregate.orders === 1 ? 'order' : 'orders') +
    (parsed.issues.length ? ' · ' + count(parsed.issues.length) + (parsed.issues.length === 1 ? ' row' : ' rows') + ' to review' : '');
  $('batch-issues').hidden = !parsed.issues.length;
  $('batch-issue-list').replaceChildren(...parsed.issues.slice(0,50).map(issue =>
    node('li', issue.row + (issue.id ? ' · ' + issue.id : '') + ' — ' + issue.message)));
  if (parsed.issues.length > 50) $('batch-issue-list').append(node('li','The exported Validation sheet includes all flagged rows.'));
  table($('batch-groups'),'Reusable packing templates',['Template','Product','Units per carton','Orders','Destinations','Fitted carton'],
    plan.groups.map(group => {
      const link = node('a',group.id,{href:templateUrl(group.key)});
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openGroup(group.key);
      });
      return [link, group.product.name, count(group.qty), count(group.orders.length),
        [...new Set(group.orders.map(order => order.destination))].join(', '), dimensions(group.design.after)];
    }));
  $('batch-tiles').replaceChildren(...[
    ['Valid orders',count(aggregate.orders)],['Items to pack',count(aggregate.units)],
    ['Reusable templates',count(plan.groups.length)],
  ].map(([label,value]) => {
    const tile = node('article');
    tile.append(node('span',label),node('strong',value));
    return tile;
  }));
  renderStudio();
}

function renderCatalogue(choice = $('catalogue-product').value) {
  const names = state.catalogue.map(product => product.name);
  options($('catalogue-product'),[['','Add new product'],...names],choice);
  const product = state.catalogue.find(item => item.name === $('catalogue-product').value);
  setForm('batch-catalogue-form',product ?? {name:'',width:'',depth:'',height:'',weight:'',unitCost:'',fragility:'glass',packing:''});
  const pick = field('market-inputs','product');
  options(pick,names,state.market.product);
  state.market.product = pick.value;
}

function profiles() {
  const origin = state.market.origin;
  return {...defaultProfiles(origin),...state.profiles[origin]};
}

function studioSelection() {
  const group = plan.groups.find(item => item.key === studioFocus);
  if (scopeExample) {
    const study = {product:sampleProduct, qty:4, orders:[{destination:'Singapore',revenue:60}]};
    return {...study, design:designFor(study.product,4)};
  }
  return group;
}

function showScene(reset = false) {
  $('studio-flaps').setAttribute('aria-pressed',String(open));
  $('studio-flaps').textContent = open ? 'Open flaps' : 'Closed flaps';
  $('studio-layers').setAttribute('aria-pressed',String(exploded));
  if (!studioData || !studio) return;
  const model = models.get(studioData.product.name)?.asset;
  studio.show({...studioData, view:$('studio-view').value, open, exploded, removed},model,reset);
}

function describeModel(message) {
  const text = $('studio-asset-status');
  const model = models.get(studioData?.product.name);
  const view = studio?.interactive ? 'Drag to rotate. Scroll to zoom.' : 'Isometric diagram available here. A WebGL browser enables the rotatable view.';
  const source = model?.asset ? 'Using the saved Hi3D model for this product.' : 'Illustrative preview. Set up a product photo or import a Hi3D model.';
  text.textContent = [message || source,view].join(' ');
}

function renderStudioPreview() {
  if (!studioData) return;
  studio ??= createPackingStudio($('studio-canvas'));
  const {name} = studioData.product;
  if (!models.has(name)) void loadStoredModel(name);
  showScene(true);
  updateModelControls();
  describeModel();
}

function renderBatchProduct() {
  const summary = $('studio-batch-summary');
  const materials = $('studio-cutting');
  materials.hidden = !studioData;
  if (!studioData) {
    summary.replaceChildren(node('p','Import an order spreadsheet to create packing templates.'));
    return;
  }
  const {product, qty, design} = studioData;
  const reference = $('studio-view').value === 'before';
  const carton = reference ? design.before : design.after;
  const quoteNeeded = design.needsCradleQuote && !reference;
  const rows = node('dl');
  const facts = [
    ['Items in carton',count(qty)],
    ['Inside carton',dimensions(carton)],
    ['Item dimensions',dimensions(product)],
    ['Packed weight',count(product.weight * qty + carton.tare) + ' kg estimated' + (quoteNeeded ? ', excluding the cradles' : '')],
    ['Cushioning', reference ? 'Reference carton'
      : design.cradle ? 'One suspension cradle per item · ' + count(design.cradle.travel) + ' cm of travel per side'
      : count(design.sleeve) + ' cm sleeves' + (qty > 1 ? ' and dividers' : '') + ', with edge and base padding'],
  ];
  for (const [label,value] of facts) {
    const fact = node('div');
    fact.append(node('dt',label),node('dd',value));
    rows.append(fact);
  }
  summary.replaceChildren(node('p',product.name,{class:'studio-product-name'}),rows);
  $('studio-cut-list').replaceChildren(...[
    '1 carton · ' + dimensions(design.after) + ' inside',
    design.cradle ? qty + ' cradle frames · ' + dimensions(design.slot) + ' each' : qty + ' protective sleeves',
    ...(design.cradle ? [2 * qty + ' split padded collars', 8 * qty + ' suspension straps'] : []),
    ...(qty > 1 ? ['1 divider set'] : []),
    'Base and lid pads plus side fill as needed',
  ].map(value => node('li',value)));
}

async function findModelFile(name) {
  const entry = await readCutaway().catch(() => null);
  const storedName = normalize(entry?.plan?.name);
  const chiliMatch = name === sampleProduct.name && /(?:lifesoscili|lifesoschili|lifechili|lifechilli)/.test(storedName);
  if (storedName && (storedName === normalize(name) || chiliMatch)) return entry.file;
  if (name !== sampleProduct.name) return null;
  const response = await fetch('./assets/life-sos-cili.glb');
  return response.ok ? await response.blob() : null;
}

async function loadStoredModel(name) {
  const record = {};
  models.set(name, record);
  try {
    let file = await readBatchModel(name).catch(() => null);
    if (!(file instanceof Blob)) file = await findModelFile(name);
    if (!(file instanceof Blob)) return;
    record.file = file;
    record.asset = await prepareModel(file);
    if (studioData?.product.name === name && models.get(name) === record) {
      updateModelControls();
      showScene();
      describeModel();
    }
  } catch {
    if (studioData?.product.name === name && models.get(name) === record) describeModel('The saved model could not be opened. Attach its original GLB.');
  }
}

function updateModelControls() {
  const view = $('studio-view');
  const available = Boolean(studio?.interactive && models.get(studioData?.product.name)?.asset);
  view.options.namedItem('studio-model-view').disabled = !available;
  if (!available && view.value === 'asset') view.value = 'after';
  const carton = view.value !== 'asset';
  for (const id of ['studio-flaps','studio-layers']) $(id).disabled = !studioData || !carton;
  $('studio-items').hidden = !carton;
}

function productFitsCradle(product) {
  return fitsCradle({...product,grams:product.weight * 1000});
}

function updateCradleCartonEstimates(product, clearQuote) {
  for (let qty = 1; qty <= 12; qty++) {
    const carton = state.designs[designKey(product,qty)]?.carton;
    if (!carton) continue;
    carton.forCradle ??= Boolean(carton.includesCradle || (product.useCradle && productFitsCradle(product)));
    if (clearQuote) delete carton.includesCradle;
  }
}

function applyBatchProduct(details,file,asset,draftId) {
  const catalogued = state.catalogue.find(item => item.name === details.name);
  if (!catalogued) return false;
  const {name,width,depth,height,grams,protection} = details;
  const updated = {...catalogued,width,depth,height,fragility:{standard:'sturdy',fragile:'glass',delicate:'delicate'}[protection],
    weight:grams ? grams / 1000 : catalogued.weight, modelReviewed:true};
  const selected = studioSelection();
  if (['width','depth','height','fragility','weight','modelReviewed'].some(key => catalogued[key] !== updated[key])) {
    updateCradleCartonEstimates(catalogued,true);
  }
  state.catalogue = state.catalogue.map(item => item === catalogued ? updated : item);
  const record = {asset,file};
  models.set(name,record);
  if (selected?.product.name === name) {
    studioFocus = JSON.stringify([name,selected.qty,updated.fragility,updated.packing]);
    const url = new URL(location.href);
    if (templateParam) {
      url.searchParams.set('template',studioFocus);
      history.replaceState(history.state,'',url);
      templateParam = studioFocus;
    }
    $('studio-view').value = 'after';
  }
  renderCatalogue();
  applyState();
  $('studio-product-status').textContent = 'Model and packing settings applied to every template for ' + name + '.';
  void saveBatchModel(name,file,draftId).catch(() => {
    if (models.get(name) === record && studioData?.product.name === name) {
      $('studio-product-status').textContent = 'Templates updated. This browser could only keep the model for this session.';
    }
  });
  return true;
}

function renderItems(qty) {
  $('studio-items').replaceChildren(...Array.from({length:qty}, (_,i) => {
    const button = node('button','Item ' + (i + 1),{type:'button','aria-pressed':String(!removed.has(i)),
      'aria-label': (removed.has(i) ? 'Return item ' : 'Remove item ') + (i + 1)});
    button.addEventListener('click', () => {
      if (removed.has(i)) removed.delete(i);
      else removed.add(i);
      const active = !removed.has(i);
      button.setAttribute('aria-pressed',String(active));
      button.setAttribute('aria-label',(active ? 'Remove item ' : 'Return item ') + (i + 1));
      showScene();
    });
    return button;
  }));
}

function renderStudio() {
  options($('studio-template'),plan.groups.map(group => [group.key,group.product.name + ' · ' + group.qty + ' units']),studioFocus);
  if (scopeExample) {
    $('studio-template').prepend(node('option','Scope example · 4 bottles',{value:'case'}));
    $('studio-template').value = 'case';
  }
  const group = studioSelection();
  $('studio-cradle-choice').hidden = !group || scopeExample;
  const canUseCradle = group && productFitsCradle(group.product);
  $('studio-use-cradle').disabled = scopeExample || !canUseCradle;
  $('studio-use-cradle').checked = Boolean(canUseCradle && group.product.useCradle);
  $('studio-cradle-note').textContent = canUseCradle
    ? 'Applies to all templates for this product. Check that two sturdy bands fit around the body, clear of handles, lids and delicate parts.'
    : 'Requires an item weighing 100–2,000 g and measuring at least 3 × 3 × 5 cm (width × depth × height).';
  for (const id of ['studio-template','studio-view','studio-destination','studio-qty','studio-arrange','studio-reset','studio-flaps','studio-layers','studio-image','studio-model-setup']) {
    $(id).disabled = !group || (scopeExample && ['studio-qty','studio-arrange','studio-reset','studio-destination'].includes(id));
  }
  $('studio-model-setup').disabled ||= scopeExample;
  if (studioData?.product.name !== group?.product.name) {
    $('studio-product-status').textContent = '';
  }
  for (const element of $('studio-box-form').elements) element.disabled = !group || scopeExample;
  $('studio-link').href = templateUrl(studioFocus);
  $('studio-link').hidden = !group || scopeExample;
  studioData = null;
  if (!group) {
    $('studio-qty').selectedIndex = -1;
    $('studio-qty-hint').textContent = '';
    $('studio-items').replaceChildren();
    $('studio-asset-status').textContent = 'Upload valid orders to open a packing template.';
    studio?.show(null);
    renderBatchProduct();
    renderAnalysis();
    return;
  }
  const qty = previewQty ?? group.qty;
  const key = designKey(group.product,qty);
  const saved = scopeExample ? null : state.designs[key];
  const design = designFor(group.product,qty,saved);
  const cradleField = field('studio-box-form','includesCradle');
  $('studio-include-cradle').hidden = !design.cradle;
  cradleField.checked = Boolean(design.cradle && !design.needsCradleQuote);
  cradleField.disabled = !design.cradle || scopeExample;
  $('studio-arrange').value = saved?.arrangement ?? 'compact';
  $('studio-qty').value = qty;
  $('studio-qty-hint').textContent = scopeExample ? '' : qty === group.qty
    ? 'Template quantity. Choose a different count to preview the carton.'
    : 'Previewing ' + qty + (qty === 1 ? ' item.' : ' items.') + ' Imported orders use ' + group.qty + ' per carton.';
  const available = scopeExample ? ['Singapore'] : Object.keys(profiles());
  const preferred = group.orders[0].destination;
  const select = $('studio-destination');
  const destination = available.includes(select.value) && select.dataset.selection === (scopeExample ? 'case' : group.key)
    ? select.value : preferred;
  select.dataset.selection = scopeExample ? 'case' : group.key;
  options(select,available,destination);
  setForm('studio-box-form',design.after);
  studioData = {qty,key,product:group.product,design};
  renderItems(qty);
  updateModelControls();
  renderBatchProduct();
  renderStudioPreview();
  renderAnalysis();
}

function packingComparison(group = studioSelection()) {
  if (!group || !studioData) return;
  const destination = $('studio-destination').value;
  const {qty, product, design} = studioData;
  const profile = scopeExample ? {...defaultProfiles('Malaysia').Singapore,fee:0} : profiles()[destination];
  const config = {order:{qty,revenue:group.orders.find(order => order.destination === destination)?.revenue ?? group.orders[0].revenue},
    product,profile,terms:state.market.terms};
  const before = costOrder({...config, box:design.before});
  const after = costOrder({...config, box:design.after});
  const volume = (before.volume - after.volume) / before.volume * 100;
  return {destination, qty, design, before, after, volume,
    costBefore:before.amount + before.packaging, costAfter:after.amount + after.packaging};
}

const rateFields = [
  ['rate','RM / kg',0,.01,100000],['flat','Flat quote (RM)',0,.01,100000],
  ['divisor','Volume divisor',1,1,100000],['increment','Weight step (kg)',.01,.01,100],
  ['duty','Duty %',0,.01,1000],['tax','VAT / GST %',0,.01,1000],['fee','Other fees (RM)',0,.01,100000],
];

function renderRates() {
  table($('market-profile-fields'),state.market.origin + ' export profiles',['Destination',...rateFields.map(item => item[1])],
    Object.entries(profiles()).map(([country,profile]) => [country,...rateFields.map(([key,label,min,step,max]) =>
      node('input',null,{type:'number',min,max,step,required:'',value:profile[key],name:country + ':' + key,'aria-label':country + ' ' + label}))]));
}

function marketFlagKey(destination) {
  const {origin,hs,terms} = state.market;
  return JSON.stringify([origin,destination,hs,terms]);
}

function marketScenario() {
  return scopeExample ? {...marketDefaults,packaging:8,mode:'quote'} : state.market;
}

function renderMarket() {
  const values = marketScenario();
  const {origin,qty,revenue,declared,packaging,terms,mode} = values;
  const product = scopeExample ? sampleProduct : state.catalogue.find(item => item.name === values.product) ?? state.catalogue[0];
  const design = designFor(product,qty,scopeExample ? null : state.designs[designKey(product,qty)]);
  const box = {...design.after};
  if (packaging !== '') box.materials = packaging;
  const destinations = $('market-check-destination');
  options(destinations,Object.keys(profiles()));
  for (const id of ['market-check-destination','market-origin-check','market-document-check']) $(id).disabled = scopeExample;
  marketRows = Object.entries(scopeExample ? defaultProfiles(origin) : profiles()).map(([destination,profile]) => ({
    destination,
    needsCradleQuote:design.needsCradleQuote,
    verification: scopeExample ? null : state.verified[marketFlagKey(destination)],
    ...costOrder({order:{qty,revenue},product,box,profile,terms,quote:mode === 'quote',declared}),
  })).sort((a,b) => b.contribution - a.contribution);
  updateMarketChecks();
}

function updateMarketChecks() {
  const checks = scopeExample ? {} : state.verified[marketFlagKey($('market-check-destination').value)] ?? {};
  $('market-origin-check').checked = Boolean(checks.origin);
  $('market-document-check').checked = Boolean(checks.documents);
}

function verificationLabel(verification) {
  const completed = Number(Boolean(verification?.origin)) + Number(Boolean(verification?.documents));
  if (completed === 2) return 'Origin and documents marked checked';
  return completed ? '1 of 2 import checks marked complete' : 'Verify origin and documents';
}

function materialRows() {
  return plan.groups.map(group => {
    const cartons = group.orders.length;
    const units = cartons * group.qty;
    return [group.id,group.product.name,cartons,group.design.cradle ? 0 : units,
      group.qty > 1 ? cartons : 0,group.design.cradle ? units : 0];
  });
}

function reportData() {
  if (!scopeExample) return aggregate;
  const {before, after} = designFor(sampleProduct,4);
  const input = {order:{qty:4,revenue:100},product:sampleProduct,profile:{...defaultProfiles('Malaysia').Singapore,fee:0},terms:'DAP'};
  return totals([{order:input.order,before:costOrder({...input,box:before}),after:costOrder({...input,box:after})}]);
}

function renderAnalysis() {
  invalidateReview();
  renderMarket();
  const inputs = scopeExample ? reportDefaults : state.report;
  const businessSource = reportData();
  reportNumbers = business(businessSource,inputs);
  const packing = packingComparison();
  const [best, next] = marketRows;
  const market = marketScenario();
  const quantities = materialRows().reduce(([boxes,sleeves,dividers,cradles], row) =>
    [boxes + row[2],sleeves + row[3],dividers + row[4],cradles + row[5]], [0,0,0,0]);
  const missingCradleCosts = !scopeExample && plan.groups.some(group => group.design.needsCradleQuote);
  const studyHasUnpricedCradles = missingCradleCosts || packing?.design.needsCradleQuote || best.needsCradleQuote;
  $('analysis-cradle-note').hidden = !studyHasUnpricedCradles;
  const monthlyChange = reportNumbers.gain;
  const {breakEven,monthlyAfter} = reportNumbers;
  const monthlyImpact = money(Math.abs(monthlyChange)) +
    (monthlyChange < 0 ? ' less per month' : monthlyChange > 0 ? ' more per month' : ' change per month');
  const businessNote = [
    money(reportNumbers.monthlyBefore) + ' → ' + money(monthlyAfter) + ' monthly contribution, including the software fee',
    count(inputs.monthly) + ' orders/month',
    breakEven === null ? 'Savings do not cover a subscription at these costs'
      : breakEven === 0 ? 'No subscription fee to cover'
      : count(breakEven) + (breakEven === 1 ? ' order/month' : ' orders/month') + ' to cover the subscription from savings',
  ];
  if (aggregate.orders) {
    businessNote.push('Batch materials: ' + count(quantities[0]) + ' cartons, ' + count(quantities[1]) + ' sleeves, ' + count(quantities[2]) + ' divider sets');
    if (quantities[3]) businessNote.push(count(quantities[3]) + ' suspension cradles');
  }
  $('analysis-comparison').replaceChildren(...[
    ['Packing', packing ? money(packing.costBefore) + ' → ' + money(packing.costAfter) + ' per parcel' : 'Upload valid orders for a carton comparison',
      packing ? [
        packing.qty + ' × ' + studioData.product.name + ' to ' + packing.destination,
        dimensions(packing.design.after) + ' fitted carton',
        count(Math.abs(packing.volume)) + (packing.volume < 0 ? '% more volume' : '% less volume'),
        count(packing.before.billable) + ' → ' + count(packing.after.billable) + ' kg billable',
        ...(packing.design.needsCradleQuote ? ['Cradle costs and weight pending'] : []),
      ].join(' · ') : 'The comparison includes materials and freight.'],
    ['ASEAN market',best.destination + ' leads at ' + money(best.contribution) + ' per order',
      market.qty + ' × ' + market.product + ' from ' + market.origin + ' · ' +
      (next ? 'Next: ' + next.destination + ' at ' + money(next.contribution) + ' · ' : '') + verificationLabel(best.verification)],
    ['Business impact', businessSource.orders
      ? monthlyAfter < 0 ? money(-monthlyAfter) + ' projected monthly loss' : monthlyImpact
      : 'Upload valid orders for a business projection',
      businessSource.orders ? (monthlyAfter < 0 ? [monthlyImpact,...businessNote] : businessNote).join(' · ')
        : 'The projection uses the batch mix and your subscription and labour assumptions.'],
  ].map(([label,value,detail]) => {
    const row = node('div');
    const content = node('dd');
    content.append(node('strong',value),node('span',detail));
    row.append(node('dt',label),content);
    return row;
  }));
  $('analysis-example').textContent = scopeExample ? 'Return to my batch' : 'Load scope examples';
  $('analysis-scenario').hidden = !scopeExample;
  $('batch-review').disabled = !packing;
  $('batch-review-status').textContent = packing
    ? 'Run AI analysis for a prioritized next step based on these estimates.'
    : 'Add a valid order or load the scope examples to run AI analysis.';
}

function invalidateReview() {
  reviewRequest?.abort();
  reviewRequest = undefined;
  $('batch-review-list').hidden = true;
  $('batch-review-list').replaceChildren();
}

function applyState() {
  renderBatch();
  saveState();
}

function exportBatch() {
  const orders = plan.details.map(({order,template,before,after}) => [
    order.id,order.product,order.qty,order.destination,order.revenue,template,
    before.actual,after.actual,before.volume,after.volume,before.volumetric,after.volumetric,before.billable,after.billable,
    before.amount,after.amount,before.packaging,after.packaging,after.sellerTax,after.fee,before.total,after.total,before.contribution,after.contribution,
  ]);
  const markets = marketRows.map(row => [row.destination,row.amount,row.billable,row.packaging,row.fee,row.duty,row.tax,row.landed,row.contribution,
    Boolean(row.verification?.origin), Boolean(row.verification?.documents)]);
  const templateRows = plan.groups.map(group => [group.id,group.product.name,group.qty,group.design.rows.join(' / '),dimensions(group.design.before),dimensions(group.design.after),group.design.sleeve,group.design.padding,
    group.design.after.tare,group.design.after.materials,
    group.design.cradle ? group.design.needsCradleQuote ? 'Suspension, cost and weight pending' : 'Suspension' : 'Sleeves']);
  const businessRows = [...Object.entries(reportNumbers),
    ...['beforeVolume','afterVolume','beforeWeight','afterWeight','beforeBilled','afterBilled',
      'beforeFreight','afterFreight','beforePackaging','afterPackaging'].map(key => [key,aggregate[key]])];
  const marketAssumptions = marketScenario();
  const packing = packingComparison();
  const assumptions = [['Batch origin',state.market.origin],['Batch terms',state.market.terms],...Object.entries(marketAssumptions),
    ['Market comparison',scopeExample ? 'Scope example' : 'Current settings'],
    ['Budget projection',scopeExample ? 'Scope example' : 'Batch mix'],['Rates and protection','Illustrative; verify before shipping'],
    ...(packing?.design.needsCradleQuote || marketRows.some(row => row.needsCradleQuote) ||
      plan.groups.some(group => group.design.needsCradleQuote) ? [['Cradle estimates','Missing cradle cost or weight is excluded from the affected templates or projections']] : []),
    ...Object.entries(scopeExample ? reportDefaults : state.report)];
  writeFile('PackSafe-Optimized-Orders.xlsx',[
    ['Orders', [['Order ID','Product','Qty','Destination','Revenue','Template','Actual before kg','Actual after kg','Volume before cm³','Volume after cm³','Volumetric before kg','Volumetric after kg','Billed before kg','Billed after kg','Shipping before MYR','Shipping after MYR','Packaging before MYR','Packaging after MYR','Seller taxes after MYR','Fees after MYR','Total seller costs before MYR','Total seller costs after MYR','Contribution before MYR','Contribution after MYR'],...orders]],
    ['Templates',[['Template','Product','Units','Rows','Traditional carton','Optimized carton','Sleeve cm','Clearance cm','Carton and inserts kg','Material cost MYR','Protection'],...templateRows]],
    ...(packing ? [['Selected Carton',[
      ['Metric','Traditional','Optimized'],
      ['Destination',packing.destination,packing.destination],
      ['Product',studioData.product.name,studioData.product.name],
      ['Units',packing.qty,packing.qty],
      ['Carton dimensions',dimensions(packing.design.before),dimensions(packing.design.after)],
      ...[['Carton volume cm³','volume'],['Actual packed kg','actual'],['Volumetric kg','volumetric'],
        ['Billable kg','billable'],['Freight MYR','amount'],['Packaging MYR','packaging'],['Total seller cost MYR','total']]
        .map(([label,key]) => [label,packing.before[key],packing.after[key]]),
      ['Packing and freight MYR',packing.costBefore,packing.costAfter],
    ]]] : []),
    ['Materials',[['Template','Product','Cartons','Protective sleeves','Divider sets','Suspension cradles'],...materialRows()]],
    ['Markets',[['Destination','Shipping MYR','Billed kg','Packaging MYR','Fees MYR','Duty MYR','VAT GST MYR','Landed cost MYR','Contribution MYR','ATIGA origin checked','Restrictions and documents checked'],...markets]],
    ['Business',[['Metric','Estimate'],...businessRows]],
    ['Assumptions',[['Input','Value'],...assumptions]],
    ['Rate Profiles',[['Destination',...rateFields.map(item => item[1])],...Object.entries(profiles()).map(([country,profile]) => [country,...rateFields.map(item => profile[item[0]])])]],
    ...(scopeExample ? [['Market Example Rates',[['Destination',...rateFields.map(item => item[1])],
      ...Object.entries(defaultProfiles('Malaysia')).map(([country,profile]) => [country,...rateFields.map(item => profile[item[0]])])]]] : []),
    ['Validation',[['Row','Order ID','Issue'],...parsed.issues.map(issue => [issue.row,issue.id,issue.message])]],
  ]);
}

$('batch-example').addEventListener('click', () => writeFile('PackSafe-Order-Template.xlsx',[
  ['Orders',rowsForOrders(sampleOrders())],
]));
$('batch-export').addEventListener('click',exportBatch);
$('analysis-export').addEventListener('click',exportBatch);

$('batch-file').addEventListener('change',async event => {
  const request = ++importRequest;
  const file = event.currentTarget.files[0];
  event.currentTarget.value = '';
  if (!file) return;
  try {
    if (!workbook) throw new Error('The Excel reader did not load. Refresh and try again.');
    if (!/\.(xlsx|csv)$/i.test(file.name) || file.size > 10 * 1024 * 1024) throw new Error('Choose an .xlsx or .csv file under 10 MB.');
    $('batch-import-status').textContent = 'Reading ' + file.name + '…';
    const data = /\.csv$/i.test(file.name) ? await file.text() : await file.arrayBuffer();
    if (request !== importRequest) return;
    const result = workbook.read(data,{raw:true,sheetRows:5002,type:typeof data === 'string' ? 'string' : 'array'});
    const sheet = result.Sheets.Orders ?? result.Sheets[result.SheetNames[0]];
    if (!sheet?.['!ref']) throw new Error('The order sheet is empty.');
    const range = workbook.utils.decode_range(sheet['!fullref'] ?? sheet['!ref']);
    if (range.e.r - range.s.r > 5000 || range.e.c - range.s.c > 99) throw new Error('Use up to 5,000 orders and 100 columns.');
    const rows = workbook.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true});
    state.rows = rows;
    state.filename = file.name;
    scopeExample = false;
    resetPreview();
    applyState();
  } catch (error) {
    if (request === importRequest) $('batch-import-status').textContent = error.message + ' Current orders are still loaded.';
  }
});

$('batch-restore').addEventListener('click',() => {
  importRequest++;
  const destinations = countries.filter(country => country !== state.market.origin);
  state.rows = rowsForOrders(sampleOrders().map(order => ({
    ...order,destination:order.destination === state.market.origin ? destinations.find(country => !['Singapore','Thailand','Indonesia'].includes(country)) : order.destination,
  })));
  state.filename = '100-order demo';
  if (!state.catalogue.some(product => normalize(product.name) === normalize(sampleProduct.name))) state.catalogue.push({...sampleProduct});
  scopeExample = false;
  studioFocus = undefined;
  resetPreview();
  renderCatalogue();
  applyState();
});

$('catalogue-product').addEventListener('change',() => renderCatalogue());
$('batch-catalogue-form').addEventListener('submit',event => {
  event.preventDefault();
  const oldName = $('catalogue-product').value;
  const data = Object.fromEntries(new FormData(event.currentTarget));
  const name = data.name.trim();
  const key = normalize(name);
  if (!key || state.catalogue.some(product => product.name !== oldName && normalize(product.name) === key)) {
    $('catalogue-status').textContent = 'Enter a unique product name.';
    return;
  }
  const product = {name,fragility:data.fragility,packing:data.packing.trim()};
  for (const prop of ['width','depth','height','weight','unitCost']) product[prop] = Number(data[prop]);
  state.catalogue = [...state.catalogue.filter(item => item.name !== oldName),product];
  if (state.market.product === oldName) state.market.product = name;
  if (oldName && oldName !== name) {
    const header = state.rows.findIndex(row => row.some(cell => String(cell ?? '').trim()));
    const column = (state.rows[header] ?? []).map(normalize).findIndex(value => ['product','productname','sku'].includes(value));
    if (column >= 0) {
      for (const row of state.rows.slice(header + 1)) if (normalize(row[column]) === normalize(oldName)) row[column] = name;
    }
    for (let qty=1;qty<=12;qty++) {
      const previous = designKey({name:oldName},qty);
      if (state.designs[previous]) state.designs[designKey(product,qty)] = state.designs[previous];
      delete state.designs[previous];
    }
    void readBatchModel(oldName).then(file => {
      if (file && !models.get(name)?.asset) return saveBatchModel(name,file);
    }).catch(() => {});
    if (models.get(oldName)?.asset) models.set(name,models.get(oldName));
  }
  $('catalogue-status').textContent = name + ' saved. Orders were checked against the updated catalogue.';
  renderCatalogue(name);
  applyState();
});

$('studio-template').addEventListener('change',event => {
  openGroup(event.currentTarget.value);
});
window.addEventListener('popstate',() => {
  const next = new URL(location.href).searchParams.get('template');
  if (next === templateParam) return;
  templateParam = studioFocus = next;
  scopeExample = false;
  resetPreview();
  renderBatch();
});
$('analysis-example').addEventListener('click',() => {
  scopeExample = !scopeExample;
  resetPreview();
  renderStudio();
});
$('studio-destination').addEventListener('change',() => {
  renderAnalysis();
});
$('studio-view').addEventListener('change',() => {
  updateModelControls();
  showScene(true);
  renderBatchProduct();
});
$('studio-use-cradle').addEventListener('change',event => {
  const product = studioSelection()?.product;
  if (!product || scopeExample || !productFitsCradle(product)) return;
  const useCradle = event.currentTarget.checked;
  updateCradleCartonEstimates(product,false);
  state.catalogue = state.catalogue.map(item => item === product ? {...item,useCradle} : item);
  $('studio-view').value = 'after';
  applyState();
  $('studio-product-status').textContent = (useCradle ? 'Suspension cradle enabled' : 'Padded packing restored') +
    ' for all ' + product.name + ' templates.';
});
$('studio-qty').addEventListener('change',event => {
  if (!studioData) return;
  previewQty = Number(event.currentTarget.value);
  if ($('studio-view').value === 'asset') $('studio-view').value = 'after';
  removed.clear();
  renderStudio();
});
$('studio-arrange').addEventListener('change',event => {
  state.designs[studioData.key] = {arrangement:event.currentTarget.value};
  $('studio-box-status').textContent = 'Arrangement updated. Carton dimensions were recalculated.';
  applyState();
});
$('studio-box-form').addEventListener('submit',event => {
  event.preventDefault();
  if (!studioData || scopeExample) return;
  const form = new FormData(event.currentTarget);
  const carton = Object.fromEntries(['width','depth','height','materials','tare'].map(side => [side,Number(form.get(side))]));
  const {design,key} = studioData;
  if (['width','depth','height'].some(side => carton[side] < design.needed[side])) {
    $('studio-box-status').textContent = 'This arrangement needs at least ' + dimensions(design.needed) + ' inside the carton.';
    return;
  }
  carton.includesCradle = Boolean(design.cradle && form.has('includesCradle'));
  carton.forCradle = Boolean(design.cradle);
  state.designs[key] = {...state.designs[key],carton};
  $('studio-box-status').textContent = 'Carton saved for this product and quantity.';
  applyState();
});
$('studio-reset').addEventListener('click',() => {
  if (!studioData) return;
  delete state.designs[studioData.key];
  $('studio-box-status').textContent = 'Automatic sizing restored.';
  applyState();
});
$('studio-flaps').addEventListener('click',() => {
  open = !open;
  showScene();
});
$('studio-layers').addEventListener('click',() => {exploded = !exploded; showScene();});
$('studio-image').addEventListener('click',() => {
  if (!studioData || !studio) return;
  const url = studio.packingImage(studioData,models.get(studioData.product.name)?.asset);
  const ext = url.startsWith('data:image/png') ? 'png' : 'svg';
  const link = node('a',null,{href:url,download:'PackSafe-' + normalize(studioData.product.name) + '-' + studioData.qty + '.' + ext});
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
});
$('studio-model-setup').addEventListener('click',() => {
  if (!scopeExample && studioData) {
    $('studio-model-target').textContent = studioData.product.name + ' · changes apply to every template for this product.';
    openModelDialog(studioData.product);
  }
});


function submitMarket(values) {
  scopeExample = false;
  state.market = values;
  setForm('market-inputs',state.market);
  renderRates();
  applyState();
}
$('market-inputs').addEventListener('submit',event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget));
  for (const key of ['qty','revenue','declared','packaging']) {
    if (values[key] !== '') values[key] = Number(values[key]);
  }
  submitMarket(values);
});
$('market-profiles').addEventListener('submit',event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const saved = Object.fromEntries(Object.keys(profiles()).map(country => [
    country,Object.fromEntries(rateFields.map(([key]) => [key,Number(form.get(country + ':' + key))])),
  ]));
  state.profiles[state.market.origin] = saved;
  scopeExample = false;
  applyState();
});
for (const [id,key] of [['market-origin-check','origin'],['market-document-check','documents']]) {
  $(id).addEventListener('change',event => {
    const scope = marketFlagKey($('market-check-destination').value);
    state.verified[scope] = {...state.verified[scope],[key]:event.currentTarget.checked};
    saveState();
    renderAnalysis();
  });
}
$('market-check-destination').addEventListener('change',updateMarketChecks);

$('report-inputs').addEventListener('submit',event => {
  event.preventDefault();
  const wasExample = scopeExample;
  scopeExample = false;
  state.report = Object.fromEntries([...new FormData(event.currentTarget)].map(([key,value]) => [key,Number(value)]));
  if (wasExample) renderStudio();
  else renderAnalysis();
  saveState();
});

$('batch-review').addEventListener('click',async () => {
  const packing = packingComparison();
  if (!packing) return;
  const request = new AbortController();
  reviewRequest = request;
  const [best,next] = marketRows;
  const figures = {
    packing: {qty:packing.qty, fragile:studioData.product.fragility !== 'sturdy', destination:packing.destination,
      costBefore:packing.costBefore, costAfter:packing.costAfter, volumeSaved:packing.volume},
    market: {destination:best.destination, contribution:best.contribution, nextContribution:next?.contribution ?? best.contribution,
      verified:Boolean(best.verification?.origin && best.verification?.documents)},
    business: {orders: (scopeExample ? reportDefaults : state.report).monthly,
      monthlyGain:reportNumbers.gain, monthlyAfter:reportNumbers.monthlyAfter, breakEven:reportNumbers.breakEven},
    cradleCostsPending: !$('analysis-cradle-note').hidden,
    invalidRows: scopeExample ? 0 : parsed.issues.length,
  };
  const status = $('batch-review-status');
  const list = $('batch-review-list');
  $('batch-review').disabled = true;
  list.hidden = true;
  status.textContent = 'Local AI is reviewing the carton, market and business estimates…';
  try {
    const response = await fetch('/api/batch-review',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(figures),signal:request.signal});
    if (!response.ok) throw new Error();
    const {checks} = await response.json();
    if (reviewRequest !== request) return;
    status.textContent = 'Recommended next steps from local AI';
    list.replaceChildren(...checks.map(check => node('li',check)));
    list.hidden = !checks.length;
  } catch {
    if (reviewRequest !== request) return;
    status.textContent = 'Local AI is unavailable. The calculated comparison is ready above.';
  } finally {
    if (reviewRequest === request) {
      reviewRequest = undefined;
      $('batch-review').disabled = false;
    }
  }
});

options(field('market-inputs','origin'),countries,state.market.origin);
renderCatalogue(sampleProduct.name);
setForm('market-inputs',state.market);
setForm('report-inputs',state.report);
renderRates();
renderBatch();

if (location.hash === '#studio-batch') {
  try {
    const target = sessionStorage.getItem(oauthTargetKey);
    sessionStorage.removeItem(oauthTargetKey);
    const group = matchTemplate(target);
    if (group) {
      openGroup(group.key);
      $('studio-model-setup').click();
    }
  } catch {}
}

function restoreWorkbenchLink() {
  if (['#markets','#reports'].includes(location.hash)) location.replace('#analysis');
  if (['#drop-lab','#batch-drop-lab'].includes(location.hash)) location.replace('#bulk-drop-host');
  if (['#studio','#studio-photo','#photo-title','#product-analysis'].includes(location.hash)) location.replace('#bulk');
}
window.addEventListener('hashchange',restoreWorkbenchLink);
restoreWorkbenchLink();


const workbenchMenu = $('workbench-menu');
const workbenchViews = [$('bulk'), $('carton-summary'), $('planning-limits'), $('analysis')];
function showWorkbenchView() {
  const active = workbenchViews.find(section => '#' + section.id === location.hash) ?? workbenchViews[0];
  for (const section of workbenchViews) section.hidden = section !== active;
  for (const link of document.querySelectorAll('.site-header nav a')) {
    if (link.hash === '#' + active.id) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  workbenchMenu.open = false;
}
workbenchMenu.addEventListener('click',event => {
  if (event.target.closest('a')) workbenchMenu.open = false;
});
workbenchMenu.addEventListener('keydown',event => {
  if (event.key !== 'Escape' || !workbenchMenu.open) return;
  workbenchMenu.open = false;
  workbenchMenu.querySelector('summary').focus();
});
window.addEventListener('hashchange',showWorkbenchView);
showWorkbenchView();

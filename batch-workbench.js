import {countries, sampleProduct, sampleOrders, rowsForOrders, defaultProfiles, normalize,
  parseOrders, analyse, totals, business, designFor, designKey, costOrder} from './batch-engine.js';
import {createPackingStudio, loadBaselineScene, prepareModel} from './batch-studio.js';
import {readCutaway, readBatchModel, saveBatchModel} from './cutaway-cache.js';
import {selectStudioMode} from './studio-navigation.js';
import {setupBatchModelDialog} from './batch-model-setup.js';
import {cloneControls} from './scoped-controls.js';
import {setupDropLab} from './drop-lab.js';

const $ = id => document.getElementById(id);
const field = (id, name) => $(id).elements.namedItem(name);
const workbook = window.XLSX;
const storageKey = 'packsafe-batch-v1';
const myr = new Intl.NumberFormat('en-MY', {style: 'currency', currency: 'MYR'});
const number = new Intl.NumberFormat('en-MY', {maximumFractionDigits: 2});
const money = value => myr.format(value);
const count = value => number.format(value);
const dimensions = box => [box.width,box.depth,box.height].map(count).join(' × ') + ' cm';

const reportDefaults = {monthly: 100, subscription: 29, beforeMinutes: 8, afterMinutes: 5, setupBefore: 30, setupAfter: 45, hours: 120, days: 22, labourRate:''};
const marketDefaults = {origin: 'Malaysia', product: sampleProduct.name, qty: 10, revenue: 150, declared: 150, packaging: '', hs: '', terms: 'DAP', mode: 'weight', unitCost:'', outsideWidth:'', outsideDepth:'', outsideHeight:''};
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
let xray = false;
let protection = true;
let selectedItem = null;
const removed = new Set();
let reviewRequest;
let importRequest = 0;
let connectedOrderFile;
let choosingOrderFile = false;
const preparedBatchFile = 'PackSafe3D_SME_Order_List-v2.csv';
let studio;
let baselineView;
let baselineScene;
const baselineLoads = new Map();
const models = new Map();
const dropSource = $('drop-lab').cloneNode(true);
let dropPanel, setBatchDropProduct;
const oauthTargetKey = 'packsafe-batch-model-return';
const batchModelDialog = $('studio-model-dialog');
const openModelDialog = setupBatchModelDialog({
  dialog:batchModelDialog,mount:$('studio-model-host'),source:$('photo-setup').cloneNode(true),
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

const previewKey = product => JSON.stringify([product.name,'preview']);

function stockDesign(product, qty, saved) {
  const design = designFor(product,qty,saved);
  if (saved?.carton) return design;
  return designFor(product,qty,{...saved,carton:{...design.after,...minimumCarton(design),includesCradle:!design.needsCradleQuote}});
}

function stockGroups() {
  return (state.stockBatch ?? []).flatMap(record => {
    const product = state.catalogue.find(item => item.name === record.name);
    if (!product) return [];
    return [{key:previewKey(product), id:'Product packing plan', product, qty:1, orders:[], record,
      design:stockDesign(product,1,state.designs[designKey(product,1)])}];
  });
}

const demoQuantities = [...new Set(sampleOrders().map(order => order.qty))];
const orderTemplateKey = (product,qty) => JSON.stringify([product.name,qty,product.fragility,product.packing]);

function chiliReferenceTemplates() {
  const product = state.catalogue.find(item => item.name === sampleProduct.name) ?? sampleProduct;
  const liveQuantities = new Set(plan.groups.filter(group => group.product.name === product.name).map(group => group.qty));
  return demoQuantities.filter(qty => !liveQuantities.has(qty)).map(qty => ({
    key:orderTemplateKey(product,qty), id:'Original chili template', product, qty, orders:[], reference:true,
    design:designFor(product,qty,state.designs[designKey(product,qty)]),
  }));
}

function templateChoices() {
  const templates = [...plan.groups,...stockGroups(),...chiliReferenceTemplates()];
  const assigned = new Set(templates.map(group => group.product.name));
  const previews = state.catalogue.filter(product => !assigned.has(product.name)).map(product => ({
    key:previewKey(product), id:'Product preview', product, qty:1, orders:[],
    design:designFor(product,1,state.designs[designKey(product,1)]),
  }));
  return [...templates,...previews];
}

function matchTemplate(key) {
  if (!key) return;
  try {
    const [name,qty] = JSON.parse(key);
    return templateChoices().find(group => group.key === key) ??
      plan.groups.find(group => group.product.name === name && (group.qty === qty || qty === "preview"));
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
  selectStudioMode('batch');
  $('studio').scrollIntoView();
}

function resetPreview() {
  baselineView = undefined;
  baselineScene = undefined;
  previewQty = undefined;
  open = true;
  exploded = false;
  xray = false;
  protection = true;
  selectedItem = null;

  $('studio-view').value = 'after';
  $('studio-box-status').textContent = '';
  $('studio-settings-result').textContent = '';
}

function renderBatch() {
  const {origin,terms} = state.market;
  parsed = state.stockBatch ? {orders:[],issues:[]} : parseOrders(state.rows,state.catalogue,origin);
  plan = analyse(parsed.orders,state.catalogue,profiles(),terms,state.designs);
  aggregate = totals(plan.details);
  if (!templateChoices().some(group => group.key === studioFocus)) {
    studioFocus = (matchTemplate(studioFocus) ?? plan.groups.find(group => group.qty === 4) ?? plan.groups[0] ?? templateChoices()[0])?.key;
  }
  $('batch-import-status').textContent = state.stockBatch ? 'Product quantities only. No customer order or shipping data in this file.' : state.filename + ' · ' + count(aggregate.orders) +
    ' valid ' + (aggregate.orders === 1 ? 'order' : 'orders') +
    (parsed.issues.length ? ' · ' + count(parsed.issues.length) + (parsed.issues.length === 1 ? ' row' : ' rows') + ' to review' : '');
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
  renderOrdersWorkspace();
  renderStudio();
}

function templateGuideLink(group, label) {
  const link = node('a',label,{href:templateUrl(group.key)});
  link.addEventListener('click',event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openGroup(group.key);
  });
  return link;
}

function renderOrdersWorkspace() {
  const stock = stockGroups();
  const groups = state.stockBatch ? stock : plan.groups;
  const sizes = new Map();
  for (const group of groups) {
    const {width,depth,height} = group.design.after;
    const key = JSON.stringify([width,depth,height]);
    if (!sizes.has(key)) sizes.set(key,{box:group.design.after, groups:[], cartons:0});
    const size = sizes.get(key);
    size.groups.push(group);
    size.cartons += group.record?.quantity ?? group.orders.length;
  }
  const productCount = state.stockBatch ? stock.length : new Set(parsed.orders.map(order => order.product)).size;
  const units = state.stockBatch ? stock.reduce((sum,group) => sum + group.record.quantity,0) : parsed.orders.reduce((sum,order) => sum + order.qty,0);
  const orders = new Set(parsed.orders.map(order => order.id.toLowerCase())).size;
  $('orders-batch-summary').textContent = state.stockBatch ? count(units) + ' units / ' + count(sizes.size) + ' inside carton sizes / one item per carton' : orders ? count(orders) + ' orders / ' + count(units) + ' items / ' + count(sizes.size) + ' carton sizes' : 'Upload orders with products from your catalogue to see what to prepare.';
  $('orders-cartons').replaceChildren(...[...sizes.values()].sort((a,b) => b.cartons - a.cartons).map(size => {
    const card = node('article',null,{class:'orders-carton-card'});
    const heading = node('div',null,{class:'orders-card-heading'});
    const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 40 40');
    icon.setAttribute('aria-hidden','true');
    const box = document.createElementNS('http://www.w3.org/2000/svg','path');
    box.setAttribute('d','M20 5 34 13V28L20 36 6 28V13Z M6 13l14 8 14-8m-14 8v15m-7-27 14 8v6');
    icon.append(box);
    const title = node('div');
    title.append(node('h4',dimensions(size.box)),node('p',count(size.cartons) + (size.cartons === 1 ? ' carton to prepare' : ' cartons to prepare')));
    heading.append(icon,title);
    const list = node('ul',null,{class:'orders-guide-list'});
    for (const group of size.groups) {
      const row = node('li');
      const context = node('div');
      context.append(node('strong',group.product.name));
      if (group.record) {
        const record = group.record;
        context.append(node('small',count(record.quantity) + ' units / ' + count(record.weight) + ' kg each / ' + record.material),
          node('small',record.fragility ? 'Fragility: ' + record.fragility : 'Fragility not provided / fragile protection assumed'));
      } else {
        context.append(node('small',count(group.qty) + ' per carton / ' + count(group.orders.length) + ' orders'));
      }
      const identity = node('div',null,{class:'orders-product', 'data-orders-product':group.product.name});
      identity.append(context);
      row.append(identity,templateGuideLink(group,'View 3D packing guide'));
      list.append(row);
    }
    card.append(heading,list);
    return card;
  }));
  updateOrdersThumbnails();
  const totals = state.stockBatch ? stock.reduce(([cartons,sleeves,dividers,cradles],group) => {
    const qty = group.record.quantity;
    return [cartons + qty,sleeves + (group.design.cradle ? 0 : qty),dividers,cradles + (group.design.cradle ? qty : 0)];
  },[0,0,0,0]) : materialRows().reduce((sum,row) => sum.map((amount,i) => amount + row[i+2]),[0,0,0,0]);
  $('orders-materials').replaceChildren(...['Cartons','Protective sleeves','Divider sets','Suspension cradles']
    .flatMap((label,index) => totals[index] ? [node('li',count(totals[index]) + ' ' + label.toLowerCase())] : []));
  $('orders-materials').parentElement.hidden = !totals[0];
  const imported = state.batchImportedAt && Number.isFinite(Date.parse(state.batchImportedAt));
  $('orders-notify-dot').hidden = !imported;
  $('orders-notification-empty').hidden = Boolean(imported);
  $('orders-notifications').hidden = !imported;
  $('orders-sync-sample').hidden = Boolean(imported);
  $('orders-source-name').textContent = imported ? state.filename : 'Connect your order file';
  $('orders-connect').textContent = imported ? 'Change file' : 'Connect Excel or CSV';
  $('orders-open-prepared').hidden = Boolean(state.stockBatch && state.filename === preparedBatchFile);
  const sourceState = $('orders-source-state');
  sourceState.hidden = !imported;
  sourceState.textContent = state.sampleOrderFile ? 'Sample CSV synced' : connectedOrderFile ? 'Connected spreadsheet' : 'Saved copy';
  $('orders-source-summary').textContent = imported
    ? count(productCount) + ' product types / ' + count(units) + ' units' + (state.stockBatch ? '' : ' / ' + count(orders) + ' orders')
    : 'Choose the Excel or CSV your orders already sync to.';
  if (!imported) return;
  $('orders-notification-title').textContent = state.sampleOrderFile ? 'Sample order synced' : state.stockBatch ? 'Product batch ready' : orders ? 'Order file synced' : 'Order file needs attention';
  $('orders-notification-meta').textContent = state.filename + ' / ' +
    new Intl.DateTimeFormat('en-MY',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(state.batchImportedAt)) + ' MYT';
  $('orders-notification-quantity').textContent = count(units) + ' items ready to pack / ' + count(productCount) + ' product types' + (state.stockBatch ? '' : ' / ' + count(orders) + (orders === 1 ? ' valid customer order' : ' valid customer orders'));
  $('orders-notification-status').textContent = parsed.issues.length ? count(parsed.issues.length) + ' rows could not be included.' : 'Sync successful.';
  if (parsed.issues.length) $('batch-import-status').textContent = parsed.issues[0].message;
}

function updateOrdersThumbnails() {
  for (const identity of $('orders-cartons').querySelectorAll('[data-orders-product]')) {
    const thumbnail = models.get(identity.dataset.ordersProduct)?.thumbnail;
    if (thumbnail && !identity.querySelector('img')) {
      identity.prepend(node('img',null,{src:thumbnail,alt:'',loading:'lazy'}));
    }
  }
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
  const group = matchTemplate(studioFocus);
  if (scopeExample) {
    const study = {product:sampleProduct, qty:4, orders:[{destination:'Singapore',revenue:60}]};
    return {...study, design:designFor(study.product,4)};
  }
  return group;
}

function sceneConfig() {
  return {...studioData, view:$('studio-view').value, open, exploded, xray, removed, protection, selected:selectedItem,
    explosion:Number($('studio-explode-spacing').value) / 100};
}

function supportsBaseline() {
  return normalize(studioData?.product.name) === 'ceramicmediumvaseitema';
}

function showScene(reset = false) {
  const baselineControls = $('studio-baseline-controls');
  baselineControls.hidden = !supportsBaseline() || !studio?.interactive;
  $('studio-baseline-back').hidden = !baselineView;
  $('studio-viewport').classList.toggle('showing-baseline',Boolean(baselineView));
  for (const button of baselineControls.querySelectorAll('[data-baseline-view]')) {
    button.setAttribute('aria-pressed',String(button.dataset.baselineView === baselineView));
  }
  if (baselineView) {
    for (const button of $('studio-viewport').querySelectorAll('[data-template-view]')) button.setAttribute('aria-pressed','false');
    $('studio-model-size').textContent = 'Original carton exterior: Width 70 cm / Depth 47 cm / Height 33.5 cm / 6 vases';
    studio?.showBaseline(baselineScene,reset);
    return;
  }
  const active = $('studio-view').value === 'asset' ? 'product' : xray ? 'xray' : exploded ? 'exploded' : 'packing';
  for (const button of $('studio-viewport').querySelectorAll('[data-template-view]')) {
    button.setAttribute('aria-pressed',String(button.dataset.templateView === active));
  }
  $('studio-protection-toggle').setAttribute('aria-pressed',String(protection));
  $('studio-explode-control').hidden = active !== 'exploded' || !studio?.interactive;
  $('studio-flaps').setAttribute('aria-pressed',String(open));
  $('studio-flaps').textContent = open ? 'Open flaps' : 'Closed flaps';
  $('studio-layers').setAttribute('aria-pressed',String(exploded));
  if (!studioData || !studio) return;
  const assetView = $('studio-view').value === 'asset';
  const size = assetView ? studioData.product : studioData.design[$('studio-view').value];
  $('studio-model-size').textContent = (assetView ? 'Product' : 'Carton inside') +
    ' / Width ' + count(size.width) + ' cm / Depth ' + count(size.depth) + ' cm / Height ' + count(size.height) + ' cm' +
    (assetView ? '' : ' / Product: ' + dimensions(studioData.product) + ' (W x D x H)');
  const model = models.get(studioData.product.name)?.asset;
  studio.show(sceneConfig(),model,reset);
}

function describeModel(message) {
  if (baselineView) return;
  const text = $('studio-asset-status');
  const model = models.get(studioData?.product.name);
  const view = studio?.interactive ? '' : 'WebGL unavailable. Showing an isometric diagram.';
  const source = model?.asset && studio?.interactive ? 'Product model by Hi3D.' : 'Illustrative preview. Set up a product photo or import a Hi3D model.';
  text.textContent = [message || source,view].join(' ');
}

function renderStudioPreview() {
  if (!studioData || $('studio-batch').hidden) return;
  studio ??= createPackingStudio($('studio-canvas'), index => {
    if (baselineView) return;
    selectedItem = index;
    showScene();
  }, enabled => $('studio-rotate').setAttribute('aria-pressed',String(enabled)));
  const {name} = studioData.product;
  if (!models.has(name)) void loadStoredModel(name);
  showScene(true);
  updateModelControls();

  describeModel();
}

function renderBatchProduct() {
  const summary = $('studio-batch-summary');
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
    ['Item weight',count(product.weight) + ' kg'],
    ['Fragility',product.fragility === 'glass' ? 'Fragile' : product.fragility],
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
  const group = studioSelection();
  summary.replaceChildren(node('p',product.name,{class:'studio-product-name'}),
    node('small',group.id ?? 'Scope example'),rows,
    node('p', design.cradle ? 'Use the cradle and split collars to keep the product clear of the carton walls.' :
      'Use the fitted carton with protective sleeves and fill any remaining side gaps.',{class:'template-recommendation'}));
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
      renderTemplateCards();
      updateBatchDropProduct();
    }
  } catch {
    if (studioData?.product.name === name && models.get(name) === record) describeModel('The saved model could not be opened. Attach its original GLB.');
  }
}

function updateModelControls() {
  const view = $('studio-view');
  const available = Boolean(studio?.interactive && models.get(studioData?.product.name)?.asset);
  view.options.namedItem('studio-model-view').disabled = !available;
  $('studio-preview-model').hidden = !available;
  if (!available && view.value === 'asset') view.value = 'after';
  const carton = view.value !== 'asset';
  for (const button of $('studio-viewport').querySelectorAll('[data-template-camera], [data-template-zoom]')) button.disabled = !studio?.interactive;
  $('studio-viewport').querySelector('[data-template-view="product"]').disabled = !available;
  for (const id of ['studio-flaps','studio-layers','studio-protection-toggle']) $(id).disabled = !studioData || !carton;
  $('studio-rotate').disabled = !studioData || !studio?.interactive;
  $('studio-measure').disabled = !studioData;
}

function applyBatchProduct(details,file,asset,draftId) {
  const catalogued = state.catalogue.find(item => item.name === details.name);
  if (!catalogued) return false;
  const {name,width,depth,height,grams,protection,useCradle} = details;
  const updated = {...catalogued,width,depth,height,fragility:{standard:'sturdy',fragile:'glass',delicate:'delicate'}[protection],
    weight:grams ? grams / 1000 : catalogued.weight, useCradle, modelReviewed:true};
  const selected = studioSelection();
  if (['useCradle','width','depth','height','fragility','weight'].some(key => catalogued[key] !== updated[key])) {
    for (let qty = 1; qty <= 12; qty++) {
      const carton = state.designs[designKey(catalogued,qty)]?.carton;
      if (carton) delete carton.includesCradle;
    }
  }
  state.catalogue = state.catalogue.map(item => item === catalogued ? updated : item);
  const record = {asset,file};
  models.set(name,record);
  if (selected?.product.name === name) {
    studioFocus = selected.orders.length || selected.reference ? orderTemplateKey(updated,selected.qty) : previewKey(updated);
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
  void saveBatchModel(name,file,draftId).catch(() => {
    if (models.get(name) === record && studioData?.product.name === name) {
      $('studio-product-status').textContent = 'Templates updated. This browser could only keep the model for this session.';
    }
  });
  return true;
}

function renderStudio() {
  const group = studioSelection();
  $('studio-settings').disabled = !group;
  $('studio-settings-product').textContent = group ? group.product.name + ' / ' + (previewQty ?? group.qty) + ' units per carton' : '';
  renderTemplateCards();
  for (const id of ['studio-view','studio-destination','studio-qty','studio-arrange','studio-reset','studio-flaps','studio-layers','studio-image','studio-model-setup','studio-drop']) {
    $(id).disabled = !group || (scopeExample && ['studio-qty','studio-arrange','studio-reset','studio-destination'].includes(id));
  }
  $('studio-model-setup').disabled ||= scopeExample;
  if (studioData?.product.name !== group?.product.name) {
    $('studio-product-status').textContent = '';
    if (dropPanel) dropPanel.open = false;
  }
  for (const element of $('studio-box-form').elements) element.disabled = !group || scopeExample;
  studioData = null;
  if (!group) {
    $('studio-model-size').textContent = '';
    $('studio-baseline-controls').hidden = true;
    updateModelControls();
    $('studio-asset-status').textContent = 'Upload valid orders to open a packing template.';
    studio?.show(null);

    renderBatchProduct();
    renderAnalysis();
    return;
  }
  const qty = previewQty ?? group.qty;
  const key = designKey(group.product,qty);
  const saved = scopeExample ? null : state.designs[key];
  const design = group.record ? stockDesign(group.product,qty,saved) : designFor(group.product,qty,saved);
  const cradleField = field('studio-box-form','includesCradle');
  $('studio-include-cradle').hidden = !design.cradle;
  cradleField.checked = Boolean(design.cradle && !design.needsCradleQuote);
  cradleField.disabled = !design.cradle || scopeExample;
  $('studio-arrange').value = saved?.arrangement ?? 'compact';
  $('studio-qty').value = qty;
  const available = scopeExample ? ['Singapore'] : Object.keys(profiles());
  const preferred = group.orders[0]?.destination ?? available[0];
  const select = $('studio-destination');
  const destination = available.includes(select.value) && select.dataset.selection === (scopeExample ? 'case' : group.key)
    ? select.value : preferred;
  select.dataset.selection = scopeExample ? 'case' : group.key;
  options(select,available,destination);
  setForm('studio-box-form',design.after);
  $('studio-fit-minimum').textContent = 'Minimum inside size: ' + dimensions(minimumCarton(design));
  studioData = {qty,key,product:group.product,design,record:group.record};
  if (!supportsBaseline()) {
    baselineView = undefined;
    baselineScene = undefined;
  }
  updateBatchDropProduct();
  updateModelControls();
  renderBatchProduct();
  renderStudioPreview();
  renderAnalysis();
}

function minimumCarton(design) {
  return Object.fromEntries(['width','depth','height'].map(side => [side, Math.ceil(design.needed[side] * 100) / 100]));
}

function renderTemplateCards() {
  const query = $('studio-search').value.trim().toLowerCase();
  const entries = scopeExample ? [{...studioSelection(), id:'Scope example',key:'case'}] : [...plan.groups,...stockGroups(),...chiliReferenceTemplates()];
  const cards = entries.filter(group => [group.product.name,group.id,group.qty + ' units'].some(value => value.toLowerCase().includes(query)));
  $('studio-cards').replaceChildren(...cards.map(group => {
    const button = node('button',null,{type:'button','aria-pressed':String(scopeExample || group.key === studioFocus)});
    const record = models.get(group.product.name);
    if (studio?.interactive && record?.asset && record.thumbnail === undefined) {
      try {record.thumbnail = studio.productArt(record.asset,group.product)?.toDataURL() ?? null;}
      catch {record.thumbnail = null;}
    }
    if (record?.thumbnail) button.append(node('img',null,{src:record.thumbnail,alt:''}));
    button.append(node('span',group.id),node('strong',group.product.name),
      node('span',group.qty + ' units / ' + dimensions(group.design.after)),
      node('span',scopeExample || group.reference ? 'Demo reference' : group.record ? count(group.record.quantity) + ' batch units' : group.orders.length ? count(group.orders.length) + ' assigned orders' : 'No orders yet'));
    button.addEventListener('click',() => {
      if (!scopeExample && group.key !== studioFocus) openGroup(group.key);
      $('studio-search').value = '';
      $('studio-search').focus({preventScroll:true});
      showTemplateSuggestions(false);
    });
    return button;
  }));
  if (!cards.length) $('studio-cards').append(node('p',query ? 'No matching templates.' : 'No templates available.'));
  updateOrdersThumbnails();
}

function renderTemplateDetails(packing) {
  const financial = $('studio-financial-summary');
  if (!packing) {
    financial.replaceChildren();
    if (studioData) {
      const {before,after} = studioData.design;
      table($('studio-cost-comparison'),'Carton comparison / Shipping estimates appear when the product has a valid order.',
        ['Metric','Original','Optimized'],[
          ['Inside dimensions',dimensions(before),dimensions(after)],
          ['Materials cost',money(before.materials),money(after.materials)],
          ['Carton and inserts',count(before.tare) + ' kg',count(after.tare) + ' kg'],
        ]);
    } else {
      $('studio-cost-comparison').replaceChildren(node('p','Choose a product or template to compare carton costs.'));
    }
    return;
  }
  const {before,after,design,destination,qty} = packing;
  const savings = before.total - after.total;
  financial.replaceChildren(node('small','Estimated cost for one carton'),
    node('strong',money(after.total)),
    node('small',count(qty) + ' units shipping to ' + destination),
    node('p',savings >= 0 ? money(savings) + ' estimated savings' : money(-savings) + ' estimated increase',
      {class:savings > 0 ? 'template-savings' : ''}));
  if (before.total > 0) {
    financial.append(node('small',count(Math.abs(savings / before.total * 100)) + '% ' + (savings >= 0 ? 'lower' : 'higher') + ' than original'));
  }
  const weights = key => [before[key],after[key]].map(value => count(value) + ' kg');
  const costs = key => [before[key],after[key]].map(money);
  table($('studio-cost-comparison'),'Estimated cost for one carton shipping to ' + destination,['Metric','Original','Optimized'],[
    ['Inside dimensions',dimensions(design.before),dimensions(design.after)],
    ['Actual weight',...weights('actual')],['Volumetric weight',...weights('volumetric')],['Billable weight',...weights('billable')],
    ['Materials',...costs('packaging')],['Shipping',...costs('amount')],['Total seller cost',...costs('total')],
    ['Contribution after product and seller costs',...costs('contribution')],['Seller cost savings',money(0),money(savings)],
  ]);

}

function packingComparison(group = studioSelection(), selection = studioData, destination = $('studio-destination').value, example = scopeExample) {
  if (!group?.orders.length || !selection) return;
  const {qty, product, design} = selection;
  const profile = example ? {...defaultProfiles('Malaysia').Singapore,fee:0} : profiles()[destination];
  const config = {order:{qty,revenue:group.orders.find(order => order.destination === destination)?.revenue ?? group.orders[0].revenue},
    product,profile,terms:state.market.terms};
  const before = costOrder({...config, box:design.before});
  const after = costOrder({...config, box:design.after});
  const volume = (before.volume - after.volume) / before.volume * 100;
  return {destination, qty, product, design, before, after, volume,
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

function insightGroup() {
  if (scopeExample) return studioSelection();
  const selected = studioSelection();
  if (selected && (selected.orders.length || selected.record)) return selected;
  return plan.groups.reduce((best,group) => !best || group.orders.length > best.orders.length ? group : best,null)
    ?? stockGroups()[0];
}

function marketScenario() {
  if (scopeExample) return {...marketDefaults,packaging:8,mode:'quote', financials:true, declaredKnown:true};
  const saved = state.market;
  const customized = saved.confirmed || ['qty','revenue','declared','packaging','mode','hs'].some(key => saved[key] !== marketDefaults[key]);
  const name = state.insightsMarketProduct || (customized ? saved.product : insightGroup()?.product.name) || saved.product;
  const order = plan.groups.find(group => group.product.name === name)?.orders[0];
  const fromSettings = customized && saved.product === name;
  const stock = state.stockBatch?.some(item => item.name === name);
  return {...saved, product:name, qty:fromSettings ? saved.qty : order?.qty ?? 1,
    revenue:fromSettings ? saved.revenue : order?.revenue ?? 0,
    declared:fromSettings ? saved.declared : order?.revenue ?? 0,
    packaging:fromSettings ? saved.packaging : '',
    unitCost:fromSettings ? saved.unitCost : '',
    outsideWidth:fromSettings ? saved.outsideWidth : '',
    outsideDepth:fromSettings ? saved.outsideDepth : '',
    outsideHeight:fromSettings ? saved.outsideHeight : '',
    financials:Boolean((fromSettings || order) && (!stock || (fromSettings && saved.unitCost !== ''))),
    declaredKnown:Boolean(fromSettings || order),
  };
}

function renderMarket() {
  const values = marketScenario();
  const {origin,qty,revenue,declared,packaging,terms,mode} = values;
  const product = scopeExample ? sampleProduct : state.catalogue.find(item => item.name === values.product) ?? state.catalogue[0];
  const design = !scopeExample && state.stockBatch?.some(item => item.name === product.name)
    ? stockDesign(product,qty,state.designs[designKey(product,qty)])
    : designFor(product,qty,scopeExample ? null : state.designs[designKey(product,qty)]);
  const outside = [values.outsideWidth,values.outsideDepth,values.outsideHeight].every(Number.isFinite) &&
    values.outsideWidth >= design.after.width && values.outsideDepth >= design.after.depth && values.outsideHeight >= design.after.height;
  const box = outside ? {...design.after,exterior:{width:values.outsideWidth,depth:values.outsideDepth,height:values.outsideHeight}} : {...design.after};
  const pricedProduct = values.unitCost !== '' ? {...product,unitCost:values.unitCost} : product;
  if (packaging !== '') box.materials = packaging;
  const destinations = $('market-check-destination');
  options(destinations,Object.keys(profiles()));
  for (const id of ['market-check-destination','market-origin-check','market-document-check']) $(id).disabled = scopeExample;
  marketRows = Object.entries(scopeExample ? defaultProfiles(origin) : profiles()).map(([destination,profile]) => ({
    destination,
    needsCradleQuote:design.needsCradleQuote,
    verification: scopeExample ? null : state.verified[marketFlagKey(destination)],
    outside:Boolean(box.exterior), ratesSaved:!scopeExample && Boolean(state.profiles[origin]?.[destination]),
    ...costOrder({order:{qty,revenue},product:pricedProduct,box,profile,terms,quote:mode === 'quote',declared}),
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

function insightFacts(rows) {
  const list = node('dl',null,{class:'insights-facts'});
  for (const [label,value] of rows) {
    const row = node('div');
    row.append(node('dt',label),node('dd',value));
    list.append(row);
  }
  return list;
}

function renderInsightsSource() {
  const stock = stockGroups();
  const units = state.stockBatch ? stock.reduce((sum,group) => sum + group.record.quantity,0) : aggregate.units;
  const filename = scopeExample ? 'Scope examples' : state.filename;
  const status = scopeExample ? 'Illustrative scenario' : state.stockBatch ? 'Product batch / no customer order records' :
    aggregate.orders ? count(aggregate.orders) + ' valid customer orders' : 'No usable batch';
  const source = $('insights-source-file');
  source.replaceChildren(node('strong',filename),node('p',status + ' / ' + count(units) + ' units' +
    (parsed.issues.length && !scopeExample ? ' / ' + count(parsed.issues.length) + ' excluded rows' : '')));
  const last = state.lastBusinessAnalysis;
  if (last?.batch === (state.batchImportedAt ?? state.filename) && !scopeExample) {
    const time = new Intl.DateTimeFormat('en-MY',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(last.time));
    source.append(node('small','Last analysed ' + time + ' MYT'));
  }
}

function renderInsightsPacking(group, packing, batch) {
  const host = $('insights-packing');
  host.replaceChildren();
  if (!group) return;
  const design = packing?.design ?? group.design;
  const compare = node('div',null,{class:'insights-pair'});
  for (const [side,label] of [['before','Without PackSafe'],['after','With PackSafe']]) {
    const panel = node('article',null,{class:'insights-carton'});
    const quote = packing?.[side];
    panel.append(node('h4',label),node('strong',dimensions(design[side])),node('small','Inside carton size'));
    if (design[side].exterior) panel.append(node('small','Measured exterior: ' + dimensions(design[side].exterior)));
    panel.append(insightFacts(quote ? [
      ['Packing materials',money(quote.packaging)],['Freight estimate',money(quote.amount)],['Billable weight',count(quote.billable) + ' kg'],
    ] : [['Configuration',side === 'before' ? 'Illustrative reference carton' : 'Calculated fit / one unit per carton']]));
    compare.append(panel);
  }
  host.append(node('p',group.product.name + (packing ? ' / ' + packing.qty + ' units shipping to ' + packing.destination : ' / product-only packing plan')),
    compare);
  if (packing) {
    const delta = packing.before.total - packing.after.total;
    const weight = packing.before.actual - packing.after.actual;
    host.append(insightFacts([
      ['Net cost change per parcel',money(Math.abs(delta)) + (delta >= 0 ? ' saved vs. original' : ' more than original')],
      ['Estimated batch cost savings',money(batch.saving)],
      ['Actual packed weight reduction',count(weight) + ' kg'],
      ['Carton volume reduction',count(packing.volume) + '%'],
    ]));
    const details = node('details');
    details.append(node('summary','Weight and freight calculation details'),insightFacts([
      ['Actual weight, before / after',count(packing.before.actual) + ' / ' + count(packing.after.actual) + ' kg'],
      ['Volumetric weight, before / after',count(packing.before.volumetric) + ' / ' + count(packing.after.volumetric) + ' kg'],
      ['Billable weight, before / after',count(packing.before.billable) + ' / ' + count(packing.after.billable) + ' kg'],
    ]),node('p',design.before.exterior && design.after.exterior ? 'This comparison uses the saved exterior carton measurements.' :
      'Freight uses inside dimensions as a provisional estimate for cartons with no measured exterior. Add measurements in Analysis settings before booking.'));
    host.append(details);
  } else host.append(node('p','No destination or order revenue was supplied. Freight and parcel savings are unavailable.'));
  if (group.key) host.append(templateGuideLink(group,'View 3D comparison'));
  else host.append(node('a','View 3D comparison',{href:'#studio-batch'}));
}

function renderInsightsMarkets(market) {
  const measured = marketRows[0]?.outside;
  $('insights-market-context').textContent = market.qty + ' units from ' + market.origin + ' / ' + market.terms + ' / ' +
    (measured ? 'Measured outside carton size' : 'Freight uses carton dimensions as an estimate') +
    ' / Editable rates. Zero duty or tax in an unverified profile is a placeholder.';
  const best = marketRows[0];
  const hasRates = marketRows.every(row => row.ratesSaved && row.verification?.origin && row.verification?.documents);
  $('insights-market-recommendation').textContent = !market.financials
    ? 'Compare shipping estimates first. Enter shipment revenue and product cost in Analysis settings to compare seller profit.'
    : best.contribution <= 0
      ? 'None of these markets has a positive estimated contribution under the current assumptions. Review price, parcel quantity or shipping method.'
      : best.destination + ' has the highest estimated seller contribution (' + money(best.contribution) + ' per order)' +
        (hasRates ? '. Review the landed costs before shipping.' : '. Treat the ranking as provisional until freight, taxes and eligibility are confirmed.');
  const flags = {Malaysia:'🇲🇾',Singapore:'🇸🇬',Thailand:'🇹🇭',
    Indonesia:'🇮🇩',Vietnam:'🇻🇳',Philippines:'🇵🇭'};
  const ranked = market.financials ? marketRows : [...marketRows].sort((a,b) => a.amount - b.amount);
  $('insights-market-list').replaceChildren(...ranked.map(row => {
    const card = node('details',null,{class:'insights-market'});
    const summary = node('summary');
    const verifiedTax = row.ratesSaved && market.declaredKnown;
    const known = amount => verifiedTax ? money(amount) : 'Unconfirmed';
    const contribution = market.financials ? money(row.contribution) + ' estimated contribution' : 'Profit unavailable';
    summary.append(node('strong',flags[row.destination] + ' ' + row.destination),
      node('span',money(row.amount) + ' freight'),
      node('span',contribution,{class:market.financials && row.contribution < 0 ? 'insights-negative' : ''}));
    card.append(summary,insightFacts([
      ['Packaging',money(row.packaging)],['Import duty',known(row.duty)],['VAT / GST',known(row.tax)],
      ['Total landed cost',verifiedTax ? money(row.landed) : 'Unconfirmed'],
      ['Seller-paid duty and tax',market.terms === 'DDP' ? known(row.sellerTax) : money(0) + ' under DAP'],
      ['Buyer-paid duty and tax',market.terms === 'DAP' ? known(row.duty + row.tax) : money(0) + ' under DDP'],
      ['Customs checks',verificationLabel(row.verification)],
    ]));
    return card;
  }));
}

function renderInsightsBusiness(batch, inputs) {
  const host = $('insights-business');
  host.replaceChildren();
  if (!batch.orders) {
    host.append(node('p','Monthly contribution, break-even and packing productivity require an order mix. This product file only provides physical quantities.'));
    return;
  }
  const {monthlyBefore,monthlyAfter,gain,annual,breakEven,capacityBefore,capacityAfter,timeSaved} = reportNumbers;
  const chart = node('div',null,{class:'insights-chart','aria-label':'Estimated monthly seller contribution'});
  const scale = Math.max(Math.abs(monthlyBefore),Math.abs(monthlyAfter),1);
  for (const [label,value] of [['Without PackSafe',monthlyBefore],['With PackSafe',monthlyAfter]]) {
    const row = node('div',null,{class:'insights-chart-row'});
    const track = node('div',null,{class:'insights-chart-track','aria-hidden':'true'});
    const span = node('span',null,{class:value < 0 ? 'negative' : 'positive'});
    span.style.width = Math.abs(value) / scale * 50 + '%';
    track.append(span);
    row.append(node('span',label),track,node('strong',money(value)));
    chart.append(row);
  }
  host.append(node('p','Monthly estimates for ' + count(inputs.monthly) + ' orders, using the imported batch mix and saved assumptions.'),chart,insightFacts([
    ['Batch packing and freight savings',money(batch.packaging + batch.freight)],
    ['Monthly subscription',money(inputs.subscription)],['Net monthly benefit',money(gain)],['Annual benefit',money(annual)],
    ['Break-even orders',breakEven === null ? 'No break-even at these rates' : count(breakEven) + ' per month'],
    ['Packing time per order',count(inputs.beforeMinutes) + ' vs. ' + count(inputs.afterMinutes) + ' minutes'],
    ['Monthly setup time',count(inputs.setupBefore) + ' vs. ' + count(inputs.setupAfter) + ' minutes'],
    ['Estimated time saved',count(timeSaved) + ' hours / month'],
    ...(Number.isFinite(inputs.labourRate) ? [['Value of time difference at entered labour rate',money(timeSaved * inputs.labourRate) + ' / month']] : []),
    ['Estimated packing capacity',count(capacityBefore) + ' vs. ' + count(capacityAfter) + ' orders / month'],
  ]),node('p','The model estimates time capacity. It does not convert saved hours into guaranteed cash savings.',{class:'insights-note'}));
}

function renderBusinessInsights(group, packing, batch, inputs, quantities, market) {
  renderInsightsSource();
  $('insights-empty').hidden = Boolean(group);
  $('insights-content').hidden = !group;
  if (!group) return;
  const metrics = [
    ['Estimated net cost savings',batch.orders ? money(batch.saving) : 'Unavailable','Current batch'],
    ['Estimated packing time saved',batch.orders ? count(reportNumbers.timeSaved) + ' h' : 'Unavailable','Per month under saved assumptions'],
    ['Estimated profit improvement',batch.orders ? money(reportNumbers.gain) : 'Unavailable','Per month after subscription'],
  ];
  $('insights-metrics').replaceChildren(...metrics.map(([label,value,caption]) => {
    const card = node('article');
    card.append(node('span',label),node('strong',value),node('small',caption));
    return card;
  }));
  const stock = stockGroups();
  const groups = state.stockBatch ? stock : plan.groups;
  const sizes = new Set(groups.map(item => dimensions(item.design.after))).size;
  const list = $('batch-review-list');
  const tips = [];
  if (sizes) tips.push(['Group preparation around ' + sizes + ' carton sizes and stage the required inserts together.','View packing quantities','#orders']);
  if (quantities[3]) tips.push(['Set aside ' + count(quantities[3]) + ' suspension cradles. Confirm their weight and cost before quoting.','View packing materials','#orders']);
  if (batch.orders && reportNumbers.gain < 0) tips.push(['The subscription and current packing assumptions produce a negative monthly benefit. Review the projected order volume and costs.','Review business impact','#insights-business-title']);
  if (state.stockBatch || !market.financials) tips.push(['Add customer orders or verify selling price, declared value and product cost before relying on a profit comparison.','Review market estimates','#insights-market-title']);
  else if (marketRows[0].contribution <= 0) tips.push(['Review the selling price and freight terms before choosing an export destination.','Compare markets','#insights-market-title']);
  if (tips.length < 4) tips.push(['Pack a sample and verify fit and exterior measurements before preparing the full batch.','Review 3D packing','#insights-packing-title']);
  list.replaceChildren(...tips.slice(0,4).map(([tip,label,url]) => {
    const item = node('li',tip + ' ');
    item.append(node('a',label,{href:url}));
    return item;
  }));
  list.hidden = false;
  renderInsightsPacking(group,packing,batch);
  renderInsightsMarkets(market);
  renderInsightsBusiness(batch,inputs);
}

function renderAnalysis() {
  invalidateReview();
  renderMarket();
  const inputs = scopeExample ? reportDefaults : state.report;
  const businessSource = reportData();
  reportNumbers = business(businessSource,inputs);
  const packing = packingComparison();
  renderTemplateDetails(packing);
  const [best] = marketRows;
  const market = marketScenario();
  const quantities = materialRows().reduce(([boxes,sleeves,dividers,cradles], row) =>
    [boxes + row[2],sleeves + row[3],dividers + row[4],cradles + row[5]], [0,0,0,0]);
  const missingCradleCosts = !scopeExample && plan.groups.some(group => group.design.needsCradleQuote);
  const studyHasUnpricedCradles = missingCradleCosts || packing?.design.needsCradleQuote || best.needsCradleQuote;
  $('analysis-cradle-note').hidden = !studyHasUnpricedCradles;
  const group = insightGroup();
  const insightPacking = packing ?? (group?.orders.length ? packingComparison(group,group,group.orders[0].destination,false) : undefined);
  renderBusinessInsights(group,insightPacking,businessSource,inputs,quantities,market);
  renderExteriorSettings(group,studioData?.product === group?.product ? studioData : group);
  $('analysis-example').textContent = scopeExample ? 'Return to my batch' : 'Load scope examples';
  $('analysis-scenario').hidden = !scopeExample;
  $('batch-review').disabled = !group;
  $('orders-run-ai').disabled = scopeExample || (!state.batchImportedAt && !plan.groups.length);
  $('batch-review-status').textContent = group ? 'Rule-based recommendations from the current batch and assumptions.' : 'Connect a batch to generate insights.';
}

function invalidateReview() {
  reviewRequest?.abort();
  reviewRequest = undefined;
  $('batch-review-list').hidden = true;
  $('batch-review-list').replaceChildren();
  $('orders-ai-result').hidden = true;
  $('orders-ai-checks').replaceChildren();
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

$('analysis-export').addEventListener('click',exportBatch);

async function orderFileAccess(mode, value) {
  const database = await new Promise((resolve,reject) => {
    const request = indexedDB.open('packsafe-order-source',1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve,reject) => {
      const transaction = database.transaction('files',mode);
      const store = transaction.objectStore('files');
      const request = mode === 'readwrite' ? store.put(value,'active') : store.get('active');
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

function parseStockBatch(rows) {
  const first = rows.findIndex(row => row.some(cell => String(cell).trim()));
  const header = (rows[first] ?? []).map(normalize);
  const required = ['itemname','lengthcm','heightcm','widthcm','weightkg','quantity','material','fragility'];
  if (!required.every(field => header.includes(field))) return;
  const index = Object.fromEntries(required.map(field => [field,header.indexOf(field)]));
  const records = [];
  const names = new Set();
  for (const row of rows.slice(first + 1)) {
    if (!row.some(cell => String(cell).trim())) continue;
    const get = field => String(row[index[field]] ?? '').trim();
    const name = get('itemname');
    const key = normalize(name);
    const width = Number(get('widthcm'));
    const depth = Number(get('lengthcm'));
    const height = Number(get('heightcm'));
    const weight = Number(get('weightkg'));
    const quantity = Number(get('quantity'));
    if (!key || names.has(key) || ![width,depth,height,weight].every(value => Number.isFinite(value) && value > 0) ||
        !Number.isSafeInteger(quantity) || quantity < 1) throw new Error('Check the product name, dimensions, weight and quantity for ' + (name || 'the unnamed item') + '.');
    names.add(key);
    records.push({name,width,depth,height,weight,quantity,material:get('material'),fragility:get('fragility')});
  }
  if (!records.length) throw new Error('The product sheet has no records.');
  return records;
}

async function syncOrderFile(file,{handle,id,sample = false} = {}) {
  const request = ++importRequest;
  if (!workbook) throw new Error('The Excel reader did not load. Refresh and try again.');
  if (!/\.(xlsx|csv)$/i.test(file.name) || file.size > 10 * 1024 * 1024) throw new Error('Choose an .xlsx or .csv file under 10 MB.');
  if (id && state.orderFileId === id && file.lastModified === state.orderFileModified && file.size === state.orderFileSize) return true;
  $('batch-import-status').textContent = 'Reading ' + file.name + '...';
  const data = /\.csv$/i.test(file.name) ? await file.text() : await file.arrayBuffer();
  if (request !== importRequest) return false;
  const result = workbook.read(data,{raw:true,sheetRows:5002,type:typeof data === 'string' ? 'string' : 'array'});
  const sheet = result.Sheets.Orders ?? result.Sheets[result.SheetNames[0]];
  if (!sheet?.['!ref']) throw new Error('The order sheet is empty.');
  const range = workbook.utils.decode_range(sheet['!fullref'] ?? sheet['!ref']);
  if (range.e.r - range.s.r > 5000 || range.e.c - range.s.c > 99) throw new Error('Use up to 5,000 orders and 100 columns.');
  const rows = workbook.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true});
  state.stockBatch = parseStockBatch(rows);
  if (state.stockBatch) {
    state.stockBatch = state.stockBatch.map(record => {
      const known = state.catalogue.find(item => normalize(item.name) === normalize(record.name));
      const protection = /^(very high|high)$/i.test(record.fragility) || !record.fragility ? 'delicate' : 'glass';
      const product = {...known,name:known?.name ?? record.name,width:record.width,depth:record.depth,height:record.height,
        weight:record.weight,fragility:protection,unitCost:known?.unitCost ?? 0,packing:known?.packing ?? 'Keep upright'};
      state.catalogue = [...state.catalogue.filter(item => item !== known), product];
      return {...record,name:product.name};
    });
    renderCatalogue();
  }
  state.rows = rows;
  state.filename = file.name;
  state.batchImportedAt = new Date().toISOString();
  state.sampleOrderFile = sample;
  state.orderFileId = handle ? id : undefined;
  state.orderFileModified = file.lastModified;
  state.orderFileSize = file.size;
  connectedOrderFile = handle;
  scopeExample = false;
  resetPreview();
  applyState();
  setTemplatePanel('cost');
  return true;
}

function orderSyncError(error) {
  $('batch-import-status').textContent = (error.message || 'Could not read the order file.') + ' The previous batch is still saved.';
}

async function openPreparedBatch({onlyIfEmpty = false} = {}) {
  try {
    const response = await fetch('./assets/' + preparedBatchFile);
    if (!response.ok) throw new Error('The prepared CSV could not be loaded.');
    const file = new File([await response.blob()],preparedBatchFile,{type:'text/csv'});
    if (onlyIfEmpty && (state.batchImportedAt || choosingOrderFile)) return;
    if (await syncOrderFile(file)) $('orders-run-ai').click();
  } catch (error) {
    orderSyncError(error);
  }
}

$('orders-open-prepared').addEventListener('click',() => openPreparedBatch());
$('orders-connect').addEventListener('click',async () => {
  if (choosingOrderFile) return;
  if (!window.showOpenFilePicker) {
    $('batch-file').click();
    return;
  }
  choosingOrderFile = true;
  try {
    const [handle] = await window.showOpenFilePicker({
      multiple:false, types:[{description:'Order spreadsheet',accept:{'text/csv':['.csv'],'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['.xlsx']}}],
    });
    const id = crypto.randomUUID();
    if (await syncOrderFile(await handle.getFile(),{handle,id})) {
      await orderFileAccess('readwrite',{id,handle}).catch(() => {});
    }
  } catch (error) {
    if (error.name === 'SecurityError' || error.name === 'NotSupportedError') $('batch-file').click();
    else if (error.name !== 'AbortError') orderSyncError(error);
  } finally {
    choosingOrderFile = false;
  }
});
$('batch-file').addEventListener('change',async event => {
  const file = event.currentTarget.files[0];
  event.currentTarget.value = '';
  if (!file) return;
  try {
    if (await syncOrderFile(file)) $('batch-import-status').textContent += ' Saved copy. Choose Change file to pick a newer version.';
  } catch (error) {
    orderSyncError(error);
  }
});
$('orders-sync-sample').addEventListener('click',async () => {
  if (state.batchImportedAt) return;
  const destination = state.market.origin === 'Singapore' ? 'Thailand' : 'Singapore';
  const sample = state.catalogue.find(product => product.name === sampleProduct.name) ?? state.catalogue[0];
  const escaped = '"' + sample.name.replaceAll('"','""') + '"';
  const csv = 'Order ID,Product,Qty,Destination,Revenue\nSAMPLE-001,' + escaped + ',2,' + destination + ',30\n';
  try {
    await syncOrderFile(new File([csv],'Sample-order.csv',{type:'text/csv'}),{sample:true});
  } catch (error) {
    orderSyncError(error);
  }
});

$('catalogue-product').addEventListener('change',() => renderCatalogue());
function saveCatalogueProduct(form, oldName, status) {
  const data = Object.fromEntries(new FormData(form));
  const name = data.name.trim();
  const key = normalize(name);
  if (!key || state.catalogue.some(product => product.name !== oldName && normalize(product.name) === key)) {
    status.textContent = 'Enter a unique product name.';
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
  renderCatalogue(name);
  applyState();
  return product;
}

$('batch-catalogue-form').addEventListener('submit',event => {
  event.preventDefault();
  const status = $('catalogue-status');
  const product = saveCatalogueProduct(event.currentTarget,$('catalogue-product').value,status);
  if (product) status.textContent = product.name + ' saved. Orders were checked against the updated catalogue.';
});

$('studio-add-product').addEventListener('click',() => {
  const dialog = $('studio-add-product-dialog');
  const status = $('studio-add-product-status');
  const form = cloneControls($('batch-catalogue-form'),$('studio-add-product-fields'),'studio-add-');
  form.querySelector('select').closest('label').remove();
  for (const input of form.querySelectorAll('input')) input.value = '';
  form.elements.fragility.value = 'glass';
  status.textContent = '';
  form.addEventListener('submit',event => {
    event.preventDefault();
    const product = saveCatalogueProduct(form,'',status);
    if (!product) return;
    dialog.close();
    const group = templateChoices().find(choice => choice.product.name === product.name);
    if (group) openGroup(group.key);
    $('studio-search').value = '';
    renderTemplateCards();
    $('studio-add-product').focus({preventScroll:true});
    showTemplateSuggestions(false);
  });
  dialog.showModal();
  form.elements.name.focus();
});

function showTemplateSuggestions(visible) {
  $('studio-search').setAttribute('aria-expanded',String(visible));
  $('studio-cards').hidden = !visible;
}

window.addEventListener('popstate',() => {
  const next = new URL(location.href).searchParams.get('template');
  if (next === templateParam) return;
  templateParam = studioFocus = next;
  scopeExample = false;
  resetPreview();
  renderBatch();
  if (next && location.hash === '#studio') selectStudioMode('batch');
});
$('analysis-example').addEventListener('click',() => {
  scopeExample = !scopeExample;
  resetPreview();
  renderStudio();
  if (scopeExample) selectStudioMode('batch');
});
$('studio-destination').addEventListener('change',renderAnalysis);
$('studio-view').addEventListener('change',() => {
  updateModelControls();
  showScene(true);
  renderBatchProduct();
});
$('studio').addEventListener('studiomodechange', event => {
  if (event.detail === 'batch') renderStudioPreview();
  else studio?.rotate(false);
});
$('studio-qty').addEventListener('change',event => {
  if (!event.currentTarget.checkValidity()) {
    event.currentTarget.value = studioData.qty;
    return;
  }
  previewQty = event.currentTarget.valueAsNumber;
  selectedItem = null;

  renderStudio();
  $('studio-box-status').textContent = previewQty === studioSelection().qty ? '' : 'Quantity preview. Imported order quantities stay as uploaded.';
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
    $('studio-box-status').textContent = 'This arrangement needs at least ' + dimensions(minimumCarton(design)) + ' inside the carton.';
    return;
  }
  carton.includesCradle = Boolean(design.cradle && form.has('includesCradle'));
  state.designs[key] = {...state.designs[key],carton};
  applyState();
  $('studio-settings-dialog').close();
  const status = $('studio-settings-result');
  status.textContent = 'Carton updated for ' + studioData.product.name + ' / ' + studioData.qty + ' units.';
  status.focus({preventScroll:true});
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
$('studio-layers').addEventListener('click',() => {exploded = !exploded; xray = false; showScene(true);});
$('studio-image').addEventListener('click',() => {
  if (!studioData) return;
  const url = baselineView ? baselineScene && studio?.snapshot() : studio?.reference(sceneConfig(),models.get(studioData.product.name)?.asset);
  if (!url) return;
  const ext = url.startsWith('data:image/png') ? 'png' : 'svg';
  const link = node('a',null,{href:url,download:'PackSafe-' + normalize(studioData.product.name) + '-' + (baselineView ? 'baseline-' + baselineView : studioData.qty) + '.' + ext});
  link.click();
});
$('studio-model-setup').addEventListener('click',() => {
  if (!scopeExample && studioData) {
    $('studio-model-target').textContent = studioData.product.name + ' / Review a photo, import or generate a model, then confirm its size. Saved changes apply to every template for this product.';
    openModelDialog(studioData.product);
  }
});

$('studio-preview-model').addEventListener('click',() => {
  batchModelDialog.close();
  $('studio-viewport').querySelector('[data-template-view="product"]').click();
  $('studio-viewport').scrollIntoView({block:'nearest'});
});
$('studio-import-model').addEventListener('click',() => {
  const input = $('batch-photo-model');
  if (!input) return;
  input.closest('details').open = true;
  input.focus();
  input.click();
});

$('studio-search').addEventListener('focus',() => showTemplateSuggestions(true));
$('studio-search').addEventListener('click',() => showTemplateSuggestions(true));
$('studio-search').addEventListener('input',() => {
  renderTemplateCards();
  showTemplateSuggestions(true);
});
$('studio-picker').addEventListener('focusout',event => {
  if (!event.currentTarget.contains(event.relatedTarget)) showTemplateSuggestions(false);
});
$('studio-picker').addEventListener('keydown',event => {
  if (event.key === 'Escape') {
    $('studio-search').focus({preventScroll:true});
    showTemplateSuggestions(false);
    event.preventDefault();
  } else if (event.key === 'ArrowDown' && event.target === $('studio-search')) {
    showTemplateSuggestions(true);
    $('studio-cards').querySelector('button')?.focus();
    event.preventDefault();
  }
});
$('studio-switch-template').addEventListener('click',() => {
  $('studio-settings-dialog').close();
  $('studio-search').focus();
  showTemplateSuggestions(true);
});
$('studio-manage-products').addEventListener('click',() => {
  $('studio-settings-dialog').close();
  $('studio-catalogue-dialog').showModal();
});
$('studio-use-fit').addEventListener('click',() => {
  const dimensions = minimumCarton(studioData.design);
  for (const [side,value] of Object.entries(dimensions)) field('studio-box-form',side).value = value;
});
for (const button of $('studio-viewport').querySelectorAll('.template-mode')) {
  const hint = $('studio-view-hint');
  const show = () => {hint.textContent = button.getAttribute('aria-label');};
  const restore = () => {hint.textContent = 'Drag to rotate / Scroll to zoom';};
  button.addEventListener('pointerenter',show);
  button.addEventListener('pointerleave',restore);
  button.addEventListener('focus',show);
  button.addEventListener('blur',restore);
}
$('studio-settings').addEventListener('click',() => $('studio-settings-dialog').showModal());
$('studio-rotate').addEventListener('click',event => {
  studio?.rotate(event.currentTarget.getAttribute('aria-pressed') !== 'true');
});
$('studio-measure').addEventListener('click',event => {
  const overlay = $('studio-model-size');
  overlay.hidden = !overlay.hidden;
  event.currentTarget.setAttribute('aria-pressed',String(!overlay.hidden));
});
const templateViewport = $('studio-viewport');

function updateFullscreenLabel() {
  const expanded = document.fullscreenElement === templateViewport || templateViewport.classList.contains('template-expanded');
  $('studio-fullscreen').textContent = expanded ? 'Back' : 'Fullscreen';
  $('studio-fullscreen').setAttribute('aria-pressed',String(expanded));
}

document.addEventListener('fullscreenchange',updateFullscreenLabel);
document.addEventListener('keydown',event => {
  if (event.key === 'Escape' && templateViewport.classList.contains('template-expanded')) {
    templateViewport.classList.remove('template-expanded');
    updateFullscreenLabel();
    $('studio-fullscreen').focus();
  }
});
$('studio-fullscreen').addEventListener('click',async () => {
  if (templateViewport.classList.contains('template-expanded')) {
    templateViewport.classList.remove('template-expanded');
  } else if (document.fullscreenElement === templateViewport) {
    await document.exitFullscreen();
  } else {
    try {
      await templateViewport.requestFullscreen();
    } catch {
      templateViewport.classList.add('template-expanded');
    }
  }
  updateFullscreenLabel();
});
$('studio-explode-spacing').addEventListener('input',() => showScene());
$('studio-protection-toggle').addEventListener('click',() => {
  protection = !protection;
  showScene();
});
$('studio-batch').addEventListener('click',event => {
  const button = event.target.closest('button');
  if (!button) return;
  const {templateView,templateCamera,templateZoom,templateCarton,templatePanel} = button.dataset;
  if (templateCamera) studio?.camera(templateCamera);
  if (templateZoom) studio?.zoom(Number(templateZoom));
  if (templateCarton || templateView) {
    if (!studioData) return;
    leaveBaseline();
    const select = $('studio-view');
    studio?.rotate(false);
    if (templateCarton) select.value = templateCarton;
    else if (templateView === 'product') select.value = 'asset';
    else if (select.value === 'asset') select.value = 'after';
    xray = templateView === 'xray';
    exploded = templateView === 'exploded';
    select.dispatchEvent(new Event('change'));
  }
  if (templatePanel) setTemplatePanel($('template-' + templatePanel).hidden ? templatePanel : undefined);
});

function leaveBaseline() {
  if (!baselineView) return;
  baselineView = undefined;
  baselineScene = undefined;
  showScene(true);
  describeModel();
}

$('studio-baseline-back').addEventListener('click',leaveBaseline);
$('studio-baseline-controls').addEventListener('click',async event => {
  const variant = event.target.closest('[data-baseline-view]')?.dataset.baselineView;
  if (!variant || !supportsBaseline() || !studio?.interactive) return;
  baselineView = variant;
  baselineScene = undefined;
  showScene();
  $('studio-asset-status').textContent = 'Loading original ' + variant + ' model...';
  try {
    if (!baselineLoads.has(variant)) baselineLoads.set(variant,loadBaselineScene(variant));
    const scene = await baselineLoads.get(variant);
    if (baselineView !== variant || !supportsBaseline()) return;
    baselineScene = scene;
    showScene(true);
    $('studio-asset-status').textContent = 'Original six-vase packing reference. Your current packing calculations still use the selected packing plan.';
  } catch (error) {
    baselineLoads.delete(variant);
    if (baselineView !== variant) return;
    leaveBaseline();
    $('studio-asset-status').textContent = error.message;
  }
});

function setTemplatePanel(panel) {
  for (const button of $('studio-batch').querySelectorAll('[data-template-panel]')) {
    const active = panel === button.dataset.templatePanel;
    button.setAttribute('aria-expanded',String(active));
    $('template-' + button.dataset.templatePanel).hidden = !active;
  }
}

$('studio-drop').addEventListener('click',() => {
  if (!studioData) return;
  if (!dropPanel) {
    dropPanel = cloneControls(dropSource,$('studio-drop-host'),'batch-');
    $('batch-drop-height').value = 100;
    setBatchDropProduct = setupDropLab(dropPanel,'batch-', {illustrateCrack:true});
    const reset = node('button','Reset replay',{type:'button'});
    const timeline = $('batch-drop-time');
    reset.addEventListener('click',() => {
      timeline.value = 0;
      timeline.dispatchEvent(new Event('input'));
    });
    $('batch-drop-replay').after(reset);
  }
  dropPanel.open = true;
  updateBatchDropProduct();
  dropPanel.scrollIntoView({block:'start'});
});

function updateBatchDropProduct() {
  if (!setBatchDropProduct || !studioData) return;
  const {product,design,record:source} = studioData;
  const record = models.get(product.name);
  if (record?.asset && record.artProduct !== product) {
    try {record.art = studio?.productArt(record.asset,product);}
    catch {record.art = null;}
    record.artProduct = product;
  }
  setBatchDropProduct({...product, grams:Math.round(product.weight * 1000),
    material:source?.material, art:record?.art, padThickness:design.padding, cradle:design.cradle, sleeve:design.sleeve});
}

function submitMarket(values) {
  scopeExample = false;
  state.market = {...values,confirmed:true};
  state.insightsMarketProduct = values.product;
  setForm('market-inputs',state.market);
  renderRates();
  applyState();
}
$('market-inputs').addEventListener('submit',event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget));
  for (const key of ['qty','revenue','declared','packaging','unitCost','outsideWidth','outsideDepth','outsideHeight']) {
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
  state.report = Object.fromEntries([...new FormData(event.currentTarget)].map(([key,value]) => [key,key === 'labourRate' && value === '' ? '' : Number(value)]));
  if (wasExample) renderStudio();
  else renderAnalysis();
  saveState();
});

$('header-notifications').querySelector('a').addEventListener('click',() => {
  $('header-notifications').open = false;
});
$('orders-run-ai').addEventListener('click',async () => {
  const action = $('orders-run-ai');
  action.disabled = true;
  const result = $('orders-ai-result');
  const status = $('orders-ai-status');
  result.hidden = false;
  $('orders-ai-checks').hidden = true;
  status.textContent = 'Checking the connected order file...';
  try {
    if (!connectedOrderFile && state.orderFileId) await restoringOrderSource;
    if (connectedOrderFile) {
      const permission = await connectedOrderFile.requestPermission({mode:'read'});
      if (permission !== 'granted') throw new Error('Allow access to the connected file to read its latest orders.');
      if (!await syncOrderFile(await connectedOrderFile.getFile(),{handle:connectedOrderFile,id:state.orderFileId})) return;
    }
    result.hidden = false;
    if (state.stockBatch) {
      const groups = stockGroups();
      const units = groups.reduce((sum,item) => sum + item.record.quantity,0);
      const weight = groups.reduce((sum,item) => sum + item.record.quantity * item.record.weight,0);
      const sizes = new Set(groups.map(item => dimensions(item.design.after))).size;
      const heaviest = groups.reduce((best,item) => item.record.weight > best.record.weight ? item : best);
      const missing = groups.filter(item => !item.record.fragility).map(item => item.product.name);
      status.textContent = count(units) + ' units analysed from ' + state.filename;
      const tips = [
        'Prepare ' + count(units) + ' cartons across ' + count(sizes) + ' inside sizes using one item per carton, and pack one sample of each size to check fit.',
        'The products weigh ' + count(weight) + ' kg in total before cartons and cushioning.',
        'Keep fragile rims and narrow sections clear of pressure. Check the cushioning for ' + heaviest.product.name + ' first. It is the heaviest unit at ' + count(heaviest.record.weight) + ' kg.',
        ...(missing.length ? ['Confirm fragility for ' + missing.join(' and ') + '. The plan assumes extra protection until confirmed.'] : []),
        'Customer order grouping, shipping, and profit cannot be calculated from this product-only file.',
      ];
      const list = $('orders-ai-checks');
      list.replaceChildren(...tips.map(tip => node('li',tip)));
      list.hidden = false;
      return;
    }
    const group = plan.groups.reduce((largest,current) => !largest || current.orders.length > largest.orders.length ? current : largest, null);
    if (!group) {
      status.textContent = parsed.issues[0]?.message ?? 'Connect an order file with valid orders to continue.';
      return;
    }
    const packing = packingComparison(group,group,group.orders[0].destination,false);
    await requestBatchReview(packing,'orders');
  } catch (error) {
    result.hidden = false;
    status.textContent = error.message || 'Could not refresh the connected file.';
  } finally {
    action.disabled = scopeExample || (!state.batchImportedAt && !plan.groups.length);
  }
});
const exteriorAxes = ['width','depth','height'];
const exteriorField = (side,axis) => side + axis[0].toUpperCase() + axis.slice(1);

function renderExteriorSettings(group,selection) {
  const form = $('insights-exterior-form');
  form.hidden = !group || scopeExample;
  if (form.hidden || !selection) return;
  const {design,qty} = selection;
  $('insights-exterior-context').textContent = group.product.name + ' / ' + qty +
    ' units. Enter all three measurements per carton. Blank fields clear a saved measurement.';
  for (const side of ['before','after']) {
    for (const axis of exteriorAxes) form.elements[exteriorField(side,axis)].value = design[side].exterior?.[axis] ?? '';
  }
}

function exteriorDraft() {
  const group = insightGroup();
  if (!group || scopeExample) return;
  const selection = studioData?.product === group.product ? studioData : group;
  const {design,qty,product} = selection;
  const fields = new FormData($('insights-exterior-form'));
  const exterior = {};
  for (const side of ['before','after']) {
    const measurements = exteriorAxes.map(axis => fields.get(exteriorField(side,axis)));
    if (measurements.every(value => value === '')) continue;
    if (!measurements.every((value,index) => value !== '' && Number(value) >= design[side][exteriorAxes[index]])) {
      throw new Error('Enter all three outside dimensions for the ' + (side === 'before' ? 'original' : 'optimised') +
        ' carton. Each must be at least the inside dimension.');
    }
    exterior[side] = {
      inside:Object.fromEntries(exteriorAxes.map(axis => [axis,design[side][axis]])),
      outside:Object.fromEntries(exteriorAxes.map((axis,index) => [axis,Number(measurements[index])])),
    };
  }
  return {key:designKey(product,qty),exterior};
}

function storeExterior(draft) {
  if (draft) state.designs[draft.key] = {...state.designs[draft.key],exterior:draft.exterior};
}

$('insights-exterior-form').addEventListener('submit',event => {
  event.preventDefault();
  const status = $('insights-exterior-status');
  try {
    storeExterior(exteriorDraft());
    applyState();
    status.textContent = 'Carton measurements saved.';
  } catch (error) {
    status.textContent = error.message;
  }
});

$('insights-settings-open').addEventListener('click',() => $('insights-settings').showModal());
$('insights-save-settings').addEventListener('click',() => {
  const forms = ['market-inputs','report-inputs','market-profiles','insights-exterior-form'].map($);
  for (const form of forms) {
    if (!form.hidden && !form.checkValidity()) {
      for (let parent = form.parentElement; parent && parent !== $('insights-settings'); parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS') parent.open = true;
      }
      form.reportValidity();
      return;
    }
  }
  try {
    storeExterior(exteriorDraft());
  } catch (error) {
    forms[3].closest('details').open = true;
    $('insights-exterior-status').textContent = error.message;
    return;
  }
  // Save the displayed freight rates against their current origin before changing origin.
  forms[2].requestSubmit();
  forms[0].requestSubmit();
  forms[1].requestSubmit();
  $('insights-settings').close();
});
$('batch-review').addEventListener('click',async () => {
  renderAnalysis();
  const group = insightGroup();
  if (!group) return;
  state.lastBusinessAnalysis = {batch:state.batchImportedAt ?? state.filename, time:new Date().toISOString()};
  saveState();
  renderInsightsSource();
  const packing = packingComparison() ?? (group.orders.length ? packingComparison(group,group,group.orders[0].destination,false) : undefined);
  if (packing && marketScenario().financials) await requestBatchReview(packing,'analysis');
  else $('batch-review-status').textContent = 'Analysis updated. Rule-based recommendations use the available packing data.';
});

async function requestBatchReview(packing, surface) {
  if (!packing) return;
  reviewRequest?.abort();
  const request = new AbortController();
  reviewRequest = request;
  const [best,next] = marketRows;
  const figures = {
    packing: {qty:packing.qty, fragile:packing.product.fragility !== 'sturdy', destination:packing.destination,
      costBefore:packing.costBefore, costAfter:packing.costAfter, volumeSaved:packing.volume},
    market: {destination:best.destination, contribution:best.contribution, nextContribution:next?.contribution ?? best.contribution,
      verified:Boolean(best.verification?.origin && best.verification?.documents)},
    business: {orders: (scopeExample ? reportDefaults : state.report).monthly,
      monthlyGain:reportNumbers.gain, monthlyAfter:reportNumbers.monthlyAfter, breakEven:reportNumbers.breakEven},
    cradleCostsPending: !$('analysis-cradle-note').hidden,
    invalidRows: scopeExample ? 0 : Math.min(parsed.issues.length,5000),
    ...(surface === 'orders' ? {batch:{
      orders:parsed.orders.length,
      units:parsed.orders.reduce((total,order) => total + order.qty,0),
      cartonSizes:new Set(plan.groups.map(group => dimensions(group.design.after))).size,
    }} : {}),
  };
  const status = $(surface === 'orders' ? 'orders-ai-status' : 'batch-review-status');
  const list = $(surface === 'orders' ? 'orders-ai-checks' : 'batch-review-list');
  $('batch-review').disabled = true;
  $('orders-run-ai').disabled = true;
  if (surface === 'orders') list.hidden = true;
  status.textContent = surface === 'orders' ? 'Local AI is reviewing the synced batch and packing plan...' : 'Local AI is reviewing the carton, market and business estimates…';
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
    if (surface === 'orders') {
      status.textContent = 'Local AI is offline. Batch calculations are ready.';
      const {orders,units,cartonSizes} = figures.batch;
      const steps = [
        'Prepare ' + count(orders) + ' cartons across ' + count(cartonSizes) + ' sizes for ' + count(units) + ' items.',
        'Use the materials totals and check one packed sample against its 3D guide.',
      ];
      if (parsed.issues.length) steps.unshift(count(parsed.issues.length) + ' rows were excluded from the packing plan.');
      list.replaceChildren(...steps.map(step => node('li',step)));
      list.hidden = false;
    } else status.textContent = 'Local AI is offline. Showing rule-based recommendations from your batch.';
  } finally {
    if (reviewRequest === request) {
      reviewRequest = undefined;
      $('batch-review').disabled = !insightGroup();
      $('orders-run-ai').disabled = scopeExample || (!state.batchImportedAt && !plan.groups.length);
    }
  }
}

options(field('market-inputs','origin'),countries,state.market.origin);
renderCatalogue(sampleProduct.name);
setForm('market-inputs',state.market);
setForm('report-inputs',state.report);
renderRates();
renderBatch();
if (!state.batchImportedAt && state.filename === "100-order demo") void openPreparedBatch({onlyIfEmpty:true});
const restoringOrderSource = state.orderFileId ? orderFileAccess('readonly').then(saved => {
  if (saved?.id === state.orderFileId) {
    connectedOrderFile = saved.handle;
    $('orders-source-state').textContent = 'Connected spreadsheet';
  }
}).catch(() => {}) : Promise.resolve();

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

function restoreComparisonLink() {
  if (['#markets','#reports'].includes(location.hash)) location.replace('#analysis');
}
window.addEventListener('hashchange',restoreComparisonLink);
restoreComparisonLink();

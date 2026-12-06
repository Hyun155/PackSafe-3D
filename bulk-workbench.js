import {bundledCartons} from './bulk-carton-assets.js';
import {bubbleWrapBaseline,calibrateBulkModel,defaultBulkLimits,parseBulkRows,planBulkCarton} from './bulk-packing.js';
import {calibratedAsset,assembleBulkCarton,readBulkGlb,disposeBulkModel,writeBulkGlb} from './bulk-models.js';
import {csv,packBulkOutputs,storeZip} from './bulk-export.js';
import {batchModelDraft,readBulkState,saveBulkState} from './cutaway-cache.js';
import {cloneControls} from './scoped-controls.js';
import {createCartonModelView} from './batch-studio.js';
import {setupPhotoWorkflow} from './photo-workflow.js';
import {defaultProfiles,shipping} from './batch-engine.js';
import {setupDropLab} from './drop-lab.js';
import {Box3,Group,Vector3,Mesh,BoxGeometry,MeshStandardMaterial} from 'three';

let dropLab, dropProduct;
const dropContent=document.getElementById('bulk-drop-content');

async function updateDropComparison({item,model,pack,plan}) {
  const key=JSON.stringify([item,plan]);
  if (dropProduct?.key===key && dropProduct.model===model && dropProduct.pack===pack) return;
  const previous=dropProduct;
  const selection={key,model,pack};
  dropProduct=selection;
  dropContent.hidden=!plan;
  $('bulk-drop-empty').hidden=Boolean(plan);
  if (!plan) {dropLab?.pause(); previous?.dispose?.(); return;}
  const source=$('studio-drop-template').content.firstElementChild;
  dropLab ??= setupDropLab(cloneControls(source,dropContent,'bulk-'),'bulk-');
  const dimensions=model?.calibration.dimensions ?? {width:item.length,depth:item.width,height:item.height};
  const product={...dimensions,name:item.name,grams:Math.round(item.weight*1000),
    units:plan?.capacity ?? 1, cartonSize:plan?.box,
    cushionCm:plan ? plan.pad+plan.liner : undefined,
    fragility:item.grade>=4?'delicate':item.grade>=3?'glass':'sturdy'};
  dropLab.setProduct(product);
  previous?.dispose?.();
  if (!plan || (!pack && !model)) return;
  let dispose;
  try {
    const loaded=await readBulkGlb(pack ? await cartonFile(pack,'cutaway') : model.file);
    dispose=()=>disposeBulkModel(loaded.scene);
    if (dropProduct!==selection) {dispose(); return;}
    let carton=loaded.scene;
    if (pack) {
      const layers=new Map();
      carton.traverse(node=>{
        const name=node.name.replaceAll('_',' ');
        const layer=/^Base pad\b/i.test(name)?'pad':/^Interior bottom bubble pad$/i.test(name)?'liner':null;
        if (layer && !layers.has(layer)) layers.set(layer,new Box3().setFromObject(node,true).getSize(new Vector3()).y*100);
      });
      product.cushionCm=[...layers.values()].reduce((sum,n)=>sum+n,0)||undefined;
      const sample=extractCartonItem(carton);
      if (sample) {
        const size=new Box3().setFromObject(sample,true).getSize(new Vector3());
        if (size.x>0 && size.y>0 && size.z>0) {
          sample.scale.set(1/size.x,1/size.y,1/size.z);
          product.asset=new Group();
          product.asset.add(sample);
        }
      }
    } else {
      const asset=calibratedAsset(loaded,model.calibration);
      const assembly=assembleBulkCarton(item,plan,asset,'cutaway');
      carton=assembly.base;
      const fitted=asset.clone(true);
      fitted.scale.set(100/dimensions.width,100/dimensions.height,100/dimensions.depth);
      const wrapper=asset.clone(false);
      wrapper.add(fitted);
      product.asset=wrapper;
      dispose=()=>{assembly.dispose();disposeBulkModel(loaded.scene);};
    }
    product.cartonScene=carton;
    product.cartonSize=plan.box;
    dropLab.setProduct(product);
    selection.dispose=dispose;
  } catch {
    dispose?.();
  }
}

const $ = id => document.getElementById(id);
const status = $('bulk-status');
const dialog = $('bulk-model-dialog');
const viewButtons = [...$('bulk-views').querySelectorAll('button')];
const oauthKey = 'packsafe-bulk-model-return';
const sizes = box => box.map(n=>Number(n.toFixed(2))).join(' × ');
const views = ['open','cutaway','sealed'];
const records = new Map();
const imported = new Map();
const layouts = new Map();
let items=[], issues=[], limit={...defaultBulkLimits};
let selected=null, view='cutaway', scenes=[], previewSequence=0, dialogState, exporting=false;
const viewers=new Map();
const signature = item => JSON.stringify([item.key,item.name,item.length,item.width,item.height,item.material,item.rating]);
const modelFor = item => records.get(signature(item));
function importedFor(item) {
  const match=imported.get(item.key) ?? (!modelFor(item) ? bundledCartons[item.key] : undefined);
  if (match?.entry.name.toLowerCase()===item.name.toLowerCase() && match.entry.gross+.001>=match.entry.capacity*item.weight) return match;
}

async function cartonFile(pack,view) {
  const file=pack.files[view];
  if (typeof file!=='string') return file;
  const response=await fetch(file);
  if (!response.ok) throw new Error('The '+view+' carton file could not be loaded.');
  return response.blob();
}

function extractCartonItem(scene) {
  const item=new Group();
  scene.traverse(node=>{
    if (!node.isMesh || !/(?:^|[^a-z0-9])unit[ _-]*0*1(?:$|[^a-z0-9])/i.test(node.name)) return;
    node.updateWorldMatrix(true,false);
    const copy=node.clone(false);
    node.matrixWorld.decompose(copy.position,copy.quaternion,copy.scale);
    item.add(copy);
  });
  if (!item.children.length) return null;
  const bounds=new Box3().setFromObject(item,true);
  const center=bounds.getCenter(new Vector3());
  item.position.sub(new Vector3(center.x,bounds.min.y,center.z));
  const centered=new Group();
  centered.add(item);
  return centered;
}

function cell(row,tag,value) {
  const element=document.createElement(tag);
  if (tag==='th') element.scope='row';
  if (value instanceof Node) element.append(value);
  else element.textContent=value;
  row.append(element);
  return element;
}

function save() {
  void saveBulkState({items,issues,limit,selected,records:[...records],imported:[...imported],layouts:[...layouts]})
    .catch(()=>{status.textContent='The results are available in this tab. Browser storage could not save them for the next visit.';});
}

function importedPlan(item, record) {
  const {capacity,box,gross}=record.entry;
  const units=item.quantity%capacity;
  const tare=Math.max(0,gross-capacity*item.weight);
  return {capacity,box,count:Math.ceil(item.quantity/capacity),fullCount:Math.floor(item.quantity/capacity),
    full:{units:capacity,gross,tare:Math.round(tare*1000)/1000},partial:units?{units,gross:null,tare:null}:null};
}

function scenario(item) {
  const model=modelFor(item);
  const pack=importedFor(item);
  const layout=layouts.get(signature(item));
  if (pack) return {item,plan:importedPlan(item,pack),pack,model,layout};
  return {item,model,plan:planBulkCarton(item,limit,model?.calibration.size,layout),layout};
}

const {layers,thicknessCm}=bubbleWrapBaseline;
const baselineNote='The demo Before carton uses '+layers+' bulky bubble-wrap layers per item, adding '+
  (layers*thicknessCm)+' cm of modeled wrap on each side at the same item count.';
$('bulk-baseline-note').textContent=baselineNote;

function beforeCarton({item,model,plan}) {
  if (!plan) return;
  const layout={method:'bubble',targetUnits:plan.capacity};
  return planBulkCarton(item,limit,model?.calibration.size,layout) ??
    planBulkCarton(item,{maxSide:Infinity,maxGross:Infinity},model?.calibration.size,layout);
}

const demoFreight=defaultProfiles('Malaysia').Singapore;
const currency=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'});

const deliveryTaxRates={
  Singapore:{name:'GST',rate:9,source:'https://www.iras.gov.sg/taxes/goods-services-tax-%28gst%29/basics-of-gst/current-gst-rates'},
  Thailand:{name:'VAT',rate:7,source:'https://market.sec.or.th/public/idisc/Download?FILEID=dat%2Fnews%2F202611%2F0016NWS161120261709201570E.pdf#page=9'},
  Indonesia:{name:'effective VAT for non-luxury goods',rate:11,source:'https://www.pajak.go.id/id/peraturan/53ZYSA5XlX'},
  Philippines:{name:'VAT',rate:12,source:'https://customs.gov.ph/estimator/'},
};
const demoBillableWeightDifference=18;
const taxForm=$('bulk-tax-form');
const deliveryProfiles=defaultProfiles('Malaysia');
for (const country of Object.keys(deliveryTaxRates)) taxForm.elements.destination.add(new Option(country,country));

taxForm.addEventListener('change',()=>{$('bulk-tax-results').hidden=true;});
taxForm.addEventListener('submit',event=>{
  event.preventDefault();
  const item=items.find(item=>item.key===selected);
  const destination=taxForm.elements.destination.value;
  const tax=deliveryTaxRates[destination];
  if (!item || !tax) return;
  const run=scenario(item);
  const {plan}=run;
  const profile=deliveryProfiles[destination];
  const table=document.createElement('table');
  const header=table.createTHead().insertRow();
  for (const label of ['Packing method','Billable weight','Freight','Tax on freight','Freight + tax','Freight + tax per item']) {
    cell(header,'th',label).scope='col';
  }
  const body=table.createTBody();
  if (plan) {
    const [width,depth,height]=plan.box;
    const afterWeight=shipping({width,depth,height},plan.full.gross,profile).billable;
    for (const [label,billable] of [['Before',afterWeight+demoBillableWeightDifference],['After',afterWeight]]) {
      const freightCents=Math.round(billable*profile.rate*100);
      const taxCents=Math.round(freightCents*tax.rate/100);
      const total=(freightCents+taxCents)/100;
      const row=body.insertRow();
      cell(row,'th',label);
      for (const value of [billable+' kg',currency.format(freightCents/100),currency.format(taxCents/100),
        currency.format(total),currency.format(total/plan.capacity)]) cell(row,'td',value);
    }
  }
  $('bulk-tax-table').replaceChildren(...(body.rows.length?[table]:[]));
  $('bulk-tax-source').href=tax.source;
  $('bulk-tax-status').textContent=body.rows.length
    ? item.name+' · '+destination+' · '+tax.rate+'% '+tax.name+' · '+currency.format(profile.rate)+' per billable kg'
    : 'The selected product needs a carton plan to estimate delivery tax.';
  $('bulk-tax-results').hidden=false;
});

function estimateCartons(plan,item,materialRate,freight) {
  const [width,depth,height]=plan.box;
  const packCost=load=>{
    const tare=load.tare ?? plan.full.tare;
    const gross=load.gross ?? tare+load.units*item.weight;
    const transport=shipping({width,depth,height},gross,freight);
    return Math.round((tare*materialRate+transport.amount)*100);
  };
  const full=packCost(plan.full);
  const partial=plan.partial ? packCost(plan.partial) : null;
  return {full,partial,total:full*plan.fullCount+(partial ?? 0)};
}

function downloadAnalysis() {
  if (!items.length) return;
  const materialRate=8;
  const freight=demoFreight;
  const columns=['SKU','Product','Ordered units','Units per full box','Full boxes','Partial boxes',
    'Before full box (RM)','After full box (RM)','Before partial box (RM)','After partial box (RM)',
    'Before total (RM)','After total (RM)','Savings (RM)','Status','Before box L × W × H (cm)','After box L × W × H (cm)',
    'Before shipment volume (L)','After shipment volume (L)','Shipment volume reduction (%)'];
  const moneyColumns=new Set([6,7,8,9,10,11,12]);
  let beforeTotal=0, afterTotal=0, units=0, fullBoxes=0, partialBoxes=0, priced=0;
  let beforeLitres=0, afterLitres=0;
  const volumeReduction=(before,after)=>Math.round((1-after/before)*1000)/10;
  const rows=items.map(item=>{
    const run=scenario(item);
    const after=run.plan;
    const before=beforeCarton(run);
    units+=item.quantity;
    if (!before || !after) return [item.sku,item.name,item.quantity,...Array(10).fill(null),'No matched carton plan',...Array(5).fill(null)];
    const baseline=estimateCartons(before,item,materialRate,freight);
    const optimized=estimateCartons(after,item,materialRate,freight);
    beforeTotal+=baseline.total;
    afterTotal+=optimized.total;
    fullBoxes+=after.fullCount;
    partialBoxes+=Number(Boolean(after.partial));
    priced++;
    const beforeVolume=before.box.reduce((volume,side)=>volume*side,before.count)/1000;
    const afterVolume=after.box.reduce((volume,side)=>volume*side,after.count)/1000;
    beforeLitres+=beforeVolume;
    afterLitres+=afterVolume;
    const outside=before.longest>limit.maxSide || before.full.gross>limit.maxGross;
    return [item.sku,item.name,item.quantity,after.capacity,after.fullCount,Number(Boolean(after.partial)),
      baseline.full,optimized.full,baseline.partial,optimized.partial,baseline.total,optimized.total,
      baseline.total-optimized.total,outside?'Before carton exceeds planning limits':'Estimated',
      sizes(before.box),sizes(after.box),Number(beforeVolume.toFixed(2)),Number(afterVolume.toFixed(2)),
      volumeReduction(beforeVolume,afterVolume)];
  });
  const difference=beforeTotal-afterTotal;
  const totals=['','Total',units,null,fullBoxes,partialBoxes,null,null,null,null,
    priced ? beforeTotal : null,priced ? afterTotal : null,priced ? difference : null,priced+' of '+items.length+' products priced',
    null,null,priced?Number(beforeLitres.toFixed(2)):null,priced?Number(afterLitres.toFixed(2)):null,
    priced?volumeReduction(beforeLitres,afterLitres):null];
  const basis=baselineNote+' Materials at RM '+materialRate.toFixed(2)+'/kg of packaging. Freight at RM '+freight.rate.toFixed(2)+
    '/billable kg, using the higher of packed and volumetric weight (cm³ ÷ '+freight.divisor+'), rounded up to '+freight.increment+
    ' kg. Imported partial cartons use the full carton’s packaging weight. Service fees and taxes are excluded.';
  const table=document.createElement('table');
  const header=table.createTHead().insertRow();
  columns.forEach(label=>{cell(header,'th',label).scope='col';});
  const body=table.createTBody();
  const footer=table.createTFoot();
  function addRow(section,values) {
    const row=section.insertRow();
    values.forEach((value,index)=>cell(row,index===1?'th':'td',
      value===null?'—':moneyColumns.has(index)?currency.format(value/100):value));
  }
  rows.forEach(row=>addRow(body,row));
  addRow(footer,totals);
  $('bulk-cost-table').replaceChildren(table);
  $('bulk-cost-total').textContent=priced
    ? (difference>=0?'Estimated savings: ':'Estimated cost increase: ')+currency.format(Math.abs(difference)/100)+
      ' · '+volumeReduction(beforeLitres,afterLitres)+'% less shipment volume · '+priced+' of '+items.length+' products priced.'
    : 'No products could be priced.';
  $('bulk-cost-basis').textContent=basis;
  $('bulk-cost-results').hidden=false;
  $('bulk-cost-title').focus();

  const exportColumns=[0,1,2,3,4,6,7,10,11,12];
  const csvHeader=exportColumns.map(index=>columns[index]);
  const csvRows=[...rows,totals].map(row=>exportColumns.map(index=>{
    const value=row[index];
    return moneyColumns.has(index) && value!==null ? value/100 : value;
  }));
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv([csvHeader,...csvRows])],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='PackSafe-order-packaging-analysis.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60_000);
}

$('bulk-download-analysis').addEventListener('click',downloadAnalysis);

function hideCostAnalysis() {
  $('bulk-cost-results').hidden=true;
}


window.addEventListener('hashchange',()=>{
  if (['#analysis','#planning-limits','#carton-summary'].includes(location.hash)) dropLab?.pause();
});

function selectProduct(key) {
  selected=key;
  render();
  save();
}

function render() {
  $('bulk-tax-results').hidden=true;
  const runs=items.map(item=>scenario(item));
  if (!items.some(item=>item.key===selected)) selected=items[0]?.key ?? null;
  $('bulk-content').hidden=!items.length;
  $('bulk-export').disabled=exporting||!items.length;
  $('bulk-download-analysis').disabled=!items.length;
  const list=$('bulk-issues');
  list.hidden=!issues.length;
  list.replaceChildren(...issues.slice(0,30).map(issue=>{
    const li=document.createElement('li'); li.textContent=issue; return li;
  }));
  $('bulk-table').hidden=!items.length;
  $('bulk-table-empty').hidden=Boolean(items.length);
  if (!items.length) return;
  const template=$('bulk-template');
  template.replaceChildren(...items.map(item=>new Option(item.name,item.key)));
  template.value=selected;
  const table=document.createElement('table');
  const caption=table.createCaption();
  const units=items.reduce((sum,item)=>sum+item.quantity,0);
  const cartons=runs.reduce((sum,{plan})=>sum+(plan?.count??0),0);
  caption.textContent=units+' ordered units · '+cartons+' planned cartons'+(runs.some(run=>!run.plan)?' · some products need different limits':'');
  const header=table.createTHead().insertRow();
  for (const text of ['Product','Fragility','Carton split','Closed L × W × H','Full gross','Model status']) cell(header,'th',text).scope='col';
  const body=table.createTBody();
  for (const {item,plan,pack,model} of runs) {
    const row=body.insertRow();
    const button=document.createElement('button');
    button.type='button'; button.textContent=item.name;
    button.setAttribute('aria-pressed',String(item.key===selected));
    button.addEventListener('click',()=>{
      selectProduct(item.key);
      window.addEventListener('hashchange',()=>$('bulk-template').focus(),{once:true});
      location.hash='#bulk';
    });
    cell(row,'th',button);
    cell(row,'td',item.rating+(item.inferred?' · inferred from '+item.material:''));
    cell(row,'td',plan ? (plan.fullCount?plan.fullCount+' × '+plan.capacity:'')+(plan.partial?(plan.fullCount?' + ':'')+'1 × '+plan.partial.units:'') : 'No fit');
    cell(row,'td',plan?sizes(plan.box)+' cm':'—');
    cell(row,'td',plan?plan.full.gross.toFixed(3)+' kg':'—');
    cell(row,'td',pack?Object.keys(pack.files).length+' imported views':model?'Calibrated GLB':'Needs photo or GLB');
  }
  $('bulk-table').replaceChildren(table);
  const active=runs.find(run=>run.item.key===selected);
  void updateDropComparison(active);
  renderProductAnalysis(active);
  void preview(active);
}

function renderProductAnalysis({item,model}) {
  $('bulk-product-title').textContent=item.name;
  const metrics=document.createElement('dl');
  const [length,height,width]=model?.calibration.size ?? [item.length,item.height,item.width];
  const rows=[
    ['Product size',sizes([length,width,height])+' cm'],
    ['Unit weight',item.weight+' kg'],
    ['Fragility',item.rating+(item.inferred?' · inferred':'')],
  ];
  for (const [name,value] of rows) {
    cell(metrics,'dt',name);
    cell(metrics,'dd',value);
  }
  $('bulk-product-metrics').replaceChildren(metrics);
}

function cartonMetrics(key,plan) {
  const metrics=$('bulk-'+key+'-metrics');
  metrics.replaceChildren();
  const dimensions=plan?.box ?? [];
  const labels=['Box length','Box width','Box height','Packed box weight','Items per full carton','Cartons for this order'];
  const values=plan ? [...dimensions.map(value=>value+' cm'),plan.full.gross.toFixed(3)+' kg',plan.capacity,plan.count] : [];
  labels.forEach((label,index)=>{
    cell(metrics,'dt',label);
    cell(metrics,'dd',values[index] ?? 'Unavailable');
  });
}

async function preview({item,plan,pack,model}) {
  const request=++previewSequence;
  const activeView=view;
  const productOnly=activeView==='product';
  $('bulk-item-view').hidden=!productOnly;
  $('bulk-comparison').hidden=productOnly;
  for (const button of viewButtons) button.setAttribute('aria-pressed',String(button.dataset.bulkView===activeView));
  for (const viewer of viewers.values()) viewer?.show(null);
  scenes.forEach(dispose=>dispose());
  scenes=[];
  const before=beforeCarton({item,model,plan});
  $('bulk-before-limit').hidden=!before || (before.longest<=limit.maxSide && before.full.gross<=limit.maxGross);
  cartonMetrics('before',before);
  cartonMetrics('after',plan);
  const message=$('bulk-view-status');
  message.textContent='Loading preview…';

  const targets=productOnly ? [['item',null]] : [['before',before],['after',plan]];
  const displayView=productOnly ? null : activeView;
  const displayPromise=pack?.files[displayView] ? cartonFile(pack,displayView).then(readBulkGlb) : null;
  const samplePromise=!model && pack?.files.cutaway && activeView!=='sealed'
    ? (displayView==='cutaway' ? displayPromise : cartonFile(pack,'cutaway').then(readBulkGlb)) : null;
  const results=await Promise.allSettled([model ? readBulkGlb(model.file) : null,displayPromise,samplePromise]);
  const [bare,display,sample]=results.map(result=>result.status==='fulfilled'?result.value:null);
  const loaded=[...new Set([bare,display,sample].filter(Boolean))];
  if (request!==previewSequence) {
    loaded.forEach(result=>disposeBulkModel(result.scene));
    return;
  }
  scenes.push(...loaded.map(result=>()=>disposeBulkModel(result.scene)));
  const extracted=sample ? extractCartonItem(sample.scene) : null;
  const asset=bare ? calibratedAsset(bare,model.calibration) : extracted ?? new Group();
  if (!bare && !extracted) {
    const geometry=new BoxGeometry(item.length/100,item.height/100,item.width/100);
    const material=new MeshStandardMaterial({color:0x7892ad});
    const proxy=new Mesh(geometry,material);
    proxy.position.y=item.height/200;
    asset.add(proxy);
    scenes.push(()=>{geometry.dispose(); material.dispose();});
  }
  const notes=[];
  if (!bare && !extracted && (productOnly || activeView!=='sealed')) notes.push('Using an item placeholder sized from the CSV where a product model is unavailable.');
  if (!productOnly && targets.some(([,carton])=>!carton)) notes.push('A carton layout is unavailable for one or more methods.');
  if (productOnly && extracted) notes.push('Item mesh extracted from the supplied carton view.');
  if (displayView && pack && !pack.files[displayView]) notes.push('No optimized '+displayView+' carton file was supplied.');
  if (results.some(result=>result.status==='rejected')) notes.push('A saved model could not be loaded.');
  try {
    const previews=[];
    for (const [key,carton] of targets) {
      if (!productOnly && !carton) continue;
      if (!viewers.has(key)) viewers.set(key,createCartonModelView($('bulk-'+key+'-canvas')));
      const viewer=viewers.get(key);
      if (!viewer) continue;
      if (productOnly) previews.push({viewer,base:asset});
      else if (key==='after' && display) previews.push({viewer,base:display.scene});
      else if (key!=='after' || !pack) {
        const assembly=assembleBulkCarton(item,carton,asset,activeView);
        scenes.push(()=>assembly.dispose());
        previews.push({viewer,base:assembly.base});
      }
    }
    const sharedSpan=productOnly || !previews.length ? undefined : Math.max(...previews.map(({base})=>
      new Box3().setFromObject(base).getSize(new Vector3()).length()));
    for (const {viewer,base} of previews) viewer.show(base,sharedSpan);
    if (targets.some(([key])=>viewers.has(key) && !viewers.get(key))) notes.push('WebGL is unavailable.');
    message.textContent=notes.join(' ');
  } catch(error) {
    message.textContent=error.message || 'This view could not be shown.';
  }
}

function openModel(item,photo) {
  if (dialogState?.item!==item) {
    const state={item};
    dialogState=state;
    const root=cloneControls($('studio-model-template').content.firstElementChild,$('bulk-model-mount'),'bulk-photo-');
    const input=id=>root.querySelector('#bulk-photo-'+id);
    const draft=batchModelDraft('bulk:'+signature(item));
    const scale=document.createElement('div'); scale.className='bulk-calibration';
    scale.innerHTML='<label><input type="checkbox"> Swap model length and width</label><label><input type="checkbox"> Allow scaling each axis to the CSV dimensions</label>';
    const [rotate,exact]=scale.querySelectorAll('input');
    const saved=modelFor(item);
    rotate.checked=Boolean(saved?.calibration.rotate);
    exact.checked=saved?.calibration.method==='axis scaling';
    input('analyze-photo-model').before(scale);
    input('analyze-photo-model').textContent='Use model for this product';
    input('photo-title').textContent='Photo and calibration';
    input('connect-hi3d').href='/api/hi3d/oauth/login?studio=batch';
    input('connect-hi3d').addEventListener('click',()=>{
      sessionStorage.removeItem('packsafe-batch-model-return');
      sessionStorage.setItem(oauthKey,item.key);
    });
    state.workflow=setupPhotoWorkflow({root,prefix:'bulk-photo-',context:{name:item.name,taskKey:'bulk-'+encodeURIComponent(signature(item)),
      height:item.height,grams:Math.round(item.weight*1000),protection:item.grade>=4?'delicate':item.grade>=3?'fragile':'standard'},
      cache:{...draft,async read(){return await draft.read() ?? (saved && {id:'confirmed',file:saved.file});}},
      async loadModel(file){
        const model=await readBulkGlb(file);
        try {
          if (model.header.asset?.extras?.sealedOuterDimensionsCm || model.scene.children.some(child=>child.userData.sealedOuterDimensionsCm)) {
            throw new Error('This GLB contains a packed carton. Use a bare product model here.');
          }
          return model.size;
        } finally {
          disposeBulkModel(model.scene);
        }
      },
      calibrateModel(bounds){
        try {return calibrateBulkModel(item,bounds,{rotate:rotate.checked,exact:exact.checked});}
        catch (error) {return {error:error.message};}
      },
      forgetModel(){},clearPhotoPlan(){},
      analyzeProduct(details,file){
        if (!file || !items.includes(item)) return false;
        records.set(signature(item),{file,calibration:details.calibration});
        imported.delete(item.key);
        hideCostAnalysis();
        if (selected===item.key) view='cutaway';
        save(); render();
        status.textContent='Model calibrated for '+item.name+'. Carton views are ready if the plan fits.';
        return true;
      },
      afterAnalyze(){if (dialogState===state) dialog.close();},
    });
    for (const id of ['photo-protection','scale-source','product-height','photo-weight']) {
      const element=input(id); element.closest('label').hidden=true; element.disabled=true;
    }
    input('scale-help').textContent='Target from CSV: '+sizes([item.length,item.width,item.height])+' cm (length × width × height). Start with the product upright.';
  }
  if (photo) void dialogState.workflow.loadPhoto(photo);
  $('bulk-dialog-product').textContent=item.name+' · '+item.weight+' kg · '+item.rating+' fragility';
  if (!dialog.open) dialog.showModal();
}

let importSequence=0;
async function importCsv(file,request) {
  try {
    if (!file || !/\.csv$/i.test(file.name) || file.size>3*1024*1024) throw new Error('Choose a CSV under 3 MB.');
    const text=await file.text();
    const sheet=window.XLSX.read(text,{type:'string',raw:true,FS:',',sheetRows:5002});
    const rows=window.XLSX.utils.sheet_to_json(sheet.Sheets[sheet.SheetNames[0]],{header:1,defval:'',blankrows:true});
    const result=parseBulkRows(rows);
    if (request!==importSequence) return;
    if (!result.items.length) throw new Error(result.issues[0] || 'The CSV contains no product rows.');
    hideCostAnalysis();
    items=result.items; issues=result.issues; selected=items[0].key; dialogState=null;
    status.textContent=file.name+' · '+items.length+' product'+(items.length===1?'':'s')+' imported.';
    render(); save();
    return true;
  } catch(error) {if (request===importSequence) status.textContent=error.message;}
  return false;
}

let queuedPhotos=[];
const photoKey=value=>value.trim().normalize('NFKC').toLowerCase();

function openNextPhoto() {
  const next=queuedPhotos.shift();
  if (!next) return;
  selectProduct(next.item.key);
  openModel(next.item,next.photo);
}

dialog.addEventListener('close',openNextPhoto);

async function importFiles(files) {
  const request=++importSequence;
  const csv=files.filter(file=>/\.csv$/i.test(file.name));
  const photos=files.filter(file=>/\.(jpe?g|png|webp)$/i.test(file.name));
  if (csv.length>1 || csv.length+photos.length!==files.length) {
    status.textContent='Choose up to one CSV and JPG, PNG, or WebP pictures.';
    return;
  }
  if (csv.length && !await importCsv(csv[0],request)) return;
  if (request!==importSequence || !photos.length) return;
  if (!items.length) {
    status.textContent='Upload a CSV with product details to attach these pictures.';
    return;
  }
  const assigned=new Set(), unmatched=[];
  queuedPhotos=[];
  for (const photo of photos) {
    const key=photoKey(photo.name.replace(/\.[^.]+$/,''));
    const sku=items.find(item=>photoKey(item.sku)===key);
    const names=items.filter(item=>photoKey(item.name)===key);
    const item=sku ?? (names.length===1 ? names[0] : null) ??
      (photos.length===1 && (!csv.length || items.length===1) ? items.find(item=>item.key===selected) : null);
    if (!item || assigned.has(item.key)) {
      unmatched.push(photo.name);
      continue;
    }
    assigned.add(item.key);
    queuedPhotos.push({item,photo});
  }
  status.textContent=[
    csv.length ? status.textContent : '',
    queuedPhotos.length ? queuedPhotos.length+' product photo'+(queuedPhotos.length===1?'':'s')+' ready for model setup.' : '',
    unmatched.length ? 'Use one photo named after each SKU. Unmatched or duplicate: '+unmatched.join(', ')+'.' : '',
  ].filter(Boolean).join(' ');
  openNextPhoto();
}

async function exportBatch() {
  exporting=true;
  $('bulk-export').disabled=true;
  const exportMethod='optimized';
  const runs=items.map(item=>scenario(item)), data=[];
  const exportLimit={...limit}, exportIssues=[...issues];
  try {
    for (const run of runs) {
      const {item,model,pack,plan}=run;
      const entry={item,plan,calibration:model?.calibration};
      data.push(entry);
      if (pack) {
        try {
          const files=await Promise.all(Object.keys(pack.files).map(async view=>[view,await cartonFile(pack,view)]));
          Object.assign(entry,{source:'imported carton views',views:Object.fromEntries(files)});
          const missing=views.filter(view=>!pack.files[view]);
          if (missing.length) entry.issue='Missing carton views: '+missing.join(', ')+'.';
        } catch(error) {entry.issue=error.message;}
        continue;
      }
      if (!plan || !model) {entry.issue=plan?'A calibrated product model is required.':'No carton fits the planning limits.'; continue;}
      status.textContent='Exporting carton models for '+item.name+'…';
      let loaded;
      try {
        loaded=await readBulkGlb(model.file);
        const asset=calibratedAsset(loaded,model.calibration);
        entry.bare=await writeBulkGlb(asset);
        const files={};
        for (const view of views) {
          const carton=assembleBulkCarton(item,plan,asset,view);
          try {files[view]=await writeBulkGlb(carton.base);}
          finally {carton.dispose();}
        }
        Object.assign(entry,{source:'generated carton views',views:files});
      } catch(error) {entry.issue=error.message || 'Model export failed.';}
      finally {if (loaded) disposeBulkModel(loaded.scene);}
    }
    const zip=await storeZip(packBulkOutputs(data,{...exportLimit,packingMethod:exportMethod},exportIssues));
    const url=URL.createObjectURL(zip);
    const link=document.createElement('a');
    link.href=url; link.download='PackSafe-'+exportMethod+'-packaging.zip';
    document.body.append(link); link.click(); link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60_000);
    const count=data.filter(entry=>views.every(view=>entry.views?.[view])).length;
    status.textContent='Packaging ZIP prepared · '+count+' complete view '+(count===1?'set':'sets')+'. Pending products are listed in the order report.';
  } catch(error) {status.textContent=error.message;}
  finally {exporting=false; $('bulk-export').disabled=!items.length;}
}

$('bulk-files').addEventListener('change',event=>{
  const files=[...event.target.files];
  event.target.value='';
  if (files.length) void importFiles(files);
});
$('bulk-limits').addEventListener('submit',event=>{
  event.preventDefault();
  hideCostAnalysis();
  limit={maxSide:$('bulk-side').valueAsNumber,maxGross:$('bulk-gross').valueAsNumber};
  render(); save();
  $('planning-limits-status').textContent='Planning limits updated for newly calculated cartons.';
});
$('bulk-limits').addEventListener('input',()=>{$('planning-limits-status').textContent='';});
$('bulk-template').addEventListener('change',event=>selectProduct(event.target.value));
for (const button of viewButtons) button.addEventListener('click',()=>{
  view=button.dataset.bulkView;
  const item=items.find(item=>item.key===selected);
  if (item) void preview(scenario(item));
});
$('bulk-export').addEventListener('click',()=>{if (!exporting) void exportBatch();});

const savedState=await readBulkState().catch(()=>null);
if (!importSequence && Array.isArray(savedState?.items)) {
  ({items,issues,limit,selected}=savedState);
  for (const [id,model] of savedState.records??[]) records.set(id,model);
  for (const [id,record] of savedState.imported??[]) imported.set(id,record);
  for (const [id,layout] of savedState.layouts??[]) layouts.set(id,layout);
}
$('bulk-side').value=limit.maxSide;
$('bulk-gross').value=limit.maxGross;
render();
if (location.hash==='#studio-batch') {
  const target=sessionStorage.getItem(oauthKey);
  sessionStorage.removeItem(oauthKey);
  const item=items.find(item=>item.key===target);
  if (item) {selected=item.key; render(); location.replace('#bulk'); openModel(item);}
}

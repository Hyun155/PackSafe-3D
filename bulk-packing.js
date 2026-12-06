const normalize = value => String(value ?? '').trim().toLowerCase().normalize('NFKC');
const num = value => Number(value);
const ceilHalf = value => Math.ceil((value - 1e-9) * 2) / 2;
const roundKg = value => Math.round(value * 1000) / 1000;
export const viewFields = {open:'open_model',cutaway:'cutaway_model',sealed:'closed_model'};
export const defaultBulkLimits = {maxSide:70,maxGross:15};

function protection(material, provided) {
  const kind = normalize(material);
  const inferred = /glass|porcelain/.test(kind) ? 'Very High'
    : /ceramic|stoneware/.test(kind) ? 'High'
    : /metal|steel|wood|plastic|rubber|paper|silicone/.test(kind) ? 'Medium' : 'High';
  const rating = provided || inferred;
  const levels = {'low':1,'sturdy':1,'medium':2,'medium-high':3,'high':3,'fragile':3,'very high':4,'extra fragile':4};
  return {rating,grade:levels[normalize(rating)] ?? 4,inferred:!provided};
}

export function parseBulkRows(rows) {
  const first = rows.findIndex(row => row.some(cell => String(cell ?? '').trim()));
  const names = (rows[first] ?? []).map(normalize);
  const columns = ['sku','item_name','length_cm','width_cm','height_cm','weight_kg','quantity','quantiity','material','fragility'];
  const indexes = Object.fromEntries(columns.map(name => [name,names.indexOf(name)]));
  const missing = ['length_cm','width_cm','height_cm','weight_kg','material'].filter(name => indexes[name] < 0);
  if (indexes.sku < 0 && indexes.item_name < 0) missing.push('sku or item_name');
  if (indexes.quantity < 0 && indexes.quantiity < 0) missing.push('quantity');
  if (missing.length) throw new Error('Missing CSV columns: ' + missing.join(', ') + '.');
  if (rows.length - first > 5001) throw new Error('Use up to 5,000 product rows.');
  const items = new Map(), rejected = new Set(), issues = [];
  for (let index = first + 1; index < rows.length; index++) {
    const row = rows[index];
    if (!row.some(cell => String(cell ?? '').trim())) continue;
    const get = key => String(row[indexes[key]] ?? '').trim();
    const name = get('item_name') || get('sku');
    const sku = get('sku') || name.match(/\(Item\s+([A-Za-z0-9_-]+)\)$/i)?.[1] || name;
    const key = normalize(sku);
    const length = num(get('length_cm')), width = num(get('width_cm')), height = num(get('height_cm'));
    const weight = num(get('weight_kg')), quantity = num(get('quantity') || get('quantiity'));
    const material = get('material');
    const rating = get('fragility');
    const conflict = get('quantity') && get('quantiity') && num(get('quantity')) !== num(get('quantiity'));
    if (!name || !material || ![length,width,height,weight].every(value => Number.isFinite(value) && value > 0) ||
        Math.min(length,width,height) < .1 || Math.max(length,width,height) > 150 ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000 || conflict) {
      issues.push('Row ' + (index + 1) + ' has conflicting or invalid product details.');
      continue;
    }
    const item = {sku,key,name,length,width,height,weight,quantity,material,...protection(material,rating)};
    const prior = items.get(key);
    if (prior && (['name','length','width','height','weight','material','rating','inferred'].some(field => prior[field] !== item[field]) || prior.quantity + quantity > 10000)) {
      issues.push('SKU ' + sku + ' has conflicting rows or more than 10,000 units.');
      items.delete(key);
      rejected.add(key);
    } else if (!rejected.has(key)) items.set(key,prior ? {...prior,quantity:prior.quantity+quantity} : item);
  }
  return {items:[...items.values()],issues};
}

export function calibrateBulkModel(item, bounds, {rotate = false, exact = false} = {}) {
  const target = [item.length,item.height,item.width];
  const measured = [rotate ? bounds.z : bounds.x,bounds.y,rotate ? bounds.x : bounds.z];
  if (!measured.every(value => Number.isFinite(value) && value > 0)) throw new Error('This GLB has no usable dimensions.');
  const scales = target.map((value,i) => value/measured[i]);
  const uniform = Math.max(...scales);
  const deviation = uniform/Math.min(...scales) - 1;
  if (deviation > .05 && !exact) throw new Error('Model proportions differ by ' + Math.round(deviation*100) + '%. Check the model orientation, or approve axis scaling.');
  if (deviation > .25) throw new Error('Model proportions differ by more than 25%. Use a better upright model or correct the CSV measurements.');
  const sized = exact && deviation > .05 ? target : measured.map((value,i) => Math.max(target[i],value*uniform));
  return {size:sized,dimensions:{width:sized[0],height:sized[1],depth:sized[2]},rotate,
    method:exact && deviation > .05 ? 'axis scaling' : 'uniform scaling',target,source:measured,
    scale:exact && deviation > .05 ? scales.map(value=>value/100) : [uniform/100,uniform/100,uniform/100]};
}

export const bubbleWrapBaseline = {layers:3, thicknessCm:2.5};

export function planBulkCarton(item, limits = defaultBulkLimits, dimensions, layout = {}) {
  const {length,width,height,weight,quantity,grade} = item;
  const {targetUnits} = layout;
  const maxUnits = targetUnits ?? Math.min(quantity,layout.maxUnits ?? quantity);
  const maxColumns = layout.arrangement === 'paired' ? 2 : 30;
  const [l,h,w] = dimensions ?? [length,height,width];
  const bubbleLayers = layout.method === 'bubble' ? bubbleWrapBaseline.layers : 0;
  const wrap = bubbleLayers ? bubbleLayers*bubbleWrapBaseline.thicknessCm : [0,.35,.6,1,1.25][grade];
  const pad = bubbleLayers ? wrap : [.0,.6,1,1.5,2][grade];
  const liner = grade >= 3 ? .5 : .3;
  const divider = bubbleLayers ? 0 : .3, wall = .45;
  const sideVoid = bubbleLayers ? 3 : 0;
  const topVoid = bubbleLayers ? 4 : 0;
  const containment = /sambal|sauce|oil|liquid|jam|honey|juice|syrup|paste/i.test(item.name + ' ' + item.material);
  const cellLength = l+2*wrap+.25, cellWidth = w+2*wrap+.25;
  let best;
  for (let columns = 1; columns <= Math.min(maxColumns,maxUnits); columns++) {
    const boxLength = ceilHalf(columns*cellLength+(columns-1)*divider+2*(wall+liner+sideVoid));
    if (boxLength > limits.maxSide) break;
    const firstRowCount = targetUnits ? Math.ceil(targetUnits/columns) : 1;
    const lastRowCount = targetUnits ? firstRowCount : Math.min(30,Math.floor(maxUnits/columns));
    for (let rows = firstRowCount; rows <= lastRowCount; rows++) {
      const capacity = targetUnits ?? rows*columns;
      if (weight*capacity >= limits.maxGross) break;
      const boxWidth = ceilHalf(rows*cellWidth+(rows-1)*divider+2*(wall+liner+sideVoid));
      const boxHeight = ceilHalf(h+2*pad+2*(wall+liner)+.65+topVoid);
      const longest = Math.max(boxLength,boxWidth,boxHeight);
      if (longest > limits.maxSide) break;
      const horizontal = boxLength*boxWidth;
      const vertical = 2*(boxLength+boxWidth)*boxHeight;
      const carton = (vertical+4*horizontal)*.000065;
      const bubble = (vertical+2*horizontal)*.000015;
      const separation = (columns-1)*boxWidth+(rows-1)*boxLength;
      const dividers = divider ? separation*h*.00006 : 0;
      const pairOfPads = bubbleLayers ? 0 : cellLength*cellWidth*.00007*(pad/1.5);
      const wrapArea = Array.from({length:bubbleLayers},(_,layer)=>{
        const expansion=2*(layer+.5)*bubbleWrapBaseline.thicknessCm;
        const length=l+expansion, width=w+expansion, height=h+expansion;
        return 2*(length*width+length*height+width*height);
      }).reduce((sum,area)=>sum+area,0);
      const sleeve = bubbleLayers ? wrapArea*.000015 : 2*(l+w)*h*.000038*(wrap/.8);
      const fixed = carton+bubble+dividers+.035;
      const planLoad = loaded => {
        const materials = [
          {name:'Corrugated carton',kg:carton}, {name:'Interior bubble liner',kg:bubble},
          {name:'Paperboard dividers',kg:dividers}, {name:bubbleLayers?'Three bubble-wrap layers':'Honeycomb sleeves',kg:sleeve*loaded},
          {name:'Base and top pads',kg:pairOfPads*capacity},
          {name:'Fitted empty-cell spacers',kg:bubbleLayers ? 0 : (sleeve+.035)*(capacity-loaded)},
          {name:'Tape and label',kg:.035},
          ...(containment ? [{name:'Sealed secondary pouches and absorbent',kg:.022*loaded}] : []),
        ];
        const tare = fixed+pairOfPads*capacity+sleeve*loaded+(bubbleLayers ? 0 : (sleeve+.035)*(capacity-loaded))+(containment ? .022*loaded : 0);
        return {units:loaded,tare:roundKg(tare),gross:roundKg(tare+loaded*weight),materials:materials.filter(m=>m.kg>0).map(m=>({...m,kg:roundKg(m.kg)}))};
      };
      const full = planLoad(capacity);
      const remainder = quantity%capacity;
      const partial = remainder ? planLoad(remainder) : null;
      if (Math.max(full.gross,partial?.gross ?? 0) > limits.maxGross) continue;
      const count = Math.ceil(quantity/capacity);
      const volume = count*horizontal*boxHeight;
      if (best && (count > best.count || (count === best.count && (volume > best.volume || (volume === best.volume && longest >= best.longest))))) continue;
      best = {count,capacity,rows,columns,volume,longest,full,partial,fullCount:Math.floor(quantity/capacity),
        box:[boxLength,boxWidth,boxHeight],size:[l,h,w],cellLength,cellWidth,wrap,pad,liner,divider,wall,containment,bubbleLayers};
    }
  }
  return best;
}

export function readViewsManifest(data) {
  if (data?.schema_version !== '1.0' || !Array.isArray(data.items) || !data.items.length || data.items.length > 1000) {
    throw new Error('Select a PackSafe views manifest with schema version 1.0.');
  }
  const keys = new Set();
  return data.items.map(entry => {
    const {sku,item_name,units_per_full_box:capacity,estimated_full_box_gross_kg:gross} = entry ?? {};
    const box = [entry?.closed_outer_length_cm,entry?.closed_outer_width_cm,entry?.closed_outer_height_cm];
    const filenames = Object.fromEntries(Object.entries(viewFields).map(([view,key])=>[view,entry?.[key]]));
    const safeName = value => typeof value === 'string' && /^[^\\/:\u0000-\u001f]{1,220}\.glb$/i.test(value) && !value.startsWith('.');
    if (typeof sku !== 'string' || !sku.trim() || keys.has(normalize(sku)) || typeof item_name !== 'string' || !item_name.trim() ||
        !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 10000 || ![gross,...box].every(n=>Number.isFinite(n)&&n>0) ||
        !Object.values(filenames).every(safeName) || new Set(Object.values(filenames)).size !== 3) throw new Error('A manifest row has invalid dimensions, an invalid model filename, or a duplicate SKU.');
    keys.add(normalize(sku));
    return {sku,key:normalize(sku),name:item_name,capacity,box,gross,filenames};
  });
}

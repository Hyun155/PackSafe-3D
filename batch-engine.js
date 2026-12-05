import {cradleEnvelope} from './suspension-cradle.js';
import {protectionLevels} from './products.js';

export const countries = ['Malaysia', 'Singapore', 'Thailand', 'Indonesia', 'Vietnam', 'Philippines'];
export const sampleProduct = {name: 'Life Sos Cili', width: 7, depth: 7, height: 21, weight: .5, unitCost: 5, fragility: 'glass', packing: 'Upright bottles'};
export const headers = ['Order ID', 'Product', 'Qty', 'Destination', 'Revenue'];
const rates = [5, 6, 7.5, 8.75, 10, 11.25];
const examples = [12, 25, 30, 35, 40, 45];
const fees = [0, 2, 7, 12, 12, 17];
export function defaultProfiles(origin) {
  return Object.fromEntries(countries.filter(country => country !== origin).map(country => {
    const index = countries.indexOf(country);
    return [country, {rate: rates[index], flat: examples[index], divisor: 5000, increment: 1, duty: 0, tax: 0, fee: fees[index]}];
  }));
}

export function sampleOrders() {
  return Array.from({length: 100}, (_, index) => {
    const [qty, destination] = index < 30 ? [2, 'Singapore'] : index < 80 ? [4, 'Thailand'] : [6, 'Indonesia'];
    return {id: 'ORD' + String(index + 1).padStart(3, '0'), product: sampleProduct.name, qty, destination, revenue: qty * 15};
  });
}
const aliases = {
  id: ['orderid', 'order', 'ordernumber'], product: ['product', 'productname', 'sku'],
  qty: ['qty', 'quantity', 'units'], destination: ['destination', 'country', 'market'],
  revenue: ['revenue', 'revenuerm', 'ordervalue', 'sales'],
};
export const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .trim().replace(/[^\p{L}\p{N}]/gu, '');
const countryFor = new Map(countries.map(name => [normalize(name), name]));
for (const [code, name] of Object.entries({my: 'Malaysia', sg: 'Singapore', th: 'Thailand', id: 'Indonesia', vn: 'Vietnam', ph: 'Philippines', vietnam: 'Vietnam'})) countryFor.set(code, name);

export function parseOrders(rows, catalogue, origin) {
  const headerIndex = rows.findIndex(row => row.some(cell => String(cell ?? '').trim()));
  const column = (rows[headerIndex] ?? []).map(normalize);
  const map = Object.fromEntries(Object.entries(aliases).map(([key, names]) => [key, column.findIndex(cell => names.includes(cell))]));
  if (Object.values(map).some(index => index < 0)) return {orders: [], issues: [{row: 'Header', message: 'Use Order ID, Product, Qty, Destination and Revenue columns.'}]};
  const products = new Map(catalogue.map(product => [normalize(product.name), product.name]));
  if (products.has('lifesoscili')) products.set('lifesoscilisauce', products.get('lifesoscili'));
  const issues = [];
  const orders = [];
  const seen = new Set();
  for (const [index, row] of rows.slice(headerIndex + 1).entries()) {
    if (!row.some(cell => String(cell ?? '').trim())) continue;
    const field = key => String(row[map[key]] ?? '').trim();
    const id = field('id');
    const product = products.get(normalize(field('product')));
    const destination = countryFor.get(normalize(field('destination')));
    const qty = Number(field('qty'));
    const amount = field('revenue').replace(/^\s*(?:RM|MYR)\s*/i, '').replace(/,/g, '').trim();
    const revenue = /^\d+(\.\d{1,2})?$/.test(amount) ? Number(amount) : NaN;
    const idKey = id.toLowerCase();
    const errors = [];
    if (!id) errors.push('Missing order ID');
    if (id && seen.has(idKey)) errors.push('Duplicate order ID');
    if (id) seen.add(idKey);
    if (!product) errors.push('Product is missing from the catalogue: ' + (field('product') || 'blank'));
    if (!Number.isInteger(qty) || qty < 1 || qty > 12) errors.push('Quantity must be 1–12');
    if (!destination || destination === origin) errors.push('Choose a supported export destination different from the origin');
    if (!Number.isFinite(revenue) || revenue < 0) errors.push('Enter order revenue in MYR');
    if (errors.length) issues.push({row: headerIndex + index + 2, id, message: errors.join('. ') + '.'});
    else orders.push({id, product, qty, destination, revenue});
  }
  if (!orders.length && !issues.length) issues.push({row: 'Orders', message: 'The workbook has headers but no orders.'});
  return {orders, issues};
}

export function rowsForOrders(orders) {
  return [headers, ...orders.map(order => [order.id, order.product, order.qty, order.destination, order.revenue])];
}

export function groupOrders(orders, catalogue) {
  const products = new Map(catalogue.map(product => [product.name, product]));
  const groups = new Map();
  for (const order of orders) {
    const product = products.get(order.product);
    if (!product) continue;
    const key = JSON.stringify([product.name, order.qty, product.fragility, product.packing]);
    if (!groups.has(key)) groups.set(key, {key, product, qty: order.qty, orders: []});
    groups.get(key).orders.push(order);
  }
  return [...groups.values()].sort((a, b) => a.product.name.localeCompare(b.product.name) || a.qty - b.qty)
    .map((group, i) => ({...group, id: 'Template ' + (i + 1)}));
}

const standard = [
  {capacity: 2, width: 22, depth: 16, height: 25, materials: 6, tare: .35},
  {capacity: 4, width: 28, depth: 24, height: 26, materials: 8, tare: .5},
  {capacity: 6, width: 32, depth: 26, height: 27, materials: 9, tare: .55},
  {capacity: 12, width: 40, depth: 30, height: 28, materials: 11, tare: .65},
];
export function packingOptions(product, qty, arrangement = 'compact') {
  const padding = (product.modelReviewed
    ? protectionLevels[{sturdy:'standard',glass:'fragile',delicate:'delicate'}[product.fragility]].padding
    : product.fragility === 'delicate' ? 2 : 1) + (product.modelReviewed && product.weight >= 2 ? 1 : 0);
  const envelope = cradleEnvelope({...product, grams:product.weight * 1000, fromPhoto:true},padding);
  const cradle = envelope.cradle;
  const sleeve = cradle ? 0 : product.fragility === 'sturdy' ? .3 : .5;
  const slot = {width: envelope.width + 2 * sleeve, depth: envelope.depth + 2 * sleeve, height: envelope.height};
  const extent = rows => ({
    width: Math.max(...rows) * (slot.width + padding) + padding + 1,
    depth: padding + rows.length * (slot.depth + padding) + 1,
    height: slot.height + 2 * padding + 1,
  });
  const rowSizes = columns => Array.from({length: Math.ceil(qty / columns)}, (_, i) => Math.min(columns, qty - i * columns));
  // Each template contains one SKU, so varying its column count covers every useful footprint.
  const candidates = arrangement === 'paired' ? [rowSizes(2)] : Array.from({length:qty}, (_, i) => rowSizes(i + 1));
  candidates.sort((left,right) => {
    const a = extent(left);
    const b = extent(right);
    return a.width * a.depth - b.width * b.depth ||
      Math.max(a.width,a.depth) - Math.max(b.width,b.depth) ||
      b.width - a.width;
  });
  let rows = candidates[0];
  let stock;
  for (const box of standard) {
    if (box.capacity < qty) continue;
    const fit = candidates.find(candidate => {
      const needed = extent(candidate);
      return ['width','depth','height'].every(side => box[side] >= needed[side]);
    });
    if (!fit) continue;
    rows = fit;
    stock = box;
    break;
  }
  const needed = extent(rows);
  const after = stock ? {...stock} : {width: Math.ceil(needed.width), depth: Math.ceil(needed.depth), height: Math.ceil(needed.height), materials: 11, tare: .65};
  // The reference carton grows for items too large for the scope's four-bottle example.
  const before = {width: Math.max(40, after.width), depth: Math.max(35, after.depth),
    height: Math.max(30, after.height), materials: 6, tare: .6};
  return {before, after, needed, rows, padding, sleeve, slot, cradle, needsCradleQuote:Boolean(cradle)};
}

export function designFor(product, qty, saved) {
  const design = packingOptions(product, qty, saved?.arrangement);
  const carton = saved?.carton;
  if (carton && ['width', 'depth', 'height'].every(side => carton[side] >= design.needed[side])) {
    design.after = {...design.after, ...carton};
    design.needsCradleQuote = Boolean(design.cradle && !carton.includesCradle);
    for (const side of ['width', 'depth', 'height']) {
      design.before[side] = Math.max(design.before[side], design.needed[side]);
    }
  }
  for (const side of ['before','after']) {
    const measurement = saved?.exterior?.[side];
    const box = design[side];
    if (measurement && ['width','depth','height'].every(axis => measurement.inside[axis] === box[axis] &&
        Number.isFinite(measurement.outside[axis]) && measurement.outside[axis] >= box[axis])) {
      box.exterior = measurement.outside;
    }
  }
  return design;
}

export function shipping(box, actual, profile, quote = false) {
  const size = box.exterior ?? box;
  const volume = size.width * size.depth * size.height;
  const volumetric = volume / profile.divisor;
  const billable = Math.ceil((Math.max(actual, volumetric) - 1e-9) / profile.increment) * profile.increment;
  return {volume, actual, volumetric, billable, amount: quote ? profile.flat : billable * profile.rate};
}

export function costOrder({order, product, box, profile, terms, quote = false, declared = order.revenue}) {
  const freight = shipping(box, box.tare + product.weight * order.qty, profile, quote);
  const duty = declared * profile.duty / 100;
  const tax = (declared + freight.amount + duty) * profile.tax / 100;
  const sellerTax = terms === 'DDP' ? duty + tax : 0;
  const cost = product.unitCost * order.qty;
  const total = box.materials + freight.amount + profile.fee + sellerTax;
  return {...freight, packaging: box.materials, duty, tax, sellerTax, fee: profile.fee, total, cost,
    landed: declared + box.materials + freight.amount + profile.fee + duty + tax,
    contribution: order.revenue - cost - total};
}

export const designKey = (product, qty) => JSON.stringify([product.name, qty]);

export function analyse(orders, catalogue, profiles, terms, designs = {}) {
  const groups = groupOrders(orders, catalogue).map(group => ({
    ...group, design: designFor(group.product, group.qty, designs[designKey(group.product, group.qty)]),
  }));
  const details = groups.flatMap(group => group.orders.filter(order => profiles[order.destination]).map(order => {
    const options = {order, product: group.product, profile: profiles[order.destination], terms};
    return {order, template: group.id, before: costOrder({...options, box: group.design.before}), after: costOrder({...options, box: group.design.after})};
  }));
  return {groups, details};
}

export function totals(details) {
  const sum = (side, field) => details.reduce((value, row) => value + row[side][field], 0);
  return {orders: details.length, units: details.reduce((sum, row) => sum + row.order.qty, 0),
    saving: sum('before','total') - sum('after','total'),
    freight: sum('before','amount') - sum('after','amount'),
    packaging: sum('before','packaging') - sum('after','packaging'),
    beforeProfit: sum('before','contribution'), afterProfit: sum('after','contribution'),
    beforeVolume: sum('before','volume'), afterVolume: sum('after','volume'),
    beforeWeight: sum('before','actual'), afterWeight: sum('after','actual'),
    beforeBilled: sum('before','billable'), afterBilled: sum('after','billable'),
    beforeFreight: sum('before','amount'), afterFreight: sum('after','amount'),
    beforePackaging: sum('before','packaging'), afterPackaging: sum('after','packaging')};
}

export function business(total, {monthly, subscription, beforeMinutes, afterMinutes, hours, setupBefore, setupAfter, days = 22}) {
  const perOrder = total.orders ? total.saving / total.orders : 0;
  const average = value => total.orders ? value / total.orders : 0;
  const monthlyBefore = average(total.beforeProfit) * monthly;
  const monthlyAfter = average(total.afterProfit) * monthly - subscription;
  const gain = monthlyAfter - monthlyBefore;
  const capacity = (minutes, setup) => Math.max(0, Math.floor((hours * 60 - setup) / minutes));
  const capacityBefore = capacity(beforeMinutes, setupBefore);
  const capacityAfter = capacity(afterMinutes, setupAfter);
  return {monthlyBefore, monthlyAfter, gain, annual: gain * 12, perOrder,
    breakEven: perOrder > 0 ? Math.ceil(subscription / perOrder) : null,
    roi: subscription > 0 ? gain / subscription * 100 : null,
    capacityBefore, capacityAfter, dailyBefore: Math.floor(capacityBefore / days), dailyAfter: Math.floor(capacityAfter / days),
    timeSaved: (monthly * (beforeMinutes - afterMinutes) + setupBefore - setupAfter) / 60};
}


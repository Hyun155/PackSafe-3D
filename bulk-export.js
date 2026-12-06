import {viewFields} from './bulk-packing.js';

const encoder = new TextEncoder();
const crcTable = Uint32Array.from({length:256},(_,index)=>{
  let crc = index;
  for (let bit=0;bit<8;bit++) crc = (crc>>>1)^((crc&1) ? 0xedb88320 : 0);
  return crc;
});

export async function storeZip(entries) {
  if (entries.length>65535) throw new Error('Split this batch into smaller exports.');
  const chunks=[], directory=[];
  let offset=0, directorySize=0;
  for (const [path,content] of entries) {
    const name=encoder.encode(path);
    const data=typeof content==='string' ? encoder.encode(content) : new Uint8Array(await content.arrayBuffer());
    let crc=0xffffffff;
    for (const byte of data) crc=(crc>>>8)^crcTable[(crc^byte)&255];
    crc=(crc^0xffffffff)>>>0;
    const local=new Uint8Array(30+name.length), entry=new Uint8Array(46+name.length);
    const a=new DataView(local.buffer), b=new DataView(entry.buffer);
    const u16=(view,i,n)=>view.setUint16(i,n,true), u32=(view,i,n)=>view.setUint32(i,n,true);
    u32(a,0,0x04034b50); u16(a,4,20); u16(a,6,0x0800); u16(a,12,33);
    u32(a,14,crc); u32(a,18,data.length); u32(a,22,data.length); u16(a,26,name.length);
    local.set(name,30);
    u32(b,0,0x02014b50); u16(b,4,20); u16(b,6,20); u16(b,8,0x0800); u16(b,14,33);
    u32(b,16,crc); u32(b,20,data.length); u32(b,24,data.length); u16(b,28,name.length); u32(b,42,offset);
    entry.set(name,46);
    chunks.push(local,data);
    directory.push(entry);
    offset+=local.length+data.length;
    directorySize+=entry.length;
    if (offset+directorySize>800_000_000) throw new Error('Split this batch into smaller exports (800 MB per ZIP).');
  }
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,entries.length,true); end.setUint16(10,entries.length,true);
  end.setUint32(12,directorySize,true); end.setUint32(16,offset,true);
  return new Blob([...chunks,...directory,end.buffer],{type:'application/zip'});
}

export function csv(rows) {
  return rows.map(row=>row.map(value=>{
    let string=String(value ?? '');
    if (typeof value==='string' && /^[\s]*[=+\-@]/.test(string)) string="'"+string;
    return '"'+string.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n')+'\r\n';
}

export function packBulkOutputs(data, limits, issues) {
  const files=[], manifest=[], orders=[], cartons=[];
  for (const [index,{item,plan,views,bare,source,calibration,issue}] of data.entries()) {
    const slug=item.sku.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'sku';
    const id=String(index+1).padStart(3,'0')+'-'+slug;
    const order={sku:item.sku,item_name:item.name,material:item.material,fragility:item.rating,fragility_source:item.inferred?'inferred':'provided',
      order_units:item.quantity,model_status:source ?? 'pending',issue:issue ?? null,calibration:calibration ?? null};
    orders.push(order);
    if (!plan) continue;
    [order.outer_length_cm,order.outer_width_cm,order.outer_height_cm]=plan.box;
    Object.assign(order,{units_per_full_box:plan.capacity,boxes_required:plan.count,full_box_count:plan.fullCount,
      units_in_partial_box:plan.partial?.units??0,estimated_full_box_gross_kg:plan.full.gross,estimated_full_box_packaging_kg:plan.full.tare??null,
      estimated_partial_box_gross_kg:plan.partial?.gross??null,estimated_partial_box_packaging_kg:plan.partial?.tare??null,
      full_box_materials:plan.full.materials??null,partial_box_materials:plan.partial?.materials??null});
    if (views) {
      const row={sku:item.sku,item_name:item.name,units_per_full_box:plan.capacity,
        closed_outer_length_cm:plan.box[0],closed_outer_width_cm:plan.box[1],closed_outer_height_cm:plan.box[2],estimated_full_box_gross_kg:plan.full.gross};
      for (const [view,key] of Object.entries(viewFields)) {
        if (!views[view]) continue;
        row[key]=id+'-'+view+'.glb';
        files.push(['website/'+row[key],views[view]]);
      }
      if (Object.values(viewFields).every(key=>row[key])) manifest.push(row);
      order.views=row;
    }
    if (bare) {
      order.item_model='items/'+id+'.glb';
      files.push([order.item_model,bare]);
    }
    if (cartons.length+plan.count>50000) throw new Error('Split this batch into exports with at most 50,000 cartons.');
    for (let n=1;n<=plan.count;n++) {
      const partial=n>plan.fullCount;
      const load=partial ? plan.partial : plan.full;
      cartons.push({carton_id:id+'-'+String(n).padStart(4,'0'),sku:item.sku,type:partial?'partial':'full',units:load.units,
        empty_cells:plan.capacity-load.units,outer_length_cm:plan.box[0],outer_width_cm:plan.box[1],outer_height_cm:plan.box[2],
        payload_kg:Math.round(load.units*item.weight*1000)/1000,estimated_packaging_kg:load.tare??null,estimated_gross_kg:load.gross??null,
        geometry_model:order.views?.closed_model ? 'website/'+order.views.closed_model : null,
        model_load:order.views?.closed_model ? (partial ? 'full shell reference only' : 'full') : null});
    }
  }
  const orderHeaders=['sku','item_name','material','fragility','fragility_source','order_units','units_per_full_box','boxes_required','full_box_count',
    'units_in_partial_box','outer_length_cm','outer_width_cm','outer_height_cm','estimated_full_box_packaging_kg','estimated_full_box_gross_kg',
    'estimated_partial_box_packaging_kg','estimated_partial_box_gross_kg','model_status','item_model','issue'];
  const cartonHeaders=['carton_id','sku','type','units','empty_cells','outer_length_cm','outer_width_cm','outer_height_cm','payload_kg',
    'estimated_packaging_kg','estimated_gross_kg','geometry_model','model_load'];
  const canonical = (keys, rows) => csv([keys,...rows.map(row=>keys.map(key=>row[key]))]);
  const details={schema_version:'1.0',units:{length:'cm',mass:'kg'},assumptions:{limits,
    method:'Single-SKU upright cartons. Local plans minimize carton count, then total outer volume, then longest side. Imported cartons use supplied estimates.',
    tare:'Estimated from carton and lining area, dividers, wrap, pads, tape, optional containment, and spacers. Weigh a packed sample.'},
    totals:{ordered_units:orders.reduce((sum,row)=>sum+row.order_units,0),planned_cartons:cartons.length,complete_view_sets:manifest.length},issues,items:orders,cartons};
  files.unshift(['website/hi3d-packsafe-views.json',JSON.stringify({schema_version:'1.0',items:manifest},null,2)],
    ['hi3d-packsafe-order.json',JSON.stringify(details,null,2)],['hi3d-packsafe-order.csv',canonical(orderHeaders,orders)],
    ['hi3d-packsafe-cartons.csv',canonical(cartonHeaders,cartons)]);
  return files;
}

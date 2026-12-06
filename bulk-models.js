import {createBubbleWrap} from './bubble-wrap-view.js';
import * as THREE from 'three';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {GLTFExporter} from './vendor/GLTFExporter.js';

export async function readBulkGlb(file) {
  if (!file || file.size > 100*1024*1024 || file.size < 20) throw new Error('Choose a self-contained GLB under 100 MB.');
  const buffer = await file.arrayBuffer();
  const bytes = new DataView(buffer);
  const jsonSize = bytes.getUint32(12,true);
  if (bytes.getUint32(0,true)!==0x46546c67 || bytes.getUint32(4,true)!==2 || bytes.getUint32(8,true)!==file.size ||
      bytes.getUint32(16,true)!==0x4e4f534a || jsonSize>file.size-20) throw new Error('The file is not a valid GLB 2.0 model.');
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,jsonSize)));
  if ([...(header.images ?? []),...(header.buffers ?? [])].some(value => value.uri && !value.uri.startsWith('data:'))) {
    throw new Error('The GLB references external files. Export a self-contained GLB.');
  }
  const {scene} = await new GLTFLoader().parseAsync(buffer,'');
  let geometry = 0;
  scene.traverse(object=>{if (object.isMesh) geometry++;});
  const bounds = new THREE.Box3().setFromObject(scene,true);
  const size = bounds.getSize(new THREE.Vector3());
  if (!geometry || ![size.x,size.y,size.z].every(value=>Number.isFinite(value)&&value>0)) throw new Error('The GLB has no usable 3D bounds.');
  return {scene,header,bounds,size};
}

export function disposeBulkModel(root) {
  const resources = new Set();
  root.traverse(object=>{
    if (!object.isMesh) return;
    resources.add(object.geometry);
    for (const material of [object.material].flat()) {
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
      resources.add(material);
    }
  });
  for (const resource of resources) resource.dispose();
}

export function calibratedAsset(model, calibration) {
  const original = model.scene.clone(true);
  const oriented = new THREE.Group();
  oriented.add(original);
  if (calibration.rotate) oriented.rotation.y = Math.PI / 2;
  const scaled = new THREE.Group();
  scaled.scale.fromArray(calibration.scale);
  scaled.add(oriented);
  const bounds = new THREE.Box3().setFromObject(scaled,true);
  const center = bounds.getCenter(new THREE.Vector3());
  scaled.position.set(-center.x,-bounds.min.y,-center.z);
  const asset = new THREE.Group();
  asset.name = 'Calibrated product';
  asset.userData.sparc3dPhysicalUnits = {version:1,unit:'meter'};
  asset.add(scaled);
  return asset;
}

function fitWrapInsideCarton(sheets, length, width, height, wall, liner) {
  const inset = wall+liner+.05;
  const min = new THREE.Vector3(-length/2+inset,inset,-width/2+inset);
  const max = new THREE.Vector3(length/2-inset,height-wall-.05,width/2-inset);
  const available = max.clone().sub(min);
  const bounds = new THREE.Box3();
  const size = new THREE.Vector3();
  for (const sheet of sheets.children) {
    bounds.setFromObject(sheet).getSize(size);
    const scale = Math.min(1,available.x/size.x,available.y/size.y,available.z/size.z);
    if (scale<1) {
      sheet.scale.multiplyScalar(scale);
      bounds.setFromObject(sheet);
    }
    sheet.position.x += THREE.MathUtils.clamp(0,min.x-bounds.min.x,max.x-bounds.max.x);
    sheet.position.y += THREE.MathUtils.clamp(0,min.y-bounds.min.y,max.y-bounds.max.y);
    sheet.position.z += THREE.MathUtils.clamp(0,min.z-bounds.min.z,max.z-bounds.max.z);
  }
}

export function assembleBulkCarton(item, plan, asset, view) {
  const base = new THREE.Group();
  base.name = item.sku + ' ' + view + ' carton';
  base.userData = {packSafeSKU:item.sku,viewState:view,unitsPerBox:plan.capacity,
    sealedOuterDimensionsCm:{length:plan.box[0],width:plan.box[1],height:plan.box[2]},
    estimatedGrossKg:plan.full.gross,weightBasis:'planning estimate',sparc3dPhysicalUnits:{version:1,unit:'meter'}};
  const geometry = new THREE.BoxGeometry(1,1,1);
  const color = rgb => new THREE.MeshStandardMaterial({color:rgb,roughness:.88});
  const board = color(0xae7b4c), inner = color(0xb6c8c3), wrap = color(0xd3ae76),
    pad = color(0xbfa173), separator = color(0xc89659), tape = color(0xe8bd78);
  const bag = new THREE.MeshStandardMaterial({color:0x9cd4e5,transparent:true,opacity:.25,depthWrite:false});
  const owned = [board,inner,wrap,pad,separator,tape,bag];
  const wrapGeometry = [];
  const block = (name,material,l,h,w,x,y,z) => {
    const cube = new THREE.Mesh(geometry,material);
    cube.name = name;
    cube.scale.set(l/100,h/100,w/100);
    cube.position.set(x/100,y/100,z/100);
    base.add(cube);
    return cube;
  };
  const [l,w,h] = plan.box;
  const {wall,liner,cellLength,cellWidth,columns,rows,divider,containment} = plan;
  const insideL = l-2*wall, insideW = w-2*wall;
  const frontHeight = view === 'cutaway' ? h*.17 : h-2*wall;
  block('Carton bottom',board,l,wall,w,0,wall/2,0);
  block('Left wall',board,wall,h-2*wall,w,-(l-wall)/2,h/2,0);
  block('Right wall',board,wall,h-2*wall,w,(l-wall)/2,h/2,0);
  block('Rear wall',board,insideL,h-2*wall,wall,0,h/2,-(w-wall)/2);
  block('Front wall',board,insideL,frontHeight,wall,0,wall+frontHeight/2,(w-wall)/2);
  if (view === 'sealed') {
    block('Closed flaps',board,l,wall,w,0,h-wall/2,0);
    block('Seam tape',tape,l,.04,4,0,h+.02,0);
  } else {
    const angle = Math.PI/3.4;
    const flap = insideW*.42;
    for (const side of [-1,1]) {
      if (view!=='cutaway' || side<0) {
        block(side<0?'Rear flap':'Front flap',board,l,wall,flap,0,h+flap*Math.sin(angle)/2,side*(w/2+flap*Math.cos(angle)/2)).rotation.x = -side*angle;
      }
      block(side<0?'Left flap':'Right flap',board,flap,wall,w,side*(l/2+flap*Math.cos(angle)/2),h+flap*Math.sin(angle)/2,0).rotation.z = side*angle;
    }
    block('Bubble liner base',inner,insideL,liner,insideW,0,wall+liner/2,0);
    block('Bubble liner rear',inner,insideL-2*liner,h-2*wall,liner,0,h/2,-insideW/2+liner/2);
    block('Bubble liner front',inner,insideL-2*liner,frontHeight,liner,0,wall+frontHeight/2,insideW/2-liner/2);
    for (const side of [-1,1]) block('Bubble liner side '+side,inner,liner,h-2*wall,insideW,side*(insideL-liner)/2,h/2,0);
    const pitchL = cellLength+divider, pitchW = cellWidth+divider;
    const baseHeight = wall+liner;
    const cellY = baseHeight + plan.pad;
    const fillHeight = Math.min(plan.size[1]*.76,h-baseHeight-wall);
    for (let col=1;divider && col<columns;col++) block('Length divider '+col,separator,divider,fillHeight,insideW-2*liner,(col-columns/2)*pitchL,baseHeight+fillHeight/2,0);
    for (let row=1;divider && row<rows;row++) block('Width divider '+row,separator,insideL-2*liner,fillHeight,divider,0,baseHeight+fillHeight/2,(row-rows/2)*pitchW);
    let crumpledWrap, sheets;
    if (plan.bubbleLayers) {
      sheets = new THREE.Group();
      sheets.name = 'Bubble-wrap layers';
      crumpledWrap = createBubbleWrap(sheets,(rgb,options)=>{
        const material = new THREE.MeshStandardMaterial({color:rgb,...options});
        owned.push(material);
        return material;
      },wrapGeometry);
    }
    for (let row=0;row<rows;row++) for (let col=0;col<columns;col++) {
      const x = (col-(columns-1)/2)*pitchL, z = (row-(rows-1)/2)*pitchW;
      const id = row*columns+col+1;
      if (id>plan.capacity) break;
      if (!crumpledWrap) block('Base pad '+id,pad,cellLength-.12,plan.pad,cellWidth-.12,x,baseHeight+plan.pad/2,z);
      if (crumpledWrap) {
        const [length,height,width]=plan.size;
        for (let layer=0;layer<plan.bubbleLayers;layer++) {
          const offset=(layer+.5)*plan.wrap/plan.bubbleLayers;
          const phase=id*2.4+layer*1.7;
          const expansion=offset*2;
          for (const side of [-1,1]) {
            crumpledWrap(x+side*(length/2+offset),cellY+height/2,z,width+expansion,height+expansion,Math.PI/2+.06*Math.sin(phase),phase);
            crumpledWrap(x,cellY+height/2,z+side*(width/2+offset),length+expansion,height+expansion,.07*Math.cos(phase),phase+side);
            crumpledWrap(x,cellY+height/2+side*(height/2+offset),z,length+expansion,width+expansion,.07*Math.sin(phase),phase+side,true);
          }
        }
      } else for (const side of [-1,1]) {
        block('Honeycomb side '+id+' '+side,wrap,plan.wrap,plan.size[1]*.45,cellWidth-.2,x+side*(cellLength-plan.wrap-.2)/2,cellY+plan.size[1]*.3,z);
        block('Honeycomb end '+id+' '+side,wrap,cellLength-2*plan.wrap-.2,plan.size[1]*.45,plan.wrap,x,cellY+plan.size[1]*.3,z+side*(cellWidth-plan.wrap-.2)/2);
      }
      if (containment) block('Secondary pouch '+id,bag,plan.size[0]+.16,plan.size[1]+.12,plan.size[2]+.16,x,cellY+plan.size[1]/2,z);
      const copy = asset.clone(true);
      copy.name = 'Product unit '+id;
      copy.position.set(x/100,cellY/100,z/100);
      base.add(copy);
    }
    if (sheets) {
      fitWrapInsideCarton(sheets,l,w,h,wall,liner);
      sheets.scale.setScalar(.01);
      base.add(sheets);
    }
    base.userData.displayOmission = sheets ? 'Top liner omitted in this view for visibility.' : 'Top pads and top liner omitted in this view for visibility.';
  }
  return {base,dispose() {base.removeFromParent(); geometry.dispose();wrapGeometry.forEach(shape=>shape.dispose());owned.forEach(material=>material.dispose());}};
}

export function validateImportedView(model, entry, view) {
  const metadata = model.header.asset?.extras ?? model.scene.children[0]?.userData ?? {};
  if (metadata.packSafeSKU && String(metadata.packSafeSKU).toLowerCase() !== entry.sku.toLowerCase()) throw new Error('GLB SKU does not match the manifest.');
  if (metadata.unitsPerBox && metadata.unitsPerBox !== entry.capacity) throw new Error('GLB capacity does not match the manifest.');
  if (view === 'sealed') {
    const bounds = new THREE.Box3();
    model.scene.traverse(object=>{
      if (object.isMesh && !/tape|label/i.test(object.name)) bounds.expandByObject(object,true);
    });
    const size = bounds.getSize(new THREE.Vector3());
    if ([size.x,size.z,size.y].some((axis,i)=>Math.abs(axis*100-entry.box[i])>.25)) throw new Error('Sealed GLB dimensions do not match the manifest.');
  }
}

export async function writeBulkGlb(base) {
  const result = await new GLTFExporter().parseAsync(base,{binary:true,maxTextureSize:2048});
  return new Blob([result],{type:'model/gltf-binary'});
}

import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {drawCradle} from './cradle-view.js';

const colors = {cardboard: 0xc89053, lid: 0xdeab6e, honeycomb: 0xd79e49, divider: 0xe7c083, filling: 0xa3cebe};
const set = (color, extra) => new THREE.MeshStandardMaterial({color, roughness: .8, ...extra});
const namespace = 'http://www.w3.org/2000/svg';

function mesh(geometry, material, x, y, z) {
  const item = new THREE.Mesh(geometry, material);
  item.position.set(x, y, z);
  return item;
}

function bottle() {
  const model = new THREE.Group();
  const profile = [[0,0],[.39,0],[.46,.04],[.47,.66],[.43,.72],[.31,.81],[.22,.86],[.22,.95],[0,.95]];
  model.add(mesh(new THREE.LatheGeometry(profile.map(([r,y]) => new THREE.Vector2(r,y)), 32), set(0xad371c), 0,0,0));
  model.add(mesh(new THREE.CylinderGeometry(.237,.237,.085,28), set(0x322723), 0,.955,0));
  model.add(mesh(new THREE.CylinderGeometry(.473,.475,.22,32), set(0xffedc6), 0,.37,0));
  model.add(mesh(new THREE.CylinderGeometry(.475,.475,.034,32), set(0xbd3d2a), 0,.46,0));
  return model;
}

function honeycombTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  context.strokeStyle = '#a16a21';
  context.lineWidth = 1.3;
  for (let row = -1; row < 7; row++) {
    for (let column = -1; column < 6; column++) {
      const x = column * 24 + (row % 2 ? 12 : 0);
      const y = row * 18;
      context.beginPath();
      for (let corner = 0; corner < 6; corner++) {
        const angle = (corner * Math.PI / 3) + Math.PI / 6;
        context.lineTo(x + 13 * Math.cos(angle), y + 13 * Math.sin(angle));
      }
      context.closePath();
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function positions(product, box, design) {
  const stepX = design.slot.width + design.padding;
  const stepZ = design.slot.depth + design.padding;
  const startZ = -(design.rows.length - 1) * stepZ / 2;
  return design.rows.flatMap((count, row) => Array.from({length: count}, (_, index) => ({
    x: (index - (count - 1) / 2) * stepX,
    z: startZ + row * stepZ,
    y: (box.height - product.height) / 2,
    endOfRow: index === count - 1,
  })));
}

function assembly(config, which, texture, asset) {
  const {product, design, removed, open, exploded} = config;
  const model = () => {
    const unit = asset.clone(true);
    unit.scale.set(product.width,product.height,product.depth);
    return unit;
  };
  if (which === 'asset') {
    const base = new THREE.Group();
    base.add(model());
    return {base,dispose:() => base.removeFromParent()};
  }
  const box = design[which];
  const {width: w, depth: d, height: h} = box;
  const base = new THREE.Group();
  const material = set(colors.cardboard);
  const flapMaterial = set(colors.lid);
  const divider = set(colors.divider);
  const filling = set(colors.filling);
  const sleeveMaterial = set(colors.honeycomb, {transparent: true, opacity: .34, depthWrite: false, side: THREE.DoubleSide});
  const honeycomb = set(0xc99148, {map: texture, transparent: true, opacity: .54, depthWrite: false, side: THREE.DoubleSide});
  const fitted = which === 'after';
  const cradle = fitted && design.cradle;
  const cradleMaterials = cradle ? {frame:set(0x333c46),collar:set(0xefd1a2),strap:set(0xed9b32)} : {};
  const owned = [material, flapMaterial, divider, sleeveMaterial, honeycomb, filling, ...Object.values(cradleMaterials)];
  const t = Math.min(.45, Math.min(w,d,h) * .07);
  const piece = (width, height, depth, x, y, z, shade = material) =>
    base.add(mesh(new THREE.BoxGeometry(width, height, depth), shade, x, y, z));
  const overhang = exploded ? Math.max(2, h * .25) : 0;
  piece(w + t, t, d + t, 0, -t / 2 - overhang, 0);
  const visibleWall = open || exploded ? h * .21 : h;
  piece(w, h, t, 0, h / 2, -d / 2 - t / 2);
  piece(w, visibleWall, t, 0, visibleWall / 2, d / 2 + t / 2);
  piece(t, h, d, -w / 2 - t / 2, h / 2, 0);
  piece(t, visibleWall, d, w / 2 + t / 2, visibleWall / 2, 0);

  function flap(length, depth, x, y, z, axis, inward) {
    const hinge = new THREE.Group();
    hinge.position.set(x, y, z);
    const center = inward * depth / 2;
    hinge.add(axis === 'x'
      ? mesh(new THREE.BoxGeometry(length, t, depth), flapMaterial, 0, 0, center)
      : mesh(new THREE.BoxGeometry(depth, t, length), flapMaterial, center, 0, 0));
    hinge.rotation[axis] = open || exploded ? (axis === 'x' ? -1 : 1) * inward * 2.44 : 0;
    base.add(hinge);
  }

  flap(w, d / 2, 0, visibleWall + overhang, d / 2, 'x', -1);
  flap(w, d / 2, 0, h + overhang, -d / 2, 'x', 1);
  flap(d, Math.min(w / 2, d * .34), w / 2, visibleWall + overhang, 0, 'z', -1);
  flap(d, Math.min(w / 2, d * .34), -w / 2, h + overhang, 0, 'z', 1);

  const items = positions(product, box, design);
  if (fitted) {
    const pad = (h - design.slot.height) / 2;
    piece(w - t, pad, d - t, 0, pad / 2 - overhang / 2, 0, divider);
    if (exploded || !open) piece(w - t, pad, d - t, 0, h - pad / 2 + overhang * 3.7, 0, divider);
    const xSpan = (Math.max(...design.rows) - 1) * (design.slot.width + design.padding) + design.slot.width;
    const zSpan = (design.rows.length - 1) * (design.slot.depth + design.padding) + design.slot.depth;
    const xGap = (w - xSpan) / 2;
    const zGap = (d - zSpan) / 2;
    const edgeHeight = product.height * .45;
    const edgeY = pad + edgeHeight / 2 + overhang * .25;
    for (const side of [-1, 1]) {
      piece(xGap,edgeHeight,zSpan,side * (w - xGap) / 2,edgeY,0,filling);
      piece(w,edgeHeight,zGap,0,edgeY,side * (d - zGap) / 2,filling);
    }
  }
  items.forEach(({x, y, z, endOfRow}, index) => {
    const lift = exploded ? h * .57 : 0;
    if (cradle) drawCradle(base,{item:product,cradle,x,z},y - cradle.clearance + lift * .46,cradleMaterials);
    if (!removed.has(index)) {
      const unit = model();
      unit.position.set(x, y + lift, z);
      base.add(unit);
      if (fitted && !cradle) {
        const width = product.width + design.sleeve * 2;
        const depth = product.depth + design.sleeve * 2;
        const bandHeight = product.height * .47;
        const bandY = y + product.height * .32 + lift * .57;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(.5,.5,bandHeight,32,1,true), [honeycomb, sleeveMaterial]);
        body.geometry.clearGroups();
        body.geometry.addGroup(0, body.geometry.index.count, 0);
        body.scale.set(width,1,depth);
        body.position.set(x,bandY,z);
        base.add(body);
        const baseRing = mesh(new THREE.RingGeometry(.44,.5,30), sleeveMaterial, x, bandY - bandHeight / 2, z);
        baseRing.rotation.x = -Math.PI / 2;
        baseRing.scale.set(width,depth,1);
        base.add(baseRing);
      }
    }
    if (fitted && !endOfRow) {
      piece(Math.min(.42, design.padding), product.height * .67, design.slot.depth,
        x + (design.slot.width + design.padding) / 2, y + product.height * .34 + overhang * .3, z, divider);
    }
  });
  if (fitted && design.rows.length > 1) {
    for (let row = 1; row < design.rows.length; row++) {
      const z = (row - design.rows.length / 2) * (design.slot.depth + design.padding);
      piece(w - 2 * t, product.height * .67, Math.min(.42, design.padding),
        0, items[0].y + product.height * .34 + overhang * .3, z, divider);
    }
  }
  return {base, dispose: () => {
    base.traverse(object => {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      if (materials.some(shade => owned.includes(shade))) object.geometry?.dispose();
    });
    owned.forEach(shade => shade.dispose());
    base.removeFromParent();
  }};
}

function makeView(host) {
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: false});
  renderer.setClearColor(0xf1f5fb);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const camera = new THREE.PerspectiveCamera(38, 1, .1, 30000);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfffaf2,0x9696a8,2.2));
  const key = new THREE.DirectionalLight(0xfff3dc, 2.1);
  key.position.set(35,65,32);
  scene.add(key);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'Interactive 3D carton');
  host.replaceChildren(canvas);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * .73;
  controls.addEventListener('change', draw);
  let model;
  function draw() {
    renderer.render(scene,camera);
  }
  function sizeToHost() {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw();
  }
  const resize = new ResizeObserver(sizeToHost);
  resize.observe(host);
  sizeToHost();
  function frameCarton(targetCamera, base, sharedSpan) {
    const bounds = new THREE.Box3().setFromObject(base);
    const center = bounds.getCenter(new THREE.Vector3());
    const span = sharedSpan ?? bounds.getSize(new THREE.Vector3()).length();
    targetCamera.position.copy(center).addScaledVector(new THREE.Vector3(.72,.71,.95).normalize(), span * 1.42 / Math.min(targetCamera.aspect,1));
    targetCamera.lookAt(center);
    return {center,span};
  }
  return {
    render(next, reset, sharedSpan) {
      model?.dispose();
      model = next;
      if (next) {
        scene.add(next.base);
        if (reset) {
          const {center,span} = frameCarton(camera,next.base,sharedSpan);
          controls.target.copy(center);
          controls.minDistance = span * .46;
          controls.maxDistance = span * 4;
          controls.update();
        }
      }
      draw();
    },
    image(packedCarton) {
      const imageCamera = camera.clone();
      frameCarton(imageCamera,packedCarton.base);
      if (model) scene.remove(model.base);
      scene.add(packedCarton.base);
      try {
        renderer.render(scene,imageCamera);
        return canvas.toDataURL('image/png');
      } finally {
        packedCarton.dispose();
        if (model) scene.add(model.base);
        draw();
      }
    },
    dispose() {
      resize.disconnect();
      model?.dispose();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

export function createCartonModelView(host) {
  try {
    const view = makeView(host);
    return {show(scene,sharedSpan) {view.render(scene ? {base:scene,dispose(){scene.removeFromParent();}} : null,true,sharedSpan);}};
  } catch {
    return null;
  }
}

function diagram(config, which) {
  const {product, design, open, removed, exploded} = config;
  const box = design[which];
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 460 320');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Isometric packing diagram');
  function shape(tag, attrs) {
    const node = document.createElementNS(namespace,tag);
    for (const [name,value] of Object.entries(attrs)) node.setAttribute(name,value);
    svg.append(node);
    return node;
  }
  shape('rect', {width: 460, height: 320, fill: '#f1f5fb'});
  const scale = Math.min(330/(box.width + box.depth*.57), 204/(box.height*1.45 + box.depth*.33));
  const point = (x,y,z) => [200 + (x + .57*z)*scale, 259 - (y + .33*z - .12*x)*scale];
  const side = (points,fill) => shape('polygon', {points: points.map(p => point(...p).join(',')).join(' '), fill, stroke: '#91613d', 'stroke-width': 1});
  const {width:w, depth:d, height:h} = box;
  const x = w/2;
  const z = d/2;
  const floor = [[-x,0,-z],[x,0,-z],[x,0,z],[-x,0,z]];
  side(floor, '#c99a66');
  side([[-x,0,z],[x,0,z],[x,h,z],[-x,h,z]], '#d7ac7d');
  side([[-x,0,-z],[-x,0,z],[-x,h,z],[-x,h,-z]], '#c18c57');
  if (open || exploded) {
    side([[-x,h,z],[x,h,z],[x,h+d*.21,z+d*.28],[-x,h+d*.21,z+d*.28]], '#e2b785');
    if (which === 'after') {
      for (let row=1;row<design.rows.length;row++) {
        const rz = (row-design.rows.length/2)*(design.slot.depth+design.padding);
        side([[-x,0,rz],[x,0,rz],[x,h*.51,rz],[-x,h*.51,rz]], '#ebc893');
      }
    }
    const parts = positions(product, box, design).map((item,index) => ({...item,index}));
    for (const part of parts.reverse()) {
      if (removed.has(part.index)) continue;
      const [cx,cy] = point(part.x,part.y+product.height+(exploded?h*.32:0),-part.z);
      const b = product.height*scale;
      const r = product.width*scale*.37;
      const f = '#a53d29';
      shape('path', {d: [
        'M',cx-r,cy+b, 'L',cx-r,cy+b*.29, 'Q',cx-r,cy+b*.17,cx-r*.41,cy+b*.13,
        'L',cx-r*.41,cy,'L',cx+r*.41,cy,'L',cx+r*.41,cy+b*.13,
        'Q',cx+r,cy+b*.17,cx+r,cy+b*.29,'L',cx+r,cy+b,'Z'
      ].join(' '), fill:f,stroke:'#762e20'});
      shape('rect', {x:cx-r*.47,y:cy,width:r*.94,height:b*.09,rx:2,fill:'#3d2925'});
      shape('rect', {x:cx-r,y:cy+b*.42,width:r*2,height:b*.23,rx:2,fill:which==='after'?'#f3c77d':'#fff0cc'});
    }
  } else side(floor.map(([px,,pz]) => [px,h,pz]), '#e8ba84');
  const front = open || exploded ? h*.2 : h;
  side([[-x,0,-z],[x,0,-z],[x,front,-z],[-x,front,-z]], '#c18c57');
  side([[x,0,-z],[x,0,z],[x,front,z],[x,front,-z]], '#a97444');
  return svg;
}

export function createPackingStudio(host) {
  const texture = honeycombTexture();
  const standIn = bottle();
  const generic = new THREE.Group();
  generic.add(mesh(new THREE.BoxGeometry(1,1,1),set(0x6585a3),0,.5,0));
  let view;
  try {
    view = makeView(host);
  } catch {}
  const shape = config => /(?:chili|chilli|sos cili|bottle|bottled)/i.test(config.product.name) ? standIn : generic;
  return {
    interactive: Boolean(view),
    show(config, asset, reset = false) {
      if (view) view.render(config ? assembly(config, config.view, texture, asset ?? shape(config)) : null, reset);
      else host.replaceChildren(...(config ? [diagram(config,config.view === 'asset' ? 'after' : config.view)] : []));
    },
    packingImage(config, asset) {
      const final = {...config, open:true, exploded:false, removed:new Set()};
      if (!view) return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(diagram(final,'after')));
      return view.image(assembly(final,'after',texture,asset ?? shape(config)));
    },
  };
}

export async function prepareModel(file) {
  if (file.size > 100 * 1024 * 1024) throw new Error('Use a GLB smaller than 100 MB.');
  const header = new DataView(await file.slice(0, 12).arrayBuffer());
  if (header.byteLength < 12 || header.getUint32(0,true) !== 0x46546c67) throw new Error('Choose a binary glTF (.glb) file.');
  const {scene} = await new GLTFLoader().parseAsync(await file.arrayBuffer(), '');
  const bounds = new THREE.Box3().setFromObject(scene);
  const size = bounds.getSize(new THREE.Vector3());
  if (![size.x,size.y,size.z].every(axis => Number.isFinite(axis) && axis > 0)) throw new Error('This GLB has no usable three-dimensional product bounds.');
  const center = bounds.getCenter(new THREE.Vector3());
  scene.position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z));
  const fitted = new THREE.Group();
  fitted.scale.set(1/size.x,1/size.y,1/size.z);
  fitted.add(scene);
  const wrapper = new THREE.Group();
  wrapper.add(fitted);
  wrapper.userData.bounds = size;
  return wrapper;
}

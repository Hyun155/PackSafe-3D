import {createBubbleWrap} from './bubble-wrap-view.js';
import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';
import {drawCradle} from './cradle-view.js';
import {dropCarton,sampleDrop} from './drop-physics.js';

const cm = 100;
const initialAngle = new THREE.Vector3(.65,.2,1).normalize();

export function createDropView(host) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({antialias:true});
  } catch {
    host.textContent = '3D preview requires WebGL. The simulation results are available below.';
    return null;
  }

  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
  renderer.setClearColor(0xeaf1fb);
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,1000);
  const canvas = renderer.domElement;
  host.append(canvas);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff4db,0x8197b9,2.25));
  const key = new THREE.DirectionalLight(0xffffff,2);
  key.position.set(30,100,65);
  scene.add(key);
  const controls = new OrbitControls(camera,canvas);
  controls.enablePan = false;
  controls.minPolarAngle = Math.PI * .22;
  controls.maxPolarAngle = Math.PI * .55;
  controls.minZoom = .7;
  controls.maxZoom = 8;

  let model;
  let frame;
  let follow = false;
  let radius = 1;
  const draw = () => renderer.render(scene,camera);
  controls.addEventListener('change',draw);
  function resize() {
    const {clientWidth:width,clientHeight:height} = host;
    if (!width || !height) return;
    const aspect = width / height;
    const halfHeight = radius / Math.min(1,aspect);
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.updateProjectionMatrix();
    renderer.setSize(width,height,false);
    draw();
  }
  new ResizeObserver(resize).observe(host);

  function positionFor(time) {
    const y = model.at(time);
    const target = follow ? y + frame.cartonHeight / 2 : frame.height / 2;
    camera.position.y += target - controls.target.y;
    controls.target.y = target;
  }

  function frameCamera() {
    const extent = follow ? frame.cartonHeight : frame.height;
    radius = Math.hypot(extent / 2,frame.width * .7) * (follow ? 1.04 : 1.13);
    camera.zoom = 1;
    resize();
  }

  return {
    clear() {
      model?.dispose();
      model = null;
      draw();
    },
    setRun(product,run,framing) {
      model?.dispose();
      model = buildDropScene(product,run,framing.width);
      scene.add(model.root);
      frame = framing;
      controls.target.set(0,0,0);
      camera.position.copy(initialAngle).multiplyScalar(Math.hypot(frame.height,frame.width) * 2);
      positionFor(0);
      controls.update();
      frameCamera();
    },
    setFollow(enabled,time) {
      follow = enabled;
      if (!model) return;
      positionFor(time);
      frameCamera();
    },
    at(time) {
      if (!model) return;
      positionFor(time);
      draw();
    },
  };
}

function buildDropScene(product, run, floorWidth) {
  const box = product.carton ?? dropCarton(product,run);
  const {wall,clearance:neutral} = box;
  const width = box.width - 2 * wall;
  const depth = box.depth - 2 * wall;
  const height = box.height - 2 * wall;
  const itemHeight = run.itemHeight * cm;
  const root = new THREE.Group();
  const carton = new THREE.Group();
  const ownedGeometry = [];
  const ownedMaterials = [];

  function material(color, extra) {
    const style = new THREE.MeshStandardMaterial({color,roughness:.85,...extra});
    ownedMaterials.push(style);
    return style;
  }
  const board = material(0xc59058);
  const cutWall = material(0xc59058,{transparent:true,opacity:.14,depthWrite:false});
  const pad = material(0x73b7a0);
  const surface = material(0xc2cfe0);

  function block(group, w, h, d, x, y, z, style) {
    const shape = new THREE.BoxGeometry(w,h,d);
    ownedGeometry.push(shape);
    const mesh = new THREE.Mesh(shape,style);
    mesh.position.set(x,y,z);
    group.add(mesh);
    return mesh;
  }

  block(root,floorWidth,.55,floorWidth,0,-wall - .275,0,surface);
  const grid = new THREE.GridHelper(floorWidth,8,0x7893b3,0xa0b5ce);
  grid.position.y = -wall + .01;
  root.add(grid);
  ownedGeometry.push(grid.geometry);
  ownedMaterials.push(grid.material);

  if (product.cartonScene) {
    const model=product.cartonScene.clone(true);
    const bounds=new THREE.Box3().setFromObject(model,true);
    const center=bounds.getCenter(new THREE.Vector3());
    model.position.sub(new THREE.Vector3(center.x,bounds.min.y,center.z));
    const scaled=new THREE.Group();
    scaled.scale.setScalar(cm);
    scaled.add(model);
    carton.add(scaled);
    root.add(carton);
    function at(time) {
      carton.position.y=sampleDrop(run,time).boxY*cm-wall;
      return carton.position.y;
    }
    at(0);
    return {root,at,dispose(){
      root.removeFromParent();
      ownedGeometry.forEach(geometry=>geometry.dispose());
      ownedMaterials.forEach(material=>material.dispose());
    }};
  }

  block(carton,width + 2 * wall,wall,depth + 2 * wall,0,-wall / 2,0,board);
  block(carton,width,height,wall,0,height / 2,-(depth + wall) / 2,board);
  block(carton,wall,height,depth,-(width + wall) / 2,height / 2,0,board);
  block(carton,width,height,wall,0,height / 2,(depth + wall) / 2,cutWall);
  block(carton,wall,height,depth,(width + wall) / 2,height / 2,0,cutWall);
  block(carton,width + 2 * wall,wall,depth + 2 * wall,0,height + wall / 2,0,cutWall);
  root.add(carton);

  const item = new THREE.Group();
  const placeholder = product.asset ? null : material(0x426aa2);
  const {columns=1,rows=1,pitchX=0,pitchZ=0}=box;
  for (let index=0;index<(product.units ?? 1);index++) {
    const x=(index%columns-(columns-1)/2)*pitchX;
    const z=(Math.floor(index/columns)-(rows-1)/2)*pitchZ;
    const stagger=product.loose ? (index%2 ? .35 : -.35) : 0;
    if (product.asset) {
      const copy = product.asset.clone(true);
      copy.scale.set(product.width,itemHeight,product.depth);
      copy.position.set(x+stagger,0,z-stagger);
      item.add(copy);
    } else {
      block(item,product.width,itemHeight,product.depth,x+stagger,itemHeight/2,z-stagger,placeholder);
    }
  }
  carton.add(item);

  if (product.loose) {
    const crumpledWrap = createBubbleWrap(carton,material,ownedGeometry);

    for (let index=0;index<(product.units ?? 1);index++) {
      const x=(index%columns-(columns-1)/2)*pitchX;
      const z=(Math.floor(index/columns)-(rows-1)/2)*pitchZ;
      const offset=Math.min(pitchZ*.24,product.depth*.34);
      const span=Math.min(pitchX*.82,product.width*.98);
      const rise=Math.min(height*.62,itemHeight*.74);
      const phase=index*2.4;
      crumpledWrap(x, rise*.56,z+offset,span,rise,.2*Math.sin(phase),phase);
      crumpledWrap(x-span*.17,rise*.72,z-offset,span*.82,rise*.79,
        .9+.6*Math.cos(phase),phase+1.2);
    }
  }

  let moveCollars;
  let basePad, topPad;
  if (run.travel) {
    const cradle = {clearance:neutral,rail:run.rail * cm};
    const frame = new THREE.Group();
    carton.add(frame);
    moveCollars = drawCradle(frame,{item:product,cradle,x:0,z:0},0,
      {frame:material(0x383f4a),collar:material(0xffd99a),strap:material(0xe89432)});
    frame.traverse(object => {if (object.geometry) ownedGeometry.push(object.geometry);});
  } else if (!product.loose) {
    basePad = block(carton,width,1,depth,0,neutral / 2,0,pad);
    topPad = block(carton,width,1,depth,0,height - neutral / 2,0,pad);
  }

  function at(time) {
    const {boxY,itemY} = sampleDrop(run,time);
    const relative = (itemY - boxY) * cm;
    carton.position.y = boxY * cm;
    item.position.y = relative;
    if (moveCollars) moveCollars(relative - neutral);
    else if (basePad) {
      basePad.scale.y = THREE.MathUtils.clamp(relative,.02,neutral);
      basePad.position.y = basePad.scale.y / 2;
      topPad.scale.y = THREE.MathUtils.clamp(height - relative - itemHeight,.02,neutral);
      topPad.position.y = height - topPad.scale.y / 2;
    }
    return carton.position.y;
  }
  at(0);
  return {root,at,dispose() {
    root.removeFromParent();
    for (const geometry of ownedGeometry) geometry.dispose();
    for (const style of ownedMaterials) style.dispose();
  }};
}

import * as THREE from 'three';

export function makeProductArt(renderer, centeredModel, largestSide) {
  const size = 256;
  const scene = new THREE.Scene();
  const product = new THREE.Group();
  product.add(centeredModel.clone());
  product.scale.setScalar(1 / largestSide);
  product.rotation.y = -.3;
  scene.add(product);
  const bounds = new THREE.Box3().setFromObject(product);
  const center = bounds.getCenter(new THREE.Vector3());
  const extent = bounds.getSize(new THREE.Vector3());
  const half = Math.max(extent.x, extent.y) * .55;
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, .01, 6);
  camera.position.set(center.x, center.y, center.z + 3);
  camera.lookAt(center);
  scene.add(new THREE.HemisphereLight(0xfff6e9, 0x8998b6, 2.8));
  const key = new THREE.DirectionalLight(0xfff1dc, 2);
  key.position.set(-2, 3, 5);
  scene.add(key);

  const target = new THREE.WebGLRenderTarget(size, size);
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const previous = renderer.getRenderTarget();
  const pixels = new Uint8Array(size * size * 4);
  try {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
  } finally {
    renderer.setRenderTarget(previous);
    target.dispose();
  }

  const preview = document.createElement('canvas');
  preview.width = size;
  preview.height = size;
  const context = preview.getContext('2d');
  const flipped = context.createImageData(size, size);
  let left = size, right = 0, top = size, bottom = 0;
  for (let y = 0; y < size; y++) {
    const row = (size - y - 1) * size * 4;
    flipped.data.set(pixels.subarray(row, row + size * 4), y * size * 4);
    for (let x = 0; x < size; x++) {
      if (pixels[row + x * 4 + 3] < 16) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (left > right || top > bottom) return null;
  context.putImageData(flipped, 0, 0);

  const art = document.createElement('canvas');
  const width = right - left + 1;
  const height = bottom - top + 1;
  art.width = width + 4;
  art.height = height + 4;
  const outline = art.getContext('2d');
  for (const [x, y] of [[0, 2], [4, 2], [2, 0], [2, 4]]) {
    outline.drawImage(preview, left, top, width, height, x, y, width, height);
  }
  outline.globalCompositeOperation = 'source-in';
  outline.fillStyle = '#453b32';
  outline.fillRect(0, 0, art.width, art.height);
  outline.globalCompositeOperation = 'source-over';
  outline.drawImage(preview, left, top, width, height, 2, 2, width, height);
  return art;
}

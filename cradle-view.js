import * as THREE from 'three';

export function drawCradle(group, {item, cradle, x, z}, base, {frame, collar, strap: strapMaterial}) {
  const {rail, clearance} = cradle;
  function block(width, height, depth, x, y, z, material) {
    const piece = new THREE.Mesh(new THREE.BoxGeometry(width,height,depth), material);
    piece.position.set(x,y,z);
    group.add(piece);
  }
  const w = item.width + 2 * clearance;
  const d = item.depth + 2 * clearance;
  const h = item.height + 2 * clearance;
  const halfW = (w - rail) / 2;
  const halfD = (d - rail) / 2;
  const ends = [base + rail / 2, base + h - rail / 2];
  for (const side of [-1, 1]) {
    for (const y of ends) {
      block(w, rail, rail, x, y, z + side * halfD, frame);
      block(rail, rail, d - 2 * rail, x + side * halfW, y, z, frame);
    }
    for (const front of [-1, 1]) {
      block(rail, h - 2 * rail, rail, x + side * halfW, base + h / 2, z + front * halfD, frame);
    }
  }

  const radiusX = Math.max(.6, item.width * .52);
  const radiusZ = Math.max(.6, item.depth * .52);
  const bands = [];
  const straps = [];
  const direction = new THREE.Vector3();
  const upright = new THREE.Vector3(0,1,0);
  for (const [index, fraction] of [.25, .75].entries()) {
    const y = base + clearance + item.height * fraction;
    // Split collars leave gaps for protrusions. Their contact fit is a visual estimate.
    for (const turn of [0, Math.PI]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(1, .07, 8, 28, Math.PI * .72), collar);
      band.rotation.set(Math.PI / 2, 0, turn + Math.PI * .14);
      band.scale.set(radiusX, radiusZ, Math.max(2, item.height * .35));
      band.position.set(x, y, z);
      group.add(band);
      bands.push({band,y});
    }
    for (const signX of [-1, 1]) {
      for (const signZ of [-1, 1]) {
        const start = new THREE.Vector3(x + signX * radiusX * .7, y, z + signZ * radiusZ * .7);
        const end = new THREE.Vector3(x + signX * halfW, ends[index], z + signZ * halfD);
        const strap = new THREE.Mesh(new THREE.BoxGeometry(.42, 1, .16), strapMaterial);
        group.add(strap);
        straps.push({strap,start,end,y});
      }
    }
  }
  function moveItem(offset) {
    for (const {band,y} of bands) band.position.y = y + offset;
    for (const {strap,start,end,y} of straps) {
      start.y = y + offset;
      direction.subVectors(end,start);
      strap.scale.y = direction.length();
      strap.position.copy(start).lerp(end,.5);
      strap.quaternion.setFromUnitVectors(upright,direction.normalize());
    }
  }
  moveItem(0);
  return moveItem;
}


import * as THREE from 'three';

// Sheet positions and dimensions use centimetres.
export function createBubbleWrap(group, material, ownedGeometry) {
  const film = material(0xc1d7e0,{roughness:.32,transparent:true,opacity:.64,side:THREE.DoubleSide,depthWrite:false});
  const bubble = material(0xe1edf3,{roughness:.26});
  const bump = new THREE.SphereGeometry(1,9,6);
  ownedGeometry.push(bump);
  const transform = new THREE.Object3D();

  function crumpledWrap(x,y,z,span,rise,angle,phase,layFlat=false) {
    const sheet = new THREE.Group();
    sheet.position.set(x,y,z);
    sheet.rotation.set(layFlat ? -Math.PI/2 : 0,0,0);
    sheet.rotateOnWorldAxis(new THREE.Vector3(0,1,0),angle);
    const fold = (u,v) => span * (.11 * Math.sin(12*u - 5*v + phase) + .05 * Math.cos(19*v + 8*u));
    const surface = new THREE.PlaneGeometry(span,rise,14,12);
    const vertices = surface.attributes.position;
    for (let index=0;index<vertices.count;index++) {
      vertices.setZ(index,fold(vertices.getX(index)/span,vertices.getY(index)/rise));
    }
    surface.computeVertexNormals();
    ownedGeometry.push(surface);
    sheet.add(new THREE.Mesh(surface,film));

    const columns = Math.max(3,Math.ceil(span/1.7));
    const rows = Math.max(3,Math.ceil(rise/1.7));
    const bubbles = new THREE.InstancedMesh(bump,bubble,columns*rows);
    let index = 0;
    for (let row=0;row<rows;row++) for (let col=0;col<columns;col++) {
      const u = (col+.5)/columns-.5;
      const v = (row+.5)/rows-.5;
      transform.position.set(u*span,v*rise,fold(u,v));
      transform.scale.set(span/columns*.38,rise/rows*.38,Math.min(span,rise)*.035);
      transform.updateMatrix();
      bubbles.setMatrixAt(index++,transform.matrix);
    }
    sheet.add(bubbles);
    group.add(sheet);
  }

  return crumpledWrap;
}

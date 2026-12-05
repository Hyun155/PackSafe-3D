const gravity = 9.81;
const hardStopStiffness = 180_000;
const floorStiffness = 100_000;
const floorDamping = 105;
const suspensionStiffness = 1400;
const suspensionDamping = 12;


function cushion(compression, closingSpeed, thickness) {
  if (compression <= 0) return 0;
  const stiffness = 11_000 * .02 / thickness;
  const damping = 22 * Math.sqrt(.02 / thickness);
  const softTravel = thickness * .6;
  const softForce = Math.max(0, stiffness * Math.min(compression, softTravel) + damping * closingSpeed);
  return softForce + hardStopStiffness * Math.max(0, compression - softTravel);
}

export function simulateDrop({height, itemMass, itemHeight = .17, padThickness, headGap,
    suspensionTravel = 0, frameThickness = 0, boxMass = .25, step = .0001}) {
  const thickness = padThickness / 100;
  const gap = headGap / 100;
  const travel = suspensionTravel / 100;
  const rail = frameThickness / 100;
  const dropHeight = height / 100;
  const neutral = travel ? travel + rail : thickness;
  const boxHeight = itemHeight + 2 * neutral + gap;
  const staticLoad = itemMass * gravity;
  const sag = staticLoad / (travel ? suspensionStiffness : 11_000 * .02 / thickness);
  const restCompression = travel && sag > travel
    ? travel + (staticLoad - suspensionStiffness * travel) / (suspensionStiffness + hardStopStiffness)
    : sag;
  let boxY = dropHeight;
  let itemY = boxY + neutral - restCompression;
  let boxSpeed = 0;
  let itemSpeed = 0;
  let impacted = false;
  let bottomedOut = false;
  let peakShock = 0;
  let maxShift = 0;
  let maxCompression = 0;
  let peakCompressionTime = 0;
  const duration = Math.sqrt(2 * dropHeight / gravity) + .45;
  const frames = [];
  const frameInterval = Math.max(1, Math.round(.004 / step));
  const steps = Math.ceil(duration / step);

  for (let index = 0; index <= steps; index++) {
    const relativeY = itemY - boxY;
    const relativeSpeed = itemSpeed - boxSpeed;
    const baseCompression = thickness - relativeY;
    const topCompression = relativeY - thickness - gap;
    const deflection = relativeY - neutral;
    const productForce = travel
      ? -suspensionStiffness * deflection - suspensionDamping * relativeSpeed -
        Math.sign(deflection) * hardStopStiffness * Math.max(0, Math.abs(deflection) - travel)
      : cushion(baseCompression, -relativeSpeed, thickness) - cushion(topCompression, relativeSpeed, thickness);
    const floorForce = boxY < 0 ? Math.max(0, -floorStiffness * boxY - floorDamping * boxSpeed) : 0;
    if (floorForce > 0) impacted = true;

    if (impacted) {
      const compression = travel ? Math.abs(deflection) : Math.max(baseCompression, topCompression);
      if (compression > maxCompression) {
        maxCompression = compression;
        peakCompressionTime = index * step;
      }
      bottomedOut ||= compression >= (travel || .6 * thickness);
      maxShift = Math.max(maxShift, Math.abs(deflection + restCompression));
      peakShock = Math.max(peakShock, Math.abs(productForce) / itemMass / gravity);
    }
    if (index % frameInterval === 0 || index === steps) {
      frames.push({time: index * step, boxY, itemY});
    }
    itemSpeed += (productForce / itemMass - gravity) * step;
    boxSpeed += ((floorForce - productForce) / boxMass - gravity) * step;
    itemY += itemSpeed * step;
    boxY += boxSpeed * step;
  }

  return {frames, boxHeight, itemHeight, thickness, travel, rail, maxShift, maxCompression, peakShock,
    peakCompressionTime, bottomedOut, duration: frames.at(-1).time};
}

export function sampleDrop(run, time) {
  const {frames} = run;
  const last = frames.at(-1);
  if (time >= last.time) return last;
  const index = Math.max(0, Math.floor(time / frames[1].time));
  const start = frames[index];
  const end = frames[index + 1];
  const fraction = Math.max(0, (time - start.time) / (end.time - start.time));
  return {boxY: start.boxY + (end.boxY - start.boxY) * fraction,
    itemY: start.itemY + (end.itemY - start.itemY) * fraction};
}

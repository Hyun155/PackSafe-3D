const gravity = 9.81;
const hardStopStiffness = 180_000;
const initialCrushStiffness = 40_000;
const crushStiffening = 500_000_000;
const floorDamping = 105;
const foamYieldStrain = .15;
const foamDensificationStrain = .60;
const foamBackingStrain = .92;
const strapPreStretch = .006;

// Illustrative load curves for a single package. Forces are in newtons and lengths in metres.
function cushion(compression, closingSpeed, thickness) {
  if (compression <= 0) return 0;
  const strain = compression / thickness;
  const elastic = 220 * Math.min(strain, foamYieldStrain);
  const plateau = 38 * Math.max(0, strain - foamYieldStrain);
  const densification = 4_200 * Math.max(0, strain - foamDensificationStrain) ** 2;
  const rateForce = 22 * Math.sqrt(.02 / thickness) * Math.min(1, strain / foamYieldStrain) * closingSpeed;
  const backing = hardStopStiffness * Math.max(0, compression - thickness * foamBackingStrain);
  return Math.max(0, elastic + plateau + densification + rateForce) + backing;
}

function strapTension(extension, extensionSpeed) {
  if (extension <= 0) return 0;
  return Math.max(0, 1_000 * extension + 420_000 * extension ** 3 +
    9 * Math.min(1, extension / strapPreStretch) * extensionSpeed);
}

function suspensionForce(compression, closingSpeed, travel) {
  const upperStraps = strapTension(strapPreStretch + compression, closingSpeed);
  const lowerStraps = strapTension(strapPreStretch - compression, -closingSpeed);
  const frameContact = hardStopStiffness * Math.max(0, Math.abs(compression) - travel);
  return upperStraps - lowerStraps + Math.sign(compression) * frameContact;
}

function staticCompression(load, force, limit) {
  let low = 0;
  // The backing or frame stop puts this upper bound above the static equilibrium.
  let high = limit + load / hardStopStiffness;
  for (let trial = 0; trial < 24; trial++) {
    const middle = (low + high) / 2;
    if (force(middle, 0) < load) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export function simulateDrop({height, itemMass, itemHeight = .17, padThickness, headGap,
    suspensionTravel = 0, frameThickness = 0, boxMass = .25, step = .00005}) {
  const thickness = padThickness / 100;
  const gap = headGap / 100;
  const travel = suspensionTravel / 100;
  const rail = frameThickness / 100;
  const dropHeight = height / 100;
  const neutral = travel ? travel + rail : thickness;
  const boxHeight = itemHeight + 2 * neutral + gap;
  const lowerSupport = travel ? (position, speed) => suspensionForce(position, speed, travel)
    : (position, speed) => cushion(position, speed, thickness);
  const restCompression = staticCompression(itemMass * gravity, lowerSupport, travel || thickness);
  const usableTravel = travel || foamDensificationStrain * thickness;
  let boxY = dropHeight;
  let itemY = boxY + neutral - restCompression;
  let boxSpeed = 0;
  let itemSpeed = 0;
  let impacted = false;
  let landed = false;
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
      ? lowerSupport(-deflection, -relativeSpeed)
      : lowerSupport(baseCompression, -relativeSpeed) - lowerSupport(topCompression, relativeSpeed);
    if (boxY <= 0) impacted = true;

    if (impacted) {
      const compression = travel ? Math.abs(deflection) : Math.max(baseCompression, topCompression);
      if (compression > maxCompression) {
        maxCompression = compression;
        peakCompressionTime = index * step;
      }
      bottomedOut ||= compression >= usableTravel;
      maxShift = Math.max(maxShift, Math.abs(deflection + restCompression));
      peakShock = Math.max(peakShock, Math.abs(productForce) / itemMass / gravity);
    }
    if (index % frameInterval === 0 || index === steps) {
      // Keep the rendered carton on the floor and preserve the simulated item clearance.
      const visibleBoxY = Math.max(0, boxY);
      frames.push({time: index * step, boxY: visibleBoxY, itemY: visibleBoxY + relativeY});
    }
    itemSpeed += (productForce / itemMass - gravity) * step;
    itemY += itemSpeed * step;
    if (!landed) {
      const crush = Math.max(0, -boxY);
      const floorForce = impacted ? crush * (initialCrushStiffness + crushStiffening * crush ** 2) - floorDamping * boxSpeed : 0;
      boxSpeed += ((floorForce - productForce) / boxMass - gravity) * step;
      // The floor contact models a crush stroke. Hold the carton at the end of that stroke.
      if (impacted && boxSpeed >= 0) {
        boxSpeed = 0;
        landed = true;
      }
      boxY += boxSpeed * step;
    }
  }

  return {frames, boxHeight, itemHeight, thickness, travel, rail, maxShift, maxCompression, usableTravel,
    cartonCrush: Math.max(0, -boxY), peakShock, peakCompressionTime, bottomedOut, duration: frames.at(-1).time};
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

export function dropCarton(product, run) {
  const wall = .3;
  const clearance = (run.travel ? run.travel + run.rail : run.thickness) * 100;
  return {
    wall, clearance,
    width: product.width + 2 * (clearance + wall),
    depth: product.depth + 2 * (clearance + wall),
    height: run.boxHeight * 100 + 2 * wall,
  };
}

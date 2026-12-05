export function calibratedDimensions(bounds, height, source) {
  if (![bounds.x, bounds.y, bounds.z].every(value => Number.isFinite(value) && value > 0)) return {error: 'The imported model has no usable three-dimensional bounds.'};
  if (source !== 'meters' && (!Number.isFinite(height) || height <= 0)) return {error: 'Enter the known product height.'};
  const scale = source === 'meters' ? 100 : height / bounds.y;
  const roundUp = value => Math.ceil(value * 10 - 1e-9) / 10;
  const dimensions = {width: roundUp(bounds.x * scale), depth: roundUp(bounds.z * scale), height: roundUp(bounds.y * scale)};
  if (Object.values(dimensions).some(value => !Number.isFinite(value) || value < .1 || value > 150)) {
    return {error: 'The calculated dimensions are outside 0.1–150 cm. Check the selected scale and model orientation.'};
  }
  return {dimensions};
}

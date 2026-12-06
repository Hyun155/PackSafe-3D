const rail = 1;

export function fitsCradle({width,depth,height,grams}) {
  return grams >= 100 && grams <= 2000 && width >= 3 && depth >= 3 && height >= 5;
}

export function cradleEnvelope(item, padding) {
  if (!item.fromPhoto || !item.useCradle || !fitsCradle(item)) return item;
  const travel = Math.max(2, padding);
  const clearance = travel + rail;
  return {
    ...item, product: item, cradle: {rail, travel, clearance},
    width: item.width + 2 * clearance, depth: item.depth + 2 * clearance,
    height: item.height + 2 * clearance,
  };
}

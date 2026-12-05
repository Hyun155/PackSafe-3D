const rail = 1;

export function cradleEnvelope(item, padding) {
  if (!item.fromPhoto || !item.useCradle || item.grams < 100 || item.grams > 2000 ||
      item.width < 3 || item.depth < 3 || item.height < 5) return item;
  const travel = Math.max(2, padding);
  const clearance = travel + rail;
  return {
    ...item, product: item, cradle: {rail, travel, clearance},
    width: item.width + 2 * clearance, depth: item.depth + 2 * clearance,
    height: item.height + 2 * clearance,
  };
}

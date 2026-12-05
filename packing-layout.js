// The planner keeps items upright and minimizes volume over single-layer row layouts.
export function optimizeRows(units, padding, reference) {
  const full = (1 << units.length) - 1;
  const gap = padding * 10;
  const widths = new Int32Array(full + 1);
  const depths = new Int32Array(full + 1);
  for (let mask = 1; mask <= full; mask++) {
    const bit = mask & -mask;
    const item = units[31 - Math.clz32(bit)];
    widths[mask] = widths[mask ^ bit] + Math.round(item.width * 10) + gap;
    depths[mask] = Math.max(depths[mask ^ bit], Math.round(item.depth * 10) + gap);
  }

  const options = Array.from({length: full + 1});
  options[0] = [{width: 0, depth: 0}];
  for (let mask = 1; mask <= full; mask++) {
    const bestAtWidth = new Map();
    // Use the first remaining item as an anchor to avoid reordering the same rows.
    const first = mask & -mask;
    const rest = mask ^ first;
    for (let part = rest; ; part = (part - 1) & rest) {
      const row = part | first;
      for (const next of options[mask ^ row]) {
        const width = Math.max(widths[row], next.width);
        const depth = depths[row] + next.depth;
        const existing = bestAtWidth.get(width);
        if (!existing || depth < existing.depth) bestAtWidth.set(width, {width, depth, row, next});
      }
      if (part === 0) break;
    }
    // A wider and deeper footprint cannot improve the final carton.
    const frontier = [];
    for (const option of [...bestAtWidth.values()].sort((a, b) => a.width - b.width)) {
      if (!frontier.length || option.depth < frontier.at(-1).depth) frontier.push(option);
    }
    options[mask] = frontier;
  }

  const footprint = ({width, depth}) => (width + gap) * (depth + gap);
  const longestSide = ({width, depth}) => Math.max(width, depth);
  const best = options[full].reduce((selected, candidate) => {
    const difference = footprint(candidate) - footprint(selected);
    return difference < 0 || (difference === 0 && longestSide(candidate) < longestSide(selected))
      ? candidate : selected;
  });
  const rows = [];
  for (let option = best; option.row; option = option.next) {
    rows.push(units.filter((_, index) => option.row & (1 << index)));
  }
  const height = Math.max(...units.map(item => item.height)) + 2 * padding;
  const referenceFits = height <= reference.height && options[full].some(option => {
    const width = (option.width + gap) / 10;
    const depth = (option.depth + gap) / 10;
    return (width <= reference.width && depth <= reference.depth) ||
      (depth <= reference.width && width <= reference.depth);
  });
  return {rows, referenceFits, carton: {width: (best.width + gap) / 10,
    depth: (best.depth + gap) / 10, height, padding, materials: 4}};
}

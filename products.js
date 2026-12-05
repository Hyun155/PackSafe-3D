const catalog = [
  { name: 'Glass sambal jar', width: 7, depth: 7, height: 17, grams: 420, protection: 'fragile', visual: 'jar', color: 0xa73519 },
  { name: 'Kuih raya tin', width: 14, depth: 14, height: 7, grams: 380, protection: 'standard', visual: 'round', color: 0x3d8278 },
  { name: 'Ceramic mug', width: 10, depth: 10, height: 11, grams: 330, protection: 'fragile', visual: 'round', color: 0x7895d7 },
];

export const protectionLevels = {
  standard: {label: 'Sturdy · metal or rigid plastic', padding: 1},
  fragile: {label: 'Fragile · glass or ceramic', padding: 2},
  delicate: {label: 'Very fragile · thin or delicate', padding: 3},
};

export function sampleProducts(sample) {
  return sample === 'mugs' ? [{...catalog[2], count: 3, sample: true}] :
    [{...catalog[0], count: 2, sample: true}, {...catalog[1], count: 1, sample: true}];
}
export function protectionFor(units) {
  const required = units.map(item => {
    const base = protectionLevels[item.protection].padding;
    return {item, padding: base + (item.grams >= 2000 ? 1 : 0)};
  });
  const padding = Math.max(...required.map(entry => entry.padding));
  return {padding, names: [...new Set(required.filter(entry => entry.padding === padding).map(({item}) => item.name))],
    heavy: required.some(({item, padding: itemPadding}) => itemPadding === padding && item.grams >= 2000)};
}

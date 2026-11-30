// Kept out of the component files so they export only components, which React's fast refresh needs.
const ENERGY_COLORS: [RegExp, string][] = [
  [/psychic/i, '#9b5de5'], [/fire/i, '#e4572e'], [/water/i, '#3a86ff'], [/grass/i, '#2fa86b'],
  [/lightning/i, '#f2b705'], [/fighting/i, '#b5651d'], [/darkness/i, '#3d3d5c'], [/metal/i, '#8d99ae'],
  [/fairy/i, '#f06cae'], [/dragon/i, '#c9a227'],
];
export const energyColor = (n: string) => ENERGY_COLORS.find(([r]) => r.test(n))?.[1] ?? '#a0a4ab';

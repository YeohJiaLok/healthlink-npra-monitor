/** Malaysian states and federal territories, by region, with the ones a patient would call "nearby". */
export interface State { name: string; near: string[] }
export const REGIONS: { name: string; states: State[] }[] = [
  { name: 'Central', states: [
    { name: 'Kuala Lumpur', near: ['Selangor', 'Putrajaya'] },
    { name: 'Selangor', near: ['Kuala Lumpur', 'Putrajaya', 'Negeri Sembilan', 'Perak'] },
    { name: 'Putrajaya', near: ['Selangor', 'Kuala Lumpur', 'Negeri Sembilan'] },
  ] },
  { name: 'Northern', states: [
    { name: 'Penang', near: ['Kedah', 'Perak'] },
    { name: 'Kedah', near: ['Penang', 'Perlis', 'Perak'] },
    { name: 'Perak', near: ['Penang', 'Kedah', 'Selangor', 'Kelantan'] },
    { name: 'Perlis', near: ['Kedah', 'Penang'] },
  ] },
  { name: 'Southern', states: [
    { name: 'Johor', near: ['Melaka', 'Negeri Sembilan', 'Pahang'] },
    { name: 'Melaka', near: ['Negeri Sembilan', 'Johor'] },
    { name: 'Negeri Sembilan', near: ['Selangor', 'Kuala Lumpur', 'Melaka', 'Pahang'] },
  ] },
  { name: 'East Coast', states: [
    { name: 'Kelantan', near: ['Terengganu', 'Pahang', 'Perak'] },
    { name: 'Pahang', near: ['Selangor', 'Kuala Lumpur', 'Terengganu', 'Kelantan'] },
    { name: 'Terengganu', near: ['Kelantan', 'Pahang'] },
  ] },
  { name: 'East Malaysia', states: [
    { name: 'Sabah', near: ['Labuan', 'Sarawak'] },
    { name: 'Sarawak', near: ['Sabah', 'Labuan'] },
    { name: 'Labuan', near: ['Sabah', 'Sarawak'] },
  ] },
];
export const STATES = REGIONS.flatMap((r) => r.states);

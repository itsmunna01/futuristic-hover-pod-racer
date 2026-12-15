// Global tuning constants and colour themes for LUMEN RUSH.
// World units are metres; the track is a chain of SEG_LEN-long segments.

export const SEG_LEN = 12;
export const DRAW_DISTANCE = 170; // segments drawn ahead of the camera
export const N = DRAW_DISTANCE + 1;
export const NEAR = 1.5; // near clip distance

export const BASE_HALF_WIDTH = 11;
export const CAM_DIST = 17; // camera sits this far behind the pod
export const CAM_HEIGHT = 6;
export const POD_HOVER = 0.85;
export const POD_HALF_W = 1.45;
export const POD_LEN = 5.2;
export const GROUND_Y = -95; // the city floor far below the floating track

export const SECTOR_SEGS = 125; // 1500 m between sector gates
export const RIVALS_PER_HEAT = 11;
export const START_TIME = 30;

export const BASE_SPEED = 150; // m/s at heat 1 (540 km/h)
export const LAT_SPEED = 25; // max lateral speed (m/s)
export const CENTRIFUGAL = 95;
export const BOOST_DRAIN = 30; // boost units per second
export const CHAIN_TIME = 6; // seconds a combo chain stays alive
export const MAX_MULT = 8;

export interface Theme {
  name: string;
  skyTop: string;
  skyMid: string;
  skyLow: string;
  horizon: string;
  sunTop: string;
  sunBot: string;
  grid: string;
  edge: string; // track edge / barrier neon
  accent: string; // lane markings / secondary neon
  surfaceA: string;
  surfaceB: string;
  haze: string;
}

export const THEMES: Theme[] = [
  {
    name: 'ION STRAIT',
    skyTop: '#02030c',
    skyMid: '#0a0a2e',
    skyLow: '#3b0f63',
    horizon: '#ff4f9a',
    sunTop: '#ffe45c',
    sunBot: '#ff3d9e',
    grid: '#c233ff',
    edge: '#1fe5ff',
    accent: '#ff3d9e',
    surfaceA: '#0b1030',
    surfaceB: '#111743',
    haze: '#5a2a8c',
  },
  {
    name: 'NOVA MILE',
    skyTop: '#05021a',
    skyMid: '#170a45',
    skyLow: '#4a1590',
    horizon: '#b46bff',
    sunTop: '#c4f7ff',
    sunBot: '#7a4dff',
    grid: '#7a4dff',
    edge: '#b56bff',
    accent: '#25e6ff',
    surfaceA: '#0e0b33',
    surfaceB: '#16114c',
    haze: '#4a2a9a',
  },
  {
    name: 'SOLAR RIM',
    skyTop: '#0a0308',
    skyMid: '#2a0a1c',
    skyLow: '#7a1e2c',
    horizon: '#ff8a3d',
    sunTop: '#fff0a0',
    sunBot: '#ff5a2e',
    grid: '#ff5a2e',
    edge: '#ff7a2e',
    accent: '#ffd23f',
    surfaceA: '#190c1d',
    surfaceB: '#251125',
    haze: '#8a3020',
  },
  {
    name: 'VENOM GRID',
    skyTop: '#010a0d',
    skyMid: '#05262b',
    skyLow: '#0b5a48',
    horizon: '#4dffb0',
    sunTop: '#eaffd0',
    sunBot: '#22e6a0',
    grid: '#1fd6a0',
    edge: '#3dffa2',
    accent: '#25e6ff',
    surfaceA: '#06181f',
    surfaceB: '#0b222c',
    haze: '#1a6a5a',
  },
];

// Fixed gameplay colours (kept distinct from every theme's edge colour).
export const COL = {
  cell: 0xffd23f,
  pad: 0x7dff5a,
  fence: 0xff2d4a,
  white: 0xffffff,
  cyan: 0x22e3ff,
  pink: 0xff3d9e,
  amber: 0xffc93c,
  red: 0xff4d6d,
  gold: 0xffe27a,
};

// 吉隆坡双子塔 — 1:1 比例：总高 452 米，地上 88 层，两座八角塔 + 170m 空中连桥。
// 复用世界级高楼通用骨架，仅在此暴露与其他地标一致的 API。
import { planWorldGiant, createWorldGiant, worldGiantRadiusAt } from './worldgiants.js';

export const PETRONAS_HEIGHT = 452;
export const PETRONAS_FLOORS = 88;
export const PETRONAS_NAME = '吉隆坡双子塔';

export function planPetronas(layout, R, occupied = [], count = 1, center = { x: 0, z: 0 }) {
  return planWorldGiant(layout, R, occupied, 'petronas', count, center);
}
export function createPetronas(scene, spec) {
  return createWorldGiant(scene, spec);
}
export function petronasRadiusAt(y) {
  return worldGiantRadiusAt('petronas', y);
}

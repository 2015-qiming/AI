// 埃菲尔铁塔 — 1:1 比例：总高 330 米（含天线），三层真实观景平台 57/115/276 米。
// 复用世界级高楼通用骨架，仅在此暴露与其他地标一致的 API。
import { planWorldGiant, createWorldGiant, worldGiantRadiusAt } from './worldgiants.js';

export const EIFFEL_HEIGHT = 330;
export const EIFFEL_FLOORS = 3;
export const EIFFEL_NAME = '埃菲尔铁塔';

export function planEiffelTower(layout, R, occupied = [], count = 1, center = { x: 0, z: 0 }) {
  return planWorldGiant(layout, R, occupied, 'eiffeltower', count, center);
}
export function createEiffelTower(scene, spec) {
  return createWorldGiant(scene, spec);
}
export function eiffelTowerRadiusAt(y) {
  return worldGiantRadiusAt('eiffeltower', y);
}

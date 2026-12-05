// 世贸中心一号 — 1:1 比例：总高 541 米，地上 104 层，切角八边形塔身 + 玻璃塔冠。
// 复用世界级高楼通用骨架，仅在此暴露与其他地标一致的 API。
import { planWorldGiant, createWorldGiant, worldGiantRadiusAt } from './worldgiants.js';

export const WTC_HEIGHT = 541;
export const WTC_FLOORS = 104;
export const WTC_NAME = '世贸中心一号';

export function planOneWTC(layout, R, occupied = [], count = 1, center = { x: 0, z: 0 }) {
  return planWorldGiant(layout, R, occupied, 'onewtc', count, center);
}
export function createOneWTC(scene, spec) {
  return createWorldGiant(scene, spec);
}
export function wtcRadiusAt(y) {
  return worldGiantRadiusAt('onewtc', y);
}

// 台北 101 — 1:1 比例：总高 508 米，地上 101 层，八段倒梯形模块 + 风阻尼球。
// 复用世界级高楼通用骨架，仅在此暴露与其他地标一致的 API。
import { planWorldGiant, createWorldGiant, worldGiantRadiusAt } from './worldgiants.js';

export const TAIPEI_HEIGHT = 508;
export const TAIPEI_FLOORS = 101;
export const TAIPEI_NAME = '台北101';

export function planTaipei101(layout, R, occupied = [], count = 1) {
  return planWorldGiant(layout, R, occupied, 'taipei101', count);
}
export function createTaipei101(scene, spec) {
  return createWorldGiant(scene, spec);
}
export function taipeiRadiusAt(y) {
  return worldGiantRadiusAt('taipei101', y);
}

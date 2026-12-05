// 国王塔（吉达塔）— 1:1 比例：规划高度 1008 米、地上 167 层，
// 最高楼层/观景层 638 米，三片扶壁 + 退台塔冠 + 天线。
// 复用世界级高楼通用骨架，仅在此暴露与其他地标一致的 API。
import { planWorldGiant, createWorldGiant, worldGiantRadiusAt } from './worldgiants.js';

export const KINGDOM_HEIGHT = 1008;
export const KINGDOM_FLOORS = 167;
export const KINGDOM_NAME = '国王塔';

export function planKingdomTower(layout, R, occupied = [], count = 1, center = { x: 0, z: 0 }) {
  return planWorldGiant(layout, R, occupied, 'kingdomtower', count, center);
}
export function createKingdomTower(scene, spec) {
  return createWorldGiant(scene, spec);
}
export function kingdomTowerRadiusAt(y) {
  return worldGiantRadiusAt('kingdomtower', y);
}

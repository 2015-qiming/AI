// 东京晴空塔 — 1:1 比例：总高 634 米，31 层，350m 天望甲板 / 450m 天望回廊。
// 复用世界级高楼通用骨架，仅在此暴露与其他地标一致的 API。
import { planWorldGiant, createWorldGiant, worldGiantRadiusAt } from './worldgiants.js';

export const SKYTREE_HEIGHT = 634;
export const SKYTREE_FLOORS = 31;
export const SKYTREE_NAME = '东京晴空塔';

export function planTokyoSkytree(layout, R, occupied = [], count = 1) {
  return planWorldGiant(layout, R, occupied, 'skytree', count);
}
export function createTokyoSkytree(scene, spec) {
  return createWorldGiant(scene, spec);
}
export function skytreeRadiusAt(y) {
  return worldGiantRadiusAt('skytree', y);
}

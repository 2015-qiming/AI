// 自己加世界高楼 —— 只改下面的 CUSTOM_GIANTS 数组即可，保存后刷新游戏生效。
// 复用 worldgiants.js 的通用骨架（可进入大堂 / 真实楼层 / 每层内饰 / 电梯 / 顶层观景台），
// 不需要手写建模代码：外观从已有地标里挑一个模板，尺寸、层数、配色、城区自己填。
import { WORLD, satelliteBlockRects } from './world.js';
import { shenzhenBlockRects } from './shenzhen.js';
import {
  WORLD_GIANT_CONFIGS, planWorldGiant, createWorldGiant, worldGiantRadiusAt,
} from './worldgiants.js';

// ============================ 在这里加楼 ============================
// 每加一栋楼就复制一段 {...} 改里面的值；不想显示就把整段删掉或注释掉。
// 字段说明：
//   key       英文唯一 id，不能和别的楼重复（决定电梯/导航内部名）
//   name      游戏里显示的名字
//   style     外观模板，可选：
//     skytree(东京晴空塔) / taipei101(台北101) / petronas(双子塔) /
//     onewtc(世贸一号) / kingdomtower(国王塔) / eiffeltower(埃菲尔铁塔) /
//     pingan(平安) / kk100(京基100) / huarun(春笋) / diwang(地王)
//   height    总高度（含天线），单位米
//   bodyHeight 可进入主体高度（电梯最高层 = floors），单位米
//   floors    地上层数，电梯每层可达
//   observations 观景台高度数组，米
//   footprint 占地边长，米（越大越不容易和别的楼抢地块）
//   district  放在哪个城区：main(主城) / satellite(山后城) / shenzhen(深圳)
//   colors    可选配色，只写要改的；不写就沿用模板配色
export const CUSTOM_GIANTS = [
  {
    key: 'myTower',
    name: '查杀大楼',
    style: 'onewtc',
    height: 1500,
    bodyHeight: 1500,
    floors: 150,
    observations: [50],
    footprint: 90,
    district: 'main',
    colors: {
      facade: 0xffd9a0, facadeAlt: 0xf0bd7a,
      metal: 0xffe9c4, glow: 0xffe08a, accent: 0xffc96b,
      sign: '1500 m ·  x 层 · 查杀大楼',
    },
  },
  {
    key: 'ufoTower',
    name: 'UFO大楼',
    style: 'onewtc',
    height: 2500,
    bodyHeight: 2500,
    floors: 250,
    observations: [2500],
    footprint: 80,
    district: 'main',
    colors: {
      facade: 0xa8e8ff, facadeAlt: 0x76c8f0,
      metal: 0xd8f4ff, glow: 0x7ef0ff, accent: 0x5ad0ff,
      sign: '2500 m · 250 层 · UFO大楼',
    },
  },
];
// ====================================================================

// 把自定义配置注册进通用骨架。kind 用唯一 key（材质不串色），
// style 只决定外观轮廓，两者分开才能既换皮又换色。
export function registerCustomGiants() {
  for (const g of CUSTOM_GIANTS) {
    const base = WORLD_GIANT_CONFIGS[g.style] || WORLD_GIANT_CONFIGS.onewtc;
    WORLD_GIANT_CONFIGS[g.key] = {
      ...base,
      name: g.name,
      kind: g.key,
      style: g.style,
      flag: `is${g.key[0].toUpperCase()}${g.key.slice(1)}`,
      height: g.height,
      bodyHeight: g.bodyHeight,
      floors: g.floors,
      footprint: g.footprint || base.footprint,
      observations: g.observations && g.observations.length ? g.observations : [g.bodyHeight],
      colors: { ...base.colors, ...(g.colors || {}) },
    };
  }
}

// 各城区的街区布局与中心，供自动选址使用。
export function customDistrictLayout(district, mainLayout) {
  if (district === 'satellite') {
    return { layout: { blockRects: satelliteBlockRects() }, center: { x: WORLD.city2.cx, z: WORLD.city2.cz } };
  }
  if (district === 'shenzhen') {
    return { layout: { blockRects: shenzhenBlockRects() }, center: { x: WORLD.shenzhen.cx, z: WORLD.shenzhen.cz } };
  }
  return { layout: mainLayout, center: { x: 0, z: 0 } };
}

// 为指定城区规划楼位。occupied 传入已占用的街区，避免和已有地标/地铁站重叠。
export function planCustomGiants(district, layout, R, occupied = [], center = { x: 0, z: 0 }) {
  const specs = [];
  let taken = occupied;
  for (const g of CUSTOM_GIANTS) {
    if (g.district !== district) continue;
    const spec = planWorldGiant(layout, R, taken, g.key, 1, center)[0];
    if (!spec) continue;
    spec.isCustom = true;
    specs.push(spec);
    taken = [...taken, { x0: spec.x0 - 30, x1: spec.x1 + 30, z0: spec.z0 - 30, z1: spec.z1 + 30 }];
  }
  return specs;
}

export function createCustomGiant(scene, spec) {
  return createWorldGiant(scene, spec);
}

export function customGiantRadiusAt(shape, y) {
  return worldGiantRadiusAt(shape, y);
}

// 进门/接近提示用的中文名。
export function customGiantLabels() {
  const out = {};
  for (const g of CUSTOM_GIANTS) out[g.key] = g.name;
  return out;
}

// NEON DISTRICT — 主游戏启动与循环。
import * as THREE from 'three';
import { computeLayout, createCity, mulberry32 } from './city.js';
import { Car } from './car.js';
import { Player } from './player.js';
import { Input } from './input.js';
import { Traffic } from './traffic.js';
import { NPCManager } from './npc.js';
import { HUD } from './hud.js';
import { PoliceSystem } from './police.js';
import { planPoliceStation, createPoliceStation } from './policeStation.js';
import { CopManager } from './cops.js';
import { TouchControls, isTouchDevice } from './touch.js';
import { NetClient } from './net.js';
import { Aircraft, createAirfield } from './aircraft.js';
import { FlightSystem, ROUTES } from './flights.js';
import { SubwaySystem, SUBWAY_LINES, SUBWAY_LEVEL, PLATFORM_FLOOR_Y } from './subway.js';
import { TaxiSystem, FARE } from './taxi.js';
import { Helicopter, createHelipad } from './helicopter.js';
import { planInteriors, createInterior } from './interiors.js';
import { planTowers, createTower } from './towers.js';
import { planLandmarks, createLandmark } from './landmarks.js';
import { planCantonTower, createCantonTower, cantonRadiusAt } from './cantontower.js';
import { planShanghaiTower, createShanghaiTower, shanghaiRadiusAt } from './shanghai.js';
import { planOrientalPearl, createOrientalPearl, pearlRadiusAt } from './orientalpearl.js';
import { planBurjKhalifa, createBurjKhalifa, burjWingAt } from './burjkhalifa.js';
import { planTokyoSkytree, createTokyoSkytree, skytreeRadiusAt } from './tokyoskytree.js';
import { planTaipei101, createTaipei101, taipeiRadiusAt } from './taipei101.js';
import { planPetronas, createPetronas, petronasRadiusAt } from './petronas.js';
import { planOneWTC, createOneWTC, wtcRadiusAt } from './onewtc.js';
import { planKingdomTower, createKingdomTower, kingdomTowerRadiusAt } from './kingdomtower.js';
import { planEiffelTower, createEiffelTower, eiffelTowerRadiusAt } from './eiffeltower.js';
import { batchWorldStatics } from './optimize.js';
import { WORLD, createMountain, createSatelliteCity, satelliteBlockRects } from './world.js';
import { createShenzhen, planShenzhenLandmarks, createShenzhenLandmark } from './shenzhen.js';
import { Navigation } from './nav.js';
import { GroundRoute } from './groundnav.js';
import { RobberySystem } from './robbery.js';
import { ReportSystem } from './report.js';
import { AICitizenBrain } from './ai.js';
import { KidnapSystem } from './kidnap.js';
import { MilitarySystem, FACTIONS as MILITARY_FACTIONS, NEON_CAMP_GATE } from './military.js';
import { createSpaceProgram } from './space.js';
import { createMarsSurface, MARS_GRAVITY, MARS_JUMP } from './mars.js';
// 自己加的世界高楼：只改 src/customgiants.js 里的 CUSTOM_GIANTS 数组即可。
import {
  CUSTOM_GIANTS, registerCustomGiants, planCustomGiants, createCustomGiant,
  customGiantRadiusAt, customGiantLabels, customDistrictLayout,
} from './customgiants.js';

const ROBBERY_LABEL = { shop: '收银台', npc: '路人', ped: '行人', car: '车辆' };

export async function boot() {
  const el = (id) => document.getElementById(id);
  const loadBar = el('loadBar');
  const loadMsg = el('loadMsg');
  const setProgress = (p, msg) => {
    loadBar.style.width = `${Math.round(p * 100)}%`;
    if (msg) loadMsg.textContent = msg;
  };

  setProgress(0.08, '初始化渲染器…');

  // ------------------------------------------------------------------ 渲染器
  // 默认低画质：三座城市 + 地标 + 军队的网格量对浏览器压力很大，
  // 稳定优先。只有显式加 ?high=1 才恢复阴影 / 抗锯齿 / 高分辨率。
  const perfMode = /[?&]perf=1/.test(location.search);
  const highParam = /[?&]high=1/.test(location.search);
  const renderer = new THREE.WebGLRenderer({
    antialias: highParam && !perfMode,
    powerPreference: 'high-performance',
  });
  // 软件渲染器（SwiftShader / 无 GPU）始终走低画质，即使加了 ?high=1。
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpuName = dbg ? (gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
  const isSoftware = /swiftshader|llvmpipe|software/i.test(gpuName);
  const lowSpec = !highParam || isSoftware || /[?&]low=1/.test(location.search);
  // 1440p/4K 屏上高 DPR 会让像素工作量翻几倍，收益却很小。
  // 默认封顶 1.0（比原来的 1.5 少一半以上像素），性能模式更低。
  renderer.setPixelRatio(lowSpec ? 1 : Math.min(window.devicePixelRatio, perfMode ? 0.8 : 1));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = !lowSpec;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // 太阳移动缓慢；每帧重绘整城阴影图是浪费。
  // 循环改为每秒刷新几次。
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.insertBefore(renderer.domElement, document.getElementById('hud'));

  const scene = new THREE.Scene();
  // 世界扩大了约 3 倍，还多了一座巨山和山后的第二座城。每帧渲染
  // 全城建筑开销极大（数千个实例），因此保持适中的远裁剪面，
  // 让雾遮住远处。远处地标（巨山 / 第二城 / 机场）仍可通过小地图
  // 边缘标记找到，飞行时相机的远裁剪面会适度放宽（见主循环）。
  // 标记，飞行时相机的远裁剪面会放宽（见主循环）。
  scene.fog = new THREE.FogExp2(0x9ab6c9, 0.00105);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.06, 1500);
  const CAM_FAR_GROUND = perfMode ? 1000 : (lowSpec ? 900 : 1500);
  const CAM_FAR_FLY = perfMode ? 2400 : (lowSpec ? 2200 : 4400);
  // 卫星模式：一览整个地区，不裁剪远处几何 / 不受雾限制。
  const CAM_FAR_SAT = 24000;
  const SAT_MIN_HEIGHT = 160;
  const SAT_MAX_HEIGHT = 9000;
  let satSavedFog = 0.00105;
  let satSavedShadow = true;

  const vmScene = new THREE.Scene();
  // 一个装备架同时承载叠加相机和武器模型。每帧把装备架
  // 吸附到主相机上，这样武器始终刚性跟随视角，无需重设父级，
  // 也避免出现两者不同步的帧。
  const vmRig = new THREE.Group();
  vmScene.add(vmRig);
  const vmCamera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 3);
  vmRig.add(vmCamera);
  {
    // 叠加层光源挂在装备架上，否则武器距离方向光 / 环境光有几十米，
    // 会渲染成黑色。
    // 这些只影响武器：three.js 的光照范围是世界距离，
    // 普通点光源 / 聚光灯在厘米尺度上毫无用处。
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(-0.5, 1.2, 0.8);
    vmRig.add(key);
    const rim = new THREE.DirectionalLight(0x88bbff, 1.1);
    rim.position.set(0.8, 0.2, -1.0);
    vmRig.add(rim);
    const amb = new THREE.AmbientLight(0xffffff, 0.9);
    vmRig.add(amb);
  }

  // ------------------------------------------------------------------ 天空
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(3800, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x1a5a9e) },
        bottomColor: { value: new THREE.Color(0xbcd3e6) },
        offset: { value: 120 },
        exponent: { value: 0.8 },
      },
      vertexShader: `varying vec3 vWorldPosition;
        void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vWorldPosition = wp.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 topColor; uniform vec3 bottomColor; uniform float offset; uniform float exponent;
        varying vec3 vWorldPosition;
        void main(){ float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
        gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h,0.0), exponent), 0.0)), 1.0); }`,
    })
  );
  scene.add(sky);

  setProgress(0.15, '布置灯光…');

  // ------------------------------------------------------------------ 光源
  const hemi = new THREE.HemisphereLight(0xbcd6f0, 0x3a342c, 1.0);
  scene.add(hemi);
  // 来自太阳反方向的柔和补光，让背光面不会纯黑
  const fill = new THREE.DirectionalLight(0xa8c0e0, 0.55);
  fill.position.set(-120, 90, -80);
  scene.add(fill);
  // 跟随玩家 / 车辆的暖色光池（夜间街灯感）
  const heroLight = new THREE.PointLight(0xffd9a0, 0, 26, 2);
  scene.add(heroLight);
  const sun = new THREE.DirectionalLight(0xffe2b8, 2.1);  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 320;
  const SH = 72;
  sun.shadow.camera.left = -SH;
  sun.shadow.camera.right = SH;
  sun.shadow.camera.top = SH;
  sun.shadow.camera.bottom = -SH;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  // ------------------------------------------------------------------ 城市
  setProgress(0.25, '生成城市街区…');
  await frame();
  const layout = computeLayout();
  const R = mulberry32(20261128);
  // 把 CUSTOM_GIANTS 里的新楼注册进通用骨架，之后才能选址/建模。
  registerCustomGiants();
  // 出生点只在这里定义一次，方便警察局选在离玩家起始街道
  // 合理的巡逻距离处。
  const spawnPoint = {
    x: layout.roadLines[4] + layout.roadW * 0.25,
    z: layout.roadLines[4] - 12,
  };
  // 先挑选可进入建筑的占地，城市生成时会留出这些地块。
  const interiorSpecs = planInteriors(layout, R, 6);
  // 先放市中心摩天楼；之后丢弃与之碰撞的普通室内建筑。
  const towerSpecs = planTowers(layout, R, 5);
  const towerOverlap = (a, s) => a.x0 < s.x1 && a.x1 > s.x0 && a.z0 < s.z1 && a.z1 > s.z0;
  // 每座展示建筑都留宽敞净空区，让天际线呈现为
  // 彼此独立地标，而不是市中心挤成一团。
  const spreadZone = (s, pad = 60) => ({
    x0: s.x0 - pad, x1: s.x1 + pad, z0: s.z0 - pad, z1: s.z1 + pad,
  });
  const zones = towerSpecs.map((s) => spreadZone(s));
  const landmarkSpecs = planLandmarks(layout, R, zones, 3);
  zones.push(...landmarkSpecs.map((s) => spreadZone(s)));
  // 1:1 地标：广州塔（600 米）、上海中心大厦（632 米）、东方明珠（468 米）、
  // 哈里发塔（828 米）、东京晴空塔（634 米）、台北 101（508 米）、
  // 吉隆坡双子塔（452 米）、世贸中心一号（541 米）— 各自占用独立市中心街区。
  const cantonSpecs = planCantonTower(layout, R, zones, 1);
  zones.push(...cantonSpecs.map((s) => spreadZone(s)));
  const shanghaiSpecs = planShanghaiTower(layout, R, zones, 1);
  zones.push(...shanghaiSpecs.map((s) => spreadZone(s)));
  const pearlSpecs = planOrientalPearl(layout, R, zones, 1);
  zones.push(...pearlSpecs.map((s) => spreadZone(s)));
  const burjSpecs = planBurjKhalifa(layout, R, zones, 1);
  zones.push(...burjSpecs.map((s) => spreadZone(s)));
  // 世界级高楼：按真实高度与真实地上层数建模，可乘电梯到任意层。
  const skytreeSpecs = planTokyoSkytree(layout, R, zones, 1);
  zones.push(...skytreeSpecs.map((s) => spreadZone(s)));
  const taipeiSpecs = planTaipei101(layout, R, zones, 1);
  zones.push(...taipeiSpecs.map((s) => spreadZone(s)));
  // 双子塔与世贸一号迁到山后城：按山后城街区与中心选址，
  // 主城不再为它们留出地块或参与主城净空检查。
  const satelliteLayout = { blockRects: satelliteBlockRects() };
  const satelliteCenter = { x: WORLD.city2.cx, z: WORLD.city2.cz };
  const petronasSpecs = planPetronas(satelliteLayout, R, [], 1, satelliteCenter);
  const wtcSpecs = planOneWTC(satelliteLayout, R, petronasSpecs.map((s) => spreadZone(s, 24)), 1, satelliteCenter);
  // 国王塔（吉达塔）同样落在山后城，与另外两座海外高楼错开街区。
  const satelliteOccupied = [...petronasSpecs, ...wtcSpecs].map((s) => spreadZone(s, 24));
  const kingdomSpecs = planKingdomTower(satelliteLayout, R, satelliteOccupied, 1, satelliteCenter);
  // 埃菲尔铁塔也落在山后城，与另外三座高楼错开街区。
  const eiffelSpecs = planEiffelTower(satelliteLayout, R,
    [...petronasSpecs, ...wtcSpecs, ...kingdomSpecs].map((s) => spreadZone(s, 24)),
    1, satelliteCenter);
  // 深圳市中心：山后城以东的独立城区，四座 1:1 深圳地标分布在河两岸。
  // 地标选址在深圳自己的街区网格上，避开河道与彼此。
  const shenzhenSpecs = planShenzhenLandmarks(R, []);
  // 自己加的世界高楼：按配置里的 district 分到三个城区各自选址，
  // 避开已占用的地标街区；没填配置时这里返回空数组，不影响原游戏。
  const customMainSpecs = planCustomGiants('main', layout, R, zones);
  const satInfo = customDistrictLayout('satellite');
  const customSatSpecs = planCustomGiants('satellite', satInfo.layout, R,
    [...satelliteOccupied, ...eiffelSpecs.map((s) => spreadZone(s, 24))], satInfo.center);
  const szInfo = customDistrictLayout('shenzhen');
  const customShenzhenSpecs = planCustomGiants('shenzhen', szInfo.layout, R,
    shenzhenSpecs.map((s) => spreadZone(s)), szInfo.center);
  const customSpecs = [...customMainSpecs, ...customSatSpecs, ...customShenzhenSpecs];
  zones.push(...customMainSpecs.map((s) => spreadZone(s)));
  // 地铁站预留地块：每座高楼正门外 4~52 米留给站厅与站台，
  // 城市生成时这些地块不再盖普通建筑，避免出入口被墙堵死。
  const metroSpecs = [
    ...landmarkSpecs, ...cantonSpecs, ...shanghaiSpecs, ...pearlSpecs, ...burjSpecs,
    ...skytreeSpecs, ...taipeiSpecs, ...petronasSpecs, ...wtcSpecs, ...kingdomSpecs, ...eiffelSpecs,
    ...customSpecs,
  ];
  const stationRect = (s) => ({
    x0: s.doorX - 16, x1: s.doorX + 16, z0: s.z1 + 4, z1: s.z1 + 52,
  });
  const stationReserves = metroSpecs.map(stationRect);
  const satelliteStationReserves = metroSpecs.filter((s) => s.z1 < WORLD.mountain.z).map(stationRect);
  // 警察局总部：在出生点巡逻范围内选一块空地。会作为
  // 真实建筑绘制，带车库前坪，并在城市中预留该地块。
  const giantSpecs = [...skytreeSpecs, ...taipeiSpecs, ...petronasSpecs, ...wtcSpecs, ...kingdomSpecs, ...eiffelSpecs, ...customSpecs];
  const policeStationSpec = planPoliceStation(layout, spawnPoint, [
    ...zones, ...interiorSpecs, ...towerSpecs, ...landmarkSpecs,
    ...cantonSpecs, ...shanghaiSpecs, ...pearlSpecs, ...burjSpecs,
    ...skytreeSpecs, ...taipeiSpecs, ...customMainSpecs,
  ]);
  const bigBuildings = [
    ...towerSpecs, ...landmarkSpecs, ...cantonSpecs, ...shanghaiSpecs,
    ...pearlSpecs, ...burjSpecs, ...skytreeSpecs, ...taipeiSpecs, ...customMainSpecs,
  ];
  const keptInteriors = interiorSpecs.filter((s) =>
    !bigBuildings.some((t) => towerOverlap(s, t)) && !towerOverlap(s, policeStationSpec.reserve));
  const allFootprints = [...keptInteriors, ...bigBuildings, policeStationSpec.reserve, ...stationReserves];
  const city = createCity(scene, layout, R, {
    interiors: allFootprints,
    eastGate: NEON_CAMP_GATE,   // 东墙给霓虹军营留门洞，出城可达
    onProgress: (p) => setProgress(0.25 + p * 0.55, '搭建建筑…'),
  });
  const colliders = city.colliders;
  const policeStation = createPoliceStation(scene, policeStationSpec, colliders);

  // 城市正北有一条真实跑道，通过滑行道接回道路网。
  const airfield = createAirfield(scene, layout);

  // --- 扩展世界：巨山 + 山后的第二座城市和机场 ---
  setProgress(0.64, '隆起巨山…');
  await frame();
  const mountain = createMountain(scene);
  colliders.push(mountain.collider);

  setProgress(0.66, '建造山后城市…');
  await frame();
  // 山后城给迁来的地标与它们的地铁站留出空地，避免普通建筑穿过塔楼大堂或站台。
  const city2 = createSatelliteCity(scene, [
    ...petronasSpecs, ...wtcSpecs, ...kingdomSpecs, ...eiffelSpecs, ...customSatSpecs,
    ...satelliteStationReserves,
  ]);
  for (const c of city2.colliders) colliders.push(c);
  const city2Lights = city2.lights || [];

  // 第二机场位于卫星城以北。它的滑行道从卫星城
  // 而不是主城的北侧街道起步。
  const airfield2 = createAirfield(scene, layout, {
    name: 'airfield-2',
    z: WORLD.airfield2.z, x0: WORLD.airfield2.x0, x1: WORLD.airfield2.x1,
    taxiFromX: WORLD.airfield2.x0 - 52, taxiStartZ: WORLD.airfield2.taxiStartZ,
    planeOffset: 80,
  });
  // 深圳市中心：四座深圳地标 + 地铁站预留地块不生成普通楼房。
  setProgress(0.68, '建造深圳市中心…');
  await frame();
  const shenzhenStationReserves = [...shenzhenSpecs, ...customShenzhenSpecs].map(stationRect);
  const shenzhenCity = createShenzhen(scene, [
    ...shenzhenSpecs, ...customShenzhenSpecs, ...shenzhenStationReserves,
  ]);
  for (const c of shenzhenCity.colliders) colliders.push(c);
  const shenzhenLights = shenzhenCity.lights || [];
  // 深圳机场：位于深圳市中心北缘，滑行道接回深圳路网。
  const airfield3 = createAirfield(scene, layout, {
    name: 'airfield-shenzhen',
    z: WORLD.airfield3.z, x0: WORLD.airfield3.x0, x1: WORLD.airfield3.x1,
    taxiFromX: WORLD.airfield3.x0 - 52, taxiStartZ: WORLD.airfield3.taxiStartZ,
    planeOffset: 80,
  });
  const airfields = [airfield, airfield2, airfield3];
  // 两条跑道周围的真实点光源；强度随昼夜循环变化。
  const airfieldLights = airfields.flatMap((f) => f.lights || []);

  setProgress(0.66, '布置室内空间…');
  await frame();
  const interiors = [
    ...keptInteriors.map((spec) => createInterior(scene, spec)),
    ...towerSpecs.map((spec) => createTower(scene, spec)),
    ...landmarkSpecs.map((spec) => createLandmark(scene, spec)),
    ...cantonSpecs.map((spec) => createCantonTower(scene, spec)),
    ...shanghaiSpecs.map((spec) => createShanghaiTower(scene, spec)),
    ...pearlSpecs.map((spec) => createOrientalPearl(scene, spec)),
    ...burjSpecs.map((spec) => createBurjKhalifa(scene, spec)),
    ...skytreeSpecs.map((spec) => createTokyoSkytree(scene, spec)),
    ...taipeiSpecs.map((spec) => createTaipei101(scene, spec)),
    ...petronasSpecs.map((spec) => createPetronas(scene, spec)),
    ...wtcSpecs.map((spec) => createOneWTC(scene, spec)),
    ...kingdomSpecs.map((spec) => createKingdomTower(scene, spec)),
    ...eiffelSpecs.map((spec) => createEiffelTower(scene, spec)),
    ...shenzhenSpecs.map((spec) => createShenzhenLandmark(scene, spec)),
    ...customSpecs.map((spec) => createCustomGiant(scene, spec)),
  ];
  // 所有展示建筑都带 isTower，以复用电梯 / 提示逻辑，
  // 但经典的 `towers` 列表必须仍是那 5 栋市中心高楼。
  const lifts = interiors.filter((it) => it.isTower);
  const towers = lifts.filter((it) => !it.isLandmark && !it.isFloorLandmark);
  const landmarks = interiors.filter((it) => it.isLandmark);
  const cantonTower = interiors.find((it) => it.isCantonTower) || null;
  const shanghaiTower = interiors.find((it) => it.isShanghaiTower) || null;
  const orientalPearl = interiors.find((it) => it.isOrientalPearl) || null;
  const burjKhalifa = interiors.find((it) => it.isBurjKhalifa) || null;
  const tokyoSkyTree = interiors.find((it) => it.isTokyoSkytree) || null;
  const taipei101 = interiors.find((it) => it.isTaipei101) || null;
  const petronas = interiors.find((it) => it.isPetronas) || null;
  const oneWTC = interiors.find((it) => it.isOneWTC) || null;
  const kingdomTower = interiors.find((it) => it.isKingdomTower) || null;
  const eiffelTower = interiors.find((it) => it.isEiffelTower) || null;
  const pingAn = interiors.find((it) => it.isPingAn) || null;
  const kk100 = interiors.find((it) => it.isKK100) || null;
  const huarun = interiors.find((it) => it.isHuarun) || null;
  const diwang = interiors.find((it) => it.isDiwang) || null;
  // 自定义高楼：按配置顺序取回创建后的实例（带 door / floorY / solids）。
  const customTowers = CUSTOM_GIANTS.map((g) => {
    const flag = `is${g.key[0].toUpperCase()}${g.key.slice(1)}`;
    return interiors.find((it) => it.spec && it.spec.shape === g.key && it[flag]) || null;
  }).filter(Boolean);

  // 玩家是否站在建筑内，用于门口提示和切换
  // 当前碰撞集合
  const insideAny = (p) => interiors.find((it) => it.contains(p, -0.2)) || null;
  const nearDoor = (p, range = 4.5) => interiors.find((it) => {
    const d = Math.hypot(p.x - it.door.x, p.z - it.door.z);
    return d < range && Math.abs(p.z - it.door.z) > 0.2;
  }) || null;
  // 公寓内最近的可睡床铺，距离不超过 `range`
  const nearBed = (p, range = 2.6) => {
    let best = null, bestD = range;
    for (const it of interiors) {
      for (const bed of it.beds || []) {
        const d = Math.hypot(p.x - bed.position.x, p.z - bed.position.z);
        if (d < bestD) { bestD = d; best = { bed, interior: it }; }
      }
    }
    return best;
  };
  // 高楼内最近的电梯呼叫按钮 / 楼顶出口，距离不超过 `range`
  const nearElevator = (p, range = 3.2) => {
    let best = null, bestD = range;
    for (const it of lifts) {
      const onDeck = state.floorY > 0.5;
      const spot = onDeck ? it.roofSpot : it.elevator;
      const d = Math.hypot(p.x - spot.x, p.z - spot.z);
      if (d < bestD) { bestD = d; best = it; }
    }
    return best;
  };
  // 玩家当前使用的全局碰撞列表，进入建筑时切换
  const activeColliders = { current: colliders };

  setProgress(0.72, '生成车辆与行人…');
  await frame();

  // ------------------------------------------------------------------ 实体
  const input = new Input(renderer.domElement);
  const hud = new HUD(layout);
  // 导航索引 + 覆盖两座城市、两个机场和绕山道路的路网。
  // 在世界布局完成后一次性构建。
  const nav = new Navigation({ layout, city2, airfields, WORLD, interiors, policeStation });
  // 3D 视图中用一个悬浮光标标出下一个转弯（小地图绘制完整虚线路线）。
  // 几何体很轻量，导航不活动时隐藏。
  const navMarker = new THREE.Group();
  const navRing = new THREE.Mesh(
    new THREE.TorusGeometry(2.6, 0.22, 8, 28),
    new THREE.MeshBasicMaterial({ color: 0x4de8ff, transparent: true, opacity: 0.85, depthWrite: false })
  );
  navRing.rotation.x = -Math.PI / 2;
  navMarker.add(navRing);
  const navBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 0.3, 16, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x4de8ff, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide })
  );
  navBeam.position.y = 8;
  navMarker.add(navBeam);
  navMarker.visible = false;
  scene.add(navMarker);
  // 同一条路线也会画在玩家前方的路面上，
  // 这样不看小地图也能知道下一个弯。
  const groundRoute = new GroundRoute(scene);
  // 抢劫：持枪抢劫市民、商店收银台和停放的车辆获取现金。
  const robbery = new RobberySystem();
  window.__ROBBERIES__ = robbery.log;
  // 绑架：挟持路人当人质（路人独享），并可对当前人质灭口。
  const kidnaps = new KidnapSystem();
  window.__KIDNAPS__ = kidnaps.log;
  // 远处地标在小地图边缘加标记，让市中心玩家也能发现巨山 /
  // 第二城（它们远在地图范围之外）。
  hud.landmarks = [
    { x: WORLD.city2.cx, z: WORLD.city2.cz, label: '山后城', color: '#ffd27d' },
    { x: WORLD.mountain.x, z: WORLD.mountain.z, label: '巨山', color: '#b0b8c4' },
    { x: policeStation.cx, z: policeStation.cz, label: '警察局', color: '#6cc4ff' },
  ];
  const cars = [];
  const planes = [];

  // 玩家从街道中央右侧车道出发（朝 +Z）
  const startX = spawnPoint.x, startZ = spawnPoint.z;

  // ------------------------------------------------------------------ 武器
  // 所有武器都是即时命中；火箭筒命中时额外产生范围爆炸。
  const WEAPONS = [
    { id: 'pistol', name: '手枪',   damage: 34,  rate: 0.11,  range: 130, splash: 0,  auto: true,  tracer: 0xffe066 },
    { id: 'rifle',  name: '步枪',   damage: 26,  rate: 0.075, range: 190, splash: 0,  auto: true,  tracer: 0xffd24d },
    { id: 'rocket', name: '火箭筒', damage: 140, rate: 1.15,  range: 220, splash: 17, auto: false, tracer: 0xff7a3d },
  ];
  function currentWeapon() { return WEAPONS[state.weapon] || WEAPONS[0]; }
  function selectWeapon(idx, announce = true) {
    const next = ((idx % WEAPONS.length) + WEAPONS.length) % WEAPONS.length;
    if (next === state.weapon) return;
    state.weapon = next;
    player.fireCooldown = 0;
    applyViewmodelWeapon();
    if (announce) hud.toast(`已装备 ${currentWeapon().name}`, 'gold', 1400);
  }

  const player = new Player(scene, camera, input, activeColliders.current, {
    onShoot: (from, to, weapon) => handleShoot(from, to, weapon),
    getWeapon: () => currentWeapon(),
  });
  player.reset(startX, startZ, 0);
  // 建筑内地面是室内楼板，建筑外是街道高度；乘电梯下到地铁站时地面是地下站台。
  const earthFloorY = (x, z) => {
    // 高楼楼顶平台上的地面是平台高度，不是街道。
    if (state.floorY > 0.5) return state.floorY;
    // 地下站台：只在购票后乘电梯下站时生效，站台四壁由 subwaySystem.solids 阻挡。
    if (state.subwayStationId && subwaySystem) {
      const st = subwaySystem.stations.find((s) => s.id === state.subwayStationId);
      if (st && Math.abs(x - st.x) <= 9.2 && Math.abs(z - (st.z + 12)) <= 15.5) {
        return PLATFORM_FLOOR_Y;
      }
    }
    const it = insideAny({ x, z });
    return it ? 0.12 : 0;
  };
  player.floorY = earthFloorY;

  // ---- 室内 / 室外切换
  // 玩家穿过门时，活动碰撞集合在城市（不能挡门）
  // 与该房间自身的墙壁之间切换，并给出提示。
  function syncInteriorState() {
    const p = player.position;
    const inside = insideAny(p);
    if (inside) {
      if (state.interior !== inside) {
        state.interior = inside;
        player.colliders = inside.solids;
        hud.toast(`进入 ${INTERIOR_LABELS[inside.spec.kind] || '室内'}`, 'gold');
      }
    } else if (state.interior) {
      state.interior = null;
      player.colliders = colliders;
      // 在平台上时走出了高楼占地：落回街道高度
      if (state.floorY > 0.5) { state.floorY = 0; state.floorIndex = 0; }
    }
  }

  // 主车就停在玩家旁边，顺着街道方向
  const playerCar = new Car(scene, { x: startX, z: startZ + 7, yaw: 0, color: 0xe8b23a, colliders });
  cars.push(playerCar);
  const parkedColors = [0x3f8f8f, 0x9a3b58, 0x556b8f, 0xc05a2a, 0x2f5f8f];
  const freeOf = (x, z, pad) => !colliders.some((c) =>
    x > c.x0 - pad && x < c.x1 + pad && z > c.z0 - pad && z < c.z1 + pad);
  let guard = 0, parkedCount = 0;
  while (parkedCount < 5 && guard++ < 400) {
    const b = layout.blockRects[Math.floor(R() * layout.blockRects.length)];
    const alongX = R() < 0.5;
    let x, z, yaw;
    if (alongX) {
      // 车朝 +x/-x，停在朝北街区的南缘
      const onLeft = R() < 0.5;
      z = onLeft ? b.z0 - layout.roadW * 0.36 : b.z1 + layout.roadW * 0.36;
      x = b.cx + (R() - 0.5) * (layout.blockSize - 16);
      yaw = onLeft ? Math.PI / 2 : -Math.PI / 2;
    } else {
      const onLeft = R() < 0.5;
      x = onLeft ? b.x0 - layout.roadW * 0.36 : b.x1 + layout.roadW * 0.36;
      z = b.cz + (R() - 0.5) * (layout.blockSize - 16);
      yaw = onLeft ? 0 : Math.PI;
    }
    if (Math.hypot(x - startX, z - startZ) < 18) continue;
    if (!freeOf(x, z, 3)) continue;
    const c = new Car(scene, { x, z, yaw, color: parkedColors[parkedCount], colliders });
    cars.push(c);
    parkedCount++;
  }

  // ------------------------------------------------------------------ 出租车
  // 玩家自己驾驶拉客赚钱：路边 AI 乘客招手，接客后按真实里程计费，
  // 停到目的地附近下车收款。出租车复用 Car 物理并加入统一 cars 列表。
  const taxiSystem = new TaxiSystem(scene, {
    getBalance: () => state.cash,
    addCash: (v) => { state.cash += v; },
    onMessage: (msg) => hud.toast(msg, 'gold', 3200),
    onNavigate: (place) => { startNav(place); },
    nav, // AI 司机沿真实道路图寻路，不穿过建筑
  });
  // 目的地取导航里真正可驾车到达的地点（市中心、两座机场、山后城、各地标）。
  taxiSystem.setDestinations(nav.places
    .filter((p) => p.weight >= 80 || p.weight === 16)
    .map((p) => ({ name: p.name, x: p.x, z: p.z })));
  // 乘客站在主城路口与山后城 / 机场附近，生成点都在可通行街道上。
  const RL = layout.roadLines;
  const roadSpot = (i, j) => ({ x: RL[i], z: RL[j] });
  taxiSystem.setSpots([
    roadSpot(13, 14), roadSpot(14, 13), roadSpot(9, 9), roadSpot(18, 18),
    roadSpot(5, 20), roadSpot(22, 6), roadSpot(20, 20), roadSpot(6, 6),
    { x: 0, z: -1245 }, { x: WORLD.city2.cx, z: WORLD.city2.cz },
    { x: 170, z: -2700 }, { x: 0, z: -3300 },
    // 深圳市中心：河两岸与机场的乘客招手点。
    { x: WORLD.shenzhen.cx - 110, z: WORLD.shenzhen.cz - 120 },
    { x: WORLD.shenzhen.cx + 110, z: WORLD.shenzhen.cz + 120 },
    { x: WORLD.shenzhen.cx + 110, z: WORLD.shenzhen.cz - 120 },
    { x: WORLD.airfield3.x0 + 20, z: WORLD.airfield3.z + 34 },
  ]);
  for (const c of taxiSystem.spawnTaxis([
    { x: startX + 6, z: startZ - 10, yaw: Math.PI },
    { x: RL[10], z: RL[14], yaw: 0 },
    { x: RL[20], z: RL[10], yaw: Math.PI / 2 },
    { x: WORLD.city2.cx + 40, z: WORLD.city2.cz - 40, yaw: 0 },
    // 深圳市中心运营的出租车。
    { x: WORLD.shenzhen.cx + 120, z: WORLD.shenzhen.cz + 80, yaw: 0 },
    { x: WORLD.shenzhen.cx - 160, z: WORLD.shenzhen.cz - 60, yaw: Math.PI / 2 },
  ], colliders)) cars.push(c);
  taxiSystem.spawnCustomers(14);

  // 山后城与深圳市中心各自作为独立行人活动区：两城都保留各自的人气，
  // 不把街区合并成一池（合并会把山后城行人/市民摊薄到深圳街区上）。
  const satelliteRects = city2.blockRects || satelliteBlockRects();
  const shenzhenRects = shenzhenCity.blockRects || [];
  const traffic = new Traffic(scene, layout, colliders, cars, 8, { x: startX, z: startZ }, satelliteRects, shenzhenRects);
  const npcMgr = new NPCManager(scene, layout, { x: startX, z: startZ }, satelliteRects, shenzhenRects);

  // ------------------------------------------------------------------ 警察
  // 警车加入共享的 `cars` 列表，因此车灯、射击
  // 命中检测和小地图都会自动带上它们，无需特殊处理。
  let police; // 在 state 之前声明，便于 onRam 闭包引用 state


  // ------------------------------------------------------------------ 状态
  const state = {
    mode: 'foot',          // 'foot' | 'driving' | 'flying' | 'spaceflight' | ...
    planet: 'earth',       // 'earth' | 'mars' | 'station' — 外星球 / 空间站暂停地球侧 AI
    destOpen: false,       // 载人火箭目的地面板
    viewMode: 'third',     // 'third' | 'first' — 车辆 / 飞机内也使用
    satellite: false,      // 卫星俯瞰模式：无雾 / 无距离剔除 / 可缩放平移
    satTarget: new THREE.Vector3(0, 0, -1150), // 卫星镜头中心（三城 + 山 + 机场的地理中心）
    satHeight: 3600,       // 卫星镜头高度：默认能一眼看全主城→深圳
    satYaw: 0,             // 卫星地图绕 Y 轴旋转
    satFollow: false,      // 是否跟随玩家 / 当前载具
    lookOffset: 0,         // 第一人称驾车时的转头
    interior: null,        // 当前进入的室内空间，在室外时为 null
    floorY: 0,             // 站在高楼 / 地标观景台上时大于 0
    floorIndex: 0,         // 选中的地标楼层（0 = 大堂，1..20 = 楼层）
    subwayStationId: null, // 乘电梯下到地下站台后记录所在站，Esc/E 可返回地面
    currentCar: null,
    yaw: Math.PI,          // 相机环绕偏航（初始朝 +Z 俯视？-> 朝向道路）
    pitch: 0.28,
    distance: 6.2,
    wanted: 0,
    wantedTimer: 0,
    cash: 1250,
    stolenCash: 0,         // 未洗白的赃款；被捕时没收
    faction: null,         // 玩家加入的城邦阵营（在军营参军后设置）
    time: 18.5,            // 小时 0-24
    dayLength: 1300,        // 一整天对应的秒数
    hp: 100,
    weapon: 0,             // 当前武器索引（见 WEAPONS）
    sleeping: false,       // 睡眠淡出动画播放期间为 true
    started: false,
    paused: true,
    lockFailed: false,
    lastPrompt: '',
    fps: 0,
    lastDistrict: '',
    lastDt: 0,
  };
  state.yaw = player.yaw + Math.PI; // 相机在玩家身后
  state.pitch = 0.2;

  // ------------------------------------------------------------------ 地下地铁
  // 站点按高楼设置：地面入口站厅在各地标正门外，地下站台在前方 12 米、-16 米深处。
  // 玩法与航班相同（买票 → 乘电梯下站 → AI 驾驶 → 到站出站），站点换成高楼。
  const subwaySystem = new SubwaySystem(scene, {
    getBalance: () => state.cash,
    setBalance: (v) => { state.cash = v; },
    onMessage: (msg) => hud.toast(msg, 'gold', 3000),
  });
  const subwayStationDefs = [
    ['canton', '广州塔站', cantonTower],
    ['shanghai', '上海中心站', shanghaiTower],
    ['pearl', '东方明珠站', orientalPearl],
    ['burj', '哈里发塔站', burjKhalifa],
    ['skytree', '东京晴空塔站', tokyoSkyTree],
    ['taipei', '台北101站', taipei101],
    ['petronas', '双子塔站', petronas],
    ['wtc', '世贸中心站', oneWTC],
    ['kingdom', '国王塔站', kingdomTower],
    ['eiffel', '埃菲尔铁塔站', eiffelTower],
    // 机场站紧邻航班售票柜台（柜台在 x=-150 / -130、跑道南侧 34 米），
    // 坐地铁到机场后走几步就能买机票，实现地铁与航班衔接。
    ['airport_main', '主城机场站', {
      name: '主城机场 · 航站楼', door: { x: -175, z: WORLD.airfield1Z + 34 },
    }],
    ['airport_satellite', '山后城机场站', {
      name: '山后城机场 · 航站楼', door: { x: -155, z: WORLD.airfield2.z + 34 },
    }],
    ['pingan', '平安金融中心站', pingAn],
    ['kk100', '京基100站', kk100],
    ['huarun', '华润大厦站', huarun],
    ['diwang', '地王大厦站', diwang],
    ...customTowers.filter((t) => CUSTOM_GIANTS.find((g) => g.key === t.spec.shape)?.district === 'main')
      .map((t, i) => [`custom${i}`, `${t.name}站`, t]),
    ['airport_shenzhen', '深圳机场站', {
      name: '深圳机场 · 航站楼', door: { x: WORLD.airfield3.x0 - 5, z: WORLD.airfield3.z + 34 },
    }],
  ].filter((entry) => entry[2]).map(([id, name, tower]) => ({
    id, name, towerName: tower.name,
    x: tower.door.x, z: tower.door.z + 14, doorZ: tower.door.z,
  }));
  subwaySystem.setStations(subwayStationDefs);
  state.subway = subwaySystem;

  // 「被抓」统一入口：恢复生命、清除通缉并送回起点。
  function arrestPlayer(reason = '被警方逮捕') {
    // 被抓统一送回地球：火星 / 空间站重力、碰撞体与未完成的航行都要复位。
    if (state.planet === 'mars' || state.planet === 'station' || state.mode === 'spaceflight') {
      state.planet = 'earth';
      state.mode = 'foot';
      player.gravity = 26;
      player.jumpV = 8.4;
      player.floorY = earthFloorY;
      player.colliders = activeColliders.current;
      space.stationFrozen = false;
      space.crew.atMars = false;
      space.crew.atStation = false;
      if (space.crew.phase !== 'idle') {
        space.crew.phase = 'idle';
        space.crew.destination = null;
        space.crewRocket.position.copy(space.crewPad);
        space.crewRocket.userData.flame.visible = false;
      }
    }
    state.hp = 100;
    state.wanted = 0;
    state.wantedTimer = 0;
    // 非法所得会被没收；初始资金安全。
    const taken = Math.min(state.cash, state.stolenCash);
    state.cash -= taken;
    state.stolenCash = 0;
    player.reset(startX, startZ, 0);
    if (state.mode === 'flying') {
      const plane = state.currentCar;
      plane.occupied = false;
      plane.resetTo(plane.home.x, plane.home.z, plane.home.yaw);
      state.mode = 'foot';
      state.currentCar = null;
      state.viewMode = 'third';
      player.group.visible = true;
    } else if (state.mode === 'driving') {
      // 出租车被捕：乘客下车，本次行程不收款
      if (state.currentCar && state.currentCar.isTaxi) taxiSystem.cancelFare('被警方拦截');
      state.currentCar.occupied = false;
      state.currentCar.isAI = false;
      state.mode = 'foot';
      state.currentCar = null;
      player.group.visible = true;
    } else if (state.mode === 'taxi_ride') {
      // 打车被捕：行程取消，不收车费，车辆恢复空闲
      taxiSystem.cancelRide('被警方拦截');
      state.mode = 'foot';
      state.currentCar = null;
      state.viewMode = 'third';
      player.group.visible = true;
    } else if (state.mode === 'subway') {
      // 地铁上的玩家被捕：结束行程，送回起点
      if (subwaySystem.activeTrain) subwaySystem.activeTrain.boarded = false;
      subwaySystem.activeTrain = null;
      state.mode = 'foot';
      state.currentCar = null;
      player.group.visible = true;
    }
    state.subwayStationId = null;
    police.clear();
    cops.clear();
    reports.clear();
    aiSuspects.length = 0;
    aiBrain.clear();
    kidnaps.clear();
    state.floorY = 0;
    state.floorIndex = 0;
    state.interior = null;
    player.colliders = colliders;
    hud.toast(`${reason} · 已送回起点${taken > 0 ? ` · 赃款 $${taken} 被没收` : ''}`, 'bad', 3200);
  }

  // 所有玩家伤害的统一入口（警弹、撞车、火箭弹）。
  function damagePlayer(amount, reason = '受伤') {
    if (state.hp <= 0) return;
    state.hp = Math.max(0, state.hp - amount);
    flash();
    hud.toast(reason, 'bad', 1200);
    if (state.hp <= 0) arrestPlayer(reason + '倒地');
  }

  // 在床上睡觉：淡出到黑、恢复生命、清除通缉，清晨醒来。
  function sleepInBed(bed) {
    if (state.sleeping) return;
    state.sleeping = true;
    const fade = el('sleepFade');
    fade.classList.add('on');
    setTimeout(() => {
      state.hp = 100;
      state.wanted = 0;
      state.wantedTimer = 0;
      state.floorY = 0;
      state.floorIndex = 0;
      // 第二天早上站在床边醒来
      player.position.set(bed.position.x, player.floorY ? player.floorY(bed.position.x, bed.position.z) : 0, bed.position.z);
      player.velocity.set(0, 0, 0);
      state.time = 8;
      police.clear();
      cops.clear();
      reports.clear();
      kidnaps.clear();
      updateSky();
      hud.toast('睡了个好觉 · 早上 8:00，生命已恢复', 'good', 3000);
      window.__SLEEPS__ = (window.__SLEEPS__ || 0) + 1;
      setTimeout(() => {
        fade.classList.remove('on');
        state.sleeping = false;
      }, 500);
    }, 600);
  }

  police = new PoliceSystem(scene, layout, colliders, cars, {
    station: policeStation,
    onToast: (msg, kind) => hud.toast(msg, kind),
    onRam: (nx, nz, speed) => {
      // 被警车撞到：推开玩家并扣一些血
      const target = (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar : player;
      target.velocity.x += nx * speed * 0.55;
      target.velocity.z += nz * speed * 0.55;
      state.hp = Math.max(0, state.hp - 6);
      flash();
      hud.toast('被警车撞击！', 'bad', 1500);
      if (state.hp <= 0) arrestPlayer();
    },
  });

  // 步行警察：通缉时出动的武装警员。他们的曳光弹
  // 是红色的；命中会扣掉 HUD 上显示的玩家生命。
  const cops = new CopManager(scene, layout, colliders, camera, {
    onFire: (from, to) => spawnTracer(from, to, 0xff5a4d),
    onHitPlayer: (dmg) => damagePlayer(dmg, '中弹！'),
    onDown: () => {
      state.wanted = Math.min(5, state.wanted + 0.9);
      state.wantedTimer = 38;
      hud.toast('击倒警察！通缉升级', 'bad');
    },
    onToast: (msg, kind) => hud.toast(msg, kind),
  });

  // 市民目击者：看到犯罪会掏出手机报警。
  // 电话接通后通缉星级上升，警方进入警戒，
  // 警车 / 警员会迅速赶到。
  const reports = new ReportSystem(scene, {
    onReport: (pos, severity, witness, offender) => {
      // 只有「玩家犯罪」才升玩家通缉；路人抢/绑架玩家时玩家是受害者，
      // 目击者报警只让警方警戒，绝不能反过来通缉玩家（否则警方会开枪打玩家）。
      if (!offender) {
        state.wanted = Math.min(5, state.wanted + Math.max(0.5, severity));
        state.wantedTimer = Math.max(state.wantedTimer, 32);
      }
      police.setAlert();
      hud.toast(offender ? '目击者报警了！警方正在追捕犯罪嫌疑人' : '目击者报警了！警方正在赶来', 'bad', 2400);
    },
    onToast: (msg, kind, ms) => hud.toast(msg, kind, ms),
  });
  function callPolice() {
    if (!state.started) return false;
    const pos = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
      ? state.currentCar.position : player.position;
    if (!reports.callPolice(pos)) return false;
    // 911 报警把警力派给报警人，但不会把他变成嫌疑人。
    if (state.wanted <= 0) {
      police.callout(pos);
      cops.callout(pos);
      police.setAlert();
    }
    return true;
  }
  state.callPolice = callPolice;

  // ------------------------------------------------------------------ 军队 / 城市战争
  // 三座城市作为交战城邦：平时驻军巡逻，定期互相宣战并齐射导弹。
  // 导弹命中回调复用现有的爆炸伤害链（市民 / 警察 / 车辆 / 玩家）。
  // 炮弹瞄准三座城市真实的道路交叉口，命中会落在路面上炸伤行人与车辆。
  const roadTargets = {
    neon: layout.roadLines.flatMap((x) => layout.roadLines.map((z) => ({ x, z }))),
    highland: city2.roadLines.flatMap((lx) => city2.roadLines.map((lz) => ({
      x: WORLD.city2.cx + lx, z: WORLD.city2.cz + lz,
    }))),
    shenzhen: shenzhenCity.roadLines.flatMap((lx) => shenzhenCity.roadLines.map((lz) => ({
      x: WORLD.shenzhen.cx + lx, z: WORLD.shenzhen.cz + lz,
    }))),
  };
  const military = new MilitarySystem(scene, {
    lowSpec,
    roadTargets,
    onToast: (msg, kind, ms) => hud.toast(msg, kind, ms),
    onImpact: (center, radius, damage, fromId, toId, kind = 'missile') => {
      const fromName = MILITARY_FACTIONS.find((f) => f.id === fromId)?.name || '敌军';
      const label = kind === 'bomb' ? '炮弹轰炸' : '导弹轰炸';
      explodeAt(center, radius, Math.round(damage * 0.8), `${fromName}的${label}`, Math.round(damage * 1.4));
    },
    // 突击兵命中玩家：接入统一伤害入口
    onHitPlayer: (dmg, reason) => damagePlayer(dmg, reason || '中弹！'),
    // 突击刷兵点：在玩家附近找道路上的空地，避免刷进建筑里
    assaultSpawnSpot: (target, radius) => {
      const lines = layout.roadLines;
      const edge = (layout.roadW || 20) * 0.5 + 1.8;
      for (let tries = 0; tries < 14; tries++) {
        const ang = Math.random() * Math.PI * 2;
        const px = target.x + Math.cos(ang) * radius;
        const pz = target.z + Math.sin(ang) * radius;
        // 吸附到最近的纵向或横向道路
        let lx = lines[0], lz = lines[0], dx = Infinity, dz = Infinity;
        for (const L of lines) {
          const ax = Math.abs(L - px), az = Math.abs(L - pz);
          if (ax < dx) { dx = ax; lx = L; }
          if (az < dz) { dz = az; lz = L; }
        }
        const x = dz <= dx ? px : lx + (Math.random() < 0.5 ? -edge : edge);
        const z = dz <= dx ? lz + (Math.random() < 0.5 ? -edge : edge) : pz;
        let blocked = false;
        for (const c of colliders) {
          if (x > c.x0 - 1 && x < c.x1 + 1 && z > c.z0 - 1 && z < c.z1 + 1) { blocked = true; break; }
        }
        if (!blocked) return { x, z };
      }
      return null;
    },
  });

  // 三座军营接入导航：按 N 搜索「军营 / 军队 / 基地」即可规划路线。
  nav.addCamps(military.factions.map((f) => ({
    id: f.id, name: f.name, short: f.short, x: f.camp.x, z: f.camp.z,
  })));

  // 火星地表在远离地球世界的坐标上，玩家落到火星后才切换重力 / 碰撞体。
  const mars = createMarsSurface(scene, { lowSpec });

  // 航天发射场：军营以东的空地，火箭从这里飞向天空中的空间站。
  // 塔架 / 厂房加入碰撞体，进场公路保持畅通；导航可直接搜「发射场 / 火星」。
  const space = createSpaceProgram(scene, {
    lowSpec,
    mars,
    onToast: (msg, kind, ms) => hud.toast(msg, kind, ms),
    onCrewArrive: (destination) => {
      if (destination === 'mars') {
        state.planet = 'mars';
        state.mode = 'foot';
        state.interior = null;
        state.floorY = 0;
        player.colliders = mars.colliders;
        player.floorY = mars.floorY;
        player.gravity = MARS_GRAVITY;
        player.jumpV = MARS_JUMP;
        mars.placePlayer(player);
        state.yaw = player.yaw + Math.PI;
        hud.toast('🔴 火星地表 · 走到着陆火箭旁按 E 可返回地球', 'good', 5200);
      } else if (destination === 'station') {
        state.planet = 'station';
        state.mode = 'foot';
        state.interior = null;
        state.floorY = 0;
        player.colliders = [];               // 站上没有城市碰撞体
        player.floorY = () => space.stationFloorY();
        player.gravity = 3.2;                // 微重力：走起来更飘
        player.jumpV = 3.2;
        space.placePlayerOnStation(player);
        state.yaw = player.yaw + Math.PI;
        hud.toast('🛰 空间站 · 观景甲板可自由行走，回到飞船旁按 E 返航', 'good', 5200);
      } else {
        state.planet = 'earth';
        state.mode = 'foot';
        state.interior = null;
        state.floorY = 0;
        player.colliders = activeColliders.current;
        player.floorY = earthFloorY;
        player.gravity = 26;
        player.jumpV = 8.4;
        player.position.set(space.site.x + 30, 0, space.site.z + 18);
        player.velocity.set(0, 0, 0);
        player.yaw = Math.PI;
        player.group.visible = true;
        state.yaw = player.yaw + Math.PI;
        hud.toast('🌍 已返回地球 · 发射场就在你面前', 'good', 4200);
      }
    },
  });
  colliders.push(...space.colliders);
  nav.addLaunchSite({
    x: space.site.x, z: space.site.z, name: '航天发射场',
    connectTo: { x: military.factions[0].camp.x, z: military.factions[0].camp.z },
  });
  hud.landmarks.push({ x: space.site.x, z: space.site.z, label: '发射场', color: '#7dd3fc' });
  hud.landmarks.push({ x: space.stationPos.x, z: space.stationPos.z, label: '空间站', color: '#9de8ff' });

  // 三座军营的营房也纳入可进入室内（门口按 W 走入）
  for (const f of military.factions) if (f.barracks) interiors.push(f.barracks);

  // 在军营平台范围内按 E 即可参军 / 退军（不要求挤进营房、站到作战桌前）。
  // 导航终点在营房正中，玩家下车后离作战桌仍有几米，旧判定太苛刻导致「进不去」。
  const nearRecruit = (p) => {
    let best = null, bestD = Infinity;
    for (const f of military.factions) {
      const b = f.barracks;
      if (!b || !b.recruit) continue;
      const dc = Math.hypot(p.x - f.campX, p.z - f.campZ); // 到营房中心
      const dr = Math.hypot(p.x - b.recruit.position.x, p.z - b.recruit.position.z);
      if (dc < 26 || dr < 12) {
        const score = Math.min(dc, dr);
        if (score < bestD) { bestD = score; best = b; }
      }
    }
    return best;
  };
  function recruitAt(barracks) {
    const id = barracks.recruit?.factionId;
    if (!id) return;
    if (state.faction === id) {
      state.faction = null;
      hud.toast('你已退出军队', 'gold', 2400);
    } else {
      state.faction = id;
      const name = military.factions.find((f) => f.id === id)?.name || id;
      hud.toast(`🎖 你已加入 ${name} 军队 · J 键从本方发射导弹`, 'gold', 3400);
    }
  }

  // M：宣战 / 停火；J：从所属城邦（未参军则最近的城市）发射导弹。
  function toggleWar() {
    if (!state.started) return;
    if (state.faction && military.status().phase !== 'war') {
      const side = military.factions.find((f) => f.id === state.faction);
      const other = military.factions.find((f) => f.id !== state.faction);
      if (side && other) { military.declareWar(side.id, other.id); return; }
    }
    military.toggleWar();
  }
  function launchPlayerMissile() {
    if (!state.started) return;
    const focus = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
      ? state.currentCar.position : player.position;
    const list = military.factions;
    let source = state.faction ? list.find((f) => f.id === state.faction) : null;
    if (!source) source = list.slice().sort((a, b) =>
      Math.hypot(a.camp.x - focus.x, a.camp.z - focus.z) - Math.hypot(b.camp.x - focus.x, b.camp.z - focus.z))[0];
    const target = list.find((f) => f !== source && f.strength > 0) || list.find((f) => f !== source);
    if (!source || !target) return;
    const res = military.launchMissile(source.id, target.id);
    if (!res.ok) hud.toast(res.reason, 'bad', 2000);
    else hud.toast(`🚀 ${source.name} 向 ${target.name} 发射导弹 · ${Math.round(res.distance)} 米`, 'gold', 3200);
  }
  // Y：在发射场平台发射火箭，飞向空间站对接。
  function launchRocket() {
    if (!state.started) return;
    const focus = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
      ? state.currentCar.position : player.position;
    if (!space.nearPad(focus, 90)) {
      hud.toast('请前往航天发射场（导航搜「发射场」）再发射火箭', 'bad', 2800);
      return;
    }
    const res = space.launch();
    if (!res.ok) hud.toast(res.reason, 'bad', 2400);
  }
  // 载人火箭目的地面板：发射场按 E 打开，选择火星或空间站。
  const destPanel = el('destPanel');
  const destGrid = el('destGrid');
  function openDestinationPanel() {
    if (state.destOpen || !state.started) return;
    state.destOpen = true;
    destGrid.innerHTML = '';
    for (const [dest, title, sub, icon] of [
      ['mars', '火星 · 阿瑞斯基地', '低重力地表探索 · 红色荒原与加压穹顶', '🔴'],
      ['station', '近地空间站', '轨道观景甲板 · 看地球与太阳帆板', '🛰'],
    ]) {
      const b = document.createElement('button');
      b.className = 'ticket-btn dest-btn';
      b.innerHTML = `<div><div class="route">${icon} ${title}</div><div class="meta">${sub}</div></div>` +
        `<div class="price">${dest === 'mars' ? '1' : '2'}</div>`;
      b.addEventListener('click', () => chooseDestination(dest));
      destGrid.appendChild(b);
    }
    destPanel.classList.add('show');
    input.down.clear();
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
  }
  function closeDestinationPanel(relock = true) {
    if (!state.destOpen) return;
    state.destOpen = false;
    destPanel.classList.remove('show');
    input.down.clear();
    if (!touch.enabled && state.started && relock && document.pointerLockElement !== renderer.domElement) {
      try {
        const req = renderer.domElement.requestPointerLock();
        if (req && typeof req.catch === 'function') req.catch(() => {});
      } catch (_) { /* 忽略 */ }
    }
  }
  function chooseDestination(destination) {
    closeDestinationPanel(false);
    boardCrewRocket(destination);
  }

  // E：在载人火箭旁登船，飞往火星 / 空间站 / 从外星球返回地球。
  function boardCrewRocket(destination) {
    if (!state.started || state.mode !== 'foot') return;
    const res = space.boardCrew(destination);
    if (!res.ok) { hud.toast(res.reason, 'bad', 2400); return; }
    cancelNav();
    // 去程切到目的地以暂停地球侧 AI；返航途中保持当前外星球状态。
    if (destination !== 'earth') state.planet = destination;
    state.mode = 'spaceflight';
    state.currentCar = null;
    state.interior = null;
    player.group.visible = false;
  }
  // X：呼叫 / 停止敌军突击。大批敌兵冲向玩家，玩家英勇还击。
  function toggleAssault() {
    if (!state.started) return;
    const inVehicle = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar;
    // 开车 / 飞行时敌人会冲向载具，但玩家无法在载具里对枪——提示下车作战。
    if (inVehicle && !military.assault.active) {
      hud.toast('请下车作战：步行才能用武器还击敌军', 'bad', 2600);
      return;
    }
    const focus = inVehicle ? state.currentCar.position : player.position;
    military.toggleAssault(focus, state.faction);
  }
  state.toggleWar = toggleWar;
  state.launchMissile = launchPlayerMissile;
  state.launchRocket = launchRocket;
  state.openDestinationPanel = openDestinationPanel;
  state.closeDestinationPanel = closeDestinationPanel;
  state.boardCrewRocket = boardCrewRocket;
  state.toggleAssault = toggleAssault;

  // ------------------------------------------------------------------ 市民 AI
  // 附近市民的「巡逻 / 抢劫玩家」意图由服务端智谱 GLM 定期给出，
  // 密钥只在服务端；网络异常时由本地决策兜底。
  const aiBrain = new AICitizenBrain({ onToast: (m, k) => hud.toast(m, k) });
  // 正在被警方追捕的 AI 嫌疑人（NPC 或路人抢劫玩家后入列）。
  const aiSuspects = [];        // { entity, wanted, timer, arrests }
  let mugCooldownGlobal = 0;     // 全局抢劫节流，避免同一时刻多人同时抢

  // 让某个市民实施抢劫玩家：扣现金、进入抢夺姿势、触发目击报警。
  function npcMugPlayer(entity) {
    if (!entity || entity.downed || entity.arrested || entity.mugging > 0) return false;
    if (state.mode !== 'foot') return false;   // 开车 / 飞行时不适合被抢
    const dist = Math.hypot(entity.position.x - player.position.x, entity.position.z - player.position.z);
    if (dist > 3.2) return false;
    // 抢夺：扣掉玩家一部分现金，市民携带赃款并进入通缉
    const amount = Math.min(state.cash, 40 + Math.floor(Math.random() * 90));
    if (amount > 0) {
      state.cash -= amount;
      entity.cash = (entity.cash || 0) + amount;
    }
    entity.mugging = 1.1;
    entity.flee = 0;
    entity.aiIntent = 'patrol';
    entity.mugCooldown = 40 + Math.random() * 30;   // 同一人短时间内不再抢
    entity.wanted = 1;
    mugCooldownGlobal = 6;
    // 目击者（其它市民）看到抢劫会报警；犯罪主体是路人，不升玩家通缉。
    const crowd = [...traffic.peds, ...npcMgr.list].filter((e) => e !== entity);
    reports.witness(entity.position, 1.2, crowd, (e) => aiBrain.reportWilling(e.id), entity);
    // 该嫌疑人加入警方追捕名单
    if (!aiSuspects.find((s) => s.entity === entity)) {
      aiSuspects.push({ entity, wanted: 1, timer: 45 });
    }
    police.setAlert();
    police.callout(entity.position);
    cops.callout(entity.position);
    hud.toast(`${entity.name || '路人'} 抢劫了你${amount > 0 ? ` · 损失 $${amount}` : ''}！警方正在赶来`, 'bad', 3200);
    window.__MUGGINGS__ = (window.__MUGGINGS__ || 0) + 1;
    return true;
  }
  state.npcMugPlayer = npcMugPlayer;

  // 让某个市民绑架玩家：勒索赎金、造成伤害、目击报警并入列警方追捕。
  // 与抢劫的区别：赎金更高、会伤人、通缉升级更快。
  function npcKidnapPlayer(entity) {
    if (!entity || entity.downed || entity.arrested || entity.mugging > 0) return false;
    if (state.mode !== 'foot') return false;   // 开车 / 飞行时不适合被绑架
    const dist = Math.hypot(entity.position.x - player.position.x, entity.position.z - player.position.z);
    if (dist > 3.2) return false;
    // 勒索赎金：比普通抢劫更高。
    const amount = Math.min(state.cash, 60 + Math.floor(Math.random() * 120));
    if (amount > 0) {
      state.cash -= amount;
      entity.cash = (entity.cash || 0) + amount;
    }
    // 绑架伴随暴力：造成少量伤害（可能触发被捕）。
    damagePlayer(12, `${entity.name || '路人'} 绑架了你`);
    entity.mugging = 1.3;
    entity.flee = 0;
    entity.aiIntent = 'patrol';
    entity.mugCooldown = 45 + Math.random() * 30;
    entity.wanted = 2;
    mugCooldownGlobal = 7;
    // 目击者（其它市民）看到绑架会报警；犯罪主体是路人，不升玩家通缉。
    const crowd = [...traffic.peds, ...npcMgr.list].filter((e) => e !== entity);
    const witnesses = reports.witness(entity.position, 2.2, crowd, (e) => aiBrain.reportWilling(e.id), entity);
    // 该嫌疑人加入警方追捕名单（通缉更高）。
    if (!aiSuspects.find((s) => s.entity === entity)) {
      aiSuspects.push({ entity, wanted: 2, timer: 60 });
    }
    police.setAlert();
    police.callout(entity.position);
    cops.callout(entity.position);
    hud.toast(`${entity.name || '路人'} 绑架了你${amount > 0 ? ` · 被勒索 $${amount}` : ''}！已报警，警方正在赶来`, 'bad', 3600);
    window.__KIDNAPPED_PLAYER__ = (window.__KIDNAPPED_PLAYER__ || 0) + 1;
    return true;
  }
  state.npcKidnapPlayer = npcKidnapPlayer;

  // ------------------------------------------------------------------ 飞机
  // 飞机放在共享的 `cars` 数组里，因此自动继承射击、小地图
  // 和车灯逻辑；交通系统只驾驶它自己的 `vehicles` 列表。
  for (const [af, field] of airfields.entries()) {
    for (const [i, spot] of [field.start, field.start2].entries()) {
      const idx = af * 2 + i;
      const plane = new Aircraft(scene, {
        ...spot, colliders,
        home: spot,
        worldLimit: WORLD.worldLimit,
        color: idx % 4 === 0 ? 0xe6ecf5 : idx % 4 === 1 ? 0x9fc4de : idx % 4 === 2 ? 0xf0d7a0 : 0xa9d8bd,
        name: `SKYHAWK ${String(idx + 1).padStart(2, '0')}`,
        onCrash: (reason) => hud.toast(`飞机受损：${reason}`, 'bad', 2600),
      });
      planes.push(plane);
      cars.push(plane);
    }
  }
  const DUMMY_INPUT = { isDown: () => false, pressed: () => false, axisX: 0, axisY: 0, mouseDown: false };

  // ------------------------------------------------------------------ 航班
  // 两座机场之间的商业航线：玩家在柜台买票，AI 机长自动驾驶客机
  // 越过巨山往返，机上有 AI 乘客。航班客机不在 planes 物理循环里，
  // 由 FlightSystem 自己的状态机驱动。
  const flightSystem = new FlightSystem(scene, {
    getBalance: () => state.cash,
    setBalance: (v) => { state.cash = v; },
    onMessage: (msg) => hud.toast(msg, 'gold', 3200),
  });
  state.flights = flightSystem;

  // ------------------------------------------------------------------ 直升机
  // 旋翼机共用飞机数组 / 相机 / HUD，但可以垂直起降。
  // 一架停在市中心的公园里，方便步行找到；每个机场
  // 也各有一架。涂绘的 H 标志让停机坪从空中清晰可见。
  const helicopters = [];
  const helipads = [];
  const spawnHelicopter = (x, z, name, color) => {
    helipads.push(createHelipad(scene, x, z, { name: `${name} pad` }));
    const h = new Helicopter(scene, {
      x, z, yaw: Math.PI / 2, colliders,
      home: { x, z, yaw: Math.PI / 2 },
      worldLimit: WORLD.worldLimit,
      color, name,
      onCrash: (reason) => hud.toast(`直升机受损：${reason}`, 'bad', 2600),
    });
    helicopters.push(h);
    planes.push(h);
    cars.push(h);
    return h;
  };
  const downtownPark = city.parkRects.slice().sort((a, b) =>
    Math.hypot(a.cx - startX, a.cz - startZ) - Math.hypot(b.cx - startX, b.cz - startZ))[0];
  if (downtownPark) spawnHelicopter(downtownPark.cx, downtownPark.cz, 'HAWK H-1', 0x5fa8c4);
  airfields.forEach((field, i) => {
    spawnHelicopter(120, field.z + 60, `HAWK H-${i + 2}`, i % 2 ? 0xc9a2d8 : 0x9fd6b0);
  });

  // ------------------------------------------------------------------ 射击
  const raycaster = new THREE.Raycaster();
  const tracers = [];
  const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9 });
  const bulletGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 4);
  bulletGeo.rotateX(Math.PI / 2);
  // 灭口血迹：贴地的暗红圆斑，数量有上限避免无限堆积。
  const bloodStains = [];
  const bloodMat = new THREE.MeshBasicMaterial({ color: 0x7a0f16, transparent: true, opacity: 0.82, depthWrite: false });
  const bloodGeo = new THREE.CircleGeometry(1, 18);
  bloodGeo.rotateX(-Math.PI / 2);
  function spawnBlood(pos) {
    const m = new THREE.Mesh(bloodGeo, bloodMat);
    const r = 0.9 + Math.random() * 0.7;
    m.scale.set(r, r, r);
    m.position.set(pos.x, (pos.y || 0) + 0.03, pos.z);
    m.rotation.z = Math.random() * Math.PI;
    scene.add(m);
    bloodStains.push(m);
    if (bloodStains.length > 40) scene.remove(bloodStains.shift());
  }

  function handleShoot(from, to, weapon = currentWeapon()) {
    window.__SHOTS__ = (window.__SHOTS__ || 0) + 1;
    vmBobKick = weapon.splash ? 1.8 : 1; // 火箭筒后坐力更大
    const range = weapon.range || 130;
    const dmg = weapon.damage ?? 34;
    const dir = to.clone().sub(from).normalize();

    // 近似建筑命中检测：沿射线对照碰撞体逐步前进
    let hitDist = range;
    let hitPoint = null;
    const step = 1.2;
    for (let d = 1; d < range; d += step) {
      const px = from.x + dir.x * d;
      const pz = from.z + dir.z * d;
      const py = from.y + dir.y * d;
      if (py < 0) break;
      let inside = false;
      for (const c of colliders) {
        if (px > c.x0 && px < c.x1 && pz > c.z0 && pz < c.z1 && py < (c.h ?? 3.2)) { inside = true; break; }
      }
      if (inside) { hitDist = d; hitPoint = new THREE.Vector3(px, py, pz); break; }
    }

    // 最近的目标获胜；行人、有名字的 NPC 和警察现在都有 hp
    let pedHit = null, pedDist = hitDist;
    for (const ped of traffic.peds) {
      if (ped.alive === false) continue;
      const t = raySphere(from, dir, new THREE.Vector3(ped.position.x, 1.0, ped.position.z), 0.8);
      if (t !== null && t < pedDist) { pedDist = t; pedHit = ped; }
    }
    let npcHit = null, npcDist = pedDist;
    for (const npc of npcMgr.list) {
      if (npc.alive === false) continue;
      const t = raySphere(from, dir, new THREE.Vector3(npc.position.x, 1.05, npc.position.z), 0.85);
      if (t !== null && t < npcDist) { npcDist = t; npcHit = npc; }
    }
    let copHit = null, copDist = npcDist;
    for (const cop of cops.list) {
      if (!cop.alive) continue;
      const t = raySphere(from, dir, new THREE.Vector3(cop.position.x, 1.05, cop.position.z), 0.8);
      if (t !== null && t < copDist) { copDist = t; copHit = cop; }
    }
    let carHit = null, carDist = copDist;
    for (const c of cars) {
      if (c === state.currentCar) continue;
      const t = raySphere(from, dir, new THREE.Vector3(c.position.x, 0.8, c.position.z), 1.7);
      if (t !== null && t < carDist) { carDist = t; carHit = c; }
    }
    // 敌军突击兵：战场目标，命中不触发市民报警 / 通缉。
    // 只在建筑与车辆未挡住的距离内检测，避免隔墙打中人。
    const assaultHit = military.raycastAssault(from, dir, Math.min(hitDist, carDist));

    let end;
    if (assaultHit) end = from.clone().addScaledVector(dir, assaultHit.dist);
    else if (copHit) end = from.clone().addScaledVector(dir, copDist);
    else if (npcHit) end = from.clone().addScaledVector(dir, npcDist);
    else if (pedHit) end = from.clone().addScaledVector(dir, pedDist);
    else if (carHit) end = from.clone().addScaledVector(dir, carDist);
    else end = hitPoint || from.clone().addScaledVector(dir, hitDist);

    // 直接命中的伤害
    let violent = false;
    if (assaultHit) {
      const res = military.damageAssault(assaultHit.unit, dmg);
      flash();
      if (res.killed) hud.toast('击倒敌军士兵！', 'good', 1100);
    } else if (copHit) {
      copHit.damage(dmg);
      violent = true;
      if (!copHit.downed) {
        state.wanted = Math.min(5, state.wanted + 0.4);
        state.wantedTimer = 35;
        hud.toast('击中警察！', 'bad');
      }
    } else if (npcHit) {
      npcHit.damage(dmg);
      violent = true;
      state.wanted = Math.min(5, state.wanted + (npcHit.downed ? 2.2 : 1.6));
      state.wantedTimer = 30;
      hud.toast(npcHit.downed ? `${npcHit.name} 被击倒` : `你击中了${npcHit.name}`, 'bad');
    } else if (pedHit) {
      pedHit.damage(dmg);
      violent = true;
      state.wanted = Math.min(5, state.wanted + (pedHit.downed ? 1.8 : 1.4));
      state.wantedTimer = 30;
      hud.toast(pedHit.downed ? '行人被击倒' : '你击中了行人', 'bad');
    } else if (carHit) {
      carHit.velocity.x += dir.x * 2.5;
      carHit.velocity.z += dir.z * 2.5;
      const bump = carHit.isPolice ? 1.4 : 0.35;
      state.wanted = Math.min(5, state.wanted + bump);
      state.wantedTimer = carHit.isPolice ? 40 : 25;
      if (carHit.isPolice) hud.toast('袭击警车！', 'bad');
    }
    if (violent) {
      flash();
      // 附近市民看到开枪会拨打 911。
      reports.witness(end, weapon.splash ? 2.2 : (pedHit || npcHit ? 1.6 : 1.1),
        [...traffic.peds, ...npcMgr.list], (e) => aiBrain.reportWilling(e.id));
    }

    // 火箭筒：命中点周围的范围伤害
    if (weapon.splash > 0) explodeAt(end, weapon.splash, dmg);

    spawnTracer(from, end, weapon.tracer, weapon.splash ? 3.4 : 1);
    flashLight(from, weapon.splash ? 90 : 40);
  }

  // 范围爆炸：伤害爆炸点附近所有目标并推开车辆。
  function explodeAt(center, radius, damage, reason = '被自己的火箭炸伤', playerDamage = 28) {
    spawnExplosion(center, radius);
    window.__EXPLOSIONS__ = (window.__EXPLOSIONS__ || 0) + 1;
    const within = (pos) => Math.hypot(pos.x - center.x, pos.z - center.z) <= radius;
    for (const ped of traffic.peds) {
      if (ped.alive !== false && within(ped.position)) ped.damage(damage);
    }
    for (const npc of npcMgr.list) {
      if (npc.alive !== false && within(npc.position)) npc.damage(damage);
    }
    for (const cop of cops.list) {
      if (cop.alive && within(cop.position)) cop.damage(damage);
    }
    // 范围爆炸同样能杀伤敌军突击兵
    if (military && military.assault.active) {
      for (const u of military.assaultUnits.slice()) {
        if (u.state !== 'dead' && within({ x: u.x, z: u.z })) military.damageAssault(u, damage);
      }
    }
    for (const c of cars) {
      if (!within(c.position)) continue;
      const dx = c.position.x - center.x, dz = c.position.z - center.z;
      const l = Math.hypot(dx, dz) || 1;
      c.velocity.x += (dx / l) * 12;
      c.velocity.z += (dz / l) * 12;
    }
    // 火箭弹 / 导弹命中范围内的人也会受伤
    if (within(player.position)) damagePlayer(playerDamage, reason);
  }

  function raySphere(o, d, c, r) {
    const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
    const b = ox * d.x + oy * d.y + oz * d.z;
    const cc = ox * ox + oy * oy + oz * oz - r * r;
    const disc = b * b - cc;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return t > 0.5 ? t : null;
  }

  function spawnTracer(a, b, color = 0xffe066, thick = 1) {
    const len = a.distanceTo(b);
    const mat = tracerMat.clone();
    mat.color.setHex(color);
    const m = new THREE.Mesh(bulletGeo, mat);
    m.position.copy(a);
    m.scale.set(thick, thick, len);
    m.lookAt(b);
    scene.add(m);
    tracers.push({ mesh: m, life: thick > 2 ? 0.22 : 0.08 });
    // 命中火花
    const sp = new THREE.Mesh(new THREE.SphereGeometry(0.12 * thick, 6, 5), tracerMat.clone());
    sp.material.color.setHex(color);
    sp.position.copy(b);
    scene.add(sp);
    tracers.push({ mesh: sp, life: 0.12, grow: true });
  }

  // 火箭筒火球的扩散动画。
  const explosions = [];
  function spawnExplosion(center, radius) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xff8a3d, transparent: true, opacity: 0.85, depthWrite: false });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), mat);
    ball.position.copy(center);
    ball.scale.setScalar(0.5);
    scene.add(ball);
    explosions.push({ mesh: ball, t: 0, radius });
    const light = new THREE.PointLight(0xff7a3d, 120, radius * 4, 2);
    light.position.copy(center);
    scene.add(light);
    explosions.push({ light, t: 0 });
  }
  function updateExplosions(dt) {
    for (let i = explosions.length - 1; i >= 0; i--) {
      const e = explosions[i];
      e.t += dt;
      if (e.mesh) {
        e.mesh.scale.setScalar(0.5 + e.radius * Math.min(1, e.t * 3.2));
        e.mesh.material.opacity = Math.max(0, 0.85 - e.t * 1.6);
      }
      if (e.light) e.light.intensity = Math.max(0, 120 - e.t * 600);
      if (e.t > 0.55) {
        if (e.mesh) { scene.remove(e.mesh); e.mesh.geometry.dispose(); e.mesh.material.dispose(); }
        if (e.light) scene.remove(e.light);
        explosions.splice(i, 1);
      }
    }
  }

  const muzzleLight = new THREE.PointLight(0xffcc66, 0, 14, 2);
  scene.add(muzzleLight);
  let muzzleTimer = 0;
  function flashLight(from, intensity = 40) {
    muzzleLight.position.copy(from);
    muzzleLight.intensity = intensity;
    muzzleTimer = 0.05;
  }

  const flashEl = el('flash');
  function flash() {
    flashEl.style.opacity = '0.45';
    setTimeout(() => (flashEl.style.opacity = '0'), 60);
  }

  // ------------------------------------------------------------------ 第一人称武器模型
  // 在从眼睛沿 -Z 指向的局部坐标系中构建；模型组挂在相机下，
  // 因此自动继承视角变换。
  const viewmodel = new THREE.Group();
  viewmodel.visible = false;
  // 按约 1 单位 = 10 厘米制作；缩放后作为角落里紧凑的配枪。
  viewmodel.scale.setScalar(0.85);
  camera.add(viewmodel);
  // 内层刚体保持制作时的枪管指向准星；外层组只负责
  // 走路晃动和后坐力，因此武器刚性跟随相机，
  // 不会滞后或偏离中央准星。
  const vmGunRig = new THREE.Group();
  vmGunRig.rotation.set(0.03, -0.2, 0.03);
  viewmodel.add(vmGunRig);
  scene.add(camera); // 相机必须挂在场景图中，子对象才会渲染
  const vmWeaponGroups = []; // 每把武器一个装备架，只显示当前装备的那把
  {
    // 使用自发光材质，让武器在任何光照（白天、黄昏、夜晚）下都清晰。
    const vmGun = new THREE.MeshStandardMaterial({ color: 0x34383f, emissive: 0x1e232b, emissiveIntensity: 1, metalness: 0.35, roughness: 0.45 });
    const vmGunHi = new THREE.MeshStandardMaterial({ color: 0x5e6672, emissive: 0x3a4049, emissiveIntensity: 1, metalness: 0.5, roughness: 0.3 });
    const vmGlove = new THREE.MeshStandardMaterial({ color: 0x2c8098, emissive: 0x123842, emissiveIntensity: 1, roughness: 0.8 });
    const vmSkin = new THREE.MeshStandardMaterial({ color: 0xc98d63, emissive: 0x3a2415, emissiveIntensity: 1, roughness: 0.85 });
    const vmOlive = new THREE.MeshStandardMaterial({ color: 0x4a5039, emissive: 0x1a1e12, emissiveIntensity: 1, metalness: 0.3, roughness: 0.7 });
    const vmRust = new THREE.MeshStandardMaterial({ color: 0x6b4230, emissive: 0x2a160c, emissiveIntensity: 1, metalness: 0.5, roughness: 0.5 });

    const AX = 0.165; // 整把武器的横向偏移
    const hands = (b) => {
      b(0.20, 0.20, 0.22, vmGlove, AX, -0.66, -0.66, 0.34);
      b(0.20, 0.28, 0.20, vmGlove, AX + 0.03, -0.88, -0.46, 0.5);
      b(0.15, 0.13, 0.17, vmSkin, AX, -0.76, -0.60, 0.34);
    };
    const mkGroup = () => {
      const grp = new THREE.Group();
      vmGunRig.add(grp);
      vmWeaponGroups.push(grp);
      return (w, h, d, mat, x, y, z, rx = 0) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z); m.rotation.x = rx; grp.add(m); return m;
      };
    };

    // 1) 手枪 — 紧凑配枪（原始模型）
    {
      const bx = mkGroup();
      bx(0.17, 0.15, 0.86, vmGunHi, AX, -0.30, -1.28);
      bx(0.15, 0.10, 0.70, vmGun, AX, -0.39, -1.24);
      bx(0.10, 0.09, 0.16, vmGun, AX, -0.31, -1.72);
      bx(0.03, 0.05, 0.03, vmGunHi, AX, -0.21, -1.66);
      bx(0.13, 0.045, 0.05, vmGun, AX, -0.21, -0.90);
      bx(0.055, 0.03, 0.26, vmGun, AX, -0.47, -1.02);
      bx(0.055, 0.13, 0.035, vmGun, AX, -0.41, -0.89);
      bx(0.14, 0.42, 0.19, vmGun, AX, -0.66, -0.70, 0.34);
      hands(bx);
    }
    // 2) 步枪 — 长枪管、弹匣、枪托、前握把
    {
      const bx = mkGroup();
      bx(0.13, 0.16, 1.35, vmGunHi, AX, -0.28, -1.85); // 上机匣
      bx(0.12, 0.11, 1.05, vmGun, AX, -0.40, -1.70);   // 下机匣
      bx(0.07, 0.07, 0.85, vmGun, AX, -0.28, -2.65);   // 长枪管
      bx(0.10, 0.10, 0.14, vmGunHi, AX, -0.28, -3.02); // 枪口制退器
      bx(0.035, 0.07, 0.05, vmGunHi, AX, -0.15, -2.85); // 准星
      bx(0.16, 0.05, 0.30, vmGunHi, AX, -0.14, -1.35); // 提把导轨
      bx(0.11, 0.34, 0.16, vmGun, AX, -0.62, -1.45, 0.20); // 斜插弹匣
      bx(0.14, 0.30, 0.42, vmGun, AX, -0.46, -0.72);   // 枪托
      bx(0.10, 0.24, 0.14, vmGun, AX, -0.60, -1.10, 0.18); // 握把
      bx(0.06, 0.16, 0.06, vmGunHi, AX, -0.50, -2.10); // 前握把
      hands(bx);
    }
    // 3) 火箭筒 — 肩扛粗管，带握把和瞄具
    {
      const bx = mkGroup();
      bx(0.30, 0.30, 2.10, vmRust, AX, -0.20, -2.30);  // 主发射管
      bx(0.34, 0.34, 0.16, vmGunHi, AX, -0.20, -3.30); // 枪口环
      bx(0.32, 0.32, 0.14, vmGunHi, AX, -0.20, -1.28); // 尾部环
      bx(0.16, 0.10, 0.30, vmGun, AX, -0.42, -2.05);   // 扳机组件
      bx(0.12, 0.36, 0.16, vmGun, AX, -0.58, -2.00, 0.20); // 垂直握把
      bx(0.06, 0.14, 0.06, vmGunHi, AX, 0.02, -1.55);  // 机械瞄具
      bx(0.22, 0.06, 0.40, vmGunHi, AX, -0.06, -2.45); // 顶部导轨
      bx(0.20, 0.30, 0.20, vmGlove, AX, -0.52, -2.00, 0.20);
      bx(0.18, 0.26, 0.20, vmSkin, AX, -0.62, -1.98, 0.20);
    }
  }
  // 相机空间中的枪口标记，用于第一人称曳光弹起点
  const fpMuzzle = new THREE.Object3D();
  fpMuzzle.position.set(0.165, -0.31, -1.9);
  vmGunRig.add(fpMuzzle);
  function applyViewmodelWeapon() {
    for (let i = 0; i < vmWeaponGroups.length; i++) vmWeaponGroups[i].visible = (i === state.weapon);
    // 手枪整体缩小，重型武器整体放大。
    viewmodel.scale.setScalar(state.weapon === 0 ? 0.85 : state.weapon === 1 ? 0.8 : 0.72);
  }
  applyViewmodelWeapon();

  let vmBobKick = 0;
  function updateViewmodel(dt, speed) {
    if (!viewmodel.visible) viewmodel.visible = true;
    const bobAmt = Math.min(speed / 8, 1) * (player.onGround ? 1 : 0.25);
    const bobX = Math.cos(player.walkPhase) * 0.006 * bobAmt;
    const bobY = Math.abs(Math.sin(player.walkPhase)) * 0.006 * bobAmt;
    vmBobKick = Math.max(0, vmBobKick - dt * 8);
    // 武器挂在相机下，因此这里的所有运动都是相机局部的。
    viewmodel.position.set(bobX, bobY - vmBobKick * 0.02, vmBobKick * 0.04);
    viewmodel.rotation.set(0, 0, vmBobKick * 0.1);
  }
  function hideViewmodel() { viewmodel.visible = false; }

  // ------------------------------------------------------------------ HUD 接线
  function updateHUD(dt) {
    const flying = state.mode === 'flying';
    const vehicle = (state.mode === 'driving' || flying) ? state.currentCar : null;
    const kmh = vehicle ? vehicle.getSpeedKmh() : 0;
    el('speedVal').innerHTML = `${Math.round(kmh)}<span>KM/H</span>`;
    const maxKmh = flying ? (state.currentCar.isHelicopter ? 240 : 340) : 170;
    el('speedBarFill').style.width = `${Math.min(100, (kmh / maxKmh) * 100)}%`;
    el('gear').textContent = vehicle ? vehicle.gear : 'N';
    el('vehLabel').textContent = flying ? state.currentCar.name : (vehicle && vehicle.isTaxi ? 'TAXI' : 'VOLT GT');
    el('altVal').textContent = flying ? `ALT ${Math.round(state.currentCar.altitude)} M` : '';
    el('speedo').classList.toggle('show', !!vehicle);
    // 出租车计价器：自己拉客赚钱 / 坐 AI 司机打车花钱，都显示实时里程与费用
    const fare = taxiSystem.activeFare;
    const ride = taxiSystem.activeRide;
    el('taxiMeter').classList.toggle('show', !!fare || !!ride);
    if (fare) {
      el('taxiFare').textContent = `+$${Math.ceil(fare.fare)}`;
      el('taxiSub').textContent = `拉客 ${fare.distanceKm.toFixed(2)} km → ${fare.customer.destination.name}`;
    } else if (ride) {
      el('taxiFare').textContent = `-$${Math.ceil(ride.fare)}`;
      el('taxiSub').textContent = `打车 ${ride.distanceKm.toFixed(2)} km → ${ride.destination.name}`;
    }
    document.body.classList.toggle('flying', flying);

    for (let i = 0; i < 5; i++) {
      const s = document.querySelectorAll('.star')[i];
      s.classList.toggle('on', i < Math.round(state.wanted));
    }
    el('cashVal').textContent = state.cash.toLocaleString('en-US');

    // 玩家生命 — 警弹会扣这个
    const hpPct = Math.max(0, Math.min(100, state.hp));
    el('healthBarFill').style.width = `${hpPct}%`;
    el('healthBarFill').style.background = hpPct > 50
      ? 'linear-gradient(90deg,#3dff88,#7dffb0)'
      : hpPct > 25 ? '#ffd24d' : '#ff3b54';
    el('healthVal').textContent = Math.round(hpPct);

    // 当前装备武器
    const w = currentWeapon();
    el('weaponName').textContent = w.name;
    el('weaponIcon').textContent = w.splash ? '✦' : w.id === 'rifle' ? '▬' : '▰';
    el('weaponHud').classList.toggle('show', state.mode === 'foot');

    // 战况面板：三城兵力 / 导弹 / 交战双方
    {
      const ms = military.status();
      const as = ms.assault || { active: false };
      const ss = space.status();
      const warHint = `E 登船选目的地 · X 突击 · M 宣战 · J 导弹 · Y 无人火箭${ss.inFlight ? '（飞行中）' : ''}`;
      if (el('warHint').textContent !== warHint) el('warHint').textContent = warHint;
      const hudPanel = el('warHud');
      hudPanel.classList.toggle('war', ms.phase === 'war' || as.active);
      el('warTag').textContent = as.active
        ? `⚔ ${as.enemy}突击 · 第 ${as.wave} 波`
        : ms.phase === 'war'
          ? `⚔ 交战中 ${Math.floor(ms.war.elapsed / 60)}:${String(ms.war.elapsed % 60).padStart(2, '0')}`
          : ms.phase === 'ceasefire' ? '🕊 停火整顿' : '⚑ 和平时期';
      if (state.faction) {
        const mine = ms.factions.find((f) => f.id === state.faction);
        if (mine) el('warTag').textContent += ` · 你:${mine.short}`;
      }
      const holder = el('warFactions');
      if (holder.children.length !== ms.factions.length) {
        holder.innerHTML = ms.factions.map((f) =>
          `<div class="warFaction" data-id="${f.id}"><span class="dot" style="background:${f.color}"></span>` +
          `<span class="nm">${f.short}</span><span class="bar"><i style="background:${f.color}"></i></span>` +
          `<span class="pct"></span></div>`).join('');
      }
      for (const f of ms.factions) {
        const row = holder.querySelector(`[data-id="${f.id}"]`);
        if (!row) continue;
        row.querySelector('.bar i').style.width = `${f.strength}%`;
        row.querySelector('.pct').textContent = `${f.strength}%`;
      }
      const inf = ms.infantry || { marching: 0, fighting: 0, dead: 0 };
      const infTxt = (inf.marching || inf.fighting || inf.dead)
        ? ` · 🪖<span style="color:#ffd27d">步兵 ${inf.fighting + inf.marching}${inf.dead ? ` (阵亡${inf.dead})` : ''}</span>` : '';
      el('warVs').innerHTML = as.active
        ? `<span style="color:${as.enemyColor || '#ff6b6b'}">敌军 ${as.alive}</span>` +
          `<span class="vs">VS</span><span>你</span>` +
          `<span style="margin-left:auto;color:#7dffb0">歼敌 ${as.killed}</span>`
        : ms.war
          ? `<span style="color:${ms.war.a.color}">${ms.war.a.short}</span> ` +
            `<span>${ms.war.a.strength}</span><span class="vs">VS</span>` +
            `<span>${ms.war.b.strength}</span> <span style="color:${ms.war.b.color}">${ms.war.b.short}</span>` +
            `<span style="margin-left:auto;color:#ff9b6a">导弹 ${ms.missilesInFlight}</span>` +
            `<span style="color:#ff9b6a">路面 ${ms.streetStrikes}</span>` + infTxt
          : `<span style="color:#7fa0b6">下次可能开战：${ms.nextWarIn === null ? '关闭' : ms.nextWarIn + 's'}</span>` +
            `<span style="margin-left:auto;color:#7fa0b6">已交战 ${ms.warsFought} 次</span>`;
    }

    // 当前星球 / 航行状态
    {
      const panel = el('planetHud');
      let tag = '🌍 地球', hint = '发射场按 E 登船去火星 / 空间站';
      if (state.mode === 'spaceflight') {
        const cs = space.status().crew;
        tag = cs.destination === 'mars' ? '🚀 前往火星'
          : cs.destination === 'station' ? '🚀 前往空间站' : '🚀 返回地球';
        hint = cs.phase === 'flight' ? `航行 ${Math.round(cs.progress * 100)}%` : '倒计时中';
      } else if (state.planet === 'mars') {
        tag = '🔴 火星地表';
        hint = mars.nearRocket(player.position, 18) ? 'E 登船返航' : '探索 · 回到火箭返航';
      } else if (state.planet === 'station') {
        tag = '🛰 空间站';
        hint = space.nearCrewRocket(player.position, 18) ? 'E 登船返航' : '甲板漫步 · 回飞船返航';
      }
      if (el('planetTag').textContent !== tag) el('planetTag').textContent = tag;
      if (el('planetHint').textContent !== hint) el('planetHint').textContent = hint;
      panel.classList.toggle('mars', state.planet === 'mars');
      panel.classList.toggle('station', state.planet === 'station');
    }

    // 时钟
    const h = Math.floor(state.time);
    const m = Math.floor((state.time - h) * 60);
    el('clock').textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} · 第一天`;

    // 根据位置显示区域名
    const pos = (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar.position : player.position;
    const name = state.planet === 'mars' ? '火星 · 阿瑞斯基地'
      : state.planet === 'station' ? '近地空间站 · 观景甲板' : districtName(pos, layout);
    if (name !== state.lastDistrict) {
      state.lastDistrict = name;
      el('district').textContent = name;
    }

    // 准星：第一人称下它就是实际瞄准点，始终显示。
    const fpNow = state.viewMode === 'first' && state.mode === 'foot';
    document.body.classList.toggle('firstperson', fpNow);
    el('crosshair').classList.toggle('show', state.mode === 'foot' && (player.aiming || fpNow));
    hud.drawMinimap(pos, state.mode === 'driving' ? state.currentCar.yaw : player.yaw, state, cars, traffic, npcMgr.list, cops.list, net.getMarkers(),
      nav.active ? nav.route : null, nav.destination);
  }

  function setPrompt(html) {
    if (html === state.lastPrompt) return;
    state.lastPrompt = html;
    const p = el('prompt');
    p.innerHTML = html;
    p.classList.toggle('show', !!html);
  }

  // ------------------------------------------------------------------ 地标楼层选择
  // 888 米地标可以停在其中任意 20 层。面板参照
  // 导航搜索界面；选择楼层后玩家传送到该层的
  // 观景平台，`state.floorY` 记录当前站立高度。
  const floorPanel = el('floorPanel');
  const floorTitle = el('floorTitle');
  const floorGrid = el('floorGrid');
  let floorBuilding = null;
  let floorOpen = false;
  state.floorOpen = false;

  function renderFloorGrid() {
    if (!floorBuilding) return;
    floorTitle.textContent = `${floorBuilding.name} · 电梯`;
    floorGrid.innerHTML = '';
    const levels = [{ n: 0, label: 'G', sub: '大堂' }];
    for (let n = 1; n <= floorBuilding.totalFloors; n++) {
      const theme = floorBuilding.floorThemes?.[n - 1];
      levels.push({
        n, label: `${n}F`,
        sub: `${Math.round(floorBuilding.floorY(n))} m${theme ? ` · ${theme.name}` : ''}`,
      });
    }
    for (const lv of levels) {
      const b = document.createElement('button');
      b.className = 'floor-btn' + (state.floorIndex === lv.n ? ' cur' : '');
      const fl = document.createElement('span');
      fl.className = 'fl'; fl.textContent = lv.label;
      const fh = document.createElement('span');
      fh.className = 'fh'; fh.textContent = lv.sub;
      b.append(fl, fh);
      b.addEventListener('click', () => goToFloor(lv.n));
      floorGrid.appendChild(b);
    }
  }

  function goToFloor(n) {
    if (!floorBuilding) return;
    const lm = floorBuilding;
    const y = n <= 0 ? 0 : lm.floorY(n);
    state.floorY = y;
    state.floorIndex = n;
    const spot = n <= 0
      ? new THREE.Vector3(lm.elevator.x, 0.12, lm.elevator.z + 1.2)
      : lm.spotAt(n);
    player.position.copy(spot);
    player.velocity.set(0, 0, 0);
    state.interior = lm;
    player.colliders = lm.solids;
    closeFloorPanel();
    const theme = n > 0 ? lm.floorThemes?.[n - 1] : null;
    hud.toast(n <= 0 ? `回到 ${lm.name} 大堂`
      : `抵达 ${lm.name} ${n}F · ${theme ? `${theme.name} · ` : ''}${Math.round(y)} 米`, 'gold', 2200);
  }

  function openFloorPanel(lm) {
    if (!lm || !(lm.isLandmark || lm.isFloorLandmark)) return;
    floorBuilding = lm;
    floorOpen = true;
    state.floorOpen = true;
    renderFloorGrid();
    floorPanel.classList.add('show');
    input.down.clear();
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
  }

  function closeFloorPanel(relock = true) {
    if (!floorOpen) return;
    floorOpen = false;
    state.floorOpen = false;
    floorPanel.classList.remove('show');
    floorBuilding = null;
    input.down.clear();
    if (!touch.enabled && state.started && relock && document.pointerLockElement !== renderer.domElement) {
      try {
        const req = renderer.domElement.requestPointerLock();
        if (req && typeof req.catch === 'function') req.catch(() => {});
      } catch (_) { /* 忽略 */ }
    }
  }
  state.openFloorPanel = openFloorPanel;
  state.closeFloorPanel = closeFloorPanel;
  state.goToFloor = goToFloor;

  // ------------------------------------------------------------------ 机场购票
  // 在售票柜台按 E 打开航线列表；买票即扣款并生成一架 AI 航班客机。
  const ticketPanel = el('ticketPanel');
  const ticketTitle = el('ticketTitle');
  const ticketSub = el('ticketSub');
  const ticketGrid = el('ticketGrid');
  const ticketHint = el('ticketHint');
  let ticketOpen = false;
  let ticketCounter = null;

  function openTicketPanel(counter) {
    ticketCounter = counter;
    ticketOpen = true;
    ticketTitle.textContent = counter.label;
    renderTickets();
    ticketPanel.classList.add('show');
    input.down.clear();
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
  }

  function renderTickets() {
    ticketSub.textContent = `当前余额 $${state.cash} · AI 机长自动驾驶 · 含 AI 乘客`;
    ticketGrid.innerHTML = '';
    for (const r of flightSystem.routesAt(ticketCounter)) {
      const b = document.createElement('button');
      b.className = 'ticket-btn';
      const left = document.createElement('div');
      const route = document.createElement('div');
      route.className = 'route';
      route.textContent = `${r.fromCode} → ${r.toCode}  ${r.from} → ${r.to}`;
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = '越山航线 · 约 1 分钟 · AI 乘客同行';
      left.append(route, meta);
      const price = document.createElement('div');
      price.className = 'price';
      price.textContent = `$${r.fare}`;
      b.append(left, price);
      b.addEventListener('click', () => buyTicket(r.id));
      ticketGrid.appendChild(b);
    }
  }

  function buyTicket(routeId) {
    const res = flightSystem.buyTicket(routeId);
    if (!res.ok) {
      hud.toast(res.reason, 'bad', 2600);
      return res;
    }
    window.__FLIGHT_TICKETS__ = (window.__FLIGHT_TICKETS__ || 0) + 1;
    closeTicketPanel(false);
    hud.toast(`购票成功 ${res.ticket.id} · 已扣 $${res.fare} · 到客机旁按 F 登机`, 'good', 4200);
    return res;
  }

  function closeTicketPanel(relock = true) {
    if (!ticketOpen) return;
    ticketOpen = false;
    ticketPanel.classList.remove('show');
    ticketCounter = null;
    input.down.clear();
    if (!touch.enabled && state.started && relock && document.pointerLockElement !== renderer.domElement) {
      try {
        const req = renderer.domElement.requestPointerLock();
        if (req && typeof req.catch === 'function') req.catch(() => {});
      } catch (_) { /* 忽略 */ }
    }
  }
  state.openTicketPanel = openTicketPanel;
  state.closeTicketPanel = closeTicketPanel;
  state.buyFlightTicket = buyTicket;

  // ------------------------------------------------------------------ 地铁购票
  // 在高楼门口的地铁站按 E：列出本站可达的所有高楼站点，
  // 点击即扣款出票，随后到站台按 F 上车。
  const metroPanel = el('metroPanel');
  const metroTitle = el('metroTitle');
  const metroSub = el('metroSub');
  const metroGrid = el('metroGrid');
  let metroOpen = false;
  let metroStation = null;

  function openMetroPanel(station) {
    metroStation = station;
    metroOpen = true;
    metroTitle.textContent = `地铁站 · ${station.name}`;
    renderMetroTickets();
    metroPanel.classList.add('show');
    input.down.clear();
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
  }

  function renderMetroTickets() {
    metroSub.textContent = `当前余额 $${state.cash} · AI 司机驾驶 · 途经高楼站点停靠`;
    metroGrid.innerHTML = '';
    for (const line of subwaySystem.linesAt(metroStation)) {
      for (const dest of subwaySystem.destinationsAt(metroStation, line.id)) {
        const b = document.createElement('button');
        b.className = 'ticket-btn metro-btn';
        const left = document.createElement('div');
        const route = document.createElement('div');
        route.className = 'route';
        route.textContent = `${line.id} ${metroStation.name} → ${dest.station.name}`;
        const meta = document.createElement('div');
        meta.className = 'meta';
        meta.textContent = `${line.name} · ${Math.abs(dest.idx - line.stations.indexOf(metroStation.id))} 站 · AI 乘客同行`;
        left.append(route, meta);
        const price = document.createElement('div');
        price.className = 'price';
        price.textContent = `$${line.fare}`;
        b.append(left, price);
        b.addEventListener('click', () => buyMetroTicket(line.id, dest.station.id));
        metroGrid.appendChild(b);
      }
    }
  }

  function buyMetroTicket(lineId, toId) {
    const res = subwaySystem.buyTicket(lineId, toId, metroStation ? metroStation.id : null);
    if (!res.ok) {
      hud.toast(res.reason, 'bad', 2600);
      return res;
    }
    // 买票成功后自动乘电梯下到地下站台：玩家脚下换成 -15.75 米的站台地面。
    const spot = subwaySystem.enterPlatform(metroStation);
    if (spot) {
      state.subwayStationId = metroStation.id;
      player.position.copy(spot);
      player.velocity.set(0, 0, 0);
      player.colliders = subwaySystem.solids;
      state.mode = 'foot';
      state.currentCar = null;
    }
    window.__SUBWAY_TICKETS__ = (window.__SUBWAY_TICKETS__ || 0) + 1;
    closeMetroPanel(false);
    hud.toast(`购票成功 ${res.ticket.id} · 已扣 $${res.fare} · 已下到 ${SUBWAY_LEVEL}m 站台 · 列车旁按 F 上车`, 'good', 5200);
    return res;
  }

  // 从地下站台乘电梯返回地面（玩家在站台按 E，测试也可直接调用）
  function ascendFromSubwayPlatform() {
    const st = subwaySystem.stations.find((s) => s.id === state.subwayStationId);
    const spot = subwaySystem.exitPlatform(st);
    if (!spot) return false;
    player.position.copy(spot);
    player.velocity.set(0, 0, 0);
    player.colliders = activeColliders.current;
    state.subwayStationId = null;
    hud.toast(`已乘电梯返回 ${st ? st.name : '地面'}`, 'gold', 2200);
    return true;
  }

  function closeMetroPanel(relock = true) {
    if (!metroOpen) return;
    metroOpen = false;
    metroPanel.classList.remove('show');
    metroStation = null;
    input.down.clear();
    if (!touch.enabled && state.started && relock && document.pointerLockElement !== renderer.domElement) {
      try {
        const req = renderer.domElement.requestPointerLock();
        if (req && typeof req.catch === 'function') req.catch(() => {});
      } catch (_) { /* 忽略 */ }
    }
  }
  state.openMetroPanel = openMetroPanel;
  state.closeMetroPanel = closeMetroPanel;
  state.buyMetroTicket = buyMetroTicket;
  state.ascendFromSubwayPlatform = ascendFromSubwayPlatform;

  // ------------------------------------------------------------------ 打车（AI 司机）
  // 路边按 E 叫车 → 选目的地 → 最近空闲出租车驶来 → 按 F 上车 →
  // AI 司机沿道路图送客 → 到站按 F 下车付费。
  const ridePanel = el('ridePanel');
  const rideTitle = el('rideTitle');
  const rideSub = el('rideSub');
  const rideGrid = el('rideGrid');
  let rideOpen = false;

  function openRidePanel() {
    if (state.mode !== 'foot' || state.sleeping) return false;
    if (state.subwayStationId) { hud.toast('请先乘电梯返回地面再叫车', 'bad'); return false; }
    rideOpen = true;
    rideTitle.textContent = 'TAXI · 叫车';
    renderRidePlaces();
    ridePanel.classList.add('show');
    input.down.clear();
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
    return true;
  }

  function renderRidePlaces() {
    rideSub.textContent = `余额 $${state.cash} · 起步价 $${FARE.base} + $${FARE.perKm}/km · AI 司机驾驶`;
    rideGrid.innerHTML = '';
    const places = nav.places.filter((p) => p.weight >= 80 || p.weight === 16).slice(0, 14);
    for (const dest of places) {
      const b = document.createElement('button');
      b.className = 'ticket-btn metro-btn';
      const left = document.createElement('div');
      const route = document.createElement('div');
      route.className = 'route';
      route.textContent = `→ ${dest.name}`;
      const meta = document.createElement('div');
      meta.className = 'meta';
      const km = Math.hypot(dest.x - player.position.x, dest.z - player.position.z) / 1000;
      meta.textContent = `约 ${km.toFixed(1)} km · 预估 $${Math.ceil(FARE.base + FARE.perKm * km)}`;
      left.append(route, meta);
      const price = document.createElement('div');
      price.className = 'price';
      price.textContent = '叫车';
      b.append(left, price);
      b.addEventListener('click', () => callRideTo(dest));
      rideGrid.appendChild(b);
    }
  }

  function callRideTo(dest) {
    const res = taxiSystem.callTaxi(player.position, dest);
    if (!res.ok) { hud.toast(res.reason, 'bad', 2800); return res; }
    closeRidePanel(false);
    window.__TAXI_CALLS__ = (window.__TAXI_CALLS__ || 0) + 1;
    hud.toast(`已叫车 · ${res.taxi.name} 正在驶来 · 到车旁按 F 上车`, 'good', 4200);
    return res;
  }

  function closeRidePanel(relock = true) {
    if (!rideOpen) return;
    rideOpen = false;
    ridePanel.classList.remove('show');
    input.down.clear();
    if (!touch.enabled && state.started && relock && document.pointerLockElement !== renderer.domElement) {
      try {
        const req = renderer.domElement.requestPointerLock();
        if (req && typeof req.catch === 'function') req.catch(() => {});
      } catch (_) { /* 忽略 */ }
    }
  }
  state.openRidePanel = openRidePanel;
  state.closeRidePanel = closeRidePanel;
  state.callRideTo = callRideTo;

  // ------------------------------------------------------------------ 进出
  // 乘坐市中心高楼电梯，在一层大堂与楼顶观景台之间往返。
  // 888 米地标则打开楼层选择面板。
  function rideElevator(tower) {
    if (!tower || !tower.isTower) return;
    if (tower.isLandmark || tower.isFloorLandmark) { openFloorPanel(tower); return; }
    if (state.floorY > 0.5) {
      // 下到大堂
      state.floorY = 0;
      player.position.set(tower.elevator.x, 0.12, tower.elevator.z + 1.2);
      player.velocity.set(0, 0, 0);
      state.interior = tower;
      player.colliders = tower.solids;
      hud.toast(`回到 ${tower.name} 大堂`);
    } else {
      // 上到观景台
      state.floorY = tower.deckY;
      player.position.set(tower.roofSpot.x, tower.deckY, tower.roofSpot.z + 1.6);
      player.velocity.set(0, 0, 0);
      state.interior = tower;
      player.colliders = tower.solids;
      hud.toast(`抵达 ${tower.name} 观景台 · ${Math.round(tower.deckY)} 米`, 'gold', 2600);
    }
  }

  // 出租车：E 接客 / 到目的地 E 下客收款（只在自己驾驶出租车时生效）
  function tryTaxiAction() {
    if (state.mode !== 'driving' || !state.currentCar || !state.currentCar.isTaxi) return false;
    const car = state.currentCar;
    if (taxiSystem.activeFare) {
      const res = taxiSystem.dropoff(car);
      if (!res.ok) { hud.toast(res.reason, 'bad', 2400); return false; }
      window.__TAXI_EARNED__ = (window.__TAXI_EARNED__ || 0) + res.amount;
      cancelNav(false);
      return true;
    }
    const customer = taxiSystem.customerNear(car.position, 12);
    if (!customer) { hud.toast('附近没有乘客招手 · 找金色光环', 'bad', 2000); return false; }
    const res = taxiSystem.pickup(car, customer);
    if (!res.ok) { hud.toast(res.reason, 'bad', 2200); return false; }
    window.__TAXI_PICKUPS__ = (window.__TAXI_PICKUPS__ || 0) + 1;
    return true;
  }
  state.taxiAction = tryTaxiAction;

  function tryToggleVehicle() {
    if (state.mode === 'spaceflight') {
      hud.toast('火箭航行中 · 抵达后自动出舱', 'bad', 1800);
      return;
    }
    // 打车：坐 AI 司机开的车，到站前不能跳车，到站后按 F 下车付费
    if (state.mode === 'taxi_ride') {
      const res = taxiSystem.finishRide();
      if (!res.ok) { hud.toast(res.reason, 'bad', 2400); return; }
      const car = state.currentCar;
      const dp = car.doorPosition(new THREE.Vector3());
      player.position.set(dp.x, 0, dp.z);
      player.velocity.set(0, 0, 0);
      player.group.visible = true;
      state.mode = 'foot';
      state.currentCar = null;
      state.viewMode = 'third';
      window.__TAXI_RIDE_PAID__ = (window.__TAXI_RIDE_PAID__ || 0) + res.paid;
      hud.toast(`已下车 · 车费 $${res.paid} · 余额 $${state.cash}`, 'good', 3600);
      return;
    }
    // 地铁：行驶中不能跳车，到达目的站后从站台出站
    if (state.mode === 'subway') {
      const train = subwaySystem.activeTrain;
      if (!train) { state.mode = 'foot'; return; }
      if (train.phase !== 'arrived') {
        hud.toast('地铁行驶中 · 请等待到达目的站', 'bad');
        return;
      }
      const spot = subwaySystem.deboard(train);
      if (spot) {
        player.position.copy(spot);
        player.velocity.set(0, 0, 0);
        player.group.visible = true;
        player.colliders = activeColliders.current;
        state.subwayStationId = null;
        state.mode = 'foot';
        state.currentCar = null;
        state.viewMode = 'third';
        hud.toast(`已抵达 ${train.currentStop.name} · 乘电梯回到地面 · ${train.id} 旅程结束`, 'good', 3600);
        window.__SUBWAY_ARRIVED__ = (window.__SUBWAY_ARRIVED__ || 0) + 1;
        return;
      }
    }
    if (state.mode === 'flying') {
      const plane = state.currentCar;
      // 航班：到站前不能跳机，到站后从舱门下到目标机场
      if (flightSystem.isOnFlight(plane)) {
        const f = flightSystem.activeFlight;
        if (f.phase !== 'arrived') {
          hud.toast('航班飞行中 · 请等待 AI 机长降落', 'bad');
          return;
        }
        const spot = flightSystem.deplane(f);
        if (spot) {
          player.position.copy(spot);
          player.velocity.set(0, 0, 0);
          player.group.visible = true;
          state.mode = 'foot';
          state.currentCar = null;
          state.viewMode = 'third';
          plane.occupied = false;
          plane.group.visible = false;
          hud.toast(`已抵达 ${f.route.to} · ${f.id} 旅程结束`, 'good', 3600);
          window.__FLIGHT_ARRIVED__ = (window.__FLIGHT_ARRIVED__ || 0) + 1;
          return;
        }
      }
      if (!plane.onGround || plane.position.y > 1.2) {
        hud.toast(plane.isHelicopter ? '先降落到停机坪再下机' : '先降落到跑道再下机', 'bad');
        return;
      }
      plane.occupied = false;
      plane.throttle = 0;
      plane.velocity.multiplyScalar(0.2);
      const dp = plane.doorPosition(new THREE.Vector3());
      player.position.set(dp.x, 0, dp.z);
      player.velocity.set(0, 0, 0);
      player.group.visible = true;
      state.mode = 'foot';
      state.currentCar = null;
      state.viewMode = 'third';
      hud.toast(plane.isHelicopter ? '已离开直升机' : '已离开飞机');
      return;
    }
    if (state.mode === 'driving') {
      const car = state.currentCar;
      if (car.isTaxi && taxiSystem.activeFare) {
        hud.toast('车上有乘客 · 先送到目的地再下车', 'bad', 2400);
        return;
      }
      car.occupied = false;
      car.isAI = false;
      car.throttle = 0;
      car.steer = 0;
      car.velocity.multiplyScalar(0.2);
      const dp = car.doorPosition(new THREE.Vector3());
      player.position.set(dp.x, 0, dp.z);
      player.velocity.set(0, 0, 0);
      player.group.visible = true;
      state.mode = 'foot';
      state.currentCar = null;
      hud.toast('下车');
      return;
    }
    // 地铁优先：高楼站台旁必须持票才能上车，上车后由 AI 司机驾驶
    const metro = subwaySystem.trainNear(player.position, 12);
    if (metro) {
      if (!subwaySystem.board(metro)) { hud.toast('请在地铁站买票后再上车', 'bad'); return; }
      state.mode = 'subway';
      state.currentCar = metro;
      state.subwayStationId = null;
      player.colliders = activeColliders.current;
      metro.occupied = true;
      player.group.visible = false;
      player.velocity.set(0, 0, 0);
      state.yaw = metro.yaw + Math.PI;
      state.viewMode = 'third';
      state.distance = 10;
      hud.toast(`已上车 ${metro.id} · AI 司机驾驶 · ${metro.ticket.from} → ${metro.ticket.to}`, 'gold', 4200);
      window.__SUBWAY_BOARDED__ = (window.__SUBWAY_BOARDED__ || 0) + 1;
      return;
    }
    // 航班客机优先：必须买过票才能登机，登机后交给 AI 机长
    const flight = flightSystem.flightNear(player.position, 10);
    if (flight) {
      if (!flight.ticket || flight.ticket.used) {
        hud.toast('请先到机场售票柜台买票', 'bad');
        return;
      }
      if (!flightSystem.board(flight)) {
        hud.toast('航班已起飞，无法登机', 'bad');
        return;
      }
      const craft = flight.aircraft;
      state.mode = 'flying';
      state.currentCar = craft;
      craft.occupied = true;
      player.group.visible = false;
      player.velocity.set(0, 0, 0);
      state.yaw = craft.yaw + Math.PI;
      state.viewMode = 'third';
      state.distance = 22;
      hud.toast(`已登机 ${flight.id} · AI 机长驾驶 · ${flight.route.from} → ${flight.route.to}`, 'gold', 4200);
      window.__FLIGHT_BOARDED__ = (window.__FLIGHT_BOARDED__ || 0) + 1;
      return;
    }
    // 飞机优先：跑道离市中心有一段不短的路
    let plane = null, planeD = 7.5;
    for (const p of planes) {
      const d = p.doorPosition(_v).distanceTo(player.position);
      if (d < planeD) { planeD = d; plane = p; }
    }
    if (plane) {
      state.mode = 'flying';
      state.currentCar = plane;
      plane.occupied = true;
      plane.isAI = false;
      player.group.visible = false;
      player.velocity.set(0, 0, 0);
      state.yaw = plane.yaw + Math.PI;
      state.viewMode = 'third';
      state.distance = 15;
      hud.toast(plane.isHelicopter
        ? 'W 拉总距 · S 压总距 · ↑↓ 前后飞 · A/D 左右平移 · ←→ 机头转向 · V 座舱'
        : 'W 油门 · ↑ 抬轮 · A/D 滚转 · 空格刹车 · V 座舱', 'gold', 5200);
      return;
    }
    // 已叫的出租车停在身边：按 F 上车，交给 AI 司机
    const waitingTaxi = taxiSystem.rideNear(player.position, 14);
    if (waitingTaxi) {
      const res = taxiSystem.boardRide(waitingTaxi);
      if (!res.ok) { hud.toast(res.reason, 'bad', 2400); return; }
      state.mode = 'taxi_ride';
      state.currentCar = waitingTaxi;
      player.group.visible = false;
      player.velocity.set(0, 0, 0);
      state.yaw = waitingTaxi.yaw + Math.PI;
      state.viewMode = 'third';
      state.distance = 10;
      hud.toast(`已上车 · AI 司机前往「${res.destination.name}」· 按 V 切换视角`, 'gold', 4200);
      window.__TAXI_BOARDED__ = (window.__TAXI_BOARDED__ || 0) + 1;
      return;
    }
    // 找最近的可进入车辆（警车追捕时不可上）
    let best = null, bestD = 4.2;
    for (const c of cars) {
      if (c.isPolice || c.isPlane) continue;
      const d = c.isNearDoor(player.position, bestD);
      const dist = Math.hypot(c.position.x - player.position.x, c.position.z - player.position.z);
      if (dist < bestD + 1.6) {
        const doorDist = Math.hypot(c.doorPosition(_v).x - player.position.x, c.doorPosition(_v).z - player.position.z);
        if (doorDist < bestD) { bestD = doorDist; best = c; }
      }
    }
    if (best) {
      state.mode = 'driving';
      state.currentCar = best;
      best.occupied = true;
      best.isAI = false;
      best.ai = null;
      player.group.visible = false;
      player.velocity.set(0, 0, 0);
      state.yaw = best.yaw + Math.PI;
      state.distance = 9.2;
      hud.toast('按住 W 加速 · 空格手刹漂移');
    }
  }
  // 抢劫：步行劫持最近的目标（R 键 / 触屏按钮）。
  function doRobbery() {
    if (!state.started || state.mode !== 'foot' || state.sleeping) return false;
    const target = robbery.findTarget({
      pos: player.position,
      interior: state.interior,
      npcMgr, traffic, cars, state,
    });
    if (!target) {
      hud.toast('附近没有可抢劫的目标', 'bad', 1400);
      return false;
    }
    const result = robbery.execute(target);
    if (!result.ok) {
      hud.toast('这个目标已经被抢过了', 'bad', 1400);
      return false;
    }

    // 现金 + 通缉。现金记为「赃款」，被捕时会没收。
    if (result.amount > 0) {
      state.cash += result.amount;
      state.stolenCash += result.amount;
    }
    state.wanted = Math.min(5, state.wanted + result.wanted);
    state.wantedTimer = Math.max(state.wantedTimer, result.timer);
    flash();
    // 路人看到抢劫也会报警。
    reports.witness(player.position, result.type === 'shop' ? 2.0 : 1.2,
      [...traffic.peds, ...npcMgr.list], (e) => aiBrain.reportWilling(e.id));

    const who = result.type === 'shop' ? '便利店' : (result.name || result.label);
    if (result.type === 'car') {
      // 劫车：像按 F 一样直接进入车辆。
      const car = target.entity;
      state.mode = 'driving';
      state.currentCar = car;
      car.occupied = true;
      car.isAI = false;
      car.ai = null;
      player.group.visible = false;
      player.velocity.set(0, 0, 0);
      state.yaw = car.yaw + Math.PI;
      state.distance = 9.2;
      hud.toast(`劫车成功！警方已出动`, 'bad', 3000);
    } else {
      const cashMsg = result.amount > 0 ? ` · 抢得 $${result.amount}` : '';
      hud.toast(`抢劫 ${who}${cashMsg} · 通缉升级！`, 'gold', 3200);
      if (result.reaction === 'alarm') police.setAlert && police.setAlert();
    }
    window.__LAST_ROBBERY__ = result;
    return true;
  }
  state.rob = () => doRobbery();

  // 犯罪目击者的报警决定交给 AI：AI 明确说「不报」的目击者会冷眼旁观，
  // 其余（含 AI 尚未决策的人）照常报警。所有犯罪共用此回调。
  const decideWitness = (e) => aiBrain.reportWilling(e.id);

  // ------------------------------------------------------------------ 绑架 / 灭口
  // 绑架：把最近的路人变成跟随玩家的人质（路人独享，具名 NPC 不接受绑架）。
  function doKidnap() {
    if (!state.started || state.mode !== 'foot' || state.sleeping) return false;
    const target = kidnaps.findTarget({ pos: player.position, traffic });
    if (!target) {
      hud.toast('附近没有可绑架的路人', 'bad', 1400);
      return false;
    }
    const r = kidnaps.bind(target);
    if (!r.ok) return false;
    state.wanted = Math.min(5, state.wanted + r.wanted);
    state.wantedTimer = Math.max(state.wantedTimer, r.timer);
    flash();
    // 目击者（不含人质本人）是否报警由 AI 决定
    const crowd = [...traffic.peds, ...npcMgr.list].filter((e) => e !== target.entity);
    reports.witness(player.position, 1.8, crowd, decideWitness);
    police.setAlert && police.setAlert();
    hud.toast(`你绑架了${r.name}！按 L 灭口 · 通缉升级`, 'bad', 3200);
    window.__LAST_KIDNAP__ = r;
    return true;
  }
  state.kidnap = () => doKidnap();

  // 灭口：杀死当前人质（仅路人），留下血迹并大幅升级通缉。
  function doSilence() {
    if (!state.started || state.mode !== 'foot' || state.sleeping) return false;
    const r = kidnaps.silence();
    if (!r.ok) {
      hud.toast('你没有可灭口的人质', 'bad', 1400);
      return false;
    }
    state.wanted = Math.min(5, state.wanted + r.wanted);
    state.wantedTimer = Math.max(state.wantedTimer, r.timer);
    spawnBlood(r.position);
    flash();
    const crowd = [...traffic.peds, ...npcMgr.list];
    reports.witness(r.position, 2.6, crowd, decideWitness);
    police.setAlert && police.setAlert();
    hud.toast(`你灭口了${r.name}！通缉大幅升级`, 'bad', 3400);
    window.__LAST_SILENCE__ = r;
    return true;
  }
  state.silence = () => doSilence();

  // 释放当前人质（不额外加重通缉）。
  function releaseHostage() {
    const ped = kidnaps.release();
    if (ped) hud.toast(`${ped.name || '路人'} 逃走了`, 'good', 1800);
    return !!ped;
  }
  state.releaseHostage = () => releaseHostage();

  const _v = new THREE.Vector3();

  // ------------------------------------------------------------------ 输入事件
  function toggleView() {
    if (state.mode === 'taxi_ride') {
      state.viewMode = state.viewMode === 'first' ? 'third' : 'first';
      hud.toast(state.viewMode === 'first' ? '车内视角' : '追尾视角');
      return;
    }
    if (state.mode === 'flying') {
      state.viewMode = state.viewMode === 'first' ? 'third' : 'first';
      hud.toast(state.viewMode === 'first' ? '座舱视角' : '追尾视角');
      return;
    }
    if (state.mode === 'spaceflight') {
      state.viewMode = state.viewMode === 'first' ? 'third' : 'first';
      hud.toast(state.viewMode === 'first' ? '舷窗视角' : '追尾视角');
      return;
    }
    if (state.mode === 'driving') {
      // 驾驶舱视角：司机沿车辆自身朝向看出去，并开启
      // 挡风玻璃 HUD，让转向时路线依然可读。
      const toFirst = state.viewMode !== 'first';
      state.viewMode = toFirst ? 'first' : 'third';
      state.lookOffset = 0;
      state.pitch = 0;
      if (toFirst) {
        state.yaw = state.currentCar.yaw + Math.PI; // 前进指引 = 车头方向
        state.hudNav = true;
      }
      hud.toast(toFirst ? '车头第一人称 · 抬头导航已开启' : '追尾视角');
      return;
    }
    // Minecraft F5 式循环：背后第三人称 → 第一人称 → 正面第三人称
    const order = ['third', 'first', 'front'];
    const prev = state.viewMode;
    state.viewMode = order[(order.indexOf(prev) + 1) % order.length];
    // 现在所有地方统一 pitch 约定：正值 = 向下看。
    // 第一人称分支过去会取反，导致每次切换视角时
    // 相机都跳到相反的垂直朝向。现在只需按新模式的范围钳制，
    // 玩家就能保持原本看向的方向。
    const first = state.viewMode === 'first';
    const max = first ? 1.35 : 1.05;
    const min = first ? -1.35 : -0.42;
    state.pitch = THREE.MathUtils.clamp(state.pitch, min, max);
    hud.toast(state.viewMode === 'first' ? '第一人称'
      : state.viewMode === 'front' ? '第三人称 · 正面' : '第三人称 · 背后');
  }

  // ------------------------------------------------------------------ 卫星模式
  // 俯瞰整个地区：拉高相机、关雾、放开距离剔除。WASD/方向键平移地图，
  // 滚轮缩放（放大能看清街道、缩小能看全三城），Q/E 旋转地图，F 跟随玩家。
  function toggleSatellite(force) {
    const on = force === undefined ? !state.satellite : !!force;
    if (on === state.satellite) return;
    state.satellite = on;
    if (on) {
      // 保存进入前的雾密度，退出后恢复昼夜系统设定的值。
      satSavedFog = scene.fog ? scene.fog.density : 0.00105;
      // 把镜头对准当前所在的城区，而不是永远从世界中心开始。
      const focus = (state.mode === 'driving' || state.mode === 'flying' || state.mode === 'taxi_ride') && state.currentCar
        ? state.currentCar.position : player.position;
      state.satTarget.set(focus.x, 0, focus.z);
      state.satYaw = 0;
      state.satFollow = false;
      hideViewmodel();
      // 切到高清：恢复满分辨率 + 开启阴影（俯瞰全城时距离远，阴影开销可控）。
      satSavedShadow = renderer.shadowMap.enabled;
      renderer.shadowMap.enabled = true;
      applyRenderSize();
      hud.toast('🛰 卫星模式（高清）· WASD 平移 · 滚轮缩放 · Q/E 旋转 · F 跟随 · O 退出', 'good', 4200);
    } else {
      if (scene.fog) scene.fog.density = satSavedFog;
      // 恢复进入前的画质档位与分辨率
      renderer.shadowMap.enabled = satSavedShadow;
      applyRenderSize();
      hud.toast('已退出卫星模式');
    }
  }
  function satPan(dt) {
    if (!state.satellite) return;
    // 平移速度随高度缩放：俯瞰全城时快，贴近街道时慢，手感一致。
    const speed = Math.max(45, state.satHeight * 0.55) * dt
      * (input.isDown('ShiftLeft') || input.isDown('ShiftRight') ? 3 : 1);
    let fx = 0, fz = 0;
    if (input.isDown('KeyW') || input.isDown('ArrowUp')) fz -= 1;
    if (input.isDown('KeyS') || input.isDown('ArrowDown')) fz += 1;
    if (input.isDown('KeyA') || input.isDown('ArrowLeft')) fx -= 1;
    if (input.isDown('KeyD') || input.isDown('ArrowRight')) fx += 1;
    fx += input.axisX; fz += input.axisY; // 触屏摇杆也可平移
    if (fx || fz) {
      state.satFollow = false;
      const y = state.satYaw, c = Math.cos(y), s = Math.sin(y);
      // 屏幕上方 = -Z（随地图旋转），屏幕右方 = +X
      state.satTarget.x += (fx * c - fz * s) * speed;
      state.satTarget.z += (fx * s + fz * c) * speed;
      const L = WORLD.worldLimit;
      state.satTarget.x = THREE.MathUtils.clamp(state.satTarget.x, -L, L);
      state.satTarget.z = THREE.MathUtils.clamp(state.satTarget.z, -L, L);
    }
    if (input.isDown('KeyQ')) state.satYaw -= dt * 0.9;
    if (input.isDown('KeyE')) state.satYaw += dt * 0.9;
    if (input.pressed('KeyF')) {
      state.satFollow = !state.satFollow;
      hud.toast(state.satFollow ? '卫星镜头：跟随玩家' : '卫星镜头：自由移动');
    }
    if (state.satFollow) {
      const focus = (state.mode === 'driving' || state.mode === 'flying' || state.mode === 'taxi_ride') && state.currentCar
        ? state.currentCar.position : player.position;
      state.satTarget.x = focus.x;
      state.satTarget.z = focus.z;
    }
  }
  window.addEventListener('keydown', (e) => {
    // 载人火箭目的地面板：1 火星 / 2 空间站 / Esc 关闭
    if (state.destOpen) {
      if (e.code === 'Escape') { e.preventDefault(); closeDestinationPanel(); }
      else if (e.code === 'Digit1' || e.code === 'Numpad1') { e.preventDefault(); chooseDestination('mars'); }
      else if (e.code === 'Digit2' || e.code === 'Numpad2') { e.preventDefault(); chooseDestination('station'); }
      return;
    }
    // 打车目的地面板：Esc 关闭（打开时屏蔽其它按键）
    if (rideOpen) {
      if (e.code === 'Escape') { e.preventDefault(); closeRidePanel(); }
      return;
    }
    // 地铁购票面板：Esc 关闭（打开时屏蔽其它按键）
    if (metroOpen) {
      if (e.code === 'Escape') { e.preventDefault(); closeMetroPanel(); }
      return;
    }
    // 机场购票面板：Esc 关闭
    if (ticketOpen) {
      if (e.code === 'Escape') { e.preventDefault(); closeTicketPanel(); }
      return;
    }
    // 地标楼层选择：数字键跳到对应楼层，Esc 关闭。
    if (state.floorOpen) {
      e.stopPropagation();
      if (e.code === 'Escape') { e.preventDefault(); closeFloorPanel(); return; }
      const digit = /^Digit([0-9])$/.exec(e.code) || /^Numpad([0-9])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        const d = Number(digit[1]);
        goToFloor(d === 0 ? 10 : d); // 0 = 10 楼
        return;
      }
      return;
    }
    // 文本框获得焦点时，输入绝不能驱动角色。
    if (state.chatOpen || state.navOpen) return;
    // 卫星模式：O / Esc 退出；其余功能键屏蔽，避免俯瞰时误触开车 / 抢劫等。
    // 移动 WASD、旋转 Q/E、跟随 F 仍由输入层采集，在 satPan 里统一处理。
    if (state.satellite) {
      if (e.code === 'KeyO' || e.code === 'Escape') { e.preventDefault(); toggleSatellite(false); return; }
      if (['KeyF', 'KeyV', 'KeyN', 'KeyC', 'KeyT', 'KeyH', 'KeyG', 'KeyR', 'KeyK', 'KeyL',
        'KeyB', 'KeyM', 'KeyJ', 'KeyY', 'KeyX', 'KeyZ', 'Enter', 'NumpadEnter',
        'Digit1', 'Digit2', 'Digit3'].includes(e.code)) return;
    }
    if (e.code === 'KeyO') { if (state.started) toggleSatellite(); return; }
    if (e.code === 'KeyN') {
      if (state.planet === 'mars' || state.planet === 'station') {
        hud.toast('外太空暂无路网导航 · 回到飞船按 E 返航', 'gold', 2400); return;
      }
      openNav(); return;
    }
    // C：打开打车（叫 AI 司机）面板。原 T 键已让给「设置早上7点」。
    if (e.code === 'KeyC') { if (state.started) openRidePanel(); return; }
    // T：把游戏内时间设为早上 7 点。
    if (e.code === 'KeyT') {
      if (!state.started) return;
      state.time = 7.0;
      hud.toast('时间已设为早上 7:00');
      return;
    }
    if (e.code === 'Escape' && nav.active) { cancelNav(); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { openChat(); return; }
    if (e.code === 'KeyF') { if (state.started) tryToggleVehicle(); }
    if (e.code === 'KeyH') { el('help').classList.toggle('show'); }
    if (e.code === 'KeyV') { if (state.started) toggleView(); }
    if (e.code === 'KeyG') { if (state.started) toggleHudNav(); }
    if (e.code === 'KeyR') { if (state.started) doRobbery(); }
    if (e.code === 'KeyK') { if (state.started) doKidnap(); }
    if (e.code === 'KeyL') { if (state.started) doSilence(); }
    if (e.code === 'KeyB') { if (state.started) callPolice(); }
    // 军队：M 宣战/停火，J 手动发射导弹；Y 在发射场发射航天火箭
    if (e.code === 'KeyM') { toggleWar(); return; }
    if (e.code === 'KeyJ') { launchPlayerMissile(); return; }
    if (e.code === 'KeyY') { launchRocket(); return; }
    if (e.code === 'KeyX') { toggleAssault(); return; }
    // 武器选择（步行时有效）
    if (e.code === 'Digit1') selectWeapon(0);
    if (e.code === 'Digit2') selectWeapon(1);
    if (e.code === 'Digit3') selectWeapon(2);
    // Z：把游戏内时间同步为电脑当前的真实时间（本地时区，精确到分钟）。
    // 独立的按键，不与 T（打车）等其它功能冲突。
    if (e.code === 'KeyZ') {
      if (!state.started) return;
      const now = new Date();
      state.time = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      hud.toast(`时间已同步为现在 ${hh}:${mm}`);
    }
    if (e.code === 'Escape') { document.exitPointerLock && document.exitPointerLock(); }
  });
  // 暴露给自动化测试 / 屏幕按钮使用
  state.toggleVehicle = () => tryToggleVehicle();
  state.toggleView = toggleView;
  state.cycleWeapon = () => selectWeapon(state.weapon + 1);

  // ------------------------------------------------------------------ 触屏
  // 只检测一次手机 / 平板；`?touch=1` 可在桌面上强制开启以便测试。
  const touchEnabled = isTouchDevice() || new URLSearchParams(location.search).get('touch') === '1';
  const touch = new TouchControls({ input, state, canvas: renderer.domElement, dom: {}, enabled: touchEnabled });

  // ------------------------------------------------------------------ 网络
  // 每台服务器一个房间。即使暂停也每帧调用 `net.update()`，
  // 这样本地玩家松开鼠标后远端角色仍能平滑移动。
  let net;
  state.chatOpen = false;
  const chatPanel = el('chat');
  const chatLog = el('chatLog');
  const chatInput = el('chatInput');

  function addChatLine({ name, text, color, self, system }) {
    if (!chatLog || !text) return;
    const line = document.createElement('div');
    line.className = 'chat-line' + (self ? ' self' : '') + (system ? ' system' : '');
    if (!system) {
      const who = document.createElement('b');
      who.textContent = `${name || '玩家'}: `;
      who.style.color = hexColor(color);
      line.appendChild(who);
    }
    const body = document.createElement('span');
    body.textContent = text;
    line.appendChild(body);
    chatLog.appendChild(line);
    while (chatLog.children.length > 40) chatLog.firstChild.remove();
    chatLog.scrollTop = chatLog.scrollHeight;
    chatPanel.classList.add('show');
    clearTimeout(state._chatHideTimer);
    state._chatHideTimer = setTimeout(() => {
      if (!state.chatOpen) chatPanel.classList.remove('show');
    }, 9000);
  }

  function hexColor(c) {
    return '#' + (Number(c) >>> 0).toString(16).padStart(6, '0').slice(-6);
  }

  function openChat() {
    if (!state.started || state.chatOpen) return;
    state.chatOpen = true;
    chatPanel.classList.add('show');
    chatInput.disabled = false;
    chatInput.focus();
    chatInput.select();
    // 浏览器需要焦点才能输入；桌面指针锁定必须让位
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
  }

  function closeChat(relock = true) {
    if (!state.chatOpen) return;
    state.chatOpen = false;
    chatInput.value = '';
    chatInput.blur();
    input.down.clear(); // 避免输入文字时按键卡住
    chatPanel.classList.remove('show');
    if (!touch.enabled && state.started && relock && document.pointerLockElement !== renderer.domElement) {
      renderer.domElement.requestPointerLock();
    }
  }

  state.toggleChat = () => (state.chatOpen ? closeChat() : openChat());
  state.sendChat = (text) => {
    if (!net || !net.sendChat(text)) return false;
    closeChat();
    return true;
  };
  if (chatInput) {
    chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation(); // 全局 WASD/F/V 处理器不拦截文本框
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        state.sendChat(chatInput.value);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        closeChat(false);
      }
    });
  }

  net = new NetClient({
    scene,
    getLocalState: () => {
      const driving = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar;
      const pos = driving ? state.currentCar.position : player.position;
      return {
        x: pos.x, y: driving ? pos.y : 0, z: pos.z,
        yaw: driving ? state.currentCar.yaw : player.yaw,
        phase: player.walkPhase || 0,
        moving: driving
          ? (state.currentCar.speed || 0) > 0.6
          : Math.hypot(player.velocity.x, player.velocity.z) > 0.5,
        // 飞行中的其他玩家显示为车辆；高度放在 `y` 上
        mode: driving ? 'driving' : 'foot',
        car: driving ? { x: pos.x, z: pos.z, yaw: state.currentCar.yaw } : null,
      };
    },
    onChat: (m) => addChatLine(m),
    onStatus: (status, count) => {
      const badge = el('netStatus');
      if (!badge) return;
      badge.textContent = status === 'connected' ? `● 联机 ${count} 人` : '○ 离线重连中';
      badge.classList.toggle('off', status !== 'connected');
    },
  });

  // ------------------------------------------------------------------ 导航界面
  const navPanel = el('navSearch');
  const navInput = el('navInput');
  const navSuggest = el('navSuggest');
  const navBar = el('navBar');
  const navArrowEl = el('navArrow');
  const navDestEl = el('navDest');
  const navSubEl = el('navSub');
  const navDistEl = el('navDist');
  const navHud = el('navHud');
  const navHudArrowEl = el('navHudArrow');
  const navHudDistEl = el('navHudDist');
  const navHudDestEl = el('navHudDest');
  const navHudSubEl = el('navHudSub');
  state.hudNav = false;
  function toggleHudNav(force) {
    state.hudNav = force === undefined ? !state.hudNav : !!force;
    hud.toast(state.hudNav ? '抬头导航 开' : '抬头导航 关');
    return state.hudNav;
  }
  state.toggleHudNav = toggleHudNav;
  let navChoices = [];
  let navSel = 0;
  state.navOpen = false;
  const navPos = () => (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
    ? state.currentCar.position : player.position;

  function renderNavSuggestions() {
    navChoices = nav.search(navInput.value, 7);
    navSel = 0;
    navSuggest.innerHTML = '';
    if (!navChoices.length) {
      const d = document.createElement('div');
      d.className = 'nav-empty';
      d.textContent = '没有匹配的地点 · 试试「机场」或输入坐标 120,-340';
      navSuggest.appendChild(d);
      return;
    }
    navChoices.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'nav-item' + (i === 0 ? ' sel' : '');
      const icon = document.createElement('span');
      icon.className = 'ni'; icon.textContent = p.icon || '◆';
      const text = document.createElement('span');
      text.className = 'nt'; text.textContent = p.name;
      const range = document.createElement('span');
      range.className = 'nd';
      const here = navPos();
      range.textContent = `${Math.round(Math.hypot(p.x - here.x, p.z - here.z))} m`;
      row.append(icon, text, range);
      row.addEventListener('click', () => startNav(p));
      navSuggest.appendChild(row);
    });
  }

  function openNav() {
    if (!state.started || state.navOpen) return;
    state.navOpen = true;
    navInput.value = '';
    navPanel.classList.add('show');
    navInput.disabled = false;
    navInput.focus();
    navInput.select();
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
    renderNavSuggestions();
  }

  function closeNav(relock = true) {
    if (!state.navOpen) return;
    state.navOpen = false;
    navInput.value = '';
    navInput.blur();
    input.down.clear();
    navPanel.classList.remove('show');
    if (!touch.enabled && state.started && relock && document.pointerLockElement !== renderer.domElement) {
      // 无头 / 未聚焦的文档会拒绝指针锁定；导航仍必须可用。
      try {
        const lockReq = renderer.domElement.requestPointerLock();
        if (lockReq && typeof lockReq.catch === 'function') lockReq.catch(() => {});
      } catch (_) { /* 忽略 */ }
    }
  }

  function startNav(place) {
    if (!nav.navigateTo(place, navPos())) {
      hud.toast('无法规划到该地点的路线', 'bad');
      return false;
    }
    closeNav();
    navBar.classList.add('show');
    navBar.classList.remove('arrived');
    hud.toast(`导航开始 · ${place.name} · ${Math.round(nav.remain)} 米`, 'gold', 2600);
    return true;
  }

  function cancelNav(announce = true) {
    if (!nav.active) return;
    nav.cancel();
    navBar.classList.remove('show', 'arrived', 'turn-left', 'turn-right');
    navHud.classList.remove('show', 'arrived', 'turn-left', 'turn-right');
    navMarker.visible = false;
    groundRoute.hide();
    if (announce) hud.toast('已取消导航');
  }

  state.openNav = openNav;
  state.closeNav = closeNav;
  state.cancelNav = cancelNav;
  state.startNav = (name) => {
    const hits = nav.search(name, 1);
    return hits.length ? startNav(hits[0]) : false;
  };
  if (navInput) {
    navInput.addEventListener('input', renderNavSuggestions);
    navInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
        e.preventDefault();
        if (!navChoices.length) return;
        navSel = (navSel + (e.code === 'ArrowDown' ? 1 : -1) + navChoices.length) % navChoices.length;
        [...navSuggest.children].forEach((c, i) => c.classList.toggle('sel', i === navSel));
      } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        if (navChoices[navSel]) startNav(navChoices[navSel]);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        closeNav();
      }
    });
  }
  el('navGo').addEventListener('click', () => { if (navChoices[navSel]) startNav(navChoices[navSel]); });
  el('navStop').addEventListener('click', () => cancelNav());

  // 鼠标环绕。统一 pitch 约定：正值 = 向下看。
  // 第一人称视角用 -pitch（pitch 为 0 时相机沿 -Z 看），
  // 第三人称中更大的 pitch 会抬高环绕相机，因此两者的原始符号
  // 相同 — 只是映射方式不同。
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== renderer.domElement) return;
    state.yaw -= e.movementX * 0.0026;
    const firstPerson = state.viewMode === 'first' && state.mode === 'foot';
    const carCockpit = state.viewMode === 'first' && state.mode === 'driving';
    if (carCockpit) {
      // 驾驶座里方向盘控制朝向；鼠标只转动
      // 你的头，因此指引（使用 state.yaw）仍与车辆对齐。
      state.lookOffset = THREE.MathUtils.clamp(state.lookOffset - e.movementX * 0.0026, -1.35, 1.35);
    } else {
      state.yaw -= e.movementX * 0.0026;
    }
    state.pitch = carCockpit
      ? THREE.MathUtils.clamp(state.pitch + e.movementY * 0.0022, -0.62, 0.62)
      : firstPerson
        ? THREE.MathUtils.clamp(state.pitch + e.movementY * 0.0022, -1.35, 1.35)
        : THREE.MathUtils.clamp(state.pitch + e.movementY * 0.0022, -0.42, 1.05);
  });
  renderer.domElement.addEventListener('mousedown', () => {
    if (!state.started) return;
    if (document.pointerLockElement !== renderer.domElement) {
      renderer.domElement.requestPointerLock();
    }
  });
  // 滚轮：卫星模式缩放地图（无需指针锁），否则步行时切换武器。
  renderer.domElement.addEventListener('wheel', (e) => {
    if (!state.started) return;
    if (state.satellite) {
      e.preventDefault();
      const k = Math.exp(THREE.MathUtils.clamp(e.deltaY, -240, 240) * 0.0015);
      state.satHeight = THREE.MathUtils.clamp(state.satHeight * k, SAT_MIN_HEIGHT, SAT_MAX_HEIGHT);
      return;
    }
    if (state.mode !== 'foot' || document.pointerLockElement !== renderer.domElement) return;
    e.preventDefault();
    selectWeapon(state.weapon + (e.deltaY > 0 ? 1 : -1));
  }, { passive: false });
  document.addEventListener('pointerlockchange', () => {
    // 导航 / 搜索面板会故意释放指针锁以便输入；此时
    // 不能暂停世界，也不能把帮助界面弹到面板后面。
    if (touchEnabled || state.navOpen || state.chatOpen) return;
    const locked = document.pointerLockElement === renderer.domElement;
    // 只有「丢失」指针锁才暂停游戏。初始状态是「未锁定」，
    // 玩家还在读帮助界面时不能冻结世界。
    state.hasLockStarted = state.hasLockStarted || locked;
    state.paused = state.hasLockStarted && !locked;
    if (state.hasLockStarted && !locked) {
      el('help').classList.add('show');
    } else if (locked) {
      el('help').classList.remove('show');
    }
  });

  // 点击时的 HUD 提示
  hud.toast(touch.enabled ? '用左侧摇杆移动 · 右侧拖动视角' : '点击画面锁定鼠标开始游玩', 'gold', 4200);

  // ------------------------------------------------------------------ 昼夜
  const skyDayTop = new THREE.Color(0x1a5a9e), skyDayBot = new THREE.Color(0xbcd3e6);
  const skyNightTop = new THREE.Color(0x02040c), skyNightBot = new THREE.Color(0x141c33);
  const skyDuskTop = new THREE.Color(0x2a2a6e), skyDuskBot = new THREE.Color(0xff8a5b);
  const sunDay = new THREE.Color(0xffe2b8), sunDusk = new THREE.Color(0xff8a4d), sunNight = new THREE.Color(0x4a5a8a);
  const fogDay = new THREE.Color(0x9ab6c9), fogNight = new THREE.Color(0x0a1020), fogDusk = new THREE.Color(0xd08a6a);
  const _c1 = new THREE.Color(), _c2 = new THREE.Color();

  function updateSky() {
    const t = state.time;
    let dayF, duskF, nightF;
    if (t >= 6 && t < 17) { dayF = 1; duskF = 0; nightF = 0; }
    else if (t >= 17 && t < 19.5) { const k = (t - 17) / 2.5; dayF = 1 - k; duskF = k; nightF = 0; }
    else if (t >= 19.5 && t < 21) { const k = (t - 19.5) / 1.5; dayF = 0; duskF = 1 - k; nightF = k; }
    else if (t >= 21 || t < 4) { dayF = 0; duskF = 0; nightF = 1; }
    else { const k = (t - 4) / 2; dayF = k * 0.6; duskF = 0; nightF = 1 - k * 0.6; }

    _c1.set(0, 0, 0);
    _c1.r = skyDayTop.r * dayF + skyDuskTop.r * duskF + skyNightTop.r * nightF;
    _c1.g = skyDayTop.g * dayF + skyDuskTop.g * duskF + skyNightTop.g * nightF;
    _c1.b = skyDayTop.b * dayF + skyDuskTop.b * duskF + skyNightTop.b * nightF;
    _c2.r = skyDayBot.r * dayF + skyDuskBot.r * duskF + skyNightBot.r * nightF;
    _c2.g = skyDayBot.g * dayF + skyDuskBot.g * duskF + skyNightBot.g * nightF;
    _c2.b = skyDayBot.b * dayF + skyDuskBot.b * duskF + skyNightBot.b * nightF;
    sky.material.uniforms.topColor.value.copy(_c1);
    sky.material.uniforms.bottomColor.value.copy(_c2);

    scene.fog.color.setRGB(
      fogDay.r * dayF + fogDusk.r * duskF + fogNight.r * nightF,
      fogDay.g * dayF + fogDusk.g * duskF + fogNight.g * nightF,
      fogDay.b * dayF + fogDusk.b * duskF + fogNight.b * nightF
    );

    // 太阳位置弧线 + 让阴影视锥始终跟着玩家
    const target = state.mode === 'spaceflight' ? space.crew.position
      : (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar.position : player.position;
    const angle = ((state.time - 6) / 12) * Math.PI; // 6h -> 0，18h -> PI
    const elev = Math.sin(angle);
    const azim = Math.cos(angle);
    sun.target.position.set(target.x, 0, target.z);
    sun.position.set(target.x + azim * 120, Math.max(14, elev * 150), target.z + 50);
    sun.intensity = Math.max(0.05, elev * 2.2) * (dayF + duskF * 0.7) + 0.05;
    const lightCol = _c1.setRGB(
      sunDay.r * dayF + sunDusk.r * duskF + sunNight.r * nightF,
      sunDay.g * dayF + sunDusk.g * duskF + sunNight.g * nightF,
      sunDay.b * dayF + sunDusk.b * duskF + sunNight.b * nightF
    );
    sun.color.copy(lightCol);
    hemi.intensity = 0.22 + dayF * 1.15 + duskF * 0.45 + nightF * 0.05;
    fill.intensity = 0.12 + dayF * 0.5 + duskF * 0.2;
    fill.position.set(target.x - 120, 90, target.z - 80);

    // 夜晚建筑窗户发光（近处亮，远处稍暗但仍有光）
    const isNight = nightF > 0.5;
    const nightAmt = nightF + duskF * 0.55;
    scene.traverse((o) => {
      if (o.isInstancedMesh && o.material && o.material.userData.window) {
        o.material.emissiveIntensity = isNight ? 1.25 : 0.06;
      }
    });
    for (const c of cars) c.setHeadlights(isNight || duskF > 0.4);

    // 两个机场周围的泛光灯：白天微弱，夜晚明亮
    for (const l of airfieldLights) {
      l.intensity = (l.userData.day || 0) + nightAmt * (l.userData.night || 0);
    }
    // 山后城与深圳市中心的路口路灯同样随昼夜亮起。
    for (const l of [...city2Lights, ...shenzhenLights]) {
      l.intensity = (l.userData.day || 0) + nightAmt * (l.userData.night || 0);
    }

    // 玩家 / 车辆处放一个暖色点光源，让主体在夜里不会
    // 变成纯黑剪影，再加柔和的冷色环境光增加层次
    heroLight.position.set(target.x, 6, target.z);
    heroLight.intensity = nightAmt * 85;
    hemi.position.set(0, 60, 0);

    // 远处车辆的车灯眩光淡出（否则加法光锥在远处变成
    // 亮白色光斑）
    for (const c of cars) {
      const dx = c.position.x - target.x, dz = c.position.z - target.z;
      const dist = Math.hypot(dx, dz);
      const near = THREE.MathUtils.clamp(1 - (dist - 22) / 70, 0.06, 1);
      for (const cone of c.headlightCones) {
        if (cone.material.opacity > 0) cone.material.opacity = 0.032 * near;
      }
    }
  }

  // ------------------------------------------------------- 动态光源预算
  // 每个可见的 PointLight 都会被编译进所有受光材质的着色器。
  // 两个机场、三架直升机、警车和警局加在一起能有
  // 19-25 个，这是突发卡顿的主因。只启用最近的几个；
  // 自发光灯头网格始终可见。
  let lightCap = lowSpec ? 2 : 8;
  let qualityLevel = (lowSpec || perfMode) ? 2 : 0;
  const _lightPos = new THREE.Vector3();
  let lightCullT = 0;
  let shadowRefreshT = 0;
  const lightCandidates = [];
  // 场景有 6000+ 对象，每 0.2s 全量 traverse 找灯代价很高。
  // 静态灯在场景搭好后缓存一次；爆炸灯是运行时动态创建的，单独并入。
  const staticPointLights = [];
  scene.traverse((o) => { if (o.isPointLight) staticPointLights.push(o); });

  function cullPointLights() {
    lightCandidates.length = 0;
    const consider = (o) => {
      o.getWorldPosition(_lightPos);
      const d = _lightPos.distanceTo(camera.position);
      const range = Math.max(12, o.distance || 30);
      if (o.intensity <= 0.001 || d > Math.max(range * 2.5, 140)) {
        o.visible = false;
        return;
      }
      lightCandidates.push({ light: o, score: d / range });
    };
    for (const o of staticPointLights) consider(o);
    for (const e of explosions) if (e.light) consider(e.light);
    lightCandidates.sort((a, b) => a.score - b.score);
    for (let i = 0; i < lightCandidates.length; i++) {
      lightCandidates[i].light.visible = i < lightCap;
    }
    state.activePointLights = Math.min(lightCap, lightCandidates.length);
  }

  // 三档画质：0 全画质、1 均衡、2 流畅。循环根据实测
  // FPS 在机器吃力时降档，恢复后再升回。
  // 软件渲染器从 2 档起步，绝不开启阴影。
  // 除了档位，再叠加一层 renderScale：帧率不足时把内部渲染
  // 分辨率降到 0.55 倍再由浏览器放大。像素工作量与分辨率平方
  // 成正比，这一步对低配 GPU 往往比减少网格更立竿见影。
  // 低画质默认不跑满分辨率，且动态回升也有上限，避免 Edge 在
  // 高 DPI 屏上因像素工作量过大而崩溃。
  const maxRenderScale = lowSpec ? 0.85 : 1;
  let renderScale = maxRenderScale;
  function applyRenderSize() {
    // 卫星俯瞰要看得清建筑与道路，锁满分辨率：不受画质档位与 renderScale 降档影响。
    const dprCap = state.satellite ? 1.5
      : perfMode
        ? (qualityLevel === 0 ? 0.8 : qualityLevel === 1 ? 0.7 : 0.6)
        : (qualityLevel === 0 ? 0.9 : qualityLevel === 1 ? 0.8 : 0.7);
    const scale = state.satellite ? 1 : renderScale;
    const dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, dprCap) * scale);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    state.renderScale = +scale.toFixed(2);
    state.renderDpr = +dpr.toFixed(2);
  }
  function applyQuality(level) {
    qualityLevel = THREE.MathUtils.clamp(level, 0, 2);
    applyRenderSize();
    renderer.shadowMap.enabled = !lowSpec && qualityLevel < 2;
    // 可见点光会进入所有受光材质的着色器，数量直接影响每像素成本。
    lightCap = qualityLevel === 0 ? 4 : qualityLevel === 1 ? 3 : 1;
    state.quality = qualityLevel;
    state.lightCap = lightCap;
    cullPointLights();
  }

  // 地标 / 机场的数百个静态网格按材质合批，减少绘制调用。
  // 必须在 cullGroups 计算包围盒之前完成，剔除才能基于合并后的几何。
  state.batchStatics = batchWorldStatics(scene);

  // ------------------------------------------------------------------ 主循环
  const _camTmp = new THREE.Vector3();
  const _fwdCam = new THREE.Vector3();
  const _upCam = new THREE.Vector3();
  const _lookCam = new THREE.Vector3();
  const _crewCamPos = new THREE.Vector3();
  const _crewCamDir = new THREE.Vector3();
  const _viewFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const clock = new THREE.Clock();
  let acc = 0;
  let started = false;
  const help = el('help');

  function startGame() {
    if (started) return;
    started = true;
    state.started = true;
    el('loading').classList.add('hide');
    setTimeout(() => (el('loading').style.display = 'none'), 700);
    if (touch.enabled) state.paused = false;
    else renderer.domElement.requestPointerLock();
  }

  // 加载后自动开始，等待首次点击以锁定指针
  setProgress(0.95, '准备就绪…');
  await frame();
  setProgress(1, '点击开始');
  started = true;
  state.started = true;
  el('loading').classList.add('hide');
  setTimeout(() => (el('loading').style.display = 'none'), 700);
  help.classList.add('show');

  renderer.domElement.addEventListener('click', () => {
    if (touch.enabled) { state.paused = false; help.classList.remove('show'); return; }
    if (document.pointerLockElement !== renderer.domElement) renderer.domElement.requestPointerLock();
    help.classList.remove('show');
  });

  // 软件渲染器下每帧按玩家距离剔除远处城市区块。
  // 用每个区块的包围球中心获得世界位置；隐藏远超
  // （已经缩短的）绘制距离的那些。真实 GPU 完全跳过这条路径。
  const cityChunks = [];
  if (lowSpec) scene.traverse((o) => { if (o.isInstancedMesh && o.userData.isChunk) {
    const c = o.boundingSphere ? o.boundingSphere.center : null;
    cityChunks.push({ mesh: o, x: c ? c.x : 0, z: c ? c.z : 0, r: o.boundingSphere ? o.boundingSphere.radius : 0 });
  } });
  let chunkTick = 0;
  let groupTick = 0;
  // 地标 / 机场是几百个网格组成的大型静态组。雾在远处已遮掉大半，
  // 再远的整组建筑提交绘制纯属浪费 —— 按距离整组隐藏。
  const cullGroups = [];
  const _groupBox = new THREE.Box3();
  const _groupCenter = new THREE.Vector3();
  for (const o of scene.children) {
    if (!o.isGroup || !/^(landmark-|airfield)/.test(o.name || '')) continue;
    // 这些组的原点是 (0,0,0)，子网格用世界坐标，
    // 所以必须用包围盒中心而不是 group.position 判断距离。
    _groupBox.setFromObject(o);
    _groupBox.getCenter(_groupCenter);
    cullGroups.push({ obj: o, x: _groupCenter.x, z: _groupCenter.z });
  }

  // ---- 实例级视锥剔除 ------------------------------------------------
  // Three.js 对 InstancedMesh 只按整批包围球剔除：一个 600m 大块里
  // 上万个窗户只要块边缘在视野内就全部进顶点着色器。这里逐实例做
  // 视锥测试，把可见实例的原始矩阵紧凑重排到缓冲区前部，只上传变化段。
  const instCullMeshes = [];
  scene.traverse((o) => {
    if (o.isInstancedMesh && o.userData.cull && o.userData.cull.count >= 300) instCullMeshes.push(o);
  });
  const _pv = new THREE.Matrix4();
  const _planes = [new THREE.Plane(), new THREE.Plane(), new THREE.Plane(),
                   new THREE.Plane(), new THREE.Plane(), new THREE.Plane()];
  const _lastCullPos = new THREE.Vector3(1e9, 0, 0);
  const _lastCullQuat = new THREE.Quaternion();
  let instCullTick = 0;
  function cullInstancesByFrustum(force) {
    if (!instCullMeshes.length) return;
    // 相机没明显移动就不重算（逐实例测试有成本）；软渲染每 12 帧才渲染一次，
    // 真实 GPU 每帧渲染但玩家移动时才会触发，空闲时几乎零开销。
    const moved = camera.position.distanceToSquared(_lastCullPos) > 9 ||
      Math.abs(camera.quaternion.dot(_lastCullQuat)) < 0.9995;
    if (!force && !moved && (instCullTick++ % 30) !== 0) return;
    _lastCullPos.copy(camera.position);
    _lastCullQuat.copy(camera.quaternion);

    camera.updateMatrixWorld();
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = _pv.elements;
    // Gribb-Hartmann：row(r) = [e[r], e[4+r], e[8+r], e[12+r]]（列主序矩阵的行）。
    // left/right = row3 ± row0, bottom/top = row3 ± row1, near/far = row3 ± row2。
    const setP = (p, r, s) => p.setComponents(
      e[3] + s * e[r], e[7] + s * e[4 + r], e[11] + s * e[8 + r], e[15] + s * e[12 + r]).normalize();
    setP(_planes[0], 0, 1); setP(_planes[1], 0, -1);
    setP(_planes[2], 1, 1); setP(_planes[3], 1, -1);
    setP(_planes[4], 2, 1); setP(_planes[5], 2, -1);

    const pl = _planes;
    for (const mesh of instCullMeshes) {
      if (!mesh.visible) continue;               // 整块已被距离剔除
      const meta = mesh.userData.cull;
      const raw = meta.raw, centers = meta.centers, radii = meta.radii, n = meta.count;
      const arr = mesh.instanceMatrix.array;
      let w = 0;
      for (let i = 0; i < n; i++) {
        const x = centers[i * 3], y = centers[i * 3 + 1], z = centers[i * 3 + 2], r = radii[i];
        // 球心到所有平面均在 -r 内 => 可见（含相交）
        let visible = true;
        for (let k = 0; k < 6; k++) {
          const p = pl[k];
          if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -r) { visible = false; break; }
        }
        if (!visible) continue;
        const src = i * 16, dst = w * 16;
        for (let j = 0; j < 16; j++) arr[dst + j] = raw[src + j];
        w++;
      }
      // 数量相同也可能换了实例集合（相机平移），每次执行剔除都要上传。
      mesh.count = w;
      mesh.instanceMatrix.clearUpdateRanges();
      if (w > 0) mesh.instanceMatrix.addUpdateRange(0, w * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  let frameCount = 0;
  let fpsWindowStart = performance.now();
  let fpsWindowFrames = 0;
  let perfWindowStart = performance.now();
  let perfWindowFrames = 0;
  let lowFpsWindows = 0;
  let highFpsWindows = 0;

  function loop() {
    requestAnimationFrame(loop);
    // 飞行时放宽绘制距离，让巨山 / 第二机场在空中
    // 依然可见；地面时收紧以保证性能。
    const wantFar = state.satellite ? CAM_FAR_SAT
      : state.mode === 'flying' ? CAM_FAR_FLY : CAM_FAR_GROUND;
    if (camera.far !== wantFar) { camera.far = wantFar; camera.updateProjectionMatrix(); }
    // 让天空罩始终以相机为中心 — 世界足够大，飞到
    // 远处机场会把相机推出天空罩之外。
    sky.position.copy(camera.position);
    // 卫星模式：一览全区，强制所有分块 / 组可见且关雾。
    if (state.satellite) {
      for (const ch of cityChunks) ch.mesh.visible = true;
      for (const g of cullGroups) g.obj.visible = true;
      if (scene.fog) scene.fog.density = 0;
    }
    // 软件渲染器距离剔除（约每 6 帧一次）。
    if (!state.satellite && cityChunks.length && (chunkTick++ % 6) === 0) {
      // 驾车 / 飞行时跟随当前载具，而不是隐藏的玩家模型。
      const focus = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
        ? state.currentCar.position : player.position;
      const px = focus.x, pz = focus.z;
      const radius = wantFar * 0.9;
      for (const ch of cityChunks) {
        // 用包围球半径修正中心距离：大区块的边缘可能就在身边，
        // 只按中心判断会把近在眼前的建筑整块隐藏。
        const dx = Math.max(0, Math.abs(ch.x - px) - ch.r);
        const dz = Math.max(0, Math.abs(ch.z - pz) - ch.r);
        ch.mesh.visible = (dx * dx + dz * dz) < radius * radius;
      }
    }
    // 远处大型组整组剔除（每 6 帧检查一次即可，不需要逐帧）。
    if (!state.satellite && cullGroups.length && (groupTick++ % 6) === 0) {
      const focus = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
        ? state.currentCar.position : player.position;
      // 雾在 900 米外已遮掉大半，再远的整组建筑不必提交绘制。
      const limit = state.mode === 'flying' ? 1700 : 950;
      const lim2 = limit * limit;
      for (const g of cullGroups) {
        const dx = g.x - focus.x, dz = g.z - focus.z;
        g.obj.visible = (dx * dx + dz * dz) < lim2;
      }
    }

    // 限制每帧 dt 以保证稳定，但不能让慢帧饿死模拟：
    // 20 fps 的帧仍然推进完整 50 ms（真实时间速度）。
    const rawDt = Math.min(clock.getDelta(), 0.1);
    state.lastDt = rawDt;
    state.fps = state.fps ? state.fps * 0.9 + (1 / Math.max(rawDt, 0.0001)) * 0.1 : 1 / Math.max(rawDt, 0.0001);

    // 测量真实墙钟 FPS（rawDt 已被钳制，不能用于此）。
    // 两个慢窗口降一档；四个健康窗口升回一档。
    // 帧数在真正渲染后才计数（见主循环末尾 doRender 块），确保 HUD 与
    // 自适应都反映真实画面帧率，而非被跳帧掩盖的逻辑帧率。
    const nowMs = performance.now();
    const windowMs = nowMs - fpsWindowStart;
    if (windowMs >= 2000) {
      const measured = Math.max(1, fpsWindowFrames) * 1000 / windowMs;
      state.measuredFps = Math.round(measured);
      if (!document.hidden && !state.satellite && measured < 42 && qualityLevel < 2) {
        lowFpsWindows++; highFpsWindows = 0;
        if (lowFpsWindows >= 2) { applyQuality(qualityLevel + 1); lowFpsWindows = 0; }
      } else if (!document.hidden && !state.satellite && measured > 57 && qualityLevel > 0) {
        highFpsWindows++; lowFpsWindows = 0;
        if (highFpsWindows >= 4) { applyQuality(qualityLevel - 1); highFpsWindows = 0; }
      } else {
        lowFpsWindows = 0; highFpsWindows = 0;
      }
      fpsWindowStart = nowMs; fpsWindowFrames = 0;
    }

    // 右上角帧数 / 延迟：500ms 真实墙钟窗口，不用被钳制的 dt，
    // 这样掉帧时延迟数字也能如实反映出来（帧数在渲染后计数）。
    const perfSpan = nowMs - perfWindowStart;
    if (perfSpan >= 500) {
      const frames = Math.max(1, perfWindowFrames); // 降频渲染时窗口内可能一帧未渲染，避免除零
      const shownFps = Math.round(frames * 1000 / perfSpan);
      const shownLatency = perfSpan / frames;
      const fpsNode = el('fpsVal');
      const msNode = el('msVal');
      fpsNode.textContent = String(shownFps);
      msNode.textContent = shownLatency.toFixed(1);
      fpsNode.className = shownFps >= 50 ? 'good' : shownFps >= 30 ? 'mid' : 'bad';
      msNode.className = shownLatency <= 20 ? 'good' : shownLatency <= 33 ? 'mid' : 'bad';
      // 画质已到最低档仍不流畅时，继续下调内部渲染分辨率；
      // 帧率恢复后再逐步调回，避免反复震荡。
      // 卫星模式锁定高清，不参与自动降档。
      if (state.satellite) {
        // 保持满分辨率
      } else if (shownFps < 34 && renderScale > 0.55) {
        renderScale = Math.max(0.55, +(renderScale - 0.09).toFixed(2));
        applyRenderSize();
      } else if (shownFps > 54 && renderScale < maxRenderScale) {
        renderScale = Math.min(maxRenderScale, +(renderScale + 0.05).toFixed(2));
        applyRenderSize();
      }
      perfWindowStart = nowMs; perfWindowFrames = 0;
    }

    const paused = (state.paused && state.started) || state.navOpen;
    const dt = paused ? 0 : rawDt;
    net.update(rawDt); // 即使本地暂停，网络也继续运行

    if (dt > 0) {
      // 卫星模式：平移 / 旋转 / 跟随 / 高度钳制（WASD 不再驱动角色）
      satPan(dt);
      // 卫星俯瞰时世界照常运行，但玩家与载具不响应方向键（那些键交给地图平移）。
      const simInput = state.satellite ? DUMMY_INPUT : input;
      const prevPlayerInput = player.input;
      if (state.satellite) player.input = DUMMY_INPUT;
      // 一天中的时间
      state.time = (state.time + (dt / state.dayLength) * 24) % 24;
      updateSky();
      // 火星 / 空间站的天空覆盖地球昼夜配色；返回后下一帧自动恢复。
      if (state.satellite) {
        // 卫星地图不受昼夜雾影响，保持通透（真实密度在退出时恢复）
        if (scene.fog) scene.fog.density = 0;
      } else if (state.planet === 'station' || (state.planet === 'mars' && state.mode === 'spaceflight')) {
        sky.material.uniforms.topColor.value.setHex(0x04060d);
        sky.material.uniforms.bottomColor.value.setHex(0x0b1020);
        scene.fog.color.setHex(0x070b16);
        scene.fog.density = 0.00008;
      } else if (state.planet === 'mars') {
        sky.material.uniforms.topColor.value.setHex(0x7b4738);
        sky.material.uniforms.bottomColor.value.setHex(0xd99a6c);
        scene.fog.color.setHex(0xc17a58);
        scene.fog.density = 0.0009;
      } else if (scene.fog.density !== 0.00105) {
        scene.fog.density = 0.00105;
      }

      if (state.mode === 'spaceflight') {
        // 载人飞行期间玩家已在舱内，位置由火箭镜头接管。
        player.group.visible = false;
      } else if (state.planet === 'mars' || state.planet === 'station') {
        if (!state.sleeping) player.update(dt, state.yaw, state.viewMode === 'first');
        if (state.planet === 'station') {
          space.clampPlayerOnStation(player);
        } else {
          mars.clampPlayer(player);
          mars.update(dt, player.position);
        }
      } else if (state.mode === 'foot') {
        if (!state.sleeping) player.update(dt, state.yaw, state.viewMode === 'first');
        // 玩家完全进门后切换到房间自身的墙壁
        syncInteriorState();
        // 车辆碰撞把玩家推开
        for (const c of cars) {
          if (c.isPlane && !c.onGround) continue;
          Car.pushPlayerOut(c, player);
        }
      } else if (state.mode === 'flying') {
        const plane = state.currentCar;
        player.position.set(plane.position.x, 0, plane.position.z);
        player.yaw = plane.yaw;
      } else if (state.mode === 'subway') {
        const train = subwaySystem.activeTrain;
        if (train) {
          player.position.set(train.position.x, train.position.y, train.position.z);
          player.yaw = train.yaw;
          if (state.viewMode === 'first') state.yaw = train.yaw + Math.PI;
        }
      } else {
        const car = state.currentCar;
        // 打车时车辆物理由 taxiSystem 统一驱动（AI 司机），避免重复更新
        if (state.mode !== 'taxi_ride') car.update(dt, simInput, state.yaw);
        // 驾驶舱视角：指引偏航保持与车辆真实朝向绑定
        // （nav.update 把屏幕前方视为 -state.yaw）。
        if (state.viewMode === 'first' || state.mode === 'taxi_ride') state.yaw = car.yaw + Math.PI;
        // 玩家跟随车辆（隐藏）
        player.position.set(car.position.x, 0, car.position.z);
        player.yaw = car.yaw;
        for (const c of cars) {
          if (c === car || (c.isPlane && !c.onGround)) continue;
          Car.pushPlayerOut(c, player);
        }
      }
      // 地球侧系统：火星地表 / 往返途中暂停，避免远处 AI 白跑。
      if (state.planet === 'earth') {
      // 飞机自行模拟（只有玩家乘坐的那架读取真实输入）
      for (const p of planes) {
        p.update(dt, (state.mode === 'flying' && state.currentCar === p) ? simInput : DUMMY_INPUT, state.yaw);
      }
      // 航班客机由 AI 机长驾驶：沿航线滑行、起飞、越山、降落
      flightSystem.update(dt);
      // 地铁由 AI 司机驾驶：高楼站点停靠、跨城线钻山底隧道
      subwaySystem.update(dt);
      // 出租车：乘客招手动画 + 载客里程计价 + 乘客对话
      taxiSystem.update(dt);

      // 交通
      traffic.update(dt, player.position, state.mode === 'driving' ? state.currentCar : null);
      npcMgr.update(dt, player.position);
      reports.update(dt);
      // 军队：城市间战争与导弹（焦点跟随当前载具）
      const armyFocus = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
        ? state.currentCar.position : player.position;
      military.update(dt, armyFocus);

      // 市民 AI：定期向服务端请求意图，写入每个市民的 aiIntent / aiMood / lines
      const allCitizens = [...npcMgr.list, ...traffic.peds];
      mugCooldownGlobal = Math.max(0, mugCooldownGlobal - dt);
      aiBrain.update(dt, player.position, allCitizens, state.cash, state.wanted, state.time);
      for (const c of allCitizens) {
        if (c.arrested || c.downed) continue;
        const intent = aiBrain.intent(c.id);
        if (intent) {
          c.aiIntent = intent.intent;
          c.aiMood = intent.mood;
          if (intent.line && c.lines && c.lines.length < 4 && !c.lines.includes(intent.line)) {
            c.lines.push(intent.line);
          }
        }
        // AI 决定犯罪且已贴近玩家 → 实施抢劫 / 绑架（全局节流）
        if ((c.aiIntent === 'rob' || c.aiIntent === 'kidnap') &&
            c.mugging <= 0 && mugCooldownGlobal <= 0 && c.wanted <= 0 && !c.robbed) {
          const d = Math.hypot(c.position.x - player.position.x, c.position.z - player.position.z);
          if (d <= 2.6) {
            if (c.aiIntent === 'kidnap') npcKidnapPlayer(c);
            else npcMugPlayer(c);
          }
        }
      }
      }

      // 航天：发射倒计时 / 无人火箭飞行 / 载人往返 / 空间站自转。
      space.update(dt);

      // 出租车接客 / 下客（键盘与触屏「交互/E」共用同一输入路径）
      if (state.mode === 'driving' && input.pressed('KeyE') && !state.sleeping && !state.satellite) {
        tryTaxiAction();
      }
      // 交互：军营参军 / 售票柜台 / 电梯 / 床上睡觉优先于 NPC 对话
      if (state.mode === 'foot' && input.pressed('KeyE') && !state.sleeping && !state.destOpen && !state.satellite) {
        if (state.planet === 'mars') {
          if (mars.nearRocket(player.position, 18)) boardCrewRocket('earth');
          else hud.toast('走到着陆火箭旁按 E 才能返回地球', 'bad', 2000);
          return;
        }
        if (state.planet === 'station') {
          if (space.nearCrewRocket(player.position, 18)) boardCrewRocket('earth');
          else hud.toast('走到返回飞船旁按 E 才能回地球', 'bad', 2000);
          return;
        }
        if (space.nearCrewRocket(player.position, 16)) { openDestinationPanel(); return; }
        const barracks = nearRecruit(player.position);
        if (barracks) {
          recruitAt(barracks);
        } else if (state.subwayStationId) {
          ascendFromSubwayPlatform();
          return;
        }
        const station = subwaySystem.stationNear(player.position, 14);
        const counter = flightSystem.counterNear(player.position, 12);
        const lift = nearElevator(player.position, 3.2);
        const nb = nearBed(player.position, 2.6);
        if (station && state.floorY <= 0.5) {
          openMetroPanel(station);
        } else if (counter) {
          openTicketPanel(counter);
        } else if (lift && state.interior && state.interior.isTower) {
          rideElevator(lift);
        } else if (nb && state.floorY <= 0.5) {
          sleepInBed(nb.bed);
        } else {
          const npc = npcMgr.nearest(player.position, 4.5);
          if (npc) {
            const t = npc.talk();
            hud.toast(`${t.name}（${t.role}）：${t.line}`, 'gold');
          } else {
            // 打车统一用 C 键，E 键只做通用交互，避免误触叫车。
            hud.toast('按 C 叫出租车', 'gold', 1600);
          }
        }
      }

      // 通缉衰减 — 只要玩家不再惹事，热度（以及
      // 警力存在感）最终会消退。
      if (state.wanted > 0) {
        state.wantedTimer -= dt;
        if (state.wantedTimer <= 0) state.wanted = Math.max(0, state.wanted - dt * 0.12);
      }

      // AI 嫌疑人：抢劫玩家的市民被警方追捕，抓到后带走并归还赃款。
      for (let i = aiSuspects.length - 1; i >= 0; i--) {
        const s = aiSuspects[i];
        const e = s.entity;
        s.timer -= dt;
        if (e.downed || e.arrested || s.timer <= 0) {
          if (s.timer <= 0 && !e.arrested && !e.downed) {
            // 逃脱：恢复巡逻
            e.wanted = 0; e.aiIntent = 'patrol'; e.mugCooldown = 30;
          }
          aiSuspects.splice(i, 1);
          continue;
        }
        // 警方贴近嫌疑人即视为逮捕
        const copNear = cops.list.some((c) =>
          Math.hypot(c.position.x - e.position.x, c.position.z - e.position.z) < 10) ||
          police.units.some((u) => Math.hypot(u.car.position.x - e.position.x, u.car.position.z - e.position.z) < 12);
        if (copNear) {
          e.arrested = true;
          e.wanted = 0;
          e.aiIntent = 'patrol';
          const recovered = Math.max(0, Math.floor((e.cash || 0) * 0.6));
          state.cash += recovered;
          hud.toast(`${e.name || '嫌疑人'} 被警方逮捕${recovered > 0 ? ` · 追回 $${recovered}` : ''}`, 'good', 3000);
          window.__ARRESTS__ = (window.__ARRESTS__ || 0) + 1;
          if (e.group) e.group.visible = false;
          aiSuspects.splice(i, 1);
        }
      }

      // 警车追捕目标：优先 AI 嫌疑人，其次才是玩家
      const suspect = aiSuspects[0];
      const perpPos = suspect ? suspect.entity.position
        : ((state.mode === 'driving' || state.mode === 'flying') ? state.currentCar.position : player.position);
      const perpWanted = suspect ? Math.max(1, suspect.wanted) : state.wanted;
      // 追捕 AI 嫌疑人时，警车不撞击、警员开火不误伤受害玩家。
      // 火星 / 航行途中不调用，免得地球警车追到另一个星球。
      if (state.planet === 'earth') {
        police.update(dt, perpPos, perpWanted, !suspect);
        cops.update(dt, perpPos, perpWanted, !suspect);
      }

      // 曳光弹
      for (let i = tracers.length - 1; i >= 0; i--) {
        const t = tracers[i];
        t.life -= dt;
        t.mesh.material.opacity = Math.max(0, t.life * 10);
        if (t.grow) t.mesh.scale.multiplyScalar(1 + dt * 15);
        if (t.life <= 0) {
          scene.remove(t.mesh);
          t.mesh.material.dispose();
          tracers.splice(i, 1);
        }
      }
      updateExplosions(dt);
      if (muzzleTimer > 0) {
        muzzleTimer -= dt;
        muzzleLight.intensity = Math.max(0, (muzzleTimer / 0.05) * 40);
      }

      // 恢复玩家真实输入（卫星模式期间用的是空输入）
      if (state.satellite) player.input = prevPlayerInput;

      // ---- 相机
      const fp = state.viewMode === 'first' && state.mode === 'foot';
      const cockpit = state.viewMode === 'first' && state.mode === 'driving';
      // 通用复位：退出卫星后恢复普通视角依赖的相机上方向 / 天空罩尺寸
      if (!state.satellite) {
        if (camera.up.z !== 0) camera.up.set(0, 1, 0);
        if (sky.scale.x !== 1) sky.scale.setScalar(1);
      }
      if (state.satellite) {
        // 卫星俯瞰：正上方垂直向下看，高度即缩放级别。不套用任何视角碰撞 /
        // 距离限制，天空罩半径 3800 不足以容纳 9000 高度，故临时放大天空罩。
        hideViewmodel();
        const want = _camTmp.set(state.satTarget.x, state.satHeight, state.satTarget.z);
        camera.position.lerp(want, 1 - Math.exp(-12 * dt));
        camera.up.set(0, 0, -1); // 让屏幕正上方 = -Z，Q/E 旋转地图才符合直觉
        camera.lookAt(state.satTarget.x, 0, state.satTarget.z);
        camera.rotateZ(-state.satYaw);
        sky.scale.setScalar(Math.max(1, state.satHeight * 2.6 / 3800));
      } else if (state.mode === 'spaceflight') {
        // 载人火箭：第三人称跟在箭体后方，第一人称从舷窗向外看。
        hideViewmodel();
        space.crewCamera(state.viewMode === 'first', _crewCamPos, _crewCamDir);
        camera.position.lerp(_crewCamPos, 1 - Math.exp(-9 * dt));
        _lookCam.copy(_crewCamPos).addScaledVector(_crewCamDir, 26);
        camera.up.set(0, 1, 0);
        camera.lookAt(_lookCam);
      } else if (state.mode === 'flying') {
        hideViewmodel();
        const plane = state.currentCar;
        if (state.viewMode === 'first') {
          // 驾驶舱：坐在座椅上，继承机体完整姿态
          camera.position.copy(plane.cockpitPosition(_camTmp));
          camera.quaternion.copy(plane.group.quaternion).multiply(_viewFlip);
        } else {
          const fwd = plane.forward(_fwdCam);
          const up = plane.upVector(_upCam);
          const want = _camTmp.copy(plane.position).addScaledVector(fwd, -15).addScaledVector(up, 6);
          want.y = Math.max(want.y, 1.4);
          camera.position.lerp(want, 1 - Math.exp(-7 * dt));
          const look = _lookCam.copy(plane.position).addScaledVector(fwd, 14).addScaledVector(up, 2.5);
          camera.up.set(0, 1, 0);
          camera.lookAt(look);
          camera.rotateZ(-plane.roll * 0.28); // 带一点点坡度感
        }
      } else if (state.mode === 'subway') {
        // 地铁：全程在地下隧道里。第一人称坐在车厢中，第三人称跟在车尾且保持在
        // 隧道管径内（相机不能抬到隧道顶棚之上，否则会看到地面穿帮）。
        hideViewmodel();
        const train = subwaySystem.activeTrain;
        if (train) {
          const fx = Math.sin(train.yaw), fz = Math.cos(train.yaw);
          if (state.viewMode === 'first') {
            camera.position.set(train.position.x + fx * 0.6, train.position.y + 2.35, train.position.z + fz * 0.6);
            camera.rotation.set(-state.pitch, state.yaw + state.lookOffset, 0, 'YXZ');
          } else {
            camera.position.set(train.position.x - fx * 8.5, train.position.y + 2.8, train.position.z - fz * 8.5);
            camera.lookAt(train.position.x + fx * 4, train.position.y + 1.6, train.position.z + fz * 4);
          }
        }
      } else if (state.mode === 'taxi_ride') {
        // 打车：AI 司机驾驶玩家乘坐的出租车，第一人称坐在车里，第三人称跟车
        hideViewmodel();
        const car = state.currentCar;
        if (car) {
          const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
          if (state.viewMode === 'first') {
            camera.position.set(car.position.x - fx * 0.5, 1.95, car.position.z - fz * 0.5);
            camera.rotation.set(-state.pitch, state.yaw + state.lookOffset, 0, 'YXZ');
          } else {
            camera.position.set(car.position.x - fx * 10, 5.0, car.position.z - fz * 10);
            camera.lookAt(car.position.x + fx * 3, 1.4, car.position.z + fz * 3);
          }
        }
      } else if (fp) {
        // 第一人称：视线高度相机由与追尾相机相同的 yaw 直接驱动。
        // 追尾相机位于 +sin/+cos(yaw) 处并看向玩家，即沿
        // (-sin(yaw), -cos(yaw))；three.js 相机在 yaw 0 时沿 -Z 看，
        // 因此它的欧拉 yaw 必须恰好是 state.yaw。这里曾使用
        // state.yaw + PI，导致视角整整转了 180 度，W 会走向
        // 视线反方向。
        const lookYaw = state.yaw;
        const eye = new THREE.Vector3(player.position.x, player.position.y + player.eye, player.position.z);
        // 走路 / 跑步时轻微的头部晃动
        const spd = Math.hypot(player.velocity.x, player.velocity.z);
        const bobAmt = player.onGround ? Math.min(spd / 8, 1) : 0;
        const bobY = Math.sin(player.walkPhase * 2) * 0.035 * bobAmt;
        const bobX = Math.cos(player.walkPhase) * 0.025 * bobAmt;
        // 冲刺时轻微的侧倾 + 下沉，营造速度感
        const roll = Math.cos(player.walkPhase) * 0.012 * bobAmt;
        camera.position.copy(eye);
        camera.position.y += bobY;
        // 沿相机右向量 (cos(yaw), -sin(yaw)) 的横向晃动
        camera.position.x += Math.cos(lookYaw) * bobX;
        camera.position.z -= Math.sin(lookYaw) * bobX;
        // pitch 约定为「正值 = 向下看」；相机绕 X 旋转 +pitch
        // 实际是向上看，所以要取反。这样第一人称与第三人称 pitch 一致。
        camera.rotation.set(-state.pitch, lookYaw, roll, 'YXZ');
        updateViewmodel(dt, spd);
      } else if (cockpit) {
        hideViewmodel();
        const car = state.currentCar;
        // 车头相机：把相机装在车头（+Z 为前方）。
        // 只改变观看位置 — 转向 / 油门仍与第三人称完全一样，
        // 下面的朝向逻辑也不受影响。
        const noseX = 0, noseY = 1.12, noseZ = 2.45;
        const cy = Math.cos(car.yaw), sy = Math.sin(car.yaw);
        camera.position.set(
          car.position.x + noseX * cy + noseZ * sy,
          noseY,
          car.position.z - noseX * sy + noseZ * cy
        );
        // three.js 相机在 yaw 0 时沿 -Z 看；state.yaw 是 car.yaw + PI
        // （与 nav.update 相同约定），因此相机朝车头正前方。
        // lookOffset 只转头，绝不控制转向。
        const bodyRoll = THREE.MathUtils.clamp(-car.steer * 0.03 - car.driftAmount * 0.012, -0.085, 0.085);
        camera.rotation.set(-state.pitch, state.yaw + state.lookOffset, bodyRoll, 'YXZ');
      } else {
        hideViewmodel();
        const focusPos = (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar.position : player.position;
        // MC 正面视角：相机放到角色前方，镜头回头看向角色
        const front = state.mode === 'foot' && state.viewMode === 'front';
        const side = front ? -1 : 1;
        const dist = state.mode === 'driving' ? 9.0 : 5.6;
        state.distance = THREE.MathUtils.damp(state.distance, dist, 6, dt);
        // 追尾相机：固定且较平缓的仰角，让前方道路保持可见
        // （在这里用鼠标俯仰会让相机死盯着车看）。
        const pitch = state.mode === 'driving' ? 0.17 : state.pitch;
        const camY = state.mode === 'driving' ? 2.0 : 1.5;

        const cx = focusPos.x + side * Math.sin(state.yaw) * Math.cos(pitch) * state.distance;
        const cz = focusPos.z + side * Math.cos(state.yaw) * Math.cos(pitch) * state.distance;
        const cy = focusPos.y + camY + Math.sin(pitch) * state.distance;

        // 相机与建筑碰撞：缩短距离
        const camTarget = new THREE.Vector3(cx, cy, cz);
        const from = new THREE.Vector3(focusPos.x, focusPos.y + camY, focusPos.z);
        const dirC = camTarget.clone().sub(from);
        const lenC = dirC.length();
        dirC.normalize();
        let shorten = lenC;
        for (let d = 0.6; d < lenC; d += 0.8) {
          const px = from.x + dirC.x * d, pz = from.z + dirC.z * d, py = from.y + dirC.y * d;
          let inside = false;
          for (const c of colliders) {
            if (px > c.x0 && px < c.x1 && pz > c.z0 && pz < c.z1 && py < (c.h ?? 3.2)) { inside = true; break; }
          }
          if (inside) { shorten = Math.max(1.6, d - 0.5); break; }
        }
        const camFinal = from.clone().addScaledVector(dirC, shorten);
        // 驾车时保持在车顶上方（2.3 米），这样被墙截断的相机
        // 也绝不会落到车里；步行时只保留 0.8 米最低高度。
        const floorY = state.mode === 'driving' ? 2.7 : 0.8;
        camFinal.y = Math.max(camFinal.y, floorY);
        if (state.mode === 'driving') {
          const dxc = camFinal.x - focusPos.x, dzc = camFinal.z - focusPos.z;
          const flat = Math.hypot(dxc, dzc);
          if (flat < 3.0) {
            const k = 3.0 / Math.max(flat, 0.001);
            camFinal.x = focusPos.x + dxc * k;
            camFinal.z = focusPos.z + dzc * k;
          }
        }
        camera.position.lerp(camFinal, 1 - Math.exp(-14 * dt));

        const lookAt = state.mode === 'driving'
          ? new THREE.Vector3(focusPos.x, focusPos.y + 1.4, focusPos.z)
          : new THREE.Vector3(focusPos.x, focusPos.y + 1.55, focusPos.z);
        // 沿相机方向略微前瞻
        if (state.mode === 'foot') lookAt.y += Math.sin(state.pitch) * -2.2;
        camera.lookAt(lookAt);
        // 退出卫星后把相机上方向 / 天空罩缩放复位（卫星分支改过）
        if (camera.up.z !== 0) camera.up.set(0, 1, 0);
        sky.scale.setScalar(1);
      }

      // 提示
      if (state.satellite) {
        const scale = Math.round(3600 / Math.max(160, state.satHeight) * 100) / 100;
        setPrompt(`🛰 卫星俯瞰 · 缩放 ${scale.toFixed(2)}× · 高度 ${Math.round(state.satHeight)}m<br>`
          + `<kbd>WASD</kbd>/方向键 平移　<kbd>滚轮</kbd> 缩放　<kbd>Q</kbd>/<kbd>E</kbd> 旋转　`
          + `<kbd>F</kbd> ${state.satFollow ? '取消跟随' : '跟随玩家'}　<kbd>O</kbd> 退出`);
      } else if (state.mode === 'spaceflight') {
        const cs = space.status().crew;
        const label = cs.phase === 'countdown' ? `倒计时 ${cs.countdown.toFixed(1)}s`
          : cs.phase === 'flight' ? `飞行中 ${Math.round(cs.progress * 100)}%`
            : '即将着陆';
        setPrompt(`🚀 载人火箭 · ${cs.destination === 'mars' ? '地球 → 火星' : '火星 → 地球'} · ${label}<br>请系好安全带`);
      } else if (state.mode === 'subway' && subwaySystem.isOnSubway(state.currentCar)) {
        const t = subwaySystem.activeTrain;
        const label = { boarding: '候车', travel: '行驶中', dwell: '到站开门', arrived: '已抵达' }[t.phase] || t.phase;
        const next = t.route[t.legIndex] || t.currentStop;
        setPrompt(`地铁 ${t.id} · AI 司机 · ${label} · ${t.ticket ? `${t.ticket.from} → ${t.ticket.to}` : t.line.name}<br>${t.phase === 'arrived' ? '<kbd>F</kbd> 出站' : `下一站 ${next.name} · 已停 ${t.stops} 站`}`);
      } else if (state.mode === 'flying' && flightSystem.isOnFlight(state.currentCar)) {
        const f = flightSystem.activeFlight;
        const phaseLabel = { boarding: '登机中', takeoff: '起飞', climb: '爬升', cruise: '巡航越山', descend: '进场截获', final: '五边进近', flare: '拉平', land: '着陆滑跑', arrived: '已抵达' }[f.phase] || f.phase;
        setPrompt(`航班 ${f.id} · AI 机长驾驶 · ${phaseLabel} · ${f.route.fromCode} → ${f.route.toCode}<br>${f.phase === 'arrived' ? '<kbd>F</kbd> 下机' : `高度 ${Math.round(f.aircraft.position.y)} M · 请系好安全带`}`);
      } else if (state.mode === 'flying') {
        const p = state.currentCar;
        const controls = p.isHelicopter
          ? `<kbd>W</kbd> 拉总距 <kbd>S</kbd> 压总距 <kbd>↑↓</kbd> 前后飞 <kbd>A/D</kbd> 左右平移 <kbd>←→</kbd> 转向 <kbd>V</kbd> 座舱`
          : `<kbd>W</kbd> 油门 <kbd>S</kbd> 收油 <kbd>↑</kbd> 抬轮 <kbd>↓</kbd> 压头 <kbd>A/D</kbd> 滚转 <kbd>空格</kbd> 刹车 <kbd>V</kbd> 座舱`;
        setPrompt(`${controls}${p.onGround ? '' : ` · ALT ${Math.round(p.altitude)}M`}<br><kbd>F</kbd> ${p.onGround ? '下机' : '落地后才能下机'}`);
      } else if (state.mode === 'taxi_ride') {
        const ride = taxiSystem.activeRide;
        const trip = state.currentCar && state.currentCar.aiTrip;
        const phase = trip ? trip.phase : '';
        const label = { pickup: '正在驶来接你', waiting: '等待上车', onboard: 'AI 司机驾驶中', arrived: '已到站' }[phase] || phase;
        setPrompt(`TAXI · ${label} → ${ride ? ride.destination.name : ''}<br>${ride ? `${ride.distanceKm.toFixed(2)} km / $${Math.ceil(ride.fare)}` : ''} · <kbd>F</kbd> ${phase === 'arrived' ? '下车付款' : '行驶中，不能下车'} · <kbd>V</kbd> 视角`);
      } else if (state.mode === 'driving' && state.currentCar && state.currentCar.isTaxi) {
        const fare = taxiSystem.activeFare;
        const nearCustomer = !fare && taxiSystem.customerNear(state.currentCar.position, 12);
        if (fare) {
          const d = taxiSystem.atDestination(state.currentCar.position, 22);
          setPrompt(`TAXI 载客 · ${fare.customer.name} → ${fare.customer.destination.name} · ${fare.distanceKm.toFixed(2)}km / $${Math.ceil(fare.fare)}<br>${d ? '<kbd>E</kbd> 到站下客收款' : '<kbd>F</kbd> 下车前请先送达乘客 · 导航已开启'}`);
        } else if (nearCustomer) {
          setPrompt(`<kbd>E</kbd> 接客 · ${nearCustomer.name} → ${nearCustomer.destination.name} · 起步价 $${FARE.base}`);
        } else {
          setPrompt('TAXI · 找路边金色光环的乘客，停车按 <kbd>E</kbd> 接客<br><kbd>V</kbd> 视角　<kbd>N</kbd> 导航　<kbd>F</kbd> 下车');
        }
      } else if (state.mode === 'driving') {
        setPrompt(state.viewMode === 'first'
          ? '<kbd>V</kbd> 追尾视角　<kbd>鼠标</kbd> 转头　<kbd>G</kbd> 抬头显示　<kbd>F</kbd> 下车'
          : '<kbd>V</kbd> 车头视角　<kbd>F</kbd> 下车　<kbd>空格</kbd> 手刹漂移');
      } else {
        const nb = nearBed(player.position, 2.6);
        const npc = npcMgr.nearest(player.position, 4.5);
        const doorBld = nearDoor(player.position, 4.0);
        const lift = nearElevator(player.position, 3.2);
        const rt = robbery.findTarget({ pos: player.position, interior: state.interior, npcMgr, traffic, cars, state });
        const counter = flightSystem.counterNear(player.position, 12);
        const boardFlight = flightSystem.flightNear(player.position, 10);
        const station = subwaySystem.stationNear(player.position, 14);
        const metroTrain = subwaySystem.trainNear(player.position, 12);
        const barracks = nearRecruit(player.position);
        const padReady = space.status();
        if (state.planet === 'station') {
          setPrompt(space.nearCrewRocket(player.position, 18)
            ? '<kbd>E</kbd> 登船返回地球 · 🛰 空间站观景甲板'
            : '🛰 空间站 · 甲板漫步 · 回到飞船旁按 <kbd>E</kbd> 返航');
        } else if (state.planet === 'mars') {
          setPrompt(mars.nearRocket(player.position, 18)
            ? '<kbd>E</kbd> 登载人火箭返回地球 · 🔴 火星基地'
            : '🔴 火星地表 · 探索基地与陨石坑 · 回到着陆火箭旁按 <kbd>E</kbd> 返航');
        } else if (space.nearCrewRocket(player.position, 16)) {
          setPrompt('<kbd>E</kbd> 选择目的地：火星 / 空间站 · <kbd>Y</kbd> 发射无人火箭去空间站');
        } else if (space.nearPad(player.position, 80)) {
          const rocketTxt = padReady.countdown > 0 ? `倒计时 ${padReady.countdown.toFixed(1)}s`
            : padReady.inFlight ? '火箭飞行中'
              : padReady.cooldown > 0 ? `补给 ${Math.ceil(padReady.cooldown)}s` : '火箭就绪';
          setPrompt(`<kbd>Y</kbd> 发射火箭 · ${rocketTxt} · 已对接 ${padReady.docked} 次`);
        } else if (barracks) {
          const joined = state.faction === barracks.recruit.factionId;
          setPrompt(`<kbd>E</kbd> ${joined ? '退出现役' : `加入${barracks.recruit.name} · 参战`}`);
        } else if (state.subwayStationId) {
          setPrompt(`地下 ${SUBWAY_LEVEL}m 站台 · <kbd>E</kbd> 返回地面${metroTrain ? ` · <kbd>F</kbd> 上车 ${metroTrain.id}` : ' · 到列车旁按 F 上车'}`);
        } else if (station && state.floorY <= 0.5) {
          setPrompt(`<kbd>E</kbd> 地铁购票 · ${station.name} · ${station.lineIds.join(' / ')} 线 · 购票后下到 B1 站台`);
        } else if (metroTrain) {
          setPrompt(`<kbd>F</kbd> 上车 · ${metroTrain.id} ${metroTrain.ticket.from} → ${metroTrain.ticket.to}`);
        } else if (counter) {
          setPrompt(`<kbd>E</kbd> 机场售票 · ${counter.label} · 飞往另一座城市`);
        } else if (boardFlight) {
          setPrompt(boardFlight.ticket && !boardFlight.ticket.used
            ? `<kbd>F</kbd> 登机 · ${boardFlight.id} ${boardFlight.route.fromCode} → ${boardFlight.route.toCode}`
            : '航班客机 · 请先在售票柜台买票');
        } else if (lift && state.interior && state.interior.isTower) {
          if (state.interior.isLandmark || state.interior.isFloorLandmark) {
            setPrompt(`<kbd>E</kbd> 选择楼层（1–${state.interior.totalFloors || 20}F）· ${state.interior.name}${state.floorY > 0.5 ? ` · 当前 ${state.floorIndex}F` : ''}`);
          } else {
            setPrompt(state.floorY > 0.5
              ? `<kbd>E</kbd> 乘电梯下楼 · ${state.interior.name}`
              : `<kbd>E</kbd> 乘电梯上观景台 · ${state.interior.name}`);
          }
        } else if (nb && state.floorY <= 0.5) {
          setPrompt(`<kbd>E</kbd> 睡觉 · 恢复生命并跳到早晨`);
        } else if (state.floorY > 0.5) {
          setPrompt(`观景台 · <kbd>E</kbd> 在电梯处下楼`);
        } else if (rt && rt.type === 'shop') {
          setPrompt(`<kbd>R</kbd> 抢劫收银台 · $${state.interior.register.cash}`);
        } else if (npc) {
          setPrompt(`<kbd>E</kbd> 交谈 · <kbd>R</kbd> 抢劫 · ${npc.name}`);
        } else if (rt && (rt.type === 'ped' || rt.type === 'npc')) {
          setPrompt(`<kbd>R</kbd> 抢劫${ROBBERY_LABEL[rt.type] || '行人'}`);
        } else if (doorBld) {
          setPrompt(`<kbd>W</kbd> 走入 ${INTERIOR_LABELS[doorBld.spec.kind] || '室内'}`);
        } else {
          let near = null, bd = 7.5;
          for (const c of cars) {
            const d = c.doorPosition(_v).distanceTo(new THREE.Vector3(player.position.x, 0, player.position.z));
            const limit = c.isPlane ? 7.5 : 4.2;
            if (d < limit && d < bd) { bd = d; near = c; }
          }
          const waitingTaxi = taxiSystem.rideNear(player.position, 14);
          if (waitingTaxi && waitingTaxi.aiTrip) {
            setPrompt(`<kbd>F</kbd> 上车 · AI 司机已到 · 前往「${waitingTaxi.aiTrip.destination.name}」`);
          } else if (near && rt && rt.type === 'car') {
            setPrompt(near.isPlane ? `<kbd>F</kbd> 登机 · ${near.name}` : '<kbd>F</kbd> 上车 · <kbd>E</kbd> 叫车 · <kbd>R</kbd> 劫车');
          } else if (near) {
            setPrompt(near.isPlane ? `<kbd>F</kbd> 登机 · ${near.name}` : '<kbd>F</kbd> 自己开车 · <kbd>E</kbd> 叫出租车');
          } else {
            setPrompt('<kbd>E</kbd> 叫出租车（AI 司机）');
          }
        }
      }

      // 导航：保持顶栏、道路光标和小地图同步。
      if (nav.active) {
        const ng = nav.update(navPos(), state.yaw);
        if (ng) {
          navDestEl.textContent = ng.text;
          navSubEl.textContent = ng.sub;
          navDistEl.innerHTML = `${ng.distance}<small>m</small>`;
          navArrowEl.textContent = ng.icon;
          navBar.classList.toggle('arrived', ng.arrived);
          navBar.classList.toggle('turn-left', ng.turn === 'left');
          navBar.classList.toggle('turn-right', ng.turn === 'right');
          // 挡风玻璃式平视显示：同一套指引，更大更高
          // 以便驾驶座里也能看清。
          navHud.classList.toggle('show', state.hudNav);
          if (state.hudNav) {
            navHudArrowEl.textContent = ng.icon;
            navHudDistEl.innerHTML = `${ng.distance}<small>m</small>`;
            navHudDestEl.textContent = ng.name;
            navHudSubEl.textContent = ng.arrived ? '已到达目的地' : ng.sub;
            navHud.classList.toggle('arrived', ng.arrived);
            navHud.classList.toggle('turn-left', ng.turn === 'left');
            navHud.classList.toggle('turn-right', ng.turn === 'right');
          }
          if (!ng.arrived) {
            navMarker.position.set(ng.waypoint.x, 0.3, ng.waypoint.z);
            navMarker.visible = true;
            navRing.rotation.z += dt * 0.9;
            navBeam.material.opacity = 0.13 + 0.06 * Math.sin(performance.now() * 0.004);
            // 绘制前方路段；飞行时隐藏，因为
            // 路线远在飞机下方。
            if (state.mode === 'flying') groundRoute.hide();
            else groundRoute.update(navPos(), nav.route);
          } else {
            navMarker.visible = false;
            groundRoute.hide();
          }
        }
      }

      updateHUD(dt);

      // 只有在上面所有系统都读过之后才清除一次性输入标记；
      // 否则点击（跳跃、上下车）还没被看到就消失了。
      input.beginFrame();
    }

    // 光源预算和阴影图按较粗的定时刷新，而不是
    // 每帧更新；两者都很贵，也不需要 60 Hz。
    lightCullT -= rawDt;
    if (lightCullT <= 0) { cullPointLights(); lightCullT = 0.2; }
    if (!lowSpec && renderer.shadowMap.enabled) {
      shadowRefreshT -= rawDt;
      if (shadowRefreshT <= 0) { renderer.shadowMap.needsUpdate = true; shadowRefreshT = 0.2; }
    }

    // 只有真正的软件渲染器（SwiftShader / llvmpipe，无 GPU）才需要跳过
    // 大部分渲染帧，否则像素渲染会把游戏逻辑饿死；画布保留最后一帧，
    // 截图仍可用。普通玩家即使默认 lowSpec=true（没加 ?high=1），也有
    // 真实 GPU，必须每帧渲染 —— 否则逻辑帧 60+ 但画面只有 5 FPS，
    // 表现为「帧数显示很高、画面却一卡一卡」。
    const doRender = !isSoftware || (frameCount++ % 12) === 0;
    if (doRender) {
      // 只统计真正渲染出来的帧：HUD 帧数与画质/分辨率自适应都基于画面帧率，
      // 这样掉帧时才会如实降档提帧，而不是被虚高的逻辑帧蒙蔽。
      fpsWindowFrames++;
      perfWindowFrames++;
      // 渲染前把视锥外实例剔除掉（相机矩阵刚在上面更新完）。
      cullInstancesByFrustum();
      renderer.render(scene, camera);
    }
  }

  // 尺寸变化
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    applyRenderSize();
  });

  makeWindowsGlow(city);
  updateSky();
  applyQuality(qualityLevel);
  loop();

  // 供自动化测试使用的小型调试钩子
  window.__GAME__ = { state, player, cars, planes, helicopters, helipads, airfield, airfields, airfield2, airfield3, mountain, city2, shenzhenCity, pingAn, kk100, huarun, diwang, shenzhenSpecs, WORLD, traffic, npcMgr, police, policeStation, policeStationSpec, cops, net, interiors, colliders, insideAny, nearDoor, nearBed, sleepInBed, WEAPONS, selectWeapon, currentWeapon, explodeAt, renderer, scene, camera, input, touch, hud, viewmodel, vmWeaponGroups, vmRig, vmCamera, vmScene, city, layout,
    nav, navMarker, groundRoute, openNav, closeNav, startNav, cancelNav, toggleHudNav,
    robbery, doRobbery, arrestPlayer, damagePlayer, reports, callPolice,
    kidnaps, doKidnap, doSilence, releaseHostage, spawnBlood,
    aiBrain, aiSuspects, npcMugPlayer, npcKidnapPlayer, decideWitness,
    flightSystem, ROUTES, openTicketPanel, closeTicketPanel, buyTicket,
    subwaySystem, SUBWAY_LINES, SUBWAY_LEVEL, PLATFORM_FLOOR_Y,
    openMetroPanel, closeMetroPanel, buyMetroTicket,
    taxiSystem, FARE, tryTaxiAction, openRidePanel, closeRidePanel, callRideTo,
    military, toggleWar, launchPlayerMissile,
    space, launchRocket, mars, boardCrewRocket,
    cullPointLights, applyQuality, cullInstancesByFrustum, instCullMeshes,
    toggleSatellite, CAM_FAR_SAT,
    towers, towerSpecs, rideElevator, nearElevator, syncInteriorState,
    landmarks, landmarkSpecs, goToFloor, openFloorPanel, closeFloorPanel,
    cantonTower, cantonSpecs, cantonRadiusAt,
    shanghaiTower, shanghaiSpecs, shanghaiRadiusAt,
    orientalPearl, pearlSpecs, pearlRadiusAt,
    burjKhalifa, burjSpecs, burjWingAt,
    tokyoSkyTree, skytreeSpecs, skytreeRadiusAt,
    taipei101, taipeiSpecs, taipeiRadiusAt,
    petronas, petronasSpecs, petronasRadiusAt,
    oneWTC, wtcSpecs, wtcRadiusAt,
    kingdomTower, kingdomSpecs, kingdomTowerRadiusAt,
    eiffelTower, eiffelSpecs, eiffelTowerRadiusAt,
    customGiants: customTowers, customSpecs, CUSTOM_GIANTS, customGiantRadiusAt,
    giantSpecs,
    findRobTarget: (r = 4.5) => robbery.findTarget({ pos: player.position, interior: state.interior, npcMgr, traffic, cars, state }) };
  window.__DBG__ = { down: () => [...input.down].join('|') };
}

// 标记实例化窗户材质，方便天空代码找到它们
function makeWindowsGlow(city) {
  city.group.traverse((o) => {
    if (o.isInstancedMesh && o.material && o.material.emissive && o.geometry.type === 'PlaneGeometry') {
      o.material = o.material.clone();
      o.material.userData.window = true;
    }
  });
}

function frame() {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}

const DISTRICTS = [
  'NEON DISTRICT', 'DOWNTOWN', 'HARBOR HEIGHTS', 'OLD QUARTER', 'MIDTOWN',
  'INDUSTRIAL STRIP', 'PALM ROW', 'CIVIC PLAZA', 'THE DOCKS',
];

const INTERIOR_LABELS = {
  shop: '便利店', garage: '车库', office: '办公楼', apartment: '公寓', barracks: '军营营房', tower: '大厦', landmark: '中心大厦', cantontower: '广州塔', shanghai: '上海中心大厦', orientalpearl: '东方明珠', burjkhalifa: '哈里发塔', tokyoskytree: '东京晴空塔', taipei101: '台北101', petronas: '吉隆坡双子塔', onewtc: '世贸中心一号', kingdomtower: '国王塔', eiffeltower: '埃菲尔铁塔',
  // 自定义高楼的中文名由配置自动生成（registerCustomGiants 在 boot 里调用）。
  ...customGiantLabels(),
};
function districtName(pos, layout) {
  const gx = Math.floor((pos.x + layout.half) / (layout.total / 3));
  const gz = Math.floor((pos.z + layout.half) / (layout.total / 3));
  const idx = Math.abs(gx * 3 + gz) % DISTRICTS.length;
  return DISTRICTS[idx];
}




































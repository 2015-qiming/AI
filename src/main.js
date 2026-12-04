// NEON DISTRICT — main game bootstrap and loop.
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
import { Helicopter, createHelipad } from './helicopter.js';
import { planInteriors, createInterior } from './interiors.js';
import { planTowers, createTower } from './towers.js';
import { planLandmarks, createLandmark } from './landmarks.js';
import { planCantonTower, createCantonTower, cantonRadiusAt } from './cantontower.js';
import { planShanghaiTower, createShanghaiTower, shanghaiRadiusAt } from './shanghai.js';
import { planOrientalPearl, createOrientalPearl, pearlRadiusAt } from './orientalpearl.js';
import { planBurjKhalifa, createBurjKhalifa, burjWingAt } from './burjkhalifa.js';
import { WORLD, createMountain, createSatelliteCity } from './world.js';
import { Navigation } from './nav.js';
import { GroundRoute } from './groundnav.js';
import { RobberySystem } from './robbery.js';
import { ReportSystem } from './report.js';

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

  // ------------------------------------------------------------------ renderer
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  // Software (SwiftShader) renderers — used by automated tests and by machines
  // without a GPU — cannot afford shadows/AA over a 3x city. Detect them and
  // degrade gracefully; real GPUs keep the full-quality path untouched.
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpuName = dbg ? (gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
  const isSoftware = /swiftshader|llvmpipe|software/i.test(gpuName);
  const lowSpec = isSoftware || /[?&]low=1/.test(location.search);
  // 2x DPR on a 1440p/4K screen quadruples fragment work for very little gain.
  // Cap at 1.5 so high-DPI laptops do not stutter when the city gets busy.
  renderer.setPixelRatio(lowSpec ? 1 : Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = !lowSpec;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // The sun moves slowly; redrawing the whole-city shadow map every frame is
  // wasted work. The loop refreshes it a few times a second instead.
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.insertBefore(renderer.domElement, document.getElementById('hud'));

  const scene = new THREE.Scene();
  // The world grew ~3x with a mountain and a second city beyond it. Rendering every
  // building across the whole city each frame is crippling (thousands of instances),
  // so keep a moderate far plane and let fog hide the distance. Distant landmarks
  // (mountain / second city / airfields) are still discoverable via the minimap rim
  // markers, and the camera far plane is widened while flying (see the loop).
  scene.fog = new THREE.FogExp2(0x9ab6c9, 0.00105);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.06, 1500);
  const CAM_FAR_GROUND = lowSpec ? 900 : 1500, CAM_FAR_FLY = lowSpec ? 2200 : 4400;

  const vmScene = new THREE.Scene();
  // One rig holds both the overlay camera and the weapon model. Each frame the rig
  // is snapped onto the main camera, which keeps the weapon rigidly attached to the
  // view without reparenting and avoids any frame where the two disagree.
  const vmRig = new THREE.Group();
  vmScene.add(vmRig);
  const vmCamera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 3);
  vmRig.add(vmCamera);
  {
    // Overlay lights are parented to the rig, otherwise the weapon sits in meters
    // of empty space away from directional/ambient sources and renders black.
    // These only affect the weapon: three.js light ranges are world distances, so
    // normal point/spot lights are no use at centimetre scale.
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(-0.5, 1.2, 0.8);
    vmRig.add(key);
    const rim = new THREE.DirectionalLight(0x88bbff, 1.1);
    rim.position.set(0.8, 0.2, -1.0);
    vmRig.add(rim);
    const amb = new THREE.AmbientLight(0xffffff, 0.9);
    vmRig.add(amb);
  }

  // ------------------------------------------------------------------ sky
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

  // ------------------------------------------------------------------ lights
  const hemi = new THREE.HemisphereLight(0xbcd6f0, 0x3a342c, 1.0);
  scene.add(hemi);
  // soft fill from the side opposite the sun so shadowed facades never go to black
  const fill = new THREE.DirectionalLight(0xa8c0e0, 0.55);
  fill.position.set(-120, 90, -80);
  scene.add(fill);
  // warm pool of light following the player/vehicle (street lighting feel at night)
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

  // ------------------------------------------------------------------ city
  setProgress(0.25, '生成城市街区…');
  await frame();
  const layout = computeLayout();
  const R = mulberry32(20261128);
  // Player spawn is defined once here so the police station can be placed at a
  // sensible patrol distance from the player's starting street.
  const spawnPoint = {
    x: layout.roadLines[4] + layout.roadW * 0.25,
    z: layout.roadLines[4] - 12,
  };
  // Pick enterable building footprints first so the city leaves those lots free.
  const interiorSpecs = planInteriors(layout, R, 6);
  // Downtown skyscrapers first; drop any ordinary interior that collides later.
  const towerSpecs = planTowers(layout, R, 5);
  const towerOverlap = (a, s) => a.x0 < s.x1 && a.x1 > s.x0 && a.z0 < s.z1 && a.z1 > s.z0;
  // Showpiece buildings get a generous clear zone each, so the skyline reads as
  // separate landmarks instead of one crowded clump of towers in the centre.
  const spreadZone = (s, pad = 60) => ({
    x0: s.x0 - pad, x1: s.x1 + pad, z0: s.z0 - pad, z1: s.z1 + pad,
  });
  const zones = towerSpecs.map((s) => spreadZone(s));
  const landmarkSpecs = planLandmarks(layout, R, zones, 3);
  zones.push(...landmarkSpecs.map((s) => spreadZone(s)));
  // 1:1 landmarks: 广州塔 (600 m), 上海中心大厦 (632 m), 东方明珠 (468 m),
  // 哈里发塔 (828 m) — each claims its own clear downtown block.
  const cantonSpecs = planCantonTower(layout, R, zones, 1);
  zones.push(...cantonSpecs.map((s) => spreadZone(s)));
  const shanghaiSpecs = planShanghaiTower(layout, R, zones, 1);
  zones.push(...shanghaiSpecs.map((s) => spreadZone(s)));
  const pearlSpecs = planOrientalPearl(layout, R, zones, 1);
  zones.push(...pearlSpecs.map((s) => spreadZone(s)));
  const burjSpecs = planBurjKhalifa(layout, R, zones, 1);
  // Police HQ: a clear block within patrol range of the spawn. It is drawn as
  // a real building with a garage apron and reserves that lot in the city.
  const policeStationSpec = planPoliceStation(layout, spawnPoint, [
    ...zones, ...interiorSpecs, ...towerSpecs, ...landmarkSpecs,
    ...cantonSpecs, ...shanghaiSpecs, ...pearlSpecs, ...burjSpecs,
  ]);
  const bigBuildings = [
    ...towerSpecs, ...landmarkSpecs, ...cantonSpecs, ...shanghaiSpecs, ...pearlSpecs, ...burjSpecs,
  ];
  const keptInteriors = interiorSpecs.filter((s) =>
    !bigBuildings.some((t) => towerOverlap(s, t)) && !towerOverlap(s, policeStationSpec.reserve));
  const allFootprints = [...keptInteriors, ...bigBuildings, policeStationSpec.reserve];
  const city = createCity(scene, layout, R, {
    interiors: allFootprints,
    onProgress: (p) => setProgress(0.25 + p * 0.55, '搭建建筑…'),
  });
  const colliders = city.colliders;
  const policeStation = createPoliceStation(scene, policeStationSpec, colliders);

  // A real runway north of the city. Linked back to the street grid by a taxiway.
  const airfield = createAirfield(scene, layout);

  // --- extended world: giant mountain + a second city and airfield beyond it ---
  setProgress(0.64, '隆起巨山…');
  await frame();
  const mountain = createMountain(scene);
  colliders.push(mountain.collider);

  setProgress(0.66, '建造山后城市…');
  await frame();
  const city2 = createSatelliteCity(scene);
  for (const c of city2.colliders) colliders.push(c);

  // second airfield, sitting north of the satellite city. Its taxiway starts at
  // the satellite city's northern street instead of the main city's.
  const airfield2 = createAirfield(scene, layout, {
    name: 'airfield-2',
    z: WORLD.airfield2.z, x0: WORLD.airfield2.x0, x1: WORLD.airfield2.x1,
    taxiFromX: WORLD.airfield2.x0 - 52, taxiStartZ: WORLD.airfield2.taxiStartZ,
    planeOffset: 80,
  });
  const airfields = [airfield, airfield2];
  // Real point lights around both runways; intensity follows the day/night cycle.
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
  ];
  // All the showpiece buildings carry isTower for the shared lift/prompt logic,
  // but the classic `towers` list must stay the 5 downtown skyscrapers.
  const lifts = interiors.filter((it) => it.isTower);
  const towers = lifts.filter((it) => !it.isLandmark && !it.isFloorLandmark);
  const landmarks = interiors.filter((it) => it.isLandmark);
  const cantonTower = interiors.find((it) => it.isCantonTower) || null;
  const shanghaiTower = interiors.find((it) => it.isShanghaiTower) || null;
  const orientalPearl = interiors.find((it) => it.isOrientalPearl) || null;
  const burjKhalifa = interiors.find((it) => it.isBurjKhalifa) || null;
  // standing-inside test for the player, used for the door prompt and to swap the
  // active collision set
  const insideAny = (p) => interiors.find((it) => it.contains(p, -0.2)) || null;
  const nearDoor = (p, range = 4.5) => interiors.find((it) => {
    const d = Math.hypot(p.x - it.door.x, p.z - it.door.z);
    return d < range && Math.abs(p.z - it.door.z) > 0.2;
  }) || null;
  // nearest sleepable bed inside an apartment, within `range`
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
  // nearest lift call button / roof exit inside a tower, within `range`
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
  // the global collider list currently used by the player, swapped when entering
  const activeColliders = { current: colliders };

  setProgress(0.72, '生成车辆与行人…');
  await frame();

  // ------------------------------------------------------------------ entities
  const input = new Input(renderer.domElement);
  const hud = new HUD(layout);
  // Navigation index + road graph covering both cities, both airfields and the
  // mountain bypass. Built once from the finished world layout.
  const nav = new Navigation({ layout, city2, airfields, WORLD, interiors, policeStation });
  // A floating beacon marks the next turn in the 3D view (the minimap draws the
  // full dashed route). Cheap geometry, hidden whenever navigation is inactive.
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
  // The same route is also painted on the asphalt ahead of the player so the
  // next turn is readable without looking at the minimap.
  const groundRoute = new GroundRoute(scene);
  // Robbery: hold up townsfolk, shop tills and parked cars for cash.
  const robbery = new RobberySystem();
  window.__ROBBERIES__ = robbery.log;
  // Far-off landmarks get a rim marker on the minimap so the mountain / second
  // city are discoverable from downtown (they sit far outside map range).
  hud.landmarks = [
    { x: WORLD.city2.cx, z: WORLD.city2.cz, label: '山后城', color: '#ffd27d' },
    { x: WORLD.mountain.x, z: WORLD.mountain.z, label: '巨山', color: '#b0b8c4' },
    { x: policeStation.cx, z: policeStation.cz, label: '警察局', color: '#6cc4ff' },
  ];
  const cars = [];
  const planes = [];

  // player starts in the middle of a street, in the right-hand lane (heading +Z)
  const startX = spawnPoint.x, startZ = spawnPoint.z;

  // ------------------------------------------------------------------ weapons
  // All weapons are hitscan; the rocket launcher adds an area explosion on impact.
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
  // Inside a building the floor is the interior slab; outside it is street level.
  player.floorY = (x, z) => {
    // On a tower's roof deck the floor is the deck height, not the street.
    if (state.floorY > 0.5) return state.floorY;
    const it = insideAny({ x, z });
    return it ? 0.12 : 0;
  };

  // ---- interior / exterior transitions
  // When the player crosses a doorway the active collider set swaps between the city
  // (must not block the door) and that room's own walls, and the prompt tells them.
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
      // left the tower footprint while up on the deck: drop back to street level
      if (state.floorY > 0.5) { state.floorY = 0; state.floorIndex = 0; }
    }
  }

  // the hero car is parked right next to the player, facing down the street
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
      // car facing +x/-x, parked at the south edge of the north-facing block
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

  const traffic = new Traffic(scene, layout, colliders, cars, 10, { x: startX, z: startZ });
  const npcMgr = new NPCManager(scene, layout, { x: startX, z: startZ });

  // ------------------------------------------------------------------ police
  // Police cars are appended to the shared `cars` list, so headlights, shooting
  // hit-tests and the minimap pick them up without any special casing.
  let police; // declared before state so onRam closures can reference state


  // ------------------------------------------------------------------ state
  const state = {
    mode: 'foot',          // 'foot' | 'driving'
    viewMode: 'third',     // 'third' | 'first' — also used inside cars/planes
    lookOffset: 0,         // head turn while driving in first person
    interior: null,        // currently entered interior, or null when outside
    floorY: 0,             // >0 while standing on a tower's / landmark's observation deck
    floorIndex: 0,         // selected landmark floor (0 = lobby, 1..20 = levels)
    currentCar: null,
    yaw: Math.PI,          // camera orbit yaw (start looking down +Z? -> toward road)
    pitch: 0.28,
    distance: 6.2,
    wanted: 0,
    wantedTimer: 0,
    cash: 250,
    stolenCash: 0,         // un-laundered loot; confiscated when arrested
    time: 18.5,            // hours 0-24
    dayLength: 300,        // seconds per full day
    hp: 100,
    weapon: 0,             // equipped weapon index (see WEAPONS)
    sleeping: false,       // true while the sleep fade is playing
    started: false,
    paused: true,
    lockFailed: false,
    lastPrompt: '',
    fps: 0,
    lastDistrict: '',
    lastDt: 0,
  };
  state.yaw = player.yaw + Math.PI; // camera behind player
  state.pitch = 0.2;

  // One place for "caught": restore health, clear heat and send the player back.
  function arrestPlayer(reason = '被警方逮捕') {
    state.hp = 100;
    state.wanted = 0;
    state.wantedTimer = 0;
    // Ill-gotten gains are confiscated; the starting cash is safe.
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
      state.currentCar.occupied = false;
      state.currentCar.isAI = false;
      state.mode = 'foot';
      state.currentCar = null;
      player.group.visible = true;
    }
    police.clear();
    cops.clear();
    reports.clear();
    state.floorY = 0;
    state.floorIndex = 0;
    state.interior = null;
    player.colliders = colliders;
    hud.toast(`${reason} · 已送回起点${taken > 0 ? ` · 赃款 $${taken} 被没收` : ''}`, 'bad', 3200);
  }

  // Single entry point for all player damage (police bullets, car rams, rockets).
  function damagePlayer(amount, reason = '受伤') {
    if (state.hp <= 0) return;
    state.hp = Math.max(0, state.hp - amount);
    flash();
    hud.toast(reason, 'bad', 1200);
    if (state.hp <= 0) arrestPlayer(reason + '倒地');
  }

  // Sleep in a bed: fade to black, restore health, clear heat and wake at dawn.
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
      // wake up standing beside the bed, next morning
      player.position.set(bed.position.x, player.floorY ? player.floorY(bed.position.x, bed.position.z) : 0, bed.position.z);
      player.velocity.set(0, 0, 0);
      state.time = 8;
      police.clear();
      cops.clear();
      reports.clear();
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
      // knocked around by a police car: shove the player and cost some health
      const target = (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar : player;
      target.velocity.x += nx * speed * 0.55;
      target.velocity.z += nz * speed * 0.55;
      state.hp = Math.max(0, state.hp - 6);
      flash();
      hud.toast('被警车撞击！', 'bad', 1500);
      if (state.hp <= 0) arrestPlayer();
    },
  });

  // Foot police: armed officers that deploy on the wanted level. Their tracers
  // are red; getting hit drains the player's HP shown on the HUD.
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

  // Citizen witnesses: seeing a crime makes them pull out a phone and call the
  // police. Once the call goes through, the wanted level rises and the police
  // are alerted so cars/officers arrive promptly.
  const reports = new ReportSystem(scene, {
    onReport: (pos, severity, witness) => {
      state.wanted = Math.min(5, state.wanted + Math.max(0.5, severity));
      state.wantedTimer = Math.max(state.wantedTimer, 32);
      police.setAlert();
      hud.toast('目击者报警了！警方正在赶来', 'bad', 2400);
    },
    onToast: (msg, kind, ms) => hud.toast(msg, kind, ms),
  });
  function callPolice() {
    if (!state.started) return false;
    const pos = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
      ? state.currentCar.position : player.position;
    if (!reports.callPolice(pos)) return false;
    // A 911 call dispatches units to the caller without making them a suspect.
    if (state.wanted <= 0) {
      police.callout(pos);
      cops.callout(pos);
      police.setAlert();
    }
    return true;
  }
  state.callPolice = callPolice;

  // ------------------------------------------------------------------ aircraft
  // Planes live in the shared `cars` array so they inherit shooting, minimap
  // and headlight handling; traffic only drives its own `vehicles` list.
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

  // ------------------------------------------------------------------ helicopters
  // Rotorcraft share the aircraft arrays/camera/HUD but take off vertically.
  // One sits in a downtown park so it is easy to find on foot; each airfield
  // gets one as well. Pads are visible from the air thanks to the painted H.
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

  // ------------------------------------------------------------------ shooting
  const raycaster = new THREE.Raycaster();
  const tracers = [];
  const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9 });
  const bulletGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 4);
  bulletGeo.rotateX(Math.PI / 2);

  function handleShoot(from, to, weapon = currentWeapon()) {
    window.__SHOTS__ = (window.__SHOTS__ || 0) + 1;
    vmBobKick = weapon.splash ? 1.8 : 1; // heavier recoil for the launcher
    const range = weapon.range || 130;
    const dmg = weapon.damage ?? 34;
    const dir = to.clone().sub(from).normalize();

    // approximate building hit test: walk along the ray against colliders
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

    // nearest target wins; pedestrians, named NPCs and cops all have hp now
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

    let end;
    if (copHit) end = from.clone().addScaledVector(dir, copDist);
    else if (npcHit) end = from.clone().addScaledVector(dir, npcDist);
    else if (pedHit) end = from.clone().addScaledVector(dir, pedDist);
    else if (carHit) end = from.clone().addScaledVector(dir, carDist);
    else end = hitPoint || from.clone().addScaledVector(dir, hitDist);

    // direct-hit damage
    let violent = false;
    if (copHit) {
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
      // Nearby citizens see the shooting and dial 911.
      reports.witness(end, weapon.splash ? 2.2 : (pedHit || npcHit ? 1.6 : 1.1),
        [...traffic.peds, ...npcMgr.list]);
    }

    // rocket launcher: area damage around the impact point
    if (weapon.splash > 0) explodeAt(end, weapon.splash, dmg);

    spawnTracer(from, end, weapon.tracer, weapon.splash ? 3.4 : 1);
    flashLight(from, weapon.splash ? 90 : 40);
  }

  // Area explosion: damages everyone near the blast and pushes cars away.
  function explodeAt(center, radius, damage) {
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
    for (const c of cars) {
      if (!within(c.position)) continue;
      const dx = c.position.x - center.x, dz = c.position.z - center.z;
      const l = Math.hypot(dx, dz) || 1;
      c.velocity.x += (dx / l) * 12;
      c.velocity.z += (dz / l) * 12;
    }
    // shooting yourself with a rocket hurts
    if (within(player.position)) damagePlayer(28, '被自己的火箭炸伤');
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
    // impact sparks
    const sp = new THREE.Mesh(new THREE.SphereGeometry(0.12 * thick, 6, 5), tracerMat.clone());
    sp.material.color.setHex(color);
    sp.position.copy(b);
    scene.add(sp);
    tracers.push({ mesh: sp, life: 0.12, grow: true });
  }

  // Expanding fireball for the rocket launcher.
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

  // ------------------------------------------------------------------ first-person viewmodel
  // Built in a local frame pointing down -Z from the eye; the group is parented to
  // the camera so it inherits the view transform automatically.
  const viewmodel = new THREE.Group();
  viewmodel.visible = false;
  // Authored at ~1 unit = 10 cm; scaled to sit as a compact sidearm in the corner.
  viewmodel.scale.setScalar(0.85);
  camera.add(viewmodel);
  // Inner rigid body keeps the authored barrel aim toward the crosshair; the outer
  // group only carries walk bob / recoil, so the weapon follows the camera rigidly
  // without lag or drift off the centre sight.
  const vmGunRig = new THREE.Group();
  vmGunRig.rotation.set(0.03, -0.2, 0.03);
  viewmodel.add(vmGunRig);
  scene.add(camera); // camera must be in the graph for children to render
  const vmWeaponGroups = []; // one rig per weapon, only the equipped one is visible
  {
    // Self-lit so the weapon reads clearly in any lighting (day, dusk, night).
    const vmGun = new THREE.MeshStandardMaterial({ color: 0x34383f, emissive: 0x1e232b, emissiveIntensity: 1, metalness: 0.35, roughness: 0.45 });
    const vmGunHi = new THREE.MeshStandardMaterial({ color: 0x5e6672, emissive: 0x3a4049, emissiveIntensity: 1, metalness: 0.5, roughness: 0.3 });
    const vmGlove = new THREE.MeshStandardMaterial({ color: 0x2c8098, emissive: 0x123842, emissiveIntensity: 1, roughness: 0.8 });
    const vmSkin = new THREE.MeshStandardMaterial({ color: 0xc98d63, emissive: 0x3a2415, emissiveIntensity: 1, roughness: 0.85 });
    const vmOlive = new THREE.MeshStandardMaterial({ color: 0x4a5039, emissive: 0x1a1e12, emissiveIntensity: 1, metalness: 0.3, roughness: 0.7 });
    const vmRust = new THREE.MeshStandardMaterial({ color: 0x6b4230, emissive: 0x2a160c, emissiveIntensity: 1, metalness: 0.5, roughness: 0.5 });

    const AX = 0.165; // lateral offset of the whole weapon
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

    // 1) PISTOL — compact sidearm (original model)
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
    // 2) RIFLE — long barrel, magazine, stock, foregrip
    {
      const bx = mkGroup();
      bx(0.13, 0.16, 1.35, vmGunHi, AX, -0.28, -1.85); // upper receiver
      bx(0.12, 0.11, 1.05, vmGun, AX, -0.40, -1.70);   // lower
      bx(0.07, 0.07, 0.85, vmGun, AX, -0.28, -2.65);   // long barrel
      bx(0.10, 0.10, 0.14, vmGunHi, AX, -0.28, -3.02); // muzzle brake
      bx(0.035, 0.07, 0.05, vmGunHi, AX, -0.15, -2.85); // front sight
      bx(0.16, 0.05, 0.30, vmGunHi, AX, -0.14, -1.35); // carry rail
      bx(0.11, 0.34, 0.16, vmGun, AX, -0.62, -1.45, 0.20); // angled magazine
      bx(0.14, 0.30, 0.42, vmGun, AX, -0.46, -0.72);   // stock
      bx(0.10, 0.24, 0.14, vmGun, AX, -0.60, -1.10, 0.18); // grip
      bx(0.06, 0.16, 0.06, vmGunHi, AX, -0.50, -2.10); // foregrip
      hands(bx);
    }
    // 3) ROCKET LAUNCHER — fat tube over the shoulder with a grip and sight
    {
      const bx = mkGroup();
      bx(0.30, 0.30, 2.10, vmRust, AX, -0.20, -2.30);  // main tube
      bx(0.34, 0.34, 0.16, vmGunHi, AX, -0.20, -3.30); // muzzle ring
      bx(0.32, 0.32, 0.14, vmGunHi, AX, -0.20, -1.28); // rear ring
      bx(0.16, 0.10, 0.30, vmGun, AX, -0.42, -2.05);   // trigger housing
      bx(0.12, 0.36, 0.16, vmGun, AX, -0.58, -2.00, 0.20); // vertical grip
      bx(0.06, 0.14, 0.06, vmGunHi, AX, 0.02, -1.55);  // iron sight
      bx(0.22, 0.06, 0.40, vmGunHi, AX, -0.06, -2.45); // top rail
      bx(0.20, 0.30, 0.20, vmGlove, AX, -0.52, -2.00, 0.20);
      bx(0.18, 0.26, 0.20, vmSkin, AX, -0.62, -1.98, 0.20);
    }
  }
  // muzzle marker in camera space, used for tracer origins in first person
  const fpMuzzle = new THREE.Object3D();
  fpMuzzle.position.set(0.165, -0.31, -1.9);
  vmGunRig.add(fpMuzzle);
  function applyViewmodelWeapon() {
    for (let i = 0; i < vmWeaponGroups.length; i++) vmWeaponGroups[i].visible = (i === state.weapon);
    // Scale the whole rig down for the compact pistol, up for heavier weapons.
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
    // Weapon is parented to the main camera, so all motion here is camera-local.
    viewmodel.position.set(bobX, bobY - vmBobKick * 0.02, vmBobKick * 0.04);
    viewmodel.rotation.set(0, 0, vmBobKick * 0.1);
  }
  function hideViewmodel() { viewmodel.visible = false; }

  // ------------------------------------------------------------------ HUD wiring
  function updateHUD(dt) {
    const flying = state.mode === 'flying';
    const vehicle = (state.mode === 'driving' || flying) ? state.currentCar : null;
    const kmh = vehicle ? vehicle.getSpeedKmh() : 0;
    el('speedVal').innerHTML = `${Math.round(kmh)}<span>KM/H</span>`;
    const maxKmh = flying ? (state.currentCar.isHelicopter ? 240 : 340) : 170;
    el('speedBarFill').style.width = `${Math.min(100, (kmh / maxKmh) * 100)}%`;
    el('gear').textContent = vehicle ? vehicle.gear : 'N';
    el('vehLabel').textContent = flying ? state.currentCar.name : 'VOLT GT';
    el('altVal').textContent = flying ? `ALT ${Math.round(state.currentCar.altitude)} M` : '';
    el('speedo').classList.toggle('show', !!vehicle);
    document.body.classList.toggle('flying', flying);

    for (let i = 0; i < 5; i++) {
      const s = document.querySelectorAll('.star')[i];
      s.classList.toggle('on', i < Math.round(state.wanted));
    }
    el('cashVal').textContent = state.cash.toLocaleString('en-US');

    // player health — police gunfire drains this
    const hpPct = Math.max(0, Math.min(100, state.hp));
    el('healthBarFill').style.width = `${hpPct}%`;
    el('healthBarFill').style.background = hpPct > 50
      ? 'linear-gradient(90deg,#3dff88,#7dffb0)'
      : hpPct > 25 ? '#ffd24d' : '#ff3b54';
    el('healthVal').textContent = Math.round(hpPct);

    // equipped weapon
    const w = currentWeapon();
    el('weaponName').textContent = w.name;
    el('weaponIcon').textContent = w.splash ? '✦' : w.id === 'rifle' ? '▬' : '▰';
    el('weaponHud').classList.toggle('show', state.mode === 'foot');

    // clock
    const h = Math.floor(state.time);
    const m = Math.floor((state.time - h) * 60);
    el('clock').textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} · 第一天`;

    // district name based on position
    const pos = (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar.position : player.position;
    const name = districtName(pos, layout);
    if (name !== state.lastDistrict) {
      state.lastDistrict = name;
      el('district').textContent = name;
    }

    // Crosshair: in first person it is the actual aim point, so always show it.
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

  // ------------------------------------------------------------------ landmark floor selector
  // 888 m landmarks can stop at any of their 20 floors. The panel mirrors the
  // navigation search UI; picking a floor teleports the player to that level's
  // observation platform while `state.floorY` tracks the standing height.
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
      } catch (_) { /* ignore */ }
    }
  }
  state.openFloorPanel = openFloorPanel;
  state.closeFloorPanel = closeFloorPanel;
  state.goToFloor = goToFloor;

  // ------------------------------------------------------------------ enter/exit
  // Ride a downtown tower's lift between the ground-floor lobby and the roof
  // observation deck. The 888 m landmarks instead open the floor selector.
  function rideElevator(tower) {
    if (!tower || !tower.isTower) return;
    if (tower.isLandmark || tower.isFloorLandmark) { openFloorPanel(tower); return; }
    if (state.floorY > 0.5) {
      // going down to the lobby
      state.floorY = 0;
      player.position.set(tower.elevator.x, 0.12, tower.elevator.z + 1.2);
      player.velocity.set(0, 0, 0);
      state.interior = tower;
      player.colliders = tower.solids;
      hud.toast(`回到 ${tower.name} 大堂`);
    } else {
      // going up to the observation deck
      state.floorY = tower.deckY;
      player.position.set(tower.roofSpot.x, tower.deckY, tower.roofSpot.z + 1.6);
      player.velocity.set(0, 0, 0);
      state.interior = tower;
      player.colliders = tower.solids;
      hud.toast(`抵达 ${tower.name} 观景台 · ${Math.round(tower.deckY)} 米`, 'gold', 2600);
    }
  }

  function tryToggleVehicle() {
    if (state.mode === 'flying') {
      const plane = state.currentCar;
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
    // aircraft first: the runway is a fair walk from the city centre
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
    // find nearest enterable car (police cars are off-limits while pursuing)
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
  // Robbery: hold up the nearest eligible target on foot (R key / touch button).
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

    // Cash + heat. Cash is tracked as "stolen" so an arrest confiscates it.
    if (result.amount > 0) {
      state.cash += result.amount;
      state.stolenCash += result.amount;
    }
    state.wanted = Math.min(5, state.wanted + result.wanted);
    state.wantedTimer = Math.max(state.wantedTimer, result.timer);
    flash();
    // Passers-by see the hold-up and report it too.
    reports.witness(player.position, result.type === 'shop' ? 2.0 : 1.2,
      [...traffic.peds, ...npcMgr.list]);

    const who = result.type === 'shop' ? '便利店' : (result.name || result.label);
    if (result.type === 'car') {
      // Carjack: enter the vehicle directly, like the F key would.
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

  const _v = new THREE.Vector3();

  // ------------------------------------------------------------------ input events
  function toggleView() {
    if (state.mode === 'flying') {
      state.viewMode = state.viewMode === 'first' ? 'third' : 'first';
      hud.toast(state.viewMode === 'first' ? '座舱视角' : '追尾视角');
      return;
    }
    if (state.mode === 'driving') {
      // Car cockpit: the driver looks along the car's own heading, and the
      // windshield HUD turns on so the route stays readable while steering.
      const toFirst = state.viewMode !== 'first';
      state.viewMode = toFirst ? 'first' : 'third';
      state.lookOffset = 0;
      state.pitch = 0;
      if (toFirst) {
        state.yaw = state.currentCar.yaw + Math.PI; // guidance forward = car forward
        state.hudNav = true;
      }
      hud.toast(toFirst ? '车头第一人称 · 抬头导航已开启' : '追尾视角');
      return;
    }
    // Minecraft F5 式循环：背后第三人称 → 第一人称 → 正面第三人称
    const order = ['third', 'first', 'front'];
    const prev = state.viewMode;
    state.viewMode = order[(order.indexOf(prev) + 1) % order.length];
    // pitch is stored with ONE convention everywhere now: positive = look down.
    // The first-person branch used to negate it, which made the camera snap to the
    // opposite vertical aim on every switch. Just clamp to the new mode's range so
    // the player keeps looking where they were looking.
    const first = state.viewMode === 'first';
    const max = first ? 1.35 : 1.05;
    const min = first ? -1.35 : -0.42;
    state.pitch = THREE.MathUtils.clamp(state.pitch, min, max);
    hud.toast(state.viewMode === 'first' ? '第一人称'
      : state.viewMode === 'front' ? '第三人称 · 正面' : '第三人称 · 背后');
  }
  window.addEventListener('keydown', (e) => {
    // Landmark floor selector: number keys jump to a floor, Esc closes.
    if (state.floorOpen) {
      e.stopPropagation();
      if (e.code === 'Escape') { e.preventDefault(); closeFloorPanel(); return; }
      const digit = /^Digit([0-9])$/.exec(e.code) || /^Numpad([0-9])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        const d = Number(digit[1]);
        goToFloor(d === 0 ? 10 : d); // 0 = 10th floor
        return;
      }
      return;
    }
    // While a text field has focus, typing must not drive the character.
    if (state.chatOpen || state.navOpen) return;
    if (e.code === 'KeyN') { openNav(); return; }
    if (e.code === 'Escape' && nav.active) { cancelNav(); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { openChat(); return; }
    if (e.code === 'KeyF') { if (state.started) tryToggleVehicle(); }
    if (e.code === 'KeyH') { el('help').classList.toggle('show'); }
    if (e.code === 'KeyV') { if (state.started) toggleView(); }
    if (e.code === 'KeyG') { if (state.started) toggleHudNav(); }
    if (e.code === 'KeyR') { if (state.started) doRobbery(); }
    if (e.code === 'KeyB') { if (state.started) callPolice(); }
    // weapon selection (works on foot)
    if (e.code === 'Digit1') selectWeapon(0);
    if (e.code === 'Digit2') selectWeapon(1);
    if (e.code === 'Digit3') selectWeapon(2);
    if (e.code === 'KeyT') {
      state.time = state.time > 6 && state.time < 19 ? 23.0 : 12.0;
      hud.toast(state.time > 19 ? '夜晚降临' : '白天');
    }
    if (e.code === 'Escape') { document.exitPointerLock && document.exitPointerLock(); }
  });
  // exposed for automated tests / on-screen buttons
  state.toggleVehicle = () => tryToggleVehicle();
  state.toggleView = toggleView;
  state.cycleWeapon = () => selectWeapon(state.weapon + 1);

  // ------------------------------------------------------------------ touch
  // Detect phones/tablets once; `?touch=1` forces it on for desktop testing.
  const touchEnabled = isTouchDevice() || new URLSearchParams(location.search).get('touch') === '1';
  const touch = new TouchControls({ input, state, canvas: renderer.domElement, dom: {}, enabled: touchEnabled });

  // ------------------------------------------------------------------ network
  // One room per server. `net.update()` is called every frame even while paused
  // so remote avatars keep moving smoothly when a local player releases the mouse.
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
    // the browser needs focus for typing; desktop pointer lock has to go
    if (!touch.enabled && document.pointerLockElement) document.exitPointerLock();
  }

  function closeChat(relock = true) {
    if (!state.chatOpen) return;
    state.chatOpen = false;
    chatInput.value = '';
    chatInput.blur();
    input.down.clear(); // avoid keys stuck from typing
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
      e.stopPropagation(); // keep the global WASD/F/V handlers out of the text field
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
        // flying peers are shown as vehicles; their altitude rides on `y`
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

  // ------------------------------------------------------------------ navigation UI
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
      // Headless/unfocused documents reject pointer lock; navigation must still work.
      try {
        const lockReq = renderer.domElement.requestPointerLock();
        if (lockReq && typeof lockReq.catch === 'function') lockReq.catch(() => {});
      } catch (_) { /* ignore */ }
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

  // mouse orbit. pitch convention everywhere: positive = look DOWN.
  // In first person the view rotation uses -pitch (camera looks along -Z at pitch 0),
  // in third person a larger pitch raises the orbit camera, so the raw sign is the
  // same for both — only their mapping to screen differs.
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== renderer.domElement) return;
    state.yaw -= e.movementX * 0.0026;
    const firstPerson = state.viewMode === 'first' && state.mode === 'foot';
    const carCockpit = state.viewMode === 'first' && state.mode === 'driving';
    if (carCockpit) {
      // In the driver's seat the wheel controls heading; the mouse only turns
      // your head, so guidance (which uses state.yaw) stays aligned to the car.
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
  // scroll wheel cycles weapons (only while locked in, on foot)
  renderer.domElement.addEventListener('wheel', (e) => {
    if (!state.started || state.mode !== 'foot' || document.pointerLockElement !== renderer.domElement) return;
    e.preventDefault();
    selectWeapon(state.weapon + (e.deltaY > 0 ? 1 : -1));
  }, { passive: false });
  document.addEventListener('pointerlockchange', () => {
    // Navigation/search panels intentionally release the lock for typing; that
    // must not pause the world or pop the help screen behind the panel.
    if (touchEnabled || state.navOpen || state.chatOpen) return;
    const locked = document.pointerLockElement === renderer.domElement;
    // Only a *lost* lock pauses the game. The initial state is "not locked", which
    // must not freeze the world while the player is still reading the help screen.
    state.hasLockStarted = state.hasLockStarted || locked;
    state.paused = state.hasLockStarted && !locked;
    if (state.hasLockStarted && !locked) {
      el('help').classList.add('show');
    } else if (locked) {
      el('help').classList.remove('show');
    }
  });

  // HUD hint when clicking
  hud.toast(touch.enabled ? '用左侧摇杆移动 · 右侧拖动视角' : '点击画面锁定鼠标开始游玩', 'gold', 4200);

  // ------------------------------------------------------------------ day/night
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

    // sun position arc + keep the shadow frustum centred on the player
    const target = (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar.position : player.position;
    const angle = ((state.time - 6) / 12) * Math.PI; // 6h -> 0, 18h -> PI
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

    // building windows glow at night (near set brightness, far set dimmer but lit)
    const isNight = nightF > 0.5;
    const nightAmt = nightF + duskF * 0.55;
    scene.traverse((o) => {
      if (o.isInstancedMesh && o.material && o.material.userData.window) {
        o.material.emissiveIntensity = isNight ? 1.25 : 0.06;
      }
    });
    for (const c of cars) c.setHeadlights(isNight || duskF > 0.4);

    // floodlights around both airfields: faint in daylight, bright at night
    for (const l of airfieldLights) {
      l.intensity = (l.userData.day || 0) + nightAmt * (l.userData.night || 0);
    }

    // one warm point light at the player/vehicle so the hero object is never a
    // black silhouette at night, and a soft cool ambient for depth
    heroLight.position.set(target.x, 6, target.z);
    heroLight.intensity = nightAmt * 85;
    hemi.position.set(0, 60, 0);

    // headlight glare fades out for distant cars (the additive cones are otherwise
    // bright white blobs at range)
    for (const c of cars) {
      const dx = c.position.x - target.x, dz = c.position.z - target.z;
      const dist = Math.hypot(dx, dz);
      const near = THREE.MathUtils.clamp(1 - (dist - 22) / 70, 0.06, 1);
      for (const cone of c.headlightCones) {
        if (cone.material.opacity > 0) cone.material.opacity = 0.032 * near;
      }
    }
  }

  // ------------------------------------------------------- dynamic light budget
  // Every visible PointLight is compiled into every lit material's shader. With
  // two airports, three helicopters, police cars and the station there can be
  // 19-25 of them, which is the main cause of sudden stutter. Keep only the
  // nearest few enabled; the emissive lamp meshes stay visible regardless.
  let lightCap = lowSpec ? 2 : 8;
  let qualityLevel = lowSpec ? 2 : 0;
  const _lightPos = new THREE.Vector3();
  let lightCullT = 0;
  let shadowRefreshT = 0;
  const lightCandidates = [];

  function cullPointLights() {
    lightCandidates.length = 0;
    scene.traverse((o) => {
      if (!o.isPointLight) return;
      o.getWorldPosition(_lightPos);
      const d = _lightPos.distanceTo(camera.position);
      const range = Math.max(12, o.distance || 30);
      if (o.intensity <= 0.001 || d > Math.max(range * 2.5, 140)) {
        o.visible = false;
        return;
      }
      lightCandidates.push({ light: o, score: d / range });
    });
    lightCandidates.sort((a, b) => a.score - b.score);
    for (let i = 0; i < lightCandidates.length; i++) {
      lightCandidates[i].light.visible = i < lightCap;
    }
    state.activePointLights = Math.min(lightCap, lightCandidates.length);
  }

  // Three quality tiers: 0 full, 1 balanced, 2 fast. The loop watches measured
  // FPS and steps down when the machine struggles, then steps back up when it
  // recovers. Software renderers start at 2 and never try shadows.
  function applyQuality(level) {
    qualityLevel = THREE.MathUtils.clamp(level, 0, 2);
    const dprCap = qualityLevel === 0 ? 1.5 : qualityLevel === 1 ? 1.25 : 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = !lowSpec && qualityLevel < 2;
    lightCap = qualityLevel === 0 ? 8 : qualityLevel === 1 ? 5 : 2;
    state.quality = qualityLevel;
    state.lightCap = lightCap;
    cullPointLights();
  }

  // ------------------------------------------------------------------ main loop
  const _camTmp = new THREE.Vector3();
  const _fwdCam = new THREE.Vector3();
  const _upCam = new THREE.Vector3();
  const _lookCam = new THREE.Vector3();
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

  // auto start once loaded, wait for first click to lock the pointer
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

  // On software renderers, cull distant city chunks by player distance each frame.
  // Each chunk's bounding sphere centre gives its world position; hide the ones far
  // beyond the (already reduced) draw distance. Real GPUs skip this path entirely.
  const cityChunks = [];
  if (lowSpec) scene.traverse((o) => { if (o.isInstancedMesh && o.userData.isChunk) {
    const c = o.boundingSphere ? o.boundingSphere.center : null;
    cityChunks.push({ mesh: o, x: c ? c.x : 0, z: c ? c.z : 0 });
  } });
  let chunkTick = 0;
  let frameCount = 0;
  let fpsWindowStart = performance.now();
  let fpsWindowFrames = 0;
  let lowFpsWindows = 0;
  let highFpsWindows = 0;

  function loop() {
    requestAnimationFrame(loop);
    // Widen the draw distance in flight so the mountain / second airfield stay
    // visible from the air; on the ground keep it tight for performance.
    const wantFar = state.mode === 'flying' ? CAM_FAR_FLY : CAM_FAR_GROUND;
    if (camera.far !== wantFar) { camera.far = wantFar; camera.updateProjectionMatrix(); }
    // Keep the sky dome centred on the camera — the world is large enough that
    // flying to the far airfield would otherwise push the camera outside it.
    sky.position.copy(camera.position);
    // Software-renderer distance culling (throttled to every ~6 frames).
    if (cityChunks.length && (chunkTick++ % 6) === 0) {
      // Follow the active vehicle when driving/flying, not the hidden player avatar.
      const focus = (state.mode === 'driving' || state.mode === 'flying') && state.currentCar
        ? state.currentCar.position : player.position;
      const px = focus.x, pz = focus.z;
      const radius = wantFar + 120;
      for (const ch of cityChunks) {
        const dx = ch.x - px, dz = ch.z - pz;
        ch.mesh.visible = (dx * dx + dz * dz) < radius * radius;
      }
    }
    // Cap per-frame dt for stability, but do not let a slow frame starve the
    // simulation: a 20 fps frame still advances the full 50 ms (real-time speed).
    const rawDt = Math.min(clock.getDelta(), 0.1);
    state.lastDt = rawDt;
    state.fps = state.fps ? state.fps * 0.9 + (1 / Math.max(rawDt, 0.0001)) * 0.1 : 1 / Math.max(rawDt, 0.0001);

    // Measure real wall-clock FPS (rawDt is capped and cannot be used here).
    // Two slow windows step quality down; four healthy windows step it back up.
    fpsWindowFrames++;
    const nowMs = performance.now();
    const windowMs = nowMs - fpsWindowStart;
    if (windowMs >= 2000) {
      const measured = fpsWindowFrames * 1000 / windowMs;
      state.measuredFps = Math.round(measured);
      if (!document.hidden && measured < 42 && qualityLevel < 2) {
        lowFpsWindows++; highFpsWindows = 0;
        if (lowFpsWindows >= 2) { applyQuality(qualityLevel + 1); lowFpsWindows = 0; }
      } else if (!document.hidden && measured > 57 && qualityLevel > 0) {
        highFpsWindows++; lowFpsWindows = 0;
        if (highFpsWindows >= 4) { applyQuality(qualityLevel - 1); highFpsWindows = 0; }
      } else {
        lowFpsWindows = 0; highFpsWindows = 0;
      }
      fpsWindowStart = nowMs; fpsWindowFrames = 0;
    }

    const paused = (state.paused && state.started) || state.navOpen;
    const dt = paused ? 0 : rawDt;
    net.update(rawDt); // network keeps running even when locally paused

    if (dt > 0) {
      // time of day
      state.time = (state.time + (dt / state.dayLength) * 24) % 24;
      updateSky();

      if (state.mode === 'foot') {
        if (!state.sleeping) player.update(dt, state.yaw, state.viewMode === 'first');
        // swap to the room's own walls once the player is through the doorway
        syncInteriorState();
        // car collisions push the player out
        for (const c of cars) {
          if (c.isPlane && !c.onGround) continue;
          Car.pushPlayerOut(c, player);
        }
      } else if (state.mode === 'flying') {
        const plane = state.currentCar;
        player.position.set(plane.position.x, 0, plane.position.z);
        player.yaw = plane.yaw;
      } else {
        const car = state.currentCar;
        car.update(dt, input, state.yaw);
        // Cockpit view: keep the guidance yaw tied to the car's real heading
        // (nav.update treats screen-forward as -state.yaw).
        if (state.viewMode === 'first') state.yaw = car.yaw + Math.PI;
        // player follows the car (hidden)
        player.position.set(car.position.x, 0, car.position.z);
        player.yaw = car.yaw;
        for (const c of cars) {
          if (c === car || (c.isPlane && !c.onGround)) continue;
          Car.pushPlayerOut(c, player);
        }
      }
      // aircraft simulate themselves (only the occupied one reads real input)
      for (const p of planes) {
        p.update(dt, (state.mode === 'flying' && state.currentCar === p) ? input : DUMMY_INPUT, state.yaw);
      }

      // traffic
      traffic.update(dt, player.position, state.mode === 'driving' ? state.currentCar : null);
      npcMgr.update(dt, player.position);
      reports.update(dt);

      // interact: lift / sleeping in a bed take priority over NPC conversation
      if (state.mode === 'foot' && input.pressed('KeyE') && !state.sleeping) {
        const lift = nearElevator(player.position, 3.2);
        const nb = nearBed(player.position, 2.6);
        if (lift && state.interior && state.interior.isTower) {
          rideElevator(lift);
        } else if (nb && state.floorY <= 0.5) {
          sleepInBed(nb.bed);
        } else {
          const npc = npcMgr.nearest(player.position, 4.5);
          if (npc) {
            const t = npc.talk();
            hud.toast(`${t.name}（${t.role}）：${t.line}`, 'gold');
          }
        }
      }

      // wanted decay — if the player keeps out of trouble the heat (and the
      // police presence) eventually fades away.
      if (state.wanted > 0) {
        state.wantedTimer -= dt;
        if (state.wantedTimer <= 0) state.wanted = Math.max(0, state.wanted - dt * 0.12);
      }

      // police pursuit (target is the player on foot or their car)
      const perpPos = (state.mode === 'driving' || state.mode === 'flying') ? state.currentCar.position : player.position;
      police.update(dt, perpPos, state.wanted);
      cops.update(dt, perpPos, state.wanted);

      // tracers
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

      // ---- camera
      const fp = state.viewMode === 'first' && state.mode === 'foot';
      const cockpit = state.viewMode === 'first' && state.mode === 'driving';
      if (state.mode === 'flying') {
        hideViewmodel();
        const plane = state.currentCar;
        if (state.viewMode === 'first') {
          // cockpit: sit in the seat and inherit the airframe's full attitude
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
          camera.rotateZ(-plane.roll * 0.28); // a little of the bank comes through
        }
      } else if (fp) {
        // First person: eye-level camera driven directly by the SAME yaw as the
        // chase rig. The chase camera sits at +sin/+cos(yaw) and looks back toward
        // the player, i.e. along (-sin(yaw), -cos(yaw)); a three.js camera looks
        // along -Z at yaw 0, so its Euler yaw must be exactly state.yaw. Using
        // state.yaw + PI here pointed the view 180 degrees backwards, so W walked
        // away from where you were looking.
        const lookYaw = state.yaw;
        const eye = new THREE.Vector3(player.position.x, player.position.y + player.eye, player.position.z);
        // subtle head bob while walking / running
        const spd = Math.hypot(player.velocity.x, player.velocity.z);
        const bobAmt = player.onGround ? Math.min(spd / 8, 1) : 0;
        const bobY = Math.sin(player.walkPhase * 2) * 0.035 * bobAmt;
        const bobX = Math.cos(player.walkPhase) * 0.025 * bobAmt;
        // slight roll + dip while sprinting for a sense of speed
        const roll = Math.cos(player.walkPhase) * 0.012 * bobAmt;
        camera.position.copy(eye);
        camera.position.y += bobY;
        // lateral bob along the camera's right vector (cos(yaw), -sin(yaw))
        camera.position.x += Math.cos(lookYaw) * bobX;
        camera.position.z -= Math.sin(lookYaw) * bobX;
        // pitch convention is "positive = look down"; a camera rotated by +pitch
        // about X looks UP, so negate it. This makes FP match third-person pitch.
        camera.rotation.set(-state.pitch, lookYaw, roll, 'YXZ');
        updateViewmodel(dt, spd);
      } else if (cockpit) {
        hideViewmodel();
        const car = state.currentCar;
        // Nose cam: mount the camera on the FRONT of the car (+Z is forward).
        // Only the viewing position changes — steering/throttle still drive the
        // car exactly as in third person, and the heading logic below is intact.
        const noseX = 0, noseY = 1.12, noseZ = 2.45;
        const cy = Math.cos(car.yaw), sy = Math.sin(car.yaw);
        camera.position.set(
          car.position.x + noseX * cy + noseZ * sy,
          noseY,
          car.position.z - noseX * sy + noseZ * cy
        );
        // A three.js camera looks along -Z at yaw 0; state.yaw is car.yaw + PI
        // (the same convention nav.update uses), so the camera faces FORWARD
        // out of the nose. lookOffset only turns the head, never steers.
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
        // Chase-cam: a fixed, fairly flat elevation so the road ahead stays visible
        // (using the mouse-look pitch here made the camera stare down at the car).
        const pitch = state.mode === 'driving' ? 0.17 : state.pitch;
        const camY = state.mode === 'driving' ? 2.0 : 1.5;

        const cx = focusPos.x + side * Math.sin(state.yaw) * Math.cos(pitch) * state.distance;
        const cz = focusPos.z + side * Math.cos(state.yaw) * Math.cos(pitch) * state.distance;
        const cy = focusPos.y + camY + Math.sin(pitch) * state.distance;

        // camera collision against buildings: shorten distance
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
        // While driving, stay above the car roof (2.3 m) so a clipped wall camera can
        // never end up inside the vehicle; while on foot only keep a 0.8 m floor.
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
        // slight look-ahead in the camera direction
        if (state.mode === 'foot') lookAt.y += Math.sin(state.pitch) * -2.2;
        camera.lookAt(lookAt);
      }

      // prompt
      if (state.mode === 'flying') {
        const p = state.currentCar;
        const controls = p.isHelicopter
          ? `<kbd>W</kbd> 拉总距 <kbd>S</kbd> 压总距 <kbd>↑↓</kbd> 前后飞 <kbd>A/D</kbd> 左右平移 <kbd>←→</kbd> 转向 <kbd>V</kbd> 座舱`
          : `<kbd>W</kbd> 油门 <kbd>S</kbd> 收油 <kbd>↑</kbd> 抬轮 <kbd>↓</kbd> 压头 <kbd>A/D</kbd> 滚转 <kbd>空格</kbd> 刹车 <kbd>V</kbd> 座舱`;
        setPrompt(`${controls}${p.onGround ? '' : ` · ALT ${Math.round(p.altitude)}M`}<br><kbd>F</kbd> ${p.onGround ? '下机' : '落地后才能下机'}`);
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
        if (lift && state.interior && state.interior.isTower) {
          if (state.interior.isLandmark || state.interior.isFloorLandmark) {
            setPrompt(`<kbd>E</kbd> 选择楼层（1–20F）· ${state.interior.name}${state.floorY > 0.5 ? ` · 当前 ${state.floorIndex}F` : ''}`);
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
          if (near && rt && rt.type === 'car') {
            setPrompt(near.isPlane ? `<kbd>F</kbd> 登机 · ${near.name}` : '<kbd>F</kbd> 上车 · <kbd>R</kbd> 劫车');
          } else {
            setPrompt(near ? (near.isPlane ? `<kbd>F</kbd> 登机 · ${near.name}` : '<kbd>F</kbd> 上车') : '');
          }
        }
      }

      // Navigation: keep the top bar, the road beacon and the minimap in sync.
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
          // Windshield-style head-up display: same guidance, bigger and higher
          // so it stays readable from the driver's seat.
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
            // Paint the upcoming road segment; hidden in flight where the
            // route is far below the aircraft.
            if (state.mode === 'flying') groundRoute.hide();
            else groundRoute.update(navPos(), nav.route);
          } else {
            navMarker.visible = false;
            groundRoute.hide();
          }
        }
      }

      updateHUD(dt);

      // Clear one-shot input flags only AFTER every system above had a chance to
      // read them; otherwise a tap (jump, enter/exit) is erased before it is seen.
      input.beginFrame();
    }

    // Refresh the light budget and shadow map on a coarse timer rather than
    // every frame; both are expensive and neither needs 60 Hz updates.
    lightCullT -= rawDt;
    if (lightCullT <= 0) { cullPointLights(); lightCullT = 0.2; }
    if (!lowSpec && renderer.shadowMap.enabled) {
      shadowRefreshT -= rawDt;
      if (shadowRefreshT <= 0) { renderer.shadowMap.needsUpdate = true; shadowRefreshT = 0.2; }
    }

    // Software renderer: rendering the 3x city every rAF is prohibitively slow,
    // which starves the game logic in automated tests. Skip most render frames;
    // the canvas keeps the last drawn image, so screenshots still work. Real GPUs
    // (non-lowSpec) always render every frame.
    if (!lowSpec || (frameCount++ % 12) === 0) renderer.render(scene, camera);
  }

  // resize
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  makeWindowsGlow(city);
  updateSky();
  applyQuality(qualityLevel);
  loop();

  // small debug hook for automated testing
  window.__GAME__ = { state, player, cars, planes, helicopters, helipads, airfield, airfields, airfield2, mountain, city2, WORLD, traffic, npcMgr, police, policeStation, policeStationSpec, cops, net, interiors, colliders, insideAny, nearDoor, nearBed, sleepInBed, WEAPONS, selectWeapon, currentWeapon, explodeAt, renderer, scene, camera, input, touch, hud, viewmodel, vmWeaponGroups, vmRig, vmCamera, vmScene, city, layout,
    nav, navMarker, groundRoute, openNav, closeNav, startNav, cancelNav, toggleHudNav,
    robbery, doRobbery, arrestPlayer, damagePlayer, reports, callPolice,
    cullPointLights, applyQuality,
    towers, towerSpecs, rideElevator, nearElevator, syncInteriorState,
    landmarks, landmarkSpecs, goToFloor, openFloorPanel, closeFloorPanel,
    cantonTower, cantonSpecs, cantonRadiusAt,
    shanghaiTower, shanghaiSpecs, shanghaiRadiusAt,
    orientalPearl, pearlSpecs, pearlRadiusAt,
    burjKhalifa, burjSpecs, burjWingAt,
    findRobTarget: (r = 4.5) => robbery.findTarget({ pos: player.position, interior: state.interior, npcMgr, traffic, cars, state }) };
  window.__DBG__ = { down: () => [...input.down].join('|') };
}

// mark instanced window materials so the sky code can find them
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
  shop: '便利店', garage: '车库', office: '办公楼', apartment: '公寓', tower: '大厦', landmark: '中心大厦', cantontower: '广州塔', shanghai: '上海中心大厦', orientalpearl: '东方明珠', burjkhalifa: '哈里发塔',
};
function districtName(pos, layout) {
  const gx = Math.floor((pos.x + layout.half) / (layout.total / 3));
  const gz = Math.floor((pos.z + layout.half) / (layout.total / 3));
  const idx = Math.abs(gx * 3 + gz) % DISTRICTS.length;
  return DISTRICTS[idx];
}




































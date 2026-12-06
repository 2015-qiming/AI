// 导航：地点搜索 + 路图寻路 + 逐转弯指引。
// 纯数据模块（不依赖 three.js），让寻路轻量且易于测试。
// 路图映射的是「可驾车」世界：27×27 主网格、北门
// 滑行道、巨山两侧的绕行道、卫星城网格和
// 第二机场滑行道。每条边都沿开放道路 / 空地。

const keyOf = (x, z) => `${x.toFixed(1)},${z.toFixed(1)}`;
const dist2D = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

const ICONS = {
  landmark: '★', airport: '✈', mountain: '▲', city: '▦',
  building: '⌂', junction: '◇', coord: '◎', police: '警', metro: '地', river: '≈', military: '军',
  rocket: '火',
};
const KIND_NAMES = { shop: '便利店', garage: '车库', office: '办公楼', apartment: '公寓', tower: '大厦', landmark: '中心大厦', cantontower: '广州塔', shanghai: '上海中心大厦', orientalpearl: '东方明珠', burjkhalifa: '哈里发塔', tokyoskytree: '东京晴空塔', taipei101: '台北101', petronas: '吉隆坡双子塔', onewtc: '世贸中心一号', kingdomtower: '国王塔', eiffeltower: '埃菲尔铁塔', pingan: '平安金融中心', kk100: '京基100', huarun: '华润大厦', diwang: '地王大厦' };

// ------------------------------------------------------------------ 地点索引
export function buildPlaces(ctx) {
  const { layout, city2, airfields, WORLD, interiors = [], policeStation = null } = ctx;
  const af1 = airfields[0], af2 = airfields[1];
  const M = WORLD.mountain;
  const places = [];
  const add = (id, name, aliases, x, z, kind, weight = 1) => {
    places.push({ id, name, aliases: aliases || [], x, z, kind, icon: ICONS[kind] || '◆', weight });
  };

  // 地标权重很高，优先于 784 个街道交叉口。
  add('downtown', '市中心广场', ['市中心', '中心', '广场', '主城', 'downtown', 'center', 'central', 'plaza', 'shizhongxin', 'neon district'], 0, 0, 'landmark', 100);
  add('airport1', '第一机场', ['机场', '飞机场', '第一机场', '北机场', 'airport', 'airfield', 'jichang', 'a1'], af1.start.x, af1.z, 'airport', 100);
  add('mountain', '巨山脚下', ['巨山', '山', '大山', '雪山', 'mountain', 'jushan'], M.x, M.z + M.halfD * 0.82 + 40, 'mountain', 90);
  add('city2', '山后城', ['山后城市', '第二城市', '卫星城', '后城', 'city2', 'satellite', 'shanhousheng'], city2.cx, city2.cz, 'city', 95);
  add('airport2', '第二机场', ['第二飞机场', '后山机场', 'airport2', 'airfield2', 'a2'], af2.start.x, af2.z, 'airport', 95);
  // 深圳市中心：第三座城市与机场、穿城深圳河。
  const SZ = WORLD.shenzhen;
  add('shenzhen', '深圳市中心', ['深圳', '深圳市', '深圳中心', 'shenzhen', 'shenzhen city', '鹏城'], SZ.cx, SZ.cz, 'city', 96);
  const af3 = airfields[2];
  if (af3) add('airport3', '深圳机场', ['深圳飞机场', '宝安机场', '第三机场', 'shenzhen airport', 'szx', 'a3'], af3.start.x, af3.z, 'airport', 95);
  add('shenzhenRiver', '深圳河', ['深圳河', '河流', 'shenzhen river'], SZ.cx, SZ.cz, 'river', 60);
  if (policeStation) {
    add('police', '警察局', ['警局', '警察局', '公安局', 'police', 'police station', 'station', 'jingju'],
      policeStation.door.x, policeStation.door.z, 'police', 80);
  }

  // 可进入建筑：路线指向门口，而不是墙中央。
  interiors.forEach((it, i) => {
    const kind = KIND_NAMES[it.spec.kind] || '建筑';
    const names = [kind, `${kind}${i + 1}`, `${kind} ${i + 1}`, `建筑${i + 1}`];
    if (it.spec.kind === 'apartment') names.push('睡觉', '床', 'bed', 'sleep', '公寓');
    if (it.spec.isCustom || ['tower', 'landmark', 'cantontower', 'shanghai', 'orientalpearl', 'burjkhalifa', 'tokyoskytree', 'taipei101', 'petronas', 'onewtc', 'kingdomtower', 'eiffeltower', 'pingan', 'kk100', 'huarun', 'diwang'].includes(it.spec.kind)) {
      const nm = it.name || it.spec.name;
      names.push(nm, '高楼', '摩天楼', '观景台', '大厦', 'tower', nm.toLowerCase());
      // 自定义楼按自己的名字入索引，导航/小地图可直接搜到。
      if (it.spec.isCustom) add(`custom-${it.spec.shape}`, nm, [nm, `${nm}站`, '自定高楼'], it.door.x, it.door.z, 'landmark', 90);
      if (it.spec.kind === 'landmark') {
        names.push('中心大厦', '888', '888米', '20层', '高楼大厦', 'landmark', 'zhongxin');
      }
      if (it.spec.kind === 'cantontower') {
        names.push('广州塔', '小蛮腰', '广州电视塔', 'cantontower', 'guangzhou', 'gzta', '600', '600米');
      }
      if (it.spec.kind === 'shanghai') {
        names.push('上海中心大厦', '上海中心', '上海大厦', 'shanghai', 'shanghai tower', '632', '632米', '上海之巅');
      }
      if (it.spec.kind === 'orientalpearl') {
        names.push('东方明珠', '东方明珠塔', '明珠塔', 'pearl', 'orientalpearl', '468', '468米', '三件套');
      }
      if (it.spec.kind === 'burjkhalifa') {
        names.push('哈里发塔', '哈利法塔', '迪拜塔', 'burj', 'burjkhalifa', '828', '828米', '世界第一高楼', '迪拜');
      }
      if (it.spec.kind === 'tokyoskytree') {
        names.push('东京晴空塔', '晴空塔', '天空树', '东京天空树', 'skytree', 'tokyoskytree', 'tokyo', '634', '634米', '东京', '350', '450');
      }
      if (it.spec.kind === 'taipei101') {
        names.push('台北101', '台北一零一', '101大楼', '101', 'taipei101', 'taipei 101', '台北', '508', '508米');
      }
      if (it.spec.kind === 'petronas') {
        names.push('吉隆坡双子塔', '双子塔', '石油双塔', 'petronas', 'twin towers', '吉隆坡', '452', '452米', '空中连桥');
      }
      if (it.spec.kind === 'onewtc') {
        names.push('世贸中心一号', '世贸中心', '新世贸', '世贸大厦', 'onewtc', 'one world trade center', 'wtc', '纽约', '541', '541米', '自由塔');
      }
      if (it.spec.kind === 'kingdomtower') {
        names.push('国王塔', '吉达塔', '王国塔', '沙特塔', 'kingdom tower', 'jeddah tower', 'kingdomtower', '吉达', '沙特', '1008', '1008米', '167层', '638');
      }
      if (it.spec.kind === 'eiffeltower') {
        names.push('埃菲尔铁塔', '埃菲尔', '铁塔', '艾菲尔铁塔', 'eiffel tower', 'eiffeltower', 'eiffel', '巴黎', '法国', '330', '330米', '276米', '57米', '115米');
      }
      if (it.spec.kind === 'pingan') {
        names.push('平安金融中心', '平安大厦', '平安', '深圳第一高楼', 'pingan', 'ping an finance centre', '599', '599米', '547米');
      }
      if (it.spec.kind === 'kk100') {
        names.push('京基100', '京基', 'kk100', 'kingkey100', '441.6', '441米');
      }
      if (it.spec.kind === 'huarun') {
        names.push('华润大厦', '春笋', '华润', 'huarun', 'china resources', '392.5');
      }
      if (it.spec.kind === 'diwang') {
        names.push('地王大厦', '地王', 'diwang', '384', '384米');
      }
      add(`interior-${i}`, nm, names, it.door.x, it.door.z, 'building', 16);
      // 地铁也以这些高楼为站点：「广州塔地铁站」「双子塔站」等。
      const stationNames = [`${nm}地铁站`, `${nm}站`, `地铁${nm}`, `${nm}地铁`];
      if (it.spec.kind === 'cantontower') stationNames.push('广州塔地铁站', '小蛮腰地铁站');
      if (it.spec.kind === 'shanghai') stationNames.push('上海中心地铁站');
      if (it.spec.kind === 'petronas') stationNames.push('双子塔地铁站', '地铁双子塔');
      if (it.spec.kind === 'kingdomtower') stationNames.push('国王塔地铁站', '地铁国王塔');
      if (it.spec.kind === 'pingan') stationNames.push('平安地铁站', '深圳地铁站');
      // 权重低于大楼本身：搜索「上海中心」仍优先返回大楼，而不是地铁站。
      add(`metro-${i}`, `${nm}地铁站`, stationNames, it.door.x, it.door.z + 8, 'metro', 8);
    } else {
      add(`interior-${i}`, `${kind} ${i + 1}`, names, it.door.x, it.door.z, 'building', 12);
    }
  });
  // 机场站紧邻航班售票柜台，导航可用「机场地铁站 / 主城机场站」等别名。
  add('metro-airport-main', '主城机场地铁站',
    ['主城机场站', '机场地铁站', '地铁机场站', '主城机场地铁'],
    -175, WORLD.airfield1Z + 42, 'metro', 8);
  add('metro-airport-satellite', '山后城机场地铁站',
    ['山后城机场站', '山后城机场地铁站', '地铁山后城机场'],
    -155, WORLD.airfield2.z + 42, 'metro', 8);
  add('metro-airport-shenzhen', '深圳机场地铁站',
    ['深圳机场站', '深圳机场地铁站', '地铁深圳机场', '宝安机场地铁站'],
    WORLD.airfield3.x0 - 5, WORLD.airfield3.z + 42, 'metro', 8);

  // 每个街道交叉口都可以作为目的地：「第5大道与第12街路口」。
  const L = layout.roadLines;
  for (let i = 0; i < L.length; i++) {
    for (let j = 0; j < L.length; j++) {
      add(`junction-${i}-${j}`, `第${i + 1}大道与第${j + 1}街路口`,
        [`路口${i + 1}-${j + 1}`, `junction ${i + 1} ${j + 1}`, `第${i + 1}大道`, `第${j + 1}街`],
        L[i], L[j], 'junction', 2);
    }
  }
  return places;
}

// ------------------------------------------------------------------ 路图
class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a; a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]]; i = p;
    }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let s = i;
        if (l < a.length && a[l].f < a[s].f) s = l;
        if (r < a.length && a[r].f < a[s].f) s = r;
        if (s === i) break;
        [a[s], a[i]] = [a[i], a[s]]; i = s;
      }
    }
    return top;
  }
}

export function buildRoadGraph(ctx) {
  const { layout, city2, airfields, WORLD } = ctx;
  const af1 = airfields[0], af2 = airfields[1];
  const nodes = new Map();
  const addNode = (x, z) => {
    const k = keyOf(x, z);
    let n = nodes.get(k);
    if (!n) { n = { key: k, x, z, edges: [] }; nodes.set(k, n); }
    return n;
  };
  const link = (ax, az, bx, bz) => {
    const a = addNode(ax, az), b = addNode(bx, bz);
    if (a.key === b.key) return;
    const w = dist2D(a, b);
    a.edges.push({ to: b.key, w });
    b.edges.push({ to: a.key, w });
  };
  const nearestLine = (lines, v) => lines.reduce((best, l) => Math.abs(l - v) < Math.abs(best - v) ? l : best, lines[0]);

  // ---- 主城 27×27 街道网格
  const L = layout.roadLines;
  for (let i = 0; i < L.length; i++) {
    for (let j = 0; j < L.length; j++) {
      if (i > 0) link(L[i - 1], L[j], L[i], L[j]);
      if (j > 0) link(L[i], L[j - 1], L[i], L[j]);
    }
  }

  // ---- 北门 -> 第一机场（与城墙缺口相同的几何位置）
  const taxiFromX = -382, taxiToX = -304;
  const zAir = af1.z, wallZ = -(layout.half + 6);
  const crossT = (wallZ - (layout.start + 8)) / (zAir - (layout.start + 8));
  const gateX = taxiFromX + crossT * (taxiToX - taxiFromX);
  const gateRoadX = nearestLine(L, taxiFromX);
  link(gateRoadX, L[0], taxiFromX, layout.start + 8);
  link(taxiFromX, layout.start + 8, gateX, wallZ);
  link(gateX, wallZ, taxiToX, zAir);
  link(taxiToX, zAir, af1.start.x, zAir);
  link(af1.start.x, zAir, 0, zAir);
  link(0, zAir, af1.x1 - 30, zAir);
  // 步行到山脚：从跑道分叉，绝不穿过山体。
  link(0, zAir, WORLD.mountain.x, WORLD.mountain.z + WORLD.mountain.halfD * 0.82 + 40);

  // ---- 两侧绕山道，把第一机场与卫星城连起来
  const M = WORLD.mountain;
  const bypassX = M.halfW + 170;
  const c2SouthZ = city2.cz + Math.max(...city2.roadLines);
  const c2EastX = city2.cx + Math.max(...city2.roadLines);
  for (const s of [-1, 1]) {
    const bx = s * bypassX;
    const startX = s === 1 ? af1.x1 - 30 : af1.x0 + 30;
    link(startX, zAir, bx, zAir - 130);
    link(bx, zAir - 130, bx, M.z);
    link(bx, M.z, bx, c2SouthZ + 60);
    link(bx, c2SouthZ + 60, s * c2EastX, c2SouthZ);
  }

  // ---- 卫星城街道网格
  const L2x = city2.roadLines.map((l) => city2.cx + l);
  const L2z = city2.roadLines.map((l) => city2.cz + l);
  for (let i = 0; i < L2x.length; i++) {
    for (let j = 0; j < L2z.length; j++) {
      if (i > 0) link(L2x[i - 1], L2z[j], L2x[i], L2z[j]);
      if (j > 0) link(L2x[i], L2z[j - 1], L2x[i], L2z[j]);
    }
  }

  // ---- 第二机场滑行道
  const n2z = city2.cz + Math.min(...city2.roadLines);
  // 卫星网格在 x=0 处没有道路；吸附到最近的真实街道，
  // 否则滑行道会挂在孤立节点上，机场无法到达。
  const n2x = nearestLine(L2x, 0);
  const txFrom = af2.x0 - 52, txStart = WORLD.airfield2.taxiStartZ, txTo = af2.x0 + 26;
  link(n2x, n2z, txFrom, txStart);
  link(txFrom, txStart, txTo, af2.z);
  link(txTo, af2.z, af2.start.x, af2.z);
  link(af2.start.x, af2.z, af2.x1 - 30, af2.z);

  // ---- 深圳市中心：从山后城东缘沿连接干道进入深圳街区网格，跨深圳河的桥
  // 把东西两半接通，再从深圳北缘接到深圳机场滑行道。
  const SZ = WORLD.shenzhen;
  const pitch3 = SZ.block + SZ.road;
  const total3 = SZ.blocks * pitch3 + SZ.road;
  const start3 = -total3 / 2;
  const L3x = [], L3z = [];
  for (let i = 0; i <= SZ.blocks; i++) {
    L3x.push(SZ.cx + start3 + SZ.road / 2 + i * pitch3);
    L3z.push(SZ.cz + start3 + SZ.road / 2 + i * pitch3);
  }
  for (let i = 0; i < L3x.length; i++) {
    for (let j = 0; j < L3z.length; j++) {
      // 跨河段只有在桥所在的横向道路（每条 L3z）上连通。
      if (i > 0) link(L3x[i - 1], L3z[j], L3x[i], L3z[j]);
      if (j > 0) link(L3x[i], L3z[j - 1], L3x[i], L3z[j]);
    }
  }
  // 山后城东南角 -> 深圳西缘：一条跨越两城间开阔地的连接干道。
  const c2JoinZ = L3z[Math.floor(SZ.blocks / 2)];
  link(c2EastX, c2SouthZ, L3x[0], c2JoinZ);
  link(L3x[0], c2JoinZ, L3x[1], c2JoinZ);
  // 深圳北缘 -> 深圳机场滑行道。
  const szNorthZ = L3z[0];
  const szNorthX = nearestLine(L3x, WORLD.airfield3.x0 - 52);
  const t3From = WORLD.airfield3.x0 - 52, t3Start = WORLD.airfield3.taxiStartZ, t3To = WORLD.airfield3.x0 + 26;
  link(szNorthX, szNorthZ, t3From, t3Start);
  link(t3From, t3Start, t3To, WORLD.airfield3.z);
  const af3 = airfields[2];
  if (af3) {
    link(t3To, WORLD.airfield3.z, af3.start.x, WORLD.airfield3.z);
    link(af3.start.x, WORLD.airfield3.z, af3.x1 - 30, WORLD.airfield3.z);
  }

  return nodes;
}

// 丢掉位于直线上的途经点，避免箭头抖动。
function smoothPath(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i > 0 && i < pts.length - 1) {
      const a = pts[i - 1], b = pts[i + 1];
      const v1 = { x: p.x - a.x, z: p.z - a.z };
      const v2 = { x: b.x - p.x, z: b.z - p.z };
      const l1 = Math.hypot(v1.x, v1.z), l2 = Math.hypot(v2.x, v2.z);
      if (l1 > 0.01 && l2 > 0.01) {
        const cross = Math.abs(v1.x * v2.z - v1.z * v2.x) / (l1 * l2);
        if (cross < 0.015 && (v1.x * v2.x + v1.z * v2.z) > 0) continue;
      }
    }
    out.push(p);
  }
  return out;
}

// ------------------------------------------------------------------ 导航
export class Navigation {
  constructor(ctx) {
    this.ctx = ctx;
    this.places = buildPlaces(ctx);
    this.nodes = buildRoadGraph(ctx);
    this.route = [];
    this.destination = null;
    this.active = false;
    this.arrived = false;
    this.wpIndex = 0;
    this.remain = 0;
    this.guidance = null;
  }

  // 军营在城市外围空地，默认路网没有覆盖。这里把三座驻军基地加入
  // 地点索引，并各连一条空地上的道路到所属城市最近的路口，
  // 这样搜索「军营 / 军队 / 基地」就能真正规划出可通行的路线。
  addCamps(camps) {
    if (this._campsAdded || !camps || !camps.length) return;
    this._campsAdded = true;
    const { layout, city2, WORLD } = this.ctx;
    const SZ = WORLD.shenzhen;
    const pitch3 = SZ.block + SZ.road;
    const start3 = -(SZ.blocks * pitch3 + SZ.road) / 2;
    const line3 = (i) => SZ.cx + start3 + SZ.road / 2 + i * pitch3;
    const row3 = (j) => SZ.cz + start3 + SZ.road / 2 + j * pitch3;

    for (const c of camps) {
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const name = c.name || '军营';
      const short = c.short || name;
      this.places.push({
        id: `military-${c.id || short}`,
        name: `${short}军营`,
        aliases: ['军营', '军队', '基地', '军事基地', '驻军', '部队',
          `${short}军营`, `${short}基地`, `${name}军营`, `${name}军事基地`,
          'military', 'army', 'base', 'camp'],
        x: c.x, z: c.z, kind: 'military', icon: ICONS.military, weight: 85,
      });

      // 找所属城市最近的真实路口，避免连到机场或别的军营形成穿山路线。
      let nearest = null, best = Infinity;
      const consider = (x, z) => {
        const d = (x - c.x) ** 2 + (z - c.z) ** 2;
        if (d < best) { best = d; nearest = { x, z }; }
      };
      if (c.id === 'neon') {
        for (const x of layout.roadLines) for (const z of layout.roadLines) consider(x, z);
      } else if (c.id === 'highland') {
        for (const x of city2.roadLines) for (const z of city2.roadLines) consider(city2.cx + x, city2.cz + z);
      } else {
        for (let i = 0; i <= SZ.blocks; i++) for (let j = 0; j <= SZ.blocks; j++) consider(line3(i), row3(j));
      }
      if (!nearest) continue;
      const ka = keyOf(nearest.x, nearest.z), kb = keyOf(c.x, c.z);
      let a = this.nodes.get(ka), b = this.nodes.get(kb);
      if (!a) { a = { key: ka, x: nearest.x, z: nearest.z, edges: [] }; this.nodes.set(ka, a); }
      if (!b) { b = { key: kb, x: c.x, z: c.z, edges: [] }; this.nodes.set(kb, b); }
      const w = dist2D(a, b);
      a.edges.push({ to: kb, w });
      b.edges.push({ to: ka, w });
    }
  }

  // 航天发射场在军营以东的空地，用进场公路接回军营 / 主城路网。
  // connectTo 传入霓虹军营坐标，避免直线连到远处路口穿过城墙。
  addLaunchSite(site) {
    if (this._launchSiteAdded || !site || !Number.isFinite(site.x) || !Number.isFinite(site.z)) return;
    this._launchSiteAdded = true;
    this.places.push({
      id: 'spaceport',
      name: site.name || '航天发射场',
      aliases: ['发射场', '火箭发射场', '航天发射场', '航天基地', '火箭基地', '发射基地',
        '火星', '去火星', '登火星', '空间站', '天空站', '去空间站', '空间站发射场',
        '载人火箭', '火箭', '航天',
        'spaceport', 'rocket', 'launch', 'launchpad', 'mars', 'station', 'spacestation'],
      x: site.x, z: site.z, kind: 'rocket', icon: ICONS.rocket, weight: 95,
    });

    const { layout } = this.ctx;
    let nearest = null, best = Infinity;
    const consider = (x, z) => {
      const d = (x - site.x) ** 2 + (z - site.z) ** 2;
      if (d < best) { best = d; nearest = { x, z }; }
    };
    if (site.connectTo) consider(site.connectTo.x, site.connectTo.z);
    for (const x of layout.roadLines) for (const z of layout.roadLines) consider(x, z);
    if (!nearest) return;
    const ka = keyOf(nearest.x, nearest.z), kb = keyOf(site.x, site.z);
    let a = this.nodes.get(ka), b = this.nodes.get(kb);
    if (!a) { a = { key: ka, x: nearest.x, z: nearest.z, edges: [] }; this.nodes.set(ka, a); }
    if (!b) { b = { key: kb, x: site.x, z: site.z, edges: [] }; this.nodes.set(kb, b); }
    const w = dist2D(a, b);
    a.edges.push({ to: kb, w });
    b.edges.push({ to: ka, w });
  }

  search(query, limit = 7) {
    const q = String(query || '').trim().toLowerCase().replace(/\s+/g, '');
    // 坐标也可以是目的地：「120,-340」。
    const m = q.match(/^(-?\d+(?:\.\d+)?)[,，\s]+(-?\d+(?:\.\d+)?)$/);
    if (m) {
      const x = +m[1], z = +m[2];
      return [{ id: 'coord', name: `坐标 ${x}, ${z}`, aliases: [], x, z, kind: 'coord', icon: ICONS.coord, weight: 1 }];
    }
    if (!q) {
      return this.places.filter((p) => p.weight >= 90).slice(0, limit);
    }
    const scored = [];
    for (const p of this.places) {
      let score = 0;
      const name = p.name.toLowerCase().replace(/\s+/g, '');
      if (name === q) score = 1000;
      else if (name.includes(q)) score = 500;
      for (const alias of p.aliases) {
        const a = String(alias).toLowerCase().replace(/\s+/g, '');
        if (a === q) score = Math.max(score, 420);
        else if (a.includes(q)) score = Math.max(score, 210);
      }
      if (score) scored.push({ p, score: score + (p.weight || 0) });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((o) => o.p);
  }

  nearestNode(pos) {
    let best = null, bd = Infinity;
    for (const n of this.nodes.values()) {
      const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  findPath(startKey, endKey) {
    if (startKey === endKey) return [startKey];
    const end = this.nodes.get(endKey);
    if (!end) return null;
    const heap = new MinHeap();
    const g = new Map([[startKey, 0]]);
    const came = new Map();
    const closed = new Set();
    heap.push({ key: startKey, f: dist2D(this.nodes.get(startKey), end) });
    while (heap.size) {
      const cur = heap.pop();
      if (cur.key === endKey) {
        const path = [cur.key];
        let k = cur.key;
        while (came.has(k)) { k = came.get(k); path.push(k); }
        return path.reverse();
      }
      if (closed.has(cur.key)) continue;
      closed.add(cur.key);
      const node = this.nodes.get(cur.key);
      for (const e of node.edges) {
        if (closed.has(e.to)) continue;
        const ng = (g.get(cur.key) ?? Infinity) + e.w;
        if (ng < (g.get(e.to) ?? Infinity)) {
          g.set(e.to, ng);
          came.set(e.to, cur.key);
          heap.push({ key: e.to, f: ng + dist2D(this.nodes.get(e.to), end) });
        }
      }
    }
    return null;
  }

  navigateTo(place, from) {
    if (!place || !from) return false;
    const s = this.nearestNode(from);
    const e = this.nearestNode(place);
    const keys = this.findPath(s.key, e.key);
    if (!keys) return false;
    const pts = keys.map((k) => { const n = this.nodes.get(k); return { x: n.x, z: n.z }; });
    this.route = smoothPath([{ x: from.x, z: from.z }, ...pts, { x: place.x, z: place.z }]);
    this.destination = { x: place.x, z: place.z, name: place.name, icon: place.icon || '◆' };
    this.active = true;
    this.arrived = false;
    this.wpIndex = 1;
    this.recalcRemain(from);
    this.guidance = null;
    return true;
  }

  recalcRemain(pos) {
    let r = 0;
    if (this.wpIndex < this.route.length) r += dist2D(pos, this.route[this.wpIndex]);
    for (let i = this.wpIndex + 1; i < this.route.length; i++) r += dist2D(this.route[i - 1], this.route[i]);
    this.remain = r;
  }

  turnAngleAt(i) {
    if (i <= 0 || i >= this.route.length - 1) return 0;
    const a = this.route[i - 1], b = this.route[i], c = this.route[i + 1];
    const v1 = { x: b.x - a.x, z: b.z - a.z };
    const v2 = { x: c.x - b.x, z: c.z - b.z };
    const l1 = Math.hypot(v1.x, v1.z), l2 = Math.hypot(v2.x, v2.z);
    if (l1 < 0.01 || l2 < 0.01) return 0;
    const dot = (v1.x * v2.x + v1.z * v2.z) / (l1 * l2);
    return Math.acos(Math.max(-1, Math.min(1, dot)));
  }

  // 每帧调用。`yaw` 是小地图使用的相机偏航：
  // 屏幕前方是 (-sin(yaw), -cos(yaw))，屏幕右方是 (cos(yaw), -sin(yaw))。
  update(pos, yaw) {
    if (!this.active || !this.destination) return null;
    if (dist2D(pos, this.destination) < 22) {
      this.arrived = true;
      this.remain = 0;
      this.guidance = {
        arrived: true, distance: 0, turn: 'arrive', icon: '✓',
        text: `已到达 ${this.destination.name}`, sub: '导航结束 · 按 N 可设置新目的地',
        waypoint: this.destination, name: this.destination.name,
      };
      return this.guidance;
    }
    this.arrived = false;
    while (this.wpIndex < this.route.length - 1 && dist2D(pos, this.route[this.wpIndex]) < 14) this.wpIndex++;
    const wp = this.route[Math.min(this.wpIndex, this.route.length - 1)];

    // 找到下一个真正的弯并朝它走（而不是朝下一个微小节点）。
    let turnIdx = this.wpIndex;
    for (let i = this.wpIndex + 1; i < this.route.length; i++) {
      if (this.turnAngleAt(i) > 0.45) { turnIdx = i; break; }
    }
    const target = this.route[Math.min(turnIdx, this.route.length - 1)];
    const dx = target.x - pos.x, dz = target.z - pos.z;
    const f = dx * -Math.sin(yaw) + dz * -Math.cos(yaw);
    const r = dx * Math.cos(yaw) + dz * -Math.sin(yaw);
    const ang = Math.atan2(r, f);
    const turn = Math.abs(ang) < 0.38 ? 'straight' : (ang > 0 ? 'right' : 'left');
    const icon = turn === 'straight' ? '↑' : (turn === 'right' ? '↱' : '↰');
    const turnText = turn === 'straight' ? '直行' : (turn === 'right' ? '右转' : '左转');
    const toTurn = Math.round(dist2D(pos, target));
    this.recalcRemain(pos);
    this.guidance = {
      arrived: false, distance: Math.round(this.remain), turn, icon,
      text: `${turnText} · 前往 ${this.destination.name}`,
      sub: `${toTurn} 米后${turnText} · 全程剩余 ${Math.round(this.remain)} 米`,
      waypoint: wp, name: this.destination.name,
    };
    return this.guidance;
  }

  cancel() {
    this.active = false;
    this.destination = null;
    this.route = [];
    this.guidance = null;
    this.wpIndex = 0;
    this.remain = 0;
  }
}

// HUD：提示消息 + 小地图渲染。
export class HUD {
  constructor(layout) {
    this.layout = layout;
    this.canvas = document.getElementById('minimap');
    this.ctx = this.canvas.getContext('2d');
    this.toasts = document.getElementById('toasts');
    this.minimapRange = 130; // 小地图横跨的世界单位数
    this._buildStaticMap();
  }

  toast(text, kind = '', ms = 2600) {
    const d = document.createElement('div');
    d.className = 'toast ' + kind;
    d.textContent = text;
    this.toasts.appendChild(d);
    setTimeout(() => d.remove(), ms);
  }

  // 城市静态瓦片按需生成并用小型 LRU 缓存。旧的
  // 实现会预先渲染所有瓦片：27×27 街区约 400 张
  // 1040×1040 画布（约 1.7 GB），足以让浏览器卡死。我们只绘制玩家周围
  // 3×3 块瓦片，因此按需构建，其余淘汰。
  _buildStaticMap() {
    const { roadLines, blockRects, blockSize } = this.layout;
    const S = 8; // 每世界单位对应的像素数
    const R = this.minimapRange; // 单张瓦片覆盖的世界单位数
    const tilePx = R * S;
    this.S = S;
    this.tilePx = tilePx;
    this.tileCount = Math.ceil((this.layout.total / R) + 1);
    this.originOffset = -this.layout.half - 40; // 瓦片 (0,0) 左上角的世界坐标
    this.tiles = new Map();
    this._tileOrder = [];
    this._maxTiles = 36;

    this._renderTile = (tx, tz) => {
      const c = document.createElement('canvas');
      c.width = tilePx;
      c.height = tilePx;
      const ctx = c.getContext('2d');
      const w0 = this.originOffset + tx * R;
      const z0 = this.originOffset + tz * R;
      const toPx = (v, origin) => (v - origin) * S;
      ctx.fillStyle = '#1b2230';
      ctx.fillRect(0, 0, tilePx, tilePx);
      ctx.fillStyle = '#39445a';
      for (const b of blockRects) {
        const x = toPx(b.x0 - 3, w0), z = toPx(b.z0 - 3, z0);
        const w = (blockSize + 6) * S, h = (blockSize + 6) * S;
        if (x >= tilePx || z >= tilePx || x + w <= 0 || z + h <= 0) continue;
        ctx.fillRect(x, z, w, h);
      }
      ctx.strokeStyle = 'rgba(125,150,175,0.4)';
      ctx.lineWidth = 1;
      for (const l of roadLines) {
        ctx.beginPath();
        ctx.moveTo(toPx(l, w0), 0); ctx.lineTo(toPx(l, w0), tilePx); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, toPx(l, z0)); ctx.lineTo(tilePx, toPx(l, z0)); ctx.stroke();
      }
      return c;
    };
  }

  _getTile(tx, tz) {
    const key = `${tx},${tz}`;
    let tile = this.tiles.get(key);
    if (tile) return tile;
    tile = this._renderTile(tx, tz);
    this.tiles.set(key, tile);
    this._tileOrder.push(key);
    while (this._tileOrder.length > this._maxTiles) {
      const old = this._tileOrder.shift();
      this.tiles.delete(old);
    }
    return tile;
  }

  drawMinimap(pos, yaw, state, cars, traffic, npcs = [], cops = [], peers = [], navRoute = null, navDest = null) {
    const ctx = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;
    const cx = W / 2, cy = H / 2;
    const pxPerUnit = W / this.minimapRange;

    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0a111c';
    ctx.fillRect(0, 0, W, H);

    // 旋转地图让玩家朝上，再粘贴对应的静态瓦片
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(yaw);
    const k = pxPerUnit / this.S; // 瓦片缩放至小地图像素
    const TW = this.tilePx;
    // 把玩家世界坐标换算成瓦片空间像素坐标
    const pxAll = (pos.x - this.originOffset) * this.S;
    const pzAll = (pos.z - this.originOffset) * this.S;
    const base = [0, 1].map((i) => [Math.floor(pxAll / TW) + i, Math.floor(pzAll / TW) + i]);
    for (let tx = base[0][0] - 1; tx <= base[0][0] + 1; tx++) {
      for (let tz = base[1][0] - 1; tz <= base[1][0] + 1; tz++) {
        const tile = this._getTile(tx, tz);
        if (!tile) continue;
        const dx = (tx * TW - pxAll) * k;
        const dz = (tz * TW - pzAll) * k;
        ctx.drawImage(tile, dx, dz, TW * k, TW * k);
      }
    }
    ctx.restore();

    // 车辆画成圆点（旋转到屏幕空间）
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const project = (wx, wz) => {
      const dx = (wx - pos.x) * pxPerUnit;
      const dz = (wz - pos.z) * pxPerUnit;
      const rx = dx * cos - dz * sin;
      const rz = dx * sin + dz * cos;
      return [cx + rx, cy + rz];
    };

    for (const c of cars) {
      if (c.occupied) continue;
      let [x, y] = project(c.position.x, c.position.z);
      if (c.isPlane) {
        // 飞机停在城北约 470 单位处，远超 130 单位的小地图范围。
        // 把标记钳制在边缘，这样在市中心也能看到机场方向；
        // 否则标记会被剔除，玩家会迷路。
        const dx = x - cx, dy = y - cy;
        const d = Math.hypot(dx, dy);
        const rim = Math.min(W, H) / 2 - 12;
        let edge = false;
        if (d > rim) { x = cx + dx / d * rim; y = cy + dy / d * rim; edge = true; }
        // 飞机：青色箭头；直升机：金色 H 圆盘
        ctx.save();
        ctx.translate(x, y);
        if (c.isHelicopter) {
          ctx.fillStyle = c.onGround ? '#ffd76e' : '#fff3c4';
          ctx.shadowColor = '#ffc93c';
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(0, 0, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#24201a';
          ctx.font = 'bold 11px Segoe UI';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('H', 0, 0.5);
        } else {
          ctx.rotate(c.yaw - yaw);
          ctx.fillStyle = c.onGround ? '#7de3ff' : '#ffffff';
          ctx.shadowColor = '#4de8ff';
          ctx.shadowBlur = 9;
          ctx.beginPath();
          ctx.moveTo(0, -9); ctx.lineTo(5.5, 7); ctx.lineTo(0, 3.5); ctx.lineTo(-5.5, 7);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        if (edge) {
          // 附带距离读数，让边缘标记显示为「机场在这个方向」
          const dist = Math.round(Math.hypot(c.position.x - pos.x, c.position.z - pos.z));
          ctx.save();
          ctx.font = 'bold 10px Segoe UI';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.shadowColor = '#000'; ctx.shadowBlur = 4;
          ctx.fillStyle = c.isHelicopter ? '#ffd76e' : '#7de3ff';
          ctx.fillText(`${c.isHelicopter ? '直升机' : '机场'} ${dist}m`, x, y > cy ? y + 11 : y - 11);
          ctx.restore();
        }
        continue;
      }
      if (x < 0 || y < 0 || x > W || y > H) continue;
      if (c.isPolice) {
        // 警车：闪烁的蓝红菱形，一眼可辨
        const blue = (Date.now() / 300) % 2 < 1;
        ctx.fillStyle = blue ? '#3d7bff' : '#ff3b54';
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.PI / 4);
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 10;
        ctx.fillRect(-4, -4, 8, 8);
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(255, 190, 80, 0.9)';
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = 'rgba(160, 220, 255, 0.75)';
    for (const p of traffic.peds) {
      const [x, y] = project(p.position.x, p.position.z);
      if (x < 0 || y < 0 || x > W || y > H) continue;
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    // 有名字的 NPC：金色菱形，区别于普通行人圆点
    ctx.fillStyle = '#ffd24d';
    for (const n of npcs) {
      const [x, y] = project(n.position.x, n.position.z);
      if (x < 0 || y < 0 || x > W || y > H) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-3.5, -3.5, 7, 7);
      ctx.restore();
    }

    // 步行武装警察：带白圈的蓝点（车辆是菱形）
    for (const c of cops) {
      if (!c.alive) continue;
      const [x, y] = project(c.position.x, c.position.z);
      if (x < 0 || y < 0 || x > W || y > H) continue;
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#3d7bff';
      ctx.shadowColor = '#3d7bff';
      ctx.shadowBlur = 8;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#eaf2ff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 联机玩家：带白圈的实心彩色圆点，标注名字首字母
    for (const p of peers) {
      const [x, y] = project(p.x, p.z);
      if (x < 0 || y < 0 || x > W || y > H) continue;
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#' + (Number(p.color) >>> 0).toString(16).padStart(6, '0').slice(-6);
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 9;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      if (p.name) {
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.name.slice(0, 1), x, y - 9);
      }
    }

    // 当前导航路线：旋转后地图空间中的青色虚线折线。
    if (navRoute && navRoute.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(77,232,255,0.95)';
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = '#4de8ff';
      ctx.shadowBlur = 8;
      ctx.setLineDash([9, 7]);
      ctx.beginPath();
      let penDown = false;
      for (const wp of navRoute) {
        const [rx, ry] = project(wp.x, wp.z);
        if (!penDown) { ctx.moveTo(rx, ry); penDown = true; }
        else ctx.lineTo(rx, ry);
      }
      ctx.stroke();
      ctx.restore();

      // 目的地：金色图钉；距离远时钳制到边缘并显示距离
      if (navDest) {
        const [dx, dy] = project(navDest.x, navDest.z);
        const ddx = dx - cx, ddy = dy - cy;
        const d = Math.hypot(ddx, ddy);
        const rim = Math.min(W, H) / 2 - 12;
        const mx = d > rim ? cx + ddx / d * rim : dx;
        const my = d > rim ? cy + ddy / d * rim : dy;
        ctx.save();
        ctx.translate(mx, my);
        ctx.fillStyle = '#ffd24d';
        ctx.shadowColor = '#ffd24d';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#0a111c';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
        if (d > rim) {
          const real = Math.round(Math.hypot(navDest.x - pos.x, navDest.z - pos.z));
          const label = `${navDest.name} ${real}m`;
          ctx.save();
          ctx.fillStyle = '#ffd24d';
          ctx.font = 'bold 10px Segoe UI';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(0,0,0,0.8)';
          ctx.lineWidth = 2;
          ctx.strokeText(label, mx, my > cy ? my + 11 : my - 11);
          ctx.fillText(label, mx, my > cy ? my + 11 : my - 11);
          ctx.restore();
        }
      }
    }

    // 玩家箭头（始终居中、朝上）
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = '#4de8ff';
    ctx.shadowColor = '#4de8ff';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(9, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-9, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 远处地标（巨山 / 第二城）：钳制到边缘并标注名称
    if (this.landmarks) {
      const rim = Math.min(W, H) / 2 - 14;
      for (const lm of this.landmarks) {
        const dx = (lm.x - pos.x) * pxPerUnit, dz = (lm.z - pos.z) * pxPerUnit;
        // 旋转到与瓦片一致的（随 yaw 旋转的）屏幕空间
        const c = Math.cos(yaw), s = Math.sin(yaw);
        const rx = dx * c - dz * s, rz = dx * s + dz * c;
        const d = Math.hypot(rx, rz);
        const inView = d <= rim;
        const mx = cx + (inView ? rx : rx / d * rim);
        const my = cy + (inView ? rz : rz / d * rim);
        ctx.save();
        ctx.fillStyle = lm.color;
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mx, my - 5); ctx.lineTo(mx + 5, my + 4); ctx.lineTo(mx - 5, my + 4);
        ctx.closePath();
        ctx.fill(); ctx.stroke();
        if (!inView) {
          const dist = Math.round(Math.hypot(lm.x - pos.x, lm.z - pos.z));
          ctx.font = 'bold 9px Segoe UI';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.strokeText(`${lm.label} ${dist}m`, mx, my > cy ? my + 10 : my - 10);
          ctx.fillText(`${lm.label} ${dist}m`, mx, my > cy ? my + 10 : my - 10);
        }
        ctx.restore();
      }
    }

    // 通缉状态光环色调
    if (state && state.wanted > 0) {
      const grd = ctx.createRadialGradient(cx, cy, W * 0.3, cx, cy, W * 0.5);
      grd.addColorStop(0, 'rgba(255,0,80,0)');
      grd.addColorStop(1, `rgba(255,40,90,${Math.min(0.4, state.wanted * 0.08)})`);
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, W, H);
    }

    // 北向标记：随地图旋转（北 = -Z，地图旋转后指向屏幕上方）
    const nx = cx + Math.sin(yaw) * (W / 2 - 18);
    const ny = cy - Math.cos(yaw) * (H / 2 - 18);
    ctx.fillStyle = 'rgba(220,240,255,0.75)';
    ctx.font = 'bold 18px Segoe UI';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    ctx.restore();
  }
}

// HUD: toasts + minimap rendering.
export class HUD {
  constructor(layout) {
    this.layout = layout;
    this.canvas = document.getElementById('minimap');
    this.ctx = this.canvas.getContext('2d');
    this.toasts = document.getElementById('toasts');
    this.minimapRange = 130; // world units shown across the minimap
    this._buildStaticMap();
  }

  toast(text, kind = '', ms = 2600) {
    const d = document.createElement('div');
    d.className = 'toast ' + kind;
    d.textContent = text;
    this.toasts.appendChild(d);
    setTimeout(() => d.remove(), ms);
  }

  // Static city tiles are generated LAZILY and cached with a small LRU. The old
  // implementation pre-rendered every tile up front: at 27x27 blocks that was ~400
  // canvases of 1040x1040 (~1.7 GB) and hung the browser. We only ever draw the 3x3
  // tiles around the player, so build those on demand and evict the rest.
  _buildStaticMap() {
    const { roadLines, blockRects, blockSize } = this.layout;
    const S = 8; // px per world unit
    const R = this.minimapRange; // world units covered by one tile
    const tilePx = R * S;
    this.S = S;
    this.tilePx = tilePx;
    this.tileCount = Math.ceil((this.layout.total / R) + 1);
    this.originOffset = -this.layout.half - 40; // world coord of tile (0,0) top-left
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

    // rotate so the player faces up, then paste the right static tiles
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(yaw);
    const k = pxPerUnit / this.S; // tile scale into minimap px
    const TW = this.tilePx;
    // convert player world pos to tile-space pixel coords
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

    // cars as dots (rotated into screen space)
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
        // Aircraft are parked ~470 units north of the city, far outside the 130-unit
        // minimap. Clamp their marker to the rim so the airfield direction is always
        // visible from downtown — otherwise the marker is culled and players get lost.
        const dx = x - cx, dy = y - cy;
        const d = Math.hypot(dx, dy);
        const rim = Math.min(W, H) / 2 - 12;
        let edge = false;
        if (d > rim) { x = cx + dx / d * rim; y = cy + dy / d * rim; edge = true; }
        // aircraft: cyan arrow for planes, gold H disc for helicopters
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
          // distance readout so the rim marker reads as "airport this way"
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
        // police: flashing blue/red diamond so they read at a glance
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
    // named NPCs: gold diamonds, distinct from plain pedestrian dots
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

    // armed foot police: blue dots with a white ring (cars are diamonds)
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

    // remote players: filled colour dot with a white ring, first letter of the name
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

    // active navigation route: dashed cyan polyline in the rotated map space.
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

      // destination: gold pin, clamped to the rim with a distance tag when far away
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

    // player arrow (always center, pointing up)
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

    // far landmarks (mountain / second city): clamp to the rim with a label
    if (this.landmarks) {
      const rim = Math.min(W, H) / 2 - 14;
      for (const lm of this.landmarks) {
        const dx = (lm.x - pos.x) * pxPerUnit, dz = (lm.z - pos.z) * pxPerUnit;
        // rotate into the same (yaw-rotated) screen space as the tiles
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

    // wanted ring tint
    if (state && state.wanted > 0) {
      const grd = ctx.createRadialGradient(cx, cy, W * 0.3, cx, cy, W * 0.5);
      grd.addColorStop(0, 'rgba(255,0,80,0)');
      grd.addColorStop(1, `rgba(255,40,90,${Math.min(0.4, state.wanted * 0.08)})`);
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, W, H);
    }

    // north marker: rotates with the map (north = -Z, screen up when map rotated)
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

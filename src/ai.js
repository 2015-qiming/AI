// 市民 AI 决策客户端。
// 定期把玩家附近市民的状态发给本地服务端的 /api/ai/npc，
// 由服务端调用智谱 GLM 得到「巡逻 / 抢劫」意图，再回传到这里。
// 密钥只在服务端，浏览器永远拿不到；请求失败时用本地决策兜底，
// 保证断网或额度耗尽时游戏仍然可玩。
const AI_INTERVAL = 30;        // 每 24 秒刷新一次意图（模型调用较慢）
const AI_NEAR = 70;            // 只把玩家 170 米内的市民交给模型判断
const AI_MAX = 8;              // 单次最多 8 人，控制 token 与延迟

export class AICitizenBrain {
  constructor(opts = {}) {
    this.onToast = opts.onToast || (() => {});
    this.timer = 3;   // 启动 3 秒后才第一次决策，避免开局就把玩家抢了
    this.busy = false;
    this.calls = 0;
    this.fallbacks = 0;
    this.lastModel = null;
    this.lastLatency = 0;
    this.decisions = new Map();      // id -> { intent, mood, line, ttl }
    this.status = { configured: false, model: null };
    this._refreshStatus();
  }

  async _refreshStatus() {
    try {
      const r = await fetch('/api/ai/status');
      if (r.ok) this.status = await r.json();
    } catch { /* 服务端不支持 AI 端点时静默降级 */ }
  }

  // 读取某人的最新意图；没有则返回 null。
  intent(id) {
    return this.decisions.get(String(id)) || null;
  }

  // 读取某人的报警意愿；null=AI 尚未决策（由调用方按默认处理）。
  reportWilling(id) {
    const d = this.decisions.get(String(id));
    if (!d || typeof d.report !== 'boolean') return null;
    return d.report;
  }

  // 由主循环每帧调用。dt 单位为秒。
  update(dt, playerPos, citizens, playerCash, wanted, time) {
    this.timer -= dt;
    if (this.timer > 0 || this.busy) return;
    this.timer = AI_INTERVAL;
    const nearby = citizens
      .filter((c) => !c.downed && c.alive !== false)
      .map((c) => ({
        id: c.id, name: c.name, role: c.role, lines: c.lines,
        distance: Math.hypot(c.position.x - playerPos.x, c.position.z - playerPos.z),
        cash: c.cash || 0, mood: c.aiMood || '平静',
      }))
      .filter((c) => c.distance <= AI_NEAR)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, AI_MAX);
    if (!nearby.length) return;
    this._ask(nearby, playerCash, wanted, time);
  }

  async _ask(citizens, playerCash, wanted, time) {
    this.busy = true;
    this.calls++;
    const t0 = performance.now();
    try {
      const r = await fetch('/api/ai/npc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ time, wanted, playerCash, citizens }),
      });
      const data = await r.json();
      const fallback = !!data.fallback;
      if (fallback) this.fallbacks++;
      this.lastModel = data.model || this.lastModel;
      this.lastLatency = Math.round(performance.now() - t0);
      for (const d of data.decisions || []) {
        if (!d || !d.id) continue;
        this.decisions.set(String(d.id), {
          intent: d.intent === 'rob' ? 'rob' : d.intent === 'kidnap' ? 'kidnap' : 'patrol',
          mood: d.mood || '平静',
          line: d.line || '',
          report: typeof d.report === 'boolean' ? d.report : null,
          ttl: AI_INTERVAL + 6,
        });
      }
      // 过期的决策移除，避免离开很久的市民一直保留旧意图
      for (const [id, d] of this.decisions) {
        d.ttl -= AI_INTERVAL;
        if (d.ttl <= 0) this.decisions.delete(id);
      }
      window.__AI__ = {
        calls: this.calls, fallbacks: this.fallbacks,
        model: this.lastModel, latency: this.lastLatency,
        configured: this.status.configured,
      };
    } catch (err) {
      this.fallbacks++;
      window.__AI__ = { calls: this.calls, fallbacks: this.fallbacks, error: String(err?.message || err) };
    } finally {
      this.busy = false;
    }
  }

  clear() {
    this.decisions.clear();
    this.timer = AI_INTERVAL * 0.5;
  }
}

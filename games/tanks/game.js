/* 坦克大作战 · 网页版 game.js v2
 * 新版：大坦克厚重手感 · 战役/生存/极速三种模式 · 剧情关卡 · 音效震动 · 手机触屏 · 清新主题
 * 依赖 maps.js（MAP_GRID / SPAWNS / PLAYER_SPAWN / BASE_POS / LEVEL_MAPS）和 audio.js（SFX）
 */
(function () {
  "use strict";

  // 安全的音效接口：即使 audio.js 未加载或缺少某个方法也不会崩
  const SFX = (function () {
    const real = (typeof window !== "undefined" && window.SFX) || {};
    const noop = function () {};
    return new Proxy(real, {
      get: function (t, p) { return (p in t) ? t[p] : noop; },
    });
  })();

  // ===================== 常量 =====================
  const TILE = 24;
  const GRID_W = typeof MAP_GRID !== "undefined" ? MAP_GRID : 26;
  const GRID_H = GRID_W;
  const CW = GRID_W * TILE;
  const CH = GRID_H * TILE;

  const DIRS = {
    UP: { x: 0, y: -1 },
    DOWN: { x: 0, y: 1 },
    LEFT: { x: -1, y: 0 },
    RIGHT: { x: 1, y: 0 },
  };
  const DIR_NAMES = ["UP", "DOWN", "LEFT", "RIGHT"];

  const TANK = TILE * 0.92; // 坦克比之前大一圈
  const HALF = TANK / 2;

  // 速度（单位：像素/秒）
  const PLAYER_SPEED = 122;    // 目标最大速度
  const PLAYER_ACCEL = 6.5;    // 加速/转向惯性系数
  const PLAYER_FRICTION = 9.0; // 停止时摩擦力
  const ENEMY_SPEED_MIN = 58;
  const ENEMY_SPEED_MAX = 86;
  const BULLET_SPEED = 320;

  const PLAYER_CD = 0.38;      // 玩家射击冷却
  const SHIELD_TIME = 7;       // 护盾持续时间
  const POWERUP_INTERVAL = 12; // 道具生成间隔
  const POWERUP_LIFE = 14;
  const MAX_POWERUPS = 3;
  const ENEMY_SPAWN_INTERVAL = 2.2;

  const T_EMPTY = 0, T_BRICK = 1, T_STEEL = 2, T_RIVER = 3, T_GRASS = 4, T_BASE = 5;
  const T_ICE = 6, T_LAVA = 7, T_SAND = 8, T_TP = 9, T_BOOST = 10, T_MINE = 11, T_CRATE = 12, T_REPAIR = 13;

  // 打击感 / 节奏调校
  const SHAKE_DECAY = 6;        // 屏幕震动衰减
  const COMBO_WINDOW = 2.2;     // 连击有效窗口（秒）
  const BULLETTIME_DUR = 1.6;   // 子弹时间持续
  const BULLETTIME_CD = 9;      // 子弹时间冷却
  const MINE_DMG = 2;           // 地雷伤害（条）
  const LAVA_DPS = 1.4;         // 岩浆每秒伤害
  const BOSS_HP = 26;           // Boss 血量（命中次数）

  const C = {
    brick: "#d27d50", brickEdge: "#b56139",
    steel: "#aebccf", steelEdge: "#7c8ba0",
    river: "#4ba3e8", river2: "#9bd6ff",
    grass: "#68cc7d", grassDark: "#42a85a",
    base: "#ffcf3f",
    player: "#ffce3f", playerEdge: "#c78c00",
    enemy: "#6fd96f", enemyEdge: "#2d8a2d",
    enemyTank: "#ff7a7a", enemyTankEdge: "#d34a4a",
    bullet: "#ffe27a", bulletEnemy: "#ff9a9a",
    shield: "#5fd0ff",
    ice: "#bfe8f7", iceEdge: "#8fd0ea",
    lava: "#ff6a2b", lava2: "#ffb347",
    sand: "#e6d39a", sandEdge: "#c9b06a",
    tp: "#8a5cff", tp2: "#c9b6ff",
    boost: "#5fe0a0", boostEdge: "#2fae74",
    mine: "#d23a3a",
    crate: "#c89a46", crateEdge: "#9c7530",
    repair: "#39d98a",
    boss: "#9b5cff", bossEdge: "#5e2bb0",
  };

  // ===================== 工具函数 =====================
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function choice(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function tileBlockedForTank(v) {
    return v === T_BRICK || v === T_STEEL || v === T_RIVER || v === T_BASE || v === T_CRATE;
  }
  function tileBlocksBullet(v) {
    return v === T_BRICK || v === T_STEEL || v === T_BASE || v === T_CRATE;
  }

  // ===================== 全局状态 =====================
  let canvas, ctx;
  let state = "home"; // home | intro | playing | paused | levelclear | win | lose | survive-over | time-win
  let mode = "campaign"; // campaign | survival | timeattack
  let levelIndex = 0;
  let grid = [];
  let player = null;
  let enemies = [], bullets = [], powerups = [];
  let base = { x: 0, y: 0, alive: true };
  let score = 0;
  let enemiesSpawned = 0;
  let spawnTimer = 0;
  let powerupTimer = 0;
  let lastTime = 0;
  let keys = {};
  let enemyIdSeq = 1;
  let touchActive = {};
  let flashMsg = "", flashTimer = 0;
  let survivalWave = 1, survivalKills = 0;
  let timerStart = 0, timerElapsed = 0;
  let bgImages = [];
  let shake = 0;            // 屏幕震动强度
  let comboCount = 0, comboTimer = 0;  // 连击
  let slowmo = 0;          // 子弹时间剩余
  let btCooldown = 0;      // 子弹时间冷却
  let floatTexts = [];     // 漂浮文字（得分/提示）
  let tpPair = [];         // 传送门成对坐标
  let bossRef = null;      // 当前 Boss 引用
  let goldenUnlocked = false;
  const ORIGINAL_TOTALS = LEVEL_MAPS.map((l) => ({ enemyTotal: l.enemyTotal, maxAlive: l.maxAlive }));
  function resetLevelData() {
    LEVEL_MAPS.forEach((l, i) => {
      l.enemyTotal = ORIGINAL_TOTALS[i].enemyTotal;
      l.maxAlive = ORIGINAL_TOTALS[i].maxAlive;
    });
  }
  function setModeHint(text) {
    const el = document.getElementById("mode-hint");
    if (el) el.textContent = text;
  }

  // ===================== 实体类 =====================
  class Tank {
    constructor(cx, cy, isPlayer) {
      this.cx = cx; this.cy = cy;
      this.dir = isPlayer ? "UP" : "DOWN";
      this.isPlayer = isPlayer;
      this.vx = 0; this.vy = 0;
      this.speed = isPlayer ? PLAYER_SPEED : rand(ENEMY_SPEED_MIN, ENEMY_SPEED_MAX);
      this.cooldown = 0;
      this.shield = 0;
      this.power = 0;
      this.alive = true;
      this.hitFlash = 0;
      this.lives = isPlayer ? 3 : 1;
      this.hp = 1;
      this.muzzle = 0;
      this.isBoss = false;
      this.golden = false;
      this.repairCd = 0;
      if (!isPlayer) {
        this.aiTimer = rand(0.4, 1.4);
        this.shootTimer = rand(0.8, 2.2);
        this.kind = Math.random() < 0.45 ? "tank" : "normal";
      }
    }
    get left() { return this.cx - HALF; }
    get top() { return this.cy - HALF; }
    get right() { return this.cx + HALF; }
    get bottom() { return this.cy + HALF; }
  }

  class Bullet {
    constructor(cx, cy, dir, owner, power) {
      this.cx = cx; this.cy = cy; this.dir = dir;
      this.owner = owner;
      this.power = power || 0;
      this.alive = true;
      this.size = 5;
    }
  }

  class PowerUp {
    constructor(cx, cy, type) {
      this.cx = cx; this.cy = cy;
      this.type = type;
      this.life = POWERUP_LIFE;
      this.alive = true;
      this.bob = Math.random() * Math.PI * 2;
    }
  }

  // ===================== 关卡加载 =====================
  function tileAt(px, py) {
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    if (tx < 0 || ty < 0 || tx >= GRID_W || ty >= GRID_H) return T_STEEL; // 越界当钢墙
    return grid[ty][tx];
  }

  function addFloat(x, y, text, color) {
    floatTexts.push({ x: x, y: y, text: text, color: color || "#fff", life: 0.9, vy: -22 });
  }
  function onEnemyKilled(e, byPlayer) {
    if (byPlayer) {
      comboCount++; comboTimer = COMBO_WINDOW;
      const mult = 1 + Math.floor((comboCount - 1) / 3);
      const gain = 100 * mult;
      score += gain; survivalKills++;
      addFloat(e.cx, e.cy, "+" + gain + (mult > 1 ? (" x" + mult) : ""), "#ffe27a");
      if (comboCount > 1 && typeof SFX !== "undefined") SFX.combo(comboCount);
      if (comboCount >= 3) flash("🔥 连击 x" + comboCount + "！");
    }
    if (e.golden && !goldenUnlocked) {
      goldenUnlocked = true;
      score += 1000;
      addFloat(e.cx, e.cy, "🐾 黄金坦克 +1000", "#ffd700");
      flash("🐾 隐藏彩蛋解锁：L.大王黄金坦克！");
    }
  }
  function spawnBoss() {
    const b = new Tank(13 * TILE + TILE / 2, 5 * TILE + TILE / 2, false);
    b.isBoss = true; b.hp = BOSS_HP; b.speed = 30; b.lives = 1;
    b.bossTimer = 1.2; b.size = 11;
    enemies.push(b); enemiesSpawned = 1; bossRef = b;
    flash("⚠ 钢铁巨兽登场！");
  }
  // Boss 网格可走判定：砖/钢/河/基地/木箱阻挡；地雷也避开（踩到会秒杀 Boss）
  function bossWalkable(x, y) {
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return false;
    const v = grid[y][x];
    return !(v === T_BRICK || v === T_STEEL || v === T_RIVER || v === T_BASE || v === T_CRATE || v === T_MINE);
  }
  // 目标导向寻路：以玩家格为源做 BFS 得到每格到玩家的距离场，Boss 每帧贪心走向更近的邻居，
  // 平局时优先主轴方向（朝玩家更近的轴），从而真正"绕墙并逼近玩家"而非卡在局部最小。
  function bossNextStep(sx, sy, gx, gy) {
    if (sx === gx && sy === gy) return null;
    const W = GRID_W, key = (x, y) => y * W + x;
    const dist = new Map(); dist.set(key(gx, gy), 0);
    const q = [[gx, gy]]; let qi = 0;
    while (qi < q.length) {
      const [x, y] = q[qi++];
      const d = dist.get(key(x, y));
      const nb = [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]];
      for (const [nx, ny] of nb) {
        if (!bossWalkable(nx, ny)) continue;
        const k = key(nx, ny);
        if (dist.has(k)) continue;
        dist.set(k, d + 1); q.push([nx, ny]);
      }
    }
    const dxg = gx - sx, dyg = gy - sy;
    const primaryX = Math.abs(dxg) >= Math.abs(dyg); // 主轴：剩余水平距离更大则优先水平
    const cand = [
      [sx, sy - 1, "UP"], [sx, sy + 1, "DOWN"],
      [sx - 1, sy, "LEFT"], [sx + 1, sy, "RIGHT"],
    ];
    let best = null, bestD = Infinity, bestAxis = false;
    for (const [nx, ny, dir] of cand) {
      if (!bossWalkable(nx, ny)) continue;
      const d = dist.get(key(nx, ny));
      if (d === undefined) continue; // 不可达
      const axisMatch = (dir === "LEFT" || dir === "RIGHT") ? primaryX : !primaryX;
      if (d < bestD || (d === bestD && axisMatch && !bestAxis)) {
        bestD = d; best = { x: nx, y: ny }; bestAxis = axisMatch;
      }
    }
    return best;
  }
  function updateBoss(e, dt) {
    e.muzzle = Math.max(0, e.muzzle - dt);
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    const sx = Math.floor(e.cx / TILE), sy = Math.floor(e.cy / TILE);
    const gx = Math.floor(player.cx / TILE), gy = Math.floor(player.cy / TILE);
    const step = bossNextStep(sx, sy, gx, gy);
    let dx = player.cx - e.cx, dy = player.cy - e.cy;
    if (step) {
      const tx = step.x * TILE + TILE / 2, ty = step.y * TILE + TILE / 2;
      const ax = tx - e.cx, ay = ty - e.cy;
      const len = Math.hypot(ax, ay) || 1;
      dx = ax / len; dy = ay / len;   // 朝 BFS 下一格中心前进
    }
    const dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "LEFT" : "RIGHT") : (dy < 0 ? "UP" : "DOWN");
    const d = DIRS[dir];
    tryMoveTank(e, d.x * e.speed * dt, d.y * e.speed * dt);
    e.dir = dir;
    e.bossTimer -= dt;
    if (e.bossTimer <= 0) {
      e.bossTimer = 1.0; e.muzzle = 0.1;
      const spread = e.hp < BOSS_HP * 0.4 ? ["UP", "DOWN", "LEFT", "RIGHT"] : ["UP", "LEFT", "RIGHT"];
      for (const a of spread) {
        const d2 = DIRS[a];
        bullets.push(new Bullet(e.cx + d2.x * (HALF + 10), e.cy + d2.y * (HALF + 10), a, "enemy", 0));
      }
      if (typeof SFX !== "undefined") SFX.shoot();
    }
  }
  function applyTerrain(t, dt) {
    t._onIce = false; t._slow = 1; t._boost = false;
    t._tpCd = Math.max(0, (t._tpCd || 0) - dt);
    const tx = Math.floor(t.cx / TILE), ty = Math.floor(t.cy / TILE);
    if (tx < 0 || ty < 0 || tx >= GRID_W || ty >= GRID_H) return;
    const v = grid[ty][tx];
    if (v === T_ICE) t._onIce = true;
    else if (v === T_SAND) t._slow = 0.5;
    else if (v === T_BOOST) t._boost = true;
    else if (v === T_LAVA) {
      if (!t.isBoss) {
        if (t.isPlayer) hurtByTerrain(t, LAVA_DPS * dt);
        else { t.hp -= LAVA_DPS * dt; if (t.hp <= 0) { t.alive = false; onEnemyKilled(t, true); } }
      }
    }
    else if (v === T_REPAIR && t.isPlayer) {
      if (t.lives < 3) t.lives = Math.min(3, t.lives + 0.03);
    }
    else if (v === T_MINE && t._tpCd <= 0) {
      grid[ty][tx] = T_EMPTY;
      if (typeof SFX !== "undefined") SFX.explosion();
      shake = Math.max(shake, 9);
      addFloat(t.cx, t.cy, "💥", "#ff7a7a");
      if (t.isPlayer) hurtByTerrain(t, MINE_DMG);
      else { t.alive = false; onEnemyKilled(t, true); }
    }
    else if (v === T_TP && tpPair.length && t._tpCd <= 0) {
      for (const pair of tpPair) {
        const a = pair[0], b = pair[1];
        if (Math.abs(t.cx - a.x) < TILE * 0.5 && Math.abs(t.cy - a.y) < TILE * 0.5) { t.cx = b.x; t.cy = b.y; t._tpCd = 0.6; break; }
        if (Math.abs(t.cx - b.x) < TILE * 0.5 && Math.abs(t.cy - b.y) < TILE * 0.5) { t.cx = a.x; t.cy = a.y; t._tpCd = 0.6; break; }
      }
    }
  }
  function hurtByTerrain(t, amount) {
    if (t.shield > 0) return;
    t.lives -= amount; t.hitFlash = 0.3;
    if (typeof SFX !== "undefined") SFX.damage();
    if (t.lives <= 0) { t.alive = false; onLose("你的坦克在地形中损毁，生命耗尽！"); }
    updateHUD();
  }

  function loadLevel(i) {
    const lv = LEVEL_MAPS[i];
    grid = lv.grid.map((r) => r.slice());
    base = { x: lv.base.x, y: lv.base.y, alive: true };
    enemies = []; bullets = []; powerups = [];
    enemiesSpawned = 0;
    spawnTimer = 0.6;
    powerupTimer = POWERUP_INTERVAL;
    shake = 0; comboCount = 0; comboTimer = 0; slowmo = 0; btCooldown = 0;
    floatTexts = []; bossRef = null;
    player = new Tank(lv.player.x * TILE + TILE / 2, lv.player.y * TILE + TILE / 2, true);
    player.lives = 3; player.dir = "UP"; player.vx = 0; player.vy = 0;
    // 收集传送门成对坐标
    tpPair = [];
    const pads = [];
    for (let y = 0; y < GRID_H; y++)
      for (let x = 0; x < GRID_W; x++)
        if (grid[y][x] === T_TP) pads.push({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 });
    for (let k = 0; k + 1 < pads.length; k += 2) tpPair.push([pads[k], pads[k + 1]]);
    if (lv.boss) spawnBoss(lv);
    updateHUD();
  }

  function spawnEnemy() {
    const lv = LEVEL_MAPS[levelIndex];
    if (enemiesSpawned >= lv.enemyTotal && mode !== "survival") return;
    if (enemies.length >= lv.maxAlive) return;
    const spawns = lv.spawns;
    const free = spawns.filter((s) => {
      const px = s.x * TILE + TILE / 2, py = s.y * TILE + TILE / 2;
      return !enemies.concat(player).some((t) => t.alive && Math.abs(t.cx - px) < TILE && Math.abs(t.cy - py) < TILE);
    });
    const sp = free.length ? choice(free) : choice(spawns);
    const e = new Tank(sp.x * TILE + TILE / 2, sp.y * TILE + TILE / 2, false);
    e.id = enemyIdSeq++;
    if (Math.random() < 0.05) { e.golden = true; e.speed = 110; } // 5% 概率黄金坦克彩蛋
    enemies.push(e);
    enemiesSpawned++;
  }

  function spawnPowerUp() {
    if (powerups.length >= MAX_POWERUPS) return;
    for (let tries = 0; tries < 30; tries++) {
      const x = Math.floor(rand(1, GRID_W - 1));
      const y = Math.floor(rand(1, GRID_H - 1));
      const v = grid[y][x];
      if (v === T_EMPTY || v === T_GRASS) {
        const type = Math.random() < 0.12 ? "curse" : choice(["star", "shield", "bomb"]);
        powerups.push(new PowerUp(x * TILE + TILE / 2, y * TILE + TILE / 2, type));
        return;
      }
    }
  }

  // ===================== 移动 / 碰撞 =====================
  function tryMoveTank(t, dx, dy) {
    const nl = t.left + dx, nt = t.top + dy;
    const nr = nl + TANK, nb = nt + TANK;
    if (nl < 0 || nt < 0 || nr > CW || nb > CH) return false;
    const corners = [[nl, nt], [nr - 0.1, nt], [nl, nb - 0.1], [nr - 0.1, nb - 0.1]];
    for (const [cx, cy] of corners) {
      if (tileBlockedForTank(tileAt(cx, cy))) return false;
    }
    const others = enemies.concat(player);
    for (const o of others) {
      if (o === t || !o.alive) continue;
      if (rectsOverlap(nl, nt, TANK, TANK, o.left, o.top, TANK, TANK)) return false;
    }
    t.cx += dx; t.cy += dy;
    return true;
  }

  function fire(t) {
    if (typeof SFX !== "undefined") SFX.shoot();
    const d = DIRS[t.dir];
    const bx = t.cx + d.x * (HALF + 5);
    const by = t.cy + d.y * (HALF + 5);
    bullets.push(new Bullet(bx, by, t.dir, t.isPlayer ? "player" : "enemy", t.power || 0));
    t.cooldown = t.isPlayer ? PLAYER_CD : 0.6;
  }

  // ===================== 更新 =====================
  function update(dt) {
    if (state !== "playing") return;

    if (mode === "timeattack") {
      timerElapsed = (Date.now() - timerStart) / 1000;
    }

    const edt = slowmo > 0 ? dt * 0.35 : dt;  // 子弹时间：敌人/子弹减速，玩家照常
    updatePlayer(dt);
    for (const e of enemies) if (e.alive) updateEnemy(e, edt);
    updateBullets(edt);
    updatePowerUps(dt);

    if (slowmo > 0) slowmo = Math.max(0, slowmo - dt);
    if (comboTimer > 0) { comboTimer -= dt; if (comboTimer <= 0) comboCount = 0; }
    if (shake > 0) shake = Math.max(0, shake - SHAKE_DECAY * dt);
    if (player) player.curse = Math.max(0, (player.curse || 0) - dt);
    for (const f of floatTexts) { f.life -= dt; f.y += f.vy * dt; }
    floatTexts = floatTexts.filter((f) => f.life > 0);

    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnEnemy();
      spawnTimer = ENEMY_SPAWN_INTERVAL;
    }
    powerupTimer -= dt;
    if (powerupTimer <= 0) {
      spawnPowerUp();
      powerupTimer = POWERUP_INTERVAL;
    }

    enemies = enemies.filter((e) => e.alive);
    bullets = bullets.filter((b) => b.alive);
    powerups = powerups.filter((p) => p.alive);

    // 过关判定
    if (mode === "campaign") {
      const lv = LEVEL_MAPS[levelIndex];
      if (enemiesSpawned >= lv.enemyTotal && enemies.length === 0) {
        onLevelClear();
      }
    } else if (mode === "survival") {
      const lv = LEVEL_MAPS[levelIndex];
      if (enemiesSpawned >= lv.enemyTotal && enemies.length === 0) {
        // 进入下一波
        survivalWave++;
        enemiesSpawned = 0;
        lv.enemyTotal = 10 + survivalWave * 2; // 每波增多
        lv.maxAlive = Math.min(8, 3 + Math.floor(survivalWave / 2));
        spawnTimer = 1.0;
        flash("第 " + survivalWave + " 波敌军来袭！");
      }
    } else if (mode === "timeattack") {
      const lv = LEVEL_MAPS[levelIndex];
      if (enemiesSpawned >= lv.enemyTotal && enemies.length === 0) {
        if (levelIndex >= LEVEL_MAPS.length - 1) {
          onTimeWin();
        } else {
          onLevelClear();
        }
      }
    } else if (mode === "boss") {
      const lv = LEVEL_MAPS[levelIndex];
      if (enemiesSpawned >= lv.enemyTotal && enemies.length === 0) onBossWin();
    }
    updateHUD();
  }

  function updatePlayer(dt) {
    const p = player;
    if (!p || !p.alive) return;
    p.cooldown = Math.max(0, p.cooldown - dt);
    p.shield = Math.max(0, p.shield - dt);
    p.hitFlash = Math.max(0, p.hitFlash - dt);
    p.muzzle = Math.max(0, p.muzzle - dt);
    btCooldown = Math.max(0, btCooldown - dt);

    // 子弹时间（主动触发，冷却中）
    if ((keys["KeyL"] || keys["ShiftLeft"] || touchActive["bt"]) && btCooldown === 0) {
      slowmo = BULLETTIME_DUR; btCooldown = BULLETTIME_CD;
      if (typeof SFX !== "undefined") SFX.bulletTime();
      flash("⏳ 子弹时间！");
    }

    let ax = 0, ay = 0;
    if (keys["KeyW"] || keys["ArrowUp"] || touchActive["ArrowUp"]) ay -= 1;
    if (keys["KeyS"] || keys["ArrowDown"] || touchActive["ArrowDown"]) ay += 1;
    if (keys["KeyA"] || keys["ArrowLeft"] || touchActive["ArrowLeft"]) ax -= 1;
    if (keys["KeyD"] || keys["ArrowRight"] || touchActive["ArrowRight"]) ax += 1;

    if ((p.curse || 0) > 0) { ax = -ax; ay = -ay; }  // 诅咒：反向操控

    // 朝向：按最新按下的方向键决定，八向时优先 y 轴
    if (ax !== 0 || ay !== 0) {
      let dir = null;
      if (Math.abs(ay) >= Math.abs(ax)) {
        if (ay < 0) dir = "UP"; else if (ay > 0) dir = "DOWN";
      } else {
        if (ax < 0) dir = "LEFT"; else if (ax > 0) dir = "RIGHT";
      }
      if (dir) p.dir = dir;
    }

    const len = Math.hypot(ax, ay);
    if (len > 1) { ax /= len; ay /= len; }
    const spd = p.speed * (p._slow || 1) * (p._boost ? 1.8 : 1);
    const fric = p._onIce ? PLAYER_FRICTION * 0.12 : PLAYER_FRICTION;
    const acc = p._onIce ? PLAYER_ACCEL * 0.5 : PLAYER_ACCEL;
    if (ax !== 0 || ay !== 0) {
      p.vx += (ax * spd - p.vx) * Math.min(1, acc * dt);
      p.vy += (ay * spd - p.vy) * Math.min(1, acc * dt);
    } else {
      p.vx += (0 - p.vx) * Math.min(1, fric * dt);
      p.vy += (0 - p.vy) * Math.min(1, fric * dt);
      if (Math.abs(p.vx) < 0.8) p.vx = 0;
      if (Math.abs(p.vy) < 0.8) p.vy = 0;
    }

    tryMoveTank(p, p.vx * dt, p.vy * dt);
    applyTerrain(p, dt);

    if ((keys["Space"] || keys["KeyJ"] || touchActive["Space"]) && p.cooldown === 0) fire(p);
  }

  function updateEnemy(e, dt) {
    if (e.isBoss) { updateBoss(e, dt); return; }
    e.cooldown = Math.max(0, e.cooldown - dt);
    e.shield = Math.max(0, e.shield - dt);
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.aiTimer -= dt;
    e.shootTimer -= dt;

    if (e.aiTimer <= 0) {
      e.aiTimer = rand(0.5, 1.6);
      const target = Math.random() < 0.65 ? base : player;
      const opts = [];
      if (target) {
        if (target.cx < e.cx - TILE) opts.push("LEFT");
        if (target.cx > e.cx + TILE) opts.push("RIGHT");
        if (target.cy < e.cy - TILE) opts.push("UP");
        if (target.cy > e.cy + TILE) opts.push("DOWN");
      }
      if (opts.length && Math.random() < 0.7) e.dir = choice(opts);
      else e.dir = choice(DIR_NAMES);
    }

    const d = DIRS[e.dir];
    const tx = d.x * e.speed, ty = d.y * e.speed;
    e.vx += (tx - e.vx) * Math.min(1, 4 * dt);
    e.vy += (ty - e.vy) * Math.min(1, 4 * dt);

    if (!tryMoveTank(e, e.vx * dt, e.vy * dt)) {
      const shuffled = DIR_NAMES.slice().sort(() => Math.random() - 0.5);
      for (const nd of shuffled) {
        const nd2 = DIRS[nd];
        if (tryMoveTank(e, nd2.x * e.speed * dt, nd2.y * e.speed * dt)) { e.dir = nd; break; }
      }
    }

    if (e.shootTimer <= 0) {
      e.shootTimer = rand(0.9, 2.3);
      if (Math.random() < 0.4) e.dir = choice(DIR_NAMES);
      fire(e);
    }
    applyTerrain(e, dt);
  }

  function updateBullets(dt) {
    for (const b of bullets) {
      if (!b.alive) continue;
      const d = DIRS[b.dir];
      const steps = 2;
      const step = (BULLET_SPEED * dt) / steps;
      for (let s = 0; s < steps && b.alive; s++) {
        b.cx += d.x * step; b.cy += d.y * step;
        if (b.cx < 0 || b.cy < 0 || b.cx > CW || b.cy > CH) { b.alive = false; break; }
        const v = tileAt(b.cx, b.cy);
        if (v === T_BRICK) {
          const tx = Math.floor(b.cx / TILE), ty = Math.floor(b.cy / TILE);
          grid[ty][tx] = T_EMPTY;
          b.alive = false; break;
        }
        if (v === T_STEEL) {
          if (b.power >= 1) {
            const tx = Math.floor(b.cx / TILE), ty = Math.floor(b.cy / TILE);
            grid[ty][tx] = T_EMPTY;
          }
          b.alive = false; break;
        }
        if (v === T_CRATE) {
          const tx = Math.floor(b.cx / TILE), ty = Math.floor(b.cy / TILE);
          grid[ty][tx] = T_EMPTY;
          score += 30;
          if (Math.random() < 0.4) powerups.push(new PowerUp(tx * TILE + TILE / 2, ty * TILE + TILE / 2, choice(["star", "shield", "bomb", "curse"])));
          b.alive = false; break;
        }
        if (v === T_BASE) {
          b.alive = false;
          if (mode !== "boss") { base.alive = false; onLose("基地被摧毁！"); }
          break;
        }
      }
      if (!b.alive) continue;
      if (b.owner === "player") {
        for (const e of enemies) {
          if (e.alive && rectsOverlap(b.cx - b.size, b.cy - b.size, b.size * 2, b.size * 2, e.left, e.top, TANK, TANK)) {
            if (e.isBoss) {
              e.hp -= 1; e.hitFlash = 0.12; b.alive = false;
              if (typeof SFX !== "undefined") SFX.hit();
              addFloat(b.cx, b.cy - 6, "-1", "#fff");
              if (e.hp <= 0) { e.alive = false; onEnemyKilled(e, true); score += 2000; shake = Math.max(shake, 10); }
              break;
            }
            e.alive = false; b.alive = false;
            if (typeof SFX !== "undefined") SFX.explosion();
            shake = Math.max(shake, 4);
            onEnemyKilled(e, true);
            break;
          }
        }
      } else {
        const p = player;
        if (p && p.alive && p.shield <= 0 && rectsOverlap(b.cx - b.size, b.cy - b.size, b.size * 2, b.size * 2, p.left, p.top, TANK, TANK)) {
          b.alive = false;
          hitPlayer();
        }
      }
    }
    // 子弹互消
    for (let i = 0; i < bullets.length; i++) {
      for (let j = i + 1; j < bullets.length; j++) {
        const a = bullets[i], b = bullets[j];
        if (!a.alive || !b.alive || a.owner === b.owner) continue;
        if (rectsOverlap(a.cx - a.size, a.cy - a.size, a.size * 2, a.size * 2, b.cx - b.size, b.cy - b.size, b.size * 2, b.size * 2)) {
          a.alive = false; b.alive = false;
        }
      }
    }
  }

  function updatePowerUps(dt) {
    const p = player;
    for (const pu of powerups) {
      if (!pu.alive) continue;
      pu.life -= dt;
      pu.bob += dt * 4;
      if (pu.life <= 0) { pu.alive = false; continue; }
      if (p && p.alive && rectsOverlap(pu.cx - TILE / 2, pu.cy - TILE / 2, TILE, TILE, p.left, p.top, TANK, TANK)) {
        applyPowerUp(pu.type);
        pu.alive = false;
      }
    }
  }

  function applyPowerUp(type) {
    const p = player;
    if (type === "star") {
      p.power = Math.min(2, p.power + 1);
      flash("升级！炮弹可击破钢墙");
    } else if (type === "shield") {
      p.shield = SHIELD_TIME;
      flash("获得护盾！");
    } else if (type === "bomb") {
      let killed = 0;
      for (const e of enemies) { if (e.alive) { e.alive = false; killed++; } }
      score += killed * 80;
      survivalKills += killed;
      flash("清屏炸弹！消灭 " + killed + " 辆敌军");
    } else if (type === "curse") {
      p.curse = 6;
      flash("💀 诅咒道具！操控反转 6 秒");
    }
    if (typeof SFX !== "undefined") SFX.powerup(type);
    updateHUD();
  }

  function hitPlayer() {
    const p = player;
    if (p.shield > 0) return;
    p.lives -= 1;
    p.hitFlash = 0.3;
    if (typeof SFX !== "undefined") SFX.damage();
    if (p.lives <= 0) {
      p.alive = false;
      onLose("你的坦克被击毁，生命耗尽！");
    } else {
      const spawn = LEVEL_MAPS[levelIndex].player;
      p.cx = spawn.x * TILE + TILE / 2;
      p.cy = spawn.y * TILE + TILE / 2;
      p.dir = "UP"; p.vx = 0; p.vy = 0; p.shield = 2.5;
    }
    updateHUD();
  }

  // ===================== 状态切换 =====================
  function onLevelClear() {
    score += 500 * (levelIndex + 1);
    if (mode === "timeattack" && levelIndex < LEVEL_MAPS.length - 1) {
      state = "levelclear";
      const name = LEVEL_MAPS[levelIndex + 1].name;
      showOverlay("✅ 第 " + (levelIndex + 1) + " 关完成", "用时 " + formatTime(timerElapsed) + "\n下一关：" + name, [
        { label: "进入下一关", cls: "", fn: nextLevel },
        { label: "返回主页", cls: "secondary", fn: toMenu },
      ]);
      return;
    }
    if (levelIndex >= LEVEL_MAPS.length - 1) {
      onWin();
    } else {
      state = "levelclear";
      showOverlay("✅ 第 " + (levelIndex + 1) + " 关完成", "当前得分：" + score + "\n准备进入：" + LEVEL_MAPS[levelIndex + 1].name, [
        { label: "进入下一关", cls: "", fn: nextLevel },
        { label: "返回主页", cls: "secondary", fn: toMenu },
      ]);
    }
  }

  function onWin() {
    if (typeof SFX !== "undefined") SFX.win();
    state = "win";
    if (mode === "timeattack") {
      const total = formatTime(timerElapsed);
      const best = saveBestTime(timerElapsed);
      showOverlay("🏆 极速挑战通关！", "总用时：" + total + "\n最佳记录：" + best + "\n最终得分：" + score, [
        { label: "再挑战一次", cls: "", fn: startTimeAttack },
        { label: "返回主页", cls: "secondary", fn: toMenu },
      ]);
    } else {
      showOverlay("🏆 战役通关！", "你守护了基地，击败了全部 " + LEVEL_MAPS.length + " 关敌人！\n最终得分：" + score, [
        { label: "再玩一次", cls: "", fn: startCampaign },
        { label: "返回主页", cls: "secondary", fn: toMenu },
      ]);
    }
  }

  function onTimeWin() {
    if (typeof SFX !== "undefined") SFX.win();
    state = "time-win";
    const total = formatTime(timerElapsed);
    const best = saveBestTime(timerElapsed);
    showOverlay("🏆 极速挑战通关！", "总用时：" + total + "\n最佳记录：" + best + "\n最终得分：" + score, [
      { label: "再挑战一次", cls: "", fn: startTimeAttack },
      { label: "返回主页", cls: "secondary", fn: toMenu },
    ]);
  }

  function onLose(reason) {
    if (state === "lose") return;
    if (typeof SFX !== "undefined") SFX.lose();
    state = "lose";
    let desc = reason;
    if (mode === "survival") {
      desc += "\n生存波数：" + survivalWave + " · 歼灭敌军：" + survivalKills;
    }
    desc += "\n最终得分：" + score;
    showOverlay("💥 任务失败", desc, [
      { label: "重新开始", cls: "", fn: mode === "campaign" ? startCampaign : mode === "survival" ? startSurvival : startTimeAttack },
      { label: "返回主页", cls: "secondary", fn: toMenu },
    ]);
  }

  function saveBestTime(t) {
    try {
      const key = "tankbattle_best_time";
      const prev = localStorage.getItem(key);
      const best = prev ? Math.min(parseFloat(prev), t) : t;
      localStorage.setItem(key, best);
      return formatTime(best);
    } catch (e) {
      return formatTime(t);
    }
  }

  function getBestTime() {
    try {
      const v = localStorage.getItem("tankbattle_best_time");
      return v ? formatTime(parseFloat(v)) : "暂无";
    } catch (e) { return "暂无"; }
  }

  function formatTime(s) {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    const ms = Math.floor((s % 1) * 100);
    return (m ? m + ":" : "") + (sec < 10 ? "0" : "") + sec + "." + (ms < 10 ? "0" : "") + ms;
  }

  // ===================== 模式入口 =====================
  function startCampaign() {
    mode = "campaign";
    score = 0;
    levelIndex = 0;
    resetLevelData();
    setModeHint("战役模式：消灭本关所有敌人，保护鹰巢不被摧毁。");
    showGameScreen();
    showLevelIntro(0);
  }

  function startSurvival() {
    mode = "survival";
    score = 0;
    levelIndex = 0;
    survivalWave = 1;
    survivalKills = 0;
    resetLevelData();
    // 生存模式固定用第一关地图但参数递增
    const lv = LEVEL_MAPS[0];
    lv.enemyTotal = 10;
    lv.maxAlive = 3;
    setModeHint("无尽生存：守住基地，敌军一波接一波，挑战最高歼灭数与分数。");
    showGameScreen();
    showOverlay("🌊 无尽生存", "敌军会一波接一波涌来。\n守住基地，尽可能多歼灭、多得分！", [
      { label: "开始战斗", cls: "", fn: beginSurvival },
      { label: "返回主页", cls: "secondary", fn: toMenu },
    ]);
  }

  function beginSurvival() {
    loadLevel(0);
    state = "playing";
    hideOverlay();
  }

  function startTimeAttack() {
    mode = "timeattack";
    score = 0;
    levelIndex = 0;
    resetLevelData();
    timerStart = Date.now();
    timerElapsed = 0;
    setModeHint("极速挑战：一口气连闯 6 关，计时从第一关开始。");
    showGameScreen();
    showOverlay("⏱ 极速挑战", "挑战一口气连过 6 关的最快用时！\n最佳记录：" + getBestTime(), [
      { label: "开始计时", cls: "", fn: beginTimeAttack },
      { label: "返回主页", cls: "secondary", fn: toMenu },
    ]);
  }

  function beginTimeAttack() {
    timerStart = Date.now();
    loadLevel(0);
    state = "playing";
    hideOverlay();
  }

  function startBoss() {
    mode = "boss";
    score = 0;
    levelIndex = (typeof BOSS_LEVEL !== "undefined") ? BOSS_LEVEL : (LEVEL_MAPS.length - 1);
    setModeHint("Boss 挑战：用炮弹轰击钢铁巨兽 26 次即可获胜！注意躲避它的多向炮火，用四角加速带走位、底部维修点回血。");
    showGameScreen();
    showOverlay("🐉 Boss 挑战", "终焉之主「钢铁巨兽」降临竞技场！\n它装甲厚重、多炮塔齐射，瞄准核心弱点打碎它！", [
      { label: "开战", cls: "", fn: beginBoss },
      { label: "返回主页", cls: "secondary", fn: toMenu },
    ]);
  }
  function beginBoss() {
    loadLevel(levelIndex);
    state = "playing";
    hideOverlay();
  }
  function onBossWin() {
    if (typeof SFX !== "undefined") SFX.win();
    state = "win";
    showOverlay("🏆 击败钢铁巨兽！", "你赢下了这场史诗决战！\n最终得分：" + score, [
      { label: "再战一次", cls: "", fn: startBoss },
      { label: "返回主页", cls: "secondary", fn: toMenu },
    ]);
  }

  function nextLevel() {
    levelIndex++;
    if (mode === "timeattack") {
      loadLevel(levelIndex);
      state = "playing";
      hideOverlay();
    } else {
      showLevelIntro(levelIndex);
    }
  }

  function showLevelIntro(i) {
    levelIndex = i;
    const lv = LEVEL_MAPS[i];
    state = "intro";
    loadLevel(i); // 先加载，让背景图和基地都就位
    draw();
    showOverlay("第 " + (i + 1) + " 关：" + lv.name, lv.story + "\n\n胜利目标：" + lv.tip, [
      { label: "开始战斗", cls: "", fn: () => { state = "playing"; hideOverlay(); } },
      { label: "返回主页", cls: "secondary", fn: toMenu },
    ]);
  }

  function toMenu() {
    state = "home";
    showHome();
  }

  // ===================== 暂停 =====================
  function togglePause() {
    if (state === "playing") {
      state = "paused";
      showOverlay("⏸ 已暂停", "按 P / Esc 继续，或点击下方按钮", [
        { label: "继续游戏", cls: "", fn: resume },
        { label: "重新开始", cls: "secondary", fn: mode === "campaign" ? startCampaign : mode === "survival" ? startSurvival : startTimeAttack },
        { label: "返回主页", cls: "secondary", fn: toMenu },
      ]);
    } else if (state === "paused") {
      resume();
    }
  }
  function resume() { if (state === "paused") { state = "playing"; hideOverlay(); } }

  // ===================== 渲染 =====================
  function draw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, CW, CH);

    // 背景图
    const bg = bgImages[levelIndex];
    if (bg && bg.complete) {
      ctx.drawImage(bg, 0, 0, CW, CH);
    } else {
      ctx.fillStyle = "#e6eef5";
      ctx.fillRect(0, 0, CW, CH);
    }

    ctx.save();
    if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

    // 非草瓦片
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const v = grid[y][x];
        if (v === T_GRASS || v === T_EMPTY) continue;
        drawTile(x, y, v);
      }
    }

    for (const pu of powerups) if (pu.alive) drawPowerUp(pu);
    for (const b of bullets) if (b.alive) drawBullet(b);
    if (player && player.alive) drawTank(player, true);
    for (const e of enemies) if (e.alive) drawTank(e, false);
    drawBase();

    // 草地覆盖在上层
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        if (grid[y][x] === T_GRASS) drawGrass(x, y);
      }
    }

    ctx.restore(); // 结束震动位移

    // 子弹时间暗角
    if (slowmo > 0) {
      ctx.fillStyle = "rgba(60,120,200,0.12)";
      ctx.fillRect(0, 0, CW, CH);
    }

    // Boss 血条（屏幕空间）
    if (bossRef && bossRef.alive) {
      const bw = CW - 80, bx = 40, by = 14;
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(bx - 2, by - 2, bw + 4, 14);
      ctx.fillStyle = "#9b5cff";
      ctx.fillRect(bx, by, bw * Math.max(0, bossRef.hp / BOSS_HP), 10);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("钢铁巨兽  " + Math.max(0, Math.ceil(bossRef.hp)) + "/" + BOSS_HP, CW / 2, by + 5);
    }

    // 漂浮文字
    for (const f of floatTexts) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.5));
      ctx.fillStyle = f.color;
      ctx.font = "bold 14px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1.0;

    // 关卡拉伸水印（如「L.大王」）
    const wm = (typeof LEVEL_MAPS !== "undefined" && LEVEL_MAPS[levelIndex] && LEVEL_MAPS[levelIndex].watermark) || "";
    if (wm) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = "#ffd23f";
      ctx.font = "bold 46px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.translate(CW / 2, CH / 2);
      ctx.rotate(-0.32);
      ctx.fillText(wm, 0, 0);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = "#ffd23f";
      ctx.font = "bold 15px sans-serif";
      ctx.textAlign = "right"; ctx.textBaseline = "bottom";
      ctx.fillText("🏳 " + wm, CW - 8, CH - 8);
      ctx.restore();
    }
  }

  function drawTile(x, y, v) {
    const px = x * TILE, py = y * TILE;
    if (v === T_BRICK) {
      ctx.fillStyle = C.brick;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = C.brickEdge;
      ctx.fillRect(px, py, TILE, 2);
      ctx.fillRect(px, py + TILE / 2 - 1, TILE, 2);
      ctx.fillRect(px, py + TILE - 2, TILE, 2);
      ctx.fillRect(px, py, 2, TILE);
      ctx.fillRect(px + TILE / 2 - 1, py, 2, TILE / 2);
      ctx.fillRect(px + TILE / 2 - 1, py + TILE / 2, 2, TILE / 2);
      return;
    }
    if (v === T_STEEL) {
      ctx.fillStyle = C.steel;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = C.steelEdge;
      ctx.fillRect(px, py, TILE, 2);
      ctx.fillRect(px, py + TILE - 2, TILE, 2);
      ctx.fillRect(px, py, 2, TILE);
      ctx.fillRect(px + TILE - 2, py, 2, TILE);
      ctx.fillStyle = "#e1e7f0";
      ctx.fillRect(px + 4, py + 4, TILE - 8, TILE - 8);
      return;
    }
    if (v === T_RIVER) {
      ctx.fillStyle = C.river;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.globalAlpha = 1.0;
      ctx.fillStyle = C.river2;
      ctx.fillRect(px + 2, py + 4, TILE - 4, 3);
      ctx.fillRect(px + 4, py + 14, TILE - 8, 3);
      return;
    }
    if (v === T_BASE) {
      ctx.fillStyle = "#5c4a1e";
      ctx.globalAlpha = 0.55;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.globalAlpha = 1.0;
      return;
    }
    if (v === T_ICE) {
      ctx.fillStyle = C.ice;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.strokeStyle = C.iceEdge;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + 3, py + 8); ctx.lineTo(px + 12, py + 5); ctx.lineTo(px + 20, py + 10);
      ctx.moveTo(px + 5, py + 17); ctx.lineTo(px + 14, py + 15); ctx.lineTo(px + 21, py + 19);
      ctx.stroke();
      return;
    }
    if (v === T_LAVA) {
      const t = Date.now() / 300;
      ctx.fillStyle = C.lava;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = C.lava2;
      ctx.beginPath();
      ctx.arc(px + TILE / 2 + Math.sin(t) * 4, py + TILE / 2, 4, 0, Math.PI * 2);
      ctx.arc(px + TILE / 2 - Math.cos(t) * 4, py + TILE / 2 + 3, 3, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    if (v === T_SAND) {
      ctx.fillStyle = C.sand;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = C.sandEdge;
      for (let i = 0; i < 4; i++) ctx.fillRect(px + 3 + i * 5, py + 4 + (i % 2) * 8, 3, 3);
      return;
    }
    if (v === T_TP) {
      const t = Date.now() / 200;
      ctx.fillStyle = C.tp;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(px + TILE / 2, py + TILE / 2, TILE / 2 - 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1.0;
      ctx.strokeStyle = C.tp2;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px + TILE / 2, py + TILE / 2, TILE / 2 - 4 + Math.sin(t) * 2, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }
    if (v === T_BOOST) {
      ctx.fillStyle = C.boost;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = C.boostEdge;
      ctx.beginPath();
      ctx.moveTo(px + 6, py + 6); ctx.lineTo(px + 16, py + 12); ctx.lineTo(px + 6, py + 18);
      ctx.moveTo(px + 13, py + 6); ctx.lineTo(px + 23, py + 12); ctx.lineTo(px + 13, py + 18);
      ctx.fill();
      return;
    }
    if (v === T_MINE) {
      ctx.fillStyle = "#7a1f1f";
      ctx.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
      ctx.fillStyle = C.mine;
      ctx.beginPath();
      ctx.arc(px + TILE / 2, py + TILE / 2, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#3a0d0d";
      ctx.fillRect(px + TILE / 2 - 1, py + 2, 2, 3);
      ctx.fillRect(px + TILE / 2 - 1, py + TILE - 5, 2, 3);
      return;
    }
    if (v === T_CRATE) {
      ctx.fillStyle = C.crate;
      ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
      ctx.strokeStyle = C.crateEdge;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
      ctx.beginPath();
      ctx.moveTo(px + 1, py + 1); ctx.lineTo(px + TILE - 1, py + TILE - 1);
      ctx.moveTo(px + TILE - 1, py + 1); ctx.lineTo(px + 1, py + TILE - 1);
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("?", px + TILE / 2, py + TILE / 2 + 1);
      return;
    }
    if (v === T_REPAIR) {
      ctx.fillStyle = "rgba(57,217,138,0.25)";
      ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = C.repair;
      ctx.font = "bold 13px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("✚", px + TILE / 2, py + TILE / 2 + 1);
      return;
    }
  }

  function drawGrass(x, y) {
    const px = x * TILE, py = y * TILE;
    ctx.fillStyle = C.grass;
    ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = C.grassDark;
    for (let i = 0; i < 5; i++) {
      const gx = px + ((i * 7 + 3) % (TILE - 4));
      const gy = py + ((i * 11 + 5) % (TILE - 4));
      ctx.fillRect(gx, gy, 3, 3);
    }
  }

  function drawBase() {
    if (!base.alive) {
      const px = base.x * TILE, py = base.y * TILE;
      ctx.fillStyle = "#b33";
      ctx.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
      ctx.fillStyle = "#522";
      ctx.fillRect(px + 6, py + 6, 4, 4);
      ctx.fillRect(px + 13, py + 10, 4, 4);
      return;
    }
    const cx = base.x * TILE + TILE / 2;
    const cy = base.y * TILE + TILE / 2;
    ctx.fillStyle = C.base;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 7);
    ctx.lineTo(cx + 8, cy);
    ctx.lineTo(cx + 4, cy + 2);
    ctx.lineTo(cx + 8, cy + 8);
    ctx.lineTo(cx, cy + 3);
    ctx.lineTo(cx - 8, cy + 8);
    ctx.lineTo(cx - 4, cy + 2);
    ctx.lineTo(cx - 8, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#a67c00";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawTank(t, isPlayer) {
    let body, edge;
    if (t.golden) { body = "#ffd23f"; edge = "#a87400"; }
    else if (t.isBoss) { body = C.boss; edge = C.bossEdge; }
    else if (isPlayer) { body = C.player; edge = C.playerEdge; }
    else { body = (t.kind === "tank" ? C.enemyTank : C.enemy); edge = (t.kind === "tank" ? C.enemyTankEdge : C.enemyEdge); }
    const scale = t.isBoss ? 1.6 : 1;
    ctx.save();
    ctx.translate(t.cx, t.cy);
    ctx.scale(scale, scale);
    let ang = 0;
    if (t.dir === "UP") ang = 0;
    else if (t.dir === "DOWN") ang = Math.PI;
    else if (t.dir === "LEFT") ang = -Math.PI / 2;
    else if (t.dir === "RIGHT") ang = Math.PI / 2;
    ctx.rotate(ang);

    // 车体
    ctx.fillStyle = body;
    ctx.fillRect(-HALF, -HALF, TANK, TANK);
    // 履带
    ctx.fillStyle = "#333";
    ctx.fillRect(-HALF, -HALF, 4, TANK);
    ctx.fillRect(HALF - 4, -HALF, 4, TANK);
    // 边缘
    ctx.fillStyle = edge;
    ctx.fillRect(-HALF, -HALF, TANK, 2);
    ctx.fillRect(-HALF, HALF - 2, TANK, 2);
    // 炮塔
    ctx.fillStyle = edge;
    ctx.beginPath();
    ctx.arc(0, 0, HALF * 0.48, 0, Math.PI * 2);
    ctx.fill();
    // 炮管
    ctx.fillStyle = "#2a2a2a";
    ctx.fillRect(-2.5, -HALF - 6, 5, HALF + 6);
    // 炮口闪光
    if (t.muzzle > 0) {
      ctx.fillStyle = "rgba(255,230,120,0.9)";
      ctx.beginPath();
      ctx.arc(0, -HALF - 9, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    // 升级星
    if (isPlayer && t.power >= 1) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(-3, -3, 6, 6);
    }
    ctx.restore();

    // 护盾
    if (t.shield > 0) {
      ctx.strokeStyle = C.shield;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(t.cx, t.cy, HALF + 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 受击闪白
    if (t.hitFlash > 0) {
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.fillRect(t.left, t.top, TANK, TANK);
    }
  }

  function drawBullet(b) {
    ctx.fillStyle = b.owner === "player" ? C.bullet : C.bulletEnemy;
    ctx.beginPath();
    ctx.arc(b.cx, b.cy, b.size, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawPowerUp(pu) {
    const r = TILE / 2 - 2 + Math.sin(pu.bob) * 1.5;
    const colors = { star: "#ffcf3f", shield: "#5fd0ff", bomb: "#ff7a7a" };
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.arc(pu.cx, pu.cy, r + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colors[pu.type] || "#fff";
    ctx.beginPath();
    ctx.arc(pu.cx, pu.cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1a1f2b";
    ctx.font = "bold 13px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const sym = pu.type === "star" ? "★" : pu.type === "shield" ? "盾" : "炸";
    ctx.fillText(sym, pu.cx, pu.cy + 1);
  }

  // ===================== HUD / Overlay =====================
  function updateHUD() {
    let killed = enemiesSpawned - enemies.length;
    if (killed < 0) killed = 0;
    let remainingText = "-";
    let levelText = String(levelIndex + 1);
    if (mode === "campaign" || mode === "timeattack") {
      const lv = LEVEL_MAPS[levelIndex];
      remainingText = String(Math.max(0, lv.enemyTotal - killed));
    } else if (mode === "survival") {
      levelText = "生存";
      remainingText = "第 " + survivalWave + " 波";
    }
    setText("hud-level", levelText);
    setText("hud-enemies", remainingText);
    setText("hud-lives", player ? String(Math.max(0, player.lives)) : "0");
    setText("hud-score", String(score));
    setText("hud-shield", player && player.shield > 0 ? (Math.ceil(player.shield) + "s") : "无");
    setText("hud-time", mode === "timeattack" ? formatTime(timerElapsed) : (mode === "survival" ? "歼 " + survivalKills : ""));
    const comboEl = document.getElementById("hud-combo");
    if (comboEl) comboEl.textContent = comboCount >= 2 ? ("🔥 x" + comboCount) : "";
    const btEl = document.getElementById("hud-bt");
    if (btEl) btEl.textContent = btCooldown > 0 ? ("⏳ " + Math.ceil(btCooldown) + "s") : "⏳ 就绪";
  }

  function showOverlay(title, desc, buttons) {
    setText("ov-title", title);
    const ov = document.getElementById("ov-desc");
    ov.innerHTML = "";
    desc.split("\n").forEach((line, i) => {
      if (i > 0) ov.appendChild(document.createElement("br"));
      ov.appendChild(document.createTextNode(line));
    });
    const box = document.getElementById("ov-buttons");
    box.innerHTML = "";
    buttons.forEach((b) => {
      const el = document.createElement("button");
      el.className = "btn" + (b.cls ? " " + b.cls : "");
      el.textContent = b.label;
      el.onclick = () => { if (typeof SFX !== "undefined") SFX.ui(); b.fn(); };
      box.appendChild(el);
    });
    document.getElementById("overlay").classList.remove("hidden");
  }

  function hideOverlay() { document.getElementById("overlay").classList.add("hidden"); }

  function setText(id, v) {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  }

  function flash(msg) { flashMsg = msg; flashTimer = 1.6; }

  // ===================== 输入 =====================
  function onKeyDown(e) {
    const code = e.code;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(code)) e.preventDefault();
    keys[code] = true;

    if (code === "Enter") {
      if (state === "home") startCampaign();
      else if (state === "intro") { state = "playing"; hideOverlay(); }
      else if (state === "levelclear") nextLevel();
      else if (state === "win" || state === "lose" || state === "time-win") {
        if (mode === "campaign") startCampaign();
        else if (mode === "survival") startSurvival();
        else startTimeAttack();
      }
    }
    if (code === "KeyP" || code === "Escape") {
      if (state === "playing" || state === "paused") togglePause();
      else if (state === "home") {}
      else if (state === "intro") { state = "playing"; hideOverlay(); }
    }
    if (code === "KeyR") {
      if (state === "playing" || state === "paused" || state === "lose" || state === "win" || state === "time-win") {
        if (mode === "campaign") startCampaign();
        else if (mode === "survival") startSurvival();
        else startTimeAttack();
      }
    }
  }
  function onKeyUp(e) { keys[e.code] = false; }

  // 触屏按钮：按下/释放映射到 keys + touchActive
  function bindTouch() {
    const bind = (el, code) => {
      if (!el) return;
      el.addEventListener("pointerdown", (e) => { e.preventDefault(); keys[code] = true; touchActive[code] = true; });
      el.addEventListener("pointerup", (e) => { e.preventDefault(); keys[code] = false; touchActive[code] = false; });
      el.addEventListener("pointerleave", (e) => { e.preventDefault(); keys[code] = false; touchActive[code] = false; });
      el.addEventListener("pointercancel", (e) => { e.preventDefault(); keys[code] = false; touchActive[code] = false; });
    };
    bind(document.getElementById("btn-up"), "ArrowUp");
    bind(document.getElementById("btn-down"), "ArrowDown");
    bind(document.getElementById("btn-left"), "ArrowLeft");
    bind(document.getElementById("btn-right"), "ArrowRight");
    bind(document.getElementById("fire-btn"), "Space");
    const btBtn = document.getElementById("btn-bt");
    if (btBtn) {
      btBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); touchActive["bt"] = true; });
      btBtn.addEventListener("pointerup", (e) => { e.preventDefault(); touchActive["bt"] = false; });
      btBtn.addEventListener("pointerleave", (e) => { e.preventDefault(); touchActive["bt"] = false; });
      btBtn.addEventListener("pointercancel", (e) => { e.preventDefault(); touchActive["bt"] = false; });
    }
  }

  // ===================== 屏幕切换 =====================
  function showHome() {
    document.getElementById("home-screen").classList.remove("hidden");
    document.getElementById("game-screen").classList.add("hidden");
  }
  function showGameScreen() {
    document.getElementById("home-screen").classList.add("hidden");
    document.getElementById("game-screen").classList.remove("hidden");
  }

  // ===================== 主循环 =====================
  function loop(ts) {
    if (!lastTime) lastTime = ts;
    let dt = (ts - lastTime) / 1000;
    lastTime = ts;
    if (dt > 0.05) dt = 0.05;

    update(dt);
    if (state !== "home") {
      draw();
      if (flashTimer > 0) {
        flashTimer -= dt;
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.fillRect(0, CH / 2 - 20, CW, 40);
        ctx.fillStyle = C.base;
        ctx.font = "bold 17px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(flashMsg, CW / 2, CH / 2);
      }
    }
    requestAnimationFrame(loop);
  }

  // ===================== 启动 =====================
  function init() {
    canvas = document.getElementById("game");
    ctx = canvas.getContext("2d");
    canvas.width = CW; canvas.height = CH;

    // 预加载背景图
    bgImages = LEVEL_MAPS.map((lv) => {
      const img = new Image();
      img.src = lv.bg;
      return img;
    });

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    // 主页模式按钮
    document.getElementById("mode-campaign").onclick = () => { if (typeof SFX !== "undefined") SFX.ui(); startCampaign(); };
    document.getElementById("mode-survival").onclick = () => { if (typeof SFX !== "undefined") SFX.ui(); startSurvival(); };
    document.getElementById("mode-time").onclick = () => { if (typeof SFX !== "undefined") SFX.ui(); startTimeAttack(); };
    const bossBtn = document.getElementById("mode-boss");
    if (bossBtn) bossBtn.onclick = () => { if (typeof SFX !== "undefined") SFX.ui(); startBoss(); };

    // 主页设置
    const soundTgl = document.getElementById("sound-toggle");
    const vibTgl = document.getElementById("vib-toggle");
    if (soundTgl && window.setAudioEnabled) {
      soundTgl.checked = true;
      soundTgl.onchange = () => setAudioEnabled(soundTgl.checked);
    }
    if (vibTgl && window.setVibrateEnabled) {
      vibTgl.checked = true;
      vibTgl.onchange = () => setVibrateEnabled(vibTgl.checked);
    }

    // 游戏中主页/暂停按钮
    document.getElementById("home-btn").onclick = () => { if (typeof SFX !== "undefined") SFX.ui(); toMenu(); };
    document.getElementById("pause-btn").onclick = () => { if (typeof SFX !== "undefined") SFX.ui(); togglePause(); };

    // 触屏
    bindTouch();

    // 默认显示主页
    showHome();
    requestAnimationFrame(loop);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // 测试钩子：仅当显式开启 window.__TB_TEST__，不影响正常游玩
  if (typeof window !== "undefined" && window.__TB_TEST__) {
    window.__tb = {
      LEVEL_MAPS: LEVEL_MAPS,
      loadLevel: loadLevel,
      update: update,
      draw: draw,
      getPlayer: function () { return player; },
      getEnemies: function () { return enemies; },
      getGrid: function () { return grid; },
      setKey: function (k, v) { keys[k] = v; },
      getState: function () { return { mode: mode, state: state, levelIndex: levelIndex, score: score }; },
      setState: function (s) { state = s; },
    };
  }
})();

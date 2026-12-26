import { createBody, applyGravity, moveBody, hasLineOfSight, findGroundBelow } from "./physics.mjs";
import { approach, clamp, distance } from "./math.mjs";
export const ENEMY_DEFS = Object.freeze({
  patrol: {
    label: "mochi patroller", w: 14, h: 12, hp: 1, speed: 46, chaseSpeed: 46,
    gravity: true, score: 200, damage: 1, stompable: true, sightRange: 0,
    turnAtEdges: true, color: "#ffb7d5",
  },
  chaser: {
    label: "sata chaser", w: 14, h: 13, hp: 2, speed: 52, chaseSpeed: 104,
    gravity: true, score: 350, damage: 1, stompable: true, sightRange: 176,
    turnAtEdges: false, color: "#ff9e7a",
  },
  flyer: {
    label: "cloud bat", w: 15, h: 11, hp: 1, speed: 58, chaseSpeed: 96,
    gravity: false, score: 300, damage: 1, stompable: true, sightRange: 168,
    turnAtEdges: false, color: "#b8c7ff",
  },
  boss: {
    label: "grumpy storm cloud", w: 34, h: 28, hp: 12, speed: 58, chaseSpeed: 118,
    gravity: true, score: 5000, damage: 1, stompable: true, sightRange: 420,
    turnAtEdges: false, color: "#8d93b8",
  },
  spiky: {
    label: "star thorn", w: 14, h: 12, hp: 2, speed: 38, chaseSpeed: 38,
    gravity: true, score: 250, damage: 1, stompable: false, sightRange: 0,
    turnAtEdges: true, color: "#a7e8bd",
  },
});
export class Enemy {
  constructor(kind, x, y, options = {}) {
    const def = ENEMY_DEFS[kind];
    if (!def) {
      throw new RangeError(`unknown enemy kind: ${kind}`);
    }
    this.kind = kind;
    this.def = def;
    this.body = createBody(x - def.w / 2, y - def.h / 2, def.w, def.h, { maxFall: 480 });
    this.homeX = x;
    this.homeY = y;
    this.hp = options.hp ?? def.hp;
    this.maxHp = this.hp;
    this.direction = options.direction ?? -1;
    this.state = kind === "boss" ? "sleeping" : "patrol";
    this.stateTime = 0;
    this.alive = true;
    this.flashTimer = 0;
    this.attackCooldown = 0;
    this.phase = 1;
    this.enraged = false;
    this.vulnerable = kind !== "boss";
    this.hoverPhase = options.hoverPhase ?? (x % 7) * 0.37;
    this.patrolMinX = options.patrolMinX ?? x - 72;
    this.patrolMaxX = options.patrolMaxX ?? x + 72;
    this.summonedCount = 0;
    this.slamCount = 0;
    this.id = options.id ?? `${kind}-${Math.round(x)}-${Math.round(y)}`;
  }
  get x() {
    return this.body.x;
  }
  get y() {
    return this.body.y;
  }
  get center() {
    return { x: this.body.x + this.body.w / 2, y: this.body.y + this.body.h / 2 };
  }
  setState(next, events = []) {
    if (this.state === next) {
      return;
    }
    const previous = this.state;
    this.state = next;
    this.stateTime = 0;
    events.push({ type: "enemyState", id: this.id, kind: this.kind, from: previous, to: next });
  }
  takeDamage(amount = 1, source = "stomp", events = []) {
    if (!this.alive) {
      return false;
    }
    if (this.kind === "boss" && !this.vulnerable && source === "stomp") {
      events.push({ type: "bossArmored", id: this.id });
      return false;
    }
    this.hp -= amount;
    this.flashTimer = 0.14;
    events.push({
      type: "enemyHurt", id: this.id, kind: this.kind, hp: this.hp,
      x: this.center.x, y: this.center.y, source,
    });
    if (this.kind === "boss") {
      this.updateBossPhase(events);
      if (this.hp > 0) {
        this.vulnerable = false;
        this.setState("recover", events);
      }
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.setState("defeated", events);
      events.push({
        type: this.kind === "boss" ? "bossDefeated" : "enemyDefeated",
        id: this.id, kind: this.kind, score: this.def.score,
        x: this.center.x, y: this.center.y,
      });
    }
    return true;
  }
  updateBossPhase(events) {
    const ratio = this.hp / this.maxHp;
    const nextPhase = ratio > 0.66 ? 1 : ratio > 0.33 ? 2 : 3;
    if (nextPhase !== this.phase) {
      this.phase = nextPhase;
      this.enraged = nextPhase === 3;
      events.push({ type: "bossPhase", id: this.id, phase: nextPhase, enraged: this.enraged });
    }
  }
  seesPlayer(player, map) {
    const range = this.def.sightRange;
    if (range <= 0 || !player || player.dead) {
      return false;
    }
    const mine = this.center;
    const theirs = player.center;
    if (distance(mine.x, mine.y, theirs.x, theirs.y) > range) {
      return false;
    }
    return hasLineOfSight(map, mine.x, mine.y, theirs.x, theirs.y);
  }
  edgeAhead(map) {
    const probeX = this.direction > 0 ? this.body.x + this.body.w + 3 : this.body.x - 3;
    const probeY = this.body.y + this.body.h + 4;
    const ground = findGroundBelow(map, probeX, probeY - 6, 2);
    return !ground || ground.surfaceY > this.body.y + this.body.h + 20;
  }
  update(dt, context) {
    if (!this.alive) {
      return;
    }
    const events = context.events ?? [];
    const player = context.player;
    const map = context.map;
    this.stateTime += dt;
    this.flashTimer = Math.max(0, this.flashTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.kind === "flyer") {
      this.updateFlyer(dt, context);
      return;
    }
    if (this.kind === "boss") {
      this.updateBoss(dt, context);
      return;
    }
    this.updateGroundEnemy(dt, context);
  }
  updateGroundEnemy(dt, context) {
    const events = context.events ?? [];
    const player = context.player;
    const map = context.map;
    const sees = this.seesPlayer(player, map);
    if (this.kind === "chaser") {
      this.setState(sees ? "chase" : "patrol", events);
    }
    let targetSpeed = this.direction * this.def.speed;
    if (this.state === "chase" && player) {
      this.direction = player.center.x >= this.center.x ? 1 : -1;
      targetSpeed = this.direction * this.def.chaseSpeed;
      const blocked = this.direction > 0 ? this.body.hitRight : this.body.hitLeft;
      if (blocked && this.body.onGround && player.center.y < this.center.y - 12) {
        this.body.vy = -318;
        events.push({ type: "enemyJump", id: this.id });
      }
    }
    if (this.state === "patrol") {
      if (this.center.x < this.patrolMinX) {
        this.direction = 1;
      }
      if (this.center.x > this.patrolMaxX) {
        this.direction = -1;
      }
      if (this.body.hitLeft) {
        this.direction = 1;
      }
      if (this.body.hitRight) {
        this.direction = -1;
      }
      if (this.def.turnAtEdges && this.body.onGround && this.edgeAhead(map)) {
        this.direction *= -1;
        this.body.x += this.direction * 2;
      }
      targetSpeed = this.direction * this.def.speed;
    }
    this.body.vx = approach(this.body.vx, targetSpeed, 620 * dt);
    applyGravity(this.body, dt, 900);
    moveBody(this.body, dt, map, context.platforms ?? [], events);
  }
  updateFlyer(dt, context) {
    const events = context.events ?? [];
    const player = context.player;
    const sees = this.seesPlayer(player, context.map);
    this.setState(sees ? "chase" : "hover", events);
    this.hoverPhase += dt * 3.1;
    let targetX = this.homeX + Math.sin(this.hoverPhase * 0.55) * 34;
    let targetY = this.homeY + Math.sin(this.hoverPhase) * 10;
    let speed = this.def.speed;
    if (sees && player) {
      targetX = player.center.x;
      targetY = player.center.y - 6;
      speed = this.def.chaseSpeed;
      this.direction = targetX >= this.center.x ? 1 : -1;
    }
    const dx = targetX - this.center.x;
    const dy = targetY - this.center.y;
    const length = Math.hypot(dx, dy) || 1;
    const desiredVx = (dx / length) * Math.min(speed, Math.abs(dx) * 2.2);
    const desiredVy = (dy / length) * Math.min(speed, Math.abs(dy) * 2.2);
    this.body.vx = approach(this.body.vx, desiredVx, 420 * dt);
    this.body.vy = approach(this.body.vy, desiredVy, 420 * dt);
    moveBody(this.body, dt, context.map, [], events);
  }
  updateBoss(dt, context) {
    const events = context.events ?? [];
    const player = context.player;
    const map = context.map;
    const sees = this.seesPlayer(player, map);
    const speedScale = this.enraged ? 1.45 : this.phase === 2 ? 1.2 : 1;
    if (this.state === "sleeping") {
      this.body.vx = approach(this.body.vx, 0, 500 * dt);
      if (sees) {
        this.setState("intro", events);
        events.push({ type: "bossAwakened", id: this.id, label: this.def.label });
      }
    } else if (this.state === "intro") {
      this.body.vx = 0;
      if (this.stateTime >= 0.8) {
        this.setState("chase", events);
      }
    } else if (this.state === "chase") {
      this.vulnerable = false;
      if (player) {
        this.direction = player.center.x >= this.center.x ? 1 : -1;
      }
      this.body.vx = approach(this.body.vx, this.direction * this.def.chaseSpeed * speedScale, 520 * dt);
      const attackDelay = this.enraged ? 1.15 : this.phase === 2 ? 1.6 : 2.1;
      if (this.stateTime >= attackDelay && this.body.onGround) {
        const choice = (this.slamCount + this.phase) % 3;
        if (choice === 0) {
          this.setState("jumpSlam", events);
          this.body.vy = -392;
          this.body.vx = this.direction * 132 * speedScale;
        } else if (choice === 1) {
          this.setState("dashTelegraph", events);
          this.body.vx = 0;
        } else {
          this.setState("summon", events);
          this.body.vx = 0;
        }
      }
    } else if (this.state === "jumpSlam") {
      if (this.body.onGround && this.stateTime > 0.25) {
        this.slamCount += 1;
        this.vulnerable = true;
        this.setState("stunned", events);
        events.push({ type: "bossSlam", id: this.id, x: this.center.x, y: this.body.y + this.body.h, shockwave: this.phase >= 2 });
      }
    } else if (this.state === "dashTelegraph") {
      this.body.vx = approach(this.body.vx, 0, 900 * dt);
      if (this.stateTime >= 0.55) {
        this.setState("dash", events);
        this.body.vx = this.direction * 292 * speedScale;
        events.push({ type: "bossDash", id: this.id, direction: this.direction });
      }
    } else if (this.state === "dash") {
      const hitWall = this.direction > 0 ? this.body.hitRight : this.body.hitLeft;
      if (hitWall || this.stateTime >= 0.85) {
        this.vulnerable = true;
        this.setState("stunned", events);
        events.push({ type: "bossCrashed", id: this.id });
      }
    } else if (this.state === "summon") {
      this.body.vx = 0;
      if (this.stateTime >= 0.7) {
        const count = this.phase >= 2 ? 2 : 1;
        for (let index = 0; index < count; index += 1) {
          const offset = index === 0 ? -44 : 44;
          context.spawnQueue?.push({
            kind: index === 0 ? "patrol" : "flyer",
            x: this.center.x + offset,
            y: this.center.y - 18,
          });
          this.summonedCount += 1;
        }
        events.push({ type: "bossSummon", id: this.id, count });
        this.setState("chase", events);
      }
    } else if (this.state === "stunned") {
      this.vulnerable = true;
      this.body.vx = approach(this.body.vx, 0, 700 * dt);
      const stunTime = this.enraged ? 1.5 : 2.3;
      if (this.stateTime >= stunTime) {
        this.vulnerable = false;
        this.setState("chase", events);
      }
    } else if (this.state === "recover") {
      this.body.vx = approach(this.body.vx, 0, 700 * dt);
      if (this.stateTime >= 0.65) {
        this.setState("chase", events);
      }
    }
    applyGravity(this.body, dt, 900);
    moveBody(this.body, dt, map, context.platforms ?? [], events);
    if (this.state === "jumpSlam" && this.body.onGround && this.stateTime > 0.25) {
      this.slamCount += 1;
      this.vulnerable = true;
      this.setState("stunned", events);
      events.push({ type: "bossSlam", id: this.id, x: this.center.x, y: this.body.y + this.body.h, shockwave: this.phase >= 2 });
    }
  }
  snapshot() {
    return {
      id: this.id, kind: this.kind, x: this.center.x, y: this.center.y,
      hp: this.hp, maxHp: this.maxHp, alive: this.alive, state: this.state,
      direction: this.direction, phase: this.phase, enraged: this.enraged,
      homeX: this.homeX, homeY: this.homeY,
    };
  }
  static restore(snapshot) {
    const enemy = new Enemy(snapshot.kind, snapshot.x, snapshot.y, {
      id: snapshot.id, hp: snapshot.hp, direction: snapshot.direction,
    });
    enemy.maxHp = snapshot.maxHp ?? enemy.maxHp;
    enemy.alive = snapshot.alive ?? true;
    enemy.state = snapshot.state ?? enemy.state;
    enemy.phase = snapshot.phase ?? 1;
    enemy.enraged = Boolean(snapshot.enraged);
    enemy.homeX = snapshot.homeX ?? enemy.homeX;
    enemy.homeY = snapshot.homeY ?? enemy.homeY;
    enemy.vulnerable = enemy.kind !== "boss" || enemy.state === "stunned";
    return enemy;
  }
}
export function createEnemy(kind, x, y, options = {}) {
  return new Enemy(kind, x, y, options);
}
export function enemiesFromEntities(entities) {
  const kinds = new Set(["patrol", "chaser", "flyer", "boss"]);
  return entities
    .filter((entity) => kinds.has(entity.kind))
    .map((entity, index) => new Enemy(entity.kind, entity.x, entity.y, {
      id: `${entity.kind}-${index}`,
      direction: index % 2 === 0 ? -1 : 1,
      patrolMinX: entity.x - 80,
      patrolMaxX: entity.x + 80,
    }));
}
export function clampEnemyToLevel(enemy, map) {
  enemy.body.x = clamp(enemy.body.x, 0, map.pixelWidth - enemy.body.w);
  enemy.body.y = clamp(enemy.body.y, 0, map.pixelHeight - enemy.body.h);
  return enemy;
}

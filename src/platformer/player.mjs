import { createBody, applyGravity, moveBody, overlappingLadders } from "./physics.mjs";
import { approach, clamp } from "./math.mjs";
export const DEFAULT_PLAYER_CONFIG = Object.freeze({
  width: 12,
  height: 14,
  runSpeed: 172,
  groundAccel: 1500,
  airAccel: 980,
  groundFriction: 1350,
  airDrag: 90,
  gravity: 900,
  fallGravityScale: 1.28,
  jumpVelocity: 368,
  doubleJumpVelocity: 332,
  wallJumpVelocityX: 216,
  wallJumpVelocityY: 348,
  wallSlideSpeed: 56,
  coyoteTime: 0.105,
  jumpBufferTime: 0.125,
  jumpCutVelocity: -148,
  dashSpeed: 392,
  dashTime: 0.16,
  dashCooldown: 0.32,
  maxFall: 520,
  ladderSpeed: 96,
  stompBounce: 272,
  stompBounceHeld: 392,
  hurtKnockbackX: 168,
  hurtKnockbackY: 238,
  invulnerableTime: 1.05,
  maxHealth: 3,
});
export function emptyInput() {
  return {
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    jumpPressed: false,
    dash: false,
    dashPressed: false,
  };
}
export function normalizeInput(raw = {}) {
  return {
    left: Boolean(raw.left),
    right: Boolean(raw.right),
    up: Boolean(raw.up),
    down: Boolean(raw.down),
    jump: Boolean(raw.jump),
    jumpPressed: Boolean(raw.jumpPressed),
    dash: Boolean(raw.dash),
    dashPressed: Boolean(raw.dashPressed),
  };
}
export class Player {
  constructor(x, y, config = {}) {
    this.config = { ...DEFAULT_PLAYER_CONFIG, ...config };
    this.body = createBody(x, y, this.config.width, this.config.height, {
      maxFall: this.config.maxFall,
    });
    this.spawnX = x;
    this.spawnY = y;
    this.facing = 1;
    this.health = this.config.maxHealth;
    this.maxHealth = this.config.maxHealth;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.jumpsUsed = 1;
    this.canDoubleJump = config.canDoubleJump ?? true;
    this.canDash = config.canDash ?? true;
    this.canWallJump = config.canWallJump ?? true;
    this.dashTimer = 0;
    this.dashCooldownTimer = 0;
    this.dashDirection = 1;
    this.dashAvailable = true;
    this.wallDirection = 0;
    this.wallSliding = false;
    this.controlLockTimer = 0;
    this.invulnerableTimer = 0;
    this.jumpHeldPrevious = false;
    this.jumpCutApplied = false;
    this.onLadder = false;
    this.animState = "idle";
    this.animTime = 0;
    this.squash = 1;
    this.stretch = 1;
    this.dead = false;
    this.keys = 0;
    this.stats = {
      jumps: 0,
      doubleJumps: 0,
      wallJumps: 0,
      dashes: 0,
      stomps: 0,
      springs: 0,
      distance: 0,
      airTime: 0,
      groundTime: 0,
    };
  }
  get x() {
    return this.body.x;
  }
  get y() {
    return this.body.y;
  }
  get vx() {
    return this.body.vx;
  }
  get vy() {
    return this.body.vy;
  }
  get center() {
    return { x: this.body.x + this.body.w / 2, y: this.body.y + this.body.h / 2 };
  }
  get isDashing() {
    return this.dashTimer > 0;
  }
  get isInvulnerable() {
    return this.invulnerableTimer > 0;
  }
  setSpawn(x, y) {
    this.spawnX = x;
    this.spawnY = y;
  }
  respawn(x = this.spawnX, y = this.spawnY) {
    this.body.x = x;
    this.body.y = y;
    this.body.vx = 0;
    this.body.vy = 0;
    this.body.onGround = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.jumpsUsed = 1;
    this.dashTimer = 0;
    this.dashAvailable = true;
    this.wallSliding = false;
    this.invulnerableTimer = Math.max(this.invulnerableTimer, 0.6);
    this.dead = false;
    this.health = this.maxHealth;
  }
  heal(amount = 1) {
    const before = this.health;
    this.health = clamp(this.health + amount, 0, this.maxHealth);
    return this.health - before;
  }
  hurt(amount = 1, sourceX = null, events = []) {
    if (this.dead || this.isInvulnerable || this.isDashing) {
      return false;
    }
    this.health -= amount;
    this.invulnerableTimer = this.config.invulnerableTime;
    const direction = sourceX === null ? -this.facing : Math.sign(this.center.x - sourceX) || 1;
    this.body.vx = direction * this.config.hurtKnockbackX;
    this.body.vy = -this.config.hurtKnockbackY;
    this.controlLockTimer = Math.max(this.controlLockTimer, 0.22);
    this.squash = 0.72;
    events.push({ type: "playerHurt", health: this.health, x: this.center.x, y: this.center.y });
    if (this.health <= 0) {
      this.dead = true;
      events.push({ type: "playerDied", cause: "damage" });
    }
    return true;
  }
  kill(cause = "hazard", events = []) {
    if (this.dead) {
      return false;
    }
    this.health = 0;
    this.dead = true;
    events.push({ type: "playerDied", cause });
    return true;
  }
  bounce(power, events = []) {
    this.body.vy = -Math.abs(power);
    this.jumpsUsed = Math.min(this.jumpsUsed, 1);
    this.dashAvailable = true;
    this.stretch = 1.28;
    this.stats.springs += 1;
    events.push({ type: "playerBounce", power, x: this.center.x, y: this.center.y });
  }
  stompBounce(jumpHeld, events = []) {
    const power = jumpHeld ? this.config.stompBounceHeld : this.config.stompBounce;
    this.body.vy = -power;
    this.jumpsUsed = 1;
    this.dashAvailable = true;
    this.stats.stomps += 1;
    this.squash = 0.8;
    events.push({ type: "playerStompBounce", power });
  }
  startDash(direction, events) {
    this.dashTimer = this.config.dashTime;
    this.dashCooldownTimer = this.config.dashCooldown;
    this.dashDirection = direction;
    this.dashAvailable = false;
    this.body.vx = direction * this.config.dashSpeed;
    this.body.vy = 0;
    this.stats.dashes += 1;
    this.stretch = 1.22;
    events.push({ type: "playerDash", direction, x: this.center.x, y: this.center.y });
  }
  performJump(kind, events) {
    if (kind === "ground" || kind === "coyote") {
      this.body.vy = -this.config.jumpVelocity;
      this.jumpsUsed = 1;
      this.coyoteTimer = 0;
      this.stats.jumps += 1;
    } else if (kind === "double") {
      this.body.vy = -this.config.doubleJumpVelocity;
      this.jumpsUsed = 2;
      this.stats.doubleJumps += 1;
    } else if (kind === "wall") {
      this.body.vy = -this.config.wallJumpVelocityY;
      this.body.vx = -this.wallDirection * this.config.wallJumpVelocityX;
      this.facing = -this.wallDirection;
      this.jumpsUsed = 1;
      this.controlLockTimer = 0.16;
      this.wallSliding = false;
      this.stats.wallJumps += 1;
    }
    this.jumpBufferTimer = 0;
    this.jumpCutApplied = false;
    this.body.onGround = false;
    this.stretch = 1.18;
    events.push({ type: "playerJump", kind, x: this.center.x, y: this.body.y + this.body.h });
  }
  update(rawInput, dt, world) {
    const input = normalizeInput(rawInput);
    const events = world.events ?? [];
    const body = this.body;
    if (this.dead) {
      return events;
    }
    this.animTime += dt;
    this.invulnerableTimer = Math.max(0, this.invulnerableTimer - dt);
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    this.controlLockTimer = Math.max(0, this.controlLockTimer - dt);
    this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    if (input.jumpPressed) {
      this.jumpBufferTimer = this.config.jumpBufferTime;
    }
    const ladders = overlappingLadders(body, world.map);
    this.onLadder = ladders.length > 0 && (input.up || input.down || this.onLadder);
    if (input.jumpPressed && this.onLadder) {
      this.onLadder = false;
    }
    const moveAxis = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (moveAxis !== 0 && this.controlLockTimer <= 0) {
      this.facing = moveAxis;
    }
    if (input.dashPressed && this.canDash && this.dashAvailable && this.dashCooldownTimer <= 0) {
      const direction = moveAxis !== 0 ? moveAxis : this.facing;
      this.startDash(direction, events);
    }
    const droppingThrough = input.down && input.jumpPressed && body.onGround;
    if (droppingThrough) {
      body.dropTimer = 0.22;
      body.y += 2;
      body.onGround = false;
      this.jumpBufferTimer = 0;
      events.push({ type: "playerDropThrough" });
    }
    const wantsJump = this.jumpBufferTimer > 0;
    if (wantsJump && !this.isDashing && !droppingThrough) {
      if (body.onGround) {
        this.performJump("ground", events);
      } else if (this.wallSliding && this.canWallJump) {
        this.performJump("wall", events);
      } else if (this.coyoteTimer > 0) {
        this.performJump("coyote", events);
      } else if (this.canDoubleJump && this.jumpsUsed < 2) {
        this.performJump("double", events);
      }
    }
    if (!input.jump && this.jumpHeldPrevious && body.vy < this.config.jumpCutVelocity && !this.jumpCutApplied) {
      body.vy = this.config.jumpCutVelocity;
      this.jumpCutApplied = true;
      events.push({ type: "playerJumpCut" });
    }
    this.jumpHeldPrevious = input.jump;
    if (this.isDashing) {
      this.dashTimer -= dt;
      body.vx = this.dashDirection * this.config.dashSpeed;
      body.vy = 0;
      if (this.dashTimer <= 0) {
        body.vx = this.dashDirection * this.config.runSpeed;
      }
    } else if (this.onLadder) {
      body.vx = moveAxis * this.config.ladderSpeed * 0.7;
      body.vy = ((input.down ? 1 : 0) - (input.up ? 1 : 0)) * this.config.ladderSpeed;
      this.jumpsUsed = 0;
      this.dashAvailable = true;
    } else {
      const gravityScale = body.vy > 24 ? this.config.fallGravityScale : 1;
      body.gravityScale = gravityScale;
      applyGravity(body, dt, this.config.gravity);
      if (this.wallSliding && body.vy > this.config.wallSlideSpeed) {
        body.vy = this.config.wallSlideSpeed;
      }
      if (this.controlLockTimer <= 0) {
        if (moveAxis !== 0) {
          const accel = body.onGround ? this.config.groundAccel : this.config.airAccel;
          const target = moveAxis * this.config.runSpeed;
          body.vx = approach(body.vx, target, accel * dt);
        } else if (body.onGround) {
          const friction = this.config.groundFriction * (body.frictionScale ?? 1);
          body.vx = approach(body.vx, 0, friction * dt);
        } else {
          body.vx = approach(body.vx, 0, this.config.airDrag * dt);
        }
      }
    }
    const previousX = body.x;
    const previousY = body.y;
    const wasGrounded = body.onGround;
    const result = moveBody(body, dt, world.map, world.platforms ?? [], events);
    this.stats.distance += Math.hypot(body.x - previousX, body.y - previousY);
    if (body.onGround) {
      this.stats.groundTime += dt;
      this.coyoteTimer = this.config.coyoteTime;
      this.jumpsUsed = 0;
      this.dashAvailable = true;
      if (!wasGrounded) {
        this.squash = 0.78;
        events.push({ type: "playerLanded", x: this.center.x, y: body.y + body.h });
      }
    } else {
      this.stats.airTime += dt;
    }
    this.wallDirection = 0;
    if (result.hitRight) {
      this.wallDirection = 1;
    }
    if (result.hitLeft) {
      this.wallDirection = -1;
    }
    const pressingWall = moveAxis !== 0 && moveAxis === this.wallDirection;
    this.wallSliding = Boolean(
      this.canWallJump && !body.onGround && pressingWall && body.vy > -20 && !this.isDashing,
    );
    if (this.wallSliding) {
      this.jumpsUsed = Math.min(this.jumpsUsed, 1);
      if (body.vy > this.config.wallSlideSpeed) {
        body.vy = this.config.wallSlideSpeed;
      }
    }
    this.squash = approach(this.squash, 1, dt * 5.5);
    this.stretch = approach(this.stretch, 1, dt * 5.5);
    this.updateAnimState(moveAxis);
    return events;
  }
  updateAnimState(moveAxis) {
    if (this.dead) {
      this.animState = "dead";
    } else if (this.isDashing) {
      this.animState = "dash";
    } else if (this.wallSliding) {
      this.animState = "wallSlide";
    } else if (this.onLadder) {
      this.animState = "climb";
    } else if (!this.body.onGround && this.body.vy < -24) {
      this.animState = "jump";
    } else if (!this.body.onGround) {
      this.animState = "fall";
    } else if (moveAxis !== 0 || Math.abs(this.body.vx) > 18) {
      this.animState = "run";
    } else {
      this.animState = "idle";
    }
    return this.animState;
  }
  snapshot() {
    return {
      x: this.body.x,
      y: this.body.y,
      vx: this.body.vx,
      vy: this.body.vy,
      facing: this.facing,
      health: this.health,
      maxHealth: this.maxHealth,
      keys: this.keys,
      canDoubleJump: this.canDoubleJump,
      canDash: this.canDash,
      spawnX: this.spawnX,
      spawnY: this.spawnY,
      stats: { ...this.stats },
    };
  }
  restore(snapshot) {
    this.body.x = snapshot.x;
    this.body.y = snapshot.y;
    this.body.vx = snapshot.vx ?? 0;
    this.body.vy = snapshot.vy ?? 0;
    this.facing = snapshot.facing ?? 1;
    this.health = snapshot.health ?? this.maxHealth;
    this.maxHealth = snapshot.maxHealth ?? this.maxHealth;
    this.keys = snapshot.keys ?? 0;
    this.canDoubleJump = snapshot.canDoubleJump ?? this.canDoubleJump;
    this.canDash = snapshot.canDash ?? this.canDash;
    this.spawnX = snapshot.spawnX ?? this.spawnX;
    this.spawnY = snapshot.spawnY ?? this.spawnY;
    this.stats = { ...this.stats, ...(snapshot.stats ?? {}) };
    this.dead = this.health <= 0;
    return this;
  }
}

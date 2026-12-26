import { validateAsn, validateRouterId } from './attributes.mjs';

export const STATES = Object.freeze([
  'Idle', 'Connect', 'Active', 'OpenSent', 'OpenConfirm', 'Established',
]);
export const EVENTS = Object.freeze([
  'manualStart', 'manualStop', 'automaticStart', 'tcpConnected', 'tcpFailed',
  'tcpClosed', 'openReceived', 'keepaliveReceived', 'updateReceived',
  'notificationReceived', 'routeRefreshReceived', 'holdTimerExpired',
  'keepaliveTimerExpired', 'connectRetryExpired', 'delayOpenExpired',
  'idleHoldExpired', 'collision',
]);
export class FsmError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FsmError';
  }
}
function fail(message) {
  throw new FsmError(message);
}
export class VirtualClock {
  constructor(start = 0) {
    this.now = start;
  }
  advance(ms) {
    if (!Number.isFinite(ms) || ms < 0) {
      fail(`clock cannot move backwards: ${ms}`);
    }
    this.now += ms;
    return this.now;
  }
  set(now) {
    if (now < this.now) {
      fail('clock cannot move backwards');
    }
    this.now = now;
    return this.now;
  }
}
export class BgpFsm {
  constructor(options = {}) {
    this.localAsn = validateAsn(options.localAsn ?? 65001);
    this.peerAsn = options.peerAsn === undefined ? null : validateAsn(options.peerAsn);
    this.routerId = validateRouterId(options.routerId ?? '10.0.0.1');
    this.peerRouterId = options.peerRouterId
      ? validateRouterId(options.peerRouterId) : null;
    this.holdTime = options.holdTime ?? 180;
    if (this.holdTime !== 0 && this.holdTime < 3) {
      fail('holdTime must be 0 or at least 3');
    }
    this.keepaliveTime = options.keepaliveTime ?? null;
    this.connectRetryBase = options.connectRetryBase ?? 5000;
    this.connectRetryMax = options.connectRetryMax ?? 120000;
    this.delayOpenTime = options.delayOpenTime ?? 0;
    this.idleHoldTime = options.idleHoldTime ?? 0;
    this.passive = Boolean(options.passive);
    this.clock = options.clock || new VirtualClock();
    this.state = 'Idle';
    this.actions = [];
    this.history = [];
    this.listeners = [];
    this.connectRetryCount = 0;
    this.negotiatedHoldTime = null;
    this.negotiatedKeepalive = null;
    this.peerHoldTime = null;
    this.lastError = null;
    this.establishedAt = null;
    this.openSentAt = null;
    this.messagesReceived = 0;
    this.messagesSent = 0;
    this.timers = {
      connectRetry: null,
      hold: null,
      keepalive: null,
      delayOpen: null,
      idleHold: null,
    };
  }
  onTransition(listener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }
  emit(action) {
    const stamped = { at: this.clock.now, ...action };
    this.actions.push(stamped);
    if (action.type.startsWith('send-')) {
      this.messagesSent++;
    }
    return stamped;
  }
  transition(to, event, reason = '') {
    const from = this.state;
    if (from === to) {
      return null;
    }
    this.state = to;
    const record = { from, to, event, reason, at: this.clock.now };
    this.history.push(record);
    for (const listener of this.listeners) {
      listener(record);
    }
    return record;
  }
  setTimer(name, delayMs) {
    if (delayMs === null || delayMs === undefined || delayMs <= 0) {
      this.timers[name] = null;
      return null;
    }
    this.timers[name] = this.clock.now + delayMs;
    return this.timers[name];
  }
  clearTimer(name) {
    this.timers[name] = null;
  }
  clearAllTimers() {
    for (const name of Object.keys(this.timers)) {
      this.timers[name] = null;
    }
  }
  timerRemaining(name) {
    if (this.timers[name] === null) {
      return null;
    }
    return Math.max(0, this.timers[name] - this.clock.now);
  }
  connectRetryDelay() {
    const exponent = Math.min(this.connectRetryCount, 10);
    const delay = this.connectRetryBase * (2 ** exponent);
    return Math.min(delay, this.connectRetryMax);
  }
  startConnectRetry() {
    const delay = this.connectRetryDelay();
    this.setTimer('connectRetry', delay);
    this.emit({ type: 'start-connect-retry', delayMs: delay });
  }
  negotiateHold(peerHoldTime) {
    if (!Number.isInteger(peerHoldTime) || peerHoldTime < 0) {
      fail(`invalid peer hold time: ${peerHoldTime}`);
    }
    if (peerHoldTime !== 0 && peerHoldTime < 3) {
      fail('peer hold time must be 0 or at least 3');
    }
    this.peerHoldTime = peerHoldTime;
    if (this.holdTime === 0 || peerHoldTime === 0) {
      this.negotiatedHoldTime = 0;
      this.negotiatedKeepalive = 0;
    } else {
      this.negotiatedHoldTime = Math.min(this.holdTime, peerHoldTime);
      this.negotiatedKeepalive = this.keepaliveTime
        ?? Math.max(1, Math.floor(this.negotiatedHoldTime / 3));
    }
    return this.negotiatedHoldTime;
  }
  restartHoldTimer() {
    if (this.negotiatedHoldTime && this.negotiatedHoldTime > 0) {
      this.setTimer('hold', this.negotiatedHoldTime * 1000);
    } else {
      this.clearTimer('hold');
    }
  }
  restartKeepaliveTimer() {
    if (this.negotiatedKeepalive && this.negotiatedKeepalive > 0) {
      this.setTimer('keepalive', this.negotiatedKeepalive * 1000);
    } else {
      this.clearTimer('keepalive');
    }
  }
  sendOpen() {
    this.emit({
      type: 'send-open',
      asn: this.localAsn,
      holdTime: this.holdTime,
      routerId: this.routerId,
    });
    this.openSentAt = this.clock.now;
  }
  sendKeepalive() {
    this.emit({ type: 'send-keepalive' });
    this.restartKeepaliveTimer();
  }
  sendNotification(code, subcode, reason) {
    this.emit({ type: 'send-notification', code, subcode, reason });
    this.lastError = { code, subcode, reason };
  }
  goIdle(event, reason, notify = null) {
    if (notify) {
      this.sendNotification(notify.code, notify.subcode, notify.reason || reason);
    }
    this.clearAllTimers();
    this.emit({ type: 'close-connection', reason });
    this.establishedAt = null;
    this.transition('Idle', event, reason);
    if (this.idleHoldTime > 0 && event !== 'manualStop') {
      this.setTimer('idleHold', this.idleHoldTime);
    }
  }
  handle(event, payload = {}) {
    if (!EVENTS.includes(event)) {
      fail(`unknown FSM event: ${event}`);
    }
    const before = this.actions.length;
    const handler = this[`on_${this.state}`];
    if (handler) {
      handler.call(this, event, payload);
    } else {
      fail(`no handler for state ${this.state}`);
    }
    return this.actions.slice(before);
  }
  on_Idle(event) {
    if (event === 'manualStart' || event === 'automaticStart') {
      if (this.timers.idleHold !== null && this.clock.now < this.timers.idleHold) {
        this.emit({ type: 'start-suppressed-idle-hold' });
        return;
      }
      this.clearTimer('idleHold');
      this.connectRetryCount = 0;
      if (this.passive) {
        this.transition('Active', event, 'passive listen');
        this.emit({ type: 'listen' });
      } else {
        this.transition('Connect', event, 'initiating tcp');
        this.emit({ type: 'initiate-tcp' });
        this.startConnectRetry();
      }
      return;
    }
    if (event === 'manualStop') {
      this.emit({ type: 'already-idle' });
      return;
    }
    this.emit({ type: 'ignored', event, state: this.state });
  }
  on_Connect(event, payload) {
    if (event === 'tcpConnected') {
      this.clearTimer('connectRetry');
      this.connectRetryCount = 0;
      if (this.delayOpenTime > 0 && !payload.skipDelayOpen) {
        this.setTimer('delayOpen', this.delayOpenTime);
        this.emit({ type: 'delay-open-started', delayMs: this.delayOpenTime });
        return;
      }
      this.sendOpen();
      this.transition('OpenSent', event);
      return;
    }
    if (event === 'delayOpenExpired') {
      this.clearTimer('delayOpen');
      this.sendOpen();
      this.transition('OpenSent', event);
      return;
    }
    if (event === 'openReceived') {
      this.clearTimer('connectRetry');
      this.acceptOpen(event, payload);
      return;
    }
    if (event === 'tcpFailed' || event === 'tcpClosed') {
      this.clearTimer('connectRetry');
      this.connectRetryCount++;
      this.transition('Active', event, 'tcp failed, listening');
      this.emit({ type: 'listen' });
      this.startConnectRetry();
      return;
    }
    if (event === 'connectRetryExpired') {
      this.connectRetryCount++;
      this.emit({ type: 'initiate-tcp', retry: this.connectRetryCount });
      this.startConnectRetry();
      return;
    }
    if (event === 'manualStop') {
      this.goIdle(event, 'manual stop', { code: 6, subcode: 2 });
      return;
    }
    this.unexpected(event);
  }
  on_Active(event, payload) {
    if (event === 'tcpConnected') {
      this.clearTimer('connectRetry');
      this.connectRetryCount = 0;
      if (this.delayOpenTime > 0 && !payload.skipDelayOpen) {
        this.setTimer('delayOpen', this.delayOpenTime);
        return;
      }
      this.sendOpen();
      this.transition('OpenSent', event);
      return;
    }
    if (event === 'delayOpenExpired') {
      this.clearTimer('delayOpen');
      this.sendOpen();
      this.transition('OpenSent', event);
      return;
    }
    if (event === 'openReceived') {
      this.clearTimer('connectRetry');
      this.acceptOpen(event, payload);
      return;
    }
    if (event === 'connectRetryExpired') {
      this.transition('Connect', event, 'retrying tcp');
      this.emit({ type: 'initiate-tcp', retry: this.connectRetryCount });
      this.startConnectRetry();
      return;
    }
    if (event === 'tcpFailed' || event === 'tcpClosed') {
      this.emit({ type: 'listen' });
      return;
    }
    if (event === 'manualStop') {
      this.goIdle(event, 'manual stop');
      return;
    }
    this.unexpected(event);
  }
  acceptOpen(event, payload) {
    const peerAsn = payload.asn ?? this.peerAsn;
    if (this.peerAsn !== null && peerAsn !== this.peerAsn) {
      this.goIdle(event, 'bad peer AS', { code: 2, subcode: 2 });
      return;
    }
    if (payload.routerId && payload.routerId === this.routerId) {
      this.goIdle(event, 'bad BGP identifier', { code: 2, subcode: 3 });
      return;
    }
    try {
      this.negotiateHold(payload.holdTime ?? 180);
    } catch (error) {
      this.goIdle(event, error.message, { code: 2, subcode: 6 });
      return;
    }
    this.messagesReceived++;
    if (this.state !== 'OpenSent') {
      this.sendOpen();
    }
    this.sendKeepalive();
    this.restartHoldTimer();
    this.transition('OpenConfirm', event);
  }
  on_OpenSent(event, payload) {
    if (event === 'openReceived') {
      this.acceptOpen(event, payload);
      return;
    }
    if (event === 'tcpClosed' || event === 'tcpFailed') {
      this.transition('Active', event, 'tcp closed in OpenSent');
      this.emit({ type: 'listen' });
      this.startConnectRetry();
      return;
    }
    if (event === 'notificationReceived') {
      this.messagesReceived++;
      this.goIdle(event, 'notification in OpenSent');
      return;
    }
    if (event === 'holdTimerExpired') {
      this.goIdle(event, 'hold timer expired', { code: 4, subcode: 0 });
      return;
    }
    if (event === 'manualStop') {
      this.goIdle(event, 'manual stop', { code: 6, subcode: 2 });
      return;
    }
    if (event === 'collision') {
      this.resolveCollision(payload);
      return;
    }
    this.unexpected(event);
  }
  on_OpenConfirm(event, payload) {
    if (event === 'keepaliveReceived') {
      this.messagesReceived++;
      this.restartHoldTimer();
      this.establishedAt = this.clock.now;
      this.transition('Established', event);
      this.emit({ type: 'session-established' });
      return;
    }
    if (event === 'notificationReceived') {
      this.messagesReceived++;
      this.goIdle(event, 'notification in OpenConfirm');
      return;
    }
    if (event === 'tcpClosed' || event === 'tcpFailed') {
      this.goIdle(event, 'tcp closed in OpenConfirm');
      return;
    }
    if (event === 'holdTimerExpired') {
      this.goIdle(event, 'hold timer expired', { code: 4, subcode: 0 });
      return;
    }
    if (event === 'keepaliveTimerExpired') {
      this.sendKeepalive();
      return;
    }
    if (event === 'manualStop') {
      this.goIdle(event, 'manual stop', { code: 6, subcode: 2 });
      return;
    }
    if (event === 'collision') {
      this.resolveCollision(payload);
      return;
    }
    this.unexpected(event);
  }
  on_Established(event, payload) {
    if (event === 'keepaliveReceived' || event === 'updateReceived'
      || event === 'routeRefreshReceived') {
      this.messagesReceived++;
      this.restartHoldTimer();
      this.emit({ type: 'message-accepted', event });
      return;
    }
    if (event === 'keepaliveTimerExpired') {
      this.sendKeepalive();
      return;
    }
    if (event === 'holdTimerExpired') {
      this.goIdle(event, 'hold timer expired', { code: 4, subcode: 0 });
      return;
    }
    if (event === 'notificationReceived') {
      this.messagesReceived++;
      this.goIdle(event, payload.reason || 'notification received');
      return;
    }
    if (event === 'tcpClosed' || event === 'tcpFailed') {
      this.goIdle(event, 'tcp closed');
      return;
    }
    if (event === 'manualStop') {
      this.goIdle(event, 'manual stop', { code: 6, subcode: 2 });
      return;
    }
    this.unexpected(event);
  }
  unexpected(event) {
    this.goIdle(event, `unexpected ${event} in ${this.state}`, { code: 5, subcode: 0 });
  }
  resolveCollision(payload = {}) {
    const peerId = payload.peerRouterId || this.peerRouterId;
    if (!peerId) {
      this.goIdle('collision', 'collision without peer id', { code: 6, subcode: 7 });
      return;
    }
    const localWins = this.routerId > peerId;
    if (localWins) {
      this.emit({ type: 'collision-keep-local', peerRouterId: peerId });
    } else {
      this.goIdle('collision', 'collision: peer wins', { code: 6, subcode: 7 });
    }
  }
  tick(ms) {
    const target = this.clock.now + ms;
    const fired = [];
    let guard = 0;
    while (guard++ < 10000) {
      let nextName = null;
      let nextAt = Number.POSITIVE_INFINITY;
      for (const [name, at] of Object.entries(this.timers)) {
        if (at !== null && at <= target && at < nextAt) {
          nextName = name;
          nextAt = at;
        }
      }
      if (nextName === null) {
        break;
      }
      this.clock.set(nextAt);
      this.timers[nextName] = null;
      const eventByTimer = {
        connectRetry: 'connectRetryExpired',
        hold: 'holdTimerExpired',
        keepalive: 'keepaliveTimerExpired',
        delayOpen: 'delayOpenExpired',
        idleHold: 'idleHoldExpired',
      };
      const event = eventByTimer[nextName];
      if (event === 'idleHoldExpired') {
        fired.push({ timer: nextName, event, at: nextAt });
        continue;
      }
      const actions = this.handle(event);
      fired.push({ timer: nextName, event, at: nextAt, actions });
      if (this.state === 'Idle' && event === 'holdTimerExpired') {
        break;
      }
    }
    this.clock.set(target);
    return fired;
  }
  isEstablished() {
    return this.state === 'Established';
  }
  uptimeMs() {
    if (this.establishedAt === null) {
      return 0;
    }
    return this.clock.now - this.establishedAt;
  }
  snapshot() {
    return {
      state: this.state,
      localAsn: this.localAsn,
      peerAsn: this.peerAsn,
      routerId: this.routerId,
      peerRouterId: this.peerRouterId,
      negotiatedHoldTime: this.negotiatedHoldTime,
      negotiatedKeepalive: this.negotiatedKeepalive,
      connectRetryCount: this.connectRetryCount,
      messagesReceived: this.messagesReceived,
      messagesSent: this.messagesSent,
      uptimeMs: this.uptimeMs(),
      timers: { ...this.timers },
      lastError: this.lastError,
    };
  }
}
export function driveToEstablished(fsm, peerOpen = {}) {
  fsm.handle('manualStart');
  fsm.handle('tcpConnected', { skipDelayOpen: true });
  fsm.handle('openReceived', {
    asn: fsm.peerAsn ?? peerOpen.asn ?? 65002,
    holdTime: peerOpen.holdTime ?? 180,
    routerId: peerOpen.routerId ?? '10.0.0.2',
  });
  fsm.handle('keepaliveReceived');
  return fsm;
}
export function transitionTable() {
  return {
    Idle: { manualStart: 'Connect|Active' },
    Connect: { tcpConnected: 'OpenSent', tcpFailed: 'Active', openReceived: 'OpenConfirm' },
    Active: { tcpConnected: 'OpenSent', connectRetryExpired: 'Connect', openReceived: 'OpenConfirm' },
    OpenSent: { openReceived: 'OpenConfirm', tcpClosed: 'Active', notificationReceived: 'Idle' },
    OpenConfirm: { keepaliveReceived: 'Established', notificationReceived: 'Idle', holdTimerExpired: 'Idle' },
    Established: { keepaliveReceived: 'Established', updateReceived: 'Established', holdTimerExpired: 'Idle' },
  };
}

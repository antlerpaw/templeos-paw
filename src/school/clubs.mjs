import { Rng, clamp, mean } from "./rng.mjs";
import { CLUB_DEFS, clubById } from "./content.mjs";
export function createClubState(seed = 1, npcs = []) {
  const rng = new Rng("clubs:" + seed);
  const clubs = {};
  for (const def of CLUB_DEFS) {
    const members = npcs.filter((n) => n.clubId === def.id).map((n) => n.id);
    clubs[def.id] = {
      clubId: def.id,
      members,
      playerJoined: false,
      playerRank: 0,
      playerXp: 0,
      attendance: 0,
      morale: clamp(rng.gaussian(62, 10), 25, 95),
      budget: rng.int(400, 1400),
      projects: [],
      meetings: 0,
    };
  }
  return clubs;
}
export function clubCapacityLeft(state, clubId) {
  const def = clubById(clubId);
  const club = state[clubId];
  return def.capacity - club.members.length - (club.playerJoined ? 1 : 0);
}
export function canJoin(state, clubId, coins = 0) {
  const def = clubById(clubId);
  if (!def) return { ok: false, reason: "unknown club" };
  if (state[clubId].playerJoined) return { ok: false, reason: "already a member" };
  if (clubCapacityLeft(state, clubId) <= 0) return { ok: false, reason: "club is full" };
  if (coins < def.cost) return { ok: false, reason: "not enough pocket money" };
  const joined = Object.values(state).filter((c) => c.playerJoined).length;
  if (joined >= 3) return { ok: false, reason: "max 3 clubs, even clouds need rest" };
  return { ok: true, cost: def.cost };
}
export function joinClub(state, clubId, coins = 0) {
  const check = canJoin(state, clubId, coins);
  if (!check.ok) return check;
  state[clubId].playerJoined = true;
  state[clubId].morale = clamp(state[clubId].morale + 3, 0, 100);
  return { ok: true, clubId, cost: check.cost, name: clubById(clubId).name };
}
export function leaveClub(state, clubId) {
  if (!state[clubId]?.playerJoined) return { ok: false, reason: "not a member" };
  state[clubId].playerJoined = false;
  state[clubId].morale = clamp(state[clubId].morale - 2, 0, 100);
  return { ok: true, clubId };
}
export function joinedClubs(state) {
  return Object.values(state).filter((c) => c.playerJoined).map((c) => c.clubId);
}
export function clubsOnDay(state, weekday) {
  return CLUB_DEFS.filter((d) => d.day === weekday).map((d) => ({ def: d, state: state[d.id] }));
}
export function rankName(rank) {
  return ["new sprout", "regular", "helper", "vice captain", "captain"][clamp(rank, 0, 4)] ?? "regular";
}
export function attendClub(state, clubId, opts = {}) {
  const club = state[clubId];
  const def = clubById(clubId);
  if (!club || !def) return { ok: false, reason: "unknown club" };
  const rng = opts.rng ?? new Rng("attend:" + clubId + ":" + (opts.day ?? 0));
  club.meetings++;
  const present = club.members.filter(() => rng.bool(0.82));
  let result = { ok: true, clubId, present: present.length, subjectId: def.subject, xpGain: 0, morale: club.morale };
  if (club.playerJoined) {
    club.attendance++;
    const gain = Math.round(10 + rng.gaussian(4, 2) + club.morale / 12);
    club.playerXp += gain;
    result.xpGain = gain;
    const newRank = rankForXp(club.playerXp);
    if (newRank > club.playerRank) {
      club.playerRank = newRank;
      result.promotedTo = rankName(newRank);
    }
    club.morale = clamp(club.morale + rng.gaussian(1.2, 1.5), 0, 100);
    result.rank = rankName(club.playerRank);
  }
  result.morale = club.morale;
  result.activity = activityFor(def, rng);
  return result;
}
export function rankForXp(xp) {
  if (xp >= 420) return 4;
  if (xp >= 260) return 3;
  if (xp >= 140) return 2;
  if (xp >= 55) return 1;
  return 0;
}
export function activityFor(def, rng) {
  const byClub = {
    "cloud-watch": ["named twelve cloud shapes", "sketched a deer-shaped cloud", "logged wind ribbons"],
    "sata-andagi": ["fried a golden batch", "tested honey glaze", "counted perfect round ones"],
    "stamp-press": ["carved a tiny cloud stamp", "printed festival cards", "mixed pastel ink"],
    "logic-puzzle": ["solved a sequence riddle", "built a logic grid", "traded puzzle cards"],
    "deer-friends": ["cleaned the courtyard corner", "left water for the guest deer", "planted soft grass"],
    "tiny-band": ["practiced bell chorus", "tuned tiny triangles", "rehearsed festival song"],
    "story-roof": ["read a slow story aloud", "wrote diary poems", "traded book stamps"],
    "paw-code": ["coded a cloud animation", "debugged a tiny game", "drew sprites with loops"],
  };
  return rng.pick(byClub[def.id] ?? ["had a gentle meeting"]);
}
export function startProject(state, clubId, title, cost = 200, days = 5) {
  const club = state[clubId];
  if (!club) return { ok: false, reason: "unknown club" };
  if (club.budget < cost) return { ok: false, reason: "club budget too small" };
  club.budget -= cost;
  const project = { id: clubId + "-p" + (club.projects.length + 1), title, cost, progress: 0, daysLeft: days, done: false };
  club.projects.push(project);
  return { ok: true, project };
}
export function advanceProjects(state, rng = new Rng(1)) {
  const finished = [];
  for (const club of Object.values(state)) {
    for (const p of club.projects) {
      if (p.done) continue;
      p.progress = clamp(p.progress + rng.float(12, 30) + club.morale / 8, 0, 100);
      p.daysLeft--;
      if (p.progress >= 100 || p.daysLeft <= 0) {
        p.done = true;
        p.success = p.progress >= 70;
        club.morale = clamp(club.morale + (p.success ? 8 : -5), 0, 100);
        finished.push({ clubId: club.clubId, project: p });
      }
    }
  }
  return finished;
}
export function clubLeaderboard(state) {
  return Object.values(state)
    .map((c) => ({ clubId: c.clubId, name: clubById(c.clubId).name, members: c.members.length + (c.playerJoined ? 1 : 0), morale: Math.round(c.morale), budget: c.budget, score: Math.round(c.morale * 0.6 + c.members.length * 3 + c.meetings * 1.5) }))
    .sort((a, b) => b.score - a.score);
}
export function recommendClub(state, mastery, npcs = []) {
  const scored = CLUB_DEFS.map((def) => {
    const club = state[def.id];
    const friendsThere = npcs.filter((n) => n.clubId === def.id && n.affinity >= 45).length;
    const subjectLevel = mastery?.[def.subject]?.level ?? 40;
    let score = friendsThere * 14 + club.morale * 0.35 + (100 - Math.abs(subjectLevel - 60)) * 0.25;
    if (club.playerJoined) score -= 100;
    if (clubCapacityLeft(state, def.id) <= 0) score -= 100;
    return { clubId: def.id, name: def.name, score: Math.round(score), friendsThere };
  });
  return scored.sort((a, b) => b.score - a.score);
}
export function totalAttendance(state) {
  return Object.values(state).reduce((a, c) => a + c.attendance, 0);
}
export function averageMorale(state) {
  return mean(Object.values(state), (c) => c.morale);
}

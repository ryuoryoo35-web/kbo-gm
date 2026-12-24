/* KBO 10구단 GM 시뮬레이터 - 전체 통합 script.js */

const STORAGE_KEY = "ootp_kbo_600_v19";
const IDB_DB_NAME = "KboGmSimulatorDB";
const IDB_STORE_NAME = "saves";
const IDB_RECORD_KEY = "main_save_v1"; // 1번 슬롯 (예전 세이브와 같은 자리)
// 저장 슬롯 3칸: 1번은 기존 키 그대로, 2·3번은 새 키
const SAVE_SLOT_COUNT = 3;
const ACTIVE_SLOT_KEY = "kbo_gm_active_slot";
let activeSlot = (() => { try { const v = parseInt(localStorage.getItem(ACTIVE_SLOT_KEY), 10); return v >= 1 && v <= SAVE_SLOT_COUNT ? v : 1; } catch (_) { return 1; } })();
const slotRecordKey = n => n === 1 ? IDB_RECORD_KEY : `save_slot_${n}`;
const slotMetaKey = n => `slot_meta_${n}`;
const slotLocalKey = n => n === 1 ? STORAGE_KEY : `${STORAGE_KEY}_s${n}`;
function setActiveSlot(n) { activeSlot = n; try { localStorage.setItem(ACTIVE_SLOT_KEY, String(n)); } catch (_) {} }

const MIN_SALARY_WON = 33000000;
const FIRST_SQUAD_LIMIT = 29; // 2026년 1군 등록 29명 · 출장 27명
const SEPT_FIRST_SQUAD_LIMIT = 34; // 9월 확대 엔트리 +5명 (기존 방식 유지)
const GAME_ENTRY_LIMIT = 27;
const RESERVE_LIST_LIMIT = 68; // 2026년 아시아쿼터 도입으로 소속선수 정원 65 → 68명
// 보류선수(소속선수) 정원 계산: 군보류·육성선수 제외
const countsTowardReserve = p => p.level !== "군보류" && !p.isDevelopmental;
const reserveCount = team => (team.roster || []).filter(countsTowardReserve).length;

const REGIONS = [
  "서울", "부산", "대구", "광주", "대전", "인천",
  "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"
];

const NATIONALITIES = [
  "대한민국", "미국", "도미니카공화국", "푸에르토리코", "쿠바",
  "베네수엘라", "일본", "대만", "캐나다", "호주", "파나마"
];

const PITCH_TYPES = ["직구", "슬라이더", "커브", "체인지업", "포크", "커터", "싱커"];
const FIELD_POS_LIST = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"];
const LINEUP_DEFENSE_SLOTS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];
const BULLPEN_ROLES = ["필승조", "추격조", "롱릴리프", "원포인트", "스윙맨"];
const PITCHER_SPECIFIC_ROLES = ["선발", "롱릴리프", "셋업", "마무리", "추격조"];

const SECOND_REQUIRED_COACH_ROLES = ["감독", "투수코치", "타격코치"];
// 표시 순서: 감독 → 수석 → 전력분석 → 투수 → 투수 보조 → 불펜 → 타격 → 타격 보조 → 수비 → 1루 주루 → 3루 주루 → 배터리 → 재활 → 트레이너
// (목록에 없던 보직은 비슷한 자리에: QC는 전력분석 뒤, 야수 총괄은 타격 앞, 작전은 타격 보조 뒤, 외야 수비는 수비 뒤, 멘탈은 재활 앞)
// 병역 상태 (면제는 사유별로 나눔)
const MILITARY_VALUES = ["미필", "복무중", "군필", "면제(질병)", "면제(국제대회)", "해당 없음"];
const ALL_STAFF_ROLES = [
  "감독", "수석코치", "전력분석코치", "QC코치", "투수 총괄 코치", "투수코치", "투수 보조 코치", "불펜코치",
  "야수 총괄 코치", "타격코치", "타격 보조 코치", "작전코치", "수비코치", "외야 수비코치",
  "1루 주루코치", "3루 주루코치", "배터리코치", "멘탈코치", "재활코치", "트레이너"
];
// 표시 순서: 보직 목록 순 (단장 맨 앞, 인스트럭터 맨 뒤)
function staffRoleOrder(role) {
  if (role === GM_ROLE) return -1;
  const i = ALL_STAFF_ROLES.indexOf(role);
  return i >= 0 ? i : (role === INSTRUCTOR_ROLE ? 90 : 80);
}
function sortedStaffEntries(list) {
  return (list || []).map((s, i) => ({ s, i })).sort((a, b) => staffRoleOrder(a.s.role) - staffRoleOrder(b.s.role) || a.i - b.i);
}
// 인스트럭터: 2군에만, 팀당 1명 (필수 아님 · 코치 시장에서 영입) → 25세 이하 2군 선수 성장
const INSTRUCTOR_ROLE = "인스트럭터";
// 예전 보직 이름 → 새 이름
const STAFF_ROLE_RENAMES = { "주루코치": "1루 주루코치", "스카우트": "스카우터" };
function migrateStaffRoleNames(st) {
  const fix = s => {
    if (!s) return;
    if (STAFF_ROLE_RENAMES[s.role]) s.role = STAFF_ROLE_RENAMES[s.role];
    setSubs(s, subsOf(s).map(r => STAFF_ROLE_RENAMES[r] || r));
    if (STAFF_ROLE_RENAMES[s.specialtyRole]) s.specialtyRole = STAFF_ROLE_RENAMES[s.specialtyRole];
    if (s.role === "감독" || s.role === "단장") setSubs(s, []); // 감독·단장은 겸임 불가 (겸임으로 맡을 수도 없음)
  };
  const fixVac = o => { if (o && Array.isArray(o.vacantRoles)) o.vacantRoles = o.vacantRoles.map(r => STAFF_ROLE_RENAMES[r] || r); };
  (st.teams || []).forEach(t => { (t.staffList || []).forEach(fix); fixVac(t); });
  (st.secondTeams || []).forEach(t => { (t.staffList || []).forEach(fix); fixVac(t); });
  (st.coachFA || []).forEach(x => fix(x.staff));
}
// 겸임(겸업): 코치 한 명이 부보직을 하나 더 맡음. 부보직 효과는 60% (감독·단장은 부보직 불가)
const SUB_ROLE_EFF = 0.6;
const SUB_ROLE_MAX = 3; // 겸임은 최대 3개
function subsOf(s) {
  if (!s) return [];
  if (Array.isArray(s.subRoles)) return s.subRoles.filter(Boolean);
  return s.subRole ? [s.subRole] : [];
}
function setSubs(s, arr) {
  if (!s) return;
  const list = [...new Set((arr || []).filter(r => r && r !== s.role && r !== "감독" && r !== "단장"))].slice(0, SUB_ROLE_MAX);
  s.subRoles = list;
  s.subRole = list[0] || "";
}
const hasRoleOrSub = (s, role) => !!s && (s.role === role || subsOf(s).includes(role));
const SUB_ROLE_OPTIONS = ALL_STAFF_ROLES.filter(r => r !== "감독" && r !== "단장");
// 해당 보직을 맡은 사람과 효과 비율 (본보직 1.0 → 없으면 겸임자 중 가장 나은 사람 0.6)
const PREF_ROLE_BONUS = 1.2;
function staffForRole(team, roles, key) {
  const list = (team && team.staffList) || [];
  const rs = Array.isArray(roles) ? roles : [roles];
  const main = list.filter(x => rs.includes(x.role));
  const subHit = x => subsOf(x).find(r => rs.includes(r));
  const sub = list.filter(x => !rs.includes(x.role) && subHit(x));
  const val = x => (key ? ensureCoachRatings(x)[key] : 50);
  // 선호 보직에서 일하면 효과 +20%
  const prefB = (x, r) => (x.prefTask && x.prefTask === r ? PREF_ROLE_BONUS : 1);
  const cand = [...main.map(x => ({ s: x, eff: prefB(x, x.role) })), ...sub.map(x => ({ s: x, eff: SUB_ROLE_EFF * prefB(x, subHit(x)) }))];
  if (!cand.length) return null;
  // 실효 능력: 50 + (능력-50) × 효과
  return cand.sort((a, b) => (50 + (val(b.s) - 50) * b.eff) - (50 + (val(a.s) - 50) * a.eff))[0];
}
// 표에서 긴 보직 이름은 두 줄로
const ROLE_CELL_BREAK = { "야수 총괄 코치": "야수<br>총괄 코치", "투수 총괄 코치": "투수<br>총괄 코치", "외야 수비코치": "외야<br>수비코치", "투수 보조 코치": "투수<br>보조코치", "타격 보조 코치": "타격<br>보조코치" };
function roleCellText(role) { return ROLE_CELL_BREAK[role] || esc(role); }
function roleCellHtml(s) { return `${roleCellText(s.role)}${s.interim ? " 대행" : ""}${subsOf(s).length ? `<br><span class="role-sub">겸 ${esc(subsOf(s).join("·"))}</span>` : ""}`; }
function roleLabel(s) { return `${s.role}${s.interim ? " 대행" : ""}${subsOf(s).length ? ` · 겸 ${subsOf(s).join("·")}` : ""}`; }
// 단장은 AI 구단에만 (유저 구단의 단장은 유저 본인)
const GM_ROLE = "단장";
// 직종: 단장 / 감독 / 코치 / 스카우터 / 트레이너
function staffOccupation(role) {
  return role === "단장" ? "단장" : role === "감독" ? "감독" : role === "스카우터" ? "스카우터" : (role === "트레이너" || role === "재활코치") ? "트레이너" : "코치";
}

const INJURY_BODY_PARTS = ["어깨", "팔꿈치", "햄스트링", "허리", "손목", "발목"];
// 부상 유형: [이름, 부위, 최소일, 최대일, 대상(P=투수 · B=타자 · A=공통), 가중치]
// 예상 회복 30일 이하는 10일 부상자 명단, 31일 이상은 60일 부상자 명단
const INJURY_TYPES = [
  ["허리 근육 뭉침", "허리", 7, 14, "A", 10],
  ["햄스트링 경미한 염좌", "햄스트링", 10, 21, "A", 9],
  ["발목 염좌", "발목", 7, 20, "A", 8],
  ["종아리 근육 경련", "종아리", 7, 14, "A", 6],
  ["무릎 타박상", "무릎", 7, 14, "A", 5],
  ["옆구리 근육 미세 손상", "옆구리", 14, 30, "A", 6],
  ["허벅지 앞쪽 근육 미세 손상", "허벅지", 10, 25, "A", 4],
  ["감기 몸살", "전신", 7, 10, "A", 3],
  ["손가락 물집", "손가락", 7, 12, "P", 7],
  ["팔꿈치 염증", "팔꿈치", 10, 28, "P", 8],
  ["어깨 염증", "어깨", 10, 28, "P", 8],
  ["전완근 뭉침", "팔뚝", 10, 21, "P", 6],
  ["몸에 맞는 공 손등 타박상", "손", 7, 14, "B", 7],
  ["손목 염좌", "손목", 10, 25, "B", 6],
  ["옆구리(내복사근) 부분 파열", "옆구리", 35, 56, "A", 3],
  ["햄스트링 부분 파열", "햄스트링", 40, 70, "A", 3],
  ["발목 인대 파열", "발목", 45, 80, "A", 2],
  ["허리 디스크", "허리", 40, 75, "A", 2],
  ["무릎 반월판 손상 수술", "무릎", 60, 100, "A", 1.2],
  ["아킬레스건 파열", "발목", 150, 200, "A", 0.3],
  ["팔꿈치 굴곡근 손상", "팔꿈치", 40, 70, "P", 2.5],
  ["어깨 회전근개 손상", "어깨", 60, 120, "P", 1.5],
  ["팔꿈치 뼛조각 제거 수술", "팔꿈치", 60, 90, "P", 1.5],
  ["팔꿈치 인대 파열 (토미존 수술)", "팔꿈치", 200, 300, "P", 0.6],
  ["손가락 골절", "손가락", 35, 56, "B", 2],
  ["손목 유구골 골절", "손목", 42, 60, "B", 1.5],
  ["갈비뼈 골절", "옆구리", 35, 50, "B", 1]
];
const IL_MIN_DAYS = { 10: 10, 60: 60 };
function rollInjuryType(p) {
  const kind = isPitcherPos(p.pos) ? "P" : "B";
  const pool = INJURY_TYPES.filter(x => x[4] === "A" || x[4] === kind);
  let r = Math.random() * pool.reduce((a, x) => a + x[5], 0);
  const t = pool.find(x => (r -= x[5]) < 0) || pool[0];
  const days = rand(t[2], t[3]);
  return { name: t[0], part: t[1], daysLeft: days, total: days, rec: days > 30 ? 60 : 10, il: 0, ilLeft: 0, severe: days > 30 };
}
// 부상으로 출전 불가 (회복 전)
function isHurt(p) { return !!(p && p.injury && p.injury.daysLeft > 0); }
// 부상자 명단 종류 (0 = 미등록). 예전 세이브의 IL 선수는 부상 정도로 채움
function injuryIl(inj, p = null) {
  if (!inj) return 0;
  if (!inj.il && p && p.level === "IL") { inj.il = inj.severe || (inj.daysLeft || 0) > 30 ? 60 : 10; inj.ilLeft = 0; }
  return inj.il || 0;
}
function injuryName(inj) { return inj ? (inj.name || `${inj.part} 부상`) : ""; }
function injuryRec(inj) { return inj ? (inj.rec || ((inj.total || inj.daysLeft || 0) > 30 ? 60 : 10)) : 10; }
function ilLabel(p) { return p && p.level === "IL" && p.injury ? `IL-${injuryIl(p.injury, p)}` : p ? p.level : ""; }
function ilReady(p) { return !!(p && p.level === "IL" && (!p.injury || (!(p.injury.daysLeft > 0) && !(p.injury.ilLeft > 0)))); }
function injuryStatusText(inj, p = null) {
  if (!inj) return "";
  const il = injuryIl(inj, p);
  const head = il ? `${il}일 부상자 명단` : "출전 불가 (부상자 명단 미등록)";
  if (inj.daysLeft > 0) return `${head} · ${injuryName(inj)} (${inj.intl ? "복귀" : "회복"}까지 ${inj.daysLeft}일${il && inj.ilLeft > 0 ? ` · 최소 등록 ${inj.ilLeft}일 남음` : ""})`;
  return inj.ilLeft > 0 ? `${head} · ${injuryName(inj)} 회복 · 최소 등록 기간 ${inj.ilLeft}일 남음` : `${head} · ${injuryName(inj)} 회복 · 엔트리 등록 가능`;
}
// 에디터: 로스터 상태가 IL일 때만 명단 종류 · 부상 일수 · 부상명 입력칸 표시
function onAdvSquadChange() {
  const box = byId("pAdvIlBox");
  if (box) box.style.display = getVal("pAdvSquad") === "IL" ? "" : "none";
}
// 에디터 저장: IL 명단 종류(10/60) · 회복까지 일수 · 부상명 반영
function applyAdvIlEdit(p, wasIl, prevLevel) {
  const il = Number(getVal("pAdvIlType", "10")) === 60 ? 60 : 10;
  const d = Math.max(0, Math.min(400, parseInt(getVal("pAdvInjDays"), 10) || 0));
  const nm = String(getVal("pAdvInjName", "") || "").trim().slice(0, 30);
  if (!p.injury) p.injury = { name: nm || "부상", part: "", daysLeft: d, total: d, rec: d > 30 ? 60 : 10, il: 0, ilLeft: 0, severe: d > 30 };
  const inj = p.injury;
  const prevIl = wasIl ? injuryIl(inj, p) : 0;
  if (nm) inj.name = nm;
  inj.daysLeft = d;
  inj.total = Math.max(inj.total || 0, d);
  inj.rec = d > 30 ? 60 : 10;
  inj.severe = d > 30;
  inj.il = il;
  if (!wasIl || prevIl !== il) { inj.ilLeft = IL_MIN_DAYS[il]; if (!wasIl) inj.ilFrom = prevLevel === "1군" ? "1군" : "2군"; }
  else inj.ilLeft = Math.min(inj.ilLeft || 0, IL_MIN_DAYS[il]);
}
// 유저: 부상 선수를 10일/60일 부상자 명단에 직접 등록
function registerInjuredList(teamId, playerId, days) {
  const team = getTeamById(Number(teamId));
  const p = team && team.roster.find(x => x.id === playerId);
  if (!p || !p.injury) return;
  if (p.level === "IL" || p.level === "군보류") return;
  days = Number(days) === 60 ? 60 : 10;
  p.injury.il = days;
  p.injury.ilLeft = IL_MIN_DAYS[days];
  p.injury.ilFrom = p.level;
  p.level = "IL";
  p.squad = "SECOND";
  if (Array.isArray(p.injuryLog) && p.injuryLog[0] && p.injuryLog[0].name === injuryName(p.injury)) p.injuryLog[0].il = days;
  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
  saveToStorage();
  renderAll();
  notify(`${p.name} 선수를 ${days}일 부상자 명단에 등록했습니다 (최소 ${days}일).`);
}
function openInjuryRegister(teamId, playerId) {
  const team = getTeamById(Number(teamId));
  const p = team && team.roster.find(x => x.id === playerId);
  if (!p || !p.injury) return;
  const rec = injuryRec(p.injury);
  setText("actionModalTitle", `부상자 명단 등록 · ${p.name}`);
  setHtml("actionModalBody", `<div class="sub-info mb-8">${esc(injuryName(p.injury))} · 회복까지 약 ${p.injury.daysLeft}일 · 현재 ${esc(p.level)}</div>
    <div class="sub-info mb-8">부상자 명단에 올리면 엔트리 자리가 빠지고, 최소 등록 기간이 지나고 회복한 뒤 직접 엔트리에 다시 등록할 수 있습니다. 권장: <b>${rec}일</b></div>
    <div style="display:flex;gap:8px;">
      <button class="btn-main" style="flex:1" onclick="closeActionModal();registerInjuredList(${team.id}, '${p.id}', 10)">10일 명단${rec === 10 ? " (권장)" : ""}</button>
      <button class="btn-main" style="flex:1" onclick="closeActionModal();registerInjuredList(${team.id}, '${p.id}', 60)">60일 명단${rec === 60 ? " (권장)" : ""}</button>
    </div>`);
  const bd = byId("actionModalBackdrop"); if (bd) bd.style.display = "flex";
}
// 부상자 명단 해제: 1군 또는 2군으로
function activateFromIl(teamId, playerId, target) {
  const team = getTeamById(Number(teamId));
  const p = team && team.roster.find(x => x.id === playerId);
  if (!p || p.level !== "IL") return;
  if (!ilReady(p)) { notify(p.injury && p.injury.daysLeft > 0 ? `${p.name}: 아직 회복 중입니다 (${p.injury.daysLeft}일 남음).` : `${p.name}: 최소 등록 기간이 ${p.injury.ilLeft}일 남았습니다.`); return; }
  if (target === "1군") {
    const check = validateRosterLevelMove(team, p, "1군", { allowRecallBypass: true });
    if (!check.ok) { notify(check.reason); return; }
  }
  p.injury = null;
  p.level = target === "1군" ? "1군" : "2군";
  p.squad = target === "1군" ? "FIRST" : "SECOND";
  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
  saveToStorage();
  renderAll();
  notify(`${p.name} 선수를 부상자 명단에서 해제해 ${p.level}에 등록했습니다.`);
}
function logInjury(p, inj) {
  if (!Array.isArray(p.injuryLog)) p.injuryLog = [];
  p.injuryLog.unshift({ y: curSeasonYear(), date: typeof formatGameDateLabel === "function" ? formatGameDateLabel(state.seasonYear, state.gamesPlayed).replace(/^\d{4}[-.\s]*/, "") : "", name: injuryName(inj), il: inj.il, days: inj.total || inj.daysLeft });
  p.injuryLog = p.injuryLog.slice(0, 30);
}

const DEFAULT_RULES = {
  // KBO 경쟁균형세(샐러리캡): 2025년 137억1165만원 → 2026~2028년 매년 5% 인상 (2026년 143억9723만원)
  // 산정: 연봉 상위 40명 합계 (외국인·아시아쿼터·신인 제외). 초과 1회 50% · 2회 연속 100% · 3회 연속 150%
  capUpperWon: 14397230000,
  capLowerWon: 6065380000, // 2026 KBO 하한액 60억6538만원
  capPenaltyPct: 30,
  expectDropPct: 12,
  fireThresholdPct: 35,
  firstDraftEnabled: false
};

const DEFAULT_OFFICE_SLOTS = [
  { id: "CALENDAR", title: "📅 일정 달력", enabled: true },
  { id: "MAILBOX", title: "메일함", enabled: true },
  { id: "TEAM_SUMMARY", title: "내 구단 핵심 지표", enabled: true },
  { id: "LEAGUE_TRANSACTIONS", title: "최신 리그 뉴스", enabled: true },
  { id: "STANDINGS_PREVIEW", title: "리그 순위 TOP 5", enabled: true },
  { id: "ROSTER_HEALTH", title: "1군·2군·IL 엔트리 현황", enabled: true }
];

// 구단별 게임 제목 (구단 순서: 히어로즈, 트윈스, 베어스, 위즈, 랜더스, 이글스, 라이온즈, 타이거즈, 자이언츠, 다이노스)
// 빈 문자열이면 "구단명 시뮬레이터". 설정 탭 [게임 제목]에서 입력한 값이 있으면 그 값이 우선합니다.
const TEAM_SIM_TITLES = [
  "빌리장석 시뮬레이터",
  "아갈차 시뮬레이터",
  "갓태룡 시뮬레이터",
  "나도현 시뮬레이터",
  "정용진 시뮬레이터",
  "김회장님 시뮬레이터",
  "대종열 시뮬레이터",
  "심재학 시뮬레이터",
  "이택근 시뮬레이터",
  "산타선남 시뮬레이터"
];

function getSimTitle(team) {
  const custom = state && state.customSimTitles && state.customSimTitles[team.id];
  return (custom && custom.trim()) || TEAM_SIM_TITLES[team.id] || `${team.name} 시뮬레이터`;
}

function onSimTitleChange(value) {
  const team = getUserTeam();
  if (!state.customSimTitles || typeof state.customSimTitles !== "object") state.customSimTitles = {};
  const v = String(value || "").trim().slice(0, 30);
  if (v) state.customSimTitles[team.id] = v; else delete state.customSimTitles[team.id];
  saveToStorage();
  renderHeader();
}

const DEFAULT_TEAM_PRESETS = [
  { name: "서울 히어로즈", city: "서울 고척", homeRegion: "서울", stadiumCap: 16000, wealthTier: "MID", colors: ["#570514", "#B07F4A", "#FFFFFF"], retiredNumbers: [], rivals: [1, 2] },
  { name: "잠실 트윈스", city: "서울 잠실", homeRegion: "서울", stadiumCap: 25000, wealthTier: "HIGH", colors: ["#C40037", "#000000", "#A5ACAF"], retiredNumbers: [9, 33, 41], rivals: [0, 3] },
  { name: "잠실 베어스", city: "서울 잠실", homeRegion: "서울", stadiumCap: 25000, wealthTier: "HIGH", colors: ["#1A1748", "#EB1D25", "#FFFFFF"], retiredNumbers: [21, 54], rivals: [0, 4] },
  { name: "수원 위즈", city: "수원 KT위즈파크", homeRegion: "경기", stadiumCap: 20000, wealthTier: "MID", colors: ["#000000", "#ED2024", "#A7A9AC"], retiredNumbers: [], rivals: [1, 5] },
  { name: "인천 랜더스", city: "인천 문학", homeRegion: "인천", stadiumCap: 23000, wealthTier: "HIGH", colors: ["#CE0E2D", "#FFFFFF", "#FFB81C"], retiredNumbers: [14, 26], rivals: [2, 6] },
  { name: "대전 이글스", city: "대전 한화생명", homeRegion: "대전", stadiumCap: 20000, wealthTier: "MID", colors: ["#FC4E00", "#07111F", "#000000"], retiredNumbers: [21, 23, 35, 52], rivals: [3, 7] },
  { name: "대구 라이온즈", city: "대구 삼성라이온즈파크", homeRegion: "대구", stadiumCap: 24000, wealthTier: "HIGH", colors: ["#074CA1", "#FFFFFF", "#C0C0C0"], retiredNumbers: [10, 21, 22, 36], rivals: [4, 8] },
  { name: "광주 타이거즈", city: "광주 챔피언스필드", homeRegion: "광주", stadiumCap: 20500, wealthTier: "HIGH", colors: ["#06141F", "#EA0029", "#FFFFFF"], retiredNumbers: [7, 18], rivals: [5, 9] },
  { name: "부산 자이언츠", city: "부산 사직", homeRegion: "부산", stadiumCap: 24500, wealthTier: "MID", colors: ["#041E42", "#D00F31", "#6CACE4"], retiredNumbers: [10, 11], rivals: [6, 9] },
  { name: "창원 다이노스", city: "창원 NC파크", homeRegion: "경남", stadiumCap: 18000, wealthTier: "LOW", colors: ["#315288", "#AF917B", "#0077C8"], retiredNumbers: [], rivals: [7, 8] }
];

// 앞 28명(FIRST_SQUAD_LIMIT)이 개막 1군이 됨. 기존 순서는 1군에 중견수·우익수·지명타자가 한 명도 없었음
// (포지션별 총인원 60명 구성은 기존과 동일, 순서만 조정)
const ROSTER_TEMPLATE_60 = [
  "SP", "SP", "SP", "SP", "SP", "RP", "RP", "RP", "RP", "RP",
  "RP", "RP", "RP", "CP", "C", "C", "1B", "1B", "2B", "2B",
  "3B", "SS", "SS", "LF", "CF", "CF", "RF", "DH", "SP", "RP",
  "CP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH",
  "SP", "RP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF",
  "SP", "RP", "C", "3B", "LF", "RF", "SP", "RP", "SP", "RP"
];

const NEWS_TEMPLATES = {
  방출: ["{팀}, {선수} 방출 결정 ({출신지역}·{출신고})"],
  영입: ["{팀}, {선수} 영입 발표 ({금액})"],
  등록: ["{팀}, {선수} 1군 등록"],
  말소: ["{팀}, {선수} 1군 등록 말소"],
  계약: ["{팀} · {선수} {금액}"],
  트레이드: ["{팀} 트레이드 성사: {선수} 합류 ({금액})"],
  FA: ["{팀}, FA {선수}와 계약 체결 ({금액})"],
  "감독 경질/선임": ["{팀}, {선수} 감독 선임 발표 ({출신지역} 출신)"],
  "샐러리캡 제재": ["{팀}, 샐러리캡 초과 제재 적용 — 다음 시즌 예산 {금액} 차감"],
  올스타: ["{선수}"],
  국제대회: ["{선수}"],
  시범경기: ["{선수}"],
  "트레이드 요청": ["[언해피] {팀} 소속 {선수}, 구단에 트레이드 요청 ({출신고})"]
};

const FAMILY_NAMES = ["김", "이", "박", "최", "정", "강", "조", "윤", "장", "임", "한", "오", "서", "신", "권", "황", "안", "송", "전", "홍", "유", "고", "문", "양", "손", "배", "백", "허", "남", "심", "노", "하", "곽", "성", "차", "주", "우", "구", "민", "류"];
// 이름 조합이 모자라면 "선수1234" 같은 이름이 생겨서 넉넉하게 (40성 × 80이름 = 3,200개)
const GIVEN_NAMES = ["민준", "서준", "도윤", "예준", "시우", "하준", "주원", "지호", "지훈", "준서", "현우", "건우", "우진", "선우", "연우", "태윤", "승현", "은찬", "진우", "재민", "민재", "동현", "성민", "준혁", "상우", "영훈", "태민", "재원", "정우", "민성", "현준", "승민", "지환", "재현", "도현", "수호", "시윤", "준영", "형준", "경민", "대호", "병철", "석민", "원태", "재훈", "한결", "용수", "기태", "창민", "호준", "태양", "정훈", "광현", "성훈", "민혁", "의진", "찬영", "규민", "동건", "세진", "윤호", "승우", "정민", "주환", "현수", "재윤", "상민", "우석", "태현", "인성", "종민", "진혁", "보경", "강민", "대성", "동욱", "유찬", "범수", "치훈", "건희"];

let state = null;
let detailCtx = { returnTab: "roster", teamId: 0, playerIdx: 0, staffIdx: 0, secondTeamIdx: 0 };
let previousGameDetailReturnTab = "standings";
let activeLineupSubTab = "PITCHER";
let activeBatterSplit = "RHP";
let copiedBatterLineup = null;
let activeMarketSubTab = "FA";
let activeDraftSubTab = "ROOKIE";
let activeRecordsSubTab = "AWARDS";
let rosterPage = 1;
const ROSTER_PAGE_SIZE = 25;
let rosterSort = "DEFAULT"; // DEFAULT · NUM_ASC · NUM_DESC
function setRosterSort(v) { rosterSort = v; rosterPage = 1; renderRoster(); }
function toggleRosterNumSort() { setRosterSort(rosterSort === "NUM_ASC" ? "NUM_DESC" : "NUM_ASC"); }
let isSimulatingBatch = false;

// 선수 데이터 구조 버전. 필드 구조를 바꿀 때만 숫자를 올리면 모든 선수가 한 번씩 다시 마이그레이션됩니다.
const PLAYER_SCHEMA_VERSION = 2;

/* ==================== DOM·공통 헬퍼 ==================== */

const byId = id => document.getElementById(id);

// 요소가 없어도 멈추지 않는 값 읽기/쓰기 (HTML에 칸이 빠져 있어도 나머지 화면은 정상 동작)
function setVal(id, val) {
  const el = byId(id);
  if (el) el.value = val ?? "";
}
function getVal(id, fallback = "") {
  const el = byId(id);
  return el ? el.value : fallback;
}
function setText(id, text) {
  const el = byId(id);
  if (el) el.textContent = text;
}
function setHtml(id, html) {
  const el = byId(id);
  if (el) el.innerHTML = html;
}

// 사용자가 입력한 이름 등을 innerHTML에 넣을 때 태그로 해석되지 않게 처리
const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function esc(val) {
  return String(val ?? "").replace(/[&<>"']/g, ch => ESC_MAP[ch]);
}

function getUserTeam() {
  return state.teams.find(t => t.isUser) || state.teams[0];
}

function getTeamById(teamId) {
  if (Number(teamId) === -1 && detailCtx && detailCtx.faView) return detailCtx.faView.team;
  return state.teams.find(t => t.id === Number(teamId)) || state.teams[0];
}
// 자유계약·FA·웨이버 선수 조회: 무소속 임시 구단으로 선수 정보 페이지를 띄움 (에디터 없음)
// 무소속 선수 프로필 테마 (회색)
const FREE_AGENT_COLORS = ["#4b5563", "#9ca3af", "#e5e7eb"];
// 선수 상세 화면은 그 선수 소속팀 색으로 (무소속은 회색) — 화면 전체 테마는 그대로
function applyPlayerPageTheme(team, viewId = "view-player-detail") {
  const el = byId(viewId);
  if (!el) return;
  let colors = team && Array.isArray(team.colors) && team.colors.length >= 2 ? team.colors : null;
  if (team && team.id !== -1 && !colors) { try { ensureTeamColors(team, team.id); colors = team.colors; } catch (_) {} }
  if (!colors) colors = FREE_AGENT_COLORS;
  const t = { colors: [colors[0], colors[1], colors[2] || "#ffffff"] };
  el.style.setProperty("--team-1", liftColor(t.colors[0], 0.035));
  el.style.setProperty("--team-2", teamAccentColor(t));
  el.style.setProperty("--team-3", t.colors[2]);
  // 프로필 카드: 구단 메인 컬러 바탕 + 2번째 컬러 글씨 (대비가 너무 낮으면 3번째 컬러 → 흰/검정)
  const bg = normalizeHex(colors[0]) || "#4b5563";
  const fgCand = [colors[1], colors[2], "#ffffff", "#111111"].map(c => normalizeHex(c)).filter(Boolean);
  const fg = fgCand.find(c => contrastRatio(bg, c) >= 2.6 && contrastRatio("#0f172a", c) >= 3) || "#ffffff"; // 사선 그라데이션의 어두운 쪽에서도 보이게
  el.style.setProperty("--pd-bg", bg);
  el.style.setProperty("--pd-fg", fg);
}
function contrastRatio(a, b) { const la = relLuminance(a), lb = relLuminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); }
function faViewEntry(kind, idx) {
  if (kind === "ULSAN") { const u = ulsanTeam(); const p = u && u.roster[idx]; return p ? { player: p } : null; }
  if (kind === "SANGMU") { const sm = sangmuTeam(); const p = sm && (sm.roster || [])[idx]; return p ? { player: p } : null; }
  return kind === "FA" ? (state.freeAgents || [])[idx] : kind === "WAIVER" ? (state.waivers || [])[idx] : (state.freeAgentPool || [])[idx];
}
function openFaPlayerPage(kind, idx) {
  const e = faViewEntry(kind, idx);
  if (!e || !e.player) return;
  const ut = getUserTeam();
  const label = kind === "SANGMU" ? `${(sangmuTeam() || {}).name || "상무"} (무소속)` : kind === "ULSAN" ? `${ulsanName()} (독립구단)` : kind === "FA" ? "FA (무소속)" : kind === "WAIVER" ? `웨이버 공시 (원소속 ${getTeamById(e.fromTeamId).name})` : "자유계약 (무소속)";
  detailCtx.faView = { kind, idx, team: { id: -1, name: label, isUser: false, roster: [e.player], staffList: [], retiredNumbers: [], colors: kind === "SANGMU" ? [...((sangmuTeam() || {}).colors || [...SANGMU_COLORS])] : kind === "ULSAN" ? [...((ulsanTeam() || {}).colors || [...ULSAN_COLORS])] : [...FREE_AGENT_COLORS] } };
  void ut;
  openPlayerDetailPage(-1, 0, "market");
}

// 2026년부터 연장 11회까지 → 무승부. 승률은 KBO 방식대로 무승부 제외 (승 ÷ (승+패))
const wlText = t => `${t.w || 0}승${t.d ? ` ${t.d}무` : ""} ${t.l || 0}패`;
const gamesOf = t => (t.w || 0) + (t.l || 0) + (t.d || 0);
const LIVE_MAX_INNINGS = 11;

function winPct(w, l) {
  const gp = (w || 0) + (l || 0);
  return gp > 0 ? w / gp : 0;
}

function formatPct(w, l) {
  const gp = (w || 0) + (l || 0);
  return gp > 0 ? (w / gp).toFixed(3).replace(/^0/, "") : ".000";
}

function sortByWinPct(list) {
  return [...list].sort((a, b) => winPct(b.w, b.l) - winPct(a.w, a.l) || b.w - a.w);
}

function optionsHtml(items, selectedValue = null) {
  // items: [[value, label], ...]
  return items.map(([v, label]) =>
    `<option value="${esc(v)}"${String(v) === String(selectedValue) ? " selected" : ""}>${esc(label)}</option>`
  ).join("");
}

// alert 대신 쓰는 화면 안 알림창 (모바일에서 화면을 멈추지 않음)
function notify(message, title = "알림") {
  const backdrop = byId("actionModalBackdrop");
  if (!backdrop) {
    alert(message);
    return;
  }
  setText("actionModalTitle", title);
  setHtml("actionModalBody", esc(message).replace(/\n/g, "<br>"));
  backdrop.style.display = "flex";
}

// 서브탭 버튼 활성 표시 (index.html의 data-subtab-group / data-subtab 사용)
function markSubTab(group, key) {
  document.querySelectorAll(`[data-subtab-group="${group}"] [data-subtab]`).forEach(btn => {
    const on = btn.dataset.subtab === key;
    btn.classList.toggle("btn-sm", on);
    btn.classList.toggle("btn-sub", !on);
    btn.setAttribute("aria-pressed", String(on));
  });
}

/* ==================== 유틸리티 & 스케일/별점/OVR ==================== */

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function clampInt(val, min, max, fallback = 55) {
  const n = parseInt(val, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sampleNormal(mean = 55, stdDev = 11, min = 20, max = 99) {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  return Math.max(min, Math.min(max, Math.round(mean + z * stdDev)));
}

// 연봉 최소 단위: 100만원 (외국인 선수는 1만 달러 단위)
function roundSalaryFor(p, won) {
  const unit = isForeignPlayer(p) ? USD_KRW * 10000 : 1000000;
  return Math.max(unit, Math.round((Number(won) || 0) / unit) * unit);
}
function normalizeAllSalaries() {
  if (!state || !Array.isArray(state.teams)) return;
  const fixP = p => {
    // 달러 금액을 '만원'으로 잘못 넣어 1만 배가 된 외국인 연봉 바로잡기 (3,000만 달러 초과는 비정상)
    if (isForeignPlayer(p) && (p.salaryWon || 0) > 30000000 * USD_KRW) {
      p.salaryWon = Math.round(p.salaryWon / 10000);
      if (p.contract && p.contract.salary > 30000000 * USD_KRW) p.contract.salary = Math.round(p.contract.salary / 10000);
    }
    if (!p || typeof p.salaryWon !== "number") return;
    const r = roundSalaryFor(p, p.salaryWon);
    if (r !== p.salaryWon) p.salaryWon = Math.max(MIN_SALARY_WON, r);
    if (p.salaryWon < MIN_SALARY_WON) p.salaryWon = MIN_SALARY_WON; // 육성선수 포함 최저연봉 보장
    if (p.contract && typeof p.contract.salary === "number") p.contract.salary = p.salaryWon;
  };
  const fixS = st => { if (st && typeof st.salaryWon === "number") st.salaryWon = Math.max(1000000, Math.round(st.salaryWon / 1000000) * 1000000); };
  state.teams.forEach(t => { (t.roster || []).forEach(fixP); (t.staffList || []).forEach(fixS); });
  (state.secondTeams || []).forEach(st => (st.staffList || []).forEach(fixS));
  (state.coachFA || []).forEach(x => { fixS(x.staff); x.askWon = Math.round((x.askWon || 0) / 1000000) * 1000000; });
}
/* 심화 에디터 연봉: 원화(만원) 또는 외화(만 달러) 입력 → 원으로 저장 (외화는 환율 자동 적용) */
function advSalarySet(k, won, usd) {
  setVal(`${k}AdvSalaryCur`, usd ? "USD" : "KRW");
  setVal(`${k}AdvSalaryMan`, usd ? Math.round(won / USD_KRW / 10000 * 10) / 10 : Math.max(3300, Math.round(won / 10000)));
  advSalaryHint(k);
}
function advSalaryWon(k) {
  const v = parseFloat(getVal(`${k}AdvSalaryMan`));
  const usd = getVal(`${k}AdvSalaryCur`) === "USD";
  const won = Number.isFinite(v) ? (usd ? v * 10000 * USD_KRW : v * 10000) : 0;
  return Math.max(MIN_SALARY_WON, Math.round(won));
}
// 선수 에디터 › 계약: 형태 · 잔여 기간 · 계약금 · 인센티브 · 연장 옵션 · 옵트아웃 · 메모
function advMoneyUnit() { return getVal("pAdvSalaryCur") === "USD" ? 10000 * USD_KRW : 10000; }
function advContractSet(p) {
  const c = p.contract || {};
  const u = isForeignPlayer(p) ? 10000 * USD_KRW : 10000;
  const yrs = Math.max(1, Math.min(10, c.years || 1));
  setVal("pAdvCtKind", p.isDevelopmental ? "DEV" : c.isFA ? "FA" : (yrs > 1 || c.multi) ? "MULTI" : "RESERVE");
  setVal("pAdvCtYears", String(yrs));
  setVal("pAdvCtBonus", c.bonus ? Math.round(c.bonus / u * 10) / 10 : "");
  setVal("pAdvCtIncentive", c.incentiveWon ? Math.round(c.incentiveWon / u * 10) / 10 : "");
  setVal("pAdvCtOptYears", String(Math.max(0, Math.min(3, c.optYears || 0))));
  setHtml("pAdvCtOptOut", `<option value="0">없음</option>${Array.from({ length: 9 }, (_, i) => `<option value="${i + 1}">${i + 1}년 후</option>`).join("")}`);
  setVal("pAdvCtOptOut", String(c.optOutAfter || 0));
  setVal("pAdvCtMemo", c.memo || "");
  const el = byId("pAdvCtKind"); if (el) el.disabled = !!p.isForeign;
  setHtml("pAdvCtHint", `${p.isForeign ? "외국인은 계약 형태 대신 FO/AQ로 관리돼요. " : "육성선수 계약은 1년이고, 보류선수 정원에서 빠지며 1군에 등록할 수 없어요. "}계약금·인센티브 단위는 위 연봉 통화(만원 / 만 달러)를 따라요. 출전 조건: ${esc(contractConditionText(p))}${(c.incentives || []).length ? ` · 협상으로 정한 성적 옵션 ${c.incentives.length}개는 그대로 유지돼요` : ""}`);
}
function advContractApply(p) {
  const c = p.contract || (p.contract = { years: 1, salary: p.salaryWon, option: null });
  const u = advMoneyUnit();
  const num = id => { const v = parseFloat(getVal(id)); return Number.isFinite(v) && v > 0 ? v : 0; };
  let yrs = Math.max(1, Math.min(10, parseInt(getVal("pAdvCtYears"), 10) || 1));
  const kind = getVal("pAdvCtKind") || "RESERVE";
  if (!p.isForeign) {
    c.isFA = kind === "FA";
    c.multi = kind === "MULTI"; // 다년 계약은 잔여 1년(마지막 해)도 가능
    if (kind === "RESERVE") yrs = 1;
    if (kind === "MULTI" && yrs === 1 && !(c.elapsed > 0)) c.elapsed = 1;
    // 육성선수: 1년 계약 · 보류선수 정원 제외 · 1군 등록 불가(정식 전환 전까지 2군)
    const wasDev = !!p.isDevelopmental;
    p.isDevelopmental = kind === "DEV";
    if (kind === "DEV") {
      yrs = 1; c.isFA = false; c.multi = false;
      if (p.level === "1군") { p.level = "2군"; p.squad = "SECOND"; notify("육성선수는 1군에 등록할 수 없어 2군으로 옮겼어요."); }
    }
    void wasDev;
  }
  c.years = yrs;
  c.salary = p.salaryWon;
  c.bonus = Math.round(num("pAdvCtBonus") * u / 1000000) * 1000000;
  c.incentiveWon = Math.round(num("pAdvCtIncentive") * u / 1000000) * 1000000;
  c.optYears = Math.max(0, Math.min(3, parseInt(getVal("pAdvCtOptYears"), 10) || 0));
  const oo = parseInt(getVal("pAdvCtOptOut"), 10) || 0;
  c.optOutAfter = oo > 0 && oo < (c.elapsed || 0) + yrs ? oo : 0;
  c.memo = (getVal("pAdvCtMemo") || "").trim().slice(0, 60) || null;
  if (!c.signedYear) c.signedYear = state.seasonYear;
  p.underContract = yrs > 1;
}
function advSalaryCurChange(k) {
  // 통화를 바꾸면 같은 금액이 되도록 숫자를 환산
  const v = parseFloat(getVal(`${k}AdvSalaryMan`));
  if (Number.isFinite(v)) {
    const toUsd = getVal(`${k}AdvSalaryCur`) === "USD";
    setVal(`${k}AdvSalaryMan`, toUsd ? Math.round(v / USD_KRW * 10) / 10 : Math.round(v * USD_KRW));
  }
  advSalaryHint(k);
}
function advSalaryHint(k) {
  const v = parseFloat(getVal(`${k}AdvSalaryMan`));
  const usd = getVal(`${k}AdvSalaryCur`) === "USD";
  const won = advSalaryWon(k);
  const raw = Number.isFinite(v) ? (usd ? v * 10000 * USD_KRW : v * 10000) : 0;
  setHtml(`${k}AdvSalaryHint`, !Number.isFinite(v) ? `최소 ${formatEokMan(MIN_SALARY_WON)}`
    : `${usd ? `${v.toLocaleString()}만 달러 → <b>${formatEokMan(won)}</b> (1달러 = ${USD_KRW.toLocaleString()}원)` : `<b>${formatEokMan(won)}</b> ≈ ${formatUsd(won)}`}${raw < MIN_SALARY_WON ? ` · 최저 연봉 ${formatEokMan(MIN_SALARY_WON)}로 저장` : ""}`);
}

// 외국인 선수 연봉은 달러 표기 (1달러 = 1,350원 기준, 내부 값은 원)
const USD_KRW = 1350;
function isForeignPlayer(p) { return !!(p && (p.isForeign || (p.nationality && p.nationality !== "대한민국"))); }
// 나이 = 시즌 연도 - 출생 연도 (생년월일이 있으면 항상 그것을 기준으로)
// 새 게임의 첫 시즌
const GAME_START_YEAR = 2027;
const curSeasonYear = () => (typeof state !== "undefined" && state && state.seasonYear) || 2026;
function birthYearOf(x) { const m = /^(\d{4})/.exec(String((x && x.birthDate) || "")); return m ? parseInt(m[1], 10) : null; }
// 선수는 만 18세 미만이 될 수 없음 (생년이 너무 늦으면 18세로 보정)
function syncAgeFromBirth(p) {
  const by = birthYearOf(p);
  if (!by) return p.age;
  const sy = curSeasonYear();
  if (sy - by < 18) { p.birthDate = `${sy - 18}${String(p.birthDate).slice(4)}`; }
  p.age = Math.min(60, sy - birthYearOf(p));
  return p.age;
}
// 포수·2루수·3루수·유격수는 우투만
const RIGHT_THROW_ONLY_POS = ["C", "2B", "3B", "SS"];
// 좌투우타: 1루수는 절대 없음, 그 밖에도 0.001%만 (좌투는 대부분 좌타, 가끔 양타)
function leftThrowerBats(pos) {
  if (pos !== "1B" && Math.random() < 0.00001) return "R";
  return Math.random() < 0.03 ? "S" : "L";
}
function enforceThrowRule(p) { if (RIGHT_THROW_ONLY_POS.includes(p.pos) && p.throws === "L") { p.throws = "R"; return true; } return false; }
// 입단 연도·서비스 일수: 나이에 맞게 (고졸 19세 · 대졸 23세 입단 기준)
function deriveCareerStart(p) {
  const sy = curSeasonYear();
  if (p.isForeign) return p.kboStartYear || sy;
  const debut = (p.college ? 23 : 19) + rand(0, 1);
  return Math.min(sy, Math.max(sy - 25, sy - Math.max(0, (p.age || 20) - debut)));
}
// 외국인: KBO 구단과 처음 계약한 시즌부터 서비스타임 0일에서 시작
function markForeignKboDebut(p) {
  if (!p || !p.isForeign || p.kboStartYear) return;
  const sy = curSeasonYear();
  p.kboStartYear = sy;
  p.startYear = sy;
  p.serviceDays = 0;
}
// 생성 나이: 일반 외국인은 20대 후반부터, 아시아쿼터는 다양하게
function foreignGenAge(kind) {
  if (kind === "ASIA") {
    const r = Math.random();
    return r < 0.7 ? rand(25, 30) : rand(31, 37); // 아시아쿼터는 25세 이상만
  }
  return 27 + Math.round((Math.random() + Math.random()) / 2 * 8); // 27~35, 30~31세 중심
}
function setAgeWithBirth(p, age) {
  p.age = age;
  const by = curSeasonYear() - age;
  p.birthDate = `${by}-${String(rand(1, 12)).padStart(2, "0")}-${String(rand(1, 28)).padStart(2, "0")}`;
}
function fixCareerService(p, trustStartYear = false) {
  const sy = curSeasonYear();
  const by = birthYearOf(p);
  const minStart = by ? by + 17 : sy - 28;
  if (!p.startYear || p.startYear > sy || p.startYear < minStart) p.startYear = deriveCareerStart(p);
  const cap = () => Math.max(0, sy - p.startYear) * 145 + 145;
  if ((p.serviceDays || 0) > cap()) {
    // 서비스 일수가 입단 연도로 설명이 안 되면: 입단 연도를 앞당기고(나이 한도 안), 그래도 넘치면 서비스 일수를 줄임
    if (!trustStartYear) p.startYear = Math.max(minStart, sy - Math.ceil((p.serviceDays || 0) / 145));
    if (p.serviceDays > cap()) p.serviceDays = Math.max(0, sy - p.startYear) * rand(90, 140);
  }
}
function formatUsd(won) {
  const man = (Number(won) || 0) / USD_KRW / 10000;
  return `${man >= 100 ? Math.round(man).toLocaleString() : man.toFixed(1).replace(/\.0$/, "")}만 달러`;
}
function negMoney(won, p = negCtx && negCtx.entry ? negCtx.entry.player : null) { return isForeignPlayer(p) ? formatUsd(won) : formatEokMan(won); }
function salaryText(p, won = p.salaryWon) { return isForeignPlayer(p) ? formatUsd(won) : formatWon(won); }
function formatWon(won) {
  const n = Number(won) || 0;
  const eok = n / 100000000;
  if (Math.abs(eok) >= 1) {
    return `${eok.toFixed(1).replace(/\.0$/, "")}억원`;
  }
  const man = Math.round(n / 10000);
  return `${man.toLocaleString()}만원`;
}

// 3억 4,500만원 처럼 억+만 단위로
function formatEokMan(won) {
  const n = Math.max(0, Math.round(Number(won) || 0));
  const eok = Math.floor(n / 100000000);
  const man = Math.round((n % 100000000) / 10000);
  if (!eok) return `${man.toLocaleString()}만원`;
  return man ? `${eok}억 ${man.toLocaleString()}만원` : `${eok}억원`;
}

function formatTeamCode(num) {
  return "T" + String(num).padStart(5, "0");
}

function normalizePos(pos) {
  const p = String(pos || "1B").toUpperCase();
  if (["SP", "RP", "CP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"].includes(p)) {
    return p;
  }
  if (p === "P") return "SP";
  if (p === "OF") return "CF";
  if (p === "IF") return "2B";
  return "1B";
}

function isPitcherPos(pos) {
  const p = normalizePos(pos);
  return p === "SP" || p === "RP" || p === "CP";
}

const POS_KO = { SP: "선발투수", RP: "중간계투", CP: "마무리투수", C: "포수", "1B": "1루수", "2B": "2루수", "3B": "3루수", SS: "유격수", LF: "좌익수", CF: "중견수", RF: "우익수", DH: "지명타자" };
function posKorean(p) { return POS_KO[p.pos] || p.pos; }
// 투수 선호 보직: 선발투수 / 중간계투 / 마무리투수
const PREF_TASKS = ["선발투수", "중간계투", "마무리투수"];
// 코치 선호 보직: 5가지 고정
const STAFF_PREF_TASKS = ["투수코치", "타격코치", "수비코치", "배터리코치", "트레이너", "스카우터"];
function normalizeStaffPrefTask(s) {
  if (STAFF_PREF_TASKS.includes(s.prefTask)) return s.prefTask;
  const role = s.role || "";
  let v;
  if (STAFF_PREF_TASKS.includes(role)) v = role;
  else if (role === "재활코치") v = "트레이너";
  else if (/투수|불펜/.test(role)) v = "투수코치";
  else if (/타격|작전/.test(role)) v = "타격코치";
  else if (/수비/.test(role)) v = "수비코치";
  else {
    const r = s.ratings || {};
    const sc = [["투수코치", r.pitch || 0], ["타격코치", r.hit || 0], ["수비코치", r.field || 0], ["트레이너", ((r.heal || 0) + (r.recover || 0)) / 2], ["스카우터", ((r.scoutPro || 0) + (r.scoutAma || 0) + (r.scoutIntl || 0)) / 3]];
    if (s.formerPlayer && s.formerPlayer.pos === "C") sc.push(["배터리코치", (r.field || 0) + 5]);
    v = sc.sort((a, b) => b[1] - a[1])[0][0];
  }
  s.prefTask = v;
  return v;
}
function normalizePrefTask(p) {
  if (PREF_TASKS.includes(p.prefTask)) return p.prefTask;
  return p.pos === "SP" ? "선발투수" : p.pos === "CP" || p.role === "마무리" ? "마무리투수" : "중간계투";
}
// 구단 색상: #RRGGBB 여섯 자리 입력 (# 생략 가능, 3자리 #FFF도 허용)
function normalizeHex(v) {
  let h = String(v || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(h)) h = h.split("").map(c => c + c).join("");
  return /^[0-9a-fA-F]{6}$/.test(h) ? `#${h.toLowerCase()}` : null;
}
function onHexColorInput(i, pre = "tBasicColor") {
  const hex = normalizeHex(getVal(`${pre}${i}`));
  const sw = byId(`${pre}Sw${i}`), inp = byId(`${pre}${i}`);
  if (sw) sw.style.background = hex || "transparent";
  if (inp) inp.classList.toggle("is-bad", !hex);
}
// 등번호 "#": 번호 대신 # 표시. 여러 명이 같이 써도 됨(중복 허용). 숫자 번호는 계속 중복 불가
const JERSEY_HASH = "#";
const isHashJersey = v => String(v ?? "").trim() === JERSEY_HASH;
const numText = o => (o && isHashJersey(o.number) ? JERSEY_HASH : `#${o ? o.number : ""}`);
const jerseyInputVal = o => String(o.number ?? "");
// 00 · 01 ~ 09: 앞자리 0을 살린 번호는 문자열로 보관 (0과 00, 1과 01은 서로 다른 번호)
const isZeroJersey = v => typeof v === "string" && /^0\d$/.test(v.trim());
const jerseyKey = v => { if (isHashJersey(v)) return JERSEY_HASH; if (isZeroJersey(v)) return String(v).trim(); const n = parseInt(v, 10); return Number.isNaN(n) ? "" : String(n); };
function clampJerseyNumber(val, fallback = 1) {
  val = String(val ?? "").replace(/#/g, "").trim();
  if (/^0\d$/.test(val)) return val;
  const n = parseInt(val, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(0, Math.min(200, n));
}

// 화면 표시 20-80 스케일 (5단위 반올림)
function toScale20To80(rawVal) {
  const n = Number(rawVal);
  if (Number.isNaN(n)) return 50;
  const clamped = Math.max(20, Math.min(99, n));
  const exact = 20 + ((clamped - 20) * 60) / 79;
  const rounded5 = Math.round(exact / 5) * 5;
  return Math.max(20, Math.min(80, rounded5));
}

// 20-80 표시값을 별(0.5~5.0, display / 16)로 변환
function scale20To80ToStars(display20To80) {
  const stars = Math.round((Number(display20To80) / 16) * 2) / 2;
  return Math.max(0.5, Math.min(5.0, stars));
}

// 우투우타 / 우언좌타 / 좌투양타 …
function handText(p) {
  const arm = `${p.throws === "L" ? "좌" : "우"}${p.armSlot === "UNDER" ? "언" : "투"}`;
  const bat = p.bats === "L" ? "좌타" : p.bats === "S" ? "양타" : "우타";
  return arm + bat;
}
// 별점 그림: ★★★½ (0.5 단위)
function starGlyphs(stars) {
  const s = Math.max(0.5, Math.min(5, Math.round((Number(stars) || 0.5) * 2) / 2));
  return "★".repeat(Math.floor(s)) + (s % 1 ? `<span class="star-half" aria-label="반 개">★</span>` : "");
}
function formatStarsText(stars) {
  const s = Math.max(0.5, Math.min(5.0, Number(stars) || 0.5));
  const full = Math.floor(s);
  const half = s % 1 >= 0.5 ? 1 : 0;
  const empty = Math.max(0, 5 - full - half);
  return `${"★".repeat(full)}${half ? "☆" : ""}${"·".repeat(empty)} (${s.toFixed(1)})`;
}

function getPlayerOvrMetrics(p) {
  migratePlayerAttributes(p);
  const pos = normalizePos(p.pos);
  const pitcher = isPitcherPos(pos);

  let rawCurrentOvr = 55;
  if (pitcher) {
    if (pos === "SP") {
      rawCurrentOvr = p.stuff * 0.35 + p.movement * 0.25 + p.control * 0.25 + p.stamina * 0.15;
    } else {
      rawCurrentOvr = p.stuff * 0.40 + p.movement * 0.30 + p.control * 0.30;
    }
  } else {
    const contactComp = (p.contact + p.avoidK) / 2;
    const powerComp = (p.power + p.gap) / 2;
    const eyeComp = (p.eye + p.speed) / 2;
    const baseDef = (p.range + p.glove + p.arm) / 3;
    const posSkill = FIELD_POS_LIST.includes(pos) ? (p.posRatings[pos] ?? 55) : 55;
    const catcherAdj = pos === "C" ? (p.catcherAbility - 55) * 0.2 : 0;
    const defenseComp = Math.max(20, Math.min(99, baseDef + (posSkill - 55) * 0.35 + catcherAdj));

    let weights = { contact: 0.35, power: 0.25, eye: 0.20, defense: 0.20 };
    if (pos === "1B" || pos === "DH") {
      weights = { contact: 0.35, power: 0.45, eye: 0.15, defense: 0.05 };
    } else if (pos === "LF" || pos === "RF") {
      weights = { contact: 0.35, power: 0.35, eye: 0.15, defense: 0.15 };
    } else if (pos === "CF" || pos === "2B") {
      weights = { contact: 0.35, power: 0.20, eye: 0.20, defense: 0.25 };
    } else if (pos === "SS" || pos === "C") {
      weights = { contact: 0.30, power: 0.15, eye: 0.15, defense: 0.40 };
    }

    rawCurrentOvr =
      contactComp * weights.contact +
      powerComp * weights.power +
      eyeComp * weights.eye +
      defenseComp * weights.defense;
  }

  const rawPotentialOvr = Math.max(rawCurrentOvr, p.potential ?? 55);
  const current2080 = toScale20To80(rawCurrentOvr);
  const potential2080 = toScale20To80(rawPotentialOvr);
  return {
    rawCurrentOvr: Math.round(rawCurrentOvr),
    rawPotentialOvr: Math.round(rawPotentialOvr),
    current2080,
    potential2080,
    currentStars: scale20To80ToStars(current2080),
    potentialStars: scale20To80ToStars(potential2080)
  };
}

function batterOvr(p) {
  return getPlayerOvrMetrics(p).rawCurrentOvr;
}

function pitcherOvr(p) {
  return getPlayerOvrMetrics(p).rawCurrentOvr;
}

// 나이는 OVR에 반영하지 않고 트레이드 가치 및 연봉 계산에만 반영
function getPlayerTradeValueWon(p) {
  migratePlayerRosterFields(p);
  const m = getPlayerOvrMetrics(p);
  const age = clampInt(p.age, 18, 46, 26);
  const ageFactor =
    age <= 24 ? 1.25 :
    age <= 28 ? 1.12 :
    age <= 32 ? 0.96 :
    age <= 36 ? 0.78 : 0.58;
  const milFactor = p.military === "미필" ? 0.90 : 1.0;
  const blendedScale = Math.max(0, m.current2080 - 20) * 0.65 + Math.max(0, m.potential2080 - 20) * 0.35;
  const rawWon = (150000000 + blendedScale * 65000000) * ageFactor * milFactor;
  return Math.max(MIN_SALARY_WON, Math.round(rawWon / 1000000) * 1000000);
}

function calcInitialSalaryWon(player, isFirstSquad) {
  const m = getPlayerOvrMetrics(player);
  const age = clampInt(player.age, 18, 46, 26);
  const ageSalaryMult =
    age <= 23 ? 0.82 :
    age <= 26 ? 0.95 :
    age <= 31 ? 1.15 :
    age <= 35 ? 1.08 : 0.88;
  const scaleBonus = Math.max(0, m.current2080 - 35) * 14000000;
  const potBonus = Math.max(0, m.potential2080 - m.current2080) * 3000000;
  const squadBonus = isFirstSquad ? 15000000 : 0;
  const baseWon = (MIN_SALARY_WON + scaleBonus + potBonus + squadBonus) * ageSalaryMult;
  return Math.max(3300, Math.round(baseWon / 1000000) * 100) * 10000;
}

function generateUniqueName(usedNames) {
  for (let i = 0; i < 300; i++) {
    const f = FAMILY_NAMES[rand(0, FAMILY_NAMES.length - 1)];
    const g = GIVEN_NAMES[rand(0, GIVEN_NAMES.length - 1)];
    const full = `${f}${g}`;
    if (!usedNames.has(full)) {
      usedNames.add(full);
      return full;
    }
  }
  const fallback = `선수${rand(1000, 9999)}`;
  usedNames.add(fallback);
  return fallback;
}

/* ---------- 일정: 월요일 휴식 ----------
   state.gamesPlayed = 지금까지 치른 "경기일" 수. 경기일은 월요일을 건너뛰며 이어짐.
   144경기일 ≈ 4/1 ~ 9월 중순 (주 6경기) → 9월 확대 엔트리가 실제로 적용됨.
   144경기일 이후에는 우천 순연 경기만 잔여 일정으로 치름. */
const SEASON_GAMES = 144;
const seasonDateCache = new Map(); // year → [경기일 1의 날짜, 경기일 2의 날짜, ...]

// 새 개막 규칙: 3월 마지막 토요일 개막 + 2주 전부터 시범경기 (진행 중이던 예전 세이브는 다음 시즌부터)
function openingV2(year) { return !!(state && state.openingV2From && year >= state.openingV2From); }
function ensureOpeningRule() {
  if (state && !state.openingV2From && (state.gamesPlayed || 0) <= 0 && !(state.offseason && state.offseason.active)) state.openingV2From = state.seasonYear;
}
function getOpeningDate(year) {
  if (openingV2(year)) { const d = new Date(year, 2, 31); while (d.getDay() !== 6) d.setDate(d.getDate() - 1); return d; }
  const d = new Date(year, 3, 1);
  if (d.getDay() === 1) d.setDate(d.getDate() + 1); // 개막일이 월요일이면 화요일로
  return d;
}

/* ---------- 올스타 휴식기 ----------
   올스타전: 7월 둘째 토요일, 퓨처스 올스타전: 그 전날(금). 목~일 4일은 정규시즌 경기 없음.
   진행 중이던 예전 세이브는 날짜가 어긋나지 않게 다음 시즌부터 적용 (state.allStarFrom) */
function allStarDate(year) {
  const d = new Date(year, 6, 1);
  while (d.getDay() !== 6) d.setDate(d.getDate() + 1);
  d.setDate(d.getDate() + 7);
  return d;
}
function allStarBreakOn(year) { return !!(state && state.allStarFrom && year >= state.allStarFrom); }
function isAllStarBreakDay(date) {
  const y = date.getFullYear();
  if (!allStarBreakOn(y)) return false;
  const as = allStarDate(y), diff = Math.round((date - as) / 86400000);
  return diff >= -2 && diff <= 1; // 목·금·토·일
}
// dayNo번째 경기일(1부터)의 날짜. 0이면 개막일(아직 경기 전)
function gameDayToDate(year, dayNo) {
  const y = parseInt(year || 2026, 10);
  const n = Math.max(1, parseInt(dayNo || 0, 10) || 1);
  const ck = `${y}|${allStarBreakOn(y) ? 1 : 0}|${openingV2(y) ? 1 : 0}`;
  let list = seasonDateCache.get(ck);
  if (!list) {
    list = [getOpeningDate(y)];
    seasonDateCache.set(ck, list);
  }
  while (list.length < n) {
    const next = new Date(list[list.length - 1].getTime());
    do { next.setDate(next.getDate() + 1); } while (next.getDay() === 1 || isAllStarBreakDay(next));
    list.push(next);
  }
  return new Date(list[n - 1].getTime());
}

function getCurrentSeasonDate() {
  return gameDayToDate(state.seasonYear, state.gamesPlayed);
}

function getPendingMakeupGames() {
  return (state.postponedGames || []).filter(g => g.year === state.seasonYear);
}

function isRegularSeasonOver() {
  return (state.gamesPlayed || 0) >= SEASON_GAMES && getPendingMakeupGames().length === 0;
}

function formatYmd(dateObj) {
  const d = new Date(dateObj.getTime());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// 1군 말소 후 10일 재등록 제한: 남은 일수 (0 = 등록 가능)
function recallWaitDays(p) {
  if (!p || !p.recallDate || p.level === "1군") return 0;
  const today = formatYmd(getCurrentSeasonDate());
  if (today >= p.recallDate) return 0;
  const d = Math.round((new Date(p.recallDate + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000);
  return Math.max(1, d);
}
// 이름 표시: 부상 중이면 빨간 이름 + 적십자, 아니면 1군 재등록 대기 표시
const isIntlDuty = p => !!(p && p.injury && p.injury.intl && p.injury.daysLeft > 0);
const recallNameCls = p => isIntlDuty(p) ? " is-intl" : isHurt(p) ? " is-hurt" : recallWaitDays(p) ? " recall-wait" : "";
const recallNameTitle = p => isIntlDuty(p) ? ` title="${esc(injuryName(p.injury))} · 복귀까지 약 ${p.injury.daysLeft}일"` : isHurt(p) ? ` title="부상: ${esc(injuryName(p.injury))} · ${p.injury.daysLeft}일 남음"` : recallWaitDays(p) ? ` title="1군 재등록까지 ${recallWaitDays(p)}일"` : "";
function recallWaitBtn(p) {
  const d = recallWaitDays(p);
  return `<button class="btn-xs" disabled title="1군 말소 후 10일이 지나야 재등록 가능 (${esc(p.recallDate)}부터)">재등록 D-${d}</button>`;
}
function addDaysToYmd(ymdStr, daysToAdd) {
  const parts = String(ymdStr || "").split("-");
  const base = parts.length === 3
    ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
    : getCurrentSeasonDate();
  base.setDate(base.getDate() + Number(daysToAdd || 0));
  return formatYmd(base);
}

const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
function formatGameDateLabel(year, gamesPlayed) {
  const d = gameDayToDate(year, gamesPlayed);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}(${WEEKDAY_KO[d.getDay()]})`;
}

function getActiveFirstSquadLimit() {
  const cur = getCurrentSeasonDate();
  return cur.getMonth() >= 8 ? SEPT_FIRST_SQUAD_LIMIT : FIRST_SQUAD_LIMIT;
}

function canConvertDevelopmentalPlayer() {
  const cur = getCurrentSeasonDate();
  return cur.getMonth() > 4 || (cur.getMonth() === 4 && cur.getDate() >= 1);
}

function getFirstTeamByCode(code) {
  return (state.teams || []).find(t => t.code === code) || state.teams[0];
}

function getSecondTeamForFirstTeam(firstTeam) {
  if (!firstTeam) return null;
  const linkedCode = state.farmLinks && state.farmLinks[firstTeam.code];
  const byCode = (state.secondTeams || []).find(st => st.code === linkedCode);
  if (byCode) return byCode;
  return (state.secondTeams || [])[firstTeam.id] || null;
}

/* ==================== 학교·출신지역·능력치·로스터 마이그레이션 ==================== */

/* v5.22.1: 광역 지역(경상/전라/충청) → 남/북도 분리 마이그레이션 */
const OLD_REGION_SPLIT = {
  "경상": ["경남", "경북"],
  "전라": ["전남", "전북"],
  "충청": ["충남", "충북"]
};
const REGION_CITY_HINTS = [
  [/창원|마산|진해|김해|진주|양산|거제|통영|울산|부산/, "경남"],
  [/대구|포항|구미|경주|안동|김천|영주|상주/, "경북"],
  [/전주|군산|익산|정읍|남원/, "전북"],
  [/목포|여수|순천|광양|나주/, "전남"],
  [/청주|충주|제천/, "충북"],
  [/천안|아산|공주|서산|논산|보령|당진/, "충남"]
];
function regionSplitHash(str) {
  let h = 0;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
function splitOldRegion(old, hintText, seed) {
  const opts = OLD_REGION_SPLIT[old];
  if (!opts) return old;
  const hint = String(hintText || "");
  for (const [re, reg] of REGION_CITY_HINTS) {
    if (re.test(hint) && opts.includes(reg)) return reg;
  }
  return opts[regionSplitHash(seed) % 2];
}
function normalizeRegionName(v, seed) {
  let r = String(v || "").trim();
  if (!r) return "";
  const full = { "경상남도": "경남", "경상북도": "경북", "전라남도": "전남", "전라북도": "전북", "전북특별자치도": "전북", "충청남도": "충남", "충청북도": "충북", "강원도": "강원", "강원특별자치도": "강원", "경기도": "경기", "제주도": "제주", "제주특별자치도": "제주" };
  if (full[r]) return full[r];
  r = r.replace(/(특별시|광역시|특별자치시)$/, "");
  if (r === "세종") return "충남";
  if (r === "울산") return "경남";
  if (OLD_REGION_SPLIT[r]) return splitOldRegion(r, seed, seed || r);
  return r;
}
function migrateRegionSplit(raw) {
  if (!raw || typeof raw !== "object") return;
  const fixSchool = (school, newReg) => {
    if (typeof school !== "string") return school;
    for (const old of Object.keys(OLD_REGION_SPLIT)) {
      if (school.startsWith(old)) return (newReg && OLD_REGION_SPLIT[old].includes(newReg) ? newReg : OLD_REGION_SPLIT[old][regionSplitHash(school) % 2]) + school.slice(old.length);
    }
    return school;
  };
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 12) return;
    if (Array.isArray(node)) { node.forEach(n => walk(n, depth + 1)); return; }
    if (OLD_REGION_SPLIT[node.homeRegion]) {
      node.homeRegion = splitOldRegion(node.homeRegion, `${node.city || ""} ${node.name || ""}`, node.name || node.id);
    }
    if (OLD_REGION_SPLIT[node.birthRegion]) {
      node.birthRegion = splitOldRegion(node.birthRegion, node.highSchool, `${node.name || ""}|${node.id || ""}|${node.highSchool || ""}`);
    }
    if (typeof node.highSchool === "string") node.highSchool = fixSchool(node.highSchool, node.birthRegion);
    Object.keys(node).forEach(k => {
      if (k === "highSchoolsByRegion") return;
      const v = node[k];
      if (v && typeof v === "object") walk(v, depth + 1);
    });
  };
  const hs = raw.schools && raw.schools.highSchoolsByRegion;
  if (hs && typeof hs === "object") {
    Object.keys(OLD_REGION_SPLIT).forEach(old => {
      const list = Array.isArray(hs[old]) ? hs[old] : null;
      if (!list) return;
      OLD_REGION_SPLIT[old].forEach(nr => {
        if (!Array.isArray(hs[nr]) || hs[nr].length === 0) {
          hs[nr] = list.map(sc => (String(sc).startsWith(old) ? nr + String(sc).slice(old.length) : String(sc)));
        }
      });
      delete hs[old];
    });
  }
  walk(raw, 0);
}

function createDefaultSchools() {
  const highSchoolsByRegion = {};
  REGIONS.forEach(region => {
    const count = rand(5, 8);
    highSchoolsByRegion[region] = Array.from({ length: count }, (_, idx) => `${region}제일고${idx + 1}`);
  });
  const colleges = [
    "고려대", "연세대", "한양대", "성균관대", "경희대",
    "단국대", "동국대", "중앙대", "인하대", "동의대",
    "경성대", "원광대", "건국대", "강릉원주대", "홍익대"
  ];
  return { highSchoolsByRegion, colleges };
}

function ensureLeagueSchools() {
  if (!state) return createDefaultSchools();
  if (!state.schools || !state.schools.highSchoolsByRegion || !Array.isArray(state.schools.colleges)) {
    state.schools = createDefaultSchools();
  }
  REGIONS.forEach(region => {
    if (!Array.isArray(state.schools.highSchoolsByRegion[region]) || state.schools.highSchoolsByRegion[region].length === 0) {
      state.schools.highSchoolsByRegion[region] = [`${region}고1`, `${region}고2`, `${region}고3`, `${region}고4`, `${region}고5`];
    }
  });
  return state.schools;
}

// 자동 생성 학교명("서울제일고3", "경남고2")은 사용자 입력이 아니므로 후보에서 뺌
const AUTO_SCHOOL_RE = /(제일고\d+|고\d+)$/;
let usedSchoolCache = null;
// 지금 리그에 입력돼 있는 학교 이름(선수·코치·FA·은퇴 선수) 모음. 같은 날 여러 번 생성할 때는 캐시 사용
function collectUsedSchools() {
  const key = state ? `${state.seasonYear}|${state.gamesPlayed}|${(state.offseason && state.offseason.day) || 0}|${(state.teams || []).reduce((a, t) => a + (t.roster || []).length, 0)}` : "";
  if (usedSchoolCache && usedSchoolCache.key === key) return usedSchoolCache;
  const hs = {}, col = new Set();
  const add = x => {
    if (!x || typeof x !== "object") return;
    const h = String(x.highSchool || "").trim();
    if (h && h !== "해외" && !AUTO_SCHOOL_RE.test(h) && REGIONS.includes(x.birthRegion)) (hs[x.birthRegion] = hs[x.birthRegion] || new Set()).add(h);
    const c = String(x.college || "").trim();
    if (c && c !== "해외대 졸") col.add(c);
  };
  if (state) {
    (state.teams || []).forEach(t => { (t.roster || []).forEach(add); (t.staffList || []).forEach(add); });
    (state.secondTeams || []).forEach(t => (t.staffList || []).forEach(add));
    ["freeAgents", "freeAgentPool", "waivers", "coachFA"].forEach(k => (state[k] || []).forEach(e => add(e && (e.player || e.staff))));
    (state.retiredPlayers || []).forEach(add);
  }
  const all = new Set(); Object.values(hs).forEach(set => set.forEach(x => all.add(x)));
  usedSchoolCache = { key, hs: Object.fromEntries(Object.entries(hs).map(([k, v]) => [k, [...v]])), all: [...all], col: [...col] };
  return usedSchoolCache;
}
function pickHighSchoolForRegion(region) {
  const schools = ensureLeagueSchools();
  const r = REGIONS.includes(region) ? region : REGIONS[rand(0, REGIONS.length - 1)];
  // 1순위: 같은 지역 출신 선수·코치에게 입력된 학교 / 2순위: 리그 전체에 입력된 학교 / 없으면 기본 목록
  const used = collectUsedSchools();
  const same = used.hs[r] || [];
  if (same.length) return same[rand(0, same.length - 1)];
  const list = schools.highSchoolsByRegion[r];
  return list[rand(0, list.length - 1)];
}

/* ---------- 고교 지역 관리: 학교 → 지역 (연고 기준) · 출생지는 따로 ---------- */
// 학교 이름으로 지역 찾기: ① 고교 목록(지역별) ② 리그에 입력된 선수·코치의 학교 지역
function schoolRegionOf(name) {
  const n = String(name || "").trim();
  if (!n || n === "해외") return n === "해외" ? "-" : null;
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  for (const r of REGIONS) if ((hs[r] || []).includes(n)) return r;
  const used = collectUsedSchools().hs;
  for (const r of REGIONS) if ((used[r] || []).includes(n)) return r;
  return null;
}
// 고교 목록에 학교 추가 (다른 지역에 있으면 옮김)
function registerSchool(name, region) {
  const n = String(name || "").trim();
  if (!n || n === "해외" || !REGIONS.includes(region) || AUTO_SCHOOL_RE.test(n)) return;
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  REGIONS.forEach(r => { if (r !== region && Array.isArray(hs[r]) && hs[r].includes(n)) hs[r] = hs[r].filter(x => x !== n); });
  if (!hs[region].includes(n)) hs[region] = [...hs[region].filter(x => !AUTO_SCHOOL_RE.test(x)), n];
  usedSchoolCache = null;
}
// 학교 지역 맞추기: 목록에 있는 학교면 그 지역으로, 없으면 지금 지역으로 목록에 등록
function syncSchoolRegion(x) {
  if (!x || !x.highSchool) return;
  if (x.highSchool === "해외") { x.birthRegion = "-"; return; }
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  const listed = REGIONS.find(r => (hs[r] || []).includes(x.highSchool));
  if (listed) x.birthRegion = listed;
  else if (REGIONS.includes(x.birthRegion)) registerSchool(x.highSchool, x.birthRegion);
}
// 출생지: 비어 있으면 학교 지역과 같게 (새로 만든 국내 선수는 12%가 다른 지역 출생 · 야구 유학)
function ensureBirthPlace(x, fresh = false) {
  if (!x || x.infoFromFile || (x.birthPlace && (REGIONS.includes(x.birthPlace) || x.birthPlace === "-"))) return;
  if (x.isForeign || x.birthRegion === "-") { x.birthPlace = "-"; return; }
  x.birthPlace = fresh && Math.random() < 0.12 ? REGIONS[rand(0, REGIONS.length - 1)] : (REGIONS.includes(x.birthRegion) ? x.birthRegion : "서울");
}
const birthPlaceText = x => {
  if (!x) return "-";
  if (x.infoFromFile && !x.birthPlace) return "-";
  const bp = x.birthPlace || (x.isForeign ? "-" : x.birthRegion);
  return !bp || bp === "-" ? esc(x.isForeign ? (x.nationality || "해외") : "해외") : esc(bp);
};
// v6.25.0 이전 세이브는 출신지역이 '출생지' 의미로도 쓰여서, 학교가 출생지 지역에 잘못 등록됐을 수 있음
// → 학교마다 그 학교 출신 선수·코치들의 출신지역 중 가장 많은 지역으로 다시 정리 (한 번)
function migrateSchoolsV3() {
  if (!state || !state.teams || state.schoolsV3) return;
  if (!state.schoolsV2) { state.schoolsV3 = true; return; } // 새 게임·v6.25 이후 시작은 정리할 필요 없음
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  const votes = {};
  allPeopleForSchools().forEach(x => {
    const h = String((x && x.highSchool) || "").trim();
    if (!h || h === "해외" || AUTO_SCHOOL_RE.test(h) || !REGIONS.includes(x.birthRegion)) return;
    (votes[h] = votes[h] || {})[x.birthRegion] = (votes[h][x.birthRegion] || 0) + 1;
  });
  Object.entries(votes).forEach(([h, v]) => {
    const best = Object.entries(v).sort((a, b) => b[1] - a[1])[0][0];
    REGIONS.forEach(r => { if (r !== best && Array.isArray(hs[r])) hs[r] = hs[r].filter(x => x !== h); });
    if (!hs[best].includes(h)) hs[best] = [...hs[best].filter(x => !AUTO_SCHOOL_RE.test(x)), h];
  });
  REGIONS.forEach(r => { if (!hs[r] || !hs[r].length) hs[r] = [`${r}고1`, `${r}고2`, `${r}고3`]; });
  state.schoolsV3 = true;
  usedSchoolCache = null;
}
// 예전 세이브: 고교 목록을 리그에 입력된 학교로 채우고(한 번), 출생지를 채움
function migrateSchoolsV2() {
  migrateSchoolsV3();
  if (!state || state.schoolsV2) return;
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  const used = collectUsedSchools().hs;
  REGIONS.forEach(r => {
    const real = [...new Set([...(hs[r] || []).filter(x => !AUTO_SCHOOL_RE.test(x)), ...(used[r] || [])])];
    if (real.length) hs[r] = real;
  });
  state.schoolsV2 = true;
  state.schoolsV3 = true;
  usedSchoolCache = null;
}

// 대학 목록(state.schools.colleges): 에디터 드롭다운·엑셀 '대학 목록' 탭·자동 생성 모두 이 목록 안에서만
const FOREIGN_COLLEGE = "해외대 졸";
function collegePool() {
  migrateCollegesV1();
  const s = ensureLeagueSchools();
  if (!Array.isArray(s.colleges)) s.colleges = [];
  return s.colleges;
}
function findCollege(name) { const k = schoolKey(name); return collegePool().find(c => schoolKey(c) === k) || null; }
// 대학 목록에 추가 (이름만 띄어쓰기가 다른 같은 학교면 기존 이름을 돌려줌)
function registerCollege(name) {
  const n = String(name || "").trim();
  if (!n || n === FOREIGN_COLLEGE) return n || null;
  const hit = findCollege(n);
  if (hit) return hit;
  collegePool().push(n);
  usedSchoolCache = null;
  return n;
}
// 예전 세이브: 선수·코치에 입력된 대학을 대학 목록에 한 번 넣어 둠 (기존 값이 목록 밖으로 밀려나지 않게)
function migrateCollegesV1() {
  if (!state || state.collegesV1 || !Array.isArray(state.teams)) return;
  state.collegesV1 = true;
  const s = ensureLeagueSchools();
  if (!Array.isArray(s.colleges)) s.colleges = [];
  allPeopleForSchools().forEach(x => {
    const c = String((x && x.college) || "").trim();
    if (c && c !== FOREIGN_COLLEGE && !s.colleges.some(y => schoolKey(y) === schoolKey(c))) s.colleges.push(c);
  });
}
function pickCollegeRandomly(isCollegeGrad = false) {
  if (!isCollegeGrad) return null;
  const pool = state ? collegePool() : createDefaultSchools().colleges;
  if (!pool.length) return null;
  return pool[rand(0, pool.length - 1)];
}

function createEmptyPitches() {
  return { 직구: 0, 슬라이더: 0, 커브: 0, 체인지업: 0, 포크: 0, 커터: 0, 싱커: 0 };
}

function normalizePitches(raw, pitcherBase = 55, isPitcher = false) {
  const base = createEmptyPitches();
  if (raw && typeof raw === "object") {
    PITCH_TYPES.forEach(k => {
      if (raw[k] !== undefined && raw[k] !== null && raw[k] !== "") {
        const num = parseInt(raw[k], 10);
        base[k] = Number.isNaN(num) ? 0 : (num === 0 ? 0 : Math.max(20, Math.min(99, num)));
      }
    });
  }
  if (isPitcher && Object.values(base).every(v => v === 0)) {
    base["직구"] = clampInt(pitcherBase + rand(-4, 6), 20, 99, 55);
    const pool = PITCH_TYPES.filter(k => k !== "직구").sort(() => Math.random() - 0.5);
    const subCount = rand(1, 3);
    for (let i = 0; i < subCount; i++) {
      base[pool[i]] = sampleNormal(Math.max(35, pitcherBase - 4), 10, 20, 99);
    }
  }
  return base;
}

function createDefaultPosRatings(primaryPos = "1B", isPitcher = false, baseSkill = 55) {
  const map = {};
  FIELD_POS_LIST.forEach(pos => {
    if (isPitcher) {
      map[pos] = sampleNormal(32, 8, 20, 60);
    } else if (pos === primaryPos) {
      map[pos] = clampInt(baseSkill + rand(4, 12), 20, 99, 62);
    } else if (
      (["1B", "2B", "3B", "SS"].includes(primaryPos) && ["1B", "2B", "3B", "SS"].includes(pos)) ||
      (["LF", "CF", "RF"].includes(primaryPos) && ["LF", "CF", "RF"].includes(pos))
    ) {
      map[pos] = clampInt(baseSkill - rand(4, 12), 20, 99, 48);
    } else {
      map[pos] = sampleNormal(Math.max(28, baseSkill - 16), 9, 20, 75);
    }
  });
  return map;
}

function normalizePosRatings(raw, primaryPos = "1B", isPitcher = false, baseSkill = 55) {
  if (!raw || typeof raw !== "object") return createDefaultPosRatings(primaryPos, isPitcher, baseSkill);
  let fallback = null; // 빠진 포지션이 있을 때만 기본값 생성
  const out = {};
  FIELD_POS_LIST.forEach(pos => {
    const n = parseInt(raw[pos], 10);
    if (Number.isNaN(n)) {
      fallback = fallback || createDefaultPosRatings(primaryPos, isPitcher, baseSkill);
      out[pos] = fallback[pos];
    } else {
      out[pos] = Math.max(20, Math.min(99, n));
    }
  });
  return out;
}

// 값이 범위 안의 숫자면 그대로 두고, 없거나 잘못됐을 때만 fallbackFn()으로 채움
function fillInt(obj, key, min, max, fallbackFn) {
  const n = parseInt(obj[key], 10);
  obj[key] = Number.isNaN(n)
    ? clampInt(typeof fallbackFn === "function" ? fallbackFn() : fallbackFn, min, max, min)
    : Math.max(min, Math.min(max, n));
}

function migratePlayerAttributes(player, idx = 0) {
  if (player._schema === PLAYER_SCHEMA_VERSION) return player;
  const pos = normalizePos(player.pos);
  const pitcher = isPitcherPos(pos);
  const sn = () => sampleNormal(55, 11, 20, 99);

  // 구버전 세이브(컨택/파워/선구주루/투구 4개 능력치)에서 넘어온 값. 새 능력치가 없을 때만 참고
  const legacyContact = clampInt(player.contact, 20, 99, pitcher ? 30 : 55);
  const legacyPower = clampInt(player.power, 20, 99, pitcher ? 28 : 55);
  const legacyEyeSpeed = clampInt(player.eyeSpeed, 20, 99, pitcher ? 34 : 55);
  const legacyPitching = clampInt(player.pitching, 20, 99, pitcher ? 55 : 28);

  fillInt(player, "age", 18, 46, () => (pitcher ? rand(21, 34) : rand(20, 34)));
  fillInt(player, "potential", 20, 99, () => Math.max(legacyContact, legacyPower, legacyPitching, sampleNormal(55, 12, 20, 99)));
  fillInt(player, "durability", 20, 99, sn);

  // 투수 능력치
  fillInt(player, "stuff", 20, 99, () => (pitcher ? legacyPitching : sn()));
  fillInt(player, "movement", 20, 99, () => (pitcher ? legacyPitching + rand(-4, 4) : sn()));
  fillInt(player, "control", 20, 99, () => (pitcher ? legacyEyeSpeed + 12 : sn()));
  fillInt(player, "velocity", 135, 160, () => (pitcher ? 135 + Math.round(((player.stuff - 20) / 79) * 25) : 142));
  fillInt(player, "stamina", 20, 99, () => (pos === "SP" ? sampleNormal(60, 10, 20, 99) : sampleNormal(52, 11, 20, 99)));
  fillInt(player, "recovery", 20, 99, () => (pos !== "SP" ? sampleNormal(60, 10, 20, 99) : sampleNormal(53, 11, 20, 99)));
  fillInt(player, "gbfb", -50, 50, () => rand(-25, 25));
  fillInt(player, "hold", 20, 99, sn);
  if (!["L", "R"].includes(player.throws)) player.throws = idx % 4 === 0 ? "L" : "R";
  // 투구 폼: 언더/사이드암 투수는 드묾 (약 7%)
  if (!["OVER", "UNDER"].includes(player.armSlot)) {
    // 좌투 언더/사이드(좌언)는 아주 드묾 0.3%, 우투는 7%
    player.armSlot = isPitcherPos(player.pos) && Math.random() < (player.throws === "L" ? 0.003 : 0.07) ? "UNDER" : "OVER";
    if (player.armSlot === "UNDER" && player.velocity) player.velocity = Math.max(125, player.velocity - rand(5, 9)); // 언더는 구속이 낮음
  }
  player.pitches = normalizePitches(player.pitches, player.stuff, pitcher);

  // 야수 능력치 (구버전 값에서 파생은 "값이 없을 때만")
  fillInt(player, "contact", 20, 99, () => (pitcher ? sn() : legacyContact));
  fillInt(player, "power", 20, 99, () => (pitcher ? sn() : legacyPower));
  fillInt(player, "gap", 20, 99, () => (pitcher ? sn() : Math.round((legacyContact + legacyPower) / 2)));
  fillInt(player, "eye", 20, 99, () => (pitcher ? sn() : legacyEyeSpeed + rand(-3, 5)));
  fillInt(player, "avoidK", 20, 99, () => (pitcher ? sn() : Math.round(legacyContact * 0.7 + legacyEyeSpeed * 0.3)));
  fillInt(player, "speed", 20, 99, () => (pitcher ? sn() : legacyEyeSpeed + rand(-5, 5)));
  fillInt(player, "steal", 20, 99, () => (pitcher ? sn() : player.speed + rand(-6, 4)));
  fillInt(player, "baserun", 20, 99, () => (pitcher ? sn() : Math.round(player.speed * 0.6 + player.eye * 0.4)));
  fillInt(player, "range", 20, 99, sn);
  fillInt(player, "glove", 20, 99, sn);
  fillInt(player, "arm", 20, 99, sn);
  fillInt(player, "catcherAbility", 20, 99, () => (pos === "C" ? sampleNormal(58, 11, 20, 99) : sampleNormal(50, 11, 20, 99)));
  player.posRatings = normalizePosRatings(player.posRatings, pos, pitcher, pitcher ? 55 : player.contact);
  if (!["L", "R", "S"].includes(player.bats)) player.bats = player.throws === "L" ? leftThrowerBats(player.pos) : idx % 9 === 0 ? "S" : (idx % 3 === 0 ? "L" : "R");

  if (!REGIONS.includes(player.birthRegion) && !player.infoFromFile) {
    player.birthRegion = REGIONS[rand(0, REGIONS.length - 1)];
  }
  if (!player.highSchool && !player.infoFromFile) {
    player.highSchool = pickHighSchoolForRegion(player.birthRegion);
  }
  if (player.college === undefined && !player.infoFromFile) {
    player.college = pickCollegeRandomly(idx % 5 === 0);
  }

  // 구버전 호환용 요약 능력치는 항상 현재 능력치에서 다시 계산
  player.eyeSpeed = Math.round((player.eye + player.speed) / 2);
  player.pitching = Math.round((player.stuff + player.movement + player.control) / 3);
  player._schema = PLAYER_SCHEMA_VERSION;
  return player;
}

function normalizePlayerLevel(rawLevel, fallbackSquad = "SECOND") {
  if (rawLevel === "1군" || rawLevel === "2군" || rawLevel === "IL" || rawLevel === "군보류") return rawLevel;
  if (rawLevel === "FIRST") return "1군";
  if (rawLevel === "SECOND") return "2군";
  return fallbackSquad === "FIRST" ? "1군" : "2군";
}

function migratePlayerRosterFields(player, idx = 0) {
  migratePlayerAttributes(player, idx);
  const fallbackSquad = player.squad === "FIRST" ? "FIRST" : "SECOND";
  player.level = normalizePlayerLevel(player.level, fallbackSquad);
  player.squad = player.level === "1군" ? "FIRST" : "SECOND";
  player.isDevelopmental = Boolean(player.isDevelopmental);
  if (player.isDevelopmental && player.level === "1군") {
    player.level = "2군";
    player.squad = "SECOND";
  }
  player.isForeign = Boolean(player.isForeign) || (player.nationality && player.nationality !== "대한민국");
  player.recallDate = player.recallDate ? String(player.recallDate) : "";

  // 외국인은 병역 "해당 없음", 국내 선수 일부(약 4%)는 신체 사유·국제대회 성적 등으로 면제
  if (player.military === "면제") player.military = "면제(질병)"; // 예전 세이브: 사유 없는 면제는 질병(신체 사유)으로
  if (!MILITARY_VALUES.includes(player.military)) {
    if (player.isForeign) player.military = "해당 없음";
    else player.military = (player.age || 25) >= 28 ? "군필" : "미필";
  }
  if (player.isForeign) player.military = "해당 없음";
  else if (player.military === "해당 없음") player.military = (player.age || 25) >= 28 ? "군필" : "미필";
  // 예전 세이브: 국내 선수가 한 명도 면제가 아니었으므로 한 번만 일부를 면제로
  if (!player.isForeign && !player.milExemptRolled) {
    player.milExemptRolled = true;
    if (!isMilExempt(player.military) && player.military !== "복무중" && Math.random() < 0.04) player.military = "면제(질병)";
  }

  if (!player.form) player.form = "보통";
  if (!isPitcherPos(player.pos)) player.role = "";
  else if (!player.role) player.role = player.pos === "SP" ? "선발" : player.pos === "CP" ? "마무리" : "추격조";
  syncAgeFromBirth(player);
  // 예전 버전 신인 지명 선수는 모두 우투우타로 들어갔음 → 한 번만 투타 다시 정하기
  if (String(player.id).startsWith("p_rk_") && !player.handsRolled) {
    player.handsRolled = true;
    if (player.throws === "R" && player.bats === "R") { const h = rollRookieHands({ pos: player.pos }); player.throws = h.throws; player.bats = h.bats; }
  }
  // 고교 졸업(19세) 후 입대해도 18개월 복무 → 21세 미만 군필은 불가능
  if (!player.isForeign && player.military === "군필" && (player.age || 25) < 21) player.military = "미필";
  enforceThrowRule(player);
  if (!Array.isArray(player.recentPitchLog3d)) player.recentPitchLog3d = [];
  if (!Array.isArray(player.awards)) player.awards = [];
  if (typeof player.serviceDays !== "number") player.serviceDays = 0;
  // 외국인 KBO 첫 계약 시즌 (예전 세이브: 입단 연도를 첫 시즌으로 봄 · 0 = 아직 KBO 계약 전)
  if (player.isForeign && player.kboStartYear === undefined) player.kboStartYear = player.startYear && player.startYear <= curSeasonYear() ? player.startYear : 0;
  if (player.isForeign && player.kboStartYear === 0) { player.startYear = curSeasonYear(); player.serviceDays = 0; }
  fixCareerService(player);
  if (typeof player.fatigue !== "number") player.fatigue = 0;
  if (typeof player.recent2ndGames7d !== "number") player.recent2ndGames7d = 0;
  if (typeof player.recent1stGames7d !== "number") player.recent1stGames7d = 0;
  if (!player.contract || typeof player.contract !== "object") {
    player.contract = { years: 1, salary: player.salaryWon || MIN_SALARY_WON, option: null };
  }
  return player;
}

function ensurePlayerShape(player, idx, team = null) {
  player.id = player.id || `p_${idx}_${Math.random().toString(36).slice(2, 7)}`;
  if (team) ensureCareerLog(player, team);
  player.pos = normalizePos(player.pos);
  if (!player.stats) player.stats = createEmptyStats();
  if (!player.nickname) player.nickname = "";
  if (!player.birthDate) {
    const by = curSeasonYear() - rand(20, 34); // 시즌이 지나도 20~34세로 생성
    const bm = String(rand(1, 12)).padStart(2, "0");
    const bd = String(rand(1, 28)).padStart(2, "0");
    player.birthDate = `${by}-${bm}-${bd}`;
  }
  if (!player.nationality) {
    player.nationality = idx % 8 === 0 ? NATIONALITIES[rand(1, NATIONALITIES.length - 1)] : "대한민국";
  }
  if (!player.prefTask) {
    player.prefTask = isPitcherPos(player.pos) ? normalizePrefTask(player) : `${player.pos} 선발 출전`;
  }
  if (isPitcherPos(player.pos)) player.prefTask = normalizePrefTask(player);
  // 외국인 선수: 출신 지역 "-", 고교 "해외", 대학은 해외대 졸로 정리 (한 번만)
  if (player.nationality && player.nationality !== "대한민국" && !player.foreignOriginFixed) {
    player.birthRegion = "-";
    player.highSchool = "해외";
    if (!player.college || player.college !== "해외대 졸") player.college = Math.random() < 0.6 ? "해외대 졸" : null;
    player.foreignOriginFixed = true;
  }
  if (!player.startYear) {
    player.startYear = rand(2016, 2025);
  }
  const pitcher = isPitcherPos(player.pos);
  if (!player.heightCm) player.heightCm = pitcher ? rand(178, 196) : rand(172, 190);
  if (!player.weightKg) player.weightKg = pitcher ? rand(76, 104) : rand(72, 98);
  if (!player.squad || (player.squad !== "FIRST" && player.squad !== "SECOND")) {
    player.squad = idx < FIRST_SQUAD_LIMIT ? "FIRST" : "SECOND";
  }

  migratePlayerRosterFields(player, idx);

  const parsedSal = parseInt(player.salaryWon, 10);
  player.salaryWon = Number.isNaN(parsedSal)
    ? calcInitialSalaryWon(player, player.squad === "FIRST")
    : Math.max(MIN_SALARY_WON, parsedSal);

  ensureBirthPlace(player, !player.birthPlace && (player.startYear || 0) >= (state ? state.seasonYear : 9999));
  if (!isHashJersey(player.number) && !isZeroJersey(player.number) && (typeof player.number !== "number" || Number.isNaN(player.number) || player.number < 0 || player.number > 200)) {
    player.number = team ? pickAvailableNumberForStaffOrPlayer(team, idx + 1, player.id) : (idx + 1);
  }
  return player;
}

function generatePlayer(pos, usedNames, idx, team = null) {
  const normPos = normalizePos(pos);
  const pitcher = isPitcherPos(normPos);
  const squad = idx < FIRST_SQUAD_LIMIT ? "FIRST" : "SECOND";
  // 외국인은 assignInitialForeigners에서 규정에 맞게 따로 지정 (기존: 9명마다 1명 → 구단당 7명이 외국인)
  const nat = "대한민국";
  const isForeign = false;
  const jersey = team ? pickAvailableNumberForStaffOrPlayer(team, idx + 1, null) : (idx + 1);
  const by = curSeasonYear() - rand(20, 34); // 시즌이 지나도 20~34세로 생성
  const bm = String(rand(1, 12)).padStart(2, "0");
  const bd = String(rand(1, 28)).padStart(2, "0");
  const age = clampInt(curSeasonYear() - by, 18, 46, 25);

  const birthRegion = team && team.homeRegion && idx % 4 === 0
    ? team.homeRegion
    : REGIONS[rand(0, REGIONS.length - 1)];
  const highSchool = pickHighSchoolForRegion(birthRegion);
  const college = pickCollegeRandomly(age >= 22 && idx % 3 === 0);

  const stuff = sampleNormal(55, 11, 20, 99);
  const movement = sampleNormal(55, 11, 20, 99);
  const control = sampleNormal(55, 11, 20, 99);
  const velocity = sampleNormal(147, 5.5, 135, 160);
  const stamina = sampleNormal(55, 11, 20, 99);
  const recovery = sampleNormal(55, 11, 20, 99);
  const gbfb = clampInt(Math.round(sampleNormal(0, 18, -50, 50)), -50, 50, 0);
  const hold = sampleNormal(55, 11, 20, 99);
  const throwsHand = idx % 4 === 0 && !RIGHT_THROW_ONLY_POS.includes(normPos) ? "L" : "R";

  const contact = sampleNormal(55, 11, 20, 99);
  const gap = sampleNormal(55, 11, 20, 99);
  const power = sampleNormal(55, 11, 20, 99);
  const eye = sampleNormal(55, 11, 20, 99);
  const avoidK = sampleNormal(55, 11, 20, 99);
  const speed = sampleNormal(55, 11, 20, 99);
  const steal = sampleNormal(55, 11, 20, 99);
  const baserun = sampleNormal(55, 11, 20, 99);
  const range = sampleNormal(55, 11, 20, 99);
  const glove = sampleNormal(55, 11, 20, 99);
  const arm = sampleNormal(55, 11, 20, 99);
  const catcherAbility = sampleNormal(55, 11, 20, 99);
  const batsHand = throwsHand === "L" ? leftThrowerBats(normPos) : idx % 9 === 0 ? "S" : (idx % 3 === 0 ? "L" : "R");

  const player = {
    id: `p_${idx}_${Math.random().toString(36).slice(2, 7)}`,
    number: jersey,
    name: generateUniqueName(usedNames),
    nickname: "",
    birthDate: `${by}-${bm}-${bd}`,
    birthRegion,
    highSchool,
    college,
    prefTask: pitcher ? (normPos === "SP" ? "선발투수" : normPos === "CP" ? "마무리투수" : "중간계투") : `${normPos} 주전 출전`,
    startYear: 0,
    squad,
    level: squad === "FIRST" ? "1군" : "2군",
    isDevelopmental: false,
    isForeign,
    military: isForeign ? "해당 없음" : (age >= 28 ? "군필" : "미필"),
    recallDate: "",
    form: "보통",
    role: !pitcher ? "" : normPos === "SP" ? "선발" : normPos === "CP" ? "마무리" : "추격조",
    recentPitchLog3d: [],
    awards: [],
    serviceDays: 0,
    fatigue: 0,
    recent2ndGames7d: 0,
    recent1stGames7d: 0,
    pos: normPos,
    nationality: nat,
    heightCm: pitcher ? rand(178, 196) : rand(172, 190),
    weightKg: pitcher ? rand(76, 104) : rand(72, 98),
    age,
    potential: sampleNormal(55, 12, 20, 99),
    durability: sampleNormal(55, 11, 20, 99),
    stuff,
    movement,
    control,
    velocity,
    stamina,
    recovery,
    gbfb,
    hold,
    throws: throwsHand,
    pitches: normalizePitches(null, stuff, pitcher),
    contact,
    gap,
    power,
    eye,
    avoidK,
    speed,
    steal,
    baserun,
    range,
    glove,
    arm,
    catcherAbility,
    posRatings: createDefaultPosRatings(normPos, pitcher, 55),
    bats: batsHand,
    eyeSpeed: Math.round((eye + speed) / 2),
    pitching: Math.round((stuff + movement + control) / 3),
    salaryWon: MIN_SALARY_WON,
    contract: { years: 1, salary: MIN_SALARY_WON, option: null },
    stats: createEmptyStats()
  };
  player.salaryWon = calcInitialSalaryWon(player, squad === "FIRST");
  player.contract.salary = player.salaryWon;
  player.startYear = deriveCareerStart(player);
  player.serviceDays = Math.max(0, curSeasonYear() - player.startYear) * rand(40, 130);
  return player;
}

function getPlayerGrowthMultiplier(player, team = null, out = null) {
  migratePlayerRosterFields(player);
  const age = clampInt(player.age, 18, 46, 25);
  let mult = 1.0;
  const add = (label, d) => { mult += d; if (out && Math.abs(d) >= 0.005) out.push([label, d]); };

  if (player.military === "복무중") {
    if (player.militaryBranch === "상무") {
      add("상무 복무", 0.20);
    } else {
      if (out) out.push(["현역 복무 (성장 멈춤)", -1]);
      return 0;
    }
  } else {
    if (age <= 23 && player.level === "2군" && (player.recent2ndGames7d || 0) >= 3) {
      add("2군 꾸준한 출전 (23세 이하)", 0.20);
    }
    if (player.level === "1군" && (player.recent1stGames7d || 0) < 1) {
      add("1군 출전 없음", -0.20);
    }
  }

  // 1군 선수는 1군 코치, 그 밖(2군·육성·IL)은 2군 코치가 지도 (2군 코치가 없으면 1군 코치)
  const firstTeamForCoach = team;
  const st2c = team && player.level !== "1군" && typeof getSecondTeamForFirstTeam === "function" ? getSecondTeamForFirstTeam(team) : null;
  if (st2c && Array.isArray(st2c.staffList) && st2c.staffList.length) team = st2c;
  if (team && Array.isArray(team.staffList)) {
    const sameSchoolCoach = team.staffList.some(s =>
      (player.highSchool && s.highSchool && player.highSchool === s.highSchool) ||
      (player.college && s.college && player.college === s.college)
    );
    if (sameSchoolCoach) {
      add("같은 학교 출신 코치", 0.05);
    }
    // 코치 지도 능력: 타자는 타격코치, 투수는 투수코치, 24세 이하는 감독의 신인 관리 (±0.12 / ±0.06)
    const ck = isPitcherPos(player.pos) ? "pitch" : "hit";
    const coach = staffForRole(team, isPitcherPos(player.pos) ? "투수코치" : "타격코치", ck);
    if (coach) add(`${coach.s.role} ${coach.s.name}`, (ensureCoachRatings(coach.s)[ck] - 50) * 0.004 * coach.eff);
    // 보조 코치(35%) · 불펜코치(구원투수, 35%)
    const asst = staffForRole(team, isPitcherPos(player.pos) ? "투수 보조 코치" : "타격 보조 코치", ck);
    if (asst) add(`${asst.s.role} ${asst.s.name}`, (ensureCoachRatings(asst.s)[ck] - 50) * 0.004 * 0.35 * asst.eff);
    // 야수 총괄 코치: 야수 전체 (타격·수비 평균, 35%)
    if (!isPitcherPos(player.pos)) {
      const fc = staffForRole(team, "야수 총괄 코치", "hit");
      if (fc) { const rr = ensureCoachRatings(fc.s); add(`${fc.s.role} ${fc.s.name}`, ((rr.hit + rr.field) / 2 - 50) * 0.004 * 0.35 * fc.eff); }
    }
    // 투수 총괄 코치: 투수 전체 (투수 지도, 35%)
    if (isPitcherPos(player.pos)) {
      const pc = staffForRole(team, "투수 총괄 코치", "pitch");
      if (pc) add(`${pc.s.role} ${pc.s.name}`, (ensureCoachRatings(pc.s).pitch - 50) * 0.004 * 0.35 * pc.eff);
    }
    // 수비코치(야수 수비 35%) · 배터리코치(포수·투수 25%)
    if (!isPitcherPos(player.pos)) {
      const dc = staffForRole(team, ["수비코치", "외야 수비코치"], "field");
      if (dc) add(`${dc.s.role} ${dc.s.name}`, (ensureCoachRatings(dc.s).field - 50) * 0.004 * 0.35 * dc.eff);
    }
    if (player.pos === "C" || isPitcherPos(player.pos)) {
      const bc = staffForRole(team, "배터리코치", player.pos === "C" ? "field" : "pitch");
      if (bc) add(`${bc.s.role} ${bc.s.name}`, (ensureCoachRatings(bc.s)[player.pos === "C" ? "field" : "pitch"] - 50) * 0.004 * 0.25 * bc.eff);
    }
    // QC코치: 전 선수 기술 점검 (지도 능력 평균, 25%)
    const qc = staffForRole(team, "QC코치", null);
    if (qc) { const rq = ensureCoachRatings(qc.s); add(`${qc.s.role} ${qc.s.name}`, ((rq.hit + rq.pitch + rq.field) / 3 - 50) * 0.004 * 0.25 * qc.eff); }
    if (isPitcherPos(player.pos) && player.pos !== "SP") {
      const pen = staffForRole(team, "불펜코치", "pitch");
      if (pen) add(`${pen.s.role} ${pen.s.name}`, (ensureCoachRatings(pen.s).pitch - 50) * 0.004 * 0.35 * pen.eff);
    }
    // 2군 인스트럭터: 25세 이하 2군 선수
    const st2 = typeof getSecondTeamForFirstTeam === "function" ? getSecondTeamForFirstTeam(firstTeamForCoach) : null;
    const ins = st2 && (st2.staffList || []).find(x => x.role === INSTRUCTOR_ROLE);
    if (ins && age <= 25 && player.level !== "1군") add(`2군 ${ins.role} ${ins.name}`, (Math.max(ensureCoachRatings(ins).rookies, ins.ratings[ck]) - 50) * 0.003);
    const mgr = team.staffList.find(s => s.role === "감독");
    if (mgr && age <= 24) add(`${team === firstTeamForCoach ? "" : "2군 "}감독 ${mgr.name} (신인 관리)`, (ensureCoachRatings(mgr).rookies - 50) * 0.002);
  }

  return Math.round(mult * 100) / 100;
}

// 병역 면제 부여 헬퍼 (국제대회 아시안게임 금메달 / 올림픽 동메달 이상 연동용)
function isMilExempt(v) { return String(v || "").startsWith("면제"); }
// 화면 표시는 미필 / 필(군필·면제 포함) / 복무중 / 해당 없음 (저장값은 그대로)
function milLabel(v) { return v === "군필" || isMilExempt(v) ? "필" : (v || "-"); }
function grantMilitaryExemption(player, reason = "국제대회 병역 특례") {
  migratePlayerRosterFields(player);
  player.military = "면제(국제대회)";
  if (player.level === "군보류") {
    player.level = "2군";
    player.squad = "SECOND";
  }
  pushLeagueNews("영입", {
    팀: (state.teams.find(t => t.roster.some(x => x.id === player.id)) || state.teams[0]).name,
    선수: `${player.name} (병역 면제·${reason})`,
    금액: salaryText(player)
  });
}

/* ==================== 로스터 규정·검증·AI 엔트리 관리 ==================== */

function ensureTeamRosterRulesState(team) {
  if (!Array.isArray(team.roster)) team.roster = [];
  if (typeof team.foreignSwapsLeft !== "number") team.foreignSwapsLeft = 2;
  if (!REGIONS.includes(team.homeRegion)) {
    team.homeRegion = (DEFAULT_TEAM_PRESETS[team.id] && DEFAULT_TEAM_PRESETS[team.id].homeRegion) || "서울";
  }
  if (typeof team.stadiumCap !== "number") {
    team.stadiumCap = (DEFAULT_TEAM_PRESETS[team.id] && DEFAULT_TEAM_PRESETS[team.id].stadiumCap) || 20000;
  }
  if (typeof team.fanInterest !== "number") team.fanInterest = 50;
  if (!Array.isArray(team.fanHistoryMonthly)) team.fanHistoryMonthly = [50, 50, 50, 50, 50, 50];
  if (typeof team.scoutRating !== "number") team.scoutRating = 60;
  if (!Array.isArray(team.rivals)) {
    team.rivals = (DEFAULT_TEAM_PRESETS[team.id] && DEFAULT_TEAM_PRESETS[team.id].rivals) || [];
  }
  if (!team.owner || typeof team.owner !== "object") {
    const types = ["성적", "재정", "육성"];
    team.owner = { type: types[team.id % types.length], trust: 60 };
  }
  if (!Array.isArray(team.ownerGoals)) team.ownerGoals = [];
  if (!OWNER_GOALS[team.owner.goal]) team.owner.goal = INITIAL_OWNER_GOALS[team.id] || "PS";
  if (!OWNER_SPEND[team.owner.spend]) team.owner.spend = INITIAL_OWNER_SPEND[team.id] || "NORMAL";

  team.roster.forEach((p, idx) => ensurePlayerShape(p, idx, team)); // 내부에서 migratePlayerRosterFields까지 처리

  // 보류선수 68명 제한 (군보류·육성 제외): 예전엔 초과분을 몰래 지웠음 → 내 구단은 정리 창, AI는 하위 선수 방출로 처리 (여기서는 지우지 않음)

  // 외국인 규정 정리 (예전 세이브: 구단당 외국인 7명 생성 + 정리 후에도 국적 때문에 다시 외국인으로 돌아가던 문제)
  if (typeof team.asiaSwapsLeft !== "number") team.asiaSwapsLeft = FOREIGN_RULES.asiaSwaps;
  // 귀화 기능 없음: 외국인 한도를 넘는 선수는 국내 선수로 바꾸지 않고 명단에서 내보냄
  const dropForeign = new Set();
  const naturalize = p => { dropForeign.add(p.id); };
  const asiaList = team.roster.filter(p => p.asiaQuota);
  asiaList.slice(FOREIGN_RULES.asiaMax).forEach(p => { p.asiaQuota = false; });
  let regs = team.roster.filter(isRegularForeign);
  if (!team.roster.some(p => p.asiaQuota)) {
    const cand = regs.find(p => ASIA_QUOTA_NATIONS.includes(p.nationality));
    if (cand) { cand.asiaQuota = true; regs = regs.filter(p => p !== cand); }
  }
  const sameType3 = list => list.length >= 3 && (list.every(p => isPitcherPos(p.pos)) || list.every(p => !isPitcherPos(p.pos)));
  if (regs.length > FOREIGN_RULES.regularMax || sameType3(regs)) {
    const keep = [];
    [...regs].sort((a, b) => getPlayerOvrMetrics(b).rawCurrentOvr - getPlayerOvrMetrics(a).rawCurrentOvr).forEach(p => {
      if (keep.length < FOREIGN_RULES.regularMax && !sameType3([...keep, p])) keep.push(p);
      else naturalize(p);
    });
  }
  if (dropForeign.size) team.roster = team.roster.filter(p => !dropForeign.has(p.id));
}

function validateForeignQuota(team, candidatePlayer, targetLevel) {
  if (!candidatePlayer.isForeign) return { ok: true, reason: "" };
  const others = (team.roster || []).filter(p => p.id !== candidatePlayer.id);
  if (candidatePlayer.asiaQuota) {
    if (others.filter(p => p.asiaQuota).length >= FOREIGN_RULES.asiaMax) {
      return { ok: false, reason: "아시아쿼터 선수는 팀당 1명까지만 보유할 수 있습니다." };
    }
    return { ok: true, reason: "" };
  }
  const regs = others.filter(isRegularForeign);
  if (regs.length >= FOREIGN_RULES.regularMax) {
    return { ok: false, reason: "외국인 선수는 팀당 3명까지만 보유할 수 있습니다(아시아쿼터 1명 별도)." };
  }
  const isCandPit = isPitcherPos(candidatePlayer.pos);
  const pitCnt = regs.filter(p => isPitcherPos(p.pos)).length + (isCandPit ? 1 : 0);
  const batCnt = regs.filter(p => !isPitcherPos(p.pos)).length + (!isCandPit ? 1 : 0);
  if (pitCnt >= 3) return { ok: false, reason: "외국인 투수 3명을 동시에 보유할 수 없습니다(투수 3명/야수 3명 동시 보유 불가)." };
  if (batCnt >= 3) return { ok: false, reason: "외국인 야수 3명을 동시에 보유할 수 없습니다(투수 3명/야수 3명 동시 보유 불가)." };
  void targetLevel; // 2026년부터 보유 인원 전원 1군 등록·출전 가능
  return { ok: true, reason: "" };
}

// 호출하는 쪽에서 이미 팀 데이터를 정리한 상태라고 가정 (자동 엔트리 관리에서 후보마다 팀 전체를 다시 검사하던 비용 제거)
function validateRosterLevelMove(team, player, nextLevel, options = { allowRecallBypass: false }) {
  const curLevel = normalizePlayerLevel(player.level, player.squad);
  if (curLevel === nextLevel) return { ok: true, reason: "" };

  if (nextLevel === "1군" && isHurt(player)) {
    return { ok: false, reason: `${player.name}: 부상 중이라 1군에 등록할 수 없습니다 (회복까지 ${player.injury.daysLeft}일).` };
  }
  if (curLevel === "IL" && !ilReady(player) && !options.allowRecallBypass) {
    return { ok: false, reason: player.injury && player.injury.daysLeft > 0 ? `${player.name}: 부상자 명단에서 아직 회복 중입니다.` : `${player.name}: 부상자 명단 최소 등록 기간이 ${player.injury.ilLeft}일 남았습니다.` };
  }
  if (curLevel === "군보류" || nextLevel === "군보류") {
    return { ok: false, reason: "군보류(병역 복무 중) 선수는 임의로 이동할 수 없습니다." };
  }

  if (player.unsignedHold && nextLevel === "1군") {
    return { ok: false, reason: "미계약 보류선수는 연봉 계약을 마칠 때까지 1군에 등록할 수 없습니다. [프런트 → 연봉 협상]에서 계약하세요." };
  }

  if (player.isDevelopmental && nextLevel !== "2군") {
    return {
      ok: false,
      reason: "육성선수는 2군 전용입니다. 5월 1일 이후 정식 선수로 전환한 뒤 이동해 주세요."
    };
  }

  // 1군 -> 2군 말소 시 recallDate = 오늘 + 10일 설정 (IL로 가는 경우는 제한 없음)
  if (curLevel === "1군" && nextLevel === "2군") {
    const todayStr = formatYmd(getCurrentSeasonDate());
    player.recallDate = addDaysToYmd(todayStr, 10);
    return { ok: true, reason: "" };
  }

  // 2군 -> 1군 등록 시 말소 후 10일 경과 여부 검사
  if (nextLevel === "1군" && !options.allowRecallBypass && player.recallDate) {
    const todayStr = formatYmd(getCurrentSeasonDate());
    if (todayStr < player.recallDate) {
      return {
        ok: false,
        reason: `1군 말소 후 10일이 지나지 않았습니다. 재등록 가능일: ${player.recallDate} (오늘: ${todayStr})`
      };
    }
  }

  if (nextLevel === "1군") {
    const firstLimit = getActiveFirstSquadLimit();
    const curFirstCount = team.roster.filter(p => p.id !== player.id && p.level === "1군").length;
    if (curFirstCount >= firstLimit) {
      return {
        ok: false,
        reason: `1군 등록 정원(${firstLimit}명)이 가득 찼습니다. 먼저 1군 선수를 말소해 주세요.`
      };
    }
    const fCheck = validateForeignQuota(team, player, "1군");
    if (!fCheck.ok) return fCheck;
  }

  return { ok: true, reason: "" };
}

function autoManageTeamEntries(team) {
  // ensureTeamRosterRulesState는 runSingleDayStep에서 이미 호출됨
  const firstLimit = getActiveFirstSquadLimit();
  const todayStr = formatYmd(getCurrentSeasonDate());

  team.roster.forEach(p => {
    if (p.isDevelopmental && p.level !== "군보류") {
      p.level = "2군";
      p.squad = "SECOND";
    }
  });

  let firstList = team.roster
    .filter(p => p.level === "1군")
    .sort((a, b) => getPlayerOvrMetrics(a).rawCurrentOvr - getPlayerOvrMetrics(b).rawCurrentOvr);

  while (firstList.length > firstLimit) {
    const demote = firstList.shift();
    demote.level = "2군";
    demote.squad = "SECOND";
    demote.recallDate = addDaysToYmd(todayStr, 10);
  }

  firstList = team.roster.filter(p => p.level === "1군");
  if (firstList.length < firstLimit) {
    const candidates = team.roster
      .filter(p => p.level !== "1군" && p.level !== "군보류" && !p.isDevelopmental && (!p.recallDate || p.recallDate <= todayStr))
      .sort((a, b) => getPlayerOvrMetrics(b).rawCurrentOvr - getPlayerOvrMetrics(a).rawCurrentOvr);

    for (const cand of candidates) {
      if (firstList.length >= firstLimit) break;
      const check = validateRosterLevelMove(team, cand, "1군", { allowRecallBypass: false });
      if (check.ok) {
        cand.level = "1군";
        cand.squad = "FIRST";
        firstList.push(cand);
      }
    }
  }

  ensureTeamLineup(team);
  if (!team.isUser) assignBullpenRoles(team, team.roster.filter(p => p.level === "1군" && isPitcherPos(p.pos)), false);
}
// 불펜 보직 자동 지정: 마무리·셋업·선발 로테이션을 뺀 불펜 중 가장 뛰어난 2~3명 → 필승조, 나머지 필승조 → 추격조
// (롱릴리프·원포인트·스윙맨으로 직접 정한 선수는 그대로) · force=false면 필승조가 이미 충분하면 건드리지 않음
function assignBullpenRoles(target, pitchers, force = true) {
  if (!target) return;
  if (!target.rpRoles || typeof target.rpRoles !== "object") target.rpRoles = {};
  const rot = new Set((target.rotation || []).filter(Boolean));
  const pen = pitchers.filter(p => !rot.has(p.id) && p.id !== target.closerId && p.id !== target.setupId && !p.injury);
  const want = pen.length >= 7 ? 3 : pen.length >= 3 ? 2 : Math.min(1, pen.length);
  const curWin = pen.filter(p => target.rpRoles[p.id] === "필승조");
  if (!force && curWin.length >= Math.min(2, want)) return;
  const fixed = p => ["롱릴리프", "원포인트", "스윙맨"].includes(target.rpRoles[p.id]);
  const best = pen.filter(p => !fixed(p)).sort((a, b) => pitcherOvr(b) - pitcherOvr(a)).slice(0, want);
  Object.keys(target.rpRoles).forEach(id => { if (target.rpRoles[id] === "필승조") target.rpRoles[id] = "추격조"; });
  best.forEach(p => { target.rpRoles[p.id] = "필승조"; });
}

/* ==================== 코칭스태프 & 2군 팀 & 세이브 마이그레이션 ==================== */

function createCoachRecord(role, usedNames, team, seedIdx) {
  const rec = createCoachRecordRaw(role, usedNames, team, seedIdx);
  if (isSalaryRuleStaff(rec)) applyCoachSalary(rec);
  rec.prefTask = ""; ensureCoachRatings(rec); normalizeStaffPrefTask(rec);
  return rec;
}
function createCoachRecordRaw(role, usedNames, team, seedIdx) {
  const isPitchCoach = role === "투수코치" || role === "배터리코치";
  const by = rand(1968, 1986);
  const birthRegion = team && team.homeRegion && seedIdx % 3 === 0
    ? team.homeRegion
    : REGIONS[rand(0, REGIONS.length - 1)];
  const highSchool = pickHighSchoolForRegion(birthRegion);
  const college = pickCollegeRandomly(seedIdx % 2 === 0);
  return {
    id: `s_${team.id}_${seedIdx}_${Math.random().toString(36).slice(2, 6)}`,
    role,
    number: pickAvailableNumberForStaffOrPlayer(team, 70 + seedIdx, null),
    name: generateUniqueName(usedNames),
    nickname: "",
    birthDate: `${by}-${String(rand(1, 12)).padStart(2, "0")}-${String(rand(1, 28)).padStart(2, "0")}`,
    birthRegion,
    highSchool,
    college,
    nationality: "대한민국",
    heightCm: rand(174, 190),
    weightKg: rand(75, 96),
    prefTask: isPitchCoach ? "투수 운영·구위 개발" : "타격 메커니즘·작전",
    startYear: rand(2005, 2024),
    coachYears: rand(1, 8),
    leadership: sampleNormal(62, 12, 30, 99),
    intelligence: sampleNormal(62, 12, 30, 99),
    salaryWon: rand(55, 160) * 1000000,
    contractYears: rand(1, 3),
    autoExtend: true,
    skill: sampleNormal(60, 11, 20, 99)
  };
}

// 코치 세부 능력 (20~80): 운영(신인/베테랑/선수단) · 지도(타격/투구/수비) · 트레이너(부상 회복/피로 회복)
const COACH_RATING_KEYS = [
  ["rookies", "신인 관리"], ["vets", "베테랑 관리"], ["players", "선수단 관리"],
  ["hit", "타격 지도"], ["pitch", "투구 지도"], ["field", "수비 지도"],
  ["scoutPro", "프로 스카우팅"], ["scoutAma", "아마추어 스카우팅"], ["scoutIntl", "해외 스카우팅"],
  ["heal", "부상 회복"], ["recover", "피로 회복"], ["front", "프런트 운영"]
];
const COACH_RATING_GROUPS = [
  ["운영 능력", ["rookies", "vets", "players"]],
  ["지도 능력", ["hit", "pitch", "field"]],
  ["스카우트 능력", ["scoutPro", "scoutAma", "scoutIntl"]],
  ["트레이너 능력", ["heal", "recover"]],
  ["단장 능력", ["front"]]
];
const COACH_ROLE_FOCUS = {
  "감독": ["rookies", "vets", "players"], "수석코치": ["players", "vets"], "야수 총괄 코치": ["hit", "field", "players"], "투수코치": ["pitch"], "배터리코치": ["pitch", "field"],
  "타격코치": ["hit"], "작전코치": ["hit", "players"], "1루 주루코치": ["field"], "3루 주루코치": ["field", "players"], "수비코치": ["field"], "외야 수비코치": ["field"],
  "불펜코치": ["pitch", "recover"], "투수 보조 코치": ["pitch", "rookies"], "타격 보조 코치": ["hit", "rookies"], "인스트럭터": ["rookies", "hit", "pitch"],
  "재활코치": ["heal", "recover"], "멘탈코치": ["players", "rookies"], "전력분석코치": ["hit", "pitch", "scoutPro"], "QC코치": ["hit", "pitch", "field"],
  "트레이너": ["heal", "recover"], "스카우터": ["scoutPro", "scoutAma", "scoutIntl"], "단장": ["front", "players", "scoutPro"]
};
function ensureCoachRatings(s) {
  if (s.ratings && typeof s.ratings.hit === "number" && typeof s.ratings.scoutPro === "number") return s.ratings;
  const base = toScale20To80(s.skill || 55);
  const focus = COACH_ROLE_FOCUS[s.role] || [];
  const r = {};
  COACH_RATING_KEYS.forEach(([k]) => {
    const v = focus.includes(k) ? base + rand(0, 8) : base - rand(8, 18);
    r[k] = Math.max(20, Math.min(80, Math.round(v / 5) * 5));
  });
  s.ratings = { ...r, ...(s.ratings || {}) };
  return s.ratings;
}
// 진로: 능력치로 직종을 고르고 그에 맞는 보직을 정함 (코치 → 트레이너, 스카우터 → 코치 등 전환 가능)
function occupationScores(r) {
  const avg = ks => ks.reduce((a, k) => a + (r[k] || 40), 0) / ks.length;
  return { "감독": avg(["rookies", "vets", "players"]), "코치": Math.max(r.hit, r.pitch, r.field), "스카우터": avg(["scoutPro", "scoutAma", "scoutIntl"]), "트레이너": avg(["heal", "recover"]), "단장": (r.front * 2 + r.players + r.scoutPro) / 4 };
}
function chooseCareerRole(s) {
  const r = ensureCoachRatings(s);
  const sc = occupationScores(r);
  const cur = staffOccupation(s.role);
  // 지금 직종에 약간 가산 + 무작위 → 대체로 하던 일을 이어가되 능력에 따라 바꾸기도 함
  const pick = Object.entries(sc).map(([k, v]) => [k, v + (k === cur ? 4 : 0) + rand(0, 8) - (k === "단장" || k === "감독" ? ((s.coachYears || 0) < 3 ? 10 : 3) : 0)]).sort((a, b) => b[1] - a[1])[0][0];
  if (pick === "단장") return "단장";
  if (pick === "감독") return "감독";
  if (pick === "스카우터") return "스카우터";
  if (pick === "트레이너") return Math.random() < 0.5 ? "트레이너" : "재활코치";
  if (s.specialtyRole && Math.random() < 0.65) return s.specialtyRole; // 선수 시절 전문 분야
  if (staffOccupation(s.role) === "코치" && Math.random() < 0.6) return s.role;
  return r.pitch >= r.hit && r.pitch >= r.field ? (Math.random() < 0.55 ? "투수코치" : Math.random() < 0.4 ? "배터리코치" : Math.random() < 0.5 ? "불펜코치" : "투수 보조 코치") : r.hit >= r.field ? (Math.random() < 0.55 ? "타격코치" : Math.random() < 0.5 ? "작전코치" : "타격 보조 코치") : (Math.random() < 0.5 ? "수비코치" : Math.random() < 0.5 ? "1루 주루코치" : "3루 주루코치");
}
// ===== 스카우터: 구단당 1명 · 등번호 없음 · 코치 명단에서 제외 (team.scouter) =====
const SCOUT_BUDGET_MIN = 50000000, SCOUT_BUDGET_MAX = 500000000, SCOUT_BUDGET_STEP = 50000000, SCOUT_BUDGET_DEFAULT = 300000000;
const SCOUT_AREAS = [["scoutAma", "아마추어"], ["scoutPro", "프로"], ["scoutIntl", "해외"]];
const SCOUT_STYLES = {
  "아마추어 발굴형": { b: { scoutAma: 8, scoutPro: -3, scoutIntl: -3 }, desc: "신인 드래프트·육성 테스트 선수를 정확히 봐요" },
  "프로 분석형": { b: { scoutPro: 8, scoutAma: -3, scoutIntl: -3 }, desc: "트레이드 판단이 정확해요" },
  "해외 네트워크형": { b: { scoutIntl: 8, scoutAma: -3, scoutPro: -3 }, desc: "외국인 대체 선수 후보 수준이 올라가요" },
  "균형형": { b: { scoutAma: 3, scoutPro: 3, scoutIntl: 3 }, desc: "모든 분야를 고르게 봐요" },
  "발로 뛰는 형": { b: {}, budgetMul: 1.6, desc: "스카우트 비용 효과가 1.6배예요" }
};
function scoutAvg(s) { const r = ensureCoachRatings(s); return (r.scoutAma + r.scoutPro + r.scoutIntl) / 3; }
function pickScoutStyle(s) {
  const r = ensureCoachRatings(s);
  if (Math.random() < 0.3) return Math.random() < 0.5 ? "균형형" : "발로 뛰는 형";
  const top = SCOUT_AREAS.map(([k]) => k).sort((a, b) => r[b] - r[a])[0];
  return top === "scoutAma" ? "아마추어 발굴형" : top === "scoutPro" ? "프로 분석형" : "해외 네트워크형";
}
function ensureScoutStyle(s) { if (!SCOUT_STYLES[s.scoutStyle]) s.scoutStyle = pickScoutStyle(s); return s.scoutStyle; }
function clampScoutBudget(v) { return Math.max(SCOUT_BUDGET_MIN, Math.min(SCOUT_BUDGET_MAX, Math.round((Number(v) || SCOUT_BUDGET_MIN) / SCOUT_BUDGET_STEP) * SCOUT_BUDGET_STEP)); }
// 비용 효과: 비용이 많을수록, 스카우터 능력이 좋을수록 추가로 발휘 (5천만 → 0, 5억 → 능력 40이면 +4 · 80이면 +14)
function scoutBudgetBonus(team) {
  const sc = team && team.scouter;
  if (!sc) return 0;
  const ratio = (clampScoutBudget(team.scoutBudgetWon) - SCOUT_BUDGET_MIN) / (SCOUT_BUDGET_MAX - SCOUT_BUDGET_MIN);
  const cap = 4 + Math.max(0, scoutAvg(sc) - 40) / 4;
  const mul = (SCOUT_STYLES[ensureScoutStyle(sc)] || {}).budgetMul || 1;
  return Math.round(ratio * cap * mul * 10) / 10;
}
function scoutEff(team, area) {
  const sc = team && team.scouter;
  if (!sc) return 25;
  const r = ensureCoachRatings(sc);
  const st = SCOUT_STYLES[ensureScoutStyle(sc)] || { b: {} };
  return Math.max(20, Math.min(80, Math.round((r[area] || 40) + (st.b[area] || 0) + scoutBudgetBonus(team))));
}
// 팀 스카우트 등급(20~99): 신인·육성 테스트 표시 오차에 쓰임 = 아마추어 스카우팅 최종값 기준
function refreshScoutRating(team) {
  team.scoutRating = Math.max(20, Math.min(99, Math.round(30 + (scoutEff(team, "scoutAma") - 20) * 69 / 60)));
  return team.scoutRating;
}
function setupScouter(team, s) {
  s.role = "스카우터"; setSubs(s, []); s.interim = false; s.number = null;
  ensureCoachRatings(s); ensureScoutStyle(s);
  if (!s.contractYears) s.contractYears = rand(1, 3);
  team.scouter = s;
  team.scouterVacant = false;
}
function ensureTeamScouter(team) {
  if (!team) return;
  if (typeof team.scoutBudgetWon !== "number" || team.scoutBudgetV !== 1) { team.scoutBudgetWon = SCOUT_BUDGET_DEFAULT; team.scoutBudgetV = 1; } // 기본 3억
  team.scoutBudgetWon = clampScoutBudget(team.scoutBudgetWon);
  const st = getSecondTeamForFirstTeam(team);
  const found = [];
  [team, st].forEach(o => {
    if (!o || !Array.isArray(o.staffList)) return;
    o.staffList.filter(x => x.role === "스카우터").forEach(x => found.push(x));
    o.staffList = o.staffList.filter(x => x.role !== "스카우터");
    o.staffList.forEach(x => { if (subsOf(x).includes("스카우터")) setSubs(x, subsOf(x).filter(r => r !== "스카우터")); });
    if (Array.isArray(o.vacantRoles)) o.vacantRoles = o.vacantRoles.filter(r => r !== "스카우터");
  });
  if (!team.scouter && found.length) setupScouter(team, found.slice().sort((a, b) => scoutAvg(b) - scoutAvg(a))[0]);
  found.filter(x => x !== team.scouter).forEach(x => {
    if (!Array.isArray(state.coachFA)) state.coachFA = [];
    x.number = null;
    state.coachFA.push({ staff: x, askWon: coachAskWon(x), fromTeam: team.name, since: state.seasonYear, reason: "스카우터 정리" });
  });
  if (!team.scouter && !team.scouterVacant) {
    const s = createCoachRecord("스카우터", new Set(), team, rand(0, 99));
    setupScouter(team, s);
  }
  if (team.scouter) { team.scouter.number = null; team.scouter.role = "스카우터"; ensureScoutStyle(team.scouter); }
  refreshScoutRating(team);
}
function ensureAllScouters() { if (state && Array.isArray(state.teams)) state.teams.forEach(ensureTeamScouter); }
function scouterToMarket(team, reason) {
  const s = team.scouter;
  if (!s) return null;
  team.scouter = null;
  s.prevRole = "스카우터";
  s.number = null;
  if (!Array.isArray(state.coachFA)) state.coachFA = [];
  state.coachFA.push({ staff: s, askWon: coachAskWon(s), fromTeam: team.name, since: state.seasonYear, reason });
  if (team.isUser) team.scouterVacant = true;
  return s;
}
// 시즌 종료: 계약 1년 차감 → 만료 시 유저는 자동 재계약(끄면 시장으로), AI는 70% 재계약
function handleScouterSeasonEnd(team) {
  const s = team.scouter;
  if (!s) return;
  s.coachYears = (s.coachYears || 0) + 1;
  if ((s.contractYears || 1) > 1) { s.contractYears -= 1; return; }
  const keep = team.isUser ? s.autoExtend !== false : Math.random() < 0.7;
  if (keep) {
    s.contractYears = team.isUser ? 1 : rand(1, 3);
    applyCoachSalary(s);
    return;
  }
  scouterToMarket(team, "계약 만료");
  if (team.isUser) { pushLeagueNews("코치", { 팀: team.name, 선수: `스카우터 ${s.name} 계약 만료`, 금액: "" }); return; }
  const pool = state.coachFA || [];
  const x = pool.filter(y => y.staff !== s && staffOccupation(y.staff.role) !== "단장").sort((a, b) => scoutAvg(b.staff) - scoutAvg(a.staff))[0];
  if (x) { pool.splice(pool.indexOf(x), 1); x.staff.salaryWon = x.askWon; x.staff.contractYears = rand(1, 3); setupScouter(team, x.staff); }
}
// 선수 시절 포지션·능력치·특성 → 코치 능력치 (20~80)
function retiredPlayerCoachRatings(p) {
  const v = k => (typeof p[k] === "number" ? p[k] : 50);
  const avg = (...ks) => ks.reduce((a, k) => a + v(k), 0) / ks.length;
  const sc = x => Math.max(20, Math.min(80, Math.round(toScale20To80(x) / 5) * 5));
  const jit = () => rand(-7, 7);
  const pos = p.pos;
  const pitcher = isPitcherPos(pos);
  const seasons = p.careerSeasons || 0;
  const awards = (p.awards || []).length;
  const loyal = typeof p.loyalty === "number" ? p.loyalty : 50;
  // 경력·수상·팀 충성도 → 리더십 계열
  const veteranBonus = Math.min(18, seasons * 1.2) + Math.min(10, awards * 2);
  const clubBonus = (loyal - 50) * 0.2;
  // 포지션별 시야: 포수·유격수·2루수는 운영/수비, 중견수는 수비, 1루·지명·코너 외야는 타격 위주
  const posHit = { "1B": 10, "DH": 12, "LF": 6, "RF": 6, "3B": 4, "CF": 0, "2B": 0, "SS": -2, "C": -2 }[pos] || 0;
  const posField = { "C": 10, "SS": 12, "2B": 8, "CF": 8, "3B": 4, "RF": 2, "LF": 0, "1B": -4, "DH": -10 }[pos] || 0;
  const posRun = { "C": 8, "SS": 6, "2B": 4, "CF": 2 }[pos] || 0; // 그라운드 리더
  const r = {
    hit: pitcher ? 34 + jit() : avg("contact", "eye", "gap", "power", "avoidK") + posHit + jit(),
    pitch: pitcher ? avg("control", "movement", "stuff") + (pos === "SP" ? 4 : 0) + jit()
      : pos === "C" ? 48 + (v("catcherAbility") - 50) * 0.5 + jit() : 30 + jit(),
    field: pitcher ? 36 + (v("hold") - 50) * 0.3 + jit()
      : (pos === "C" ? avg("catcherAbility", "arm", "glove") : avg("glove", "range", "arm")) + posField + jit(),
    rookies: 46 + (loyal - 50) * 0.15 + (pitcher ? 0 : posRun * 0.5) + jit(),
    vets: 42 + veteranBonus + jit(),
    players: 44 + veteranBonus * 0.6 + clubBonus + posRun + jit(),
    scoutPro: 40 + (pitcher ? (v("control") - 50) * 0.3 : (v("eye") - 50) * 0.4) + (pos === "C" ? 8 : 0) + jit(),
    scoutAma: 42 + (v("potential") - 50) * 0.2 + jit(),
    scoutIntl: 34 + (p.isForeign ? 20 : 0) + jit(),
    heal: 36 + (100 - v("durability") - 50) * 0.25 + jit(), // 부상을 많이 겪어 본 선수일수록 재활에 밝음
    recover: 38 + (pitcher ? (v("recovery") - 50) * 0.3 + (pos !== "SP" ? 4 : 0) : (v("durability") - 50) * 0.2) + jit(),
    front: 32 + Math.min(12, awards * 2) + clubBonus * 0.5 + jit()
  };
  // 발 빠른 선수 → 주루·작전 감각은 선수단 관리에 소폭, 주루코치 진로 가중
  if (!pitcher && avg("speed", "steal", "baserun") >= 65) r.rookies += 3;
  Object.keys(r).forEach(k => { r[k] = sc(r[k]); });
  return r;
}
function retiredPlayerSpecialty(p) {
  const pos = p.pos;
  if (pos === "C") return "배터리코치";
  if (isPitcherPos(pos)) return "투수코치";
  const run = ["speed", "steal", "baserun"].reduce((a, k) => a + (p[k] || 50), 0) / 3;
  if (run >= 65) return Math.random() < 0.5 ? "1루 주루코치" : "3루 주루코치";
  const field = ((p.glove || 50) + (p.range || 50)) / 2;
  const hit = ((p.contact || 50) + (p.power || 50) + (p.eye || 50)) / 3;
  if (["SS", "2B", "CF"].includes(pos) && field >= hit) return pos === "CF" ? "외야 수비코치" : "수비코치";
  if ((p.eye || 50) >= 65 && (p.contact || 50) < 60) return "작전코치";
  return "타격코치";
}
/* ---------- 선수·코치 고유 코드 (선수 P00001 · 코치 C00001) ---------- */
// 한 번 붙은 코드는 바뀌지 않음. 은퇴한 선수의 선수 코드는 은퇴 기록에 남고, 지도자가 되면 코치 코드를 새로 받음
const PERSON_CODE_RE = /^[PC]\d{5,}$/;
function nextPersonCode(kind) {
  const seq = state.codeSeq || (state.codeSeq = { P: 0, C: 0 });
  seq[kind] = (seq[kind] || 0) + 1;
  return kind + String(seq[kind]).padStart(5, "0");
}
function codeListPeople() {
  const players = [], staff = [], retired = [];
  (state.teams || []).forEach(t => { players.push(...(t.roster || [])); staff.push(...(t.staffList || [])); if (t.scouter) staff.push(t.scouter); });
  (state.secondTeams || []).forEach(t => staff.push(...(t.staffList || [])));
  ["freeAgents", "freeAgentPool", "waivers"].forEach(k => (state[k] || []).forEach(e => e && e.player && players.push(e.player)));
  (state.rookiePool || []).forEach(x => x && players.push(x.player || x));
  (state.coachFA || []).forEach(e => e && e.staff && staff.push(e.staff));
  (state.managerPool || []).forEach(x => x && staff.push(x));
  (state.retiredPlayers || []).forEach(x => x && retired.push(x));
  return { players, staff, retired };
}
// 코드가 없거나 겹치면 새로 붙임 (불러오기·하루 진행·화면 그리기 때 확인, 이미 있으면 그대로)
function ensureAllPersonCodes() {
  if (!state || !Array.isArray(state.teams)) return;
  const { players, staff, retired } = codeListPeople();
  const seq = state.codeSeq || (state.codeSeq = { P: 0, C: 0 });
  const num = c => parseInt(String(c).slice(1), 10) || 0;
  [...players, ...retired].forEach(o => { if (o.personCode && o.personCode[0] === "P") seq.P = Math.max(seq.P || 0, num(o.personCode)); if (o.playerCode) seq.P = Math.max(seq.P || 0, num(o.playerCode)); });
  staff.forEach(o => { if (o.personCode && o.personCode[0] === "C") seq.C = Math.max(seq.C || 0, num(o.personCode)); if (o.playerCode) seq.P = Math.max(seq.P || 0, num(o.playerCode)); });
  const fix = (list, kind) => {
    const seen = new Map();
    list.forEach(o => {
      if (!o || typeof o !== "object") return;
      const c = o.personCode;
      const bad = !c || !PERSON_CODE_RE.test(c) || c[0] !== kind || (seen.has(c) && seen.get(c) !== o);
      if (bad) o.personCode = nextPersonCode(kind);
      seen.set(o.personCode, o);
    });
  };
  fix(players, "P"); fix(staff, "C");
  // 은퇴 기록: 원래 선수 코드를 그대로 (예전 세이브는 새로 붙임)
  retired.forEach(r => { if (!r.personCode || r.personCode[0] !== "P") r.personCode = nextPersonCode("P"); });
}
const rowCodeIs = (row, o) => !!o.personCode && String((row && row["코드"]) || "").trim().toUpperCase() === o.personCode;
// 엑셀에서 새로 만드는 사람: 파일의 코드가 형식에 맞고 아직 아무도 안 쓰면 그대로 사용
function takeRowPersonCode(o, row, kind) {
  const c = String((row && row["코드"]) || "").trim().toUpperCase();
  if (!PERSON_CODE_RE.test(c) || c[0] !== kind || !state || !Array.isArray(state.teams)) return;
  const { players, staff } = codeListPeople();
  if ((kind === "P" ? players : staff).some(x => x !== o && x.personCode === c)) return;
  o.personCode = c;
  const seq = state.codeSeq || (state.codeSeq = { P: 0, C: 0 });
  seq[kind] = Math.max(seq[kind] || 0, parseInt(c.slice(1), 10) || 0);
}
// 코드는 내부 관리용: 화면에는 표시하지 않음 (엑셀 '코드' 칸에서만 확인)
const personCodeHtml = () => "";
function findPersonByCode(code) {
  const c = String(code || "").trim().toUpperCase();
  if (!PERSON_CODE_RE.test(c)) return null;
  for (const t of state.teams || []) {
    const i = (t.roster || []).findIndex(p => p.personCode === c);
    if (i >= 0) return { kind: "player", team: t, idx: i };
  }
  return null;
}
// 은퇴 순간의 선수 기록을 코치에게 남김 (코치 페이지 '현역 기록' 탭)
function snapshotPlayerRecord(p, teamName) {
  const team = (state.teams || []).find(t => t.name === teamName) || null;
  let rows = [];
  try { rows = seasonHistoryRows(p, team); } catch (e) { rows = []; }
  rows = rows.filter(r => r.label === "통산" || (r.s && (r.s.g || r.s.ab || r.s.ipOuts))).map(r => ({ ...r, label: String(r.label).replace("*", "") }));
  return { code: p.personCode || "", pos: p.pos, team: teamName, seasons: p.careerSeasons || 0, rows, awards: (p.awards || []).slice(0, 40), careerLog: (p.careerLog || []).slice(0, 60) };
}

// 은퇴 선수 → 지도자: 선수 시절 능력으로 코치 능력치를 만들고 진로를 정해 코치 시장에 나옴
function createCoachFromRetiredPlayer(p, teamName) {
  const r = retiredPlayerCoachRatings(p);
  const specialty = retiredPlayerSpecialty(p);
  const best = Math.max(...Object.values(r));
  const c = {
    id: `s_ret_${p.id}`, role: specialty, number: p.number, name: p.name, nickname: p.nickname || "",
    birthDate: p.birthDate, birthRegion: p.birthRegion, highSchool: p.highSchool, college: p.college, nationality: p.nationality || "대한민국",
    heightCm: p.heightCm, weightKg: p.weightKg, prefTask: "", startYear: state.seasonYear, coachYears: 0,
    leadership: sampleNormal(58, 12, 30, 99), intelligence: sampleNormal(58, 12, 30, 99),
    salaryWon: rand(45, 80) * 1000000, contractYears: 1, autoExtend: true,
    skill: Math.round(20 + (best - 20) * 79 / 60), ratings: r,
    formerPlayer: { pos: p.pos, team: teamName, seasons: p.careerSeasons || 0, awards: (p.awards || []).length }, specialtyRole: specialty, history: [],
    playerCode: p.personCode || "", playerRecord: snapshotPlayerRecord(p, teamName)
  };
  c.personCode = nextPersonCode("C");
  c.role = chooseCareerRole(c);
  if (!Array.isArray(state.coachFA)) state.coachFA = [];
  state.coachFA.push({ staff: c, askWon: c.salaryWon, fromTeam: `${teamName} (은퇴 선수)`, since: state.seasonYear, reason: "은퇴 후 지도자" });
}
function coachGrade(v) {
  return v >= 70 ? ["최상", "r-elite"] : v >= 60 ? ["우수", "r-good"] : v >= 50 ? ["좋음", "r-avg"] : v >= 40 ? ["보통", "r-low"] : ["미흡", "r-bad"];
}
function ensureTeamStaff(team, usedNames = new Set()) {
  if (!Array.isArray(team.staffList)) team.staffList = [];
  resolveSubRoleConflicts(team, team, false);
  const vacant = new Set(team.vacantRoles || []);
  FIRST_CORE_ROLES.forEach((role, idx) => {
    if (vacant.has(role)) return; // 유저 구단 공석은 직접 영입할 때까지 비워 둠
    if (!team.staffList.some(s => hasRoleOrSub(s, role))) {
      team.staffList.push(createCoachRecord(role, usedNames, team, idx));
    }
  });
  team.staffList.forEach((s, idx) => {
    if (!s.infoFromFile) {
      if (!REGIONS.includes(s.birthRegion) && s.birthRegion !== "-") s.birthRegion = team.homeRegion || "서울";
      if (!s.highSchool) s.highSchool = pickHighSchoolForRegion(s.birthRegion);
    }
    ensureBirthPlace(s);
    if (s.college === undefined) s.college = pickCollegeRandomly(idx % 2 === 0);
    if (typeof s.coachYears !== "number") s.coachYears = rand(1, 6);
    if (typeof s.leadership !== "number") s.leadership = 60;
    if (typeof s.intelligence !== "number") s.intelligence = 60;
    ensureCoachRatings(s);
  });
  if (!team.isUser && state && state.staffRulesV === 1) trimFirstStaffToCap(team);
  syncGmSlot(team, usedNames);
}
// 단장 자리: AI 구단만 (유저 구단의 단장은 유저 본인)
function syncGmSlot(team, usedNames = new Set()) {
  if (!Array.isArray(team.staffList)) return;
  const gm = team.staffList.find(s => s.role === GM_ROLE);
  if (team.isUser && gm) team.staffList = team.staffList.filter(s => s !== gm);
  if (!team.isUser && !gm && !(team.vacantRoles || []).includes(GM_ROLE)) {
    const g = createCoachRecord(GM_ROLE, usedNames, team, 60);
    g.salaryWon = rand(150, 300) * 1000000;
    g.number = 0;
    ensureCoachRatings(g);
    team.staffList.unshift(g);
  }
}

function ensureSecondTeamStaff(secondTeam, parentTeam, usedNames = new Set()) {
  if (!Array.isArray(secondTeam.staffList)) secondTeam.staffList = [];
  resolveSubRoleConflicts(secondTeam, parentTeam || null, true);
  const vacant2 = new Set(secondTeam.vacantRoles || []);
  const roles2 = parentTeam && !parentTeam.isUser ? SECOND_AI_ROLES : SECOND_REQUIRED_COACH_ROLES;
  roles2.forEach((reqRole, idx) => {
    if (vacant2.has(reqRole)) return;
    if (secondTeam.staffList.length >= SECOND_SLOT_MAX) return;
    const exists = secondTeam.staffList.some(s => hasRoleOrSub(s, reqRole));
    if (!exists) {
      const dummyTeam = parentTeam || { id: 0, roster: [], staffList: secondTeam.staffList, retiredNumbers: [] };
      const rec = createCoachRecord(reqRole, usedNames, dummyTeam, 100 + idx);
      secondTeam.staffList.push(rec);
    }
  });
  secondTeam.staffList.forEach(s => ensureCoachRatings(s));
}

function createDefaultSecondTeam(firstTeam, index, usedNames = new Set()) {
  const secondCode = formatTeamCode(11 + index);
  const st = {
    code: secondCode,
    firstTeamCode: firstTeam.code || formatTeamCode(1 + index),
    name: `${firstTeam.name} 2군`,
    w: 0,
    l: 0,
    rotationSize: 5,
    rotationIdx: 0,
    rotation: [null, null, null, null, null, null],
    closerId: "",
    setupId: "",
    rpRoles: {},
    lineups: {
      RHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" })),
      LHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" }))
    },
    staffList: []
  };
  ensureSecondTeamStaff(st, firstTeam, usedNames);
  return st;
}

function ensureRulesShape(rawRules) {
  const r = rawRules && typeof rawRules === "object" ? rawRules : {};
  return {
    capUpperWon: typeof r.capUpperWon === "number" ? r.capUpperWon : DEFAULT_RULES.capUpperWon,
    capLowerWon: typeof r.capLowerWon === "number" ? r.capLowerWon : DEFAULT_RULES.capLowerWon,
    capPenaltyPct: typeof r.capPenaltyPct === "number" ? r.capPenaltyPct : DEFAULT_RULES.capPenaltyPct,
    expectDropPct: typeof r.expectDropPct === "number" ? r.expectDropPct : DEFAULT_RULES.expectDropPct,
    fireThresholdPct: typeof r.fireThresholdPct === "number" ? r.fireThresholdPct : DEFAULT_RULES.fireThresholdPct,
    firstDraftEnabled: Boolean(r.firstDraftEnabled)
  };
}

function ensureOfficeSlots(rawSlots) {
  if (!Array.isArray(rawSlots) || rawSlots.length === 0) return DEFAULT_OFFICE_SLOTS.map(x => ({ ...x }));
  const map = new Map(rawSlots.map(s => [s.id, Boolean(s.enabled)]));
  return DEFAULT_OFFICE_SLOTS.map(def => ({
    ...def,
    enabled: map.has(def.id) ? map.get(def.id) : def.enabled
  }));
}

function createEmptyStats() {
  return { g: 0, ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, so: 0, sb: 0, ipOuts: 0, er: 0, w: 0, l: 0, sv: 0, hld: 0, k: 0, gs: 0, ha: 0, hra: 0, bba: 0, gsb: 0, r: 0, d2: 0, d3: 0, cs: 0, fg: 0, fo: 0, po: 0, fa: 0, fe: 0, fdp: 0, sba: 0, csa: 0 };
}

function getTeamPayrollWon(team) {
  return (team.roster || [])
    .filter(p => p.level !== "군보류")
    .reduce((sum, p) => sum + Math.max(MIN_SALARY_WON, parseInt(p.salaryWon, 10) || MIN_SALARY_WON), 0);
}

// 샐러리캡 계산용 연봉: 상위 40명 (외국인·아시아쿼터·신인·군보류 제외)
const CAP_TOP_N = 40;
function isCapExemptPlayer(p) {
  return p.isForeign || p.asiaQuota || p.level === "군보류" || (p.startYear || 0) >= (state ? state.seasonYear : 9999);
}
// 프랜차이즈 선수 예외 (2027시즌~): 같은 구단 7시즌 이상 국내 선수 1명, 연봉 50%만 반영
const FRANCHISE_RULE_YEAR = 2027;
const FRANCHISE_MIN_SEASONS = 7;
const FRANCHISE_MOVE_IN_RE = /FA 계약|트레이드|이적|자유계약|2차 드래프트|보상선수|영입|웨이버 클레임|클레임/;
const FRANCHISE_STAY_RE = /잔류|재계약|비FA|정식 선수 전환|입대|전역|방출|공시/;
function franchiseSeasons(p, team) {
  const name = careerTeamName(team);
  const log = ensureCareerLog(p, team);
  let k = -1;
  log.forEach((e, i) => { if (e.team && e.team !== name) k = i; });
  const join = log.slice(k + 1).find(e => e.team === name);
  let since = k < 0 ? Math.min(p.startYear || state.seasonYear, join ? join.y : 9999) : (join ? join.y : state.seasonYear);
  // 이 팀으로 '옮겨 온' 기록(FA 이적·트레이드·자유계약·2차 드래프트·보상선수 등)이 있으면 그해부터만 셈
  // (예전 팀 이름이 비어 있는 기록이어도 FA 이적 선수가 프랜차이즈가 되지 않게)
  const moveIn = log.filter(e => e.team === name && FRANCHISE_MOVE_IN_RE.test(e.text || "") && !FRANCHISE_STAY_RE.test(e.text || ""));
  if (moveIn.length) since = Math.max(since, Math.max(...moveIn.map(e => e.y || 0)));
  return Math.max(0, state.seasonYear - since + 1);
}
function franchiseEligible(p, team) {
  if (p && p.franchiseBlock) return false;
  return !!p && !p.isForeign && !p.asiaQuota && !p.isDevelopmental && franchiseSeasons(p, team) >= FRANCHISE_MIN_SEASONS;
}
function franchisePlayerOf(team) {
  if (!team || (state.seasonYear || 0) < FRANCHISE_RULE_YEAR) return null;
  const roster = team.roster || [];
  const set = roster.find(p => String(p.id) === String(team.franchisePlayerId));
  if (set && !set.franchiseBlock && (franchiseEligible(set, team) || set.franchiseForce) && !isCapExemptPlayer(set)) return set;
  if (team.isUser && team.franchisePlayerId === "NONE") return null;
  return roster.filter(p => !isCapExemptPlayer(p) && franchiseEligible(p, team))
    .sort((a, b) => capAmountWon(b) - capAmountWon(a))[0] || null; // 자동: 캡 반영 금액 최고 대상자
}
function franchiseIdCached(team) {
  if (!team || !team.roster || (state.seasonYear || 0) < FRANCHISE_RULE_YEAR) return null;
  const k = `fr3|${state.seasonYear}|${calDay()}|${team.franchisePlayerId}|${team.roster.length}`; // 판정 규칙이 바뀌면 접두어를 바꿔 저장된 캐시를 무효화
  if (team._frKey !== k) { const fr = franchisePlayerOf(team); team._frKey = k; team._frId = fr ? fr.id : null; }
  return team._frId;
}
function franchiseMarkHtml(p, team) {
  const id = franchiseIdCached(team);
  return id != null && p && p.id === id ? ` <span class="fr-mark" title="프랜차이즈 선수" aria-label="프랜차이즈 선수">★</span>` : "";
}
function setFranchisePlayer(id) {
  const team = getUserTeam();
  if (!team) return;
  team.franchisePlayerId = id || null;
  team._frKey = null;
  saveNow();
  renderAll();
}
// 실제 규정: 상한 2026~2028 매년 5% 상승, 하한은 2027년 도입 후 매년 5% 상승
const CAP_BASE_YEAR = 2026, CAP_UPPER_BASE = 14397230000, CAP_LOWER_START = 2027, CAP_LOWER_BASE = 6065380000, CAP_RISE_LAST = 2028;
function scheduledCapUpper(y) { return Math.round(CAP_UPPER_BASE * Math.pow(1.05, Math.max(0, Math.min(y, CAP_RISE_LAST) - CAP_BASE_YEAR)) / 10000) * 10000; }
function scheduledCapLower(y) { return Math.round(CAP_LOWER_BASE * Math.pow(1.05, Math.max(0, Math.min(y, CAP_RISE_LAST) - CAP_LOWER_START)) / 10000) * 10000; }
function capLowerActive(y) { return (y ?? (state ? state.seasonYear : 2026)) >= CAP_LOWER_START; }
function effCapLower(rules, y) { return capLowerActive(y) ? rules.capLowerWon : 0; }
// 새 시즌: 기본값을 쓰는 중이면 그 해 규정 금액으로 (직접 바꾼 값은 그대로)
function applyCapScheduleForYear(prev, next) {
  const r = state.rules;
  if (!r) return;
  if (r.capUpperWon === scheduledCapUpper(prev)) r.capUpperWon = scheduledCapUpper(next);
  if (r.capLowerWon === scheduledCapLower(prev)) r.capLowerWon = scheduledCapLower(next);
}
// 캡 반영 금액 = 연봉 + 계약금(계약 연수로 나눈 연평균) + 이번 시즌 달성한 옵션
function capBonusPerYearWon(p) {
  const c = p.contract || {};
  if (!c.bonus) return 0;
  const done = c.elapsed != null ? c.elapsed : Math.max(0, (state.seasonYear || 2026) - (c.signedYear || state.seasonYear || 2026));
  return Math.round(c.bonus / Math.max(1, (c.years || 1) + done));
}
function capOptionWon(p) {
  const c = p.contract || {}, st = p.stats || {};
  let v = 0;
  if (c.incentiveWon && contractConditionMet(p, st)) v += c.incentiveWon;
  (c.incentives || []).forEach(x => { if (incentiveMet(x, p, st, state.seasonYear)) v += x.amountWon || 0; });
  return v;
}
function capAmountWon(p) {
  return Math.max(MIN_SALARY_WON, parseInt(p.salaryWon, 10) || MIN_SALARY_WON) + capBonusPerYearWon(p) + capOptionWon(p);
}
function getCapPayrollWon(team) {
  const fr = franchisePlayerOf(team);
  return (team.roster || [])
    .filter(p => !isCapExemptPlayer(p))
    .map(p => { const v = capAmountWon(p); return p === fr ? Math.round(v / 2) : v; })
    .sort((a, b) => b - a)
    .slice(0, CAP_TOP_N)
    .reduce((a, v) => a + v, 0);
}

function getSalaryCapViolationWon(team) {
  const payrollWon = getCapPayrollWon(team);
  const rules = ensureRulesShape(state.rules);
  if (payrollWon > rules.capUpperWon) return { type: "UPPER", amountWon: payrollWon - rules.capUpperWon, payrollWon };
  if (capLowerActive() && payrollWon < rules.capLowerWon) return { type: "LOWER", amountWon: rules.capLowerWon - payrollWon, payrollWon };
  return { type: "NONE", amountWon: 0, payrollWon };
}

function ensureTeamCapFields(team) {
  if (typeof team.capConsecutiveViolations !== "number") team.capConsecutiveViolations = 0;
  if (typeof team.nextSeasonBudgetPenaltyWon !== "number") team.nextSeasonBudgetPenaltyWon = 0;
  if (typeof team.draftRound1LastPickPenalty !== "boolean") team.draftRound1LastPickPenalty = false;
  if (typeof team.capPenaltyDeductedWon !== "number") team.capPenaltyDeductedWon = 0;
  if (typeof team.capViolationApplied !== "boolean") team.capViolationApplied = false;
  if (typeof team.boardExpectation !== "number") team.boardExpectation = 100;
}

// 예전 세이브 영구결번 조정 (단계별 한 번씩 · 이후 에디터에서 바꾸면 그대로 둠)
//  1단계: 대전(5)·대구(6) 21번 추가 · 2단계: 서울 히어로즈(0)는 52번만 · 3단계: 서울 히어로즈 영구결번 없음 · 4단계: 부산 자이언츠(8) 10번 추가
function freeRetiredNumber(t, num) {
  const people = [...(t.roster || []), ...(t.staffList || [])];
  const used = new Set(people.map(o => parseInt(o.number, 10)).concat(t.retiredNumbers));
  people.filter(o => parseInt(o.number, 10) === num).forEach(o => {
    const isStaff = !(t.roster || []).includes(o);
    let n = isStaff ? 70 : 1;
    while (used.has(n) && n < 200) n++;
    used.add(n);
    o.number = n;
  });
}
function migrateRetiredNumbers(raw) {
  if (!raw || !Array.isArray(raw.teams)) return;
  const v = raw.retiredFixV || (raw.retiredFix21 ? 1 : 0);
  const team = id => { const t = raw.teams.find(x => x && x.id === id); return t && Array.isArray(t.retiredNumbers) ? t : null; };
  if (v < 1) [5, 6].forEach(id => {
    const t = team(id);
    if (!t || t.retiredNumbers.includes(21)) return;
    t.retiredNumbers.push(21);
    t.retiredNumbers.sort((a, b) => a - b);
    freeRetiredNumber(t, 21);
  });
  if (v < 2) { const t = team(0); if (t) { t.retiredNumbers = [52]; freeRetiredNumber(t, 52); } }
  if (v < 3) { const t = team(0); if (t) { t.retiredNumbers = []; t.retiredNumberInfo = []; } }
  if (v < 4) { const t = team(8); if (t && !t.retiredNumbers.includes(10)) { t.retiredNumbers.push(10); t.retiredNumbers.sort((a, b) => a - b); freeRetiredNumber(t, 10); } }
  raw.retiredFixV = 4;
}

function migrateSaveState(rawParsed) {
  migrateStaffRoleNames(rawParsed);
  // 예전 입단 기록 "N라운드 (라운드 안 순번)순위" → 전체 순번 (한 번만)
  if (!rawParsed.draftLogV2) {
    const nT = (rawParsed.teams || []).length || 10;
    const fixLog = pl => (pl && Array.isArray(pl.careerLog) ? pl.careerLog : []).forEach(e => {
      const m = /^신인드래프트 (\d+)라운드 (\d+)순위$/.exec(e && e.text || "");
      if (m && +m[2] <= nT) e.text = `신인드래프트 ${m[1]}라운드 ${(+m[1] - 1) * nT + +m[2]}순위`;
    });
    (rawParsed.teams || []).forEach(t => (t.roster || []).forEach(fixLog));
    (rawParsed.freeAgentPool || []).forEach(x => fixLog(x && x.player));
    (rawParsed.retiredPlayers || []).forEach(fixLog);
    rawParsed.draftLogV2 = true;
  }
  migrateRegionSplit(rawParsed);
  migrateRetiredNumbers(rawParsed);
  const rules = ensureRulesShape(rawParsed.rules);
  const usedNames = new Set();
  const schools = (rawParsed.schools && rawParsed.schools.highSchoolsByRegion)
    ? rawParsed.schools
    : createDefaultSchools();

  rawParsed.teams.forEach((t, idx) => {
    const preset = DEFAULT_TEAM_PRESETS[idx] || {};
    t.id = idx;
    t.code = t.code || formatTeamCode(idx + 1);
    t.d = parseInt(t.d, 10) || 0;
    t.city = t.city || preset.city || "서울";
    t.homeRegion = REGIONS.includes(t.homeRegion) ? t.homeRegion : (preset.homeRegion || "서울");
    t.stadiumCap = parseInt(t.stadiumCap, 10) || preset.stadiumCap || 20000;
    t.wealthTier = t.wealthTier || preset.wealthTier || "MID";
    ensureTeamColors(t, idx);
    ensureTeamRetiredNumbers(t, idx);
    ensureTeamStaff(t, usedNames);
    (t.roster || []).forEach((p, i) => ensurePlayerShape(p, i, t));
    if (state && state.teams) { fixTeamNumberConflicts(t); (t.roster || []).forEach(p => { if (p.level === "군보류") p.milNumHold = true; }); }
    ensureTeamRosterRulesState(t);
    ensureTeamCapFields(t);
    t.rotationSize = [3, 4, 5, 6].includes(Number(t.rotationSize)) ? Number(t.rotationSize) : 5;
    t.rotationIdx = parseInt(t.rotationIdx, 10) || 0;
    t.manualRestOverride = Boolean(t.manualRestOverride);
    ensureTeamLineup(t);
    t.rating = calcTeamRating(t);
    ensureTeamBoardAndBudget(t);
  });

  let secondTeams = Array.isArray(rawParsed.secondTeams) ? rawParsed.secondTeams : [];
  if (secondTeams.length !== 10) {
    secondTeams = rawParsed.teams.map((ft, idx) => createDefaultSecondTeam(ft, idx, usedNames));
  } else {
    secondTeams.forEach((st, idx) => {
      const ft = rawParsed.teams[idx];
      st.code = st.code || formatTeamCode(11 + idx);
      st.firstTeamCode = st.firstTeamCode || ft.code;
      st.name = st.name || `${ft.name} 2군`;
      st.w = parseInt(st.w, 10) || 0;
      st.l = parseInt(st.l, 10) || 0;
      st.rotationSize = [3, 4, 5, 6].includes(Number(st.rotationSize)) ? Number(st.rotationSize) : 5;
      st.rotationIdx = parseInt(st.rotationIdx, 10) || 0;
      if (!Array.isArray(st.rotation) || st.rotation.length !== 6) st.rotation = [null, null, null, null, null, null];
      st.closerId = st.closerId || "";
      st.setupId = st.setupId || "";
      st.rpRoles = st.rpRoles && typeof st.rpRoles === "object" ? st.rpRoles : {};
      if (!st.lineups || !Array.isArray(st.lineups.RHP) || !Array.isArray(st.lineups.LHP)) {
        st.lineups = {
          RHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" })),
          LHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" }))
        };
      }
      ensureSecondTeamStaff(st, ft, usedNames);
    });
  }

  const farmLinks = rawParsed.farmLinks && typeof rawParsed.farmLinks === "object" ? { ...rawParsed.farmLinks } : {};
  rawParsed.teams.forEach((ft, idx) => {
    if (!farmLinks[ft.code]) farmLinks[ft.code] = secondTeams[idx].code;
  });

  const userTeam = rawParsed.teams.find(t => t.isUser) || rawParsed.teams[0];
  const out = {
    seasonYear: parseInt(rawParsed.seasonYear || 2026, 10),
    managerName: (rawParsed.managerName && String(rawParsed.managerName).trim()) || "홍길동",
    userNationality: rawParsed.userNationality || "대한민국",
    userBirthYear: parseInt(rawParsed.userBirthYear, 10) || null,
    activeThemeTeamId: typeof rawParsed.activeThemeTeamId === "number" ? rawParsed.activeThemeTeamId : userTeam.id,
    liveGameMode: rawParsed.liveGameMode !== false,
    customSimTitles: rawParsed.customSimTitles && typeof rawParsed.customSimTitles === "object" ? { ...rawParsed.customSimTitles } : {},
    advancedEditorEnabled: Boolean(rawParsed.advancedEditorEnabled),
    rules,
    schools,
    teams: rawParsed.teams,
    secondTeams,
    farmLinks,
    gamesPlayed: parseInt(rawParsed.gamesPlayed || 0, 10),
    logs: Array.isArray(rawParsed.logs) ? rawParsed.logs.slice(0, 7) : [],
    boxScoreArchive: Array.isArray(rawParsed.boxScoreArchive) ? rawParsed.boxScoreArchive : [],
    seasonArchives: Array.isArray(rawParsed.seasonArchives) ? rawParsed.seasonArchives : [],
    retiredPlayers: Array.isArray(rawParsed.retiredPlayers) ? rawParsed.retiredPlayers : [],
    codeSeq: rawParsed.codeSeq && typeof rawParsed.codeSeq === "object" ? rawParsed.codeSeq : { P: 0, C: 0 },
    coachPool: Array.isArray(rawParsed.coachPool) ? rawParsed.coachPool : [],
    managerPool: Array.isArray(rawParsed.managerPool) ? rawParsed.managerPool : [],
    news: Array.isArray(rawParsed.news) ? rawParsed.news : [],
    waivers: Array.isArray(rawParsed.waivers) ? rawParsed.waivers : [],
    freeAgents: Array.isArray(rawParsed.freeAgents) ? rawParsed.freeAgents.filter(f => f && f.player) : [],
    freeAgentPool: Array.isArray(rawParsed.freeAgentPool) ? rawParsed.freeAgentPool.filter(f => f && f.player) : [],
    tryout: Array.isArray(rawParsed.tryout) ? rawParsed.tryout.filter(t => t && t.player) : [],
    tryoutNextDay: parseInt(rawParsed.tryoutNextDay, 10) || 0,
    calendarDay: parseInt(rawParsed.calendarDay, 10) || parseInt(rawParsed.gamesPlayed, 10) || 0,
    offseason: rawParsed.offseason && typeof rawParsed.offseason === "object" ? rawParsed.offseason : { active: false, day: 0 },
    salaryTalks: Array.isArray(rawParsed.salaryTalks) ? rawParsed.salaryTalks : [],
    draft: rawParsed.draft && Array.isArray(rawParsed.draft.picks) ? rawParsed.draft : null,
    secondDraft: rawParsed.secondDraft && typeof rawParsed.secondDraft === "object" ? rawParsed.secondDraft : null,
    tradeOffers: Array.isArray(rawParsed.tradeOffers) ? rawParsed.tradeOffers : [],
    mailRead: Array.isArray(rawParsed.mailRead) ? rawParsed.mailRead : [],
    arbHistory: Array.isArray(rawParsed.arbHistory) ? rawParsed.arbHistory : [],
    seasonBests: rawParsed.seasonBests && typeof rawParsed.seasonBests === "object" ? rawParsed.seasonBests : {},
    faComp: Array.isArray(rawParsed.faComp) ? rawParsed.faComp : [],
    pickOwners: rawParsed.pickOwners && typeof rawParsed.pickOwners === "object" ? rawParsed.pickOwners : {},
    postseason: rawParsed.postseason && typeof rawParsed.postseason === "object" ? rawParsed.postseason : null,
    extensionRequests: Array.isArray(rawParsed.extensionRequests) ? rawParsed.extensionRequests.filter(r => r && r.player) : [],
    foreignResignYear: parseInt(rawParsed.foreignResignYear, 10) || 0,
    retiredFixV: 4,
    staffRulesV: rawParsed.staffRulesV || 0,
    staffPrefHitV: rawParsed.staffPrefHitV || 0,
    lastSeasonSummary: rawParsed.lastSeasonSummary || null,
    stadiums: Array.isArray(rawParsed.stadiums) ? rawParsed.stadiums : null,
    futuresExtra: Array.isArray(rawParsed.futuresExtra) ? rawParsed.futuresExtra : null,
    secondHomeV: rawParsed.secondHomeV || 0,
    rightsOffers: Array.isArray(rawParsed.rightsOffers) ? rawParsed.rightsOffers : [],
    futuresStadiums: Array.isArray(rawParsed.futuresStadiums) ? rawParsed.futuresStadiums : null,
    opBudgetV: rawParsed.opBudgetV || 0,
    capRuleV: rawParsed.capRuleV || 0,
    frontHistory: rawParsed.frontHistory && typeof rawParsed.frontHistory === "object" ? rawParsed.frontHistory : { fin: [], hr: [], mil: [] },
    frontTrack: rawParsed.frontTrack || null,
    rookiePool: Array.isArray(rawParsed.rookiePool) ? rawParsed.rookiePool : [],
    awardsHistory: Array.isArray(rawParsed.awardsHistory) ? rawParsed.awardsHistory : [],
    userGameHistory: Array.isArray(rawParsed.userGameHistory) ? rawParsed.userGameHistory : [],
    transactions: Array.isArray(rawParsed.transactions) ? rawParsed.transactions : [],
    officeSlots: ensureOfficeSlots(rawParsed.officeSlots)
  };
  // 위 목록에 없는 저장 값(시즌 방식 플래그·시범경기 진행·마이그레이션 표시 등)도 그대로 이어받음
  //  (빠지면 불러온 뒤 일정 방식·올스타 휴식기·시범경기 상태가 초기화됨)
  Object.keys(rawParsed).forEach(k => { if (!(k in out)) out[k] = rawParsed[k]; });
  return out;
}

// 시작 예산: 선수 총연봉(외국인·FA 포함) 대비 여유를 재정 등급별로 (넉넉 +15% · 보통 +8% · 빠듯 +2%)
function calcInitialBudgetWon(team, tier) {
  const mult = tier === "HIGH" ? 1.15 : tier === "LOW" ? 1.02 : 1.08;
  return Math.round(getTeamPayrollWon(team) * mult / 100000000) * 100000000;
}

function createFreshLeague(year = GAME_START_YEAR) {
  const usedNames = new Set();
  const schools = createDefaultSchools();
  const teams = DEFAULT_TEAM_PRESETS.map((preset, idx) => {
    const team = {
      id: idx,
      code: formatTeamCode(idx + 1),
      name: preset.name,
      city: preset.city,
      homeRegion: preset.homeRegion || "서울",
      stadiumCap: preset.stadiumCap || 20000,
      wealthTier: preset.wealthTier || "MID",
      colors: [...preset.colors],
      retiredNumbers: [...(preset.retiredNumbers || [])],
      rivals: [...(preset.rivals || [])],
      fanInterest: 50,
      fanHistoryMonthly: [50, 50, 50, 50, 50, 50],
      scoutRating: 60,
      foreignSwapsLeft: 2,
      owner: { type: ["성적", "재정", "육성"][idx % 3], trust: 60 },
      ownerGoals: [],
      isUser: idx === 0,
      w: 0,
      l: 0,
      rotationSize: 5,
      rotationIdx: 0,
      lineup: [],
      rotation: [],
      closerId: "",
      setupId: "",
      rpRoles: {},
      lineups: {
        RHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" })),
        LHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" }))
      },
      restingTwo: [],
      manualRestOverride: false,
      boardExpectation: 100,
      capConsecutiveViolations: 0,
      nextSeasonBudgetPenaltyWon: 0,
      draftRound1LastPickPenalty: false,
      capPenaltyDeductedWon: 0,
      capViolationApplied: false,
      baseBudgetWon: 13500000000,
      budgetWon: 13500000000,
      rating: 50,
      staffList: [],
      roster: []
    };
    ensureTeamStaff(team, usedNames);
    // 한 명씩 추가해야 다음 선수 등번호를 고를 때 앞 선수 번호를 피함
    ROSTER_TEMPLATE_60.forEach((pos, pIdx) => team.roster.push(generatePlayer(pos, usedNames, pIdx, team)));
    assignInitialForeigners(team, usedNames);
    assignInitialFaContracts(team);
    ensureTeamLineup(team);
    team.rating = calcTeamRating(team);
    applyOpBudget(team);
    fitInitialPayrollToBudget(team);
    ensureTeamBoardAndBudget(team);
    return team;
  });

  const fresh = migrateSaveState({
    seasonYear: year,
    opBudgetV: 2,
    managerName: "홍길동",
    activeThemeTeamId: 0,
    advancedEditorEnabled: false,
    rules: { ...DEFAULT_RULES },
    schools,
    teams,
    gamesPlayed: 0,
    logs: [],
    news: [],
    userGameHistory: [],
    transactions: [],
    officeSlots: [...DEFAULT_OFFICE_SLOTS]
  });
  fresh.teams.forEach(t => { t.ownerGoals = generateSeasonOwnerGoals(t); });
  seedFreeAgentPool(fresh);
  return fresh;
}

/* ==================== IndexedDB 저장 & 기존 localStorage 자동 이전 ==================== */

// DB 연결은 한 번만 열고 재사용 (기존: 저장할 때마다 새로 열고 닫지 않음)
let saveDbPromise = null;
function openSaveDb() {
  if (saveDbPromise) return saveDbPromise;
  saveDbPromise = new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB 미지원 브라우저"));
      return;
    }
    const req = indexedDB.open(IDB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); saveDbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  saveDbPromise.catch(() => { saveDbPromise = null; });
  return saveDbPromise;
}

async function idbPut(key, val) {
  const db = await openSaveDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, "readwrite");
    if (val === undefined) tx.objectStore(IDB_STORE_NAME).delete(key); else tx.objectStore(IDB_STORE_NAME).put(val, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
async function idbGet(key) {
  try {
    const db = await openSaveDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(IDB_STORE_NAME, "readonly").objectStore(IDB_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch (_) { return null; }
}
// 슬롯 목록에 보여 줄 요약 (전체 세이브를 열지 않고 표시)
function currentSlotMeta() {
  try {
    const t = getUserTeam();
    return { team: t.name, c1: t.colors[0], c2: t.colors[1], gm: state.managerName || "", season: state.seasonYear,
      date: isOffseason() ? `오프시즌 ${offseasonDateLabel(state.offseason.day)}` : formatGameDateLabel(state.seasonYear, state.gamesPlayed),
      wl: wlText(t), savedAt: Date.now() };
  } catch (_) { return null; }
}

async function idbSetSave(jsonStr, slot = activeSlot) {
  try {
    const meta = currentSlotMeta();
    if (meta) idbPut(slotMetaKey(slot), meta).catch(() => {});
    const db = await openSaveDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, "readwrite");
      tx.objectStore(IDB_STORE_NAME).put(jsonStr, slotRecordKey(slot));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (e) {
    console.warn("IndexedDB 저장 실패, localStorage로 대체:", e);
    try { localStorage.setItem(slotLocalKey(slot), jsonStr); } catch (_) {}
    return false;
  }
}

async function idbGetSave(slot = activeSlot) {
  try {
    const db = await openSaveDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, "readonly");
      const req = tx.objectStore(IDB_STORE_NAME).get(slotRecordKey(slot));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    return null;
  }
}

// 저장 묶어서 하기: 셀렉트 하나 바꿀 때마다 전체 세이브(수 MB)를 직렬화하지 않고,
// 마지막 변경 후 0.6초 뒤 한 번만 저장. 앱을 닫거나 백그라운드로 보내면 즉시 저장.
const SAVE_DEBOUNCE_MS = 600;
let saveTimer = null;
let lastSaveBytes = 0;

function saveToStorage() {
  if (!state) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, SAVE_DEBOUNCE_MS);
}

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!state) return Promise.resolve(false);
  try {
    // 7일 초과 문자중계 정리 및 은퇴 5년 경과 선수 능력치 경량화
    state.logs = (state.logs || []).slice(0, 7);
    const curYear = parseInt(state.seasonYear || 2026, 10);
    (state.retiredPlayers || []).forEach(rp => {
      if (rp && typeof rp.retiredYear === "number" && (curYear - rp.retiredYear) >= 5) {
        ["stuff", "movement", "control", "contact", "power", "eye", "pitches", "posRatings"].forEach(k => delete rp[k]);
      }
    });
    normalizeAllSalaries();
    const serialized = withLineupSnapshot(() => JSON.stringify(state));
    lastSaveBytes = serialized.length;
    refreshSaveSizeLabel();
    return idbSetSave(serialized);
  } catch (e) {
    console.warn("저장 오류:", e);
    return Promise.resolve(false);
  }
}

// 상단 [저장] 버튼: 기다리지 않고 바로 저장
function quickSaveNow() {
  Promise.resolve(saveNow()).then(ok => notify(ok === false ? "저장에 실패했습니다. 설정에서 세이브 파일로 백업해 주세요." : `저장했습니다. (${state.seasonYear} 시즌 · ${state.gamesPlayed || 0}경기)`));
}
function flushPendingSave() {
  if (saveTimer) saveNow();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushPendingSave();
});
window.addEventListener("pagehide", flushPendingSave);

// 크기 표시는 마지막 저장 때 잰 값을 재사용 (렌더링마다 전체 세이브를 다시 직렬화하지 않음)
function refreshSaveSizeLabel() {
  const el = byId("saveFileSizeInfo");
  if (!el) return;
  if (!lastSaveBytes) {
    el.textContent = "현재 세이브 데이터 크기: 저장 후 표시";
    return;
  }
  const kb = (lastSaveBytes / 1024).toFixed(1);
  const mb = (lastSaveBytes / (1024 * 1024)).toFixed(2);
  el.textContent = `현재 세이브 데이터 크기: ${kb} KB (${mb} MB) · IndexedDB 저장`;
}

async function loadFromStorage(slot = activeSlot) {
  try {
    // 1. 기존 localStorage 세이브가 있으면 IndexedDB로 자동 이전 (1번 슬롯만 예전 키 확인)
    const legacyRaw = localStorage.getItem(slotLocalKey(slot)) || (slot === 1 ? (localStorage.getItem("ootp_kbo_600_v18") || localStorage.getItem("ootp_kbo_600_v14")) : null);
    const dbRaw = await idbGetSave(slot);

    let chosenRaw = dbRaw;
    if (!chosenRaw && legacyRaw) {
      chosenRaw = legacyRaw;
      await idbSetSave(legacyRaw, slot);
      try { localStorage.removeItem(slotLocalKey(slot)); } catch (_) {}
    }
    if (!chosenRaw) return false;
    lastSaveBytes = chosenRaw.length;
    const parsed = JSON.parse(chosenRaw);
    if (parsed && Array.isArray(parsed.teams) && parsed.teams.length === 10) {
      state = migrateSaveState(parsed);
      return true;
    }
  } catch (e) {
    console.warn("불러오기 실패:", e);
  }
  return false;
}

async function exportSaveData() {
  const box = byId("jsonBox");
  const json = JSON.stringify(state);
  box.value = json;
  box.select();
  // 지원하는 브라우저에서는 클립보드에 바로 복사
  let copied = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(json);
      copied = true;
    }
  } catch (_) {}
  notify(copied
    ? "게임 데이터를 클립보드에 복사했습니다. 메모장 등에 붙여넣어 보관하세요."
    : "게임 데이터가 텍스트 상자에 내보내졌습니다. 복사해 보관하세요.");
}

// 텍스트(JSON) → 검증 → 현재 게임에 적용. 텍스트 상자 복원과 파일 열기가 같이 사용
function applySaveText(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.teams) || parsed.teams.length !== 10) {
      notify("10개 구단 형식의 올바른 게임 데이터가 아닙니다.");
      return false;
    }
    commitStartTargetSlot();
    state = migrateSaveState(parsed);
    hasSaveData = true;
    saveNow();
    populateAllSelects();
    hideStartScreen();
    showView("office");
    renderAll();
    notify("게임 데이터를 성공적으로 복원했습니다!");
    return true;
  } catch (e) {
    notify("게임 데이터 형식에 오류가 있습니다: " + e.message);
    return false;
  }
}

function importSaveData() {
  const raw = getVal("jsonBox").trim();
  if (!raw) {
    notify("복원할 게임 데이터 텍스트를 상자에 붙여넣어 주세요.");
    return;
  }
  if (!confirm("현재 진행 중인 게임을 붙여넣은 데이터로 덮어씁니다. 계속할까요?")) return;
  applySaveText(raw);
}

/* ---------- 세이브 파일 (.json) 저장/열기 — PC에서 편집 가능 ---------- */
function downloadSaveFile() {
  const team = getUserTeam();
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  const fileName = `kbo-gm_${state.seasonYear}_${team.code}_${stamp}.json`;
  // 사람이 PC에서 고치기 쉽게 들여쓰기 포함
  const blob = new Blob([JSON.stringify(state, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  notify(`세이브 파일을 저장했습니다.\n${fileName}\n(휴대폰은 '다운로드' 폴더에 저장됩니다)`);
}

function pickSaveFile() {
  const input = byId("saveFileInput");
  if (!input) return;
  input.value = ""; // 같은 파일을 다시 골라도 change가 발생하도록
  input.click();
}

function onSaveFileSelected(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const tgt = startTargetSlot || activeSlot;
  if ((startTargetSlot ? slotHasData[tgt] : hasSaveData) && !confirm(`${tgt}번 슬롯의 게임을 '${file.name}' 파일로 덮어씁니다. 계속할까요?`)) return;
  const reader = new FileReader();
  reader.onload = () => applySaveText(String(reader.result || ""));
  reader.onerror = () => notify("파일을 읽지 못했습니다.");
  reader.readAsText(file, "utf-8");
}

/* ==================== 뉴스·이사회·구단주·팬/관중·부상·드래프트·이적·시상 ==================== */

function formatNewsTemplate(templateStr, vars = {}) {
  let out = String(templateStr || "");
  Object.entries(vars).forEach(([key, val]) => {
    out = out.replaceAll(`{${key}}`, val !== undefined && val !== null ? String(val) : "");
  });
  return out;
}

function pushLeagueNews(category, vars = {}, customDateLabel = null) {
  const pool = NEWS_TEMPLATES[category];
  const tpl = Array.isArray(pool) && pool.length > 0 ? pool[rand(0, pool.length - 1)] : "{팀} 소식: {선수} ({금액})";
  const headline = formatNewsTemplate(tpl, vars);
  const dateLabel = customDateLabel || formatGameDateLabel(state.seasonYear, state.gamesPlayed);
  const entry = {
    id: `news_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    category,
    title: headline,
    dateLabel,
    year: state.seasonYear,
    gameNo: state.gamesPlayed,
    timestamp: Date.now()
  };
  if (!Array.isArray(state.news)) state.news = [];
  state.news.unshift(entry);
  if (state.news.length > 150) state.news.length = 150;
  return entry;
}

// 예전 세이브: 1군 등록/말소가 [영입]/[방출] 뉴스로 저장돼 있던 것을 등록/말소로 고쳐 보여줌
function fixSquadMoveNews(n) {
  if (!n || (n.category !== "영입" && n.category !== "방출")) return n;
  const t = String(n.title || "");
  let m = n.category === "영입" && t.match(/^(.+?, #\S+ .+?\([A-Z0-9]+\)) 1군 영입 발표/);
  if (m) return { ...n, category: "등록", title: `${m[1]} 1군 등록` };
  m = n.category === "방출" && t.match(/^(.+?, #\S+ .+?\([A-Z0-9]+\)) 2군 방출 결정/);
  if (m) return { ...n, category: "말소", title: `${m[1]} 1군 등록 말소` };
  return n;
}
function getSortedChronologicalNews() {
  return [...(state.news || [])].map(fixSquadMoveNews).sort((a, b) => {
    if ((b.year || 2026) !== (a.year || 2026)) return (b.year || 2026) - (a.year || 2026);
    if ((b.gameNo || 0) !== (a.gameNo || 0)) return (b.gameNo || 0) - (a.gameNo || 0);
    return (b.timestamp || 0) - (a.timestamp || 0);
  });
}

// 구단주 목표는 owner.goal 하나로 관리 (진행 상황은 화면에서 계산). 예전 세이브 호환용으로 빈 배열 유지
function generateSeasonOwnerGoals(team) {
  return [];
}

// 구단주 성향 표시 이름 (세이브 안의 값 "성적"/"재정"/"육성"은 그대로, 화면 표시만 바꿈)
const OWNER_TYPE_LABEL = { 성적: "우승형", 재정: "흑자형", 육성: "육성형" };
const GOAL_TAG_LABEL = { 성적: "우승", 재정: "흑자", 육성: "육성" };
const ownerTypeLabel = type => OWNER_TYPE_LABEL[type] || type;

function adjustOwnerTrust(team, delta, targetType = null) {
  if (!team || !team.owner) return;
  let mult = 1;
  if (targetType && team.owner.type === targetType) {
    mult = 1.5;
  }
  if (team.owner.goal === "NONE") mult *= 0.5;
  const actual = Math.round(delta * mult);
  team.owner.trust = Math.max(0, Math.min(100, (team.owner.trust ?? 60) + actual));
  if (team.isUser && team.owner.trust <= 10) {
    openFiredModal(team, `구단주 신뢰도가 ${team.owner.trust}점으로 하락해 시즌 중 해임되었습니다.`);
  }
}

function getSalaryCapSanctionState(team) {
  ensureTeamCapFields(team);
  const rules = ensureRulesShape(state.rules);
  const payrollWon = getCapPayrollWon(team);
  const overWon = Math.max(0, payrollWon - rules.capUpperWon);
  const isOverCap = overWon > 0;
  const streak = team.capConsecutiveViolations || 0;
  const multiplier = 1;
  const effectivePenaltyPct = capFineRatePct(streak + 1);
  const projectedNextBudgetCutWon = isOverCap ? Math.round(overWon * (effectivePenaltyPct / 100)) : 0;
  return {
    isOverCap,
    overWon,
    payrollWon,
    streak,
    multiplier,
    effectivePenaltyPct,
    projectedNextBudgetCutWon,
    faBanned: false,
    tradeMustReducePayroll: false,
    draftRound1LastPick: false
  };
}

function ensureTeamBoardAndBudget(team) {
  const payrollWon = getTeamPayrollWon(team);
  ensureTeamCapFields(team);
  const baseBudget = 13500000000 + (team.rating - 60) * 250000000;
  if (typeof team.baseBudgetWon !== "number") team.baseBudgetWon = Math.max(9000000000, baseBudget);
  // 방출 선수 잔여 연봉(releasePaidWon)도 이번 시즌 예산에서 차감
  team.budgetWon = Math.max(0, team.baseBudgetWon - team.capPenaltyDeductedWon + (team.ownerBonusWon || 0) + calcOwnerSupportWon(team) - (team.releasePaidWon || 0) - (team.signingBonusWon || 0) - (team.incentivePaidWon || 0) - (team.tradeCashWon || 0) - (team.deficitCarryWon || 0) - (team.scoutBudgetWon || 0) - teamStaffPayWon(team));
  return payrollWon;
}

function evaluateBoardForTeam(team, options = { showAlert: false }) {
  ensureTeamBoardAndBudget(team);
  const rules = ensureRulesShape(state.rules);
  const payrollWon = getCapPayrollWon(team);
  const overWon = Math.max(0, payrollWon - rules.capUpperWon);
  const viol = getSalaryCapViolationWon(team);

  // 제재는 시즌 종료 판정(judgeSalaryCapSeasonEnd)에서만. 여기서는 현재 상태만 알림
  let capMsg = "샐러리캡 준수";
  if (overWon > 0) capMsg = `상한 초과 ${formatWon(overWon)} — 이대로 시즌이 끝나면 제재금 ${formatWon(Math.round(overWon * capFineRatePct((team.capConsecutiveViolations || 0) + 1) / 100))}`;
  else if (viol.type === "LOWER") capMsg = `하한 미달 ${formatWon(viol.amountWon)} — 이대로 시즌이 끝나면 제재금 ${formatWon(Math.round(viol.amountWon * capFineRatePct((team.capLowerStreak || 0) + 1) / 100))}`;

  const gp = team.w + team.l;
  const pct = gp > 0 ? team.w / gp : 0.5;
  if (gp >= 10) {
    if (pct >= 0.55) team.fanInterest = Math.min(100, (team.fanInterest ?? 50) + 1);
    else if (pct <= 0.45) team.fanInterest = Math.max(0, (team.fanInterest ?? 50) - 1);
  }
  if ((team.fanInterest ?? 50) <= 30 && team.owner) {
    team.owner.trust = Math.max(0, (team.owner.trust ?? 60) - 1);
  }

  const isFired = team.isUser && (team.boardExpectation < rules.fireThresholdPct || (team.owner && team.owner.trust <= 10));
  if (isFired) {
    openFiredModal(team, `이사회 기대치(${team.boardExpectation}%) 또는 구단주 신뢰도(${team.owner ? team.owner.trust : 0}점) 기준 미달로 경질되었습니다.`);
  } else if (options.showAlert) {
    notify(`[${team.name} 이사회 평가]\n기대치: ${team.boardExpectation}% · 구단주 신뢰도: ${team.owner ? team.owner.trust : 60}점\n샐러리캡: ${capMsg}`);
  }
  return { isFired, capMsg };
}

function advanceNextSeasonYear() {
  const prevYear = parseInt(state.seasonYear || 2026, 10);
  try { processSecondDraftDuties(prevYear); } catch (e) { console.warn(e); }
  try { snapshotFinanceYear(prevYear); } catch (_) {}
  const sortedByStandings = [...state.teams].sort((a, b) => (b.w / Math.max(1, b.w + b.l)) - (a.w / Math.max(1, a.w + a.l)));
  const psChamp = state.postseason && state.postseason.year === prevYear && state.postseason.champion != null ? getTeamById(state.postseason.champion) : null;
  const champion = psChamp || sortedByStandings[0];
  if (champion && champion.owner) {
    champion.owner.trust = Math.min(100, (champion.owner.trust ?? 60) + 25);
    champion.fanInterest = Math.min(100, (champion.fanInterest ?? 50) + 6);
  }

  state.teams.forEach(t => { try { judgeSalaryCapSeasonEnd(t, prevYear); } catch (e) { console.warn(e); } });
  state.seasonArchives.push({
    year: prevYear,
    champion: champion ? champion.name : "",
    standings: sortedByStandings.map((t, i) => ({ rank: i + 1, id: t.id, name: t.name, w: t.w, l: t.l, d: t.d || 0, ts: teamSeasonStats(t) })),
    psChampionId: psChamp ? psChamp.id : null
  });

  // 구단주 목표 평가 (순위·포스트시즌 결과, 시즌 기록이 지워지기 전)
  evaluateOwnerGoals(sortedByStandings, prevYear);
  updateSeasonBests(prevYear);
  processDeficitAtSeasonEnd();

  // 시즌 시상식 MVP/타이틀/골든글러브 선정
  runSeasonAwardsCeremony(prevYear);
  let seasonSum = null;
  try { seasonSum = buildSeasonSummary(prevYear, sortedByStandings, champion); } catch (e) { console.warn(e); }

  // 연도가 바뀌기 전에 이번 시즌 입장 수입을 다음 시즌 예산에 반영 (최대 ±10%)
  state.teams.forEach(t => applyGateResultToBudget(t));

  state.seasonYear = prevYear + 1;
  // 전역: 전역 예정 연도가 된 복무 선수는 군필로 2군 복귀
  state.teams.forEach(t => t.roster.forEach(p => {
    if (p.military === "복무중" && p.militaryEndYear && (state.seasonYear > p.militaryEndYear || (state.seasonYear === p.militaryEndYear && !p.militaryEndMonth))) {
      p.military = "군필"; delete p.militaryEndYear;
      if (p.level === "군보류") { p.level = "2군"; p.squad = "SECOND"; }
      if (t.isUser) pushLeagueNews("영입", { 팀: t.name, 선수: `${p.name}(${p.pos}) 전역 · 2군 합류`, 금액: "" });
    }
  }));
  try { ulsanNewSeason(); } catch (e) { console.warn(e); }
  state.gamesPlayed = 0;
  state.seriesPlanV = 2;
  if (!state.allStarFrom) state.allStarFrom = state.seasonYear;
  if (!state.openingV2From) state.openingV2From = state.seasonYear;
  state.postponedGames = []; // 지난 시즌 미편성 순연 경기 정리
  state.logs = [];
  state.userGameHistory = [];

  const expiringFaIds = new Set();
  state.teams.forEach(t => {
    t.incentivePaidWon = 0;
    t.roster.forEach(p => { t.incentivePaidWon += processContractOptionsAtSeasonEnd(t, p, expiringFaIds); });
  });
  try { applyCapScheduleForYear(prevYear, state.seasonYear); announceFranchisePlayers(); } catch (e) { console.warn(e); }
  state.teams.forEach(t => {
    ensureTeamCapFields(t);
    const appliedCut = t.nextSeasonBudgetPenaltyWon || 0; // 샐러리캡 제재금: 이번 시즌 예산에서 한 번만 빠짐
    // 구단주 신뢰 80 이상 보너스는 "다음 한 시즌만" +10% (기존: 기본 예산에 곱해져 매년 복리로 불어남)
    t.ownerBonusWon = t.owner && t.owner.trust >= 80 ? Math.round(t.baseBudgetWon * 0.10) : 0;
    // 비시즌 동안 팬 관심도가 평균(50) 쪽으로 30% 되돌아감 (0이나 100에 고정되는 것 방지)
    t.fanInterest = Math.round(50 + ((t.fanInterest ?? 50) - 50) * 0.7);
    t.nextSeasonBudgetPenaltyWon = 0;
    t.capPenaltyDeductedWon = appliedCut;
    t.capViolationApplied = false;
    t.draftRound1LastPickPenalty = false;
    t.w = 0;
    t.l = 0;
    t.d = 0;
    t.rotationIdx = 0;
    t.manualRestOverride = false;
    t.ownerGoals = generateSeasonOwnerGoals(t);
    applyNextSeasonCoachExtensions(t);
    (state.secondTeams || []).forEach(st => { st.w = 0; st.l = 0; });
    t.roster.forEach(p => {
      p.age = (p.age || 25) + 1;
      // 비시즌 4개월 재활: 회복 120일 진행 · 최소 등록 기간 종료
      if (p.injury) {
        p.injury.daysLeft = Math.max(0, (p.injury.daysLeft || 0) - 120);
        p.injury.ilLeft = 0;
        if (p.injury.daysLeft === 0 && (p.level !== "IL" || !t.isUser)) { p.injury = null; if (p.level === "IL") { p.level = "2군"; p.squad = "SECOND"; } }
      }
      p.lastStats = { ...p.stats };
      p.recentPitchLog3d = []; // 새 시즌엔 경기일 번호가 0부터 다시 시작하므로 지난 시즌 투구 기록 정리
      p.fatigue = 0;
      accumulateCareer(p, t);
      p.stats = createEmptyStats();
      p.stats2 = createEmptyStats();
      if (p.pendingContract) {
        const pc = p.pendingContract;
        p.contract = { ...pc, years: pc.years + 1, signedYear: state.seasonYear };
        if (pc.ctype) p.asiaQuota = pc.ctype === "AQ";
        p.salaryWon = pc.salary;
        delete p.pendingContract;
      }
      p.loyalty = Math.min(100, getLoyalty(p) + 3);
      p.underContract = !!(p.contract && p.contract.years > 1);
      if (p.contract && p.contract.years > 1) { p.contract.years -= 1; p.contract.multi = true; } else if (p.contract && p.contract.multi) delete p.contract.multi; // 다년 계약 표시 유지 (마지막 해 = 잔여 1년)
      else if (p.contract && p.contract.isFA) { p.contract.isFA = false; expiringFaIds.add(p.id); }
    });
    t.releasePaidWon = 0;
    t.signingBonusWon = 0;
    t.tradeCashWon = 0;
    t.foreignSwapsLeft = FOREIGN_RULES.regularSwaps;
    t.asiaSwapsLeft = FOREIGN_RULES.asiaSwaps;
    ensureTeamLineup(t);
    t.rating = calcTeamRating(t);
    ensureTeamBoardAndBudget(t);
  });

  processRetirements(prevYear);
  // 자유계약선수: 나이 +1, 40세 이상 은퇴, 웨이버 정리 후 풀 보충
  (state.waivers || []).forEach(w => toFreeAgent(w.player, w.player.salaryWon));
  state.waivers = [];
  state.freeAgentPool = (state.freeAgentPool || []).filter(f => {
    f.player.age = (f.player.age || 30) + 1;
    const a = f.player.age;
    const out = a >= 46 || (a >= 41 && Math.random() < 0.9) || (a >= 38 && Math.random() < 0.5);
    if (out && f.player.careerSeasons) retirePlayerRecord(f.player, "자유계약", prevYear);
    return !out;
  });
  seedFreeAgentPool(state, 24);
  openFaMarketForNewSeason(expiringFaIds);
  state.tryout = [];
  state.tryoutNextDay = calDay();

  // 병역: 상무 합격자 입대 + 만 29세 미필 강제 입대(현역). 나이가 1 오른 뒤에 판정
  try { sangmuIntake(state.seasonYear); forcedEnlistAtSeasonStart(state.seasonYear); } catch (e) { console.warn(e); }
  // 오프시즌 드래프트 풀 준비
  prepareRookieDraftPool();
  setupDraftOrder();
  if (seasonSum) {
    const u = getUserTeam();
    const fr = franchisePlayerOf(u);
    state.lastSeasonSummary = { ...seasonSum, extra: state.seasonSummaryExtra || [], franchise: fr ? `${fr.name}(${fr.pos})` : "" };
    delete state.seasonSummaryExtra;
    if (typeof document !== "undefined") setTimeout(() => { try { openSeasonSummary(); } catch (_) {} }, 700);
  }
}

// ===== 규칙 도움말 (헤더 ? 버튼) =====
let rulesHelpTab = "CAP";
function openRulesHelp(tab) {
  if (tab) rulesHelpTab = tab;
  const r = ensureRulesShape(state && state.rules ? state.rules : DEFAULT_RULES);
  const y = state && state.seasonYear ? state.seasonYear : 2026;
  const T = {
    CAP: ["샐러리캡", `<p><b>국내 선수 (상위 40명)</b><br>외국인·아시아쿼터·신인·군보류를 뺀 상위 40명의 연봉 + 계약금 연평균 + 그 시즌 달성 옵션 합계로 판정해요.</p>
      <p><b>올해(${y}) 기준</b><br>상한 ${formatWon(r.capUpperWon)}${capLowerActive(y) ? ` · 하한 ${formatWon(r.capLowerWon)}` : ` · 하한은 ${CAP_LOWER_START}년 도입`}</p>
      <p><b>일정</b><br>상한은 2028년까지 매년 5% 올라요. 하한은 ${CAP_LOWER_START}년에 ${formatWon(scheduledCapLower(CAP_LOWER_START))}으로 도입되고 2028년까지 매년 5% 올라요.</p>
      <p><b>제재</b><br>시즌이 끝날 때 판정해요. 상한 초과는 초과분의 30%(1회)·50%(2회 연속)·100%(3회 이상) 야구발전기금, 하한 미달은 미달분의 같은 비율로 유소년 발전기금을 내요. 제재금은 다음 시즌 예산에서 한 번만 빠져요.</p>
      <p><b>프랜차이즈 선수 (${FRANCHISE_RULE_YEAR}년~)</b><br>같은 팀 ${FRANCHISE_MIN_SEASONS}시즌 이상 국내 선수 1명의 연봉·계약금·옵션 50%만 반영해요. 이름 옆에 <span class="fr-mark">★</span>가 붙고, 충성도 85 이상 유지, 팬 관심도 보너스가 있어요. AI 구단은 프랜차이즈 선수를 트레이드하지 않아요.</p>`],
    FOREIGN: ["외국인", `<p><b>정원</b><br>외국인 ${FOREIGN_RULES.regularMax}명 + 아시아쿼터 ${FOREIGN_RULES.asiaMax}명. 시즌 중 교체는 외국인 ${FOREIGN_RULES.regularSwaps}번, 아시아쿼터 ${FOREIGN_RULES.asiaSwaps}번이고, 8월 15일이 지나면 교체할 수 없어요.</p>
      <p><b>연봉</b><br>외국인 3명 총액 ${formatUsd(FOREIGN_TEAM_CAP_USD * USD_KRW)} (재계약 연차마다 +10만 달러), 신규 외국인 1인 ${formatUsd(FOREIGN_RULES.newForeignMaxSalaryWon)}까지, 아시아쿼터 1인 ${formatUsd(FOREIGN_RULES.asiaMaxSalaryWon)}까지예요. AI 구단도 같은 상한을 지켜요.</p>
      <p><b>아시아쿼터</b><br>${ASIA_QUOTA_NATIONS.join("·")} 국적, 25세 이상 선수만 나와요.</p>
      <p><b>재계약</b><br>시즌이 끝나면 보류 마감까지 협상해요. 합의하지 못하면 팀을 떠나 자유계약선수가 돼요.</p>`],
    STAFF: ["코치", `<p><b>정원</b><br>1군은 감독을 빼고 코치 9명, QC코치나 전력분석코치가 있으면 10명이에요. 트레이너·재활코치는 정원 밖이에요. 2군은 감독 포함 7자리예요.</p>
      <p><b>연봉</b><br>능력(75%)과 경력(25%)에 따라 5천만~3억 원으로 자동 책정돼요.</p>
      <p><b>육성</b><br>타격·투수코치, 보조코치, 야수 총괄, 수비·배터리코치, 불펜코치, QC코치, 2군 인스트럭터, 감독(24세 이하)이 성장 속도에 영향을 줘요. 선호 보직(${STAFF_PREF_TASKS.join("·")})에서 일하면 효과 +20%. 선수 상세 › 능력치 › 성장 요인에서 확인할 수 있어요.</p>`],
    SCOUT: ["스카우터", `<p><b>스카우터</b><br>구단마다 1명. 스카우트 비용(5천만~5억, 기본 3억)을 늘리면 능력을 더 발휘해요.</p>
      <p><b>추천·반응</b><br>신인·2차 드래프트 추천, 외국인 교체 추천, 트레이드 조언을 해 줘요. 자유계약·FA·웨이버·트레이드 선수에는 "필요! / 있으면 좋아요 / 굳이?" 태그가 붙어요. 능력이 낮으면 판단이 빗나갈 수 있어요.</p>
      <p><b>팀 방향</b><br>윈나우·현상 유지·리툴링·리빌딩. 스카우터 선호, 트레이드 판단, 시즌 뒤 구단주 새 목표에 반영되고 구단주 신뢰도는 바뀌지 않아요. AI 구단도 순위와 목표에 따라 방향을 정해요.</p>`],
    ROSTER: ["선수단", `<p><b>정원</b><br>소속선수 ${RESERVE_LIST_LIMIT}명. 최저 연봉 ${formatWon(MIN_SALARY_WON)}.</p>
      <p><b>웨이버</b><br>방출하면 ${WAIVER_DAYS}일 동안 공시되고, 성적이 낮은 구단부터 데려갈 수 있어요.</p>
      <p><b>협상</b><br>첫 제안부터 ${NEG_WINDOW_DAYS}일 안에 합의해야 하고 하루 제안 횟수가 정해져 있어요.</p>
      <p><b>은퇴식·영구결번</b><br>프랜차이즈 선수나 한 팀 12시즌 이상 + 수상 2회 이상 선수가 은퇴하면 은퇴식을 열고 등번호를 영구결번해요.</p>`]
  };
  const cur = T[rulesHelpTab] ? rulesHelpTab : "CAP";
  setText("actionModalTitle", "📖 규칙 도움말");
  setHtml("actionModalBody", `<div class="filter-row mb-8">${Object.entries(T).map(([k, v]) => `<button class="${k === cur ? "btn-sm" : "btn-sub"}" onclick="openRulesHelp('${k}')">${v[0]}</button>`).join("")}</div><div class="cap-help">${T[cur][1]}</div>`);
  byId("actionModalBackdrop").style.display = "flex";
}
// ===== 시즌 결산: 순위·포스트시즌·재정·샐러리캡·구단주 평가·수상 =====
function buildSeasonSummary(year, sorted, champion) {
  const u = getUserTeam();
  if (!u) return null;
  const rank = sorted.findIndex(t => t.id === u.id) + 1;
  const ps = state.postseason && state.postseason.year === year ? state.postseason : null;
  const inPS = ps ? ps.seeds.includes(u.id) : rank <= 5;
  const won = ps ? ps.series.filter(x => x.winnerId === u.id).length : 0;
  const psText = !inPS ? "포스트시즌 탈락" : ps && ps.champion === u.id ? "🏆 한국시리즈 우승!" : ps ? `포스트시즌 진출 · 시리즈 ${won}승` : "포스트시즌 진출";
  const fin = financeRows(u);
  const bat = u.roster.filter(p => !isPitcherPos(p.pos) && p.stats);
  const pit = u.roster.filter(p => isPitcherPos(p.pos) && p.stats);
  const top = (arr, k) => arr.slice().sort((a, b) => (b.stats[k] || 0) - (a.stats[k] || 0))[0];
  const hr = top(bat, "hr"), w = top(pit, "w"), sv = top(pit, "sv");
  const awards = u.roster.flatMap(p => (p.awards || []).filter(a => String(a).startsWith(String(year))).map(a => `${p.name} · ${String(a).replace(String(year), "").trim()}`));
  const cap = u.lastCapJudgement && u.lastCapJudgement.year === year ? u.lastCapJudgement : null;
  const rev = u.lastOwnerReview && u.lastOwnerReview.year === year ? u.lastOwnerReview : null;
  return {
    year, team: u.name, rank, w: u.w || 0, l: u.l || 0, d: u.d || 0, psText, champion: champion ? champion.name : "",
    gate: fin.gate, payroll: fin.payroll, budget: fin.budget, room: fin.room,
    capPay: cap ? cap.payWon : getCapPayrollWon(u), capUpper: cap ? cap.upperWon : ensureRulesShape(state.rules).capUpperWon, capKind: cap && cap.fineWon ? `${cap.kind} · 제재금 ${formatWon(cap.fineWon)}` : "준수",
    owner: rev ? `[${OWNER_GOALS[rev.goal] ? OWNER_GOALS[rev.goal].label : rev.goal}] ${rev.msg} · 신뢰도 ${rev.delta >= 0 ? "+" : ""}${rev.delta} → ${u.owner ? u.owner.trust : "-"}` : "",
    fan: u.fanInterest ?? 50,
    leaders: [hr && hr.stats.hr ? `홈런 ${hr.name} ${hr.stats.hr}개` : "", w && w.stats.w ? `다승 ${w.name} ${w.stats.w}승` : "", sv && sv.stats.sv ? `세이브 ${sv.name} ${sv.stats.sv}개` : ""].filter(Boolean),
    awards
  };
}
function openSeasonSummary() {
  const s = state.lastSeasonSummary;
  if (!s) { notify("아직 끝난 시즌이 없습니다."); return; }
  const kv = rows => `<table class="pd-kv"><tbody>${rows.filter(Boolean).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</tbody></table>`;
  setText("actionModalTitle", `📋 ${s.year} 시즌 결산 · ${s.team}`);
  setHtml("actionModalBody", `<div class="season-sum">
    ${pdPanel("성적", kv([["순위", `<b>${s.rank}위</b> · ${s.w}승 ${s.l}패${s.d ? ` ${s.d}무` : ""}`], ["가을야구", esc(s.psText)], ["우승 구단", esc(s.champion || "-")], s.leaders.length ? ["팀 리더", esc(s.leaders.join(" · "))] : null]))}
    ${pdPanel("재정", kv([["입장 수입", formatWon(s.gate)], ["총연봉", formatWon(s.payroll)], ["예산", formatWon(s.budget)], ["남은 예산", `<span class="${s.room < 0 ? "res-loss" : "money-pos"}">${formatWon(s.room)}</span>`]]), "mt-10")}
    ${pdPanel("샐러리캡 판정", kv([["상위 40명", `${formatWon(s.capPay)} / 상한 ${formatWon(s.capUpper)}`], ["결과", `<span class="${s.capKind === "준수" ? "money-pos" : "res-loss"}">${esc(s.capKind)}</span>`]]), "mt-10")}
    ${pdPanel("구단주·팬", kv([["구단주 평가", esc(s.owner || "-")], ["팬 관심도", `${s.fan}`], s.franchise ? [`${s.year + 1} 프랜차이즈`, esc(s.franchise)] : null]), "mt-10")}
    ${s.awards.length || s.extra.length ? pdPanel("수상·행사", `<div>${[...s.awards, ...s.extra].map(a => `<div>· ${esc(a)}</div>`).join("")}</div>`, "mt-10") : ""}
  </div>`);
  byId("actionModalBackdrop").style.display = "flex";
}

function runSeasonAwardsCeremony(year) {
  const allPlayers = [];
  state.teams.forEach(t => t.roster.forEach(p => allPlayers.push({ p, team: t })));
  if (allPlayers.length === 0) return;

  const scored = allPlayers.map(({ p, team }) => {
    const batScore = (p.stats.hr || 0) * 4 + (p.stats.rbi || 0) * 1.2 + (p.stats.h || 0) * 0.8 + (p.stats.sb || 0) * 1.1;
    const pitScore = (p.stats.w || 0) * 10 + (p.stats.sv || 0) * 7 + (p.stats.k || 0) * 0.9 - (p.stats.er || 0) * 1.2;
    return { p, team, score: Math.max(1, Math.round(batScore + pitScore)) };
  }).sort((a, b) => b.score - a.score);

  const mvp = scored[0];
  if (mvp) {
    mvp.p.awards.push(`${year} KBO 정규시즌 MVP`);
    mvp.p.salaryWon = Math.round(mvp.p.salaryWon * 1.30);
  }
  // 신인왕 자격 (KBO): 입단 5년 이내 · 외국인 제외 · 지난 시즌까지 60타석 / 30이닝 이하
  const rookieOk = p => {
    if (p.isForeign) return false;
    const c = careerTotals(p, false), yrs = year - (p.startYear || year);
    const noHist = !(c.g || c.ab || c.ipOuts);
    if (noHist && yrs > 1) return false; // 기록이 없는 기존 선수(처음 생성된 리그)는 입단 2년 차까지만
    return yrs <= 4 && (c.ab || 0) + (c.bb || 0) <= 60 && (c.ipOuts || 0) <= 90;
  };
  const rookieCand = scored.filter(x => rookieOk(x.p))[0];
  if (rookieCand) {
    rookieCand.p.awards.push(`${year} KBO 신인왕`);
  }
  let gg = [], titles = [];
  try { gg = awardGoldenGloves(year); } catch (e) { console.warn(e); }
  try { titles = awardStatTitles(year); } catch (e) { console.warn(e); }
  state.awardsHistory.unshift({
    year,
    mvpName: mvp ? `${mvp.p.name} (${mvp.team.name})` : "-",
    mvpVotes: mvp ? `${mvp.score}점 (1위표 우세)` : "-",
    rookieName: rookieCand ? `${rookieCand.p.name} (${rookieCand.team.name})` : "-",
    gg, titles
  });
}
// 골든글러브: 포지션별 (외야 3명) · 출전 조건 + WAR 중심, 수비 능력치 가산 (지명타자는 타격만)
const GG_SLOTS = [["P", "투수", 1], ["C", "포수", 1], ["1B", "1루수", 1], ["2B", "2루수", 1], ["3B", "3루수", 1], ["SS", "유격수", 1], ["OF", "외야수", 3], ["DH", "지명타자", 1]];
function awardGoldenGloves(year) {
  const lg = leagueConsts();
  const all = [];
  state.teams.forEach(t => t.roster.forEach(p => {
    const st = p.stats || {};
    const pit = isPitcherPos(p.pos);
    if (pit ? (st.ipOuts || 0) < SEASON_GAMES * 2 && (st.sv || 0) < 25 : (st.g || 0) < SEASON_GAMES * 0.5) return;
    const slot = pit ? "P" : ["LF", "CF", "RF"].includes(p.pos) ? "OF" : p.pos;
    const war = calcWar(st, pit, p.pos, lg);
    const def = p.pos === "C" ? (p.catcherAbility || 50) : ((p.glove || 50) + (p.range || 50) + (p.arm || 50)) / 3;
    all.push({ p, t, slot, score: war * 10 + (pit || slot === "DH" ? 0 : (def - 50) * 0.15) });
  }));
  const out = [];
  GG_SLOTS.forEach(([slot, label, n]) => {
    all.filter(x => x.slot === slot).sort((a, b) => b.score - a.score).slice(0, n).forEach(x => {
      x.p.awards = x.p.awards || [];
      x.p.awards.push(`${year} 골든글러브 (${label})`);
      out.push({ pos: label, name: x.p.name, team: x.t.name, teamId: x.t.id });
    });
  });
  const mine = out.filter(x => x.teamId === (getUserTeam() || {}).id);
  pushLeagueNews("시상", { 팀: "KBO", 선수: `${year} 골든글러브 ${out.map(x => `${x.pos} ${x.name}`).join(" · ")}`, 금액: mine.length ? `우리 팀 ${mine.length}명` : `${out.length}명 선정` });
  return out;
}
// 타이틀 홀더: 순위표 기록 부문 1위 (비율 기록은 규정 타석·이닝)
function awardStatTitles(year) {
  const out = [];
  ["BAT", "PIT"].forEach(kind => {
    const rows = leaderRowsFor(kind === "PIT");
    LEADER_CATS[kind].forEach(([label, val, fmt, q, low]) => {
      const pool = rows.filter(r => !q || r[q]);
      if (!pool.length) return;
      const best = pool.slice().sort((a, b) => low ? val(a) - val(b) : val(b) - val(a))[0];
      const v = val(best);
      if (!low && !(v > 0)) return;
      best.p.awards = best.p.awards || [];
      best.p.awards.push(`${year} ${label} 1위`);
      out.push({ cat: label, name: best.p.name, team: best.t.name, teamId: best.t.id, v: String(fmt(v)) });
    });
  });
  return out;
}
// 최근 2시즌 수상 수 (MVP·골든글러브는 2점, 나머지 1점) → 선수 가치·연봉에 반영
function recentAwardPoints(p, year = state.seasonYear) {
  return (p.awards || []).reduce((a, x) => {
    const y = parseInt(String(x), 10);
    if (!(y >= year - 2 && y <= year)) return a;
    return a + (/MVP|골든글러브/.test(x) && !/올스타/.test(x) ? 2 : 1);
  }, 0);
}

// 신인 투타: 포수·2루·3루·유격은 우투만, 좌투는 우타가 드묾, 우투좌타가 꽤 많음
function rollRookieHands(r) {
  if (r.throws && r.bats) return r;
  const lefty = !RIGHT_THROW_ONLY_POS.includes(r.pos) && Math.random() < (isPitcherPos(r.pos) ? 0.28 : 0.22);
  r.throws = lefty ? "L" : "R";
  const x = Math.random();
  r.bats = lefty ? leftThrowerBats(r.pos) : (x < 0.62 ? "R" : x < 0.95 ? "L" : "S");
  return r;
}
function prepareRookieDraftPool() {
  const used = new Set(state.teams.flatMap(t => t.roster.map(p => p.name)));
  const poolSize = state.teams.length * 15;
  state.rookiePool = Array.from({ length: poolSize }, (_, idx) => {
    const isHighSchool = Math.random() < 0.60;
    // 나이·생일이 모두 같게 나오지 않도록: 고졸 18세(가끔 19세) · 대졸 22~24세, 생일은 제각각
    const rA = Math.random();
    const age = isHighSchool ? (rA < 0.88 ? 18 : 19) : (rA < 0.55 ? 22 : rA < 0.85 ? 23 : 24);
    const birthDate = `${state.seasonYear - age}-${String(rand(1, 12)).padStart(2, "0")}-${String(rand(1, 28)).padStart(2, "0")}`;
    const pos = ROSTER_TEMPLATE_60[idx % ROSTER_TEMPLATE_60.length];
    const birthRegion = REGIONS[rand(0, REGIONS.length - 1)];
    const highSchool = pickHighSchoolForRegion(birthRegion);
    const college = isHighSchool ? null : pickCollegeRandomly(true);
    const curSkill = clampInt(sampleNormal(36, 7, 25, 50), 25, 50, 36);
    const potSkill = clampInt(sampleNormal(54, 12, 30, 80), 30, 80, 54);
    const scoutErr = rand(-12, 12);
    return {
      id: `rk_${state.seasonYear}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      name: generateUniqueName(used),
      pos,
      age,
      birthDate,
      birthRegion,
      highSchool,
      college,
      rawCur: curSkill,
      rawPot: Math.max(curSkill, potSkill),
      scoutErrorCur: scoutErr,
      scoutErrorPot: rand(-12, 12),
      draftedByTeamId: null
    };
  }).map(rollRookieHands);
}

/* ==================== 라인업(1군/2군 × 투수/야수·좌우완) & 시뮬레이션 ==================== */


/* ==================== 라인업 수정 → [저장] (저장 안 하면 원래대로) ====================
   라인업 탭에서 바꾼 내용은 화면에만 반영되고, [저장]을 눌러야 확정·세이브됨.
   저장하지 않고 다른 탭으로 가거나 경기를 진행하거나 구단/1·2군을 바꾸면 원래대로 되돌림. */
const LU_KEYS = ["lineups", "rotation", "rotationSize", "rotationIdx", "closerId", "setupId", "rpRoles"];
let luDraft = null; // { target, snap }
const luPick = t => { const o = {}; LU_KEYS.forEach(k => { o[k] = t[k] === undefined ? null : JSON.parse(JSON.stringify(t[k])); }); return o; };
function luApply(t, snap) { LU_KEYS.forEach(k => { if (snap[k] === null) delete t[k]; else t[k] = JSON.parse(JSON.stringify(snap[k])); }); }
function luDirty() { return !!(luDraft && luDraft.snap && JSON.stringify(luPick(luDraft.target)) !== JSON.stringify(luDraft.snap)); }
function luBegin(target) {
  if (luDraft && luDraft.target === target) return;
  if (luDirty()) { luApply(luDraft.target, luDraft.snap); notify("저장하지 않은 라인업 변경을 취소하고 원래대로 되돌렸습니다."); }
  luDraft = { target, snap: null }; // 화면을 다 그린 뒤(자동 보정 반영 후) 기준점을 잡음
}
// 라인업 화면을 벗어날 때 / 경기 진행 전: 저장 안 한 변경은 원복
function luDiscardIfDirty(reason) {
  if (!luDraft) return false;
  const dirty = luDirty();
  if (dirty) luApply(luDraft.target, luDraft.snap);
  luDraft = null;
  if (dirty && reason) notify(`저장하지 않은 라인업 변경을 원래대로 되돌렸습니다. (${reason})`);
  return dirty;
}
function saveLineupDraft() {
  if (!luDraft) return;
  const t = luDraft.target, miss = [];
  ["RHP", "LHP"].forEach(k => ((t.lineups || {})[k] || []).forEach((sl, i) => { if (sl && sl.playerId && !sl.pos) miss.push(`대 ${k} ${i + 1}번`); }));
  if (miss.length) { notify(`수비 위치가 비어 있는 타순이 있어 저장할 수 없습니다.\n${miss.join(", ")}\n\n-- 포지션 선택 --으로 비워 둔 자리에 포지션을 지정해 주세요.`); return; }
  luDraft.snap = luPick(luDraft.target);
  saveNow();
  renderLineup();
  notify("라인업을 저장했습니다.");
}
function revertLineupDraft() {
  if (!luDirty()) return;
  luApply(luDraft.target, luDraft.snap);
  renderLineup();
}
function refreshLineupSaveBar() {
  const box = byId("lineupSaveBar");
  if (!box) return;
  const d = luDirty();
  box.innerHTML = `<div class="lu-savebar${d ? " is-dirty" : ""}">
    <span>${d ? "✏️ 저장 안 한 변경 있음 (나가면 원래대로)" : "✔ 저장된 라인업"}</span>
    <span class="hstack"><button class="btn-sub btn-xs" onclick="revertLineupDraft()" ${d ? "" : "disabled"}>되돌리기</button><button class="btn-main btn-xs" onclick="saveLineupDraft()" ${d ? "" : "disabled"}>💾 저장</button></span>
  </div>`;
}
// 세이브 파일에는 항상 '저장된' 라인업만 기록
function withLineupSnapshot(fn) {
  if (!luDirty()) return fn();
  const cur = luPick(luDraft.target);
  luApply(luDraft.target, luDraft.snap);
  try { return fn(); } finally { luApply(luDraft.target, cur); setTimeout(refreshLineupSaveBar, 0); }
}

function getActiveLineupTargetTeam() {
  const levelSel = byId("lineupSquadLevelSelect");
  const level = levelSel ? levelSel.value : "1군";
  const teamId = parseInt((byId("lineupTeamSelect") || {}).value || "0", 10);
  const firstTeam = state.teams.find(t => t.id === teamId) || state.teams[0];
  if (level === "2군") {
    return { level: "2군", firstTeam, target: getSecondTeamForFirstTeam(firstTeam), rosterSource: firstTeam.roster.filter(p => p.level === "2군") };
  }
  return { level: "1군", firstTeam, target: firstTeam, rosterSource: firstTeam.roster.filter(p => p.level === "1군") };
}

// 1군 구단 전용. 2군 팀 객체에는 ensureLineupSlots()를 사용
function ensureTeamLineup(team) {
  if (!team || !Array.isArray(team.roster)) return;
  const validIds = new Set(team.roster.map(p => p.id));
  const firstBatters = team.roster.filter(p => p.level === "1군" && !isPitcherPos(p.pos));
  const firstPitchers = team.roster.filter(p => p.level === "1군" && isPitcherPos(p.pos));
  const allBatters = firstBatters.length >= 9 ? firstBatters : team.roster.filter(p => !isPitcherPos(p.pos));
  const allPitchers = firstPitchers.length >= 6 ? firstPitchers : team.roster.filter(p => isPitcherPos(p.pos));

  if (!Array.isArray(team.lineup) || team.lineup.length !== 9 || team.lineup.some(id => !validIds.has(id))) {
    const used = new Set();
    const built = [];
    LINEUP_DEFENSE_SLOTS.forEach(slotPos => {
      const sorted = [...allBatters]
        .filter(p => !used.has(p.id))
        .sort((a, b) => (batterOvr(b) + (b.pos === slotPos ? 8 : 0)) - (batterOvr(a) + (a.pos === slotPos ? 8 : 0)));
      const chosen = sorted[0] || allBatters[0];
      if (chosen) {
        used.add(chosen.id);
        built.push(chosen.id);
      }
    });
    team.lineup = built;
  }

  if (!Array.isArray(team.rotation) || team.rotation.length < 6 || team.rotation.some(id => id && !validIds.has(id))) {
    const sps = allPitchers.filter(p => p.pos === "SP").sort((a, b) => pitcherOvr(b) - pitcherOvr(a));
    const pool = sps.length >= 6 ? sps : [...allPitchers].sort((a, b) => pitcherOvr(b) - pitcherOvr(a));
    team.rotation = Array.from({ length: 6 }, (_, i) => (pool[i] ? pool[i].id : null));
  }

  if (!team.closerId || !validIds.has(team.closerId)) {
    const cps = allPitchers.filter(p => p.pos === "CP" && !team.rotation.includes(p.id)).sort((a, b) => pitcherOvr(b) - pitcherOvr(a));
    const fallback = cps[0] || allPitchers[0] || team.roster[0];
    team.closerId = fallback ? fallback.id : "";
  }
  if (!team.setupId || !validIds.has(team.setupId)) {
    const rps = allPitchers.filter(p => p.id !== team.closerId && !team.rotation.includes(p.id)).sort((a, b) => pitcherOvr(b) - pitcherOvr(a));
    team.setupId = rps[0] ? rps[0].id : "";
  }

  if (!team.lineups || !Array.isArray(team.lineups.RHP) || !Array.isArray(team.lineups.LHP)) {
    const defaultSlots = team.lineup.slice(0, 9).map((pid, idx) => ({
      playerId: pid || "",
      pos: LINEUP_DEFENSE_SLOTS[idx] || "DH"
    }));
    while (defaultSlots.length < 9) defaultSlots.push({ playerId: "", pos: LINEUP_DEFENSE_SLOTS[defaultSlots.length] || "DH" });
    team.lineups = {
      RHP: defaultSlots.map(x => ({ ...x })),
      LHP: defaultSlots.map(x => ({ ...x }))
    };
  }

  if (team.manualRestOverride && Array.isArray(team.restingTwo)) {
    const firstIds = new Set(team.roster.filter(p => p.level === "1군").map(p => p.id));
    const validRest = team.restingTwo.filter(id => firstIds.has(id));
    team.restingTwo = (validRest.length === 2 && validRest[0] !== validRest[1]) ? validRest : computeDefaultRestingTwoIds(team);
  } else {
    team.restingTwo = computeDefaultRestingTwoIds(team);
  }
}

function createEmptyLineupSlots() {
  return LINEUP_DEFENSE_SLOTS.map(pos => ({ playerId: "", pos }));
}

// 1군/2군 공통: 라인업·로테이션 칸의 "모양"만 보정 (선수 목록이 없는 2군 팀 객체를 오염시키지 않음)
function ensureLineupSlots(target) {
  if (!target) return;
  if (!target.lineups || typeof target.lineups !== "object") target.lineups = {};
  ["RHP", "LHP"].forEach(k => {
    if (!Array.isArray(target.lineups[k]) || target.lineups[k].length !== 9) target.lineups[k] = createEmptyLineupSlots();
  });
  if (!Array.isArray(target.rotation)) target.rotation = [];
  while (target.rotation.length < 6) target.rotation.push(null);
  if (!target.rpRoles || typeof target.rpRoles !== "object") target.rpRoles = {};
}

function computeDefaultRestingTwoIds(team) {
  const firstIds = team.roster.filter(p => p.level === "1군").map(p => p.id);
  if (firstIds.length <= 2) return firstIds.slice(0, 2);
  const activeStarterId = (team.rotation || [])[(team.rotationIdx || 0) % Math.max(1, team.rotationSize || 5)];
  const lineupSet = new Set(team.lineup || []);
  const bench = firstIds.filter(id => id !== activeStarterId && id !== team.closerId && !lineupSet.has(id));
  if (bench.length >= 2) return [bench[0], bench[1]];
  const fallback = firstIds.filter(id => id !== activeStarterId);
  return fallback.slice(0, 2);
}

function calcTeamRating(team) {
  if (!team || !Array.isArray(team.roster) || team.roster.length === 0) return 50;
  const firsts = team.roster.filter(p => p.level === "1군");
  const pool = firsts.length >= 10 ? firsts : team.roster;
  const avg = pool.reduce((acc, p) => acc + getPlayerOvrMetrics(p).rawCurrentOvr, 0) / pool.length;
  return Math.max(20, Math.min(99, Math.round(avg)));
}

/* ---------- 체력 (p.fatigue: 0 = 쌩쌩, 100 = 탈진 · 화면엔 체력 = 100 - 피로) ----------
   투수: 선발은 던진 공 수만큼(100구 ≈ 95 → 다음 날 체력 바닥), 스태미나가 높으면 덜 지침 · 하루 18 회복(회복력 반영) → 선발은 4일 쉬면 체력 75~80
   야수: 선발 출장 시 포수 8 · 유격/2루/중견 7 · 그 외 6 · 지명 4, 교체 출장 3 (내구성 반영) · 하루 8 회복
   체력이 낮으면 부상 위험이 오르고(50 미만 1.4배, 30 미만 2배), 선발 투수는 일찍 지침 */
function staminaOf(p) { return Math.max(0, Math.min(100, Math.round(100 - (p.fatigue || 0)))); }
function staminaBarHtml(p, label = false) {
  const v = staminaOf(p), cls = v >= 70 ? "is-good" : v >= 40 ? "is-mid" : "is-low";
  const bar = `<span class="stam ${cls}" title="체력 ${v}"><i style="width:${v}%"></i></span>`;
  return label ? `<span class="stam-l"><em>체력 ${v}</em>${bar}</span>` : bar;
}
// 체력 70 미만부터 능력치 감소: 체력 50 → -3, 30 → -6, 10 → -9 (20-80 원점수 기준)
function tiredPen(p, fatigue = p && p.fatigue) { return Math.max(0, (fatigue || 0) - 30) * 0.15; }
// 선발: 100구 ≈ 95 · 불펜(중간계투·마무리): 몸 풀기 부담 12 + 공당 1.4 (20구 ≈ 40 → 다음 날 약 78, 연투하면 사흘째 바닥)
function pitchFatigueGain(p, pitches) {
  const f = Math.max(0.75, 1 - ((p.stamina || 50) - 50) / 200);
  if (!pitches) return 0;
  return (p.pos === "SP" ? pitches * 0.95 : 12 + pitches * 1.4) * f;
}
function addGameFatigue(p, team) {
  const today = (p.recentPitchLog3d || [])[0];
  if (isPitcherPos(p.pos)) {
    if (!today || today.day !== state.gamesPlayed) return;
    p.fatigue = Math.min(100, (p.fatigue || 0) + pitchFatigueGain(p, today.pitches));
    return;
  }
  const last = (p.gameLog || [])[0] || {};
  const starter = (last.ab || 0) + (last.bb || 0) >= 3;
  const pos = (team && team.lineups && Object.values(team.lineups).flat().find(x => x && x.playerId === p.id)?.pos) || p.pos;
  const base = !starter ? 3 : pos === "C" ? 8 : ["SS", "2B", "CF"].includes(pos) ? 7 : pos === "DH" ? 4 : 6;
  p.fatigue = Math.min(100, (p.fatigue || 0) + base * Math.max(0.7, 1 - ((p.durability || 50) - 50) / 150));
}
function dailyFatigueRecovery(days) {
  if (!(days > 0)) return;
  state.teams.forEach(t => t.roster.forEach(p => {
    if (!p.fatigue) return;
    const rec = isPitcherPos(p.pos) ? 18 + ((p.recovery || 50) - 50) * 0.2 : 8 + ((p.durability || 50) - 50) * 0.08;
    p.fatigue = Math.max(0, p.fatigue - Math.max(4, rec) * days);
  }));
}
function logPitchOuting(p, pitches) {
  p.recentPitchLog3d = [{ day: state.gamesPlayed, pitches }, ...(p.recentPitchLog3d || [])].slice(0, 3);
}

// 오늘 선발: 로테이션 순번의 투수. 1군에 없거나 부상이면 1군 투수 중 가장 오래 쉰 선발 자원
function pickTodayStarter(team) {
  const size = Math.max(1, team.rotationSize || 5);
  const rosterById = new Map(team.roster.map(p => [p.id, p]));
  const usable = p => p && p.level === "1군" && isPitcherPos(p.pos) && !isHurt(p);
  // 최근 4경기일 안에 50구 이상 던진 투수는 선발 불가 (빈 자리 때문에 같은 투수가 연속 등판하던 문제 방지)
  const rested = p => !(p.recentPitchLog3d || []).some(l => { const d = (state.gamesPlayed || 0) - l.day; return l.pitches >= 50 && d >= 0 && d < 4; });
  for (let i = 0; i < size; i++) {
    const cand = rosterById.get((team.rotation || [])[((team.rotationIdx || 0) + i) % size]);
    if (usable(cand) && rested(cand)) {
      // 빈 순번을 건너뛰었으면 로테이션 순서도 그만큼 넘김 (다음 경기에 같은 투수가 다시 나오지 않게)
      if (i > 0) team.rotationIdx = ((team.rotationIdx || 0) + i) % size;
      return cand;
    }
  }
  const lastDay = p => { const d = ((p.recentPitchLog3d || [])[0] || { day: -99 }).day; return d > (state.gamesPlayed || 0) ? -99 : d; };
  return team.roster
    .filter(p => usable(p) && rested(p) && p.id !== team.closerId && p.id !== team.setupId)
    .sort((a, b) => (a.pos === "SP" ? 0 : 1) - (b.pos === "SP" ? 0 : 1) || lastDay(a) - lastDay(b))[0]
    || team.roster.filter(p => usable(p) && p.id !== team.closerId).sort((a, b) => lastDay(a) - lastDay(b))[0] || null;
}

// 오늘 타순 9명: 상대 선발이 좌완이면 대좌완 라인업, 아니면 대우완 라인업. 빈 칸은 1군 최고 타자로 채움
function pickTodayBatters(team, oppStarter) {
  const split = oppStarter && oppStarter.throws === "L" ? "LHP" : "RHP";
  const rest = new Set(team.restingTwo || []);
  const rosterById = new Map(team.roster.map(p => [p.id, p]));
  // AI 구단은 체력 35 미만 주전을 하루 쉬게 함 (빈자리는 벤치에서)
  let tiredOk = !!team.isUser;
  const usable = p => p && p.level === "1군" && !isPitcherPos(p.pos) && !rest.has(p.id) && !isHurt(p) && (tiredOk || staminaOf(p) >= 35);
  const picked = [];
  const seen = new Set();
  const add = p => { if (usable(p) && !seen.has(p.id) && picked.length < 9) { seen.add(p.id); picked.push(p); } };
  ((team.lineups && team.lineups[split]) || []).forEach(s => add(rosterById.get(s.playerId)));
  (team.lineup || []).forEach(id => add(rosterById.get(id)));
  const fill = () => team.roster.filter(p => usable(p) && !seen.has(p.id)).sort((a, b) => batterOvr(b) - batterOvr(a)).forEach(add);
  if (picked.length < 9) fill();
  if (picked.length < 9) { tiredOk = true; fill(); }
  return picked;
}

/* ---------- 관중·입장 수입 ----------
   출처: 데일리안 「'1200만 관중+중계권' 프로야구도 이제 돈 버는 산업 [2026시즌 결산①]」
   2026 KBO 정규시즌 720경기, 총 관중 12,770,551명(평균 17,737명), 입장 수입 236,180,240,000원
   → 관중 1인당 약 18,494원, 경기당 약 3억 2,800만원 */
const KBO_2026_GATE = { games: 720, attendance: 12770551, revenueWon: 236180240000 };
const TICKET_PRICE_PER_FAN_WON = Math.round(KBO_2026_GATE.revenueWon / KBO_2026_GATE.attendance);
const LEAGUE_AVG_GATE_PER_GAME_WON = Math.round(KBO_2026_GATE.revenueWon / KBO_2026_GATE.games);
// 다음 시즌 예산 반영: "우리 구장 기준 평년 수입" 대비 초과·미달분의 50%, 최대 ±5%
// (리그 평균을 기준으로 하면 작은 구장 팀은 매년 깎이고 큰 구장 팀은 매년 늘어나서 기준을 구단별로 잡음)
const GATE_BUDGET_SHARE = 0.5;
const GATE_BUDGET_CAP_PCT = 0.05;

// 좌석 점유율: 팬 관심도 50일 때 평일 약 75%, 주말 +15%, 라이벌전 +8% (리그 평균 약 1만7천명이 되도록 맞춤)
function venueCap(team) {
  if (team && team._venue) { const s = stadiumList().find(x => x.name === team._venue); if (s) return s.cap; }
  return team.stadiumCap || 20000;
}
function expectedAttendance(team, { isWeekend = false, isRival = false } = {}) {
  const cap = venueCap(team);
  let rate = 0.58 + (team.fanInterest ?? 50) * 0.0034;
  if (isWeekend) rate *= 1.15;
  if (isRival) rate *= 1.08;
  return Math.round(cap * Math.min(1, rate));
}

function rollAttendance(team, ctx) {
  const cap = venueCap(team);
  const base = expectedAttendance(team, ctx);
  return Math.max(Math.round(cap * 0.3), Math.min(cap, Math.round(base * (0.93 + Math.random() * 0.14))));
}

function ensureSeasonGate(team) {
  if (!team.seasonGate || team.seasonGate.year !== state.seasonYear) {
    team.seasonGate = { year: state.seasonYear, homeGames: 0, attendance: 0, revenueWon: 0 };
  }
  return team.seasonGate;
}

function recordGate(team, att) {
  const g = ensureSeasonGate(team);
  g.homeGames += 1;
  g.attendance += att;
  g.revenueWon += att * TICKET_PRICE_PER_FAN_WON;
}

// 팬 관심도 50(보통)일 때 이 구장의 평균 관중 (주 6경기 중 주말 2경기)
function baselineAttendance(team) {
  const t = { stadiumCap: team.stadiumCap, fanInterest: 50 };
  return (expectedAttendance(t) * 4 + expectedAttendance(t, { isWeekend: true }) * 2) / 6;
}

// 시즌 종료 시: 평년보다 입장 수입이 많으면 다음 시즌 예산 증가, 적으면 감소
function applyGateResultToBudget(team) {
  const g = ensureSeasonGate(team);
  if (g.homeGames === 0) return 0;
  const expected = Math.round(g.homeGames * baselineAttendance(team) * TICKET_PRICE_PER_FAN_WON);
  const base = team.baseBudgetWon || 13500000000;
  const cap = Math.round(base * GATE_BUDGET_CAP_PCT);
  const delta = Math.max(-cap, Math.min(cap, Math.round((g.revenueWon - expected) * GATE_BUDGET_SHARE)));
  team.baseBudgetWon = base + delta;
  team.lastGateResult = { ...g, expectedWon: expected, budgetDeltaWon: delta };
  return delta;
}

// 경기 준비: 우천 판정 → 관중 → 오늘 선발·타순. 비가 오면 { rained: true, msg }
function prepareGameContext(teamA, teamB, isHomeA, options = { isDoubleHeaderSecond: false }) {
  ensureTeamLineup(teamA);
  ensureTeamLineup(teamB);

  const curDate = getCurrentSeasonDate();
  const month = curDate.getMonth() + 1;
  const isRainSeason = month >= 4 && month <= 9;
  const isMonsoon = (month === 6 && curDate.getDate() >= 20) || (month === 7);
  const rainProb = isRainSeason ? (isMonsoon ? 0.08 : 0.03) : 0;

  if (rainProb > 0 && Math.random() < rainProb) {
    const msg = `${teamA.name} vs ${teamB.name} 우천 취소(정규 일정 뒤 잔여 일정으로 재편성)`;
    if (!Array.isArray(state.postponedGames)) state.postponedGames = [];
    state.postponedGames.push({ awayId: isHomeA ? teamB.id : teamA.id, homeId: isHomeA ? teamA.id : teamB.id, year: state.seasonYear });
    try { const u = teamA.isUser ? teamA : teamB.isUser ? teamB : null; if (u && !options.postseason) { if (!u.calLog || typeof u.calLog !== "object") u.calLog = {}; const k = formatYmd(curDate); if (!u.calLog[k]) u.calLog[k] = { o: (u === teamA ? teamB : teamA).id, h: u === teamA ? isHomeA : !isHomeA, c: 1 }; } } catch (_) {}
    return { rained: true, msg };
  }

  const homeTeam = isHomeA ? teamA : teamB;
  const awayTeam = isHomeA ? teamB : teamA;
  const isRival = (homeTeam.rivals || []).includes(awayTeam.id) || (awayTeam.rivals || []).includes(homeTeam.id);
  const isWeekend = curDate.getDay() === 0 || curDate.getDay() === 6;

  // 관중 및 입장 수입 (2026 KBO 실제 수치 기준, 아래 GATE 상수 참고)
  // 기존: 매 홈경기 수입의 25%를 기본 예산에 영구 누적 → 시즌마다 예산이 계속 불어남
  //  → 이번 시즌 입장 수입으로 따로 쌓고, 시즌 종료 때 리그 평균 대비 성과만 다음 시즌 예산에 반영
  const att = rollAttendance(homeTeam, { isWeekend, isRival });
  recordGate(homeTeam, att);

  // 출전 명단: 로테이션 선발 + 상대 선발 좌/우에 맞춘 타순 (휴식 2명·IL 제외)
  const homeStarter = pickTodayStarter(homeTeam);
  const awayStarter = pickTodayStarter(awayTeam);
  const homeBatters = pickTodayBatters(homeTeam, awayStarter);
  const awayBatters = pickTodayBatters(awayTeam, homeStarter);
  return { homeTeam, awayTeam, isRival, att, homeStarter, awayStarter, homeBatters, awayBatters, venue: homeTeam._venue || null,
    dhPenalty: options.isDoubleHeaderSecond ? 2 : 0 };
}

// 빠른 결과 (AI 경기·자동 진행용): 전력 + 난수로 점수만 정함
function simulateDetailedGame(teamA, teamB, isHomeA, options = { isDoubleHeaderSecond: false }) {
  const ctx = prepareGameContext(teamA, teamB, isHomeA, options);
  if (ctx.rained) return ctx.msg;
  const { homeTeam, awayTeam } = ctx;

  // 홈 어드밴티지는 홈 팀에만 (기존: isHomeA 기준으로 원정 팀에 +2가 붙는 경우가 있었음)

  // 예전: 3 + 전력 × 0.08 + 0~5 난수 → 점수가 늘 2~9점, 전력 차이가 거의 안 드러남
  // 지금: 포스트시즌과 같은 득점 모델 (전력 + 그날 선발 → 기대 득점, 음이항 분포). 동점이면 약 8%는 11회 무승부
  const [scoreHome, scoreAway] = quickGameScores(homeTeam, awayTeam, ctx, { base: REG_RUNS_PER_TEAM, tieKeep: 0.08 });
  return applyGameResult(ctx, scoreHome, scoreAway, null);
}

// 경기 결과 반영 (승패·팬·구단주·선수 기록·부상·내 팀 기록). box가 있으면 실제 경기 기록 사용
// 간이 심: 투구 아웃·자책으로 피안타/피홈런/볼넷 추정
function addAllowedEst(p, o, e, st = p.stats) {
  const ip = o / 3;
  st.ha = (st.ha || 0) + Math.max(0, Math.round(ip * 0.72 + e * 0.5 + (Math.random() * 2 - 1)));
  st.hra = (st.hra || 0) + Math.max(0, Math.round((e * 0.22 + ip * 0.04) * (p.armSlot === "UNDER" ? 0.8 : 1) + (Math.random() - 0.6)));
  st.bba = (st.bba || 0) + Math.max(0, Math.round(ip * 0.36 * (1.3 - ((p.control || 50) - 50) * 0.012) + (Math.random() - 0.5)));
}
// 타자 한 경기 기록 생성 (1군 간이 심 · 퓨처스 공용)
function buildBatterLines(batters, oppSp, runs, parkHr = 1) {
  const lines = batters.map((p, i) => {
    const pa = i < 3 ? rand(4, 5) : i < 6 ? rand(3, 5) : rand(3, 4);
    const L = { p, ab: 0, h: 0, hr: 0, bb: 0, so: 0, sb: 0, rbi: 0, r: 0, d2: 0, d3: 0, cs: 0 };
    const dShare = Math.max(0.1, Math.min(0.35, 0.2 + ((p.gap || 50) - 55) * 0.003));
    const tShare = Math.max(0.003, Math.min(0.05, 0.02 + ((p.speed || 50) - 55) * 0.0008));
    const pm = oppSp ? platoonMods(p, oppSp) : { k: 1, hr: 1, bb: 1, babip: 0 };
    const tp = tiredPen(p); // 지친 타자는 컨택·파워·선구가 떨어짐
    const eye = (p.eye || 50) - tp, con = (p.contact || 50) - tp, pow = (p.power || 50) - tp;
    const bbP = Math.max(0.03, Math.min(0.15, (0.08 + (eye - 50) * 0.0018) * pm.bb));
    const soP = Math.max(0.08, Math.min(0.32, (0.19 - (con - 50) * 0.0025 + (pow - 50) * 0.001) * pm.k));
    const hitP = Math.max(0.22, Math.min(0.375, 0.315 + pm.babip + (con - 50) * 0.0024)); // 인플레이 타구 안타 확률
    const hrP = Math.max(0.01, Math.min(0.3, (0.075 + (pow - 50) * 0.0038) * pm.hr * parkHr));  // 안타 중 홈런 비율
    for (let k = 0; k < pa; k++) {
      const r = Math.random();
      if (r < bbP) { L.bb += 1; continue; }
      L.ab += 1;
      if (r < bbP + soP) { L.so += 1; continue; }
      if (Math.random() < hitP) {
        L.h += 1;
        if (Math.random() < hrP) L.hr += 1;
        else { const x = Math.random(); if (x < tShare) L.d3 += 1; else if (x < tShare + dShare) L.d2 += 1; }
      }
    }
    const onFirst = L.h - L.hr + L.bb;
    const stealAtt = Math.max(0, ((p.steal || p.speed || 50) - 52)) * 0.0085;
    for (let k = 0; k < onFirst; k++) if (Math.random() < stealAtt) { if (Math.random() < 0.72 + ((p.steal || 50) - 50) * 0.004) L.sb += 1; else L.cs += 1; }
    return L;
  });
  let rbiLeft = Math.max(0, Math.round((runs || 0) * 0.9));
  lines.forEach(L => { const r = Math.min(rbiLeft, L.hr * (1 + (Math.random() < 0.45 ? rand(1, 2) : 0))); L.rbi += r; rbiLeft -= r; });
  let guard = 0;
  while (lines.length && rbiLeft > 0 && guard++ < 50) {
    const w = lines.map((L, i) => (L.h + L.bb * 0.3 + 0.2) * (i >= 2 && i <= 5 ? 1.6 : 1));
    let x = Math.random() * w.reduce((a, b) => a + b, 0);
    const L = lines.find((_, i) => (x -= w[i]) < 0) || lines[0];
    L.rbi += 1; rbiLeft -= 1;
  }
  // 득점: 홈런 친 타자는 자기 득점, 나머지 팀 득점은 출루 많이 한 타자에게 배분
  let runsLeft = Math.max(0, runs || 0);
  lines.forEach(L => { const r = Math.min(runsLeft, L.hr); L.r += r; runsLeft -= r; });
  let g2 = 0;
  while (lines.length && runsLeft > 0 && g2++ < 60) {
    const w = lines.map(L => Math.max(0, L.h - L.hr) + L.bb + L.d2 * 0.5 + L.d3 + L.sb * 0.4 + 0.05);
    let x = Math.random() * w.reduce((a, b) => a + b, 0);
    const L = lines.find((_, i) => (x -= w[i]) < 0) || lines[0];
    L.r += 1; runsLeft -= 1;
  }
  return lines;
}
function addBatterLine(st, L) {
  st.r = (st.r || 0) + L.r; st.d2 = (st.d2 || 0) + L.d2; st.d3 = (st.d3 || 0) + L.d3; st.cs = (st.cs || 0) + L.cs;
  st.gsb = (st.gsb || 0) + 1;
  st.ab += L.ab; st.h += L.h; st.hr += L.hr; st.rbi += L.rbi;
  st.bb = (st.bb || 0) + L.bb; st.so += L.so; st.sb = (st.sb || 0) + L.sb;
}
function applyGameResult(ctx, scoreHome, scoreAway, box = null) {
  const { homeTeam, awayTeam, isRival, att, homeStarter, awayStarter, homeBatters, awayBatters } = ctx;
  try { recordCalendarResult(ctx, scoreHome, scoreAway); } catch (_) {}
  const homeWon = scoreHome > scoreAway;
  const isTie = scoreHome === scoreAway;
  if (isTie) {
    homeTeam.d = (homeTeam.d || 0) + 1;
    awayTeam.d = (awayTeam.d || 0) + 1;
  } else if (homeWon) {
    homeTeam.w += 1;
    awayTeam.l += 1;
    homeTeam.fanInterest = Math.min(100, (homeTeam.fanInterest ?? 50) + (isRival ? 2 : 1));
    awayTeam.fanInterest = Math.max(0, (awayTeam.fanInterest ?? 50) - 1);
    if (isRival && homeTeam.owner) homeTeam.owner.trust = Math.min(100, (homeTeam.owner.trust ?? 60) + 1);
  } else {
    awayTeam.w += 1;
    homeTeam.l += 1;
    awayTeam.fanInterest = Math.min(100, (awayTeam.fanInterest ?? 50) + (isRival ? 2 : 1));
    homeTeam.fanInterest = Math.max(0, (homeTeam.fanInterest ?? 50) - 1);
    if (isRival && awayTeam.owner) awayTeam.owner.trust = Math.min(100, (awayTeam.owner.trust ?? 60) + 1);
  }

  // 출전 선수 스탯·서비스데이·부상 판정 (실제 출전한 선수만)
  const sides = [
    { t: homeTeam, starter: homeStarter, batters: homeBatters, won: !isTie && homeWon, lost: !isTie && !homeWon, margin: scoreHome - scoreAway, runs: scoreHome, oppRuns: scoreAway, opp: awayTeam, home: true },
    { t: awayTeam, starter: awayStarter, batters: awayBatters, won: !isTie && !homeWon, lost: !isTie && homeWon, margin: scoreAway - scoreHome, runs: scoreAway, oppRuns: scoreHome, opp: homeTeam, home: false }
  ];
  sides.forEach(({ t, starter, batters, won, lost, margin, runs, oppRuns, opp, home }) => {
    try { recordFielding(t, box, batters, home ? awayStarter : homeStarter); } catch (e) { console.warn(e); }
    const participants = [];
    // 선수별 최근 경기 기록용: 경기 전 기록 스냅샷
    const before = new Map(t.roster.map(p => [p.id, { ...(p.stats || {}) }]));
    const sideBox = box && box.sides[t.id];
    if (sideBox) {
      applyLiveBoxToSide(t, sideBox, participants);
    } else {

    // 선발: 실점이 많을수록 일찍 강판, 구위가 좋을수록 길게 (3~8이닝). 자책은 상대 득점에서 선발 몫만
    let starterOuts = 0, starterEr = 0;
    if (starter) {
      starterOuts = Math.max(9, Math.min(24, Math.round(17 - oppRuns * 0.9 + ((starter.stuff || 50) - 50) / 10 + rand(-3, 3))));
      starterEr = Math.min(oppRuns, Math.round(oppRuns * Math.min(1, starterOuts / 27 * 1.15) * (0.66 + Math.random() * 0.2)));
      const pitchesThrown = Math.min(115, Math.round(starterOuts * 5.3 + rand(-6, 8)));
      starter.stats.ipOuts += starterOuts;
      starter.stats.k += Math.max(0, Math.round(starterOuts / 3 * (0.68 + ((starter.stuff || 50) - 50) * 0.011) + rand(-1, 1)));
      starter.stats.er += starterEr;
      starter.stats.gs = (starter.stats.gs || 0) + 1;
      addAllowedEst(starter, starterOuts, starterEr);
      if (won && starterOuts >= 15) starter.stats.w += 1;
      else if (lost && starterEr >= Math.ceil(oppRuns / 2)) starter.stats.l += 1;
      logPitchOuting(starter, pitchesThrown);
      participants.push(starter);
      t.rotationIdx = ((t.rotationIdx || 0) + 1) % Math.max(1, t.rotationSize || 5);
    }
    // 불펜(셋업·마무리 제외) 1~2명이 남은 이닝·자책 처리, 선발이 승·패 요건을 못 채우면 불펜이 가져감
    {
      const late = won && margin <= 3 ? 6 : 0;
      let outsLeft = Math.max(0, 27 - starterOuts - late);
      let erLeft = Math.max(0, Math.round((oppRuns - starterEr) * 0.8)); // 비자책 약 20%
      const penAll = t.roster.filter(p => p.level === "1군" && p.pos === "RP" && p.id !== t.setupId && p.id !== t.closerId && !p.injury);
      // 체력 남은 불펜부터 (연투로 지친 투수는 쉬게)
      const fresh = penAll.filter(p => staminaOf(p) >= 45);
      const pen = fresh.length >= 2 ? fresh : penAll.slice().sort((a, b) => staminaOf(b) - staminaOf(a)).slice(0, Math.max(2, fresh.length));
      const used = [];
      while (outsLeft > 0 && pen.length && used.length < 3) {
        const rp = pen.splice(rand(0, pen.length - 1), 1)[0];
        const o = used.length === 2 || pen.length === 0 ? outsLeft : Math.min(outsLeft, rand(3, 6));
        const e = used.length === 2 || pen.length === 0 || outsLeft === o ? erLeft : Math.min(erLeft, Math.round(erLeft * o / Math.max(1, outsLeft)));
        rp.stats.ipOuts += o; rp.stats.er += e; rp.stats.k += Math.max(0, Math.round(o / 3 * (0.8 + ((rp.stuff || 50) - 50) * 0.015) + rand(-1, 1)));
        addAllowedEst(rp, o, e);
        outsLeft -= o; erLeft -= e;
        logPitchOuting(rp, Math.round(o * 5 + rand(0, 8)));
        participants.push(rp); used.push(rp);
      }
      if (used.length && won && starterOuts < 15) used[0].stats.w += 1;
      else if (used.length && lost && starter && starterEr < Math.ceil(oppRuns / 2)) used[used.length - 1].stats.l += 1;
    }

    // 3점 차 이내 승리: 셋업 홀드, 마무리 세이브
    if (won && margin <= 3) {
      const setup = t.roster.find(p => p.id === t.setupId && p.level === "1군");
      const closer = t.roster.find(p => p.id === t.closerId && p.level === "1군");
      if (setup && setup !== starter && staminaOf(setup) >= 40 && Math.random() < 0.55) {
        setup.stats.hld += 1;
        setup.stats.ipOuts += 3;
        setup.stats.k += rand(0, 2);
        addAllowedEst(setup, 3, 0);
        logPitchOuting(setup, rand(12, 22));
        participants.push(setup);
      }
      if (closer && closer !== starter && staminaOf(closer) >= 40 && Math.random() < 0.6) {
        closer.stats.sv += 1;
        closer.stats.ipOuts += 3;
        closer.stats.k += rand(0, 2);
        addAllowedEst(closer, 3, 0);
        logPitchOuting(closer, rand(12, 25));
        participants.push(closer);
      }
    }

    // 타석 단위로 결과 생성 (볼넷·삼진·안타·홈런·도루), 타점은 팀 득점에 맞춰 배분
    const oppSp = (sides.find(x => x.t === opp) || {}).starter;
    const lines = buildBatterLines(batters, oppSp, runs, getParkFactor(ctx.homeTeam).hr / 100);
    lines.forEach(L => {
      const p = L.p;
      p.stats.r = (p.stats.r || 0) + L.r; p.stats.d2 = (p.stats.d2 || 0) + L.d2; p.stats.d3 = (p.stats.d3 || 0) + L.d3; p.stats.cs = (p.stats.cs || 0) + L.cs;
      p.stats.gsb = (p.stats.gsb || 0) + 1;
      p.stats.ab += L.ab; p.stats.h += L.h; p.stats.hr += L.hr; p.stats.rbi += L.rbi;
      p.stats.bb = (p.stats.bb || 0) + L.bb; p.stats.so += L.so; p.stats.sb = (p.stats.sb || 0) + L.sb;
      participants.push(p);
    });
    }

    const dateLbl = formatGameDateLabel(state.seasonYear, state.gamesPlayed).replace(/^\d{4}[-.\s]*/, "");
    const resLbl = `${won ? "승" : lost ? "패" : "무"} ${runs}-${oppRuns}`;
    const oppLbl = `${home ? "" : "@"}${teamShort(opp)}`;
    participants.forEach(p => {
      const b0 = before.get(p.id) || {};
      const d = k => (p.stats[k] || 0) - (b0[k] || 0);
      const entry = { y: state.seasonYear, date: dateLbl, opp: oppLbl, oppId: opp.id, away: !home, res: resLbl, ab: d("ab"), h: d("h"), hr: d("hr"), rbi: d("rbi"), bb: d("bb"), sb: d("sb"), ipOuts: d("ipOuts"), er: d("er"), k: d("k"), so: d("so"), ha: d("ha"), hra: d("hra"), bba: d("bba"), gs: d("gs"), pitches: d("ipOuts") > 0 && (p.recentPitchLog3d || [])[0] && p.recentPitchLog3d[0].day === state.gamesPlayed ? p.recentPitchLog3d[0].pitches : null, dec: d("w") ? "승" : d("l") ? "패" : d("sv") ? "세" : d("hld") ? "홀" : "" };
      p.gameLog = [entry, ...(p.gameLog || [])].slice(0, 5);
      p.stats.g += 1;
      p.serviceDays = (p.serviceDays || 0) + 1;
      p.recent1stGames7d = Math.min(7, (p.recent1stGames7d || 0) + 1);

      const preFatigue = p.fatigue || 0;
      try { addGameFatigue(p, t); } catch (_) {}
      // 부상 판정 (투수는 등판 전 체력 기준: 선발은 던지고 나면 늘 바닥이라)
      const fatNow = isPitcherPos(p.pos) ? preFatigue : (p.fatigue || 0);
      const fatigueMult = fatNow >= 70 ? 2.0 : fatNow >= 50 ? 1.4 : 1.0;
      const durMult = Math.max(0.5, Math.min(1.7, 1.6 - ((p.durability || 55) - 30) / 50));
      const ageMult = (p.age || 25) >= 32 ? Math.pow(1.1, p.age - 31) : 1.0;
      if (Math.random() < 0.003 * fatigueMult * durMult * ageMult) {
        p.injury = rollInjuryType(p);
        logInjury(p, p.injury);
        const ownT = state.teams.find(t => t.roster.includes(p));
        if (ownT && ownT.isUser) {
          // 유저 구단: 출전 불가 상태만 걸고, 부상자 명단 등록은 직접
          notify(`🩹 ${p.name} · ${injuryName(p.injury)} (회복 약 ${p.injury.daysLeft}일) → 출전 불가. 선수단에서 부상자 명단(권장 ${p.injury.rec}일)에 등록하세요.`);
        } else {
          p.injury.il = p.injury.rec;
          p.injury.ilLeft = IL_MIN_DAYS[p.injury.rec];
          p.level = "IL";
          p.squad = "SECOND";
        }
      }
    });
  });

  const lineStr = `${awayTeam.name} ${scoreAway} - ${scoreHome} ${homeTeam.name}${isTie ? " (무승부)" : ""} (관중 ${att.toLocaleString()}명)`;
  if (homeTeam.isUser || awayTeam.isUser) {
    state.userGameHistory.unshift({
      dateLabel: formatGameDateLabel(state.seasonYear, state.gamesPlayed),
      text: lineStr,
      won: isTie ? null : (homeTeam.isUser && homeWon) || (awayTeam.isUser && !homeWon)
    });
    if (state.userGameHistory.length > 20) state.userGameHistory.length = 20;
  }
  return lineStr;
}

/* ---------- 2군 퓨처스리그 ----------
   기존 코드에는 2군 경기를 치르는 부분이 아예 없어서 순위가 늘 0경기였음.
   정규 경기일의 약 80%에 2군 5경기 (시즌 약 116경기 — 실제 퓨처스리그 수준).
   전력은 연결된 1군 구단의 2군 선수(타자 상위 9명 + 투수 상위 5명) 평균 능력치. */
function getSecondTeamStrength(st) {
  const ft = st.extra ? null : getFirstTeamByCode(st.firstTeamCode);
  const pool = st.extra ? futuresRoster(st) : (ft ? ft.roster : []).filter(p => p.level === "2군");
  const top = (list, n) => list.map(p => getPlayerOvrMetrics(p).rawCurrentOvr).sort((a, b) => b - a).slice(0, n);
  const vals = [...top(pool.filter(p => !isPitcherPos(p.pos)), 9), ...top(pool.filter(p => isPitcherPos(p.pos)), 5)];
  return vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : 45;
}

/* ---------- 퓨처스 추가 구단: 상무 · 울산 웨일즈 ----------
   상무: 10개 구단에서 상무로 복무 중인 선수로 자동 편성 (입대하면 합류, 전역하면 원소속팀 2군)
   울산 웨일즈: 독립구단. 자체 선수단(방출·미지명 선수 + 외국인 최대 4명)
   · 1군 구단은 포스트시즌 종료 다음 날 ~ 7월 31일에 울산 선수를 이적료를 주고 영입 (리그 전체 한 해 최대 5명) */
const ULSAN_NAME = "울산 웨일즈";
const ULSAN_COLORS = ["#C70000", "#060202", "#FFFFFF"];
const SANGMU_COLORS = ["#EAB146", "#2C292A", "#2C292A"];
const ULSAN_ROSTER_SIZE = 34;
const ULSAN_FOREIGN_MAX = 4;
const ULSAN_MOVE_LIMIT = 5;
function newFuturesExtraTeam(kind) {
  const st = {
    extra: kind,
    code: kind === "SANGMU" ? "SANGMU" : "ULSAN",
    name: kind === "SANGMU" ? "상무" : ULSAN_NAME,
    w: 0, l: 0, rotationSize: 5, rotationIdx: 0, rotation: [null, null, null, null, null, null],
    closerId: "", setupId: "", rpRoles: {},
    lineups: { RHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" })), LHP: Array.from({ length: 9 }, () => ({ playerId: "", pos: "" })) },
    staffList: []
  };
  if (kind === "SANGMU") { st.colors = [...SANGMU_COLORS]; st.colorsV2 = true; }
  if (kind === "ULSAN") { st.roster = []; st.moves = { year: curSeasonYear(), n: 0 }; st.city = "울산 문수야구장"; st.colors = [...ULSAN_COLORS]; st.colorsV2 = true; }
  return st;
}
function futuresExtraTeams() {
  if (!state) return [];
  if (!Array.isArray(state.futuresExtra) || state.futuresExtra.length < 2) {
    state.futuresExtra = [newFuturesExtraTeam("SANGMU"), newFuturesExtraTeam("ULSAN")];
  }
  // 처음 한 번: 상무 인원 채우기 (내 구단이 정해진 뒤에만, 내 구단 선수는 건드리지 않음)
  const sm = state.futuresExtra.find(t => t.extra === "SANGMU");
  if (sm && !sm.seeded && (state.teams || []).some(t => t.isUser)) {
    sm.seeded = true; sm.freeSeeded = true;
    if (sangmuPlayers().length < 20) { try { getUserTeam().roster.forEach(p => delete p.sangmuApply); sangmuIntake(state.seasonYear); sangmuIntakeYearBefore(); } catch (e) { console.warn(e); } }
  }
  // 예전 세이브: 무소속 상무 선수가 없으면 현재 기수 몫을 한 번 채움
  if (sm && sm.seeded && !sm.freeSeeded && (state.teams || []).some(t => t.isUser)) {
    sm.freeSeeded = true;
    try { makeSangmuFreePlayer(state.seasonYear); if (getCurrentSeasonDate().getMonth() + 1 < 6) makeSangmuFreePlayer(state.seasonYear - 1); } catch (e) { console.warn(e); }
  }
  const u = state.futuresExtra.find(t => t.extra === "ULSAN");
  if (sm && !sm.colorsV2) { sm.colors = [...SANGMU_COLORS]; sm.colorsV2 = true; } // 상무 색 고정 (기존 세이브 한 번)
  if (u && !u.colorsV2) { u.colors = [...ULSAN_COLORS]; u.colorsV2 = true; } // 울산 웨일즈 색 고정 (기존 세이브 한 번)
  if (u && (!Array.isArray(u.roster) || !u.roster.length)) { u.roster = []; refillUlsanRoster(u); }
  return state.futuresExtra;
}
function ulsanName() { const u = (state.futuresExtra || []).find(t => t.extra === "ULSAN"); return (u && u.name) || ULSAN_NAME; }
function ulsanTeam() { return futuresExtraTeams().find(t => t.extra === "ULSAN"); }
function sangmuPlayers() {
  const sm = (state.futuresExtra || []).find(t => t.extra === "SANGMU");
  return [...(state.teams || []).flatMap(t => t.roster.filter(p => p.military === "복무중" && (p.militaryBranch || "상무") === "상무")), ...((sm && sm.roster) || [])];
}
// 상무 무소속 선수: 기수마다 1명 생성 (프로 구단 소속이 아닌 선수), 전역하면 자유계약 시장으로
function sangmuTeam() { return (state.futuresExtra || []).find(t => t.extra === "SANGMU") || null; }
function makeSangmuFreePlayer(year) {
  const sm = sangmuTeam();
  if (!sm) return null;
  if (!Array.isArray(sm.roster)) sm.roster = [];
  const used = allUsedPlayerNames();
  const POS = ["SP", "RP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"];
  const pos = POS[rand(0, POS.length - 1)];
  const p = generatePlayer(pos, used, 90 + sm.roster.length, null);
  // 입대할 때 나이가 상무 입대 가능 나이 안에 들도록 (작년 기수면 지금은 한 살 많음)
  setAgeWithBirth(p, rand(SANGMU_AGE_MIN, SANGMU_AGE_MAX) + Math.max(0, (state.seasonYear || year) - year));
  setPlayerOverallTarget(p, rand(38, 50));
  p.potential = sampleNormal(55, 8, 40, 72);
  p.isForeign = false; p.nationality = "대한민국";
  p.salaryWon = MIN_SALARY_WON;
  ensurePlayerShape(p, sm.roster.length, null);
  p.military = "복무중"; p.militaryBranch = "상무";
  p.militaryEndYear = year + 1; p.militaryEndMonth = 6;
  p.level = "군보류"; p.squad = "MILITARY";
  p.sangmuFree = true;
  sm.roster.push(p);
  return p;
}
function sangmuFreeIdx(p) { const sm = sangmuTeam(); return sm && Array.isArray(sm.roster) ? sm.roster.indexOf(p) : -1; }
// 상무 입대: 매 시즌 시작(1월 입대 가정) · 다음 해 6월 전역 (약 18개월)
const SANGMU_YEAR_MAX = 30;
function sangmuEnlist(team, p, year) {
  p.military = "복무중"; p.militaryBranch = "상무";
  p.militaryEndYear = year + 1; p.militaryEndMonth = 6;
  p.level = "군보류"; p.squad = "MILITARY";
  delete p.sangmuApply;
  addCareerEvent(p, "상무 입대", team, year);
}
// 상무 입대 가능 나이 (지원자 · 무소속 생성 선수 공통)
const SANGMU_AGE_MIN = 20, SANGMU_AGE_MAX = 27;
function sangmuCandidates(team) {
  return team.roster.filter(p => !p.isForeign && p.military === "미필" && (p.age || 25) >= SANGMU_AGE_MIN && (p.age || 25) <= SANGMU_AGE_MAX && p.level !== "군보류");
}
function sangmuIntake(year) {
  let taken = 0;
  const user = getUserTeam();
  const done = [];
  // 내 구단: 지원한 선수만. 실력이 좋을수록 합격 확률↑
  // 내 구단 합격 인원은 해마다 1~4명 중 랜덤 (지원자가 그보다 적으면 지원자 수까지) · 실력 좋은 지원자가 유리
  const userApps = sangmuCandidates(user).filter(p => p.sangmuApply);
  const userResults = [];
  const userCap = rand(1, 4);
  const passIds = new Set(userApps.map(p => ({ p, k: getPlayerOvrMetrics(p).current2080 + rand(-12, 12) }))
    .sort((a, b) => b.k - a.k).slice(0, userCap).map(x => x.p.id));
  userApps.forEach(p => {
    const ok = taken < SANGMU_YEAR_MAX && passIds.has(p.id);
    if (ok) { sangmuEnlist(user, p, year); taken++; done.push(p); }
    else delete p.sangmuApply;
    userResults.push(`${p.name} ${ok ? "합격" : "불합격"}`);
  });
  // AI 구단: 상한 나이가 된 미필은 우선, 그다음 2군 미필 중 1~2명
  state.teams.filter(t => !t.isUser).sort(() => Math.random() - 0.5).forEach(t => {
    const c = sangmuCandidates(t).filter(p => p.level !== "1군" || (p.age || 25) >= SANGMU_AGE_MAX)
      .sort((a, b) => (b.age >= SANGMU_AGE_MAX - 1) - (a.age >= SANGMU_AGE_MAX - 1) || getPlayerOvrMetrics(a).current2080 - getPlayerOvrMetrics(b).current2080);
    let n = 0;
    const want = rand(1, 3);
    for (const p of c) {
      if (taken >= SANGMU_YEAR_MAX || n >= want) break;
      sangmuEnlist(t, p, year);
      if (rosterShortage(t)) { p.military = "미필"; delete p.militaryEndYear; delete p.militaryEndMonth; delete p.militaryBranch; p.level = "2군"; p.squad = "SECOND"; continue; }
      taken++; n++;
    }
    ensureTeamLineup(t);
  });
  ensureTeamLineup(user);
  try { makeSangmuFreePlayer(year); } catch (e) { console.warn(e); }
  if (userResults.length) pushLeagueNews("영입", { 팀: user.name, 선수: `상무 지원 결과 · ${userResults.join(", ")}`, 금액: "" });
  return taken;
}
// 처음 만들 때: 지난해 입대한 기수(올해 6월 전역)도 채워 둠
function sangmuIntakeYearBefore() {
  try { makeSangmuFreePlayer(state.seasonYear - 1); } catch (e) { console.warn(e); }
  state.teams.filter(t => !t.isUser).forEach(t => {
    const c = sangmuCandidates(t).filter(p => p.level !== "1군");
    const p = c[rand(0, Math.max(0, c.length - 1))];
    if (!p) return;
    sangmuEnlist(t, p, state.seasonYear - 1);
    if (rosterShortage(t)) { p.military = "미필"; delete p.militaryEndYear; delete p.militaryEndMonth; delete p.militaryBranch; p.level = "2군"; p.squad = "SECOND"; }
    ensureTeamLineup(t);
  });
}
// 만 29세가 된 미필 선수는 그날 바로 현역 입대 (시즌 중이면 시즌 도중 이탈 · 페널티)
// 복무 18개월, 복무 중 성장 멈춤. 개막 전에 생일이 지난 선수는 새 시즌 시작 때 입대
const FORCED_ENLIST_AGE = 29;
const ACTIVE_DUTY_MONTHS = 18;
function manAgeOn(p, date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(p.birthDate || ""));
  if (!m) return (p.age || 0) - 1; // 생일 정보 없으면 '올해 나이 - 1'로 보수적으로
  const y = date.getFullYear(), mo = date.getMonth() + 1, d = date.getDate();
  const bm = parseInt(m[2], 10), bd = parseInt(m[3], 10);
  return y - parseInt(m[1], 10) - ((mo < bm || (mo === bm && d < bd)) ? 1 : 0);
}
/* ---------- 시범경기 ----------
   개막 14일 전(토)부터 개막 전 주 일요일까지, 월요일은 휴식. 기록·순위에 반영되지 않고 시범경기 순위만 따로 */
function preseasonDates(year) {
  const o = getOpeningDate(year), out = [];
  for (let k = 14; k >= 6; k--) { const d = new Date(o.getFullYear(), o.getMonth(), o.getDate() - k); if (d.getDay() !== 1) out.push(d); } // 개막 전 주 일요일까지
  return out;
}
function preseasonState() {
  if (!state.preseason || state.preseason.year !== state.seasonYear) state.preseason = { year: state.seasonYear, day: 0, done: false, st: {} };
  return state.preseason;
}
function preseasonActive() {
  if (isOffseason() || (state.gamesPlayed || 0) > 0 || !openingV2(state.seasonYear)) return false;
  return !(state.preseason && state.preseason.year === state.seasonYear && state.preseason.done);
}
function preseasonToday() {
  const ps = preseasonState(), ds = preseasonDates(state.seasonYear);
  return ds[Math.max(0, Math.min(ds.length - 1, ps.day - 1))];
}
function preseasonRemaining() { return preseasonActive() ? Math.max(0, preseasonDates(state.seasonYear).length - preseasonState().day) + (preseasonState().pre || 0) : 0; }
function preseasonGameScore(a, b) {
  const ra = calcTeamRating(a) || 50, rb = calcTeamRating(b) || 50;
  const runs = (m, o) => { let r = 0; for (let i = 0; i < 9; i++) if (Math.random() < 0.33 + (m - o) * 0.006) r += Math.random() < 0.3 ? rand(2, 3) : 1; return r; };
  return [runs(ra, rb), runs(rb, ra)];
}
// 시범경기 대진: 연도·일차로 정해지는 시드라 미리 달력에 띄울 수 있음 (day: 1부터)
function preseasonMatchups(day) {
  const rng = seededRng(state.seasonYear * 131 + day * 17);
  const teams = [...state.teams].sort((a, b) => a.id - b.id).sort(() => rng() - 0.5);
  const out = [];
  for (let i = 0; i + 1 < teams.length; i += 2) out.push({ home: teams[i], away: teams[i + 1] });
  return out;
}
function preseasonDayStep() {
  const ps = preseasonState(), ds = preseasonDates(state.seasonYear);
  ps.day += 1;
  const date = ds[ps.day - 1], ymd = formatYmd(date);
  const label = `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}(${WEEKDAY_KO[date.getDay()]})`;
  const items = [];
  for (const { home, away } of preseasonMatchups(ps.day)) {
    const [sh, sa] = preseasonGameScore(home, away);
    [[home, sh, sa], [away, sa, sh]].forEach(([t, my, op]) => { const r = ps.st[t.id] || (ps.st[t.id] = { w: 0, l: 0, d: 0 }); if (my > op) r.w++; else if (my < op) r.l++; else r.d++; });
    const user = home.isUser ? home : away.isUser ? away : null;
    const line = `${esc(away.name)} ${sa} - ${sh} ${esc(home.name)}${sh === sa ? " (무승부)" : ""}`;
    if (user) {
      if (!user.calLog || typeof user.calLog !== "object") user.calLog = {};
      const isHome = user === home;
      user.calLog[ymd] = { o: (isHome ? away : home).id, h: isHome, s: isHome ? sh : sa, a: isHome ? sa : sh, x: 1 };
      items.unshift(`<span class="highlight">[내 팀] ${line}</span>`);
    } else items.push(line);
  }
  const done = ps.day >= ds.length;
  if (done) {
    ps.done = true;
    const order = preseasonStandings();
    const u = getUserTeam(), ui = order.findIndex(x => x.t === u), ur = ps.st[u.id] || { w: 0, l: 0, d: 0 };
    items.push(`시범경기 종료 · 1위 ${esc(order[0].t.name)} · 우리 팀 ${ui + 1}위 (${ur.w}승 ${ur.l}패${ur.d ? ` ${ur.d}무` : ""})`);
    pushLeagueNews("시범경기", { 선수: `${state.seasonYear} 시범경기 종료 · 1위 ${order[0].t.name} (${order[0].r.w}승 ${order[0].r.l}패) · ${u.name} ${ui + 1}위` }, label);
  }
  state.logs.unshift({ title: `${label} 시범경기 ${ps.day}/${ds.length}일차`, items });
  if (state.logs.length > 7) state.logs.length = 7;
}
function preseasonStandings() {
  const ps = preseasonState();
  return state.teams.map(t => ({ t, r: ps.st[t.id] || { w: 0, l: 0, d: 0 } }))
    .sort((a, b) => (b.r.w / Math.max(1, b.r.w + b.r.l)) - (a.r.w / Math.max(1, a.r.w + a.r.l)) || b.r.w - a.r.w);
}
function preseasonStandingsHtml() {
  const ps = state.preseason;
  if (!ps || ps.year !== state.seasonYear || !ps.day || (state.gamesPlayed || 0) > 0) return "";
  const rows = preseasonStandings();
  return `<div class="card mb-10"><div class="section-title">시범경기 순위 <span class="sub-info">(${ps.day}/${preseasonDates(state.seasonYear).length}일차${ps.done ? " · 종료" : ""} · 정규시즌 기록과 무관)</span></div>
    <div class="table-wrap"><table><thead><tr><th>순위</th><th class="ta-left">팀</th><th>승</th><th>패</th><th>무</th><th>승률</th></tr></thead><tbody>${rows.map((x, i) => `<tr class="${x.t.isUser ? "is-user" : ""}"><td>${i + 1}</td><td class="ta-left">${esc(x.t.name)}${x.t.isUser ? " ★" : ""}</td><td>${x.r.w}</td><td>${x.r.l}</td><td>${x.r.d}</td><td>${x.r.w + x.r.l ? (x.r.w / (x.r.w + x.r.l)).toFixed(3).replace(/^0/, "") : "-"}</td></tr>`).join("")}</tbody></table></div></div>`;
}
/* ---------- 올스타전 ----------
   드림(베어스·위즈·랜더스·라이온즈·자이언츠) vs 나눔(히어로즈·트윈스·이글스·타이거즈·다이노스).
   전반기 성적 + 능력으로 포지션별 베스트 + 벤치 + 투수 선발. 퓨처스 올스타는 명단만 발표 */
const ALLSTAR_DREAM_IDX = [2, 3, 4, 6, 8];
function allStarSides() {
  const teams = [...state.teams].sort((a, b) => a.id - b.id);
  const dream = teams.length === 10 ? teams.filter((_, i) => ALLSTAR_DREAM_IDX.includes(i)) : teams.filter((_, i) => i % 2 === 0);
  return { dream, nanum: teams.filter(t => !dream.includes(t)) };
}
function allStarBatScore(p) {
  const s = p.stats || {}, ab = s.ab || 0, bb = s.bb || 0;
  const ops = ab ? ((s.h || 0) + bb) / (ab + bb) + ((s.h || 0) + (s.d2 || 0) + 2 * (s.d3 || 0) + 3 * (s.hr || 0)) / ab : 0;
  const perf = ab >= 40 ? (ops - 0.72) * 120 + (s.hr || 0) * 0.4 + (s.sb || 0) * 0.15 : -12;
  return perf + batterOvr(p) * 0.6 + Math.min(6, (p.awards || []).length * 1.5) + Math.random() * 3;
}
function allStarPitScore(p) {
  const s = p.stats || {}, ip = (s.ipOuts || 0) / 3;
  const era = ip ? (s.er || 0) * 9 / ip : 9;
  const perf = ip >= 12 ? (4.6 - era) * 6 + (s.w || 0) * 1.5 + (s.sv || 0) + (s.hld || 0) * 0.6 + (s.k || 0) * 0.05 : -12;
  return perf + pitcherOvr(p) * 0.6 + Math.min(6, (p.awards || []).length * 1.5) + Math.random() * 3;
}
function allStarPick(teams, futures) {
  const ok = p => (futures ? p.level === "2군" : p.level === "1군") && !isHurt(p) && p.military !== "복무중";
  const pool = teams.flatMap(t => t.roster.filter(ok).map(p => ({ p, t })));
  const bats = pool.filter(x => !isPitcherPos(x.p.pos)).map(x => ({ ...x, sc: futures ? batterOvr(x.p) + (25 - Math.min(25, x.p.age || 25)) + Math.random() * 4 : allStarBatScore(x.p) }));
  const pits = pool.filter(x => isPitcherPos(x.p.pos)).map(x => ({ ...x, sc: futures ? pitcherOvr(x.p) + (25 - Math.min(25, x.p.age || 25)) + Math.random() * 4 : allStarPitScore(x.p) }));
  const taken = new Set();
  const best = (arr, f) => { const c = arr.filter(x => !taken.has(x.p.id) && f(x)).sort((a, b) => b.sc - a.sc)[0]; if (c) taken.add(c.p.id); return c; };
  const out = [];
  ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"].forEach(pos => {
    const of = ["LF", "CF", "RF"];
    const c = best(bats, x => x.p.pos === pos) || (of.includes(pos) ? best(bats, x => of.includes(x.p.pos)) : null) || best(bats, () => true);
    if (c) out.push({ ...c, slot: pos, starter: true });
  });
  { const c = best(bats, () => true); if (c) out.push({ ...c, slot: "DH", starter: true }); }
  for (let i = 0; i < (futures ? 5 : 7); i++) { const c = best(bats, () => true); if (c) out.push({ ...c, slot: c.p.pos, starter: false }); }
  for (let i = 0; i < (futures ? 5 : 6); i++) { const c = best(pits, x => x.p.pos === "SP"); if (c) out.push({ ...c, slot: "SP", starter: i === 0 }); }
  for (let i = 0; i < (futures ? 5 : 7); i++) { const c = best(pits, x => x.p.pos !== "SP"); if (c) out.push({ ...c, slot: c.p.pos, starter: false }); }
  return out;
}
function allStarCheck(today) {
  const y = state.seasonYear;
  if (!allStarBreakOn(y) || formatYmd(today) <= formatYmd(allStarDate(y))) return;
  if (!state.allStarDone || typeof state.allStarDone !== "object") state.allStarDone = {};
  if (state.allStarDone[y]) return;
  state.allStarDone[y] = true;
  runAllStar(y);
}
/* ---------- 국제대회 소집 (9월): 아시안게임(2026·2030…) · 올림픽(2028·2032…) ----------
   팀마다 1~3명 소집 (한 팀에서 미필은 최대 1명) → 약 2주 뒤 결과. 메달(병역 특례)에 성공하면 소집된 미필 선수 전원 면제
   면제(메달) 확률: 아시안게임 약 80% · 올림픽 약 50% (대회마다 ±5% 흔들림) */
const INTL_RESULT_DAYS = 16;
function intlEventKind(year) { return year % 4 === 2 ? "AG" : year % 4 === 0 ? "OLY" : null; }
const intlEventName = k => (k === "AG" ? "아시안게임" : "올림픽");
function intlCallDate(year) { return new Date(year, 8, 1); }
function intlCandidates(t) {
  return (t.roster || []).filter(p => p.level === "1군" && !p.isForeign && (p.nationality || "대한민국") === "대한민국" && !isHurt(p) && p.military !== "복무중")
    .sort((a, b) => getPlayerOvrMetrics(b).current2080 - getPlayerOvrMetrics(a).current2080);
}
function intlCallUp(year, kind) {
  const ev = { year, kind, called: [], done: false, start: formatYmd(getCurrentSeasonDate()) };
  state.teams.forEach(t => {
    const want = rand(1, 3);
    let mil = 0;
    const picks = [];
    // 상위권 선수 중에서 뽑되, 순서를 조금 섞어 매번 같은 선수만 뽑히지 않게
    const pool = intlCandidates(t).slice(0, 8).map(p => ({ p, k: getPlayerOvrMetrics(p).current2080 + rand(-6, 6) })).sort((a, b) => b.k - a.k).map(x => x.p);
    for (const p of pool) {
      if (picks.length >= want) break;
      if (p.military === "미필") { if (mil >= 1) continue; mil++; }
      picks.push(p);
    }
    picks.forEach(p => {
      ev.called.push({ id: p.id, teamId: t.id, name: p.name, pos: p.pos, mil: p.military === "미필" });
      // 소집 기간: 부상자처럼 출전 불가 (부상자 명단 등록 가능) · 이름 옆 태극 문양
      p.injury = { name: `${intlEventName(kind)} 대표팀 소집`, part: "", daysLeft: INTL_RESULT_DAYS, total: INTL_RESULT_DAYS, rec: 10, il: 0, ilLeft: 0, severe: false, intl: year };
    });
    if (picks.length) { try { if (!t.isUser) autoManageTeamEntries(t); ensureTeamLineup(t); } catch (e) { console.warn(e); } }
  });
  if (!state.intlEvents || typeof state.intlEvents !== "object") state.intlEvents = {};
  state.intlEvents[year] = ev;
  const user = getUserTeam();
  const mine = ev.called.filter(c => c.teamId === user.id);
  const nm = intlEventName(kind);
  pushLeagueNews("국제대회", { 선수: `${year} ${nm} 야구 대표팀 ${ev.called.length}명 소집 · 미필 ${ev.called.filter(c => c.mil).length}명` });
  if (mine.length) pushLeagueNews("국제대회", { 선수: `${user.name} ${nm} 대표팀 소집: ${mine.map(c => `${c.name}(${c.pos}${c.mil ? "·미필" : ""})`).join(", ")}` });
  try { notify(`🇰🇷 ${year} ${nm} 야구 대표팀 소집!\n우리 팀: ${mine.length ? mine.map(c => `${c.name}${c.mil ? " (미필)" : ""}`).join(", ") : "없음"}\n소집 기간(약 2주)에는 출전할 수 없고, 선수단에서 부상자 명단(IL)에 올릴 수 있어요.\n메달을 따면 미필 선수는 병역 면제!`); } catch (_) {}
}
function intlResolve(year) {
  const ev = state.intlEvents && state.intlEvents[year];
  if (!ev || ev.done) return;
  ev.done = true;
  const base = ev.kind === "AG" ? 0.8 : 0.5;
  const chance = Math.max(0, Math.min(1, base + (Math.random() - 0.5) * 0.1));
  ev.medal = Math.random() < chance;
  ev.result = ev.kind === "AG" ? (ev.medal ? "금메달" : ["은메달", "동메달", "노메달"][rand(0, 2)]) : (ev.medal ? ["금메달", "은메달", "동메달"][rand(0, 2)] : "노메달");
  const nm = intlEventName(ev.kind);
  const exempted = [];
  if (ev.medal) ev.called.filter(c => c.mil).forEach(c => {
    const t = state.teams.find(x => x.id === c.teamId);
    const p = t && t.roster.find(x => x.id === c.id);
    if (p && p.military === "미필") { grantMilitaryExemption(p, `${year} ${nm} ${ev.result}`); exempted.push({ name: p.name, teamId: t.id }); }
  });
  ev.exempted = exempted;
  // 대표팀 복귀: 소집 표시 해제 (부상자 명단에 올린 내 선수는 직접 엔트리 등록)
  ev.called.forEach(c => {
    const t = state.teams.find(x => x.id === c.teamId);
    const p = t && t.roster.find(x => x.id === c.id);
    if (!p || !p.injury || p.injury.intl !== year) return;
    if (p.level === "IL" && t.isUser) { p.injury.daysLeft = 0; p.injury.ilLeft = 0; p.injury.readyNoticed = true; }
    else { p.injury = null; if (p.level === "IL") { p.level = "2군"; p.squad = "SECOND"; } }
  });
  pushLeagueNews("국제대회", { 선수: `${year} ${nm} 야구 대표팀 ${ev.result}${ev.medal ? ` · 병역 특례 ${exempted.length}명` : " · 병역 특례 없음"}` });
  const user = getUserTeam();
  const mineEx = exempted.filter(x => x.teamId === user.id);
  const mineMil = ev.called.filter(c => c.teamId === user.id && c.mil);
  if (mineEx.length) (state.seasonSummaryExtra = state.seasonSummaryExtra || []).push(`🎖️ ${nm} ${ev.result} · ${mineEx.map(x => x.name).join(", ")} 병역 면제`);
  try { notify(`🏅 ${year} ${nm} 야구: ${ev.result}!${mineEx.length ? `\n우리 팀 ${mineEx.map(x => x.name).join(", ")} 병역 면제!` : mineMil.length ? `\n아쉽게도 ${mineMil.map(c => c.name).join(", ")}은(는) 면제를 받지 못했어요.` : ""}`); } catch (_) {}
}
// 매일: 9월 1일 이후 첫 경기일에 소집, 16일 뒤 결과 (정규시즌이 먼저 끝나면 그때 결과)
function intlEventCheck(today) {
  const y = state.seasonYear, kind = intlEventKind(y);
  if (!kind) return;
  let ev = state.intlEvents && state.intlEvents[y];
  if (!ev) { if (formatYmd(today) < formatYmd(intlCallDate(y))) return; intlCallUp(y, kind); ev = state.intlEvents[y]; intlCountServiceDay(ev); return; }
  if (!ev.done) intlCountServiceDay(ev);
  if (!ev.done) { const [sy0, sm0, sd0] = String(ev.start).split("-").map(Number); const d0 = new Date(sy0, sm0 - 1, sd0); if ((today - d0) / 86400000 >= INTL_RESULT_DAYS) intlResolve(y); }
}
// 소집 기간에도 FA 등록일수(서비스 일수)는 경기일마다 계속 쌓임 (IL에 올려도 동일)
function intlCountServiceDay(ev) {
  if (!ev || ev.done) return;
  const day = state.gamesPlayed || 0;
  ev.called.forEach(c => {
    const t = state.teams.find(x => x.id === c.teamId);
    const p = t && t.roster.find(x => x.id === c.id);
    if (!p || !p.injury || p.injury.intl !== ev.year || p.intlSvcDay === day) return;
    p.intlSvcDay = day;
    p.serviceDays = (p.serviceDays || 0) + 1;
  });
}
function intlResolvePending() {
  const ev = state.intlEvents && state.intlEvents[state.seasonYear];
  if (ev && !ev.done) intlResolve(state.seasonYear);
}

function runAllStar(y) {
  const { dream, nanum } = allStarSides();
  const user = getUserTeam();
  const asD = allStarDate(y), fuD = new Date(y, asD.getMonth(), asD.getDate() - 1);
  const lbl = d => `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}(${WEEKDAY_KO[d.getDay()]})`;
  const pack = arr => arr.map(x => ({ id: x.p.id, name: x.p.name, teamId: x.t.id, slot: x.slot, starter: x.starter }));
  // 퓨처스: 명단만
  const fD = allStarPick(dream, true), fN = allStarPick(nanum, true);
  [...fD, ...fN].forEach(x => { (x.p.futuresAllStarYears = x.p.futuresAllStarYears || []).push(y); });
  const myF = [...fD, ...fN].filter(x => x.t === user);
  pushLeagueNews("올스타", { 선수: `${y} 퓨처스 올스타 명단 발표${myF.length ? ` · ${user.name} ${myF.length}명 선정: ${myF.map(x => x.p.name).join(", ")}` : ` · ${user.name} 선정 선수 없음`}` }, lbl(fuD));
  // 1군 올스타
  const D = allStarPick(dream, false), N = allStarPick(nanum, false);
  [...D, ...N].forEach(x => { (x.p.allStarYears = x.p.allStarYears || []).push(y); });
  const mine = [...D, ...N].filter(x => x.t === user);
  pushLeagueNews("올스타", { 선수: `${y} 올스타 명단 발표${mine.length ? ` · ${user.name} ${mine.length}명 선정: ${mine.map(x => `${x.p.name}${x.starter ? "(베스트)" : ""}`).join(", ")}` : ` · ${user.name} 선정 선수 없음`}` }, lbl(asD));
  // 경기: 베스트 타자·투수 능력 차이 + 운
  const power = arr => { const b = arr.filter(x => !isPitcherPos(x.p.pos)), pt = arr.filter(x => isPitcherPos(x.p.pos)); const avg = (a, f) => a.length ? a.reduce((s, x) => s + f(x.p), 0) / a.length : 50; return avg(b, batterOvr) - avg(pt, pitcherOvr) * 0.3; };
  const runs = (me, opp) => { let r = 0; for (let i = 0; i < 9; i++) if (Math.random() < 0.38 + (power(me) - power(opp)) * 0.006) r += Math.random() < 0.3 ? rand(2, 4) : 1; return r; };
  let sd = runs(D, N), sn = runs(N, D);
  if (sd === sn) { if (Math.random() < 0.5) sd++; else sn++; }
  const win = sd > sn ? D : N;
  const wb = win.filter(x => !isPitcherPos(x.p.pos));
  const mvp = wb.map(x => ({ x, w: Math.random() * (batterOvr(x.p) + (x.starter ? 15 : 0)) })).sort((a, b) => b.w - a.w)[0]?.x;
  if (mvp) { mvp.p.awards = mvp.p.awards || []; mvp.p.awards.push(`${y} 올스타전 MVP`); }
  const derbyPool = [...D, ...N].filter(x => !isPitcherPos(x.p.pos)).sort((a, b) => (b.p.power || 50) - (a.p.power || 50)).slice(0, 8);
  const derby = derbyPool.map(x => ({ x, hr: Math.max(0, Math.round(((x.p.power || 50) - 30) / 5 + rand(-3, 4))) })).sort((a, b) => b.hr - a.hr)[0];
  const rec = { year: y, dream: pack(D), nanum: pack(N), fDream: pack(fD), fNanum: pack(fN), sd, sn, mvp: mvp ? { name: mvp.p.name, teamId: mvp.t.id } : null, derby: derby ? { name: derby.x.p.name, teamId: derby.x.t.id, hr: derby.hr } : null };
  if (!Array.isArray(state.allStarHistory)) state.allStarHistory = [];
  state.allStarHistory = [rec, ...state.allStarHistory.filter(h => h.year !== y)].slice(0, 30);
  pushLeagueNews("올스타", { 선수: `${y} 올스타전 드림 ${sd} : ${sn} 나눔${mvp ? ` · MVP ${mvp.p.name}(${teamShort(mvp.t)})` : ""}${derby ? ` · 홈런더비 ${derby.x.p.name} ${derby.hr}개` : ""}` }, lbl(asD));
  if (mine.length) {
    user.fanInterest = Math.min(100, (user.fanInterest ?? 50) + Math.min(3, Math.ceil(mine.length / 2)));
    (state.seasonSummaryExtra = state.seasonSummaryExtra || []).push(`🌟 올스타 ${mine.length}명 선정 (${mine.map(x => x.p.name).join(", ")})${mvp && mvp.t === user ? ` · ${mvp.p.name} 올스타전 MVP` : ""}`);
  }
  if (myF.length) (state.seasonSummaryExtra = state.seasonSummaryExtra || []).push(`⭐ 퓨처스 올스타 ${myF.length}명 선정`);
  try { notify(`🌟 ${y} 올스타전: 드림 ${sd} : ${sn} 나눔${mvp ? ` · MVP ${mvp.p.name}` : ""} · 우리 팀 올스타 ${mine.length}명, 퓨처스 올스타 ${myF.length}명`); } catch (_) {}
}
function allStarHtml() {
  const list = state.allStarHistory || [];
  if (!list.length) return `<div class="section-title mt-10">올스타전</div><div class="sub-info">아직 올스타전 기록이 없습니다. (7월 둘째 토요일 개최)</div>`;
  const uid = getUserTeam().id;
  const nm = r => { const t = getTeamById(r.teamId); return `<span class="${r.teamId === uid ? "as-mine" : ""}">${r.starter ? "<b>" : ""}${esc(r.name)}${r.starter ? "</b>" : ""} <span class="sub-info">${esc(r.slot)}·${esc(t ? teamShort(t) : "")}</span></span>`; };
  const side = (label, arr) => `<div class="as-side"><div class="as-side-h">${label}</div>${arr.map(nm).join("")}</div>`;
  const last = list[0];
  return `<div class="section-title mt-10">올스타전</div>
    <div class="tx-item"><div><strong>${last.year} 올스타전</strong> 드림 <b>${last.sd}</b> : <b>${last.sn}</b> 나눔</div>
      <div class="tx-meta">${last.mvp ? `MVP ${esc(last.mvp.name)}` : ""}${last.derby ? ` · 홈런더비 ${esc(last.derby.name)} (${last.derby.hr}개)` : ""} · 굵은 글씨는 베스트, 노란색은 우리 팀</div>
      <div class="as-grid">${side("드림 올스타", last.dream)}${side("나눔 올스타", last.nanum)}</div>
      <details class="mt-6"><summary class="sub-info">퓨처스 올스타 명단 (경기는 진행하지 않음)</summary><div class="as-grid">${side("드림", last.fDream || [])}${side("나눔", last.fNanum || [])}</div></details>
    </div>
    ${list.slice(1).map(h => `<div class="tx-item"><div><strong>${h.year}</strong> 드림 ${h.sd} : ${h.sn} 나눔</div><div class="tx-meta">${h.mvp ? `MVP ${esc(h.mvp.name)}` : ""}${h.derby ? ` · 홈런더비 ${esc(h.derby.name)}` : ""}</div></div>`).join("")}`;
}
function forcedEnlistCheck(date = getCurrentSeasonDate()) {
  const end = new Date(date.getFullYear(), date.getMonth() + ACTIVE_DUTY_MONTHS, 1);
  state.teams.forEach(t => {
    let n = 0;
    t.roster.forEach(p => {
      if (p.isForeign || p.military !== "미필" || manAgeOn(p, date) < FORCED_ENLIST_AGE) return;
      p.military = "복무중"; p.militaryBranch = "현역";
      p.militaryEndYear = end.getFullYear(); p.militaryEndMonth = end.getMonth() + 1;
      const wasFirst = p.level === "1군";
      delete p.sangmuApply;
      addCareerEvent(p, "현역 입대", t, date.getFullYear());
      // 병역 관리 실패 페널티: 팬 관심도 · 구단주 신뢰 하락 (주전급·1군 선수면 더 크게)
      const core = wasFirst || getPlayerOvrMetrics(p).current2080 >= 55;
      const fanHit = core ? 3 : 2, trustHit = core ? 4 : 2;
      t.fanInterest = Math.max(0, (t.fanInterest ?? 50) - fanHit);
      p.level = "군보류"; p.squad = "MILITARY";
      if (t.isUser) {
        pushLeagueNews("영입", { 팀: t.name, 선수: `${p.name}(${p.pos}) 만 ${FORCED_ENLIST_AGE}세 미필 · 현역 입대 (${p.militaryEndYear}년 ${p.militaryEndMonth}월 전역 예정) — 병역 관리 실패에 팬·구단주 실망`, 금액: "" });
        notify(`🪖 ${p.name} 선수가 만 ${FORCED_ENLIST_AGE}세가 되어 현역으로 입대했습니다 (${p.militaryEndYear}년 ${p.militaryEndMonth}월 전역 예정). 병역 관리 실패로 팬 관심도 -${fanHit}, 구단주 신뢰 -${trustHit}.`);
      }
      adjustOwnerTrust(t, -trustHit);
      n++;
    });
    if (n) { ensureTeamLineup(t); t.rating = calcTeamRating(t); }
  });
}
// 예전 이름 호환
function forcedEnlistAtSeasonStart() { forcedEnlistCheck(getCurrentSeasonDate()); }
function sangmuMidDischarge() {
  const d = getCurrentSeasonDate();
  const mo = d.getMonth() + 1;
  state.teams.forEach(t => t.roster.forEach(p => {
    if (p.military === "복무중" && p.militaryEndMonth && p.militaryEndYear && (state.seasonYear > p.militaryEndYear || (state.seasonYear === p.militaryEndYear && mo >= p.militaryEndMonth))) {
      p.military = "군필"; delete p.militaryEndYear; delete p.militaryEndMonth;
      if (p.level === "군보류") { p.level = "2군"; p.squad = "SECOND"; }
      if (t.isUser) pushLeagueNews("영입", { 팀: t.name, 선수: `${p.name}(${p.pos}) ${p.militaryBranch || "상무"} 전역 · 2군 합류`, 금액: "" });
    }
  }));
  // 무소속 상무 선수: 전역하면 자유계약 시장으로
  const sm = sangmuTeam();
  if (sm && Array.isArray(sm.roster)) {
    sm.roster = sm.roster.filter(p => {
      if (!(p.militaryEndYear && (state.seasonYear > p.militaryEndYear || (state.seasonYear === p.militaryEndYear && mo >= (p.militaryEndMonth || 6))))) return true;
      p.military = "군필"; delete p.militaryEndYear; delete p.militaryEndMonth; delete p.sangmuFree;
      p.level = "2군"; p.squad = "SECOND";
      if (!Array.isArray(state.freeAgentPool)) state.freeAgentPool = [];
      state.freeAgentPool.unshift({ player: p, askWon: Math.max(MIN_SALARY_WON, p.salaryWon || MIN_SALARY_WON), since: `${formatGameDateLabel(state.seasonYear, state.gamesPlayed)} 상무 전역` });
      pushLeagueNews("영입", { 팀: "상무", 선수: `${p.name}(${p.pos}) 전역 · 자유계약 시장 등록`, 금액: "" });
      return false;
    });
  }
}
function toggleSangmuApply(pid) {
  const p = getUserTeam().roster.find(x => x.id === pid);
  if (!p) return;
  p.sangmuApply = !p.sangmuApply;
  saveToStorage(); renderDraftTab();
}
function sangmuPanelHtml() {
  const user = getUserTeam();
  const serving = user.roster.filter(p => p.military === "복무중");
  const cands = sangmuCandidates(user).sort((a, b) => b.age - a.age);
  const sm = futuresExtraTeams().find(t => t.extra === "SANGMU");
  return `<div class="section-title mt-10">상무 지원</div>
    <div class="sub-info mb-6">만 ${SANGMU_AGE_MAX}세 이하 미필 선수가 지원할 수 있어요. 다음 시즌이 시작될 때 결과가 나오고, 합격하면 1월에 입대해 다음 해 6월에 전역해요(약 18개월). 복무 중에는 퓨처스리그 상무 팀에서 뛰며 성장 보너스를 받아요. 우리 구단 합격자는 해마다 1~4명(랜덤)이고, 실력이 좋을수록 유리해요.</div>
    <div class="sub-info mb-6">상무 퓨처스 ${sm ? `${sm.w}승 ${sm.l}패` : "-"} · 우리 구단 복무 ${serving.length}명${serving.length ? ` (${serving.map(p => `${esc(p.name)} ${p.militaryEndYear || ""}${p.militaryEndMonth ? `.${p.militaryEndMonth}` : ""} 전역`).join(", ")})` : ""}</div>
    ${cands.length ? cands.map(p => { const m = getPlayerOvrMetrics(p); return actRowHtml(`<div><b>${esc(p.name)}</b> <span class="sub-info">${esc(p.pos)} · ${p.age}세 · ${esc(p.level)}</span></div>
      <div class="trade-meta">현재 ${m.current2080} · 잠재 ${m.potential2080}</div>`,
      `<button class="${p.sangmuApply ? "btn-main" : "btn-sub"}" onclick="toggleSangmuApply('${p.id}')">${p.sangmuApply ? "지원함 ✓" : "지원"}</button>`); }).join("") : `<div class="sub-info">지원할 수 있는 미필 선수가 없어요.</div>`}`;
}
function futuresCanPlay(st) {
  const pool = futuresRoster(st);
  const pit = pool.filter(p => isPitcherPos(p.pos)).length;
  return pit >= 5 && pool.length - pit >= 9;
}
function sangmuOwnerOf(p) { return (state.teams || []).find(t => t.roster.includes(p)) || null; }
function allUsedPlayerNames() {
  return new Set([...(((state.futuresExtra || []).find(t => t.extra === "SANGMU") || {}).roster || []).map(p => p.name), ...(state.teams || []).flatMap(t => t.roster.map(p => p.name)), ...((ulsanTeam && state.futuresExtra) ? (state.futuresExtra.find(t => t.extra === "ULSAN") || {}).roster || [] : []).map(p => p.name)]);
}
// 울산 선수 생성: 프로에서 기회를 못 받은 젊은 선수 + 재도전하는 베테랑
function makeUlsanPlayer(pos, used, i) {
  const p = generatePlayer(pos, used, 70 + i, null);
  const vet = Math.random() < 0.35;
  setAgeWithBirth(p, vet ? rand(28, 34) : rand(20, 27));
  setPlayerOverallTarget(p, vet ? rand(38, 50) : rand(32, 47));
  p.potential = vet ? Math.min(p.potential, sampleNormal(45, 6, 30, 60)) : sampleNormal(50, 9, 30, 75);
  p.military = p.age >= 26 && Math.random() < 0.7 ? "군필" : "미필";
  p.level = "2군"; p.squad = "SECOND";
  p.salaryWon = MIN_SALARY_WON;
  p.ulsanSince = curSeasonYear();
  ensurePlayerShape(p, i, null);
  return p;
}
function refillUlsanRoster(u) {
  const used = allUsedPlayerNames();
  u.roster.forEach(p => used.add(p.name));
  const need = posList => posList.forEach((pos, i) => u.roster.push(makeUlsanPlayer(pos, used, u.roster.length + i)));
  const cnt = cond => u.roster.filter(cond).length;
  const pitchers = cnt(p => isPitcherPos(p.pos)), catchers = cnt(p => p.pos === "C");
  const want = [];
  for (let i = pitchers; i < 16; i++) want.push(i % 2 ? "RP" : "SP");
  for (let i = catchers; i < 3; i++) want.push("C");
  const fieldPos = ["SS", "2B", "3B", "1B", "CF", "LF", "RF", "SS", "2B", "3B", "CF", "1B", "LF", "RF", "DH"];
  let k = 0;
  while (u.roster.length + want.length < ULSAN_ROSTER_SIZE) want.push(fieldPos[k++ % fieldPos.length]);
  need(want);
  // 외국인 최대 4명 (아시아 3 + 기타 1). 연봉 총액 10만 달러 이하
  let foreign = u.roster.filter(p => p.isForeign).length;
  const domesticPit = () => u.roster.filter(p => !p.isForeign && isPitcherPos(p.pos));
  while (foreign < ULSAN_FOREIGN_MAX) {
    const pool = foreign % 2 === 0 ? domesticPit() : u.roster.filter(p => !p.isForeign && !isPitcherPos(p.pos) && p.pos !== "C");
    const p = pool[rand(0, pool.length - 1)];
    if (!p) break;
    makeForeignPlayer(p, foreign === 3 ? "REG" : "ASIA", used);
    setPlayerOverallTarget(p, rand(42, 52));
    p.salaryWon = rand(6, 13) * 10000000;
    p.contract = { years: 1, salary: p.salaryWon, option: null };
    foreign++;
  }
  u.roster.forEach((p, i) => { if (!p.number) p.number = i + 1; });
}
function ulsanFeeWon(p) {
  if (p.isForeign) return Math.max(5000000, Math.round((p.salaryWon || 0) / 10 / 1000000) * 1000000); // 외국인: 월급 1개월 수준
  const m = getPlayerOvrMetrics(p);
  return Math.round((30000000 + Math.max(0, m.current2080 - 35) * 4000000 + Math.max(0, m.potential2080 - 50) * 2000000) / 1000000) * 1000000;
}
function ulsanMovesLeft() {
  const u = ulsanTeam();
  if (!u.moves || u.moves.year !== state.seasonYear) u.moves = { year: state.seasonYear, n: 0 };
  return Math.max(0, ULSAN_MOVE_LIMIT - u.moves.n);
}
function ulsanWindowOpen() { return isTradeWindowOpen(); }
function ulsanMoveBlock(team, p) {
  if (!ulsanWindowOpen()) return "울산 선수 영입은 포스트시즌이 끝난 다음 날부터 7월 31일까지만 할 수 있어요.";
  if (ulsanMovesLeft() <= 0) return `올해 울산에서 1군 구단으로 갈 수 있는 인원(${ULSAN_MOVE_LIMIT}명)이 다 찼어요.`;
  const c = canSignPlayer(team, p);
  if (!c.ok) return c.reason;
  return foreignTeamCapBlock(team, p.salaryWon || MIN_SALARY_WON, p) || "";
}
function doUlsanMove(team, p) {
  const u = ulsanTeam();
  const fee = ulsanFeeWon(p);
  u.roster = u.roster.filter(x => x.id !== p.id);
  ulsanMovesLeft(); u.moves.n += 1;
  team.tradeCashWon = (team.tradeCashWon || 0) + fee;
  const sal = p.isForeign ? p.salaryWon : Math.max(MIN_SALARY_WON, Math.round((MIN_SALARY_WON + fee * 0.4) / 1000000) * 1000000);
  addCareerEvent(p, `${ulsanName()} 입단`, { name: ulsanName() }, p.ulsanSince || state.seasonYear);
  delete p.ulsanSince;
  addPlayerToTeam(team, p, sal, `${ulsanName()}에서 이적`);
  ensureTeamBoardAndBudget(team);
  pushLeagueNews("영입", { 팀: team.name, 선수: `${p.name}(${p.pos}) ← ${ulsanName()} · 이적료 ${formatWon(fee)}`, 금액: salaryText(p), 출신지역: "", 출신고: "", 출신대: "" });
  return fee;
}
function signUlsanPlayer(pid) {
  const team = getUserTeam(), u = ulsanTeam();
  const p = u.roster.find(x => x.id === pid);
  if (!p) return;
  const block = ulsanMoveBlock(team, p);
  if (block) { notify(block); return; }
  const fee = ulsanFeeWon(p);
  if (!confirm(`${p.name}(${p.pos} · ${p.age}세)을(를) ${ulsanName()}에서 데려올까요?\n\n이적료 ${formatWon(fee)} (예산에서 빠짐)\n올해 남은 울산 이적 인원: ${ulsanMovesLeft()}명\n\n영입 선수는 2군에 등록됩니다.`)) return;
  doUlsanMove(team, p);
  refillUlsanRoster(u);
  if (detailCtx.faView && detailCtx.faView.kind === "ULSAN") { detailCtx.faView = null; showView("market"); switchMarketSubTab("ULSAN"); }
  saveNow(); renderAll();
  notify(`${p.name} 영입 완료! 이적료 ${formatWon(fee)}을 냈고 2군에 등록됐어요.`);
}
// AI 구단: 매주, 2군 평균보다 확실히 나은 울산 선수가 있으면 가끔 영입
function aiUlsanWeekly() {
  const u = ulsanTeam();
  if (!u || !ulsanWindowOpen() || ulsanMovesLeft() <= 0 || Math.random() > 0.25) return;
  const best = [...u.roster].sort((a, b) => getPlayerOvrMetrics(b).current2080 - getPlayerOvrMetrics(a).current2080).slice(0, 3);
  for (const t of [...state.teams].filter(t => !t.isUser).sort(() => Math.random() - 0.5)) {
    const two = t.roster.filter(x => x.level === "2군");
    const avg = two.length ? two.reduce((a, x) => a + getPlayerOvrMetrics(x).current2080, 0) / two.length : 40;
    const pick = best.find(p => getPlayerOvrMetrics(p).current2080 >= avg + 4 && !ulsanMoveBlock(t, p) && aiCapFits(t, capAddOf([p])));
    if (pick) { doUlsanMove(t, pick); refillUlsanRoster(u); return; }
  }
}
// 오프시즌: 나이 +1, 기록 정리, 35세 이상·부진 선수 정리 후 새 선수로 채움
function ulsanNewSeason() {
  const u = ulsanTeam();
  if (!u) return;
  u.w = 0; u.l = 0;
  futuresExtraTeams().forEach(t => { t.w = 0; t.l = 0; });
  const smt = sangmuTeam();
  ((smt && smt.roster) || []).forEach(p => { p.age = (p.age || 25) + 1; p.lastStats2 = { ...(p.stats2 || createEmptyStats()) }; p.stats2 = createEmptyStats(); p.recentPitchLog3d = []; if (p.injury) p.injury = null; });
  u.roster.forEach(p => { p.age = (p.age || 25) + 1; p.lastStats2 = { ...(p.stats2 || createEmptyStats()) }; p.stats2 = createEmptyStats(); p.recentPitchLog3d = []; if (p.injury) p.injury = null; });
  u.roster = u.roster.filter(p => {
    const m = getPlayerOvrMetrics(p);
    if (p.age >= 35) return false;
    if (!p.isForeign && m.current2080 < 32 && Math.random() < 0.5) return false;
    return Math.random() > 0.12; // 일부는 스스로 떠남
  });
  refillUlsanRoster(u);
}
// ===== 프런트 › 구단 정보: 상무·울산 편집 =====
function futuresExtraEditorHtml(x) {
  if (!x) return "";
  const isU = x.extra === "ULSAN";
  const pool = isU ? x.roster || [] : sangmuPlayers();
  const parks = futuresStadiumList();
  const parkCur = x.city || (isU ? "울산 문수야구장" : "문경 상무 야구장");
  const colors = [...(x.colors || (isU ? [...ULSAN_COLORS] : [...SANGMU_COLORS]))];
  while (colors.length < 3) colors.push("#FFFFFF");
  const roster = [...pool].sort((a, b) => (isPitcherPos(a.pos) - isPitcherPos(b.pos)) || getPlayerOvrMetrics(b).current2080 - getPlayerOvrMetrics(a).current2080).map(p => {
    const m = getPlayerOvrMetrics(p);
    const owner = isU ? null : sangmuOwnerOf(p);
    return actRowHtml(`<div>${isU ? `<input type="text" class="fx-name" maxlength="12" value="${esc(p.name)}" onchange="fxRenamePlayer('${p.id}', this.value)" />` : `<b>${esc(p.name)}</b>`}
      <span class="sub-info">${esc(p.pos)} · ${p.age}세${p.isForeign ? ` · ${esc(p.nationality)}` : ""}${!isU ? ` · ${owner ? esc(owner.name) : "무소속"} · ${p.militaryEndYear || ""}${p.militaryEndMonth ? `.${p.militaryEndMonth}` : ""} 전역` : ""}</span></div>
      <div class="trade-meta">현재 ${m.current2080} · 잠재 ${m.potential2080}</div>`,
      isU ? `<button class="btn-sub" onclick="fxReleaseUlsan('${p.id}')">방출</button>` : "");
  }).join("");
  return `<div class="section-title">${esc(x.name)} <span class="sub-info">${isU ? "독립구단" : "국군체육부대"} · 퓨처스 ${x.w}승 ${x.l}패</span></div>
    <div class="grid-2">
      <div class="field"><label for="fxName">구단명</label><input type="text" id="fxName" maxlength="20" value="${esc(x.name)}" /></div>
      <div class="field"><label for="fxPark">홈구장</label><select id="fxPark">${stadiumOptionsHtml(parks, parkCur)}</select></div>
      <div class="field"><label for="fxMgr">감독 이름</label><input type="text" id="fxMgr" maxlength="12" value="${esc(x.managerName || "")}" placeholder="예: 김감독" /></div>
    </div>
    <div class="sub-sec-label">구단 대표 색상 (1·2·3 색상)</div>
    <div class="color-row">${[1, 2, 3].map(i => `<div class="hex-field"><span class="hex-swatch" id="fxCSw${i}" style="background:${esc(normalizeHex(colors[i - 1]) || "transparent")}"></span><input type="text" id="fxC${i}" class="hex-input" maxlength="7" placeholder="#FFFFFF" aria-label="구단 색상 ${i}" value="${esc(String(colors[i - 1] || "").toUpperCase())}" oninput="onHexColorInput(${i}, 'fxC')" /></div>`).join("")}</div>
    <button class="btn-main btn-block mt-10" onclick="saveFuturesExtra('${x.extra}')">${esc(x.name)} 정보 저장</button>
    <div class="section-title mt-10">선수단 ${pool.length}명</div>
    <div class="sub-info mb-6">${isU ? `선수 이름을 바로 고칠 수 있어요. 방출하면 새 선수가 입단해 ${ULSAN_ROSTER_SIZE}명을 맞춰요. 외국인 ${pool.filter(p => p.isForeign).length}/${ULSAN_FOREIGN_MAX}명.` : "상무 선수는 원소속 구단 선수예요. 이름·능력은 각 구단 선수단에서 고칠 수 있어요."}</div>
    ${roster || `<div class="sub-info">선수가 없어요.</div>`}`;
}
function saveFuturesExtra(kind) {
  const x = futuresExtraTeams().find(t => t.extra === kind);
  if (!x) return;
  const name = getVal("fxName").trim();
  if (!name) { notify("구단명을 입력해 주세요."); return; }
  if (state.teams.some(t => t.name === name) || (state.secondTeams || []).some(t => t.name === name) || futuresExtraTeams().some(t => t !== x && t.name === name)) { notify("다른 구단과 같은 이름은 쓸 수 없어요."); return; }
  x.name = name;
  x.city = getVal("fxPark") || x.city;
  x.managerName = getVal("fxMgr").trim();
  const prevC = x.colors || ["#333333", "#999999", "#ffffff"];
  const bad = [1, 2, 3].filter(i => !normalizeHex(getVal(`fxC${i}`)));
  if (bad.length) { notify(`색상 ${bad.join(", ")}번의 HEX 코드가 올바르지 않아요. 예: #1A2B3C`); return; }
  x.colors = [1, 2, 3].map(i => normalizeHex(getVal(`fxC${i}`)) || prevC[i - 1]);
  saveToStorage(); renderAll();
  notify(`${name} 정보를 저장했어요.`);
}
function fxRenamePlayer(pid, v) {
  const p = (ulsanTeam().roster || []).find(x => x.id === pid);
  const n = String(v || "").trim();
  if (!p || !n) return;
  p.name = n; saveToStorage();
}
function fxReleaseUlsan(pid) {
  const u = ulsanTeam();
  const p = u.roster.find(x => x.id === pid);
  if (!p || !confirm(`${p.name}을(를) ${u.name}에서 방출할까요? 빈자리는 새 선수로 채워져요.`)) return;
  u.roster = u.roster.filter(x => x.id !== pid);
  refillUlsanRoster(u);
  saveToStorage(); renderAll();
}
// 트레이드 선수 목록 접힘 상태 (다시 누르기 전까지 유지)
const tradeListOpen = (() => { try { return JSON.parse(localStorage.getItem("kbo_trade_list_open")) || { mine: true, theirs: true }; } catch (_) { return { mine: true, theirs: true }; } })();
function setTradeListOpen(k, v) { tradeListOpen[k] = !!v; try { localStorage.setItem("kbo_trade_list_open", JSON.stringify(tradeListOpen)); } catch (_) {} }
// 목록 한 줄: 왼쪽 정보 + 오른쪽 버튼(폭 고정)
function actRowHtml(left, right) {
  return `<div class="act-row"><div class="act-main">${left}</div><div class="act-btns">${right || ""}</div></div>`;
}
function ulsanMarketHtml() {
  const team = getUserTeam(), u = ulsanTeam();
  const open = ulsanWindowOpen(), left = ulsanMovesLeft();
  const ctx = scoutCtx(team);
  const st = p => {
    const s = p.stats2 || {};
    if (isPitcherPos(p.pos)) return s.ipOuts ? `${s.g}경기 ${(s.er * 27 / s.ipOuts).toFixed(2)} ${s.w}승${s.l}패${s.sv ? ` ${s.sv}세` : ""}` : "기록 없음";
    return s.ab ? `${s.g}경기 ${(s.h / s.ab).toFixed(3).replace(/^0/, "")} ${s.hr}홈런` : "기록 없음";
  };
  const rows = [...u.roster].sort((a, b) => getPlayerOvrMetrics(b).current2080 - getPlayerOvrMetrics(a).current2080).map(p => {
    const m = getPlayerOvrMetrics(p);
    const block = ulsanMoveBlock(team, p);
    return actRowHtml(`<div><b class="clickable-name" role="button" tabindex="0" onclick="openFaPlayerPage('ULSAN', ${u.roster.indexOf(p)})">${esc(p.name)}</b> <span class="sub-info">${esc(p.pos)} · ${p.age}세${p.isForeign ? ` · ${esc(p.nationality)}` : ""}</span>${scoutTagHtml(team, p, ctx)}</div>
      <div class="trade-meta">현재 ${m.current2080} · 잠재 ${m.potential2080} · 퓨처스 ${st(p)} · 이적료 ${formatWon(ulsanFeeWon(p))}</div>`,
      `<button class="${block ? "btn-sub" : "btn-main"}" ${block ? `title="${esc(block)}"` : ""} onclick="signUlsanPlayer('${p.id}')">영입</button>`);
  }).join("");
  return `<div class="sub-info mb-8">${ulsanName()}는 퓨처스리그에 참가하는 독립구단이에요. 1군 구단은 이적료를 내고 선수를 데려올 수 있어요.<br>
    선수 이름을 누르면 프로필을 볼 수 있어요.<br>영입 기간: 포스트시즌 끝난 다음 날 ~ 7월 31일 · ${open ? "<b class='money-pos'>지금 영입 가능</b>" : "<span class='res-loss'>지금은 영입 기간이 아니에요</span>"} · 올해 남은 이적 인원 <b>${left}/${ULSAN_MOVE_LIMIT}명</b> (리그 전체)</div>
    <div class="sub-info mb-8">선수단 ${u.roster.length}명 · 외국인 ${u.roster.filter(p => p.isForeign).length}/${ULSAN_FOREIGN_MAX}명 · 퓨처스 ${u.w}승 ${u.l}패</div>${rows}`;
}

// 영입/이적 › 상무: 복무 중인 선수 열람 전용 (이적·영입 불가, 이름 누르면 프로필)
function sangmuMarketHtml() {
  const user = getUserTeam();
  const sm = futuresExtraTeams().find(t => t.extra === "SANGMU");
  const st = p => {
    const s = p.stats2 || {};
    if (isPitcherPos(p.pos)) return s.ipOuts ? `${s.g}경기 ${(s.er * 27 / s.ipOuts).toFixed(2)} ${s.w}승${s.l}패${s.sv ? ` ${s.sv}세` : ""}` : "기록 없음";
    return s.ab ? `${s.g}경기 ${(s.h / s.ab).toFixed(3).replace(/^0/, "")} ${s.hr}홈런` : "기록 없음";
  };
  const list = sangmuPlayers().map(p => ({ p, t: sangmuOwnerOf(p) }))
    .sort((a, b) => getPlayerOvrMetrics(b.p).current2080 - getPlayerOvrMetrics(a.p).current2080);
  const pit = list.filter(x => isPitcherPos(x.p.pos)).length;
  const mine = list.filter(x => x.t && x.t.id === user.id).length;
  const rows = list.map(({ p, t }) => {
    const m = getPlayerOvrMetrics(p);
    const end = `${p.militaryEndYear || ""}${p.militaryEndMonth ? `.${p.militaryEndMonth}` : ""} 전역`;
    const open = t ? `openPlayerDetailPage(${t.id}, ${t.roster.indexOf(p)}, 'market')` : `openFaPlayerPage('SANGMU', ${sangmuFreeIdx(p)})`;
    return actRowHtml(`<div><b class="clickable-name" role="button" tabindex="0" onclick="${open}">${esc(p.name)}</b> <span class="sub-info">${esc(p.pos)} · ${p.age}세 · ${end}</span></div>
      <div class="trade-meta">현재 ${m.current2080} · 잠재 ${m.potential2080} · 퓨처스 ${st(p)}</div>`,
      !t ? `<span class="fa-tag is-pre">무소속</span>` : `<span class="${t.id === user.id ? "fa-tag is-asia" : "sub-info"}">${esc(t.id === user.id ? "우리 선수" : t.name)}</span>`);
  }).join("");
  return `<div class="sub-info mb-8">상무 선수는 각 구단 소속 그대로 병역을 이행 중이라 영입·이적할 수 없어요. 선수 이름을 누르면 프로필을 볼 수 있어요.</div>
    <div class="sub-info mb-8">선수단 ${list.length}명 (투수 ${pit} · 야수 ${list.length - pit}) · 우리 구단 ${mine}명 · 무소속 ${list.filter(x => !x.t).length}명 (기수마다 1명 · 전역하면 자유계약 시장으로) · 퓨처스 ${sm ? `${sm.w}승 ${sm.l}패` : "-"}</div>
    ${rows || `<div class="sub-info">복무 중인 선수가 없어요.</div>`}`;
}

// 퓨처스 개인 기록은 p.stats2 (1군 기록·통산과 분리)
function ensureStats2(p) { if (!p.stats2) p.stats2 = createEmptyStats(); return p.stats2; }
function futuresRoster(st) {
  if (st.extra === "SANGMU") return sangmuPlayers().filter(p => !p.injury);
  if (st.extra === "ULSAN") return (st.roster || []).filter(p => !p.injury);
  const ft = getFirstTeamByCode(st.firstTeamCode);
  return ft ? ft.roster.filter(p => p.level === "2군" && !p.injury) : [];
}
function pickFuturesStarter(st, pool) {
  ensureLineupSlots(st);
  const size = Math.max(1, Number(st.rotationSize) || 5);
  const byId = new Map(pool.map(p => [p.id, p]));
  const rested = p => !(p.recentPitchLog3d || []).some(l => { const d = (state.gamesPlayed || 0) - l.day; return l.pitches >= 50 && d >= 0 && d < 4; });
  for (let i = 0; i < size; i++) {
    const c = byId.get(st.rotation[((st.rotationIdx || 0) + i) % size]);
    if (c && isPitcherPos(c.pos) && rested(c)) { st.rotationIdx = ((st.rotationIdx || 0) + i + 1) % size; return c; }
  }
  const lastDay = p => ((p.recentPitchLog3d || [])[0] || { day: -99 }).day;
  return pool.filter(p => isPitcherPos(p.pos) && rested(p)).sort((a, b) => (a.pos === "SP" ? 0 : 1) - (b.pos === "SP" ? 0 : 1) || lastDay(a) - lastDay(b))[0] || null;
}
function pickFuturesBatters(st, pool, oppSp) {
  ensureLineupSlots(st);
  const split = oppSp && oppSp.throws === "L" ? "LHP" : "RHP";
  const byId = new Map(pool.map(p => [p.id, p]));
  const picked = [], seen = new Set();
  const add = p => { if (p && !isPitcherPos(p.pos) && !seen.has(p.id) && picked.length < 9) { seen.add(p.id); picked.push(p); } };
  (st.lineups[split] || []).forEach(x => add(byId.get(x.playerId)));
  // 빈 칸: 능력 상위 위주로, 가끔 다른 선수도 출전 (2군은 고르게 기회)
  pool.filter(p => !isPitcherPos(p.pos) && !seen.has(p.id)).map(p => ({ p, k: batterOvr(p) + rand(0, 15) })).sort((a, b) => b.k - a.k).forEach(x => add(x.p));
  return picked;
}
function applyFuturesSide(side, oppSide) {
  const { pool, starter, batters, runs, oppRuns, won, lost } = side;
  const used = new Set();
  const g = p => { if (used.has(p.id)) return; used.add(p.id); ensureStats2(p).g += 1; };
  let starterOuts = 0, starterEr = 0;
  if (starter) {
    const s2 = ensureStats2(starter);
    starterOuts = Math.max(9, Math.min(24, Math.round(17 - oppRuns * 0.9 + ((starter.stuff || 50) - 50) / 10 + rand(-3, 3))));
    starterEr = Math.min(oppRuns, Math.round(oppRuns * Math.min(1, starterOuts / 27 * 1.15) * (0.66 + Math.random() * 0.2)));
    s2.ipOuts += starterOuts; s2.er += starterEr; s2.gs = (s2.gs || 0) + 1;
    s2.k += Math.max(0, Math.round(starterOuts / 3 * (0.68 + ((starter.stuff || 50) - 50) * 0.011) + rand(-1, 1)));
    addAllowedEst(starter, starterOuts, starterEr, s2);
    if (won && starterOuts >= 15) s2.w += 1; else if (lost && starterEr >= Math.ceil(oppRuns / 2)) s2.l += 1;
    logPitchOuting(starter, Math.min(100, Math.round(starterOuts * 5.3 + rand(-6, 8))));
    g(starter);
  }
  let outsLeft = Math.max(0, 27 - starterOuts), erLeft = Math.max(0, Math.round((oppRuns - starterEr) * 0.8));
  // 불펜: 선발 로테이션·최근 등판 투수 제외, 구원 투수 우선
  const rot = new Set((side.st.rotation || []).slice(0, Math.max(1, Number(side.st.rotationSize) || 5)).filter(Boolean));
  const tired = p => (p.recentPitchLog3d || []).some(l => { const d = (state.gamesPlayed || 0) - l.day; return d >= 0 && (d < 1 || (d < 4 && l.pitches >= 40)); });
  const avail = pool.filter(p => isPitcherPos(p.pos) && p !== starter && !rot.has(p.id) && !tired(p));
  const rpOnly = avail.filter(p => p.pos !== "SP");
  const pen = rpOnly.length >= 3 ? rpOnly : avail;
  const rps = [];
  while (outsLeft > 0 && pen.length && rps.length < 4) {
    const rp = pen.splice(rand(0, pen.length - 1), 1)[0];
    const last = rps.length === 3 || pen.length === 0;
    const o = last ? outsLeft : Math.min(outsLeft, rand(3, 6));
    const e = last || outsLeft === o ? erLeft : Math.min(erLeft, Math.round(erLeft * o / Math.max(1, outsLeft)));
    const s2 = ensureStats2(rp);
    s2.ipOuts += o; s2.er += e; s2.k += Math.max(0, Math.round(o / 3 * (0.8 + ((rp.stuff || 50) - 50) * 0.015) + rand(-1, 1)));
    addAllowedEst(rp, o, e, s2);
    logPitchOuting(rp, Math.round(o * 5 + rand(0, 8)));
    outsLeft -= o; erLeft -= e; rps.push(rp); g(rp);
  }
  if (rps.length) {
    if (won && starterOuts < 15) ensureStats2(rps[0]).w += 1;
    else if (lost && (!starter || starterEr < Math.ceil(oppRuns / 2))) ensureStats2(rps[rps.length - 1]).l += 1;
    if (won && runs - oppRuns <= 3 && rps.length >= 2) ensureStats2(rps[rps.length - 1]).sv += 1;
  }
  buildBatterLines(batters, oppSide.starter, runs).forEach(L => { addBatterLine(ensureStats2(L.p), L); g(L.p); });
}
function simulateFuturesDay() {
  const teams = [...(state.secondTeams || []), ...futuresExtraTeams().filter(futuresCanPlay)];
  if (teams.length < 2 || Math.random() > 0.8) return;
  const shuffled = [...teams].sort(() => Math.random() - 0.5);
  for (let i = 0; i + 1 < shuffled.length; i += 2) {
    const a = shuffled[i], b = shuffled[i + 1];
    const ra = getSecondTeamStrength(a), rb = getSecondTeamStrength(b);
    const pa = futuresRoster(a), pb = futuresRoster(b);
    const spA = pickFuturesStarter(a, pa), spB = pickFuturesStarter(b, pb);
    const spAdj = sp => sp ? (getPlayerOvrMetrics(sp).rawCurrentOvr - 50) * 0.06 : 0;
    let sa = Math.max(0, Math.round(3 + (ra - 50) * 0.12 - spAdj(spB) + rand(0, 5)));
    let sb = Math.max(0, Math.round(3 + (rb - 50) * 0.12 - spAdj(spA) + rand(0, 5)));
    if (sa === sb) { if (ra + rand(-8, 8) >= rb) sa += 1; else sb += 1; }
    if (sa > sb) { a.w += 1; b.l += 1; } else { b.w += 1; a.l += 1; }
    const A = { st: a, pool: pa, starter: spA, batters: pickFuturesBatters(a, pa, spB), runs: sa, oppRuns: sb, won: sa > sb, lost: sa < sb };
    const B = { st: b, pool: pb, starter: spB, batters: pickFuturesBatters(b, pb, spA), runs: sb, oppRuns: sa, won: sb > sa, lost: sb < sa };
    applyFuturesSide(A, B);
    applyFuturesSide(B, A);
  }
}

function runSingleDayStep(options = {}) {
  try { trackFrontChanges(); } catch (_) {}
  try { state.teams.forEach(fixReturnedMilitaryNumbers); ensureAllPersonCodes(); } catch (e) { console.warn(e); }
  let liveCtx = null;
  normalizeAllSalaries();
  if (state.coachMarketPending) { state.coachMarketPending = false; processCoachMarketFill(); }
  // 정규시즌 종료 → 다음 [플레이 볼!]에 해가 바뀌고 오프시즌(12/1~1/31) 시작. 오프시즌엔 경기 없이 협상만 진행
  if (isRegularSeasonOver()) {
    try { intlResolvePending(); } catch (e) { console.warn(e); }
    if (!state.postseason || state.postseason.year !== state.seasonYear) { startPostseason(); return null; }
    if (!state.postseason.done) return postseasonDayStep(options);
    advanceNextSeasonYear(); startOffseason(); return null;
  }
  if (isOffseason()) {
    if (draftUnfinished() && draftOpenNow()) return null; // 드래프트 날: 드래프트를 마쳐야 다음 날로
    if (secondDraftOpenNow()) return null; // 2차 드래프트 날
    offseasonDayStep();
    return null;
  }
  ensureOpeningRule();
  if (preseasonActive()) {
    state.calendarDay = calDay() + 1;
    const ps = preseasonState();
    if (!ps.day && ps.pre > 0) { ps.pre -= 1; dailyFatigueRecovery && dailyFatigueRecovery(1); return null; } // 시범경기 전 대기일
    preseasonDayStep(); return null;
  }
  state.gamesPlayed += 1;
  state.teams.forEach(t => t.roster.forEach(p => { if (p.secondDraftDuty && p.level === "1군") p.secondDraftDuty.days = (p.secondDraftDuty.days || 0) + 1; }));
  state.calendarDay = calDay() + 1;

  const today = getCurrentSeasonDate();
  try { const prev = state.gamesPlayed > 1 ? gameDayToDate(state.seasonYear, state.gamesPlayed - 1) : null; dailyFatigueRecovery(prev ? Math.max(1, Math.round((today - prev) / 86400000)) : 3); } catch (e) { console.warn(e); }
  try { forcedEnlistCheck(today); } catch (e) { console.warn(e); } // 만 29세 생일이 된 미필 → 즉시 현역 입대
  try { allStarCheck(today); } catch (e) { console.warn(e); } // 올스타 휴식기를 지나면 퓨처스·올스타전 개최
  try { intlEventCheck(today); } catch (e) { console.warn(e); } // 아시안게임·올림픽 해: 9월 대표팀 소집 → 결과(병역 특례)
  const isMakeupDay = state.gamesPlayed > SEASON_GAMES;
  // 주간 처리는 일요일 경기 뒤에 한 번 (기존: 7경기일마다 → 실제 달력과 어긋남)
  const isWeeklyTick = today.getDay() === 0;

  state.teams.forEach(t => {
    ensureTeamRosterRulesState(t);
    if (!t.isUser) {
      autoManageTeamEntries(t);
    }
    // 2군 선수 피로·폼·부상 계산은 주 1회 일괄 처리
    if (isWeeklyTick) {
      t.roster.filter(p => p.level === "2군").forEach(p => {
        p.recent2ndGames7d = rand(2, 5);
        p.fatigue = Math.max(0, (p.fatigue || 0) - 10);
      });
      t.roster.forEach(p => {
        p.recent1stGames7d = 0;
        if (p.injury && typeof p.injury.daysLeft === "number") {
          const st2t = p.level !== "1군" ? getSecondTeamForFirstTeam(t) : null;
          const tr = (st2t && staffForRole(st2t, ["트레이너", "재활코치"], "heal")) || staffForRole(t, ["트레이너", "재활코치"], "heal");
          const trainer = tr ? 50 + (ensureCoachRatings(tr.s).heal - 50) * tr.eff : 50;
          if (!p.injury.intl) p.injury.daysLeft = Math.max(0, p.injury.daysLeft - 7 - Math.round((trainer - 50) / 10)); // 트레이너 부상 회복 능력 ±3일 (국제대회 소집은 대회 결과 날 복귀)
          injuryIl(p.injury, p);
          if (p.level === "IL") p.injury.ilLeft = Math.max(0, (p.injury.ilLeft || 0) - 7); // 10일/60일 명단 최소 등록 기간
          if (p.injury.daysLeft === 0 && p.level !== "IL") p.injury = null;
          else if (p.injury.daysLeft === 0 && p.injury.ilLeft === 0 && p.level === "IL" && t.isUser) {
            // 유저 구단: 자동 복귀 없이 직접 엔트리 등록
            if (!p.injury.readyNoticed) { p.injury.readyNoticed = true; notify(`✅ ${p.name} 선수가 회복했습니다. 선수단에서 1군/2군 엔트리에 등록할 수 있습니다.`); }
          } else if (p.injury.daysLeft === 0 && p.injury.ilLeft === 0 && p.level === "IL") {
            p.injury = null;
            p.level = "2군";
            p.squad = "SECOND";
          }
        }
      });
    }
  });

// 오늘의 대진: 정규 경기일은 10팀 무작위 5경기, 잔여 일정일은 우천 순연 경기만 (팀당 하루 1경기)
  const matchups = [];
  if (!isMakeupDay) {
    const planned = seriesMatchupsForDay(state.gamesPlayed - 1);
    if (planned) planned.forEach(m => matchups.push(m));
    else {
      const shuffled = [...state.teams].sort(() => Math.random() - 0.5);
      for (let i = 0; i < shuffled.length; i += 2) {
        const isHomeA = (i / 2 + state.gamesPlayed) % 2 === 0;
        matchups.push({ home: isHomeA ? shuffled[i] : shuffled[i + 1], away: isHomeA ? shuffled[i + 1] : shuffled[i] });
      }
    }
    fixSharedStadiumHomes(matchups);
  } else {
    const busy = new Set();
    const remaining = [];
    const usedParks = new Set();
    (state.postponedGames || []).forEach(g => {
      const park = stadiumKeyOf(getTeamById(g.homeId));
      if (g.year === state.seasonYear && !busy.has(g.homeId) && !busy.has(g.awayId) && !(park && usedParks.has(park))) {
        if (park) usedParks.add(park);
        busy.add(g.homeId);
        busy.add(g.awayId);
        matchups.push({ home: getTeamById(g.homeId), away: getTeamById(g.awayId) });
      } else {
        remaining.push(g);
      }
    });
    state.postponedGames = remaining; // 오늘 또 비가 오면 simulateDetailedGame이 다시 추가함
  }

  if (!isMakeupDay) simulateFuturesDay();
  processWaiversDaily();
  processFaMarketDaily();
  processNegotiationWindows();
  processDeficitDaily();
  processFaCompDaily();
  if (isWeeklyTick) aiWeeklyRosterMoves();
  if (isWeeklyTick) { try { aiUlsanWeekly(); sangmuMidDischarge(); aiReserveRightsWeekly(); } catch (e) { console.warn(e); } }
  if (isWeeklyTick) processExtensionRequestsWeekly();
  if (isWeeklyTick) updateUnhappyWeekly();
  if (isWeeklyTick) aiTradesWeekly();
  if (isWeeklyTick) generateTradeOffersWeekly();
  if (isWeeklyTick) aiDeficitCleanupWeekly();

  const dayResults = [];
  if (!isMakeupDay) assignSecondHomeVenues(matchups);
  matchups.forEach(({ home, away, venue }) => {
    home._venue = venue || null;
    try {
    // 직접 지휘: 내 경기는 준비만 하고 경기 화면에서 진행
    if (options.liveUser && (home.isUser || away.isUser)) {
      const ctx = prepareGameContext(home, away, true);
      if (!ctx.rained) {
        liveCtx = ctx;
        dayResults.unshift(LIVE_LOG_PLACEHOLDER);
        return;
      }
      dayResults.unshift(`<span class="highlight">[내 팀] ${esc(ctx.msg)}</span>`);
      return;
    }
    const res = simulateDetailedGame(home, away, true) + (venue ? ` · ${venue}(제2 홈구장)` : "");
    if (home.isUser || away.isUser) dayResults.unshift(`<span class="highlight">[내 팀] ${esc(res)}</span>`);
    else dayResults.push(esc(res));
    } finally { delete home._venue; }
  });
  const dayTitle = `${state.seasonYear} · ${formatGameDateLabel(state.seasonYear, state.gamesPlayed)}${isMakeupDay ? " 잔여 일정" : ` · ${state.gamesPlayed}경기일`}`;
  // 날짜별로 묶어 저장 (뉴스 탭에서 접었다 펼침). items는 이스케이프된 HTML 한 줄씩
  state.logs.unshift({ title: dayTitle, items: dayResults });
  if (state.logs.length > 7) state.logs.length = 7;

  if (state.gamesPlayed % 15 === 0) {
    const userTeam = getUserTeam();
    evaluateBoardForTeam(userTeam, { showAlert: false });
  }
  return liveCtx;
}

// 다일 진행: 한 프레임에 약 12ms씩 처리하고 진행 바 갱신 (기존: 하루당 1프레임 고정 → 빠른 기기에서도 느림)
const SIM_FRAME_BUDGET_MS = 12;

function isFiredModalOpen() {
  const el = byId("firedModalBackdrop");
  return Boolean(el && el.style.display !== "none");
}

// days: 진행할 경기일 수. options.untilSeasonEnd면 우천 순연 잔여 일정까지 모두 끝날 때까지 진행
/* 최소 경기 진행 인원: 군보류·육성선수 제외 보류선수 기준 (1군 출장 27명을 채울 수 있어야 함) */
const MIN_PLAYABLE = { total: 27, pitchers: 11, fielders: 14, catchers: 2 };
function rosterShortage(team, excludeId = null) {
  const ok = team.roster.filter(p => p.id !== excludeId && p.level !== "군보류" && !p.isDevelopmental);
  const pit = ok.filter(p => isPitcherPos(p.pos)).length;
  const fld = ok.length - pit;
  const cat = ok.filter(p => p.pos === "C").length;
  const lack = [];
  if (ok.length < MIN_PLAYABLE.total) lack.push(`전체 ${ok.length}/${MIN_PLAYABLE.total}명`);
  if (pit < MIN_PLAYABLE.pitchers) lack.push(`투수 ${pit}/${MIN_PLAYABLE.pitchers}명`);
  if (fld < MIN_PLAYABLE.fielders) lack.push(`야수 ${fld}/${MIN_PLAYABLE.fielders}명`);
  if (cat < MIN_PLAYABLE.catchers) lack.push(`포수 ${cat}/${MIN_PLAYABLE.catchers}명`);
  return lack.length ? lack : null;
}
function rosterShortageText(lack) {
  return `최소 경기 진행 선수가 필요합니다.\n\n부족: ${lack.join(" · ")}\n(군보류·육성선수 제외, 최소 ${MIN_PLAYABLE.total}명 · 투수 ${MIN_PLAYABLE.pitchers}명 · 야수 ${MIN_PLAYABLE.fielders}명 · 포수 ${MIN_PLAYABLE.catchers}명)\n\n영입/이적 탭에서 FA·자유계약·웨이버 선수를 영입하거나 육성선수 입단 테스트로 인원을 채운 뒤 진행하세요.`;
}
// 오프시즌(경기 없음)에는 진행 허용. 시즌·포스트시즌 중에는 인원이 모자라면 진행 불가
function blockIfRosterShort() {
  if (isOffseason()) return false;
  const lack = rosterShortage(getUserTeam());
  if (!lack) return false;
  notify(rosterShortageText(lack));
  return true;
}

function simDays(days, options = {}) {
  if (isSimulatingBatch || isFiredModalOpen()) return;
  luDiscardIfDirty("저장하지 않고 경기 진행");
  if (blockIfRosterShort()) return;
  if (draftOpenNow()) { openDraftRoom(); return; }
  if (state.draft && !draftUnfinished()) draftPostProcess();
  if (secondDraftOpenNow()) { openSecondDraftRoom(); return; }
  if (blockIfReserveOver()) return;
  const untilSeasonEnd = Boolean(options.untilSeasonEnd);
  if (untilSeasonEnd && isRegularSeasonOver()) {
    notify("정규시즌이 끝났습니다. [플레이 볼!]/[+7일]로 포스트시즌과 오프시즌을 진행하세요.");
    return;
  }
  const remainingEstimate = () => Math.max(0, SEASON_GAMES - state.gamesPlayed) + getPendingMakeupGames().length + preseasonRemaining();
  let totalDays = untilSeasonEnd ? Math.max(1, remainingEstimate()) : Math.max(1, parseInt(days, 10) || 1);

  // +1일 + 직접 지휘 켜짐: 다른 경기는 바로 처리하고 내 경기는 경기 화면으로
  if (!untilSeasonEnd && totalDays === 1 && state.liveGameMode) {
    isSimulatingBatch = true;
    ["btnNextDay", "btnNextWeek", "btnSimSeason"].forEach(id => { const b = byId(id); if (b) b.disabled = true; });
    liveUndoSnap = JSON.stringify(state); // 경기 전 화면에서 뒤로가기 하면 이 시점으로 되돌림
    const ctx = runSingleDayStep({ liveUser: true });
    const done = () => {
      isSimulatingBatch = false;
      ["btnNextDay", "btnNextWeek", "btnSimSeason"].forEach(id => { const b = byId(id); if (b) b.disabled = false; });
      saveNow();
      renderAll();
    };
    if (ctx && !isFiredModalOpen()) openLiveGame(ctx, done);
    else done();
    return;
  }
  isSimulatingBatch = true;
  const wrap = byId("simProgressWrap");
  const bar = byId("simProgressBar");
  if (wrap) wrap.style.display = "block";
  ["btnNextDay", "btnNextWeek", "btnSimSeason"].forEach(id => { const b = byId(id); if (b) b.disabled = true; });

  let step = 0;
  let stopNote = "";
  function finish() {
    isSimulatingBatch = false;
    if (stopNote) { const n = stopNote; stopNote = ""; setTimeout(() => notify(n), 0); }
    if (wrap) wrap.style.display = "none";
    ["btnNextDay", "btnNextWeek", "btnSimSeason"].forEach(id => { const b = byId(id); if (b) b.disabled = false; });
    saveNow();
    renderAll();
  }
  function frame() {
    const t0 = performance.now();
    do {
      const watch = autoStopSnapshot();
      runSingleDayStep();
      step += 1;
      // 내 팀 소식(트레이드 제의·부상·재계약 요청·불만 등)이 생기면 자동 진행 멈춤
      { const why = autoStopReasons(watch); if (why.length && step < totalDays) { stopNote = `⏸️ 자동 진행 중지 (${step}일 진행): ${why.slice(0, 3).join(" · ")}${why.length > 3 ? ` 외 ${why.length - 3}건` : ""}`; finish(); return; } }
      // 경질 모달이 뜨면 남은 일정은 멈춤
      if (isFiredModalOpen()) { finish(); return; }
      if (!isOffseason() && rosterShortage(getUserTeam())) { finish(); blockIfRosterShort(); return; }
      if (draftOpenNow()) { finish(); notify(`📋 오늘은 신인 드래프트 날입니다 (${draftDayLabel()}). 드래프트장으로 이동합니다.`); openDraftRoom(); return; }
      if (secondDraftOpenNow()) { finish(); notify(`🔁 오늘은 2차 드래프트 날입니다 (${secondDraftDayLabel()}). 드래프트장으로 이동합니다.`); openSecondDraftRoom(); return; }
      if (untilSeasonEnd) {
        if (isRegularSeasonOver() || step > 400) { totalDays = step; break; }
        totalDays = step + Math.max(1, remainingEstimate());
      }
    } while (step < totalDays && performance.now() - t0 < SIM_FRAME_BUDGET_MS);

    const pct = Math.round((step / totalDays) * 100);
    if (bar) bar.style.width = `${pct}%`;
    setText("simProgressPct", `${pct}%`);
    setText("simProgressLabel", `${step} / ${totalDays}일 진행 중...`);
    if (step >= totalDays) finish();
    else requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/* ---------- 자동 진행 중지: 내 팀 뉴스거리 감지 ---------- */
function autoStopSnapshot() {
  const u = getUserTeam();
  return {
    offers: new Set((state.tradeOffers || []).map(o => o.id)),
    ext: new Set((state.extensionRequests || []).map(e => (e.player && e.player.id) || "")),
    hurt: new Set(u.roster.filter(p => isHurt(p)).map(p => p.id)),
    unhappy: new Set(u.roster.filter(p => p.unhappy).map(p => p.id)),
    news: new Set((state.news || []).slice(0, 40).map(n => n.id))
  };
}
function autoStopReasons(w) {
  if (state.autoStopOn === false) return [];
  const u = getUserTeam(), out = [];
  (state.tradeOffers || []).filter(o => !w.offers.has(o.id)).forEach(o => { const f = getTeamById(o.fromTeamId); out.push(`📨 ${f ? teamShort(f) : ""} 트레이드 제의`); });
  (state.extensionRequests || []).filter(e => !w.ext.has((e.player && e.player.id) || "")).forEach(e => out.push(`✍️ ${e.player ? e.player.name : ""} ${e.foreign ? "외국인 재계약" : "재계약 요청"}`));
  u.roster.filter(p => isHurt(p) && !isIntlDuty(p) && !w.hurt.has(p.id)).forEach(p => out.push(`🩹 ${p.name} 부상 (${injuryName(p.injury)} ${p.injury.daysLeft}일)`));
  u.roster.filter(p => p.unhappy && !w.unhappy.has(p.id)).forEach(p => out.push(`😠 ${p.name} 불만`));
  (state.news || []).slice(0, 40).filter(n => !w.news.has(n.id) && !["등록", "말소"].includes(n.category) && String(n.title || "").includes(u.name) && !/재계약 요청|트레이드 제의/.test(n.title)).forEach(n => out.push(`📰 ${String(n.title).slice(0, 40)}`));
  return [...new Set(out)];
}
function simRestOfSeason() {
  simDays(0, { untilSeasonEnd: true });
}

/* ==================== 화면 렌더링 (활성 탭만 갱신) ==================== */

// 화면 전환 공통 처리. 상세 페이지에서 돌아올 때도 상단 탭 강조가 맞게 따라감
function showView(viewName) {
  if (luDraft && !["lineup", "player-detail", "staff-detail"].includes(viewName)) luDiscardIfDirty("라인업 화면을 벗어남");
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === `view-${viewName}`));
  const tabBtn = document.querySelector(`.tab[data-tab="${viewName}"]`);
  if (tabBtn) {
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t === tabBtn));
  }
  window.scrollTo(0, 0);
}

function switchTab(tabName, btnEl) {
  showView(tabName);
  if (btnEl && !btnEl.classList.contains("active")) {
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t === btnEl));
  }
  renderActiveTab(tabName);
}

const TAB_RENDERERS = {
  office: () => renderOffice(),
  standings: () => renderStandings(),
  roster: () => renderRoster(),
  lineup: () => renderLineup(),
  front: () => renderFront(),
  market: () => renderMarketTab(),
  draft: () => renderDraftTab(),
  records: () => renderRecordsTab(),
  logs: () => renderLogs(),
  settings: () => renderSettings(),
  "team-detail": () => renderTeamDetailPage(),
  "player-detail": () => renderPlayerDetailPage(),
  "staff-detail": () => renderStaffDetailPage()
};

function renderActiveTab(tabName) {
  const fn = TAB_RENDERERS[tabName];
  if (fn) fn();
}

// 헤더 + 지금 보이는 화면만 다시 그림 (상세 페이지가 열려 있으면 상세 페이지도 갱신)
/* ---------- 설정: 고교 목록 관리 ---------- */
let schoolMgrRegion = "서울";
function allPeopleForSchools() {
  const out = [];
  (state.teams || []).forEach(t => { out.push(...(t.roster || []), ...(t.staffList || [])); });
  (state.secondTeams || []).forEach(t => out.push(...(t.staffList || [])));
  ["freeAgents", "freeAgentPool", "waivers", "coachFA"].forEach(k => (state[k] || []).forEach(e => e && (e.player || e.staff) && out.push(e.player || e.staff)));
  (state.retiredPlayers || []).forEach(x => out.push(x));
  return out;
}
function renderSchoolManager() {
  if (!byId("schoolMgrBox") || !state) return;
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  const cnt = {};
  allPeopleForSchools().forEach(x => { if (x && x.highSchool) cnt[x.highSchool] = (cnt[x.highSchool] || 0) + 1; });
  const list = (hs[schoolMgrRegion] || []).filter(x => !AUTO_SCHOOL_RE.test(x));
  setHtml("schoolMgrBox", `<div class="school-mgr-top">
      <select id="schoolMgrRegion" aria-label="지역" onchange="schoolMgrRegion=this.value;renderSchoolManager()">${optionsHtml(REGIONS.map(r => [r, `${r} (${(hs[r] || []).filter(x => !AUTO_SCHOOL_RE.test(x)).length})`]), schoolMgrRegion)}</select>
      <input type="text" id="schoolAddInput" maxlength="24" placeholder="학교 이름 (예: 서울고)" onkeydown="if(event.key==='Enter')addSchoolToRegion()" />
      <button class="btn-sm" onclick="addSchoolToRegion()">추가</button>
    </div>
    <div class="school-chips">${list.length ? list.map(n => `<span class="school-chip">${esc(n)} <span class="sub-info">${cnt[n] || 0}명</span><button class="chip-x" aria-label="${esc(n)} 삭제" onclick="removeSchoolFromRegion('${esc(n).replace(/'/g, "&#39;")}')">✕</button></span>`).join("") : `<span class="sub-info">등록된 학교가 없습니다. (선수를 새로 만들 때는 기본 이름을 씁니다)</span>`}</div>`);
}
function renderCollegeManager() {
  if (!byId("collegeMgrBox") || !state) return;
  const cnt = {};
  allPeopleForSchools().forEach(x => { if (x && x.college) cnt[x.college] = (cnt[x.college] || 0) + 1; });
  const list = collegePool().slice().sort((a, b) => a.localeCompare(b, "ko"));
  setHtml("collegeMgrBox", `<div class="school-mgr-top">
      <input type="text" id="collegeAddInput" maxlength="24" placeholder="대학 이름 (예: 고려대)" onkeydown="if(event.key==='Enter')addCollegeToPool()" />
      <button class="btn-sm" onclick="addCollegeToPool()">추가</button>
    </div>
    <div class="school-chips">${list.length ? list.map(n => `<span class="school-chip">${esc(n)} <span class="sub-info">${cnt[n] || 0}명</span><button class="chip-x" aria-label="${esc(n)} 삭제" onclick="removeCollegeFromPool(decodeURIComponent('${encodeURIComponent(n)}'))">×</button></span>`).join("") : `<span class="sub-info">등록된 대학이 없습니다.</span>`}</div>`);
}
function addCollegeToPool() {
  const name = String(getVal("collegeAddInput", "") || "").trim();
  if (!name) return;
  if (name === FOREIGN_COLLEGE) { notify(`'${FOREIGN_COLLEGE}'는 기본 선택지라 따로 등록하지 않아도 돼요.`); return; }
  const had = findCollege(name);
  registerCollege(name);
  saveNow();
  renderCollegeManager();
  notify(had ? `${had}은(는) 이미 목록에 있어요.` : `대학 목록에 ${name}을(를) 추가했어요.`);
}
function removeCollegeFromPool(name) {
  const s = ensureLeagueSchools();
  s.colleges = collegePool().filter(x => x !== name);
  usedSchoolCache = null;
  saveNow();
  renderCollegeManager();
}
function addSchoolToRegion() {
  const name = String(getVal("schoolAddInput", "") || "").trim();
  if (!name) return;
  if (AUTO_SCHOOL_RE.test(name)) { notify("'○○고1'처럼 끝이 숫자인 이름은 자동 이름과 겹쳐서 쓸 수 없어요."); return; }
  const prev = schoolRegionOf(name);
  registerSchool(name, schoolMgrRegion);
  // 이미 그 학교 출신인 선수·코치는 학교 지역(출신지역)을 새 지역으로
  let moved = 0;
  allPeopleForSchools().forEach(x => { if (x && x.highSchool === name && x.birthRegion !== schoolMgrRegion) { x.birthRegion = schoolMgrRegion; moved++; } });
  saveNow();
  renderSchoolManager();
  notify(`${schoolMgrRegion}에 ${name}을(를) 등록했어요.${prev && prev !== schoolMgrRegion && prev !== "-" ? ` (${prev}에서 옮김)` : ""}${moved ? `\n이 학교 출신 ${moved}명의 출신지역을 ${schoolMgrRegion}(으)로 바꿨어요.` : ""}`);
}
function removeSchoolFromRegion(name) {
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  hs[schoolMgrRegion] = (hs[schoolMgrRegion] || []).filter(x => x !== name);
  if (!hs[schoolMgrRegion].length) hs[schoolMgrRegion] = [`${schoolMgrRegion}고1`, `${schoolMgrRegion}고2`, `${schoolMgrRegion}고3`];
  usedSchoolCache = null;
  saveNow();
  renderSchoolManager();
}

function renderAll() {
  migrateSchoolsV2();
  if (!state) return;
  try { ensureAllPersonCodes(); } catch (e) { console.error(e); }
  try { ensureAllScouters(); ensureStaffRulesOnce(); ensureOpBudgetOnce(); ensureCapRuleOnce(); ensureSecondHomeOnce(); futuresExtraTeams(); } catch (e) { console.error(e); }
  applyThemeFromState();
  renderHeader();
  const activeView = document.querySelector(".view.active");
  renderActiveTab(activeView ? activeView.id.replace("view-", "") : "office");
  refreshSaveSizeLabel();
}

function renderHeader() {
  const userTeam = getUserTeam();
  ensureTeamBoardAndBudget(userTeam);
  ensureOpeningRule();
  setText("seasonBadge", `${state.seasonYear} 시즌`);
  const simTitle = getSimTitle(userTeam);
  setText("appTitle", `⚾ ${simTitle}`);
  if (!document.body.classList.contains("start-open")) document.title = simTitle;
  const titleInput = byId("simTitleInput");
  if (titleInput && document.activeElement !== titleInput) {
    titleInput.value = (state.customSimTitles && state.customSimTitles[userTeam.id]) || "";
    titleInput.placeholder = `예: ${TEAM_SIM_TITLES[userTeam.id] || userTeam.name + " 시뮬레이터"}`;
  }
  const makeups = getPendingMakeupGames().length;
  const seasonTag = isRegularSeasonOver() && state.gamesPlayed > 0 ? " · 시즌 종료" : makeups > 0 ? ` · 우천 순연 ${makeups}경기` : "";
  setText("simStatusBadge", isPostseasonActive() || (state.postseason && state.postseason.year === state.seasonYear && state.postseason.done)
    ? `포스트시즌 · ${postseasonStatusText()}`
    : isOffseason()
    ? `오프시즌 · ${offseasonDateLabel(state.offseason.day)} · 연봉 마감 D-${Math.max(0, SALARY_DEADLINE_DAY - state.offseason.day)}`
    : preseasonActive()
    ? (() => { const ps = preseasonState(), n = preseasonDates(state.seasonYear).length, d = ps.day ? preseasonToday() : null; return ps.day ? `시범경기 ${ps.day}/${n}일차 · ${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}(${WEEKDAY_KO[d.getDay()]})` : (() => { const w = preseasonWaitDate(), left = (ps.pre || 0) + 1; return `${w.getMonth() + 1}월 ${w.getDate()}일(${WEEKDAY_KO[w.getDay()]}) · 시범경기 D-${left} · 개막 ${formatGameDateLabel(state.seasonYear, 1)}`; })(); })()
    : `${gamesOf(userTeam)} / ${SEASON_GAMES}경기 · ${formatGameDateLabel(state.seasonYear, state.gamesPlayed)}${seasonTag}`);

  const pct = formatPct(userTeam.w, userTeam.l);
  const payrollWon = getTeamPayrollWon(userTeam);
  const curTab = (document.querySelector(".tab.active") || {}).dataset?.tab || "office";

  setHtml("userTeamBar", `
    <div>
      <span class="clickable-name" onclick="openTeamDetailPage(${userTeam.id}, '${curTab}')">${esc(userTeam.name)}</span>
      <span class="sub-info">(${esc(userTeam.homeRegion)} · 단장 ${esc(state.managerName)}${state.userNationality ? ` · ${esc(state.userNationality)}` : ""}${state.userBirthYear ? ` · ${state.seasonYear - state.userBirthYear}세` : ""})</span>
    </div>
    <div>
      <strong>${wlText(userTeam)}</strong> (${pct}) ·
      연봉 <span class="highlight">${formatWon(payrollWon)}</span> ·
      팬 <span class="money-pos">${userTeam.fanInterest ?? 50}</span> ·
      신뢰 <span class="highlight">${userTeam.owner ? userTeam.owner.trust : 60}</span>
    </div>
  `);
}

function renderOffice() {
  const userTeam = getUserTeam();
  ensureTeamBoardAndBudget(userTeam);
  renderHomeSummary(userTeam);

  // 구단주 섹션
  const owner = userTeam.owner || { type: "성적", trust: 60 };

  const goalKey = ensureOwnerGoal(userTeam);
  const rev = userTeam.lastOwnerReview;
  const spKey = userTeam.owner.spend;
  const supWon = calcOwnerSupportWon(userTeam);
  const goalsHtml = `<div class="tx-item"><div><strong>[${esc(OWNER_GOALS[goalKey].label)}]</strong> ${esc(OWNER_GOALS[goalKey].desc)}</div><div class="tx-meta">현황: ${esc(ownerGoalProgress(userTeam))}</div></div>
    <div class="tx-item"><div><strong>[소비 성향: ${esc(OWNER_SPEND[spKey].label)}]</strong> ${esc(OWNER_SPEND[spKey].desc)}</div><div class="tx-meta">올해 구단주 지원금 ${supWon >= 0 ? "+" : ""}${formatWon(supWon)} (목표 ${Math.round(OWNER_GOALS[goalKey].support * 100)}% + 성향 ${Math.round(OWNER_SPEND[spKey].support * 100)}%, 기본 예산 대비)</div></div>
    ${state.lastSeasonSummary ? `<button class="btn-sub btn-xs mt-6" onclick="openSeasonSummary()">📋 ${state.lastSeasonSummary.year} 시즌 결산 보기</button>` : ""}
    ${rev ? `<div class="tx-item"><div class="tx-meta">${rev.year} 시즌 평가 [${esc(OWNER_GOALS[rev.goal].label)}] ${esc(rev.msg)} · 신뢰도 ${rev.delta >= 0 ? "+" : ""}${rev.delta}</div></div>` : ""}`;

  byId("ownerSectionBox").innerHTML = `
    <div class="board-header">
      <span class="board-title">👑 구단주 목표: ${esc(ownerGoalLabel(userTeam))} · ${esc(OWNER_SPEND[userTeam.owner.spend].label)} · 신뢰도 ${owner.trust}/100</span>
      <span class="badge-mode">${owner.trust >= 80 ? "예산 +10% 구간" : owner.trust <= 20 ? "해임 위험" : "정상"}</span>
    </div>
    <div class="meter mb-8"><div class="meter-fill ${owner.trust >= 60 ? "is-good" : owner.trust >= 30 ? "is-warn" : "is-bad"}" style="width:${owner.trust}%"></div></div>
    <div class="tx-list">${goalsHtml}</div>
  `;

  renderBoardSection(userTeam);

  // 팬 관심도 & 관중 & 월별 추이
  // 주 6경기 중 주말 2경기 비율로 평균 예상 관중 계산
  const avgAtt = Math.round((expectedAttendance(userTeam) * 4 + expectedAttendance(userTeam, { isWeekend: true }) * 2) / 6);
  const gate = ensureSeasonGate(userTeam);
  const realAvg = gate.homeGames > 0 ? Math.round(gate.attendance / gate.homeGames) : 0;
  const vsLeague = gate.homeGames > 0 ? Math.round((gate.revenueWon / (gate.homeGames * LEAGUE_AVG_GATE_PER_GAME_WON) - 1) * 100) : 0;
  const vsBaseline = gate.homeGames > 0 ? Math.round((gate.attendance / (gate.homeGames * baselineAttendance(userTeam)) - 1) * 100) : 0;
  const last = userTeam.lastGateResult;
  const histStr = (userTeam.fanHistoryMonthly || [50]).map((v, i) => `${i + 4}월:${v}`).join(" → ");
  setHtml("fanSectionBox", `
    <div class="section-title">🎟️ 팬 관심도 & 관중 현황 (${esc(userTeam.city)} · 수용 ${userTeam.stadiumCap.toLocaleString()}명)</div>
    <div class="board-grid">
      <div class="board-stat"><div class="board-stat-lbl">팬 관심도 (0~100)</div><div class="board-stat-val">${userTeam.fanInterest ?? 50}</div></div>
      <div class="board-stat"><div class="board-stat-lbl">예상 평균 관중</div><div class="board-stat-val">${avgAtt.toLocaleString()}명</div></div>
      <div class="board-stat"><div class="board-stat-lbl">시즌 홈 관중 (${gate.homeGames}경기)</div><div class="board-stat-val">${gate.attendance.toLocaleString()}명${realAvg ? ` · 평균 ${realAvg.toLocaleString()}` : ""}</div></div>
      <div class="board-stat"><div class="board-stat-lbl">시즌 입장 수입 (리그 평균 대비)</div><div class="board-stat-val">${formatWon(gate.revenueWon)}${gate.homeGames ? ` · ${vsLeague >= 0 ? "+" : ""}${vsLeague}%` : ""}</div></div>
    </div>
    <div class="sub-info">평년(팬 관심도 50) 대비 관중 ${gate.homeGames ? `${vsBaseline >= 0 ? "+" : ""}${vsBaseline}%` : "-"} → 시즌 종료 때 다음 시즌 예산에 최대 ±5% 반영</div>
    <div class="sub-info">객단가 ${TICKET_PRICE_PER_FAN_WON.toLocaleString()}원 · 리그 평균 경기당 ${formatWon(LEAGUE_AVG_GATE_PER_GAME_WON)} (2026 KBO 기준)${last ? ` · 지난 시즌 입장 수입 반영 예산 ${last.budgetDeltaWon >= 0 ? "+" : ""}${formatWon(last.budgetDeltaWon)}` : ""}</div>
    <div class="sub-info">월별 팬 관심도 추이: ${histStr}</div>
  `);

  // 병역 현황
  const unfulfilled = userTeam.roster.filter(p => p.military === "미필");
  const serving = userTeam.roster.filter(p => p.military === "복무중");
  const done = userTeam.roster.filter(p => p.military === "군필" || isMilExempt(p.military)).length;
  byId("militarySectionBox").innerHTML = `
    <div class="section-title">🎖️ 병역 현황 (군보류 65인 한도 제외)</div>
    <div class="sub-info">
      미필 ${unfulfilled.length}명 (${unfulfilled.slice(0, 4).map(p => `${esc(p.name)} ${p.age}세`).join(", ") || "없음"}) ·
      복무중 ${serving.length}명 (${serving.slice(0, 3).map(p => `${esc(p.name)} ${p.militaryBranch || "상무"}`).join(", ") || "없음"}) ·
      필 ${done}명 (면제 포함)
    </div>
  `;

  renderOfficeCustomizeCheckboxes();
  renderOfficeWidgetsGrid(userTeam);
}

// 프런트 탭: 재정 · 연봉 현황 · 인사 · 병역 (구단주/이사회/병역 박스는 renderOffice가 채움)
let activeFrontSubTab = "FIN";
function switchFrontSubTab(sub) {
  activeFrontSubTab = sub;
  showSubPanels("frontPanel_", FRONT_SUBS, sub);
  markSubTab("front", sub);
  renderFront();
}
// 연봉 협상 · 연봉조정은 [프런트] 탭 하위 (영입/이적에서 옮김)
const FRONT_SUBS = ["FIN", "SAL", "SALTALK", "ARB", "STAFF", "SCOUT", "MIL", "TEAMINFO"];
function openSalaryTalksTab(sub = "SALTALK") {
  const btn = document.querySelector('[data-tab="front"]');
  if (btn) switchTab("front", btn); else showView("front");
  switchFrontSubTab(sub);
}
const OWNER_SURNAMES = ["이", "김", "박", "정", "최", "신", "구", "허", "조", "윤"];
function ensureOwnerProfile(team) {
  const o = team.owner || (team.owner = { type: "성적", trust: 60 });
  if (!o.name) {
    const n = generateUniqueName(new Set());
    o.name = OWNER_SURNAMES[team.id % OWNER_SURNAMES.length] + n.slice(1);
    o.birthYear = rand(1950, 1978);
    o.birthRegion = team.homeRegion || "서울";
  }
  return o;
}
function finRow(label, val, cls = "", sign = "") {
  return `<tr><th>${label}</th><td class="fin-sign">${sign}</td><td class="fin-val ${cls}">${val}</td></tr>`;
}
function finTable(title, rows) { return `<div class="section-title">${title}</div><table class="fin-table">${rows.join("")}</table>`; }
function renderFront() {
  const team = getUserTeam();
  try { trackFrontChanges(); } catch (_) {}
  renderOffice();
  showSubPanels("frontPanel_", FRONT_SUBS, activeFrontSubTab);
  markSubTab("front", activeFrontSubTab);
  if (activeFrontSubTab === "SALTALK") renderSalaryTalks();
  if (activeFrontSubTab === "ARB") renderArbitrationPanel();
  if (activeFrontSubTab === "SCOUT") renderScoutPanel();
  const st = getSecondTeamForFirstTeam(team);
  const staffAll = [...(team.staffList || []), ...((st && st.staffList) || [])];
  if (activeFrontSubTab === "FIN") {
    const payroll = getTeamPayrollWon(team);
    const room = getBudgetRoomWon(team);
    const gate = ensureSeasonGate(team);
    const staffPay = staffAll.reduce((a, s) => a + (s.salaryWon || 0), 0);
    const scPay = (team.scouter && team.scouter.salaryWon) || 0;
    const rank = (fn) => 1 + state.teams.filter(t => fn(t) > fn(team)).length;
    const pos = v => v >= 0 ? "money-pos" : "res-loss";
    setHtml("frontFinanceBox", finTable("재정 요약", [
      finRow(`구단 운영액<br><span class="sub-info">연간 · 리그 ${rank(t => t.opBudgetWon || 0)}위</span>`, formatWon(team.opBudgetWon || presetOpBudgetWon(team.id))),
      finRow(`선수단 예산<br><span class="sub-info">운영액의 ${Math.round(OP_PLAYER_SHARE * 100)}% · 코치 연봉 포함</span>`, formatWon(team.baseBudgetWon)),
      finRow(`선수 연봉에 쓸 수 있는 금액<br><span class="sub-info">코치·스카우트·방출금 등 뺀 금액 · 리그 ${rank(t => t.budgetWon || 0)}위</span>`, formatWon(team.budgetWon)),
      finRow(`선수 연봉 총액 <span class="sub-info">(리그 ${rank(t => getTeamPayrollWon(t))}위)</span>`, formatWon(payroll)),
      finRow("FA·영입 가용 금액", formatWon(room), pos(room)),
      finRow("코칭스태프 연봉", formatWon(staffPay)),
      finRow("스카우터 연봉", formatWon((team.scouter && team.scouter.salaryWon) || 0)),
      finRow("스카우트 비용", formatWon(team.scoutBudgetWon || 0))
    ]) + (deficitStatusHtml(team) ? `<div class="cap-alert mt-6">${deficitStatusHtml(team)}</div>` : "") + capCheckHtml(team));
    const o = ensureOwnerProfile(team);
    setHtml("frontOwnerInfoBox", finTable("구단주 정보", [
      finRow("이름", esc(o.name)),
      finRow("나이", `${state.seasonYear - o.birthYear}세 (${o.birthYear}년생)`),
      finRow("출신", esc(o.birthRegion)),
      finRow("시즌 목표", esc(ownerGoalLabel(team))),
      finRow("소비 성향", esc((OWNER_SPEND[o.spend] || {}).label || "-")),
      finRow("신뢰도", `${o.trust ?? 60} / 100 ${(o.trust ?? 60) >= 70 ? "😄" : (o.trust ?? 60) >= 40 ? "🙂" : "😠"}`, (o.trust ?? 60) >= 40 ? "money-pos" : "res-loss")
    ]) + `<button class="btn-sub btn-block mt-6" onclick="openTeamDetailPage(${team.id}, 'front', true)">✏️ 구단주 정보 수정</button>` + teamDirectionHtml(team));
    const sup = calcOwnerSupportWon(team);
    const items = [
      ["기본 예산", team.baseBudgetWon || 0, ""],
      ["구단주 지원금", sup, "+/-"],
      ["구단주 보너스", team.ownerBonusWon || 0, "+"],
      ["샐러리캡 제재 차감", -(team.capPenaltyDeductedWon || 0), "-"],
      ["방출 선수 잔여 연봉", -(team.releasePaidWon || 0), "-"],
      ["계약금 지급", -(team.signingBonusWon || 0), "-"],
      ["성적 옵션 지급", -(team.incentivePaidWon || 0), "-"],
      ["트레이드 현금", -(team.tradeCashWon || 0), "+/-"],
      ["전 시즌 적자 이월", -(team.deficitCarryWon || 0), "-"]
    ].filter(([, v], i) => i < 2 || v);
    setHtml("frontBudgetBox", finTable("예산 정보", [
      ...items.map(([l, v, sg]) => finRow(l, formatWon(Math.abs(v)), v < 0 ? "res-loss" : "", sg || "")),
      finRow("<b>운영 예산</b>", `<b>${formatWon(team.budgetWon)}</b>`, "", "="),
      finRow("선수 연봉 총액", formatWon(payroll), "res-loss", "-"),
      finRow("<b>예산 여유</b>", `<b>${formatWon(room)}</b>`, pos(room), "=")
    ]) + `<div class="sub-info mt-6">외국인 선수 연봉 환율: 1달러 = ${USD_KRW.toLocaleString()}원</div>`);
    const supportIn = sup;
    setHtml("frontOverviewBox", finTable("올 시즌 수입·지출", [
      `<tr><td colspan="3" class="fin-head">수입</td></tr>`,
      finRow(`입장 수입 <span class="sub-info">(홈 ${gate.homeGames}경기)</span>`, formatWon(gate.revenueWon), "money-pos", "+"),
      finRow("구단주 지원금", formatWon(Math.abs(supportIn)), pos(supportIn), "+/-"),
      finRow("<b>수입 합계</b>", `<b>${formatWon(gate.revenueWon + supportIn)}</b>`, "money-pos", "="),
      `<tr><td colspan="3" class="fin-head">지출</td></tr>`,
      finRow("선수 연봉", formatWon(payroll), "res-loss", "-"),
      finRow("코칭스태프 연봉", formatWon(staffPay), "res-loss", "-"),
      finRow("스카우터 연봉", formatWon(scPay), "res-loss", "-"),
      finRow(`스카우트 비용 <span class="sub-info">(예산에서 차감)</span>`, formatWon(team.scoutBudgetWon || 0), "res-loss", "-"),
      finRow("<b>지출 합계</b>", `<b>${formatWon(payroll + staffPay + scPay + (team.scoutBudgetWon || 0))}</b>`, "res-loss", "=")
    ]) + `<div class="sub-info mt-6">입장 수입은 시즌이 끝나면 다음 시즌 예산에 최대 ±5% 반영돼요.</div>`);
    setHtml("frontFinHistoryBox", frontFinanceHistoryHtml());
  } else if (activeFrontSubTab === "SAL") {
    const y0 = state.seasonYear;
    const years = Array.from({ length: 6 }, (_, i) => y0 + i);
    const rows = [...team.roster].filter(p => p.level !== "군보류").sort((a, b) => (b.salaryWon || 0) - (a.salaryWon || 0));
    const totals = years.map(() => 0);
    const body = rows.map(p => {
      const c = p.contract || {};
      const yrs = Math.max(1, c.years || 1), opt = c.optYears || 0;
      const cells = years.map((y, i) => {
        if (i < yrs) { totals[i] += p.salaryWon || 0; return salaryText(p); }
        if (i < yrs + opt) return `<span class="sub-info">${salaryText(p)}(옵션)</span>`;
        return "";
      });
      return `<tr><td class="ta-left"><span class="clickable-name${recallNameCls(p)}"${recallNameTitle(p)} onclick="openPlayerDetailPage(${team.id}, ${team.roster.indexOf(p)}, 'front')">${esc(p.name)}</span>${franchiseMarkHtml(p, team)}</td><td>${posKorean(p)}</td><td>${p.age}</td>${cells.map(c => `<td>${c}</td>`).join("")}</tr>`;
    }).join("");
    setHtml("frontSalaryBox", `<div class="table-wrap stats-wide"><table><thead><tr><th>이름</th><th>포지션</th><th>나이</th>${years.map(y => `<th>${y}</th>`).join("")}</tr></thead><tbody>${body}
      <tr class="fin-total"><td class="ta-left"><b>합계 (보장)</b></td><td></td><td></td>${totals.map(t => `<td><b>${t ? formatWon(t) : "-"}</b></td>`).join("")}</tr></tbody></table></div>`);
  } else if (activeFrontSubTab === "STAFF") {
    const ageOf = s => s.birthDate ? state.seasonYear - parseInt(s.birthDate.slice(0, 4), 10) : "-";
    const tbl = (title, list, is2nd) => `<div class="section-title">${title}</div><div class="table-wrap"><table class="staff-tbl staff-tbl-front"><thead><tr><th>보직</th><th>이름</th><th>등번호</th><th>나이</th><th>국적</th><th>역량</th><th>연봉</th><th>계약만료</th>${team.isUser ? "<th></th>" : ""}</tr></thead><tbody>${sortedStaffEntries(list).map(({ s, i }) => `
      <tr><td class="role-cell">${roleCellHtml(s)}</td><td><span class="clickable-name" onclick="detailCtx.staffReturn='front';openStaffDetailPage(${team.id}, ${i}, ${is2nd})">${esc(s.name)}</span></td><td>${s.number != null && s.number !== "" ? `${numText(s)}` : "-"}</td><td>${ageOf(s)}</td><td>${esc(s.nationality || "대한민국")}</td><td>${toScale20To80(s.skill)}</td><td>${formatWon(s.salaryWon)}</td><td>${s.contractYears ? state.seasonYear + s.contractYears - 1 : "-"}</td>${team.isUser ? `<td><button class="btn-xs btn-fire" onclick="fireStaffFromFront(${team.id}, ${i}, ${is2nd})">해고</button></td>` : ""}</tr>`).join("")}${is2nd ? Array.from({ length: Math.max(0, SECOND_SLOT_MAX - (list || []).length) }, () => `<tr class="slot-vacant"><td class="role-cell">[ 공석 ]</td>${"<td>-</td>".repeat(team.isUser ? 8 : 7)}</tr>`).join("") : ""}</tbody></table></div>`;
    setHtml("frontStaffBox", tbl(`${esc(team.name)} (1군) <span class="sub-info">코치 ${firstCoachCount(team.staffList)}/${firstCoachCap(team.staffList)}명 · 감독·트레이너·재활코치 제외 · QC/전력분석코치가 있으면 10명</span>`, team.staffList || [], false) + `<div class="mt-10"></div>` + tbl(`${esc((st && st.name) || "2군")} <span class="sub-info">${((st && st.staffList) || []).length}/${SECOND_SLOT_MAX}자리 (감독 포함)</span>`, (st && st.staffList) || [], true)
      + frontEventsHistoryHtml("STAFF", "📒 연도별 인사 기록", "인사 기록이 없습니다. (코치 영입·해고·교체·재계약·계약 만료가 자동으로 쌓입니다)"));
  } else if (activeFrontSubTab === "TEAMINFO") {
    const sel = byId("frontTeamInfoSelect");
    const raw = sel && sel.value !== "" ? sel.value : String(team.id);
    const extras = futuresExtraTeams();
    if (sel) sel.innerHTML = optionsHtml([...state.teams.map(t => [String(t.id), `${t.name}${t.isUser ? " ★" : ""}`]), ...extras.map(x => [`X:${x.extra}`, `${x.name} (퓨처스)`])], raw);
    if (raw.startsWith("X:")) { setHtml("frontTeamInfoBox", futuresExtraEditorHtml(extras.find(x => `X:${x.extra}` === raw))); return; }
    const t = getTeamById(Number(raw)) || team;
    setHtml("frontTeamInfoBox", teamInfoHtml(t) + `<button class="btn-main btn-block mt-10" onclick="openTeamDetailPage(${t.id}, 'front', true)">✏️ 구단 정보 수정 (${esc(t.name)})</button>
      <div class="sub-info mt-6">구단명·연고지·구장·파크팩터·색상·영구결번·2군·구단주 정보를 수정할 수 있어요. 순위표에서 구단을 누르면 정보만 볼 수 있어요.</div>`);
  } else if (activeFrontSubTab === "MIL") {
    setHtml("frontMilHistoryBox", frontEventsHistoryHtml("MIL", "📒 연도별 병역 기록", "병역 기록이 없습니다. (입대·전역과 시즌 종료 시점 복무 현황이 쌓입니다)"));
  }
}

function renderBoardSection(team) {
  ensureTeamBoardAndBudget(team);
  const rules = ensureRulesShape(state.rules);
  const s = getSalaryCapSanctionState(team);
  const pct = formatPct(team.w, team.l);

  const under = capLowerActive() && s.payrollWon < rules.capLowerWon;
  const lj = team.lastCapJudgement;
  let capBannerHtml = `<div class="cap-ok">샐러리캡 준수 (${capLowerActive() ? `하한 ${formatWon(rules.capLowerWon)} ~ ` : ""}상한 ${formatWon(rules.capUpperWon)}${capLowerActive() ? "" : ` · 하한은 ${CAP_LOWER_START}년 도입`})${lj && lj.fineWon ? ` · ${lj.year} 판정 제재금 ${formatWon(lj.fineWon)} 납부` : ""}</div>`;
  if (s.isOverCap) capBannerHtml = `<div class="cap-alert">상한 ${formatWon(s.overWon)} 초과 · 시즌 종료 판정 때도 넘으면 ${(team.capConsecutiveViolations || 0) + 1}회차 제재금 ${s.effectivePenaltyPct}% = ${formatWon(s.projectedNextBudgetCutWon)} (야구발전기금)</div>`;
  else if (under) { const amt = rules.capLowerWon - s.payrollWon, r = capFineRatePct((team.capLowerStreak || 0) + 1); capBannerHtml = `<div class="cap-alert">하한 ${formatWon(amt)} 미달 · 시즌 종료 판정 때도 모자라면 제재금 ${r}% = ${formatWon(Math.round(amt * r / 100))} (유소년 발전기금)</div>`; }

  byId("boardSectionBox").innerHTML = `
    <div class="board-header">
      <span class="board-title">🏛️ ${esc(team.name)} 이사회</span>
      <button class="btn-sm" onclick="runManualBoardReview(${team.id})">이사회 평가 실행</button>
    </div>
    <div class="board-grid">
      <div class="board-stat"><div class="board-stat-lbl">이사회 기대치 (경질 ${rules.fireThresholdPct}%↓)</div><div class="board-stat-val">${team.boardExpectation}%</div></div>
      <div class="board-stat"><div class="board-stat-lbl">성적</div><div class="board-stat-val">${wlText(team)} (${pct})</div></div>
      <div class="board-stat"><div class="board-stat-lbl">샐러리캡 연봉(상위 40명) / 상한</div><div class="board-stat-val">${formatWon(s.payrollWon)} / ${formatWon(rules.capUpperWon)}</div></div>
      <div class="board-stat"><div class="board-stat-lbl">연속 초과 / 연속 미달</div><div class="board-stat-val">${s.streak}회 / ${team.capLowerStreak || 0}회</div></div>
    </div>
    ${capBannerHtml}
  `;
}

function renderOfficeCustomizeCheckboxes() {
  const wrap = byId("officeWidgetCheckboxes");
  if (!wrap) return;
  wrap.innerHTML = state.officeSlots.map(slot => `
    <label class="widget-check-item">
      <input type="checkbox" ${slot.enabled ? "checked" : ""} onchange="toggleOfficeWidget('${slot.id}', this.checked)" />
      <span>${esc(slot.title)}</span>
    </label>
  `).join("");
}

/* ==================== 메일함 (오피스) ==================== */
// 트레이드 제의(수락·협상·거절) · 재계약 요청 · 리그 뉴스를 한곳에서. 읽음 표시는 state.mailRead
let mailFilter = "ALL";
function mailReadSet() { if (!Array.isArray(state.mailRead)) state.mailRead = []; return new Set(state.mailRead); }
function markMailRead(id) {
  if (!Array.isArray(state.mailRead)) state.mailRead = [];
  if (!state.mailRead.includes(id)) { state.mailRead.unshift(id); if (state.mailRead.length > 400) state.mailRead.length = 400; saveToStorage(); }
}
// 메일(뉴스 포함)을 누르면 읽음 처리하고 개수 배지까지 바로 갱신 (스크롤 위치 유지)
function openMailItem(id) {
  markMailRead(id);
  const box = byId("officeMailBox");
  const list = box && box.querySelector(".mail-list");
  const top = list ? list.scrollTop : 0;
  if (box) setHtml("officeMailBox", mailboxHtml(getUserTeam()));
  const nl = box && box.querySelector(".mail-list");
  if (nl) nl.scrollTop = top;
}
function markAllMailRead() {
  mailItems(getUserTeam()).forEach(m => markMailRead(m.id));
  renderOffice();
}
function setMailFilter(f) { mailFilter = f; renderOffice(); }
function mailItems(user) {
  const items = [];
  (state.tradeOffers || []).filter(o => o.expiresDay >= calDay()).forEach(o => {
    const from = getTeamById(o.fromTeamId);
    if (!from) return;
    const want = o.wantIds.map(pid => user.roster.find(p => p.id === pid)).filter(Boolean);
    const give = o.giveIds.map(pid => from.roster.find(p => p.id === pid)).filter(Boolean);
    const giveTxt = [...give.map(p => `${p.name}(${p.pos}·${p.age}세·종합 ${getPlayerOvrMetrics(p).current2080})`), ...(o.picks || []).map(k => pickLabel(parsePickKey(k)) + " 지명권"), ...(o.cash ? [`현금 ${formatEokMan(o.cash)}`] : [])].join(", ");
    const giveHtml = [...give.map(p => `${tradePlayerLink(from, p, "office")}(${p.pos}·${p.age}세·종합 ${getPlayerOvrMetrics(p).current2080})`), ...(o.picks || []).map(k => esc(pickLabel(parsePickKey(k))) + " 지명권"), ...(o.cash ? [`현금 ${formatEokMan(o.cash)}`] : [])].join(", ");
    items.push({ id: o.id, kind: "TRADE", icon: "📨", title: `${gmLabel(from)}의 트레이드 제의`, body: `요청: ${want.map(p => p.name).join(", ")} → 제안: ${giveTxt || "-"}`,
      bodyHtml: `요청: ${want.map(p => tradePlayerLink(user, p, "office")).join(", ")} → 제안: ${giveHtml || "-"}`, meta: `${Math.max(0, o.expiresDay - calDay())}일 남음`, offer: o, sort: 3e9 });
  });
  (state.extensionRequests || []).forEach((e, i) => {
    const p = e.player || {};
    items.push({ id: `ext_${p.id || i}`, kind: "CLUB", icon: "✍️", title: `${e.foreign ? "외국인 재계약 협상" : "재계약 요청"} · ${p.name || ""}`, body: `${p.pos || ""} ${p.age ? p.age + "세" : ""} · 희망 연봉 ${e.askWon ? negMoney(e.askWon, p) : "-"}`, meta: "영입/이적 → FA 시장에서 응답", go: "FA", sort: 2e9 });
  });
  getSortedChronologicalNews().slice(0, 60).forEach((n, i) => {
    const club = /트레이드 제의|트레이드 요청|불만|재계약/.test(n.title) && n.title.includes(user.name);
    items.push({ id: n.id, kind: club ? "CLUB" : "NEWS", icon: club ? "🏢" : "📰", title: `[${n.category}] ${n.title}`, body: "", meta: n.dateLabel, sort: 1e9 - i });
  });
  return items;
}
function mailboxHtml(user) {
  const read = mailReadSet();
  const all = mailItems(user);
  const cnt = k => all.filter(m => (k === "ALL" || m.kind === k) && !read.has(m.id)).length;
  const list = all.filter(m => mailFilter === "ALL" || m.kind === mailFilter);
  const chip = (k, label) => `<button class="mail-chip ${mailFilter === k ? "is-on" : ""}" onclick="setMailFilter('${k}')">${label}${cnt(k) ? ` <b>${cnt(k)}</b>` : ""}</button>`;
  const row = m => {
    const unread = !read.has(m.id);
    let act = "";
    if (m.kind === "TRADE") act = `<div class="mail-act"><button class="btn-sm" onclick="event.stopPropagation();mailTradeRespond('${m.id}', true)">수락</button><button class="btn-main" onclick="event.stopPropagation();negotiateTradeOffer('${m.id}')">협상</button><button class="btn-sub" onclick="event.stopPropagation();mailTradeRespond('${m.id}', false)">거절</button></div>`;
    else if (m.go) act = `<div class="mail-act"><button class="btn-sub" onclick="event.stopPropagation();markMailRead('${m.id}');goMarketSub('${m.go}')">바로 가기</button></div>`;
    return `<div class="mail-item ${unread ? "is-unread" : ""} mail-${m.kind.toLowerCase()}" onclick="openMailItem('${m.id}')">
      <div class="mail-line"><span class="mail-ic">${m.icon}</span><span class="mail-title">${esc(m.title)}</span><span class="mail-meta">${esc(m.meta || "")}</span></div>
      ${m.bodyHtml ? `<div class="mail-body">${m.bodyHtml}</div>` : m.body ? `<div class="mail-body">${esc(m.body)}</div>` : ""}${act}</div>`;
  };
  return `<div class="card office-mail">
    <div class="section-title mail-head"><span>📬 메일함${cnt("ALL") ? ` <span class="mail-badge">${cnt("ALL")}</span>` : ""}</span><button class="btn-sub" onclick="markAllMailRead()">모두 읽음</button></div>
    <div class="mail-chips">${chip("ALL", "전체")}${chip("TRADE", "트레이드 제의")}${chip("CLUB", "구단 알림")}${chip("NEWS", "리그 뉴스")}</div>
    <div class="mail-list">${list.length ? list.map(row).join("") : `<div class="sub-info">메일이 없습니다.</div>`}</div>
  </div>`;
}
function goMarketSub(sub) {
  switchTab("market", document.querySelector('.tab[data-tab="market"]'));
  switchMarketSubTab(sub);
}
function mailTradeRespond(id, accept) {
  markMailRead(id);
  if (accept && !isTradeWindowOpen()) { notify("트레이드 마감이 지났습니다."); return; }
  respondTradeOffer(id, accept);
  renderOffice();
}
// 받은 제의를 트레이드 화면으로 불러와서 조건을 바꿔 역제안
function negotiateTradeOffer(id) {
  const o = (state.tradeOffers || []).find(x => x.id === id);
  if (!o) return;
  markMailRead(id);
  if (!isTradeWindowOpen()) { notify("트레이드 마감이 지났습니다."); return; }
  tradeCtx = { teamId: o.fromTeamId, mine: o.wantIds.slice(), theirs: o.giveIds.slice(), cash: -(o.cash || 0), picksMine: [], picksTheirs: (o.picks || []).slice(), offerId: o.id };
  goMarketSub("TRADE");
  notify(`${gmLabel(getTeamById(o.fromTeamId))}의 제의를 불러왔습니다. 받을 선수·지명권·현금을 바꿔서 [트레이드 제안]을 누르면 됩니다.\n(먼저 제의한 구단이라 제의 조건보다 조금 더 요구해도 받아줄 수 있습니다. 원하던 선수를 빼면 관심이 사라집니다.)`);
}

/* ---------- 오피스 › 일정 달력: 내 팀 경기(지난 결과 · 앞으로 대진) + 주요 일정 ---------- */
// 내 팀 경기 결과는 team.calLog[YYYY-MM-DD] = { o: 상대 id, h: 홈 여부, s: 내 점수, a: 상대 점수 }
function recordCalendarResult(ctx, scoreHome, scoreAway) {
  if (ctx.postseason) return;
  const user = [ctx.homeTeam, ctx.awayTeam].find(t => t && t.isUser);
  if (!user) return;
  const home = user === ctx.homeTeam;
  if (!user.calLog || typeof user.calLog !== "object") user.calLog = {};
  const key = formatYmd(getCurrentSeasonDate());
  user.calLog[key] = { o: (home ? ctx.awayTeam : ctx.homeTeam).id, h: home, s: home ? scoreHome : scoreAway, a: home ? scoreAway : scoreHome };
  // 2년 지난 기록은 정리
  const cut = `${state.seasonYear - 1}`;
  Object.keys(user.calLog).forEach(k => { if (k.slice(0, 4) < cut) delete user.calLog[k]; });
}
// 달력 기록이 없는 지난 경기(달력 도입 전 저장 등)를 최근 경기 기록에서 채움
function calBackfill(user, log) {
  if (isOffseason() || !Array.isArray(state.userGameHistory)) return;
  const byName = new Map(state.teams.map(t => [t.name, t]));
  state.userGameHistory.forEach(h => {
    const dm = /^(\d{2})-(\d{2})/.exec(String(h.dateLabel || ""));
    const tm = /^(.+) (\d+) - (\d+) (.+?)(?: \(무승부\))? \(관중/.exec(String(h.text || ""));
    if (!dm || !tm) return;
    const key = `${state.seasonYear}-${dm[1]}-${dm[2]}`;
    if (log[key]) return;
    const away = byName.get(tm[1]), home = byName.get(tm[4]);
    if (!away || !home || (away.id !== user.id && home.id !== user.id)) return;
    const isHome = home.id === user.id, sa = +tm[2], sh = +tm[3];
    log[key] = { o: (isHome ? away : home).id, h: isHome, s: isHome ? sh : sa, a: isHome ? sa : sh };
  });
  if (!user.calLog) user.calLog = log;
}
let calView = null; // { y, m } 보고 있는 달 (m: 0~11)
let calPicked = null; // 선택한 날짜 YYYY-MM-DD
let calSyncKey = null; // 마지막으로 달력을 맞춘 게임 날짜 (날이 바뀌면 그날이 있는 달·날짜로 자동 이동)
function calTodayDate() {
  if (isOffseason()) return new Date(state.seasonYear - 1, 11, 1 + (state.offseason.day || 0));
  if (preseasonActive()) { const ps = preseasonState(); return ps.day ? preseasonToday() : preseasonWaitDate(); }
  return getCurrentSeasonDate();
}
function calScheduleMap(year) {
  const map = new Map();
  for (let d = 0; d < SEASON_GAMES; d++) map.set(formatYmd(gameDayToDate(year, d + 1)), d);
  return map;
}
function calEvents(user, year) {
  const ev = {}; // ymd → [[icon, text]]
  const add = (date, icon, text) => { const k = typeof date === "string" ? date : formatYmd(date); (ev[k] = ev[k] || []).push([icon, text]); };
  const firstWeekday = (y, m, wd) => { const d = new Date(y, m, 1); while (d.getDay() !== wd) d.setDate(d.getDate() + 1); return d; };
  // 시즌
  add(getOpeningDate(year), "🎉", `${year} 시즌 개막`);
  if (openingV2(year)) { const pd = preseasonDates(year); add(pd[0], "🧢", "시범경기 시작"); add(pd[pd.length - 1], "🧢", "시범경기 마지막 날"); }
  add(gameDayToDate(year, SEASON_GAMES), "🏁", "정규시즌 마지막 경기일 (우천 순연 경기는 이후)");
  add(new Date(year, 6, 31), "⏰", "트레이드·울산 영입 마감");
  add(new Date(year, FOREIGN_SWAP_DEADLINE.m - 1, FOREIGN_SWAP_DEADLINE.d), "🌏", "외국인 선수 교체 마감");
  if (allStarBreakOn(year)) { const as = allStarDate(year); add(new Date(year, as.getMonth(), as.getDate() - 2), "⏸️", "올스타 휴식기 시작 (목~일 경기 없음)"); add(new Date(year, as.getMonth(), as.getDate() - 1), "⭐", "퓨처스 올스타전 (명단 발표)"); add(as, "🌟", "KBO 올스타전"); }
  add(firstWeekday(year, 5, 0), "🎖️", "상무 전역 (6월 기수)");
  if (intlEventKind(year)) { const nm = intlEventName(intlEventKind(year)); add(intlCallDate(year), "🇰🇷", `${nm} 야구 대표팀 소집 (팀당 1~3명 · 메달 시 미필 병역 면제)`); add(new Date(year, 8, 1 + INTL_RESULT_DAYS), "🏅", `${nm} 야구 결과 (예정)`); }
  // 오프시즌 (지난 12월 ~ 1월): 드래프트 · 연봉 일정
  const off = day => new Date(year - 1, 11, 1 + day);
  try { add(off(draftDayIndex()), "📝", "신인 드래프트"); add(off(secondDraftDayIndex()), "📝", "2차 드래프트"); } catch (_) {}
  add(off(ARB_FILE_DAY), "⚖️", "연봉조정 신청");
  add(off(ARB_HEARING_DAY), "⚖️", "연봉조정 심판");
  add(off(SALARY_DEADLINE_DAY), "✍️", "연봉 계약 마감");
  // 다음 오프시즌 (올해 12월)
  const nextOff = day => new Date(year, 11, 1 + day);
  add(nextOff(0), "❄️", "오프시즌 시작");
  { const first = new Date(year, 11, 1); const firstMon = 1 + ((8 - first.getDay()) % 7); add(new Date(year, 11, firstMon + 14), "📝", "신인 드래프트 (예정)"); }
  // 우리 선수 일정
  user.roster.forEach(p => {
    if (p.recallDate && p.level !== "1군" && p.recallDate.slice(0, 4) >= String(year - 1)) add(p.recallDate, "🔁", `${p.name} 1군 재등록 가능`);
    if (p.military === "복무중" && p.militaryEndYear && p.militaryEndMonth) add(firstWeekday(p.militaryEndYear, p.militaryEndMonth - 1, 0), "🎖️", `${p.name} 전역 예정 (${p.militaryBranch || "상무"})`);
    if (p.military === "미필" && !p.isForeign) {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(p.birthDate || ""));
      if (m) { const y29 = parseInt(m[1], 10) + FORCED_ENLIST_AGE; if (y29 === year || y29 === year + 1) add(`${y29}-${m[2]}-${m[3]}`, "🪖", `${p.name} 만 ${FORCED_ENLIST_AGE}세 · 현역 입대 예정`); }
    }
  });
  return ev;
}
function calShift(n) {
  const t = calTodayDate();
  if (!calView) calView = { y: t.getFullYear(), m: t.getMonth() };
  if (n === 0) { calView = { y: t.getFullYear(), m: t.getMonth() }; calPicked = formatYmd(t); }
  else { const d = new Date(calView.y, calView.m + n, 1); calView = { y: d.getFullYear(), m: d.getMonth() }; }
  renderOfficeWidgetsGrid(getUserTeam());
}
function calPick(k) { calPicked = calPicked === k ? null : k; renderOfficeWidgetsGrid(getUserTeam()); }
function officeCalendarHtml(user) {
  const today = calTodayDate();
  const todayKey = formatYmd(today);
  if (!calView || calSyncKey !== todayKey) { calView = { y: today.getFullYear(), m: today.getMonth() }; if (calSyncKey !== null) calPicked = todayKey; calSyncKey = todayKey; }
  const { y, m } = calView;
  const year = state.seasonYear;
  const sched = calScheduleMap(year);
  const log = user.calLog || {};
  const ev = calEvents(user, year);
  calBackfill(user, log);
  const gameOn = key => {
    const r = log[key];
    if (r && r.c) { const o = getTeamById(r.o); return { txt: `${r.h ? "vs" : "@"}${o ? teamShort(o) : ""}`, res: "C", opp: o, home: r.h }; }
    if (r) { const o = getTeamById(r.o); return { ex: !!r.x, txt: `${r.h ? "vs" : "@"}${o ? teamShort(o) : ""}`, res: r.s > r.a ? "W" : r.s < r.a ? "L" : "D", score: `${r.s}:${r.a}`, opp: o, home: r.h }; }
    if (openingV2(year) && key.slice(0, 4) === String(year)) {
      const pi = preseasonDates(year).findIndex(d => formatYmd(d) === key);
      if (pi >= 0) {
        const mm = preseasonMatchups(pi + 1).find(x => x.home.id === user.id || x.away.id === user.id);
        if (!mm) return null;
        const home = mm.home.id === user.id, o = home ? mm.away : mm.home;
        return { ex: true, txt: `${home ? "vs" : "@"}${teamShort(o)}`, res: "", opp: o, home };
      }
    }
    if (!sched.has(key) || key.slice(0, 4) !== String(year)) return null;
    const dIdx = sched.get(key);
    const ms = seriesMatchupsForDay(dIdx);
    const mm = ms && ms.find(x => x.home.id === user.id || x.away.id === user.id);
    if (!mm) return null;
    const home = mm.home.id === user.id, o = home ? mm.away : mm.home;
    const past = dIdx < (state.gamesPlayed || 0) && !isOffseason();
    // 지난 날인데 기록이 없으면(달력 도입 전 경기 등) 취소로 단정하지 않고 대진만 표시
    return { txt: `${home ? "vs" : "@"}${teamShort(o)}`, res: "", opp: o, home, past };
  };
  const first = new Date(y, m, 1);
  const days = new Date(y, m + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(`<div class="cal-cell is-empty"></div>`);
  for (let d = 1; d <= days; d++) {
    const key = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const g = gameOn(key);
    const e = ev[key] || [];
    const wd = new Date(y, m, d).getDay();
    const cls = ["cal-cell", key === todayKey ? "is-today" : "", key === calPicked ? "is-picked" : "", wd === 0 ? "is-sun" : wd === 6 ? "is-sat" : "", (wd === 1 || isAllStarBreakDay(new Date(y, m, d))) && sched.has(key) === false && y === year && key >= formatYmd(getOpeningDate(year)) && m <= 8 ? "is-rest" : ""].filter(Boolean).join(" ");
    cells.push(`<div class="${cls}" role="button" tabindex="0" onclick="calPick('${key}')">
      <div class="cal-d">${d}${e.length ? `<span class="cal-ev">${e.slice(0, 2).map(x => x[0]).join("")}</span>` : ""}</div>
      ${g ? `<div class="cal-g ${g.res ? `res-${g.res}` : ""}${g.ex ? " is-ex" : ""}">${esc(g.txt)}${g.res && g.res !== "C" ? `<b>${g.res === "W" ? "승" : g.res === "L" ? "패" : "무"}</b>` : g.res === "C" ? "<b>취소</b>" : ""}</div>` : ""}
    </div>`);
  }
  // 선택한 날 상세
  let detail = "";
  const pk = calPicked && calPicked.slice(0, 7) === `${y}-${String(m + 1).padStart(2, "0")}` ? calPicked : null;
  if (pk) {
    const g = gameOn(pk), e = ev[pk] || [];
    const dt = new Date(pk + "T00:00:00");
    const lines = [];
    if (g) lines.push(`⚾ ${g.ex ? "시범경기 · " : ""}${g.home ? "홈" : "원정"} · ${esc(g.opp ? g.opp.name : "")}${g.score ? ` · <b class="${g.res === "W" ? "money-pos" : g.res === "L" ? "res-loss" : ""}">${g.res === "W" ? "승" : g.res === "L" ? "패" : "무"} ${g.score}</b>` : g.res === "C" ? " · 우천 취소 (잔여 일정으로 순연)" : g.past ? " · 결과 기록 없음" : pk > todayKey ? " · 예정" : ""}`);
    e.forEach(([i, t]) => lines.push(`${i} ${esc(t)}`));
    if (!lines.length) lines.push(dt.getDay() === 1 && m >= 3 && m <= 8 ? "월요일 · 휴식일" : "일정 없음");
    detail = `<div class="cal-detail"><div class="cal-detail-h">${m + 1}월 ${dt.getDate()}일 (${WEEKDAY_KO[dt.getDay()]})${pk === todayKey ? " · 오늘" : ""}</div>${lines.map(x => `<div>${x}</div>`).join("")}</div>`;
  }
  // 다가오는 일정 (오늘부터 3건)
  const upcoming = Object.keys(ev).filter(k => k >= todayKey).sort().slice(0, 3).map(k => `<span class="cal-up">${k.slice(5).replace("-", "/")} ${ev[k][0][0]} ${esc(ev[k][0][1])}</span>`).join("");
  const next = (() => { for (let i = 0; i < 20; i++) { const d = new Date(today.getTime()); d.setDate(d.getDate() + (isOffseason() ? i : i + 1)); const k = formatYmd(d); const g = gameOn(k); if (g && !g.res) return `${k.slice(5).replace("-", "/")}(${WEEKDAY_KO[d.getDay()]}) ${g.home ? "홈" : "원정"} ${esc(g.opp.name)}`; } return ""; })();
  return `<div class="cal-head"><button class="btn-sub" onclick="calShift(-1)">◀</button><b>${y}년 ${m + 1}월</b><button class="btn-sub" onclick="calShift(1)">▶</button><button class="btn-sub cal-today" onclick="calShift(0)">오늘</button></div>
    ${next ? `<div class="sub-info mb-6">다음 경기: <b>${next}</b></div>` : ""}
    <div class="cal-grid">${WEEKDAY_KO.map((w, i) => `<div class="cal-wd ${i === 0 ? "is-sun" : i === 6 ? "is-sat" : ""}">${w}</div>`).join("")}${cells.join("")}</div>
    ${detail}
    ${upcoming ? `<div class="cal-ups">${upcoming}</div>` : ""}`;
}
function renderOfficeWidgetsGrid(userTeam) {
  const grid = byId("officeWidgetsGrid");
  if (!grid) return;
  const mailOn = state.officeSlots.some(s => s.id === "MAILBOX" && s.enabled);
  setHtml("officeMailBox", mailOn ? mailboxHtml(userTeam) : "");
  // 일정 달력은 메일함 위에 (그리드 밖)
  const calSlot = state.officeSlots.find(s => s.id === "CALENDAR" && s.enabled);
  setHtml("officeCalBox", calSlot ? `<div class="card office-cal mb-10"><div class="section-title">${esc(calSlot.title)}</div>${officeCalendarHtml(userTeam)}</div>` : "");
  const enabledSlots = state.officeSlots.filter(s => s.enabled && s.id !== "MAILBOX" && s.id !== "CALENDAR");
  if (enabledSlots.length === 0) {
    grid.innerHTML = `<div class="card sub-info">활성화된 위젯이 없습니다. [위젯 편집]에서 선택해 주세요.</div>`;
    return;
  }
  grid.innerHTML = enabledSlots.map(slot => {
    let bodyHtml = "";
    if (slot.id === "CALENDAR") {
      return `<div class="card office-cal"><div class="section-title">${esc(slot.title)}</div>${officeCalendarHtml(userTeam)}</div>`;
    }
    if (slot.id === "TEAM_SUMMARY") {
      bodyHtml = `<div class="sub-info">연고지: ${esc(userTeam.homeRegion)} · 예산: ${formatWon(userTeam.budgetWon)} · 전력: ${userTeam.rating}</div>`;
    } else if (slot.id === "LEAGUE_TRANSACTIONS") {
      const news = getSortedChronologicalNews().slice(0, 4);
      bodyHtml = news.length > 0
        ? news.map(n => `<div class="tx-item"><div><span class="highlight">[${esc(n.category)}]</span> ${esc(n.title)}</div><div class="tx-meta">${esc(n.dateLabel)}</div></div>`).join("")
        : `<div class="sub-info">최근 뉴스가 없습니다.</div>`;
    } else if (slot.id === "STANDINGS_PREVIEW") {
      const top5 = sortByWinPct(state.teams).slice(0, 5);
      bodyHtml = top5.map((t, i) => `<div class="sub-info">${i + 1}. ${esc(t.name)} (${wlText(t)})</div>`).join("");
    } else {
      const c1 = userTeam.roster.filter(p => p.level === "1군").length;
      const c2 = userTeam.roster.filter(p => p.level === "2군").length;
      const cIl = userTeam.roster.filter(p => p.level === "IL").length;
      bodyHtml = `<div class="sub-info">1군 ${c1}명 · 2군 ${c2}명 · IL ${cIl}명</div>`;
    }
    return `<div class="card"><div class="section-title">${esc(slot.title)}</div>${bodyHtml}</div>`;
  }).join("");
}

function renderStandings() {
  { const sel = byId("standingsViewSel"); if (sel && sel.value !== activeStandingsSubTab) sel.value = activeStandingsSubTab; }
  const teamBox = byId("standingsTeamBox"), ldBox = byId("standingsLeadersBox");
  if (teamBox) teamBox.style.display = activeStandingsSubTab === "TEAM" ? "" : "none";
  if (ldBox) { ldBox.style.display = activeStandingsSubTab === "TEAM" ? "none" : ""; if (activeStandingsSubTab !== "TEAM") ldBox.innerHTML = leadersHtml(activeStandingsSubTab); }
  renderPostseasonBracket();
  setHtml("preseasonBox", preseasonStandingsHtml());
  const sorted = sortByWinPct(state.teams);
  const leader = sorted[0];
  setHtml("standingsBody", sorted.map((t, idx) => {
    const gb = idx === 0 ? "-" : (((leader.w - t.w) + (t.l - leader.l)) / 2).toFixed(1);
    return `
      <tr>
        <td>${idx + 1}</td>
        <td><span class="clickable-name" onclick="openTeamDetailPage(${t.id}, 'standings')">${esc(t.name)}</span> ${t.isUser ? "★" : ""}</td>
        <td>${gamesOf(t)}</td>
        <td>${t.w}</td>
        <td>${t.d || 0}</td>
        <td>${t.l}</td>
        <td>${formatPct(t.w, t.l)}</td>
        <td>${gb}</td>
        <td>${t.rating}</td>
      </tr>
    `;
  }).join(""));

  const sTeams = sortByWinPct([...(state.secondTeams || []), ...futuresExtraTeams()]);
  setHtml("secondStandingsBody", sTeams.map((st, idx) => {
    const ft = st.extra ? { name: st.extra === "SANGMU" ? "-" : "독립구단" } : getFirstTeamByCode(st.firstTeamCode);
    return `
      <tr>
        <td>${idx + 1}</td>
        <td>${esc(st.name)}</td>
        <td>${ft ? esc(ft.name) : esc(st.firstTeamCode)}</td>
        <td>${st.w + st.l}</td>
        <td>${st.w}</td>
        <td>${st.l}</td>
        <td>${formatPct(st.w, st.l)}</td>
      </tr>
    `;
  }).join(""));
  setText("secondLeagueCodeRange", getSecondLeagueCodeRangeText());

  setHtml("userRecentGames", (state.userGameHistory || []).length > 0
    ? state.userGameHistory.map(g => `<div class="log-item">${g.won === null ? "<span class='sub-info'>무</span>" : g.won ? "<span class='money-pos'>승</span>" : "<span class='res-loss'>패</span>"} ${esc(g.dateLabel)} — ${esc(g.text)}</div>`).join("")
    : `<div class="sub-info">아직 우리 팀 경기 기록이 없습니다.</div>`);
}

// 2군 팀 코드 범위 문구 (예: T00011~T00020). 매핑을 바꿔도 화면 문구가 따라감
function getSecondLeagueCodeRangeText() {
  const codes = (state.secondTeams || []).map(st => st.code).filter(Boolean).sort();
  return codes.length ? `${codes[0]}~${codes[codes.length - 1]}` : "";
}

function getFirstLeagueCodeRangeText() {
  const codes = state.teams.map(t => t.code).filter(Boolean).sort();
  return codes.length ? `${codes[0]}~${codes[codes.length - 1]}` : "";
}

function changeRosterPage(delta, fromBottom) {
  const before = rosterPage;
  rosterPage = Math.max(1, rosterPage + Number(delta || 0));
  renderRoster();
  // 표 아래 버튼으로 넘겼으면 새 페이지의 첫 줄이 보이게 페이지 정보 줄로 스크롤
  if (fromBottom && rosterPage !== before) {
    const anchor = byId("rosterPageInfo");
    if (anchor) {
      const bar = document.querySelector(".topbar");
      const barH = bar && getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0;
      window.scrollTo({ top: Math.max(0, anchor.getBoundingClientRect().top + window.scrollY - barH - 8), behavior: "smooth" });
    }
  }
}

function renderRoster() {
  const teamId = parseInt(getVal("teamSelect", "0"), 10);
  const squadFilter = getVal("squadFilter", "ALL") || "ALL";
  const posFilter = getVal("posFilter", "ALL") || "ALL";
  const schoolQuery = getVal("schoolSearchInput").trim().toLowerCase();
  const nameQuery = getVal("nameSearchInput").trim().toLowerCase().replace(/\s+/g, "");

  const team = getTeamById(teamId);

  // 군별 인원을 한 번의 순회로 집계 (기존: filter 5번)
  const counts = { "1군": 0, "2군": 0, IL: 0, "군보류": 0 };
  let il10 = 0, il60 = 0;
  team.roster.forEach(p => { counts[p.level] = (counts[p.level] || 0) + 1; if (p.level === "IL") { if (injuryIl(p.injury, p) === 60) il60++; else il10++; } });
  const reserveCnt = reserveCount(team);
  const devCnt = team.roster.filter(p => p.isDevelopmental && p.level !== "군보류").length;

  setText("rosterSquadCounts",
    `1군 ${counts["1군"]}/${getActiveFirstSquadLimit()}명(출전 ${GAME_ENTRY_LIMIT}명) · 2군 ${counts["2군"]}명 · IL-10 ${il10}명 · IL-60 ${il60}명 · 군보류 ${counts["군보류"]}명 · 보류 ${reserveCnt}/${RESERVE_LIST_LIMIT}${devCnt ? ` · 육성 ${devCnt}명` : ""}`);

  const filtered = team.roster
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => {
      if (squadFilter === "1군" || squadFilter === "FIRST") return p.level === "1군";
      if (squadFilter === "2군" || squadFilter === "SECOND") return p.level === "2군";
      if (squadFilter === "IL") return p.level === "IL";
      if (squadFilter === "IL10") return p.level === "IL" && injuryIl(p.injury, p) !== 60;
      if (squadFilter === "IL60") return p.level === "IL" && injuryIl(p.injury, p) === 60;
      if (squadFilter === "MILITARY") return p.level === "군보류";
      return p.level !== "군보류";
    })
    .filter(({ p }) => {
      const d = getVal("posDetailFilter", "ALL") || "ALL";
      if (posFilter === "PITCHER") return isPitcherPos(p.pos) && (d === "ALL" || p.pos === d);
      if (posFilter === "BATTER") {
        if (isPitcherPos(p.pos)) return false;
        if (d === "IF") return ["1B", "2B", "3B", "SS"].includes(p.pos);
        if (d === "OF") return ["LF", "CF", "RF"].includes(p.pos);
        return d === "ALL" || p.pos === d;
      }
      return true;
    })
    .filter(({ p }) => {
      if (!nameQuery) return true;
      return `${p.name || ""}${p.nickname || ""}`.toLowerCase().replace(/\s+/g, "").includes(nameQuery) || String(p.number) === nameQuery;
    })
    .filter(({ p }) => {
      if (!schoolQuery) return true;
      const hay = `${p.birthRegion || ""} ${p.highSchool || ""} ${p.college || ""}`.toLowerCase();
      return hay.includes(schoolQuery);
    });
  if (rosterSort !== "DEFAULT") {
    const dir = rosterSort === "NUM_DESC" ? -1 : 1;
    const num = x => { const v = parseInt(x.p.number, 10); return Number.isNaN(v) ? 999 : v; };
    filtered.sort((a, b) => dir * (num(a) - num(b)) || a.idx - b.idx);
  }
  setVal("rosterSortSelect", rosterSort);
  { const th = byId("rosterNumTh"); if (th) th.textContent = `등번호${rosterSort === "NUM_ASC" ? " ▴" : rosterSort === "NUM_DESC" ? " ▾" : ""}`; }

  const totalPages = Math.max(1, Math.ceil(filtered.length / ROSTER_PAGE_SIZE));
  rosterPage = Math.max(1, Math.min(totalPages, rosterPage));
  const startIdx = (rosterPage - 1) * ROSTER_PAGE_SIZE;
  const pageRows = filtered.slice(startIdx, startIdx + ROSTER_PAGE_SIZE);
  const pageInfoText = `${rosterPage} / ${totalPages} 페이지 (총 ${filtered.length}명)`;
  setText("rosterPageInfo", pageInfoText);
  setText("rosterPageInfoBottom", pageInfoText);
  renderCompareBar();

  setHtml("rosterBody", pageRows.map(({ p, idx }) => {
    const ovr = getPlayerOvrMetrics(p);
    const bodyText = `${p.heightCm || "-"}cm · ${p.weightKg || "-"}kg`;
    const originText = p.isForeign || (p.nationality && p.nationality !== "대한민국")
      ? esc(p.nationality || "외국")
      : esc(`대한민국 · ${p.birthRegion || "-"}/${p.highSchool || "-"}${p.college ? `(${p.college})` : ""}`);

    const earlyReturnBtn = (team.isUser && p.level === "IL" && p.injury && p.injury.daysLeft > 0 && p.injury.daysLeft <= 3 && !(p.injury.ilLeft > 0))
      ? `<button class="btn-xs" onclick="earlyReturnFromIl(${team.id}, '${p.id}')">조기복귀</button>`
      : "";

    return `
      <tr>
        <td>${numText(p)}</td>
        <td>
          <span class="clickable-name${recallNameCls(p)}"${recallNameTitle(p)} onclick="openPlayerDetailPage(${team.id}, ${idx}, 'roster')">${esc(p.name)}</span>${franchiseMarkHtml(p, team)}
          <div class="sub-info">${p.age}세 · ${handText(p)}</div>${staminaBarHtml(p, true)}
        </td>
        <td><span class="${p.level === "1군" ? "tag-1st" : p.level === "IL" ? "tag-il" : "tag-2nd"}" ${p.injury ? `title="${esc(injuryStatusText(p.injury, p))}"` : ""}>${ilLabel(p)}</span>${p.isDevelopmental ? ` <span class="tag-dev">육성</span>` : ""}${p.injury ? `<div class="sub-info ${isHurt(p) && p.level !== "IL" ? "res-loss" : ""}">${isHurt(p) && p.level !== "IL" ? "🩹 출전 불가 · " : ""}${esc(injuryName(p.injury))}</div>` : ""}</td>
        <td>${p.pos}</td>
        <td class="cell-clip"><div>${bodyText}</div><div class="sub-info">${originText}</div></td>
        <td>${salaryText(p)}</td>
        <td><span class="stars">${starGlyphs(ovr.currentStars)}</span></td>
        <td>
          ${p.level === "IL" ? (ilReady(p) && team.isUser ? `<button class="btn-xs" onclick="activateFromIl(${team.id}, '${p.id}', '1군')">1군 등록</button> <button class="btn-xs" onclick="activateFromIl(${team.id}, '${p.id}', '2군')">2군</button>` : `<span class="sub-info">${p.injury && p.injury.daysLeft > 0 ? `회복 ${p.injury.daysLeft}일` : p.injury ? `등록 ${p.injury.ilLeft}일` : ""}</span>`)
            : p.level !== "1군" && recallWaitDays(p) ? recallWaitBtn(p)
            : `<button class="btn-xs" onclick="togglePlayerSquad(${team.id}, '${p.id}')">${p.level === "1군" ? "말소" : "등록"}</button>`}
          ${isHurt(p) && p.level !== "IL" && team.isUser ? `<button class="btn-xs btn-danger-xs" onclick="openInjuryRegister(${team.id}, '${p.id}')">🩹 IL 등록</button>` : ""}
          ${p.isDevelopmental && team.isUser ? `<button class="btn-xs" onclick="convertDevelopmental(${team.id}, '${p.id}')">정식 전환</button>` : ""}
          <button class="btn-xs ${compareIds.includes(p.id) ? "is-on" : ""}" onclick="toggleCompare('${p.id}')">${compareIds.includes(p.id) ? "비교 ✓" : "비교"}</button>
          ${earlyReturnBtn}
        </td>
      </tr>
    `;
  }).join(""));
}

// 출신 학교 검색칸: 글자 입력이 멈춘 뒤 0.25초 후 한 번만 다시 그림
let rosterSearchTimer = null;
function onRosterSearchInput() {
  clearTimeout(rosterSearchTimer);
  rosterSearchTimer = setTimeout(() => {
    rosterPage = 1;
    renderRoster();
  }, 250);
}

function earlyReturnFromIl(teamId, playerId) {
  const team = state.teams.find(t => t.id === Number(teamId));
  if (!team) return;
  const p = team.roster.find(x => x.id === playerId);
  if (!p || !p.injury) return;
  if (p.injury.ilLeft > 0) { notify(`${p.name}: ${p.injury.il}일 부상자 명단 최소 등록 기간이 ${p.injury.ilLeft}일 남았습니다.`); return; }
  // 주의: 안내 문구의 "재부상 확률 ×3"은 아직 시뮬레이션에 반영되지 않음 (earlyReturnUntil만 기록)
  p.earlyReturn = { part: p.injury.part, untilDay: (state.gamesPlayed || 0) + 14 };
  p.injury = null;
  p.level = "2군";
  p.squad = "SECOND";
  saveToStorage();
  renderAll();
  notify(`${p.name} 선수가 조기 복귀했습니다(14일간 동일 부위 재부상 확률 ×3 적용).`);
}

function togglePlayerSquad(teamId, playerId) {
  const team = state.teams.find(t => t.id === Number(teamId));
  if (!team) return;
  const player = team.roster.find(p => p.id === playerId);
  if (!player) return;
  migratePlayerRosterFields(player);
  const nextLevel = player.level === "1군" ? "2군" : "1군";
  const check = validateRosterLevelMove(team, player, nextLevel, { allowRecallBypass: false });
  if (!check.ok) {
    notify(check.reason);
    return;
  }
  if (player.level === "IL") player.injury = null;
  player.level = nextLevel;
  player.squad = nextLevel === "1군" ? "FIRST" : "SECOND";
  pushLeagueNews(nextLevel === "1군" ? "등록" : "말소", {
    팀: team.name,
    선수: `${numText(player)} ${player.name}(${player.pos})`,
    금액: salaryText(player),
    출신지역: player.birthRegion || "",
    출신고: player.highSchool || "",
    출신대: player.college || "없음"
  });
  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
  saveToStorage();
  renderAll();
}

// 서브탭 패널 표시 공통 처리: 패널 id는 `${prefix}${key}` 형식
function showSubPanels(prefix, keys, activeKey) {
  keys.forEach(k => {
    const el = byId(`${prefix}${k}`);
    if (el) el.style.display = k === activeKey ? "block" : "none";
  });
}

function switchLineupSubTab(sub) {
  activeLineupSubTab = sub === "BATTER" ? "BATTER" : "PITCHER";
  byId("lineupPitcherPanel").style.display = activeLineupSubTab === "PITCHER" ? "block" : "none";
  byId("lineupBatterPanel").style.display = activeLineupSubTab === "BATTER" ? "block" : "none";
  markSubTab("lineup", activeLineupSubTab);
  renderLineup();
}

function switchBatterSplit(split) {
  activeBatterSplit = split === "LHP" ? "LHP" : "RHP";
  markSubTab("batterSplit", activeBatterSplit);
  renderLineup();
}

function copyCurrentBatterLineup() {
  const { target } = getActiveLineupTargetTeam();
  ensureLineupSlots(target);
  copiedBatterLineup = target.lineups[activeBatterSplit].map(x => ({ ...x }));
  notify(`대 ${activeBatterSplit} 야수 라인업이 복사되었습니다. 반대쪽(${activeBatterSplit === "RHP" ? "LHP" : "RHP"}) 탭으로 가서 붙여넣으세요.`);
}

function pasteCurrentBatterLineup() {
  if (!copiedBatterLineup) {
    notify("먼저 [라인업 복사]를 눌러 주세요.");
    return;
  }
  const { target } = getActiveLineupTargetTeam();
  ensureLineupSlots(target);
  target.lineups[activeBatterSplit] = copiedBatterLineup.map(x => ({ ...x }));
  saveToStorage();
  renderLineup();
  notify(`대 ${activeBatterSplit} 야수 라인업에 붙여넣었습니다.`);
}

function updateRotationSize(val) {
  const size = [3, 4, 5, 6].includes(Number(val)) ? Number(val) : 5;
  const { target } = getActiveLineupTargetTeam();
  target.rotationSize = size;
  saveToStorage();
  renderLineup();
}

function updateCloser(pid) {
  const { target } = getActiveLineupTargetTeam();
  target.closerId = pid;
  saveToStorage();
}

function updateSetupPitcher(pid) {
  const { target } = getActiveLineupTargetTeam();
  target.setupId = pid;
  saveToStorage();
}

function updateBullpenRole(pid, role) {
  const { target } = getActiveLineupTargetTeam();
  if (!target.rpRoles) target.rpRoles = {};
  if (role === "마무리") { if (target.setupId === pid) target.setupId = ""; target.closerId = pid; }
  else if (role === "셋업") { if (target.closerId === pid) target.closerId = ""; target.setupId = pid; }
  else {
    if (target.closerId === pid) target.closerId = "";
    if (target.setupId === pid) target.setupId = "";
    target.rpRoles[pid] = role;
  }
  saveToStorage();
  renderLineup();
}
function setNextStarter(idx) {
  const { target } = getActiveLineupTargetTeam();
  target.rotationIdx = Math.max(0, parseInt(idx, 10) || 0);
  saveToStorage();
  renderLineup();
}

// 라인업 기록표: 1군 보기는 1군 기록, 2군 보기는 퓨처스 기록
let lineupStatLevel = "1군";
const lvStats = p => (lineupStatLevel === "2군" ? (p.stats2 || createEmptyStats()) : (p.stats || createEmptyStats()));
// 라인업 > 야수진: 상단 야수 기록표 + 타순(선수·수비 위치) + 벤치
// 라인업 기록표의 1군 말소 / 1군 등록 버튼 (로스터 탭과 같은 togglePlayerSquad 사용)
function lineupSquadBtn(team, p) {
  if (!team || !team.isUser || !p) return "";
  if (p.level === "1군") return `<button class="btn-xs" onclick="togglePlayerSquad(${team.id}, '${p.id}')">말소</button>`;
  if (p.level === "2군" && !p.isDevelopmental && recallWaitDays(p)) return recallWaitBtn(p);
  if (p.level === "2군" && !p.isDevelopmental) return `<button class="btn-xs" onclick="togglePlayerSquad(${team.id}, '${p.id}')">1군 등록</button>`;
  return `<span class="sub-info">${esc(p.level || "")}</span>`;
}
function renderBatterLineupTables(firstTeam, batters, slots, batterItems, posItems) {
  const lg = leagueConsts();
  const slotOf = new Map(slots.map((sl, i) => [sl.playerId, { i, pos: sl.pos }]));
  const nameLink = p => `<span class="clickable-name${recallNameCls(p)}"${recallNameTitle(p)} onclick="openPlayerDetailPage(${firstTeam.id}, ${firstTeam.roster.indexOf(p)}, 'lineup')">${esc(p.name)}</span>${franchiseMarkHtml(p, firstTeam)}${staminaBarHtml(p)}`;
  const avg = s => s.ab ? rate3(s.h / s.ab) : "-";
  const obp = s => { const pa = s.ab + (s.bb || 0); return pa ? rate3((s.h + (s.bb || 0)) / pa) : "-"; };
  const sorted = [...batters].sort((a, b) => {
    const x = slotOf.get(a.id), y = slotOf.get(b.id);
    if (x && y) return x.i - y.i;
    if (x || y) return x ? -1 : 1;
    return ((lvStats(b).ab || 0) + (lvStats(b).bb || 0)) - ((lvStats(a).ab || 0) + (lvStats(a).bb || 0));
  });
  const head = ["포지션", "#", "이름", "투", "타", "경기(선발)", "타석", "타수", "득점", "안타", "2루타", "3루타", "홈런", "타점", "볼넷", "삼진", "도루(실패)", "타율", "출루율", "장타율", "OPS", "WAR", "등록"];
  const rows = sorted.map(p => {
    const s = { ...createEmptyStats(), ...(lvStats(p) || {}) };
    const sl = slotOf.get(p.id);
    const slg = s.ab ? (s.h + s.d2 + 2 * s.d3 + 3 * s.hr) / s.ab : null;
    const ob = (s.ab + (s.bb || 0)) ? (s.h + (s.bb || 0)) / (s.ab + (s.bb || 0)) : null;
    return [sl ? `<b>${sl.pos}</b>` : `<span class="sub-info">${p.pos}</span>`, p.number, nameLink(p), p.throws, p.bats, `${s.g}(${s.gsb || 0})`, s.ab + (s.bb || 0), s.ab, s.r || 0, s.h, s.d2 || 0, s.d3 || 0, s.hr, s.rbi, s.bb || 0, s.so, `${s.sb || 0}(${s.cs || 0})`, avg(s), obp(s), slg == null ? "-" : rate3(slg), slg == null ? "-" : rate3((ob || 0) + slg).replace(/^1\./, "1."), warText(calcWar(s, false, p.pos, lg)), lineupSquadBtn(firstTeam, p)];
  });
  setHtml("batterStatsTable", `<div class="table-wrap stats-wide lu-stats"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);

  const byId2 = new Map(batters.map(p => [p.id, p]));
  setHtml("batterLineupList", `<div class="table-wrap"><table class="lu-rot"><thead><tr><th>#</th><th>타</th><th>타자</th><th>수비</th><th>타율</th><th>홈런</th><th>타점</th></tr></thead><tbody>${slots.map((slot, idx) => {
    const p = byId2.get(slot.playerId);
    const s = p ? { ...createEmptyStats(), ...lvStats(p) } : null;
    return `<tr>
      <td>${idx + 1}</td><td>${p ? p.bats : ""}</td>
      <td class="ta-left"><select aria-label="${idx + 1}번 타자" onchange="updateBatterSlot(${idx}, this.value, null)"><option value="">-- 선수 선택 --</option>${optionsHtml(batterItems, slot.playerId)}</select></td>
      <td><select class="pos-select" aria-label="${idx + 1}번 수비 위치" onchange="updateBatterSlot(${idx}, null, this.value)"><option value="" ${slot.pos ? "" : "selected"}>-- 포지션 선택 --</option>${optionsHtml(posItems, slot.pos)}</select></td>
      <td>${s ? avg(s) : ""}</td><td>${s ? s.hr : ""}</td><td>${s ? s.rbi : ""}</td>
    </tr>`;
  }).join("")}</tbody></table></div>`);

  // 벤치: 포지션순 자동 정렬 (C → 1B → 2B → 3B → SS → LF → CF → RF → DH), 같은 포지션은 타석 많은 순
  const posRank = p => { const i = TABLE_POS_ORDER.indexOf(p.pos); return i < 0 ? 99 : i; };
  const bench = sorted.filter(p => !slotOf.has(p.id)).sort((a, b) => posRank(a) - posRank(b));
  setHtml("batterBenchList", bench.length ? `<div class="table-wrap"><table class="lu-pen"><thead><tr><th>타</th><th>이름</th><th>포지션</th><th>타율</th><th>홈런</th><th>도루</th><th>상태</th></tr></thead><tbody>${bench.map(p => {
    const s = { ...createEmptyStats(), ...lvStats(p) };
    const resting = (firstTeam.restingTwo || []).includes(p.id);
    return `<tr><td>${p.bats}</td><td class="ta-left">${nameLink(p)}</td><td>${posKorean(p)}</td><td>${avg(s)}</td><td>${s.hr}</td><td>${s.sb || 0}</td><td>${p.injury ? '<span class="res-loss">부상</span>' : resting ? "휴식" : "대기"}</td></tr>`;
  }).join("")}</tbody></table></div>` : `<div class="sub-info">벤치 야수가 없습니다.</div>`);
}

// 라인업 > 투수진: 상단 투수 기록표 + 선발 로테이션 + 불펜 보직
function renderPitchingStaff(firstTeam, target, pitchers, rotSize) {
  const inRotation = new Set(target.rotation.slice(0, rotSize).filter(Boolean));
  const roleOf = p => p.id === target.closerId ? "CP" : p.id === target.setupId ? "SU" : inRotation.has(p.id) ? "SP" : "RP";
  const order = { SP: 0, RP: 1, SU: 2, CP: 3 };
  const rotIdx = id => target.rotation.indexOf(id);
  const sorted = [...pitchers].sort((a, b) => order[roleOf(a)] - order[roleOf(b)] || (roleOf(a) === "SP" ? rotIdx(a.id) - rotIdx(b.id) : (lvStats(b).ipOuts || 0) - (lvStats(a).ipOuts || 0)));
  const lg = leagueConsts();
  const nameLink = p => `<span class="clickable-name${recallNameCls(p)}"${recallNameTitle(p)} onclick="openPlayerDetailPage(${firstTeam.id}, ${firstTeam.roster.indexOf(p)}, 'lineup')">${esc(p.name)}</span>${franchiseMarkHtml(p, firstTeam)}${staminaBarHtml(p)}`;
  const head = ["보직", "#", "이름", "투", "경기", "선발", "승", "패", "세", "홀", "이닝", "피안타", "피홈런", "자책", "볼넷", "삼진", "ERA", "WHIP", "HR/9", "BB/9", "K/9", "FIP", "WAR", "등록"];
  const rows = sorted.map(p => {
    const s = { ...createEmptyStats(), ...(lvStats(p) || {}) };
    const o = s.ipOuts;
    const fip = calcFip(s, lg);
    return [roleOf(p), p.number, nameLink(p), p.throws, s.g, s.gs || 0, s.w, s.l, s.sv, s.hld, ipText(o), s.ha || 0, s.hra || 0, s.er, s.bba || 0, s.k,
      per9(s.er, o), o ? ((s.ha + s.bba) * 3 / o).toFixed(2) : "-", per9(s.hra, o), per9(s.bba, o), per9(s.k, o), fip == null ? "-" : fip.toFixed(2), warText(calcWar(s, true, p.pos, lg)), lineupSquadBtn(firstTeam, p)];
  });
  setHtml("pitcherStatsTable", `<div class="table-wrap stats-wide lu-stats"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);

  // 선발 로테이션
  const nextIdx = (target.rotationIdx || 0) % Math.max(1, rotSize);
  const spItems = pitchers.map(p => [p.id, `${p.name} (${p.pos})`]);
  const lastPitch = p => { const l = (p.recentPitchLog3d || [])[0]; if (!l) return "-"; const d = (state.gamesPlayed || 0) - l.day; return d < 0 || d > 7 ? "-" : `${d === 0 ? "오늘" : `${d}일 전`} ${l.pitches}구`; };
  setHtml("rotationList", `<div class="table-wrap"><table class="lu-rot"><thead><tr><th>#</th><th>투</th><th>선발 투수</th><th>선발</th><th>승</th><th>패</th><th>이닝</th><th>ERA</th><th>최근 투구</th></tr></thead><tbody>${Array.from({ length: 6 }, (_, idx) => {
    const p = pitchers.find(x => x.id === target.rotation[idx]);
    const s = p ? { ...createEmptyStats(), ...lvStats(p) } : null;
    const off = idx >= rotSize;
    return `<tr class="${off ? "lu-off" : ""}">
      <td><span class="lu-slot ${idx === nextIdx && !off ? "is-next" : ""}">${idx + 1}</span></td>
      <td>${p ? p.throws : ""}</td>
      <td class="ta-left"><select aria-label="${idx + 1}선발" onchange="setRotationSlot(${idx}, this.value)"><option value="">${off ? "-- 대기 --" : "-- 미지정 --"}</option>${optionsHtml(spItems, target.rotation[idx] || "")}</select></td>
      <td>${s ? s.gs || 0 : ""}</td><td>${s ? s.w : ""}</td><td>${s ? s.l : ""}</td><td>${s ? ipText(s.ipOuts) : ""}</td><td>${s ? per9(s.er, s.ipOuts) : ""}</td><td>${p ? lastPitch(p) : ""}</td>
    </tr>`;
  }).join("")}</tbody></table></div>`);
  setHtml("nextStarterSelect", Array.from({ length: rotSize }, (_, i) => {
    const p = pitchers.find(x => x.id === target.rotation[i]);
    return `<option value="${i}" ${i === nextIdx ? "selected" : ""}>${i + 1} - ${p ? esc(p.name) : "미지정"}</option>`;
  }).join(""));

  // 불펜: 보직(마무리/셋업/필승조/추격조/원포인트/스윙맨)
  // 보직 순서대로 자동 정렬: 마무리 → 셋업 → 필승조 → 추격조 → 롱릴리프 → 원포인트 → 스윙맨 (같은 보직은 이닝 많은 순)
  const roleOpts = ["마무리", "셋업", ...BULLPEN_ROLES];
  const penRole = p => p.id === target.closerId ? "마무리" : p.id === target.setupId ? "셋업" : (target.rpRoles[p.id] || "추격조");
  const roleRank = p => { const i = roleOpts.indexOf(penRole(p)); return i < 0 ? 99 : i; };
  const pen = pitchers.filter(p => !inRotation.has(p.id)).sort((a, b) => roleRank(a) - roleRank(b) || (lvStats(b).ipOuts || 0) - (lvStats(a).ipOuts || 0));
  setHtml("bullpenRoleList", pen.length ? `<div class="table-wrap"><table class="lu-pen"><thead><tr><th>투</th><th>불펜</th><th>보직</th><th>이닝</th><th>K/9</th><th>ERA</th><th>세</th><th>홀</th><th>최근 투구</th></tr></thead><tbody>${pen.map(p => {
    const s = { ...createEmptyStats(), ...lvStats(p) };
    const role = penRole(p);
    return `<tr><td>${p.throws}</td><td class="ta-left">${nameLink(p)}</td>
      <td><select class="role-select" aria-label="${esc(p.name)} 보직" onchange="updateBullpenRole('${p.id}', this.value)">${optionsHtml(roleOpts.map(r => [r, r]), role)}</select></td>
      <td>${ipText(s.ipOuts)}</td><td>${per9(s.k, s.ipOuts)}</td><td>${per9(s.er, s.ipOuts)}</td><td>${s.sv}</td><td>${s.hld}</td><td>${lastPitch(p)}</td></tr>`;
  }).join("")}</tbody></table></div>` : `<div class="sub-info">불펜 투수가 없습니다.</div>`);
  setHtml("closerSelect", `<option value="">-- 선택 --</option>${optionsHtml(pitchers.map(p => [p.id, p.name]), target.closerId)}`);
  setHtml("setupSelect", `<option value="">-- 선택 --</option>${optionsHtml(pitchers.map(p => [p.id, p.name]), target.setupId)}`);
}

// AI 자동 추천: 수비 위치별로 그 포지션 숙련도까지 반영해 가장 적합한 타자를 배치하고,
// 로테이션(선발 능력순)·마무리·셋업도 비어 있으면 채움.
// 기존 문제: ① 포지션 무시하고 타격 상위 9명을 C·1B… 순서로 배정 ② 2군 라인업인데 1군 선수까지 후보에 포함
// 타순 모두 지우기: 지금 보고 있는 타순(대 우투/대 좌투)의 9자리를 비움. [되돌리기]로 원래대로, [저장]해야 확정
function clearLineupSlots() {
  const { target } = getActiveLineupTargetTeam();
  ensureLineupSlots(target);
  target.lineups[activeBatterSplit] = createEmptyLineupSlots().map(sl => ({ ...sl, pos: "" })); // 수비 위치도 공란
  luClearedKey = activeBatterSplit; // 빈 타순을 기본 타순으로 다시 채우지 않음
  renderLineup();
}
let luClearedKey = null;
function autoFillBestLineup() {
  const { target, rosterSource } = getActiveLineupTargetTeam();
  ensureLineupSlots(target);
  const batters = rosterSource.filter(p => !isPitcherPos(p.pos));
  const pitchers = rosterSource.filter(p => isPitcherPos(p.pos));

  const used = new Set();
  const fitScore = (p, pos) => {
    if (pos === "DH") return batterOvr(p);
    const posSkill = (p.posRatings && p.posRatings[pos]) || 40;
    return batterOvr(p) + (p.pos === pos ? 8 : 0) + (posSkill - 55) * 0.3;
  };
  // 수비 부담이 큰 포지션부터 채워야 포수·유격수 자리가 비지 않음
  const fillOrder = ["C", "SS", "CF", "2B", "3B", "RF", "LF", "1B", "DH"];
  const byPos = {};
  fillOrder.forEach(pos => {
    const best = batters.filter(p => !used.has(p.id)).sort((a, b) => fitScore(b, pos) - fitScore(a, pos))[0];
    if (best) { used.add(best.id); byPos[pos] = best; }
  });
  // 타순: 출루형(컨택·선구) 1~2번, 장타형 3~5번, 나머지 6~9번
  const chosen = Object.entries(byPos).map(([pos, p]) => ({ pos, p }));
  const onBase = x => x.p.contact * 0.6 + x.p.eye * 0.4;
  const slug = x => x.p.power * 0.7 + x.p.gap * 0.3;
  chosen.sort((a, b) => slug(b) - slug(a));
  const middle = chosen.splice(0, 3);
  chosen.sort((a, b) => onBase(b) - onBase(a));
  const top = chosen.splice(0, 2);
  const ordered = [...top, ...middle, ...chosen];
  const nextSlots = ordered.map(x => ({ playerId: x.p.id, pos: x.pos }));
  while (nextSlots.length < 9) nextSlots.push({ playerId: "", pos: fillOrder.find(pos => !byPos[pos]) || "DH" });
  target.lineups[activeBatterSplit] = nextSlots;

  // 투수진: 비어 있을 때만 채움 (직접 짠 로테이션은 덮어쓰지 않음)
  const byPitch = [...pitchers].sort((a, b) => pitcherOvr(b) - pitcherOvr(a));
  if (!target.rotation.some(Boolean)) {
    const sps = byPitch.filter(p => p.pos === "SP");
    const pool = [...sps, ...byPitch.filter(p => p.pos !== "SP")];
    target.rotation = Array.from({ length: 6 }, (_, i) => (pool[i] ? pool[i].id : null));
  }
  const inRotation = new Set(target.rotation.filter(Boolean));
  if (!target.closerId) {
    const cp = byPitch.find(p => p.pos === "CP" && !inRotation.has(p.id)) || byPitch.find(p => !inRotation.has(p.id));
    target.closerId = cp ? cp.id : "";
  }
  if (!target.setupId) {
    const su = byPitch.find(p => !inRotation.has(p.id) && p.id !== target.closerId);
    target.setupId = su ? su.id : "";
  }
  assignBullpenRoles(target, pitchers, true);

  saveToStorage();
  renderLineup();
}

function renderLineup() {
  const { level, firstTeam, target, rosterSource } = getActiveLineupTargetTeam();
  lineupStatLevel = level;
  ensureTeamLineup(firstTeam);
  ensureLineupSlots(target);
  luBegin(target);
  refreshLineupSaveBar();
  { const nP = rosterSource.filter(p => isPitcherPos(p.pos)).length, nB = rosterSource.length - nP;
    setText("btnSubLineupPitcher", `투수진 관리 (${level} 투수 ${nP}명)`);
    setText("btnSubLineupBatter", `야수진 라인업 (${level} 야수 ${nB}명)`); }
  const rotSize = [3, 4, 5, 6].includes(Number(target.rotationSize)) ? Number(target.rotationSize) : 5;
  setVal("rotationSizeSelect", String(rotSize));

  const pitchers = rosterSource.filter(p => isPitcherPos(p.pos));
  const batters = rosterSource.filter(p => !isPitcherPos(p.pos));
  const pitcherLabel = p => `${numText(p)} ${p.name} (${p.throws}투 · 구위 ${toScale20To80(p.stuff)})`;
  const pitcherItems = pitchers.map(p => [p.id, pitcherLabel(p)]);

  renderPitchingStaff(firstTeam, target, pitchers, rotSize);

  // 야수 1~9번 타순 & 중복 불가 포지션 (비어 있으면 실제 경기에 쓰는 기본 타순으로 미리 채워 보여줌)
  if (luClearedKey === activeBatterSplit && !luDirty()) luClearedKey = null;
  if (luClearedKey !== activeBatterSplit && !target.lineups[activeBatterSplit].some(x => x.playerId)) {
    const base = (Array.isArray(target.lineup) ? target.lineup : []).map(id => batters.find(p => p.id === id)).filter(p => p && !p.injury);
    batters.filter(p => !base.includes(p) && !p.injury).sort((a, b) => batterOvr(b) - batterOvr(a)).forEach(p => { if (base.length < 9) base.push(p); });
    if (base.length) {
      const usedPos = new Set();
      target.lineups[activeBatterSplit] = Array.from({ length: 9 }, (_, i) => {
        const p = base[i];
        if (!p) return { playerId: "", pos: LINEUP_DEFENSE_SLOTS.find(x => !usedPos.has(x)) || "DH" };
        const pos = !usedPos.has(p.pos) && LINEUP_DEFENSE_SLOTS.includes(p.pos) ? p.pos : (LINEUP_DEFENSE_SLOTS.find(x => !usedPos.has(x) && (p.posRatings || {})[x] >= 50) || LINEUP_DEFENSE_SLOTS.find(x => !usedPos.has(x)) || "DH");
        usedPos.add(pos);
        return { playerId: p.id, pos };
      });
    }
  }
  const slots = target.lineups[activeBatterSplit];
  const batterItems = batters.map(b => [b.id, `${numText(b)} ${b.name}`]);
  const posItems = LINEUP_DEFENSE_SLOTS.map(pos => [pos, pos]);
  renderBatterLineupTables(firstTeam, batters, slots, batterItems, posItems);

  // 1군 등록 → 출장 휴식 선택 (2군 라인업에서는 숨김)
  const restCard = byId("restOverrideCard");
  if (restCard) restCard.style.display = level === "1군" ? "block" : "none";
  setText("restCardLimitText", `${FIRST_SQUAD_LIMIT}인 등록 → ${GAME_ENTRY_LIMIT}인 출장`);
  if (level === "1군") {
    const firstItems = firstTeam.roster.filter(p => p.level === "1군").map(p => [p.id, `${numText(p)} ${p.name} (${p.pos})`]);
    const [rest1, rest2] = firstTeam.restingTwo || [];
    setHtml("restPlayer1Select", optionsHtml(firstItems, rest1));
    setHtml("restPlayer2Select", optionsHtml(firstItems, rest2));
  }
  if (luDraft && luDraft.target === target && !luDraft.snap) luDraft.snap = luPick(target);
  refreshLineupSaveBar();
}

function setRotationSlot(idx, pid) {
  const { target } = getActiveLineupTargetTeam();
  ensureLineupSlots(target);
  // 같은 투수를 두 선발 칸에 넣으면 기존 칸은 비움
  if (pid) target.rotation = target.rotation.map((id, i) => (i !== idx && id === pid ? null : id));
  target.rotation[idx] = pid || null;
  saveToStorage();
  renderLineup();
}

function updateBatterSlot(idx, nextPlayerId, nextPos) {
  const { target } = getActiveLineupTargetTeam();
  ensureLineupSlots(target); // 기존: ensureTeamLineup(2군 팀) → 2군 로테이션·마무리가 초기화되던 버그
  const slots = target.lineups[activeBatterSplit];
  const cur = slots[idx] || { playerId: "", pos: LINEUP_DEFENSE_SLOTS[idx] };

  if (nextPlayerId !== null && nextPlayerId !== "") {
    const dupIdx = slots.findIndex((s, i) => i !== idx && s.playerId === nextPlayerId);
    if (dupIdx !== -1) {
      notify("동일한 선수를 여러 타순에 중복 배치할 수 없습니다.");
      renderLineup();
      return;
    }
    cur.playerId = nextPlayerId;
  } else if (nextPlayerId === "") {
    cur.playerId = "";
  }

  if (nextPos === "") {
    cur.pos = ""; // 위치 비우기: 다른 타순에 이 위치를 줄 수 있게
  } else if (nextPos !== null) {
    const dupPosIdx = slots.findIndex((s, i) => i !== idx && s.pos === nextPos);
    if (dupPosIdx !== -1) {
      notify(`수비 위치 ${nextPos}는 이미 다른 타순에 배정되어 있습니다(중복 불가).`);
      renderLineup();
      return;
    }
    cur.pos = nextPos;
  }

  slots[idx] = cur;
  saveToStorage();
  renderLineup(); // 타(좌/우)·타율 등 칸도 바로 갱신
  refreshLineupSaveBar();
}

function updateManualRestPlayers() {
  const { firstTeam } = getActiveLineupTargetTeam();
  const id1 = getVal("restPlayer1Select");
  const id2 = getVal("restPlayer2Select");
  if (id1 && id2 && id1 === id2) {
    notify("휴식 선수 1과 2는 서로 달라야 합니다.");
    renderLineup();
    return;
  }
  firstTeam.manualRestOverride = true;
  firstTeam.restingTwo = [id1, id2].filter(Boolean);
  saveToStorage();
}

function resetAutoRestPlayers() {
  const { firstTeam } = getActiveLineupTargetTeam();
  firstTeam.manualRestOverride = false;
  firstTeam.restingTwo = computeDefaultRestingTwoIds(firstTeam);
  saveToStorage();
  renderLineup();
}

/* ==================== 영입/이적/웨이버/연봉조정/코치/드래프트/기록실/설정 ==================== */

// 탭 순서 편집 (이 기기 화면 설정 → localStorage): 맨 위 큰 탭 · [영입/이적] 하위 메뉴
const TAB_ORDER_CFG = {
  main: { row: "#mainNavTabs", attr: "tab", key: "kbo_gm_main_tab_order", title: "맨 위 탭 순서", editSel: ".tab-order-btn",
    def: ["office", "standings", "roster", "lineup", "front", "market", "records", "logs", "settings", "search"] },
  market: { row: '[data-subtab-group="market"]', attr: "subtab", key: "kbo_gm_market_subtab_order", title: "영입/이적 메뉴 순서", editSel: ".subtab-edit-btn",
    def: ["FA", "WAIVER", "TRADE", "COACH", "ROOKIE", "SECOND_DRAFT", "TRYOUT", "CAMP_MIL"] }
};
const tabOrderItems = kind => { const c = TAB_ORDER_CFG[kind]; const row = document.querySelector(c.row); return row ? [...row.querySelectorAll(`[data-${c.attr}]`)] : []; };
function applyTabOrder(kind) {
  const c = TAB_ORDER_CFG[kind];
  const row = document.querySelector(c.row);
  if (!row) return;
  let order = [];
  try { order = JSON.parse(localStorage.getItem(c.key) || "[]"); } catch (_) {}
  if (!Array.isArray(order) || !order.length) return;
  const rank = k => { const i = order.indexOf(k); return i < 0 ? 999 : i; };
  tabOrderItems(kind).sort((x, y) => rank(x.dataset[c.attr]) - rank(y.dataset[c.attr])).forEach(el => row.appendChild(el));
  const edit = row.querySelector(c.editSel); if (edit) row.appendChild(edit);
}
function openTabOrder(kind) {
  const c = TAB_ORDER_CFG[kind];
  const items = tabOrderItems(kind).map(el => ({ k: el.dataset[c.attr], t: el.textContent.trim() }));
  setText("actionModalTitle", c.title);
  setHtml("actionModalBody", `<div class="sub-info mb-8">▲▼로 순서를 바꾸면 바로 적용됩니다. (이 기기에 저장)</div>
    <div class="order-list">${items.map((x, i) => `<div class="order-row"><span>${i + 1}. ${esc(x.t)}</span><span><button class="btn-xs" ${i === 0 ? "disabled" : ""} onclick="moveTabOrder('${kind}', '${x.k}', -1)">▲</button> <button class="btn-xs" ${i === items.length - 1 ? "disabled" : ""} onclick="moveTabOrder('${kind}', '${x.k}', 1)">▼</button></span></div>`).join("")}</div>
    <button class="btn-sub btn-block mt-8" onclick="resetTabOrder('${kind}')">기본 순서로</button>`);
  const bd = byId("actionModalBackdrop"); if (bd) bd.style.display = "flex";
}
function moveTabOrder(kind, k, dir) {
  const c = TAB_ORDER_CFG[kind];
  const keys = tabOrderItems(kind).map(el => el.dataset[c.attr]);
  const i = keys.indexOf(k), j = i + dir;
  if (i < 0 || j < 0 || j >= keys.length) return;
  [keys[i], keys[j]] = [keys[j], keys[i]];
  try { localStorage.setItem(c.key, JSON.stringify(keys)); } catch (_) {}
  applyTabOrder(kind);
  openTabOrder(kind);
}
function resetTabOrder(kind) {
  const c = TAB_ORDER_CFG[kind];
  try { localStorage.setItem(c.key, JSON.stringify(c.def)); } catch (_) {}
  applyTabOrder(kind);
  openTabOrder(kind);
}
function openMarketSubtabOrder() { openTabOrder("market"); }

// 드래프트 탭을 없애고 [영입/이적] 탭 하위로 합침 (패널 id는 draftPanel_* 그대로)
const DRAFT_SUBS = ["ROOKIE", "SECOND_DRAFT", "CAMP_MIL", "TRYOUT"];
function switchMarketSubTab(sub) {
  activeMarketSubTab = sub;
  if (sub === "SALARY" || sub === "ARB_POST") { openSalaryTalksTab(sub === "SALARY" ? "SALTALK" : "ARB"); return; }
  showSubPanels("marketPanel_", ["FA", "WAIVER", "ULSAN", "SANGMU", "MULTI", "TRADE", "COACH"], sub);
  showSubPanels("draftPanel_", DRAFT_SUBS, sub);
  markSubTab("market", sub);
  if (DRAFT_SUBS.includes(sub)) { activeDraftSubTab = sub; renderDraftTab(); }
  else renderMarketTab();
}

function ensureCoachMarket() {
  if (!Array.isArray(state.coachFA)) state.coachFA = [];
  if (state.coachFA.length < 12) processCoachMarketFill();
}
let coachFaFilter = "ALL";
function setCoachFaFilter(k) { coachFaFilter = k; renderMarketTab(); }
const COACH_FA_FILTERS = {
  ALL: ["전체", () => true],
  MGR: ["감독·수석", c => ["감독", "수석코치", "야수 총괄 코치"].includes(c.role)],
  PIT: ["투수", c => /투수|불펜|배터리/.test(c.role)],
  BAT: ["타격·작전", c => /타격|작전/.test(c.role)],
  FLD: ["수비·주루", c => /수비|주루/.test(c.role)],
  SUP: ["지원", c => ["재활코치", "멘탈코치", "전력분석코치", "트레이너", "스카우터"].includes(c.role)]
};
// 무소속 코치 상세(능력 전체)는 팝업으로
function openCoachFaInfo(i) {
  const x = (state.coachFA || [])[i];
  if (!x) return;
  const c = x.staff, r = ensureCoachRatings(c);
  const g = v => { const [t, cl] = coachGrade(v); return `<span class="cg ${cl}">${t}</span> <span class="sub-info">${v}</span>`; };
  const age = c.birthDate ? state.seasonYear - parseInt(c.birthDate.slice(0, 4), 10) : "-";
  setText("actionModalTitle", `${c.name} · ${c.role}`);
  setHtml("actionModalBody", pdKv([
    ["나이 / 국적", `${age}세 · ${esc(c.nationality || "대한민국")}`],
    ["출신", `${esc(c.birthRegion || "-")} · ${esc(c.highSchool || "-")}${c.college ? ` · ${esc(c.college)}` : ""}`],
    ["경력", `지도 경력 ${c.coachYears || 0}년${c.formerPlayer ? " · 선수 출신" : ""}${c.prevRole && c.prevRole !== c.role ? ` · 전 보직 ${esc(c.prevRole)}` : ""}`],
    ["전 소속", esc(x.fromTeam || "무소속")],
    ["희망 연봉", `${formatWon(x.askWon)} / 년`],
    ["종합 역량", `${toScale20To80(c.skill)}`],
    ...COACH_RATING_KEYS.map(([k, l]) => [l, g(r[k])])
  ]));
  byId("actionModalBackdrop").style.display = "flex";
}
function renderCoachMarket(team) {
  ensureCoachMarket();
  const st = getSecondTeamForFirstTeam(team);
  const vac1 = FIRST_CORE_ROLES.filter(r => !(team.staffList || []).some(s => hasRoleOrSub(s, r)));
  const vac2 = st ? SECOND_REQUIRED_COACH_ROLES.filter(r => !(st.staffList || []).some(s => hasRoleOrSub(s, r))) : [];
  const staffAll = [...(team.staffList || []), ...((st && st.staffList) || [])];
  const room = getBudgetRoomWon(team);
  const status = `<div class="fa-status">
      <div>1군 코치 <b>${firstCoachCount(team.staffList)}/${firstCoachCap(team.staffList)}명</b> <span class="sub-info">(감독·트레이너·재활 제외)</span> · 2군 <b>${((st && st.staffList) || []).length}/${SECOND_SLOT_MAX}자리</b> · 코칭스태프 연봉 <b>${formatWon(staffAll.reduce((a, x) => a + (x.salaryWon || 0), 0))}</b></div>
      <div>예산 여유 <b class="${room < 0 ? "res-loss" : "money-pos"}">${formatWon(room)}</b> · 시장 코치 <b>${(state.coachFA || []).length}명</b></div>
      ${vac1.length || vac2.length ? `<div class="res-loss">공석: ${[...vac1.map(r => `1군 ${r}`), ...vac2.map(r => `2군 ${r}`)].join(", ")}</div>` : `<div class="sub-info">공석 없음</div>`}
    </div>`;
  const roleOpts = () => [...ALL_STAFF_ROLES.map(r => [`1|${r}`, `1군 ${r}${vac1.includes(r) ? " (공석)" : ""}`]), ...ALL_STAFF_ROLES.map(r => [`2|${r}`, `2군 ${r}${vac2.includes(r) ? " (공석)" : ""}`]), [`2|${INSTRUCTOR_ROLE}`, `2군 ${INSTRUCTOR_ROLE}${st && (st.staffList || []).some(x => x.role === INSTRUCTOR_ROLE) ? "" : " (없음 · 1명까지)"}`]];
  const g = v => { const [t, c] = coachGrade(v); return `<span class="cg ${c}">${t}</span>`; };
  const f = (COACH_FA_FILTERS[coachFaFilter] || COACH_FA_FILTERS.ALL)[1];
  const list = (state.coachFA || []).map((x, i) => ({ x, i })).filter(({ x }) => x && x.staff && f(x.staff))
    .sort((a, b) => (b.x.staff.skill || 0) - (a.x.staff.skill || 0));
  const rows = list.map(({ x, i }) => {
    const c = x.staff, r = ensureCoachRatings(c);
    const focus = (COACH_ROLE_FOCUS[c.role] || ["players"]).map(k => `${COACH_RATING_KEYS.find(([kk]) => kk === k)[1]} ${g(r[k])}`).join(" · ");
    const age = c.birthDate ? state.seasonYear - parseInt(c.birthDate.slice(0, 4), 10) : "-";
    const def = vac1.includes(c.role) ? `1|${c.role}` : vac2.includes(c.role) ? `2|${c.role}` : `1|${c.role}`;
    const vacTag = vac1.includes(c.role) || vac2.includes(c.role) ? `<span class="fa-tag is-asia">공석 보직</span>` : "";
    const foreign = c.nationality && c.nationality !== "대한민국" ? `<span class="fa-tag is-foreign">외국인</span>` : "";
    return `<div class="fa-row coach-fa-row">
      <div class="fa-main">
        <div><b class="clickable-name" role="button" tabindex="0" onclick="openCoachFaInfo(${i})">${esc(c.name)}</b> ${vacTag}${foreign} <span class="sub-info">${esc(c.role)} · ${age}세 · ${esc(c.nationality || "대한민국")}</span></div>
        <div class="sub-info">종합 ${toScale20To80(c.skill)} · ${focus}</div>
        <div class="sub-info">희망 연봉 <b>${formatWon(x.askWon)}</b> · 지도 경력 ${c.coachYears || 0}년${c.formerPlayer ? " · 선수 출신" : ""} · 전 ${esc(x.fromTeam || "무소속")}${c.prevRole && c.prevRole !== c.role ? ` (${esc(c.prevRole)})` : ""}</div>
        <div class="coach-fa-act">
          <select id="coachHireRole_${i}" aria-label="영입 보직">${optionsHtml(roleOpts(), def)}</select>
          <select id="coachHireYears_${i}" aria-label="계약 기간">${optionsHtml([["1", "1년"], ["2", "2년"], ["3", "3년"]], "2")}</select>
        </div>
      </div>
      <button class="btn-main" onclick="hireCoachFromMarket(${i})">영입</button>
    </div>`;
  }).join("") || `<div class="sub-info">조건에 맞는 무소속 코치가 없습니다.</div>`;
  const fBtn = k => `<button class="${coachFaFilter === k ? "btn-sm" : "btn-sub"}" onclick="setCoachFaFilter('${k}')">${COACH_FA_FILTERS[k][0]}</button>`;
  byId("coachMarketBox").innerHTML = `${status}
    <div class="section-title mt-10">🆓 무소속 코치</div>
    <div class="filter-row mb-8">${Object.keys(COACH_FA_FILTERS).map(fBtn).join("")}</div>
    ${rows}`;
}
function renderMarketTab() {
  const userTeam = getUserTeam();
  // 연봉 협상/조정 화면(프런트)에서 호출된 경우도 새로 그림
  if (activeFrontSubTab === "SALTALK") renderSalaryTalks();
  if (activeFrontSubTab === "ARB") renderArbitrationPanel();
  if (activeMarketSubTab === "SALARY" || activeMarketSubTab === "ARB_POST") activeMarketSubTab = "FA";
  if (DRAFT_SUBS.includes(activeMarketSubTab)) { renderDraftTab(); return; }
  if (activeMarketSubTab === "FA") {
    renderFaMarket();
  } else if (activeMarketSubTab === "SALARY") {
    renderSalaryTalks();
  } else if (activeMarketSubTab === "WAIVER") {
    renderFreeAgentMarket();
  } else if (activeMarketSubTab === "ULSAN") {
    setHtml("ulsanMarketBox", ulsanMarketHtml());
  } else if (activeMarketSubTab === "MULTI") {
    setHtml("multiYearBox", multiYearHtml());
  } else if (activeMarketSubTab === "SANGMU") {
    setHtml("sangmuMarketBox", sangmuMarketHtml());
  } else if (activeMarketSubTab === "TRADE") {
    renderTradeMarket();
  } else if (activeMarketSubTab === "ARB_POST") {
    renderArbitrationPanel();
  } else if (activeMarketSubTab === "COACH") {
    renderCoachMarket(userTeam);
  }
}

function switchDraftSubTab(sub) {
  if (!document.getElementById("view-market").classList.contains("active")) showView("market");
  switchMarketSubTab(sub);
}

// [자동 지명]: 내 차례까지 진행한 뒤 가장 좋은 유망주를 지명
function autoPickRookieDraft() {
  userDraftPick(null);
}

function renderDraftTab() {
  if (activeDraftSubTab === "TRYOUT") { renderTryoutPanel(); return; }
  if ((state.rookiePool || []).length && !state.draft) setupDraftOrder();
  const userTeam = getUserTeam();
  const scout = userTeam.scoutRating ?? 60;
  const errRange = Math.max(1, Math.round((100 - scout) / 5));
  const pool = (state.rookiePool || []).filter(r => r.draftedByTeamId === null);
  const sortMode = (byId("rookieSortSelect") || {}).value || "POT";
  if (sortMode === "POT") pool.sort((a, b) => b.rawPot - a.rawPot);
  else if (sortMode === "CUR") pool.sort((a, b) => b.rawCur - a.rawCur);
  else pool.sort((a, b) => a.pos.localeCompare(b.pos));

  const myTurn = false; // 지명은 드래프트장에서
  setHtml("rookieDraftStatus",
    `${draftStatusHtml()}<br>내 팀 스카우트 ${scout} (표시 오차 ±${errRange}) · 잔여 유망주 ${pool.length}명
    ${draftOpenNow() ? `<div class="neg-steps mt-6"><button class="btn-main" onclick="openDraftRoom()">🎤 드래프트장 입장</button></div>` : ""}`);

  byId("rookieDraftList").innerHTML = pool.length > 0
    ? pool.slice(0, 20).map(r => {
      const dispCur = toScale20To80(clampInt(r.rawCur + (r.scoutErrorCur % (errRange + 1)), 20, 99, r.rawCur));
      const dispPot = toScale20To80(clampInt(r.rawPot + (r.scoutErrorPot % (errRange + 1)), 20, 99, r.rawPot));
      return `
        <div class="tx-item">
          <div><strong>${esc(r.name)}</strong> (${r.pos} · ${handText(rollRookieHands(r))} · ${r.age}세 · ${esc(r.birthRegion)}/${esc(r.highSchool)})</div>
          <div class="tx-meta">스카우트 현 ${dispCur} (${scale20To80ToStars(dispCur).toFixed(1)}★) / 잠 ${dispPot} (${scale20To80ToStars(dispPot).toFixed(1)}★)</div>
          ${myTurn ? `<button class="btn-sm mt-6" onclick="userDraftPick('${r.id}')">지명</button>` : ""}
        </div>
      `;
    }).join("")
    : `<div class="sub-info">현재 드래프트 유망주 풀이 비어 있습니다. 시즌을 144경기 진행해 오프시즌으로 진입하면 생성됩니다.</div>`;

  renderSecondDraftPanel();
  byId("campMilitaryBox").innerHTML = `
    <div class="sub-info">스프링캠프 훈련 방향(타격/투구/수비/체력/균형) 및 미필 선수 상무 지원(연간 최대 30명) 관리</div>
    ${sangmuPanelHtml()}
  `;
}

/* ==================== 통산 기록 ====================
   시즌이 끝날 때(advanceNextSeasonYear) 선수 stats를 p.career에 누적, 시즌 수(p.careerSeasons) +1
   단일 시즌 기록은 state.seasonBests에 종목별 TOP 10으로 보관. 은퇴 선수는 통산 기록과 함께 state.retiredPlayers에 */
const CAREER_KEYS = ["g", "ab", "h", "hr", "rbi", "bb", "so", "sb", "ipOuts", "er", "w", "l", "sv", "hld", "k", "gs", "ha", "hra", "bba", "war", "gsb", "r", "d2", "d3", "cs", "fg", "fo", "po", "fa", "fe", "fdp", "sba", "csa"];
const RECORD_CATS = [
  { key: "hr", label: "홈런", kind: "BAT" },
  { key: "h", label: "안타", kind: "BAT" },
  { key: "rbi", label: "타점", kind: "BAT" },
  { key: "sb", label: "도루", kind: "BAT" },
  { key: "avg", label: "타율", kind: "BAT", rate: true, minCareer: 1500, minSeason: 300 },
  { key: "w", label: "승리", kind: "PIT" },
  { key: "sv", label: "세이브", kind: "PIT" },
  { key: "hld", label: "홀드", kind: "PIT" },
  { key: "k", label: "탈삼진", kind: "PIT" },
  { key: "era", label: "평균자책점", kind: "PIT", rate: true, lowerBetter: true, minCareer: 3000, minSeason: 432 }
];
let activeRecordCat = "hr";
function careerTotals(p, includeCurrent = true) {
  const c = { ...createEmptyStats(), ...(p.career || {}) };
  if (includeCurrent && p.stats) CAREER_KEYS.forEach(k => { c[k] = (c[k] || 0) + (p.stats[k] || 0); });
  return c;
}
function recordValue(s, cat) {
  if (cat.key === "avg") return s.ab ? s.h / s.ab : 0;
  if (cat.key === "era") return s.ipOuts ? s.er * 27 / s.ipOuts : 99;
  return s[cat.key] || 0;
}
function recordQualifies(s, cat, career) {
  if (!cat.rate) return true;
  const min = career ? cat.minCareer : cat.minSeason;
  return cat.key === "avg" ? (s.ab || 0) >= min : (s.ipOuts || 0) >= min;
}
function recordText(v, cat) {
  if (cat.key === "avg") return v.toFixed(3).replace(/^0/, "");
  if (cat.key === "era") return v.toFixed(2);
  return String(v);
}
/* ==================== WAR (간이) ====================
   투수: FIP 기반. FIP = (13×피홈런 + 3×볼넷 − 2×삼진) / 이닝 + 리그 상수, 대체 선수 = 리그 ERA + 1.0
         WAR = (대체 수준 − FIP) × 이닝 / 9 / 10
   타자: 선형 가중치(볼넷 0.7 · 단타 0.95 · 홈런 2.0 · 도루 0.2) 타격 득점 − 리그 평균 + 수비 위치 보정 + 대체 선수(600타석당 20점) / 10 */
const POS_ADJ_600 = { C: 12, SS: 7, "2B": 3, CF: 3, "3B": 2, LF: -7, RF: -7, "1B": -12, DH: -17 };
let lgConstCache = null;
function leagueConsts() {
  const key = `${state.seasonYear}-${state.gamesPlayed}`;
  if (lgConstCache && lgConstCache.key === key) return lgConstCache;
  let ip = 0, er = 0, hr = 0, bb = 0, k = 0, lw = 0, pa = 0;
  state.teams.forEach(t => t.roster.forEach(p => {
    const s = p.stats || {};
    ip += (s.ipOuts || 0) / 3; er += s.er || 0; hr += s.hra || 0; bb += s.bba || 0; k += s.k || 0;
    pa += (s.ab || 0) + (s.bb || 0); lw += batLinearRuns(s);
  }));
  const lgEra = ip > 30 ? er * 9 / ip : 4.8;
  const fipC = ip > 30 ? lgEra - (13 * hr + 3 * bb - 2 * k) / ip : 3.2;
  lgConstCache = { key, lgEra, fipC, lwPerPa: pa > 100 ? lw / pa : 0.125 };
  return lgConstCache;
}
function batLinearRuns(s) {
  const d2 = s.d2 || 0, d3 = s.d3 || 0, hr = s.hr || 0;
  const single = Math.max(0, (s.h || 0) - hr - d2 - d3);
  return 0.7 * (s.bb || 0) + 0.9 * single + 1.25 * d2 + 1.6 * d3 + 2.0 * hr + 0.2 * (s.sb || 0) - 0.4 * (s.cs || 0);
}
function calcFip(s, lg = leagueConsts()) { const ip = (s.ipOuts || 0) / 3; return ip ? (13 * (s.hra || 0) + 3 * (s.bba || 0) - 2 * (s.k || 0)) / ip + lg.fipC : null; }
function calcWar(s, pitcher, pos, lg = leagueConsts()) {
  s = s || {};
  if (pitcher) {
    const ip = (s.ipOuts || 0) / 3;
    if (!ip) return 0;
    return ((lg.lgEra + 1.0) - calcFip(s, lg)) * ip / 9 / 10;
  }
  const pa = (s.ab || 0) + (s.bb || 0);
  if (!pa) return 0;
  const bat = batLinearRuns(s) - lg.lwPerPa * pa;
  return (bat + (POS_ADJ_600[pos] || 0) * pa / 600 + 20 * pa / 600) / 10;
}
function accumulateCareer(p, tm = null) {
  const f = p.stats2 || {};
  if (f.g || f.ab || f.ipOuts) p.seasonLog = [...(p.seasonLog || []), { year: state.seasonYear - 1, team: tm ? tm.name : "", teamId: tm ? tm.id : null, league: "2군", stats: { ...f } }].slice(-40);
  const s = p.stats || {};
  if (!(s.g || s.ab || s.ipOuts)) return;
  s.war = Math.round(calcWar(s, isPitcherPos(p.pos), p.pos) * 10) / 10;
  p.career = careerTotals(p, true);
  p.careerSeasons = (p.careerSeasons || 0) + 1;
  p.seasonLog = [...(p.seasonLog || []), { year: state.seasonYear - 1, team: tm ? tm.name : "", teamId: tm ? tm.id : null, league: "1군", stats: { ...s } }].slice(-40);
}
// 시즌 종료: 단일 시즌 TOP 10 갱신
function updateSeasonBests(year) {
  if (!state.seasonBests) state.seasonBests = {};
  RECORD_CATS.forEach(cat => {
    const list = state.seasonBests[cat.key] || [];
    state.teams.forEach(t => t.roster.forEach(p => {
      const s = p.stats || {};
      if (!recordQualifies(s, cat, false)) return;
      const v = recordValue(s, cat);
      if (!cat.rate && v <= 0) return;
      list.push({ name: p.name, pid: p.id, team: t.name, year, v });
    }));
    list.sort((a, b) => cat.lowerBetter ? a.v - b.v : b.v - a.v);
    state.seasonBests[cat.key] = list.slice(0, 10);
  });
}
// 은퇴: 38세부터 실력에 따라 확률 은퇴. 41세 이상도 실력이 좋으면 드물게 현역 연장, 46세(45세 시즌 종료 후)는 무조건 은퇴
function processRetirements(year) {
  if (!Array.isArray(state.retiredPlayers)) state.retiredPlayers = [];
  state.teams.forEach(t => {
    t.roster.slice().forEach(p => {
      if (p.isForeign) return;
      const age = p.age || 25;
      const ovr = getPlayerOvrMetrics(p).current2080;
      const chance = age >= 46 ? 1
        : age >= 41 ? (ovr >= 60 ? 0.55 : ovr >= 50 ? 0.85 : 0.97)
        : age >= 38 ? (ovr <= 45 ? 0.6 : ovr <= 55 ? 0.25 : 0.05) : 0;
      if (Math.random() >= chance) return;
      const ceremony = retireCeremonyWorthy(p, t);
      removePlayerFromTeam(t, p);
      retirePlayerRecord(p, t.name, year);
      if (ceremony) holdRetirementCeremony(p, t, year);
      // 은퇴 선수 일부는 지도자로 (오래 뛴 선수일수록 가능성 높음)
      if (!p.isForeign && Math.random() < Math.min(0.6, 0.15 + (p.careerSeasons || 0) * 0.03)) createCoachFromRetiredPlayer(p, t.name);
      if (t.isUser) pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name}(${p.pos}) ${age}세 현역 은퇴 · 통산 ${p.careerSeasons || 0}시즌`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    });
  });
}
// 은퇴식·영구결번: 프랜차이즈 선수, 또는 한 팀 12시즌 이상 + 수상 2회 이상인 레전드
function retireCeremonyWorthy(p, t) {
  if (p.isForeign) return false;
  if (franchiseIdCached(t) === p.id) return true;
  return franchiseSeasons(p, t) >= 12 && (p.awards || []).length >= 2;
}
function holdRetirementCeremony(p, t, year) {
  const nums = ensureTeamRetiredNumbers(t, t.id);
  const n = parseInt(p.number, 10);
  const can = typeof p.number === "number" && n >= 1 && n <= 99 && !nums.includes(n);
  if (can) { nums.push(n); nums.sort((a, b) => a - b); }
  if (!Array.isArray(t.retiredNumberInfo)) t.retiredNumberInfo = [];
  if (can) t.retiredNumberInfo.push({ num: n, name: p.name, pos: p.pos, year });
  t.fanInterest = Math.min(100, (t.fanInterest ?? 50) + 2);
  pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name}(${p.pos}) 은퇴식${can ? ` · 등번호 #${n} 영구결번` : ""} · 통산 ${p.careerSeasons || 0}시즌`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  if (t.isUser) (state.seasonSummaryExtra = state.seasonSummaryExtra || []).push(`🎖️ ${p.name} 은퇴식${can ? ` · #${n} 영구결번` : ""}`);
}
function retirePlayerRecord(p, teamName, year) {
  if (!Array.isArray(state.retiredPlayers)) state.retiredPlayers = [];
  if (!p.personCode) p.personCode = nextPersonCode("P");
  state.retiredPlayers.unshift({ id: p.id, personCode: p.personCode, name: p.name, pos: p.pos, teamName, retiredYear: year, age: p.age, career: careerTotals(p, false), seasons: p.careerSeasons || 0 });
  if (state.retiredPlayers.length > 300) state.retiredPlayers.length = 300;
}
function careerLineText(s, pos) {
  return isPitcherPos(pos)
    ? `${s.w || 0}승 ${s.l || 0}패 ${s.sv || 0}세 ${s.hld || 0}홀 · ${Math.floor((s.ipOuts || 0) / 3)}이닝 · ${s.k || 0}K · ERA ${s.ipOuts ? (s.er * 27 / s.ipOuts).toFixed(2) : "-"}`
    : `${s.g || 0}경기 · 타율 ${s.ab ? (s.h / s.ab).toFixed(3).replace(/^0/, "") : "-"} · ${s.h || 0}안타 ${s.hr || 0}홈런 ${s.rbi || 0}타점 ${s.sb || 0}도루`;
}
function setRecordCat(k) { activeRecordCat = k; renderRecordsTab(); }
function recordCatButtonsHtml() {
  return `<div class="rec-cats">${RECORD_CATS.map(c => `<button class="${c.key === activeRecordCat ? "btn-sm" : "btn-sub"}" onclick="setRecordCat('${c.key}')">${c.label}</button>`).join("")}</div>`;
}
function careerTopHtml() {
  const cat = RECORD_CATS.find(c => c.key === activeRecordCat) || RECORD_CATS[0];
  const rows = [];
  state.teams.forEach(t => t.roster.forEach(p => {
    const s = careerTotals(p, true);
    if (cat.kind === "PIT" ? !s.ipOuts : !s.ab) return;
    if (!recordQualifies(s, cat, true)) return;
    const v = recordValue(s, cat);
    if (!cat.rate && v <= 0) return;
    rows.push({ name: p.name, team: t.name, active: true, v, s, pos: p.pos, seasons: (p.careerSeasons || 0) + 1 });
  }));
  (state.retiredPlayers || []).forEach(r => {
    if (!r.career) return;
    if (!recordQualifies(r.career, cat, true)) return;
    const v = recordValue(r.career, cat);
    if (!cat.rate && v <= 0) return;
    rows.push({ name: r.name, team: `${r.teamName} · ${r.retiredYear} 은퇴`, active: false, v, s: r.career, pos: r.pos, seasons: r.seasons });
  });
  rows.sort((a, b) => cat.lowerBetter ? a.v - b.v : b.v - a.v);
  const top = rows.slice(0, 20);
  return `<div class="section-title">통산 ${cat.label} TOP 20 <span class="sub-info">(이번 시즌 포함${cat.rate ? ` · ${cat.key === "avg" ? `${cat.minCareer}타수` : `${cat.minCareer / 3}이닝`} 이상` : ""})</span></div>${recordCatButtonsHtml()}` +
    (top.length ? top.map((x, i) => `<div class="tx-item"><div>${i + 1}. <strong>${esc(x.name)}</strong> ${x.active ? "" : "<span class=\"sub-info\">(은퇴)</span>"} <span class="sub-info">${esc(x.team)} · ${x.seasons}시즌</span> — <b>${recordText(x.v, cat)}</b></div><div class="tx-meta">${careerLineText(x.s, x.pos)}</div></div>`).join("")
      : `<div class="sub-info">아직 기준을 채운 선수가 없습니다.</div>`);
}
function seasonTopHtml() {
  const cat = RECORD_CATS.find(c => c.key === activeRecordCat) || RECORD_CATS[0];
  const list = (state.seasonBests && state.seasonBests[cat.key] ? state.seasonBests[cat.key] : []).map(x => ({ ...x, cur: false }));
  // 진행 중인 이번 시즌 기록도 후보로 표시
  state.teams.forEach(t => t.roster.forEach(p => {
    const s = p.stats || {};
    if (!recordQualifies(s, cat, false)) return;
    const v = recordValue(s, cat);
    if (!cat.rate && v <= 0) return;
    list.push({ name: p.name, team: t.name, year: state.seasonYear, v, cur: true });
  }));
  list.sort((a, b) => cat.lowerBetter ? a.v - b.v : b.v - a.v);
  const top = list.slice(0, 10);
  return `<div class="section-title">단일 시즌 ${cat.label} TOP 10 <span class="sub-info">(🔥 = 진행 중인 시즌${cat.rate ? ` · ${cat.key === "avg" ? `${cat.minSeason}타수` : `${cat.minSeason / 3}이닝`} 이상` : ""})</span></div>${recordCatButtonsHtml()}` +
    (top.length ? top.map((x, i) => `<div class="tx-item">${i + 1}. <strong>${esc(x.name)}</strong> <span class="sub-info">${esc(x.team)} · ${x.year}</span>${x.cur ? " 🔥" : ""} — <b>${recordText(x.v, cat)}</b></div>`).join("")
      : `<div class="sub-info">아직 기록이 없습니다.</div>`);
}

// ===== 설정 › QnA =====
let activeSettingsSubTab = "MAIN";
function switchSettingsSubTab(sub) {
  activeSettingsSubTab = sub;
  markSubTab("settings", sub);
  showSubPanels("settingsPanel", ["MAIN", "PARK", "QNA"], sub);
  if (sub === "QNA") renderSettingsQna();
  if (sub === "PARK") renderStadiumEditor();
}
const SETTINGS_QNA = [
  ["휴대폰에 있는 게임(로스터)을 다른 기기로 옮기고 싶어요", `<ol class="qna-steps">
    <li>휴대폰에서 <b>설정 › 게임 저장 · 복원</b>의 <b>세이브 파일로 저장 (.json)</b>을 눌러요. 다운로드 폴더에 <code>kbo-gm_연도_팀_날짜.json</code> 파일이 생겨요. 로스터·코치·계약·기록이 모두 들어 있어요.</li>
    <li>이 파일을 카톡·메일·드라이브 등으로 다른 기기에 보내요.</li>
    <li>받은 기기에서 <b>세이브 파일 열기 (.json)</b>를 누르고 파일을 고르면 그대로 이어서 할 수 있어요.</li></ol>`],
  ["파일 없이 옮기는 방법도 있나요?", `<b>게임 데이터 내보내기</b>를 누르면 데이터가 클립보드에 복사돼요. 다른 기기에서 <b>게임 데이터 불러오기</b>에 붙여넣으면 돼요. 데이터가 길어서 메신저로 보내면 잘릴 수 있으니 파일 방식을 추천해요.`],
  ["세이브 파일을 PC에서 고칠 수 있나요?", `네. .json 파일은 메모장 같은 편집기로 열어 이름·능력치 등을 고칠 수 있어요. 고친 뒤 <b>세이브 파일 열기</b>로 불러오면 돼요. 형식이 깨지면 불러오기가 거부되니 원본은 따로 보관하세요.`],
  ["내 로스터로 새 게임을 시작하고 싶어요", `<b>로스터 양식 받기 (엑셀)</b>로 양식을 받아 팀별 탭에 선수·코치를 적은 뒤 <b>로스터 파일로 새 게임</b>으로 불러오면 돼요.`],
  ["저장은 자동으로 되나요?", `네, 기기 안(브라우저 저장소)에 자동 저장돼요. 다만 브라우저 데이터를 지우거나 앱을 삭제하면 사라질 수 있으니, 가끔 <b>세이브 파일로 저장</b>으로 백업해 두세요.`],
  ["규칙(샐러리캡·외국인·코치 정원)이 궁금해요", `화면 위 시즌 표시 옆 <b>?</b> 버튼을 누르면 규칙 도움말을 볼 수 있어요. <button class="btn-xs" onclick="openRulesHelp()">규칙 도움말 열기</button>`]
];
// ===== 설정 › 구장 (리그 전체 구장 목록 편집) =====
let stadiumDraft = null;
// 1군·2군 구장을 한 목록으로: kind "1"(1군) / "2"(2군)
function renderStadiumEditor(keepDraft) {
  if (!keepDraft || !stadiumDraft) {
    stadiumDraft = [...stadiumList().map(x => ({ ...x, kind: "1", _orig: x.name, _ok: "1" })),
      ...futuresStadiumList().map(n => ({ name: n, cap: 5000, region: "서울", parkR: 100, parkHr: 100, kind: "2", _orig: n, _ok: "2" }))];
  }
  const users = s => s._ok === "1" ? state.teams.filter(t => (t.city || "") === s._orig).map(t => t.name)
    : s._ok === "2" ? state.teams.map(t => getSecondTeamForFirstTeam(t)).filter(t2 => t2 && t2.city === s._orig).map(t2 => t2.name) : [];
  const regionOpts = cur => REGIONS.map(r => `<option${r === cur ? " selected" : ""}>${r}</option>`).join("");
  const rows = stadiumDraft.map((s, i) => {
    const u = users(s);
    const first = s.kind === "1";
    return `<div class="park-row">
      <div class="park-head"><select class="park-kind" ${u.length ? "disabled" : ""} onchange="stadiumDraft[${i}].kind=this.value; renderStadiumEditor(true)"><option value="1"${first ? " selected" : ""}>1군</option><option value="2"${first ? "" : " selected"}>2군</option></select>
        <input type="text" maxlength="24" value="${esc(s.name)}" oninput="stadiumDraft[${i}].name=this.value" />
        <button class="btn-sub btn-xs" ${u.length ? "disabled title=\"쓰는 구단이 있어 지울 수 없어요\"" : ""} onclick="stadiumDraftRemove(${i})">삭제</button></div>
      ${first ? `<div class="park-grid"><label>지역<select onchange="stadiumDraft[${i}].region=this.value">${regionOpts(s.region)}</select></label>
        <label>수용 인원<input type="number" min="1000" max="60000" step="500" value="${s.cap}" oninput="stadiumDraft[${i}].cap=this.value" /></label>
        <label>득점 PF<input type="number" min="80" max="125" value="${s.parkR}" oninput="stadiumDraft[${i}].parkR=this.value" /></label>
        <label>홈런 PF<input type="number" min="60" max="150" value="${s.parkHr}" oninput="stadiumDraft[${i}].parkHr=this.value" /></label></div>` : ""}
      <div class="sub-info">${u.length ? `사용: ${u.map(esc).join(", ")}${first && u.length > 1 ? " · 같은 날 홈경기 안 겹침" : ""}` : "쓰는 구단 없음"}</div>
    </div>`;
  }).join("");
  setHtml("settingsParkBox", `<div class="park-title"><div class="section-title">구장</div><button class="btn-main btn-xs" onclick="stadiumDraftAdd()">+ 구장 추가</button></div>
    <div class="sub-info mb-6">PF(파크팩터)는 100이 평균이에요. 높을수록 점수·홈런이 많이 나와요. 이름이나 수용 인원을 바꾸면 그 구장을 쓰는 구단에 바로 반영돼요.</div>
    ${rows}
    <button class="btn-main btn-block mt-10" onclick="saveStadiumEditor()">구장 목록 저장</button>
    <button class="btn-sub btn-block mt-6" onclick="resetStadiumEditor()">기본 구장 목록으로 되돌리기</button>`);
}
function stadiumDraftAdd() { stadiumDraft.unshift({ name: "새 구장", cap: 15000, region: "서울", parkR: 100, parkHr: 100, kind: "1", _orig: "", _ok: "" }); renderStadiumEditor(true); }
function stadiumDraftRemove(i) { stadiumDraft.splice(i, 1); renderStadiumEditor(true); }
function saveStadiumEditor() {
  const all = stadiumDraft.map(s => ({ ...s, name: String(s.name || "").trim() }));
  const list = all.filter(s => s.kind === "1"), list2 = all.filter(s => s.kind !== "1");
  const names = list.map(s => s.name), names2 = list2.map(s => s.name);
  if (all.some(s => !s.name)) return notify("구장 이름이 비어 있어요.");
  if (new Set(names).size !== names.length || new Set(names2).size !== names2.length) return notify("같은 이름의 구장이 두 개 있어요. 이름을 다르게 해 주세요.");
  if (!list.length) return notify("1군 구장이 하나는 있어야 해요.");
  const old = new Map(stadiumList().map(s => [s.name, s]));
  const clean = list.map(s => {
    const o = { name: s.name, cap: clampInt(s.cap, 1000, 60000, 15000), region: REGIONS.includes(s.region) ? s.region : "서울", parkR: clampInt(s.parkR, 80, 125, 100), parkHr: clampInt(s.parkHr, 60, 150, 100) };
    const prev = s._ok === "1" ? old.get(s._orig) : null;
    if (s._ok === "1") state.teams.filter(t => (t.city || "") === s._orig).forEach(t => {
      t.city = o.name; if (t.stadium) t.stadium = o.name;
      t.stadiumCap = o.cap;
      if (!prev || prev.parkR !== o.parkR || prev.parkHr !== o.parkHr) { t.parkR = undefined; t.parkHr = undefined; } // 구장 PF를 바꾸면 구단별 개별값은 지우고 새 값 적용
    });
    return o;
  });
  list2.forEach(s => { if (s._ok === "2" && s._orig !== s.name) state.teams.forEach(t => { const t2 = getSecondTeamForFirstTeam(t); if (t2 && t2.city === s._orig) t2.city = s.name; }); });
  state.stadiums = clean;
  state.futuresStadiums = names2;
  saveToStorage(); renderAll(); renderStadiumEditor();
  notify("구장 목록을 저장했어요.");
}
function resetStadiumEditor() {
  if (!confirm("기본 구장 목록으로 되돌릴까요? 구단이 쓰는 구장 이름은 그대로 남아요.")) return;
  state.stadiums = null; state.futuresStadiums = null;
  saveToStorage(); renderStadiumEditor();
}
function renderSettingsQna() {
  setHtml("settingsQnaBox", `<div class="section-title">QnA</div>${SETTINGS_QNA.map(([q, a], i) => `<details class="qna-item"${i === 0 ? " open" : ""}><summary>Q. ${q}</summary><div class="qna-a">${a}</div></details>`).join("")}`);
}
function switchRecordsSubTab(sub) {
  activeRecordsSubTab = sub;
  markSubTab("records", sub);
  renderRecordsTab();
}

// 600명 전체를 정렬하지 않고 상위 n명만 뽑음
function topPlayersBy(scoreFn, n) {
  const top = [];
  state.teams.forEach(t => t.roster.forEach(p => {
    const score = scoreFn(p);
    if (top.length < n || score > top[top.length - 1].score) {
      top.push({ p, t, score });
      top.sort((a, b) => b.score - a.score);
      if (top.length > n) top.pop();
    }
  }));
  return top;
}

function renderRecordsTab() {
  const box = byId("recordsContentBox");
  if (!box) return;
  if (activeRecordsSubTab === "AWARDS") {
    const list = state.awardsHistory || [];
    box.innerHTML = `<div class="section-title">시즌별 수상자</div>` + (list.length > 0
      ? list.map(a => `<div class="tx-item"><div><strong>${a.year}시즌</strong> MVP: ${esc(a.mvpName)} · 신인왕: ${esc(a.rookieName)}</div><div class="tx-meta">${esc(a.mvpVotes)}</div>${(a.gg || []).length ? `<div class="tx-meta">🥇 골든글러브: ${a.gg.map(x => `${esc(x.pos)} ${esc(x.name)}`).join(" · ")}</div>` : ""}${(a.titles || []).length ? `<div class="tx-meta">👑 타이틀: ${a.titles.map(x => `${esc(x.cat)} ${esc(x.name)}(${esc(x.v)})`).join(" · ")}</div>` : ""}</div>`).join("")
      : `<div class="sub-info">아직 시상식 기록이 없습니다.</div>`) + allStarHtml();
  } else if (activeRecordsSubTab === "TEAM") {
    box.innerHTML = myTeamRecordsHtml();
  } else if (activeRecordsSubTab === "TEAM_RANK") {
    box.innerHTML = teamRecordsHtml();
  } else if (activeRecordsSubTab === "CAREER_TOP20") {
    box.innerHTML = careerTopHtml();
  } else if (activeRecordsSubTab === "SEASON_TOP10") {
    box.innerHTML = seasonTopHtml();
  } else {
    const retired = state.retiredPlayers || [];
    box.innerHTML = `<div class="section-title">명예의 전당 후보 & 은퇴 선수</div>` + (retired.length > 0
      ? retired.map(r => `<div class="tx-item"><div><strong>${esc(r.name)}</strong> ${r.pos ? `<span class="sub-info">${esc(r.pos)}</span>` : ""} (${esc(r.teamName)} · ${r.retiredYear}년 은퇴${r.seasons ? ` · 통산 ${r.seasons}시즌` : ""})</div>${r.career ? `<div class="tx-meta">${careerLineText(r.career, r.pos)}</div>` : ""}</div>`).join("")
      : `<div class="sub-info">은퇴 선수가 아직 없습니다.</div>`);
  }
}

function renderLogs() {
  const newsList = getSortedChronologicalNews();
  // 뉴스: 헤드라인만 보이고 누르면 내용 (" — " 앞을 헤드라인, 뒤를 본문으로)
  const newsHtml = newsList.length > 0
    ? newsList.slice(0, 40).map(n => {
      const full = String(n.title || "");
      const cut = full.indexOf(" — ");
      const headline = cut > 0 ? full.slice(0, cut) : full;
      const body = cut > 0 ? full.slice(cut + 3) : "";
      return `<details class="news-item">
        <summary><span class="news-cat">${esc(n.category)}</span><span class="news-head">${esc(headline)}</span><span class="news-date">${esc(n.dateLabel)}</span></summary>
        <div class="news-body">${body ? esc(body) : esc(full)}<div class="sub-info mt-6">${esc(n.dateLabel)} · ${esc(n.category)}</div></div>
      </details>`;
    }).join("")
    : `<div class="sub-info">아직 등록된 뉴스가 없습니다.</div>`;

  // 경기 결과: 날짜별 한 줄 (내 팀 결과) → 누르면 그날 전체 경기
  const dayHtml = l => {
    if (typeof l === "string") return l; // 예전 세이브의 기록
    const items = l.items || [];
    const mine = items.find(x => x.includes("[내 팀]"));
    const head = mine ? mine.replace(/<[^>]+>/g, "").replace("[내 팀] ", "") : `${items.length}경기`;
    return `<details class="news-item">
      <summary><span class="news-head"><b>${l.title.replace(/^\d{4} · /, "")}</b><br><span class="${mine ? "highlight" : "sub-info"}">${head}</span></span></summary>
      <div class="news-body">${items.length ? items.map(x => `<div class="news-line">${x}</div>`).join("") : "경기 없음"}</div>
    </details>`;
  };
  const logHtml = (state.logs || []).length > 0 ? state.logs.map(dayHtml).join("") : `<div class="sub-info">최근 7일 경기 로그가 없습니다.</div>`;
  setHtml("logBox", `
    <div class="mb-12"><div class="section-title">📰 리그 뉴스</div>${newsHtml}</div>
    <div><div class="section-title">⚾ 최근 7일 경기 결과</div>${logHtml}</div>
  `);
}

function renderSettings() {
  renderSchoolManager();
  renderCollegeManager();
  const rules = ensureRulesShape(state.rules);
  setVal("ruleCapUpperEok", Math.round(rules.capUpperWon / 100000000));
  setVal("ruleCapLowerEok", Math.round(rules.capLowerWon / 100000000));
  setVal("ruleCapPenaltyPct", rules.capPenaltyPct);
  setVal("ruleExpectDropPct", rules.expectDropPct);
  setVal("ruleFireThresholdPct", rules.fireThresholdPct);
  setVal("ruleFirstDraftEnabled", rules.firstDraftEnabled ? "true" : "false");

  const userTeam = getUserTeam();
  setVal("teamScoutRatingInput", userTeam.scoutRating ?? 60);

  const otherItems = state.teams.filter(t => t.id !== userTeam.id).map(t => [t.id, t.name]);
  const rivals = userTeam.rivals || [];
  setHtml("rivalTeam1Select", `<option value="">-- 없음 --</option>${optionsHtml(otherItems, rivals[0])}`);
  setHtml("rivalTeam2Select", `<option value="">-- 없음 --</option>${optionsHtml(otherItems, rivals[1])}`);

  setHtml("farmLinksBox", state.teams.map(ft => {
    const st = getSecondTeamForFirstTeam(ft);
    return `<div class="tx-item"><strong>${esc(ft.name)}</strong> ⇄ <strong>${st ? esc(st.name) : "미연결"}</strong></div>`;
  }).join(""));
  setText("firstLeagueCodeRange", getFirstLeagueCodeRangeText());
  setText("secondLeagueCodeRange2", getSecondLeagueCodeRangeText());

  setText("btnToggleAdvEditor", state.advancedEditorEnabled ? "심화 에디터: ON" : "심화 에디터: OFF");
  setText("btnToggleAutoStop", state.autoStopOn === false ? "자동 중지: OFF" : "자동 중지: ON");
  setText("advEditorDesc", state.advancedEditorEnabled
    ? "ON: 기본 정보 + 능력치·계약·재정까지 편집 가능"
    : "OFF: 이름·별명·생년월일·출신·체격 등 기본 정보만 편집 가능");
  refreshSaveSizeLabel();
}

function saveLeagueRules() {
  const upper = Math.max(10, parseInt(getVal("ruleCapUpperEok"), 10) || 120);
  const lower = Math.max(0, parseInt(getVal("ruleCapLowerEok"), 10) || 45);
  if (lower >= upper) {
    notify("샐러리캡 하한액은 상한액보다 작아야 합니다.");
    return;
  }
  state.rules = {
    capUpperWon: upper * 100000000,
    capLowerWon: lower * 100000000,
    capPenaltyPct: clampInt(getVal("ruleCapPenaltyPct"), 0, 100, 25),
    expectDropPct: clampInt(getVal("ruleExpectDropPct"), 1, 80, 12),
    fireThresholdPct: clampInt(getVal("ruleFireThresholdPct"), 5, 90, 35),
    firstDraftEnabled: getVal("ruleFirstDraftEnabled", "false") === "true"
  };
  saveToStorage();
  renderAll();
  notify("리그 규칙이 저장되었습니다.");
}

function updateTeamScoutRating(val) {
  const userTeam = getUserTeam();
  userTeam.scoutRating = clampInt(val, 20, 99, 60);
  saveToStorage();
}

function updateTeamRivals() {
  const userTeam = getUserTeam();
  const v1 = parseInt(getVal("rivalTeam1Select"), 10);
  const v2 = parseInt(getVal("rivalTeam2Select"), 10);
  const list = [];
  if (!Number.isNaN(v1)) list.push(v1);
  if (!Number.isNaN(v2) && !list.includes(v2)) list.push(v2);
  userTeam.rivals = list;
  saveToStorage();
}

function toggleAutoStop() {
  state.autoStopOn = state.autoStopOn === false;
  saveToStorage();
  renderAll();
}
function toggleAdvancedEditor() {
  state.advancedEditorEnabled = !state.advancedEditorEnabled;
  saveToStorage();
  renderAll();
}

function toggleOfficeCustomize() {
  const p = byId("officeCustomizePanel");
  if (p) p.style.display = p.style.display === "none" ? "block" : "none";
}

function toggleOfficeWidget(slotId, checked) {
  const slot = state.officeSlots.find(s => s.id === slotId);
  if (slot) slot.enabled = Boolean(checked);
  saveToStorage();
  renderOffice();
}

function runManualBoardReview(teamId) {
  const team = getTeamById(teamId);
  evaluateBoardForTeam(team, { showAlert: true });
  saveToStorage();
  renderAll();
}

/* ==================== 상세 페이지 & 모달 & 테마 ==================== */

// 예전 기본 색 (세이브에 그대로 남아 있으면 새 구단 색으로 교체 · 직접 바꾼 색은 유지)
const OLD_TEAM_COLORS = [["#7c1d28", "#d4af37", "#1e293b"], ["#c8102e", "#111827", "#e2e8f0"], ["#111827", "#2563eb", "#f8fafc"], ["#0f172a", "#dc2626", "#cbd5e1"], ["#b91c1c", "#eab308", "#0f172a"], ["#ea580c", "#1e293b", "#f8fafc"], ["#0284c7", "#1e3a8a", "#e2e8f0"], ["#991b1b", "#111827", "#fbbf24"], ["#1e3a8a", "#e11d48", "#f8fafc"], ["#1d4ed8", "#854d0e", "#cbd5e1"]];
function ensureTeamColors(team, idx = 0) {
  const preset = DEFAULT_TEAM_PRESETS[idx] || {};
  if (!Array.isArray(team.colors) || team.colors.length < 3) {
    team.colors = [...(preset.colors || ["#2563eb", "#38bdf8", "#f59e0b"])];
  }
  const old = OLD_TEAM_COLORS[idx];
  if (old && preset.colors && team.colors.every((c, i) => String(c).toLowerCase() === old[i])) team.colors = [...preset.colors];
}
// 강조색: 보조색이 흰색에 가깝거나 너무 어두우면 주색을 밝혀서 사용
function teamAccentColor(t) {
  const sec = t.colors[1], lum = relLuminance(sec);
  return lum > 0.85 || lum < 0.02 ? liftColor(t.colors[0], 0.28) : liftColor(sec, 0.28);
}

function relLuminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

// 휘도가 minLum 이상이 될 때까지 흰색을 섞음
function liftColor(hex, minLum) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m || relLuminance(hex) >= minLum) return hex;
  const n = parseInt(m[1], 16);
  const rgb = [n >> 16, (n >> 8) & 255, n & 255];
  for (let k = 0.05; k <= 1; k += 0.05) {
    const out = rgb.map(v => Math.round(v + (255 - v) * k));
    const h = "#" + out.map(v => v.toString(16).padStart(2, "0")).join("");
    if (relLuminance(h) >= minLum) return h;
  }
  return "#ffffff";
}

function applyThemeFromState() {
  const t = state.teams.find(x => x.id === state.activeThemeTeamId) || state.teams.find(x => x.isUser) || state.teams[0];
  ensureTeamColors(t, t.id);
  // 어두운 배경 위에서 안 보이는 구단색은 밝기를 끌어올려 사용 (세이브의 원래 색은 그대로)
  document.documentElement.style.setProperty("--team-1", liftColor(t.colors[0], 0.035));
  document.documentElement.style.setProperty("--team-2", teamAccentColor(t));
  document.documentElement.style.setProperty("--team-3", t.colors[2]);
}

function onThemeTeamChange() {
  state.activeThemeTeamId = parseInt(getVal("themeTeamSelect", "0"), 10) || 0;
  applyThemeFromState();
  saveToStorage();
}

// 팀·국적·지역·대학 등 고정 목록 셀렉트를 한 번에 채움 (불러오기/새 게임 직후 1회)
function populateAllSelects() {
  const teamOpts = optionsHtml(state.teams.map(t => [t.id, t.name]));
  ["teamSelect", "lineupTeamSelect"].forEach(id => setHtml(id, teamOpts));
  setHtml("themeTeamSelect", teamOpts);
  setVal("themeTeamSelect", String(state.activeThemeTeamId ?? 0));
  setVal("teamSelect", String(getUserTeam().id));
  setVal("lineupTeamSelect", String(getUserTeam().id));

  const schools = ensureLeagueSchools();
  const colOpts = `<option value="">없음 (고졸)</option>${optionsHtml(schools.colleges.map(c => [c, c]))}`;
  const natOpts = optionsHtml(NATIONALITIES.map(n => [n, n]));
  const regionOpts = optionsHtml(REGIONS.map(r => [r, r]));
  void colOpts;
  ["pBasicOrigin", "sBasicOrigin"].forEach(id => setHtml(id, natOpts));
  ["pBasicBirthRegion", "sBasicBirthRegion", "tBasicHomeRegion", "tOwnerRegion"].forEach(id => setHtml(id, regionOpts));
  setHtml("tOwnerGoal", optionsHtml(Object.entries(OWNER_GOALS).map(([k, g]) => [k, `${g.label} — ${g.desc}`])));
  setHtml("tOwnerSpend", optionsHtml(Object.entries(OWNER_SPEND).map(([k, g]) => [k, `${g.label} — ${g.desc}`])));
  setHtml("pBasicBirthRegion", `<option value="">미입력</option><option value="-">- (해외)</option>` + regionOpts);
  ["pBasicBirthPlace", "sBasicBirthPlace"].forEach(id => setHtml(id, `<option value="">미입력</option><option value="-">해외</option>` + regionOpts));
  setHtml("sBasicBirthRegion", `<option value="">미입력</option><option value="-">- (해외)</option>` + regionOpts);
}

// 에디터 고교 드롭다운: 고교 목록(지역별) + 해외 + 새 학교 추가 → 같은 학교가 이름만 달리 중복되지 않게
const schoolKey = n => String(n || "").replace(/\s/g, "");
function fillSchoolSelect(pre, selected) {
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  const sel = String(selected || "").trim();
  let found = !sel || sel === "해외";
  const groups = REGIONS.map(r => {
    const list = (hs[r] || []).filter(n => !AUTO_SCHOOL_RE.test(n)); // ○○제일고1 같은 가상 학교는 목록에서 뺌
    if (list.includes(sel)) found = true;
    return list.length ? `<optgroup label="${esc(r)}">${list.map(n => `<option value="${esc(n)}"${n === sel ? " selected" : ""}>${esc(n)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  const extra = found ? "" : `<optgroup label="${AUTO_SCHOOL_RE.test(sel) ? "지금 값 (가상 학교)" : "목록에 없음"}"><option value="${esc(sel)}" selected>${esc(sel)}</option></optgroup>`;
  setHtml(`${pre}BasicHighSchool`, `<option value=""${sel ? "" : " selected"}>미입력</option><option value="해외"${sel === "해외" ? " selected" : ""}>해외</option>${extra}${groups}<option value="__NEW__">+ 새 학교 추가…</option>`);
  const ni = byId(`${pre}BasicHighSchoolNew`); if (ni) { ni.style.display = "none"; ni.value = ""; }
}
function onSchoolPick(pre) {
  const v = getVal(`${pre}BasicHighSchool`, "");
  const ni = byId(`${pre}BasicHighSchoolNew`);
  if (ni) ni.style.display = v === "__NEW__" ? "" : "none";
  if (v === "__NEW__") { if (ni) ni.focus(); return; }
  if (v === "해외") { setVal(`${pre}BasicBirthRegion`, "-"); return; }
  const r = schoolRegionOf(v);
  if (r) setVal(`${pre}BasicBirthRegion`, r);
}
// 저장할 학교 이름 (null = 저장 중단)
function pickedSchool(pre) {
  const v = getVal(`${pre}BasicHighSchool`, "");
  if (v !== "__NEW__") return v;
  const name = String(getVal(`${pre}BasicHighSchoolNew`, "") || "").trim();
  if (!name) { notify("새 학교 이름을 적어 주세요."); return null; }
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  for (const r of REGIONS) { const hit = (hs[r] || []).find(n => schoolKey(n) === schoolKey(name)); if (hit) { setVal(`${pre}BasicBirthRegion`, r); return hit; } } // 이미 있는 학교면 그 학교로
  const reg = getVal(`${pre}BasicBirthRegion`, "");
  if (!REGIONS.includes(reg)) { notify("새 학교를 등록할 '출신 지역 (학교 지역)'을 먼저 골라 주세요."); return null; }
  if (AUTO_SCHOOL_RE.test(name)) { notify("'○○고1'처럼 끝이 숫자인 이름은 쓸 수 없어요."); return null; }
  registerSchool(name, reg);
  return name;
}
// 에디터 대학 드롭다운: 없음(고졸) · 해외대 졸 · 대학 목록 · 새 대학 추가
function fillCollegeSelect(pre, selected) {
  const sel = String(selected || "").trim();
  const pool = collegePool().slice().sort((a, b) => a.localeCompare(b, "ko"));
  const found = !sel || sel === FOREIGN_COLLEGE || pool.includes(sel);
  const extra = found ? "" : `<optgroup label="목록에 없음"><option value="${esc(sel)}" selected>${esc(sel)}</option></optgroup>`;
  setHtml(`${pre}BasicCollege`, `<option value=""${sel ? "" : " selected"}>없음 (고졸)</option><option value="${FOREIGN_COLLEGE}"${sel === FOREIGN_COLLEGE ? " selected" : ""}>${FOREIGN_COLLEGE}</option>${extra}<optgroup label="대학 목록">${pool.map(n => `<option value="${esc(n)}"${n === sel ? " selected" : ""}>${esc(n)}</option>`).join("")}</optgroup><option value="__NEW__">+ 새 대학 추가…</option>`);
  const ni = byId(`${pre}BasicCollegeNew`); if (ni) { ni.style.display = "none"; ni.value = ""; }
}
function onCollegePick(pre) {
  const ni = byId(`${pre}BasicCollegeNew`);
  const v = getVal(`${pre}BasicCollege`, "");
  if (ni) { ni.style.display = v === "__NEW__" ? "" : "none"; if (v === "__NEW__") ni.focus(); }
}
// 저장할 대학 (undefined = 저장 중단, null = 고졸)
function pickedCollege(pre) {
  const v = getVal(`${pre}BasicCollege`, "");
  if (v !== "__NEW__") return v || null;
  const name = String(getVal(`${pre}BasicCollegeNew`, "") || "").trim();
  if (!name) { notify("새 대학 이름을 적어 주세요."); return undefined; }
  return registerCollege(name);
}
// 고교 칸에 목록에 있는 학교를 적으면 학교 지역을 자동으로 맞춤
function onSchoolInput(regionSelectId, hsInputId) {
  const r = schoolRegionOf(getVal(hsInputId, ""));
  if (r && r !== getVal(regionSelectId)) setVal(regionSelectId, r);
}
function syncSchoolSelectsByRegion(regionSelectId, hsSelectId, selectedSchool = null) {
  const regEl = byId(regionSelectId);
  const hsEl = byId(hsSelectId);
  if (!regEl || !hsEl) return;
  const schools = ensureLeagueSchools();
  if (hsEl.tagName === "INPUT") {
    // 직접 입력 칸: 목록(datalist)만 지역에 맞게 바꾸고, 값은 선수 값 그대로
    const dl = byId(hsEl.getAttribute("list"));
    const list = regEl.value === "-" ? ["해외"] : (schools.highSchoolsByRegion[regEl.value] || []);
    if (dl) dl.innerHTML = optionsHtml(list.map(x => [x, x]));
    if (selectedSchool != null) hsEl.value = selectedSchool;
    return;
  }
  if (regEl.value === "-") { hsEl.innerHTML = optionsHtml([["해외", "해외"]], "해외"); return; }
  const list = schools.highSchoolsByRegion[regEl.value] || schools.highSchoolsByRegion["서울"];
  const options = new Set(list);
  if (selectedSchool) options.add(selectedSchool);
  hsEl.innerHTML = optionsHtml([...options].map(s => [s, s]), selectedSchool);
}

// 로스터 포지션 필터: 투수/야수 → 세부 포지션
const POS_DETAIL_OPTS = {
  PITCHER: [["ALL", "전체"], ["SP", "선발투수"], ["RP", "중간계투"], ["CP", "마무리투수"]],
  BATTER: [["ALL", "전체"], ["C", "포수"], ["1B", "1루수"], ["2B", "2루수"], ["3B", "3루수"], ["SS", "유격수"], ["LF", "좌익수"], ["CF", "중견수"], ["RF", "우익수"], ["DH", "지명타자"], ["IF", "내야수 (1·2·3루·유격)"], ["OF", "외야수 (좌·중·우)"]]
};
function onPosGroupChange() {
  const g = getVal("posFilter", "ALL");
  const el = byId("posDetailFilter");
  if (el) {
    el.style.display = POS_DETAIL_OPTS[g] ? "" : "none";
    el.innerHTML = POS_DETAIL_OPTS[g] ? optionsHtml(POS_DETAIL_OPTS[g], "ALL") : "";
  }
  rosterPage = 1;
  renderRoster();
}
function onTeamSelectChange() {
  rosterPage = 1;
  renderRoster();
}

function onLineupTeamChange() {
  renderLineup();
}

// 구단 페이지: 기본은 정보 보기 전용. 수정은 [프런트 → 구단 정보]에서 edit=true로 열 때만
function openTeamDetailPage(teamId, returnTab = "standings", edit = false) {
  detailCtx.teamId = Number(teamId);
  detailCtx.returnTab = returnTab;
  detailCtx.teamEdit = !!edit;
  showView("team-detail");
  renderTeamDetailPage();
}

// 구단 심화 에디터 숫자 칸: [요소 id, 팀 속성, 최소, 최대]
const TEAM_ADV_FIELDS = [
  ["tAdvExpectation", "boardExpectation", 5, 120],
  ["tAdvFanInterest", "fanInterest", 0, 100],
  ["tAdvScoutRating", "scoutRating", 20, 99]
];

function teamInfoHtml(team) {
  ensureTeamRosterRulesState(team);
  const o = ensureOwnerProfile(team); ensureOwnerGoal(team);
  const st2 = getSecondTeamForFirstTeam(team);
  const rank = 1 + state.teams.filter(t => winPct(t.w, t.l) > winPct(team.w, team.l)).length;
  return `<div class="pd-panels">
    ${pdPanel("구단", pdKv([
      ["구단명", `${esc(team.name)} <span class="sub-info">(${esc(team.shortName || teamShort(team))})</span>`],
      ["연고지 / 홈구장", esc(team.city || "-")],
      ["연고 지역", esc(team.homeRegion || "-")],
      ["구장 수용인원", `${(team.stadiumCap || 0).toLocaleString()}명`],
      ["제2 홈구장", team.secondHome ? `${esc(team.secondHome)} (시즌 ${SECOND_HOME_GAMES}경기 안팎)` : "없음"],
      ["2군", st2 ? `${esc(st2.name)}${st2.city ? ` · ${esc(st2.city)}` : ""}` : "-"],
      ["영구결번", (team.retiredNumbers || []).length ? team.retiredNumbers.map(n => { const i = (team.retiredNumberInfo || []).find(x => x.num === n); return `#${n}${i ? ` ${esc(i.name)}(${i.year})` : ""}`; }).join(", ") : "없음"]
    ]))}
    ${pdPanel("시즌 · 재정", pdKv([
      ["성적", `${wlText(team)} (${formatPct(team.w, team.l)}) · ${rank}위`],
      ["운영 예산", formatWon(team.budgetWon)],
      ["선수 연봉 총액", formatWon(getTeamPayrollWon(team))],
      ["팬 관심도", `${team.fanInterest ?? 50}`],
      ["이사회 기대치", `${team.boardExpectation ?? "-"}%`]
    ]))}
    ${pdPanel("구단주", pdKv([
      ["이름", esc(o.name || "-")],
      ["나이", o.birthYear ? `${state.seasonYear - o.birthYear}세 (${o.birthYear}년생)` : "-"],
      ["출신", esc(o.birthRegion || "-")],
      ["시즌 목표", esc(ownerGoalLabel(team))],
      ["소비 성향", esc((OWNER_SPEND[o.spend] || {}).label || "-")],
      ["신뢰도", `${o.trust ?? 60} / 100`]
    ]))}
  </div>`;
}
function renderTeamDetailPage() {
  const team = getTeamById(detailCtx.teamId);
  ensureTeamRosterRulesState(team);
  const edit = !!detailCtx.teamEdit;
  setText("teamDetailModeBadge", !edit ? "구단 정보" : state.advancedEditorEnabled ? "기본 + 심화 에디터" : "기본 에디터");
  setHtml("teamInfoViewBox", edit ? "" : teamInfoHtml(team));
  { const bb = byId("teamBasicEditorBox"); if (bb) bb.style.display = edit ? "block" : "none"; }
  setHtml("teamDetailSummary", `
    <div><strong>${esc(team.name)}</strong> · 연고지: <strong>${esc(team.homeRegion)}</strong> (${esc(team.city)}) · 수용 ${team.stadiumCap.toLocaleString()}명${detailCtx.teamEdit ? ` · ${parkFactorText(team)}` : ""}</div>
    <div class="sub-info">선수 총연봉: ${formatWon(getTeamPayrollWon(team))} · 예산: ${formatWon(team.budgetWon)} · 팬 관심도: ${team.fanInterest ?? 50}</div>
  `);
  setVal("tBasicName", team.name);
  setVal("tBasicShort", team.shortName || teamShort(team));
  { const pf = getParkFactor(team); setVal("tBasicParkR", pf.r); setVal("tBasicParkHr", pf.hr); }
  const st2 = getSecondTeamForFirstTeam(team);
  setVal("tBasic2Name", st2 ? st2.name : "");
  { const fl = futuresStadiumList(); setHtml("tBasic2City", stadiumOptionsHtml(fl, st2 ? (st2.city || fl[FUTURES_DEFAULT_BY_TEAM[team.id] ?? 0] || "") : "")); }
  setHtml("tBasicCity", stadiumOptionsHtml(stadiumList(), team.city || ""));
  setHtml("tBasicSecondHome", `<option value="">없음</option>` + stadiumOptionsHtml(stadiumList().filter(x => x.name !== team.city), team.secondHome || ""));
  setVal("tBasicSecondHome", team.secondHome || "");
  { const share = stadiumSharers(team); setText("tBasicCityHint", share.length ? `${share.map(t => t.name).join(", ")}와(과) 같은 구장을 써요.` : ""); }
  setVal("tBasicHomeRegion", team.homeRegion || "서울");
  setVal("tBasicStadiumCap", team.stadiumCap || 20000);
  { const o = ensureOwnerProfile(team); ensureOwnerGoal(team);
    setVal("tOwnerName", o.name || ""); setVal("tOwnerBirthYear", o.birthYear || 1965); setVal("tOwnerRegion", o.birthRegion || team.homeRegion || "서울");
    setVal("tOwnerGoal", o.goal); setVal("tOwnerSpend", o.spend); setVal("tOwnerTrust", o.trust ?? 60); }
  team.colors.forEach((c, i) => { setVal(`tBasicColor${i + 1}`, String(c || "").toUpperCase()); onHexColorInput(i + 1); });
  renderRetiredChips(team);

  const advBox = byId("teamAdvancedEditorBox");
  if (advBox) advBox.style.display = detailCtx.teamEdit && state.advancedEditorEnabled ? "block" : "none";
  if (state.advancedEditorEnabled) {
    setVal("tAdvBudgetEok", Math.round((team.baseBudgetWon || 13500000000) / 100000000));
    TEAM_ADV_FIELDS.forEach(([id, key]) => setVal(id, team[key]));
  }

  const st = getSecondTeamForFirstTeam(team);
  const allStaff = [
    ...sortedStaffEntries(team.staffList).map(({ s, i }) => ({ s, i, is2nd: false })),
    ...sortedStaffEntries(st && st.staffList).map(({ s, i }) => ({ s, i, is2nd: true }))
  ];
  setHtml("teamStaffListBox", (team.scouter ? `
    <div class="tx-item is-clickable" role="button" tabindex="0" onclick="openScouterDetailPage(${team.id}, null)">
      <div><strong>[스카우터]</strong> ${esc(team.scouter.name)} <span class="sub-info">(${esc(team.scouter.scoutStyle || "-")})</span></div>
      <div class="tx-meta">역량 ${toScale20To80(team.scouter.skill)} · 연봉 ${formatWon(team.scouter.salaryWon)}</div>
    </div>` : "") + allStaff.map(({ s, i, is2nd }) => `
    <div class="tx-item is-clickable" role="button" tabindex="0" onclick="detailCtx.staffReturn=null;openStaffDetailPage(${team.id}, ${i}, ${is2nd})">
      <div><strong>[${is2nd ? "2군" : "1군"} ${esc(s.role)}]</strong> ${numText(s)} ${esc(s.name)} <span class="sub-info">(${esc(s.birthRegion)}/${esc(s.highSchool)})</span></div>
      <div class="tx-meta">역량 ${toScale20To80(s.skill)} · 연봉 ${formatWon(s.salaryWon)}</div>
    </div>
  `).join(""));
}

function ensureTeamRetiredNumbers(team, idx = 0) {
  if (!Array.isArray(team.retiredNumbers)) {
    const preset = DEFAULT_TEAM_PRESETS[idx] || {};
    team.retiredNumbers = [...(preset.retiredNumbers || [])];
  }
  return team.retiredNumbers;
}

// 한 구단(1군 선수 + 1·2군 코치) 안에서 등번호가 겹치지 않게. 군보류(군 복무) 선수 번호는 다른 선수가 같이 써도 됨
function teamNumberHolders(team) {
  const st = state && Array.isArray(state.teams) && state.teams.includes(team) ? getSecondTeamForFirstTeam(team) : null;
  return [
    ...(team.roster || []).filter(o => o.level !== "군보류").map(o => ({ o, kind: "player" })),
    ...(team.staffList || []).map(o => ({ o, kind: "staff" })),
    ...((st && st.staffList) || []).map(o => ({ o, kind: "staff" }))
  ];
}
function teamNumberOwner(team, num, excludeObj = null) {
  const h = teamNumberHolders(team).find(x => x.o !== excludeObj && x.o.role !== GM_ROLE && !isHashJersey(x.o.number) && jerseyKey(x.o.number) === jerseyKey(num));
  return h ? h.o : null;
}
function numberOwnerText(team, o) {
  const isStaff = teamNumberHolders(team).some(x => x.o === o && x.kind === "staff");
  return isStaff ? `${o.role} ${o.name}` : `${posKorean(o)} ${o.name} 선수`;
}
function pickAvailableNumberForStaffOrPlayer(team, preferredNum, excludeId = null) {
  const blockedK = new Set((team.id !== undefined ? ensureTeamRetiredNumbers(team, team.id) : []).map(String));
  teamNumberHolders(team).forEach(({ o }) => { if (o.id !== excludeId && o.role !== GM_ROLE) blockedK.add(jerseyKey(o.number)); });
  const blocked = { has: n => blockedK.has(jerseyKey(n)) };
  let candidate = clampJerseyNumber(preferredNum, 1);
  if (!blocked.has(candidate)) return candidate;
  if (isZeroJersey(candidate)) candidate = parseInt(candidate, 10) || 1;
  // 이적·입단 때 원래 번호가 막혀 있으면: 그보다 큰 수 중 가장 가까운 빈 번호 (99까지) → 없으면 아래쪽 가장 가까운 번호 → 100번 이상
  for (let n = candidate + 1; n <= 99; n++) if (!blocked.has(n)) return n;
  for (let n = Math.min(candidate, 100) - 1; n >= 1; n--) if (!blocked.has(n)) return n;
  for (let n = Math.max(100, candidate + 1); n <= 200; n++) if (!blocked.has(n)) return n;
  return candidate;
}
function pickStaffNumber(team, preferredNum, excludeId = null) {
  const blockedK = new Set(ensureTeamRetiredNumbers(team, team.id).map(String));
  teamNumberHolders(team).forEach(({ o }) => { if (o.id !== excludeId && o.role !== GM_ROLE) blockedK.add(jerseyKey(o.number)); });
  const blocked = { has: n => blockedK.has(jerseyKey(n)) };
  if (isZeroJersey(preferredNum) && !blocked.has(preferredNum)) return String(preferredNum).trim();
  const pref = parseInt(preferredNum, 10);
  if (pref >= 70 && pref <= 99) {
    // 선수와 같은 규칙: 원래 번호 → 그보다 큰 수 중 가장 가까운 빈 번호 → 아래쪽 가장 가까운 번호
    if (!blocked.has(pref)) return pref;
    for (let n = pref + 1; n <= 99; n++) if (!blocked.has(n)) return n;
    for (let n = pref - 1; n >= 70; n--) if (!blocked.has(n)) return n;
  }
  for (let n = 70; n <= 99; n++) if (!blocked.has(n)) return n;
  for (let n = 100; n <= 200; n++) if (!blocked.has(n)) return n;
  return pickAvailableNumberForStaffOrPlayer(team, preferredNum, excludeId);
}
// 겹치는 번호 정리: 선수 번호는 그대로 두고 코치가 비어 있는 번호로 옮김
function fixTeamNumberConflicts(team) {
  if (!team || !Array.isArray(team.roster)) return 0;
  const usedK = new Set(ensureTeamRetiredNumbers(team, team.id).map(String));
  const used = { has: n => usedK.has(jerseyKey(n)), add: n => usedK.add(jerseyKey(n)) };
  team.roster.forEach(p => { if (!isHashJersey(p.number) && p.level !== "군보류") used.add(p.number); });
  let moved = 0;
  teamNumberHolders(team).filter(x => x.kind === "staff" && x.o.role !== GM_ROLE).forEach(({ o }) => {
    const n = parseInt(o.number, 10);
    if (isHashJersey(o.number)) return;
    if (Number.isNaN(n) || used.has(o.number)) {
      let pick = null;
      for (let k = 70; k <= 99 && pick === null; k++) if (!used.has(k)) pick = k;
      for (let k = 100; k <= 200 && pick === null; k++) if (!used.has(k)) pick = k;
      o.number = pick === null ? n : pick;
      moved++;
    }
    used.add(o.number);
  });
  return moved;
}

// 군보류에서 돌아온 선수: 복무 중 다른 선수가 같은 번호를 쓰고 있으면 가장 가까운 빈 번호로 옮김 (매일 확인)
function fixReturnedMilitaryNumbers(team) {
  if (!team || !Array.isArray(team.roster)) return;
  team.roster.forEach(p => {
    if (p.level === "군보류") { p.milNumHold = true; return; }
    if (!p.milNumHold) return;
    delete p.milNumHold;
    if (isHashJersey(p.number) || !teamNumberOwner(team, p.number, p)) return;
    const old = p.number;
    p.number = pickAvailableNumberForStaffOrPlayer(team, old, p.id);
    if (team.isUser) notify(`${p.name} 복귀 · 등번호 #${old}은(는) 다른 선수가 쓰고 있어 #${p.number}(으)로 바꿨어요.`);
  });
}

function renderRetiredChips(team) {
  const nums = ensureTeamRetiredNumbers(team, team.id);
  setHtml("tBasicRetiredChips", nums.length > 0
    ? nums.map(n => `<span class="num-chip">#${n} <button class="btn-xs" aria-label="${n}번 결번 해제" onclick="removeTeamRetiredNumber(${n})">×</button></span>`).join("")
    : `<span class="sub-info">지정된 영구결번이 없습니다.</span>`);
}

function addTeamRetiredNumber() {
  const team = getTeamById(detailCtx.teamId);
  const n = clampJerseyNumber(getVal("tBasicAddRetiredInput"), -1);
  if (n < 0) return;
  const nums = ensureTeamRetiredNumbers(team, team.id);
  if (!nums.includes(n)) nums.push(n);
  nums.sort((a, b) => a - b);
  setVal("tBasicAddRetiredInput", "");
  renderRetiredChips(team);
  saveToStorage(); // 기존: 결번 추가/삭제는 저장 버튼을 눌러야만 남았음
}

function removeTeamRetiredNumber(num) {
  const team = getTeamById(detailCtx.teamId);
  team.retiredNumbers = ensureTeamRetiredNumbers(team, team.id).filter(x => x !== Number(num));
  renderRetiredChips(team);
  saveToStorage();
}

// 구단 약칭(이니셜): 경기 기록 등 좁은 곳에 표시. 기본값은 별칭(라이온즈 등)으로 정해 두고 에디터에서 바꿀 수 있음
const TEAM_SHORT_DEFAULTS = { 히어로즈: "키움", 트윈스: "LG", 베어스: "두산", 위즈: "KT", 랜더스: "SSG", 이글스: "한화", 라이온즈: "삼성", 타이거즈: "KIA", 자이언츠: "롯데", 다이노스: "NC" };
function teamShort(t) {
  if (!t) return "";
  if (t.shortName) return t.shortName;
  const nick = t.name.split(" ").slice(-1)[0];
  return TEAM_SHORT_DEFAULTS[nick] || t.name.split(" ")[0];
}
function saveTeamBasicEditor() {
  const team = getTeamById(detailCtx.teamId);
  const oldCityForPark = team.city;
  const nameVal = getVal("tBasicName").trim();
  if (nameVal) team.name = nameVal;
  const newCity = getVal("tBasicCity").trim() || team.city;
  if (newCity !== team.city) { team.parkR = undefined; team.parkHr = undefined; } // 구장을 바꾸면 파크팩터는 새 구장 기본값
  team.city = newCity;
  { const sh = getVal("tBasicSecondHome", team.secondHome || ""); team.secondHome = sh && sh !== newCity ? sh : ""; }
  const shortVal = getVal("tBasicShort").trim().slice(0, 4);
  team.shortName = shortVal || null;
  const region = getVal("tBasicHomeRegion", team.homeRegion);
  if (REGIONS.includes(region)) team.homeRegion = region;
  team.stadiumCap = clampInt(getVal("tBasicStadiumCap"), 5000, 50000, team.stadiumCap || 20000);
  { const o = ensureOwnerProfile(team);
    const on = getVal("tOwnerName").trim().slice(0, 12); if (on) o.name = on;
    o.birthYear = clampInt(getVal("tOwnerBirthYear"), 1930, 2005, o.birthYear || 1965);
    const orr = getVal("tOwnerRegion", o.birthRegion); if (REGIONS.includes(orr)) o.birthRegion = orr;
    const og = getVal("tOwnerGoal", o.goal); if (OWNER_GOALS[og]) o.goal = og;
    const os = getVal("tOwnerSpend", o.spend); if (OWNER_SPEND[os]) o.spend = os;
    o.trust = clampInt(getVal("tOwnerTrust"), 0, 100, o.trust ?? 60);
    ensureOwnerGoal(team); }
  if (team.parkR === undefined && team.parkHr === undefined && newCity !== oldCityForPark) { /* 새 구장 기본값 사용 */ } else
  { const d = parkPresetFor(team), r = clampInt(getVal("tBasicParkR"), 80, 125, d.r), hr = clampInt(getVal("tBasicParkHr"), 60, 150, d.hr);
    team.parkR = r === d.r ? undefined : r; team.parkHr = hr === d.hr ? undefined : hr; }
  team.colors = [1, 2, 3].map(i => normalizeHex(getVal(`tBasicColor${i}`)) || team.colors[i - 1]);
  const st2 = getSecondTeamForFirstTeam(team);
  if (st2) {
    const n2 = getVal("tBasic2Name").trim();
    if (n2) st2.name = n2;
    st2.city = getVal("tBasic2City").trim();
  }
  saveToStorage();
  populateAllSelects(); // 구단명이 바뀌면 셀렉트 목록도 갱신
  renderAll();          // 상세 페이지가 열려 있으면 renderAll이 상세 페이지까지 다시 그림
  notify("구단 기본 정보가 저장되었습니다.");
}

function saveTeamAdvancedEditor() {
  const team = getTeamById(detailCtx.teamId);
  const budEok = parseInt(getVal("tAdvBudgetEok"), 10);
  if (!Number.isNaN(budEok)) team.baseBudgetWon = Math.max(10, budEok) * 100000000;
  TEAM_ADV_FIELDS.forEach(([id, key, min, max]) => { team[key] = clampInt(getVal(id), min, max, team[key]); });
  ensureTeamBoardAndBudget(team);
  saveToStorage();
  renderAll();
  notify("구단 심화 정보가 저장되었습니다.");
}

// ---------- 선수 정보 페이지 (프로필 · 능력치 · 기록 · 에디터 탭) ----------
let pdTab = "PROFILE";
function setPdTab(t) { pdTab = t; playerEditorOpen = t === "EDITOR"; renderPlayerDetailPage(); }
function ratingBarHtml(label, raw, opts = {}) {
  const v = opts.scaled ? raw : toScale20To80(raw);
  const pct = Math.max(4, Math.min(100, ((v - 20) / 60) * 100));
  const [g, cls] = v >= 65 ? ["최상", "r-elite"] : v >= 55 ? ["우수", "r-good"] : v >= 45 ? ["좋음", "r-avg"] : v >= 35 ? ["보통", "r-low"] : ["미흡", "r-bad"];
  return `<div class="rbar rbar-cg"><div class="rbar-label">${label}</div><div class="rbar-track"><div class="rbar-fill ${cls}" style="width:${pct}%"><span>${v}</span></div></div><div class="cg ${cls}">${g}</div></div>`;
}
// 선수 상세: 지금 성장 속도를 올리고 내리는 요인 (코치·출전·병역)
function growthFactorsHtml(p, team) {
  const out = [];
  const mult = getPlayerGrowthMultiplier(p, team, out);
  const pct = d => `${d >= 0 ? "+" : ""}${Math.round(d * 100)}%`;
  const rows = out.filter(([, d]) => d !== -1).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([l, d]) => `<tr><th>${esc(l)}</th><td class="${d >= 0 ? "money-pos" : "res-loss"}">${pct(d)}</td></tr>`).join("");
  const stop = out.some(([, d]) => d === -1);
  return `<div class="sub-info mb-6">성장 속도 <b class="${mult >= 1 ? "money-pos" : "res-loss"}">${stop ? "멈춤 (현역 복무)" : `×${mult.toFixed(2)}`}</b> <span class="sub-info">(기본 ×1.00)</span></div>
    ${rows ? `<table class="pd-kv"><tbody>${rows}</tbody></table>` : `<div class="sub-info">${stop ? "복무를 마치면 다시 성장해요." : "성장에 영향을 주는 요인이 없어요."}</div>`}
    <div class="sub-info mt-6">코치는 능력치가 50보다 높으면 올리고 낮으면 내려요. 선호 보직에서 일하면 효과 +20%.</div>`;
}
function pdPanel(title, body, extraCls = "") { return `<div class="pd-panel ${extraCls}"><div class="pd-panel-title">${title}</div>${body}</div>`; }
function pdKv(rows) { return `<table class="pd-kv">${rows.filter(Boolean).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table>`; }
function gameLogHtml(p, pitcher) {
  const log = p.gameLog || [];
  if (!log.length) return `<div class="sub-info">아직 출전 기록이 없습니다.</div>`;
  const head = pitcher
    ? ["날짜", "상대", "스코어", "결과", "이닝", "피안타", "자책", "피홈런", "볼넷", "삼진", "투구수"]
    : ["날짜", "상대", "스코어", "타석", "타수", "안타", "홈런", "타점", "볼넷", "삼진", "도루"];
  const v = x => x == null ? "-" : x;
  const row = g => pitcher
    ? [g.y && g.y !== state.seasonYear ? `${g.y}.${g.date}` : g.date, g.opp, g.res, g.dec || "-", ipText(g.ipOuts), v(g.ha), g.er, v(g.hra), v(g.bba), g.k, v(g.pitches)]
    : [g.y && g.y !== state.seasonYear ? `${g.y}.${g.date}` : g.date, g.opp, g.res, g.ab + (g.bb || 0), g.ab, g.h, g.hr, g.rbi, g.bb, v(g.so), g.sb];
  // 예전 기록(별칭/지역으로 저장됨)도 약칭으로 표시
  const short = o => { const at = o.startsWith("@") ? "@" : ""; const n = o.replace(/^@/, ""); const t = state.teams.find(x => x.name.split(" ").includes(n)); return at + (t ? teamShort(t) : n); };
  log.forEach(g => { g.opp = g.oppId != null && getTeamById(g.oppId) ? `${g.away ? "@" : ""}${teamShort(getTeamById(g.oppId))}` : short(g.opp); });
  return `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${log.map(g => `<tr>${row(g).map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function seasonHistoryRows(p, team = null) {
  const tShort = x => { const t = (x.teamId != null && getTeamById(x.teamId)) || state.teams.find(t => t.name === x.team); return t ? teamShort(t) : (x.team ? x.team.split(" ")[0] : "-"); };
  const rows = (p.seasonLog || []).map(x => ({ label: String(x.year), team: tShort(x), league: x.league || "1군", s: x.stats }));
  const cur = { ...(p.stats || {}), war: calcWar(p.stats, isPitcherPos(p.pos), p.pos) };
  const fut = p.stats2 || {};
  const hasFut = fut.g || fut.ab || fut.ipOuts;
  if (cur.g || !hasFut) rows.push({ label: `${state.seasonYear}*`, team: team ? teamShort(team) : "-", league: p.level === "1군" ? "1군" : (cur.g ? "1군" : p.level || "-"), s: cur });
  if (hasFut) rows.push({ label: `${state.seasonYear}*`, team: team ? teamShort(team) : "-", league: "2군", s: { ...fut, war: calcWar(fut, isPitcherPos(p.pos), p.pos) } });
  const tot = careerTotals(p, false);
  CAREER_KEYS.forEach(k => { tot[k] = (tot[k] || 0) + (cur[k] || 0); });
  rows.push({ label: `통산`, team: `${(p.careerSeasons || 0) + 1}시즌`, league: "", s: tot });
  return rows;
}
function renderPlayerProfileHtml(p, team) {
  const ovr = getPlayerOvrMetrics(p);
  const pitcher = isPitcherPos(p.pos);
  const foreign = p.isForeign || (p.nationality && p.nationality !== "대한민국");
  const c = p.contract || {};
  const yrs = Math.max(1, (state.seasonYear || 2026) - (p.startYear || state.seasonYear) + 1);
  const recent = (p.recentPitchLog3d || []).filter(l => { const d = (state.gamesPlayed || 0) - l.day; return d >= 0 && d <= 5; }).map(l => `${(state.gamesPlayed || 0) - l.day === 0 ? "오늘" : `${(state.gamesPlayed || 0) - l.day}일 전`} ${l.pitches}구`).join("<br>");
  const loyalty = getLoyalty(p);
  const mood = p.unhappy ? `<span class="res-loss">😠 불만 (트레이드 요청)</span>` : loyalty >= 70 ? "😊 좋음" : loyalty >= 40 ? "🙂 보통" : "😐 서먹함";
  const header = `
    <div class="pd-hero">
      <div class="pd-hero-name"><span class="pd-num">${numText(p)}</span> ${esc(p.name)}${isIntlDuty(p) ? `<span class="intl-mark" title="국제대회 소집"></span>` : isHurt(p) ? `<span class="hurt-cross" title="부상">✚</span>` : ""}${team && team.id !== -1 ? franchiseMarkHtml(p, team) : ""}${p.nickname ? ` <span class="pd-nick">"${esc(p.nickname)}"</span>` : ""}</div>
      <div class="pd-hero-sub">${personCodeHtml(p)}${posKorean(p)} | ${esc(team.name)} | ${handText(p)} | ${p.age}세 | ${p.heightCm || "-"}cm · ${p.weightKg || "-"}kg | 연봉 ${salaryText(p)}</div>
      ${isIntlDuty(p) ? `<div class="pd-recall pd-intl">🇰🇷 ${esc(injuryName(p.injury))} · 복귀까지 약 ${p.injury.daysLeft}일 (부상자 명단에 올릴 수 있어요)</div>` : isHurt(p) ? `<div class="pd-recall pd-hurt">✚ 부상: ${esc(injuryName(p.injury))} · 복귀까지 ${p.injury.daysLeft}일</div>` : ""}
      ${recallWaitDays(p) ? `<div class="pd-recall">⏳ 1군 재등록까지 ${recallWaitDays(p)}일 <span class="sub-info">(${esc(p.recallDate)}부터 등록 가능)</span></div>` : ""}
      ${team.id !== -1 ? `<div class="mt-6">${team.isUser ? `<button class="btn-xs btn-danger-xs" onclick="releaseUserPlayer('${p.id}', true)">✂️ 방출</button> ` : ""}${team.isUser && p.isDevelopmental ? `<button class="btn-xs" onclick="convertDevelopmental(${team.id}, '${p.id}')">정식 선수 전환</button> ` : ""}<button class="btn-xs" onclick="toggleCompare('${p.id}')">${compareIds.includes(p.id) ? "✓ 비교 목록에 있음" : "+ 선수 비교에 추가"}</button>${compareIds.length ? ` <button class="btn-xs" onclick="openCompare()">비교 보기 (${compareIds.length})</button>` : ""}</div>` : ""}
    </div>
    <div class="pd-tabs">${[["PROFILE", "프로필"], ["RATINGS", "능력치"], ["STATS", "기록"], ["CONTRACT", "계약"], ["EDITOR", "에디터"]].filter(([k]) => !(team.id === -1 && k === "EDITOR")).map(([k, l]) => `<button class="${pdTab === k ? "is-on" : ""}" onclick="setPdTab('${k}')">${l}</button>`).join("")}</div>`;
  if (pdTab === "EDITOR") return { header, body: "" };
  const personal = pdKv([
    ["나이", `${p.age}세${p.birthDate ? ` (${esc(p.birthDate)})` : ""}`],
    [foreign ? "국적" : "출신", foreign ? esc(p.nationality || "외국") : originText(p)],
    ...(foreign ? [] : [["출생지", birthPlaceText(p)]]),
    ["투타", handText(p)],
    ["소속", `${esc(team.name)} (${p.level})`],
    ["연봉", `${salaryText(p)}`],
    ["계약", `${c.years > 1 ? `잔여 ${c.years}년` : "1년"}${c.isFA ? " · FA 계약" : ""}${c.option ? ` · ${esc(c.option)}` : ""}`],
    ["경력", `${yrs}년차 (${p.startYear || "-"} 입단)`],
    ["서비스 타임", serviceTimeText(p.serviceDays)],
    ["병역", esc(p.military === "복무중" ? `복무중 (${p.militaryBranch || "상무"}${p.militaryEndYear ? ` · ${p.militaryEndYear} 전역 예정` : ""})` : milLabel(p.military))],
    ["기분", mood],
    ["포지션", posKorean(p)]
  ]);
  const status = pdKv([
    ["건강", p.injury ? `<span class="res-loss">${esc(injuryStatusText(p.injury, p))}</span>${team.isUser && isHurt(p) && p.level !== "IL" ? ` <button class="btn-xs btn-danger-xs" onclick="openInjuryRegister(${team.id}, '${p.id}')">🩹 IL 등록</button>` : ""}${team.isUser && ilReady(p) ? ` <button class="btn-xs" onclick="activateFromIl(${team.id}, '${p.id}', '1군')">1군 등록</button> <button class="btn-xs" onclick="activateFromIl(${team.id}, '${p.id}', '2군')">2군</button>` : ""}` : `<span class="money-pos">정상</span>`],
    ["내구성", toScale20To80(p.durability || 50) >= 55 ? "튼튼함" : toScale20To80(p.durability || 50) >= 40 ? "보통" : "잔부상 잦음"],
    ["체력", staminaBarHtml(p, true)],
    pitcher ? ["최근 투구", recent || "없음"] : null,
    ["수상", p.awards && p.awards.length ? esc(p.awards.join(", ")) : "없음"],
    ["올스타", (p.allStarYears || []).length || (p.futuresAllStarYears || []).length ? `${(p.allStarYears || []).length ? `${p.allStarYears.length}회 (${p.allStarYears.join(", ")})` : ""}${(p.futuresAllStarYears || []).length ? `${(p.allStarYears || []).length ? " · " : ""}퓨처스 ${p.futuresAllStarYears.length}회` : ""}` : "없음"]
  ]);
  const core = pitcher
    ? ratingBarHtml("구위", p.stuff) + ratingBarHtml("무브먼트", p.movement) + ratingBarHtml("제구", p.control) + ratingBarHtml("스태미나", p.stamina || 50)
    : ratingBarHtml("컨택", p.contact) + ratingBarHtml("파워", p.power) + ratingBarHtml("선구안", p.eye) + ratingBarHtml("스피드", p.speed);
  const other = `<div class="pd-stars"><div><span class="sub-info">현재</span> <span class="stars big">${starGlyphs(ovr.currentStars)}</span></div><div><span class="sub-info">잠재</span> <span class="stars big dim">${starGlyphs(ovr.potentialStars)}</span></div></div>
    ${pitcher ? `<div class="sub-info mt-6">구속 ${p.velocity || "-"}km/h · ${(p.gbfb || 0) > 10 ? "땅볼 유도형" : (p.gbfb || 0) < -10 ? "뜬공 유도형" : "균형형"}</div>` : ""}`;
  const pitchesHtml = pitcher ? PITCH_TYPES.filter(k => (p.pitches || {})[k] > 0).map(k => ratingBarHtml(k, p.pitches[k])).join("") : "";
  let body = "";
  if (pdTab === "PROFILE") {
    body = `<div class="pd-panels">
      ${pdPanel("개인 정보", personal)}
      ${pdPanel("입단·이적 기록", careerLogHtml(p, team.id === -1 ? null : team))}
      ${pdPanel("상태", status)}
      ${team.isUser ? pdPanel("트레이드 설정", tradeTagPickerHtml(p)) : ""}
      ${pdPanel("부상 이력", injuryLogHtml(p))}
      ${pdPanel("능력치", other + `<div class="pd-bars-scroll">${core}${pitchesHtml ? `<div class="pd-sub-title">구종</div>${pitchesHtml}` : ""}</div>`)}
    </div>
    ${pdPanel("최근 5경기", gameLogHtml(p, pitcher), "mt-10")}
    ${pdPanel("시즌별 기록", statsTableHtml(seasonHistoryRows(p, team), pitcher), "mt-10")}`;
  } else if (pdTab === "RATINGS") {
    const bat = ratingBarHtml("컨택", p.contact) + ratingBarHtml("갭 파워", p.gap || 50) + ratingBarHtml("파워", p.power) + ratingBarHtml("선구안", p.eye) + ratingBarHtml("삼진 회피", p.avoidK || 50);
    const run = ratingBarHtml("스피드", p.speed) + ratingBarHtml("도루", p.steal || 50) + ratingBarHtml("주루", p.baserun || 50);
    const def = ratingBarHtml("수비 범위", p.range || 50) + ratingBarHtml("포구", p.glove || 50) + ratingBarHtml("송구", p.arm || 50) + (p.pos === "C" ? ratingBarHtml("포수 능력", p.catcherAbility || 50) : "");
    const posR = FIELD_POS_LIST.filter(k => (p.posRatings || {})[k] >= 45).map(k => ratingBarHtml(k, p.posRatings[k])).join("") || `<div class="sub-info">-</div>`;
    const pit = ratingBarHtml("구위", p.stuff) + ratingBarHtml("무브먼트", p.movement) + ratingBarHtml("제구", p.control) + ratingBarHtml("스태미나", p.stamina || 50) + ratingBarHtml("회복력", p.recovery || 50) + ratingBarHtml("견제", p.hold || 50);
    body = `<div class="pd-panels">
      ${pitcher ? pdPanel("투구", pit) + pdPanel("구종", pitchesHtml || `<div class="sub-info">-</div>`) : pdPanel("타격", bat) + pdPanel("주루", run)}
      ${pdPanel("수비", def)}
      ${pitcher ? "" : pdPanel("포지션별 수비", posR)}
      ${pdPanel("평가", other + ratingBarHtml("내구성", p.durability || 50))}
      ${team && team.id !== -1 ? pdPanel("성장 요인", growthFactorsHtml(p, team)) : ""}
    </div>`;
  } else if (pdTab === "CONTRACT") {
    body = contractTabHtml(p, team, personal, status);
  } else {
    body = `${pdPanel(pitcher ? "시즌별 기록" : "시즌별 공격 기록", statsTableHtml(seasonHistoryRows(p, team), pitcher))}${pitcher ? "" : pdPanel("시즌별 수비 기록", fieldingTableHtml(seasonHistoryRows(p, team)), "mt-10")}${pdPanel("최근 5경기", gameLogHtml(p, pitcher), "mt-10")}`;
  }
  return { header, body };
}

// 선수 상세 > 계약 탭: 계약 정보 · 잔여 연봉 · 옵션 · 로스터 상태 + 연봉 협상 바로가기
function contractTabHtml(p, team, personal, status) {
  const c = p.contract || {};
  const yrs = Math.max(1, c.years || 1);
  const endYear = state.seasonYear + yrs - 1;
  const kind = p.level === "육성" || p.isDevelopmental ? "육성선수 계약" : p.isForeign ? contractTypeLabel(foreignContractType(p)) : c.isFA ? "FA 계약" : yrs > 1 ? "다년 계약" : c.multi ? "다년 계약 (마지막 해)" : "1년 계약 (보류선수)";
  const remain = Array.from({ length: yrs }, (_, i) => [`${state.seasonYear + i} 시즌`, salaryText(p)]);
  if (c.optYears) for (let i = 0; i < c.optYears; i++) remain.push([`${endYear + i + 1} 시즌 <span class="sub-info">(연장 옵션)</span>`, salaryText(p)]);
  const totalLeft = (p.salaryWon || 0) * yrs;
  const clauses = [];
  (c.incentives || []).forEach(x => clauses.push([esc(incentiveTargetText(x)), `${negMoney(x.amountWon, p)} / 시즌`]));
  if (c.optYears) clauses.push(["연장 옵션", `+${c.optYears}년 (마지막 해 ${esc(contractConditionText(p))} 달성 시)`]);
  if (c.optOutAfter) clauses.push(["선수 옵트아웃", `${c.optOutAfter}년 후 FA 선언 가능`]);
  if (c.option && !clauses.length) clauses.push(["옵션", esc(c.option)]);
  if (c.incentiveWon) clauses.push(["인센티브", `${negMoney(c.incentiveWon, p)} / 시즌 (${esc(contractConditionText(p))})`]);
  if (c.memo) clauses.push(["메모", esc(c.memo)]);
  const svc = p.serviceDays || 0;
  const proYears = Math.max(1, state.seasonYear - (p.startYear || state.seasonYear) + 1);
  const tagTxt = p.tradeTag === "NFS" ? "트레이드 불가 (NFS)" : p.tradeTag === "OTB" ? "트레이드 블록 (OTB)" : "가능";
  const faLeft = Math.max(0, 145 * 8 - svc);
  const roster = pdKv([
    ["등록", `${p.level}${p.level === "1군" ? "" : ""}`],
    ["트레이드", team.isUser ? tradeTagPickerHtml(p, true) : tagTxt],
    ["서비스 타임", serviceTimeText(svc)],
    ["프로 경력", `${proYears}년차 (${p.startYear || "-"} 입단)`],
    ["FA 자격", p.isForeign ? "해당 없음 (외국인)" : faLeft === 0 ? "충족" : `약 ${Math.ceil(faLeft / 145)}시즌 남음 (${faLeft}일)`],
    ["연봉조정 신청", p.isForeign ? "해당 없음" : svc >= ARB_MIN_SERVICE ? "가능" : `등록 ${ARB_MIN_SERVICE}일 이상부터`]
  ]);
  const info = pdKv([
    ["계약 형태", kind],
    ...(p.isForeign ? [["외국인 구분", foreignContractType(p) === "AQ" ? `AQ · 아시아쿼터 (연 ${negMoney(FOREIGN_RULES.asiaMaxSalaryWon, p)} 상한)` : "FO · 외국인 선수 (팀당 3명)"]] : []),
    ["계약 만료", `${endYear} 시즌 후`],
    ["계약 시작", c.signedYear ? `${c.signedYear} 시즌` : "-"],
    ["계약금", c.bonus ? negMoney(c.bonus, p) : "없음"],
    ["현재 연봉", salaryText(p)],
    ["잔여 보장 연봉", `${salaryText(p, totalLeft)} (${yrs}년)`]
  ]);
  const act = contractActionInfo(p, team);
  const actHtml = team.isUser || team.id === -1
    ? `<div class="pd-contract-act"><div>${act.text}</div>${act.fn ? `<button class="btn-main" onclick="${act.fn}">${act.label}</button>` : ""}</div>`
    : `<div class="sub-info">다른 구단 소속 선수입니다.</div>`;
  return `<div class="pd-panels">
    ${pdPanel("계약 정보", info)}
    ${pdPanel("잔여 연봉", pdKv(remain))}
    ${pdPanel("옵션 조항", clauses.length ? pdKv(clauses) : `<div class="sub-info">없음</div>`)}
  </div>
  <div class="pd-panels mt-10">
    ${pdPanel("로스터 상태", roster)}
    ${pdPanel(team.id === -1 ? "계약 협상" : "연봉 협상", actHtml)}
  </div>`;
}
// 계약 탭의 [협상하기] 버튼이 어디로 연결될지
function contractActionInfo(p, team) {
  if (team.id === -1 && detailCtx.faView) {
    const { kind, idx } = detailCtx.faView;
    const e = faViewEntry(kind, idx) || {};
    if (kind === "ULSAN") {
      const block = ulsanMoveBlock(getUserTeam(), p);
      return { text: `${ulsanName()} 소속 · 이적료 ${formatWon(ulsanFeeWon(p))} · 올해 남은 이적 인원 ${ulsanMovesLeft()}/${ULSAN_MOVE_LIMIT}명${block ? ` · ${block}` : ""}`, label: "영입하기", fn: `signUlsanPlayer('${p.id}')` };
    }
    if (kind === "SANGMU") return { text: `상무 복무 중인 무소속 선수 · ${p.militaryEndYear || ""}.${p.militaryEndMonth || 6} 전역 후 자유계약 시장에 나와요.` };
    if (kind === "WAIVER") return { text: `웨이버 공시 중 · 남은 ${e.daysLeft ?? "-"}일. 클레임하면 현재 연봉을 그대로 넘겨받습니다.`, label: (e.claims || []).includes(getUserTeam().id) ? "클레임 취소" : "클레임", fn: `toggleWaiverClaim(${idx});closeDetailPage()` };
    const ask = kind === "FA" ? `희망 ${e.askBonusWon ? `계약금 ${formatEokMan(e.askBonusWon)} + ` : ""}연봉 ${formatEokMan(e.askWon)} × ${e.askYears || 1}년` : `희망 연봉 ${salaryText(p, e.askWon)}`;
    return { text: `${kind === "FA" ? "FA 시장" : "자유계약선수"} · ${ask}`, label: "협상하기", fn: `openNegotiation('${kind}', ${idx})` };
  }
  if (!team.isUser) return { text: "" };
  const talk = getSalaryTalk(p.id);
  if (talk && isSalActive(talk)) return { text: "올해 연봉 협상 대상입니다.", label: "연봉 협상하기", fn: `openSalaryTalk('${p.id}')` };
  relinkExtensionRequests();
  const ei = (state.extensionRequests || []).findIndex(r => r.player && r.player.id === p.id);
  if (ei >= 0) return { text: "선수가 먼저 재계약을 요청했습니다 (홈 디스카운트).", label: "재계약 협상하기", fn: `openNegotiation('EXT', ${ei})` };
  if (p.pendingContract) return { text: "이미 다음 시즌 계약에 합의했습니다." };
  if (isOffseason()) return { text: "연봉 협상 대상이 아니거나 이미 계약을 마쳤습니다." };
  if (isWalkYear(p)) return { text: "계약 마지막 해입니다. 시즌 중 다년 재계약을 제안할 수 있어요.", label: "다년 재계약 제안", fn: `startContractExtension('${p.id}')` };
  const c = p.contract || {};
  return { text: (c.years || 1) > 1 ? `계약이 ${state.seasonYear + (c.years || 1) - 1} 시즌까지 남아 있어 지금은 협상할 수 없습니다.` : "시즌이 끝나면 오프시즌 연봉 협상에서 다시 계약합니다." };
}
// 영입/이적 › 다년계약: 우리 구단에서 FA 자격까지 1년 남은 선수 · FA 계약 마지막 해 선수
const FA_SERVICE_DAYS = 145 * 8;
function multiYearCategory(p) {
  if (!p || p.isForeign || p.level === "군보류") return "";
  const c = p.contract || {};
  if ((c.years || 1) > 1) return "";
  if (c.isFA) return "FA_LAST";
  if (c.multi) return "MULTI_LAST";
  const d = p.serviceDays || 0;
  if (d >= FA_SERVICE_DAYS) return "FA_NOW";
  if (d >= FA_SERVICE_DAYS - 145) return "FA_1Y";
  return "";
}
let multiYearFilter = "ALL";
function setMultiYearFilter(k) { multiYearFilter = k; setHtml("multiYearBox", multiYearHtml()); }
function multiYearHtml() {
  const team = getUserTeam();
  const CAT = { FA_LAST: ["FA 계약 마지막 해", "is-asia"], FA_NOW: ["FA 자격 충족 · 1년 계약", "is-foreign"], FA_1Y: ["FA 자격 1년 전", "is-pre"], MULTI_LAST: ["다년 계약 마지막 해", "is-asia"] };
  const all = team.roster.map(p => ({ p, cat: multiYearCategory(p) })).filter(x => x.cat);
  const list = all.filter(x => multiYearFilter === "ALL" || x.cat === multiYearFilter)
    .sort((a, b) => getPlayerOvrMetrics(b.p).current2080 - getPlayerOvrMetrics(a.p).current2080);
  relinkExtensionRequests();
  const off = isOffseason();
  const rows = list.map(({ p, cat }) => {
    const m = getPlayerOvrMetrics(p);
    const c = p.contract || {};
    const d = p.serviceDays || 0;
    const fa = cat === "MULTI_LAST" ? (d >= FA_SERVICE_DAYS ? "FA 자격 충족" : `FA 자격까지 ${FA_SERVICE_DAYS - d}일`) : cat === "FA_LAST" ? "계약 끝나면 다시 FA" : d >= FA_SERVICE_DAYS ? "FA 자격 충족" : `FA 자격까지 ${FA_SERVICE_DAYS - d}일`;
    const ei = (state.extensionRequests || []).findIndex(r => r.player && r.player.id === p.id);
    const btn = p.pendingContract ? `<span class="sub-info">합의 완료</span>`
      : ei >= 0 ? `<button class="btn-main" onclick="openNegotiation('EXT', ${ei})">협상 계속</button>`
      : off ? `<span class="sub-info">시즌 중 제안</span>`
      : isWalkYear(p) ? `<button class="btn-main" onclick="startContractExtension('${p.id}')">다년 제안</button>`
      : `<span class="sub-info">${p.age > 36 ? "37세 이상" : "제안 불가"}</span>`;
    const [tag, tcls] = CAT[cat];
    return actRowHtml(`<div><b class="clickable-name${recallNameCls(p)}" role="button" tabindex="0" onclick="openPlayerDetailPage(${team.id}, ${team.roster.indexOf(p)}, 'market')">${esc(p.name)}</b> <span class="fa-tag ${tcls}">${tag}</span> <span class="sub-info">${esc(p.pos)} · ${p.age}세 · ${esc(p.level)}</span></div>
      <div class="trade-meta">현재 ${m.current2080} · 잠재 ${m.potential2080} · 연봉 ${salaryText(p)}${c.isFA ? " · FA 계약" : ""}</div>
      <div class="trade-meta">서비스 타임 ${Math.floor(d / 145)}년 ${d % 145}일 · ${fa}</div>`, btn);
  }).join("");
  const cnt = k => all.filter(x => x.cat === k).length;
  const chips = [["ALL", `전체 ${all.length}`], ["FA_LAST", `FA 계약 마지막 해 ${cnt("FA_LAST")}`], ["MULTI_LAST", `다년 계약 마지막 해 ${cnt("MULTI_LAST")}`], ["FA_1Y", `FA 1년 전 ${cnt("FA_1Y")}`], ["FA_NOW", `FA 자격 충족 ${cnt("FA_NOW")}`]]
    .map(([k, l]) => `<button class="${multiYearFilter === k ? "btn-sm" : "btn-sub"}" onclick="setMultiYearFilter('${k}')">${l}</button>`).join("");
  return `<div class="sub-info mb-8">이번 시즌이 끝나면 FA가 될 수 있는 우리 선수들이에요. 시즌 중에는 [다년 제안]으로 먼저 다년 재계약을 제안할 수 있어요 (오프시즌에는 연봉 협상에서 계약). 이름을 누르면 프로필을 볼 수 있어요.</div>
    <div class="filter-row mb-8">${chips}</div>
    ${rows || `<div class="sub-info">해당하는 선수가 없어요.</div>`}`;
}
// 구단이 먼저 다년 재계약을 제안 (홈 디스카운트 없음)
function startContractExtension(pid) {
  const team = getUserTeam();
  const p = team.roster.find(x => x.id === pid);
  if (!p || !isWalkYear(p)) return;
  if (!Array.isArray(state.extensionRequests)) state.extensionRequests = [];
  p.extAskedYear = state.seasonYear;
  const ask = extAskFor(p, team);
  state.extensionRequests.push({
    player: p, ...ask, source: "EXT", expiresDay: calDay() + EXT_REQUEST_DAYS, userInitiated: true,
    personality: 1.0, mood: 0, negLog: [{ who: "them", text: "구단에서 먼저 재계약 얘기를 꺼내 주셨네요. 조건을 들어보겠습니다." }]
  });
  saveToStorage();
  openNegotiation("EXT", state.extensionRequests.length - 1);
}

// 선수 상세: 기본은 정보 박스 + 시즌 성적, [에디터 ON]을 누르면 아래에 편집 화면이 펼쳐짐
let playerEditorOpen = false;
function togglePlayerEditor() {
  playerEditorOpen = !playerEditorOpen;
  renderPlayerDetailPage();
}
function warText(w) { const v = Math.round((w || 0) * 10) / 10; return (v === 0 ? 0 : v).toFixed(1); }
function ipText(outs) { outs = outs || 0; return `${Math.floor(outs / 3)}${outs % 3 ? "." + (outs % 3) : ""}`; }
function per9(v, outs) { return outs ? (v * 27 / outs).toFixed(2) : "-"; }
function rate3(v) { return v.toFixed(3).replace(/^0/, ""); }
/* ---------- 수비 기록 (야수) ----------
   경기마다 수비 위치·출전 이닝과 수비 능력(범위·포구·어깨)으로 자살·보살·실책·병살을 기록.
   포수는 도루 허용·저지도 함께. 키: fg 수비경기, fo 수비 아웃(이닝×3), po 자살, fa 보살, fe 실책, fdp 병살, sba 도루허용, csa 도루저지 */
const FIELD_RATES = { // 9이닝당 [자살, 보살, 실책, 병살]
  C: [7.2, 0.6, 0.05, 0.05], "1B": [8.3, 0.6, 0.05, 0.8], "2B": [2.0, 2.8, 0.09, 0.65], "3B": [0.7, 1.9, 0.12, 0.17],
  SS: [1.5, 2.8, 0.13, 0.6], LF: [1.8, 0.05, 0.03, 0.01], CF: [2.5, 0.06, 0.025, 0.01], RF: [1.9, 0.07, 0.03, 0.01]
};
function poissonDraw(mean) {
  if (!(mean > 0)) return 0;
  const L = Math.exp(-mean); let k = 0, q = 1;
  do { k++; q *= Math.random(); } while (q > L && k < 50);
  return k - 1;
}
function recordFielding(t, box, batters, oppStarter) {
  const list = []; // { p, pos, outs }
  const sideBox = box && box.sides && box.sides[t.id];
  if (sideBox) {
    const def = box.defMap && box.defMap[t.id];
    const lines = sideBox.batters || [];
    const subs = lines.filter(l => l.starter === false);
    lines.forEach(l => {
      const pos = (def && def.get && def.get(l.p.id)) || l.p.pos;
      list.push({ p: l.p, pos, outs: l.starter === false ? 9 : (subs.some(x => def && def.get && def.get(x.p.id) === pos) ? 18 : 27) });
    });
  } else {
    const order = (batters || []).slice(0, 9);
    if (!order.length) return;
    const tmp = { team: t, order };
    liveAssignDefense(tmp, oppStarter);
    order.forEach(p => list.push({ p, pos: tmp.def.get(p.id) || p.pos, outs: 27 }));
  }
  list.forEach(({ p, pos, outs }) => {
    if (isPitcherPos(p.pos) || pos === "DH" || !FIELD_RATES[pos]) return;
    const st = p.stats || (p.stats = createEmptyStats());
    const [mPo, mA, mE, mDp] = FIELD_RATES[pos];
    const f = outs / 27;
    const rng = 1 + ((p.range || 50) - 50) / 150, glove = p.glove || 50, arm = p.arm || 50;
    st.fg = (st.fg || 0) + 1;
    st.fo = (st.fo || 0) + outs;
    st.po = (st.po || 0) + poissonDraw(mPo * f * (pos === "C" || pos === "1B" ? 1 : rng));
    st.fa = (st.fa || 0) + poissonDraw(mA * f * rng * (1 + (arm - 50) / 200));
    st.fe = (st.fe || 0) + poissonDraw(mE * f * Math.max(0.25, 1 + (50 - glove) / 35));
    st.fdp = (st.fdp || 0) + poissonDraw(mDp * f);
    if (pos === "C") {
      const att = poissonDraw(0.8 * f);
      let cs = 0; const pc = Math.max(0.08, Math.min(0.5, 0.24 + (arm - 50) * 0.006 + ((p.catcherAbility || 50) - 50) * 0.003));
      for (let i = 0; i < att; i++) if (Math.random() < pc) cs++;
      st.sba = (st.sba || 0) + (att - cs); st.csa = (st.csa || 0) + cs;
    }
    (st.fpos = st.fpos || {})[pos] = (st.fpos[pos] || 0) + 1;
  });
}
function fieldingTableHtml(rows) {
  const head = ["구분", "소속팀", "리그", "주 포지션", "경기", "수비이닝", "자살", "보살", "실책", "병살", "수비율", "도루허용", "도루저지", "저지율"];
  const data = rows.filter(r => r.label === "통산" || (r.s && r.s.fg));
  if (data.length <= 1 && !(data[0] && data[0].s && data[0].s.fg)) return `<div class="sub-info">아직 수비 기록이 없습니다. (이번 업데이트 이후 경기부터 쌓여요)</div>`;
  const totPos = {};
  data.forEach(r => { if (r.label !== "통산" && r.s && r.s.fpos) Object.entries(r.s.fpos).forEach(([k, v]) => { totPos[k] = (totPos[k] || 0) + v; }); });
  const cells = r => {
    const s = r.label === "통산" ? { ...(r.s || {}), fpos: totPos } : (r.s || {});
    const ch = (s.po || 0) + (s.fa || 0) + (s.fe || 0);
    const fp = s.fpos ? Object.entries(s.fpos).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${posKorean({ pos: k })} ${v}`).slice(0, 2).join(", ") : "-";
    const att = (s.sba || 0) + (s.csa || 0);
    return [r.label, r.team, r.league, fp, s.fg || 0, ipText(s.fo || 0), s.po || 0, s.fa || 0, s.fe || 0, s.fdp || 0, ch ? rate3((s.po + s.fa) / ch) : "-", att ? s.sba || 0 : "-", att ? s.csa || 0 : "-", att ? `${Math.round((s.csa || 0) / att * 100)}%` : "-"];
  };
  return `<div class="table-wrap stats-wide"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${data.map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function statsTableHtml(rows, pitcher) {
  const head = pitcher
    ? ["구분", "소속팀", "리그", "승", "패", "세", "홀", "ERA", "경기(선발)", "이닝", "피안타", "자책", "피홈런", "볼넷", "삼진", "WHIP", "HR/9", "BB/9", "K/9", "WAR"]
    : ["구분", "소속팀", "리그", "경기", "타석", "타수", "안타", "홈런", "타점", "볼넷", "삼진", "도루", "타율", "출루율", "WAR"];
  const cells = r => {
    const s = { ...createEmptyStats(), ...(r.s || {}) };
    const o = s.ipOuts;
    const pa = s.ab + (s.bb || 0);
    return pitcher
      ? [r.label, r.team, r.league, s.w, s.l, s.sv, s.hld, per9(s.er, o), `${s.g}(${s.gs || 0})`, ipText(o), s.ha || 0, s.er, s.hra || 0, s.bba || 0, s.k, o ? ((s.ha + s.bba) * 3 / o).toFixed(2) : "-", per9(s.hra, o), per9(s.bba, o), per9(s.k, o), warText(s.war)]
      : [r.label, r.team, r.league, s.g, pa, s.ab, s.h, s.hr, s.rbi, s.bb || 0, s.so, s.sb || 0, s.ab ? rate3(s.h / s.ab) : "-", pa ? rate3((s.h + s.bb) / pa) : "-", warText(s.war)];
  };
  return `<div class="table-wrap stats-wide"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function openPlayerDetailPage(teamId, playerIdx, returnTab = "roster") {
  if (Number(teamId) !== -1) detailCtx.faView = null;
  playerEditorOpen = false;
  pdTab = "PROFILE";
  detailCtx.teamId = Number(teamId);
  detailCtx.playerIdx = Number(playerIdx);
  detailCtx.returnTab = returnTab;
  showView("player-detail");
  renderPlayerDetailPage();
}

function careerYearsText(startYearInputId, label, suffix) {
  const sy = parseInt(getVal(startYearInputId), 10) || (state.seasonYear - 1);
  const yrs = Math.max(1, (parseInt(state.seasonYear || 2026, 10) - sy) + 1);
  return `${label}: ${yrs}년차 (${sy}년 ${suffix} 기준)`;
}

function refreshPlayerCareerPreview() {
  setText("pBasicCareerPreview", careerYearsText("pBasicStartYear", "프로 경력", "입단"));
}

// 선수 심화 에디터 숫자 칸: [요소 id, 선수 속성, 최소, 최대]  → 화면 채우기·저장을 같은 목록으로 처리
const PLAYER_ADV_FIELDS = [
  ["pAdvAge", "age", 18, 46],
  ["pAdvServiceDays", "serviceDays", 0, 5000],
  ["pAdvPotential", "potential", 20, 99],
  ["pAdvDurability", "durability", 20, 99],
  ["pAdvStuff", "stuff", 20, 99],
  ["pAdvMovement", "movement", 20, 99],
  ["pAdvControl", "control", 20, 99],
  ["pAdvVelocity", "velocity", 135, 160],
  ["pAdvStamina", "stamina", 20, 99],
  ["pAdvRecovery", "recovery", 20, 99],
  ["pAdvGbfb", "gbfb", -50, 50],
  ["pAdvHold", "hold", 20, 99],
  ["pAdvContact", "contact", 20, 99],
  ["pAdvGap", "gap", 20, 99],
  ["pAdvPower", "power", 20, 99],
  ["pAdvEye", "eye", 20, 99],
  ["pAdvAvoidK", "avoidK", 20, 99],
  ["pAdvSpeed", "speed", 20, 99],
  ["pAdvSteal", "steal", 20, 99],
  ["pAdvBaserun", "baserun", 20, 99],
  ["pAdvRange", "range", 20, 99],
  ["pAdvGlove", "glove", 20, 99],
  ["pAdvArm", "arm", 20, 99],
  ["pAdvCatcherAbility", "catcherAbility", 20, 99]
];

function renderPlayerDetailPage() {
  const team = getTeamById(detailCtx.teamId);
  const idx = Math.max(0, Math.min(team.roster.length - 1, detailCtx.playerIdx));
  detailCtx.playerIdx = idx;
  const p = team.roster[idx];
  ensurePlayerShape(p, idx, team);

  const ovr = getPlayerOvrMetrics(p);
  const tradeValWon = getPlayerTradeValueWon(p);
  const awardsText = (p.awards && p.awards.length > 0) ? `🏆 수상: ${p.awards.join(", ")}` : "🏆 수상 이력 없음";
  const injText = p.injury ? ` · ${injuryStatusText(p.injury, p)}` : "";

  const btn = byId("playerDetailModeBadge");
  if (btn) btn.style.display = "none"; // 에디터는 탭으로 이동
  const basicBox = byId("playerBasicEditorBox");
  if (basicBox) basicBox.style.display = playerEditorOpen ? "block" : "none";

  applyPlayerPageTheme(team);
  const pdv = renderPlayerProfileHtml(p, team);
  setHtml("playerDetailSummary", pdv.header);
  setHtml("playerStatsBox", pdv.body);

  setVal("pBasicName", p.name);
  setVal("pBasicNickname", p.nickname || "");
  setVal("pBasicBirthDate", p.birthDate || "1998-01-01");
  setVal("pBasicNumber", jerseyInputVal(p));
  setVal("pBasicThrows", (p.throws === "L" ? "L" : "R") + (p.armSlot === "UNDER" ? "U" : ""));
  setVal("pBasicBats", ["L", "R", "S"].includes(p.bats) ? p.bats : "R");
  setVal("pBasicBirthRegion", p.birthRegion || (p.infoFromFile ? "" : "서울"));
  ensureBirthPlace(p); setVal("pBasicBirthPlace", p.birthPlace || (p.infoFromFile ? "" : "-"));
  fillSchoolSelect("p", p.highSchool || "");
  fillCollegeSelect("p", p.college || "");
  setVal("pBasicOrigin", p.nationality || "대한민국");
  setVal("pBasicHeight", p.heightCm || 182);
  setVal("pBasicWeight", p.weightKg || 85);
  setVal("pBasicPrefTask", normalizePrefTask(p));
  const ptf = byId("pBasicPrefTaskField");
  if (ptf) ptf.style.display = isPitcherPos(p.pos) ? "" : "none";
  setVal("pBasicStartYear", p.startYear || (state.seasonYear - 2));
  refreshPlayerCareerPreview();

  const advBox = byId("playerAdvancedEditorBox");
  if (advBox) advBox.style.display = playerEditorOpen && state.advancedEditorEnabled ? "block" : "none";
  if (state.advancedEditorEnabled) {
    setVal("pAdvNumber", p.number);
    setVal("pAdvPos", normalizePos(p.pos));
    setVal("pAdvSquad", p.level === "1군" ? "1군" : p.level === "IL" ? "IL" : p.level === "군보류" ? "군보류" : "2군");
    setHtml("pAdvTeam", optionsHtml([...state.teams.map(t => [String(t.id), t.name]), ["FA", "자유계약선수 (소속 없음)"]], String(team.id)));
    setVal("pAdvTeamVia", "트레이드");
    {
      const frNow = franchisePlayerOf(team);
      setVal("pAdvFranchise", p.franchiseBlock ? "BLOCK" : (String(team.franchisePlayerId) === String(p.id) && p.franchiseForce) || (frNow && frNow.id === p.id && String(team.franchisePlayerId) === String(p.id)) ? "SET" : "AUTO");
      setText("pAdvFranchiseHint", `지금 ${team.name} 프랜차이즈: ${frNow ? `${frNow.name}${frNow.id === p.id ? " (이 선수)" : ""}` : "없음"} · 이 선수 같은 팀 ${franchiseSeasons(p, team)}시즌${p.isForeign || p.asiaQuota ? " · 외국인은 대상 아님" : ""}`);
    }
    setVal("pAdvIlType", String(p.injury ? (injuryIl(p.injury, p) || injuryRec(p.injury)) : 10));
    setVal("pAdvInjDays", p.injury ? Math.max(0, p.injury.daysLeft || 0) : 10);
    setVal("pAdvInjName", p.injury ? injuryName(p.injury) : "");
    onAdvSquadChange();
    advSalarySet("p", p.salaryWon, isForeignPlayer(p));
    advContractSet(p);
    setVal("pAdvMilitary", p.military === "군필" || isMilExempt(p.military) ? "군필" : (p.military || "미필"));
    setVal("pAdvMilBranch", p.militaryBranch || "상무");
    setVal("pAdvMilEndYear", p.militaryEndYear || "");
    onMilitaryEditChange();
    setVal("pAdvThrows", p.throws);
    setVal("pAdvBats", p.bats);
    PLAYER_ADV_FIELDS.forEach(([id, key]) => setVal(id, p[key] ?? 0));
    setVal("pAdvCareerLog", careerLogToText(ensureCareerLog(p, team && team.id !== -1 ? team : null)));
    refreshServicePreview();
    PITCH_TYPES.forEach(k => setVal(`pAdvPitch_${k}`, p.pitches[k] || 0));
    FIELD_POS_LIST.forEach(pos => setVal(`pAdvPosRating_${pos}`, p.posRatings[pos] || 50));
  }
}

function savePlayerBasicEditor() {
  const team = getTeamById(detailCtx.teamId);
  const p = team.roster[detailCtx.playerIdx];
  if (!p) return;
  const rawNum = getVal("pBasicNumber");
  const hash = isHashJersey(rawNum);
  const reqNum = hash ? JERSEY_HASH : clampJerseyNumber(rawNum, isHashJersey(p.number) ? 1 : p.number);
  if (!hash && String(reqNum) !== String(p.number)) {
    if (ensureTeamRetiredNumbers(team, team.id).includes(reqNum)) { notify(`#${reqNum}은(는) 영구결번입니다.`); return; }
    const dupOwner = p.level === "군보류" ? null : teamNumberOwner(team, reqNum, p);
    if (dupOwner) { notify(`#${reqNum}은(는) 이미 ${numberOwnerText(team, dupOwner)}이(가) 사용 중입니다.`); return; }
  }
  p.number = reqNum;
  delete p.numberDup;
  const thr = getVal("pBasicThrows"), bat = getVal("pBasicBats");
  if (["L", "R", "LU", "RU"].includes(thr)) {
    if (thr[0] === "L" && RIGHT_THROW_ONLY_POS.includes(p.pos)) { notify(`${posKorean(p)}는 좌투로 설정할 수 없습니다.`); return; }
    p.throws = thr[0]; p.armSlot = thr.endsWith("U") ? "UNDER" : "OVER";
  }
  if (["L", "R", "S"].includes(bat)) p.bats = bat;
  const nameVal = getVal("pBasicName").trim();
  if (nameVal) p.name = nameVal;
  p.nickname = getVal("pBasicNickname").trim();
  p.birthDate = getVal("pBasicBirthDate") || p.birthDate;
  const region = getVal("pBasicBirthRegion", p.birthRegion);
  if (REGIONS.includes(region) || region === "-" || region === "") p.birthRegion = region;
  { const hsPick = pickedSchool("p"); if (hsPick === null) return; p.highSchool = hsPick; if (!hsPick) p.infoFromFile = true; const r2 = getVal("pBasicBirthRegion", p.birthRegion); if (REGIONS.includes(r2) || r2 === "-" || r2 === "") p.birthRegion = r2; }
  { const bp = getVal("pBasicBirthPlace", p.birthPlace); if (REGIONS.includes(bp) || bp === "-" || bp === "") p.birthPlace = bp; if (!bp || !region) p.infoFromFile = true; }
  if (p.highSchool && REGIONS.includes(p.birthRegion)) registerSchool(p.highSchool, p.birthRegion); // 고른 학교 지역이 우선
  { const col = pickedCollege("p"); if (col === undefined) return; p.college = col; }
  p.nationality = getVal("pBasicOrigin", p.nationality) || p.nationality;
  p.isForeign = p.nationality !== "대한민국";
  if (p.isForeign) p.military = "해당 없음";
  p.heightCm = clampInt(getVal("pBasicHeight"), 155, 220, p.heightCm);
  p.weightKg = clampInt(getVal("pBasicWeight"), 55, 145, p.weightKg);
  if (isPitcherPos(p.pos)) p.prefTask = getVal("pBasicPrefTask") || normalizePrefTask(p);
  p.startYear = clampInt(getVal("pBasicStartYear"), 1995, 2040, p.startYear);
  syncAgeFromBirth(p);
  fixCareerService(p, true); // 직접 고친 입단 연도는 그대로 두고 서비스 일수를 맞춤
  saveToStorage();
  renderAll();
  notify("선수 기본 정보가 저장되었습니다.");
}

function onMilitaryEditChange() {
  const serving = getVal("pAdvMilitary") === "복무중";
  ["pAdvMilBranch", "pAdvMilEndYear"].forEach(id => { const el = byId(id); if (el) el.style.display = serving ? "" : "none"; });
}
// 입단·이적 기록 ↔ 편집 칸: 한 줄에 "연도 | 내용 | 팀"
function careerLogToText(log) { return (log || []).map(e => `${e.y} | ${e.text}${e.team ? ` | ${e.team}` : ""}`).join("\n"); }
function parseCareerLogText(txt) {
  if (txt == null) return null;
  const out = [];
  String(txt).split(/\r?\n/).forEach(line => {
    const t = line.trim();
    if (!t) return;
    const parts = t.split(/\s*[|｜\t]\s*/).map(x => x.trim());
    const m = parts[0].match(/^(\d{4})/);
    if (!m) return;
    const text = parts.length > 1 ? parts[1] : parts[0].replace(/^\d{4}\s*년?\s*/, "");
    if (!text) return;
    out.push({ y: parseInt(m[1], 10), text: text.slice(0, 60), team: (parts[2] || "").slice(0, 24) });
  });
  return out.sort((a, b) => a.y - b.y);
}
// 서비스 타임: 145일 = 1년. 예) 167일 → "167일 / 1년 22일"
function serviceTimeText(days) {
  const d = Math.max(0, parseInt(days, 10) || 0);
  const y = Math.floor(d / 145), r = d % 145;
  return `${d}일 / ${y}년 ${r}일`;
}
function refreshServicePreview() {
  const d = clampInt(getVal("pAdvServiceDays"), 0, 5000, 0);
  setText("pAdvServicePreview", `${serviceTimeText(d)} · ${d >= 145 * 8 ? "FA 자격 충족" : `FA 자격까지 ${145 * 8 - d}일`} (145일 = 1년)`);
}
function savePlayerAdvancedEditor() {
  if (!state.advancedEditorEnabled) {
    notify("설정에서 심화 에디터를 먼저 켜 주세요.");
    return;
  }
  const team = getTeamById(detailCtx.teamId);
  const p = team.roster[detailCtx.playerIdx];
  if (!p) return;

  let targetLevel = getVal("pAdvSquad", p.level);
  // 군보류 선수이거나 복무중으로 바꾸는 경우 로스터 이동은 병역 설정이 처리
  if (p.level === "군보류" || getVal("pAdvMilitary", p.military) === "복무중") targetLevel = p.level;
  if (targetLevel !== p.level) {
    const moveCheck = validateRosterLevelMove(team, p, targetLevel, { allowRecallBypass: true });
    if (!moveCheck.ok) {
      notify(moveCheck.reason);
      return;
    }
  }

  // 등번호는 기본 정보 에디터에서만 바꿈 (심화 저장은 번호 검사로 막히지 않게: 엑셀로 겹친 번호가 들어와도 저장 가능)
  const reqNum = p.number;

  const nextPos = normalizePos(getVal("pAdvPos", p.pos));
  if (p.throws === "L" && RIGHT_THROW_ONLY_POS.includes(nextPos)) { notify("좌투 선수는 포수·2루수·3루수·유격수로 바꿀 수 없습니다."); return; }
  p.number = reqNum;
  p.pos = nextPos;
  if (!isPitcherPos(p.pos)) p.role = "";
  const wasIl = p.level === "IL", prevLevel = p.level;
  p.level = targetLevel;
  p.squad = targetLevel === "1군" ? "FIRST" : "SECOND";
  if (targetLevel === "IL") applyAdvIlEdit(p, wasIl, prevLevel);
  p.salaryWon = roundSalaryFor(p, advSalaryWon("p"));
  advContractApply(p);

  // 병역: 복무중이면 군보류(로스터 한도 제외), 복무가 끝나면 2군으로
  const milVal = getVal("pAdvMilitary", p.military);
  if (MILITARY_VALUES.includes(milVal)) {
    const wasServing = p.military === "복무중";
    const keepExempt = milVal === "군필" && isMilExempt(p.military); // '필'을 고르면 기존 면제 사유는 그대로 둠
    p.military = p.isForeign ? "해당 없음" : keepExempt ? p.military : (milVal === "해당 없음" ? (p.military === "해당 없음" ? "미필" : p.military) : milVal);
    if (p.military === "복무중") {
      p.militaryBranch = getVal("pAdvMilBranch", "상무") || "상무";
      const ey = parseInt(getVal("pAdvMilEndYear"), 10);
      p.militaryEndYear = Number.isNaN(ey) ? state.seasonYear + 1 : Math.max(state.seasonYear, ey);
      delete p.militaryEndMonth;
      p.level = "군보류"; p.squad = "MILITARY";
    } else {
      delete p.militaryEndYear;
      if (wasServing && p.level === "군보류") { p.level = "2군"; p.squad = "SECOND"; }
    }
  }

  const throwsVal = getVal("pAdvThrows");
  const batsVal = getVal("pAdvBats");
  if (["L", "R"].includes(throwsVal)) p.throws = throwsVal;
  if (["L", "R", "S"].includes(batsVal)) p.bats = batsVal;

  PLAYER_ADV_FIELDS.forEach(([id, key, min, max]) => { p[key] = clampInt(getVal(id), min, max, p[key]); });
  // 프랜차이즈 선수: 자동 / 지정 / 제외
  {
    const fv = getVal("pAdvFranchise", "AUTO");
    const isSet = String(team.franchisePlayerId) === String(p.id);
    if (fv === "SET") {
      if (p.isForeign || p.asiaQuota) notify("외국인·아시아쿼터 선수는 프랜차이즈 선수로 지정할 수 없어요.");
      else {
        team.roster.forEach(x => { if (x !== p) delete x.franchiseForce; });
        p.franchiseForce = true; delete p.franchiseBlock; team.franchisePlayerId = p.id;
      }
    } else if (fv === "BLOCK") {
      p.franchiseBlock = true; delete p.franchiseForce;
      if (isSet) team.franchisePlayerId = team.isUser ? null : null;
    } else {
      delete p.franchiseBlock; delete p.franchiseForce;
      if (isSet) team.franchisePlayerId = null;
    }
    team._frKey = null;
  }
  let careerWarn = "";
  {
    const raw = String(getVal("pAdvCareerLog") ?? "");
    const parsed = parseCareerLogText(raw);
    const lines = raw.split(/\r?\n/).filter(l => l.trim());
    if (parsed && (parsed.length || !lines.length)) p.careerLog = parsed;
    if (parsed && parsed.length < lines.length) careerWarn = `\n\n입단·이적 기록 중 ${lines.length - parsed.length}줄은 '연도 | 내용 | 팀' 형식이 아니라 저장하지 못했어요. (줄 맨 앞에 4자리 연도)`;
  }

  const nextPitches = createEmptyPitches();
  PITCH_TYPES.forEach(k => {
    const rawVal = parseInt(getVal(`pAdvPitch_${k}`, "0"), 10);
    nextPitches[k] = Number.isNaN(rawVal) || rawVal <= 0 ? 0 : Math.max(20, Math.min(99, rawVal));
  });
  p.pitches = nextPitches;

  const nextPosRatings = {};
  FIELD_POS_LIST.forEach(pos => {
    nextPosRatings[pos] = clampInt(getVal(`pAdvPosRating_${pos}`), 20, 99, p.posRatings[pos] || 50);
  });
  p.posRatings = nextPosRatings;

  p.eyeSpeed = Math.round((p.eye + p.speed) / 2);
  p.pitching = Math.round((p.stuff + p.movement + p.control) / 3);

  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
  ensureTeamBoardAndBudget(team);
  // 소속 팀 변경 (에디터 이적)
  const teamSel = getVal("pAdvTeam", String(team.id));
  if (teamSel && teamSel !== String(team.id)) {
    const moved = editorMovePlayer(team, p, teamSel, getVal("pAdvTeamVia", "트레이드"));
    saveToStorage();
    renderAll();
    if (moved && moved.to) { openPlayerDetailPage(moved.to.id, moved.to.roster.indexOf(p)); notify(`${p.name}을(를) ${moved.to.name}(으)로 옮겼습니다. (${p.level})`); }
    else if (moved) { closeDetailPage(); notify(`${p.name}을(를) 자유계약선수로 풀었습니다.`); }
    return;
  }
  saveToStorage();
  renderAll();
  notify("선수 심화 능력치/계약 정보가 저장되었습니다." + careerWarn);
}
// 라인업·로테이션·불펜 보직에서 빠진 선수 정리 (1·2군)
function scrubTeamPlayerRefs(team) {
  const ids = new Set(team.roster.map(x => x.id));
  const st = getSecondTeamForFirstTeam(team);
  [team, st].filter(Boolean).forEach(o => {
    ensureLineupSlots(o);
    ["RHP", "LHP"].forEach(k => o.lineups[k].forEach(sl => { if (sl.playerId && !ids.has(sl.playerId)) sl.playerId = ""; }));
    o.rotation = (o.rotation || []).map(id => (id && ids.has(id) ? id : null));
    if (o.closerId && !ids.has(o.closerId)) o.closerId = "";
    if (o.setupId && !ids.has(o.setupId)) o.setupId = "";
    if (o.rpRoles) Object.keys(o.rpRoles).forEach(id => { if (!ids.has(id)) delete o.rpRoles[id]; });
  });
  if (String(team.franchisePlayerId) !== "NONE" && team.franchisePlayerId && !ids.has(team.franchisePlayerId)) team.franchisePlayerId = null;
  team._frKey = null;
}
// 에디터에서 소속 팀 바꾸기: 계약·기록은 그대로, 등번호는 비면 유지 · 1군이 꽉 차면 2군
function editorMovePlayer(from, p, toKey, via) {
  ensureCareerLog(p, from);
  if (toKey === "FA") {
    if (via) addCareerEvent(p, "자유계약 공시 (에디터)", from);
    removePlayerFromTeam(from, p);
    scrubTeamPlayerRefs(from);
    if (p.level === "1군" || p.level === "IL") { p.level = "2군"; p.squad = "SECOND"; }
    toFreeAgent(p, p.salaryWon || MIN_SALARY_WON);
    return { to: null };
  }
  const to = getTeamById(Number(toKey));
  if (!to || to === from) return null;
  removePlayerFromTeam(from, p);
  scrubTeamPlayerRefs(from);
  if (!isHashJersey(p.number)) p.number = pickAvailableNumberForStaffOrPlayer(to, p.number || rand(1, 99), p.id);
  if (p.level === "1군" && to.roster.filter(x => x.level === "1군").length >= getActiveFirstSquadLimit()) { p.level = "2군"; p.squad = "SECOND"; }
  p.loyalty = rand(30, 50);
  p.unhappy = false; p.unhappyMeter = 0; p.unhappyWithTeamId = null;
  p.recentPitchLog3d = [];
  delete p.franchiseForce;
  if (via) addCareerEvent(p, via === "트레이드" ? `트레이드 (${from.name}에서 이적)` : via, to);
  to.roster.push(p);
  ensureTeamLineup(to);
  to.rating = calcTeamRating(to);
  ensureTeamBoardAndBudget(from); ensureTeamBoardAndBudget(to);
  return { to };
}

function openStaffDetailPage(teamId, staffIdx, isSecondTeam = false) {
  detailCtx.teamId = Number(teamId);
  staffTab = "PROFILE";
  detailCtx.staffIdx = Number(staffIdx);
  detailCtx.secondTeamIdx = isSecondTeam ? Number(teamId) : -1;
  showView("staff-detail");
  renderStaffDetailPage();
}

const SCOUTER_IDX = -2; // 상세 페이지에서 스카우터를 가리키는 값
function openScouterDetailPage(teamId, ret = "front") {
  detailCtx.staffReturn = ret;
  openStaffDetailPage(teamId, SCOUTER_IDX, false);
}
function getActiveStaffRecord() {
  const team = getTeamById(detailCtx.teamId);
  if (detailCtx.staffIdx === SCOUTER_IDX) return { ownerObj: team, staff: team && team.scouter, parentTeam: team, isScouter: true };
  if (detailCtx.secondTeamIdx >= 0) {
    const st = getSecondTeamForFirstTeam(team);
    return { ownerObj: st, staff: st && st.staffList ? st.staffList[detailCtx.staffIdx] : null, parentTeam: team };
  }
  return { ownerObj: team, staff: team.staffList ? team.staffList[detailCtx.staffIdx] : null, parentTeam: team };
}

function refreshStaffCareerPreview() {
  setText("sBasicCareerPreview", careerYearsText("sBasicStartYear", "지도자 경력", "시작"));
}

let staffTab = "PROFILE";
function setStaffTab(t) { staffTab = t; renderStaffDetailPage(); }
function coachRatingRow(label, v) {
  const [g, cls] = coachGrade(v);
  const pct = Math.max(4, Math.min(100, ((v - 20) / 60) * 100));
  return `<div class="rbar rbar-cg"><div class="rbar-label">${label}</div><div class="rbar-track"><div class="rbar-fill ${cls}" style="width:${pct}%"><span>${v}</span></div></div><div class="cg ${cls}">${g}</div></div>`;
}
function coachStrategy(s) {
  // 능력치 + 고유 시드로 만든 성향 (1~5)
  const r = ensureCoachRatings(s);
  let h = 0; String(s.id || s.name).split("").forEach(ch => { h = (h * 31 + ch.charCodeAt(0)) % 9973; });
  const seed = k => ((h * (k + 7)) % 5) - 2; // -2..2
  const lv = x => Math.max(1, Math.min(5, Math.round(x)));
  return [
    ["희생번트", "거의 안 함", "자주", lv(3 + seed(1) * 0.7 - (r.hit - 50) / 20)],
    ["도루 시도", "신중", "공격적", lv(3 + seed(2) * 0.7 + (r.field - 50) / 25)],
    ["히트앤런", "거의 안 함", "자주", lv(3 + seed(3) * 0.8)],
    ["대타 기용", "적게", "많이", lv(3 + seed(4) * 0.6 + (r.vets - 50) / 25)],
    ["선발 교체 타이밍", "길게 맡김", "빨리 교체", lv(3 + seed(5) * 0.7 + (r.recover - 50) / 25)],
    ["불펜 의존도", "낮음", "높음", lv(3 + seed(6) * 0.7 + (r.pitch - 50) / 25)],
    ["수비 시프트", "거의 안 함", "적극", lv(3 + seed(7) * 0.7 + (r.field - 50) / 20)],
    ["고의4구", "거의 안 함", "자주", lv(3 + seed(8) * 0.6)],
    ["유망주 기용", "검증된 선수", "유망주 우선", lv(3 + (r.rookies - r.vets) / 12 + seed(9) * 0.4)]
  ];
}
function renderStaffDetailPage() {
  const { staff, ownerObj, parentTeam, isScouter } = getActiveStaffRecord();
  if (!staff) { if (isScouter) closeDetailPage(); return; }
  const r = ensureCoachRatings(staff);
  const is2nd = ownerObj !== parentTeam;
  const teamLabel = is2nd ? `${parentTeam.name} 2군` : parentTeam.name;
  const age = staff.birthDate ? state.seasonYear - parseInt(staff.birthDate.slice(0, 4), 10) : "-";
  const occ = staffOccupation(staff.role);
  const fp = staff.formerPlayer;
  setText("staffDetailModeBadge", state.advancedEditorEnabled ? "기본 + 심화 에디터" : "기본 에디터");
  applyPlayerPageTheme(parentTeam, "view-staff-detail");
  setHtml("staffDetailSummary", `
    <div class="pd-hero">
      <div class="pd-hero-name">${isScouter ? "" : `<span class="pd-num">${numText(staff)}</span> `}${esc(staff.name)}${staff.nickname ? ` <span class="pd-nick">"${esc(staff.nickname)}"</span>` : ""}</div>
      ${parentTeam.isUser ? `<button class="btn-danger hero-fire" onclick="releaseUserCoach()">${isScouter ? "해임" : "해고"}</button>` : ""}
      <div class="pd-hero-sub">${personCodeHtml(staff)}${occ === staff.role ? esc(occ) : `${esc(occ)} · ${esc(staff.role)}`}${staff.interim ? " 대행" : ""}${subsOf(staff).length ? ` · 겸 ${esc(subsOf(staff).join("·"))}` : ""} | ${esc(teamLabel)} | ${age}세 | 지도자 ${staff.coachYears || 0}년차 | 연봉 ${formatWon(staff.salaryWon)}</div>
    </div>
    <div class="pd-tabs">${(isScouter ? [["PROFILE", "프로필"], ["SCOUT", "스카우팅"], ["HISTORY", "경력"], ["CONTRACT", "계약"], ["EDITOR", "에디터"]] : [["PROFILE", "프로필"], ["STRATEGY", "전략 성향"], ["HISTORY", "경력"], ...(staff.playerRecord ? [["PLAYREC", "현역 기록"]] : []), ["CONTRACT", "계약"], ["EDITOR", "에디터"]]).map(([k, l]) => `<button class="${staffTab === k ? "is-on" : ""}" onclick="setStaffTab('${k}')">${l}</button>`).join("")}</div>`);
  const wrap = byId("staffEditorWrap");
  if (wrap) {
    wrap.style.display = staffTab === "EDITOR" ? "block" : "none";
    // 에디터 탭: 기본 정보(위) → 능력치(아래)
    const pb = byId("staffProfileBox");
    if (pb && staffTab === "EDITOR" && wrap.nextElementSibling !== pb) pb.parentNode.insertBefore(wrap, pb);
  }
  const group = (title, keys) => pdPanel(title, keys.map(k => coachRatingRow(COACH_RATING_KEYS.find(x => x[0] === k)[1], r[k])).join(""));
  let body = "";
  if (isScouter && staffTab === "STRATEGY") staffTab = "SCOUT";
  if (!isScouter && staffTab === "SCOUT") staffTab = "PROFILE";
  if (staffTab === "SCOUT") {
    const sty = SCOUT_STYLES[ensureScoutStyle(staff)];
    const bonus = scoutBudgetBonus(parentTeam);
    body = `<div class="pd-panels">${pdPanel("스카우터 성향", pdKv([
      ["성향", `<span class="scout-style">${esc(staff.scoutStyle)}</span>`], ["특징", esc(sty.desc)],
      ["스카우트 비용", `${formatWon(parentTeam.scoutBudgetWon || 0)} (효과 +${bonus})`],
      ["선수 선호", esc(SCOUT_PREFS[scoutPrefOf(parentTeam)].label)], ["팀 스카우트 등급", String(parentTeam.scoutRating)]
    ]))}${pdPanel("분야별 최종 능력", pdKv(SCOUT_AREAS.map(([k, l]) => [`${l} 스카우팅`, `${r[k]} ${(sty.b[k] || 0) ? `${sty.b[k] > 0 ? "+" : ""}${sty.b[k]}` : ""}${bonus ? ` +${bonus}` : ""} → <b>${scoutEff(parentTeam, k)}</b>`])))}</div>`
      + (parentTeam.isUser ? `<button class="btn-sub mt-10" onclick="detailCtx.staffReturn=null;closeDetailPage();openSalaryTalksTab('SCOUT')">프런트 › 스카우터 화면으로</button>` : "");
  } else if (staffTab === "PROFILE") {
    const sc = occupationScores(r);
    const bestOcc = Object.entries(sc).sort((a, b) => b[1] - a[1])[0][0];
    const personal = pdKv([
      ["직종", `${esc(occ)} <span class="sub-info">(적성: ${esc(bestOcc)})</span>`],
      ["보직", esc(staff.role)],
      ...(subsOf(staff).length ? [["겸임", `${esc(subsOf(staff).join(", "))} (효과 ${Math.round(SUB_ROLE_EFF * 100)}%)`]] : []),
      ["소속", esc(teamLabel)],
      ["나이", `${age}세${staff.birthDate ? ` (${esc(staff.birthDate)})` : ""}`],
      ["출신", originText(staff)],
      ["출생지", birthPlaceText(staff)],
      ["국적", esc(staff.nationality || "대한민국")],
      ["선수 시절", fp ? `${esc(posKorean({ pos: fp.pos }))} · ${esc(fp.team)} · ${fp.seasons}시즌${fp.awards ? ` · 수상 ${fp.awards}회` : ""}` : "-"],
      ["선호 보직", esc(normalizeStaffPrefTask(staff))],
      ["리더십 / 지능", `${toScale20To80(staff.leadership || 60)} / ${toScale20To80(staff.intelligence || 60)}`]
    ]);
    const contract = pdKv([
      ["연봉", formatWon(staff.salaryWon)],
      ["계약", `잔여 ${staff.contractYears || 1}년 · 계약만료 ${state.seasonYear + (staff.contractYears || 1) - 1}`],
      ["자동 연장", staff.autoExtend === false ? "안 함" : "함"],
      ["종합 역량", toScale20To80(staff.skill)]
    ]);
    body = `<div class="pd-panels">${pdPanel("개인 정보", personal)}${pdPanel("계약 상태", contract)}</div>
      <div class="pd-panels mt-10">${COACH_RATING_GROUPS.map(([t, ks]) => group(t, ks)).join("")}</div>`;
  } else if (staffTab === "STRATEGY") {
    body = pdPanel("전략 성향", `<div class="coach-strat">${coachStrategy(staff).map(([k, lo, hi, v]) => `<div class="cs-row"><div class="cs-label">${k}</div><div class="cs-lo">${lo}</div><div class="cs-track">${[1, 2, 3, 4, 5].map(i => `<span class="${i === v ? "on" : ""}"></span>`).join("")}</div><div class="cs-hi">${hi}</div></div>`).join("")}</div>`);
  } else if (staffTab === "PLAYREC" && staff.playerRecord) {
    const pr = staff.playerRecord;
    const pit = isPitcherPos(pr.pos);
    body = pdPanel("선수 시절", pdKv([
      ["포지션", esc(posKorean({ pos: pr.pos }))], ["마지막 소속", esc(pr.team || "-")], ["통산", `${pr.seasons || 0}시즌`],
      ...((pr.awards || []).length ? [["수상", esc((pr.awards || []).map(a => typeof a === "string" ? a : `${a.year || ""} ${a.name || a.title || ""}`.trim()).join(", "))]] : [])
    ]))
      + pdPanel(pit ? "시즌별 기록 (현역)" : "시즌별 공격 기록 (현역)", (pr.rows || []).length ? statsTableHtml(pr.rows, pit) : `<div class="sub-info">남아 있는 기록이 없습니다.</div>`, "mt-10")
      + ((pr.careerLog || []).length ? pdPanel("입단·이적 기록", (pr.careerLog || []).map(x => `<div class="sub-info">${esc(typeof x === "string" ? x : [x.y || x.year, x.text, x.team].filter(Boolean).join(" | "))}</div>`).join(""), "mt-10") : "");
  } else if (staffTab === "HISTORY") {
    const hist = (staff.history || []).slice().reverse();
    body = pdPanel("지도자 경력", hist.length ? `<div class="table-wrap"><table class="staff-tbl"><thead><tr><th>연도</th><th>팀</th><th>직책</th><th>성적</th><th>순위</th></tr></thead><tbody>${hist.map(h => `<tr><td>${h.year}</td><td>${esc(h.team)}</td><td>${esc(h.role)}</td><td>${h.w != null ? `${h.w}승 ${h.l}패` : "-"}</td><td>${h.rank ? `${h.rank}위${h.champ ? " 🏆" : ""}` : "-"}</td></tr>`).join("")}</tbody></table></div>` : `<div class="sub-info">아직 기록된 시즌이 없습니다. 시즌이 끝날 때마다 쌓입니다.</div>`)
      + (fp ? pdPanel("선수 경력", pdKv([["포지션", esc(posKorean({ pos: fp.pos }))], ["마지막 소속", esc(fp.team)], ["시즌", `${fp.seasons}시즌`]]), "mt-10") : "");
  } else if (staffTab === "CONTRACT") {
    const mine = parentTeam.isUser;
    body = `<div class="pd-panels">${pdPanel("계약", pdKv([
      ["연봉", formatWon(staff.salaryWon)],
      ["잔여 기간", `${staff.contractYears || 1}년`],
      ["계약만료", `${state.seasonYear + (staff.contractYears || 1) - 1}`],
      ["시장 평가액", formatWon(Math.round(coachAskWon(staff) / 1000000) * 1000000)],
      ["자동 연장", staff.autoExtend === false ? "안 함 (만료되면 시장으로)" : "함"]
    ]))}${pdPanel("계약 관리", mine ? `<div class="coach-act">
      <button class="btn-main" onclick="extendUserCoach(1)">1년 연장</button>
      <button class="btn-main" onclick="extendUserCoach(2)">2년 연장</button>
      <button class="btn-sub" onclick="toggleCoachAutoExtend()">자동 연장 ${staff.autoExtend === false ? "켜기" : "끄기"}</button>
      <button class="btn-danger" onclick="releaseUserCoach()">해고</button></div>
      ${isScouter ? "" : subRoleSelectHtml(staff)}
      <div class="sub-info mt-10">계약이 끝나면 다른 구단으로 옮기거나 직종을 바꿀 수 있어요.</div>` : `<div class="sub-info">다른 구단 소속입니다. 계약이 끝나 코치 시장에 나오면 영입할 수 있어요.</div>`)}</div>`;
  } else {
    body = pdPanel("능력치 에디터", `<div class="coach-rate-edit">${COACH_RATING_KEYS.map(([k, l]) => `<div class="field"><label for="cr_${k}">${l}</label><input type="number" inputmode="numeric" id="cr_${k}" min="20" max="80" step="5" value="${r[k]}"></div>`).join("")}${isScouter ? `<div class="field"><label for="cr_scoutStyle">스카우터 성향</label><select id="cr_scoutStyle">${optionsHtml(Object.keys(SCOUT_STYLES).map(k => [k, k]), staff.scoutStyle)}</select></div>` : ""}</div><button class="btn-main mt-10" onclick="saveCoachRatingsEditor()">능력치 저장</button>`);
  }
  setHtml("staffProfileBox", body);
  setVal("sBasicName", staff.name);
  setVal("sBasicNumber", isScouter ? "" : jerseyInputVal(staff));
  { const ni = byId("sBasicNumber"); if (ni) { ni.disabled = !!isScouter; ni.placeholder = isScouter ? "스카우터는 등번호 없음" : ""; } }
  setVal("sBasicNickname", staff.nickname || "");
  setVal("sBasicBirthDate", staff.birthDate || "1978-01-01");
  setVal("sBasicBirthRegion", staff.birthRegion || (staff.infoFromFile ? "" : "서울"));
  ensureBirthPlace(staff); setVal("sBasicBirthPlace", staff.birthPlace || (staff.infoFromFile ? "" : "-"));
  fillSchoolSelect("s", staff.highSchool || "");
  fillCollegeSelect("s", staff.college || "");
  setVal("sBasicOrigin", staff.nationality || "대한민국");
  setVal("sBasicHeight", staff.heightCm || 180);
  setVal("sBasicWeight", staff.weightKg || 82);
  setVal("sBasicPrefTask", normalizeStaffPrefTask(staff));
  setVal("sBasicStartYear", staff.startYear || 2018);
  refreshStaffCareerPreview();

  const advBox = byId("staffAdvancedEditorBox");
  if (advBox) advBox.style.display = state.advancedEditorEnabled ? "block" : "none";
  if (state.advancedEditorEnabled) {
    setVal("sAdvRole", staff.role);
    const subsNow = subsOf(staff);
    ["sAdvSubRole", "sAdvSubRole2", "sAdvSubRole3"].forEach((id, k) => setVal(id, subsNow[k] || ""));
    syncAdvSubRoleLock();
    advSalarySet("s", staff.salaryWon, !!(staff.nationality && staff.nationality !== "대한민국"));
    setVal("sAdvYears", String(staff.contractYears || 1));
    setVal("sAdvAutoExtend", String(Boolean(staff.autoExtend)));
    setVal("sAdvSkill", staff.skill || 60);
  }
}

function saveCoachRatingsEditor() {
  const { staff } = getActiveStaffRecord();
  if (!staff) return;
  const r = ensureCoachRatings(staff);
  COACH_RATING_KEYS.forEach(([k]) => { r[k] = Math.round(clampInt(getVal(`cr_${k}`), 20, 80, r[k]) / 5) * 5; });
  const rec = getActiveStaffRecord();
  if (rec.isScouter) { const st = getVal("cr_scoutStyle", staff.scoutStyle); if (SCOUT_STYLES[st]) staff.scoutStyle = st; refreshScoutRating(rec.parentTeam); }
  saveToStorage();
  renderStaffDetailPage();
  notify("코치 능력치가 저장되었습니다.");
}

function saveStaffBasicEditor() {
  const { staff, parentTeam, isScouter } = getActiveStaffRecord();
  if (!staff) return;
  const rawNum = getVal("sBasicNumber");
  const hash = !isScouter && isHashJersey(rawNum);
  const reqNum = isScouter ? null : hash ? JERSEY_HASH : clampJerseyNumber(rawNum, isHashJersey(staff.number) ? 80 : staff.number);
  if (!isScouter && !hash && String(reqNum) !== String(staff.number)) {
    if (ensureTeamRetiredNumbers(parentTeam, parentTeam.id).includes(reqNum)) { notify(`#${reqNum}은(는) 영구결번입니다.`); return; }
    const dup = teamNumberOwner(parentTeam, reqNum, staff);
    if (dup) { notify(`#${reqNum}은(는) 이미 ${numberOwnerText(parentTeam, dup)}이(가) 사용 중입니다.`); return; }
  }
  staff.number = reqNum;
  delete staff.numberDup;
  const nameVal = getVal("sBasicName").trim();
  if (nameVal) staff.name = nameVal;
  staff.nickname = getVal("sBasicNickname").trim();
  staff.birthDate = getVal("sBasicBirthDate") || staff.birthDate;
  const region = getVal("sBasicBirthRegion", staff.birthRegion);
  if (REGIONS.includes(region) || region === "-" || region === "") staff.birthRegion = region;
  { const hsPick = pickedSchool("s"); if (hsPick === null) return; staff.highSchool = hsPick; if (!hsPick) staff.infoFromFile = true; const r2 = getVal("sBasicBirthRegion", staff.birthRegion); if (REGIONS.includes(r2) || r2 === "-" || r2 === "") staff.birthRegion = r2; }
  { const bp = getVal("sBasicBirthPlace", staff.birthPlace); if (REGIONS.includes(bp) || bp === "-" || bp === "") staff.birthPlace = bp; if (!bp || !region) staff.infoFromFile = true; }
  if (staff.highSchool && REGIONS.includes(staff.birthRegion)) registerSchool(staff.highSchool, staff.birthRegion);
  { const col = pickedCollege("s"); if (col === undefined) return; staff.college = col; }
  staff.nationality = getVal("sBasicOrigin", staff.nationality) || staff.nationality;
  staff.heightCm = clampInt(getVal("sBasicHeight"), 155, 220, staff.heightCm);
  staff.weightKg = clampInt(getVal("sBasicWeight"), 55, 150, staff.weightKg);
  { const pt = getVal("sBasicPrefTask"); if (STAFF_PREF_TASKS.includes(pt)) staff.prefTask = pt; }
  staff.startYear = clampInt(getVal("sBasicStartYear"), 1985, 2040, staff.startYear);
  saveToStorage();
  renderStaffDetailPage();
  notify("코칭스태프 기본 정보가 저장되었습니다.");
}

function saveStaffAdvancedEditor() {
  if (!state.advancedEditorEnabled) {
    notify("설정에서 심화 에디터를 먼저 켜 주세요.");
    return;
  }
  const { staff, ownerObj, parentTeam, isScouter } = getActiveStaffRecord();
  if (!staff) return;
  if (isScouter) {
    staff.salaryWon = Math.round(advSalaryWon("s") / 1000000) * 1000000;
    staff.contractYears = clampInt(getVal("sAdvYears"), 1, 5, 1);
    staff.autoExtend = getVal("sAdvAutoExtend") === "true";
    staff.skill = clampInt(getVal("sAdvSkill"), 20, 99, 60);
    saveToStorage(); renderStaffDetailPage(); notify("스카우터 심화 정보가 저장되었습니다."); return;
  }
  const prevRole = staff.role;
  const nextRole = getVal("sAdvRole", staff.role);
  if (nextRole === INSTRUCTOR_ROLE && prevRole !== INSTRUCTOR_ROLE) {
    if (!ownerObj || ownerObj === parentTeam) { notify("인스트럭터는 2군에만 둘 수 있습니다."); return; }
    if ((ownerObj.staffList || []).some(s => s !== staff && s.role === INSTRUCTOR_ROLE)) { notify("인스트럭터는 팀당 1명까지입니다."); return; }
  }
  // 감독은 팀당 1명: 다른 감독이 있으면 그 사람을 수석코치로 이동
  if (nextRole === "감독" && prevRole !== "감독" && ownerObj && Array.isArray(ownerObj.staffList)) {
    ownerObj.staffList.forEach(s => { if (s !== staff && s.role === "감독") s.role = "수석코치"; });
  }
  staff.role = nextRole;
  const prevSubs = subsOf(staff);
  const pickedSubs = ["sAdvSubRole", "sAdvSubRole2", "sAdvSubRole3"].map(id => getVal(id, "")).filter(r => SUB_ROLE_OPTIONS.includes(r));
  setSubs(staff, nextRole === "감독" || nextRole === GM_ROLE ? [] : pickedSubs);
  if (ownerObj) {
    dismissCoachesCoveredBySub(ownerObj, parentTeam, staff, ownerObj !== parentTeam);
    prevSubs.filter(r => !subsOf(staff).includes(r)).forEach(r => markRoleVacantIfUncovered(ownerObj, parentTeam, r));
  }
  staff.salaryWon = Math.round(advSalaryWon("s") / 1000000) * 1000000;
  staff.contractYears = clampInt(getVal("sAdvYears"), 1, 5, 1);
  staff.autoExtend = getVal("sAdvAutoExtend") === "true";
  staff.skill = clampInt(getVal("sAdvSkill"), 20, 99, 60);

  if (prevRole !== "감독" && nextRole === "감독") {
    pushLeagueNews("감독 경질/선임", {
      팀: parentTeam.name,
      선수: staff.name,
      금액: formatWon(staff.salaryWon),
      출신지역: staff.birthRegion || "",
      출신고: staff.highSchool || "",
      출신대: staff.college || "없음"
    });
  }
  saveToStorage();
  renderStaffDetailPage();
  notify("코칭스태프 심화 정보가 저장되었습니다.");
}

// 코치 시장: 계약이 끝난 코치는 재계약하거나 시장(state.coachFA)으로 나감. AI 구단은 다음 날 공석을 시장에서 채움
const COACH_HISTORY_MAX = 30;
function coachAskWon(s) { if (isSalaryRuleStaff(s)) return coachSalaryWon(s); return Math.max(40000000, Math.round(s.salaryWon * (1 + ((s.skill || 55) - 55) * 0.006) * (0.95 + Math.random() * 0.15) / 1000000) * 1000000); }
// 겸임 보직과 같은 보직의 전담 코치가 남아 있으면 해고 (남은 계약 연봉 지급)
function subRoleConflicts(ownerObj, staff) {
  const subs = subsOf(staff);
  if (!subs.length) return [];
  return (ownerObj.staffList || []).filter(x => x !== staff && subs.includes(x.role) && x.role !== "감독" && x.role !== GM_ROLE);
}
function dismissCoachesCoveredBySub(ownerObj, parentTeam, staff, is2nd) {
  const victims = subRoleConflicts(ownerObj, staff);
  if (!victims.length || typeof state === "undefined" || !state) return [];
  const label = parentTeam ? (is2nd ? `${parentTeam.name} 2군` : parentTeam.name) : "";
  victims.forEach(v => {
    const pay = (v.salaryWon || 0) * Math.max(1, v.contractYears || 1);
    if (parentTeam) parentTeam.releasePaidWon = (parentTeam.releasePaidWon || 0) + pay;
    const role = v.role;
    releaseCoachToMarket(ownerObj, v, label, "해고");
    if (parentTeam) pushLeagueNews("코치", { 팀: label, 선수: `${role} ${v.name} 해고 (${staff.role} ${staff.name} 겸임)`, 금액: formatWon(pay) });
  });
  ownerObj.vacantRoles = (ownerObj.vacantRoles || []).filter(r => !subsOf(staff).includes(r));
  if (parentTeam && typeof ensureTeamBoardAndBudget === "function") ensureTeamBoardAndBudget(parentTeam);
  return victims;
}
function resolveSubRoleConflicts(ownerObj, parentTeam, is2nd) {
  [...(ownerObj.staffList || [])].forEach(s => { if (subsOf(s).length && ownerObj.staffList.includes(s)) dismissCoachesCoveredBySub(ownerObj, parentTeam, s, is2nd); });
}
// 겸임이 풀린 보직은 유저 구단이면 공석으로 (AI는 자동 충원)
function markRoleVacantIfUncovered(ownerObj, parentTeam, role) {
  if (!role || !parentTeam || !parentTeam.isUser) return;
  if ((ownerObj.staffList || []).some(x => hasRoleOrSub(x, role))) return;
  ownerObj.vacantRoles = [...new Set([...(ownerObj.vacantRoles || []), role])];
}
function releaseCoachToMarket(ownerObj, s, fromName, reason = "계약 만료") {
  pendingStaffLeaveReasons[`${s.name}|${s.role}`] = reason;
  ownerObj.staffList = (ownerObj.staffList || []).filter(x => x !== s);
  s.prevRole = s.role;
  s.interim = false;
  s.role = chooseCareerRole(s);
  if (!Array.isArray(state.coachFA)) state.coachFA = [];
  setSubs(s, []);
  state.coachFA.push({ staff: s, askWon: coachAskWon(s), fromTeam: fromName, since: state.seasonYear, reason });
}
function handleStaffSeasonEnd(ownerObj, parentTeam, is2nd) {
  const isUser = parentTeam && parentTeam.isUser;
  const label = is2nd ? `${parentTeam.name} 2군` : parentTeam.name;
  [...(ownerObj.staffList || [])].forEach(s => {
    s.coachYears = (s.coachYears || 0) + 1;
    const arch = (state.seasonArchives || []).slice(-1)[0];
    const rec = !is2nd && arch ? (arch.standings || []).find(x => x.name === parentTeam.name) : null;
    s.history = [...(s.history || []), { year: state.seasonYear - 1, team: label, role: s.role, w: rec ? rec.w : null, l: rec ? rec.l : null, rank: rec ? rec.rank : null, champ: !!(rec && arch.champion === parentTeam.name) }].slice(-COACH_HISTORY_MAX);
    if ((s.contractYears || 1) > 1) { s.contractYears -= 1; return; }
    // 계약 만료
    const testMarket = (s.skill || 55) >= 65 && Math.random() < 0.25; // 실력 좋은 코치는 시장에 나가 보기도 함
    const keep = isUser ? (s.autoExtend !== false && !testMarket) : Math.random() < 0.6;
    if (keep) {
      s.contractYears = isUser ? 1 : rand(1, 3);
      if (isSalaryRuleStaff(s)) applyCoachSalary(s); else s.salaryWon = Math.round(s.salaryWon * (1 + ((s.skill || 55) - 55) * 0.004) / 1000000) * 1000000;
      return;
    }
    releaseCoachToMarket(ownerObj, s, label);
    if (isUser) {
      if (!is2nd) parentTeam.vacantRoles = [...new Set([...(parentTeam.vacantRoles || []), s.role])];
      else ownerObj.vacantRoles = [...new Set([...(ownerObj.vacantRoles || []), s.role])];
      pushLeagueNews("코치", { 팀: label, 선수: `${s.role} ${s.name} 계약 만료 · ${testMarket ? "시장에 나가기로 함" : "재계약 안 함"}`, 금액: "" });
    }
  });
  state.coachMarketPending = true;
}
// AI 구단: 공석을 시장 코치로 채우고, 같은 보직에 훨씬 나은 코치가 있으면 교체
function processCoachMarketFill() {
  if (!Array.isArray(state.coachFA)) state.coachFA = [];
  const pool = state.coachFA;
  const takeBest = (role, minSkill = 0) => {
    const cands = pool.filter(x => (x.staff.role === role || Math.random() < 0.3) && (x.staff.skill || 0) >= minSkill).sort((a, b) => (b.staff.skill || 0) - (a.staff.skill || 0));
    const pick = cands[0];
    if (!pick) return null;
    pool.splice(pool.indexOf(pick), 1);
    return pick;
  };
  const sign = (ownerObj, parentTeam, role, x, label) => {
    const s = x.staff;
    s.role = role; s.salaryWon = x.askWon; s.contractYears = rand(1, 3); s.autoExtend = true;
    ownerObj.staffList.forEach(o => { if (subsOf(o).includes(role)) setSubs(o, subsOf(o).filter(r => r !== role)); });
    ownerObj.staffList.push(s);
    s.number = pickStaffNumber(parentTeam, s.number || 80, s.id);
    pushLeagueNews("코치", { 팀: label, 선수: `${role} ${s.name} 영입 (전 ${x.fromTeam || "무소속"})`, 금액: formatWon(s.salaryWon) });
  };
  state.teams.forEach(t => {
    if (t.isUser) return;
    const st = getSecondTeamForFirstTeam(t);
    [[t, [GM_ROLE, ...FIRST_CORE_ROLES], t.name], [st, SECOND_AI_ROLES, st ? `${t.name} 2군` : ""]].forEach(([obj, roles, label]) => {
      if (!obj) return;
      if (!Array.isArray(obj.staffList)) obj.staffList = [];
      roles.forEach(role => {
        const cur = obj.staffList.find(s => s.role === role);
        if (!cur) {
          if (obj === st ? secondCapBlockReason(st) : firstCapBlockReason(t, role)) return;
          const x = takeBest(role);
          if (x) sign(obj, t, role, x, label);
        } else if (Math.random() < 0.15) {
          const better = pool.filter(x => x.staff.role === role && (x.staff.skill || 0) >= (cur.skill || 0) + 8).sort((a, b) => b.staff.skill - a.staff.skill)[0];
          if (better) { pool.splice(pool.indexOf(better), 1); releaseCoachToMarket(obj, cur, label, "교체"); sign(obj, t, role, better, label); }
        }
      });
    });
    ensureTeamStaff(t);
    if (st) ensureSecondTeamStaff(st, t);
    fixTeamNumberConflicts(t);
  });
  // 2시즌 넘게 팀을 못 찾은 코치는 은퇴, 시장은 최대 40명
  state.coachFA = pool.filter(x => state.seasonYear - (x.since || state.seasonYear) <= 2).sort((a, b) => b.staff.skill - a.staff.skill).slice(0, 40);
  while (state.coachFA.length < 12) {
    const dummy = { id: -1, roster: [], staffList: [], retiredNumbers: [], homeRegion: "서울" };
    const role = ALL_STAFF_ROLES[rand(1, ALL_STAFF_ROLES.length - 1)];
    const s = createCoachRecord(role, new Set(), dummy, rand(0, 99));
    ensureCoachRatings(s);
    state.coachFA.push({ staff: s, askWon: coachAskWon(s), fromTeam: "신임 지도자", since: state.seasonYear });
  }
}
// 유저: 시장 코치 영입 (같은 보직 기존 코치는 시장으로, 남은 계약 1년치 연봉 지급)
function hireCoachFromMarket(faIdx) {
  const x = (state.coachFA || [])[faIdx];
  if (!x) return;
  const team = getUserTeam();
  const sel = byId(`coachHireRole_${faIdx}`);
  const yrs = parseInt((byId(`coachHireYears_${faIdx}`) || {}).value || "2", 10);
  const [lvl, role] = String(sel ? sel.value : `1|${x.staff.role}`).split("|");
  const is2nd = lvl === "2";
  const obj = is2nd ? getSecondTeamForFirstTeam(team) : team;
  if (!obj) return;
  if (!Array.isArray(obj.staffList)) obj.staffList = [];
  const cur = obj.staffList.find(s => s.role === role);
  const capMsg = is2nd ? secondCapBlockReason(obj, cur) : firstCapBlockReason(team, role, cur);
  if (capMsg) { notify(capMsg + "\n기존 코치를 정리하거나 같은 보직 교체로 영입하세요."); return; }
  const msg = `${x.staff.name}을(를) ${is2nd ? "2군 " : ""}${role}(으)로 ${yrs}년 · 연 ${formatWon(x.askWon)}에 영입할까요?${cur ? `\n기존 ${role} ${cur.name}은(는) 시장으로 나가고 1년치 연봉 ${formatWon(cur.salaryWon)}을 지급합니다.` : ""}`;
  if (!confirm(msg)) return;
  if (cur && cur.interim && role === "감독") {
    // 감독 대행은 원래 자리(수석코치)로 복귀
    cur.role = "수석코치"; cur.interim = false;
    obj.vacantRoles = (obj.vacantRoles || []).filter(r => r !== "수석코치");
  } else if (cur) {
    team.releasePaidWon = (team.releasePaidWon || 0) + (cur.salaryWon || 0);
    releaseCoachToMarket(obj, cur, is2nd ? `${team.name} 2군` : team.name, "교체");
  }
  state.coachFA = state.coachFA.filter(y => y !== x);
  const s = x.staff;
  s.role = role; s.salaryWon = x.askWon; s.contractYears = Math.max(1, Math.min(3, yrs)); s.autoExtend = true;
  obj.staffList.forEach(o => { if (subsOf(o).includes(role)) setSubs(o, subsOf(o).filter(r => r !== role)); });
  obj.staffList.push(s);
  s.number = pickStaffNumber(team, s.number || 80, s.id);
  obj.vacantRoles = (obj.vacantRoles || []).filter(r => r !== role);
  ensureTeamBoardAndBudget(team);
  pushLeagueNews("코치", { 팀: is2nd ? `${team.name} 2군` : team.name, 선수: `${role} ${s.name} 영입 (전 ${x.fromTeam || "무소속"})`, 금액: `${yrs}년 · 연 ${formatWon(s.salaryWon)}` });
  saveToStorage();
  renderAll();
  notify(`${s.name} ${role} 영입 완료`);
}
// 유저: 코치 방출 (남은 계약 연봉 전액 지급)
function releaseUserCoach(stayOnPage = false) {
  const { staff, ownerObj, parentTeam, isScouter } = getActiveStaffRecord();
  if (!staff || !parentTeam.isUser) return;
  if (isScouter) { const before = parentTeam.scouter; dismissScouter(); if (parentTeam.scouter !== before && !stayOnPage) { detailCtx.staffReturn = "front"; closeDetailPage(); } return parentTeam.scouter !== before; }
  const pay = (staff.salaryWon || 0) * Math.max(1, staff.contractYears || 1);
  const role = staff.role;
  const deputy = role === "감독" ? (ownerObj.staffList || []).find(s => s !== staff && s.role === "수석코치") : null;
  if (!confirm(`${role} ${staff.name}을(를) 해고할까요?\n남은 계약 ${staff.contractYears || 1}년치 연봉 ${formatWon(pay)}을 지급합니다.${role === "감독" ? (deputy ? `\n수석코치 ${deputy.name}이(가) 감독 대행을 맡고, 수석코치 자리는 공석이 됩니다.` : "\n감독 자리는 공석이 됩니다.") : "\n이 보직은 공석이 됩니다."}`)) return;
  parentTeam.releasePaidWon = (parentTeam.releasePaidWon || 0) + pay;
  const is2nd = ownerObj !== parentTeam;
  const firedSubs = subsOf(staff);
  releaseCoachToMarket(ownerObj, staff, is2nd ? `${parentTeam.name} 2군` : parentTeam.name, "해고");
  firedSubs.forEach(r => markRoleVacantIfUncovered(ownerObj, parentTeam, r));
  if (deputy) {
    const depSubs = subsOf(deputy);
    deputy.role = "감독"; deputy.interim = true; setSubs(deputy, []); // 감독은 겸임 불가
    depSubs.forEach(r => markRoleVacantIfUncovered(ownerObj, parentTeam, r));
    ownerObj.vacantRoles = [...new Set([...(ownerObj.vacantRoles || []), "수석코치"])];
  } else {
    ownerObj.vacantRoles = [...new Set([...(ownerObj.vacantRoles || []), role])];
  }
  ensureTeamBoardAndBudget(parentTeam);
  pushLeagueNews("코치", { 팀: parentTeam.name, 선수: `${role} ${staff.name} 해고${deputy ? ` · ${deputy.name} 감독 대행` : ""}`, 금액: formatWon(pay) });
  saveToStorage();
  if (!stayOnPage) closeDetailPage();
  return true;
}
// 유저: 코치 연장 계약 (+1~2년, 연봉은 역량에 따라 조정)
function fireStaffFromFront(teamId, idx, is2nd) {
  const prev = { ...detailCtx };
  detailCtx.teamId = teamId; detailCtx.staffIdx = idx; detailCtx.secondTeamIdx = is2nd ? teamId : -1;
  const done = releaseUserCoach(true);
  Object.assign(detailCtx, prev);
  if (done) renderAll();
}
function extendUserCoach(years) {
  const { staff, parentTeam } = getActiveStaffRecord();
  if (!staff || !parentTeam.isUser) return;
  const newSal = Math.round(coachAskWon(staff) / 1000000) * 1000000;
  if (!confirm(`${staff.name}과(와) ${years}년 연장할까요? (연봉 ${formatWon(staff.salaryWon)} → ${formatWon(newSal)})`)) return;
  staff.contractYears = (staff.contractYears || 1) + years;
  staff.salaryWon = newSal;
  saveToStorage();
  renderStaffDetailPage();
}
// 심화 에디터: 보직이 감독·단장이면 겸임 칸을 잠금
function syncAdvSubRoleLock() {
  const r = getVal("sAdvRole");
  const lock = r === "감독" || r === "단장";
  ["sAdvSubRole", "sAdvSubRole2", "sAdvSubRole3"].forEach(id => {
    const el = byId(id);
    if (!el) return;
    el.disabled = lock;
    if (lock) el.value = "";
    el.title = lock ? "감독·단장은 겸임할 수 없어요" : "";
  });
}
function subRoleSelectHtml(staff) {
  if (staff.role === "감독" || staff.role === GM_ROLE) return `<div class="sub-info mt-10">감독·단장은 겸임할 수 없어요.</div>`;
  const opts = SUB_ROLE_OPTIONS.filter(r => r !== staff.role);
  const subs = subsOf(staff);
  const sel = k => `<select id="${k ? `coachSubRoleSel${k + 1}` : "coachSubRoleSel"}" aria-label="겸임 보직 ${k + 1}" onchange="setCoachSubRole(this.value, ${k})"><option value="">없음</option>${opts.filter(r => r === subs[k] || !subs.includes(r)).map(r => `<option value="${r}" ${subs[k] === r ? "selected" : ""}>${r}</option>`).join("")}</select>`;
  return `<div class="field mt-10"><label for="coachSubRoleSel">겸임 보직 <span class="sub-info">(최대 ${SUB_ROLE_MAX}개 · 효과 ${Math.round(SUB_ROLE_EFF * 100)}% · 연봉 변동 없음)</span></label>
    <div class="sub-role-sels">${Array.from({ length: Math.min(SUB_ROLE_MAX, subs.length + 1) }, (_, k) => sel(k)).join("")}</div></div>`;
}
function setCoachSubRole(role, slot = 0) {
  const { staff, parentTeam } = getActiveStaffRecord();
  if (!staff || !parentTeam.isUser) return;
  if (staff.role === "감독" || staff.role === GM_ROLE) return;
  const { ownerObj } = getActiveStaffRecord();
  const is2nd = ownerObj !== parentTeam;
  const prevSubs = subsOf(staff);
  const next = role && role !== staff.role && SUB_ROLE_OPTIONS.includes(role) ? role : "";
  if (next) {
    const victims = (ownerObj.staffList || []).filter(x => x !== staff && x.role === next && x.role !== "감독");
    if (victims.length) {
      const pay = victims.reduce((a, v) => a + (v.salaryWon || 0) * Math.max(1, v.contractYears || 1), 0);
      if (!confirm(`${staff.name}이(가) ${next}을(를) 겸임하면 기존 ${next} ${victims.map(v => v.name).join(", ")}은(는) 해고됩니다.\n남은 계약 연봉 ${formatWon(pay)}을 지급합니다. 진행할까요?`)) { renderStaffDetailPage(); return; }
    }
  }
  const nextSubs = [...prevSubs];
  if (next) nextSubs[slot] = next; else nextSubs.splice(slot, 1);
  setSubs(staff, nextSubs);
  dismissCoachesCoveredBySub(ownerObj, parentTeam, staff, is2nd);
  prevSubs.filter(r => !subsOf(staff).includes(r)).forEach(r => markRoleVacantIfUncovered(ownerObj, parentTeam, r));
  saveToStorage();
  renderStaffDetailPage();
  const subs = subsOf(staff);
  notify(subs.length ? `${staff.name}: ${staff.role} 겸 ${subs.join("·")}(으)로 지정했어요. (겸임 효과 ${Math.round(SUB_ROLE_EFF * 100)}%)` : `${staff.name}의 겸임을 해제했어요.`);
}
function toggleCoachAutoExtend() {
  const { staff, parentTeam } = getActiveStaffRecord();
  if (!staff || !parentTeam.isUser) return;
  staff.autoExtend = staff.autoExtend === false;
  saveToStorage();
  renderStaffDetailPage();
}

function applyNextSeasonCoachExtensions(team) {
  handleStaffSeasonEnd(team, team, false);
  handleScouterSeasonEnd(team);
  const st2 = getSecondTeamForFirstTeam(team);
  if (st2) handleStaffSeasonEnd(st2, team, true);
  (team.staffList || []).forEach(s => {
    if (s.role !== "감독" && s.coachYears >= 3 && (s.leadership || 0) >= 75) {
      if (!state.managerPool.some(m => m.id === s.id)) {
        state.managerPool.push({ ...s, fromTeam: team.name });
      }
    }
  });
}

function closeDetailPage() {
  // 코치 상세에서 돌아가기 → 구단 상세 (버튼 문구 "← 구단 페이지로"와 일치)
  const onStaff = byId("view-staff-detail") && byId("view-staff-detail").classList.contains("active");
  const target = onStaff ? (detailCtx.staffReturn || "team-detail") : (detailCtx.returnTab || "roster");
  if (onStaff) detailCtx.staffReturn = null;
  showView(target);
  renderActiveTab(target);
}

function closeGameDetailPage() {
  const target = previousGameDetailReturnTab || "standings";
  showView(target);
  renderActiveTab(target);
}

function closeActionModal() {
  byId("actionModalBackdrop").style.display = "none";
}

function openFiredModal(team, reasonText) {
  const backdrop = byId("firedModalBackdrop");
  if (!backdrop || backdrop.style.display === "flex") return; // 같은 날 두 번 열리지 않게
  setText("firedModalDesc", reasonText);
  setText("firedCareerSummary", `통산 기록: ${state.seasonYear}시즌 ${state.gamesPlayed}경기 진행 · ${wlText(team)}`);
  setHtml("firedNewTeamSelect", optionsHtml(state.teams.filter(t => t.id !== team.id).map(t => [t.id, t.name])));
  backdrop.style.display = "flex";
}

function confirmNewTeamAfterFired() {
  const newId = parseInt(byId("firedNewTeamSelect").value, 10);
  const oldTeam = getUserTeam();
  state.teams.forEach(t => { t.isUser = (t.id === newId); syncGmSlot(t); });
  // 떠난 팀은 AI(새 단장)가 맡음: 적자면 바로 정리, 미지시 상태 초기화
  if (oldTeam && oldTeam.id !== newId) { oldTeam.deficitOrder = null; (oldTeam.roster || []).forEach(p => { delete p.tradeTag; }); aiDeficitCleanup(oldTeam, 6); }
  state.tradeOffers = [];
  const chosen = state.teams.find(t => t.id === newId) || state.teams[0];
  if (chosen.owner) chosen.owner.trust = 60;
  chosen.boardExpectation = 100;
  state.activeThemeTeamId = chosen.id;
  byId("firedModalBackdrop").style.display = "none";
  saveNow();
  populateAllSelects();
  renderAll();
}

function startNewSeasonKeepRoster() {
  if (isSimulatingBatch) return;
  const remain = Math.max(0, SEASON_GAMES - (state.gamesPlayed || 0)) + getPendingMakeupGames().length;
  if (remain > 0 && !confirm(`아직 ${remain}경기가 남았습니다. 이번 시즌을 여기서 끝내고 다음 시즌을 시작할까요?`)) return;
  advanceNextSeasonYear();
  saveNow();
  populateAllSelects();
  renderAll();
  notify(`${state.seasonYear} 새 시즌이 시작되었습니다.`);
}

// 전체 초기화는 되돌릴 수 없으므로 한 번 확인 (기존: 버튼 한 번에 즉시 삭제)
function resetFullLeague() {
  if (isSimulatingBatch) return;
  if (!confirm("모든 구단·선수·기록을 지우고 새 게임을 시작합니다. 구단을 고르면 기존 게임은 사라집니다. 계속할까요?\n(필요하면 먼저 [세이브 파일로 저장]으로 백업하세요)")) return;
  byId("firedModalBackdrop").style.display = "none";
  showStartScreen();
  openTeamPicker();
}

/* ==================== 외국인 선수 규정 (KBO 2026) ==================== */
// 외국인 3명(투수 3명·야수 3명 동시 보유 불가) + 아시아쿼터 1명. 4명 모두 출전 가능.
// 교체: 외국인 시즌 2회, 아시아쿼터 1회. 아시아쿼터 연봉 상한 20만 달러(약 2.9억원), 신규 외국인 첫해 100만 달러(약 14.5억원)
const FOREIGN_RULES = { regularMax: 3, asiaMax: 1, regularSwaps: 2, asiaSwaps: 1, asiaMaxSalaryWon: 200000 * USD_KRW, newForeignMaxSalaryWon: 1000000 * USD_KRW };
const FOREIGN_NATIONS = ["미국", "도미니카공화국", "베네수엘라", "쿠바", "푸에르토리코", "캐나다", "파나마"];
const ASIA_QUOTA_NATIONS = ["일본", "대만", "호주", "중국"];
const FOREIGN_SURNAMES = ["윌리엄스", "에르난데스", "가르시아", "로페즈", "앤더슨", "마르티네스", "스미스", "존슨", "브라운", "데이비스", "산체스", "라미레스", "톰슨", "화이트", "해리스", "로버츠", "카브레라", "페레스", "곤잘레스", "메디나", "레예스", "알칸타라", "켈리", "쿠에바스", "로하스", "어빈", "모리스", "벨", "카터", "밀러"];
const ASIA_NAMES = { 일본: ["다나카", "스즈키", "야마모토", "사토", "와타나베", "이토", "나카무라", "고바야시"], 대만: ["린즈웨이", "천관위", "왕웨이중", "장위청", "황쯔하오"], 호주: ["존스", "윌슨", "테일러", "캠벨", "맥도널드"], 중국: ["왕펑", "리웨이", "장하오"] };
const isRegularForeign = p => Boolean(p.isForeign) && !p.asiaQuota;

function pickForeignName(nation, usedNames) {
  const pool = ASIA_NAMES[nation] || FOREIGN_SURNAMES;
  for (let i = 0; i < 40; i++) {
    const n = pool[rand(0, pool.length - 1)];
    if (!usedNames.has(n)) { usedNames.add(n); return n; }
  }
  // 성이 겹치면 KBO 표기처럼 이름 머리글자를 붙임 (예: R.페레스)
  for (let i = 0; i < 60; i++) {
    const n = `${"ABCDEFGHJKLMNPRSTW"[rand(0, 17)]}.${pool[rand(0, pool.length - 1)]}`;
    if (!usedNames.has(n)) { usedNames.add(n); return n; }
  }
  const n = `${pool[rand(0, pool.length - 1)]}${rand(2, 99)}`;
  usedNames.add(n);
  return n;
}

// 선수를 외국인/아시아쿼터로 만듦 (능력치 보정 + 연봉)
function makeForeignPlayer(p, kind, usedNames) {
  const nation = kind === "ASIA" ? ASIA_QUOTA_NATIONS[rand(0, 2)] : FOREIGN_NATIONS[rand(0, FOREIGN_NATIONS.length - 1)];
  p.nationality = nation;
  p.isForeign = true;
  p.asiaQuota = kind === "ASIA";
  p.military = "해당 없음";
  p.name = pickForeignName(nation, usedNames);
  p.highSchool = "해외";
  p.birthRegion = "-";
  p.college = Math.random() < 0.6 ? "해외대 졸" : "";
  p.foreignOriginFixed = true;
  const boost = kind === "ASIA" ? rand(2, 7) : rand(7, 13);
  const keys = isPitcherPos(p.pos) ? ["stuff", "movement", "control"] : ["contact", "power", "eye", "gap"];
  keys.forEach(k => { p[k] = clampInt(p[k] + boost, 20, 99, 60); });
  if (isPitcherPos(p.pos)) p.velocity = clampInt(p.velocity + rand(1, 4), 135, 160, 148);
  setAgeWithBirth(p, foreignGenAge(kind));
  p.kboStartYear = 0; p.startYear = curSeasonYear(); p.serviceDays = 0; // KBO 계약 전
  p.salaryWon = kind === "ASIA" ? rand(8, 27) * 10000000 : Math.min(FOREIGN_RULES.newForeignMaxSalaryWon, rand(70, 135) * 10000000); // 아시아쿼터 20만 달러 · 신규 외국인 100만 달러 이하
  p.contract = { years: 1, salary: p.salaryWon, option: null };
  p.eyeSpeed = Math.round((p.eye + p.speed) / 2);
  p.pitching = Math.round((p.stuff + p.movement + p.control) / 3);
  return p;
}

// 새 리그: 구단마다 외국인 선발 2 + 야수 1 + 아시아쿼터 불펜 1
function assignInitialForeigners(team, usedNames) {
  const take = (cond) => team.roster.find(p => cond(p) && !p.isForeign && p.level === "1군");
  const sp1 = take(p => p.pos === "SP");
  if (sp1) makeForeignPlayer(sp1, "REG", usedNames);
  const sp2 = take(p => p.pos === "SP");
  if (sp2) makeForeignPlayer(sp2, "REG", usedNames);
  const bat = take(p => ["1B", "LF", "RF", "DH", "CF"].includes(p.pos));
  if (bat) makeForeignPlayer(bat, "REG", usedNames);
  const rp = take(p => p.pos === "RP");
  if (rp) makeForeignPlayer(rp, "ASIA", usedNames);
  [sp1, sp2, bat, rp].forEach(p => markForeignKboDebut(p));
}

// FA 다년 계약: 구단마다 29세 이상 상위 국내 선수 4명 (방출 시 잔여 총액 일시불 대상)
function assignInitialFaContracts(team) {
  team.roster.filter(p => !p.isForeign && (p.age || 25) >= 29)
    .sort((a, b) => getPlayerOvrMetrics(b).rawCurrentOvr - getPlayerOvrMetrics(a).rawCurrentOvr)
    .slice(0, 4)
    .forEach(p => {
      p.salaryWon = Math.max(p.salaryWon, rand(40, 120) * 10000000);
      p.contract = { years: rand(1, 4), salary: p.salaryWon, option: null, isFA: true };
    });
}

/* ==================== 방출 · 웨이버 · 자유계약선수 ==================== */
// 방출 → 웨이버 공시 7일 (성적 역순으로 클레임 우선) → 아무도 안 데려가면 자유계약선수
// 방출한 구단은 잔여 연봉을 지급해 예산에서 차감. FA 다년 계약은 남은 계약 총액을 일시불로 지급.
// 웨이버로 다른 구단이 데려가면 계약을 넘겨받으므로 지급한 잔여 연봉은 돌려받음.
const WAIVER_DAYS = 7;
const FREE_AGENT_POOL_MAX = 60;
let freeAgentFilter = "ALL";
let freeAgentSort = "OVR", freeAgentQuery = "";
const FA_SORTS = [["OVR", "종합 능력순"], ["POT", "잠재력순"], ["AGE", "나이 어린 순"], ["ASK_LO", "희망 연봉 낮은 순"], ["ASK_HI", "희망 연봉 높은 순"], ["POS", "포지션순"], ["NAME", "이름순"]];
function setFreeAgentSort(v) { freeAgentSort = v; renderMarketTab(); }
// 검색은 다시 그리지 않고 목록만 걸러서 입력 중 포커스가 유지되게
function filterFreeAgentRows(q) {
  freeAgentQuery = q;
  const k = String(q || "").trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll("#faPoolList [data-fa-search]").forEach(el => {
    const on = !k || el.dataset.faSearch.includes(k);
    el.style.display = on ? "" : "none";
    if (on) shown++;
  });
  const cnt = byId("faPoolCount"); if (cnt) cnt.textContent = `${shown}명`;
}

function seasonRemainingFraction() {
  if (!state || isRegularSeasonOver()) return 0;
  return Math.max(0, (SEASON_GAMES - (state.gamesPlayed || 0)) / SEASON_GAMES);
}

// 방출 시 지급할 금액
function calcReleasePayoutWon(p) {
  const salary = Math.max(MIN_SALARY_WON, parseInt(p.salaryWon, 10) || MIN_SALARY_WON);
  const thisSeason = Math.round(salary * seasonRemainingFraction());
  const c = p.contract || {};
  const futureYears = c.isFA ? Math.max(0, (c.years || 1) - 1) : 0;
  return { thisSeason, future: salary * futureYears, total: thisSeason + salary * futureYears, futureYears };
}

function getBudgetRoomWon(team) {
  ensureTeamBoardAndBudget(team);
  return team.budgetWon - getTeamPayrollWon(team);
}

function removePlayerFromTeam(team, p) {
  team.roster = team.roster.filter(x => x.id !== p.id);
  team.restingTwo = (team.restingTwo || []).filter(id => id !== p.id);
  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
}

function releasePlayerToWaivers(team, p) {
  ensureCareerLog(p, team);
  addCareerEvent(p, p.isForeign ? "방출 (자유계약 공시)" : "방출 (웨이버 공시)", team);
  const pay = calcReleasePayoutWon(p);
  team.releasePaidWon = (team.releasePaidWon || 0) + pay.total;
  removePlayerFromTeam(team, p);
  if (p.isForeign) {
    // 외국인·아시아쿼터는 웨이버 없이 바로 자유계약선수 명단으로 (다른 구단이 데려가기 전까지 누구나 영입 가능)
    toFreeAgent(p, p.salaryWon);
    if (state.freeAgentPool[0]) state.freeAgentPool[0].fromTeamId = team.id;
  } else {
    if (!Array.isArray(state.waivers)) state.waivers = [];
    state.waivers.push({ player: p, fromTeamId: team.id, daysLeft: WAIVER_DAYS, payoutWon: pay.total, claims: [] });
  }
  ensureTeamBoardAndBudget(team);
  pushLeagueNews("방출", {
    팀: team.name, 선수: `${p.name}(${p.pos})`, 금액: formatWon(pay.total),
    출신지역: p.birthRegion || "", 출신고: p.highSchool || "", 출신대: p.college || "없음"
  });
  return pay;
}

// 내 선수 방출 (자유계약 탭)
let releaseFromDetail = false;
function releaseUserPlayer(playerId = null, fromDetail = false) {
  const team = getUserTeam();
  const p = team.roster.find(x => x.id === (playerId || getVal("releasePlayerSelect")));
  if (!p) { notify("방출할 선수를 고르세요."); return; }
  releaseFromDetail = fromDetail;
  if (p.isForeign) { openForeignReleaseModal(p); return; }
  const pay = calcReleasePayoutWon(p);
  const roomAfter = getBudgetRoomWon(team) + (p.salaryWon || 0) - pay.total;
  setText("actionModalTitle", "선수 방출");
  setHtml("actionModalBody", `
    <div class="mb-8" style="font-size:1.05em">정말 <b>${esc(p.name)}</b> (${posKorean(p)} · ${p.age}세 · 종합 ${getPlayerOvrMetrics(p).current2080}) 선수를 방출하시겠습니까?</div>
    <div class="sub-info mb-6">웨이버 공시 후 ${WAIVER_DAYS}일 안에 다른 구단이 데려가면 지급한 잔여 연봉을 돌려받습니다. 아무도 데려가지 않으면 자유계약선수가 됩니다.</div>
    <table class="pd-kv mb-8"><tbody>
      <tr><th>지급할 잔여 연봉</th><td><b>${formatWon(pay.total)}</b></td></tr>
      ${pay.futureYears ? `<tr><th>내역</th><td>이번 시즌 잔여 ${formatWon(pay.thisSeason)} · FA 잔여 ${pay.futureYears}년 일시불 ${formatWon(pay.future)}</td></tr>` : ""}
      <tr><th>방출 후 예산 여유</th><td>${formatWon(roomAfter)}</td></tr>
    </tbody></table>
    ${(() => { const lack = rosterShortage(team, p.id); return lack ? `<div class="cap-alert mb-8">⚠️ 방출하면 최소 경기 진행 인원보다 모자랍니다 (${lack.join(" · ")}). 인원을 채우기 전까지 경기를 진행할 수 없습니다.</div>` : ""; })()}
    <button class="btn-main btn-block" onclick="confirmReleaseUserPlayer('${p.id}')">방출하기</button>`);
  byId("actionModalBackdrop").style.display = "flex";
}
function afterUserRelease() {
  const back = releaseFromDetail;
  releaseFromDetail = false;
  saveNow();
  if (back) closeDetailPage();
  renderAll();
}
function confirmReleaseUserPlayer(pid) {
  const team = getUserTeam();
  const p = team.roster.find(x => x.id === pid);
  closeActionModal();
  if (!p) return;
  releasePlayerToWaivers(team, p);
  notify(`${p.name} 선수를 웨이버 공시했습니다.`);
  afterUserRelease();
}

/* ---------- 외국인·아시아쿼터 방출 → 대체 선수 ---------- */
// 후보 3명: 최상(희망 연봉이 잔여 예산을 거의 다 쓰거나 넘김) / 중간(40~60, 가끔 70) / 낮음(가끔 숨은 보석)
// 단, 신규 외국인 상한(100만 달러 ≈ 14.5억)·아시아쿼터 상한(2.9억)은 넘지 않음
let pendingForeignRelease = null;

// 종합 능력치(20-80)가 target 근처가 되도록 주요 능력치를 맞춤
function setPlayerOverallTarget(p, target2080) {
  const pitcher = isPitcherPos(p.pos);
  const keys = pitcher ? ["stuff", "movement", "control", "stamina", "hold"] : ["contact", "avoidK", "power", "gap", "eye", "speed", "range", "glove", "arm"];
  const raw = 20 + (target2080 - 20) * 79 / 60;
  keys.forEach(k => { p[k] = clampInt(Math.round(raw + rand(-6, 6)), 20, 99, 55); });
  if (!pitcher) p.posRatings = createDefaultPosRatings(p.pos, false, Math.round(raw));
  for (let i = 0; i < 8; i++) {
    const cur = toScale20To80(getPlayerOvrMetrics(p).rawCurrentOvr);
    const diff = target2080 - cur;
    if (Math.abs(diff) < 3) break;
    keys.forEach(k => { p[k] = clampInt(p[k] + Math.round(diff * 79 / 60), 20, 99, 55); });
  }
  if (pitcher) p.velocity = clampInt(Math.round(143 + (p.stuff - 55) / 11 * 3), 135, 160, 148);
  p.potential = Math.max(p.potential || 0, toScale20To80(getPlayerOvrMetrics(p).rawCurrentOvr) >= 60 ? p.stuff || p.contact : p.potential || 50);
  p.eyeSpeed = Math.round((p.eye + p.speed) / 2);
  p.pitching = Math.round((p.stuff + p.movement + p.control) / 3);
}

function buildReplacementCandidates(team, released, roomWon) {
  const kind = released.asiaQuota ? "ASIA" : "REG";
  const cap = kind === "ASIA" ? FOREIGN_RULES.asiaMaxSalaryWon : FOREIGN_RULES.newForeignMaxSalaryWon;
  const pitcher = isPitcherPos(released.pos);
  const posPool = pitcher ? [released.pos === "SP" ? "SP" : "RP"] : ["1B", "LF", "RF", "CF", "3B", "DH", "SS", "2B"];
  const used = new Set(state.teams.flatMap(t => t.roster.map(p => p.name)));
  const round = w => Math.round(w / 1000000) * 1000000;
  const topAsk = Math.min(cap, Math.max(kind === "ASIA" ? 150000000 : 300000000, round(Math.max(0, roomWon) * (0.85 + Math.random() * 0.35))));
  const ib = Math.round((scoutEff(team, "scoutIntl") - 50) / 5); // 해외 스카우팅이 좋으면 후보 수준↑
  const tiers = [
    { key: "TOP", label: "최상급", target: rand(68, 78), age: [27, 32], ask: topAsk },
    { key: "MID", label: "중간급", target: Math.random() < 0.15 ? rand(60, 70) : rand(40, 60), age: [25, 33], ask: Math.max(kind === "ASIA" ? 60000000 : 100000000, round(topAsk * (0.35 + Math.random() * 0.25))) },
    { key: "LOW", label: "저비용", target: Math.random() < 0.08 ? rand(58, 70) : rand(30, 45), age: [23, 35], ask: Math.max(kind === "ASIA" ? 30000000 : 50000000, round(topAsk * (0.12 + Math.random() * 0.13))) }
  ];
  return tiers.map(t => {
    const p = generatePlayer(posPool[rand(0, posPool.length - 1)], used, 0, team);
    makeForeignPlayer(p, kind, used);
    setAgeWithBirth(p, kind === "ASIA" ? foreignGenAge("ASIA") : rand(Math.max(27, t.age[0]), Math.max(29, t.age[1])));
    setPlayerOverallTarget(p, Math.max(25, Math.min(85, t.target + ib)));
    p.salaryWon = Math.min(cap, t.ask);
    ensurePlayerShape(p, 0, null);
    return { tier: t.key, label: t.label, player: p, askWon: Math.min(cap, t.ask) };
  });
}

function openForeignReleaseModal(p) {
  const team = getUserTeam();
  const pay = calcReleasePayoutWon(p);
  // 방출 후 잔여 예산 = 지금 여유 + 방출 선수 연봉(총연봉에서 빠짐) − 지급할 잔여 연봉
  const roomAfter = getBudgetRoomWon(team) + (p.salaryWon || 0) - pay.total;
  const midSeason = (state.gamesPlayed || 0) > 0 && !isRegularSeasonOver();
  const swapsLeft = p.asiaQuota ? (team.asiaSwapsLeft ?? FOREIGN_RULES.asiaSwaps) : (team.foreignSwapsLeft ?? FOREIGN_RULES.regularSwaps);
  const swapClosed = foreignSwapClosed();
  pendingForeignRelease = { playerId: p.id, roomAfter, candidates: null, canReplace: !swapClosed && (!midSeason || swapsLeft > 0) };
  setText("actionModalTitle", `${p.asiaQuota ? "아시아쿼터" : "외국인"} 선수 방출`);
  setHtml("actionModalBody", `
    <div class="mb-8" style="font-size:1.05em">정말 <b>${esc(p.name)}</b> (${p.pos} · ${p.age}세 · 종합 ${getPlayerOvrMetrics(p).current2080}) 선수를 방출하시겠습니까?</div>
    <div class="sub-info">지급할 잔여 연봉 ${formatWon(pay.total)}${pay.futureYears ? ` (FA 잔여 ${pay.futureYears}년 일시불 포함)` : ""}</div>
    <div class="sub-info mb-10">방출 후 잔여 예산 <b>${formatWon(roomAfter)}</b> · ${midSeason ? `이번 시즌 ${p.asiaQuota ? "아시아쿼터" : "외국인"} 교체 남은 횟수 <b>${swapsLeft}</b>회` : "비시즌이라 교체 횟수 차감 없음"}</div>
    <div class="fr-choice">
      <button class="btn-main" ${pendingForeignRelease.canReplace ? "" : "disabled"} onclick="foreignReleaseChoose(true)">대체 선수 영입</button>
      <button class="btn-sub" onclick="foreignReleaseChoose(false)">대체 선수 영입 포기</button>
    </div>
    ${pendingForeignRelease.canReplace ? "" : `<div class="sub-info mt-6 res-loss">${swapClosed ? `외국인 교체 마감(${FOREIGN_SWAP_DEADLINE.m}/${FOREIGN_SWAP_DEADLINE.d})이 지나 대체 선수를 영입할 수 없습니다.` : "교체 횟수를 모두 써서 대체 선수를 영입할 수 없습니다."}</div>`}
  `);
  byId("actionModalBackdrop").style.display = "flex";
}

function foreignReleaseChoose(replace) {
  const team = getUserTeam();
  const pend = pendingForeignRelease;
  const p = pend && team.roster.find(x => x.id === pend.playerId);
  if (!p) { closeActionModal(); return; }
  if (!replace) {
    releasePlayerToWaivers(team, p);
    pendingForeignRelease = null;
    closeActionModal();
    afterUserRelease();
    notify(`${p.name}을(를) 방출했습니다. 대체 선수는 영입하지 않았습니다.\n(외국인 자리가 비어 있으니 나중에 자유계약선수에서 영입할 수 있습니다.)`);
    return;
  }
  if (!pend.candidates) pend.candidates = buildReplacementCandidates(team, p, pend.roomAfter);
  const cards = pend.candidates.map((c, i) => {
    const m = getPlayerOvrMetrics(c.player);
    const cp = c.player;
    const keys = isPitcherPos(cp.pos)
      ? `구위 ${toScale20To80(cp.stuff)} · 제구 ${toScale20To80(cp.control)} · 변화 ${toScale20To80(cp.movement)} · ${cp.velocity}km`
      : `컨택 ${toScale20To80(cp.contact)} · 파워 ${toScale20To80(cp.power)} · 선구 ${toScale20To80(cp.eye)} · 주루 ${toScale20To80(cp.speed)}`;
    const over = c.askWon > pend.roomAfter;
    return `<div class="fr-card fr-${c.tier.toLowerCase()}">
      <div class="fr-card-head"><span class="fr-tier">${c.label}</span><b>${esc(cp.name)}</b> <span class="sub-info">${cp.pos} · ${cp.age}세 · ${esc(cp.nationality)}</span></div>
      <div>종합 <b>${m.current2080}</b> (${m.currentStars}★) <span class="sub-info">· ${keys}</span></div>
      <div>희망 연봉 <b>${salaryText(cp, c.askWon)}</b> <span class="sub-info">(≈ ${formatWon(c.askWon)})</span> ${over ? `<span class="res-loss">· 예산 ${formatWon(c.askWon - pend.roomAfter)} 초과</span>` : `<span class="sub-info">· 남는 예산 ${formatWon(pend.roomAfter - c.askWon)}</span>`}</div>
      <button class="btn-main btn-block mt-6" onclick="foreignReleaseSign(${i})">${esc(cp.name)} 영입</button>
    </div>`;
  }).join("");
  const afford = pend.candidates.map((c, i) => ({ c, i })).filter(o => o.c.askWon <= pend.roomAfter);
  const frec = scoutRecommend(team, "scoutIntl", afford, o => o.c.player.id, o => getPlayerOvrMetrics(o.c.player).current2080 - o.c.askWon / 100000000, 1, 12)[0];
  const frecHtml = scoutRecBox(team, "scoutIntl", "해외", frec ? [`<div class="scout-rec-row"><span><b>${esc(frec.c.player.name)}</b> <span class="sub-info">${frec.c.label} · ${frec.c.player.pos} · 예산 안에서 가장 낫다고 봅니다</span></span><button class="btn-xs" onclick="foreignReleaseSign(${frec.i})">영입</button></div>`] : [`<div class="sub-info">예산 안에서 추천할 후보가 없습니다.</div>`]);
  setHtml("actionModalBody", `
    <div class="sub-info mb-8">${esc(p.name)} 대신 영입할 선수를 고르세요. 방출 후 잔여 예산 <b>${formatWon(pend.roomAfter)}</b></div>
    ${frecHtml}
    ${cards}
    <button class="btn-sub btn-block mt-6" onclick="foreignReleaseChoose(false)">대체 선수 영입 포기하고 방출만</button>
  `);
}

function foreignReleaseSign(i) {
  const team = getUserTeam();
  const pend = pendingForeignRelease;
  const p = pend && team.roster.find(x => x.id === pend.playerId);
  const c = pend && pend.candidates && pend.candidates[i];
  if (!p || !c) { closeActionModal(); return; }
  if (!c.player.asiaQuota) { const blk = foreignTeamCapBlock(team, c.askWon, c.player, p.id); if (blk) { notify(blk); return; } }
  const oldLevel = p.level;
  releasePlayerToWaivers(team, p);
  addPlayerToTeam(team, c.player, c.askWon);
  // 대체 선수는 바로 원래 선수 자리(1군)에 등록
  if (oldLevel === "1군") { c.player.level = "1군"; c.player.squad = "FIRST"; ensureTeamLineup(team); }
  let extra = "";
  if (c.askWon > pend.roomAfter) {
    adjustOwnerTrust(team, -5, "재정");
    extra = `\n예산을 ${formatWon(c.askWon - pend.roomAfter)} 넘겨 구단주 신뢰도가 떨어졌습니다.`;
  }
  pushLeagueNews("영입", { 팀: team.name, 선수: `${c.player.name}(${c.player.pos}) 대체 외국인`, 금액: formatWon(c.askWon), 출신지역: "", 출신고: "", 출신대: "" });
  pendingForeignRelease = null;
  closeActionModal();
  afterUserRelease();
  notify(`${p.name} 방출, ${c.player.name} 영입 완료 (연봉 ${formatWon(c.askWon)}).${oldLevel === "1군" ? "\n1군에 바로 등록했습니다." : ""}${extra}`);
}

function toggleWaiverClaim(idx, ctype = "") {
  const w = (state.waivers || [])[idx];
  const team = getUserTeam();
  if (!w || w.fromTeamId === team.id) return;
  if (w.claims.includes(team.id)) {
    w.claims = w.claims.filter(id => id !== team.id);
    w.userCtype = "";
  } else {
    let check;
    if (ctype && isForeignPlayer(w.player)) {
      check = checkForeignType(team, w.player, ctype);
      if (check.ok && ctype === "AQ" && (w.player.salaryWon || 0) > FOREIGN_RULES.asiaMaxSalaryWon) check = { ok: false, reason: `승계 연봉이 아시아쿼터 상한(${formatUsd(FOREIGN_RULES.asiaMaxSalaryWon)})을 넘어 AQ로는 클레임할 수 없습니다.` };
    } else check = canSignPlayer(team, w.player, { viaWaiver: true });
    if (!check.ok) { notify(check.reason); return; }
    w.userCtype = ctype || "";
    w.claims.push(team.id);
  }
  saveToStorage();
  renderMarketTab();
}

// 영입 가능 여부 (보류선수 정원 · 외국인/아시아쿼터 보유 · 교체 횟수)
/* ---------- 외국인 계약 구분: 외국인 선수 계약(FO) / 아시아쿼터(AQ) ---------- */
function foreignContractType(p) { return p && p.contract && p.contract.ctype ? p.contract.ctype : (p && p.asiaQuota ? "AQ" : "FO"); }
function contractTypeLabel(t) { return t === "AQ" ? "아시아쿼터 계약 (AQ)" : "외국인 선수 계약 (FO)"; }
// AQ 조건: 아시아(일본·대만·중국) 또는 호주 국적 · 팀당 1명 · 시즌 중 교체 횟수 · 연간 총액(계약금+연봉+옵션) 20만 달러 이하
function aqNationOk(p) { return ASIA_QUOTA_NATIONS.includes(p.nationality); }
function checkForeignType(team, p, t) {
  if (t === "AQ" && !aqNationOk(p)) return { ok: false, reason: `아시아쿼터는 ${ASIA_QUOTA_NATIONS.join("·")} 국적 선수만 가능합니다.` };
  // 우리 팀 선수 재계약: 본인을 뺀 다음 시즌 구성으로 보유 한도만 확인
  if ((team.roster || []).some(x => x.id === p.id)) {
    const nextType = x => (x.pendingContract && x.pendingContract.ctype) || foreignContractType(x);
    const others = team.roster.filter(x => x.id !== p.id && isForeignPlayer(x) && x.level !== "군보류");
    if (t === "AQ") {
      if (others.some(x => nextType(x) === "AQ")) return { ok: false, reason: "아시아쿼터 선수는 팀당 1명까지만 보유할 수 있습니다." };
      return { ok: true, reason: "" };
    }
    if (others.filter(x => nextType(x) === "FO").length >= FOREIGN_RULES.regularMax) return { ok: false, reason: "외국인 선수(FO)는 팀당 3명까지만 보유할 수 있습니다." };
    return { ok: true, reason: "" };
  }
  return canSignPlayer(team, { ...p, asiaQuota: t === "AQ" });
}
function aqYearTotalWon(ctx) { return (ctx.bonusWon || 0) + (ctx.offerWon || 0) + incentiveMaxPerYear(ctx.incentives || []); }
function negSetCtype(t) {
  if (!negCtx) return;
  const chk = checkForeignType(getUserTeam(), negCtx.entry.player, t);
  if (!chk.ok) { notify(chk.reason); return; }
  negCtx.ctype = t;
  renderNegotiation();
}
// 외국인·아시아쿼터 시즌 중 교체(영입) 마감: 8월 15일 (이후 영입 선수는 포스트시즌 출전 불가 → 게임에선 영입 자체를 막음)
const FOREIGN_SWAP_DEADLINE = { m: 8, d: 15 };
function foreignSwapClosed() {
  if ((state.gamesPlayed || 0) <= 0 || isRegularSeasonOver() || isOffseason()) return false;
  const t = getCurrentSeasonDate();
  return t.getMonth() + 1 > FOREIGN_SWAP_DEADLINE.m || (t.getMonth() + 1 === FOREIGN_SWAP_DEADLINE.m && t.getDate() > FOREIGN_SWAP_DEADLINE.d);
}
function canSignPlayer(team, p, { viaWaiver = false } = {}) {
  { const rb = reserveRightsBlock(team, p); if (rb) return { ok: false, reason: rb }; }
  const reserve = reserveCount(team);
  if (reserve >= RESERVE_LIST_LIMIT) return { ok: false, reason: `보류선수가 ${RESERVE_LIST_LIMIT}명으로 꽉 찼습니다. 먼저 선수를 방출하세요.` };
  const q = validateForeignQuota(team, p, "2군");
  if (!q.ok) return q;
  const midSeason = (state.gamesPlayed || 0) > 0 && !isRegularSeasonOver();
  if ((p.asiaQuota || isRegularForeign(p)) && foreignSwapClosed()) return { ok: false, reason: `외국인 선수 교체 마감(${FOREIGN_SWAP_DEADLINE.m}월 ${FOREIGN_SWAP_DEADLINE.d}일)이 지났습니다. 시즌이 끝난 뒤 다시 영입할 수 있습니다.` };
  if (midSeason && p.asiaQuota && (team.asiaSwapsLeft ?? FOREIGN_RULES.asiaSwaps) <= 0) return { ok: false, reason: "이번 시즌 아시아쿼터 교체 횟수(1회)를 모두 썼습니다." };
  if (midSeason && isRegularForeign(p) && (team.foreignSwapsLeft ?? FOREIGN_RULES.regularSwaps) <= 0) return { ok: false, reason: "이번 시즌 외국인 선수 교체 횟수(2회)를 모두 썼습니다." };
  void viaWaiver;
  if (isInDeficit(team)) return { ok: false, reason: deficitBlockText(team) };
  return { ok: true, reason: "" };
}

/* ==================== 입단·이적 기록 (선수 커리어 이력) ==================== */
function careerTeamName(team) { return team && team.name ? team.name : ""; }
function addCareerEvent(p, text, team, year) {
  if (!p) return;
  if (!Array.isArray(p.careerLog)) p.careerLog = [];
  p.careerLog.push({ y: year || (state ? state.seasonYear : 2026), text, team: careerTeamName(team) });
  if (p.careerLog.length > 40) p.careerLog = p.careerLog.slice(-40);
}
function foreignSignText(p) { return p.asiaQuota || (p.contract && p.contract.ctype === "AQ") ? "아시아쿼터 자유계약" : "외국인선수 자유계약"; }
// 이력이 없는 기존 선수(새 리그·예전 세이브)용 입단 기록을 한 번만 만들어 고정 저장
function seedCareerLog(p, team) {
  const log = [];
  const y0 = p.startYear || (state ? state.seasonYear : 2026);
  if (p.isForeign) {
    if (team) log.push({ y: (p.contract && p.contract.signedYear) || y0, text: foreignSignText(p), team: careerTeamName(team) });
  } else if (p.isDevelopmental) {
    if (team) log.push({ y: y0, text: "육성선수 계약", team: careerTeamName(team) });
  } else {
    const h = regionSplitHash(`${p.id}|${p.name}`);
    const pot = p.potential || 50;
    const base = pot >= 75 ? 1 : pot >= 65 ? 2 : pot >= 55 ? 4 : 6;
    const round = Math.max(1, Math.min(DRAFT_ROUNDS || 11, base + (h % 4) - 1));
    const slot = 1 + (Math.floor(h / 7) % 10);
    log.push({ y: y0, text: draftLogText(round, slot), team: careerTeamName(team) });
    const c = p.contract || {};
    if (team && c.isFA && c.signedYear && c.signedYear > y0) log.push({ y: c.signedYear, text: "FA 계약", team: careerTeamName(team) });
  }
  return log;
}
function ensureCareerLog(p, team) {
  if (p && !Array.isArray(p.careerLog)) p.careerLog = seedCareerLog(p, team);
  return p ? p.careerLog : [];
}
function injuryLogHtml(p) {
  const log = Array.isArray(p.injuryLog) ? p.injuryLog : [];
  if (!log.length) return `<div class="sub-info">부상 이력이 없습니다.</div>`;
  return `<table class="pd-kv career-log"><tbody>${log.map(e => `<tr><th>${e.y}년${e.date ? ` ${esc(e.date)}` : ""}</th><td>${esc(e.name)} <span class="sub-info">· ${e.il ? `${e.il}일 명단` : "명단 미등록"} · 회복 ${e.days}일</span></td></tr>`).join("")}</tbody></table>`;
}
function careerLogHtml(p, team) {
  const log = ensureCareerLog(p, team);
  if (!log.length) return `<div class="sub-info">아직 기록이 없습니다.</div>`;
  return `<table class="pd-kv career-log"><tbody>${log.map(e => `<tr><th>${e.y}년</th><td>${esc(e.text)}${e.team ? ` <span class="sub-info">· ${esc(e.team)}</span>` : ""}</td></tr>`).join("")}</tbody></table>`;
}

function addPlayerToTeam(team, p, salaryWon, via = null) {
  delete p.reserveRights;
  if (!Array.isArray(p.careerLog)) p.careerLog = (p.isForeign || via === "육성선수 계약") ? [] : seedCareerLog(p, null);
  markForeignKboDebut(p);
  p.salaryWon = Math.max(MIN_SALARY_WON, salaryWon);
  p.loyalty = rand(30, 50);
  if (p.unhappy && p.unhappyWithTeamId !== team.id) p.grudgeTeamId = p.unhappyWithTeamId;
  if (p.unhappyWithTeamId !== team.id) { p.unhappy = false; p.unhappyMeter = 0; p.unhappyWithTeamId = null; }
  p.contract = { years: 1, salary: p.salaryWon, option: null };
  p.level = "2군";
  p.squad = "SECOND";
  if (!isHashJersey(p.number)) p.number = pickAvailableNumberForStaffOrPlayer(team, p.number || rand(1, 99), p.id);
  p.recentPitchLog3d = [];
  team.roster.push(p);
  addCareerEvent(p, via || (p.isForeign ? foreignSignText(p) : "자유계약"), team);
  const midSeason = (state.gamesPlayed || 0) > 0 && !isRegularSeasonOver();
  if (midSeason && p.asiaQuota) team.asiaSwapsLeft = Math.max(0, (team.asiaSwapsLeft ?? FOREIGN_RULES.asiaSwaps) - 1);
  else if (midSeason && isRegularForeign(p)) team.foreignSwapsLeft = Math.max(0, (team.foreignSwapsLeft ?? FOREIGN_RULES.regularSwaps) - 1);
  ensurePlayerShape(p, team.roster.length - 1, team);
  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
}

function signFreeAgent(idx) {
  const team = getUserTeam();
  const fa = (state.freeAgentPool || [])[idx];
  if (!fa) return;
  const check = canSignPlayer(team, fa.player);
  if (!check.ok) { notify(check.reason); return; }
  const fBlock = foreignTeamCapBlock(team, fa.askWon, fa.player);
  if (fBlock) { notify(fBlock); return; }
  const room = getBudgetRoomWon(team);
  const capAfter = getCapPayrollWon(team) + (isCapExemptPlayer(fa.player) ? 0 : fa.askWon);
  const capWon = ensureRulesShape(state.rules).capUpperWon;
  const warn = [
    room < fa.askWon ? `⚠️ 예산 여유(${formatWon(room)})보다 연봉이 큽니다.` : `예산 여유: ${formatWon(room)} → ${formatWon(room - fa.askWon)}`,
    capAfter > capWon ? `⚠️ 샐러리캡 초과 (${formatWon(capAfter)} / ${formatWon(capWon)})` : ""
  ].filter(Boolean).join("\n");
  if (!confirm(`${fa.player.name}(${fa.player.pos} · ${fa.player.age}세)을(를) 연봉 ${formatWon(fa.askWon)}에 영입할까요?\n\n${warn}\n\n영입 선수는 2군에 등록됩니다.`)) return;
  state.freeAgentPool.splice(idx, 1);
  addPlayerToTeam(team, fa.player, fa.askWon);
  pushLeagueNews("영입", { 팀: team.name, 선수: `${fa.player.name}(${fa.player.pos})`, 금액: formatWon(fa.askWon), 출신지역: fa.player.birthRegion || "", 출신고: fa.player.highSchool || "", 출신대: fa.player.college || "없음" });
  saveNow();
  renderAll();
  notify(`${fa.player.name} 영입 완료! 2군에 등록되었습니다. 선수단 탭에서 1군으로 올릴 수 있습니다.`);
}

function toFreeAgent(p, prevSalary) {
  const ask = p.asiaQuota
    ? Math.min(FOREIGN_RULES.asiaMaxSalaryWon, Math.max(MIN_SALARY_WON, prevSalary))
    : p.isForeign
      ? Math.min(FOREIGN_RULES.newForeignMaxSalaryWon, Math.max(30000000, Math.round(prevSalary * 0.7 / 10000000) * 10000000))
      : Math.max(MIN_SALARY_WON, Math.round(prevSalary * 0.5 / 1000000) * 1000000);
  if (!Array.isArray(state.freeAgentPool)) state.freeAgentPool = [];
  state.freeAgentPool.unshift({ player: p, askWon: ask, since: formatGameDateLabel(state.seasonYear, state.gamesPlayed) });
  if (state.freeAgentPool.length > FREE_AGENT_POOL_MAX) state.freeAgentPool.length = FREE_AGENT_POOL_MAX;
}

// 매일: 웨이버 기간 차감 → 끝나면 클레임 처리
function processWaiversDaily() {
  const list = state.waivers || [];
  if (!list.length) return;
  const keep = [];
  list.forEach(w => {
    w.daysLeft -= 1;
    if (w.daysLeft > 0) { keep.push(w); return; }
    // AI 구단 클레임 판단: 우리 1군 같은 유형 평균보다 낫다면 60% 확률
    state.teams.forEach(t => {
      if (t.isUser || t.id === w.fromTeamId || w.claims.includes(t.id)) return;
      if (!canSignPlayer(t, w.player).ok || foreignTeamCapBlock(t, w.player.salaryWon || 0, w.player) || !aiCapFits(t, capAddOf([w.player]))) return;
      const same = t.roster.filter(x => x.level === "1군" && isPitcherPos(x.pos) === isPitcherPos(w.player.pos));
      const avg = same.length ? same.reduce((a, x) => a + getPlayerOvrMetrics(x).rawCurrentOvr, 0) / same.length : 50;
      if (getPlayerOvrMetrics(w.player).rawCurrentOvr >= avg && Math.random() < 0.6) w.claims.push(t.id);
    });
    const claimants = w.claims.map(id => getTeamById(id)).filter(t => t.isUser && w.userCtype ? checkForeignType(t, w.player, w.userCtype).ok : canSignPlayer(t, w.player).ok);
    const from = getTeamById(w.fromTeamId);
    if (claimants.length) {
      claimants.sort((a, b) => winPct(a.w, a.l) - winPct(b.w, b.l) || a.w - b.w);
      const to = claimants[0];
      if (to.isUser && w.userCtype) w.player.asiaQuota = w.userCtype === "AQ";
      addPlayerToTeam(to, w.player, w.player.salaryWon, w.player.isForeign ? null : "웨이버 영입");
      if (to.isUser && w.userCtype) w.player.contract.ctype = w.userCtype;
      // 계약을 넘겨받았으므로 방출 구단에 잔여 연봉 환급
      from.releasePaidWon = Math.max(0, (from.releasePaidWon || 0) - (w.payoutWon || 0));
      ensureTeamBoardAndBudget(from);
      pushLeagueNews("영입", { 팀: to.name, 선수: `${w.player.name}(${w.player.pos}) 웨이버 클레임`, 금액: salaryText(w.player), 출신지역: "", 출신고: "", 출신대: "" });
      if (to.isUser) notify(`웨이버 클레임 성공! ${w.player.name}이(가) 2군에 합류했습니다.`);
      else if (w.claims.includes(getUserTeam().id)) notify(`${w.player.name} 웨이버 클레임 실패 — 순위가 더 낮은 ${to.name}이(가) 데려갔습니다.`);
    } else {
      toFreeAgent(w.player, w.player.salaryWon);
    }
  });
  state.waivers = keep;
}

// ===== AI 상한 관리: 상한 98% 안에서만 영입·연봉 인상. 윈나우 구단이 시즌마다 5% 확률로 '올인'하면 그해만 무시 =====
function aiCapLimit() { return ensureRulesShape(state.rules).capUpperWon * 0.98; }
function aiCapIgnore(t) {
  if (!t || t.isUser) return false;
  if (t._capRiskY !== state.seasonYear) { t._capRiskY = state.seasonYear; t._capRisk = effectiveDirection(t) === "WIN_NOW" && Math.random() < 0.05; }
  return !!t._capRisk;
}
function capAddOf(list) { return (list || []).filter(p => p && !isCapExemptPlayer(p)).reduce((a, p) => a + capAmountWon(p), 0); }
// addWon: 새로 들어오는 캡 금액, outWon: 나가는 캡 금액
function aiCapFits(t, addWon, outWon = 0) {
  if (!t || t.isUser || addWon <= outWon) return true;
  if (aiCapIgnore(t)) return true;
  return getCapPayrollWon(t) + addWon - outWon <= aiCapLimit();
}
// 오프시즌 AI 연봉 재계약 후 상한을 넘으면 올려 준 몫부터 줄임
function aiTrimRaisesToCap(t, prevSal) {
  if (t.isUser || aiCapIgnore(t)) return;
  const over = getCapPayrollWon(t) - aiCapLimit();
  if (over <= 0) return;
  const raised = t.roster.filter(p => !isCapExemptPlayer(p) && (p.salaryWon || 0) > (prevSal.get(p.id) || 0));
  const total = raised.reduce((a, p) => a + p.salaryWon - (prevSal.get(p.id) || 0), 0);
  if (!total) return;
  const cut = Math.min(1, over * 1.05 / total);
  raised.forEach(p => {
    p.salaryWon = Math.max(MIN_SALARY_WON, Math.round((p.salaryWon - (p.salaryWon - prevSal.get(p.id)) * cut) / 1000000) * 1000000);
    if (p.contract) p.contract.salary = p.salaryWon;
  });
}

// 프랜차이즈 선수 지정 소식 (새 시즌 시작 · 바뀌었을 때만)
function announceFranchisePlayers() {
  if ((state.seasonYear || 0) < FRANCHISE_RULE_YEAR) return;
  state.teams.forEach(t => {
    const fr = franchisePlayerOf(t);
    const id = fr ? fr.id : null;
    if (id !== (t.lastFranchiseId ?? null) && fr) {
      pushLeagueNews("계약", { 팀: t.name, 선수: `${fr.name}(${fr.pos}) 프랜차이즈 선수 지정 · 캡 50% 감면`, 금액: formatWon(capAmountWon(fr)), 출신지역: "", 출신고: "", 출신대: "" });
      t.fanInterest = Math.min(100, (t.fanInterest ?? 50) + 3); // 새 지정: 팬 관심 +3
    } else if (fr) t.fanInterest = Math.min(100, (t.fanInterest ?? 50) + 1); // 유지: 매 시즌 +1
    if (fr) fr.loyalty = Math.max(getLoyalty(fr), 85); // 프랜차이즈 선수는 충성도 85 이상
    t.lastFranchiseId = id;
  });
}
// AI 구단 하한 맞추기: 시즌 후반(100경기~)에도 모자라면 주축 국내 선수 연봉 보전. 수전노 구단은 버팀(제재금 감수)
function aiMeetCapFloor(t) {
  if (!capLowerActive() || t.isUser) return;
  const rules = ensureRulesShape(state.rules);
  const gap = rules.capLowerWon - getCapPayrollWon(t);
  if (gap <= 0 || (t.owner && t.owner.spend === "TIGHT")) return;
  if ((t.w || 0) + (t.l || 0) < 100) return;
  const tops = t.roster.filter(p => !isCapExemptPlayer(p)).sort((a, b) => getPlayerOvrMetrics(b).rawCurrentOvr - getPlayerOvrMetrics(a).rawCurrentOvr).slice(0, 10);
  if (!tops.length) return;
  let paid = 0;
  for (let k = 0; k < 4; k++) { // 프랜차이즈 50% 감면 등으로 덜 오를 수 있어 모자라면 한 번 더
    const g = rules.capLowerWon - getCapPayrollWon(t);
    if (g <= 0) break;
    const per = Math.ceil(g * 1.03 / tops.length / 1000000) * 1000000;
    tops.forEach(p => { p.salaryWon = (p.salaryWon || 0) + per; if (p.contract) p.contract.salary = p.salaryWon; });
    paid += per * tops.length;
  }
  pushLeagueNews("계약", { 팀: t.name, 선수: `샐러리캡 하한 맞추기 · 주축 ${tops.length}명 연봉 인상`, 금액: formatWon(paid), 출신지역: "", 출신고: "", 출신대: "" });
}

// 주 1회: AI 구단의 방출·자유계약 영입
function aiWeeklyRosterMoves() {
  updateAiDirections();
  state.teams.forEach(t => {
    if (t.isUser) return;
    if (reserveCount(t) > RESERVE_LIST_LIMIT) aiMakeRoomForDraft(t);
    aiConvertDevelopmentals(t);
    if (reserveCount(t) >= RESERVE_LIST_LIMIT - 1 || Math.random() < 0.06) {
      const cut = t.roster.filter(x => x.level === "2군" && (x.age || 25) >= 30 && !x.isForeign)
        .sort((a, b) => getPlayerOvrMetrics(a).rawCurrentOvr - getPlayerOvrMetrics(b).rawCurrentOvr)[0];
      if (cut) releasePlayerToWaivers(t, cut);
    }
    const fDir = effectiveDirection(t);
    const underFloor = capLowerActive() && getCapPayrollWon(t) < ensureRulesShape(state.rules).capLowerWon;
    if (Math.random() < (underFloor ? 0.25 : fDir === "WIN_NOW" ? 0.13 : fDir === "REBUILD" ? 0.04 : 0.08) && (state.freeAgentPool || []).length) {
      const sorted = t.roster.map(x => getPlayerOvrMetrics(x).rawCurrentOvr).sort((a, b) => b - a);
      const bar = (sorted[27] || 50) - (underFloor ? 6 : 0);
      const idx = state.freeAgentPool.findIndex(f => getPlayerOvrMetrics(f.player).rawCurrentOvr > bar + 2 && canSignPlayer(t, f.player).ok && f.askWon <= Math.max(0, getBudgetRoomWon(t)) + 500000000 && !foreignTeamCapBlock(t, f.askWon, f.player) && (f.player.isForeign || aiCapFits(t, f.askWon)) && !(fDir === "REBUILD" && (f.player.age || 30) >= 31 && !f.player.isForeign));
      if (idx >= 0) {
        const f = state.freeAgentPool.splice(idx, 1)[0];
        addPlayerToTeam(t, f.player, f.askWon);
        pushLeagueNews("영입", { 팀: t.name, 선수: `${f.player.name}(${f.player.pos}) 자유계약`, 금액: formatWon(f.askWon), 출신지역: "", 출신고: "", 출신대: "" });
      }
    }
    aiMeetCapFloor(t);
  });
}

// 자유계약선수 풀 채우기 (새 리그·새 시즌): 국내 베테랑 + 외국인 + 아시아쿼터 후보
function seedFreeAgentPool(league, target = 24) {
  const prev = state;
  state = league; // generatePlayer·formatGameDateLabel이 state를 참조
  try {
    if (!Array.isArray(league.freeAgentPool)) league.freeAgentPool = [];
    const used = new Set(league.teams.flatMap(t => t.roster.map(p => p.name)));
    const posList = ["SP", "RP", "RP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];
    let i = 0;
    while (league.freeAgentPool.length < target && i < 200) {
      const pos = posList[i % posList.length];
      const p = generatePlayer(pos, used, 40 + i, null);
      const kind = i % 8 === 3 ? "REG" : i % 8 === 6 ? "ASIA" : "DOM";
      if (kind === "DOM") {
        setAgeWithBirth(p, rand(29, 37));
        const keys = isPitcherPos(pos) ? ["stuff", "movement", "control"] : ["contact", "power", "eye"];
        keys.forEach(k => { p[k] = clampInt(p[k] - rand(0, 6), 20, 99, 50); });
        p.military = "군필";
      } else {
        makeForeignPlayer(p, kind === "ASIA" ? "ASIA" : "REG", used);
        p.salaryWon = kind === "ASIA" ? rand(5, 25) * 10000000 : rand(30, 90) * 10000000;
      }
      p.level = "2군"; p.squad = "SECOND";
      ensurePlayerShape(p, i, null);
      const ask = kind === "DOM" ? Math.max(MIN_SALARY_WON, rand(4, 20) * 10000000) : p.salaryWon;
      league.freeAgentPool.push({ player: p, askWon: ask, since: "개막 전" });
      i++;
    }
  } finally {
    state = prev;
  }
}

function setFreeAgentFilter(f) {
  freeAgentFilter = f;
  renderMarketTab();
}

function freeAgentRowHtml(p, extra, button, openFn = "") {
  const m = getPlayerOvrMetrics(p);
  const tag = isForeignPlayer(p) && aqNationOk(p) ? `<span class="fa-tag is-asia">FO/AQ 선택</span>` : p.asiaQuota ? `<span class="fa-tag is-asia">아시아쿼터</span>` : p.isForeign ? `<span class="fa-tag is-foreign">외국인</span>` : "";
  const keys = isPitcherPos(p.pos)
    ? `구위 ${toScale20To80(p.stuff)} · 제구 ${toScale20To80(p.control)} · 변화 ${toScale20To80(p.movement)}`
    : `컨택 ${toScale20To80(p.contact)} · 파워 ${toScale20To80(p.power)} · 선구 ${toScale20To80(p.eye)}`;
  return `<div class="fa-row">
    <div class="fa-main">
      <div>${openFn ? `<b class="clickable-name" role="button" tabindex="0" onclick="${openFn}">${esc(p.name)}</b>` : `<b>${esc(p.name)}</b>`} ${tag} <span class="sub-info">${p.pos} · ${p.age}세 · ${esc(p.nationality || "")}</span></div>
      <div class="sub-info">종합 ${m.current2080} (${m.currentStars}★) · ${keys}</div>
      <div class="sub-info">${extra}</div>
    </div>
    ${button}
  </div>`;
}

function renderFreeAgentMarket() {
  const team = getUserTeam();
  const regs = team.roster.filter(isRegularForeign);
  const asia = team.roster.filter(p => p.asiaQuota);
  const reserve = reserveCount(team);
  const room = getBudgetRoomWon(team);
  const status = `
    <div class="fa-status">
      <div>외국인 <b>${regs.length}/${FOREIGN_RULES.regularMax}</b> <span class="sub-info">(투 ${regs.filter(p => isPitcherPos(p.pos)).length} · 야 ${regs.filter(p => !isPitcherPos(p.pos)).length})</span> · 교체 남음 <b>${team.foreignSwapsLeft ?? 2}</b></div>
      <div>아시아쿼터 <b>${asia.length}/${FOREIGN_RULES.asiaMax}</b> · 교체 남음 <b>${team.asiaSwapsLeft ?? 1}</b> · 보류선수 <b>${reserve}/${RESERVE_LIST_LIMIT}</b></div>
      <div>예산 ${formatWon(team.budgetWon)} − 총연봉 ${formatWon(getTeamPayrollWon(team))} = 여유 <b class="${room < 0 ? "res-loss" : "money-pos"}">${formatWon(room)}</b>${team.releasePaidWon ? ` <span class="sub-info">(방출 잔여연봉 ${formatWon(team.releasePaidWon)} 차감 반영)</span>` : ""}</div>
      ${deficitStatusHtml(team) ? `<div class="res-loss">${esc(deficitStatusHtml(team))}</div>` : ""}
    </div>`;

  const wCtx = (state.waivers || []).length ? scoutCtx(team) : null;
  const waivers = (state.waivers || []).map((w, i) => {
    const mine = w.fromTeamId === team.id;
    const claimed = w.claims.includes(team.id);
    const pick = !mine && !claimed && isForeignPlayer(w.player) && aqNationOk(w.player);
    const btn = mine ? `<span class="sub-info">내가 방출</span>`
      : pick ? `<div class="ext-act"><button class="btn-sm" onclick="toggleWaiverClaim(${i}, 'FO')">FO로 클레임</button><button class="btn-sm" onclick="toggleWaiverClaim(${i}, 'AQ')">AQ로 클레임</button></div>`
      : `<button class="btn-sm ${claimed ? "is-on" : ""}" onclick="toggleWaiverClaim(${i})">${claimed ? `클레임 취소${w.userCtype ? ` (${w.userCtype})` : ""}` : "클레임"}</button>`;
    return freeAgentRowHtml(w.player, `원소속 ${esc(getTeamById(w.fromTeamId).name)} · 연봉 ${salaryText(w.player)} 승계 · 남은 ${w.daysLeft}일${mine || !wCtx ? "" : scoutTagHtml(team, w.player, wCtx)}`, btn, `openFaPlayerPage('WAIVER', ${i})`);
  }).join("") || `<div class="sub-info">웨이버 공시 중인 선수가 없습니다.</div>`;

  const filt = { ALL: () => true, P: p => isPitcherPos(p.pos), B: p => !isPitcherPos(p.pos), F: p => p.isForeign };
  const pool = (state.freeAgentPool || []).map((f, i) => ({ f, i })).filter(x => filt[freeAgentFilter](x.f.player))
    .sort((a, b) => {
      const pa = a.f.player, pb = b.f.player, ma = getPlayerOvrMetrics(pa), mb = getPlayerOvrMetrics(pb);
      switch (freeAgentSort) {
        case "POT": return mb.potential2080 - ma.potential2080 || mb.rawCurrentOvr - ma.rawCurrentOvr;
        case "AGE": return (pa.age || 0) - (pb.age || 0) || mb.rawCurrentOvr - ma.rawCurrentOvr;
        case "ASK_LO": return (a.f.askWon || 0) - (b.f.askWon || 0);
        case "ASK_HI": return (b.f.askWon || 0) - (a.f.askWon || 0);
        case "POS": return ROSTER_POS_ORDER_FA.indexOf(pa.pos) - ROSTER_POS_ORDER_FA.indexOf(pb.pos) || mb.rawCurrentOvr - ma.rawCurrentOvr;
        case "NAME": return String(pa.name).localeCompare(String(pb.name), "ko");
        default: return mb.rawCurrentOvr - ma.rawCurrentOvr;
      }
    });
  const faSearchKey = (f) => [f.player.name, f.player.pos, posKorean(f.player), f.player.nationality || "", typeof f.fromTeamId === "number" ? getTeamById(f.fromTeamId).name : ""].join(" ").toLowerCase();
  const pCtx = pool.length ? scoutCtx(team) : null;
  const poolHtml = pool.map(({ f, i }) => `<div data-fa-search="${esc(faSearchKey(f))}">` + freeAgentRowHtml(f.player, `희망 연봉 <b>${salaryText(f.player, f.askWon)}</b>${typeof f.fromTeamId === "number" ? ` · ${esc(getTeamById(f.fromTeamId).name)}에서 방출` : ""}${f.since ? ` · 시장 등록: ${esc(f.since)}` : ""}${pCtx ? scoutTagHtml(team, f.player, pCtx) : ""}`, `<div class="fa-act-col">${(rr => !rr ? "" : rr.teamId === team.id ? `<span class="sub-info">우리 보류권 ~${rr.until}</span><button class="btn-sub" onclick="freeReserveRights(${i})">보류권 풀기</button>` : `<span class="sub-info">${esc(getTeamById(rr.teamId).name)} 보류 ~${rr.until}</span><button class="btn-sub" onclick="buyReserveRights(${i})">보류권 해제 (${formatEokMan(reserveRightsFeeWon(f.player, f.askWon))})</button>`)(reserveRightsActive(f.player))}<button class="btn-main" onclick="openNegotiation('POOL', ${i})">협상</button>${isForeignPlayer(f.player) ? "" : `<button class="btn-sub" onclick="openPoolDevSign(${i})">육성 계약</button>`}</div>`, `openFaPlayerPage('POOL', ${i})`) + `</div>`).join("")
    || `<div class="sub-info">조건에 맞는 자유계약선수가 없습니다.</div>`;
  const fBtn = (k, label) => `<button class="${freeAgentFilter === k ? "btn-sm" : "btn-sub"}" onclick="setFreeAgentFilter('${k}')">${label}</button>`;

  const relOpts = team.roster.filter(p => p.level !== "IL")
    .sort((a, b) => getPlayerOvrMetrics(a).rawCurrentOvr - getPlayerOvrMetrics(b).rawCurrentOvr)
    .map(p => {
      const pay = calcReleasePayoutWon(p);
      return [p.id, `${p.name} (${p.pos} · ${p.age}세 · 종합 ${getPlayerOvrMetrics(p).current2080} · ${p.level}${p.contract && p.contract.isFA ? ` · FA 잔여 ${p.contract.years}년` : ""}) → 지급 ${formatWon(pay.total)}`];
    });

  byId("waiverMarketBox").innerHTML = `
    ${status}
    ${rightsOffersHtml()}
    <div class="section-title mt-10">🆓 자유계약선수</div>
    <div class="filter-row mb-8">${fBtn("ALL", "전체")}${fBtn("P", "투수")}${fBtn("B", "야수")}${fBtn("F", "외국인·아시아쿼터")}</div>
    <div class="filter-row mb-8 fa-search-row">
      <input type="search" id="faSearchInput" placeholder="이름 · 포지션 · 국적 · 원소속 검색" aria-label="자유계약선수 검색" value="${esc(freeAgentQuery)}" oninput="filterFreeAgentRows(this.value)">
      <select aria-label="자유계약선수 정렬" onchange="setFreeAgentSort(this.value)">${optionsHtml(FA_SORTS, freeAgentSort)}</select>
      <span class="sub-info" id="faPoolCount">${pool.length}명</span>
    </div>
    <div id="faPoolList">${poolHtml}</div>
    <div class="section-title mt-10">📋 웨이버 공시 중 <span class="sub-info">(${WAIVER_DAYS}일 · 성적 낮은 구단 우선)</span></div>
    ${waivers}
    <div class="section-title mt-10">✂️ 내 선수 방출</div>
    <div class="sub-info mb-6">방출하면 잔여 연봉을 지급해 예산이 줄어듭니다. FA 다년 계약 선수는 남은 계약 총액을 일시불로 지급합니다.</div>
    <select id="releasePlayerSelect" aria-label="방출할 선수">${optionsHtml(relOpts)}</select>
    <button class="btn-sub btn-block mt-6" onclick="releaseUserPlayer()">웨이버 공시 (방출)</button>
  `;
  if (freeAgentQuery) filterFreeAgentRows(freeAgentQuery);
}
const ROSTER_POS_ORDER_FA = ["SP", "RP", "CP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];

/* ==================== 구단 명성 ==================== */
// 0~100. 최근 3시즌 순위 30% · 우승 15% · 전통 15% · 올 시즌 승률 15% · 팬 관심도 15% · 재정 5% · 구장 5%
// 새 리그는 기록이 없어 '전통'(실제 구단 역사 느낌의 기본값) 비중이 큼. 시즌이 쌓일수록 실제 성적이 반영됨
const TEAM_LEGACY = [45, 70, 72, 55, 65, 50, 78, 82, 60, 52];

function getTeamPrestige(team) {
  const arch = (state.seasonArchives || []).slice(-3);
  const rankOf = a => { const r = (a.standings || []).find(x => x.name === team.name); return r ? r.rank : 5.5; };
  const rankScore = arch.length ? arch.reduce((s, a, i) => s + (11 - rankOf(a)) * (i + 1), 0) / arch.reduce((s, _, i) => s + (i + 1), 0) * 10 : 55;
  const titles = (state.seasonArchives || []).slice(-10).filter(a => a.champion === team.name).length;
  const titleScore = Math.min(100, 40 + titles * 20);
  const gp = (team.w || 0) + (team.l || 0);
  const pctScore = gp >= 10 ? Math.max(0, Math.min(100, 50 + (team.w / gp - 0.5) * 300)) : 50;
  const wealth = team.wealthTier === "HIGH" ? 85 : team.wealthTier === "LOW" ? 35 : 60;
  const stadium = Math.max(0, Math.min(100, ((team.stadiumCap || 20000) - 14000) / 120));
  const legacy = TEAM_LEGACY[team.id] ?? 55;
  const score = Math.round(rankScore * 0.3 + titleScore * 0.15 + legacy * 0.15 + pctScore * 0.15 + (team.fanInterest ?? 50) * 0.15 + wealth * 0.05 + stadium * 0.05);
  const grade = score >= 80 ? "S" : score >= 68 ? "A" : score >= 55 ? "B" : score >= 42 ? "C" : "D";
  return { score, grade };
}

// 명성에 따른 몸값 보정: 명성 높으면 덜 받아도 오고, 낮으면 더 요구 (명성 90 → -18%, 30 → +18%)
function prestigePriceFactor(team) {
  return 1 + (60 - getTeamPrestige(team).score) * 0.006;
}

function prestigeBadgeHtml(team) {
  const pr = getTeamPrestige(team);
  return `<span class="prestige-badge g-${pr.grade}">명성 ${pr.grade} · ${pr.score}</span>`;
}

/* ==================== FA 협상 ==================== */
// 자유계약선수(시즌 중)와 시즌 종료 후 FA 시장이 같은 협상 화면을 씀
// 선수의 실제 마지노선 = 희망 연봉 × 명성 보정 × 성격(0.88~1.0)
// 규칙: 하루 3번까지 제안 · 첫 제안일부터 3일(최대 9번) 안에 합의 못 하면 선수가 협상 파기
//       명성이 낮으면 3일 전에 먼저 파기할 수 있고, 명성이 높거나 금액 차이가 작으면 선수가 기한을 연장해 주기도 함
//       구단(유저)도 언제든 협상을 포기할 수 있음
const NEG_OFFERS_PER_DAY = 3;
const NEG_WINDOW_DAYS = 3;
let negCtx = null; // { source: "POOL"|"FA", idx, entry }

function calDay() { return state.calendarDay || 0; }

function getNegEntry(source, idx) {
  if (source === "EXT") { relinkExtensionRequests(); return (state.extensionRequests || [])[idx]; }
  return source === "FA" ? (state.freeAgents || [])[idx] : (state.freeAgentPool || [])[idx];
}

function ensureNegState(entry) {
  if (typeof entry.personality !== "number") entry.personality = 0.88 + Math.random() * 0.12;
  if (typeof entry.mood !== "number") entry.mood = 0; // 낮은 제안을 받을수록 +3%씩 더 요구
  if (!entry.askYears) entry.askYears = 1;
  if (!Array.isArray(entry.negLog)) entry.negLog = [];
}

function negOffersLeftToday(entry) {
  return entry.offerDay === calDay() ? Math.max(0, NEG_OFFERS_PER_DAY - (entry.offersToday || 0)) : NEG_OFFERS_PER_DAY;
}

function negDeadlineDay(entry) {
  return entry.negStartDay == null ? null : entry.negStartDay + NEG_WINDOW_DAYS - 1 + (entry.extDays || 0);
}

function negLockText(entry) {
  if (entry.userQuit) return "구단이 협상 포기";
  if (entry.lockedUntil && calDay() < entry.lockedUntil) return entry.lockedUntil > 99999 ? "선수가 협상 파기" : `협상 거부 ${entry.lockedUntil - calDay()}일`;
  return "";
}

// 제안 가치 = 계약금 × 1.05(먼저 받는 돈이라 조금 더 쳐줌) + 연봉 × 연수
// 선수가 원하는 가치 = (희망 계약금 + 희망 연봉 × 희망 연수) × 명성 보정 × 성격 × 기분
//   희망보다 길게 주면 늘어난 1년당 연봉의 60%만 더 요구(안정성 선호), 짧게 주면 1년당 5%씩 더 요구
const NEG_MAX_YEARS = 10;
// 국내 선수 비FA 다년계약(재계약 요청·다년계약 탭)은 계약금 불가 · 외국인 재계약은 가능
function negNoBonusEntry(source, entry) { return source === "EXT" && !(entry && entry.foreign); }
const negNoBonus = () => !!negCtx && negNoBonusEntry(negCtx.source, negCtx.entry);
function negOfferValue(bonusWon, salaryWon, years, o = {}, p = null) {
  // 옵션 가치: 성적 옵션은 '금액 × 달성 예상 확률', 연장 옵션(N+M)의 M년은 연봉의 45%로 쳐줌
  const inc = p ? incentiveValuePerYear(p, o.incentives) : 0;
  return Math.round((bonusWon || 0) * 1.05 + salaryWon * years + inc * years + (o.optYears || 0) * salaryWon * 0.45);
}

/* ---------- FA 계약 옵션 ----------
   1) 성적 인센티브: 매 시즌 조건 달성 시 지급 (타자 120경기 또는 400타수 / 선발 144이닝 / 불펜 50경기 또는 60이닝)
   2) N+M년 옵션: 기본 N년 마지막 시즌에 같은 조건을 채우면 같은 연봉으로 M년 자동 연장
   3) 선수 옵트아웃: 정한 시즌이 끝난 뒤 선수가 계약을 깨고 FA로 나갈 수 있음 (선수가 좋아해서 요구액 6% ↓) */
const OPTOUT_DISCOUNT = 0.94;

// 성적 옵션(인센티브): 항목을 고르고 목표 숫자를 직접 정함 (± 버튼)
// exp: 이 선수의 예상 기록(능력치 기반), spread: 기록 편차 → 목표가 높을수록 달성 예상 확률이 떨어짐
const r20 = v => toScale20To80(v || 50);
const INCENTIVE_CLAUSES = [
  { key: "g", who: "BAT", label: "경기 출장", unit: "경기", def: 120, step: 5, min: 50, max: 144, get: s => s.g || 0, exp: (p, o) => 100 + (o - 50) * 1.5, spread: 15 },
  { key: "ab", who: "BAT", label: "타수", unit: "타수", def: 450, step: 10, min: 200, max: 600, get: s => s.ab || 0, exp: (p, o) => 380 + (o - 50) * 6, spread: 50 },
  { key: "avg", who: "BAT", label: "타율 (400타수 이상)", unit: "", def: 300, step: 5, min: 250, max: 380, fmt: v => `.${String(v).padStart(3, "0")}`, get: s => (s.ab || 0) >= 400 ? Math.round((s.h || 0) / s.ab * 1000) : 0, exp: p => 265 + (r20(p.contact) - 50) * 2.5, spread: 20 },
  { key: "hr", who: "BAT", label: "홈런", unit: "개", def: 20, step: 1, min: 5, max: 50, get: s => s.hr || 0, exp: p => 8 + (r20(p.power) - 50) * 0.6, spread: 5 },
  { key: "rbi", who: "BAT", label: "타점", unit: "타점", def: 80, step: 5, min: 30, max: 130, get: s => s.rbi || 0, exp: (p, o) => 55 + (o - 50) * 2, spread: 15 },
  { key: "ip", who: "SP", label: "투구 이닝", unit: "이닝", def: 144, step: 5, min: 80, max: 200, get: s => Math.floor((s.ipOuts || 0) / 3), exp: (p, o) => 135 + (o - 50) * 1.5, spread: 15 },
  { key: "w", who: "SP", label: "승리", unit: "승", def: 10, step: 1, min: 5, max: 20, get: s => s.w || 0, exp: (p, o) => 8 + (o - 50) * 0.25, spread: 3 },
  { key: "k", who: "SP", label: "탈삼진", unit: "개", def: 150, step: 10, min: 80, max: 250, get: s => s.k || 0, exp: p => 120 + (r20(p.stuff) - 50) * 3, spread: 20 },
  { key: "era", who: "SP", label: "평균자책 (100이닝 이상)", unit: "이하", def: 350, step: 10, min: 200, max: 500, lowerBetter: true, fmt: v => (v / 100).toFixed(2), get: s => (s.ipOuts || 0) >= 300 ? Math.round((s.er || 0) * 2700 / s.ipOuts) : 99999, exp: (p, o) => 450 - (o - 50) * 6, spread: 50 },
  { key: "rg", who: "RP", label: "등판", unit: "경기", def: 50, step: 5, min: 30, max: 80, get: s => s.g || 0, exp: (p, o) => 45 + (o - 50) * 0.6, spread: 10 },
  { key: "hld", who: "RP", label: "홀드", unit: "홀드", def: 20, step: 1, min: 5, max: 40, get: s => s.hld || 0, exp: (p, o) => 12 + (o - 50) * 0.3, spread: 6 },
  { key: "sv", who: "RP", label: "세이브", unit: "세이브", def: 20, step: 1, min: 5, max: 45, get: s => s.sv || 0, exp: (p, o) => 10 + (o - 50) * 0.5, spread: 7 },
  { key: "mvp", who: "ALL", label: "정규시즌 MVP", unit: "", noTarget: true, get: (s, p, year) => (p.awards || []).includes(`${year} KBO 정규시즌 MVP`) ? 1 : 0, exp: (p, o) => 0, spread: 1 }
];
function incentiveDef(key) { return INCENTIVE_CLAUSES.find(x => x.key === key); }
function incentiveClausesFor(p) {
  const who = !isPitcherPos(p.pos) ? "BAT" : p.pos === "SP" ? "SP" : "RP";
  return INCENTIVE_CLAUSES.filter(c => c.who === who || c.who === "ALL");
}
function incentiveTargetText(x) {
  const d = incentiveDef(x.key);
  if (!d) return x.key;
  if (d.noTarget) return d.label;
  const v = d.fmt ? d.fmt(x.target) : x.target;
  return `${d.label} ${v}${d.unit ? (d.lowerBetter ? " " + d.unit : d.unit + " 이상") : " 이상"}`;
}
function incentiveMet(x, p, stats, year) {
  const d = incentiveDef(x.key);
  if (!d) return false;
  const v = d.get(stats || {}, p, year);
  if (d.noTarget) return v > 0;
  return d.lowerBetter ? v <= x.target : v >= x.target;
}
function incentiveChance(p, x) {
  const d = incentiveDef(x.key);
  if (!d) return 0;
  const ovr = getPlayerOvrMetrics(p).current2080;
  if (d.noTarget) return Math.max(0.01, Math.min(0.3, 0.01 + Math.max(0, ovr - 60) * 0.012));
  const e = d.exp(p, ovr);
  const z = (d.lowerBetter ? (x.target - e) : (e - x.target)) / d.spread;
  return Math.max(0.01, Math.min(0.95, 1 / (1 + Math.exp(-1.7 * z))));
}
// 선수가 쳐주는 연간 인센티브 가치 = Σ 금액 × 달성 예상 확률
function incentiveValuePerYear(p, list) {
  return (list || []).reduce((a, x) => a + x.amountWon * incentiveChance(p, x), 0);
}
function incentiveMaxPerYear(list) { return (list || []).reduce((a, x) => a + x.amountWon, 0); }
function contractConditionMet(p, stats) {
  const s = stats || {};
  if (isPitcherPos(p.pos)) {
    if (p.pos === "SP") return (s.ipOuts || 0) >= 432;
    return (s.g || 0) >= 50 || (s.ipOuts || 0) >= 180;
  }
  return (s.g || 0) >= 120 || (s.ab || 0) >= 400;
}
function contractConditionText(p) {
  if (isPitcherPos(p.pos)) return p.pos === "SP" ? "규정이닝(144이닝)" : "50경기 또는 60이닝";
  return "120경기 또는 400타수";
}
function contractOptionText(c) {
  if (!c) return "";
  const parts = [];
  if (c.incentiveWon) parts.push(`인센티브 연 ${formatEokMan(c.incentiveWon)}`);
  if ((c.incentives || []).length) parts.push(`성적 옵션 ${c.incentives.length}개 (연 최대 ${formatEokMan(incentiveMaxPerYear(c.incentives))})`);
  if (c.optYears) parts.push(`+${c.optYears}년 연장 옵션`);
  if (c.optOutAfter) parts.push(`${c.optOutAfter}년 후 옵트아웃`);
  return parts.join(" · ");
}

// 시즌 종료 처리(스탯 초기화 전 호출): 인센티브 지급액 반환, 연장 옵션/옵트아웃 판정
function processContractOptionsAtSeasonEnd(team, p, expiringIds) {
  const c = p.contract;
  if (!c) return 0;
  const met = contractConditionMet(p, p.stats);
  let pay = 0;
  if (c.incentiveWon && met) pay += c.incentiveWon;
  const hit = (c.incentives || []).filter(x => incentiveMet(x, p, p.stats, state.seasonYear - 1));
  hit.forEach(x => { pay += x.amountWon; });
  if (pay && team.isUser) pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name} 성적 옵션 달성${hit.length ? ` (${hit.map(incentiveTargetText).join(", ")})` : ""}`, 금액: formatWon(pay), 출신지역: "", 출신고: "", 출신대: "" });
  c.elapsed = (c.elapsed || 0) + 1;
  // 옵트아웃: 정한 시즌 뒤, 잘한 선수일수록 나갈 확률↑
  if (c.optOutAfter && c.elapsed === c.optOutAfter && c.years > 1) {
    const m = getPlayerOvrMetrics(p);
    const chance = Math.max(0.05, Math.min(0.85, (m.current2080 - 45) * 0.04 + (met ? 0.15 : -0.1)));
    if (Math.random() < chance) {
      c.years = 1; c.isFA = true; c.optYears = 0; c.optOutAfter = 0;
      expiringIds.add(p.id);
      p.optedOut = true;
      pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name}(${p.pos}) 옵트아웃 행사 → FA`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    } else {
      c.optOutAfter = 0;
      if (team.isUser) pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name} 옵트아웃 포기, 잔류`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    }
  }
  // N+M: 기본 계약 마지막 시즌에 조건 달성 시 연장 (years가 1→ 다음 처리에서 만료되므로 여기서 늘려 둠)
  if (c.optYears && c.years === 1 && !p.optedOut) {
    if (met) {
      c.years = c.optYears + 1; // 아래 연수 차감에서 1 줄어듦
      pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name} ${c.optYears}년 연장 옵션 발동`, 금액: salaryText(p), 출신지역: "", 출신고: "", 출신대: "" });
      c.optYears = 0;
    } else {
      if (team.isUser) pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name} 연장 옵션 조건 미달 → 계약 만료`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
      c.optYears = 0;
    }
  }
  p.optedOut = false;
  return pay;
}
function negRequiredTotal(entry, team, years) {
  const rivalBids = entry.source === "FA" ? Math.min(0.12, (entry.interest || []).length * 0.03) : 0;
  const k = prestigePriceFactor(team) * entry.personality * (1 + entry.mood + rivalBids);
  const ay = entry.askYears || 1;
  const ab = entry.askBonusWon || 0;
  const optOutAdj = negCtx && negCtx.optOutAfter ? OPTOUT_DISCOUNT : 1;
  if (years >= ay) return Math.round(optOutAdj * k * (ab + entry.askWon * (ay + (years - ay) * 0.6)));
  return Math.round(optOutAdj * k * (ab * years / ay + entry.askWon * years * (1 + 0.05 * (ay - years))));
}

function negBreakOff(entry, text) {
  entry.negLog.push({ who: "them", text });
  // FA 시장은 이번 오프시즌 내내, 자유계약선수는 30일 동안 다시 협상 불가
  entry.lockedUntil = entry.source === "FA" || entry.source === "EXT" ? 999999 : calDay() + 30;
  if (entry.source === "EXT") entry.player.loyalty = Math.max(0, getLoyalty(entry.player) - 10);
  entry.negStartDay = null;
  entry.extDays = 0;
}

// 매일: 협상 기한 확인 → 파기 또는 연장
function processNegotiationWindows() {
  const team = getUserTeam();
  if (!team) return;
  const pr = getTeamPrestige(team).score;
  [...(state.freeAgents || []), ...(state.freeAgentPool || []), ...(state.extensionRequests || [])].forEach(e => {
    if (!e || e.negStartDay == null) return;
    const dl = negDeadlineDay(e);
    if (calDay() <= dl) return;
    const lastRatio = e.lastRatio || 0;
    const extendChance = (e.extended ? 0 : 1) * Math.max(0, Math.min(0.85, 0.1 + (pr - 55) * 0.01 + (lastRatio >= 0.9 ? 0.35 : lastRatio >= 0.8 ? 0.15 : 0)));
    if (Math.random() < extendChance) {
      const add = rand(1, 2);
      e.extDays = (e.extDays || 0) + add;
      e.extended = true;
      e.negLog.push({ who: "them", text: `${team.name}에 관심이 있어서 협상 기한을 ${add}일 연장하겠습니다.` });
      pushLeagueNews("계약", { 팀: team.name, 선수: `${e.player.name} 측 협상 기한 ${add}일 연장`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    } else {
      negBreakOff(e, `${NEG_WINDOW_DAYS}일 동안 합의하지 못했습니다. 협상을 여기서 끝내겠습니다. (선수 측 협상 파기)`);
      pushLeagueNews("계약", { 팀: team.name, 선수: `${e.player.name} 측 협상 파기`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    }
  });
}

function openNegotiation(source, idx) {
  const team = getUserTeam();
  const entry = getNegEntry(source, idx);
  if (!entry) return;
  entry.source = source;
  ensureNegState(entry);
  if (isUnhappyWith(entry.player, team.id)) { notify(unhappyRefuseText(entry.player)); return; }
  if (source !== "EXT" && isInDeficit(team)) { notify(deficitBlockText(team)); return; }
  const lock = negLockText(entry);
  if (lock) { notify(`${entry.player.name}: ${lock}. 지금은 협상할 수 없습니다.`); return; }
  let ctype = null;
  if (source !== "EXT") { const rb = reserveRightsBlock(team, entry.player); if (rb) { notify(rb); return; } }
  let check = source === "EXT" ? { ok: true } : canSignPlayer(team, entry.player);
  if (isForeignPlayer(entry.player)) {
    ctype = foreignContractType(entry.player);
    if (source !== "EXT") {
      check = checkForeignType(team, entry.player, ctype);
      const alt = ctype === "AQ" ? "FO" : "AQ";
      if (!check.ok) { const c2 = checkForeignType(team, entry.player, alt); if (c2.ok) { ctype = alt; check = c2; } }
    }
  }
  if (!check.ok) { notify(check.reason); return; }
  if (negNoBonusEntry(source, entry) && entry.askBonusWon) { // 예전 세이브: 요구 계약금을 연봉으로 환산
    entry.askWon = Math.round((entry.askWon + entry.askBonusWon / Math.max(1, entry.askYears || 1)) / 1000000) * 1000000;
    entry.askBonusWon = 0; entry.lastBonusWon = 0;
  }
  negCtx = { ctype, source, idx, entry, offerWon: roundSalaryFor(entry.player, entry.lastCounterWon || entry.askWon), bonusWon: entry.lastBonusWon ?? (entry.askBonusWon || 0), years: entry.lastYears || entry.askYears, incentives: (entry.lastIncentives || []).map(x => ({ ...x })), optYears: entry.lastOptYears || 0, optOutAfter: entry.lastOptOut || 0 };
  renderNegotiation();
  byId("actionModalBackdrop").style.display = "flex";
}

// 연봉 ±100만/1000만/1억 (단위: 만원)
function negSetOffer(deltaMan) {
  if (!negCtx) return;
  negCtx.offerWon = Math.max(MIN_SALARY_WON, roundSalaryFor(negCtx.entry.player, negCtx.offerWon + Math.round(deltaMan * 10000)));
  renderNegotiation();
}

// 금액 직접 입력: 국내 선수는 만원, 외국인은 만 달러 단위
function negManualInputHtml(kind, won, usd) {
  const v = usd ? Math.round(won / (10000 * USD_KRW) * 10) / 10 : Math.round(won / 10000);
  return `<div class="neg-manual"><input type="number" inputmode="decimal" min="0" step="${usd ? "0.1" : "100"}" value="${v}" aria-label="${kind === "BONUS" ? "계약금" : "연봉"} 직접 입력" onchange="negSetExact('${kind}', this.value)" onkeydown="if(event.key==='Enter'){this.blur();}" /><span>${usd ? "만 달러" : "만원"}</span></div>`;
}
function negSetExact(kind, raw) {
  if (!negCtx) return;
  const v = parseFloat(String(raw).replace(/,/g, ""));
  if (!Number.isFinite(v) || v < 0) { renderNegotiation(); return; }
  const usd = isForeignPlayer(negCtx.entry.player);
  const won = Math.round(v * 10000 * (usd ? USD_KRW : 1));
  if (kind === "BONUS") negCtx.bonusWon = negNoBonus() ? 0 : Math.max(0, Math.round(won / 1000000) * 1000000);
  else negCtx.offerWon = Math.max(MIN_SALARY_WON, roundSalaryFor(negCtx.entry.player, won));
  renderNegotiation();
}
// 계약금 ±1000만 (단위: 만원)
function negSetBonus(deltaMan) {
  if (!negCtx) return;
  negCtx.bonusWon = negNoBonus() ? 0 : Math.max(0, negCtx.bonusWon + Math.round(deltaMan * 10000));
  renderNegotiation();
}

function negSetYears(y) {
  if (!negCtx) return;
  negCtx.years = y;
  if (negCtx.optOutAfter >= y) negCtx.optOutAfter = 0;
  renderNegotiation();
}
function negAddIncentive(key) {
  if (!negCtx || !key) return;
  if (!incentiveClausesFor(negCtx.entry.player).some(c => c.key === key)) return;
  negCtx.incentives = negCtx.incentives || [];
  const d = incentiveDef(key);
  if (!negCtx.incentives.some(x => x.key === key)) negCtx.incentives.push({ key, target: d.def || 0, amountWon: 50000000 });
  renderNegotiation();
}
function negSetIncentiveAmt(key, deltaMan) {
  if (!negCtx) return;
  const x = (negCtx.incentives || []).find(i => i.key === key);
  if (x) x.amountWon = Math.max(10000000, x.amountWon + deltaMan * 10000);
  renderNegotiation();
}
function negSetIncentiveTarget(key, dir) {
  if (!negCtx) return;
  const x = (negCtx.incentives || []).find(i => i.key === key);
  const d = incentiveDef(key);
  if (!x || !d || d.noTarget) return;
  x.target = Math.max(d.min, Math.min(d.max, x.target + dir * d.step));
  renderNegotiation();
}
function negRemoveIncentive(key) {
  if (!negCtx) return;
  negCtx.incentives = (negCtx.incentives || []).filter(i => i.key !== key);
  renderNegotiation();
}
function negSetOptYears(m) { if (!negCtx) return; negCtx.optYears = m; renderNegotiation(); }
function negSetOptOut(k) { if (!negCtx) return; negCtx.optOutAfter = k; renderNegotiation(); }

function negLogHtml(log) {
  return `<div class="neg-log">${(log || []).map(l => `<div class="neg-msg ${l.who}">${esc(l.text)}</div>`).join("")}</div>`;
}

function renderNegotiation() {
  const team = getUserTeam();
  const { entry } = negCtx;
  const p = entry.player;
  const m = getPlayerOvrMetrics(p);
  const room = getBudgetRoomWon(team);
  const isFA = negCtx.source === "FA";
  const usd = isForeignPlayer(p);
  const keys = isPitcherPos(p.pos)
    ? `구위 ${toScale20To80(p.stuff)} · 제구 ${toScale20To80(p.control)} · 변화 ${toScale20To80(p.movement)}`
    : `컨택 ${toScale20To80(p.contact)} · 파워 ${toScale20To80(p.power)} · 선구 ${toScale20To80(p.eye)}`;
  const total = negCtx.bonusWon + negCtx.offerWon * negCtx.years;
  const optMax = incentiveMaxPerYear(negCtx.incentives) * (negCtx.years + (negCtx.optYears || 0)) + (negCtx.optYears || 0) * negCtx.offerWon;
  const incRows = (negCtx.incentives || []).map(x => {
    const def = incentiveDef(x.key);
    const ch = Math.round(incentiveChance(p, x) * 100);
    return `<div class="inc-row">
      <div class="inc-name"><b>${esc(incentiveTargetText(x))}</b> <span class="sub-info">달성 예상 <b class="${ch >= 60 ? "money-pos" : ch < 25 ? "res-loss" : ""}">${ch}%</b></span></div>
      ${def && !def.noTarget ? `<div class="inc-ctrl mb-6">
        <span class="sub-info inc-lbl">목표</span>
        <button class="btn-sub" onclick="negSetIncentiveTarget('${x.key}', -1)">−</button>
        <span class="inc-amt">${def.fmt ? def.fmt(x.target) : x.target}${def.unit && !def.lowerBetter ? def.unit : ""}</span>
        <button class="btn-sub" onclick="negSetIncentiveTarget('${x.key}', 1)">+</button>
        <span class="inc-lbl"></span>
      </div>` : ""}
      <div class="inc-ctrl">
        <button class="btn-sub" onclick="negSetIncentiveAmt('${x.key}', ${usd ? -USD_KRW * 5 : -1000})">${usd ? "-5만$" : "-1000만"}</button>
        <span class="inc-amt">${negMoney(x.amountWon)}</span>
        <button class="btn-sub" onclick="negSetIncentiveAmt('${x.key}', ${usd ? USD_KRW * 5 : 1000})">${usd ? "+5만$" : "+1000만"}</button>
        <button class="btn-sub inc-del" aria-label="삭제" onclick="negRemoveIncentive('${x.key}')">✕</button>
      </div>
    </div>`;
  }).join("");
  const incLeft = incentiveClausesFor(p).filter(c => !(negCtx.incentives || []).some(x => x.key === c.key));
  const thisYear = negCtx.bonusWon + negCtx.offerWon;
  const askTotal = (entry.askBonusWon || 0) + entry.askWon * entry.askYears;
  const left = negOffersLeftToday(entry);
  const dl = negDeadlineDay(entry);
  const windowText = dl == null ? `첫 제안부터 ${NEG_WINDOW_DAYS}일 안에 합의해야 합니다 (하루 ${NEG_OFFERS_PER_DAY}번)` : (dl - calDay() <= 0 ? "<b class='res-loss'>오늘이 협상 마지막 날</b>" : `협상 마감까지 <b>${dl - calDay() + 1}</b>일 (오늘 포함)`) + (entry.extended ? " · 선수가 기한 연장함" : "");
  const yearBtns = Array.from({ length: NEG_MAX_YEARS }, (_, k) => k + 1)
    .map(y => `<button class="${negCtx.years === y ? "btn-sm" : "btn-sub"}" onclick="negSetYears(${y})">${y}년</button>`).join("");
  const isExt = negCtx.source === "EXT";
  setText("actionModalTitle", `${isExt ? (entry.foreign ? "외국인 재계약" : "재계약") : isFA ? "FA" : "자유계약선수"} 협상 · ${p.name}`);
  setHtml("actionModalBody", `
    <div class="neg-card">
      ${isExt && entry.foreign ? `<div class="sub-info">외국인 재계약 · 지난 시즌 ${esc(foreignLastSeasonText(p))} · 현재 연봉 ${salaryText(p)} · 보류 마감 <b>${esc(entry.deadlineLabel || "")}</b>${entry.abroad ? ` · <span class="res-loss">${esc(entry.abroad)} 구단 관심</span>` : ""}</div>`
        : isExt ? `<div class="sub-info">충성도 <b>${getLoyalty(p)}</b> · 먼저 재계약을 요청한 선수라 덜 받고도 남으려 합니다 (홈 디스카운트)</div>` : ""}
      <div><b>${esc(p.name)}</b> ${isFA ? `<span class="fa-tag is-asia">FA ${entry.grade || "B"}등급</span>` : ""} <span class="sub-info">${p.pos} · ${p.age}세 · ${esc(p.nationality || "")}</span></div>
      <div class="sub-info">종합 ${m.current2080} (${m.currentStars}★) · ${keys}</div>
      <div>희망: ${entry.askBonusWon ? `계약금 <b>${negMoney(entry.askBonusWon)}</b> + ` : ""}연봉 <b>${negMoney(entry.askWon)}</b> × ${entry.askYears}년 <span class="sub-info">(총액 ${negMoney(askTotal)})</span>${isFA && (entry.interest || []).length ? ` <span class="res-loss">· 경쟁 구단 ${(entry.interest || []).length}곳</span>` : ""}</div>
    </div>
    ${scoutVerdictHtml(team, p, isExt)}
    ${playerRecordPanelHtml(p, state.teams.find(t => t.roster.includes(p)) || null, false)}
    <div class="neg-row">${prestigeBadgeHtml(team)}</div>
    <div class="neg-row sub-info">${windowText}</div>
    <div class="neg-row sub-info">예산 여유 ${formatWon(room)} · 오늘 남은 제안 <b>${left}</b> / ${NEG_OFFERS_PER_DAY}</div>
    <div class="neg-offer">
      ${negCtx.ctype ? negCtypeHtml(team, p, isExt, entry.foreign) : ""}
      <div class="neg-label">계약 기간</div>
      <div class="neg-years">${yearBtns}</div>
      ${negNoBonus() ? `<div class="sub-info mt-8">비FA 다년계약은 계약금을 줄 수 없어요. 연봉으로만 조율합니다.</div>` : `<div class="neg-bonus-block">
      <div class="neg-label mt-8">계약금</div>
      <div class="neg-amount sm">${negMoney(negCtx.bonusWon)}</div>
      ${negManualInputHtml("BONUS", negCtx.bonusWon, usd)}
      <div class="neg-steps">
        ${usd ? `<button class="btn-sub" onclick="negSetBonus(-${USD_KRW})">-1만$</button>
        <button class="btn-sub" onclick="negSetBonus(-${USD_KRW * 5})">-5만$</button>` : `<button class="btn-sub" onclick="negSetBonus(-500)">-500만</button>
        <button class="btn-sub" onclick="negSetBonus(-1000)">-1000만</button>`}
      </div>
      <div class="neg-steps mt-6">
        ${usd ? `<button class="btn-sub" onclick="negSetBonus(${USD_KRW})">+1만$</button>
        <button class="btn-sub" onclick="negSetBonus(${USD_KRW * 5})">+5만$</button>` : `<button class="btn-sub" onclick="negSetBonus(500)">+500만</button>
        <button class="btn-sub" onclick="negSetBonus(1000)">+1000만</button>`}
      </div></div>`}
      <div class="neg-label mt-8">연봉 (1년)</div>
      <div class="neg-amount">${negMoney(negCtx.offerWon)}</div>
      ${negManualInputHtml("SALARY", negCtx.offerWon, usd)}
      <div class="neg-steps">
        ${(usd ? [[-1, "-1만$"], [-5, "-5만$"], [-10, "-10만$"]].map(([d, l]) => [d * USD_KRW, l]) : [[-100, "-100만"], [-1000, "-1000만"], [-10000, "-1억"]]).map(([d, l]) => `<button class="btn-sub" onclick="negSetOffer(${d})">${l}</button>`).join("")}
      </div>
      <div class="neg-steps mt-6">
        ${(usd ? [[1, "+1만$"], [5, "+5만$"], [10, "+10만$"]].map(([d, l]) => [d * USD_KRW, l]) : [[100, "+100만"], [1000, "+1000만"], [10000, "+1억"]]).map(([d, l]) => `<button class="btn-sub" onclick="negSetOffer(${d})">${l}</button>`).join("")}
      </div>
      <details class="neg-opts" ${(negCtx.incentives || []).length || negCtx.optYears || negCtx.optOutAfter || negCtx.optsOpen ? "open" : ""} ontoggle="if(negCtx)negCtx.optsOpen=this.open">
        <summary>옵션 ${contractOptionText(negCtx) ? `<span class="sub-info">· ${contractOptionText(negCtx)}</span>` : `<span class="sub-info">(선택)</span>`}</summary>
        <div class="neg-label mt-6">성적 옵션 (항목 · 목표 숫자 · 금액을 정함 · 매 시즌 달성 시 지급)</div>
        ${incRows}
        ${incLeft.length ? `<select class="inc-add" aria-label="성적 옵션 추가" onchange="negAddIncentive(this.value)">
          <option value="">+ 성적 옵션 추가…</option>
          ${incLeft.map(c => `<option value="${c.key}">${esc(c.label)}</option>`).join("")}
        </select>` : ""}
        ${(negCtx.incentives || []).length ? `<div class="sub-info mt-6">성적 옵션 연 최대 ${negMoney(incentiveMaxPerYear(negCtx.incentives))} · 선수 체감 가치 연 ${negMoney(incentiveValuePerYear(p, negCtx.incentives))}</div>` : ""}
        <div class="neg-label mt-8">연장 옵션 (${negCtx.years}+M년 · 마지막 해 ${contractConditionText(p)} 달성 시 자동 연장)</div>
        <div class="neg-steps">${[0, 1, 2, 3].map(m => `<button class="${(negCtx.optYears || 0) === m ? "btn-sm" : "btn-sub"}" onclick="negSetOptYears(${m})">${m ? `+${m}년` : "없음"}</button>`).join("")}</div>
        <div class="neg-label mt-8">선수 옵트아웃 (그 시즌 뒤 선수가 FA로 나갈 수 있음 · 선수 요구 6%↓)</div>
        <div class="neg-steps">${[0, ...Array.from({ length: Math.max(0, negCtx.years - 1) }, (_, k) => k + 1)].slice(0, 6).map(k => `<button class="${(negCtx.optOutAfter || 0) === k ? "btn-sm" : "btn-sub"}" onclick="negSetOptOut(${k})">${k ? `${k}년 후` : "없음"}</button>`).join("")}</div>
        <div class="sub-info mt-6">선수는 성적 옵션을 '금액 × 달성 예상 확률', 연장 옵션 연봉을 45% 가치로 계산합니다.</div>
      </details>
      ${negCtx.ctype === "AQ" ? `<div class="sub-info">AQ 연간 총액(계약금+연봉+옵션 최대) <b class="${aqYearTotalWon(negCtx) > FOREIGN_RULES.asiaMaxSalaryWon ? "res-loss" : "money-pos"}">${negMoney(aqYearTotalWon(negCtx))}</b> / 상한 ${negMoney(FOREIGN_RULES.asiaMaxSalaryWon)}</div>` : ""}
      <div class="neg-total mt-8">${negCtx.ctype ? `<span class="fa-tag ${negCtx.ctype === "AQ" ? "is-asia" : ""}">${negCtx.ctype}</span> ` : ""}보장 총액 <b>${negMoney(total)}</b>${optMax ? ` · 옵션 포함 최대 <b>${negMoney(total + optMax)}</b>` : ""} <span class="sub-info">(${negCtx.years}${negCtx.optYears ? `+${negCtx.optYears}` : ""}년 · ${negNoBonus() ? "" : `계약금 ${negMoney(negCtx.bonusWon)} + `}연봉 ${negMoney(negCtx.offerWon)} × ${negCtx.years})</span></div>
      <div class="sub-info">올해 지출 ${negMoney(thisYear)}${thisYear > room ? ` <span class="res-loss">(올해 예산 여유 초과)</span>` : ""}</div>
    </div>
    ${negLogHtml(entry.negLog)}
    <button class="btn-main btn-block mt-6" ${left ? "" : "disabled"} onclick="negSubmit()">${left ? "제안하기" : "오늘 제안 횟수를 다 썼습니다 (플레이 볼! 후 다시)"}</button>
    <button class="btn-danger btn-block mt-6" onclick="negQuit()">협상 포기</button>
  `);
}

function negCtypeHtml(team, p, isExt, foreignResign = false) {
  const aq = checkForeignType(team, p, "AQ"), fo = checkForeignType(team, p, "FO");
  const b = (t, chk) => `<button class="${negCtx.ctype === t ? "btn-sm" : "btn-sub"}" ${chk.ok ? "" : "disabled"} onclick="negSetCtype('${t}')">${contractTypeLabel(t)}</button>`;
  const notes = [];
  if (!fo.ok) notes.push(`FO 불가: ${fo.reason}`);
  if (!aq.ok) notes.push(`AQ 불가: ${aq.reason}`);
  return `<div class="neg-label">계약 구분</div>
    <div class="neg-steps">${b("FO", fo)}${b("AQ", aq)}</div>
    <div class="sub-info mb-6">${isExt ? `현재 ${foreignContractType(p)} · 바꾸면 ${foreignResign ? "이번 재계약부터" : "다음 시즌 계약부터"} 적용<br>` : ""}AQ 조건: ${ASIA_QUOTA_NATIONS.join("·")} 국적 · 팀당 1명 · 연간 총액(계약금+연봉+옵션) ${negMoney(FOREIGN_RULES.asiaMaxSalaryWon)} 이하${notes.length ? `<br><span class="res-loss">${esc(notes.join(" / "))}</span>` : ""}</div>`;
}

// 구단(유저) 측 협상 포기
function negQuit() {
  if (!negCtx) return;
  const { entry } = negCtx;
  entry.negLog.push({ who: "me", text: "구단: 이번 협상은 여기까지 하겠습니다. (구단 측 협상 포기)" });
  entry.userQuit = true;
  entry.negStartDay = null;
  saveToStorage();
  setHtml("actionModalBody", negLogHtml(entry.negLog) + `<div class="sub-info mt-6">협상을 포기했습니다. ${entry.source === "FA" ? "이번 FA 시장에서는" : "이 선수와는"} 다시 협상할 수 없습니다.</div>`);
  negCtx = null;
  renderAll();
}

function negSubmit() {
  if (!negCtx) return;
  const team = getUserTeam();
  const { entry } = negCtx;
  if (!negOffersLeftToday(entry)) return;
  if (negCtx.source !== "EXT" && isInDeficit(team)) { notify(deficitBlockText(team)); return; }
  if (negCtx.ctype === "AQ" && aqYearTotalWon(negCtx) > FOREIGN_RULES.asiaMaxSalaryWon) {
    notify(`아시아쿼터(AQ)는 연간 계약금+연봉+옵션 합계가 ${negMoney(FOREIGN_RULES.asiaMaxSalaryWon)}를 넘을 수 없습니다.`); return;
  }
  if (isForeignPlayer(entry.player) && negCtx.ctype !== "AQ") {
    const blk = foreignTeamCapBlock(team, negCtx.offerWon || 0, entry.player);
    if (blk) { notify(blk); return; }
  }
  if (entry.offerDay !== calDay()) { entry.offerDay = calDay(); entry.offersToday = 0; }
  entry.offersToday += 1;
  if (entry.negStartDay == null) entry.negStartDay = calDay();
  const req = negRequiredTotal(entry, team, negCtx.years);
  const offer = negOfferValue(negCtx.bonusWon, negCtx.offerWon, negCtx.years, negCtx, entry.player);
  entry.lastBonusWon = negCtx.bonusWon;
  entry.lastYears = negCtx.years;
  entry.lastIncentives = (negCtx.incentives || []).map(x => ({ ...x }));
  entry.lastOptYears = negCtx.optYears || 0;
  entry.lastOptOut = negCtx.optOutAfter || 0;
  const optTxt = contractOptionText(negCtx);
  entry.negLog.push({ who: "me", text: `제안: ${negCtx.ctype ? `[${negCtx.ctype}] ` : ""}${negCtx.years}${negCtx.optYears ? `+${negCtx.optYears}` : ""}년 · ${negNoBonus() ? "" : `계약금 ${negMoney(negCtx.bonusWon)} + `}연봉 ${negMoney(negCtx.offerWon)} (보장 ${negMoney(negCtx.bonusWon + negCtx.offerWon * negCtx.years)})${optTxt ? ` · ${optTxt}` : ""}` });
  if (offer >= req) { finishNegotiationSign(negCtx.offerWon, negCtx.years, negCtx.bonusWon); return; }
  const ratio = offer / req;
  entry.lastRatio = ratio;
  const pr = getTeamPrestige(team).score;
  // 기한 전 조기 파기: 명성 낮을수록, 제안이 터무니없을수록 확률↑
  // 외국인 재계약은 이미 우리 팀 선수라 명성 영향 없이, 터무니없는 제안에만 가끔 판을 깸
  const walkChance = entry.foreign ? (ratio < 0.7 ? 0.1 : ratio < 0.8 ? 0.03 : 0)
    : Math.max(0, (55 - pr) * 0.005) + (ratio < 0.7 ? 0.15 : ratio < 0.8 ? 0.06 : 0.01);
  if (Math.random() < walkChance) {
    negBreakOff(entry, pr < 45 ? "솔직히 이 구단과는 맞지 않는 것 같습니다. 협상을 그만두겠습니다. (선수 측 조기 파기)" : "이 조건이라면 더 이야기할 필요가 없겠네요. (선수 측 조기 파기)");
    pushLeagueNews("계약", { 팀: team.name, 선수: `${entry.player.name} 측 협상 파기`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    saveToStorage();
    setHtml("actionModalBody", negLogHtml(entry.negLog));
    negCtx = null;
    renderAll();
    return;
  }
  let reply;
  if (ratio >= 0.85) {
    // 역제안: 계약금·연수는 그대로 두고 연봉만 맞춰서 제시
    const target = req * (0.98 + Math.random() * 0.06);
    const counter = Math.max(MIN_SALARY_WON, Math.ceil((target - negCtx.bonusWon * 1.05 - incentiveValuePerYear(entry.player, negCtx.incentives) * negCtx.years) / (negCtx.years + (negCtx.optYears || 0) * 0.45) / 1000000) * 1000000);
    entry.lastCounterWon = counter;
    negCtx.offerWon = counter;
    reply = ratio >= 0.95 ? `거의 다 왔네요. 이 조건에 연봉 ${negMoney(counter)}이면 사인하겠습니다.` : `조금 부족합니다. 이 조건이면 연봉 ${negMoney(counter)} 정도는 생각하고 있습니다.`;
  } else {
    entry.mood += 0.03;
    reply = ratio >= 0.7 ? "생각보다 많이 낮네요. 다시 검토해 주세요." : "그 금액은 받아들이기 어렵습니다. 저희를 존중해 주셨으면 합니다.";
  }
  if (pr >= 68 && Math.random() < 0.5) reply += ` (${team.name}에서 뛰고 싶은 마음은 큽니다.)`;
  else if (pr < 42 && Math.random() < 0.5) reply += " (솔직히 다른 구단 제안도 보고 있습니다.)";
  entry.negLog.push({ who: "them", text: reply });
  saveToStorage();
  renderNegotiation();
}

function finishNegotiationSign(salaryWon, years, bonusWon = 0) {
  const team = getUserTeam();
  const { entry, source } = negCtx;
  if (source === "EXT") {
    const p = entry.player;
    if (entry.foreign) {
      // 외국인 재계약(오프시즌): 이번 시즌 계약으로 바로 적용. FO/AQ 변경도 이 계약부터
      const ctype = negCtx.ctype || foreignContractType(p);
      p.asiaQuota = ctype === "AQ";
      p.salaryWon = salaryWon;
      p.contract = { ctype, years, salary: salaryWon, bonus: bonusWon, option: contractOptionText(negCtx) || null, isFA: false, signedYear: state.seasonYear,
        incentives: (negCtx.incentives || []).map(x => ({ ...x })), optYears: negCtx.optYears || 0, optOutAfter: negCtx.optOutAfter || 0, elapsed: 0, foreignResign: true };
      p.underContract = false;
      addCareerEvent(p, ctype === "AQ" ? "아시아쿼터 재계약" : "외국인선수 재계약", team);
    } else {
    addCareerEvent(p, `비FA 다년계약 (${years}년)`, team);
    // 다음 시즌부터 적용 (시즌 넘어갈 때 계약 교체)
    p.pendingContract = { ctype: negCtx.ctype || undefined, years, salary: salaryWon, bonus: bonusWon, option: contractOptionText(negCtx) || null, isFA: true,
      incentives: (negCtx.incentives || []).map(x => ({ ...x })), optYears: negCtx.optYears || 0, optOutAfter: negCtx.optOutAfter || 0, elapsed: 0 };
    }
    p.loyalty = Math.min(100, getLoyalty(p) + 5);
    if (bonusWon) team.signingBonusWon = (team.signingBonusWon || 0) + bonusWon;
    ensureTeamBoardAndBudget(team);
    ownerReactBigContract(team, bonusWon + salaryWon * years, p.name);
    const i = state.extensionRequests.indexOf(entry);
    if (i >= 0) state.extensionRequests.splice(i, 1);
    pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name}(${p.pos}) ${entry.foreign ? "외국인 " : ""}${years}${negCtx.optYears ? `+${negCtx.optYears}` : ""}년 재계약`, 금액: `총액 ${negMoney(bonusWon + salaryWon * years)}`, 출신지역: "", 출신고: "", 출신대: "" });
    entry.negLog.push({ who: "them", text: `감사합니다! ${team.name}에서 계속 뛰겠습니다. (${entry.foreign ? `${contractTypeLabel(p.contract.ctype)} · ` : ""}${years}년 · ${bonusWon ? `계약금 ${negMoney(bonusWon)} + ` : ""}연봉 ${negMoney(salaryWon)}, ${entry.foreign ? `${state.seasonYear} 시즌부터` : "다음 시즌부터"})` });
    setHtml("actionModalBody", negLogHtml(entry.negLog));
    negCtx = null;
    saveNow();
    renderAll();
    return;
  }
  const list = source === "FA" ? state.freeAgents : state.freeAgentPool;
  const idx = list.indexOf(entry);
  if (idx >= 0) list.splice(idx, 1);
  if (negCtx.ctype) entry.player.asiaQuota = negCtx.ctype === "AQ";
  addPlayerToTeam(team, entry.player, salaryWon, source === "FA" && !entry.player.isForeign ? (entry.fromTeamId === team.id ? `FA 잔류 계약 (${years}년)` : `FA 계약 (${years}년)`) : null);
  entry.player.contract = { ctype: negCtx.ctype || undefined, years, salary: salaryWon, bonus: bonusWon, option: contractOptionText(negCtx) || null, isFA: years > 1, signedYear: state.seasonYear,
    incentives: (negCtx.incentives || []).map(x => ({ ...x })), optYears: negCtx.optYears || 0, optOutAfter: negCtx.optOutAfter || 0, elapsed: 0 };
  if (bonusWon) team.signingBonusWon = (team.signingBonusWon || 0) + bonusWon;
  ensureTeamBoardAndBudget(team);
  ownerReactBigContract(team, bonusWon + salaryWon * years, entry.player.name);
  if (source === "FA") { entry.player.level = "1군"; applyFaCompensation(entry, team); }
  ensurePlayerShape(entry.player, team.roster.length - 1, team);
  ensureTeamLineup(team);
  pushLeagueNews("영입", { 팀: team.name, 선수: `${entry.player.name}(${entry.player.pos}) ${source === "FA" ? `FA ${years}년` : "자유계약"}`, 금액: `총액 ${negMoney(bonusWon + salaryWon * years)}`, 출신지역: "", 출신고: "", 출신대: "" });
  entry.negLog.push({ who: "them", text: `좋습니다! ${team.name}과(와) 계약하겠습니다. (${negCtx.ctype ? `${contractTypeLabel(negCtx.ctype)} · ` : ""}${years}${negCtx.optYears ? `+${negCtx.optYears}` : ""}년 · ${bonusWon ? `계약금 ${negMoney(bonusWon)} + ` : ""}연봉 ${negMoney(salaryWon)}${contractOptionText(negCtx) ? ` · ${contractOptionText(negCtx)}` : ""})` });
  setHtml("actionModalBody", negLogHtml(entry.negLog) + `<div class="sub-info mt-6">${source === "FA" ? "1군" : "2군"}에 등록했습니다.</div>`);
  negCtx = null;
  saveNow();
  renderAll();
}

/* ==================== FA 보상 (보호선수 · 보상선수 · 보상금) ====================
   KBO 규약(FA 등급제): 다른 구단 FA를 영입한 구단이 원소속 구단에 보상
   A등급: 보호선수 20인 외 1명 + 직전 연봉 200%  또는  연봉 300%
   B등급: 보호선수 25인 외 1명 + 직전 연봉 100%  또는  연봉 200%
   C등급: 직전 연봉 150% (선수 보상 없음)
   보호 대상 제외(자동 보호): 외국인·군보류·육성, 올해 FA 영입 선수, 올해 신인
   유저가 영입 → 보호명단 직접 지정(3일, 미제출 시 자동 추천안)
   유저 FA가 떠남 → AI가 보호한 뒤 유저가 보상선수 지명 또는 보상금만 선택(3일, 미선택 시 최고 가치 선수 자동 지명) */
const COMP_RULES = {
  A: { protect: 20, withPlayer: 2.0, cashOnly: 3.0 },
  B: { protect: 25, withPlayer: 1.0, cashOnly: 2.0 },
  C: { protect: 0, withPlayer: 0, cashOnly: 1.5 }
};
const COMP_DAYS = 3;
function compEligible(team, excludeId) {
  return tradeablePlayers(team).filter(p => p.id !== excludeId && p.faSignedYear !== state.seasonYear && p.startYear !== state.seasonYear);
}
function compAiProtect(team, n, excludeId) {
  return compEligible(team, excludeId).sort((a, b) => tradeValue(b, team) - tradeValue(a, team)).slice(0, n).map(p => p.id);
}
function compAiChoose(from, to, item) {
  const r = COMP_RULES[item.grade];
  const pool = compEligible(to, item.faId).filter(p => !item.protectedIds.includes(p.id));
  const best = pool.map(p => ({ p, v: tradeValue(p, from) })).sort((a, b) => b.v - a.v)[0];
  const extraCashValue = (r.cashOnly - r.withPlayer) * item.prevWon / 100000000 * 8; // 포기하는 보상금의 가치
  const full = reserveCount(from) >= RESERVE_LIST_LIMIT;
  return best && !full && best.v >= extraCashValue ? best.p.id : null;
}
function resolveComp(item, pickedId) {
  const from = getTeamById(item.fromTeamId), to = getTeamById(item.toTeamId);
  const r = COMP_RULES[item.grade];
  const p = pickedId ? to.roster.find(x => x.id === pickedId) : null;
  const cash = Math.round(item.prevWon * (p ? r.withPlayer : r.cashOnly) / 10000000) * 10000000;
  if (p) movePlayerByTrade(to, from, p);
  to.tradeCashWon = (to.tradeCashWon || 0) + cash;
  from.tradeCashWon = (from.tradeCashWon || 0) - cash;
  [to, from].forEach(t => { ensureTeamLineup(t); t.rating = calcTeamRating(t); ensureTeamBoardAndBudget(t); });
  state.faComp = (state.faComp || []).filter(x => x !== item);
  pushLeagueNews("계약", { 팀: from.name, 선수: `FA ${item.faName} 보상 — ${p ? `보상선수 ${p.name}(${p.pos}) + ` : ""}보상금`, 금액: formatEokMan(cash), 출신지역: "", 출신고: "", 출신대: "" });
  return { p, cash };
}

// FA 계약 직후 호출 (f.fromTeamId, f.grade, f.prevSalaryWon)
function applyFaCompensation(f, toTeam) {
  const from = getTeamById(f.fromTeamId);
  if (!from || !toTeam || from.id === toTeam.id) return;
  const p = f.player;
  p.faSignedYear = state.seasonYear;
  const grade = COMP_RULES[f.grade] ? f.grade : "C";
  const item = { id: `fc_${p.id}_${state.seasonYear}`, grade, prevWon: f.prevSalaryWon || p.salaryWon || MIN_SALARY_WON, fromTeamId: from.id, toTeamId: toTeam.id, faId: p.id, faName: p.name, protectedIds: [], dueDay: calDay() + COMP_DAYS };
  if (!Array.isArray(state.faComp)) state.faComp = [];
  if (grade === "C") {
    const { cash } = resolveComp(item, null);
    if (toTeam.isUser) notify(`C등급 FA ${p.name} 영입 보상금 ${formatEokMan(cash)}을 ${from.name}에 지급했습니다.`);
    if (from.isUser) notify(`${toTeam.name}이(가) ${p.name}(C등급)을 영입해 보상금 ${formatEokMan(cash)}을 받았습니다.`);
    return;
  }
  const n = COMP_RULES[grade].protect;
  if (toTeam.isUser) {
    item.stage = "PROTECT";
    item.protectedIds = compAiProtect(toTeam, n, p.id); // 추천안으로 미리 체크
    state.faComp.push(item);
    notify(`${grade}등급 FA ${p.name} 영입! ${COMP_DAYS}일 안에 보호선수 ${n}인을 지정하세요.\n(영입/이적 → FA 시장 맨 위, 미제출 시 추천안으로 자동 제출)`);
  } else if (from.isUser) {
    item.stage = "CHOOSE";
    item.protectedIds = compAiProtect(toTeam, n, p.id);
    state.faComp.push(item);
    notify(`${toTeam.name}이(가) 우리 FA ${p.name}(${grade}등급)을 영입했습니다.\n${COMP_DAYS}일 안에 보상선수를 지명하거나 보상금만 받으세요. (영입/이적 → FA 시장)`);
  } else {
    item.protectedIds = compAiProtect(toTeam, n, p.id);
    resolveComp(item, compAiChoose(from, toTeam, item));
  }
}

function toggleCompProtect(id, pid) {
  const item = (state.faComp || []).find(x => x.id === id);
  if (!item) return;
  const i = item.protectedIds.indexOf(pid);
  if (i >= 0) item.protectedIds.splice(i, 1);
  else if (item.protectedIds.length < COMP_RULES[item.grade].protect) item.protectedIds.push(pid);
  else notify(`보호선수는 ${COMP_RULES[item.grade].protect}명까지입니다. 다른 선수를 먼저 빼세요.`);
  renderFaMarket();
}
function compAutoProtect(id) {
  const item = (state.faComp || []).find(x => x.id === id);
  if (!item) return;
  item.protectedIds = compAiProtect(getTeamById(item.toTeamId), COMP_RULES[item.grade].protect, item.faId);
  renderFaMarket();
}
function submitCompProtect(id, auto = false) {
  const item = (state.faComp || []).find(x => x.id === id);
  if (!item || item.stage !== "PROTECT") return;
  const from = getTeamById(item.fromTeamId), to = getTeamById(item.toTeamId);
  const pick = compAiChoose(from, to, item);
  const { p, cash } = resolveComp(item, pick);
  notify(`${auto ? "기한이 지나 추천 보호명단으로 자동 제출했습니다.\n" : ""}${from.name}의 선택: ${p ? `보상선수 ${p.name}(${p.pos}·${p.age}세) + 보상금 ${formatEokMan(cash)}` : `보상금 ${formatEokMan(cash)}만 받기`}`);
  saveNow();
  renderAll();
}
function chooseCompPlayer(id, pid) {
  const item = (state.faComp || []).find(x => x.id === id);
  if (!item || item.stage !== "CHOOSE") return;
  const user = getUserTeam();
  if (pid && reserveCount(user) >= RESERVE_LIST_LIMIT) { notify(`보류선수가 ${RESERVE_LIST_LIMIT}명으로 꽉 차 보상선수를 받을 수 없습니다. 보상금만 받거나 먼저 방출하세요.`); return; }
  const { p, cash } = resolveComp(item, pid || null);
  notify(p ? `보상선수 ${p.name}(${p.pos})을 지명했습니다. 보상금 ${formatEokMan(cash)}도 함께 받습니다. (2군 등록)` : `보상금 ${formatEokMan(cash)}만 받았습니다.`);
  saveNow();
  renderAll();
}
function processFaCompDaily() {
  (state.faComp || []).slice().forEach(item => {
    if (calDay() <= item.dueDay) return;
    if (item.stage === "PROTECT") submitCompProtect(item.id, true);
    else if (item.stage === "CHOOSE") {
      const from = getTeamById(item.fromTeamId), to = getTeamById(item.toTeamId);
      const best = compEligible(to, item.faId).filter(p => !item.protectedIds.includes(p.id)).sort((a, b) => tradeValue(b, from) - tradeValue(a, from))[0];
      const { p, cash } = resolveComp(item, best ? best.id : null);
      notify(`보상선수 지명 기한이 지나 자동 처리했습니다: ${p ? `${p.name}(${p.pos}) + ` : ""}보상금 ${formatEokMan(cash)}`);
    }
  });
}

function faCompHtml() {
  const list = state.faComp || [];
  if (!list.length) return "";
  return list.map(item => {
    const from = getTeamById(item.fromTeamId), to = getTeamById(item.toTeamId);
    const r = COMP_RULES[item.grade];
    const left = Math.max(0, item.dueDay - calDay());
    const row = (p, right) => { const m = getPlayerOvrMetrics(p); return `<div class="trade-row comp-row"><span class="trade-name"><b>${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · 종합 ${m.current2080}/${m.potential2080} · ${salaryText(p)}</span></span>${right}</div>`; };
    if (item.stage === "PROTECT") {
      const elig = compEligible(to, item.faId).sort((a, b) => tradeValue(b, to) - tradeValue(a, to));
      return `<div class="ext-box mb-8"><div class="section-title">🛡️ 보호선수 지정 — ${item.grade}등급 FA ${esc(item.faName)} (원소속 ${esc(from.name)})</div>
        <div class="sub-info mb-8">보호 <b>${item.protectedIds.length}/${r.protect}</b> · D-${left} · 명단 밖 1명 + 보상금 ${formatEokMan(item.prevWon * r.withPlayer)} 또는 보상금 ${formatEokMan(item.prevWon * r.cashOnly)}만 (상대가 선택) · 외국인·군보류·육성·올해 FA·올해 신인은 자동 보호</div>
        <div class="comp-list">${elig.map(p => row(p, `<input type="checkbox" ${item.protectedIds.includes(p.id) ? "checked" : ""} onchange="toggleCompProtect('${item.id}', '${p.id}')" aria-label="${esc(p.name)} 보호" />`)).join("")}</div>
        <div class="ext-act mt-6"><button class="btn-sub" onclick="compAutoProtect('${item.id}')">추천안으로 채우기</button><button class="btn-main" onclick="submitCompProtect('${item.id}')">보호명단 제출</button></div></div>`;
    }
    const pool = compEligible(to, item.faId).filter(p => !item.protectedIds.includes(p.id)).sort((a, b) => tradeValue(b, from) - tradeValue(a, from));
    return `<div class="ext-box mb-8"><div class="section-title">🎯 보상선수 지명 — ${esc(to.name)}이(가) ${esc(item.faName)}(${item.grade}등급) 영입</div>
      <div class="sub-info mb-8">D-${left} · 지명하면 보상금 ${formatEokMan(item.prevWon * r.withPlayer)} 추가 · 상대 보호 ${r.protect}인 제외 ${pool.length}명</div>
      <div class="ext-act mb-8"><button class="btn-sub" onclick="chooseCompPlayer('${item.id}', null)">보상금만 받기 (${formatEokMan(item.prevWon * r.cashOnly)})</button></div>
      <div class="comp-list">${pool.map(p => row(p, `<button class="btn-main" onclick="chooseCompPlayer('${item.id}', '${p.id}')">지명</button>`)).join("")}</div></div>`;
  }).join("");
}

/* ==================== 충성도 & 선수 측 재계약 요청 ==================== */
// 충성도(0~100): 처음엔 데뷔 구단·근속 연수로 정해지고, 같은 팀에서 시즌을 보낼 때마다 +3, 이적하면 다시 낮게 시작
// FA 계약 마지막 해이거나 FA 직전(7시즌 이상 뛴 국내 선수)인 선수 중 충성도 70 이상이면
// 시즌 중반(60~130경기일)에 구단에 먼저 다년 재계약을 요청. 충성도가 높을수록 '홈 디스카운트'로 덜 요구
// 요청은 14일 안에 응답해야 하며, 무시하거나 거절하면 충성도가 떨어짐
const EXT_REQUEST_DAYS = 14;

function getLoyalty(p) {
  if (typeof p.loyalty !== "number") {
    const seasons = Math.floor((p.serviceDays || 0) / 145);
    p.loyalty = Math.max(10, Math.min(95, 45 + rand(-15, 20) + Math.min(25, seasons * 3)));
  }
  return p.loyalty;
}

// 저장/불러오기 후 요청 속 선수 객체를 실제 로스터 선수와 다시 연결
function relinkExtensionRequests() {
  const team = getUserTeam();
  if (!team) return;
  state.extensionRequests = (state.extensionRequests || []).filter(r => {
    const real = r.player && team.roster.find(x => x.id === r.player.id);
    if (real) r.player = real;
    return !!real;
  });
}

function isWalkYear(p) {
  if (p.isForeign || p.pendingContract) return false;
  const c = p.contract || {};
  if (c.years > 1) return false;
  if ((c.isFA || c.multi) && !c.optYears) return true;
  return (p.serviceDays || 0) >= 145 * 7 && p.age <= 36;
}

function extAskFor(p, team) {
  const m = getPlayerOvrMetrics(p);
  const base = Math.max(p.salaryWon || MIN_SALARY_WON, calcInitialSalaryWon(p, true));
  const askWon = Math.round(base * (m.current2080 >= 60 ? 1.15 : 1.05) / 1000000) * 1000000;
  const askYears = p.age <= 29 ? 4 : p.age <= 32 ? 3 : 2;
  // 비FA 다년계약은 계약금을 줄 수 없음 → 예전에 계약금으로 받던 몫을 연봉에 나눠 반영
  const bonusShare = m.current2080 >= 55 ? 0.2 : 0.1;
  return { askWon: Math.round(askWon * (1 + bonusShare) / 1000000) * 1000000, askYears, askBonusWon: 0 };
}

// 매주: 재계약 요청 생성 · 만료 처리 · AI 구단 재계약
function processExtensionRequestsWeekly() {
  if (!Array.isArray(state.extensionRequests)) state.extensionRequests = [];
  relinkExtensionRequests();
  const team = getUserTeam();
  // 만료
  state.extensionRequests = state.extensionRequests.filter(r => {
    if (!r.player || !team.roster.includes(r.player) || r.player.pendingContract) return false;
    if (r.foreign) return true; // 외국인 재계약은 processForeignResignDaily에서 처리
    if (calDay() > r.expiresDay && r.negStartDay == null) {
      r.player.loyalty = Math.max(0, getLoyalty(r.player) - 10);
      bumpUnhappy(r.player, team, 20, "재계약 요청 무시");
      pushLeagueNews("계약", { 팀: team.name, 선수: `${r.player.name}, 재계약 요청에 답이 없자 "FA 시장에 나가겠다"`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
      return false;
    }
    return true;
  });
  if (state.gamesPlayed < 60 || state.gamesPlayed > 130) return;
  state.teams.forEach(t => {
    t.roster.forEach(p => {
      if (!isWalkYear(p) || p.extAskedYear === state.seasonYear || p.unhappy) return;
      const loyal = getLoyalty(p);
      if (loyal < 70 || Math.random() > 0.25 + (loyal - 70) * 0.02) return;
      p.extAskedYear = state.seasonYear;
      const ask = extAskFor(p, t);
      if (!t.isUser) {
        // AI 구단은 절반 정도 받아줌
        if (Math.random() < 0.5) {
          const sal = Math.round(ask.askWon * 0.95 / 1000000) * 1000000;
          p.pendingContract = { years: ask.askYears, salary: sal, bonus: ask.askBonusWon, isFA: true, option: null };
          addCareerEvent(p, `비FA 다년계약 (${ask.askYears}년)`, t);
          t.signingBonusWon = (t.signingBonusWon || 0) + ask.askBonusWon;
          pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name}(${p.pos}) ${ask.askYears}년 비FA 다년 재계약`, 금액: `총액 ${formatEokMan(ask.askBonusWon + sal * ask.askYears)}`, 출신지역: "", 출신고: "", 출신대: "" });
        }
        return;
      }
      state.extensionRequests.push({
        player: p, ...ask, source: "EXT", expiresDay: calDay() + EXT_REQUEST_DAYS,
        // 홈 디스카운트: 충성도 70 → 0.93, 100 → 0.84
        personality: Math.max(0.8, 1.14 - loyal * 0.003), mood: 0, negLog: [{ who: "them", text: `${t.name}에서 계속 뛰고 싶습니다. 다른 팀 얘기 듣기 전에 먼저 재계약을 논의하고 싶어요.` }]
      });
      pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name}(${p.pos}), 구단에 먼저 재계약 요청`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    });
  });
}

function rejectExtension(idx) {
  const r = (state.extensionRequests || [])[idx];
  if (!r) return;
  r.player.loyalty = Math.max(0, getLoyalty(r.player) - 15);
  bumpUnhappy(r.player, getUserTeam(), 35, "재계약 요청 거절");
  state.extensionRequests.splice(idx, 1);
  pushLeagueNews("계약", { 팀: getUserTeam().name, 선수: `${r.player.name} 재계약 요청 거절 → 시즌 후 FA 예정`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  saveNow();
  renderAll();
}

function extensionRequestsHtml() {
  relinkExtensionRequests();
  const all = state.extensionRequests || [];
  const fx = foreignResignHtml();
  if (!all.some(r => !r.foreign)) return fx;
  return fx + `<div class="ext-box mb-8">
    <div class="section-title">재계약 요청 (충성도 높은 선수 · ${EXT_REQUEST_DAYS}일 안에 응답)</div>
    ${all.map((r, i) => {
      if (r.foreign) return "";
      const p = r.player;
      const m = getPlayerOvrMetrics(p);
      const dl = negDeadlineDay(r);
      return `<div class="fa-row">
        <div class="fa-main">
          <div><b>${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · 종합 ${m.current2080}</span> <span class="fa-tag">충성도 ${getLoyalty(p)}</span></div>
          <div class="sub-info">현재 연봉 ${salaryText(p)} · 희망 ${r.askBonusWon ? `계약금 ${formatEokMan(r.askBonusWon)} + ` : ""}연봉 ${formatEokMan(r.askWon)} × ${r.askYears}년 · ${dl == null ? `응답 기한 ${Math.max(0, r.expiresDay - calDay())}일` : `협상 마감 D-${Math.max(0, dl - calDay())}`}</div>
        </div>
        <div class="ext-act">
          ${negLockText(r) ? `<span class="sub-info">${negLockText(r)}</span>` : `<button class="btn-main" onclick="openNegotiation('EXT', ${i})">협상</button>`}
          <button class="btn-sub" onclick="rejectExtension(${i})">거절</button>
        </div>
      </div>`;
    }).join("")}
    <div class="sub-info">계약하면 다음 시즌부터 새 조건이 적용되고 FA 시장에 나가지 않습니다. 거절하면 충성도 -15, 무시하면 -10.</div>
  </div>`;
}

/* ==================== 외국인 재계약 협상 (오프시즌) ====================
   시즌이 끝나고 오프시즌이 열리면 계약이 끝난 외국인·아시아쿼터 선수와 재계약 협상 (보류 마감 12월 31일)
   - 희망 조건: 현재 연봉 × (지난 시즌 성적 · 종합 능력치) · 잘한 선수는 계약금·2년 계약을 원하고, 일부는 해외(MLB·NPB) 구단 관심으로 더 요구
   - 협상은 기존 협상 창(EXT)을 그대로 씀: 계약 구분 FO/AQ 변경 가능(이번 재계약부터 적용)
   - 마감까지 합의 못 하거나 협상이 깨지거나 [재계약 포기]하면 팀을 떠나 자유계약선수가 됨
   - AI 구단: 성적·능력치로 재계약 여부를 정하고, 놓치면 대체 외국인을 바로 영입 */
const FOREIGN_RESIGN_DEADLINE_DAY = 30; // 오프시즌 30일째 = 12월 31일

function needsForeignResign(p) {
  return !!p && isForeignPlayer(p) && p.level !== "군보류" && !p.underContract && !p.pendingContract
    && !(p.contract && p.contract.signedYear === state.seasonYear);
}

// 지난 시즌 성적 점수 (-1 ~ 1). 출전이 적으면 0
function foreignSeasonScore(p) {
  const s = p.lastStats || {};
  if (isPitcherPos(p.pos)) {
    const ip = (s.ipOuts || 0) / 3;
    if (ip < 20) return 0;
    const era = (s.er || 0) * 9 / ip;
    return Math.max(-1, Math.min(1, (4.6 - era) / 2.2 + (ip >= 140 ? 0.15 : 0)));
  }
  const ab = s.ab || 0, pa = ab + (s.bb || 0);
  if (pa < 120) return 0;
  const obp = ((s.h || 0) + (s.bb || 0)) / pa;
  const slg = ((s.h || 0) + (s.d2 || 0) + 2 * (s.d3 || 0) + 3 * (s.hr || 0)) / Math.max(1, ab);
  return Math.max(-1, Math.min(1, (obp + slg - 0.78) / 0.18));
}

function foreignLastSeasonText(p) {
  const s = p.lastStats || {};
  if (isPitcherPos(p.pos)) {
    const outs = s.ipOuts || 0;
    if (!outs) return "기록 없음";
    return `${s.g || 0}경기 ${s.w || 0}승 ${s.l || 0}패${s.sv ? ` ${s.sv}세` : ""} · ${Math.floor(outs / 3)}${outs % 3 ? `.${outs % 3}` : ""}이닝 · ERA ${((s.er || 0) * 27 / outs).toFixed(2)}`;
  }
  if (!s.ab) return "기록 없음";
  return `${s.g || 0}경기 타율 ${((s.h || 0) / s.ab).toFixed(3).replace(/^0/, "")} · ${s.hr || 0}홈런 · ${s.rbi || 0}타점`;
}

function foreignResignAsk(p, team) {
  const m = getPlayerOvrMetrics(p).current2080;
  const sc = foreignSeasonScore(p);
  const aq = foreignContractType(p) === "AQ";
  const base = Math.max(p.salaryWon || 0, (aq ? 100000 : 300000) * USD_KRW);
  let mult = 1 + sc * 0.35 + (m - 55) * 0.01 - ((p.age || 30) >= 34 ? 0.08 : 0);
  // 잘한 선수 일부는 해외 리그 관심 → 더 요구
  const abroad = !aq && sc > 0.3 && Math.random() < 0.35 ? (Math.random() < 0.6 ? "MLB" : "NPB") : null;
  if (abroad) mult *= 1.12;
  mult = Math.max(0.8, Math.min(1.75, mult));
  let askWon = roundSalaryFor(p, base * mult);
  let askBonusWon = sc > 0 && !aq ? roundSalaryFor(p, askWon * (0.1 + Math.random() * 0.12)) : 0;
  if (aq) { askWon = Math.min(FOREIGN_RULES.asiaMaxSalaryWon, askWon); askBonusWon = 0; }
  const askYears = !aq && sc > 0.5 && (p.age || 30) <= 31 && Math.random() < 0.5 ? 2 : 1;
  return { askWon, askYears, askBonusWon, abroad, score: sc };
}

function startForeignResignTalks() {
  if (!state || !Array.isArray(state.teams)) return;
  state.foreignResignYear = state.seasonYear;
  if (!Array.isArray(state.extensionRequests)) state.extensionRequests = [];
  const day = state.offseason && state.offseason.active ? state.offseason.day || 0 : 0;
  const left = Math.max(7, FOREIGN_RESIGN_DEADLINE_DAY - day);
  const expiresDay = calDay() + left;
  const deadlineLabel = offseasonDateLabel(day + left);
  let mine = 0;
  state.teams.forEach(t => {
    t.roster.filter(needsForeignResign).forEach(p => {
      const ask = foreignResignAsk(p, t);
      if (!t.isUser) { aiForeignResign(t, p, ask); return; }
      if (state.extensionRequests.some(r => r.player && r.player.id === p.id)) return;
      const sc = ask.score;
      const text = (sc > 0.3 ? "올 시즌 성적에 맞는 대우를 받고 싶습니다." : sc < -0.3 ? "아쉬운 시즌이었지만 한국에서 한 번 더 증명하고 싶습니다." : `${t.name}에서 계속 뛰고 싶습니다. 조건을 들어보겠습니다.`)
        + (ask.abroad ? ` (솔직히 ${ask.abroad} 구단에서도 연락이 왔습니다.)` : "");
      state.extensionRequests.push({
        player: p, askWon: ask.askWon, askYears: ask.askYears, askBonusWon: ask.askBonusWon, abroad: ask.abroad,
        source: "EXT", foreign: true, expiresDay, deadlineLabel,
        personality: Math.max(0.9, Math.min(1.1, 1.04 - (getLoyalty(p) - 50) * 0.002 + (ask.abroad ? 0.04 : 0))),
        mood: 0, negLog: [{ who: "them", text }]
      });
      mine++;
    });
  });
  if (mine) {
    const team = getUserTeam();
    pushLeagueNews("계약", { 팀: team.name, 선수: `외국인 선수 ${mine}명 재계약 협상 시작 · 보류 마감 ${deadlineLabel}`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" }, offseasonDateLabel(day));
    notify(`외국인 선수 ${mine}명과 재계약 협상을 시작합니다.\n${deadlineLabel}까지 합의하지 못하면 팀을 떠나 자유계약선수가 됩니다.\n(영입/이적 → FA 시장 · 외국인 재계약)`);
  }
}

// AI 구단: 성적·능력치로 재계약 여부 결정, 떠나면 대체 외국인 영입
function aiForeignResign(t, p, ask) {
  const m = getPlayerOvrMetrics(p).current2080;
  let keep = m >= 58 || ask.score > 0.25 ? 0.9 : m >= 50 || ask.score > -0.2 ? 0.6 : 0.2;
  if ((p.age || 30) >= 35) keep -= 0.3;
  const goAbroad = ask.abroad && Math.random() < 0.35;
  let capSal = null;
  if (!goAbroad) {
    const room = foreignCapRoomWon(t, p, p.id);
    const want = ask.askWon * (0.94 + Math.random() * 0.08);
    capSal = want <= room ? want : (room >= want * 0.85 ? room : null); // 15% 이내면 상한에 맞춰 깎고, 아니면 결별
  }
  if (!goAbroad && capSal && Math.random() < keep) {
    let sal = roundSalaryFor(p, capSal);
    if (sal > foreignCapRoomWon(t, p, p.id)) sal = Math.floor(foreignCapRoomWon(t, p, p.id) / 1000000) * 1000000;
    p.salaryWon = sal;
    p.contract = { ctype: foreignContractType(p), years: ask.askYears, salary: sal, bonus: ask.askBonusWon, option: null, isFA: false, signedYear: state.seasonYear, foreignResign: true };
    if (ask.askBonusWon) t.signingBonusWon = (t.signingBonusWon || 0) + ask.askBonusWon;
    addCareerEvent(p, p.asiaQuota ? "아시아쿼터 재계약" : "외국인선수 재계약", t);
    pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name}(${p.pos}) 외국인 재계약`, 금액: `총액 ${formatUsd(ask.askBonusWon + sal * ask.askYears)}`, 출신지역: "", 출신고: "", 출신대: "" });
    return;
  }
  const oldLevel = p.level;
  removePlayerFromTeam(t, p);
  if (goAbroad) pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name}(${p.pos}) ${ask.abroad} 진출로 재계약 불발`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  else {
    toFreeAgent(p, p.salaryWon);
    if (state.freeAgentPool[0]) state.freeAgentPool[0].fromTeamId = t.id;
    pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name}(${p.pos}) 외국인 재계약 포기`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  }
  const cands = buildReplacementCandidates(t, p, getBudgetRoomWon(t) + (p.salaryWon || 0))
    .filter(x => !foreignTeamCapBlock(t, x.askWon, x.player, p.id));
  if (!cands.length) return;
  const c = cands[getBudgetRoomWon(t) > cands[0].askWon ? 0 : 1] || cands[0];
  if (!c) return;
  addPlayerToTeam(t, c.player, c.askWon);
  c.player.contract = { ctype: p.asiaQuota ? "AQ" : "FO", years: 1, salary: c.askWon, option: null, signedYear: state.seasonYear };
  if (oldLevel === "1군") { c.player.level = "1군"; c.player.squad = "FIRST"; }
  ensureTeamLineup(t);
  t.rating = calcTeamRating(t);
  pushLeagueNews("영입", { 팀: t.name, 선수: `${c.player.name}(${c.player.pos}) 새 외국인`, 금액: formatUsd(c.askWon), 출신지역: "", 출신고: "", 출신대: "" });
}

// 협상 결렬·포기·마감 → 팀을 떠나 자유계약선수로
function foreignResignLeave(team, r, why) {
  const p = r.player;
  removePlayerFromTeam(team, p);
  toFreeAgent(p, p.salaryWon);
  if (state.freeAgentPool[0]) state.freeAgentPool[0].fromTeamId = team.id;
  ensureTeamBoardAndBudget(team);
  pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name}(${p.pos}) ${why}`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
}

function processForeignResignDaily() {
  const team = getUserTeam();
  if (!team || !Array.isArray(state.extensionRequests)) return;
  relinkExtensionRequests();
  const gone = [];
  state.extensionRequests = state.extensionRequests.filter(r => {
    if (!r.foreign) return true;
    if (!needsForeignResign(r.player)) return false; // 이미 계약함
    const broke = r.userQuit || (r.lockedUntil && r.lockedUntil > 99999);
    if (!broke && calDay() <= r.expiresDay) return true;
    foreignResignLeave(team, r, broke ? "외국인 재계약 협상 결렬 → 자유계약선수" : "보류 마감까지 미합의 → 자유계약선수");
    gone.push(r.player.name);
    return false;
  });
  if (gone.length) notify(`외국인 재계약 불발: ${gone.join(", ")}\n팀을 떠나 자유계약선수 명단에 올랐습니다. 다른 구단이 데려가기 전에는 다시 영입할 수 있습니다.`);
}

/* ===== 외국인 보류권 유지 방출 =====
   재계약 협상 중인 외국인 선수를 보류권을 남긴 채 내보냄 → 3시즌 동안 다른 KBO 구단은 영입 불가.
   다른 구단은 보류권 보유 구단에 해제 비용을 주고 보류권을 풀 수 있음. 보유 구단은 언제든 다시 계약 가능 */
const RESERVE_RIGHTS_SEASONS = 3;
function reserveRightsActive(p) {
  const r = p && p.reserveRights;
  if (!r) return null;
  if (state.seasonYear > r.until || !getTeamById(r.teamId)) { delete p.reserveRights; return null; }
  return r;
}
function reserveRightsBlock(team, p) {
  const r = reserveRightsActive(p);
  if (!r || !team || r.teamId === team.id) return "";
  return `${p.name}은(는) ${getTeamById(r.teamId).name}이(가) ${r.until}시즌까지 보류권을 가진 선수예요. 보류권을 먼저 풀어야 영입할 수 있어요.`;
}
function reserveRightsFeeWon(p, askWon) {
  const left = Math.max(1, (p.reserveRights ? p.reserveRights.until : state.seasonYear) - state.seasonYear + 1);
  return Math.max(30000000, Math.round(((askWon || p.salaryWon || 0) * 0.1 * left) / 1000000) * 1000000);
}
function releaseKeepRights(idx) {
  relinkExtensionRequests();
  const r = (state.extensionRequests || [])[idx];
  if (!r || !r.foreign) return;
  const team = getUserTeam();
  const until = state.seasonYear + RESERVE_RIGHTS_SEASONS - 1;
  if (!confirm(`${r.player.name}을(를) 보류권을 유지한 채 방출할까요?\n\n· ${until}시즌까지 다른 KBO 구단은 이 선수를 영입할 수 없어요.\n· 다른 구단이 해제 비용을 내고 보류권을 사 갈 수 있어요(제안이 오면 수락/거절).\n· 우리 구단은 언제든 자유계약선수 명단에서 다시 계약할 수 있어요.`)) return;
  state.extensionRequests.splice(idx, 1);
  r.player.reserveRights = { teamId: team.id, until };
  foreignResignLeave(team, r, `보류권 유지 방출 (${until}시즌까지 보류)`);
  saveNow(); renderAll();
}
// 다른 구단이 가진 보류권을 돈을 주고 해제 (AI 보유 구단: 비용을 내면 수락)
function buyReserveRights(i) {
  const f = (state.freeAgentPool || [])[i];
  if (!f) return;
  const team = getUserTeam(), r = reserveRightsActive(f.player);
  if (!r || r.teamId === team.id) return;
  const holder = getTeamById(r.teamId);
  const fee = reserveRightsFeeWon(f.player, f.askWon);
  if (isInDeficit(team)) { notify(deficitBlockText(team)); return; }
  if (!confirm(`${holder.name}에 보류권 해제 비용 ${formatWon(fee)}을 주고 ${f.player.name}의 보류권을 풀까요?\n해제 뒤에는 바로 협상해서 영입할 수 있어요. (계약은 따로 해야 해요)`)) return;
  team.tradeCashWon = (team.tradeCashWon || 0) + fee;
  holder.tradeCashWon = (holder.tradeCashWon || 0) - fee;
  delete f.player.reserveRights;
  ensureTeamBoardAndBudget(team); ensureTeamBoardAndBudget(holder);
  pushLeagueNews("계약", { 팀: team.name, 선수: `${f.player.name}(${f.player.pos}) 보류권 해제 · ${holder.name}에 ${formatWon(fee)}`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  saveNow(); renderAll();
  notify(`${f.player.name}의 보류권이 풀렸어요. 자유계약선수 명단에서 협상할 수 있어요.`);
}
// 우리 구단이 가진 보류권: 무상 해제
function freeReserveRights(i) {
  const f = (state.freeAgentPool || [])[i];
  const r = f && reserveRightsActive(f.player);
  if (!r || r.teamId !== getUserTeam().id) return;
  if (!confirm(`${f.player.name}의 보류권을 대가 없이 풀까요? 다른 구단이 바로 영입할 수 있게 돼요.`)) return;
  delete f.player.reserveRights;
  state.rightsOffers = (state.rightsOffers || []).filter(o => o.pid !== f.player.id);
  saveNow(); renderAll();
}
// AI 구단: 매주. 다른 구단이 보류한 쓸 만한 외국인이 있으면 해제를 시도
//  · 보유 구단이 AI면 비용을 주고 해제(50%) · 우리 구단이면 제안을 보냄
function aiReserveRightsWeekly() {
  const user = getUserTeam();
  state.rightsOffers = (state.rightsOffers || []).filter(o => o.expiresDay >= calDay() && (state.freeAgentPool || []).some(f => f.player.id === o.pid && reserveRightsActive(f.player)));
  (state.freeAgentPool || []).forEach(f => {
    const r = reserveRightsActive(f.player);
    if (!r || Math.random() > 0.3) return;
    const m = getPlayerOvrMetrics(f.player).current2080;
    if (m < 52) return;
    const buyer = state.teams.filter(t => !t.isUser && t.id !== r.teamId && checkForeignType(t, f.player, f.player.asiaQuota ? "AQ" : "FO").ok && !foreignTeamCapBlock(t, f.askWon, f.player))[0];
    if (!buyer) return;
    const fee = reserveRightsFeeWon(f.player, f.askWon);
    if (r.teamId === user.id) {
      if ((state.rightsOffers || []).some(o => o.pid === f.player.id)) return;
      state.rightsOffers.push({ pid: f.player.id, name: f.player.name, teamId: buyer.id, feeWon: fee, expiresDay: calDay() + 7 });
      pushLeagueNews("계약", { 팀: user.name, 선수: `${buyer.name}이(가) ${f.player.name} 보류권 해제를 제안 (${formatWon(fee)})`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    } else if (Math.random() < 0.5) {
      const holder = getTeamById(r.teamId);
      buyer.tradeCashWon = (buyer.tradeCashWon || 0) + fee;
      holder.tradeCashWon = (holder.tradeCashWon || 0) - fee;
      delete f.player.reserveRights;
      pushLeagueNews("계약", { 팀: buyer.name, 선수: `${f.player.name}(${f.player.pos}) 보류권 해제 · ${holder.name}에 ${formatWon(fee)}`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    }
  });
}
function answerRightsOffer(k, accept) {
  const o = (state.rightsOffers || [])[k];
  if (!o) return;
  state.rightsOffers.splice(k, 1);
  const user = getUserTeam(), buyer = getTeamById(o.teamId);
  const idx = (state.freeAgentPool || []).findIndex(f => f.player.id === o.pid);
  const f = state.freeAgentPool[idx];
  if (!accept || !f || !buyer) { saveNow(); renderAll(); return; }
  user.tradeCashWon = (user.tradeCashWon || 0) - o.feeWon;
  buyer.tradeCashWon = (buyer.tradeCashWon || 0) + o.feeWon;
  delete f.player.reserveRights;
  // 해제한 구단이 곧바로 계약
  if (canSignPlayer(buyer, f.player).ok && !foreignTeamCapBlock(buyer, f.askWon, f.player)) {
    state.freeAgentPool.splice(idx, 1);
    addPlayerToTeam(buyer, f.player, f.askWon);
    f.player.contract = { ctype: f.player.asiaQuota ? "AQ" : "FO", years: 1, salary: f.askWon, option: null, signedYear: state.seasonYear };
  }
  ensureTeamBoardAndBudget(user); ensureTeamBoardAndBudget(buyer);
  pushLeagueNews("계약", { 팀: user.name, 선수: `${o.name} 보류권을 ${buyer.name}에 넘김 · ${formatWon(o.feeWon)} 받음`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  saveNow(); renderAll();
  notify(`${o.name}의 보류권을 넘기고 ${formatWon(o.feeWon)}을 받았어요.`);
}
function rightsOffersHtml() {
  const list = state.rightsOffers || [];
  if (!list.length) return "";
  return `<div class="ext-box mb-8"><div class="section-title">📨 보류권 해제 제안</div>${list.map((o, k) => actRowHtml(`<div><b>${esc(o.name)}</b> <span class="sub-info">${esc(getTeamById(o.teamId).name)} 제안 · D-${Math.max(0, o.expiresDay - calDay())}</span></div>
    <div class="trade-meta">해제 비용 ${formatWon(o.feeWon)} 받음 · 수락하면 그 구단이 바로 계약해요</div>`,
    `<button class="btn-main" onclick="answerRightsOffer(${k}, true)">수락</button><button class="btn-sub" onclick="answerRightsOffer(${k}, false)">거절</button>`)).join("")}</div>`;
}
function giveUpForeignResign(idx) {
  relinkExtensionRequests();
  const r = (state.extensionRequests || [])[idx];
  if (!r || !r.foreign) return;
  if (!confirm(`${r.player.name}과(와) 재계약하지 않고 내보낼까요?\n바로 자유계약선수 명단으로 갑니다.`)) return;
  state.extensionRequests.splice(idx, 1);
  foreignResignLeave(getUserTeam(), r, "외국인 재계약 포기 → 자유계약선수");
  saveNow();
  renderAll();
}

function foreignResignHtml() {
  const list = (state.extensionRequests || []).map((r, i) => ({ r, i })).filter(x => x.r.foreign);
  if (!list.length) return "";
  const team = getUserTeam();
  const regs = team.roster.filter(p => isForeignPlayer(p) && p.level !== "군보류");
  return `<div class="ext-box mb-8">
    <div class="section-title">외국인 재계약 협상 · 보류 마감 ${esc(list[0].r.deadlineLabel || "")} (D-${Math.max(0, list[0].r.expiresDay - calDay())})</div>
    ${list.map(({ r, i }) => {
      const p = r.player;
      const m = getPlayerOvrMetrics(p);
      const ct = foreignContractType(p);
      const dl = negDeadlineDay(r);
      const lock = negLockText(r);
      return `<div class="fa-row">
        <div class="fa-main">
          <div><b>${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · ${esc(p.nationality || "")} · 종합 ${m.current2080}</span> <span class="fa-tag ${ct === "AQ" ? "is-asia" : "is-foreign"}">${ct}</span>${r.abroad ? ` <span class="fa-tag">${esc(r.abroad)} 관심</span>` : ""}</div>
          <div class="sub-info">지난 시즌 ${esc(foreignLastSeasonText(p))}</div>
          <div class="sub-info">현재 연봉 ${salaryText(p)} → 희망 ${r.askBonusWon ? `계약금 ${negMoney(r.askBonusWon, p)} + ` : ""}연봉 ${negMoney(r.askWon, p)} × ${r.askYears}년${dl != null ? ` · 협상 마감 D-${Math.max(0, dl - calDay())}` : ""}</div>
        </div>
        <div class="ext-act">
          ${lock ? `<span class="sub-info">${lock}</span>` : `<button class="btn-main" onclick="openNegotiation('EXT', ${i})">협상</button>`}
          <button class="btn-sub" onclick="giveUpForeignResign(${i})">재계약 포기</button>
          <button class="btn-sub" onclick="releaseKeepRights(${i})" title="3시즌 동안 다른 KBO 구단은 우리 허락 없이 영입할 수 없어요">보류권 유지 방출</button>
        </div>
      </div>`;
    }).join("")}
    <div class="sub-info">합의하면 이번 시즌 계약이 바로 적용됩니다 (FO/AQ 변경 가능). 마감까지 합의하지 못하거나 협상이 깨지면 자유계약선수가 됩니다. 현재 외국인 보유 ${regs.length}명.</div>
  </div>`;
}

/* ==================== 선수 기록 패널 (연봉 협상 · 재계약/FA 협상 · 면담) ==================== */
function recLineText(s, pitcher) {
  s = { ...createEmptyStats(), ...(s || {}) };
  if (pitcher) {
    const o = s.ipOuts || 0;
    return `${s.g}경기 ${s.w}승 ${s.l}패${s.sv ? ` ${s.sv}세` : ""}${s.hld ? ` ${s.hld}홀` : ""} · ${ipText(o)}이닝 · ERA ${per9(s.er, o)} · 탈삼진 ${s.k}${s.war != null ? ` · WAR ${warText(s.war)}` : ""}`;
  }
  const pa = s.ab + (s.bb || 0);
  return `${s.g}경기 타율 ${s.ab ? rate3(s.h / s.ab) : "-"} · ${s.hr}홈런 · ${s.rbi}타점 · 출루율 ${pa ? rate3((s.h + s.bb) / pa) : "-"} · 도루 ${s.sb || 0}${s.war != null ? ` · WAR ${warText(s.war)}` : ""}`;
}
function playerRecordPanelHtml(p, team, open = false) {
  if (!p) return "";
  const pitcher = isPitcherPos(p.pos);
  const log1 = (p.seasonLog || []).filter(x => x.league === "1군");
  const last = log1[log1.length - 1];
  const cur = p.stats || {};
  const hasCur = cur.g || cur.ab || cur.ipOuts;
  const tot = careerTotals(p, true);
  const seasons = (p.careerSeasons || 0) + (hasCur ? 1 : 0);
  const rows = seasonHistoryRows(p, team).filter(r => r.label === "통산" || (r.s && (r.s.g || r.s.ab || r.s.ipOuts)));
  return `<details class="rec-panel mb-8" ${open ? "open" : ""}>
    <summary>선수 기록 <span class="sub-info">· 직전 시즌 ${last ? last.year : "없음"} · 통산 ${seasons}시즌</span></summary>
    <div class="rec-lines">
      <div><span class="rec-tag">직전 시즌${last ? ` ${last.year}` : ""}</span> ${last ? recLineText(last.stats, pitcher) : "1군 기록 없음"}</div>
      ${hasCur ? `<div><span class="rec-tag">${state.seasonYear} 진행 중</span> ${recLineText({ ...cur, war: calcWar(cur, pitcher, p.pos) }, pitcher)}</div>` : ""}
      <div><span class="rec-tag">1군 통산</span> ${seasons ? recLineText(tot, pitcher) : "기록 없음"}</div>
    </div>
    ${rows.length > 1 ? statsTableHtml(rows, pitcher) : ""}
  </details>`;
}


/* ==================== 선수 검색 (상단 🔍 · 이름/별명 → 바로 선수 페이지) ==================== */
let playerSearchQuery = "";
function openPlayerSearch() {
  setText("actionModalTitle", "🔍 선수 검색");
  setHtml("actionModalBody", `
    <input type="search" id="playerSearchInput" class="search-input" placeholder="선수 이름 또는 별명 (2글자 이상 권장)" value="${esc(playerSearchQuery)}" oninput="playerSearchQuery=this.value; renderPlayerSearchResults()" autocomplete="off" />
    <div class="sub-info mt-6">10개 구단 · FA · 자유계약 · 웨이버 선수를 찾습니다. 이름을 누르면 선수 페이지로 이동합니다.</div>
    <div id="playerSearchResults" class="mt-8"></div>`);
  byId("actionModalBackdrop").style.display = "flex";
  renderPlayerSearchResults();
  setTimeout(() => { const i = byId("playerSearchInput"); if (i) { i.focus(); i.select(); } }, 50);
}
function playerSearchPool() {
  const out = [];
  state.teams.forEach(t => t.roster.forEach((p, i) => out.push({ p, where: t.name, user: t.isUser, open: `openPlayerDetailPage(${t.id}, ${i}, '__RET__')` })));
  (state.freeAgents || []).forEach((e, i) => e && e.player && out.push({ p: e.player, where: "FA (무소속)", open: `openFaPlayerPage('FA', ${i})` }));
  (state.freeAgentPool || []).forEach((e, i) => e && e.player && out.push({ p: e.player, where: "자유계약 (무소속)", open: `openFaPlayerPage('POOL', ${i})` }));
  (state.waivers || []).forEach((e, i) => e && e.player && out.push({ p: e.player, where: "웨이버 공시", open: `openFaPlayerPage('WAIVER', ${i})` }));
  return out;
}
function renderPlayerSearchResults() {
  const box = byId("playerSearchResults");
  if (!box) return;
  const q = String(playerSearchQuery || "").trim().toLowerCase();
  if (!q) { box.innerHTML = `<div class="sub-info">검색어를 입력하세요.</div>`; return; }
  const cur = document.querySelector(".view.active");
  const ret = cur && cur.id !== "view-player-detail" ? cur.id.replace(/^view-/, "") : "roster";
  const hits = playerSearchPool().filter(x => String(x.p.name || "").toLowerCase().includes(q) || String(x.p.nickname || "").toLowerCase().includes(q));
  hits.sort((a, b) => (String(b.p.name).toLowerCase().startsWith(q) - String(a.p.name).toLowerCase().startsWith(q)) || ((b.user ? 1 : 0) - (a.user ? 1 : 0)) || String(a.p.name).localeCompare(String(b.p.name), "ko"));
  if (!hits.length) { box.innerHTML = `<div class="sub-info">"${esc(playerSearchQuery.trim())}"에 맞는 선수가 없습니다.</div>`; return; }
  const shown = hits.slice(0, 40);
  box.innerHTML = `<div class="sub-info mb-6">${hits.length}명${hits.length > shown.length ? ` (앞의 ${shown.length}명만 표시 · 더 자세히 입력하세요)` : ""}</div>
    <div class="search-results">${shown.map(x => {
      const m = getPlayerOvrMetrics(x.p);
      return `<button class="search-hit${x.user ? " is-user" : ""}" onclick="closeActionModal(); ${x.open.replace("__RET__", ret)}">
        <span class="search-hit-name">${esc(x.p.name)}${x.p.nickname ? ` <span class="sub-info">"${esc(x.p.nickname)}"</span>` : ""}</span>
        <span class="sub-info">${posKorean(x.p)} · ${x.p.age}세 · 종합 ${m.current2080} · ${esc(x.where)}${x.p.level && !/무소속|웨이버/.test(x.where) ? ` (${x.p.level})` : ""}</span>
      </button>`;
    }).join("")}</div>`;
}

/* ==================== 프런트 연도별 기록 (인사 · 재정 · 병역) ==================== */
let pendingStaffLeaveReasons = {};
let frontHistYear = { FIN: null, STAFF: null, MIL: null };
function ensureFrontHistory() {
  if (!state.frontHistory || typeof state.frontHistory !== "object") state.frontHistory = {};
  ["fin", "hr", "mil"].forEach(k => { if (!Array.isArray(state.frontHistory[k])) state.frontHistory[k] = []; });
  return state.frontHistory;
}
function frontDateText() {
  try { const d = getCurrentSeasonDate(); return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; } catch (_) { return ""; }
}
function frontLog(kind, team, text) {
  const h = ensureFrontHistory();
  h[kind].push({ year: state.seasonYear, date: isOffseason() ? "비시즌" : frontDateText(), teamId: team.id, text });
  if (h[kind].length > 1500) h[kind] = h[kind].slice(-1500);
}
function userStaffSnapshot(team) {
  const out = {};
  const st = getSecondTeamForFirstTeam(team);
  [[team, "1군"], [st, "2군"]].forEach(([obj, lvl]) => ((obj && obj.staffList) || []).forEach(x => {
    out[`${x.name}|${lvl}`] = { name: x.name, role: x.role, lvl, sal: x.salaryWon || 0, yrs: x.contractYears || 1 };
  }));
  return out;
}
// 이전 기록과 비교해 코치 영입·이탈, 선수 입대·전역을 자동 기록 (어느 경로로 바뀌어도 잡힘)
function trackFrontChanges() {
  if (!state || !state.teams) return;
  const team = getUserTeam();
  if (!team) return;
  const staffNow = userStaffSnapshot(team);
  const milNow = {};
  team.roster.forEach(p => { milNow[p.id] = { m: p.military, name: p.name, pos: p.pos, branch: p.militaryBranch || "상무", end: p.militaryEndYear || null }; });
  const prev = state.frontTrack;
  if (prev && prev.teamId === team.id) {
    Object.entries(staffNow).forEach(([k, v]) => {
      const o = prev.staff[k];
      if (!o) frontLog("hr", team, `영입 · ${v.lvl} ${v.role} ${v.name} (${v.yrs}년 · 연 ${formatWon(v.sal)})`);
      else if (o.role !== v.role) frontLog("hr", team, `보직 변경 · ${v.lvl} ${v.name}: ${o.role} → ${v.role}`);
      else if (v.yrs > o.yrs) frontLog("hr", team, `재계약 · ${v.lvl} ${v.role} ${v.name} (+${v.yrs - o.yrs}년 · 연 ${formatWon(v.sal)})`);
    });
    Object.entries(prev.staff).forEach(([k, o]) => {
      if (staffNow[k]) return;
      const why = pendingStaffLeaveReasons[`${o.name}|${o.role}`] || "이탈";
      frontLog("hr", team, `${why} · ${o.lvl} ${o.role} ${o.name}`);
    });
    Object.entries(milNow).forEach(([id, v]) => {
      const o = prev.mil[id];
      if (o && o.m !== "복무중" && v.m === "복무중") frontLog("mil", team, `입대 · ${v.name}(${v.pos}) ${v.branch}${v.end ? ` · ${v.end} 전역 예정` : ""}`);
      if (o && o.m === "복무중" && v.m !== "복무중") frontLog("mil", team, `전역 · ${v.name}(${v.pos}) ${o.branch} · 팀 복귀`);
    });
  }
  pendingStaffLeaveReasons = {};
  state.frontTrack = { teamId: team.id, staff: staffNow, mil: milNow };
}
function financeRows(team) {
  const st = getSecondTeamForFirstTeam(team);
  const staffAll = [...(team.staffList || []), ...((st && st.staffList) || [])];
  const gate = ensureSeasonGate(team);
  const sup = calcOwnerSupportWon(team);
  return {
    baseBudget: team.baseBudgetWon || 0, support: sup, ownerBonus: team.ownerBonusWon || 0,
    capPenalty: team.capPenaltyDeductedWon || 0, releasePaid: team.releasePaidWon || 0, signingBonus: team.signingBonusWon || 0,
    incentivePaid: team.incentivePaidWon || 0, tradeCash: team.tradeCashWon || 0, deficitCarry: team.deficitCarryWon || 0,
    budget: team.budgetWon || 0, payroll: getTeamPayrollWon(team), staffPay: staffAll.reduce((a, x) => a + (x.salaryWon || 0), 0),
    gate: gate.revenueWon || 0, homeGames: gate.homeGames || 0, room: getBudgetRoomWon(team)
  };
}
function snapshotFinanceYear(year) {
  const h = ensureFrontHistory();
  const team = getUserTeam();
  h.fin = h.fin.filter(f => !(f.year === year && f.teamId === team.id));
  const arch = { w: team.w || 0, l: team.l || 0, d: team.d || 0 };
  h.fin.push({ year, teamId: team.id, team: team.name, ...financeRows(team), ...arch, trust: team.owner ? team.owner.trust : null, fan: team.fanInterest ?? 50 });
  // 그해 마지막 복무 현황도 같이 남김
  h.mil.push({ year, teamId: team.id, date: "시즌 종료", text: `복무중 ${team.roster.filter(p => p.military === "복무중").map(p => `${p.name}(${p.militaryBranch || "상무"})`).join(", ") || "없음"} · 미필 ${team.roster.filter(p => p.military === "미필").length}명`, summary: true });
}
function setFrontHistYear(kind, y) { frontHistYear[kind] = y; renderFront(); }
function frontYearChips(kind, years) {
  const cur = frontHistYear[kind] && years.includes(frontHistYear[kind]) ? frontHistYear[kind] : years[0];
  return { cur, html: `<div class="filter-row mb-8">${years.map(y => `<button class="${y === cur ? "btn-sm" : "btn-sub"}" onclick="setFrontHistYear('${kind}', ${y})">${y}${y === state.seasonYear ? " (올해)" : ""}</button>`).join("")}</div>` };
}
function frontEventsHistoryHtml(kind, title, emptyText) {
  const team = getUserTeam();
  const key = kind === "STAFF" ? "hr" : "mil";
  const list = ensureFrontHistory()[key].filter(e => e.teamId === team.id);
  const years = [...new Set([state.seasonYear, ...list.map(e => e.year)])].sort((a, b) => b - a);
  if (!frontHistYear[kind] && !list.some(e => e.year === state.seasonYear) && list.length) frontHistYear[kind] = Math.max(...list.map(e => e.year));
  const { cur, html } = frontYearChips(kind, years);
  const rows = list.filter(e => e.year === cur).reverse();
  return `<div class="section-title mt-10">${title}</div>${html}${rows.length ? `<div class="table-wrap"><table class="pd-kv front-hist"><tbody>${rows.map(e => `<tr><th>${esc(e.date || "")}</th><td>${e.summary ? `<span class="sub-info">${esc(e.text)}</span>` : esc(e.text)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="sub-info">${cur}년 ${emptyText}</div>`}`;
}
function frontFinanceHistoryHtml() {
  const team = getUserTeam();
  const list = ensureFrontHistory().fin.filter(f => f.teamId === team.id);
  const rows = [{ ...financeRows(team), year: state.seasonYear, w: team.w || 0, l: team.l || 0, d: team.d || 0, fan: team.fanInterest ?? 50, trust: team.owner ? team.owner.trust : null, live: true }, ...list.slice().sort((a, b) => b.year - a.year)];
  const cols = [
    ["성적", f => `${f.w}승${f.d ? ` ${f.d}무` : ""} ${f.l}패`], ["운영 예산", f => formatWon(f.budget)], ["선수 연봉", f => formatWon(f.payroll)],
    ["코치 연봉", f => formatWon(f.staffPay)], ["예산 여유", f => `<span class="${f.room >= 0 ? "money-pos" : "res-loss"}">${formatWon(f.room)}</span>`],
    ["입장 수입", f => formatWon(f.gate)], ["구단주 지원", f => formatWon(f.support)], ["계약금", f => formatWon(f.signingBonus)],
    ["방출 연봉", f => formatWon(f.releasePaid)], ["캡 제재", f => formatWon(f.capPenalty)], ["팬 관심", f => f.fan], ["구단주 신뢰", f => f.trust ?? "-"]
  ];
  return `<div class="section-title">📒 연도별 재정 기록 <span class="sub-info">(올해는 현재 기준 · 지난 시즌은 시즌 종료 시점)</span></div>
    <div class="swipe-hint">← 표를 옆으로 밀어서 더 보기 →</div>
    <div class="table-wrap swipe-table stats-wide"><table class="team-rec"><thead><tr><th>연도</th>${cols.map(c => `<th>${c[0]}</th>`).join("")}</tr></thead><tbody>
    ${rows.map(f => `<tr class="${f.live ? "is-user" : ""}"><td>${f.year}${f.live ? "*" : ""}</td>${cols.map(c => `<td>${c[1](f)}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div>${list.length ? "" : `<div class="sub-info mt-6">지난 시즌 기록은 이번 업데이트 이후 시즌이 끝날 때부터 쌓입니다.</div>`}`;
}
/* ==================== 기록실 · 팀 기록 (우리 팀 선수 기록 모아 보기) ====================
   타자/투수 · 기간(올해 1군 · 올해 2군 · 직전 시즌 · 1군 통산) · 열 눌러 정렬 · 이름 누르면 선수 상세.
   10개 구단 팀 기록·역대 순위는 [팀 순위] 탭 */
let myRec = { type: "BAT", period: "CUR", sort: null, desc: true, qual: false };
// 규정타석·규정이닝 (KBO: 1군 팀 경기수×3.1타석 / ×1이닝, 퓨처스 ×2.7 / ×0.8, 통산 3000타석 / 1000이닝)
function myRecQualLine(team, period) {
  if (period === "CAREER") return { pa: 3000, outs: 3000, label: "통산 3000타석 · 1000이닝" };
  let g, paM = 3.1, ipM = 1;
  if (period === "CUR") g = (team.w || 0) + (team.l || 0) + (team.d || 0);
  else if (period === "FUT") { g = Math.max(0, ...team.roster.map(p => (p.stats2 && p.stats2.g) || 0)); paM = 2.7; ipM = 0.8; }
  else g = SEASON_GAMES;
  const pa = Math.floor(g * paM), outs = Math.floor(g * ipM) * 3;
  return { pa, outs, label: `팀 ${g}경기 기준 규정타석 ${pa} · 규정이닝 ${outs / 3}` };
}
function setMyRec(k, v) {
  if (k === "sort") { if (myRec.sort === v) myRec.desc = !myRec.desc; else { myRec.sort = v; myRec.desc = !MYREC_LOWER.includes(v); } }
  else if (k === "qual") myRec.qual = !myRec.qual;
  else { myRec[k] = v; if (k === "type") myRec.sort = null; }
  renderRecordsTab();
}
const MYREC_LOWER = ["era", "whip"];
function myRecStats(p, period) {
  if (period === "CUR") return p.stats || {};
  if (period === "FUT") return p.stats2 || {};
  if (period === "LAST") { const l = (p.seasonLog || []).filter(e => e.league === "1군"); const last = l[l.length - 1]; return last && last.year === state.seasonYear - 1 ? last.stats : {}; }
  return careerTotals(p, true);
}
function myTeamRecordsHtml() {
  const team = getUserTeam();
  const pitcherView = myRec.type === "PIT";
  const z = s => ({ ...createEmptyStats(), ...(s || {}) });
  const rows = team.roster.filter(p => isPitcherPos(p.pos) === pitcherView).map(p => ({ p, s: z(myRecStats(p, myRec.period)) }))
    .filter(r => pitcherView ? r.s.g || r.s.ipOuts : r.s.g || r.s.ab);
  const qline = myRecQualLine(team, myRec.period);
  const totalRows = rows.length;
  if (myRec.qual) {
    const keep = rows.filter(r => pitcherView ? (r.s.ipOuts || 0) >= qline.outs : (r.s.ab + r.s.bb) >= qline.pa);
    rows.length = 0; keep.forEach(r => rows.push(r));
  }
  const B = [
    ["g", "경기", s => s.g, v => v], ["pa", "타석", s => s.ab + s.bb, v => v], ["ab", "타수", s => s.ab, v => v],
    ["avg", "타율", s => s.ab ? s.h / s.ab : 0, v => rate3(v)], ["h", "안타", s => s.h, v => v], ["d2", "2루타", s => s.d2 || 0, v => v],
    ["hr", "홈런", s => s.hr, v => v], ["rbi", "타점", s => s.rbi, v => v], ["r", "득점", s => s.r || 0, v => v], ["sb", "도루", s => s.sb || 0, v => v],
    ["bb", "볼넷", s => s.bb || 0, v => v], ["so", "삼진", s => s.so, v => v],
    ["obp", "출루율", s => (s.ab + s.bb) ? (s.h + s.bb) / (s.ab + s.bb) : 0, v => rate3(v)],
    ["ops", "OPS", s => (s.ab + s.bb ? (s.h + s.bb) / (s.ab + s.bb) : 0) + (s.ab ? (s.h + (s.d2 || 0) + 2 * (s.d3 || 0) + 3 * s.hr) / s.ab : 0), v => rate3(v)]
  ];
  const P = [
    ["g", "경기", s => s.g, v => v], ["gs", "선발", s => s.gs || 0, v => v], ["w", "승", s => s.w, v => v], ["l", "패", s => s.l, v => v],
    ["sv", "세", s => s.sv, v => v], ["hld", "홀", s => s.hld || 0, v => v], ["ip", "이닝", s => s.ipOuts, v => ipText(v)],
    ["era", "ERA", s => s.ipOuts ? s.er * 27 / s.ipOuts : 99, v => v === 99 ? "-" : v.toFixed(2)], ["k", "탈삼진", s => s.k, v => v],
    ["bba", "볼넷", s => s.bba || 0, v => v], ["ha", "피안타", s => s.ha || 0, v => v], ["hra", "피홈런", s => s.hra || 0, v => v],
    ["whip", "WHIP", s => s.ipOuts ? ((s.ha || 0) + (s.bba || 0)) * 3 / s.ipOuts : 99, v => v === 99 ? "-" : v.toFixed(2)]
  ];
  const cols = [...(pitcherView ? P : B), ["war", "WAR", (s, p) => calcWar(s, pitcherView, p.pos), v => warText(v)]];
  const sortKey = myRec.sort || (pitcherView ? "ip" : "pa");
  const col = cols.find(c => c[0] === sortKey) || cols[0];
  rows.sort((a, b) => (myRec.desc ? -1 : 1) * (col[2](a.s, a.p) - col[2](b.s, b.p)));
  // 합계 행
  const tot = z({});
  rows.forEach(r => Object.keys(tot).forEach(k => { tot[k] += r.s[k] || 0; }));
  const th = c => `<th class="clickable-name ${sortKey === c[0] ? "highlight" : ""}" onclick="setMyRec('sort','${c[0]}')">${c[1]}${sortKey === c[0] ? (myRec.desc ? " ▾" : " ▴") : ""}</th>`;
  const per = { CUR: `${state.seasonYear} 1군`, FUT: `${state.seasonYear} 2군(퓨처스)`, LAST: `${state.seasonYear - 1} 1군 (직전 시즌)`, CAREER: "1군 통산 (지금 우리 팀 선수)" }[myRec.period];
  const qualTxt = myRec.qual ? `${pitcherView ? "규정이닝" : "규정타석"} 이상 ${rows.length}명 / 전체 ${totalRows}명` : `${rows.length}명`;
  const table = rows.length ? `<div class="swipe-hint">← 표를 옆으로 밀어서 더 보기 →</div>
    <div class="table-wrap swipe-table stats-wide"><table class="team-rec my-rec"><thead><tr><th>선수</th>${cols.map(th).join("")}</tr></thead><tbody>
    ${rows.map(r => `<tr><td><span class="clickable-name${recallNameCls(r.p)}"${recallNameTitle(r.p)} onclick="openPlayerDetailPage(${team.id}, ${team.roster.indexOf(r.p)}, 'records')">${esc(r.p.name)}</span><div class="sub-info">${r.p.pos} · ${r.p.level}</div></td>${cols.map(c => `<td>${c[3](c[2](r.s, r.p))}</td>`).join("")}</tr>`).join("")}
    <tr class="is-user"><td>합계</td>${cols.map(c => `<td>${c[0] === "war" ? warText(rows.reduce((a, r) => a + calcWar(r.s, pitcherView, r.p.pos), 0)) : c[3](c[2](tot, rows[0].p))}</td>`).join("")}</tr>
    </tbody></table></div>` : `<div class="sub-info">${myRec.qual && totalRows ? `${per} ${pitcherView ? "규정이닝" : "규정타석"}을 채운 ${pitcherView ? "투수" : "타자"}가 없습니다. (${qline.label})` : `${per} 기록이 있는 ${pitcherView ? "투수" : "타자"}가 없습니다.`}</div>`;
  return myRecTabsHtml(team) + `<div class="section-title">${esc(team.name)} ${pitcherView ? "투수" : "타자"} 기록 <span class="sub-info">(${per} · ${qualTxt} · 열 이름을 누르면 정렬 · 이름을 누르면 선수 상세)</span></div>${myRec.qual ? `<div class="sub-info mb-6">${myRec.period === "CAREER" ? (pitcherView ? "통산 1000이닝 이상" : "통산 3000타석 이상") : qline.label.replace(pitcherView ? /규정타석 \d+ · / : / · 규정이닝 [\d.]+/, "")}</div>` : ""}${table}`;
}
function myRecTabsHtml(team) {
  const b = (k, v, l) => `<button class="${myRec[k] === v ? "btn-sm" : "btn-sub"}" onclick="setMyRec('${k}','${v}')">${l}</button>`;
  return `<div class="filter-row mb-6">${b("type", "BAT", "타자")}${b("type", "PIT", "투수")}<button class="${myRec.qual ? "btn-sm" : "btn-sub"}" onclick="setMyRec('qual')">${myRec.qual ? "✓ " : ""}${myRec.type === "PIT" ? "규정이닝" : "규정타석"} 이상만</button></div>
    <div class="filter-row mb-8">${b("period", "CUR", "올해 1군")}${b("period", "FUT", "올해 2군")}${b("period", "LAST", "직전 시즌")}${b("period", "CAREER", "1군 통산")}</div>`;
}

/* ==================== 기록실 · 팀 순위 (10개 구단 팀 기록 · 역대 시즌 순위) ==================== */
function teamSeasonStats(t) {
  const z = { ab: 0, h: 0, hr: 0, rbi: 0, r: 0, sb: 0, bb: 0, so: 0, d2: 0, d3: 0, ipOuts: 0, er: 0, k: 0, bba: 0, ha: 0, hra: 0, sv: 0, hld: 0 };
  (t.roster || []).forEach(p => { const s = p.stats || {}; Object.keys(z).forEach(k => { z[k] += s[k] || 0; }); });
  return z;
}
function teamRateCols(z) {
  const pa = z.ab + z.bb;
  const obp = pa ? (z.h + z.bb) / pa : 0;
  const slg = z.ab ? (z.h + z.d2 + 2 * z.d3 + 3 * z.hr) / z.ab : 0;
  return { avg: z.ab ? z.h / z.ab : 0, ops: obp + slg, era: z.ipOuts ? z.er * 27 / z.ipOuts : 0, whip: z.ipOuts ? (z.ha + z.bba) * 3 / z.ipOuts : 0 };
}
let teamRecSort = "rank";
function setTeamRecSort(k) { teamRecSort = k; renderRecordsTab(); }
function teamRecordsHtml() {
  const user = getUserTeam();
  // 새 시즌 경기 전(오프시즌 포함)이면 직전 시즌 기록을 보여 줌
  const lastArch = (state.seasonArchives || [])[(state.seasonArchives || []).length - 1];
  const noGames = state.teams.every(t => !((t.w || 0) + (t.l || 0) + (t.d || 0)));
  const usePrev = noGames && lastArch && (lastArch.standings || []).some(x => x.ts);
  const rows = usePrev
    ? lastArch.standings.map(x => { const t0 = state.teams.find(t => t.id === x.id) || { id: x.id, name: x.name }; return { t: { ...t0, w: x.w, l: x.l, d: x.d || 0 }, rank: x.rank, z: x.ts || teamSeasonStats({}), c: teamRateCols(x.ts || teamSeasonStats({})) }; })
    : sortByWinPct(state.teams).map((t, i) => { const z = teamSeasonStats(t); return { t, rank: i + 1, z, c: teamRateCols(z) }; });
  const cols = [
    ["avg", "타율", r => r.c.avg, v => rate3(v), false], ["ops", "OPS", r => r.c.ops, v => rate3(v), false],
    ["hr", "홈런", r => r.z.hr, v => v, false], ["r", "득점", r => r.z.r, v => v, false], ["sb", "도루", r => r.z.sb, v => v, false],
    ["era", "ERA", r => r.c.era, v => v ? v.toFixed(2) : "-", true], ["whip", "WHIP", r => r.c.whip, v => v ? v.toFixed(2) : "-", true],
    ["k", "탈삼진", r => r.z.k, v => v, false], ["sv", "세이브", r => r.z.sv, v => v, false]
  ];
  const col = cols.find(c => c[0] === teamRecSort);
  const sorted = col ? rows.slice().sort((a, b) => col[4] ? col[2](a) - col[2](b) : col[2](b) - col[2](a)) : rows;
  const best = {};
  cols.forEach(c => { const vals = rows.map(c[2]).filter(v => v > 0); best[c[0]] = vals.length ? (c[4] ? Math.min(...vals) : Math.max(...vals)) : null; });
  const th = (k, l) => `<th class="clickable-name ${teamRecSort === k ? "highlight" : ""}" onclick="setTeamRecSort('${k}')">${l}${teamRecSort === k ? " ▾" : ""}</th>`;
  const cur = `<div class="section-title">${usePrev ? `${lastArch.year} 시즌 팀 기록 (직전 시즌)` : `${state.seasonYear} 시즌 팀 기록`} <span class="sub-info">(1군 · ${usePrev ? "시즌 종료 시점" : "현재 소속 선수 기준"} · 열 이름을 누르면 정렬)</span></div>
    <div class="swipe-hint">← 표를 옆으로 밀어서 더 보기 →</div>
    <div class="table-wrap swipe-table"><table class="team-rec"><thead><tr>${th("rank", "순위")}<th>구단</th><th>승-무-패</th>${cols.map(c => th(c[0], c[1])).join("")}</tr></thead><tbody>
    ${sorted.map(r => `<tr class="${r.t.id === user.id ? "is-user" : ""}"><td>${r.rank}</td><td>${esc(r.t.roster ? teamShort(r.t) : r.t.name)}</td><td>${r.t.w}-${r.t.d || 0}-${r.t.l}</td>${cols.map(c => { const v = c[2](r); return `<td class="${best[c[0]] != null && v === best[c[0]] ? "money-pos" : ""}">${c[3](v)}</td>`; }).join("")}</tr>`).join("")}
    </tbody></table></div>`;
  const arch = (state.seasonArchives || []).slice().reverse();
  const hist = arch.length ? arch.map(a => {
    const st = a.standings || [];
    const mine = st.find(x => x.id === user.id || x.name === user.name);
    return `<details class="news-item"><summary><span class="news-head"><b>${a.year}</b> · 우승 ${esc(a.champion || "-")}${mine ? ` · <span class="highlight">우리 팀 ${mine.rank}위 (${mine.w}승 ${mine.l}패)</span>` : ""}</span></summary>
      <div class="table-wrap"><table class="team-rec"><thead><tr><th>순위</th><th>구단</th><th>승-무-패</th><th>승률</th><th>타율</th><th>홈런</th><th>ERA</th></tr></thead><tbody>
      ${st.map(x => { const c = x.ts ? teamRateCols(x.ts) : null; return `<tr class="${x.id === user.id || x.name === user.name ? "is-user" : ""}"><td>${x.rank}</td><td>${esc(x.name)}${a.psChampionId != null && x.id === a.psChampionId ? " 🏆" : ""}</td><td>${x.w}-${x.d || 0}-${x.l}</td><td>${rate3(x.w / Math.max(1, x.w + x.l))}</td><td>${c ? rate3(c.avg) : "-"}</td><td>${x.ts ? x.ts.hr : "-"}</td><td>${c && c.era ? c.era.toFixed(2) : "-"}</td></tr>`; }).join("")}
      </tbody></table></div></details>`;
  }).join("") : `<div class="sub-info">시즌이 끝나면 여기에 쌓입니다.</div>`;
  const myRows = arch.map(a => (a.standings || []).find(x => x.id === user.id || x.name === user.name)).filter(Boolean);
  const titles = arch.filter(a => a.champion === user.name).length;
  const summary = myRows.length ? `<div class="sub-info mb-6">${esc(user.name)} 역대 ${myRows.length}시즌 · ${myRows.reduce((s, x) => s + x.w, 0)}승 ${myRows.reduce((s, x) => s + (x.d || 0), 0)}무 ${myRows.reduce((s, x) => s + x.l, 0)}패 · 우승 ${titles}회 · 최고 ${Math.min(...myRows.map(x => x.rank))}위</div>` : "";
  return cur + `<div class="section-title mt-10">역대 시즌 순위</div>${summary}${hist}`;
}

/* ==================== 선수 비교 ====================
   로스터 표의 [비교] 또는 선수 상세의 [+ 선수 비교에 추가]로 최대 4명까지 담고, 로스터 위 비교 막대에서 [비교 보기].
   다른 구단 선수도 담을 수 있음 (경쟁 포지션 · 트레이드 대상 비교) */
let compareIds = [];
const COMPARE_MAX = 4;
function findPlayerAnywhere(pid) {
  for (const t of state.teams) { const p = t.roster.find(x => x.id === pid); if (p) return { p, t }; }
  return null;
}
function toggleCompare(pid) {
  if (compareIds.includes(pid)) compareIds = compareIds.filter(x => x !== pid);
  else {
    if (compareIds.length >= COMPARE_MAX) { notify(`선수 비교는 ${COMPARE_MAX}명까지 담을 수 있습니다.`); return; }
    compareIds.push(pid);
  }
  if (byId("rosterBody")) renderRoster();
  if (typeof detailCtx !== "undefined" && byId("view-player-detail") && byId("view-player-detail").classList.contains("active")) renderPlayerDetailPage();
}
function clearCompare() { compareIds = []; renderRoster(); }
function renderCompareBar() {
  let bar = byId("compareBar");
  const host = byId("rosterSquadCounts");
  if (!bar && host) { bar = document.createElement("div"); bar.id = "compareBar"; host.insertAdjacentElement("afterend", bar); }
  if (!bar) return;
  compareIds = compareIds.filter(id => findPlayerAnywhere(id));
  if (!compareIds.length) { bar.className = "compare-bar is-empty"; bar.innerHTML = `<span class="sub-info">선수 비교: 표의 [비교]를 눌러 최대 ${COMPARE_MAX}명까지 담아 보세요. 다른 구단 선수도 됩니다.</span>`; return; }
  bar.className = "compare-bar";
  bar.innerHTML = `<span><b>선수 비교</b> ${compareIds.map(id => esc(findPlayerAnywhere(id).p.name)).join(" · ")}</span>
    <span class="hstack"><button class="btn-xs" ${compareIds.length >= 2 ? "" : "disabled"} onclick="openCompare()">비교 보기 (${compareIds.length})</button><button class="btn-xs" onclick="clearCompare()">비우기</button></span>`;
}
function openCompare() {
  const list = compareIds.map(findPlayerAnywhere).filter(Boolean);
  if (list.length < 2) { notify("두 명 이상 담아야 비교할 수 있습니다."); return; }
  const anyP = list.some(x => isPitcherPos(x.p.pos)), anyB = list.some(x => !isPitcherPos(x.p.pos));
  // [라벨, 값 함수(숫자 또는 null), 표시 함수, 낮을수록 좋음]
  const R = k => x => x.p[k] != null ? toScale20To80(x.p[k]) : null;
  const S = x => ({ ...createEmptyStats(), ...(x.p.stats || {}) });
  const L = x => { const l = (x.p.seasonLog || []).filter(e => e.league === "1군"); return l.length ? { ...createEmptyStats(), ...l[l.length - 1].stats } : null; };
  const isP = x => isPitcherPos(x.p.pos);
  const sections = [
    ["기본", [
      ["종합", x => getPlayerOvrMetrics(x.p).current2080, v => v],
      ["잠재", x => getPlayerOvrMetrics(x.p).potential2080, v => v],
      ["나이", x => x.p.age, v => `${v}세`, true],
      ["연봉", x => x.p.salaryWon || 0, (v, x) => salaryText(x.p), true]
    ]]
  ];
  if (anyB) sections.push(["타격·수비 능력 (20~80)", [["컨택", "contact"], ["삼진 회피", "avoidK"], ["파워", "power"], ["갭", "gap"], ["선구안", "eye"], ["주루", "speed"], ["수비 범위", "range"], ["포구", "glove"], ["송구", "arm"]].map(([l, k]) => [l, x => isP(x) ? null : R(k)(x), v => v])]);
  if (anyP) sections.push(["투구 능력 (20~80)", [["구위", "stuff"], ["무브먼트", "movement"], ["제구", "control"], ["체력", "stamina"]].map(([l, k]) => [l, x => isP(x) ? R(k)(x) : null, v => v]).concat([["구속", x => isP(x) ? x.p.velocity || null : null, v => `${v}km`]])]);
  const batRows = (tag, get) => [
    [`${tag} 경기`, x => { const s = get(x); return s && !isP(x) ? s.g : null; }, v => v],
    [`${tag} 타율`, x => { const s = get(x); return s && !isP(x) && s.ab ? s.h / s.ab : null; }, v => rate3(v)],
    [`${tag} 홈런`, x => { const s = get(x); return s && !isP(x) ? s.hr : null; }, v => v],
    [`${tag} 타점`, x => { const s = get(x); return s && !isP(x) ? s.rbi : null; }, v => v],
    [`${tag} OPS`, x => { const s = get(x); if (!s || isP(x) || !s.ab) return null; const pa = s.ab + s.bb; return (s.h + s.bb) / pa + (s.h + (s.d2 || 0) + 2 * (s.d3 || 0) + 3 * s.hr) / s.ab; }, v => rate3(v)],
    [`${tag} 도루`, x => { const s = get(x); return s && !isP(x) ? s.sb || 0 : null; }, v => v]
  ];
  const pitRows = (tag, get) => [
    [`${tag} 경기`, x => { const s = get(x); return s && isP(x) ? s.g : null; }, v => v],
    [`${tag} 이닝`, x => { const s = get(x); return s && isP(x) ? s.ipOuts : null; }, v => ipText(v)],
    [`${tag} 승-패-세`, x => { const s = get(x); return s && isP(x) ? s.w : null; }, (v, x) => { const s = get(x); return `${s.w}-${s.l}-${s.sv}`; }],
    [`${tag} ERA`, x => { const s = get(x); return s && isP(x) && s.ipOuts ? s.er * 27 / s.ipOuts : null; }, v => v.toFixed(2), true],
    [`${tag} WHIP`, x => { const s = get(x); return s && isP(x) && s.ipOuts ? ((s.ha || 0) + (s.bba || 0)) * 3 / s.ipOuts : null; }, v => v.toFixed(2), true],
    [`${tag} 탈삼진`, x => { const s = get(x); return s && isP(x) ? s.k : null; }, v => v]
  ];
  const warRow = (tag, get) => [`${tag} WAR`, x => { const s = get(x); return s ? calcWar(s, isP(x), x.p.pos) : null; }, v => warText(v)];
  const recRows = (tag, get) => [...(anyB ? batRows(tag, get) : []), ...(anyP ? pitRows(tag, get) : []), warRow(tag, get)];
  sections.push([`${state.seasonYear} 시즌`, recRows("올해", S)]);
  sections.push(["직전 시즌", recRows("직전", L)]);
  sections.push(["1군 통산", recRows("통산", x => ({ ...createEmptyStats(), ...careerTotals(x.p, true) }))]);
  const body = sections.map(([title, rows]) => `<tr class="cmp-sec"><th colspan="${list.length + 1}">${title}</th></tr>` + rows.map(([label, fn, fmt, lower]) => {
    const vals = list.map(x => { const v = fn(x); return v == null || Number.isNaN(v) ? null : v; });
    const nums = vals.filter(v => v != null);
    const best = nums.length > 1 ? (lower ? Math.min(...nums) : Math.max(...nums)) : null;
    const allSame = nums.length > 1 && nums.every(v => v === nums[0]);
    return `<tr><th>${label}</th>${vals.map((v, i) => `<td class="${best != null && !allSame && v === best ? "cmp-best" : ""}">${v == null ? "-" : fmt(v, list[i])}</td>`).join("")}</tr>`;
  }).join("")).join("");
  setText("actionModalTitle", `선수 비교 (${list.length}명)`);
  setHtml("actionModalBody", `
    <div class="table-wrap"><table class="cmp-tbl"><thead><tr><th></th>${list.map(x => `<th><span class="clickable-name${recallNameCls(x.p)}" onclick="closeActionModal();openPlayerDetailPage(${x.t.id}, ${x.t.roster.indexOf(x.p)}, 'roster')">${esc(x.p.name)}</span><div class="sub-info">${esc(teamShort(x.t))} · ${x.p.pos} · ${x.p.level}</div></th>`).join("")}</tr></thead>
    <tbody>${body}</tbody></table></div>
    <div class="sub-info mt-6">초록 굵은 글씨가 가장 좋은 값입니다 (나이·연봉·ERA·WHIP는 낮을수록). 이름을 누르면 선수 상세로 갑니다.</div>
    <button class="btn-sub btn-block mt-6" onclick="closeActionModal()">닫기</button>`);
  byId("actionModalBackdrop").style.display = "flex";
}

/* ==================== 언해피(불만) ==================== */
// 불만 지수(0~100)가 60을 넘으면 '언해피' → 구단에 트레이드 요청. 30 아래로 내려가면 풀림
//   쌓이는 이유: 실력(55+)이 되는데 2군에 오래 있음 · 충성도 25 미만 · 팀 성적 부진(30세 이상 주전급) · 미계약 보류 · 재계약 요청 거절/무시
//   언해피 선수는 그 구단과 협상 자체를 거부: 연봉 협상 · 재계약 요청 없음 · FA가 돼도 원소속 구단과는 협상 안 함
//   [면담]으로 달래 볼 수 있음 (7일에 한 번, 명성·충성도가 높을수록 성공률↑)
function bumpUnhappy(p, team, amount, reason) {
  p.unhappyMeter = Math.max(0, Math.min(100, (p.unhappyMeter || 0) + amount));
  if (reason && amount > 0) p.unhappyReason = reason;
  checkUnhappyState(p, team);
}

function checkUnhappyState(p, team) {
  if (!p.unhappy && (p.unhappyMeter || 0) >= 60) {
    p.unhappy = true;
    p.unhappyWithTeamId = team.id;
    p.loyalty = Math.max(0, getLoyalty(p) - 20);
    pushLeagueNews("트레이드 요청", { 팀: team.name, 선수: `${p.name}(${p.pos})`, 출신고: p.unhappyReason || "불만", 금액: "", 출신지역: "", 출신대: "" });
  } else if (p.unhappy && (p.unhappyMeter || 0) < 30) {
    p.unhappy = false;
    p.unhappyWithTeamId = null;
    if (team.isUser) pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name} 불만 해소, 다시 팀에 집중`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  }
}

function updateUnhappyWeekly() {
  state.teams.forEach(t => {
    const gp = (t.w || 0) + (t.l || 0);
    const pct = gp ? t.w / gp : 0.5;
    t.roster.forEach(p => {
      if (p.level === "군보류") return;
      const m = getPlayerOvrMetrics(p);
      const hurt = p.injury && p.injury.daysLeft > 0;
      let d = 0, why = "";
      if (p.level === "2군" && !p.isDevelopmental && !hurt && m.current2080 >= 55) { d += 6; why = "출전 기회 부족"; }
      if (p.level === "1군") d -= 3;
      if (getLoyalty(p) < 25) { d += 3; why = why || "구단과의 신뢰 문제"; }
      if (gp >= 30 && pct < 0.4 && p.age >= 30 && m.current2080 >= 55) { d += 2; why = why || "팀 성적 부진"; }
      if (p.unsignedHold) { d += 8; why = "연봉 미계약"; }
      if (!d) return;
      bumpUnhappy(p, t, d, why);
    });
  });
}

function isUnhappyWith(p, teamId) {
  return !!(p && p.unhappy && p.unhappyWithTeamId === teamId) || !!(p && !p.unhappy && p.grudgeTeamId === teamId);
}

function unhappyRefuseText(p) {
  return `${p.name} 측: "${p.unhappyReason || "구단에 대한 불만"} 때문에 지금은 구단과 어떤 협상도 하지 않겠습니다." (언해피 · 협상 거부)`;
}

function meetChance(p, team) {
  const pr = getTeamPrestige(team).score;
  return Math.max(0.1, Math.min(0.75, 0.25 + (pr - 50) * 0.01 + (getLoyalty(p) - 30) * 0.005 + (p.level === "1군" ? 0.1 : 0)));
}
// [면담] 누르면 먼저 면담 화면: 불만 이유 · 충성도 · 성공 확률 · 직전 시즌/통산 기록을 보고 진행
function meetUnhappyPlayer(pid) {
  const team = getUserTeam();
  const p = team.roster.find(x => x.id === pid);
  if (!p || !p.unhappy) return;
  if ((p.meetDay || -99) + 7 > calDay()) { notify(`${p.name}과(와)의 면담은 ${p.meetDay + 7 - calDay()}일 뒤에 다시 할 수 있습니다.`); return; }
  const m = getPlayerOvrMetrics(p);
  setText("actionModalTitle", `면담 · ${p.name}`);
  setHtml("actionModalBody", `
    <div class="neg-card">
      <div><b>${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · 종합 ${m.current2080} · ${p.level} · 연봉 ${salaryText(p)}</span> <span class="fa-tag is-asia">😠 불만</span></div>
      <div class="sub-info">불만 이유 <b>${esc(p.unhappyReason || "-")}</b> · 불만 지수 ${Math.round(p.unhappyMeter || 0)} · 충성도 ${getLoyalty(p)}</div>
      <div>면담 성공 확률 <b>${Math.round(meetChance(p, team) * 100)}%</b> <span class="sub-info">(구단 명성·충성도·1군 여부 반영 · 실패하면 불만 +5 · 7일에 한 번)</span></div>
    </div>
    ${playerRecordPanelHtml(p, team, true)}
    <button class="btn-main btn-block mt-6" onclick="doMeetUnhappyPlayer('${p.id}')">면담 진행</button>
`);
  byId("actionModalBackdrop").style.display = "flex";
}
function doMeetUnhappyPlayer(pid) {
  const team = getUserTeam();
  const p = team.roster.find(x => x.id === pid);
  closeActionModal();
  if (!p || !p.unhappy) return;
  p.meetDay = calDay();
  const chance = meetChance(p, team);
  if (Math.random() < chance) {
    p.unhappyMeter = 25;
    checkUnhappyState(p, team);
    notify(`면담 성공! ${p.name}의 불만이 풀렸습니다. 이제 협상에 응합니다. (성공 확률 ${Math.round(chance * 100)}%)`);
  } else {
    bumpUnhappy(p, team, 5, p.unhappyReason);
    notify(`면담 실패. ${p.name}은(는) 여전히 트레이드를 원합니다. (성공 확률 ${Math.round(chance * 100)}%) 1군 기용이나 트레이드를 고려해 보세요.`);
  }
  saveNow();
  renderAll();
}

function unhappyListHtml(team) {
  const list = team.roster.filter(p => p.unhappy);
  if (!list.length) return "";
  return `<div class="ext-box mt-8">
    <div><b>😠 언해피 선수 ${list.length}명</b> <span class="sub-info">구단과의 모든 협상을 거부합니다</span></div>
    ${list.map(p => `<div class="fa-row">
      <div class="fa-main"><b>${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.level} · 불만 ${p.unhappyMeter || 0} · ${esc(p.unhappyReason || "")}</span></div>
      <button class="btn-sub" onclick="meetUnhappyPlayer('${p.id}')">면담</button>
    </div>`).join("")}
  </div>`;
}

/* ==================== 포스트시즌 (KBO 방식) ==================== */
// 와일드카드 결정전: 4위 vs 5위 · 4위가 1승 안고 시작, 최대 2경기 (모두 4위 홈)
// 준플레이오프: 3위 vs WC 승자 · 5전 3선승 (1·2·5차전 3위 홈)
// 플레이오프: 2위 vs 준PO 승자 · 5전 3선승
// 한국시리즈: 1위 vs PO 승자 · 7전 4선승 (1·2·6·7차전 1위 홈)
// 포스트시즌은 15회까지 연장, 무승부는 승수에 넣지 않고 경기를 하나 더 치름. 기록은 정규시즌 기록에 넣지 않음
const PS_ROUNDS = [
  { key: "WC", name: "와일드카드 결정전", seeds: [3, 4], need: 2, headStart: 1, homeHigh: [1, 1] },
  { key: "SPO", name: "준플레이오프", seeds: [2, null], need: 3, headStart: 0, homeHigh: [1, 1, 0, 0, 1] },
  { key: "PO", name: "플레이오프", seeds: [1, null], need: 3, headStart: 0, homeHigh: [1, 1, 0, 0, 1] },
  { key: "KS", name: "한국시리즈", seeds: [0, null], need: 4, headStart: 0, homeHigh: [1, 1, 0, 0, 0, 1, 1] }
];
const PS_MAX_INNINGS = 15;

function isPostseasonActive() {
  return !!(state.postseason && state.postseason.year === state.seasonYear && !state.postseason.done);
}

function startPostseason() {
  const sorted = sortByWinPct(state.teams);
  state.postseason = { year: state.seasonYear, seeds: sorted.slice(0, 5).map(t => t.id), round: 0, series: [], champion: null, done: false, day: 0 };
  psOpenRound(0, sorted[4].id);
  const user = getUserTeam();
  const seed = state.postseason.seeds.indexOf(user.id);
  pushLeagueNews("계약", { 팀: "KBO", 선수: `${state.seasonYear} 포스트시즌 개막 · ${sorted.slice(0, 5).map((t, i) => `${i + 1}위 ${t.name}`).join(", ")}`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  state.logs.unshift({ title: `${state.seasonYear} 포스트시즌 진출 확정`, items: [seed >= 0 ? `<span class="highlight">[내 팀] ${esc(user.name)} 정규시즌 ${seed + 1}위로 가을야구 진출!</span>` : `[내 팀] ${esc(user.name)} 포스트시즌 진출 실패`, ...sorted.slice(0, 5).map((t, i) => `${i + 1}위 ${esc(t.name)}`)] });
}

function psOpenRound(r, lowTeamId) {
  const def = PS_ROUNDS[r];
  const ps = state.postseason;
  ps.round = r;
  ps.series.push({ key: def.key, name: def.name, highId: ps.seeds[def.seeds[0]], lowId: lowTeamId, winsHigh: def.headStart, winsLow: 0, need: def.need, games: [], winnerId: null });
}

function psCurrentSeries() {
  const ps = state.postseason;
  return ps ? ps.series[ps.series.length - 1] : null;
}

function psPrepareCtx(series) {
  const def = PS_ROUNDS.find(d => d.key === series.key);
  const n = series.games.length;
  const highHome = def.homeHigh[Math.min(n, def.homeHigh.length - 1)] === 1;
  const high = getTeamById(series.highId), low = getTeamById(series.lowId);
  const homeTeam = highHome ? high : low, awayTeam = highHome ? low : high;
  [homeTeam, awayTeam].forEach(t => ensureTeamLineup(t));
  const att = rollAttendance(homeTeam, { isWeekend: true, isRival: true });
  recordGate(homeTeam, att);
  const homeStarter = pickTodayStarter(homeTeam), awayStarter = pickTodayStarter(awayTeam);
  return { homeTeam, awayTeam, isRival: true, att, homeStarter, awayStarter,
    homeBatters: pickTodayBatters(homeTeam, awayStarter), awayBatters: pickTodayBatters(awayTeam, homeStarter),
    dhPenalty: 0, postseason: true, seriesKey: series.key, gameNo: n + 1 };
}

// 하루에 한 경기. 직접 지휘가 켜져 있고 내 팀 경기면 ctx를 돌려줌 (경기 화면에서 진행)
function postseasonDayStep(options = {}) {
  const ps = state.postseason;
  ps.day += 1;
  state.calendarDay = calDay() + 1;
  const s = psCurrentSeries();
  const ctx = psPrepareCtx(s);
  const userIn = ctx.homeTeam.isUser || ctx.awayTeam.isUser;
  if (options.liveUser && userIn) return ctx;
  // 빠른 결과: 전력(현재 전력 + 정규시즌 승률 + 선발) 차이로 기대 득점을 정하고, 실제 야구처럼 퍼진 점수 분포에서 뽑음
  const home = ctx.homeTeam, away = ctx.awayTeam;
  const [sh, sa] = psQuickScores(home, away, ctx);
  applyPostseasonResult(ctx, sh, sa);
  return null;
}

/* ---------- 포스트시즌 빠른 결과 ----------
   예전: 점수 = 3 + 전력 × 0.08 + 0~5 난수 → 전력 차이가 거의 반영되지 않아(1위·5위 승률 차 2%p 안팎) 5위 팀 우승이 시즌마다 3% 꼴로 나오고,
   점수도 늘 3~8점 사이의 박빙만 나옴.
   지금: 팀 힘 = 현재 전력 + 정규시즌 승률 + 그날 선발 → 기대 득점(리그 평균 4.3점)을 팀 힘 차이만큼 올리고 내림.
   점수는 감마-포아송(음이항) 분포로 뽑아 0점 완봉 · 두 자릿수 득점도 가끔 나옴.
   앞 라운드를 치르고 올라온 팀은 그 경기 수만큼 마운드 소모 페널티(경기당 0.3, 최대 4) → 쉬고 기다린 상위 시드가 유리.
   점수 분포·시드별 우승 확률은 커밋 메모 참고 (5위 팀 우승은 1% 안팎). */
/* ---------- 구장별 파크팩터 (100 = 리그 평균) ----------
   r: 득점(안타·장타 포함) · hr: 홈런. 구장 이름(team.city)으로 기본값을 찾고, 구단 편집에서 직접 바꿀 수 있음(team.parkR/parkHr).
   기본값은 최근 KBO 구장 성향을 참고한 근사치 (잠실·고척 투수 친화, 라이온즈파크·문학 홈런 친화 등) */
const PARK_FACTOR_PRESETS = [
  ["고척", 96, 88], ["잠실", 92, 74], ["수원", 104, 110], ["위즈파크", 104, 110], ["문학", 103, 118], ["랜더스필드", 103, 118],
  ["한화생명", 101, 104], ["이글스파크", 101, 104], ["라이온즈파크", 108, 126], ["챔피언스필드", 103, 100], ["사직", 98, 92], ["NC파크", 102, 106]
];
// ===== 홈구장 목록 (구단 에디터 드롭다운) =====
// [이름(=team.city), 수용 인원, 지역]
const STADIUMS = [
  ["서울 고척", 16000, "서울"], ["서울 잠실", 25000, "서울"], ["수원 KT위즈파크", 20000, "경기"], ["인천 문학", 23000, "인천"],
  ["대전 한화생명", 20000, "대전"], ["대구 삼성라이온즈파크", 24000, "대구"], ["광주 챔피언스필드", 20500, "광주"],
  ["부산 사직", 24500, "부산"], ["창원 NC파크", 18000, "경남"], ["청주 야구장", 10000, "충북"], ["포항 야구장", 12000, "경북"], ["울산 문수야구장", 12000, "경남"]
];
const FUTURES_STADIUMS = [
  "고양 국가대표 야구훈련장", "이천 챔피언스파크", "이천 베어스파크", "익산 야구장", "강화 퓨처스필드", "서산 퓨처스 훈련장",
  "경산 볼파크", "함평 챌린저스필드", "김해 상동 야구장", "창원 마산 야구장", "문경 상무 야구장"
];
const FUTURES_DEFAULT_BY_TEAM = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; // 구단 순서대로 위 목록의 기본 2군 구장
function stadiumKeyOf(team) { return String((team && (team.stadium || team.city)) || "").trim(); }
// 설정 › 구장에서 고친 목록이 있으면 그걸 쓰고, 없으면 기본 목록
function stadiumList() {
  if (state && Array.isArray(state.stadiums) && state.stadiums.length) return state.stadiums;
  return STADIUMS.map(([name, cap, region]) => { const d = parkPresetDefault(name); return { name, cap, region, parkR: d.r, parkHr: d.hr }; });
}
function futuresStadiumList() {
  return state && Array.isArray(state.futuresStadiums) && state.futuresStadiums.length ? state.futuresStadiums : FUTURES_STADIUMS.slice();
}
function parkPresetDefault(name) {
  const hit = PARK_FACTOR_PRESETS.find(([k]) => String(name || "").includes(k));
  return hit ? { r: hit[1], hr: hit[2] } : { r: 100, hr: 100 };
}
function stadiumOptionsHtml(list, cur) {
  const names = list.map(x => (Array.isArray(x) ? x[0] : x && typeof x === "object" ? x.name : x));
  const extra = cur && !names.includes(cur) ? [cur] : []; // 예전에 직접 적은 이름은 그대로 선택지에 남김
  return [...names, ...extra].map(n => `<option value="${esc(n)}"${n === cur ? " selected" : ""}>${esc(n)}</option>`).join("");
}
function stadiumSharers(team) { const k = stadiumKeyOf(team); return k ? state.teams.filter(t => t !== team && stadiumKeyOf(t) === k) : []; }
function onStadiumPick(name) {
  const s = stadiumList().find(x => x.name === name);
  if (s) { setVal("tBasicStadiumCap", s.cap); if (REGIONS.includes(s.region)) setVal("tBasicHomeRegion", s.region); }
  { const d = parkPresetFor({ city: name }); setVal("tBasicParkR", d.r); setVal("tBasicParkHr", d.hr); }
  const team = getTeamById(detailCtx.teamId);
  const share = state.teams.filter(t => t !== team && stadiumKeyOf(t) === name);
  setText("tBasicCityHint", share.length ? `${share.map(t => t.name).join(", ")}와(과) 같은 구장을 써요. 같은 날 두 팀이 동시에 홈경기를 치르지 않게 일정이 짜여요.` : "수용 인원과 연고 지역이 구장에 맞춰 바뀌어요.");
}
// 같은 구장을 쓰는 두 팀(예: 잠실)이 같은 날 둘 다 홈이면 한 경기의 홈·원정을 바꿈
// 시즌 동안 홈경기 수가 적은 팀이 홈을 가져가서 양쪽 홈경기 수가 비슷하게 유지됨
let sharedHomeTally = { year: 0, n: {} };
/* ---------- 시즌 일정: 같은 팀과 3연전 위주 (월요일은 경기 없음) ----------
   10팀이면 라운드(모든 팀이 한 번씩 짝을 이루는 대진) 9개 × 16경기일 = 144경기.
   한 라운드의 16경기 = 3연전 4번 + 2연전 2번, 홈은 시리즈마다 번갈아 (상대별 홈 8 · 원정 8).
   대진표는 시즌 연도로 정해지는 시드로 만들어 세이브에 따로 저장하지 않음 */
let seriesPlanCache = null;
function seededRng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function buildSeriesPlan() {
  const teams = [...state.teams].sort((a, b) => a.id - b.id);
  const n = teams.length;
  if (n < 4 || n % 2 || SEASON_GAMES % (n - 1)) return null;
  const perRound = SEASON_GAMES / (n - 1); // 16
  const n3 = Math.floor((perRound - 4) / 3), n2 = (perRound - n3 * 3) / 2; // 16 → 3연전 4 + 2연전 2
  if (!Number.isInteger(n2) || n2 % 2) return null;
  const rng = seededRng((state.seasonYear || 2026) * 7919 + teams.reduce((a, t) => a + t.id * 31, 0));
  // 원형 방식 라운드 대진
  const rest = teams.slice(1);
  const rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const circle = [teams[0], ...rest];
    const pairs = [];
    for (let i = 0; i < n / 2; i++) {
      const a = circle[i], b = circle[n - 1 - i];
      pairs.push((i + r) % 2 === 0 ? [a, b] : [b, a]);
    }
    // 같은 구장을 쓰는 두 팀은 같은 날 동시에 홈이 되지 않게 방향을 반대로
    teams.forEach(t => stadiumSharers(t).forEach(o => {
      if (o.id < t.id) return;
      const pt = pairs.find(p => p.includes(t)), po = pairs.find(p => p.includes(o));
      if (!pt || !po || pt === po) return;
      if ((pt[0] === t) === (po[0] === o)) po.reverse();
    }));
    rounds.push(pairs);
    rest.unshift(rest.pop());
  }
  // 라운드별 시리즈 블록: [길이, 홈 뒤집기]
  const blocks = { 3: [], 2: [] };
  rounds.forEach((_, r) => {
    for (let k = 0; k < n3; k++) blocks[3].push({ r, len: 3, flip: k % 2 });
    for (let k = 0; k < n2; k++) blocks[2].push({ r, len: 2, flip: k % 2 });
  });
  // 6경기일(=1주) 단위: 대부분 3+3, 2연전은 2+2+2 주로 묶어 고르게 배치
  const weeks2 = blocks[2].length / 3, weeks3 = blocks[3].length / 2;
  const totalWeeks = weeks2 + weeks3;
  const lens = [];
  for (let w = 0; w < totalWeeks; w++) {
    const is2 = Number.isInteger(weeks2) && Math.floor((w + 1) * weeks2 / totalWeeks) > Math.floor(w * weeks2 / totalWeeks);
    if (is2) lens.push(2, 2, 2); else lens.push(3, 3);
  }
  if (!Number.isInteger(weeks2) || !Number.isInteger(weeks3)) return null;
  if (state.seriesPlanV === 2) { const tl = tuesdayWeekLens(perRound, n3, n2, n - 1); if (tl) { lens.length = 0; lens.push(...tl); } }
  for (let attempt = 0; attempt < 300; attempt++) {
    const pool = { 3: [...blocks[3]], 2: [...blocks[2]] };
    const seq = [];
    let ok = true;
    for (const L of lens) {
      const last = seq.length ? seq[seq.length - 1].r : -1;
      const cand = pool[L].map((b, i) => i).filter(i => pool[L][i].r !== last);
      if (!cand.length) { ok = false; break; }
      const pick = cand[Math.floor(rng() * cand.length)];
      seq.push(pool[L][pick]); pool[L].splice(pick, 1);
    }
    if (!ok) continue;
    const dayBlock = [];
    seq.forEach(b => { for (let d = 0; d < b.len; d++) dayBlock.push(b); });
    return { key: seriesPlanKey(), rounds: rounds.map(ps => ps.map(([h, a]) => [h.id, a.id])), dayBlock };
  }
  return null;
}
// 화~일 한 주 단위 시리즈 길이: 꽉 찬 주는 3+3 또는 2+2+2, 개막 주·마지막 주는 남은 날에 맞춤
// (예: 수요일 개막 → 수·목 2연전 + 금~일 3연전). 하루만 남는 주는 옆 주와 합쳐 2연전으로
function tuesdayWeekLens(perRound, n3, n2, rounds) {
  const total3 = n3 * rounds, total2 = n2 * rounds;
  const segs = [];
  let cur = null, curKey = "";
  for (let d = 0; d < SEASON_GAMES; d++) {
    const dt = gameDayToDate(state.seasonYear, d + 1);
    const tue = new Date(dt); tue.setDate(tue.getDate() - ((dt.getDay() + 5) % 7)); // 그 주의 화요일
    const k = formatYmd(tue);
    if (k !== curKey) { cur = { n: 0 }; segs.push(cur); curKey = k; }
    cur.n++;
  }
  if (segs.length > 1 && segs[0].n === 1) { segs[1].n += 1; segs[1].first = true; segs.shift(); }
  if (segs.length > 1 && segs[segs.length - 1].n === 1) { segs[segs.length - 2].n += 1; segs[segs.length - 2].last = true; segs.pop(); }
  const firstIdx = 0, lastIdx = segs.length - 1;
  let fixed2 = 0, fixed3 = 0;
  const full = [];
  segs.forEach((g, i) => {
    let L = null;
    if (g.n === 7) L = g.first ? [2, 2, 3] : [3, 2, 2];
    else if (g.n === 5) L = i === firstIdx ? [2, 3] : [3, 2];
    else if (g.n === 4) L = [2, 2];
    else if (g.n === 3) L = [3];
    else if (g.n === 2) L = [2];
    else if (g.n !== 6) return;
    if (L) { g.L = L; L.forEach(x => x === 2 ? fixed2++ : fixed3++); } else full.push(g);
  });
  if (segs.some(g => g.n !== 6 && !g.L)) return null;
  const x = (total2 - fixed2) / 3; // 2+2+2 주 수
  if (!Number.isInteger(x) || x < 0 || x > full.length || (full.length - x) * 2 + fixed3 !== total3) return null;
  full.forEach((g, w) => { g.L = Math.floor((w + 1) * x / full.length) > Math.floor(w * x / full.length) ? [2, 2, 2] : [3, 3]; });
  return segs.flatMap(g => g.L);
}
function seriesPlanKey() { return `${state.seriesPlanV === 2 ? "v2|" : ""}${allStarBreakOn(state.seasonYear) ? "as|" : ""}${state.seasonYear}|${state.teams.map(t => `${t.id}:${stadiumKeyOf(t) || ""}`).join(",")}`; }
function seriesPlan() {
  // 화요일 시작 일정은 새 시즌부터 (이미 진행 중인 시즌은 상대별 경기 수가 어긋나지 않게 기존 일정 유지)
  if (state.seriesPlanV !== 2 && (state.gamesPlayed || 0) <= 0 && !isOffseason()) state.seriesPlanV = 2;
  if (!state.allStarFrom && (state.gamesPlayed || 0) <= 0 && !isOffseason()) state.allStarFrom = state.seasonYear;
  const key = seriesPlanKey();
  if (!seriesPlanCache || seriesPlanCache.key !== key) seriesPlanCache = buildSeriesPlan() || { key, none: true };
  return seriesPlanCache.none ? null : seriesPlanCache;
}
// dayIdx: 0부터 (정규 경기일 기준)
function seriesMatchupsForDay(dayIdx) {
  const plan = seriesPlan();
  if (!plan || dayIdx < 0 || dayIdx >= plan.dayBlock.length) return null;
  const b = plan.dayBlock[dayIdx];
  return plan.rounds[b.r].map(([h, a]) => {
    const home = getTeamById(b.flip ? a : h), away = getTeamById(b.flip ? h : a);
    return { home, away };
  });
}
function fixSharedStadiumHomes(matchups) {
  const yr = state.seasonYear;
  if (sharedHomeTally.year !== yr) sharedHomeTally = { year: yr, n: {} };
  const tally = sharedHomeTally.n;
  const groups = new Map();
  matchups.forEach(m => { const k = stadiumKeyOf(m.home); if (k) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); } });
  const usedParks = new Set(groups.keys());
  groups.forEach((list, k) => {
    if (list.length < 2) return;
    list.sort((x, y) => (tally[x.home.id] || 0) - (tally[y.home.id] || 0));
    list.slice(1).forEach(m => {
      const awayK = stadiumKeyOf(m.away);
      if (awayK && usedParks.has(awayK) && awayK !== k) return; // 바꿔도 또 겹치면 그대로 둠(10팀 구조상 거의 없음)
      const h = m.home; m.home = m.away; m.away = h;
      if (awayK) usedParks.add(awayK);
    });
  });
  matchups.forEach(m => { if (stadiumSharersCount(m.home) > 0) tally[m.home.id] = (tally[m.home.id] || 0) + 1; });
}
// 제2 홈구장: 시즌에 약 6경기를 그 구장에서. 남은 홈경기 수에 맞춰 확률을 조절해 거의 정확히 6경기
const SECOND_HOME_GAMES = 6;
function assignSecondHomeVenues(matchups) {
  const used = new Set(matchups.map(m => stadiumKeyOf(m.home)));
  matchups.forEach(m => {
    const t = m.home, v = t.secondHome;
    if (!v || used.has(v) || !stadiumList().some(x => x.name === v)) return;
    if (!t.secondHomeTally || t.secondHomeTally.year !== state.seasonYear) t.secondHomeTally = { year: state.seasonYear, n: 0 };
    const left = SECOND_HOME_GAMES - t.secondHomeTally.n;
    if (left <= 0) return;
    const homeLeft = Math.max(1, (SEASON_GAMES - (state.gamesPlayed || 0)) / 2);
    if (Math.random() < left / homeLeft) { m.venue = v; used.add(v); t.secondHomeTally.n += 1; }
  });
}
// 기본 제2 홈구장 (한 번만): 대구 → 포항, 대전 → 청주, 부산 → 울산
function ensureSecondHomeOnce() {
  if (state.secondHomeV === 1) return;
  const map = [["삼성라이온즈파크", "포항 야구장"], ["한화생명", "청주 야구장"], ["사직", "울산 문수야구장"]];
  state.teams.forEach(t => { if (t.secondHome === undefined) { const hit = map.find(([k]) => (t.city || "").includes(k)); t.secondHome = hit ? hit[1] : ""; } });
  state.secondHomeV = 1;
}
function stadiumSharersCount(team) { const k = stadiumKeyOf(team); return k ? state.teams.filter(t => t !== team && stadiumKeyOf(t) === k).length : 0; }
function parkPresetFor(team) {
  const name = `${(team && (team.stadium || team.city)) || ""}`;
  const own = state && Array.isArray(state.stadiums) ? state.stadiums.find(x => x.name === name) : null;
  if (own) return { r: own.parkR || 100, hr: own.parkHr || 100 };
  const hit = PARK_FACTOR_PRESETS.find(([k]) => name.includes(k));
  return hit ? { r: hit[1], hr: hit[2] } : { r: 100, hr: 100 };
}
function getParkFactor(team) {
  if (team && team._venue) return parkPresetFor({ city: team._venue }); // 제2 홈구장 경기
  const d = parkPresetFor(team);
  return {
    r: Number.isFinite(team && team.parkR) ? team.parkR : d.r,
    hr: Number.isFinite(team && team.parkHr) ? team.parkHr : d.hr
  };
}
function parkFactorText(team) { const f = getParkFactor(team); return `파크팩터 득점 ${f.r} · 홈런 ${f.hr}`; }

const REG_RUNS_PER_TEAM = 5.0; // 정규시즌 팀당 평균 득점 (KBO 최근 5점 안팎)
// 팀 힘: 현재 전력 + 그날 선발. 포스트시즌은 정규시즌 승률도 반영(useRecord)
function psTeamStrength(t, sp, useRecord = true) {
  const games = (t.w || 0) + (t.l || 0);
  const wp = useRecord && games ? (t.w || 0) / games : 0.5;
  const spOvr = sp ? toScale20To80(getPlayerOvrMetrics(sp).rawCurrentOvr) : 50;
  return ((t.rating || 50) - 55) * 0.6 + (wp - 0.5) * 30 + (spOvr - 50) * 0.18;
}
function poissonSample(lambda) {
  const L = Math.exp(-lambda);
  let k = 0, prod = Math.random();
  while (prod > L && k < 30) { k += 1; prod *= Math.random(); }
  return k;
}
function psRunsSample(mu) {
  // 감마(형태 6) × 포아송 → 평균 mu, 실제 경기 득점처럼 오른쪽으로 긴 분포
  let g = 0;
  for (let i = 0; i < 6; i++) g -= Math.log(Math.random() || 1e-9);
  return poissonSample(mu * g / 6);
}
function psWornPenalty(t) {
  const ps = state.postseason;
  if (!ps || !Array.isArray(ps.series)) return 0;
  const cur = ps.series[ps.series.length - 1];
  const earlier = ps.series.filter(s => s !== cur).reduce((n, s) => n + s.games.filter(g => g.homeId === t.id || g.awayId === t.id).length, 0);
  return Math.min(4, earlier * 0.3);
}
function psQuickScores(home, away, ctx) {
  return quickGameScores(home, away, ctx, { base: 4.3, tieKeep: 0.02, useRecord: true, worn: true });
}
// 빠른 경기 결과 공용 (정규시즌·포스트시즌)
function quickGameScores(home, away, ctx, { base = REG_RUNS_PER_TEAM, tieKeep = 0.08, useRecord = false, worn = false } = {}) {
  const sH = psTeamStrength(home, ctx.homeStarter, useRecord) - (worn ? psWornPenalty(home) : 0);
  const sA = psTeamStrength(away, ctx.awayStarter, useRecord) - (worn ? psWornPenalty(away) : 0);
  // 체력: 오늘 선발 타자 평균 피로 + 선발 투수 피로만큼 전력 감소
  const tiredTeam = (bats, sp) => { const b = (bats || []).slice(0, 9); return (b.length ? b.reduce((a, p) => a + tiredPen(p), 0) / b.length : 0) * 0.6 + (sp ? tiredPen(sp) : 0) * 0.5; };
  const d = (sH - tiredTeam(ctx.homeBatters, ctx.homeStarter)) - (sA - tiredTeam(ctx.awayBatters, ctx.awayStarter));
  const pf = getParkFactor(home).r / 100; // 두 팀 모두 홈 구장에서 경기
  const muH = base * pf * Math.exp(0.04 * d + 0.03), muA = base * pf * Math.exp(-0.04 * d - 0.03);
  let sh = psRunsSample(muH), sa = psRunsSample(muA);
  if (sh === sa) {
    // 연장: 대부분 승부가 남 (정규시즌 약 8%는 11회 무승부, 포스트시즌 15회 무승부는 아주 드묾)
    if (Math.random() < tieKeep) return [sh, sa];
    const pHome = 1 / (1 + Math.exp(-(0.08 * d + 0.06)));
    if (Math.random() < pHome) sh += 1; else sa += 1;
  }
  return [sh, sa];
}

function applyPostseasonResult(ctx, scoreHome, scoreAway) {
  const ps = state.postseason;
  const s = psCurrentSeries();
  const home = ctx.homeTeam, away = ctx.awayTeam;
  [home, away].forEach(t => { t.rotationIdx = ((t.rotationIdx || 0) + 1) % Math.max(1, t.rotationSize || 5); });
  const tie = scoreHome === scoreAway;
  const winner = tie ? null : (scoreHome > scoreAway ? home : away);
  if (winner) { if (winner.id === s.highId) s.winsHigh += 1; else s.winsLow += 1; }
  s.games.push({ homeId: home.id, awayId: away.id, sh: scoreHome, sa: scoreAway });
  const high = getTeamById(s.highId), low = getTeamById(s.lowId);
  const line = `[${s.name} ${s.games.length}차전] ${away.name} ${scoreAway} : ${scoreHome} ${home.name}${tie ? " (무승부)" : ""} · 시리즈 ${high.name} ${s.winsHigh} - ${s.winsLow} ${low.name}`;
  const items = [home.isUser || away.isUser ? `<span class="highlight">${esc(line)}</span>` : esc(line)];
  if (home.isUser || away.isUser) {
    state.userGameHistory.unshift({ dateLabel: `PS ${ps.day}일`, text: line, won: tie ? null : winner.isUser });
    const fanDelta = tie ? 0 : winner.isUser ? 2 : -1;
    getUserTeam().fanInterest = Math.max(0, Math.min(100, (getUserTeam().fanInterest ?? 50) + fanDelta));
  }
  // 시리즈 종료?
  if (s.winsHigh >= s.need || s.winsLow >= s.need) {
    s.winnerId = s.winsHigh >= s.need ? s.highId : s.lowId;
    const w = getTeamById(s.winnerId), l = getTeamById(s.winnerId === s.highId ? s.lowId : s.highId);
    items.push(`<b>${esc(w.name)}, ${esc(s.name)} 승리 (${Math.max(s.winsHigh, s.winsLow)}승 ${Math.min(s.winsHigh, s.winsLow)}패)</b>`);
    pushLeagueNews("계약", { 팀: w.name, 선수: `${s.name} 승리 · ${l.name} 탈락`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    if (s.key === "KS") {
      ps.champion = w.id;
      ps.done = true;
      items.push(`<span class="highlight">🏆 ${esc(w.name)} ${state.seasonYear} 한국시리즈 우승!</span>`);
      pushLeagueNews("계약", { 팀: w.name, 선수: `🏆 ${state.seasonYear} 한국시리즈 우승`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
    } else {
      psOpenRound(ps.round + 1, w.id);
    }
  }
  state.logs.unshift({ title: `${state.seasonYear} 포스트시즌 · ${s.name}`, items });
  if (state.logs.length > 7) state.logs.length = 7;
  return line;
}

function postseasonStatusText() {
  const ps = state.postseason;
  if (!ps || ps.year !== state.seasonYear) return "";
  if (ps.done) return `🏆 ${getTeamById(ps.champion).name} 우승`;
  const s = psCurrentSeries();
  return `${s.name} ${s.games.length + 1}차전 · ${getTeamById(s.highId).name} ${s.winsHigh}-${s.winsLow} ${getTeamById(s.lowId).name}`;
}

function renderPostseasonBracket() {
  const box = byId("postseasonBox");
  if (!box) return;
  const ps = state.postseason;
  if (!ps || ps.year !== state.seasonYear) {
    box.style.display = "none";
    return;
  }
  box.style.display = "";
  const nm = id => { const t = getTeamById(id); return `${t.isUser ? "★ " : ""}${esc(t.name)}`; };
  const rows = PS_ROUNDS.map((def, i) => {
    const s = ps.series[i];
    if (!s) return `<div class="ps-round is-wait"><div class="ps-name">${def.name}</div><div class="sub-info">${def.seeds[0] + 1}위 vs ${i === 0 ? "5위" : "이전 라운드 승자"} · 대기</div></div>`;
    // 점수는 '위 팀 : 아래 팀' 순서
    const games = s.games.map((g, k) => {
      const hs = g.homeId === s.highId ? g.sh : g.sa, ls = g.homeId === s.highId ? g.sa : g.sh;
      return `<span class="ps-game">${k + 1}차 ${hs}:${ls}</span>`;
    }).join("");
    return `<div class="ps-round ${s.winnerId ? "is-done" : "is-live"}">
      <div class="ps-name">${def.name} <span class="sub-info">${def.need === 2 ? "4위 1승 안고 시작" : `${def.need * 2 - 1}전 ${def.need}선승`}</span></div>
      <div class="ps-match"><span class="${s.winnerId === s.highId ? "ps-win" : ""}">${nm(s.highId)}</span> <b>${s.winsHigh} : ${s.winsLow}</b> <span class="${s.winnerId === s.lowId ? "ps-win" : ""}">${nm(s.lowId)}</span></div>
      ${games ? `<div class="ps-games">${games}</div>` : ""}
    </div>`;
  }).join("");
  box.innerHTML = `<div class="section-title">${ps.year} 포스트시즌 ${ps.done ? `· 🏆 ${nm(ps.champion)} 우승` : ""}</div>${rows}
    <div class="sub-info mt-6">${ps.done ? "[플레이 볼!]을 누르면 오프시즌(12월 1일)이 시작됩니다." : "[플레이 볼!]마다 한 경기씩 진행. 내 경기 직접 지휘가 켜져 있으면 가을야구도 직접 지휘합니다."}</div>`;
}

/* ==================== 구단주 목표 ==================== */
// 구단주마다 시즌 목표가 다름. 시즌이 끝나면 목표 달성 여부로 신뢰도가 오르내림. 매 시즌 25% 확률로 목표가 바뀜(성적에 따라)
// support: 매년 기본 예산에 더해 주는 지원금 비율
const OWNER_GOALS = {
  KS: { label: "KS 우승", desc: "한국시리즈 우승. 가을야구 탈락은 용납하지 않음", type: "성적", support: 0.10 },
  PS: { label: "PS 진출", desc: "포스트시즌(5위 이내) 진출", type: "성적", support: 0.05 },
  KEEP: { label: "현행 유지", desc: "작년 순위 이상 유지 + 예산 안에서 운영", type: "재정", support: 0.02 },
  REBUILD: { label: "리빌딩", desc: "25세 이하 선수 3명 이상 1군 80경기 출전. 순위는 상관없음", type: "육성", support: 0 },
  NONE: { label: "무관심", desc: "야구에 관심 없음. 간섭도 지원도 적음 (신뢰도 변화 절반)", type: null, support: -0.02 }
};
// 구단주 소비 성향: 지원금 · 큰 FA 계약 반응 · 시즌 끝 남은 예산 평가가 달라짐
const OWNER_SPEND = {
  BIG: { label: "큰손", desc: "돈을 아끼지 않음. 대형 FA 계약을 반기고 예산 초과에도 관대", support: 0.06 },
  NORMAL: { label: "보통", desc: "무난한 지출 성향", support: 0 },
  TIGHT: { label: "수전노", desc: "지출을 싫어함. 대형 계약에 불만, 예산을 남기면 칭찬", support: -0.02 }
};
const INITIAL_OWNER_SPEND = ["TIGHT", "BIG", "NORMAL", "NORMAL", "BIG", "BIG", "NORMAL", "NORMAL", "NORMAL", "NORMAL"];

function calcOwnerSupportWon(team) {
  const o = team.owner || {};
  const g = OWNER_GOALS[o.goal], sp = OWNER_SPEND[o.spend];
  if (!g || !sp) return 0;
  let won = Math.round((team.baseBudgetWon || 0) * (g.support + sp.support));
  // 깎는 지원금은 예산 여유분의 절반까지만 (시작부터 예산 초과가 되지 않게)
  if (won < 0) won = Math.max(won, -Math.round(Math.max(0, (team.baseBudgetWon || 0) - getTeamPayrollWon(team)) * 0.5));
  return won;
}

// 큰 FA 계약(총액 50억 이상)에 대한 구단주 반응
function ownerReactBigContract(team, totalWon, playerName) {
  if (totalWon < 5000000000 || !team.owner) return;
  const sp = team.owner.spend;
  const d = sp === "BIG" ? 3 : sp === "TIGHT" ? -5 : 0;
  if (!d) return;
  team.owner.trust = Math.max(0, Math.min(100, (team.owner.trust ?? 60) + d));
  pushLeagueNews("계약", { 팀: team.name, 선수: `구단주, ${playerName} 대형 계약에 ${d > 0 ? "만족" : "불만"}`, 금액: `신뢰도 ${d > 0 ? "+" : ""}${d}`, 출신지역: "", 출신고: "", 출신대: "" });
}
// 처음 구단주 목표 (구단 순서: 히어로즈, 트윈스, 베어스, 위즈, 랜더스, 이글스, 라이온즈, 타이거즈, 자이언츠, 다이노스)
const INITIAL_OWNER_GOALS = ["REBUILD", "KS", "PS", "KEEP", "KS", "PS", "KEEP", "KS", "PS", "NONE"];

function ensureOwnerGoal(team) {
  if (!team.owner) team.owner = { type: "성적", trust: 60 };
  if (!OWNER_GOALS[team.owner.goal]) team.owner.goal = INITIAL_OWNER_GOALS[team.id] || "PS";
  if (!OWNER_SPEND[team.owner.spend]) team.owner.spend = INITIAL_OWNER_SPEND[team.id] || "NORMAL";
  team.owner.type = OWNER_GOALS[team.owner.goal].type || "무관심";
  if (typeof team.goalBaselineRank !== "number") {
    const byRating = [...state.teams].sort((a, b) => (b.rating || 50) - (a.rating || 50));
    team.goalBaselineRank = byRating.findIndex(t => t.id === team.id) + 1 || 5;
  }
  return team.owner.goal;
}

function ownerGoalLabel(team) { return OWNER_GOALS[ensureOwnerGoal(team)].label; }

function countYoungRegulars(team) {
  return team.roster.filter(p => p.age <= 25 && (p.stats && p.stats.g || 0) >= 80).length;
}

function currentRank(team) {
  return sortByWinPct(state.teams).findIndex(t => t.id === team.id) + 1;
}

// 화면용 진행 상황
function ownerGoalProgress(team) {
  const g = ensureOwnerGoal(team);
  const rank = currentRank(team);
  const ps = state.postseason && state.postseason.year === state.seasonYear ? state.postseason : null;
  if (g === "KS") return ps && ps.done ? (ps.champion === team.id ? "✅ 우승 달성" : "❌ 우승 실패") : `현재 ${rank}위${ps && ps.seeds.includes(team.id) ? " · 포스트시즌 진행 중" : ""}`;
  if (g === "PS") return ps ? (ps.seeds.includes(team.id) ? "✅ 포스트시즌 진출" : "❌ 진출 실패") : `현재 ${rank}위 (5위 이내 필요)`;
  if (g === "KEEP") return `현재 ${rank}위 / 목표 ${team.goalBaselineRank}위 이내 · 예산 여유 ${formatWon(getBudgetRoomWon(team))}`;
  if (g === "REBUILD") return `25세 이하 80경기+ 출전 ${countYoungRegulars(team)}명 / 3명`;
  return "구단주가 성적에 크게 관심이 없습니다";
}

// 시즌 종료 평가 (advanceNextSeasonYear에서 순위 확정 후, 시즌 리셋 전 호출)
function evaluateOwnerGoals(sorted, prevYear) {
  const ps = state.postseason && state.postseason.year === prevYear ? state.postseason : null;
  sorted.forEach((t, i) => {
    const g = ensureOwnerGoal(t);
    const rank = i + 1;
    const inPS = ps ? ps.seeds.includes(t.id) : rank <= 5;
    const seriesWon = ps ? ps.series.filter(s => s.winnerId === t.id).length : 0;
    let d = 0, msg = "";
    if (g === "KS") {
      if (ps && ps.champion === t.id) { d = 5; msg = "우승 목표 달성"; }
      else if (inPS) { d = -5 + seriesWon * 2; msg = "우승 실패"; }
      else { d = -20; msg = "가을야구 탈락"; }
    } else if (g === "PS") {
      if (inPS) { d = 12 + seriesWon * 3; msg = "포스트시즌 진출 달성"; } else { d = -15; msg = "포스트시즌 진출 실패"; }
    } else if (g === "KEEP") {
      d = rank <= t.goalBaselineRank ? 10 : rank === t.goalBaselineRank + 1 ? 0 : -10;
      if (getBudgetRoomWon(t) >= 0) d += 3;
      msg = rank <= t.goalBaselineRank ? "순위 유지 달성" : "순위 하락";
    } else if (g === "REBUILD") {
      const y = countYoungRegulars(t);
      d = y >= 3 ? 12 : y >= 1 ? 3 : -10;
      msg = `젊은 주전 ${y}명`;
    } else {
      d = Math.round((60 - (t.owner.trust ?? 60)) * 0.2);
      msg = "별다른 평가 없음";
    }
    // 소비 성향: 남은 예산 평가
    const room = getBudgetRoomWon(t), bud = Math.max(1, t.budgetWon || 1);
    const sp = t.owner.spend;
    let sd = 0;
    // 적자 페널티는 processDeficitAtSeasonEnd/processDeficitDaily에서 따로 처리
    if (sp === "TIGHT") sd = room >= bud * 0.05 ? 5 : 0;
    if (sd) { d += sd; msg += sd > 0 ? " · 예산 절약 칭찬" : " · 예산 초과 지적"; }
    t.owner.trust = Math.max(0, Math.min(100, (t.owner.trust ?? 60) + d));
    t.lastOwnerReview = { year: prevYear, goal: g, delta: d, msg };
    t.goalBaselineRank = rank;
    if (t.isUser) pushLeagueNews("계약", { 팀: t.name, 선수: `구단주 평가 [${OWNER_GOALS[g].label}] ${msg}`, 금액: `신뢰도 ${d >= 0 ? "+" : ""}${d}`, 출신지역: "", 출신고: "", 출신대: "" });
    // 목표 변경 (25%): 성적에 따라 다음 목표가 달라짐
    if (Math.random() < 0.25) {
      const pool = rank <= 2 ? ["KS", "KS", "PS", "KEEP"] : rank <= 5 ? ["KS", "PS", "PS", "KEEP"] : rank <= 8 ? ["PS", "KEEP", "REBUILD", "NONE"] : ["REBUILD", "REBUILD", "PS", "NONE"];
      if (t.isUser) { const dg = DIR_GOAL[teamDirectionOf(t)]; pool.push(dg, dg); } // 유저가 정한 팀 방향 쪽 목표가 나올 확률↑
      const next = pool[rand(0, pool.length - 1)];
      if (next !== g) {
        t.owner.goal = next;
        t.owner.type = OWNER_GOALS[next].type || "무관심";
        pushLeagueNews("계약", { 팀: t.name, 선수: `구단주 새 목표: ${OWNER_GOALS[next].label}`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
      }
    }
  });
}

/* ==================== 신인 드래프트 순번 · 지명권 ==================== */
// 11라운드, 라운드마다 직전 시즌 하위 팀부터 지명 (샐러리캡 3회 연속 초과 팀은 1라운드 맨 뒤)
// 지명권은 트레이드 가능: 이번 드래프트(아직 안 쓴 것) + 다음 해 드래프트
const DRAFT_ROUNDS = 11;
function pickKey(year, round, origId) { return `${year}-${round}-${origId}`; }
function getPickOwner(year, round, origId) {
  const o = (state.pickOwners || {})[pickKey(year, round, origId)];
  return typeof o === "number" ? o : origId;
}
function setPickOwner(year, round, origId, ownerId) {
  if (!state.pickOwners) state.pickOwners = {};
  state.pickOwners[pickKey(year, round, origId)] = ownerId;
  if (state.draft && state.draft.year === year) {
    const pk = state.draft.picks.find(x => x.round === round && x.origId === origId);
    if (pk) pk.ownerId = ownerId;
  }
}
function currentDraftYear() { return state.draft && state.draft.year === state.seasonYear ? state.draft.year : null; }

function listOwnedPicks(teamId) {
  const out = [];
  const cur = currentDraftYear();
  if (cur) state.draft.picks.forEach((pk, i) => { if (pk.ownerId === teamId && i >= state.draft.cursor) out.push({ year: cur, round: pk.round, origId: pk.origId, slot: pk.slot }); });
  const next = state.seasonYear + 1;
  for (let r = 1; r <= DRAFT_ROUNDS; r++) state.teams.forEach(t => { if (getPickOwner(next, r, t.id) === teamId) out.push({ year: next, round: r, origId: t.id, slot: null }); });
  return out;
}
function pickLabel(pk) {
  const orig = getTeamById(pk.origId);
  return `${pk.year} ${pk.round}R${pk.slot ? ` ${pk.slot}순위` : ""} (${(orig.name.split(" ")[1] || orig.name)})`;
}
function pickValue(pk, viewer) {
  const base = [70, 40, 25, 15, 10, 8, 6, 5, 4, 3, 3][pk.round - 1] || 3;
  const slotAdj = pk.slot ? 1.25 - (pk.slot - 1) * 0.05 : 1;
  const goal = viewer && viewer.owner ? viewer.owner.goal : "PS";
  return Math.round(base * slotAdj * (goal === "REBUILD" ? 1.4 : goal === "KS" ? 0.7 : 1));
}

function setupDraftOrder() {
  const prev = (state.seasonArchives || []).slice(-1)[0];
  let order = state.teams.map(t => t.id);
  if (prev && prev.standings) {
    order = [...prev.standings].sort((a, b) => b.rank - a.rank).map(s => (state.teams.find(t => t.name === s.name) || {}).id).filter(id => id != null);
  }
  const penalized = state.teams.filter(t => t.draftRound1LastPickPenalty).map(t => t.id);
  const picks = [];
  for (let r = 1; r <= DRAFT_ROUNDS; r++) {
    let ro = order.slice();
    if (r === 1 && penalized.length) ro = ro.filter(id => !penalized.includes(id)).concat(penalized);
    ro.forEach((origId, i) => picks.push({ round: r, slot: i + 1, origId, ownerId: getPickOwner(state.seasonYear, r, origId), rookieId: null, passed: false }));
  }
  state.draft = { year: state.seasonYear, picks, cursor: 0 };
}

function makeRookiePlayer(team, r) {
  return {
    id: `p_rk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    number: pickAvailableNumberForStaffOrPlayer(team, rand(2, 99), null),
    name: r.name, nickname: "", birthDate: r.birthDate && String(r.birthDate).startsWith(String(state.seasonYear - r.age)) ? r.birthDate : `${state.seasonYear - r.age}-${String(rand(1, 12)).padStart(2, "0")}-${String(rand(1, 28)).padStart(2, "0")}`,
    birthRegion: r.birthRegion, highSchool: r.highSchool, college: r.college, nationality: "대한민국",
    isForeign: false, isDevelopmental: false, military: "미필", level: "2군", squad: "SECOND",
    pos: r.pos, age: r.age, potential: r.rawPot, durability: 55,
    stuff: r.rawCur, movement: r.rawCur, control: r.rawCur, velocity: 145, stamina: 55, recovery: 55, gbfb: 0, hold: 55, throws: rollRookieHands(r).throws,
    pitches: normalizePitches(null, r.rawCur, isPitcherPos(r.pos)),
    contact: r.rawCur, gap: r.rawCur, power: r.rawCur, eye: r.rawCur, avoidK: r.rawCur, speed: r.rawCur, steal: r.rawCur, baserun: r.rawCur,
    range: r.rawCur, glove: r.rawCur, arm: r.rawCur, catcherAbility: 55,
    posRatings: createDefaultPosRatings(r.pos, isPitcherPos(r.pos), r.rawCur),
    bats: r.bats || "R", salaryWon: MIN_SALARY_WON, contract: { years: 1, salary: MIN_SALARY_WON, option: null }, stats: createEmptyStats(),
    startYear: state.seasonYear, loyalty: rand(55, 75)
  };
}

// 입단 기록: "신인드래프트 2라운드 15순위" (순위 = 전체 순번)
function draftLogText(round, slot) {
  const n = (state && Array.isArray(state.teams) && state.teams.length) || 10;
  return `신인드래프트 ${round}라운드 ${(round - 1) * n + slot}순위`;
}
function draftAssign(pk, r) {
  const team = getTeamById(pk.ownerId);
  const reserve = reserveCount(team);
  if (!r) { pk.passed = true; return null; }
  r.draftedByTeamId = team.id;
  pk.rookieId = r.id;
  const p = makeRookiePlayer(team, r);
  p.handsRolled = true;
  p.careerLog = [{ y: state.seasonYear, text: draftLogText(pk.round, pk.slot), team: team.name }];
  team.roster.push(p);
  ensurePlayerShape(p, team.roster.length - 1, team);
  if (team.isUser || pk.round <= 1) pushLeagueNews("영입", { 팀: team.name, 선수: `${pk.round}R ${pk.slot}순위 ${p.name}(${p.pos}, ${p.highSchool}${p.college ? "·" + p.college : ""})`, 금액: "신인 지명", 출신지역: p.birthRegion, 출신고: p.highSchool, 출신대: p.college || "없음" });
  return p;
}

// 드래프트 중에는 정원과 상관없이 11라운드 전부 지명. 끝난 뒤 정원(68명) 초과분 정리:
// AI 구단은 가장 쓸모없는 선수부터 웨이버 공시, 내 구단은 정리 창에서 직접
function aiMakeRoomForDraft(team) {
  while (reserveCount(team) > RESERVE_LIST_LIMIT) { if (!aiTrimOne(team)) return false; }
  return true;
}
function aiTrimOne(team) {
  const reserve = team.roster.filter(countsTowardReserve);
  const thisYear = state.seasonYear;
  const cands = reserve.filter(p => !p.isForeign && p.level !== "1군" && !p.injury && !(p.contract && p.contract.years > 1) && !(p.contract && p.contract.isFA) && p.startYear !== thisYear);
  if (!cands.length) return false;
  const worth = p => { const m = getPlayerOvrMetrics(p); return m.current2080 * 0.6 + m.potential2080 * 0.4 - Math.max(0, (p.age || 25) - 28) * 1.5; };
  cands.sort((a, b) => worth(a) - worth(b));
  releasePlayerToWaivers(team, cands[0]);
  return true;
}
function draftPostProcess() {
  const d = state.draft;
  if (!d || d.cursor < d.picks.length || d.trimmed) return;
  d.trimmed = true;
  state.teams.forEach(t => { if (!t.isUser) aiMakeRoomForDraft(t); });
}
function userReserveOver() { return Math.max(0, reserveCount(getUserTeam()) - RESERVE_LIST_LIMIT); }
// 보류선수 정원 초과 정리 창
function openReserveTrim() {
  const team = getUserTeam();
  const over = userReserveOver();
  if (!over) { closeActionModal(); notify(`보류선수 ${RESERVE_LIST_LIMIT}명 이내로 정리됐습니다.`); renderAll(); return; }
  const worth = p => { const m = getPlayerOvrMetrics(p); return m.current2080 * 0.6 + m.potential2080 * 0.4 - Math.max(0, (p.age || 25) - 28) * 1.5; };
  const list = team.roster.filter(countsTowardReserve).sort((a, b) => worth(a) - worth(b));
  setText("actionModalTitle", `보류선수 정리 · ${over}명 초과`);
  setHtml("actionModalBody", `<div class="sub-info mb-8">신인 지명으로 보류선수가 <b>${RESERVE_LIST_LIMIT + over}/${RESERVE_LIST_LIMIT}명</b>입니다. <b>${over}명</b>을 방출해야 다음 날로 진행할 수 있습니다. (능력·잠재력이 낮은 순)</div>
    <div class="trim-list">${list.map(p => { const m = getPlayerOvrMetrics(p); const pay = calcReleasePayoutWon(p);
      return `<div class="trim-row"><div><b>${numText(p)} ${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · ${p.level}${p.startYear === state.seasonYear ? " · 신인" : ""}${p.isForeign ? " · 외국인" : ""}</span>
        <div class="sub-info">현재 ${m.current2080} · 잠재 ${m.potential2080} · ${salaryText(p)} · 잔여 지급 ${formatWon(pay.total)}</div></div>
        <button class="btn-xs btn-danger-xs" onclick="trimReleasePlayer('${p.id}')">방출</button></div>`; }).join("")}</div>`);
  const bd = byId("actionModalBackdrop"); if (bd) bd.style.display = "flex";
}
function trimReleasePlayer(pid) {
  const team = getUserTeam();
  const p = team.roster.find(x => x.id === pid);
  if (!p) return;
  if (p.isForeign) { closeActionModal(); openForeignReleaseModal(p); return; }
  releasePlayerToWaivers(team, p);
  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
  saveToStorage();
  openReserveTrim();
}
function blockIfReserveOver() {
  const over = userReserveOver();
  if (!over) return false;
  openReserveTrim();
  return true;
}
function aiDraftPick(pk) {
  const avail = (state.rookiePool || []).filter(r => r.draftedByTeamId === null);
  const team = getTeamById(pk.ownerId);
  const youth = team.owner && team.owner.goal === "REBUILD" ? 0.8 : 0.65;
  avail.sort((a, b) => (b.rawPot * youth + b.rawCur * (1 - youth) + rand(-3, 3)) - (a.rawPot * youth + a.rawCur * (1 - youth) + rand(-3, 3)));
  draftAssign(pk, avail[0]);
}

// 내 차례가 올 때까지 AI 지명 진행. 내 차례면 그 지명권을 돌려줌
function draftAdvanceToUser() {
  const d = state.draft;
  if (!d) return null;
  const user = getUserTeam();
  while (d.cursor < d.picks.length) {
    const pk = d.picks[d.cursor];
    if (pk.ownerId === user.id) return pk;
    aiDraftPick(pk);
    d.cursor += 1;
  }
  return null;
}

function userDraftPick(rookieId) {
  if (draftUnfinished()) { openDraftRoom(); return; }
  const d = state.draft;
  if (!d || d.year !== state.seasonYear) { notify("진행 중인 신인 드래프트가 없습니다. 시즌이 끝나고 오프시즌이 되면 열립니다."); return; }
  const pk = draftAdvanceToUser();
  if (!pk) { notify("이번 드래프트에서 남은 내 지명권이 없습니다."); saveNow(); renderAll(); return; }
  const avail = (state.rookiePool || []).filter(r => r.draftedByTeamId === null);
  let r = rookieId ? avail.find(x => x.id === rookieId) : null;
  if (!r) { avail.sort((a, b) => (b.rawPot * 0.7 + b.rawCur * 0.3) - (a.rawPot * 0.7 + a.rawCur * 0.3)); r = avail[0]; }
  const p = draftAssign(pk, r);
  d.cursor += 1;
  const next = draftAdvanceToUser();
  saveNow();
  renderAll();
  notify(p ? `${pk.round}R ${pk.slot}순위로 ${p.name}(${p.pos})을(를) 지명했습니다!${next ? ` 다음 내 지명: ${next.round}R ${next.slot}순위` : " 이번 드래프트 내 지명 끝."}` : "보류선수 명단이 꽉 차 지명을 포기했습니다.");
}

function draftPassPick() {
  const pk = draftAdvanceToUser();
  if (!pk) return;
  pk.passed = true;
  state.draft.cursor += 1;
  draftAdvanceToUser();
  saveNow();
  renderAll();
}

function draftSimToEnd() {
  const d = state.draft;
  if (!d) return;
  while (d.cursor < d.picks.length) {
    const pk = d.picks[d.cursor];
    if (pk.ownerId === getUserTeam().id) {
      const avail = (state.rookiePool || []).filter(r => r.draftedByTeamId === null).sort((a, b) => (b.rawPot * 0.7 + b.rawCur * 0.3) - (a.rawPot * 0.7 + a.rawCur * 0.3));
      draftAssign(pk, avail[0]);
    } else aiDraftPick(pk);
    d.cursor += 1;
  }
  draftPostProcess();
  saveNow();
  renderAll();
}

/* ---------- 드래프트 날: 12월 셋째 주 월요일 · 드래프트장에서 직접 지명 ---------- */
// 오프시즌 day 0 = 12월 1일 (seasonYear - 1년)
function draftDayIndex() {
  const first = new Date(state.seasonYear - 1, 11, 1);
  const firstMon = 1 + ((8 - first.getDay()) % 7); // 12월 첫 월요일 날짜
  return firstMon + 14 - 1;
}
function draftDayLabel() { return offseasonDateLabel(draftDayIndex()); }
function draftUnfinished() { const d = state.draft; return !!(d && d.year === state.seasonYear && d.cursor < d.picks.length); }
// 드래프트가 열렸는지 (드래프트 날 도착 · 이미 시작한 예전 세이브 포함)
function draftOpenNow() { return draftUnfinished() && (state.draft.cursor > 0 || (isOffseason() && state.offseason.day >= draftDayIndex())); }
function draftDaysLeft() { return isOffseason() ? draftDayIndex() - state.offseason.day : null; }

let draftRoom = { timer: null, sort: "POT", pos: "ALL", feed: [] };
function openDraftRoom() {
  if (!draftUnfinished()) { notify("진행 중인 신인 드래프트가 없습니다."); return; }
  if (!draftOpenNow()) { notify(`신인 드래프트는 ${draftDayLabel()}에 열립니다.`); return; }
  luDiscardIfDirty && luDiscardIfDirty("드래프트장 입장");
  byId("draftRoomScreen").style.display = "flex";
  document.body.classList.add("start-open");
  renderDraftRoom();
  draftRoomRun(false);
}
function closeDraftRoom() {
  clearTimeout(draftRoom.timer); draftRoom.timer = null;
  byId("draftRoomScreen").style.display = "none";
  document.body.classList.remove("start-open");
  draftPostProcess();
  saveNow();
  renderAll();
  if (!draftUnfinished() && userReserveOver()) { openReserveTrim(); return; }
  if (draftUnfinished()) notify(`드래프트가 아직 끝나지 않았습니다. 드래프트를 마쳐야 다음 날로 넘어갈 수 있습니다.\n[영입/이적 → 신인 드래프트]나 [플레이 볼!]로 다시 들어오세요.`);
}
function draftPickLine(pk) {
  const t = getTeamById(pk.ownerId);
  const r = pk.rookieId ? (state.rookiePool || []).find(x => x.id === pk.rookieId) : null;
  const via = pk.origId !== pk.ownerId ? ` <span class="sub-info">(${esc(teamShort(getTeamById(pk.origId)))} 지명권)</span>` : "";
  return { t, r, via };
}
// AI 지명을 한 장씩 보여 주며 진행. 내 차례가 오면 멈춤 (fast = 한 번에)
function draftRoomRun(fast) {
  clearTimeout(draftRoom.timer);
  const d = state.draft;
  const user = getUserTeam();
  const stepOne = () => {
    if (!draftUnfinished()) { saveNow(); renderDraftRoom(); return; }
    const pk = d.picks[d.cursor];
    if (pk.ownerId === user.id) { saveNow(); renderDraftRoom(); return; }
    aiDraftPick(pk);
    d.cursor += 1;
    if (fast) { stepOne(); return; }
    renderDraftRoom();
    draftRoom.timer = setTimeout(stepOne, 450);
  };
  if (fast) { stepOne(); return; }
  draftRoom.timer = setTimeout(stepOne, 350);
}
function draftRoomPick(rookieId) {
  const d = state.draft;
  const pk = d && d.picks[d.cursor];
  if (!pk || pk.ownerId !== getUserTeam().id) return;
  const r = (state.rookiePool || []).find(x => x.id === rookieId && x.draftedByTeamId === null);
  if (!r) return;
  const p = draftAssign(pk, r);
  d.cursor += 1;
  if (!p) notify("보류선수 명단이 꽉 차 지명을 포기했습니다.");
  renderDraftRoom();
  draftRoomRun(false);
}
function draftRoomPass() {
  const d = state.draft;
  const pk = d && d.picks[d.cursor];
  if (!pk || pk.ownerId !== getUserTeam().id) return;
  pk.passed = true;
  d.cursor += 1;
  renderDraftRoom();
  draftRoomRun(false);
}
function draftRoomAutoRest() {
  if (!confirm("남은 내 지명을 모두 자동으로 하고 드래프트를 끝까지 진행할까요?")) return;
  clearTimeout(draftRoom.timer);
  draftSimToEnd();
  renderDraftRoom();
}
function setDraftRoomSort(v) { draftRoom.sort = v; renderDraftRoom(); }
function setDraftRoomPos(v) { draftRoom.pos = v; renderDraftRoom(); }
function renderDraftRoom() {
  const box = byId("draftRoomBody");
  if (!box || !state.draft) return;
  const d = state.draft;
  const user = getUserTeam();
  const done = d.cursor >= d.picks.length;
  const cur = done ? null : d.picks[d.cursor];
  const myTurn = cur && cur.ownerId === user.id;
  const scout = user.scoutRating ?? 60;
  const errRange = Math.max(1, Math.round((100 - scout) / 5));
  const disp = r => ({
    cur: toScale20To80(clampInt(r.rawCur + (r.scoutErrorCur % (errRange + 1)), 20, 99, r.rawCur)),
    pot: toScale20To80(clampInt(r.rawPot + (r.scoutErrorPot % (errRange + 1)), 20, 99, r.rawPot))
  });
  let pool = (state.rookiePool || []).filter(r => r.draftedByTeamId === null);
  if (draftRoom.pos === "P") pool = pool.filter(r => isPitcherPos(r.pos));
  else if (draftRoom.pos === "B") pool = pool.filter(r => !isPitcherPos(r.pos));
  pool = pool.map(r => ({ r, ...disp(r) }));
  if (draftRoom.sort === "CUR") pool.sort((a, b) => b.cur - a.cur || b.pot - a.pot);
  else pool.sort((a, b) => b.pot - a.pot || b.cur - a.cur);
  const recent = d.picks.slice(Math.max(0, d.cursor - 10), d.cursor).reverse();
  const mine = d.picks.filter(pk => pk.ownerId === user.id);
  const upcoming = d.picks.slice(d.cursor, d.cursor + 6);
  const totalLeft = d.picks.length - d.cursor;
  const allLeft = (state.rookiePool || []).filter(r => r.draftedByTeamId === null);
  const needs = scoutPosNeeds(user);
  const recs = done ? [] : scoutRecommend(user, "scoutAma", allLeft, r => r.id, r => scoutPrefValue(user, toScale20To80(r.rawCur), toScale20To80(r.rawPot), r.pos, r.age, needs), 3, 10);
  const recHtml = done ? "" : scoutRecBox(user, "scoutAma", "아마추어", recs.map((r, i) => { const v = disp(r); return `<div class="scout-rec-row"><span>${i + 1}. <b>${esc(r.name)}</b> <span class="sub-info">${r.pos} · ${r.age}세 · 현재 ${v.cur} · 잠재 ${v.pot}</span>${scoutNeedTag(needs, r.pos)}</span>${myTurn ? `<button class="btn-xs" onclick="draftRoomPick('${r.id}')">지명</button>` : ""}</div>`; }));
  box.innerHTML = `
    <div class="dr-head">
      <div><div class="dr-title">${d.year} KBO 신인 드래프트</div><div class="sub-info">${esc(isOffseason() ? offseasonDateLabel(state.offseason.day) : "")} · 총 ${DRAFT_ROUNDS}라운드 · 남은 지명 ${totalLeft}</div></div>
      <button class="btn-sub" onclick="closeDraftRoom()">나가기</button>
    </div>
    <div class="dr-now ${myTurn ? "is-mine" : ""}">
      ${done ? `<b>🏁 드래프트 종료</b>` : `<span class="sub-info">현재 지명</span> <b>${cur.round}라운드 ${cur.slot}순위</b> · ${esc(getTeamById(cur.ownerId).name)}${myTurn ? ` <span class="dr-turn">내 차례</span>` : ` <span class="sub-info">지명 중…</span>`}`}
    </div>
    ${myTurn ? `<div class="dr-actions"><button class="btn-sub" onclick="draftRoomPass()">이번 지명 포기</button><button class="btn-sub" onclick="draftRoomAutoRest()">남은 드래프트 자동 진행</button></div>`
      : done ? `<div class="dr-actions"><button class="btn-main" onclick="closeDraftRoom()">드래프트 마치기</button></div>` : `<div class="dr-actions"><button class="btn-sub" onclick="draftRoomRun(true)">⏩ 내 차례까지 빠르게</button></div>`}
    <div class="dr-grid">
      <div class="dr-col">
        ${recHtml}
        <div class="section-title">지명 대상 <span class="sub-info">(스카우트 ${scout} · 오차 ±${errRange})</span></div>
        <div class="dr-filters">
          <select onchange="setDraftRoomSort(this.value)">${optionsHtml([["POT", "잠재력순"], ["CUR", "현재능력순"]], draftRoom.sort)}</select>
          <select onchange="setDraftRoomPos(this.value)">${optionsHtml([["ALL", "전체"], ["P", "투수"], ["B", "야수"]], draftRoom.pos)}</select>
        </div>
        <div class="dr-list">${pool.slice(0, 40).map(x => `
          <div class="dr-pros">
            <div class="dr-pros-main"><b>${esc(x.r.name)}</b> <span class="sub-info">${x.r.pos} · ${handText(rollRookieHands(x.r))} · ${x.r.age}세 · ${esc(x.r.college ? `${x.r.college}(대졸)` : x.r.highSchool)}</span>
              <div class="sub-info">현재 ${x.cur} (${scale20To80ToStars(x.cur).toFixed(1)}★) · 잠재 ${x.pot} (${scale20To80ToStars(x.pot).toFixed(1)}★) · ${esc(x.r.birthRegion)}</div></div>
            ${myTurn ? `<button class="btn-main" onclick="draftRoomPick('${x.r.id}')">지명</button>` : ""}
          </div>`).join("") || `<div class="sub-info">남은 유망주가 없습니다.</div>`}</div>
      </div>
      <div class="dr-col">
        <div class="section-title">최근 지명</div>
        <div class="dr-feed">${recent.map(pk => { const { t, r, via } = draftPickLine(pk); return `<div class="dr-feed-row ${pk.ownerId === user.id ? "is-mine" : ""}"><span class="dr-slot">${pk.round}R ${pk.slot}</span> <b>${esc(teamShort(t))}</b>${via} · ${r ? `${esc(r.name)} <span class="sub-info">${r.pos}</span>` : `<span class="sub-info">지명 포기</span>`}</div>`; }).join("") || `<div class="sub-info">아직 지명이 없습니다.</div>`}</div>
        ${upcoming.length ? `<div class="section-title mt-8">다음 순서</div><div class="dr-feed">${upcoming.map(pk => `<div class="dr-feed-row ${pk.ownerId === user.id ? "is-mine" : ""}"><span class="dr-slot">${pk.round}R ${pk.slot}</span> ${esc(getTeamById(pk.ownerId).name)}</div>`).join("")}</div>` : ""}
        <div class="section-title mt-8">우리 팀 지명 (${mine.filter(pk => pk.rookieId).length}명)</div>
        <div class="dr-feed">${mine.map(pk => { const { r } = draftPickLine(pk); return `<div class="dr-feed-row"><span class="dr-slot">${pk.round}R ${pk.slot}</span> ${r ? `<b>${esc(r.name)}</b> <span class="sub-info">${r.pos} · ${esc(r.college || r.highSchool)}</span>` : pk.passed ? `<span class="sub-info">포기</span>` : `<span class="sub-info">대기</span>`}</div>`; }).join("") || `<div class="sub-info">이번 드래프트 지명권이 없습니다.</div>`}</div>
      </div>
    </div>
`;
}


/* ==================== 2차 드래프트 (KBO 실제 규정) ====================
   · 격년(홀수 해 12월) · 신인 드래프트 다음 날 · 드래프트장에서 직접 지명
   · 구단별 보호선수 35명. 자동 제외(지명 불가·보호 불필요): 입단 1~4년차(육성 포함) · 군보류 · 외국인 · 당해 FA 계약 선수
   · 라운드마다 직전 시즌 성적 역순. 1~3라운드는 전 구단, 4~5라운드는 하위 3개 구단만(최대 5명)
   · 패스 후에도 다음 라운드 지명 가능 · 한 구단에서 최대 4명까지만 지명 가능
   · 양도금 1R 4억 · 2R 3억 · 3R 2억 · 4R 이하 1억 (지명 구단 → 원 소속 구단)
   · 1R 지명 선수는 다음 2시즌 안에 1군 50일, 2R은 30일 등록 의무. 못 채우면 원 소속 구단 복귀(양도금 50% 반환) 또는 자유계약 */
const SD_PROTECT = 35;
const SD_LOSS_MAX = 4;
const SD_FEE = [0, 400000000, 300000000, 200000000, 100000000, 100000000];
const SD_DUTY_DAYS = { 1: 50, 2: 30 };
function isSecondDraftYear() { return (state.seasonYear - 1) % 2 === 1; } // 12월이 홀수 해인 오프시즌 (2027, 2029 …)
function secondDraftDayIndex() { return draftDayIndex() + 1; }
function secondDraftDayLabel() { return offseasonDateLabel(secondDraftDayIndex()); }
function sdYearsIn(p) { return (state.seasonYear - 1) - (p.startYear || state.seasonYear) + 1; }
// 자동 제외 사유 (없으면 "")
function sdExcludeReason(p) {
  if (p.isForeign) return "외국인";
  if (p.level === "군보류" || p.military === "복무중") return "군보류";
  if (sdYearsIn(p) <= 4) return p.isDevelopmental ? "육성 1~4년차" : "입단 1~4년차";
  if (p.contract && p.contract.isFA && p.contract.signedYear === state.seasonYear) return "당해 FA";
  return "";
}
function sdWorth(p) { const m = getPlayerOvrMetrics(p); return m.current2080 * 0.7 + m.potential2080 * 0.3 - Math.max(0, (p.age || 25) - 30) * 1.2; }
function sdAutoProtect(team) {
  return team.roster.filter(p => !sdExcludeReason(p)).sort((a, b) => sdWorth(b) - sdWorth(a)).slice(0, SD_PROTECT).map(p => p.id);
}
function ensureSecondDraft() {
  if (!isOffseason() || !isSecondDraftYear()) return null;
  if (!state.secondDraft || state.secondDraft.year !== state.seasonYear) {
    state.secondDraft = { year: state.seasonYear, userProtect: null, protect: null, picks: null, cursor: 0, done: false, trimmed: false, lost: {} };
  }
  return state.secondDraft;
}
function sdUnfinished() { const d = state.secondDraft; return !!(isOffseason() && isSecondDraftYear() && (!d || d.year !== state.seasonYear || !d.done)); }
function secondDraftOpenNow() { return sdUnfinished() && !draftUnfinished() && state.offseason.day >= secondDraftDayIndex(); }
function sdUserProtect() {
  const d = ensureSecondDraft();
  if (!d) return [];
  const team = getUserTeam();
  if (!Array.isArray(d.userProtect)) return sdAutoProtect(team);
  return d.userProtect.filter(id => team.roster.some(p => p.id === id && !sdExcludeReason(p)));
}
// 드래프트 시작: 보호명단 확정 + 지명 순서
function sdStart() {
  const d = ensureSecondDraft();
  if (!d || d.picks) return d;
  d.protect = {};
  state.teams.forEach(t => { d.protect[t.id] = t.isUser ? sdUserProtect() : sdAutoProtect(t); });
  if (!Array.isArray(d.userProtect)) notify("보호선수 명단을 제출하지 않아 추천 명단(35명)으로 자동 제출했습니다.");
  const prev = (state.seasonArchives || []).slice(-1)[0];
  let order = state.teams.map(t => t.id);
  if (prev && prev.standings) order = [...prev.standings].sort((a, b) => b.rank - a.rank).map(x => (state.teams.find(t => t.name === x.name) || {}).id).filter(id => id != null);
  else order = [...state.teams].sort((a, b) => (a.w / Math.max(1, a.w + a.l)) - (b.w / Math.max(1, b.w + b.l))).map(t => t.id);
  d.picks = [];
  for (let r = 1; r <= 5; r++) (r <= 3 ? order : order.slice(0, 3)).forEach((id, i) => d.picks.push({ round: r, slot: i + 1, ownerId: id, pid: null, fromId: null, passed: false }));
  d.cursor = 0;
  d.lost = {};
  return d;
}
function sdPool(forTeamId) {
  const d = state.secondDraft;
  const out = [];
  const taken = new Set(d.picks.filter(pk => pk.pid).map(pk => pk.pid)); // 이번에 지명된 선수는 다시 지명 불가
  state.teams.forEach(t => {
    if (t.id === forTeamId || (d.lost[t.id] || 0) >= SD_LOSS_MAX) return;
    const prot = new Set(d.protect[t.id] || []);
    t.roster.forEach(p => { if (!prot.has(p.id) && !taken.has(p.id) && !sdExcludeReason(p)) out.push({ p, team: t }); });
  });
  return out;
}
function sdAssign(pk, p, from) {
  const to = getTeamById(pk.ownerId);
  const fee = SD_FEE[Math.min(5, pk.round)];
  movePlayerByTrade(from, to, p);
  p.careerLog[p.careerLog.length - 1].text = `2차 드래프트 ${pk.round}라운드 (${from.name}에서 이적)`;
  if (p.level === "1군") { p.level = "2군"; p.squad = "SECOND"; }
  if (SD_DUTY_DAYS[pk.round]) p.secondDraftDuty = { year: state.seasonYear, need: SD_DUTY_DAYS[pk.round], days: 0, fromId: from.id, fee };
  to.tradeCashWon = (to.tradeCashWon || 0) + fee;
  from.tradeCashWon = (from.tradeCashWon || 0) - fee;
  ensureTeamBoardAndBudget(to); ensureTeamBoardAndBudget(from);
  ensureTeamLineup(from); from.rating = calcTeamRating(from);
  pk.pid = p.id; pk.fromId = from.id; pk.name = p.name; pk.pos = p.pos;
  state.secondDraft.lost[from.id] = (state.secondDraft.lost[from.id] || 0) + 1;
  pushLeagueNews("영입", { 팀: to.name, 선수: `2차 드래프트 ${pk.round}R ${p.name}(${p.pos}) ← ${from.name}`, 금액: formatEokMan(fee), 출신지역: p.birthRegion || "", 출신고: p.highSchool || "", 출신대: p.college || "없음" });
  if (from.isUser) notify(`2차 드래프트: ${to.name}이(가) 우리 팀 ${p.name}(${p.pos})을(를) ${pk.round}라운드로 지명했습니다. 양도금 ${formatEokMan(fee)}을 받습니다.`);
}
function sdAiPick(pk) {
  const team = getTeamById(pk.ownerId);
  const pool = sdPool(team.id).sort((a, b) => sdWorth(b.p) - sdWorth(a.p));
  const best = pool[0];
  const mine = team.roster.filter(x => x.level !== "군보류").map(sdWorth).sort((a, b) => b - a);
  // 우리 팀 하위 15% 선수보다 나으면 지명 (라운드가 내려갈수록 조금 더 깐깐하게 · 3R 이후 일부 패스)
  const bar = (mine[Math.floor(mine.length * 0.85)] || 35) + (pk.round - 1);
  if (!best || sdWorth(best.p) < bar || (pk.round >= 3 && Math.random() < 0.25)) { pk.passed = true; return; }
  sdAssign(pk, best.p, best.team);
}
function sdFinish() {
  const d = state.secondDraft;
  if (!d || d.done) return;
  d.done = true;
  state.teams.forEach(t => { if (!t.isUser) aiMakeRoomForDraft(t); });
}

let sdRoom = { timer: null, sort: "WORTH", pos: "ALL" };
function openSecondDraftRoom() {
  if (!secondDraftOpenNow()) { notify(isSecondDraftYear() && isOffseason() ? `2차 드래프트는 ${secondDraftDayLabel()}에 열립니다.` : "올해는 2차 드래프트가 없습니다 (격년 시행)."); return; }
  sdStart();
  byId("draftRoomScreen").style.display = "flex";
  document.body.classList.add("start-open");
  renderSecondDraftRoom();
  sdRun(false);
}
function closeSecondDraftRoom() {
  clearTimeout(sdRoom.timer); sdRoom.timer = null;
  byId("draftRoomScreen").style.display = "none";
  document.body.classList.remove("start-open");
  const d = state.secondDraft;
  if (d && d.picks && d.cursor >= d.picks.length) sdFinish();
  saveNow();
  renderAll();
  if (d && d.done && userReserveOver()) { openReserveTrim(); return; }
  if (sdUnfinished()) notify("2차 드래프트가 아직 끝나지 않았습니다. 드래프트를 마쳐야 다음 날로 넘어갈 수 있습니다.");
}
function sdRun(fast) {
  clearTimeout(sdRoom.timer);
  const d = state.secondDraft;
  const user = getUserTeam();
  const stepOne = () => {
    if (d.cursor >= d.picks.length) { saveNow(); renderSecondDraftRoom(); return; }
    const pk = d.picks[d.cursor];
    if (pk.ownerId === user.id) { saveNow(); renderSecondDraftRoom(); return; }
    sdAiPick(pk);
    d.cursor += 1;
    if (fast) { stepOne(); return; }
    renderSecondDraftRoom();
    sdRoom.timer = setTimeout(stepOne, 500);
  };
  if (fast) stepOne(); else sdRoom.timer = setTimeout(stepOne, 400);
}
function sdUserPick(pid) {
  const d = state.secondDraft;
  const pk = d && d.picks[d.cursor];
  if (!pk || pk.ownerId !== getUserTeam().id) return;
  const x = sdPool(pk.ownerId).find(c => c.p.id === pid);
  if (!x) return;
  const fee = SD_FEE[Math.min(5, pk.round)];
  if (!confirm(`${x.team.name} ${x.p.name}(${x.p.pos}·${x.p.age}세)을(를) ${pk.round}라운드로 지명합니다.\n양도금 ${formatEokMan(fee)}${SD_DUTY_DAYS[pk.round] ? ` · 다음 2시즌 안에 1군 ${SD_DUTY_DAYS[pk.round]}일 등록 의무` : ""}`)) return;
  sdAssign(pk, x.p, x.team);
  d.cursor += 1;
  renderSecondDraftRoom();
  sdRun(false);
}
function sdUserPass() {
  const d = state.secondDraft;
  const pk = d && d.picks[d.cursor];
  if (!pk || pk.ownerId !== getUserTeam().id) return;
  pk.passed = true;
  d.cursor += 1;
  renderSecondDraftRoom();
  sdRun(false);
}
function sdPassRest() {
  if (!confirm("남은 내 지명을 모두 패스하고 2차 드래프트를 끝까지 진행할까요?")) return;
  clearTimeout(sdRoom.timer);
  const d = state.secondDraft;
  const user = getUserTeam();
  while (d.cursor < d.picks.length) { const pk = d.picks[d.cursor]; if (pk.ownerId === user.id) pk.passed = true; else sdAiPick(pk); d.cursor += 1; }
  renderSecondDraftRoom();
}
function setSdSort(v) { sdRoom.sort = v; renderSecondDraftRoom(); }
function setSdPos(v) { sdRoom.pos = v; renderSecondDraftRoom(); }
function renderSecondDraftRoom() {
  const box = byId("draftRoomBody");
  const d = state.secondDraft;
  if (!box || !d || !d.picks) return;
  const user = getUserTeam();
  const done = d.cursor >= d.picks.length;
  const cur = done ? null : d.picks[d.cursor];
  const myTurn = cur && cur.ownerId === user.id;
  let pool = sdPool(user.id);
  if (sdRoom.pos === "P") pool = pool.filter(x => isPitcherPos(x.p.pos)); else if (sdRoom.pos === "B") pool = pool.filter(x => !isPitcherPos(x.p.pos));
  pool.forEach(x => { x.m = getPlayerOvrMetrics(x.p); });
  if (sdRoom.sort === "AGE") pool.sort((a, b) => a.p.age - b.p.age); else if (sdRoom.sort === "SAL") pool.sort((a, b) => (a.p.salaryWon || 0) - (b.p.salaryWon || 0)); else pool.sort((a, b) => sdWorth(b.p) - sdWorth(a.p));
  const done_ = d.picks.slice(0, d.cursor).reverse();
  const sdNeeds = scoutPosNeeds(user);
  const sdRecs = done ? [] : scoutRecommend(user, "scoutPro", sdPool(user.id), x => x.p.id, x => { const m = getPlayerOvrMetrics(x.p); return scoutPrefValue(user, m.current2080, m.potential2080, x.p.pos, x.p.age, sdNeeds); }, 3, 8);
  const sdRecHtml = done ? "" : scoutRecBox(user, "scoutPro", "프로", sdRecs.map((x, i) => { const m = getPlayerOvrMetrics(x.p); return `<div class="scout-rec-row"><span>${i + 1}. <b>${esc(x.p.name)}</b> <span class="sub-info">${x.p.pos} · ${x.p.age}세 · ${esc(teamShort(x.team))} · 현재 ${m.current2080} · 잠재 ${m.potential2080}</span>${scoutNeedTag(sdNeeds, x.p.pos)}</span>${myTurn ? `<button class="btn-xs" onclick="sdUserPick('${x.p.id}')">지명</button>` : ""}</div>`; }));
  const myLost = done_.filter(pk => pk.fromId === user.id);
  const line = pk => `<div class="dr-feed-row ${pk.ownerId === user.id ? "is-mine" : pk.fromId === user.id ? "is-lost" : ""}"><span class="dr-slot">${pk.round}R ${pk.slot}</span> <b>${esc(teamShort(getTeamById(pk.ownerId)))}</b> · ${pk.pid ? `${esc(pk.name)} <span class="sub-info">${pk.pos} ← ${esc(teamShort(getTeamById(pk.fromId)))}</span>` : `<span class="sub-info">패스</span>`}</div>`;
  box.innerHTML = `
    <div class="dr-head">
      <div><div class="dr-title">${d.year} KBO 2차 드래프트</div><div class="sub-info">${esc(offseasonDateLabel(state.offseason.day))} · 1~3R 전 구단 · 4~5R 하위 3개 구단 · 남은 순서 ${d.picks.length - d.cursor}</div></div>
      <button class="btn-sub" onclick="closeSecondDraftRoom()">나가기</button>
    </div>
    <div class="dr-now ${myTurn ? "is-mine" : ""}">
      ${done ? `<b>🏁 2차 드래프트 종료</b>` : `<span class="sub-info">현재</span> <b>${cur.round}라운드 ${cur.slot}순번</b> · ${esc(getTeamById(cur.ownerId).name)} · 양도금 ${formatEokMan(SD_FEE[Math.min(5, cur.round)])}${myTurn ? ` <span class="dr-turn">내 차례</span>` : ` <span class="sub-info">검토 중…</span>`}`}
    </div>
    ${myTurn ? `<div class="dr-actions"><button class="btn-sub" onclick="sdUserPass()">이번 라운드 패스</button><button class="btn-sub" onclick="sdPassRest()">남은 지명 모두 패스</button></div>`
      : done ? `<div class="dr-actions"><button class="btn-main" onclick="closeSecondDraftRoom()">드래프트 마치기</button></div>` : `<div class="dr-actions"><button class="btn-sub" onclick="sdRun(true)">⏩ 내 차례까지 빠르게</button></div>`}
    <div class="dr-grid">
      <div class="dr-col">
        ${sdRecHtml}
        <div class="section-title">지명 가능 선수 <span class="sub-info">(각 구단 보호 35인 외 · 구단당 최대 ${SD_LOSS_MAX}명)</span></div>
        <div class="dr-filters">
          <select onchange="setSdSort(this.value)">${optionsHtml([["WORTH", "가치순"], ["AGE", "나이 어린 순"], ["SAL", "연봉 낮은 순"]], sdRoom.sort)}</select>
          <select onchange="setSdPos(this.value)">${optionsHtml([["ALL", "전체"], ["P", "투수"], ["B", "야수"]], sdRoom.pos)}</select>
        </div>
        <div class="dr-list">${pool.slice(0, 50).map(x => `
          <div class="dr-pros">
            <div class="dr-pros-main"><b>${esc(x.p.name)}</b> <span class="sub-info">${x.p.pos} · ${handText(x.p)} · ${x.p.age}세 · ${esc(teamShort(x.team))}${x.team.id === user.id ? " (우리 팀)" : ""}</span>
              <div class="sub-info">현재 ${x.m.current2080} (${scale20To80ToStars(x.m.current2080).toFixed(1)}★) · 잠재 ${x.m.potential2080} · ${salaryText(x.p)} · ${sdYearsIn(x.p)}년차</div></div>
            ${myTurn && x.team.id !== user.id ? `<button class="btn-main" onclick="sdUserPick('${x.p.id}')">지명</button>` : ""}
          </div>`).join("") || `<div class="sub-info">지명 가능한 선수가 없습니다.</div>`}</div>
      </div>
      <div class="dr-col">
        <div class="section-title">지명 결과</div>
        <div class="dr-feed">${done_.map(line).join("") || `<div class="sub-info">아직 지명이 없습니다.</div>`}</div>
        <div class="section-title mt-8">우리 팀 유출 (${myLost.length}/${SD_LOSS_MAX})</div>
        <div class="dr-feed">${myLost.map(line).join("") || `<div class="sub-info">없음</div>`}</div>
      </div>
    </div>`;
}

// 드래프트 탭 · 2차 드래프트 패널: 일정 · 규정 · 보호선수 명단 작성
let sdEditIds = null;
function renderSecondDraftPanel() {
  const box = byId("secondDraftBox");
  if (!box) return;
  const rules = `<div class="sub-info mb-8">격년 시행 · 신인 드래프트 다음 날 · 보호선수 ${SD_PROTECT}명 · 자동 제외: 입단 1~4년차(육성 포함)·군보류·외국인·당해 FA · 1~3라운드(하위 3개 구단은 5라운드까지) · 성적 역순 · 패스 후 다음 라운드 지명 가능 · 구단당 최대 ${SD_LOSS_MAX}명 유출 · 양도금 4억/3억/2억/1억 · 1R 지명 1군 50일, 2R 30일 등록 의무(2시즌 내, 미충족 시 원 소속 복귀·양도금 50% 반환)</div>`;
  if (!isOffseason() || !isSecondDraftYear()) {
    // 다음 시행 12월: 시즌 중(Y년)은 Y가 홀수면 Y, 아니면 Y+1 · 오프시즌(12월 = Y-1)은 다음 홀수 해
    const decNow = isOffseason() ? state.seasonYear - 1 : state.seasonYear;
    const nextY = isOffseason() ? decNow + 2 - (decNow % 2 === 1 ? 0 : 1) : (decNow % 2 === 1 ? decNow : decNow + 1);
    box.innerHTML = rules + `<div class="sub-info">${isOffseason() ? "올해 오프시즌에는 2차 드래프트가 없습니다." : "2차 드래프트는 오프시즌(12월)에 열립니다."} 다음 시행: <b>${nextY}년 12월</b> (홀수 해 · 신인 드래프트 다음 날)</div>`;
    return;
  }
  const d = ensureSecondDraft();
  if (d.picks) {
    box.innerHTML = rules + `<div>${d.done ? "이번 2차 드래프트가 끝났습니다." : "2차 드래프트 진행 중입니다."}</div>${!d.done ? `<button class="btn-main mt-6" onclick="openSecondDraftRoom()">🎤 2차 드래프트장 입장</button>` : ""}
      <div class="dr-feed mt-8">${d.picks.filter(pk => pk.pid).map(pk => `<div class="dr-feed-row"><span class="dr-slot">${pk.round}R</span> <b>${esc(teamShort(getTeamById(pk.ownerId)))}</b> · ${esc(pk.name)} <span class="sub-info">${pk.pos} ← ${esc(teamShort(getTeamById(pk.fromId)))}</span></div>`).join("")}</div>`;
    return;
  }
  const team = getUserTeam();
  if (!sdEditIds || sdEditIds.key !== `${activeSlot}-${state.seasonYear}`) { sdEditIds = new Set(sdUserProtect()); sdEditIds.key = `${activeSlot}-${state.seasonYear}`; }
  const elig = team.roster.filter(p => !sdExcludeReason(p)).sort((a, b) => sdWorth(b) - sdWorth(a));
  const excl = team.roster.filter(p => sdExcludeReason(p));
  const left = secondDraftDayIndex() - state.offseason.day;
  box.innerHTML = rules + `
    <div class="dr-now"><b>${secondDraftDayLabel()}</b> 개최${left > 0 ? ` (D-${left})` : " · 오늘"} · 보호선수 <b>${sdEditIds.size}/${SD_PROTECT}</b>명 선택 ${Array.isArray(d.userProtect) ? `<span class="slot-tag">제출 완료</span>` : `<span class="sub-info">(미제출 · 미제출 시 추천 명단으로 자동 제출)</span>`}</div>
    <div class="dr-actions"><button class="btn-sub" onclick="sdAutoFill()">추천 35명으로 채우기</button><button class="btn-main" onclick="sdSubmitProtect()">보호명단 제출</button>${secondDraftOpenNow() ? `<button class="btn-main" onclick="openSecondDraftRoom()">드래프트장 입장</button>` : ""}</div>
    <div class="sub-info mb-8">대상 ${elig.length}명 중 ${SD_PROTECT}명을 고르세요. 고르지 않은 ${Math.max(0, elig.length - sdEditIds.size)}명은 다른 구단이 지명할 수 있습니다.</div>
    <div class="trim-list">${elig.map(p => { const m = getPlayerOvrMetrics(p); const on = sdEditIds.has(p.id);
      return `<label class="trim-row sd-row ${on ? "is-on" : ""}"><div><b>${numText(p)} ${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · ${p.level} · ${sdYearsIn(p)}년차</span>
        <div class="sub-info">현재 ${m.current2080} · 잠재 ${m.potential2080} · ${salaryText(p)}</div></div>
        <input type="checkbox" ${on ? "checked" : ""} onchange="sdToggleProtect('${p.id}', this.checked)"></label>`; }).join("")}</div>
    <details class="mt-8"><summary class="sub-info">자동 제외 선수 ${excl.length}명 (보호 불필요)</summary>
      <div class="sub-info">${excl.map(p => `${esc(p.name)}(${sdExcludeReason(p)})`).join(", ")}</div></details>`;
}
function sdToggleProtect(pid, on) {
  if (!sdEditIds) sdEditIds = new Set(sdUserProtect());
  if (on && sdEditIds.size >= SD_PROTECT) { notify(`보호선수는 ${SD_PROTECT}명까지입니다. 먼저 다른 선수를 빼세요.`); renderSecondDraftPanel(); return; }
  if (on) sdEditIds.add(pid); else sdEditIds.delete(pid);
  renderSecondDraftPanel();
}
function sdAutoFill() { sdEditIds = new Set(sdAutoProtect(getUserTeam())); sdEditIds.key = `${activeSlot}-${state.seasonYear}`; renderSecondDraftPanel(); }
function sdSubmitProtect() {
  const d = ensureSecondDraft();
  if (!d || d.picks) return;
  if (!sdEditIds) sdEditIds = new Set(sdUserProtect());
  d.userProtect = [...sdEditIds];
  saveToStorage();
  notify(`보호선수 ${d.userProtect.length}명을 제출했습니다. 드래프트 전까지 수정할 수 있습니다.`);
  renderSecondDraftPanel();
}
// 2차 드래프트 지명 선수 1군 등록 의무: 시즌 종료 때 확인
function processSecondDraftDuties(prevYear) {
  state.teams.forEach(t => [...t.roster].forEach(p => {
    const duty = p.secondDraftDuty;
    if (!duty) return;
    if (duty.days >= duty.need) { delete p.secondDraftDuty; return; }
    if (prevYear < duty.year + 1) return; // 아직 2시즌이 안 지남
    delete p.secondDraftDuty;
    const orig = getTeamById(duty.fromId);
    const back = orig && (orig.isUser || sdWorth(p) >= 42) && reserveCount(orig) < RESERVE_LIST_LIMIT;
    if (back) {
      movePlayerByTrade(t, orig, p);
      p.careerLog[p.careerLog.length - 1].text = `2차 드래프트 등록 의무 미충족 · ${t.name}에서 복귀`;
      const refund = Math.round(duty.fee / 2);
      orig.tradeCashWon = (orig.tradeCashWon || 0) + refund;
      t.tradeCashWon = (t.tradeCashWon || 0) - refund;
      if (t.isUser || orig.isUser) notify(`2차 드래프트 의무 미충족: ${p.name}이(가) ${orig.name}(으)로 복귀했습니다 (1군 ${duty.days}/${duty.need}일 · 양도금 50% ${formatEokMan(refund)} 반환).`);
    } else {
      ensureCareerLog(p, t);
      addCareerEvent(p, "2차 드래프트 등록 의무 미충족 · 자유계약 공시", t);
      removePlayerFromTeam(t, p);
      toFreeAgent(p, p.salaryWon);
      if (t.isUser) notify(`2차 드래프트 의무 미충족: ${p.name}이(가) 자유계약선수로 공시됐습니다 (1군 ${duty.days}/${duty.need}일).`);
    }
  }));
}

function draftStatusHtml() {
  const d = state.draft;
  if (!d || d.year !== state.seasonYear) return "아직 신인 드래프트가 없습니다. 시즌이 끝나면 열립니다. (다음 해 지명권은 지금도 트레이드 가능)";
  if (draftUnfinished() && !draftOpenNow()) return `${d.year} 신인 드래프트 · <b>${draftDayLabel()}</b> 개최 (D-${draftDaysLeft()}) · 그날 드래프트장에서 직접 지명합니다. 지금은 유망주를 미리 살펴보세요.`;
  const user = getUserTeam();
  const cur = d.picks[d.cursor];
  const mine = d.picks.filter((pk, i) => pk.ownerId === user.id && i >= d.cursor);
  const done = d.cursor >= d.picks.length;
  return `${d.year} 신인 드래프트 · ${done ? "종료" : `현재 ${cur.round}R ${cur.slot}순위 (${esc(getTeamById(cur.ownerId).name)})`} · 남은 내 지명권 ${mine.length}개${mine.length ? ` (${mine.slice(0, 4).map(pk => `${pk.round}R ${pk.slot}`).join(", ")}${mine.length > 4 ? "…" : ""})` : ""}`;
}

/* ==================== 트레이드 ==================== */
// 내 선수와 상대 선수를 각각 최대 3명까지 골라 제안. 상대 구단(AI)은 '선수 가치'를 비교해 수락 · 역제안(내 선수 1명 추가 요구) · 거절
// 선수 가치 = 현재 능력 + 나이 + 잠재력 − 연봉 부담. 상대 구단주 목표에 따라 보는 눈이 다름(리빌딩은 젊은 선수, KS 우승은 즉시 전력)
// 규정: 정규시즌 트레이드 마감 7월 31일(포스트시즌 포함 시즌 종료까지 불가, 오프시즌엔 가능) · 외국인 선수 제외 · 구단당 하루 3번 제안
//       샐러리캡 2회 연속 초과 제재 중이면 연봉이 줄어드는 트레이드만 가능 · 보류선수 68명 제한
const TRADE_MAX_EACH = 3;
let tradeCtx = { teamId: null, mine: [], theirs: [], cash: 0, picksMine: [], picksTheirs: [] };
// cash > 0: 내가 현금을 줌, < 0: 상대가 현금을 줌 (5천만원 단위)
const TRADE_CASH_STEP = 50000000;

function isTradeWindowOpen() {
  if (isOffseason()) return true;
  if (isRegularSeasonOver() && state.gamesPlayed > 0) return false; // 포스트시즌
  const d = getCurrentSeasonDate();
  return d.getMonth() < 7; // 7월(인덱스 6)까지
}

function tradeValue(p, viewer) {
  const m = getPlayerOvrMetrics(p);
  const goal = viewer && viewer.owner ? viewer.owner.goal : "PS";
  let ageF = p.age <= 24 ? 1.15 : p.age <= 28 ? 1.05 : p.age <= 31 ? 1 : p.age <= 34 ? 0.8 : 0.6;
  if (goal === "REBUILD") ageF *= p.age <= 25 ? 1.25 : p.age >= 31 ? 0.75 : 1;
  if (goal === "KS") ageF *= p.age >= 28 && p.age <= 33 ? 1.1 : 1;
  // 팀 방향: 윈나우는 지금 전력, 리툴링은 20대 중후반, 리빌딩은 젊은 선수
  const dir = viewer ? effectiveDirection(viewer) : "HOLD";
  if (dir === "WIN_NOW") ageF *= p.age >= 30 ? 1.1 : 1;
  else if (dir === "RETOOL") ageF *= p.age <= 28 ? 1.08 : p.age >= 33 ? 0.88 : 1;
  else if (dir === "REBUILD") ageF *= p.age <= 25 ? 1.15 : p.age >= 30 ? 0.8 : 1;
  // 화면의 20~80 등급은 5단위로 반올림돼 있어서, 가치는 원래 능력치(raw)로 계산
  const raw = m.rawCurrentOvr;
  const now = Math.pow(Math.max(0, raw - 35), 1.6) * ageF * (goal === "KS" ? 1.15 : 1) * (dir === "WIN_NOW" ? 1.12 : 1);
  const pot = Math.max(0, (p.potential || raw) - raw) * (p.age <= 25 ? 2 : 0.5) * (goal === "REBUILD" ? 1.5 : 1) * (dir === "REBUILD" ? 1.3 : dir === "WIN_NOW" ? 0.7 : 1);
  const yearsLeft = p.contract && p.contract.years > 1 ? p.contract.years : 1;
  const burden = (p.salaryWon || 0) / 100000000 * 0.6 * Math.min(3, yearsLeft) * (viewer && viewer.owner && viewer.owner.spend === "TIGHT" ? 1.5 : 1);
  let v = Math.max(1, now + pot - burden);
  v *= 1 + Math.min(0.2, recentAwardPoints(p) * 0.04); // 최근 수상(골든글러브·타이틀 등) 프리미엄
  if (p.unhappy) v *= 0.85; // 언해피 선수는 다들 알아서 값이 떨어짐
  if (p.injury && p.injury.daysLeft > 0) v *= 0.8;
  return Math.round(v);
}

// NFS(Not For Sale): AI 구단의 핵심 선수는 어떤 대가로도 내주지 않음
//   팀 내 가치 상위 2명 + 충성도 85 이상인 주전급(종합 상위 5) 선수
function getNfsIds(team) {
  if (team.isUser) return new Set();
  const list = tradeablePlayers(team).map(p => ({ p, v: tradeValue(p, team), o: getPlayerOvrMetrics(p).rawCurrentOvr }));
  const ids = new Set(list.slice().sort((a, b) => b.v - a.v).slice(0, 2).map(x => x.p.id));
  const top5 = new Set(list.slice().sort((a, b) => b.o - a.o).slice(0, 5).map(x => x.p.id));
  list.forEach(x => { if (top5.has(x.p.id) && getLoyalty(x.p) >= 85 && !x.p.unhappy) ids.add(x.p.id); });
  const frId = franchiseIdCached(team);
  if (frId != null) ids.add(frId); // 프랜차이즈 선수는 절대 안 내줌
  return ids;
}

function tradeablePlayers(team) {
  return team.roster.filter(p => !p.isForeign && p.level !== "군보류" && !p.isDevelopmental);
}

function setTradePartner(id) {
  tradeCtx = { teamId: id === "" ? null : Number(id), mine: [], theirs: [], cash: 0, picksMine: [], picksTheirs: [] };
  renderTradeMarket();
}

function toggleTradePick(side, pid) {
  tradeCtx.hints = null;
  if (side === "mine") { const p = getUserTeam().roster.find(x => x.id === pid); if (p && p.tradeTag === "NFS") { notify("NFS로 지정한 선수입니다. 태그를 풀어야 보낼 수 있습니다."); return; } }
  const arr = tradeCtx[side];
  const i = arr.indexOf(pid);
  if (i >= 0) arr.splice(i, 1);
  else if (arr.length < TRADE_MAX_EACH) arr.push(pid);
  else notify(`한쪽에서 최대 ${TRADE_MAX_EACH}명까지 고를 수 있습니다.`);
  renderTradeMarket();
}

function setTradeCash(dir) {
  tradeCtx.hints = null;
  tradeCtx.cash = (tradeCtx.cash || 0) + dir * TRADE_CASH_STEP;
  renderTradeMarket();
}
function addTradePick(side, key) {
  if (!key) return;
  const arr = side === "mine" ? tradeCtx.picksMine : tradeCtx.picksTheirs;
  tradeCtx.hints = null;
  if (!arr.includes(key) && arr.length < 3) arr.push(key);
  renderTradeMarket();
}
function removeTradePick(side, key) {
  if (side === "mine") tradeCtx.picksMine = tradeCtx.picksMine.filter(k => k !== key);
  else tradeCtx.picksTheirs = tradeCtx.picksTheirs.filter(k => k !== key);
  renderTradeMarket();
}
function parsePickKey(k) { const [y, r, o] = k.split("-").map(Number); return { year: y, round: r, origId: o, slot: state.draft && state.draft.year === y ? ((state.draft.picks.find(x => x.round === r && x.origId === o) || {}).slot || null) : null }; }

function tradeCheck(user, other, mine, theirs) {
  if (!isTradeWindowOpen()) return "트레이드 마감(7월 31일)이 지났습니다. 시즌이 끝난 뒤 오프시즌에 다시 할 수 있습니다.";
  const giveSomething = mine.length || tradeCtx.picksMine.length || tradeCtx.cash > 0;
  const getSomething = theirs.length || tradeCtx.picksTheirs.length || tradeCtx.cash < 0;
  if (!giveSomething || !getSomething) return "양쪽에서 선수·지명권·현금 중 하나 이상을 넣어 주세요.";
  if (tradeCtx.cash > 0 && isInDeficit(user)) return deficitBlockText(user);
  if (tradeCtx.cash > 0 && getBudgetRoomWon(user) < tradeCtx.cash) return `현금 ${formatWon(tradeCtx.cash)}을 줄 예산 여유가 없습니다.`;
  if (tradeCtx.cash < 0 && getBudgetRoomWon(other) < -tradeCtx.cash) return `${other.name}은(는) 현금 ${formatWon(-tradeCtx.cash)}을 줄 예산 여유가 없습니다.`;
  const reserveAfter = t => reserveCount(t);
  if (reserveAfter(user) - mine.length + theirs.length > RESERVE_LIST_LIMIT) return `트레이드 후 내 보류선수가 ${RESERVE_LIST_LIMIT}명을 넘습니다.`;
  if (reserveAfter(other) - theirs.length + mine.length > RESERVE_LIST_LIMIT) return `상대 구단 보류선수가 ${RESERVE_LIST_LIMIT}명을 넘습니다.`;
  const salOut = mine.reduce((a, p) => a + (p.salaryWon || 0), 0), salIn = theirs.reduce((a, p) => a + (p.salaryWon || 0), 0);
  if (getSalaryCapSanctionState(user).tradeMustReducePayroll && salIn >= salOut) return "샐러리캡 2회 연속 초과 제재 중이라 연봉이 줄어드는 트레이드만 할 수 있습니다.";
  const t = other.tradeTalk || {};
  if (t.day === calDay() && (t.count || 0) >= NEG_OFFERS_PER_DAY) return `${other.name}에는 오늘 제안을 ${NEG_OFFERS_PER_DAY}번 다 했습니다. 내일 다시 해 주세요.`;
  return "";
}

// AI 판단: 받는 가치 ≥ 주는 가치 × 1.05 면 수락
/* ---------- AI 구단 단장: 트레이드 제의·수락 판단 ---------- */
// 협상력(front)이 높으면 깐깐하게(수락 기준↑), 프로 스카우팅이 낮으면 우리 선수 가치를 잘못 볼 수 있음
function getTeamGm(team) {
  if (!team || team.isUser) return null;
  let gm = (team.staffList || []).find(s => s.role === GM_ROLE);
  if (!gm) { team.vacantRoles = (team.vacantRoles || []).filter(r => r !== GM_ROLE); syncGmSlot(team); gm = (team.staffList || []).find(s => s.role === GM_ROLE); }
  if (gm) ensureCoachRatings(gm);
  return gm;
}
function gmLabel(team) { const gm = getTeamGm(team); return gm ? `${team.name} ${gm.name} 단장` : team.name; }
function gmTradeStyle(gm) {
  const f = gm ? gm.ratings.front : 50, sp = gm ? gm.ratings.scoutPro : 50;
  return {
    thr: clampNum(1 + (f - 50) * 0.006, 0.9, 1.12),
    style: f >= 56 ? "깐깐함" : f <= 45 ? "후한 편" : "보통",
    eye: sp >= 56 ? "날카로움" : sp <= 45 ? "허술함" : "보통",
    noise: Math.max(0, (70 - sp) / 50) * 0.15
  };
}
// 단장의 판단 오차: 선수·단장마다 고정 (같은 선수는 늘 같은 쪽으로 착각)
function gmValueBias(gm, p) {
  if (!gm) return 1;
  const key = `${gm.id || gm.name}|${p.id}`;
  let h = 0; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return 1 + ((h % 1000) / 1000 - 0.5) * 2 * gmTradeStyle(gm).noise;
}
function tradeEvaluate(other, mine, theirs) {
  // 현금 1억 = 가치 8 (수전노 구단은 1.5배로 반김) · 지명권은 라운드·순번·구단주 목표에 따라
  const cashV = (tradeCtx.cash || 0) / 100000000 * 8 * (other.owner && other.owner.spend === "TIGHT" ? 1.5 : 1);
  const pkV = keys => keys.reduce((a, k) => a + pickValue(parsePickKey(k), other), 0);
  const gm = getTeamGm(other);
  const get = mine.reduce((a, p) => a + tradeValue(p, other) * gmValueBias(gm, p), 0) + pkV(tradeCtx.picksMine) + Math.max(0, cashV);
  const give = theirs.reduce((a, p) => a + tradeValue(p, other), 0) + pkV(tradeCtx.picksTheirs) + Math.max(0, -cashV);
  // 상대가 수전노면 연봉을 더 받아 오는 걸 싫어함
  const salDiff = (mine.reduce((a, p) => a + (p.salaryWon || 0), 0) - theirs.reduce((a, p) => a + (p.salaryWon || 0), 0)) / 100000000;
  const spendAdj = other.owner && other.owner.spend === "TIGHT" ? -Math.max(0, salDiff) * 2 : 0;
  // AI가 먼저 제의한 트레이드를 협상 중이면, 원하던 선수가 포함돼 있는 동안 관심도만큼 더 쳐줌
  const offer = tradeCtx.offerId ? (state.tradeOffers || []).find(o => o.id === tradeCtx.offerId) : null;
  const interest = offer && offer.fromTeamId === other.id && offer.wantIds.every(id => mine.some(p => p.id === id)) ? (offer.interest || 1.3) : 1;
  const getI = (get + spendAdj) * interest;
  const thr = gmTradeStyle(gm).thr;
  const capBlock = !aiCapFits(other, capAddOf(mine), capAddOf(theirs));
  return { get: getI, give, ratio: getI / Math.max(1, give * 1.05 * thr) * (capBlock ? 0.3 : 1), capBlock };
}

// 트레이드 조언: 스카우트(프로 스카우팅 최고) → 없으면 수석코치가 우리 입장에서 한마디. 능력치 낮으면 판단이 빗나갈 수 있음
function tradeAdvisor(user) {
  if (user.scouter) return user.scouter;
  const staff = (user.staffList || []).filter(s => ["스카우터", "수석코치", "전력분석코치"].includes(s.role) || subsOf(s).some(r => ["스카우터", "전력분석코치"].includes(r)));
  if (!staff.length) return null;
  staff.forEach(ensureCoachRatings);
  const best = staff.slice().sort((a, b) => (b.role === "스카우터") - (a.role === "스카우터") || b.ratings.scoutPro - a.ratings.scoutPro)[0];
  return best;
}
function tradeAdviceHtml(user, other, mine, theirs) {
  const adv = tradeAdvisor(user);
  if (!adv) return "";
  const sk = adv === user.scouter ? scoutEff(user, "scoutPro") : (adv.ratings.scoutPro || 50);
  const pk = keys => keys.reduce((a, k) => a + pickValue(parsePickKey(k), user), 0);
  const cashV = (tradeCtx.cash || 0) / 100000000 * 8;
  const giveV = mine.reduce((a, p) => a + tradeValue(p, user), 0) + pk(tradeCtx.picksMine) + Math.max(0, cashV);
  const getV = theirs.reduce((a, p) => a + tradeValue(p, user), 0) + pk(tradeCtx.picksTheirs) + Math.max(0, -cashV);
  // 판단 오차: 프로 스카우팅 80이면 거의 정확, 30이면 ±25% 정도 빗나감 (같은 조건이면 같은 판단)
  const key = [...tradeCtx.mine, "|", ...tradeCtx.theirs, tradeCtx.cash, ...tradeCtx.picksMine, ...tradeCtx.picksTheirs].join(",");
  let h = 0; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const noise = ((h % 1000) / 1000 - 0.5) * 2 * Math.max(0, (80 - sk) / 50) * 0.25;
  const net = (getV * (1 + noise) - giveV) / Math.max(10, giveV);
  const verdict = net > 0.25 ? ["확실히 남는 장사입니다. 놓치지 마십시오.", "money-pos"]
    : net > 0.08 ? ["우리 쪽에 조금 이득입니다.", "money-pos"]
    : net >= -0.08 ? ["거의 공정한 거래로 봅니다.", "highlight"]
    : net >= -0.25 ? ["우리가 조금 손해 보는 조건입니다.", "res-loss"]
    : ["손해가 큽니다. 다시 생각해 보시죠.", "res-loss"];
  const notes = [];
  const avgAge = arr => arr.length ? arr.reduce((a, p) => a + (p.age || 27), 0) / arr.length : 0;
  if (theirs.length && avgAge(theirs) >= 32) notes.push("받는 선수 나이가 많아 길게 보면 부담입니다");
  else if (theirs.length && mine.length && avgAge(theirs) <= avgAge(mine) - 5) notes.push("젊은 선수를 받는 건 미래에 도움이 됩니다");
  const salDiff = theirs.reduce((a, p) => a + (p.salaryWon || 0), 0) - mine.reduce((a, p) => a + (p.salaryWon || 0), 0);
  if (salDiff >= 500000000) notes.push(`연봉이 ${formatEokMan(salDiff)} 늘어납니다`);
  if (theirs.some(p => p.injury && p.injury.daysLeft > 0)) notes.push("부상 중인 선수가 있습니다");
  if (theirs.some(p => p.unhappy)) notes.push("불만이 쌓인 선수가 섞여 있습니다");
  const dir = teamDirectionOf(user);
  const ovr = arr => arr.length ? arr.reduce((a, p) => a + getPlayerOvrMetrics(p).rawCurrentOvr, 0) / arr.length : 0;
  if (dir === "WIN_NOW" && theirs.length && mine.length && ovr(theirs) < ovr(mine) - 3) notes.push("윈나우인데 당장 전력은 떨어집니다");
  if (dir === "WIN_NOW" && theirs.length && mine.length && ovr(theirs) > ovr(mine) + 3) notes.push("윈나우 방향에 맞는 즉시 전력 보강입니다");
  if (dir === "REBUILD" && theirs.length && avgAge(theirs) >= 30) notes.push("리빌딩 방향과는 맞지 않는 나이입니다");
  if (dir === "REBUILD" && mine.length && avgAge(mine) <= 24) notes.push("리빌딩 중에 젊은 선수를 내주는 건 아깝습니다");
  if (dir === "RETOOL" && theirs.length && avgAge(theirs) >= 26 && avgAge(theirs) <= 29) notes.push("리툴링에 딱 맞는 나이대입니다");
  const sure = sk >= 65 ? "" : sk >= 45 ? " (제 판단이 틀릴 수도 있습니다)" : " (솔직히 확신은 없습니다)";
  const advSub = subsOf(adv).find(r => ["스카우터", "전력분석코치"].includes(r));
  const label = adv.role === "스카우터" || !advSub ? adv.role : `${adv.role} 겸 ${advSub}`;
  return `<div class="trade-advice"><span class="sub-info">💬 ${esc(label)} ${esc(adv.name)} <span class="sub-info">(팀 방향 ${TEAM_DIRECTIONS[dir].label} · 프로 스카우팅 ${sk}${adv === user.scouter ? ` · ${esc(adv.scoutStyle)}` : ""})</span></span>
    <div><b class="${verdict[1]}">"${verdict[0]}"</b>${notes.length ? ` ${esc(notes.join(" · "))}.` : ""}${sure}</div></div>`;
}

function proposeTrade() {
  const user = getUserTeam();
  const other = getTeamById(tradeCtx.teamId);
  if (!other) return;
  const mine = tradeCtx.mine.map(id => user.roster.find(p => p.id === id)).filter(Boolean);
  const theirs = tradeCtx.theirs.map(id => other.roster.find(p => p.id === id)).filter(Boolean);
  const err = tradeCheck(user, other, mine, theirs);
  if (err) { notify(err); return; }
  const t = other.tradeTalk && other.tradeTalk.day === calDay() ? other.tradeTalk : { day: calDay(), count: 0 };
  t.count += 1;
  other.tradeTalk = t;
  const nfs = getNfsIds(other);
  const blocked = theirs.filter(p => nfs.has(p.id));
  if (blocked.length) { notify(`${gmLabel(other)}: "${blocked.map(p => p.name).join(", ")}은(는) NFS(판매 불가) 선수입니다. 어떤 조건이어도 트레이드하지 않습니다."`); renderTradeMarket(); return; }
  const ev = tradeEvaluate(other, mine, theirs);
  if (ev.ratio >= 1) {
    const summary = tradeSummaryText(user, other, mine, theirs);
    executeTrade(user, other, mine, theirs, { cash: tradeCtx.cash || 0, picksA: tradeCtx.picksMine.slice(), picksB: tradeCtx.picksTheirs.slice() });
    notify(`${gmLabel(other)}: "좋습니다, 그 조건이면 하겠습니다." 트레이드 성사!\n${summary}`);
    return;
  }
  if (ev.ratio >= 0.75 && mine.length < TRADE_MAX_EACH) {
    // 역제안: 차이를 메울 만한 내 선수 1명 추가 요구 (가장 작은 값으로 충분한 선수)
    const need = ev.give * 1.05 - ev.get;
    const extra = tradeablePlayers(user).filter(p => !tradeCtx.mine.includes(p.id) && p.tradeTag !== "NFS")
      .map(p => ({ p, v: tradeValue(p, other) })).filter(x => x.v >= need).sort((a, b) => a.v - b.v)[0];
    if (extra) {
      tradeCtx.counter = extra.p.id;
      renderTradeMarket();
      notify(`${gmLabel(other)} 역제안: "${extra.p.name}(${extra.p.pos}, ${extra.p.age}세)까지 넣어 주면 하겠습니다." 아래 [역제안 수락]을 누르면 바로 성사됩니다.`);
      return;
    }
  }
  notify(`${gmLabel(other)}: "${ev.ratio >= 0.75 ? "조금만 더 얹어 주시면 생각해 보겠습니다." : "그 조건으로는 어렵습니다. 가치 차이가 너무 큽니다."}" (거절)` + `  (오늘 남은 제안 ${NEG_OFFERS_PER_DAY - t.count}회)`);
  renderTradeMarket();
}

// '바로 합의하려면?' — 현재 조건에 무엇을 더 얹으면 상대가 바로 수락하는지 계산 (NFS 선수가 있으면 결과 없음)
function tradeWhatItTakes() {
  const user = getUserTeam(), other = getTeamById(tradeCtx.teamId);
  if (!other) return;
  const mine = tradeCtx.mine.map(id => user.roster.find(p => p.id === id)).filter(Boolean);
  const theirs = tradeCtx.theirs.map(id => other.roster.find(p => p.id === id)).filter(Boolean);
  const nfs = getNfsIds(other);
  if (theirs.some(p => nfs.has(p.id))) { tradeCtx.hints = { nfs: true, list: [] }; renderTradeMarket(); return; }
  const ev = tradeEvaluate(other, mine, theirs);
  const gap = ev.give * 1.05 - ev.get;
  if (gap <= 0) { tradeCtx.hints = { ok: true, list: [] }; renderTradeMarket(); return; }
  const list = [];
  // 1) 현금만으로
  const perEok = 8 * (other.owner && other.owner.spend === "TIGHT" ? 1.5 : 1);
  if (tradeCtx.cash >= 0) {
    const cashNeed = Math.ceil((gap / perEok * 100000000) / TRADE_CASH_STEP) * TRADE_CASH_STEP;
    if (cashNeed <= 3000000000) list.push({ kind: "cash", won: cashNeed, text: `현금 ${formatEokMan(cashNeed)} 추가${getBudgetRoomWon(user) < (tradeCtx.cash || 0) + cashNeed ? " (예산 여유 부족)" : ""}` });
  }
  // 2) 지명권 하나
  const pk = listOwnedPicks(user.id).filter(x => !tradeCtx.picksMine.includes(pickKey(x.year, x.round, x.origId)))
    .map(x => ({ x, v: pickValue(x, other) })).filter(y => y.v >= gap).sort((a, b) => a.v - b.v)[0];
  if (pk) list.push({ kind: "pick", key: pickKey(pk.x.year, pk.x.round, pk.x.origId), text: `${pickLabel(pk.x)} 지명권 추가` });
  // 3) 선수 한 명
  const pl = tradeablePlayers(user).filter(p => !tradeCtx.mine.includes(p.id) && p.tradeTag !== "NFS")
    .map(p => ({ p, v: tradeValue(p, other) })).filter(y => y.v >= gap).sort((a, b) => a.v - b.v)[0];
  if (pl && tradeCtx.mine.length < TRADE_MAX_EACH) list.push({ kind: "player", pid: pl.p.id, text: `${pl.p.name}(${pl.p.pos}, ${pl.p.age}세, 종합 ${getPlayerOvrMetrics(pl.p).current2080}) 추가` });
  tradeCtx.hints = { list, gap: Math.round(gap) };
  renderTradeMarket();
}

function applyTradeHint(i) {
  const h = tradeCtx.hints && tradeCtx.hints.list[i];
  if (!h) return;
  if (h.kind === "cash") tradeCtx.cash = (tradeCtx.cash || 0) + h.won;
  if (h.kind === "pick") tradeCtx.picksMine.push(h.key);
  if (h.kind === "player") tradeCtx.mine.push(h.pid);
  tradeCtx.hints = null;
  renderTradeMarket();
}

function acceptTradeCounter() {
  if (tradeCtx.counter == null) return;
  if (!tradeCtx.mine.includes(tradeCtx.counter)) tradeCtx.mine.push(tradeCtx.counter);
  const user = getUserTeam(), other = getTeamById(tradeCtx.teamId);
  const mine = tradeCtx.mine.map(id => user.roster.find(p => p.id === id)).filter(Boolean);
  const theirs = tradeCtx.theirs.map(id => other.roster.find(p => p.id === id)).filter(Boolean);
  tradeCtx.counter = null;
  if (!isTradeWindowOpen()) { notify("트레이드 마감이 지났습니다."); return; }
  const summary = tradeSummaryText(user, other, mine, theirs);
  executeTrade(user, other, mine, theirs, { cash: tradeCtx.cash || 0, picksA: tradeCtx.picksMine.slice(), picksB: tradeCtx.picksTheirs.slice() });
  notify(`역제안대로 트레이드 성사!\n${summary}`);
}

function tradeSummaryText(user, other, mine, theirs) {
  const give = [...mine.map(p => p.name), ...tradeCtx.picksMine.map(k => pickLabel(parsePickKey(k)) + " 지명권"), ...(tradeCtx.cash > 0 ? [`현금 ${formatWon(tradeCtx.cash)}`] : [])];
  const get = [...theirs.map(p => p.name), ...tradeCtx.picksTheirs.map(k => pickLabel(parsePickKey(k)) + " 지명권"), ...(tradeCtx.cash < 0 ? [`현금 ${formatWon(-tradeCtx.cash)}`] : [])];
  return `받음: ${get.join(", ") || "-"}\n보냄: ${give.join(", ") || "-"}`;
}

function movePlayerByTrade(from, to, p) {
  removePlayerFromTeam(from, p);
  p.loyalty = rand(30, 50);
  if (p.unhappy && p.unhappyWithTeamId !== to.id) p.grudgeTeamId = p.unhappyWithTeamId;
  p.unhappy = false; p.unhappyMeter = 0; p.unhappyWithTeamId = null;
  if (!isHashJersey(p.number)) p.number = pickAvailableNumberForStaffOrPlayer(to, p.number || rand(1, 99), p.id);
  const firstNow = to.roster.filter(x => x.level === "1군").length;
  if (p.level === "1군" && firstNow >= getActiveFirstSquadLimit()) { p.level = "2군"; p.squad = "SECOND"; }
  p.recentPitchLog3d = [];
  ensureCareerLog(p, from);
  addCareerEvent(p, `트레이드 (${from.name}에서 이적)`, to);
  to.roster.push(p);
}

function executeTrade(a, b, fromA, fromB, extra = null) {
  fromA.forEach(p => movePlayerByTrade(a, b, p));
  fromB.forEach(p => movePlayerByTrade(b, a, p));
  const extraTxt = [];
  if (extra) {
    // 현금: a가 b에게 extra.cash (음수면 반대)
    if (extra.cash) {
      a.tradeCashWon = (a.tradeCashWon || 0) + extra.cash;
      b.tradeCashWon = (b.tradeCashWon || 0) - extra.cash;
      extraTxt.push(extra.cash > 0 ? `${b.name.split(" ")[1] || b.name} 현금 ${formatWon(extra.cash)}` : `${a.name.split(" ")[1] || a.name} 현금 ${formatWon(-extra.cash)}`);
    }
    (extra.picksA || []).forEach(k => { const pk = parsePickKey(k); setPickOwner(pk.year, pk.round, pk.origId, b.id); extraTxt.push(`${b.name.split(" ")[1] || b.name} ← ${pickLabel(pk)} 지명권`); });
    (extra.picksB || []).forEach(k => { const pk = parsePickKey(k); setPickOwner(pk.year, pk.round, pk.origId, a.id); extraTxt.push(`${a.name.split(" ")[1] || a.name} ← ${pickLabel(pk)} 지명권`); });
  }
  [a, b].forEach(t => { ensureTeamLineup(t); t.rating = calcTeamRating(t); ensureTeamBoardAndBudget(t); });
  pushLeagueNews("계약", { 팀: `${a.name} ↔ ${b.name}`, 선수: `${fromA.length}:${fromB.length} 트레이드 — ${a.name.split(" ")[1] || a.name} ← ${fromB.map(p => `${p.name}(${p.pos})`).join("·")} / ${b.name.split(" ")[1] || b.name} ← ${fromA.map(p => `${p.name}(${p.pos})`).join("·")}${extraTxt.length ? " · " + extraTxt.join(" · ") : ""}`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  if (a.isUser || b.isUser) {
    const moved = new Set([...fromA, ...fromB].map(p => p.id));
    state.tradeOffers = (state.tradeOffers || []).filter(o => !o.wantIds.some(id => moved.has(id)) && !o.giveIds.some(id => moved.has(id)));
  }
  if (a.isUser || b.isUser) { tradeCtx = { teamId: tradeCtx.teamId, mine: [], theirs: [], cash: 0, picksMine: [], picksTheirs: [] }; saveNow(); renderAll(); }
}

// 매주: AI 구단끼리 가끔 트레이드 (리빌딩 팀 ↔ 우승 노리는 팀이 잘 맞음), 언해피 선수 우선 정리
function aiTradesWeekly() {
  if (!isTradeWindowOpen() || Math.random() > 0.5) return;
  const ai = state.teams.filter(t => !t.isUser);
  const seller = ai[rand(0, ai.length - 1)];
  const buyers = ai.filter(t => t !== seller);
  const winNow = buyers.filter(t => effectiveDirection(t) === "WIN_NOW");
  const buyer = winNow.length && Math.random() < 0.5 ? winNow[rand(0, winNow.length - 1)] : buyers[rand(0, buyers.length - 1)];
  const sDir = effectiveDirection(seller);
  const sellPool = tradeablePlayers(seller).filter(p => p.unhappy || ((seller.owner.goal === "REBUILD" || sDir === "REBUILD") && p.age >= 30) || (sDir === "RETOOL" && p.age >= 33) || Math.random() < 0.1);
  if (!sellPool.length) return;
  const out = sellPool.sort((x, y) => tradeValue(y, buyer) - tradeValue(x, buyer))[0];
  const want = tradeValue(out, seller);
  const back = tradeablePlayers(buyer).map(p => ({ p, v: tradeValue(p, seller) }))
    .filter(x => x.v >= want * 0.9 && x.v <= want * 1.6 && tradeValue(x.p, buyer) <= tradeValue(out, buyer) * 1.05).sort((x, y) => x.v - y.v)[0];
  if (!back) return;
  if (!aiCapFits(buyer, capAddOf([out]), capAddOf([back.p])) || !aiCapFits(seller, capAddOf([back.p]), capAddOf([out]))) return;
  executeTrade(seller, buyer, [out], [back.p]);
}

/* ---------- 내 선수 NFS / OTB 지정 · 다른 팀의 트레이드 제의 ----------
   NFS(Not For Sale): 다른 팀이 절대 요구하지 않음 (역제안·바로 합의 조건에서도 빠짐)
   OTB(On the Trading Block, 트레이드 블록): 시장에 내놓음 → 다른 팀이 매주 제의를 보낼 확률↑
   표시 없는 선수도 가끔 제의가 옴. 제의는 7일 뒤 만료, 동시에 최대 5건 */
const TRADE_OFFER_DAYS = 7;
// 선수 프로필: 트레이드 태그 직접 지정 (가능 / OTB / NFS)
function tradeTagPickerHtml(p, compact = false) {
  const id = typeof p.id === "string" ? `'${p.id}'` : p.id;
  const b = (tag, label) => `<button class="btn-xs ${(p.tradeTag || "") === tag ? "btn-main" : "btn-sub"}" onclick="setTradeTag(${id}, '${tag}')">${label}</button>`;
  return `<div class="tag-pick">${b("", "가능")}${b("OTB", "📢 OTB")}${b("NFS", "🔒 NFS")}</div>${compact ? "" : `<div class="sub-info mt-6">OTB(트레이드 블록): 다른 구단 제의가 자주 와요. NFS(판매 불가): 제의가 오지 않고 트레이드에 넣을 수 없어요.</div>`}`;
}
function setTradeTag(pid, tag) {
  const p = getUserTeam().roster.find(x => x.id === pid);
  if (!p) return;
  p.tradeTag = tag === "OTB" || tag === "NFS" ? tag : null;
  if (p.tradeTag === "NFS" && tradeCtx && Array.isArray(tradeCtx.mine)) tradeCtx.mine = tradeCtx.mine.filter(id => id !== pid);
  saveToStorage();
  renderPlayerDetailPage();
}
function cycleTradeTag(pid, ev) {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  const p = getUserTeam().roster.find(x => x.id === pid);
  if (!p) return;
  p.tradeTag = !p.tradeTag ? "OTB" : p.tradeTag === "OTB" ? "NFS" : null;
  if (p.tradeTag === "NFS") tradeCtx.mine = tradeCtx.mine.filter(id => id !== pid);
  saveToStorage();
  renderTradeMarket();
}

function generateTradeOffersWeekly() {
  if (!isTradeWindowOpen()) return;
  const user = getUserTeam();
  if (!Array.isArray(state.tradeOffers)) state.tradeOffers = [];
  state.tradeOffers = state.tradeOffers.filter(o => o.expiresDay >= calDay() && user.roster.some(p => o.wantIds.includes(p.id)));
  if (state.tradeOffers.length >= 5) return;
  const cands = tradeablePlayers(user).filter(p => p.tradeTag !== "NFS");
  const otb = cands.filter(p => p.tradeTag === "OTB");
  const targets = [];
  otb.forEach(p => { if (Math.random() < 0.45) targets.push(p); });
  if (Math.random() < 0.12 && cands.length) {
    const top = cands.slice().sort((a, b) => tradeValue(b, null) - tradeValue(a, null)).slice(0, 12);
    targets.push(top[rand(0, top.length - 1)]);
  }
  targets.forEach(p => {
    if (state.tradeOffers.length >= 5 || state.tradeOffers.some(o => o.wantIds.includes(p.id))) return;
    const ai = state.teams.filter(t => !t.isUser);
    const from = ai[rand(0, ai.length - 1)];
    const want = tradeValue(p, from) * gmValueBias(getTeamGm(from), p);
    if (want < 20) return;
    const nfs = getNfsIds(from);
    // OTB 선수는 시장에 나와 있어 상대가 조금 싸게 부름(90~105%), 아니면 105~125%를 맞춰서 제의
    const target = want * (p.tradeTag === "OTB" ? 0.9 + Math.random() * 0.15 : 1.05 + Math.random() * 0.2);
    const pool = tradeablePlayers(from).filter(x => !nfs.has(x.id)).map(x => ({ x, v: tradeValue(x, from) }));
    // 1명으로 맞추기 → 안 되면 2명
    let give = pool.filter(y => y.v >= target * 0.85 && y.v <= target * 1.15).sort((a, b) => Math.abs(a.v - target) - Math.abs(b.v - target)).slice(0, 1);
    if (!give.length) {
      const small = pool.filter(y => y.v < target).sort((a, b) => b.v - a.v);
      for (let i = 0; i < small.length && !give.length; i++) {
        const rest = target - small[i].v;
        const j = small.find(y => y !== small[i] && Math.abs(y.v - rest) <= target * 0.15);
        if (j) give = [small[i], j];
      }
    }
    let cash = 0, picks = [];
    let got = give.reduce((a, y) => a + y.v, 0);
    if (!give.length) {
      // 선수로 못 맞추면 지명권 + 현금
      const pk = listOwnedPicks(from.id).map(x => ({ x, v: pickValue(x, from) })).sort((a, b) => b.v - a.v)[0];
      if (pk && pk.v <= target) { picks.push(pickKey(pk.x.year, pk.x.round, pk.x.origId)); got += pk.v; }
    }
    if (got < target) cash = Math.min(2000000000, Math.ceil(((target - got) / 8 * 100000000) / TRADE_CASH_STEP) * TRADE_CASH_STEP);
    if (getBudgetRoomWon(from) < cash) return;
    if (!give.length && !picks.length && !cash) return;
    // interest: 먼저 제의한 구단은 그 선수를 원하므로 협상에서 제의 조건 + 약간(3%)까지는 받아줌
    const offered = got + (cash / 100000000) * 8;
    state.tradeOffers.push({ id: `to_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, fromTeamId: from.id, wantIds: [p.id], giveIds: give.map(y => y.x.id), cash, picks, expiresDay: calDay() + TRADE_OFFER_DAYS, interest: Math.max(1, offered / Math.max(1, want)) * 1.05 * 1.03 * gmTradeStyle(getTeamGm(from)).thr, day: calDay() });
    pushLeagueNews("계약", { 팀: from.name, 선수: `${(getTeamGm(from) || {}).name || ""} 단장, ${user.name}에 ${p.name} 트레이드 제의`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  });
}

function respondTradeOffer(id, accept) {
  const user = getUserTeam();
  const i = (state.tradeOffers || []).findIndex(o => o.id === id);
  if (i < 0) return;
  const o = state.tradeOffers[i];
  state.tradeOffers.splice(i, 1);
  if (!accept) { saveToStorage(); renderTradeMarket(); return; }
  const from = getTeamById(o.fromTeamId);
  const want = o.wantIds.map(pid => user.roster.find(p => p.id === pid)).filter(Boolean);
  const give = o.giveIds.map(pid => from.roster.find(p => p.id === pid)).filter(Boolean);
  if (!isTradeWindowOpen() || want.length !== o.wantIds.length || give.length !== o.giveIds.length) { notify("조건이 바뀌어 이 제의는 더 이상 유효하지 않습니다."); renderTradeMarket(); return; }
  if (reserveCount(user) - want.length + give.length > RESERVE_LIST_LIMIT) { notify(`보류선수가 ${RESERVE_LIST_LIMIT}명을 넘게 됩니다.`); return; }
  executeTrade(from, user, give, want, { cash: o.cash || 0, picksA: o.picks || [], picksB: [] });
  notify(`${from.name}의 제의를 수락했습니다!\n받음: ${[...give.map(p => p.name), ...(o.picks || []).map(k => pickLabel(parsePickKey(k)) + " 지명권"), ...(o.cash ? [`현금 ${formatWon(o.cash)}`] : [])].join(", ")}\n보냄: ${want.map(p => p.name).join(", ")}`);
}

// 트레이드 화면·제의·메일에서 선수 이름을 누르면 바로 선수 정보 페이지로
function tradePlayerLink(team, p, ret = "market") {
  const idx = team ? team.roster.indexOf(p) : -1;
  if (idx < 0) return esc(p.name);
  return `<span class="clickable-name" role="button" tabindex="0" onclick="event.preventDefault();event.stopPropagation();openPlayerDetailPage(${team.id}, ${idx}, '${ret}')">${esc(p.name)}</span>`;
}
function tradeOffersHtml() {
  const user = getUserTeam();
  const list = (state.tradeOffers || []).filter(o => o.expiresDay >= calDay());
  if (!list.length) return "";
  return `<div class="ext-box mb-8"><div class="section-title">📨 받은 트레이드 제의 ${list.length}건</div>
    ${list.map(o => {
      const from = getTeamById(o.fromTeamId);
      const want = o.wantIds.map(pid => user.roster.find(p => p.id === pid)).filter(Boolean);
      const give = o.giveIds.map(pid => from.roster.find(p => p.id === pid)).filter(Boolean);
      const giveTxt = [...give.map(p => { const m = getPlayerOvrMetrics(p); return `${tradePlayerLink(from, p)}(${p.pos}·${p.age}세·종합 ${m.current2080}·${salaryText(p)})`; }), ...(o.picks || []).map(k => esc(pickLabel(parsePickKey(k))) + " 지명권"), ...(o.cash ? [`현금 ${formatEokMan(o.cash)}`] : [])].join(", ");
      return `<div class="fa-row"><div class="fa-main">
        <div><b>${esc(gmLabel(from))}</b> <span class="sub-info">· ${Math.max(0, o.expiresDay - calDay())}일 남음</span></div>
        <div class="sub-info">요청: <b>${want.map(p => `${tradePlayerLink(user, p)}${p.tradeTag === "OTB" ? " [OTB]" : ""}`).join(", ")}</b></div>
        <div class="sub-info">제안: ${giveTxt}</div>
      </div><div class="ext-act"><button class="btn-main" onclick="respondTradeOffer('${o.id}', true)">수락</button><button class="btn-sm" onclick="negotiateTradeOffer('${o.id}')">협상</button><button class="btn-sub" onclick="respondTradeOffer('${o.id}', false)">거절</button></div></div>`;
    }).join("")}</div>`;
}

function renderTradeMarket() {
  const user = getUserTeam();
  const s = getSalaryCapSanctionState(user);
  const other = tradeCtx.teamId != null ? getTeamById(tradeCtx.teamId) : null;
  const open = isTradeWindowOpen();
  const teamOpts = `<option value="">상대 구단 선택</option>` + state.teams.filter(t => !t.isUser).map(t => `<option value="${t.id}" ${other && other.id === t.id ? "selected" : ""}>${esc(t.name)} · ${esc(OWNER_GOALS[t.owner.goal] ? OWNER_GOALS[t.owner.goal].label : "")}</option>`).join("");
  const nfsIds = other ? getNfsIds(other) : new Set();
  const sCtx = other ? scoutCtx(user) : null;
  const row = (p, side, viewer) => {
    const m = getPlayerOvrMetrics(p);
    const on = tradeCtx[side].includes(p.id);
    const nfs = (side === "theirs" && nfsIds.has(p.id)) || (side === "mine" && p.tradeTag === "NFS");
    return `<label class="trade-row ${on ? "is-on" : ""} ${nfs ? "is-nfs" : ""}"><input type="checkbox" ${on ? "checked" : ""} ${nfs ? "disabled" : ""} onchange="toggleTradePick('${side}', '${p.id}')" />
      <span class="trade-name"><b>${tradePlayerLink(side === "mine" ? user : other, p)}</b>${franchiseMarkHtml(p, side === "mine" ? user : other)} ${side === "theirs" && sCtx ? scoutTagHtml(user, p, sCtx) : ""}${nfs ? `<span class="fa-tag is-asia">🔒 NFS</span>` : ""}${p.unhappy ? "😠" : ""}${side === "mine" ? `<button class="tag-btn ${p.tradeTag ? "is-" + p.tradeTag : ""}" onclick="cycleTradeTag(${typeof p.id === "string" ? `'${p.id}'` : p.id}, event)">${p.tradeTag === "NFS" ? "🔒 NFS" : p.tradeTag === "OTB" ? "📢 OTB" : "태그"}</button>` : ""}<span class="sub-info"> ${p.pos} · ${p.age}세 · ${p.level}</span></span>
      <span class="trade-meta">${rosterExportHands(p)} · <span class="stars">${starGlyphs(m.currentStars)}</span> (${m.current2080}) · 잠재 <span class="stars dim">${starGlyphs(m.potentialStars)}</span> (${m.potential2080}) · ${salaryText(p)}${p.contract && p.contract.years > 1 ? ` · ${p.contract.years}년` : ""}</span></label>`;
  };
  const sortP = arr => arr.sort((x, y) => getPlayerOvrMetrics(y).current2080 - getPlayerOvrMetrics(x).current2080);
  let body = "";
  if (other) {
    const mine = tradeCtx.mine.map(id => user.roster.find(p => p.id === id)).filter(Boolean);
    const theirs = tradeCtx.theirs.map(id => other.roster.find(p => p.id === id)).filter(Boolean);
    const anyGive = mine.length || tradeCtx.picksMine.length || tradeCtx.cash > 0, anyGet = theirs.length || tradeCtx.picksTheirs.length || tradeCtx.cash < 0;
    const ev = anyGive && anyGet ? tradeEvaluate(other, mine, theirs) : null;
    const mood = !ev ? "" : ev.capBlock ? `<span class="res-loss">상대가 샐러리캡 상한을 넘게 돼 받기 어려움</span>` : ev.ratio >= 1 ? `<span class="money-pos">수락할 것 같음</span>` : ev.ratio >= 0.75 ? `<span class="highlight">고민 중 (조금 더 필요)</span>` : `<span class="res-loss">거절할 것 같음</span>`;
    const salOut = mine.reduce((a, p) => a + (p.salaryWon || 0), 0), salIn = theirs.reduce((a, p) => a + (p.salaryWon || 0), 0);
    const left = other.tradeTalk && other.tradeTalk.day === calDay() ? NEG_OFFERS_PER_DAY - other.tradeTalk.count : NEG_OFFERS_PER_DAY;
    const counterP = tradeCtx.counter != null ? user.roster.find(p => p.id === tradeCtx.counter) : null;
    body = `
      <div class="trade-summary">
        <div>보냄: <b>${[...mine.map(p => esc(p.name)), ...tradeCtx.picksMine.map(k => esc(pickLabel(parsePickKey(k))) + " 지명권"), ...(tradeCtx.cash > 0 ? [`현금 ${formatWon(tradeCtx.cash)}`] : [])].join(", ") || "-"}</b> <span class="sub-info">(연봉 ${formatWon(salOut)})</span></div>
        <div>받음: <b>${[...theirs.map(p => esc(p.name)), ...tradeCtx.picksTheirs.map(k => esc(pickLabel(parsePickKey(k))) + " 지명권"), ...(tradeCtx.cash < 0 ? [`현금 ${formatWon(-tradeCtx.cash)}`] : [])].join(", ") || "-"}</b> <span class="sub-info">(연봉 ${formatWon(salIn)})</span></div>
        <div class="trade-extra">
          <div class="inc-ctrl"><span class="sub-info inc-lbl">현금</span>
            <button class="btn-sub" onclick="setTradeCash(-1)">−5천만</button>
            <span class="inc-amt">${!tradeCtx.cash ? "없음" : tradeCtx.cash > 0 ? `내가 ${formatEokMan(tradeCtx.cash)} 줌` : `상대가 ${formatEokMan(-tradeCtx.cash)} 줌`}</span>
            <button class="btn-sub" onclick="setTradeCash(1)">+5천만</button></div>
          <div class="trade-picks">
            ${tradeCtx.picksMine.map(k => `<span class="fa-tag">보냄 ${esc(pickLabel(parsePickKey(k)))} <a onclick="removeTradePick('mine','${k}')">✕</a></span>`).join("")}
            ${tradeCtx.picksTheirs.map(k => `<span class="fa-tag is-asia">받음 ${esc(pickLabel(parsePickKey(k)))} <a onclick="removeTradePick('theirs','${k}')">✕</a></span>`).join("")}
          </div>
          <select class="inc-add" aria-label="내 지명권 추가" onchange="addTradePick('mine', this.value)"><option value="">+ 내 지명권 넣기…</option>${listOwnedPicks(user.id).filter(pk => !tradeCtx.picksMine.includes(pickKey(pk.year, pk.round, pk.origId))).map(pk => `<option value="${pickKey(pk.year, pk.round, pk.origId)}">${esc(pickLabel(pk))}</option>`).join("")}</select>
          <select class="inc-add" aria-label="상대 지명권 요구" onchange="addTradePick('theirs', this.value)"><option value="">+ 상대 지명권 받기…</option>${listOwnedPicks(other.id).filter(pk => !tradeCtx.picksTheirs.includes(pickKey(pk.year, pk.round, pk.origId))).map(pk => `<option value="${pickKey(pk.year, pk.round, pk.origId)}">${esc(pickLabel(pk))}</option>`).join("")}</select>
        </div>
        <div class="sub-info">연봉 변화 ${salIn - salOut >= 0 ? "+" : ""}${formatWon(salIn - salOut)}</div>
        <div class="sub-info">상대 반응 예상: ${mood || "양쪽에서 선수·지명권·현금을 넣으세요"} · 오늘 남은 제안 ${left}회 · 상대 구단주 ${esc(OWNER_GOALS[other.owner.goal].label)}/${esc(OWNER_SPEND[other.owner.spend].label)} · 팀 방향 ${TEAM_DIRECTIONS[effectiveDirection(other)].label}</div>
        ${(() => { const gm = getTeamGm(other); if (!gm) return ""; const st = gmTradeStyle(gm); return `<div class="sub-info">상대 단장 <b>${esc(gm.name)}</b> · 협상 스타일 <b>${st.style}</b> · 선수 보는 눈 <b>${st.eye}</b></div>`; })()}
        ${anyGive && anyGet ? tradeAdviceHtml(user, other, mine, theirs) : ""}
        <button class="btn-sub btn-block mt-6" ${ev ? "" : "disabled"} onclick="tradeWhatItTakes()">🔎 바로 합의하려면?</button>
        ${tradeCtx.hints ? `<div class="trade-hints">${tradeCtx.hints.nfs ? `<div class="res-loss">NFS(판매 불가) 선수가 포함돼 있어 어떤 대가로도 합의할 수 없습니다.</div>`
          : tradeCtx.hints.ok ? `<div class="money-pos">지금 조건으로 바로 수락할 것 같습니다.</div>`
          : tradeCtx.hints.list.length ? `<div class="sub-info">아래 중 하나만 더 얹으면 바로 합의됩니다.</div>${tradeCtx.hints.list.map((h, i) => `<div class="trade-hint"><span>${esc(h.text)}</span><button class="btn-sm" onclick="applyTradeHint(${i})">넣기</button></div>`).join("")}`
          : `<div class="res-loss">하나로는 메울 수 없는 차이입니다. 받는 선수를 줄이거나 여러 개를 함께 얹어 보세요.</div>`}</div>` : ""}
        <button class="btn-main btn-block mt-6" ${open && left > 0 ? "" : "disabled"} onclick="proposeTrade()">트레이드 제안</button>
        ${counterP ? `<button class="btn-sub btn-block mt-6" onclick="acceptTradeCounter()">역제안 수락: ${esc(counterP.name)} 추가</button>` : ""}
      </div>
      <details class="trade-list"${tradeListOpen.mine ? " open" : ""} ontoggle="setTradeListOpen('mine', this.open)"><summary>내 선수 (보낼 선수 · 최대 ${TRADE_MAX_EACH}명)</summary>${sortP(tradeablePlayers(user)).map(p => row(p, "mine", other)).join("")}</details>
      <details class="trade-list"${tradeListOpen.theirs ? " open" : ""} ontoggle="setTradeListOpen('theirs', this.open)"><summary>${esc(other.name)} 선수 (받을 선수 · 최대 ${TRADE_MAX_EACH}명)</summary>${sortP(tradeablePlayers(other)).map(p => row(p, "theirs", other)).join("")}</details>`;
  }
  byId("tradeMarketBox").innerHTML = `
    <div class="sub-info mb-8">내 팀 총연봉: <strong>${formatWon(s.payrollWon)}</strong> · ${s.tradeMustReducePayroll ? "<span class='res-loss'>2회 연속 초과 제재: 연봉 감소 트레이드만 가능</span>" : "정상 트레이드 가능"} · ${open ? "트레이드 가능 기간" : "<span class='res-loss'>트레이드 마감 (7월 31일 이후 ~ 시즌 종료)</span>"}</div>
    ${tradeOffersHtml()}
    ${tradeCtx.offerId && other && (state.tradeOffers || []).some(o => o.id === tradeCtx.offerId && o.fromTeamId === other.id) ? `<div class="lv-notice">📨 ${esc(other.name)}이(가) 보낸 제의를 협상 중입니다 · 원하는 선수를 포함하면 조금 더 양보합니다</div>` : ""}
    <div class="sub-info mb-8">내 선수 태그: 📢 OTB(트레이드 블록 · 제의가 자주 옴) ${user.roster.filter(p => p.tradeTag === "OTB").length}명 · 🔒 NFS(판매 불가 · 제의 없음) ${user.roster.filter(p => p.tradeTag === "NFS").length}명 — 상대 구단을 고른 뒤 내 선수 목록의 [태그] 버튼으로 지정</div>
    <select class="trade-team" aria-label="상대 구단" onchange="setTradePartner(this.value)">${teamOpts}</select>
    <div class="sub-info mt-6">외국인·육성·군보류 선수는 제외. 상대는 구단주 목표에 맞춰 선수 가치를 따집니다 (리빌딩은 젊은 선수, KS 우승은 즉시 전력). 언해피 선수는 가치가 15% 깎입니다. 🔒 NFS 선수는 상대 구단이 절대 내주지 않습니다.</div>
    ${body}`;
}

/* ==================== 적자(예산 초과) 페널티 ====================
   1단계 적자 발생: FA·자유계약·육성선수 영입, 트레이드 현금 지급 동결 + 구단주 신뢰 −3/10억(수전노 ×2, 시즌 1회)
   2단계 시즌 종료: 적자 × 1.1(이자 10%)을 다음 시즌 예산에서 차감
   3단계 적자 30억 초과: 구단주 연봉 감축 지시(30일) → 실패 시 신뢰 −15, 2시즌 연속 대규모 적자면 해임 경고(신뢰 −10) */
const DEFICIT_INTEREST = 0.1;
const DEFICIT_ORDER_WON = 3000000000;
const DEFICIT_ORDER_DAYS = 30;
const deficitWon = team => Math.max(0, -getBudgetRoomWon(team));
const isInDeficit = team => getBudgetRoomWon(team) < 0;
function deficitBlockText(team) {
  return `예산 적자 ${formatEokMan(deficitWon(team))} 상태라 영입·현금 지급이 동결됐습니다. 트레이드나 방출로 총연봉을 줄여 주세요.`;
}

function processDeficitDaily() {
  state.teams.forEach(t => {
    if (!t.owner) return;
    const def = deficitWon(t);
    if (def > 0 && t.deficitHitYear !== state.seasonYear) {
      t.deficitHitYear = state.seasonYear;
      const d = -Math.max(3, Math.round(def / 1000000000) * 3) * (t.owner.spend === "TIGHT" ? 2 : 1);
      adjustOwnerTrust(t, Math.max(-30, d));
      pushLeagueNews("계약", { 팀: t.name, 선수: "예산 적자 발생 · 영입 동결", 금액: formatEokMan(def), 출신지역: "", 출신고: "", 출신대: "" });
      if (t.isUser) notify(`💸 예산 적자 ${formatEokMan(def)} 발생!\n영입·트레이드 현금 지급이 동결되고 구단주 신뢰가 ${Math.abs(Math.max(-30, d))} 떨어졌습니다.\n적자는 시즌이 끝나면 이자 10%를 붙여 다음 시즌 예산에서 깎입니다.`);
    }
    if (!t.isUser) return;
    const o = t.deficitOrder;
    if (o) {
      if (def <= 0) {
        t.deficitOrder = null;
        adjustOwnerTrust(t, 3);
        notify("✅ 구단주의 연봉 감축 지시를 이행했습니다. (신뢰 +3)");
      } else if (calDay() > o.dueDay) {
        t.deficitOrder = null;
        t.deficitOrderFails = (t.deficitOrderFails || 0) + 1;
        adjustOwnerTrust(t, -15);
        notify(`❌ 구단주의 연봉 감축 지시를 지키지 못했습니다. (신뢰 −15)\n남은 적자 ${formatEokMan(def)}`);
      }
    } else if (def > DEFICIT_ORDER_WON) {
      t.deficitOrder = { targetWon: def, dueDay: calDay() + DEFICIT_ORDER_DAYS, issuedDay: calDay() };
      notify(`📢 구단주 지시: ${DEFICIT_ORDER_DAYS}일 안에 총연봉을 ${formatEokMan(def)} 이상 줄이세요.\n못 지키면 신뢰 −15. 트레이드·방출로 적자를 0으로 만들면 됩니다.`);
    }
  });
}

// AI 구단(경질 후 남겨진 팀 포함)의 적자 자동 정리: 연봉 대비 가치가 낮은 선수를 예산 여유 있는 팀에 연봉 덤프 트레이드
// (방출은 잔여 연봉을 그대로 내야 해서 적자 해소가 안 됨 → 트레이드만 사용, 필요하면 지명권을 얹어 줌)
function aiDeficitCleanup(team, maxMoves = 3) {
  if (!team || team.isUser || !isTradeWindowOpen()) return 0;
  let moves = 0;
  const nfs = getNfsIds(team);
  while (moves < maxMoves && isInDeficit(team)) {
    const def = deficitWon(team);
    const cands = tradeablePlayers(team).filter(p => !nfs.has(p.id) && (p.salaryWon || 0) >= 100000000)
      .map(p => ({ p, ratio: (p.salaryWon || 0) / Math.max(5, tradeValue(p, team)) }))
      .sort((a, b) => b.ratio - a.ratio);
    let done = false;
    for (const { p } of cands) {
      const buyers = state.teams.filter(t => t !== team && !t.isUser && getBudgetRoomWon(t) >= (p.salaryWon || 0) + 100000000)
        .sort((a, b) => getBudgetRoomWon(b) - getBudgetRoomWon(a));
      for (const b of buyers) {
        const v = tradeValue(p, b);
        const burden = (p.salaryWon || 0) / 100000000 * 3; // 받는 팀이 느끼는 연봉 부담
        let picks = [];
        if (v < burden) {
          const pk = listOwnedPicks(team.id).map(x => ({ x, v: pickValue(x, b) })).filter(y => v + y.v >= burden).sort((a, c) => a.v - c.v)[0];
          if (!pk) continue;
          picks = [pickKey(pk.x.year, pk.x.round, pk.x.origId)];
        }
        executeTrade(team, b, [p], [], { cash: 0, picksA: picks, picksB: [] });
        pushLeagueNews("계약", { 팀: team.name, 선수: `적자 정리 — ${p.name} 연봉 덤프 (남은 적자 ${formatEokMan(Math.max(0, def - (p.salaryWon || 0)))})`, 금액: formatEokMan(p.salaryWon || 0), 출신지역: "", 출신고: "", 출신대: "" });
        moves++; done = true; break;
      }
      if (done) break;
    }
    if (!done) break;
  }
  return moves;
}

function aiDeficitCleanupWeekly() {
  state.teams.forEach(t => { if (!t.isUser && isInDeficit(t)) aiDeficitCleanup(t, 3); });
}

// advanceNextSeasonYear에서 시즌 기록·예산이 초기화되기 전에 호출
function processDeficitAtSeasonEnd() {
  state.teams.forEach(t => {
    const def = deficitWon(t);
    t.deficitCarryWon = def > 0 ? Math.round(def * (1 + DEFICIT_INTEREST)) : 0;
    t.deficitStreak = def > DEFICIT_ORDER_WON ? (t.deficitStreak || 0) + 1 : 0;
    t.deficitHitYear = null;
    if (def > 0) pushLeagueNews("계약", { 팀: t.name, 선수: "적자 이월(이자 10%)", 금액: formatEokMan(t.deficitCarryWon), 출신지역: "", 출신고: "", 출신대: "" });
    if (t.deficitStreak >= 2 && t.owner) {
      adjustOwnerTrust(t, -10);
      if (t.isUser) notify(`🚨 2시즌 연속 대규모 적자입니다. 구단주가 해임을 경고했습니다. (신뢰 −10)`);
    }
  });
}

function deficitStatusHtml(team) {
  const def = deficitWon(team);
  const parts = [];
  if (def > 0) parts.push(`💸 적자 ${formatEokMan(def)} — 영입·현금 지급 동결`);
  if (team.deficitOrder) parts.push(`📢 구단주 지시: 연봉 감축 D-${Math.max(0, team.deficitOrder.dueDay - calDay())}`);
  if (team.deficitCarryWon) parts.push(`전 시즌 적자 이월 차감 ${formatEokMan(team.deficitCarryWon)}`);
  return parts.join(" · ");
}

/* ==================== 오프시즌 달력 + 연봉 협상 ==================== */
// 정규시즌이 끝나고 [플레이 볼!]을 누르면 오프시즌(12월 1일 ~ 1월 31일)이 시작됨. 하루씩 넘기며 FA·연봉 협상 진행
// KBO 규약 제44조: 보류선수와의 계약은 1월 31일까지 총재에게 승인 신청해야 함
//   → 1월 31일까지 계약 못 하면 '미계약 보류선수': 다른 구단과 계약 불가, 계약할 때까지 1군 등록·출전 불가(게임 단순화)
//   제62조: 구단은 미계약 보류선수에게 보류수당을 지급 (게임에선 기존 연봉의 25%를 예산에서 차감하는 것으로 단순화)
const OFFSEASON_DAYS = 62; // 12/1 ~ 1/31
const SALARY_DEADLINE_DAY = 61; // 1월 31일

function offseasonDateLabel(day) {
  const d = new Date(state.seasonYear - 1, 11, 1 + day);
  return `${d.getMonth() + 1}월 ${d.getDate()}일(${WEEKDAY_KO[d.getDay()]})`;
}

function isOffseason() { return !!(state.offseason && state.offseason.active); }

// AI 적정 연봉: 작년 성적(65%) + 선수 가치(능력·나이·잠재력, 35%)를 섞은 뒤 팀 사정(샐러리캡 여유·예산)으로 보정
function calcFairSalary(p, team) {
  const prev = Math.max(MIN_SALARY_WON, p.salaryWon || MIN_SALARY_WON);
  const s = p.lastStats || {};
  let perf = 0, perfText = "";
  if (isPitcherPos(p.pos)) {
    const ip = (s.ipOuts || 0) / 3;
    if (ip >= 15) {
      // 불펜 투수는 시뮬레이션에서 자책점이 따로 안 쌓이므로 능력치로 ERA를 추정
      const era = (s.er || 0) > 0 ? (s.er || 0) * 9 / ip : Math.max(1.8, 4.6 - (getPlayerOvrMetrics(p).current2080 - 50) * 0.06);
      perf = Math.max(-1, Math.min(1, (4.7 - era) / 2)) * Math.min(1, ip / 110) + Math.min(0.45, (s.w || 0) * 0.03 + (s.sv || 0) * 0.02 + (s.hld || 0) * 0.006);
      perfText = `${ip.toFixed(1)}이닝 ERA ${(s.er || 0) > 0 ? "" : "추정 "}${era.toFixed(2)} · ${s.w || 0}승 ${s.sv || 0}세 ${s.hld || 0}홀드`;
    } else { perf = -0.1; perfText = `출전 적음 (${ip.toFixed(1)}이닝)`; }
  } else {
    const ab = s.ab || 0;
    if (ab >= 60) {
      const avg = (s.h || 0) / ab;
      perf = Math.max(-1, Math.min(1, (avg - 0.265) / 0.045)) * Math.min(1, ab / 400) + Math.min(0.6, (s.hr || 0) * 0.02 + (s.rbi || 0) * 0.004 + (s.sb || 0) * 0.006);
      perfText = `타율 ${avg.toFixed(3).replace(/^0/, "")} · ${s.hr || 0}홈런 ${s.rbi || 0}타점 ${s.sb || 0}도루`;
    } else { perf = -0.1; perfText = `출전 적음 (${ab}타수)`; }
  }
  const awP = recentAwardPoints(p, state.seasonYear - 1) ? (p.awards || []).filter(x => parseInt(String(x), 10) === state.seasonYear - 1 || parseInt(String(x), 10) === state.seasonYear).reduce((a, x) => a + (/MVP|골든글러브/.test(x) && !/올스타/.test(x) ? 2 : 1), 0) : 0;
  if (awP) { perf += Math.min(0.3, awP * 0.06); perfText += ` · 수상 가산`; } // 직전 시즌 수상
  perf = Math.max(-1, Math.min(1.4, perf));
  const perfWon = prev * (1 + (perf >= 0 ? perf * 0.75 : perf * 0.25));
  const valueWon = calcInitialSalaryWon(p, p.level === "1군");
  const rules = ensureRulesShape(state.rules);
  const capRoom = (rules.capUpperWon - getCapPayrollWon(team)) / rules.capUpperWon;
  const capAdj = capRoom < 0 ? 0.92 : capRoom < 0.05 ? 0.96 : capRoom > 0.2 ? 1.03 : 1;
  const budgetAdj = getBudgetRoomWon(team) < 0 ? 0.95 : 1;
  let fair = (perfWon * 0.65 + valueWon * 0.35) * capAdj * budgetAdj;
  // 감액 제한(규약: 연봉 1억 이상 40%, 미만 30%까지만 삭감 가능)
  const floor = prev * (prev >= 100000000 ? 0.6 : 0.7);
  fair = Math.max(MIN_SALARY_WON, floor, fair);
  fair = Math.round(fair / 1000000) * 1000000;
  return { fair, prev, perfWon: Math.round(perfWon), valueWon, capAdj, budgetAdj, perfText, floor: Math.round(floor) };
}

function startOffseason() {
  state.offseason = { active: true, day: 0 };
  state.salaryTalks = [];
  state.teams.forEach(t => {
    t.roster.forEach(p => {
      p.unsignedHold = false;
      if (p.isForeign || p.underContract) return;
      if (p.contract && p.contract.signedYear === state.seasonYear) return;
      const f = calcFairSalary(p, t);
      if (!t.isUser) {
        if (!t._prevSal) t._prevSal = new Map(t.roster.map(x => [x.id, x.salaryWon || 0]));
        p.salaryWon = Math.round(f.fair * (0.97 + Math.random() * 0.06) / 1000000) * 1000000;
        p.contract = { years: 1, salary: p.salaryWon, option: null, signedYear: state.seasonYear };
        return;
      }
      // 유별난 선수 약 8%: 요구가 크고 잘 안 물러섬. 나머지는 AI 적정 연봉 근처면 대부분 합의
      const tough = Math.random() < 0.08;
      const ask = Math.round(f.fair * (tough ? 1.25 + Math.random() * 0.15 : 1.03 + Math.random() * 0.09) / 1000000) * 1000000;
      const accept = Math.round(f.fair * (tough ? 1.08 + Math.random() * 0.07 : 0.93 + Math.random() * 0.04) / 1000000) * 1000000;
      state.salaryTalks.push({ pid: p.id, prevWon: f.prev, fair: f.fair, ask, accept, tough, status: "OPEN", log: [] });
    });
    if (t._prevSal) { aiTrimRaisesToCap(t, t._prevSal); delete t._prevSal; }
    t.rating = calcTeamRating(t);
  });
  pushLeagueNews("계약", { 팀: "KBO", 선수: `${state.seasonYear}시즌 연봉 협상 시작 · 마감 1월 31일`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" }, offseasonDateLabel(0));
  startForeignResignTalks();
}

function offseasonDayStep() {
  state.calendarDay = calDay() + 1;
  state.offseason.day += 1;
  if (state.foreignResignYear !== state.seasonYear) startForeignResignTalks(); // 이전 버전 세이브: 오프시즌 도중이면 지금 시작
  processForeignResignDaily();
  if ((state.offseason.day || 0) % 7 === 3) { try { aiReserveRightsWeekly(); } catch (e) { console.warn(e); } }
  processFaMarketDaily();
  processNegotiationWindows();
  processDeficitDaily();
  processFaCompDaily();
  if (state.offseason.day % 7 === 0) aiDeficitCleanupWeekly();
  if (state.offseason.day === ARB_FILE_DAY + 1) processArbitrationFiling();
  if (state.offseason.day === ARB_HEARING_DAY) processArbitrationHearings();
  if (state.offseason.day === SALARY_DEADLINE_DAY - 7) remindSalaryDeadline();
  if (state.offseason.day > SALARY_DEADLINE_DAY) {
    processSalaryDeadline();
    state.offseason.active = false;
  }
}

// 미계약 보류로 2군에 내려갔던 선수는 계약하면 원래 1군 자리로 복귀 (자리가 있을 때)
function restoreHoldLevel(p, team) {
  if (p.holdPrevLevel !== "1군") { delete p.holdPrevLevel; return false; }
  delete p.holdPrevLevel;
  if (p.level !== "2군" || p.injury || p.isDevelopmental) return false;
  if (team.roster.filter(x => x.level === "1군").length >= getActiveFirstSquadLimit()) return false;
  p.level = "1군"; p.squad = "FIRST";
  ensureTeamLineup(team);
  return true;
}
function processSalaryDeadline() {
  const team = getUserTeam();
  const open = (state.salaryTalks || []).filter(x => x.status === "OPEN");
  let holdPay = 0;
  open.forEach(x => {
    const p = team.roster.find(r => r.id === x.pid);
    if (!p) return;
    x.status = "UNSIGNED";
    p.unsignedHold = true;
    bumpUnhappy(p, team, 30, "연봉 미계약");
    if (p.level === "1군") { p.holdPrevLevel = "1군"; p.level = "2군"; p.squad = "SECOND"; }
    holdPay += Math.round(x.prevWon * 0.25);
  });
  if (open.length) {
    team.releasePaidWon = (team.releasePaidWon || 0) + holdPay;
    ensureTeamLineup(team);
    team.rating = calcTeamRating(team);
    ensureTeamBoardAndBudget(team);
    pushLeagueNews("계약", { 팀: team.name, 선수: `미계약 보류선수 ${open.length}명 발생`, 금액: formatWon(holdPay), 출신지역: "", 출신고: "", 출신대: "" }, offseasonDateLabel(SALARY_DEADLINE_DAY));
    notify(`📝 연봉 계약 마감(1월 31일)이 지났습니다.\n계약하지 못한 ${open.length}명은 미계약 보류선수가 되어 2군으로 내려갔습니다.\n\n프런트 → 연봉 협상에서 계약하면 미계약 보류가 풀리고, 원래 1군이던 선수는 1군으로 돌아갑니다.`);
  }
}
// 마감 7일 전 알림 (아직 협상 중인 선수가 있으면)
function remindSalaryDeadline() {
  const open = (state.salaryTalks || []).filter(x => x.status === "OPEN").length;
  if (open) notify(`📝 연봉 계약 마감(1월 31일)까지 7일 남았습니다. 아직 계약하지 않은 선수 ${open}명.\n마감까지 계약하지 못하면 미계약 보류선수가 되어 2군으로 내려가고 1군에 올릴 수 없습니다. (프런트 → 연봉 협상)`);
}

/* ---------- 연봉조정 (KBO 규약 제75조 기준, 신청 마감 1월 10일) ----------
   자격: 3시즌(145일×3) 이상 뛴 비FA 선수. 구단·선수 누구나 신청 가능
   선수 신청: 1월 10일까지 합의 못 한 선수 중 까다로운 선수 약 20%, 그 외 약 1%, 오프시즌당 최대 1건 (실제처럼 드묾)
   조정위원회(1월 20일): 구단 제시액과 선수 요구액 중 하나만 선택. AI 적정 연봉에 가까운 쪽이 이기되 구단에 다소 유리
   조정 전까지는 계속 협상 가능 (합의하면 신청 취하) */
const ARB_FILE_DAY = 40;    // 1월 10일
const ARB_HEARING_DAY = 50; // 1월 20일
const ARB_MIN_SERVICE = 145 * 3;
const isSalActive = x => x.status === "OPEN" || x.status === "UNSIGNED" || x.status === "ARB";
function arbEligible(p) { return !!p && !p.isForeign && (p.serviceDays || 0) >= ARB_MIN_SERVICE; }
function arbFileOpen() { return isOffseason() && state.offseason.day <= ARB_FILE_DAY; }

function arbStart(x, p, team, by) {
  const fair = calcFairSalary(p, team).fair;
  x.status = "ARB";
  x.arb = { by, clubWon: Math.max(calcFairSalary(p, team).floor, x.lastOfferWon || Math.round(fair * 0.96 / 1000000) * 1000000), playerWon: x.ask, hearingDay: ARB_HEARING_DAY };
  x.log.push({ who: by === "CLUB" ? "me" : "them", text: `${by === "CLUB" ? "구단" : "선수"} 측 연봉조정 신청 · 구단 ${formatWon(x.arb.clubWon)} vs 선수 ${formatWon(x.arb.playerWon)} · 조정위원회 ${offseasonDateLabel(ARB_HEARING_DAY)}` });
  pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name}(${p.pos}) 연봉조정 신청 (${by === "CLUB" ? "구단" : "선수"} 신청)`, 금액: `${formatEokMan(x.arb.clubWon)} vs ${formatEokMan(x.arb.playerWon)}`, 출신지역: "", 출신고: "", 출신대: "" });
}

function arbFileByClub(pid) {
  const team = getUserTeam();
  const x = getSalaryTalk(pid);
  const p = team.roster.find(r => r.id === pid);
  if (!x || !p || x.status !== "OPEN") return;
  if (!arbFileOpen()) { notify("연봉조정 신청은 1월 10일까지입니다."); return; }
  if (!arbEligible(p)) { notify("연봉조정은 3시즌 이상 뛴 선수만 신청할 수 있습니다."); return; }
  if (!confirm(`${p.name}의 연봉조정을 신청할까요?\n구단 제시액 ${formatWon(Math.max(calcFairSalary(p, team).floor, x.lastOfferWon || Math.round(calcFairSalary(p, team).fair * 0.96 / 1000000) * 1000000))} vs 선수 요구액 ${formatWon(x.ask)}\n조정위원회(1월 20일)가 둘 중 하나를 고릅니다. 결과와 관계없이 선수 불만이 조금 쌓입니다.`)) return;
  arbStart(x, p, team, "CLUB");
  bumpUnhappy(p, team, 8, "연봉조정");
  saveNow();
  renderAll();
}

// 1월 10일: 선수 측 신청 (유저 팀) + AI 구단 사례 가끔
function processArbitrationFiling() {
  const team = getUserTeam();
  let filed = 0;
  (state.salaryTalks || []).filter(x => x.status === "OPEN").forEach(x => {
    const p = team.roster.find(r => r.id === x.pid);
    if (!arbEligible(p) || p.unhappy || filed >= 1) return; // 선수 측 신청은 오프시즌당 최대 1건
    if (Math.random() < (x.tough ? 0.2 : 0.01)) { arbStart(x, p, team, "PLAYER"); filed++; }
  });
  if (filed) notify(`⚖️ 선수 ${filed}명이 연봉조정을 신청했습니다. 조정위원회는 1월 20일, 그 전에 합의하면 취하됩니다. (프런트 → 연봉 협상)`);
  // AI 구단: 리그 전체 시즌당 평균 0.3건 정도, 대부분 조정 전 합의
  state.teams.filter(t => !t.isUser).forEach(t => {
    if (Math.random() >= 0.03) return;
    const p = t.roster.filter(arbEligible).filter(x => !x.underContract)[rand(0, 20)];
    if (!p) return;
    const settled = Math.random() < 0.6;
    const clubWin = Math.random() < 0.85;
    const club = p.salaryWon, player = Math.round(club * (1.15 + Math.random() * 0.2) / 1000000) * 1000000;
    if (!settled) { p.salaryWon = clubWin ? club : player; if (p.contract) p.contract.salary = p.salaryWon; }
    if (!Array.isArray(state.arbHistory)) state.arbHistory = [];
    state.arbHistory.unshift({ year: state.seasonYear, team: t.name, name: p.name, clubWon: club, playerWon: player, result: settled ? "SETTLED" : clubWin ? "CLUB" : "PLAYER" });
    pushLeagueNews("계약", { 팀: t.name, 선수: `${p.name} 연봉조정 ${settled ? "신청 후 조정 전 합의" : clubWin ? "→ 구단 승" : "→ 선수 승"}`, 금액: `${formatEokMan(club)} vs ${formatEokMan(player)}`, 출신지역: "", 출신고: "", 출신대: "" });
  });
}

// 1월 20일: 조정위원회 판정
function processArbitrationHearings() {
  const team = getUserTeam();
  (state.salaryTalks || []).filter(x => x.status === "ARB").forEach(x => {
    const p = team.roster.find(r => r.id === x.pid);
    if (!p) return;
    const fair = calcFairSalary(p, team).fair;
    const dClub = Math.abs(x.arb.clubWon - fair), dPlayer = Math.abs(x.arb.playerWon - fair);
    // 구단 유리: 선수 쪽이 적정가에 확실히 더 가까워야(×1.4) 선수 승, 약간의 운
    const playerWins = dPlayer * 1.4 * (0.85 + Math.random() * 0.3) < dClub;
    const won = playerWins ? x.arb.playerWon : x.arb.clubWon;
    x.status = "SIGNED";
    x.finalWon = won;
    p.salaryWon = won;
    p.contract = { years: 1, salary: won, option: null, signedYear: state.seasonYear };
    p.unsignedHold = false; restoreHoldLevel(p, team);
    if (!playerWins) bumpUnhappy(p, team, 12, "연봉조정 패소");
    x.log.push({ who: "them", text: `⚖️ 조정위원회 판정: ${playerWins ? "선수" : "구단"} 승 → ${formatWon(won)} (AI 적정 ${formatWon(fair)})` });
    if (!Array.isArray(state.arbHistory)) state.arbHistory = [];
    state.arbHistory.unshift({ year: state.seasonYear, team: team.name, name: p.name, clubWon: x.arb.clubWon, playerWon: x.arb.playerWon, result: playerWins ? "PLAYER" : "CLUB" });
    pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name} 연봉조정 판정 — ${playerWins ? "선수" : "구단"} 승`, 금액: formatEokMan(won), 출신지역: "", 출신고: "", 출신대: "" });
    notify(`⚖️ ${p.name} 연봉조정 판정: ${playerWins ? "선수" : "구단"} 승리 → 연봉 ${formatWon(won)}${playerWins ? "" : "\n(선수 불만이 조금 쌓였습니다)"}`);
  });
  ensureTeamBoardAndBudget(team);
}

function renderArbitrationPanel() {
  const box = byId("arbPostMarketBox");
  if (!box) return;
  const team = getUserTeam();
  const talks = (state.salaryTalks || []).filter(x => x.status === "ARB" || x.arb);
  const hist = (state.arbHistory || []).slice(0, 15);
  const resTxt = { CLUB: "구단 승", PLAYER: "선수 승", SETTLED: "조정 전 합의" };
  box.innerHTML = `
    <div class="fa-status mb-8">
      <div><b>연봉조정</b> · 신청 마감 1월 10일 · 조정위원회 1월 20일${isOffseason() ? ` · 오늘 ${offseasonDateLabel(state.offseason.day)}` : ""}</div>
      <div class="sub-info">3시즌 이상 뛴 비FA 선수가 대상입니다. 구단은 연봉 협상 목록의 [조정 신청] 버튼으로 신청할 수 있고, 합의가 안 된 선수가 먼저 신청하기도 합니다(드묾). 조정위원회는 구단 제시액과 선수 요구액 중 하나만 고르며, AI 적정 연봉에 가까운 쪽이 이기지만 구단에 다소 유리합니다. 판정 전에 합의하면 취하됩니다.</div>
    </div>
    <div class="section-title">이번 오프시즌 우리 팀</div>
    ${talks.length ? talks.map(x => { const p = team.roster.find(r => r.id === x.pid); return `<div class="tx-item"><div><b>${esc(p ? p.name : "(이적)")}</b> · 구단 ${formatWon(x.arb.clubWon)} vs 선수 ${formatWon(x.arb.playerWon)}</div><div class="tx-meta">${x.status === "ARB" ? `조정 대기 (${offseasonDateLabel(x.arb.hearingDay)})` : `결과 ${formatWon(x.finalWon)}`}</div></div>`; }).join("") : `<div class="sub-info mb-8">연봉조정 건이 없습니다.</div>`}
    <div class="section-title mt-6">리그 연봉조정 기록</div>
    ${hist.length ? hist.map(h => `<div class="tx-item"><div>${h.year} · <b>${esc(h.name)}</b> <span class="sub-info">${esc(h.team)}</span> — ${resTxt[h.result]}</div><div class="tx-meta">구단 ${formatEokMan(h.clubWon)} vs 선수 ${formatEokMan(h.playerWon)}</div></div>`).join("") : `<div class="sub-info">아직 기록이 없습니다.</div>`}`;
}

function getSalaryTalk(pid) { return (state.salaryTalks || []).find(x => x.pid === pid); }

let salCtx = null;

function openSalaryTalk(pid) {
  const team = getUserTeam();
  const x = getSalaryTalk(pid);
  const p = team.roster.find(r => r.id === pid);
  if (!x || !p || !isSalActive(x)) return;
  if (p.unhappy) { notify(unhappyRefuseText(p) + " [면담]으로 먼저 달래 보세요."); return; }
  salCtx = { pid, offerWon: roundSalaryFor(p, x.lastCounterWon || calcFairSalary(p, team).fair) };
  renderSalaryTalkModal();
  byId("actionModalBackdrop").style.display = "flex";
}

function salSetOffer(deltaMan) {
  if (!salCtx) return;
  salCtx.offerWon = Math.max(MIN_SALARY_WON, Math.round((salCtx.offerWon + deltaMan * 10000) / 1000000) * 1000000);
  renderSalaryTalkModal();
}

function salUseFair() {
  if (!salCtx) return;
  salCtx.offerWon = calcFairSalary(getUserTeam().roster.find(r => r.id === salCtx.pid), getUserTeam()).fair;
  renderSalaryTalkModal();
}

function salOffersLeft(x) {
  return x.offerDay === calDay() ? Math.max(0, NEG_OFFERS_PER_DAY - (x.offersToday || 0)) : NEG_OFFERS_PER_DAY;
}

function fairBreakdownHtml(p, team) {
  const f = calcFairSalary(p, team);
  const adj = (v, label) => v === 1 ? "" : ` · ${label} ${v > 1 ? "+" : ""}${Math.round((v - 1) * 100)}%`;
  return `<div class="sal-fair">
    <div>AI 적정 연봉 <b>${formatWon(f.fair)}</b> <span class="sub-info">(작년 ${formatWon(f.prev)}, ${f.fair >= f.prev ? "+" : ""}${Math.round((f.fair / f.prev - 1) * 100)}%)</span></div>
    <div class="sub-info">성적: ${esc(f.perfText)} → 성적 기준 ${formatWon(f.perfWon)}</div>
    <div class="sub-info">가치(능력·나이·잠재력) 기준 ${formatWon(f.valueWon)} · 반영 비율 성적 65 : 가치 35</div>
    <div class="sub-info">팀 사정: 샐러리캡 ${formatWon(getCapPayrollWon(team))} / ${formatWon(ensureRulesShape(state.rules).capUpperWon)}${adj(f.capAdj, "캡 보정")}${adj(f.budgetAdj, "예산 보정")}${f.capAdj === 1 && f.budgetAdj === 1 ? " · 보정 없음" : ""}</div>
    <div class="sub-info">감액 제한 하한 ${formatWon(f.floor)}</div>
  </div>`;
}

function renderSalaryTalkModal() {
  const team = getUserTeam();
  const x = getSalaryTalk(salCtx.pid);
  const p = team.roster.find(r => r.id === salCtx.pid);
  const m = getPlayerOvrMetrics(p);
  const left = salOffersLeft(x);
  setText("actionModalTitle", `연봉 협상 · ${p.name}`);
  setHtml("actionModalBody", `
    <div class="neg-card">
      <div><b>${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · 종합 ${m.current2080}</span> ${x.tough ? `<span class="fa-tag is-asia">까다로운 성격</span>` : ""}</div>
      <div>선수 요구 <b>${formatWon(x.ask)}</b></div>
    </div>
    ${playerRecordPanelHtml(p, team, true)}
    ${fairBreakdownHtml(p, team)}
    <div class="neg-row sub-info">오늘 남은 제안 <b>${left}</b> / ${NEG_OFFERS_PER_DAY} · ${x.status === "UNSIGNED" ? "<span class='res-loss'>미계약 보류선수 (계약 전 1군 불가)</span>" : isOffseason() ? `마감 1월 31일까지 D-${Math.max(0, SALARY_DEADLINE_DAY - state.offseason.day)}` : ""}</div>
    <div class="neg-offer">
      <div class="neg-label">연봉 제안</div>
      <div class="neg-amount">${formatWon(salCtx.offerWon)}</div>
      <div class="neg-steps">
        <button class="btn-sub" onclick="salSetOffer(-1000)">-1천만</button>
        <button class="btn-sub" onclick="salSetOffer(-100)">-100만</button>
        <button class="btn-sub" onclick="salSetOffer(100)">+100만</button>
        <button class="btn-sub" onclick="salSetOffer(1000)">+1천만</button>
      </div>
      <button class="btn-sub mt-6" onclick="salUseFair()">AI 적정 연봉으로 맞추기</button>
    </div>
    ${negLogHtml(x.log)}
    <button class="btn-main btn-block mt-6" ${left ? "" : "disabled"} onclick="salSubmit()">${left ? "제안하기" : "오늘 제안 횟수를 다 썼습니다 (플레이 볼! 후 다시)"}</button>
    <button class="btn-danger btn-block mt-6" onclick="salQuit()">협상 포기 (보류권 포기 → 자유계약선수로 풀림)</button>
  `);
}

function salSubmit() {
  if (!salCtx) return;
  const team = getUserTeam();
  const x = getSalaryTalk(salCtx.pid);
  const p = team.roster.find(r => r.id === salCtx.pid);
  if (!salOffersLeft(x)) return;
  if (x.offerDay !== calDay()) { x.offerDay = calDay(); x.offersToday = 0; }
  x.offersToday += 1;
  const offer = salCtx.offerWon;
  x.lastOfferWon = offer;
  x.log.push({ who: "me", text: `제안: ${formatWon(offer)}` });
  const need = Math.round(x.accept * (1 + (x.mood || 0)));
  if (offer >= need || offer >= x.ask) {
    x.status = "SIGNED";
    x.finalWon = offer;
    p.salaryWon = offer;
    p.contract = { years: 1, salary: offer, option: null, signedYear: state.seasonYear };
    const wasHold = p.unsignedHold;
    p.unsignedHold = false;
    const restored = restoreHoldLevel(p, team);
    x.log.push({ who: "them", text: `좋습니다, ${formatWon(offer)}에 사인하겠습니다.${wasHold ? (restored ? " (미계약 보류 해제 · 1군 복귀)" : " (미계약 보류 해제)") : ""}${x.arb ? " (연봉조정 신청 취하)" : ""}` });
    ensureTeamBoardAndBudget(team);
    setHtml("actionModalBody", negLogHtml(x.log));
    salCtx = null;
    saveNow();
    renderAll();
    return;
  }
  const ratio = offer / need;
  let reply;
  if (ratio < 0.75 || offer < calcFairSalary(p, team).floor) {
    x.mood = (x.mood || 0) + 0.03;
    reply = "이건 받아들이기 어려운 금액입니다. 다시 생각해 주세요.";
  } else {
    // 쉬운 난이도: 역제안을 수락선 근처로 바로 제시
    const counter = Math.round(Math.max(need, (need + x.ask) / 2 - (x.ask - need) * 0.3) / 1000000) * 1000000;
    x.lastCounterWon = counter;
    salCtx.offerWon = counter;
    reply = ratio >= 0.95 ? `조금만 더요. ${formatWon(counter)}이면 바로 사인합니다.` : `${formatWon(counter)} 정도면 좋겠습니다.`;
  }
  x.log.push({ who: "them", text: reply });
  saveToStorage();
  renderSalaryTalkModal();
}

// 구단 측 협상 포기 = 보류권 포기. 선수는 자유계약선수 명단으로
function salQuit() {
  if (!salCtx) return;
  const team = getUserTeam();
  const x = getSalaryTalk(salCtx.pid);
  const p = team.roster.find(r => r.id === salCtx.pid);
  x.status = "QUIT";
  x.log.push({ who: "me", text: "구단: 협상을 포기하고 보류권을 풀겠습니다." });
  removePlayerFromTeam(team, p);
  p.unsignedHold = false;
  toFreeAgent(p, x.ask, team.id);
  ensureTeamLineup(team);
  team.rating = calcTeamRating(team);
  pushLeagueNews("계약", { 팀: team.name, 선수: `${p.name}(${p.pos}) 연봉 협상 포기 · 자유계약`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
  setHtml("actionModalBody", negLogHtml(x.log) + `<div class="sub-info mt-6">${esc(p.name)}은(는) 자유계약선수가 되었습니다.</div>`);
  salCtx = null;
  saveNow();
  renderAll();
}

// AI 적정 연봉으로 남은 선수 전원에게 1번씩 제안
function salOfferAllFair() {
  const team = getUserTeam();
  let ok = 0, no = 0;
  (state.salaryTalks || []).filter(isSalActive).forEach(x => {
    const p = team.roster.find(r => r.id === x.pid);
    if (!p || !salOffersLeft(x) || p.unhappy) return;
    salCtx = { pid: x.pid, offerWon: calcFairSalary(p, team).fair };
    salSubmit();
    if (x.status === "SIGNED") ok++; else no++;
  });
  salCtx = null;
  closeActionModal();
  notify(`AI 적정 연봉으로 일괄 제안: ${ok}명 계약, ${no}명 미합의 (미합의 선수는 개별 협상하세요).`);
  renderAll();
}

function renderSalaryTalks() {
  const team = getUserTeam();
  const box = byId("salaryTalkBox");
  if (!box) return;
  const talks = state.salaryTalks || [];
  const stLabel = { OPEN: "협상 중", SIGNED: "계약 완료", UNSIGNED: "미계약 보류", QUIT: "협상 포기", ARB: "⚖️ 연봉조정" };
  const head = isOffseason()
    ? `<div><b>오프시즌 ${offseasonDateLabel(state.offseason.day)}</b> · 연봉 계약 마감 1월 31일 (D-${Math.max(0, SALARY_DEADLINE_DAY - state.offseason.day)})</div>`
    : `<div><b>${state.seasonYear} 시즌 진행 중</b> · 연봉 계약 마감 지남</div>`;
  if (!talks.length) {
    box.innerHTML = `<div class="fa-status">${head}<div class="sub-info">연봉 협상은 정규시즌이 끝난 뒤 오프시즌(12월 1일~1월 31일)에 열립니다. 다년 계약·외국인·새로 영입한 선수는 대상이 아닙니다.</div></div>`;
    return;
  }
  const open = talks.filter(isSalActive);
  const rows = talks.map(x => {
    const p = team.roster.find(r => r.id === x.pid);
    if (!p && x.status !== "QUIT") return "";
    const name = p ? p.name : "(방출)";
    const f = p ? calcFairSalary(p, team) : null;
    const active = isSalActive(x);
    return `<div class="fa-row">
      <div class="fa-main">
        <div><b>${esc(name)}</b> <span class="sub-info">${p ? `${p.pos} · ${p.age}세` : ""}</span> <span class="fa-tag ${x.status === "SIGNED" ? "" : "is-asia"}">${stLabel[x.status]}</span>${x.tough && active ? ` <span class="fa-tag is-asia">까다로움</span>` : ""}</div>
        <div class="sub-info">작년 ${formatWon(x.prevWon)} → ${x.status === "SIGNED" ? `<b>${formatWon(x.finalWon)}</b>` : `AI 적정 <b>${f ? formatWon(f.fair) : "-"}</b> · 요구 ${formatWon(x.ask)}`}${p && active ? ` · 오늘 제안 ${salOffersLeft(x)}회 남음` : ""}</div>
        ${x.status === "ARB" ? `<div class="sub-info">⚖️ 구단 ${formatWon(x.arb.clubWon)} vs 선수 ${formatWon(x.arb.playerWon)} · 조정위 ${offseasonDateLabel(x.arb.hearingDay)} (그 전에 합의하면 취하)</div>` : ""}
      </div>
      ${active && p && p.unhappy ? `<div class="ext-act"><span class="fa-tag is-asia">😠 협상 거부</span><button class="btn-sub" onclick="meetUnhappyPlayer('${p.id}')">면담</button></div>` : active ? `<div class="ext-act"><button class="btn-main" onclick="openSalaryTalk('${x.pid}')">협상</button>${x.status === "OPEN" && arbFileOpen() && arbEligible(p) ? `<button class="btn-sub" onclick="arbFileByClub('${x.pid}')">조정 신청</button>` : ""}</div>` : ""}
    </div>`;
  }).join("");
  box.innerHTML = `
    <div class="fa-status mb-8">${head}
      <div class="sub-info">재계약 대상 ${talks.length}명 · 계약 ${talks.filter(x => x.status === "SIGNED").length}명 · 남은 협상 ${open.length}명. 선수당 하루 3번 제안. AI 적정 연봉 근처면 대부분 합의합니다.</div>
      <div class="sub-info">연봉조정 신청 마감 1월 10일(3시즌 이상 선수) · 조정위원회 1월 20일. 1월 31일까지 계약 못 한 선수는 미계약 보류선수가 되어 계약 전까지 1군에 못 올리고, 보류수당(작년 연봉의 25%)이 예산에서 나갑니다.</div>
    </div>
    <div class="neg-steps mb-8">
      ${open.length ? `<button class="btn-main" onclick="salOfferAllFair()">AI 적정 연봉으로 일괄 제안</button>` : ""}
      ${isOffseason() ? `<button class="btn-sub" onclick="simDays(1)">다음 날로 (플레이 볼!)</button>` : ""}
    </div>
    ${rows}`;
}

/* ---------- 시즌 종료 후 FA 시장 ---------- */
// FA 자격: 다년 FA 계약이 끝난 선수 + 8시즌 이상 뛴 27~35세 국내 선수 일부. 개막 무렵 AI 구단이 명성 순으로 영입 경쟁
function openFaMarketForNewSeason(expiringIds) {
  state.freeAgents = [];
  state.teams.forEach(t => {
    const cands = t.roster.filter(p => !p.isForeign && p.level !== "군보류" && !(p.contract && p.contract.signedYear === state.seasonYear && p.contract.years > 1) &&
      (expiringIds.has(p.id) || ((p.serviceDays || 0) >= 145 * 8 && p.age >= 27 && p.age <= 35 && Math.random() < 0.12)));
    cands.slice(0, 3).forEach(p => {
      const m = getPlayerOvrMetrics(p);
      const grade = m.current2080 >= 60 ? "A" : m.current2080 >= 50 ? "B" : "C";
      const base = Math.max(MIN_SALARY_WON, p.salaryWon || MIN_SALARY_WON);
      const ask = Math.round(base * (grade === "A" ? 1.15 : grade === "B" ? 1.0 : 0.9) / 10000000) * 10000000;
      const askYears = grade === "A" ? (p.age <= 29 ? 6 : p.age <= 32 ? 4 : 3) : grade === "B" ? (p.age <= 31 ? 3 : 2) : 1;
      const askBonusWon = Math.round(ask * askYears * (grade === "A" ? 0.35 : grade === "B" ? 0.2 : 0) / 10000000) * 10000000;
      removePlayerFromTeam(t, p);
      state.freeAgents.push({ player: p, fromTeamId: t.id, grade, prevSalaryWon: base, askWon: ask, askYears, askBonusWon, interest: [], daysOnMarket: 0 });
    });
  });
  // AI 관심 구단: 같은 유형 1군 평균보다 나으면 관심
  state.freeAgents.forEach(f => {
    f.interest = state.teams.filter(t => !t.isUser && t.id !== f.fromTeamId).filter(t => {
      const same = t.roster.filter(x => x.level === "1군" && isPitcherPos(x.pos) === isPitcherPos(f.player.pos));
      const avg = same.length ? same.reduce((a, x) => a + getPlayerOvrMetrics(x).rawCurrentOvr, 0) / same.length : 50;
      const d = effectiveDirection(t), age = f.player.age || 30;
      const pr = d === "WIN_NOW" ? 0.7 : d === "REBUILD" ? (age >= 30 ? 0.15 : 0.45) : d === "RETOOL" ? (age >= 32 ? 0.3 : 0.5) : 0.5;
      return getPlayerOvrMetrics(f.player).rawCurrentOvr >= avg - 2 && Math.random() < pr;
    }).map(t => t.id);
  });
  if (state.freeAgents.length) pushLeagueNews("계약", { 팀: "KBO", 선수: `FA 시장 개장 · ${state.freeAgents.length}명 공시`, 금액: "", 출신지역: "", 출신고: "", 출신대: "" });
}

// 매일: FA 시장 AI 영입 (명성 높은 구단이 이길 확률이 큼)
function processFaMarketDaily() {
  const list = state.freeAgents || [];
  if (!list.length) return;
  for (let i = list.length - 1; i >= 0; i--) {
    const f = list[i];
    if (!f.player) { list.splice(i, 1); continue; }
    f.daysOnMarket = (f.daysOnMarket || 0) + 1;
    const bidders = (f.interest || []).map(id => getTeamById(id)).filter(t => canSignPlayer(t, f.player).ok && !foreignTeamCapBlock(t, f.askWon, f.player) && (f.player.isForeign || aiCapFits(t, f.askWon * 1.1 + (f.askBonusWon || 0) / Math.max(1, f.askYears || 1))));
    const chance = bidders.length ? 0.12 + f.daysOnMarket * 0.02 : (f.daysOnMarket > 20 ? 0.1 : 0);
    if (Math.random() >= chance) continue;
    let to = null;
    if (bidders.length) {
      const weights = bidders.map(t => Math.pow(getTeamPrestige(t).score, 2));
      let r = Math.random() * weights.reduce((a, w) => a + w, 0);
      to = bidders.find((t, k) => (r -= weights[k]) < 0) || bidders[0];
    } else {
      to = getTeamById(f.fromTeamId); // 아무도 안 데려가면 원소속 구단과 재계약
      if (!canSignPlayer(to, f.player).ok || isUnhappyWith(f.player, to.id)) { toFreeAgent(f.player, f.askWon); list.splice(i, 1); continue; }
    }
    const sal = Math.round(f.askWon * prestigePriceFactor(to) * (0.95 + Math.random() * 0.15) / 10000000) * 10000000;
    addPlayerToTeam(to, f.player, sal, f.player.isForeign ? null : (to.id === f.fromTeamId ? `FA 잔류 계약 (${f.askYears}년)` : `FA 계약 (${f.askYears}년)`));
    f.player.contract = { years: f.askYears, salary: sal, bonus: f.askBonusWon || 0, option: null, isFA: f.askYears > 1, signedYear: state.seasonYear };
    if (f.askBonusWon) to.signingBonusWon = (to.signingBonusWon || 0) + f.askBonusWon;
    applyFaCompensation(f, to);
    pushLeagueNews("영입", { 팀: to.name, 선수: `${f.player.name}(${f.player.pos}) FA ${f.askYears}년${to.id === f.fromTeamId ? " 잔류" : ""}`, 금액: `총액 ${formatEokMan((f.askBonusWon || 0) + sal * f.askYears)}`, 출신지역: "", 출신고: "", 출신대: "" });
    list.splice(i, 1);
  }
}

function renderFaMarket() {
  const team = getUserTeam();
  const list = state.freeAgents || [];
  const mCtx = list.length ? scoutCtx(team) : null;
  const rows = list.map((f, i) => {
    if (!f.player) return "";
    const lock = isUnhappyWith(f.player, team.id) ? "😠 원소속 구단과 협상 거부" : negLockText(f);
    const dl = negDeadlineDay(f);
    return freeAgentRowHtml(f.player,
      `FA ${f.grade}등급 · 원소속 ${esc(getTeamById(f.fromTeamId).name)} · 희망 ${f.askBonusWon ? `계약금 ${formatEokMan(f.askBonusWon)} + ` : ""}연봉 ${formatEokMan(f.askWon)} × ${f.askYears}년 · 관심 구단 ${(f.interest || []).length}곳${mCtx ? scoutTagHtml(team, f.player, mCtx) : ""}`,
      lock ? `<span class="sub-info">${lock}</span>` : `<button class="btn-main" onclick="openNegotiation('FA', ${i})">${dl == null ? "협상" : `협상 중 · D-${Math.max(0, dl - calDay())}`}</button>`, `openFaPlayerPage('FA', ${i})`);
  }).join("");
  byId("faMarketBox").innerHTML = `
    ${faCompHtml()}${extensionRequestsHtml()}
    <div class="fa-status mb-8"><div>${prestigeBadgeHtml(team)}</div><div class="sub-info">명성이 높을수록 FA가 덜 받고도 오고, AI 구단과 경쟁할 때도 유리합니다.</div></div>
    ${rows || `<div class="sub-info">현재 FA 시장에 선수가 없습니다. 시즌이 끝나고 다음 시즌으로 넘어가면 FA 시장이 열립니다. 시즌 중에는 [자유계약선수] 탭에서 협상할 수 있습니다.</div>`}`;
}

/* ==================== 육성선수 입단 테스트 ==================== */
// 7일에 한 번. 명성이 높을수록 지원자가 많고, 유망주 비율과 계약 수락률도 높음
const TRYOUT_COOLDOWN_DAYS = 7;
const TRYOUT_BONUS_OPTIONS = [0, 10000000, 30000000, 50000000];

function openTryout() {
  const team = getUserTeam();
  if ((state.tryoutNextDay || 0) > calDay()) { notify(`다음 입단 테스트는 ${state.tryoutNextDay - calDay()}일 뒤에 열 수 있습니다.`); return; }
  const pr = getTeamPrestige(team);
  const count = 3 + Math.floor(pr.score / 20);
  const gemChance = 0.04 + pr.score * 0.0015;
  const used = new Set(state.teams.flatMap(t => t.roster.map(p => p.name)));
  const posList = ["RP", "SP", "C", "2B", "SS", "3B", "CF", "LF", "RF", "1B", "RP", "SP"];
  state.tryout = Array.from({ length: count }, (_, i) => {
    const p = generatePlayer(posList[rand(0, posList.length - 1)], used, 60 + i, team);
    setAgeWithBirth(p, rand(19, 25));
    const gem = Math.random() < gemChance;
    setPlayerOverallTarget(p, gem ? rand(36, 46) : rand(25, 38));
    p.potential = gem ? sampleNormal(72, 6, 60, 92) : sampleNormal(48, 9, 30, 70);
    p.military = p.age >= 24 && Math.random() < 0.4 ? "군필" : "미필";
    p.college = p.age >= 22 && Math.random() < 0.5 ? p.college || "" : "";
    ensurePlayerShape(p, i, null);
    return { player: p, bonusIdx: 0, status: "OPEN", note: gem ? "스카우트: 눈에 띄는 재능" : "" };
  });
  state.tryoutNextDay = calDay() + TRYOUT_COOLDOWN_DAYS;
  saveToStorage();
  renderTryoutPanel();
}

// 수락 확률: 명성↑ 수락↑, 잠재력↑ 까다로움, 계약금↑ 수락↑
function tryoutAcceptChance(team, t) {
  const pr = getTeamPrestige(team).score;
  const potEst = toScale20To80(t.player.potential);
  const bonusBoost = [0, 0.12, 0.25, 0.35][t.bonusIdx] || 0;
  return Math.max(0.05, Math.min(0.97, 0.62 + (pr - 55) * 0.008 - Math.max(0, potEst - 50) * 0.012 + bonusBoost));
}

function setTryoutBonus(i, b) {
  const t = (state.tryout || [])[i];
  if (!t || t.status !== "OPEN") return;
  t.bonusIdx = b;
  renderTryoutPanel();
}

function offerTryoutContract(i) {
  const team = getUserTeam();
  const t = (state.tryout || [])[i];
  if (!t || t.status !== "OPEN") return;
  // 육성선수는 보류선수(68명) 정원에 포함되지 않지만, 최저연봉은 반드시 지급 → 예산 여유가 있어야 영입 가능
  if (isInDeficit(team)) { notify(deficitBlockText(team)); return; }
  const bonus = TRYOUT_BONUS_OPTIONS[t.bonusIdx] || 0;
  const room = getBudgetRoomWon(team);
  if (room < MIN_SALARY_WON + bonus) { notify(`예산 여유가 부족합니다. 육성선수도 최저연봉 ${formatEokMan(MIN_SALARY_WON)}${bonus ? ` + 계약금 ${formatEokMan(bonus)}` : ""}을 지급해야 합니다. (예산 여유 ${formatEokMan(Math.max(0, room))})`); return; }
  if (Math.random() < tryoutAcceptChance(team, t)) {
    t.status = "SIGNED";
    const p = t.player;
    addPlayerToTeam(team, p, MIN_SALARY_WON, "육성선수 계약");
    p.isDevelopmental = true;
    p.level = "2군"; p.squad = "SECOND";
    p.startYear = state.seasonYear;
    team.signingBonusWon = (team.signingBonusWon || 0) + bonus;
    ensureTeamBoardAndBudget(team);
    pushLeagueNews("영입", { 팀: team.name, 선수: `${p.name}(${p.pos}) 육성선수 계약`, 금액: formatWon(MIN_SALARY_WON + bonus), 출신지역: p.birthRegion || "", 출신고: p.highSchool || "", 출신대: p.college || "없음" });
  } else {
    t.status = "REJECTED";
  }
  saveNow();
  renderTryoutPanel();
}

// 육성선수 → 정식 선수 전환: 정규시즌은 5월 1일부터, 오프시즌은 언제든 · 보류선수 68명 정원 안에서
function devConvertBlockReason(team, p) {
  if (!p || !p.isDevelopmental) return "육성선수가 아닙니다.";
  if (p.level === "군보류") return "군보류 선수는 전환할 수 없습니다.";
  if (!isOffseason()) {
    const d = getCurrentSeasonDate();
    if (d.getMonth() < 4) return `육성선수는 5월 1일부터 정식 선수로 전환할 수 있습니다. (오늘 ${d.getMonth() + 1}월 ${d.getDate()}일)`;
  }
  if (reserveCount(team) >= RESERVE_LIST_LIMIT) return `보류선수가 ${RESERVE_LIST_LIMIT}명으로 꽉 찼습니다. 먼저 정리해 주세요.`;
  return "";
}
function doConvertDevelopmental(team, p) {
  p.isDevelopmental = false;
  addCareerEvent(p, "정식 선수 전환 (육성선수에서)", team);
  pushLeagueNews("영입", { 팀: team.name, 선수: `${p.name}(${p.pos}) 육성 → 정식 선수 전환`, 금액: salaryText(p), 출신지역: p.birthRegion || "", 출신고: p.highSchool || "", 출신대: p.college || "없음" });
}
function convertDevelopmental(teamId, pid) {
  const team = getTeamById(Number(teamId));
  const p = team && team.roster.find(x => x.id === pid);
  const why = devConvertBlockReason(team, p);
  if (why) { notify(why); return; }
  if (!confirm(`${p.name}(${p.pos})을(를) 정식 선수로 전환합니다.\n보류선수 ${reserveCount(team)} → ${reserveCount(team) + 1}/${RESERVE_LIST_LIMIT}명 · 1군 등록이 가능해집니다.`)) return;
  doConvertDevelopmental(team, p);
  saveNow();
  renderAll();
  notify(`${p.name} 선수가 정식 선수가 됐습니다. 이제 1군에 등록할 수 있습니다.`);
}
// AI: 5월 이후 주 1회, 쓸 만한 육성선수를 정식 전환
function aiConvertDevelopmentals(t) {
  t.roster.filter(p => p.isDevelopmental && !devConvertBlockReason(t, p) && getPlayerOvrMetrics(p).current2080 >= 40 && Math.random() < 0.3)
    .slice(0, 1).forEach(p => doConvertDevelopmental(t, p));
}

// 자유계약선수를 육성선수로 영입: 최저연봉(+선택 계약금) · 보류 68명 정원 밖 · 예산 여유 필요 · 희망 연봉이 높을수록 거절
function poolDevAcceptChance(f) {
  const ask = f.askWon || MIN_SALARY_WON;
  const age = f.player.age || 25;
  let c = 0.9 - Math.max(0, ask - MIN_SALARY_WON) / 150000000;
  if (age >= 33) c += 0.1;
  return Math.max(0.05, Math.min(0.9, c));
}
function openPoolDevSign(i) {
  const f = (state.freeAgentPool || [])[i];
  if (!f || isForeignPlayer(f.player)) return;
  const team = getUserTeam();
  const p = f.player;
  if (f.devRefusedDay === calDay()) { notify(`${p.name}: 오늘은 이미 육성 계약을 거절했습니다. 내일 다시 제안해 보세요.`); return; }
  const chance = Math.round(poolDevAcceptChance(f) * 100);
  setText("actionModalTitle", `육성선수 계약 제안 · ${p.name}`);
  setHtml("actionModalBody", `<div class="sub-info mb-8">${p.pos} · ${p.age}세 · 희망 연봉 ${formatWon(f.askWon)}</div>
    <div class="sub-info mb-8">육성선수로 계약하면 연봉은 최저연봉 <b>${formatEokMan(MIN_SALARY_WON)}</b>이고, 보류선수 ${RESERVE_LIST_LIMIT}명 정원에 들어가지 않습니다. 2군 전용이며 5월 1일부터 정식 선수로 전환할 수 있습니다.</div>
    <div class="sub-info mb-8">수락 예상 <b>${chance}%</b> (희망 연봉이 높을수록 거절) · 예산 여유 ${formatEokMan(Math.max(0, getBudgetRoomWon(team)))}</div>
    <div style="display:flex;gap:8px;">${TRYOUT_BONUS_OPTIONS.map(b => `<button class="btn-main btn-2line" style="flex:1" onclick="closeActionModal();signPoolAsDev(${i}, ${b})">계약금<br>${b ? formatEokMan(b) : "없음"}</button>`).join("")}</div>`);
  const bd = byId("actionModalBackdrop"); if (bd) bd.style.display = "flex";
}
function signPoolAsDev(i, bonus = 0) {
  const f = (state.freeAgentPool || [])[i];
  if (!f || isForeignPlayer(f.player)) return;
  const team = getUserTeam();
  const p = f.player;
  if (isInDeficit(team)) { notify(deficitBlockText(team)); return; }
  const room = getBudgetRoomWon(team);
  if (room < MIN_SALARY_WON + bonus) { notify(`예산 여유가 부족합니다. 육성선수도 최저연봉 ${formatEokMan(MIN_SALARY_WON)}${bonus ? ` + 계약금 ${formatEokMan(bonus)}` : ""}을 지급해야 합니다. (예산 여유 ${formatEokMan(Math.max(0, room))})`); return; }
  // 계약금 1천만원당 수락률 +8%p
  const chance = Math.min(0.95, poolDevAcceptChance(f) + bonus / 10000000 * 0.08);
  if (Math.random() >= chance) {
    f.devRefusedDay = calDay();
    saveNow(); renderMarketTab();
    notify(`${p.name} 선수가 육성선수 계약을 거절했습니다. (희망 연봉 ${formatWon(f.askWon)})`);
    return;
  }
  state.freeAgentPool.splice(i, 1);
  addPlayerToTeam(team, p, MIN_SALARY_WON, "육성선수 계약 (자유계약선수)");
  p.isDevelopmental = true;
  p.level = "2군"; p.squad = "SECOND";
  team.signingBonusWon = (team.signingBonusWon || 0) + bonus;
  ensureTeamBoardAndBudget(team);
  pushLeagueNews("영입", { 팀: team.name, 선수: `${p.name}(${p.pos}) 육성선수 계약`, 금액: formatWon(MIN_SALARY_WON + bonus), 출신지역: p.birthRegion || "", 출신고: p.highSchool || "", 출신대: p.college || "없음" });
  saveNow();
  renderAll();
  notify(`${p.name} 선수와 육성선수 계약을 맺었습니다. (연봉 ${formatEokMan(MIN_SALARY_WON)}${bonus ? ` · 계약금 ${formatEokMan(bonus)}` : ""})`);
}

function renderTryoutPanel() {
  const team = getUserTeam();
  const box = byId("tryoutBox");
  if (!box) return;
  const list = state.tryout || [];
  const wait = Math.max(0, (state.tryoutNextDay || 0) - calDay());
  const scout = team.scoutRating ?? 60;
  const err = Math.max(1, Math.round((100 - scout) / 8));
  const rows = list.map((t, i) => {
    const p = t.player;
    const m = getPlayerOvrMetrics(p);
    const potShown = Math.max(20, Math.min(80, Math.round((toScale20To80(p.potential) + rand(-err, err) * 5) / 5) * 5));
    const action = t.status === "SIGNED" ? `<span class="money-pos">계약 완료</span>`
      : t.status === "REJECTED" ? `<span class="res-loss">거절</span>`
      : `<div class="tryout-act">
          <select aria-label="계약금" onchange="setTryoutBonus(${i}, Number(this.value))">${TRYOUT_BONUS_OPTIONS.map((b, k) => `<option value="${k}" ${k === t.bonusIdx ? "selected" : ""}>계약금 ${b ? formatWon(b) : "없음"}</option>`).join("")}</select>
          <button class="btn-main" onclick="offerTryoutContract(${i})">계약 제안</button>
          <span class="sub-info">수락 예상 ${Math.round(tryoutAcceptChance(team, t) * 100)}%</span>
        </div>`;
    return `<div class="fa-row tryout-row">
      <div class="fa-main">
        <div><b>${esc(p.name)}</b> <span class="sub-info">${p.pos} · ${p.age}세 · ${esc(p.highSchool || "")}${p.college ? ` · ${esc(p.college)}` : ""}</span></div>
        <div class="sub-info">현재 ${m.current2080} · 잠재력(스카우트 추정) <b>${potShown}</b>${t.note ? ` · <span class="highlight">${t.note}</span>` : ""}</div>
        ${action}
      </div>
    </div>`;
  }).join("");
  box.innerHTML = `
    <div class="fa-status mb-8">
      <div>${prestigeBadgeHtml(team)}</div>
      <div class="sub-info">명성이 높을수록 지원자가 많고(지금 ${3 + Math.floor(getTeamPrestige(team).score / 20)}명), 유망주가 섞일 확률과 계약 수락률이 올라갑니다. 육성선수로 등록되고 연봉(최저연봉) ${formatWon(MIN_SALARY_WON)}, 계약금은 예산에서 차감됩니다.</div>
      <div class="sub-info">육성선수 ${team.roster.filter(p => p.isDevelopmental).length}명 · 연봉 합계 ${formatEokMan(team.roster.filter(p => p.isDevelopmental).reduce((a, p) => a + Math.max(MIN_SALARY_WON, p.salaryWon || 0), 0))} · 예산 여유 <b>${formatEokMan(Math.max(0, getBudgetRoomWon(team)))}</b> (최저연봉을 낼 여유가 없으면 영입 불가)</div>
    </div>
    <button class="btn-main btn-block mb-8" ${wait ? "disabled" : ""} onclick="openTryout()">${wait ? `다음 입단 테스트까지 ${wait}일` : "입단 테스트 열기"}</button>
    ${rows || `<div class="sub-info">입단 테스트를 열면 지원자가 나타납니다.</div>`}`;
}

/* ==================== 직접 지휘: 타석 단위 경기 엔진 ==================== */
// 내 팀 경기만 이 엔진으로 진행. 다른 경기는 기존 빠른 결과 방식 그대로.
// 확률은 KBO 평균(타율 .265 · 볼넷 9% · 삼진 19% · 홈런 2.4% · 팀당 약 4.8점) 근처가 되도록 맞춤.
const LIVE_LOG_PLACEHOLDER = "<!--LIVE_GAME-->";
let live = null;

const LIVE_DIR = ["좌", "중", "우"];
const pickDir = () => LIVE_DIR[rand(0, 2)];
const liveOF = () => ["좌익수", "중견수", "우익수"][rand(0, 2)];
const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function liveBatLine(side, p) {
  if (!side.startIds) side.startIds = new Set((side.order || []).map(x => x.id));
  if (!side.bat.has(p.id)) side.bat.set(p.id, { p, ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, so: 0, sb: 0, r: 0, d2: 0, d3: 0, cs: 0, starter: side.startIds.has(p.id) });
  return side.bat.get(p.id);
}

function liveNewPitcherRec(side, p, isStarter, g) {
  const lead = g ? liveLead(g, side) : 0;
  const rec = { p, isStarter, startFatigue: p.fatigue || 0, outs: 0, pitches: 0, er: 0, k: 0, bb: 0, h: 0, hr: 0, enteredLead: lead, enteredInning: g ? g.inning : 1, declinedAt: -99 };
  side.pitchers.push(rec);
  side.used.add(p.id);
  return rec;
}

function liveMakeSide(team, batters, starter) {
  const order = batters.slice(0, 9);
  // 1군 타자가 9명이 안 되면 2군에서 보충
  if (order.length < 9) {
    team.roster.filter(p => !isPitcherPos(p.pos) && p.level !== "IL" && p.level !== "군보류" && !order.includes(p))
      .sort((a, b) => batterOvr(b) - batterOvr(a)).slice(0, 9 - order.length).forEach(p => order.push(p));
  }
  const side = { team, order, idx: 0, pitchers: [], used: new Set(order.map(p => p.id)), bat: new Map(), line: [], hits: 0, runs: 0 };
  const sp = starter || team.roster.filter(p => isPitcherPos(p.pos) && p.level === "1군").sort((a, b) => pitcherOvr(b) - pitcherOvr(a))[0];
  liveNewPitcherRec(side, sp, true, null);
  order.forEach(p => liveBatLine(side, p));
  return side;
}

function createLiveGame(ctx) {
  livePark = ctx.venue ? parkPresetFor({ city: ctx.venue }) : getParkFactor(ctx.homeTeam);
  const g = {
    ctx,
    away: liveMakeSide(ctx.awayTeam, ctx.awayBatters, ctx.awayStarter),
    home: liveMakeSide(ctx.homeTeam, ctx.homeBatters, ctx.homeStarter),
    inning: 1, top: true, outs: 0, bases: [null, null, null],
    log: [], over: false, mode: "key", win: null, loss: null, halfRuns: 0, started: false, notice: "",
    phase: "pre", opts: { offense: "user", pitching: "user" }, paOn: false, count: { b: 0, s: 0 }, seq: [], lastSeq: [], runnerGoing: false
  };
  g.away.line.push(0);
  liveAssignDefense(g.away, ctx.homeStarter);
  liveAssignDefense(g.home, ctx.awayStarter);
  return g;
}
// 오늘 수비 위치: 라인업 화면의 지정 위치를 따르되, 겹치거나 못 맡는 자리는 수비 능력으로 다시 배치
function liveAssignDefense(side, oppStarter) {
  const team = side.team;
  const split = oppStarter && oppStarter.throws === "L" ? "LHP" : "RHP";
  const slots = (team.lineups && team.lineups[split]) || [];
  const fit = (p, pos) => pos === "DH" ? 30 : p.pos === pos ? 99 : ((p.posRatings || {})[pos] || 0);
  const free = new Set(LINEUP_DEFENSE_SLOTS);
  const def = new Map();
  side.order.forEach(p => {
    const s = slots.find(x => x.playerId === p.id);
    if (s && free.has(s.pos) && fit(p, s.pos) >= 45) { def.set(p.id, s.pos); free.delete(s.pos); }
  });
  // 남은 선수: 주 포지션 → 가장 잘 맡는 빈자리 (포수부터 채움)
  side.order.filter(p => !def.has(p.id)).forEach(p => { if (free.has(p.pos) && p.pos !== "DH") { def.set(p.id, p.pos); free.delete(p.pos); } });
  ["C", "SS", "2B", "CF", "3B", "1B", "LF", "RF", "DH"].forEach(pos => {
    if (!free.has(pos)) return;
    const cand = side.order.filter(p => !def.has(p.id)).sort((a, b) => fit(b, pos) - fit(a, pos))[0];
    if (cand) { def.set(cand.id, pos); free.delete(pos); }
  });
  side.def = def;
}
const liveDefPos = (side, p) => (side.def && side.def.get(p.id)) || p.pos;
const liveSubTag = (side, p) => { const x = (side.subPending || []).find(q => q.pid === p.id); return x ? (x.kind === "PR" ? "대주자" : "대타") : ""; };
const liveDefKo = (side, p) => liveSubTag(side, p) || posKorean({ pos: liveDefPos(side, p) });
// 대타·대주자는 일단 '대타/대주자'로 뛰고, 우리 팀 수비가 시작될 때 수비 위치를 정하거나 다른 선수로 바꿈
function liveAddSubPending(side, old, np, kind) {
  const list = side.subPending || (side.subPending = []);
  const prev = list.find(q => q.pid === old.id);
  const vacated = prev ? prev.vacated : liveDefPos(side, old);
  if (prev) list.splice(list.indexOf(prev), 1);
  side.def.delete(old.id);
  side.def.set(np.id, vacated); // 그대로 두면 빠진 선수 자리를 이어받음
  list.push({ pid: np.id, vacated, kind });
}
// 공수교대로 내 팀 수비가 시작될 때: 직접 지휘면 수비 위치 창을 띄우고, 감독에게 맡겼으면 그대로 이어받음
function liveOnUserDefenseStart(g) {
  const user = liveUserSide(g);
  if (!user.subPending || !user.subPending.length) return;
  if (liveUserControls(g, user, "pitching")) g.subGate = true;
  else { user.subPending.forEach(q => { const p = user.order.find(x => x.id === q.pid); if (p) livePush(g, `수비 위치: ${esc(p.name)} ${posKorean({ pos: liveDefPos(user, p) })}`, "is-sub"); }); user.subPending = []; }
}
function livePosBlocked() {
  if (live && live.subGate) { notify("대타·대주자로 나간 선수의 수비 위치를 먼저 정해 주세요."); renderLiveGame(); return true; }
  return false;
}
function liveSubGateBench(user) {
  return user.team.roster.filter(p => p.level === "1군" && !isPitcherPos(p.pos) && !user.used.has(p.id)).sort((a, c) => batterOvr(c) - batterOvr(a));
}
function liveConfirmPos() {
  const g = live; if (!g || !g.subGate) return;
  const user = liveUserSide(g);
  const pend = new Set((user.subPending || []).map(q => q.pid));
  const plan = user.order.map((p, i) => {
    const who = pend.has(p.id) ? getVal(`liveSubWho${i}`) : "";
    const np = who ? user.team.roster.find(x => String(x.id) === String(who)) : p;
    return { i, old: p, np: np || p, pos: getVal(`liveSubPos${i}`) };
  });
  const pos = plan.map(x => x.pos);
  const miss = LINEUP_DEFENSE_SLOTS.filter(x => !pos.includes(x));
  if (miss.length || new Set(pos).size !== 9) { notify(`수비 위치가 비었거나 겹쳤어요.${miss.length ? `\n비어 있는 위치: ${miss.map(x => posKorean({ pos: x })).join(", ")}` : ""}`); return; }
  const ids = plan.map(x => x.np.id);
  if (new Set(ids).size !== 9) { notify("같은 선수를 두 자리에 넣을 수 없어요."); return; }
  const msgs = [];
  plan.forEach(x => {
    if (x.np !== x.old) {
      user.order[x.i] = x.np; user.def.delete(x.old.id); user.used.add(x.np.id); liveBatLine(user, x.np);
      msgs.push(`대수비: ${esc(x.old.name)} → ${esc(x.np.name)} (${posKorean({ pos: x.pos })})`);
    } else if (pend.has(x.old.id) || user.def.get(x.old.id) !== x.pos) msgs.push(`${esc(x.old.name)} ${posKorean({ pos: x.pos })}`);
    user.def.set(x.np.id, x.pos);
  });
  user.subPending = []; g.subGate = false;
  if (msgs.length) livePush(g, `수비 위치: ${msgs.join(" · ")}`, "is-sub");
  renderLiveGame();
}
function livePosModalHtml(g) {
  if (!g.subGate) return "";
  const user = liveUserSide(g);
  const pend = user.subPending || [];
  const bench = liveSubGateBench(user);
  const rows = user.order.map((p, i) => {
    const q = pend.find(x => x.pid === p.id);
    const cur = liveDefPos(user, p);
    const posSel = `<select id="liveSubPos${i}" aria-label="${i + 1}번 수비 위치">${LINEUP_DEFENSE_SLOTS.map(x => `<option value="${x}" ${x === cur ? "selected" : ""}>${posKorean({ pos: x })}</option>`).join("")}</select>`;
    const who = q ? `<select id="liveSubWho${i}" aria-label="${i + 1}번 선수"><option value="">${esc(p.name)} (${q.kind === "PR" ? "대주자" : "대타"} 그대로)</option>${bench.map(b => `<option value="${esc(String(b.id))}">교체 → ${esc(b.name)} (${b.pos})</option>`).join("")}</select>` : `<b>${esc(p.name)}</b>`;
    return `<div class="lv-pos-row ${q ? "is-pend" : ""}"><span>${i + 1}</span>${who}${posSel}</div>`;
  }).join("");
  return `<div class="lv-pos-modal"><div class="lv-pos-box lv-sub-gate">
    <div class="lv-pos-title">공수교대 · 수비 위치를 정해 주세요</div>
    <div class="sub-info">대타·대주자로 나간 선수는 이 자리에서 수비 위치를 정하거나 벤치 선수로 바꿀 수 있어요. 다른 야수의 위치도 함께 바꿀 수 있어요.</div>
    ${rows}
    <button class="btn-main" onclick="liveConfirmPos()">확인</button>
  </div></div>`;
}

const liveBatSide = g => (g.top ? g.away : g.home);
const liveFieldSide = g => (g.top ? g.home : g.away);
const liveOther = (g, side) => (side === g.away ? g.home : g.away);
const liveLead = (g, side) => side.runs - liveOther(g, side).runs;
const liveCurRec = side => side.pitchers[side.pitchers.length - 1];
const liveCurBatter = g => { const s = liveBatSide(g); return s.order[s.idx % 9]; };
const liveUserSide = g => (g.home.team.isUser ? g.home : g.away);

function livePitchLimit(rec) {
  const p = rec.p;
  const recent = (p.recentPitchLog3d || []).filter(x => x.day >= state.gamesPlayed - 2).reduce((a, x) => a + x.pitches, 0);
  const base = rec.isStarter ? 58 + (p.stamina || 55) * 0.6 : 16 + (p.stamina || 55) * 0.32;
  const tired = Math.max(0, (rec.startFatigue ?? (p.fatigue || 0)) - 20) * (rec.isStarter ? 0.5 : 0.2); // 경기 전 체력이 낮으면 일찍 지침
  return Math.round(Math.max(rec.isStarter ? 50 : 10, base - recent * 0.35 - tired));
}

// 좌우 상성 + 투구폼: 언더핸드(우언/좌언)는 같은 손 타자에 강하고 반대 손 타자에 약함, 땅볼 유도로 피홈런 감소
function platoonMods(b, p) {
  const batSide = b.bats === "S" ? (p.throws === "L" ? "R" : "L") : (b.bats || "R");
  const same = batSide === (p.throws || "R");
  const under = p.armSlot === "UNDER";
  if (under) return same ? { k: 1.12, hr: 0.68, bb: 0.95, babip: -0.012 } : { k: 0.92, hr: 1.0, bb: 1.12, babip: 0.01 };
  return same ? { k: 1.05, hr: 0.94, bb: 0.97, babip: -0.004 } : { k: 0.97, hr: 1.04, bb: 1.02, babip: 0.003 };
}
// 타석 결과 확률
let livePark = { r: 100, hr: 100 }; // 진행 중인 직접 지휘 경기의 홈 구장 파크팩터
function liveOutcomeProbs(b0, rec) {
  const p = rec.p;
  // 체력: 지친 타자는 컨택·파워·선구·삼진회피 감소, 지친 투수는 경기 시작부터 구위·제구 감소
  const bt = tiredPen(b0);
  const b = bt ? { ...b0, contact: (b0.contact || 55) - bt, power: (b0.power || 55) - bt, eye: (b0.eye || 55) - bt, avoidK: (b0.avoidK || 55) - bt, gap: (b0.gap || 55) - bt } : b0;
  const pkHr = livePark.hr / 100, pkHit = 1 + (livePark.r - 100) / 100 * 0.6;
  // 교체 권유를 무시하고 계속 던지면: 압도 중이면 아주 조금씩, 아니면 빠르게 무너짐
  const over = rec.overAt != null ? Math.max(0, rec.pitches - rec.overAt) * (rec.overDom ? 0.06 : 0.7) : 0;
  const pen = Math.max(0, rec.pitches - livePitchLimit(rec)) * 0.6 + over + tiredPen(p, rec.startFatigue ?? p.fatigue);
  const st = p.stuff - pen, mv = p.movement - pen, ct = p.control - pen * 1.2;
  const pm = platoonMods(b, p);
  const bb = clampNum(0.079 * pm.bb * Math.exp((b.eye - 55) / 45 - (ct - 55) / 40), 0.03, 0.2);
  const k = clampNum(0.168 * pm.k * Math.exp((st - 55) / 38 - (b.avoidK - 55) / 38), 0.06, 0.38);
  const hr = clampNum(0.020 * pm.hr * pkHr * Math.exp((b.power - 55) / 22 - (mv - 55) / 40), 0.004, 0.1);
  const hbp = 0.012;
  const bip = Math.max(0.2, 1 - bb - k - hr - hbp);
  const babip = clampNum((0.315 + pm.babip + (b.contact - 55) * 0.0022 - (mv - 55) * 0.0015 + (b.speed - 55) * 0.0004) * pkHit, 0.22, 0.4);
  const hits = bip * babip;
  const dShare = clampNum(0.2 + (b.gap - 55) * 0.003, 0.1, 0.35);
  const tShare = clampNum(0.02 + (b.speed - 55) * 0.0008, 0.003, 0.05);
  return { bb, k, hr, hbp, single: hits * (1 - dShare - tShare), double: hits * dShare, triple: hits * tShare, out: bip - hits };
}

function liveRollOutcome(b, rec) {
  const pr = liveOutcomeProbs(b, rec);
  let r = Math.random();
  for (const key of ["bb", "k", "hr", "hbp", "single", "double", "triple"]) {
    if ((r -= pr[key]) < 0) return key;
  }
  return "out";
}

const LIVE_PITCHES = { k: [4, 6], bb: [5, 7], hbp: [1, 4], hr: [1, 5], single: [1, 5], double: [1, 5], triple: [1, 5], out: [1, 5] };

function livePush(g, text, cls = "") {
  g.log.unshift({ text: `${g.inning}회${g.top ? "초" : "말"} ${text}`, cls });
  if (g.log.length > 60) g.log.length = 60;
}

function liveBaseText(g) {
  const on = g.bases.map((r, i) => (r ? i + 1 : 0)).filter(Boolean);
  return on.length === 0 ? "주자 없음" : on.length === 3 ? "만루" : `${on.join(",")}루`;
}

// 득점 처리: runner = { p, resp(투수 기록) }
function liveScore(g, runner, batterLine, rbi = true) {
  const bat = liveBatSide(g);
  bat.runs += 1;
  bat.line[bat.line.length - 1] += 1;
  g.halfRuns += 1;
  liveBatLine(bat, runner.p).r += 1;
  if (runner.resp) runner.resp.er += 1;
  if (rbi && batterLine) batterLine.rbi += 1;
  // 승리·패전 투수 후보: 리드를 새로 잡는 순간
  const lead = liveLead(g, bat);
  if (lead === 1) {
    g.win = { side: bat, rec: liveCurRec(bat) };
    g.loss = { side: liveFieldSide(g), rec: runner.resp || liveCurRec(liveFieldSide(g)) };
  }
}

function liveAdvanceForce(g, runnerObj, batterLine) {
  // 볼넷·몸에 맞는 공: 밀어내기
  const [b1, b2, b3] = g.bases;
  if (!b1) g.bases = [runnerObj, b2, b3];
  else if (!b2) g.bases = [runnerObj, b1, b3];
  else if (!b3) g.bases = [runnerObj, b1, b2];
  else { liveScore(g, b3, batterLine); g.bases = [runnerObj, b1, b2]; }
}

function liveRunnerSpeedBonus(r) { return ((r.p.speed || 55) - 55) * 0.01; }

function liveResolvePA(g, outcome) {
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const b = liveCurBatter(g);
  const rec = liveCurRec(fld);
  const line = liveBatLine(bat, b);
  const me = { p: b, resp: rec };
  const [b1, b2, b3] = g.bases;
  rec.bf = (rec.bf || 0) + 1; // 투구 수는 livePitch에서 공마다 더함
  const name = esc(b.name);
  let txt = "";

  switch (outcome) {
    case "k":
      line.ab += 1; line.so += 1; rec.k += 1; g.outs += 1; rec.outs += 1;
      txt = `${name}: 삼진`;
      break;
    case "bb":
    case "hbp":
    case "ibb":
      line.bb += 1; rec.bb += 1;
      liveAdvanceForce(g, me, line);
      txt = `${name}: ${outcome === "hbp" ? "몸에 맞는 공" : outcome === "ibb" ? "고의4구" : "볼넷"}`;
      break;
    case "hr": {
      line.ab += 1; line.h += 1; line.hr += 1; rec.h += 1; rec.hr += 1; bat.hits += 1;
      const runners = [b3, b2, b1].filter(Boolean);
      runners.forEach(r => liveScore(g, r, line));
      liveScore(g, me, line);
      g.bases = [null, null, null];
      txt = `${name}: ${pickDir()}월 ${runners.length === 3 ? "만루 홈런" : runners.length ? `${runners.length + 1}점 홈런` : "솔로 홈런"}!`;
      break;
    }
    case "triple":
      line.ab += 1; line.h += 1; line.d3 += 1; rec.h += 1; bat.hits += 1;
      [b3, b2, b1].filter(Boolean).forEach(r => liveScore(g, r, line));
      g.bases = [null, null, me];
      txt = `${name}: ${["좌중간", "우중간"][rand(0, 1)]} 3루타`;
      break;
    case "double": {
      line.ab += 1; line.h += 1; line.d2 += 1; rec.h += 1; bat.hits += 1;
      if (b3) liveScore(g, b3, line);
      if (b2) liveScore(g, b2, line);
      let third = null;
      if (b1) {
        if (Math.random() < 0.4 + (g.outs === 2 ? 0.15 : 0) + liveRunnerSpeedBonus(b1)) liveScore(g, b1, line);
        else third = b1;
      }
      g.bases = [null, me, third];
      txt = `${name}: ${["좌익선상", "좌중간", "우중간", "우익선상"][rand(0, 3)]} 2루타`;
      break;
    }
    case "single": {
      line.ab += 1; line.h += 1; rec.h += 1; bat.hits += 1;
      if (b3) liveScore(g, b3, line);
      let third = null, second = null;
      if (b2) {
        if (Math.random() < 0.6 + (g.outs === 2 ? 0.15 : 0) + liveRunnerSpeedBonus(b2)) liveScore(g, b2, line);
        else third = b2;
      }
      if (b1) {
        if (!third && Math.random() < (g.runnerGoing ? 0.75 : 0.25) + liveRunnerSpeedBonus(b1)) third = b1;
        else second = b1;
      }
      g.bases = [me, second, third];
      txt = `${name}: ${pickDir()}전 안타`;
      break;
    }
    default: { // 인플레이 아웃
      line.ab += 1;
      const r = Math.random();
      const type = r < 0.45 ? "ground" : r < 0.85 ? "fly" : "line";
      if (type === "ground" && b1 && g.outs < 2 && !g.runnerGoing && Math.random() < 0.24 - ((b.speed || 55) - 55) * 0.003) {
        g.outs += 2; rec.outs += 2;
        g.bases[0] = null;
        if (g.outs < 3) {
          if (b3) { liveScore(g, b3, null, false); g.bases[2] = null; }
          if (b2) { g.bases[2] = b2; g.bases[1] = null; }
        }
        txt = `${name}: 병살타`;
      } else {
        g.outs += 1; rec.outs += 1;
        if (type === "fly") {
          txt = `${name}: ${liveOF()} 뜬공`;
          if (g.outs < 3 && b3 && Math.random() < 0.55 + liveRunnerSpeedBonus(b3)) {
            liveScore(g, b3, line); g.bases[2] = null; txt = `${name}: ${liveOF()} 희생플라이`;
            line.ab -= 1;
          }
          if (g.outs < 3 && b2 && !g.bases[2] && Math.random() < 0.3) { g.bases[2] = b2; g.bases[1] = null; }
        } else if (type === "ground") {
          txt = `${name}: ${["유격수", "2루수", "3루수", "1루수", "투수"][rand(0, 4)]} 땅볼`;
          if (g.outs < 3) {
            const nb = [null, g.bases[1], g.bases[2]];
            if (b3 && Math.random() < 0.45) { liveScore(g, b3, line); nb[2] = null; }
            if (b2 && !nb[2]) { nb[2] = b2; nb[1] = null; }
            if (b1) nb[1] = nb[1] || b1;
            g.bases = nb;
          }
        } else {
          txt = `${name}: ${["유격수", "2루수", "3루수", "1루수", "좌익수", "중견수", "우익수"][rand(0, 6)]} 직선타`;
        }
      }
    }
  }
  const hl = ["hr", "triple", "double"].includes(outcome) ? "is-big" : "";
  livePush(g, txt + (g.outs < 3 ? ` · ${g.outs}사 ${liveBaseText(g)}` : " · 공수교대"), hl);
  bat.idx = (bat.idx + 1) % 9;
}

// 번트
function liveBunt(g) {
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const b = liveCurBatter(g), rec = liveCurRec(fld), line = liveBatLine(bat, b);
  const [b1, b2, b3] = g.bases;
  const r = Math.random();
  const ok = 0.72 + ((b.contact || 55) - 55) * 0.004;
  if (r < 0.06) {
    line.ab += 1; line.h += 1; rec.h += 1; bat.hits += 1;
    g.bases = [{ p: b, resp: rec }, b1, b2 || b3];
    if (b2 && b3) liveScore(g, b3, line);
    livePush(g, `${esc(b.name)}: 번트 안타! · ${g.outs}사 ${liveBaseText(g)}`, "is-big");
  } else if (r < ok) {
    g.outs += 1; rec.outs += 1;
    g.bases = [null, b1, b2 || b3];
    livePush(g, `${esc(b.name)}: 희생번트 성공 · ${g.outs}사 ${liveBaseText(g)}`);
  } else if (r < ok + (1 - ok) / 2) {
    line.ab += 1; g.outs += 1; rec.outs += 1;
    // 선행 주자 아웃, 타자는 1루
    if (b2) g.bases = [{ p: b, resp: rec }, b1 ? b1 : null, b3];
    else g.bases = [{ p: b, resp: rec }, null, b3];
    livePush(g, `${esc(b.name)}: 번트 실패, 선행 주자 아웃 · ${g.outs}사 ${liveBaseText(g)}`, "is-bad");
  } else {
    line.ab += 1; g.outs += 1; rec.outs += 1;
    livePush(g, `${esc(b.name)}: 번트 뜬공 아웃 · ${g.outs}사 ${liveBaseText(g)}`, "is-bad");
  }
  bat.idx = (bat.idx + 1) % 9;
}

// 도루 (타석 전 이벤트)
/* ---------- 마운드 방문 ---------- */
// 같은 투수에게 한 이닝 한 번. 코치가 상태를 보고 '교체 필요' / '계속 던지기'를 알려줌
function liveCanVisit(g) {
  const user = liveUserSide(g);
  if (liveFieldSide(g) !== user || (g.visit && !g.visit.decided)) return false;
  const rec = liveCurRec(user);
  return rec.visitKey !== `${g.inning}${g.top ? "T" : "B"}`;
}
function liveIsDominating(g, rec) {
  const ip = rec.outs / 3;
  return rec.er === 0 && rec.outs >= 9 && (rec.h + rec.bb) <= Math.max(2, ip * 0.9);
}
function liveMoundVisit(g) {
  const user = liveUserSide(g);
  const rec = liveCurRec(user);
  rec.visitKey = `${g.inning}${g.top ? "T" : "B"}`;
  const limit = livePitchLimit(rec);
  const fatigue = rec.pitches / Math.max(1, limit);
  const dom = liveIsDominating(g, rec);
  const why = liveShouldPull(g, user, false);
  const shaky = g.halfRuns >= 2 || (g.bases.filter(Boolean).length >= 2 && fatigue > 0.7) || !!rec.overAt;
  const pull = !!why || fatigue >= 0.92 || shaky;
  const pct = Math.round(fatigue * 100);
  const reason = why || (fatigue >= 0.92 ? "투구 수 한계에 가까움" : shaky ? "제구가 흔들리고 주자가 쌓임" : "");
  g.visit = { recId: rec.p.id, verdict: pull ? "pull" : "keep", dom, decided: false,
    text: pull
      ? `투수코치: "${reason}. 공 끝이 무뎌졌습니다. 교체가 필요해 보입니다."${dom ? " (다만 오늘 경기를 압도하고 있음)" : ""}`
      : `투수코치: "아직 힘이 남아 있습니다. 본인도 계속 던지겠다고 합니다."`,
    stat: `투구 ${rec.pitches}구 (한계 약 ${limit}구 · ${pct}%) · 오늘 ${ipText(rec.outs)}이닝 ${rec.h}피안타 ${rec.bb}볼넷 ${rec.er}실점` };
  livePush(g, `${esc(user.team.name)} 마운드 방문 · ${g.visit.verdict === "pull" ? "교체 필요" : "계속 던지기"}`, "is-sub");
}
function liveVisitPanelHtml(g) {
  const v = g.visit;
  if (!v || v.decided) return "";
  const pull = v.verdict === "pull";
  return `<div class="lv-visit ${pull ? "is-pull" : "is-keep"}">
    <div class="lv-visit-head">마운드 방문 · <b>${pull ? "교체 필요" : "계속 던지기"}</b></div>
    <div>${esc(v.text)}</div>
    <div class="sub-info">${esc(v.stat)}</div>
    <div class="sub-info">${pull
      ? (v.dom ? "계속 던지면 출루 허용이 아주 조금씩 늘어납니다." : "계속 던지면 출루·실점 확률이 빠르게 올라갑니다.")
      : "지금 바꾸면 선수 기분이 상합니다 (쌓이면 언해피)."}</div>
    <div class="lv-ctls mt-6">
      <button class="lv-ctl ${pull ? "is-main" : ""}" onclick="liveTactic('VISIT_PULL')">교체</button>
      <button class="lv-ctl ${pull ? "" : "is-main"}" onclick="liveTactic('VISIT_KEEP')">계속 던지기</button>
    </div>
  </div>`;
}

// 견제: 홈에 가장 가까운 주자에게 자동으로. 견제사 · 세이프 · 송구 실책(주자 전원 한 베이스 진루)
function livePickoff(g) {
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const rec = liveCurRec(fld);
  const from = g.bases[2] ? 2 : g.bases[1] ? 1 : g.bases[0] ? 0 : -1;
  if (from < 0) return false;
  const runner = g.bases[from];
  const hold = rec.p.hold || 55, spd = runner.p.steal || runner.p.speed || 55;
  runner.held = (runner.held || 0) + 1; // 견제를 받을수록 리드 폭이 줄어 도루 성공률↓
  const baseLbl = `${from + 1}루`;
  const errChance = clampNum(0.03 + (55 - hold) * 0.0006 + (from === 2 ? 0.01 : 0), 0.01, 0.06);
  const outChance = clampNum((from === 0 ? 0.025 : from === 1 ? 0.018 : 0.01) + (hold - 55) * 0.0012 + (spd - 55) * 0.0006, 0.005, 0.08);
  const r = Math.random();
  if (r < errChance) {
    const [b1, b2, b3] = g.bases;
    if (b3) liveScore(g, { ...b3, resp: null }, null, false); // 실책 득점은 비자책
    g.bases = [null, b1, b2];
    livePush(g, `${esc(rec.p.name)}: ${baseLbl} 견제 송구 실책! 주자 한 베이스씩 진루${b3 ? ` · ${esc(b3.p.name)} 득점` : ""} · ${g.outs}사 ${liveBaseText(g)}`, "is-bad");
  } else if (r < errChance + outChance) {
    g.bases[from] = null; g.outs += 1; rec.outs += 1;
    livePush(g, `${esc(rec.p.name)}: ${baseLbl} 견제사! ${esc(runner.p.name)} 아웃 · ${g.outs}사 ${liveBaseText(g)}`, "is-big");
  } else {
    livePush(g, `${esc(rec.p.name)}: ${baseLbl} 견제 · ${esc(runner.p.name)} 세이프`, "is-sub");
  }
  return true;
}
function liveSteal(g, base, noPitch = false) {
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const rec = liveCurRec(fld);
  const from = base - 1;
  const runner = g.bases[from];
  if (!runner || g.bases[base]) return false;
  const chance = clampNum(0.6 + ((runner.p.steal || 55) - 55) * 0.012 - ((rec.p.hold || 55) - 55) * 0.006 - (base === 2 ? 0.08 : 0) - Math.min(2, runner.held || 0) * 0.03, 0.25, 0.93);
  if (!noPitch) rec.pitches += 1;
  if (Math.random() < chance) {
    g.bases[base] = runner; g.bases[from] = null;
    liveBatLine(bat, runner.p).sb += 1;
    livePush(g, `${esc(runner.p.name)}: ${base + 1}루 도루 성공 · ${g.outs}사 ${liveBaseText(g)}`, "is-big");
  } else {
    g.bases[from] = null; g.outs += 1; rec.outs += 1;
    liveBatLine(bat, runner.p).cs += 1;
    livePush(g, `${esc(runner.p.name)}: ${base + 1}루 도루 실패 · ${g.outs}사 ${liveBaseText(g)}`, "is-bad");
  }
  return true;
}

// 불펜 후보
function liveBullpen(g, side) {
  const rot = new Set((side.team.rotation || []).slice(0, Math.max(1, side.team.rotationSize || 5)));
  return side.team.roster
    .filter(p => p.level === "1군" && isPitcherPos(p.pos) && !side.used.has(p.id) && !isHurt(p))
    .map(p => {
      const recent = (p.recentPitchLog3d || []).filter(x => x.day >= state.gamesPlayed - 2);
      const yest = recent.some(x => x.day === state.gamesPlayed - 1);
      return { p, recentPitches: recent.reduce((a, x) => a + x.pitches, 0), yest, inRotation: rot.has(p.id) };
    });
}

function liveAiPickReliever(g, side) {
  const lead = liveLead(g, side);
  const pen = liveBullpen(g, side).filter(x => !x.inRotation);
  if (!pen.length) return null;
  const byId = id => pen.find(x => x.p.id === id);
  const fit = id => { const x = byId(id); return x && staminaOf(x.p) >= 40 ? x : null; };
  if (g.inning >= 9 && lead >= 1 && lead <= 3 && fit(side.team.closerId)) return fit(side.team.closerId).p;
  if (g.inning >= 8 && lead >= 0 && lead <= 3 && fit(side.team.setupId)) return fit(side.team.setupId).p;
  // 보직 가산: 접전 후반엔 필승조, 초반 조기 강판엔 롱릴리프, 지고 있을 땐 추격조
  const role = x => (side.team.rpRoles || {})[x.p.id] || "추격조";
  const roleBonus = x => role(x) === "필승조" ? (g.inning >= 7 && Math.abs(lead) <= 3 ? 8 : -3)
    : role(x) === "롱릴리프" ? (g.inning <= 5 ? 10 : -4)
    : role(x) === "추격조" ? (lead < 0 ? 5 : 0) : 0;
  const score = x => pitcherOvr(x.p) - x.recentPitches * 0.4 - (x.yest ? 6 : 0) - Math.max(0, (x.p.fatigue || 0) - 30) * 0.35 + roleBonus(x)
    - ([side.team.closerId, side.team.setupId].includes(x.p.id) ? 30 : 0);
  return pen.sort((a, b) => score(b) - score(a))[0].p;
}

// 교체해야 하나? atHalfStart: 이닝 시작 시점
function liveShouldPull(g, side, atHalfStart) {
  const rec = liveCurRec(side);
  const limit = livePitchLimit(rec);
  if (rec.isStarter) {
    if (rec.pitches >= limit) return "투구 수 한계";
    if (rec.er >= 6) return "대량 실점";
    if (atHalfStart && rec.er >= 4 && g.inning >= 5) return "실점 누적";
    if (atHalfStart && g.inning >= 8 && Math.abs(liveLead(g, side)) <= 3 && rec.pitches >= limit - 15) return "필승조 투입 시점";
    return "";
  }
  if (atHalfStart && rec.outs >= 3) return "이닝 소화 완료";
  if (rec.pitches >= limit + 8) return "투구 수 한계";
  if (atHalfStart && g.inning >= 9 && liveLead(g, side) >= 1 && liveLead(g, side) <= 3 && rec.p.id !== side.team.closerId &&
      liveBullpen(g, side).some(x => x.p.id === side.team.closerId)) return "마무리 투입 시점";
  return "";
}

function liveChangePitcher(g, side, p, reasonText = "") {
  const old = liveCurRec(side);
  // 마운드 방문에서 '계속 던지기'였는데 바꾸면 기분 상함 → 누적되면 언해피
  if (g.visit && old && g.visit.recId === old.p.id && g.visit.verdict === "keep" && side.team.isUser && old.p.id !== p.id) {
    old.p.visitPulls = (old.p.visitPulls || 0) + 1;
    old.p.loyalty = Math.max(0, getLoyalty(old.p) - 2);
    bumpUnhappy(old.p, side.team, 8 + Math.min(12, old.p.visitPulls * 2), "더 던질 수 있는데 강판당한 데 대한 불만");
    livePush(g, `${esc(old.p.name)}: 더 던지고 싶었는데… 강판에 불만 (불만 지수 ${old.p.unhappyMeter})${old.p.unhappy ? " · 언해피!" : ""}`, "is-bad");
  }
  if (g.visit) g.visit = null;
  liveNewPitcherRec(side, p, false, g);
  // 이미 나가 있는 주자의 실점 책임은 이전 투수에게 그대로
  if (old && old.p.id !== p.id) {
    livePush(g, `${esc(side.team.name)} 투수 교체: ${esc(old.p.name)} → ${esc(p.name)}${reasonText ? ` (${reasonText})` : ""}`, "is-sub");
  }
}

function liveAiManage(g, side, atHalfStart) {
  if (liveShouldPull(g, side, atHalfStart)) {
    const np = liveAiPickReliever(g, side);
    if (np) liveChangePitcher(g, side, np);
  }
}

// 공수 교대·경기 종료 판정
function liveAfterPlay(g) {
  const bat = liveBatSide(g);
  // 끝내기
  if (!g.top && g.inning >= 9 && g.home.runs > g.away.runs) {
    g.over = true;
    livePush(g, `${esc(g.home.team.name)} 끝내기 승리!`, "is-big");
    return;
  }
  if (g.outs < 3) return;
  g.outs = 0; g.bases = [null, null, null]; g.halfRuns = 0;
  if (g.top) {
    if (g.inning >= 9 && g.home.runs > g.away.runs) { g.over = true; return; }
    g.top = false;
    g.home.line.push(0);
  } else {
    if (g.inning >= 9 && g.home.runs !== g.away.runs) { g.over = true; return; }
    if (g.inning >= (g.ctx.postseason ? PS_MAX_INNINGS : LIVE_MAX_INNINGS)) { g.over = true; g.tie = true; livePush(g, `${g.inning}회 종료 · 무승부`, "is-big"); return; }
    g.inning += 1; g.top = true;
    g.away.line.push(0);
  }
  if (liveFieldSide(g) === liveUserSide(g)) liveOnUserDefenseStart(g);
  // 새 이닝: AI 쪽 투수 관리 (내 팀은 자동 모드일 때만 AI가 대신)
  const fld = liveFieldSide(g);
  if (!liveUserControls(g, fld, "pitching")) liveAiManage(g, fld, true);
  void bat;
}

// AI 공격 작전 (상대 팀 또는 자동 모드의 내 팀): 가끔 도루
function liveAiOffense(g) {
  const bat = liveBatSide(g);
  if (liveUserControls(g, bat, "offense")) return;
  const r1 = g.bases[0];
  if (r1 && !g.bases[1] && g.outs < 2 && (r1.p.steal || 55) >= 65 && Math.random() < 0.08) liveSteal(g, 1);
}

/* ---------- 투구 단위 엔진 ----------
   타석 결과 확률(liveOutcomeProbs)은 그대로 두고, 공 하나하나(볼·스트라이크·파울·몸에 맞는 공·인플레이)의 확률을
   볼카운트 마르코프 모델로 역산해 볼넷·삼진 비율이 기존과 같도록 맞춤 → 밸런스 유지 */
// 타자의 신중함(pat 0~1): 클수록 초구·이른 카운트에 덜 치고 지켜보며, 2스트라이크 뒤엔 파울로 버팀
// → 볼넷·삼진·안타 비율은 그대로 두고 타석당 투구 수만 늘어남 (1이면 평균 타석 약 4구)
const LIVE_PATIENCE = 1;
const LIVE_FIT_CACHE = new Map();
const liveCountRates = (pat, pB, pS, pH) => [0, 1, 2, 3].map(b => [0, 1, 2].map(s => {
  const B = pB * (1 + [0, 0, 0, -0.3][b] * pat); // 3볼에선 투수가 존으로 던짐
  const S = pS * (1 + [1.0, 0.2, -0.4][s] * pat), F = 0.18 + [-0.06, 0.01, 0.09][s] * pat;
  return { pB: B, pS: S, pF: F, pH, pX: 1 - B - S - F - pH };
}));
// m.by[b][s]: 볼 b개 · 스트라이크 s개일 때 공 하나의 확률
function liveCountDP(m) {
  const memo = new Array(12);
  const f = (b, s) => {
    const key = b * 3 + s;
    if (memo[key]) return memo[key];
    const q = m.by[b][s];
    const r = { bb: 0, k: 0, h: 0 };
    const add = (o, w) => { r.bb += o.bb * w; r.k += o.k * w; r.h += o.h * w; };
    if (b === 3) r.bb += q.pB; else add(f(b + 1, s), q.pB);
    if (s === 2) r.k += q.pS; else add(f(b, s + 1), q.pS + q.pF);
    r.h += q.pH;
    const norm = s === 2 ? 1 - q.pF : 1; // 2스트라이크 파울은 제자리
    r.bb /= norm; r.k /= norm; r.h /= norm;
    memo[key] = r;
    return r;
  };
  return f(0, 0);
}
function liveFitPitchModel(pr) {
  const key = `${pr.bb.toFixed(3)}|${pr.k.toFixed(3)}|${pr.hbp.toFixed(3)}`;
  if (LIVE_FIT_CACHE.has(key)) return LIVE_FIT_CACHE.get(key);
  let m;
  // 삼진·볼넷이 아주 많은 타석은 신중함을 다 주면 삼진 비율을 못 맞추므로, 맞을 때까지 조금씩 낮춤
  for (let pat = LIVE_PATIENCE; ; pat = Math.max(0, pat - 0.2)) {
    m = liveFitAtPatience(pr, pat);
    if (pat <= 0 || Math.abs(liveCountDP(m).k - pr.k) < 0.003) break;
  }
  if (LIVE_FIT_CACHE.size > 3000) LIVE_FIT_CACHE.clear();
  LIVE_FIT_CACHE.set(key, m);
  return m;
}
function liveFitAtPatience(pr, pat) {
  const m = { pB: 0.36, pS: 0.2, pH: 0.003, by: null };
  const set = () => { m.by = liveCountRates(pat, m.pB, m.pS, m.pH); };
  // 바깥: 볼 확률(볼넷 맞춤) / 안쪽: 스트라이크 확률(삼진 맞춤) 이분법
  const fitS = () => {
    // 어느 카운트에서도 인플레이 확률이 3% 아래로 내려가지 않는 범위에서만
    const s0 = liveCountRates(pat, m.pB, 1, m.pH)[0];
    let lo = 0.01, hi = Math.max(0.02, Math.min(...s0.map(q => (0.97 - m.pB - q.pF - m.pH) / q.pS)));
    for (let i = 0; i < 24; i++) { m.pS = (lo + hi) / 2; set(); if (liveCountDP(m).k < pr.k) lo = m.pS; else hi = m.pS; }
  };
  for (let rep = 0; rep < 3; rep++) {
    let lo = 0.08, hi = 0.62;
    for (let i = 0; i < 24; i++) { m.pB = (lo + hi) / 2; fitS(); if (liveCountDP(m).bb < pr.bb) lo = m.pB; else hi = m.pB; }
    m.pH = clampNum(m.pH * pr.hbp / Math.max(1e-5, liveCountDP(m).h), 0.0005, 0.02);
  }
  fitS();
  return m;
}
function liveInPlayOutcome(pr) {
  const keys = ["hr", "single", "double", "triple", "out"];
  const tot = keys.reduce((a, k) => a + pr[k], 0);
  let r = Math.random() * tot;
  for (const k of keys) { if ((r -= pr[k]) < 0) return k; }
  return "out";
}
const PITCH_VELO_DIFF = { "직구": 0, "투심": -2, "싱커": -3, "커터": -5, "슬라이더": -10, "포크": -12, "체인지업": -13, "커브": -20 };
function livePickPitchType(p) {
  const arsenal = Object.entries(p.pitches || {}).filter(([, v]) => v > 0);
  if (!arsenal.length) return { name: "직구", velo: p.velocity || 142 };
  const w = arsenal.map(([k, v]) => [k, (k === "직구" ? 2.2 : 1) * v]);
  let r = Math.random() * w.reduce((a, x) => a + x[1], 0);
  let name = w[0][0];
  for (const [k, v] of w) { if ((r -= v) < 0) { name = k; break; } }
  const velo = Math.round((p.velocity || 142) + (PITCH_VELO_DIFF[name] ?? -10) + rand(-2, 1));
  return { name, velo };
}
const liveUserControls = (g, side, area) => side.team.isUser && g.mode !== "end" && g.opts[area] === "user";

function livePAStart(g) {
  const fld = liveFieldSide(g);
  if (!liveUserControls(g, fld, "pitching")) liveAiManage(g, fld, false);
  liveAiOffense(g);
  g.paOn = true;
  g.count = { b: 0, s: 0 };
  g.seq = [];
}
function livePAEnd(g) {
  g.paOn = false;
  g.lastSeq = g.seq;
  g.runnerGoing = false;
  liveAfterPlay(g);
}
// 공 하나. intent: normal | take | hitrun | bunt | buntHit | squeeze | steal2 | steal3 | double
// 반환: 타석이 끝났으면 true
function livePitch(g, intent = "normal") {
  if (g.over) return true;
  if (g.visit && g.visit.decided) g.visit = null;
  if (g.visit && !g.visit.decided) { // 결정 없이 진행하면 계속 던지기로 간주
    g.visit.decided = true;
    const vr = liveCurRec(liveFieldSide(g));
    if (g.visit.verdict === "pull" && vr.p.id === g.visit.recId) { vr.overAt = vr.pitches; vr.overDom = g.visit.dom; }
    g.visit = null;
  }
  if (!g.paOn) {
    livePAStart(g);
    if (g.outs >= 3 || g.over) { g.paOn = false; liveAfterPlay(g); return true; }
  }
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const b = liveCurBatter(g), rec = liveCurRec(fld);
  const pr = liveOutcomeProbs(b, rec);
  const m = liveFitPitchModel(pr).by[Math.min(3, g.count.b)][Math.min(2, g.count.s)];
  // 도루: 투구와 동시에 주자가 뜀 (타자는 공을 지켜봄)
  if (intent === "steal2" || intent === "steal3" || intent === "double") {
    if (intent === "double") { liveSteal(g, 2, true); if (g.outs < 3) liveSteal(g, 1, true); }
    else liveSteal(g, intent === "steal2" ? 1 : 2, true);
    if (g.outs >= 3) { rec.pitches += 1; rec.strikes = (rec.strikes || 0) + (Math.random() < 0.5 ? 1 : 0); livePAEnd(g); return true; }
    intent = "take";
  }
  const pt = livePickPitchType(rec.p);
  rec.pitches += 1;
  const r = Math.random();
  let res;
  if (intent === "take") {
    const zone = 0.47 * (1 - m.pB - m.pH);
    res = r < m.pH ? "hbp" : r < m.pH + m.pB / (m.pB + zone) * (1 - m.pH) ? "ball" : "called";
  } else if (intent === "hitrun") {
    res = r < 0.18 ? "whiff" : r < 0.43 ? "foul" : "inplay";
  } else if (intent === "bunt" || intent === "buntHit" || intent === "squeeze") {
    const skill = ((b.contact || 55) - 55) * 0.004;
    if (intent !== "squeeze" && r < m.pB * 0.55) res = "ball";
    else res = Math.random() < 0.27 - skill ? (Math.random() < 0.6 ? "bfoul" : "bmiss") : "binplay";
  } else if (intent === "around") {
    // 피해가기: 유인구 위주 → 볼↑ · 정타↓ (볼넷 위험을 안고 장타를 피함)
    const pB = Math.min(0.7, m.pB * 1.55), pS = m.pS * 0.85, pF = m.pF * 0.9, pH = m.pH * 1.3;
    const pX = Math.max(0.03, 1 - pB - pS - pF - pH);
    const a = pB, c = a + pS * 0.4, d = c + pS * 0.6, e = d + pF, h = e + pH;
    res = r < a ? "ball" : r < c ? "called" : r < d ? "whiff" : r < e ? "foul" : r < h ? "hbp" : "inplay";
    void pX;
  } else {
    const a = m.pB, c = a + m.pS * 0.5, d = c + m.pS * 0.5, e = d + m.pF, h = e + m.pH;
    res = r < a ? "ball" : r < c ? "called" : r < d ? "whiff" : r < e ? "foul" : r < h ? "hbp" : "inplay";
  }
  if (!["ball", "hbp"].includes(res)) rec.strikes = (rec.strikes || 0) + 1;
  const label = { ball: "볼", called: "스트라이크", whiff: "헛스윙", foul: "파울", hbp: "몸에 맞는 공", inplay: "타격", bfoul: "번트 파울", bmiss: "번트 헛스윙", binplay: "번트" }[res];
  const cnt = g.count;
  const pushSeq = () => g.seq.push({ n: g.seq.length + 1, type: pt.name, velo: pt.velo, res: label, b: cnt.b, s: cnt.s });
  if (res === "ball") {
    cnt.b += 1; pushSeq();
    if (cnt.b >= 4) { liveResolvePA(g, "bb"); livePAEnd(g); return true; }
    return false;
  }
  if (res === "hbp") { pushSeq(); liveResolvePA(g, "hbp"); livePAEnd(g); return true; }
  if (res === "called" || res === "whiff" || res === "bmiss" || res === "foul" || res === "bfoul") {
    const isFoul = res === "foul";
    if (!isFoul || cnt.s < 2) cnt.s += 1;
    if (res === "bfoul" && cnt.s > 3) cnt.s = 3;
    pushSeq();
    // 스퀴즈 헛스윙 → 3루 주자 협살
    if (intent === "squeeze" && res === "bmiss" && g.bases[2]) {
      const runner = g.bases[2];
      if (Math.random() < 0.8) { g.bases[2] = null; g.outs += 1; rec.outs += 1; livePush(g, `${esc(runner.p.name)}: 스퀴즈 실패, 홈에서 아웃 · ${g.outs}사 ${liveBaseText(g)}`, "is-bad"); }
    }
    if (cnt.s >= 3 && g.outs < 3) {
      liveResolvePA(g, "k");
      if (intent === "hitrun" && g.outs < 3) liveSteal(g, 1, true);
      livePAEnd(g); return true;
    }
    if (intent === "hitrun" && res === "whiff") liveSteal(g, 1, true);
    if (g.outs >= 3) { livePAEnd(g); return true; }
    return false;
  }
  pushSeq();
  if (res === "binplay") {
    if (intent === "squeeze") liveSqueeze(g); else if (intent === "buntHit") liveBuntHit(g); else liveBunt(g);
    livePAEnd(g); return true;
  }
  if (intent === "hitrun") g.runnerGoing = true;
  // 피해간 공을 쳐낸 경우 약한 타구가 많음
  liveResolvePA(g, liveInPlayOutcome(intent === "around" ? { ...pr, hr: pr.hr * 0.55, double: pr.double * 0.75, triple: pr.triple * 0.75, single: pr.single * 0.9, out: pr.out * 1.15 } : pr));
  livePAEnd(g);
  return true;
}
// 한 타석 (AI 작전)
function livePlayOne(g) {
  if (g.over) return;
  let guard = 0;
  while (!livePitch(g, "normal") && guard++ < 40) { /* 타석 끝날 때까지 */ }
}
// 기습 번트
function liveBuntHit(g) {
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const b = liveCurBatter(g), rec = liveCurRec(fld), line = liveBatLine(bat, b);
  const [b1, b2] = g.bases;
  const me = { p: b, resp: rec };
  line.ab += 1;
  if (Math.random() < clampNum(0.28 + ((b.speed || 55) - 55) * 0.009, 0.1, 0.55)) {
    line.h += 1; rec.h += 1; bat.hits += 1;
    liveAdvanceForce(g, me, line);
    livePush(g, `${esc(b.name)}: 기습 번트 안타! · ${g.outs}사 ${liveBaseText(g)}`, "is-big");
  } else {
    g.outs += 1; rec.outs += 1;
    if (g.outs < 3) g.bases = [null, b1, b2 || g.bases[2]];
    livePush(g, `${esc(b.name)}: 기습 번트 아웃 · ${g.outs}사 ${liveBaseText(g)}`, "is-bad");
  }
  bat.idx = (bat.idx + 1) % 9;
}
// 스퀴즈 번트 (3루 주자 홈으로)
function liveSqueeze(g) {
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const b = liveCurBatter(g), rec = liveCurRec(fld), line = liveBatLine(bat, b);
  const [b1, b2, b3] = g.bases;
  if (!b3) { liveBunt(g); return; }
  if (Math.random() < 0.7 + ((b.contact || 55) - 55) * 0.004) {
    g.outs += 1; rec.outs += 1;
    liveScore(g, b3, line);
    g.bases = [null, b1, b2];
    livePush(g, `${esc(b.name)}: 스퀴즈 성공! 3루 주자 득점 · ${g.outs}사 ${liveBaseText(g)}`, "is-big");
  } else {
    line.ab += 1;
    g.outs += 1; rec.outs += 1;
    g.bases = [{ p: b, resp: rec }, b1 ? b1 : null, b2];
    livePush(g, `${esc(b.name)}: 스퀴즈 실패, 3루 주자 홈에서 아웃 · ${g.outs}사 ${liveBaseText(g)}`, "is-bad");
  }
  bat.idx = (bat.idx + 1) % 9;
}

// 승부처인가? (key 모드에서 멈출 지점)
function liveIsKeyMoment(g) {
  const user = liveUserSide(g);
  const diff = Math.abs(g.home.runs - g.away.runs);
  const risp = g.bases[1] || g.bases[2];
  if (liveBatSide(g) === user) {
    if (risp && (g.inning >= 6 || diff <= 3)) return `득점 찬스 · ${liveBaseText(g)}`;
    if (g.inning >= 8 && diff <= 2 && g.bases[0]) return "경기 후반 주자 출루";
    return "";
  }
  const rec = liveCurRec(user);
  const why = g.opts.pitching === "user" ? liveShouldPull(g, user, g.outs === 0 && !g.bases.some(Boolean)) : "";
  if (why && rec.pitches - rec.declinedAt >= 10) return `투수 교체 고려 · ${why}`;
  if (risp && g.inning >= 6 && diff <= 3) return `실점 위기 · ${liveBaseText(g)}`;
  return "";
}

// 승리·패전·세이브·홀드 결정 후 기록 묶음 만들기
function liveBuildBox(g) {
  if (g.home.runs === g.away.runs) {
    const sides = {};
    [g.away, g.home].forEach(side => {
      sides[side.team.id] = {
        batters: [...side.bat.values()].filter(l => l.ab + l.bb > 0 || side.order.includes(l.p)),
        pitchers: side.pitchers.map(r => ({ p: r.p, outs: r.outs, er: r.er, k: r.k, h: r.h, hr: r.hr, bb: r.bb, pitches: r.pitches, isStarter: r.isStarter, w: false, l: false, sv: false, hld: false }))
      };
    });
    return { sides, wName: "", lName: "", svName: "", tie: true };
  }
  const winSide = g.home.runs > g.away.runs ? g.home : g.away;
  const loseSide = liveOther(g, winSide);
  let wRec = g.win && g.win.side === winSide ? g.win.rec : liveCurRec(winSide);
  if (wRec.isStarter && wRec.outs < 15) {
    const rel = winSide.pitchers.filter(r => !r.isStarter).sort((a, b) => b.outs - a.outs || a.er - b.er)[0];
    if (rel) wRec = rel;
  }
  const lRec = g.loss && g.loss.side === loseSide ? g.loss.rec : liveCurRec(loseSide);
  const last = liveCurRec(winSide);
  let svRec = null;
  if (last !== wRec && !last.isStarter && ((last.enteredLead >= 1 && last.enteredLead <= 3) || last.outs >= 9)) svRec = last;
  const holds = winSide.pitchers.filter(r => !r.isStarter && r !== wRec && r !== svRec && r !== last && r.enteredLead >= 1 && r.enteredLead <= 3 && r.outs > 0);

  const sides = {};
  [g.away, g.home].forEach(side => {
    sides[side.team.id] = {
      batters: [...side.bat.values()].filter(l => l.ab + l.bb > 0 || side.order.includes(l.p)),
      pitchers: side.pitchers.map(r => ({
        p: r.p, outs: r.outs, er: r.er, k: r.k, h: r.h, hr: r.hr, bb: r.bb, pitches: r.pitches, isStarter: r.isStarter,
        w: r === wRec, l: r === lRec, sv: r === svRec, hld: holds.includes(r)
      }))
    };
  });
  return { sides, wName: wRec.p.name, lName: lRec.p.name, svName: svRec ? svRec.p.name : "" };
}

// applyGameResult에서 호출: 실제 경기 기록을 선수 시즌 기록에 더함
function applyLiveBoxToSide(t, sideBox, participants) {
  sideBox.pitchers.forEach(r => {
    const st = r.p.stats;
    st.ipOuts += r.outs; st.er += r.er; st.k += r.k;
    st.ha = (st.ha || 0) + (r.h || 0); st.hra = (st.hra || 0) + (r.hr || 0); st.bba = (st.bba || 0) + (r.bb || 0);
    if (r.isStarter) st.gs = (st.gs || 0) + 1;
    if (r.w) st.w += 1;
    if (r.l) st.l += 1;
    if (r.sv) st.sv += 1;
    if (r.hld) st.hld += 1;
    logPitchOuting(r.p, r.pitches);
    participants.push(r.p);
  });
  if (sideBox.pitchers.some(r => r.isStarter)) t.rotationIdx = ((t.rotationIdx || 0) + 1) % Math.max(1, t.rotationSize || 5);
  sideBox.batters.forEach(l => {
    const st = l.p.stats;
    st.ab += l.ab; st.h += l.h; st.hr += l.hr; st.rbi += l.rbi; st.bb += l.bb; st.so += l.so; st.sb += l.sb;
    st.r = (st.r || 0) + (l.r || 0); st.d2 = (st.d2 || 0) + (l.d2 || 0); st.d3 = (st.d3 || 0) + (l.d3 || 0); st.cs = (st.cs || 0) + (l.cs || 0);
    if (l.starter !== false) st.gsb = (st.gsb || 0) + 1;
    participants.push(l.p);
  });
}

/* ---------- 경기 화면 ---------- */
let liveOnDone = null;
let livePicker = null; // "PH" | "PITCH" | null




function liveOpenPicker(kind) {
  if (livePosBlocked()) return;
  if (live && g_optBlocked(live, kind)) { notify("지금은 감독에게 맡긴 상태입니다. 직접 지휘로 바꾼 뒤 지시하세요."); return; }
  livePicker = livePicker === kind ? null : kind;
  renderLiveGame();
}

function livePick(id) {
  const g = live;
  const user = liveUserSide(g);
  if (livePicker === "PH") {
    const np = user.team.roster.find(p => p.id === id);
    if (!np || liveBatSide(g) !== user) return;
    const old = liveCurBatter(g);
    user.order[user.idx % 9] = np;
    liveAddSubPending(user, old, np, "PH");
    user.used.add(np.id);
    liveBatLine(user, np);
    livePush(g, `대타: ${esc(old.name)} → ${esc(np.name)}`, "is-sub");
  } else if (livePicker === "PITCH") {
    const np = user.team.roster.find(p => p.id === id);
    if (!np) return;
    liveChangePitcher(g, user, np);
  }
  livePicker = null;
  g.notice = "";
  renderLiveGame();
}

const liveStaminaChip = p => { const v = staminaOf(p); return `<span class="lv-chip lv-stam ${v < 50 ? "is-low" : v < 80 ? "is-mid" : ""}">체력 ${v}</span>`; };
// 수비 교체: 경기 중인 두 선수의 수비 위치를 맞바꿈 (지명타자 포함)
let liveSwapSel = [null, null];
function liveDoSwap() {
  const g = live; if (!g) return;
  const user = liveUserSide(g);
  if (liveBatSide(g) === user) return;
  const a = user.order.find(p => String(p.id) === String(liveSwapSel[0]));
  const b = user.order.find(p => String(p.id) === String(liveSwapSel[1]));
  if (!a || !b || a === b) { notify("서로 다른 두 선수를 골라 주세요."); return; }
  const pa = liveDefPos(user, a), pb = liveDefPos(user, b);
  user.def.set(a.id, pb); user.def.set(b.id, pa);
  livePush(g, `수비 교체: ${esc(a.name)} ${posKorean({ pos: pb })} ⇄ ${esc(b.name)} ${posKorean({ pos: pa })}`, "is-sub");
  livePicker = null; liveSwapSel = [null, null];
  g.notice = "";
  renderLiveGame();
}
// 대수비: 수비 중 야수를 벤치 야수로 바꿈 (타순·수비 위치를 그대로 이어받음)
let liveDefTarget = null;
function livePickDefense(id) {
  const g = live; if (!g) return;
  const user = liveUserSide(g);
  if (liveBatSide(g) === user) return;
  const old = user.order.find(p => String(p.id) === String(liveDefTarget));
  const np = user.team.roster.find(p => String(p.id) === String(id));
  if (!old || !np || user.used.has(np.id) || isPitcherPos(np.pos)) return;
  const pos = liveDefPos(user, old);
  const oi = user.order.indexOf(old);
  user.order[oi] = np;
  user.def.delete(old.id);
  user.def.set(np.id, pos);
  user.used.add(np.id);
  liveBatLine(user, np);
  livePush(g, `대수비: ${posKorean({ pos })} ${esc(old.name)} → ${esc(np.name)}`, "is-sub");
  livePicker = null; liveDefTarget = null;
  g.notice = "";
  renderLiveGame();
}

// 대주자: 베이스의 주자를 벤치 야수로 바꾸고 타순·수비 위치도 이어받음 (실점 책임 투수는 그대로)
function livePickRunner(baseIdx, id) {
  const g = live;
  if (!g) return;
  const user = liveUserSide(g);
  const r = g.bases[baseIdx];
  const np = user.team.roster.find(p => p.id === id);
  if (!r || !np || liveBatSide(g) !== user || user.used.has(np.id)) return;
  const old = r.p;
  const oi = user.order.findIndex(x => x.id === old.id);
  if (oi >= 0) user.order[oi] = np;
  liveAddSubPending(user, old, np, "PR");
  user.used.add(np.id);
  liveBatLine(user, np);
  g.bases[baseIdx] = { ...r, p: np };
  livePush(g, `대주자: ${baseIdx + 1}루 ${esc(old.name)} → ${esc(np.name)}`, "is-sub");
  livePicker = null;
  g.notice = "";
  renderLiveGame();
}

function liveFinish() {
  if (!live || !live.over) return;
  const g = live;
  const box = liveBuildBox(g);
  if (g.ctx.postseason) {
    applyPostseasonResult(g.ctx, g.home.runs, g.away.runs);
    live = null;
    byId("liveGameScreen").style.display = "none";
    document.body.classList.remove("start-open");
    const cb0 = liveOnDone; liveOnDone = null;
    if (cb0) cb0();
    return;
  }
  box.defMap = { [g.home.team.id]: g.home.def, [g.away.team.id]: g.away.def };
  const res = applyGameResult(g.ctx, g.home.runs, g.away.runs, box);
  const extra = box.tie ? " · 직접 지휘" : ` · 승 ${box.wName} / 패 ${box.lName}${box.svName ? ` / 세 ${box.svName}` : ""} · 직접 지휘`;
  if (state.userGameHistory[0]) state.userGameHistory[0].text += extra;
  const day = state.logs[0];
  if (day && Array.isArray(day.items)) {
    const i = day.items.indexOf(LIVE_LOG_PLACEHOLDER);
    if (i >= 0) day.items[i] = `<span class="highlight">[내 팀] ${esc(res + extra)}</span>`;
  }
  live = null;
  byId("liveGameScreen").style.display = "none";
  document.body.classList.remove("start-open");
  const cb = liveOnDone; liveOnDone = null;
  if (cb) cb();
}

function liveRatingChip(label, v) {
  const n = Math.round(v);
  const cls = n >= 70 ? "is-good" : n <= 40 ? "is-bad" : "";
  return `<span class="lv-chip ${cls}">${label} ${n}</span>`;
}

function openLiveGame(ctx, onDone) {
  live = createLiveGame(ctx);
  liveOnDone = onDone;
  livePicker = null;
  const g = live;
  g.phase = "pre";
  g.opts = { offense: "user", pitching: "user" };
  const home = ctx.homeTeam;
  const cap = home.stadiumCap || 20000;
  const fill = clampNum(0.5 + ((home.fanInterest ?? 50) - 50) * 0.006 + Math.random() * 0.3 + (ctx.postseason ? 0.4 : 0), 0.3, 1);
  const month = ctx.postseason ? 10 : Math.min(9, 4 + Math.floor((state.gamesPlayed || 0) / 25));
  const temp = { 4: 15, 5: 21, 6: 25, 7: 28, 8: 29, 9: 24, 10: 17 }[month] + rand(-3, 3);
  const sky = ["맑음", "맑음", "구름 조금", "흐림"][rand(0, 3)];
  const windDir = ["좌측 외야로", "우측 외야로", "홈 쪽으로", "중앙 외야로"][rand(0, 3)];
  g.pre = { attendance: typeof ctx.att === "number" ? ctx.att : Math.round(cap * fill / 10) * 10, temp, sky, wind: `${windDir} ${rand(1, 6)}m/s`, stadium: ctx.venue ? `${ctx.venue} (제2 홈구장)` : home.stadium || home.city || "홈구장", park: ctx.venue ? (f => `파크팩터 득점 ${f.r} · 홈런 ${f.hr}`)(parkPresetFor({ city: ctx.venue })) : parkFactorText(home) };
  livePush(g, `플레이볼! 선발 ${esc(g.away.pitchers[0].p.name)} vs ${esc(g.home.pitchers[0].p.name)}`);
  g.log[0].text = g.log[0].text.replace(/^1회초 /, "");
  byId("liveGameScreen").style.display = "flex";
  document.body.classList.add("start-open");
  renderLiveGame();
}
// 경기 시작 전에만: 오늘 진행을 통째로 취소하고 플레이 볼 누르기 전 상태로 돌아감
let liveUndoSnap = null;
function liveCancelPre() {
  if (!live || live.phase !== "pre" || !liveUndoSnap) return;
  const snap = liveUndoSnap;
  live = null; liveUndoSnap = null;
  byId("liveGameScreen").style.display = "none";
  document.body.classList.remove("start-open");
  try { state = migrateSaveState(JSON.parse(snap)); } catch (e) { console.error(e); }
  const cb = liveOnDone; liveOnDone = null;
  if (cb) cb();
}
function liveSetOpt(k, v) { if (live) { live.opts[k] = v; livePicker = null; if (live.phase === "play") renderLiveGame(); } }
const g_optBlocked = (g, kind) => g.opts[kind === "PH" ? "offense" : "pitching"] !== "user";
// 직접 지휘로 시작하면 먼저 오늘 라인업(타순·수비 위치·선발투수)을 고르는 창
function liveOpenLineupPick() {
  const g = live; if (!g) return;
  const side = liveUserSide(g);
  g.lineupDraft = { order: side.order.map(p => p.id), pos: side.order.map(p => side.def.get(p.id) || ""), sp: side.pitchers[0].p.id };
  g.phase = "lineup";
  renderLiveGame();
}
function liveLineupPickOpts() {
  const side = liveUserSide(live), team = side.team;
  const ok = p => p.level !== "IL" && p.level !== "군보류" && !p.injury;
  const bats = team.roster.filter(p => !isPitcherPos(p.pos) && ok(p) && (p.level === "1군" || side.order.includes(p)));
  const pits = team.roster.filter(p => isPitcherPos(p.pos) && ok(p) && (p.level === "1군" || side.pitchers[0].p === p));
  return { side, team, bats, pits };
}
function liveRenderLineupPick(g) {
  const { side, bats, pits } = liveLineupPickOpts();
  const d = g.lineupDraft;
  const stam = p => { const v = typeof staminaOf === "function" ? staminaOf(p) : 100; return ` · 체력 ${Math.round(v)}`; };
  const batOpt = (cur) => bats.map(p => `<option value="${esc(String(p.id))}" ${String(p.id) === String(cur) ? "selected" : ""}>${esc(p.name)} (${p.pos} · ${liveHand(p)}${stam(p)})</option>`).join("");
  const posOpt = cur => `<option value="">-</option>` + LINEUP_DEFENSE_SLOTS.map(x => `<option value="${x}" ${x === cur ? "selected" : ""}>${x}</option>`).join("");
  const opp = liveOther(g, side), oppSp = opp.pitchers[0].p;
  return `
    <div class="lvp-bar"><span>${esc(side.team.name)} 오늘 라인업 설정</span><span class="sub-info">상대 선발 ${esc(oppSp.name)} (${liveThrow(oppSp)})</span></div>
    <div class="pd-panel lvl-pick">
      <div class="table-wrap"><table class="lvp-tbl"><thead><tr><th>#</th><th class="ta-left">타자</th><th>수비</th></tr></thead><tbody>
        ${d.order.map((id, i) => `<tr><td>${i + 1}</td><td class="ta-left"><select aria-label="${i + 1}번 타자" onchange="liveDraftSet('bat', ${i}, this.value)">${batOpt(id)}</select></td><td><select aria-label="${i + 1}번 수비" onchange="liveDraftSet('pos', ${i}, this.value)">${posOpt(d.pos[i])}</select></td></tr>`).join("")}
      </tbody></table></div>
      <div class="field mt-10"><label for="lvlSp">선발투수</label><select id="lvlSp" onchange="liveDraftSet('sp', 0, this.value)">${pits.map(p => `<option value="${esc(String(p.id))}" ${String(p.id) === String(d.sp) ? "selected" : ""}>${esc(p.name)} (${p.pos} · ${liveThrow(p)}${stam(p)})</option>`).join("")}</select></div>
      <div class="sub-info mt-6">같은 선수를 두 번 넣거나 수비 위치(C·1B·2B·3B·SS·LF·CF·RF·DH)가 겹치면 시작할 수 없어요. 같은 선수를 다른 타순에서 고르면 두 자리가 서로 바뀝니다.</div>
      <div class="lvp-btns mt-10">
        <button class="btn-main lv-big" onclick="liveConfirmLineupPick()">이 라인업으로 경기 시작!</button>
        <button class="btn-sub" onclick="live.phase='pre';renderLiveGame()">← 경기 옵션으로</button>
      </div>
    </div>`;
}
function liveDraftSet(kind, i, val) {
  const d = live && live.lineupDraft; if (!d) return;
  if (kind === "sp") d.sp = val;
  else if (kind === "pos") {
    const j = d.pos.findIndex((x, k) => k !== i && x && x === val);
    if (j >= 0) d.pos[j] = d.pos[i]; // 겹치면 서로 바꿈
    d.pos[i] = val;
  } else {
    const j = d.order.findIndex((x, k) => k !== i && String(x) === String(val));
    if (j >= 0) d.order[j] = d.order[i]; // 이미 다른 타순이면 서로 바꿈
    else { const pl = liveUserSide(live).team.roster.find(p => String(p.id) === String(val)); if (pl && !d.pos[i]) d.pos[i] = ""; }
    d.order[i] = val;
  }
  renderLiveGame();
}
function liveConfirmLineupPick() {
  const g = live, d = g && g.lineupDraft; if (!d) return;
  const { side, team } = liveLineupPickOpts();
  const byId2 = id => team.roster.find(p => String(p.id) === String(id));
  const order = d.order.map(byId2);
  if (order.some(p => !p) || new Set(d.order.map(String)).size !== 9) { notify("타순 9자리에 서로 다른 선수를 넣어 주세요."); return; }
  const miss = LINEUP_DEFENSE_SLOTS.filter(x => !d.pos.includes(x));
  if (miss.length || new Set(d.pos).size !== 9) { notify(`수비 위치가 비었거나 겹쳤어요.${miss.length ? `\n비어 있는 위치: ${miss.join(", ")}` : ""}`); return; }
  const sp = byId2(d.sp);
  if (!sp) { notify("선발투수를 골라 주세요."); return; }
  const isHome = side === g.home;
  const ns = liveMakeSide(team, order, sp);
  ns.def = new Map(order.map((p, i) => [p.id, d.pos[i]]));
  if (!isHome) ns.line.push(0);
  if (isHome) g.home = ns; else g.away = ns;
  // 상대 수비 배치는 내 선발 손에 맞춰 다시
  liveAssignDefense(isHome ? g.away : g.home, sp);
  if (isHome) { g.ctx.homeStarter = sp; g.ctx.homeBatters = order; } else { g.ctx.awayStarter = sp; g.ctx.awayBatters = order; }
  delete g.lineupDraft;
  liveStartGame(false, true);
}
function liveStartGame(auto = false, lineupDone = false) {
  if (!live) return;
  if (!auto && !lineupDone && (live.opts.offense === "user" || live.opts.pitching === "user")) { liveOpenLineupPick(); return; }
  liveUndoSnap = null;
  live.phase = "play";
  if (auto) { live.opts.offense = "ai"; live.opts.pitching = "ai"; liveRun("end"); return; }
  renderLiveGame();
}
const liveHalfIdx = g => g.inning * 2 + (g.top ? 0 : 1);
// 시뮬레이션 단위: pitch(1구) · pa(1타석) · out(아웃 1개) · half(이번 공격/수비) · inning(이닝 끝) · key(승부처) · end(경기 끝)
function liveRun(mode) {
  if (!live || live.over) return;
  if (livePosBlocked()) return;
  const g = live;
  g.mode = mode;
  livePicker = null;
  g.notice = "";
  const st = { outs: g.outs, half: liveHalfIdx(g), inning: g.inning };
  let guard = 0;
  while (guard++ < 4000) {
    if (mode === "key" && !g.paOn && guard > 1) {
      const why = liveIsKeyMoment(g);
      if (why) { g.notice = why; break; }
    }
    const ended = livePitch(g, "normal");
    if (g.over || g.subGate) break;
    if (mode === "pitch") break;
    if (mode === "pa" && ended) break;
    if (mode === "out" && (g.outs !== st.outs || liveHalfIdx(g) !== st.half) && !g.paOn) break;
    if (mode === "half" && liveHalfIdx(g) !== st.half) break;
    if (mode === "inning" && g.inning !== st.inning) break;
  }
  if (mode === "end") g.mode = "key";
  if (g.over) g.phase = "post";
  renderLiveGame();
}
// 공 하나마다 작전 지시
function liveUserPitch(intent) {
  if (!live || live.over) return;
  if (livePosBlocked()) return;
  const g = live;
  const user = liveUserSide(g);
  g.mode = "pitch";
  g.notice = "";
  livePicker = null;
  const atk = liveBatSide(g) === user;
  if (intent !== "normal" && g.opts[atk ? "offense" : "pitching"] !== "user") { notify("지금은 감독에게 맡긴 상태입니다. 직접 지휘로 바꾼 뒤 지시하세요."); return; }
  const [b1, b2, b3] = g.bases;
  const ok = {
    normal: true, take: atk, around: !atk,
    bunt: atk && g.outs < 2 && (b1 || b2), buntHit: atk, squeeze: atk && b3 && g.outs < 2,
    hitrun: atk && b1 && !b2, steal2: atk && b1 && !b2, steal3: atk && b2 && !b3, double: atk && b1 && b2 && !b3
  }[intent];
  if (!ok) { notify("지금 상황에서는 쓸 수 없는 작전입니다."); return; }
  livePitch(g, intent);
  if (g.over) g.phase = "post";
  renderLiveGame();
}
// 강공: 작전 없이 이번 타석이 끝날 때까지 진행
function liveUserSwingAway() {
  if (!live || live.over) return;
  if (livePosBlocked()) return;
  const g = live;
  g.mode = "pa"; g.notice = ""; livePicker = null;
  let guard = 0;
  while (!livePitch(g, "normal") && !g.subGate && guard++ < 40) { /* 타석 끝까지 */ }
  if (g.over) g.phase = "post";
  renderLiveGame();
}
function liveTactic(kind) {
  if (!live || live.over) return;
  if (livePosBlocked()) return;
  const g = live;
  const user = liveUserSide(g);
  if (g.opts.pitching !== "user") { notify("투수 운용을 감독에게 맡긴 상태입니다."); return; }
  g.notice = "";
  if (kind === "IBB") {
    if (liveFieldSide(g) !== user) return;
    if (!g.paOn) livePAStart(g);
    const rec = liveCurRec(liveFieldSide(g));
    rec.pitches += 4 - g.count.b;
    liveResolvePA(g, "ibb");
    livePAEnd(g);
  } else if (kind === "VISIT") {
    if (liveFieldSide(g) !== user || !liveCanVisit(g)) return;
    liveMoundVisit(g);
  } else if (kind === "VISIT_KEEP" || kind === "VISIT_PULL") {
    if (!g.visit || g.visit.decided) return;
    g.visit.decided = true;
    const rec = liveCurRec(user);
    if (kind === "VISIT_PULL") { livePicker = "PITCH"; renderLiveGame(); return; }
    if (g.visit.verdict === "pull") {
      rec.overAt = rec.pitches;
      rec.overDom = g.visit.dom;
      livePush(g, `${esc(rec.p.name)}: 교체 권유에도 계속 던짐${g.visit.dom ? " (압도 중 · 체력 소모 조금씩)" : " (구위 급격히 하락 위험)"}`, "is-bad");
    } else {
      livePush(g, `${esc(rec.p.name)}: 마운드 방문 후 계속 던짐`, "is-sub");
    }
  } else if (kind === "PICK") {
    if (liveFieldSide(g) !== user) return;
    livePickoff(g);
    if (g.outs >= 3) { if (g.paOn) livePAEnd(g); else liveAfterPlay(g); }
  } else if (kind === "KEEP") {
    const rec = liveCurRec(user);
    rec.declinedAt = rec.pitches;
    liveRun("pa");
    return;
  }
  if (g.over) g.phase = "post";
  renderLiveGame();
}

/* ---------- 화면 ---------- */
function liveStars(p) { const o = getPlayerOvrMetrics(p); return `<span class="stars">${starGlyphs(o.currentStars)}</span>`; }
const liveHand = p => (p.bats === "L" ? "좌" : p.bats === "S" ? "양" : "우");
const liveThrow = p => `${p.throws === "L" ? "좌" : "우"}${p.armSlot === "UNDER" ? "언" : ""}`;
function liveSeasonBat(p, today = null) {
  const s = p.stats || {};
  const ab = (s.ab || 0) + (today ? today.ab : 0), h = (s.h || 0) + (today ? today.h : 0), bb = (s.bb || 0) + (today ? today.bb : 0);
  const d2 = (s.d2 || 0) + (today ? today.d2 || 0 : 0), d3 = (s.d3 || 0) + (today ? today.d3 || 0 : 0), hr = (s.hr || 0) + (today ? today.hr : 0);
  const avg = ab ? h / ab : 0, obp = ab + bb ? (h + bb) / (ab + bb) : 0, slg = ab ? (h + d2 + 2 * d3 + 3 * hr) / ab : 0;
  return { avg: rate3(avg), obp: rate3(obp), ops: rate3(obp + slg), hr, rbi: (s.rbi || 0) + (today ? today.rbi : 0), sb: s.sb || 0 };
}
function liveSeasonPit(p, today = null) {
  const s = p.stats || {};
  const outs = (s.ipOuts || 0) + (today ? today.outs : 0), er = (s.er || 0) + (today ? today.er : 0);
  const h = (s.ha || 0) + (today ? today.h : 0), bb = (s.bba || 0) + (today ? today.bb : 0), k = (s.k || 0) + (today ? today.k : 0);
  return { era: outs ? (er * 27 / outs).toFixed(2) : "0.00", whip: outs ? ((h + bb) * 3 / outs).toFixed(2) : "0.00", k9: per9(k, outs), bb9: per9(bb, outs), w: s.w || 0, l: s.l || 0, sv: s.sv || 0 };
}
function liveLineupTable(side, label) {
  const sp = side.pitchers[0].p;
  const ps = liveSeasonPit(sp);
  return `<div class="lvp-team">
    <div class="lvp-team-title" style="--tc:${esc((side.team.colors && side.team.colors[0]) || "#1f4e9c")}">${esc(side.team.name)} <span>${label} 라인업 · 선발투수</span></div>
    <div class="table-wrap"><table class="lvp-tbl">
      <thead><tr><th>#</th><th class="ta-left">선수</th><th>포지션</th><th>타</th><th>타율</th><th>홈런</th><th>타점</th><th>OPS</th><th>나이</th><th>종합</th></tr></thead>
      <tbody>${side.order.map((p, i) => { const s = liveSeasonBat(p); return `<tr><td>${i + 1}</td><td class="ta-left"><b>${esc(p.name)}</b></td><td>${liveDefKo(side, p)}</td><td>${liveHand(p)}</td><td>${s.avg}</td><td>${s.hr}</td><td>${s.rbi}</td><td>${s.ops}</td><td>${p.age}</td><td>${liveStars(p)}</td></tr>`; }).join("")}</tbody>
      <thead><tr><th></th><th class="ta-left">투수</th><th>포지션</th><th>투</th><th>평균자책</th><th>WHIP</th><th>K/9</th><th>BB/9</th><th>나이</th><th>종합</th></tr></thead>
      <tbody><tr><td></td><td class="ta-left"><b>${esc(sp.name)}</b> <span class="sub-info">${ps.w}승 ${ps.l}패</span></td><td>선발투수</td><td>${liveThrow(sp)}</td><td>${ps.era}</td><td>${ps.whip}</td><td>${ps.k9}</td><td>${ps.bb9}</td><td>${sp.age}</td><td>${liveStars(sp)}</td></tr></tbody>
    </table></div></div>`;
}
function liveRenderPre(g) {
  const user = liveUserSide(g), opp = liveOther(g, user);
  const mgr = t => { const m = (t.staffList || []).find(s => s.role === "감독"); return m ? m.name : "감독"; };
  const sel = (k, cur) => `<select onchange="liveSetOpt('${k}', this.value)"><option value="user" ${cur === "user" ? "selected" : ""}>직접 지휘</option><option value="ai" ${cur === "ai" ? "selected" : ""}>${esc(mgr(user.team))} 감독에게 맡김</option></select>`;
  const p = g.pre;
  return `
    <div class="lvp-bar"><span>${g.ctx.postseason ? `🍂 ${esc((PS_ROUNDS.find(d => d.key === g.ctx.seriesKey) || {}).name || "포스트시즌")} ${g.ctx.gameNo}차전` : formatGameDateLabel(state.seasonYear, state.gamesPlayed)} · ${esc(g.away.team.name)} @ ${esc(g.home.team.name)}</span>
      <span class="sub-info">${esc(p.stadium)}${p.park ? ` (${esc(p.park)})` : ""} · 관중 ${p.attendance.toLocaleString()}명 · ${esc(p.sky)} ${p.temp}°C · 바람 ${esc(p.wind)}</span></div>
    <div class="lvp-grid">
      <div class="lvp-opts pd-panel">
        <div class="pd-panel-title">경기 옵션</div>
        <div class="lvp-sec">${esc(user.team.name)} 지휘</div>
        <div class="lvp-row"><span>공격 작전 · 주루 · 대타</span>${sel("offense", g.opts.offense)}</div>
        <div class="lvp-row"><span>투수 운용 · 수비 작전</span>${sel("pitching", g.opts.pitching)}</div>
        <div class="lvp-sec">${esc(opp.team.name)} 지휘</div>
        <div class="lvp-row"><span>전체</span><b>${esc(mgr(opp.team))} 감독</b></div>
        <div class="lvp-sec">일반</div>
        <div class="lvp-row"><span>지명타자</span><b>사용</b></div>
        <div class="lvp-row"><span>최대 이닝</span><b>${g.ctx.postseason ? `${PS_MAX_INNINGS}회` : `${LIVE_MAX_INNINGS}회 (이후 무승부)`}</b></div>
        <div class="lvp-btns">
          <button class="btn-main lv-big" onclick="liveStartGame(false)">경기 시작!</button>
          <button class="btn-sub" onclick="liveStartGame(true)">감독에게 맡기고 결과 보기</button>
          ${liveUndoSnap ? `<button class="btn-sub" onclick="liveCancelPre()">← 뒤로가기 (경기 전으로)</button>` : ""}
        </div>
      </div>
      <div class="lvp-lineups">${liveLineupTable(g.away, "원정")}${liveLineupTable(g.home, "홈")}</div>
    </div>`;
}
const LIVE_FIELD_XY = { C: [50, 93], "1B": [81, 52], "2B": [64, 35], SS: [36, 35], "3B": [19, 52], LF: [14, 20], CF: [50, 10], RF: [86, 20] };
// 이름표 색: 팀 주색 배경 + 강조색 테두리, 글자색은 밝기에 맞춰 자동
function liveTagStyle(team, mode) {
  if (!team || !Array.isArray(team.colors)) return "";
  const main = team.colors[0], acc = teamAccentColor(team);
  const ink = c => relLuminance(c) > 0.4 ? "#111" : "#fff";
  if (mode === "run") return `background:${acc};color:${ink(acc)};border:2px solid ${main};`;
  if (mode === "bat") return `background:${main};color:${ink(main)};border:2px solid #fff;`;
  if (mode === "p") return `background:${main};color:${ink(main)};border:2px solid ${acc};box-shadow:0 0 0 2px rgba(0,0,0,.35),0 1px 3px rgba(0,0,0,.4);`;
  return `background:${main};color:${ink(main)};border:1.5px solid ${acc};`;
}
function liveFieldHtml(g) {
  const fld = liveFieldSide(g);
  const rec = liveCurRec(fld);
  const batTeam = liveBatSide(g).team;
  const fs = liveTagStyle(fld.team, "fld"), ps = liveTagStyle(fld.team, "p"), rs = liveTagStyle(batTeam, "run"), bs = liveTagStyle(batTeam, "bat");
  const tags = [];
  const seen = new Set();
  fld.order.forEach(p => {
    const pos = liveDefPos(fld, p);
    if (!LIVE_FIELD_XY[pos] || seen.has(pos)) return;
    seen.add(pos);
    const [x, y] = LIVE_FIELD_XY[pos];
    tags.push(`<div class="lvf-tag" style="left:${x}%;top:${y}%;${fs}"><b>${esc(p.name)}</b><span>${posKorean({ pos })} 수비 ${toScale20To80(pos === "C" ? (p.catcherAbility || 50) : ((p.glove || 50) + (p.range || 50)) / 2)}</span></div>`);
  });
  tags.push(`<div class="lvf-tag is-p" style="left:50%;top:69%;${ps}"><b>${esc(rec.p.name)}</b><span>${liveThrow(rec.p)}투 · ${rec.pitches}구</span></div>`);
  const RB = [[75, 74], [50, 52], [25, 74]];
  g.bases.forEach((r, i) => { if (r) tags.push(`<div class="lvf-run" style="left:${RB[i][0]}%;top:${RB[i][1]}%;${rs}">${esc(r.p.name)}<small>주력:${toScale20To80(r.p.speed || 50)}</small></div>`); });
  if (!g.over) {
    // 우타자는 3루 쪽(왼쪽) 타석, 좌타자는 1루 쪽(오른쪽). 양타는 투수 반대 손으로
    const b = liveCurBatter(g);
    const lefty = b.bats === "L" || (b.bats === "S" && rec.p.throws !== "L");
    tags.push(`<div class="lvf-run is-bat" style="left:${lefty ? 70 : 30}%;top:90%;${bs}">${esc(b.name)}<small>${lefty ? "좌타" : "우타"}${b.bats === "S" ? "(양)" : ""}</small></div>`);
  }
  return `<div class="lv-field"><div class="lvf-grass"></div><div class="lvf-diamond"></div>${tags.join("")}</div>`;
}
function liveScoreboard(g) {
  const user = liveUserSide(g);
  const innings = Math.max(9, g.inning);
  const cell = (side, i) => (side.line[i] === undefined ? "" : side.line[i]);
  const short = t => esc(t.name.split(" ")[1] || t.name);
  const row = side => `<tr class="${side === user ? "is-user" : ""}"><th>${short(side.team)}</th>${Array.from({ length: innings }, (_, i) => `<td>${cell(side, i)}</td>`).join("")}<td class="lv-r">${side.runs}</td><td>${side.hits}</td></tr>`;
  const cnt = g.count || { b: 0, s: 0 };
  const dots = (n, max, cls) => Array.from({ length: max }, (_, i) => `<span class="lv-dot ${cls} ${i < n ? "on" : ""}"></span>`).join("");
  return `<div class="table-wrap lv-score"><table><tr><th>${g.over ? "경기 종료" : `${g.inning}회${g.top ? "초" : "말"}`}</th>${Array.from({ length: innings }, (_, i) => `<th>${i + 1}</th>`).join("")}<th>R</th><th>H</th></tr>${row(g.away)}${row(g.home)}</table></div>
    <div class="lv-bso"><span>B ${dots(g.paOn ? cnt.b : 0, 3, "b")}</span><span>S ${dots(g.paOn ? cnt.s : 0, 2, "s")}</span><span>O ${dots(g.outs, 2, "o")}</span></div>`;
}
function liveOffenseTable(g) {
  const bat = liveBatSide(g);
  const cur = liveCurBatter(g);
  return `<div class="lv-box-title">${esc(bat.team.name)} 공격</div><div class="table-wrap"><table class="lv-mini">
    <thead><tr><th class="ta-left">타순</th><th>포지션</th><th>타</th><th>오늘</th><th>타율</th><th>홈런</th><th>타점</th></tr></thead>
    <tbody>${bat.order.map((p, i) => { const l = liveBatLine(bat, p), s = liveSeasonBat(p, l); return `<tr class="${p === cur ? "is-cur" : ""}"><td class="ta-left">${i + 1} ${esc(p.name)}</td><td>${liveDefKo(bat, p)}</td><td>${liveHand(p)}</td><td>${l.ab}-${l.h}${l.hr ? ` ${l.hr}홈런` : ""}</td><td>${s.avg}</td><td>${s.hr}</td><td>${s.rbi}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function livePlayerCards(g) {
  if (g.over) return "";
  const bat = liveBatSide(g), fld = liveFieldSide(g);
  const b = liveCurBatter(g), rec = liveCurRec(fld), l = liveBatLine(bat, b);
  const s = liveSeasonBat(b, l);
  const limit = livePitchLimit(rec);
  const sc = v => toScale20To80(v || 50);
  return `<div class="lv-card">
      <div class="lv-card-h">투수 · ${liveThrow(rec.p)}투 <b>${esc(rec.p.name)}</b> ${staminaBarHtml({ fatigue: Math.min(100, (rec.startFatigue || 0) + pitchFatigueGain(rec.p, rec.pitches)) }, true)}</div>
      <div class="lv-card-l">오늘 ${ipText(rec.outs)} 이닝 ${rec.h}피안타 ${rec.er}실점 ${rec.bb}볼넷 ${rec.k}삼진 · <span class="${rec.pitches >= limit ? "res-loss" : rec.pitches >= limit - 15 ? "warn-text" : ""}">투구 ${rec.pitches}/${limit}</span></div>
      <div>${liveRatingChip("구위", sc(rec.p.stuff))}${liveRatingChip("무브", sc(rec.p.movement))}${liveRatingChip("제구", sc(rec.p.control))}${liveRatingChip("체력", sc(rec.p.stamina))}<span class="lv-chip">${rec.p.velocity || "-"}km</span></div>
    </div>
    <div class="lv-card">
      <div class="lv-card-h">타자 · ${liveHand(b)}타 <b>${esc(b.name)}</b> <span class="sub-info">${bat.idx % 9 + 1}번 ${liveDefKo(bat, b)}</span></div>
      <div class="lv-card-l">시즌 ${s.avg} / ${s.obp} / OPS ${s.ops} · 오늘 ${l.ab}타수 ${l.h}안타${l.rbi ? ` ${l.rbi}타점` : ""}</div>
      <div>${liveRatingChip("컨택", sc(b.contact))}${liveRatingChip("파워", sc(b.power))}${liveRatingChip("선구", sc(b.eye))}${liveRatingChip("스피드", sc(b.speed))}${liveRatingChip("도루", sc(b.steal))}</div>
    </div>`;
}
function livePitchSeq(g) {
  const seq = g.paOn ? g.seq : (g.lastSeq || []);
  return `<div class="lv-box-title">투구 내용 ${g.paOn ? "(현재 타석)" : "(직전 타석)"}</div>
    <div class="lv-seq">${seq.length ? seq.map(x => `<div class="lv-seq-i ${x.res === "볼" ? "is-ball" : x.res === "타격" || x.res === "번트" ? "is-play" : "is-strike"}"><span>${x.n}</span><b>${esc(x.res)}</b><span>${esc(x.type)} ${x.velo}km</span><span>${x.b}-${x.s}</span></div>`).join("") : `<div class="sub-info">아직 던진 공이 없습니다.</div>`}</div>`;
}
function liveQuickBox(g, side) {
  return `<div class="lv-box-title">${esc(side.team.name)}</div><div class="table-wrap"><table class="lv-mini"><thead><tr><th class="ta-left">선수</th><th>타수</th><th>득점</th><th>안타</th><th>타점</th><th>볼넷</th><th>삼진</th></tr></thead>
    <tbody>${side.order.map(p => { const l = liveBatLine(side, p); return `<tr><td class="ta-left">${esc(p.name)}</td><td>${l.ab}</td><td>${l.r}</td><td>${l.h}</td><td>${l.rbi}</td><td>${l.bb}</td><td>${l.so}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function liveControls(g) {
  const user = liveUserSide(g);
  const atk = liveBatSide(g) === user;
  const [b1, b2, b3] = g.bases;
  const btn = (fn, label, on = true, cls = "") => `<button class="lv-ctl ${cls}" ${on ? "" : "disabled"} onclick="${fn}">${label}</button>`;
  const area = atk ? "offense" : "pitching";
  const mgr = (user.team.staffList || []).find(s => s.role === "감독");
  const delegSel = `<select class="lv-deleg" onchange="liveSetOpt('${area}', this.value)"><option value="user" ${g.opts[area] === "user" ? "selected" : ""}>직접 지휘</option><option value="ai" ${g.opts[area] === "ai" ? "selected" : ""}>${esc(mgr ? mgr.name : "")} 감독에게 맡김</option></select>`;
  let tactics;
  if (g.opts[area] !== "user") {
    tactics = [`<div class="lv-deleg-note">${atk ? "공격 작전·주루·대타" : "투수 운용·수비 작전"}은 ${esc(mgr ? mgr.name : "")} 감독이 지휘합니다. 아래 시뮬레이션 버튼으로 진행하세요.</div>`];
  } else if (atk) {
    tactics = [
      btn("liveUserSwingAway()", "강공", true, "is-main"),
      btn("liveUserPitch('take')", "공 하나 기다리기"),
      btn("liveUserPitch('bunt')", "희생번트", g.outs < 2 && (b1 || b2)),
      btn("liveUserPitch('buntHit')", "기습번트"),
      btn("liveUserPitch('hitrun')", "히트앤드런", b1 && !b2),
      btn("liveUserPitch('squeeze')", "스퀴즈", b3 && g.outs < 2),
      btn("liveUserPitch('steal2')", "2루 도루", b1 && !b2),
      btn("liveUserPitch('steal3')", "3루 도루", b2 && !b3),
      btn("liveUserPitch('double')", "더블 스틸", b1 && b2 && !b3),
      btn("liveOpenPicker('PH')", "대타", true, livePicker === "PH" ? "is-on" : ""),
      btn("liveOpenPicker('PR')", "대주자", !!(b1 || b2 || b3), livePicker === "PR" ? "is-on" : "")
    ];
  } else {
    tactics = [
      btn("liveUserPitch('normal')", "정면 승부 (1구)", true, "is-main"),
      btn("liveUserPitch('around')", "피해가기 (1구)", true, "is-main"),
      btn("liveTactic('IBB')", "고의4구", !(b1 && b2 && b3)),
      btn("liveTactic('PICK')", b3 ? "견제 (3루)" : b2 ? "견제 (2루)" : b1 ? "견제 (1루)" : "견제", !!(b1 || b2 || b3)),
      btn("liveTactic('VISIT')", "마운드 방문", liveCanVisit(g)),
      btn("liveOpenPicker('PITCH')", "투수 교체", true, livePicker === "PITCH" ? "is-on" : ""),
      btn("liveOpenPicker('DEF')", "대수비", true, livePicker === "DEF" ? "is-on" : ""),
      btn("liveOpenPicker('SWAP')", "수비 교체", true, livePicker === "SWAP" ? "is-on" : ""),
      g.notice.startsWith("투수 교체") ? btn("liveTactic('KEEP')", "그대로 간다") : ""
    ];
  }
  return `<div class="lv-box-title lv-ctl-head"><span>작전 (${atk ? "공격" : "수비"}) · 공 하나마다 지시</span>${delegSel}</div>
    ${!atk ? liveVisitPanelHtml(g) : ""}
    <div class="lv-ctls">${tactics.join("")}</div>
    <div class="lv-box-title">시뮬레이션</div>
    <div class="lv-sims">
      ${btn("liveRun('pitch')", "1구")}${btn("liveRun('pa')", "1타석")}${btn("liveRun('out')", "아웃 1개")}
      ${btn("liveRun('half')", atk ? "이번 공격 끝까지" : "이번 수비 끝까지")}${btn("liveRun('inning')", "이닝 끝까지")}${btn("liveRun('key')", "승부처까지")}
      ${btn("liveRun('end')", "경기 끝까지", true, "is-wide")}
    </div>`;
}
function livePickerHtml(g) {
  const user = liveUserSide(g);
  if (livePicker === "PH") {
    const bench = user.team.roster.filter(p => p.level === "1군" && !isPitcherPos(p.pos) && !user.used.has(p.id));
    return bench.length ? bench.sort((a, c) => batterOvr(c) - batterOvr(a)).map(p =>
      `<button class="lv-pick" onclick="livePick('${p.id}')"><b>${esc(p.name)}</b> <span class="sub-info">${posKorean(p)} · ${liveHand(p)}타 · 타율 ${liveSeasonBat(p).avg}</span>
       <span>${liveRatingChip("컨택", toScale20To80(p.contact))}${liveRatingChip("파워", toScale20To80(p.power))}${liveRatingChip("선구", toScale20To80(p.eye))}</span></button>`).join("")
      : `<div class="sub-info">벤치에 남은 야수가 없습니다.</div>`;
  }
  if (livePicker === "PR") {
    const bench = user.team.roster.filter(p => p.level === "1군" && !isPitcherPos(p.pos) && !user.used.has(p.id)).sort((a, c) => (c.speed || 50) - (a.speed || 50));
    const bases = g.bases.map((r, i) => (r ? i : -1)).filter(i => i >= 0);
    if (liveBatSide(g) !== user || !bases.length) return `<div class="sub-info">지금은 바꿀 주자가 없습니다.</div>`;
    if (!bench.length) return `<div class="sub-info">벤치에 남은 야수가 없습니다.</div>`;
    return bases.map(i => `<div class="lv-pick-head">${i + 1}루 주자 <b>${esc(g.bases[i].p.name)}</b> <span class="sub-info">주력 ${toScale20To80(g.bases[i].p.speed || 50)}</span> → 대주자</div>` + bench.map(p =>
      `<button class="lv-pick" onclick="livePickRunner(${i},'${p.id}')"><b>${esc(p.name)}</b> <span class="sub-info">${posKorean(p)} · 도루 ${(p.stats && p.stats.sb) || 0}</span>
       <span>${liveRatingChip("주력", toScale20To80(p.speed || 50))}${liveRatingChip("수비", toScale20To80(Math.round(((p.glove || 50) + (p.range || 50) + (p.arm || 50)) / 3)))}</span></button>`).join("")).join("");
  }
  if (livePicker === "SWAP") {
    if (liveBatSide(g) === user) return `<div class="sub-info">수비 교체는 수비할 때 쓸 수 있어요.</div>`;
    const ps = user.order;
    const fit = (p, pos) => pos === "DH" ? "-" : toScale20To80(Math.max(20, p.pos === pos ? 99 : ((p.posRatings || {})[pos] || 0)));
    const opt = (sel) => ps.map(p => `<option value="${esc(String(p.id))}" ${String(p.id) === String(sel) ? "selected" : ""}>${posKorean({ pos: liveDefPos(user, p) })} · ${esc(p.name)}</option>`).join("");
    const a = ps.find(p => String(p.id) === String(liveSwapSel[0])) || ps[0];
    const b = ps.find(p => String(p.id) === String(liveSwapSel[1]) && p !== a) || ps.find(p => p !== a);
    liveSwapSel = [a.id, b.id];
    const pa = liveDefPos(user, a), pb = liveDefPos(user, b);
    return `<div class="lv-pick-head">두 선수의 수비 위치를 서로 바꿉니다</div>
      <div class="lv-swap-row"><select id="liveSwapA" onchange="liveSwapSel[0]=this.value;renderLiveGame()">${opt(a.id)}</select><span>⇄</span><select id="liveSwapB" onchange="liveSwapSel[1]=this.value;renderLiveGame()">${opt(b.id)}</select></div>
      <div class="sub-info">${esc(a.name)} → ${posKorean({ pos: pb })} (수비 ${fit(a, pb)}) · ${esc(b.name)} → ${posKorean({ pos: pa })} (수비 ${fit(b, pa)})</div>
      <button class="btn-main mt-6" onclick="liveDoSwap()">위치 바꾸기</button>`;
  }
  if (livePicker === "DEF") {
    if (liveBatSide(g) === user) return `<div class="sub-info">대수비는 수비할 때 쓸 수 있어요.</div>`;
    const fielders = user.order.filter(p => liveDefPos(user, p) !== "DH");
    if (!fielders.find(p => String(p.id) === String(liveDefTarget))) liveDefTarget = fielders[0] && fielders[0].id;
    const tgt = fielders.find(p => String(p.id) === String(liveDefTarget));
    const pos = tgt ? liveDefPos(user, tgt) : "";
    const defOf = (p) => p.pos === pos ? 99 : ((p.posRatings || {})[pos] || 0);
    const bench = user.team.roster.filter(p => p.level === "1군" && !isPitcherPos(p.pos) && !user.used.has(p.id)).sort((a, c) => defOf(c) - defOf(a));
    const sel = `<div class="lv-pick-head">바꿀 야수 <select id="liveDefTargetSel" onchange="liveDefTarget=this.value;renderLiveGame()">${fielders.map(p => `<option value="${esc(String(p.id))}" ${p === tgt ? "selected" : ""}>${posKorean({ pos: liveDefPos(user, p) })} · ${esc(p.name)}</option>`).join("")}</select> → 대수비</div>`;
    if (!bench.length) return sel + `<div class="sub-info">벤치에 남은 야수가 없습니다.</div>`;
    return sel + bench.map(p => `<button class="lv-pick" onclick="livePickDefense('${p.id}')"><b>${esc(p.name)}</b> <span class="sub-info">${posKorean(p)} · ${liveHand(p)}타 · 타율 ${liveSeasonBat(p).avg}</span>
       <span>${liveRatingChip(posKorean({ pos }) + " 수비", toScale20To80(Math.max(20, defOf(p))))}${liveRatingChip("포구", toScale20To80(p.glove || 50))}${liveRatingChip("어깨", toScale20To80(p.arm || 50))}</span></button>`).join("");
  }
  if (livePicker === "PITCH") {
    const pen = liveBullpen(g, user).sort((a, c) => (a.inRotation - c.inRotation) || pitcherOvr(c.p) - pitcherOvr(a.p));
    return pen.length ? pen.map(x => {
      const role = x.p.id === user.team.closerId ? "마무리" : x.p.id === user.team.setupId ? "셋업" : x.inRotation ? "선발진" : "불펜";
      return `<button class="lv-pick" onclick="livePick('${x.p.id}')"><b>${esc(x.p.name)}</b> <span class="sub-info">${role} · ${liveThrow(x.p)}투 · 평균자책 ${liveSeasonPit(x.p).era}${x.recentPitches ? ` · 최근3일 ${x.recentPitches}구` : ""}${x.yest ? " · 어제 등판" : ""}</span>
       <span>${liveStaminaChip(x.p)}${liveRatingChip("구위", toScale20To80(x.p.stuff))}${liveRatingChip("제구", toScale20To80(x.p.control))}${liveRatingChip("무브", toScale20To80(x.p.movement))}</span></button>`;
    }).join("") : `<div class="sub-info">남은 투수가 없습니다.</div>`;
  }
  return "";
}
// 타석 진행 중이면 방금 던진 공을 맨 위에 표시
function liveLastPitchLine(g) {
  if (!g.paOn || !g.seq.length) return "";
  const x = g.seq[g.seq.length - 1];
  return `<div class="lv-log-item is-pitch">${x.n}구 ${esc(x.type)} ${x.velo}km · <b>${esc(x.res)}</b> · ${g.count.b}볼 ${g.count.s}스트라이크</div>`;
}
function liveRenderPlay(g) {
  const picker = livePickerHtml(g);
  return `
    <div class="lvp-bar"><span>${esc(g.away.team.name)} <span class="sub-info">@</span> ${esc(g.home.team.name)}</span><span class="sub-info">${esc(g.pre ? `${g.pre.stadium} · 관중 ${g.pre.attendance.toLocaleString()}명` : "")}</span></div>
    <div class="lvg-top">${liveScoreboard(g)}</div>
    <div class="lvg-grid">
      <div class="lvg-l">${livePlayerCards(g)}${liveOffenseTable(g)}</div>
      <div class="lvg-m">${liveFieldHtml(g)}<div class="lv-box-title">시뮬레이션 결과${g.log.length > 2 ? ` <span class="sub-info">· 드래그해서 이전 기록 보기</span>` : ""}</div><div class="lv-log lv-result">${liveLastPitchLine(g)}${g.log.slice(0, 30).map(x => `<div class="lv-log-item ${x.cls}">${x.text}</div>`).join("")}</div>${g.notice ? `<div class="lv-notice">⚡ ${esc(g.notice)}</div>` : ""}${picker ? `<div class="lv-picker">${picker}</div>` : ""}${liveControls(g)}</div>${livePosModalHtml(g)}
      <div class="lvg-r">${livePitchSeq(g)}${liveQuickBox(g, g.away)}${liveQuickBox(g, g.home)}</div>
    </div>`;
}
function liveRenderPost(g) {
  const box = liveBuildBox(g);
  const user = liveUserSide(g);
  const won = user.runs > liveOther(g, user).runs, tie = g.home.runs === g.away.runs;
  const innings = Math.max(9, g.inning);
  const cell = (side, i) => (side.line[i] === undefined ? (side === g.home && i === g.inning - 1 && g.home.runs > g.away.runs ? "X" : "") : side.line[i]);
  const tRow = side => `<tr><th class="ta-left">${esc(side.team.name)}</th>${Array.from({ length: innings }, (_, i) => `<td>${cell(side, i)}</td>`).join("")}<td class="lv-r">${side.runs}</td><td>${side.hits}</td></tr>`;
  const batTbl = side => {
    const lines = [...side.bat.values()].filter(l => l.ab + l.bb > 0 || side.order.includes(l.p));
    const tot = lines.reduce((a, l) => { ["ab", "r", "h", "rbi", "bb", "so"].forEach(k => { a[k] += l[k] || 0; }); return a; }, { ab: 0, r: 0, h: 0, rbi: 0, bb: 0, so: 0 });
    const notes = [];
    const list = (k, lbl) => { const xs = lines.filter(l => l[k]); if (xs.length) notes.push(`<b>${lbl}:</b> ${xs.map(l => `${esc(l.p.name)}${l[k] > 1 ? ` ${l[k]}` : ""}`).join(", ")}`); };
    list("d2", "2루타"); list("d3", "3루타"); list("hr", "홈런"); list("sb", "도루"); list("cs", "도루자");
    return `<div class="lvb-title">${esc(side.team.name)} 타격</div><div class="table-wrap"><table class="lvb-tbl"><thead><tr><th class="ta-left">선수</th><th>타수</th><th>득점</th><th>안타</th><th>타점</th><th>볼넷</th><th>삼진</th><th>타율</th><th>홈런</th></tr></thead>
      <tbody>${lines.map(l => { const s = liveSeasonBat(l.p, l); return `<tr><td class="ta-left">${l.starter === false ? "└ " : ""}${esc(l.p.name)} <span class="sub-info">${liveDefKo(side, l.p)}</span></td><td>${l.ab}</td><td>${l.r}</td><td>${l.h}</td><td>${l.rbi}</td><td>${l.bb}</td><td>${l.so}</td><td>${s.avg}</td><td>${s.hr}</td></tr>`; }).join("")}
      <tr class="fin-total"><td class="ta-left"><b>합계</b></td><td>${tot.ab}</td><td>${tot.r}</td><td>${tot.h}</td><td>${tot.rbi}</td><td>${tot.bb}</td><td>${tot.so}</td><td></td><td></td></tr></tbody></table></div>
      ${notes.length ? `<div class="lvb-notes">${notes.join("<br>")}</div>` : ""}`;
  };
  const pitTbl = side => {
    const recs = side.pitchers;
    const bp = box.sides[side.team.id].pitchers;
    return `<div class="lvb-title">${esc(side.team.name)} 투구</div><div class="table-wrap"><table class="lvb-tbl"><thead><tr><th class="ta-left">투수</th><th>이닝</th><th>피안타</th><th>실점</th><th>볼넷</th><th>삼진</th><th>피홈런</th><th>투구수</th><th>스트라이크</th><th>평균자책</th></tr></thead>
      <tbody>${recs.map((r, i) => { const d = bp[i] || {}; const tag = d.w ? " <b class='money-pos'>승</b>" : d.l ? " <b class='res-loss'>패</b>" : d.sv ? " <b>세</b>" : d.hld ? " <b>홀</b>" : ""; return `<tr><td class="ta-left">${esc(r.p.name)}${tag}</td><td>${ipText(r.outs)}</td><td>${r.h}</td><td>${r.er}</td><td>${r.bb}</td><td>${r.k}</td><td>${r.hr}</td><td>${r.pitches}</td><td>${r.strikes || 0}</td><td>${liveSeasonPit(r.p, r).era}</td></tr>`; }).join("")}</tbody></table></div>`;
  };
  return `
    <div class="lvb-head">
      <div class="lvb-match">${esc(g.away.team.name)} <span class="sub-info">@</span> ${esc(g.home.team.name)}</div>
      <div class="sub-info">${g.ctx.postseason ? "포스트시즌" : formatGameDateLabel(state.seasonYear, state.gamesPlayed)}${g.pre ? ` · 관중 ${g.pre.attendance.toLocaleString()}명` : ""}</div>
      <div class="lv-final ${tie ? "" : won ? "is-win" : "is-loss"}">${tie ? "무승부" : won ? "승리!" : "패배"} ${g.away.runs} : ${g.home.runs}</div>
      ${box.tie ? "" : `<div class="sub-info">승 ${esc(box.wName)} · 패 ${esc(box.lName)}${box.svName ? ` · 세 ${esc(box.svName)}` : ""}</div>`}
    </div>
    <div class="table-wrap lv-score lvb-line"><table><tr><th></th>${Array.from({ length: innings }, (_, i) => `<th>${i + 1}</th>`).join("")}<th>R</th><th>H</th></tr>${tRow(g.away)}${tRow(g.home)}</table></div>
    <div class="lvb-grid"><div>${batTbl(g.away)}${pitTbl(g.away)}</div><div>${batTbl(g.home)}${pitTbl(g.home)}</div></div>
    <details class="lvb-log"><summary>경기 로그</summary><div class="lv-log">${g.log.map(x => `<div class="lv-log-item ${x.cls}">${x.text}</div>`).join("")}</div></details>
    <button class="btn-main btn-block lv-big lvb-done" onclick="liveFinish()">결과 저장하고 돌아가기</button>`;
}
function renderLiveGame() {
  const g = live;
  if (!g) return;
  if (g.over) g.phase = "post";
  const scr = byId("liveGameScreen");
  if (scr) scr.dataset.phase = g.phase || "play";
  setHtml("liveGameBody", g.phase === "pre" ? liveRenderPre(g) : g.phase === "lineup" ? liveRenderLineupPick(g) : g.phase === "post" ? liveRenderPost(g) : liveRenderPlay(g));
  fitLiveResultBox();
}
// 시뮬레이션 결과: 최근 2줄만 보이게 높이를 맞추고 나머지는 드래그(스크롤)로
function fitLiveResultBox() {
  const box = document.querySelector("#liveGameBody .lv-result");
  if (!box) return;
  const items = box.children;
  if (items.length <= 2) { box.style.maxHeight = ""; return; }
  const top = box.getBoundingClientRect().top;
  box.style.maxHeight = `${Math.ceil(items[1].getBoundingClientRect().bottom - top) + 2}px`;
  box.scrollTop = 0;
}


function toggleLiveGameMode(on) {
  state.liveGameMode = Boolean(on);
  saveToStorage();
  renderAll();
}

/* ==================== 실제 로스터 CSV 불러오기 ==================== */
// 엑셀에서 'CSV UTF-8' 또는 'CSV (쉼표로 분리)'로 저장한 파일을 읽어 새 리그를 만듦.
// 파일에 나온 구단은 로스터 전체를 교체하고, 안 나온 구단은 가상 선수 그대로 둠.

const ROSTER_CSV_HEADERS = [
  "구단", "이름", "등번호", "포지션", "생년월일", "투타", "국적", "연봉(만원)", "구분",
  "타석", "타율", "출루율", "장타율", "홈런", "삼진", "볼넷", "도루",
  "이닝", "평균자책", "선발", "탈삼진", "볼넷허용", "피홈런", "구속"
];

// 구단 이름 인식 (게임 이름·실제 이름 모두)
const ROSTER_TEAM_ALIASES = [
  ["히어로즈", "키움", "kiwoom"],
  ["트윈스", "lg", "엘지"],
  ["베어스", "두산", "doosan"],
  ["위즈", "kt", "케이티"],
  ["랜더스", "ssg", "에스에스지"],
  ["이글스", "한화", "hanwha"],
  ["라이온즈", "삼성", "samsung"],
  ["타이거즈", "kia", "기아"],
  ["자이언츠", "롯데", "lotte"],
  ["다이노스", "nc", "엔씨"]
];

// 성적 → 능력치 환산 기준 (KBO 리그 평균 / 표준편차 근사치 — 필요하면 숫자만 고치면 됨)
const STAT_BASELINE = {
  avg: [0.265, 0.030], iso: [0.125, 0.050], kPct: [0.180, 0.050], bbPct: [0.090, 0.030], sbRate: [0.020, 0.025],
  pK: [0.190, 0.045], pBB9: [3.6, 1.0], pHR9: [0.85, 0.30], era: [4.30, 1.20], ipPerGs: [5.2, 0.8]
};

function rosterTeamIndex(raw) {
  const s = String(raw || "").toLowerCase().replace(/\s/g, "");
  if (!s) return -1;
  for (let i = 0; i < DEFAULT_TEAM_PRESETS.length; i++) {
    if (DEFAULT_TEAM_PRESETS[i].name.replace(/\s/g, "") === s) return i;
  }
  for (let i = 0; i < ROSTER_TEAM_ALIASES.length; i++) {
    if (ROSTER_TEAM_ALIASES[i].some(a => s === a || s.includes(a))) return i;
  }
  return -1;
}

function parseCsv(text) {
  const src = String(text || "").replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] || "";
  const delim = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? "\t" : ",";
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ""));
}

// "연봉(만원)" → "연봉", 공백 제거
const normHeader = h => String(h || "").replace(/\(.*?\)/g, "").replace(/\s/g, "").trim();

function numOrNull(v) {
  const s = String(v ?? "").replace(/,/g, "").trim();
  if (s === "" || s === "-") return null;
  // 이닝 "123 2/3" 또는 "123.2"(=123⅔) 표기 모두 처리
  const frac = /^(\d+)\s+([12])\/3$/.exec(s);
  if (frac) return Number(frac[1]) + Number(frac[2]) / 3;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseInnings(v) {
  const s = String(v ?? "").trim();
  const dot = /^(\d+)\.([12])$/.exec(s);
  if (dot) return Number(dot[1]) + Number(dot[2]) / 3;
  return numOrNull(v);
}

// 평균 대비 몇 표준편차인지 → 20~99 능력치 (표본이 적으면 평균 쪽으로 당김)
function statToRating(value, [mean, sd], reliability, invert = false, base = 55) {
  if (value === null || !Number.isFinite(value)) return null;
  const z = ((invert ? mean - value : value - mean) / sd) * reliability;
  return clampInt(Math.round(base + 11 * Math.max(-3.2, Math.min(3.2, z))), 20, 99, base);
}

function parseHands(raw) {
  const s = String(raw || "").replace(/\s/g, "");
  const out = {};
  const t = /([좌우])(투|언)/.exec(s);
  if (t) { out.throws = t[1] === "좌" ? "L" : "R"; out.under = t[2] === "언"; }
  if (/양타/.test(s)) out.bats = "S";
  else {
    const b = /([좌우])타/.exec(s);
    if (b) out.bats = b[1] === "좌" ? "L" : "R";
  }
  // 영문 표기 R/L, L/R 등
  const en = /^([RL])[\/-]?([RLS])$/i.exec(s);
  if (en) { out.throws = en[1].toUpperCase(); out.bats = en[2].toUpperCase(); }
  return out;
}

function parseRosterPos(raw, row) {
  const s = String(raw || "").trim().toUpperCase();
  const map = { "투수": "P", "포수": "C", "1루수": "1B", "2루수": "2B", "3루수": "3B", "유격수": "SS", "좌익수": "LF", "중견수": "CF", "우익수": "RF", "지명타자": "DH", "내야수": "IF", "외야수": "OF", "선발": "SP", "불펜": "RP", "중계": "RP", "마무리": "CP" };
  let p = map[String(raw || "").trim()] || s;
  if (p === "P") {
    const gs = numOrNull(row["선발"]) || 0;
    const ip = parseInnings(row["이닝"]) || 0;
    p = gs >= 5 && ip / Math.max(1, gs) >= 3.5 ? "SP" : "RP";
  }
  return normalizePos(p);
}

// 한 줄 → 선수 객체 (생성기로 기본 틀을 만든 뒤 파일 값으로 덮어씀)
function buildPlayerFromRosterRow(row, team, idx, usedNames, seasonYear) {
  normalizeRosterRatingCols(row);
  const pos = parseRosterPos(row["포지션"], row);
  const pitcher = isPitcherPos(pos);
  const p = generatePlayer(pos, usedNames, idx, team);

  const name = String(row["이름"] || "").trim();
  if (name) p.name = name;
  const num = numOrNull(row["등번호"]);
  if (num !== null && num >= 0 && num <= 200) p.number = Math.round(num);
  else if (isHashJersey(row["등번호"])) p.number = JERSEY_HASH;
  if (/^0\d$/.test(String(row["등번호"] ?? "").trim())) p.number = String(row["등번호"]).trim();

  const bd = /^(\d{4})[-./]?(\d{1,2})?[-./]?(\d{1,2})?/.exec(String(row["생년월일"] || "").trim());
  if (bd) {
    const y = Number(bd[1]);
    p.birthDate = `${y}-${String(bd[2] || 1).padStart(2, "0")}-${String(bd[3] || 1).padStart(2, "0")}`;
    p.age = clampInt(seasonYear - y, 18, 46, p.age);
  }

  const hands = parseHands(row["투타"]);
  if (hands.throws) { p.throws = hands.throws; p.armSlot = hands.under ? "UNDER" : "OVER"; }
  if (hands.bats) p.bats = hands.bats;

  const nat = String(row["국적"] || "").trim();
  if (nat) {
    p.nationality = /^(한국|대한민국|kor|korea)$/i.test(nat) ? "대한민국" : nat;
    p.isForeign = p.nationality !== "대한민국";
    if (p.isForeign) p.military = "해당 없음";
  } else {
    p.nationality = "대한민국";
    p.isForeign = false;
    p.military = p.age >= 28 ? "군필" : "미필";
  }

  const grade = String(row["구분"] || "").trim();
  const status = String(row["신분"] || "").trim();
  if (status) p.isDevelopmental = /육성/.test(status);
  if (grade) {
    if (!status || /육성/.test(grade)) p.isDevelopmental = /육성/.test(grade) || /육성/.test(status);
    p.level = /군보류|군입대|상무/.test(grade) ? "군보류" : /^IL|부상자/i.test(grade) ? "IL" : /1군/.test(grade) && !p.isDevelopmental ? "1군" : "2군";
    p.squad = p.level === "1군" ? "FIRST" : "SECOND";
  } else if (p.isDevelopmental) {
    p.level = "2군"; p.squad = "SECOND";
  } else {
    p._autoLevel = true;
  }

  if (pitcher) {
    if (!applyPitchingStats(p, row, pos)) {
      // 1군 기록 없음(신인·2군): 조금 낮게
      ["stuff", "movement", "control"].forEach(k => { p[k] = clampInt(p[k] - 6, 20, 99, 45); });
    }
    const velo = numOrNull(row["구속"]);
    p.velocity = velo !== null ? clampInt(Math.round(velo), 125, 165, 145) : clampInt(Math.round(145 + (p.stuff - 55) / 11 * 2.5), 135, 160, 145);
    p.pitches = normalizePitches(null, p.stuff, true);
    if (pos === "RP" && (numOrNull(row["세이브"]) || 0) >= 10) p.pos = "CP";
  } else {
    if (!applyBattingStats(p, row, pos)) {
      ["contact", "power", "eye", "avoidK"].forEach(k => { p[k] = clampInt(p[k] - 6, 20, 99, 45); });
      p.gap = Math.round((p.contact + p.power) / 2);
    }
  }
  const reg = normalizeRegionName(row["출신지역"], row["출신고"] || row["고교"] || row["이름"]);
  if (REGIONS.includes(reg) || reg === "-") p.birthRegion = reg;
  if (row["출신고교"]) p.highSchool = String(row["출신고교"]).trim();
  rosterBlankOrigin(p, row);
  rosterApplyBirthPlace(p, row);
  if (row["출신대학"] !== undefined && row["출신대학"] !== "") p.college = registerCollege(String(row["출신대학"]).trim());
  const cy = numOrNull(row["계약기간"]);

  // 능력치 직접 지정 칸(영문 키: contact, power, stuff, potential ...)이 있으면 공식보다 우선
  Object.keys(row).forEach(key => {
    if (key in p && typeof p[key] === "number" && !["number", "age", "salaryWon"].includes(key)) {
      const v = numOrNull(row[key]);
      if (v !== null) p[key] = key === "velocity" ? clampInt(v, 125, 165, 145) : key === "gbfb" ? clampInt(v, -50, 50, 0) : clampInt(v, 20, 99, 55);
    }
  });

  const cur = pitcher ? (p.stuff + p.movement + p.control) / 3 : (p.contact + p.power + p.eye + p.avoidK) / 4;
  if (numOrNull(row.potential) === null) {
    p.potential = clampInt(Math.round(cur + Math.max(0, 27 - p.age) * 2.5 + rand(0, 5)), 20, 99, 55);
  }
  if (!pitcher && !(numOrNull(row["실책"]) !== null && numOrNull(row["경기"]))) p.posRatings = createDefaultPosRatings(pos, false, 55);
  p.eyeSpeed = Math.round((p.eye + p.speed) / 2);
  p.pitching = Math.round((p.stuff + p.movement + p.control) / 3);
  p.role = !pitcher ? "" : p.pos === "SP" ? "선발" : p.pos === "CP" ? "마무리" : "추격조";
  p.prefTask = pitcher ? normalizePrefTask(p) : `${pos} 주전 출전`;

  const salMan = numOrNull(row["연봉"]);
  // 외국인: 1만 이상이면 달러(예 1700000), 그보다 작으면 만 달러(예 170) / 국내: 만원
  const salWon = salMan === null || salMan <= 0 ? null
    : p.isForeign ? (salMan >= 10000 ? salMan * USD_KRW : salMan * 10000 * USD_KRW) : salMan * 10000;
  p.salaryWon = salWon !== null ? Math.max(MIN_SALARY_WON, roundSalaryFor(p, salWon)) : calcInitialSalaryWon(p, p.level === "1군");
  const sy = numOrNull(row["입단연도"] ?? row["입단"]);
  p.startYear = sy !== null && sy > 1980 ? Math.round(sy) : deriveCareerStart(p);
  p.serviceDays = Math.max(0, seasonYear - p.startYear) * rand(60, 130);
  enforceThrowRule(p);
  p.contract = { years: cy ? clampInt(cy, 1, 6, 1) : 1, salary: p.salaryWon, option: null };
  applyRosterExtraFields(p, row);
  takeRowPersonCode(p, row, "P");
  return p;
}



/* ==================== 로스터 엑셀(.xlsx) 양식: 팀별 탭 + 자유계약 탭, 선수·코치 함께 ==================== */
const ROSTER_GRADE_TEAM = ["1군", "2군", "IL", "군보류", "1군 코치", "2군 코치"];
const ROSTER_STATUS_LIST = ["정식선수", "육성선수"];
const ROSTER_GRADE_FA = ["자유계약 선수", "자유계약 코치"];
const ROSTER_POS_LIST = ["SP", "RP", "CP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];
const ROSTER_HAND_LIST = ["우투우타", "우투좌타", "우투양타", "좌투좌타", "좌투우타", "좌투양타", "우언우타", "우언좌타", "좌언좌타", "좌언우타"];
// [제목, 너비, 메모]
const ROSTER_XLSX_COLS = [
  ["코드", 9], ["구분", 11], ["이름", 10], ["신분", 9], ["등번호", 7], ["포지션", 8], ["보직(코치)", 12], ["생년월일", 12], ["투타", 10], ["국적", 12],
  ["출신지역(학교 지역)", 11], ["출생지", 8], ["출신고교", 12], ["출신대학", 12], ["입단연도", 9], ["연봉(만원·외국인 달러)", 14], ["계약기간", 8], ["코치역량(20~80)", 10],
  // 에디터 항목
  ["별명", 9], ["키(cm)", 7], ["몸무게(kg)", 8], ["선호 보직", 10], ["겸임 보직(코치·쉼표로 최대 3개)", 18], ["자동 연장(코치)", 9],
  ["병역", 11], ["복무 형태", 9], ["전역 연도", 8], ["서비스 일수", 8],
  ["계약 형태", 10], ["계약금(연봉과 같은 단위)", 12], ["인센티브(연봉과 같은 단위)", 12], ["연장 옵션(년)", 8], ["옵트아웃(년 후)", 8], ["계약 메모", 16],
  ["부상명", 12], ["부상 잔여일", 8], ["IL 종류(10/60)", 8],
  // 타격 (지난 시즌 1군)
  ["경기", 6], ["타석", 6], ["타수", 6], ["안타", 6], ["2루타", 6], ["3루타", 6], ["홈런", 6], ["타점", 6], ["득점", 6],
  ["볼넷", 6], ["몸에맞는공", 8], ["삼진", 6], ["도루", 6], ["도루실패", 7], ["병살타", 7], ["희생플라이", 8], ["실책", 6],
  // 투구 (지난 시즌 1군)
  ["등판", 6], ["선발", 6], ["이닝", 7], ["승", 5], ["패", 5], ["세이브", 7], ["홀드", 6], ["상대타자", 8], ["피안타", 7], ["피홈런", 7],
  ["볼넷허용", 8], ["사구허용", 8], ["탈삼진", 7], ["실점", 6], ["자책점", 7], ["땅볼", 6], ["뜬공", 6], ["구속", 6]
];
// 능력치 칸 [키, 제목] · 제목의 괄호 앞부분(한글)과 영문 키 둘 다 읽음
const ROSTER_RATING_COLS = [
  ["potential", "잠재력(potential)"], ["durability", "내구성(durability)"],
  ["stuff", "구위(stuff)"], ["movement", "무브먼트(movement)"], ["control", "제구(control)"], ["stamina", "체력(stamina)"], ["recovery", "회복력(recovery)"], ["hold", "견제(hold)"], ["gbfb", "땅볼/뜬공 성향(gbfb -50~50)"],
  ["contact", "컨택(contact)"], ["gap", "갭파워(gap)"], ["power", "파워(power)"], ["eye", "선구안(eye)"], ["avoidK", "삼진회피(avoidK)"], ["speed", "스피드(speed)"], ["steal", "도루능력(steal)"], ["baserun", "주루센스(baserun)"],
  ["range", "수비범위(range)"], ["glove", "포구(glove)"], ["arm", "송구(arm)"], ["catcherAbility", "포수수비(catcherAbility)"]
];
const ROSTER_PITCH_COLS = PITCH_TYPES.map(k => [k, `구종_${k}`]);
const ROSTER_POSR_COLS = FIELD_POS_LIST.map(k => [k, `수비_${k}`]);
const ROSTER_EXTRA_TAIL = [...ROSTER_RATING_COLS.map(c => [c[1], 9]), ...ROSTER_PITCH_COLS.map(c => [c[1], 8]), ...ROSTER_POSR_COLS.map(c => [c[1], 7]), ["입단·이적 기록(줄마다 연도 | 내용 | 팀)", 40]];
const ROSTER_ALL_COLS = [...ROSTER_XLSX_COLS, ...ROSTER_EXTRA_TAIL];
const ROSTER_CT_KINDS = ["보류선수", "다년 계약", "FA 계약", "육성선수"];
const ROSTER_MIL_BRANCHES = ["상무", "경찰", "현역", "사회복무"];
// 한글 능력치 제목 → 영문 키로 옮겨 적기
function normalizeRosterRatingCols(row) {
  ROSTER_RATING_COLS.forEach(([k, label]) => {
    const h = normHeader(label);
    if (String(row[k] ?? "").trim() === "" && String(row[h] ?? "").trim() !== "") row[k] = row[h];
  });
  return row;
}
const rosterCell = (row, h) => { const v = row[normHeader(h)]; return v === undefined || v === null ? "" : String(v).trim(); };
// 에디터 항목(별명·키·몸무게·선호 보직·병역·계약·부상·구종·수비·경력) → 선수 (적힌 칸만)
function applyRosterExtraFields(p, row) {
  const c = k => rosterCell(row, k), n = k => numOrNull(c(k));
  if (c("별명")) p.nickname = c("별명").slice(0, 16);
  if (n("키") !== null) p.heightCm = clampInt(n("키"), 155, 220, p.heightCm || 182);
  if (n("몸무게") !== null) p.weightKg = clampInt(n("몸무게"), 55, 145, p.weightKg || 85);
  if (isPitcherPos(p.pos) && PREF_TASKS.includes(c("선호 보직"))) p.prefTask = c("선호 보직");
  if (n("서비스 일수") !== null) p.serviceDays = clampInt(n("서비스 일수"), 0, 5000, p.serviceDays || 0);
  const mil = c("병역");
  if (mil && MILITARY_VALUES.includes(mil)) {
    p.military = p.isForeign ? "해당 없음" : mil;
    if (p.military === "복무중") {
      p.militaryBranch = ROSTER_MIL_BRANCHES.includes(c("복무 형태")) ? c("복무 형태") : (p.militaryBranch || "상무");
      const ey = n("전역 연도");
      p.militaryEndYear = ey ? Math.max(state ? state.seasonYear : GAME_START_YEAR, Math.round(ey)) : (p.militaryEndYear || (state ? state.seasonYear : GAME_START_YEAR) + 1);
      p.level = "군보류"; p.squad = "MILITARY";
    } else {
      delete p.militaryEndYear;
      if (p.level === "군보류" && !/군보류/.test(c("구분"))) { p.level = "2군"; p.squad = "SECOND"; }
    }
  }
  // 계약
  const ct = p.contract || (p.contract = { years: 1, salary: p.salaryWon, option: null });
  const unit = p.isForeign ? USD_KRW : 10000;
  const kind = c("계약 형태");
  if (kind && !p.isForeign) {
    ct.isFA = /FA/i.test(kind);
    ct.multi = /다년/.test(kind);
    if (/육성/.test(kind) && !c("신분")) p.isDevelopmental = true;
    else if (!c("신분") && !/육성/.test(kind)) p.isDevelopmental = false;
    if (/보류/.test(kind) || /육성/.test(kind)) ct.years = 1;
  }
  if (p.isDevelopmental && p.level === "1군") { p.level = "2군"; p.squad = "SECOND"; }
  if (n("계약금") !== null) ct.bonus = Math.max(0, Math.round(n("계약금") * unit / 1000000) * 1000000);
  if (n("인센티브") !== null) ct.incentiveWon = Math.max(0, Math.round(n("인센티브") * unit / 1000000) * 1000000);
  if (n("연장 옵션") !== null) ct.optYears = clampInt(n("연장 옵션"), 0, 3, 0);
  if (n("옵트아웃") !== null) { const oo = clampInt(n("옵트아웃"), 0, 9, 0); ct.optOutAfter = oo > 0 && oo < (ct.elapsed || 0) + (ct.years || 1) ? oo : 0; }
  if (row[normHeader("계약 메모")] !== undefined) ct.memo = c("계약 메모").slice(0, 60) || null;
  ct.salary = p.salaryWon;
  if (!ct.signedYear && state) ct.signedYear = state.seasonYear;
  p.underContract = (ct.years || 1) > 1;
  // 부상 / IL
  const injDays = n("부상 잔여일"), injName = c("부상명"), ilType = n("IL 종류") === 60 ? 60 : 10;
  if (p.level === "IL" || (injDays !== null && injDays > 0)) {
    const d = injDays !== null ? clampInt(injDays, 0, 400, 10) : (p.injury ? p.injury.daysLeft : 10);
    if (!p.injury) p.injury = { name: injName || "부상", part: "", daysLeft: d, total: d, rec: d > 30 ? 60 : 10, il: 0, ilLeft: 0, severe: d > 30 };
    const inj = p.injury;
    if (injName) inj.name = injName.slice(0, 30);
    inj.daysLeft = d; inj.total = Math.max(inj.total || 0, d); inj.rec = d > 30 ? 60 : 10; inj.severe = d > 30;
    if (p.level === "IL") { const prevIl = inj.il; inj.il = ilType; if (prevIl !== ilType || !(inj.ilLeft >= 0)) inj.ilLeft = IL_MIN_DAYS[ilType]; if (!inj.ilFrom) inj.ilFrom = "2군"; }
  } else if (injDays === 0 && p.injury && p.level !== "IL") p.injury = null;
  // 구종
  if (ROSTER_PITCH_COLS.some(([, h]) => c(h) !== "")) {
    const pt = createEmptyPitches();
    ROSTER_PITCH_COLS.forEach(([k, h]) => { const v = n(h); pt[k] = v === null || v <= 0 ? 0 : clampInt(v, 20, 99, 50); });
    p.pitches = pt;
  }
  // 포지션별 수비
  if (ROSTER_POSR_COLS.some(([, h]) => c(h) !== "")) {
    p.posRatings = { ...(p.posRatings || {}) };
    ROSTER_POSR_COLS.forEach(([k, h]) => { const v = n(h); if (v !== null) p.posRatings[k] = clampInt(v, 20, 99, 40); });
  }
  // 입단·이적 기록
  const cl = c("입단·이적 기록");
  if (cl) { const parsed = parseCareerLogText(cl.replace(/\s*;\s*/g, "\n")); if (parsed && parsed.length) p.careerLog = parsed; }
}
function applyCoachExtraFields(s, row) {
  const c = k => rosterCell(row, k), n = k => numOrNull(c(k));
  if (c("별명")) s.nickname = c("별명").slice(0, 16);
  if (n("키") !== null) s.heightCm = clampInt(n("키"), 155, 220, s.heightCm || 180);
  if (n("몸무게") !== null) s.weightKg = clampInt(n("몸무게"), 55, 150, s.weightKg || 80);
  if (STAFF_PREF_TASKS.includes(c("선호 보직"))) s.prefTask = c("선호 보직");
  const sub = c("겸임 보직");
  if (row[normHeader("겸임 보직")] !== undefined && typeof setSubs === "function") {
    const list = sub.split(/[,，·\/]+/).map(x => STAFF_ROLE_RENAMES[x.trim()] || x.trim()).filter(r => SUB_ROLE_OPTIONS.includes(r));
    setSubs(s, s.role === "감독" || s.role === GM_ROLE ? [] : list);
  }
  const ae = c("자동 연장");
  if (ae) s.autoExtend = !/아니|안\s*함|no|false|x/i.test(ae);
}

const xmlEsc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function xlsxColName(i) { let s = ""; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
// 압축 없는(store) ZIP
function zipStore(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  files.forEach(f => {
    const name = enc.encode(f.name), data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  });
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
function xlsxSheetXml(rows, opts = {}) {
  const cols = opts.widths ? `<cols>${opts.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${opts.textCols && opts.textCols.includes(i) ? ' style="2"' : ""}/>`).join("")}</cols>` : "";
  const data = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (v === "" || v === null || v === undefined) return "";
    const ref = `${xlsxColName(ci)}${ri + 1}`;
    const st = ri === 0 && opts.header ? ' s="1"' : "";
    return typeof v === "number" ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  }).join("")}</row>`).join("");
  const freeze = opts.header ? `<sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>` : "";
  // list: 배열(짧은 목록) 또는 { ref: "'시트'!$B$2:$B$1000" } (다른 탭 범위 · 255자 제한 없음)
  const dv = (opts.lists || []).length ? `<dataValidations count="${opts.lists.length}">${opts.lists.map(([col, list]) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1"${Array.isArray(list) ? "" : ' errorStyle="warning"'} errorTitle="목록에서 고르세요" error="${Array.isArray(list) ? "드롭다운 목록에 있는 값만 넣을 수 있습니다." : "고교 목록 탭에 없는 학교입니다. 새 학교면 고교 목록 탭에도 지역과 함께 적어 주세요."}" sqref="${xlsxColName(col)}2:${xlsxColName(col)}400"><formula1>${Array.isArray(list) ? `"${xmlEsc(list.join(","))}"` : xmlEsc(list.ref)}</formula1></dataValidation>`).join("")}</dataValidations>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${freeze}${cols}<sheetData>${data}</sheetData>${dv}</worksheet>`;
}
function buildXlsx(sheets) {
  const files = [];
  files.push({ name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>` });
  files.push({ name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
  files.push({ name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` });
  files.push({ name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });
  files.push({ name: "xl/styles.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E9C"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` });
  sheets.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml }));
  return zipStore(files);
}
function rosterSheetName(i) {
  const alias = ROSTER_TEAM_ALIASES[i] ? ROSTER_TEAM_ALIASES[i][1] : "";
  return `${DEFAULT_TEAM_PRESETS[i].name}${alias ? ` (${/^[a-z]+$/.test(alias) ? alias.toUpperCase() : alias})` : ""}`;
}
// 드롭다운 목록 (엑셀 목록은 255자 제한이 있어 짧은 목록만)
function rosterXlsxLists(head) {
  const ci = name => head.indexOf(name);
  return grades => [[ci("구분"), grades], [ci("신분"), ROSTER_STATUS_LIST], [ci("포지션"), ROSTER_POS_LIST], [ci("보직(코치)"), [...ALL_STAFF_ROLES]], [ci("투타"), ROSTER_HAND_LIST], [ci("국적"), NATIONALITIES], [ci("출신지역(학교 지역)"), ["-", ...REGIONS]], [ci("출생지"), ["해외", ...REGIONS]],
    [ci("선호 보직"), [...PREF_TASKS, ...STAFF_PREF_TASKS]], [ci("자동 연장(코치)"), ["예", "아니오"]], [ci("병역"), MILITARY_VALUES], [ci("복무 형태"), ROSTER_MIL_BRANCHES],
    [ci("계약 형태"), ROSTER_CT_KINDS], [ci("IL 종류(10/60)"), ["10", "60"]], [ci("출신고교"), { ref: "'고교 목록'!$B$2:$B$2000" }], [ci("출신대학"), { ref: "'대학 목록'!$A$2:$A$500" }]].filter(x => x[0] >= 0);
}
function downloadRosterTemplate() {
  const head = ROSTER_ALL_COLS.map(c => c[0]);
  const widths = ROSTER_ALL_COLS.map(c => c[1]);
  const ci = name => head.indexOf(name);
  const textCols = ["코드", "생년월일", "이름", "등번호", "출신고교", "출신대학", "별명", "계약 메모"].map(ci);
  const listsFor = rosterXlsxLists(head);
  const guide = [
    ["KBO GM 로스터 양식 안내"],
    [""],
    ["0. '코드' 칸은 게임이 붙인 선수(P00001)·코치(C00001) 고유 코드입니다. 덮어쓰기 때 코드로 같은 사람을 찾으니 지우거나 바꾸지 마세요. 새 사람은 비워 두면 자동으로 붙습니다."],
    ["1. 팀마다 탭이 하나씩 있습니다. 선수와 코치를 같은 탭에 적고, 맨 앞 '구분' 칸의 드롭다운에서 소속을 고릅니다."],
    ["   선수: 1군 / 2군 / 군보류   ·   코치: 1군 코치 / 2군 코치"],
    ["   선수 신분은 '신분' 칸에서 고릅니다: 정식선수 / 육성선수 (비우면 정식선수, 육성선수는 1군에 둘 수 없어 2군으로 들어갑니다)"],
    ["2. '자유계약선수' 탭에는 소속 없는 선수·코치를 적습니다. 구분: 자유계약 선수 / 자유계약 코치"],
    ["3. 선수는 '포지션'(SP 선발 · RP 불펜 · CP 마무리 · C · 1B · 2B · 3B · SS · LF · CF · RF · DH), 코치는 '보직(코치)'을 고릅니다."],
    ["4. 생년월일은 2000-05-12 처럼 적습니다. 연봉은 국내 선수·코치는 만원(예: 15000 = 1.5억), 외국인 선수는 달러(예: 1000000)."],
    ["5. 능력치는 지난 시즌 1군 성적으로 계산합니다. 많이 적을수록 정확하고, 비워 두면 평균 근처에서 정합니다."],
    ["   타자: 경기·타석·타수·안타·2루타·3루타·홈런·타점·득점·볼넷·몸에맞는공·삼진·도루·도루실패·병살타·희생플라이·실책"],
    ["   투수: 등판·선발·이닝(160.1 = 160⅓)·승·패·세이브·홀드·상대타자·피안타·피홈런·볼넷허용·사구허용·탈삼진·실점·자책점·땅볼·뜬공·구속"],
    ["6. 코치는 이름·보직·생년월일·출신·연봉·계약기간과 '코치역량'(20~80, 비우면 자동)만 적으면 됩니다. 지도·운영 세부 능력은 역량과 보직에 맞춰 정해집니다."],
    ["7. 선수가 모자란 팀은 가상 선수로 채우고, 코치를 적지 않은 보직은 자동으로 채웁니다. 아무것도 적지 않은 탭은 기본 로스터를 씁니다."],
    ["8. 에디터에서 고칠 수 있는 항목도 모두 적을 수 있습니다 (비우면 자동). 별명·키·몸무게·선호 보직·병역(복무중이면 복무 형태·전역 연도)·서비스 일수,"],
    ["   계약 형태·계약금·인센티브(연봉과 같은 단위)·연장 옵션·옵트아웃·계약 메모, 부상명·부상 잔여일·IL 종류(구분을 IL로), 능력치(20~99), 구종_(0=안 던짐), 수비_포지션별 숙련, 입단·이적 기록."],
    ["   코치는 선호 보직, 겸임 보직(쉼표로 최대 3개), 자동 연장(예/아니오)도 적을 수 있습니다. [현재 로스터 내보내기]로 받은 파일을 고쳐서 올리면 가장 쉽습니다."],
    ["9. '출신지역'은 출신 고교가 있는 지역(연고 기준)이고, '출생지'는 실제 태어난 곳입니다. '고교 목록' 탭에 지역별 학교를 적으면, 선수의 출신지역은 학교 지역으로 자동으로 맞춰집니다."],
    ["   '대학 목록' 탭에 대학 이름을 적으면 그 목록이 게임의 대학 목록이 됩니다. '출신대학' 칸은 이 목록에서 고르고(드롭다운), 비우면 고졸 · '해외대 졸'도 쓸 수 있습니다."],
    ["10. 실제 선수 이름이 들어간 파일은 공개 저장소(GitHub 등)에 올리지 마세요."],
    [""],
    ["예시 (아래 줄은 불러오지 않습니다)"],
    head
  ];
  // 예시 줄은 열 위치를 맞춰 다시 구성
  const ex = (obj) => head.map(h => obj[h] ?? "");
  guide.push(
    ex({ "구분": "1군", "이름": "홍길동", "신분": "정식선수", "등번호": 15, "포지션": "SS", "생년월일": "2000-05-12", "투타": "우투좌타", "국적": "대한민국", "출신지역": "서울", "출신고교": "서울고", "입단연도": 2019, "연봉(만원·외국인 달러)": 15000, "계약기간": 1, "경기": 130, "타석": 520, "타수": 455, "안타": 132, "2루타": 24, "3루타": 3, "홈런": 8, "타점": 55, "득점": 70, "볼넷": 50, "몸에맞는공": 5, "삼진": 80, "도루": 15, "도루실패": 5, "병살타": 9, "희생플라이": 4, "실책": 12 }),
    ex({ "구분": "1군", "이름": "김투수", "신분": "정식선수", "등번호": 11, "포지션": "SP", "생년월일": "1996-03-02", "투타": "우투우타", "국적": "대한민국", "출신지역": "부산", "출신고교": "부산고", "입단연도": 2015, "연봉(만원·외국인 달러)": 30000, "계약기간": 1, "등판": 28, "선발": 28, "이닝": "160.1", "승": 11, "패": 8, "상대타자": 680, "피안타": 150, "피홈런": 12, "볼넷허용": 45, "사구허용": 6, "탈삼진": 150, "실점": 70, "자책점": 62, "땅볼": 210, "뜬공": 160, "구속": 148 }),
    ex({ "구분": "1군 코치", "이름": "이코치", "등번호": 77, "보직(코치)": "타격코치", "생년월일": "1975-07-01", "국적": "대한민국", "출신지역": "대구", "출신고교": "대구고", "입단연도": 1998, "연봉(만원·외국인 달러)": 12000, "계약기간": 2, "코치역량(20~80)": 60 })
  );
  const sheets = [{ name: "안내", xml: xlsxSheetXml(guide, { widths: [14, 10, 9, 7, 8, 12, 12, 10, 12, 9, 12, 12, 9, 14] }) }];
  DEFAULT_TEAM_PRESETS.forEach((_, i) => sheets.push({ name: rosterSheetName(i), xml: xlsxSheetXml([head], { header: true, widths, textCols, lists: listsFor(ROSTER_GRADE_TEAM) }) }));
  sheets.push({ name: "자유계약선수", xml: xlsxSheetXml([head], { header: true, widths, textCols, lists: listsFor(ROSTER_GRADE_FA) }) });
  sheets.push({ name: "고교 목록", xml: xlsxSheetXml(state && state.teams ? schoolSheetRows() : [["지역", "학교명"]], { header: true, widths: [10, 18], lists: [[0, REGIONS]] }) });
  sheets.push({ name: "대학 목록", xml: xlsxSheetXml(state && state.teams ? collegeSheetRows() : [["대학명"], ...createDefaultSchools().colleges.map(c => [c])], { header: true, widths: [18] }) });
  const blob = buildXlsx(sheets);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "kbo-gm_roster_template.xlsx";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------- 현재 게임 로스터 → 엑셀 내보내기 (다시 불러오기 가능) ---------- */
const ROSTER_EXPORT_RATING_KEYS = ROSTER_RATING_COLS.map(c => c[0]);
function rosterExportStats(p) {
  const cur = p.stats && (p.stats.g || p.stats.ab || p.stats.ipOuts) ? p.stats : null;
  if (cur) return cur;
  const log = (p.seasonLog || []).filter(e => e && e.league === "1군" && e.stats);
  return log.length ? log[log.length - 1].stats : null;
}
function rosterExportHands(p) {
  const t = p.throws === "L" ? "좌" : "우", u = p.armSlot === "UNDER" ? "언" : "투";
  const b = p.bats === "S" ? "양" : p.bats === "L" ? "좌" : "우";
  return `${t}${u}${b}타`;
}
function rosterExportPlayerRow(p, grade) {
  const o = {
    "코드": p.personCode || "", "구분": grade, "이름": p.name, "신분": p.isDevelopmental ? "육성선수" : "정식선수", "등번호": isHashJersey(p.number) ? JERSEY_HASH : (p.number ?? ""), "포지션": p.pos,
    "생년월일": p.birthDate || "", "투타": rosterExportHands(p), "국적": p.nationality || "대한민국",
    "출신지역(학교 지역)": p.birthRegion || "", "출생지": p.birthPlace === "-" ? "해외" : (p.birthPlace || ""), "출신고교": p.highSchool || "", "출신대학": p.college || "", "입단연도": p.startYear || "",
    "연봉(만원·외국인 달러)": p.isForeign ? Math.round((p.salaryWon || 0) / USD_KRW) : Math.round((p.salaryWon || 0) / 10000),
    "계약기간": p.contract && p.contract.years ? p.contract.years : 1
  };
  const st = rosterExportStats(p);
  if (st) {
    if (isPitcherPos(p.pos)) {
      const outs = st.ipOuts || 0;
      if (outs > 0) Object.assign(o, {
        "등판": st.g || 0, "선발": st.gs || 0, "이닝": `${Math.floor(outs / 3)}.${outs % 3}`, "승": st.w || 0, "패": st.l || 0,
        "세이브": st.sv || 0, "홀드": st.hld || 0, "피안타": st.ha || 0, "피홈런": st.hra || 0, "볼넷허용": st.bba || 0,
        "탈삼진": st.k || 0, "자책점": st.er || 0
      });
    } else if (st.ab > 0) Object.assign(o, {
      "경기": st.g || 0, "타석": (st.ab || 0) + (st.bb || 0), "타수": st.ab || 0, "안타": st.h || 0, "2루타": st.d2 || 0, "3루타": st.d3 || 0,
      "홈런": st.hr || 0, "타점": st.rbi || 0, "득점": st.r || 0, "볼넷": st.bb || 0, "삼진": st.so || 0, "도루": st.sb || 0,
      "도루실패": st.cs || 0, "실책": st.fe || 0
    });
  }
  if (isPitcherPos(p.pos) && p.velocity) o["구속"] = Math.round(p.velocity);
  ROSTER_RATING_COLS.forEach(([k, h]) => { if (typeof p[k] === "number") o[h] = Math.round(p[k]); });
  // 에디터 항목
  const ct = p.contract || {};
  const unit = p.isForeign ? USD_KRW : 10000;
  Object.assign(o, {
    "별명": p.nickname || "", "키(cm)": p.heightCm || "", "몸무게(kg)": p.weightKg || "", "선호 보직": isPitcherPos(p.pos) ? normalizePrefTask(p) : "",
    "병역": p.military || "", "복무 형태": p.military === "복무중" ? (p.militaryBranch || "상무") : "", "전역 연도": p.military === "복무중" ? (p.militaryEndYear || "") : "",
    "서비스 일수": p.serviceDays || 0,
    "계약 형태": p.isForeign ? "" : p.isDevelopmental ? "육성선수" : ct.isFA ? "FA 계약" : ((ct.years || 1) > 1 || ct.multi) ? "다년 계약" : "보류선수",
    "계약금(연봉과 같은 단위)": ct.bonus ? Math.round(ct.bonus / unit) : "", "인센티브(연봉과 같은 단위)": ct.incentiveWon ? Math.round(ct.incentiveWon / unit) : "",
    "연장 옵션(년)": ct.optYears || "", "옵트아웃(년 후)": ct.optOutAfter || "", "계약 메모": ct.memo || "",
    "부상명": p.injury ? injuryName(p.injury) : "", "부상 잔여일": p.injury ? Math.max(0, p.injury.daysLeft || 0) : "", "IL 종류(10/60)": p.level === "IL" && p.injury ? injuryIl(p.injury, p) || 10 : "",
    "입단·이적 기록(줄마다 연도 | 내용 | 팀)": careerLogToText(p.careerLog)
  });
  const pt = p.pitches || {};
  if (isPitcherPos(p.pos)) ROSTER_PITCH_COLS.forEach(([k, h]) => { o[h] = pt[k] || 0; });
  const pr = p.posRatings || {};
  if (!isPitcherPos(p.pos)) ROSTER_POSR_COLS.forEach(([k, h]) => { if (typeof pr[k] === "number") o[h] = Math.round(pr[k]); });
  return o;
}
function rosterExportCoachRow(s, grade) {
  return {
    "코드": s.personCode || "", "구분": grade, "이름": s.name, "등번호": isHashJersey(s.number) ? JERSEY_HASH : (s.number ?? ""), "보직(코치)": s.role,
    "생년월일": s.birthDate || "", "국적": s.nationality || "대한민국", "출신지역(학교 지역)": s.birthRegion || "", "출생지": s.birthPlace === "-" ? "해외" : (s.birthPlace || ""), "출신고교": s.highSchool || "",
    "출신대학": s.college || "", "입단연도": s.startYear || "", "연봉(만원·외국인 달러)": Math.round((s.salaryWon || 0) / 10000),
    "계약기간": s.contractYears || 1, "코치역량(20~80)": clampInt(Math.round(20 + ((s.skill || 55) - 20) * 60 / 79), 20, 80, 50),
    "별명": s.nickname || "", "키(cm)": s.heightCm || "", "몸무게(kg)": s.weightKg || "", "선호 보직": s.prefTask || "",
    "겸임 보직(코치·쉼표로 최대 3개)": subsOf(s).join(", "), "자동 연장(코치)": s.autoExtend === false ? "아니오" : "예"
  };
}
function rosterPlayerGrade(p) {
  if (p.level === "군보류") return "군보류";
  if (p.level === "IL") return "IL";
  return p.level === "1군" && !p.isDevelopmental ? "1군" : "2군";
}
function exportRosterXlsx() {
  if (!state || !Array.isArray(state.teams) || !state.teams.length) { notify("내보낼 로스터가 없습니다."); return; }
  const head = ROSTER_ALL_COLS.map(c => c[0]);
  const widths = ROSTER_ALL_COLS.map(c => c[1]);
  const ci = name => head.indexOf(name);
  const textCols = ["코드", "생년월일", "이름", "등번호", "출신고교", "출신대학", "별명", "계약 메모"].map(ci);
  const lists = rosterXlsxLists(head);
  const toRow = o => head.map(h => o[h] ?? "");
  const lvOrder = { "1군": 0, "2군": 1, "IL": 2, "군보류": 3 };
  const sheets = [];
  state.teams.forEach((team, i) => {
    const rows = [head];
    (team.roster || []).map(p => ({ p, g: rosterPlayerGrade(p) }))
      .sort((a, b) => (lvOrder[a.g] - lvOrder[b.g]) || (!!a.p.isDevelopmental - !!b.p.isDevelopmental) || (isPitcherPos(b.p.pos) - isPitcherPos(a.p.pos)) || ROSTER_POS_LIST.indexOf(a.p.pos) - ROSTER_POS_LIST.indexOf(b.p.pos))
      .forEach(({ p, g }) => rows.push(toRow(rosterExportPlayerRow(p, g))));
    (team.staffList || []).forEach(s => rows.push(toRow(rosterExportCoachRow(s, "1군 코치"))));
    const st2 = typeof getSecondTeamForFirstTeam === "function" ? getSecondTeamForFirstTeam(team) : null;
    ((st2 && st2.staffList) || []).forEach(s => rows.push(toRow(rosterExportCoachRow(s, "2군 코치"))));
    const name = i < DEFAULT_TEAM_PRESETS.length ? rosterSheetName(i) : String(team.name).slice(0, 31);
    sheets.push({ name, xml: xlsxSheetXml(rows, { header: true, widths, textCols, lists: lists(ROSTER_GRADE_TEAM) }) });
  });
  const fa = [head];
  (state.freeAgentPool || []).forEach(e => { if (e && e.player) fa.push(toRow(rosterExportPlayerRow(e.player, "자유계약 선수"))); });
  (state.coachFA || []).forEach(e => { if (e && e.staff) fa.push(toRow(rosterExportCoachRow(e.staff, "자유계약 코치"))); });
  sheets.push({ name: "자유계약선수", xml: xlsxSheetXml(fa, { header: true, widths, textCols, lists: lists(ROSTER_GRADE_FA) }) });
  sheets.push({ name: "고교 목록", xml: xlsxSheetXml(schoolSheetRows(), { header: true, widths: [10, 18], lists: [[0, REGIONS]] }) });
  sheets.push({ name: "대학 목록", xml: xlsxSheetXml(collegeSheetRows(), { header: true, widths: [18] }) });
  const blob = buildXlsx(sheets);
  const d = typeof getCurrentSeasonDate === "function" ? getCurrentSeasonDate() : null;
  const tag = d ? formatYmd(d).replace(/-/g, "") : String(state.seasonYear || "");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `kbo-gm_roster_${tag}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  notify("현재 로스터를 엑셀 파일로 내보냈습니다.\n같은 파일을 [로스터 파일로 새 게임]으로 다시 불러올 수 있습니다.\n실제 선수 이름이 들어간 파일은 공개 저장소에 올리지 마세요.", "로스터 내보내기");
}

/* ---------- .xlsx 읽기 (브라우저 내장 압축 해제) ---------- */
async function unzipEntries(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error("엑셀 파일 형식이 아닙니다.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + elen + clen;
    if (!/\.xml$|\.rels$/.test(name)) continue;
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const raw = u8.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) {
      if (typeof DecompressionStream === "undefined") throw new Error("이 브라우저는 .xlsx를 읽을 수 없습니다. CSV로 저장해서 올려 주세요.");
      const ds = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      data = new Uint8Array(await new Response(ds).arrayBuffer());
    } else continue;
    out[name] = dec.decode(data);
  }
  return out;
}
function excelSerialToDate(n) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
async function readXlsxSheets(buf) {
  const files = await unzipEntries(buf);
  const P = s => new DOMParser().parseFromString(s, "application/xml");
  const shared = files["xl/sharedStrings.xml"] ? [...P(files["xl/sharedStrings.xml"]).getElementsByTagName("si")].map(si => [...si.getElementsByTagName("t")].map(t => t.textContent).join("")) : [];
  const wb = P(files["xl/workbook.xml"] || "");
  const rels = P(files["xl/_rels/workbook.xml.rels"] || "");
  const relMap = {};
  [...rels.getElementsByTagName("Relationship")].forEach(r => { relMap[r.getAttribute("Id")] = r.getAttribute("Target"); });
  const sheets = [];
  [...wb.getElementsByTagName("sheet")].forEach(sh => {
    const rid = sh.getAttribute("r:id") || sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    let target = relMap[rid] || "";
    target = target.replace(/^\//, "");
    const path = target.startsWith("xl/") ? target : `xl/${target}`;
    const xml = files[path];
    if (!xml) return;
    const doc = P(xml);
    const rows = [];
    [...doc.getElementsByTagName("row")].forEach(rEl => {
      const ri = parseInt(rEl.getAttribute("r"), 10) - 1;
      const row = [];
      [...rEl.getElementsByTagName("c")].forEach(c => {
        const ref = c.getAttribute("r") || "";
        const colLetters = (/^[A-Z]+/.exec(ref) || ["A"])[0];
        let col = 0; for (const ch of colLetters) col = col * 26 + (ch.charCodeAt(0) - 64); col -= 1;
        const t = c.getAttribute("t");
        const v = c.getElementsByTagName("v")[0];
        let val = "";
        if (t === "s") val = shared[parseInt(v ? v.textContent : "0", 10)] ?? "";
        else if (t === "inlineStr") val = [...c.getElementsByTagName("t")].map(x => x.textContent).join("");
        else val = v ? v.textContent : "";
        row[col] = val;
      });
      rows[ri] = row;
    });
    sheets.push({ name: sh.getAttribute("name") || "", rows: rows.filter(Boolean).map(r => Array.from(r, x => x ?? "")) });
  });
  return sheets;
}

/* ---------- 성적 → 능력치 (세분화) ---------- */
const STAT_BASELINE2 = {
  babip: [0.310, 0.035], xbh: [0.050, 0.015], hrPa: [0.022, 0.014], att: [0.08, 0.07], tripleAb: [0.004, 0.004], gdpPa: [0.022, 0.010],
  sbPct: [0.70, 0.12], runScore: [0.33, 0.07], pBbPct: [0.085, 0.025], pHrPct: [0.024, 0.009], pBabip: [0.305, 0.025], ipPerG: [1.0, 0.25]
};
const ERR_PER_G = { SS: [0.12, 0.06], "3B": [0.10, 0.05], "2B": [0.08, 0.05], C: [0.06, 0.04], "1B": [0.05, 0.04], LF: [0.03, 0.03], CF: [0.03, 0.03], RF: [0.03, 0.03], DH: [0.02, 0.03] };
const avgOf = (...xs) => { const v = xs.filter(x => x !== null && x !== undefined && Number.isFinite(x)); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
function applyBattingStats(p, row, pos) {
  const n = k => numOrNull(row[k]);
  const bb = n("볼넷"), hbp = n("몸에맞는공") ?? n("사구"), sf = n("희생플라이"), so = n("삼진");
  const d2 = n("2루타"), d3 = n("3루타"), hr = n("홈런"), sb = n("도루"), cs = n("도루실패"), gdp = n("병살타"), runs = n("득점"), err = n("실책"), g = n("경기");
  let ab = n("타수"), pa = n("타석"), h = n("안타");
  if (pa === null && ab !== null) pa = ab + (bb || 0) + (hbp || 0) + (sf || 0);
  if (ab === null && pa !== null) ab = Math.max(1, pa - (bb || 0) - (hbp || 0) - (sf || 0));
  const avgIn = n("타율"), slgIn = n("장타율");
  if (h === null && avgIn !== null && ab) h = Math.round(avgIn * ab);
  if (!pa || pa <= 0) return false;
  const rel = pa / (pa + 150);
  const set = (key, val) => { if (val !== null && val !== undefined) p[key] = clampInt(val, 20, 99, 55); };
  const avg = h !== null && ab ? h / ab : avgIn;
  const slg = h !== null && ab && d2 !== null && d3 !== null && hr !== null ? (h + d2 + 2 * d3 + 3 * hr) / ab : slgIn;
  const babip = h !== null && hr !== null && so !== null && ab ? (h - hr) / Math.max(1, ab - so - hr + (sf || 0)) : null;
  set("contact", avgOf(statToRating(avg, STAT_BASELINE.avg, rel), statToRating(avg, STAT_BASELINE.avg, rel), statToRating(babip, STAT_BASELINE2.babip, rel)));
  set("power", avgOf(statToRating(avg !== null && slg !== null ? slg - avg : null, STAT_BASELINE.iso, rel), statToRating(hr === null ? null : hr / pa, STAT_BASELINE2.hrPa, rel)));
  set("gap", d2 !== null && ab ? statToRating(((d2 || 0) + (d3 || 0)) / ab, STAT_BASELINE2.xbh, rel) : Math.round((p.contact + p.power) / 2));
  set("avoidK", statToRating(so === null ? null : so / pa, STAT_BASELINE.kPct, rel, true));
  set("eye", statToRating(bb === null ? null : bb / pa, STAT_BASELINE.bbPct, rel));
  const singles = h !== null ? h - (d2 || 0) - (d3 || 0) - (hr || 0) : null;
  const onFirst = singles !== null ? Math.max(1, singles + (bb || 0) + (hbp || 0)) : null;
  const attempts = sb !== null ? sb + (cs || 0) : null;
  set("speed", avgOf(
    attempts !== null && onFirst ? statToRating(attempts / onFirst, STAT_BASELINE2.att, rel) : statToRating(sb === null ? null : sb / pa, STAT_BASELINE.sbRate, rel),
    d3 !== null && ab ? statToRating(d3 / ab, STAT_BASELINE2.tripleAb, rel) : null,
    gdp !== null ? statToRating(gdp / pa, STAT_BASELINE2.gdpPa, rel, true) : null));
  const sbRel = attempts ? attempts / (attempts + 10) : 0;
  p.steal = clampInt(attempts ? Math.round(avgOf(p.speed, statToRating(sb / attempts, STAT_BASELINE2.sbPct, sbRel))) : p.speed + rand(-3, 3), 20, 99, 55);
  const reached = h !== null ? Math.max(1, h + (bb || 0) + (hbp || 0) - (hr || 0)) : null;
  p.baserun = clampInt(avgOf(Math.round(p.speed * 0.6 + p.eye * 0.4), runs !== null && reached ? statToRating((runs - (hr || 0)) / reached, STAT_BASELINE2.runScore, rel) : null), 20, 99, 55);
  if (err !== null && g) {
    const glove = statToRating(err / g, ERR_PER_G[pos] || [0.05, 0.04], g / (g + 60), true);
    if (glove !== null) { p.glove = glove; p.posRatings = createDefaultPosRatings(pos, false, glove); }
  }
  return true;
}
function applyPitchingStats(p, row, pos) {
  const n = k => numOrNull(row[k]);
  const ip = parseInnings(row["이닝"]);
  if (!ip || ip <= 0) return false;
  const so = n("탈삼진"), bb = n("볼넷허용"), hbp = n("사구허용"), hr = n("피홈런"), h = n("피안타"), er = n("자책점"), gs = n("선발"), g = n("등판") ?? n("경기");
  const go = n("땅볼"), fo = n("뜬공");
  const bf = n("상대타자") ?? Math.round(ip * 4.3);
  const era = n("평균자책") ?? (er !== null ? er * 9 / ip : null);
  const rel = ip / (ip + 40);
  const set = (key, val) => { if (val !== null && val !== undefined) p[key] = clampInt(val, 20, 99, 55); };
  set("stuff", statToRating(so === null ? null : so / bf, STAT_BASELINE.pK, rel));
  set("control", avgOf(statToRating(bb === null ? null : bb / bf, STAT_BASELINE2.pBbPct, rel, true), hbp !== null && bb !== null ? statToRating((bb + hbp) / bf, [0.095, 0.027], rel, true) : null));
  const babip = h !== null && hr !== null && so !== null ? (h - hr) / Math.max(1, bf - so - (bb || 0) - (hbp || 0) - hr) : null;
  set("movement", avgOf(statToRating(hr === null ? null : hr / bf, STAT_BASELINE2.pHrPct, rel, true), statToRating(babip, STAT_BASELINE2.pBabip, rel * 0.7, true), statToRating(era, STAT_BASELINE.era, rel, true)));
  if (go !== null && fo !== null && go + fo > 20) p.gbfb = clampInt(Math.round((go / (go + fo) - 0.5) * 200), -50, 50, 0);
  if (pos === "SP" && gs) set("stamina", statToRating(ip / gs, STAT_BASELINE.ipPerGs, Math.min(1, gs / 10)));
  else if (pos !== "SP") p.stamina = clampInt(Math.min(p.stamina, avgOf(48, g ? statToRating(ip / g, STAT_BASELINE2.ipPerG, Math.min(1, g / 20)) : null) || 45), 20, 99, 45);
  return true;
}

/* ---------- 코치 줄 ---------- */
function buildCoachFromRosterRow(row, team, idx, usedNames, seasonYear) {
  const roleIn = String(row["보직"] || row["포지션"] || "").trim();
  const roleRaw = STAFF_ROLE_RENAMES[roleIn] || roleIn;
  const role = ALL_STAFF_ROLES.includes(roleRaw) || roleRaw === GM_ROLE || roleRaw === INSTRUCTOR_ROLE ? roleRaw : (/감독/.test(roleRaw) ? "감독" : "타격코치");
  const s = createCoachRecord(role, usedNames, team, 40 + idx);
  const name = String(row["이름"] || "").trim();
  if (name) s.name = name;
  const num = numOrNull(row["등번호"]);
  if (num !== null && num >= 0 && num <= 200) s.number = Math.round(num);
  else if (isHashJersey(row["등번호"])) s.number = JERSEY_HASH;
  if (/^0\d$/.test(String(row["등번호"] ?? "").trim())) s.number = String(row["등번호"]).trim();
  const bd = /^(\d{4})[-./]?(\d{1,2})?[-./]?(\d{1,2})?/.exec(String(row["생년월일"] || "").trim());
  if (bd) s.birthDate = `${bd[1]}-${String(bd[2] || 1).padStart(2, "0")}-${String(bd[3] || 1).padStart(2, "0")}`;
  const nat = String(row["국적"] || "").trim();
  if (nat) s.nationality = /^(한국|대한민국|kor|korea)$/i.test(nat) ? "대한민국" : nat;
  const reg = normalizeRegionName(row["출신지역"], row["출신고"] || row["고교"] || row["이름"]);
  if (REGIONS.includes(reg) || reg === "-") s.birthRegion = reg;
  if (row["출신고교"]) s.highSchool = String(row["출신고교"]).trim();
  rosterBlankOrigin(s, row);
  rosterApplyBirthPlace(s, row);
  if (row["출신대학"] !== undefined) s.college = registerCollege(String(row["출신대학"] || "").trim()) || null;
  const sy = numOrNull(row["입단연도"]);
  if (sy && sy > 1970) { s.startYear = Math.round(sy); s.coachYears = Math.max(0, seasonYear - s.startYear); }
  const sal = numOrNull(row["연봉"]);
  if (sal && sal > 0) s.salaryWon = Math.max(1000000, Math.round(sal / 100) * 1000000);
  const yrs = numOrNull(row["계약기간"]);
  if (yrs) s.contractYears = clampInt(yrs, 1, 5, 1);
  const sk = numOrNull(row["코치역량"]);
  if (sk !== null) s.skill = clampInt(Math.round(20 + (clampInt(sk, 20, 80, 50) - 20) * 79 / 60), 20, 99, 60);
  s.ratings = null;
  ensureCoachRatings(s);
  applyCoachExtraFields(s, row);
  takeRowPersonCode(s, row, "C");
  return s;
}
// '고교 목록' 탭: [지역, 학교명] → 고교 목록 (적힌 지역은 그 목록으로 바꿈)
const isSchoolSheetName = n => /고교|고등학교|학교/.test(String(n || ""));
const isCollegeSheetName = n => /대학/.test(String(n || ""));
function collegeSheetRows() { return [["대학명"], ...collegePool().map(c => [c])]; }
// '대학 목록' 탭: 적힌 대학으로 대학 목록을 바꿈 (빈 탭이면 그대로)
function applyCollegeSheet(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return 0;
  const head = rows[0].map(normHeader);
  let ci = head.findIndex(h => /대학|학교/.test(h)); if (ci < 0) ci = 0;
  const seen = new Set(), list = [];
  rows.slice(1).forEach(r => { const n = String(r[ci] || "").trim(); if (n && n !== FOREIGN_COLLEGE && !seen.has(schoolKey(n))) { seen.add(schoolKey(n)); list.push(n); } });
  if (!list.length) return 0;
  const s = ensureLeagueSchools(); s.colleges = list; if (state) state.collegesV1 = true;
  usedSchoolCache = null;
  return list.length;
}
function schoolSheetRows() {
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  const rows = [["지역", "학교명"]];
  REGIONS.forEach(r => (hs[r] || []).filter(x => !AUTO_SCHOOL_RE.test(x)).forEach(n => rows.push([r, n])));
  return rows;
}
function applySchoolSheet(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return 0;
  const head = rows[0].map(normHeader);
  const ri = head.findIndex(h => /지역/.test(h)), ni = head.findIndex(h => /학교|고교/.test(h));
  if (ri < 0 || ni < 0) return 0;
  const byR = {};
  rows.slice(1).forEach(r => {
    const reg = normalizeRegionName(String(r[ri] || "").trim(), String(r[ni] || ""));
    const name = String(r[ni] || "").trim();
    if (REGIONS.includes(reg) && name) (byR[reg] = byR[reg] || []).push(name);
  });
  const hs = ensureLeagueSchools().highSchoolsByRegion;
  Object.entries(byR).forEach(([r, list]) => {
    REGIONS.forEach(o => { if (o !== r) hs[o] = (hs[o] || []).filter(x => !list.includes(x)); });
    hs[r] = [...new Set(list)];
  });
  REGIONS.forEach(r => { if (!hs[r] || !hs[r].length) hs[r] = [`${r}고1`, `${r}고2`, `${r}고3`]; });
  usedSchoolCache = null;
  return Object.values(byR).reduce((a, l) => a + l.length, 0);
}
// 엑셀에서 비워 둔 기본 정보(출신지역·출생지·고교·대학)는 임의로 채우지 않고 빈칸으로 둠
function rosterBlankOrigin(x, row) {
  const blank = k => String(row[k] ?? "").trim() === "";
  x.infoFromFile = true;
  const foreign = x.isForeign || (x.nationality && x.nationality !== "대한민국");
  if (blank("출신지역")) x.birthRegion = foreign ? "-" : "";
  if (blank("출신고교")) x.highSchool = "";
  if (blank("출신대학")) x.college = null;
  if (blank("출생지")) x.birthPlace = "";
  if (blank("별명")) x.nickname = "";
  if (foreign) x.foreignOriginFixed = true;
}
// 출신 표시: 빈 값은 "-"
function originText(x, withCollege = true) {
  const parts = [x.birthRegion || "-", x.highSchool || "-"];
  return `${esc(parts[0])} · ${esc(parts[1])}${withCollege ? (x.college ? ` · ${esc(x.college)}` : (x.highSchool ? " (고졸)" : "")) : ""}`;
}
// 엑셀 행: 출생지 칸 + 학교 지역 맞추기 (학교가 고교 목록에 있으면 그 지역이 우선)
function rosterApplyBirthPlace(x, row) {
  // 출신지역(학교 지역)을 적었으면 그 값이 우선 → 고교 목록의 학교 지역도 그쪽으로 / 비웠으면 고교 목록에서 찾음
  if (String(row["출신지역"] ?? "").trim() !== "" && x.highSchool && REGIONS.includes(x.birthRegion)) registerSchool(x.highSchool, x.birthRegion);
  else syncSchoolRegion(x);
  const bpRaw = String(row["출생지"] ?? "").trim();
  if (bpRaw) {
    const bp = /^(해외|-)$/.test(bpRaw) ? "-" : normalizeRegionName(bpRaw, "");
    if (REGIONS.includes(bp) || bp === "-") x.birthPlace = bp;
  }
}
const isCoachGrade = g => /코치|감독|스태프/.test(String(g || ""));
const isFaSheetName = s => /자유계약|FA|free/i.test(String(s || ""));

// 표(행 배열) 묶음 → 새 리그
function buildLeagueFromRosterGroups(byTeam, faRows, schoolRows = null, collegeRows = null) {
  const league = createFreshLeague(GAME_START_YEAR);
  const report = [];
  const prevState = state;
  state = league;
  try {
    if (schoolRows) { const n = applySchoolSheet(schoolRows); if (n) report.push(`고교 목록 ${n}곳`); }
    if (collegeRows) { const n = applyCollegeSheet(collegeRows); if (n) report.push(`대학 목록 ${n}곳`); }
    league.collegesV1 = true;
    league.schoolsV2 = true; league.schoolsV3 = true;
    byTeam.forEach((teamRows, ti) => {
      const team = league.teams[ti];
      const st = (league.secondTeams || [])[ti];
      const usedNames = new Set();
      const playerRows = teamRows.filter(r => !isCoachGrade(r["구분"]));
      const coachRows = teamRows.filter(r => isCoachGrade(r["구분"]));
      let added = 0;
      if (playerRows.length) {
        team.roster = [];
        team.retiredNumbers = team.retiredNumbers || [];
        playerRows.forEach((row, idx) => team.roster.push(buildPlayerFromRosterRow(row, team, idx, usedNames, league.seasonYear)));
        const need = (cond, min, pos) => {
          while (team.roster.filter(cond).length < min) {
            const p = generatePlayer(pos, usedNames, team.roster.length, team);
            p.level = "2군"; p.squad = "SECOND";
            team.roster.push(p); added++;
          }
        };
        need(p => isPitcherPos(p.pos), 13, "RP");
        need(p => p.pos === "SP", 5, "SP");
        need(p => p.pos === "C", 2, "C");
        need(p => !isPitcherPos(p.pos), 14, "2B");
        const autos = team.roster.filter(p => p._autoLevel);
        if (autos.length) {
          const fixedFirst = team.roster.filter(p => !p._autoLevel && p.level === "1군").length;
          const room = Math.max(0, FIRST_SQUAD_LIMIT - fixedFirst);
          autos.sort((a, b) => getPlayerOvrMetrics(b).rawCurrentOvr - getPlayerOvrMetrics(a).rawCurrentOvr)
            .forEach((p, i) => { p.level = i < room ? "1군" : "2군"; p.squad = p.level === "1군" ? "FIRST" : "SECOND"; });
        }
        team.roster.forEach((p, i) => { delete p._autoLevel; ensurePlayerShape(p, i, team); });
        team.lineup = []; team.rotation = []; team.closerId = ""; team.setupId = ""; team.lineups = null; team.rpRoles = {};
        ensureTeamLineup(team);
        team.rating = calcTeamRating(team);
        applyOpBudget(team);
    fitInitialPayrollToBudget(team);
        ensureTeamBoardAndBudget(team);
        team.ownerGoals = generateSeasonOwnerGoals(team);
      }
      // 코치: 1군 코치 → 1군 스태프, 2군 코치 → 2군 스태프 (적지 않은 보직은 자동)
      const c1 = coachRows.filter(r => !/2군/.test(r["구분"])), c2 = coachRows.filter(r => /2군/.test(r["구분"]));
      const placeCoaches = (owner, rows) => {
        if (!rows.length || !owner) return;
        const list = rows.map((r, i) => buildCoachFromRosterRow(r, team, i, usedNames, league.seasonYear));
        list.forEach(s => { if (STAFF_ROLE_RENAMES[s.role]) s.role = STAFF_ROLE_RENAMES[s.role]; });
        let hasMgr = false;
        list.forEach(s => { if (s.role === "감독") { if (hasMgr) s.role = "수석코치"; hasMgr = true; } });
        owner.staffList = list;
        owner.vacantRoles = [];
      };
      placeCoaches(team, c1);
      placeCoaches(st, c2);
      ensureTeamStaff(team, usedNames);
      if (st) ensureSecondTeamStaff(st, team, usedNames);
      fixTeamNumberConflicts(team);
      report.push(`${team.name} 선수 ${playerRows.length}명${added ? ` (+가상 ${added}명)` : ""}${coachRows.length ? ` · 코치 ${coachRows.length}명` : ""}`);
    });
    // 자유계약선수 탭
    if (faRows.length) {
      const used = new Set(league.teams.flatMap(t => t.roster.map(p => p.name)));
      const fakeTeam = { id: 99, roster: [], staffList: [], retiredNumbers: [] };
      let fp = 0, fc = 0;
      const faPlayers = [];
      faRows.forEach((row, i) => {
        if (isCoachGrade(row["구분"])) {
          const s = buildCoachFromRosterRow(row, fakeTeam, i, used, league.seasonYear);
          if (!Array.isArray(league.coachFA)) league.coachFA = [];
          league.coachFA.push({ staff: s, askWon: s.salaryWon, fromTeam: "무소속", since: league.seasonYear, reason: "자유계약" });
          fc++;
        } else {
          const p = buildPlayerFromRosterRow(row, null, i, used, league.seasonYear);
          delete p._autoLevel;
          p.level = "2군"; p.squad = "SECOND";
          ensurePlayerShape(p, i, null);
          faPlayers.push({ player: p, askWon: p.salaryWon, since: formatGameDateLabel(league.seasonYear, 0) });
          fp++;
        }
      });
      league.freeAgentPool = [...faPlayers, ...(league.freeAgentPool || [])].slice(0, Math.max(FREE_AGENT_POOL_MAX, faPlayers.length));
      report.push(`자유계약 선수 ${fp}명 · 코치 ${fc}명`);
    }
  } finally {
    state = prevState;
  }
  return { league, report };
}
function rowsToObjects(rows) {
  const headers = rows[0].map(normHeader);
  return rows.slice(1).map(cells => {
    const row = {};
    headers.forEach((h, c) => { if (h) row[h] = cells[c] !== undefined ? String(cells[c]).trim() : ""; });
    const bdv = row["생년월일"];
    if (bdv && /^\d{4,6}(\.\d+)?$/.test(bdv) && Number(bdv) > 3000) row["생년월일"] = excelSerialToDate(Number(bdv));
    return row;
  }).filter(r => r["이름"]);
}
// CSV(예전 양식: 구단 칸) → 새 리그
function buildLeagueFromRosterCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("내용이 없습니다. 첫 줄은 제목(구단, 이름, 포지션 …)이어야 합니다.");
  const headers = rows[0].map(normHeader);
  if (!headers.includes("구단") || !headers.includes("이름")) {
    throw new Error("첫 줄에 '구단', '이름' 칸이 있어야 합니다. [로스터 양식 받기]로 받은 엑셀 파일을 쓰면 팀별 탭으로 입력할 수 있습니다.");
  }
  const byTeam = new Map(), faRows = [], skipped = [];
  rowsToObjects(rows).forEach((row, i) => {
    if (isFaSheetName(row["구단"])) { faRows.push(row); return; }
    const ti = rosterTeamIndex(row["구단"]);
    if (ti < 0) { skipped.push(`${i + 2}번째 줄(${row["구단"] || "구단 없음"})`); return; }
    if (!byTeam.has(ti)) byTeam.set(ti, []);
    byTeam.get(ti).push(row);
  });
  if (!byTeam.size && !faRows.length) throw new Error("구단 이름을 알아볼 수 있는 줄이 없습니다. 예: 키움, LG, 두산 또는 서울 히어로즈");
  return { ...buildLeagueFromRosterGroups(byTeam, faRows), skipped };
}
async function buildLeagueFromRosterXlsx(buf) {
  const sheets = await readXlsxSheets(buf);
  const byTeam = new Map(), faRows = [], skipped = [];
  let schoolRows = null, collegeRows = null;
  sheets.forEach(sh => {
    if (!sh.rows.length || /안내/.test(sh.name)) return;
    if (isCollegeSheetName(sh.name)) { collegeRows = sh.rows; return; }
    if (isSchoolSheetName(sh.name)) { schoolRows = sh.rows; return; }
    const objs = rowsToObjects(sh.rows);
    if (!objs.length) return;
    if (isFaSheetName(sh.name)) { faRows.push(...objs); return; }
    let ti = rosterTeamIndex(sh.name);
    if (ti < 0) {
      // 탭 이름이 팀이 아니면 '구단' 칸으로 (예전 양식을 엑셀로 저장한 경우)
      objs.forEach(r => {
        if (isFaSheetName(r["구단"])) { faRows.push(r); return; }
        const t2 = rosterTeamIndex(r["구단"]);
        if (t2 < 0) { skipped.push(`${sh.name}: ${r["이름"]}`); return; }
        if (!byTeam.has(t2)) byTeam.set(t2, []);
        byTeam.get(t2).push(r);
      });
      return;
    }
    if (!byTeam.has(ti)) byTeam.set(ti, []);
    byTeam.get(ti).push(...objs);
  });
  if (!byTeam.size && !faRows.length) throw new Error("입력된 선수·코치가 없습니다. 팀 탭에 한 명 이상 적어 주세요.");
  return { ...buildLeagueFromRosterGroups(byTeam, faRows, schoolRows, collegeRows), skipped };
}
function onRosterFileSelected(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const isXlsx = /\.xlsx$/i.test(file.name) || new Uint8Array(reader.result.slice(0, 2))[0] === 0x50;
      const { league, report, skipped } = isXlsx ? await buildLeagueFromRosterXlsx(reader.result) : buildLeagueFromRosterCsv(decodeCsvBuffer(reader.result));
      showStartScreen(true);
      openTeamPicker(league);
      notify(`로스터를 불러왔습니다. 맡을 구단을 고르세요.\n\n${report.join("\n")}${skipped.length ? `\n\n알 수 없어 건너뜀: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? ` 외 ${skipped.length - 5}줄` : ""}` : ""}`, "로스터 불러오기");
    } catch (e) {
      notify("로스터 파일을 읽지 못했습니다: " + e.message);
    }
  };
  reader.onerror = () => notify("파일을 읽지 못했습니다.");
  reader.readAsArrayBuffer(file);
}

/* ---------- 로스터 파일로 진행 중인 게임 덮어쓰기 (기록·커리어 유지) ---------- */
function groupRosterRows(sheets) {
  const byTeam = new Map(), faRows = [], skipped = [];
  let schoolRows = null, collegeRows = null;
  const put = (ti, r) => { if (!byTeam.has(ti)) byTeam.set(ti, []); byTeam.get(ti).push(r); };
  sheets.forEach(sh => {
    if (!sh.rows.length || /안내/.test(sh.name)) return;
    if (isCollegeSheetName(sh.name)) { collegeRows = sh.rows; return; }
    if (isSchoolSheetName(sh.name)) { schoolRows = sh.rows; return; }
    const objs = rowsToObjects(sh.rows);
    if (!objs.length) return;
    if (isFaSheetName(sh.name)) { faRows.push(...objs); return; }
    const ti = rosterTeamIndex(sh.name);
    if (ti >= 0) { objs.forEach(r => put(ti, r)); return; }
    objs.forEach(r => {
      if (isFaSheetName(r["구단"])) { faRows.push(r); return; }
      const t2 = rosterTeamIndex(r["구단"]);
      if (t2 < 0) { skipped.push(`${sh.name}: ${r["이름"]}`); return; }
      put(t2, r);
    });
  });
  return { byTeam, faRows, skipped, schoolRows, collegeRows };
}
const ROSTER_STAT_RATING_KEYS = ["contact", "power", "gap", "avoidK", "eye", "speed", "steal", "baserun", "glove", "stuff", "movement", "control", "stamina", "recovery", "hold", "gbfb", "durability"];
function rosterPersonKey(name, birth) { return `${String(name || "").trim()}|${String(birth || "").trim().slice(0, 10)}`; }
// 행 → 기존 선수 갱신 (적힌 칸만 바꿈)
function overwritePlayerFromRow(p, row, team) {
  const q = buildPlayerFromRosterRow(row, team, 0, new Set(), state.seasonYear);
  const has = k => String(row[k] ?? "").trim() !== "";
  if (has("이름") && rowCodeIs(row, p)) p.name = String(row["이름"]).trim(); // 코드로 찾은 사람은 이름도 바꿀 수 있음
  if (has("등번호")) p.number = q.number;
  if (has("포지션")) { p.pos = q.pos; p.role = q.role; }
  if (has("생년월일")) { p.birthDate = q.birthDate; p.age = q.age; }
  if (has("투타")) { p.throws = q.throws; p.bats = q.bats; p.armSlot = q.armSlot; }
  if (has("국적")) { p.nationality = q.nationality; p.isForeign = q.isForeign; }
  if (has("출신지역")) p.birthRegion = q.birthRegion;
  if (has("출생지")) p.birthPlace = q.birthPlace;
  if (has("출신고교")) { p.highSchool = q.highSchool; syncSchoolRegion(p); }
  if (has("출신대학")) p.college = q.college || null;
  if (has("입단연도")) p.startYear = q.startYear;
  if (has("구분")) { p.level = q.level; p.squad = q.squad; }
  if (has("구분") || has("신분")) p.isDevelopmental = q.isDevelopmental;
  if (p.isDevelopmental && p.level === "1군") { p.level = "2군"; p.squad = "SECOND"; }
  if (has("연봉")) { p.salaryWon = q.salaryWon; p.contract = { ...(p.contract || {}), salary: q.salaryWon }; }
  if (has("계약기간")) p.contract = { ...(p.contract || { salary: p.salaryWon, option: null }), years: q.contract.years };
  // 능력치: 영문 능력치 칸 → 그 값, 없으면 성적 칸이 있을 때만 성적으로 다시 계산
  const pitcher = isPitcherPos(p.pos);
  const ratingCols = ROSTER_EXPORT_RATING_KEYS.filter(k => numOrNull(row[k]) !== null);
  const statKeys = pitcher ? ["이닝"] : ["타석", "타수"];
  if (ratingCols.length) ratingCols.forEach(k => { p[k] = q[k]; });
  else if (statKeys.some(has)) {
    const c = JSON.parse(JSON.stringify(p));
    if (pitcher ? applyPitchingStats(c, row, p.pos) : applyBattingStats(c, row, p.pos)) {
      ROSTER_STAT_RATING_KEYS.forEach(k => { if (typeof c[k] === "number") p[k] = c[k]; });
      if (!pitcher && c.posRatings) p.posRatings = c.posRatings;
    }
  }
  if (pitcher && has("구속") && !ratingCols.includes("velocity")) p.velocity = q.velocity;
  p.eyeSpeed = Math.round((p.eye + p.speed) / 2);
  p.pitching = Math.round((p.stuff + p.movement + p.control) / 3);
  if (pitcher) p.pitches = normalizePitches(p.pitches, p.stuff, true);
  enforceThrowRule(p);
  applyRosterExtraFields(p, row);
}
function overwriteCoachFromRow(s, row, team) {
  const q = buildCoachFromRosterRow(row, team, 0, new Set(), state.seasonYear);
  const has = k => String(row[k] ?? "").trim() !== "";
  if (has("이름") && rowCodeIs(row, s)) s.name = String(row["이름"]).trim();
  if (has("보직") || has("포지션")) s.role = q.role;
  if (has("등번호")) s.number = q.number;
  if (has("생년월일")) s.birthDate = q.birthDate;
  if (has("국적")) s.nationality = q.nationality;
  if (has("출신지역")) s.birthRegion = q.birthRegion;
  if (has("출생지")) s.birthPlace = q.birthPlace;
  if (has("출신고교")) { s.highSchool = q.highSchool; syncSchoolRegion(s); }
  if (has("출신대학")) s.college = q.college;
  if (has("입단연도")) { s.startYear = q.startYear; s.coachYears = q.coachYears; }
  if (has("연봉")) s.salaryWon = q.salaryWon;
  if (has("계약기간")) s.contractYears = q.contractYears;
  if (has("코치역량")) { s.skill = q.skill; s.ratings = null; ensureCoachRatings(s); }
  applyCoachExtraFields(s, row);
}
function overwriteGameWithRoster(groups) {
  const { byTeam, faRows } = groups;
  if (groups.schoolRows) applySchoolSheet(groups.schoolRows);
  if (groups.collegeRows) applyCollegeSheet(groups.collegeRows);
  const rep = { upd: 0, add: 0, moved: 0, out: 0, cUpd: 0, cAdd: 0, cOut: 0, fa: 0 };
  if (!Array.isArray(state.freeAgentPool)) state.freeAgentPool = [];
  if (!Array.isArray(state.coachFA)) state.coachFA = [];
  // 지금 게임의 모든 선수: 이름+생년월일 → {p, team}
  const pool = new Map(), byName = new Map();
  const byCode = new Map();
  const reg = (p, team, fa) => { const v = { p, team, fa }; pool.set(rosterPersonKey(p.name, p.birthDate), v); if (p.personCode) byCode.set(p.personCode, v); if (!byName.has(p.name)) byName.set(p.name, []); byName.get(p.name).push(v); };
  state.teams.forEach(t => (t.roster || []).forEach(p => reg(p, t, null)));
  state.freeAgentPool.forEach(e => e && e.player && reg(e.player, null, e));
  const claimed = new Set();
  const findPlayer = row => {
    const code = String(row["코드"] || "").trim().toUpperCase();
    if (code && byCode.has(code) && !claimed.has(byCode.get(code).p)) return byCode.get(code);
    const name = String(row["이름"] || "").trim();
    const bdm = /^(\d{4})[-./]?(\d{1,2})?[-./]?(\d{1,2})?/.exec(String(row["생년월일"] || "").trim());
    const bd = bdm ? `${bdm[1]}-${String(bdm[2] || 1).padStart(2, "0")}-${String(bdm[3] || 1).padStart(2, "0")}` : "";
    let v = bd ? pool.get(rosterPersonKey(name, bd)) : null;
    if (!v && !bd) { const list = (byName.get(name) || []).filter(x => !claimed.has(x.p)); if (list.length === 1) v = list[0]; }
    return v && !claimed.has(v.p) ? v : null;
  };
  const detach = v => {
    if (v.team) v.team.roster = v.team.roster.filter(x => x !== v.p);
    else if (v.fa) state.freeAgentPool = state.freeAgentPool.filter(e => e !== v.fa);
  };
  const touched = new Set();
  // 1단계: 모든 팀 탭의 선수 줄을 기존 선수와 먼저 짝지음 (팀 이동이 자유계약으로 새지 않게)
  const plan = new Map();
  byTeam.forEach((rows, ti) => {
    if (!state.teams[ti]) return;
    plan.set(ti, rows.filter(r => !isCoachGrade(r["구분"])).map(row => { const v = findPlayer(row); if (v) claimed.add(v.p); return { row, v }; }));
  });
  const faPlan = faRows.filter(r => !isCoachGrade(r["구분"])).map(row => { const v = findPlayer(row); if (v) claimed.add(v.p); return { row, v }; });
  byTeam.forEach((rows, ti) => {
    const team = state.teams[ti];
    if (!team) return;
    const playerPlan = plan.get(ti) || [];
    const coachRows = rows.filter(r => isCoachGrade(r["구분"]));
    if (playerPlan.length) {
      touched.add(team);
      const order = new Map(team.roster.map((p, i) => [p, i]));
      const keep = [];
      playerPlan.forEach(({ row, v }) => {
        if (v) {
          if (v.team !== team) { detach(v); if (v.team) touched.add(v.team); v.team = team; v.fa = null; rep.moved++; }
          const wasIL = v.p.level === "IL";
          overwritePlayerFromRow(v.p, row, team);
          if (wasIL && v.p.level === "2군" && v.p.injury) { v.p.level = "IL"; v.p.squad = "SECOND"; }
          keep.push(v.p); rep.upd++;
        } else {
          const p = buildPlayerFromRosterRow(row, team, team.roster.length + keep.length, new Set(state.teams.flatMap(t => t.roster.map(x => x.name))), state.seasonYear);
          if (p._autoLevel) { p.level = "2군"; p.squad = "SECOND"; delete p._autoLevel; }
          if (!Array.isArray(p.careerLog)) p.careerLog = [];
          keep.push(p); rep.add++;
        }
      });
      // 파일 어디에도 없는 기존 선수 → 자유계약 (다른 팀 탭으로 옮겨진 선수는 제외)
      team.roster.filter(p => !keep.includes(p) && !claimed.has(p)).forEach(p => { toFreeAgent(p, p.salaryWon || MIN_SALARY_WON); rep.out++; });
      // 기존 선수는 원래 순서 유지, 새 선수는 뒤에
      team.roster = keep.sort((x, y) => (order.has(x) ? order.get(x) : 1e6) - (order.has(y) ? order.get(y) : 1e6));
    }
    if (coachRows.length) {
      const st = getSecondTeamForFirstTeam(team);
      const owners = [team, st].filter(Boolean);
      const oldAll = owners.flatMap(o => (o.staffList || []).map(s => ({ s, o })));
      const used = new Set();
      const place = (rowsX, owner) => {
        if (!owner || !rowsX.length) return;
        owner.staffList = rowsX.map((row, i) => {
          const name = String(row["이름"] || "").trim();
          const code = String(row["코드"] || "").trim().toUpperCase();
          const m = (code && oldAll.find(x => !used.has(x.s) && x.s.personCode === code)) || oldAll.find(x => !used.has(x.s) && x.s.name === name);
          if (m) { used.add(m.s); overwriteCoachFromRow(m.s, row, team); rep.cUpd++; return m.s; }
          rep.cAdd++;
          return buildCoachFromRosterRow(row, team, i, new Set(), state.seasonYear);
        });
        owner.staffList.forEach(s => { if (STAFF_ROLE_RENAMES[s.role]) s.role = STAFF_ROLE_RENAMES[s.role]; });
        let mgr = false;
        owner.staffList.forEach(s => { if (s.role === "감독") { if (mgr) s.role = "수석코치"; mgr = true; } });
        owner.vacantRoles = [];
      };
      const c1 = coachRows.filter(r => !/2군/.test(r["구분"])), c2 = coachRows.filter(r => /2군/.test(r["구분"]));
      place(c1, team); place(c2, st);
      oldAll.filter(x => !used.has(x.s) && x.s.role !== GM_ROLE && ((x.o === team && c1.length) || (x.o === st && c2.length))).forEach(x => {
        state.coachFA.push({ staff: x.s, askWon: x.s.salaryWon, fromTeam: team.name, since: state.seasonYear, reason: "로스터 파일" }); rep.cOut++;
      });
      // 단장은 파일에 없어도 유지
      oldAll.filter(x => !used.has(x.s) && x.s.role === GM_ROLE).forEach(x => { if (!x.o.staffList.includes(x.s)) x.o.staffList.unshift(x.s); });
      ensureTeamStaff(team, new Set());
      if (st) ensureSecondTeamStaff(st, team, new Set());
    }
  });
  // 자유계약 탭
  faPlan.forEach(({ row, v }, i) => {
    if (v) {
      overwritePlayerFromRow(v.p, row, null);
      if (v.team) { touched.add(v.team); detach(v); toFreeAgent(v.p, v.p.salaryWon || MIN_SALARY_WON); rep.moved++; }
      rep.upd++;
    } else {
      const p = buildPlayerFromRosterRow(row, null, i, new Set(), state.seasonYear);
      delete p._autoLevel; p.level = "2군"; p.squad = "SECOND";
      ensurePlayerShape(p, i, null);
      state.freeAgentPool.unshift({ player: p, askWon: p.salaryWon, since: formatGameDateLabel(state.seasonYear, state.gamesPlayed) });
      rep.fa++;
    }
  });
  faRows.filter(r => isCoachGrade(r["구분"])).forEach((row, i) => {
    const name = String(row["이름"] || "").trim();
    const e = state.coachFA.find(x => x && x.staff && x.staff.name === name);
    if (e) { overwriteCoachFromRow(e.staff, row, null); rep.cUpd++; }
    else { const s = buildCoachFromRosterRow(row, { id: 99, roster: [], staffList: [], retiredNumbers: [] }, i, new Set(), state.seasonYear); state.coachFA.push({ staff: s, askWon: s.salaryWon, fromTeam: "무소속", since: state.seasonYear, reason: "자유계약" }); rep.fa++; }
  });
  // 바뀐 팀 정리: 라인업·로테이션에서 빠진 선수 제거, 번호 충돌 정리
  touched.forEach(team => {
    const ids = new Set(team.roster.map(p => p.id));
    team.roster.forEach((p, i) => ensurePlayerShape(p, i, team));
    const st = getSecondTeamForFirstTeam(team);
    [team, st].filter(Boolean).forEach(o => {
      ensureLineupSlots(o);
      ["RHP", "LHP"].forEach(k => o.lineups[k].forEach(sl => { if (sl.playerId && !ids.has(sl.playerId)) sl.playerId = ""; }));
      o.rotation = (o.rotation || []).map(id => (id && ids.has(id) ? id : null));
      if (o.closerId && !ids.has(o.closerId)) o.closerId = "";
      if (o.setupId && !ids.has(o.setupId)) o.setupId = "";
    });
    if (Array.isArray(team.lineup) && team.lineup.some(id => !ids.has(id))) team.lineup = [];
    ensureTeamLineup(team);
    fixTeamNumberConflicts(team);
    team.rating = calcTeamRating(team);
  });
  return rep;
}
function pickRosterOverwriteFile() {
  if (typeof live !== "undefined" && live && !live.over) { notify("경기 개입 중에는 덮어쓸 수 없습니다. 경기를 마친 뒤 다시 시도해 주세요."); return; }
  if (!state || !Array.isArray(state.teams) || !state.teams.length) { notify("진행 중인 게임이 없습니다."); return; }
  const input = byId("rosterOverwriteInput");
  if (!input) return;
  input.value = "";
  input.click();
}
function onRosterOverwriteSelected(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const isXlsx = /\.xlsx$/i.test(file.name) || new Uint8Array(reader.result.slice(0, 2))[0] === 0x50;
      const sheets = isXlsx ? await readXlsxSheets(reader.result) : [{ name: "csv", rows: parseCsv(decodeCsvBuffer(reader.result)) }];
      const groups = groupRosterRows(sheets);
      const nTeam = groups.byTeam.size, nRow = [...groups.byTeam.values()].reduce((a, r) => a + r.length, 0) + groups.faRows.length;
      if (!nRow) { notify("파일에서 선수·코치를 찾지 못했습니다."); return; }
      if (!confirm(`진행 중인 게임에 로스터 파일을 덮어쓸까요?\n\n팀 ${nTeam}곳 · ${nRow}줄\n\n· 이름과 생년월일이 같은 선수는 기록·커리어를 유지하고, 파일에 적힌 칸(능력치·등번호·연봉·1군/2군 등)만 바뀝니다.\n· 다른 팀 탭에 적힌 선수는 그 팀으로 옮겨집니다.\n· 파일에 있는 팀에서 파일에 없는 선수·코치는 자유계약으로 풀립니다.\n· 되돌릴 수 없으니, 필요하면 먼저 세이브 파일로 저장해 두세요.`)) return;
      const r = overwriteGameWithRoster(groups);
      saveNow();
      renderAll();
      notify(`로스터를 덮어썼습니다.\n\n선수 갱신 ${r.upd}명 (팀 이동 ${r.moved}명) · 새 선수 ${r.add}명 · 자유계약으로 ${r.out}명\n코치 갱신 ${r.cUpd}명 · 새 코치 ${r.cAdd}명 · 해제 ${r.cOut}명${r.fa ? `\n자유계약 탭 신규 ${r.fa}명` : ""}${groups.skipped.length ? `\n\n알 수 없어 건너뜀: ${groups.skipped.slice(0, 5).join(", ")}` : ""}`, "로스터 덮어쓰기");
    } catch (e) {
      notify("로스터 파일을 적용하지 못했습니다: " + e.message);
    }
  };
  reader.onerror = () => notify("파일을 읽지 못했습니다.");
  reader.readAsArrayBuffer(file);
}

function pickRosterFile() {
  const input = byId("rosterFileInput");
  if (!input) return;
  input.value = "";
  input.click();
}

// 엑셀 기본 'CSV (쉼표로 분리)'는 EUC-KR(CP949)이라 UTF-8로 안 읽히면 다시 시도
function decodeCsvBuffer(buf) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch (_) { return new TextDecoder("euc-kr").decode(buf); }
}


/* ==================== 시작 화면 (타이틀 · 구단 선택) ==================== */
let hasSaveData = false;   // 저장된 게임이 있는지 (없으면 '이어하기' 숨김)
let pickPreview = null;    // 구단 선택 화면용으로 미리 만든 새 리그
let pickTeamId = null;

const WEALTH_LABEL = { HIGH: "재정 넉넉", MID: "재정 보통", LOW: "재정 빠듯" };

/* ---------- 저장 슬롯 3칸 ---------- */
let startTargetSlot = null;   // 시작 화면에서 고른 슬롯 (새 게임·파일 불러오기가 여기에 저장)
let slotHasData = {};
let slotMetas = {};
// 새 게임/불러오기 확정 직전: 진행 중이던 게임은 원래 슬롯에 저장하고 대상 슬롯으로 전환
function commitStartTargetSlot() {
  if (!startTargetSlot || startTargetSlot === activeSlot) { startTargetSlot = null; return; }
  if (hasSaveData) flushPendingSave();
  setActiveSlot(startTargetSlot);
  startTargetSlot = null;
}
async function refreshSlotList() {
  for (let n = 1; n <= SAVE_SLOT_COUNT; n++) {
    let meta = await idbGet(slotMetaKey(n));
    let has = !!meta;
    if (!has) {
      const raw = await idbGetSave(n);
      has = !!raw || !!(() => { try { return localStorage.getItem(slotLocalKey(n)); } catch (_) { return null; } })();
      if (has && n === activeSlot && hasSaveData) { meta = currentSlotMeta(); if (meta) idbPut(slotMetaKey(n), meta).catch(() => {}); }
    }
    if (n === activeSlot && hasSaveData) { meta = currentSlotMeta() || meta; has = true; }
    slotHasData[n] = has;
    slotMetas[n] = meta;
  }
  renderSlotList();
}
function renderSlotList() {
  const box = byId("startContinueBox");
  if (!box) return;
  const sel = startTargetSlot || activeSlot;
  box.innerHTML = `<div class="slot-list">${Array.from({ length: SAVE_SLOT_COUNT }, (_, i) => i + 1).map(n => {
    const m = slotMetas[n];
    const has = slotHasData[n];
    const style = has && m ? `style="--c1:${m.c1};--c2:${m.c2}"` : "";
    return `<div class="slot-card ${has ? "start-continue" : "is-empty"} ${n === sel ? "is-sel" : ""}" ${style} onclick="selectStartSlot(${n})">
      <div class="slot-head"><span class="slot-no">슬롯 ${n}</span>${n === activeSlot && hasSaveData ? `<span class="slot-tag">최근 플레이</span>` : ""}</div>
      ${has ? `<div class="start-continue-name">${esc(m ? m.team : "저장된 게임")}</div>
        <div class="sub-info">${m ? `${m.season} 시즌 · ${esc(m.date)} · ${esc(m.wl)}${m.gm ? ` · 단장 ${esc(m.gm)}` : ""}` : "정보를 불러오려면 이어하기를 누르세요"}</div>
        <div class="slot-btns">
          <button class="btn-main" onclick="event.stopPropagation();continueSlot(${n})">이어하기</button>
          <button class="btn-sub" onclick="event.stopPropagation();newGameInSlot(${n})">새 게임</button>
          <button class="btn-xs btn-danger-xs" onclick="event.stopPropagation();deleteSlot(${n})">삭제</button>
        </div>`
      : `<div class="sub-info">빈 슬롯</div>
        <div class="slot-btns"><button class="btn-main" onclick="event.stopPropagation();newGameInSlot(${n})">새 게임</button></div>`}
    </div>`;
  }).join("")}</div>
  <div class="sub-info slot-hint">아래 파일 불러오기는 선택한 <b>슬롯 ${sel}</b>에 저장됩니다.</div>`;
}
function selectStartSlot(n) { startTargetSlot = n; renderSlotList(); }
async function continueSlot(n) {
  if (n === activeSlot && hasSaveData) { startTargetSlot = null; continueGame(); return; }
  if (hasSaveData) await saveNow();
  const prevSlot = activeSlot;
  setActiveSlot(n);
  const ok = await loadFromStorage(n);
  if (!ok) { setActiveSlot(prevSlot); await loadFromStorage(prevSlot); notify(`${n}번 슬롯을 불러오지 못했습니다.`); refreshSlotList(); return; }
  hasSaveData = true;
  startTargetSlot = null;
  lineupDraftResetAfterLoad();
  populateAllSelects();
  continueGame();
  notify(`${n}번 슬롯 · ${getUserTeam().name} (${state.seasonYear} 시즌)을 불러왔습니다.`);
}
function lineupDraftResetAfterLoad() { luDraft = null; }
function newGameInSlot(n) {
  if (slotHasData[n] && !confirm(`${n}번 슬롯의 저장된 게임을 지우고 새 게임을 시작합니다. 구단을 고르면 덮어씁니다. 계속할까요?`)) return;
  startTargetSlot = n;
  openTeamPicker();
}
async function deleteSlot(n) {
  const m = slotMetas[n];
  if (!confirm(`${n}번 슬롯${m ? `(${m.team} · ${m.season} 시즌)` : ""}을 삭제합니다. 되돌릴 수 없습니다. 계속할까요?`)) return;
  try { await idbPut(slotRecordKey(n), undefined); await idbPut(slotMetaKey(n), undefined); } catch (_) {}
  try { localStorage.removeItem(slotLocalKey(n)); } catch (_) {}
  if (n === activeSlot) {
    clearTimeout(saveTimer); saveTimer = null;
    hasSaveData = false;
    state = createFreshLeague(GAME_START_YEAR);
    populateAllSelects();
  }
  if (startTargetSlot === n) startTargetSlot = null;
  notify(`${n}번 슬롯을 삭제했습니다.`);
  refreshSlotList();
}

function showStartScreen(keepTarget = false) {
  if (hasSaveData && state) flushPendingSave();
  if (!keepTarget) startTargetSlot = null;
  renderSlotList();
  refreshSlotList();
  byId("btnStartContinue").style.display = "none";
  closeTeamPicker();
  byId("startScreen").style.display = "flex";
  document.body.classList.add("start-open");
  document.title = "KBO GM";
}

function hideStartScreen() {
  byId("startScreen").style.display = "none";
  document.body.classList.remove("start-open");
}

function continueGame() {
  hideStartScreen();
  showView("office");
  renderAll();
}

// 새 게임: 내 정보(이름·국적·나이) → 구단 선택
let pendingProfile = null;
function openTeamPicker(prebuiltLeague = null) {
  pickPreview = prebuiltLeague || createFreshLeague(GAME_START_YEAR);
  pickTeamId = null;
  const nat = byId("profNation");
  if (nat && !nat.options.length) nat.innerHTML = NATIONALITIES.map(n => `<option>${esc(n)}</option>`).join("");
  if (pendingProfile) { byId("profName").value = pendingProfile.name; nat.value = pendingProfile.nationality; byId("profAge").value = pendingProfile.age; }
  byId("startTitlePane").style.display = "none";
  byId("startTeamPane").style.display = "none";
  byId("startProfilePane").style.display = "";
  byId("startScreen").scrollTop = 0;
}
function confirmProfile() {
  const name = (byId("profName").value || "").trim();
  const ageRaw = parseInt(byId("profAge").value, 10);
  const age = Number.isFinite(ageRaw) ? ageRaw : 40; // 나이는 어떤 숫자든 허용 (비우면 40)
  if (!name) { notify("이름을 입력하세요."); return; }
  pendingProfile = { name: name.slice(0, 20), nationality: byId("profNation").value || "대한민국", age };
  renderTeamPicker();
  byId("startProfilePane").style.display = "none";
  byId("startTeamPane").style.display = "";
  byId("startScreen").scrollTop = 0;
}
function backToProfile() {
  byId("startTeamPane").style.display = "none";
  byId("startProfilePane").style.display = "";
}

function closeTeamPicker() {
  byId("startTitlePane").style.display = "";
  byId("startTeamPane").style.display = "none";
  byId("startProfilePane").style.display = "none";
}

function renderTeamPicker() {
  setHtml("teamPickGrid", pickPreview.teams.map(t => {
    const pay = getTeamPayrollWon(t);
    return `
      <button class="team-pick ${t.id === pickTeamId ? "is-picked" : ""}" style="--c1:${t.colors[0]};--c2:${t.colors[1]}" onclick="selectPickTeam(${t.id})">
        <span class="team-pick-stripe"></span>
        <span class="team-pick-name">${esc(t.name)}</span>
        <span class="team-pick-meta">${esc(t.city)} · ${Math.round(t.stadiumCap / 1000 * 10) / 10}천석</span>
        <span class="team-pick-stats">
          <span>전력 <b>${t.rating}</b></span>
          <span>연봉 <b>${formatWon(pay)}</b></span>
        </span>
        <span class="team-pick-meta">${WEALTH_LABEL[t.wealthTier] || ""}</span>
        <span class="team-pick-meta">구단주 목표: ${esc(OWNER_GOALS[t.owner.goal] ? OWNER_GOALS[t.owner.goal].label : OWNER_GOALS[INITIAL_OWNER_GOALS[t.id] || "PS"].label)} · ${esc(OWNER_SPEND[t.owner.spend] ? OWNER_SPEND[t.owner.spend].label : OWNER_SPEND[INITIAL_OWNER_SPEND[t.id] || "NORMAL"].label)}</span>
        <span class="team-pick-meta">구단 명성: ${(() => { const prev = state; state = pickPreview; const pr = getTeamPrestige(t); state = prev; return `${pr.grade} (${pr.score})`; })()}</span>
      </button>`;
  }).join(""));
  const btn = byId("btnConfirmTeam");
  const chosen = pickPreview.teams.find(t => t.id === pickTeamId);
  btn.disabled = !chosen;
  btn.textContent = chosen ? `${chosen.name}로 시작` : "구단을 선택하세요";
}

function selectPickTeam(id) {
  pickTeamId = id;
  renderTeamPicker();
}

// 새 게임은 첫 시즌 시범경기 시작 이틀 전에서 시작 (2027: 3월 11일 → 3월 13일 시범경기 → 3월 27일 개막)
// 드래프트·연봉 협상은 끝난 상태. (예전: 1월 1일 오프시즌에서 시작)
const NEW_GAME_OFFSEASON_DAY = 31; // 12월 1일 = 0 → 1월 1일 = 31
const NEW_GAME_PRESEASON_LEAD = 2; // 시범경기 며칠 전에 시작
function startNewGameAtNewYear() {
  if (!state || (state.gamesPlayed || 0) > 0 || isOffseason() || state.newGameStartDone) return;
  state.newGameStartDone = true;
  state.seriesPlanV = 2;
  state.allStarFrom = state.allStarFrom || state.seasonYear;
  state.openingV2From = state.openingV2From || state.seasonYear;
  state.offseason = { active: false, day: 0 };
  state.salaryTalks = state.salaryTalks || [];
  state.foreignResignYear = state.seasonYear; // 새로 만든 외국인 계약은 이미 체결된 상태
  state.calendarDay = NEW_GAME_OFFSEASON_DAY + 31; // 오프시즌을 지난 것으로
  const ps = preseasonState();
  ps.pre = NEW_GAME_PRESEASON_LEAD - 1; // 남은 대기일 (0이면 다음 진행이 시범경기 1일차)
}
// 시범경기 전 대기 중인 날짜: 첫 시범경기일 - (남은 대기일 + 1)
function preseasonWaitDate() {
  const ps = preseasonState();
  return new Date(preseasonDates(state.seasonYear)[0].getTime() - ((ps.pre || 0) + 1) * 86400000);
}
function confirmTeamPick() {
  if (!pickPreview || pickTeamId === null) return;
  pickPreview.teams.forEach(t => { t.isUser = (t.id === pickTeamId); syncGmSlot(t); });
  pickPreview.activeThemeTeamId = pickTeamId;
  if (pendingProfile) {
    pickPreview.managerName = pendingProfile.name;
    pickPreview.userNationality = pendingProfile.nationality;
    pickPreview.userBirthYear = (pickPreview.seasonYear || 2026) - pendingProfile.age;
  }
  commitStartTargetSlot();
  state = pickPreview;
  pickPreview = null;
  startNewGameAtNewYear();
  hasSaveData = true;
  saveNow();
  populateAllSelects();
  hideStartScreen();
  showView("office");
  renderAll();
}

/* ==================== 오피스 '오늘' 요약 카드 ==================== */
function renderHomeSummary(userTeam) {
  const box = byId("homeSummaryBox");
  if (!box) return;
  const sorted = sortByWinPct(state.teams);
  const rank = sorted.findIndex(t => t.id === userTeam.id) + 1;
  const leader = sorted[0];
  const gb = rank === 1 ? "-" : (((leader.w - userTeam.w) + (userTeam.l - leader.l)) / 2).toFixed(1);
  const hist = state.userGameHistory || [];
  const last10 = hist.slice(0, 10);
  const w10 = last10.filter(g => g.won === true).length;
  const d10 = last10.filter(g => g.won === null).length;
  let streak = "";
  const decided = hist.filter(g => g.won !== null);
  if (decided.length) {
    let n = 0;
    while (n < decided.length && decided[n].won === decided[0].won) n++;
    streak = `${n}${decided[0].won ? "연승" : "연패"}`;
  }
  const dots = last10.slice().reverse().map(g => `<span class="form-dot ${g.won === null ? "is-d" : g.won ? "is-w" : "is-l"}"></span>`).join("");
  const payrollWon = getCapPayrollWon(userTeam);
  const capWon = ensureRulesShape(state.rules).capUpperWon;
  const alerts = [];
  if (payrollWon > capWon) alerts.push(`💸 샐러리캡(상위 40명) ${formatWon(payrollWon - capWon)} 초과`);
  const trust = userTeam.owner ? userTeam.owner.trust : 60;
  if (trust <= 30) alerts.push(`⚠️ 구단주 신뢰도 ${trust} — 해임 위험`);
  const injured = (userTeam.roster || []).filter(p => p.injury && p.injury.daysLeft > 0).length;
  if (injured) alerts.push(`🩹 부상자 ${injured}명`);
  const seasonDone = isRegularSeasonOver() && state.gamesPlayed > 0;
  const openTalks = (state.salaryTalks || []).filter(x => x.status === "OPEN").length;
  const holdTalks = (state.salaryTalks || []).filter(x => x.status === "UNSIGNED").length;
  if (isOffseason()) alerts.unshift(`🗓️ 오프시즌 ${offseasonDateLabel(state.offseason.day)}${openTalks ? ` · 연봉 미계약 ${openTalks}명 (마감 1월 31일, D-${Math.max(0, SALARY_DEADLINE_DAY - state.offseason.day)})` : " · 연봉 계약 완료"}`);
  if (sdUnfinished()) { const sdd = state.secondDraft; alerts.unshift(secondDraftOpenNow() ? `🔁 오늘은 2차 드래프트 날 — [플레이 볼!]로 드래프트장에 입장하세요` : `🔁 2차 드래프트 ${secondDraftDayLabel()} · 보호선수 35명 ${sdd && Array.isArray(sdd.userProtect) ? "제출 완료" : "미제출 (영입/이적 → 2차 드래프트)"}`); }
  if (isOffseason() && draftUnfinished()) alerts.unshift(draftOpenNow() ? `📋 오늘은 신인 드래프트 날 — [플레이 볼!] 또는 영입/이적 → 신인 드래프트에서 드래프트장에 입장하세요` : `📋 신인 드래프트 ${draftDayLabel()} (D-${draftDaysLeft()})`);
  if (holdTalks) alerts.push(`📝 미계약 보류선수 ${holdTalks}명 — 계약 전까지 1군 불가`);
  const negoing = (state.freeAgents || []).concat(state.freeAgentPool || []).filter(e => e && e.negStartDay != null).length;
  if (negoing) alerts.push(`🤝 협상 중인 FA/자유계약 선수 ${negoing}명`);
  const compN = (state.faComp || []).length;
  if (compN) alerts.unshift(`🛡️ FA 보상 처리 ${compN}건 — 영입/이적 → FA 시장에서 보호선수 지정/보상선수 지명`);
  const defTxt = deficitStatusHtml(userTeam);
  if (defTxt) alerts.unshift(defTxt);
  const offersN = (state.tradeOffers || []).filter(o => o.expiresDay >= calDay()).length;
  if (offersN) alerts.unshift(`📨 트레이드 제의 ${offersN}건 — 아래 메일함에서 수락·협상·거절`);
  const extReq = (state.extensionRequests || []).length;
  if (extReq) alerts.unshift(`✍️ 재계약 요청 ${extReq}건 — 영입/이적 → FA 시장에서 응답하세요`);

  box.innerHTML = `
    <div class="home-top">
      <div class="home-rank"><b>${rank}</b><span>위</span></div>
      <div class="home-record">
        <div class="home-wl">${wlText(userTeam)} <span class="sub-info">(${formatPct(userTeam.w, userTeam.l)})</span></div>
        <div class="sub-info">승차 ${gb}${streak ? " · " + streak : ""} · ${isOffseason() ? `오프시즌 ${offseasonDateLabel(state.offseason.day)}` : formatGameDateLabel(state.seasonYear, state.gamesPlayed)}</div>
      </div>
    </div>
    ${last10.length ? `<div class="home-form"><span class="sub-info">최근 ${last10.length}경기 ${w10}승${d10 ? ` ${d10}무` : ""} ${last10.length - w10 - d10}패</span><span class="form-dots">${dots}</span></div>` : `<div class="sub-info">아직 치른 경기가 없습니다. 상단의 <b>플레이 볼!</b>로 개막전을 시작하세요.</div>`}
    ${hist[0] ? `<div class="home-last">${hist[0].won === null ? "➖" : hist[0].won ? "✅" : "❌"} ${esc(hist[0].text)}</div>` : ""}
    ${seasonDone ? `<div class="home-alert">${!state.postseason || state.postseason.year !== state.seasonYear
      ? "🏁 정규시즌 종료! [플레이 볼!]을 누르면 포스트시즌(와일드카드 → 준PO → PO → 한국시리즈)이 시작됩니다."
      : state.postseason.done ? `🏆 ${esc(postseasonStatusText())} · [플레이 볼!]을 누르면 오프시즌(12월 1일~1월 31일)이 시작됩니다.`
      : `🍂 포스트시즌 진행 중 · ${esc(postseasonStatusText())}${state.postseason.seeds.includes(userTeam.id) && !state.postseason.series.some(x => x.winnerId != null && (x.highId === userTeam.id || x.lowId === userTeam.id) && x.winnerId !== userTeam.id) ? "" : " (내 팀 탈락)"}`}</div>` : ""}
    ${alerts.map(a => `<div class="home-alert">${esc(a)}</div>`).join("")}
    ${unhappyListHtml(userTeam)}
    <div class="home-prestige">${prestigeBadgeHtml(userTeam)}</div>
    <label class="home-toggle">
      <input type="checkbox" ${state.liveGameMode ? "checked" : ""} onchange="toggleLiveGameMode(this.checked)" />
      <span><b>내 경기 직접 지휘</b> <button type="button" class="help-btn" aria-label="직접 지휘 도움말" onclick="event.preventDefault();event.stopPropagation();notify('켜면 [플레이 볼!]에서 내 경기를 이닝마다 직접 진행합니다. (+7일·시즌 완주는 자동으로 진행)')">?</button></span>
    </label>
    <div class="home-links">
      <button class="btn-sm" onclick="showView('lineup');renderActiveTab('lineup')">라인업</button>
      <button class="btn-sm" onclick="showView('roster');renderActiveTab('roster')">로스터</button>
      <button class="btn-sm" onclick="showView('standings');renderActiveTab('standings')">순위표</button>
      <button class="btn-sm" onclick="showView('market');renderActiveTab('market')">영입/이적</button>
      ${isOffseason() || openTalks || holdTalks ? `<button class="btn-sm" onclick="openSalaryTalksTab('SALTALK')">연봉 협상</button>` : ""}
    </div>
  `;
}

/* ==================== 오프라인/앱 설치 (서비스워커) ==================== */
function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("./sw.js").then(reg => {
    // 앱을 켤 때마다 새 버전 확인
    reg.update().catch(() => {});
  }).catch(e => console.warn("서비스워커 등록 실패:", e));
  // 새 서비스워커가 적용되면 (업데이트 배포 후) 새로고침 안내
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) byId("swUpdateBar").style.display = "flex";
  });
}

/* ==================== 글꼴 설정 ==================== */
// 화면 글꼴은 게임 세이브가 아니라 이 기기의 화면 설정이라 localStorage에 따로 저장
const FONT_STORAGE_KEY = "kbo_gm_font_family";
const FONT_FAMILIES = {
  hyosung: '"HS Hyosung", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif',
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif'
};

function applyFontFamily(key) {
  const k = FONT_FAMILIES[key] ? key : "hyosung";
  document.documentElement.style.setProperty("--font-main", FONT_FAMILIES[k]);
  return k;
}

// index.html의 글꼴 선택(onchange="onFontFamilyChange(this.value)")에서 호출.
// 값 대신 select 요소나 이벤트를 넘겨도 동작
function onFontFamilyChange(arg) {
  let key = arg;
  if (arg && typeof arg === "object") key = arg.value ?? (arg.target && arg.target.value);
  if (key === undefined) key = getVal("fontFamilySelect", "hyosung");
  const applied = applyFontFamily(String(key));
  try { localStorage.setItem(FONT_STORAGE_KEY, applied); } catch (_) {}
  setVal("fontFamilySelect", applied);
}

function loadSavedFontFamily() {
  let key = "hyosung";
  try { key = localStorage.getItem(FONT_STORAGE_KEY) || "hyosung"; } catch (_) {}
  const applied = applyFontFamily(key);
  setVal("fontFamilySelect", applied);
}

/* ==================== 초기화 ==================== */

window.addEventListener("DOMContentLoaded", async () => {
  loadSavedFontFamily();
  applyTabOrder("main");
  applyTabOrder("market");
  const loaded = await loadFromStorage();
  hasSaveData = !!loaded;
  // 저장된 게임이 없으면 화면 뒤를 채울 임시 리그만 만들고 저장은 구단 선택 후에
  if (!loaded) state = createFreshLeague(GAME_START_YEAR);
  populateAllSelects();
  // 서브탭 초기 강조 상태 맞추기
  markSubTab("lineup", activeLineupSubTab);
  markSubTab("batterSplit", activeBatterSplit);
  markSubTab("market", activeMarketSubTab);
  markSubTab("market", activeMarketSubTab);
  markSubTab("records", activeRecordsSubTab);
  renderAll();
  showStartScreen();
  registerServiceWorker();
});

// 이 줄까지 실행됐다면 script.js 전체가 정상적으로 불러와진 것 (index.html의 오류 안내 배너가 확인함)
window.__KBO_SCRIPT_READY__ = true;

/* ==================== 표 정렬: 기록 표 제목 칸을 누르면 정렬 (다시 누르면 반대로) ==================== */
const tableSortState = {};
const TABLE_POS_ORDER = ["SP", "RP", "MR", "SU", "CP", "CL", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];
function sortCellValue(td) {
  const t = (td ? td.textContent : "").trim();
  if (!t || t === "-") return null;
  if (TABLE_POS_ORDER.includes(t)) return t; // 1B·2B·3B를 숫자로 읽지 않게
  const m = /^[+-]?\d*\.?\d+/.exec(t.replace(/,/g, ""));
  if (m && /^[+\-\d.]/.test(t)) {
    let v = parseFloat(m[0]);
    if (/억/.test(t)) v *= 10000; // 연봉: 억 → 만 단위로 비교
    return v;
  }
  return t;
}
function sortKeyFor(table) {
  const host = table.closest("[id]");
  return host ? `${host.id}` : null;
}
function applyTableSort(table, col, dir) {
  const tb = table.tBodies[0];
  if (!tb) return;
  const rows = [...tb.rows];
  const fixed = rows.filter(r => r.classList.contains("fin-total"));
  const body = rows.filter(r => !r.classList.contains("fin-total"));
  body.sort((a, b) => {
    const va = sortCellValue(a.cells[col]), vb = sortCellValue(b.cells[col]);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    const pa = TABLE_POS_ORDER.indexOf(va), pb = TABLE_POS_ORDER.indexOf(vb);
    const c = typeof va === "number" && typeof vb === "number" ? va - vb
      : pa >= 0 && pb >= 0 ? pa - pb // 포지션 칸: 투수 → C 1B 2B 3B SS LF CF RF DH 순
      : String(va).localeCompare(String(vb), "ko");
    return dir === "asc" ? c : -c;
  });
  [...body, ...fixed].forEach(r => tb.appendChild(r));
  const ths = table.tHead ? table.tHead.rows[0].cells : [];
  [...ths].forEach((th, i) => { th.classList.toggle("sort-asc", i === col && dir === "asc"); th.classList.toggle("sort-desc", i === col && dir === "desc"); });
}
document.addEventListener("click", e => {
  const th = e.target.closest(".stats-wide thead th, .sortable thead th");
  if (!th || th.closest(".no-sort")) return;
  const table = th.closest("table");
  if (!table || !table.tHead || table.tHead.rows.length !== 1) return;
  const col = th.cellIndex;
  const key = sortKeyFor(table);
  const prev = key ? tableSortState[key] : null;
  const firstVal = [...(table.tBodies[0] || { rows: [] }).rows].map(r => sortCellValue(r.cells[col])).find(v => v !== null);
  const dir = prev && prev.col === col ? (prev.dir === "desc" ? "asc" : "desc") : (typeof firstVal === "number" ? "desc" : "asc");
  if (key) tableSortState[key] = { col, dir };
  applyTableSort(table, col, dir);
});
// 다시 그려진 표에도 마지막 정렬을 유지
new MutationObserver(muts => {
  const seen = new Set();
  muts.forEach(m => m.addedNodes.forEach(n => {
    if (n.nodeType !== 1) return;
    const tables = n.matches && n.matches("table") ? [n] : [...(n.querySelectorAll ? n.querySelectorAll(".stats-wide table, table.sortable") : [])];
    tables.forEach(t => { if (seen.has(t)) return; seen.add(t); const k = sortKeyFor(t); const st = k && tableSortState[k]; if (st && t.tHead && t.tHead.rows.length === 1) applyTableSort(t, st.col, st.dir); });
  }));
}).observe(document.documentElement, { childList: true, subtree: true });
// ===== [프런트] 스카우터 화면 =====
function scoutAreaVal(s, k) { return ensureCoachRatings(s)[k] || 40; }
function scoutCandRow(s, sub, btn) {
  const st = ensureScoutStyle(s);
  return `<div class="scout-cand"><div class="scout-cand-main"><b>${esc(s.name)}</b> <span class="scout-style">${esc(st)}</span><div class="sub-info">${sub}</div><div class="sub-info">${SCOUT_AREAS.map(([k, l]) => `${l} <b>${scoutAreaVal(s, k)}</b>`).join(" · ")}</div></div>${btn}</div>`;
}
function renderScoutPanel() {
  const team = getUserTeam();
  const box = byId("frontScoutBox");
  if (!box || !team) return;
  ensureTeamScouter(team);
  const sc = team.scouter;
  const ageOf = s => s.birthDate ? state.seasonYear - parseInt(s.birthDate.slice(0, 4), 10) : "-";
  const bonus = scoutBudgetBonus(team);
  const budgetOpts = [];
  for (let v = SCOUT_BUDGET_MIN; v <= SCOUT_BUDGET_MAX; v += SCOUT_BUDGET_STEP) budgetOpts.push([String(v), formatWon(v)]);
  const scout = team.scoutRating;
  let cur;
  if (sc) {
    const sty = SCOUT_STYLES[ensureScoutStyle(sc)];
    const rows = SCOUT_AREAS.map(([k, label]) => {
      const base = scoutAreaVal(sc, k), sb = sty.b[k] || 0;
      return `<tr><th>${label} 스카우팅</th><td>${base}</td><td class="${sb > 0 ? "money-pos" : sb < 0 ? "res-loss" : ""}">${sb > 0 ? "+" : ""}${sb || "-"}</td><td class="money-pos">${bonus ? `+${bonus}` : "-"}</td><td><b>${scoutEff(team, k)}</b></td></tr>`;
    }).join("");
    const ib = Math.round((scoutEff(team, "scoutIntl") - 50) / 5);
    cur = `<div class="scout-card">
      <div class="scout-head"><b class="clickable-name" role="button" tabindex="0" onclick="openScouterDetailPage(${team.id})">${esc(sc.name)}</b> <span class="sub-info">${ageOf(sc)}세 · ${esc(sc.nationality || "대한민국")}${sc.prevRole && sc.prevRole !== "스카우터" ? ` · 전 ${esc(sc.prevRole)}` : ""} · 등번호 없음</span></div>
      <div class="mt-6">성향 <span class="scout-style">${esc(sc.scoutStyle)}</span> <span class="sub-info">${esc(sty.desc)}</span></div>
      <div class="sub-info mt-6">연봉 ${formatWon(sc.salaryWon)} · 계약 ${state.seasonYear + (sc.contractYears || 1) - 1}년까지 · 만료 시 ${sc.autoExtend === false ? "재계약 안 함" : "자동 재계약"}</div>
      <div class="table-wrap mt-6"><table class="fin-table scout-tbl"><thead><tr><th>분야</th><th>기본</th><th>성향</th><th>비용 효과</th><th>최종</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="sub-info mt-6">팀 스카우트 등급 <b>${scout}</b> → 신인 드래프트 표시 오차 ±${Math.max(1, Math.round((100 - scout) / 5))} · 육성 테스트 ±${Math.max(1, Math.round((100 - scout) / 8))}<br>프로 스카우팅 ${scoutEff(team, "scoutPro")} → 트레이드 조언 정확도 · 해외 스카우팅 ${scoutEff(team, "scoutIntl")} → 외국인 대체 후보 수준 ${ib >= 0 ? "+" : ""}${ib}</div>
      <div class="filter-row mt-10"><button class="btn-sub btn-xs" onclick="toggleScouterAutoExtend()">${sc.autoExtend === false ? "자동 재계약 켜기" : "자동 재계약 끄기"}</button><button class="btn-xs btn-danger-xs" onclick="dismissScouter()">해임</button></div>
    </div>`;
  } else {
    cur = `<div class="cap-alert">스카우터가 없어요. 스카우트 등급이 ${scout}까지 떨어져 신인·육성 테스트 평가 오차가 커집니다. 아래에서 임명하거나 영입하세요.</div>`;
  }
  const st2 = getSecondTeamForFirstTeam(team);
  const staffCands = [[team, false], [st2, true]].flatMap(([o, is2nd]) => ((o && o.staffList) || []).map((s, i) => ({ s, i, is2nd })))
    .filter(({ s }) => s.role !== "감독" && s.role !== GM_ROLE)
    .sort((a, b) => scoutAvg(b.s) - scoutAvg(a.s));
  const market = (state.coachFA || []).map((x, i) => ({ x, i }))
    .filter(({ x }) => !["감독", "단장", GM_ROLE].includes(x.staff.role))
    .sort((a, b) => scoutAvg(b.x.staff) - scoutAvg(a.x.staff)).slice(0, 12);
  box.innerHTML = `
    <div class="section-title">스카우터 <span class="sub-info">(구단당 1명 · 코치 명단·등번호 없음)</span></div>
    ${cur}
    <div class="section-title mt-10">스카우트 비용 <span class="sub-info">(연간 · 운영 예산에서 차감)</span></div>
    <div class="filter-row"><select id="scoutBudgetSel" aria-label="스카우트 비용" onchange="setScoutBudget(this.value)">${optionsHtml(budgetOpts.map(([v, l]) => [v, Number(v) === SCOUT_BUDGET_DEFAULT ? `${l} (기본)` : l]), String(team.scoutBudgetWon))}</select>
      <span class="sub-info">비용 효과 <b class="money-pos">+${bonus}</b> · 스카우터 능력이 좋을수록 같은 비용으로 더 큰 효과</span></div>
    <div class="section-title mt-10">선수 선호 <span class="sub-info">(팀 방향 '${TEAM_DIRECTIONS[teamDirectionOf(team)].label}' 기준 · 신인·2차 드래프트 추천에 반영 · 부족한 포지션 우선)</span></div>
    <div class="scout-pref" style="--n:5">${SCOUT_PREFS.map((x, i) => `<button class="${scoutPrefOf(team) === i ? "btn-main" : "btn-sub"} btn-xs" onclick="setScoutPref(${i})">${x.label.replace(/ (매우 )?선호$/, "<br>$1선호")}</button>`).join("")}</div>
    <div class="sub-info mt-6">현재 능력 ${Math.round(SCOUT_PREFS[scoutPrefOf(team)].w * 100)}% · 잠재력 ${Math.round((1 - SCOUT_PREFS[scoutPrefOf(team)].w) * 100)}% 반영${(() => { const n = scoutPosNeeds(team); const weak = Object.entries(n).filter(([, v]) => v >= 4).sort((a, b) => b[1] - a[1]).map(([k]) => posKoreanCode(k)); return weak.length ? ` · 보강 필요: <b>${weak.join(", ")}</b>` : " · 크게 부족한 포지션 없음"; })()}</div>
    <div class="section-title mt-10">우리 코치 중에서 임명 <span class="sub-info">(맡던 보직은 공석 · 등번호 반납)</span></div>
    <div class="scout-cands">${staffCands.map(({ s, i, is2nd }) => scoutCandRow(s, `${is2nd ? "2군 " : ""}${esc(s.role)}${s.number != null && s.number !== "" ? ` · ${numText(s)}` : ""} · 연봉 ${formatWon(s.salaryWon)}`, `<button class="btn-xs" onclick="appointScouterFromStaff(${is2nd}, ${i})">임명</button>`)).join("") || `<div class="sub-info">임명할 코치가 없어요.</div>`}</div>
    <div class="section-title mt-10">코치 시장에서 영입 <span class="sub-info">(스카우트 능력 순 12명 · 2년 계약)</span></div>
    <div class="scout-cands">${market.map(({ x, i }) => scoutCandRow(x.staff, `${esc(x.staff.role)} · 전 ${esc(x.fromTeam || "무소속")} · 요구 ${formatWon(x.askWon)}`, `<button class="btn-xs" onclick="hireScouterFromMarket(${i})">영입</button>`)).join("") || `<div class="sub-info">시장에 후보가 없어요. (시즌이 끝나면 코치 시장이 열립니다)</div>`}</div>`;
}
function setScoutBudget(v) {
  const team = getUserTeam();
  team.scoutBudgetWon = clampScoutBudget(v);
  ensureTeamBoardAndBudget(team);
  refreshScoutRating(team);
  saveToStorage();
  renderFront();
}
function replaceScouterText(team) {
  const old = team.scouter;
  return old ? `\n기존 스카우터 ${old.name}은(는) 코치 시장으로 나가고 1년치 연봉 ${formatWon(old.salaryWon)}을 지급합니다.` : "";
}
function releaseOldScouter(team) {
  const old = team.scouter;
  if (!old) return;
  team.releasePaidWon = (team.releasePaidWon || 0) + (old.salaryWon || 0);
  scouterToMarket(team, "교체");
}
function appointScouterFromStaff(is2nd, idx) {
  const team = getUserTeam();
  const obj = is2nd ? getSecondTeamForFirstTeam(team) : team;
  const s = obj && (obj.staffList || [])[idx];
  if (!s || s.role === "감독" || s.role === GM_ROLE) return;
  if (!confirm(`${s.name}(${is2nd ? "2군 " : ""}${s.role})을(를) 스카우터로 임명할까요?\n${s.role} 자리는 공석이 되고 등번호${s.number != null && s.number !== "" ? ` ${numText(s)}` : ""}는 반납합니다. 연봉·계약은 그대로예요.${replaceScouterText(team)}`)) return;
  releaseOldScouter(team);
  const oldRole = s.role;
  obj.staffList = obj.staffList.filter(x => x !== s);
  obj.vacantRoles = [...new Set([...(obj.vacantRoles || []), oldRole])];
  s.prevRole = oldRole;
  setupScouter(team, s);
  ensureTeamBoardAndBudget(team);
  refreshScoutRating(team);
  pushLeagueNews("코치", { 팀: team.name, 선수: `${oldRole} ${s.name} 스카우터 임명`, 금액: "" });
  saveToStorage();
  renderAll();
  notify(`${s.name}을(를) 스카우터로 임명했습니다. (${oldRole} 공석)`);
}
function hireScouterFromMarket(faIdx) {
  const team = getUserTeam();
  const x = (state.coachFA || [])[faIdx];
  if (!x) return;
  if (!confirm(`${x.staff.name}을(를) 스카우터로 2년 · 연 ${formatWon(x.askWon)}에 영입할까요?${replaceScouterText(team)}`)) return;
  releaseOldScouter(team);
  state.coachFA = state.coachFA.filter(y => y !== x);
  const s = x.staff;
  if (s.role !== "스카우터") s.prevRole = s.role;
  s.salaryWon = x.askWon; s.contractYears = 2; s.autoExtend = true;
  setupScouter(team, s);
  ensureTeamBoardAndBudget(team);
  refreshScoutRating(team);
  pushLeagueNews("코치", { 팀: team.name, 선수: `스카우터 ${s.name} 영입 (전 ${x.fromTeam || "무소속"})`, 금액: `2년 · 연 ${formatWon(s.salaryWon)}` });
  saveToStorage();
  renderAll();
  notify(`${s.name} 스카우터 영입 완료`);
}
function dismissScouter() {
  const team = getUserTeam();
  const s = team.scouter;
  if (!s) return;
  const pay = (s.salaryWon || 0) * Math.max(1, s.contractYears || 1);
  if (!confirm(`스카우터 ${s.name}을(를) 해임할까요?\n남은 계약 연봉 ${formatWon(pay)}을 지급합니다.`)) return;
  team.releasePaidWon = (team.releasePaidWon || 0) + pay;
  scouterToMarket(team, "해임");
  ensureTeamBoardAndBudget(team);
  refreshScoutRating(team);
  pushLeagueNews("코치", { 팀: team.name, 선수: `스카우터 ${s.name} 해임`, 금액: "" });
  saveToStorage();
  renderAll();
}
function toggleScouterAutoExtend() {
  const team = getUserTeam();
  if (!team.scouter) return;
  team.scouter.autoExtend = team.scouter.autoExtend === false;
  saveToStorage();
  renderFront();
}

// ===== 스카우터 추천: 분야 능력(최종값)이 낮을수록 판단이 흔들림 (같은 대상이면 같은 판단) =====
function scoutNoise(team, id, area, spread) {
  const eff = scoutEff(team, area);
  const key = `${(team.scouter && team.scouter.id) || "x"}|${id}|${area}`;
  let h = 0; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return ((h % 1000) / 1000 - 0.5) * 2 * spread * Math.max(0, (80 - eff) / 60);
}
function scoutRecommend(team, area, items, idOf, valOf, n = 3, spread = 12) {
  if (!team || !team.scouter) return [];
  return items.map(x => ({ x, v: valOf(x) + scoutNoise(team, idOf(x), area, spread) })).sort((a, b) => b.v - a.v).slice(0, n).map(o => o.x);
}
function scoutSure(eff) { return eff >= 65 ? "자신 있습니다" : eff >= 45 ? "괜찮은 선택일 겁니다" : "확신은 없습니다"; }
function scoutRecBox(team, area, areaLabel, lines) {
  const sc = team.scouter;
  if (!sc) return `<div class="scout-rec sub-info">🔎 스카우터가 없어 추천을 받을 수 없어요. (프런트 › 스카우터)</div>`;
  if (!lines.length) return "";
  const eff = scoutEff(team, area);
  return `<div class="scout-rec"><div class="scout-rec-head">🔎 스카우터 ${esc(sc.name)} 추천 <span class="sub-info">(${areaLabel} ${eff} · ${esc(sc.scoutStyle)} · ${SCOUT_PREFS[scoutPrefOf(team)].label}) "${scoutSure(eff)}"</span></div>${lines.join("")}</div>`;
}
// ===== 스카우터 선호(팀 방향 5단계): 즉시전력감 ↔ 유망주 · 부족한 포지션 우선 =====
const SCOUT_PREFS = [
  { label: "즉시전력감 매우 선호", w: 0.9 }, { label: "즉시전력감 선호", w: 0.7 }, { label: "중간", w: 0.5 },
  { label: "유망주 선호", w: 0.3 }, { label: "유망주 매우 선호", w: 0.1 }
];
function scoutPrefOf(team) { const i = Number.isInteger(team && team.scoutPref) ? team.scoutPref : 2; return Math.max(0, Math.min(4, i)); }
function setScoutPref(v) { const t = getUserTeam(); t.scoutPref = Math.max(0, Math.min(4, parseInt(v, 10) || 0)); saveToStorage(); renderFront(); }
// 포지션별 부족도 0~10: 그 포지션 상위 선수(선발 5·불펜 6·야수 1명) 현재 능력이 리그 평균보다 낮을수록 큼
const SCOUT_POS_LIST = ["SP", "RP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];
function scoutPosStrength(team) {
  const by = {};
  (team.roster || []).filter(p => p.level !== "군보류" && !isHurt(p)).forEach(p => { (by[p.pos] = by[p.pos] || []).push(getPlayerOvrMetrics(p).current2080); });
  const out = {};
  SCOUT_POS_LIST.forEach(pos => {
    const n = pos === "SP" ? 5 : pos === "RP" ? 6 : 1;
    const arr = (by[pos] || []).sort((x, y) => y - x);
    out[pos] = Array.from({ length: n }, (_, i) => arr[i] ?? 30).reduce((x, v) => x + v, 0) / n;
  });
  return out;
}
function scoutPosNeeds(team) {
  const all = state.teams.map(scoutPosStrength);
  const mine = scoutPosStrength(team);
  const need = {};
  SCOUT_POS_LIST.forEach(pos => {
    const lg = all.reduce((x, o) => x + o[pos], 0) / all.length;
    need[pos] = Math.max(0, Math.min(10, Math.round((lg - mine[pos]) * 1.2)));
  });
  return need;
}
function scoutPrefValue(team, cur, pot, pos, age, needs) {
  const w = SCOUT_PREFS[scoutPrefOf(team)].w;
  let v = cur * w + pot * (1 - w) + (needs[pos] || 0) * 0.8;
  if (w <= 0.3 && age >= 29) v -= (age - 28) * 1.5; // 유망주 선호면 나이 많은 선수 감점
  return v;
}
// 협상 화면 스카우터 한마디: 우리 팀 같은 포지션 주전급보다 얼마나 나은지 + 선호 + 부족도
function scoutVerdict(team, p, ctx = null) {
  const sc = team && team.scouter;
  if (!sc || !p) return null;
  const area = p.isForeign ? "scoutIntl" : "scoutPro";
  const m = getPlayerOvrMetrics(p);
  const str = ((ctx && ctx.str) || scoutPosStrength(team))[p.pos] ?? 45;
  const needs = (ctx && ctx.needs) || scoutPosNeeds(team);
  const w = SCOUT_PREFS[scoutPrefOf(team)].w;
  let v = (m.current2080 - str) * w * 1.2 + (m.potential2080 - str) * (1 - w) * 0.7 + (needs[p.pos] || 0) * 0.8;
  if (w <= 0.3 && (p.age || 28) >= 29) v -= ((p.age || 28) - 28) * 1.5;
  v += scoutNoise(team, p.id, area, 6);
  const [txt, short, cls] = v >= 4 ? ["이 선수는 필요합니다!", "필요!", "money-pos"] : v >= -2 ? ["있으면 좋아요", "있으면 좋아요", "highlight"] : ["굳이?", "굳이?", "res-loss"];
  const pk = posKoreanCode(p.pos);
  const why = (needs[p.pos] || 0) >= 4 ? `${pk} 자리가 약합니다` : m.current2080 > str + 3 ? `지금 ${pk} 주전보다 낫습니다` : m.current2080 < str - 3 ? `우리 ${pk} 주전보다 아래입니다` : `우리 ${pk} 주전과 비슷합니다`;
  return { txt, short, cls, why, area, eff: scoutEff(team, area) };
}
// 우리 선수 재계약: 이 선수가 빠지면 그 포지션이 얼마나 약해지는지로 판단
function scoutVerdictOwn(team, p) {
  if (!team || !team.scouter || !p) return null;
  const without = { ...team, roster: team.roster.filter(x => x !== p) };
  const strW = scoutPosStrength(without)[p.pos] ?? 30, strNow = scoutPosStrength(team)[p.pos] ?? 30;
  const all = state.teams.map(scoutPosStrength);
  const lg = all.reduce((a, o) => a + (o[p.pos] || 0), 0) / all.length;
  const area = p.isForeign ? "scoutIntl" : "scoutPro";
  const m = getPlayerOvrMetrics(p);
  const w = SCOUT_PREFS[scoutPrefOf(team)].w;
  let v = (strNow - strW) * 1.5 + (lg - strW) * 0.5 + (m.potential2080 - m.current2080) * (1 - w) * 0.3;
  if (w <= 0.3 && (p.age || 28) >= 31) v -= ((p.age || 28) - 30) * 1.5;
  v += scoutNoise(team, p.id, area, 6);
  const pk = posKoreanCode(p.pos);
  const [txt, short, cls] = v >= 4 ? ["이 선수는 필요합니다!", "필요!", "money-pos"] : v >= 0 ? ["있으면 좋아요", "있으면 좋아요", "highlight"] : ["굳이?", "굳이?", "res-loss"];
  const why = strNow - strW >= 3 ? `빠지면 ${pk} 자리가 크게 약해집니다` : strW < lg - 2 ? `빠지면 ${pk} 자리가 리그 평균 아래로 내려갑니다` : `빠져도 ${pk} 자리는 버틸 만합니다`;
  return { txt, short, cls, why, area, eff: scoutEff(team, area) };
}
function scoutCtx(team) { return team && team.scouter ? { str: scoutPosStrength(team), needs: scoutPosNeeds(team) } : null; }
function scoutTagHtml(team, p, ctx) {
  const v = scoutVerdict(team, p, ctx);
  return v ? ` <span class="scout-tag ${v.cls}" title="스카우터: ${esc(v.why)}">🔎 ${v.short}</span>` : "";
}
// 협상 화면 스카우터 한마디: 우리 팀 같은 포지션 주전급보다 얼마나 나은지 + 선호 + 부족도
function scoutVerdictHtml(team, p, ext = false) {
  const v = ext ? scoutVerdictOwn(team, p) : scoutVerdict(team, p);
  if (!v) return "";
  return `<div class="trade-advice"><span class="sub-info">🔎 스카우터 ${esc(team.scouter.name)} <span class="sub-info">(${SCOUT_PREFS[scoutPrefOf(team)].label} · ${v.area === "scoutIntl" ? "해외" : "프로"} 스카우팅 ${v.eff})</span></span>
    <div><b class="${v.cls}">"${v.txt}"</b> ${esc(v.why)}.${v.eff < 45 ? " (확신은 없습니다)" : ""}</div></div>`;
}
function scoutNeedTag(needs, pos) { return (needs[pos] || 0) >= 4 ? ` <span class="scout-need">${posKoreanCode(pos)} 보강</span>` : ""; }
function posKoreanCode(pos) { return ({ SP: "선발", RP: "불펜", C: "포수", "1B": "1루", "2B": "2루", "3B": "3루", SS: "유격", LF: "좌익", CF: "중견", RF: "우익", DH: "지명타자" })[pos] || pos; }
// ===== 팀 방향 (유저 선택 · 구단주 신뢰도와 무관) → 스카우터 선수 선호 기본값 =====
const TEAM_DIRECTIONS = {
  WIN_NOW: { label: "윈나우", desc: "지금 우승을 노려요", pref: 0 },
  HOLD: { label: "현상 유지", desc: "전력을 지키며 꾸준히", pref: 1 },
  RETOOL: { label: "리툴링", desc: "주축은 두고 빠르게 재정비", pref: 2 },
  REBUILD: { label: "리빌딩", desc: "유망주 중심으로 새로 짜요", pref: 4 }
};
function teamDirectionOf(team) { return TEAM_DIRECTIONS[team && team.direction] ? team.direction : "HOLD"; }
// AI 구단 방향: 구단주 목표 + 현재 순위 (주 1회 갱신)
const DIR_GOAL = { WIN_NOW: "KS", HOLD: "KEEP", RETOOL: "PS", REBUILD: "REBUILD" };
function aiAutoDirection(t) {
  const g = t.owner && t.owner.goal;
  const gp = (t.w || 0) + (t.l || 0);
  const r = gp >= 30 ? currentRank(t) : 0;
  if (g === "REBUILD") return r && r <= 3 ? "RETOOL" : "REBUILD";
  if (g === "KS") return r >= 9 ? "RETOOL" : "WIN_NOW";
  if (r && r <= 2) return "WIN_NOW";
  if (r >= 9) return g === "NONE" ? "REBUILD" : "RETOOL";
  return "HOLD";
}
function effectiveDirection(team) {
  if (!team) return "HOLD";
  if (team.isUser) return teamDirectionOf(team);
  if (!TEAM_DIRECTIONS[team.direction]) team.direction = aiAutoDirection(team);
  return team.direction;
}
function updateAiDirections() {
  state.teams.forEach(t => {
    if (t.isUser) return;
    const d = aiAutoDirection(t);
    if (d !== t.direction) { t.direction = d; t.scoutPref = TEAM_DIRECTIONS[d].pref; }
  });
}
function teamDirectionHtml(team) {
  const cur = teamDirectionOf(team);
  return `<div class="section-title mt-10">팀 방향 <span class="sub-info">(구단주 신뢰도에는 영향 없음)</span></div>
    <div class="scout-pref" style="--n:4">${Object.entries(TEAM_DIRECTIONS).map(([k, d]) => `<button class="${cur === k ? "btn-main" : "btn-sub"} btn-xs" onclick="setTeamDirection('${k}')">${d.label}</button>`).join("")}</div>
    <div class="sub-info mt-6">${TEAM_DIRECTIONS[cur].desc} · 스카우터 선호 기본값: ${SCOUT_PREFS[TEAM_DIRECTIONS[cur].pref].label}<br>트레이드 조언·선수 가치 판단에 반영되고, 시즌 뒤 구단주가 새 목표를 정할 때 '${OWNER_GOALS[DIR_GOAL[cur]].label}' 쪽으로 기울어요.</div>`;
}
function setTeamDirection(k) {
  if (!TEAM_DIRECTIONS[k]) return;
  const t = getUserTeam();
  t.direction = k;
  t.scoutPref = TEAM_DIRECTIONS[k].pref; // 선호는 스카우터 화면에서 따로 바꿀 수 있음
  saveToStorage();
  renderFront();
  notify(`팀 방향을 '${TEAM_DIRECTIONS[k].label}'(으)로 정했습니다. 스카우터 선호: ${SCOUT_PREFS[t.scoutPref].label}`);
}

// ===== 코치 정원 · 연봉 규칙 =====
// 1군: 감독 제외 코치 9명 (QC코치·전력분석코치가 있으면 10명) · 트레이너/재활코치는 정원 밖
// 2군: 감독 포함 총 7자리 (빈자리는 [ 공석 ])
const FIRST_CORE_ROLES = ["감독", "수석코치", "투수코치", "불펜코치", "타격코치", "타격 보조 코치", "1루 주루코치", "3루 주루코치", "수비코치", "배터리코치", "전력분석코치", "트레이너", "재활코치"];
const SECOND_SLOT_MAX = 7;
const SECOND_AI_ROLES = ["감독", "투수코치", "타격코치", "수비코치", "배터리코치", "1루 주루코치", "트레이너"];
const QC_ROLES = ["QC코치", "전력분석코치"];
function isCapCoach(s) { return !!s && s.role !== "감독" && s.role !== GM_ROLE && s.role !== INSTRUCTOR_ROLE && staffOccupation(s.role) === "코치"; }
function firstCoachCap(list) { return 9 + ((list || []).some(s => QC_ROLES.includes(s.role)) ? 1 : 0); }
function firstCoachCount(list) { return (list || []).filter(isCapCoach).length; }
// 1군에 role 코치를 한 명 더 둘 수 있나 (replaceObj: 교체로 나가는 사람)
function firstCapBlockReason(team, role, replaceObj = null) {
  const list = (team.staffList || []).filter(s => s !== replaceObj);
  const next = [...list, { role }];
  if (!isCapCoach({ role })) return "";
  const cnt = firstCoachCount(next), cap = firstCoachCap(next);
  return cnt > cap ? `1군 코치는 감독 제외 ${cap}명까지예요 (기본 9명, QC코치·전력분석코치를 두면 10명). 지금 ${cnt - 1}명` : "";
}
function secondCapBlockReason(st, replaceObj = null) {
  const n = ((st && st.staffList) || []).filter(s => s !== replaceObj).length;
  return n >= SECOND_SLOT_MAX ? `2군 코칭스태프는 감독 포함 ${SECOND_SLOT_MAX}자리까지예요.` : "";
}
// 정원 초과 정리: 핵심 보직 우선 → 나머지는 역량 순으로 남김 (넘치는 사람은 시장으로)
function trimFirstStaffToCap(team) {
  const list = team.staffList || [];
  const coaches = list.filter(isCapCoach);
  const cap = firstCoachCap(list);
  if (coaches.length <= cap) return [];
  const keep = coaches.slice().sort((a, b) => (FIRST_CORE_ROLES.includes(b.role) - FIRST_CORE_ROLES.includes(a.role)) || (QC_ROLES.includes(b.role) - QC_ROLES.includes(a.role)) || (b.skill || 0) - (a.skill || 0)).slice(0, cap);
  const out = coaches.filter(s => !keep.includes(s));
  out.forEach(s => releaseCoachToMarket(team, s, team.name, "정원 정리"));
  return out;
}
function trimSecondStaffToCap(st, parentName) {
  const list = (st && st.staffList) || [];
  if (list.length <= SECOND_SLOT_MAX) return [];
  const pri = r => (r === "감독" ? 3 : SECOND_REQUIRED_COACH_ROLES.includes(r) ? 2 : 0);
  const keep = list.slice().sort((a, b) => pri(b.role) - pri(a.role) || (b.skill || 0) - (a.skill || 0)).slice(0, SECOND_SLOT_MAX);
  const out = list.filter(s => !keep.includes(s));
  out.forEach(s => releaseCoachToMarket(st, s, `${parentName} 2군`, "정원 정리"));
  return out;
}
// 코치 연봉: 5천만 ~ 3억, 역량(75%)과 지도 경력(25%)으로 자동 결정 (감독·단장 제외)
const COACH_SAL_MIN = 50000000, COACH_SAL_MAX = 300000000;
function isSalaryRuleStaff(s) { return !!s && s.role !== "감독" && s.role !== GM_ROLE; }
function coachSalaryWon(s) {
  const sk = toScale20To80(s.skill || 55);
  const t = Math.max(0, Math.min(1, (sk - 30) / 45)) * 0.75 + Math.max(0, Math.min(1, (s.coachYears || 0) / 20)) * 0.25;
  return Math.max(COACH_SAL_MIN, Math.min(COACH_SAL_MAX, Math.round((COACH_SAL_MIN + (COACH_SAL_MAX - COACH_SAL_MIN) * Math.pow(t, 1.4)) / 1000000) * 1000000));
}
function applyCoachSalary(s) { if (isSalaryRuleStaff(s)) s.salaryWon = coachSalaryWon(s); return s; }
// 기존 세이브 1회 정리: 코치 연봉 재설정 + 1·2군 정원 정리
// 선호 보직에 타격코치 추가: 타격·작전 코치, 타격이 가장 뛰어난 코치는 타격코치로 다시 정함 (1회)
function staffPrefHitOnce() {
  if (state.staffPrefHitV) return;
  const fix = s => {
    if (!s) return;
    const r = s.ratings || {};
    if (/타격|작전/.test(s.role || "") || (!/투수|불펜|수비|배터리|트레이너|재활|스카우터/.test(s.role || "") && (r.hit || 0) > Math.max(r.pitch || 0, r.field || 0))) s.prefTask = "타격코치";
  };
  state.teams.forEach(t => { const st = getSecondTeamForFirstTeam(t); [...(t.staffList || []), ...((st && st.staffList) || [])].forEach(fix); });
  (state.coachFA || []).forEach(x => x && fix(x.staff));
  state.staffPrefHitV = 1;
}
function ensureStaffRulesOnce() {
  if (!state || !Array.isArray(state.teams)) return;
  if (state.staffRulesV === 1) { staffPrefHitOnce(); return; }
  const moved = [];
  state.teams.forEach(t => {
    const st = getSecondTeamForFirstTeam(t);
    trimFirstStaffToCap(t).forEach(s => t.isUser && moved.push(`1군 ${s.role} ${s.name}`));
    if (st) trimSecondStaffToCap(st, t.name).forEach(s => t.isUser && moved.push(`2군 ${s.role} ${s.name}`));
    [...(t.staffList || []), ...((st && st.staffList) || []), t.scouter].forEach(s => s && applyCoachSalary(s));
  });
  (state.coachFA || []).forEach(x => { if (x && x.staff) { applyCoachSalary(x.staff); x.askWon = coachAskWon(x.staff); } });
  state.staffRulesV = 1;
  staffPrefHitOnce();
  state.teams.forEach(t => ensureTeamBoardAndBudget(t));
  if (moved.length) setTimeout(() => notify(`코치 정원 규칙(1군 감독 제외 9명 · QC/전력분석 있으면 10명, 2군 7자리)에 맞춰 정리했습니다.\n코치 시장으로 이동: ${moved.join(", ")}\n(코치 연봉도 역량·경력 기준으로 5천만~3억 사이로 다시 맞췄습니다)`), 300);
  try { saveToStorage(); } catch (_) {}
}
// ===== 재정: 선수 연봉 종류별 내역 · 샐러리캡 점검 =====
// 국내: KBO 경쟁균형세(상위 40명, 외국인·아시아쿼터·신인 제외) · 외국인: 3명 총액 400만 달러 + 재계약 연차 가산(1년당 10만 달러) · 아시아쿼터: 1인 20만 달러
const FOREIGN_TEAM_CAP_USD = 4600000, FOREIGN_RESIGN_BONUS_USD = 100000; // 규정 400만 달러 + 15% (구단 상황 차이를 감안해 일괄 적용)
function foreignCapBonusWon(p) {
  const yrs = Math.max(0, curSeasonYear() - (p.kboStartYear || curSeasonYear()));
  return yrs * FOREIGN_RESIGN_BONUS_USD * USD_KRW;
}
function payrollBreakdown(team) {
  const act = (team.roster || []).filter(p => p.level !== "군보류");
  const sal = p => Math.max(MIN_SALARY_WON, parseInt(p.salaryWon, 10) || MIN_SALARY_WON);
  const dom = act.filter(p => !p.isForeign && !p.asiaQuota);
  const reg = act.filter(p => isRegularForeign(p));
  const asia = act.filter(p => p.asiaQuota);
  const sum = a => a.reduce((x, p) => x + sal(p), 0);
  const rules = ensureRulesShape(state.rules);
  const capPay = getCapPayrollWon(team);
  const fCap = FOREIGN_TEAM_CAP_USD * USD_KRW + reg.reduce((x, p) => x + foreignCapBonusWon(p), 0);
  const asiaMax = FOREIGN_RULES.asiaMaxSalaryWon;
  return {
    dom: { n: dom.length, total: sum(dom), capPay, upper: rules.capUpperWon, lower: rules.capLowerWon, lowerOn: capLowerActive(), over: capPay > rules.capUpperWon, under: capLowerActive() && capPay < rules.capLowerWon },
    reg: { n: reg.length, total: sum(reg), cap: fCap, over: sum(reg) > fCap },
    asia: { n: asia.length, total: sum(asia), cap: asiaMax, overList: asia.filter(p => sal(p) > asiaMax) }
  };
}
function capCheckHtml(team) {
  const b = payrollBreakdown(team);
  const ok = t => `<span class="money-pos">✅<br>준수</span>`;
  const bad = t => `<span class="res-loss">⚠️<br>${t.replace(/ (초과|미달)$/, "<br>$1")}</span>`;
  const row = (label, total, capTxt, status) => `<tr><th>${label}</th><td>${total}</td><td class="sub-info">${capTxt}</td><td>${status}</td></tr>`;
  const usdW = w => `${formatUsd(w)}<div class="cap-won">≈ ${formatWon(w)}</div>`;
  return `<div class="section-title mt-10">선수 연봉 내역 · 샐러리캡 점검 <button class="help-q" aria-label="샐러리캡 기준 설명" onclick="openCapHelp()">?</button></div>
    <div><table class="fin-table cap-check-tbl"><thead><tr><th>구분</th><th>연봉 합계</th><th>적용 기준</th><th>판정</th></tr></thead><tbody>
    ${row(`국내 선수 <span class="sub-info">${b.dom.n}명</span>`, formatWon(b.dom.total), `상위 40명 ${formatWon(b.dom.capPay)}<br>상한 ${formatWon(b.dom.upper)} · ${b.dom.lowerOn ? `하한 ${formatWon(b.dom.lower)}` : `하한 ${CAP_LOWER_START}년 도입`}`,
      b.dom.over ? bad(`상한 ${formatWon(b.dom.capPay - b.dom.upper)} 초과`) : b.dom.under ? bad(`하한 ${formatWon(b.dom.lower - b.dom.capPay)} 미달`) : ok())}
    ${row(`외국인 선수 <span class="sub-info">${b.reg.n}명</span>`, usdW(b.reg.total), `3명 총액 ${formatUsd(b.reg.cap)}${b.reg.cap > FOREIGN_TEAM_CAP_USD * USD_KRW ? ` <span class="sub-info">(재계약 +${formatUsd(b.reg.cap - FOREIGN_TEAM_CAP_USD * USD_KRW)})</span>` : ""}<div class="cap-won">≈ ${formatWon(b.reg.cap)}</div>`, b.reg.over ? bad(`${formatUsd(b.reg.total - b.reg.cap)} 초과`) : ok())}
    ${row(`아시아쿼터 <span class="sub-info">${b.asia.n}명</span>`, usdW(b.asia.total), `1인 ${formatUsd(b.asia.cap)}<div class="cap-won">≈ ${formatWon(b.asia.cap)}</div>`, b.asia.overList.length ? bad(`${b.asia.overList.map(p => esc(p.name)).join(", ")} 초과`) : ok())}
    </tbody></table></div>${franchiseBoxHtml(team)}`;
}
function franchiseBoxHtml(team) {
  if ((state.seasonYear || 0) < FRANCHISE_RULE_YEAR) return `<div class="sub-info mt-6">프랜차이즈 선수 예외(연봉 50% 제외)는 ${FRANCHISE_RULE_YEAR}시즌부터 적용돼요.</div>`;
  const elig = (team.roster || []).filter(p => !isCapExemptPlayer(p) && franchiseEligible(p, team)).sort((a, b) => (b.salaryWon || 0) - (a.salaryWon || 0));
  const fr = franchisePlayerOf(team);
  if (!elig.length) return `<div class="sub-info mt-6">프랜차이즈 선수 예외: 우리 팀 ${FRANCHISE_MIN_SEASONS}시즌 이상 뛴 대상 선수가 없어요.</div>`;
  const cur = team.franchisePlayerId === "NONE" ? "NONE" : fr ? fr.id : "";
  const opts = [["NONE", "지정 안 함"], ...elig.map(p => [p.id, `${p.name} (${p.pos} · ${franchiseSeasons(p, team)}시즌 · ${formatWon(capAmountWon(p))})`])];
  return `<div class="mt-6"><b>프랜차이즈 선수</b> <span class="sub-info">연봉·계약금·옵션 50%만 캡에 반영 · 1명</span><br>
    <select onchange="setFranchisePlayer(this.value)">${opts.map(([v, l]) => `<option value="${esc(String(v))}"${String(v) === String(cur) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
    ${fr ? `<div class="sub-info">캡 반영 ${formatWon(Math.round(capAmountWon(fr) / 2))} (감면 ${formatWon(capAmountWon(fr) - Math.round(capAmountWon(fr) / 2))})</div>` : ""}</div>`;
}
function openCapHelp() {
  setText("actionModalTitle", "샐러리캡 적용 기준");
  setHtml("actionModalBody", `<div class="cap-help">
    <p><b>국내 선수</b><br>KBO 경쟁균형세 기준이에요. 외국인·아시아쿼터·신인·군보류를 뺀 상위 40명의 합계로 판정해요. 선수마다 연봉 + 계약금(계약 연수로 나눈 연평균) + 이번 시즌 달성한 옵션을 더해요.</p>
    <p><b>상한·하한 일정</b><br>상한은 2026년 ${formatWon(scheduledCapUpper(2026))}에서 2028년까지 매년 5%씩 올라요. 하한은 ${CAP_LOWER_START}년에 ${formatWon(scheduledCapLower(CAP_LOWER_START))}으로 도입되고 2028년까지 매년 5%씩 올라요. 하한 미달 제재금은 1회 30%, 2회 50%, 3회 이상 100%예요.</p>
    <p><b>외국인 선수</b><br>3명 연봉 총액 기본 상한은 460만 달러예요 (규정 400만 달러 + 15%). 여기에 재계약 연차 가산이 붙어서, 현재 외국인 선수가 KBO에서 뛴 해마다 10만 달러씩 상한이 늘어나요. (예: 3년 차 선수는 +20만 달러)</p>
    <p><b>아시아쿼터</b><br>1인 20만 달러까지예요.</p>
    <p><b>프랜차이즈 선수 예외 (${FRANCHISE_RULE_YEAR}시즌부터)</b><br>우리 팀에서 ${FRANCHISE_MIN_SEASONS}시즌 이상 뛴 국내 선수 1명을 지정하면 그 선수의 연봉·계약금·옵션 50%만 상위 40명 합계에 넣어요. 지정하지 않으면 대상자 중 연봉이 가장 높은 선수가 자동 지정돼요.</p>
    <p class="sub-info">원화 환산은 1달러 = ${USD_KRW.toLocaleString()}원 기준이에요.</p></div>`);
  byId("actionModalBackdrop").style.display = "flex";
}
// ===== 순위표: 팀 순위(기본) · 투수/야수 기록별 TOP 3 =====
let activeStandingsSubTab = "TEAM";
function switchStandingsSubTab(sub) {
  activeStandingsSubTab = sub;
  renderStandings();
}
function leaderRowsFor(pitcher) {
  const out = [];
  state.teams.forEach(t => {
    const g = (t.w || 0) + (t.l || 0) + (t.d || 0);
    (t.roster || []).forEach((p, idx) => {
      if (isPitcherPos(p.pos) !== pitcher) return;
      const s = { ...createEmptyStats(), ...(p.stats || {}) };
      if (pitcher ? !(s.g || s.ipOuts) : !(s.g || s.ab)) return;
      out.push({ p, t, idx, s, qualPa: (s.ab + s.bb) >= Math.floor(g * 3.1) && g > 0, qualIp: (s.ipOuts || 0) >= g * 3 && g > 0 });
    });
  });
  return out;
}
const LEADER_CATS = {
  BAT: [
    ["타율", r => r.s.ab ? r.s.h / r.s.ab : 0, v => rate3(v), "qualPa"],
    ["홈런", r => r.s.hr, v => v], ["타점", r => r.s.rbi, v => v], ["안타", r => r.s.h, v => v],
    ["득점", r => r.s.r || 0, v => v], ["도루", r => r.s.sb || 0, v => v],
    ["출루율", r => (r.s.ab + r.s.bb) ? (r.s.h + r.s.bb) / (r.s.ab + r.s.bb) : 0, v => rate3(v), "qualPa"],
    ["OPS", r => { const s = r.s; return ((s.ab + s.bb) ? (s.h + s.bb) / (s.ab + s.bb) : 0) + (s.ab ? (s.h + (s.d2 || 0) + 2 * (s.d3 || 0) + 3 * s.hr) / s.ab : 0); }, v => rate3(v), "qualPa"]
  ],
  PIT: [
    ["평균자책점", r => r.s.ipOuts ? r.s.er * 27 / r.s.ipOuts : 99, v => v.toFixed(2), "qualIp", true],
    ["승리", r => r.s.w, v => v], ["세이브", r => r.s.sv, v => v], ["홀드", r => r.s.hld || 0, v => v],
    ["탈삼진", r => r.s.k, v => v], ["이닝", r => r.s.ipOuts, v => ipText(v)],
    ["WHIP", r => r.s.ipOuts ? ((r.s.ha || 0) + (r.s.bba || 0)) * 3 / r.s.ipOuts : 99, v => v.toFixed(2), "qualIp", true]
  ]
};
function leadersHtml(kind) {
  const rows = leaderRowsFor(kind === "PIT");
  const cards = LEADER_CATS[kind].map(([label, fn, fmt, qual, asc]) => {
    const pool = rows.filter(r => !qual || r[qual]).map(r => ({ r, v: fn(r) })).filter(x => asc ? x.v < 99 : x.v > 0);
    pool.sort((a, b) => asc ? a.v - b.v : b.v - a.v);
    const top = pool.slice(0, 3);
    const body = top.length ? top.map((x, i) => `<div class="ldr-row ${x.r.t.isUser ? "is-user" : ""}"><span class="ldr-rank">${i + 1}</span><span class="ldr-name"><span class="clickable-name${recallNameCls(x.r.p)}" onclick="openPlayerDetailPage(${x.r.t.id}, ${x.r.idx}, 'standings')">${esc(x.r.p.name)}</span> <span class="sub-info">${esc(teamShort(x.r.t))}</span></span><b class="ldr-val">${fmt(x.v)}</b></div>`).join("")
      : `<div class="sub-info">${qual ? (qual === "qualPa" ? "규정타석" : "규정이닝") + "을 채운 선수가 없어요" : "기록이 없어요"}</div>`;
    return `<div class="ldr-card"><div class="ldr-title">${label}${qual ? ` <span class="sub-info">(${qual === "qualPa" ? "규정타석" : "규정이닝"})</span>` : ""}</div>${body}</div>`;
  }).join("");
  return `<div class="card"><div class="section-title">${state.seasonYear} 1군 ${kind === "PIT" ? "투수" : "야수"} 기록 TOP 3 <span class="sub-info">(규정: 팀 경기수 × 3.1타석 / × 1이닝)</span></div><div class="ldr-grid">${cards}</div></div>`;
}
// ===== 구단 운영액 (연간) → 선수단 예산 = 운영액 × 비율 (코치·스카우터 연봉 포함) =====
// 코칭스태프(1·2군) + 스카우터 연봉: 선수단 예산에서 함께 나감
function teamStaffPayWon(team) {
  if (!team) return 0;
  const inState = typeof state !== "undefined" && state && Array.isArray(state.teams) && state.teams.includes(team);
  const st = inState ? getSecondTeamForFirstTeam(team) : null;
  const est2 = inState ? 0 : 1000000000; // 새 리그 만드는 중: 2군 코치·스카우터 몫 대략 10억
  return est2 + [...(team.staffList || []), ...((st && st.staffList) || []), team.scouter].filter(Boolean).reduce((a, s) => a + (s.salaryWon || 0), 0);
}
const TEAM_OP_BUDGET_EOK = [400, 660, 580, 540, 580, 620, 640, 600, 540, 470]; // 히어로즈·트윈스·베어스·위즈·랜더스·이글스·라이온즈·타이거즈·자이언츠·다이노스
const OP_PLAYER_SHARE = 0.45, OP_PLAYER_BASE_WON = 0;
function presetOpBudgetWon(id) { return (TEAM_OP_BUDGET_EOK[id] || 540) * 100000000; }
function playerBudgetFromOpWon(opWon) { return Math.round((OP_PLAYER_BASE_WON + opWon * OP_PLAYER_SHARE) / 100000000) * 100000000; }
function applyOpBudget(team) {
  team.opBudgetWon = presetOpBudgetWon(team.id);
  team.baseBudgetWon = playerBudgetFromOpWon(team.opBudgetWon);
}
// 기존 세이브 1회: 운영액 반영 + 구단주 소비 성향(히어로즈만 수전노)
function ensureOpBudgetOnce() {
  if (!state || !Array.isArray(state.teams) || state.opBudgetV === 2) return;
  state.teams.forEach(t => {
    applyOpBudget(t);
    // 기존 세이브는 이미 있는 연봉 때문에 바로 적자가 나지 않게 (연봉 총액 + 스카우트 비용 + 5억)까지는 보장
    t.baseBudgetWon = Math.max(t.baseBudgetWon, Math.ceil((getTeamPayrollWon(t) + teamStaffPayWon(t) + (t.scoutBudgetWon || 0) + 500000000) / 100000000) * 100000000);
    if (t.owner) {
      if (t.id === 0) t.owner.spend = "TIGHT";
      else if (t.owner.spend === "TIGHT") t.owner.spend = "NORMAL";
    }
    ensureTeamBoardAndBudget(t);
  });
  state.opBudgetV = 2;
  try { saveToStorage(); } catch (_) {}
}
// 새 리그: 선수단 예산이 작은 구단은 국내 선수 연봉을 비율대로 낮춰 예산 안(약 95%)에 맞춤
function fitInitialPayrollToBudget(team) {
  const target = team.baseBudgetWon * 0.95 - SCOUT_BUDGET_DEFAULT - teamStaffPayWon(team);
  const pay = getTeamPayrollWon(team);
  if (pay <= target) return;
  const dom = (team.roster || []).filter(p => !p.isForeign && p.level !== "군보류");
  const fixed = pay - dom.reduce((a, p) => a + (p.salaryWon || 0), 0);
  const domPay = pay - fixed;
  const k = Math.max(0.5, (target - fixed) / Math.max(1, domPay));
  dom.forEach(p => {
    p.salaryWon = Math.max(MIN_SALARY_WON, Math.round(p.salaryWon * k / 1000000) * 1000000);
    if (p.contract) p.contract.salary = p.salaryWon;
  });
}
// ===== 샐러리캡 제재 (2026 KBO 규정) =====
// 상한 초과: 야구발전기금 초과분의 30% → 2회 연속 50% → 3회 이상 100% (지명권 하락 없음)
// 하한 미달: 유소년 발전기금 미달분의 30% → 50% → 100%
// 판정은 정규시즌을 마친 뒤(다음 시즌으로 넘어갈 때) 그 시점 상위 40명 연봉으로 한 번
function capFineRatePct(streak) {
  const p1 = ensureRulesShape(state.rules).capPenaltyPct || 30;
  return streak >= 3 ? Math.round(p1 * 10 / 3) : streak >= 2 ? Math.round(p1 * 5 / 3) : p1;
}
function judgeSalaryCapSeasonEnd(t, year) {
  const rules = ensureRulesShape(state.rules);
  const pay = getCapPayrollWon(t);
  const res = { year, payWon: pay, upperWon: rules.capUpperWon, lowerWon: rules.capLowerWon, fineWon: 0, kind: "" };
  if (pay > rules.capUpperWon) {
    t.capConsecutiveViolations = (t.capConsecutiveViolations || 0) + 1;
    const rate = capFineRatePct(t.capConsecutiveViolations);
    res.fineWon = Math.round((pay - rules.capUpperWon) * rate / 100);
    res.kind = `상한 초과 ${t.capConsecutiveViolations}회 · 초과분의 ${rate}%`;
    if (t.owner) adjustOwnerTrust(t, -10, "재정");
    pushLeagueNews("샐러리캡 제재", { 팀: t.name, 선수: `상한 초과 ${t.capConsecutiveViolations}회 (야구발전기금 ${rate}%)`, 금액: formatWon(res.fineWon) });
  } else t.capConsecutiveViolations = 0;
  if (capLowerActive(year) && pay < rules.capLowerWon) {
    t.capLowerStreak = (t.capLowerStreak || 0) + 1;
    const rate = capFineRatePct(t.capLowerStreak);
    const fine = Math.round((rules.capLowerWon - pay) * rate / 100);
    res.fineWon += fine;
    res.kind = `하한 미달 ${t.capLowerStreak}회 · 미달분의 ${rate}%`;
    pushLeagueNews("샐러리캡 제재", { 팀: t.name, 선수: `하한 미달 ${t.capLowerStreak}회 (유소년 발전기금 ${rate}%)`, 금액: formatWon(fine) });
  } else t.capLowerStreak = 0;
  t.nextSeasonBudgetPenaltyWon = res.fineWon;
  t.lastCapJudgement = res;
  // 유저 구단 판정 결과는 시즌 결산 화면에서 보여 줌
  return res;
}
// 외국인(FO) 3명 총액: 계약하면 상한을 넘는지 (replaceId: 빠지는 선수)
function foreignTeamCapBlock(team, newSalaryWon, newPlayer, replaceId = null) {
  const regs = team.roster.filter(p => isRegularForeign(p) && p.id !== replaceId && p !== newPlayer);
  const total = regs.reduce((a, p) => a + (p.salaryWon || 0), 0) + newSalaryWon;
  const cap = FOREIGN_TEAM_CAP_USD * USD_KRW + [...regs, newPlayer].filter(Boolean).reduce((a, p) => a + foreignCapBonusWon(p), 0);
  return total > cap ? `외국인 선수 3명 연봉 총액이 상한 ${formatUsd(cap)}를 넘습니다. (계약 후 ${formatUsd(total)})` : "";
}
// 상한 안에서 해당 외국인에게 줄 수 있는 최대 연봉 (아시아쿼터·국내는 무제한)
function foreignCapRoomWon(team, player, replaceId = null) {
  if (!isRegularForeign(player)) return Infinity;
  const regs = team.roster.filter(p => isRegularForeign(p) && p.id !== replaceId && p !== player);
  const cap = FOREIGN_TEAM_CAP_USD * USD_KRW + [...regs, player].reduce((a, p) => a + foreignCapBonusWon(p), 0);
  return cap - regs.reduce((a, p) => a + (p.salaryWon || 0), 0);
}
function ensureCapRuleOnce() {
  if (!state || !state.rules || state.capRuleV >= 3) return;
  if ((state.capRuleV || 0) >= 2) { capRuleV3(); return; }
  if (state.rules.capPenaltyPct === 50) state.rules.capPenaltyPct = 30;
  if (state.rules.capLowerWon === 4500000000) state.rules.capLowerWon = DEFAULT_RULES.capLowerWon; // 2026 하한 60억6538만원
  (state.teams || []).forEach(t => { t.draftRound1LastPickPenalty = false; });
  state.capRuleV = 2;
  capRuleV3();
}
// V3: 이미 2027년 이후인 세이브는 그 해 규정 상한·하한으로
function capRuleV3() {
  const y = state.seasonYear || 2026;
  if (state.rules.capUpperWon === CAP_UPPER_BASE) state.rules.capUpperWon = scheduledCapUpper(y);
  if (state.rules.capLowerWon === CAP_LOWER_BASE) state.rules.capLowerWon = scheduledCapLower(y);
  state.capRuleV = 3;
}


// 상단 헤더 높이를 CSS 변수로 (라인업 조작 영역을 헤더 바로 아래에 고정하는 데 씀)
(function watchTopbarHeight() {
  if (typeof document === "undefined") return;
  const apply = () => { const tb = document.querySelector(".topbar"); if (tb) document.documentElement.style.setProperty("--topbar-h", `${tb.offsetHeight}px`); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", apply); else apply();
  window.addEventListener("resize", apply);
  try { const tb = document.querySelector(".topbar"); if (tb && typeof ResizeObserver !== "undefined") new ResizeObserver(apply).observe(tb); } catch (_) {}
})();

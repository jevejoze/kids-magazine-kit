// 浣熊急转弯的按页校验：check(riddle, ctx) → 问题列表（不带步骤前缀）
//   ctx.issue：本期目录（.../issues/NNN），往上两级是数据目录：题库 riddles.json、她已经知道的题 riddles-known.md、往期 issues/*/riddle.json
//   ctx.checkChar(spec, at)：题卡角色的写法
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";

const len = s => [...String(s ?? "").replace(/<[^>]+>/g, "")].length;
// 字数上限（含标点），栏目说明第四节
export const LIMITS = { taunt_zh: 16, q: 45, hint: 12, a: 16, why: 36, invite: 20, chain_a: 24 };
// 答案词：去掉括号里的补充、标点和空格，用来比“近 30 期出过同一个答案词”
const answerWord = a => String(a ?? "").replace(/[（(][^）)]*[）)]/g, "").replace(/[\s\p{P}\p{S}]/gu, "");
const readJson = f => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

// 她已经知道的题：一行一道，题号（r002）或答案词（瀑布）都行；# 或 > 开头的说明行和空行不算
export function knownList(text) {
  const ids = new Set(), words = new Set();
  String(text ?? "").split("\n").map(l => l.replace(/^[\s\-*|]+/, "").replace(/\|.*$/, "").trim()).filter(l => l && !/^[#>]/.test(l)).forEach(l => {
    const id = l.match(/^([rcg]\d{2,})\b/i);
    if (id) ids.add(id[1].toLowerCase());
    else words.add(answerWord(l.split(/[\s，,]/)[0]));
  });
  return { ids, words };
}

// 这一期属于哪一周：任务书 date（"2026.12.11 周五"）那天所在周的周一；读不到返回 null
export function weekOf(issueDir) {
  const b = readJson(join(issueDir, "brief.json"));
  const m = String(b?.date ?? "").match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// 往期用过的题：期号 → { ids, words, week }（只看比本期小的期号）
function pastIssues(dataDir, self) {
  const dir = join(dataDir, "issues");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(n => /^\d+$/.test(n) && Number(n) < self).map(n => {
    const r = readJson(join(dir, n, "riddle.json"));
    if (!r) return null;
    const items = r.items ?? [], chain = r.chain;
    return { n: Number(n), week: weekOf(join(dir, n)), ids: [...items.map(x => x.id), chain?.id].filter(Boolean), words: [...items.map(x => answerWord(x.a)), ...(chain?.parts ?? []).map(p => answerWord(p.a))].filter(Boolean) };
  }).filter(Boolean);
}

export function check(p, ctx = {}) {
  const problems = [], need = (ok, msg) => { if (!ok) problems.push(msg); };
  need(p.title === "🦝 浣熊急转弯", `title 写“🦝 浣熊急转弯”`);
  need(p.taunt_zh, "缺少字段 taunt_zh");
  if (p.taunt_zh) need(len(p.taunt_zh) <= LIMITS.taunt_zh, `taunt_zh ${len(p.taunt_zh)} 字，超过 ${LIMITS.taunt_zh}`);
  if (p.invite) need(len(p.invite) <= LIMITS.invite, `invite ${len(p.invite)} 字，超过 ${LIMITS.invite}`);
  // 答案要写在正常字段里：answers / _answers 会被合稿当成内部字段剥掉
  need(!("answers" in p) && !("_answers" in p), "答案写在 items[].a / why 或 chain.parts[].a 里，不用 answers / _answers 这类字段名");

  const items = p.items ?? [], chain = p.chain ?? null;
  need(Array.isArray(items), "items 必须是数组");
  if (chain) {
    need(!items.length, "连环题那天 items 留空");
    need(chain.id, "chain 缺少 id");
    need(Array.isArray(chain.parts) && chain.parts.length >= 2 && chain.parts.length <= 3, "连环题要 2–3 小题");
    (chain.parts ?? []).forEach((x, i) => {
      need(x.q && x.a, `连环题第 ${i + 1} 小题缺少 q 或 a`);
      need(len(x.q) <= LIMITS.q, `连环题第 ${i + 1} 小题 q ${len(x.q)} 字，超过 ${LIMITS.q}`);
      need(len(x.a) <= LIMITS.chain_a, `连环题第 ${i + 1} 小题 a ${len(x.a)} 字，超过 ${LIMITS.chain_a}`);
    });
    need(chain.why, "chain 缺少 why");
    need(len(chain.why) <= LIMITS.why, `chain.why ${len(chain.why)} 字，超过 ${LIMITS.why}`);
  } else {
    need(items.length === 2, `每期 2 题（周日可以换成连环题 chain），现在 ${items.length} 题`);
    items.forEach((x, i) => {
      const at = `第 ${i + 1} 题`;
      ["id", "q", "a", "why"].forEach(k => need(x[k], `${at}缺少 ${k}`));
      need([1, 2, 3].includes(x.level), `${at} level 要 1–3`);
      for (const k of ["q", "hint", "a", "why"]) if (x[k]) need(len(x[k]) <= LIMITS[k], `${at} ${k} ${len(x[k])} 字，超过 ${LIMITS[k]}`);
      if (x.crew) problems.push(...(ctx.checkChar?.(x.crew, `${at} crew`) ?? []));
    });
    if (items.length === 2) {
      need(items[0].level === 1, "第 1 题是 ⭐ 热身（level 1）");
      need(items[1].level >= 2, "第 2 题是 ⭐⭐ 或 ⭐⭐⭐（level 2–3）");
      need(items[0].id !== items[1].id, "两题题号重复");
    }
  }
  need(items.length || chain, "items 和 chain 至少写一个");

  // 下面这些要读数据目录；单独校验一份 JSON（没有 ctx.issue）时跳过
  if (!ctx.issue) return problems;
  const dataDir = join(ctx.issue, "..", ".."), self = Number(basename(ctx.issue));
  const bank = readJson(join(dataDir, "riddles.json"));
  const byId = new Map((bank?.items ?? []).map(x => [x.id, x]));
  const ids = [...items.map(x => x.id), chain?.id].filter(Boolean);
  const words = [...items.map(x => answerWord(x.a)), ...(chain?.parts ?? []).map(x => answerWord(x.a))].filter(Boolean);

  // 题库里没有的题号只能是自编新题（g 开头），每期最多 1 道
  ids.forEach(id => need(byId.has(id) || /^g\d+$/.test(id), `${id} 不在题库 riddles.json 里；自编新题用 g 开头的题号`));
  need(ids.filter(id => /^g\d+$/.test(id)).length <= 1, "自编新题每期最多 1 道");
  // 同一期两题不同组
  const groups = items.map(x => byId.get(x.id)?.group).filter(Boolean);
  need(new Set(groups).size === groups.length, `同一期两题同组（${groups.join("、")}），换一道别的组`);

  // 她已经知道的题
  const knownFile = join(dataDir, "riddles-known.md");
  if (existsSync(knownFile)) {
    const known = knownList(readFileSync(knownFile, "utf8"));
    ids.filter(id => known.ids.has(id.toLowerCase())).forEach(id => problems.push(`${id} 在 riddles-known.md 里（她已经知道），换题`));
    words.filter(w => known.words.has(w)).forEach(w => problems.push(`答案“${w}”在 riddles-known.md 里（她已经知道），换题`));
  }

  // 往期：题号永不重复；近 30 期不出同一个答案词
  const past = pastIssues(dataDir, self);
  const usedIds = new Set(past.flatMap(x => x.ids));
  ids.filter(id => usedIds.has(id)).forEach(id => problems.push(`${id} 往期出过，换题`));
  const recent = past.filter(x => x.n >= self - 30);
  words.forEach(w => { const hit = recent.find(x => x.words.includes(w)); if (hit) problems.push(`答案“${w}”第 ${hit.n} 期出过（近 30 期），换题`); });

  // 备用区：新题区没用过的还有 7 条以上时不动用；一周最多 1 道。冷知识急转弯一周最多 1 题
  //   “一周”按任务书日期算周一到周日；日期读不到时退回“近 7 期”
  if (bank) {
    const week = weekOf(ctx.issue);
    const sameWeek = past.filter(x => week && x.week ? x.week === week : x.n > self - 7);
    const freshLeft = (bank.items ?? []).filter(x => x.tier === "fresh" && !usedIds.has(x.id)).length;
    const reserve = ids.filter(id => byId.get(id)?.tier === "reserve");
    if (reserve.length && freshLeft >= 7) problems.push(`新题区还有 ${freshLeft} 道没用过，先不出备用区的题（${reserve.join("、")}）`);
    const weekReserve = sameWeek.flatMap(x => x.ids).filter(id => byId.get(id)?.tier === "reserve");
    need(!reserve.length || reserve.length + weekReserve.length <= 1, "备用区的题一周最多 1 道");
    const cold = id => byId.get(id)?.group === "冷知识急转弯";
    const weekCold = sameWeek.flatMap(x => x.ids).filter(cold).length;
    need(!ids.some(cold) || weekCold + ids.filter(cold).length <= 1, "冷知识急转弯一周最多 1 题");
  }
  return problems;
}

// 这一页的讲读校验：checkNarration(lines, ctx) → 问题列表
//   每题都先 pause 5（配 hold）再揭晓；不说答案在哪一期公布；结尾说“也算你对”
//   ctx.riddleCount：本期几道题（连环题按小题数），每道题一处停顿
export function checkNarration(lines, ctx = {}) {
  const problems = [];
  if (lines.some(l => /答案.*(明天|下一期|信箱)|(明天|信箱).*答案/.test(l.text))) problems.push(`答案就在本页底部倒印，不说"明天 / 信箱公布答案"`);
  const pauses = lines.filter(l => (l.pause ?? 0) >= 5);
  const want = ctx.riddleCount || 1;
  if (pauses.length < want) problems.push(`急转弯每题念完都要停 5 秒（pause: 5，hold: "⏸ 先暂停猜一猜"）再揭晓：本期 ${want} 题，只停了 ${pauses.length} 处`);
  if (pauses.some(l => !l.hold)) problems.push(`急转弯的 5 秒停顿要配 hold 字幕，例如 "⏸ 先暂停猜一猜"`);
  if (pauses.length && lines.indexOf(pauses.at(-1)) === lines.length - 1) problems.push("最后一处停顿后面还要揭晓答案");
  if (!lines.some(l => /也算.{0,2}对/.test(l.text))) problems.push(`结尾要有一句“你的答案要是也说得通，也算你对！”`);
  return problems;
}

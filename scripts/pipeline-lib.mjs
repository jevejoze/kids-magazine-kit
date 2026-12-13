#!/usr/bin/env node
// 流水线工具。<issue> 是一期的工作区，如 data/issues/004
//   node pipeline.mjs status   <issue>   每步做了没有，下一步能做什么
//   node pipeline.mjs schedule <issue> [YYYY-MM-DD]   第 00 步：按 magazine.yaml 和日期写任务书的 sections
//   node pipeline.mjs check    <issue>   检查已完成步骤的字段和字数
//   node pipeline.mjs assemble <issue>   第 30 步：合并成 issue.json（渲染用）
//   node pipeline.mjs script   <issue>   把 narration.json 导出为 final/家长讲读稿.md
//   node pipeline.mjs archive  <issue>   第 90 步助手：追加档案、整理 成品/NNN/，打印归档回执
import { readFileSync, existsSync, statSync, mkdirSync, copyFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { contentFingerprint, inputFingerprint, recordBuild, currentBuild, atomicWrite } from "./build-state.mjs";
import {
  validateStructure,
  validateIssue,
  pageOrder as issuePageOrder,
  PAGE_KEYS,
  serialCardOf,
  cloneProfile,
  CHARS,
  PROP_HOLDERS,
  MOODS,
  PROPS,
  SPEAKERS,
  SPEAKER_NAMES,
  EMOTIONS,
  PAGE_TITLES,
} from "./contracts.mjs";
import { outputTopics } from "./plan.mjs";
import { appendTopics, compareTopics, shares, TOPICS_FILE, topicContext } from "./topics.mjs";
import { scheduledIn, LEGACY, parseDate } from "./schedule.mjs";
import { ticket, ticketSkillOf } from "./ticket.mjs";
import { loadSections, packFor } from "./sections.mjs";
import { scaledMaxLines } from "./narration-budget.mjs";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { stages: moduleStages } = JSON.parse(readFileSync(join(here, "..", "pipeline", "stages.json"), "utf8"));
// narration.md「写法：错的和对的」里的例句，讲读稿照抄就报错
const NARRATION_EXAMPLES = (() => {
  const md = readFileSync(join(here, "..", "pipeline", "stages", "narration.md"), "utf8");
  return md.split("\n").filter(l => /^- [❌✅]/.test(l))
    .flatMap(l => l.replace(/^- [❌✅]\s*/, "").replace(/（[^）]*）/g, "").split("→"))
    .map(t => t.replace(/`\w+`：/, "").replace(/[\s\p{P}\p{S}A-Za-z]/gu, "")).filter(t => t.length >= 8);
})();
// 讲读里带单位的数字、年份、日期；"十几年""几亿年"这类约数不算
const NUM = "[零〇一二两三四五六七八九十百千万亿点几]";
const NUM_UNIT = new RegExp(`${NUM}{2,}(?:多)?(?:克|千克|公斤|吨|毫米|厘米|公里|千米|米|光年|毫升|升|度|倍|岁|年|天|小时|分钟|秒|万|亿|个|只|种|次|颗|条)|百分之${NUM}+`, "g");
const YEAR_DATE = new RegExp(`[零〇一二三四五六七八九]{4}年|${NUM}{1,2}月${NUM}{1,3}[日号]`);
export function createPipeline(issueArg) {
  let issue = resolve(issueArg);
  if (!existsSync(issue) && existsSync(resolve(here, "..", "examples", "demo", issueArg))) {
    issue = resolve(here, "..", "examples", "demo", issueArg);
  }
  const dataDir = resolve(issue, "..", "..");
  const registry = loadSections({ engine: resolve(here, ".."), data: dataDir }).sections;
  // 数据仓库自带的自定义栏目（引擎的 stages.json 不认识）：按它自己的 manifest 现算一条步骤，status/done 才找得到它；
  // 合并整期也要等它做完，把它的 id 接进 assemble 的 depends（这里新建一个对象，不改 moduleStages 的共享数据）
  const knownIds = new Set(moduleStages.map(s => s.id));
  const customStages = registry
    .filter(pack => !pack.manifest.slot && !knownIds.has(pack.id))
    .map(pack => ({ id: pack.id, title: pack.manifest.title, kind: "agent", section: pack.id, depends: ["brief"], outputs: [`issue/${pack.id}.json`] }));
  const stages = moduleStages.map(s => s.id === "assemble" ? { ...s, depends: [...s.depends, ...customStages.map(c => c.id)] } : s).concat(customStages);

  const out = p => p.startsWith("issue/") ? join(issue, p.slice(6)) : join(dataDir, p.slice(5));
  const read = name => JSON.parse(readFileSync(join(issue, name), "utf8"));
  const has = name => existsSync(join(issue, name));
  const reviewPassed = () => has("review.md") && (() => {
    const md = readFileSync(join(issue, "review.md"), "utf8");
    return currentBuild(issue, "assemble") && /^结论[:：][ \t]*通过[ \t]*$/m.test(md) && !/^结论[:：][ \t]*需修改/m.test(md)
      && md.match(/^内容指纹[:：][ \t]*([a-f0-9]{64})[ \t]*$/m)?.[1] === contentFingerprint(issue);
  })();
  const nonempty = f => existsSync(f) && statSync(f).isFile() && statSync(f).size > 0;
  // brief.json 的 story.ep 只在这期真的排了小剧场时才要求，不然结构校验跳过它
  const structuralOmit = (name, value) => name === "brief.json" && "sections" in value && !("story" in (value.sections ?? {})) ? ["story.ep"] : [];
  // 回执和源稿随 git 分发；页图留在制作机器上。
  const archiveRecorded = () => {
    if (!has("archive.json")) return false;
    const receipt = read("archive.json");
    return receipt.issue === read("brief.json").issue && receipt.content_hash === contentFingerprint(issue) && Array.isArray(receipt.updated) && receipt.updated.length > 0
      && receipt.updated.every(p => typeof p === "string" && nonempty(join(dataDir, p)));
  };
  const done = s => {
    try {
      if (s.id === "archive") return done(stages.find(s => s.id === "render")) && archiveRecorded();
      if (s.id === "review") return reviewPassed();
      if (s.id === "render") {
        if (!reviewPassed() || !currentBuild(issue, s.id)) return false;
        const merged = read("issue.json");
        return validateIssue(merged).length === 0 && issuePageOrder(merged).every((_, i) => nonempty(join(issue, "cards", `card-${i + 1}.png`)))
          && nonempty(join(issue, "cards", `${merged.masthead.zh}-第${String(merged.issue).padStart(3, "0")}期.pdf`));
      }
      if (s.id === "audio") {
        if (!done(stages.find(s => s.id === "narration")) || !currentBuild(issue, s.id)) return false;
        const narration = read("narration.json");
        if (validateStructure("narration.json", narration).length) return false;
        const pages = narration.narration;
        const manifest = read("audio/manifest.json");
        // 有 voices/voicestudio.json 时，配了克隆档案的句子必须真是 VoiceStudio 合成的，不认 Azure、MiMo 的替身
        const vsFile = join(dataDir, "voices", "voicestudio.json");
        const vs = existsSync(vsFile) ? JSON.parse(readFileSync(vsFile, "utf8")) : null;
        const serialCard = vs ? serialCardOf(read("issue.json")) : 0;
        return pages.length > 0 && pages.every(p => p.lines.length > 0 && p.lines.every((line, i) => {
          const file = `c${p.card}_${String(i).padStart(2, "0")}.wav`;
          const entry = manifest.files?.find(f => f.file === file && f.card === p.card && f.index === i);
          const profile = vs && cloneProfile(vs, line, p.card, serialCard);
          return entry && nonempty(join(issue, "audio", file)) && (!profile || entry.by === `VoiceStudio-${profile}`);
        }));
      }
      if (s.id === "video") {
        if (!["render", "audio"].every(id => done(stages.find(s => s.id === id))) || !currentBuild(issue, s.id)) return false;
        const merged = read("issue.json");
        return nonempty(join(issue, "final/讲读版.mp4"))
          && nonempty(join(issue, "final", `${merged.masthead.zh}-第${String(merged.issue).padStart(3, "0")}期.pdf`));
      }
      return s.outputs.every(p => {
        const f = out(p);
        if (!nonempty(f)) return false;
        if (!p.endsWith(".json")) return true;
        const name = p.slice(6), value = read(name);
        if (validateStructure(name, value, structuralOmit(name, value)).length || staleTicket(name, value)) return false;
        const before = problems.length;
        checks[name]?.(value);
        const valid = problems.length === before;
        problems.splice(before);
        return valid && (name !== "issue.json" || (validateIssue(value).length === 0 && currentBuild(issue, "assemble")));
      });
    } catch { return false; }
  };
  // 输出写了 _meta.ticket 却和当前任务单对不上：任务书、参数、规则、cast 或上游值变了，这一步要按新任务单重做。
  // 没写 _meta.ticket 的旧输出照旧有效
  const staleTicket = (name, value) => {
    const want = value?._meta?.ticket, skill = want && ticketSkillOf(name);
    if (!skill || inIssue(skill) === false) return null;
    try { return ticket(issue, skill).fingerprint === want ? null : "任务单变了，输出已过期，请按新任务单重做"; }
    catch (e) { return `领不到任务单（${e.message.split("\n")[0]}），输出已过期`; }
  };
  // 栏目本期出不出看任务书的 sections（第 00 步跑 pipeline.mjs schedule 写进去）：不在里面的步骤算本期不出。
  // 没有 sections 的旧任务书照旧：creature、think 看同名布尔字段，单词屋、英文三关是可选栏目
  const brief = () => { try { return has("brief.json") ? read("brief.json") : null; } catch { return null; } };
  const inIssue = id => scheduledIn(brief(), id);
  // 后来加的栏目（不在 LEGACY 里，比如浣熊急转弯）只在任务书的 sections 里排了才做；没有 sections 的旧任务书算本期不出
  const skipped = s => inIssue(s.section) === false || (!!s.section && !LEGACY[s.section] && inIssue(s.section) === undefined);
  const optional = s => !!(LEGACY[s.section]?.optional && inIssue(s.section) === undefined);
  const useCreature = () => has("creature.json") && (inIssue("creature") ?? !has("brief.json"));
  const useThink = () => has("think.json") && (inIssue("think") ?? !has("brief.json"));
  const useWords = () => has("words.json") && inIssue("words") !== false;
  const useEnglish = () => has("english.json") && inIssue("english") !== false;

  // 渲染出来的页面顺序（card-1..N），和 template.html 一致；怪物档案、单词屋、新闻、真的假的、连载、周末思辨有才出；
  // 已经合并出 issue.json 的，直接用它记的 _order（含数据仓库自带的自定义栏目），比按旧栏目拼凑更准
  const pageOrder = () => {
    if (has("issue.json")) {
      const merged = read("issue.json");
      if (Array.isArray(merged._order)) return issuePageOrder(merged);
    }
    return issuePageOrder({ cover: {}, comic: {}, creature: useCreature() ? {} : undefined,
      words: useWords() ? {} : undefined, story: {}, challenge: {}, news: has("news.json") ? {} : undefined,
      check: has("check.json") ? {} : undefined, serial: has("serial.json") ? {} : undefined,
      think: useThink() ? {} : undefined, mailbox: {} });
  };

  // ---------- check ----------
  const len = s => [...String(s ?? "").replace(/<[^>]+>/g, "")].length;
  const plain = s => String(s ?? "").replace(/<[^>]+>/g, "").replace(/[\s\p{P}\p{S}]/gu, "");
  const words = s => String(s ?? "").replace(/<[^>]+>/g, "").split(/\s+/).filter(Boolean).length;
  const problems = [];
  const need = (cond, where, msg) => { if (!cond) problems.push(`[${where}] ${msg}`); };
  const fields = (obj, where, keys) => keys.forEach(k => need(obj[k] !== undefined && obj[k] !== null && obj[k] !== "", where, `缺少字段 ${k}`));
  const checkProp = (p, where, at = "prop") => p && String(p).split("+").filter(Boolean).forEach(k => need(PROPS.includes(k), where, `${at} 道具不存在：${k}`));
  const checkChar = (spec, where, at = "角色") => {
    const [n, m = "normal", s = "180", p = ""] = String(spec ?? "").split(":");
    need(CHARS.includes(n), where, `${at} 名字不对：${spec}`);
    need(MOODS.includes(m), where, `${at} 表情不对：${spec}`);
    need(Number(s) > 0, where, `${at} 尺寸不对：${spec}`);
    if (p) {
      need(PROP_HOLDERS.includes(n), where, `${at} 不支持戴道具：${spec}`);
      checkProp(p, where, `${at} (${spec})`);
    }
  };

  const META_SPOILER = /思维本领|思维方法|今天学|今天练|本周练/;

  const checks = {
    "brief.json": b => {
      fields(b, "brief", ["issue", "date", "weekday_theme", "masthead", "send_note", "english_level"]);
      try { parseDate(b.date); } catch (e) { need(false, "brief", e.message); }
      // story 字段只在这期真的出小剧场时才要求；旧任务书没有 sections 时照旧当作出小剧场
      const storyScheduled = "sections" in b ? "story" in (b.sections ?? {}) : true;
      need(!storyScheduled || (b.story !== undefined && b.story !== null && b.story !== ""), "brief", "缺少字段 story");
      if ("sections" in b) {
        const ok = b.sections && typeof b.sections === "object" && !Array.isArray(b.sections)
          && Object.values(b.sections).every(x => x && typeof x.params === "object" && !Array.isArray(x.params));
        need(ok, "brief", "sections 要由 pipeline.mjs schedule 写成 {栏目: {params}}");
        const kind = b.sections?.serial?.params?.kind;
        if (ok && kind && b.serial) need((b.serial.kind ?? "book") === kind, "brief", `serial.kind=${b.serial.kind ?? "book"} 和调度排的 ${kind} 不一致`);
        for (const id of ["creature", "think"]) if (ok && typeof b[id] === "boolean") need(b[id] === id in b.sections, "brief", `${id}=${b[id]} 和 sections 对不上`);
      }
      const prevIssue = join(issue, "..", String(Number(b.issue) - 1).padStart(3, "0"), "issue.json");
      if (storyScheduled && existsSync(prevIssue)) {
        try {
          const prev = JSON.parse(readFileSync(prevIssue, "utf8"));
          need(b.story?.ep === (prev.story?.ep ?? 0) + 1, "brief", `小剧场集数 ep=${b.story?.ep} 与上期 ep=${prev.story?.ep} 不连续`);
        } catch {}
      }
    },
    // 各 kind 自己的字段和字数交给 sections/serial-<kind>/check.mjs（下面的栏目包循环接上）
    "serial.json": r => {
      need(["book", "music", "film", "make"].includes(r.kind), "serial", `kind 要写 book、music、film 或 make：${r.kind}`);
      if (r.crew?.who) checkChar(r.crew.who, "serial", "crew.who");
      need(len(r.crew?.say) <= 20, "serial", `crew.say ${len(r.crew?.say)} 字，超过 20`);
    },
    "narration.json": n => {
      need(reviewPassed() && n._meta?.content_hash === contentFingerprint(issue), "narration", "讲读稿未绑定当前已审稿内容，请重写并记录 _meta.content_hash");
      const pages = n.narration ?? [];
      const hasStages = has("cover.json") || has("issue.json");
      // 渲染过就按 cards/pages.json 对页：它记着每张图是哪个栏目（注册的新栏目也在里面）
      const pagesFile = join(issue, "cards", "pages.json");
      const rendered = existsSync(pagesFile) ? JSON.parse(readFileSync(pagesFile, "utf8")).map(p => p.section) : null;
      if (rendered) {
        const dedupled = rendered.filter(k => PAGE_KEYS.includes(k)).filter((k, i, all) => i === 0 || k !== all[i - 1]);
        need(JSON.stringify(dedupled) === JSON.stringify(pageOrder()), "render", "cards/pages.json 的页序和本期栏目对不上，请重新渲染");
      }
      const order = rendered ?? pageOrder(), cards = order.length;
      if (hasStages) need(pages.length === cards && pages.every((p, i) => p.card === i + 1), "narration", `${cards} 页都要按顺序讲读，不可重复或遗漏`);
      // 每页最多几句：按栏目包自己声明的上限（manifest.narration.lines），本期页数比平时多就按比例收紧，
      // 总长才落在 10–12 分钟；有英文三关时挑战页的默认上限先换成 18；任务书 sections 里写了就直接用那个数，不缩放
      const paramsOverrides = Object.fromEntries(Object.entries(brief()?.sections ?? {})
        .filter(([, sec]) => Number.isFinite(sec?.params?.narration_lines)).map(([id, sec]) => [id, sec.params.narration_lines]));
      const MAX = scaledMaxLines(order, registry, { baseOverrides: useEnglish() ? { challenge: 18 } : {}, paramsOverrides });
      const max = c => (hasStages ? MAX[order[c - 1]] : undefined) ?? 30;
      let total = 0;
      // 照页面念的检查：各页的叙述文字（引号里的角色对白不算）
      const unquote = t => String(t ?? "").replace(/“[^”]*”|"[^"]*"/g, "");
      const src = k => has(k) ? read(k) : {};
      const pageText = {
        comic: [src("comic.json").fact, src("comic.json").takeaway, src("comic.json").diagram_title],
        creature: (src("creature.json").boxes ?? []).map(b => b.text),
        story: (src("story.json").paragraphs ?? []).map(unquote),
        news: (src("news.json").items ?? []).map(i => i.text),
        serial: (src("serial.json").paragraphs ?? []).map(unquote),
        think: [src("think.json").story],
      };
      const ROLE_NAMES = { dog: /团子狗/, mouse: /波波鼠/, owl: /咕咕博士/, raccoon: /捣蛋浣熊|浣熊/ };
      const OPENER_CLICHE = /看完|讲完|做完|听完|查完|弄懂|明白了|完了|合上/;
      const DOG_TRANSLATION = /[A-Za-z]{3,}\s*(?:[，,：:]\s*(?:就是|是)?|就是|意思是?|指(?:的是)?|是(?!什么|啥|哪))\s*[\u4e00-\u9fa5]/;
      let all = 0, narr = 0, zh = 0, calm = 0, cliche = 0, waitCount = 0;
      const storyTbc = plain(src("story.json").tbc);
      const newsWords = (src("news.json").items ?? []).map(i => i.word?.en).filter(Boolean);
      const serialSrc = src("serial.json");
      const riddleSrc = src("riddle.json"), riddleCount = () => riddleSrc.chain?.parts?.length || riddleSrc.items?.length || 0;
      pages.forEach(p => {
        const kind = order[p.card - 1];
        need(p.thread && len(p.thread) <= 30, "narration", `第 ${p.card} 页缺 thread（这一页的主线，≤ 30 字），先定主线再写台词`);
        need(p.lines.length <= max(p.card), "narration", `第 ${p.card} 页（${kind}）${p.lines.length} 句，最多 ${max(p.card)} 句`);
        if (kind !== "serial") {
          const nn = p.lines.filter(l => l.who === "narrator").length;
          all += p.lines.length; narr += nn;
          need(nn <= p.lines.length * 0.6, "narration", `第 ${p.card} 页旁白 ${nn}/${p.lines.length} 句，超过六成；对白交给角色说，旁白只串词、交代场景`);
        }
        if (p.card > 1 && p.lines[0] && OPENER_CLICHE.test(p.lines[0].text)) cliche++;
        const plains = p.lines.map(l => l.lang === "zh" ? plain(l.text) : "");
        for (let i = 0; i < plains.length; i++) for (let j = i + 1; j < plains.length; j++)
          if (shares(plains[i], plains[j], 8)) problems.push(`[narration] 第 ${p.card} 页第 ${i + 1}、${j + 1} 句说了同一件事（连续 8 字相同），只留一处`);
        const srcs = (pageText[kind] ?? []).filter(Boolean).map(plain);
        if (srcs.length) {
          const copied = p.lines.filter((l, i) => l.lang === "zh" && !l.pause && srcs.some(t => shares(plains[i], t, 10)));
          const limit = Math.max(2, Math.floor(p.lines.length / 4));
          need(copied.length <= limit, "narration", `第 ${p.card} 页有 ${copied.length} 句照着页面念（连续 10 字相同），最多 ${limit} 句，换成口语、拆给角色接：${copied.map(l => l.text).slice(0, 3).join(" / ")}`);
        }
        // 急转弯每道题念完都停 5 秒让孩子猜（平日 2 题，周日连环题最多 3 小题），别的页只留一处长停顿
        const longPauses = kind === "riddle" ? 3 : 1;
        need(p.lines.filter(l => (l.pause ?? 0) >= 3).length <= longPauses, "narration", `第 ${p.card} 页停顿 ≥ 3 秒的地方超过 ${longPauses} 处`);
        const zhText = p.lines.filter(l => l.lang === "zh").map(l => l.text);
        if (!["story", "challenge", "serial", "riddle"].includes(kind)) {
          const nums = new Set(zhText.flatMap(t => t.match(NUM_UNIT) ?? []).filter(m => !m.includes("几")));
          const cap = kind === "news" ? 3 : 1;
          need(nums.size <= cap, "narration", `第 ${p.card} 页有 ${nums.size} 个数字（${[...nums].join("、")}），${kind === "news" ? "每条新闻" : "一页"}只留主线那一个，配一个摸得着的比较`);
        }
        if (kind !== "challenge") zhText.filter(t => YEAR_DATE.test(t)).forEach(t => problems.push(`[narration] 第 ${p.card} 页念了年份或日期，删掉或改成"十几年前""上个星期"：${t}`));
        const copiedEx = zhText.filter(t => NARRATION_EXAMPLES.some(e => shares(plain(t), e, 8)));
        need(!copiedEx.length, "narration", `第 ${p.card} 页照抄了 narration.md 的例句，例句只示范结构，用本期内容重新造句：${copiedEx.join(" / ")}`);
        if (kind === "mailbox" && storyTbc) zhText.filter(t => shares(plain(t), storyTbc, 5)).forEach(t => problems.push(`[narration] 第 ${p.card} 页的预告重复了小剧场的 tbc，换一个新悬念：${t}`));
        // 这一页自己的讲读规矩交给它的栏目包：checkNarration(lines, ctx)（规矩 7、11、12、13、16、17）
        {
          const pack = packFor(kind, registry, has("issue.json") ? read("issue.json") : {});
          const narrationCtx = { keywords: newsWords, sendNote: brief()?.send_note, crewWho: serialSrc.crew?.who, riddleCount: riddleCount() };
          if (pack && existsSync(join(pack.dir, "check.mjs"))) {
            const { checkNarration } = require(join(pack.dir, "check.mjs"));
            checkNarration?.(p.lines, narrationCtx).forEach(m => problems.push(`[narration] 第 ${p.card} 页${m}`));
          }
        }
        // 英文走完一个来回：波波鼠的英文句后 3 句内，有人用中文接住时把原词带上
        if (["comic", "creature", "news"].includes(kind)) p.lines.forEach((l, i) => {
          if (l.who !== "mouse" || l.lang !== "en") return;
          const ws = (l.text.match(/[A-Za-z]{4,}/g) ?? []).map(w => w.toLowerCase());
          const named = n => (n.text.match(/[A-Za-z]{3,}/g) ?? []).some(t => ws.some(w => w.startsWith(t.toLowerCase()) || t.toLowerCase().startsWith(w)));
          need(p.lines.slice(i + 1, i + 4).some(n => n.lang === "zh" && n.who !== "mouse" && named(n)), "narration",
            `第 ${p.card} 页第 ${i + 1} 句英文没走完来回：波波鼠说出英文短句后，后 3 句内要有同伴自然接住，带上核心英文词结合语境回应（如"对，volcano 火山要喷发啦！"）：${l.text}`);
        });
        // 先交代再提起：角色问的事，后面旁白才交代
        p.lines.forEach((l, i) => {
          if (l.who === "narrator" || l.lang !== "zh" || !/[？?]/.test(l.text)) return;
          const later = p.lines.slice(i + 1).find(n => n.who === "narrator" && n.lang === "zh" && !/[？?]/.test(n.text) && shares(plain(l.text), plain(n.text), 4));
          if (later) problems.push(`[narration] 第 ${p.card} 页第 ${i + 1} 句先问了旁白后面才交代的事，把交代挪到前面：${l.text} → ${later.text}`);
        });
        let run = 0;
        const noEmo = [];
        p.lines.forEach((l, i) => {
          const at = `第 ${p.card} 页第 ${i + 1} 句`;
          need(SPEAKERS.includes(l.who), "narration", `${at} who 不对：${l.who}`);
          need(["zh", "en"].includes(l.lang), "narration", `${at} lang 不对：${l.lang}`);
          need(!l.emotion || EMOTIONS.includes(l.emotion), "narration", `${at} emotion 不在可选范围：${l.emotion}`);
          if (ROLE_NAMES[l.who]) need(!ROLE_NAMES[l.who].test(l.text.replace(/我是\S{2,4}[，,！!。]?/, "")), "narration", `${at} 角色说了自己的名字，叙述交给旁白：${l.text}`);
          if (l.lang === "en") {
            need(words(l.text) <= 12, "narration", `${at} ${words(l.text)} 个英文单词，超过 12`);
            if (kind === "news") need(words(l.text) >= 3, "narration", `${at} 英文只有单词，放进一句 3–8 个词的短句里说：${l.text}`);
          }
          else {
            zh++;
            if (!l.emotion) noEmo.push(i + 1);
            if (l.emotion === "平静") calm++;
            need(len(l.text) <= 30, "narration", `${at} ${len(l.text)} 字，超过 30`);
            need(!/[0-9%]/.test(l.text), "narration", `${at} 中文台词含阿拉伯数字或 %，请写成中文读法（如"十八点五"、"百分之七"）：${l.text}`);
            need(!META_SPOILER.test(l.text), "narration", `${at} 讲读台词不得点破「思维本领/今天练」等课表字眼：${l.text}`);
            if (l.who === "dog" && DOG_TRANSLATION.test(l.text))
              problems.push(`[narration] ${at} 团子狗台词解释了英文词（${l.text}）；团子狗不懂英文，只负责学舌或好奇发问，释义由咕咕博士解释`);
          }
          if (l.text.includes("等等")) waitCount++;
          run = i && p.lines[i - 1].who === l.who ? run + 1 : 1;
          // 连载页按 serial-bible 可以全由旁白一个人念
          if (run === 4 && !(kind === "serial" && l.who === "narrator")) problems.push(`[narration] ${at} 起同一个角色连说超过 3 句，拆给别的角色接话`);
          total += len(l.text) * (l.repeat || 1);
        });
        need(!noEmo.length, "narration", `第 ${p.card} 页第 ${noEmo.join("、")} 句是中文却没写 emotion`);
      });
      need(narr <= all * 0.4, "narration", `旁白占 ${narr}/${all} 句（连载页除外），超过四成；叙述归旁白，说话归角色`);
      need(calm <= zh * 0.4, "narration", `"平静"语气 ${calm}/${zh} 句，超过四成；按台词换成惊讶、得意、神秘等`);
      need(cliche <= 2, "narration", `${cliche} 页用"看完了 / 讲完了"这类收尾式串词开场，最多 2 处；接住上一页的一个具体细节`);
      need(waitCount <= 1, "narration", `全期"等等"出现 ${waitCount} 次（最多 1 次），换成"咦？""慢着！""不对呀！"等生动口吻`);
      const [lo, hi] = [1800, 2800];
      need(total >= lo - 300 && total <= hi + 400, "narration", `讲读稿共 ${total} 字，建议 ${lo}–${hi}`);
    },
    "assets/assets.json": a => {
      need(a.news?.length >= 1 && a.news?.length <= 3, "assets", "assets.json 的 news 要有 1–3 张图片");
      if (has("serial.json")) {
        const r = read("serial.json");
        if (r.craft === "origami") {
          need(a.serial, "assets", "assets.json 缺少折纸完成图 serial（真实拍的成品照片）");
          need(a.serial_steps || a.serial_diagram, "assets", "assets.json 缺少折纸图式：serial_steps（一步一张）或 serial_diagram（整张）");
          need(!a.serial_steps || a.serial_steps.length === r.diagram_steps, "assets", `serial_steps ${a.serial_steps?.length} 张，图式 ${r.diagram_steps} 步`);
        }
        else need(a.serial, "assets", "assets.json 缺少连载插画 serial");
      }
      need(!useCreature() || a.creature, "assets", "assets.json 缺少怪物卡照片 creature");
      need(!useCreature() || a.creature_legend, "assets", "assets.json 缺少怪物卡传说图 creature_legend");
      need(!useThink() || !read("think.json").photo_url || a.think, "assets", "assets.json 缺少周末思辨配图 think");
      need(!has("check.json") || !read("check.json").photo_url || a.check, "assets", "assets.json 缺少真的假的配图 check");
      [a.cover, ...(a.news ?? []), ...[a.creature, a.creature_legend, a.check, a.think, a.serial, a.serial_diagram, ...(a.serial_steps ?? [])].filter(Boolean)].forEach(f => need(f && nonempty(join(issue, "assets", f)), "assets", `找不到非空图片 ${f}`));
    },
  };

  // 栏目包自带 check.mjs 的，按页校验交给栏目：check(value, ctx) 返回问题列表，这里加上步骤前缀
  //   按 kind 换包的页位（经典连载）：先跑页位的共用检查，再跑本期 kind 那个包的
  for (const pack of registry) {
    const file = join(pack.dir, "check.mjs");
    if (!existsSync(file)) continue;
    const slot = pack.manifest.slot, section = slot?.key ?? pack.id;
    const st = stages.find(s => s.section === section), tag = st ? st.id : pack.id;
    const out = st ? st.outputs.find(o => o.endsWith(".json")).slice(6) : `${pack.id}.json`;
    const collect = fn => { const n = problems.length; fn(); return problems.splice(n).map(m => m.replace(/^\[[^\]]*\] /, "")); };
    const ctx = {
      issue,
      checkChar: (x, at) => collect(() => checkChar(x, tag, at)),
      checkProp: (p, at) => collect(() => checkProp(p, tag, at)),
      stateful: existsSync(join(dataDir, "state", pack.id)),
      get english() { return useEnglish() ? read("english.json") : {}; },
      params: brief()?.sections?.[section]?.params ?? {},
    };
    const { check: own } = require(file);
    const run = v => own(v, ctx).forEach(m => problems.push(`[${tag}] ${m}`));
    if (!slot) { checks[out] = run; continue; }
    const common = checks[out];
    checks[out] = v => { common?.(v); if (packFor(section, registry, { [section]: v }) === pack) run(v); };
  }

  function check({ contentOnly = false, warnings = [] } = {}) {
    problems.length = 0;
    const topics = {};
    for (const [file, fn] of Object.entries(checks)) {
      if (!has(file) || (contentOnly && file === "narration.json")) continue;
      if (file === "think.json" && !useThink()) continue;
      if (file === "creature.json" && !useCreature()) continue;
      const st = stages.find(s => s.outputs.includes(`issue/${file}`));
      if (st && skipped(st)) continue;
      try {
        const value = read(file);
        const structural = validateStructure(file, value, structuralOmit(file, value));
        problems.push(...structural);
        if (!structural.length) {
          fn(value);
          if (["cover.json", "check.json", "news.json"].includes(file)) topics[file.slice(0, -5)] = value;
        }
        const stale = staleTicket(file, value);
        if (stale) problems.push(`[${stages.find(s => s.outputs.includes(`issue/${file}`))?.id ?? file}] ${stale}`);
      } catch (e) { problems.push(`[${file}] 读不了：${e.message}`); }
    }
    if (has("brief.json") && Object.keys(topics).length) {
      try {
        const { rows, errors } = outputTopics(read("brief.json"), topics, "check");
        problems.push(...errors);
        const ctx = topicContext(dataDir);
        for (const [i, row] of rows.entries()) {
          const previous = [...ctx.rows.filter(r => r.issue !== row.issue), ...rows.slice(0, i)];
          for (const old of previous) {
            for (const { warning, text } of compareTopics(row, old, ctx, row.allow_repeat ?? (old.source === "check" ? old.allow_repeat : undefined)))
              (warning ? warnings : problems).push(text);
          }
        }
      } catch (error) { problems.push(`[topics] ${error.message}`); }
    }
    if (!contentOnly && has("review.md")) need(reviewPassed(), "review", "审稿未通过或内容指纹已过期，请重新合并、审稿");
    return problems;
  }

  // ---------- assemble ----------
  function assemblyErrors() {
    const errors = [...check({ contentOnly: true })];
    const target = stages.find(s => s.id === "assemble");
    for (const id of target.depends) {
      const stage = stages.find(s => s.id === id);
      if (!skipped(stage) && !done(stage)) errors.push(`[${id}] 合并所需步骤未完成或输出无效`);
    }
    return errors;
  }
  // 只按源稿拼出整期 JSON，不校验、不写文件；回归比对也用它
  function buildIssue() {
    const b = read("brief.json"), c = read("cover.json"), m = read("comic.json"), mb = read("mailbox.json"),
      a = read("assets/assets.json");
    // 小剧场、挑战、单词屋、英文三关这几栏不是每本杂志都选，有文件才合并
    const s = has("story.json") ? read("story.json") : null, p = has("challenge.json") ? read("challenge.json") : null;
    const w = useWords() ? read("words.json") : null, e = useEnglish() ? read("english.json") : {};
    const nw = has("news.json") ? read("news.json") : null;
    const cr = useCreature() ? read("creature.json") : null, ck = has("check.json") ? read("check.json") : null;
    const th = useThink() ? read("think.json") : null;
    // 课表参数（调度写进 brief.json 的 sections.check.params）给的 choices/tools：本期没写就按参数拆出来
    const ckParams = b.sections?.check?.params ?? {};
    const ckChoices = ck?.choices ?? (ckParams.choices ? ckParams.choices.split("/").map(s => s.trim()).filter(Boolean) : undefined);
    const ckTools = ck?.tools ?? (ckParams.tools ? ckParams.tools.split("/").map(s => [s.trim(), ""]).filter(([t]) => t) : undefined);
    const asset = f => f ? `assets/${f}` : f;
    const strip = o => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_")));
    const issueJson = {
      issue: b.issue, date: b.date, weather: b.weather, masthead: b.masthead, character_pack: b.character_pack,
      question: c.question,
      cover: { photo: asset(a.cover), photo_pos: c.photo_pos, strip: c.strip, stamp: c.stamp, asked_by: c.asked_by, crew: c.crew, crew_say: c.crew_say, credit: c.credit },
      comic: { ...strip(m), theme_icon: m.theme_icon || c.theme_icon, sources: undefined },
      creature: cr ? { ...strip(cr), photo: asset(a.creature), credit: cr.photo_credit, legend: asset(a.creature_legend), legend_url: undefined, photo_url: undefined, photo_credit: undefined, sources: undefined, log_update: undefined } : undefined,
      words: w ? strip(w) : undefined,
      story: s ? { ep: s.ep, lang: s.lang || "zh", night: s.night, title_zh: s.title_zh, title_en: s.title_en, paragraphs: s.paragraphs, scene: s.scene, clue: s.clue, tbc: s.tbc } : undefined,
      challenge: p ? { taunt_zh: p.taunt_zh ?? e.taunt_zh, taunt_en: p.taunt_en ?? e.taunt_en, prop: p.prop ?? e.prop ?? "", puzzle: { title: p.title, body: p.body, clues: p.clues, question: p.question, ...(p.kind ? { kind: p.kind } : {}), ...(p.cards ? { cards: p.cards } : {}), ...(p.sketch ? { sketch: p.sketch } : {}), ...(p.drawers ? { drawers: p.drawers } : {}), ...(p.visual ? { visual: p.visual } : {}) }, english: e.english } : undefined,
      check: ck ? { where: ck.where, claim: ck.claim, likes: ck.likes, comments: ck.comments, photo: asset(a.check), photo_pos: ck.photo_pos, credit: ck.photo_credit, clues: ck.clues, verdict: ck.verdict, choices: ckChoices, tools: ckTools } : undefined,
      think: th ? { title: th.title, title_en: th.title_en, story: th.story, photo: asset(a.think), photo_pos: th.photo_pos, credit: th.photo_credit, sides: th.sides, role: th.role, deeper: th.deeper } : undefined,
      mailbox: { ...strip(mb), answers: undefined, send_note: b.send_note ?? mb.send_note },
      _answers: { puzzle: p?.answer, puzzle_solution: p?.solution, english: e.answers, story_secret: s?.secret, check: ck ? { skill: ck.skill ?? (ckParams.skill || undefined), truth: ck.truth ?? ck.answer, verdict: ck.verdict, explain: ck.explain, sources: ck.sources } : undefined, creature_sources: cr?.sources, think_guide: th?.parent_guide, think_source: th?.source },
      // 调度算出的页序（magazine.yaml 的 sections 列表顺序）：旧任务书没有就不写，渲染按旧页序退回默认顺序
      ...(b.section_order ? { _order: b.section_order } : {}),
    };
    if (nw) {
      const nwParams = b.sections?.news?.params ?? {};
      const layout = nw.layout || nwParams.layout || "classic";
      issueJson.news = {
        week: nw.week, ask_zh: nw.ask_zh, ask_en: nw.ask_en, credits: nw.credits, foot: nw.foot,
        items: nw.items.map((x, i) => ({ flag: x.flag, place: x.place, title: x.title, text: x.text, word: x.word, photo: asset(a.news?.[i]), photo_pos: x.photo_pos })),
        ...(layout !== "classic" ? { layout } : {}),
      };
      issueJson._answers.news_sources = nw.items.flatMap(x => x.sources ?? []);
    }
    if (has("serial.json")) {
      const r = read("serial.json");
      issueJson.serial = { ...strip(r), photo: asset(a.serial), diagram: asset(a.serial_diagram), steps: a.serial_steps?.map(asset), photo_url: undefined, diagram_url: undefined, bible_update: undefined };
    }
    // 数据仓库自带的自定义栏目（引擎不认识的 id，且不是上面已经特殊处理过的字段）：
    // 本期排了、也写了输出，就原样把这份 JSON 整个塞进去；english 虽然注册成包，内容并进 challenge，不单独占一个字段
    const HANDLED = new Set([...Object.keys(issueJson), "english"]);
    for (const pack of registry) {
      if (pack.manifest.slot || HANDLED.has(pack.id)) continue;
      if (!(b.sections && pack.id in b.sections)) continue;
      if (has(`${pack.id}.json`)) issueJson[pack.id] = strip(read(`${pack.id}.json`));
    }
    return issueJson;
  }
  function assemble() {
    const errors = assemblyErrors();
    const inputs = inputFingerprint(issue, "assemble");
    if (errors.length) throw new Error(errors.join("\n"));
    const issueJson = buildIssue();
    const structural = validateIssue(issueJson);
    if (structural.length) throw new Error(structural.join("\n"));
    atomicWrite(join(issue, "issue.json"), JSON.stringify(issueJson, null, 2));
    recordBuild(issue, "assemble", inputs, [join(issue, "issue.json")]);
    console.log(join(issue, "issue.json"));
  }

  // ---------- status ----------
  function status() {
    const state = Object.fromEntries(stages.map(s => [s.id, done(s) || skipped(s)]));
    for (const s of stages) {
      const ready = !state[s.id] && s.depends.every(d => state[d]);
      const outdated = !state[s.id] && s.outputs.some(p => existsSync(out(p)));
      const mark = skipped(s) ? "➖" : state[s.id] ? "✅" : optional(s) ? "➖" : ready ? "👉" : "⏳";
      console.log(`${mark} ${s.id.padEnd(13)} ${s.title}${s.kind === "script" ? "（脚本）" : ""}${skipped(s) ? "（本期不出）" : optional(s) && !state[s.id] ? "（可选，默认不做）" : outdated ? "（未完成、输出无效或已过期）" : ""}`);
    }
    const next = stages.filter(s => !optional(s) && !state[s.id] && s.depends.every(d => state[d])).map(s => s.id);
    console.log(`\n现在可以做：${next.join("、") || "（无）"}`);
  }

  // ---------- script (家长讲读稿导出) ----------
  function script(outArg) {
    if (!has("narration.json")) throw new Error("缺少 narration.json");
    const n = read("narration.json");
    const b = has("brief.json") ? read("brief.json") : (has("issue.json") ? read("issue.json") : {});
    const order = pageOrder();
    const lines = [
      `# ${b.masthead?.zh || "每日杂志"} · 第 ${String(b.issue ?? "").padStart(3, "0")} 期 家长讲读稿`,
      "",
      `> 日期：${b.date || ""}　｜　按页照着念即可，括号内为语气和停顿提示。`,
      "",
    ];
    for (const p of n.narration ?? []) {
      const key = order[p.card - 1];
      const title = PAGE_TITLES[key] || key || "";
      lines.push(`## 第 ${p.card} 页 · ${title}`);
      lines.push("");
      for (const l of p.lines ?? []) {
        const who = SPEAKER_NAMES[l.who] || l.who;
        const tags = [];
        if (l.emotion && l.emotion !== "平静") tags.push(l.emotion);
        if (l.rate === "slow") tags.push("慢速");
        if (l.sfx) tags.push(`音效:${l.sfx}`);
        const prefix = tags.length ? `（${tags.join("·")}）` : "";
        const suffix = l.pause ? ` *(停 ${l.pause} 秒${l.hold ? ` · ${l.hold}` : ""})*` : "";
        lines.push(`- **${who}**${prefix}：${l.text}${suffix}`);
      }
      lines.push("");
    }
    const finalDir = join(issue, "final");
    mkdirSync(finalDir, { recursive: true });
    const outPath = outArg ? resolve(outArg) : join(finalDir, "家长讲读稿.md");
    atomicWrite(outPath, lines.join("\n"));
    console.log(outPath);
    return outPath;
  }

  // ---------- archive (第 90 步助手) ----------
  // 只做本地能自动完成的部分；"未回收伏笔"、profile.md 和网盘核对仍由 agent 做，核对完再写 archive.json
  function archive() {
    if (!done(stages.find(s => s.id === "render"))) throw new Error("页图未完成、审稿未通过或已过期，请先完成第 40 步再归档");
    const b = read("brief.json");
    const num = Number(b.issue);
    const padNum = String(num).padStart(3, "0");
    const updated = [];
    const values = Object.fromEntries(["cover", "check", "news"].filter(section => inIssue(section) !== false && has(`${section}.json`))
      .map(section => [section, read(`${section}.json`)]));
    const { rows, errors } = outputTopics(b, values);
    if (errors.length) throw new Error(errors.join("\n"));

    if (has("words.json")) {
      const vocabPath = join(dataDir, "vocab.json");
      const vocab = existsSync(vocabPath) ? JSON.parse(readFileSync(vocabPath, "utf8")) : [];
      let changed = false;
      for (const item of read("words.json").items ?? []) {
        if (!vocab.some(v => v.word.toLowerCase() === item.word.toLowerCase())) {
          vocab.push({ word: item.word, cn: item.cn, issue: num });
          changed = true;
        }
      }
      if (changed) atomicWrite(vocabPath, JSON.stringify(vocab, null, 2) + "\n");
      if (vocab.some(v => v.issue === num)) updated.push("vocab.json");
    }

    // 只追加；marker 已在文件里就视为追加过
    const appendSection = (relName, marker, text) => {
      if (!text || !String(text).trim()) return;
      const p = join(dataDir, relName);
      const cur = existsSync(p) ? readFileSync(p, "utf8") : `# ${relName}\n`;
      if (!cur.includes(marker) && !cur.includes(String(text).trim())) atomicWrite(p, cur.replace(/\s*$/, "\n\n") + String(text).trim() + "\n");
      updated.push(relName);
    };
    // 小剧场：有 state/story/ 就追加 log.jsonl、按 threads_after 重写 open-threads.md；旧数据目录照旧追加 story-bible.md
    if (has("story.json")) {
      const s = read("story.json");
      const marker = `EP.${String(s.ep).padStart(2, "0")}`;
      const st = registry.find(x => x.id === "story")?.manifest.state;
      if (st && existsSync(join(dataDir, "state", "story"))) {
        const logPath = join(dataDir, st.log), cur = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
        if (!cur.split("\n").filter(Boolean).some(l => JSON.parse(l).issue === num))
          atomicWrite(logPath, cur.replace(/\s*$/, cur.trim() ? "\n" : "") + JSON.stringify({ issue: num, ep: s.ep, title_zh: s.title_zh, summary: s.summary ?? s.bible_update ?? "", secret: s.secret ?? "" }) + "\n");
        updated.push(st.log);
        if (Array.isArray(s.threads_after)) {
          atomicWrite(join(dataDir, st.threads), `# 未回收伏笔\n\n${s.threads_after.length ? s.threads_after.map(t => `- ${t}`).join("\n") : "（暂无）"}\n`);
          updated.push(st.threads);
        }
      } else {
        const entry = s.bible_update
          ? (String(s.bible_update).includes(marker) ? s.bible_update : `### ${marker}（第 ${padNum} 期）\n${s.bible_update}`)
          : `### ${marker}《${s.title_zh}》（第 ${padNum} 期）\n- 真相：${s.secret || ""}`;
        appendSection("story-bible.md", marker, entry);
      }
    }
    // 经典连载：本期 kind 的栏目包有 state/<包 id>/ 就追加它的 log.jsonl；旧数据目录照旧追加 serial-bible.md
    if (has("serial.json")) {
      const r = read("serial.json"), st = packFor("serial", registry, { serial: r })?.manifest.state;
      if (st && existsSync(join(dataDir, dirname(st.log)))) {
        const logPath = join(dataDir, st.log), cur = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
        if (!cur.split("\n").filter(Boolean).some(l => JSON.parse(l).issue === num))
          atomicWrite(logPath, cur.replace(/\s*$/, cur.trim() ? "\n" : "") + JSON.stringify({ issue: num, date: b.date, kind: r.kind ?? "book", ...(r.ep !== undefined ? { ep: r.ep } : {}), title_zh: r.title_zh, summary: r.summary ?? r.bible_update ?? "" }) + "\n");
        updated.push(st.log);
      } else if (r.bible_update) appendSection("serial-bible.md", `第 ${padNum} 期`, `- 第 ${padNum} 期（${b.date}）：${r.bible_update}`);
    }
    // 怪物档案：有 state/creature/ 就追加 log.jsonl；旧数据目录照旧追加 creature-log.md
    if (useCreature()) {
      const cr = read("creature.json"), st = registry.find(x => x.id === "creature")?.manifest.state;
      if (st && existsSync(join(dataDir, "state", "creature"))) {
        const logPath = join(dataDir, st.log), cur = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
        if (!cur.split("\n").filter(Boolean).some(l => JSON.parse(l).issue === num))
          atomicWrite(logPath, cur.replace(/\s*$/, cur.trim() ? "\n" : "") + JSON.stringify({ issue: num, date: b.date, no: cr.no, name_zh: cr.name_zh, summary: cr.log_update ?? "" }) + "\n");
        updated.push(st.log);
      } else if (cr.log_update) appendSection("creature-log.md", `No.${cr.no}`, `- No.${cr.no}（第 ${padNum} 期）：${cr.log_update}`);
    }
    // 周末思辨：有 state/think/ 就追加 log.jsonl；旧数据目录照旧追加 think-log.md
    if (useThink()) {
      const th = read("think.json"), st = registry.find(x => x.id === "think")?.manifest.state;
      if (st && existsSync(join(dataDir, "state", "think"))) {
        const logPath = join(dataDir, st.log), cur = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
        if (!cur.split("\n").filter(Boolean).some(l => JSON.parse(l).issue === num))
          atomicWrite(logPath, cur.replace(/\s*$/, cur.trim() ? "\n" : "") + JSON.stringify({ issue: num, date: b.date, title: th.title, summary: th.log_update ?? "" }) + "\n");
        updated.push(st.log);
      } else if (th.log_update) appendSection("think-log.md", `第 ${padNum} 期`, `- 第 ${padNum} 期（${b.date}）：${th.log_update}`);
    }

    // 成品/NNN/：文件名照 pipeline/README.md「目录」；讲读版只在第 70 步有效时复制
    const merged = read("issue.json");
    const pdf = `${merged.masthead.zh}-第${padNum}期.pdf`;
    const pubDir = join(dataDir, "成品", padNum), cardsDir = join(issue, "cards");
    mkdirSync(pubDir, { recursive: true });
    for (const f of readdirSync(pubDir)) if (/^card-\d+\.png$/.test(f)) rmSync(join(pubDir, f));
    issuePageOrder(merged).forEach((_, i) => copyFileSync(join(cardsDir, `card-${i + 1}.png`), join(pubDir, `card-${i + 1}.png`)));
    copyFileSync(join(cardsDir, pdf), join(pubDir, pdf));
    const video = done(stages.find(s => s.id === "video"));
    if (video) copyFileSync(join(issue, "final", "讲读版.mp4"), join(pubDir, `${merged.masthead.zh}-第${padNum}期-讲读版.mp4`));

    if (rows.length) {
      appendTopics(dataDir, rows, { replace: true });
      updated.push(TOPICS_FILE);
    }
    // 写好 archive.json 后，sync.sh push 会把锁的删除与回执一起推送。
    rmSync(join(issue, ".lock"), { force: true });
    const receipt = { issue: num, content_hash: contentFingerprint(issue), updated: [...new Set(updated)] };
    console.log(`成品已整理到 ${pubDir}${video ? "" : "（讲读版未完成或已过期，没有复制）"}`);
    console.log(`核对网盘、更新"未回收伏笔"后，把下面这行写进 archive.json：\n${JSON.stringify(receipt)}`);
    return receipt;
  }

  return { status, check, assemble, buildIssue, script, archive, assemblyErrors, reviewPassed, archiveRecorded, fingerprint: () => contentFingerprint(issue), done: id => done(stages.find(s => s.id === id)) };
}

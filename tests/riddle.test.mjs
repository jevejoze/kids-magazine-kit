import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import vm from "node:vm";
import { createPipeline } from "../scripts/pipeline-lib.mjs";
import { scheduleIssue } from "../scripts/schedule.mjs";
import { loadSections, validateManifest, issueHtml } from "../scripts/sections.mjs";
import { check, checkNarration, knownList } from "../sections/riddle/check.mjs";

const engine = new URL("..", import.meta.url).pathname;
const demo = new URL("../examples/demo/", import.meta.url).pathname;
const json = f => JSON.parse(readFileSync(f, "utf8"));
const put = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2));
const edit = (f, fn) => { const v = json(f); fn(v); put(f, v); };

const bank = {
  version: "test", items: [
    { id: "r014", group: "换个意思", level: 1, q: "什么东西有脖子，却没有头？", a: "瓶子", why: "瓶口下面那段就是瓶子的“脖子”。", tier: "fresh" },
    { id: "r403", group: "编辑部", level: 2, q: "咕咕博士能不能看到自己的后脑勺？", a: "不能", why: "脑袋转到哪，后脑勺就跟到哪。", tier: "fresh" },
    { id: "r613", group: "换个意思", level: 2, q: "咕咕博士赛前总能猜中比分，为什么？", a: "开赛前都是 0 比 0", why: "比赛还没踢，两边都是 0 分。", tier: "fresh" },
    { id: "r203", group: "冷知识急转弯", level: 2, q: "大熊猫、小熊猫、浣熊，谁真的是熊？", a: "大熊猫", why: "小熊猫自成一家；浣熊也不是熊。", tier: "fresh" },
    { id: "r605", group: "冷知识急转弯", level: 2, q: "满满一杯水冻一夜，杯口鼓出来一块。谁加了东西？", a: "谁也没加", why: "水结成冰会变胖，只好往上鼓。", tier: "fresh" },
    { id: "r002", group: "换个意思", level: 1, q: "什么布，剪刀怎么也剪不断？", a: "瀑布", why: "瀑布是水，剪刀一过，水又合上了。", tier: "reserve" },
    ...[1, 2, 3, 4, 5].map(i => ({ id: `r90${i}`, group: "陷阱题", level: 1, q: `凑数题 ${i}`, a: `答${i}`, why: "凑数", tier: "fresh" })),
    { id: "c02", group: "连环题", level: 2, parts: [{ q: "换苹果，各有几个？", a: "1 个" }, { q: "换点子，各有几个？", a: "2 个" }], why: "点子越换越多。", tier: "fresh" },
  ],
};
const riddle = (over = {}) => ({
  _meta: { stage: "riddle", by: "测试" }, title: "🦝 浣熊急转弯", taunt_zh: "嘿嘿，这两道你猜得出来吗？",
  items: [
    { id: "r014", level: 1, q: bank.items[0].q, hint: "", a: "瓶子", why: bank.items[0].why, also_ok: "", crew: "owl:think:110" },
    { id: "r403", level: 2, q: bank.items[1].q, hint: "", a: "不能", why: bank.items[1].why, also_ok: "", crew: "" },
  ],
  chain: null, invite: "", ...over,
});
// 演示数据目录 + 题库，本期 003 排上急转弯（magazine.yaml 的 sections 插在连载和信箱之间，再跑一遍调度）
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "kids-riddle-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(demo, root, { recursive: true, filter: src => !["cards", "audio", "final"].includes(basename(src)) });
  const yaml = join(root, "magazine.yaml");
  writeFileSync(yaml, readFileSync(yaml, "utf8").replace("  - think\n  - mailbox", "  - think\n  - riddle\n  - mailbox"));
  put(join(root, "riddles.json"), bank);
  const issue = join(root, "issues", "003");
  scheduleIssue(issue, "2026-10-14");
  put(join(issue, "riddle.json"), riddle());
  return { root, issue };
}
const past = (root, n, date, value) => {
  const dir = join(root, "issues", n);
  mkdirSync(dir, { recursive: true });
  put(join(dir, "brief.json"), { issue: Number(n), date });
  put(join(dir, "riddle.json"), value);
};

test("riddle registers as a section pack and the pipeline schedules it between serial and mailbox", t => {
  const pack = loadSections({ engine }).sections.find(s => s.id === "riddle");
  assert.ok(pack);
  assert.deepEqual(validateManifest(pack.manifest), []);
  const { issue } = fixture(t);
  const brief = json(join(issue, "brief.json"));
  assert.deepEqual(brief.sections.riddle.params, { narration_lines: 12, image_policy: "private-ok" });
  const order = brief.section_order;
  assert.equal(order.indexOf("riddle"), order.indexOf("mailbox") - 1);
});

test("old briefs without a sections map skip the riddle step instead of blocking assemble", t => {
  const root = mkdtempSync(join(tmpdir(), "kids-riddle-old-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(demo, root, { recursive: true, filter: src => !["cards", "audio", "final"].includes(basename(src)) });
  const p = createPipeline(join(root, "issues", "003"));
  assert.doesNotThrow(() => p.assemble());
  assert.equal(json(join(root, "issues", "003", "issue.json")).riddle, undefined);
});

test("assembled issue.json keeps the riddle answers, and the page prints them upside down", t => {
  const { issue } = fixture(t);
  const p = createPipeline(issue);
  assert.deepEqual(p.check().filter(e => e.startsWith("[riddle]")), []);
  p.assemble();
  const merged = json(join(issue, "issue.json"));
  assert.equal(merged._order.at(-2), "riddle");
  assert.equal(merged.riddle.items[0].a, "瓶子");
  assert.equal(merged.riddle.items[1].why, bank.items[1].why);

  const root = { outerHTML: "" };
  let ids = [];
  const context = vm.createContext({ document: {
    body: { insertAdjacentHTML() {} }, getElementById: () => root, querySelector: () => null,
    querySelectorAll: () => ids.map(id => ({ id, closest: () => null })),
  }, Image: class {}, location: { hash: "" }, window: {} });
  const registry = loadSections({ engine, data: join(issue, "..", "..") }).sections;
  const html = issueHtml({ data: merged, sections: registry });
  ids = JSON.parse(html.match(/const CARD_IDS = (.*);/)[1]);
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
  const at = root.outerHTML.indexOf('id="riddle"');
  assert.ok(at > 0, "急转弯页没渲染出来");
  const page = root.outerHTML.slice(at, root.outerHTML.indexOf("</section>", at));
  const text = page.replace(/<[^>]+>/g, "");
  assert.ok(text.includes("什么东西有脖子"), "题目");
  assert.match(page, /class="answer-content"/);
  assert.ok(text.includes("瓶子") && text.includes("不能"), "答案条");
  assert.ok(text.includes("这题你早就知道？告诉爸爸，浣熊换新题！"));
  assert.doesNotMatch(text, /答案明天|信箱公布/);
  assert.ok(root.outerHTML.includes("往后翻：浣熊急转弯"), "连载页的往后翻指到急转弯");
});

test("riddle check enforces the length limits, two items and answers in normal fields", () => {
  assert.deepEqual(check(riddle()), []);
  const long = riddle(); long.items[1].q = "字".repeat(46); long.items[0].why = "字".repeat(37); long.taunt_zh = "字".repeat(17);
  const errs = check(long).join("\n");
  assert.match(errs, /q 46 字，超过 45/);
  assert.match(errs, /why 37 字，超过 36/);
  assert.match(errs, /taunt_zh 17 字/);
  assert.match(check(riddle({ items: [riddle().items[0]] })).join("\n"), /每期 2 题/);
  assert.match(check(riddle({ answers: "x" })).join("\n"), /不用 answers/);
  const swapped = riddle(); swapped.items.reverse();
  assert.match(check(swapped).join("\n"), /第 1 题是 ⭐ 热身/);
  const chain = riddle({ items: [], chain: { id: "c02", parts: bank.items.find(x => x.id === "c02").parts, why: "点子越换越多。" } });
  assert.deepEqual(check(chain), []);
  assert.match(check(riddle({ items: [], chain: { id: "c02", parts: [{ q: "一题", a: "一个" }], why: "x" } })).join("\n"), /2–3 小题/);
});

test("riddle check reads the data dir: reused ids, known riddles, groups, reserve and the weekly cold-fact limit", t => {
  const { root, issue } = fixture(t);
  const errors = () => createPipeline(issue).check().filter(e => e.startsWith("[riddle]")).join("\n");
  assert.equal(errors(), "");

  writeFileSync(join(root, "riddles-known.md"), "# 说明行不算\n# r403\n瀑布\nr014\n");
  assert.match(errors(), /r014 在 riddles-known\.md/);
  assert.doesNotMatch(errors(), /r403/);
  writeFileSync(join(root, "riddles-known.md"), "# 空\n");

  past(root, "001", "2026.10.12 周一", riddle({ items: [{ ...riddle().items[1], id: "r403" }] }));
  assert.match(errors(), /r403 往期出过/);
  assert.match(errors(), /答案“不能”第 1 期出过/);
  rmSync(join(root, "issues", "001"), { recursive: true });

  edit(join(issue, "riddle.json"), r => { r.items[1] = { id: "r613", level: 2, q: bank.items[2].q, a: "开赛前都是 0 比 0", why: bank.items[2].why }; });
  assert.match(errors(), /两题同组/);

  edit(join(issue, "riddle.json"), r => { r.items[0] = { id: "r002", level: 1, q: bank.items[5].q, a: "瀑布", why: bank.items[5].why }; r.items[1] = riddle().items[1]; });
  assert.match(errors(), /先不出备用区的题/);

  edit(join(issue, "riddle.json"), r => { r.items[0] = riddle().items[0]; r.items[1] = { id: "r203", level: 2, q: bank.items[3].q, a: "大熊猫", why: bank.items[3].why }; });
  assert.equal(errors(), "");
  past(root, "002", "2026.10.13 周二", riddle({ items: [{ id: "r605", level: 2, q: "x", a: "谁也没加", why: "x" }] }));
  assert.match(errors(), /冷知识急转弯一周最多 1 题/);
  edit(join(root, "issues", "002", "brief.json"), b => { b.date = "2026.10.11 周日"; });
  assert.equal(errors(), "", "上一周（周日）出的冷知识题不算本周");

  edit(join(issue, "riddle.json"), r => { r.items[1].id = "r999"; });
  assert.match(errors(), /r999 不在题库/);
});

test("riddle narration pauses before each reveal and ends with 'also counts'", () => {
  const line = (who, text, extra = {}) => ({ who, lang: "zh", text, emotion: "开心", ...extra });
  const good = [
    line("raccoon", "什么东西有脖子，却没有头？"), line("dog", "长颈鹿！"), line("narrator", "你也猜一猜。", { pause: 5, hold: "⏸ 先暂停猜一猜" }), line("owl", "是瓶子。"),
    line("raccoon", "第二题来啦。"), line("dog", "能！"), line("narrator", "先别往下听。", { pause: 5, hold: "⏸ 先暂停猜一猜" }), line("raccoon", "不能！"),
    line("narrator", "你的答案要是也说得通，也算你对！"),
  ];
  assert.deepEqual(checkNarration(good, { riddleCount: 2 }), []);
  assert.match(checkNarration(good.filter((_, i) => i !== 6), { riddleCount: 2 }).join("\n"), /只停了 1 处/);
  assert.match(checkNarration(good.map(l => l.pause ? { ...l, hold: undefined } : l), { riddleCount: 2 }).join("\n"), /配 hold/);
  assert.match(checkNarration(good.slice(0, -1), { riddleCount: 2 }).join("\n"), /也算你对/);
  assert.match(checkNarration([...good, line("raccoon", "答案明天公布！")], { riddleCount: 2 }).join("\n"), /不说"明天/);
});

test("riddles-known.md accepts ids or answer words, one per line", () => {
  const k = knownList("# 她已经知道的\n> 说明\n- r002\n瀑布\n| r101 | 一斤铁 |\n\n");
  assert.deepEqual([...k.ids].sort(), ["r002", "r101"]);
  assert.deepEqual([...k.words], ["瀑布"]);
});

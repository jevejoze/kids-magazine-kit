// 浣熊急转弯：浣熊挑衅头 → 两张题卡（周日一组连环题）→ 底部整条倒印的答案条
//   答案就在本页：先猜，再把平板倒过来看；最后一行固定请她把“早就知道”的题告诉爸爸
const KNOWN_LINE = "这题你早就知道？告诉爸爸，浣熊换新题！";
const STARS = n => "⭐".repeat(Math.min(Math.max(Number(n) || 1, 1), 3));

export function render(R, kit) {
  const { topBar, ch, foot, next, wrapChineseWords, escapeText, slots = {} } = kit;
  const trickster = slots.trickster || "raccoon";
  const items = R.items ?? [], chain = R.chain;
  const card = (x, i) => `<div class="rq l${x.level ?? 1}">
    <div class="rq-head"><span class="no fun">第 ${i + 1} 题</span><span class="stars">${STARS(x.level)}</span></div>
    <div class="rq-body"><div class="q fun">${wrapChineseWords(x.q)}</div>${x.crew ? `<div class="crew">${ch(x.crew)}</div>` : ""}</div>
    ${x.hint ? `<div class="hint">💡 ${wrapChineseWords(x.hint)}</div>` : ""}
  </div>`;
  const chainCard = c => `<div class="rq chain">
    <div class="rq-head"><span class="no fun">连环题</span><span class="stars">${STARS(c.level ?? 2)}</span><span class="tip">一题接一题，答案藏在上一题里</span></div>
    <ol class="parts">${(c.parts ?? []).map(p => `<li class="q fun">${wrapChineseWords(p.q)}</li>`).join("")}</ol>
  </div>`;
  const keyLine = (label, a, why, also) => `<p><b>${label}</b>${escapeText(a)}${why ? `<span class="why">${escapeText(why)}</span>` : ""}${also ? `<span class="also">你说“${escapeText(also)}”也算对！</span>` : ""}</p>`;
  const keys = chain
    ? [...(chain.parts ?? []).map((p, i) => keyLine(`${i + 1}.`, p.a)), chain.why ? `<p class="why-only">${escapeText(chain.why)}</p>` : ""].join("")
    : items.map((x, i) => keyLine(`${i + 1}.`, x.a, x.why, x.also_ok)).join("");

  return { class: chain ? "is-chain" : "", html: `${topBar(escapeText(R.title || "🦝 浣熊急转弯"))}
  <div class="taunt">${ch(`${trickster}:smirk:136`)}<div class="bub fun"><span class="taunt-text">${wrapChineseWords(R.taunt_zh ?? "")}</span></div></div>
  <div class="qs">${chain ? chainCard(chain) : items.map(card).join("")}</div>
  ${R.invite ? `<div class="invite fun">✏️ ${wrapChineseWords(R.invite)}</div>` : ""}
  <div class="answer-key"><div class="answer-content"><b>答案 · 先猜再倒过来看</b>${keys}<p class="known">${KNOWN_LINE}</p></div></div>
  ${foot(`想好了？把平板倒过来对答案${next("浣熊急转弯")}`)}` };
}

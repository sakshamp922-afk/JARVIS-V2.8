// ═══════════════════════════════════════════════════════════════════════
//  Research workspace — in-dashboard web research.
//  Everything shown here comes from real backend events (core/research):
//  phases, queries, sources and the cited answer. Nothing is simulated.
//  Sources are never opened automatically; "Open ↗" is an explicit user action.
// ═══════════════════════════════════════════════════════════════════════
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STEPS = [
  ["understanding", "UNDERSTAND"], ["searching", "SEARCH"], ["reading", "READ"], ["analyzing", "ANALYSE"], ["writing", "REPORT"],
];
const STEP_IDX = Object.fromEntries(STEPS.map(([k], i) => [k, i]));
const PHASE_TEXT = {
  queued: "Queued", understanding: "Understanding the request", searching: "Searching the web", reading: "Reading sources",
  analyzing: "Analysing", writing: "Preparing the report", done: "Completed", failed: "Failed", cancelled: "Cancelled", cancelling: "Stopping…",
};
const STATUS_BADGE = {
  pending: ["QUEUED", "q"], reading: ["READING…", "r"], read: ["FULL TEXT", "ok"], snippet: ["SNIPPET ONLY", "sn"],
  failed: ["FAILED", "bad"], blocked: ["NOT ACCESSIBLE", "bad"],
};
const RUNNING = new Set(["queued", "understanding", "searching", "reading", "analyzing", "writing", "cancelling"]);

// ── tiny, safe markdown renderer (escape first; only a whitelist of constructs) ──
function inline(src) {
  const re = /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\[(\d{1,2})\]|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\n]+)\*(?![\w*])/g;
  let out = "", last = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index)); last = re.lastIndex;
    if (m[1] != null) out += `<code>${esc(m[1])}</code>`;
    else if (m[2] != null) out += `<a class="rs-link" href="#" data-url="${esc(m[3])}" title="${esc(m[3])} — opens in your browser">${esc(m[2])} ↗</a>`;
    else if (m[4] != null) out += `<button class="cite" data-n="${m[4]}" type="button">${m[4]}</button>`;
    else if (m[5] != null) out += `<b>${inline(m[5])}</b>`;
    else if (m[6] != null) out += `<i>${inline(m[6])}</i>`;
  }
  return out + esc(src.slice(last));
}
const isRow = l => /^\s*\|.*\|\s*$/.test(l);
const cells = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
export function renderMarkdown(md) {
  const lines = String(md || "").replace(/\r/g, "").split("\n");
  let html = "", i = 0, para = [];
  const flush = () => { if (para.length) { html += `<p>${inline(para.join(" "))}</p>`; para = []; } };
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { flush(); i++; continue; }
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { flush(); const n = Math.min(4, Math.max(2, m[1].length)); html += `<h${n}>${inline(m[2])}</h${n}>`; i++; continue; }
    if (isRow(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      flush();
      const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
      html += `<div class="rs-table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
        rows.map(r => `<tr>${head.map((_, j) => `<td>${inline(r[j] ?? "")}</td>`).join("")}</tr>`).join("") + `</tbody></table></div>`;
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
      flush();
      const ordered = /^\s*\d+[.)]/.test(l); const items = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        let it = lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ""); i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) it += " " + lines[i++].trim();
        items.push(`<li>${inline(it)}</li>`);
      }
      html += ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`;
      continue;
    }
    if (/^\s*>/.test(l)) {
      flush(); const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      html += `<blockquote>${inline(q.join(" "))}</blockquote>`;
      continue;
    }
    para.push(l.trim()); i++;
  }
  flush();
  return html;
}

// furthest pipeline step a finished job reached (from its real phase timings)
const lastStepOf = d => Math.max(0, ...Object.keys(d?.timings || {}).map(k => STEP_IDX[k] ?? -1));
const fmtDate = s => { if (!s) return ""; const d = new Date(s); return isNaN(d) ? String(s).slice(0, 10) : d.toLocaleDateString([], { day: "2-digit", month: "short", year: "numeric" }); };

export function initResearch({ S, call, toast, scene, addLog }) {
  const root = document.createElement("section");
  root.id = "research";
  root.setAttribute("aria-label", "Research workspace");
  root.innerHTML = `
    <header class="rs-head">
      <svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>
      <b>RESEARCH WORKSPACE</b><span class="rs-state" id="rs-state">IDLE</span>
      <span class="rs-meta" id="rs-meta"></span>
      <button class="rs-x" data-r="close" type="button" title="Close (Esc)">✕</button>
    </header>
    <form id="rs-form" autocomplete="off">
      <input id="rs-q" maxlength="500" spellcheck="false" placeholder="Ask anything — “latest AI agent developments”, “compare LangGraph, CrewAI and AutoGen”, or paste a URL to summarise">
      <div class="rs-seg" id="rs-depth" title="How much to read">
        <button type="button" data-depth="quick">QUICK</button><button type="button" data-depth="standard" class="on">STANDARD</button><button type="button" data-depth="deep">DEEP</button>
      </div>
      <button type="button" class="rs-icon" data-r="voice" title="Ask by voice — just speak to J.A.R.V.I.S.">
        <svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <button type="submit" class="rs-go" id="rs-go">RESEARCH</button>
      <button type="button" class="rs-cancel" data-r="cancel" id="rs-cancel">■ CANCEL</button>
    </form>
    <div class="rs-progress">
      <ol id="rs-pipe">${STEPS.map(([k, l], i) => `<li data-k="${k}"><i>${i + 1}</i><span>${l}</span></li>`).join("")}</ol>
      <div class="rs-detail"><span id="rs-detail">Type a question above, or ask J.A.R.V.I.S. by voice. Results stay inside this dashboard.</span><em id="rs-elapsed"></em></div>
      <div class="rs-queries" id="rs-queries"></div>
    </div>
    <div class="rs-body">
      <article id="rs-answer" tabindex="0"></article>
      <aside id="rs-sources"><h3>SOURCES <span id="rs-count"></span></h3><div id="rs-list"><div class="rs-empty">No sources yet.</div></div></aside>
    </div>
    <footer class="rs-foot">
      <button type="button" data-r="history">◷ HISTORY</button>
      <span class="sp"></span>
      <button type="button" data-r="copy" disabled>⧉ COPY</button>
      <button type="button" data-r="reanalyze" disabled title="Run the analysis again on the sources already collected">↻ RE-ANALYSE</button>
      <button type="button" data-r="save" disabled title="Save as Markdown to Documents/JARVIS Research">⤓ SAVE REPORT</button>
    </footer>
    <div class="rs-drawer" id="rs-history"><header><b>RESEARCH HISTORY</b><button type="button" data-r="history-close">✕</button></header><div id="rs-hlist"></div></div>`;
  document.body.append(root);

  const R = { open: false, job: null, data: null, depth: "standard", t0: 0, timer: 0, warnings: [], expanded: {} };
  S.research = R;

  // ── open / close ─────────────────────────────────────────────────────
  function open(focus = true) {
    if (!R.open) { R.open = true; root.classList.add("open"); document.body.classList.add("research-open"); $("#b-research")?.classList.add("on"); }
    if (focus) setTimeout(() => $("#rs-q").focus(), 60);
  }
  function close() {
    R.open = false; root.classList.remove("open"); document.body.classList.remove("research-open"); $("#b-research")?.classList.remove("on");
    $("#rs-history").classList.remove("open");
  }
  const toggle = () => (R.open ? close() : open());

  // ── job view ─────────────────────────────────────────────────────────
  function resetFor(jobId, query) {
    R.job = jobId; R.data = { id: jobId, query, phase: "queued", sources: [], answer: "" };
    R.warnings = []; R.expanded = {}; R.lastStep = 0;
    if (query) $("#rs-q").value = query;
    $("#rs-answer").innerHTML = `<div class="rs-wait"><b>${esc(query || "")}</b><span>Working — live status above. Findings will appear here with citations.</span></div>`;
    $("#rs-queries").innerHTML = ""; $("#rs-meta").textContent = "";
    renderSources(); startTimer();
  }
  function startTimer() {
    R.t0 = performance.now(); clearInterval(R.timer);
    R.timer = setInterval(() => { if (!RUNNING.has(R.data?.phase)) return clearInterval(R.timer); $("#rs-elapsed").textContent = ((performance.now() - R.t0) / 1000).toFixed(0) + "s"; }, 500);
  }
  function setPhase(phase, detail) {
    if (!R.data) return;
    const prev = R.data.phase;
    R.data.phase = phase === "cancelling" ? prev : phase;
    const running = RUNNING.has(phase);
    root.classList.toggle("running", running);
    $("#rs-detail").textContent = detail || PHASE_TEXT[phase] || phase;
    $("#rs-state").textContent = (PHASE_TEXT[phase] || phase).toUpperCase();
    $("#rs-state").className = "rs-state " + (phase === "done" ? "ok" : phase === "failed" ? "bad" : phase === "cancelled" ? "warn" : running ? "run" : "");
    const cur = STEP_IDX[phase === "cancelling" ? prev : phase];
    if (cur != null) R.lastStep = cur;
    const lis = [...$("#rs-pipe").children];
    lis.forEach((li, i) => {
      li.className = "";
      if (phase === "done") li.classList.add("done");
      else if (cur != null) li.classList.add(i < cur ? "done" : i === cur ? (phase === "cancelling" ? "stop" : "cur") : "todo");
    });
    if (phase === "failed" || phase === "cancelled") {
      const k = R.lastStep ?? 0;                     // the step that was running when it stopped
      lis.forEach((li, i) => li.className = i < k ? "done" : i === k ? (phase === "failed" ? "err" : "stop") : "todo");
    }
    if (!running) {
      clearInterval(R.timer);
      const d = R.data;
      $("#rs-elapsed").textContent = d.finished && d.started ? (d.finished - d.started).toFixed(1) + "s" : R.t0 ? ((performance.now() - R.t0) / 1000).toFixed(1) + "s" : "";
    }
    const fin = R.data.phase === "done" && !!R.data.answer;
    root.querySelector('[data-r="save"]').disabled = !fin;
    root.querySelector('[data-r="copy"]').disabled = !fin;
    root.querySelector('[data-r="reanalyze"]').disabled = running || !(R.data.sources || []).length;
  }

  function badge(s) {
    const [t, c] = STATUS_BADGE[s.status] || [s.status.toUpperCase(), "q"];
    return `<span class="bdg ${c}">${t}${s.status === "read" && s.words ? ` · ${s.words.toLocaleString()} words` : ""}</span>`;
  }
  function sourceCard(s, i) {
    const exp = R.expanded[i];
    return `<div class="src ${s.cited ? "cited" : ""} st-${s.status}" data-i="${i}" id="rs-src-${s.id}">
      <div class="src-top"><span class="n">${s.id}</span><div class="src-t"><b title="${esc(s.title)}">${esc(s.title || s.domain)}</b>
        <small>${esc(s.domain)}${s.published ? " · " + esc(fmtDate(s.published)) : ""}${s.cited ? ` · <em>CITED</em>` : ""}</small></div>${badge(s)}</div>
      ${s.snippet ? `<p class="snip"><span>SEARCH EXCERPT</span>${esc(s.snippet.slice(0, 320))}${s.snippet.length > 320 ? "…" : ""}</p>` : ""}
      ${s.reason ? `<p class="why">${esc(s.reason)}</p>` : ""}
      ${exp ? `<div class="full"><span>EXTRACTED PAGE TEXT — untrusted content, shown as plain text</span>
        ${exp.description ? `<p class="desc">${esc(exp.description)}</p>` : ""}<pre>${esc(exp.content || "(no text extracted)")}</pre>
        ${(exp.links || []).length ? `<details class="links"><summary>${exp.links.length} links on this page</summary>${exp.links.map(l =>
          `<a class="rs-link" href="#" data-url="${esc(l.url)}" title="${esc(l.url)} — opens in your browser">${esc(l.text)} ↗</a>`).join("")}</details>` : ""}</div>` : ""}
      <div class="src-act">
        <span class="url" title="${esc(s.url)}">${esc(s.url)}</span>
        ${s.status === "read" ? `<button type="button" data-s="expand">${exp ? "COLLAPSE" : "EXPAND"}</button>` : ""}
        ${["failed", "blocked", "snippet"].includes(s.status) && !RUNNING.has(R.data?.phase) ? `<button type="button" data-s="retry">RETRY</button>` : ""}
        <button type="button" data-s="open" title="Open this source in your web browser">OPEN ↗</button>
      </div></div>`;
  }
  function renderSources() {
    const src = R.data?.sources || [];
    $("#rs-count").textContent = src.length ? `${src.filter(s => s.status === "read").length} read · ${src.length} found` : "";
    $("#rs-list").innerHTML = src.length ? src.map(sourceCard).join("") : `<div class="rs-empty">${RUNNING.has(R.data?.phase) ? "Waiting for search results…" : "No sources yet."}</div>`;
  }
  function updateSource(i, s) {
    if (!R.data) return;
    R.data.sources[i] = s;
    const old = $(`#rs-list .src[data-i="${i}"]`);
    if (old) old.outerHTML = sourceCard(s, i); else renderSources();
    $("#rs-count").textContent = `${R.data.sources.filter(x => x.status === "read").length} read · ${R.data.sources.length} found`;
  }
  function renderAnswer() {
    const d = R.data, box = $("#rs-answer");
    if (!d) return;
    if (d.phase === "failed") {
      box.innerHTML = `<div class="rs-fail"><b>Research failed</b><p>${esc(d.detail || d.error || "unknown error")}</p>
        <p class="hint">Nothing was made up: no answer is shown because no reliable sources could be used. ${/search|key|provider|network|connect/i.test(d.error || d.detail || "") ? "Check your internet connection and search API key (see README → Web research)." : "Try rephrasing, a different URL, or RETRY on a source."}</p></div>`;
      return;
    }
    if (d.phase === "cancelled" && !d.answer) { box.innerHTML = `<div class="rs-fail warn"><b>Research cancelled</b><p>${esc(d.detail || "")}</p></div>`; return; }
    if (!d.answer) return;
    const used = (d.sources || []).filter(s => s.cited), other = (d.sources || []).filter(s => !s.cited);
    const li = s => `<li><button class="cite" data-n="${s.id}" type="button">${s.id}</button> <a class="rs-link" href="#" data-url="${esc(s.url)}">${esc(s.title || s.domain)} ↗</a>
      <small>${esc(s.domain)}${s.published ? " · " + esc(fmtDate(s.published)) : ""} · ${s.kind === "full" ? "full page read" : "search snippet only"}</small></li>`;
    box.innerHTML = `${d.title ? `<h1>${esc(d.title)}</h1>` : ""}
      <div class="rs-md">${renderMarkdown(d.answer)}</div>
      <section class="rs-srcs"><h2>Sources</h2>${used.length ? `<ol>${used.map(li).join("")}</ol>` : "<p><em>No source was cited.</em></p>"}
      ${other.length ? `<details><summary>${other.length} more found but not cited</summary><ol>${other.map(li).join("")}</ol></details>` : ""}</section>
      <p class="rs-foot-note">Provider: ${esc(d.provider || "—")} · ${d.depth || ""} depth · ${d.finished && d.started ? (d.finished - d.started).toFixed(1) + "s" : ""} · answers are generated from the listed sources; verify important facts.</p>`;
    box.scrollTop = 0;
  }
  function renderAll() {
    const d = R.data; if (!d) return;
    $("#rs-q").value = d.query || $("#rs-q").value;
    $("#rs-meta").textContent = d.provider ? `via ${d.provider}` : "";
    $("#rs-queries").innerHTML = (d.queries || []).map(q => `<span>⌕ ${esc(q)}</span>`).join("");
    renderSources(); setPhase(d.phase, d.detail); renderAnswer();
  }

  // ── backend events ───────────────────────────────────────────────────
  function onResearch(p) {
    if (!p || !p.job) return;
    if (p.job !== R.job) {
      if (p.type === "result" && p.loaded) { R.job = p.job; R.data = p.job_data; R.t0 = 0; R.lastStep = lastStepOf(R.data); renderAll(); open(false); return; }
      if (p.type === "status" && p.phase === "understanding") resetFor(p.job, p.query);
      else if (p.type !== "result") return;            // stale event from an older job
      else { if (!R.job) { R.job = p.job; R.data = p.job_data; renderAll(); } return; }
    }
    const d = R.data;
    switch (p.type) {
      case "status":
        if (p.phase !== "cancelling") { d.phase = p.phase; d.detail = p.detail; }
        if (p.title) d.title = p.title;
        setPhase(p.phase, p.detail);
        if (p.phase === "searching" || p.phase === "reading") renderSources();
        break;
      case "plan":
        d.queries = p.queries || []; d.title = p.title || d.title;
        $("#rs-queries").innerHTML = d.queries.map(q => `<span>⌕ ${esc(q)}</span>`).join("");
        break;
      case "sources":
        d.sources = p.sources || []; d.provider = p.provider; $("#rs-meta").textContent = p.provider ? `via ${p.provider}` : "";
        renderSources(); break;
      case "source":
        if (p.source) updateSource(p.index, p.source); break;
      case "warning":
        R.warnings.push(p.message); addLog?.("sys", "SYS: research — " + p.message); break;
      case "result":
        R.data = p.job_data; R.lastStep = Math.max(R.lastStep ?? 0, lastStepOf(R.data)); renderAll();
        if (R.data.phase === "done") toast("⌕", "RESEARCH COMPLETE", `${R.data.sources.filter(s => s.cited).length} sources cited`);
        else if (R.data.phase === "failed") toast("⚠", "RESEARCH FAILED", (R.data.detail || "").slice(0, 70), "err");
        call("researchHistory");
        break;
    }
  }
  function onEvent(name, p) {
    switch (name) {
      case "research": onResearch(p); return true;
      case "research_open":
        open(false);
        if (p.job && p.job !== R.job) resetFor(p.job, p.query);
        return true;
      case "research_saved":
        if (p.error) toast("⚠", "SAVE FAILED", p.error, "err");
        else { toast("⤓", "REPORT SAVED", p.path); addLog?.("sys", "SYS: research report saved → " + p.path); }
        return true;
      case "research_history": renderHistory(p.items || []); return true;
      case "research_source":
        if (p.job === R.job && p.source) { R.expanded[p.index] = p.source; updateSource(p.index, R.data.sources[p.index]); }
        return true;
    }
    return false;
  }
  function renderHistory(items) {
    $("#rs-hlist").innerHTML = items.length ? items.map(h => `<button type="button" class="h" data-job="${esc(h.id)}">
      <b>${esc(h.title || h.query)}</b><small>${new Date((h.started || 0) * 1000).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} · ${h.sources} sources · ${esc(h.phase)}</small></button>`).join("")
      : `<div class="rs-empty">No saved research yet.</div>`;
  }

  // ── controls ─────────────────────────────────────────────────────────
  $("#rs-depth").addEventListener("click", e => {
    const b = e.target.closest("button[data-depth]"); if (!b) return;
    R.depth = b.dataset.depth; [...$("#rs-depth").children].forEach(x => x.classList.toggle("on", x === b));
  });
  $("#rs-form").addEventListener("submit", e => {
    e.preventDefault();
    const q = $("#rs-q").value.trim(); if (!q) return;
    if (RUNNING.has(R.data?.phase)) toast("⌕", "NEW RESEARCH", "the previous request was cancelled");
    $("#rs-detail").textContent = "Sending request…";
    call("startResearch", q, R.depth);
  });
  root.addEventListener("click", e => {
    const cite = e.target.closest(".cite");
    if (cite) { focusSource(+cite.dataset.n); return; }
    const link = e.target.closest("a.rs-link");
    if (link) { e.preventDefault(); call("openUrl", link.dataset.url); toast("↗", "OPENING IN BROWSER", link.dataset.url.slice(0, 60)); return; }
    const sb = e.target.closest("[data-s]");
    if (sb) {
      const i = +sb.closest(".src").dataset.i, s = R.data.sources[i];
      if (sb.dataset.s === "open") { call("openUrl", s.url); toast("↗", "OPENING IN BROWSER", s.domain); }
      else if (sb.dataset.s === "retry") call("retrySource", R.job, i);
      else if (sb.dataset.s === "expand") { if (R.expanded[i]) { delete R.expanded[i]; updateSource(i, s); } else call("sourceContent", R.job, i); }
      return;
    }
    const b = e.target.closest("[data-r]"); if (!b) return;
    switch (b.dataset.r) {
      case "close": close(); break;
      case "cancel": if (R.job) call("cancelResearch", R.job); break;
      case "save": call("saveReport", R.job); break;
      case "reanalyze": call("reanalyze", R.job); break;
      case "copy": copyText(R.data?.answer || ""); break;
      case "history": $("#rs-history").classList.toggle("open"); call("researchHistory"); break;
      case "history-close": $("#rs-history").classList.remove("open"); break;
      case "voice":
        if (!S.awake) call("wake"); else if (S.muted) call("toggleMute");
        toast("🎙", "LISTENING", "ask your research question out loud"); break;
    }
  });
  $("#rs-hlist").addEventListener("click", e => {
    const h = e.target.closest("[data-job]"); if (!h) return;
    $("#rs-history").classList.remove("open"); call("loadResearch", h.dataset.job);
  });
  function focusSource(n) {
    const card = $(`#rs-src-${n}`); if (!card) return;
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
  }
  function copyText(t) {
    const done = () => toast("⧉", "COPIED", "report markdown on the clipboard");
    try { navigator.clipboard.writeText(t).then(done, fallback); } catch { fallback(); }
    function fallback() { const ta = document.createElement("textarea"); ta.value = t; document.body.append(ta); ta.select(); try { document.execCommand("copy"); done(); } catch {} ta.remove(); }
  }
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && R.open && !document.querySelector(".modal.open")) { if ($("#rs-history").classList.contains("open")) $("#rs-history").classList.remove("open"); else close(); }
    if (e.ctrlKey && e.shiftKey && (e.key === "R" || e.key === "r")) { e.preventDefault(); toggle(); }
  });

  return {
    open, close, toggle, onEvent, get isOpen() { return R.open; },
    onState(s) { if (R.open) root.dataset.core = s; },
  };
}

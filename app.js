// Replays one recorded run of the Christmas memory agent. Static only: no API calls,
// no key. All agent text is inserted as text (never as raw HTML) to keep the page safe.
"use strict";

const $ = (id) => document.getElementById(id);
const ICON = { list: "🔍", read: "📖", create: "📝", update: "✏️", message: "💬", other: "⚙️", error: "⚠️" };
const STEP_MS = 650;

let DATA = null;
let current = 0;
let timer = null;

// ---------- small, safe markdown renderer (headings, lists, tables, bold, italic) ----------

function inline(parent, text) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g);
  for (const part of parts) {
    if (!part) continue;
    let node;
    if (part.startsWith("**") && part.endsWith("**")) {
      node = document.createElement("strong");
      node.textContent = part.slice(2, -2);
    } else if (part.startsWith("`") && part.endsWith("`")) {
      node = document.createElement("code");
      node.textContent = part.slice(1, -1);
    } else if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      node = document.createElement("em");
      node.textContent = part.slice(1, -1);
    } else {
      node = document.createTextNode(part);
    }
    parent.appendChild(node);
  }
}

function cells(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function renderMarkdown(container, text) {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (/^---+\s*$/.test(line)) {
      container.appendChild(document.createElement("hr"));
      i++; continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const h = document.createElement(heading[1].length <= 2 ? "h3" : "h4");
      inline(h, heading[2]);
      container.appendChild(h);
      i++; continue;
    }
    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      const table = document.createElement("table");
      const head = document.createElement("tr");
      for (const c of cells(line)) { const th = document.createElement("th"); inline(th, c); head.appendChild(th); }
      const thead = document.createElement("thead"); thead.appendChild(head); table.appendChild(thead);
      const tbody = document.createElement("tbody");
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const tr = document.createElement("tr");
        for (const c of cells(lines[i])) { const td = document.createElement("td"); inline(td, c); tr.appendChild(td); }
        tbody.appendChild(tr);
        i++;
      }
      table.appendChild(tbody);
      container.appendChild(table);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement("ul");
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const li = document.createElement("li");
        inline(li, lines[i].replace(/^\s*[-*]\s+/, ""));
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }
    const p = document.createElement("p");
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*[-*]\s+|\s*\||---+\s*$)/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    inline(p, para.join(" "));
    container.appendChild(p);
  }
}

// ---------- answer text: keep the plan, show narration about the agent's own work separately ----------

function splitAnswer(messages) {
  const all = messages.join("\n\n");
  const cut = all.search(/^(#{1,3}\s|---\s*$)/m);
  if (cut <= 0) return { process: "", body: all };
  return { process: all.slice(0, cut).trim(), body: all.slice(cut) };
}

function showAnswer(session) {
  const box = $("answer");
  box.textContent = "";
  const { process, body } = splitAnswer(session.messages);
  if (process) {
    const note = document.createElement("p");
    note.className = "process";
    note.textContent = "Agent's note on its own work: " + process.replace(/\s+/g, " ");
    box.appendChild(note);
  }
  renderMarkdown(box, body);
}

// ---------- memory panel ----------

function noteStatus(session, path) {
  const before = current === 1 ? new Set(DATA.sessions[0].memory.map((m) => m.path)) : new Set();
  const touched = session.steps.filter((s) => s.note === path).map((s) => s.action);
  if (touched.includes("update")) return "updated";
  if (touched.includes("create")) return before.has(path) ? "updated" : "created";
  if (touched.includes("read")) return "read";
  return "kept";
}

function addNote(session, path, flash) {
  const list = $("notes");
  let item = list.querySelector(`[data-path="${CSS.escape(path)}"]`);
  if (!item) {
    item = document.createElement("li");
    item.className = "note";
    item.dataset.path = path;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = path.replace(/^\//, "");
    btn.addEventListener("click", () => openNote(session, path));
    const badge = document.createElement("span");
    badge.className = "badge";
    item.append(btn, badge);
    list.appendChild(item);
  }
  const status = noteStatus(session, path);
  const badge = item.querySelector(".badge");
  badge.className = "badge " + status;
  badge.textContent = { created: "new", updated: "updated", read: "read", kept: "kept" }[status];
  if (flash) { item.classList.remove("flash"); void item.offsetWidth; item.classList.add("flash"); }
  $("notes-empty").hidden = true;
}

function openNote(session, path) {
  const file = session.memory.find((m) => m.path === path);
  $("viewer-head").textContent = path.replace(/^\//, "");
  $("viewer-body").textContent = file ? file.content : "(not in memory at the end of this session)";
  $("viewer").hidden = false;
  $("viewer").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- step stream ----------

function addStep(step, session) {
  const li = document.createElement("li");
  li.className = "step " + (step.type === "tool" ? step.action : step.type);
  const ico = document.createElement("span");
  ico.className = "ico";
  ico.setAttribute("aria-hidden", "true");
  ico.textContent = ICON[step.type === "tool" ? step.action : step.type] || "•";
  const text = document.createElement("span");
  if (step.type === "message") {
    text.textContent = "Writing a reply";
  } else {
    text.textContent = step.label;
  }
  li.append(ico, text);
  $("stream").appendChild(li);
  $("stream-empty").hidden = true;
  if (step.type === "tool" && step.note && ["create", "update"].includes(step.action)) {
    addNote(session, step.note, true);
  }
}

function finish(session) {
  const li = document.createElement("li");
  li.className = "step done";
  li.textContent = "✓ Finished. Answer below.";
  $("stream").appendChild(li);
  showAnswer(session);
  for (const m of session.memory) addNote(session, m.path, false);
  $("play").disabled = false;
  $("play").textContent = "↺ Play again";
}

// ---------- session view ----------

function stop() { if (timer) { clearTimeout(timer); timer = null; } }

function resetSession() {
  stop();
  const s = DATA.sessions[current];
  $("question").textContent = DATA.question;
  $("docs-title").textContent = current === 0 ? "Documents given: the first plan" : "Update given: one week later";
  const docs = $("docs");
  docs.textContent = "";
  for (const d of s.documents) {
    const li = document.createElement("li");
    const det = document.createElement("details");
    const sum = document.createElement("summary");
    sum.textContent = d.name;
    const pre = document.createElement("pre");
    pre.textContent = d.content;
    det.append(sum, pre);
    li.appendChild(det);
    docs.appendChild(li);
  }
  $("stream").textContent = "";
  $("stream-empty").hidden = false;
  $("notes").textContent = "";
  $("notes-empty").hidden = false;
  $("notes-empty").textContent = current === 0
    ? "The memory store starts empty."
    : "Session 2 starts with the 5 notes saved in session 1.";
  if (current === 1) for (const m of DATA.sessions[0].memory) addNote(s, m.path, false);
  $("answer").innerHTML = '<p class="hint">The answer appears when the agent replies.</p>';
  $("viewer").hidden = true;
  $("play").disabled = false;
  $("play").textContent = "▶ Play this session";
  const mins = Math.max(1, Math.round(s.active_seconds / 60));
  $("stats").textContent = `Real run: about ${mins} min, $${(s.cost_cents / 100).toFixed(2)} at list price`;
}

function play() {
  resetSession();
  const s = DATA.sessions[current];
  $("play").disabled = true;
  $("play").textContent = "Playing…";
  let i = 0;
  const next = () => {
    if (i >= s.steps.length) { finish(s); return; }
    addStep(s.steps[i], s);
    i++;
    timer = setTimeout(next, STEP_MS);
  };
  next();
}

function skip() {
  resetSession();
  const s = DATA.sessions[current];
  for (const step of s.steps) addStep(step, s);
  finish(s);
}

// ---------- compare view ----------

function diffLines(a, b) {
  // Longest common subsequence over lines; small notes, so O(n*m) is fine.
  const x = a.split("\n"), y = b.split("\n");
  const n = x.length, m = y.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push(["same", x[i]]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(["del", x[i]]); i++; }
    else { out.push(["add", y[j]]); j++; }
  }
  while (i < n) out.push(["del", x[i++]]);
  while (j < m) out.push(["add", y[j++]]);
  return out;
}

function showDiff() {
  const path = $("compare-pick").value;
  const before = DATA.sessions[0].memory.find((m) => m.path === path);
  const after = DATA.sessions[1].memory.find((m) => m.path === path);
  const box = $("diff");
  box.textContent = "";
  for (const [kind, text] of diffLines(before ? before.content : "", after ? after.content : "")) {
    const div = document.createElement("div");
    div.className = kind;
    div.textContent = text || " ";
    box.appendChild(div);
  }
}

function setupCompare() {
  const pick = $("compare-pick");
  const paths = [...new Set([...DATA.sessions[0].memory, ...DATA.sessions[1].memory].map((m) => m.path))];
  for (const p of paths) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p.replace(/^\//, "");
    pick.appendChild(opt);
  }
  pick.addEventListener("change", showDiff);
}

// ---------- tabs ----------

function select(tab) {
  stop();
  for (const t of document.querySelectorAll(".tab")) t.setAttribute("aria-pressed", String(t === tab));
  const compare = tab.id === "compare-tab";
  $("session-view").hidden = compare;
  $("compare-view").hidden = !compare;
  if (compare) { showDiff(); return; }
  current = Number(tab.dataset.session);
  resetSession();
}

// ---------- start ----------

async function init() {
  try {
    const res = await fetch("data/recording.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    DATA = await res.json();
  } catch (err) {
    $("main").innerHTML = '<p class="panel">Sorry, the recording could not be loaded. Please refresh the page.</p>';
    return;
  }
  for (const t of document.querySelectorAll(".tab")) t.addEventListener("click", () => select(t));
  $("play").addEventListener("click", play);
  $("skip").addEventListener("click", skip);
  $("viewer-close").addEventListener("click", () => { $("viewer").hidden = true; });
  $("provenance").textContent =
    `Recording ${DATA.run_id}, made on ${DATA.recorded_on} with ${DATA.model}. ` +
    `The memory store logged ${DATA.version_counts.created || 0} notes created and ` +
    `${DATA.version_counts.modified || 0} rewritten.`;
  setupCompare();
  resetSession();
}

init();

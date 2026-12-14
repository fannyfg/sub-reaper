const STORAGE_KEY = "subscription-graveyard-v1";
const CURRENCY_KEY = "subscription-graveyard-currency";
const SYNC_CODE_KEY = "subscription-graveyard-sync-code";
const SYNC_API_BASE = "https://subscription-graveyard-sync.fannyfg.workers.dev";
const PREVIEW_VAULT_KEY = "subscription-graveyard-preview-vault";
const cycleMonths = { weekly: 12 / 52, monthly: 1, quarterly: 3, yearly: 12 };
const cycleLabels = { weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year" };
const statusLabels = { active: "Active", trial: "Trial", paused: "Paused", cancelled: "Cancelled" };

const SUPPORTED_CURRENCIES = ["EUR", "USD", "GBP", "RON"];
let subscriptions = loadSubscriptions();
let currency = SUPPORTED_CURRENCIES.includes(localStorage.getItem(CURRENCY_KEY))
  ? localStorage.getItem(CURRENCY_KEY)
  : "EUR";

const $ = (id) => document.getElementById(id);
const dialog = $("editorDialog");

function isValidDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const date = parseDate(value);
  return localDateString(date) === value;
}

function normalizeSubscription(item) {
  if (!item || typeof item !== "object") return null;
  const name = String(item.name || "").trim().slice(0, 80);
  const price = Number(item.price);
  if (!name || !Number.isFinite(price) || price < 0 || price > 1000000) return null;
  if (!isValidDateString(item.renewal)) return null;
  const normalized = {
    id: /^[A-Za-z0-9-]{8,80}$/.test(String(item.id || "")) ? String(item.id) : crypto.randomUUID(),
    name,
    price: Math.round(price * 100) / 100,
    cycle: cycleMonths[item.cycle] ? item.cycle : "monthly",
    renewal: item.renewal,
    status: statusLabels[item.status] ? item.status : "active",
    category: String(item.category || "Other").trim().slice(0, 60) || "Other",
    reminder: [0, 1, 3, 7, 14, 30].includes(Number(item.reminder)) ? Number(item.reminder) : 3,
    cancelUrl: safeUrl(item.cancelUrl || ""),
    notes: String(item.notes || "").trim().slice(0, 500),
    updatedAt: Number.isNaN(Date.parse(item.updatedAt)) ? new Date().toISOString() : item.updatedAt
  };
  for (const key of ["deletedAt", "reviewAfter", "checkSnoozedUntil"]) {
    if (item[key] && (isValidDateString(item[key]) || !Number.isNaN(Date.parse(item[key])))) normalized[key] = item[key];
  }
  return normalized;
}

function normalizeSubscriptions(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  return items.map(normalizeSubscription).filter((item) => {
    if (!item || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function loadSubscriptions() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return normalizeSubscriptions(parsed);
  } catch {
    return [];
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(subscriptions));
    localStorage.setItem(CURRENCY_KEY, currency);
    const saveState = $("saveState");
    if (saveState && !syncCode) saveState.textContent = "Local only";
  } catch {
    const saveState = $("saveState");
    if (saveState) saveState.textContent = "Could not save in this browser";
    toast("This browser could not save the change. Export a backup to keep a copy.");
  }
  if (typeof scheduleSync === "function") scheduleSync();
}

function money(value) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    maximumFractionDigits: 2
  }).format(value || 0);
}

function monthlyCost(item) {
  return Number(item.price || 0) / cycleMonths[item.cycle];
}

function yearlyCost(item) {
  return monthlyCost(item) * 12;
}

function parseDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function localDateString(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function daysUntil(value) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((parseDate(value) - today) / 86400000);
}

function formatDate(value) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(parseDate(value));
}

function relativeRenewal(item) {
  const days = daysUntil(item.renewal);
  if (item.status === "cancelled") return "Cancelled";
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 0) return "Renews today";
  if (days === 1) return "Renews tomorrow";
  return `Renews in ${days} days`;
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
}

function safeUrl(value) {
  try {
    const raw = String(value || "").trim();
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function render() {
  $("currencySelect").value = currency;
  const active = subscriptions.filter((item) => !item.deletedAt && ["active", "trial"].includes(item.status));
  const buried = subscriptions.filter((item) => !item.deletedAt && item.status === "cancelled");
  const monthly = active.reduce((sum, item) => sum + monthlyCost(item), 0);
  const soon = active.filter((item) => daysUntil(item.renewal) >= 0 && daysUntil(item.renewal) <= 30);

  $("monthlyTotal").textContent = money(monthly);
  $("yearlyTotal").textContent = money(monthly * 12);
  $("soonTotal").textContent = soon.length;
  $("savedTotal").textContent = money(buried.reduce((sum, item) => sum + yearlyCost(item), 0));

  $("welcomePanel").hidden = subscriptions.some((item) => !item.deletedAt);
  renderRenewalReview();
  renderTicket(active);
  renderStarterSteps();
  renderUpcoming(active);
  renderCards();
}

function renderTicket(active) {
  const next = [...active].sort((a, b) => a.renewal.localeCompare(b.renewal))[0];
  const cancel = $("ticketCancel");
  if (!next) {
    $("ticketName").textContent = "Nothing scheduled";
    $("ticketWhen").textContent = "Start here";
    $("ticketMeta").textContent = "Add a subscription to see the next charge.";
    $("ticketDate").textContent = "No renewal date yet";
    $("ticketPrice").textContent = money(0);
    $("ticketProgress").style.width = "0%";
    cancel.hidden = true;
    return;
  }
  const days = daysUntil(next.renewal);
  $("ticketName").textContent = next.name;
  $("ticketWhen").textContent = next.status === "trial"
    ? "Trial ending"
    : days < 0 ? "Overdue" : days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
  $("ticketMeta").textContent = `${statusLabels[next.status]} · ${money(yearlyCost(next))} per year`;
  $("ticketDate").textContent = formatDate(next.renewal);
  $("ticketPrice").textContent = money(next.price);
  $("ticketProgress").style.width = `${Math.max(4, Math.min(100, (30 - Math.max(0, days)) / 30 * 100))}%`;
  const cancelUrl = safeUrl(next.cancelUrl);
  cancel.hidden = !cancelUrl;
  if (cancelUrl) cancel.href = cancelUrl;
}
function renderStarterSteps() {
  const visible = subscriptions.filter((item) => !item.deletedAt);
  const done = {
    add: visible.length >= 3,
    links: visible.some((item) => safeUrl(item.cancelUrl)),
    backup: Boolean(syncCode) || localStorage.getItem("sub-reaper-backup-exported") === "1"
  };
  document.querySelectorAll("#starterSteps li").forEach((li) => {
    li.classList.toggle("done", Boolean(done[li.dataset.step]));
  });
  const quickStart = document.querySelector(".quick-start");
  if (quickStart) quickStart.hidden = Object.values(done).every(Boolean);
}

function renderUpcoming(active) {
  const upcoming = [...active]
    .filter((item) => daysUntil(item.renewal) >= -7)
    .sort((a, b) => a.renewal.localeCompare(b.renewal))
    .slice(0, 5);

  $("timelineTrack").innerHTML = active
    .filter((item) => daysUntil(item.renewal) >= 0 && daysUntil(item.renewal) <= 30)
    .map((item) => `<span class="timeline-dot ${item.status}" style="left:${Math.min(100, daysUntil(item.renewal) / 30 * 100)}%" title="${escapeHtml(item.name)} · ${formatDate(item.renewal)}"></span>`)
    .join("");

  $("upcomingList").innerHTML = upcoming.length ? upcoming.map((item) => {
    const date = parseDate(item.renewal);
    const month = new Intl.DateTimeFormat("en-GB", { month: "short" }).format(date);
    const reminderDue = daysUntil(item.renewal) <= Number(item.reminder || 0);
    return `
      <article class="upcoming-item">
        <div class="date-badge"><small>${month}</small>${date.getDate()}</div>
        <div>
          <h3>${escapeHtml(item.name)}</h3>
          <p>${relativeRenewal(item)}${reminderDue ? " · reminder window reached" : ""}</p>
        </div>
        <div class="price">${money(item.price)}<small>per ${cycleLabels[item.cycle]}</small></div>
      </article>`;
  }).join("") : `<p style="color:var(--muted);margin:0">No upcoming renewals. Suspiciously peaceful.</p>`;
}

function renderCards() {
  const normalizeText = (value) => String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const query = normalizeText($("searchInput").value.trim());
  const status = $("statusFilter").value;
  const sort = $("sortSelect").value;

  let visible = subscriptions.filter((item) => {
    const haystack = normalizeText(`${item.name} ${item.category} ${item.notes || ""}`);
    return !item.deletedAt && haystack.includes(query) && (status === "all" || item.status === status);
  });

  visible.sort((a, b) => {
    if (sort === "cost-desc") return monthlyCost(b) - monthlyCost(a);
    if (sort === "cost-asc") return monthlyCost(a) - monthlyCost(b);
    if (sort === "name") return a.name.localeCompare(b.name);
    return a.renewal.localeCompare(b.renewal);
  });

  $("emptyState").hidden = true; // welcome panel already handles the empty state
  const totalVisible = subscriptions.filter((item) => !item.deletedAt).length;
  $("resultCount").textContent = totalVisible && visible.length !== totalVisible
    ? `Showing ${visible.length} of ${totalVisible} subscriptions`
    : "";
  $("resultCount").hidden = !totalVisible || visible.length === totalVisible;
  $("clearFiltersBtn").hidden = !(query || status !== "all");
  const maxYearly = Math.max(1, ...visible.map((item) => yearlyCost(item)));
  $("cards").innerHTML = visible.map((item) => {
    const cancelUrl = safeUrl(item.cancelUrl);
    const initial = escapeHtml([...(item.name || "?").trim()][0]?.toUpperCase() || "?");
    return `
      <article class="card ${item.status}">
        ${item.status === "cancelled" ? `<div class="reaped-stamp">REAPED</div>` : ""}
        <div class="card-top">
          <div class="card-title">
            <span class="initial-tile" aria-hidden="true">${initial}</span>
            <div>
              <h3>${escapeHtml(item.name)}</h3>
              <div class="category">${escapeHtml(item.category)}</div>
            </div>
          </div>
          <span class="status ${item.status}">${statusLabels[item.status]}</span>
        </div>
        <div class="card-price">${money(item.price)} <span>/ ${cycleLabels[item.cycle]}</span></div>
        <p>${money(monthlyCost(item))} monthly · ${money(yearlyCost(item))} yearly</p>
        <div class="cost-bar" aria-hidden="true"><span style="width:${Math.max(4, yearlyCost(item) / maxYearly * 100)}%"></span></div>
        ${item.status === "trial" ? `<p class="trial-note">Trial: cancel before ${formatDate(item.renewal)} if you do not want the first charge.</p>` : ""}
        <div class="meta">
          <span>Next renewal: <strong>${formatDate(item.renewal)}</strong></span>
          <span>${relativeRenewal(item)} · remind ${item.reminder} day${Number(item.reminder) === 1 ? "" : "s"} before</span>
          ${item.notes ? `<span>${escapeHtml(item.notes)}</span>` : ""}
        </div>
        <div class="card-actions">
          ${item.status !== "cancelled" ? `<button class="keep" data-action="keep" data-id="${item.id}" type="button">Keep</button>` : ""}
          ${cancelUrl ? `<a href="${escapeHtml(cancelUrl)}" target="_blank" rel="noopener noreferrer">Cancel / account ↗</a>` : ""}
          <button data-action="edit" data-id="${item.id}" type="button">Edit</button>
          ${item.status !== "cancelled"
            ? `<button class="bury secondary-action" data-action="bury" data-id="${item.id}" type="button">Reap it</button>`
            : `<button class="secondary-action" data-action="revive" data-id="${item.id}" type="button">Revive</button>`}
          <button class="delete secondary-action" data-action="delete" data-id="${item.id}" type="button">Delete</button>
        </div>
      </article>`;
  }).join("");

  if (subscriptions.some((item) => !item.deletedAt) && !visible.length) {
    $("cards").innerHTML = `<p style="color:var(--muted)">No subscriptions match those filters.</p>`;
  }
}

function openEditor(item = null, preset = null) {
  $("dialogTitle").textContent = item ? "Edit subscription" : "Add subscription";
  $("fieldId").value = item?.id || "";
  $("fieldName").value = item?.name || preset?.name || "";
  $("fieldPrice").value = item?.price ?? "";
  $("fieldCycle").value = item?.cycle || "monthly";
  $("fieldRenewal").value = item?.renewal || localDateString();
  $("fieldStatus").value = item?.status || (preset?.name === "App trial" ? "trial" : "active");
  const category = item?.category || preset?.category || "Entertainment";
  if (![...$("fieldCategory").options].some((option) => option.value === category)) {
    $("fieldCategory").add(new Option(category, category));
  }
  $("fieldCategory").value = category;
  $("fieldReminder").value = String(item?.reminder ?? 3);
  $("fieldCancelUrl").value = item?.cancelUrl || "";
  $("fieldNotes").value = item?.notes || "";
  dialog.showModal();
  $("fieldName").focus();
}

function toast(message, undo = null) {
  const el = $("toast");
  el.innerHTML = "";
  const text = document.createElement("span");
  text.textContent = message;
  el.append(text);
  if (undo) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Undo";
    button.addEventListener("click", () => {
      undo();
      el.classList.remove("show");
    });
    el.append(button);
  }
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), undo ? 6000 : 2600);
}

$("editorForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = $("fieldId").value || crypto.randomUUID();
  const item = {
    id,
    name: $("fieldName").value.trim(),
    price: Number($("fieldPrice").value),
    cycle: $("fieldCycle").value,
    renewal: $("fieldRenewal").value,
    status: $("fieldStatus").value,
    category: $("fieldCategory").value,
    reminder: Number($("fieldReminder").value),
    cancelUrl: safeUrl($("fieldCancelUrl").value.trim()),
    notes: $("fieldNotes").value.trim(),
    updatedAt: new Date().toISOString()
  };
  const index = subscriptions.findIndex((entry) => entry.id === id);
  const duplicate = subscriptions.some((entry) =>
    entry.id !== id && !entry.deletedAt && entry.status !== "cancelled" &&
    entry.name.trim().toLowerCase() === item.name.toLowerCase()
  );
  if (duplicate && !confirm(`You already have an active subscription called “${item.name}”. Save another one?`)) return;
  if (index >= 0) subscriptions[index] = { ...subscriptions[index], ...item };
  else subscriptions.push(item);
  save();
  render();
  dialog.close();
  toast(index >= 0 ? "Subscription updated." : "Added to the reap list.");
});

$("cards").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const item = subscriptions.find((entry) => entry.id === button.dataset.id);
  if (!item) return;

  if (button.dataset.action === "edit") openEditor(item);
  const previous = { ...item };
  const undo = () => {
    Object.assign(item, previous);
    if (!previous.deletedAt) delete item.deletedAt;
    item.updatedAt = new Date().toISOString();
    save(); render();
    toast("Undone.");
  };
  if (button.dataset.action === "keep") {
    const date = new Date();
    date.setDate(date.getDate() + 30);
    item.checkSnoozedUntil = localDateString(date);
    item.updatedAt = new Date().toISOString();
    save(); render();
    toast(`${item.name} kept. I will ask again next month.`, undo);
  }
  if (button.dataset.action === "bury") {
    item.status = "cancelled"; item.updatedAt = new Date().toISOString();
    save(); render();
    toast(`${item.name} reaped. Estimated saving: ${money(yearlyCost(item))}/year.`, undo);
  }
  if (button.dataset.action === "revive") {
    item.status = "active"; item.updatedAt = new Date().toISOString();
    save(); render();
    toast(`${item.name} is active again.`, undo);
  }
  if (button.dataset.action === "delete") {
    item.deletedAt = new Date().toISOString(); item.updatedAt = item.deletedAt;
    save(); render();
    toast(`${item.name} deleted.`, undo);
  }
});

$("newBtn").addEventListener("click", () => openEditor());
document.querySelectorAll("[data-preset]").forEach((button) => {
  button.addEventListener("click", () => {
    const [name, category] = button.dataset.preset.split("|");
    openEditor(null, { name, category });
    $("fieldPrice").focus();
  });
});
$("emptyNewBtn").addEventListener("click", () => openEditor());
$("closeDialogBtn").addEventListener("click", () => dialog.close());
$("cancelDialogBtn").addEventListener("click", () => dialog.close());
$("searchInput").addEventListener("input", renderCards);
$("statusFilter").addEventListener("change", renderCards);
$("sortSelect").addEventListener("change", renderCards);
$("currencySelect").addEventListener("change", (event) => {
  currency = event.target.value;
  save(); render();
});

$("exportBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ version: 1, currency, subscriptions: subscriptions.filter((item) => !item.deletedAt) }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "sub-reaper-backup.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  localStorage.setItem("sub-reaper-backup-exported", "1");
  renderStarterSteps();
  toast("Backup exported.");
});

$("importFile").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.subscriptions)) throw new Error("Invalid backup");
    const imported = normalizeSubscriptions(data.subscriptions);
    if (!imported.length && data.subscriptions.length) throw new Error("Invalid backup");
    if (subscriptions.some((item) => !item.deletedAt) &&
        !confirm(`Import ${imported.filter((item) => !item.deletedAt).length} subscriptions and replace the current list?`)) return;
    const tombstones = subscriptions.filter((item) => item.deletedAt && !imported.some((entry) => entry.id === item.id));
    subscriptions = [...tombstones, ...imported];
    currency = SUPPORTED_CURRENCIES.includes(data.currency) ? data.currency : currency;
    save(); render();
    toast("Backup imported.");
  } catch {
    toast("That backup file could not be imported.");
  } finally {
    event.target.value = "";
  }
});

$("clearBtn").addEventListener("click", () => {
  if (!confirm("Delete every subscription? If sync is connected, the deletion will sync too.")) return;
  const now = new Date().toISOString();
  subscriptions = subscriptions.map((item) => ({ ...item, deletedAt: now, updatedAt: now }));
  save(); render();
  toast("All local subscription data deleted.");
});



function updateFormSummary() {
  const price = Number($("fieldPrice").value || 0);
  const cycle = $("fieldCycle").value;
  const renewal = $("fieldRenewal").value;
  if ($("fieldPrice").value === "" || !Number.isFinite(price)) {
    $("formSummary").textContent = "Enter a price to see the monthly and yearly cost.";
    return;
  }
  const monthly = price / cycleMonths[cycle];
  $("formSummary").textContent = `${money(monthly)} per month · ${money(monthly * 12)} per year${renewal ? ` · next renewal ${formatDate(renewal)}` : ""}`;
}
["fieldPrice", "fieldCycle", "fieldRenewal"].forEach((id) => {
  $(id).addEventListener("input", updateFormSummary);
  $(id).addEventListener("change", updateFormSummary);
});
document.querySelectorAll("[data-days]").forEach((button) => {
  button.addEventListener("click", () => {
    const date = new Date();
    date.setDate(date.getDate() + Number(button.dataset.days));
    $("fieldRenewal").value = localDateString(date);
    updateFormSummary();
  });
});
const originalOpenEditor = openEditor;
openEditor = function(item = null, preset = null) {
  originalOpenEditor(item, preset);
  updateFormSummary();
};
$("mobileAddBtn").addEventListener("click", () => openEditor());
$("welcomeAddBtn").addEventListener("click", () => openEditor());
$("helpBtn").addEventListener("click", () => setTimeout(openTutorial, 60));
$("closeHelpBtn").addEventListener("click", () => $("helpDialog").close());
$("helpAddBtn").addEventListener("click", () => {
  $("helpDialog").close();
  openEditor();
});
document.addEventListener("keydown", (event) => {
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  const dialogOpen = document.querySelector("dialog[open]");
  if (typing || dialogOpen || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key.toLowerCase() === "n") openEditor();
  if (event.key === "/") {
    event.preventDefault();
    $("searchInput").focus();
  }
});


function addCycle(dateValue, cycle) {
  const date = parseDate(dateValue);
  if (cycle === "weekly") date.setDate(date.getDate() + 7);
  const day = date.getDate();
  if (cycle === "monthly") date.setMonth(date.getMonth() + 1);
  if (cycle === "quarterly") date.setMonth(date.getMonth() + 3);
  if (cycle === "yearly") date.setFullYear(date.getFullYear() + 1);
  if (date.getDate() !== day) date.setDate(0);
  return localDateString(date);
}

function nextFutureRenewal(item) {
  let renewal = item.renewal;
  let guard = 0;
  while (daysUntil(renewal) < 0 && guard < 600) {
    renewal = addCycle(renewal, item.cycle);
    guard += 1;
  }
  return renewal;
}

function renderRenewalReview() {
  const overdue = subscriptions.filter((item) =>
    !item.deletedAt &&
    ["active", "trial"].includes(item.status) &&
    daysUntil(item.renewal) < 0 &&
    (!item.reviewAfter || daysUntil(item.reviewAfter) <= 0)
  );
  $("renewalReview").hidden = !overdue.length;
  $("renewalReviewList").innerHTML = overdue.map((item) => `
    <article class="review-item">
      <div>
        <strong>${escapeHtml(item.name)}</strong>
        <span>${money(item.price)} · was due ${formatDate(item.renewal)}</span>
      </div>
      <div class="review-actions">
        <button class="primary" type="button" data-review="charged" data-id="${item.id}">Yes, charged</button>
        <button class="ghost" type="button" data-review="cancelled" data-id="${item.id}">I cancelled it</button>
        <button class="ghost" type="button" data-review="later" data-id="${item.id}">Not yet</button>
      </div>
    </article>`).join("");
}

$("renewalReviewList").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-review]");
  if (!button) return;
  const item = subscriptions.find((entry) => entry.id === button.dataset.id);
  if (!item) return;
  if (button.dataset.review === "charged") {
    item.renewal = nextFutureRenewal(item);
    if (item.status === "trial") item.status = "active";
    delete item.reviewAfter;
    toast(`${item.name} moved to ${formatDate(item.renewal)}.`);
  }
  if (button.dataset.review === "cancelled") {
    item.status = "cancelled";
    delete item.reviewAfter;
    toast(`${item.name} reaped. Estimated saving: ${money(yearlyCost(item))}/year.`);
  }
  if (button.dataset.review === "later") {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    item.reviewAfter = localDateString(date);
    toast("Okay, I will ask again tomorrow.");
  }
  item.updatedAt = new Date().toISOString();
  save(); render();
});

function icsDate(value) {
  return value.replaceAll("-", "");
}

function escapeIcs(value = "") {
  return String(value).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

$("calendarBtn").addEventListener("click", () => {
  const items = subscriptions.filter((item) => !item.deletedAt && ["active", "trial"].includes(item.status));
  if (!items.length) return toast("Add an active subscription first.");
  const rules = { weekly: "FREQ=WEEKLY", monthly: "FREQ=MONTHLY", quarterly: "FREQ=MONTHLY;INTERVAL=3", yearly: "FREQ=YEARLY" };
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const events = items.map((item) => [
    "BEGIN:VEVENT",
    `UID:${item.id}@sub-reaper`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${icsDate(item.renewal)}`,
    ...(item.status === "trial" ? [] : [`RRULE:${rules[item.cycle]}`]),
    `SUMMARY:${escapeIcs(item.name)} ${item.status === "trial" ? "trial ends" : "renews"} (${escapeIcs(money(item.price))})`,
    `DESCRIPTION:${escapeIcs(`Sub Reaper renewal. ${money(yearlyCost(item))} per year.${safeUrl(item.cancelUrl) ? ` Cancellation/account: ${safeUrl(item.cancelUrl)}` : ""}`)}`,
    "BEGIN:VALARM",
    `TRIGGER:-P${Number(item.reminder || 0)}D`,
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcs(item.name)} renews soon`,
    "END:VALARM",
    "END:VEVENT"
  ].join("\r\n"));
  const calendar = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Sub Reaper//Renewals//EN", ...events, "END:VCALENDAR"].join("\r\n");
  const blob = new Blob([calendar], { type: "text/calendar;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "sub-reaper-renewals.ics";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  toast("Calendar file downloaded. Open it to add the renewal alerts.");
});

function renderMonthlyCheck() {
  const items = subscriptions
    .filter((item) => !item.deletedAt && ["active", "trial"].includes(item.status) && daysUntil(item.renewal) >= 0 && daysUntil(item.renewal) <= 30)
    .filter((item) => !item.checkSnoozedUntil || daysUntil(item.checkSnoozedUntil) <= 0)
    .sort((a, b) => a.renewal.localeCompare(b.renewal));
  $("monthlyCheckList").innerHTML = items.length ? items.map((item) => {
    const cancelUrl = safeUrl(item.cancelUrl);
    return `
      <article class="review-item">
        <div>
          <strong>${escapeHtml(item.name)}</strong>
          <span>${relativeRenewal(item)} · ${money(item.price)} · ${money(yearlyCost(item))}/year</span>
        </div>
        <div class="review-actions">
          <button class="primary" type="button" data-check="keep" data-id="${item.id}">Keep</button>
          ${cancelUrl ? `<a class="ghost check-link" href="${escapeHtml(cancelUrl)}" target="_blank" rel="noopener noreferrer">Open cancellation</a>` : ""}
          <button class="ghost" type="button" data-check="reap" data-id="${item.id}">I cancelled it</button>
          <button class="ghost" type="button" data-check="later" data-id="${item.id}">Remind me later</button>
        </div>
      </article>`;
  }).join("") : `<p class="sync-copy">Nothing needs a decision in the next 30 days.</p>`;
}

$("monthlyCheckBtn").addEventListener("click", () => {
  renderMonthlyCheck();
  $("monthlyCheckDialog").showModal();
});
$("closeMonthlyCheckBtn").addEventListener("click", () => $("monthlyCheckDialog").close());
$("monthlyCheckList").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-check]");
  if (!button) return;
  const item = subscriptions.find((entry) => entry.id === button.dataset.id);
  if (!item) return;
  if (button.dataset.check === "keep") {
    const date = new Date();
    date.setDate(date.getDate() + 30);
    item.checkSnoozedUntil = localDateString(date);
    toast(`${item.name} kept. I will ask again next month.`);
  }
  if (button.dataset.check === "reap") {
    item.status = "cancelled";
    toast(`${item.name} reaped. Estimated saving: ${money(yearlyCost(item))}/year.`);
  }
  if (button.dataset.check === "later") {
    const date = new Date();
    date.setDate(date.getDate() + 7);
    item.checkSnoozedUntil = localDateString(date);
    toast("Okay, I will ask again in a week.");
  }
  item.updatedAt = new Date().toISOString();
  save(); render(); renderMonthlyCheck();
});

// Anonymous encrypted sync
const syncDialog = $("syncDialog");
let syncCode = localStorage.getItem(SYNC_CODE_KEY) || "";
let syncTimer = null;

function normalizeSyncCode(value) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function formatSyncCode(value) {
  const clean = normalizeSyncCode(value);
  return clean.match(/.{1,4}/g)?.join("-") || "";
}

function generateSyncCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let raw = "";
  for (const byte of bytes) raw += alphabet[byte % alphabet.length];
  return formatSyncCode(raw);
}

function bytesToBase64(bytes) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function syncIdentity(code) {
  const clean = normalizeSyncCode(code);
  return {
    vaultId: (await sha256Hex(`subscription-graveyard:vault:${clean}`)).slice(0, 32),
    authToken: await sha256Hex(`subscription-graveyard:auth:${clean}`)
  };
}

async function deriveSyncKey(code, vaultId) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(normalizeSyncCode(code)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: new TextEncoder().encode(`subscription-graveyard:${vaultId}`),
      iterations: 310000,
      hash: "SHA-256"
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptVault(code) {
  const { vaultId } = await syncIdentity(code);
  const key = await deriveSyncKey(code, vaultId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify({ version: 1, currency, subscriptions }));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return {
    vaultId,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    updatedAt: new Date().toISOString()
  };
}

async function decryptVault(code, vault) {
  const { vaultId } = await syncIdentity(code);
  const key = await deriveSyncKey(code, vaultId);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(vault.iv) },
    key,
    base64ToBytes(vault.ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

function mergeSubscriptions(remote = []) {
  const byId = new Map(subscriptions.map((item) => [item.id, item]));
  for (const item of normalizeSubscriptions(remote)) {
    const local = byId.get(item.id);
    if (!local || String(item.updatedAt || "") > String(local.updatedAt || "")) byId.set(item.id, item);
  }
  subscriptions = [...byId.values()];
}

async function readRemoteVault(code) {
  const { vaultId, authToken } = await syncIdentity(code);
  if (!SYNC_API_BASE) {
    const preview = JSON.parse(localStorage.getItem(PREVIEW_VAULT_KEY) || "null");
    return preview?.vaultId === vaultId ? preview : null;
  }
  const response = await fetch(`${SYNC_API_BASE}/vaults/${vaultId}`, {
    headers: { Authorization: `Bearer ${authToken}` }
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Could not read the sync vault.");
  return response.json();
}

async function writeRemoteVault(code, vault, expectedVersion = 0) {
  const { vaultId, authToken } = await syncIdentity(code);
  if (!SYNC_API_BASE) {
    localStorage.setItem(PREVIEW_VAULT_KEY, JSON.stringify(vault));
    return;
  }
  const response = await fetch(`${SYNC_API_BASE}/vaults/${vaultId}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${authToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ ...vault, expectedVersion })
  });
  if (response.status === 409) throw new Error("Sync conflict. Try again.");
  if (!response.ok) throw new Error("Could not save the sync vault.");
}

let syncInFlight = null;
async function syncNow(code = syncCode, retry = true) {
  if (!code) return;
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
  const remote = await readRemoteVault(code);
  if (remote) {
    const data = await decryptVault(code, remote);
    mergeSubscriptions(data.subscriptions || []);
    currency = SUPPORTED_CURRENCIES.includes(data.currency) ? data.currency : currency;
  }
  const encrypted = await encryptVault(code);
  await writeRemoteVault(code, encrypted, remote?.version || 0);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(subscriptions));
  localStorage.setItem(CURRENCY_KEY, currency);
  render();
  })();
  try {
    await syncInFlight;
  } catch (error) {
    syncInFlight = null;
    if (retry && String(error?.message || "").includes("conflict")) return syncNow(code, false);
    throw error;
  }
  syncInFlight = null;
}

function setSyncState(text) {
  const el = $("saveState");
  if (el) el.textContent = text;
}

function scheduleSync() {
  if (!syncCode || !SYNC_API_BASE) {
    setSyncState("Local only");
    return;
  }
  setSyncState("Syncing…");
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncNow()
      .then(() => setSyncState("Synced"))
      .catch(() => {
        setSyncState("Sync failed");
        toast("Sync failed. Your local data is still safe.");
      });
  }, 800);
}

function updateSyncUi(message) {
  $("syncCode").value = syncCode ? formatSyncCode(syncCode) : $("syncCode").value;
  $("syncStatus").textContent = message || (syncCode
    ? "Anonymous sync is connected on this device."
    : "Sync is off on this device.");
  $("syncBackendNote").textContent = SYNC_API_BASE
    ? "Data is encrypted on this device before it is sent to the sync service."
    : "Preview mode: encryption works locally, but the online sync service has not been connected yet, so two real devices will not sync until that small backend is deployed.";
}

$("syncBtn").addEventListener("click", () => {
  updateSyncUi();
  syncDialog.showModal();
});
$("closeSyncBtn").addEventListener("click", () => syncDialog.close());
$("generateSyncBtn").addEventListener("click", () => {
  if (syncCode && !confirm("Generate a different code? This device will stay connected to the old code until you connect the new one.")) return;
  $("syncCode").value = generateSyncCode();
  updateSyncUi("New code generated. Save it somewhere safe, then connect this device.");
});
$("copySyncBtn").addEventListener("click", async () => {
  const code = formatSyncCode($("syncCode").value);
  if (!code) return toast("Generate or paste a sync code first.");
  try {
    await navigator.clipboard.writeText(code);
    toast("Sync code copied.");
  } catch {
    $("syncCode").select();
    toast("Copy was blocked. The code is selected, so you can copy it manually.");
  }
});
$("connectSyncBtn").addEventListener("click", async () => {
  const code = formatSyncCode($("syncCode").value);
  if (normalizeSyncCode(code).length < 24) return toast("That sync code is too short.");
  try {
    updateSyncUi("Encrypting and syncing…");
    setSyncState("Syncing…");
    await syncNow(code);
    syncCode = code;
    setSyncState("Synced");
    localStorage.setItem(SYNC_CODE_KEY, syncCode);
    updateSyncUi(SYNC_API_BASE
      ? "Connected. This device is synced."
      : "Connected in preview mode. The encrypted vault is stored only in this browser until the sync backend is deployed.");
    toast("Anonymous sync connected.");
  } catch {
    setSyncState(syncCode ? "Sync failed" : "Local only");
    updateSyncUi("Could not sync. Check the code and try again.");
    toast("Sync failed. Your local data was not deleted.");
  }
});
$("disconnectSyncBtn").addEventListener("click", () => {
  syncCode = "";
  setSyncState("Local only");
  localStorage.removeItem(SYNC_CODE_KEY);
  $("syncCode").value = "";
  updateSyncUi("Disconnected. Local subscriptions remain on this device.");
  toast("Sync disconnected on this device.");
});

setSyncState(syncCode ? "Synced" : "Local only");
render();

// Comfort details: menus and dialogs behave the way people expect.
document.querySelectorAll(".more-menu").forEach((menu) => {
  menu.addEventListener("click", (event) => {
    if (event.target.closest("button")) menu.removeAttribute("open");
    if (event.target.closest("label")) setTimeout(() => menu.removeAttribute("open"), 0);
  });
});
document.addEventListener("click", (event) => {
  document.querySelectorAll(".more-menu[open]").forEach((menu) => {
    if (!menu.contains(event.target)) menu.removeAttribute("open");
  });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    document.querySelectorAll(".more-menu[open]").forEach((menu) => menu.removeAttribute("open"));
  }
});
document.querySelectorAll("dialog").forEach((item) => {
  item.addEventListener("click", (event) => {
    const rect = item.getBoundingClientRect();
    const outside = event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) item.close();
  });
});
$("clearFiltersBtn").addEventListener("click", () => {
  $("searchInput").value = "";
  $("statusFilter").value = "all";
  renderCards();
  $("searchInput").focus();
});

// Mini tutorial
let tutorialStep = 0;
function renderTutorial() {
  const steps = document.querySelectorAll(".help-steps li");
  steps.forEach((step, index) => { step.hidden = index !== tutorialStep; });
  $("tutorialStepLabel").textContent = `Step ${tutorialStep + 1} of ${steps.length}`;
  $("tutorialBackBtn").hidden = tutorialStep === 0;
  $("tutorialNextBtn").hidden = tutorialStep === steps.length - 1;
  $("helpAddBtn").hidden = tutorialStep !== steps.length - 1;
}
function openTutorial() {
  tutorialStep = 0;
  renderTutorial();
  $("helpDialog").showModal();
}
$("ticketWhen").addEventListener("click", () => {
  if (!subscriptions.some((item) => !item.deletedAt && ["active", "trial"].includes(item.status))) openTutorial();
});

// One-button light/dark theme
function renderThemeButton() {
  const dark = document.documentElement.dataset.theme === "dark";
  $("themeBtn").textContent = dark ? "☀ Light" : "☾ Dark";
  $("themeBtn").setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  $("themeBtn").setAttribute("aria-pressed", String(dark));
}
$("themeBtn").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("sub-reaper-theme", next);
  renderThemeButton();
});
renderThemeButton();

// Optional installable app (PWA). The website works immediately without installing.
let deferredInstallPrompt = null;
const isStandaloneApp = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
function renderInstallButton() {
  $("installBtn").hidden = isStandaloneApp();
  $("installBtn").textContent = deferredInstallPrompt ? "Install app" : "Install app (how)";
}
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  renderInstallButton();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  renderInstallButton();
  toast("Sub Reaper installed. Your list and sync code stay the same.");
});
$("installBtn").addEventListener("click", async () => {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    renderInstallButton();
    return;
  }
  $("installDialog").showModal();
});
renderInstallButton();
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("service-worker.js").catch(() => {}));
}


// Import backup must open the file picker after the More menu closes (Android)
const importBtn = document.getElementById("importBtn");
if (importBtn) importBtn.addEventListener("click", () => $("importFile").click());


// tutorial delegation fallback (phone WebViews)
document.addEventListener("click", (event) => {
  if (event.target.closest("#tutorialNextBtn")) {
    tutorialStep = Math.min(tutorialStep + 1, document.querySelectorAll(".help-steps li").length - 1);
    renderTutorial();
  }
  if (event.target.closest("#tutorialBackBtn")) {
    tutorialStep = Math.max(tutorialStep - 1, 0);
    renderTutorial();
  }
});


// Fixed info screens with X close
$("closeInstallBtn").addEventListener("click", () => $("installDialog").close());
$("closeImportBtn").addEventListener("click", () => $("importDialog").close());
$("importBtn").addEventListener("click", () => setTimeout(() => $("importDialog").showModal(), 60));
$("importTextBtn").addEventListener("click", () => {
  try {
    const data = JSON.parse($("importText").value);
    if (!Array.isArray(data.subscriptions)) throw new Error("Invalid backup");
    const imported = normalizeSubscriptions(data.subscriptions);
    if (!imported.length && data.subscriptions.length) throw new Error("Invalid backup");
    if (subscriptions.some((item) => !item.deletedAt) &&
        !confirm(`Import ${imported.filter((item) => !item.deletedAt).length} subscriptions and replace the current list?`)) return;
    const tombstones = subscriptions.filter((item) => item.deletedAt && !imported.some((entry) => entry.id === item.id));
    subscriptions = [...tombstones, ...imported];
    currency = SUPPORTED_CURRENCIES.includes(data.currency) ? data.currency : currency;
    save(); render();
    $("importDialog").close();
    toast("Backup imported.");
  } catch {
    toast("That backup could not be imported. Check the pasted contents.");
  }
});

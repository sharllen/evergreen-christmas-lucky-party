import {
  db,
  auth,
  doc,
  collection,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "./firebase-init.js";
import {
  createDefaultClinicData,
  ensureDemoClinicExists,
  getTaipeiDateString,
  formatTaipeiDateTime,
  getEventScheduleStatus,
  redeemClaim
} from "./lottery-engine.js";

// 測試階段快速管理密碼（正式上線請搭配 Firebase Auth + firestore.rules）
const QUICK_PASSCODE = "2026";
const SESSION_KEY = "evergreen_admin_quick_ok";

// DOM
const loginSection = document.getElementById("login-section");
const dashboardSection = document.getElementById("dashboard-section");
const passcodeLoginForm = document.getElementById("passcode-login-form");
const quickPasscodeInput = document.getElementById("quick-passcode");
const firebaseLoginForm = document.getElementById("firebase-login-form");
const adminEmailInput = document.getElementById("admin-email");
const adminPasswordInput = document.getElementById("admin-password");
const loginError = document.getElementById("login-error");
const adminUserLabel = document.getElementById("admin-user-label");

const clinicSelect = document.getElementById("clinic-select");
const clinicStatusBadge = document.getElementById("clinic-status-badge");
const btnPreviewGame = document.getElementById("btn-preview-game");
const btnOpenQr = document.getElementById("btn-open-qr");
const btnOpenAddClinic = document.getElementById("btn-open-add-clinic");
const btnLogout = document.getElementById("btn-logout");

const kpiRemaining = document.getElementById("kpi-remaining");
const kpiTotalDraws = document.getElementById("kpi-total-draws");
const kpiUnclaimed = document.getElementById("kpi-unclaimed");
const kpiRedeemed = document.getElementById("kpi-redeemed");

const btnTogglePause = document.getElementById("btn-toggle-pause");
const btnToggleTest = document.getElementById("btn-toggle-test");
const btnResetStock = document.getElementById("btn-reset-stock");
const deviceModeSelect = document.getElementById("device-mode-select");
const staffPinSetting = document.getElementById("staff-pin-setting");
const btnSavePin = document.getElementById("btn-save-pin");
const eventStartInput = document.getElementById("event-start-input");
const eventEndInput = document.getElementById("event-end-input");
const btnSaveSchedule = document.getElementById("btn-save-schedule");
const btnPresetXmas = document.getElementById("btn-preset-xmas");
const btnClearSchedule = document.getElementById("btn-clear-schedule");
const prizeAdminGrid = document.getElementById("prize-admin-grid");

const claimsTbody = document.getElementById("claims-tbody");
const claimSearch = document.getElementById("claim-search");
const filterButtons = Array.from(document.querySelectorAll(".filter-btn"));

const addClinicDialog = document.getElementById("add-clinic-dialog");
const addClinicForm = document.getElementById("add-clinic-form");
const newClinicNameInput = document.getElementById("new-clinic-name");
const newClinicIdInput = document.getElementById("new-clinic-id");
const btnCancelAddClinic = document.getElementById("btn-cancel-add-clinic");

const qrDialog = document.getElementById("qr-dialog");
const qrClinicName = document.getElementById("qr-clinic-name");
const qrImage = document.getElementById("qr-image");
const qrUrlInput = document.getElementById("qr-url-input");
const btnCopyUrl = document.getElementById("btn-copy-url");
const btnDownloadQr = document.getElementById("btn-download-qr");
const btnCloseQr = document.getElementById("btn-close-qr");
const toastEl = document.getElementById("toast");

let selectedClinicId = "";
let currentClinicData = null;
let allClaims = [];
let currentFilter = "all";
let unsubClinic = null;
let unsubClaims = null;

// --- 現代 <dialog> closedby="any" 降級支援 ---
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
  }
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
}

function getClinicGameUrl(clinicId) {
  const base = new URL("../", window.location.href).href;
  return `${base}?clinic=${encodeURIComponent(clinicId)}`;
}

// --- 登入控制 ---
function enterDashboard(label) {
  loginSection.hidden = true;
  dashboardSection.hidden = false;
  adminUserLabel.textContent = label;
  loadClinicList();
}

passcodeLoginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  loginError.textContent = "";
  if (quickPasscodeInput.value.trim() === QUICK_PASSCODE) {
    sessionStorage.setItem(SESSION_KEY, "1");
    enterDashboard("快速管理模式（測試階段）｜即時雲端同步中");
  } else {
    loginError.textContent = "管理密碼錯誤，請再試一次。";
  }
});

firebaseLoginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";
  try {
    const cred = await signInWithEmailAndPassword(
      auth,
      adminEmailInput.value.trim(),
      adminPasswordInput.value
    );
    enterDashboard(`正式管理員：${cred.user.email}`);
  } catch (err) {
    console.error(err);
    loginError.textContent = "管理員帳號或密碼錯誤，或尚未在 Firebase 開啟 Email/密碼登入。";
  }
});

btnLogout.addEventListener("click", async () => {
  sessionStorage.removeItem(SESSION_KEY);
  try { await signOut(auth); } catch {}
  if (unsubClinic) unsubClinic();
  if (unsubClaims) unsubClaims();
  dashboardSection.hidden = true;
  loginSection.hidden = false;
  quickPasscodeInput.value = "";
});

onAuthStateChanged(auth, (user) => {
  if (user) {
    enterDashboard(`正式管理員：${user.email}`);
  } else if (sessionStorage.getItem(SESSION_KEY) === "1") {
    enterDashboard("快速管理模式（測試階段）｜即時雲端同步中");
  }
});

// --- 載入分院清單 ---
async function loadClinicList(preferId = "") {
  try {
    await ensureDemoClinicExists("evergreen-demo");
    const snap = await getDocs(collection(db, "clinics"));
    const clinics = [];
    snap.forEach((d) => clinics.push({ id: d.id, ...d.data() }));
    clinics.sort((a, b) => (a.clinicName || a.id).localeCompare(b.clinicName || b.id, "zh-Hant"));

    clinicSelect.innerHTML = "";
    for (const c of clinics) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = `${c.clinicName || c.id}（${c.id}）`;
      clinicSelect.appendChild(opt);
    }

    const targetId = preferId || selectedClinicId || (clinics[0] && clinics[0].id) || "evergreen-demo";
    clinicSelect.value = targetId;
    selectClinic(targetId);
  } catch (err) {
    console.error(err);
    showToast("讀取分院清單失敗，請確認 Firestore 權限設定");
  }
}

clinicSelect.addEventListener("change", () => {
  selectClinic(clinicSelect.value);
});

// --- 監聽單一分院即時資料與核銷名單 ---
function selectClinic(clinicId) {
  selectedClinicId = clinicId;
  btnPreviewGame.href = getClinicGameUrl(clinicId);

  if (unsubClinic) unsubClinic();
  if (unsubClaims) unsubClaims();

  unsubClinic = onSnapshot(doc(db, "clinics", clinicId), (snap) => {
    if (!snap.exists()) return;
    currentClinicData = snap.data();
    renderClinicPanel(currentClinicData);
  });

  const claimsQ = query(
    collection(db, "clinics", clinicId, "claims"),
    orderBy("drawnAt", "desc"),
    limit(200)
  );
  unsubClaims = onSnapshot(claimsQ, (snap) => {
    allClaims = [];
    snap.forEach((d) => allClaims.push({ id: d.id, ...d.data() }));
    renderClaimStatsAndTable();
  });
}

function renderClinicPanel(clinic) {
  const prizes = ["p1", "p2", "p3", "p4"]
    .map((k) => clinic.prizes && clinic.prizes[k])
    .filter(Boolean);

  const totalRemaining = prizes.reduce((s, p) => s + (Number(p.remaining) || 0), 0);
  const totalQuota = prizes.reduce((s, p) => s + (Number(p.total) || 0), 0);

  kpiRemaining.textContent = `${totalRemaining} / ${totalQuota}`;
  kpiTotalDraws.textContent = String(clinic.totalDraws || 0);

  const scheduleStatus = getEventScheduleStatus(clinic);
  if (clinic.isPaused) {
    clinicStatusBadge.textContent = "⏸️ 活動暫停中";
    clinicStatusBadge.className = "badge badge-paused";
    btnTogglePause.textContent = "▶️ 恢復活動進行";
    btnTogglePause.className = "btn btn-green btn-sm";
  } else if (clinic.testMode) {
    clinicStatusBadge.textContent = "🧪 測試模式中";
    clinicStatusBadge.className = "badge badge-test";
    btnTogglePause.textContent = "⏸️ 一鍵暫停活動";
    btnTogglePause.className = "btn btn-primary btn-sm";
  } else if (scheduleStatus === "not_started") {
    clinicStatusBadge.textContent = "⏳ 尚未到開抽時間";
    clinicStatusBadge.className = "badge badge-unclaimed";
    btnTogglePause.textContent = "⏸️ 一鍵暫停活動";
    btnTogglePause.className = "btn btn-primary btn-sm";
  } else if (scheduleStatus === "ended") {
    clinicStatusBadge.textContent = "🏁 活動時間已結束";
    clinicStatusBadge.className = "badge badge-paused";
    btnTogglePause.textContent = "⏸️ 一鍵暫停活動";
    btnTogglePause.className = "btn btn-primary btn-sm";
  } else {
    clinicStatusBadge.textContent = "🟢 活動進行中";
    clinicStatusBadge.className = "badge badge-active";
    btnTogglePause.textContent = "⏸️ 一鍵暫停活動";
    btnTogglePause.className = "btn btn-primary btn-sm";
  }

  btnToggleTest.textContent = clinic.testMode ? "🧪 目前：已開啟（點此關閉）" : "🧪 目前：關閉（點此開啟測試）";
  btnToggleTest.className = clinic.testMode ? "btn btn-gold btn-sm" : "btn btn-ghost btn-sm";

  deviceModeSelect.value = clinic.deviceMode || "mobile";
  if (document.activeElement !== staffPinSetting) {
    staffPinSetting.value = clinic.staffPin || "0808";
  }
  if (document.activeElement !== eventStartInput) {
    eventStartInput.value = clinic.eventStartAt || "";
  }
  if (document.activeElement !== eventEndInput) {
    eventEndInput.value = clinic.eventEndAt || "";
  }

  // 渲染 4 個獎項卡片
  const todayStr = getTaipeiDateString();
  prizeAdminGrid.innerHTML = "";
  for (const p of prizes) {
    const drawnToday = Number((p.dailyDrawn && p.dailyDrawn[todayStr]) || 0);
    const card = document.createElement("div");
    card.className = "prize-admin-card";
    card.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem;">
        <h3>${p.name}</h3>
        <span class="badge ${p.remaining > 0 ? "badge-active" : "badge-paused"}">剩 ${p.remaining} / ${p.total}</span>
      </div>
      <div class="prize-admin-meta">${p.giftName}</div>
      <div class="prize-admin-meta">
        開放期間：${p.startDate || "不限"} ～ ${p.endDate || "不限"}<br>
        每日上限：${p.dailyLimit > 0 ? `${p.dailyLimit} 份（今日已出 ${drawnToday} 份）` : `均勻配比（今日已出 ${drawnToday} 份）`}
      </div>
      <div class="stock-row">
        <label style="font-size:0.82rem; font-weight:700;">剩餘：</label>
        <button type="button" class="btn btn-ghost btn-sm js-dec" data-pid="${p.id}">−1</button>
        <input type="number" min="0" class="stock-input js-rem" data-pid="${p.id}" value="${p.remaining}">
        <button type="button" class="btn btn-ghost btn-sm js-inc" data-pid="${p.id}">＋1</button>
      </div>
      <div class="stock-row">
        <label style="font-size:0.82rem; font-weight:700;">機率權重：</label>
        <input type="number" min="1" max="100" class="stock-input js-weight" data-pid="${p.id}" value="${p.weight}">
        <button type="button" class="btn btn-green btn-sm js-save-prize" data-pid="${p.id}">儲存</button>
      </div>
    `;
    prizeAdminGrid.appendChild(card);
  }
}

// 代理獎項卡片的加減與儲存按鈕
prizeAdminGrid.addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn || !selectedClinicId || !currentClinicData) return;
  const pid = btn.dataset.pid;
  if (!pid) return;

  const remInput = prizeAdminGrid.querySelector(`.js-rem[data-pid="${pid}"]`);
  const weightInput = prizeAdminGrid.querySelector(`.js-weight[data-pid="${pid}"]`);

  if (btn.classList.contains("js-dec")) {
    remInput.value = Math.max(0, Number(remInput.value) - 1);
  } else if (btn.classList.contains("js-inc")) {
    remInput.value = Number(remInput.value) + 1;
  } else if (btn.classList.contains("js-save-prize")) {
    const newRem = Math.max(0, Math.floor(Number(remInput.value) || 0));
    const newWeight = Math.max(1, Math.floor(Number(weightInput.value) || 1));
    await updateDoc(doc(db, "clinics", selectedClinicId), {
      [`prizes.${pid}.remaining`]: newRem,
      [`prizes.${pid}.weight`]: newWeight,
      updatedAt: serverTimestamp()
    });
    showToast("已更新獎項庫存與權重！");
  }
});

// --- 活動開關控制 ---
btnTogglePause.addEventListener("click", async () => {
  if (!selectedClinicId || !currentClinicData) return;
  const next = !currentClinicData.isPaused;
  await updateDoc(doc(db, "clinics", selectedClinicId), {
    isPaused: next,
    updatedAt: serverTimestamp()
  });
  showToast(next ? "已暫停本分院活動" : "已恢復本分院活動");
});

btnToggleTest.addEventListener("click", async () => {
  if (!selectedClinicId || !currentClinicData) return;
  const next = !currentClinicData.testMode;
  await updateDoc(doc(db, "clinics", selectedClinicId), {
    testMode: next,
    updatedAt: serverTimestamp()
  });
  showToast(next ? "已開啟測試模式（忽略日期與每日上限）" : "已關閉測試模式（恢復正式活動規則）");
});

deviceModeSelect.addEventListener("change", async () => {
  if (!selectedClinicId) return;
  await updateDoc(doc(db, "clinics", selectedClinicId), {
    deviceMode: deviceModeSelect.value,
    updatedAt: serverTimestamp()
  });
  showToast("已切換抽獎裝置模式");
});

btnSavePin.addEventListener("click", async () => {
  const pin = staffPinSetting.value.trim();
  if (!/^\d{4,8}$/.test(pin)) {
    showToast("暗碼請輸入 4 到 8 位數字");
    return;
  }
  await updateDoc(doc(db, "clinics", selectedClinicId), {
    staffPin: pin,
    updatedAt: serverTimestamp()
  });
  showToast("已更新本分院核銷暗碼");
});

async function saveSchedule(startAt, endAt) {
  if (!selectedClinicId) return;
  if (startAt && endAt && startAt >= endAt) {
    showToast("結束時間必須晚於開始時間！");
    return;
  }
  let periodText = "2026/12/21 – 12/31";
  if (startAt && endAt) {
    const s = startAt.replace(/-/g, "/").replace("T", " ");
    const e = endAt.replace(/-/g, "/").replace("T", " ");
    periodText = `${s} – ${e}`;
  } else if (startAt) {
    periodText = `${startAt.replace(/-/g, "/").replace("T", " ")} 起`;
  } else if (endAt) {
    periodText = `至 ${endAt.replace(/-/g, "/").replace("T", " ")} 止`;
  }
  await updateDoc(doc(db, "clinics", selectedClinicId), {
    eventStartAt: startAt,
    eventEndAt: endAt,
    eventPeriodText: periodText,
    updatedAt: serverTimestamp()
  });
  showToast(startAt || endAt ? "已儲存抽獎日期與時間設定！" : "已清除時間限制（隨時開放）");
}

btnSaveSchedule.addEventListener("click", () => {
  saveSchedule(eventStartInput.value.trim(), eventEndInput.value.trim());
});

btnPresetXmas.addEventListener("click", () => {
  eventStartInput.value = "2026-12-21T09:00";
  eventEndInput.value = "2026-12-31T21:00";
  saveSchedule(eventStartInput.value, eventEndInput.value);
});

btnClearSchedule.addEventListener("click", () => {
  eventStartInput.value = "";
  eventEndInput.value = "";
  saveSchedule("", "");
});

btnResetStock.addEventListener("click", async () => {
  if (!selectedClinicId || !currentClinicData) return;
  const ok = confirm(
    `確定要將「${currentClinicData.clinicName}」的庫存重置回預設 66 份（3 / 8 / 20 / 35），並「一併清空所有中獎與核銷測試紀錄」嗎？`
  );
  if (!ok) return;

  btnResetStock.disabled = true;
  const origText = btnResetStock.textContent;
  btnResetStock.textContent = "重置清空中...";

  try {
    // 1. 清空本分院所有中獎與核銷紀錄（claims 子集合）
    const claimsSnap = await getDocs(collection(db, "clinics", selectedClinicId, "claims"));
    const deletions = [];
    claimsSnap.forEach((d) => {
      deletions.push(deleteDoc(doc(db, "clinics", selectedClinicId, "claims", d.id)));
    });
    if (deletions.length > 0) {
      await Promise.all(deletions);
    }
    allClaims = [];
    renderClaimStatsAndTable();

    // 2. 重置庫存回 66 份並歸零累計抽獎次數
    const fresh = createDefaultClinicData(selectedClinicId, currentClinicData.clinicName);
    await updateDoc(doc(db, "clinics", selectedClinicId), {
      prizes: fresh.prizes,
      lastPrizeId: "",
      totalDraws: 0,
      updatedAt: serverTimestamp()
    });
    showToast(`已重置庫存為 66 份，並清空 ${deletions.length} 筆中獎與核銷紀錄！`);
  } catch (err) {
    console.error(err);
    alert(`清空紀錄失敗（${err.code || err.message}）。如果您已發布正式版安全規則，請改用「正式管理員 Email/密碼」登入後台再執行清空。`);
  } finally {
    btnResetStock.disabled = false;
    btnResetStock.textContent = origText;
  }
});

// --- 中獎與核銷表格 ---
function renderClaimStatsAndTable() {
  const unclaimedCount = allClaims.filter((c) => c.status !== "redeemed").length;
  const redeemedCount = allClaims.filter((c) => c.status === "redeemed").length;
  kpiUnclaimed.textContent = String(unclaimedCount);
  kpiRedeemed.textContent = String(redeemedCount);

  const keyword = claimSearch.value.trim().toLowerCase();
  const filtered = allClaims.filter((c) => {
    if (currentFilter === "unclaimed" && c.status === "redeemed") return false;
    if (currentFilter === "redeemed" && c.status !== "redeemed") return false;
    if (keyword) {
      const hay = `${c.claimId || ""} ${c.prizeName || ""} ${c.giftName || ""}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    claimsTbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--ink-muted);">目前沒有符合條件的抽獎紀錄</td></tr>`;
    return;
  }

  claimsTbody.innerHTML = "";
  for (const c of filtered) {
    const isRedeemed = c.status === "redeemed";
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <th scope="row">${c.claimId || c.id}</th>
      <td><strong>${c.prizeName || ""}</strong><br><span style="font-size:0.78rem; color:var(--ink-muted);">${c.giftName || ""}</span></td>
      <td><span class="badge ${isRedeemed ? "badge-redeemed" : "badge-unclaimed"}">${isRedeemed ? "已核銷" : "未領取"}</span></td>
      <td>${formatTaipeiDateTime(c.drawnAt)}</td>
      <td>${isRedeemed ? formatTaipeiDateTime(c.redeemedAt) : "—"}</td>
      <td>
        ${isRedeemed
          ? '<span style="font-size:0.8rem; color:var(--ink-muted);">已完成</span>'
          : `<button type="button" class="btn btn-green btn-sm js-admin-redeem" data-cid="${c.claimId || c.id}">立即核銷</button>`
        }
      </td>
    `;
    claimsTbody.appendChild(tr);
  }
}

claimsTbody.addEventListener("click", async (e) => {
  const btn = e.target.closest(".js-admin-redeem");
  if (!btn || !selectedClinicId) return;
  const cid = btn.dataset.cid;
  if (!confirm(`確定要將領獎編號「${cid}」標記為已核銷嗎？`)) return;

  btn.disabled = true;
  try {
    await redeemClaim(selectedClinicId, cid, "", true);
    showToast(`已核銷 ${cid}`);
  } catch (err) {
    console.error(err);
    showToast("核銷失敗，可能已經被核銷過了");
  }
});

claimSearch.addEventListener("input", renderClaimStatsAndTable);

filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    currentFilter = btn.dataset.filter;
    filterButtons.forEach((b) => {
      b.className = b === btn ? "btn btn-sm btn-green filter-btn" : "btn btn-sm btn-ghost filter-btn";
    });
    renderClaimStatsAndTable();
  });
});

// --- 新增分院 Dialog ---
btnOpenAddClinic.addEventListener("click", () => {
  addClinicForm.reset();
  addClinicDialog.showModal();
});
btnCancelAddClinic.addEventListener("click", () => addClinicDialog.close());

addClinicForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = newClinicNameInput.value.trim();
  const id = newClinicIdInput.value.trim().toLowerCase();
  if (!name || !/^[a-z0-9-]+$/.test(id)) {
    showToast("分院代碼僅能使用英文小寫、數字與連字號");
    return;
  }
  await setDoc(doc(db, "clinics", id), createDefaultClinicData(id, name));
  addClinicDialog.close();
  showToast(`已建立分院「${name}」！`);
  await loadClinicList(id);
});

// --- QR Code Dialog ---
btnOpenQr.addEventListener("click", () => {
  if (!selectedClinicId) return;
  const url = getClinicGameUrl(selectedClinicId);
  const qrApi = `https://api.qrserver.com/v1/create-qr-code/?size=480x480&margin=12&data=${encodeURIComponent(url)}`;
  qrClinicName.textContent = (currentClinicData && currentClinicData.clinicName) || selectedClinicId;
  qrUrlInput.value = url;
  qrImage.src = qrApi;
  btnDownloadQr.href = qrApi;
  qrDialog.showModal();
});
btnCloseQr.addEventListener("click", () => qrDialog.close());

btnCopyUrl.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(qrUrlInput.value);
    showToast("已複製分院專屬網址！");
  } catch {
    qrUrlInput.select();
    document.execCommand("copy");
    showToast("已複製分院專屬網址！");
  }
});

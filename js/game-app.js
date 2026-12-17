import { db, doc, onSnapshot } from "./firebase-init.js";
import {
  executeLotteryDraw,
  redeemClaim,
  ensureDemoClinicExists,
  formatTaipeiDateTime,
  isPreLaunchTestPeriod,
  getEventScheduleStatus,
  formatScheduleLabel,
  getEnabledPrizes,
  isStandardFourPrizes
} from "./lottery-engine.js";

// 取得網址上的 ?clinic=分院代碼（預設 evergreen-demo）
const params = new URLSearchParams(window.location.search);
const clinicId = (params.get("clinic") || "evergreen-demo").trim().toLowerCase();
const STORAGE_KEY = `evergreen_xmas_2026_v2_${clinicId}`;

// 4 個禮盒的外觀配色（純外觀造型，與獎品內容完全無關！）
const BOX_PALETTES = [
  { body: "#c62828", lid: "#e53935", rib: "#f6c453", bowL: "#f6c453", bowR: "#ffd97d", knot: "#d99726" },
  { body: "#1e563f", lid: "#2e7d5b", rib: "#f2d28b", bowL: "#d94e5a", bowR: "#ef6c78", knot: "#b72b38" },
  { body: "#a83254", lid: "#d14b72", rib: "#fff2cc", bowL: "#f6c453", bowR: "#ffe194", knot: "#d49b38" },
  { body: "#c98c27", lid: "#e6ac42", rib: "#b22234", bowL: "#b22234", bowR: "#d63a4c", knot: "#871625" }
];

// DOM
const stageBg = document.getElementById("stage-bg");
const flashOverlay = document.getElementById("flash-overlay");
const clinicBadgeEl = document.getElementById("clinic-badge");
const eventTitleEl = document.getElementById("event-title");
const eventPeriodEl = document.getElementById("event-period");
const statusBannerEl = document.getElementById("status-banner");

const sceneTitle = document.getElementById("scene-title");
const scenePick = document.getElementById("scene-pick");
const sceneUnbox = document.getElementById("scene-unbox");
const sceneReveal = document.getElementById("scene-reveal");

const btnStartGame = document.getElementById("btn-start-game");
const pickHeading = document.getElementById("pick-heading");
const pickSub = document.getElementById("pick-sub");
const mysteryBoxes = Array.from(document.querySelectorAll(".mystery-box"));

const btnUnboxTap = document.getElementById("btn-unbox-tap");
const unboxTip = document.getElementById("unbox-tip");
const starEls = [
  document.getElementById("star-1"),
  document.getElementById("star-2"),
  document.getElementById("star-3")
];

// 各獎項對應實體贈品圖片
const PRIZE_IMAGES = {
  p1: "./assets/prize-p1.png",
  p2: "./assets/prize-p2.png",
  p3: "./assets/prize-p3.png",
  p4: "./assets/prize-p4.png"
};

// 單一分院專屬贈品圖片覆寫（不影響其他分院原本的贈品圖）
const CLINIC_PRIZE_IMAGE_OVERRIDES = {
  "eg-01": {
    p1: "./assets/prize-eg01-fragrance.jpg"
  }
};

function getPrizeImageSrc(prizeId) {
  const clinicOverrides = CLINIC_PRIZE_IMAGE_OVERRIDES[clinicId];
  if (clinicOverrides && clinicOverrides[prizeId]) {
    return clinicOverrides[prizeId];
  }
  return PRIZE_IMAGES[prizeId] || "";
}

const revealCard = document.getElementById("reveal-card");
const vBadge = document.getElementById("v-badge");
const vPrizeImg = document.getElementById("v-prize-img");
const vConsolationIcon = document.getElementById("v-consolation-icon");
const vPrizeName = document.getElementById("v-prize-name");
const vGiftName = document.getElementById("v-gift-name");
const vDesc = document.getElementById("v-desc");
const vClaimId = document.getElementById("v-claim-id");
const vClinicName = document.getElementById("v-clinic-name");
const vStatusBadge = document.getElementById("v-status-badge");
const vRedeemedRow = document.getElementById("v-redeemed-row");
const vRedeemedTime = document.getElementById("v-redeemed-time");
const vRedeemHint = document.getElementById("v-redeem-hint");
const btnOpenRedeem = document.getElementById("btn-open-redeem");
const btnRevealTestRetry = document.getElementById("btn-reveal-test-retry");
const liveClockEl = document.getElementById("live-clock");

const prizesDialog = document.getElementById("prizes-dialog");
const prizesDialogTitle = document.getElementById("prizes-dialog-title");
const prizesPosterImg = document.getElementById("prizes-poster-img");
const prizesCustomShowcase = document.getElementById("prizes-custom-showcase");
const btnShowPrizes = document.getElementById("btn-show-prizes");
const btnClosePrizes = document.getElementById("btn-close-prizes");

const redeemDialog = document.getElementById("redeem-dialog");
const redeemForm = document.getElementById("redeem-form");
const staffPinInput = document.getElementById("staff-pin-input");
const redeemError = document.getElementById("redeem-error");
const btnCancelRedeem = document.getElementById("btn-cancel-redeem");
const btnConfirmRedeem = document.getElementById("btn-confirm-redeem");

let currentClinic = null;
let currentClaimId = null;
let unsubClaim = null;
let selectedBoxIndex = 0;
let unboxTapCount = 0;
let isDrawing = false;
let isShuffling = false;

// --- 現代 <dialog> closedby="any" 跨瀏覽器降級支援 ---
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

// --- 聖誕遊戲音效引擎（Web Audio API，無需外部 mp3 也能零延遲發聲） ---
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") audioCtx.resume();
}

function playSfx(type, step = 1) {
  try {
    ensureAudio();
    const now = audioCtx.currentTime;

    if (type === "chime") {
      // 叮噹洗牌音效
      [659.25, 783.99, 1046.5].forEach((freq, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "triangle";
        o.frequency.setValueAtTime(freq, now + i * 0.08);
        g.gain.setValueAtTime(0.14, now + i * 0.08);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.25);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now + i * 0.08);
        o.stop(now + i * 0.08 + 0.26);
      });
    } else if (type === "tap") {
      // 拆禮盒漸升音效（第 1、2、3 下音調越來越高，營造期待感）
      const baseFreq = 440 + step * 150;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(baseFreq, now);
      o.frequency.exponentialRampToValueAtTime(baseFreq * 1.45, now + 0.14);
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      o.connect(g);
      g.connect(audioCtx.destination);
      o.start(now);
      o.stop(now + 0.17);
    } else if (type === "fanfare") {
      // 聖誕華麗開獎和弦
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((freq, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = i === notes.length - 1 ? "triangle" : "sine";
        o.frequency.setValueAtTime(freq, now + i * 0.08);
        g.gain.setValueAtTime(0.18, now + i * 0.08);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.55);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now + i * 0.08);
        o.stop(now + i * 0.08 + 0.56);
      });
    }
  } catch {
    // 忽略靜音環境錯誤
  }
}

// --- 遊戲粒子系統（柔光雪花 + 點擊金星火花 + 開獎紙花） ---
const fxCanvas = document.getElementById("fx-canvas");
const fxCtx = fxCanvas.getContext("2d");
const viewportEl = document.querySelector(".game-viewport");
let snowflakes = [];
let sparks = [];

function resizeFx() {
  fxCanvas.width = viewportEl.clientWidth;
  fxCanvas.height = viewportEl.clientHeight;
}
window.addEventListener("resize", resizeFx);
resizeFx();

for (let i = 0; i < 42; i++) {
  snowflakes.push({
    x: Math.random() * fxCanvas.width,
    y: Math.random() * fxCanvas.height,
    r: Math.random() * 2.6 + 1,
    vy: Math.random() * 0.75 + 0.35,
    vx: Math.random() * 0.5 - 0.25,
    alpha: Math.random() * 0.5 + 0.35
  });
}

function spawnSparks(cx, cy, count = 24, colorful = false) {
  const palette = colorful
    ? ["#ffe066", "#ff595e", "#38b000", "#ff99c8", "#ffffff", "#f4a261"]
    : ["#fff5cc", "#ffd166", "#f4a261", "#ffffff"];
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = Math.random() * (colorful ? 9 : 6) + 2;
    sparks.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (colorful ? 3 : 1),
      size: Math.random() * (colorful ? 7 : 5) + 3,
      color: palette[i % palette.length],
      rot: Math.random() * 360,
      vrot: (Math.random() - 0.5) * 14,
      life: colorful ? 115 : 42,
      maxLife: colorful ? 115 : 42,
      isRect: colorful
    });
  }
}

function tickFx() {
  fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);

  // 雪花
  for (const s of snowflakes) {
    s.y += s.vy;
    s.x += s.vx + Math.sin(s.y * 0.015) * 0.25;
    if (s.y > fxCanvas.height + 6) { s.y = -6; s.x = Math.random() * fxCanvas.width; }
    if (s.x > fxCanvas.width + 6) s.x = -6;
    if (s.x < -6) s.x = fxCanvas.width + 6;
    fxCtx.fillStyle = `rgba(255, 252, 240, ${s.alpha})`;
    fxCtx.beginPath();
    fxCtx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    fxCtx.fill();
  }

  // 火花與紙花
  for (let i = sparks.length - 1; i >= 0; i--) {
    const p = sparks[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += p.isRect ? 0.22 : 0.12;
    p.rot += p.vrot;
    p.life--;
    const alpha = Math.max(0, p.life / p.maxLife);
    fxCtx.save();
    fxCtx.globalAlpha = alpha;
    fxCtx.translate(p.x, p.y);
    fxCtx.rotate((p.rot * Math.PI) / 180);
    fxCtx.fillStyle = p.color;
    if (p.isRect) {
      fxCtx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
    } else {
      fxCtx.beginPath();
      fxCtx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
      fxCtx.fill();
    }
    fxCtx.restore();
    if (p.life <= 0) sparks.splice(i, 1);
  }

  requestAnimationFrame(tickFx);
}
tickFx();

// --- 場景切換 helper ---
function showScene(target) {
  [sceneTitle, scenePick, sceneUnbox, sceneReveal].forEach((s) => {
    s.hidden = s !== target;
  });
  stageBg.classList.toggle("dimmed", target === sceneUnbox || target === sceneReveal);
}

// --- 套用選中禮盒配色到拆盒場景 ---
function applyUnboxPalette(index) {
  const pal = BOX_PALETTES[index % BOX_PALETTES.length];
  document.getElementById("u-body").setAttribute("fill", pal.body);
  document.getElementById("u-lid").setAttribute("fill", pal.lid);
  document.getElementById("u-rib-v").setAttribute("fill", pal.rib);
  document.getElementById("u-rib-h").setAttribute("fill", pal.rib);
  document.getElementById("u-lid-rib").setAttribute("fill", pal.rib);
  document.getElementById("u-bow-l").setAttribute("fill", pal.bowL);
  document.getElementById("u-bow-r").setAttribute("fill", pal.bowR);
  document.getElementById("u-knot").setAttribute("fill", pal.knot);
}

// --- 即時防截圖時鐘 ---
setInterval(() => {
  liveClockEl.textContent = new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(new Date());
}, 1000);

// --- 渲染開獎與領獎憑證（實體獎品大圖＋極簡櫃檯核銷） ---
function renderVoucher(claim) {
  showScene(sceneReveal);

  const isRedeemed = claim.status === "redeemed";
  revealCard.classList.toggle("redeemed", isRedeemed);

  const imgSrc = getPrizeImageSrc(claim.prizeId);
  if (imgSrc) {
    vPrizeImg.src = imgSrc;
    vPrizeImg.alt = claim.giftName || claim.prizeName || "中獎贈品";
    vPrizeImg.hidden = false;
    vConsolationIcon.hidden = true;
  } else {
    vPrizeImg.hidden = true;
    vConsolationIcon.hidden = false;
  }

  vBadge.textContent = claim.isConsolation ? "🎄 歲末暖心祝福" : "🎉 恭喜獲得";
  vPrizeName.textContent = claim.prizeName || "歲末暖心祝福禮";
  vGiftName.textContent = claim.giftName || "";
  vDesc.textContent = claim.prizeDesc || "";
  vClaimId.textContent = claim.claimId;
  vClinicName.textContent = claim.clinicName || (currentClinic && currentClinic.clinicName) || clinicId;

  if (isRedeemed) {
    vStatusBadge.textContent = "已核銷";
    vStatusBadge.className = "badge badge-redeemed";
    vRedeemedRow.hidden = false;
    vRedeemedTime.textContent = claim.redeemedAt
      ? formatTaipeiDateTime(claim.redeemedAt)
      : formatTaipeiDateTime(claim.redeemedAtLocal);
    btnOpenRedeem.hidden = true;
    vRedeemHint.textContent = "感謝您的參與，祝您聖誕快樂・微笑迎新歲 🎄";
  } else {
    vStatusBadge.textContent = "未領取";
    vStatusBadge.className = "badge badge-unclaimed";
    vRedeemedRow.hidden = true;
    btnOpenRedeem.hidden = false;
    vRedeemHint.textContent = "請出示此畫面由櫃檯人員點擊核銷（截圖無效）";
  }
}

function subscribeClaim(claimId) {
  if (unsubClaim) unsubClaim();
  currentClaimId = claimId;
  const claimRef = doc(db, "clinics", clinicId, "claims", claimId);
  unsubClaim = onSnapshot(claimRef, (snap) => {
    if (snap.exists()) renderVoucher(snap.data());
  });
}

// --- 流程 1：開始遊戲 → 進入神秘禮盒洗牌舞台 ---
btnStartGame.addEventListener("click", () => {
  if (!currentClinic || currentClinic.isPaused) return;
  playSfx("chime");
  showScene(scenePick);

  isShuffling = true;
  pickHeading.textContent = "✨ 聖誕魔法洗牌中...";
  pickSub.textContent = "四份好運正在悄悄藏進禮盒裡";

  mysteryBoxes.forEach((b) => {
    b.classList.remove("fade-out");
    b.classList.add("shuffling");
    b.disabled = true;
  });

  // 1.1 秒洗牌儀式感後開放挑選
  setTimeout(() => {
    isShuffling = false;
    pickHeading.textContent = "🎁 選出最有眼緣的禮盒！";
    pickSub.textContent = "四個神秘禮盒，猜猜哪一個藏著您的驚喜？";
    mysteryBoxes.forEach((b) => {
      b.classList.remove("shuffling");
      b.disabled = false;
    });
    spawnSparks(fxCanvas.width / 2, fxCanvas.height / 2, 22, false);
  }, 1100);
});

// --- 流程 2：選中禮盒 → 進入 3 連點拆緞帶高潮 ---
mysteryBoxes.forEach((boxBtn) => {
  boxBtn.addEventListener("click", () => {
    if (isShuffling || isDrawing || !currentClinic || currentClinic.isPaused) return;
    selectedBoxIndex = Number(boxBtn.dataset.box);
    playSfx("tap", 1);

    // 其他三個禮盒優雅退場
    mysteryBoxes.forEach((b) => {
      b.disabled = true;
      if (b !== boxBtn) b.classList.add("fade-out");
    });

    setTimeout(() => {
      unboxTapCount = 0;
      applyUnboxPalette(selectedBoxIndex);
      btnUnboxTap.classList.remove("tap-1", "tap-2", "pop-open");
      btnUnboxTap.disabled = false;
      starEls.forEach((s) => s.classList.remove("lit"));
      unboxTip.textContent = "👆 快速連點 3 下，解開聖誕緞帶！";
      showScene(sceneUnbox);
    }, 340);
  });
});

// --- 流程 3：連點 3 下親手拆禮物 → 第 3 下即時雲端扣庫存＋爆發開獎 ---
btnUnboxTap.addEventListener("click", async () => {
  if (isDrawing || !currentClinic || currentClinic.isPaused) return;

  unboxTapCount++;
  const cx = fxCanvas.width / 2;
  const cy = fxCanvas.height * 0.48;

  if (unboxTapCount === 1) {
    playSfx("tap", 1);
    starEls[0].classList.add("lit");
    btnUnboxTap.classList.remove("tap-1");
    void btnUnboxTap.offsetWidth;
    btnUnboxTap.classList.add("tap-1");
    unboxTip.textContent = "✨ 再點 2 下！緞帶快解開了！";
    spawnSparks(cx, cy, 20, false);
    return;
  }

  if (unboxTapCount === 2) {
    playSfx("tap", 2);
    starEls[1].classList.add("lit");
    btnUnboxTap.classList.remove("tap-2");
    void btnUnboxTap.offsetWidth;
    btnUnboxTap.classList.add("tap-2");
    unboxTip.textContent = "🔥 最後 1 下！好運即將揭曉！";
    spawnSparks(cx, cy, 32, false);
    return;
  }

  // 第 3 下：正式執行 Firestore 原子交易抽獎
  isDrawing = true;
  btnUnboxTap.disabled = true;
  starEls[2].classList.add("lit");
  playSfx("tap", 3);
  unboxTip.textContent = "🎄 正在揭曉聖誕驚喜...";

  try {
    const claim = await executeLotteryDraw(clinicId, selectedBoxIndex);

    // 盒蓋彈飛 + 金光爆發 + 華麗紙花 + 歡呼音效
    btnUnboxTap.classList.add("pop-open");
    flashOverlay.classList.add("burst");
    playSfx("fanfare");
    spawnSparks(cx, cy, 90, true);

    localStorage.setItem(STORAGE_KEY, claim.claimId);

    setTimeout(() => {
      flashOverlay.classList.remove("burst");
      renderVoucher(claim);
      subscribeClaim(claim.claimId);
    }, 420);
  } catch (err) {
    console.error(err);
    unboxTapCount = 2;
    btnUnboxTap.disabled = false;
    if (err.message === "EVENT_PAUSED") {
      alert("本分院活動目前已暫停，請洽診所櫃檯人員。");
      showScene(sceneTitle);
    } else {
      unboxTip.textContent = "連線忙碌中，請再點一下禮盒！";
    }
  } finally {
    isDrawing = false;
  }
});

// --- 活動好禮智慧彈窗（標準 4 項顯示總海報；客製 2~3 項顯示本院專屬禮品卡） ---
function renderPrizesDialog(clinic) {
  if (!prizesPosterImg || !prizesCustomShowcase) return;

  if (!clinic || isStandardFourPrizes(clinic)) {
    if (prizesDialogTitle) prizesDialogTitle.textContent = "🎁 歲末感恩精選好禮";
    prizesPosterImg.hidden = false;
    prizesCustomShowcase.hidden = true;
    return;
  }

  if (prizesDialogTitle) prizesDialogTitle.textContent = "🎁 本院專屬聖誕好禮";
  prizesPosterImg.hidden = true;
  prizesCustomShowcase.hidden = false;
  prizesCustomShowcase.innerHTML = "";

  const sub = document.createElement("p");
  sub.className = "custom-prizes-subtitle";
  sub.textContent = `🎄 ${clinic.clinicName || clinicId}・歲末感恩精選贈品`;
  prizesCustomShowcase.appendChild(sub);

  const enabledPrizes = getEnabledPrizes(clinic);
  if (enabledPrizes.length === 0) {
    const emptyNote = document.createElement("p");
    emptyNote.className = "custom-prizes-note";
    emptyNote.textContent = "本院提供歲末暖心祝福禮，祝您聖誕快樂・微笑迎新歲！";
    prizesCustomShowcase.appendChild(emptyNote);
    return;
  }

  for (const p of enabledPrizes) {
    const card = document.createElement("div");
    card.className = "custom-prize-card";

    const thumb = document.createElement("div");
    thumb.className = "custom-prize-thumb";
    const imgSrc = getPrizeImageSrc(p.id);
    if (imgSrc) {
      const img = document.createElement("img");
      img.src = imgSrc;
      img.alt = p.giftName || p.name || "活動贈品";
      thumb.appendChild(img);
    } else {
      thumb.textContent = "🎁";
    }

    const info = document.createElement("div");
    info.className = "custom-prize-info";

    const nameEl = document.createElement("h2");
    nameEl.className = "custom-prize-name";
    nameEl.textContent = p.name || "";
    info.appendChild(nameEl);

    if (p.giftName) {
      const giftEl = document.createElement("p");
      giftEl.className = "custom-prize-gift";
      giftEl.textContent = p.giftName;
      info.appendChild(giftEl);
    }

    if (p.desc) {
      const descEl = document.createElement("p");
      descEl.className = "custom-prize-desc";
      descEl.textContent = p.desc;
      info.appendChild(descEl);
    }

    card.appendChild(thumb);
    card.appendChild(info);
    prizesCustomShowcase.appendChild(card);
  }

  const note = document.createElement("p");
  note.className = "custom-prizes-note";
  note.textContent = "✨ 贈品數量有限，送完將致贈「歲末暖心祝福禮」";
  prizesCustomShowcase.appendChild(note);
}

btnShowPrizes.addEventListener("click", () => {
  renderPrizesDialog(currentClinic);
  prizesDialog.showModal();
});
btnClosePrizes.addEventListener("click", () => prizesDialog.close());

// --- 工作人員核銷對話框 ---
btnOpenRedeem.addEventListener("click", () => {
  redeemError.textContent = "";
  staffPinInput.value = "";
  redeemDialog.showModal();
});
btnCancelRedeem.addEventListener("click", () => redeemDialog.close("cancel"));
redeemDialog.addEventListener("close", () => { redeemDialog.returnValue = ""; });

redeemForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentClaimId) return;

  redeemError.textContent = "";
  btnConfirmRedeem.disabled = true;
  btnConfirmRedeem.textContent = "核銷中...";

  try {
    const updated = await redeemClaim(clinicId, currentClaimId, staffPinInput.value, false);
    redeemDialog.close("redeemed");
    renderVoucher(updated);
  } catch (err) {
    if (err.message === "INVALID_PIN") {
      redeemError.textContent = "核銷暗碼錯誤，請重新輸入。";
      staffPinInput.value = "";
      staffPinInput.focus();
    } else if (err.message === "ALREADY_REDEEMED") {
      redeemError.textContent = "此領獎憑證已經核銷過囉！";
    } else {
      redeemError.textContent = "核銷失敗，請確認網路後再試。";
    }
  } finally {
    btnConfirmRedeem.disabled = false;
    btnConfirmRedeem.textContent = "確認核銷";
  }
});

// --- 測試模式專用：清除本機紀錄以重新測試 ---
function resetLocalTestPlay() {
  if (unsubClaim) {
    unsubClaim();
    unsubClaim = null;
  }
  currentClaimId = null;
  localStorage.removeItem(STORAGE_KEY);
  showScene(sceneTitle);
}

if (btnRevealTestRetry) {
  btnRevealTestRetry.addEventListener("click", resetLocalTestPlay);
}

// --- 初始化與即時監聽分院資料 ---
async function init() {
  try {
    if (clinicId === "evergreen-demo") {
      await ensureDemoClinicExists(clinicId);
    }

    onSnapshot(
      doc(db, "clinics", clinicId),
      (snap) => {
        if (!snap.exists()) {
          clinicBadgeEl.textContent = "找不到分院";
          statusBannerEl.hidden = false;
          statusBannerEl.className = "hud-status-banner paused";
          statusBannerEl.textContent = `找不到分院代碼「${clinicId}」，請確認網址或於後台建立分院。`;
          btnStartGame.disabled = true;
          btnStartGame.textContent = "無法開始";
          return;
        }

        currentClinic = snap.data();
        clinicBadgeEl.textContent = currentClinic.clinicName || clinicId;
        eventTitleEl.textContent = currentClinic.eventTitle || "聖誕好運派對";
        eventPeriodEl.textContent = `活動期間：${currentClinic.eventPeriodText || "2026/12/21 – 12/31"}`;

        const preLaunch = isPreLaunchTestPeriod();
        const testActive = Boolean(currentClinic.testMode) || preLaunch;
        const scheduleStatus = getEventScheduleStatus(currentClinic);
        if (btnRevealTestRetry) {
          btnRevealTestRetry.hidden = !testActive;
        }

        if (currentClinic.isPaused) {
          statusBannerEl.hidden = false;
          statusBannerEl.className = "hud-status-banner paused";
          statusBannerEl.textContent = "⏸️ 本分院活動目前暫停中，請洽診所櫃檯人員";
          btnStartGame.disabled = true;
          btnStartGame.textContent = "活動暫停中";
        } else if (scheduleStatus === "not_started") {
          statusBannerEl.hidden = false;
          statusBannerEl.className = "hud-status-banner paused";
          statusBannerEl.textContent = `⏳ 活動將於 ${formatScheduleLabel(currentClinic.eventStartAt)} 正式開始，敬請期待！`;
          btnStartGame.disabled = true;
          btnStartGame.textContent = "活動尚未開始";
        } else if (scheduleStatus === "ended") {
          statusBannerEl.hidden = false;
          statusBannerEl.className = "hud-status-banner paused";
          statusBannerEl.textContent = "🎄 本次聖誕好運派對已圓滿結束，感謝您的參與！";
          btnStartGame.disabled = true;
          btnStartGame.textContent = "活動已結束";
        } else {
          if (testActive) {
            statusBannerEl.hidden = false;
            statusBannerEl.className = "hud-status-banner test";
            const label = preLaunch ? "🧪 測試預覽版（12/21 正式開跑）" : "🧪 測試模式中";
            statusBannerEl.innerHTML = `${label} <button type="button" id="btn-test-retry" class="test-reset-btn">🔄 重新測試</button>`;
            const retryBtn = document.getElementById("btn-test-retry");
            if (retryBtn) retryBtn.addEventListener("click", resetLocalTestPlay);
          } else {
            statusBannerEl.hidden = true;
          }
          btnStartGame.disabled = false;
          btnStartGame.textContent = "✨ 開啟聖誕好運";
        }

        // 每支手機限抽一次：若已抽過直接停留在領獎與核銷畫面
        const savedClaimId = localStorage.getItem(STORAGE_KEY);
        if (savedClaimId && currentClaimId !== savedClaimId) {
          subscribeClaim(savedClaimId);
        }
      },
      (err) => {
        console.error(err);
        statusBannerEl.hidden = false;
        statusBannerEl.className = "hud-status-banner paused";
        statusBannerEl.textContent = "無法連線至活動資料庫，請確認網路連線。";
      }
    );
  } catch (err) {
    console.error(err);
    statusBannerEl.hidden = false;
    statusBannerEl.className = "hud-status-banner paused";
    statusBannerEl.textContent = "初始化失敗，請重新整理頁面。";
  }
}

init();

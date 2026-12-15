import {
  db,
  doc,
  collection,
  getDoc,
  setDoc,
  runTransaction,
  serverTimestamp
} from "./firebase-init.js";

/**
 * 正式活動開始日期（台灣時間）：在此日期之前自動啟用「活動前測試預覽版」，
 * 12/21 正式開跑後會自動切換為正式模式並隱藏所有測試按鈕。
 */
export const EVENT_START_DATE = "2026-12-21";

/**
 * 取得台灣時間（Asia/Taipei）的今日日期字串 YYYY-MM-DD
 */
export function getTaipeiDateString(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

/**
 * 判斷目前是否為「正式開跑前（2026/12/21 前）的測試預覽期間」
 */
export function isPreLaunchTestPeriod(date = new Date()) {
  return getTaipeiDateString(date) < EVENT_START_DATE;
}

/**
 * 格式化台灣時間顯示
 */
export function formatTaipeiDateTime(ts) {
  if (!ts) return "—";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(d);
}

/**
 * 取得台灣時間（Asia/Taipei）的現在時間字串 YYYY-MM-DDTHH:mm（供比較活動起訖時間）
 */
export function getTaipeiDateTimeLocalString(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hh = map.hour === "24" ? "00" : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hh}:${map.minute}`;
}

/**
 * 判斷活動目前時間狀態：'active' | 'not_started' | 'ended'
 */
export function getEventScheduleStatus(clinic, nowDate = new Date()) {
  if (!clinic || clinic.testMode) return "active";
  const nowStr = getTaipeiDateTimeLocalString(nowDate);
  if (clinic.eventStartAt && nowStr < clinic.eventStartAt) return "not_started";
  if (clinic.eventEndAt && nowStr > clinic.eventEndAt) return "ended";
  return "active";
}

/**
 * 將 YYYY-MM-DDTHH:mm 格式化為親切的中文顯示（如 2026/12/21 09:00）
 */
export function formatScheduleLabel(dtStr) {
  if (!dtStr) return "";
  return dtStr.replace(/-/g, "/").replace("T", " ");
}

export const PRIZE_KEYS = ["p1", "p2", "p3", "p4"];

export const DEFAULT_PRIZE_META = {
  p1: { name: "聖誕驚喜獎", giftName: "DermaFarm 奢華保養旅行組" },
  p2: { name: "玫好寵愛獎", giftName: "DermaFarm【玫好時光】香氛身體保養禮盒組" },
  p3: { name: "清新隨行獎", giftName: "白人旅行組超值套裝" },
  p4: { name: "微笑陪伴獎", giftName: "微笑帆布袋" }
};

/**
 * 判斷獎項是否啟用（相容舊分院資料：未設定 enabled 時視為啟用）
 */
export function isPrizeEnabled(prize) {
  return Boolean(prize && prize.enabled !== false);
}

/**
 * 取得分院所有已啟用的獎項（依 p1 ~ p4 排序）
 */
export function getEnabledPrizes(clinic) {
  if (!clinic || !clinic.prizes) return [];
  return PRIZE_KEYS
    .map((k) => clinic.prizes[k])
    .filter((p) => isPrizeEnabled(p));
}

/**
 * 判斷該分院是否使用「標準 4 項海報獎品」（全 4 項啟用且名稱未客製修改）
 */
export function isStandardFourPrizes(clinic) {
  if (!clinic || !clinic.prizes) return true;
  return PRIZE_KEYS.every((k) => {
    const p = clinic.prizes[k];
    const def = DEFAULT_PRIZE_META[k];
    return (
      isPrizeEnabled(p) &&
      (p.name || "").trim() === def.name &&
      (p.giftName || "").trim() === def.giftName
    );
  });
}

/**
 * 建立新分院時的預設活動資料（支援客製化啟用獎項與總份數；預設為海報標準 4 項 66 份）
 */
export function createDefaultClinicData(clinicId, clinicName = "示範分院", options = {}) {
  const prizeOverrides = (options && options.prizes) || {};
  const basePrizes = {
    p1: {
      id: "p1",
      order: 1,
      enabled: true,
      badge: "",
      name: "聖誕驚喜獎",
      giftName: "DermaFarm 奢華保養旅行組",
      desc: "旅行必備，精選保養品，輕鬆呵護肌膚。",
      total: 3,
      remaining: 3,
      weight: 10,
      startDate: "2026-12-24",
      endDate: "2026-12-26",
      dailyLimit: 1,
      allowFinalDayCatchup: true,
      dailyDrawn: {}
    },
    p2: {
      id: "p2",
      order: 2,
      enabled: true,
      badge: "",
      name: "玫好寵愛獎",
      giftName: "DermaFarm【玫好時光】香氛身體保養禮盒組",
      desc: "玫瑰香氛，溫和滋養，享受寵愛時光。",
      total: 8,
      remaining: 8,
      weight: 15,
      startDate: "",
      endDate: "",
      dailyLimit: 1,
      allowFinalDayCatchup: false,
      dailyDrawn: {}
    },
    p3: {
      id: "p3",
      order: 3,
      enabled: true,
      badge: "",
      name: "清新隨行獎",
      giftName: "白人旅行組超值套裝",
      desc: "外出旅行也能維持口腔清新，笑容更自信。",
      total: 20,
      remaining: 20,
      weight: 35,
      startDate: "",
      endDate: "",
      dailyLimit: 0,
      allowFinalDayCatchup: false,
      dailyDrawn: {}
    },
    p4: {
      id: "p4",
      order: 4,
      enabled: true,
      badge: "",
      name: "微笑陪伴獎",
      giftName: "微笑帆布袋",
      desc: "簡約實用，輕鬆收納日常所需，讓微笑時刻相伴。",
      total: 35,
      remaining: 35,
      weight: 40,
      startDate: "",
      endDate: "",
      dailyLimit: 0,
      allowFinalDayCatchup: false,
      dailyDrawn: {}
    }
  };

  const prizes = {};
  for (const k of PRIZE_KEYS) {
    const ov = prizeOverrides[k] || {};
    const merged = { ...basePrizes[k], ...ov };
    merged.enabled = ov.enabled !== undefined ? Boolean(ov.enabled) : true;
    merged.total = Math.max(0, Math.floor(Number(merged.total) || 0));
    merged.remaining = ov.remaining !== undefined
      ? Math.max(0, Math.floor(Number(ov.remaining) || 0))
      : merged.total;
    merged.weight = Math.max(1, Math.floor(Number(merged.weight) || 1));
    merged.dailyLimit = Math.max(0, Math.floor(Number(merged.dailyLimit) || 0));
    prizes[k] = merged;
  }

  return {
    clinicId,
    clinicName,
    eventTitle: "聖誕好運派對",
    eventSubtitle: "長青牙醫聯盟・歲末感恩暖心迎新",
    eventPeriodText: "2026/12/21 – 12/31",
    // 活動抽獎起訖時間（台灣時間 YYYY-MM-DDTHH:mm；留空表示不限時間）
    eventStartAt: "",
    eventEndAt: "",
    isPaused: false,
    // 測試模式開啟時，會暫時忽略「12/24–12/26」日期鎖與「每日上限」，方便活動前測試
    testMode: false,
    // 'mobile' = 每支手機限抽一次（掃 QR Code）；'tablet' = 診所現場平板輪流抽
    deviceMode: "mobile",
    // 現場工作人員核銷暗碼（預設 0808，各分院可獨立修改）
    staffPin: "0808",
    // 各分院專屬後台登入密碼（預設 2026，總部或分院皆可獨立修改）
    adminPassword: String((options && options.adminPassword) || "2026").trim(),
    lastPrizeId: "",
    totalDraws: 0,
    prizes,
    consolation: {
      id: "consolation",
      badge: "暖心禮",
      name: "歲末暖心祝福禮",
      giftName: "長青牙醫歲末暖心祝福禮",
      desc: "感恩每一份信任，祝福您聖誕快樂・微笑迎新歲！"
    },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
}

/**
 * 產生易於櫃檯核對的領獎編號，例如 XMAS-7K3M9A
 */
function generateClaimCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  for (let i = 0; i < buf.length; i++) {
    code += chars[buf[i] % chars.length];
  }
  return `XMAS-${code}`;
}

/**
 * 判斷某獎項在今天是否符合抽出資格（停用的獎項絕不會被抽出）
 */
export function isPrizeEligibleToday(prize, todayStr, testMode = false) {
  if (!isPrizeEnabled(prize) || Number(prize.remaining) <= 0) return false;
  if (testMode) return true;

  if (prize.startDate && todayStr < prize.startDate) return false;
  if (prize.endDate && todayStr > prize.endDate) return false;

  const limit = Number(prize.dailyLimit) || 0;
  if (limit > 0) {
    const drawnToday = Number((prize.dailyDrawn && prize.dailyDrawn[todayStr]) || 0);
    // 若設定 allowFinalDayCatchup（如 12/24-12/26 的聖誕驚喜獎），最後一天可消化剩餘庫存
    const isFinalDayCatchup = Boolean(prize.allowFinalDayCatchup && prize.endDate && todayStr === prize.endDate);
    if (!isFinalDayCatchup && drawnToday >= limit) {
      return false;
    }
  }
  return true;
}

/**
 * 依權重與剩餘庫存比例進行加權隨機抽獎（確保各獎項均勻消耗）
 */
function pickWeightedPrize(candidates) {
  const weighted = candidates.map((p) => {
    const baseWeight = Math.max(1, Number(p.weight) || 1);
    const total = Math.max(1, Number(p.total) || 1);
    const ratio = Math.max(0.05, Number(p.remaining) / total);
    return {
      prize: p,
      score: baseWeight * ratio
    };
  });

  const sum = weighted.reduce((acc, item) => acc + item.score, 0);
  let r = Math.random() * sum;
  for (const item of weighted) {
    r -= item.score;
    if (r <= 0) return item.prize;
  }
  return weighted[weighted.length - 1].prize;
}

/**
 * 核心抽獎流程（使用 Firestore Transaction 原子交易，徹底防止多人同時掃碼超發或負庫存）
 */
export async function executeLotteryDraw(clinicId, boxIndex) {
  const clinicRef = doc(db, "clinics", clinicId);
  const claimId = generateClaimCode();
  const claimRef = doc(db, "clinics", clinicId, "claims", claimId);
  const todayStr = getTaipeiDateString();

  return await runTransaction(db, async (tx) => {
    const clinicSnap = await tx.get(clinicRef);
    if (!clinicSnap.exists()) {
      throw new Error("CLINIC_NOT_FOUND");
    }

    const clinic = clinicSnap.data();
    if (clinic.isPaused) {
      throw new Error("EVENT_PAUSED");
    }

    const scheduleStatus = getEventScheduleStatus(clinic);
    if (scheduleStatus === "not_started") {
      throw new Error("EVENT_NOT_STARTED");
    }
    if (scheduleStatus === "ended") {
      throw new Error("EVENT_ENDED");
    }

    const prizeKeys = ["p1", "p2", "p3", "p4"];
    const allPrizes = prizeKeys
      .map((k) => clinic.prizes && clinic.prizes[k])
      .filter(Boolean);

    // 1. 篩選今日符合資格（有庫存、符合日期、未達今日上限）的獎項
    // 正式開跑前（12/21 前）或後台開啟測試模式時，放寬日期與每日上限以便測試所有獎項
    const effectiveTestMode = Boolean(clinic.testMode) || todayStr < EVENT_START_DATE;
    const eligible = allPrizes.filter((p) =>
      isPrizeEligibleToday(p, todayStr, effectiveTestMode)
    );

    let selectedPrize = null;
    let isConsolation = false;

    if (eligible.length === 0) {
      // 庫存歸零或今日已無可抽獎項 → 自動降級為無限量「歲末暖心祝福禮」，絕不報錯
      isConsolation = true;
      selectedPrize = clinic.consolation || {
        id: "consolation",
        badge: "暖心禮",
        name: "歲末暖心祝福禮",
        giftName: "長青牙醫歲末暖心祝福禮",
        desc: "感恩每一份信任，祝福您聖誕快樂・微笑迎新歲！"
      };
    } else {
      // 2. 防連續抽出同一種獎項：只要還有其他可抽獎項，就排除上一位剛抽中的獎項
      const nonConsecutive = eligible.filter((p) => p.id !== clinic.lastPrizeId);
      const pool = nonConsecutive.length > 0 ? nonConsecutive : eligible;

      // 3. 依權重與剩餘庫存比例加權抽取
      selectedPrize = pickWeightedPrize(pool);
    }

    // 4. 原子更新分院庫存與狀態
    const clinicUpdates = {
      totalDraws: (Number(clinic.totalDraws) || 0) + 1,
      updatedAt: serverTimestamp()
    };

    if (!isConsolation) {
      const pid = selectedPrize.id;
      const currentRemaining = Number(clinic.prizes[pid].remaining) || 0;
      const currentDaily = Number(
        (clinic.prizes[pid].dailyDrawn && clinic.prizes[pid].dailyDrawn[todayStr]) || 0
      );

      // 二次保險：絕不允許變成負庫存
      if (currentRemaining <= 0) {
        isConsolation = true;
        selectedPrize = clinic.consolation;
      } else {
        clinicUpdates[`prizes.${pid}.remaining`] = currentRemaining - 1;
        clinicUpdates[`prizes.${pid}.dailyDrawn.${todayStr}`] = currentDaily + 1;
        clinicUpdates.lastPrizeId = pid;
      }
    }

    tx.update(clinicRef, clinicUpdates);

    // 5. 寫入領獎核銷憑證（未領取）
    const claimData = {
      claimId,
      clinicId,
      clinicName: clinic.clinicName || clinicId,
      boxIndex: Number(boxIndex),
      prizeId: selectedPrize.id,
      prizeBadge: selectedPrize.badge || (isConsolation ? "暖心禮" : "好運獎"),
      prizeName: selectedPrize.name,
      giftName: selectedPrize.giftName,
      prizeDesc: selectedPrize.desc || "",
      isConsolation,
      status: "unclaimed",
      drawnDate: todayStr,
      drawnAt: serverTimestamp(),
      redeemedAt: null,
      redeemedNote: ""
    };

    tx.set(claimRef, claimData);

    return {
      ...claimData,
      drawnAtLocal: new Date().toISOString()
    };
  });
}

/**
 * 現場工作人員核銷領獎（未領取 → 已核銷，原子交易防重複核銷）
 */
export async function redeemClaim(clinicId, claimId, staffPinInput, bypassPin = false) {
  const clinicRef = doc(db, "clinics", clinicId);
  const claimRef = doc(db, "clinics", clinicId, "claims", claimId);

  return await runTransaction(db, async (tx) => {
    const [clinicSnap, claimSnap] = await Promise.all([
      tx.get(clinicRef),
      tx.get(claimRef)
    ]);

    if (!clinicSnap.exists()) throw new Error("CLINIC_NOT_FOUND");
    if (!claimSnap.exists()) throw new Error("CLAIM_NOT_FOUND");

    const clinic = clinicSnap.data();
    const claim = claimSnap.data();

    if (!bypassPin) {
      const expectedPin = String(clinic.staffPin || "0808").trim();
      if (String(staffPinInput || "").trim() !== expectedPin) {
        throw new Error("INVALID_PIN");
      }
    }

    if (claim.status === "redeemed") {
      throw new Error("ALREADY_REDEEMED");
    }

    tx.update(claimRef, {
      status: "redeemed",
      redeemedAt: serverTimestamp(),
      redeemedNote: bypassPin ? "後台管理者核銷" : "櫃檯現場核銷"
    });

    return {
      ...claim,
      status: "redeemed",
      redeemedAtLocal: new Date().toISOString()
    };
  });
}

/**
 * 若示範分院尚未建立，自動初始化（並確保 p2/p3/p4 不受 12/21 前日期鎖阻擋）
 */
export async function ensureDemoClinicExists(clinicId = "evergreen-demo") {
  const ref = doc(db, "clinics", clinicId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, createDefaultClinicData(clinicId, "長青示範分院"));
  } else if (clinicId === "evergreen-demo") {
    const data = snap.data();
    if (data?.prizes?.p2?.startDate === "2026-12-21") {
      const fresh = createDefaultClinicData(clinicId, data.clinicName || "長青示範分院");
      await setDoc(ref, {
        ...data,
        prizes: {
          ...data.prizes,
          p2: { ...data.prizes.p2, startDate: "", endDate: "" },
          p3: { ...data.prizes.p3, startDate: "", endDate: "" },
          p4: { ...data.prizes.p4, startDate: "", endDate: "" }
        }
      });
    }
  }
  return ref;
}

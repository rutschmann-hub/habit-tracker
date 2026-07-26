import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  setDoc,
  collection,
  query,
  where,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { firebaseConfig } from "./firebase-config.js";

/* ---------------------------------------------------------------------- */
/* Firebase Setup                                                          */
/* ---------------------------------------------------------------------- */

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch (err) {
  console.warn("Persistent Firestore cache nicht verfügbar, nutze Standard.", err);
  db = getFirestore(app);
}

const trackingCollection = collection(db, "tracking");

/* ---------------------------------------------------------------------- */
/* Tracker-Definitionen                                                    */
/* ---------------------------------------------------------------------- */

const TRACKERS = [
  { id: "water", label: "Flüssigkeit aufnehmen" },
  { id: "noSugar", label: "Tage ohne Zucker" },
  { id: "fitness", label: "Fitness" },
  { id: "guitar", label: "Gitarre geübt" },
];

const WEEKDAY_LABELS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const MONTH_LABELS = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

/* ---------------------------------------------------------------------- */
/* State                                                                   */
/* ---------------------------------------------------------------------- */

let currentUser = null;
let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth(); // 0-basiert
let monthData = {}; // { "YYYY-MM-DD": { water, noSugar, fitness, guitar } }
let unsubscribeSnapshot = null;

/* ---------------------------------------------------------------------- */
/* DOM refs                                                                */
/* ---------------------------------------------------------------------- */

const loginScreen = document.getElementById("login-screen");
const appScreen = document.getElementById("app-screen");
const googleSigninBtn = document.getElementById("google-signin-btn");
const signoutBtn = document.getElementById("signout-btn");
const userAvatar = document.getElementById("user-avatar");
const userName = document.getElementById("user-name");
const monthLabel = document.getElementById("month-label");
const prevMonthBtn = document.getElementById("prev-month");
const nextMonthBtn = document.getElementById("next-month");
const weekdayRow = document.getElementById("weekday-row");
const calendarGrid = document.getElementById("calendar-grid");
const remindersList = document.getElementById("reminders-list");
const toastEl = document.getElementById("toast");

/* ---------------------------------------------------------------------- */
/* Utils                                                                   */
/* ---------------------------------------------------------------------- */

function pad2(n) {
  return String(n).padStart(2, "0");
}

function dateKey(year, month, day) {
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

function todayKey() {
  const now = new Date();
  return dateKey(now.getFullYear(), now.getMonth(), now.getDate());
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add("hidden"), 2400);
}

/* ---------------------------------------------------------------------- */
/* Auth                                                                    */
/* ---------------------------------------------------------------------- */

googleSigninBtn.addEventListener("click", async () => {
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    console.error(err);
    showToast("Anmeldung fehlgeschlagen.");
  }
});

signoutBtn.addEventListener("click", async () => {
  await signOut(auth);
});

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (user) {
    loginScreen.classList.add("hidden");
    appScreen.classList.remove("hidden");
    userAvatar.src = user.photoURL || "";
    userName.textContent = user.displayName || user.email || "";
    subscribeToMonth();
    renderReminders();
  } else {
    appScreen.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    if (unsubscribeSnapshot) {
      unsubscribeSnapshot();
      unsubscribeSnapshot = null;
    }
    monthData = {};
  }
});

/* ---------------------------------------------------------------------- */
/* Firestore Sync                                                          */
/* ---------------------------------------------------------------------- */

function subscribeToMonth() {
  if (unsubscribeSnapshot) {
    unsubscribeSnapshot();
    unsubscribeSnapshot = null;
  }
  if (!currentUser) return;

  const start = dateKey(viewYear, viewMonth, 1);
  const nextMonthDate = new Date(viewYear, viewMonth + 1, 1);
  const end = dateKey(nextMonthDate.getFullYear(), nextMonthDate.getMonth(), 1);

  const q = query(
    trackingCollection,
    where("uid", "==", currentUser.uid),
    where("date", ">=", start),
    where("date", "<", end)
  );

  unsubscribeSnapshot = onSnapshot(
    q,
    (snapshot) => {
      monthData = {};
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        monthData[data.date] = data;
      });
      renderCalendar();
    },
    (err) => {
      console.error("Firestore onSnapshot Fehler:", err);
      showToast("Sync-Fehler – Daten werden lokal weitergeführt.");
    }
  );
}

async function toggleTracker(dateStr, trackerId) {
  if (!currentUser) return;
  const current = monthData[dateStr]?.[trackerId] ?? false;
  const next = !current;

  // Optimistisches lokales Update, damit die UI sofort reagiert.
  monthData[dateStr] = { ...(monthData[dateStr] || {}), [trackerId]: next };
  renderCalendar();

  const docId = `${currentUser.uid}_${dateStr}`;
  try {
    await setDoc(
      doc(db, "tracking", docId),
      {
        uid: currentUser.uid,
        date: dateStr,
        [trackerId]: next,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    console.error("Konnte Tracker nicht speichern:", err);
    showToast("Konnte nicht speichern – wird bei Verbindung nachgeholt.");
  }
}

/* ---------------------------------------------------------------------- */
/* Kalender Rendering                                                      */
/* ---------------------------------------------------------------------- */

WEEKDAY_LABELS.forEach((label) => {
  const span = document.createElement("span");
  span.textContent = label;
  weekdayRow.appendChild(span);
});

function renderCalendar() {
  monthLabel.textContent = `${MONTH_LABELS[viewMonth]} ${viewYear}`;
  calendarGrid.innerHTML = "";

  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  // JS: 0=So..6=Sa -> wir wollen 0=Mo..6=So
  const leadingBlanks = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const today = todayKey();

  for (let i = 0; i < leadingBlanks; i++) {
    const blank = document.createElement("div");
    blank.className = "day-cell empty";
    calendarGrid.appendChild(blank);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const key = dateKey(viewYear, viewMonth, day);
    const dayData = monthData[key] || {};

    const cell = document.createElement("div");
    cell.className = "day-cell";
    if (key === today) cell.classList.add("is-today");

    const numberEl = document.createElement("div");
    numberEl.className = "day-number";
    numberEl.textContent = String(day);
    cell.appendChild(numberEl);

    const ringRow = document.createElement("div");
    ringRow.className = "ring-row";

    TRACKERS.forEach((tracker) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ring-btn" + (dayData[tracker.id] ? " filled" : "");
      btn.dataset.date = key;
      btn.dataset.tracker = tracker.id;
      btn.setAttribute(
        "aria-label",
        `${tracker.label} am ${day}. ${MONTH_LABELS[viewMonth]}: ${dayData[tracker.id] ? "Ja" : "Nein"}`
      );
      ringRow.appendChild(btn);
    });

    cell.appendChild(ringRow);
    calendarGrid.appendChild(cell);
  }
}

calendarGrid.addEventListener("click", (e) => {
  const btn = e.target.closest(".ring-btn");
  if (!btn) return;
  toggleTracker(btn.dataset.date, btn.dataset.tracker);
});

prevMonthBtn.addEventListener("click", () => {
  viewMonth -= 1;
  if (viewMonth < 0) {
    viewMonth = 11;
    viewYear -= 1;
  }
  renderCalendar();
  subscribeToMonth();
});

nextMonthBtn.addEventListener("click", () => {
  viewMonth += 1;
  if (viewMonth > 11) {
    viewMonth = 0;
    viewYear += 1;
  }
  renderCalendar();
  subscribeToMonth();
});

renderCalendar();

/* ---------------------------------------------------------------------- */
/* Reminder-System                                                         */
/*                                                                          */
/* REMINDER_DEFINITIONS ist bewusst als Liste angelegt: ein neuer          */
/* Reminder-Typ (z.B. "Gitarre üben") wird einfach als weiterer Eintrag    */
/* ergänzt, der Rest (UI, Scheduling, Persistenz) funktioniert automatisch. */
/* ---------------------------------------------------------------------- */

const REMINDER_DEFINITIONS = [
  {
    id: "water",
    title: "Wasser trinken",
    notificationBody: "Zeit für ein Glas Wasser 💧",
    defaultStartHour: 8,
    defaultEndHour: 22,
    defaultIntervalHours: 3,
  },
];

let swRegistration = null;
let reminderTickHandle = null;

function reminderStorageKey(id) {
  return `reminder_${id}_config`;
}

function loadReminderConfig(def) {
  const raw = localStorage.getItem(reminderStorageKey(def.id));
  if (raw) {
    try {
      return { ...defaultReminderConfig(def), ...JSON.parse(raw) };
    } catch {
      /* fällt durch auf Default */
    }
  }
  return defaultReminderConfig(def);
}

function defaultReminderConfig(def) {
  return {
    enabled: false,
    startHour: def.defaultStartHour,
    endHour: def.defaultEndHour,
    intervalHours: def.defaultIntervalHours,
  };
}

function saveReminderConfig(id, config) {
  localStorage.setItem(reminderStorageKey(id), JSON.stringify(config));
}

function renderReminders() {
  remindersList.innerHTML = "";

  REMINDER_DEFINITIONS.forEach((def) => {
    const config = loadReminderConfig(def);

    const card = document.createElement("div");
    card.className = "reminder-card";

    const top = document.createElement("div");
    top.className = "reminder-card-top";

    const title = document.createElement("span");
    title.className = "reminder-title";
    title.textContent = def.title;

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "reminder-toggle" + (config.enabled ? " on" : "");
    toggleBtn.textContent = config.enabled ? "Aktiv" : "Inaktiv";

    top.appendChild(title);
    top.appendChild(toggleBtn);

    const configRow = document.createElement("div");
    configRow.className = "reminder-config";

    const startLabel = document.createElement("label");
    startLabel.textContent = "Von";
    const startInput = document.createElement("input");
    startInput.type = "number";
    startInput.min = "0";
    startInput.max = "23";
    startInput.value = config.startHour;
    startLabel.appendChild(startInput);

    const endLabel = document.createElement("label");
    endLabel.textContent = "Bis";
    const endInput = document.createElement("input");
    endInput.type = "number";
    endInput.min = "0";
    endInput.max = "23";
    endInput.value = config.endHour;
    endLabel.appendChild(endInput);

    const intervalLabel = document.createElement("label");
    intervalLabel.textContent = "Alle (Std.)";
    const intervalInput = document.createElement("input");
    intervalInput.type = "number";
    intervalInput.min = "1";
    intervalInput.max = "12";
    intervalInput.value = config.intervalHours;
    intervalLabel.appendChild(intervalInput);

    configRow.appendChild(startLabel);
    configRow.appendChild(endLabel);
    configRow.appendChild(intervalLabel);

    function persist() {
      const updated = {
        enabled: toggleBtn.classList.contains("on"),
        startHour: clampHour(startInput.value),
        endHour: clampHour(endInput.value),
        intervalHours: Math.min(12, Math.max(1, parseInt(intervalInput.value, 10) || def.defaultIntervalHours)),
      };
      saveReminderConfig(def.id, updated);
      ensureReminderEngineRunning();
    }

    function clampHour(v) {
      const n = parseInt(v, 10);
      if (Number.isNaN(n)) return 0;
      return Math.min(23, Math.max(0, n));
    }

    toggleBtn.addEventListener("click", async () => {
      const willEnable = !toggleBtn.classList.contains("on");
      if (willEnable) {
        const granted = await requestNotificationPermission();
        if (!granted) {
          showToast("Benachrichtigungen wurden nicht erlaubt.");
          return;
        }
      }
      toggleBtn.classList.toggle("on");
      toggleBtn.textContent = toggleBtn.classList.contains("on") ? "Aktiv" : "Inaktiv";
      persist();
    });

    [startInput, endInput, intervalInput].forEach((input) => {
      input.addEventListener("change", persist);
    });

    card.appendChild(top);
    card.appendChild(configRow);
    remindersList.appendChild(card);
  });

  ensureReminderEngineRunning();
}

async function requestNotificationPermission() {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  const result = await Notification.requestPermission();
  return result === "granted";
}

function ensureReminderEngineRunning() {
  const anyEnabled = REMINDER_DEFINITIONS.some((def) => loadReminderConfig(def).enabled);
  if (anyEnabled && !reminderTickHandle) {
    reminderTickHandle = setInterval(reminderTick, 60 * 1000);
    reminderTick();
  } else if (!anyEnabled && reminderTickHandle) {
    clearInterval(reminderTickHandle);
    reminderTickHandle = null;
  }
}

function reminderTick() {
  const now = new Date();
  const hour = now.getHours();
  const minute = now.getMinutes();
  const dayStamp = dateKey(now.getFullYear(), now.getMonth(), now.getDate());

  if (minute !== 0) return; // wir prüfen nur zur vollen Stunde

  REMINDER_DEFINITIONS.forEach((def) => {
    const config = loadReminderConfig(def);
    if (!config.enabled) return;
    if (hour < config.startHour || hour > config.endHour) return;

    const stepsSinceStart = hour - config.startHour;
    if (stepsSinceStart % config.intervalHours !== 0) return;

    const firedKey = `reminder_${def.id}_fired_${dayStamp}_${hour}`;
    if (localStorage.getItem(firedKey)) return;
    localStorage.setItem(firedKey, "1");

    fireReminderNotification(def);
  });
}

async function fireReminderNotification(def) {
  const options = {
    body: def.notificationBody,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    tag: `reminder-${def.id}`,
  };

  if (swRegistration) {
    swRegistration.showNotification(def.title, options);
  } else if ("Notification" in window && Notification.permission === "granted") {
    new Notification(def.title, options);
  }
}

/* ---------------------------------------------------------------------- */
/* Service Worker                                                          */
/* ---------------------------------------------------------------------- */

if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("service-worker.js")
    .then((reg) => {
      swRegistration = reg;
    })
    .catch((err) => console.warn("Service Worker Registrierung fehlgeschlagen:", err));
}

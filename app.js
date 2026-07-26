import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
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

// Web-Client-ID aus Firebase Console -> Authentication -> Sign-in method ->
// Google -> Web SDK configuration. Ist wie der Firebase apiKey öffentlich
// und unkritisch (kein Client-Secret).
const GOOGLE_OAUTH_CLIENT_ID = "735902353896-jc2u1ml0akeqvu84q7vsn474n69ilgp0.apps.googleusercontent.com";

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
  { id: "water", label: "Flüssigkeit aufnehmen", shortLabel: "Flüssigkeit" },
  { id: "noSugar", label: "Tage ohne Zucker", shortLabel: "Ohne Zucker" },
  { id: "fitness", label: "Fitness", shortLabel: "Fitness" },
  { id: "guitar", label: "Gitarre geübt", shortLabel: "Gitarre" },
];

// Einfache, einfarbige SVG-Icons (fill folgt der CSS "color"-Eigenschaft des
// Buttons) statt abstrakter Ringe - bei ~16px besser erkennbar.
const TRACKER_ICONS = {
  water:
    '<svg viewBox="0 0 24 24"><path d="M12 2C12 2 5 10.5 5 15a7 7 0 0 0 14 0C19 10.5 12 2 12 2z"/></svg>',
  noSugar:
    '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="3"/><line x1="3" y1="3" x2="21" y2="21" stroke="var(--surface)" stroke-width="3" stroke-linecap="round"/></svg>',
  fitness:
    '<svg viewBox="0 0 24 24"><rect x="1" y="9" width="4" height="6" rx="1"/><rect x="19" y="9" width="4" height="6" rx="1"/><rect x="6" y="10.5" width="12" height="3" rx="1"/></svg>',
  guitar:
    '<svg viewBox="0 0 24 24"><path d="M12 2C7.5 2 4 6.2 4 11c0 5 4 9.8 8 11 4-1.2 8-6 8-11 0-4.8-3.5-9-8-9z"/></svg>',
};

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
const monthProgressEl = document.getElementById("month-progress");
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

// Login läuft über Google Identity Services (GIS), nicht über Firebases
// signInWithPopup/signInWithRedirect: Diese verlassen sich auf ein
// verstecktes iFrame auf der firebaseapp.com-Domain, um den Login-Status mit
// der eigenen Seite zu synchronisieren - genau das wird von modernen
// Browsern (Safari ITP, Firefox Total Cookie Protection, Chrome) zunehmend
// als Cross-Site-Tracking blockiert ("missing initial state"-Fehler). GIS
// öffnet den Google-Consent-Screen direkt und liefert ein Access-Token per
// Callback, das anschließend nur noch per normalem Netzwerk-Aufruf
// (signInWithCredential) an Firebase übergeben wird - kein Storage-Relay
// zwischen den Domains nötig.
let tokenClient = null;

function ensureTokenClient() {
  if (tokenClient) return tokenClient;
  if (!window.google?.accounts?.oauth2) return null;

  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    scope: "openid email profile",
    callback: async (tokenResponse) => {
      if (tokenResponse.error) {
        console.error("[auth] GIS Token-Fehler:", tokenResponse);
        showToast("Anmeldung fehlgeschlagen (" + tokenResponse.error + ")");
        return;
      }
      try {
        const credential = GoogleAuthProvider.credential(null, tokenResponse.access_token);
        await signInWithCredential(auth, credential);
      } catch (err) {
        console.error("[auth] signInWithCredential fehlgeschlagen:", err.code, err.message, err);
        showToast("Anmeldung fehlgeschlagen (" + (err.code || err.message) + ")");
      }
    },
  });
  return tokenClient;
}

googleSigninBtn.addEventListener("click", () => {
  const client = ensureTokenClient();
  if (!client) {
    showToast("Google-Login lädt noch, bitte kurz erneut versuchen.");
    return;
  }
  client.requestAccessToken();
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
      showToast("Sync-Fehler (" + (err.code || err.message) + ")");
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
    showToast("Konnte nicht speichern (" + (err.code || err.message) + ")");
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
      btn.innerHTML = TRACKER_ICONS[tracker.id];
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

  renderMonthProgress(daysInMonth, today);
}

function renderMonthProgress(daysInMonth, today) {
  const isCurrentMonth = today.startsWith(`${viewYear}-${pad2(viewMonth + 1)}`);
  const daysElapsed = isCurrentMonth ? Number(today.slice(-2)) : daysInMonth;

  monthProgressEl.innerHTML = "";

  TRACKERS.forEach((tracker) => {
    let doneCount = 0;
    for (let day = 1; day <= daysElapsed; day++) {
      const key = dateKey(viewYear, viewMonth, day);
      if (monthData[key]?.[tracker.id]) doneCount++;
    }
    const percent = daysElapsed > 0 ? Math.round((doneCount / daysElapsed) * 100) : 0;

    const row = document.createElement("div");
    row.className = "progress-row";

    const label = document.createElement("span");
    label.className = "progress-label";
    label.textContent = tracker.shortLabel;

    const track = document.createElement("div");
    track.className = "progress-track";
    const fill = document.createElement("div");
    fill.className = `progress-fill ${tracker.id}`;
    fill.style.width = `${percent}%`;
    track.appendChild(fill);

    const count = document.createElement("span");
    count.className = "progress-count";
    count.textContent = `${doneCount}/${daysElapsed}`;

    row.appendChild(label);
    row.appendChild(track);
    row.appendChild(count);
    monthProgressEl.appendChild(row);
  });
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

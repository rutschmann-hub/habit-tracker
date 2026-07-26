# Daily Habits

Progressive Web App zum Tracken von vier täglichen Gewohnheiten (Flüssigkeit,
Zucker, Fitness, Gitarre) mit Kalenderansicht, Erinnerungen und Firebase-Backend
(Google Sign-In + Firestore, Echtzeit-Sync, Offline-fähig).

Reines HTML/CSS/JavaScript, kein Build-Schritt, läuft auf GitHub Pages.

## Lokal testen

Firebase Auth (Popup) und Service Worker funktionieren nicht über `file://` –
es wird ein einfacher lokaler Server benötigt:

```bash
cd habit-tracker
python3 -m http.server 8080
```

Dann `http://localhost:8080` im Browser öffnen. `firebase-config.js` muss
lokal vorhanden sein (liegt bereits mit deinen echten Werten im Projekt und
ist in `.gitignore`, siehe unten) – falls sie fehlt, `firebase-config.example.js`
kopieren und mit den Werten aus der Firebase Console (Projekteinstellungen →
Web-App) füllen.

**Wichtig für Google Sign-In:** `localhost` muss in der Firebase Console unter
*Authentication → Settings → Authorized domains* eingetragen sein (ist bei
neuen Projekten standardmäßig der Fall).

## Firestore Security Rules einrichten

In der Firebase Console unter **Firestore Database → Regeln** den Inhalt von
[`firestore.rules`](firestore.rules) einfügen und veröffentlichen. Das ersetzt
den offenen Testmodus und stellt sicher, dass jeder Nutzer nur seine eigenen
Tracking-Daten lesen/schreiben kann (Prüfung über `request.auth.uid`).

## Warum der Firebase Web API-Key committet werden darf

Der `apiKey` in einer Firebase-Web-Config ist kein Geheimnis – er identifiziert
nur, zu welchem Firebase-Projekt der Client spricht. Die eigentliche
Absicherung passiert über:

1. **Firestore Security Rules** (siehe oben) – wer lesen/schreiben darf.
2. **Firebase Authentication** – wer sich überhaupt einloggen kann.
3. **Authorized domains** in der Firebase Console – auf welchen Domains
   Sign-In-Popups funktionieren.

Der Key im Client-Bundle sichtbar zu haben ist bei Firebase-Web-Apps normal
und von Google so vorgesehen. Trotzdem liegt `firebase-config.js` hier aus
Sauberkeits-/Trennungsgründen in `.gitignore` – für GitHub Pages gibt es zwei
Wege:

- **Einfachster Weg:** `firebase-config.js` einfach doch committen (aus
  `.gitignore` entfernen). Unkritisch, siehe oben.
- **Sauberer Weg (hier umgesetzt):** GitHub Actions generiert
  `firebase-config.js` bei jedem Deploy automatisch aus Repository Secrets,
  sodass die Datei nie im Git-Verlauf auftaucht. Siehe nächster Abschnitt.

## GitHub Pages Deployment

Das Repo enthält `.github/workflows/deploy.yml`, das bei jedem Push auf `main`:

1. `firebase-config.js` aus GitHub Secrets erzeugt,
2. die Seite als Pages-Artefakt hochlädt,
3. auf GitHub Pages deployed.

### Einrichtung (einmalig)

1. Repo auf GitHub erstellen und pushen (siehe unten).
2. **Settings → Pages → Build and deployment → Source:** `GitHub Actions`
   auswählen.
3. **Settings → Secrets and variables → Actions → New repository secret** –
   folgende sechs Secrets anlegen (Werte aus deiner Firebase-Config):

   | Secret Name | Wert |
   |---|---|
   | `FIREBASE_API_KEY` | `AIzaSyCTkEuRnH5exvdlEQfV9wNMQatXPNBjlpg` |
   | `FIREBASE_AUTH_DOMAIN` | `habit-tracker-20a65.firebaseapp.com` |
   | `FIREBASE_PROJECT_ID` | `habit-tracker-20a65` |
   | `FIREBASE_STORAGE_BUCKET` | `habit-tracker-20a65.firebasestorage.app` |
   | `FIREBASE_MESSAGING_SENDER_ID` | `735902353896` |
   | `FIREBASE_APP_ID` | `1:735902353896:web:cec481e5e0b7c85514fc5d` |

4. **Wichtig:** In der Firebase Console unter *Authentication → Settings →
   Authorized domains* die GitHub-Pages-Domain eintragen, z.B.
   `<dein-github-username>.github.io` – sonst schlägt Google Sign-In dort fehl.
5. Push auf `main` löst den Workflow aus. Fortschritt unter dem Tab
   **Actions** im Repo verfolgen; die URL erscheint danach unter
   **Settings → Pages**.

### Repo manuell auf GitHub anlegen (gh CLI war hier nicht installiert)

```bash
git add -A
git commit -m "Initial commit: Daily Habits PWA"
```

Dann auf [github.com/new](https://github.com/new) ein leeres Repo `habit-tracker`
anlegen (ohne README/gitignore) und:

```bash
git remote add origin git@github.com:<dein-username>/habit-tracker.git
git branch -M main
git push -u origin main
```

## iPhone-Installation

1. Seite in **Safari** öffnen (nicht Chrome/Firefox – auf iOS nutzen alle
   Browser die WebKit-Engine, aber die "Zum Home-Bildschirm"-Funktion mit
   PWA-Unterstützung ist an Safari gebunden).
2. Teilen-Symbol → **Zum Home-Bildschirm**.
3. App vom Home-Bildschirm aus starten (nicht mehr im normalen Safari-Tab).

### Benachrichtigungen auf iOS

Web-Notifications funktionieren auf iPhone nur unter zwei Bedingungen:

- **Safari 16.4 oder neuer** (iOS 16.4+), und
- die App wurde **zuvor zum Home-Bildschirm hinzugefügt** und wird von dort
  gestartet (im normalen Safari-Tab funktionieren Notifications auf iOS nicht).

Zusätzlich gilt generell (auch auf Desktop/Android): Diese App nutzt keinen
Push-Server, sondern prüft per `setInterval`, ob eine Erinnerung fällig ist.
Das funktioniert nur, solange die App/der Tab geöffnet ist (auch im
Hintergrund-Tab, aber nicht wenn der Browser komplett geschlossen ist). Für
"echte" Hintergrund-Push-Benachrichtigungen wäre ein Backend mit Web Push /
APNs nötig – das ist bewusst nicht Teil dieses Projekts.

## Projektstruktur

```
index.html              App-Shell (Login- und Kalender-Screen)
style.css               Design/Layout
app.js                  Firebase Auth/Firestore, Kalender-Logik, Reminder-Engine
firebase-config.js       Echte Firebase-Config (gitignored, nur lokal)
firebase-config.example.js  Vorlage für firebase-config.js
manifest.json            PWA-Manifest
service-worker.js         Offline-Cache + Notification-Click-Handling
firestore.rules           Security Rules zum Einfügen in die Firebase Console
icons/                    App-Icons (Platzhalter, per Pillow generiert)
.github/workflows/deploy.yml  GitHub Pages Deployment
```

## Neue Tracker oder Reminder ergänzen

- **Tracker:** Eintrag im `TRACKERS`-Array in `app.js` ergänzen und passende
  Akzentfarbe/Klassen in `style.css` (`--accent-*`, `.dot-*`, `.ring-btn[data-tracker="..."]`)
  hinzufügen.
- **Reminder:** Neuen Eintrag im `REMINDER_DEFINITIONS`-Array in `app.js`
  ergänzen (`id`, `title`, `notificationBody`, Default-Zeiten) – UI, Speicherung
  und Scheduling greifen automatisch.

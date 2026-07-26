// Vorlage für firebase-config.js (lokal, wird NICHT ins Git-Repo übernommen).
// Kopiere diese Datei zu firebase-config.js und trage deine echten Werte
// aus der Firebase Console (Projekteinstellungen -> Web-App) ein.
//
// Für das Deployment auf GitHub Pages wird firebase-config.js automatisch
// per GitHub Actions aus Repository Secrets erzeugt (siehe .github/workflows/deploy.yml
// und README.md, Abschnitt "GitHub Pages Deployment").

export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT.firebasestorage.app",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID",
};

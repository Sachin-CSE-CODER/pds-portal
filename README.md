# Smart Ration — Tamil Nadu ePDS Digital Platform

A full-stack Tamil Nadu Public Distribution System (ePDS) prototype featuring 2-step citizen login (Name + Password + Mobile OTP via `ntfy`), mobile-first responsive UI, bilingual English / தமிழ் support, 15-minute Fair Price Shop slot booking (capacity: 3 persons/slot), real-time clock cutoff for past days/slots, persistent booking ledger, and an Admin Management Console.

Repository: `https://github.com/Sachin-CSE-CODER/pds-portal.git`

---

## 💻 Edit & Run on Another PC via GitHub + VS Code

Follow these steps on your second PC to clone, edit, run, and push updates back to GitHub.

### 1. Prerequisites (Install Once on the New PC)
- **[Node.js](https://nodejs.org/)** (v18.11+ or v20+ LTS recommended)
- **[Git](https://git-scm.com/downloads)**
- **[Visual Studio Code](https://code.visualstudio.com/)**

> **Good news:** PostgreSQL and Redis/Memurai are **optional** for development! If they are not installed on the second PC, `server.js` automatically runs in **Smart Fallback Mode** (In-Memory Citizen DB + In-Memory OTP Cache + local `bookings_ledger.json`).

---

### 2. Clone from GitHub & Open in VS Code

Open a terminal (or **VS Code -> Terminal -> New Terminal**) and run:

```bash
git clone https://github.com/Sachin-CSE-CODER/pds-portal.git
cd pds-portal
npm install
code .
```

Or inside VS Code:
1. Press `Ctrl+Shift+P` -> type **`Git: Clone`** -> paste `https://github.com/Sachin-CSE-CODER/pds-portal.git`.
2. Open the cloned `pds-portal` folder.
3. Open VS Code Terminal (`Ctrl+` `) and run `npm install`.

If you want to commit under your identity on the new PC, configure Git once:
```bash
git config --global user.name "Your Name"
git config --global user.email "your-email@example.com"
```

---

### 3. Run & Develop in VS Code

You have three easy ways to run the app inside VS Code:

- **Option A — Watch Mode (Recommended while editing `server.js`):**
  ```bash
  npm run dev
  ```
  Automatically restarts the backend whenever you save `server.js`. Refresh the browser when editing `index.html`.
- **Option B — VS Code Debugger (`F5`):**
  Press **`F5`** (uses `.vscode/launch.json` to start `server.js` in the integrated terminal).
- **Option C — Standard Start / Windows Script:**
  Run `npm start` (any OS) or double-click `run.bat` (Windows).

Then open **`http://localhost:3000`** in your browser.
*(If you preview `index.html` with the **VS Code Live Server** extension on port `5500`, it will also automatically route API calls to `http://localhost:3000/api` as long as `server.js` is running.)*

### Testing on Mobile Over Wi-Fi
1. Start the server (`npm run dev`).
2. Find your PC's local IPv4 address (`ipconfig` on Windows, `ifconfig`/`ip addr` on macOS/Linux).
3. Open `http://<YOUR_PC_IP>:3000` on your phone connected to the same Wi-Fi network.

---

### 4. Push Changes Back to GitHub (from VS Code or Terminal)

Whenever you finish modifying files on the new PC:

**Using VS Code Source Control UI:**
1. Click the **Source Control** icon on the left sidebar (`Ctrl+Shift+G`).
2. Review modified files (for example `index.html` or `server.js`).
3. Enter a commit message and click **Commit** (`✔`).
4. Click **Sync Changes / Push** (`↑`), and sign in with your GitHub account (`Sachin-CSE-CODER`) if prompted.

**Or using Terminal:**
```bash
git status
git add .
git commit -m "Describe your change"
git push origin main
```

### 🔄 Switching Between Two PCs
Always run **`git pull origin main`** (or click **Sync Changes** in VS Code) **before** starting work on either PC so both computers stay up to date without merge conflicts.

---

## 📁 Key Files

```
pds-portal/
├── .vscode/            # VS Code launch config, tasks, settings & recommended extensions
├── index.html          # Bilingual (EN / தமிழ்), mobile-responsive frontend portal
├── server.js           # Express API server, OTP + ntfy push alerts & booking endpoints
├── schema.sql          # Optional PostgreSQL schema & citizen seed data
├── package.json        # Scripts (`start`, `dev`) & Node dependencies
├── .env.example        # Optional environment variable template
├── run.bat             # Windows one-click dependency install & server launcher
├── render.yaml         # Render deployment blueprint
└── vercel.json         # Vercel deployment routing config
```

*(Note: `bookings_ledger.json` is generated locally at runtime and excluded via `.gitignore` so test bookings do not cause Git conflicts across PCs.)*

---

## ⚙️ Optional Environment Setup (PostgreSQL / Redis / CallMeBot)

Copy `.env.example` to `.env` if you want to connect PostgreSQL or Redis on your PC:
- **PostgreSQL (`pds_db`)**: Run `schema.sql` in pgAdmin / `psql` and set `PG_PASSWORD` in `.env`.
- **Redis / Memurai**: Run locally on port `6379` or set `REDIS_URL` in `.env`.
- **ntfy Phone Notifications**: Install the **ntfy** Android/iOS app and subscribe to `tnpds-<10-digit-mobile>` (or open `https://ntfy.sh/tnpds-<10-digit-mobile>` in a browser).

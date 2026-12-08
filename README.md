# FrameCut — AI Live Stream Clipper & YouTube Shorts Auto-Publisher

FrameCut is a full-stack AI video clipping studio built with React, Vite, Express, WebSockets, FFmpeg, and Google Gemini. It captures live streams or uploaded videos, detects high-virality moments, renders crisp 1080×1920 (`9:16`) vertical Shorts with animated lower-third captions, generates unique anime-style thumbnails, optimizes YouTube SEO metadata, and auto-publishes directly to YouTube Shorts.

---

## Hosting Architecture (Where FrameCut Is Hosted)

- **Cloud Host:** **Railway** (Docker VM runtime, `iad` region)
- **Live Production URL:** https://framecut-production.up.railway.app
- **Railway Project / Service:** `framecut-clipper` / `framecut`
- **Container & Build Config:** [`Dockerfile`](./Dockerfile), [`railway.toml`](./railway.toml), and [`.dockerignore`](./.dockerignore)
- **Base Runtime:** `node:22-bookworm-slim` with system `ffmpeg` + `ca-certificates`, Vite production static bundle (`dist/`), and Express + WebSocket server (`tsx server.ts`)
- **Health Check Endpoint:** `GET /api/health`

---

## Database, Auth & Storage Overview

FrameCut currently operates **without an external SQL/NoSQL database** (stateless cloud server + browser-local media pipeline):

1. **Authentication & Identity (Firebase Auth):** Google / YouTube OAuth 2.0 sign-in is powered by Firebase Authentication (`projectId: animesh-3e022`, config in [`firebase-applet-config.json`](./firebase-applet-config.json) or `VITE_FIREBASE_*` build variables).
2. **Client Session & Media Storage (Browser Memory / `sessionStorage`):**
   - Linked YouTube OAuth access tokens are stored in browser `sessionStorage` (`framecut_youtube_auth_session`).
   - Rendered video clips, thumbnails, and `.srt` files are stored in-memory as browser Blob URLs for fast client-side Canvas rendering and direct upload to YouTube.
3. **Server Session & Chunk State (In-Memory `Map`):**
   - Active Twitch OAuth tokens are stored in an in-memory `Map` (`twitchSessions` in [`server.ts`](./server.ts)) keyed by an HTTP-only cookie (`framecut_twitch_sid`).
   - Active HLS stream segments are tracked in `liveChunkFiles` (`Map<string, string>`).
4. **Temporary Transcode Scratch Space (`/tmp`):** FFmpeg `WebM -> MP4` (`libx264` + `aac`) conversions and HLS captures write to ephemeral OS temp directories and are deleted immediately after processing.
5. **Note on Persistence:** Because server state is in-memory and container disk is ephemeral on Railway, restarting the container clears Twitch sessions and temporary HLS chunks. If persistent user accounts, clip history, or scheduled queues are needed later, attach a **Railway PostgreSQL** (or Firestore) database and persist `twitchSessions` and job metadata there.

---

## 13 Key Architecture, Hosting & Database Notes

1. **Production Hosting Platform:** Deployed on Railway (`https://framecut-production.up.railway.app`) using a custom Debian-based Docker container (`node:22-bookworm-slim`).
2. **Database Status:** No external SQL/NoSQL database is provisioned yet; state is divided between Firebase Auth, browser `sessionStorage`/Blobs, and server in-memory `Map`s.
3. **Firebase OAuth Project:** YouTube login uses Firebase project `animesh-3e022`; the live domain `framecut-production.up.railway.app` must be listed in Firebase Console → Authentication → Authorized domains.
4. **In-Memory Twitch Sessions:** `twitchSessions` in `server.ts` lives in RAM (`Map`), meaning Twitch sessions reset whenever Railway redeploys or restarts the container.
5. **Ephemeral Video Processing:** Temporary FFmpeg files are written inside `os.tmpdir()` and cleaned up in `finally` blocks so container storage never fills up.
6. **High-Quality Video Pipeline:** Canvas exports render at `1080×1920` (`16 Mbps`) and server FFmpeg transcodes to H.264/AAC MP4 (`-crf 18`, `-preset medium`, `+faststart`).
7. **Clean Lower-Third Overlay Layout:** Video hook headlines are positioned at 64% vertical height and subtitles at 77% height (20–25% smaller font size) so faces and gameplay remain unobstructed.
8. **AI Anime Thumbnail Generator:** Every generated Short automatically receives a unique `9:16` anime-style thumbnail (radial speed lines, energy sparks, tilted Shonen banner) uploaded via YouTube `thumbnails.set`.
9. **YouTube SEO Suite:** Gemini analysis produces viral titles, multi-paragraph SEO descriptions, 15–25 hashtags, up to 30 Studio keyword tags, pinned comments, and CTAs.
10. **Real-Time Live Monitor:** Rolling capture and server HLS monitoring stream events over WebSockets (`/ws/live-monitor`), with `app.set('trust proxy', 1)` enabled for Railway's HTTPS reverse proxy.
11. **Required Environment Variables:** `GEMINI_API_KEY`, `NODE_ENV=production`, `PORT=3000`, `APP_URL`, and optional `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET` + `VITE_FIREBASE_*` build args.
12. **Secret Hygiene:** `.env` and `.env.local` are strictly excluded by `.gitignore` and `.dockerignore`; use [`.env.example`](./.env.example) as a template only.
13. **Upgrade Path for Persistent DB:** Adding Railway PostgreSQL (`DATABASE_URL`) or Firebase Firestore is the recommended next step if you want multi-device clip history or server-side background job queues.

---

## Run Locally

**Prerequisites:** Node.js 22+

1. Install dependencies:
   ```bash
   npm install --legacy-peer-deps
   ```
2. Copy `.env.example` to `.env.local` and configure `GEMINI_API_KEY` (and optional Firebase/Twitch keys).
3. Start development server:
   ```bash
   npm run dev
   ```
4. Build and run production server locally:
   ```bash
   npm run build
   npm start
   ```

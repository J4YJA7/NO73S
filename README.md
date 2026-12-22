# NO73S — Minimalist Cross-Platform Desktop Notepad

**NO73S** is a lightning-fast, production-ready native desktop notepad built with **Tauri v2**, React, TypeScript, Tailwind CSS, and Rust. It features heavy frosted-glass translucency (vibrancy/acrylic blur), rounded Apple-style UI design, a collapsible sidebar, focus mode, note search, file associations (`.txt` & `.md`), auto-save, and instant packaging into `dist/`.

---

## Project Structure (Single-Folder Rule)
All project files, frontend code, Rust backend (`src-tauri`), assets, scripts, and build artifacts are contained within:
`~/Documents/NO73S` (or `%USERPROFILE%\Documents\NO73S` on Windows)

---

## Getting Started

### 1. Prerequisites
- Node.js (v18+)
- Rust & Cargo (stable)
- Tauri CLI (`cargo tauri` or `@tauri-apps/cli`)

### 2. Development Mode
To run the app in live development mode with hot-reloading:
```bash
cd ~/Documents/NO73S
npm install
npm run tauri dev
```

### 3. Production Build & Packaging (`dist/`)
To compile the production release binary and export testable packaged artifacts into `dist/`:
```bash
cd ~/Documents/NO73S
npm run package
```

The post-build packaging script compiles the app and populates `~/Documents/NO73S/dist/` with:
- **macOS:**
  - `NO73S` (shortcut/symlink pointing to `NO73S.app`)
  - `NO73S.dmg` (Disk Image installer)
  - `NO73S.zip` (ZIP archive of `NO73S.app`)
- **Windows:**
  - Installer (`.exe`/`.msi`), app shortcut, and `NO73S.zip`

---

## Key Features
- **Heavy Frosted Glass / Translucent Blur:** Uses native macOS `NSVisualEffectView` vibrancy and Windows Acrylic/Mica backdrop blur with adjustable opacity.
- **Apple-Style Rounded UI:** Refined dark/light glass theme with smooth pill selections, collapsible sidebar, and expandable toolbar.
- **Focus Mode (`Cmd/Ctrl + D`):** Instantly hides the sidebar for a distraction-free writing canvas.
- **File Operations:** Full support for New (`Cmd+N`), Open (`Cmd+O`), Save (`Cmd+S`), Save As (`Cmd+Shift+S`), and Find (`Cmd+F`), plus `.txt` and `.md` file associations and drag-and-drop.
- **Single-Instance Lifecycle:** Launching secondary instances focuses the existing window or opens requested files instantly.

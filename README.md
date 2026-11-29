<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&height=240&color=0:F1E7D8,100:B96D3D&text=ATELIER&fontSize=76&fontColor=3B2A1E&fontAlignY=38&desc=A%203D%20Visual%20Operating%20System%20for%20Autonomous%20AI%20Teams&descSize=18&descAlignY=60&animation=fadeIn" alt="Atelier banner" width="100%" />

<a href="https://git.io/typing-svg">
  <img src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=500&size=20&duration=3200&pause=900&color=B96D3D&center=true&vCenter=true&width=760&lines=You+are+the+CEO.;Dispatch+a+task+by+text+or+voice.;A+DAG+of+AI+employees+gets+to+work.;They+walk.+They+type.+They+ship+code.;Every+risky+command+waits+for+your+approval." alt="Typing animation" />
</a>

<br/>

![Three.js](https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=three.js&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
<br/>
![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-Stateful_DAGs-2E7D32?style=for-the-badge)
![Docker](https://img.shields.io/badge/Docker-Micro--VMs-2496ED?style=for-the-badge&logo=docker&logoColor=white)
<br/>
![Redis](https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![Qdrant](https://img.shields.io/badge/Qdrant-DC244C?style=for-the-badge)
![Neo4j](https://img.shields.io/badge/Neo4j-008CC1?style=for-the-badge&logo=neo4j&logoColor=white)
![License](https://img.shields.io/badge/License-Proprietary-B96D3D?style=for-the-badge)

<br/>

**[Overview](#-overview) · [Features](#-core-features) · [Architecture](#-architecture) · [Security](#-security-model) · [Quick Start](#-quick-start) · [Structure](#-project-structure) · [Roadmap](#-roadmap)**

</div>

<br/>

<!--
  DEMO SLOT: record a 10-15s screen capture (CEO dispatches a task -> agents walk -> monitors stream logs)
  and drop it at docs/media/demo.gif, then uncomment below.

<p align="center">
  <img src="docs/media/demo.gif" alt="Atelier demo" width="90%" />
</p>
-->

## 🏛️ Overview

**AtelierOS** is an open-source, spatial multi-agent workspace that turns AI task orchestration into an inspectable 3D and 2D headquarters where you operate as the CEO.

Instead of tracking interleaved stdout across terminal tabs, you dispatch goals by text or browser voice (`Web Speech API`) to an in-office **CEO Brain Core**. A Python **FastAPI + LangGraph** backend breaks prompts into dependency-linked role sub-tasks, routes LLM calls across cost-tiered providers via **LiteLLM** (`FAST`, `SMART`, `HEAVY` with live spend telemetry), runs container commands inside ephemeral **Docker Alpine** sandboxes behind human-in-the-loop (HITL) approval gates, and streams live status back onto desk monitors, room boards, and a Command Hub DAG wall display.

> Built for inspecting how multi-agent workflows plan, route, spend, and pause for human approval inside an interactive office environment.

<br/>

## ⚡ The Loop

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#F1E7D8','primaryTextColor':'#3B2A1E','primaryBorderColor':'#B96D3D','lineColor':'#B96D3D','secondaryColor':'#FBF6EE','tertiaryColor':'#FBF6EE'}}}%%
flowchart LR
    A([🎙️ CEO<br/>text or voice]) --> B{{🧠 CEO Brain Core}}
    B -->|LangGraph| C[/DAG Decomposition/]
    C --> D1[🧑‍💻 Agent A]
    C --> D2[🧑‍💻 Agent B]
    C --> D3[🧑‍💻 Agent C]
    D1 & D2 & D3 --> E[🐳 Alpine Micro-VM]
    E -->|dangerous command| F{{🛡️ HITL Approval}}
    F -->|approved| E
    E -->|logs stream| G[🖥️ Desk Monitors<br/>+ Wall Screen]
```

<br/>

## ✨ Core Features

| | Feature | What it does |
|---|---|---|
| 🧠 | **Cognitive Engine** | LangGraph decomposes prompts into role-assigned steps (with zero-key fallback) while LiteLLM routes calls across `FAST`, `SMART`, and `HEAVY` tiers and meters token spend live. |
| 🏢 | **Cinematic 3D HQ** | Switch between a Meshopt GLB 3D headquarters (PBR lighting, ACES Filmic tone mapping, editable furniture) and a Phaser 3 2D pixel-art office with 10 rooms, 18 doors, and roaming pets. |
| 🧑‍💻 | **Living AI Employees** | Agents occupy registered workstations, walk between rooms via BFS waypoint navigation, reflect live execution states (`idle`, `working`, `waiting`, `error`), and open detail modals on click. |
| 🛡️ | **Micro-VM Security (HITL)** | Commands run inside auto-removed Docker Alpine containers (`docker.from_env()`); restricted patterns (`rm -rf`, `DROP TABLE`, `sudo`, `chmod 777`, `DELETE FROM`) pause for CEO modal approval. |
| 🖥️ | **Dynamic Canvas Textures** | Agent desk monitors, per-room activity boards, and the Command Hub DAG wall display stream task steps, status changes, and execution logs over WebSockets. |
| 🗺️ | **Spatial Calibration** | Click-to-map waypoints, brain dais re-anchoring, `ROOM_ZONES` debug overlays, room focus presets, and interactive layout customization with JSON export. |
| 🎙️ | **Voice Command Interface** | Dispatch goals via Chrome `SpeechRecognition` with live frequency-bar feedback, monitor cumulative spend (`GET /analytics/costs`), and export session reports with `jsPDF`. |

<br/>

## 🎬 See It In Action

<div align="center">

### 🧭 2D Plan View
<img src="assets/AtelierOS Pixel 2d.png" alt="Atelier OS 2D view" width="92%" />
<br/><sub>Top-down Phaser 3 office view: 10 reconstructed rooms, doorway circulation, room plaques, and fullscreen focus controls.</sub>

<br/><br/>

### 🏢 3D Cinematic View
<img src="assets/3d-model-atelierOS.png" alt="Atelier OS 3D model view" width="92%" />
<br/><sub>Interactive 3D headquarters: GLB architecture, warm PBR materials, customizable furniture, and AI agents at workstations.</sub>

</div>

<br/>

## 🏗️ Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#F1E7D8','primaryTextColor':'#3B2A1E','primaryBorderColor':'#B96D3D','lineColor':'#B96D3D'}}}%%
flowchart TB
    subgraph FE["Frontend · The 3D Visual OS"]
        direction TB
        UI["React 19 + Tailwind<br/>panels, modals, HITL"]
        ENG["AtelierEngine.ts<br/>vanilla Three.js"]
        UI <--> ENG
    end

    subgraph BE["Backend · The Cognitive Engine"]
        direction TB
        API["FastAPI + WebSocket"]
        LG["LangGraph<br/>orchestration"]
        SB["Docker SDK<br/>Alpine sandbox"]
        API --> LG --> SB
    end

    subgraph MEM["Memory Matrix"]
        direction LR
        R[("Redis<br/>episodic")]
        Q[("Qdrant<br/>semantic")]
        N[("Neo4j<br/>knowledge graph")]
    end

    FE <-->|"ws://127.0.0.1:8000/ws/cognitive"| API
    LG <--> MEM
```

### Frontend

| Layer | Choice | Notes |
|---|---|---|
| Core | React 19, TypeScript, Vite 8, Tailwind CSS, `jsPDF` | Feature-based app (`client/atelier-planner/`), Web Speech voice input, `useGateway` (`:8000`), and optional Bun test server (`server/`, `:8787`) |
| 3D | Vanilla Three.js via `AtelierEngine.ts` (+ Phaser 3 `office2d/`) | Direct WebGL scene-graph control paired with a toggleable 2D pixel-art canvas engine (`OfficeScene.ts` with `Canvas2D` fallback) |
| Theme | Warm Architectural & Dark 2D Pixel | Cream `#F1E7D8` and Terracotta `#B96D3D` in 3D, with dark `.theme-pixel-2d` styling in 2D mode |

### Backend

| Layer | Choice | Notes |
|---|---|---|
| API and I/O | FastAPI + WebSockets + `GET /analytics/costs` | `ws://127.0.0.1:8000/ws/cognitive` with per-connection `asyncio.Queue` outbox and optional `.env` key loading |
| Orchestration | Python + LangGraph + LiteLLM | Stateful `decompose -> execute` graph (`graph.py`) and heuristic tier router (`router.py`) with offline keyword fallback |
| Memory | Redis, Qdrant, Neo4j (`docker-compose.yml`) | Episodic state (Redis), task-role dependency graph (Neo4j), and Qdrant collection lookup (currently MVP 4-D vector / `:memory:` fallback) |
| Sandbox | Docker SDK for Python | Runs safe or CEO-approved commands inside ephemeral `alpine` containers (currently demo-command scoped ahead of Phase 13 CLIs) |

<br/>

## 🛡️ Security Model

Agents never execute commands directly on the host shell. Proposed commands are checked against `is_dangerous()` (`rm -rf`, `DROP TABLE`, `sudo`, `chmod 777`, `DELETE FROM`), pause execution over `/ws/cognitive` until approved or denied in the CEO modal when flagged, and run inside auto-removed Docker `alpine` containers via `docker.from_env()`. In the current prototype (`python_engine/main.py`), QA subtasks intentionally propose a restricted cleanup command (`rm -rf /tmp/test_cache`) while other roles run container inspection theater until real workspace CLI adapters land in Phase 13.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#F1E7D8','primaryTextColor':'#3B2A1E','primaryBorderColor':'#B96D3D','lineColor':'#B96D3D','actorBkg':'#F1E7D8','actorBorder':'#B96D3D','signalColor':'#B96D3D'}}}%%
sequenceDiagram
    autonumber
    participant Agent as 🧑‍💻 Agent
    participant Engine as ⚙️ Python Engine
    participant CEO as 👤 CEO (UI Modal)
    participant VM as 🐳 Alpine Micro-VM

    Agent->>Engine: request command
    Engine->>Engine: classify risk
    alt safe command
        Engine->>VM: execute
        VM-->>Agent: stream logs
    else dangerous (rm -rf, DROP TABLE)
        Engine->>CEO: HITL approval request
        alt approved
            CEO-->>Engine: allow
            Engine->>VM: execute
            VM-->>Agent: stream logs
        else denied
            CEO-->>Engine: deny
            Engine-->>Agent: blocked
        end
    end
```

<br/>

## 🖥️ Desktop App (v1.0 Windows Release)

AtelierOS v1.0 ships as a standalone Windows desktop application built with **Tauri 2 + Rust + Microsoft Edge WebView2** — no Node, Bun, Git, Python, or `localhost` server setup required.

- **Bundled Experience:** Official Starter Workspace v1 (`291` objects, `139` seats) with full 3D Three.js architectural view and Phaser 3 2D pixel-art headquarters running offline via local assets and internal Tauri protocol.
- **Local Persistence:** Persists customized workspaces, backups, and settings in AppData SQLite (`sqlite:atelieros.db`) with schema migrations and automatic corrupt-data quarantine/recovery.
- **Build Installers from Source:**
  ```bash
  cd client/atelier-planner
  bun install
  bun run tauri build
  ```
  Outputs Windows installers under `client/atelier-planner/src-tauri/target/release/bundle/` (`nsis/*-setup.exe` and `msi/*.msi`). See [`docs/release/RELEASE_ACCEPTANCE_REPORT.md`](docs/release/RELEASE_ACCEPTANCE_REPORT.md) for verification reports.

<br/>

## 🚀 Quick Start (Developer / Web Mode)

### Prerequisites

| Requirement | Version / Note |
|---|---|
| Node.js or Bun | Node v18+ or Bun 1.x (`bun.lock` and desktop scripts use Bun) |
| Rust & MSVC (Desktop build only) | Rust 1.90+ (`stable-x86_64-pc-windows-msvc`), Visual Studio C++ Build Tools |
| Python *(Optional Dev Gateway)* | 3.10+ (`python_engine/` optional Phase 13 cognitive gateway — not required for standalone desktop v1.0) |

### 1 · Frontend

```bash
cd client/atelier-planner
npm install
npm run dev
```

Open **http://localhost:5173**

### 2 · Backend

```bash
cd python_engine
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

The WebSocket server listens on **ws://127.0.0.1:8000/ws/cognitive**, with spend telemetry exposed at **http://127.0.0.1:8000/analytics/costs**.

> **Setup notes:** Start the companion services first from the repository root with `docker compose up -d` (task execution writes episodic state to Redis on port `6379`). Also run `pip install fastmcp` inside the Python virtualenv if it is missing—`python_engine/main.py` imports `FastMCP`, which is not yet pinned in `requirements.txt`.

### 3 · Dispatch your first task

1. Confirm the top bar shows the frontend connected to the Python gateway (`:8000`).
2. Click **Dispatch Task** (or **Speak** in Chrome), enter a goal, and optionally toggle between the **3D** and **2D** office views (`F` locks fullscreen frame in 2D).
3. Watch sub-tasks populate the Command Hub DAG screen, desk monitors, and room boards while agents move between rooms.
4. Approve or deny any restricted-command HITL modal that pauses QA execution.

<br/>

## 📂 Project Structure

The frontend (`client/atelier-planner/src/`) uses a **feature-based architecture**, paired with the Python FastAPI/LangGraph orchestration engine in `python_engine/` and local database stack in `docker-compose.yml`.

```text
client/atelier-planner/src/
├── app/
│   └── App.tsx                 # Orchestrator, state management, HITL modals
├── features/
│   ├── canvas/                 # 🎬 The 3D engine
│   │   ├── engine/             #    AtelierEngine, Navigation, ScreenManager, RoomBoards, AgentController
│   │   └── architecture/       #    BuildingLoader, MaterialTheme, SpatialConfig, WorkstationRegistry, RoomFurnisher
│   ├── office2d/               # 🕹️ Phaser 3 & Canvas2D pixel-art headquarters (rooms, assets, pets)
│   ├── workspace/              # 🏢 AI company logic and UI
│   │   ├── components/         #    TopBar, LeftPanel, RightPanel, Modals
│   │   └── hooks/              #    useAtelier, useGateway, useVoice
│   ├── furniture/              # 🪑 3D catalog (catalog, templates, factories/avatars)
│   └── ai-agents/              # 🤖 Types: AgentStatus, Task, DAG steps
└── styles/
    └── index.css               # Tailwind and global CSS variables
```

<details>
<summary><b>🔎 Engine module responsibilities</b></summary>

<br/>

| Module | Responsibility |
|---|---|
| `AtelierEngine.ts` | Scene graph, render loop, lighting, camera bounds, tone mapping |
| `Navigation.ts` | Waypoint graph and BFS pathfinding |
| `ScreenManager.ts` | Canvas textures for desk monitors, system HUD, and Command Hub DAG screen |
| `AgentController.ts` | Agent movement, workstation seating, and status-driven animation |
| `BuildingLoader.ts` | Procedural and Meshopt-compressed GLB building loading |
| `MaterialTheme.ts` | V2 PBR materials via name-based and bounding-box heuristics |
| `SpatialConfig.ts` | Room zoning (`ROOM_ZONES`), brain dais anchor, and camera presets |
| `RoomScanner.ts` | Room-zone bounding visualization and spatial calibration overlays |

</details>

<br/>

## 🗺️ Roadmap

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#F1E7D8','primaryTextColor':'#3B2A1E','primaryBorderColor':'#B96D3D','lineColor':'#B96D3D'}}}%%
timeline
    title Atelier Roadmap
    Phases 0 to 12 (Shipped) : Core AI OS and LangGraph DAGs
                             : Docker micro-VMs and HITL
                             : GLB loaders, PBR theme, workstation registry
                             : Room zoning, calibration, RoomFurnisher
                             : Dynamic canvas textures
    Phase 13 (Next)          : Real CLI adapters
    Phase 14 (Next)          : Navmesh pathfinding
```

### ✅ Shipped (Phases 0–12)

- [x] Core AI OS, LangGraph `decompose -> execute` graph, Docker `alpine` sandboxes, and WebSocket HITL approval flow
- [x] LiteLLM dynamic router (`router.py`) across `FAST` / `SMART` / `HEAVY` tiers with live `cost_update` events and zero-key offline fallback
- [x] Procedural and Meshopt GLB building loaders with V2 PBR material theming
- [x] Manual `WorkstationRegistry` (`USER_DEFAULT_LAYOUT`) and `RoomFurnisher` presets for assigning agents to office desks
- [x] Room zoning (`ROOM_ZONES`), `BRAIN_ANCHOR` spatial calibration, and GLB floor-height syncing
- [x] Dual Phaser 3 2D pixel-art headquarters (`office2d/`) with 10 reconstructed rooms, 18 doors, permanent plaques, animated characters/pets, and locked fullscreen camera mode
- [x] Dynamic canvas textures (`ScreenManager.ts`, `RoomBoards.ts`) streaming status, room logs, and live DAG execution

### 🚧 Up Next

- [ ] **Phase 13 · Real CLI & embedding adapters:** replace demo command synthesis in `python_engine/main.py` with real coding agent CLI runners (`opencode`, `claude`), add `fastmcp` to `requirements.txt`, and upgrade Qdrant lookup from the 4-D MVP placeholder vector to live embeddings
- [ ] **Phase 14 · Navmesh & persisted layout editing:** replace BFS waypoint navigation (`Navigation.ts`) with `@recast-navigation/three` crowd pathfinding and persist interactive furniture layout edits across 2D/3D modes

> **Contributing:** AtelierOS is actively evolving and welcomes open-source contributors. Explore `client/atelier-planner/` or `python_engine/`, verify frontend edits with `bun run typecheck` and `bun run lint` (and `python test_router.py` for backend router changes), and open an issue or pull request for bug fixes, adapter integrations, spatial tools, or docs.

<br/>

## 📄 License

Source code in this repository is licensed under the **MIT License** (see `LICENSE`). Third-party libraries, offline fonts, and visual asset attributions (including LimeZu and The Higalina Vault non-AI-training terms) are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`research/atelieros-2d/asset-license-report.md`](research/atelieros-2d/asset-license-report.md). Bug reports, suggestions, and pull requests are welcome.

<div align="center">

<br/>

<img src="https://capsule-render.vercel.app/api?type=waving&height=120&color=0:B96D3D,100:F1E7D8&section=footer" alt="footer" width="100%" />

<sub>Built with Three.js, LangGraph and a lot of terracotta.</sub>

</div>

# 📊 Ease Data — Enterprise Data Management Platform

Ease Data is an intelligent, high-performance web platform designed to streamline data ingestion, quality profiling, and relationship mapping. Built for speed and reliability, it transforms raw spreadsheets into actionable organizational intelligence.

---

## 🚀 Vision & Core Pillars

### 1. Data Intelligence
Automated quality engines scan every upload, generating **Health Scores** and profiling null density, distinct values, and data consistency in real-time.

### 2. High-Performance Ingestion
Optimized for massive datasets, the ingestion layer uses database-level copy operations and optimized pandas pipelines to process tens of thousands of rows in seconds.

### 3. Relation Contrast Engine
A unique comparison logic that maps relationships between disparate files, identifying matches and discrepancies across phone numbers, emails, and custom identifiers.

### 4. Enterprise Security
Granular audit logging (capturing IP & User-Agent), role-based access control, and automated telemetry for system-wide observability.

---

## 🏗️ System Architecture

```mermaid
graph TD
    User((User)) -->|Uploads File| FE[Ease Frontend]
    FE -->|XHR/Fetch| BE[Flask Backend]
    
    subgraph "Intelligence Engine"
        BE -->|Pandas Profile| IQ[Quality Profiler]
        IQ -->|JSONB| DB[(PostgreSQL)]
    end
    
    subgraph "Security Layer"
        BE -->|Audit Log| AL[Security Audit]
        FE -->|Telemetry| TL[Error Tracker]
        AL --> DB
        TL --> DB
    end
    
    subgraph "Relation Engine"
        BE -->|Context Mapping| RE[Relation Engine]
        RE --> DB
    end
```

---

## 🛠️ Key Features

-   **⚡ Live Viewer**: High-speed data grid with sorting, filtering, and "🏥 Health" insights.
-   **🔗 Relation Contrast**: Compare two files to find overlapping or missing entities instantly.
-   **👥 Admin Center**: Full user management, platform-wide stats, and system telemetry.
-   **🌙 Dynamic Design**: Premium dark/light themes with the Ease Design System.
-   **🌐 Global Search**: Full-text search across all uploaded data rows.

---

## 🛠️ Setup & Installation

### Backend
1.  **Clone & Enter**: `cd backend`
2.  **Environment**: Create a `.env` file with `DB_HOST`, `DB_NAME`, `DB_USER`, and `DB_PASS`.
3.  **Virtual Env**: `python -m venv venv`
4.  **Dependencies**: `pip install -r requirements.txt`
5.  **Run**: `python app.py`

### Frontend
1.  **Host**: Use **VS Code Live Server** (Port 5500 recommended).
2.  **Config**: Ensure `js/config.js` points to your backend URL (Default: `:5000`).

---

## 📜 Technology Stack

-   **Backend**: Flask, PostgreSQL (psycopg2), Pandas.
-   **Frontend**: Vanilla JS, Ease Design System (CSS), Chart.js.
-   **Auth**: JWT-based session security with token expiry.

---

*© 2026 Ease Data Platform · Modernized for Performance.*

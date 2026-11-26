# 🏢 REDDMART Enterprise
### Multi-Branch Digital Timekeeping, QR Attendance, Shift Scheduling & Automated Payroll Platform

**REDDMART Enterprise** is a modern, full-featured Human Resource Information System (HRIS), QR Code Timekeeping, and Philippine Labor Standard Payroll Web Application built with **React 19**, **Vite 8**, **Tailwind CSS**, **Supabase Realtime Cloud Sync**, and a **Go Fiber / Node.js Backend Runner**.

---

## ✨ Key Features

- **🏢 Multi-Branch Enterprise Hierarchy**: Supports a centralized **Super Admin** governing 5 regional branches (`BRANCH-001` to `BRANCH-005`), each managed by a dedicated **Branch Operations Supervisor**.
- **📱 QR Code Timekeeping & Kiosk Mode**:
  - Unique cryptographic employee QR tokens & printable digital ID badges (`qrcode.react`).
  - Live camera QR scanner (`html5-qrcode`) with Web Audio API chime feedback and manual ID fallback.
  - Dedicated full-screen **Entrance Kiosk Terminal** (`/kiosk`) for continuous employee check-in/out.
  - Strict branch isolation: prevents employees from clocking in at unassigned branches.
- **🗓️ Shift Scheduling & Roster Management**: Assign and track Morning, Afternoon, and Graveyard shifts across branches with employee schedule views.
- **🛠️ Attendance Correction Workflow**: Employees can submit DTR discrepancy / missed punch correction requests for Supervisor or Super Admin approval.
- **🪪 Government ID Verification**: Upload, verify, and track employee identification documents (PhilID, Passport, Driver's License, UMID, etc.).
- **💰 Philippine Labor Standard Payroll Engine**:
  - Semi-monthly cutoffs (`1st–15th` and `16th–End of Month`).
  - Automated computation of Basic Pay, Overtime (`1.25x`), Late/Undertime deductions, Allowances, and statutory contributions (**SSS**, **PhilHealth**, **Pag-IBIG**, and **Withholding Tax**).
  - Disbursement status tracking and printable itemized payslips.
- **☁️ Real-Time Cross-Device Cloud Sync**: Powered by **Supabase** (`@supabase/supabase-js`) with real-time broadcast channels and offline-resilient `localStorage` fallback.

---

## 📌 System Architecture & Hierarchy

```text
                    SUPER ADMIN (Global Scope)
                                │
        ┌───────────┬───────────┼───────────┬───────────┐
        ▼           ▼           ▼           ▼           ▼
   BRANCH-001  BRANCH-002  BRANCH-003  BRANCH-004  BRANCH-005
   (Makati HQ)  (BGC Hub)  (Cebu Park) (Davao Ctr) (Ortigas)
        │           │           │           │           │
   Supervisor  Supervisor  Supervisor  Supervisor  Supervisor
        │           │           │           │           │
    Employees   Employees   Employees   Employees   Employees
```

### Strict Architectural Invariants
- **1 Super Admin**: Full enterprise governance across all branches, supervisors, staff, DTR, and consolidated payroll.
- **5 Centrally Managed Branches**: Fixed branch identifiers (`BRANCH-001` to `BRANCH-005`).
- **1 Active Supervisor per Branch**: Strictly scoped to their assigned branch's employees, shifts, DTR, and payroll.
- **Employee Self-Service Portal**: Employees can view their personal dashboard, digital QR badge, shift schedule, DTR logs, attendance corrections, and payslips.

---

## 🛠️ Tech Stack

- **Frontend**: React 19, React Router DOM 7, Tailwind CSS 3, Lucide React Icons, Recharts, `date-fns`
- **QR Engine**: `qrcode.react` (Badge Generation) & `html5-qrcode` (Camera Scanner)
- **Cloud Database & Realtime Sync**: Supabase (`@supabase/supabase-js`)
- **Backend Service**: Go (`GroceryBackend-main`) with Node.js Runner & Fallback Server (`server.js`)
- **Build Tool & Linter**: Vite 8, Oxlint

---

## 🚀 Getting Started

### Prerequisites
- **Node.js** (v18+ recommended)
- **npm** (v9+ recommended)
- *(Optional)* **Go** (1.21+) if compiling the Go backend from source

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Create or verify the `.env` file in the root directory:
```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
VITE_ENABLE_SUPABASE_SYNC=true
```

### 3. Run the Application Locally

Start the **Frontend (Vite Dev Server)**:
```bash
npm run dev
```
- Opens at: `http://localhost:5173`

Start the **Backend Server** (Go binary runner / Node HTTP fallback on port `8080`):
```bash
npm start
```
- Runs at: `http://localhost:8080` (proxied automatically via `/api` and `/storage` in `vite.config.js`)

### 4. Build for Production
```bash
npm run build
npm run preview
```

---

## 📂 Project Structure

```text
redmart-enterprise/
├── GroceryBackend-main/     # Go backend source & precompiled binary
├── public/                  # Static assets
├── src/
│   ├── components/          # Layout, navigation, and shared UI components
│   ├── context/             # AuthContext & DataContext (state + Supabase sync)
│   ├── data/                # Seeded branches, users, employees, shifts (mockData.js)
│   ├── pages/
│   │   ├── admin/           # Super Admin Dashboard, Branch & Supervisor Management
│   │   ├── auth/            # Login Page & Full-screen Entrance Kiosk (/kiosk)
│   │   ├── corrections/     # DTR Attendance Correction requests & approvals
│   │   ├── dtr/             # Daily Time Record logs, filters & manual entry
│   │   ├── employee/        # Employee Self-Service (Dashboard, QR, Schedule, Payslips)
│   │   ├── employees/       # Employee Directory, Onboarding & ID Verification
│   │   ├── payroll/         # Payroll computation, disbursements & printable payslips
│   │   ├── qr/              # QR Code Center & bulk badge printing
│   │   ├── reports/         # Analytics & branch attendance/payroll reports
│   │   ├── settings/        # Account & system preferences
│   │   ├── shifts/          # Shift Scheduling & assignment module
│   │   └── supervisor/      # Branch Supervisor Dashboard & QR Scanner
│   ├── routes/              # Role-protected routing (AppRoutes.jsx)
│   ├── security/            # SessionGuard & access control helpers
│   ├── services/            # Supabase client & real-time broadcast handlers
│   └── utils/               # Payroll formulas, date helpers & formatters
├── server.js                # Backend launcher (runs Go binary or Node HTTP fallback)
├── supabase-schema.sql      # PostgreSQL schema for Supabase tables
└── vite.config.js           # Vite server & API proxy configuration
```

---

## 🗄️ Supabase Database Setup

To set up your own Supabase project:
1. Open the **SQL Editor** in your Supabase dashboard.
2. Run [`supabase-schema.sql`](supabase-schema.sql) to create the `branches`, `users`, `employees`, `attendance_logs`, and `disbursements` tables.
3. If migrating an existing instance, refer to [`supabase-migration-fix.sql`](supabase-migration-fix.sql).

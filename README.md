# TCG Application Portal

Triton Consulting Group's recruitment portal. Applicants submit applications, and the board reviews them in an admin dashboard.

> **These docs describe `main` as of November 30, 2026.** Open pull requests change parts of the app, including recruitment rounds and grading, admin settings, email and CI. Update the docs when they merge.

**New to the project? Start with the [first-day setup guide](SETUP.md).**

## How it fits together

| Part | Technology | Folder or service |
| --- | --- | --- |
| Website | React (Create React App), Chakra UI | `frontend/`, hosted on Vercel |
| API | Node.js, Express, Mongoose | `backend/`, hosted on Railway |
| Database | MongoDB | MongoDB Atlas |
| File uploads | Multer | AWS S3 (local disk when S3 is not configured) |
| Sign-in | Google through Firebase | The backend verifies each Firebase ID token |

```
tcg-application-portal/
├── frontend/       website
├── backend/        API: config/, middleware/, models/, routes/, services/, utils/, scripts/
├── loadtest/       local load tests
├── SETUP.md        first-day setup guide
└── README.md
```

## Settings

Each app has an example file that lists its settings: [`backend/.env.example`](backend/.env.example) and [`frontend/.env.example`](frontend/.env.example). Copy each to `.env` in the same folder. Production values are set in the hosting services, never in the repository.

## Common commands

| Command | Run from | What it does |
| --- | --- | --- |
| `npm run install:all` | main folder | Installs all app packages |
| `npm run dev` | main folder | Starts the backend and website together |
| `npm test` | `backend/` | Backend tests |
| `CI=true npm test -- --watchAll=false` | `frontend/` | Frontend tests |
| `npm run build` | main folder | Production build of the website |

See also [`backend/scripts/README.md`](backend/scripts/README.md) for admin and data scripts.

## Case Night Assignment System

The application includes a comprehensive case night assignment system that automatically groups applicants based on their preferences and manages the entire case night logistics.

### Configuration

Time slots, the displayed date, group size and the maximum number of groups per slot are in [`backend/config/caseNightConfig.js`](backend/config/caseNightConfig.js). Slot IDs (`A`, `B`, `C`) are what applications store, so change a slot's time label rather than its ID.

### Running Case Group Assignments

#### Step 1: Assign Groups
```bash
cd backend
node scripts/assignCaseGroups.js
```

This script previews by default; add `--apply` to save. It:
- Groups only applicants with status "Case Night - Yes"
- Keeps Tech and Non-Tech in separate groups
- Makes groups of 4, using groups of 3 only when needed
- Backs up the assignments it replaces
- Prints every group and anyone who couldn't be placed

Super admins can do the same from the consultant page: **Build Case Groups** (preview, then confirm) and **Case Groups** (add, move or remove people by hand).

#### Step 2: Export Assignments
```bash
cd backend
node scripts/exportCaseGroups.js
```

This creates a CSV file in `backend/exports/` with:
- Candidate type (Tech/Non-Tech)
- Time slot and group number
- Applicant details (name, email, major, etc.)
- Assignment metadata

### API Endpoints

The system provides several API endpoints for managing case groups. All of them require a signed-in admin (`Authorization: Bearer <Firebase ID token>` for an active admin):

- `GET /api/case-groups/assignments` - Get all assignments
- `GET /api/case-groups/summary` - Get assignment summary statistics
- `GET /api/case-groups/export` - Download CSV export
- `GET /api/case-groups/unassigned` - Get applications without assignments
- `GET /api/case-groups/groups/:candidateType/:timeSlot/:groupNumber` - Get specific group members

### Frontend Integration

#### Associate Portal
The associate portal now includes:
- **Export button** in the top navigation
- **Case night availability** displayed in application detail modals
- **Real-time export** functionality with progress indicators

#### Application Details Modal
When viewing individual applications, associates can see:
- Case night time slot preferences
- Visual badges for each available time slot
- Clear time labels (e.g., "6:00 PM-7:00 PM")

### Export Format
The CSV export includes:
- Candidate Type (Tech/Non-Tech)
- Time Slot
- Group Number and Group ID
- Applicant Name, Email, Major, Student Year
- Applied Before status and Assignment Status
- Assignment timestamp

Exports contain applicant data. `backend/exports/` is ignored by Git; don't share the files outside the portal's authorized users. To run scripts against another database, see [`backend/PRODUCTION_EXPORTS.md`](backend/PRODUCTION_EXPORTS.md).

## Application Window

[`backend/config/deadlineConfig.js`](backend/config/deadlineConfig.js) sets when applications open and close:

| Setting | Meaning |
| --- | --- |
| `isActive` | Whether the server enforces the window |
| `applicationStart` | When applications open (ISO 8601 with time zone) |
| `applicationDeadline` | When applications close (ISO 8601 with time zone) |
| `preStartMessage`, `message` | Text shown before opening and after closing |

The server refuses submissions and edits outside the window. For a new cycle, update the two dates and messages, then deploy. For local testing, see step 6 of the [setup guide](SETUP.md#6-allow-test-applications).

## Contributing

Create a branch from the latest `main`, run the tests, and open a pull request. See [Making a change](SETUP.md#making-a-change). If you delete code on purpose and `removed-code/` exists, add a record there.

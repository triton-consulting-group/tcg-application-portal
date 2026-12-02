# First-day setup

How to run the portal on your own computer. Local work never needs the production database or production keys.

## Before you start

- Sign the team NDA. It is required before you get access to the repository, production database or any club service.
- Never use real applicant data for testing. Use made-up applicants, or data with applicant information removed.
- This repository is public. Never commit settings files, passwords, keys, exports or applicant files.

## 1. Install the tools

| Tool | Notes |
| --- | --- |
| Git | |
| Node.js 22 | The server runs on Node 22 (`engines` in `package.json`, and `.nvmrc`). Run `nvm use` to switch. |
| MongoDB Community Server | Runs the local database. See [MongoDB's install guide](https://www.mongodb.com/docs/manual/administration/install-community/). |

## 2. Get the code and packages

```bash
git clone https://github.com/triton-consulting-group/tcg-application-portal
cd tcg-application-portal
npm run install:all
```

## 3. Add your settings

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Sign-in uses Google through Firebase. Ask your tech lead for the Firebase web app settings of the project to develop against, then:

- put the project ID in `FIREBASE_PROJECT_ID` in `backend/.env`
- fill in the `REACT_APP_FIREBASE_*` values in `frontend/.env`

Both must point to the same Firebase project. Leave the AWS values blank so uploads stay on your computer.

## 4. Start the app

Make sure MongoDB is running, then from the main folder:

```bash
npm run dev
```

- Website: http://localhost:3000
- Backend health check: http://localhost:5002/health

The backend allows the website only from `http://localhost:3000`, so keep that port.

## 5. Make yourself a local super admin

With your local database running:

```bash
cd backend
node scripts/createSuperAdmin.js you@example.com "Your Name"
```

Use the Google account you sign in with. First check that `MONGO_URI` in `backend/.env` points to your **local** database. Then sign in at http://localhost:3000/admin-login.

## 6. Allow test applications

The application window in `backend/config/deadlineConfig.js` is probably closed. To submit a test application, change these **on your computer only**, then restart the backend:

```js
isActive: false,
applicationStart: null,
applicationDeadline: null,
```

All three matter: with only `isActive` off, the website still treats the deadline as passed and disables Submit. **Do not commit this change.**

## 7. Run the tests

```bash
cd backend && npm test
cd ../frontend && CI=true npm test -- --watchAll=false
npm run build
```

On `main` as of November 30, 2026, one frontend test suite (`src/App.test.js`) fails to load; the other tests pass. For load testing, see `loadtest/`.

## Making a change

1. Start a new branch from the latest `main`: `git fetch origin && git switch --no-track -c your-branch-name origin/main`
2. Make your change and run the tests.
3. Commit, push and open a pull request into `main`.
4. Get it reviewed before merging.

## Common problems

| Problem | Check |
| --- | --- |
| Backend exits with "Error connecting to MongoDB" | MongoDB is running and `MONGO_URI` is correct |
| Sign-in fails or admin pages say you are not authorized | Both Firebase project IDs match, and you completed step 5 |
| "Applications are closed" | Step 6 |
| A `frontend/.env` change has no effect | Restart `npm start` |

# TCG Application Portal - Scripts Directory

## 📁 Overview
This directory contains utility scripts for the TCG Application Portal backend.

## 🚀 Essential Scripts

### `createSuperAdmin.js`
**Purpose**: Creates the initial super admin user for the application
**Usage**: 
```bash
node scripts/createSuperAdmin.js
```
**When to run**: Once during initial setup or when you need to create/update the super admin

## 🔧 Migration Scripts (One-time Use)

- `addStatusHistory.js` - Adds status history to existing applications
- `fixStatusHistory.js` - Fixes status history issues

## 🎯 For Collaborators

### Production Setup
1. Run `node scripts/createSuperAdmin.js` to set up the super admin
2. All other scripts are optional and for development/testing

### Development
- For load testing, see [`loadtest/README.md`](../../loadtest/README.md)
- Migration scripts are for one-time data fixes

## 📈 Current System Status

- **Total Applications**: 626
- **Pagination**: 30 applications per page
- **Total Pages**: 21
- **Performance**: Optimized for 300+ applications
- **Features**: First/Last pagination buttons, search, filtering

## 🔄 Recent Updates

- Added First/Last pagination buttons
- Fixed frontend to show all 626 applications
- Implemented client-side pagination with 30 apps per page
- Added comprehensive testing scripts
- Optimized database connections and rate limiting 
# P-12: dead code removal

Restore from commit `7f082fb73da23d4028f420d32fbcf2a91e2047db`.

## Files

All paths are in `frontend/src/`. Nothing reachable from `index.js` or the tests imported them.

| Files | Notes |
| --- | --- |
| `Pages/SuccessPage.js`, `Pages/ApplicationComponents/ApplicationClosed.js`, `Pages/ApplicationComponents/ApplicationForm.js` | Pages and components the app did not load |
| `Pages/ApplicationComponents/TestChakraComponents.js` | Empty |
| `App.css`, `Pages/Home/Homepage.css`, `logo.svg` | Not imported |
| `components/ui/`: `avatar.jsx`, `dialog.jsx`, `field.jsx`, `input-group.jsx`, `popover.jsx`, `slider.jsx`, `tooltip.jsx` | Not imported |
| `components/ui/`: `checkbox.jsx`, `radio.jsx` | Only imported by `ApplicationForm.js` |

`dialog.jsx` and `popover.jsx` import `close-button.jsx`, which is still in the repo. `ApplicationForm.js` imports `checkbox.jsx` and `radio.jsx`, so restore all three together.

Example:

```bash
git restore --source=7f082fb -- frontend/src/components/ui/tooltip.jsx
```

## Debug boxes

Two "Debug Info" boxes were removed from `Pages/ApplicationComponents/ApplicationViewEdit.js`, on the error screen and the "No application found" screen. They showed users the signed-in email, the email in the page address and the server URL. To see the old code:

```bash
git show 7f082fb:frontend/src/Pages/ApplicationComponents/ApplicationViewEdit.js
```

Copy back only what you need. Restoring the whole file would undo later changes.

## Kept on purpose

- `components/ui/drawer.jsx` and `close-button.jsx`: unused when this was removed, but open pull requests for the phone navbar import them.
- `backend/config/emailConfig.js`: used by `backend/scripts/testEmail.js` and planned email work.

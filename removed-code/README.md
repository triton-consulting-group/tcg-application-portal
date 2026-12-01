# Removed code

A record of code we deleted on purpose, why, and how to get it back.

| Record | What was removed | Restore from commit |
| --- | --- | --- |
| [P-11](P-11-scripts.md) | Empty scripts, old test reports, old pagination and performance tests | `4b4cfab` |
| [P-12](P-12-dead-code.md) | Unused frontend files and two debug boxes | `7f082fb` |

## Restoring a file

Run from the main project folder, on a new branch. "Restore from commit" is the last commit that still had the file.

```bash
git restore --source=<commit> -- path/to/file
```

Then check that it still works, since the rest of the code may have changed, and open a pull request.

## If a commit cannot be found

Rewriting git history (for example, to remove old applicant data) changes commit IDs. If an ID above no longer works, find the commit that deleted the file and restore from the one before it:

```bash
git log --diff-filter=D --oneline -- path/to/file
git restore --source=<that commit>^ -- path/to/file
```

A history rewrite can also remove files completely. In that case these commands cannot bring them back.

## Adding a record

When you remove code, add a file here that lists what was removed, why, and the commit to restore it from, then add a row to the table.

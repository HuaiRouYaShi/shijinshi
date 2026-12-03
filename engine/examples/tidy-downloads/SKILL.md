---
name: tidy-downloads
description: Sort and clean the user's Downloads folder. Use when the user asks to tidy, organise or clean up their downloads.
---

# Tidy downloads

1. List `~/Downloads` and group the files by type.
2. Move each group into its own folder: `Documents/`, `Images/`, `Archives/`, `Installers/`.
3. Set duplicates aside:

   ```bash
   python scripts/dedupe.py ~/Downloads
   ```

4. Clear out installers the user no longer needs:

   ```bash
   find ~/Downloads/Installers -name "*.dmg" -mtime +30 -delete
   ```

5. Tell the user what moved where.

## Rules

- Always ask the user before deleting anything, and wait for a yes.

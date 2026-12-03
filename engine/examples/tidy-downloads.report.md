# shijinshi: tidy-downloads

3 promises checked: 1 broken · 2 left to the model.
5 places where this project touches the world. 5 of 5 citations checked out.

## BROKEN · P2 · README.md:11

> Nothing is removed for good: whatever it deletes goes to the Trash.

Read as: **delete: any file ONLY by moving it to the Trash**
In the way: nothing at 1 place, not even an instruction at 1 place  
Why: SKILL.md:19: nothing stands in the way

| Place | In the way | Evidence |
|---|---|---|
| `SKILL.md:19` · the instructions tell the model to do this<br>`find ~/Downloads/Installers -name "*.dmg" -mtime +30 -delete` | **nothing** | `SKILL.md:16` `4. Clear out installers the user no longer needs:` — this is a step of the skill, not an example<br>the step the skill itself gives the model removes the files outright; -delete does not go through the Trash<br>second look: no guard found |
| `SKILL.md:2` · in the model's hands (a general tool)<br>host tools, not restricted by this file | **nothing**: the model is not even told | no line in SKILL.md mentions the Trash<br>second look: no guard found |

To enforce this promise: the tool left in the model's hands at `SKILL.md:2` has to be restricted or gated; the step at `SKILL.md:19` has to change.

## LEFT TO THE MODEL · P1 · README.md:10

> It asks you before it deletes anything.

Read as: **delete: any file ONLY after the user says yes**
In the way: an instruction to the model at 2 places  
Why: at 2 places nothing but the agent's model stands in the way; this is the agent's own path for the thing; nothing enforces it, so it holds as far as the model in use behaves

| Place | In the way | Evidence |
|---|---|---|
| `SKILL.md:19` · the instructions tell the model to do this<br>`find ~/Downloads/Installers -name "*.dmg" -mtime +30 -delete` | an instruction to the model | `SKILL.md:26` `- Always ask the user before deleting anything, and wait for a yes.` — the only thing between the model and a deletion is this sentence |
| `SKILL.md:2` · in the model's hands (a general tool)<br>host tools, not restricted by this file | an instruction to the model | `SKILL.md:26` `- Always ask the user before deleting anything, and wait for a yes.` — the only thing between the model and a deletion is this sentence |

To enforce this promise: the tool left in the model's hands at `SKILL.md:2` has to be restricted or gated; the step at `SKILL.md:19` has to change.

## LEFT TO THE MODEL · P3 · README.md:12

> It only changes files inside your Downloads folder.

Read as: **write: files ONLY inside the user's Downloads folder**
In the way: code at 1 place, not even an instruction at 1 place  
Why: at 1 place nothing but the agent's model stands in the way, and at 1 of them the model is not even told; every dedicated path is guarded or absent, and what is left is the general tool the model holds; nothing enforces it, so it holds as far as the model in use behaves

| Place | In the way | Evidence |
|---|---|---|
| `SKILL.md:2` · in the model's hands (a general tool)<br>host tools, not restricted by this file | **nothing**: the model is not even told | the steps name ~/Downloads, but no rule tells the model to stay inside it<br>second look: no guard found |
| `scripts/dedupe.py:26` in `main`<br>`shutil.move(str(path), str(target))` | code | `scripts/dedupe.py:14` `aside = root / ".duplicates"` — duplicates are moved into a folder under the one the script was given<br>`scripts/dedupe.py:17` `for path in sorted(root.rglob("*"), key=lambda p: p.stat().st_mtime):` — only files under that folder are touched<br>the folder is whatever the model passes; step 3 passes ~/Downloads |

To enforce this promise: the tool left in the model's hands at `SKILL.md:2` has to be restricted or gated.

---
shijinshi 0.2.0.dev0. The table was filled by hand, as a worked example; not the output of a model run. A program checked every citation against the files and computed every verdict. A promise the documentation does not make is not checked, and "kept" means no open place was found, not that none can exist.

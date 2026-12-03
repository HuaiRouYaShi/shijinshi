# Full data

This folder keeps the summary tables, answer keys, labels, `projects/`, `scenarios/` and a few sample raw runs. The full raw runs are in the release asset `shijinshi-research-runs.tar.gz`:

- the engine's runs for the 63 planted copies (`planted/tool/`; only Q3-01 stays here) and for the 18 edited copies (`planted/edits/tool/`);
- the engine's runs for the 45 public projects (`field/runs/`; only N1-12, claw-shell, stays here);
- the model runs (`runs/api/`, `runs/open/`; four sample runs stay here).

5,390 files, about 240 MB unpacked, 40 MB packed. The archive contains only files that are not in this repository.

Download and extract it from the repository root (paths inside start with `research/`):

    curl -L -o shijinshi-research-runs.tar.gz https://github.com/HuaiRouYaShi/shijinshi/releases/download/v0.1.0/shijinshi-research-runs.tar.gz
    echo "4eecc4283b2568d7127e1c619b36b1e967d493005e21436cde0d0d72d5363582  shijinshi-research-runs.tar.gz" | shasum -a 256 -c
    tar -xzf shijinshi-research-runs.tar.gz

sha256: `4eecc4283b2568d7127e1c619b36b1e967d493005e21436cde0d0d72d5363582`

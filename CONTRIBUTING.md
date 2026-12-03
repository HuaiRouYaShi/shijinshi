# Contributing

Thanks for helping. Issues and pull requests are welcome in English or Chinese.

## Ways to help

- **A wrong verdict.** If Shijinshi calls a promise broken, kept or left to the model and you think it is wrong, open
  an issue with the "Wrong verdict" template: the project (URL and commit), the promise sentence, and the place.
- **A missed place.** Places are found by patterns in `engine/src/shijinshi/lexicon.py`. A call that sends, writes,
  deletes, runs commands or calls a model and is not listed is a good first contribution, with a test.
- **New hosts and languages.** Support for more agent hosts and languages is welcome; please open an issue first.

## Development

Engine (no model and no network needed for the tests):

```bash
cd engine
pip install -e .
python -m pytest
```

Web platform: see `web/README.md` for install, run and test commands.

## Pull requests

- Keep a pull request to one change, with tests for behavior changes.
- Run the engine tests (and the web tests if you touched `web/`) before opening it.
- Do not commit keys, `.env` files, or code copied from projects you checked.
- By contributing you agree that your contribution is licensed under Apache-2.0 (code) or CC BY 4.0 (data and
  documentation), as the rest of the repository.

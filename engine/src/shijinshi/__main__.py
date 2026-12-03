"""`python -m shijinshi` is the same as the `shijinshi` command."""
import sys

from .cli import main

sys.exit(main())

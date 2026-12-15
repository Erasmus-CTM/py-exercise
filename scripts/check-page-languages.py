#!/usr/bin/env python3
"""Fail when a page would be sent to Jupyter by newer Quarto.

Newer Quarto (checked with 1.11.9) reads every fence of the form ```{name ...} as a code cell in the language `name`, where the
name is cut at the first character that is not a letter, digit, underscore or dot: `{math-exercise}` is read as the language `math`.
A page with such a fence and without `engine: markdown` in its own front matter goes to Jupyter and fails to render where Jupyter
is not installed. The dot form `{.math-exercise}` is a class, which no Quarto reads as a language.

This script takes the pages of the repository (every tracked .qmd outside tests/ whose file and folder names do not start with an
underscore, which are included parts), expands `{{< include >}}`, applies Quarto 1.11.9's own regular expression and reports each
page that has a match and no `engine: markdown`.

Usage: python scripts/check-page-languages.py [page.qmd ...]
"""
import pathlib
import re
import subprocess
import sys

# languagesWithClasses, core/pandoc/pandoc-partition.ts, Quarto 1.11.9.
LANGUAGE = re.compile(r'^[\t >]*```+\s*\{([a-zA-Z][a-zA-Z0-9_.]*)([^}]*)?\}\s*$', re.M)
INCLUDE = re.compile(r'\{\{<\s*include\s+(\S+?)\s*>\}\}')
ROOT = pathlib.Path(__file__).resolve().parents[1]


def expand(path, depth=0):
    text = path.read_text(encoding='utf-8')
    if depth > 10:
        return text

    def part(match):
        for base in (path.parent, ROOT):
            target = base / match.group(1)
            if target.is_file():
                return expand(target, depth + 1)
        return ''
    return INCLUDE.sub(part, text)


def front_matter(text):
    if not text.startswith('---'):
        return ''
    end = text.find('\n---', 3)
    return text[3:end] if end > 0 else ''


def offending(path):
    """The languages newer Quarto would find in the page, when the page does not set its own engine to markdown."""
    text = expand(path)
    if re.search(r'^engine:\s*markdown\s*$', front_matter(text), re.M):
        return []
    return sorted({match.group(1).lower() for match in LANGUAGE.finditer(text)})


def pages():
    names = subprocess.run(['git', 'ls-files', '*.qmd'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    return [ROOT / name for name in names
            if not name.startswith('tests/') and not any(part.startswith('_') for part in pathlib.PurePath(name).parts)]


def main(argv):
    failed = False
    for page in [pathlib.Path(name).resolve() for name in argv] or pages():
        languages = offending(page)
        if languages:
            failed = True
            print(f'{page.relative_to(ROOT)}: newer Quarto reads {", ".join(languages)} as code languages and sends the page to Jupyter; '
                  'write the blocks in the dot form ({.math-exercise}, {.py-exercise}) or set `engine: markdown` in the page.')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))

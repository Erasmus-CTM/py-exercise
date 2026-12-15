"""scripts/check-page-languages.py: a page that newer Quarto would send to Jupyter is reported."""
import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('check_page_languages', ROOT / 'scripts' / 'check-page-languages.py')
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class PageLanguageTests(unittest.TestCase):
    def folder(self):
        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder, True)
        return folder

    def page(self, text, name='page.qmd', folder=None):
        folder = folder or self.folder()
        path = folder / name
        path.write_text(text, encoding='utf-8')
        return path

    def test_hyphenated_old_form_is_reported_with_the_language_newer_quarto_reads(self):
        self.assertEqual(check.offending(self.page('---\ntitle: t\n---\n\n```{math-exercise}\nx\n```\n')), ['math'])
        self.assertEqual(check.offending(self.page('```{py-exercise}\nx\n```\n')), ['py'])
        self.assertEqual(check.offending(self.page('```{pyodide-python}\nx\n```\n')), ['pyodide'])

    def test_dot_form_and_other_classes_are_not_reported(self):
        self.assertEqual(check.offending(self.page('```{.math-exercise}\nx\n```\n\n```{#a .py-exercise key=v}\nx\n```\n```{.jsxgraph}\n```\n')), [])

    def test_engine_markdown_in_the_front_matter_clears_the_page(self):
        self.assertEqual(check.offending(self.page('---\nengine: markdown\n---\n\n```{math-exercise}\nx\n```\n')), [])
        # The setting counts in the front matter only.
        self.assertEqual(check.offending(self.page('---\ntitle: t\n---\n\nengine: markdown\n\n```{math-exercise}\nx\n```\n')), ['math'])

    def test_blocks_of_included_parts_count_for_the_page(self):
        folder = self.folder()
        (folder / '_part.qmd').write_text('```{py-exercise}\nx\n```\n')
        page = self.page('---\ntitle: t\n---\n\n{{< include _part.qmd >}}\n', folder=folder)
        self.assertEqual(check.offending(page), ['py'])
        page.write_text('---\nengine: markdown\n---\n\n{{< include _part.qmd >}}\n')
        self.assertEqual(check.offending(page), [])

    def test_the_pages_of_this_repository_are_clean(self):
        self.assertEqual(check.main([]), 0)


if __name__ == '__main__':
    unittest.main()

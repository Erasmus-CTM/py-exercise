"""Run an exercise's model answer and typical mistakes in native Python at render time.

py-exercise.lua starts this file when an exercise has `## RIGHT ##` / `## WRONG ##` sections after
`## TESTS ##`. It reads one JSON request on stdin and writes one JSON answer on stdout.

The checks are the ones the browser runs: `violations` and `run` are read from the Python text that
py-exercise.js installs in Pyodide (MODULE_PY), so a model answer is judged exactly as a learner's
answer is, with the same `check(...)` in the tests (its messages are the English ones built into MODULE_PY).
This file is also imported by tests/test_example_checks.py (browser_python, browser_module).

Request:  {"exercises": [{"label": "...", "forbidden-imports": [...], "forbidden-keywords": [...],
                          "tests": "...", "right": "..." or null, "wrong": ["...", ...],
                          "learner-check": true when the starter defines check (absent otherwise)}]}
Answer:   {"results": [{"label": "...", "skipped": "numpy" or null, "problems": ["...", ...]}]}
          or {"error": "..."} when the request could not be read.
"""
import ast
import contextlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import threading
import types
from pathlib import Path

RUNTIME_FILE = Path(__file__).resolve().parent / 'py-exercise.js'
TIME_LIMIT = 60  # seconds for one answer
MAX_STDOUT = 8 * 1024 * 1024  # bytes of output read from one answer before it is stopped
MAX_STDERR = 64 * 1024  # bytes of error output kept (the end of it)

# English texts for what `violations` and `run` report; the page shows the learner's language instead.
MESSAGES = {
    'forbidden_import': "Forbidden import: '{}'",
    'forbidden_function': "Forbidden function: '{}'",
    'forbidden_method': "Forbidden method: '.{}'",
    'forbidden_keyword': "Forbidden keyword: '{}'",
    'assertion_failed': 'Assertion failed',
    'test_error': 'Error: {}',
    'syntax_error': 'Syntax error in tests: {}',
}


def browser_python(name, runtime=RUNTIME_FILE):
    """Return a Python snippet embedded in py-exercise.js as an array of JS string lines."""
    text = Path(runtime).read_text(encoding='utf-8')
    found = re.search(r'var ' + name + r" = \[\n(.*?)\n\s*\]\.join\('\\n'\);", text, re.S)
    if not found:
        raise RuntimeError('%s was not found in %s (did its format change?)' % (name, runtime))
    body = found.group(1)
    return '\n'.join(ast.literal_eval(line.strip().rstrip(',')) for line in body.splitlines() if line.strip())


def browser_module(runtime=RUNTIME_FILE):
    """The private module py-exercise.js installs in Pyodide (MODULE_PY)."""
    module = types.ModuleType('_ctm_py_exercise')
    exec(browser_python('MODULE_PY', runtime), module.__dict__)
    return module


def imported_modules(*sources):
    """Top-level names of the modules that the given code imports (code that does not parse adds none)."""
    names = set()
    for source in sources:
        try:
            tree = ast.parse(source or '')
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names.update(alias.name.split('.')[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                names.add(node.module.split('.')[0])
    return names


def missing_modules(names):
    missing = []
    for name in sorted(names):
        try:
            found = importlib.util.find_spec(name) is not None
        except (ImportError, ValueError):
            found = False
        if not found:
            missing.append(name)
    return missing


def judge(module, exercise, code):
    """Grade `code` as the page would. Returns (verdict, details): verdict is blocked, error, empty, pass or fail."""
    imports, keywords = exercise.get('forbidden-imports') or [], exercise.get('forbidden-keywords') or []
    if imports or keywords:
        found = module.violations(code, list(imports), list(keywords), MESSAGES)
        if found:
            return 'blocked', list(found)
    with contextlib.redirect_stdout(io.StringIO()):
        result = module.run(code, exercise.get('tests') or '', MESSAGES, {'check': not exercise.get('learner-check')})
    if result['student_error']:
        lines = [line for line in result['student_error'].strip().splitlines() if line.strip()]
        return 'error', [lines[-1] if lines else 'an error']
    tests = result['tests']
    if not tests:
        return 'empty', []
    # A message's own full stop is left out: the details are joined with "; " and the sentence ends with one.
    failed = ['test %d%s' % (number, ': ' + without_full_stop(test['message']) if test.get('message') else '')
              for number, test in enumerate(tests, 1) if not test['passed']]
    return ('fail', failed) if failed else ('pass', [])


RESULT_MARK = '\n@@py-exercise-result@@\n'


def time_limit():
    """Seconds one answer may run (60; PY_EXERCISE_CHECK_SECONDS changes it, for the tests)."""
    try:
        return float(os.environ.get('PY_EXERCISE_CHECK_SECONDS', TIME_LIMIT))
    except ValueError:
        return TIME_LIMIT


def run_one():
    """Child process: grade one answer (request on stdin) and write the verdict after a marker line."""
    try:
        request = json.loads(sys.stdin.buffer.read().decode('utf-8'))
        verdict = judge(browser_module(), request['exercise'], request['code'])
    except BaseException as error:  # also what MODULE_PY lets through (an output limit, SystemExit)
        verdict = ('error', [type(error).__name__ + (': %s' % error if str(error) else '')])
    sys.stdout.write(RESULT_MARK + json.dumps(verdict) + '\n')
    sys.stdout.flush()


def parse_verdict(text):
    """The verdict after the last marker, or None: only its own line counts, and it must be complete (ended by a newline)."""
    if RESULT_MARK not in text:
        return None
    line = text.rsplit(RESULT_MARK, 1)[1]
    if '\n' not in line:
        return None
    try:
        verdict, details = json.loads(line.split('\n', 1)[0])
        return verdict, details
    except ValueError:
        return None


def stop_group(process):
    """End the answer's process and anything it started (its own session on POSIX; only the process itself on Windows)."""
    try:
        if os.name == 'posix':
            import signal
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
    except (ProcessLookupError, PermissionError, OSError):
        pass


def grade(exercise, code):
    """Grade one answer in its own Python process: a loop, a crash or a change to modules cannot reach the other answers.

    The verdict is read as soon as the process has written it; the process and anything it started are stopped then.
    """
    limit = time_limit()
    request = json.dumps({'exercise': exercise, 'code': code}).encode('utf-8')
    options = {'start_new_session': True} if os.name == 'posix' else {'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP}
    process = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), '--one'], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, **options)
    out, err = bytearray(), bytearray()
    finished = threading.Event()
    state = {'overflow': False}
    mark = RESULT_MARK.encode()

    def pump(stream, buffer, watch):
        scanned, mark_end = 0, None
        while True:
            data = stream.read1(65536)
            if not data:
                break
            buffer.extend(data)
            if not watch:
                del buffer[:-MAX_STDERR]  # only the end of the error output is kept
                continue
            # The verdict is complete when a newline follows the last marker; only new data is searched for a marker.
            found = buffer.rfind(mark, max(0, scanned - len(mark) + 1))
            scanned = len(buffer)
            if found >= 0:
                mark_end = found + len(mark)
            if mark_end is not None and buffer.find(b'\n', mark_end) >= 0:
                finished.set()
            elif len(buffer) > MAX_STDOUT:
                state['overflow'] = True
                finished.set()
                break
        if watch:
            finished.set()

    threads = [threading.Thread(target=pump, args=(process.stdout, out, True), daemon=True),
               threading.Thread(target=pump, args=(process.stderr, err, False), daemon=True)]
    for thread in threads:
        thread.start()
    try:
        process.stdin.write(request)
        process.stdin.close()
    except OSError:
        pass
    timed_out = not finished.wait(limit)
    stop_group(process)  # also what an answer started in the background
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass
    for thread in threads:
        thread.join(timeout=5)
    for stream in (process.stdout, process.stderr):
        try:
            stream.close()
        except OSError:
            pass
    text = bytes(out).decode('utf-8', 'replace')
    verdict = parse_verdict(text)
    if verdict:  # a verdict that was written before the time ran out counts
        return verdict
    if state['overflow']:
        return 'error', ['it produced too much output']
    if timed_out:
        return 'error', ['it did not finish within %s seconds' % ('%g' % limit)]
    tail = ' '.join(bytes(err).decode('utf-8', 'replace').strip().splitlines()[-3:])[-300:]
    return 'error', ['the Python process ended without a result (exit code %s)%s' % (process.returncode, ': ' + tail if tail else '')]


def without_full_stop(text):
    """`text` without its last full stop; an ellipsis ("About 0.333...") stays."""
    return re.sub(r'(?<!\.)\.$', '', text.rstrip())


def sentence(text):
    """`text` with exactly one full stop at the end, unless it ends in a question mark, an exclamation mark or an ellipsis."""
    text = without_full_stop(text)
    return text if text.endswith(('?', '!', '...', '\u2026')) else text + '.'


def check_exercise(exercise):
    label = exercise.get('label')
    wrong = list(exercise.get('wrong') or [])
    right = exercise.get('right')
    missing = missing_modules(imported_modules(right, *wrong, exercise.get('tests')))
    if missing:
        return {'label': label, 'skipped': ', '.join(missing), 'problems': []}
    problems = []
    if right is not None:
        if not right.strip():
            problems.append('the model answer (## RIGHT ##) is empty.')
        else:
            verdict, details = grade(exercise, right)
            if verdict == 'blocked':
                problems.append(sentence('the model answer (## RIGHT ##) is blocked by a rule of the exercise: ' + '; '.join(details)))
            elif verdict == 'error':
                problems.append(sentence('the model answer (## RIGHT ##) stops with an error: ' + details[0]))
            elif verdict == 'empty':
                problems.append('the exercise has no test, so the model answer (## RIGHT ##) cannot pass one.')
            elif verdict == 'fail':
                problems.append(sentence('the model answer (## RIGHT ##) fails ' + '; '.join(details)))
    for number, code in enumerate(wrong, 1):
        name = 'typical mistake %d (## WRONG ##)' % number
        if not code.strip():
            problems.append(name + ' is empty.')
            continue
        if grade(exercise, code)[0] == 'pass':
            problems.append(name + ' passes all tests, so the tests accept a wrong answer.')
    return {'label': label, 'skipped': None, 'problems': problems}


def main():
    try:
        request = json.loads(sys.stdin.buffer.read().decode('utf-8'))
        results = [check_exercise(exercise) for exercise in request['exercises']]
        answer = {'results': results}
    except BaseException as error:  # the filter shows this and stops, instead of reading a traceback
        answer = {'error': '%s: %s' % (type(error).__name__, error)}
    sys.stdout.write(json.dumps(answer))


if __name__ == '__main__':
    run_one() if sys.argv[1:] == ['--one'] else main()
